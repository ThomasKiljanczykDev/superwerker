import { execFileSync, spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { devNull, tmpdir } from 'os';
import * as path from 'path';
import { parseArgs } from 'util';
import { deflateRawSync } from 'zlib';

import * as z from 'zod/mini';

import {
  AssetManifest,
  assetsByName,
  buildHashMap,
  CloudManifest,
  diffTemplate,
  diffValues,
  failureReason,
  fileSetDiff,
  normaliseTrace,
  preview,
  remapHashes,
  Template,
  templateStem,
  type Asset,
  type Finding,
} from './cdk-out-diff';

const HELP = `Usage: pnpm compare [options]

Synthesizes the CDK apps at a git ref and in the working tree, then compares the cloud assemblies:
templates per resource, Lambda asset contents and sizes, and metadata.json/validation-report.json.

The baseline is synthesized in a temporary git worktree and cached in .cache/baseline/<sha>/<app>/.
The working tree is synthesized into each app's cdk.out/.

Options:
  --base <ref>            Git ref of the baseline. Default: fork/main
  --merge-base            Use the merge-base of HEAD and --base as the baseline
  --app <name>            cdk or cleanup. Repeatable. Default: both
  --allow <pattern>       Accept non-asset changes of matching resources. Pattern: <LogicalId> or
                          <template>:<LogicalId>, where <template> is the file name without
                          .template.json or .nested.template.json, and * matches any text. Repeatable
  --allow-runtime-change  Accept Lambda runtime changes
  --skip-synth            Compare the existing cdk.out of the working tree
  --rebuild-baseline      Synthesize the baseline even when it is cached
  -h, --help              Show this help

Accepted without flags: asset-only changes (asset hashes in S3Key, TemplateURL, aws:asset:path),
resource Metadata changes, CDKMetadata, and differences in metadata.json/validation-report.json.
Never accepted: any change to GeneratedAuditAWSAccountEmail426CA952 or GeneratedLogArchiveAWSAccountEmail92CF255B.

Exit status: 0 no unaccepted changes, 1 unaccepted or protected changes, 2 error.
`;

interface App {
  name: string;
  dir: string;
  env: Record<string, string>;
}

const APPS: App[] = [
  {
    name: 'cdk',
    dir: 'cdk',
    env: { SUPERWERKER_VERSION: '0.0.0-ci', SUPERWERKER_ASSET_BUCKET: 'ci-placeholder-bucket', AWS_DEFAULT_REGION: 'us-east-1' },
  },
  { name: 'cleanup', dir: 'cleanup/close-org-accounts-cdk', env: { AWS_DEFAULT_REGION: 'us-east-1' } },
];

const BaselineInfo = z.object({ sha: z.string(), roots: z.array(z.string()) });

class UsageError extends Error {}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

// Synth needs no AWS access; empty credential sources keep it that way.
function synthEnv(app: App): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...app.env, HUSKY: '0', AWS_CONFIG_FILE: devNull, AWS_SHARED_CREDENTIALS_FILE: devNull };
  env.AWS_EC2_METADATA_DISABLED = 'true';
  for (const key of ['AWS_PROFILE', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN']) delete env[key];
  return env;
}

function run(cwd: string, env: NodeJS.ProcessEnv, command: string, args: string[]): void {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.status !== 0) {
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split('\n').slice(-30).join('\n');
    throw new Error(`${command} ${args.join(' ')} failed in ${cwd} (exit ${result.status ?? result.signal})\n${output}`);
  }
}

function synth(appDir: string, app: App): void {
  rmSync(path.join(appDir, 'cdk.out'), { recursive: true, force: true });
  run(appDir, synthEnv(app), 'pnpm', ['run', 'synth']);
}

