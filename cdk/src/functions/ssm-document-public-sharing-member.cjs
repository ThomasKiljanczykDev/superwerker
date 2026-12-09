// Inlined into the stackset template as ZipFile source, so it must stay dependency-free CommonJS
// (runtime-provided AWS SDK only) and below the 4 KB ZipFile limit.
const { SSMClient, UpdateServiceSettingCommand } = require('@aws-sdk/client-ssm');

const SETTING_ID = '/ssm/documents/console/public-sharing-permission';

const ssm = new SSMClient();

// cfn-response relies on context.done, which Node.js 24+ handlers no longer get.
async function respond(event, context, status, reason) {
  const response = await fetch(event.ResponseURL, {
    method: 'PUT',
    headers: { 'content-type': '' },
    body: JSON.stringify({
      Status: status,
      Reason: reason || `See CloudWatch log stream ${context.logStreamName}`,
      PhysicalResourceId: event.PhysicalResourceId || SETTING_ID,
      StackId: event.StackId,
      RequestId: event.RequestId,
      LogicalResourceId: event.LogicalResourceId,
    }),
  });
  if (!response.ok) {
    throw new Error(`CloudFormation response failed with HTTP ${response.status}`);
  }
}

// Delete keeps the setting: blocking public sharing is harmless to leave in place.
exports.handler = async (event, context) => {
  try {
    if (event.RequestType !== 'Delete') {
      await ssm.send(new UpdateServiceSettingCommand({ SettingId: SETTING_ID, SettingValue: 'Disable' }));
    }
  } catch (e) {
    console.error(e);
    await respond(event, context, 'FAILED', String(e).slice(0, 1000));
    return;
  }
  await respond(event, context, 'SUCCESS');
};
