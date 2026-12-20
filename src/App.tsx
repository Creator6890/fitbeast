import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import { analyze } from './lib/engine';
import type { DayMetrics, ImportMeta, Profile, Report } from './lib/types';
import {
  clearCloud,
  clearLocal,
  getSupabase,
  getSupabaseConfig,
  loadCloud,
  loadLocal,
  saveImportCloud,
  saveLocal,
  saveProfileCloud,
  setSupabaseConfig,
  type StoredData,
  type SupabaseConfig,
} from './lib/store';
import type { StreamResult } from './lib/parser';
import Overview from './components/Overview';
import Trends from './components/Trends';
import PlanView from './components/PlanView';
import DataView from './components/DataView';
import SettingsView from './components/SettingsView';
import ImportDrop from './components/ImportDrop';

const APP_VERSION = '1.0.0';
const EMPTY: StoredData = { profile: {}, days: {}, imports: [] };

export interface ImportState {
  busy: boolean;
  progress: number;
  total: number;
  fileName?: string;
  error?: string | null;
}

type Tab = 'overview' | 'trends' | 'plan' | 'data';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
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

export default function App() {
  const [ready, setReady] = useState(false);
  const [config, setConfigState] = useState<SupabaseConfig | null>(getSupabaseConfig());
  const [data, setData] = useState<StoredData>(EMPTY);
  const [mode, setMode] = useState<'local' | 'cloud'>('local');
  const [user, setUser] = useState<User | null>(null);
  const [view, setView] = useState<string>('overview');
  const [showSettings, setShowSettings] = useState(false);
  const [imp, setImp] = useState<ImportState>({ busy: false, progress: 0, total: 0 });
  const [toast, setToast] = useState<string | null>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const handledUser = useRef<string | null>(null);

  // ---------- boot: local data first ----------
  useEffect(() => {
    (async () => {
      try {
        const local = await loadLocal();
        dataRef.current = local;
        setData(local);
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

  // ---------- session handling ----------
  const onSession = useCallback(async (session: { user: User } | null) => {
    const sb = getSupabase();
    if (!session?.user || !sb) {
      handledUser.current = null;
      setUser(null);
      setMode('local');
      try {
        const local = await loadLocal();
        dataRef.current = local;
        setData(local);
      } catch {
        /* ignore */
      }
      return;
    }
    if (handledUser.current === session.user.id) return;
    handledUser.current = session.user.id;
    setUser(session.user);
    setMode('cloud');
    try {
      let cloud = await loadCloud(sb, session.user.id);
      // First sign-in with local data → upload it so nothing is lost.
      const localSnap = await loadLocal();
      const localDays = Object.keys(localSnap.days);
      if (Object.keys(cloud.days).length === 0 && localDays.length > 0) {
        const li = localSnap.imports[0];
        const sorted = [...localDays].sort();
        const meta: ImportMeta = {
          importedAt: new Date().toISOString(),
          fileName: li?.fileName ?? 'local-import.xml',
          fileBytes: li?.fileBytes ?? 0,
          recordCount: li?.recordCount ?? 0,
          skippedCount: 0,
          dayCount: localDays.length,
          firstDay: sorted[0],
          lastDay: sorted[sorted.length - 1],
          appVersion: APP_VERSION,
        };
        await saveImportCloud(sb, session.user.id, localSnap.days, localSnap.profile, meta, analyze(localSnap.days, localSnap.profile));
        cloud = await loadCloud(sb, session.user.id);
        setToast('Your local data was uploaded to your account.');
      }
      dataRef.current = cloud;
      setData(cloud);
      setView((v) => (v.startsWith('trends') || v === 'plan' || v === 'data' ? v : 'overview'));
    } catch (e) {
      setToast(`Signed in, but cloud data could not be loaded: ${e instanceof Error ? e.message : String(e)}. Using local data.`);
      const local = await loadLocal();
      dataRef.current = local;
      setData(local);
      setMode('local');
    }
  }, []);

  // ---------- auth subscription (re-subscribes when Supabase config changes) ----------
  useEffect(() => {
    const sb = getSupabase();
    if (!sb) return;
    let alive = true;
    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => {
      // Defer so we never call Supabase from inside the auth callback (lock deadlock).
      setTimeout(() => {
        if (alive) void onSession(session);
      }, 0);
    });
    sb.auth.getSession().then(({ data }) => {
      if (alive) void onSession(data.session);
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [config, onSession]);

  const report: Report | null = useMemo(() => {
    if (!Object.keys(data.days).length) return null;
    return analyze(data.days, data.profile);
  }, [data]);

  // ---------- import ----------
  const finishImport = useCallback(
    async (res: StreamResult, file: File, startedInCloud: boolean) => {
      const cur = dataRef.current;
      const mergedDays: Record<string, DayMetrics> = { ...cur.days, ...res.days };
      const profile: Profile = { ...cur.profile };
      if (res.profile.sex) profile.sex = res.profile.sex;
      if (res.profile.birthDate) profile.birthDate = res.profile.birthDate;
      if (res.profile.heightCm) profile.heightCm = res.profile.heightCm;
      profile.updatedAt = new Date().toISOString();

      const meta: ImportMeta = {
        importedAt: new Date().toISOString(),
        fileName: file.name,
        fileBytes: res.bytes,
        recordCount: res.stats.parsed,
        skippedCount: res.stats.skipped,
        dayCount: res.stats.days,
        firstDay: res.stats.firstDay,
        lastDay: res.stats.lastDay,
        appVersion: APP_VERSION,
      };
      const rep = analyze(mergedDays, profile);
      const sb = getSupabase();
      try {
        if (startedInCloud && sb && user) {
          await saveImportCloud(sb, user.id, res.days, profile, meta, rep);
          const next: StoredData = { profile, days: mergedDays, imports: [{ ...meta, id: `local-${Date.now()}` }, ...cur.imports], updatedAt: meta.importedAt };
          dataRef.current = next;
          setData(next);
        } else {
          const next: StoredData = { profile, days: mergedDays, imports: [meta, ...cur.imports], updatedAt: meta.importedAt };
          await saveLocal(next);
          dataRef.current = next;
          setData(next);
        }
        setImp({ busy: false, progress: res.bytes, total: file.size, fileName: file.name, error: null });
        setToast(`Imported ${res.stats.parsed.toLocaleString('en-US')} records across ${res.stats.days.toLocaleString('en-US')} days (${res.stats.workouts} workouts).`);
        setView('overview');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (e) {
        setImp({ busy: false, progress: res.bytes, total: file.size, fileName: file.name, error: `Parsed fine, but saving failed: ${e instanceof Error ? e.message : String(e)}` });
      }
    },
    [user],
  );

  const startImport = useCallback(
    (file: File) => {
      if (/\.zip$/i.test(file.name)) {
        setImp({
          busy: false,
          progress: 0,
          total: 0,
          error: 'That is export.zip. Unzip it first (double-click on a Mac, or run  unzip export.zip export.xml ) and drop the export.xml inside.',
        });
        return;
      }
      if (!/\.xml$/i.test(file.name)) {
        setImp({ busy: false, progress: 0, total: 0, error: 'Please choose the export.xml file from your Apple Health export.' });
        return;
      }
      if (file.size > 3 * 1024 ** 3) {
        setImp({ busy: false, progress: 0, total: 0, error: 'That file is over 3 GB, which is larger than any Apple Health export we support in a browser tab.' });
        return;
      }
      const startedInCloud = mode === 'cloud' && !!user && !!getSupabase();
      setImp({ busy: true, progress: 0, total: file.size, fileName: file.name, error: null });

      let worker: Worker;
      try {
        worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      } catch (e) {
        setImp({ busy: false, progress: 0, total: file.size, error: `This browser could not start the parser worker: ${e instanceof Error ? e.message : String(e)}` });
        return;
      }
      worker.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as
          | { type: 'progress'; bytesRead: number; total: number }
          | { type: 'done'; result: StreamResult }
          | { type: 'error'; message: string; stack?: string };
        if (msg.type === 'progress') {
          setImp((p) => ({ ...p, progress: msg.bytesRead, total: msg.total || p.total }));
        } else if (msg.type === 'error') {
          worker.terminate();
          console.error('[fitbeast] parser error:', msg.message, msg.stack ?? '');
          setImp((p) => ({ ...p, busy: false, error: `Could not parse the file: ${msg.message}` }));
        } else if (msg.type === 'done') {
          worker.terminate();
          if (!msg.result.stats.parsed) {
            setImp({
              busy: false,
              progress: msg.result.bytes,
              total: file.size,
              error: 'No Apple Health records were found in that file. Make sure it is export.xml from the Health app (starts with <?xml and <HealthData>).',
            });
            return;
          }
          void finishImport(msg.result, file, startedInCloud);
        }
      };
      worker.onerror = (ev) => {
        worker.terminate();
        setImp((p) => ({ ...p, busy: false, error: `Parser crashed: ${ev.message || 'unknown error'}` }));
      };
      worker.postMessage({ file });
    },
    [finishImport, mode, user],
  );

  const loadDemo = useCallback(
    async (kind: 'healthy' | 'risk') => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}samples/sample-${kind}.xml`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        startImport(new File([blob], `demo-${kind}.xml`, { type: 'text/xml' }));
      } catch (e) {
        setToast(`Demo file not available: ${e instanceof Error ? e.message : String(e)}. Run "npm run samples" to generate it.`);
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
        const cloud = await loadCloud(sb, user.id);
        dataRef.current = cloud;
        setData(cloud);
      } else {
        await clearLocal();
        const empty: StoredData = { profile: {}, days: {}, imports: [] };
        dataRef.current = empty;
        setData(empty);
      }
      setView('overview');
      setToast('Health data deleted.');
    } catch (e) {
      setToast(`Delete failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const saveProfile = async (p: Profile) => {
    const cur = dataRef.current;
    const next = { ...cur, profile: p };
    if (mode === 'cloud') {
      const sb = getSupabase();
      if (sb && user) await saveProfileCloud(sb, user.id, p);
    }
    await saveLocal(next);
    dataRef.current = next;
    setData(next);
  };

  const saveConfig = (cfg: SupabaseConfig | null) => {
    setSupabaseConfig(cfg);
    setConfigState(cfg);
    if (!cfg) {
      handledUser.current = null;
      setUser(null);
      setMode('local');
      setToast('Disconnected from Supabase. Running in local mode.');
    } else {
      setToast('Supabase connected.');
    }
  };

  const signIn = async (email: string, pw: string, create: boolean): Promise<string | null> => {
    const sb = getSupabase();
    if (!sb) return 'Connect Supabase first.';
    if (create) {
      const { data: d, error } = await sb.auth.signUp({ email, password: pw });
      if (error) return error.message;
      if (!d.session) return 'Account created. Check your email for the confirmation link, then sign in here.';
      return null;
    }
    const { error } = await sb.auth.signInWithPassword({ email, password: pw });
    return error ? error.message : null;
  };

  const signOut = async () => {
    const sb = getSupabase();
    if (sb) await sb.auth.signOut();
  };

  const goTab = useCallback((id: Tab) => {
    setView(id);
    try {
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch {
      /* ignore */
    }
  }, []);

  const hasData = Object.keys(data.days).length > 0 && !!report;
  const tab: Tab = (TABS.find((t) => t.id === view || (t.id === 'trends' && view.startsWith('trends')))?.id ?? 'overview') as Tab;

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
            <span className="brand-mark"><svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.6 1.8 3.6 13.9h6.3L8.4 22.2l11-13.1h-6.5z"/></svg></span>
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
            <span className={`mode-badge ${mode === 'cloud' ? 'cloud' : ''}`} title={mode === 'cloud' ? 'Synced to your Supabase project' : 'Data stays in this browser'}>
              <i />
              {mode === 'cloud' ? user?.email?.split('@')[0] ?? 'cloud' : 'local'}
            </span>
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
                <div className="eyebrow">Apple Health → a plan you can act on</div>
                <h1>
                  Your watch already knows.
                  <br />
                  <span className="grad">FitBeast tells you what it means.</span>
                </h1>
                <p className="lede">
                  Drop in your Apple Health <span className="mono">export.xml</span>. FitBeast parses every raw record on this device, rolls it up into trends, flags the
                  medical patterns worth a doctor visit, and gives you this week's plan for optimal health.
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
                  <span>Parsing happens in a browser worker. Local mode uploads nothing; cloud mode (optional, your own Supabase) stores only per-day summaries behind row-level security.</span>
                </div>
              </div>
            </section>

            <section className="card import-card">
              <ImportDrop onFile={startImport} busy={imp.busy} progress={imp.progress} total={imp.total} fileName={imp.fileName} error={imp.error} />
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
            </section>
          </div>
        ) : tab === 'overview' ? (
          <Overview report={report} days={data.days} onNavigate={setView} />
        ) : tab === 'trends' ? (
          <Trends key={view} days={data.days} initialId={view.startsWith('trends:') ? view.split(':')[1] : undefined} />
        ) : tab === 'plan' ? (
          <PlanView report={report} />
        ) : (
          <DataView data={data} mode={mode} email={user?.email} imp={imp} onFile={startImport} onClear={clearAll} onGoSettings={() => setShowSettings(true)} />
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
          onSignIn={signIn}
          onSignOut={signOut}
          profile={data.profile}
          onSaveProfile={saveProfile}
          onClose={() => setShowSettings(false)}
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
