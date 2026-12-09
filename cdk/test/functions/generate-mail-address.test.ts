import { generateEmail, handler } from '../../src/functions/generate-mail-address';
import { context, createEvent, deleteEvent, updateEvent } from './fixtures';

describe('generate-mail-address', () => {
  it('generates new email', async () => {
    const result = await handler(createEvent({ Domain: 'aws.superluminar.io', Name: 'sbstjn-example' }), context);

    expect(result).toMatchObject({
      PhysicalResourceId: 'sbstjn-example@aws.superluminar.io',
      Data: { Email: expect.stringMatching(/root\+[0-9a-f\-]*@aws.superluminar.io/) },
    });
  });

  it('generates a new email on Update', async () => {
    const result = await handler(updateEvent({ Domain: 'aws.superluminar.io', Name: 'sbstjn-example' }), context);

    expect(result).toMatchObject({ Data: { Email: expect.stringMatching(/root\+[0-9a-f\-]*@aws.superluminar.io/) } });
  });

  it('does not log the generated email', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await handler(createEvent({ Domain: 'aws.superluminar.io', Name: 'sbstjn-example' }), context);

    expect(JSON.stringify(log.mock.calls)).not.toContain(result.Data?.Email);
    log.mockRestore();
  });

  it('cannot generate email address for long domain names', async () => {
    expect(() => generateEmail('aws.this-company-name-is-way-too-long-for-aws-control-tower.io')).toThrow(
      new Error('Unable to generate email address with more than 64 characters (Control Tower requirement)'),
    );
  });

  it.each([
    ['an empty domain', { Domain: '', Name: 'sbstjn-example' }, 'Domain'],
    ['no domain', { Name: 'sbstjn-example' }, 'Domain'],
    ['an empty name', { Domain: 'aws.superluminar.io', Name: '' }, 'Name'],
    ['a non-string name', { Domain: 'aws.superluminar.io', Name: 42 }, 'Name'],
  ])('cannot generate email address with %s', async (_case, properties, invalidProperty) => {
    const result = handler(createEvent(properties, { logicalResourceId: 'GeneratedEmail' }), context);

    await expect(result).rejects.toThrow('Invalid ResourceProperties for GeneratedEmail');
    await expect(result).rejects.toThrow(`at ${invalidProperty}`);
  });

  it('Custom Resource Delete', async () => {
    const result = await handler(deleteEvent({ Domain: 'aws.superluminar.io', Name: '' }), context);

    expect(result).toMatchObject({});
  });
});
