import { describe, expect, it, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { getStoredTheme, setStoredTheme, useOpsPilotTheme } from './theme';

describe('OpsPilot unified theme storage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults to dark when no theme preference exists', () => {
    expect(getStoredTheme()).toBe('dark');
  });

  it('persists light theme across landing, auth, and workspace keys together', () => {
    setStoredTheme('light');
    expect(getStoredTheme()).toBe('light');
    expect(localStorage.getItem('opspilot-theme')).toBe('light');
    expect(localStorage.getItem('opspilot-landing-theme')).toBe('light');
    expect(localStorage.getItem('opspilot-workspace-theme')).toBe('light');
  });

  it('switches once and synchronizes mounted views in Strict Mode', () => {
    const { result } = renderHook(() => [useOpsPilotTheme(), useOpsPilotTheme()], { reactStrictMode: true });
    act(() => result.current[0][1](current => current === 'dark' ? 'light' : 'dark'));
    expect(result.current.map(([theme]) => theme)).toEqual(['light', 'light']);
    expect(getStoredTheme()).toBe('light');
  });

  it('inherits legacy landing light theme if primary key is absent', () => {
    localStorage.setItem('opspilot-landing-theme', 'light');
    expect(getStoredTheme()).toBe('light');
  });
});
