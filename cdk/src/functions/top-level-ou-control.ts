import {
  ControlTowerClient,
  DisableControlCommand,
  EnableControlCommand,
  GetControlOperationCommand,
  ListTagsForResourceCommand,
  paginateListEnabledBaselines,
  paginateListEnabledControls,
} from '@aws-sdk/client-controltower';
import {
  DescribeOrganizationalUnitCommand,
  ListParentsCommand,
  ListRootsCommand,
  OrganizationsClient,
  paginateListOrganizationalUnitsForParent,
} from '@aws-sdk/client-organizations';
import type { CdkCustomResourceEvent, CdkCustomResourceResponse, Context, EventBridgeEvent } from 'aws-lambda';
import * as z from 'zod/mini';

import { nonEmptyString, parseResourceProperties } from './utils/resource-properties';

export const PROP_CONTROL_IDENTIFIER = 'ControlIdentifier';
export const PROP_EXCLUDED_OU_ARNS = 'ExcludedOuArns';
export const ENV_CONTROL_IDENTIFIER = 'CONTROL_IDENTIFIER';
export const ENV_EXCLUDED_OU_ARNS = 'EXCLUDED_OU_ARNS';
export const ATTR_OPERATION_IDENTIFIERS = 'OperationIdentifiers';

// Marks the enabled controls this module owns. Delete disables only those; the IAM policy limits DisableControl to them.
export const OWNER_TAG_KEY = 'superwerker:managed-by';
export const OWNER_TAG_VALUE = 'top-level-ou-control';

const Properties = z.object({
  [PROP_CONTROL_IDENTIFIER]: nonEmptyString(),
  [PROP_EXCLUDED_OU_ARNS]: z.array(nonEmptyString()),
});

const OperationData = z.object({
  Data: z.object({ [ATTR_OPERATION_IDENTIFIERS]: z.string() }),
});

const OuRegisteredDetail = z.object({
  serviceEventDetails: z.object({
    registerOrganizationalUnitStatus: z.object({
      state: z.literal('SUCCEEDED'),
      organizationalUnit: z.object({ organizationalUnitId: nonEmptyString() }),
    }),
  }),
});

// Control Tower APIs are served in the home region, which is the region of this stack.
const controlTowerClient = new ControlTowerClient();
const organizationsClient = new OrganizationsClient({ region: 'us-east-1' });

export async function onEvent(event: CdkCustomResourceEvent, _context: Context): Promise<CdkCustomResourceResponse> {
  console.log({ RequestType: event.RequestType, LogicalResourceId: event.LogicalResourceId, RequestId: event.RequestId });
  const { [PROP_CONTROL_IDENTIFIER]: controlIdentifier, [PROP_EXCLUDED_OU_ARNS]: excludedOuArns } = parseResourceProperties(
    Properties,
    event,
  );
  if (event.RequestType === 'Delete') {
    const operationIdentifiers = await disableOwnedControls(controlIdentifier, excludedOuArns);
    return { PhysicalResourceId: event.PhysicalResourceId, Data: { [ATTR_OPERATION_IDENTIFIERS]: operationIdentifiers.join(',') } };
  }

  const operationIdentifiers = await enableOnTopLevelOus(controlIdentifier, excludedOuArns);
  // Changes only with the control: a new physical id makes CloudFormation send Delete for the old one, which disables it.
  return {
    PhysicalResourceId: `top-level-ou-control-${controlIdentifier.split('/').pop()}`,
    Data: { [ATTR_OPERATION_IDENTIFIERS]: operationIdentifiers.join(',') },
  };
}

export async function isComplete(event: CdkCustomResourceEvent, _context: Context): Promise<{ IsComplete: boolean }> {
  const parsed = OperationData.safeParse(event);
  const operationIdentifiers = parsed.success ? parsed.data.Data[ATTR_OPERATION_IDENTIFIERS].split(',').filter(Boolean) : [];

  let complete = true;
  for (const operationIdentifier of operationIdentifiers) {
    const { controlOperation } = await controlTowerClient.send(new GetControlOperationCommand({ operationIdentifier }));
    const status = controlOperation?.status;
    if (status === 'FAILED') {
      throw new Error(
        `Control operation ${operationIdentifier} on ${controlOperation?.targetIdentifier} failed: ${controlOperation?.statusMessage}`,
      );
    }
    if (status !== 'SUCCEEDED') {
      complete = false;
    }
  }
  return { IsComplete: complete };
}

// Control Tower lifecycle event: https://docs.aws.amazon.com/controltower/latest/userguide/lifecycle-events.html
export async function onOuRegistered(event: EventBridgeEvent<string, unknown>, _context: Context): Promise<void> {
  const parsed = OuRegisteredDetail.safeParse(event.detail);
  if (!parsed.success) {
    throw new Error(`Unexpected RegisterOrganizationalUnit event ${event.id}: ${z.prettifyError(parsed.error)}`);
  }
  const ouId = parsed.data.serviceEventDetails.registerOrganizationalUnitStatus.organizationalUnit.organizationalUnitId;
  const controlIdentifier = requiredEnv(ENV_CONTROL_IDENTIFIER);
  const excludedOuArns = requiredEnv(ENV_EXCLUDED_OU_ARNS).split(',').filter(Boolean);

  const rootId = await getRootId();
  if ((await getParentId(ouId)) !== rootId) {
    console.log(`${ouId} is not a top-level OU, skipping`);
    return;
  }
  const ouArn = await getOuArn(ouId);
  if (excludedOuArns.includes(ouArn)) {
    console.log(`${ouArn} is excluded, skipping`);
    return;
  }
  if ((await listTargetsWithControl(controlIdentifier)).has(ouArn)) {
    console.log(`${controlIdentifier} is already enabled on ${ouArn}`);
    return;
  }
  const operationIdentifier = await enableControl(controlIdentifier, ouArn);
  console.log(`Enabling ${controlIdentifier} on ${ouArn}: operation ${operationIdentifier}`);
}

