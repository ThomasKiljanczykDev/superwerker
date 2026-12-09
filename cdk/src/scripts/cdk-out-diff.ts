import * as z from 'zod/mini';

export const Template = z.looseObject({
  Resources: z.optional(z.record(z.string(), z.looseObject({ Type: z.string() }))),
});
export type Template = z.infer<typeof Template>;

export const AssetManifest = z.object({
  files: z.optional(
    z.record(
      z.string(),
      z.object({
        displayName: z.optional(z.string()),
        source: z.object({ path: z.optional(z.string()), packaging: z.optional(z.string()) }),
      }),
    ),
  ),
});
export type AssetManifest = z.infer<typeof AssetManifest>;

export const CloudManifest = z.object({
  artifacts: z.optional(
    z.record(z.string(), z.object({ type: z.string(), properties: z.optional(z.object({ file: z.optional(z.string()) })) })),
  ),
});

// Update on these regenerates the account emails, see cdk/src/functions/generate-mail-address.ts.
export const PROTECTED_LOGICAL_IDS = ['GeneratedAuditAWSAccountEmail426CA952', 'GeneratedLogArchiveAWSAccountEmail92CF255B'];

export type FindingKind =
  'template-added' | 'template-removed' | 'added' | 'removed' | 'logical-id' | 'property' | 'section' | 'metadata' | 'asset-only';

export interface PathChange {
  path: string;
  before: unknown;
  after: unknown;
}

export interface Finding {
  template: string;
  kind: FindingKind;
  id: string;
  type?: string;
  renamedFrom?: string;
  changes: PathChange[];
  protectedReasons: string[];
}

export interface Asset {
  hash: string;
  path?: string;
  packaging?: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeys(value[k])]),
    );
  }
  return value;
}

/** Keys assets by display name (stable across hash changes), falling back to the source path. */
export function assetsByName(manifest: AssetManifest): Map<string, Asset> {
  const out = new Map<string, Asset>();
  for (const [hash, entry] of Object.entries(manifest.files ?? {})) {
    out.set(entry.displayName ?? entry.source.path ?? hash, { hash, path: entry.source.path, packaging: entry.source.packaging });
  }
  return out;
}

/**
 * Maps each baseline asset hash to the current hash of the asset with the same name. A baseline hash
 * shared by assets that now have different hashes is ambiguous and left unmapped.
 */
export function buildHashMap(before: Map<string, Asset>, after: Map<string, Asset>): Map<string, string> {
  const candidates = new Map<string, Set<string>>();
  for (const [name, asset] of before) {
    const current = after.get(name);
    if (!current) continue;
    const set = candidates.get(asset.hash) ?? new Set<string>();
    set.add(current.hash);
    candidates.set(asset.hash, set);
  }
  const map = new Map<string, string>();
  for (const [from, targets] of candidates) {
    const [to] = targets;
    if (targets.size === 1 && to !== undefined && to !== from) map.set(from, to);
  }
  return map;
}

export function remapHashes(value: unknown, map: Map<string, string>): unknown {
  if (map.size === 0) return value;
  if (typeof value === 'string') return value.replace(/[0-9a-f]{64}/g, (h) => map.get(h) ?? h);
  if (Array.isArray(value)) return value.map((v) => remapHashes(v, map));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remapHashes(v, map)]));
  return value;
}

/** Drops the CDKMetadata resource and its condition: version reporting changes them on every CDK upgrade. */
export function normaliseTemplate(template: Template): Template {
  const resources = Object.fromEntries(Object.entries(template.Resources ?? {}).filter(([, r]) => r.Type !== 'AWS::CDK::Metadata'));
  const out: Template = { ...template, Resources: resources };
  const conditions = template.Conditions;
  if (isRecord(conditions) && 'CDKMetadataAvailable' in conditions) {
    const rest = Object.fromEntries(Object.entries(conditions).filter(([k]) => k !== 'CDKMetadataAvailable'));
    if (Object.keys(rest).length > 0) out.Conditions = rest;
    else delete out.Conditions;
  }
  return out;
}

/** Replaces checkout roots and `file.ts:line:col` positions in metadata.json and validation-report.json. */
export function normaliseTrace(text: string, roots: string[]): string {
  let out = text;
  for (const root of [...roots].sort((a, b) => b.length - a.length)) {
    if (root) out = out.split(root).join('<ROOT>');
  }
  return out.replace(/(\.[cm]?[jt]sx?):\d+(?::\d+)?/g, '$1:L:C');
}

export function diffValues(before: unknown, after: unknown, path = ''): PathChange[] {
  if (canonical(before) === canonical(after)) return [];
  if (isRecord(before) && isRecord(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    return keys.flatMap((k) => diffValues(before[k], after[k], path ? `${path}.${k}` : k));
  }
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    return before.flatMap((v, i) => diffValues(v, after[i], `${path}[${i}]`));
  }
  return [{ path, before, after }];
}

const RUNTIME = /\b(?:nodejs\d+\.x|python\d+\.\d+|java\d+|dotnet\d+|ruby\d+\.\d+|provided(?:\.al2(?:023)?)?)\b/g;

/** Runtime identifiers anywhere in a resource, including inline templates such as StackSet bodies. */
export function runtimes(value: unknown): string[] {
  return [...canonical(value).matchAll(RUNTIME)].map((m) => m[0]).sort();
}

