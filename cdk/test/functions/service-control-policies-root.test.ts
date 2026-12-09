import {
  AttachPolicyCommand,
  CreatePolicyCommand,
  DeletePolicyCommand,
  DetachPolicyCommand,
  ListPoliciesCommand,
  ListRootsCommand,
  OrganizationsClient,
  UpdatePolicyCommand,
} from '@aws-sdk/client-organizations';
import { mockClient } from 'aws-sdk-client-mock';

import { handler } from '../../src/functions/service-control-policies-root';
import { context, createEvent, deleteEvent, updateEvent } from './fixtures';

const organizationClientMock = mockClient(OrganizationsClient);
const rootAccountName = 'test-root-account';
const rootAccountId = 'test-root-id';
const logicalResourceId = 'superwerker - SCPRoot';
const scpName = 'superwerker-root';
const policyId = 'test-policy-id';
const description = 'superwerker - SCPRoot';
const policy =
  '{"Statement":[{"Action":"organizations:LeaveOrganization","Effect":"Deny","Resource":"*","Sid":"PreventLeavingOrganization"}],"Version":"2012-10-17"}';

describe('service control policies', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    organizationClientMock.reset();
    process.env.AWS_REGION = 'us-east-1';
  });

  afterEach(() => {
    delete process.env.AWS_REGION;
  });

  it('create service control policy', async () => {
    organizationClientMock.on(ListRootsCommand).resolves({
      Roots: [
        {
          Id: rootAccountId,
          Name: rootAccountName,
        },
      ],
    });

    organizationClientMock.on(ListPoliciesCommand).resolves({
      Policies: [
        {
          Name: scpName,
          Id: logicalResourceId,
          Description: description,
        },
      ],
    });

    organizationClientMock.on(CreatePolicyCommand).resolves({
      Policy: {
        PolicySummary: {
          Name: scpName,
          Id: policyId,
        },
      },
    });

    organizationClientMock.on(AttachPolicyCommand).resolves({});

    const response = await handler(createEvent({ scpName: 'superwerker-root', policy }), context);

    expect(response).toMatchObject({ SUCCESS: 'SCPs have been successfully created for Root account' });

    expect(organizationClientMock.commandCalls(CreatePolicyCommand)[0].args[0].input.Content).toBe(policy);
  });

  it('update service control policy', async () => {
    organizationClientMock.on(ListPoliciesCommand).resolves({
      Policies: [
        {
          Name: scpName,
          Id: logicalResourceId,
          Description: description,
        },
      ],
    });

    organizationClientMock.on(UpdatePolicyCommand).resolves({
      Policy: {
        Content: '{"Version": "2012-10-17", "Statement": [/* UPDATED policy document */]}',
        PolicySummary: {
          Id: policyId,
          Name: scpName,
        },
      },
    });

    const response = await handler(updateEvent({ scpName: 'superwerker-root', policy }), context);

    expect(response).toEqual({});
    expect(organizationClientMock).toHaveReceivedCommandWith(UpdatePolicyCommand, { PolicyId: logicalResourceId, Name: scpName });
    expect(organizationClientMock.commandCalls(UpdatePolicyCommand)[0].args[0].input.Content).toBe(policy);
  });

  it('finds the policy on a later ListPolicies page', async () => {
    organizationClientMock
      .on(ListPoliciesCommand)
      .resolvesOnce({ Policies: [{ Name: 'other-policy', Id: 'other-id' }], NextToken: 'page-2' })
      .resolvesOnce({ Policies: [{ Name: scpName, Id: policyId }] });
    organizationClientMock.on(UpdatePolicyCommand).resolves({});

    await handler(updateEvent({ scpName: scpName, policy }), context);

    expect(organizationClientMock).toHaveReceivedCommandTimes(ListPoliciesCommand, 2);
    expect(organizationClientMock).toHaveReceivedCommandWith(UpdatePolicyCommand, { PolicyId: policyId });
  });

  it('delete service control policy', async () => {
    organizationClientMock.on(ListRootsCommand).resolves({
      Roots: [
        {
          Id: rootAccountId,
          Name: rootAccountName,
        },
      ],
    });

    organizationClientMock.on(ListPoliciesCommand).resolves({
      Policies: [
        {
          Name: scpName,
          Id: policyId,
          Description: description,
        },
      ],
    });

    organizationClientMock.on(DetachPolicyCommand).resolves({});
    organizationClientMock.on(DeletePolicyCommand).resolves({});

    await handler(deleteEvent({ scpName: scpName }), context);

    expect(organizationClientMock).toHaveReceivedCommandWith(DetachPolicyCommand, {
      PolicyId: policyId,
      TargetId: rootAccountId,
    });

    expect(organizationClientMock).toHaveReceivedCommandWith(DeletePolicyCommand, {
      PolicyId: policyId,
    });
    expect(organizationClientMock).toHaveReceivedCommandTimes(ListPoliciesCommand, 1);
  });

  it('no root account found in organization', async () => {
    organizationClientMock.on(ListRootsCommand).resolves({
      Roots: [],
    });

    await expect(handler(createEvent({ scpName: scpName, policy }), context)).rejects.toThrow('No root account found in the organization');
  });

  it('no matching policy found', async () => {
    organizationClientMock.on(ListPoliciesCommand).resolves({
      Policies: [
        {
          Name: scpName,
          Id: logicalResourceId,
          Description: description,
        },
      ],
    });

    organizationClientMock.on(UpdatePolicyCommand).resolves({
      Policy: {
        Content: '{"Version": "2012-10-17", "Statement": [/* UPDATED policy document */]}',
        PolicySummary: {
          Id: policyId,
          Name: scpName,
        },
      },
    });

    await expect(handler(updateEvent({ scpName: 'mock-scp-name', policy }), context)).rejects.toThrow(
      'No SCP Policy found for the name: mock-scp-name',
    );
  });

  it('delete failed for scp when DetachPolicyCommand fails', async () => {
    organizationClientMock.on(ListRootsCommand).resolves({
      Roots: [
        {
          Id: rootAccountId,
          Name: rootAccountName,
        },
      ],
    });

    organizationClientMock.on(ListPoliciesCommand).resolves({
      Policies: [
        {
          Name: scpName,
          Id: policyId,
          Description: description,
        },
      ],
    });

    organizationClientMock.on(DetachPolicyCommand).rejects(new Error('PolicyNotAttachedException'));
    organizationClientMock.on(DeletePolicyCommand).resolves({});

    await expect(handler(deleteEvent({ scpName: scpName }), context)).rejects.toThrow('PolicyNotAttachedException');
  });

  it.each([
    ['Create', createEvent],
    ['Update', updateEvent],
  ])('fails %s without a policy property before touching Organizations', async (_requestType, event) => {
    organizationClientMock.on(ListRootsCommand).resolves({ Roots: [{ Id: rootAccountId }] });
    organizationClientMock.on(ListPoliciesCommand).resolves({ Policies: [{ Name: scpName, Id: policyId }] });

    const result = handler(event({ scpName }, { logicalResourceId: 'SCPRoot' }), context);

    await expect(result).rejects.toThrow('Invalid ResourceProperties for SCPRoot');
    await expect(result).rejects.toThrow('at policy');
    expect(organizationClientMock).not.toHaveReceivedAnyCommand();
  });

  it.each([
    ['Create', createEvent],
    ['Update', updateEvent],
    ['Delete', deleteEvent],
  ])('fails %s without an scpName property before touching Organizations', async (_requestType, event) => {
    const result = handler(event({ policy }, { logicalResourceId: 'SCPRoot' }), context);

    await expect(result).rejects.toThrow('Invalid ResourceProperties for SCPRoot');
    await expect(result).rejects.toThrow('at scpName');
    expect(organizationClientMock).not.toHaveReceivedAnyCommand();
  });

  it('Update keeps the physical resource id', async () => {
    organizationClientMock.on(ListPoliciesCommand).resolves({ Policies: [{ Name: scpName, Id: policyId }] });
    organizationClientMock.on(UpdatePolicyCommand).resolves({});

    const response = await handler(
      updateEvent({ scpName, policy }, { physicalResourceId: 'existing-physical-id', oldProperties: { scpName } }),
      context,
    );

    expect(response.PhysicalResourceId).toBeUndefined();
    expect(organizationClientMock).toHaveReceivedCommandWith(UpdatePolicyCommand, { PolicyId: policyId, Name: scpName, Content: policy });
  });
});
