import {
  DeactivateMFADeviceCommand,
  DeleteAccessKeyCommand,
  DeleteLoginProfileCommand,
  DeleteSigningCertificateCommand,
  GetLoginProfileCommand,
  IAMClient,
  ListAccessKeysCommand,
  ListMFADevicesCommand,
  ListSigningCertificatesCommand,
  NoSuchEntityException,
} from '@aws-sdk/client-iam';
import { ListAccountsCommand, OrganizationsClient } from '@aws-sdk/client-organizations';
import { AssumeRootCommand, STSClient } from '@aws-sdk/client-sts';
import { mockClient } from 'aws-sdk-client-mock';

import { handler, PHYSICAL_RESOURCE_ID } from '../../src/functions/member-root-credentials-removal';
import { createEvent, deleteEvent, updateEvent } from './fixtures';

const organizationsMock = mockClient(OrganizationsClient);
const stsMock = mockClient(STSClient);
const iamMock = mockClient(IAMClient);

const MANAGEMENT = '111111111111';
const WITH_CREDENTIALS = '222222222222';
const WITHOUT_CREDENTIALS = '333333333333';
const SUSPENDED = '444444444444';

const PROPERTIES = { ManagementAccountId: MANAGEMENT, Partition: 'aws' };
const events = { Create: createEvent, Update: updateEvent, Delete: deleteEvent };
const event = (requestType: keyof typeof events) => events[requestType](PROPERTIES, { physicalResourceId: PHYSICAL_RESOURCE_ID });

const noSuchEntity = () => new NoSuchEntityException({ message: 'not found', $metadata: {} });

// AssumeRoot hands out an access key ID that encodes account and task policy, so IAM fakes know which session calls them.
async function session(getClient: () => unknown): Promise<{ account: string; taskPolicy: string }> {
  const client = getClient();
  if (!(client instanceof IAMClient)) {
    throw new Error('IAM command was not sent by an IAMClient');
  }
  const credentials = await client.config.credentials();
  const [account, taskPolicy] = credentials.accessKeyId.split(':');
  return { account, taskPolicy };
}

const deletions: string[] = [];
const recordDeletion = (name: string) => async (input: object, getClient: () => unknown) => {
  const { account, taskPolicy } = await session(getClient);
  deletions.push(`${account} ${taskPolicy} ${name} ${JSON.stringify(input)}`);
  return {};
};

