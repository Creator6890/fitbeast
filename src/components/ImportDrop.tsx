import { useRef, useState } from 'react';

interface Props {
  onFiles: (files: File[]) => void;
  busy: boolean;
  progress: number;
  total: number;
  fileName?: string;
  note?: string;
  error?: string | null;
  compact?: boolean;
}

const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

export default function ImportDrop({ onFiles, busy, progress, total, fileName, note, error, compact }: Props) {
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const pick = (list: FileList | File[] | null | undefined) => {
    const arr = Array.from(list || []);
    if (arr.length) onFiles(arr);
  };

  const pct = total > 0 ? Math.min(100, Math.round((progress / total) * 100)) : 0;

  return (
    <div
      className={`dropzone ${over ? 'dropzone-over' : ''} ${busy ? 'dropzone-busy' : ''} ${compact ? 'dropzone-compact' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!busy) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!busy) pick(e.dataTransfer.files);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".xml,.zip,.csv,.json,text/xml,application/xml,application/zip,text/csv,application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          pick(e.target.files);
          e.target.value = '';
        }}
      />
      {busy ? (
        <div className="drop-progress">
          <div className="drop-progress-head">
            <span className="spinner" />
            <strong>Reading {fileName || 'export'}</strong>
            {total > 0 && <span className="mono">{pct}%</span>}
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: total > 0 ? `${Math.max(3, pct)}%` : '100%' }} />
          </div>
          <div className="drop-progress-sub">
            {note || (total > 0 ? `${mb(progress)} of ${mb(total)} parsed on this device · nothing leaves your browser while parsing` : 'Working on this device…')}
          </div>
        </div>
      ) : (
        <>
          <div className="drop-icon" aria-hidden="true">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 16V4" />
              <path d="m7 9 5-5 5 5" />
              <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
            </svg>
          </div>
          <div className="drop-title">
            Drop an <span className="mono">Apple Health</span>, <span className="mono">WHOOP</span> or <span className="mono">Fitbit</span> export here
          </div>
          <div className="drop-sub">Everything is parsed in a background worker on this device — nothing is uploaded while reading.</div>
          <div className="drop-actions">
            <button className="solid-btn" onClick={() => inputRef.current?.click()}>
              Choose files
            </button>
            <span className="drop-or">or drag them in</span>
          </div>
          <div className="drop-note">
            <strong>Apple Health:</strong> <span className="mono">export.xml</span> from Health → profile → Export All Health Data (unzip <span className="mono">export.zip</span> first).{' '}
            <strong>WHOOP:</strong> App Settings → Data Export → the ZIP you get by email (or its CSVs). <strong>Fitbit:</strong> takeout.google.com → Fitbit / Google Health → drop the
            Takeout ZIP, or its JSON/CSV files. Importing more than one source merges them into one timeline.
          </div>
        </>
      )}
      {error && <div className="drop-error">{error}</div>}
    </div>
  );
}
