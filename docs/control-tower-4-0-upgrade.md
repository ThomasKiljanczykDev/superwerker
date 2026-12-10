# Control Tower landing zone 3.3 → 4.0 upgrade

Runbook for moving an existing superwerker landing zone from 3.3 to 4.0 through the superwerker stack.
The landing zone is the CloudFormation resource `LandingZone` in the `ControlTower` nested stack.
Do not upgrade it in the Control Tower console: CloudFormation would keep 3.3 and the next stack update would fail.

Executed on this install on 2026-12-10: landing zone 3.3 → 4.0, `AWSControlTowerBaseline` 4.0 → 5.0 on every OU.
Expected values below include what that run produced.

## What the release changes

| Change | Where | Effect on deploy |
|---|---|---|
| Landing zone version from code (`ControlTowerStack.landingZoneVersion = '4.0'`) instead of SSM `/superwerker/controltower/version` | `cdk/src/stacks/control-tower.ts` | `LandingZone` update, no replacement |
| Manifest in 4.0 shape: `organizationStructure` removed, `securityRoles.enabled: true`, new `config` block, `backup.enabled: false` | same | same update |
| `AWSControlTowerCloudTrailRole`: inline policy `AWSControlTowerCloudTrailRolePolicy` replaced by the AWS managed policy `service-role/AWSControlTowerCloudTrailRolePolicy` (4.0 prerequisite) | same | role update, no replacement |
| New custom resource `SecurityOuPlacement`: moves the Log Archive and Audit accounts from the root into the Security OU | `cdk/src/functions/security-ou-placement.ts` | Added. No-op on this install, because both accounts already are in the Security OU |
| `prepare-account` no longer writes `/superwerker/controltower/version` | `cdk/src/functions/prepare-account.ts` | Lambda code update only. The `PrepareAccount` custom resource is not re-invoked |

The `config` block keeps today's settings: Config data previously went to the centralized logging bucket with
`/superwerker/controltower/bucket_retention_logging` (90 days), `/superwerker/controltower/bucket_retention_access_logging` (365 days)
and the key in `/superwerker/controltower/kms_key`.
The new Config bucket gets the same values. The aggregator account is the Audit account, as AWS does for existing landing zones.

What 4.0 changes in AWS, independent of this code:

- Config data goes to new `aws-controltower-config-*` buckets in the Audit account. Existing data stays in the `aws-controltower-logs-*` bucket in Log Archive. CloudTrail keeps the existing bucket.
- The Audit account becomes the AWS Config delegated administrator. The service-linked aggregator `aws-controltower-ConfigAggregatorForOrganization` (Audit) replaces `aws-controltower-ConfigAggregatorForOrganizations` (management account) and `aws-controltower-GuardRailsComplianceAggregator` (Audit). The old aggregators are deleted.
- Mandatory controls tied to the old Config setup are removed. On this install: enabled controls on the Security OU went from 23 to 12, and the 3 `AWSControlTower_*` Config rules in Log Archive and Audit were deleted.
- The KMS key moves from the bucket to each account's Config delivery channel (`s3KmsKeyArn`). The new buckets use the default SSE-S3 encryption.
- Config recording in member accounts continues only through an OU baseline: `AWSControlTowerBaseline` 5.0 (includes Config) or `ConfigBaseline`. The two are mutually exclusive on one OU. Until the OU baselines are updated, member accounts keep recording but snapshots and history are not delivered to S3 and the aggregator receives no data.
- Drift notifications stop going to the SNS topic and go to EventBridge in the management account. The Notifications stack forwards them to the notifications email from 1.3.0-tk.6.
- `AWSControlTowerConfigAggregatorRoleForOrganizations` is no longer used. The upgrade release keeps it; later releases delete it.

## Variables

