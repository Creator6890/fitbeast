// Storage layer: local IndexedDB (no account, nothing leaves the device) or Supabase cloud
// (auth + Postgres with row-level security). The local store doubles as an offline mirror and
// as the outbox for cloud writes that fail while offline.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { DayMetrics, ImportMeta, Profile, Report, SourceEntry, SourceKind } from './types';

export interface StoredData {
  profile: Profile;
  days: Record<string, DayMetrics>;
  imports: ImportMeta[];
  /** Per-source daily rollups (Apple / WHOOP / Fitbit). `days` is always their merge. */
  sources?: Partial<Record<SourceKind, SourceEntry>>;
  /** Account this local mirror belongs to (undefined = anonymous local-mode data). */
  owner?: string;
  updatedAt?: string;
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

const CFG_KEY = 'fitbeast:supabase';
const ENV_URL = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_SUPABASE_URL;
const ENV_KEY = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_SUPABASE_ANON_KEY;

function readOverride(): SupabaseConfig | null | 'off' {
  try {
    const raw = localStorage.getItem(CFG_KEY);
    if (!raw) return null;
    if (raw === 'off') return 'off';
    const c = JSON.parse(raw) as SupabaseConfig;
    if (c && c.url && c.anonKey) return c;
  } catch {
    /* ignore */
  }
  return null;
}

export function getSupabaseConfig(): SupabaseConfig | null {
  const o = readOverride();
  if (o === 'off') return null;
  if (o) return o;
  if (ENV_URL && ENV_KEY) return { url: ENV_URL, anonKey: ENV_KEY };
  return null;
}

/** True when the connection comes from build-time env (the app ships pre-connected). */
export function isConfigFromEnv(): boolean {
  return readOverride() === null && !!ENV_URL && !!ENV_KEY;
}

export function setSupabaseConfig(cfg: SupabaseConfig | null) {
  // 'off' (rather than removing the key) also disables a build-time env connection.
  localStorage.setItem(CFG_KEY, cfg ? JSON.stringify(cfg) : 'off');
  client = null;
  clientKey = '';
}

let client: SupabaseClient | null = null;
let clientKey = '';
export function getSupabase(): SupabaseClient | null {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;
  const k = cfg.url + '|' + cfg.anonKey;
  if (!client || clientKey !== k) {
    client = createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    clientKey = k;
  }
  return client;
}

export function uid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* fall through */
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ---------- local IndexedDB ----------
const DB_NAME = 'fitbeast';
const STORE = 'kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGet<T>(key: string): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error);
      }),
  );
}

function idbSet(key: string, value: unknown): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      }),
  );
}

function idbDel(key: string): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      }),
  );
}

const EMPTY: StoredData = { profile: {}, days: {}, imports: [] };
const LOCAL_KEY = 'data';

export async function loadLocal(): Promise<StoredData> {
  const d = await idbGet<StoredData>(LOCAL_KEY);
  return d ? { ...EMPTY, ...d } : { ...EMPTY };
}

export async function saveLocal(data: StoredData): Promise<void> {
  data.updatedAt = new Date().toISOString();
  await idbSet(LOCAL_KEY, data);
}

export async function clearLocal(): Promise<void> {
  await idbDel(LOCAL_KEY);
}

// ---------- cloud (Supabase) ----------
const CHUNK = 250; // rows per daily_metrics upsert request

export async function loadCloud(sb: SupabaseClient, userId: string): Promise<StoredData> {
  const { data: prof, error: pe } = await sb.from('profiles').select('sex, birth_date, height_cm').eq('id', userId).maybeSingle();
  if (pe) throw pe;
  const { data: imps, error: ie } = await sb
    .from('health_imports')
    .select('id, imported_at, source_file, file_bytes, record_count, day_count, first_day, last_day, app_version')
    .eq('user_id', userId)
    .order('imported_at', { ascending: false })
    .limit(20);
  if (ie) throw ie;

  const days: Record<string, DayMetrics> = {};
  let from = 0;
  for (;;) {
    const { data, error } = await sb.from('daily_metrics').select('day, metrics').eq('user_id', userId).order('day').range(from, from + 999);
    if (error) throw error;
    if (!data || !data.length) break;
    for (const row of data) days[row.day as string] = row.metrics as DayMetrics;
    if (data.length < 1000) break;
    from += 1000;
  }

  return {
    profile: prof
      ? {
          sex: (prof.sex as Profile['sex']) || undefined,
          birthDate: prof.birth_date || undefined,
          heightCm: prof.height_cm ?? undefined,
        }
      : {},
    days,
    imports: (imps || []).map((r) => ({
      id: r.id,
      importedAt: r.imported_at,
      fileName: r.source_file || 'export.xml',
      fileBytes: Number(r.file_bytes || 0),
      recordCount: r.record_count || 0,
      skippedCount: 0,
      dayCount: r.day_count || 0,
      firstDay: r.first_day || undefined,
      lastDay: r.last_day || undefined,
      appVersion: r.app_version || '',
    })),
  };
}

