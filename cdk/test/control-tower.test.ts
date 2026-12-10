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
