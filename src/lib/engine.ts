// Insight engine: turns per-day Apple Health rollups into clinical flags, focus areas,
// a composite score, and a weekly action plan. Deterministic, rule-based, no network.
import type { ActionItem, DayMetrics, Finding, FocusArea, Pillar, Profile, Report, Severity } from './types';
import {
  addDays,
  ageFromBirthDate,
  bmi,
  bmiLabel,
  clamp,
  diffDays,
  hasData,
  isStrengthWorkout,
  median,
  sortedDays,
  std,
  sum,
  vo2Percentile,
  windowEnding,
  type DayEntry,
} from './metrics';

const int = (v: number) => Math.round(v).toLocaleString('en-US');
const ordinal = (n: number) => {
  const v = n % 100;
  const s = ['th', 'st', 'nd', 'rd'];
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
const pct = (v: number, dp = 0) => `${v >= 0 ? '+' : ''}${v.toFixed(dp)}%`;

function pw(x: number, pts: [number, number][]): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return pts[pts.length - 1][1];
}

const get = {
  rhr: (m: DayMetrics) => m.restingHr,
  hrv: (m: DayMetrics) => m.hrvAvg,
  steps: (m: DayMetrics) => m.steps,
  sleep: (m: DayMetrics) => m.sleepAsleepMin,
  sleepStart: (m: DayMetrics) => m.sleepStartMin,
  sleepEff: (m: DayMetrics) => {
    if (!m.sleepAsleepMin) return undefined;
    const denom = m.sleepAwakeMin ? m.sleepAsleepMin + m.sleepAwakeMin : m.sleepInBedMin ?? m.sleepAsleepMin;
    return denom > 0 ? m.sleepAsleepMin / denom : undefined;
  },
  ex: (m: DayMetrics) => m.exerciseMin,
  active: (m: DayMetrics) => m.activeKcal,
  stand: (m: DayMetrics) => m.stoodHours,
  daylight: (m: DayMetrics) => m.daylightMin,
  vo2: (m: DayMetrics) => m.vo2max,
  spo2: (m: DayMetrics) => m.spo2Avg,
  weight: (m: DayMetrics) => m.weightKg,
  sys: (m: DayMetrics) => (m.bpCount ? m.systolic : undefined),
  dia: (m: DayMetrics) => (m.bpCount ? m.diastolic : undefined),
  breath: (m: DayMetrics) => m.breathingDisturbances,
  stead: (m: DayMetrics) => m.walkingSteadiness,
  asym: (m: DayMetrics) => m.asymmetryPct,
  temp: (m: DayMetrics) => m.wristTempC,
  hrr: (m: DayMetrics) => m.hrRecovery,
  hrvCount: (m: DayMetrics) => m.hrvAvg,
};

function valsOf(es: DayEntry[], f: (m: DayMetrics) => number | undefined): number[] {
  const out: number[] = [];
  for (const [, m] of es) {
    const v = f(m);
    if (v !== undefined && isFinite(v)) out.push(v);
  }
  return out;
}
const avgOf = (es: DayEntry[], f: (m: DayMetrics) => number | undefined): number | undefined => {
  const a = valsOf(es, f);
  return a.length ? sum(a) / a.length : undefined;
};
const countOf = (es: DayEntry[], f: (m: DayMetrics) => number | undefined) => valsOf(es, f).length;

