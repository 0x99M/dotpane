// Shared flat config. The root eslint.config.js calls dotpaneEslint(). (Not named eslint.config.js:
// ESLint 10 would treat it as the config for files in this package.)
import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import vitest from '@vitest/eslint-plugin';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const CRYPTO_MESSAGE =
  'Only @dotpane/crypto may use Node crypto directly (TDD §3, TC-STA-005). Import from @dotpane/crypto instead.';

/** Paths allowed to use Node crypto / WebCrypto directly. */
export const CRYPTO_ALLOWED = ['packages/crypto/**', 'scripts/**', 'tooling/mock-upstream/**'];

/** Test file globs (all Vitest projects). */
export const TEST_FILES = ['**/*.test.ts', '**/*.test.tsx'];

/**
 * @param {{ tsconfigRootDir: string }} options
 */
export function dotpaneEslint({ tsconfigRootDir }) {
  return defineConfig(
    {
      ignores: [
        '**/node_modules/**',
        '**/dist/**',
        '**/coverage/**',
        '**/.turbo/**',
        '.cache/**',
        'test-results/**',
        'playwright-report/**',
        'test-results-smoke/**',
        'playwright-report-smoke/**',
        '**/.next/**',
        '**/next-env.d.ts',
        '**/.astro/**',
        // The pane runtime production served before, kept byte for byte (OQ-106).
        'apps/usercontent/previous-runtime/**',
        // Claude Code's state, including agent worktrees: whole checkouts of this repository.
        '.claude/**',
      ],
    },
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    tseslint.configs.stylisticTypeChecked,
    {
      languageOptions: {
        ecmaVersion: 2024,
        sourceType: 'module',
        globals: globals.node,
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      linterOptions: { reportUnusedDisableDirectives: 'error' },
      rules: {
        '@typescript-eslint/consistent-type-imports': 'error',
        '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
        // Nest modules are decorated empty classes by design.
        '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
        'no-restricted-imports': [
          'error',
          {
            paths: [
              { name: 'crypto', message: CRYPTO_MESSAGE },
              { name: 'node:crypto', message: CRYPTO_MESSAGE },
            ],
          },
        ],
        'no-restricted-globals': ['error', { name: 'crypto', message: CRYPTO_MESSAGE }],
      },
    },
    {
      files: CRYPTO_ALLOWED,
      rules: { 'no-restricted-imports': 'off', 'no-restricted-globals': 'off' },
    },
    {
      files: ['**/*.js'],
      extends: [tseslint.configs.disableTypeChecked],
    },
    {
      // Code that runs in a browser: the in-frame SDK and the host-side frame manager.
      files: ['packages/sdk/src/runtime/**', 'packages/frame-host/src/**'],
      languageOptions: { globals: { ...globals.browser } },
    },
    {
      // The web app (Next.js + React): hooks rules (React Compiler-aware) and Next's own checks.
      files: ['apps/web/**/*.{ts,tsx}'],
      extends: [reactHooks.configs.flat.recommended, nextPlugin.configs['core-web-vitals']],
      languageOptions: { globals: { ...globals.browser, ...globals.node } },
      settings: { next: { rootDir: 'apps/web/' } },
    },
    {
      // Pane fixtures (TEST-PLAN §6.2), the site's example panes, the Gallery's panes and the
      // pane templates for agents are pane code: browser globals plus `dash`. The red-team
      // and flood panes alias `this` on purpose to capture the SDK's port.
      files: [
        'tests/fixtures/panes/**/*.js',
        'apps/site/src/content/panes/**/*.js',
        'packages/gallery/panes/**/*.js',
        'packages/gallery/templates/**/*.js',
      ],
      languageOptions: { globals: { ...globals.browser, dash: 'readonly' } },
      rules: {
        '@typescript-eslint/no-this-alias': 'off',
        '@typescript-eslint/prefer-for-of': 'off', // window.frames is not iterable
      },
    },
    {
      // TESTING §1.2 / §7 and TC-STA-006: no skipped, focused or todo tests anywhere.
      files: TEST_FILES,
      plugins: { vitest },
      rules: {
        ...vitest.configs.recommended.rules,
        'vitest/no-disabled-tests': 'error',
        'vitest/no-focused-tests': 'error',
        'vitest/no-commented-out-tests': 'error',
        'vitest/warn-todo': 'error', // despite the name, flags it.todo / test.todo
        'vitest/prefer-todo': 'off',
        'vitest/valid-title': 'error',
        'vitest/valid-expect': ['error', { maxArgs: 2 }], // expect(value, message) is supported
        'vitest/expect-expect': [
          'error',
          { assertFunctionNames: ['expect', 'expect*', 'assert*', 'roundTrip', 'fc.assert'] },
        ],
      },
    },
    prettier,
  );
}
