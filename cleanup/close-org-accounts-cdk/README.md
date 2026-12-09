# close-org-accounts-cdk

This solution provides a simple lambda and attempts to close AWS Accounts located in the `Suspended` OU on a schedule.
It is needed for keeping the testing environment clean due to the AWS Account closing limit.

# requirements
- node, pnpm


# Setup new account
get credentials from CloudShell via create-iam-user.sh

```
pnpm install
pnpm cdk bootstrap
pnpm cdk synth
pnpm cdk deploy
```