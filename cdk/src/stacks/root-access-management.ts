import * as path from 'path';

import { CustomResource, Duration, NestedStack, NestedStackProps } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Provider } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

import { defaultCfnResource } from '../constructs/cfn';
import { functionLogGroup } from '../constructs/function-log-group';
import { IAM_SERVICE_PRINCIPAL } from '../functions/root-access-management';

// Centralized root access for member accounts: https://docs.aws.amazon.com/IAM/latest/UserGuide/id_root-enable-root-access.html
// Accounts created through Organizations afterwards have no root credentials.
export class RootAccessManagementStack extends NestedStack {
  constructor(scope: Construct, id: string, props: NestedStackProps) {
    super(scope, id, props);

    const onEvent = new NodejsFunction(this, 'root-access-management-on-event', {
      entry: path.join(import.meta.dirname, '..', 'functions', 'root-access-management.ts'),
      runtime: Runtime.NODEJS_26_X,
      logGroup: functionLogGroup(this, 'root-access-management-on-event-logs'),
      timeout: Duration.minutes(5),
      initialPolicy: [
        new iam.PolicyStatement({
          actions: ['organizations:EnableAWSServiceAccess'],
          resources: ['*'],
          conditions: { StringEquals: { 'organizations:ServicePrincipal': IAM_SERVICE_PRINCIPAL } },
        }),
        // organizations:ListAccountsForParent is listed as required for enabling the IAM features.
        new iam.PolicyStatement({
          actions: [
            'iam:ListOrganizationsFeatures',
            'iam:EnableOrganizationsRootCredentialsManagement',
            'iam:EnableOrganizationsRootSessions',
            'organizations:ListAccountsForParent',
          ],
          resources: ['*'],
        }),
      ],
    });

    const provider = new Provider(this, 'root-access-management-provider', {
      onEventHandler: onEvent,
      logGroup: functionLogGroup(this, 'root-access-management-provider-logs'),
    });

    const rootAccessManagement = new CustomResource(this, 'RootAccessManagement', {
      serviceToken: provider.serviceToken,
      resourceType: 'Custom::RootAccessManagement',
    });
    defaultCfnResource(rootAccessManagement).overrideLogicalId('RootAccessManagement');
  }
}
