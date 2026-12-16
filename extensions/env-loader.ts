/**
 * env-loader — loads dotenv files into `process.env` at session start, so the
 * variables reach every child process pi spawns: the bash tool, `glab`, and
 * `${VAR}` substitution in `mcp.json`. The variables also stay visible to pi
 * itself, and are refreshed on each session start and released on shutdown.
 *
 * Why an extension: pi has no built-in way to inject environment variables for
 * a session, and its shell tool builds the child environment from
 * `process.env` at command time. Setting `process.env` here therefore scopes
 * the variables to pi without touching the operating system.
 */

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** A syntactically valid `KEY=VALUE` line, before quote/expansion handling. */
export interface ParsedEntry {
  key: string;
  /** Raw text after `=`, not yet unquoted or expanded. */
  raw: string;
  /** 1-based line number, for diagnostics. */
  line: number;
}

/** Result of parsing dotenv content. */
export interface ParseResult {
  entries: ParsedEntry[];
  problems: string[];
}

const KEY_PATTERN = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

/**
 * Parse dotenv content into ordered entries.
 *
 * Supports blank lines, `#` comments, an optional `export` prefix followed by
 * whitespace, and any value after the first `=` (so URLs keep their query
 * strings). Quote handling and `${VAR}` expansion happen later, in
 * {@link unwrapValue} and {@link expandValue}, keeping parsing pure and cheap
 * to test.
 */
export function parseEnv(content: string): ParseResult {
  const entries: ParsedEntry[] = [];
  const problems: string[] = [];
  const lines = content.split(/\r\n|\n|\r/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    if (line === "" || line.startsWith("#")) continue;
    const body = line.replace(/^export\s+/, "").trim();
    const match = KEY_PATTERN.exec(body);
    if (!match) {
      problems.push(`line ${index + 1}: not a KEY=VALUE pair`);
      continue;
    }
    entries.push({ key: match[1], raw: match[2], line: index + 1 });
  }
  return { entries, problems };
}

/**
 * Strip matching quotes from a raw value.
 *
 * Single quotes mean a literal (no `${VAR}` expansion); double quotes and
 * unquoted values allow expansion. Unquoted values are trimmed because a
 * trailing space in a config file is almost always accidental.
 */
export function unwrapValue(raw: string): { value: string; expand: boolean } {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return { value: raw.slice(1, -1), expand: true };
  }
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return { value: raw.slice(1, -1), expand: false };
  }
  return { value: raw.trim(), expand: true };
}

const REFERENCE_PATTERN = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * Replace `${NAME}` references using `lookup`.
 *
 * A missing name becomes an empty string and is reported once in `missing`,
 * matching common dotenv behavior: a silent literal `${NAME}` would otherwise
 * reach a command as if it were the value.
 */
export function expandValue(
  value: string,
  lookup: (name: string) => string | undefined,
): { value: string; missing: string[] } {
  const missing: string[] = [];
  const seen = new Set<string>();
  const expanded = value.replace(REFERENCE_PATTERN, (_match, name: string) => {
    const found = lookup(name);
    if (found === undefined) {
      if (!seen.has(name)) {
        seen.add(name);
        missing.push(name);
      }
      return "";
    }
    return found;
  });
  return { value: expanded, missing };
}

/**
 * Names that must never come from a dotenv file, whatever the file says.
 *
 * They control how child processes start (loader search paths, shell startup
 * hooks) or where pi itself reads its config, so a stray value could run
 * arbitrary code or redirect pi. This is defense-in-depth, not a security
 * boundary: the boundary is project trust, because a trusted `.env` can still
 * run `!command`. The set is uppercase and lookups must uppercase the key,
 * because Windows spells `PATH` as `Path`.
 */
