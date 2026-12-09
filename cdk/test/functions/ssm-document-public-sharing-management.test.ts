import { SSMClient, UpdateServiceSettingCommand } from '@aws-sdk/client-ssm';
import { CloudFormationCustomResourceCreateEvent, CloudFormationCustomResourceDeleteEvent } from 'aws-lambda';
import { mockClient } from 'aws-sdk-client-mock';

import 'aws-sdk-client-mock-jest/vitest';

import { handler, SETTING_ID } from '../../src/functions/ssm-document-public-sharing-management';

const ssmMock = mockClient(SSMClient);

describe('ssm-document-public-sharing-management', () => {
  beforeEach(() => {
    ssmMock.reset();
  });

  it.each(['Create', 'Update'])('%s disables public sharing in every governed region', async (requestType) => {
    ssmMock.on(UpdateServiceSettingCommand).resolves({});

    const result = await handler({
      RequestType: requestType,
      PhysicalResourceId: SETTING_ID,
      ResourceProperties: { ServiceToken: 'token', Regions: ['eu-central-1', 'us-east-1'] },
    } as unknown as CloudFormationCustomResourceCreateEvent);

    expect(result).toEqual({ PhysicalResourceId: SETTING_ID });
    expect(ssmMock).toHaveReceivedCommandTimes(UpdateServiceSettingCommand, 2);
    expect(ssmMock).toHaveReceivedCommandWith(UpdateServiceSettingCommand, { SettingId: SETTING_ID, SettingValue: 'Disable' });

    const regions = await Promise.all(ssmMock.calls().map((call) => (call.thisValue as SSMClient).config.region()));
    expect(regions.sort()).toEqual(['eu-central-1', 'us-east-1']);
  });

  it('fails when a region cannot be updated', async () => {
    ssmMock.on(UpdateServiceSettingCommand).rejects(new Error('AccessDenied'));

    await expect(
      handler({
        RequestType: 'Create',
        ResourceProperties: { ServiceToken: 'token', Regions: ['eu-central-1'] },
      } as unknown as CloudFormationCustomResourceCreateEvent),
    ).rejects.toThrow('AccessDenied');
  });

  it('Delete leaves the setting as is', async () => {
    const result = await handler({
      RequestType: 'Delete',
      PhysicalResourceId: SETTING_ID,
      ResourceProperties: { ServiceToken: 'token', Regions: ['eu-central-1'] },
    } as unknown as CloudFormationCustomResourceDeleteEvent);

    expect(result).toEqual({});
    expect(ssmMock).not.toHaveReceivedAnyCommand();
  });
});
