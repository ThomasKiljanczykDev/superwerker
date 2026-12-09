import {
  assetsByName,
  buildHashMap,
  diffTemplate,
  failureReason,
  fileSetDiff,
  normaliseTrace,
  runtimes,
  type Finding,
  type Template,
} from '../src/scripts/cdk-out-diff';

const OLD_FN = 'a'.repeat(64);
const NEW_FN = 'b'.repeat(64);
const OLD_NESTED = 'c'.repeat(64);
const NEW_NESTED = 'd'.repeat(64);

const fn = (hash: string, runtime = 'nodejs26.x') => ({
  Type: 'AWS::Lambda::Function',
  Properties: { Code: { S3Bucket: 'bucket', S3Key: `0.0.0-ci/${hash}.zip` }, Handler: 'index.handler', Runtime: runtime },
  Metadata: { 'aws:cdk:path': 'Stack/Fn/Resource', 'aws:asset:path': `asset.${hash}` },
});

const nested = (hash: string) => ({
  Type: 'AWS::CloudFormation::Stack',
  Properties: { TemplateURL: { 'Fn::Join': ['', ['https://s3.', { Ref: 'AWS::Region' }, `/bucket/0.0.0-ci/${hash}.json`]] } },
});

const email = (name: string) => ({
  Type: 'Custom::GenerateEmailAddress',
  Properties: { ServiceToken: { 'Fn::GetAtt': ['Provider', 'Arn'] }, Domain: 'example.com', Name: name },
  Metadata: { 'aws:cdk:path': 'Stack/GeneratedAuditAWSAccountEmail/Resource/Default' },
});

const template = (resources: Template['Resources'], extra: Record<string, unknown> = {}): Template => ({ Resources: resources, ...extra });

const hashMap = new Map([
  [OLD_FN, NEW_FN],
  [OLD_NESTED, NEW_NESTED],
]);

const policy = { allow: [], allowRuntimeChange: false };

const summary = (findings: Finding[]) => findings.map((f) => `${f.kind} ${f.renamedFrom ? `${f.renamedFrom}->` : ''}${f.id}`);

describe('diffTemplate', () => {
  it('reports nothing for identical templates', () => {
    const t = template({ Fn: fn(OLD_FN), Child: nested(OLD_NESTED) });
    expect(diffTemplate('Stack.template.json', t, structuredClone(t), new Map())).toEqual([]);
  });

  it('classifies remapped S3Key and cascaded TemplateURL hashes as asset-only', () => {
    const findings = diffTemplate(
      'Stack.template.json',
      template({ Fn: fn(OLD_FN), Child: nested(OLD_NESTED) }),
      template({ Fn: fn(NEW_FN), Child: nested(NEW_NESTED) }),
      hashMap,
    );
    expect(summary(findings)).toEqual(['asset-only Child', 'asset-only Fn']);
    expect(findings.map((f) => failureReason(f, policy))).toEqual([undefined, undefined]);
  });

  it('reports an unmapped hash as a property change', () => {
    const findings = diffTemplate('Stack.template.json', template({ Fn: fn(OLD_FN) }), template({ Fn: fn(NEW_FN) }), new Map());
    expect(summary(findings)).toEqual(['property Fn']);
    expect(findings[0]?.changes.map((c) => c.path)).toEqual(['Metadata.aws:asset:path', 'Properties.Code.S3Key']);
  });

  it('fails a property change unless --allow matches the logical ID', () => {
    const before = template({ Topic: { Type: 'AWS::SNS::Topic', Properties: { DisplayName: 'a' } } });
    const after = template({ Topic: { Type: 'AWS::SNS::Topic', Properties: { DisplayName: 'b' } } });
    const [finding] = diffTemplate('StackChildABCD1234.nested.template.json', before, after, new Map());
    expect(finding).toMatchObject({ kind: 'property', changes: [{ path: 'Properties.DisplayName', before: 'a', after: 'b' }] });
    if (!finding) throw new Error('missing finding');
    expect(failureReason(finding, policy)).toMatch(/unexpected property/);
    expect(failureReason(finding, { ...policy, allow: ['Topic'] })).toBeUndefined();
    expect(failureReason(finding, { ...policy, allow: ['StackChild*:Top*'] })).toBeUndefined();
    expect(failureReason(finding, { ...policy, allow: ['Other:Topic'] })).toMatch(/unexpected/);
  });

  it('accepts metadata-only changes', () => {
    const after = fn(OLD_FN);
    after.Metadata['aws:cdk:path'] = 'Stack/Renamed/Resource';
    const [finding] = diffTemplate('Stack.template.json', template({ Fn: fn(OLD_FN) }), template({ Fn: after }), new Map());
    expect(finding?.kind).toBe('metadata');
    if (!finding) throw new Error('missing finding');
    expect(failureReason(finding, policy)).toBeUndefined();
  });

  it('pairs a removed and an added resource with the same construct path as a logical ID change', () => {
    const findings = diffTemplate('Stack.template.json', template({ FnAAAA: fn(OLD_FN) }), template({ FnBBBB: fn(OLD_FN) }), new Map());
    expect(summary(findings)).toEqual(['logical-id FnAAAA->FnBBBB']);
  });

  it('reports added and removed resources of different types', () => {
    const findings = diffTemplate(
      'Stack.template.json',
      template({ Old: { Type: 'AWS::SNS::Topic' } }),
      template({ New: { Type: 'AWS::SQS::Queue' } }),
      new Map(),
    );
    expect(summary(findings)).toEqual(['added New', 'removed Old']);
  });

  it('ignores CDKMetadata and its condition', () => {
    const cdkMetadata = (analytics: string) => ({ Type: 'AWS::CDK::Metadata', Properties: { Analytics: analytics } });
    const findings = diffTemplate(
      'Stack.template.json',
      template({ CDKMetadata: cdkMetadata('v2:1') }, { Conditions: { CDKMetadataAvailable: { 'Fn::Or': [1] } } }),
      template({ CDKMetadata: cdkMetadata('v2:2') }, { Conditions: { CDKMetadataAvailable: { 'Fn::Or': [2] } } }),
      new Map(),
    );
    expect(findings).toEqual([]);
  });

  it('reports changes in other template sections', () => {
    const findings = diffTemplate(
      'Stack.template.json',
      template({}, { Parameters: { Domain: { Type: 'String' } } }),
      template({}, { Parameters: { Domain: { Type: 'String', Default: 'x' } } }),
      new Map(),
    );
    expect(findings).toMatchObject([{ kind: 'section', id: 'Parameters', changes: [{ path: 'Parameters.Domain.Default' }] }]);
  });
});

