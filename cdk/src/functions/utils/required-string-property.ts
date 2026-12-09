import type { CdkCustomResourceEvent } from 'aws-lambda';

// Hand-written rather than zod: zod/mini would multiply the size of a handler that reads one string.
export function requiredStringProperty(event: CdkCustomResourceEvent, key: string): string {
  const value: unknown = event.ResourceProperties[key];
  if (typeof value !== 'string' || value === '') {
    throw new Error(`Invalid ResourceProperties for ${event.LogicalResourceId}: ${key} must be a non-empty string`);
  }
  return value;
}
