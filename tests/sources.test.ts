import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { parseWhoop } from '../src/lib/whoop';
import { parseFitbit, isFitbitFile } from '../src/lib/fitbit';
import { ingestFiles } from '../src/lib/ingest';
import { applyImport, changedDays, listSources, mergeSources } from '../src/lib/merge';
import type { DayMetrics, VirtualFile } from '../src/lib/types';

const vf = (name: string, text: string): VirtualFile => ({ name, bytes: strToU8(text) });
const td = (m: DayMetrics | undefined) => m!;

// ------------------------------------------------------------------ WHOOP fixtures
const CYCLES_HEADER =
  'Cycle start time,Cycle end time,Cycle timezone,Recovery score %,Resting heart rate (bpm),Heart rate variability (ms),Skin temp (celsius),Blood oxygen %,Day Strain,Energy burned (cal),Max HR (bpm),Average HR (bpm),Sleep onset,Wake onset,Sleep performance %,Respiratory rate (rpm),Asleep duration (min),In bed duration (min),Light sleep duration (min),Deep (SWS) duration (min),REM duration (min),Awake duration (min),Sleep need (min),Sleep debt (min),Sleep efficiency %,Sleep consistency %';
const CYCLES = `${CYCLES_HEADER}
2024-11-20 00:40:13,2024-11-21 03:10:47,UTC-05:00,72.0,55.0,65.0,34.17,96.12,6.7,2127.0,152.0,70.0,2024-11-20 00:40:13,2024-11-20 09:08:45,74.0,17.5,452.0,508.0,220.0,94.0,138.0,56.0,608.0,127.0,89.0,59.0
2024-11-21 00:10:00,2024-11-22 02:00:00,UTC-05:00,81.0,54.0,71.0,34.05,96.4,5.2,2050.0,150.0,66.0,2024-11-21 00:10:00,2024-11-21 07:30:00,80.0,17.0,420.0,470.0,200.0,88.0,132.0,50.0,600.0,90.0,90.0,62.0`;

const SLEEPS_HEADER =
  'Cycle start time,Cycle end time,Cycle timezone,Sleep onset,Wake onset,Sleep performance %,Respiratory rate (rpm),Asleep duration (min),In bed duration (min),Light sleep duration (min),Deep (SWS) duration (min),REM duration (min),Awake duration (min),Sleep need (min),Sleep debt (min),Sleep efficiency %,Sleep consistency %,Nap';
const SLEEPS = `${SLEEPS_HEADER}
2024-11-20 00:30:00,2024-11-20 09:00:00,UTC-05:00,2024-11-20 00:30:00,2024-11-20 09:00:00,80.0,17.4,465.0,510.0,225.0,96.0,144.0,40.0,600.0,100.0,92.0,60.0,False
2024-11-20 14:00:00,2024-11-20 14:35:00,UTC-05:00,2024-11-20 14:00:00,2024-11-20 14:35:00,40.0,16.0,30.0,38.0,20.0,3.0,7.0,2.0,0.0,0.0,90.0,50.0,True
2024-11-21 00:05:00,2024-11-21 07:00:00,UTC-05:00,2024-11-21 00:05:00,2024-11-21 07:00:00,78.0,16.8,410.0,415.0,200.0,80.0,130.0,15.0,560.0,60.0,91.0,66.0,False`;

const WORKOUTS = `Cycle start time,Cycle end time,Cycle timezone,Workout start time,Workout end time,Duration (min),Activity name,Activity Strain,Energy burned (cal),Max HR (bpm),Average HR (bpm),GPS enabled flag
2024-11-20 00:40:13,2024-11-21 03:10:47,UTC-05:00,2024-11-20 17:30:00,2024-11-20 18:05:00,35, running ,12.1,420,158,140,True`;

const JOURNAL = `Cycle start time,Question text,Answered yes,Notes
2024-11-20 00:40:13,Consumed alcohol?,false,`;

