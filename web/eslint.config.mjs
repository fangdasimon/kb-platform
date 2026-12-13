import js from '@eslint/js';
import pluginVue from 'eslint-plugin-vue';
import tseslint from 'typescript-eslint';

const browserGlobals = {
  window: 'readonly',
  document: 'readonly',
  fetch: 'readonly',
  Response: 'readonly',
  RequestInit: 'readonly',
  File: 'readonly',
  FileList: 'readonly',
  Event: 'readonly',
  HTMLInputElement: 'readonly',
  HTMLTextAreaElement: 'readonly',
  HTMLElement: 'readonly',
  AbortController: 'readonly',
  DOMException: 'readonly',
  KeyboardEvent: 'readonly',
  DragEvent: 'readonly',
  ReadableStream: 'readonly',
  TextEncoder: 'readonly',
  sessionStorage: 'readonly',
  URL: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
};

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  { languageOptions: { globals: browserGlobals } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
    rules: {
      'vue/multi-word-component-names': 'off',
    },
  },
  {
    rules: {
      'no-console': 'error',
    },
  },
);
