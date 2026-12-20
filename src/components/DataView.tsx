import type { StoredData } from '../lib/store';
import ImportDrop from './ImportDrop';
import { longDay, shortDay } from './ui';
import type { ImportState } from '../App';
import { listSources } from '../lib/merge';
import { SOURCE_LABELS } from '../lib/types';

const kb = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);

export default function DataView({
  data,
  mode,
  email,
  pendingChanges = 0,
  imp,
  onFiles,
  onClear,
  onGoSettings,
  onGoAccount,
}: {
  data: StoredData;
  mode: 'local' | 'cloud';
  email?: string;
  pendingChanges?: number;
  imp: ImportState;
  onFiles: (files: File[]) => void;
  onClear: () => void;
  onGoSettings: () => void;
  onGoAccount: () => void;
}) {
  const days = Object.keys(data.days).sort();
  const lastImport = data.imports[0];
  const sources = listSources(data.sources);

  return (
    <div className="stack">
      <section>
        <div className="section-head">
          <div>
            <h2>Import health data</h2>
            <p>
              Apple Health <span className="mono">export.xml</span>, WHOOP export (ZIP or CSVs) or Fitbit Google Takeout (ZIP or JSON/CSV files). Re-importing a source refreshes its
              days; different sources merge into one timeline — Apple Health wins, WHOOP fills gaps, Fitbit fills the rest.
            </p>
          </div>
          <span className={`mode-badge ${mode === 'cloud' ? 'cloud' : ''} ${pendingChanges > 0 ? 'pending' : ''}`}>
            {mode === 'cloud' ? `Synced · ${email ?? 'account'}` : 'On this device only'}
          </span>
        </div>
        <ImportDrop onFiles={onFiles} busy={imp.busy} progress={imp.progress} total={imp.total} fileName={imp.fileName} note={imp.note} error={imp.error} />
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

        <section className="card source-card">
          <h3>Sources</h3>
          {sources.length === 0 ? (
            days.length > 0 ? (
              <div className="source-list">
                <div className="source-row">
                  <span className="source-dot src-merged" aria-hidden="true" />
                  <div className="source-copy">
                    <strong>Combined timeline</strong>
                    <span>
                      {days.length} day{days.length === 1 ? '' : 's'} · {shortDay(days[0])} – {shortDay(days[days.length - 1])} {days[days.length - 1].slice(0, 4)}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="muted small">No sources yet — import a file above.</p>
            )
          ) : (
            <div className="source-list">
              {sources.map((src) => (
                <div className="source-row" key={src.kind}>
                  <span className={`source-dot src-${src.kind}`} aria-hidden="true" />
                  <div className="source-copy">
                    <strong>{SOURCE_LABELS[src.kind]}</strong>
                    <span>
                      {src.dayCount} day{src.dayCount === 1 ? '' : 's'} · {src.workouts} workout{src.workouts === 1 ? '' : 's'}
                      {src.firstDay ? ` · ${shortDay(src.firstDay)} – ${shortDay(src.lastDay!)} ${src.lastDay!.slice(0, 4)}` : ''}
                    </span>
                  </div>
                  <span className="source-file mono" title={src.fileName}>
                    {src.fileName}
                  </span>
                </div>
              ))}
            </div>
          )}
          {sources.length === 0 && days.length > 0 && (
            <p className="muted small">
              This timeline came from your account, which stores the merged days. The per-source breakdown stays on the device that imported; import a source here to see it
              listed separately.
            </p>
          )}
          <p className="muted small">
            Apple Health takes priority when two sources record the same metric for a day (so a walk is never counted twice); WHOOP adds recovery %, HRV, sleep and workouts where Apple
            has nothing; Fitbit fills whatever is still missing. Sleep stages always come from a single source per night.
          </p>
        </section>

        <section className="card">
          <h3>How to export each band</h3>
          <ol className="howto">
            <li>
              <strong>Apple Health:</strong> Health app → profile picture → <strong>Export All Health Data</strong> → unzip <span className="mono">export.zip</span> and drop{' '}
              <span className="mono">export.xml</span>.
            </li>
            <li>
              <strong>WHOOP:</strong> WHOOP app → More → App Settings → <strong>Data Export</strong> → Create Export → email link with a ZIP (<span className="mono">physiological_cycles.csv</span>,{' '}
              <span className="mono">sleeps.csv</span>, <span className="mono">workouts.csv</span>). Drop the ZIP as-is or the CSVs.
            </li>
            <li>
              <strong>Fitbit:</strong> takeout.google.com → tick <strong>Fitbit</strong> (or Google Health) → export → download the ZIP(s) → drop the ZIP or the files from{' '}
              <span className="mono">Global Export Data</span> / <span className="mono">_GoogleData</span> folders.
            </li>
          </ol>
          <p className="muted small">
            Exports can be 100–800 MB (Apple) or hundreds of files (Fitbit). Everything is parsed on this device; Fitbit's per-second heart-rate files and WHOOP's journal are skipped on
            purpose.
          </p>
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
                  <th>Source</th>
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
                    <td data-label="Source">{im.source ? SOURCE_LABELS[im.source] : 'Apple Health'}</td>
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
