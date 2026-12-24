"use client";

import { useState } from "react";
import { formatAmount, formatWeighTime } from "@/app/pots/[id]/forms";
import { Field, TextField, type FieldErrors } from "@/app/pots/[id]/write-dialog";
import { inputClass } from "@/components/form-classes";
import { cn } from "@/lib/cn";
import type { WateringDto } from "@/lib/watering/contracts";
import {
  WATERINGS_HEADING_ID,
  decimalInput,
  describeWatering,
  typedWeightCheck,
  wateringFormToFields,
  wateringFormValues,
  type PotOption,
  type WateringFields,
} from "./forms";
import { AddRecord, RecordActions } from "./record-dialogs";

const URL = "/api/waterings";

export function AddWateringButton({
  pots,
  defaultPotId = null,
  csrfToken,
}: {
  pots: PotOption[];
  defaultPotId?: number | null;
  csrfToken: string;
}) {
  return (
    <AddRecord<WateringFields>
      title="Sulama kaydı ekle"
      checkLabel="Sulama kaydını kontrol et"
      unconfirmedText="Son sulamanın kaydedildiği doğrulanamadı."
      url={URL}
      csrfToken={csrfToken}
      toFields={(form) => wateringFormToFields(form)}
      describe={describeWatering}
    >
      {(initial, errors) => (
        <WateringFormFields
          initial={() =>
            initial ??
            wateringFormValues(
              null,
              new Date(),
              pots.find((pot) => pot.id === defaultPotId) ?? null,
            )
          }
          pots={pots}
          suggest={initial === null}
          errors={errors}
        />
      )}
    </AddRecord>
  );
}

export function WateringActions({
  entry,
  summary,
  pots,
  csrfToken,
  headingId = WATERINGS_HEADING_ID,
}: {
  entry: WateringDto;
  summary: string;
  pots: PotOption[];
  csrfToken: string;
  headingId?: string;
}) {
  return (
    <RecordActions
      record={entry}
      summary={summary}
      url={URL}
      csrfToken={csrfToken}
      editTitle="Sulama kaydını düzelt"
      deleteTitle="Sulama kaydını sil"
      headingId={headingId}
      toFields={wateringFormToFields}
    >
      {(record, errors) => (
        <WateringFormFields
          initial={() => wateringFormValues(record, new Date())}
          pots={pots}
          suggest={false}
          errors={errors}
        />
      )}
    </RecordActions>
  );
}

function WateringFormFields({
  initial,
  pots,
  suggest,
  errors,
}: {
  /** Read once, when the dialog opens. */
  initial: () => WateringFields;
  pots: PotOption[];
  /** Offer the newest weigh-in as the weight before watering. */
  suggest: boolean;
  errors: FieldErrors;
}) {
  const [values] = useState(initial);
  const [potId, setPotId] = useState(Number.isNaN(values.potId) ? "" : String(values.potId));
  const [before, setBefore] = useState(values.beforeWeightG);
  const [after, setAfter] = useState(values.afterWeightG);
  const [actualMl, setActualMl] = useState(values.actualMl);
  const [beforeIsTyped, setBeforeIsTyped] = useState(!suggest);

  const suggestionFor = (id: string) =>
    pots.find((pot) => String(pot.id) === id)?.suggestion ?? null;
  const suggestion = suggest ? suggestionFor(potId) : null;
  const check = typedWeightCheck(before, after, actualMl);

  const choosePot = (id: string) => {
    setPotId(id);
    // Another pot's weigh-in must not stay behind; a typed value is kept.
    if (!beforeIsTyped) setBefore(decimalInput(suggestionFor(id)?.grams));
  };

  let beforeHint = "İsteğe bağlı";
  if (suggestion) {
    const time = formatWeighTime(suggestion.measuredAt);
    beforeHint = beforeIsTyped
      ? `Son tartım: ${formatAmount(suggestion.grams)} g, ${time}`
      : `Öneri: ${time} tarihli son tartım. Yeniden tarttıysanız değiştirin.`;
  }

  return (
    <>
      <Field label="Saksı" name="potId" error={errors.potId}>
        {(control) => (
          <select
            {...control}
            required
            value={potId}
            onChange={(event) => choosePot(event.target.value)}
            className={cn(inputClass, "h-10")}
          >
            <option value="">Seçin</option>
            {pots.map((pot) => (
              <option key={pot.id} value={pot.id}>
                {pot.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <TextField
        label="Sulama zamanı"
        name="wateredAt"
        type="datetime-local"
        required
        defaultValue={values.wateredAt}
        hint="İstanbul saati"
        error={errors.wateredAt}
      />
      <TextField
        label="Verilen su (mL)"
        name="actualMl"
        inputMode="decimal"
        required
        autoComplete="off"
        value={actualMl}
        onChange={(event) => setActualMl(event.target.value)}
        hint="Hesaplanan eksik değil, gerçekten verilen miktar"
        error={errors.actualMl}
      />
      <TextField
        label="Pompa süresi (sn)"
        name="pumpSeconds"
        inputMode="decimal"
        autoComplete="off"
        defaultValue={values.pumpSeconds}
        hint="İsteğe bağlı"
        error={errors.pumpSeconds}
      />
      <TextField
        label="Sulama öncesi ağırlık (g)"
        name="beforeWeightG"
        inputMode="decimal"
        autoComplete="off"
        value={before}
        onChange={(event) => {
          setBefore(event.target.value);
          setBeforeIsTyped(true);
        }}
        hint={beforeHint}
        error={errors.beforeWeightG}
      />
      <TextField
        label="Sulama sonrası ağırlık (g)"
        name="afterWeightG"
        inputMode="decimal"
        autoComplete="off"
        value={after}
        onChange={(event) => setAfter(event.target.value)}
        hint="İsteğe bağlı. Güncel ağırlığın değişmesi için bu değeri saksı sayfasında tartım olarak da ekleyin."
        error={errors.afterWeightG}
      />
      {check ? (
        <p className="rounded-lg border border-line bg-subtle px-3 py-2 text-sm text-ink">
          {check}
          <span className="block text-xs text-muted">Yalnızca kontrol içindir (1 g = 1 mL).</span>
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Önceki nem (%)"
          name="beforeMoisturePct"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values.beforeMoisturePct}
          hint="İsteğe bağlı"
          error={errors.beforeMoisturePct}
        />
        <TextField
          label="Sonraki nem (%)"
          name="afterMoisturePct"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values.afterMoisturePct}
          hint="İsteğe bağlı"
          error={errors.afterMoisturePct}
        />
      </div>
      <p className="text-xs text-muted">
        Nemi bu saksıda elle ölçün. Cihazın ortak nem sensörü burada kullanılmaz.
      </p>
      <TextField
        label="Sulamayı yapan"
        name="wateredBy"
        required
        maxLength={80}
        autoComplete="name"
        defaultValue={values.wateredBy}
        error={errors.wateredBy}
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
      <p className="text-xs text-muted">Sulamayı yapanın adı ve not herkese açık görünür.</p>
    </>
  );
}
