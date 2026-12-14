/** Class-based dark mode. `null` storage means follow the OS. */
export const THEME_STORAGE_KEY = "ss_theme";

export function resolveDark(stored: string | null, prefersDark: boolean): boolean {
  if (stored === "dark") return true;
  if (stored === "light") return false;
  return prefersDark;
}
