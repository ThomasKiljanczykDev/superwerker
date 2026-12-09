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
import type {
  CloudFormationCustomResourceCreateEvent,
  CloudFormationCustomResourceDeleteEvent,
  CloudFormationCustomResourceUpdateEvent,
  Context,
} from 'aws-lambda';
import { mockClient } from 'aws-sdk-client-mock';

import { handler } from '../../src/functions/./prepare-account';

const organizationsClientMock = mockClient(OrganizationsClient);
const ssmClientMock = mockClient(SSMClient);
const kmsClientMock = mockClient(KMSClient);
const existingKeyArn = 'arn:aws:kms:us-east-1:123456789012:key/existing';

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('create organizations function', () => {
  beforeEach(() => {
    organizationsClientMock.reset();
    kmsClientMock.reset();
    ssmClientMock.on(GetParameterCommand).resolves({ Parameter: { Value: existingKeyArn } });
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
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://example.com', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Status: 'SUCCESS',
        Reason: 'Organization creation completed',
        UniqueId: 'doesthisreallyhavetobeunique',
        Data: 'Organization creation completed',
      }),
    });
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

    await expect(
      handler(
        {
          RequestType: 'Create',
          ResourceProperties: {
            SIGNAL_URL: 'https://example.com',
            ServiceToken: 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler',
          },
        } as unknown as CloudFormationCustomResourceCreateEvent,
        {} as Context,
      ),
    ).rejects.toThrow('Unexpected error while creating organization: AccountOwnerNotVerifiedException: dummy message');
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

    await expect(
      handler(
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
      ),
    ).rejects.toThrow('Unexpected error while creating SSM Parameter: ParameterLimitExceeded: dummy message');
  });

  it.each([
    ['responds with a non-2xx status', () => fetchMock.mockResolvedValue(new Response(null, { status: 403 }))],
    ['rejects', () => fetchMock.mockRejectedValue(new TypeError('fetch failed'))],
  ])('Return response when cloudformation wait condition signal request %s', async (_case, failSignal) => {
    failSignal();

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
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws on unexpected ssm error during Update', async () => {
    organizationsClientMock.on(CreateOrganizationCommand).resolves({
      Organization: {
        Id: 'org-id',
      },
    });

    ssmClientMock.on(PutParameterCommand).rejects(new ParameterLimitExceeded({ message: 'dummy message', $metadata: {} }));

    await expect(
      handler(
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
      ),
    ).rejects.toThrow('Unexpected error while creating SSM Parameter: ParameterLimitExceeded: dummy message');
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
