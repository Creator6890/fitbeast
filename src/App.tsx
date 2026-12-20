import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import { analyze } from './lib/engine';
import type { DayMetrics, ImportMeta, Profile, Report } from './lib/types';
import {
  clearCloud,
  clearLocal,
  clearOutbox,
  deleteAccountCloud,
  flushOutbox,
  getSupabase,
  getSupabaseConfig,
  loadCloud,
  loadLocal,
  loadOutbox,
  outboxChanges,
  queueOutbox,
  saveImportCloud,
  saveLocal,
  saveProfileCloud,
  setSupabaseConfig,
  uid,
  type StoredData,
  type SupabaseConfig,
} from './lib/store';
import type { IngestResult } from './lib/ingest';
import { applyImport, changedDays } from './lib/merge';
import Overview from './components/Overview';
import Trends from './components/Trends';
import PlanView from './components/PlanView';
import DataView from './components/DataView';
import CalendarView from './components/CalendarView';
import SettingsView from './components/SettingsView';
import AccountView, { type AccountMode, type AccountSyncInfo, type AuthReply } from './components/AccountView';
import ImportDrop from './components/ImportDrop';

const APP_VERSION = '1.3.0';
const EMPTY: StoredData = { profile: {}, days: {}, imports: [] };

export interface ImportState {
  busy: boolean;
  progress: number;
  total: number;
  fileName?: string;
  note?: string;
  error?: string | null;
}

type Tab = 'overview' | 'calendar' | 'trends' | 'plan' | 'data';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'trends', label: 'Trends' },
  { id: 'plan', label: 'Plan' },
  { id: 'data', label: 'Data' },
];

// Bottom tab-bar icons (phone layout).
const NAV_ICONS: Record<Tab, ReactNode> = {
  overview: (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="13.5" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="3" y="13.5" width="7.5" height="7.5" rx="2" />
      <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" />
    </svg>
  ),
  calendar: (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
      <circle cx="8" cy="13.6" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="13.6" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="16" cy="13.6" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="8" cy="17" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="17" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  ),
  trends: (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 17.5 9 11l4 3.5 8-9" />
      <path d="M15.5 5.5H21V11" />
    </svg>
  ),
  plan: (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 11.5l3 3L21.5 5" />
      <path d="M20.5 12v6.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2H14" />
    </svg>
  ),
  data: (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <ellipse cx="12" cy="5.5" rx="8" ry="3" />
      <path d="M4 5.5v13c0 1.65 3.58 3 8 3s8-1.35 8-3v-13" />
      <path d="M4 12c0 1.65 3.58 3 8 3s8-1.35 8-3" />
    </svg>
  ),
};

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

function synthImportMeta(local: StoredData, days: Record<string, DayMetrics>, fileName?: string): ImportMeta {
  const keys = Object.keys(days).sort();
  const li = local.imports[0];
  return {
    id: uid(),
    importedAt: new Date().toISOString(),
    fileName: fileName ?? li?.fileName ?? 'local-days.xml',
    fileBytes: li?.fileBytes ?? 0,
    recordCount: li?.recordCount ?? 0,
    skippedCount: 0,
    dayCount: keys.length,
    firstDay: keys[0],
    lastDay: keys[keys.length - 1],
    appVersion: APP_VERSION,
  };
}