export async function saveProfileCloud(sb: SupabaseClient, userId: string, p: Profile): Promise<void> {
  const { error } = await sb.from('profiles').upsert(
    {
      id: userId,
      sex: p.sex ?? null,
      birth_date: p.birthDate ?? null,
      height_cm: p.heightCm ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' },
  );
  if (error) throw error;
}

async function upsertDaysCloud(sb: SupabaseClient, userId: string, days: Record<string, DayMetrics>): Promise<void> {
  const rows = Object.entries(days).map(([day, metrics]) => ({ user_id: userId, day, metrics, updated_at: new Date().toISOString() }));
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await sb.from('daily_metrics').upsert(rows.slice(i, i + CHUNK), { onConflict: 'user_id,day' });
    if (error) throw error;
  }
}

/** Import rows are inserted idempotently (client-generated uuid) so retries never duplicate history. */
async function insertImportsCloud(sb: SupabaseClient, userId: string, metas: ImportMeta[]): Promise<void> {
  if (!metas.length) return;
  const rows = metas.map((m) => ({
    id: m.id ?? uid(),
    user_id: userId,
    imported_at: m.importedAt,
    source_file: m.fileName,
    file_bytes: m.fileBytes,
    record_count: m.recordCount,
    day_count: m.dayCount,
    first_day: m.firstDay ?? null,
    last_day: m.lastDay ?? null,
    app_version: m.appVersion,
  }));
  const { error } = await sb.from('health_imports').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw error;
}

type ReportRow = { id?: string; generatedAt: string; score: number; payload: Report };

async function insertReportsCloud(sb: SupabaseClient, userId: string, reps: ReportRow[]): Promise<void> {
  if (!reps.length) return;
  const rows = reps.map((r) => ({ id: r.id ?? uid(), user_id: userId, generated_at: r.generatedAt, score: r.score, payload: r.payload }));
  const { error } = await sb.from('reports').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
  if (error) console.warn('report snapshot not stored:', error.message); // non-fatal: recomputed client-side
}

export async function saveImportCloud(
  sb: SupabaseClient,
  userId: string,
  importedDays: Record<string, DayMetrics>,
  profile: Profile,
  meta: ImportMeta,
  report?: Report,
): Promise<void> {
  await saveProfileCloud(sb, userId, profile);
  await upsertDaysCloud(sb, userId, importedDays);
  await insertImportsCloud(sb, userId, [meta]);
  if (report) await insertReportsCloud(sb, userId, [{ generatedAt: report.generatedAt, score: report.score, payload: report }]);
}

export async function clearCloud(sb: SupabaseClient, userId: string): Promise<void> {
  for (const table of ['daily_metrics', 'health_imports', 'reports']) {
    const { error } = await sb.from(table).delete().eq('user_id', userId);
    if (error) throw error;
  }
}

/** Deletes the signed-in auth user; every health row cascades with it. */
export async function deleteAccountCloud(sb: SupabaseClient): Promise<void> {
  const { error } = await sb.rpc('delete_my_account');
  if (error) throw error;
}

// ---------- outbox (cloud writes that failed while offline) ----------
export interface Outbox {
  days: Record<string, DayMetrics>;
  profile?: Profile;
  imports: ImportMeta[];
  reports: { id: string; generatedAt: string; score: number; payload: Report }[];
  updatedAt: string;
}

const OUTBOX_KEY = 'outbox';

export async function loadOutbox(): Promise<Outbox | null> {
  try {
    const o = await idbGet<Outbox>(OUTBOX_KEY);
    return o ?? null;
  } catch {
    return null;
  }
}

export function outboxChanges(o: Outbox | null): number {
  if (!o) return 0;
  return Object.keys(o.days).length + o.imports.length + (o.profile ? 1 : 0);
}

export async function queueOutbox(patch: {
  days?: Record<string, DayMetrics>;
  profile?: Profile;
  importMeta?: ImportMeta;
  report?: Report;
}): Promise<Outbox> {
  const cur: Outbox = (await loadOutbox()) ?? { days: {}, imports: [], reports: [], updatedAt: '' };
  if (patch.days) cur.days = { ...cur.days, ...patch.days };
  if (patch.profile) cur.profile = patch.profile;
  if (patch.importMeta) {
    const meta = { ...patch.importMeta, id: patch.importMeta.id ?? uid() };
    cur.imports = [meta, ...cur.imports.filter((i) => i.id !== meta.id)].slice(0, 50);
  }
  if (patch.report) {
    cur.reports = [{ id: uid(), generatedAt: patch.report.generatedAt, score: patch.report.score, payload: patch.report }, ...cur.reports].slice(0, 10);
  }
  cur.updatedAt = new Date().toISOString();
  await idbSet(OUTBOX_KEY, cur);
  return cur;
}

export async function clearOutbox(): Promise<void> {
  await idbDel(OUTBOX_KEY);
}

/** Pushes queued changes to the cloud and clears the outbox. Throws (and keeps the outbox) on failure. */
export async function flushOutbox(sb: SupabaseClient, userId: string): Promise<{ days: number; imports: number } | null> {
  const o = await loadOutbox();
  if (!o || outboxChanges(o) === 0) {
    if (o) await clearOutbox();
    return null;
  }
  if (o.profile) await saveProfileCloud(sb, userId, o.profile);
  await upsertDaysCloud(sb, userId, o.days);
  await insertImportsCloud(sb, userId, o.imports);
  await insertReportsCloud(sb, userId, o.reports);
  await clearOutbox();
  return { days: Object.keys(o.days).length, imports: o.imports.length };
}
