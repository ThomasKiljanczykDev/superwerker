# Root access (_RA_)

## Context

Each member account has a root user. Its password, access keys, signing certificates and MFA devices are credentials that bypass IAM Identity Center and SCP-governed roles. Security Hub IAM.6 and IAM.9 (MFA for the root user) fail for member accounts without root MFA, and pass when root user credentials are not present.

With [centralized root access](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_root-enable-root-access.html), the management account can delete member account root credentials and perform the [privileged tasks](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_root-user-privileged-task.html) that otherwise need root sign-in. Accounts created through Organizations afterwards have no root credentials. Member accounts cannot recover their root password themselves.

## Decision

- Always on: the `RootAccessManagement` nested stack enables Organizations trusted access for `iam.amazonaws.com`, then root credentials management and root sessions. Idempotent; features already enabled are skipped.
- Default on, opt-out: with `RemoveMemberRootCredentials` = `Yes` (default), the `MemberRootCredentialsRemoval` nested stack runs once on create. For each `ACTIVE` account except the management account it calls `sts:AssumeRoot` with `IAMAuditRootUserCredentials` to list root credentials, and, only if some exist, with `IAMDeleteRootUserCredentials` to delete access keys and signing certificates, deactivate MFA devices and delete the password. Logs contain counts per account, no identifiers.
- Deactivated virtual MFA devices are not deleted: `IAMDeleteRootUserCredentials` does not allow `iam:DeleteVirtualMFADevice`. A deactivated device is not a root credential.
- Any account that fails fails the custom resource, listing the account IDs. The other accounts are processed.
- Deleting superwerker or setting `RemoveMemberRootCredentials` to `No` changes nothing in the accounts: deleted credentials cannot be restored, and disabling the features would let member accounts recover root passwords again and block central recovery.

## Consequences

- Deploying to an existing installation with the default deletes the root credentials of all member accounts.
- Root sign-in to a member account: in the management account, IAM > Root access management > Take privileged action > Allow password recovery, then reset the password through the account's RootMail address. Delete the credentials again afterwards.
- Accounts invited into the organization keep their root credentials until the removal runs again: set `RemoveMemberRootCredentials` to `No`, update, then back to `Yes`.
- The removal Lambda may only call `organizations:ListAccounts` and `sts:AssumeRoot` on `arn:${Partition}:iam::*:root` with `sts:TaskPolicyArn` limited to the two task policies.
- The management account root user is not affected.
