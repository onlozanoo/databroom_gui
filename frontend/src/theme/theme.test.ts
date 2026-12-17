import { afterEach, describe, expect, it, vi } from "vitest";

import { initTheme, resolveTheme, THEME_STORAGE_KEY, useTheme } from "./theme";

function mockSystemDark(dark: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches: dark && query.includes("dark"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  useTheme.setState({ preference: "system" });
});

describe("theme", () => {
  it("resolves 'system' from the OS preference", () => {
    mockSystemDark(true);
    expect(resolveTheme("system")).toBe("dark");
    mockSystemDark(false);
    expect(resolveTheme("system")).toBe("light");
  });

  it("applies and persists an explicit preference", () => {
    mockSystemDark(false);
    useTheme.getState().setPreference("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    useTheme.getState().setPreference("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("follows the system by default", () => {
    mockSystemDark(true);
    initTheme();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
