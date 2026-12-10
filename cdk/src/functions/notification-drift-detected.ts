import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import type { Context, EventBridgeEvent } from 'aws-lambda';

const snsClient = new SNSClient();

// Control Tower >= 4.0 drift event: https://docs.aws.amazon.com/controltower/latest/userguide/governance-drift.html#eventbridge-creation
// The other detail fields depend on driftType (accountId, organizationalUnitId, policyId, controlId, ...).
export interface DriftDetected {
  message?: string;
  driftType?: string;
  remediationStep?: string;
  [field: string]: unknown;
}

export async function handler(event: EventBridgeEvent<'Drift Detected', DriftDetected>, _context: Context) {
  const { message, driftType = 'UNKNOWN', remediationStep, ...fields } = event.detail;

  // message can contain account email addresses; log identifiers only.
  console.log({
    level: 'info',
    msg: 'Publishing Control Tower drift event to SNS',
    eventId: event.id,
    driftType,
  });

  const details = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  const url = `https://${event.region}.console.aws.amazon.com/controltower/home?region=${event.region}`;
  const messageBody = [
    message ?? `AWS Control Tower detected drift of type ${driftType}.`,
    ...(remediationStep ? [`Remediation: ${remediationStep}`] : []),
    [`driftType: ${driftType}`, ...details].join('\n'),
    url,
  ].join('\n\n');
  const subject = `Control Tower drift detected: ${driftType}`;

  await snsClient.send(
    new PublishCommand({
      Message: messageBody,
      // `Subject` is limited to 100 characters (source: https://docs.aws.amazon.com/sns/latest/api/API_Publish.html)
      Subject: subject.length > 100 ? `${subject.substring(0, 97)}...` : subject,
      TopicArn: process.env.TOPIC_ARN,
    }),
  );
}
