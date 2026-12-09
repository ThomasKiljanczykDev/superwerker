import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { BUNDLING_STACKS } from 'aws-cdk-lib/cx-api';

import { SuperwerkerStack } from '../src/stacks/superwerker';
import { templateResources } from './template-resources';

// Disable asset bundling while testing.
// This context needs to be passed to all instances of cdk.App in the test case.
const context = {
  [BUNDLING_STACKS]: [],
};

const app = new App({ context });
const stack = new SuperwerkerStack(app, 'stack', {});
const template = Template.fromStack(stack);
const resources = templateResources(template);

describe('parameters', () => {
  test('only the supported parameters are exposed', () => {
    const parameters = Object.keys(template.toJSON().Parameters).filter((key) => key !== 'BootstrapVersion');
    expect(parameters.sort()).toEqual([
      'Domain',
      'IncludeBudget',
      'IncludeServiceControlPolicies',
      'NotificationsMail',
      'RemoveMemberRootCredentials',
      'Subdomain',
    ]);
  });

  test.each([
    ['Domain', { Type: 'String' }],
    ['Subdomain', { Type: 'String', Default: 'aws' }],
    ['NotificationsMail', { Type: 'String', Default: '', AllowedPattern: '(^$|^.*@.*\\..*$)' }],
    ['IncludeBudget', { Type: 'String', AllowedValues: ['Yes', 'No'], Default: 'Yes' }],
    ['IncludeServiceControlPolicies', { Type: 'String', AllowedValues: ['Yes', 'No'], Default: 'Yes' }],
    ['RemoveMemberRootCredentials', { Type: 'String', AllowedValues: ['Yes', 'No'], Default: 'Yes' }],
  ])('parameter: %p', (param, value) => {
    template.hasParameter(param, value);
  });
});

// Logical IDs, conditions and dependencies of the deployed stack; a change here replaces or reorders live resources.
describe('nested stacks', () => {
  test.each([
    ['Prepare', {}],
    ['RootMail', { Parameters: ['Domain', 'Subdomain', 'PropagationParameterName', 'HostedZoneParameterName'] }],
    ['ControlTower', { DependsOn: ['Prepare'], Parameters: ['AuditAWSAccountEmail', 'LogArchiveAWSAccountEmail'] }],
    ['Budget', { Condition: 'IncludeBudget' }],
    ['Notifications', { Condition: 'IncludeNotifications', DependsOn: ['RootMail'], Parameters: ['NotificationsMail'] }],
    ['ServiceControlPolicies', { Condition: 'IncludeServiceControlPolicies', DependsOn: ['ControlTower'] }],
    ['SsmDocumentPublicSharing', { DependsOn: ['ControlTower'] }],
    ['RootAccessManagement', { DependsOn: ['ControlTower'] }],
    ['MemberRootCredentialsRemoval', { Condition: 'RemoveMemberRootCredentials', DependsOn: ['RootAccessManagement'] }],
  ])('%s', (logicalId, expected: { Condition?: string; DependsOn?: string[]; Parameters?: string[] }) => {
    const resource = resources[logicalId];
    expect(resource?.Type).toBe('AWS::CloudFormation::Stack');
    expect(resource.Condition).toBe(expected.Condition);
    expect(resource.DependsOn).toEqual(expected.DependsOn);
    expect(Object.keys(resource.Properties?.Parameters ?? {}).sort()).toEqual((expected.Parameters ?? []).sort());
  });

  test('no other nested stacks', () => {
    expect(Object.keys(template.findResources('AWS::CloudFormation::Stack')).sort()).toEqual(
      [
        'Budget',
        'ControlTower',
        'MemberRootCredentialsRemoval',
        'Notifications',
        'Prepare',
        'RootAccessManagement',
        'RootMail',
        'ServiceControlPolicies',
        'SsmDocumentPublicSharing',
      ].sort(),
    );
  });
});

describe('email generation', () => {
  // An update of these custom resources generates new addresses, so their logical IDs and properties must stay stable.
  test.each([
    ['GeneratedAuditAWSAccountEmail426CA952', SuperwerkerStack.AUDIT_ACCOUNT],
    ['GeneratedLogArchiveAWSAccountEmail92CF255B', SuperwerkerStack.LOG_ARCHIVE_ACCOUNT],
  ])('%s', (logicalId, name) => {
    expect(resources[logicalId]?.Type).toBe('Custom::GenerateEmailAddress');
    expect(resources[logicalId].Properties?.Name).toBe(name);
  });
});
