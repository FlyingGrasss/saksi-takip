import type { Reading } from "./types";
import { POTS } from "./pots";

const MINUTE = 60_000;
const HOUR = 3_600_000;

/** Demo series are synthetic but deterministic, so charts look stable between reloads. */
const POT_MODELS = [
  { base: 640, swing: 70, period: 11, phase: 0.2 },
  { base: 520, swing: 48, period: 9, phase: 1.4 },
  { base: 720, swing: 68, period: 13, phase: 2.6 },
  { base: 600, swing: 45, period: 8, phase: 3.9 },
  { base: 630, swing: 64, period: 12, phase: 5.1 },
  { base: 575, swing: 52, period: 10, phase: 0.9 },
];

function noise(seed: number) {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export function demoStepMinutes(rangeMinutes: number) {
  if (rangeMinutes <= 60) return 1;
  if (rangeMinutes <= 360) return 3;
  if (rangeMinutes <= 1440) return 10;
  return 60;
}

function readingAt(t: number): Reading {
  const dayFraction = (t % 86_400_000) / 86_400_000;
  const daily = Math.sin(2 * Math.PI * dayFraction - 1.2);
  const moisture = Math.min(92, Math.max(12, 44 + 5.5 * daily + noise(t / 240_000) * 1.6));
  const soilTemp = 20.4 + 1.9 * daily + noise(t / 300_000) * 0.12;
  const airTemp = 23.1 + 2.6 * daily + noise(t / 180_000) * 0.25;
  const airHumidity = Math.min(85, Math.max(28, 52 - 7 * daily + noise(t / 210_000) * 2.4));

  const electrodeMv = POT_MODELS.map((model, index) => {
    const wave = Math.sin((2 * Math.PI * t) / (model.period * HOUR) + model.phase);
    const drift = 0.04 * Math.sin(t / (26 * HOUR) + index);
    const wet = 1 + (moisture - 44) / 900;
    const raw = (model.base + model.swing * wave + drift * model.base) * wet;
    const jitter = noise(t / 5_000 + index * 17) * 5;
    return Math.round((raw + jitter) * 10) / 10;
  });

  return {
    recordedAt: new Date(t).toISOString(),
    soilTempC: Math.round(soilTemp * 10) / 10,
    soilMoisture: Math.round(moisture * 10) / 10,
    airTempC: Math.round(airTemp * 10) / 10,
    airHumidity: Math.round(airHumidity),
    electrodeMv,
  };
}

export function buildDemoReadings(rangeMinutes: number, now = Date.now()): Reading[] {
  const step = demoStepMinutes(rangeMinutes);
  const stepMs = step * MINUTE;
  // The newest demo sample tracks wall-clock time, so every range shows a fresh
  // "last measurement" instead of the start of a 10 or 60 minute bucket.
  const end = Math.floor(now / 5_000) * 5_000;
  const count = Math.max(2, Math.floor(rangeMinutes / step));
  const readings: Reading[] = [];

  for (let i = count; i >= 0; i -= 1) {
    readings.push(readingAt(end - i * stepMs));
  }
  return readings;
}

export const DEMO_POT_COUNT = POTS.length;
