import { handler } from '../../src/functions/hosted-zone-dkim-propagation.on-event-handler';
import { context, createEvent, deleteEvent, updateEvent } from './fixtures';

const properties = { Domain: 'aws.testdomain.com', PropagationParamName: '/superwerker/propagation_status' };

describe('hosted-zone-dkim-propagation.on-event-handler', () => {
  it('returns the correct PhysicalResourceId when receiving "create" event', async () => {
    const result = await handler(createEvent(properties, { requestId: 'myRequestId123123' }), context);

    expect(result).toMatchObject({
      PhysicalResourceId: 'myRequestId123123',
    });
  });

  it('returns the correct PhysicalResourceId when receiving "delete" event', async () => {
    const result = await handler(deleteEvent(properties, { physicalResourceId: 'myPhysicalResourceId' }), context);

    expect(result).toMatchObject({
      PhysicalResourceId: 'myPhysicalResourceId',
    });
  });

  it('returns the correct PhysicalResourceId when receiving "update" event', async () => {
    const result = await handler(updateEvent(properties, { physicalResourceId: 'myPhysicalResourceId' }), context);

    expect(result).toMatchObject({
      PhysicalResourceId: 'myPhysicalResourceId',
    });
  });
});
