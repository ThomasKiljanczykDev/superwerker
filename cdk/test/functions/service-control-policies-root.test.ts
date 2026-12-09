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
import { CloudFormationCustomResourceCreateEvent, Context } from 'aws-lambda';
import { mockClient } from 'aws-sdk-client-mock';

import 'aws-sdk-client-mock-jest/vitest';

import { handler } from '../../src/functions/service-control-policies-root';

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

    const response = await handler(
      {
        RequestType: 'Create',
        ResourceProperties: {
          scpName: 'superwerker-root',
          policy,
        },
      } as unknown as CloudFormationCustomResourceCreateEvent,
      {} as Context,
    );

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

    const response = await handler(
      {
        RequestType: 'Update',
        ResourceProperties: {
          scpName: 'superwerker-root',
          policy,
        },
      } as unknown as CloudFormationCustomResourceCreateEvent,
      {} as Context,
    );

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

    await handler(
      {
        RequestType: 'Update',
        ResourceProperties: {
          scpName: scpName,
          policy,
        },
      } as unknown as CloudFormationCustomResourceCreateEvent,
      {} as Context,
    );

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

    await handler(
      {
        RequestType: 'Delete',
        ResourceProperties: {
          scpName: scpName,
        },
      } as unknown as CloudFormationCustomResourceCreateEvent,
      {} as Context,
    );

    expect(organizationClientMock).toHaveReceivedCommandWith(DetachPolicyCommand, {
      PolicyId: policyId,
      TargetId: rootAccountId,
    });

    expect(organizationClientMock).toHaveReceivedCommandWith(DeletePolicyCommand, {
      PolicyId: policyId,
    });
  });

  it('no root account found in organization', async () => {
    organizationClientMock.on(ListRootsCommand).resolves({
      Roots: [],
    });

    try {
      await handler(
        {
          RequestType: 'Create',
          ResourceProperties: {
            Description: logicalResourceId,
            scpName: scpName,
          },
        } as unknown as CloudFormationCustomResourceCreateEvent,
        {} as Context,
      );
    } catch (e) {
      expect(e).toMatchObject(new Error('No root account found in the organization'));
    }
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

    try {
      await handler(
        {
          RequestType: 'Update',
          ResourceProperties: {
            Description: logicalResourceId,
            scpName: 'mock-scp-name', //should throw an error since there will be no matching policy for this name
          },
        } as unknown as CloudFormationCustomResourceCreateEvent,
        {} as Context,
      );
    } catch (e) {
      expect(e).toMatchObject(new Error('No SCP Policy found for the name: mock-scp-name'));
    }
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

    try {
      await handler(
        {
          RequestType: 'Delete',
          ResourceProperties: {
            scpName: scpName,
          },
        } as unknown as CloudFormationCustomResourceCreateEvent,
        {} as Context,
      );
    } catch (e) {
      expect(e).toMatchObject(new Error('PolicyNotAttachedException'));
    }
  });

  it('fails Create without a policy property before touching Organizations', async () => {
    organizationClientMock.on(ListRootsCommand).resolves({ Roots: [{ Id: rootAccountId }] });

    await expect(
      handler(
        { RequestType: 'Create', ResourceProperties: { scpName } } as unknown as CloudFormationCustomResourceCreateEvent,
        {} as Context,
      ),
    ).rejects.toThrow('Missing required resource property: policy');

    expect(organizationClientMock).toHaveReceivedCommandTimes(CreatePolicyCommand, 0);
    expect(organizationClientMock).toHaveReceivedCommandTimes(AttachPolicyCommand, 0);
  });

  it('fails Update without a policy property instead of sending empty content', async () => {
    organizationClientMock.on(ListPoliciesCommand).resolves({ Policies: [{ Name: scpName, Id: policyId }] });

    await expect(
      handler(
        { RequestType: 'Update', ResourceProperties: { scpName } } as unknown as CloudFormationCustomResourceCreateEvent,
        {} as Context,
      ),
    ).rejects.toThrow('Missing required resource property: policy');

    expect(organizationClientMock).toHaveReceivedCommandTimes(UpdatePolicyCommand, 0);
  });

  it('Update keeps the physical resource id', async () => {
    organizationClientMock.on(ListPoliciesCommand).resolves({ Policies: [{ Name: scpName, Id: policyId }] });
    organizationClientMock.on(UpdatePolicyCommand).resolves({});

    const response = await handler(
      {
        RequestType: 'Update',
        PhysicalResourceId: 'existing-physical-id',
        ResourceProperties: { scpName, policy },
        OldResourceProperties: { scpName },
      } as unknown as CloudFormationCustomResourceCreateEvent,
      {} as Context,
    );

    expect(response.PhysicalResourceId).toBeUndefined();
    expect(organizationClientMock).toHaveReceivedCommandWith(UpdatePolicyCommand, { PolicyId: policyId, Name: scpName, Content: policy });
  });
});
