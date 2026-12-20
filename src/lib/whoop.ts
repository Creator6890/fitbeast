// WHOOP export parser ("Create Export" in the WHOOP app → ZIP of CSV files).
//
// Files handled:
//   physiological_cycles.csv  recovery %, resting HR, HRV, skin temp, SpO2, respiratory rate,
//                             energy, and an inline sleep summary
//   sleeps.csv                per-sleep detail (onset/wake, stage minutes, naps)
//   workouts.csv              activity name, duration, energy, distance
//   journal_entries.csv       ignored (self-reported habits, not a health metric)
//
// WHOOP cycles run sleep-to-sleep, so a row is attributed to its WAKE day (the date of "Wake
// onset"), which is how Apple Health and Fitbit date their nights too. Recovery / HRV / RHR for
// that cycle therefore land on the day you woke up with them.
import type { DayMetrics, SourceParseResult, VirtualFile } from './types';
import { cell, col, numCell, parseCsv, toTable, type CsvTable } from './csv';
import { baseName, decodeText } from './zip';

const round = (v: number, d = 0) => {
  const f = Math.pow(10, d);
  return Math.round(v * f) / f;
};
const pad2 = (n: number) => String(n).padStart(2, '0');

interface Naive {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  se: number;
}

function parseNaive(s: string | undefined): Naive | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s.trim());
  if (!m) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], se: m[6] ? +m[6] : 0 };
}

/** Timezone offset in minutes east of UTC for a row's "Cycle timezone" ("UTC-05:00", "-05:00", or IANA name). */
function tzOffsetMin(tz: string | undefined, naive: Naive): number {
  const s = (tz || '').trim();
  const m = /([+-])(\d{2}):?(\d{2})/.exec(s);
  if (m) return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  if (s && /[a-z]/i.test(s)) {
    try {
      const guess = Date.UTC(naive.y, naive.mo - 1, naive.d, naive.h, naive.mi, naive.se);
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: s,
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).formatToParts(new Date(guess));
      const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
      const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
      return Math.round((wall - guess) / 60000);
    } catch {
      return 0;
    }
  }
  return 0;
}

const absMs = (p: Naive, offMin: number) => Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.se) - offMin * 60000;
const dayInOffset = (ms: number, offMin: number) => new Date(ms + offMin * 60000).toISOString().slice(0, 10);

function midnightMs(day: string, offMin: number): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d) - offMin * 60000;
}

function sane(v: number | undefined, lo: number, hi: number): number | undefined {
  if (v === undefined || !isFinite(v) || v < lo || v > hi) return undefined;
  return v;
}

type TableKind = 'cycles' | 'sleeps' | 'workouts' | 'journal' | null;

function kindOf(name: string, t: CsvTable): TableKind {
  const has = (n: string) => t.norm.includes(n);
  if (has('recovery_score_pct') || has('day_strain')) return 'cycles';
  if (has('sleep_onset') && (has('asleep_duration') || has('wake_onset'))) return 'sleeps';
  if (has('activity_name') || has('workout_start_time') || has('workout_start')) return 'workouts';
  if (has('question_text') || has('answered_yes')) return 'journal';
  const b = baseName(name);
  if (b.includes('physiological_cycles') || b.includes('cycles')) return 'cycles';
  if (b.includes('sleeps')) return 'sleeps';
  if (b.includes('workouts')) return 'workouts';
  if (b.includes('journal')) return 'journal';
  return null;
}

const titleCase = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());

interface SleepBundle {
  asleep: number;
  inBed?: number;
  deep?: number;
  light?: number;
  rem?: number;
  awake?: number;
  onsetMs?: number;
  wakeMs?: number;
}

function applySleep(d: DayMetrics, s: SleepBundle, day: string, offMin: number) {
  d.sleepAsleepMin = round(s.asleep);
  if (s.inBed !== undefined) d.sleepInBedMin = round(s.inBed);
  if (s.deep !== undefined) d.sleepDeepMin = round(s.deep);
  if (s.light !== undefined) d.sleepCoreMin = round(s.light);
  if (s.rem !== undefined) d.sleepRemMin = round(s.rem);
  if (s.awake !== undefined) d.sleepAwakeMin = round(s.awake);
  const mid = midnightMs(day, offMin);
  if (s.onsetMs !== undefined) d.sleepStartMin = round((s.onsetMs - mid) / 60000);
  if (s.wakeMs !== undefined) d.sleepEndMin = round((s.wakeMs - mid) / 60000);
}

