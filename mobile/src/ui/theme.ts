import { useColorScheme } from 'react-native';

/**
 * Semantic color tokens, following shadcn/ui's neutral theme (OKLCH chroma 0).
 * The owner's rule: the UI is black, white and grey only. Every token is a pure grey
 * (equal red, green and blue), enforced by theme.test.ts. Screens and components use
 * tokens only; ESLint rejects raw color literals outside this file.
 */
export type ColorTokens = {
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  primary: string;
  primaryForeground: string;
  /** Secondary text on a primary (inverted) surface, such as the headline card. */
  primaryMuted: string;
  secondary: string;
  secondaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  /** Monochrome by design: destructive actions are emphasised by weight, not by red. */
  destructive: string;
  border: string;
  input: string;
  ring: string;
};

export const light: ColorTokens = {
  background: '#FFFFFF',
  foreground: '#0A0A0A',
  card: '#FFFFFF',
  cardForeground: '#0A0A0A',
  primary: '#171717',
  primaryForeground: '#FAFAFA',
  primaryMuted: '#A3A3A3',
  secondary: '#F5F5F5',
  secondaryForeground: '#171717',
  muted: '#F5F5F5',
  mutedForeground: '#737373',
  accent: '#F5F5F5',
  accentForeground: '#171717',
  destructive: '#0A0A0A',
  border: '#E5E5E5',
  input: '#E5E5E5',
  ring: '#A3A3A3',
};

export const dark: ColorTokens = {
  background: '#0A0A0A',
  foreground: '#FAFAFA',
  card: '#171717',
  cardForeground: '#FAFAFA',
  primary: '#E5E5E5',
  primaryForeground: '#171717',
  primaryMuted: '#525252',
  secondary: '#262626',
  secondaryForeground: '#FAFAFA',
  muted: '#262626',
  mutedForeground: '#A3A3A3',
  accent: '#262626',
  accentForeground: '#FAFAFA',
  destructive: '#FAFAFA',
  border: '#2E2E2E',
  input: '#383838',
  ring: '#737373',
};

/** shadcn radius scale (base 0.625rem = 10pt). */
export const radius = { sm: 6, md: 8, lg: 10, xl: 14, '2xl': 20 } as const;

export const spacing = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32 } as const;

export function useTheme(): ColorTokens {
  return useColorScheme() === 'dark' ? dark : light;
}
