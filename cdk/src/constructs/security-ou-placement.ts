import * as path from 'path';

import { CustomResource, Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import * as lambda from 'aws-cdk-lib/aws-lambda-nodejs';
import * as cr from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

import { ATTR_SECURITY_OU_ARN, PROP_ACCOUNT_IDS, PROP_SECURITY_OU_NAME } from '../functions/security-ou-placement';
import { nodejsBundling } from './bundling';
import { functionLogGroup } from './function-log-group';

interface SecurityOuPlacementProps {
  readonly securityOuName: string;
  readonly accountIds: string[];
}

export class SecurityOuPlacement extends Construct {
  public readonly securityOuArn: string;

  constructor(scope: Construct, id: string, props: SecurityOuPlacementProps) {
    super(scope, id);

    const resource = new CustomResource(this, 'Resource', {
      serviceToken: SecurityOuPlacementProvider.getOrCreate(this),
      resourceType: 'Custom::SecurityOuPlacement',
      properties: {
        [PROP_SECURITY_OU_NAME]: props.securityOuName,
        [PROP_ACCOUNT_IDS]: props.accountIds,
        // CloudFormation serves GetAtt from the last handler response. Bump to re-run the handler on existing stacks
        // when it returns new attributes.
        HandlerRevision: '2',
      },
    });
    this.securityOuArn = resource.getAttString(ATTR_SECURITY_OU_ARN);
  }
}

class SecurityOuPlacementProvider extends Construct {
  public static getOrCreate(scope: Construct) {
    const stack = Stack.of(scope);
    const id = 'superwerker.security-ou-placement-provider';
    const existing = stack.node.tryFindChild(id);
    const x = existing instanceof SecurityOuPlacementProvider ? existing : new SecurityOuPlacementProvider(stack, id);
    return x.provider.serviceToken;
  }

  private readonly provider: cr.Provider;

  constructor(scope: Construct, id: string) {
    super(scope, id);

    this.provider = new cr.Provider(this, 'security-ou-placement-provider', {
      logGroup: functionLogGroup(this, 'security-ou-placement-provider-logs'),
      onEventHandler: new lambda.NodejsFunction(this, 'security-ou-placement-on-event', {
        ...nodejsBundling,
        entry: path.join(import.meta.dirname, '..', 'functions', 'security-ou-placement.ts'),
        runtime: Runtime.NODEJS_26_X,
        logGroup: functionLogGroup(this, 'security-ou-placement-on-event-logs'),
        initialPolicy: [
          new iam.PolicyStatement({
            actions: [
              'organizations:ListRoots',
              'organizations:ListParents',
              'organizations:ListOrganizationalUnitsForParent',
              'organizations:DescribeOrganizationalUnit',
              'organizations:CreateOrganizationalUnit',
              'organizations:MoveAccount',
            ],
            resources: ['*'],
          }),
        ],
      }),
    });
  }
}
