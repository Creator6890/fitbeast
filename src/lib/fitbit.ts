// Fitbit parser for Google Takeout / Google Health exports.
//
// Two layouts exist and both are read:
//   Legacy "Global Export Data" JSON:  steps-*.json, distance-*.json, sleep-*.json,
//       resting_heart_rate-*.json, exercise-*.json, weight-*.json
//   Newer "_GoogleData" CSV folders:   steps_*.csv, distance_*.csv, active_minutes_*.csv,
//       daily_resting_heart_rate.csv, daily_heart_rate_variability.csv,
//       daily_respiratory_rate.csv, UserSleeps_*.csv, UserSleepStages_*.csv, weight.csv
//   CSV folders:                       Oxygen Saturation (SpO2)/Daily SpO2 - *.csv,
//       Heart Rate Variability/Daily Heart Rate Variability Summary - *.csv,
//       Heart Rate Variability/Daily Respiratory Rate Summary - *.csv
//
// Records stored in UTC (per-minute steps/distance, heart rate) are bucketed into local days
// using the device's timezone offset; records written in local wall time (sleep, exercise) are
// used as-is. Per-second heart_rate-*.json files and total-calorie files are skipped on purpose:
// they are huge and nothing in the model needs them.
import type { DayMetrics, SourceParseResult, VirtualFile } from './types';
import { cell, col, numCell, parseCsv, toTable } from './csv';
import { baseName, decodeText } from './zip';

export interface FitbitOptions {
  /** Minutes east of UTC used to turn UTC timestamps into days (default: this device's timezone). */
  tzOffsetMin?: number;
}

const round = (v: number, d = 0) => {
  const f = Math.pow(10, d);
  return Math.round(v * f) / f;
};
const pad2 = (n: number) => String(n).padStart(2, '0');

const RELEVANT = [
  /^(steps|distance|sleep|resting_heart_rate|exercise|weight)-[^/]*\.json$/,
  /^(steps|distance|active_minutes|body_fat)_[^/]*\.csv$/,
  /^daily_resting_heart_rate\.csv$/,
  /^daily_heart_rate_variability\.csv$/,
  /^daily_respiratory_rate\.csv$/,
  /^daily_oxygen_saturation[^/]*\.csv$/,
  /^daily_spo2[^/]*\.csv$/,
  /^daily heart rate variability summary.*\.csv$/,
  /^daily respiratory rate summary.*\.csv$/,
  /^daily spo2.*\.csv$/,
  /^weight\.csv$/,
  /^usersleeps_[^/]*\.csv$/,
  /^usersleepstages_[^/]*\.csv$/,
];

/** True when a file basename is one Fitbit's parser reads. */
export function isFitbitFile(name: string): boolean {
  const b = baseName(name);
  return RELEVANT.some((r) => r.test(b));
}

/** True when a name looks like Fitbit data at all (used to recognise a Takeout ZIP). */
export function looksLikeFitbit(name: string): boolean {
  const b = baseName(name);
  return isFitbitFile(name) || /^(heart_rate|heartrate|calories|sleep_score|exercise)-[^/]*\.(json|csv)$/.test(b) || /^user(sleeps|sleepstages|sleepscores|exercises)_/i.test(b) || b === 'weight.csv';
}

// ---------- date helpers ----------

/** "03/14/24 07:08:57" → ms treating the wall time as UTC (steps/distance files store UTC). */
function parseUsAsUtc(s: string): number | undefined {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s.trim());
  if (!m) return undefined;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return Date.UTC(y, Number(m[1]) - 1, Number(m[2]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
}

/** "03/14/24 07:08:57" → "2024-03-14" (local wall time, used by exercise logs). */
function usLocalDay(s: string): string | undefined {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})/.exec(s.trim());
  if (!m) return undefined;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return `${y}-${pad2(Number(m[1]))}-${pad2(Number(m[2]))}`;
}

