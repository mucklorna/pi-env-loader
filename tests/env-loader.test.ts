import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import envLoader, {
  applyEnvFiles,
  DENIED_KEYS,
  envFilesFor,
  expandValue,
  handleSessionStart,
  parseEnv,
  releaseOwnedEnv,
  report,
  resolveAgentDir,
  unwrapValue,
} from "../extensions/env-loader.ts";

describe("parseEnv", () => {
  test("parses key=value, ignores comments and blanks", () => {
    const { entries, problems } = parseEnv("# c\n\nA=1\nexport B=two\n");
    expect(entries.map((e) => [e.key, e.raw])).toEqual([
      ["A", "1"],
      ["B", "two"],
    ]);
    expect(problems).toEqual([]);
  });

  test("keeps '=' inside the value", () => {
    expect(parseEnv("URL=https://x/?a=1").entries[0]).toMatchObject({
      key: "URL",
      raw: "https://x/?a=1",
    });
  });

  test("reports a malformed line with its number", () => {
    const { problems } = parseEnv("OK=1\nnot a pair\n");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("2");
  });

  test("a BOM at the start of the file does not break the first key", () => {
    expect(parseEnv("\uFEFFA=1")).toEqual({ entries: [{ key: "A", raw: "1", line: 1 }], problems: [] });
  });

  test("CR-only and CRLF line endings parse the same as LF", () => {
    expect(parseEnv("A=1\rB=2\r\nC=3").entries.map((e) => e.key)).toEqual(["A", "B", "C"]);
  });

  test("export with a tab or several spaces is accepted", () => {
    const { entries, problems } = parseEnv("export\tA=1\nexport   B=2\n");
    expect(entries.map((e) => e.key)).toEqual(["A", "B"]);
    expect(problems).toEqual([]);
  });

  test("indented comments and keys are trimmed", () => {
    expect(parseEnv("  # c\n  A = 1  \n")).toEqual({
      entries: [{ key: "A", raw: "1", line: 2 }],
      problems: [],
    });
  });

  test("a key with a hyphen is reported, not silently dropped", () => {
    const { entries, problems } = parseEnv("MY-KEY=1");
    expect(entries).toEqual([]);
    expect(problems).toHaveLength(1);
  });

  test("leading underscore is valid and a leading digit is rejected", () => {
    expect(parseEnv("_A=1").entries).toEqual([{ key: "_A", raw: "1", line: 1 }]);
    expect(parseEnv("1A=1").problems).toHaveLength(1);
  });
});

describe("unwrapValue", () => {
  test("double quotes expand, single quotes do not", () => {
    expect(unwrapValue('"a b"')).toEqual({ value: "a b", expand: true });
    expect(unwrapValue("'a ${X}'")).toEqual({ value: "a ${X}", expand: false });
  });

  test("unquoted is trimmed and expands", () => {
    expect(unwrapValue("  x  ")).toEqual({ value: "x", expand: true });
  });
});

describe("expandValue", () => {
  test("substitutes known names and reports missing ones", () => {
    const lookup = (n: string) => (n === "A" ? "1" : undefined);
    expect(expandValue("${A}-${B}", lookup)).toEqual({ value: "1-", missing: ["B"] });
  });

  test("reports each missing name once", () => {
    expect(expandValue("${B}-${B}", () => undefined)).toEqual({ value: "-", missing: ["B"] });
  });
});

describe("DENIED_KEYS / envFilesFor", () => {
  test("denylist is checked case-insensitively by the loader", () => {
    expect(DENIED_KEYS.has("PATH")).toBe(true);
    expect(DENIED_KEYS.has("NODE_OPTIONS")).toBe(true);
  });

  test("denylist blocks pi config and loader-path variables", () => {
    expect([...DENIED_KEYS].sort()).toEqual([
      "BASH_ENV",
      "DYLD_FALLBACK_LIBRARY_PATH",
      "DYLD_INSERT_LIBRARIES",
      "DYLD_LIBRARY_PATH",
      "ENV",
      "LD_AUDIT",
      "LD_LIBRARY_PATH",
      "LD_PRELOAD",
      "NODE_OPTIONS",
      "NODE_PATH",
      "PATH",
      "PI_CODING_AGENT_DIR",
      "PI_CODING_AGENT_SESSION_DIR",
      "PROMPT_COMMAND",
    ]);
  });

  test("untrusted project exposes only the user file", () => {
    expect(envFilesFor("/agent", "/proj", false)).toEqual([join("/agent", ".env")]);
  });

  test("trusted project adds the project file after the user file", () => {
    expect(envFilesFor("/agent", "/proj", true)).toEqual([
      join("/agent", ".env"),
      join("/proj", ".pi", ".env"),
    ]);
  });
});

