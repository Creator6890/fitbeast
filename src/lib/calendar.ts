// Calendar helpers: day-level score, month/week grids and heat metrics for the Calendar tab.
import type { DayMetrics } from './types';
import { addDays, sum } from './metrics';

function pw(x: number, pts: [number, number][]): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return pts[pts.length - 1][1];
}

/**
 * 0–100 "day score" from what a single day contains: steps, sleep, exercise, active energy
 * and (resting HR or HRV). Missing components are dropped and weights renormalised.
 */
export function dayScore(m: DayMetrics | undefined): number | undefined {
  if (!m) return undefined;
  const parts: [number, number][] = [];
  if (m.steps !== undefined) parts.push([pw(m.steps, [[2500, 0], [5000, 55], [8000, 90], [10000, 100]]), 0.3]);
  if (m.sleepAsleepMin !== undefined) parts.push([pw(m.sleepAsleepMin, [[240, 0], [360, 55], [420, 90], [480, 100], [600, 85]]), 0.25]);
  if (m.exerciseMin !== undefined) parts.push([pw(m.exerciseMin, [[0, 0], [15, 45], [30, 80], [60, 100]]), 0.2]);
  if (m.activeKcal !== undefined) parts.push([pw(m.activeKcal, [[150, 0], [300, 50], [500, 85], [800, 100]]), 0.15]);
  if (m.restingHr !== undefined) parts.push([pw(m.restingHr, [[48, 100], [58, 88], [70, 60], [85, 20], [100, 0]]), 0.1]);
  else if (m.hrvAvg !== undefined) parts.push([pw(m.hrvAvg, [[20, 10], [40, 60], [60, 90], [90, 100]]), 0.1]);
  if (!parts.length) return undefined;
  const tw = sum(parts.map((p) => p[1]));
  return Math.round(sum(parts.map((p) => p[0] * p[1])) / tw);
}

export function dayScoreLabel(score: number | undefined): string {
  if (score === undefined) return 'No score';
  return score >= 80 ? 'Strong day' : score >= 65 ? 'Good day' : score >= 50 ? 'Okay day' : 'Light day';
}

export type HeatMetricId = 'score' | 'steps' | 'sleep' | 'exercise' | 'active' | 'hrv' | 'spo2' | 'daylight';

export interface HeatMetric {
  id: HeatMetricId;
  label: string;
  unit: string;
  goal?: number;
  /** Value for a day (sleep is in hours). */
  get: (m: DayMetrics) => number | undefined;
  /** Short value shown in a month cell / bar label. */
  short: (v: number) => string;
  /** Full value for the legend / tooltip. */
  full: (v: number) => string;
}

const compact = (v: number): string => {
  if (v >= 10000) return `${(v / 1000).toFixed(0)}k`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return String(Math.round(v));
};

export const HEAT_METRICS: HeatMetric[] = [
  { id: 'score', label: 'Day score', unit: 'pts', goal: 100, get: (m) => dayScore(m), short: (v) => String(Math.round(v)), full: (v) => `${Math.round(v)} / 100` },
  { id: 'steps', label: 'Steps', unit: 'steps', goal: 8000, get: (m) => m.steps, short: compact, full: (v) => `${Math.round(v).toLocaleString('en-US')} steps` },
  { id: 'sleep', label: 'Sleep', unit: 'h', goal: 7.5, get: (m) => (m.sleepAsleepMin ? m.sleepAsleepMin / 60 : undefined), short: (v) => `${v.toFixed(1)}h`, full: (v) => `${v.toFixed(1)} h asleep` },
  { id: 'exercise', label: 'Exercise', unit: 'min', goal: 30, get: (m) => m.exerciseMin, short: (v) => `${Math.round(v)}m`, full: (v) => `${Math.round(v)} exercise min` },
  { id: 'active', label: 'Active energy', unit: 'kcal', goal: 500, get: (m) => m.activeKcal, short: compact, full: (v) => `${Math.round(v)} kcal` },
  { id: 'hrv', label: 'HRV', unit: 'ms', get: (m) => m.hrvAvg, short: (v) => `${Math.round(v)}ms`, full: (v) => `${Math.round(v)} ms` },
  { id: 'spo2', label: 'Blood oxygen', unit: '%', get: (m) => m.spo2Avg, short: (v) => `${v.toFixed(0)}%`, full: (v) => `${v.toFixed(1)}%` },
  { id: 'daylight', label: 'Daylight', unit: 'min', goal: 30, get: (m) => m.daylightMin, short: (v) => `${Math.round(v)}m`, full: (v) => `${Math.round(v)} min daylight` },
];

