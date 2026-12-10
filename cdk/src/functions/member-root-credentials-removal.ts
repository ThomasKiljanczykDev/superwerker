import {
  DeactivateMFADeviceCommand,
  DeleteAccessKeyCommand,
  DeleteLoginProfileCommand,
  DeleteSigningCertificateCommand,
  GetLoginProfileCommand,
  IAMClient,
  NoSuchEntityException,
  paginateListAccessKeys,
  paginateListMFADevices,
  paginateListSigningCertificates,
} from '@aws-sdk/client-iam';
import { AccountState, OrganizationsClient, paginateListAccounts } from '@aws-sdk/client-organizations';
import { AssumeRootCommand, STSClient } from '@aws-sdk/client-sts';
import type { CdkCustomResourceEvent, CdkCustomResourceResponse } from 'aws-lambda';
import { backOff } from 'exponential-backoff';
import * as z from 'zod/mini';

import { nonEmptyString, parseResourceProperties } from './utils/resource-properties';
import { throttlingBackOff } from './utils/throttle';

export const PHYSICAL_RESOURCE_ID = 'MemberRootCredentialsRemoval';
export const AUDIT_TASK_POLICY = 'IAMAuditRootUserCredentials';
export const DELETE_TASK_POLICY = 'IAMDeleteRootUserCredentials';

const ACCOUNT_CONCURRENCY = 5;

const Properties = z.object({ ManagementAccountId: nonEmptyString(), Partition: nonEmptyString() });

export interface RootCredentials {
  loginProfile: boolean;
  accessKeyIds: string[];
  signingCertificateIds: string[];
  mfaSerialNumbers: string[];
}