const reader = (files: Record<string, string>) => (path: string) => files[path];
const noCommands = () => {
  throw new Error("no commands expected");
};

function windowsEnv(initial: Record<string, string> = {}): NodeJS.ProcessEnv {
  const store = new Map(Object.entries(initial).map(([key, value]) => [key.toUpperCase(), value]));
  return new Proxy({} as NodeJS.ProcessEnv, {
    get: (_target, key: string) => store.get(key.toUpperCase()),
    set: (_target, key: string, value: string) => {
      store.set(key.toUpperCase(), value);
      return true;
    },
    deleteProperty: (_target, key: string) => {
      store.delete(key.toUpperCase());
      return true;
    },
  });
}

describe("applyEnvFiles", () => {
  test("applies new keys, expands ${VAR}, never overwrites the real env", () => {
    const env: Record<string, string | undefined> = { REAL: "keep" };
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "A=1\nB=${A}x\nREAL=nope\n" }),
      runCommand: noCommands,
    });
    expect(env).toMatchObject({ A: "1", B: "1x", REAL: "keep" });
    expect(result.applied).toEqual(["A", "B"]);
    expect(result.skipped).toEqual([{ key: "REAL", reason: "existing" }]);
  });

  test("later file overrides earlier, but not the real env", () => {
    const env: Record<string, string | undefined> = { REAL: "keep" };
    const result = applyEnvFiles(["/u/.env", "/p/.env"], {
      env,
      readFile: reader({ "/u/.env": "K=user\nREAL=user\n", "/p/.env": "K=project\nREAL=project\n" }),
      runCommand: noCommands,
    });
    expect(env.K).toBe("project");
    expect(env.REAL).toBe("keep");
    expect(result.problems).toEqual([]);
  });

  test("denylisted keys are skipped case-insensitively", () => {
    const env: Record<string, string | undefined> = {};
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "Path=/evil\nnode_options=--x\n" }),
      runCommand: noCommands,
    });
    expect(env.Path).toBeUndefined();
    expect(env.node_options).toBeUndefined();
    expect("Path" in env).toBe(false);
    expect("node_options" in env).toBe(false);
    expect(result.problems).toEqual([]);
    expect(result.skipped).toEqual([
      { key: "Path", reason: "denied" },
      { key: "node_options", reason: "denied" },
    ]);
  });

  test("case-insensitive env: a later file overrides a loader-owned key by different case", () => {
    const env = windowsEnv();
    const result = applyEnvFiles(["/u/.env", "/p/.env"], {
      env,
      readFile: reader({ "/u/.env": "FOO=user\n", "/p/.env": "foo=project\n" }),
      runCommand: noCommands,
    });
    expect(env.FOO).toBe("project");
    expect(result.applied).toEqual(["FOO", "foo"]);
  });

  test("case-insensitive env: the real env is never overwritten regardless of case", () => {
    const env = windowsEnv({ REAL: "keep" });
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "real=file\n" }),
      runCommand: noCommands,
    });
    expect(env.REAL).toBe("keep");
    expect(result.skipped).toEqual([{ key: "real", reason: "existing" }]);
  });

  test("!command runs the trimmed command text and trims stdout", () => {
    const env: Record<string, string | undefined> = {};
    const commands: string[] = [];
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "T=!  echo secret  \n" }),
      runCommand: (command) => {
        commands.push(command);
        return " secret \n";
      },
    });
    expect(commands).toEqual(["echo secret"]);
    expect(env.T).toBe("secret");
    expect(result.problems).toEqual([]);
  });

  test("a failed !command is reported without echoing the command or its error text", () => {
    const env: Record<string, string | undefined> = {};
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "T=!echo TOPSECRET\n" }),
      runCommand: () => {
        throw Object.assign(new Error("Command failed: echo TOPSECRET\nTOPSECRET"), { status: 3 });
      },
    });
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).not.toContain("TOPSECRET");
    expect(result.problems[0]).toContain("exit 3");
    expect(env.T).toBeUndefined();
    expect("T" in env).toBe(false);
  });

  test("a failed !command without process details still hides its message", () => {
    const result = applyEnvFiles(["/u/.env"], {
      env: {},
      readFile: reader({ "/u/.env": "T=!boom\n" }),
      runCommand: () => {
        throw new Error("boom: SECRET_VALUE leaked");
      },
    });
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).not.toContain("SECRET_VALUE");
  });

  test("a timed-out !command is reported as a timeout, not as a generic signal", () => {
    const result = applyEnvFiles(["/u/.env"], {
      env: {},
      readFile: reader({ "/u/.env": "T=!sleep 99\n" }),
      runCommand: () => {
        throw Object.assign(new Error("Command failed: sleep 99"), {
          code: "ETIMEDOUT",
          signal: "SIGTERM",
          status: null,
        });
      },
    });
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("timed out");
    expect(result.problems[0]).not.toContain("sleep 99");
  });

  test("signal and code failures are described without the error message", () => {
    const signal = applyEnvFiles(["/u/.env"], {
      env: {},
      readFile: reader({ "/u/.env": "T=!boom\n" }),
      runCommand: () => {
        throw Object.assign(new Error("secret"), { signal: "SIGKILL" });
      },
    });
    expect(signal.problems[0]).toContain("signal SIGKILL");

    const code = applyEnvFiles(["/u/.env"], {
      env: {},
      readFile: reader({ "/u/.env": "T=!boom\n" }),
      runCommand: () => {
        throw Object.assign(new Error("secret"), { code: "ENOBUFS" });
      },
    });
    expect(code.problems[0]).toContain("ENOBUFS");
  });

  test("an empty !command is reported instead of applied", () => {
    const env: Record<string, string | undefined> = {};
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "T=!\n" }),
      runCommand: noCommands,
    });
    expect(env.T).toBeUndefined();
    expect("T" in env).toBe(false);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("empty !command");
  });

  test("!command inside quotes is a literal, not a command", () => {
    const env: Record<string, string | undefined> = {};
    applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": 'T="!echo hi"\n' }),
      runCommand: noCommands,
    });
    expect(env.T).toBe("!echo hi");
  });

  test("!command is not run for keys skipped as existing or denied", () => {
    const env: Record<string, string | undefined> = { REAL: "keep" };
    const commands: string[] = [];
    applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "REAL=!bad\nPATH=!bad\nGOOD=!ok\n" }),
      runCommand: (command) => {
        commands.push(command);
        return "done";
      },
    });
    expect(commands).toEqual(["ok"]);
    expect(env.GOOD).toBe("done");
  });

  test("unresolved ${VAR} becomes empty and is reported with file and line", () => {
    const env: Record<string, string | undefined> = {};
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "X=${MISSING}\n" }),
      runCommand: noCommands,
    });
    expect(env.X).toBe("");
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0].startsWith("/u/.env: line 1:")).toBe(true);
  });

  test("a malformed line problem names the file and line", () => {
    const result = applyEnvFiles(["/u/.env"], {
      env: {},
      readFile: reader({ "/u/.env": "OK=1\nnot a pair\n" }),
      runCommand: noCommands,
    });
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0].startsWith("/u/.env: line 2:")).toBe(true);
  });

  test("an unterminated quote is reported, not silently mangled", () => {
    const env: Record<string, string | undefined> = {};
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": 'KEY="abc\n' }),
      runCommand: noCommands,
    });
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("unterminated");
  });

  test("trailing text after a closing quote is reported", () => {
    const result = applyEnvFiles(["/u/.env"], {
      env: {},
      readFile: reader({ "/u/.env": 'KEY="a" # note\n' }),
      runCommand: noCommands,
    });
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("trailing text");
  });

  test("empty values are kept as empty strings", () => {
    const env: Record<string, string | undefined> = {};
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "A=\nB=\"\"\nC=''\n" }),
      runCommand: noCommands,
    });
    expect(env).toMatchObject({ A: "", B: "", C: "" });
    expect(result.problems).toEqual([]);
  });

  test("duplicate keys in one file: the last one wins", () => {
    const env: Record<string, string | undefined> = {};
    applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "A=1\nA=2\n" }),
      runCommand: noCommands,
    });
    expect(env.A).toBe("2");
  });

  test("escapes in double-quoted values are kept literally", () => {
    const env: Record<string, string | undefined> = {};
    applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": String.raw`A="a\nb"` + "\n" + String.raw`B="c\"d"` + "\n" }),
      runCommand: noCommands,
    });
    expect(env.A).toBe("a\\nb");
    expect(env.B).toBe('c\\"d');
  });

  test("CR-only files and a BOM are parsed", () => {
    const env: Record<string, string | undefined> = {};
    applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "\uFEFFA=1\rB=2" }),
      runCommand: noCommands,
    });
    expect(env).toMatchObject({ A: "1", B: "2" });
  });

  test("a real-env key with an empty value is still treated as existing", () => {
    const env: Record<string, string | undefined> = { FOO: "" };
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "FOO=x\n" }),
      runCommand: noCommands,
    });
    expect(env.FOO).toBe("");
    expect(result.skipped).toEqual([{ key: "FOO", reason: "existing" }]);
  });

  test("${VAR} resolves from real env, earlier !command, and self/forward references report missing", () => {
    const env: Record<string, string | undefined> = { REAL: "keep" };
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({
        "/u/.env": "X=${REAL}\nT=!token\nU=${T}\nA=${A}\nB=${LATER}\nLATER=1\n",
      }),
      runCommand: (command) => (command === "token" ? "tok" : noCommands()),
    });
    expect(env).toMatchObject({ X: "keep", T: "tok", U: "tok", A: "", B: "", LATER: "1" });
    expect(result.problems).toHaveLength(2);
    expect(result.problems[0]).toContain("references unset A");
    expect(result.problems[1]).toContain("references unset LATER");
  });

  test("missing files are ignored", () => {
    const env: Record<string, string | undefined> = {};
    const result = applyEnvFiles(["/nope"], {
      env,
      readFile: () => undefined,
      runCommand: noCommands,
    });
    expect(result).toEqual({ applied: [], skipped: [], problems: [], filesRead: 0 });
  });

  test("filesRead counts only files that existed", () => {
    const result = applyEnvFiles(["/nope", "/u/.env"], {
      env: {},
      readFile: reader({ "/u/.env": "A=1\n" }),
      runCommand: noCommands,
    });
    expect(result.filesRead).toBe(1);
  });

  test("refreshing with an owned map updates loader values and drops removed keys", () => {
    const env: Record<string, string | undefined> = { REAL: "keep" };
    const owned = new Map<string, string>();
    const files: Record<string, string> = { "/u/.env": "A=1\nB=2\nREAL=no\n" };
    const options = { env, readFile: reader(files), runCommand: noCommands, owned };

    applyEnvFiles(["/u/.env"], options);
    expect(env).toMatchObject({ A: "1", B: "2", REAL: "keep" });

    files["/u/.env"] = "A=10\nREAL=no\n";
    const second = applyEnvFiles(["/u/.env"], options);
    expect(env.A).toBe("10");
    expect(env.B).toBeUndefined();
    expect(env.REAL).toBe("keep");
    expect(second.skipped).toEqual([{ key: "REAL", reason: "existing" }]);
  });

  test("a value changed outside the loader is kept when refreshing", () => {
    const env: Record<string, string | undefined> = {};
    const owned = new Map<string, string>();
    const files: Record<string, string> = { "/u/.env": "K=1\n" };
    applyEnvFiles(["/u/.env"], { env, readFile: reader(files), runCommand: noCommands, owned });

    env.K = "external";
    files["/u/.env"] = "K=2\n";
    const second = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader(files),
      runCommand: noCommands,
      owned,
    });
    expect(env.K).toBe("external");
    expect(second.skipped).toEqual([{ key: "K", reason: "existing" }]);
    expect(owned.has("K")).toBe(false);
  });

  test("the default file reader reads an existing file and ignores a missing one", () => {
    const dir = mkdtempSync(join(tmpdir(), "env-loader-test-"));
    try {
      const file = join(dir, ".env");
      writeFileSync(file, "FROM_FILE=yes\n");
      const env: Record<string, string | undefined> = {};
      const result = applyEnvFiles([file, join(dir, "missing.env")], { env, runCommand: noCommands });
      expect(env.FROM_FILE).toBe("yes");
      expect(result.filesRead).toBe(1);
      expect(result.problems).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the default command runner executes a real shell command and trims stdout", () => {
    const env: Record<string, string | undefined> = {};
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({ "/u/.env": "T=!echo hello\n" }),
    });
    expect(env.T).toBe("hello");
    expect(result.problems).toEqual([]);
  });

  test("a real failing !command reports the exit code without stderr or the command", () => {
    const env: Record<string, string | undefined> = {};
    const result = applyEnvFiles(["/u/.env"], {
      env,
      readFile: reader({
        "/u/.env": `T=!node -e "console.error('SECRET'); process.exit(3)"\n`,
      }),
    });
    expect(env.T).toBeUndefined();
    expect("T" in env).toBe(false);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("exit 3");
    expect(result.problems[0]).not.toContain("SECRET");
  });
});

describe("resolveAgentDir", () => {
  test("defaults to ~/.pi/agent and treats an empty override as unset", () => {
    const home = "/home/u";
    expect(resolveAgentDir({}, home)).toBe(join(home, ".pi", "agent"));
    expect(resolveAgentDir({ PI_CODING_AGENT_DIR: "" }, home)).toBe(join(home, ".pi", "agent"));
  });

  test("expands a leading tilde in PI_CODING_AGENT_DIR", () => {
    const home = "/home/u";
    expect(resolveAgentDir({ PI_CODING_AGENT_DIR: "~/alt" }, home)).toBe(join(home, "alt"));
    expect(resolveAgentDir({ PI_CODING_AGENT_DIR: "~" }, home)).toBe(home);
  });

  test("keeps an absolute override as is", () => {
    expect(resolveAgentDir({ PI_CODING_AGENT_DIR: "/abs/agent" }, "/home/u")).toBe("/abs/agent");
  });
});

describe("releaseOwnedEnv", () => {
  test("removes matching values, keeps externally changed ones and clears ownership", () => {
    const env: Record<string, string | undefined> = { A: "1", B: "external" };
    const owned = new Map([
      ["A", "1"],
      ["B", "2"],
    ]);
    releaseOwnedEnv(owned, env);
    expect(env).toEqual({ B: "external" });
    expect(owned.size).toBe(0);
  });
});

describe("report", () => {
  function collector() {
    const messages: [string, string][] = [];
    const ctx = {
      ui: { notify: (message: string, level: string) => messages.push([message, level]) },
    };
    return { ctx, messages };
  }

  test("problems are always shown as warnings", () => {
    const { ctx, messages } = collector();
    report(ctx, {
      applied: [],
      skipped: [],
      problems: ["/u/.env: line 1: X references unset M"],
      filesRead: 1,
    });
    expect(messages).toEqual([["env-loader: /u/.env: line 1: X references unset M", "warning"]]);
  });

  test("verbose report counts unique keys and files actually read", () => {
    const { ctx, messages } = collector();
    report(
      ctx,
      {
        applied: ["K", "K"],
        skipped: [
          { key: "X", reason: "existing" },
          { key: "X", reason: "existing" },
        ],
        problems: [],
        filesRead: 1,
      },
      true,
    );
    expect(messages).toEqual([
      ["env-loader: skipped X (existing)", "info"],
      ["env-loader: applied 1 key(s) from 1 file(s)", "info"],
    ]);
  });

  test("nothing is shown when there are no problems and verbose is off", () => {
    const { ctx, messages } = collector();
    report(ctx, { applied: ["A"], skipped: [], problems: [], filesRead: 1 });
    expect(messages).toEqual([]);
  });

  test("a long problem list is truncated with a count of the rest", () => {
    const { ctx, messages } = collector();
    report(ctx, {
      applied: [],
      skipped: [],
      problems: ["p1", "p2", "p3", "p4", "p5", "p6", "p7"],
      filesRead: 1,
    });
    expect(messages).toEqual([
      ["env-loader: p1; p2; p3; p4; p5; ... and 2 more", "warning"],
    ]);
  });
});

describe("handleSessionStart", () => {
  function sessionContext(cwd: string, trusted: boolean) {
    const messages: [string, string][] = [];
    const ctx = {
      cwd,
      isProjectTrusted: () => trusted,
      ui: { notify: (message: string, level: string) => messages.push([message, level]) },
    };
    return { ctx, messages };
  }

  const home = "/home/u";
  const userFile = join(home, ".pi", "agent", ".env");
  const projectFile = join("/proj", ".pi", ".env");

  test("an untrusted project loads only the user file", () => {
    const env: Record<string, string | undefined> = {};
    const files: Record<string, string> = {
      [userFile]: "USER_KEY=u\n",
      [projectFile]: "PROJECT_KEY=p\n",
    };
    const requested: string[] = [];
    const { ctx } = sessionContext("/proj", false);
    const result = handleSessionStart(ctx, {
      env,
      home,
      readFile: (path) => {
        requested.push(path);
        return files[path];
      },
      runCommand: noCommands,
    });
    expect(requested).toEqual([userFile]);
    expect(env.USER_KEY).toBe("u");
    expect(env.PROJECT_KEY).toBeUndefined();
    expect(result.filesRead).toBe(1);
  });

  test("a trusted project adds the project file after the user file", () => {
    const env: Record<string, string | undefined> = {};
    const files: Record<string, string> = {
      [userFile]: "K=user\n",
      [projectFile]: "K=project\n",
    };
    const { ctx } = sessionContext("/proj", true);
    const result = handleSessionStart(ctx, {
      env,
      home,
      readFile: reader(files),
      runCommand: noCommands,
    });
    expect(env.K).toBe("project");
    expect(result.filesRead).toBe(2);
  });

  test("expands a tilde agent dir from the environment", () => {
    const env: Record<string, string | undefined> = { PI_CODING_AGENT_DIR: "~/alt" };
    const file = join(home, "alt", ".env");
    const { ctx } = sessionContext("/proj", false);
    handleSessionStart(ctx, {
      env,
      home,
      readFile: reader({ [file]: "A=1\n" }),
      runCommand: noCommands,
    });
    expect(env.A).toBe("1");
  });

  test("a repeated session start refreshes loader values and re-runs !command", () => {
    const env: Record<string, string | undefined> = {};
    const owned = new Map<string, string>();
    const files: Record<string, string> = { [userFile]: "TOKEN=!next\n" };
    let runs = 0;
    const deps = {
      env,
      home,
      owned,
      readFile: reader(files),
      runCommand: () => String(++runs),
      verbose: false,
    };

    handleSessionStart(sessionContext("/proj", false).ctx, deps);
    expect(env.TOKEN).toBe("1");
    handleSessionStart(sessionContext("/proj", false).ctx, deps);
    expect(env.TOKEN).toBe("2");
    expect(runs).toBe(2);
    expect(owned.get("TOKEN")).toBe("2");
  });

  test("the real environment survives repeated session starts", () => {
    const env: Record<string, string | undefined> = { REAL: "keep" };
    const owned = new Map<string, string>();
    const files: Record<string, string> = { [userFile]: "REAL=no\nA=1\n" };
    const deps = {
      env,
      home,
      owned,
      readFile: reader(files),
      runCommand: noCommands,
      verbose: false,
    };
    handleSessionStart(sessionContext("/proj", false).ctx, deps);
    handleSessionStart(sessionContext("/proj", false).ctx, deps);
    expect(env.REAL).toBe("keep");
    expect(env.A).toBe("1");
    expect(owned.has("REAL")).toBe(false);
  });

  test("session start reports problems as warnings without values", () => {
    const env: Record<string, string | undefined> = {};
    const files: Record<string, string> = { [userFile]: "X=${MISSING}\n" };
    const { ctx, messages } = sessionContext("/proj", false);
    handleSessionStart(ctx, { env, home, readFile: reader(files), runCommand: noCommands });
    expect(messages).toHaveLength(1);
    expect(messages[0][1]).toBe("warning");
    expect(messages[0][0]).toContain("X references unset MISSING");
  });

  test("verbose session start reports unique applied keys and files read", () => {
    const env: Record<string, string | undefined> = { REAL: "keep" };
    const files: Record<string, string> = { [userFile]: "A=1\nREAL=no\n" };
    const { ctx, messages } = sessionContext("/proj", false);
    handleSessionStart(ctx, {
      env,
      home,
      readFile: reader(files),
      runCommand: noCommands,
      verbose: true,
    });
    expect(messages).toEqual([
      ["env-loader: skipped REAL (existing)", "info"],
      ["env-loader: applied 1 key(s) from 1 file(s)", "info"],
    ]);
  });

  test("PI_ENV_LOADER_VERBOSE=1 from the file turns on the summary", () => {
    const env: Record<string, string | undefined> = {};
    const files: Record<string, string> = { [userFile]: "PI_ENV_LOADER_VERBOSE=1\nA=1\n" };
    const { ctx, messages } = sessionContext("/proj", false);
    handleSessionStart(ctx, { env, home, readFile: reader(files), runCommand: noCommands });
    expect(messages.some(([message]) => message.includes("applied 2 key(s)"))).toBe(true);
  });

  test("the extension registers session start and shutdown handlers", () => {
    const events: string[] = [];
    envLoader({
      on: (event: string) => {
        events.push(event);
      },
    } as never);
    expect(events).toEqual(["session_start", "session_shutdown"]);
  });

  test("the extension factory releases its own values on session_shutdown", () => {
    const env: Record<string, string | undefined> = { REAL: "keep" };
    const files: Record<string, string> = {
      [userFile]: "USER_KEY=u\nREAL=no\n",
      [projectFile]: "PROJECT_KEY=p\n",
    };
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const cwd = "/proj";
    envLoader(
      {
        on: (event: string, handler: (...args: unknown[]) => void) => {
          handlers.set(event, handler);
        },
      } as never,
      { env, home, readFile: reader(files), runCommand: noCommands },
    );

    handlers.get("session_start")!({}, sessionContext(cwd, true).ctx);
    expect(env.USER_KEY).toBe("u");
    expect(env.PROJECT_KEY).toBe("p");
    expect(env.REAL).toBe("keep");

    env.USER_KEY = "external";
    handlers.get("session_shutdown")!({ reason: "reload" }, sessionContext(cwd, true).ctx);
    expect(env.USER_KEY).toBe("external");
    expect("PROJECT_KEY" in env).toBe(false);
    expect(env.REAL).toBe("keep");
  });

  test("the extension factory refreshes and drops project keys across starts", () => {
    const env: Record<string, string | undefined> = {};
    const files: Record<string, string> = {
      [userFile]: "USER_KEY=u\n",
      [projectFile]: "PROJECT_KEY=p\n",
    };
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const cwd = "/proj";
    envLoader(
      {
        on: (event: string, handler: (...args: unknown[]) => void) => {
          handlers.set(event, handler);
        },
      } as never,
      { env, home, readFile: reader(files), runCommand: noCommands },
    );

    handlers.get("session_start")!({}, sessionContext(cwd, true).ctx);
    expect(env.PROJECT_KEY).toBe("p");

    handlers.get("session_start")!({}, sessionContext(cwd, false).ctx);
    expect(env.USER_KEY).toBe("u");
    expect("PROJECT_KEY" in env).toBe(false);
  });
});
