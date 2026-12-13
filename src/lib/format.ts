export const TIME_ZONE = "Europe/Istanbul";

const numberFormat = (digits: number) =>
  new Intl.NumberFormat("tr-TR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

export function formatNumber(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return numberFormat(digits).format(value);
}

export function formatMv(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return numberFormat(0).format(Math.round(value));
}

export function formatTime(iso: string) {
  return new Intl.DateTimeFormat("tr-TR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  }).format(new Date(iso));
}

export function formatClock(iso: string) {
  return new Intl.DateTimeFormat("tr-TR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: TIME_ZONE,
  }).format(new Date(iso));
}

export function formatDateTime(iso: string) {
  return new Intl.DateTimeFormat("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  }).format(new Date(iso));
}

export function formatDay(iso: string) {
  return new Intl.DateTimeFormat("tr-TR", {
    day: "2-digit",
    month: "short",
    timeZone: TIME_ZONE,
  }).format(new Date(iso));
}

export function formatRelativeSeconds(seconds: number | null) {
  if (seconds === null) return "bilinmiyor";
  if (seconds < 10) return "az önce";
  if (seconds < 60) return `${Math.round(seconds)} sn önce`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} dk önce`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} saat önce`;
  return `${Math.round(hours / 24)} gün önce`;
}

export const RANGE_OPTIONS = [
  { minutes: 60, label: "1 saat" },
  { minutes: 360, label: "6 saat" },
  { minutes: 1440, label: "24 saat" },
  { minutes: 10080, label: "7 gün" },
] as const;