export function parseWhoop(files: VirtualFile[]): SourceParseResult {
  const days: Record<string, DayMetrics> = {};
  const filesUsed: string[] = [];
  const warnings: string[] = [];
  const stats = { records: 0, parsed: 0, skipped: 0, workouts: 0, days: 0 } as SourceParseResult['stats'];

  const dayAcc = (day: string): DayMetrics => (days[day] = days[day] || {});
  const sleepByDay = new Map<string, { asleep: number; bundle: SleepBundle; offMin: number }>();
  const workoutMin: Record<string, number> = {};
  let sawCycles = false;
  let sawSleeps = false;
  let sawWorkouts = false;

  for (const f of files) {
    const b = baseName(f.name);
    if (!b.endsWith('.csv')) continue;
    if (b.includes('journal')) continue;
    const table = toTable(parseCsv(decodeText(f.bytes)));
    if (!table) continue;
    const kind = kindOf(f.name, table);
    if (!kind || kind === 'journal') continue;
    filesUsed.push(f.name);

    if (kind === 'cycles') {
      sawCycles = true;
      const cStart = col(table, 'cycle_start_time', 'cycle_start');
      const cEnd = col(table, 'cycle_end_time', 'cycle_end');
      const cTz = col(table, 'cycle_timezone', 'timezone');
      const cRec = col(table, 'recovery_score_pct', 'recovery_score', 'recovery');
      const cRhr = col(table, 'resting_heart_rate', 'rhr');
      const cHrv = col(table, 'heart_rate_variability', 'hrv');
      const cSkin = col(table, 'skin_temp', 'skin_temperature');
      const cSpo2 = col(table, 'blood_oxygen_pct', 'blood_oxygen', 'spo2');
      const cResp = col(table, 'respiratory_rate');
      const cSteps = col(table, 'steps');
      const cOnset = col(table, 'sleep_onset');
      const cWake = col(table, 'wake_onset');
      const cAsleep = col(table, 'asleep_duration');
      const cInBed = col(table, 'in_bed_duration');
      const cLight = col(table, 'light_sleep_duration');
      const cDeep = col(table, 'deep_duration', 'deep_sleep_duration', 'sws_duration');
      const cRem = col(table, 'rem_duration', 'rem_sleep_duration');
      const cAwake = col(table, 'awake_duration');
      if (cStart < 0 && cEnd < 0) {
        warnings.push(`${b}: no cycle start/end column found; skipped.`);
        continue;
      }
      for (const r of table.rows) {
        stats.records++;
        const cs = parseNaive(cell(r, cStart)) || parseNaive(cell(r, cEnd));
        if (!cs) {
          stats.skipped++;
          continue;
        }
        const off = tzOffsetMin(cell(r, cTz), cs);
        const startMs = absMs(cs, off);
        const wo = parseNaive(cell(r, cWake));
        const wakeMs = wo ? absMs(wo, off) : undefined;
        const day = wakeMs !== undefined ? dayInOffset(wakeMs, off) : dayInOffset(startMs, off);
        const d = dayAcc(day);
        let used = false;

        const rec = sane(numCell(r, cRec), 1, 100);
        if (rec !== undefined) {
          d.recoveryPct = round(rec, 1);
          used = true;
        }
        const rhr = sane(numCell(r, cRhr), 25, 120);
        if (rhr !== undefined) {
          d.restingHr = round(rhr, 1);
          used = true;
        }
        const hrv = sane(numCell(r, cHrv), 1, 400);
        if (hrv !== undefined) {
          d.hrvAvg = round(hrv, 1);
          used = true;
        }
        const skin = sane(numCell(r, cSkin), 20, 42);
        if (skin !== undefined) {
          d.wristTempC = round(skin, 2);
          used = true;
        }
        const spo2 = sane(numCell(r, cSpo2), 70, 100);
        if (spo2 !== undefined) {
          d.spo2Avg = round(spo2, 1);
          used = true;
        }
        const resp = sane(numCell(r, cResp), 4, 60);
        if (resp !== undefined) {
          d.respRate = round(resp, 1);
          used = true;
        }
        const steps = sane(numCell(r, cSteps), 0, 100000);
        if (steps !== undefined) {
          d.steps = Math.round(steps);
          used = true;
        }
        const asleep = sane(numCell(r, cAsleep), 1, 24 * 60);
        const onset = parseNaive(cell(r, cOnset));
        if (asleep !== undefined && onset) {
          const onsetMs = absMs(onset, off);
          const bundle: SleepBundle = {
            asleep,
            inBed: sane(numCell(r, cInBed), 0, 24 * 60),
            deep: sane(numCell(r, cDeep), 0, 24 * 60),
            light: sane(numCell(r, cLight), 0, 24 * 60),
            rem: sane(numCell(r, cRem), 0, 24 * 60),
            awake: sane(numCell(r, cAwake), 0, 24 * 60),
            onsetMs,
            wakeMs,
          };
          applySleep(d, bundle, day, off);
          used = true;
        }
        if (used) stats.parsed++;
        else stats.skipped++;
      }
    } else if (kind === 'sleeps') {
      sawSleeps = true;
      const cTz = col(table, 'cycle_timezone', 'timezone');
      const cOnset = col(table, 'sleep_onset', 'sleep_start');
      const cWake = col(table, 'wake_onset', 'sleep_end');
      const cAsleep = col(table, 'asleep_duration', 'total_sleep');
      const cInBed = col(table, 'in_bed_duration');
      const cLight = col(table, 'light_sleep_duration');
      const cDeep = col(table, 'deep_duration', 'deep_sleep_duration', 'sws_duration');
      const cRem = col(table, 'rem_duration', 'rem_sleep_duration');
      const cAwake = col(table, 'awake_duration');
      const cNap = col(table, 'nap', 'is_nap', 'nap_flag');
      for (const r of table.rows) {
        stats.records++;
        const onset = parseNaive(cell(r, cOnset));
        const wake = parseNaive(cell(r, cWake));
        const asleepRaw = numCell(r, cAsleep);
        if (!onset || !wake || asleepRaw === undefined || !isFinite(asleepRaw) || asleepRaw < 1) {
          stats.skipped++;
          continue;
        }
        const napRaw = cell(r, cNap).toLowerCase();
        if (cNap >= 0 && ['true', '1', 'yes', 'y'].includes(napRaw)) {
          stats.skipped++;
          continue;
        }
        const off = tzOffsetMin(cell(r, cTz), wake);
        const wakeMs = absMs(wake, off);
        const onsetMs = absMs(onset, off);
        const day = dayInOffset(wakeMs, off);
        stats.parsed++;
        const bundle: SleepBundle = {
          asleep: asleepRaw,
          inBed: sane(numCell(r, cInBed), 0, 24 * 60),
          deep: sane(numCell(r, cDeep), 0, 24 * 60),
          light: sane(numCell(r, cLight), 0, 24 * 60),
          rem: sane(numCell(r, cRem), 0, 24 * 60),
          awake: sane(numCell(r, cAwake), 0, 24 * 60),
          onsetMs,
          wakeMs,
        };
        // keep the longest sleep per wake day as the night's sleep (naps are ignored)
        const prev = sleepByDay.get(day);
        if (!prev || asleepRaw > prev.asleep) sleepByDay.set(day, { asleep: asleepRaw, bundle, offMin: off });
      }
    } else if (kind === 'workouts') {
      sawWorkouts = true;
      const cWStart = col(table, 'workout_start_time', 'workout_start', 'start_time');
      const cWEnd = col(table, 'workout_end_time', 'workout_end', 'end_time');
      const cDur = col(table, 'duration');
      const cAct = col(table, 'activity_name', 'activity');
      const cKcal = col(table, 'energy_burned', 'calories');
      const cDist = col(table, 'distance');
      const cTz = col(table, 'cycle_timezone', 'timezone');
      // Keep the raw distance header to guess its unit before parentheses were stripped.
      const distHeader = cDist >= 0 ? table.headers[cDist].toLowerCase() : '';
      for (const r of table.rows) {
        stats.records++;
        const ws = parseNaive(cell(r, cWStart));
        if (!ws) {
          stats.skipped++;
          continue;
        }
        const off = tzOffsetMin(cell(r, cTz), ws);
        const startMs = absMs(ws, off);
        const day = dayInOffset(startMs, off);
        const we = parseNaive(cell(r, cWEnd));
        let min = numCell(r, cDur);
        if ((min === undefined || !isFinite(min)) && we) min = (absMs(we, off) - startMs) / 60000;
        if (min === undefined || !isFinite(min) || min <= 0 || min > 24 * 60) {
          stats.skipped++;
          continue;
        }
        const kcal = sane(numCell(r, cKcal), 0, 10000);
        let distRaw = sane(numCell(r, cDist), 0, 1000000);
        let km: number | undefined;
        if (distRaw !== undefined) {
          const meters = /\(\s*m\s*\)|\bmeters?\b/.test(distHeader) || (!/\(\s*km\s*\)/.test(distHeader) && distRaw > 100);
          if (/mi/.test(distHeader)) km = distRaw * 1.609344;
          else km = meters ? distRaw / 1000 : distRaw;
          km = round(km, 2);
        }
        const d = dayAcc(day);
        if (!d.workouts) d.workouts = [];
        if (d.workouts.length < 30) {
          d.workouts.push({ type: titleCase(cell(r, cAct) || 'Workout'), min: round(min, 1), kcal: kcal !== undefined ? Math.round(kcal) : undefined, km });
        }
        workoutMin[day] = (workoutMin[day] || 0) + min;
        stats.workouts++;
        stats.parsed++;
      }
    }
  }

  // sleeps.csv has the full stage detail; it wins over the inline summary in cycles.
  for (const [day, s] of sleepByDay) applySleep(dayAcc(day), s.bundle, day, s.offMin);

  // WHOOP doesn't record "exercise minutes"; workout time is the closest equivalent.
  for (const [day, min] of Object.entries(workoutMin)) {
    const d = dayAcc(day);
    if (d.exerciseMin === undefined) d.exerciseMin = round(min);
  }

  if (!sawCycles && !sawSleeps && !sawWorkouts) {
    warnings.push('No WHOOP CSV files were recognised. Expected physiological_cycles.csv, sleeps.csv or workouts.csv.');
  } else if (!sawSleeps && sawCycles) {
    warnings.push('sleeps.csv was not in the import — sleep detail came from the summary inside physiological_cycles.csv.');
  }
  if (!sawWorkouts) warnings.push('workouts.csv was not in the import, so no WHOOP workouts were added.');

  const keys = Object.keys(days).sort();
  stats.days = keys.length;
  stats.firstDay = keys[0];
  stats.lastDay = keys[keys.length - 1];
  return { days, stats, warnings, filesUsed };
}