describe('WHOOP parser', () => {
  it('parses cycles, sleeps and workouts into wake-day rollups', () => {
    const res = parseWhoop([
      vf('my_whoop_data/physiological_cycles.csv', CYCLES),
      vf('my_whoop_data/sleeps.csv', SLEEPS),
      vf('my_whoop_data/workouts.csv', WORKOUTS),
      vf('my_whoop_data/journal_entries.csv', JOURNAL),
    ]);
    expect(Object.keys(res.days).sort()).toEqual(['2024-11-20', '2024-11-21']);
    const d = td(res.days['2024-11-20']);
    expect(d.recoveryPct).toBe(72);
    expect(d.restingHr).toBe(55);
    expect(d.hrvAvg).toBe(65);
    expect(d.wristTempC).toBe(34.17);
    expect(d.spo2Avg).toBe(96.1);
    expect(d.respRate).toBe(17.5);
    // sleeps.csv wins over the inline cycle sleep; the flagged nap is ignored
    expect(d.sleepAsleepMin).toBe(465);
    expect(d.sleepInBedMin).toBe(510);
    expect(d.sleepCoreMin).toBe(225);
    expect(d.sleepDeepMin).toBe(96);
    expect(d.sleepRemMin).toBe(144);
    expect(d.sleepAwakeMin).toBe(40);
    expect(d.sleepStartMin).toBe(30); // 00:30 on the wake day
    expect(d.sleepEndMin).toBe(540); // 09:00
    expect(d.workouts).toEqual([{ type: 'Running', min: 35, kcal: 420, km: undefined }]);
    expect(d.exerciseMin).toBe(35);

    const d2 = td(res.days['2024-11-21']);
    expect(d2.recoveryPct).toBe(81);
    expect(d2.sleepAsleepMin).toBe(410);
    expect(d2.sleepStartMin).toBe(5);
    expect(d2.sleepEndMin).toBe(420);
    expect(d2.workouts).toBeUndefined();
    expect(res.stats.workouts).toBe(1);
    expect(res.stats.records).toBe(6);
    expect(res.warnings).toEqual([]);
  });

  it('keeps the inline cycle sleep when sleeps.csv is absent and attributes by cycle start', () => {
    const res = parseWhoop([vf('physiological_cycles.csv', CYCLES)]);
    const d = td(res.days['2024-11-20']);
    expect(d.sleepAsleepMin).toBe(452);
    expect(d.sleepDeepMin).toBe(94);
    expect(d.sleepStartMin).toBe(40);
    expect(Math.round(td(d).sleepEndMin!)).toBe(549);
    expect(res.warnings.some((w) => /sleeps\.csv was not/.test(w))).toBe(true);
  });

  it('handles renamed WHOOP CSVs (French export) by sniffing headers', async () => {
    const zip = zipSync({
      'export/cycles_physio.csv': strToU8(CYCLES),
      'export/sommeils.csv': strToU8(SLEEPS),
      'export/seances.csv': strToU8(WORKOUTS),
    });
    const res = await ingestFiles([new File([zip], 'my_whoop_data.zip')]);
    expect(res.source).toBe('whoop');
    expect(res.days['2024-11-20'].recoveryPct).toBe(72);
    expect(res.stats.days).toBe(2);
  });

  it('decodes a WHOOP ZIP export end to end', async () => {
    const zip = zipSync({
      'my_whoop_data/physiological_cycles.csv': strToU8(CYCLES),
      'my_whoop_data/sleeps.csv': strToU8(SLEEPS),
      'my_whoop_data/workouts.csv': strToU8(WORKOUTS),
      'my_whoop_data/journal_entries.csv': strToU8(JOURNAL),
    });
    const res = await ingestFiles([new File([zip], 'my_whoop_data_2024_11.zip')]);
    expect(res.source).toBe('whoop');
    expect(res.label).toBe('WHOOP');
    expect(res.days['2024-11-20'].sleepRemMin).toBe(144);
    expect(res.stats.workouts).toBe(1);
    expect(res.filesUsed.length).toBe(3);
  });
});

