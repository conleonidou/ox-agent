// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  { ignores: ['dist/*', 'ios/*', 'android/*'] },
  {
    // Owner rule: black, white and grey only, via semantic tokens (shadcn/ui convention).
    // Raw color values are allowed only in the theme definition.
    files: ['src/app/**/*.{ts,tsx}', 'src/ui/**/*.{ts,tsx}', 'src/components/**/*.{ts,tsx}'],
    ignores: ['src/ui/theme.ts', 'src/ui/theme.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "Literal[value=/^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla|hwb|lab|lch|oklch|oklab|color)\\(.*|white|black|red|green|blue|yellow|orange|purple|pink|teal|cyan|magenta|lime|indigo|violet|brown|gold|navy|maroon|olive|gray|grey|silver)$/i]",
          message: 'Use a semantic color token from src/ui/theme.ts (monochrome design system).',
        },
      ],
    },
  },
  {
    // Guardrail 2: the deterministic core is pure TypeScript. No UI, platform, storage or network.
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['react', 'react-*', 'react-native*'], message: 'src/core must not depend on React.' },
            { group: ['expo', 'expo-*', '@expo/*'], message: 'src/core must not depend on Expo.' },
            { group: ['**/data/**', '**/platform/**', '**/app/**'], message: 'src/core must not import storage, platform or UI code.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'No networking in the core.' },
        { name: 'XMLHttpRequest', message: 'No networking in the core.' },
        { name: 'WebSocket', message: 'No networking in the core.' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: 'Inject a Clock; the core must be deterministic.',
        },
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'Inject a Clock; the core must be deterministic.',
        },
        {
          selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
          message: 'Inject an ID source; the core must be deterministic.',
        },
      ],
    },
  },
]);
