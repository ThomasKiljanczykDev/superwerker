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
import { mockClient } from 'aws-sdk-client-mock';

import { handler } from '../../src/functions/prepare-account';
import { context, createEvent, deleteEvent, updateEvent } from './fixtures';

const organizationsClientMock = mockClient(OrganizationsClient);
const ssmClientMock = mockClient(SSMClient);
const kmsClientMock = mockClient(KMSClient);
const existingKeyArn = 'arn:aws:kms:us-east-1:123456789012:key/existing';
const properties = {
  SIGNAL_URL: 'https://example.com',
  CONTROL_TOWER_VERSION_PARAMETER: '/superwerker/controltower/version',
  CONTROL_TOWER_REGIONS_PARAMETER: '/superwerker/controltower/regions',
  CONTROL_TOWER_KMS_KEY_PARAMETER: '/superwerker/controltower/kms_key',
  CONTROL_TOWER_SECURITY_OU_PARAMETER: '/superwerker/controltower/security_ou',
  CONTROL_TOWER_SANDBOX_OU_PARAMETER: '/superwerker/controltower/sandbox_ou',
  CONTROL_TOWER_BUCKET_RETENTION_LOGGING_PARAMETER: '/superwerker/controltower/bucket_retention_logging',
  CONTROL_TOWER_BUCKET_RETENTION_ACCESS_LOGGING_PARAMETER: '/superwerker/controltower/bucket_retention_access_logging',
};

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

    const response = await handler(createEvent(properties), context);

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

    const response = await handler(createEvent(properties), context);

    expect(response).toMatchObject({ PhysicalResourceId: 'organisationalreadyexists' });

    expect(organizationsClientMock).toHaveReceivedCommandWith(CreateOrganizationCommand, { FeatureSet: 'ALL' });
  });

  it('throws when CreateOrganization returns no organization id', async () => {
    organizationsClientMock.on(CreateOrganizationCommand).resolves({});

    await expect(handler(createEvent(properties), context)).rejects.toThrow(
      'Unexpected error while creating organization: Error: CreateOrganization returned no organization id',
    );
  });

  it('throw on unexpected org error', async () => {
    organizationsClientMock
      .on(CreateOrganizationCommand)
      .rejects(new AccountOwnerNotVerifiedException({ message: 'dummy message', $metadata: {} }));

    await expect(handler(createEvent(properties), context)).rejects.toThrow(
      'Unexpected error while creating organization: AccountOwnerNotVerifiedException: dummy message',
    );
  });

  it('ignore ssm already existing', async () => {
    organizationsClientMock.on(CreateOrganizationCommand).resolves({
      Organization: {
        Id: 'org-id',
      },
    });
    ssmClientMock.on(PutParameterCommand).rejects(new ParameterAlreadyExists({ message: 'dummy message', $metadata: {} }));

    const response = await handler(createEvent(properties), context);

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

    await expect(handler(createEvent(properties), context)).rejects.toThrow(
      'Unexpected error while creating SSM Parameter: ParameterLimitExceeded: dummy message',
    );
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

    const response = await handler(updateEvent(properties), context);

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

    await expect(handler(updateEvent(properties), context)).rejects.toThrow(
      'Unexpected error while creating SSM Parameter: ParameterLimitExceeded: dummy message',
    );
  });

  it.each([
    ['no signal url', { ...properties, SIGNAL_URL: undefined }, 'SIGNAL_URL'],
    ['an empty kms key parameter name', { ...properties, CONTROL_TOWER_KMS_KEY_PARAMETER: '' }, 'CONTROL_TOWER_KMS_KEY_PARAMETER'],
  ])('rejects a Create event with %s before creating the organization', async (_case, invalidProperties, invalidProperty) => {
    const result = handler(createEvent(invalidProperties, { logicalResourceId: 'PrepareAccount' }), context);

    await expect(result).rejects.toThrow('Invalid ResourceProperties for PrepareAccount');
    await expect(result).rejects.toThrow(`at ${invalidProperty}`);
    expect(organizationsClientMock).not.toHaveReceivedCommand(CreateOrganizationCommand);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Custom Resource Delete without resource properties', async () => {
    const result = await handler(deleteEvent(), context);

    expect(organizationsClientMock).not.toHaveReceivedCommand(CreateOrganizationCommand);
    expect(result).toEqual({});
  });

  it('Custom Resource Delete', async () => {
    const result = await handler(deleteEvent(properties), context);

    expect(organizationsClientMock).not.toHaveReceivedCommand(CreateOrganizationCommand);

    expect(result).toMatchObject({});
  });
});

describe('control tower kms key', () => {
  const event = createEvent(properties);

  beforeEach(() => {
    organizationsClientMock.reset();
    kmsClientMock.reset();
    ssmClientMock.reset();
    organizationsClientMock.on(CreateOrganizationCommand).resolves({ Organization: { Id: 'org-id' } });
    ssmClientMock.on(PutParameterCommand).resolves({});
  });

  it('keeps the key from the existing parameter', async () => {
    ssmClientMock.on(GetParameterCommand).resolves({ Parameter: { Value: existingKeyArn } });

    await handler(event, context);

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

    await handler(event, context);

    expect(kmsClientMock).toHaveReceivedCommand(CreateKeyCommand);
    expect(kmsClientMock).toHaveReceivedCommandWith(EnableKeyRotationCommand, { KeyId: 'new' });
    expect(ssmClientMock).toHaveReceivedCommandWith(PutParameterCommand, {
      Name: '/superwerker/controltower/kms_key',
      Value: newKeyArn,
    });
    const policyDocument = kmsClientMock.commandCalls(CreateKeyCommand)[0].args[0].input.Policy;
    if (typeof policyDocument !== 'string') {
      throw new Error('CreateKey was sent without a policy');
    }
    const policy = JSON.parse(policyDocument);
    expect(policy.Statement).toHaveLength(3);
    expect(policy.Statement[0].Principal.AWS).toBe('arn:aws:iam::123456789012:root');
  });
});
