/**
 *  Copyright 2022 Amazon.com, Inc. or its affiliates. All Rights Reserved.
 *
 *  Licensed under the Apache License, Version 2.0 (the "License"). You may not use this file except in compliance
 *  with the License. A copy of the License is located at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 *  or in the 'license' file accompanying this file. This file is distributed on an 'AS IS' BASIS, WITHOUT WARRANTIES
 *  OR CONDITIONS OF ANY KIND, express or implied. See the License for the specific language governing permissions
 *  and limitations under the License.
 */

import { backOff, IBackOffOptions } from 'exponential-backoff';

/**
 * Auxiliary function to retry AWS SDK calls when a throttling error occurs.
 */
export function throttlingBackOff<T>(request: () => Promise<T>, options?: Partial<Omit<IBackOffOptions, 'retry'>>): Promise<T> {
  return backOff(request, {
    startingDelay: 150,
    numOfAttempts: 20,
    jitter: 'full',
    retry: isThrottlingError,
    ...options,
  });
}

const THROTTLING_ERROR_NAMES = new Set([
  'ConcurrentModificationException', // Organizations
  'TooManyRequestsException',
  'Throttling',
  'ThrottlingException',
  'InternalErrorException',
  'InternalException',
]);

// Node socket errors reach the caller with these on `code` once the SDK's own retries run out.
const NETWORK_ERROR_CODES = new Set(['ECONNRESET', 'ENOTFOUND', 'EPIPE', 'ETIMEDOUT']);

export function isThrottlingError(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) {
    return false;
  }
  const name = 'name' in e ? e.name : undefined;
  const code = 'code' in e ? e.code : undefined;
  return (
    (typeof name === 'string' && (THROTTLING_ERROR_NAMES.has(name) || NETWORK_ERROR_CODES.has(name))) ||
    (typeof code === 'string' && NETWORK_ERROR_CODES.has(code))
  );
}
