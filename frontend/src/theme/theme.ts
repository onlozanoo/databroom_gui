import { useSyncExternalStore } from "react";
import { create } from "zustand";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "databroom.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

function readPreference(): ThemePreference {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
}

function systemPrefersDark(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches;
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === "system") return systemPrefersDark() ? "dark" : "light";
  return preference;
}

function apply(preference: ThemePreference): void {
  document.documentElement.dataset.theme = resolveTheme(preference);
}

interface ThemeState {
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
}

export const useTheme = create<ThemeState>((set) => ({
  preference: readPreference(),
  setPreference: (preference) => {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
    apply(preference);
    set({ preference });
  },
}));

function onSystemChange(listener: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => {};
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/** The theme on screen, for what CSS cannot choose (a picture). */
export function useResolvedTheme(): ResolvedTheme {
  const system = useSyncExternalStore(onSystemChange, systemPrefersDark) ? "dark" : "light";
  const preference = useTheme((state) => state.preference);
  return preference === "system" ? system : preference;
}

/** Applies the saved theme and follows the OS while the preference is "system". */
export function initTheme(): () => void {
  apply(useTheme.getState().preference);
  if (typeof window.matchMedia !== "function") return () => {};
  const media = window.matchMedia(DARK_QUERY);
  const onChange = () => {
    if (useTheme.getState().preference === "system") apply("system");
  };
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
