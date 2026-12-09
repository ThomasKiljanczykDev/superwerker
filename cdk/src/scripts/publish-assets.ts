import { execFileSync } from 'child_process';
import * as path from 'path';

import retry from 'async-retry';

import { classifyError, processOutput } from './retry-classifier';

// 5 retries with a 15s cap bound the total backoff to about 30s.
const retries = 5;

// Comma separated, e.g. a single region when the asset bucket name has no region placeholder.
const regions = (process.env.SUPERWERKER_ASSET_REGIONS ?? '')
  .split(',')
  .map((r) => r.trim())
  .filter(Boolean);
if (regions.length === 0) {
  throw new Error('SUPERWERKER_ASSET_REGIONS must list the regions to publish to');
}

// One bucket per region when the bucket name contains ${AWS::Region}.
const main = async () => {
  const assetManifestPath = path.resolve(import.meta.dirname, '..', '..', 'cdk.out', 'SuperwerkerStack.assets.json');
  for (const region of regions) {
    console.log(`cdk-assets publish -p ${assetManifestPath} (region ${region})`);
    await retry(
      async (bail, attempt) => {
        console.log(`Attempt ${attempt} of ${retries + 1} in region ${region}`);
        try {
          const output = execFileSync('pnpm', ['exec', 'cdk-assets', 'publish', '-p', assetManifestPath], {
            env: { ...process.env, AWS_REGION: region },
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 10 * 60 * 1000,
          });
          console.log(output.toString());
        } catch (e) {
          const { errorClass, retryable, reason } = classifyError(e);
          const stderr = processOutput(e, 'stderr')?.trim();
          console.error(`Attempt ${attempt} failed [${errorClass}: ${reason}]${stderr ? `\n${stderr}` : ''}`);
          if (!retryable) {
            bail(e instanceof Error ? e : new Error(String(e)));
            return;
          }
          throw e;
        }
      },
      {
        retries: retries,
        factor: 2,
        minTimeout: 1000,
        maxTimeout: 15000,
      },
    );
  }
};

// top level await madness
(async () => {
  await main();
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
