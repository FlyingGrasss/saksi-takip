"use client";

import { useState } from "react";
import { Field, TextField, type FieldErrors } from "@/app/pots/[id]/write-dialog";
import { inputClass } from "@/components/form-classes";
import { cn } from "@/lib/cn";
import type { CalibrationDto } from "@/lib/watering/contracts";
import {
  CALIBRATIONS_HEADING_ID,
  calibrationFormToFields,
  calibrationFormValues,
  describeCalibration,
  type CalibrationFields,
} from "./forms";
import { AddRecord, RecordActions } from "./record-dialogs";

const URL = "/api/pump-calibrations";

export function AddCalibrationButton({ csrfToken }: { csrfToken: string }) {
  return (
    <AddRecord<CalibrationFields>
      title="Deneme ekle"
      checkLabel="Denemeyi kontrol et"
      unconfirmedText="Son denemenin kaydedildiği doğrulanamadı."
      url={URL}
      csrfToken={csrfToken}
      toFields={(form) => calibrationFormToFields(form)}
      describe={describeCalibration}
    >
      {(initial, errors) => (
        <CalibrationFormFields
          initial={() => initial ?? calibrationFormValues(null, new Date())}
          errors={errors}
        />
      )}
    </AddRecord>
  );
}

export function CalibrationActions({
  entry,
  summary,
  csrfToken,
}: {
  entry: CalibrationDto;
  summary: string;
  csrfToken: string;
}) {
  return (
    <RecordActions
      record={entry}
      summary={summary}
      url={URL}
      csrfToken={csrfToken}
      editTitle="Denemeyi düzelt"
      deleteTitle="Denemeyi sil"
      headingId={CALIBRATIONS_HEADING_ID}
      toFields={calibrationFormToFields}
    >
      {(record, errors) => (
        <CalibrationFormFields
          initial={() => calibrationFormValues(record, new Date())}
          errors={errors}
        />
      )}
    </RecordActions>
  );
}

function CalibrationFormFields({
  initial,
  errors,
}: {
  /** Read once, when the dialog opens. */
  initial: () => CalibrationFields;
  errors: FieldErrors;
}) {
  const [values] = useState(initial);
  return (
    <>
      <TextField
        label="Çalışma süresi (sn)"
        name="seconds"
        inputMode="decimal"
        required
        autoComplete="off"
        defaultValue={values.seconds}
        error={errors.seconds}
      />
      <TextField
        label="Toplanan su (mL)"
        name="milliliters"
        inputMode="decimal"
        required
        autoComplete="off"
        defaultValue={values.milliliters}
        hint="Debi bu iki değerden hesaplanır."
        error={errors.milliliters}
      />
      <TextField
        label="Deneme zamanı"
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
