import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { BUNDLING_STACKS } from 'aws-cdk-lib/cx-api';

import { BudgetStack } from '../src/stacks/budget';
import { templateResources } from './template-resources';

// Disable asset bundling while testing.
const app = new App({ context: { [BUNDLING_STACKS]: [] } });
const stack = new BudgetStack(new Stack(app, 'parent'), 'stack', {});
const resources = templateResources(Template.fromStack(stack));

// Logical IDs carried over from the pre-CDK template; changing one replaces the deployed resource.
describe('logical ids', () => {
  test.each([
    ['BudgetAlarm', 'AWS::CloudWatch::Alarm'],
    ['BudgetNotification', 'AWS::SNS::Topic'],
    ['BudgetNotificationPolicy', 'AWS::SNS::TopicPolicy'],
    ['BudgetReport', 'AWS::Budgets::Budget'],
  ])('%s is a %s', (logicalId, type) => {
    expect(resources[logicalId]?.Type).toBe(type);
  });
});
