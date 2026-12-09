import 'aws-sdk-client-mock-jest/vitest';

import { CreateKeyCommand, EnableKeyRotationCommand, KMSClient } from '@aws-sdk/client-kms';
import {
  AccountOwnerNotVerifiedException,
  AlreadyInOrganizationException,
  CreateOrganizationCommand,
  OrganizationsClient,
} from '@aws-sdk/client-organizations';
import {
  GetParameterCommand,
  ParameterAlreadyExists,
  ParameterLimitExceeded,
  ParameterNotFound,
  PutParameterCommand,
  SSMClient,
} from '@aws-sdk/client-ssm';
import {
  CloudFormationCustomResourceCreateEvent,
  CloudFormationCustomResourceDeleteEvent,
  CloudFormationCustomResourceUpdateEvent,
  Context,
} from 'aws-lambda';
import { mockClient } from 'aws-sdk-client-mock';
import axios from 'axios';
import type { Mocked } from 'vitest';

import { handler } from '../../src/functions/./prepare-account';

const organizationsClientMock = mockClient(OrganizationsClient);
const ssmClientMock = mockClient(SSMClient);
const kmsClientMock = mockClient(KMSClient);
const existingKeyArn = 'arn:aws:kms:us-east-1:123456789012:key/existing';

vi.mock('axios');
const mockedAxios = axios as Mocked<typeof axios>;

describe('create organizations function', () => {
  beforeEach(() => {
    organizationsClientMock.reset();
    kmsClientMock.reset();
    ssmClientMock.on(GetParameterCommand).resolves({ Parameter: { Value: existingKeyArn } });
    mockedAxios.put.mockImplementation(() => Promise.resolve({ data: {} }));
  });

  it('create organization', async () => {
    organizationsClientMock.on(CreateOrganizationCommand).resolves({
      Organization: {
        Id: 'org-id',
      },
    });
    ssmClientMock.on(PutParameterCommand).resolves({});

    const response = await handler(
      {
        RequestType: 'Create',
        ResourceProperties: {
          SIGNAL_URL: 'https://example.com',
          ServiceToken: 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler',
        },
      } as unknown as CloudFormationCustomResourceCreateEvent,
      {} as Context,
    );

    expect(response).toMatchObject({ PhysicalResourceId: 'org-id' });

    expect(organizationsClientMock).toHaveReceivedCommandWith(CreateOrganizationCommand, { FeatureSet: 'ALL' });
  });

  it('skip create organization ', async () => {
    organizationsClientMock
      .on(CreateOrganizationCommand)
      .rejects(new AlreadyInOrganizationException({ message: 'Organization already exists', $metadata: {} }));

    ssmClientMock.on(PutParameterCommand).resolves({});

    const response = await handler(
      {
        RequestType: 'Create',
        ResourceProperties: {
          SIGNAL_URL: 'https://example.com',
          ServiceToken: 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler',
        },
      } as unknown as CloudFormationCustomResourceCreateEvent,
      {} as Context,
    );

    expect(response).toMatchObject({ PhysicalResourceId: 'organisationalreadyexists' });

    expect(organizationsClientMock).toHaveReceivedCommandWith(CreateOrganizationCommand, { FeatureSet: 'ALL' });
  });

  it('throw on unexpected org error', async () => {
    organizationsClientMock
      .on(CreateOrganizationCommand)
      .rejects(new AccountOwnerNotVerifiedException({ message: 'dummy message', $metadata: {} }));

    try {
      await handler(
        {
          RequestType: 'Create',
          ResourceProperties: {
            SIGNAL_URL: 'https://example.com',
            ServiceToken: 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler',
          },
        } as unknown as CloudFormationCustomResourceCreateEvent,
        {} as Context,
      );
    } catch (e) {
      expect(e).toMatchObject(new Error('Unexpected error while creating organization: AccountOwnerNotVerifiedException: dummy message'));
    }
  });

  it('ignore ssm already existing', async () => {
    organizationsClientMock.on(CreateOrganizationCommand).resolves({
      Organization: {
        Id: 'org-id',
      },
    });
    ssmClientMock.on(PutParameterCommand).rejects(new ParameterAlreadyExists({ message: 'dummy message', $metadata: {} }));

    const response = await handler(
      {
        RequestType: 'Create',
        ResourceProperties: {
          SIGNAL_URL: 'https://example.com',
          ServiceToken: 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler',
        },
      } as unknown as CloudFormationCustomResourceCreateEvent,
      {} as Context,
    );

    expect(response).toMatchObject({ PhysicalResourceId: 'org-id' });

    expect(organizationsClientMock).toHaveReceivedCommandWith(CreateOrganizationCommand, { FeatureSet: 'ALL' });
  });

  it('throw on unexpected ssm error', async () => {
    organizationsClientMock.on(CreateOrganizationCommand).resolves({
      Organization: {
        Id: 'org-id',
      },
    });

    ssmClientMock.on(PutParameterCommand).rejects(new ParameterLimitExceeded({ message: 'dummy message', $metadata: {} }));

    try {
      await handler(
        {
          RequestType: 'Create',
          ResourceProperties: {
            SIGNAL_URL: 'https://example.com',
            SECURITY_OU_SSM_PARAMETER: 'Security',
            SANDBOX_OU_SSM_PARAMETER: 'Sandbox',
            ServiceToken: 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler',
          },
        } as unknown as CloudFormationCustomResourceCreateEvent,
        {} as Context,
      );
    } catch (e) {
      expect(e).toMatchObject(new Error('Unexpected error while creating SSM Parameter: ParameterLimitExceeded: dummy message'));
    }
  });

  it('Return response when cloudformation wait condition signal request fails', async () => {
    mockedAxios.put.mockImplementation(() => Promise.reject(403));

    organizationsClientMock.on(CreateOrganizationCommand).resolves({
      Organization: {
        Id: 'org-id',
      },
    });

    ssmClientMock.on(PutParameterCommand).rejects(new ParameterAlreadyExists({ message: 'dummy message', $metadata: {} }));

    const response = await handler(
      {
        RequestType: 'Update',
        ResourceProperties: {
          SIGNAL_URL: 'https://example.com',
          SECURITY_OU_SSM_PARAMETER: 'Security',
          SANDBOX_OU_SSM_PARAMETER: 'Sandbox',
          ServiceToken: 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler',
        },
      } as unknown as CloudFormationCustomResourceUpdateEvent,
      {} as Context,
    );

    expect(response).toMatchObject({ PhysicalResourceId: 'org-id' });
  });

  it('Custom Resource Update', async () => {
    organizationsClientMock.on(CreateOrganizationCommand).resolves({
      Organization: {
        Id: 'org-id',
      },
    });

    ssmClientMock.on(PutParameterCommand).rejects(new ParameterLimitExceeded({ message: 'dummy message', $metadata: {} }));

    try {
      await handler(
        {
          RequestType: 'Update',
          ResourceProperties: {
            SIGNAL_URL: 'https://example.com',
            SECURITY_OU_SSM_PARAMETER: 'Security',
            SANDBOX_OU_SSM_PARAMETER: 'Sandbox',
            ServiceToken: 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler',
          },
        } as unknown as CloudFormationCustomResourceUpdateEvent,
        {} as Context,
      );
    } catch (e) {
      expect(e).toMatchObject(new Error('Unexpected error while creating SSM Parameter: ParameterLimitExceeded: dummy message'));
    }
  });

  it('Custom Resource Delete', async () => {
    const result = await handler(
      {
        RequestType: 'Delete',
        ResourceProperties: {
          SIGNAL_URL: 'https://example.com',
          SECURITY_OU_SSM_PARAMETER: 'Security',
          SANDBOX_OU_SSM_PARAMETER: 'Sandbox',
          ServiceToken: 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler',
        },
      } as unknown as CloudFormationCustomResourceDeleteEvent,
      {} as Context,
    );

    expect(organizationsClientMock).not.toHaveReceivedCommand(CreateOrganizationCommand);

    expect(result).toMatchObject({});
  });
});