/** "MM/DD/YY" / "MM/DD/YYYY" / "YYYY-MM-DD" → "YYYY-MM-DD". */
function anyDay(s: string): string | undefined {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})/.exec(t);
  if (!m) return undefined;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return `${y}-${pad2(Number(m[1]))}-${pad2(Number(m[2]))}`;
}

interface OffsetDateTime {
  ms: number;
  offMin: number;
}

/** Parse "YYYY-MM-DD HH:MM:SS+HHMM" / ISO with offset / trailing Z into an absolute instant + its offset. */
function parseOffsetDateTime(s: string): OffsetDateTime | null {
  const t = s.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([+-])(\d{2}):?(\d{2})?/.exec(t);
  if (m) {
    const off = (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9] || 0));
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0)) - off * 60000;
    return { ms, offMin: off };
  }
  if (/Z$/i.test(t) || /[+-]\d{2}:?\d{2}$/.test(t)) {
    const ms = Date.parse(t.replace(' ', 'T'));
    if (isFinite(ms)) return { ms, offMin: -new Date(ms).getTimezoneOffset() };
  }
  return null;
}

/** Naive local ISO "YYYY-MM-DDTHH:MM:SS(.000)" → minutes from `day` midnight. */
function relMinFromNaive(s: string, day: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s.trim());
  if (!m) return undefined;
  const [y, mo, d] = day.split('-').map(Number);
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
  return (ms - Date.UTC(y, mo - 1, d)) / 60000;
}

/** Absolute instant → minutes from `day` midnight in the same offset. */
function relMinFromAbs(ms: number, day: string, offMin: number): number {
  const [y, mo, d] = day.split('-').map(Number);
  return (ms - (Date.UTC(y, mo - 1, d) - offMin * 60000)) / 60000;
}

function dayOfAbs(ms: number, offMin: number): string {
  return new Date(ms + offMin * 60000).toISOString().slice(0, 10);
}

/** Per-minute CSV timestamp ("2024-10-27T00:00:04Z") → local day; date-only values stay as-is. */
function csvDay(s: string, offMin: number): string | undefined {
  const t = s.trim();
  if (!t) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(t)) {
    const ms = Date.parse(t.replace(' ', 'T'));
    return isFinite(ms) ? dayOfAbs(ms, offMin) : undefined;
  }
  if (/^\d{4}-\d{2}-\d{2}[ T]/.test(t)) return t.slice(0, 10); // naive local
  return anyDay(t);
}

/** Weight unit guess: Takeout JSON is pounds (Google copies US units), but metric accounts can
 *  show kg. When BMI is present the implied height settles it; otherwise values over 120 are lb. */
function weightToKg(w: number, bmi?: number): number {
  if (bmi && bmi > 5) {
    const inchesIfLb = Math.sqrt((703 * w) / bmi);
    const metersIfKg = Math.sqrt(w / bmi);
    const lbPlausible = inchesIfLb >= 50 && inchesIfLb <= 90;
    const kgPlausible = metersIfKg >= 1.3 && metersIfKg <= 2.2;
    if (lbPlausible && !kgPlausible) return w * 0.45359237;
    if (kgPlausible && !lbPlausible) return w;
  }
  return w > 120 ? w * 0.45359237 : w;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : Number(v);
  return isFinite(n) ? n : undefined;
};

const DIST_UNIT_KM: Record<string, number> = { kilometer: 1, kilometers: 1, mile: 1.609344, miles: 1.609344, meter: 0.001, meters: 0.001 };

interface SleepAcc {
  asleep: number;
  inBed?: number;
  awake?: number;
  deep?: number;
  core?: number;
  rem?: number;
  startMin?: number;
  endMin?: number;
}