```sh
export AWS_REGION=us-east-1          # home region
SW_STACK=superwerker                 # root stack name
TEMPLATE_URL=<root template URL printed by the fork release upload>
LZ=$(aws controltower list-landing-zones --query 'landingZones[0].arn' --output text)
LOG_ARCHIVE_ID=$(aws ssm get-parameter --name /superwerker/account_id_logarchive --query Parameter.Value --output text)
AUDIT_ID=$(aws ssm get-parameter --name /superwerker/account_id_audit --query Parameter.Value --output text)
CT_BASELINE=$(aws controltower list-baselines --query "baselines[?name=='AWSControlTowerBaseline'].arn" --output text)
mkdir -p ct-4-0 && cd ct-4-0
```

Run everything in the management account with administrator credentials.

## 1. Pre-checks

Stop at any failing check.

1. Landing zone is 3.3, `ACTIVE`, `IN_SYNC`, and 4.0 is offered:

   ```sh
   aws controltower get-landing-zone --landing-zone-identifier "$LZ" \
     --query 'landingZone.{version:version,status:status,drift:driftStatus.status,latest:latestAvailableVersion}' | tee lz-before.json
   ```

   Expected: `version` `3.3`, `status` `ACTIVE`, `drift` `IN_SYNC`, `latest` `4.0`.

2. No landing zone or baseline operation in progress:

   ```sh
   aws controltower list-landing-zone-operations --filter statuses=IN_PROGRESS
   aws controltower list-enabled-baselines --query 'enabledBaselines[?statusSummary.status!=`SUCCEEDED`]'
   ```

   Expected: both empty.

3. Root stack is stable and has no drift in the ControlTower nested stack:

   ```sh
   aws cloudformation describe-stacks --stack-name "$SW_STACK" --query 'Stacks[0].StackStatus'
   CT_STACK=$(aws cloudformation describe-stack-resource --stack-name "$SW_STACK" --logical-resource-id ControlTower \
     --query StackResourceDetail.PhysicalResourceId --output text)
   aws cloudformation detect-stack-drift --stack-name "$CT_STACK"   # then describe-stack-drift-detection-status
   ```

   Expected: `UPDATE_COMPLETE` or `CREATE_COMPLETE`; drift `IN_SYNC`.

4. Both integration accounts are in the same OU directly under the root (4.0 requirement):

   ```sh
   for a in "$LOG_ARCHIVE_ID" "$AUDIT_ID"; do aws organizations list-parents --child-id "$a" --query 'Parents[0]'; done
   ```

   Expected: same `ORGANIZATIONAL_UNIT` id for both. That OU's parent (`list-parents --child-id <ou-id>`) is the root.

5. No other account is the Config delegated administrator:

   ```sh
   aws organizations list-delegated-administrators --service-principal config.amazonaws.com
   ```

   Expected: empty, or only the Audit account.

6. CloudTrail role carries the inline policy today (the change set must remove it):

   ```sh
   aws iam list-role-policies --role-name AWSControlTowerCloudTrailRole
   aws iam list-attached-role-policies --role-name AWSControlTowerCloudTrailRole
   ```

   Expected: inline `AWSControlTowerCloudTrailRolePolicy`, no attached policy.

7. KMS key policy has the Config and CloudTrail statements required by Control Tower:

   ```sh
   KMS_KEY=$(aws ssm get-parameter --name /superwerker/controltower/kms_key --query Parameter.Value --output text)
   aws kms get-key-policy --key-id "$KMS_KEY" --policy-name default --query Policy --output text \
     | jq '.Statement[].Sid'
   ```

   Expected: `Allow Config to use KMS for encryption` and `Allow CloudTrail to use KMS for encryption`.

