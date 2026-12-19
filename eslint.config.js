
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

const fixturesImport = {
  group: ['**/fixtures', '**/fixtures/**'],
  message: 'Fixtures are test data only.',
};

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'coverage/**',
      'dist/**',
      '**/.next/**',
      '**/next-env.d.ts',
      'apps/web/src/components/reactbits/**',
    ],
  },
  js.configs.recommended,
   {
    // Node scripts run outside the TypeScript projects.
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        fetch: 'readonly',
        console: 'readonly',
      },
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    extends: [...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['apps/web/src/**/*.ts', 'apps/web/src/**/*.tsx'],
    ignores: ['apps/web/src/fixtures/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'Render untrusted text as text (specs/web.md section 9).',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            fixturesImport,
            {
              group: ['**/reactbits/**'],
              message: 'Use src/components/effects.tsx, which keeps React Bits out of server rendering.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/web/src/components/effects.tsx'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [fixturesImport] }],
    },
  },
  {
    // The development mock is the only runtime code allowed to read fixtures.
    files: ['apps/web/src/mocks/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/reactbits/**'],
              message: 'Use src/components/effects.tsx, which keeps React Bits out of server rendering.',
            },
          ],
        },
      ],
    },
  },
);
