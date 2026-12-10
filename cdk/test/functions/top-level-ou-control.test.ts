import {
  ControlTowerClient,
  DisableControlCommand,
  EnableControlCommand,
  GetControlOperationCommand,
  ListEnabledBaselinesCommand,
  ListEnabledControlsCommand,
  ListTagsForResourceCommand,
} from '@aws-sdk/client-controltower';
import {
  DescribeOrganizationalUnitCommand,
  ListOrganizationalUnitsForParentCommand,
  ListParentsCommand,
  ListRootsCommand,
  OrganizationsClient,
} from '@aws-sdk/client-organizations';
import type { EventBridgeEvent } from 'aws-lambda';
import { mockClient } from 'aws-sdk-client-mock';

import { isComplete, onEvent, onOuRegistered } from '../../src/functions/top-level-ou-control';
import { context, createEvent, deleteEvent, updateEvent } from './fixtures';

const controlTowerClientMock = mockClient(ControlTowerClient);
const organizationsClientMock = mockClient(OrganizationsClient);

const CONTROL = 'arn:aws:controlcatalog:::control/ek6wc2bmgzmho1kk6bn236mqt';
const ROOT_ID = 'r-abcd';
const ouArn = (id: string) => `arn:aws:organizations::123456789012:ou/o-abcd/${id}`;
const SECURITY = ouArn('ou-abcd-security');
const WORKLOADS = ouArn('ou-abcd-workloads');
const SANDBOX = ouArn('ou-abcd-sandbox');
const UNREGISTERED = ouArn('ou-abcd-unregistered');
const OWNER_TAGS = { 'superwerker:managed-by': 'top-level-ou-control' };
const properties = { ControlIdentifier: CONTROL, ExcludedOuArns: [SECURITY] };

function enabledControls(entries: { target: string; arn?: string }[]) {
  controlTowerClientMock.on(ListEnabledControlsCommand).resolves({
    enabledControls: entries.map(({ target, arn }) => ({ controlIdentifier: CONTROL, targetIdentifier: target, arn })),
  });
}

function ouRegisteredEvent(ouId: string, state = 'SUCCEEDED'): EventBridgeEvent<string, unknown> {
  return {
    version: '0',
    id: 'event-id',
    'detail-type': 'AWS Service Event via CloudTrail',
    source: 'aws.controltower',
    account: '123456789012',
    time: '2026-12-10T00:00:00Z',
    region: 'eu-central-1',
    resources: [],
    detail: {
      eventName: 'RegisterOrganizationalUnit',
      serviceEventDetails: {
        registerOrganizationalUnitStatus: { state, organizationalUnit: { organizationalUnitName: 'New', organizationalUnitId: ouId } },
      },
    },
  };
}

