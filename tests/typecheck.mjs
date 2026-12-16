#!/usr/bin/env node
// Type-check the extension against an installed pi release. Resolution order:
//   1. a local devDependency: node_modules/@earendil-works/pi-coding-agent
//   2. the pi agent dir: PI_CODING_AGENT_DIR or ~/.pi/agent (install/releases/<current>)
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const slash = (p) => p.replaceAll("\\", "/");
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function resolvePi() {
  const local = join(repoRoot, "node_modules", "@earendil-works", "pi-coding-agent");
  if (existsSync(join(local, "dist", "index.d.ts"))) {
    return {
      version: "local devDependency",
      piDir: local,
      typesRoot: join(repoRoot, "node_modules", "@types"),
    };
  }

  const agentDir = resolveAgentDir();
  const releases = join(agentDir, "install", "releases");
  const marker = join(agentDir, "install", "current-version");
  const versions = existsSync(releases)
    ? readdirSync(releases).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    : [];
  const version = existsSync(marker) ? readFileSync(marker, "utf8").trim() : versions.at(-1);
  if (!version) {
    throw new Error(
      "pi is not installed. Run pi once, or add @earendil-works/pi-coding-agent as a devDependency.",
    );
  }

  const releaseDir = join(releases, version);
  const piDir = join(releaseDir, "node_modules", "@earendil-works", "pi-coding-agent");
  if (!existsSync(join(piDir, "dist", "index.d.ts"))) {
    throw new Error(`pi type declarations not found for ${version}: ${piDir}`);
  }
  return { version, piDir, typesRoot: join(releaseDir, "node_modules", "@types") };
}

function resolveAgentDir() {
  const configured = process.env.PI_CODING_AGENT_DIR;
  if (!configured) return join(homedir(), ".pi", "agent");
  if (configured === "~") return homedir();
  const isTildePath =
    configured.startsWith("~/") || (process.platform === "win32" && configured.startsWith("~\\"));
  return isTildePath ? join(homedir(), configured.slice(2)) : configured;
}

const { version, piDir, typesRoot } = resolvePi();
if (!existsSync(join(typesRoot, "node"))) {
  throw new Error(`@types/node not found in ${typesRoot}. Install @types/node or a pi release with its types.`);
}

const localTsc = join(repoRoot, "node_modules", "typescript", "bin", "tsc");
const useLocalTsc = existsSync(localTsc);
const runTsc = (args, options) =>
  useLocalTsc
    ? spawnSync(process.execPath, [localTsc, ...args], options)
    : spawnSync("tsc", args, { ...options, shell: true });

const tscVersion = runTsc(["--version"], { encoding: "utf8" });
if (tscVersion.error || tscVersion.status !== 0) {
  console.error(
    "tsc is not available. Install TypeScript globally (npm i -g typescript) or locally in node_modules and retry.",
  );
  process.exit(1);
}
console.log(`Using ${tscVersion.stdout.trim()} (${useLocalTsc ? "local" : "global"})`);
const majorMatch = /Version\s+(\d+)/.exec(tscVersion.stdout);
const major = majorMatch ? Number(majorMatch[1]) : NaN;
if (!Number.isFinite(major) || major < 5) {
  console.error("TypeScript 5 or newer is required (paths without baseUrl).");
  process.exit(1);
}

const configDir = mkdtempSync(join(tmpdir(), "pi-typecheck-"));
const configPath = join(configDir, "tsconfig.json");
let exitCode = 1;
try {
  writeFileSync(
    configPath,
    JSON.stringify(
      {
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          skipLibCheck: true,
          types: ["node"],
          typeRoots: [slash(typesRoot)],
          paths: { "@earendil-works/pi-coding-agent": [slash(join(piDir, "dist", "index.d.ts"))] },
        },
        include: [slash(join(repoRoot, "extensions", "*.ts"))],
      },
      null,
      2,
    ),
  );

  console.log(`Type-checking against pi ${version}`);
  const result = runTsc(
    ["-p", useLocalTsc ? configPath : `"${configPath}"`],
    { stdio: "inherit" },
  );
  if (result.error) {
    console.error(`Failed to run tsc: ${result.error.message}`);
  } else {
    exitCode = result.status ?? 1;
  }
} finally {
  rmSync(configDir, { recursive: true, force: true });
}
process.exit(exitCode);