describe('protected resources', () => {
  it('fails any change to a generated email custom resource, even with --allow', () => {
    const [finding] = diffTemplate(
      'SuperwerkerStack.template.json',
      template({ GeneratedAuditAWSAccountEmail426CA952: email('Audit') }),
      template({ GeneratedAuditAWSAccountEmail426CA952: email('Audit2') }),
      new Map(),
    );
    if (!finding) throw new Error('missing finding');
    expect(failureReason(finding, { allow: ['*'], allowRuntimeChange: true })).toMatch(/^protected/);
  });

  it('fails a logical ID change of a generated email custom resource', () => {
    const [finding] = diffTemplate(
      'SuperwerkerStack.template.json',
      template({ GeneratedAuditAWSAccountEmail426CA952: email('Audit') }),
      template({ GeneratedAuditAWSAccountEmail00000000: email('Audit') }),
      new Map(),
    );
    expect(finding?.kind).toBe('logical-id');
    if (!finding) throw new Error('missing finding');
    expect(failureReason(finding, { allow: ['*'], allowRuntimeChange: true })).toMatch(/^protected/);
  });

  it('fails a runtime change unless --allow-runtime-change and --allow are both given', () => {
    const [finding] = diffTemplate(
      'Stack.template.json',
      template({ Fn: fn(OLD_FN) }),
      template({ Fn: fn(OLD_FN, 'nodejs24.x') }),
      new Map(),
    );
    if (!finding) throw new Error('missing finding');
    expect(failureReason(finding, { allow: ['Fn'], allowRuntimeChange: false })).toMatch(/runtime/);
    expect(failureReason(finding, { allow: [], allowRuntimeChange: true })).toMatch(/unexpected property/);
    expect(failureReason(finding, { allow: ['Fn'], allowRuntimeChange: true })).toBeUndefined();
  });

  it('finds runtimes inside inline template strings', () => {
    expect(runtimes({ TemplateBody: 'Runtime: python3.14\n  Runtime: nodejs26.x' })).toEqual(['nodejs26.x', 'python3.14']);
  });
});

describe('buildHashMap', () => {
  it('maps hashes of assets with the same display name', () => {
    const before = assetsByName({ files: { [OLD_FN]: { displayName: 'Fn/Code', source: { path: `asset.${OLD_FN}`, packaging: 'zip' } } } });
    const after = assetsByName({ files: { [NEW_FN]: { displayName: 'Fn/Code', source: { path: `asset.${NEW_FN}`, packaging: 'zip' } } } });
    expect([...buildHashMap(before, after)]).toEqual([[OLD_FN, NEW_FN]]);
  });

  it('leaves a hash unmapped when assets that shared it now differ', () => {
    const before = assetsByName({
      files: { [OLD_FN]: { displayName: 'A/Code', source: {} }, [`${OLD_FN}x`]: { displayName: 'B/Code', source: {} } },
    });
    before.set('B/Code', { hash: OLD_FN });
    const after = assetsByName({
      files: { [NEW_FN]: { displayName: 'A/Code', source: {} }, [OLD_NESTED]: { displayName: 'B/Code', source: {} } },
    });
    expect(buildHashMap(before, after).size).toBe(0);
  });
});

describe('normaliseTrace', () => {
  it('replaces checkout roots and source positions', () => {
    const text = '"at <anonymous> (/tmp/wt/cdk/src/index.ts:23:26)", "/repo/cdk/src/stacks/x.ts:5"';
    expect(normaliseTrace(text, ['/tmp/wt', '/repo'])).toBe(
      '"at <anonymous> (<ROOT>/cdk/src/index.ts:L:C)", "<ROOT>/cdk/src/stacks/x.ts:L:C"',
    );
  });
});

describe('fileSetDiff', () => {
  it('lists added, removed and changed files', () => {
    const before = new Map([
      ['index.js', '1'],
      ['old.js', '2'],
    ]);
    const after = new Map([
      ['index.js', '3'],
      ['new.js', '4'],
    ]);
    expect(fileSetDiff(before, after)).toEqual({ added: ['new.js'], removed: ['old.js'], changed: ['index.js'] });
  });
});