describe('top-level OU control', () => {
  beforeEach(() => {
    controlTowerClientMock.reset();
    organizationsClientMock.reset();
    vi.unstubAllEnvs();
    organizationsClientMock.on(ListRootsCommand).resolves({ Roots: [{ Id: ROOT_ID }] });
    organizationsClientMock.on(ListOrganizationalUnitsForParentCommand, { ParentId: ROOT_ID }).resolves({
      OrganizationalUnits: [SECURITY, WORKLOADS, SANDBOX, UNREGISTERED].map((Arn) => ({ Arn })),
    });
    controlTowerClientMock.on(ListEnabledBaselinesCommand).resolves({
      enabledBaselines: [SECURITY, WORKLOADS, SANDBOX, 'arn:aws:organizations::123456789012:account/o-abcd/111111111111'].map(
        (targetIdentifier) => ({ arn: 'baseline', baselineIdentifier: 'b', targetIdentifier, statusSummary: { status: 'SUCCEEDED' } }),
      ),
    });
    controlTowerClientMock
      .on(EnableControlCommand)
      .callsFake(({ targetIdentifier }) => ({ operationIdentifier: `op-${targetIdentifier}` }));
  });

  describe('create and update', () => {
    it('enables the control with the owner tag on registered top-level OUs that lack it', async () => {
      enabledControls([{ target: SECURITY }, { target: SANDBOX }]);

      const response = await onEvent(createEvent(properties), context);

      expect(controlTowerClientMock).toHaveReceivedCommandTimes(EnableControlCommand, 1);
      expect(controlTowerClientMock).toHaveReceivedCommandWith(EnableControlCommand, {
        controlIdentifier: CONTROL,
        targetIdentifier: WORKLOADS,
        tags: OWNER_TAGS,
      });
      expect(response).toEqual({
        PhysicalResourceId: 'top-level-ou-control-ek6wc2bmgzmho1kk6bn236mqt',
        Data: { OperationIdentifiers: `op-${WORKLOADS}` },
      });
    });

    it('never enables the control on an excluded OU', async () => {
      enabledControls([]);

      await onEvent(updateEvent(properties), context);

      expect(controlTowerClientMock).not.toHaveReceivedCommandWith(EnableControlCommand, { targetIdentifier: SECURITY });
      expect(controlTowerClientMock).not.toHaveReceivedCommandWith(EnableControlCommand, { targetIdentifier: UNREGISTERED });
      expect(controlTowerClientMock).toHaveReceivedCommandTimes(EnableControlCommand, 2);
    });

    it('is a no-op when every registered OU has the control', async () => {
      enabledControls([{ target: SECURITY }, { target: WORKLOADS }, { target: SANDBOX }]);

      const response = await onEvent(updateEvent(properties), context);

      expect(controlTowerClientMock).not.toHaveReceivedCommand(EnableControlCommand);
      expect(response.Data).toEqual({ OperationIdentifiers: '' });
    });
  });

  describe('delete', () => {
    it('disables only owned controls outside excluded OUs', async () => {
      enabledControls([
        { target: SECURITY, arn: 'ec-security' },
        { target: WORKLOADS, arn: 'ec-workloads' },
        { target: SANDBOX, arn: 'ec-sandbox' },
      ]);
      controlTowerClientMock.on(ListTagsForResourceCommand, { resourceArn: 'ec-security' }).resolves({ tags: OWNER_TAGS });
      controlTowerClientMock.on(ListTagsForResourceCommand, { resourceArn: 'ec-workloads' }).resolves({ tags: OWNER_TAGS });
      controlTowerClientMock.on(ListTagsForResourceCommand, { resourceArn: 'ec-sandbox' }).resolves({ tags: {} });
      controlTowerClientMock.on(DisableControlCommand).resolves({ operationIdentifier: 'op-disable' });

      const response = await onEvent(deleteEvent(properties, { physicalResourceId: 'pid' }), context);

      expect(controlTowerClientMock).toHaveReceivedCommandTimes(DisableControlCommand, 1);
      expect(controlTowerClientMock).toHaveReceivedCommandWith(DisableControlCommand, { enabledControlIdentifier: 'ec-workloads' });
      expect(response).toEqual({ PhysicalResourceId: 'pid', Data: { OperationIdentifiers: 'op-disable' } });
    });
  });

  describe('isComplete', () => {
    const withOperations = (ids: string) => ({ ...createEvent(properties), Data: { OperationIdentifiers: ids } });

    it('completes without operations', async () => {
      await expect(isComplete(withOperations(''), context)).resolves.toEqual({ IsComplete: true });
      expect(controlTowerClientMock).not.toHaveReceivedCommand(GetControlOperationCommand);
    });

    it('waits until every operation succeeded', async () => {
      controlTowerClientMock
        .on(GetControlOperationCommand, { operationIdentifier: 'a' })
        .resolves({ controlOperation: { status: 'SUCCEEDED' } });
      controlTowerClientMock
        .on(GetControlOperationCommand, { operationIdentifier: 'b' })
        .resolves({ controlOperation: { status: 'IN_PROGRESS' } });

      await expect(isComplete(withOperations('a,b'), context)).resolves.toEqual({ IsComplete: false });
    });

    it('fails when an operation failed', async () => {
      controlTowerClientMock
        .on(GetControlOperationCommand)
        .resolves({ controlOperation: { status: 'FAILED', targetIdentifier: WORKLOADS, statusMessage: 'denied' } });

      await expect(isComplete(withOperations('a'), context)).rejects.toThrow(`Control operation a on ${WORKLOADS} failed: denied`);
    });
  });

  describe('on OU registered', () => {
    beforeEach(() => {
      vi.stubEnv('CONTROL_IDENTIFIER', CONTROL);
      vi.stubEnv('EXCLUDED_OU_ARNS', SECURITY);
      for (const arn of [SECURITY, WORKLOADS]) {
        const id = arn.split('/').pop();
        organizationsClientMock.on(ListParentsCommand, { ChildId: id }).resolves({ Parents: [{ Id: ROOT_ID }] });
        organizationsClientMock
          .on(DescribeOrganizationalUnitCommand, { OrganizationalUnitId: id })
          .resolves({ OrganizationalUnit: { Arn: arn } });
      }
      organizationsClientMock.on(ListParentsCommand, { ChildId: 'ou-abcd-nested' }).resolves({ Parents: [{ Id: 'ou-abcd-workloads' }] });
    });

    it('enables the control on a newly registered top-level OU', async () => {
      enabledControls([{ target: SECURITY }]);

      await onOuRegistered(ouRegisteredEvent('ou-abcd-workloads'), context);

      expect(controlTowerClientMock).toHaveReceivedCommandWith(EnableControlCommand, {
        controlIdentifier: CONTROL,
        targetIdentifier: WORKLOADS,
        tags: OWNER_TAGS,
      });
    });

    it('skips an OU that already has the control', async () => {
      enabledControls([{ target: WORKLOADS }]);

      await onOuRegistered(ouRegisteredEvent('ou-abcd-workloads'), context);

      expect(controlTowerClientMock).not.toHaveReceivedCommand(EnableControlCommand);
    });

    it('skips nested and excluded OUs', async () => {
      enabledControls([]);

      await onOuRegistered(ouRegisteredEvent('ou-abcd-nested'), context);
      await onOuRegistered(ouRegisteredEvent('ou-abcd-security'), context);

      expect(controlTowerClientMock).not.toHaveReceivedCommand(EnableControlCommand);
    });

    it('rejects events of failed registrations', async () => {
      await expect(onOuRegistered(ouRegisteredEvent('ou-abcd-workloads', 'FAILED'), context)).rejects.toThrow('Unexpected');
    });
  });
});
