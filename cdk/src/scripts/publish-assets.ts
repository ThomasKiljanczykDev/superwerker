import { execFileSync } from 'child_process';
import * as path from 'path';

import retry from 'async-retry';

import { classifyError } from './retry-classifier';

// run scripts/superwerker-regions.sh for updating list of regions
const REGIONS = [
  'ap-northeast-1',
  'ap-northeast-2',
  'ap-northeast-3',
  'ap-south-1',
  'ap-southeast-1',
  'ap-southeast-2',
  'ca-central-1',
  'eu-central-1',
  'eu-north-1',
  'eu-west-1',
  'eu-west-2',
  'eu-west-3',
  'sa-east-1',
  'us-east-1',
  'us-east-2',
  'us-west-1',
  'us-west-2',
];

const REGIONS_DEV = ['eu-central-1'];

// 5 retries with a 15s cap bound the total backoff to about 30s.
const retries = 5;

// Comma separated override, e.g. a single region when the asset bucket name has no region placeholder.
const regionsOverride = process.env.SUPERWERKER_ASSET_REGIONS?.split(',')
  .map((r) => r.trim())
  .filter(Boolean);
const regions = regionsOverride?.length ? regionsOverride : process.env.NODE_ENV != 'development' ? REGIONS : REGIONS_DEV;

// Publish assets into all regional buckets
// e.g. superwerker-resources-eu-central-1 etc.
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
          const stderr = (e as { stderr?: Buffer }).stderr?.toString().trim();
          console.error(`Attempt ${attempt} failed [${errorClass}: ${reason}]${stderr ? `\n${stderr}` : ''}`);
          if (!retryable) {
            bail(e as Error);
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
