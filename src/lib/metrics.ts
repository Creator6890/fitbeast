// Date, statistics and reference-norm helpers used by the insight engine and UI.
import type { DayMetrics } from './types';

export function diffDays(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

export function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function mean(a: number[]): number | undefined {
  if (!a.length) return undefined;
  let s = 0;
  for (const v of a) s += v;
  return s / a.length;
}

export function sum(a: number[]): number {
  let s = 0;
  for (const v of a) s += v;
  return s;
}

export function std(a: number[]): number | undefined {
  const m = mean(a);
  if (m === undefined || a.length < 2) return undefined;
  let s = 0;
  for (const v of a) s += (v - m) * (v - m);
  return Math.sqrt(s / (a.length - 1));
}

export function median(a: number[]): number | undefined {
  if (!a.length) return undefined;
  const b = [...a].sort((x, y) => x - y);
  const mid = Math.floor(b.length / 2);
  return b.length % 2 ? b[mid] : (b[mid - 1] + b[mid]) / 2;
}

export function clamp(v: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Piecewise-linear mapping: value at x0 → y0, x1 → y1, clamped between y0/y1. */
export function lerpScore(x: number, x0: number, y0: number, x1: number, y1: number): number {
  if (x0 === x1) return y0;
  const t = (x - x0) / (x1 - x0);
  return clamp(y0 + t * (y1 - y0), Math.min(y0, y1), Math.max(y0, y1));
}

export function ageFromBirthDate(birthDate: string | undefined, onDay: string): number | undefined {
  if (!birthDate) return undefined;
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [y, m, d] = onDay.split('-').map(Number);
  if (!by || !y) return undefined;
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age--;
  return age >= 5 && age <= 110 ? age : undefined;
}

// FRIEND registry reference percentiles for VO2max (mL/kg/min), Kaminsky et al., Mayo Clin Proc 2015.
// Columns: 10th, 25th, 50th, 75th, 90th percentile.
export type SexKey = 'male' | 'female';
type Pct = [number, number, number, number, number];
const BANDS = [20, 30, 40, 50, 60, 70] as const;
export const VO2_NORMS: Record<SexKey, Record<number, Pct>> = {
  male: {
    20: [32.1, 40.1, 48.0, 55.2, 61.8],
    30: [30.2, 35.9, 42.4, 49.2, 56.5],
    40: [26.8, 31.9, 37.8, 45.0, 52.1],
    50: [22.8, 27.1, 32.6, 39.7, 45.6],
    60: [19.8, 23.7, 28.2, 34.5, 40.3],
    70: [17.1, 20.4, 24.4, 30.4, 36.6],
  },
  female: {
    20: [23.9, 30.5, 37.6, 44.7, 51.3],
    30: [20.9, 25.3, 30.2, 36.1, 41.4],
    40: [18.8, 22.1, 26.7, 32.4, 38.4],
    50: [17.3, 19.9, 23.4, 27.6, 32.0],
    60: [14.6, 17.2, 20.0, 23.8, 27.0],
    70: [13.6, 15.6, 18.3, 20.8, 23.1],
  },
};

/** Rough percentile (0-100) for a VO2max value vs FRIEND norms for age band + sex. */
export function vo2Percentile(vo2: number, age: number | undefined, sex: 'male' | 'female' | undefined): number | undefined {
  if (!isFinite(vo2) || vo2 <= 0) return undefined;
  const band = Math.min(70, Math.max(20, Math.floor((age ?? 35) / 10) * 10));
  const pcts = [10, 25, 50, 75, 90];
  const calc = (t: Pct): number => {
    const xs = [t[0], t[1], t[2], t[3], t[4]];
    if (vo2 <= xs[0]) {
      // extrapolate below the 10th percentile using the 10–25 slope
      const slope = (xs[1] - xs[0]) / 15;
      return clamp(10 - (xs[0] - vo2) / Math.max(slope, 0.05), 0, 10);
    }
    if (vo2 >= xs[4]) {
      const slope = (xs[4] - xs[3]) / 15;
      return clamp(90 + (vo2 - xs[4]) / Math.max(slope, 0.05), 90, 100);
    }
    for (let i = 0; i < 4; i++) {
      if (vo2 <= xs[i + 1]) {
        const f = (vo2 - xs[i]) / (xs[i + 1] - xs[i]);
        return pcts[i] + f * (pcts[i + 1] - pcts[i]);
      }
    }
    return 50;
  };
  if (sex === 'male' || sex === 'female') return Math.round(calc(VO2_NORMS[sex][band]));
  const both = (calc(VO2_NORMS.male[band]) + calc(VO2_NORMS.female[band])) / 2;
  return Math.round(both);
}

export function bmi(weightKg: number, heightCm: number): number {
  const h = heightCm / 100;
  return weightKg / (h * h);
}

export function bmiLabel(v: number): string {
  if (v < 18.5) return 'Underweight';
  if (v < 25) return 'Healthy';
  if (v < 30) return 'Overweight';
  if (v < 35) return 'Obesity I';
  if (v < 40) return 'Obesity II';
  return 'Obesity III';
}

/** Workout types that count as muscle-strengthening activity. */
export function isStrengthWorkout(t: string): boolean {
  return /Strength|CoreTraining|HighIntensityIntervalTraining|CrossTraining/i.test(t);
}

export function isCardioWorkout(t: string): boolean {
  return /Running|Walking|Cycling|Swimming|HIIT|HighIntensityIntervalTraining|Rowing|Elliptical|Hiking|Cardio|Dance|Yoga|Jump/i.test(t) && !isStrengthWorkout(t);
}

/** Human label for a stripped HKWorkoutActivityType, e.g. "TraditionalStrengthTraining" → "Strength training". */
export function workoutLabel(t: string): string {
  if (/TraditionalStrengthTraining|FunctionalStrengthTraining/.test(t)) return 'Strength training';
  if (/HighIntensityIntervalTraining/.test(t)) return 'HIIT';
  return t.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

/** Days that have at least one useful metric (filters stray single-value days out of windows). */
export function hasData(m: DayMetrics): boolean {
  return (
    m.steps !== undefined ||
    m.hrAvg !== undefined ||
    m.restingHr !== undefined ||
    m.sleepAsleepMin !== undefined ||
    m.activeKcal !== undefined ||
    m.exerciseMin !== undefined ||
    m.vo2max !== undefined ||
    m.weightKg !== undefined
  );
}

export type DayEntry = [string, DayMetrics];

export function sortedDays(days: Record<string, DayMetrics>): DayEntry[] {
  return Object.entries(days).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** Last n calendar days ending at `endDay` (inclusive). */
export function windowEnding(entries: DayEntry[], anchor: string, n: number, offset = 0): DayEntry[] {
  const end = addDays(anchor, -offset);
  const start = addDays(end, -(n - 1));
  return entries.filter(([d]) => d >= start && d <= end);
}
