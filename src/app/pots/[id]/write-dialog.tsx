"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { cn } from "@/lib/cn";
import { WEIGHTS_HEADING_ID } from "./forms";

export type FieldErrors = Record<string, string>;
export type WriteResult =
  | { ok: true }
  | {
      ok: false;
      /** 0 when no response arrived. */
      status: number;
      code: string | null;
      message: string;
      fieldErrors: FieldErrors;
    };

export const secondaryButtonClass =
  "inline-flex h-10 items-center justify-center rounded-lg border border-line bg-surface px-3.5 text-sm font-medium text-ink transition-colors hover:border-[#a1a1aa] disabled:opacity-60";

export const inputClass =
  "mt-1.5 block w-full min-w-0 rounded-lg border border-line bg-surface px-3 text-base text-ink transition-colors hover:border-[#a1a1aa] aria-invalid:border-[#b91c1c]";

// Without a limit a stalled connection would keep the dialog locked.
const JSON_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;

const FILE_TOO_LARGE = "Dosya en fazla 4 MB olabilir.";

export async function sendWrite(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  csrfToken: string,
  payload: FormData | object,
): Promise<WriteResult> {
  const isForm = payload instanceof FormData;
  try {
    const response = await fetch(url, {
      method,
      // The browser adds the multipart boundary itself.
      headers: {
        "x-csrf-token": csrfToken,
        ...(isForm ? {} : { "Content-Type": "application/json" }),
      },
      body: isForm ? payload : JSON.stringify(payload),
      signal: AbortSignal.timeout(isForm ? UPLOAD_TIMEOUT_MS : JSON_TIMEOUT_MS),
    });
    if (response.ok) return { ok: true };

    // The hosting platform can answer with a page instead of our JSON.
    const body = (await response.json().catch(() => ({}))) as {
      code?: string;
      message?: string;
      fieldErrors?: FieldErrors;
    };
    const fallback =
      response.status === 413 ? FILE_TOO_LARGE : "Şu anda kaydedilemiyor. Tekrar deneyin.";
    return {
      ok: false,
      status: response.status,
      code: body.code ?? null,
      message: body.message ?? fallback,
      fieldErrors: body.fieldErrors ?? {},
    };
  } catch {
    return {
      ok: false,
      status: 0,
      code: null,
      message: "Bağlantı kurulamadı. Tekrar deneyin.",
      fieldErrors: {},
    };
  }
}

export type Recovery = {
  message: string;
  actions: { label: string; run: (form: FormData) => Promise<WriteResult | null> }[];
};

/**
 * Modal form for one write. The native dialog gives the top layer, the focus
 * trap and an inert page; mount it only while it is open.
 * Failures never refresh the page: that could unmount the dialog and its draft.
 */
