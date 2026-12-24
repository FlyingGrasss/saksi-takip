"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import {
  Field,
  TextField,
  WriteDialog,
  sendWrite,
  type FieldErrors,
} from "@/app/pots/[id]/write-dialog";
import { inputClass, secondaryButtonClass } from "@/components/form-classes";
import { AddRecord, RecordActions } from "@/app/watering/record-dialogs";
import { cn } from "@/lib/cn";
import { utcToIstanbulInput } from "@/lib/experiment/numbers";
import {
  JOURNAL_KINDS,
  JOURNAL_KIND_LABELS,
  MAX_BODY,
  MAX_NAME,
  MAX_TITLE,
  type JournalEntryDto,
  type JournalTaskDto,
} from "@/lib/journal/contracts";
import {
  ENTRIES_HEADING_ID,
  TASKS_HEADING_ID,
  USUAL_TASKS_ADDED_BY,
  describeEntry,
  entryFormToFields,
  entryFormValues,
  taskEditToFields,
  taskFormToFields,
  taskToggleToFields,
  type EntryFields,
  type TaskFields,
} from "./forms";

const ENTRIES_URL = "/api/journal-entries";
const TASKS_URL = "/api/journal-tasks";

export function RetryButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
      className={secondaryButtonClass}
    >
      {pending ? "Yükleniyor…" : "Tekrar dene"}
    </button>
  );
}

export function AddTaskButton({ day, csrfToken }: { day: string; csrfToken: string }) {
  return (
    <AddRecord<TaskFields>
      title="Görev ekle"
      checkLabel="Görevi kontrol et"
      unconfirmedText="Son görevin kaydedildiği doğrulanamadı."
      url={TASKS_URL}
      csrfToken={csrfToken}
      toFields={(form) => taskFormToFields(form, day)}
      describe={(fields) => fields.title}
    >
      {(initial, errors) => (
        <TaskFormFields title={initial?.title} addedBy={initial?.addedBy} errors={errors} />
      )}
    </AddRecord>
  );
}

/** One press adds the usual tasks this day does not have yet. */
export function AddUsualTasksButton({
  day,
  titles,
  csrfToken,
}: {
  day: string;
  titles: string[];
  csrfToken: string;
}) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Kept until the server confirms, so a retry cannot add a task twice.
  const idsRef = useRef(new Map<string, string>());

  const add = async () => {
    setSending(true);
    setError(null);
    for (const title of titles) {
      const key = `${day} ${title}`;
      const id = idsRef.current.get(key) ?? crypto.randomUUID();
      idsRef.current.set(key, id);
      const result = await sendWrite(TASKS_URL, "POST", csrfToken, {
        id,
        day,
        title,
        addedBy: USUAL_TASKS_ADDED_BY,
      });
      if (!result.ok) {
        setError(result.message);
        break;
      }
    }
    setSending(false);
    // Also after a failure: the tasks before it were added.
    startTransition(() => router.refresh());
  };

  const pending = sending || refreshing;
  return (
    <div className="space-y-2">
      <button type="button" onClick={add} disabled={pending} className={secondaryButtonClass}>
        {pending ? "Ekleniyor…" : "Günlük görevleri ekle"}
      </button>
      <p className="text-xs text-muted">Eklenecekler: {titles.join(", ")}.</p>
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    </div>
  );
}

export function TaskToggle({ task, csrfToken }: { task: JournalTaskDto; csrfToken: string }) {
  // Fixed while open: the change keeps the version its values came from.
  const [opened, setOpened] = useState<JournalTaskDto | null>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const label = task.completedAt ? "İşareti kaldır" : "Tamamla";

  return (
    <>
      <button
        ref={openerRef}
        type="button"
        onClick={() => setOpened(task)}
        aria-label={`${label}: ${task.title}`}
        className={secondaryButtonClass}
      >
        {label}
      </button>
      {opened ? (
        <WriteDialog
          title={opened.completedAt ? "İşareti kaldır" : "Görevi tamamla"}
          submitLabel={opened.completedAt ? "İşareti kaldır" : "Tamamla"}
          send={(form) =>
            sendWrite(`${TASKS_URL}/${opened.id}`, "PATCH", csrfToken, {
              ...taskToggleToFields(form, opened),
              expectedVersion: opened.version,
            })
          }
          openerRef={openerRef}
          onClose={() => setOpened(null)}
        >
          {(errors) => <ToggleFields task={opened} errors={errors} />}
        </WriteDialog>
      ) : null}
    </>
  );
}

