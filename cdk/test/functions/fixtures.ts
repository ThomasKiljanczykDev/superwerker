import type {
  CloudFormationCustomResourceCreateEvent,
  CloudFormationCustomResourceDeleteEvent,
  CloudFormationCustomResourceUpdateEvent,
  Context,
} from 'aws-lambda';

export const SERVICE_TOKEN = 'arn:aws:lambda:us-east-1:123456789012:function:custom-resource-handler';

type Properties = Record<string, unknown>;

interface EventOptions {
  logicalResourceId?: string;
  requestId?: string;
  physicalResourceId?: string;
  oldProperties?: Properties;
}

function common(properties: Properties, options: EventOptions) {
  return {
    ServiceToken: SERVICE_TOKEN,
    ResponseURL: 'https://cloudformation-custom-resource-response.example.com/response',
    StackId: 'arn:aws:cloudformation:us-east-1:123456789012:stack/test-stack/00000000-0000-0000-0000-000000000000',
    RequestId: options.requestId ?? 'request-id',
    LogicalResourceId: options.logicalResourceId ?? 'TestResource',
    ResourceType: 'Custom::Test',
    ResourceProperties: { ServiceToken: SERVICE_TOKEN, ...properties },
  };
}

export function createEvent(properties: Properties = {}, options: EventOptions = {}): CloudFormationCustomResourceCreateEvent {
  return { ...common(properties, options), RequestType: 'Create' };
}

export function updateEvent(properties: Properties = {}, options: EventOptions = {}): CloudFormationCustomResourceUpdateEvent {
  return {
    ...common(properties, options),
    RequestType: 'Update',
    PhysicalResourceId: options.physicalResourceId ?? 'physical-resource-id',
    OldResourceProperties: { ServiceToken: SERVICE_TOKEN, ...options.oldProperties },
  };
}

export function deleteEvent(properties: Properties = {}, options: EventOptions = {}): CloudFormationCustomResourceDeleteEvent {
  return {
    ...common(properties, options),
    RequestType: 'Delete',
    PhysicalResourceId: options.physicalResourceId ?? 'physical-resource-id',
  };
}

export const context: Context = {
  callbackWaitsForEmptyEventLoop: true,
  functionName: 'test-function',
  functionVersion: '$LATEST',
  invokedFunctionArn: 'arn:aws:lambda:us-east-1:123456789012:function:test-function',
  memoryLimitInMB: '128',
  awsRequestId: 'aws-request-id',
  logGroupName: '/aws/lambda/test-function',
  logStreamName: 'test-log-stream',
  getRemainingTimeInMillis: () => 60_000,
  done: () => undefined,
  fail: () => undefined,
  succeed: () => undefined,
};
