/// <reference lib="webworker" />
// Web Worker: parses a File/Blob in byte slices so the UI thread never blocks and memory stays
// bounded. Uses slice + arrayBuffer (no Streams API) so it works in Safari as well as Chromium.
import { parseHealthFile } from './lib/parser';

self.onmessage = async (ev: MessageEvent<{ file: File }>) => {
  const file = ev.data.file;
  try {
    const res = await parseHealthFile(file, (bytesRead, total) => {
      (self as unknown as Worker).postMessage({ type: 'progress', bytesRead, total });
    });
    (self as unknown as Worker).postMessage({ type: 'done', result: res });
  } catch (e) {
    const err = e instanceof Error ? e : null;
    (self as unknown as Worker).postMessage({
      type: 'error',
      message: err ? err.message : String(e),
      stack: err?.stack,
    });
  }
};
