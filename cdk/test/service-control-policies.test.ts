import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { BUNDLING_STACKS } from 'aws-cdk-lib/cx-api';

import { ServiceControlPoliciesStack } from '../src/stacks/service-control-policies';
import { templateResources } from './template-resources';

const app = new App({ context: { [BUNDLING_STACKS]: [] } });
const stack = new ServiceControlPoliciesStack(new Stack(app, 'parent'), 'stack', {});
const resources = templateResources(Template.fromStack(stack));

describe('SCPRoot', () => {
  // Byte-identical to the content already deployed to Organizations, so the Update it triggers is a no-op.
  test('passes the serialized root SCP to the custom resource', () => {
    expect(resources.SCPRoot.Properties).toMatchObject({
      scpName: 'superwerker-root',
      policy:
        '{"Statement":[{"Action":"organizations:LeaveOrganization","Effect":"Deny","Resource":"*","Sid":"PreventLeavingOrganization"}],"Version":"2012-10-17"}',
    });
  });
});