// ------------------------------------------------------------------ Fitbit fixtures
const FB_STEPS = JSON.stringify([
  { dateTime: '03/01/24 23:58:00', value: '10' },
  { dateTime: '03/01/24 23:59:00', value: '5' },
  { dateTime: '03/02/24 00:01:00', value: '7' },
  { dateTime: '03/01/24 23:58:00', value: '10' }, // duplicate row in overlapping batch
]);
const FB_DISTANCE = JSON.stringify([{ dateTime: '03/01/24 12:00:00', value: '150000' }]);
const FB_RHR = JSON.stringify([
  { dateTime: '03/01/24 00:00:00', value: { date: '03/01/24', value: 53.04, error: 2 } },
  { dateTime: '03/02/24 00:00:00', value: { date: '03/02/24', value: 0, error: 2 } },
]);
const FB_SLEEP = JSON.stringify([
  {
    logId: 1,
    dateOfSleep: '2024-03-01',
    startTime: '2024-02-29T22:30:00.000',
    endTime: '2024-03-01T06:45:00.000',
    minutesAsleep: 450,
    minutesAwake: 30,
    timeInBed: 495,
    efficiency: 94,
    type: 'stages',
    mainSleep: true,
    levels: { summary: { deep: { minutes: 90 }, light: { minutes: 250 }, rem: { minutes: 110 }, wake: { minutes: 30 } } },
  },
  {
    logId: 2,
    dateOfSleep: '2024-03-01',
    startTime: '2024-03-01T13:00:00.000',
    endTime: '2024-03-01T13:40:00.000',
    minutesAsleep: 35,
    mainSleep: false,
    levels: { summary: { deep: { minutes: 5 }, light: { minutes: 25 }, rem: { minutes: 5 } } },
  },
]);
const FB_EXERCISE = JSON.stringify([
  { logId: 11, activityName: 'Run', duration: 1800000, startTime: '03/01/24 07:00:00', calories: 300, distance: 5, distanceUnit: 'Kilometer' },
]);
const FB_WEIGHT = JSON.stringify([{ date: '03/01/24', time: '07:00:00', weight: 154, bmi: 24.5, fat: 21.2 }]);

