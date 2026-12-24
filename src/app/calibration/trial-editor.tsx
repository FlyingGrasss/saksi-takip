"use client";

import { useId, useState } from "react";
import { Field, TextField, type FieldErrors } from "@/app/pots/[id]/write-dialog";
import { inputClass } from "@/components/form-classes";
import { AddRecord, RecordActions } from "@/app/watering/record-dialogs";
import {
  ADS_CHANNELS,
  type CalibrationKind,
  type CalibrationTrialDto,
} from "@/lib/calibration/contracts";
import { cn } from "@/lib/cn";
import {
  KIND_INFO,
  describeTrial,
  trialFormToFields,
  trialFormValues,
  type TrialFields,
  type TrialOptions,
} from "./forms";

const API_URL = "/api/calibration-trials";

export function AddTrialButton({
  kind,
  options,
  csrfToken,
}: {
  kind: CalibrationKind;
  options: TrialOptions;
  csrfToken: string;
}) {
  return (
    <AddRecord<TrialFields>
      title={KIND_INFO[kind].addLabel}
      checkLabel="Denemeyi kontrol et"
      unconfirmedText="Son denemenin kaydedildiği doğrulanamadı."
      url={API_URL}
      csrfToken={csrfToken}
      toFields={(form) => trialFormToFields(kind, form)}
      describe={(fields) => describeTrial(kind, fields)}
    >
      {(initial, errors) => (
        <TrialFormFields
          kind={kind}
          options={options}
          initial={() => initial ?? trialFormValues(kind, null, options, new Date())}
          errors={errors}
        />
      )}
    </AddRecord>
  );
}

export function TrialActions({
  entry,
  summary,
  options,
  csrfToken,
}: {
  entry: CalibrationTrialDto;
  summary: string;
  options: TrialOptions;
  csrfToken: string;
}) {
  return (
    <RecordActions
      record={entry}
      summary={summary}
      url={API_URL}
      csrfToken={csrfToken}
      editTitle="Denemeyi düzelt"
      deleteTitle="Denemeyi sil"
      headingId={KIND_INFO[entry.kind].headingId}
      toFields={(form, original) => trialFormToFields(original.kind, form, original)}
    >
      {(record, errors) => (
        <TrialFormFields
          kind={record.kind}
          options={options}
          initial={() => trialFormValues(record.kind, record, options, new Date())}
          errors={errors}
        />
      )}
    </RecordActions>
  );
}

function TrialFormFields({
  kind,
  options,
  initial,
  errors,
}: {
  kind: CalibrationKind;
  options: TrialOptions;
  /** Read once, when the dialog opens. */
  initial: () => TrialFields;
  errors: FieldErrors;
}) {
  const [values] = useState(initial);
  const listId = useId();
  const channel = Number(values.adsChannel);

  return (
    <>
      <TextField
        label="Seri"
        name="seriesLabel"
        required
        maxLength={80}
        autoComplete="off"
        list={`${listId}-series`}
        defaultValue={values.seriesLabel}
        hint="Aynı serideki denemelerin ortalaması birlikte hesaplanır. Koşullar değişince yeni seri adı yazın."
        error={errors.seriesLabel}
      />
      {(["series", "metrics", "units"] as const).map((name) => (
        <datalist key={name} id={`${listId}-${name}`}>
          {options[name].map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      ))}
      {kind === "ADS1115_MULTIMETER" ? (
        <Field label="Kanal" name="adsChannel" error={errors.adsChannel}>
          {(control) => (
            <select
              {...control}
              required
              defaultValue={Number.isNaN(channel) ? "" : String(channel)}
              className={cn(inputClass, "h-10")}
            >
              <option value="">Kanal seçin</option>
              {ADS_CHANNELS.map((item) => (
                <option key={item} value={item}>
                  Kanal {item}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}
      {KIND_INFO[kind].inputs.map(({ suggest, ...input }) => (
        <TextField
          key={input.name}
          {...input}
          required
          autoComplete="off"
          list={suggest ? `${listId}-${suggest}` : undefined}
          defaultValue={values[input.name]}
          error={errors[input.name]}
        />
      ))}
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
    </>
  );
}
