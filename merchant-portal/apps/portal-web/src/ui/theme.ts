import { useCallback, useEffect, useState } from 'react';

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
  const set = useCallback((next: Theme) => {
    try {
      if (next === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch {
      // Storage unavailable (private mode): the choice lasts for this page only.
    }
    applyTheme(next);
    setTheme(next);
    window.dispatchEvent(new CustomEvent('oxp-theme', { detail: next }));
    return next;
  }, []);
  const cycle = useCallback(() => set(theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system'), [theme, set]);
  // Several controls (top bar, Settings) stay in step.
  useEffect(() => {
    const on = (e: Event) => setTheme((e as CustomEvent<Theme>).detail);
    window.addEventListener('oxp-theme', on);
    return () => window.removeEventListener('oxp-theme', on);
  }, []);
  return { theme, cycle, set };
}
