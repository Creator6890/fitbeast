// Chart series definitions and small helpers shared by Overview and Trends.
import type { DayMetrics } from './types';
import { sortedDays } from './metrics';

export interface SeriesDef {
  id: string;
  label: string;
  unit: string;
  group: 'vitals' | 'sleep' | 'activity' | 'body' | 'resp';
  get: (m: DayMetrics) => number | undefined;
  fmt: (v: number) => string;
  sub?: (m: DayMetrics) => string;
}

export const clockFromMin = (v: number): string => {
  const t = ((Math.round(v) % 1440) + 1440) % 1440;
  const h24 = Math.floor(t / 60);
  const m = t % 60;
  const ampm = h24 >= 12 ? 'pm' : 'am';
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h}:${String(m).padStart(2, '0')} ${ampm}`;
};

export const sleepEffOf = (m: DayMetrics): number | undefined => {
  if (!m.sleepAsleepMin) return undefined;
  const denom = m.sleepAwakeMin ? m.sleepAsleepMin + m.sleepAwakeMin : m.sleepInBedMin ?? m.sleepAsleepMin;
  return denom > 0 ? (m.sleepAsleepMin / denom) * 100 : undefined;
};

export const SERIES: SeriesDef[] = [
  { id: 'resting_hr', label: 'Resting heart rate', unit: 'bpm', group: 'vitals', get: (m) => m.restingHr, fmt: (v) => `${Math.round(v)} bpm` },
  { id: 'recovery', label: 'Recovery (WHOOP)', unit: '%', group: 'vitals', get: (m) => m.recoveryPct, fmt: (v) => `${Math.round(v)}%` },
  { id: 'hrv', label: 'HRV (SDNN)', unit: 'ms', group: 'vitals', get: (m) => m.hrvAvg, fmt: (v) => `${Math.round(v)} ms` },
  { id: 'hr_avg', label: 'Average heart rate', unit: 'bpm', group: 'vitals', get: (m) => m.hrAvg, fmt: (v) => `${Math.round(v)} bpm` },
  { id: 'spo2', label: 'Blood oxygen (SpO₂)', unit: '%', group: 'resp', get: (m) => m.spo2Avg, fmt: (v) => `${v.toFixed(1)}%` },
  { id: 'breathing_dist', label: 'Breathing disturbances', unit: '/hr', group: 'resp', get: (m) => m.breathingDisturbances, fmt: (v) => `${v.toFixed(1)} /hr` },
  { id: 'resp_rate', label: 'Respiratory rate', unit: '/min', group: 'resp', get: (m) => m.respRate, fmt: (v) => `${v.toFixed(1)} /min` },
  { id: 'sleep_hours', label: 'Sleep duration', unit: 'h', group: 'sleep', get: (m) => (m.sleepAsleepMin ? m.sleepAsleepMin / 60 : undefined), fmt: (v) => `${v.toFixed(1)} h` },
  { id: 'deep_sleep', label: 'Deep sleep', unit: 'min', group: 'sleep', get: (m) => m.sleepDeepMin, fmt: (v) => `${Math.round(v)} min` },
  { id: 'rem_sleep', label: 'REM sleep', unit: 'min', group: 'sleep', get: (m) => m.sleepRemMin, fmt: (v) => `${Math.round(v)} min` },
  { id: 'sleep_eff', label: 'Sleep efficiency', unit: '%', group: 'sleep', get: sleepEffOf, fmt: (v) => `${Math.round(v)}%` },
  { id: 'bedtime', label: 'Bedtime', unit: 'time', group: 'sleep', get: (m) => m.sleepStartMin, fmt: (v) => clockFromMin(v) },
  { id: 'steps', label: 'Steps', unit: 'steps', group: 'activity', get: (m) => m.steps, fmt: (v) => Math.round(v).toLocaleString('en-US') },
  { id: 'active_kcal', label: 'Active energy', unit: 'kcal', group: 'activity', get: (m) => m.activeKcal, fmt: (v) => `${Math.round(v)} kcal` },
  { id: 'exercise_min', label: 'Exercise minutes', unit: 'min', group: 'activity', get: (m) => m.exerciseMin, fmt: (v) => `${Math.round(v)} min` },
  { id: 'daylight', label: 'Time in daylight', unit: 'min', group: 'activity', get: (m) => m.daylightMin, fmt: (v) => `${Math.round(v)} min` },
  { id: 'vo2max', label: 'VO₂max (cardio fitness)', unit: 'mL/kg/min', group: 'vitals', get: (m) => m.vo2max, fmt: (v) => v.toFixed(1) },
  { id: 'weight', label: 'Weight', unit: 'kg', group: 'body', get: (m) => m.weightKg, fmt: (v) => `${v.toFixed(1)} kg` },
  { id: 'body_fat', label: 'Body fat', unit: '%', group: 'body', get: (m) => m.bodyFatPct, fmt: (v) => `${v.toFixed(1)}%` },
  { id: 'steadiness', label: 'Walking steadiness', unit: '%', group: 'body', get: (m) => m.walkingSteadiness, fmt: (v) => `${Math.round(v)}%` },
  { id: 'audio', label: 'Environmental sound', unit: 'dB', group: 'activity', get: (m) => m.audioEnvDb, fmt: (v) => `${Math.round(v)} dB` },
];

export const seriesById = (id: string): SeriesDef => SERIES.find((s) => s.id === id) ?? SERIES[0];

export interface Point {
  day: string;
  value: number | undefined;
}

/** All points of a series (optionally only the last n calendar days of data). */
export function seriesPoints(days: Record<string, DayMetrics>, def: SeriesDef, lastN?: number): Point[] {
  const entries = sortedDays(days);
  const slice = lastN ? entries.slice(-lastN) : entries;
  return slice.map(([day, m]) => ({ day, value: def.get(m) }));
}

export function movingAvg(points: Point[], window = 7): Point[] {
  const out: Point[] = [];
  const buf: number[] = [];
  for (const p of points) {
    if (p.value === undefined) {
      // keep the line continuous across missing days without inventing a value
      out.push({ day: p.day, value: undefined });
      continue;
    }
    buf.push(p.value);
    if (buf.length > window) buf.shift();
    out.push({ day: p.day, value: buf.reduce((a, b) => a + b, 0) / buf.length });
  }
  return out;
}

/** Average of the last n days of values, and the average of the n days before that. */
export function recentVsPrior(points: Point[], n = 30): { recent?: number; prior?: number; recentN: number; priorN: number } {
  const vals = points.map((p) => p.value);
  const recent = vals.slice(-n).filter((v): v is number => v !== undefined);
  const prior = vals.slice(-2 * n, -n).filter((v): v is number => v !== undefined);
  const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : undefined);
  return { recent: mean(recent), prior: mean(prior), recentN: recent.length, priorN: prior.length };
}
