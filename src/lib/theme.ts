/** Shared by the server layout and the toggle. No cookie means "system". */
export const THEME_COOKIE = "tema";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** Browser bar colours; the same values as --color-surface in globals.css. */
export const THEME_COLOR = { light: "#ffffff", dark: "#18181b" } as const;

export function parseTheme(value: string | undefined): Theme {
  return value === "light" || value === "dark" ? value : "system";
}

export function nextTheme(theme: Theme): Theme {
  return THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
}

export function themeCookie(theme: Theme): string {
  const maxAge = theme === "system" ? 0 : 31_536_000;
  return `${THEME_COOKIE}=${theme}; path=/; max-age=${maxAge}; samesite=lax`;
}

export function themeColor(theme: Theme) {
  if (theme !== "system") return THEME_COLOR[theme];
  return [
    { media: "(prefers-color-scheme: light)", color: THEME_COLOR.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLOR.dark },
  ];
}
