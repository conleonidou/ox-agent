import { useCallback, useState } from 'react';

/** Light, dark or system (NFR-5). The choice is a per-browser convenience, so it may use localStorage. */

export type Theme = 'system' | 'light' | 'dark';
const KEY = 'oxp.theme';

export function storedTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(t: Theme) {
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

export const THEME_LABEL: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' };

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(storedTheme);
  const cycle = useCallback(() => {
    const next: Theme = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system';
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // Storage unavailable (private mode): the choice lasts for this page only.
    }
    applyTheme(next);
    setTheme(next);
    return next;
  }, [theme]);
  return { theme, cycle };
}