export async function enableOnTopLevelOus(controlIdentifier: string, excludedOuArns: string[]): Promise<string[]> {
  const registeredOuArns = await listRegisteredOuArns();
  const enabledOuArns = await listTargetsWithControl(controlIdentifier);

  const operationIdentifiers: string[] = [];
  for (const ouArn of await listTopLevelOuArns()) {
    if (excludedOuArns.includes(ouArn)) {
      console.log(`${ouArn} is excluded, skipping`);
    } else if (!registeredOuArns.has(ouArn)) {
      console.log(`${ouArn} is not registered with Control Tower, skipping`);
    } else if (enabledOuArns.has(ouArn)) {
      console.log(`${controlIdentifier} is already enabled on ${ouArn}`);
    } else {
      const operationIdentifier = await enableControl(controlIdentifier, ouArn);
      console.log(`Enabling ${controlIdentifier} on ${ouArn}: operation ${operationIdentifier}`);
      operationIdentifiers.push(operationIdentifier);
    }
  }
  return operationIdentifiers;
}

export async function disableOwnedControls(controlIdentifier: string, excludedOuArns: string[]): Promise<string[]> {
  const operationIdentifiers: string[] = [];
  for await (const page of paginateListEnabledControls(
    { client: controlTowerClient },
    { filter: { controlIdentifiers: [controlIdentifier] } },
  )) {
    for (const { arn, targetIdentifier } of page.enabledControls ?? []) {
      if (!arn || !targetIdentifier || excludedOuArns.includes(targetIdentifier)) {
        continue;
      }
      const { tags } = await controlTowerClient.send(new ListTagsForResourceCommand({ resourceArn: arn }));
      if (tags?.[OWNER_TAG_KEY] !== OWNER_TAG_VALUE) {
        console.log(`${arn} on ${targetIdentifier} is not owned by superwerker, leaving it enabled`);
        continue;
      }
      const { operationIdentifier } = await controlTowerClient.send(new DisableControlCommand({ enabledControlIdentifier: arn }));
      if (!operationIdentifier) {
        throw new Error(`DisableControl returned no operation identifier for ${arn}`);
      }
      console.log(`Disabling ${arn} on ${targetIdentifier}: operation ${operationIdentifier}`);
      operationIdentifiers.push(operationIdentifier);
    }
  }
  return operationIdentifiers;
}

async function enableControl(controlIdentifier: string, targetIdentifier: string): Promise<string> {
  const { operationIdentifier } = await controlTowerClient.send(
    new EnableControlCommand({ controlIdentifier, targetIdentifier, tags: { [OWNER_TAG_KEY]: OWNER_TAG_VALUE } }),
  );
  if (!operationIdentifier) {
    throw new Error(`EnableControl returned no operation identifier for ${targetIdentifier}`);
  }
  return operationIdentifier;
}

// Any control state (also FAILED or UNDER_CHANGE) counts: EnableControl fails on a target that already has the control.
async function listTargetsWithControl(controlIdentifier: string): Promise<Set<string>> {
  const targets = new Set<string>();
  for await (const page of paginateListEnabledControls(
    { client: controlTowerClient },
    { filter: { controlIdentifiers: [controlIdentifier] } },
  )) {
    for (const { targetIdentifier } of page.enabledControls ?? []) {
      if (targetIdentifier) {
        targets.add(targetIdentifier);
      }
    }
  }
  return targets;
}

// An OU is registered with Control Tower when it has a succeeded enabled baseline (AWSControlTowerBaseline).
async function listRegisteredOuArns(): Promise<Set<string>> {
  const targets = new Set<string>();
  for await (const page of paginateListEnabledBaselines({ client: controlTowerClient }, { filter: { statuses: ['SUCCEEDED'] } })) {
    for (const { targetIdentifier } of page.enabledBaselines ?? []) {
      if (targetIdentifier?.includes(':ou/')) {
        targets.add(targetIdentifier);
      }
    }
  }
  return targets;
}

async function listTopLevelOuArns(): Promise<string[]> {
  const arns: string[] = [];
  for await (const page of paginateListOrganizationalUnitsForParent({ client: organizationsClient }, { ParentId: await getRootId() })) {
    for (const { Arn } of page.OrganizationalUnits ?? []) {
      if (Arn) {
        arns.push(Arn);
      }
    }
  }
  return arns;
}

async function getRootId(): Promise<string> {
  const { Roots } = await organizationsClient.send(new ListRootsCommand({}));
  const rootId = Roots?.[0]?.Id;
  if (!rootId) {
    throw new Error('ListRoots returned no root');
  }
  return rootId;
}

async function getParentId(childId: string): Promise<string> {
  const { Parents } = await organizationsClient.send(new ListParentsCommand({ ChildId: childId }));
  const parentId = Parents?.[0]?.Id;
  if (!parentId) {
    throw new Error(`ListParents returned no parent for ${childId}`);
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

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined) {
    throw new Error(`Environment variable ${name} is not set`);
  }
  return value;
}
