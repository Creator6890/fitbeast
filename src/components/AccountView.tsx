import { useState } from 'react';
import { longDay } from './ui';

export type AccountMode = 'signin' | 'signup' | 'forgot' | 'recovery';

export interface AuthReply {
  ok: boolean;
  message?: string;
  confirmationPending?: boolean;
}

export interface AccountSyncInfo {
  lastSyncedAt?: string;
  pendingChanges: number;
  syncing: boolean;
  offline: boolean;
}

interface Props {
  mode: AccountMode;
  setMode: (m: AccountMode) => void;
  userEmail?: string;
  hasConfig: boolean;
  sync: AccountSyncInfo;
  cloudStats: { days: number; firstDay?: string; lastDay?: string };
  onSignIn: (email: string, pw: string) => Promise<AuthReply>;
  onSignUp: (email: string, pw: string) => Promise<AuthReply>;
  onResend: (email: string) => Promise<AuthReply>;
  onForgot: (email: string) => Promise<AuthReply>;
  onUpdatePassword: (pw: string) => Promise<AuthReply>;
  onSignOut: () => void;
  onSyncNow: () => void;
  onDeleteData: () => Promise<AuthReply>;
  onDeleteAccount: () => Promise<AuthReply>;
  onOpenSettings: () => void;
  onClose: () => void;
}

function timeAgo(iso?: string): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleString();
}

