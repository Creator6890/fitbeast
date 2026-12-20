/// <reference lib="webworker" />
// Web Worker: parses dropped files (Apple Health export.xml, WHOOP CSVs/ZIP, Fitbit Takeout
// JSON/CSV/ZIP) off the UI thread. Apple XML is read in fixed byte slices so multi-hundred-MB
// exports stay bounded in memory and Safari-safe (no Streams API).
import { ingestFiles, type IngestProgress, type IngestResult } from './lib/ingest';

export type WorkerRequest = { files: File[] };
export type WorkerResponse =
  | { type: 'progress'; bytesRead: number; total: number; note?: string }
  | { type: 'done'; result: IngestResult }
  | { type: 'error'; message: string; stack?: string };

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const post = (m: WorkerResponse) => (self as unknown as Worker).postMessage(m);
  try {
    const files = ev.data.files || [];
    const progress: IngestProgress = (bytesRead, total, note) => post({ type: 'progress', bytesRead, total, note });
    const res = await ingestFiles(files, progress);
    post({ type: 'done', result: res });
  } catch (e) {
    const err = e instanceof Error ? e : null;
    post({ type: 'error', message: err ? err.message : String(e), stack: err?.stack });
  }
};
