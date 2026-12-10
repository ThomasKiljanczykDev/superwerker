import { CfnParameter, aws_iam as iam, NestedStack, NestedStackProps, RemovalPolicy } from 'aws-cdk-lib';
import { CfnEnabledControl, CfnLandingZone } from 'aws-cdk-lib/aws-controltower';
import { CfnAccount } from 'aws-cdk-lib/aws-organizations';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';

import { defaultCfnResource } from '../constructs/cfn';
import { SecurityOuPlacement } from '../constructs/security-ou-placement';
import { SuperwerkerBootstrap } from '../constructs/superwerker-bootstrap';
import { TopLevelOuControl } from '../constructs/top-level-ou-control';
import { PrepareStack } from './prepare';

export class ControlTowerStack extends NestedStack {
  public static accountIdLogArchiveParameter = '/superwerker/account_id_logarchive';
  public static accountIdAuditParameter = '/superwerker/account_id_audit';
  // Upgrades are irreversible and need runbook steps: docs/control-tower-4-0-upgrade.md
  public static landingZoneVersion = '4.0';
  // Control Catalog ID of CT.EC2.PV.7: aws controlcatalog get-control --control-arn arn:aws:controlcatalog:::control/<id>
  public static ebsSnapshotBlockPublicAccessControlId = 'ek6wc2bmgzmho1kk6bn236mqt';

