"use client";

import { useEffect, useRef, useState } from "react";
import { DownloadIcon } from "./icons";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice?: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function InstallButton() {
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
    };

    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const handleClick = async () => {
    if (promptEvent) {
      await promptEvent.prompt();
      setPromptEvent(null);
      return;
    }
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        data-install-button
        onClick={() => void handleClick()}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-xs font-medium text-ink transition-colors hover:border-line-hover"
        aria-label="Uygulamayı telefona yükle"
      >
        <DownloadIcon className="size-4" />
        <span className="hidden sm:inline">Yükle</span>
      </button>

      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === dialogRef.current) setOpen(false);
        }}
        className="m-auto w-[min(92vw,26rem)] rounded-xl border border-line bg-surface p-5 text-ink backdrop:bg-black/30"
        aria-labelledby="install-title"
      >
        <h2 id="install-title" className="text-base font-semibold">
          Uygulamayı yükle
        </h2>
        <p className="mt-1 text-sm text-muted">
          Panel tarayıcıda da çalışır; ana ekrana eklerseniz tam ekran açılır.
        </p>

        <dl className="mt-4 space-y-3 text-sm">
          <div>
            <dt className="font-medium text-ink">Android · Chrome</dt>
            <dd className="text-muted">
              Sağ üstteki menüden <span className="text-ink">Ana ekrana ekle</span>{" "}
              seçeneğini kullanın.
            </dd>
          </div>
          <div>
            <dt className="font-medium text-ink">iPhone · Safari</dt>
            <dd className="text-muted">
              Alttaki <span className="text-ink">Paylaş</span> düğmesine dokunup{" "}
              <span className="text-ink">Ana Ekrana Ekle</span> seçin.
            </dd>
          </div>
        </dl>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="rounded-lg bg-ink px-3.5 py-2 text-sm font-medium text-on-ink"
          >
            Anladım
          </button>
        </div>
      </dialog>
    </>
  );
}
