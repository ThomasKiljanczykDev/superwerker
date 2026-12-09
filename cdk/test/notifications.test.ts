import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { BUNDLING_STACKS } from 'aws-cdk-lib/cx-api';

import { NotificationsStack } from '../src/stacks/notifications';

// Disable asset bundling while testing.
const app = new App({ context: { [BUNDLING_STACKS]: [] } });
const stack = new NotificationsStack(new Stack(app, 'parent'), 'stack', {
  parameters: {
    NotificationsMail: 'example@email.com',
  },
});
const resources = Template.fromStack(stack).toJSON().Resources as { [key: string]: { Type: string } };

// Logical IDs carried over from the pre-CDK template; changing one replaces the deployed resource.
describe('logical ids', () => {
  test.each([
    ['NotificationTopic', 'AWS::SNS::Topic'],
    ['NotificationOpsItemCreated', 'AWS::Lambda::Function'],
  ])('%s is a %s', (logicalId, type) => {
    expect(resources[logicalId]?.Type).toBe(type);
  });
});