8. Record the state to compare against later:

   ```sh
   aws controltower list-enabled-baselines --include-children > baselines-before.json
   aws controltower list-enabled-baselines --filter "{\"baselineIdentifiers\":[\"$CT_BASELINE\"]}" \
     --query 'enabledBaselines[].[arn,baselineVersion,targetIdentifier]' --output text | tee ct-baselines-before.txt
   for a in "$LOG_ARCHIVE_ID" "$AUDIT_ID"; do aws organizations describe-account --account-id "$a" \
     --query 'Account.[Id,Email,Name]' --output text; done | tee accounts-before.txt
   aws ssm get-parameters-by-path --path /superwerker/controltower > ssm-before.json
   ```

   Record the enabled control IDs per OU. The upgrade removes mandatory controls, and this list is the only record of what was enabled:

   ```sh
   ROOT_ID=$(aws organizations list-roots --query 'Roots[0].Id' --output text)
   for ou in $(aws organizations list-organizational-units-for-parent --parent-id "$ROOT_ID" \
       --query 'OrganizationalUnits[].Arn' --output text); do
     aws controltower list-enabled-controls --target-identifier "$ou" \
       --query 'enabledControls[].controlIdentifier' --output text | tr '\t' '\n' | sort | sed "s#^#$ou #"
   done | tee controls-before.txt
   ```

   For nested OUs, add their ARNs to the loop.

   `ct-baselines-before.txt` lists the OUs that need step 4. Expected today: 3 OUs at `4.0`.

9. List governed OUs without `AWSControlTowerBaseline` that have detective controls. These need `ConfigBaseline` in step 4.3:

   ```sh
   aws organizations list-organizational-units-for-parent \
     --parent-id "$(aws organizations list-roots --query 'Roots[0].Id' --output text)" \
     --query 'OrganizationalUnits[].[Id,Name,Arn]' --output text
   aws controltower list-enabled-controls --target-identifier <ou-arn>   # for each OU not in ct-baselines-before.txt
   ```

   Ignore the Security OU: baselines show `Not applicable` there on 4.0.

## 2. Create and review the change set

```sh
aws cloudformation create-change-set --stack-name "$SW_STACK" --change-set-name ct-4-0 \
  --template-url "$TEMPLATE_URL" --include-nested-stacks \
  --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM \
  --parameters ParameterKey=Domain,UsePreviousValue=true ParameterKey=Subdomain,UsePreviousValue=true \
    ParameterKey=NotificationsMail,UsePreviousValue=true ParameterKey=IncludeBudget,UsePreviousValue=true \
    ParameterKey=IncludeServiceControlPolicies,UsePreviousValue=true
aws cloudformation wait change-set-create-complete --stack-name "$SW_STACK" --change-set-name ct-4-0
aws cloudformation describe-change-set --stack-name "$SW_STACK" --change-set-name ct-4-0 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement,ChangeSetId]' --output table
```

Open the nested change sets with `describe-change-set --change-set-name <ChangeSetId>` and check each item.

The `Action` and `Replacement` columns alone are not enough.
CDK provider framework code keys carry the release prefix (`1.3.0-tk.N/`), so every release lists the custom resources behind them as `Modify` with `Replacement` `Conditional`,
including `GeneratedAuditAWSAccountEmail426CA952`, `GeneratedLogArchiveAWSAccountEmail92CF255B`, `LogArchiveAccount`, `AuditAccount` and `PrepareAccount`.
Compare the live nested templates with the change set templates, with the release prefix normalised:

```sh
norm() { jq -S '.Resources | map_values(del(.Metadata))' | sed -E 's#[0-9]+\.[0-9]+\.[0-9]+-tk\.[0-9]+/##g'; }
for cs in $(aws cloudformation describe-change-set --stack-name "$SW_STACK" --change-set-name ct-4-0 \
    --query 'Changes[?ResourceChange.ChangeSetId].ResourceChange.ChangeSetId' --output text); do
  stack=$(aws cloudformation describe-change-set --change-set-name "$cs" --query StackId --output text)
  aws cloudformation get-template --stack-name "$stack" --query TemplateBody --output json | norm > live.json
  aws cloudformation get-template --change-set-name "$cs" --query TemplateBody --output json | norm > new.json
  echo "== $stack"
  jq -rn --slurpfile a live.json --slurpfile b new.json \
    '(($a[0] | keys) + ($b[0] | keys)) | unique[] | select($a[0][.] != $b[0][.])'
done
```

