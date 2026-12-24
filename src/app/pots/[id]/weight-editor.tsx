"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type RefObject } from "react";
import type { WeightCreatePayload, WeightEntryDto } from "@/lib/experiment/contracts";
import { cn } from "@/lib/cn";
import {
  describeWeightPayload,
  isAmbiguousStatus,
  planWeightCreate,
  sameWeightFields,
  weightFormToPayload,
  weightFormValues,
} from "./forms";
import {
  Field,
  TextField,
  WriteDialog,
  sendWrite,
  type FieldErrors,
  type Recovery,
  type WriteResult,
} from "./write-dialog";
import { inputClass, secondaryButtonClass } from "@/components/form-classes";

export function AddWeightButton({ potId, csrfToken }: { potId: number; csrfToken: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  // A create whose outcome is unknown. It outlives the dialog, so closing and
  // reopening cannot turn the same weigh-in into a second entry.
  const [unconfirmed, setUnconfirmed] = useState<WeightCreatePayload | null>(null);
  const listIsStaleRef = useRef(false);

  const close = () => {
    setOpen(false);
    if (listIsStaleRef.current) router.refresh();
    listIsStaleRef.current = false;
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {unconfirmed && !open ? (
        <p className="text-sm text-warn">Son tartımın kaydedildiği doğrulanamadı.</p>
      ) : null}
      <button
        ref={openerRef}
        type="button"
        onClick={() => setOpen(true)}
        className={secondaryButtonClass}
      >
        {unconfirmed ? "Tartımı kontrol et" : "Tartım ekle"}
      </button>
      {open ? (
        <CreateWeightDialog
          potId={potId}
          csrfToken={csrfToken}
          unconfirmed={unconfirmed}
          onUnconfirmed={setUnconfirmed}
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

function CreateWeightDialog({
  potId,
  csrfToken,
  unconfirmed,
  onUnconfirmed,
  onSavedWhileOpen,
  openerRef,
  onClose,
}: {
  potId: number;
  csrfToken: string;
  unconfirmed: WeightCreatePayload | null;
  onUnconfirmed: (payload: WeightCreatePayload | null) => void;
  /** The list has a new entry but the dialog stays open with a draft. */
  onSavedWhileOpen: () => void;
  openerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const [values] = useState(() =>
    unconfirmed
      ? {
          grams: unconfirmed.grams,
          measuredAt: unconfirmed.measuredAt,
          measuredBy: unconfirmed.measuredBy,
          note: unconfirmed.note ?? "",
        }
      : weightFormValues(null, new Date()),
  );
  const [operationId, setOperationId] = useState(() => crypto.randomUUID() as string);
  const [notice, setNotice] = useState<"changed" | "first-saved" | null>(null);

  /** `hasNewerInput`: the form no longer shows what `payload` holds. */
  const submit = async (
    payload: WeightCreatePayload,
    hasNewerInput: boolean,
  ): Promise<WriteResult | null> => {
    const result = await sendWrite(`/api/pots/${potId}/weights`, "POST", csrfToken, payload);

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
    const plan = planWeightCreate(unconfirmed, weightFormToPayload(form, potId), operationId);
    if (plan.action === "send") return submit(plan.payload, false);
    setNotice("changed");
    return null;
  };

  const sendAsNew = (form: FormData) => {
    const id = crypto.randomUUID();
    setOperationId(id);
    onUnconfirmed(null);
    setNotice(null);
    return submit({ id, ...weightFormToPayload(form, potId) }, false);
  };

  let recovery: Recovery | null = null;
  if (unconfirmed) {
    recovery = {
      message:
        (notice === "changed" ? "Formu değiştirdiniz. " : "") +
        `Önceki kayıt ulaşmış olabilir: ${describeWeightPayload(unconfirmed)}. ` +
        "Önce onu yeniden gönderin; iki kez eklenmez. " +
        "Formu yeni kayıt olarak gönderirseniz iki ayrı tartım oluşabilir.",
      actions: [
        {
          label: "Önceki kaydı yeniden gönder",
          run: (form) =>
            submit(
              unconfirmed,
              !sameWeightFields(unconfirmed, weightFormToPayload(form, potId)),
            ),
        },
        { label: "Yeni kayıt olarak gönder", run: sendAsNew },
      ],
    };
  } else if (notice === "first-saved") {
    recovery = {
      message:
        "İlk gönderdiğiniz kayıt eklendi ve listede. Düzeltmek için bu pencereyi kapatıp " +
        "listedeki kaydı kullanın. Bu formu kaydederseniz ikinci bir tartım eklenir.",
      actions: [],
    };
  }

  return (
    <WriteDialog
      title="Tartım ekle"
      submitLabel="Kaydet"
      send={send}
      recovery={recovery}
      openerRef={openerRef}
      onClose={onClose}
    >
      {(errors) => <WeightFields values={values} errors={errors} />}
    </WriteDialog>
  );
}

export function WeightActions({
  entry,
  summary,
  csrfToken,
}: {
  entry: WeightEntryDto;
  /** Weight and time, to name the entry in button labels and the delete dialog. */
  summary: string;
  csrfToken: string;
}) {
  const [open, setOpen] = useState<"edit" | "delete" | null>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(null);

  return (
    <div className="flex gap-2">
      <button
        ref={editRef}
        type="button"
        onClick={() => setOpen("edit")}
        aria-label={`Düzelt: ${summary}`}
        className={secondaryButtonClass}
      >
        Düzelt
      </button>
      <button
        ref={deleteRef}
        type="button"
        onClick={() => setOpen("delete")}
        aria-label={`Sil: ${summary}`}
        className={cn(secondaryButtonClass, "text-danger")}
      >
        Sil
      </button>
      {open === "edit" ? (
        <EditWeightDialog
          entry={entry}
          csrfToken={csrfToken}
          openerRef={editRef}
          onClose={close}
        />
      ) : null}
      {open === "delete" ? (
        <DeleteWeightDialog
          entry={entry}
          summary={summary}
          csrfToken={csrfToken}
          openerRef={deleteRef}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

function EditWeightDialog({
  entry,
  csrfToken,
  openerRef,
  onClose,
}: {
  entry: WeightEntryDto;
  csrfToken: string;
  openerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  // Fixed while open: a correction keeps the version its values came from.
  const [opened] = useState(() => ({ entry, values: weightFormValues(entry, new Date()) }));
  const original = opened.entry;

  return (
    <WriteDialog
      title="Tartımı düzelt"
      submitLabel="Kaydet"
      send={(form) =>
        sendWrite(`/api/pots/${original.potId}/weights/${original.id}`, "PATCH", csrfToken, {
          expectedVersion: original.version,
          ...weightFormToPayload(form, original.potId, original),
        })
      }
      openerRef={openerRef}
      leavesOnReload
      onClose={onClose}
    >
      {(errors) => <WeightFields values={opened.values} errors={errors} />}
    </WriteDialog>
  );
}

function WeightFields({
  values,
  errors,
}: {
  values: ReturnType<typeof weightFormValues>;
  errors: FieldErrors;
}) {
  return (
    <>
      <TextField
        label="Ağırlık (g)"
        name="grams"
        inputMode="decimal"
        required
        autoComplete="off"
        defaultValue={values.grams}
        error={errors.grams}
      />
      <TextField
        label="Tartım zamanı"
        name="measuredAt"
        type="datetime-local"
        required
        defaultValue={values.measuredAt}
        hint="İstanbul saati"
        error={errors.measuredAt}
      />
      <TextField
        label="Ölçümü yapan"
        name="measuredBy"
        required
        maxLength={80}
        autoComplete="name"
        defaultValue={values.measuredBy}
        error={errors.measuredBy}
      />
      <Field label="Not (isteğe bağlı)" name="note" error={errors.note}>
        {(control) => (
          <textarea
            {...control}
            rows={3}
            maxLength={500}
            defaultValue={values.note}
            className={cn(inputClass, "py-2")}
          />
        )}
      </Field>
      <p className="text-xs text-muted">Ölçümü yapanın adı ve not herkese açık görünür.</p>
    </>
  );
}

function DeleteWeightDialog({
  entry,
  summary,
  csrfToken,
  openerRef,
  onClose,
}: {
  entry: WeightEntryDto;
  summary: string;
  csrfToken: string;
  openerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const [target] = useState({ entry, summary });
  const descriptionId = useId();

  return (
    <WriteDialog
      title="Tartımı sil"
      describedBy={descriptionId}
      submitLabel="Sil"
      pendingLabel="Siliniyor…"
      danger
      send={() =>
        sendWrite(
          `/api/pots/${target.entry.potId}/weights/${target.entry.id}`,
          "DELETE",
          csrfToken,
          { expectedVersion: target.entry.version },
        )
      }
      openerRef={openerRef}
      leavesOnSave
      leavesOnReload
      onClose={onClose}
    >
      {() => (
        <p id={descriptionId} className="text-sm text-ink">
          <strong className="font-semibold">{target.summary}</strong> tartımı kalıcı olarak
          silinecek.
        </p>
      )}
    </WriteDialog>
  );
}
