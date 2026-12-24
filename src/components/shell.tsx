import Link from "next/link";
import type { ReactNode } from "react";
import { MainNav } from "./nav";
import { LeafIcon } from "./icons";
import { ModeToggle } from "./mode-toggle";
import { InstallButton } from "./install-button";
import { EditorControl } from "./editor-control";
import { ThemeToggle } from "./theme-toggle";
import { getEditorSession } from "@/lib/editor/guard";
import { hasDatabase } from "@/lib/readings";
import type { Theme } from "@/lib/theme";
import { resolveViewMode } from "@/lib/view-mode";

export async function AppShell({ children, theme }: { children: ReactNode; theme: Theme }) {
  const [mode, editor] = await Promise.all([resolveViewMode(), getEditorSession()]);

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:border focus:border-line focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-ink focus:shadow-lg"
      >
        İçeriğe geç
      </a>

      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
          <Link href="/" className="flex min-w-0 items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent text-on-accent">
              <LeafIcon className="size-4" />
            </span>
            <span className="truncate text-sm font-semibold tracking-tight text-ink">
              Saksı Takip
            </span>
          </Link>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <ModeToggle mode={mode} canLive={hasDatabase()} />
            <ThemeToggle theme={theme} />
            <InstallButton />
            <EditorControl csrfToken={editor?.csrfToken ?? null} />
            <MainNav variant="top" />
          </div>
        </div>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 sm:px-6 lg:pb-10"
      >
        {children}
      </main>

      <MainNav variant="bottom" />
    </>
  );
}
