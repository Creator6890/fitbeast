// ZIP reading for WHOOP / Fitbit exports (and multi-part Google Takeout archives).
// Only the entries the caller wants are inflated: Takeout archives can hold hundreds of MB of
// per-second heart-rate JSON we never need, and inflating everything would exhaust a phone tab.
import { unzipSync } from 'fflate';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** List entry names without inflating any data. */
export function listZip(data: Uint8Array, filter?: (name: string) => boolean): string[] {
  const out: string[] = [];
  unzipSync(data, {
    filter: (f) => {
      if (f.name.endsWith('/')) return false;
      if (!filter || filter(f.name)) out.push(f.name);
      return false; // never inflate while listing
    },
  });
  return out;
}

/** Inflate only the entries whose path passes `filter`. */
export function readZip(data: Uint8Array, filter?: (name: string) => boolean): ZipEntry[] {
  const entries = unzipSync(data, {
    filter: (f) => {
      if (f.name.endsWith('/')) return false;
      return filter ? filter(f.name) : true;
    },
  });
  return Object.keys(entries).map((name) => ({ name, data: entries[name] }));
}

export function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

/** Lower-cased file name without directories. */
export function baseName(path: string): string {
  const i = path.lastIndexOf('/');
  return (i >= 0 ? path.slice(i + 1) : path).toLowerCase();
}
