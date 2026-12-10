import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const template = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'stacks', 'rootmail-ses-receive-stackset.yaml'), 'utf8');

function inlineSource(resource: string): string {
  const marker = 'ZipFile: !Sub |';
  const body = template.slice(template.indexOf(`  ${resource}:\n`));
  const start = body.indexOf('\n', body.indexOf(marker)) + 1;
  const lines = body.slice(start).split('\n');
  const indent = lines[0].length - lines[0].trimStart().length;
  const end = lines.findIndex((line) => line.trim() !== '' && line.length - line.trimStart().length < indent);
  return lines
    .slice(0, end === -1 ? undefined : end)
    .map((line) => line.slice(indent))
    .join('\n')
    .replaceAll('${AWS::Region}', 'eu-west-1')
    .replaceAll('${EmailBucketArn}', 'arn:aws:s3:::bucket')
    .replaceAll('${EmailBucket}', 'bucket');
}

const driver = `
import json, sys, types
from unittest.mock import MagicMock

inp = json.loads(sys.stdin.read())
s3, ssm = MagicMock(), MagicMock()
s3.get_object.return_value = {'Body': MagicMock(read=lambda: inp['raw'].encode())}
boto3 = types.ModuleType('boto3')
boto3.client = lambda name, **kw: s3 if name == 's3' else ssm
sys.modules['boto3'] = boto3

ns = {}
exec(inp['source'], ns)
ns['handler'](inp['event'], None)
print(json.dumps({'ops_items': [c.kwargs['Title'] for c in ssm.create_ops_item.call_args_list]}))
`;

function run(from: string, subject: string): { opsItems: string[]; stdout: string } {
  const raw = `From: ${from}\nTo: root+abc@aws.example.com\nSubject: ${subject}\nContent-Type: text/plain\n\nbody\n`;
  const verdict = { status: 'PASS' };
  const event = {
    Records: [
      {
        ses: {
          mail: { messageId: 'msg-1', destination: ['root+abc@aws.example.com'] },
          receipt: { dkimVerdict: verdict, spamVerdict: verdict, spfVerdict: verdict, virusVerdict: verdict },
        },
      },
    ],
  };
  const result = spawnSync('python3', ['-I', '-c', driver], {
    input: JSON.stringify({ raw, event, source: inlineSource('OpsSantaFunction') }),
    encoding: 'utf8',
  });
  expect(result.status, result.stderr).toBe(0);
  const lines = result.stdout.trim().split('\n');
  return { opsItems: JSON.parse(lines[lines.length - 1]).ops_items, stdout: result.stdout };
}

describe('OpsSanta mail processor', () => {
  test('skips Control Tower compliance-change notifications from SNS', () => {
    const { opsItems, stdout } = run('AWS Notifications <no-reply@sns.amazonaws.com>', 'Config Rules Compliance Change');
    expect(opsItems).toEqual([]);
    expect(stdout.match(/ops santa item skipped/g)).toHaveLength(1);
  });

  test('skips when the subject only contains the pattern', () => {
    const { opsItems } = run('no-reply@sns.amazonaws.com', 'ALARM: Config Rules Compliance Change in eu-west-1');
    expect(opsItems).toEqual([]);
  });

  test('creates an OpsItem for the same subject from another sender', () => {
    const { opsItems } = run('someone@example.com', 'Config Rules Compliance Change');
    expect(opsItems).toEqual(['Config Rules Compliance Change']);
  });

  test('creates an OpsItem for other SNS mails', () => {
    const { opsItems } = run('no-reply@sns.amazonaws.com', 'AWS Notification Message');
    expect(opsItems).toEqual(['AWS Notification Message']);
  });

  test('creates an OpsItem for an account-closure mail', () => {
    const { opsItems } = run('Amazon Web Services <no-reply-aws@amazon.com>', 'Your AWS account is suspended');
    expect(opsItems).toEqual(['Your AWS account is suspended']);
  });

  test('logs message ids but no mail addresses', () => {
    const { stdout } = run('someone@example.com', 'Some subject');
    expect(stdout).toContain('msg-1');
    expect(stdout).not.toContain('@');
  });
});

const activationDriver = `
import json, sys, types
from unittest.mock import MagicMock

inp = json.loads(sys.stdin.read())
ses = MagicMock()
ses.create_receipt_rule_set.side_effect = Exception('boom')
boto3 = types.ModuleType('boto3')
boto3.client = lambda name, **kw: ses
sys.modules['boto3'] = boto3
cfnresponse = types.ModuleType('cfnresponse')
cfnresponse.SUCCESS, cfnresponse.FAILED = 'SUCCESS', 'FAILED'
sent = []
cfnresponse.send = lambda event, context, status, data, *args: sent.append(status)
sys.modules['cfnresponse'] = cfnresponse

ns = {}
exec(inp['source'], ns)
ns['handler'](inp['event'], None)
print(json.dumps({'sent': sent}))
`;

describe('SES receipt rule set activation', () => {
  test('logs identifiers but not the event on failure', () => {
    const event = {
      RequestType: 'Create',
      RequestId: 'request-1',
      LogicalResourceId: 'SESReceiptRuleSetActivation',
      ResponseURL: 'https://cloudformation-custom-resource-response.example.com/presigned?X-Amz-Signature=secret',
      ResourceProperties: { ServiceToken: 'arn:aws:lambda:eu-west-1:111122223333:function:fn' },
    };
    const source = inlineSource('SESReceiptRuleSetActivationCustomResource')
      .replaceAll('${Subdomain}', 'aws')
      .replaceAll('${Domain}', 'example.com')
      .replaceAll('${!OpsSantaFunction.Arn}', 'arn:aws:lambda:eu-west-1:111122223333:function:ops-santa');
    const result = spawnSync('python3', ['-I', '-c', activationDriver], {
      input: JSON.stringify({ event, source }),
      encoding: 'utf8',
    });
    expect(result.status, result.stderr).toBe(0);
    const lines = result.stdout.trim().split('\n');
    expect(JSON.parse(lines[lines.length - 1]).sent).toEqual(['FAILED']);
    expect(result.stdout).toContain('request-1');
    expect(result.stdout).not.toContain('X-Amz-Signature');
  });
});
