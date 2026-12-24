"use client";

import { useState } from "react";
import {
  Field,
  TextField,
  type FieldErrors,
} from "@/app/pots/[id]/write-dialog";
import { inputClass, secondaryButtonClass } from "@/components/form-classes";
import { AddRecord, RecordActions } from "@/app/watering/record-dialogs";
import { cn } from "@/lib/cn";
import {
  ELECTRODE_POSITIONS,
  suggestContactArea,
  type ElectrodeDto,
} from "@/lib/electrodes/contracts";
import {
  describeElectrode,
  electrodeFormToFields,
  electrodeFormValues,
  potHeadingId,
  replaceFormToFields,
  replaceFormValues,
  type ElectrodeFields,
  type ReplaceFields,
} from "./forms";

const URL = "/api/electrodes";
const UNCONFIRMED = "Son elektrot kaydının kaydedildiği doğrulanamadı.";

export type PotChoice = { id: number; label: string };

export function AddElectrodeButton({
  pots,
  defaultPotId,
  csrfToken,
}: {
  pots: PotChoice[];
  defaultPotId: number | null;
  csrfToken: string;
}) {
  return (
    <AddRecord<ElectrodeFields>
      title="Elektrot ekle"
      checkLabel="Elektrot kaydını kontrol et"
      unconfirmedText={UNCONFIRMED}
      url={URL}
      csrfToken={csrfToken}
      toFields={electrodeFormToFields}
      describe={describeElectrode}
    >
      {(initial, errors) => (
        <ElectrodeFormFields
          initial={() => initial ?? electrodeFormValues(null, new Date(), defaultPotId)}
          pots={pots}
          errors={errors}
        />
      )}
    </AddRecord>
  );
}

export function ReplaceElectrodeButton({
  current,
  csrfToken,
}: {
  current: ElectrodeDto;
  csrfToken: string;
}) {
  return (
    <AddRecord<ReplaceFields>
      title={`${current.position} elektrotunu değiştir`}
      checkLabel="Değişim kaydını kontrol et"
      unconfirmedText={UNCONFIRMED}
      url={URL}
      csrfToken={csrfToken}
      toFields={replaceFormToFields}
      describe={describeElectrode}
    >
      {(initial, errors) => (
        <ReplaceFormFields
          initial={() => initial ?? replaceFormValues(current, new Date())}
          errors={errors}
        />
      )}
    </AddRecord>
  );
}

export function ElectrodeActions({
  entry,
  summary,
  pots,
  csrfToken,
}: {
  entry: ElectrodeDto;
  summary: string;
  pots: PotChoice[];
  csrfToken: string;
}) {
  return (
    <RecordActions
      record={entry}
      summary={summary}
      url={URL}
      csrfToken={csrfToken}
      editTitle="Elektrot kaydını düzelt"
      deleteTitle="Elektrot kaydını sil"
      headingId={potHeadingId(entry.potId)}
      toFields={electrodeFormToFields}
    >
      {(record, errors) => (
        <ElectrodeFormFields
          initial={() => electrodeFormValues(record, new Date())}
          pots={pots}
          errors={errors}
        />
      )}
    </RecordActions>
  );
}

