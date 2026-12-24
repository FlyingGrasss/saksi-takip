"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { isAmbiguousStatus } from "@/app/pots/[id]/forms";
import {
  WriteDialog,
  sendWrite,
  type FieldErrors,
  type Recovery,
  type WriteResult,
} from "@/app/pots/[id]/write-dialog";
import { secondaryButtonClass } from "@/components/form-classes";
import { cn } from "@/lib/cn";
import { planCreate, sameFields } from "./forms";

// The weigh-in dialogs' behaviour, shared by waterings and pump trials.

type Stored<F> = F & { id: string };

type CreateProps<F extends object> = {
  title: string;
  url: string;
  csrfToken: string;
  toFields: (form: FormData) => F;
  describe: (fields: F) => string;
  /** `initial` holds an unconfirmed earlier attempt, or null for a blank form. */
  children: (initial: F | null, errors: FieldErrors) => ReactNode;
};

export function AddRecord<F extends object>({
  checkLabel,
  unconfirmedText,
  ...props
}: CreateProps<F> & { checkLabel: string; unconfirmedText: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  // A create whose outcome is unknown. It outlives the dialog, so closing and
  // reopening cannot turn the same record into a second one.
  const [unconfirmed, setUnconfirmed] = useState<Stored<F> | null>(null);
  const listIsStaleRef = useRef(false);

  const close = () => {
    setOpen(false);
    if (listIsStaleRef.current) router.refresh();
    listIsStaleRef.current = false;
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {unconfirmed && !open ? <p className="text-sm text-warn">{unconfirmedText}</p> : null}
      <button
        ref={openerRef}
        type="button"
        onClick={() => setOpen(true)}
        className={secondaryButtonClass}
      >
        {unconfirmed ? checkLabel : props.title}
      </button>
      {open ? (
        <CreateDialog
          {...props}
          unconfirmed={unconfirmed}
          onUnconfirmed={(payload) => setUnconfirmed(payload)}
          onSavedWhileOpen={() => {
            listIsStaleRef.current = true;
          }}
          openerRef={openerRef}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

function CreateDialog<F extends object>({
  title,
  url,
  csrfToken,
  toFields,
  describe,
  children,
  unconfirmed,
  onUnconfirmed,
  onSavedWhileOpen,
  openerRef,
  onClose,
}: CreateProps<F> & {
  unconfirmed: Stored<F> | null;
  onUnconfirmed: (payload: Stored<F> | null) => void;
  /** The list has a new entry but the dialog stays open with a draft. */
  onSavedWhileOpen: () => void;
  openerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const [opened] = useState({ initial: unconfirmed });
  const [operationId, setOperationId] = useState(() => crypto.randomUUID() as string);
  const [notice, setNotice] = useState<"changed" | "first-saved" | null>(null);

  /** `hasNewerInput`: the form no longer shows what `payload` holds. */
  const submit = async (
    payload: Stored<F>,
    hasNewerInput: boolean,
  ): Promise<WriteResult | null> => {
    const result = await sendWrite(url, "POST", csrfToken, payload);

    // 409: this id already stored other content, so the first version is saved.
    if (result.ok || result.status === 409) {
      onUnconfirmed(null);
      if (result.ok && !hasNewerInput) return result;
      setOperationId(crypto.randomUUID());
      setNotice("first-saved");
      onSavedWhileOpen();
      return null;
    }
    if (isAmbiguousStatus(result.status)) {
      onUnconfirmed(payload);
      setNotice(null);
    }
    return result;
  };

  const send = async (form: FormData) => {
    const plan = planCreate(unconfirmed, toFields(form), operationId);
    if (plan.action === "send") return submit(plan.payload, false);
    setNotice("changed");
    return null;
  };

  const sendAsNew = (form: FormData) => {
    const id = crypto.randomUUID();
    setOperationId(id);
    onUnconfirmed(null);
    setNotice(null);
    return submit({ ...toFields(form), id }, false);
  };

  let recovery: Recovery | null = null;
  if (unconfirmed) {
    recovery = {
      message:
        (notice === "changed" ? "Formu değiştirdiniz. " : "") +
        `Önceki kayıt ulaşmış olabilir: ${describe(unconfirmed)}. ` +
        "Önce onu yeniden gönderin; iki kez eklenmez. " +
        "Formu yeni kayıt olarak gönderirseniz iki ayrı kayıt oluşabilir.",
      actions: [
        {
          label: "Önceki kaydı yeniden gönder",
          run: (form) =>
            submit(unconfirmed, !sameFields<object>(unconfirmed, toFields(form))),
        },
        { label: "Yeni kayıt olarak gönder", run: sendAsNew },
      ],
    };
  } else if (notice === "first-saved") {
    recovery = {
      message:
        "İlk gönderdiğiniz kayıt eklendi ve listede. Düzeltmek için bu pencereyi kapatıp " +
        "listedeki kaydı kullanın. Bu formu kaydederseniz ikinci bir kayıt eklenir.",
      actions: [],
    };
  }

  return (
    <WriteDialog
      title={title}
      submitLabel="Kaydet"
      send={send}
      recovery={recovery}
      openerRef={openerRef}
      onClose={onClose}
    >
      {(errors) => children(opened.initial, errors)}
    </WriteDialog>
  );
}

type EditableRecord = { id: string; version: number };

type ChangeProps<R extends EditableRecord> = {
  record: R;
  /** Amount and time, to name the entry in button labels and the delete dialog. */
  summary: string;
  /** Collection URL; the record id is appended. */
  url: string;
  csrfToken: string;
};

export function RecordActions<R extends EditableRecord>({
  editTitle,
  deleteTitle,
  headingId,
  toFields,
  children,
  ...change
}: ChangeProps<R> & {
  editTitle: string;
  deleteTitle: string;
  /** Gets the focus when the row, and with it the opener, goes away. */
  headingId: string;
  toFields: (form: FormData, original: R) => object;
  children: (record: R, errors: FieldErrors) => ReactNode;
}) {
  const [open, setOpen] = useState<"edit" | "delete" | null>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const rowLeavesRef = useRef(false);
  const savedRef = useRef(false);
  const close = () => setOpen(null);

  // A saved edit can move the row out of the current filter or page, and the
  // refresh then removes the focused button.
  useEffect(
    () => () => {
      if (savedRef.current && document.activeElement === document.body) {
        document.getElementById(headingId)?.focus();
      }
    },
    [headingId],
  );

  // WriteDialog falls back to the weigh-in heading, which this page lacks. Its
  // cleanup queues the focus first, so this one runs after it and wins.
  useEffect(() => {
    if (open !== null || !rowLeavesRef.current) return;
    rowLeavesRef.current = false;
    queueMicrotask(() => document.getElementById(headingId)?.focus());
  }, [open, headingId]);

  const track = async (request: Promise<WriteResult>, removes: boolean) => {
    const result = await request;
    savedRef.current = result.ok;
    rowLeavesRef.current = result.ok ? removes : result.status === 404 || result.status === 409;
    return result;
  };

  return (
    <div className="flex gap-2">
      <button
        ref={editRef}
        type="button"
        onClick={() => setOpen("edit")}
        aria-label={`Düzelt: ${change.summary}`}
        className={secondaryButtonClass}
      >
        Düzelt
      </button>
      <button
        ref={deleteRef}
        type="button"
        onClick={() => setOpen("delete")}
        aria-label={`Sil: ${change.summary}`}
        className={cn(secondaryButtonClass, "text-danger")}
      >
        Sil
      </button>
      {open === "edit" ? (
        <EditDialog
          {...change}
          title={editTitle}
          toFields={toFields}
          track={track}
          openerRef={editRef}
          onClose={close}
        >
          {children}
        </EditDialog>
      ) : null}
      {open === "delete" ? (
        <DeleteDialog
          {...change}
          title={deleteTitle}
          track={track}
          openerRef={deleteRef}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

type OpenProps = {
  title: string;
  track: (request: Promise<WriteResult>, removes: boolean) => Promise<WriteResult>;
  openerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
};

function EditDialog<R extends EditableRecord>({
  record,
  url,
  csrfToken,
  title,
  toFields,
  track,
  openerRef,
  onClose,
  children,
}: ChangeProps<R> &
  OpenProps & {
    toFields: (form: FormData, original: R) => object;
    children: (record: R, errors: FieldErrors) => ReactNode;
  }) {
  // Fixed while open: a correction keeps the version its values came from.
  const [opened] = useState({ record });
  const original = opened.record;

  return (
    <WriteDialog
      title={title}
      submitLabel="Kaydet"
      send={(form) =>
        track(
          sendWrite(`${url}/${original.id}`, "PATCH", csrfToken, {
            ...toFields(form, original),
            expectedVersion: original.version,
          }),
          false,
        )
      }
      openerRef={openerRef}
      onClose={onClose}
    >
      {(errors) => children(original, errors)}
    </WriteDialog>
  );
}

function DeleteDialog<R extends EditableRecord>({
  record,
  summary,
  url,
  csrfToken,
  title,
  track,
  openerRef,
  onClose,
}: ChangeProps<R> & OpenProps) {
  const [target] = useState({ record, summary });
  const descriptionId = useId();

  return (
    <WriteDialog
      title={title}
      describedBy={descriptionId}
      submitLabel="Sil"
      pendingLabel="Siliniyor…"
      danger
      send={() =>
        track(
          sendWrite(`${url}/${target.record.id}`, "DELETE", csrfToken, {
            expectedVersion: target.record.version,
          }),
          true,
        )
      }
      openerRef={openerRef}
      onClose={onClose}
    >
      {() => (
        <p id={descriptionId} className="text-sm text-ink">
          <strong className="font-semibold">{target.summary}</strong> kaydı kalıcı olarak silinecek.
        </p>
      )}
    </WriteDialog>
  );
}