describe('member-root-credentials-removal', () => {
  beforeEach(() => {
    organizationsMock.reset();
    stsMock.reset();
    iamMock.reset();
    deletions.length = 0;

    organizationsMock.on(ListAccountsCommand).resolves({
      Accounts: [
        { Id: MANAGEMENT, State: 'ACTIVE' },
        { Id: WITH_CREDENTIALS, State: 'ACTIVE' },
        { Id: WITHOUT_CREDENTIALS, State: 'ACTIVE' },
        { Id: SUSPENDED, State: 'SUSPENDED' },
      ],
    });
    stsMock.on(AssumeRootCommand).callsFake((input) => ({
      Credentials: {
        AccessKeyId: `${input.TargetPrincipal}:${input.TaskPolicyArn.arn.split('/').pop()}`,
        SecretAccessKey: 'secret',
        SessionToken: 'token',
        Expiration: new Date(),
      },
    }));

    const forAccount =
      <T>(present: T, absent: T) =>
      async (_input: object, getClient: () => unknown) =>
        (await session(getClient)).account === WITH_CREDENTIALS ? present : absent;
    iamMock.on(GetLoginProfileCommand).callsFake(async (_input, getClient) => {
      if ((await session(getClient)).account === WITH_CREDENTIALS) return { LoginProfile: { UserName: 'root' } };
      throw noSuchEntity();
    });
    iamMock
      .on(ListAccessKeysCommand)
      .callsFake(forAccount({ AccessKeyMetadata: [{ AccessKeyId: 'AKIAROOTKEY' }] }, { AccessKeyMetadata: [] }));
    iamMock.on(ListSigningCertificatesCommand).callsFake(forAccount({ Certificates: [{ CertificateId: 'CERTID' }] }, { Certificates: [] }));
    iamMock
      .on(ListMFADevicesCommand)
      .callsFake(forAccount({ MFADevices: [{ SerialNumber: 'arn:aws:iam::222222222222:mfa/root' }] }, { MFADevices: [] }));
    iamMock.on(DeleteAccessKeyCommand).callsFake(recordDeletion('DeleteAccessKey'));
    iamMock.on(DeleteSigningCertificateCommand).callsFake(recordDeletion('DeleteSigningCertificate'));
    iamMock.on(DeactivateMFADeviceCommand).callsFake(recordDeletion('DeactivateMFADevice'));
    iamMock.on(DeleteLoginProfileCommand).callsFake(recordDeletion('DeleteLoginProfile'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(['Create', 'Update'] as const)('%s deletes root credentials in active member accounts only', async (requestType) => {
    const result = await handler(event(requestType));

    expect(result).toEqual({ PhysicalResourceId: PHYSICAL_RESOURCE_ID });
    expect(deletions).toEqual([
      `${WITH_CREDENTIALS} IAMDeleteRootUserCredentials DeleteAccessKey {"AccessKeyId":"AKIAROOTKEY"}`,
      `${WITH_CREDENTIALS} IAMDeleteRootUserCredentials DeleteSigningCertificate {"CertificateId":"CERTID"}`,
      `${WITH_CREDENTIALS} IAMDeleteRootUserCredentials DeactivateMFADevice {"SerialNumber":"arn:aws:iam::222222222222:mfa/root"}`,
      `${WITH_CREDENTIALS} IAMDeleteRootUserCredentials DeleteLoginProfile {}`,
    ]);

    const assumed = stsMock
      .commandCalls(AssumeRootCommand)
      .map((call) => `${call.args[0].input.TargetPrincipal} ${call.args[0].input.TaskPolicyArn?.arn}`);
    expect(assumed.sort()).toEqual([
      `${WITH_CREDENTIALS} arn:aws:iam::aws:policy/root-task/IAMAuditRootUserCredentials`,
      `${WITH_CREDENTIALS} arn:aws:iam::aws:policy/root-task/IAMDeleteRootUserCredentials`,
      `${WITHOUT_CREDENTIALS} arn:aws:iam::aws:policy/root-task/IAMAuditRootUserCredentials`,
    ]);
  });

  it('logs counts per account without credential identifiers', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await handler(event('Create'));

    const lines = log.mock.calls.map((args) => args.join(' '));
    expect(lines).toContain(`${WITH_CREDENTIALS}: removed password, 1 access key(s), 1 signing certificate(s), 1 MFA device(s)`);
    expect(lines).toContain(`${WITHOUT_CREDENTIALS}: no root credentials`);
    expect(lines.join('\n')).not.toMatch(/AKIAROOTKEY|CERTID|mfa\/root|secret/);
  });

  it('tolerates credentials that disappear between audit and deletion', async () => {
    iamMock.on(DeleteLoginProfileCommand).rejects(noSuchEntity());
    iamMock.on(DeleteAccessKeyCommand).rejects(noSuchEntity());

    await expect(handler(event('Create'))).resolves.toEqual({ PhysicalResourceId: PHYSICAL_RESOURCE_ID });
  });

  it('processes the other accounts and fails with the accounts that could not be handled', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stsMock.on(AssumeRootCommand, { TargetPrincipal: WITHOUT_CREDENTIALS }).rejects(new Error('AccessDenied'));

    const result = handler(event('Create'));
    const assertion = expect(result).rejects.toThrow(`Root credentials removal failed for accounts ${WITHOUT_CREDENTIALS}`);
    await vi.runAllTimersAsync();
    await assertion;

    expect(deletions).toHaveLength(4);
    expect(stsMock.commandCalls(AssumeRootCommand, { TargetPrincipal: WITHOUT_CREDENTIALS })).toHaveLength(6);
  });

  it('Delete leaves member accounts unchanged', async () => {
    const result = await handler(event('Delete'));

    expect(result).toEqual({});
    expect(organizationsMock).not.toHaveReceivedAnyCommand();
    expect(stsMock).not.toHaveReceivedAnyCommand();
    expect(iamMock).not.toHaveReceivedAnyCommand();
  });
});
