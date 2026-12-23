"use client";

import { useId, useLayoutEffect, useRef, type RefObject } from "react";
import { dangerButton, primaryButton, secondaryButton } from "./styles";

/** Mount it to open it. The native modal keeps focus inside and the page inert. */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  cancelLabel = "Vazgeç",
  danger = true,
  alternative,
  pending = false,
  error = null,
  openerRef,
  onConfirm,
  onCancel,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  /** A second, less recommended way forward. */
  alternative?: { label: string; onClick: () => void };
  pending?: boolean;
  error?: string | null;
  /** Safari does not focus clicked buttons, so the opener is passed explicitly. */
  openerRef: RefObject<HTMLElement | null>;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);

  // Layout effect: the cleanup runs while the dialog is still in the document.
  useLayoutEffect(() => {
    const dialog = ref.current;
    const opener = openerRef.current;
    const root = document.documentElement;
    const { overflow, paddingRight } = root.style;
    const scrollbar = window.innerWidth - root.clientWidth;

    root.style.overflow = "hidden";
    if (scrollbar > 0) root.style.paddingRight = `${scrollbar}px`;
    dialog?.showModal();

    return () => {
      root.style.overflow = overflow;
      root.style.paddingRight = paddingRight;
      dialog?.close();
      opener?.focus();
    };
  }, [openerRef]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onCancel();
      }}
      onClose={(event) => {
        // Browsers may force-close on a repeated Escape.
        if (event.currentTarget.open) return;
        if (pending) event.currentTarget.showModal();
        else onCancel();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-line bg-surface p-5 text-ink shadow-lg backdrop:bg-black/40"
    >
      <h2 id={`${id}-title`} className="text-base font-semibold">
        {title}
      </h2>
      <p
        id={`${id}-description`}
        className="mt-1 text-sm text-muted [overflow-wrap:anywhere]"
      >
        {description}
      </p>
      <div role="alert">
        {error ? <p className="mt-3 text-sm text-[#b91c1c]">{error}</p> : null}
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={pending} className={secondaryButton}>
          {cancelLabel}
        </button>
        {alternative ? (
          <button
            type="button"
            onClick={alternative.onClick}
            disabled={pending}
            className={secondaryButton}
          >
            {alternative.label}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onConfirm}
          disabled={pending}
          aria-busy={pending}
          className={danger ? dangerButton : primaryButton}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
