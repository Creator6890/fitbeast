import { useState } from 'react';
import type { Profile } from '../lib/types';
import type { SupabaseConfig } from '../lib/store';

interface Props {
  config: SupabaseConfig | null;
  onSaveConfig: (c: SupabaseConfig | null) => void;
  userEmail?: string;
  onOpenAccount: () => void;
  profile: Profile;
  onSaveProfile: (p: Profile) => Promise<void>;
  onClose: () => void;
}

export default function SettingsView({ config, onSaveConfig, userEmail, onOpenAccount, profile, onSaveProfile, onClose }: Props) {
  const [url, setUrl] = useState(config?.url ?? '');
  const [key, setKey] = useState(config?.anonKey ?? '');
  const [cfgErr, setCfgErr] = useState<string | null>(null);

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
    if (k.length < 30 || (!k.startsWith('eyJ') && !k.startsWith('sb_publishable_'))) {
      setCfgErr('That does not look like the anon/public key (starts with "eyJ" for legacy keys or "sb_publishable_").');
      return;
    }
    setCfgErr(null);
    onSaveConfig({ url: u, anonKey: k });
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
                  Connected. Accounts and data live in the Supabase project with row-level security — each signed-in user can only read and write their own rows. This
                  app ships pre-connected; you only need to touch this if you want to use a different Supabase project.
                </p>
                <div className="row-actions">
                  <button className="ghost-btn" onClick={onOpenAccount}>
                    Account &amp; sync
                  </button>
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
                  Optional: with a Supabase project your reports sync across devices. Without it the app is fully functional in local mode — everything stays in this
                  browser. Setup takes about three minutes:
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
            <h3>Account &amp; sync</h3>
            {!config ? (
              <p className="muted small">Connect Supabase above to enable sign-in and sync. Local mode needs no account.</p>
            ) : (
              <>
                <div className="kv">
                  <span>Status</span>
                  <strong>{userEmail ? `Signed in as ${userEmail}` : 'Not signed in — using local mode'}</strong>
                </div>
                <div className="row-actions">
                  <button className="solid-btn" onClick={onOpenAccount}>
                    {userEmail ? 'Manage account & sync' : 'Sign in or create account'}
                  </button>
                </div>
                <p className="muted small">Accounts sync daily summaries, profile and report snapshots across devices. Forgot password, delete account and sync controls live there.</p>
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
              Parsing happens in your browser. In local mode your health data never touches a server. With an account, only the per-day summaries, profile and report
              snapshots are stored in the Supabase project; the raw export file is never uploaded. The anon/publishable key in this app is designed to be public —
              row-level security is what protects your rows.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
