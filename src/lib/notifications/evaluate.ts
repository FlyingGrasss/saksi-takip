import type { PotSummary } from "@/lib/experiment/pots";
import { formatDateTime, formatNumber, formatRelativeSeconds, formatTime } from "@/lib/format";
import type { CoverageGroup, DailyCoverage } from "@/lib/journal/coverage";
import type { ExperimentSettingsDto } from "@/lib/settings/contracts";
import type { DeviceState, Reading } from "@/lib/types";

// Pure: the current state from facts that were already read. Nothing is stored
// or sent, and nothing here can reach the device or the pump.

/** A failed read stays a failure; it never turns into "no data". */
export type Loaded<T> = { ok: true; value: T } | { ok: false };

export type NotificationState =
  | "alert"
  | "ok"
  /** True and worth reading, but neither a warning nor "all good". */
  | "info"
  /** The team has not chosen the limit yet. */
  | "unset"
  /** Not enough current data to say anything. */
  | "unknown"
  /** The data could not be read. */
  | "error";

export type NotificationRule =
  | "watering"
  | "moisture"
  | "voltage"
  | "sensor"
  | "tank"
  | "sd"
  | "offline"
  | "daily";

export type Notification = {
  key: string;
  rule: NotificationRule;
  state: NotificationState;
  /** The team's own symbol, only while that outcome is true. */
  symbol: string | null;
  title: string;
  evidence: string[];
  /** When the evidence was measured or reported; null when there is none. */
  at: string | null;
  link?: { href: string; label: string };
};

export type NotificationFacts = {
  now: Date;
  settings: Loaded<ExperimentSettingsDto>;
  pots: Loaded<PotSummary[]>;
  device: DeviceState;
  /** Raw samples of the newest two voltage windows, in any order. */
  samples: Loaded<Reading[]>;
  /** The newest day whose deadline has passed and, before the deadline, today. */
  coverage: Loaded<DailyCoverage[]>;
};

export const MIN_WINDOW_SAMPLES = 3;

const CHANNELS = [0, 1, 2, 3, 4, 5];
const SETTINGS_LINK = { href: "/settings", label: "Ayarlara git" };
const FAILED = "Veriler okunamadı. Bu durum “sorun yok” anlamına gelmez.";

const RULE_TITLES: Record<NotificationRule, string> = {
  watering: "Sulama ihtiyacı",
  moisture: "Toprak nemi (ortak sensör)",
  voltage: "Gerilim değişimi",
  sensor: "Sensör okumaları",
  tank: "Su deposu",
  sd: "SD kart",
  offline: "ESP32 bağlantısı",
  daily: "Günlük ölçümler",
};

const RULES = Object.keys(RULE_TITLES) as NotificationRule[];

const SHARED_SENSORS = [
  { key: "soilMoisture", label: "Toprak nemi (ortak sensör)" },
  { key: "soilTempC", label: "Toprak sıcaklığı (ortak sensör)" },
  { key: "airTempC", label: "Hava sıcaklığı" },
  { key: "airHumidity", label: "Hava nemi" },
] as const;

function item(
  rule: NotificationRule,
  state: NotificationState,
  evidence: string[],
  extra: Partial<Notification> = {},
): Notification {
  return {
    key: rule,
    rule,
    state,
    symbol: null,
    title: RULE_TITLES[rule],
    evidence,
    at: null,
    ...extra,
  };
}

const amount = (value: string | number) =>
  new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 }).format(Number(value));

const potLabel = (pot: PotSummary) => pot.name ?? `${pot.number}. Saksı`;

const isValid = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function wateringItem(pot: PotSummary, settings: ExperimentSettingsDto, now: Date): Notification {
  const title = `${potLabel(pot)}: sulama ihtiyacı`;
  const base = { key: `watering-${pot.id}`, title, at: pot.lastWeighedAt };
  const link = { href: `/pots/${pot.id}`, label: "Saksıya git" };

  if (pot.targetWeightG === null) {
    return item("watering", "unset", ["Hedef ağırlık ayarlanmadı."], { ...base, link });
  }
  if (pot.currentWeightG === null || pot.lastWeighedAt === null || pot.waterDeficitMl === null) {
    return item("watering", "unknown", ["Henüz elle tartım yok."], { ...base, link });
  }
  const ageHours = (now.getTime() - Date.parse(pot.lastWeighedAt)) / 3_600_000;
  if (ageHours > settings.maxWeighInAgeHours) {
    return item(
      "watering",
      "unknown",
      [`Son tartım ${settings.maxWeighInAgeHours} saatten eski. Yeni tartım gerekli.`],
      { ...base, link },
    );
  }

  const evidence = [
    `Elle tartım ${amount(pot.currentWeightG)} g, hedef ${amount(pot.targetWeightG)} g.`,
    `Tahmini su eksiği ${amount(pot.waterDeficitMl)} mL, sınır ${amount(settings.wateringDeficitMl)} mL.`,
  ];
  return pot.waterDeficitMl > Number(settings.wateringDeficitMl)
    ? item("watering", "alert", evidence, {
        ...base,
        symbol: "🔴",
        title: `${potLabel(pot)}: sulama gerekli`,
        link,
      })
    : item("watering", "ok", evidence, base);
}

