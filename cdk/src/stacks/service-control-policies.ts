import * as path from 'path';

import { CustomResource, Duration, NestedStack, NestedStackProps, Stack } from 'aws-cdk-lib';
import { Effect, PolicyDocument, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Provider } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

import { bundlingRoot } from '../constructs/bundling-root';
import { defaultCfnResource } from '../constructs/cfn';
import { functionLogGroup } from '../constructs/function-log-group';

export class ServiceControlPoliciesStack extends NestedStack {
  constructor(scope: Construct, id: string, props: NestedStackProps) {
    super(scope, id, props);

    const scpRootPolicy = new PolicyDocument({
      statements: [
        new PolicyStatement({
          actions: ['organizations:LeaveOrganization'],
          resources: ['*'],
          effect: Effect.DENY,
          sid: 'PreventLeavingOrganization',
        }),
      ],
    });

    const scpRoot = new CustomResource(this, 'SCPRoot', {
      serviceToken: ServiceControlPolicyRootProvider.getOrCreate(this),
      properties: {
        scpName: 'superwerker-root',
        policy: Stack.of(this).toJsonString(scpRootPolicy.toJSON()),
      },
    });

    defaultCfnResource(scpRoot).overrideLogicalId('SCPRoot');
  }
}

class ServiceControlPolicyRootProvider extends Construct {
  public static getOrCreate(scope: Construct) {
    const stack = Stack.of(scope);
    const id = 'superwerker.service-control-policy-root-provider';
    const existing = stack.node.tryFindChild(id);
    const x = existing instanceof ServiceControlPolicyRootProvider ? existing : new ServiceControlPolicyRootProvider(stack, id);
    return x.provider.serviceToken;
  }

  private readonly provider: Provider;

  constructor(scope: Construct, id: string) {
    super(scope, id);
    const scpRootFn = new NodejsFunction(this, 'service-control-policy-root-on-event', {
      ...bundlingRoot,
      entry: path.join(import.meta.dirname, '..', 'functions', 'service-control-policies-root.ts'),
      runtime: Runtime.NODEJS_26_X,
      logGroup: functionLogGroup(this, 'service-control-policy-root-on-event-logs'),
      initialPolicy: [
        new PolicyStatement({
          effect: Effect.ALLOW,
          resources: ['*'],
          actions: [
            'organizations:CreatePolicy',
            'organizations:UpdatePolicy',
            'organizations:DeletePolicy',
            'organizations:AttachPolicy',
            'organizations:DetachPolicy',
            'organizations:ListRoots',
            'organizations:ListPolicies',
          ],
        }),
      ],
      timeout: Duration.seconds(300),
    });

    this.provider = new Provider(this, 'service-control-policy-root-provider', {
      onEventHandler: scpRootFn,
      logGroup: functionLogGroup(this, 'service-control-policy-root-provider-logs'),
    });
  }
}
