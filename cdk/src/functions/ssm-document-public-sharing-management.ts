import { SSMClient, UpdateServiceSettingCommand } from '@aws-sdk/client-ssm';
import type { CdkCustomResourceEvent, CdkCustomResourceResponse } from 'aws-lambda';
import * as z from 'zod/mini';

import { parseResourceProperties } from './utils/resource-properties';

export const SETTING_ID = '/ssm/documents/console/public-sharing-permission';

const Properties = z.object({ Regions: z.array(z.string()) });

// Delete keeps the setting, same as the member account stackset.
export async function handler(event: CdkCustomResourceEvent): Promise<CdkCustomResourceResponse> {
  if (event.RequestType === 'Delete') {
    return {};
  }

  const { Regions: regions } = parseResourceProperties(Properties, event);
  await Promise.all(
    regions.map((region) =>
      new SSMClient({ region }).send(new UpdateServiceSettingCommand({ SettingId: SETTING_ID, SettingValue: 'Disable' })),
    ),
  );

  return { PhysicalResourceId: SETTING_ID };
}
