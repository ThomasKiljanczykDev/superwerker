import type { MetadataBearer } from '@smithy/types';
import type { AwsCommand } from 'aws-sdk-client-mock';

// aws-sdk-client-mock-jest/vitest types its matchers with a Record<string, Function> index
// signature, which would make any misspelled matcher on any expect() compile. It is loaded through
// setupFiles instead, and the matchers in use are declared here.
declare module 'vitest' {
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> {
    toHaveReceivedCommand<TInput extends object, TOutput extends MetadataBearer>(
      command: new (input: TInput) => AwsCommand<TInput, TOutput>,
    ): R;
    toHaveReceivedCommandTimes<TInput extends object, TOutput extends MetadataBearer>(
      command: new (input: TInput) => AwsCommand<TInput, TOutput>,
      times: number,
    ): R;
    toHaveReceivedCommandWith<TInput extends object, TOutput extends MetadataBearer>(
      command: new (input: TInput) => AwsCommand<TInput, TOutput>,
      input: Partial<TInput>,
    ): R;
    toHaveReceivedAnyCommand(): R;
    toReceiveCommandTimes<TInput extends object, TOutput extends MetadataBearer>(
      command: new (input: TInput) => AwsCommand<TInput, TOutput>,
      times: number,
    ): R;
    toReceiveCommandWith<TInput extends object, TOutput extends MetadataBearer>(
      command: new (input: TInput) => AwsCommand<TInput, TOutput>,
      input: Partial<TInput>,
    ): R;
  }
}
