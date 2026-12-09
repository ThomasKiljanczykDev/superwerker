import { CreateKeyCommand, EnableKeyRotationCommand, KMSClient } from '@aws-sdk/client-kms';
import {
  AlreadyInOrganizationException,
  CreateOrganizationCommand,
  CreateOrganizationCommandOutput,
  OrganizationsClient,
} from '@aws-sdk/client-organizations';
import {
  GetParameterCommand,
  ParameterAlreadyExists,
  ParameterNotFound,
  ParameterType,
  PutParameterCommand,
  PutParameterCommandOutput,
  SSMClient,
} from '@aws-sdk/client-ssm';
import type { CdkCustomResourceEvent, CdkCustomResourceResponse, Context } from 'aws-lambda';
import * as z from 'zod/mini';

import { nonEmptyString, parseResourceProperties } from './utils/resource-properties';

const CT_VERSION = '3.3';
const CT_SECURITY_OU_NAME = 'Security';
const CT_SANDBOX_OU_NAME = 'Sandbox';
const CT_BUCKET_RETENTION_LOGGING = '90';
const CT_BUCKET_RETENTION_ACCESS_LOGGING = '365';

const Properties = z.object({
  ServiceToken: nonEmptyString(),
  SIGNAL_URL: nonEmptyString(),
  CONTROL_TOWER_VERSION_PARAMETER: nonEmptyString(),
  CONTROL_TOWER_REGIONS_PARAMETER: nonEmptyString(),
  CONTROL_TOWER_KMS_KEY_PARAMETER: nonEmptyString(),
  CONTROL_TOWER_SECURITY_OU_PARAMETER: nonEmptyString(),
  CONTROL_TOWER_SANDBOX_OU_PARAMETER: nonEmptyString(),
  CONTROL_TOWER_BUCKET_RETENTION_LOGGING_PARAMETER: nonEmptyString(),
  CONTROL_TOWER_BUCKET_RETENTION_ACCESS_LOGGING_PARAMETER: nonEmptyString(),
});

export async function handler(event: CdkCustomResourceEvent, _context: Context): Promise<CdkCustomResourceResponse> {
  console.log({ RequestType: event.RequestType, LogicalResourceId: event.LogicalResourceId, RequestId: event.RequestId });

  switch (event.RequestType) {
    case 'Create':
    case 'Update':
      const {
        ServiceToken: serviceToken,
        SIGNAL_URL: cfnSignal,
        CONTROL_TOWER_VERSION_PARAMETER: controlTowerVersionParameterName,
        CONTROL_TOWER_REGIONS_PARAMETER: controlTowerRegionsParameterName,
        CONTROL_TOWER_KMS_KEY_PARAMETER: controlTowerKmsKeyParameterName,
        CONTROL_TOWER_SECURITY_OU_PARAMETER: securityOuSsmParameterName,
        CONTROL_TOWER_SANDBOX_OU_PARAMETER: sandboxOuSsmParameterName,
        CONTROL_TOWER_BUCKET_RETENTION_LOGGING_PARAMETER: bucketRetetionLoggingParameterName,
        CONTROL_TOWER_BUCKET_RETENTION_ACCESS_LOGGING_PARAMETER: bucketRetetionAccessLoggingParameterName,
      } = parseResourceProperties(Properties, event);
      const CT_REGIONS = serviceToken.split(':')[3];

      console.log('Creating organizations...');
      let physicalResourceId;
      try {
        const organization = await createOrganizations();
        physicalResourceId = organization.Organization?.Id;
        if (!physicalResourceId) {
          throw new Error('CreateOrganization returned no organization id');
        }
      } catch (e) {
        if (e instanceof AlreadyInOrganizationException) {
          console.log('Organization already exists, skipping creation');
          physicalResourceId = 'organisationalreadyexists';
        } else {
          throw new Error('Unexpected error while creating organization: ' + e);
        }
      }

      console.log('Creating SSM parameters...');
      const ssmClient = new SSMClient();

      // due to legacy reasons, we need to create a parameters to allow custom values for Control Tower Settings
      // This is especially important for the OUs, as the default naming convention for the OUs in Control Tower has changed over time
      // We also provide hereby an option for end users to customize their Control Tower LZ without having these option in the main cloudformation template

      await createSsmParameter(
        ssmClient,
        securityOuSsmParameterName,
        CT_SECURITY_OU_NAME,
        `(superwerker) Control Tower name of ${CT_SECURITY_OU_NAME} OU (cannot be changed after first install)`,
      );

      await createSsmParameter(
        ssmClient,
        sandboxOuSsmParameterName,
        CT_SANDBOX_OU_NAME,
        `(superwerker) Control Tower name of ${CT_SANDBOX_OU_NAME} OU (cannot be changed after first install)`,
      );

      await createSsmParameter(ssmClient, controlTowerVersionParameterName, CT_VERSION, '(superwerker) Control Tower version');

      await createSsmParameter(
        ssmClient,
        controlTowerRegionsParameterName,
        `${CT_REGIONS}`,
        '(superwerker) Control Tower governed regions',
        ParameterType.STRING_LIST,
      );

      const controlTowerKmsKeyArn = await getOrCreateControlTowerKmsKeyArn(ssmClient, controlTowerKmsKeyParameterName, serviceToken);
      await createSsmParameter(
        ssmClient,
        controlTowerKmsKeyParameterName,
        controlTowerKmsKeyArn,
        '(superwerker) Control Tower KMS key arn for log encryption',
      );

      await createSsmParameter(
        ssmClient,
        bucketRetetionLoggingParameterName,
        CT_BUCKET_RETENTION_LOGGING,
        '(superwerker) Control Tower bucket retention for logging ',
      );

      await createSsmParameter(
        ssmClient,
        bucketRetetionAccessLoggingParameterName,
        CT_BUCKET_RETENTION_ACCESS_LOGGING,
        '(superwerker) Control Tower bucket retention for access logging ',
      );

      // signal cloudformation stack that control tower setup is complete
      console.log('Signaling cloudformation stack');
      await signalWaitCondition(cfnSignal);

      return { PhysicalResourceId: physicalResourceId };

    case 'Delete':
      return {};
  }
}