The output lists the resources that really change per nested stack. Only resources from the table below may appear.

Expected changes:

| Stack | Logical ID | Action | Replacement |
|---|---|---|---|
| root | `ControlTower` | Modify | False |
| root | `Prepare` | Modify | False |
| ControlTower | `LandingZone` | Modify (`Manifest`, `Version`) | False |
| ControlTower | `AWSControlTowerCloudTrailRole` | Modify (`Policies`, `ManagedPolicyArns`) | False |
| ControlTower | `SecurityOuPlacement*` | Add | - |
| ControlTower | `superwerkersecurityouplacement*` (2 Lambda functions, 2 roles, 2 policies, 2 log groups) | Add | - |
| Prepare | `superwerkerprepareaccountprovider…onevent*` (Lambda code) | Modify | False |

Reject the change set if any of these holds:

- Any `Replacement` is `True`.
- The normalised comparison lists a resource that is not in the table, for example
  `GeneratedAuditAWSAccountEmail426CA952`, `GeneratedLogArchiveAWSAccountEmail92CF255B`, `LogArchiveAccount`, `AuditAccount` or `PrepareAccount`.
- The normalised comparison lists a resource in a nested stack other than `ControlTower` and `Prepare`.

Check the new manifest in the template:

```sh
aws cloudformation get-template --stack-name "$SW_STACK" --change-set-name ct-4-0 \
  --query 'TemplateBody.Resources.ControlTower.Properties.TemplateURL'
```

Download that nested template and confirm `LandingZone.Properties`:
`Version` `4.0`; `Manifest.config.enabled` `true` with the Audit account and the same retention and KMS SSM references as `centralizedLogging`;
`securityRoles.enabled`, `accessManagement.enabled`, `centralizedLogging.enabled` all `true`; `backup.enabled` `false`; no `organizationStructure`.

## 3. Execute

```sh
aws cloudformation execute-change-set --stack-name "$SW_STACK" --change-set-name ct-4-0 --disable-rollback
```

`--disable-rollback` is required. A rollback after the landing zone update succeeded would ask Control Tower for 3.3, which it does not offer, and leave the stack in `UPDATE_ROLLBACK_FAILED`.

Monitor:

```sh
aws cloudformation describe-stack-events --stack-name "$CT_STACK" --max-items 20 \
  --query 'StackEvents[].[Timestamp,LogicalResourceId,ResourceStatus,ResourceStatusReason]' --output table
aws controltower list-landing-zone-operations --max-results 1
aws controltower get-landing-zone-operation --operation-identifier <id>
```

Expected order: `AWSControlTowerCloudTrailRole` and `SecurityOuPlacement` complete, then `LandingZone` stays `UPDATE_IN_PROGRESS`. It took about 35 minutes on this install.

On failure the stack stops in `UPDATE_FAILED`:

- `LandingZone` failed and the landing zone operation is `FAILED`: read `statusMessage`, fix the cause, run a new change set. Version 3.3 stays active.
- `LandingZone` succeeded and a later resource failed: fix forward with a new change set. Do not run `aws cloudformation rollback-stack`.

## 4. Post-update baseline steps

Not in CloudFormation: the enabled baselines were created by Control Tower, not by this stack.
Run these right after step 3. Until 4.2 is done, Config snapshots and history are not delivered to S3 (recoverable later through `config:GetResourceConfigHistory` within the retention period).

### 4.1 Check the landing zone

```sh
aws controltower get-landing-zone --landing-zone-identifier "$LZ" \
  --query 'landingZone.{version:version,status:status,drift:driftStatus.status}'
```

Expected: `4.0`, `ACTIVE`, `IN_SYNC`.

### 4.2 Update `AWSControlTowerBaseline` 4.0 → 5.0 on each OU

One OU at a time, parent OUs before nested OUs. Start with the Sandbox OU and check it before the others.

