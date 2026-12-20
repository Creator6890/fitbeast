/// <reference lib="webworker" />
// Web Worker: streams a File/Blob through the parser so the UI thread never blocks.
import { parseHealthStream } from './lib/parser';

self.onmessage = async (ev: MessageEvent<{ file: File }>) => {
  const file = ev.data.file;
  try {
    const stream = file.stream().pipeThrough(new TextDecoderStream()) as ReadableStream<string>;
    let last = 0;
    const res = await parseHealthStream(stream, (bytes) => {
      const now = Date.now();
      if (now - last > 120) {
        last = now;
        (self as unknown as Worker).postMessage({ type: 'progress', bytesRead: bytes, total: file.size });
      }
    });
    (self as unknown as Worker).postMessage({ type: 'done', result: res });
  } catch (e) {
    (self as unknown as Worker).postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
