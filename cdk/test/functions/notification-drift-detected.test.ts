import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { mockClient } from 'aws-sdk-client-mock';

import { handler } from '../../src/functions/notification-drift-detected';
import { context } from './fixtures';

type DriftDetectedEvent = Parameters<typeof handler>[0];

// Sample from https://docs.aws.amazon.com/controltower/latest/userguide/governance-drift.html#eventbridge-creation
function driftDetectedEvent(detail: DriftDetectedEvent['detail']): DriftDetectedEvent {
  return {
    version: '0',
    id: 'cd4d811e-ab12-322b-8255-872ce65b1bc8',
    'detail-type': 'Drift Detected',
    source: 'aws.controltower',
    account: '111122223333',
    time: '2018-03-22T00:38:11Z',
    region: 'us-east-1',
    resources: [],
    detail,
  };
}

const accountMoved = {
  message:
    "AWS Control Tower has detected that your member account 'account-email@example.com (012345678909)' has been moved from organizational unit 'Sandbox (ou-0123-eEXAMPLE)' to 'Security (ou-3210-1EXAMPLE)'.",
  managementAccountId: '012345678912',
  organizationId: 'o-123EXAMPLE',
  driftType: 'ACCOUNT_MOVED_BETWEEN_OUS',
  remediationStep: 'Re-register this organizational unit (OU).',
  accountId: '012345678909',
  sourceId: '012345678909',
  destinationId: 'ou-3210-1EXAMPLE',
};

const snsClientMock = mockClient(SNSClient);

describe('notification-drift-detected', () => {
  beforeEach(() => {
    snsClientMock.reset();
    snsClientMock.on(PublishCommand).resolves({ MessageId: 'message-id' });
    process.env.TOPIC_ARN = 'arn:aws:sns:us-east-1:111122223333:topic';
  });

  afterEach(() => {
    delete process.env.TOPIC_ARN;
    vi.restoreAllMocks();
  });

  it('publishes the drift message, remediation step and identifiers', async () => {
    await handler(driftDetectedEvent(accountMoved), context);

    expect(snsClientMock).toReceiveCommandTimes(PublishCommand, 1);
    expect(snsClientMock).toReceiveCommandWith(PublishCommand, {
      TopicArn: 'arn:aws:sns:us-east-1:111122223333:topic',
      Subject: 'Control Tower drift detected: ACCOUNT_MOVED_BETWEEN_OUS',
      Message: [
        accountMoved.message,
        `Remediation: ${accountMoved.remediationStep}`,
        [
          'driftType: ACCOUNT_MOVED_BETWEEN_OUS',
          'managementAccountId: 012345678912',
          'organizationId: o-123EXAMPLE',
          'accountId: 012345678909',
          'sourceId: 012345678909',
          'destinationId: ou-3210-1EXAMPLE',
        ].join('\n'),
        'https://us-east-1.console.aws.amazon.com/controltower/home?region=us-east-1',
      ].join('\n\n'),
    });
  });

  it('handles events without message and remediation step', async () => {
    await handler(driftDetectedEvent({ driftType: 'TRUSTED_ACCESS_DISABLED' }), context);

    expect(snsClientMock).toReceiveCommandWith(PublishCommand, {
      Subject: 'Control Tower drift detected: TRUSTED_ACCESS_DISABLED',
      Message: [
        'AWS Control Tower detected drift of type TRUSTED_ACCESS_DISABLED.',
        'driftType: TRUSTED_ACCESS_DISABLED',
        'https://us-east-1.console.aws.amazon.com/controltower/home?region=us-east-1',
      ].join('\n\n'),
    });
  });

  it('cuts the subject off at 100 characters', async () => {
    await handler(driftDetectedEvent({ driftType: 'X'.repeat(100) }), context);

    const subject = snsClientMock.commandCalls(PublishCommand)[0]?.args[0].input.Subject;
    expect(subject).toHaveLength(100);
    expect(subject?.endsWith('...')).toBe(true);
  });

  it('does not log the message, which can contain email addresses', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await handler(driftDetectedEvent(accountMoved), context);

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 'cd4d811e-ab12-322b-8255-872ce65b1bc8', driftType: 'ACCOUNT_MOVED_BETWEEN_OUS' }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('@');
  });
});
