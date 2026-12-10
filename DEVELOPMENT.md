# Development

## Requirements

- Node 26 (`.nvmrc`) and pnpm. Node 25+ no longer ships corepack: `npm install -g corepack && corepack enable`, or install pnpm globally at the `packageManager` version in the root `package.json`.
- [uv](https://docs.astral.sh/uv/) for cfn-lint
- `python3` on `PATH` (`test/functions/rootmail-ops-santa.test.ts` runs the RootMail stackset's inline Python Lambda)

## Layout

The repo is a pnpm workspace (`pnpm-workspace.yaml`) with one lockfile at the root:

- `cdk/`: the superwerker CDK app.
- `cleanup/close-org-accounts-cdk/`: the CDK app that closes suspended test accounts.
- Root `package.json`: repo-wide tooling (husky, commitlint, lint-staged, prettier, eslint) and scripts that run across the packages.

Versions both packages use are set once in the `catalog:` of `pnpm-workspace.yaml` and referenced as `catalog:` in the package manifests.

Install with `pnpm install` at the root; running it in a package folder installs the whole workspace too. The husky hooks (`.husky/`) install themselves, run lint-staged on commit and validate commit messages with commitlint (conventional commits).

## Checks

CI runs the same steps (`.github/workflows/pr-validation.yaml`, `.github/workflows/cleanup-app.yaml`).

From the root:

```sh
pnpm lint:check      # eslint over both packages and prettier --check (pnpm lint fixes eslint findings)
pnpm typecheck       # tsc --noEmit in each package
pnpm test            # vitest in each package
pnpm format          # prettier --write (cached in .cache/prettier/)
```

`tsc` and `eslint` keep caches in `.cache/` (gitignored). Delete it if results look stale: the eslint cache is per file, so a change to one file does not re-check type-aware rules in files that depend on it.

From `cdk/`:

```sh
SUPERWERKER_VERSION=0.0.0-dev SUPERWERKER_ASSET_BUCKET=placeholder AWS_DEFAULT_REGION=us-east-1 pnpm synth
pnpm verify-assets   # cdk-assets must read the asset manifest written by synth
pnpm lint:cfn        # cfn-lint on cdk.out via uvx, configured in cdk/.cfnlintrc
```

The cfn-lint version is pinned in the `lint:cfn` script. Each ignored rule in `cdk/.cfnlintrc` carries its reason.

Lambda asset hashes are taken from the bundles. `cdk/src/constructs/bundling.ts` holds the esbuild options of every `NodejsFunction`; changing it, a bundled dependency, or the workspace layout changes the asset hashes.

## Release

`.github/workflows/fork-release.yml` builds, tests, synthesizes, uploads to S3 and creates the GitHub Release. Trigger it with a `v<major>.<minor>.<patch>-tk.<n>` tag or manually. Setup and variables: [docs/fork-release.md](docs/fork-release.md).

## Upstream sync

`upstream-main` mirrors `superwerker/superwerker` `main` (fast-forward only). Merge it into `main` with a merge commit; never squash or rebase, because releases are pinned to tags. Files the fork deleted (upstream's test pipeline and `tests/`, release and stale-bot workflows, `templates/`, the GuardDuty, Security Hub and Backup components, `docs/adrs/backup.md`, `docs/adrs/guardduty.md`, `docs/adrs/securityhub.md`) show up as modify/delete conflicts when upstream edits them; resolve by keeping the deletion.
