# Changelog

All notable changes to this project are documented in this file. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- The `Release` workflow fails fast when the pushed tag does not match the
  `package.json` version, and skips the npm publish and GitHub release steps
  when they already exist, so a re-run tag is safe.

## [0.1.1] - 2026-12-16

### Added

- npm distribution: `pi install npm:pi-env-loader`, plus npm install
  instructions and version/download badges in the README.

### Changed

- The `Release` workflow publishes tagged versions to npm with provenance
  through GitHub Actions OIDC trusted publishing before creating the GitHub
  Release.

## [0.1.0] - 2026-12-16

### Added

- Initial implementation: dotenv parser, `${VAR}` expansion, `!command` values,
  precedence rules, denylist, trusted-project gating, and quiet-by-default
  reporting.
- `owned` option on `applyEnvFiles` and `releaseOwnedEnv` for refreshing and
  cleaning up loader-written values.
- Testable `handleSessionStart`, `report`, and `resolveAgentDir` seams plus 66
  tests covering lifecycle, trust gating, denylist, diagnostics, parser edge
  cases, and the real default file reader and shell runner (100% line/function
  coverage of the extension).
- English README, `docs/ARCHITECTURE.md`, `CONTRIBUTING.md`, `SECURITY.md`,
  `CODE_OF_CONDUCT.md`, and `docs/MAINTAINING.md`.
- GitHub community files: issue forms, pull request template, `CODEOWNERS`,
  Dependabot configuration, `.editorconfig`, CI (Linux/Windows tests plus
  typecheck), CodeQL, and Release workflows, labels/topics guidance, and README
  status badges.
- Expanded package keywords and repository topics for pi.dev package discovery
  (`pi-package`, `pi-extension`, `pi-coding-agent`, dotenv, environment, MCP).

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

### Changed

- `tests/typecheck.mjs` checks that `tsc` and `@types/node` are available, logs
  the TypeScript version, handles spawn errors, and cleans up its temp config.
- `tests/typecheck.mjs` prefers a local `node_modules/typescript` binary and
  falls back to global `tsc`; CI workflows use SHA-256-capable
  `actions/checkout@v7` and `actions/setup-node@v7`.

[Unreleased]: https://github.com/mucklorna/pi-env-loader/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/mucklorna/pi-env-loader/releases/tag/v0.1.1
[0.1.0]: https://github.com/mucklorna/pi-env-loader/releases/tag/v0.1.0
