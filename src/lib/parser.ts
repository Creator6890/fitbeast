// Streaming Apple Health export.xml aggregator.
// Feed decoded text chunks (any size); finish() returns per-day rollups.
// Handles multi-hundred-MB exports with bounded memory: only daily aggregates are kept.
import type { DayMetrics } from './types';

export interface RawParseResult {
  days: Record<string, DayMetrics>;
  profile: { sex?: 'male' | 'female' | 'other'; birthDate?: string; heightCm?: number };
  stats: { records: number; parsed: number; skipped: number; workouts: number; days: number; firstDay?: string; lastDay?: string };
  warnings: string[];
  eventDates: Record<string, string[]>;
}

const ADDITIVE = {
  steps: 'steps',
  activeKcal: 'activeKcal',
  basalKcal: 'basalKcal',
  distanceKm: 'distanceKm',
  flights: 'flights',
  exerciseMin: 'exerciseMin',
  standMin: 'standMin',
  stoodHours: 'stoodHours',
  daylightMin: 'daylightMin',
  falls: 'falls',
} as const;
type AdditiveKey = keyof typeof ADDITIVE;

interface SleepAcc {
  asleep: number;
  deep: number;
  core: number;
  rem: number;
  awake: number;
  inBed: number;
  nap: number;
  firstStart?: number; // relative to wake-day midnight (minutes)
  lastEnd?: number;
}

interface DayAcc {
  stats: Record<string, number>;
  add?: Partial<Record<AdditiveKey, Record<string, Float64Array>>>; // metric -> source -> 24 hourly buckets
  sleep?: SleepAcc;
  workouts?: { type: string; min: number; kcal?: number; km?: number }[];
}

const round = (v: number, d = 0) => {
  const f = Math.pow(10, d);
  return Math.round(v * f) / f;
};

/** Parse Apple Health date "YYYY-MM-DD HH:MM:SS +0530" into local date parts and an instant. */
export function parseAppleDate(s: string | undefined): { day: string; hour: number; ms: number } | null {
  if (!s || s.length < 19) return null;
  const y = +s.slice(0, 4);
  const mo = +s.slice(5, 7);
  const d = +s.slice(8, 10);
  const h = +s.slice(11, 13);
  const mi = +s.slice(14, 16);
  const sec = +s.slice(17, 19);
  if (!isFinite(y) || !isFinite(mo) || !isFinite(d) || !isFinite(h)) return null;
  let offMin = 0;
  const tz = s.slice(19).trim(); // "+0530" or "+05:30"
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(tz);
  if (m) offMin = (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]);
  const ms = Date.UTC(y, mo - 1, d, h, mi, sec) - offMin * 60000;
  return { day: `${s.slice(0, 4)}-${s.slice(5, 7)}-${s.slice(8, 10)}`, hour: h, ms };
}

/** Midnight instant (local time) of a YYYY-MM-DD day, for a sample whose tz offset is +offsetFromTz minutes. */
function localMidnightMs(day: string, offsetFromTz: number): number {
  return Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) - offsetFromTz * 60000;
}

function tzOffsetMinutes(s: string): number {
  const tz = s.slice(19).trim();
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(tz);
  return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0;
}

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z_:][\w:.-]*)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out[m[1]] = m[2];
  return out;
}

function num(v: string | undefined): number {
  if (v == null || v === '') return NaN;
  return Number(v);
}

const n0 = (v: number) => String(Math.round(v));
const sleepLabel = (v: string): 'inBed' | 'asleep' | 'awake' | 'core' | 'deep' | 'rem' | null => {
  const s = v.trim();
  if (s.includes('InBed') || s === '0') return 'inBed';
  if (s.includes('AsleepDeep') || s === '4') return 'deep';
  if (s.includes('AsleepCore') || s === '3') return 'core';
  if (s.includes('AsleepREM') || s === '5') return 'rem';
  if (s.includes('Awake') || s === '2') return 'awake';
  if (s.includes('Asleep') || s === '1') return 'asleep';
  return null;
};

