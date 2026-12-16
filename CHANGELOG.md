# Changelog

All notable changes to this project are documented in this file. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed

- Loader-written values are refreshed on repeated `session_start` (`/reload`,
  `new`, `resume`, `fork`) and released on `session_shutdown`, so edits and
  secret rotation apply without restarting pi and trusted-project values no
  longer leak into the next project. Externally changed values are preserved.
- A failed `!command` no longer echoes the command line or stderr into
  notifications; only exit code, signal, or error code is shown.
- `PI_CODING_AGENT_DIR` is resolved like pi: an empty value means "unset" and a
  leading `~` expands to the home directory.
- `PI_CODING_AGENT_DIR` and `PI_CODING_AGENT_SESSION_DIR` are denylisted, along
  with `LD_AUDIT`, `DYLD_LIBRARY_PATH`, and `DYLD_FALLBACK_LIBRARY_PATH`.
- Windows case-insensitive environment: a later file overrides a loader-owned
  key even when its case differs.
- `export` followed by a tab or several spaces is accepted; CR-only files parse;
  an empty `!command` is reported instead of applied; unterminated quotes and
  trailing text after a closing quote are reported.
- A timed-out `!command` is reported as `timed out` rather than a generic
  `signal SIGTERM`; signal and error-code failures are described without the
  error message.
- Testable extension factory: the ownership map lives per instance instead of
  module state, and `session_shutdown` behavior is covered by tests.
- Problem notifications are capped at five entries with a count of the rest.
- `tests/typecheck.mjs` resolves `PI_CODING_AGENT_DIR` like pi (empty, `~`),
  requires TypeScript 5+, and `CHANGELOG.md` is included in the package.
- Verbose summary counts keys once and reports files actually read; diagnostics
  use a consistent `file: line N:` format; missing `${VAR}` names are reported
  once.

### Added

- `owned` option on `applyEnvFiles` and `releaseOwnedEnv` for refreshing and
  cleaning up loader-written values.
- Testable `handleSessionStart`, `report`, and `resolveAgentDir` seams plus
  tests covering lifecycle, trust gating, denylist, diagnostics, parser edge
  cases, and the real default file reader and shell runner (100% line/function
  coverage of the extension).
- `CHANGELOG.md`; README, `docs/ARCHITECTURE.md`, `CONTRIBUTING.md`, and
  `SECURITY.md` in English.
- GitHub Actions CI (tests on Linux and Windows, typecheck against pi) and
  GitHub repository metadata/badges.

### Changed

- `tests/typecheck.mjs` checks that `tsc` and `@types/node` are available, logs
  the TypeScript version, handles spawn errors, and cleans up its temp config.

## [0.1.0]

Initial implementation: dotenv parser, `${VAR}` expansion, `!command` values,
precedence rules, denylist, trusted-project gating, and quiet-by-default
reporting.