export const DENIED_KEYS: ReadonlySet<string> = new Set([
  "PATH",
  "NODE_OPTIONS",
  "NODE_PATH",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "LD_AUDIT",
  "DYLD_INSERT_LIBRARIES",
  "DYLD_LIBRARY_PATH",
  "DYLD_FALLBACK_LIBRARY_PATH",
  "BASH_ENV",
  "ENV",
  "PROMPT_COMMAND",
  "PI_CODING_AGENT_DIR",
  "PI_CODING_AGENT_SESSION_DIR",
]);

/**
 * Files to load, in precedence order (later wins).
 *
 * The project file is included only for a trusted project: an untrusted
 * checkout must not be able to set variables that reach every command.
 */
export function envFilesFor(agentDir: string, cwd: string, trusted: boolean): string[] {
  const files = [join(agentDir, ".env")];
  if (trusted) files.push(join(cwd, ".pi", ".env"));
  return files;
}

/** Outcome of applying one or more dotenv files. */
export interface ApplyResult {
  /** Keys this loader set (or overrode). */
  applied: string[];
  /** Keys left untouched, with the reason. */
  skipped: { key: string; reason: "existing" | "denied" }[];
  /** Human-readable diagnostics. Never contain a value. */
  problems: string[];
  /** Number of files that existed and were actually read. */
  filesRead: number;
}

/**
 * Dependencies of {@link applyEnvFiles}. All are injected so the logic can be
 * tested without touching the real environment or spawning processes.
 */
export interface ApplyOptions {
  /** Target environment; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Returns a file's content, or `undefined` when it does not exist. */
  readFile?: (path: string) => string | undefined;
  /** Runs a `!command` value and returns its stdout. */
  runCommand?: (command: string) => string;
  /**
   * Values this loader set earlier. They are released before the files are
   * re-applied, so a new session start refreshes them instead of treating them
   * as real environment values. The extension factory keeps one map per
   * instance and passes it on both start and shutdown.
   */
  owned?: Map<string, string>;
}

/**
 * Remove values this loader wrote from `env`, but only while they still hold
 * the recorded value: a value someone else changed is no longer ours to drop.
 * The ownership map is cleared either way.
 */
export function releaseOwnedEnv(
  owned: Map<string, string>,
  env: NodeJS.ProcessEnv = process.env,
): void {
  for (const [key, value] of owned) {
    if (env[key] === value) delete env[key];
  }
  owned.clear();
}

/**
 * Apply dotenv files to an environment, in order.
 *
 * Precedence rules, and why:
 * - a value already present in the environment is kept, so the loader cannot
 *   override the real shell and cannot smuggle in `PATH`/`NODE_OPTIONS`;
 * - a key this loader set may be overridden by a later file, so a trusted
 *   project file can refine the user file;
 * - denylisted names are skipped outright.
 *
 * Values are resolved as the file is walked, so `B=${A}` sees an `A` set on an
 * earlier line or file. Messages name keys only, never values.
 */
export function applyEnvFiles(files: string[], options: ApplyOptions = {}): ApplyResult {
  const env = options.env ?? process.env;
  const readFile = options.readFile ?? readEnvFile;
  const runCommand = options.runCommand ?? runShellCommand;
  const owned = options.owned;

  if (owned) releaseOwnedEnv(owned, env);

  const applied: string[] = [];
  const skipped: ApplyResult["skipped"] = [];
  const problems: string[] = [];
  let filesRead = 0;
  // Keys this loader set, so a later file may override them while a value that
  // came from the real environment stays put. Uppercase makes the check match
  // Windows, where env names are case-insensitive.
  const ownedKeys = new Set<string>();

  for (const file of files) {
    const content = readFile(file);
    if (content === undefined) continue;
    filesRead++;

    const parsed = parseEnv(content);
    for (const problem of parsed.problems) problems.push(`${file}: ${problem}`);

    for (const entry of parsed.entries) {
      const normalizedKey = entry.key.toUpperCase();
      if (DENIED_KEYS.has(normalizedKey)) {
        skipped.push({ key: entry.key, reason: "denied" });
        continue;
      }
      if (!ownedKeys.has(normalizedKey) && env[entry.key] !== undefined) {
        skipped.push({ key: entry.key, reason: "existing" });
        continue;
      }

      const resolved = resolveEntry(entry, file, env, runCommand);
      problems.push(...resolved.problems);
      if (resolved.value === undefined) continue;

      env[entry.key] = resolved.value;
      ownedKeys.add(normalizedKey);
      owned?.set(entry.key, resolved.value);
      applied.push(entry.key);
    }
  }

  return { applied, skipped, problems, filesRead };
}

