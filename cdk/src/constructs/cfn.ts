import { CfnResource } from 'aws-cdk-lib';
import type { IConstruct } from 'constructs';

export function defaultCfnResource(scope: IConstruct): CfnResource {
  const child = scope.node.defaultChild;
  if (!CfnResource.isCfnResource(child)) {
    throw new Error(`${scope.node.path} has no CfnResource default child`);
  }
  return child;
}
