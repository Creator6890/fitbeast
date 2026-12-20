// Multi-source merge: Apple Health, WHOOP and Fitbit each keep their own per-day rollups, and the
// view the rest of the app reads is rebuilt deterministically from them.
import type { DayMetrics, ImportMeta, SourceEntry, SourceKind } from './types';
import { SOURCE_LABELS } from './types';

export const SOURCE_ORDER: SourceKind[] = ['apple', 'whoop', 'fitbit'];

export const sourceLabel = (k: SourceKind): string => SOURCE_LABELS[k];

const SLEEP_KEYS: (keyof DayMetrics)[] = [
  'sleepAsleepMin',
  'sleepInBedMin',
  'sleepDeepMin',
  'sleepCoreMin',
  'sleepRemMin',
  'sleepAwakeMin',
  'sleepStartMin',
  'sleepEndMin',
];

export type SourceMap = Partial<Record<SourceKind, { days: Record<string, DayMetrics> }>>;

/**
 * Merge per-source day maps into one.
 * - Scalar fields (steps, resting HR, HRV, SpO2, …): the first source in Apple → WHOOP → Fitbit
 *   that reports a value wins, so two wearables never sum the same walk twice.
 * - Sleep fields travel as one bundle from the first source that reports sleep, so stages and
 *   timings from different devices are never mixed into one night.
 * - Workouts come from the first source that has them for that day.
 */
export function mergeSources(sources: SourceMap): Record<string, DayMetrics> {
  const all = new Set<string>();
  for (const k of SOURCE_ORDER) for (const d of Object.keys(sources[k]?.days || {})) all.add(d);
  const out: Record<string, DayMetrics> = {};
  for (const day of all) {
    const parts: DayMetrics[] = [];
    for (const k of SOURCE_ORDER) {
      const m = sources[k]?.days[day];
      if (m) parts.push(m);
    }
    if (!parts.length) continue;
    const m: DayMetrics = {};
    const write = (key: keyof DayMetrics, v: unknown) => {
      (m as unknown as Record<string, unknown>)[key] = v;
    };
    for (const p of parts) {
      for (const key of Object.keys(p) as (keyof DayMetrics)[]) {
        if (key === 'workouts' || SLEEP_KEYS.includes(key)) continue;
        if (m[key] === undefined && p[key] !== undefined) write(key, p[key]);
      }
    }
    const sleeper = parts.find((p) => p.sleepAsleepMin !== undefined) ?? parts.find((p) => SLEEP_KEYS.some((k) => p[k] !== undefined));
    if (sleeper) {
      for (const k of SLEEP_KEYS) {
        const v = sleeper[k];
        if (v !== undefined) write(k, v);
      }
    }
    const wk = parts.find((p) => p.workouts && p.workouts.length > 0);
    if (wk) m.workouts = wk.workouts;
    out[day] = m;
  }
  return out;
}

export interface ApplyImportInput {
  source: SourceKind;
  days: Record<string, DayMetrics>;
  bytes: number;
  stats: { parsed: number; workouts: number };
  filesUsed: string[];
}

/**
 * Fold one import into per-source storage.
 * - Same source again: overlapping days are replaced by the newer values, other days are kept.
 * - Data with no source breakdown (a cloud mirror from another device, or a pre-sources local
 *   dataset) is kept as an Apple-priority base so nothing already stored is lost.
 */
export function applyImport(
  cur: { days: Record<string, DayMetrics>; imports: ImportMeta[]; sources?: Partial<Record<SourceKind, SourceEntry>> },
  res: ApplyImportInput,
  fileName: string,
  importedAt: string,
): { sources: Partial<Record<SourceKind, SourceEntry>>; days: Record<string, DayMetrics> } {
  const sources: Partial<Record<SourceKind, SourceEntry>> = { ...(cur.sources || {}) };
  if (!cur.sources && Object.keys(cur.days).length > 0 && !sources.apple) {
    sources.apple = {
      kind: 'apple',
      importedAt: cur.imports[0]?.importedAt ?? importedAt,
      fileName: cur.imports[0]?.fileName ?? 'Existing data',
      bytes: 0,
      recordCount: 0,
      dayCount: Object.keys(cur.days).length,
      firstDay: Object.keys(cur.days).sort()[0],
      lastDay: Object.keys(cur.days).sort().pop(),
      workouts: 0,
      days: cur.days,
    };
  }
  const prev = sources[res.source];
  const days: Record<string, DayMetrics> = { ...(prev?.days || {}), ...res.days };
  const keys = Object.keys(days).sort();
  const workouts = keys.reduce((n, d) => n + (days[d].workouts?.length || 0), 0);
  sources[res.source] = {
    kind: res.source,
    importedAt,
    fileName,
    bytes: res.bytes,
    recordCount: res.stats.parsed,
    dayCount: keys.length,
    firstDay: keys[0],
    lastDay: keys[keys.length - 1],
    workouts,
    days,
  };
  return { sources, days: mergeSources(sources) };
}

/** Days whose merged value changed (sent to the cloud instead of the whole history). */
export function changedDays(prev: Record<string, DayMetrics>, next: Record<string, DayMetrics>): Record<string, DayMetrics> {
  const out: Record<string, DayMetrics> = {};
  for (const [day, m] of Object.entries(next)) {
    if (JSON.stringify(prev[day]) !== JSON.stringify(m)) out[day] = m;
  }
  return out;
}

/** Sources present in a dataset, in precedence order. */
export function listSources(sources: Partial<Record<SourceKind, SourceEntry>> | undefined): SourceEntry[] {
  if (!sources) return [];
  return SOURCE_ORDER.map((k) => sources[k]).filter((s): s is SourceEntry => !!s);
}