export class HealthAggregator {
  private buf = '';
  private days = new Map<string, DayAcc>();
  private profile: RawParseResult['profile'] = {};
  private stats = { records: 0, parsed: 0, skipped: 0, workouts: 0 };
  private warnings: string[] = [];
  private eventDates: Record<string, string[]> = {};
  private seenTypes = new Set<string>();

  feed(chunk: string): void {
    if (!chunk) return;
    this.buf += chunk;
    const cut = this.buf.lastIndexOf('>');
    if (cut < 0) {
      if (this.buf.length > 2_000_000) this.buf = ''; // malformed runaway
      return;
    }
    const text = this.buf.slice(0, cut + 1);
    this.buf = this.buf.slice(cut + 1);
    this.processText(text);
  }

  private dayAcc(day: string): DayAcc {
    let d = this.days.get(day);
    if (!d) {
      d = { stats: {} };
      this.days.set(day, d);
    }
    return d;
  }

  private addStat(d: DayAcc, key: string, v: number, minmax = false) {
    const s = d.stats;
    s[key + '.s'] = (s[key + '.s'] || 0) + v;
    s[key + '.n'] = (s[key + '.n'] || 0) + 1;
    if (minmax) {
      if (s[key + '.min'] === undefined || v < s[key + '.min']) s[key + '.min'] = v;
      if (s[key + '.max'] === undefined || v > s[key + '.max']) s[key + '.max'] = v;
    }
  }

  private addCount(d: DayAcc, key: string, v = 1) {
    d.stats[key + '.s'] = (d.stats[key + '.s'] || 0) + v;
  }

  private addBucket(day: string, source: string, metric: AdditiveKey, hour: number, v: number) {
    const d = this.dayAcc(day);
    if (!d.add) d.add = {};
    let bySrc = d.add[metric];
    if (!bySrc) bySrc = d.add[metric] = {};
    let arr = bySrc[source];
    if (!arr) arr = bySrc[source] = new Float64Array(24);
    arr[Math.max(0, Math.min(23, hour))] += v;
  }