/** Null when the samples are current; otherwise why nothing can be said. */
function sampleGap(newest: Reading | undefined, settings: ExperimentSettingsDto, now: Date) {
  if (!newest) return "Cihazdan henüz ölçüm gelmedi.";
  const age = (now.getTime() - Date.parse(newest.recordedAt)) / 1000;
  return age > settings.offlineAfterSeconds
    ? `Güncel ölçüm yok. Son ölçüm ${formatRelativeSeconds(age)}.`
    : null;
}

function moistureItem(newest: Reading | undefined, gap: string | null, settings: ExperimentSettingsDto) {
  const { sharedMoistureMinPct: min, sharedMoistureMaxPct: max } = settings;
  if (min === null || max === null) {
    return item("moisture", "unset", ["Ortak nem aralığı ayarlanmadı."], { link: SETTINGS_LINK });
  }
  const at = newest?.recordedAt ?? null;
  if (gap !== null) return item("moisture", "unknown", [gap], { at });
  const value = newest?.soilMoisture;
  if (!isValid(value)) {
    return item("moisture", "unknown", ["Son ölçümde toprak nemi değeri yok."], { at });
  }

  const evidence = [
    `Ölçülen %${amount(value)}, hedef aralık %${amount(min)} – %${amount(max)}.`,
    "Tek ortak sensörün ölçümüdür, bir saksıya ait değildir.",
  ];
  if (value > Number(max)) {
    return item("moisture", "alert", evidence, {
      at,
      symbol: "🔵",
      title: "Fazla nem (ortak sensör)",
    });
  }
  if (value < Number(min)) {
    return item("moisture", "info", evidence, {
      at,
      title: "Nem hedef aralığın altında (ortak sensör)",
    });
  }
  return item("moisture", "ok", evidence, {
    at,
    symbol: "🟢",
    title: "Hedef aralıkta (ortak sensör)",
  });
}

type Windows = { earlier: Reading[]; later: Reading[]; start: number; middle: number; end: number };

/** Two neighbouring windows that end at the newest sample. */
function splitWindows(samples: Reading[], newest: Reading, minutes: number): Windows {
  const end = Date.parse(newest.recordedAt);
  const middle = end - minutes * 60_000;
  const start = middle - minutes * 60_000;
  const within = (from: number, to: number) =>
    samples.filter((sample) => {
      const time = Date.parse(sample.recordedAt);
      return time > from && time <= to;
    });
  return { earlier: within(start, middle), later: within(middle, end), start, middle, end };
}

const channelLabel = (channel: number, pots: Loaded<PotSummary[]>) => {
  const pot = pots.ok ? pots.value.find(({ id }) => id === channel + 1) : undefined;
  return pot ? `Kanal ${channel + 1} (${potLabel(pot)})` : `Kanal ${channel + 1}`;
};

