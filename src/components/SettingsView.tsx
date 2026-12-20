import { useState } from 'react';
import type { Profile } from '../lib/types';
import type { SupabaseConfig } from '../lib/store';

interface Props {
  config: SupabaseConfig | null;
  onSaveConfig: (c: SupabaseConfig | null) => void;
  userEmail?: string;
  onSignIn: (email: string, password: string, create: boolean) => Promise<string | null>;
  onSignOut: () => void;
  profile: Profile;
  onSaveProfile: (p: Profile) => Promise<void>;
  onClose: () => void;
}

export default function SettingsView({ config, onSaveConfig, userEmail, onSignIn, onSignOut, profile, onSaveProfile, onClose }: Props) {
  const [url, setUrl] = useState(config?.url ?? '');
  const [key, setKey] = useState(config?.anonKey ?? '');
  const [cfgErr, setCfgErr] = useState<string | null>(null);

  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authMsg, setAuthMsg] = useState<string | null>(null);

  const [sex, setSex] = useState<Profile['sex'] | ''>(profile.sex ?? '');
  const [dob, setDob] = useState(profile.birthDate ?? '');
  const [height, setHeight] = useState(profile.heightCm ? String(profile.heightCm) : '');
  const [profMsg, setProfMsg] = useState<string | null>(null);

  const saveCfg = () => {
    const u = url.trim().replace(/\/$/, '');
    const k = key.trim();
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(u)) {
      setCfgErr('Use the Project URL from Supabase → Project Settings → API, e.g. https://abcdefgh.supabase.co');
      return;
    }
    if (k.length < 30 || !k.startsWith('eyJ') && !k.startsWith('sb_publishable_')) {
      setCfgErr('That does not look like the anon/public key (starts with "eyJ" for legacy keys or "sb_publishable_").');
      return;
    }
    setCfgErr(null);
    onSaveConfig({ url: u, anonKey: k });
  };

  const submitAuth = async () => {
    if (!email.trim() || pw.length < 6) {
      setAuthMsg('Enter your email and a password of at least 6 characters.');
      return;
    }
    setAuthBusy(true);
    setAuthMsg(null);
    try {
      const msg = await onSignIn(email.trim(), pw, mode === 'up');
      setAuthMsg(msg ?? null);
    } catch (e) {
      setAuthMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setAuthBusy(false);
    }
  };

  const submitProfile = async () => {
    const h = Number(height);
    await onSaveProfile({
      ...profile,
      sex: sex || undefined,
      birthDate: /^\d{4}-\d{2}-\d{2}$/.test(dob) ? dob : undefined,
      heightCm: isFinite(h) && h > 60 && h < 260 ? h : undefined,
      updatedAt: new Date().toISOString(),
    });
    setProfMsg('Saved.');
    setTimeout(() => setProfMsg(null), 2500);
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="modal-head">
          <h2>Settings</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close settings">
            ✕
          </button>
        </div>

        <div className="modal-body">
          {/* Supabase connection */}
          <section className="settings-section">
            <h3>Cloud sync (Supabase free tier)</h3>
            {config ? (
              <>
                <div className="conn-row">
                  <span className="dot-live" />
                  <span className="mono">{config.url}</span>
                </div>
                <p className="muted small">
                  Connected. Accounts and data live in your own Supabase project with row-level security — each signed-in user can only read and write their own rows.
                </p>
                <div className="row-actions">
                  <button
                    className="ghost-btn"
                    onClick={() => {
                      onSaveConfig(null);
                      setUrl('');
                      setKey('');
                    }}
                  >
                    Disconnect
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted small">
                  Optional but recommended: with a Supabase project your reports sync across devices. Without it the app is fully functional in local mode — everything
                  stays in this browser. Setup takes about three minutes:
                </p>
                <ol className="howto">
                  <li>
                    Create a free project at <a href="https://supabase.com/dashboard" target="_blank" rel="noreferrer noopener">supabase.com/dashboard</a>.
                  </li>
                  <li>
                    Open <strong>SQL Editor</strong> → new query → paste the contents of <span className="mono">supabase/schema.sql</span> from the repo → <strong>Run</strong>.
                  </li>
                  <li>
                    Open <strong>Project Settings → API</strong> and copy the <strong>Project URL</strong> and the <strong>anon / publishable key</strong> (never the service_role key).
                  </li>
                  <li>Paste them below and connect.</li>
                </ol>
                <div className="field">
                  <label>Project URL</label>
                  <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourproject.supabase.co" spellCheck={false} autoCapitalize="off" />
                </div>
                <div className="field">
                  <label>Anon / publishable key</label>
                  <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="sb_publishable_… or eyJhbGciOi…" spellCheck={false} autoCapitalize="off" type="password" />
                </div>
                {cfgErr && <div className="form-error">{cfgErr}</div>}
                <button className="solid-btn" onClick={saveCfg}>
                  Connect Supabase
                </button>
              </>
            )}
          </section>

          {/* Account */}
          <section className="settings-section">
            <h3>Account</h3>
            {!config ? (
              <p className="muted small">Connect Supabase above to enable sign-in and sync. Local mode needs no account.</p>
            ) : userEmail ? (
              <>
                <div className="kv">
                  <span>Signed in as</span>
                  <strong>{userEmail}</strong>
                </div>
                <div className="row-actions">
                  <button className="ghost-btn" onClick={onSignOut}>
                    Sign out
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="seg">
                  <button className={mode === 'in' ? 'active' : ''} onClick={() => setMode('in')}>
                    Sign in
                  </button>
                  <button className={mode === 'up' ? 'active' : ''} onClick={() => setMode('up')}>
                    Create account
                  </button>
                </div>
                <div className="field">
                  <label>Email</label>
                  <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email" placeholder="you@example.com" />
                </div>
                <div className="field">
                  <label>Password</label>
                  <input
                    value={pw}
                    onChange={(e) => setPw(e.target.value)}
                    type="password"
                    autoComplete={mode === 'up' ? 'new-password' : 'current-password'}
                    placeholder="At least 6 characters"
                    onKeyDown={(e) => e.key === 'Enter' && submitAuth()}
                  />
                </div>
                {authMsg && <div className="form-info">{authMsg}</div>}
                <button className="solid-btn" disabled={authBusy} onClick={submitAuth}>
                  {authBusy ? 'Working…' : mode === 'up' ? 'Create account' : 'Sign in'}
                </button>
                <p className="muted small">
                  New accounts may ask you to confirm your email (check the inbox). If your Supabase project has <strong>Confirm email</strong> turned off under Authentication
                  → Providers → Email, you are signed in immediately. Any data you imported in local mode is uploaded to your account automatically on first sign-in.
                </p>
              </>
            )}
          </section>

          {/* Profile */}
          <section className="settings-section">
            <h3>Profile</h3>
            <p className="muted small">Used for age- and sex-specific reference norms (VO₂max percentiles, body fat ranges). The export fills these in when present; you can override them.</p>
            <div className="field-row">
              <div className="field">
                <label>Sex</label>
                <select value={sex} onChange={(e) => setSex(e.target.value as Profile['sex'] | '')}>
                  <option value="">Not set</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="field">
                <label>Date of birth</label>
                <input value={dob} onChange={(e) => setDob(e.target.value)} type="date" />
              </div>
              <div className="field">
                <label>Height (cm)</label>
                <input value={height} onChange={(e) => setHeight(e.target.value)} type="number" inputMode="decimal" placeholder="178" />
              </div>
            </div>
            <div className="row-actions">
              <button className="solid-btn" onClick={submitProfile}>
                Save profile
              </button>
              {profMsg && <span className="form-info inline">{profMsg}</span>}
            </div>
          </section>

          <section className="settings-section">
            <h3>Privacy</h3>
            <p className="muted small">
              Parsing happens in your browser. In local mode your health data never touches a server. In cloud mode only the per-day summaries, profile and report
              snapshots are stored in your own Supabase project; the raw export file is never uploaded. The anon key in this app is designed to be public — row-level
              security is what protects your rows.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
