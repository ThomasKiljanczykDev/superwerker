import * as path from 'path';

import { Arn, ArnFormat, Aws, CustomResource, Duration, NestedStack, NestedStackProps, Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Provider } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

import { defaultCfnResource } from '../constructs/cfn';
import { functionLogGroup } from '../constructs/function-log-group';
import { AUDIT_TASK_POLICY, DELETE_TASK_POLICY } from '../functions/member-root-credentials-removal';

// Runs on create only. Accounts invited later keep their root credentials until the parameter is set to No and back to Yes.
export class MemberRootCredentialsRemovalStack extends NestedStack {
  constructor(scope: Construct, id: string, props: NestedStackProps) {
    super(scope, id, props);

    const stack = Stack.of(this);
    const taskPolicyArn = (name: string) =>
      Arn.format({ service: 'iam', region: '', account: 'aws', resource: 'policy', resourceName: `root-task/${name}` }, stack);

    const onEvent = new NodejsFunction(this, 'member-root-credentials-removal-on-event', {
      entry: path.join(import.meta.dirname, '..', 'functions', 'member-root-credentials-removal.ts'),
      runtime: Runtime.NODEJS_26_X,
      logGroup: functionLogGroup(this, 'member-root-credentials-removal-on-event-logs'),
      timeout: Duration.minutes(15),
      initialPolicy: [
        new iam.PolicyStatement({
          actions: ['organizations:ListAccounts'],
          resources: ['*'],
        }),
        // The IAM calls run with the root session credentials, scoped by the task policy, not with this role.
        new iam.PolicyStatement({
          actions: ['sts:AssumeRoot'],
          resources: [
            Arn.format({ service: 'iam', region: '', account: '*', resource: 'root', arnFormat: ArnFormat.NO_RESOURCE_NAME }, stack),
          ],
          conditions: {
            StringEquals: { 'sts:TaskPolicyArn': [taskPolicyArn(AUDIT_TASK_POLICY), taskPolicyArn(DELETE_TASK_POLICY)] },
          },
        }),
      ],
    });

    const provider = new Provider(this, 'member-root-credentials-removal-provider', {
      onEventHandler: onEvent,
      logGroup: functionLogGroup(this, 'member-root-credentials-removal-provider-logs'),
    });

    const removal = new CustomResource(this, 'MemberRootCredentialsRemoval', {
      serviceToken: provider.serviceToken,
      resourceType: 'Custom::MemberRootCredentialsRemoval',
      properties: { ManagementAccountId: Aws.ACCOUNT_ID, Partition: Aws.PARTITION },
    });
    defaultCfnResource(removal).overrideLogicalId('MemberRootCredentialsRemoval');
  }
}
