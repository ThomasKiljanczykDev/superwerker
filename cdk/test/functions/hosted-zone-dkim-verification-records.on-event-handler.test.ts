import { DeleteIdentityCommand, SESClient, VerifyDomainDkimCommand, VerifyDomainIdentityCommand } from '@aws-sdk/client-ses';
import { mockClient } from 'aws-sdk-client-mock';

import { handler } from '../../src/functions/hosted-zone-dkim-verification-records.on-event-handler';
import { context, createEvent, deleteEvent, updateEvent } from './fixtures';

const sesClientMock = mockClient(SESClient);

describe('hosted-zone-dkim-verification-records.on-event-handler', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sesClientMock.reset();
    sesClientMock.on(VerifyDomainIdentityCommand, { Domain: 'aws.testdomain.com' }).resolves({ VerificationToken: 'myVerificationToken' });
    sesClientMock.on(VerifyDomainDkimCommand, { Domain: 'aws.testdomain.com' }).resolves({ DkimTokens: ['token1', 'token2', 'token3'] });
  });

  it('returns the information for SES verification when receiving "create" event', async () => {
    const result = await handler(createEvent({ Domain: 'aws.testdomain.com' }, { requestId: 'myRequestId123123' }), context);

    expect(sesClientMock).toReceiveCommandWith(VerifyDomainDkimCommand, {
      Domain: 'aws.testdomain.com',
    });

    expect(sesClientMock).toReceiveCommandWith(VerifyDomainIdentityCommand, {
      Domain: 'aws.testdomain.com',
    });

    expect(result).toMatchObject({
      PhysicalResourceId: 'myRequestId123123',
      Data: {
        VerificationToken: 'myVerificationToken',
        DkimTokens: ['token1', 'token2', 'token3'],
      },
    });
  });

  it('keeps the PhysicalResourceId when receiving "update" event', async () => {
    const result = await handler(updateEvent({ Domain: 'aws.testdomain.com' }, { physicalResourceId: 'myPhysicalResourceId' }), context);

    expect(result).toMatchObject({
      PhysicalResourceId: 'myPhysicalResourceId',
      Data: { VerificationToken: 'myVerificationToken' },
    });
  });

  it.each([
    ['no domain', {}],
    ['an empty domain', { Domain: '' }],
    ['a non-string domain', { Domain: ['aws.testdomain.com'] }],
  ])('rejects a "create" event with %s before calling SES', async (_case, properties) => {
    await expect(handler(createEvent(properties, { logicalResourceId: 'DKIMRecords' }), context)).rejects.toThrow(
      'Invalid ResourceProperties for DKIMRecords: Domain must be a non-empty string',
    );
    expect(sesClientMock).not.toHaveReceivedCommand(VerifyDomainIdentityCommand);
  });

  it('does not delete SES identity when receiving "delete" event', async () => {
    sesClientMock.on(DeleteIdentityCommand, { Identity: 'aws.testdomain.com' }).resolves({});

    const result = await handler(deleteEvent({ Domain: 'aws.testdomain.com' }, { physicalResourceId: 'myPhysicalResourceId' }), context);

    expect(sesClientMock).not.toHaveReceivedCommand(DeleteIdentityCommand);

    expect(result).toMatchObject({
      PhysicalResourceId: 'myPhysicalResourceId',
    });
  });
});
