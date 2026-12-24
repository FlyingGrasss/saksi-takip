"use client";

import { useRef, useState, type RefObject } from "react";
import {
  MOISTURE_GROUPS,
  MOISTURE_GROUP_LABELS,
  type PotDto,
} from "@/lib/experiment/contracts";
import { cn } from "@/lib/cn";
import { potFormToPayload, potFormValues } from "./forms";
import { PHOTO_ACCEPT, preparePhoto, type PhotoResult } from "./photo";
import {
  Field,
  TextField,
  WriteDialog,
  sendWrite,
  type WriteResult,
} from "./write-dialog";
import { inputClass, secondaryButtonClass } from "@/components/form-classes";

type PhotoState =
  | { status: "none" | "preparing" | "ready" }
  | { status: "failed"; message: string };

export function EditPotButton({ pot, csrfToken }: { pot: PotDto; csrfToken: string }) {
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        ref={openerRef}
        type="button"
        onClick={() => setOpen(true)}
        className={secondaryButtonClass}
      >
        Profili düzenle
      </button>
      {open ? (
        <PotDialog
          pot={pot}
          csrfToken={csrfToken}
          openerRef={openerRef}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function PotDialog({
  pot,
  csrfToken,
  openerRef,
  onClose,
}: {
  pot: PotDto;
  csrfToken: string;
  openerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  // Fixed when the dialog opens: a background refresh must not pair these
  // values with a newer version and overwrite someone else's change.
  const [opened] = useState(() => ({
    values: potFormValues(pot),
    version: pot.version,
    hasPhoto: pot.asset !== null,
  }));
  const [photo, setPhoto] = useState<PhotoState>({ status: "none" });
  const photoInputRef = useRef<HTMLInputElement>(null);
  // One preparation per chosen file: every submit, including retries, awaits it.
  const photoTaskRef = useRef<Promise<PhotoResult> | null>(null);
  const { values } = opened;

  const choosePhoto = (file: File | undefined) => {
    if (!file) {
      photoTaskRef.current = null;
      setPhoto({ status: "none" });
      return;
    }
    const task = preparePhoto(file);
    photoTaskRef.current = task;
    setPhoto({ status: "preparing" });
    void task.then((result) => {
      // A later choice has its own task.
      if (photoTaskRef.current !== task) return;
      setPhoto(result.ok ? { status: "ready" } : { status: "failed", message: result.message });
    });
  };

  const clearPhoto = () => {
    if (photoInputRef.current) photoInputRef.current.value = "";
    choosePhoto(undefined);
    photoInputRef.current?.focus();
  };

  const send = async (form: FormData): Promise<WriteResult> => {
    const prepared = await photoTaskRef.current;
    if (prepared && !prepared.ok) {
      // The field already shows the reason.
      return {
        ok: false,
        status: 0,
        code: null,
        message: "Formdaki hataları düzeltin.",
        fieldErrors: {},
      };
    }

    const body = new FormData();
    body.set("metadata", JSON.stringify(potFormToPayload(form, opened.version)));
    if (prepared) body.set("file", prepared.file);
    const result = await sendWrite(`/api/pots/${pot.id}`, "PATCH", csrfToken, body);
    // Size and type problems can only come from the photo.
    if (!result.ok && prepared && (result.status === 413 || result.status === 415)) {
      return { ...result, fieldErrors: { file: result.message } };
    }
    return result;
  };

  return (
    <WriteDialog
      title="Saksı profilini düzenle"
      submitLabel="Kaydet"
      send={send}
      openerRef={openerRef}
      onClose={onClose}
    >
      {(errors) => (
        <>
          <TextField
            label="Saksı numarası"
            name="number"
            inputMode="numeric"
            required
            maxLength={3}
            autoComplete="off"
            defaultValue={values.number}
            hint={`Yalnızca etikettir. Elektrot kanalı ${pot.id} olarak kalır.`}
            error={errors.number}
          />
          <TextField
            label="Ad"
            name="name"
            maxLength={80}
            autoComplete="off"
            defaultValue={values.name}
            hint="Herkese açık görünür."
            error={errors.name}
          />
          <Field label="Deney grubu" name="moistureGroup" error={errors.moistureGroup}>
            {(control) => (
              <select
                {...control}
                defaultValue={values.moistureGroup}
                className={cn(inputClass, "h-10")}
              >
                <option value="">Seçilmedi</option>
                {MOISTURE_GROUPS.map((group) => (
                  <option key={group} value={group}>
                    {MOISTURE_GROUP_LABELS[group]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="grid gap-4 min-[420px]:grid-cols-2">
            <TextField
              label="Başlangıç ağırlığı (g)"
              name="startWeightG"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={values.startWeightG}
              error={errors.startWeightG}
            />
            <TextField
              label="Hedef ağırlık (g)"
              name="targetWeightG"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={values.targetWeightG}
              error={errors.targetWeightG}
            />
            <TextField
              label="Hedef nem alt sınırı (%)"
              name="targetMoistureMinPct"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={values.targetMoistureMinPct}
              error={errors.targetMoistureMinPct}
            />
            <TextField
              label="Hedef nem üst sınırı (%)"
              name="targetMoistureMaxPct"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={values.targetMoistureMaxPct}
              error={errors.targetMoistureMaxPct}
            />
            <TextField
              label="Elektrot aralığı (mm)"
              name="electrodeSpacingMm"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={values.electrodeSpacingMm}
              error={errors.electrodeSpacingMm}
            />
            <TextField
              label="Gömme derinliği (mm)"
              name="electrodeBurialDepthMm"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={values.electrodeBurialDepthMm}
              error={errors.electrodeBurialDepthMm}
            />
          </div>
          <TextField
            label="Toprak türü"
            name="soilType"
            maxLength={120}
            autoComplete="off"
            defaultValue={values.soilType}
            error={errors.soilType}
          />
          <div>
            <Field
              label={opened.hasPhoto ? "Fotoğrafı değiştir" : "Fotoğraf"}
              name="file"
              hint="JPEG, PNG veya WebP. Büyük fotoğraflar otomatik küçültülür. Herkese açık görünür."
              error={photo.status === "failed" ? photo.message : errors.file}
            >
              {(control) => (
                <input
                  {...control}
                  ref={photoInputRef}
                  type="file"
                  accept={PHOTO_ACCEPT}
                  onChange={(event) => choosePhoto(event.currentTarget.files?.[0])}
                  className={cn(inputClass, "py-2")}
                />
              )}
            </Field>
            <p role="status" className="text-sm text-muted">
              {photo.status === "preparing" ? "Fotoğraf hazırlanıyor…" : null}
            </p>
            {photo.status === "none" ? null : (
              <button
                type="button"
                onClick={clearPhoto}
                className={cn(secondaryButtonClass, "mt-2")}
              >
                Seçimi kaldır
              </button>
            )}
          </div>
          {opened.hasPhoto ? (
            <label className="flex min-h-10 items-center gap-2.5 text-sm text-ink">
              <input type="checkbox" name="removeAsset" disabled={photo.status !== "none"} className="size-5" />
              Mevcut fotoğrafı kaldır
            </label>
          ) : null}
        </>
      )}
    </WriteDialog>
  );
}
