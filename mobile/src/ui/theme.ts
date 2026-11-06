import { createContext, createElement, useContext, type ReactNode } from 'react';
import { PlatformColor, useColorScheme } from 'react-native';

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
  /**
   * A switch's track when on. The thumb keeps the system's white (HIG Toggles), so the track is ink in
   * light mode and a mid grey in dark mode, where the white thumb still stands out.
   */
  switchOn: string;
};

/**
 * Grouped surfaces, as iOS Settings and Health use them (HIG Color, iOS: grouped background colors
 * for grouped content): the page is a light grey, content sits on white cards. Pure greys stand in
 * for systemGroupedBackground (242,242,247) and its dark counterparts, which are slightly blue.
 */
export const light: ColorTokens = {
  background: '#F2F2F2',
  foreground: '#0A0A0A',
  card: '#FFFFFF',
  cardForeground: '#0A0A0A',
  primary: '#0A0A0A',
  primaryForeground: '#FFFFFF',
  primaryMuted: '#A3A3A3',
  secondary: '#E8E8E8',
  secondaryForeground: '#0A0A0A',
  muted: '#F2F2F2',
  mutedForeground: '#6E6E6E',
  accent: '#F2F2F2',
  accentForeground: '#0A0A0A',
  destructive: '#0A0A0A',
  border: '#E0E0E0',
  input: '#D6D6D6',
  ring: '#A3A3A3',
  switchOn: '#0A0A0A',
};

/** Dark Mode's base set: a black page with raised grey cards (HIG Dark Mode, iOS: base and elevated). */
export const dark: ColorTokens = {
  background: '#000000',
  foreground: '#FAFAFA',
  card: '#1C1C1C',
  cardForeground: '#FAFAFA',
  primary: '#F2F2F2',
  primaryForeground: '#0A0A0A',
  primaryMuted: '#636363',
  secondary: '#2C2C2C',
  secondaryForeground: '#FAFAFA',
  muted: '#2C2C2C',
  mutedForeground: '#9E9E9E',
  accent: '#2C2C2C',
  accentForeground: '#FAFAFA',
  destructive: '#FAFAFA',
  border: '#333333',
  input: '#3A3A3A',
  ring: '#6E6E6E',
  switchOn: '#7A7A7A',
};

/**
 * Dark Mode's elevated set, for sheets: iOS brightens the background of a foreground interface so it
 * advances over the dimmer base (HIG Dark Mode, iOS). Light sheets use the base set unchanged.
 */
export const darkElevated: Partial<ColorTokens> = {
  background: '#1C1C1C',
  card: '#2C2C2C',
  muted: '#3A3A3A',
  secondary: '#3A3A3A',
  accent: '#3A3A3A',
  border: '#3F3F3F',
};

/**
 * shadcn radius scale (base 0.625rem = 10pt), plus `card` for the large continuous corners of grouped
 * cards and `full` for capsules and circles.
 */
export const radius = { sm: 6, md: 8, lg: 10, xl: 14, '2xl': 20, card: 26, full: 999 } as const;

export const spacing = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32 } as const;

/**
 * The one colour outside the monochrome palette (owner decision, 6 November 2026): the notification
 * badge on the OX orb is Apple's own badge, system red with white text, as on an app icon. Nothing
 * else uses it. It is not a ColorToken, so theme.test.ts still holds every token to a pure grey.
 */
export const BADGE_COLORS = { background: PlatformColor('systemRed'), foreground: '#FFFFFF' } as const;

/** Inside a sheet, surfaces use the elevated set. Set once by the sheet's screen (see `Elevated`). */
export const ElevationContext = createContext(false);

/** Wraps a sheet's content so its cards and page take the elevated colours in Dark Mode. */
export function Elevated({ children }: { children: ReactNode }) {
  return createElement(ElevationContext.Provider, { value: true }, children);
}

/** The colour tokens for the current appearance, read in a sheet or on a base screen. */
export function themeFor(scheme: 'light' | 'dark', elevated: boolean): ColorTokens {
  if (scheme === 'light') return light;
  return elevated ? DARK_ELEVATED : dark;
}
const DARK_ELEVATED: ColorTokens = { ...dark, ...darkElevated };

export function useTheme(): ColorTokens {
  const elevated = useContext(ElevationContext);
  return themeFor(useColorScheme() === 'dark' ? 'dark' : 'light', elevated);
}