```sh
update_baseline() {
  local eb=$1 params op status
  params=$(aws controltower get-enabled-baseline --enabled-baseline-identifier "$eb" \
    --query 'enabledBaselineDetails.parameters' --output json)
  if [ "$params" = "null" ] || [ "$params" = "[]" ]; then
    op=$(aws controltower update-enabled-baseline --enabled-baseline-identifier "$eb" --baseline-version 5.0 \
      --query operationIdentifier --output text)
  else
    op=$(aws controltower update-enabled-baseline --enabled-baseline-identifier "$eb" --baseline-version 5.0 \
      --parameters "$params" --query operationIdentifier --output text)
  fi
  while status=$(aws controltower get-baseline-operation --operation-identifier "$op" \
      --query baselineOperation.status --output text); [ "$status" = "IN_PROGRESS" ]; do sleep 60; done
  echo "$eb $status"
  aws controltower get-baseline-operation --operation-identifier "$op" --query baselineOperation.statusMessage
}

update_baseline <enabled-baseline-arn-of-Sandbox-OU>
# then each remaining ARN from ct-baselines-before.txt
```

The existing `IdentityCenterEnabledBaselineArn` parameter is passed through unchanged.
Check that it still resolves before the first update:

```sh
aws controltower get-enabled-baseline --enabled-baseline-identifier <IdentityCenterEnabledBaselineArn value> \
  --query enabledBaselineDetails.statusSummary.status
```

Each OU took 3–6 minutes on this install. The update keeps the controls enabled on the OU. It cannot be rolled back.

### 4.3 Enable `ConfigBaseline` where needed

Only for OUs from pre-check 9: governed by controls but without `AWSControlTowerBaseline`. Expected for this install: none.

```sh
CONFIG_BASELINE=$(aws controltower list-baselines --query "baselines[?name=='ConfigBaseline'].arn" --output text)
aws controltower enable-baseline --baseline-identifier "$CONFIG_BASELINE" --baseline-version <version> \
  --target-identifier <ou-arn>
```

`<version>`: the version the console offers for `ConfigBaseline` on that OU (Control Tower → Organization → OU → Baselines).
`ConfigBaseline` does not apply the Region deny control.

### 4.4 Optional follow-ups

- Delete the stale SSM parameters, which nothing reads any more:
  `aws ssm delete-parameter --name /superwerker/controltower/version`, and after a release without the Sandbox OU parameter,
  `aws ssm delete-parameter --name /superwerker/controltower/sandbox_ou_name`
- Drift notifications: releases from 1.3.0-tk.6 forward `aws.controltower` `Drift Detected` events to the notifications email (Notifications stack, needs `NotificationsMail`). No manual EventBridge rule.

## 5. Verification

