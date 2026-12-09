import * as path from 'node:path';

const cdkRoot = path.join(import.meta.dirname, '..', '..');

// Without these, NodejsFunction uses the folder of the nearest lockfile, the workspace root, as
// projectRoot. esbuild runs there and writes source paths relative to it into each bundle, and the
// asset hash is taken from the bundle, so every asset hash would change. projectRoot stays cdk/;
// virtualStoreDir in pnpm-workspace.yaml does the same for bundled dependency paths.
// depsLockFilePath must sit under projectRoot and only selects the package manager used to run
// esbuild, so package.json (npx --no-install) stands in for the workspace lockfile.
export const bundlingRoot = {
  projectRoot: cdkRoot,
  depsLockFilePath: path.join(cdkRoot, 'package.json'),
};