// Delete leaves member accounts as they are: deleted root credentials cannot be restored by superwerker.
// Recovery is the "allow password recovery" privileged task, see docs/adrs/root-access.md.
export async function handler(event: CdkCustomResourceEvent): Promise<CdkCustomResourceResponse> {
  if (event.RequestType === 'Delete') {
    return {};
  }

  const { ManagementAccountId: managementAccountId, Partition: partition } = parseResourceProperties(Properties, event);
  const accountIds = (await listActiveAccountIds()).filter((id) => id !== managementAccountId);
  console.log(`Removing root credentials from ${accountIds.length} member accounts`);

  const failures: string[] = [];
  const queue = [...accountIds];
  await Promise.all(
    Array.from({ length: ACCOUNT_CONCURRENCY }, async () => {
      for (let accountId = queue.shift(); accountId; accountId = queue.shift()) {
        try {
          await removeRootCredentials(accountId, partition);
        } catch (e) {
          console.error(`${accountId}: failed: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
          failures.push(accountId);
        }
      }
    }),
  );

  if (failures.length > 0) {
    throw new Error(`Root credentials removal failed for accounts ${failures.sort().join(', ')}, see the function logs`);
  }

  return { PhysicalResourceId: PHYSICAL_RESOURCE_ID };
}

async function listActiveAccountIds(): Promise<string[]> {
  const ids: string[] = [];
  for await (const page of paginateListAccounts({ client: new OrganizationsClient({ region: 'us-east-1' }) }, {})) {
    for (const account of page.Accounts ?? []) {
      if (account.State === AccountState.ACTIVE && account.Id) {
        ids.push(account.Id);
      }
    }
  }
  return ids;
}

async function removeRootCredentials(accountId: string, partition: string) {
  const present = await auditRootCredentials(await rootSession(accountId, partition, AUDIT_TASK_POLICY));
  const summary = describe(present);
  if (!summary) {
    console.log(`${accountId}: no root credentials`);
    return;
  }

  const iam = await rootSession(accountId, partition, DELETE_TASK_POLICY);
  for (const AccessKeyId of present.accessKeyIds) {
    await ignoreMissing(() => throttlingBackOff(() => iam.send(new DeleteAccessKeyCommand({ AccessKeyId }))));
  }
  for (const CertificateId of present.signingCertificateIds) {
    await ignoreMissing(() => throttlingBackOff(() => iam.send(new DeleteSigningCertificateCommand({ CertificateId }))));
  }
  // IAMDeleteRootUserCredentials does not allow iam:DeleteVirtualMFADevice; a deactivated device is no root credential.
  for (const SerialNumber of present.mfaSerialNumbers) {
    await ignoreMissing(() => throttlingBackOff(() => iam.send(new DeactivateMFADeviceCommand({ SerialNumber }))));
  }
  if (present.loginProfile) {
    await ignoreMissing(() => throttlingBackOff(() => iam.send(new DeleteLoginProfileCommand({}))));
  }

  console.log(`${accountId}: removed ${summary}`);
}

// Requests without UserName act on the root user of the session's account.
export async function auditRootCredentials(iam: IAMClient): Promise<RootCredentials> {
  const loginProfile = await throttlingBackOff(() => iam.send(new GetLoginProfileCommand({}))).then(
    () => true,
    (e) => {
      if (e instanceof NoSuchEntityException) return false;
      throw e;
    },
  );

  const accessKeyIds: string[] = [];
  for await (const page of paginateListAccessKeys({ client: iam }, {})) {
    accessKeyIds.push(...(page.AccessKeyMetadata ?? []).flatMap((key) => (key.AccessKeyId ? [key.AccessKeyId] : [])));
  }
  const signingCertificateIds: string[] = [];
  for await (const page of paginateListSigningCertificates({ client: iam }, {})) {
    signingCertificateIds.push(
      ...(page.Certificates ?? []).flatMap((certificate) => (certificate.CertificateId ? [certificate.CertificateId] : [])),
    );
  }
  const mfaSerialNumbers: string[] = [];
  for await (const page of paginateListMFADevices({ client: iam }, {})) {
    mfaSerialNumbers.push(...(page.MFADevices ?? []).flatMap((device) => (device.SerialNumber ? [device.SerialNumber] : [])));
  }

  return { loginProfile, accessKeyIds, signingCertificateIds, mfaSerialNumbers };
}

// Counts only: identifiers of root credentials stay out of the logs.
function describe(credentials: RootCredentials): string {
  return [
    credentials.loginProfile ? 'password' : '',
    credentials.accessKeyIds.length ? `${credentials.accessKeyIds.length} access key(s)` : '',
    credentials.signingCertificateIds.length ? `${credentials.signingCertificateIds.length} signing certificate(s)` : '',
    credentials.mfaSerialNumbers.length ? `${credentials.mfaSerialNumbers.length} MFA device(s)` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

// AssumeRoot has no global endpoint, so the client keeps the function's regional STS endpoint. Retried beyond
// throttling because root sessions can be refused for a short while after centralized root access is enabled.
async function rootSession(accountId: string, partition: string, taskPolicy: string): Promise<IAMClient> {
  const { Credentials } = await backOff(
    () =>
      new STSClient({}).send(
        new AssumeRootCommand({
          TargetPrincipal: accountId,
          TaskPolicyArn: { arn: `arn:${partition}:iam::aws:policy/root-task/${taskPolicy}` },
          DurationSeconds: 900,
        }),
      ),
    { startingDelay: 2000, maxDelay: 30000, numOfAttempts: 6, jitter: 'full' },
  );
  if (!Credentials?.AccessKeyId || !Credentials.SecretAccessKey || !Credentials.SessionToken) {
    throw new Error('AssumeRoot returned no credentials');
  }

  return new IAMClient({
    credentials: {
      accessKeyId: Credentials.AccessKeyId,
      secretAccessKey: Credentials.SecretAccessKey,
      sessionToken: Credentials.SessionToken,
    },
  });
}

async function ignoreMissing(request: () => Promise<unknown>) {
  try {
    await request();
  } catch (e) {
    if (!(e instanceof NoSuchEntityException)) throw e;
  }
}