describe('Fitbit legacy Global Export Data parser', () => {
  const files: VirtualFile[] = [
    vf('Takeout/Fitbit/Global Export Data/steps-2024-03-01.json', FB_STEPS),
    vf('Takeout/Fitbit/Global Export Data/distance-2024-03-01.json', FB_DISTANCE),
    vf('Takeout/Fitbit/Global Export Data/resting_heart_rate-2024-03-01.json', FB_RHR),
    vf('Takeout/Fitbit/Global Export Data/sleep-2024-03-01.json', FB_SLEEP),
    vf('Takeout/Fitbit/Global Export Data/exercise-0.json', FB_EXERCISE),
    vf('Takeout/Fitbit/Global Export Data/weight-2024-03-01.json', FB_WEIGHT),
    vf('Takeout/Fitbit/Heart Rate Variability/Daily Heart Rate Variability Summary - 2024-03-01.csv', 'timestamp,rmssd,nremhr,entropy\n2024-03-01T00:00:00,42.5,55,2.1'),
    vf('Takeout/Fitbit/Oxygen Saturation (SpO2)/Daily SpO2 - 2024-03-01.csv', 'timestamp,average_value,lower_bound,upper_bound\n2024-03-01T06:45:00,96.2,93.0,98.0'),
    vf('Takeout/Fitbit/Heart Rate Variability/Daily Respiratory Rate Summary - 2024-03-01.csv', 'timestamp,daily_respiratory_rate\n2024-03-01T00:00:00,14.8'),
    vf('Takeout/Fitbit/Global Export Data/heart_rate-2024-03-01.json', '[]'),
  ];

  it('aggregates steps, distance, sleep, HRV, SpO2, respiration, workouts and weight', () => {
    const res = parseFitbit(files, { tzOffsetMin: 0 });
    expect(Object.keys(res.days).sort()).toEqual(['2024-03-01', '2024-03-02']);
    const d = td(res.days['2024-03-01']);
    expect(d.steps).toBe(15);
    expect(d.distanceKm).toBe(1.5);
    expect(d.restingHr).toBe(53);
    expect(d.hrvAvg).toBe(42.5);
    expect(d.spo2Avg).toBe(96.2);
    expect(d.respRate).toBe(14.8);
    expect(d.sleepAsleepMin).toBe(450); // main sleep, nap ignored
    expect(d.sleepInBedMin).toBe(495);
    expect(d.sleepDeepMin).toBe(90);
    expect(d.sleepCoreMin).toBe(250);
    expect(d.sleepRemMin).toBe(110);
    expect(d.sleepAwakeMin).toBe(30);
    expect(d.sleepStartMin).toBe(-90); // 22:30 the evening before
    expect(d.sleepEndMin).toBe(405); // 06:45
    expect(d.workouts).toEqual([{ type: 'Run', min: 30, kcal: 300, km: 5 }]);
    expect(d.exerciseMin).toBe(30);
    expect(d.weightKg).toBe(69.9); // 154 lb with BMI-consistent height → lb → kg
    expect(d.bodyFatPct).toBe(21.2);
    // the padded future RHR of 0 is skipped, so 2024-03-02 only has steps
    expect(td(res.days['2024-03-02']).steps).toBe(7);
    expect(td(res.days['2024-03-02']).restingHr).toBeUndefined();
    expect(res.stats.workouts).toBe(1);
    expect(res.filesUsed.length).toBe(9); // heart_rate JSON is not used
  });

  it('buckets UTC minute records in the given timezone', () => {
    const res = parseFitbit([vf('steps-2024-03-01.json', FB_STEPS)], { tzOffsetMin: 330 });
    // 23:58 UTC on 1 Mar is 05:28 on 2 Mar in IST; 00:01 on 2 Mar is 05:31 on 2 Mar
    expect(res.days['2024-03-01']).toBeUndefined();
    expect(res.days['2024-03-02'].steps).toBe(22);
  });

  it('reads the newer _GoogleData CSV layout', () => {
    const csvFiles: VirtualFile[] = [
      vf('Takeout/Fitbit/Physical Activity_GoogleData/steps_2024-03-05.csv', 'timestamp,steps\n2024-03-05T10:00:00Z,100\n2024-03-05T10:01:00Z,50'),
      vf('Takeout/Fitbit/Physical Activity_GoogleData/distance_2024-03-05.csv', 'timestamp,distance\n2024-03-05T10:00:00Z,1500'),
      vf('Takeout/Fitbit/Physical Activity_GoogleData/active_minutes_2024-03-05.csv', 'timestamp,light,moderate,very\n2024-03-05T10:00:00Z,1,1,0\n2024-03-05T10:01:00Z,0,0,1'),
      vf('Takeout/Fitbit/Physical Activity_GoogleData/daily_resting_heart_rate.csv', 'timestamp,beats per minute\n2024-03-05,57.5'),
      vf('Takeout/Fitbit/Physical Activity_GoogleData/daily_heart_rate_variability.csv', 'timestamp,average heart rate variability milliseconds\n2024-03-05,48.2'),
      vf('Takeout/Fitbit/Physical Activity_GoogleData/daily_respiratory_rate.csv', 'timestamp,breaths per minute\n2024-03-05,15.4'),
      vf('Takeout/Fitbit/Health Fitness Data_GoogleData/UserSleeps_2024-03-05.csv', 'sleep_id,sleep_start,sleep_end,minutes_asleep,minutes_awake,minutes_in_sleep_period\n999,2024-03-04 22:45:00+0000,2024-03-05 06:30:00+0000,440,25,465'),
      vf(
        'Takeout/Fitbit/Health Fitness Data_GoogleData/UserSleepStages_2024-03-05.csv',
        'sleep_id,sleep_stage_type,sleep_stage_start,sleep_stage_end\n' +
          '999,DEEP,2024-03-04 23:30:00+0000,2024-03-05 00:30:00+0000\n' +
          '999,REM,2024-03-05 05:00:00+0000,2024-03-05 06:00:00+0000\n' +
          '999,LIGHT,2024-03-04 22:45:00+0000,2024-03-04 23:30:00+0000\n' +
          '999,LIGHT,2024-03-05 00:30:00+0000,2024-03-05 02:00:00+0000\n' +
          '999,AWAKE,2024-03-05 02:00:00+0000,2024-03-05 02:20:00+0000',
      ),
      vf('Takeout/Fitbit/Physical Activity_GoogleData/weight.csv', 'timestamp,weight grams,body fat percentage\n2024-03-05,69900,22.1'),
    ];
    const res = parseFitbit(csvFiles, { tzOffsetMin: 0 });
    const d = td(res.days['2024-03-05']);
    expect(d.steps).toBe(150);
    expect(d.distanceKm).toBe(1.5);
    expect(d.exerciseMin).toBe(2);
    expect(d.restingHr).toBe(57.5);
    expect(d.hrvAvg).toBe(48.2);
    expect(d.respRate).toBe(15.4);
    expect(d.sleepAsleepMin).toBe(440);
    expect(d.sleepInBedMin).toBe(465);
    expect(d.sleepDeepMin).toBe(60);
    expect(d.sleepRemMin).toBe(60);
    expect(d.sleepCoreMin).toBe(135);
    expect(d.sleepAwakeMin).toBe(25); // UserSleeps minutes_awake wins over stage-summed wake time
    expect(d.sleepStartMin).toBe(-75); // 22:45 the evening before
    expect(d.sleepEndMin).toBe(390); // 06:30
    expect(d.weightKg).toBe(69.9);
    expect(d.bodyFatPct).toBe(22.1);
  });

  it('classifies Fitbit file names and ignores the right ones', () => {
    expect(isFitbitFile('steps-2024-03-01.json')).toBe(true);
    expect(isFitbitFile('Takeout/Fitbit/Global Export Data/sleep-2024-03-01.json')).toBe(true);
    expect(isFitbitFile('Takeout/Fitbit/Physical Activity_GoogleData/daily_resting_heart_rate.csv')).toBe(true);
    expect(isFitbitFile('Daily SpO2 - 2024-07-22.csv')).toBe(true);
    expect(isFitbitFile('heart_rate-2024-03-01.json')).toBe(false);
    expect(isFitbitFile('calories-2024-03-01.json')).toBe(false);
    expect(isFitbitFile('user_profile.json')).toBe(false);
    expect(isFitbitFile('physiological_cycles.csv')).toBe(false);
  });
});