function cdkPath(resource: Record<string, unknown>): string | undefined {
  const metadata = resource.Metadata;
  const p = isRecord(metadata) ? metadata['aws:cdk:path'] : undefined;
  return typeof p === 'string' ? p : undefined;
}

function protectedReasons(id: string, before: unknown, after: unknown): string[] {
  const reasons: string[] = [];
  if (PROTECTED_LOGICAL_IDS.includes(id)) reasons.push('generated-email');
  if (before !== undefined && after !== undefined && canonical(runtimes(before)) !== canonical(runtimes(after))) {
    reasons.push('runtime');
  }
  return reasons;
}

/**
 * Compares two templates of the same name. `hashMap` maps baseline asset hashes to current ones, so a
 * resource whose only difference is an asset hash (S3Key, TemplateURL, aws:asset:path) counts as asset-only.
 */
export function diffTemplate(name: string, beforeRaw: Template, afterRaw: Template, hashMap: Map<string, string>): Finding[] {
  const before = normaliseTemplate(beforeRaw);
  const after = normaliseTemplate(afterRaw);
  const remapped = Template.parse(remapHashes(before, hashMap));
  const findings: Finding[] = [];

  const rb = remapped.Resources ?? {};
  const raw = before.Resources ?? {};
  const ra = after.Resources ?? {};
  const removed = Object.keys(rb).filter((id) => !(id in ra));
  const added = Object.keys(ra).filter((id) => !(id in rb));

  for (const oldId of [...removed]) {
    const old = rb[oldId];
    if (!old) continue;
    const newId = added.find((id) => {
      const candidate = ra[id];
      if (!candidate || candidate.Type !== old.Type) return false;
      const samePath = cdkPath(old) !== undefined && cdkPath(old) === cdkPath(candidate);
      return samePath || canonical(old.Properties) === canonical(candidate.Properties);
    });
    if (newId === undefined) continue;
    removed.splice(removed.indexOf(oldId), 1);
    added.splice(added.indexOf(newId), 1);
    findings.push({
      template: name,
      kind: 'logical-id',
      id: newId,
      renamedFrom: oldId,
      type: old.Type,
      changes: diffValues(old, ra[newId]),
      protectedReasons: [...new Set([...protectedReasons(oldId, old, ra[newId]), ...protectedReasons(newId, old, ra[newId])])],
    });
  }
  for (const id of removed) {
    findings.push({
      template: name,
      kind: 'removed',
      id,
      type: rb[id]?.Type,
      changes: [],
      protectedReasons: protectedReasons(id, undefined, undefined),
    });
  }
  for (const id of added) {
    findings.push({
      template: name,
      kind: 'added',
      id,
      type: ra[id]?.Type,
      changes: [],
      protectedReasons: protectedReasons(id, undefined, undefined),
    });
  }

  for (const id of Object.keys(ra).filter((k) => k in rb)) {
    const a = ra[id];
    if (canonical(raw[id]) === canonical(a)) continue;
    const changes = diffValues(rb[id], a);
    const kind: FindingKind =
      changes.length === 0 ? 'asset-only' : changes.every((c) => c.path.startsWith('Metadata')) ? 'metadata' : 'property';
    findings.push({ template: name, kind, id, type: a?.Type, changes, protectedReasons: protectedReasons(id, rb[id], a) });
  }

  for (const section of [...new Set([...Object.keys(remapped), ...Object.keys(after)])].sort()) {
    if (section === 'Resources') continue;
    const changes = diffValues(remapped[section], after[section], section);
    if (changes.length === 0) continue;
    findings.push({ template: name, kind: section === 'Metadata' ? 'metadata' : 'section', id: section, changes, protectedReasons: [] });
  }

  return findings.sort((x, y) => x.id.localeCompare(y.id));
}

export function templateStem(file: string): string {
  return file.replace(/(\.nested)?\.template\.json$/, '');
}

export interface Policy {
  allow: string[];
  allowRuntimeChange: boolean;
}

function globToRegExp(glob: string): RegExp {
  return new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
}

function allowed(finding: Finding, patterns: string[]): boolean {
  const stem = templateStem(finding.template);
  const ids = [finding.id, finding.renamedFrom].filter((v): v is string => v !== undefined);
  return patterns.some((p) => {
    const re = globToRegExp(p);
    return ids.some((id) => re.test(id) || re.test(`${stem}:${id}`));
  });
}

const ALWAYS_ACCEPTED: FindingKind[] = ['asset-only', 'metadata'];

/** Returns why a finding fails the comparison, or undefined when it is accepted. */
export function failureReason(finding: Finding, policy: Policy): string | undefined {
  if (finding.protectedReasons.includes('generated-email')) {
    return 'protected: a change to this custom resource regenerates the account email';
  }
  if (finding.protectedReasons.includes('runtime') && !policy.allowRuntimeChange) {
    return 'protected: Lambda runtime change (--allow-runtime-change)';
  }
  if (ALWAYS_ACCEPTED.includes(finding.kind) || allowed(finding, policy.allow)) return undefined;
  return `unexpected ${finding.kind} change (--allow)`;
}

export function fileSetDiff(before: Map<string, string>, after: Map<string, string>) {
  return {
    added: [...after.keys()].filter((f) => !before.has(f)).sort(),
    removed: [...before.keys()].filter((f) => !after.has(f)).sort(),
    changed: [...after.keys()].filter((f) => before.has(f) && before.get(f) !== after.get(f)).sort(),
  };
}

export function preview(value: unknown, max = 160): string {
  if (value === undefined) return '(absent)';
  const text = canonical(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
