// Builds WHOOP + Fitbit fixture files (zips and loose) for browser E2E. Dates overlap the
// healthy Apple sample (ends 2026-12-19) and extend past it (2026-12-20..23).
import { zipSync, strToU8 } from 'fflate';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = process.argv[2] || '/tmp/fitbeast-src-fixtures';
mkdirSync(`${OUT}/fitbit_loose`, { recursive: true });
mkdirSync(`${OUT}/whoop_loose`, { recursive: true });

const pad = (n) => String(n).padStart(2, '0');
const addDay = (day, delta) => {
  const d = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + delta));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

// ---------------- WHOOP ----------------
const CYC_HEADER =
  'Cycle start time,Cycle end time,Cycle timezone,Recovery score %,Resting heart rate (bpm),Heart rate variability (ms),Skin temp (celsius),Blood oxygen %,Day Strain,Energy burned (cal),Max HR (bpm),Average HR (bpm),Sleep onset,Wake onset,Sleep performance %,Respiratory rate (rpm),Asleep duration (min),In bed duration (min),Light sleep duration (min),Deep (SWS) duration (min),REM duration (min),Awake duration (min),Sleep need (min),Sleep debt (min),Sleep efficiency %,Sleep consistency %';
const SLP_HEADER =
  'Cycle start time,Cycle end time,Cycle timezone,Sleep onset,Wake onset,Sleep performance %,Respiratory rate (rpm),Asleep duration (min),In bed duration (min),Light sleep duration (min),Deep (SWS) duration (min),REM duration (min),Awake duration (min),Sleep need (min),Sleep debt (min),Sleep efficiency %,Sleep consistency %,Nap';
const WO_HEADER =
  'Cycle start time,Cycle end time,Cycle timezone,Workout start time,Workout end time,Duration (min),Activity name,Activity Strain,Energy burned (cal),Max HR (bpm),Average HR (bpm),GPS enabled flag';

const whoopDays = ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'];
const cyc = [CYC_HEADER];
const slp = [SLP_HEADER];
const wo = [WO_HEADER];
whoopDays.forEach((day, i) => {
  const rec = 70 + (i % 5) * 3;
  cyc.push(
    `${day} 00:30:00,${addDay(day, 1)} 03:00:00,UTC+05:30,${rec}.0,56.0,62.0,34.12,96.48,7.1,2100.0,150.0,68.0,${day} 00:30:00,${day} 07:30:00,78.0,17.2,420.0,450.0,200.0,90.0,130.0,20.0,600.0,110.0,91.0,60.0`,
  );
  slp.push(
    `${day} 00:30:00,${day} 07:30:00,UTC+05:30,${day} 00:30:00,${day} 07:30:00,80.0,17.4,430.0,455.0,205.0,92.0,133.0,18.0,600.0,100.0,92.0,61.0,False`,
  );
});
// a nap (must be ignored) + one workout on an overlap day
slp.push(`2026-12-16 14:00:00,2026-12-16 14:35:00,UTC+05:30,2026-12-16 14:00:00,2026-12-16 14:35:00,40.0,16.0,30.0,38.0,20.0,3.0,7.0,2.0,0.0,0.0,90.0,50.0,True`);
wo.push(`2026-12-16 00:30:00,2026-12-17 03:00:00,UTC+05:30,2026-12-16 17:30:00,2026-12-16 18:10:00,40, running ,12.4,460,158,141,True`);
wo.push(`2026-12-21 00:30:00,2026-12-22 03:00:00,UTC+05:30,2026-12-21 18:00:00,2026-12-21 19:00:00,60, functional fitness ,14.1,520,150,128,True`);
const journal = 'Cycle start time,Question text,Answered yes,Notes\n2026-12-16 00:30:00,Consumed alcohol?,false,';

const whoopZip = zipSync({
  'my_whoop_data/physiological_cycles.csv': strToU8(cyc.join('\n')),
  'my_whoop_data/sleeps.csv': strToU8(slp.join('\n')),
  'my_whoop_data/workouts.csv': strToU8(wo.join('\n')),
  'my_whoop_data/journal_entries.csv': strToU8(journal),
});
writeFileSync(`${OUT}/whoop-export.zip`, whoopZip);
writeFileSync(`${OUT}/whoop_loose/physiological_cycles.csv`, cyc[0] + '\n2026-12-23 00:30:00,2026-12-24 03:00:00,UTC+05:30,66.0,57.0,60.0,34.0,96.0,6.0,2000.0,148.0,66.0,2026-12-23 00:30:00,2026-12-23 07:20:00,75.0,17.0,410.0,440.0,200.0,85.0,125.0,20.0,600.0,120.0,90.0,58.0');