function ensureBaseline(repoRoot: string, sha: string, apps: App[], rebuild: boolean): string {
  const cacheDir = path.join(repoRoot, '.cache', 'baseline', sha);
  const missing = apps.filter((app) => rebuild || !existsSync(path.join(cacheDir, app.name, 'manifest.json')));
  if (missing.length === 0) {
    console.log(`baseline ${sha.slice(0, 12)}: cached in ${path.relative(repoRoot, cacheDir)}`);
    return cacheDir;
  }

  const worktree = realpathSync(mkdtempSync(path.join(tmpdir(), 'superwerker-baseline-')));
  console.log(`baseline ${sha.slice(0, 12)}: synthesizing ${missing.map((a) => a.name).join(', ')} in ${worktree}`);
  try {
    git(repoRoot, 'worktree', 'add', '--detach', worktree, sha);
    for (const app of missing) {
      const appDir = path.join(worktree, app.dir);
      run(appDir, synthEnv(app), 'pnpm', ['install', '--frozen-lockfile', '--prefer-offline']);
      synth(appDir, app);
      const target = path.join(cacheDir, app.name);
      const partial = `${target}.partial`;
      rmSync(partial, { recursive: true, force: true });
      cpSync(path.join(appDir, 'cdk.out'), partial, { recursive: true });
      rmSync(target, { recursive: true, force: true });
      renameSync(partial, target);
    }
    const infoFile = path.join(cacheDir, 'baseline.json');
    const previous = existsSync(infoFile) ? BaselineInfo.parse(readJson(infoFile)).roots : [];
    writeFileSync(infoFile, JSON.stringify({ sha, roots: [...previous, worktree] }, null, 2));
  } finally {
    try {
      git(repoRoot, 'worktree', 'remove', '--force', worktree);
    } catch {
      rmSync(worktree, { recursive: true, force: true });
      git(repoRoot, 'worktree', 'prune');
    }
  }
  return cacheDir;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf-8'));
}

function loadAssets(outDir: string): Map<string, Asset> {
  const manifest = CloudManifest.parse(readJson(path.join(outDir, 'manifest.json')));
  const assets = new Map<string, Asset>();
  for (const artifact of Object.values(manifest.artifacts ?? {})) {
    const file = artifact.properties?.file;
    if (artifact.type !== 'cdk:asset-manifest' || !file) continue;
    for (const [name, asset] of assetsByName(AssetManifest.parse(readJson(path.join(outDir, file))))) assets.set(name, asset);
  }
  return assets;
}

function templateFiles(outDir: string): string[] {
  return readdirSync(outDir).filter((f) => f.endsWith('.template.json'));
}

interface DirStats {
  files: Map<string, string>;
  raw: number;
  zipped: number;
}

// Zip size from per-file deflate plus local/central headers and the end record; close to what CDK uploads.
function dirStats(dir: string): DirStats {
  const files = new Map<string, string>();
  let raw = 0;
  let zipped = 22;
  const walk = (rel: string) => {
    for (const entry of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(relPath);
        continue;
      }
      const content = readFileSync(path.join(dir, relPath));
      files.set(relPath, createHash('sha256').update(content).digest('hex'));
      raw += content.length;
      zipped += 30 + 46 + 2 * Buffer.byteLength(relPath) + deflateRawSync(content, { level: 9 }).length;
    }
  };
  walk('');
  return { files, raw, zipped };
}

function sizeChange(before: DirStats | undefined, after: DirStats | undefined): string {
  const fmt = (pick: (s: DirStats) => number) => {
    const b = before ? pick(before) : undefined;
    const a = after ? pick(after) : undefined;
    const delta = a !== undefined && b !== undefined ? ` (${a - b >= 0 ? '+' : ''}${a - b})` : '';
    return `${b ?? '-'} -> ${a ?? '-'} B${delta}`;
  };
  return `raw ${fmt((s) => s.raw)}, zip ${fmt((s) => s.zipped)}`;
}