describe('control tower kms key', () => {
  const event = {
    RequestType: 'Create',
    ResourceProperties: {
      SIGNAL_URL: 'https://example.com',
      CONTROL_TOWER_KMS_KEY_PARAMETER: '/superwerker/controltower/kms_key',
      ServiceToken: 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler',
    },
  } as unknown as CloudFormationCustomResourceCreateEvent;

  beforeEach(() => {
    organizationsClientMock.reset();
    kmsClientMock.reset();
    ssmClientMock.reset();
    organizationsClientMock.on(CreateOrganizationCommand).resolves({ Organization: { Id: 'org-id' } });
    ssmClientMock.on(PutParameterCommand).resolves({});
    mockedAxios.put.mockImplementation(() => Promise.resolve({ data: {} }));
  });

  it('keeps the key from the existing parameter', async () => {
    ssmClientMock.on(GetParameterCommand).resolves({ Parameter: { Value: existingKeyArn } });

    await handler(event, {} as Context);

    expect(kmsClientMock).not.toHaveReceivedCommand(CreateKeyCommand);
    expect(ssmClientMock).toHaveReceivedCommandWith(PutParameterCommand, {
      Name: '/superwerker/controltower/kms_key',
      Value: existingKeyArn,
    });
  });

  it('creates a rotating key when the parameter does not exist yet', async () => {
    const newKeyArn = 'arn:aws:kms:us-east-1:123456789012:key/new';
    ssmClientMock.on(GetParameterCommand).rejects(new ParameterNotFound({ message: 'not found', $metadata: {} }));
    kmsClientMock.on(CreateKeyCommand).resolves({ KeyMetadata: { KeyId: 'new', Arn: newKeyArn } });
    kmsClientMock.on(EnableKeyRotationCommand).resolves({});

    await handler(event, {} as Context);

    expect(kmsClientMock).toHaveReceivedCommand(CreateKeyCommand);
    expect(kmsClientMock).toHaveReceivedCommandWith(EnableKeyRotationCommand, { KeyId: 'new' });
    expect(ssmClientMock).toHaveReceivedCommandWith(PutParameterCommand, {
      Name: '/superwerker/controltower/kms_key',
      Value: newKeyArn,
    });
    const policy = JSON.parse(kmsClientMock.commandCalls(CreateKeyCommand)[0].args[0].input.Policy as string);
    expect(policy.Statement).toHaveLength(3);
    expect(policy.Statement[0].Principal.AWS).toBe('arn:aws:iam::123456789012:root');
  });
});
