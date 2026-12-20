import { THEME } from "@excalidraw/excalidraw";
import { useSyncExternalStore } from "react";

import type { Theme } from "@excalidraw/element/types";

import { STORAGE_KEYS } from "./app_constants";

export type AppTheme = Theme | "system";

const getDarkThemeMediaQuery = (): MediaQueryList | undefined =>
  window.matchMedia?.("(prefers-color-scheme: dark)");

const isAppTheme = (value: unknown): value is AppTheme =>
  value === THEME.LIGHT || value === THEME.DARK || value === "system";

const readStoredTheme = (): AppTheme => {
  try {
    const stored = localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_THEME);
    return isAppTheme(stored) ? stored : THEME.LIGHT;
  } catch {
    return THEME.LIGHT;
  }
};

const resolveTheme = (appTheme: AppTheme): Theme =>
  appTheme === "system"
    ? getDarkThemeMediaQuery()?.matches
      ? THEME.DARK
      : THEME.LIGHT
    : appTheme;

// one theme for the whole window: the gallery, the search, the settings and
// the editor read the same value, and the app's other windows follow through
// the `storage` event
type ThemeState = { appTheme: AppTheme; editorTheme: Theme };

let state: ThemeState | null = null;
const listeners = new Set<() => void>();

// the scroll bars, form controls and the like follow the theme too (a Mac
// with a mouse always shows the scroll bars, white unless told otherwise)
const applyColorScheme = (theme: Theme) => {
  document.documentElement.style.colorScheme = theme;
};

const getState = (): ThemeState => {
  if (!state) {
    const appTheme = readStoredTheme();
    state = { appTheme, editorTheme: resolveTheme(appTheme) };
    applyColorScheme(state.editorTheme);
  }
  return state;
};

const update = (appTheme: AppTheme) => {
  const editorTheme = resolveTheme(appTheme);
  const current = getState();
  if (current.appTheme === appTheme && current.editorTheme === editorTheme) {
    return;
  }
  state = { appTheme, editorTheme };
  applyColorScheme(editorTheme);
  listeners.forEach((listener) => listener());
};

export const setAppTheme = (appTheme: AppTheme) => {
  try {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_THEME, appTheme);
  } catch {
    // still applied in this window
  }
  update(appTheme);
};

const handleStorage = (event: StorageEvent) => {
  if (event.key === STORAGE_KEYS.LOCAL_STORAGE_THEME) {
    update(readStoredTheme());
  }
};

const handleSystemChange = () => update(getState().appTheme);

const subscribe = (listener: () => void) => {
  if (!listeners.size) {
    window.addEventListener("storage", handleStorage);
    getDarkThemeMediaQuery()?.addEventListener("change", handleSystemChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener("storage", handleStorage);
      getDarkThemeMediaQuery()?.removeEventListener(
        "change",
        handleSystemChange,
      );
    }
  };
};

/** for tests: the next read comes from localStorage again */
export const resetAppThemeCache = () => {
  state = null;
};

export const useHandleAppTheme = () => {
  const { appTheme, editorTheme } = useSyncExternalStore(subscribe, getState);
  return { editorTheme, appTheme, setAppTheme };
};