describe('ingestFiles routing and ZIP handling', () => {
  it('reads a Fitbit Takeout ZIP and skips the huge heart-rate files', async () => {
    const big = JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ dateTime: `03/01/24 00:00:${String(i % 60).padStart(2, '0')}`, value: { bpm: 60 + (i % 20) } })));
    // midday UTC timestamps so the local-day bucket is the same in any timezone
    const middaySteps = JSON.stringify([
      { dateTime: '03/01/24 11:58:00', value: '10' },
      { dateTime: '03/01/24 11:59:00', value: '5' },
      { dateTime: '03/02/24 12:01:00', value: '7' },
      { dateTime: '03/01/24 11:58:00', value: '10' },
    ]);
    const zip = zipSync({
      'Takeout/Fitbit/Global Export Data/steps-2024-03-01.json': strToU8(middaySteps),
      'Takeout/Fitbit/Global Export Data/sleep-2024-03-01.json': strToU8(FB_SLEEP),
      'Takeout/Fitbit/Global Export Data/resting_heart_rate-2024-03-01.json': strToU8(FB_RHR),
      'Takeout/Fitbit/Global Export Data/exercise-0.json': strToU8(FB_EXERCISE),
      'Takeout/Fitbit/Global Export Data/heart_rate-2024-03-01.json': strToU8(big),
      'Takeout/Fitbit/Global Export Data/calories-2024-03-01.json': strToU8(big),
    });
    const res = await ingestFiles([new File([zip], 'takeout-20260301T000000Z-001.zip')]);
    expect(res.source).toBe('fitbit');
    expect(res.label).toBe('Fitbit');
    expect(res.days['2024-03-01'].steps).toBe(15); // duplicate row removed
    expect(res.days['2024-03-02'].steps).toBe(7);
    expect(res.filesUsed.some((f) => /(^|\/)heart_rate-/.test(f))).toBe(false);
    expect(res.stats.workouts).toBe(1);
  });

  it('explains Apple export.zip instead of mis-parsing it', async () => {
    const zip = zipSync({ 'apple_health_export/export.xml': strToU8('<HealthData/>') });
    await expect(ingestFiles([new File([zip], 'export.zip')])).rejects.toThrow(/Apple Health export\.zip/);
  });

  it('rejects an unrelated ZIP and unknown files with helpful messages', async () => {
    const zip = zipSync({ 'readme.txt': strToU8('hello') });
    await expect(ingestFiles([new File([zip], 'stuff.zip')])).rejects.toThrow(/doesn't contain WHOOP CSVs or a Fitbit/);
    await expect(ingestFiles([new File(['x'], 'notes.docx')])).rejects.toThrow(/Unsupported file type/);
    await expect(ingestFiles([new File(['{"a":1}'], 'random.json')])).rejects.toThrow(/Unrecognised files/);
  });

  it('refuses to mix sources in one import', async () => {
    const fb = new File([FB_STEPS], 'steps-2024-03-01.json');
    const wh = new File([CYCLES], 'physiological_cycles.csv');
    await expect(ingestFiles([fb, wh])).rejects.toThrow(/mix Fitbit and WHOOP/);
  });

  it('throws when WHOOP CSVs contain no recognised rows', async () => {
    await expect(ingestFiles([new File(['a,b\n1,2'], 'physiological_cycles.csv')])).rejects.toThrow(/No WHOOP records/);
  });
});

