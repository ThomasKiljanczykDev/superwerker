import {
  EnableOrganizationsRootCredentialsManagementCommand,
  EnableOrganizationsRootSessionsCommand,
  FeatureType,
  IAMClient,
  ListOrganizationsFeaturesCommand,
  ServiceAccessNotEnabledException,
} from '@aws-sdk/client-iam';
import { EnableAWSServiceAccessCommand, OrganizationsClient } from '@aws-sdk/client-organizations';
import type { CdkCustomResourceEvent, CdkCustomResourceResponse } from 'aws-lambda';
import { backOff } from 'exponential-backoff';

import { isThrottlingError, throttlingBackOff } from './utils/throttle';

export const IAM_SERVICE_PRINCIPAL = 'iam.amazonaws.com';
export const PHYSICAL_RESOURCE_ID = 'RootAccessManagement';

// IAM reports ServiceAccessNotEnabledException until the new trusted access has propagated.
const retryUntilTrustedAccess = <T>(request: () => Promise<T>) =>
  backOff(request, {
    startingDelay: 1000,
    maxDelay: 15000,
    numOfAttempts: 12,
    jitter: 'full',
    retry: (e) => isThrottlingError(e) || e instanceof ServiceAccessNotEnabledException,
  });

// Delete keeps the features: disabling them would let member accounts recover root passwords again and
// would block the management account from recovering accounts whose root credentials were deleted.
export async function handler(event: CdkCustomResourceEvent): Promise<CdkCustomResourceResponse> {
  if (event.RequestType === 'Delete') {
    return {};
  }

  const organizations = new OrganizationsClient({ region: 'us-east-1' });
  await throttlingBackOff(() => organizations.send(new EnableAWSServiceAccessCommand({ ServicePrincipal: IAM_SERVICE_PRINCIPAL })));

  const iam = new IAMClient({});
  const { EnabledFeatures = [] } = await retryUntilTrustedAccess(() => iam.send(new ListOrganizationsFeaturesCommand({})));
  console.log('Enabled features before:', EnabledFeatures);

  if (!EnabledFeatures.includes(FeatureType.ROOT_CREDENTIALS_MANAGEMENT)) {
    await retryUntilTrustedAccess(() => iam.send(new EnableOrganizationsRootCredentialsManagementCommand({})));
  }
  if (!EnabledFeatures.includes(FeatureType.ROOT_SESSIONS)) {
    await retryUntilTrustedAccess(() => iam.send(new EnableOrganizationsRootSessionsCommand({})));
  }

  return { PhysicalResourceId: PHYSICAL_RESOURCE_ID };
}
