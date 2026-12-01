import tseslint from 'typescript-eslint';

export default [
  {
    ignores: [
      // Installed third-party packages.
      '**/node_modules/**',
      // Generated local review runtime state and scratch producer builds.
      '.review-state/**',
      // Generated local fixture preparation scratch folders.
      '.lane*/**',
      // Generated test coverage output.
      'coverage/**',
      // Generated bundle output directory if created locally.
      'dist/**',
      // Immutable test fixture packages and SHA-pinned historical parser controls.
      'tests/fixtures/**',
      // Bundled demo review package fixture data.
      'examples/**',
    ],
  },
  {
    files: [
      'src/**/*.{ts,js,mjs,cjs}',
      'web/**/*.{ts,js,mjs,cjs}',
      'scripts/**/*.{ts,js,mjs,cjs}',
      'tests/**/*.{ts,js,mjs,cjs}',
    ],
    languageOptions: {
      parser: tseslint.parser,
    },
    plugins: {
      '@typescript-eslint': tseslint.plugin,
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'none',
        },
      ],
      'no-duplicate-imports': 'error',
    },
  },
];