// ------------------------------------------------------------------ merging
describe('multi-source merge', () => {
  const apple: DayMetrics = {
    steps: 9000,
    activeKcal: 500,
    exerciseMin: 40,
    restingHr: 58,
    hrvAvg: 50,
    sleepAsleepMin: 420,
    sleepDeepMin: 70,
    sleepCoreMin: 240,
    sleepRemMin: 110,
    sleepStartMin: -30,
    sleepEndMin: 420,
    workouts: [{ type: 'Running', min: 30, kcal: 300, km: 5 }],
  };
  const whoop: DayMetrics = {
    steps: 10000,
    recoveryPct: 72,
    restingHr: 55,
    hrvAvg: 65,
    wristTempC: 34.2,
    spo2Avg: 96.1,
    respRate: 17.5,
    sleepAsleepMin: 465,
    sleepDeepMin: 96,
    sleepCoreMin: 225,
    sleepRemMin: 144,
    sleepStartMin: 30,
    sleepEndMin: 540,
    workouts: [{ type: 'Running', min: 35, kcal: 420 }],
    exerciseMin: 35,
  };
  const fitbit: DayMetrics = {
    steps: 8000,
    spo2Avg: 95.5,
    respRate: 15.2,
    weightKg: 76.2,
    sleepAsleepMin: 400,
    sleepDeepMin: 60,
    exerciseMin: 25,
    workouts: [{ type: 'Walk', min: 25, kcal: 100 }],
  };

  it('prefers Apple > WHOOP > Fitbit per field and never double counts', () => {
    const days = mergeSources({ apple: { days: { '2026-01-01': apple } }, whoop: { days: { '2026-01-01': whoop } }, fitbit: { days: { '2026-01-01': fitbit } } });
    const m = days['2026-01-01'];
    expect(m.steps).toBe(9000); // Apple, not 9000+10000+8000
    expect(m.restingHr).toBe(58); // Apple beats WHOOP
    expect(m.recoveryPct).toBe(72); // only WHOOP has it
    expect(m.wristTempC).toBe(34.2); // only WHOOP
    expect(m.spo2Avg).toBe(96.1); // WHOOP beats Fitbit
    expect(m.weightKg).toBe(76.2); // only Fitbit
    // sleep bundle comes whole from Apple (no WHOOP stages mixed in)
    expect(m.sleepAsleepMin).toBe(420);
    expect(m.sleepDeepMin).toBe(70);
    expect(m.sleepRemMin).toBe(110);
    expect(m.workouts).toEqual(apple.workouts);
    expect(m.exerciseMin).toBe(40);
  });

  it('fills gaps from lower-priority sources and sleeps from WHOOP when Apple has none', () => {
    const appleNoSleep: DayMetrics = { steps: 9000, restingHr: 58 };
    const days = mergeSources({ apple: { days: { '2026-01-01': appleNoSleep } }, whoop: { days: { '2026-01-01': whoop } }, fitbit: { days: { '2026-01-01': fitbit } } });
    const m = days['2026-01-01'];
    expect(m.steps).toBe(9000);
    expect(m.recoveryPct).toBe(72);
    expect(m.hrvAvg).toBe(65);
    expect(m.weightKg).toBe(76.2);
    expect(m.sleepAsleepMin).toBe(465); // WHOOP sleep bundle
    expect(m.sleepDeepMin).toBe(96);
    expect(m.sleepRemMin).toBe(144);
    expect(m.workouts).toEqual(whoop.workouts); // Apple had none, WHOOP wins over Fitbit
  });

  it('applyImport keeps same-source history, replaces overlapping days, and rebuilds the merge', () => {
    const first = applyImport({ days: {}, imports: [] }, { source: 'apple', days: { '2026-01-01': apple, '2026-01-02': { steps: 5000 } }, bytes: 10, stats: { parsed: 2, workouts: 1 }, filesUsed: [] }, 'export.xml', '2026-01-03T00:00:00Z');
    expect(first.days['2026-01-01'].steps).toBe(9000);
    const second = applyImport({ days: first.days, imports: [{ importedAt: '2026-01-03T00:00:00Z', fileName: 'export.xml', fileBytes: 10, recordCount: 2, skippedCount: 0, dayCount: 2, appVersion: '1' }], sources: first.sources }, { source: 'whoop', days: { '2026-01-01': whoop, '2026-01-03': { recoveryPct: 60 } }, bytes: 5, stats: { parsed: 2, workouts: 1 }, filesUsed: [] }, 'whoop.zip', '2026-01-04T00:00:00Z');
    expect(second.days['2026-01-01'].steps).toBe(9000); // Apple still wins
    expect(second.days['2026-01-01'].recoveryPct).toBe(72); // WHOOP added
    expect(second.days['2026-01-02'].steps).toBe(5000); // Apple-only day kept
    expect(second.days['2026-01-03'].recoveryPct).toBe(60); // new day
    expect(listSources(second.sources).map((s) => s.kind)).toEqual(['apple', 'whoop']);
    // re-importing WHOOP with an updated recovery replaces the day's WHOOP value
    const third = applyImport({ days: second.days, imports: [], sources: second.sources }, { source: 'whoop', days: { '2026-01-01': { ...whoop, recoveryPct: 88, restingHr: 50 } }, bytes: 5, stats: { parsed: 1, workouts: 0 }, filesUsed: [] }, 'whoop.zip', '2026-01-05T00:00:00Z');
    expect(third.days['2026-01-01'].recoveryPct).toBe(88);
    expect(third.days['2026-01-01'].restingHr).toBe(58); // Apple still wins scalar
    expect(third.days['2026-01-03'].recoveryPct).toBe(60); // earlier WHOOP day kept
    expect(listSources(third.sources).find((s) => s.kind === 'whoop')!.workouts).toBe(1); // recount, not additive
  });

  it('treats a dataset without a source breakdown (cloud mirror) as an Apple base', () => {
    const legacy = { '2026-01-01': { steps: 4321, restingHr: 60 } as DayMetrics };
    const res = applyImport(
      { days: legacy, imports: [{ importedAt: '2025-12-31T00:00:00Z', fileName: 'export.xml', fileBytes: 1, recordCount: 1, skippedCount: 0, dayCount: 1, appVersion: '1' }] },
      { source: 'whoop', days: { '2026-01-01': whoop, '2026-01-02': { recoveryPct: 50 } }, bytes: 1, stats: { parsed: 2, workouts: 1 }, filesUsed: [] },
      'whoop.zip',
      '2026-01-03T00:00:00Z',
    );
    expect(res.days['2026-01-01'].steps).toBe(4321);
    expect(res.days['2026-01-01'].recoveryPct).toBe(72);
    expect(res.days['2026-01-01'].sleepAsleepMin).toBe(465); // existing day had no sleep → WHOOP fills it
    expect(res.days['2026-01-02'].recoveryPct).toBe(50);
    expect(listSources(res.sources).map((s) => s.kind)).toEqual(['apple', 'whoop']);
  });

  it('changedDays reports only days whose merged value changed', () => {
    const prev = { '2026-01-01': apple };
    const next = { '2026-01-01': { ...apple }, '2026-01-02': { steps: 1 } };
    const changed = changedDays(prev, next);
    expect(Object.keys(changed)).toEqual(['2026-01-02']);
    const changed2 = changedDays(prev, { '2026-01-01': { ...apple, steps: 9001 } });
    expect(Object.keys(changed2)).toEqual(['2026-01-01']);
  });
});