function voltageItems(
  windows: Windows | null,
  gap: string | null,
  at: string | null,
  settings: ExperimentSettingsDto,
  pots: Loaded<PotSummary[]>,
): Notification[] {
  if (settings.voltageDeltaMv === null) {
    return [
      item("voltage", "unset", ["Gerilim değişim eşiği ayarlanmadı."], { link: SETTINGS_LINK }),
    ];
  }
  if (gap !== null || !windows) return [item("voltage", "unknown", [gap ?? FAILED], { at })];

  const limit = Number(settings.voltageDeltaMv);
  const span = (from: number, to: number) =>
    `${formatTime(new Date(from).toISOString())}–${formatTime(new Date(to).toISOString())}`;
  const alerts: Notification[] = [];
  const short: string[] = [];
  const normal: string[] = [];

  for (const channel of CHANNELS) {
    // Zero is what the firmware sends for a failed read, so it is no voltage.
    const usable = (rows: Reading[]) =>
      rows.map((row) => row.electrodeMv[channel]).filter((mv) => isValid(mv) && mv > 0);
    const earlier = usable(windows.earlier);
    const later = usable(windows.later);
    const before = median(earlier);
    const after = median(later);
    const label = channelLabel(channel, pots);
    if (
      before === null ||
      after === null ||
      Math.min(earlier.length, later.length) < MIN_WINDOW_SAMPLES
    ) {
      short.push(label);
      continue;
    }
    const delta = after - before;
    const signed = `${delta > 0 ? "+" : ""}${formatNumber(delta, 1)} mV`;
    if (Math.abs(delta) <= limit) {
      normal.push(`${label}: ${signed}`);
      continue;
    }
    alerts.push(
      item(
        "voltage",
        "alert",
        [
          `${span(windows.start, windows.middle)} ortancası ${formatNumber(before, 1)} mV (${earlier.length} ölçüm).`,
          `${span(windows.middle, windows.end)} ortancası ${formatNumber(after, 1)} mV (${later.length} ölçüm).`,
          `Fark ${signed}, eşik ${amount(limit)} mV.`,
        ],
        {
          key: `voltage-${channel + 1}`,
          at,
          symbol: "🟠",
          title: `${label}: anormal gerilim değişimi`,
        },
      ),
    );
  }

  const rest: Notification[] = [];
  if (normal.length > 0) {
    rest.push(
      item(
        "voltage",
        "ok",
        [
          `${span(windows.start, windows.middle)} ve ${span(windows.middle, windows.end)} ortancaları karşılaştırıldı, eşik ${amount(limit)} mV.`,
          ...normal,
        ],
        { at },
      ),
    );
  }
  if (short.length > 0) {
    rest.push(
      item(
        "voltage",
        "unknown",
        [
          `Her pencerede sıfırdan farklı en az ${MIN_WINDOW_SAMPLES} ölçüm gerekli.`,
          `Yetersiz: ${short.join(", ")}.`,
        ],
        { key: "voltage-short", at, title: "Gerilim değişimi: yeterli ölçüm yok" },
      ),
    );
  }
  return [...alerts, ...rest];
}

function sensorItem(
  windows: Windows | null,
  gap: string | null,
  at: string | null,
  settings: ExperimentSettingsDto,
  pots: Loaded<PotSummary[]>,
): Notification {
  if (gap !== null || !windows) return item("sensor", "unknown", [gap ?? FAILED], { at });
  const rows = windows.later;
  if (rows.length < MIN_WINDOW_SAMPLES) {
    return item(
      "sensor",
      "unknown",
      [`Son ${settings.voltageWindowMinutes} dakikada en az ${MIN_WINDOW_SAMPLES} ölçüm gerekli.`],
      { at },
    );
  }

  const span = `Son ${settings.voltageWindowMinutes} dakikadaki ${rows.length} ölçümün hiçbirinde`;
  const missing = SHARED_SENSORS.filter(({ key }) => !rows.some((row) => isValid(row[key])));
  const silent = CHANNELS.filter(
    (channel) => !rows.some((row) => isValid(row.electrodeMv[channel]) && row.electrodeMv[channel] > 0),
  );
  if (missing.length === 0 && silent.length === 0) {
    return item(
      "sensor",
      "ok",
      [`Son ${settings.voltageWindowMinutes} dakikadaki ${rows.length} ölçümde tüm sensörlerden değer geldi.`],
      { at },
    );
  }
  const evidence: string[] = [];
  if (missing.length > 0) {
    evidence.push(`${span} değer yok: ${missing.map(({ label }) => label).join(", ")}.`);
  }
  if (silent.length > 0) {
    evidence.push(
      `${span} sıfırdan büyük gerilim yok: ${silent.map((channel) => channelLabel(channel, pots)).join(", ")}.`,
    );
  }
  evidence.push("Bu bir şüphedir. Kabloyu ve sensörün takılı olup olmadığını kontrol edin.");
  return item("sensor", "alert", evidence, {
    at,
    symbol: "⚠️",
    title: "Sensör bağlantı/okuma sorunu şüphesi",
  });
}

function deviceItems(
  device: DeviceState,
  settings: ExperimentSettingsDto,
  now: Date,
): Notification[] {
  if (device.status === "error") {
    return (["tank", "sd", "offline"] as const).map((rule) => item(rule, "error", [FAILED]));
  }
  if (device.status === "none") {
    return (["tank", "sd", "offline"] as const).map((rule) =>
      item(rule, "unknown", ["Cihaz henüz hiç bağlanmadı."]),
    );
  }

  const limit = settings.offlineAfterSeconds;
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000).toISOString();
  const offline = device.lastSeenSeconds > limit;
  const statusAt = device.statusSeconds === null ? null : ago(device.statusSeconds);
  const current = !offline && device.statusSeconds !== null && device.statusSeconds <= limit;

  const part = (
    rule: "tank" | "sd",
    ok: boolean | null,
    good: string,
    bad: { title: string; evidence: string },
  ): Notification => {
    if (ok === null) {
      return item(rule, "unknown", ["Cihaz bu bilgiyi bildirmedi. Parça takılı olmayabilir."], {
        at: statusAt,
      });
    }
    if (!current) {
      const last = ok ? good : bad.evidence;
      return item(rule, "unknown", ["Güncel durum bilgisi yok.", `Son bilinen: ${last}`], {
        at: statusAt,
      });
    }
    return ok
      ? item(rule, "ok", [good], { at: statusAt })
      : item(rule, "alert", [bad.evidence], { at: statusAt, symbol: "⚠️", title: bad.title });
  };

  const contact = [
    `Son bağlantı ${formatRelativeSeconds(device.lastSeenSeconds)}, sınır ${limit} sn.`,
  ];
  return [
    part("tank", device.tankOk, "Su, seviye anahtarının üstünde.", {
      title: "Su deposu boş",
      evidence: "Su, seviye anahtarının altında. Kalan miktar ölçülmez.",
    }),
    part("sd", device.sdOk, "Cihaz SD kartın çalıştığını bildirdi.", {
      title: "SD kart hatası",
      evidence: "Cihaz SD kartta hata bildirdi.",
    }),
    offline
      ? item("offline", "alert", contact, {
          at: ago(device.lastSeenSeconds),
          symbol: "⚠️",
          title: "ESP32 çevrim dışı",
        })
      : item("offline", "ok", contact, { at: ago(device.lastSeenSeconds) }),
  ];
}

