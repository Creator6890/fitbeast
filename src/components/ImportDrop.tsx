import { useRef, useState } from 'react';

interface Props {
  onFile: (f: File) => void;
  busy: boolean;
  progress: number;
  total: number;
  fileName?: string;
  error?: string | null;
  compact?: boolean;
}

const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

export default function ImportDrop({ onFile, busy, progress, total, fileName, error, compact }: Props) {
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const pick = (f: File | undefined | null) => {
    if (!f) return;
    if (/\.zip$/i.test(f.name)) {
      onFile(f); // App shows the unzip instruction
      return;
    }
    if (!/\.xml$/i.test(f.name)) {
      onFile(f); // App validates and explains
      return;
    }
    onFile(f);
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
        if (!busy) pick(e.dataTransfer.files?.[0]);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".xml,text/xml,application/xml"
        style={{ display: 'none' }}
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {busy ? (
        <div className="drop-progress">
          <div className="drop-progress-head">
            <span className="spinner" />
            <strong>Reading {fileName || 'export.xml'}</strong>
            <span className="mono">{pct}%</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${Math.max(3, pct)}%` }} />
          </div>
          <div className="drop-progress-sub">
            {mb(progress)} of {mb(total)} parsed on this device · nothing leaves your browser while parsing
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
          <div className="drop-title">Drop your Apple Health <span className="mono">export.xml</span> here</div>
          <div className="drop-sub">A 300 MB file takes a few seconds — it is parsed in a background worker on this device.</div>
          <div className="drop-actions">
            <button className="solid-btn" onClick={() => inputRef.current?.click()}>
              Choose export.xml
            </button>
            <span className="drop-or">or drag it in</span>
          </div>
          <div className="drop-note">
            Have <span className="mono">export.zip</span> from iPhone → Health → profile → Export All Health Data? Unzip it first (double-click on a Mac) and pick{' '}
            <span className="mono">export.xml</span> inside.
          </div>
        </>
      )}
      {error && <div className="drop-error">{error}</div>}
    </div>
  );
}
