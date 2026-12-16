# Security Policy

## Supported versions

Security fixes are applied to the latest released version on the `main` branch.

## Reporting a vulnerability

Do not open a public issue for a vulnerability or include real secrets in any
report. Use GitHub's private vulnerability reporting for this repository:

<https://github.com/mucklorna/pi-env-loader/security/advisories/new>

Please include the affected version, a minimal reproduction, and the impact.

## Threat model

`pi-env-loader` reads dotenv files into pi's own process environment:

- The user file `~/.pi/agent/.env` is always read.
- The project file `<cwd>/.pi/.env` is read only when pi reports the project as
  trusted (`ctx.isProjectTrusted()`). This trust boundary is the main security
  boundary: a trusted project's `.env` can execute arbitrary commands through
  `!command` by design.
- Files from an untrusted project are never read.

Protections inside the loader:

- Real environment variables are never overwritten, and loader-written values
  are released when a session is torn down so they do not leak into another
  project.
- The denylist (`DENIED_KEYS`) blocks environment names that control process
  startup or pi's own configuration. It is best-effort defense-in-depth, not a
  security boundary.
- Notifications and diagnostics never contain values, command text, or stderr.
  A failed `!command` reports only an exit code, signal, or error code.
- `!command` values run through the platform shell with stderr discarded and a
  10-second timeout per command.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design rationale
and the Known limitations section of the README for documented trade-offs.
