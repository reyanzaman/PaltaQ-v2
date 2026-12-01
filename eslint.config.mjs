import { defineConfig } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
export default defineConfig([
  ...nextVitals,
  { ignores: ['.next/**', 'node_modules/**'] },
  { rules: {
    // Existing route adapters accept the legacy Request signatures.
    '@typescript-eslint/no-explicit-any': 'off',
    'react-hooks/set-state-in-effect': 'off',
    'react-hooks/refs': 'off',
  } },
]);