function compareAssets(baseDir: string, currentDir: string, before: Map<string, Asset>, after: Map<string, Asset>): string[] {
  const lines: string[] = [];
  const isDirAsset = (a: Asset | undefined, root: string) =>
    a?.path !== undefined &&
    a.packaging !== 'file' &&
    existsSync(path.join(root, a.path)) &&
    statSync(path.join(root, a.path)).isDirectory();
  const names = [...new Set([...before.keys(), ...after.keys()])].sort();
  for (const name of names) {
    const b = before.get(name);
    const a = after.get(name);
    const bDir = isDirAsset(b, baseDir) && b?.path ? path.join(baseDir, b.path) : undefined;
    const aDir = isDirAsset(a, currentDir) && a?.path ? path.join(currentDir, a.path) : undefined;
    if (!bDir && !aDir) continue;
    const bStats = bDir ? dirStats(bDir) : undefined;
    const aStats = aDir ? dirStats(aDir) : undefined;
    if (!bStats) {
      lines.push(`  + ${name}  ${sizeChange(bStats, aStats)}`);
    } else if (!aStats) {
      lines.push(`  - ${name}  ${sizeChange(bStats, aStats)}`);
    } else {
      const files = fileSetDiff(bStats.files, aStats.files);
      const touched = [...files.added.map((f) => `+${f}`), ...files.removed.map((f) => `-${f}`), ...files.changed.map((f) => `~${f}`)];
      if (touched.length > 0) lines.push(`  ~ ${name}  [${touched.join(' ')}]  ${sizeChange(bStats, aStats)}`);
    }
  }
  return lines;
}

function compareTraceFile(file: string, baseDir: string, currentDir: string, roots: string[], hashMap: Map<string, string>): string {
  const bFile = path.join(baseDir, file);
  const aFile = path.join(currentDir, file);
  if (!existsSync(bFile) || !existsSync(aFile)) return `${file}: ${existsSync(aFile) ? 'added' : 'removed'}`;
  const before = remapHashes(JSON.parse(normaliseTrace(readFileSync(bFile, 'utf-8'), roots)), hashMap);
  const after = JSON.parse(normaliseTrace(readFileSync(aFile, 'utf-8'), roots));
  const changes = diffValues(before, after);
  if (changes.length === 0) return `${file}: identical after normalizing`;
  const shown = changes.slice(0, 5).map((c) => `\n    ${c.path}: ${preview(c.before, 100)} -> ${preview(c.after, 100)}`);
  return `${file}: ${changes.length} difference(s) after normalizing${shown.join('')}`;
}

const SYMBOL: Record<Finding['kind'], string> = {
  'template-added': '+',
  'template-removed': '-',
  added: '+',
  removed: '-',
  'logical-id': '>',
  property: '~',
  section: '~',
  metadata: '~',
  'asset-only': '~',
};

function compareApp(
  app: App,
  baseDir: string,
  currentDir: string,
  roots: string[],
  policy: { allow: string[]; allowRuntimeChange: boolean },
) {
  const beforeAssets = loadAssets(baseDir);
  const afterAssets = loadAssets(currentDir);
  const hashMap = buildHashMap(beforeAssets, afterAssets);

  const findings: Finding[] = [];
  const bFiles = templateFiles(baseDir);
  const aFiles = templateFiles(currentDir);
  for (const file of [...new Set([...bFiles, ...aFiles])].sort()) {
    if (!bFiles.includes(file) || !aFiles.includes(file)) {
      const kind = bFiles.includes(file) ? 'template-removed' : 'template-added';
      findings.push({ template: file, kind, id: '(template)', changes: [], protectedReasons: [] });
      continue;
    }
    const before = Template.parse(readJson(path.join(baseDir, file)));
    const after = Template.parse(readJson(path.join(currentDir, file)));
    findings.push(...diffTemplate(file, before, after, hashMap));
  }

  console.log(`\n== ${app.name} (${app.dir})`);
  const failures: string[] = [];
  let currentTemplate = '';
  for (const f of findings) {
    if (f.template !== currentTemplate) {
      currentTemplate = f.template;
      console.log(templateStem(f.template));
    }
    const reason = failureReason(f, policy);
    if (reason) failures.push(`${templateStem(f.template)}:${f.id}: ${reason}`);
    const id = f.renamedFrom ? `${f.renamedFrom} -> ${f.id}` : f.id;
    console.log(`  ${SYMBOL[f.kind]} ${f.kind.padEnd(14)} ${id}${f.type ? ` (${f.type})` : ''}${reason ? `  FAIL: ${reason}` : ''}`);
    for (const c of f.changes.slice(0, 20)) console.log(`      ${c.path}: ${preview(c.before)} -> ${preview(c.after)}`);
    if (f.changes.length > 20) console.log(`      … ${f.changes.length - 20} more`);
  }
  if (findings.length === 0) console.log('templates: identical');

  const assetLines = compareAssets(baseDir, currentDir, beforeAssets, afterAssets);
  console.log(assetLines.length > 0 ? `Lambda assets:\n${assetLines.join('\n')}` : 'Lambda assets: byte-identical');
  for (const file of ['metadata.json', 'validation-report.json']) {
    const names = file === 'metadata.json' ? readdirSync(currentDir).filter((f) => f.endsWith('.metadata.json')) : [file];
    for (const name of names) console.log(compareTraceFile(name, baseDir, currentDir, roots, hashMap));
  }

  const count = (kind: Finding['kind']) => findings.filter((f) => f.kind === kind).length;
  console.log(
    `summary: ${count('asset-only')} asset-only, ${count('metadata')} metadata, ` +
      `${findings.length - count('asset-only') - count('metadata')} other, ${failures.length} failing`,
  );
  return failures;
}