function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${months[m - 1]} ${y}`;
}

function fmtRange(es: DayEntry[]): string {
  if (!es.length) return '';
  const a = es[0][0];
  const b = es[es.length - 1][0];
  return a === b ? dayLabel(a) : `${dayLabel(a)} – ${dayLabel(b)}`;
}

export function analyze(days: Record<string, DayMetrics>, profile: Profile): Report {
  const entries = sortedDays(days).filter(([, m]) => hasData(m));
  const generatedAt = new Date().toISOString();
  if (!entries.length) {
    return {
      anchorDay: '',
      generatedAt,
      score: 0,
      scoreLabel: 'No data',
      pillars: [],
      findings: [],
      focus: [],
      actions: [],
      summary: 'Import an Apple Health export.xml to generate your report.',
      stats: { days: 0, firstDay: '', lastDay: '' },
    };
  }

  const anchor = entries[entries.length - 1][0];
  const firstDay = entries[0][0];
  const spanDays = diffDays(firstDay, anchor) + 1;
  const age = ageFromBirthDate(profile.birthDate, anchor);
  const sex: 'male' | 'female' | undefined = profile.sex === 'male' || profile.sex === 'female' ? profile.sex : undefined;
  const W = (n: number, offset = 0) => windowEnding(entries, anchor, n, offset);

  const w14 = W(14);
  const w28 = W(28);
  const w30 = W(30);
  const w90 = W(90);
  const w365 = W(365);

  const findings: Finding[] = [];
  const add = (f: Finding) => findings.push(f);

  // ---------- shared derived stats ----------
  const rhr30 = avgOf(w30, get.rhr);
  const rhr30n = countOf(w30, get.rhr);
  const rhr14 = avgOf(w14, get.rhr);
  const rhrBase = avgOf(W(104, 14), get.rhr);
  const rhrBaseN = countOf(W(104, 14), get.rhr);

  const hrv7 = avgOf(W(7), get.hrv);
  const hrv7n = countOf(W(7), get.hrv);
  const hrvBase = avgOf(W(67, 7), get.hrv);
  const hrvBaseN = countOf(W(67, 7), get.hrv);

  const stepsArr = valsOf(w30, get.steps);
  const steps30 = stepsArr.length ? sum(stepsArr) / stepsArr.length : undefined;

  // Weekly exercise minutes (w28 total scaled to a week)
  const exDays28 = countOf(w28, get.ex);
  const covered28 = w28.length ? diffDays(w28[0][0] > addDays(anchor, -27) ? w28[0][0] : addDays(anchor, -27), anchor) + 1 : 0;
  const weeks28 = Math.max(1, Math.min(4, covered28 / 7));
  const exWeek = exDays28 ? sum(valsOf(w28, get.ex)) / weeks28 : undefined;

  // Strength sessions per week
  const strengthCount28 = w28.reduce((c, [, m]) => c + (m.workouts || []).filter((w) => isStrengthWorkout(w.type)).length, 0);
  const workoutCount28 = w28.reduce((c, [, m]) => c + (m.workouts || []).length, 0);
  const strengthWeek = exDays28 || workoutCount28 ? strengthCount28 / weeks28 : undefined;

  const sleepVals30 = valsOf(w30, get.sleep);
  const sleep30 = sleepVals30.length ? sum(sleepVals30) / sleepVals30.length : undefined;
  const sleep30n = sleepVals30.length;
  const sleepStartVals = valsOf(w30, get.sleepStart).filter((v) => v >= -360 && v <= 480);
  const sleepSd = sleepStartVals.length >= 7 ? std(sleepStartVals) : undefined;
  const sleepEff30 = avgOf(w30, get.sleepEff);
  const sleepEffN = countOf(w30, get.sleepEff);

  const vo2Days = entries.filter(([, m]) => m.vo2max !== undefined);
  const vo2Latest = vo2Days.length ? vo2Days[vo2Days.length - 1][1].vo2max! : undefined;
  const vo2Pct = vo2Latest !== undefined ? vo2Percentile(vo2Latest, age, sex) : undefined;

  const weightDays = entries.filter(([, m]) => m.weightKg !== undefined);
  const latestWeightEntry = weightDays.length ? weightDays[weightDays.length - 1] : undefined;
  const latestWeight = latestWeightEntry?.[1].weightKg;
  const heightCm = profile.heightCm ?? entries.slice().reverse().find(([, m]) => m.heightCm)?.[1].heightCm;
  const bmiVal = latestWeight && heightCm ? bmi(latestWeight, heightCm) : undefined;
  const bodyFatDays = entries.filter(([, m]) => m.bodyFatPct !== undefined);
  const bodyFat = bodyFatDays.length ? bodyFatDays[bodyFatDays.length - 1][1].bodyFatPct : undefined;

  const stand30 = avgOf(w30, get.stand);
  const stand30n = countOf(w30, get.stand);
  const daylight30 = avgOf(w30, get.daylight);
  const daylight30n = countOf(w30, get.daylight);

  const audioVals = w30.filter(([, m]) => m.audioEnvDb !== undefined);
  const audio30 = audioVals.length ? sum(audioVals.map(([, m]) => m.audioEnvDb!)) / audioVals.length : undefined;
  const audioLoud = sum(audioVals.map(([, m]) => m.audioLoudCount ?? 0));
  const audioReadings = sum(audioVals.map(([, m]) => m.audioCount ?? 0));

  // Training load: acute (7d) vs chronic (28d) active energy
  const active28 = valsOf(w28, get.active);
  const active7 = valsOf(W(7), get.active);
  const acwr =
    active28.length >= 14 && active7.length >= 4 && sum(active28) / active28.length > 50
      ? sum(active7) / active7.length / (sum(active28) / active28.length)
      : undefined;

  // ---------- clinical findings (see-a-doctor signals) ----------
  const eventDays = (key: 'irregularRhythmEvents' | 'highHrEvents' | 'lowHrEvents' | 'afibEvents' | 'falls', es: DayEntry[]) =>
    es.filter(([, m]) => ((m[key] as number | undefined) ?? 0) > 0);

  // 1. Irregular rhythm notifications
  {
    const evDays = eventDays('irregularRhythmEvents', w365);
    const n = sum(evDays.map(([, m]) => m.irregularRhythmEvents ?? 0));
    if (n > 0) {
      const latest = evDays[evDays.length - 1][0];
      const recent = diffDays(latest, anchor) <= 30 || evDays.length >= 2;
      add({
        id: 'irregular_rhythm',
        severity: recent ? 'urgent' : 'discuss',
        category: 'heart',
        title: 'Irregular heart rhythm notifications recorded',
        evidence: `Apple Watch logged ${n} irregular-rhythm notification${n > 1 ? 's' : ''} in the last 12 months${evDays.length ? ` (most recent ${dayLabel(latest)})` : ''}. These notifications flag an irregular pulse consistent with possible atrial fibrillation (Apple Heart Study positive predictive value ≈ 84%).`,
        guidance: 'Take this report to a doctor and ask about a 12-lead ECG or ambulatory rhythm monitor. If AFib is confirmed, the next step is stroke-risk assessment (CHA₂DS₂-VASc) — this is a treatable rhythm, not just a wearable quirk.',
        refs: ['afib'],
      });
    }
  }

  // 2. AFib burden history
  {
    const arr = valsOf(W(90), (m) => m.afibBurden);
    const avg = arr.length ? sum(arr) / arr.length : undefined;
    if (avg !== undefined && arr.length >= 3 && avg >= 2) {
      add({
        id: 'afib_burden',
        severity: 'discuss',
        category: 'heart',
        title: 'Time in atrial fibrillation is above 2%',
        evidence: `AFib burden averaged ${avg.toFixed(1)}% across ${arr.length} recorded days (time spent in AFib as tracked by AFib History).`,
        guidance: 'Bring this to a cardiologist. A burden above ~2–6% is associated with higher stroke risk; anticoagulation decisions depend on your total burden and CHA₂DS₂-VASc risk factors, not on how you feel.',
        refs: ['afib'],
      });
    }
  }

  // 3. High heart rate notifications
  {
    const evDays = eventDays('highHrEvents', w90);
    const n = sum(evDays.map(([, m]) => m.highHrEvents ?? 0));
    if (n > 0) {
      add({
        id: 'high_hr_event',
        severity: 'discuss',
        category: 'heart',
        title: 'High heart rate notifications while inactive',
        evidence: `${n} high-heart-rate notification${n > 1 ? 's' : ''} in the last 90 days${evDays.length ? ` (latest ${dayLabel(evDays[evDays.length - 1][0])})` : ''} — your Watch detected a resting heart rate above your alert threshold while you appeared inactive.`,
        guidance: 'Sustained fast resting heart rates (or episodes that come with palpitations, breathlessness or dizziness) deserve a clinical check: ECG, thyroid function, haemoglobin, and an infection screen.',
        refs: ['afib'],
      });
    }
  }

  // 4. Low heart rate notifications
  {
    const evDays = eventDays('lowHrEvents', w90);
    const n = sum(evDays.map(([, m]) => m.lowHrEvents ?? 0));
    if (n > 0) {
      add({
        id: 'low_hr_event',
        severity: 'discuss',
        category: 'heart',
        title: 'Low heart rate notifications',
        evidence: `${n} low-heart-rate notification${n > 1 ? 's' : ''} in the last 90 days (latest ${dayLabel(evDays[evDays.length - 1][0])}). A low resting rate is often normal in endurance athletes, but can also reflect bradyarrhythmia or conduction problems.`,
        guidance: 'If you get these with dizziness, fainting, breathlessness or unusual fatigue, see a doctor soon (ECG ± monitor). If you feel well and train hard, mention it at your next routine visit.',
        refs: ['afib'],
      });
    }
  }

  // 5. High average resting heart rate
  if (rhr30 !== undefined && rhr30n >= 5 && rhr30 >= 90) {
    add({
      id: 'resting_hr_high',
      severity: rhr30 >= 100 ? 'urgent' : 'discuss',
      category: 'heart',
      title: 'Resting heart rate is persistently high',
      evidence: `30-day average resting heart rate is ${rhr30.toFixed(0)} bpm across ${rhr30n} days (normal adult resting range 60–100 bpm; trained adults are usually well below 70).`,
      guidance: 'Persistent resting HR ≥90 bpm should be checked: anaemia, thyroid disease, dehydration, sleep apnea, infection, anxiety and deconditioning are common reversible causes. See a doctor for a basic exam, ECG and bloods.',
      refs: ['afib'],
    });
  }

  // 6. Sustained rise over own baseline
  if (rhr14 !== undefined && rhrBase !== undefined && rhrBaseN >= 10 && rhr14 - rhrBase >= 7) {
    const delta = rhr14 - rhrBase;
    add({
      id: 'resting_hr_rise',
      severity: delta >= 12 ? 'discuss' : 'watch',
      category: 'heart',
      title: 'Resting heart rate is drifting up from your baseline',
      evidence: `Your 14-day average resting HR is ${rhr14.toFixed(0)} bpm, ${delta.toFixed(1)} bpm above the ${rhrBase.toFixed(0)} bpm of the previous 90 days — a sustained shift, not a one-day spike.`,
      guidance: 'A sustained rise usually reflects illness, dehydration, alcohol, poor sleep, overtraining or heat. Rest, rehydrate and cut training load for a week. If it stays elevated beyond 7–10 days without an obvious cause — or comes with palpitations, chest discomfort, fever or dizziness — see a doctor.',
      refs: ['afib'],
    });
  }

  // 7. Blood oxygen
  {
    const daysS = w30.filter(([, m]) => m.spo2Count);
    const nRead = sum(daysS.map(([, m]) => m.spo2Count ?? 0));
    const nLow = sum(daysS.map(([, m]) => m.spo2LowCount ?? 0));
    if (nRead >= 10) {
      const weightedAvg = sum(daysS.map(([, m]) => (m.spo2Avg ?? 0) * (m.spo2Count ?? 0))) / nRead;
      const mins = daysS.map(([, m]) => m.spo2Min ?? 100);
      const lowest = Math.min(...mins);
      const lowShare = nLow / nRead;
      if (nLow >= 5 && lowShare >= 0.03) {
        add({
          id: 'spo2_low',
          severity: 'discuss',
          category: 'sleep',
          title: 'Repeated low blood-oxygen readings',
          evidence: `${nLow} of ${int(nRead)} SpO₂ readings (${(lowShare * 100).toFixed(1)}%) were below 90% in the last 30 days; lowest ${lowest.toFixed(0)}%; average ${weightedAvg.toFixed(1)}%.`,
          guidance: 'Repeated dips below 90% — especially during sleep — can signal sleep-disordered breathing or lung/heart problems. Check the watch is worn snugly and repeat; if it recurs, show this to a doctor and ask about a sleep apnea evaluation or pulse oximetry.',
          refs: ['sanf', 'osa'],
        });
      } else if (weightedAvg < 95 || (nLow >= 1 && lowShare >= 0.01)) {
        add({
          id: 'spo2_borderline',
          severity: 'watch',
          category: 'sleep',
          title: 'Blood oxygen runs on the low side',
          evidence: `Average SpO₂ was ${weightedAvg.toFixed(1)}% over ${int(nRead)} readings in the last 30 days, with ${nLow} reading${nLow === 1 ? '' : 's'} below 90% (lowest ${lowest.toFixed(0)}%).`,
          guidance: 'Wrist oximetry is noisy — cold hands, loose fit, tattoos and movement all lower it. Note how the watch fits at night and keep an eye on the 30-day trend; mention it at your next check-up if it stays low.',
          refs: ['sanf'],
        });
      }
    }
  }

  // 8. Breathing disturbances (sleep apnea signal)
  {
    const bDays = w30.filter(([, m]) => m.breathingDisturbances !== undefined);
    if (bDays.length >= 5) {
      const bVals = bDays.map(([, m]) => m.breathingDisturbances!);
      const bAvg = sum(bVals) / bVals.length;
      const elevatedN = bVals.filter((v) => v >= 10).length;
      const share = elevatedN / bVals.length;
      if (bAvg >= 10 || (bDays.length >= 10 && share >= 0.5)) {
        add({
          id: 'breathing_disturbances',
          severity: 'discuss',
          category: 'sleep',
          title: 'Breathing disturbances point to possible sleep apnea',
          evidence: `Breathing disturbances averaged ${bAvg.toFixed(1)} events/hour across ${bDays.length} nights; ${elevatedN} of ${bDays.length} nights were at ≥10/hr (the elevated zone Apple's sleep-apnea feature looks for) — Apple triggers its notification when ≥50% of ≥10 nights are elevated.`,
          guidance: 'This is the pattern associated with moderate-to-severe sleep apnea, which warrants treatment (CPAP, oral appliance or other options). Ask your doctor for a home sleep apnea test. Treating it lowers blood pressure, daytime sleepiness and cardiovascular risk.',
          refs: ['sanf', 'osa'],
        });
      } else if (bAvg >= 5) {
        add({
          id: 'breathing_elevated',
          severity: 'watch',
          category: 'sleep',
          title: 'Breathing disturbances are borderline elevated',
          evidence: `Breathing disturbances averaged ${bAvg.toFixed(1)} events/hour across ${bDays.length} nights — below the ~10/hr elevated threshold but above the low range (<5/hr).`,
          guidance: 'Alcohol, nasal congestion, sedatives and sleeping on your back all raise breathing disturbances. Try 2–3 alcohol-free nights and side-sleeping, then watch the 30-day trend. Mention it to a doctor if it keeps trending up or you snore / wake unrefreshed.',
          refs: ['sanf'],
        });
      }
    }
  }

  // 9. Blood pressure
  {
    const bpDays = w90.filter(([, m]) => (m.bpCount ?? 0) > 0);
    const nRead = sum(bpDays.map(([, m]) => m.bpCount ?? 0));
    if (nRead >= 1) {
      const sys = sum(bpDays.map(([, m]) => (m.systolic ?? 0) * (m.bpCount ?? 0))) / nRead;
      const dia = sum(bpDays.map(([, m]) => (m.diastolic ?? 0) * (m.bpCount ?? 0))) / nRead;
      const nStr = nRead >= 3 ? ` averaged over ${nRead} readings in the last 90 days` : ' (single reading — repeat home readings for a reliable average)';
      if (sys >= 140 || dia >= 90) {
        add({
          id: 'bp_stage2',
          severity: 'discuss',
          category: 'metabolic',
          title: 'Blood pressure is in the stage-2 hypertension range',
          evidence: `Blood pressure averaged ${sys.toFixed(0)}/${dia.toFixed(0)} mmHg${nStr}. Stage 2 hypertension is ≥140/90 mmHg.`,
          guidance: 'See a doctor within a few weeks (sooner if readings are ≥180/120 or you have chest pain, breathlessness or headache). In the meantime: reduce added salt, limit alcohol, and take 2–3 home readings a week at the same time of day to confirm the average.',
          refs: ['bp'],
        });
      } else if (sys >= 130 || dia >= 80) {
        add({
          id: 'bp_elevated',
          severity: 'watch',
          category: 'metabolic',
          title: 'Blood pressure is in the stage-1 range',
          evidence: `Blood pressure averaged ${sys.toFixed(0)}/${dia.toFixed(0)} mmHg${nStr}. Stage 1 hypertension is ≥130/80 mmHg.`,
          guidance: 'This usually responds to lifestyle changes: less salt, more potassium (fruit/veg), more aerobic exercise, weight loss if needed. Recheck with home readings over 1–2 weeks; if the average stays ≥130/80, ask your doctor about treatment.',
          refs: ['bp'],
        });
      }
    }
  }

  // 10. Blood glucose
  {
    const gDays = W(90).filter(([, m]) => m.glucoseCount);
    const nRead = sum(gDays.map(([, m]) => m.glucoseCount ?? 0));
    if (nRead >= 5) {
      const avg = sum(gDays.map(([, m]) => (m.glucoseAvg ?? 0) * (m.glucoseCount ?? 0))) / nRead;
      const high = sum(gDays.map(([, m]) => m.glucoseHighCount ?? 0));
      const veryHigh = sum(gDays.map(([, m]) => m.glucoseVeryHighCount ?? 0));
      const low = sum(gDays.map(([, m]) => m.glucoseLowCount ?? 0));
      const highShare = high / nRead;
      if (veryHigh > 0 || (nRead >= 10 && highShare >= 0.1)) {
        add({
          id: 'glucose_high',
          severity: 'discuss',
          category: 'metabolic',
          title: 'Blood glucose is running high',
          evidence: `Over ${int(nRead)} readings in the last 90 days: average ${avg.toFixed(0)} mg/dL; ${(highShare * 100).toFixed(0)}% of readings were ≥180 mg/dL and ${veryHigh} were ≥250 mg/dL.`,
          guidance: 'Repeated highs ≥180 mg/dL (or any reading ≥250) need a clinical assessment — HbA1c, diabetes screening and a medication review if you already have diabetes. Diet and walking after meals lower the same-day peaks.',
          refs: ['glucose'],
        });
      } else if (avg >= 140) {
        add({
          id: 'glucose_watch',
          severity: 'watch',
          category: 'metabolic',
          title: 'Blood glucose is trending above target',
          evidence: `Average blood glucose was ${avg.toFixed(0)} mg/dL over ${int(nRead)} readings in the last 90 days.`,
          guidance: 'Keep an eye on it with fasting readings and a post-meal check: 10-minute walks after meals typically blunt the post-meal spike. If averages stay above ~140 mg/dL, ask your doctor for an HbA1c.',
          refs: ['glucose'],
        });
      }
      if (low > 0) {
        add({
          id: 'glucose_low',
          severity: low >= 2 ? 'discuss' : 'watch',
          category: 'metabolic',
          title: 'Low blood glucose readings',
          evidence: `${low} of ${int(nRead)} glucose readings were below 70 mg/dL in the last 90 days.`,
          guidance: lowerWording(low),
          refs: ['glucose'],
        });
      }
    }
  }

  // 11. Unintentional weight loss
  if (latestWeightEntry && weightDays.length >= 2 && latestWeight !== undefined) {
    const refDays = W(60, 30).filter(([, m]) => m.weightKg !== undefined);
    const refAvg = refDays.length ? sum(refDays.map(([, m]) => m.weightKg!)) / refDays.length : undefined;
    const inLast30 = latestWeightEntry[0] >= addDays(anchor, -29);
    const daysBetween = refDays.length ? diffDays(refDays[refDays.length - 1][0], latestWeightEntry[0]) : 0;
    if (refAvg && inLast30 && daysBetween >= 14) {
      const loss = ((refAvg - latestWeight) / refAvg) * 100;
      if (loss >= 5) {
        add({
          id: 'weight_loss',
          severity: 'discuss',
          category: 'body',
          title: 'Noticeable weight loss in a short period',
          evidence: `Weight fell from a ${refAvg.toFixed(1)} kg average to ${latestWeight!.toFixed(1)} kg on ${dayLabel(latestWeightEntry[0])} — a ${loss.toFixed(1)}% loss over about ${daysBetween} days, without a weight-loss plan we can see.`,
          guidance: 'Unintentional weight loss of more than 5% in a few weeks is worth a doctor visit: it can accompany thyroid disease, diabetes, gut problems, depression or, less often, serious illness. Mention any other symptoms like fatigue, appetite or bowel changes.',
          refs: [],
        });
      }
    }
  }

  // 12. Cardiorespiratory fitness
  if (vo2Pct !== undefined) {
    if (vo2Pct < 10) {
      add({
        id: 'vo2max_very_low',
        severity: 'discuss',
        category: 'fitness',
        title: 'Cardiorespiratory fitness is in the lowest percentile',
        evidence: `Estimated VO₂max is ${vo2Latest!.toFixed(1)} mL/kg/min — roughly the ${ordinal(vo2Pct)} percentile for ${age ? `a ${age}-year-old ` : 'adults '}${sex ? sex : ''} (FRIEND reference standards). Low cardiorespiratory fitness is a stronger predictor of mortality than smoking, diabetes or hypertension.`,
        guidance: 'Talk to a doctor before starting vigorous exercise, then build an aerobic base: 3–4 brisk sessions of 30–40 min per week (you can talk, but not sing). Fitness rises measurably within 8–12 weeks. If you have chest pain, faintness or unexplained breathlessness, get assessed first.',
        refs: ['friend', 'crf'],
      });
    } else if (vo2Pct < 25) {
      add({
        id: 'vo2max_low',
        severity: 'watch',
        category: 'fitness',
        title: 'Fitness is below the healthy range for your age',
        evidence: `Estimated VO₂max is ${vo2Latest!.toFixed(1)} mL/kg/min — around the ${ordinal(vo2Pct)} percentile${age ? ` for age ${age}` : ''}${sex ? `, ${sex}` : ''} (FRIEND norms; 25th percentile marks the lower end of the healthy range).`,
        guidance: 'This is one of the most improvable numbers you own. Zone-2 cardio 3× per week plus one weekly interval session typically lifts VO₂max 10–15% in two to three months; check the Apple Health VO₂max trend monthly.',
        refs: ['friend', 'crf'],
      });
    }
  }

  // 13. Walking steadiness / gait
  {
    const stead = avgOf(w30, get.stead);
    const steadN = countOf(w30, get.stead);
    if (stead !== undefined && steadN >= 3 && stead < 50) {
      add({
        id: 'walking_steadiness_low',
        severity: 'discuss',
        category: 'mobility',
        title: 'Walking steadiness is low — higher fall risk',
        evidence: `Average Walking Steadiness was ${stead.toFixed(0)}% over ${steadN} days in the last 30 days (Apple: OK ≥50%, Low 25–49%, Very Low <25%).`,
        guidance: 'Low steadiness is linked to falls and future fracture risk. Ask your doctor for a balance/gait check and a vitamin D review, and start twice-weekly balance work (single-leg stands, heel-to-toe walking, tai chi or strength training).',
        refs: ['walking'],
      });
    }
    const asym = avgOf(w30, get.asym);
    const asymN = countOf(w30, get.asym);
    if (asym !== undefined && asymN >= 5 && asym > 20) {
      add({
        id: 'walking_asymmetry',
        severity: 'watch',
        category: 'mobility',
        title: 'Walking asymmetry is elevated',
        evidence: `Average walking asymmetry was ${asym.toFixed(0)}% over ${asymN} days (typical is under ~10%; consistently over 20% is notable).`,
        guidance: 'Persistent asymmetry can reflect leg injury, hip or knee pain, or neurological issues. If it lasts several weeks or comes with pain or weakness, get a physiotherapy or medical assessment; hip, ankle and glute strength work helps.',
        refs: ['walking'],
      });
    }
  }

  // 14. Wrist temperature shift
  {
    const t7 = valsOf(W(7), get.temp);
    const tBase = valsOf(W(67, 7), get.temp);
    const baseMed = median(tBase);
    if (t7.length >= 3 && tBase.length >= 10 && baseMed !== undefined) {
      const a7 = sum(t7) / t7.length;
      if (a7 - baseMed >= 0.5) {
        add({
          id: 'wrist_temp_high',
          severity: 'watch',
          category: 'sleep',
          title: 'Sleeping wrist temperature is elevated above your baseline',
          evidence: `7-night average wrist temperature is ${a7.toFixed(1)} °C, ${(a7 - baseMed).toFixed(1)} °C above your 60-day baseline of ${baseMed.toFixed(1)} °C across ${t7.length} nights.`,
          guidance: 'Nightly temperature shifts of this size most often accompany infection, alcohol, heavy training, heat or travel and usually settle in a few days. If it persists with fever, night sweats, or unexplained weight loss, see a doctor.',
          refs: ['temp'],
        });
      }
    }
  }

  // 15. Heart-rate recovery (1 min)
  {
    const arr = valsOf(w90, get.hrr);
    if (arr.length >= 3) {
      const a = sum(arr) / arr.length;
      if (a < 12) {
        add({
          id: 'hr_recovery_low',
          severity: 'watch',
          category: 'heart',
          title: 'Heart-rate recovery after exercise is slow',
          evidence: `Average 1-minute heart-rate recovery was ${a.toFixed(0)} bpm over ${arr.length} workouts; a recovery of ≤12 beats at one minute is associated with higher cardiovascular risk.`,
          guidance: 'Some of this is genetic, but aerobic fitness, sleep, hydration and avoiding alcohol all raise it. Keep training consistently and recheck in a few weeks; mention it at your next check-up.',
          refs: ['hrr'],
        });
      }
    }
  }

  // 16. Falls
  {
    const fDays = eventDays('falls', w90);
    const n = sum(fDays.map(([, m]) => m.falls ?? 0));
    if (n >= 2) {
      add({
        id: 'falls',
        severity: 'watch',
        category: 'mobility',
        title: 'Two or more falls recorded recently',
        evidence: `${n} fall${n > 1 ? 's were' : ' was'} recorded in the last 90 days (latest ${dayLabel(fDays[fDays.length - 1][0])}).`,
        guidance: 'Fall prevention is very effective: review medications that cause dizziness (sedatives, blood-pressure drugs), check vision and footwear, do balance training twice a week, and ask a doctor for a falls-risk review.',
        refs: ['walking'],
      });
    }
  }

  // Ensure evidence ordering: urgent → discuss → watch
  const sevRank: Record<Severity, number> = { urgent: 0, discuss: 1, watch: 2 };
  findings.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

  // ---------- focus areas (lifestyle levers) ----------
  const focuses: FocusArea[] = [];
  const addFocus = (f: FocusArea) => focuses.push(f);

  if (steps30 !== undefined && steps30 < 8000) {
    addFocus({
      id: 'steps',
      title: 'More daily movement',
      evidence: `You averaged ${int(steps30)} steps/day over the last ${stepsArr.length} recorded days; mortality risk keeps falling up to roughly 8,000–10,000 steps/day.`,
      target: `Raise your daily average to ${Math.min(10000, Math.max(8000, Math.ceil(steps30 / 1000) * 1000 + 2000))} steps: add two 10-minute brisk walks (after lunch and dinner), about 1,000 steps each.`,
      refs: ['steps'],
    });
  }
  if (exWeek !== undefined && exWeek < 150) {
    const gap = Math.max(20, Math.round((150 - exWeek) / 10) * 10);
    addFocus({
      id: 'cardio_volume',
      title: 'Aerobic activity below the guideline',
      evidence: `You averaged about ${Math.round(exWeek)} exercise minutes per week over the last 4 weeks (Apple Exercise Time); WHO and AHA set the minimum at 150 minutes of moderate cardio.`,
      target: `Add about ${gap} minutes per week — three 40-minute Zone-2 sessions (brisk walk, jog, cycle; you can talk but not sing).`,
      refs: ['who2020', 'aha'],
    });
  }
  if (strengthWeek !== undefined && strengthWeek < 2) {
    addFocus({
      id: 'strength',
      title: 'Muscle-strengthening work is missing',
      evidence: `You averaged ${strengthWeek.toFixed(1)} strength session${strengthWeek === 0.5 || strengthWeek === 1.5 ? '' : 's'} per week over the last 4 weeks; guidelines call for 2+ days per week.`,
      target: 'Two 30-minute full-body sessions per week — squat, hip hinge, push, pull, carry; 2–3 sets of 8–12 reps, add reps or load slowly.',
      refs: ['who2020'],
    });
  }
  if (sleep30 !== undefined && sleep30n >= 5 && sleep30 < 420) {
    const deficit = Math.round((450 - sleep30) / 5) * 5;
    addFocus({
      id: 'sleep_duration',
      title: 'Sleep is short',
      evidence: `You averaged ${(sleep30 / 60).toFixed(1)} hours of sleep per night over ${sleep30n} nights; adults need 7–9 hours.`,
      target: `Move lights-out earlier by about ${Math.max(15, deficit)} minutes to get to 7.5 hours of sleep. Keep the wake time fixed so your body clock can adapt.`,
      refs: ['sleep'],
    });
  }
  if (sleepSd !== undefined && sleepSd > 45) {
    addFocus({
      id: 'sleep_consistency',
      title: 'Bedtime swings night to night',
      evidence: `Your sleep start time varied by about ±${Math.round(sleepSd)} minutes around its average over the last 30 nights (typical "regular sleeper" range is under ~30 minutes).`,
      target: 'Set a wind-down alarm 45 minutes before bed and a wake alarm for the same time every day — aim for ±30 minutes, 7 days a week.',
      refs: ['sleep'],
    });
  }
  if (sleepEff30 !== undefined && sleepEffN >= 5 && sleepEff30 < 0.88) {
    addFocus({
      id: 'sleep_efficiency',
      title: 'Time in bed is not converting to sleep',
      evidence: `About ${(sleepEff30 * 100).toFixed(0)}% of your time in bed was spent asleep over ${sleepEffN} nights (good sleepers are typically ≥85–90%).`,
      target: 'No caffeine after 2 pm, finish alcohol 3+ hours before bed, and try 10 minutes of slow breathing in bed if you wake. If it persists, ask about CBT-I — it is the first-line treatment for insomnia.',
      refs: ['sleep'],
    });
  }
  if (vo2Pct !== undefined && vo2Pct < 50) {
    addFocus({
      id: 'vo2max',
      title: 'Cardio fitness below average',
      evidence: `Estimated VO₂max ${vo2Latest!.toFixed(1)} mL/kg/min puts you around the ${ordinal(vo2Pct)} percentile${age ? ` for age ${age}` : ''} (FRIEND norms).`,
      target: '3 × 40-min Zone-2 cardio per week for 8 weeks, plus one interval session: 6 × 2 min hard / 2 min easy. Recheck the VO₂max trend monthly.',
      refs: ['friend', 'crf'],
    });
  }
  if (rhr30 !== undefined && rhr30n >= 5 && rhr30 >= 70) {
    addFocus({
      id: 'aerobic_base',
      title: 'Resting heart rate suggests a soft aerobic base',
      evidence: `Resting heart rate averaged ${rhr30.toFixed(0)} bpm over ${rhr30n} days; fit adults are typically 55–65 bpm.`,
      target: '12 weeks of consistent Zone-2 work (3–4 × 40 min) usually lowers resting HR by 5–10 bpm.',
      refs: ['who2020'],
    });
  }
  if (hrv7 !== undefined && hrvBase !== undefined && hrvBaseN >= 20 && hrv7 < hrvBase * 0.8) {
    addFocus({
      id: 'hrv_recovery',
      title: 'Recovery strain — HRV is below your baseline',
      evidence: `Your 7-day average HRV is ${hrv7.toFixed(1)} ms, ${Math.round((1 - hrv7 / hrvBase) * 100)}% below your previous 60-day average of ${hrvBase.toFixed(1)} ms.`,
      target: 'Take a recovery week: cut hard sessions by 40%, prioritise 8 hours in bed, skip late alcohol and keep only easy walking or Zone-2.',
      refs: [],
    });
  }
  if (acwr !== undefined && acwr > 1.5) {
    addFocus({
      id: 'load_spike',
      title: 'Training load is spiking faster than you adapted',
      evidence: `Your 7-day active energy is ${acwr.toFixed(1)}× your 28-day average (acute:chronic workload ratio — over 1.5 is a common injury-risk zone).`,
      target: 'Hold weekly volume flat or cut 20% this week and progress by no more than 10% per week.',
      refs: [],
    });
  }
  if (bmiVal !== undefined && bmiVal >= 25) {
    addFocus({
      id: 'bmi',
      title: bmiVal >= 30 ? 'Body fat is in the obesity range' : 'Weight is above the healthy range',
      evidence: `BMI is ${bmiVal.toFixed(1)} (${bmiLabel(bmiVal)}) at ${latestWeight!.toFixed(1)} kg${heightCm ? ` and ${heightCm} cm` : ''}.`,
      target: 'A realistic 5–10% weight loss over 4–6 months improves blood pressure, glucose and fitness. Start with a 400–500 kcal/day deficit anchored by protein at every meal and 8,000+ steps.',
      refs: ['who2020'],
    });
  } else if (bodyFat !== undefined && ((sex === 'male' && bodyFat > 25) || (sex === 'female' && bodyFat > 35))) {
    addFocus({
      id: 'body_fat',
      title: 'Body fat percentage is elevated',
      evidence: `Body fat averaged ${bodyFat.toFixed(0)}% (healthy ranges: about 10–25% men, 20–35% women).`,
      target: 'Keep a protein-forward plate, add two strength sessions and aim for a 400–500 kcal daily deficit until body fat is in range.',
      refs: [],
    });
  }
  if (stand30 !== undefined && stand30n >= 5 && stand30 < 10) {
    addFocus({
      id: 'sedentary',
      title: 'Too many sitting hours',
      evidence: `You averaged ${stand30.toFixed(1)} stand-hours per day over ${stand30n} days (goal: 10+ hours of standing and moving).`,
      target: 'Set a 50-minute sit reminder; stand or walk for 3 minutes every hour.',
      refs: ['who2020'],
    });
  }
  if (daylight30 !== undefined && daylight30n >= 5 && daylight30 < 30) {
    addFocus({
      id: 'daylight',
      title: 'Very little daytime outdoor light',
      evidence: `You averaged ${Math.round(daylight30)} minutes of daylight per day over ${daylight30n} days; 30–60 minutes supports sleep timing and mood.`,
      target: '10 minutes outside within an hour of waking, plus a short walk after lunch.',
      refs: ['sleep'],
    });
  }
  if (audio30 !== undefined && (audio30 >= 80 || (audioReadings >= 20 && audioLoud / audioReadings > 0.1))) {
    addFocus({
      id: 'hearing',
      title: 'Noise exposure is in the hearing-risk range',
      evidence: `Environmental sound averaged ${audio30.toFixed(0)} dB over the last 30 days, with ${int(audioLoud)} of ${int(audioReadings)} readings at 80 dB or louder (WHO: keep exposure under 80 dB for no more than 40 h/week).`,
      target: 'Use the 60/60 rule: no more than 60% volume for 60 minutes at a time, and step away from loud environments or wear earplugs.',
      refs: ['hearing'],
    });
  }
  // ---------- pillars & score ----------
  const pillars: Pillar[] = [];

  // Activity
  {
    const parts: { s: number; w: number }[] = [];
    if (steps30 !== undefined) parts.push({ s: pw(steps30, [[2500, 5], [5000, 50], [8000, 88], [10000, 100]]), w: 0.4 });
    if (exWeek !== undefined) parts.push({ s: pw(exWeek, [[0, 0], [75, 40], [150, 82], [300, 100]]), w: 0.35 });
    if (strengthWeek !== undefined) parts.push({ s: pw(strengthWeek, [[0, 0], [1, 55], [2, 100]]), w: 0.25 });
    if (parts.length) {
      const tw = sum(parts.map((p) => p.w));
      const sc = sum(parts.map((p) => p.s * p.w)) / tw;
      pillars.push({
        id: 'activity',
        label: 'Activity',
        score: Math.round(clamp(sc)),
        weight: 25,
        note: [
          steps30 !== undefined ? `${int(steps30)} steps/day` : null,
          exWeek !== undefined ? `${Math.round(exWeek)} exercise min/wk` : null,
          strengthWeek !== undefined ? `${strengthWeek.toFixed(1)} strength/wk` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      });
    }
  }

  // Sleep
  {
    const parts: { s: number; w: number }[] = [];
    if (sleep30 !== undefined && sleep30n >= 3) parts.push({ s: pw(sleep30, [[300, 15], [360, 55], [420, 95], [480, 100], [570, 85]]), w: 0.5 });
    if (sleepSd !== undefined) parts.push({ s: pw(sleepSd, [[20, 100], [45, 80], [75, 50], [120, 15]]), w: 0.25 });
    if (sleepEff30 !== undefined && sleepEffN >= 3) parts.push({ s: pw(sleepEff30 * 100, [[60, 10], [75, 45], [85, 80], [92, 100]]), w: 0.25 });
    if (parts.length) {
      const tw = sum(parts.map((p) => p.w));
      const sc = sum(parts.map((p) => p.s * p.w)) / tw;
      pillars.push({
        id: 'sleep',
        label: 'Sleep',
        score: Math.round(clamp(sc)),
        weight: 25,
        note: [
          sleep30 !== undefined ? `${(sleep30 / 60).toFixed(1)} h/night` : null,
          sleepSd !== undefined ? `±${Math.round(sleepSd)} min bedtime` : null,
          sleepEff30 !== undefined ? `${(sleepEff30 * 100).toFixed(0)}% efficiency` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      });
    }
  }

  // Recovery
  {
    const parts: { s: number; w: number }[] = [];
    if (rhr30 !== undefined && rhr30n >= 3) parts.push({ s: pw(rhr30, [[50, 100], [60, 90], [70, 70], [85, 35], [100, 5]]), w: 0.45 });
    if (hrv7 !== undefined && hrvBase !== undefined && hrvBaseN >= 14) {
      const ratio = hrv7 / hrvBase;
      parts.push({ s: pw(ratio, [[0.6, 10], [0.8, 55], [0.95, 90], [1.05, 100]]), w: 0.35 });
    }
    if (acwr !== undefined) parts.push({ s: pw(acwr, [[0.6, 55], [0.85, 95], [1.2, 100], [1.5, 65], [1.8, 20]]), w: 0.2 });
    if (parts.length) {
      const tw = sum(parts.map((p) => p.w));
      const sc = sum(parts.map((p) => p.s * p.w)) / tw;
      pillars.push({
        id: 'recovery',
        label: 'Recovery',
        score: Math.round(clamp(sc)),
        weight: 20,
        note: [
          rhr30 !== undefined ? `resting HR ${rhr30.toFixed(0)} bpm` : null,
          hrv7 !== undefined && hrvBase !== undefined ? `HRV ${Math.round((hrv7 / hrvBase - 1) * 100) >= 0 ? '+' : ''}${Math.round((hrv7 / hrvBase - 1) * 100)}% vs baseline` : null,
          acwr !== undefined ? `load ${acwr.toFixed(1)}×` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      });
    }
  }

  // Cardio fitness
  if (vo2Pct !== undefined) {
    pillars.push({ id: 'cardio', label: 'Cardio fitness', score: Math.round(clamp(vo2Pct)), weight: 20, note: `VO₂max ${vo2Latest!.toFixed(1)} · ${ordinal(vo2Pct)} percentile` });
  }

  // Body
  {
    const parts: { s: number; w: number }[] = [];
    if (bmiVal !== undefined) {
      parts.push({
        s: pw(bmiVal, [[17, 45], [18.5, 100], [24.9, 100], [27.5, 72], [30, 50], [35, 25], [40, 8]]),
        w: 0.7,
      });
    }
    if (bodyFat !== undefined && (sex === 'male' || sex === 'female')) {
      parts.push(
        sex === 'male'
          ? { s: pw(bodyFat, [[10, 100], [18, 95], [22, 78], [28, 48], [35, 18]]), w: 0.3 }
          : { s: pw(bodyFat, [[18, 100], [26, 95], [32, 80], [38, 48], [45, 18]]), w: 0.3 },
      );
    }
    if (parts.length) {
      const tw = sum(parts.map((p) => p.w));
      const sc = sum(parts.map((p) => p.s * p.w)) / tw;
      pillars.push({
        id: 'body',
        label: 'Body',
        score: Math.round(clamp(sc)),
        weight: 10,
        note: bmiVal !== undefined ? `BMI ${bmiVal.toFixed(1)} · ${bmiLabel(bmiVal)}` : `body fat ${bodyFat!.toFixed(0)}%`,
      });
    }
  }

  const tw = sum(pillars.map((p) => p.weight));
  const score = tw > 0 ? Math.round(sum(pillars.map((p) => p.score * p.weight)) / tw) : 0;
  const scoreLabel = score >= 80 ? 'Optimal' : score >= 65 ? 'Good' : score >= 50 ? 'Needs work' : 'Priority';

  // ---------- weekly action plan ----------
  const actions: ActionItem[] = [];
  const addAction = (a: ActionItem) => actions.push(a);

  const redFlags = findings.filter((f) => f.severity === 'urgent' || f.severity === 'discuss');
  if (redFlags.length) {
    addAction({
      id: 'book-checkup',
      kind: 'medical',
      title: redFlags.some((f) => f.severity === 'urgent') ? 'Book a doctor visit this month' : 'Put a doctor check-up on the calendar',
      detail: `Bring the FitBeast report (or your export). Mention: ${redFlags
        .slice(0, 3)
        .map((f) => f.title.toLowerCase())
        .join('; ')}. Ask specifically about the tests each finding suggests — most are simple (ECG, bloods, home BP log, sleep study).`,
      why: 'Wearables are good at spotting patterns; only a clinician can diagnose.',
      refs: Array.from(new Set(redFlags.flatMap((f) => f.refs))).slice(0, 3),
    });
  }
  if (findings.some((f) => f.id === 'breathing_disturbances')) {
    addAction({
      id: 'sleep-study',
      kind: 'medical',
      title: 'Ask about a home sleep apnea test',
      detail: 'Say: "My watch shows breathing disturbances averaging ≥10 events/hour on most nights — I would like to be assessed for sleep apnea." A home sleep test is cheap, done in one night and usually covered by insurance.',
      why: 'Untreated moderate-to-severe sleep apnea raises blood pressure, stroke and heart-attack risk — and treatment works.',
      refs: ['sanf', 'osa'],
    });
  }
  if (findings.some((f) => f.id === 'irregular_rhythm' || f.id === 'afib_burden')) {
    addAction({
      id: 'afib-workup',
      kind: 'medical',
      title: 'Ask for an ECG + rhythm check',
      detail: 'Show the date of each irregular-rhythm notification. A 12-lead ECG is quick; if it is normal, ask about a 24–48 h Holter or a 7–14 day patch monitor when symptoms come and go.',
      why: 'Earlier diagnosis of atrial fibrillation means earlier stroke prevention.',
      refs: ['afib'],
    });
  }
  if (exWeek === undefined || exWeek < 150) {
    const need = exWeek === undefined ? 150 : Math.max(30, Math.round((150 - exWeek) / 10) * 10);
    addAction({
      id: 'zone2',
      kind: 'cardio',
      title: `Add ${need} min/week of Zone-2 cardio`,
      detail: `${Math.max(2, Math.round(need / 40))} × 40-minute easy sessions this week — brisk walk, jog or cycle at a pace where you can hold a conversation but not sing (about 60–70% of max heart rate). Spread them across the week; 10-minute blocks count double-double if needed.`,
      why: '150 min/week of moderate aerobic activity is the threshold where cardiovascular mortality, blood pressure and mood measurably improve.',
      refs: ['who2020', 'aha'],
    });
  } else if (vo2Pct !== undefined && vo2Pct < 50) {
    addAction({
      id: 'intervals',
      kind: 'cardio',
      title: 'Add one interval session to raise VO₂max',
      detail: 'After a 10-minute warm-up: 6 × 2 minutes hard (8/10 effort) with 2 minutes easy between, then 10 minutes easy. Keep your usual easy sessions.',
      why: 'VO₂max is highly trainable — intervals plus a Zone-2 base typically add 10–15% in 8–12 weeks.',
      refs: ['friend', 'crf'],
    });
  }
  if (strengthWeek === undefined || strengthWeek < 2) {
    addAction({
      id: 'strength2',
      kind: 'strength',
      title: 'Two 30-minute strength sessions',
      detail: 'Full-body, 2–3 sets of 8–12 reps: goblet squat, Romanian deadlift or hip hinge, push-up or press, row or pull-up, and a loaded carry. Add a rep or a little weight each week.',
      why: 'Muscle-strengthening on 2+ days per week protects bone density, joints, glucose control and independence as you age.',
      refs: ['who2020'],
    });
  }
  if (steps30 !== undefined && steps30 < 8000) {
    addAction({
      id: 'steps',
      kind: 'steps',
      title: `Walk ${int(Math.max(1500, Math.min(4000, Math.ceil((8000 - steps30) / 500) * 500)))} extra steps a day`,
      detail: 'Two 10-minute brisk walks after lunch and after dinner (about 1,000–1,200 steps each) close most of the gap — and both blunt post-meal blood-sugar spikes.',
      why: 'Mortality risk falls steeply from ~4,000 to ~8,000 steps/day; consistency matters more than one long walk.',
      refs: ['steps'],
    });
  }
  if (sleep30 !== undefined && sleep30 < 420) {
    addAction({
      id: 'sleep-earlier',
      kind: 'sleep',
      title: `Get to bed ~${Math.max(20, Math.round((450 - sleep30) / 5) * 5)} min earlier`,
      detail: 'Set a wind-down alarm 45 minutes before lights-out: screens away, room cool and dark, no caffeine after 2 pm. Aim for 7.5 hours of sleep and keep your wake time fixed.',
      why: 'Habitual sleep under 7 hours raises appetite, blood pressure and insulin resistance; 7–9 hours is the adult recommendation.',
      refs: ['sleep'],
    });
  } else if (sleepSd !== undefined && sleepSd > 45) {
    addAction({
      id: 'sleep-anchor',
      kind: 'sleep',
      title: 'Anchor your sleep window',
      detail: 'Pick a fixed wake time you can hit 7 days a week (±30 min) and set a wind-down alarm 45 min before bed. A regular schedule is one of the strongest sleep-quality levers.',
      why: 'Bedtime variability above ~45 minutes is linked to worse sleep efficiency and cardiometabolic risk.',
      refs: ['sleep'],
    });
  }
  if (findings.some((f) => ['bp_stage2', 'bp_elevated', 'glucose_high', 'glucose_watch'].includes(f.id)) || (bmiVal !== undefined && bmiVal >= 25)) {
    addAction({
      id: 'plate-walks',
      kind: 'nutrition',
      title: 'Plate rule + 10-minute post-meal walks',
      detail: 'Half the plate vegetables, a quarter protein, a quarter whole carbs. Cut sugary drinks entirely. Walk 10 minutes after your largest meal.',
      why: 'This combination lowers blood pressure and post-meal glucose within days and supports 5–10% weight loss over months.',
      refs: ['bp', 'glucose'],
    });
  }
  if ((hrv7 !== undefined && hrvBase !== undefined && hrv7 < hrvBase * 0.8) || findings.some((f) => f.id === 'resting_hr_rise')) {
    addAction({
      id: 'recovery-week',
      kind: 'recovery',
      title: 'Schedule a recovery week',
      detail: 'Cut hard sessions by 40%, keep only easy Zone-2 or walking, sleep 8 hours, skip late alcohol. Re-evaluate resting HR and HRV after 5–7 days.',
      why: 'A resting-HR rise or HRV drop below 80% of baseline usually means load or illness is outpacing recovery.',
      refs: [],
    });
  }
  if (daylight30 !== undefined && daylight30 < 30) {
    addAction({
      id: 'morning-light',
      kind: 'light',
      title: '10 minutes of morning light',
      detail: 'Step outside within an hour of waking (no sunglasses for that part) and take a 10-minute walk after lunch.',
      why: 'Morning light anchors your circadian clock, making it easier to fall asleep at a consistent time.',
      refs: ['sleep'],
    });
  }
  if (audio30 !== undefined && (audio30 >= 80 || (audioReadings >= 20 && audioLoud / audioReadings > 0.1))) {
    addAction({
      id: 'hearing-6060',
      kind: 'hearing',
      title: 'Follow the 60/60 hearing rule',
      detail: 'Keep headphones at ≤60% volume for ≤60 minutes at a time; in loud venues use earplugs. Check your headphone audio levels in the Health app weekly.',
      why: 'Noise-induced hearing loss is permanent — WHO recommends keeping weekly exposure below 80 dB for 40 hours.',
      refs: ['hearing'],
    });
  }
  if (!actions.length) {
    addAction({
      id: 'maintain',
      kind: 'cardio',
      title: 'Maintain your routine and keep watching the trend',
      detail: 'You are meeting the key health targets in your data. Re-import an export monthly to keep the trend alive; keep 150+ min of cardio, 2 strength sessions and 7–9 h of sleep per night.',
      why: 'Consistency compounds — most of the benefit is staying in the healthy band over years.',
      refs: ['who2020'],
    });
  }

  // ---------- summary ----------
  const focusTop = focuses.slice(0, 3).map((f) => f.title.toLowerCase());
  const summary = `${score}/100 — ${scoreLabel}. ${
    redFlags.length
      ? `${redFlags.length} medical pattern${redFlags.length > 1 ? 's' : ''} worth discussing with a doctor: ${redFlags
          .slice(0, 3)
          .map((f) => f.title.toLowerCase())
          .join('; ')}.`
      : 'No doctor-level flags in this data — keep it that way.'
  }${focusTop.length ? ` Biggest levers: ${focusTop.join('; ')}.` : ''}`;

  return {
    anchorDay: anchor,
    generatedAt,
    score,
    scoreLabel,
    pillars,
    findings,
    focus: focuses,
    actions: actions.slice(0, 7),
    summary,
    stats: { days: entries.length, firstDay, lastDay: anchor, ageYears: age },
  };
}

function lowerWording(low: number): string {
  return low >= 2
    ? 'Repeated readings below 70 mg/dL (hypoglycemia) need a medication and meal-timing review with your doctor — treat a reading under 54 mg/dL immediately with fast sugar and recheck in 15 minutes.'
    : 'One reading below 70 mg/dL can be a sensor lag or a missed meal; recheck if you feel shaky, sweaty or light-headed, and keep fast sugar on hand. Mention repeated lows to your doctor.';
}
