import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { BUNDLING_STACKS } from 'aws-cdk-lib/cx-api';

import { MemberRootCredentialsRemovalStack } from '../src/stacks/member-root-credentials-removal';
import { RootAccessManagementStack } from '../src/stacks/root-access-management';

const app = new App({ context: { [BUNDLING_STACKS]: [] } });
const parent = new Stack(app, 'parent');
const managementStack = new RootAccessManagementStack(parent, 'management', {});
const removalStack = new MemberRootCredentialsRemovalStack(parent, 'removal', {});

// Provider framework roles only get lambda: actions; everything else belongs to the custom resource handler.
const handlerStatements = (template: Template) =>
  Object.values(template.findResources('AWS::IAM::Policy'))
    .flatMap((policy) => policy.Properties.PolicyDocument.Statement)
    .filter((statement) => !String(statement.Action).startsWith('lambda:'));

describe('root access management', () => {
  const template = Template.fromStack(managementStack);

  test('custom resource enables the IAM features', () => {
    template.resourceCountIs('Custom::RootAccessManagement', 1);
    expect(template.toJSON().Resources.RootAccessManagement.Type).toBe('Custom::RootAccessManagement');
  });

  test('handler may only enable trusted access for IAM and the root access features', () => {
    expect(handlerStatements(template)).toEqual([
      {
        Action: 'organizations:EnableAWSServiceAccess',
        Condition: { StringEquals: { 'organizations:ServicePrincipal': 'iam.amazonaws.com' } },
        Effect: 'Allow',
        Resource: '*',
      },
      {
        Action: [
          'iam:ListOrganizationsFeatures',
          'iam:EnableOrganizationsRootCredentialsManagement',
          'iam:EnableOrganizationsRootSessions',
          'organizations:ListAccountsForParent',
        ],
        Effect: 'Allow',
        Resource: '*',
      },
    ]);
  });
});

describe('member root credentials removal', () => {
  const template = Template.fromStack(removalStack);

  test('custom resource excludes the management account', () => {
    template.hasResourceProperties('Custom::MemberRootCredentialsRemoval', {
      ManagementAccountId: { Ref: 'AWS::AccountId' },
      Partition: { Ref: 'AWS::Partition' },
    });
  });

  test('handler may only assume root with the audit and delete task policies', () => {
    const taskPolicy = (name: string) => ({
      'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, `:iam::aws:policy/root-task/${name}`]],
    });

    expect(handlerStatements(template)).toEqual([
      { Action: 'organizations:ListAccounts', Effect: 'Allow', Resource: '*' },
      {
        Action: 'sts:AssumeRoot',
        Condition: {
          StringEquals: { 'sts:TaskPolicyArn': [taskPolicy('IAMAuditRootUserCredentials'), taskPolicy('IAMDeleteRootUserCredentials')] },
        },
        Effect: 'Allow',
        Resource: { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::*:root']] },
      },
    ]);
  });

  test('handler can run for the maximum Lambda duration', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'index.handler',
      Timeout: 900,
      Runtime: Match.stringLikeRegexp('nodejs'),
    });
  });
});