export function WriteDialog({
  title,
  describedBy,
  submitLabel,
  pendingLabel = "Kaydediliyor…",
  danger = false,
  send,
  recovery = null,
  openerRef,
  leavesOnSave = false,
  leavesOnReload = false,
  onClose,
  children,
}: {
  title: string;
  describedBy?: string;
  submitLabel: string;
  pendingLabel?: string;
  danger?: boolean;
  /** Null keeps the dialog open; the caller explains why through `recovery`. */
  send: (form: FormData) => Promise<WriteResult | null>;
  recovery?: Recovery | null;
  /** Gets the focus back. Safari does not focus clicked buttons, so it is passed in. */
  openerRef: RefObject<HTMLElement | null>;
  /** The refresh will remove the opener, so the weights heading gets the focus. */
  leavesOnSave?: boolean;
  leavesOnReload?: boolean;
  onClose: () => void;
  children: (errors: FieldErrors) => ReactNode;
}) {
  const router = useRouter();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const sendingRef = useRef(false);
  const openerLeavesRef = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Extract<WriteResult, { ok: false }> | null>(null);
  const [attempts, setAttempts] = useState(0);

  // number_taken is a 409 too, but the user can fix that one in the form.
  const isStale = failure?.code === "conflict" || failure?.code === "not_found";

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const opener = openerRef.current;
    const root = document.documentElement;
    const { overflow, paddingRight } = root.style;
    const scrollbar = window.innerWidth - root.clientWidth;
    root.style.overflow = "hidden";
    if (scrollbar > 0) root.style.paddingRight = `${scrollbar}px`;
    dialog.showModal();

    return () => {
      root.style.overflow = overflow;
      root.style.paddingRight = paddingRight;
      dialog.close();
      // After the commit: only then is it known whether the opener went too.
      queueMicrotask(() => {
        const target =
          opener?.isConnected && !openerLeavesRef.current
            ? opener
            : document.getElementById(WEIGHTS_HEADING_ID);
        target?.focus();
      });
    };
  }, [openerRef]);

  // Disabling the controls dropped the focus; put it where the user goes next.
  useEffect(() => {
    if (attempts === 0) return;
    const dialog = dialogRef.current;
    const next =
      dialog?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      dialog?.querySelector<HTMLElement>("[data-recovery]") ??
      dialog?.querySelector<HTMLElement>("[data-cancel]");
    next?.focus();
  }, [attempts]);

  const run = async (task: (form: FormData) => Promise<WriteResult | null>) => {
    if (sendingRef.current || !formRef.current) return;
    // Read first: disabled controls are left out of FormData.
    const form = new FormData(formRef.current);
    sendingRef.current = true;
    setPending(true);
    setFailure(null);

    const result = await task(form);

    sendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      openerLeavesRef.current = leavesOnSave;
      router.refresh();
      onClose();
      return;
    }
    setFailure(result);
    setAttempts((count) => count + 1);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(send);
  };

  const reload = () => {
    openerLeavesRef.current = leavesOnReload;
    router.refresh();
    onClose();
  };

  const handleCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    // Closing a file picker also fires "cancel", and that one bubbles up here.
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (!pending) onClose();
  };

  const handleNativeClose = () => {
    // Browsers may force a close on a repeated Escape without asking.
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    if (pending) dialog.showModal();
    else onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onCancel={handleCancel}
      onClose={handleNativeClose}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-xl border border-line bg-surface p-0 text-left text-ink shadow-lg backdrop:bg-black/40"
    >
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <h2 id={titleId} className="border-b border-line px-4 py-3 text-base font-semibold sm:px-5">
          {title}
        </h2>

        {/* Outside the form: screen readers may hold back changes in a busy region. */}
        <div className={cn((failure || recovery) && "border-b border-line px-4 py-3 sm:px-5")}>
          <div role="alert" className="space-y-1 text-sm">
            {failure ? <p className="text-[#b91c1c]">{failure.message}</p> : null}
            {isStale && !danger ? (
              <p className="text-ink">
                Yazdıklarınız duruyor. Güncel kaydı yüklerseniz bu pencere kapanır ve
                yazdıklarınız silinir.
              </p>
            ) : null}
            {recovery ? <p className="text-ink">{recovery.message}</p> : null}
          </div>
          {isStale || recovery?.actions.length ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {isStale ? (
                <button
                  type="button"
                  data-recovery
                  onClick={reload}
                  disabled={pending}
                  className={secondaryButtonClass}
                >
                  Güncel kaydı yükle
                </button>
              ) : null}
              {recovery?.actions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  data-recovery
                  onClick={() => void run(action.run)}
                  disabled={pending}
                  className={secondaryButtonClass}
                >
                  {action.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <form
          ref={formRef}
          noValidate
          onSubmit={handleSubmit}
          aria-busy={pending}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
            <fieldset disabled={pending} className="min-w-0 space-y-4 disabled:opacity-60">
              {children(failure?.fieldErrors ?? {})}
            </fieldset>
          </div>
          <div className="flex justify-end gap-2 border-t border-line px-4 py-3 sm:px-5">
            <button
              type="button"
              data-cancel
              onClick={onClose}
              disabled={pending}
              className={secondaryButtonClass}
            >
              Vazgeç
            </button>
            <button
              type="submit"
              disabled={pending}
              className={cn(
                "h-10 rounded-lg px-3.5 text-sm font-medium text-white transition-colors disabled:opacity-60",
                danger ? "bg-[#b91c1c] hover:bg-[#991b1b]" : "bg-ink hover:bg-[#3f3f46]",
              )}
            >
              {pending ? pendingLabel : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
type FieldControlProps = {
  id: string;
  name: string;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
};

/** Label, hint and error around any control. */
export function Field({
  label,
  name,
  hint,
  error,
  children,
}: {
  label: string;
  name: string;
  hint?: string;
  error?: string;
  children: (control: FieldControlProps) => ReactNode;
}) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      {children({
        id,
        name,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": describedBy || undefined,
      })}
      {hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-sm text-[#b91c1c]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({
  label,
  name,
  hint,
  error,
  ...input
}: {
  label: string;
  name: string;
  hint?: string;
  error?: string;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "name" | "id" | "className">) {
  return (
    <Field label={label} name={name} hint={hint} error={error}>
      {(control) => <input {...input} {...control} className={cn(inputClass, "h-10")} />}
    </Field>
  );
}
