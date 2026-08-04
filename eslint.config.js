// @ts-check
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'public/**', 'playwright-report/**', 'test-results/**', '.claude/**', '.superpowers/**'],
  },
  js.configs.recommended,
  {
    // Build tooling (task-F8-brief.md) — plain Node ESM scripts, not part of
    // the tsconfig `include`/strict-typechecked project.
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
      },
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [...tseslint.configs.strictTypeChecked, ...tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      // Underscore-prefixed convention for intentionally-unused parameters
      // (e.g. trivial stub bodies, task-F9-brief.md) — matches tsc's own
      // noUnusedParameters exemption, which this rule doesn't inherit.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // Placeholder domain-import fence (Global Constraints / arch §2.2). Domain
    // reducer files under src/core/domains/** may only import: @core/ids,
    // @core/domain-events, @core/domain-module, @core/balance, @core/prng,
    // @core/sim-time, @core/log, their own types/fixtures (relative imports),
    // and @core/selectors/*. This blocklist enforces the two violations that
    // are expressible statically; no other domain's files exist yet.
    files: ['src/core/domains/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@core/domains/*', '@core/domains/**'],
              message:
                "A domain file may not import another domain's reducer file directly. Communicate via domain-events or @core/selectors/* (Global Constraints / arch §2.2).",
            },
            {
              group: ['@ui/*', '@ui/**', '@scene/*', '@scene/**', '@charts/*', '@charts/**', '@audio/*', '@audio/**'],
              message: 'Domain files are core-only and may not import UI/scene/charts/audio code (Global Constraints / arch §2.2).',
            },
          ],
        },
      ],
    },
  },
)
