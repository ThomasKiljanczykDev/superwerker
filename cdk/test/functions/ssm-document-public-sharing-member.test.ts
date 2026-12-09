import { createRequire } from 'module';

import type { SSMClient as SSMClientType, UpdateServiceSettingCommand as UpdateServiceSettingCommandType } from '@aws-sdk/client-ssm';
import { mockClient } from 'aws-sdk-client-mock';

// The handler is CommonJS and loads the SDK's CommonJS build, which is the one the mock has to patch.
const require = createRequire(import.meta.url);

// require() returns an untyped module, so its shape can only be asserted.
function requireCommonJs<T>(id: string): T {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- no type information to narrow against
  return require(id) as T;
}

const { SSMClient, UpdateServiceSettingCommand } = requireCommonJs<{
  SSMClient: typeof SSMClientType;
  UpdateServiceSettingCommand: typeof UpdateServiceSettingCommandType;
}>('@aws-sdk/client-ssm');
const { handler } = requireCommonJs<{
  handler: (event: object, context: object) => Promise<void>;
}>('../../src/functions/ssm-document-public-sharing-member.cjs');

const SETTING_ID = '/ssm/documents/console/public-sharing-permission';
const RESPONSE_URL = 'https://cloudformation-custom-resource-response.example/response';

const ssmMock = mockClient(SSMClient);
const context = { logStreamName: 'log-stream' };

const event = (requestType: string, physicalResourceId?: string) => ({
  RequestType: requestType,
  ResponseURL: RESPONSE_URL,
  StackId: 'stack-id',
  RequestId: 'request-id',
  LogicalResourceId: 'BlockPublicSharing',
  PhysicalResourceId: physicalResourceId,
});

describe('ssm-document-public-sharing-member', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    ssmMock.reset();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const sentResponse = () => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(RESPONSE_URL);
    expect(init.method).toBe('PUT');
    return JSON.parse(init.body);
  };

  it.each([
    ['Create', undefined],
    ['Update', SETTING_ID],
  ])('%s disables public sharing and reports success', async (requestType, physicalResourceId) => {
    ssmMock.on(UpdateServiceSettingCommand).resolves({});

    await handler(event(requestType, physicalResourceId), context);

    expect(ssmMock).toHaveReceivedCommandWith(UpdateServiceSettingCommand, { SettingId: SETTING_ID, SettingValue: 'Disable' });
    expect(sentResponse()).toEqual({
      Status: 'SUCCESS',
      Reason: 'See CloudWatch log stream log-stream',
      PhysicalResourceId: SETTING_ID,
      StackId: 'stack-id',
      RequestId: 'request-id',
      LogicalResourceId: 'BlockPublicSharing',
    });
  });

  it('reports failure when the setting cannot be updated', async () => {
    ssmMock.on(UpdateServiceSettingCommand).rejects(new Error('AccessDenied'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await handler(event('Create'), context);

    expect(sentResponse()).toMatchObject({ Status: 'FAILED', Reason: 'Error: AccessDenied' });
  });

  it('Delete leaves the setting as is', async () => {
    await handler(event('Delete', SETTING_ID), context);

    expect(ssmMock).not.toHaveReceivedAnyCommand();
    expect(sentResponse()).toMatchObject({ Status: 'SUCCESS', PhysicalResourceId: SETTING_ID });
  });

  it('fails the invocation when CloudFormation rejects the response', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403 });

    await expect(handler(event('Delete', SETTING_ID), context)).rejects.toThrow('CloudFormation response failed with HTTP 403');
  });
});
