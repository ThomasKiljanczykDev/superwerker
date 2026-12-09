import { CfnWaitCondition, CfnWaitConditionHandle, NestedStack, NestedStackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';

import { PrepareAccount } from '../constructs/prepare-account';

export class PrepareStack extends NestedStack {
  static controlTowerVersionParameter = '/superwerker/controltower/version';
  static controlTowerRegionsParameter = '/superwerker/controltower/regions';
  static controlTowerKmsKeyParameter = '/superwerker/controltower/kms_key';
  static controlTowerSecurityOuSsmParameter = '/superwerker/controltower/security_ou_name';
  static controlTowerSandboxOuSsmParameter = '/superwerker/controltower/sandbox_ou_name';
  static controlTowerBucketRetetionLoggingParameter = '/superwerker/controltower/bucket_retention_logging';
  static controlTowerBucketRetetionAccessLoggingParameter = '/superwerker/controltower/bucket_retention_access_logging';

  constructor(scope: Construct, id: string, props: NestedStackProps) {
    super(scope, id, props);

    // only waits on the first time the stack is created
    const prepareAccountReadyHandle = new CfnWaitConditionHandle(this, 'prepareAccountReadyHandle');
    new CfnWaitCondition(this, 'prepareAccountWaitCondtion', {
      handle: prepareAccountReadyHandle.ref,
      timeout: '300', // fail after 5 minutes of no signal
    });

    new PrepareAccount(this, 'PrepareAccount', {
      orgCreatedSignal: prepareAccountReadyHandle.ref,
      controlTowerVersionParameter: PrepareStack.controlTowerVersionParameter,
      controlTowerRegionsParameter: PrepareStack.controlTowerRegionsParameter,
      controlTowerKmsKeyParameter: PrepareStack.controlTowerKmsKeyParameter,
      controlTowerSecurityOuSsmParameter: PrepareStack.controlTowerSecurityOuSsmParameter,
      controlTowerSandboxOuSsmParameter: PrepareStack.controlTowerSandboxOuSsmParameter,
      controlTowerBucketRetetionLoggingParameter: PrepareStack.controlTowerBucketRetetionLoggingParameter,
      controlTowerBucketRetetionAccessLoggingParameter: PrepareStack.controlTowerBucketRetetionAccessLoggingParameter,
    });
  }
}
