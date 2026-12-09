export type ErrorClass = 'transient' | 'deterministic' | 'unknown';

export interface Classification {
  errorClass: ErrorClass;
  retryable: boolean;
  reason: string;
}

// Checked before the transient patterns: a deterministic failure must never be retried, even when its
// text also mentions e.g. a timeout.
const DETERMINISTIC: [RegExp, string][] = [
  [/Cannot read asset manifest|schema version mismatch|Invalid asset manifest/i, 'asset manifest / schema'],
  [/AccessDenied|not authorized to perform|UnauthorizedOperation|Forbidden/i, 'access denied'],
  [/NoSuchBucket|NoSuchKey|ResourceNotFound/i, 'missing resource'],
  [
    /InvalidAccessKeyId|SignatureDoesNotMatch|ExpiredToken|InvalidClientTokenId|Could not load credentials|CredentialsProviderError/i,
    'invalid credentials',
  ],
  [/ValidationError|ValidationException|InvalidParameter|InvalidBucketName|MalformedXML|InvalidArgument/i, 'validation'],
  [/ENOENT|command not found/i, 'missing file or command'],
];

const TRANSIENT: [RegExp, string][] = [
  [/Throttl|TooManyRequests|RequestLimitExceeded|SlowDown|RequestThrottled|Rate exceeded/i, 'throttling'],
  [/ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN|socket hang up|NetworkingError|TimeoutError|timed? ?out/i, 'network or timeout'],
  [/InternalError|ServiceUnavailable|RequestTimeout|BadGateway|GatewayTimeout|(?:status|HTTP|code)\D{0,3}5\d\d\b/i, 'server error'],
];

// execFileSync errors carry the child's output on `stderr`/`stdout`, as a Buffer or a string.
export const processOutput = (error: unknown, stream: 'stderr' | 'stdout'): string | undefined => {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const value: unknown = Reflect.get(error, stream);
  return typeof value === 'string' || Buffer.isBuffer(value) ? value.toString() : undefined;
};

const textOf = (error: unknown): string => {
  if (error instanceof Error) {
    return [error.name, error.message, processOutput(error, 'stderr'), processOutput(error, 'stdout')].filter(Boolean).join('\n');
  }
  return String(error);
};

export const classifyError = (error: unknown): Classification => {
  const text = textOf(error);
  for (const [pattern, reason] of DETERMINISTIC) {
    if (pattern.test(text)) return { errorClass: 'deterministic', retryable: false, reason };
  }
  for (const [pattern, reason] of TRANSIENT) {
    if (pattern.test(text)) return { errorClass: 'transient', retryable: true, reason };
  }
  return { errorClass: 'unknown', retryable: false, reason: 'unrecognised error' };
};
