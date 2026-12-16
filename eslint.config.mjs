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
  {
    // File cấu hình CommonJS chạy bằng Node (vd frontend/metro.config.js).
    files: ['**/*.config.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { require: 'readonly', module: 'writable', __dirname: 'readonly' },
    },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
