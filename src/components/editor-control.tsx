"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { LockIcon, LogoutIcon } from "./icons";

const controlClass =
  "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-xs font-medium text-ink transition-colors hover:border-line-hover disabled:opacity-60";

// Icon only where the header is tight: phones, and tablets that also show the nav.
const labelClass = "hidden sm:inline lg:hidden xl:inline";

export function EditorControl({ csrfToken }: { csrfToken: string | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refreshing, startTransition] = useTransition();

  if (!csrfToken) {
    const href =
      pathname === "/" || pathname.startsWith("/editor")
        ? "/editor/login"
        : `/editor/login?next=${encodeURIComponent(pathname)}`;

    return (
      <Link
        href={href}
        aria-label="Düzenleme girişi"
        title="Düzenleme girişi"
        className={controlClass}
      >
        <LockIcon className="size-4" />
        <span className={labelClass}>Düzenleme girişi</span>
      </Link>
    );
  }

  const logout = async () => {
    setSending(true);
    setFailed(false);
    try {
      const response = await fetch("/api/editor/logout", {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
      });
      // 401 means the session had already ended.
      setFailed(!response.ok && response.status !== 401);
    } catch {
      setFailed(true);
    }
    setSending(false);
    // Also after a failure: another tab may have replaced the session token.
    startTransition(() => router.refresh());
  };

  const pending = sending || refreshing;

  return (
    <>
      <button
        type="button"
        onClick={() => void logout()}
        disabled={pending}
        aria-busy={pending}
        aria-label="Çıkış yap"
        title="Çıkış yap"
        className={controlClass}
      >
        <LogoutIcon className="size-4" />
        <span className={labelClass}>Çıkış yap</span>
      </button>
      <div role="alert">
        {failed ? (
          <p className="absolute right-4 top-full mt-2 rounded-lg border border-danger-line bg-danger-surface px-3 py-2 text-xs text-danger sm:right-6">
            Çıkış yapılamadı. Tekrar deneyin.
          </p>
        ) : null}
      </div>
    </>
  );
}