/**
 * Turn one parsed entry into a value: run a `!command`, or unwrap and expand a
 * literal. `value: undefined` means "do not apply" (a failed command).
 * Problems are returned rather than thrown so one bad entry never aborts the
 * rest of the file.
 */
function resolveEntry(
  entry: ParsedEntry,
  file: string,
  env: NodeJS.ProcessEnv,
  runCommand: (command: string) => string,
): { value?: string; problems: string[] } {
  const place = `${file}: line ${entry.line}: ${entry.key}`;
  const problems: string[] = [];

  const trimmed = entry.raw.trim();
  const quote = trimmed[0];
  if ((quote === '"' || quote === "'") && !(trimmed.length >= 2 && trimmed.endsWith(quote))) {
    const hasClosing = trimmed.indexOf(quote, 1) !== -1;
    problems.push(
      hasClosing
        ? `${place} has trailing text after the closing ${quote} quote`
        : `${place} has an unterminated ${quote} quote`,
    );
  }

  const command = entry.raw.trimStart();
  if (command.startsWith("!")) {
    const shellCommand = command.slice(1).trim();
    if (shellCommand === "") {
      problems.push(`${place} has an empty !command`);
      return { problems };
    }
    try {
      return { value: runCommand(shellCommand).trim(), problems };
    } catch (error) {
      problems.push(`${place} !command failed (${describeFailure(error)})`);
      return { problems };
    }
  }

  const unwrapped = unwrapValue(entry.raw);
  if (!unwrapped.expand) return { value: unwrapped.value, problems };

  const expanded = expandValue(unwrapped.value, (name) => env[name]);
  if (expanded.missing.length > 0) {
    problems.push(`${place} references unset ${expanded.missing.join(", ")}`);
  }
  // Apply the expanded value even when a reference was unset: an empty string
  // is the documented dotenv behavior, and the problem above flags it.
  return { value: expanded.value, problems };
}

/** Read a dotenv file, treating any read error as "absent". */
function readEnvFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * Run a `!command` value through the platform shell with a bounded timeout.
 * stderr is ignored so a failure cannot echo a secret into diagnostics.
 */
function runShellCommand(command: string): string {
  return execSync(command, {
    encoding: "utf8",
    timeout: 10_000,
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  });
}

/** Describe a failure by code only: execSync messages echo the command and stderr. */
function describeFailure(error: unknown): string {
  if (error && typeof error === "object") {
    const failure = error as { status?: unknown; signal?: unknown; code?: unknown };
    if (failure.code === "ETIMEDOUT") return "timed out";
    if (typeof failure.status === "number") return `exit ${failure.status}`;
    if (typeof failure.signal === "string") return `signal ${failure.signal}`;
    if (typeof failure.code === "string") return failure.code;
  }
  return "command failed";
}

/**
 * Resolve pi's agent config directory like pi's `getAgentDir` does for the
 * usual cases: an empty `PI_CODING_AGENT_DIR` means "unset", and a leading `~`
 * expands to the home directory. Mirrored instead of imported to keep the pi
 * import type-only; `file://` and MSYS paths are not expanded.
 */
export function resolveAgentDir(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  const configured = env.PI_CODING_AGENT_DIR;
  if (!configured) return join(home, ".pi", "agent");
  if (configured === "~") return home;
  const isTildePath =
    configured.startsWith("~/") || (process.platform === "win32" && configured.startsWith("~\\"));
  if (isTildePath) return join(home, configured.slice(2));
  return configured;
}

