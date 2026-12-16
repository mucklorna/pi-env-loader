## Summary

<!-- What problem does this change solve and why? -->

## Related issues

<!-- Closes #123, or write "none" -->

## How was this tested?

- [ ] `bun test`
- [ ] `bun test --coverage` (100% lines/functions)
- [ ] `node tests/typecheck.mjs`
- [ ] Manual verification (describe below)

<!-- Add commands, output, or scenarios. Remove this line if nothing manual was done. -->

## Checklist

- [ ] Tests were added or updated and the test names state the behavior.
- [ ] No value, command text, or stderr from a dotenv file is written to a diagnostic or notification.
- [ ] No runtime npm dependencies were added; the pi import stays type-only.
- [ ] User-visible changes are reflected in the README, `docs/ARCHITECTURE.md`, and `CHANGELOG.md`.
- [ ] Commits follow Conventional Commits and explain the "why" in the body.
