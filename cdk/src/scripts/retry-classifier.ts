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

const textOf = (error: unknown): string => {
  if (error instanceof Error) {
    const { stderr, stdout } = error as Error & { stderr?: Buffer | string; stdout?: Buffer | string };
    return [error.name, error.message, stderr?.toString(), stdout?.toString()].filter(Boolean).join('\n');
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
