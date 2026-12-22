import { useCallback, useEffect, useState } from 'react';

export type OpsPilotTheme = 'dark' | 'light';

const PRIMARY_KEY = 'opspilot-theme';
const LEGACY_KEYS = ['opspilot-landing-theme', 'opspilot-workspace-theme'] as const;
const THEME_EVENT = 'opspilot:theme-change';

export function getStoredTheme(): OpsPilotTheme {
  try {
    const direct = localStorage.getItem(PRIMARY_KEY);
    if (direct === 'light' || direct === 'dark') {
      return direct;
    }
    for (const key of LEGACY_KEYS) {
      const val = localStorage.getItem(key);
      if (val === 'light' || val === 'dark') {
        return val;
      }
    }
  } catch {
    // Browser storage may be disabled in private contexts.
  }
  return 'dark';
}

export function setStoredTheme(theme: OpsPilotTheme): void {
  try {
    localStorage.setItem(PRIMARY_KEY, theme);
    for (const key of LEGACY_KEYS) {
      localStorage.setItem(key, theme);
    }
  } catch {
    // Keep in-memory state functional if storage fails.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<OpsPilotTheme>(THEME_EVENT, { detail: theme }));
  }
}

/** Shared theme state synchronized across LandingPage, AuthPage, and SidebarLayout. */
export function useOpsPilotTheme(): [OpsPilotTheme, (next: OpsPilotTheme | ((prev: OpsPilotTheme) => OpsPilotTheme)) => void] {
  const [theme, setThemeState] = useState<OpsPilotTheme>(getStoredTheme);

  const setTheme = useCallback((next: OpsPilotTheme | ((prev: OpsPilotTheme) => OpsPilotTheme)) => {
    // Storage broadcasts synchronously. Keep it outside React's replayable updater.
    const resolved = typeof next === 'function' ? next(theme) : next;
    setThemeState(resolved);
    setStoredTheme(resolved);
  }, [theme]);

  useEffect(() => {
    const onThemeEvent = (e: Event) => {
      const detail = (e as CustomEvent<OpsPilotTheme>).detail;
      if (detail === 'light' || detail === 'dark') {
        setThemeState(detail);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === PRIMARY_KEY || LEGACY_KEYS.includes(e.key as (typeof LEGACY_KEYS)[number])) {
        setThemeState(getStoredTheme());
      }
    };
    window.addEventListener(THEME_EVENT, onThemeEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(THEME_EVENT, onThemeEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return [theme, setTheme];
}