/** The slice of pi's extension context the loader needs. */
export interface EnvLoaderContext {
  /** Active project directory, checked for `.pi/.env` when trusted. */
  cwd: string;
  /** User-facing notifications; only key names and diagnostics are shown. */
  ui: { notify(message: string, level: "info" | "warning" | "error"): void };
  /** Whether pi trusts the project, allowing its `.pi/.env` to be read. */
  isProjectTrusted(): boolean;
}

/** Dependencies of {@link handleSessionStart}; defaults read the real environment. */
export interface SessionStartDeps extends Pick<ApplyOptions, "env" | "readFile" | "runCommand" | "owned"> {
  /** Home directory used to resolve `~` paths; defaults to the OS home. */
  home?: string;
  /** Overrides the `PI_ENV_LOADER_VERBOSE=1` check. */
  verbose?: boolean;
}

/**
 * Report the outcome without ever echoing a value. Problems are always shown
 * (at most MAX_REPORTED_PROBLEMS per notification); the routine summary and
 * skipped keys are behind `PI_ENV_LOADER_VERBOSE=1` so a clean session stays
 * quiet.
 */
export function report(
  ctx: Pick<EnvLoaderContext, "ui">,
  result: ApplyResult,
  verbose = false,
): void {
  if (result.problems.length > 0) {
    const shown = result.problems.slice(0, MAX_REPORTED_PROBLEMS);
    const hidden = result.problems.length - shown.length;
    const suffix = hidden > 0 ? `; ... and ${hidden} more` : "";
    ctx.ui.notify(`env-loader: ${shown.join("; ")}${suffix}`, "warning");
  }
  if (!verbose) return;
  const skipped = new Map<string, ApplyResult["skipped"][number]["reason"]>();
  for (const entry of result.skipped) skipped.set(entry.key, entry.reason);
  if (skipped.size > 0) {
    const names = [...skipped].map(([key, reason]) => `${key} (${reason})`).join(", ");
    ctx.ui.notify(`env-loader: skipped ${names}`, "info");
  }
  const applied = new Set(result.applied).size;
  ctx.ui.notify(`env-loader: applied ${applied} key(s) from ${result.filesRead} file(s)`, "info");
}

const MAX_REPORTED_PROBLEMS = 5;

/**
 * Load the user `.env` (and, for a trusted project, the project `.env`) for
 * one session start, refreshing values written by an earlier start when
 * `deps.owned` is supplied. Loading here is early enough for the shell tool
 * and for `mcp.json` `${VAR}` substitution, which happens when servers connect
 * after this event.
 */
export function handleSessionStart(ctx: EnvLoaderContext, deps: SessionStartDeps = {}): ApplyResult {
  const env = deps.env ?? process.env;
  const files = envFilesFor(resolveAgentDir(env, deps.home), ctx.cwd, ctx.isProjectTrusted());
  const result = applyEnvFiles(files, {
    env,
    readFile: deps.readFile,
    runCommand: deps.runCommand,
    owned: deps.owned,
  });
  // Read verbose after applying: a .env file may set the flag itself.
  const verbose = deps.verbose ?? env.PI_ENV_LOADER_VERBOSE === "1";
  report(ctx, result, verbose);
  return result;
}

/**
 * Wire the loader into pi: apply dotenv files on every session start and
 * release the values this extension instance wrote when the session is torn
 * down (reload, new, resume, fork or quit), so nothing leaks into the next
 * one. The ownership map lives per instance, not in module state.
 */
export default function (pi: ExtensionAPI, deps: SessionStartDeps = {}): void {
  const env = deps.env ?? process.env;
  const owned = deps.owned ?? new Map<string, string>();
  const instanceDeps: SessionStartDeps = { ...deps, env, owned };
  pi.on("session_start", (_event, ctx) => {
    handleSessionStart(ctx, instanceDeps);
  });
  pi.on("session_shutdown", () => {
    releaseOwnedEnv(owned, env);
  });
}