// ---------------- Fitbit ----------------
const fbSteps18 = JSON.stringify(
  Array.from({ length: 5 }, (_, i) => ({ dateTime: `12/18/26 06:0${i}:00`, value: '1200' })),
);
const fbSleep18 = JSON.stringify([
  {
    logId: 5001,
    dateOfSleep: '2026-12-18',
    startTime: '2026-12-17T22:40:00.000',
    endTime: '2026-12-18T06:50:00.000',
    minutesAsleep: 460,
    minutesAwake: 30,
    timeInBed: 490,
    efficiency: 94,
    type: 'stages',
    mainSleep: true,
    levels: { summary: { deep: { minutes: 85 }, light: { minutes: 265 }, rem: { minutes: 110 }, wake: { minutes: 30 } } },
  },
]);
const fbRhr18 = JSON.stringify([{ dateTime: '12/18/26 00:00:00', value: { date: '12/18/26', value: 57.2, error: 2 } }]);
const fbEx = JSON.stringify([{ logId: 7001, activityName: 'Run', duration: 1920000, startTime: '12/18/26 07:10:00', calories: 310, distance: 5.2, distanceUnit: 'Kilometer' }]);
const fbWt18 = JSON.stringify([{ date: '12/18/26', time: '07:00:00', weight: 165, bmi: 25.0, fat: 22.0 }]);
const fbHrBig = JSON.stringify(Array.from({ length: 30000 }, (_, i) => ({ dateTime: `12/18/26 ${pad(Math.floor(i / 60) % 24)}:${pad(i % 60)}:00`, value: { bpm: 60 + (i % 25), confidence: 2 } })));

// newer _GoogleData CSV layout for 2026-12-22 (Fitbit-only day)
const fbStepsCsv = 'timestamp,steps\n2026-12-22T04:00:00Z,4000\n2026-12-22T05:00:00Z,2300\n2026-12-22T06:00:00Z,1500';
const fbDistCsv = 'timestamp,distance\n2026-12-22T04:00:00Z,3200\n2026-12-22T05:00:00Z,3000';
const fbActiveCsv = 'timestamp,light,moderate,very\n2026-12-22T04:00:00Z,1,1,0\n2026-12-22T04:01:00Z,0,1,0\n2026-12-22T04:02:00Z,0,0,1';
const fbDailyRhr = 'timestamp,beats per minute\n2026-12-18,57.2\n2026-12-22,56.8';
const fbDailyHrv = 'timestamp,average heart rate variability milliseconds\n2026-12-22,51.5';
const fbDailyResp = 'timestamp,breaths per minute\n2026-12-22,15.1';
const fbSleeps22 = 'sleep_id,sleep_start,sleep_end,minutes_asleep,minutes_awake,minutes_in_sleep_period\n555,2026-12-21 23:10:00+0530,2026-12-22 07:05:00+0530,445,30,465';
const fbStages22 =
  'sleep_id,sleep_stage_type,sleep_stage_start,sleep_stage_end\n' +
  '555,DEEP,2026-12-21 23:40:00+0530,2026-12-22 00:30:00+0530\n' +
  '555,LIGHT,2026-12-21 23:10:00+0530,2026-12-21 23:40:00+0530\n' +
  '555,LIGHT,2026-12-22 00:30:00+0530,2026-12-22 05:00:00+0530\n' +
  '555,REM,2026-12-22 05:00:00+0530,2026-12-22 06:50:00+0530\n' +
  '555,AWAKE,2026-12-22 06:50:00+0530,2026-12-22 07:05:00+0530';
const fbWeightCsv = 'timestamp,weight grams,body fat percentage\n2026-12-22,74200,21.5';

