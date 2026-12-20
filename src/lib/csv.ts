// Minimal CSV reader for health exports (WHOOP: comma, quoted fields, CRLF, UTF-8 BOM).

/** Parse CSV text into rows of raw cell strings. Handles quoted fields with embedded commas,
 *  quotes ("") and newlines. Empty trailing lines are dropped. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

/** "Recovery score %" → "recovery_score_pct", "Deep (SWS) duration (min)" → "deep_duration",
 *  "Cycle start time" → "cycle_start_time". Unit parentheses are dropped so header variants
 *  ("Resting heart rate (bpm)" vs "resting_heart_rate") normalise similarly. */
export function normHeader(h: string): string {
  return h
    .replace(/^\ufeff/, '')
    .trim()
    .toLowerCase()
    .replace(/%/g, ' pct ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Split a CSV into header → column index map plus normalised header list. */
export interface CsvTable {
  headers: string[];
  norm: string[];
  rows: string[][];
}

export function toTable(rows: string[][]): CsvTable | null {
  if (!rows.length) return null;
  const headers = rows[0].map((h) => h.trim());
  return { headers, norm: headers.map(normHeader), rows: rows.slice(1) };
}

/** Column index matching any of the exact normalised names, then any column containing one. */
export function col(t: CsvTable, ...names: string[]): number {
  for (const n of names) {
    const i = t.norm.indexOf(n);
    if (i >= 0) return i;
  }
  for (const n of names) {
    const i = t.norm.findIndex((h) => h.includes(n));
    if (i >= 0) return i;
  }
  return -1;
}

export function cell(row: string[], idx: number): string {
  if (idx < 0 || idx >= row.length) return '';
  return (row[idx] ?? '').trim();
}

export function numCell(row: string[], idx: number): number | undefined {
  const s = cell(row, idx);
  if (!s) return undefined;
  const v = Number(s.replace(/,/g, ''));
  return isFinite(v) ? v : undefined;
}