function ToggleFields({ task, errors }: { task: JournalTaskDto; errors: FieldErrors }) {
  const [now] = useState(() => utcToIstanbulInput(new Date()));
  const title = <strong className="font-semibold [overflow-wrap:anywhere]">{task.title}</strong>;
  if (task.completedAt) {
    return (
      <p className="text-sm text-ink">
        {title} yeniden yapılacak olarak görünecek. Tamamlayan kişi ve zaman silinecek.
      </p>
    );
  }
  return (
    <>
      <p className="text-sm text-ink">{title}</p>
      <TextField
        label="Tamamlayan"
        name="completedBy"
        required
        maxLength={MAX_NAME}
        autoComplete="name"
        error={errors.completedBy}
      />
      <TextField
        label="Tamamlanma zamanı"
        name="completedAt"
        type="datetime-local"
        required
        defaultValue={now}
        hint="İstanbul saati"
        error={errors.completedAt}
      />
      <p className="text-xs text-muted">
        Bu işaret ölçüm kaydı oluşturmaz. Tartımları saksı sayfasından ekleyin.
      </p>
    </>
  );
}

export function TaskActions({ task, csrfToken }: { task: JournalTaskDto; csrfToken: string }) {
  return (
    <RecordActions
      record={task}
      summary={task.title}
      url={TASKS_URL}
      csrfToken={csrfToken}
      editTitle="Görevi düzelt"
      deleteTitle="Görevi sil"
      headingId={TASKS_HEADING_ID}
      toFields={taskEditToFields}
    >
      {(record, errors) => (
        <TaskFormFields title={record.title} addedBy={record.addedBy} errors={errors} />
      )}
    </RecordActions>
  );
}

function TaskFormFields({
  title,
  addedBy,
  errors,
}: {
  title?: string;
  addedBy?: string;
  errors: FieldErrors;
}) {
  return (
    <>
      <TextField
        label="Görev"
        name="title"
        required
        maxLength={MAX_TITLE}
        autoComplete="off"
        defaultValue={title}
        error={errors.title}
      />
      <TextField
        label="Ekleyen"
        name="addedBy"
        required
        maxLength={MAX_NAME}
        autoComplete="name"
        defaultValue={addedBy}
        error={errors.addedBy}
      />
      <p className="text-xs text-muted">Görev ve ad herkese açık görünür.</p>
    </>
  );
}

export function AddEntryButton({ day, csrfToken }: { day: string; csrfToken: string }) {
  return (
    <AddRecord<EntryFields>
      title="Kayıt ekle"
      checkLabel="Kaydı kontrol et"
      unconfirmedText="Son kaydın kaydedildiği doğrulanamadı."
      url={ENTRIES_URL}
      csrfToken={csrfToken}
      toFields={(form) => entryFormToFields(form)}
      describe={describeEntry}
    >
      {(initial, errors) => (
        <EntryFormFields
          initial={() => initial ?? entryFormValues(null, day, new Date())}
          photoHint
          errors={errors}
        />
      )}
    </AddRecord>
  );
}

export function EntryActions({
  entry,
  summary,
  day,
  csrfToken,
}: {
  entry: JournalEntryDto;
  summary: string;
  day: string;
  csrfToken: string;
}) {
  return (
    <RecordActions
      record={entry}
      summary={summary}
      url={ENTRIES_URL}
      csrfToken={csrfToken}
      editTitle="Kaydı düzelt"
      deleteTitle="Kaydı sil"
      headingId={ENTRIES_HEADING_ID}
      toFields={entryFormToFields}
    >
      {(record, errors) => (
        <EntryFormFields
          initial={() => entryFormValues(record, day, new Date())}
          errors={errors}
        />
      )}
    </RecordActions>
  );
}

function EntryFormFields({
  initial,
  photoHint = false,
  errors,
}: {
  /** Read once, when the dialog opens. */
  initial: () => EntryFields;
  photoHint?: boolean;
  errors: FieldErrors;
}) {
  const [values] = useState(initial);
  return (
    <>
      <Field label="Tür" name="kind" error={errors.kind}>
        {(control) => (
          <select
            {...control}
            required
            defaultValue={values.kind}
            className={cn(inputClass, "h-10")}
          >
            <option value="">Seçin</option>
            {JOURNAL_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {JOURNAL_KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Açıklama" name="body" error={errors.body}>
        {(control) => (
          <textarea
            {...control}
            rows={5}
            required
            maxLength={MAX_BODY}
            defaultValue={values.body}
            className={cn(inputClass, "py-2")}
          />
        )}
      </Field>
      <TextField
        label="Tarih ve saat"
        name="occurredAt"
        type="datetime-local"
        required
        defaultValue={values.occurredAt}
        hint="İstanbul saati. Kayıt bu tarihin gününde görünür."
        error={errors.occurredAt}
      />
      <TextField
        label="Kaydeden"
        name="recordedBy"
        required
        maxLength={MAX_NAME}
        autoComplete="name"
        defaultValue={values.recordedBy}
        error={errors.recordedBy}
      />
      <p className="text-xs text-muted">
        {photoHint ? "Kaydettikten sonra en fazla 3 fotoğraf ekleyebilirsiniz. " : ""}
        Açıklama, ad ve fotoğraflar herkese açık görünür.
      </p>
    </>
  );
}
