# pi-env-loader

[![CI](https://github.com/mucklorna/pi-env-loader/actions/workflows/ci.yml/badge.svg)](https://github.com/mucklorna/pi-env-loader/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![pi extension](https://img.shields.io/badge/pi-extension-blue)](https://pi.dev)
[![npm version](https://img.shields.io/npm/v/pi-env-loader)](https://www.npmjs.com/package/pi-env-loader)
[![npm downloads](https://img.shields.io/npm/dw/pi-env-loader)](https://www.npmjs.com/package/pi-env-loader)
[![Tests](https://img.shields.io/badge/tests-66%20passing-brightgreen)](tests/env-loader.test.ts)
[![Coverage](https://img.shields.io/badge/coverage-100%25-brightgreen)](tests/env-loader.test.ts)
[![Runtime: Bun >=1.4](https://img.shields.io/badge/runtime-Bun%20%3E%3D1.4-black?logo=bun&logoColor=white)](https://bun.sh)
[![TypeScript: strict](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](tests/typecheck.mjs)
[![Platforms](https://img.shields.io/badge/CI-Linux%20%7C%20Windows-blue)](https://github.com/mucklorna/pi-env-loader/actions/workflows/ci.yml)
[![Last commit](https://img.shields.io/github/last-commit/mucklorna/pi-env-loader)](https://github.com/mucklorna/pi-env-loader/commits/main)
[![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-fe5196?logo=conventionalcommits&logoColor=white)](https://conventionalcommits.org)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Contributor Covenant](https://img.shields.io/badge/Contributor%20Covenant-2.1-4baaaa.svg)](CODE_OF_CONDUCT.md)

Load dotenv files into [pi](https://pi.dev) sessions. The variables reach every
child process pi spawns — the `bash`/`powershell` tools, CLIs such as `glab`,
and `${VAR}` substitution in `mcp.json` — without touching your operating
system's environment. They are also visible to the pi process itself, are
refreshed on every session start, and are removed when the session is torn down.

## Why

pi has no built-in way to inject environment variables for a session. Its shell
tool builds the child environment from `process.env` at command time, so setting
`process.env` from an extension scopes the variables to pi.

## Install

From npm:

```bash
pi install npm:pi-env-loader
```

From GitHub:

```bash
pi install git:github.com/mucklorna/pi-env-loader
```

Or load it once, without installing:

```bash
pi -e ./extensions/env-loader.ts
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — module map, lifecycle,
  design decisions, testing strategy.
- [CHANGELOG.md](CHANGELOG.md) — notable changes.
- [CONTRIBUTING.md](CONTRIBUTING.md) — development setup, guidelines, and
  branching model.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — community standards.
- [SECURITY.md](SECURITY.md) — threat model and private vulnerability reporting.
- [docs/MAINTAINING.md](docs/MAINTAINING.md) — branch-protection settings and
  release checklist for maintainers.

## Files

| File | Read when |
|---|---|
| `~/.pi/agent/.env` | always |
| `<cwd>/.pi/.env` | only when the project is trusted |

`PI_CODING_AGENT_DIR` overrides the agent directory. An empty value means
"unset", and a leading `~` expands to the home directory, matching pi.

## Format

```dotenv
# comment
KEY=value
export KEY2="a b"
KEY3=${KEY}              # ${VAR} expansion from what is already set
SECRET=!pass show x/y    # !command: run it and use stdout
```

- `#` comments, blank lines, and an optional `export` prefix (followed by a
  space or tab).
- Key names match `[A-Za-z_][A-Za-z0-9_]*`; other names are reported, not
  silently skipped.
- Single quotes mean a literal (no expansion); double quotes and unquoted values
  expand `${VAR}`.
- A missing `${VAR}` becomes an empty string and is reported. Repeated
  references to the same missing name are reported once.
- An unterminated quote — or trailing text after a closing quote, such as
  `KEY="a" # note` — is reported. The value is kept as written.
- Escapes are kept literally: `"a\nb"` yields `a\nb`, and `\"` stays `\"`.
  Use single quotes for a literal `${VAR}`.
- A value that is entirely `!command` is executed, and its trimmed stdout is used
  (the same convention as `mcp.json`). An empty `!command` is reported and not
  applied. `${VAR}` inside a `!command` is not expanded by the loader; the shell
  inherits already-applied variables (`$VAR` on POSIX, `%VAR%` on Windows).

## Precedence and lifecycle

Real environment > project file > user file. A value already present in the
environment is never overwritten, which also protects `PATH` and `NODE_OPTIONS`.

On every `session_start` the loader refreshes the values it wrote earlier: if a
key still holds the recorded value it is released and applied from the files
again, so edits and rotated secrets take effect on `/reload` and `!command`
re-runs. A key removed from the files disappears from the environment. Values
changed by something else are left alone. On `session_shutdown` (reload, new,
resume, fork) the loader removes the values it still owns, so a trusted
project's variables do not leak into the next project.

## Safety

- Denylisted names are skipped: `PATH`, `NODE_OPTIONS`, `NODE_PATH`, `LD_PRELOAD`,
  `LD_LIBRARY_PATH`, `LD_AUDIT`, `DYLD_INSERT_LIBRARIES`, `DYLD_LIBRARY_PATH`,
  `DYLD_FALLBACK_LIBRARY_PATH`, `BASH_ENV`, `ENV`, `PROMPT_COMMAND`,
  `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR`.
- The denylist is best-effort defense-in-depth, not the security boundary: a
  trusted project can still run `!command`. The boundary is project trust.
- The project file is read only in a trusted project.
- Messages name keys only, never values. A failed `!command` reports its exit
  code, signal, or error code — never the command text or stderr.
- Quiet by default; set `PI_ENV_LOADER_VERBOSE=1` for a summary (it can also be
  set inside a dotenv file — the flag is checked after applying).

## Example

`~/.pi/agent/.env`:

```dotenv
GITLAB_HOST=gitlab.example.com
GITLAB_TOKEN=!pass show gitlab/token
CONTEXT7_API_KEY=ctx7sk-...
```

`~/.pi/agent/mcp.json`:

```json
{
  "mcpServers": {
    "context7": {
      "url": "https://mcp.context7.com/mcp",
      "headers": { "Authorization": "Bearer ${CONTEXT7_API_KEY}" }
    }
  }
}
```

## Known limitations

- An inline `#` after a value is kept as part of it: `K=v # note` yields `v # note`.
- A read error other than "file missing" (for example, permissions) is treated as
  absent, silently.
- `!command` runs synchronously on every `session_start`, sequentially, with a
  10-second timeout per command (no total budget). It uses the platform shell —
  `cmd.exe` on Windows — not pi's preferred bash.
- No multiline values and no escape sequences.
- No warning is issued for a world-readable `.env`.
- Agent-dir resolution mirrors pi for `~` and empty values, but does not expand
  `file://` or MSYS paths and assumes `PI_CODING_AGENT_DIR` / `.pi` (a renamed
  pi build with a different config dir is not supported).
- Diagnostics are sent via `ui.notify`; modes without a UI (print, json) show
  nothing.
- If `/reload` fails to load the extension, values released on shutdown stay
  unset until a later successful start.
- On POSIX key names are case-sensitive; the uppercase normalization used for
  Windows affects denylist and ownership checks only.

## Develop

```bash
git clone https://github.com/mucklorna/pi-env-loader.git
cd pi-env-loader
bun test
bun test --coverage
node tests/typecheck.mjs
```

Tests run under `bun`; `tests/typecheck.mjs` needs a global `tsc` (version 5 or
newer) and either a local `node_modules` or an installed pi release with
`@types/node`. Only `extensions/*.ts` is type-checked. If pi is not installed,
see [CONTRIBUTING.md](CONTRIBUTING.md) for the dev-only install command.

CI runs `bun test` on Linux and Windows and typechecks against pi on Linux.

## License

[MIT](LICENSE)
