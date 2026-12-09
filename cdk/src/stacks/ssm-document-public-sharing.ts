import Fs from 'fs';
import * as path from 'path';

import { Arn, ArnFormat, CfnStackSet, CustomResource, Duration, NestedStack, NestedStackProps, Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId, Provider } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

import { bundlingRoot } from '../constructs/bundling-root';
import { defaultCfnResource } from '../constructs/cfn';
import { functionLogGroup } from '../constructs/function-log-group';
import { SETTING_ID } from '../functions/ssm-document-public-sharing-management';
import { PrepareStack } from './prepare';

const MEMBER_HANDLER_SOURCE = Fs.readFileSync(
  path.join(import.meta.dirname, '..', 'functions', 'ssm-document-public-sharing-member.cjs'),
  'utf-8',
);

// Security Hub control SSM.7. The setting is per account and region, so member accounts get it from a
// service-managed stackset (auto-deployed to new accounts), and the management account, which
// service-managed stacksets never target, from a custom resource in this stack.
export class SsmDocumentPublicSharingStack extends NestedStack {
  public static stackSetName = 'superwerker-ssm-document-public-sharing';

  public static memberTemplate() {
    return {
      AWSTemplateFormatVersion: '2010-09-09',
      Description: '(superwerker) blocks public sharing of SSM documents (Security Hub SSM.7)',
      Resources: {
        LogGroup: {
          Type: 'AWS::Logs::LogGroup',
          Properties: { RetentionInDays: 30 },
        },
        FunctionRole: {
          Type: 'AWS::IAM::Role',
          Properties: {
            AssumeRolePolicyDocument: {
              Version: '2012-10-17',
              Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }],
            },
            Policies: [
              {
                PolicyName: 'BlockSsmDocumentPublicSharing',
                PolicyDocument: {
                  Version: '2012-10-17',
                  Statement: [
                    {
                      Effect: 'Allow',
                      Action: 'ssm:UpdateServiceSetting',
                      Resource: {
                        'Fn::Sub': `arn:\${AWS::Partition}:ssm:\${AWS::Region}:\${AWS::AccountId}:servicesetting${SETTING_ID}`,
                      },
                    },
                    {
                      Effect: 'Allow',
                      Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
                      Resource: { 'Fn::GetAtt': ['LogGroup', 'Arn'] },
                    },
                  ],
                },
              },
            ],
          },
        },
        Function: {
          Type: 'AWS::Lambda::Function',
          Properties: {
            Runtime: Runtime.NODEJS_26_X.name,
            Handler: 'index.handler',
            Timeout: 60,
            Role: { 'Fn::GetAtt': ['FunctionRole', 'Arn'] },
            LoggingConfig: { LogGroup: { Ref: 'LogGroup' } },
            Code: { ZipFile: MEMBER_HANDLER_SOURCE },
          },
        },
        BlockPublicSharing: {
          Type: 'Custom::SsmDocumentPublicSharing',
          Properties: { ServiceToken: { 'Fn::GetAtt': ['Function', 'Arn'] } },
        },
      },
    };
  }

  constructor(scope: Construct, id: string, props: NestedStackProps) {
    super(scope, id, props);

    const governedRegions = ssm.StringListParameter.fromListParameterAttributes(this, 'GovernedRegionsParameterLookup', {
      parameterName: PrepareStack.controlTowerRegionsParameter,
    }).stringListValue;

    const managementAccountSetting = new CustomResource(this, 'ManagementAccount', {
      serviceToken: ManagementAccountProvider.getOrCreate(this),
      resourceType: 'Custom::SsmDocumentPublicSharing',
      properties: { Regions: governedRegions },
    });
    defaultCfnResource(managementAccountSetting).overrideLogicalId('ManagementAccount');

    const awsCustomResourceLogGroup = functionLogGroup(this, 'OrganizationsLookupLogs');

    // Service-managed stacksets need CloudFormation trusted access in AWS Organizations; idempotent.
    const organizationsAccess = new AwsCustomResource(this, 'OrganizationsAccess', {
      resourceType: 'Custom::ActivateOrganizationsAccess',
      installLatestAwsSdk: false,
      logGroup: awsCustomResourceLogGroup,
      onUpdate: {
        service: 'CloudFormation',
        action: 'ActivateOrganizationsAccess',
        physicalResourceId: PhysicalResourceId.of('OrganizationsAccess'),
      },
      policy: AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({
          actions: ['cloudformation:ActivateOrganizationsAccess', 'organizations:DescribeOrganization'],
          resources: ['*'],
        }),
        new iam.PolicyStatement({
          actions: ['organizations:EnableAWSServiceAccess'],
          resources: ['*'],
          conditions: { StringEquals: { 'organizations:ServicePrincipal': 'member.org.stacksets.cloudformation.amazonaws.com' } },
        }),
        new iam.PolicyStatement({
          actions: ['iam:CreateServiceLinkedRole', 'iam:GetRole'],
          resources: [
            Arn.format(
              {
                service: 'iam',
                region: '',
                resource: 'role',
                resourceName: 'aws-service-role/stacksets.cloudformation.amazonaws.com/AWSServiceRoleForCloudFormationStackSetsOrgAdmin',
                arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
              },
              Stack.of(this),
            ),
          ],
        }),
      ]),
    });

    const rootLookup = new AwsCustomResource(this, 'RootLookup', {
      resourceType: 'Custom::ListRoots',
      installLatestAwsSdk: false,
      logGroup: awsCustomResourceLogGroup,
      onUpdate: {
        service: 'Organizations',
        action: 'ListRoots',
        physicalResourceId: PhysicalResourceId.of('RootLookup'),
        outputPaths: ['Roots.0.Id'],
      },
      policy: AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({
          actions: ['organizations:ListRoots'],
          resources: ['*'],
        }),
      ]),
    });

    const stackSet = new CfnStackSet(this, 'StackSet', {
      stackSetName: SsmDocumentPublicSharingStack.stackSetName,
      description: '(superwerker) blocks public sharing of SSM documents in all member accounts',
      permissionModel: 'SERVICE_MANAGED',
      autoDeployment: { enabled: true, retainStacksOnAccountRemoval: false },
      capabilities: ['CAPABILITY_IAM'],
      managedExecution: { Active: true },
      operationPreferences: { regionConcurrencyType: 'PARALLEL', maxConcurrentPercentage: 100 },
      stackInstancesGroup: [
        {
          deploymentTargets: { organizationalUnitIds: [rootLookup.getResponseField('Roots.0.Id')] },
          regions: governedRegions,
        },
      ],
      templateBody: JSON.stringify(SsmDocumentPublicSharingStack.memberTemplate()),
    });
    stackSet.overrideLogicalId('StackSet');
    stackSet.node.addDependency(organizationsAccess);
  }
}

