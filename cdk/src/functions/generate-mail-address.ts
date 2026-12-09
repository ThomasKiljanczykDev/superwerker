import { randomUUID } from 'crypto';

import type { CdkCustomResourceEvent, CdkCustomResourceResponse, Context } from 'aws-lambda';
import * as z from 'zod/mini';

import { nonEmptyString, parseResourceProperties } from './utils/resource-properties';

export const PROP_DOMAIN = 'Domain';
export const PROP_NAME = 'Name';
export const ATTR_EMAIL = 'Email';

const Properties = z.object({ [PROP_DOMAIN]: nonEmptyString(), [PROP_NAME]: nonEmptyString() });

export interface HandlerResponse {
  email: string;
}

export function generateEmail(domain: string): string {
  const maxCharacters = 64;
  const availableCharacters = maxCharacters - (domain.length + 1 + 5); // root+{uuid}@domain.tld
  const id = randomUUID().substring(0, availableCharacters);

  const email = `root+${id}@${domain}`;

  if (email.length > 64) {
    throw new Error('Unable to generate email address with more than 64 characters (Control Tower requirement)');
  }

  return email;
}

export async function handler(event: CdkCustomResourceEvent, _context: Context): Promise<CdkCustomResourceResponse> {
  console.log({ RequestType: event.RequestType, LogicalResourceId: event.LogicalResourceId, RequestId: event.RequestId });

  switch (event.RequestType) {
    case 'Create':
    case 'Update':
      const { [PROP_DOMAIN]: domain, [PROP_NAME]: accountName } = parseResourceProperties(Properties, event);
      const email = generateEmail(domain);
      return {
        PhysicalResourceId: `${accountName}@${domain}`,
        Data: {
          [ATTR_EMAIL]: email,
        },
      };
    case 'Delete':
      return {};
  }
}
