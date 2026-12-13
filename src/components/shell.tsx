import Link from "next/link";
import type { ReactNode } from "react";
import { MainNav } from "./nav";
import { LeafIcon } from "./icons";
import { Pill } from "./ui";
import { isDemoMode } from "@/lib/readings";

export function AppShell({ children }: { children: ReactNode }) {
  const demo = isDemoMode();

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:border focus:border-line focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-ink focus:shadow-lg"
      >
        İçeriğe geç
      </a>

      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-accent text-white">
              <LeafIcon className="size-4" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-ink">
              Saksı Takip
            </span>
            {demo ? (
              <Pill tone="neutral" className="ml-1 hidden sm:inline-flex">
                Demo
              </Pill>
            ) : null}
          </Link>
          <MainNav variant="top" />
        </div>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 sm:px-6 md:pb-10"
      >
        {children}
      </main>

      <MainNav variant="bottom" />
    </>
  );
}
