// Storage layer: local IndexedDB (no account, nothing leaves the device) or Supabase cloud
// (auth + Postgres with row-level security). Both expose the same small interface.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { DayMetrics, ImportMeta, Profile, Report } from './types';

export interface StoredData {
  profile: Profile;
  days: Record<string, DayMetrics>;
  imports: ImportMeta[];
  updatedAt?: string;
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

const CFG_KEY = 'fitbeast:supabase';

export function getSupabaseConfig(): SupabaseConfig | null {
  try {
    const raw = localStorage.getItem(CFG_KEY);
    if (raw) {
      const c = JSON.parse(raw) as SupabaseConfig;
      if (c.url && c.anonKey) return c;
    }
  } catch {
    /* ignore */
  }
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_SUPABASE_URL;
  const envKey = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_SUPABASE_ANON_KEY;
  if (envUrl && envKey) return { url: envUrl, anonKey: envKey };
  return null;
}

export function setSupabaseConfig(cfg: SupabaseConfig | null) {
  if (cfg) localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  else localStorage.removeItem(CFG_KEY);
  client = null;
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
  const { data: prof } = await sb.from('profiles').select('sex, birth_date, height_cm').eq('id', userId).maybeSingle();
  const { data: imps } = await sb
    .from('health_imports')
    .select('id, imported_at, source_file, file_bytes, record_count, day_count, first_day, last_day, app_version')
    .eq('user_id', userId)
    .order('imported_at', { ascending: false })
    .limit(20);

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

export async function saveImportCloud(
  sb: SupabaseClient,
  userId: string,
  importedDays: Record<string, DayMetrics>,
  profile: Profile,
  meta: ImportMeta,
  report?: Report,
): Promise<void> {
  await saveProfileCloud(sb, userId, profile);

  const { error: e1 } = await sb.from('health_imports').insert({
    user_id: userId,
    source_file: meta.fileName,
    file_bytes: meta.fileBytes,
    record_count: meta.recordCount,
    day_count: meta.dayCount,
    first_day: meta.firstDay ?? null,
    last_day: meta.lastDay ?? null,
    app_version: meta.appVersion,
  });
  if (e1) throw e1;

  const rows = Object.entries(importedDays).map(([day, metrics]) => ({ user_id: userId, day, metrics, updated_at: new Date().toISOString() }));
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await sb.from('daily_metrics').upsert(rows.slice(i, i + CHUNK), { onConflict: 'user_id,day' });
    if (error) throw error;
  }

  if (report) {
    const { error } = await sb.from('reports').insert({
      user_id: userId,
      generated_at: report.generatedAt,
      score: report.score,
      payload: report,
    });
    if (error) {
      // Non-fatal: the report is recomputed client-side from daily_metrics anyway.
      console.warn('report snapshot not stored:', error.message);
    }
  }
}

export async function clearCloud(sb: SupabaseClient, userId: string): Promise<void> {
  for (const table of ['daily_metrics', 'health_imports', 'reports']) {
    const { error } = await sb.from(table).delete().eq('user_id', userId);
    if (error) throw error;
  }
}
