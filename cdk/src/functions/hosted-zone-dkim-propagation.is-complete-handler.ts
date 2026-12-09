import {
  GetAccountSendingEnabledCommand,
  GetIdentityDkimAttributesCommand,
  GetIdentityNotificationAttributesCommand,
  GetIdentityVerificationAttributesCommand,
  SESClient,
} from '@aws-sdk/client-ses';
import { PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import type { CdkCustomResourceEvent, Context } from 'aws-lambda';
import * as z from 'zod/mini';

import { nonEmptyString, parseResourceProperties } from './utils/resource-properties';

export const PROP_DOMAIN = 'Domain';
export const PROP_PARAM_NAME = 'PropagationParamName';

const Properties = z.object({ [PROP_DOMAIN]: nonEmptyString(), [PROP_PARAM_NAME]: nonEmptyString() });

const SES = new SESClient({ region: 'eu-west-1' });
const SSM = new SSMClient();

export interface IsCompleteHandlerResponse {
  IsComplete: boolean;
}

export async function handler(event: CdkCustomResourceEvent, _context: Context): Promise<IsCompleteHandlerResponse> {
  switch (event.RequestType) {
    case 'Create':
      const { [PROP_DOMAIN]: domain, [PROP_PARAM_NAME]: propagationParamName } = parseResourceProperties(Properties, event);
      const isReady = await internalHandler(domain);
      if (isReady) {
        await SSM.send(new PutParameterCommand({ Name: propagationParamName, Value: 'done', Overwrite: true }));
      }
      return { IsComplete: isReady };
    case 'Update':
    case 'Delete':
      return {
        IsComplete: true,
      };
  }
}

function log(msg: unknown) {
  console.log(JSON.stringify(msg));
}

async function internalHandler(domain: string): Promise<boolean> {
  log({
    domain: domain,
    level: 'debug',
  });

  const sendingResponse = await SES.send(new GetAccountSendingEnabledCommand({}));
  if (!sendingResponse.Enabled) {
    return false;
  }
  log('sending enabled');

  const identityVerificationResponse = await SES.send(new GetIdentityVerificationAttributesCommand({ Identities: [domain] }));
  if (
    !identityVerificationResponse.VerificationAttributes ||
    identityVerificationResponse.VerificationAttributes[domain].VerificationStatus !== 'Success'
  ) {
    return false;
  }
  log('identity verification successful');

  const identityDkimRes = await SES.send(new GetIdentityDkimAttributesCommand({ Identities: [domain] }));
  if (!identityDkimRes.DkimAttributes || identityDkimRes.DkimAttributes[domain].DkimVerificationStatus !== 'Success') {
    return false;
  }
  log('DKIM verification successful');

  const identityNotificationRes = await SES.send(new GetIdentityNotificationAttributesCommand({ Identities: [domain] }));
  if (!identityNotificationRes.NotificationAttributes || !identityNotificationRes.NotificationAttributes[domain].ForwardingEnabled) {
    return false;
  }
  log('forwarding enabled');

  return true;
}