function parseOptions() {
  try {
    return parseArgs({
      options: {
        base: { type: 'string', default: 'fork/main' },
        'merge-base': { type: 'boolean', default: false },
        app: { type: 'string', multiple: true },
        allow: { type: 'string', multiple: true, default: [] },
        'allow-runtime-change': { type: 'boolean', default: false },
        'skip-synth': { type: 'boolean', default: false },
        'rebuild-baseline': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }).values;
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : String(e));
  }
}

function main(): number {
  const values = parseOptions();
  if (values.help) {
    console.log(HELP);
    return 0;
  }

  const apps = values.app ? APPS.filter((a) => values.app?.includes(a.name)) : APPS;
  const unknownApps = (values.app ?? []).filter((n) => !APPS.some((a) => a.name === n));
  if (unknownApps.length > 0) {
    throw new UsageError(`unknown --app ${unknownApps.join(', ')}; expected ${APPS.map((a) => a.name).join(' or ')}`);
  }

  const repoRoot = git(import.meta.dirname, 'rev-parse', '--show-toplevel');
  let sha: string;
  try {
    const ref = git(repoRoot, 'rev-parse', '--verify', `${values.base}^{commit}`);
    sha = values['merge-base'] ? git(repoRoot, 'merge-base', 'HEAD', ref) : ref;
  } catch {
    throw new UsageError(`cannot resolve --base ${values.base}; fetch it or pass another ref`);
  }

  const cacheDir = ensureBaseline(repoRoot, sha, apps, values['rebuild-baseline']);
  const info = BaselineInfo.parse(readJson(path.join(cacheDir, 'baseline.json')));
  const roots = [...info.roots, repoRoot, realpathSync(repoRoot)];
  const policy = { allow: values.allow, allowRuntimeChange: values['allow-runtime-change'] };

  const failures: string[] = [];
  for (const app of apps) {
    const appDir = path.join(repoRoot, app.dir);
    if (!values['skip-synth']) {
      console.log(`working tree: synthesizing ${app.name}`);
      synth(appDir, app);
    }
    failures.push(...compareApp(app, path.join(cacheDir, app.name), path.join(appDir, 'cdk.out'), roots, policy));
  }

  console.log(`\nbaseline ${values.base}${values['merge-base'] ? ' (merge-base)' : ''} = ${sha.slice(0, 12)}`);
  if (failures.length > 0) {
    console.log(`FAILED, ${failures.length} unaccepted change(s):\n${failures.map((f) => `  ${f}`).join('\n')}`);
    return 1;
  }
  console.log('OK: no unaccepted changes');
  return 0;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error(e instanceof UsageError ? `error: ${e.message}\n\n${HELP}` : e);
  process.exitCode = 2;
}
