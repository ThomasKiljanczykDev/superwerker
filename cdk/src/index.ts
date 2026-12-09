import { App, Aspects, CliCredentialsStackSynthesizer, Stack } from 'aws-cdk-lib';
import { AwsSolutionsChecks, NagSuppressions } from 'cdk-nag';

import { SuperwerkerStack } from './stacks/superwerker';

const app = new App();

// Add the cdk-nag AwsSolutions Pack with extra verbose logging enabled.
Aspects.of(app).add(new AwsSolutionsChecks({ verbose: true }));

const superwerkerVersion = process.env.SUPERWERKER_VERSION || '0.0.0-DEVELOPMENT';

// Lambda code and nested templates must be readable from the bucket in the stack's region, so a
// bucket shared by several regions needs ${AWS::Region} in its name. A literal name pins the
// stack to that bucket's region. Context takes precedence over the environment variable.
const customAssetBucketName: string | undefined = app.node.tryGetContext('assetBucketName') || process.env.SUPERWERKER_ASSET_BUCKET;
const assetBucketName: string = customAssetBucketName || 'superwerker-resources-${AWS::Region}';

// A development version with a real bucket would publish a template whose asset keys never get uploaded by a release.
if (customAssetBucketName && superwerkerVersion === '0.0.0-DEVELOPMENT') {
  throw new Error('SUPERWERKER_VERSION must be set when an asset bucket is configured');
}

const superwerkerStack = new SuperwerkerStack(app, 'SuperwerkerStack', {
  version: superwerkerVersion,
  synthesizer: new CliCredentialsStackSynthesizer({
    fileAssetsBucketName: assetBucketName,
    bucketPrefix: `${superwerkerVersion}/`,
  }),
});

NagSuppressions.addStackSuppressions(
  Stack.of(superwerkerStack),
  [
    { id: 'AwsSolutions-L1', reason: 'Custom resource lambdas are not using latest runtime' },
    {
      id: 'AwsSolutions-IAM4',
      reason:
        'Superwerker makes extensive usage of managed policies. Even Lambda Basic execution role added by custom resources triggers this.',
    },
    { id: 'AwsSolutions-IAM5', reason: 'Superwerker makes extensive usage of wildcard often required to make organization wide changes.' },
    {
      id: 'AwsSolutions-SNS2',
      reason:
        'Encryption-at-rest for SNS topics has been removed as a control for the AWS Foundational Security Best Practices (FSBP) standard in April 2024, https://docs.aws.amazon.com/securityhub/latest/userguide/sns-controls.html#sns-1',
    },
    {
      id: 'AwsSolutions-SF1',
      reason: 'Tracing for Stepfunction is not necessary in our case',
    },
    {
      id: 'AwsSolutions-SF2',
      reason: 'Tracing for Stepfunction is not necessary in our case',
    },
    {
      id: 'AwsSolutions-S1',
      reason: 'S3 access logs not required',
    },
  ],
  true,
);

app.synth();
