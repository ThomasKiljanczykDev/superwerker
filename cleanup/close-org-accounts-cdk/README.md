# close-org-accounts-cdk

This solution provides a simple lambda and attempts to close AWS Accounts located in the `Suspended` OU on a schedule.
It is needed for keeping the testing environment clean due to the AWS Account closing limit.

# requirements

- node 26 (`.nvmrc` at the repo root), pnpm at the `packageManager` version in the root `package.json`

This app is a package of the repo's pnpm workspace ([DEVELOPMENT.md](../../DEVELOPMENT.md)). Its versions live in the root `pnpm-lock.yaml` and the `catalog:` in the root `pnpm-workspace.yaml`, so it needs the whole repo checkout, not just this folder. Running `pnpm install` in this folder installs the whole workspace, including the superwerker app's dependencies. `pnpm install --filter close-org-accounts-cdk` installs only this app and the root tooling.

# Setup new account

get credentials from CloudShell via create-iam-user.sh

```
pnpm install --filter close-org-accounts-cdk
pnpm cdk bootstrap
pnpm cdk synth
pnpm cdk deploy
```

# Deploy from CloudShell

CloudShell's preinstalled node may be older than 26. If `node --version` is below 26, install Node 26 first, for example with [nvm](https://github.com/nvm-sh/nvm) (`nvm install` in the repo root reads `.nvmrc`).

```
git clone --depth 1 https://github.com/ThomasKiljanczykDev/superwerker.git
cd superwerker
npm install -g pnpm@<packageManager version from package.json>
cd cleanup/close-org-accounts-cdk
pnpm install --frozen-lockfile --filter close-org-accounts-cdk
pnpm cdk bootstrap
pnpm cdk deploy
```
