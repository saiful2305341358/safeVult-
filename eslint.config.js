// @ts-check
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      '**/.output/**',
      '**/.wxt/**',
      '**/dist/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '.claude/**',
      '.playwright-mcp/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          // Package Vitest configs sit beside the browser-only src tsconfig (no Node types);
          // lint them with the root tsconfig.json. They are type-checked via test/tsconfig.json.
          allowDefaultProject: ['packages/*/vitest.config.ts'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // TRD §15: always await or explicitly `void` promises.
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
  {
    // Plain JS config files are not part of any TS project: lint them without type info.
    files: ['**/*.{js,mjs,cjs}'],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