const COVERAGE_GROUPS: ReadonlyArray<[CoverageGroup, string]> = [
  ["weigh_in", "Elle tartım"],
  ["shared", "Ortak sensörler"],
  ["electrode", "Elektrot gerilimi"],
];

function gaps(coverage: DailyCoverage, state: "missing" | "pending"): string[] {
  return COVERAGE_GROUPS.flatMap(([group, label]) => {
    const names = coverage.items
      .filter((entry) => entry.group === group && entry.state === state)
      .map((entry) => entry.label);
    return names.length > 0 ? [`${label}: ${names.join(", ")}.`] : [];
  });
}

const dayLabel = (day: string) => day.split("-").reverse().join(".");

function dailyItems(days: DailyCoverage[]): Notification[] {
  const link = { href: "/journal", label: "Günlüğe git" };
  return days.map((coverage) => {
    const { day, exemption, counts, dueAt } = coverage;
    const due = formatDateTime(dueAt);
    const base = { key: `daily-${day}`, title: `Günlük ölçümler (${dayLabel(day)})` };
    if (exemption === "start_not_set") {
      return item("daily", "unset", ["Deney başlangıç tarihi ayarlanmadı."], {
        ...base,
        link: SETTINGS_LINK,
      });
    }
    if (exemption !== null) {
      const text = exemption === "before_start" ? "Deney henüz başlamadı." : "Deney tamamlandı.";
      return item("daily", "info", [text], base);
    }
    if (counts.missing > 0) {
      return item("daily", "alert", [`Son kayıt zamanı ${due} idi.`, ...gaps(coverage, "missing")], {
        ...base,
        at: dueAt,
        symbol: "⚠️",
        title: `Günlük ölçüm eksik (${dayLabel(day)})`,
        link,
      });
    }
    if (counts.pending > 0) {
      return item("daily", "info", [`Bekleniyor, son kayıt ${due}.`, ...gaps(coverage, "pending")], {
        ...base,
        link,
      });
    }
    return item("daily", "ok", ["Günün tüm ölçümleri kayıtlı."], base);
  });
}

/** Every rule always returns at least one item, so none can go missing silently. */
export function evaluateNotifications(facts: NotificationFacts): Notification[] {
  const { now, pots, samples, coverage } = facts;
  if (!facts.settings.ok) {
    return RULES.map((rule) => item(rule, "error", ["Ayarlar okunamadı, bu durum hesaplanamıyor."]));
  }
  const settings = facts.settings.value;

  const watering = pots.ok
    ? pots.value.map((pot) => wateringItem(pot, settings, now))
    : [item("watering", "error", [FAILED])];

  let sampled: Notification[];
  if (samples.ok) {
    const newest = samples.value.reduce<Reading | undefined>(
      (best, row) =>
        !best || Date.parse(row.recordedAt) > Date.parse(best.recordedAt) ? row : best,
      undefined,
    );
    const gap = sampleGap(newest, settings, now);
    const at = newest?.recordedAt ?? null;
    const windows = newest
      ? splitWindows(samples.value, newest, settings.voltageWindowMinutes)
      : null;
    sampled = [
      moistureItem(newest, gap, settings),
      ...voltageItems(windows, gap, at, settings, pots),
      sensorItem(windows, gap, at, settings, pots),
    ];
  } else {
    sampled = (["moisture", "voltage", "sensor"] as const).map((rule) =>
      item(rule, "error", [FAILED]),
    );
  }

  return [
    ...watering,
    ...sampled,
    ...deviceItems(facts.device, settings, now),
    ...(coverage.ok ? dailyItems(coverage.value) : [item("daily", "error", [FAILED])]),
  ];
}
