import { ConcurrentModificationException, TooManyRequestsException } from '@aws-sdk/client-organizations';

import { isThrottlingError, throttlingBackOff } from '../../src/functions/utils/throttle';

describe('isThrottlingError', () => {
  it.each([
    ['Organizations ConcurrentModificationException', new ConcurrentModificationException({ message: 'busy', $metadata: {} })],
    ['Organizations TooManyRequestsException', new TooManyRequestsException({ message: 'slow down', $metadata: {} })],
    ['ThrottlingException', Object.assign(new Error('x'), { name: 'ThrottlingException' })],
    ['Throttling', Object.assign(new Error('x'), { name: 'Throttling' })],
    ['InternalErrorException', Object.assign(new Error('x'), { name: 'InternalErrorException' })],
    ['InternalException', Object.assign(new Error('x'), { name: 'InternalException' })],
    ['ECONNRESET socket error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
    ['ETIMEDOUT socket error', Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })],
  ])('retries %s', (_case, error) => {
    expect(isThrottlingError(error)).toBe(true);
  });

  it.each([
    ['a plain Error', new Error('boom')],
    ['SecurityHub LimitExceededException', Object.assign(new Error('x'), { name: 'LimitExceededException' })],
    ['RAM OperationNotPermittedException', Object.assign(new Error('x'), { name: 'OperationNotPermittedException' })],
    ['STS CredentialsProviderError', Object.assign(new Error('x'), { name: 'CredentialsProviderError' })],
    ['an SDK v2 style code without a matching name', Object.assign(new Error('x'), { code: 'ThrottlingException' })],
    ['an SDK v2 style retryable flag', Object.assign(new Error('x'), { retryable: true })],
    ['a non-string name', { name: 42 }],
    ['undefined', undefined],
    ['null', null],
    ['a string', 'ThrottlingException'],
  ])('does not retry %s', (_case, error) => {
    expect(isThrottlingError(error)).toBe(false);
  });
});

describe('throttlingBackOff', () => {
  it('retries throttling errors until the request succeeds', async () => {
    const request = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new ConcurrentModificationException({ message: 'busy', $metadata: {} }))
      .mockResolvedValueOnce('done');

    await expect(throttlingBackOff(request, { startingDelay: 1 })).resolves.toBe('done');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('rethrows other errors without retrying', async () => {
    const request = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('PolicyNotAttachedException'));

    await expect(throttlingBackOff(request, { startingDelay: 1 })).rejects.toThrow('PolicyNotAttachedException');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
