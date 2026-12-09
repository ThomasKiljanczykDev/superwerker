import type { CdkCustomResourceEvent } from 'aws-lambda';
import { en } from 'zod/locales';
import * as z from 'zod/mini';

// zod/mini ships without messages; without a locale every issue reads "Invalid input".
z.config(en());

export const nonEmptyString = () => z.string().check(z.minLength(1));

export function parseResourceProperties<T extends z.ZodMiniType>(schema: T, event: CdkCustomResourceEvent): z.output<T> {
  const result = schema.safeParse(event.ResourceProperties);
  if (!result.success) {
    throw new Error(`Invalid ResourceProperties for ${event.LogicalResourceId}: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}
