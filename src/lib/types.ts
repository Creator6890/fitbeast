// Core data shapes shared by parser, engine, storage and UI.

export interface WorkoutSummary {
  type: string; // stripped HKWorkoutActivityType, e.g. "Running"
  min: number; // duration in minutes
  kcal?: number;
  km?: number;
}

export interface DayMetrics {
  // Additive daily totals
  steps?: number;
  activeKcal?: number;
  basalKcal?: number;
  distanceKm?: number;
  flights?: number;
  exerciseMin?: number;
  standMin?: number;
  stoodHours?: number;
  daylightMin?: number;
  falls?: number;

  // Heart
  hrAvg?: number;
  hrMin?: number;
  hrMax?: number;
  hrCount?: number;
  restingHr?: number;
  recoveryPct?: number; // WHOOP recovery 0–100 (other sources don't record it)
  hrvAvg?: number;
  hrvCount?: number;
  walkingHr?: number;
  hrRecovery?: number;

  // Cardio fitness & respiration
  vo2max?: number;
  spo2Avg?: number;
  spo2Min?: number;
  spo2LowCount?: number; // readings < 90%
  spo2Count?: number;
  respRate?: number;
  breathingDisturbances?: number; // events/hour, Apple Sleep Apnea metric
  wristTempC?: number;

  // Body
  weightKg?: number;
  bodyFatPct?: number;
  leanMassKg?: number;
  heightCm?: number;
  waistCm?: number;
  glucoseAvg?: number;
  glucoseMax?: number;
  glucoseMin?: number;
  glucoseCount?: number;
  glucoseHighCount?: number; // >= 180 mg/dL
  glucoseVeryHighCount?: number; // >= 250 mg/dL
  glucoseLowCount?: number; // < 70 mg/dL
  systolic?: number;
  diastolic?: number;
  bpCount?: number;

  // Mobility / gait
  walkingSteadiness?: number; // 0-100
  walkingSpeed?: number; // km/h
  stepLengthCm?: number;
  asymmetryPct?: number;
  doubleSupportPct?: number;

  // Environment / hearing
  audioEnvDb?: number;
  audioEnvMaxDb?: number;
  audioLoudCount?: number; // readings >= 80 dB
  audioCount?: number;
  headphoneDb?: number;
  headphoneLoudCount?: number;

  // Sleep (main night attributed to wake day)
  sleepAsleepMin?: number;
  sleepInBedMin?: number;
  sleepDeepMin?: number;
  sleepCoreMin?: number;
  sleepRemMin?: number;
  sleepAwakeMin?: number;
  sleepStartMin?: number; // minutes from wake-day midnight, negative = previous evening
  sleepEndMin?: number;
  napMin?: number;

  // Clinical event notifications
  highHrEvents?: number;
  lowHrEvents?: number;
  irregularRhythmEvents?: number;
  afibEvents?: number;
  afibBurden?: number; // % of time in AFib (AFib History)
  headphoneEvents?: number;

  workouts?: WorkoutSummary[];
}

export interface Profile {
  sex?: 'male' | 'female' | 'other';
  birthDate?: string; // YYYY-MM-DD
  heightCm?: number;
  updatedAt?: string;
}

export interface ImportMeta {
  id?: string;
  importedAt: string;
  fileName: string;
  fileBytes: number;
  recordCount: number;
  skippedCount: number;
  dayCount: number;
  firstDay?: string;
  lastDay?: string;
  appVersion: string;
  source?: SourceKind;
}

/** Wearable data sources FitBeast can ingest. */
export type SourceKind = 'apple' | 'whoop' | 'fitbit';

export const SOURCE_LABELS: Record<SourceKind, string> = {
  apple: 'Apple Health',
  whoop: 'WHOOP',
  fitbit: 'Fitbit',
};

/** A file held in memory while a WHOOP / Fitbit / ZIP import is parsed. */
export interface VirtualFile {
  name: string;
  bytes: Uint8Array;
}

/** Result of parsing a WHOOP or Fitbit export into the shared per-day model. */
export interface SourceParseResult {
  days: Record<string, DayMetrics>;
  stats: { records: number; parsed: number; skipped: number; workouts: number; days: number; firstDay?: string; lastDay?: string };
  warnings: string[];
  filesUsed: string[];
}

/** Per-source daily rollups kept locally so the merged view can be rebuilt deterministically. */
export interface SourceEntry {
  kind: SourceKind;
  importedAt: string;
  fileName: string;
  bytes: number;
  recordCount: number;
  dayCount: number;
  firstDay?: string;
  lastDay?: string;
  workouts: number;
  days: Record<string, DayMetrics>;
}

export interface ParseStats {
  records: number;
  parsed: number;
  skipped: number;
  workouts: number;
  days: number;
  firstDay?: string;
  lastDay?: string;
  bytes: number;
}

export interface ParseResult {
  days: Record<string, DayMetrics>;
  profile: Profile;
  stats: ParseStats;
  warnings: string[];
}

export type Severity = 'urgent' | 'discuss' | 'watch';

export interface Finding {
  id: string;
  severity: Severity;
  title: string;
  evidence: string;
  guidance: string;
  refs: string[];
  category: 'heart' | 'sleep' | 'metabolic' | 'body' | 'fitness' | 'environment' | 'mobility';
}

export interface FocusArea {
  id: string;
  title: string;
  evidence: string;
  target: string;
  refs: string[];
}

export interface ActionItem {
  id: string;
  title: string;
  detail: string;
  why: string;
  refs: string[];
  kind: 'cardio' | 'strength' | 'sleep' | 'nutrition' | 'recovery' | 'light' | 'hearing' | 'medical' | 'steps';
}

export interface Pillar {
  id: string;
  label: string;
  score: number; // 0-100
  weight: number;
  note: string;
}

export interface Report {
  anchorDay: string;
  generatedAt: string;
  score: number;
  scoreLabel: string;
  pillars: Pillar[];
  findings: Finding[];
  focus: FocusArea[];
  actions: ActionItem[];
  summary: string;
  stats: {
    days: number;
    firstDay: string;
    lastDay: string;
    ageYears?: number;
  };
}
