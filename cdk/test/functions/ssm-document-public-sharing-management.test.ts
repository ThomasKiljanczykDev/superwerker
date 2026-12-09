import { SSMClient, UpdateServiceSettingCommand } from '@aws-sdk/client-ssm';
import { mockClient } from 'aws-sdk-client-mock';

import { handler, SETTING_ID } from '../../src/functions/ssm-document-public-sharing-management';
import { createEvent, deleteEvent, updateEvent } from './fixtures';

const ssmMock = mockClient(SSMClient);

describe('ssm-document-public-sharing-management', () => {
  beforeEach(() => {
    ssmMock.reset();
  });

  it.each([
    ['Create', createEvent],
    ['Update', updateEvent],
  ])('%s disables public sharing in every governed region', async (_requestType, event) => {
    ssmMock.on(UpdateServiceSettingCommand).resolves({});

    const result = await handler(event({ Regions: ['eu-central-1', 'us-east-1'] }, { physicalResourceId: SETTING_ID }));

    expect(result).toEqual({ PhysicalResourceId: SETTING_ID });
    expect(ssmMock).toHaveReceivedCommandTimes(UpdateServiceSettingCommand, 2);
    expect(ssmMock).toHaveReceivedCommandWith(UpdateServiceSettingCommand, { SettingId: SETTING_ID, SettingValue: 'Disable' });

    const regions = await Promise.all(
      ssmMock.calls().map((call) => {
        const client = call.thisValue;
        if (!(client instanceof SSMClient)) {
          throw new Error('UpdateServiceSetting was not sent by an SSMClient');
        }
        return client.config.region();
      }),
    );
    expect(regions.sort()).toEqual(['eu-central-1', 'us-east-1']);
  });

  it('fails when a region cannot be updated', async () => {
    ssmMock.on(UpdateServiceSettingCommand).rejects(new Error('AccessDenied'));

    await expect(handler(createEvent({ Regions: ['eu-central-1'] }))).rejects.toThrow('AccessDenied');
  });

  it.each([
    ['no regions', {}],
    ['a single region string', { Regions: 'eu-central-1' }],
    ['a non-string region', { Regions: ['eu-central-1', 42] }],
  ])('rejects %s before calling SSM', async (_case, properties) => {
    await expect(handler(createEvent(properties, { logicalResourceId: 'ManagementAccount' }))).rejects.toThrow(
      'Invalid ResourceProperties for ManagementAccount',
    );
    expect(ssmMock).not.toHaveReceivedAnyCommand();
  });

  it('Delete leaves the setting as is', async () => {
    const result = await handler(deleteEvent({ Regions: ['eu-central-1'] }, { physicalResourceId: SETTING_ID }));

    expect(result).toEqual({});
    expect(ssmMock).not.toHaveReceivedAnyCommand();
  });
});
