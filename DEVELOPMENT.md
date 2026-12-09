# Development

## Requirements

- Node 24 and pnpm (`corepack enable`)
- Python 3.14 first on `PATH` (Lambda bundling and the Python function tests)
- Docker running (CDK synth bundles the Python Lambda functions in a container)

Install with `cd cdk && pnpm install`. The husky hooks install themselves and validate commit messages with commitlint (conventional commits).

## Checks

Run from `cdk/`. CI runs the same steps (`.github/workflows/pr-validation.yaml`).

```sh
pnpm test            # Python function tests, tsc --noEmit, vitest
pnpm lint:check      # eslint and prettier --check (pnpm lint fixes eslint findings)
SUPERWERKER_VERSION=0.0.0-dev SUPERWERKER_ASSET_BUCKET=placeholder AWS_DEFAULT_REGION=us-east-1 pnpm synth
pnpm verify-assets   # cdk-assets must read the asset manifest written by synth
pip install cfn-lint==1.62.0 && pnpm lint:cfn   # cfn-lint on cdk.out, configured in cdk/.cfnlintrc
```

Keep the cfn-lint version in sync with the workflow. Each ignored rule in `cdk/.cfnlintrc` carries its reason.

## Release

`.github/workflows/fork-release.yml` builds, tests, synthesizes, uploads to S3 and creates the GitHub Release. Trigger it with a `v<major>.<minor>.<patch>-tk.<n>` tag or manually. Setup and variables: [docs/fork-release.md](docs/fork-release.md).

## Upstream sync

`upstream-main` mirrors `superwerker/superwerker` `main` (fast-forward only). Merge it into `main` with a merge commit; never squash or rebase, because releases are pinned to tags. Files the fork deleted (upstream's test pipeline and `tests/`, release and stale-bot workflows) show up as modify/delete conflicts when upstream edits them; resolve by keeping the deletion.

`templates/` (pre-CDK CloudFormation) is still read by `cdk/src/stacks/security-hub.ts` and by the parity tests in `cdk/test/`, so it stays.
