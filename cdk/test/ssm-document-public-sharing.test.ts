import Fs from 'fs';
import * as path from 'path';

import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { BUNDLING_STACKS } from 'aws-cdk-lib/cx-api';

import { SsmDocumentPublicSharingStack } from '../src/stacks/ssm-document-public-sharing';

const app = new App({ context: { [BUNDLING_STACKS]: [] } });
const stack = new SsmDocumentPublicSharingStack(new Stack(app, 'parent'), 'stack', {});
const template = Template.fromStack(stack);
const governedRegions = { Ref: 'GovernedRegionsParameterLookupParameter' };

describe('member accounts', () => {
  test('service-managed stackset auto-deploys to the organization root in the governed regions', () => {
    template.hasResourceProperties('AWS::CloudFormation::StackSet', {
      StackSetName: 'superwerker-ssm-document-public-sharing',
      PermissionModel: 'SERVICE_MANAGED',
      AutoDeployment: { Enabled: true, RetainStacksOnAccountRemoval: false },
      StackInstancesGroup: [
        {
          DeploymentTargets: { OrganizationalUnitIds: [{ 'Fn::GetAtt': [Match.stringLikeRegexp('^RootLookup'), 'Roots.0.Id'] }] },
          Regions: governedRegions,
        },
      ],
    });
    template.hasParameter('GovernedRegionsParameterLookupParameter', {
      Type: 'AWS::SSM::Parameter::Value<List<String>>',
      Default: '/superwerker/controltower/regions',
    });
  });

  test('stackset waits for CloudFormation trusted access in Organizations', () => {
    const [organizationsAccess] = Object.keys(template.findResources('Custom::ActivateOrganizationsAccess'));
    expect(template.toJSON().Resources.StackSet.DependsOn).toContain(organizationsAccess);
  });

  test('stackset template inlines the member handler with least-privilege permissions', () => {
    const body = JSON.parse(template.toJSON().Resources.StackSet.Properties.TemplateBody);
    const source = Fs.readFileSync(
      path.join(import.meta.dirname, '..', 'src', 'functions', 'ssm-document-public-sharing-member.cjs'),
      'utf-8',
    );

    expect(body.Resources.Function.Properties.Code.ZipFile).toBe(source);
    expect(source.length).toBeLessThanOrEqual(4096);
    expect(body.Resources.FunctionRole.Properties.ManagedPolicyArns).toBeUndefined();
    expect(body.Resources.FunctionRole.Properties.Policies[0].PolicyDocument.Statement).toEqual([
      {
        Effect: 'Allow',
        Action: 'ssm:UpdateServiceSetting',
        Resource: {
          'Fn::Sub':
            'arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:servicesetting/ssm/documents/console/public-sharing-permission',
        },
      },
      { Effect: 'Allow', Action: ['logs:CreateLogStream', 'logs:PutLogEvents'], Resource: { 'Fn::GetAtt': ['LogGroup', 'Arn'] } },
    ]);
  });
});

describe('management account', () => {
  test('custom resource covers the governed regions', () => {
    template.hasResourceProperties('Custom::SsmDocumentPublicSharing', { Regions: governedRegions });
  });

  test('handler may only update the public sharing setting', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          {
            Action: 'ssm:UpdateServiceSetting',
            Effect: 'Allow',
            Resource: {
              'Fn::Join': [
                '',
                [
                  'arn:',
                  { Ref: 'AWS::Partition' },
                  ':ssm:*:',
                  { Ref: 'AWS::AccountId' },
                  ':servicesetting/ssm/documents/console/public-sharing-permission',
                ],
              ],
            },
          },
        ],
      },
    });
  });
});
