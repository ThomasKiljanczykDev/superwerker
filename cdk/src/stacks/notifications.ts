import path from 'path';

import {
  CfnOutput,
  CfnParameter,
  Duration,
  aws_events as events,
  aws_iam as iam,
  aws_lambda as lambda,
  NestedStack,
  NestedStackProps,
  aws_sns as sns,
  aws_sns_subscriptions as subscriptions,
} from 'aws-cdk-lib';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { ArnPrincipal } from 'aws-cdk-lib/aws-iam';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Construct } from 'constructs';

import { bundlingRoot } from '../constructs/bundling-root';
import { defaultCfnResource } from '../constructs/cfn';
import { functionLogGroup } from '../constructs/function-log-group';

export class NotificationsStack extends NestedStack {
  constructor(scope: Construct, id: string, props: NestedStackProps) {
    super(scope, id, props);

    const notificationsMail = new CfnParameter(this, 'NotificationsMail', {
      type: 'String',
    });

    // NotificationTopic
    const notificationTopic = new sns.Topic(this, 'NotificationTopic', {
      enforceSSL: true,
    });
    notificationTopic.addSubscription(new subscriptions.EmailSubscription(notificationsMail.valueAsString));
    defaultCfnResource(notificationTopic).overrideLogicalId('NotificationTopic');

    // NotificationOpsItemCreated
    const notificationOpsItemCreatedFn = new NodejsFunction(this, 'NotificationOpsItemCreated', {
      ...bundlingRoot,
      entry: path.join(import.meta.dirname, '..', 'functions', 'notification-opsitem-created.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_26_X,
      logGroup: functionLogGroup(this, 'NotificationOpsItemCreatedLogs'),
      timeout: Duration.seconds(30),
      environment: {
        TOPIC_ARN: notificationTopic.topicArn,
      },
    });

    defaultCfnResource(notificationOpsItemCreatedFn).overrideLogicalId('NotificationOpsItemCreated');
    const notificationOpsItemCreatedRole = notificationOpsItemCreatedFn.role;
    if (!notificationOpsItemCreatedRole) {
      throw new Error('NotificationOpsItemCreated has no execution role');
    }

    notificationTopic.addToResourcePolicy(
      new iam.PolicyStatement({
        actions: ['sns:Publish'],
        resources: [notificationTopic.topicArn],
        principals: [new ArnPrincipal(notificationOpsItemCreatedRole.roleArn)],
        effect: iam.Effect.ALLOW,
      }),
    );

    const notificationOpsItemCreatedRule = new events.Rule(this, 'NotificationOpsItemCreatedRule', {
      eventPattern: {
        source: ['aws.ssm'],
        detailType: ['AWS API Call via CloudTrail'],
        detail: {
          eventName: events.Match.exactString('CreateOpsItem'),
          eventSource: events.Match.exactString('ssm.amazonaws.com'),
        },
      },
    });

    notificationOpsItemCreatedRule.addTarget(new LambdaFunction(notificationOpsItemCreatedFn));

    new CfnOutput(this, 'NotificationTopicArn', {
      description: 'Notification topic ARN for ops center creation events',
      value: notificationTopic.topicArn,
    });
  }
}
