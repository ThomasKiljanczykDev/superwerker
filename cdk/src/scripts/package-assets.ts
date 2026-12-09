import { execFileSync } from 'child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'fs';
import * as path from 'path';

import * as z from 'zod/mini';

const AssetManifest = z.object({
  files: z.record(
    z.string(),
    z.object({
      source: z.object({ path: z.string(), packaging: z.enum(['file', 'zip-directory', 'zip']) }),
      destinations: z.record(z.string(), z.object({ objectKey: z.string() })),
    }),
  ),
});

// Lays out every file asset of a synthesized cloud assembly under <outDir>/<objectKey>, so the tree
// can be uploaded to an S3 bucket as is. Mirrors what `cdk-assets publish` uploads, without AWS access.
const [assemblyDir, outDir] = process.argv.slice(2).map((p) => path.resolve(p));
if (!assemblyDir || !outDir) {
  console.error('usage: package-assets.ts <cloud-assembly-dir> <out-dir>');
  process.exit(1);
}

const manifest = AssetManifest.parse(JSON.parse(readFileSync(path.join(assemblyDir, 'SuperwerkerStack.assets.json'), 'utf-8')));

for (const asset of Object.values(manifest.files)) {
  const source = path.join(assemblyDir, asset.source.path);
  for (const { objectKey } of Object.values(asset.destinations)) {
    const target = path.join(outDir, objectKey);
    mkdirSync(path.dirname(target), { recursive: true });
    if (asset.source.packaging === 'file') {
      copyFileSync(source, target);
    } else {
      // -X drops timestamps and uid/gid extras
      execFileSync('zip', ['-q', '-r', '-X', target, '.'], { cwd: source });
    }
  }
}