export default function AccountView(props: Props) {
  const { mode, setMode, userEmail, hasConfig, sync, cloudStats, onClose } = props;
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);

  const run = async (fn: () => Promise<AuthReply>, after?: () => void) => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const r = await fn();
      if (r.ok) {
        after?.();
        if (r.message) setInfo(r.message);
        if (r.confirmationPending) setPendingEmail(email.trim());
      } else {
        setError(r.message ?? 'Something went wrong. Try again.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submitAuth = () => {
    const em = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return setError('Enter a valid email address.');
    if (pw.length < 6) return setError('Password must be at least 6 characters.');
    if (mode === 'signup') {
      void run(() => props.onSignUp(em, pw));
    } else {
      void run(() => props.onSignIn(em, pw), () => setPw(''));
    }
  };

  const submitForgot = () => {
    const em = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return setError('Enter the email you signed up with.');
    void run(() => props.onForgot(em), () => {
      setInfo('If that email has an account, a reset link is on its way. Open the link on this device to set a new password.');
    });
  };

  const submitNewPassword = () => {
    if (pw.length < 6) return setError('Password must be at least 6 characters.');
    if (pw !== pw2) return setError('The two passwords do not match.');
    void run(() => props.onUpdatePassword(pw), () => {
      setPw('');
      setPw2('');
      setMode('signin');
    });
  };

  const signedInView = !!userEmail && mode !== 'recovery';
  const title = mode === 'recovery' ? 'Set a new password' : signedInView ? 'Account' : mode === 'forgot' ? 'Reset your password' : mode === 'signup' ? 'Create your FitBeast account' : 'Sign in to FitBeast';
  const statusLabel = sync.offline ? 'Offline' : sync.syncing ? 'Syncing…' : sync.pendingChanges > 0 ? `${sync.pendingChanges} change${sync.pendingChanges === 1 ? '' : 's'} pending` : 'Synced';
  const statusTone = sync.offline || sync.pendingChanges > 0 ? 'warn' : sync.syncing ? 'busy' : 'ok';

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Account">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-body">
          {!hasConfig ? (
            <section className="settings-section">
              <h3>Cloud accounts are not configured</h3>
              <p className="muted small">
                This build has no Supabase project attached, so FitBeast is running in local mode (data stays in this browser). To enable accounts, connect a Supabase
                project in Settings.
              </p>
              <button className="solid-btn" onClick={props.onOpenSettings}>
                Open Settings
              </button>
            </section>
          ) : signedInView ? (
            <>
              <section className="account-hero">
                <div className="account-avatar" aria-hidden="true">
                  {(userEmail ?? '?').slice(0, 1).toUpperCase()}
                </div>
                <div className="account-id">
                  <strong>{userEmail}</strong>
                  <span className={`sync-pill sync-${statusTone}`}>
                    <i />
                    {statusLabel}
                  </span>
                </div>
              </section>

              <section className="settings-section">
                <h3>Sync &amp; storage</h3>
                <div className="kv">
                  <span>Days stored in your account</span>
                  <strong>{cloudStats.days}</strong>
                </div>
                {cloudStats.firstDay && (
                  <div className="kv">
                    <span>Date range</span>
                    <strong>
                      {longDay(cloudStats.firstDay)} → {longDay(cloudStats.lastDay ?? cloudStats.firstDay)}
                    </strong>
                  </div>
                )}
                <div className="kv">
                  <span>Last synced</span>
                  <strong>{sync.lastSyncedAt ? timeAgo(sync.lastSyncedAt) : 'not yet this session'}</strong>
                </div>
                {sync.pendingChanges > 0 && (
                  <div className="kv">
                    <span>Waiting to upload</span>
                    <strong>
                      {sync.pendingChanges} change{sync.pendingChanges === 1 ? '' : 's'}
                    </strong>
                  </div>
                )}
                <div className="row-actions">
                  <button className={sync.pendingChanges > 0 ? 'solid-btn' : 'ghost-btn'} disabled={sync.syncing || sync.offline} onClick={props.onSyncNow}>
                    {sync.syncing ? 'Syncing…' : 'Sync now'}
                  </button>
                  <button className="ghost-btn" onClick={props.onSignOut}>
                    Sign out
                  </button>
                </div>
                <p className="muted small">
                  Only per-day summaries, your profile and report snapshots are stored — never the raw export file. Signing out keeps a copy on this device and switches
                  back to local mode.
                </p>
              </section>

              <section className="settings-section">
                <h3>Delete</h3>
                {info && <div className="form-info">{info}</div>}
                {error && <div className="form-error">{error}</div>}
                <div className="row-actions">
                  <button
                    className="ghost-btn ghost-danger"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm('Delete every health summary, import record and report in your account? Your login stays, and nothing changes on this device until you import again.')) return;
                      void run(() => props.onDeleteData(), () => setInfo('Your cloud health data was deleted.'));
                    }}
                  >
                    Delete health data
                  </button>
                  <button
                    className="danger-btn"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm('Delete your account permanently? This removes your login, all cloud health data and the copy stored on this device. This cannot be undone.')) return;
                      void run(() => props.onDeleteAccount());
                    }}
                  >
                    Delete account
                  </button>
                </div>
              </section>
            </>
          ) : mode === 'recovery' ? (
            <section className="settings-section">
              <p className="muted small">You opened a password-reset link. Choose a new password for {userEmail ?? 'your account'}.</p>
              <div className="field">
                <label>New password</label>
                <input value={pw} onChange={(e) => setPw(e.target.value)} type="password" autoComplete="new-password" placeholder="At least 6 characters" />
              </div>
              <div className="field">
                <label>Repeat new password</label>
                <input value={pw2} onChange={(e) => setPw2(e.target.value)} type="password" autoComplete="new-password" placeholder="Same password again" onKeyDown={(e) => e.key === 'Enter' && submitNewPassword()} />
              </div>
              {error && <div className="form-error">{error}</div>}
              {info && <div className="form-info">{info}</div>}
              <button className="solid-btn" disabled={busy} onClick={submitNewPassword}>
                {busy ? 'Saving…' : 'Save new password'}
              </button>
            </section>
          ) : mode === 'forgot' ? (
            <section className="settings-section">
              <p className="muted small">Enter the email you signed up with and we will send a link to reset your password. Open the link on this device.</p>
              <div className="field">
                <label>Email</label>
                <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email" placeholder="you@example.com" onKeyDown={(e) => e.key === 'Enter' && submitForgot()} />
              </div>
              {error && <div className="form-error">{error}</div>}
              {info && <div className="form-info">{info}</div>}
              <div className="row-actions">
                <button className="solid-btn" disabled={busy} onClick={submitForgot}>
                  {busy ? 'Sending…' : 'Send reset link'}
                </button>
                <button className="ghost-btn" onClick={() => { setMode('signin'); setError(null); setInfo(null); }}>
                  Back to sign in
                </button>
              </div>
            </section>
          ) : (
            <section className="settings-section">
              <p className="muted small">
                An account syncs your daily summaries, profile and reports across devices through your own Supabase project. Your Apple Health export file is still
                parsed on this device and never uploaded.
              </p>
              <div className="seg">
                <button className={mode === 'signin' ? 'active' : ''} onClick={() => { setMode('signin'); setError(null); setInfo(null); }}>
                  Sign in
                </button>
                <button className={mode === 'signup' ? 'active' : ''} onClick={() => { setMode('signup'); setError(null); setInfo(null); }}>
                  Create account
                </button>
              </div>
              <div className="field">
                <label>Email</label>
                <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email" placeholder="you@example.com" autoCapitalize="off" spellCheck={false} />
              </div>
              <div className="field">
                <label>Password</label>
                <input
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  type="password"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  placeholder={mode === 'signup' ? 'At least 6 characters' : 'Your password'}
                  onKeyDown={(e) => e.key === 'Enter' && submitAuth()}
                />
              </div>
              {error && <div className="form-error">{error}</div>}
              {info && <div className="form-info">{info}</div>}
              {pendingEmail && (
                <div className="row-actions">
                  <button className="ghost-btn" disabled={busy} onClick={() => void run(() => props.onResend(pendingEmail), () => setInfo('Confirmation email sent again. Check your inbox and spam folder.'))}>
                    Resend confirmation email
                  </button>
                </div>
              )}
              <button className="solid-btn" disabled={busy} onClick={submitAuth}>
                {busy ? 'Working…' : mode === 'signup' ? 'Create account' : 'Sign in'}
              </button>
              <div className="row-actions">
                {mode === 'signin' && (
                  <button className="link-btn" onClick={() => { setMode('forgot'); setError(null); setInfo(null); }}>
                    Forgot password?
                  </button>
                )}
                <button className="link-btn" onClick={onClose}>
                  Continue without an account
                </button>
              </div>
              <p className="muted small">
                {mode === 'signup'
                  ? 'New accounts are signed in immediately on this project. If the project requires email confirmation, you will be asked to confirm before signing in.'
                  : 'Your session stays signed in on this device until you sign out.'}
              </p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
