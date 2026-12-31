// Findet Namen, die es nicht gibt, zum Beispiel nach einem vergessenen import.
// Aufruf: npx eslint@9 --config tests/eslint.config.mjs ui
const browser = Object.fromEntries(
  ('window document localStorage innerWidth innerHeight setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame ' +
   'TextDecoder ImageData Node HTMLElement ResizeObserver performance console structuredClone getSelection queueMicrotask').split(' ').map((k) => [k, 'readonly']));
export default [
  { ignores: ['**/vendor/**'] },
  { files: ['**/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: browser }, rules: { 'no-undef': 'error', 'no-dupe-keys': 'error', 'no-dupe-class-members': 'error', 'no-const-assign': 'error' } },
];
