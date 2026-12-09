import {
  AttachPolicyCommand,
  CreatePolicyCommand,
  DeletePolicyCommand,
  DetachPolicyCommand,
  ListRootsCommand,
  OrganizationsClient,
  paginateListPolicies,
  PolicyType,
  UpdatePolicyCommand,
} from '@aws-sdk/client-organizations';
import type { CdkCustomResourceEvent, CdkCustomResourceResponse, Context } from 'aws-lambda';
import * as z from 'zod/mini';

import { nonEmptyString, parseResourceProperties } from './utils/resource-properties';
import { throttlingBackOff } from './utils/throttle';

const DeleteProperties = z.object({ scpName: nonEmptyString() });
const Properties = z.extend(DeleteProperties, { policy: nonEmptyString() });

export async function handler(event: CdkCustomResourceEvent, _context: Context): Promise<CdkCustomResourceResponse> {
  const client = new OrganizationsClient({ region: 'us-east-1' });

  switch (event.RequestType) {
    case 'Create':
      console.log('Creating Policy for: ', event.LogicalResourceId);
      try {
        const { scpName, policy } = parseResourceProperties(Properties, event);
        const rootId = await getRootId(client);

        const commandCreatePolicy = new CreatePolicyCommand({
          Type: PolicyType.SERVICE_CONTROL_POLICY,
          Description: `superwerker - ${event.LogicalResourceId}`,
          Name: scpName,
          Content: policy,
        });

        const responseCreatePolicy = await throttlingBackOff(() => client.send(commandCreatePolicy));

        const commandAttachPolicy = new AttachPolicyCommand({
          PolicyId: responseCreatePolicy.Policy?.PolicySummary?.Id,
          TargetId: rootId,
        });

        await throttlingBackOff(() => client.send(commandAttachPolicy));

        return { SUCCESS: 'SCPs have been successfully created for Root account' };
      } catch (e) {
        console.log('Error during Creating Policy: ', e);
        throw e;
      }

    case 'Update':
      try {
        const { scpName, policy } = parseResourceProperties(Properties, event);
        const policyId = await getPolicyId(client, scpName);

        const commandUpdatePolicy = new UpdatePolicyCommand({
          PolicyId: policyId,
          Description: `superwerker - ${event.LogicalResourceId}`,
          Name: scpName,
          Content: policy,
        });

        await throttlingBackOff(() => client.send(commandUpdatePolicy));
        return {};
      } catch (e) {
        console.log('Error during Updating Policy: ', e);
        throw e;
      }

    case 'Delete':
      console.log('Deleting Policy: ', event.LogicalResourceId);

      try {
        const { scpName } = parseResourceProperties(DeleteProperties, event);
        const rootId = await getRootId(client);

        const policyId = await getPolicyId(client, scpName);

        const commandDetachPolicy = new DetachPolicyCommand({
          PolicyId: policyId,
          TargetId: rootId,
        });

        await throttlingBackOff(() => client.send(commandDetachPolicy));

        const commandDeletePolicy = new DeletePolicyCommand({
          PolicyId: policyId,
        });

        await throttlingBackOff(() => client.send(commandDeletePolicy));
        return {};
      } catch (e) {
        console.log('Error during Deleting Policy: ', e);
        throw e;
      }
  }
}

async function getRootId(organizationClient: OrganizationsClient): Promise<string | undefined> {
  const command = new ListRootsCommand({});
  const response = await throttlingBackOff(() => organizationClient.send(command));

  if (!response.Roots || response.Roots.length === 0) {
    console.warn('No root account found in the organization');
    throw new Error('No root account found in the organization');
  }

  return response.Roots[0].Id;
}

async function getPolicyId(organizationClient: OrganizationsClient, policyName: string): Promise<string | undefined> {
  const pages = paginateListPolicies({ client: organizationClient }, { Filter: PolicyType.SERVICE_CONTROL_POLICY });

  for await (const page of pages) {
    const policy = page.Policies?.find((p) => p.Name === policyName);
    if (policy) {
      return policy.Id;
    }
  }

  throw new Error(`No SCP Policy found for the name: ${policyName}`);
}