export function parseFitbit(files: VirtualFile[], opts: FitbitOptions = {}): SourceParseResult {
  const offMin = opts.tzOffsetMin ?? -new Date().getTimezoneOffset();
  const days: Record<string, DayMetrics> = {};
  const filesUsed: string[] = [];
  const warnings: string[] = [];
  const stats = { records: 0, parsed: 0, skipped: 0, workouts: 0, days: 0 } as SourceParseResult['stats'];

  const dayAcc = (day: string): DayMetrics => (days[day] = days[day] || {});
  const stepsAcc: Record<string, number> = {};
  const distAcc: Record<string, number> = {};
  const activeMinAcc: Record<string, number> = {};
  const workoutMinAcc: Record<string, number> = {};
  const avgAcc: Record<'rhr' | 'hrv' | 'resp' | 'spo2', Record<string, { s: number; n: number }>> = { rhr: {}, hrv: {}, resp: {}, spo2: {} };
  const sleepByDay = new Map<string, SleepAcc>();
  const weightByDay = new Map<string, { kg: number; fat?: number; ts: number }>();
  const seen = new Set<string>();
  // New-format sleep sessions are split across two CSVs; joined after all files are read.
  const sessions = new Map<string, { wakeDay: string; offMin: number; asleep: number; awake?: number; inBed?: number; startMs: number; endMs: number }>();
  const stages = new Map<string, { deep: number; core: number; rem: number; awake: number }>();

  const addAvg = (k: 'rhr' | 'hrv' | 'resp' | 'spo2', day: string, v: number) => {
    const a = (avgAcc[k][day] = avgAcc[k][day] || { s: 0, n: 0 });
    a.s += v;
    a.n++;
  };

  const offerSleep = (day: string, s: SleepAcc) => {
    const prev = sleepByDay.get(day);
    if (!prev || s.asleep > prev.asleep) sleepByDay.set(day, s);
  };

  for (const f of files) {
    const b = baseName(f.name);
    if (!isFitbitFile(b)) continue;
    const text = decodeText(f.bytes);

    // ---------------- legacy JSON files ----------------
    if (b.endsWith('.json')) {
      let arr: unknown;
      try {
        arr = JSON.parse(text);
      } catch {
        warnings.push(`${b}: not valid JSON — skipped.`);
        continue;
      }
      if (!Array.isArray(arr)) continue;
      filesUsed.push(f.name);

      if (/^steps-/.test(b)) {
        for (const e of arr as Record<string, unknown>[]) {
          stats.records++;
          const dt = String(e?.dateTime ?? '');
          const v = num(e?.value);
          const ms = parseUsAsUtc(dt);
          if (!dt || v === undefined || ms === undefined || seen.has(`st:${dt}`)) {
            stats.skipped++;
            continue;
          }
          seen.add(`st:${dt}`);
          const day = dayOfAbs(ms, offMin);
          stepsAcc[day] = (stepsAcc[day] || 0) + v;
          stats.parsed++;
        }
      } else if (/^distance-/.test(b)) {
        for (const e of arr as Record<string, unknown>[]) {
          stats.records++;
          const dt = String(e?.dateTime ?? '');
          const v = num(e?.value);
          const ms = parseUsAsUtc(dt);
          if (!dt || v === undefined || ms === undefined || seen.has(`ds:${dt}`)) {
            stats.skipped++;
            continue;
          }
          seen.add(`ds:${dt}`);
          const day = dayOfAbs(ms, offMin);
          distAcc[day] = (distAcc[day] || 0) + v / 100000; // centimetres → km
          stats.parsed++;
        }
      } else if (/^resting_heart_rate-/.test(b)) {
        for (const e of arr as Record<string, unknown>[]) {
          stats.records++;
          const v = (e?.value ?? {}) as Record<string, unknown>;
          const day = anyDay(String(v.date ?? e?.dateTime ?? ''));
          const rhr = num(v.value);
          if (!day || rhr === undefined || rhr <= 0 || rhr > 220 || seen.has(`rhr:${day}`)) {
            stats.skipped++;
            continue;
          }
          seen.add(`rhr:${day}`);
          addAvg('rhr', day, rhr);
          stats.parsed++;
        }
      } else if (/^sleep-/.test(b)) {
        for (const e of arr as Record<string, unknown>[]) {
          stats.records++;
          const logId = String(e?.logId ?? '');
          const day = anyDay(String(e?.dateOfSleep ?? ''));
          const asleep = num(e?.minutesAsleep);
          if (!day || asleep === undefined || asleep <= 0 || (logId && seen.has(`sl:${logId}`))) {
            stats.skipped++;
            continue;
          }
          if (logId) seen.add(`sl:${logId}`);
          const levels = (e?.levels ?? {}) as { summary?: Record<string, { minutes?: number }> };
          const sum = levels.summary;
          const start = String(e?.startTime ?? '');
          const end = String(e?.endTime ?? '');
          const inBed = num(e?.timeInBed) ?? (start && end ? (relMinFromNaive(end, day) ?? 0) - (relMinFromNaive(start, day) ?? 0) : undefined);
          const s: SleepAcc = {
            asleep,
            inBed,
            awake: num(e?.minutesAwake) ?? sum?.wake?.minutes,
            deep: sum?.deep?.minutes,
            core: sum?.light?.minutes,
            rem: sum?.rem?.minutes,
            startMin: relMinFromNaive(start, day),
            endMin: relMinFromNaive(end, day),
          };
          // main sleep wins; when no mainSleep flag exists the longest sleep wins
          const isMain = e?.mainSleep === true || e?.mainSleep === 'true';
          if (isMain) {
            sleepByDay.set(day, s);
            seen.add(`sl-main:${day}`);
          } else if (!seen.has(`sl-main:${day}`)) {
            offerSleep(day, s);
          }
          stats.parsed++;
        }
      } else if (/^exercise-/.test(b)) {
        for (const e of arr as Record<string, unknown>[]) {
          stats.records++;
          const logId = String(e?.logId ?? '');
          const start = String(e?.startTime ?? '');
          const day = usLocalDay(start);
          const durMs = num(e?.duration);
          const min = durMs !== undefined ? durMs / 60000 : undefined;
          if (!day || min === undefined || min <= 0 || min > 24 * 60 || (logId && seen.has(`ex:${logId}`))) {
            stats.skipped++;
            continue;
          }
          if (logId) seen.add(`ex:${logId}`);
          const kcal = num(e?.calories);
          const dist = num(e?.distance);
          const unit = String(e?.distanceUnit ?? 'Kilometer').toLowerCase();
          const km = dist !== undefined ? round(dist * (DIST_UNIT_KM[unit] ?? 1), 2) : undefined;
          const d = dayAcc(day);
          if (!d.workouts) d.workouts = [];
          if (d.workouts.length < 30) d.workouts.push({ type: String(e?.activityName ?? 'Workout').trim() || 'Workout', min: round(min, 1), kcal: kcal !== undefined ? Math.round(kcal) : undefined, km });
          workoutMinAcc[day] = (workoutMinAcc[day] || 0) + min;
          stats.workouts++;
          stats.parsed++;
        }
      } else if (/^weight-/.test(b)) {
        for (const e of arr as Record<string, unknown>[]) {
          stats.records++;
          const day = anyDay(String(e?.date ?? ''));
          const w = num(e?.weight);
          if (!day || w === undefined || w <= 0) {
            stats.skipped++;
            continue;
          }
          const kg = round(weightToKg(w, num(e?.bmi)), 1);
          const fat = num(e?.fat);
          const time = String(e?.time ?? '00:00:00');
          const ts = parseUsAsUtc(`${e?.date} ${time}`) ?? 0;
          const prev = weightByDay.get(day);
          if (!prev || ts >= prev.ts) weightByDay.set(day, { kg, fat: fat !== undefined && fat > 1 && fat < 70 ? round(fat, 1) : undefined, ts });
          stats.parsed++;
        }
      }
      continue;
    }

    // ---------------- CSV files ----------------
    const table = toTable(parseCsv(text));
    if (!table) continue;
    const t = table;
    filesUsed.push(f.name);

    if (/^steps_/.test(b)) {
      const cTs = col(t, 'timestamp', 'date_time', 'datetime');
      const cVal = col(t, 'steps', 'step_count', 'value');
      for (const r of t.rows) {
        stats.records++;
        const ts = cell(r, cTs);
        const v = numCell(r, cVal);
        const day = csvDay(ts, offMin);
        if (!day || v === undefined || seen.has(`st:${ts}`)) {
          stats.skipped++;
          continue;
        }
        seen.add(`st:${ts}`);
        stepsAcc[day] = (stepsAcc[day] || 0) + v;
        stats.parsed++;
      }
    } else if (/^distance_/.test(b)) {
      const cTs = col(t, 'timestamp', 'date_time', 'datetime');
      const cVal = col(t, 'distance', 'value');
      for (const r of t.rows) {
        stats.records++;
        const ts = cell(r, cTs);
        const v = numCell(r, cVal);
        const day = csvDay(ts, offMin);
        if (!day || v === undefined || seen.has(`ds:${ts}`)) {
          stats.skipped++;
          continue;
        }
        seen.add(`ds:${ts}`);
        distAcc[day] = (distAcc[day] || 0) + v / 1000; // metres → km (new CSV layout)
        stats.parsed++;
      }
    } else if (/^active_minutes_/.test(b)) {
      const cTs = col(t, 'timestamp', 'date_time', 'datetime');
      const cMod = col(t, 'moderate', 'fairly_active', 'fairly');
      const cVery = col(t, 'very', 'very_active');
      for (const r of t.rows) {
        stats.records++;
        const day = csvDay(cell(r, cTs), offMin);
        if (!day) {
          stats.skipped++;
          continue;
        }
        const m = (numCell(r, cMod) ?? 0) + (numCell(r, cVery) ?? 0);
        activeMinAcc[day] = (activeMinAcc[day] || 0) + Math.max(0, m);
        stats.parsed++;
      }
    } else if (/^daily_resting_heart_rate\.csv$/.test(b)) {
      const cTs = col(t, 'timestamp', 'date');
      const cVal = col(t, 'beats_per_minute', 'resting_heart_rate', 'value');
      for (const r of t.rows) {
        stats.records++;
        const day = csvDay(cell(r, cTs), offMin);
        const v = numCell(r, cVal);
        if (!day || v === undefined || v <= 0 || v > 220) {
          stats.skipped++;
          continue;
        }
        addAvg('rhr', day, v);
        stats.parsed++;
      }
    } else if (/^daily_heart_rate_variability\.csv$/.test(b) || /^daily heart rate variability summary/.test(b)) {
      const cTs = col(t, 'timestamp', 'date');
      const cVal = col(t, 'average_heart_rate_variability', 'rmssd', 'hrv');
      for (const r of t.rows) {
        stats.records++;
        const day = csvDay(cell(r, cTs), offMin);
        const v = numCell(r, cVal);
        if (!day || v === undefined || v <= 0 || v > 500) {
          stats.skipped++;
          continue;
        }
        addAvg('hrv', day, v);
        stats.parsed++;
      }
    } else if (/^daily_respiratory_rate\.csv$/.test(b) || /^daily respiratory rate summary/.test(b)) {
      const cTs = col(t, 'timestamp', 'date');
      let cVal = col(t, 'breaths_per_minute', 'daily_respiratory_rate', 'respiratory_rate', 'breathing_rate');
      if (cVal < 0) cVal = t.norm.length - 1; // two-column legacy CSV: timestamp, value
      for (const r of t.rows) {
        stats.records++;
        const day = csvDay(cell(r, cTs), offMin);
        const v = numCell(r, cVal);
        if (!day || v === undefined || v < 4 || v > 60) {
          stats.skipped++;
          continue;
        }
        addAvg('resp', day, v);
        stats.parsed++;
      }
    } else if (/^daily[ _]spo2/.test(b) || /^daily_oxygen_saturation/.test(b)) {
      const cTs = col(t, 'timestamp', 'date');
      const cVal = col(t, 'average_value', 'average_percentage', 'average', 'spo2', 'blood_oxygen');
      for (const r of t.rows) {
        stats.records++;
        const day = csvDay(cell(r, cTs), offMin);
        const v = numCell(r, cVal);
        if (!day || v === undefined || v < 70 || v > 100) {
          stats.skipped++;
          continue;
        }
        addAvg('spo2', day, v);
        stats.parsed++;
      }
    } else if (/^usersleeps_/.test(b)) {
      const cId = col(t, 'sleep_id', 'id');
      const cStart = col(t, 'sleep_start', 'start_time', 'start');
      const cEnd = col(t, 'sleep_end', 'end_time', 'end');
      const cAsleep = col(t, 'minutes_asleep', 'asleep_minutes', 'minutesasleep');
      const cAwake = col(t, 'minutes_awake', 'awake_minutes', 'minutesawake');
      const cInPeriod = col(t, 'minutes_in_sleep_period', 'minutes_in_period', 'time_in_bed');
      for (const r of t.rows) {
        stats.records++;
        const id = cell(r, cId) || `${cell(r, cStart)}|${cell(r, cEnd)}`;
        const start = parseOffsetDateTime(cell(r, cStart));
        const end = parseOffsetDateTime(cell(r, cEnd));
        const asleep = numCell(r, cAsleep);
        if (!start || !end || asleep === undefined || asleep <= 0 || sessions.has(id)) {
          stats.skipped++;
          continue;
        }
        const off = end.offMin;
        const wakeDay = dayOfAbs(end.ms, off);
        sessions.set(id, {
          wakeDay,
          offMin: off,
          asleep,
          awake: numCell(r, cAwake),
          inBed: numCell(r, cInPeriod),
          startMs: start.ms,
          endMs: end.ms,
        });
        stats.parsed++;
      }
    } else if (/^usersleepstages_/.test(b)) {
      const cId = col(t, 'sleep_id', 'id');
      const cType = col(t, 'sleep_stage_type', 'stage_type', 'stage');
      const cStart = col(t, 'sleep_stage_start', 'start_time', 'start');
      const cEnd = col(t, 'sleep_stage_end', 'end_time', 'end');
      for (const r of t.rows) {
        stats.records++;
        const id = cell(r, cId);
        const type = cell(r, cType).toUpperCase();
        const s = parseOffsetDateTime(cell(r, cStart));
        const e = parseOffsetDateTime(cell(r, cEnd));
        if (!id || !s || !e) {
          stats.skipped++;
          continue;
        }
        const min = (e.ms - s.ms) / 60000;
        if (min <= 0) {
          stats.skipped++;
          continue;
        }
        const g = stages.get(id) || { deep: 0, core: 0, rem: 0, awake: 0 };
        if (type.includes('DEEP')) g.deep += min;
        else if (type.includes('REM')) g.rem += min;
        else if (type.includes('LIGHT') || type.includes('CORE')) g.core += min;
        else if (type.includes('WAKE') || type.includes('AWAKE')) g.awake += min;
        stages.set(id, g);
        stats.parsed++;
      }
    } else if (/^body_fat_/.test(b)) {
      const cTs = col(t, 'timestamp', 'date');
      const cVal = col(t, 'body_fat_percentage', 'body_fat', 'fat');
      for (const r of t.rows) {
        stats.records++;
        const day = csvDay(cell(r, cTs), offMin);
        const v = numCell(r, cVal);
        if (!day || v === undefined || v <= 1 || v >= 70) {
          stats.skipped++;
          continue;
        }
        dayAcc(day).bodyFatPct = round(v, 1);
        stats.parsed++;
      }
    } else if (/^weight\.csv$/.test(b)) {
      const cTs = col(t, 'timestamp', 'date', 'date_time');
      const cGrams = col(t, 'weight_grams', 'weight_gram', 'grams');
      const cKg = col(t, 'weight_kg', 'weight_kilograms');
      const cFat = col(t, 'body_fat_percentage', 'body_fat');
      for (const r of t.rows) {
        stats.records++;
        const day = csvDay(cell(r, cTs), offMin);
        let kg = numCell(r, cKg);
        const g = numCell(r, cGrams);
        if (kg === undefined && g !== undefined) kg = g / 1000;
        if (!day || kg === undefined || kg <= 20 || kg > 400) {
          stats.skipped++;
          continue;
        }
        const fat = numCell(r, cFat);
        weightByDay.set(day, { kg: round(kg, 1), fat: fat !== undefined && fat > 1 && fat < 70 ? round(fat, 1) : undefined, ts: Date.now() });
        stats.parsed++;
      }
    }
  }

  // ----- assemble days -----
  for (const [day, v] of Object.entries(stepsAcc)) {
    if (v > 0) dayAcc(day).steps = Math.round(v);
  }
  for (const [day, v] of Object.entries(distAcc)) {
    if (v > 0) dayAcc(day).distanceKm = round(v, 2);
  }
  const avgKeys = { rhr: 'restingHr', hrv: 'hrvAvg', resp: 'respRate', spo2: 'spo2Avg' } as const;
  for (const k of Object.keys(avgAcc) as (keyof typeof avgAcc)[]) {
    for (const [day, a] of Object.entries(avgAcc[k])) {
      if (a.n > 0) (dayAcc(day) as Record<string, number>)[avgKeys[k]] = round(a.s / a.n, 1);
    }
  }
  for (const [id, s] of sessions) {
    const st = stages.get(id);
    const acc: SleepAcc = {
      asleep: s.asleep,
      inBed: s.inBed,
      awake: s.awake ?? st?.awake,
      deep: st?.deep,
      core: st?.core,
      rem: st?.rem,
      startMin: relMinFromAbs(s.startMs, s.wakeDay, s.offMin),
      endMin: relMinFromAbs(s.endMs, s.wakeDay, s.offMin),
    };
    offerSleep(s.wakeDay, acc);
  }
  for (const [day, s] of sleepByDay) {
    const d = dayAcc(day);
    d.sleepAsleepMin = round(s.asleep);
    if (s.inBed !== undefined && s.inBed > 0) d.sleepInBedMin = round(s.inBed);
    if (s.awake !== undefined && s.awake >= 0) d.sleepAwakeMin = round(s.awake);
    if (s.deep !== undefined) d.sleepDeepMin = round(s.deep);
    if (s.core !== undefined) d.sleepCoreMin = round(s.core);
    if (s.rem !== undefined) d.sleepRemMin = round(s.rem);
    if (s.startMin !== undefined) d.sleepStartMin = round(s.startMin);
    if (s.endMin !== undefined) d.sleepEndMin = round(s.endMin);
  }
  for (const [day, w] of weightByDay) {
    const d = dayAcc(day);
    d.weightKg = w.kg;
    if (w.fat !== undefined) d.bodyFatPct = w.fat;
  }
  for (const day of new Set([...Object.keys(activeMinAcc), ...Object.keys(workoutMinAcc)])) {
    const d = dayAcc(day);
    if (activeMinAcc[day] !== undefined) d.exerciseMin = round(activeMinAcc[day]);
    else if (workoutMinAcc[day] !== undefined) d.exerciseMin = round(workoutMinAcc[day]);
  }

  if (!filesUsed.length) {
    warnings.push('No Fitbit data files were recognised. Expected Global Export Data JSON files (steps-*, sleep-*, …), _GoogleData CSVs or Daily SpO2 / HRV / Respiratory Rate CSVs.');
  }

  const keys = Object.keys(days).sort();
  stats.days = keys.length;
  stats.firstDay = keys[0];
  stats.lastDay = keys[keys.length - 1];
  return { days, stats, warnings, filesUsed };
}
