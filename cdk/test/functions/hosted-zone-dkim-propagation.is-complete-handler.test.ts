import {
  GetAccountSendingEnabledCommand,
  GetIdentityDkimAttributesCommand,
  GetIdentityNotificationAttributesCommand,
  GetIdentityVerificationAttributesCommand,
  SESClient,
} from '@aws-sdk/client-ses';
import { PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { mockClient } from 'aws-sdk-client-mock';

import { handler } from '../../src/functions/hosted-zone-dkim-propagation.is-complete-handler';
import { context, createEvent, deleteEvent, updateEvent } from './fixtures';

const sesClientMock = mockClient(SESClient);
const ssmClientMock = mockClient(SSMClient);

const properties = {
  Domain: 'aws.testdomain.com',
  PropagationParamName: '/superwerker/propagation_status',
};
const event = createEvent(properties, { logicalResourceId: 'HostedZoneDKIMPropagation' });

describe('hosted-zone-dkim-propagation.is-complete-handler', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sesClientMock.reset();
    ssmClientMock.reset();

    sesClientMock.on(GetAccountSendingEnabledCommand).resolves({ Enabled: true });
    sesClientMock.on(GetIdentityVerificationAttributesCommand).resolves({
      VerificationAttributes: {
        'aws.testdomain.com': {
          VerificationStatus: 'Success',
        },
      },
    });
    sesClientMock.on(GetIdentityDkimAttributesCommand).resolves({
      DkimAttributes: {
        'aws.testdomain.com': {
          DkimVerificationStatus: 'Success',
          DkimEnabled: true,
        },
      },
    });
    sesClientMock.on(GetIdentityNotificationAttributesCommand).resolves({
      NotificationAttributes: {
        'aws.testdomain.com': {
          ForwardingEnabled: true,
          BounceTopic: '',
          ComplaintTopic: '',
          DeliveryTopic: '',
        },
      },
    });
  });

  it('puts SSM parameter on "create" event when propagation is verified', async () => {
    ssmClientMock.on(PutParameterCommand).resolves({});

    await handler(event, context);

    expect(ssmClientMock).toReceiveCommandWith(PutParameterCommand, {
      Name: '/superwerker/propagation_status',
      Value: 'done',
      Overwrite: true,
    });
  });

  it('returns true on "create" event when propagation is verified', async () => {
    ssmClientMock.on(PutParameterCommand).resolves({});

    const res = await handler(event, context);

    expect(res).toMatchObject({ IsComplete: true });
  });

  it('does not update SSM parameter on "create" event when propagation is not verified', async () => {
    sesClientMock.on(GetAccountSendingEnabledCommand).resolves({ Enabled: false });
    ssmClientMock.on(PutParameterCommand).resolves({});

    await handler(event, context);

    expect(ssmClientMock).not.toHaveReceivedCommand(PutParameterCommand);
  });

  it('returns false on "create" event when propagation is not verified', async () => {
    sesClientMock.on(GetAccountSendingEnabledCommand).resolves({ Enabled: false });
    ssmClientMock.on(PutParameterCommand).resolves({});

    const res = await handler(event, context);

    expect(res).toMatchObject({ IsComplete: false });
  });

  it('returns true on "delete" event', async () => {
    const res = await handler(deleteEvent(properties), context);
    expect(res).toMatchObject({ IsComplete: true });
  });

  it('returns true on "update" event', async () => {
    const res = await handler(updateEvent(properties), context);
    expect(res).toMatchObject({ IsComplete: true });
  });

  it.each([
    ['no domain', { PropagationParamName: '/superwerker/propagation_status' }, 'Domain'],
    ['an empty parameter name', { Domain: 'aws.testdomain.com', PropagationParamName: '' }, 'PropagationParamName'],
  ])('rejects a "create" event with %s before calling SES', async (_case, invalidProperties, invalidProperty) => {
    const result = handler(createEvent(invalidProperties, { logicalResourceId: 'HostedZoneDKIMPropagation' }), context);

    await expect(result).rejects.toThrow('Invalid ResourceProperties for HostedZoneDKIMPropagation');
    await expect(result).rejects.toThrow(`at ${invalidProperty}`);
    expect(sesClientMock).not.toHaveReceivedCommand(GetAccountSendingEnabledCommand);
  });

  it('completes a "delete" event without resource properties', async () => {
    const res = await handler(deleteEvent(), context);
    expect(res).toMatchObject({ IsComplete: true });
  });

  it('returns false if VerificationStatus is failed', async () => {
    sesClientMock.on(GetIdentityVerificationAttributesCommand).resolves({
      VerificationAttributes: {
        'aws.testdomain.com': {
          VerificationStatus: 'Failed',
        },
      },
    });
    const res = await handler(event, context);
    expect(res).toMatchObject({ IsComplete: false });
  });

  it('returns false if DKIM Verification is failed', async () => {
    sesClientMock.on(GetIdentityDkimAttributesCommand).resolves({
      DkimAttributes: {
        'aws.testdomain.com': {
          DkimVerificationStatus: 'Failed',
          DkimEnabled: true,
        },
      },
    });
    const res = await handler(event, context);
    expect(res).toMatchObject({ IsComplete: false });
  });

  it('returns false if forwarding enabled is false', async () => {
    sesClientMock.on(GetIdentityNotificationAttributesCommand).resolves({
      NotificationAttributes: {
        'aws.testdomain.com': {
          ForwardingEnabled: false,
          BounceTopic: '',
          ComplaintTopic: '',
          DeliveryTopic: '',
        },
      },
    });
    const res = await handler(event, context);
    expect(res).toMatchObject({ IsComplete: false });
  });
});