class ManagementAccountProvider extends Construct {
  public static getOrCreate(scope: Construct) {
    const stack = Stack.of(scope);
    const id = 'superwerker.ssm-document-public-sharing-provider';
    const existing = stack.node.tryFindChild(id);
    const x = existing instanceof ManagementAccountProvider ? existing : new ManagementAccountProvider(stack, id);
    return x.provider.serviceToken;
  }

  private readonly provider: Provider;

  constructor(scope: Construct, id: string) {
    super(scope, id);

    this.provider = new Provider(this, 'ssm-document-public-sharing-provider', {
      logGroup: functionLogGroup(this, 'ssm-document-public-sharing-provider-logs'),
      onEventHandler: new NodejsFunction(this, 'ssm-document-public-sharing-on-event', {
        ...bundlingRoot,
        entry: path.join(import.meta.dirname, '..', 'functions', 'ssm-document-public-sharing-management.ts'),
        runtime: Runtime.NODEJS_26_X,
        logGroup: functionLogGroup(this, 'ssm-document-public-sharing-on-event-logs'),
        timeout: Duration.seconds(60),
        initialPolicy: [
          new iam.PolicyStatement({
            actions: ['ssm:UpdateServiceSetting'],
            resources: [
              Arn.format(
                {
                  service: 'ssm',
                  region: '*',
                  resource: 'servicesetting',
                  resourceName: SETTING_ID.slice(1),
                  arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
                },
                Stack.of(this),
              ),
            ],
          }),
        ],
      }),
    });
  }
}
