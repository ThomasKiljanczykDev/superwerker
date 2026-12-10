import {
  CreateOrganizationalUnitCommand,
  DescribeOrganizationalUnitCommand,
  ListOrganizationalUnitsForParentCommand,
  ListParentsCommand,
  ListRootsCommand,
  MoveAccountCommand,
  OrganizationsClient,
} from '@aws-sdk/client-organizations';
import { mockClient } from 'aws-sdk-client-mock';

import { handler } from '../../src/functions/security-ou-placement';
import { context, createEvent, deleteEvent, updateEvent } from './fixtures';

const organizationsClientMock = mockClient(OrganizationsClient);

const ROOT_ID = 'r-abcd';
const SECURITY_OU_ID = 'ou-abcd-security';
const SECURITY_OU_ARN = `arn:aws:organizations::123456789012:ou/o-abcd/${SECURITY_OU_ID}`;
const LOG_ARCHIVE = '111111111111';
const AUDIT = '222222222222';
const properties = { SecurityOuName: 'Security', AccountIds: [LOG_ARCHIVE, AUDIT] };

function parentsOf(parents: Record<string, string>) {
  for (const [accountId, parentId] of Object.entries(parents)) {
    organizationsClientMock.on(ListParentsCommand, { ChildId: accountId }).resolves({ Parents: [{ Id: parentId }] });
  }
}

describe('security OU placement', () => {
  beforeEach(() => {
    organizationsClientMock.reset();
    organizationsClientMock.on(ListRootsCommand).resolves({ Roots: [{ Id: ROOT_ID }] });
    organizationsClientMock.on(MoveAccountCommand).resolves({});
    organizationsClientMock
      .on(DescribeOrganizationalUnitCommand, { OrganizationalUnitId: SECURITY_OU_ID })
      .resolves({ OrganizationalUnit: { Id: SECURITY_OU_ID, Arn: SECURITY_OU_ARN } });
  });

  it('leaves accounts that are already in an OU untouched', async () => {
    parentsOf({ [LOG_ARCHIVE]: SECURITY_OU_ID, [AUDIT]: SECURITY_OU_ID });

    const response = await handler(createEvent(properties), context);

    expect(response).toEqual({ PhysicalResourceId: 'security-ou-placement', Data: { SecurityOuArn: SECURITY_OU_ARN } });
    expect(organizationsClientMock).not.toHaveReceivedCommand(ListOrganizationalUnitsForParentCommand);
    expect(organizationsClientMock).not.toHaveReceivedCommand(CreateOrganizationalUnitCommand);
    expect(organizationsClientMock).not.toHaveReceivedCommand(MoveAccountCommand);
  });

  it('creates the OU and moves accounts out of the root', async () => {
    organizationsClientMock
      .on(ListParentsCommand, { ChildId: LOG_ARCHIVE })
      .resolvesOnce({ Parents: [{ Id: ROOT_ID }] })
      .resolves({ Parents: [{ Id: SECURITY_OU_ID }] });
    parentsOf({ [AUDIT]: ROOT_ID });
    organizationsClientMock
      .on(ListOrganizationalUnitsForParentCommand)
      .resolves({ OrganizationalUnits: [{ Id: 'ou-other', Name: 'Other' }] });
    organizationsClientMock.on(CreateOrganizationalUnitCommand).resolves({ OrganizationalUnit: { Id: SECURITY_OU_ID } });

    const response = await handler(createEvent(properties), context);

    expect(response).toEqual({ PhysicalResourceId: 'security-ou-placement', Data: { SecurityOuArn: SECURITY_OU_ARN } });
    expect(organizationsClientMock).toHaveReceivedCommandWith(CreateOrganizationalUnitCommand, { ParentId: ROOT_ID, Name: 'Security' });
    for (const accountId of [LOG_ARCHIVE, AUDIT]) {
      expect(organizationsClientMock).toHaveReceivedCommandWith(MoveAccountCommand, {
        AccountId: accountId,
        SourceParentId: ROOT_ID,
        DestinationParentId: SECURITY_OU_ID,
      });
    }
  });

  it('reuses an existing OU of the same name and moves only accounts in the root', async () => {
    parentsOf({ [LOG_ARCHIVE]: SECURITY_OU_ID, [AUDIT]: ROOT_ID });
    organizationsClientMock
      .on(ListOrganizationalUnitsForParentCommand)
      .resolves({ OrganizationalUnits: [{ Id: SECURITY_OU_ID, Name: 'Security' }] });

    await handler(updateEvent(properties), context);

    expect(organizationsClientMock).not.toHaveReceivedCommand(CreateOrganizationalUnitCommand);
    expect(organizationsClientMock).toHaveReceivedCommandTimes(MoveAccountCommand, 1);
    expect(organizationsClientMock).toHaveReceivedCommandWith(MoveAccountCommand, {
      AccountId: AUDIT,
      SourceParentId: ROOT_ID,
      DestinationParentId: SECURITY_OU_ID,
    });
  });

  it('rejects properties without account ids', async () => {
    await expect(handler(createEvent({ ...properties, AccountIds: [] }), context)).rejects.toThrow('Invalid ResourceProperties');
    expect(organizationsClientMock).not.toHaveReceivedCommand(ListRootsCommand);
  });

  it('does nothing on Delete', async () => {
    const response = await handler(deleteEvent(properties), context);

    expect(response).toEqual({});
    expect(organizationsClientMock).not.toHaveReceivedCommand(ListRootsCommand);
  });
});
