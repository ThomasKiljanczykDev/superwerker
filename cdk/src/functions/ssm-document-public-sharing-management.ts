import { SSMClient, UpdateServiceSettingCommand } from '@aws-sdk/client-ssm';
import type { CdkCustomResourceEvent, CdkCustomResourceResponse } from 'aws-lambda';

export const SETTING_ID = '/ssm/documents/console/public-sharing-permission';

// Delete keeps the setting, same as the member account stackset.
export async function handler(event: CdkCustomResourceEvent): Promise<CdkCustomResourceResponse> {
  if (event.RequestType === 'Delete') {
    return {};
  }

  const regions: string[] = event.ResourceProperties.Regions;
  await Promise.all(
    regions.map((region) =>
      new SSMClient({ region }).send(new UpdateServiceSettingCommand({ SettingId: SETTING_ID, SettingValue: 'Disable' })),
    ),
  );

  return { PhysicalResourceId: SETTING_ID };
}
