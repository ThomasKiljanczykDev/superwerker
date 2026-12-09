import { classifyError } from './retry-classifier';

describe('classifyError', () => {
  it.each([
    ['Cloud assembly schema version mismatch: Maximum schema version supported is 48.x.x, but found 54.0.0', 'deterministic'],
    ["Cannot read asset manifest 'cdk.out/SuperwerkerStack.assets.json'", 'deterministic'],
    ['AccessDenied: User is not authorized to perform: s3:PutObject', 'deterministic'],
    ['NoSuchBucket: The specified bucket does not exist', 'deterministic'],
    ['InvalidAccessKeyId: The AWS Access Key Id you provided does not exist', 'deterministic'],
    ['ExpiredToken: The security token included in the request is expired', 'deterministic'],
    ['ValidationError: 1 validation error detected', 'deterministic'],
  ])('fails fast on %s', (message, errorClass) => {
    expect(classifyError(new Error(message))).toMatchObject({ errorClass, retryable: false });
  });

  it.each([
    'ThrottlingException: Rate exceeded',
    'SlowDown: Please reduce your request rate',
    'read ECONNRESET',
    'connect ETIMEDOUT 52.1.1.1:443',
    'socket hang up',
    'TimeoutError: Connection timed out',
    'ServiceUnavailable: Service Unavailable',
    'InternalError: We encountered an internal error',
    'UnknownError: HTTP 503',
  ])('retries %s', (message) => {
    expect(classifyError(new Error(message))).toMatchObject({ errorClass: 'transient', retryable: true });
  });

  it('prefers deterministic over transient when both match', () => {
    expect(classifyError(new Error('AccessDenied after request timed out'))).toMatchObject({ retryable: false });
  });

  it('reads stderr of a failed child process', () => {
    const error = Object.assign(new Error('Command failed: pnpm exec cdk-assets'), {
      stderr: Buffer.from('ThrottlingException: Rate exceeded'),
    });
    expect(classifyError(error)).toMatchObject({ errorClass: 'transient', retryable: true });
  });

  it('does not retry unrecognised errors', () => {
    expect(classifyError(new Error('boom'))).toEqual({
      errorClass: 'unknown',
      retryable: false,
      reason: 'unrecognised error',
    });
    expect(classifyError('plain string')).toMatchObject({ retryable: false });
  });
});
