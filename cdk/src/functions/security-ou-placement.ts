import {
  CreateOrganizationalUnitCommand,
  DescribeOrganizationalUnitCommand,
  ListParentsCommand,
  ListRootsCommand,
  MoveAccountCommand,
  OrganizationsClient,
  paginateListOrganizationalUnitsForParent,
} from '@aws-sdk/client-organizations';
import type { CdkCustomResourceEvent, CdkCustomResourceResponse, Context } from 'aws-lambda';
import * as z from 'zod/mini';

import { nonEmptyString, parseResourceProperties } from './utils/resource-properties';

export const PROP_SECURITY_OU_NAME = 'SecurityOuName';
export const PROP_ACCOUNT_IDS = 'AccountIds';
export const ATTR_SECURITY_OU_ARN = 'SecurityOuArn';

const PHYSICAL_RESOURCE_ID = 'security-ou-placement';

const Properties = z.object({
  [PROP_SECURITY_OU_NAME]: nonEmptyString(),
  [PROP_ACCOUNT_IDS]: z.array(nonEmptyString()).check(z.minLength(1)),
});

const organizationsClient = new OrganizationsClient({ region: 'us-east-1' });

// Landing zone 4.0 no longer creates the Security OU and requires the service integration accounts
// in one OU directly under the root before CreateLandingZone. Accounts already in any OU stay where they are,
// so an existing landing zone is never touched.
export async function handler(event: CdkCustomResourceEvent, _context: Context): Promise<CdkCustomResourceResponse> {
  console.log({ RequestType: event.RequestType, LogicalResourceId: event.LogicalResourceId, RequestId: event.RequestId });

  switch (event.RequestType) {
    case 'Create':
    case 'Update': {
      const { [PROP_SECURITY_OU_NAME]: securityOuName, [PROP_ACCOUNT_IDS]: accountIds } = parseResourceProperties(Properties, event);
      await placeAccountsInSecurityOu(securityOuName, accountIds);
      // The OU holding the integration accounts is the one Control Tower governs as the Security OU,
      // whatever its name.
      const securityOuArn = await getOuArn(await getParentId(accountIds[0]));
      return { PhysicalResourceId: PHYSICAL_RESOURCE_ID, Data: { [ATTR_SECURITY_OU_ARN]: securityOuArn } };
    }
    case 'Delete':
      return {};
  }
}

export async function placeAccountsInSecurityOu(securityOuName: string, accountIds: string[]): Promise<void> {
  const rootId = await getRootId();

  const accountsInRoot: string[] = [];
  for (const accountId of accountIds) {
    const parentId = await getParentId(accountId);
    if (parentId === rootId) {
      accountsInRoot.push(accountId);
    } else {
      console.log(`Account ${accountId} is already in ${parentId}, leaving it there`);
    }
  }
  if (accountsInRoot.length === 0) {
    return;
  }

  const securityOuId = (await findOuId(rootId, securityOuName)) ?? (await createOu(rootId, securityOuName));
  for (const accountId of accountsInRoot) {
    console.log(`Moving account ${accountId} from ${rootId} to ${securityOuId}`);
    await organizationsClient.send(
      new MoveAccountCommand({ AccountId: accountId, SourceParentId: rootId, DestinationParentId: securityOuId }),
    );
  }
}

async function getRootId(): Promise<string> {
  const { Roots } = await organizationsClient.send(new ListRootsCommand({}));
  const rootId = Roots?.[0]?.Id;
  if (!rootId) {
    throw new Error('ListRoots returned no root');
  }
  return rootId;
}

async function getParentId(accountId: string): Promise<string> {
  const { Parents } = await organizationsClient.send(new ListParentsCommand({ ChildId: accountId }));
  const parentId = Parents?.[0]?.Id;
  if (!parentId) {
    throw new Error(`ListParents returned no parent for account ${accountId}`);
  }
  return parentId;
}

async function getOuArn(ouId: string): Promise<string> {
  const { OrganizationalUnit } = await organizationsClient.send(new DescribeOrganizationalUnitCommand({ OrganizationalUnitId: ouId }));
  if (!OrganizationalUnit?.Arn) {
    throw new Error(`DescribeOrganizationalUnit returned no ARN for ${ouId}`);
  }
  return OrganizationalUnit.Arn;
}

async function findOuId(rootId: string, name: string): Promise<string | undefined> {
  for await (const page of paginateListOrganizationalUnitsForParent({ client: organizationsClient }, { ParentId: rootId })) {
    const ou = page.OrganizationalUnits?.find((unit) => unit.Name === name);
    if (ou?.Id) {
      return ou.Id;
    }
  }
  return undefined;
}

async function createOu(rootId: string, name: string): Promise<string> {
  console.log(`Creating OU ${name} under ${rootId}`);
  const { OrganizationalUnit } = await organizationsClient.send(new CreateOrganizationalUnitCommand({ ParentId: rootId, Name: name }));
  if (!OrganizationalUnit?.Id) {
    throw new Error(`CreateOrganizationalUnit returned no id for ${name}`);
  }
  return OrganizationalUnit.Id;
}
