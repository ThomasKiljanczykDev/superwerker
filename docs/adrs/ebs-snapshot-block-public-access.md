# EBS snapshot block public access (_EBS_)

## Context

Control Tower control CT.EC2.PV.7 is an EC2 declarative policy that sets EBS snapshot block public access to `block_all_sharing`. `EnableControl` and `AWS::ControlTower::EnabledControl` accept an OU ARN only, not the organization root. Since landing zone 4.0, superwerker creates only the Security OU; other top-level OUs (Sandbox, workload OUs) are created by users and are not known at synth time.

## Decision

- Security OU: the `EbsSnapshotBlockPublicAccessSecurityOu` `EnabledControl` resource.
- Every other top-level OU: the `Custom::TopLevelOuControl` resource `EbsSnapshotBlockPublicAccessTopLevelOus`. On Create and Update it lists the OUs under the root, skips the Security OU, OUs without a succeeded Control Tower baseline (not registered), and OUs that already have the control, and calls `EnableControl` on the rest. It waits for the control operations to succeed.
- OUs registered later: an EventBridge rule on the Control Tower lifecycle event `RegisterOrganizationalUnit` with state `SUCCEEDED` runs the same check for that OU, if it is a top-level OU. It does not wait for the operation.
- Ownership: controls enabled here carry the tag `superwerker:managed-by=top-level-ou-control`. On Delete, the custom resource disables only tagged controls outside the Security OU. The IAM policy limits `DisableControl` to that tag.
- Nested OUs are not targeted: declarative policies attached to a top-level OU apply to the accounts in its child OUs.
- Not chosen: an Organizations declarative policy attached to the root without Control Tower. It covers every account, but Control Tower would not show the control or report its drift.

## Consequences

- Control Tower applies the declarative policy with the caller's permissions. The handlers get the Organizations policy actions of the `AWS::ControlTower::EnabledControl` registry schema; writes are limited to `DECLARATIVE_POLICY_EC2`.
- An OU that is not registered yet gets the control once its registration succeeds. An OU that was registered while the rule did not exist gets it on the next stack update.
- Lifecycle events reach EventBridge only while a CloudTrail trail logs in the home region. The Control Tower organization trail does that.
- Removing superwerker or the resource disables the control on the OUs it enabled. Snapshots that were public before the control was enabled become public again.
- A control enabled by hand on an OU stays untouched and is never disabled by superwerker.