// A failed signal is logged, not thrown: the WaitCondition times out instead of failing this resource.
export async function signalWaitCondition(signalUrl: string): Promise<void> {
  try {
    const response = await fetch(signalUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Status: 'SUCCESS',
        Reason: 'Organization creation completed',
        UniqueId: 'doesthisreallyhavetobeunique',
        Data: 'Organization creation completed',
      }),
    });
    if (!response.ok) {
      throw new Error(`Request failed with status code ${response.status}`);
    }
  } catch (error) {
    console.log('Error when sending cloudformation signal', error instanceof Error ? error.message : 'unknown error');
  }
}

// Existing installs already have the parameter and keep their key. Only a fresh install creates one.
export async function getOrCreateControlTowerKmsKeyArn(ssmClient: SSMClient, parameterName: string, serviceToken: string): Promise<string> {
  try {
    const existing = await ssmClient.send(new GetParameterCommand({ Name: parameterName }));
    if (existing.Parameter?.Value) {
      return existing.Parameter.Value;
    }
  } catch (e) {
    if (!(e instanceof ParameterNotFound)) {
      throw new Error('Unexpected error while reading SSM Parameter: ' + e);
    }
  }

  const [, partition, , region, accountId] = serviceToken.split(':');
  const keyArnPattern = `arn:${partition}:kms:${region}:${accountId}:key/*`;
  const kmsClient = new KMSClient({ region });
  const { KeyMetadata } = await kmsClient.send(
    new CreateKeyCommand({
      Description: 'KMS key used by AWS Control Tower',
      Tags: [{ TagKey: 'Name', TagValue: 'superwerker-control-tower' }],
      Policy: JSON.stringify({
        Version: '2012-10-17',
        Statement: [
          {
            Sid: 'Enable IAM User Permissions',
            Effect: 'Allow',
            Principal: { AWS: `arn:${partition}:iam::${accountId}:root` },
            Action: 'kms:*',
            Resource: '*',
          },
          {
            Sid: 'Allow Config to use KMS for encryption',
            Effect: 'Allow',
            Principal: { Service: 'config.amazonaws.com' },
            Action: ['kms:Decrypt', 'kms:GenerateDataKey'],
            Resource: keyArnPattern,
          },
          {
            Sid: 'Allow CloudTrail to use KMS for encryption',
            Effect: 'Allow',
            Principal: { Service: 'cloudtrail.amazonaws.com' },
            Action: ['kms:GenerateDataKey*', 'kms:Decrypt'],
            Resource: keyArnPattern,
            Condition: {
              StringEquals: {
                'aws:SourceArn': `arn:${partition}:cloudtrail:${region}:${accountId}:trail/aws-controltower-BaselineCloudTrail`,
              },
              StringLike: { 'kms:EncryptionContext:aws:cloudtrail:arn': `arn:${partition}:cloudtrail:*:${accountId}:trail/*` },
            },
          },
        ],
      }),
    }),
  );
  if (!KeyMetadata?.Arn) {
    throw new Error('CreateKey returned no key metadata');
  }
  await kmsClient.send(new EnableKeyRotationCommand({ KeyId: KeyMetadata.KeyId }));
  return KeyMetadata.Arn;
}

export async function createSsmParameter(
  ssmClient: SSMClient,
  parameterName: string,
  parameterValue: string,
  parameterDescription: string,
  parameterType: ParameterType = ParameterType.STRING,
): Promise<PutParameterCommandOutput | undefined> {
  const parameterExistsMessage = 'SSM Parameter already exists, skipping creation';
  const unexpectedErrorMessage = 'Unexpected error while creating SSM Parameter: ';
  try {
    console.log(`creating ssm parameter for Control Tower: ${parameterName}`);

    const param = {
      Name: parameterName,
      Description: parameterDescription,
      Value: parameterValue,
      Type: parameterType,
      Overwrite: false,
    };
    const putParameterCommand = new PutParameterCommand(param);
    return await ssmClient.send(putParameterCommand);
  } catch (e) {
    if (e instanceof ParameterAlreadyExists) {
      console.log(parameterExistsMessage);
      return undefined;
    } else {
      throw new Error(unexpectedErrorMessage + e);
    }
  }
}

export async function createOrganizations(): Promise<CreateOrganizationCommandOutput> {
  const client = new OrganizationsClient({ region: 'us-east-1' });
  const command = new CreateOrganizationCommand({ FeatureSet: 'ALL' });
  return client.send(command);
}
