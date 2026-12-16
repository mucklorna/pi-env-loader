# Maintaining pi-env-loader

This file is the maintainer checklist for the GitHub repository and for
releases. It assumes the GitHub Flow (trunk-based) model described in
[CONTRIBUTING.md](../CONTRIBUTING.md).

## Branching model

- `main` is the only long-lived branch and is always releasable.
- Work happens in short-lived branches created from `main`:
  - `feat/<slug>` — new behavior
  - `fix/<slug>` — bug fixes and hardening
  - `docs/<slug>` — documentation only
  - `chore/<slug>` — tooling, CI, dependencies
- Open a pull request into `main`; CI must be green and review is required.
- Prefer squash merge with a Conventional Commit title; delete the head branch
  after merge.
- Releases are annotated tags (`vMAJOR.MINOR.PATCH`) on `main`; there are no
  long-lived `develop` or `release/*` branches for this small single-file
  extension.
- Hotfixes use a `fix/<slug>` branch from `main`, a patch release tag, and the
  same PR + CI flow.

## Recommended GitHub repository settings

Configure these once in the repository settings (not stored in git):

- **General**: description from `package.json`, homepage
  `https://github.com/mucklorna/pi-env-loader#readme`, topics such as `pi`,
  `pi-extension`, `dotenv`, `environment`, `secrets`, `typescript`.
- **Default branch**: `main`.
- **Ruleset / branch protection for `main`**:
  - require a pull request before merging (at least one approval when a second
    maintainer exists; a solo maintainer can use 0 approvals with status checks);
  - require status checks: `Test (ubuntu-latest)`, `Test (windows-latest)`,
    `Typecheck`, and `Analyze (javascript-typescript)`;
  - require branches to be up to date before merging;
  - require conversation resolution;
  - require linear history;
  - block force pushes and branch deletion;
  - allow squash merging and automatically delete head branches.
- **Security**: enable private vulnerability reporting (Security → Advisories),
  Dependabot alerts, secret scanning, and push protection.
- **Actions**: default workflow permissions read-only; workflows declare their
  own `permissions`.
- **Merge button**: enable squash merge; disable merge commits and rebase
  merges to keep history linear.

## Release checklist

1. Update `package.json` version and move `CHANGELOG.md` entries under the new
   version with the release date; add compare links.
2. Run locally:
   ```bash
   bun test
   bun test --coverage
   node tests/typecheck.mjs
   ```
3. Commit `chore(release): vX.Y.Z` with a short "why" body.
4. Create an annotated tag:
   ```bash
   git tag -a vX.Y.Z -m "vX.Y.Z"
   ```
5. Push `main` and the tag:
   ```bash
   git push origin main
   git push origin vX.Y.Z
   ```
6. The `Release` workflow runs tests and creates a GitHub Release with
   generated notes from the tag.
7. Verify the CI run, CodeQL analysis, and the published release page.

## Triage labels

Use `bug`, `enhancement`, `documentation`, `security`, `good first issue`, and
`help wanted`. Security reports are handled privately via `SECURITY.md`, not in
public issues.