  constructor(scope: Construct, id: string, props: NestedStackProps) {
    super(scope, id, props);

    const logArchiveAWSAccountEmail = new CfnParameter(this, 'LogArchiveAWSAccountEmail', {
      type: 'String',
    });
    const auditAWSAccountEmail = new CfnParameter(this, 'AuditAWSAccountEmail', {
      type: 'String',
    });

    const logArchiveAccount = new CfnAccount(this, 'LogArchiveAccount', {
      accountName: 'Log Archive',
      email: logArchiveAWSAccountEmail.valueAsString,
    });
    logArchiveAccount.applyRemovalPolicy(RemovalPolicy.RETAIN);

    // due to legacy reasons and dependencies these parameters are named diffrently and managed seperately
    const logArchiveParam = new ssm.StringParameter(this, 'LogArchiveAccountParameter', {
      description: '(superwerker) account id of logarchive account',
      parameterName: ControlTowerStack.accountIdLogArchiveParameter,
      stringValue: logArchiveAccount.attrAccountId,
    });
    defaultCfnResource(logArchiveParam).overrideLogicalId('LogArchiveAccountParameter');
    logArchiveParam.applyRemovalPolicy(RemovalPolicy.DESTROY);

    const auditAccount = new CfnAccount(this, 'AuditAccount', {
      accountName: 'Audit',
      email: auditAWSAccountEmail.valueAsString,
    });
    auditAccount.applyRemovalPolicy(RemovalPolicy.RETAIN);

    const auditAccountParam = new ssm.StringParameter(this, 'AuditAccountParameter', {
      description: '(superwerker) account id of audit account',
      parameterName: ControlTowerStack.accountIdAuditParameter,
      stringValue: auditAccount.attrAccountId,
    });
    defaultCfnResource(auditAccountParam).overrideLogicalId('AuditAccountParameter');
    auditAccountParam.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Roles and Policies required by Control Tower
    // https://docs.aws.amazon.com/controltower/latest/userguide/lz-apis-cfn-setup.html
    const controlTowerAdminRole = new iam.Role(this, 'AWSControlTowerAdmin', {
      roleName: 'AWSControlTowerAdmin',
      assumedBy: new iam.ServicePrincipal('controltower.amazonaws.com'),
      path: '/service-role/',
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSControlTowerServiceRolePolicy')],
      inlinePolicies: {
        AWSControlTowerAdminPolicy: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: ['ec2:DescribeAvailabilityZones'],
              resources: ['*'],
            }),
          ],
        }),
      },
    });
    defaultCfnResource(controlTowerAdminRole).overrideLogicalId('AWSControlTowerAdmin');
    controlTowerAdminRole.applyRemovalPolicy(RemovalPolicy.DESTROY);

    const controlTowerCloudTrailRole = new iam.Role(this, 'AWSControlTowerCloudTrailRole', {
      roleName: 'AWSControlTowerCloudTrailRole',
      assumedBy: new iam.ServicePrincipal('cloudtrail.amazonaws.com'),
      path: '/service-role/',
      // Landing zone 4.0 rejects the update while this role still carries the former inline policy.
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSControlTowerCloudTrailRolePolicy')],
    });
    defaultCfnResource(controlTowerCloudTrailRole).overrideLogicalId('AWSControlTowerCloudTrailRole');
    controlTowerCloudTrailRole.applyRemovalPolicy(RemovalPolicy.DESTROY);

    const controlTowerStackSetRole = new iam.Role(this, 'AWSControlTowerStackSetRole', {
      roleName: 'AWSControlTowerStackSetRole',
      assumedBy: new iam.ServicePrincipal('cloudformation.amazonaws.com'),
      path: '/service-role/',
      inlinePolicies: {
        AWSControlTowerStackSetRolePolicy: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: ['sts:AssumeRole'],
              resources: ['arn:aws:iam::*:role/AWSControlTowerExecution'],
            }),
          ],
        }),
      },
    });
    defaultCfnResource(controlTowerStackSetRole).overrideLogicalId('AWSControlTowerStackSetRole');
    controlTowerStackSetRole.applyRemovalPolicy(RemovalPolicy.DESTROY);

    const ctGovernedRegions = ssm.StringListParameter.fromListParameterAttributes(this, 'GovernedRegionsParameterLookup', {
      parameterName: PrepareStack.controlTowerRegionsParameter,
    }).stringListValue;

    const ctKmsKeyArn = ssm.StringParameter.fromStringParameterAttributes(this, 'KmsKeyParameterLookup', {
      parameterName: PrepareStack.controlTowerKmsKeyParameter,
      forceDynamicReference: true,
    }).stringValue;

    const ctBucketRetentionLogging = ssm.StringParameter.fromStringParameterAttributes(this, 'BucketRetentionLoggingParameterLookup', {
      parameterName: PrepareStack.controlTowerBucketRetentionLoggingParameter,
      forceDynamicReference: true,
    }).stringValue;

    const ctBucketRetentionAccessLogging = ssm.StringParameter.fromStringParameterAttributes(
      this,
      'BucketRetentionAccessLoggingParameterLookup',
      {
        parameterName: PrepareStack.controlTowerBucketRetentionAccessLoggingParameter,
        forceDynamicReference: true,
      },
    ).stringValue;

    const SECURITY_OU_NAME = ssm.StringParameter.fromStringParameterAttributes(this, 'SecurityOuParameterLookup', {
      parameterName: PrepareStack.controlTowerSecurityOuSsmParameter,
      forceDynamicReference: true,
    }).stringValue;

    const securityOuPlacement = new SecurityOuPlacement(this, 'SecurityOuPlacement', {
      securityOuName: SECURITY_OU_NAME,
      accountIds: [logArchiveAccount.attrAccountId, auditAccount.attrAccountId],
    });

    const landingZone = new CfnLandingZone(this, 'LandingZone', {
      manifest: {
        governedRegions: ctGovernedRegions,
        securityRoles: {
          accountId: auditAccount.attrAccountId,
          enabled: true,
        },
        accessManagement: {
          enabled: true,
        },
        centralizedLogging: {
          accountId: logArchiveAccount.attrAccountId,
          configurations: {
            loggingBucket: {
              retentionDays: ctBucketRetentionLogging,
            },
            accessLoggingBucket: {
              retentionDays: ctBucketRetentionAccessLogging,
            },
            kmsKeyArn: ctKmsKeyArn,
          },
          enabled: true,
        },
        // Landing zones up to 3.3 delivered Config data to the centralized logging bucket with its retention and key.
        config: {
          accountId: auditAccount.attrAccountId,
          configurations: {
            loggingBucket: {
              retentionDays: ctBucketRetentionLogging,
            },
            accessLoggingBucket: {
              retentionDays: ctBucketRetentionAccessLogging,
            },
            kmsKeyArn: ctKmsKeyArn,
          },
          enabled: true,
        },
        backup: {
          enabled: false,
        },
      },
      version: ControlTowerStack.landingZoneVersion,
      tags: [
        {
          key: 'Name',
          value: 'superwerker',
        },
      ],
    });
    landingZone.applyRemovalPolicy(RemovalPolicy.DESTROY);
    landingZone.node.addDependency(
      controlTowerAdminRole,
      controlTowerStackSetRole,
      controlTowerCloudTrailRole,
      logArchiveAccount,
      auditAccount,
      securityOuPlacement,
    );

    // CT.EC2.PV.7: declarative policy setting EBS snapshot block public access to block_all_sharing.
    // https://docs.aws.amazon.com/controltower/latest/controlreference/ct-ec2-pv-7.html
    // Control Tower targets OUs only, not the root. Accounts in nested OUs inherit the policy.
    const ebsSnapshotBlockPublicAccessControl = `arn:${this.partition}:controlcatalog:::control/${ControlTowerStack.ebsSnapshotBlockPublicAccessControlId}`;
    const ebsSnapshotBlockPublicAccess = new CfnEnabledControl(this, 'EbsSnapshotBlockPublicAccessSecurityOu', {
      controlIdentifier: ebsSnapshotBlockPublicAccessControl,
      targetIdentifier: securityOuPlacement.securityOuArn,
    });
    ebsSnapshotBlockPublicAccess.node.addDependency(landingZone);

    // superwerker creates only the Security OU; the other top-level OUs are found at deploy time and on registration.
    const ebsSnapshotBlockPublicAccessTopLevelOus = new TopLevelOuControl(this, 'EbsSnapshotBlockPublicAccessTopLevelOus', {
      controlIdentifier: ebsSnapshotBlockPublicAccessControl,
      policyType: 'DECLARATIVE_POLICY_EC2',
      excludedOuArns: [securityOuPlacement.securityOuArn],
    });
    // Sequential with the Security OU control, so the two never run concurrent control operations.
    ebsSnapshotBlockPublicAccessTopLevelOus.node.addDependency(ebsSnapshotBlockPublicAccess);

    //create function to trigger enabling of features after landing zone has been installed
    const superwerkerBootstrap = new SuperwerkerBootstrap(this, 'SuperwerkerBootstrap');
    superwerkerBootstrap.node.addDependency(landingZone);
  }
}
