import type { StoredData } from '../lib/store';
import ImportDrop from './ImportDrop';
import { longDay } from './ui';
import type { ImportState } from '../App';

const kb = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);

export default function DataView({
  data,
  mode,
  email,
  pendingChanges = 0,
  imp,
  onFile,
  onClear,
  onGoSettings,
  onGoAccount,
}: {
  data: StoredData;
  mode: 'local' | 'cloud';
  email?: string;
  pendingChanges?: number;
  imp: ImportState;
  onFile: (f: File) => void;
  onClear: () => void;
  onGoSettings: () => void;
  onGoAccount: () => void;
}) {
  const days = Object.keys(data.days).sort();
  const lastImport = data.imports[0];

  return (
    <div className="stack">
      <section>
        <div className="section-head">
          <div>
            <h2>Import Apple Health data</h2>
            <p>Re-importing a newer export merges it in: days present in both are replaced by the newer values.</p>
          </div>
          <span className={`mode-badge ${mode === 'cloud' ? 'cloud' : ''} ${pendingChanges > 0 ? 'pending' : ''}`}>
            {mode === 'cloud' ? `Synced · ${email ?? 'account'}` : 'On this device only'}
          </span>
        </div>
        <ImportDrop onFile={onFile} busy={imp.busy} progress={imp.progress} total={imp.total} fileName={imp.fileName} error={imp.error} />
      </section>

      <div className="data-grid">
        <section className="card">
          <h3>Dataset</h3>
          <div className="kv">
            <span>Days stored</span>
            <strong>{days.length}</strong>
          </div>
          <div className="kv">
            <span>Date range</span>
            <strong>{days.length ? `${longDay(days[0])} → ${longDay(days[days.length - 1])}` : '—'}</strong>
          </div>
          <div className="kv">
            <span>Last import</span>
            <strong>{lastImport ? new Date(lastImport.importedAt).toLocaleString() : '—'}</strong>
          </div>
          <div className="kv">
            <span>Records last import</span>
            <strong>{lastImport ? lastImport.recordCount.toLocaleString('en-US') : '—'}</strong>
          </div>
          <div className="kv">
            <span>Storage</span>
            <strong>{mode === 'cloud' ? 'Supabase account + local mirror' : 'IndexedDB on this browser'}</strong>
          </div>
          {pendingChanges > 0 && (
            <div className="kv">
              <span>Waiting to sync</span>
              <strong>
                {pendingChanges} change{pendingChanges === 1 ? '' : 's'}
              </strong>
            </div>
          )}
          {mode === 'local' && (
            <>
              <p className="muted small">
                Local mode keeps the parsed daily summaries in this browser only — nothing has left this device. Sign in to sync the same data to every device you use.
              </p>
              <div className="row-actions">
                <button className="solid-btn" onClick={onGoAccount}>
                  Sign in or create account
                </button>
                <button className="ghost-btn" onClick={onGoSettings}>
                  Cloud settings
                </button>
              </div>
            </>
          )}
        </section>

        <section className="card">
          <h3>How to export from your iPhone</h3>
          <ol className="howto">
            <li>Open the <strong>Health</strong> app → tap your profile picture (top right).</li>
            <li>Tap <strong>Export All Health Data</strong> → confirm. It builds <span className="mono">export.zip</span> and opens the share sheet (this can take a minute).</li>
            <li>AirDrop or save it to your Mac, then double-click the zip to get <span className="mono">export.xml</span> (or run <span className="mono">unzip export.zip export.xml</span>).</li>
            <li>Drop <span className="mono">export.xml</span> above. Parsing happens on this device.</li>
          </ol>
          <p className="muted small">Tip: exports can be 100–800 MB if you have years of data. The parser streams the file and keeps only per-day totals, so memory use stays small.</p>
        </section>
      </div>

      <section>
        <h2 className="picker-title">Import history</h2>
        {data.imports.length === 0 ? (
          <p className="muted">No imports yet.</p>
        ) : (
          <div className="table-wrap card">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>File</th>
                  <th>Size</th>
                  <th>Records</th>
                  <th>Days</th>
                  <th>Range</th>
                </tr>
              </thead>
              <tbody>
                {data.imports.map((im, i) => (
                  <tr key={im.id ?? i}>
                    <td data-label="When">{new Date(im.importedAt).toLocaleString()}</td>
                    <td data-label="File" className="mono">{im.fileName}</td>
                    <td data-label="Size">{kb(im.fileBytes)}</td>
                    <td data-label="Records">{im.recordCount.toLocaleString('en-US')}</td>
                    <td data-label="Days">{im.dayCount}</td>
                    <td data-label="Range">{im.firstDay ? `${im.firstDay} → ${im.lastDay}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="danger-zone card">
        <div>
          <h3>Delete health data</h3>
          <p className="muted">
            {mode === 'cloud'
              ? 'Removes every daily summary, import record and report snapshot stored under your account (and the copy on this device). Your login stays.'
              : 'Removes the parsed data from this browser.'}{' '}
            Export again from Apple Health if you change your mind.
          </p>
        </div>
        <button className="danger-btn" onClick={onClear}>
          Delete {mode === 'cloud' ? 'cloud' : 'local'} data
        </button>
      </section>
    </div>
  );
}
