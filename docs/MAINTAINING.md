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

Publishing uses npm **Trusted Publishing** from GitHub Actions (OIDC), so no
long-lived npm token is stored in the repository. Configure the trusted
publisher once on npmjs.com:

- package: `pi-env-loader` → Settings → Trusted publishing → GitHub Actions;
- repository: `mucklorna/pi-env-loader`;
- workflow filename: `release.yml`;
- allowed action: `npm publish` (or `npm stage publish` if you prefer manual 2FA
  approval of staged releases).

Note: npm does not allow a granular access token that bypasses 2FA to manage
trusted publishers; configure it through the npmjs.com package settings or a
web-login session.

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
5. Open a PR for the release commit and merge it after CI passes (main is
   protected by a ruleset). Then push the tag:
   ```bash
   git push origin vX.Y.Z
   ```
6. The `Release` workflow runs tests, publishes the package to npm with
   provenance (`npm publish --provenance --access public`), and creates a
   GitHub Release with generated notes from the tag.
7. Verify `npm view pi-env-loader@X.Y.Z`, the CI run, CodeQL analysis, and the
   published release page.
8. For the first publication of a brand-new minor/major version, confirm the
   npm package page and the pi.dev package gallery list it.

## Triage labels

Use `bug`, `enhancement`, `documentation`, `security`, `good first issue`, and
`help wanted`. Security reports are handled privately via `SECURITY.md`, not in
public issues.
