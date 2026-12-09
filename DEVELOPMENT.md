# Development

## Requirements

- Node 26 (`.nvmrc`) and pnpm. Node 25+ no longer ships corepack: `npm install -g corepack && corepack enable`, or install pnpm globally at the `packageManager` version in `cdk/package.json`.
- [uv](https://docs.astral.sh/uv/) for cfn-lint
- `python3` on `PATH` (`test/functions/rootmail-ops-santa.test.ts` runs the RootMail stackset's inline Python Lambda)

Install with `cd cdk && pnpm install`. The husky hooks install themselves and validate commit messages with commitlint (conventional commits).

## Checks

Run from `cdk/`. CI runs the same steps (`.github/workflows/pr-validation.yaml`).

```sh
pnpm lint:check      # eslint and prettier --check (pnpm lint fixes eslint findings)
pnpm typecheck       # tsc --noEmit
pnpm test            # vitest
SUPERWERKER_VERSION=0.0.0-dev SUPERWERKER_ASSET_BUCKET=placeholder AWS_DEFAULT_REGION=us-east-1 pnpm synth
pnpm verify-assets   # cdk-assets must read the asset manifest written by synth
pnpm lint:cfn        # cfn-lint on cdk.out via uvx, configured in cdk/.cfnlintrc
```

The cfn-lint version is pinned in the `lint:cfn` script. Each ignored rule in `cdk/.cfnlintrc` carries its reason.

## Release

`.github/workflows/fork-release.yml` builds, tests, synthesizes, uploads to S3 and creates the GitHub Release. Trigger it with a `v<major>.<minor>.<patch>-tk.<n>` tag or manually. Setup and variables: [docs/fork-release.md](docs/fork-release.md).

## Upstream sync

`upstream-main` mirrors `superwerker/superwerker` `main` (fast-forward only). Merge it into `main` with a merge commit; never squash or rebase, because releases are pinned to tags. Files the fork deleted (upstream's test pipeline and `tests/`, release and stale-bot workflows, `templates/`, the GuardDuty, Security Hub and Backup components) show up as modify/delete conflicts when upstream edits them; resolve by keeping the deletion.
