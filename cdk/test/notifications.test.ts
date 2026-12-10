import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { BUNDLING_STACKS } from 'aws-cdk-lib/cx-api';

import { NotificationsStack } from '../src/stacks/notifications';
import { templateResources } from './template-resources';

// Disable asset bundling while testing.
const app = new App({ context: { [BUNDLING_STACKS]: [] } });
const stack = new NotificationsStack(new Stack(app, 'parent'), 'stack', {
  parameters: {
    NotificationsMail: 'example@email.com',
  },
});
const resources = templateResources(Template.fromStack(stack));

// Logical IDs carried over from the pre-CDK template; changing one replaces the deployed resource.
describe('logical ids', () => {
  test.each([
    ['NotificationTopic', 'AWS::SNS::Topic'],
    ['NotificationOpsItemCreated', 'AWS::Lambda::Function'],
  ])('%s is a %s', (logicalId, type) => {
    expect(resources[logicalId]?.Type).toBe(type);
  });
});

describe('drift notifications', () => {
  const template = Template.fromStack(stack);

  test('rule matches only Control Tower drift events', () => {
    template.hasResourceProperties('AWS::Events::Rule', {
      EventPattern: { source: ['aws.controltower'], 'detail-type': ['Drift Detected'] },
    });
  });

  test('rule targets the drift function', () => {
    const idsOf = (type: string, prefix: string) =>
      Object.keys(resources).filter((id) => resources[id]?.Type === type && id.startsWith(prefix));
    const [ruleId] = idsOf('AWS::Events::Rule', 'NotificationDriftDetectedRule');
    const [fnId] = idsOf('AWS::Lambda::Function', 'NotificationDriftDetected');
    expect(resources[ruleId ?? '']?.Properties?.Targets).toEqual([expect.objectContaining({ Arn: { 'Fn::GetAtt': [fnId, 'Arn'] } })]);
  });

  test('drift function role may only publish to the notification topic', () => {
    template.hasResourceProperties('AWS::SNS::TopicPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 'sns:Publish',
            Effect: 'Allow',
            Principal: { AWS: { 'Fn::GetAtt': [Match.stringLikeRegexp('^NotificationDriftDetectedServiceRole'), 'Arn'] } },
            Resource: { Ref: 'NotificationTopic' },
          }),
        ]),
      },
    });
    const driftRoles = Object.entries(template.findResources('AWS::IAM::Role')).filter(([id]) =>
      id.startsWith('NotificationDriftDetectedServiceRole'),
    );
    expect(driftRoles).toHaveLength(1);
    expect(driftRoles[0]?.[1].Properties.Policies).toBeUndefined();
    expect(driftRoles[0]?.[1].Properties.ManagedPolicyArns).toEqual([
      { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::aws:policy/service-role/AWSLambdaBasicExecutionRole']] },
    ]);
  });
});
