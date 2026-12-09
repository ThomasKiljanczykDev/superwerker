# superwerker fork

This repo is a personal fork of [superwerker](https://github.com/superwerker/superwerker).
It deploys a Control Tower landing zone and AWS Organizations setup as CloudFormation, generated with CDK.

- Remote `fork` is `ThomasKiljanczykDev/superwerker`. Push branches there.
- Remote `origin` is upstream. Never push to `origin`.
- Upstream sync and merge strategy: [DEVELOPMENT.md](DEVELOPMENT.md#upstream-sync).
  Release, versioning (`v<upstream>-tk.<n>`), and the asset bucket: [docs/fork-release.md](docs/fork-release.md).

## Layout

The repo is a pnpm workspace (`pnpm-workspace.yaml`) with one root `pnpm-lock.yaml`.

- Root: repo-wide tooling (eslint, prettier, husky hooks in `.husky/`, commitlint, lint-staged) and workspace scripts.
  Shared versions live in the `catalog:` of `pnpm-workspace.yaml`.
- `cdk/`: the superwerker CDK app.
  - `src/index.ts`: app entry, cdk-nag checks and acknowledgements, asset bucket.
  - `src/stacks/`: the root stack `superwerker.ts` and one nested stack per component.
  - `src/constructs/`: custom resources and their providers.
  - `src/functions/`: Lambda handlers, bundled by `NodejsFunction`. Shared helpers in `src/functions/utils/`.
  - `src/scripts/`: release and verification scripts, run with `tsx`.
  - `test/`: stack tests, `snapshot.test.ts` (all templates), handler tests in `test/functions/`.
- `cleanup/close-org-accounts-cdk/`: a separate CDK app with one Python Lambda that closes suspended accounts.
- `.cache/` (ignored by Git): the eslint and prettier caches and `pnpm compare` baselines.
  Each package keeps `.cache/tsc.tsbuildinfo`.

## Commands

Install: `pnpm install --frozen-lockfile` at the root.

From the root:

| Command | Does |
|---|---|
| `pnpm lint` | eslint with `--fix` |
| `pnpm lint:check` | eslint and `prettier --check`, as in CI |
| `pnpm format` | `prettier --write` (cached in `.cache/prettier/`) |
| `pnpm typecheck` | `tsc --noEmit` in each package |
| `pnpm test` | vitest in each package. `pnpm test -u` updates the snapshots in `cdk/test/__snapshots__/` |
| `pnpm compare` | runs `pnpm compare` of `cdk/`, see [Verify a change](#verify-a-change) |

From `cdk/`:

| Command | Does |
|---|---|
| `SUPERWERKER_VERSION=0.0.0-ci SUPERWERKER_ASSET_BUCKET=ci-placeholder-bucket AWS_DEFAULT_REGION=us-east-1 pnpm synth` | synthesizes into `cdk.out/` |
| `pnpm verify-assets` | checks that `cdk-assets` reads the asset manifest in `cdk.out/` |
| `pnpm lint:cfn` | cfn-lint on `cdk.out/` through `uvx`. Needs [uv](https://docs.astral.sh/uv/) |

From `cleanup/close-org-accounts-cdk/`: `AWS_DEFAULT_REGION=us-east-1 pnpm synth`.

Requirements and tool versions: [DEVELOPMENT.md](DEVELOPMENT.md#requirements).

## Verify a change

1. At the root, run `pnpm lint:check`, `pnpm typecheck`, and `pnpm test`.
2. In `cdk/`, run synth, `pnpm verify-assets`, and `pnpm lint:cfn`.
3. If the change touches `cleanup/close-org-accounts-cdk/`, run synth there.
4. Run `pnpm compare`. Exit status 0 is required, or every failing item must be intended.

`pnpm compare` synthesizes both apps at a git ref in a temporary worktree,
and caches the result in `.cache/baseline/<sha>/` at the root.
It then synthesizes the working tree and compares templates per resource, Lambda asset files, and sizes.
`pnpm compare --help` lists the options (`--base`, `--merge-base`, `--app`, `--allow`).

Accepted differences:

- `asset-only`: only asset hashes differ (`S3Key`, `TemplateURL`, `aws:asset:path`).
  The script maps old hashes to new ones, so a changed handler does not show as a change of its parent stacks.
- `metadata`: only resource `Metadata` differs.
- `metadata.json` and `validation-report.json` differences. Paths and source line numbers are normalized.
- Changed Lambda assets. Each changed asset must trace to a source change in the diff.

Every other difference fails: added, removed, or renamed resources, and property or template section changes.
If a change is intended, pass `--allow <LogicalId>` for each resource and list each one in the PR's Evidence section.

## Invariants

- Do not change `GeneratedAuditAWSAccountEmail426CA952` or `GeneratedLogArchiveAWSAccountEmail92CF255B`.
  That includes their properties and logical IDs.
  The handler in `cdk/src/functions/generate-mail-address.ts` generates a new random email on Update.
  `pnpm compare` fails on any change to them, also with `--allow`.
- Keep the logical IDs of deployed resources. A new logical ID makes CloudFormation replace the resource.
  Construct IDs and construct paths feed the logical IDs.
- Keep the Lambda bundles byte-identical when only tooling changes.
  `cdk/src/constructs/bundling-root.ts` (`projectRoot` of every `NodejsFunction`) and `virtualStoreDir`
  in `pnpm-workspace.yaml` fix the paths esbuild writes into the bundles. Changing either changes every asset hash.
- Keep `"strict": true` in `cdk/tsconfig.json`. esbuild reads it to emit `"use strict"` in the Lambda bundles.
- Set the runtime of every Lambda function explicitly: `Runtime.NODEJS_26_X`, Python 3.14 in the cleanup app
  and in `rootmail-ses-receive-stackset.yaml`.
  The CDK provider framework functions keep the aws-cdk-lib default runtime.
  `cdk/test/snapshot.test.ts` lists the expected runtimes, and `pnpm compare` fails on a runtime change
  without `--allow-runtime-change`.
- Do not bundle `@aws-sdk/*`. `NodejsFunction` marks it external, and the Lambda runtime provides it.
- Keep `typescript` at `~6.0.x`. typescript-eslint supports only `typescript <6.1.0`.
- Write TypeScript without `as` and `!` assertions. Lint fails on them, except `as const`.
  Parse `ResourceProperties` with zod/mini (`cdk/src/functions/utils/resource-properties.ts`),
  or narrow with type guards.
- `cdk/src/stacks/rootmail-ses-receive-stackset.yaml` and `cdk/src/functions/ssm-document-public-sharing-member.cjs`
  are inlined verbatim into templates.
  The `.cjs` handler stays dependency-free CommonJS below the 4 KB `ZipFile` limit.
  `.prettierignore` excludes the YAML file. Keep it excluded.

## Conventions

- Commits: [Conventional Commits](https://www.conventionalcommits.org/). The husky `commit-msg` hook runs commitlint.
- PR titles: Conventional Commits. The `pr-conventions` job checks the title and every commit message.
- Required checks on `main`: `test`, `lint`, `pr-conventions`.
- Branch names: `<type>/<kebab-case-topic>` with a Conventional Commits type,
  for example `fix/publish-assets-schema-mismatch`.
- PR body sections: `## Summary`, `## Evidence`, `## Merge Danger`.
  Evidence holds the commands run and their results, including `pnpm compare`.
  Merge Danger lists what can break on deploy or on merge with open PRs.
- Code comments: only non-obvious facts, such as constraints, invariants, workarounds, and reasons. Keep them terse.
  Do not write comments that restate the code or describe the session or the change history.
- Dependency changes: edit `package.json` or the `catalog:`, then run `pnpm install` to regenerate the lockfile.
  On a lockfile merge conflict, take one side and run `pnpm install`. Do not merge lockfile hunks by hand.

## Deploy

- `.github/workflows/fork-release.yml` builds releases. See [docs/fork-release.md](docs/fork-release.md).
- Deploy to AWS only through a CloudFormation change set that a human inspects before execution.
  A human deploys, or an agent deploys with explicit approval for that deployment.
- Do not run commands against AWS unless the user tells you to.
  Synth, tests, and `pnpm compare` need no AWS credentials.
