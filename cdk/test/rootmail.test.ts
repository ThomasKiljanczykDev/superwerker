import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { BUNDLING_STACKS } from 'aws-cdk-lib/cx-api';

import { RootmailStack } from '../src/stacks/rootmail';
import { templateResources } from './template-resources';

// Disable asset bundling while testing.
const app = new App({ context: { [BUNDLING_STACKS]: [] } });
const stack = new RootmailStack(new Stack(app, 'parent'), 'stack', {});
const resources = templateResources(Template.fromStack(stack));

// Logical IDs carried over from the pre-CDK template; changing one replaces the deployed resource.
describe('logical ids', () => {
  test.each([
    ['EmailBucket', 'AWS::S3::Bucket'],
    ['EmailBucketPolicy', 'AWS::S3::BucketPolicy'],
    ['HostedZone', 'AWS::Route53::HostedZone'],
    ['HostedZoneSSMParameter', 'AWS::SSM::Parameter'],
    ['HostedZoneDKIMTokenRecord0', 'AWS::Route53::RecordSet'],
    ['HostedZoneDKIMTokenRecord1', 'AWS::Route53::RecordSet'],
    ['HostedZoneDKIMTokenRecord2', 'AWS::Route53::RecordSet'],
    ['HostedZoneMXRecord', 'AWS::Route53::RecordSet'],
    ['HostedZoneVerificationTokenRecord', 'AWS::Route53::RecordSet'],
    ['SESReceiveStack', 'AWS::CloudFormation::StackSet'],
    ['StackSetExecutionRole', 'AWS::IAM::Role'],
    ['StackSetAdministrationRole', 'AWS::IAM::Role'],
  ])('%s is a %s', (logicalId, type) => {
    expect(resources[logicalId]?.Type).toBe(type);
  });
});