  private processText(text: string) {
    const re = /<(Record|Workout|Me)\b([^>]*)>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      try {
        if (m[1] === 'Record') this.onRecord(parseAttrs(m[2]));
        else if (m[1] === 'Workout') this.onWorkout(parseAttrs(m[2]));
        else this.onMe(parseAttrs(m[2]));
      } catch {
        this.stats.skipped++;
      }
    }
  }

  private onMe(a: Record<string, string>) {
    const dob = a['HKCharacteristicTypeIdentifierDateOfBirth'];
    if (dob && /^\d{4}-\d{2}-\d{2}$/.test(dob)) this.profile.birthDate = dob;
    const sex = a['HKCharacteristicTypeIdentifierBiologicalSex'];
    if (sex) {
      if (/Female/i.test(sex)) this.profile.sex = 'female';
      else if (/Male/i.test(sex)) this.profile.sex = 'male';
      else if (/Other|NotSet/i.test(sex)) this.profile.sex = sex.includes('NotSet') ? undefined : 'other';
    }
  }

  private onRecord(a: Record<string, string>) {
    this.stats.records++;
    const type = a.type || '';
    if (!type) {
      this.stats.skipped++;
      return;
    }
    const p = parseAppleDate(a.startDate);
    if (!p) {
      this.stats.skipped++;
      return;
    }
    const day = p.day;
    const source = a.sourceName || 'unknown';
    const unit = (a.unit || '').trim();
    const raw = num(a.value);

    // ---- Category records ----
    if (type.startsWith('HKCategoryTypeIdentifier')) {
      const t = type.slice('HKCategoryTypeIdentifier'.length);
      if (t === 'SleepAnalysis') {
        this.onSleep(a, p, source);
      } else if (t === 'AppleStandHour') {
        const v = a.value || '';
        const stood = /Stood|0/.test(v) && !/Idle/.test(v);
        if (stood) this.addBucket(day, source, 'stoodHours', p.hour, 1);
      } else if (t === 'HighHeartRateEvent') this.addEvent('highHrEvents', day, a.startDate);
      else if (t === 'LowHeartRateEvent') this.addEvent('lowHrEvents', day, a.startDate);
      else if (t === 'IrregularHeartRhythmEvent') this.addEvent('irregularRhythmEvents', day, a.startDate);
      else if (t === 'AtrialFibrillationEvent') this.addEvent('afibEvents', day, a.startDate);
      else if (t === 'EnvironmentalAudioExposureEvent') this.addEvent('headphoneEvents', day, a.startDate);
      else this.stats.skipped++;
      this.stats.parsed++;
      return;
    }

    if (!type.startsWith('HKQuantityTypeIdentifier') || !isFinite(raw)) {
      this.stats.skipped++;
      return;
    }
    const t = type.slice('HKQuantityTypeIdentifier'.length);
    const d = this.dayAcc(day);
    const ok = true;

    switch (t) {
      case 'HeartRate': {
        // unit count/min
        const v = unit.startsWith('count/s') ? raw * 60 : raw;
        if (v >= 25 && v <= 250) this.addStat(d, 'hr', v, true);
        break;
      }
      case 'RestingHeartRate':
        if (raw >= 25 && raw <= 160) this.addStat(d, 'rhr', raw, true);
        break;
      case 'HeartRateVariabilitySDNN':
        if (raw > 1 && raw < 400) this.addStat(d, 'hrv', raw, true);
        break;
      case 'WalkingHeartRateAverage':
        if (raw >= 40 && raw <= 220) this.addStat(d, 'walkHr', raw);
        break;
      case 'HeartRateRecoveryOneMinute':
        if (raw > 0 && raw <= 100) this.addStat(d, 'hrr', raw);
        break;
      case 'StepCount':
        if (raw >= 0) this.addBucket(day, source, 'steps', p.hour, raw);
        break;
      case 'DistanceWalkingRunning':
        this.addBucket(day, source, 'distanceKm', p.hour, unit === 'mi' ? raw * 1.609344 : unit === 'm' ? raw / 1000 : raw);
        break;
      case 'FlightsClimbed':
        this.addBucket(day, source, 'flights', p.hour, raw);
        break;
      case 'ActiveEnergyBurned':
        this.addBucket(day, source, 'activeKcal', p.hour, unit === 'kJ' ? raw / 4.184 : raw);
        break;
      case 'BasalEnergyBurned':
        this.addBucket(day, source, 'basalKcal', p.hour, unit === 'kJ' ? raw / 4.184 : raw);
        break;
      case 'AppleExerciseTime':
        this.addBucket(day, source, 'exerciseMin', p.hour, unit === 's' || unit === 'sec' ? raw / 60 : raw);
        break;
      case 'AppleStandTime':
        this.addBucket(day, source, 'standMin', p.hour, unit === 's' || unit === 'sec' ? raw / 60 : raw);
        break;
      case 'TimeInDaylight':
        this.addBucket(day, source, 'daylightMin', p.hour, unit === 's' || unit === 'sec' ? raw / 60 : raw);
        break;
      case 'NumberOfTimesFallen':
        this.addBucket(day, source, 'falls', p.hour, raw);
        break;
      case 'VO2Max':
        if (raw > 5 && raw < 95) this.addStat(d, 'vo2', raw);
        break;
      case 'OxygenSaturation': {
        const v = raw <= 1 ? raw * 100 : raw;
        if (v >= 50 && v <= 100) {
          this.addStat(d, 'spo2', v, true);
          if (v < 90) this.addCount(d, 'spo2Low');
        }
        break;
      }
      case 'RespiratoryRate':
        if (raw > 4 && raw < 60) this.addStat(d, 'resp', raw);
        break;
      case 'AppleSleepingBreathingDisturbances':
        if (raw >= 0 && raw < 150) this.addStat(d, 'breathDist', raw, true);
        break;
      case 'AppleSleepingWristTemperature':
        this.addStat(d, 'wristTemp', unit === 'degF' ? ((raw - 32) * 5) / 9 : raw, true);
        break;
      case 'BodyMass':
        this.addStat(d, 'weight', unit === 'lb' ? raw * 0.45359237 : unit === 'g' ? raw / 1000 : raw);
        break;
      case 'BodyFatPercentage': {
        const v = raw <= 1 ? raw * 100 : raw;
        if (v > 1 && v < 80) this.addStat(d, 'bodyFat', v);
        break;
      }
      case 'LeanBodyMass':
        this.addStat(d, 'leanMass', unit === 'lb' ? raw * 0.45359237 : raw);
        break;
      case 'Height': {
        const cm = unit === 'm' ? raw * 100 : unit === 'in' ? raw * 2.54 : unit === 'ft' ? raw * 30.48 : raw;
        this.profile.heightCm = cm > 60 && cm < 260 ? round(cm, 1) : this.profile.heightCm;
        break;
      }
      case 'WaistCircumference': {
        const cm = unit === 'in' ? raw * 2.54 : unit === 'm' ? raw * 100 : raw;
        if (cm > 30 && cm < 250) this.addStat(d, 'waist', cm);
        break;
      }
      case 'BloodPressureSystolic':
        if (raw >= 60 && raw <= 260) this.addStat(d, 'sys', raw, true);
        break;
      case 'BloodPressureDiastolic':
        if (raw >= 30 && raw <= 160) this.addStat(d, 'dia', raw, true);
        break;
      case 'BloodGlucose': {
        const mgdl = unit === 'mmol/L' || unit === 'mmol<180.9' ? raw * 18.0182 : raw;
        if (mgdl > 20 && mgdl < 700) {
          this.addStat(d, 'glu', mgdl, true);
          if (mgdl >= 180) this.addCount(d, 'gluHigh');
          if (mgdl >= 250) this.addCount(d, 'gluVHigh');
          if (mgdl < 70) this.addCount(d, 'gluLow');
          if (mgdl < 54) this.addCount(d, 'gluVLow');
        }
        break;
      }
      case 'AppleWalkingSteadiness': {
        const v = raw <= 1 ? raw * 100 : raw;
        if (v > 0 && v <= 100) this.addStat(d, 'stead', v, true);
        break;
      }
      case 'WalkingSpeed':
        this.addStat(d, 'walkSpeed', unit === 'mi/hr' ? raw * 1.609344 : unit === 'm/s' ? raw * 3.6 : raw);
        break;
      case 'WalkingStepLength':
        this.addStat(d, 'stepLen', unit === 'm' ? raw * 100 : unit === 'in' ? raw * 2.54 : unit === 'ft' ? raw * 30.48 : raw);
        break;
      case 'WalkingAsymmetryPercentage': {
        const v = raw <= 1 ? raw * 100 : raw;
        this.addStat(d, 'asym', v);
        break;
      }
      case 'WalkingDoubleSupportPercentage': {
        const v = raw <= 1 ? raw * 100 : raw;
        this.addStat(d, 'doubleSupport', v);
        break;
      }
      case 'EnvironmentalAudioExposure': {
        if (raw > 20 && raw < 140) {
          this.addStat(d, 'audioEnv', raw, true);
          if (raw >= 80) this.addCount(d, 'audioLoud');
        }
        break;
      }
      case 'HeadphoneAudioExposure': {
        if (raw > 20 && raw < 140) {
          this.addStat(d, 'headphone', raw, true);
          if (raw >= 80) this.addCount(d, 'headphoneLoud');
        }
        break;
      }
      case 'AtrialFibrillationBurden': {
        const v = raw <= 1 ? raw * 100 : raw;
        if (v >= 0 && v <= 100) this.addStat(d, 'afibBurden', v);
        break;
      }
      default:
        this.stats.skipped++;
        return;
    }
    if (ok) {
      this.stats.parsed++;
      this.seenTypes.add(t);
    }
  }

  private onSleep(a: Record<string, string>, p: { day: string; hour: number; ms: number }, _source: string) {
    const end = parseAppleDate(a.endDate);
    if (!end) {
      this.stats.skipped++;
      return;
    }
    const kind = sleepLabel(a.value || '');
    if (!kind) {
      this.stats.skipped++;
      return;
    }
    const dur = Math.max(0, (end.ms - p.ms) / 60000);
    if (dur <= 0 || dur > 24 * 60) {
      this.stats.skipped++;
      return;
    }
    const wakeDay = end.hour < 12;
    const day = wakeDay ? end.day : p.day;
    const d = this.dayAcc(day);
    if (!d.sleep) {
      d.sleep = { asleep: 0, deep: 0, core: 0, rem: 0, awake: 0, inBed: 0, nap: 0 };
    }
    const s = d.sleep;
    if (!wakeDay) {
      // daytime nap / dozing — tracked separately, not part of main night
      if (kind !== 'awake' && kind !== 'inBed') s.nap += dur;
      this.stats.parsed++;
      return;
    }
    const offMin = tzOffsetMinutes(a.endDate!);
    const startRel = (p.ms - localMidnightMs(day, offMin)) / 60000;
    const endRel = (end.ms - localMidnightMs(day, offMin)) / 60000;
    if (kind !== 'awake') {
      if (s.firstStart === undefined || startRel < s.firstStart) s.firstStart = startRel;
    }
    if (s.lastEnd === undefined || endRel > s.lastEnd) s.lastEnd = endRel;
    if (kind === 'inBed') s.inBed += dur;
    else if (kind === 'awake') s.awake += dur;
    else {
      s.asleep += dur;
      if (kind === 'deep') s.deep += dur;
      else if (kind === 'core') s.core += dur;
      else if (kind === 'rem') s.rem += dur;
    }
    this.stats.parsed++;
  }

  private addEvent(key: string, day: string, dateStr: string | undefined) {
    // Record the day (floor to date) and keep up to 60 recent dates for evidence text.
    this.addCount(this.dayAcc(day), key);
    const list = (this.eventDates[key] = this.eventDates[key] || []);
    if (list.length < 60 && dateStr) list.push(dateStr.slice(0, 10));
    this.stats.parsed++;
  }

  private onWorkout(a: Record<string, string>) {
    const p = parseAppleDate(a.startDate);
    if (!p) {
      this.stats.skipped++;
      return;
    }
    const type = (a.workoutActivityType || '').replace(/^HKWorkoutActivityType/, '') || 'Other';
    let dur = num(a.duration);
    if (!isFinite(dur)) dur = 0;
    const du = a.durationUnit || 'min';
    const min = du === 's' || du === 'sec' ? dur / 60 : du === 'hr' ? dur * 60 : dur;
    if (min <= 0 || min > 24 * 60) {
      this.stats.skipped++;
      return;
    }
    const kcalRaw = num(a.totalEnergyBurned);
    let kcal: number | undefined;
    if (isFinite(kcalRaw) && kcalRaw > 0) kcal = a.totalEnergyBurnedUnit === 'kJ' ? kcalRaw / 4.184 : kcalRaw;
    const distRaw = num(a.totalDistance);
    let km: number | undefined;
    if (isFinite(distRaw) && distRaw > 0) {
      const du2 = a.totalDistanceUnit || 'km';
      km = du2 === 'mi' ? distRaw * 1.609344 : du2 === 'm' ? distRaw / 1000 : du2 === 'yd' ? distRaw / 1093.6133 : distRaw;
    }
    const d = this.dayAcc(p.day);
    if (!d.workouts) d.workouts = [];
    if (d.workouts.length < 30) d.workouts.push({ type, min: round(min, 1), kcal: kcal ? Math.round(kcal) : undefined, km: km ? round(km, 2) : undefined });
    this.stats.workouts++;
    this.stats.parsed++;
  }

  finish(): RawParseResult {
    // flush any remaining buffer as last resort
    if (this.buf.trim().length > 2) {
      this.processText(this.buf);
      this.buf = '';
    }
    const days: Record<string, DayMetrics> = {};
    for (const [day, d] of this.days) {
      const m: DayMetrics = {};
      const s = d.stats;
      const avg = (k: string, dp = 1) => (s[k + '.n'] ? round(s[k + '.s'] / s[k + '.n'], dp) : undefined);

      // additive buckets
      if (d.add) {
        for (const metric of Object.keys(d.add) as AdditiveKey[]) {
          const bySrc = d.add[metric]!;
          const srcs = Object.keys(bySrc);
          let total = 0;
          if (srcs.length === 1) {
            const arr = bySrc[srcs[0]];
            for (let h = 0; h < 24; h++) total += arr[h];
          } else {
            // Multiple devices record overlapping totals (iPhone + Watch). Per hour take the
            // highest single-source value rather than summing, which double counts.
            for (let h = 0; h < 24; h++) {
              let mx = 0;
              for (const src of srcs) mx = Math.max(mx, bySrc[src][h]);
              total += mx;
            }
          }
          if (total > 0) {
            if (metric === 'distanceKm') m.distanceKm = round(total, 2);
            else if (metric === 'steps') m.steps = Math.round(total);
            else if (metric === 'flights') m.flights = Math.round(total);
            else if (metric === 'stoodHours') m.stoodHours = Math.round(total);
            else if (metric === 'falls') m.falls = Math.round(total);
            else (m as unknown as Record<string, number>)[metric] = Math.round(total);
          }
        }
      }

      if (s['hr.n']) {
        m.hrAvg = round(s['hr.s'] / s['hr.n'], 1);
        m.hrMin = Math.round(s['hr.min']);
        m.hrMax = Math.round(s['hr.max']);
        m.hrCount = s['hr.n'];
      }
      if (s['rhr.n']) m.restingHr = avg('rhr');
      if (s['hrv.n']) {
        m.hrvAvg = avg('hrv');
        m.hrvCount = s['hrv.n'];
      }
      if (s['walkHr.n']) m.walkingHr = avg('walkHr');
      if (s['hrr.n']) m.hrRecovery = avg('hrr');
      if (s['vo2.n']) m.vo2max = avg('vo2', 1);
      if (s['spo2.n']) {
        m.spo2Avg = avg('spo2', 1);
        m.spo2Min = round(s['spo2.min'], 1);
        m.spo2Count = s['spo2.n'];
        m.spo2LowCount = s['spo2Low.s'] || 0;
      }
      if (s['resp.n']) m.respRate = avg('resp');
      if (s['breathDist.n']) m.breathingDisturbances = avg('breathDist', 1);
      if (s['wristTemp.n']) m.wristTempC = avg('wristTemp', 2);
      if (s['weight.n']) m.weightKg = avg('weight', 2);
      if (s['bodyFat.n']) m.bodyFatPct = avg('bodyFat', 1);
      if (s['leanMass.n']) m.leanMassKg = avg('leanMass', 1);
      if (this.profile.heightCm) m.heightCm = this.profile.heightCm;
      if (s['waist.n']) m.waistCm = avg('waist', 1);
      if (s['glu.n']) {
        m.glucoseAvg = avg('glu', 0);
        m.glucoseMin = round(s['glu.min']);
        m.glucoseMax = round(s['glu.max']);
        m.glucoseCount = s['glu.n'];
        m.glucoseHighCount = s['gluHigh.s'] || 0;
        m.glucoseVeryHighCount = s['gluVHigh.s'] || 0;
        m.glucoseLowCount = s['gluLow.s'] || 0;
      }
      if (s['sys.n']) {
        m.systolic = avg('sys');
        m.diastolic = avg('dia');
        m.bpCount = s['sys.n'];
      }
      if (s['stead.n']) m.walkingSteadiness = avg('stead');
      if (s['walkSpeed.n']) m.walkingSpeed = avg('walkSpeed', 2);
      if (s['stepLen.n']) m.stepLengthCm = avg('stepLen', 1);
      if (s['asym.n']) m.asymmetryPct = avg('asym', 1);
      if (s['doubleSupport.n']) m.doubleSupportPct = avg('doubleSupport', 1);
      if (s['audioEnv.n']) {
        m.audioEnvDb = avg('audioEnv', 1);
        m.audioEnvMaxDb = round(s['audioEnv.max'], 1);
        m.audioCount = s['audioEnv.n'];
        m.audioLoudCount = s['audioLoud.s'] || 0;
      }
      if (s['headphone.n']) {
        m.headphoneDb = avg('headphone', 1);
        m.headphoneLoudCount = s['headphoneLoud.s'] || 0;
      }
      if (s['highHrEvents.s']) m.highHrEvents = s['highHrEvents.s'];
      if (s['lowHrEvents.s']) m.lowHrEvents = s['lowHrEvents.s'];
      if (s['irregularRhythmEvents.s']) m.irregularRhythmEvents = s['irregularRhythmEvents.s'];
      if (s['afibEvents.s']) m.afibEvents = s['afibEvents.s'];
      if (s['headphoneEvents.s']) m.headphoneEvents = s['headphoneEvents.s'];
      if (s['afibBurden.n']) m.afibBurden = avg('afibBurden', 2);

      if (d.sleep) {
        const sl = d.sleep;
        if (sl.asleep > 0) m.sleepAsleepMin = Math.round(sl.asleep);
        if (sl.inBed > 0) m.sleepInBedMin = Math.round(sl.inBed);
        if (sl.deep > 0) m.sleepDeepMin = Math.round(sl.deep);
        if (sl.core > 0) m.sleepCoreMin = Math.round(sl.core);
        if (sl.rem > 0) m.sleepRemMin = Math.round(sl.rem);
        if (sl.awake > 0) m.sleepAwakeMin = Math.round(sl.awake);
        if (sl.nap > 0) m.napMin = Math.round(sl.nap);
        if (sl.firstStart !== undefined) m.sleepStartMin = Math.round(sl.firstStart);
        if (sl.lastEnd !== undefined) m.sleepEndMin = Math.round(sl.lastEnd);
      }
      if (d.workouts && d.workouts.length) m.workouts = d.workouts;

      // Skip days that carry no values at all.
      if (Object.keys(m).some((k) => k !== 'heightCm')) days[day] = m;
    }
    const keys = Object.keys(days).sort();
    return {
      days,
      profile: this.profile,
      stats: {
        records: this.stats.records,
        parsed: this.stats.parsed,
        skipped: this.stats.skipped,
        workouts: this.stats.workouts,
        days: keys.length,
        firstDay: keys[0],
        lastDay: keys[keys.length - 1],
      },
      warnings: this.warnings,
      eventDates: this.eventDates,
    };
  }
}