function friendlyAuthError(message: string): AuthReply {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return { ok: false, message: "That email and password don't match. Check them, or use “Forgot password?”." };
  if (m.includes('email not confirmed')) return { ok: false, message: 'Confirm your email first — check your inbox (you can resend below).', confirmationPending: true };
  if (m.includes('already registered') || m.includes('already been registered')) return { ok: false, message: 'That email already has an account. Sign in instead.' };
  if (m.includes('rate limit') || m.includes('too many')) return { ok: false, message: 'Too many attempts — wait a minute and try again.' };
  if (m.includes('password should be')) return { ok: false, message: 'Password must be at least 6 characters.' };
  if (m.includes('failed to fetch') || m.includes('networkerror')) return { ok: false, message: "Couldn't reach the server. Check your connection and try again." };
  return { ok: false, message };
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [config, setConfigState] = useState<SupabaseConfig | null>(getSupabaseConfig());
  const [data, setData] = useState<StoredData>(EMPTY);
  const [mode, setMode] = useState<'local' | 'cloud'>('local');
  const [user, setUser] = useState<User | null>(null);
  const [view, setView] = useState<string>('overview');
  const [showSettings, setShowSettings] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [accountMode, setAccountMode] = useState<AccountMode>('signin');
  const [sync, setSync] = useState<AccountSyncInfo>({ pendingChanges: 0, syncing: false, offline: false });
  const [imp, setImp] = useState<ImportState>({ busy: false, progress: 0, total: 0 });
  const [toast, setToast] = useState<string | null>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const handledUser = useRef<string | null>(null);

  // ---------- boot: local mirror first (instant render, works offline) ----------
  useEffect(() => {
    (async () => {
      try {
        const local = await loadLocal();
        dataRef.current = local;
        setData(local);
        const out = await loadOutbox();
        setSync((s) => ({ ...s, pendingChanges: outboxChanges(out) }));
      } catch {
        /* fresh browser or blocked storage */
      }
      setReady(true);
    })();
  }, []);

  // ---------- toast auto-dismiss ----------
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const refreshPending = useCallback(async () => {
    try {
      const out = await loadOutbox();
      setSync((s) => ({ ...s, pendingChanges: outboxChanges(out) }));
    } catch {
      /* ignore */
    }
  }, []);

  // ---------- session lifecycle ----------
  const deactivateSession = useCallback(async () => {
    handledUser.current = null;
    setUser(null);
    setMode('local');
    try {
      const local = await loadLocal();
      dataRef.current = local;
      setData(local);
      const out = await loadOutbox();
      setSync({ pendingChanges: outboxChanges(out), syncing: false, offline: false });
    } catch {
      /* ignore */
    }
  }, []);

  const activateSession = useCallback(async (session: { user: User } | null) => {
    const sb = getSupabase();
    if (!session?.user || !sb) {
      await deactivateSession();
      return;
    }
    const u = session.user;
    if (handledUser.current === u.id) {
      setUser(u);
      return;
    }
    handledUser.current = u.id;
    setUser(u);
    setMode('cloud');
    setSync((s) => ({ ...s, syncing: true, offline: false }));
    try {
      // 1. Push anything that was queued while offline / on a failed save.
      let flushedDays = 0;
      try {
        const flushed = await flushOutbox(sb, u.id);
        flushedDays = flushed?.days ?? 0;
      } catch {
        /* keep the outbox; we'll retry on the next sync */
      }

      // 2. Load the cloud copy.
      let cloud = await loadCloud(sb, u.id);

      // 3. Merge local-only days (first sign-in on this device) without overwriting cloud days.
      //    Never merge a mirror that belongs to a different account (shared browser / second user).
      const local = await loadLocal();
      const sameOwner = !local.owner || local.owner === u.id;
      const localKeys = sameOwner ? Object.keys(local.days) : [];
      const cloudKeys = new Set(Object.keys(cloud.days));
      const onlyLocal = localKeys.filter((d) => !cloudKeys.has(d));
      if (cloudKeys.size === 0 && localKeys.length > 0) {
        const meta = synthImportMeta(local, local.days, local.imports[0]?.fileName ?? 'local-import.xml');
        await saveImportCloud(sb, u.id, local.days, { ...local.profile }, meta, analyze(local.days, local.profile));
        cloud = await loadCloud(sb, u.id);
        setToast('Your local data was uploaded to your account.');
      } else if (onlyLocal.length > 0) {
        const subset: Record<string, DayMetrics> = {};
        for (const d of onlyLocal) subset[d] = local.days[d];
        const meta = synthImportMeta(local, subset);
        const mergedProfile: Profile = {
          sex: local.profile.sex ?? cloud.profile.sex,
          birthDate: local.profile.birthDate ?? cloud.profile.birthDate,
          heightCm: local.profile.heightCm ?? cloud.profile.heightCm,
          updatedAt: new Date().toISOString(),
        };
        await saveImportCloud(sb, u.id, subset, mergedProfile, meta);
        cloud = await loadCloud(sb, u.id);
        setToast(`Merged ${onlyLocal.length} local day${onlyLocal.length === 1 ? '' : 's'} into your account.`);
      } else if (flushedDays > 0) {
        setToast(`Synced ${flushedDays} queued day${flushedDays === 1 ? '' : 's'}.`);
      }

      // 4. Make it current and refresh the local mirror (tagged with its owner).
      cloud.owner = u.id;
      dataRef.current = cloud;
      setData(cloud);
      saveLocal(cloud).catch(() => {});
      setSync({ lastSyncedAt: new Date().toISOString(), pendingChanges: 0, syncing: false, offline: false });
      setView((v) => (v.startsWith('trends') || v.startsWith('calendar') || v === 'plan' || v === 'data' ? v : 'overview'));
      void refreshPending();
    } catch (e) {
      // Offline or server unreachable: stay signed in, keep the local mirror on screen.
      setSync((s) => ({ ...s, syncing: false, offline: true }));
      void refreshPending();
      setToast("Couldn't reach the cloud — showing your last synced data from this device.");
    }
  }, [deactivateSession, refreshPending]);

  // ---------- auth subscription (re-subscribes when the Supabase config changes) ----------
  useEffect(() => {
    const sb = getSupabase();
    if (!sb) {
      setSync((s) => ({ ...s, pendingChanges: 0 }));
      return;
    }
    let alive = true;
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      // Never call Supabase from inside the auth callback (gotrue lock deadlock): defer to a task.
      setTimeout(() => {
        if (!alive) return;
        if (event === 'PASSWORD_RECOVERY') {
          setAccountMode('recovery');
          setShowAccount(true);
        }
        if (event === 'SIGNED_OUT') {
          void deactivateSession();
          setAccountMode('signin');
          return;
        }
        void activateSession(session);
      }, 0);
    });
    sb.auth.getSession().then(({ data: s }) => {
      if (alive) void activateSession(s.session);
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [config, activateSession, deactivateSession]);

  // ---------- reconnect when the browser comes back online ----------
  const syncNow = useCallback(
    async (silent = false) => {
      const sb = getSupabase();
      const u = userRef.current;
      if (!sb || !u) return;
      setSync((s) => ({ ...s, syncing: true }));
      try {
        const flushed = await flushOutbox(sb, u.id);
        const cloud = await loadCloud(sb, u.id);
        cloud.owner = u.id;
        dataRef.current = cloud;
        setData(cloud);
        saveLocal(cloud).catch(() => {});
        setSync({ lastSyncedAt: new Date().toISOString(), pendingChanges: 0, syncing: false, offline: false });
        const n = flushCount(flushed ? (flushed.days ?? 0) + (flushed.imports ?? 0) : 0);
        if (n) setToast(`Synced ${n} queued change${n === 1 ? '' : 's'}.`);
        else if (!silent) setToast('Up to date.');
      } catch (e) {
        const out = await loadOutbox().catch(() => null);
        setSync((s) => ({ ...s, syncing: false, offline: true, pendingChanges: outboxChanges(out) }));
        setToast(`Sync failed: ${errMsg(e)}. Changes are still kept on this device.`);
      }
    },
    [setToast],
  );

  useEffect(() => {
    const onOnline = () => {
      setSync((s) => ({ ...s, offline: false }));
      if (userRef.current) void syncNow(true);
    };
    const onOffline = () => setSync((s) => ({ ...s, offline: true }));
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [syncNow]);

  const report: Report | null = useMemo(() => {
    if (!Object.keys(data.days).length) return null;
    return analyze(data.days, data.profile);
  }, [data]);

  /** Writes an import to the cloud, queueing it in the outbox when that fails. */
  const pushImportToCloud = useCallback(
    async (days: Record<string, DayMetrics>, profile: Profile, meta: ImportMeta, rep: Report): Promise<'synced' | 'queued' | 'local'> => {
      const sb = getSupabase();
      const u = userRef.current;
      if (!sb || !u) return 'local';
      if (isOffline()) {
        await queueOutbox({ days, profile, importMeta: meta, report: rep });
        await refreshPending();
        return 'queued';
      }
      try {
        await saveImportCloud(sb, u.id, days, profile, meta, rep);
        setSync((s) => ({ ...s, lastSyncedAt: new Date().toISOString(), offline: false }));
        return 'synced';
      } catch {
        await queueOutbox({ days, profile, importMeta: meta, report: rep });
        await refreshPending();
        setSync((s) => ({ ...s, offline: true }));
        return 'queued';
      }
    },
    [refreshPending],
  );

  // ---------- import ----------
  const finishImport = useCallback(
    async (res: IngestResult, files: File[]) => {
      const cur = dataRef.current;
      const importedAt = new Date().toISOString();
      const fileName = files.length === 1 ? files[0].name : `${res.label} export (${files.length} files)`;
      const profile: Profile = { ...cur.profile };
      if (res.profile.sex) profile.sex = res.profile.sex;
      if (res.profile.birthDate) profile.birthDate = res.profile.birthDate;
      if (res.profile.heightCm) profile.heightCm = res.profile.heightCm;
      profile.updatedAt = importedAt;

      const folded = applyImport(
        cur,
        { source: res.source, days: res.days, bytes: res.bytes, stats: res.stats, filesUsed: res.filesUsed },
        fileName,
        importedAt,
      );
      const mergedDays = folded.days;

      const meta: ImportMeta = {
        id: uid(),
        importedAt,
        fileName,
        fileBytes: res.bytes,
        recordCount: res.stats.parsed,
        skippedCount: res.stats.skipped,
        dayCount: res.stats.days,
        firstDay: res.stats.firstDay,
        lastDay: res.stats.lastDay,
        appVersion: APP_VERSION,
        source: res.source,
      };
      const rep = analyze(mergedDays, profile);
      const next: StoredData = { profile, days: mergedDays, imports: [meta, ...cur.imports], sources: folded.sources, owner: userRef.current?.id ?? cur.owner, updatedAt: meta.importedAt };
      const changed = changedDays(cur.days, mergedDays);

      try {
        // 1. Always persist locally first — a cloud hiccup must never lose an import.
        await saveLocal(next);
        dataRef.current = next;
        setData(next);

        // 2. Then push to the account (or queue it).
        let suffix = '';
        if (mode === 'cloud' && userRef.current) {
          const r = await pushImportToCloud(changed, profile, meta, rep);
          if (r === 'synced') suffix = ' · synced to your account';
          else if (r === 'queued') suffix = ' · saved on this device, will sync when online';
        }
        setImp({ busy: false, progress: res.bytes, total: res.bytes, fileName, error: null });
        const warn = res.warnings[0] ? ` ${res.warnings[0]}` : '';
        setToast(`Imported ${res.stats.parsed.toLocaleString('en-US')} ${res.label} records across ${res.stats.days.toLocaleString('en-US')} days (${res.stats.workouts} workouts)${suffix}.${warn}`);
        setView('overview');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (e) {
        setImp({ busy: false, progress: res.bytes, total: res.bytes, fileName, error: `Parsed fine, but saving failed: ${errMsg(e)}` });
      }
    },
    [mode, pushImportToCloud],
  );

  const startImport = useCallback(
    (files: File[]) => {
      const list = files.filter(Boolean);
      if (!list.length) return;
      const bad = list.find((f) => !/\.(xml|zip|csv|json)$/i.test(f.name));
      if (bad) {
        setImp({
          busy: false,
          progress: 0,
          total: 0,
          error: `Unsupported file: ${bad.name}. Choose Apple Health export.xml, a WHOOP export (.zip or .csv) or Fitbit Takeout files (.zip, .json, .csv).`,
        });
        return;
      }
      const biggest = Math.max(...list.map((f) => f.size));
      if (biggest > 3 * 1024 ** 3) {
        setImp({ busy: false, progress: 0, total: 0, error: 'That file is over 3 GB, which is larger than any export FitBeast can process in a browser tab.' });
        return;
      }
      const total = list.reduce((n, f) => n + f.size, 0);
      const label = list.length === 1 ? list[0].name : `${list.length} files`;
      setImp({ busy: true, progress: 0, total, fileName: label, error: null, note: undefined });

      let worker: Worker;
      try {
        worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      } catch (e) {
        setImp({ busy: false, progress: 0, total, error: `This browser could not start the parser worker: ${errMsg(e)}` });
        return;
      }
      worker.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as
          | { type: 'progress'; bytesRead: number; total: number; note?: string }
          | { type: 'done'; result: IngestResult }
          | { type: 'error'; message: string; stack?: string };
        if (msg.type === 'progress') {
          setImp((p) => ({ ...p, progress: msg.bytesRead || p.progress, total: msg.total || p.total, note: msg.note }));
        } else if (msg.type === 'error') {
          worker.terminate();
          const friendly = /(\.zip|^Choose |^Import |^No WHOOP|^No Fitbit|^Unrecognised|^Unsupported|^Those |^That ZIP|^No readable)/.test(msg.message);
          // Expected user errors (wrong file, mixed sources) are explained inline; only log unexpected parser failures.
          if (!friendly) console.error('[fitbeast] parser error:', msg.message, msg.stack ?? '');
          setImp((p) => ({ ...p, busy: false, note: undefined, error: friendly ? msg.message : `Could not parse the file: ${msg.message}` }));
        } else if (msg.type === 'done') {
          worker.terminate();
          if (!msg.result.stats.parsed) {
            setImp({
              busy: false,
              progress: msg.result.bytes,
              total,
              error: `No ${msg.result.label} records were found in ${label}. Make sure you picked the right export file.`,
            });
            return;
          }
          void finishImport(msg.result, list);
        }
      };
      worker.onerror = (ev) => {
        worker.terminate();
        setImp((p) => ({ ...p, busy: false, note: undefined, error: `Parser crashed: ${ev.message || 'unknown error'}` }));
      };
      worker.postMessage({ files: list });
    },
    [finishImport],
  );

  const loadDemo = useCallback(
    async (kind: 'healthy' | 'risk') => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}samples/sample-${kind}.xml`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        startImport([new File([blob], `demo-${kind}.xml`, { type: 'text/xml' })]);
      } catch (e) {
        setToast(`Demo file not available: ${errMsg(e)}. Run "npm run samples" to generate it.`);
      }
    },
    [startImport],
  );

  // ---------- data management ----------
  const clearAll = async () => {
    const what = mode === 'cloud' ? 'every daily summary, import record and report stored in your account' : 'the parsed health data stored in this browser';
    if (!window.confirm(`Delete ${what}? This cannot be undone.`)) return;
    try {
      const sb = getSupabase();
      if (mode === 'cloud' && sb && user) {
        await clearCloud(sb, user.id);
        await clearOutbox();
        const cloud = await loadCloud(sb, user.id);
        cloud.owner = user.id;
        dataRef.current = cloud;
        setData(cloud);
        await saveLocal(cloud);
        setSync({ lastSyncedAt: new Date().toISOString(), pendingChanges: 0, syncing: false, offline: false });
      } else {
        await clearLocal();
        const empty: StoredData = { profile: {}, days: {}, imports: [] };
        dataRef.current = empty;
        setData(empty);
      }
      setView('overview');
      setToast('Health data deleted.');
    } catch (e) {
      setToast(`Delete failed: ${errMsg(e)}`);
    }
  };

  const saveProfile = async (p: Profile) => {
    const cur = dataRef.current;
    const next = { ...cur, profile: p, owner: userRef.current?.id ?? cur.owner };
    await saveLocal(next);
    dataRef.current = next;
    setData(next);
    if (mode === 'cloud') {
      const sb = getSupabase();
      if (sb && userRef.current) {
        try {
          await saveProfileCloud(sb, userRef.current.id, p);
          setSync((s) => ({ ...s, lastSyncedAt: new Date().toISOString() }));
        } catch {
          await queueOutbox({ profile: p });
          await refreshPending();
        }
      }
    }
  };

  // ---------- Supabase connection (Settings) ----------
  const saveConfig = (cfg: SupabaseConfig | null) => {
    setSupabaseConfig(cfg);
    setConfigState(cfg);
    if (!cfg) {
      handledUser.current = null;
      setUser(null);
      setMode('local');
      setToast('Disconnected from Supabase. Running in local mode.');
      void loadLocal().then((l) => {
        dataRef.current = l;
        setData(l);
      });
    } else {
      setToast('Supabase connected.');
    }
  };

  // ---------- account actions ----------
  const openAccount = () => {
    if (!config) {
      setShowSettings(true);
      return;
    }
    setAccountMode('signin');
    setShowAccount(true);
  };

  const signInEmail = async (email: string, pw: string): Promise<AuthReply> => {
    const sb = getSupabase();
    if (!sb) return { ok: false, message: 'Cloud accounts are not configured.' };
    const { error } = await sb.auth.signInWithPassword({ email, password: pw });
    if (error) return friendlyAuthError(error.message);
    return { ok: true };
  };

  const signUpEmail = async (email: string, pw: string): Promise<AuthReply> => {
    const sb = getSupabase();
    if (!sb) return { ok: false, message: 'Cloud accounts are not configured.' };
    const { data: d, error } = await sb.auth.signUp({ email, password: pw });
    if (error) return friendlyAuthError(error.message);
    if (!d.session) {
      return { ok: true, confirmationPending: true, message: 'Account created. Check your email for the confirmation link, then sign in here.' };
    }
    return { ok: true };
  };

  const resendConfirm = async (email: string): Promise<AuthReply> => {
    const sb = getSupabase();
    if (!sb) return { ok: false, message: 'Cloud accounts are not configured.' };
    const { error } = await sb.auth.resend({ type: 'signup', email });
    if (error) return friendlyAuthError(error.message);
    return { ok: true, message: 'Confirmation email sent again. Check your inbox and spam folder.' };
  };

  const forgotPassword = async (email: string): Promise<AuthReply> => {
    const sb = getSupabase();
    if (!sb) return { ok: false, message: 'Cloud accounts are not configured.' };
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) return friendlyAuthError(error.message);
    return { ok: true };
  };

  const setNewPassword = async (pw: string): Promise<AuthReply> => {
    const sb = getSupabase();
    if (!sb) return { ok: false, message: 'Cloud accounts are not configured.' };
    const { error } = await sb.auth.updateUser({ password: pw });
    if (error) return friendlyAuthError(error.message);
    setToast('Password updated — you are signed in.');
    return { ok: true };
  };

  const signOutApp = async () => {
    const sb = getSupabase();
    if (!sb) return;
    await sb.auth.signOut();
    setShowAccount(false);
    setToast('Signed out. Your data on this device stays in local mode.');
  };

  const deleteAccountData = async (): Promise<AuthReply> => {
    const sb = getSupabase();
    const u = userRef.current;
    if (!sb || !u) return { ok: false, message: 'Not signed in.' };
    try {
      await clearCloud(sb, u.id);
      await clearOutbox();
      await clearLocal();
      const empty: StoredData = { profile: {}, days: {}, imports: [] };
      dataRef.current = empty;
      setData(empty);
      setSync((s) => ({ ...s, lastSyncedAt: new Date().toISOString(), pendingChanges: 0 }));
      setView('overview');
      return { ok: true };
    } catch (e) {
      return { ok: false, message: `Delete failed: ${errMsg(e)}` };
    }
  };

  const deleteAccount = async (): Promise<AuthReply> => {
    const sb = getSupabase();
    if (!sb) return { ok: false, message: 'Not signed in.' };
    try {
      await deleteAccountCloud(sb);
    } catch (e) {
      const m = errMsg(e);
      return { ok: false, message: `Could not delete the account: ${m}` };
    }
    try {
      await sb.auth.signOut();
    } catch {
      /* session is already invalid once the user is gone */
    }
    await clearOutbox();
    await clearLocal();
    handledUser.current = null;
    setUser(null);
    setMode('local');
    const empty: StoredData = { profile: {}, days: {}, imports: [] };
    dataRef.current = empty;
    setData(empty);
    setSync({ pendingChanges: 0, syncing: false, offline: false });
    setShowAccount(false);
    setView('overview');
    setToast('Account and all its data were deleted.');
    return { ok: true };
  };

  const goTab = useCallback((id: Tab) => {
    setView(id);
    try {
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch {
      /* ignore */
    }
  }, []);

  const emailHandle = user?.email?.split('@')[0] ?? 'account';
  const shortHandle = emailHandle.length > 14 ? `${emailHandle.slice(0, 13)}…` : emailHandle;
  const hasData = Object.keys(data.days).length > 0 && !!report;
  const tab: Tab = (TABS.find((t) => t.id === view || (t.id === 'trends' && view.startsWith('trends')) || (t.id === 'calendar' && view.startsWith('calendar')))?.id ?? 'overview') as Tab;
  const dayKeys = Object.keys(data.days).sort();
  const cloudStats = { days: dayKeys.length, firstDay: dayKeys[0], lastDay: dayKeys[dayKeys.length - 1] };

  if (!ready) {
    return (
      <div className="boot">
        <div className="brand-mark big">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M13.6 1.8 3.6 13.9h6.3L8.4 22.2l11-13.1h-6.5z" />
          </svg>
        </div>
        <p>Loading FitBeast…</p>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <button className="brand" onClick={() => setView('overview')} aria-label="FitBeast home">
            <span className="brand-mark">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M13.6 1.8 3.6 13.9h6.3L8.4 22.2l11-13.1h-6.5z" />
              </svg>
            </span>
            <span className="brand-word">
              Fit<span>Beast</span>
            </span>
          </button>

          {hasData && (
            <nav className="tabs" aria-label="Sections">
              {TABS.map((t) => (
                <button key={t.id} className={tab === t.id ? 'active' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => goTab(t.id)}>
                  {t.label}
                </button>
              ))}
            </nav>
          )}

          <div className="top-right">
            <button
              className={`mode-badge ${mode === 'cloud' ? 'cloud' : ''} ${sync.pendingChanges > 0 ? 'pending' : ''} ${user && sync.offline ? 'offline' : ''}`}
              onClick={() => (config ? openAccount() : setShowSettings(true))}
              title={
                mode === 'cloud'
                  ? sync.offline
                    ? 'Signed in — offline, showing data saved on this device'
                    : `Synced to your account${sync.lastSyncedAt ? ` · last sync ${new Date(sync.lastSyncedAt).toLocaleTimeString()}` : ''}`
                  : config
                    ? 'Sign in to sync across devices'
                    : 'Data stays in this browser'
              }
              aria-label={mode === 'cloud' ? 'Account and sync' : config ? 'Sign in or create account' : 'Local mode settings'}
            >
              <i />
              {mode === 'cloud' ? shortHandle : config ? 'sign in' : 'local'}
            </button>
            <button className="icon-btn settings-btn" onClick={() => setShowSettings(true)} aria-label="Settings">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      <main className="container">
        {!hasData || !report ? (
          <div className="stack onboarding">
            <section className="hero card onboarding-hero">
              <div className="hero-copy">
                <div className="eyebrow">Apple Health · WHOOP · Fitbit → a plan you can act on</div>
                <h1>
                  Your watch already knows.
                  <br />
                  <span className="grad">FitBeast tells you what it means.</span>
                </h1>
                <p className="lede">
                  Drop in your Apple Health <span className="mono">export.xml</span>, a WHOOP export or a Fitbit Takeout. FitBeast parses every raw record on this device,
                  merges what each band knows into one timeline, flags the medical patterns worth a doctor visit, and gives you this week's plan for optimal health.
                </p>
              </div>
              <div className="onboarding-points">
                <div className="point">
                  <strong>Clinical flags, not vibes</strong>
                  <span>AFib notifications, sleep-apnea breathing disturbances, SpO₂ dips, blood pressure, glucose, rapid weight loss, gait & falls — each with the evidence and a guideline citation.</span>
                </div>
                <div className="point">
                  <strong>Your levers, ranked</strong>
                  <span>VO₂max percentile against FRIEND norms for your age & sex, sleep duration and consistency, Zone-2 minutes, strength sessions, steps, daylight and noise.</span>
                </div>
                <div className="point">
                  <strong>Private by default</strong>
                  <span>Parsing happens in a browser worker. Local mode uploads nothing; with a free account only per-day summaries sync, never the raw export file.</span>
                </div>
              </div>
            </section>

            <section className="card import-card">
              <ImportDrop onFiles={startImport} busy={imp.busy} progress={imp.progress} total={imp.total} fileName={imp.fileName} note={imp.note} error={imp.error} />
              {config && !user && (
                <div className="account-cta">
                  <div>
                    <strong>Use it on more than one device?</strong>
                    <span>Create a free account — your summaries, profile and reports follow you to any browser.</span>
                  </div>
                  <button className="ghost-btn" onClick={openAccount}>
                    Sign in or create account
                  </button>
                </div>
              )}
              <div className="demo-row">
                <span className="muted small">No export handy? See what a report looks like with a synthetic sample:</span>
                <div className="demo-buttons">
                  <button className="ghost-btn" disabled={imp.busy} onClick={() => loadDemo('healthy')}>
                    Healthy demo
                  </button>
                  <button className="ghost-btn" disabled={imp.busy} onClick={() => loadDemo('risk')}>
                    Concerning demo
                  </button>
                </div>
              </div>
            </section>

            <section className="onboarding-steps">
              <div className="card step">
                <div className="step-num">1</div>
                <h3>Export from iPhone</h3>
                <p>
                  Health app → tap your picture → <strong>Export All Health Data</strong>. You get <span className="mono">export.zip</span>.
                </p>
              </div>
              <div className="card step">
                <div className="step-num">2</div>
                <h3>Unzip it</h3>
                <p>
                  Double-click it on a Mac, or run <span className="mono">unzip export.zip export.xml</span>. The file can be 100–800 MB.
                </p>
              </div>
              <div className="card step">
                <div className="step-num">3</div>
                <h3>Drop export.xml above</h3>
                <p>It parses on-device in seconds. You get a score, medical flags, focus areas and a weekly plan — re-import any time to refresh the trends.</p>
              </div>
              <div className="card step">
                <div className="step-num">+</div>
                <h3>WHOOP or Fitbit too?</h3>
                <p>
                  Drop the WHOOP export ZIP (App Settings → Data Export) or your Fitbit Google Takeout ZIP here as well — they merge into the same days, week and calendar.
                </p>
              </div>
            </section>
          </div>
        ) : tab === 'overview' ? (
          <Overview report={report} days={data.days} onNavigate={setView} />
        ) : tab === 'calendar' ? (
          <CalendarView days={data.days} initialDay={view.startsWith('calendar:') ? view.split(':')[1] : undefined} />
        ) : tab === 'trends' ? (
          <Trends key={view} days={data.days} initialId={view.startsWith('trends:') ? view.split(':')[1] : undefined} />
        ) : tab === 'plan' ? (
          <PlanView report={report} />
        ) : (
          <DataView
            data={data}
            mode={mode}
            email={user?.email}
            pendingChanges={sync.pendingChanges}
            imp={imp}
            onFiles={startImport}
            onClear={clearAll}
            onGoSettings={() => setShowSettings(true)}
            onGoAccount={config ? openAccount : () => setShowSettings(true)}
          />
        )}
      </main>

      {hasData && (
        <nav className="bottom-nav" aria-label="Sections">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'active' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => goTab(t.id)}>
              {NAV_ICONS[t.id]}
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      )}

      <footer className="footer">
        <span>FitBeast v{APP_VERSION}</span>
        <span className="foot-dot">·</span>
        <span>Reads Apple Health exports locally</span>
        <span className="foot-dot">·</span>
        <span>Wellness tool, not a medical device</span>
      </footer>

      {showSettings && (
        <SettingsView
          config={config}
          onSaveConfig={saveConfig}
          userEmail={user?.email}
          onOpenAccount={() => {
            setShowSettings(false);
            openAccount();
          }}
          profile={data.profile}
          onSaveProfile={saveProfile}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showAccount && (
        <AccountView
          mode={accountMode}
          setMode={setAccountMode}
          userEmail={user?.email}
          hasConfig={!!config}
          sync={sync}
          cloudStats={cloudStats}
          onSignIn={signInEmail}
          onSignUp={signUpEmail}
          onResend={resendConfirm}
          onForgot={forgotPassword}
          onUpdatePassword={setNewPassword}
          onSignOut={signOutApp}
          onSyncNow={() => void syncNow(false)}
          onDeleteData={deleteAccountData}
          onDeleteAccount={deleteAccount}
          onOpenSettings={() => {
            setShowAccount(false);
            setShowSettings(true);
          }}
          onClose={() => setShowAccount(false)}
        />
      )}

      {toast && (
        <div className="toast" role="status" onClick={() => setToast(null)}>
          {toast}
        </div>
      )}
    </div>
  );
}

function flushCount(n: number): number {
  return n > 0 ? n : 0;
}