function ElectrodeFormFields({
  initial,
  pots,
  errors,
}: {
  /** Read once, when the dialog opens. */
  initial: () => ElectrodeFields;
  pots: PotChoice[];
  errors: FieldErrors;
}) {
  const [values] = useState(initial);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Saksı" name="potId" error={errors.potId}>
          {(control) => (
            <select
              {...control}
              required
              defaultValue={Number.isNaN(values.potId) ? "" : String(values.potId)}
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
        <Field
          label="Konum"
          name="position"
          hint="A ve B yalnızca addır, kutup belirtmez."
          error={errors.position}
        >
          {(control) => (
            <select
              {...control}
              required
              defaultValue={values.position}
              className={cn(inputClass, "h-10")}
            >
              <option value="">Seçin</option>
              {ELECTRODE_POSITIONS.map((position) => (
                <option key={position} value={position}>
                  {position}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <BodyFields values={values} errors={errors} />
      <div className="grid gap-4 sm:grid-cols-2">
        <MassField
          label="Başlangıç ağırlığı (g)"
          name="startMassG"
          required
          defaultValue={values.startMassG}
          error={errors.startMassG}
        />
        <MassField
          label="Bitiş ağırlığı (g)"
          name="endMassG"
          defaultValue={values.endMassG}
          hint="İsteğe bağlı"
          error={errors.endMassG}
        />
        <TextField
          label="Takılma tarihi"
          name="fittedOn"
          type="date"
          required
          defaultValue={values.fittedOn}
          error={errors.fittedOn}
        />
        <TextField
          label="Değiştirilme tarihi"
          name="replacedOn"
          type="date"
          defaultValue={values.replacedOn}
          hint="Hâlâ takılıysa boş bırakın"
          error={errors.replacedOn}
        />
      </div>
      <Field label="Oksitlenme notu (isteğe bağlı)" name="oxidationNote" error={errors.oxidationNote}>
        {(control) => (
          <textarea
            {...control}
            rows={3}
            maxLength={1000}
            defaultValue={values.oxidationNote}
            className={cn(inputClass, "py-2")}
          />
        )}
      </Field>
      <p className="text-xs text-muted">
        Not herkese açık görünür. Fotoğrafları kaydettikten sonra listeden ekleyin.
      </p>
    </>
  );
}

function ReplaceFormFields({
  initial,
  errors,
}: {
  initial: () => ReplaceFields;
  errors: FieldErrors;
}) {
  // Fixed while open: the replacement keeps the version it started from.
  const [values] = useState(initial);
  return (
    <>
      <input type="hidden" name="potId" value={values.potId} />
      <input type="hidden" name="position" value={values.position} />
      <input type="hidden" name="replacesId" value={values.replacesId} />
      <input type="hidden" name="replacesVersion" value={values.replacesVersion} />
      <p className="text-sm text-muted">
        Eski elektrot seçtiğiniz tarihte kapanır ve geçmişte kalır. Yeni elektrot aynı gün başlar.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Değişim tarihi"
          name="fittedOn"
          type="date"
          required
          defaultValue={values.fittedOn}
          error={errors.fittedOn}
        />
        <MassField
          label="Eski elektrotun bitiş ağırlığı (g)"
          name="previousEndMassG"
          defaultValue={values.previousEndMassG}
          hint="Sonra da girebilirsiniz"
          error={errors.previousEndMassG}
        />
      </div>
      <h3 className="text-sm font-semibold text-ink">Yeni elektrot</h3>
      <BodyFields values={values} errors={errors} />
      <MassField
        label="Başlangıç ağırlığı (g)"
        name="startMassG"
        required
        defaultValue={values.startMassG}
        error={errors.startMassG}
      />
    </>
  );
}

function MassField(props: {
  label: string;
  name: string;
  defaultValue: string;
  required?: boolean;
  hint?: string;
  error?: string;
}) {
  return <TextField {...props} inputMode="decimal" autoComplete="off" />;
}

const DIMENSIONS = [
  { name: "lengthMm", label: "Uzunluk (mm)", hint: undefined },
  { name: "widthMm", label: "Genişlik (mm)", hint: "Levha için" },
  { name: "thicknessMm", label: "Kalınlık (mm)", hint: "Levha için" },
  { name: "diameterMm", label: "Çap (mm)", hint: "Çubuk veya tel için" },
] as const;

/** Material, dimensions and the contact area with its suggestion. */
function BodyFields({ values, errors }: { values: ElectrodeFields; errors: FieldErrors }) {
  const [size, setSize] = useState({
    lengthMm: values.lengthMm,
    widthMm: values.widthMm,
    thicknessMm: values.thicknessMm,
    diameterMm: values.diameterMm,
  });
  const [area, setArea] = useState(values.contactAreaMm2);
  const suggestion = suggestContactArea(size);

  return (
    <>
      <TextField
        label="Malzeme"
        name="material"
        required
        maxLength={80}
        autoComplete="off"
        defaultValue={values.material}
        hint="Örneğin bakır veya çinko"
        error={errors.material}
      />
      <div className="grid grid-cols-2 gap-4">
        {DIMENSIONS.map(({ name, label, hint }) => (
          <TextField
            key={name}
            label={label}
            name={name}
            inputMode="decimal"
            autoComplete="off"
            required={name === "lengthMm"}
            value={size[name]}
            onChange={(event) => {
              const { value } = event.target;
              setSize((current) => ({ ...current, [name]: value }));
            }}
            hint={hint}
            error={errors[name]}
          />
        ))}
      </div>
      <div className="space-y-2">
        <TextField
          label="Temas yüzey alanı (mm²)"
          name="contactAreaMm2"
          inputMode="decimal"
          autoComplete="off"
          value={area}
          onChange={(event) => setArea(event.target.value)}
          hint="İsteğe bağlı. Toprağa değen alanı yazın."
          error={errors.contactAreaMm2}
        />
        {suggestion ? (
          <div className="space-y-2 rounded-lg border border-line bg-subtle px-3 py-2.5 text-sm">
            <p className="text-ink">
              Öneri: <span className="tabular font-medium">{suggestion.value} mm²</span>
            </p>
            <p className="text-xs text-muted">
              {suggestion.formula}. Elektrotun tamamı toprağa değiyorsa geçerlidir, değilse değeri
              değiştirin.
            </p>
            {area === suggestion.value ? null : (
              <button
                type="button"
                onClick={() => setArea(suggestion.value)}
                className={secondaryButtonClass}
              >
                Öneriyi kullan
              </button>
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}