export const heatMetricById = (id: string): HeatMetric => HEAT_METRICS.find((m) => m.id === id) ?? HEAT_METRICS[0];

/** 0–1 fraction used for ring fill and colour. `periodMax` is used for metrics without a goal. */
export function heatFraction(id: HeatMetricId, value: number, periodMax?: number): number {
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  if (id === 'spo2') return clamp01((value - 90) / 10);
  if (id === 'hrv') return periodMax && periodMax > 0 ? clamp01(value / periodMax) : 0;
  const goal = heatMetricById(id).goal;
  return goal ? clamp01(value / goal) : 0;
}

export function heatColor(frac: number): string {
  if (frac >= 0.85) return 'var(--lime)';
  if (frac >= 0.6) return 'var(--teal)';
  if (frac >= 0.34) return 'var(--amber)';
  if (frac > 0) return 'var(--red)';
  return 'rgba(255,255,255,0.25)';
}

// ---------- dates ----------
const pad = (n: number) => String(n).padStart(2, '0');

export function isoFromUTC(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Weekday index with Monday = 0 … Sunday = 6. */
export function mondayIndex(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** 42 dates (6 weeks × Mon–Sun) covering the given month. */
export function monthMatrix(year: number, month: number): string[] {
  const first = new Date(Date.UTC(year, month, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const start = new Date(Date.UTC(year, month, 1 - offset));
  const out: string[] = [];
  for (let i = 0; i < 42; i++) out.push(isoFromUTC(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + i))));
  return out;
}

/** Monday…Sunday week containing `day`. */
export function weekDays(day: string): string[] {
  const start = addDays(day, -mondayIndex(day));
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** Move `day` by `delta` months, clamping the day-of-month. */
export function shiftMonth(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const total = y * 12 + (m - 1) + delta;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const nd = Math.min(d, daysInMonth(ny, nm));
  return `${ny}-${pad(nm + 1)}-${pad(nd)}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const weekdayLong = (day: string): string => WEEKDAYS[mondayIndex(day)];
export const weekdayShort = (day: string): string => WEEKDAYS_SHORT[mondayIndex(day)];
export const weekdayLetter = (day: string): string => WEEKDAYS_SHORT[mondayIndex(day)][0];
export const weekdayHeaders = (): string[] => WEEKDAYS_SHORT;

export function monthLabel(day: string): string {
  const [y, m] = day.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export function shortMonthLabel(day: string): string {
  const [, m] = day.split('-').map(Number);
  return MONTHS_SHORT[m - 1];
}

/** "14 – 20 Dec 2026" / "30 Nov – 6 Dec 2026" / "29 Dec 2025 – 4 Jan 2026". */
export function weekLabel(days: string[]): string {
  const a = days[0];
  const b = days[days.length - 1];
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  if (ay !== by) return `${ad} ${MONTHS_SHORT[am - 1]} ${ay} – ${bd} ${MONTHS_SHORT[bm - 1]} ${by}`;
  if (am !== bm) return `${ad} ${MONTHS_SHORT[am - 1]} – ${bd} ${MONTHS_SHORT[bm - 1]} ${by}`;
  return `${ad} – ${bd} ${MONTHS_SHORT[bm - 1]} ${by}`;
}

/** "Sat, 19 Dec 2026" */
export function dayTitle(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  const [y] = day.split('-').map(Number);
  return `${weekdayShort(day)}, ${d} ${MONTHS_SHORT[m - 1]} ${y}`;
}
