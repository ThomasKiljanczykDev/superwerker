import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { mockClient } from 'aws-sdk-client-mock';

import { handler } from '../../src/functions/superwerker-bootstrap-function';
import { context, createEvent, deleteEvent, updateEvent } from './fixtures';

const eventBridgeClientMock = mockClient(EventBridgeClient);

describe('superwerker bootstrap function', () => {
  beforeEach(() => {
    eventBridgeClientMock.reset();
    process.env.SIGNAL_URL = 'test-url';
  });

  afterEach(() => {
    delete process.env.SIGNAL_URL;
  });

  it('puts parameters for each account and sends events', async () => {
    eventBridgeClientMock.on(PutEventsCommand).resolves({});

    await handler(createEvent(), context);

    expect(eventBridgeClientMock).toHaveReceivedCommandWith(PutEventsCommand, {
      Entries: [
        {
          DetailType: 'superwerker-event',
          Detail: JSON.stringify({
            eventName: 'LandingZoneSetupOrUpdateFinished',
          }),
          Source: 'superwerker',
        },
      ],
    });
  });

  it('Custom Resource Update', async () => {
    const result = await handler(updateEvent(), context);

    expect(eventBridgeClientMock).not.toHaveReceivedCommand(PutEventsCommand);

    expect(result).toMatchObject({});
  });

  it('Custom Resource Delete', async () => {
    const result = await handler(deleteEvent(), context);

    expect(eventBridgeClientMock).not.toHaveReceivedCommand(PutEventsCommand);

    expect(result).toMatchObject({});
  });
});
