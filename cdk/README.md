# CDK development

The project layout is based on [projen](https://projen.io/api/API.html#projen-awscdk-awscdktypescriptapp).
All CDK code resides in the folder `cdk/`.

# Typescript development

We are using pnpm as package manager (pinned via `packageManager`; run `corepack enable`).

`pnpm install`

Run tests.

`pnpm test`

Debug Tests using Visual Studio Code.

1. Open Test File
2. Open "Run and Debug"
3. Choose launch configuration "Run Current Jest Test"
4. Typescript compile will run in the background and watch for changes.
4. Set breakpoints and debug.




