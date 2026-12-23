"use client";

import { useRef, useState, type FormEvent } from "react";

const FALLBACK_ERROR = "Bağlantı kurulamadı. Tekrar deneyin.";

export function LoginForm({ target }: { target: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;

    setPending(true);
    setError(null);

    let message = FALLBACK_ERROR;
    try {
      const response = await fetch("/api/editor/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: inputRef.current?.value ?? "" }),
      });

      if (response.ok) {
        // A full load renders the header and target page with the new session.
        window.location.replace(target);
        return;
      }

      const body: { message?: unknown } = await response.json();
      if (typeof body.message === "string") message = body.message;
    } catch {
      // Keep the connection message.
    }

    setError(message);
    setPending(false);
    inputRef.current?.focus();
  };

  return (
    // method="post" keeps the password out of the URL if the form is submitted
    // before hydration.
    <form
      method="post"
      action="/api/editor/session"
      onSubmit={(event) => void handleSubmit(event)}
      className="mt-5"
    >
      <label htmlFor="editor-password" className="text-sm font-medium text-ink">
        Parola
      </label>
      <input
        ref={inputRef}
        id="editor-password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        maxLength={256}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "editor-password-error" : undefined}
        className="mt-1.5 block h-10 w-full rounded-lg border border-line bg-surface px-3 text-base text-ink transition-colors hover:border-[#a1a1aa]"
      />

      <div role="alert">
        {error ? (
          <p id="editor-password-error" className="mt-2 text-sm text-[#b91c1c]">
            {error}
          </p>
        ) : null}
      </div>

      <button
        type="submit"
        disabled={pending}
        className="mt-4 h-10 w-full rounded-lg bg-ink px-3.5 text-sm font-medium text-white transition-colors hover:bg-[#3f3f46] disabled:opacity-60"
      >
        {pending ? "Giriş yapılıyor…" : "Giriş yap"}
      </button>
    </form>
  );
}
