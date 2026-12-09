import { RemovalPolicy } from 'aws-cdk-lib';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';

// Lambda creates /aws/lambda/<name> lazily outside of CloudFormation, so it outlives the function.
// A stack-owned group with a generated name is removed together with the function and cannot collide
// with a group that already exists for the same function.
export function functionLogGroup(scope: Construct, id: string): LogGroup {
  return new LogGroup(scope, id, {
    retention: RetentionDays.ONE_MONTH,
    removalPolicy: RemovalPolicy.DESTROY,
  });
}
