import { invoke } from '@tauri-apps/api/core';
import { create } from 'zustand';
import {
  applyThemeColors, DEFAULT_THEME_COLORS, isThemeColor, parseDesktopTheme,
  type DesktopTheme, type ResolvedTheme, type ThemeColors,
} from './colorTheme';

export type AppTheme = 'system' | 'light' | 'dark';
export type MailContentMode = 'auto' | 'light' | 'invert';

const APP_THEME_KEY = 'mc.appTheme';
const COLOR_THEME_KEY = 'mc.themeColors';
const MAIL_MODE_KEY = 'mc.mailContentMode';

function getStoredAppTheme(): AppTheme {
  const v = localStorage.getItem(APP_THEME_KEY);
  if (v === 'light' || v === 'dark' || v === 'system') return v;
  return 'system';
}

function getStoredMailMode(): MailContentMode {
  const v = localStorage.getItem(MAIL_MODE_KEY);
  if (v === 'auto' || v === 'light' || v === 'invert') return v;
  // Default to light for readability in dark app shells.
  return 'light';
}

function getStoredColors(): Record<ResolvedTheme, ThemeColors> {
  try {
    const saved = JSON.parse(localStorage.getItem(COLOR_THEME_KEY) ?? 'null');
    const read = (mode: ResolvedTheme): ThemeColors => ({
      accent: isThemeColor(saved?.[mode]?.accent) ? saved[mode].accent : null,
      surface: isThemeColor(saved?.[mode]?.surface) ? saved[mode].surface : null,
    });
    return { light: read('light'), dark: read('dark') };
  } catch {
    return { light: DEFAULT_THEME_COLORS, dark: DEFAULT_THEME_COLORS };
  }
}

/** "System" follows the theme file first: the desktop may not declare a preference. */
function resolveTheme(theme: AppTheme, desktop: DesktopTheme | null): ResolvedTheme {
  if (theme === 'light' || theme === 'dark') return theme;
  if (desktop) return desktop.mode;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(resolved: ResolvedTheme, colors: ThemeColors, desktop: DesktopTheme | null): void {
  document.documentElement.setAttribute('data-theme', resolved);
  // Native controls (checkboxes, scrollbars, datalist popups) follow this, not our CSS tokens.
  document.documentElement.style.colorScheme = resolved;
  applyThemeColors(document.documentElement.style, resolved, colors, desktop);
}

interface ThemeState {
  appTheme: AppTheme;
  mailContentMode: MailContentMode;
  resolvedTheme: ResolvedTheme;
  colors: Record<ResolvedTheme, ThemeColors>;
  /** Theme file shared by the desktop apps; null until read, or without one. */
  desktopTheme: DesktopTheme | null;
  loadDesktopTheme: () => Promise<void>;
  setThemeColor: (mode: ResolvedTheme, token: keyof ThemeColors, color: string) => void;
  resetThemeColors: (mode: ResolvedTheme) => void;
  setAppTheme: (theme: AppTheme) => void;
  setMailContentMode: (mode: MailContentMode) => void;
  applyAppTheme: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  appTheme: getStoredAppTheme(),
  mailContentMode: getStoredMailMode(),
  resolvedTheme: resolveTheme(getStoredAppTheme(), null),
  colors: getStoredColors(),
  desktopTheme: null,

  loadDesktopTheme: async () => {
    const desktopTheme = parseDesktopTheme(await invoke('desktop_theme'));
    if (!desktopTheme) return;
    set({ desktopTheme });
    get().applyAppTheme();
  },

  setThemeColor: (mode, token, color) => {
    if (!isThemeColor(color)) return;
    const current = get().colors;
    const colors = { ...current, [mode]: { ...current[mode], [token]: color } };
    localStorage.setItem(COLOR_THEME_KEY, JSON.stringify(colors));
    set({ colors });
    get().applyAppTheme();
  },

  resetThemeColors: (mode) => {
    const colors = { ...get().colors, [mode]: DEFAULT_THEME_COLORS };
    localStorage.setItem(COLOR_THEME_KEY, JSON.stringify(colors));
    set({ colors });
    get().applyAppTheme();
  },

  setAppTheme: (theme) => {
    localStorage.setItem(APP_THEME_KEY, theme);
    set({ appTheme: theme });
    get().applyAppTheme();
  },

  setMailContentMode: (mode) => {
    localStorage.setItem(MAIL_MODE_KEY, mode);
    set({ mailContentMode: mode });
  },

  applyAppTheme: () => {
    const state = get();
    const resolved = resolveTheme(state.appTheme, state.desktopTheme);
    applyTheme(resolved, state.colors[resolved], state.desktopTheme);
    if (state.resolvedTheme !== resolved) set({ resolvedTheme: resolved });
  },
}));
