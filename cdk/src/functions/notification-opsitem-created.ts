import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import type { Context, EventBridgeEvent } from 'aws-lambda';

const snsClient = new SNSClient();

// CloudTrail record of an ssm:CreateOpsItem call, matched by the NotificationOpsItemCreated rule.
interface CreateOpsItemCall {
  requestParameters: { title: string; description: string };
  responseElements: { opsItemId: string };
}

export async function handler(event: EventBridgeEvent<'AWS API Call via CloudTrail', CreateOpsItemCall>, _context: Context) {
  const region = process.env.AWS_REGION;
  const responseElements = event.detail.responseElements;
  const id = responseElements.opsItemId;
  const requestParameters = event.detail.requestParameters;
  const desc = requestParameters.description;
  const title = requestParameters.title;
  const url = `https://${region}.console.aws.amazon.com/systems-manager/opsitems/${id}`;
  const topicARN = process.env.TOPIC_ARN;

  console.log({
    event,
    requestParameters,
    responseElements,
    level: 'info',
    msg: 'Publishing new ops item event from CloudTrail to SNS',
    desc,
    title,
    url,
  });

  const messageTitle = `New OpsItem: ${title}`;
  const messageBody = `${desc}\n\n${url}`;

  await snsClient.send(
    new PublishCommand({
      Message: messageBody,
      // `Subject` is limited to 100 characters (source: https://docs.aws.amazon.com/sns/latest/api/API_Publish.html)
      Subject: messageTitle.length > 100 ? `${messageTitle.substring(0, 97)}...` : messageTitle,
      TopicArn: topicARN,
    }),
  );
}
