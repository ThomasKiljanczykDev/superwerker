import * as path from 'path';

import { CustomResource, Duration, aws_events as events, Fn, aws_iam as iam, Stack } from 'aws-cdk-lib';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import * as lambda from 'aws-cdk-lib/aws-lambda-nodejs';
import * as cr from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

import {
  ENV_CONTROL_IDENTIFIER,
  ENV_EXCLUDED_OU_ARNS,
  OWNER_TAG_KEY,
  OWNER_TAG_VALUE,
  PROP_CONTROL_IDENTIFIER,
  PROP_EXCLUDED_OU_ARNS,
} from '../functions/top-level-ou-control';
import { nodejsBundling } from './bundling';
import { functionLogGroup } from './function-log-group';

interface TopLevelOuControlProps {
  readonly controlIdentifier: string;
  // Organizations policy type that implements the control. Control Tower creates and attaches it with the caller's permissions.
  readonly policyType: string;
  // OUs whose control is managed elsewhere. Never enabled or disabled here.
  readonly excludedOuArns: string[];
}

// Enables a Control Tower control on every top-level OU registered with Control Tower: on deploy, and for OUs registered later.
export class TopLevelOuControl extends Construct {
  constructor(scope: Construct, id: string, props: TopLevelOuControlProps) {
    super(scope, id);

    const stack = Stack.of(this);
    const enabledControlArn = stack.formatArn({ service: 'controltower', resource: 'enabledcontrol', resourceName: '*' });
    const entry = path.join(import.meta.dirname, '..', 'functions', 'top-level-ou-control.ts');

    // Permissions of the AWS::ControlTower::EnabledControl handlers in the CloudFormation registry schema,
    // plus the dependent actions from the Service Authorization Reference.
    const enableStatements = [
      new iam.PolicyStatement({
        actions: [
          'controltower:ListEnabledControls',
          'controltower:ListGuardrailsForTarget',
          'controltower:EnableControl',
          'controltower:EnableGuardrail',
        ],
        resources: ['*'],
      }),
      new iam.PolicyStatement({
        actions: ['controltower:TagResource'],
        resources: [enabledControlArn],
      }),
      new iam.PolicyStatement({
        actions: ['organizations:DescribePolicy', 'organizations:ListPoliciesForTarget', 'organizations:ListTargetsForPolicy'],
        resources: ['*'],
      }),
      new iam.PolicyStatement({
        actions: ['organizations:CreatePolicy', 'organizations:UpdatePolicy', 'organizations:AttachPolicy', 'organizations:DetachPolicy'],
        resources: ['*'],
        conditions: { StringEquals: { 'organizations:PolicyType': props.policyType } },
      }),
    ];

    const onEventHandler = new lambda.NodejsFunction(this, 'on-event', {
      ...nodejsBundling,
      entry,
      handler: 'onEvent',
      runtime: Runtime.NODEJS_26_X,
      logGroup: functionLogGroup(this, 'on-event-logs'),
      timeout: Duration.minutes(5),
      initialPolicy: [
        ...enableStatements,
        new iam.PolicyStatement({
          actions: [
            'organizations:ListRoots',
            'organizations:ListOrganizationalUnitsForParent',
            'controltower:ListEnabledBaselines',
            'controltower:ListManagedAccounts',
            'controltower:ListManagedOrganizationalUnits',
            'controltower:DisableGuardrail',
          ],
          resources: ['*'],
        }),
        new iam.PolicyStatement({
          actions: ['controltower:ListTagsForResource'],
          resources: [enabledControlArn],
        }),
        new iam.PolicyStatement({
          actions: ['controltower:DisableControl'],
          resources: [enabledControlArn],
          conditions: { StringEquals: { [`aws:ResourceTag/${OWNER_TAG_KEY}`]: OWNER_TAG_VALUE } },
        }),
        new iam.PolicyStatement({
          actions: ['organizations:DeletePolicy'],
          resources: ['*'],
          conditions: { StringEquals: { 'organizations:PolicyType': props.policyType } },
        }),
      ],
    });

    const isCompleteHandler = new lambda.NodejsFunction(this, 'is-complete', {
      ...nodejsBundling,
      entry,
      handler: 'isComplete',
      runtime: Runtime.NODEJS_26_X,
      logGroup: functionLogGroup(this, 'is-complete-logs'),
      timeout: Duration.minutes(1),
      initialPolicy: [new iam.PolicyStatement({ actions: ['controltower:GetControlOperation'], resources: ['*'] })],
    });

    const provider = new cr.Provider(this, 'provider', {
      onEventHandler,
      isCompleteHandler,
      queryInterval: Duration.seconds(30),
      totalTimeout: Duration.hours(1),
      logGroup: functionLogGroup(this, 'provider-logs'),
    });

    new CustomResource(this, 'Resource', {
      serviceToken: provider.serviceToken,
      resourceType: 'Custom::TopLevelOuControl',
      properties: {
        [PROP_CONTROL_IDENTIFIER]: props.controlIdentifier,
        [PROP_EXCLUDED_OU_ARNS]: props.excludedOuArns,
      },
    });

    const onOuRegisteredHandler = new lambda.NodejsFunction(this, 'on-ou-registered', {
      ...nodejsBundling,
      entry,
      handler: 'onOuRegistered',
      runtime: Runtime.NODEJS_26_X,
      logGroup: functionLogGroup(this, 'on-ou-registered-logs'),
      timeout: Duration.minutes(1),
      environment: {
        [ENV_CONTROL_IDENTIFIER]: props.controlIdentifier,
        [ENV_EXCLUDED_OU_ARNS]: Fn.join(',', props.excludedOuArns),
      },
      initialPolicy: [
        ...enableStatements,
        new iam.PolicyStatement({
          actions: ['organizations:ListRoots', 'organizations:ListParents', 'organizations:DescribeOrganizationalUnit'],
          resources: ['*'],
        }),
      ],
    });

    // Control Tower lifecycle events reach EventBridge in the home region through CloudTrail.
    // https://docs.aws.amazon.com/controltower/latest/userguide/lifecycle-events.html#register-organizational-unit
    new events.Rule(this, 'ou-registered', {
      eventPattern: {
        source: ['aws.controltower'],
        detailType: ['AWS Service Event via CloudTrail'],
        detail: {
          eventName: ['RegisterOrganizationalUnit'],
          serviceEventDetails: {
            registerOrganizationalUnitStatus: {
              state: ['SUCCEEDED'],
            },
          },
        },
      },
      targets: [new LambdaFunction(onOuRegisteredHandler)],
    });
  }
}
