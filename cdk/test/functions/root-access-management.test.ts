import {
  EnableOrganizationsRootCredentialsManagementCommand,
  EnableOrganizationsRootSessionsCommand,
  IAMClient,
  ListOrganizationsFeaturesCommand,
  ServiceAccessNotEnabledException,
} from '@aws-sdk/client-iam';
import { EnableAWSServiceAccessCommand, OrganizationsClient } from '@aws-sdk/client-organizations';
import { mockClient } from 'aws-sdk-client-mock';

import { handler, PHYSICAL_RESOURCE_ID } from '../../src/functions/root-access-management';
import { createEvent, deleteEvent, updateEvent } from './fixtures';

const organizationsMock = mockClient(OrganizationsClient);
const iamMock = mockClient(IAMClient);

const PROPERTIES = {};
const events = { Create: createEvent, Update: updateEvent, Delete: deleteEvent };
const event = (requestType: keyof typeof events) => events[requestType](PROPERTIES, { physicalResourceId: PHYSICAL_RESOURCE_ID });

describe('root-access-management', () => {
  beforeEach(() => {
    organizationsMock.reset();
    iamMock.reset();
    organizationsMock.on(EnableAWSServiceAccessCommand).resolves({});
    iamMock.on(EnableOrganizationsRootCredentialsManagementCommand).resolves({});
    iamMock.on(EnableOrganizationsRootSessionsCommand).resolves({});
  });

  it.each(['Create', 'Update'] as const)(
    '%s enables IAM trusted access, root credentials management and root sessions',
    async (requestType) => {
      iamMock.on(ListOrganizationsFeaturesCommand).resolves({ EnabledFeatures: [] });

      const result = await handler(event(requestType));

      expect(result).toEqual({ PhysicalResourceId: PHYSICAL_RESOURCE_ID });
      expect(organizationsMock).toHaveReceivedCommandWith(EnableAWSServiceAccessCommand, { ServicePrincipal: 'iam.amazonaws.com' });
      expect(iamMock).toHaveReceivedCommandTimes(EnableOrganizationsRootCredentialsManagementCommand, 1);
      expect(iamMock).toHaveReceivedCommandTimes(EnableOrganizationsRootSessionsCommand, 1);
    },
  );

  it('skips features that are already enabled', async () => {
    iamMock.on(ListOrganizationsFeaturesCommand).resolves({ EnabledFeatures: ['RootCredentialsManagement', 'RootSessions'] });

    await handler(event('Update'));

    expect(iamMock).not.toHaveReceivedCommand(EnableOrganizationsRootCredentialsManagementCommand);
    expect(iamMock).not.toHaveReceivedCommand(EnableOrganizationsRootSessionsCommand);
  });

  it('retries while trusted access propagates', async () => {
    const notYet = new ServiceAccessNotEnabledException({ message: 'not enabled', $metadata: {} });
    iamMock
      .on(ListOrganizationsFeaturesCommand)
      .rejectsOnce(notYet)
      .resolves({ EnabledFeatures: ['RootSessions'] });

    await handler(event('Create'));

    expect(iamMock).toHaveReceivedCommandTimes(ListOrganizationsFeaturesCommand, 2);
    expect(iamMock).toHaveReceivedCommandTimes(EnableOrganizationsRootCredentialsManagementCommand, 1);
    expect(iamMock).not.toHaveReceivedCommand(EnableOrganizationsRootSessionsCommand);
  });

  it('fails on other errors', async () => {
    iamMock.on(ListOrganizationsFeaturesCommand).rejects(new Error('AccessDenied'));

    await expect(handler(event('Create'))).rejects.toThrow('AccessDenied');
  });

  it('Delete leaves the features enabled', async () => {
    const result = await handler(event('Delete'));

    expect(result).toEqual({});
    expect(organizationsMock).not.toHaveReceivedAnyCommand();
    expect(iamMock).not.toHaveReceivedAnyCommand();
  });
});
