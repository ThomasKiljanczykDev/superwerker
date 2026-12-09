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

import { throttlingBackOff } from './utils/throttle';

export async function handler(event: CdkCustomResourceEvent, _context: Context): Promise<CdkCustomResourceResponse> {
  let client = new OrganizationsClient({ region: 'us-east-1' });

  switch (event.RequestType) {
    case 'Create':
      console.log('Creating Policy for: ', event.LogicalResourceId);
      try {
        let rootId = await getRootId(client);

        const commandCreatePolicy = new CreatePolicyCommand({
          Type: PolicyType.SERVICE_CONTROL_POLICY,
          Description: `superwerker - ${event.LogicalResourceId}`,
          Name: event.ResourceProperties.scpName,
          Content: getPolicyContent(event),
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
        const policyId = await getPolicyId(client, event.ResourceProperties.scpName);

        const commandUpdatePolicy = new UpdatePolicyCommand({
          PolicyId: policyId,
          Description: `superwerker - ${event.LogicalResourceId}`,
          Name: event.ResourceProperties.scpName,
          Content: getPolicyContent(event),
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
        const rootId = await getRootId(client);

        const policyId = await getPolicyId(client, event.ResourceProperties.scpName);

        const commandDetachPolicy = new DetachPolicyCommand({
          PolicyId: policyId,
          TargetId: rootId,
        });

        await throttlingBackOff(() => client.send(commandDetachPolicy));

        const commandDeletePolicy = new DeletePolicyCommand({
          PolicyId: await getPolicyId(client, event.ResourceProperties.scpName),
        });

        await throttlingBackOff(() => client.send(commandDeletePolicy));
        return {};
      } catch (e) {
        console.log('Error during Deleting Policy: ', e);
        throw e;
      }
  }
}

function getPolicyContent(event: CdkCustomResourceEvent): string {
  const policy: unknown = event.ResourceProperties.policy;
  if (typeof policy !== 'string' || policy.length === 0) {
    throw new Error('Missing required resource property: policy');
  }
  return policy;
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