export interface StreamResult extends RawParseResult {
  bytes: number;
}

function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  // Older Safari: fall back to FileReader.
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as ArrayBuffer);
    fr.onerror = () => reject(fr.error || new Error('Could not read file slice'));
    fr.readAsArrayBuffer(blob);
  });
}

/**
 * Parse an export File/Blob by reading fixed-size byte slices and decoding with a streaming
 * TextDecoder. Deliberately avoids File.stream(), TextDecoderStream and `for await` over a
 * ReadableStream: Safari's ReadableStream is not async-iterable in workers, which broke imports
 * there with "undefined is not a function (near '...e of l...')".
 */
export async function parseHealthFile(
  file: { size: number; slice(start?: number, end?: number): Blob },
  onProgress?: (bytesRead: number, total: number) => void,
  chunkSize = 8 * 1024 * 1024,
): Promise<StreamResult> {
  const total = file.size;
  const agg = new HealthAggregator();
  const decoder = new TextDecoder('utf-8');
  let lastReport = 0;
  for (let pos = 0; pos < total; pos += chunkSize) {
    const end = Math.min(total, pos + chunkSize);
    const buf = await blobToArrayBuffer(file.slice(pos, end));
    agg.feed(decoder.decode(buf, { stream: true }));
    const now = Date.now();
    if (onProgress && (now - lastReport > 100 || end >= total)) {
      lastReport = now;
      onProgress(end, total);
    }
  }
  agg.feed(decoder.decode()); // flush multi-byte remainder
  const res = agg.finish();
  return { ...res, bytes: total };
}

/** Parse from one complete string (tests, small files). */
export function parseHealthXml(text: string): StreamResult {
  const agg = new HealthAggregator();
  // Feed in 1MB slices to exercise chunk-boundary handling.
  for (let i = 0; i < text.length; i += 1_000_000) agg.feed(text.slice(i, i + 1_000_000));
  const res = agg.finish();
  return { ...res, bytes: new Blob([text]).size };
}
