import { CfnWaitCondition, CfnWaitConditionHandle, NestedStack, NestedStackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';

import { PrepareAccount } from '../constructs/prepare-account';

export class PrepareStack extends NestedStack {
  static controlTowerRegionsParameter = '/superwerker/controltower/regions';
  static controlTowerKmsKeyParameter = '/superwerker/controltower/kms_key';
  static controlTowerSecurityOuSsmParameter = '/superwerker/controltower/security_ou_name';
  static controlTowerBucketRetentionLoggingParameter = '/superwerker/controltower/bucket_retention_logging';
  static controlTowerBucketRetentionAccessLoggingParameter = '/superwerker/controltower/bucket_retention_access_logging';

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
      controlTowerRegionsParameter: PrepareStack.controlTowerRegionsParameter,
      controlTowerKmsKeyParameter: PrepareStack.controlTowerKmsKeyParameter,
      controlTowerSecurityOuSsmParameter: PrepareStack.controlTowerSecurityOuSsmParameter,
      controlTowerBucketRetentionLoggingParameter: PrepareStack.controlTowerBucketRetentionLoggingParameter,
      controlTowerBucketRetentionAccessLoggingParameter: PrepareStack.controlTowerBucketRetentionAccessLoggingParameter,
    });
  }
}
