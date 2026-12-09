import * as path from 'path';

import { CustomResource, Duration, aws_iam as iam, aws_lambda as lambda, RemovalPolicy, aws_ssm as ssm, Stack } from 'aws-cdk-lib';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import * as cr from 'aws-cdk-lib/custom-resources';
import { Construct, Node } from 'constructs';

import { PROP_DOMAIN, PROP_PARAM_NAME } from '../functions/hosted-zone-dkim-propagation.on-event-handler';
import { nodejsBundling } from './bundling';

export interface HostedZoneDKIMPropagationProps {
  readonly domain: string;
  readonly propagationParameter: ssm.StringParameter;
}

export class HostedZoneDKIMPropagation extends Construct {
  constructor(scope: Construct, id: string, props: HostedZoneDKIMPropagationProps) {
    super(scope, id);

    new CustomResource(this, 'Resource', {
      serviceToken: HostedZoneDKIMPropagationProvider.getOrCreate(this, {
        propagationParam: props.propagationParameter,
      }),
      resourceType: 'Custom::HostedZoneDKIMPropagation',
      properties: {
        [PROP_DOMAIN]: props.domain,
        [PROP_PARAM_NAME]: props.propagationParameter.parameterName,
      },
    });
  }
}

interface HostedZoneDKIMPropagationProviderProps {
  readonly propagationParam: ssm.StringParameter;
}

class HostedZoneDKIMPropagationProvider extends Construct {
  /**
   * Returns the singleton provider.
   */
  public static getOrCreate(scope: Construct, props: HostedZoneDKIMPropagationProviderProps) {
    const stack = Stack.of(scope);
    const id = 'rootmail.hosted-zone-dkim-propagation-provider';
    const existing = Node.of(stack).tryFindChild(id);
    const x = existing instanceof HostedZoneDKIMPropagationProvider ? existing : new HostedZoneDKIMPropagationProvider(stack, id, props);
    return x.provider.serviceToken;
  }

  private readonly provider: cr.Provider;

  constructor(scope: Construct, id: string, props: HostedZoneDKIMPropagationProviderProps) {
    super(scope, id);

    const isCompleteHandlerFunc = new NodejsFunction(this, 'is-complete-handler', {
      ...nodejsBundling,
      entry: path.join(import.meta.dirname, '..', 'functions', 'hosted-zone-dkim-propagation.is-complete-handler.ts'),
      runtime: lambda.Runtime.NODEJS_26_X,
      logGroup: new LogGroup(this, 'is-complete-handler-logs', {
        retention: RetentionDays.THREE_DAYS,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
      timeout: Duration.seconds(30),
    });

    isCompleteHandlerFunc.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'ses:GetIdentityVerificationAttributes',
          'ses:GetAccountSendingEnabled',
          'ses:GetIdentityDkimAttributes',
          'ses:GetIdentityNotificationAttributes',
        ],
        effect: iam.Effect.ALLOW,
        resources: ['*'],
      }),
    );

    isCompleteHandlerFunc.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:PutParameter'],
        effect: iam.Effect.ALLOW,
        resources: [props.propagationParam.parameterArn],
      }),
    );

    const onEventHandlerFunc = new NodejsFunction(this, 'on-event-handler', {
      ...nodejsBundling,
      entry: path.join(import.meta.dirname, '..', 'functions', 'hosted-zone-dkim-propagation.on-event-handler.ts'),
      runtime: lambda.Runtime.NODEJS_26_X,
      logGroup: new LogGroup(this, 'on-event-handler-logs', {
        retention: RetentionDays.THREE_DAYS,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
      timeout: Duration.seconds(10),
    });

    this.provider = new cr.Provider(this, 'hosted-zone-dkim-propagation-provider', {
      isCompleteHandler: isCompleteHandlerFunc,
      queryInterval: Duration.seconds(10),
      onEventHandler: onEventHandlerFunc,
    });
  }
}
