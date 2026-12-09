import type { NodejsFunctionProps } from 'aws-cdk-lib/aws-lambda-nodejs';

export const nodejsBundling = {
  bundling: {
    minify: true,
    sourceMap: false,
  },
} satisfies NodejsFunctionProps;