const fitbitZip = zipSync({
  'Takeout/Fitbit/Global Export Data/steps-2026-12-18.json': strToU8(fbSteps18),
  'Takeout/Fitbit/Global Export Data/sleep-2026-12-18.json': strToU8(fbSleep18),
  'Takeout/Fitbit/Global Export Data/resting_heart_rate-2026-12-18.json': strToU8(fbRhr18),
  'Takeout/Fitbit/Global Export Data/exercise-0.json': strToU8(fbEx),
  'Takeout/Fitbit/Global Export Data/weight-2026-12-18.json': strToU8(fbWt18),
  'Takeout/Fitbit/Global Export Data/heart_rate-2026-12-18.json': strToU8(fbHrBig),
  'Takeout/Fitbit/Global Export Data/calories-2026-12-18.json': strToU8(fbHrBig),
  'Takeout/Fitbit/Global Export Data/user_profile.json': strToU8('{"displayName":"Test"}'),
  'Takeout/Fitbit/Oxygen Saturation (SpO2)/Daily SpO2 - 2026-12-18.csv': strToU8(
    'timestamp,average_value,lower_bound,upper_bound\n2026-12-18T06:50:00,95.8,92.0,98.0',
  ),
  'Takeout/Fitbit/Heart Rate Variability/Daily Heart Rate Variability Summary - 2026-12-18.csv': strToU8(
    'timestamp,rmssd,nremhr,entropy\n2026-12-18T00:00:00,44.0,55,2.1',
  ),
  'Takeout/Fitbit/Heart Rate Variability/Daily Respiratory Rate Summary - 2026-12-18.csv': strToU8(
    'timestamp,daily_respiratory_rate\n2026-12-18T00:00:00,14.9',
  ),
  'Takeout/Fitbit/Physical Activity_GoogleData/steps_2026-12-22.csv': strToU8(fbStepsCsv),
  'Takeout/Fitbit/Physical Activity_GoogleData/distance_2026-12-22.csv': strToU8(fbDistCsv),
  'Takeout/Fitbit/Physical Activity_GoogleData/active_minutes_2026-12-22.csv': strToU8(fbActiveCsv),
  'Takeout/Fitbit/Physical Activity_GoogleData/daily_resting_heart_rate.csv': strToU8(fbDailyRhr),
  'Takeout/Fitbit/Physical Activity_GoogleData/daily_heart_rate_variability.csv': strToU8(fbDailyHrv),
  'Takeout/Fitbit/Physical Activity_GoogleData/daily_respiratory_rate.csv': strToU8(fbDailyResp),
  'Takeout/Fitbit/Physical Activity_GoogleData/weight.csv': strToU8(fbWeightCsv),
  'Takeout/Fitbit/Health Fitness Data_GoogleData/UserSleeps_2026-12-22.csv': strToU8(fbSleeps22),
  'Takeout/Fitbit/Health Fitness Data_GoogleData/UserSleepStages_2026-12-22.csv': strToU8(fbStages22),
});
writeFileSync(`${OUT}/fitbit-takeout-001.zip`, fitbitZip);

// loose Fitbit JSON files for 2026-12-23 (multi-select, no zip)
const fbSteps23 = JSON.stringify([
  { dateTime: '12/23/26 05:00:00', value: '2500' },
  { dateTime: '12/23/26 06:00:00', value: '2500' },
]);
const fbSleep23 = JSON.stringify([
  {
    logId: 5002,
    dateOfSleep: '2026-12-23',
    startTime: '2026-12-22T23:00:00.000',
    endTime: '2026-12-23T06:40:00.000',
    minutesAsleep: 430,
    minutesAwake: 25,
    timeInBed: 460,
    mainSleep: true,
    levels: { summary: { deep: { minutes: 90 }, light: { minutes: 240 }, rem: { minutes: 100 }, wake: { minutes: 25 } } },
  },
]);
const fbRhr23 = JSON.stringify([{ dateTime: '12/23/26 00:00:00', value: { date: '12/23/26', value: 58.4, error: 2 } }]);
writeFileSync(`${OUT}/fitbit_loose/steps-2026-12-23.json`, fbSteps23);
writeFileSync(`${OUT}/fitbit_loose/sleep-2026-12-23.json`, fbSleep23);
writeFileSync(`${OUT}/fitbit_loose/resting_heart_rate-2026-12-23.json`, fbRhr23);

// Apple export.zip (for the friendly-error check)
writeFileSync(`${OUT}/apple-export.zip`, zipSync({ 'apple_health_export/export.xml': strToU8('<HealthData/>') }));

console.log('fixtures written to', OUT);
