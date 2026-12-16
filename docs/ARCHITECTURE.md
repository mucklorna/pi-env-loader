# Architecture

`pi-env-loader` is a single-file [pi](https://pi.dev) extension that loads
dotenv files into `process.env` for the duration of a session. Everything in
`extensions/env-loader.ts` is organized around one boundary: pure parsing and
policy functions, one side-effecting applier with injected dependencies, and a
thin wiring layer that talks to pi.

## Module map

| Section in `extensions/env-loader.ts` | Responsibility |
|---|---|
| `parseEnv`, `unwrapValue`, `expandValue` | Pure dotenv parsing and `${VAR}` expansion. No filesystem, no environment access. |
| `DENIED_KEYS`, `envFilesFor`, `resolveAgentDir` | Pure policy: which files to read, which names to reject, how to resolve pi's agent directory. |
| `applyEnvFiles`, `releaseOwnedEnv`, `resolveEntry` | Apply parsed entries to a target environment. Filesystem reads and `!command` execution are injected (`readFile`, `runCommand`) and default to real `readFileSync` / `execSync` in the wiring. |
| `report`, `handleSessionStart`, default export | pi wiring: notifications, session lifecycle (`session_start`, `session_shutdown`), and the per-instance ownership map. |

Dependencies point one way:

```
extension entry -> handleSessionStart/report -> applyEnvFiles -> pure core
                                                     |
                                             injected adapters
                                         (env, readFile, runCommand)
```

No infrastructure leaks into the core: tests call the exported functions with
fake environments and files, while the default export supplies the real ones.

## Lifecycle and ownership

1. On `session_start`, prefer the real environment: a key already present in
   `env` is never overwritten. The project file is loaded only when pi reports
   the project as trusted.
2. On every `session_start`, values written by the previous start are released
   first if they still hold the recorded value. Files are then applied fresh.
   This makes `/reload`, `new`, `resume`, and `fork` pick up edits and re-run
   `!command`, while externally changed values stay untouched.
3. On `session_shutdown` the extension releases the values it still owns, so a
   trusted project's variables do not leak into the next project or session.

The ownership map (`Map<string, string>` from key to written value) lives in
the default-export factory closure, one map per extension instance, not in
module state. pi's `/reload` clears the extension module cache and emits
`session_shutdown` before `session_start`; keeping the map per instance avoids
depending on shared module scope.

## Format and resolution

- Syntax: `KEY=VALUE`, optional `export` prefix followed by whitespace,
  `#` comments, blank lines; LF, CRLF, and CR line endings; a leading BOM is
  ignored by trimming.
- Keys match `[A-Za-z_][A-Za-z0-9_]*`; invalid lines are reported with
  `file: line N:`.
- Single quotes are literal (no expansion); double quotes and unquoted values
  expand `${NAME}`. A missing name becomes an empty string and is reported
  once. Escapes are kept literally and multiline values are not supported.
- Unterminated quotes and trailing text after a closing quote are reported;
  the value is still kept as written.
- A value that starts with `!` after leading whitespace is executed through the
  platform shell (`cmd.exe` on Windows), with a 10-second timeout per command.
  Empty commands are reported and not applied. stderr is discarded so failures
  cannot echo secrets; diagnostics contain only exit status, signal, or error
  code — never the command text, stderr, or `error.message`.
- `${VAR}` inside a `!command` is not expanded by the loader; the shell
  inherits variables already applied to the environment.

## Design decisions

### Precedence and non-overwrite

Real environment > trusted project file > user file. A key present in the real
environment is kept (`skipped` with reason `existing`) and a value the loader
itself wrote may be overridden by a later file. This protects `PATH` and
`NODE_OPTIONS` and keeps the loader from shadowing explicit shell settings.

### Denylist as defense-in-depth

`DENIED_KEYS` blocks names that control process startup or pi's own config:
`PATH`, `NODE_OPTIONS`, `NODE_PATH`, `LD_PRELOAD`, `LD_LIBRARY_PATH`,
`LD_AUDIT`, `DYLD_INSERT_LIBRARIES`, `DYLD_LIBRARY_PATH`,
`DYLD_FALLBACK_LIBRARY_PATH`, `BASH_ENV`, `ENV`, `PROMPT_COMMAND`,
`PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR`.

The list is best-effort, not a security boundary: a trusted project can still
execute arbitrary code through `!command`, so the actual boundary is project
trust (`ctx.isProjectTrusted()`). The denylist only prevents accidental or
sneaky environment-based hooks in files the user is willing to load.

### Diagnostics never contain values

All problems and verbose summaries mention keys, files, and line numbers only.
Verbose output (`PI_ENV_LOADER_VERBOSE=1`, which may also be set inside a dotenv
file) shows skipped keys and unique applied-key/file counts (`filesRead`).
Problem notifications are capped at five entries with a count of the rest.

### Agent directory mirror

The extension cannot import pi's `getAgentDir` as a runtime value (the pi import
is type-only), so `resolveAgentDir` mirrors its common behavior: an empty
`PI_CODING_AGENT_DIR` means "unset" and a leading `~` expands to the home
directory. `file://` URLs, MSYS paths, and renamed pi builds with a different
config directory are not supported; this is documented in the README.

### Deliberate non-goals

Multiline values, escape sequences, inline `#` comments, a world-readable
`.env` warning, distinguishing read errors from a missing file, and an
asynchronous or parallel `!command` runner are intentional simplifications for
this scope. See the Known limitations section of the README.

## Testing strategy

- Unit tests cover the pure core and the applier with injected `env`,
  `readFile`, and `runCommand`.
- Lifecycle tests cover repeated `session_start`, `session_shutdown`, trust
  gating, agent-dir resolution, reporting, and the extension factory using a
  fake `pi` object.
- Integration-style tests exercise the real default file reader and platform
  shell runner against temporary files and short commands.
- `node tests/typecheck.mjs` type-checks `extensions/*.ts` against an installed
  pi release (or local `node_modules`) without adding runtime dependencies.
- CI runs `bun test` on Linux and Windows and the typecheck job on Linux.
