"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { nextTheme, themeCookie, type Theme } from "@/lib/theme";
import { MonitorIcon, MoonIcon, SunIcon } from "./icons";

const views = {
  system: { label: "sistem", Icon: MonitorIcon },
  light: { label: "açık", Icon: SunIcon },
  dark: { label: "koyu", Icon: MoonIcon },
};

function applyTheme(theme: Theme) {
  document.cookie = themeCookie(theme);
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

/** One button: system → light → dark. The colours change before the refresh. */
export function ThemeToggle({ theme: saved }: { theme: Theme }) {
  const router = useRouter();
  const [theme, setTheme] = useState(saved);
  const [, startTransition] = useTransition();
  const { label, Icon } = views[theme];
  const next = nextTheme(theme);
  const text = `Tema: ${label}. Değiştir: ${views[next].label}`;

  const change = () => {
    applyTheme(next);
    setTheme(next);
    // Brings the browser bar colour (theme-color) in line.
    startTransition(() => router.refresh());
  };

  return (
    <button
      type="button"
      onClick={change}
      aria-label={text}
      title={text}
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink transition-colors hover:border-line-hover"
    >
      <Icon className="size-4" />
    </button>
  );
}
