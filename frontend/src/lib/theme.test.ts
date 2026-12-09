import { describe, expect, it, beforeEach } from 'vitest';
import { getStoredTheme, setStoredTheme } from './theme';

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

  it('inherits legacy landing light theme if primary key is absent', () => {
    localStorage.setItem('opspilot-landing-theme', 'light');
    expect(getStoredTheme()).toBe('light');
  });
});
