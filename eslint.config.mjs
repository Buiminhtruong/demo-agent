import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      '**/.expo/**',
      '**/web-build/**',
      'tools/**',
      'knowledge/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
