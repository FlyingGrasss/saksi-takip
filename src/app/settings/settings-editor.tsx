"use client";

import { useRef, useState, type ReactNode, type RefObject } from "react";
import {
  TextField,
  WriteDialog,
  sendWrite,
} from "@/app/pots/[id]/write-dialog";
import { secondaryButtonClass } from "@/components/form-classes";
import type { ExperimentSettingsDto } from "@/lib/settings/contracts";
import { settingsFormToPayload, settingsFormValues, type SettingsField } from "./forms";

type Props = { settings: ExperimentSettingsDto; csrfToken: string };

export function EditSettingsButton(props: Props) {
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
        Ayarları düzenle
      </button>
      {open ? (
        <SettingsDialog {...props} openerRef={openerRef} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-3 text-sm font-semibold text-ink">{title}</legend>
      <div className="grid gap-4 min-[420px]:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function SettingsDialog({
  settings,
  csrfToken,
  openerRef,
  onClose,
}: Props & { openerRef: RefObject<HTMLElement | null>; onClose: () => void }) {
  // Fixed when the dialog opens: a background refresh must not pair these
  // values with a newer version and overwrite someone else's change.
  const [opened] = useState(() => ({
    values: settingsFormValues(settings),
    version: settings.version,
  }));

  return (
    <WriteDialog
      title="Ayarları düzenle"
      submitLabel="Kaydet"
      send={(form) =>
        sendWrite("/api/settings", "PATCH", csrfToken, settingsFormToPayload(form, opened.version))
      }
      openerRef={openerRef}
      onClose={onClose}
    >
      {(errors) => {
        const field = (name: SettingsField) => ({
          name,
          defaultValue: opened.values[name],
          error: errors[name],
          autoComplete: "off",
        });
        return (
          <>
            <p className="text-xs text-muted">
              Boş bırakılan isteğe bağlı alanlar “ayarlanmadı” sayılır. Kaydetmek cihazı
              değiştirmez.
            </p>
            <Group title="Deney takvimi">
              <TextField
                {...field("startDate")}
                label="Başlangıç tarihi"
                type="date"
                hint="Bu gün 1. gündür."
              />
              <TextField
                {...field("endDate")}
                label="Bitiş tarihi"
                type="date"
                hint="Deneyin son günü"
              />
              <TextField
                {...field("dailyDueMinute")}
                label="Günlük son kayıt saati"
                type="time"
                required
                hint="İstanbul saati"
              />
            </Group>
            <Group title="Bildirim sınırları">
              <TextField
                {...field("sharedMoistureMinPct")}
                label="Ortak nem alt sınırı (%)"
                inputMode="decimal"
              />
              <TextField
                {...field("sharedMoistureMaxPct")}
                label="Ortak nem üst sınırı (%)"
                inputMode="decimal"
              />
              <TextField
                {...field("voltageDeltaMv")}
                label="Gerilim değişim eşiği (mV)"
                inputMode="decimal"
              />
              <TextField
                {...field("voltageWindowMinutes")}
                label="Karşılaştırma penceresi (dk)"
                inputMode="numeric"
                required
                hint="1 ile 60 arası"
              />
              <TextField
                {...field("wateringDeficitMl")}
                label="Sulama uyarısı eşiği (mL)"
                inputMode="decimal"
                required
                hint="Eksik su bundan fazlaysa uyarılır."
              />
              <TextField
                {...field("maxWeighInAgeHours")}
                label="En eski geçerli tartım (saat)"
                inputMode="numeric"
                required
                hint="1 ile 168 arası"
              />
              <TextField
                {...field("offlineAfterSeconds")}
                label="Çevrimdışı sayılma süresi (sn)"
                inputMode="numeric"
                required
                hint="30 ile 3600 arası"
              />
            </Group>
            <Group title="Pompa">
              <TextField
                {...field("pumpFlowOverrideMlPerSecond")}
                label="Elle girilen debi (mL/sn)"
                inputMode="decimal"
                hint="Yalnızca tahmini süre içindir. Boşsa denemelerin ortalaması kullanılır."
              />
            </Group>
            <Group title="Cihaz planı">
              <TextField
                {...field("plannedSampleSeconds")}
                label="Planlanan ölçüm aralığı (sn)"
                inputMode="numeric"
                required
                hint="5 ile 3600 arası"
              />
              <TextField
                {...field("plannedDeviceId")}
                label="Planlanan cihaz kimliği"
                maxLength={35}
                autoCapitalize="none"
                spellCheck={false}
                hint="Herkese açık görünür."
              />
            </Group>
          </>
        );
      }}
    </WriteDialog>
  );
}
