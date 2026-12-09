import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Registered here instead of imported by tests, which keeps its loose matcher types out of tsc.
    setupFiles: ['aws-sdk-client-mock-jest/vitest'],
    include: ['{src,test}/**/*.{test,spec}.ts'],
    reporters: ['default', ['junit', { outputFile: 'test-reports/junit.xml' }]],
    coverage: {
      provider: 'v8',
      reporter: ['json', 'lcov', 'clover', 'cobertura', 'text'],
      reportsDirectory: 'coverage',
    },
  },
});
