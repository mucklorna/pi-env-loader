# Contributing

Thanks for considering a contribution to `pi-env-loader`.

## Requirements

- [Bun](https://bun.sh) 1.4 or newer for the test suite.
- Node.js 22.19 or newer for the typecheck script.
- TypeScript 5 or newer (`tsc` on `PATH`) and pi's type declarations for
  typechecking. You can use an installed pi release or install dev-only packages
  locally.

## Development setup

```bash
git clone https://github.com/mucklorna/pi-env-loader.git
cd pi-env-loader
bun test
bun test --coverage
node tests/typecheck.mjs
```

`tests/typecheck.mjs` resolves pi's types in this order:

1. `node_modules/@earendil-works/pi-coding-agent` in this repository;
2. the installed pi release under `PI_CODING_AGENT_DIR` (or
   `~/.pi/agent/install/releases/<current>`).

If pi is not installed, provide the dev-only packages without touching
`package.json`:

```bash
npm install --no-save --no-package-lock \
  typescript@7.0.2 @types/node@22.19.19 @earendil-works/pi-coding-agent@1.10.0
node tests/typecheck.mjs
```

The extension itself has no runtime npm dependencies: runtime code may import
only `node:*` builtins and use `import type` from
`@earendil-works/pi-coding-agent`.

## Guidelines

- Keep behavior changes and refactorings separate, and add a failing test before
  a fix or feature (`bun test`).
- Test names should state the behavior (`parses key=value, ignores comments and
  blanks`); prefer injected dependencies over mocks of real files or processes.
- Never include a value, command text, or stderr from a dotenv file in a
  diagnostic or notification.
- Add JSDoc to every exported symbol and update the README, `docs/ARCHITECTURE.md`,
  and `CHANGELOG.md` when user-visible behavior, the public API, or the structure
  changes.
- Keep the extension in the single file `extensions/env-loader.ts`; the project
  is intentionally small.
- Run `bun test` and `node tests/typecheck.mjs` before opening a pull request.
- Use Conventional Commit messages (`feat(scope): ...`, `fix(scope): ...`,
  `docs(scope): ...`) and explain the "why" in the commit body.

## Reporting security issues

Please do not open a public issue for a vulnerability. See
[SECURITY.md](../SECURITY.md) for private reporting.
