// @ts-check

import prettier from 'eslint-config-prettier';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import { createNodeResolver, importX } from 'eslint-plugin-import-x';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: ['**/*.js', '**/*.d.ts', '**/*.generated.ts', '**/node_modules/', '**/coverage/', '**/cdk.out/', 'cdk/lib/'],
  },

  tseslint.configs.recommended,
  importX.flatConfigs.typescript,

  // Formatting belongs to prettier, so every rule that would fight it is switched off. This is what
  // replaces the two dozen indent, quote and spacing rules the old eslintrc spelled out by hand.
  prettier,

  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      globals: globals.node,
      // Each file is checked against its nearest tsconfig.json.
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    settings: {
      'import-x/resolver-next': [
        createTypeScriptImportResolver({
          alwaysTryTypes: true,
          noWarnOnMultipleProjects: true,
          project: ['cdk/tsconfig.json', 'cleanup/close-org-accounts-cdk/tsconfig.json'].map((p) => `${import.meta.dirname}/${p}`),
        }),
        createNodeResolver(),
      ],
    },
    rules: {
      curly: ['error', 'multi-line', 'consistent'],
      'dot-notation': 'error',
      'no-bitwise': 'error',
      'no-duplicate-imports': 'error',

      'import-x/no-unresolved': 'error',
      // Without packageDir, each file is checked against its nearest package.json.
      'import-x/no-extraneous-dependencies': [
        'error',
        {
          devDependencies: ['**/test/**', '**/scripts/**', '**/*.config.ts'],
          optionalDependencies: false,
          peerDependencies: true,
          // Types-only module from @types/aws-lambda. import-x wants the runtime package for value
          // imports; a real runtime import still fails the esbuild bundle at synth.
          whitelist: ['aws-lambda'],
        },
      ],

      // Same convention as tsc's noUnusedParameters: Lambda handlers keep the `_context` parameter.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],

      // Narrow, parse (zod) or use `satisfies` instead; `as const` stays allowed. A test that cannot type
      // a value otherwise disables the rule on that line with a reason.
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/no-non-null-assertion': 'error',

      'no-shadow': 'off',
      '@typescript-eslint/no-shadow': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/return-await': 'error',
      '@typescript-eslint/member-ordering': [
        'error',
        {
          default: [
            'public-static-field',
            'public-static-method',
            'protected-static-field',
            'protected-static-method',
            'private-static-field',
            'private-static-method',
            'field',
            'constructor',
            'method',
          ],
        },
      ],
    },
  },

  {
    files: ['**/test/**/*.ts', '**/*.test.ts'],
    languageOptions: {
      globals: globals.vitest,
    },
  },

  {
    // CommonJS by design: inlined into a template as ZipFile source, see the file header.
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
);
