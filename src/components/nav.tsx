"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isExperimentPath } from "@/app/experiment/links";
import { cn } from "@/lib/cn";
import { ChartIcon, ClipboardIcon, DropIcon, FlaskIcon, GridIcon, HistoryIcon } from "./icons";

/** `short` fits the six-item phone bar; the full label stays its accessible name. */
const items = [
  { href: "/", label: "Panel", Icon: GridIcon },
  { href: "/history", label: "Geçmiş", Icon: HistoryIcon },
  { href: "/watering", label: "Sulama", Icon: DropIcon },
  { href: "/lab-results", label: "Laboratuvar", short: "Lab", Icon: FlaskIcon },
  { href: "/analysis", label: "Analiz", Icon: ChartIcon },
  { href: "/experiment", label: "Deney", Icon: ClipboardIcon },
];

function isActive(pathname: string, href: string) {
  if (href === "/") {
    return pathname === "/" || pathname.startsWith("/pots");
  }
  if (href === "/experiment") return isExperimentPath(pathname);
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function MainNav({ variant }: { variant: "top" | "bottom" }) {
  const pathname = usePathname();

  if (variant === "bottom") {
    return (
      <nav
        aria-label="Ana menü"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur lg:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <ul className="mx-auto flex max-w-lg items-stretch justify-around px-2">
          {items.map(({ href, label, short, Icon }) => {
            const active = isActive(pathname, href);
            return (
              <li key={href} className="min-w-0 flex-1">
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  aria-label={short ? label : undefined}
                  className={cn(
                    "flex flex-col items-center gap-1 px-1 py-2.5 text-[11px] font-medium transition-colors",
                    active ? "text-ink" : "text-muted hover:text-ink",
                  )}
                >
                  <Icon className="size-5" />
                  {short ?? label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    );
  }

  return (
    <nav aria-label="Ana menü" className="hidden items-center gap-1 lg:flex">
      {items.map(({ href, label }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
              active
                ? "bg-subtle text-ink"
                : "text-muted hover:bg-subtle hover:text-ink",
            )}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