| Check | Command | Expected |
|---|---|---|
| Stack | `aws cloudformation describe-stacks --stack-name "$SW_STACK" --query 'Stacks[0].StackStatus'` | `UPDATE_COMPLETE` |
| Landing zone | step 4.1 | `4.0`, `ACTIVE`, `IN_SYNC` |
| OU baselines | `aws controltower list-enabled-baselines --filter "{\"baselineIdentifiers\":[\"$CT_BASELINE\"]}" --query 'enabledBaselines[].[targetIdentifier,baselineVersion,statusSummary.status,driftStatusSummary.types.inheritance.status]' --output table` | every OU `5.0`, `SUCCEEDED`, `IN_SYNC` |
| Accounts | same with `--include-children`, compare count with `baselines-before.json` | every account `SUCCEEDED` |
| CloudTrail role | `aws iam list-role-policies` / `list-attached-role-policies --role-name AWSControlTowerCloudTrailRole` | no inline policy; `AWSControlTowerCloudTrailRolePolicy` attached |
| CloudTrail to CloudWatch | `aws cloudtrail get-trail-status --name aws-controltower-BaselineCloudTrail --query '[IsLogging,LatestCloudWatchLogsDeliveryError]'` | `true`, `null` |
| Config admin | `aws organizations list-delegated-administrators --service-principal config.amazonaws.com` | Audit account |
| Config bucket (Audit account) | `aws s3api list-buckets --query "Buckets[?starts_with(Name,'aws-controltower-config')].Name"`, then `get-bucket-lifecycle-configuration` and `get-bucket-encryption` | expiration 90 days; SSE-S3 (`AES256`) |
| Config in a member account | `aws configservice describe-delivery-channels`; `describe-configuration-recorder-status` | bucket `aws-controltower-config-*`, `s3KmsKeyArn` `$KMS_KEY`; `recording: true` |
| Config aggregator | Audit account: `aws configservice describe-configuration-aggregators --query 'ConfigurationAggregators[].ConfigurationAggregatorName'` | `aws-controltower-ConfigAggregatorForOrganization`. The management account has none |
| Enabled controls | re-run the loop from pre-check 8, `diff` against `controls-before.txt` | only removals of mandatory controls on the Security OU (23 → 12 on this install); other OUs unchanged |
| Detective controls | member account: `aws configservice describe-config-rules --query 'length(ConfigRules)'` | same count as before the upgrade. Log Archive and Audit: 3 fewer (the `AWSControlTower_*` rules) |
| Accounts unchanged | re-run the `describe-account` loop from pre-check 8, `diff` against `accounts-before.txt` | no difference |
| SSM settings unchanged | `aws ssm get-parameters-by-path --path /superwerker/controltower`, `diff` against `ssm-before.json` | no difference, apart from parameters deleted in 4.4 |

## Irreversible

- Landing zone 4.0. Control Tower documents no downgrade, and CloudFormation cannot restore 3.3.
- `AWSControlTowerBaseline` 5.0 on each OU. Baseline updates cannot be rolled back.
- Deletion of the two Config aggregators and of the mandatory controls tied to them.
- Config delivery to the new bucket. The Log Archive bucket policy loses Config delivery permissions. Older Config data stays where it is.
- Audit account as Config delegated administrator.
- Drift notifications through EventBridge instead of SNS.

Reversible: the CloudTrail role policy, the `SecurityOuPlacement` resource, and the SSM parameter.

## Fresh installs

The template creates the landing zone at 4.0 directly. `SecurityOuPlacement` creates the OU named in
`/superwerker/controltower/security_ou_name` and moves Log Archive and Audit into it before `LandingZone` is created, as 4.0 requires.
4.0 does not create or register a Sandbox OU, and superwerker does not create one.

## Sources

- [Landing zone v4.0 migration guide](https://docs.aws.amazon.com/controltower/latest/userguide/landing-zone-v4-migration-guide.html), [Key changes](https://docs.aws.amazon.com/controltower/latest/userguide/key-changes-lz-v4.html), [AWS Config updates](https://docs.aws.amazon.com/controltower/latest/userguide/config-updates-v4.html)
- [Manifest for landing zone 4.0](https://docs.aws.amazon.com/controltower/latest/userguide/lz-api-launch.html), [API prerequisites](https://docs.aws.amazon.com/controltower/latest/userguide/lz-api-prereques.html)
- [AWS::ControlTower::LandingZone](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-controltower-landingzone.html)
- [AWSControlTowerCloudTrailRolePolicy](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AWSControlTowerCloudTrailRolePolicy.html), [Control Tower roles](https://docs.aws.amazon.com/controltower/latest/userguide/access-control-managing-permissions.html), [Config aggregator role](https://docs.aws.amazon.com/controltower/latest/userguide/roles-how.html)
- [Types of baselines](https://docs.aws.amazon.com/controltower/latest/userguide/types-of-baselines.html), [Baseline compatibility](https://docs.aws.amazon.com/controltower/latest/userguide/table-of-baselines.html), [Baseline API examples](https://docs.aws.amazon.com/controltower/latest/userguide/baseline-api-examples.html)
- [KMS key policy](https://docs.aws.amazon.com/controltower/latest/userguide/configure-kms-keys.html), [Release notes 2025](https://docs.aws.amazon.com/controltower/latest/userguide/2025-all.html)
