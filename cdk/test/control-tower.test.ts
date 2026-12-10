import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { BUNDLING_STACKS } from 'aws-cdk-lib/cx-api';

import { ControlTowerStack } from '../src/stacks/control-tower';
import { templateResources } from './template-resources';

// Disable asset bundling while testing.
const app = new App({ context: { [BUNDLING_STACKS]: [] } });
const stack = new ControlTowerStack(new Stack(app, 'parent'), 'stack', {});
const template = Template.fromStack(stack);
const resources = templateResources(template);

describe('CT.EC2.PV.7 EBS snapshot block public access', () => {
  test('is enabled on the Security OU after the landing zone', () => {
    const [placementId] = Object.keys(resources).filter(
      (id) => resources[id]?.Type === 'Custom::SecurityOuPlacement' && id.startsWith('SecurityOuPlacement'),
    );
    expect(placementId).toBeDefined();

    template.hasResource('AWS::ControlTower::EnabledControl', {
      Properties: {
        ControlIdentifier: { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':controlcatalog:::control/ek6wc2bmgzmho1kk6bn236mqt']] },
        TargetIdentifier: { 'Fn::GetAtt': [placementId, 'SecurityOuArn'] },
      },
      DependsOn: Match.arrayWith(['LandingZone']),
    });
  });
});

describe('CT.EC2.PV.7 on the other top-level OUs', () => {
  const [placementId] = Object.keys(resources).filter((id) => resources[id]?.Type === 'Custom::SecurityOuPlacement');
  const [securityOuControlId] = Object.keys(resources).filter((id) => resources[id]?.Type === 'AWS::ControlTower::EnabledControl');

  test('custom resource excludes the Security OU and runs after its control', () => {
    template.hasResource('Custom::TopLevelOuControl', {
      Properties: {
        ControlIdentifier: { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':controlcatalog:::control/ek6wc2bmgzmho1kk6bn236mqt']] },
        ExcludedOuArns: [{ 'Fn::GetAtt': [placementId, 'SecurityOuArn'] }],
      },
      DependsOn: Match.arrayWith([securityOuControlId]),
    });
  });

  test('rule forwards successful OU registrations', () => {
    template.hasResourceProperties('AWS::Events::Rule', {
      EventPattern: {
        source: ['aws.controltower'],
        'detail-type': ['AWS Service Event via CloudTrail'],
        detail: {
          eventName: ['RegisterOrganizationalUnit'],
          serviceEventDetails: { registerOrganizationalUnitStatus: { state: ['SUCCEEDED'] } },
        },
      },
    });
  });

  test('DisableControl is limited to controls with the owner tag', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 'controltower:DisableControl',
            Condition: { StringEquals: { 'aws:ResourceTag/superwerker:managed-by': 'top-level-ou-control' } },
          }),
        ]),
      },
    });
  });

  test('policy writes are limited to EC2 declarative policies', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(['organizations:CreatePolicy', 'organizations:AttachPolicy']),
            Condition: { StringEquals: { 'organizations:PolicyType': 'DECLARATIVE_POLICY_EC2' } },
          }),
        ]),
      },
    });
  });
});
