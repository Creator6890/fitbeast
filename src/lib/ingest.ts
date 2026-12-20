// Import orchestration: turns the files a user drops (Apple export.xml, WHOOP CSVs / ZIP, Fitbit
// Takeout ZIP / JSON / CSV) into the shared per-day model. Runs in the parser worker; nothing
// here touches the network.
import { parseHealthFile } from './parser';
import { parseWhoop } from './whoop';
import { isFitbitFile, looksLikeFitbit, parseFitbit } from './fitbit';
import { listZip, readZip, baseName, decodeText } from './zip';
import { SOURCE_LABELS, type DayMetrics, type Profile, type SourceKind, type SourceParseResult, type VirtualFile } from './types';

export interface IngestStats {
  records: number;
  parsed: number;
  skipped: number;
  workouts: number;
  days: number;
  firstDay?: string;
  lastDay?: string;
}

export interface IngestResult {
  source: SourceKind;
  label: string;
  days: Record<string, DayMetrics>;
  profile: Profile;
  stats: IngestStats;
  warnings: string[];
  eventDates: Record<string, string[]>;
  bytes: number;
  /** Input file names as the user picked them. */
  files: string[];
  /** File paths that actually contributed records. */
  filesUsed: string[];
}

export type IngestProgress = (bytesRead: number, total: number, note?: string) => void;

const WHOOP_BASE = /^(physiological_cycles|sleeps|workouts|journal_entries)\.csv$/;

const isZipName = (n: string) => /\.zip$/i.test(n);
const isXmlName = (n: string) => /\.xml$/i.test(n);

const readArrayBuffer = (file: Blob): Promise<ArrayBuffer> =>
  typeof file.arrayBuffer === 'function'
    ? file.arrayBuffer()
    : new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result as ArrayBuffer);
        fr.onerror = () => reject(fr.error || new Error('Could not read file'));
        fr.readAsArrayBuffer(file);
      });

/** Decide what a ZIP holds from its entry names. Throws with a helpful message otherwise. */
function planZip(zipFile: string, names: string[]): SourceKind {
  const bases = names.map(baseName);
  const hasWhoop = bases.some((n) => WHOOP_BASE.test(n));
  const hasFitbit = bases.some(looksLikeFitbit);
  const hasAppleXml = bases.some((n) => n === 'export.xml' || n === 'export_cda.xml');

  if (hasAppleXml && !hasWhoop && !hasFitbit) {
    throw new Error(
      `${zipFile} is an Apple Health export.zip. Unzip it first (double-click on a Mac, or run  unzip export.zip export.xml ) and choose export.xml inside.`,
    );
  }
  if (hasWhoop && hasFitbit) {
    throw new Error(`${zipFile} mixes WHOOP and Fitbit files. Import them separately.`);
  }
  if (hasWhoop) return 'whoop';
  if (hasFitbit) return 'fitbit';
  // WHOOP CSVs can be renamed in non-English exports — let the WHOOP parser sniff the headers.
  if (bases.some((n) => n.endsWith('.csv'))) return 'whoop';
  throw new Error(
    `${zipFile} doesn't contain WHOOP CSVs or a Fitbit Google Takeout. Apple Health exports are export.xml; Fitbit Takeout ZIPs hold "Global Export Data" JSON files; WHOOP exports hold physiological_cycles.csv, sleeps.csv and workouts.csv.`,
  );
}

function whoopZipFilter(name: string): boolean {
  const b = baseName(name);
  return b.endsWith('.csv') && !b.includes('journal');
}

/** True when loose CSVs look like WHOOP by their header row. */
function sniffWhoopHeaders(virtual: VirtualFile[]): boolean {
  for (const v of virtual) {
    if (!/\.csv$/i.test(v.name)) continue;
    const head = decodeText(v.bytes.slice(0, 4096)).toLowerCase();
    if (/recovery score|cycle start time|sleep onset|day strain|activity strain|sleep performance/.test(head)) return true;
  }
  return false;
}

export async function ingestFiles(files: File[], onProgress?: IngestProgress): Promise<IngestResult> {
  if (!files.length) throw new Error('No file selected.');
  const names = files.map((f) => f.name);
  const totalBytes = files.reduce((s, f) => s + f.size, 0);

  // ---------- Apple Health export.xml (streamed, one file) ----------
  const xmlFiles = files.filter((f) => isXmlName(f.name));
  if (xmlFiles.length) {
    if (files.length > 1) {
      throw new Error('Choose the Apple Health export.xml by itself. Import WHOOP and Fitbit files in a separate step.');
    }
    const f = xmlFiles[0];
    const res = await parseHealthFile(f, (b, t) => onProgress?.(b, t));
    const keys = Object.keys(res.days).sort();
    return {
      source: 'apple',
      label: SOURCE_LABELS.apple,
      days: res.days,
      profile: res.profile,
      stats: {
        records: res.stats.records,
        parsed: res.stats.parsed,
        skipped: res.stats.skipped,
        workouts: res.stats.workouts,
        days: res.stats.days,
        firstDay: keys[0],
        lastDay: keys[keys.length - 1],
      },
      warnings: res.warnings,
      eventDates: res.eventDates,
      bytes: res.bytes,
      files: names,
      filesUsed: [f.name],
    };
  }

  // ---------- WHOOP / Fitbit: virtualise loose files and ZIP entries ----------
  const loose: VirtualFile[] = [];
  const fromZips: VirtualFile[] = [];
  const zipKinds = new Set<SourceKind>();
  const warnings: string[] = [];

  for (const file of files) {
    if (isZipName(file.name)) {
      if (file.size > 900 * 1024 * 1024) {
        throw new Error(`${file.name} is over 900 MB. Split the Takeout archive or import the smaller parts first.`);
      }
      onProgress?.(0, 0, `Reading ${file.name}…`);
      const buf = new Uint8Array(await readArrayBuffer(file));
      const entryNames = listZip(buf);
      // Provisional inflate of only the CSV headers is avoided: decide from names first.
      const kind = planZip(file.name, entryNames);
      zipKinds.add(kind);
      onProgress?.(0, 0, `Unzipping ${file.name}…`);
      const filter = kind === 'whoop' ? whoopZipFilter : (n: string) => isFitbitFile(n);
      const entries = readZip(buf, filter);
      for (const e of entries) fromZips.push({ name: e.name, bytes: e.data });
      if (!entries.length) warnings.push(`${file.name} contained no ${kind === 'whoop' ? 'WHOOP CSV' : 'Fitbit data'} files.`);
    } else {
      loose.push({ name: file.name, bytes: new Uint8Array(await readArrayBuffer(file)) });
    }
  }

  const virtual: VirtualFile[] = [...fromZips, ...loose];
  if (!virtual.length) {
    throw new Error('No readable files were found. Choose an Apple Health export.xml, a WHOOP export ZIP/CSVs, or Fitbit Takeout files (ZIP, JSON, CSV).');
  }
  for (const v of loose) {
    if (v.name && !/\.(csv|json)$/i.test(v.name)) {
      throw new Error(`Unsupported file type: ${v.name}. Use Apple Health export.xml, WHOOP CSV/ZIP, or Fitbit Takeout JSON/CSV/ZIP.`);
    }
  }

  // ---------- decide the source ----------
  const looseBases = loose.map((v) => baseName(v.name));
  const zipKind = zipKinds.size === 1 ? [...zipKinds][0] : zipKinds.size > 1 ? null : undefined;
  if (zipKinds.size > 1) throw new Error('Those ZIPs mix WHOOP and Fitbit exports. Import one source at a time.');
  let kind: SourceKind;
  if (zipKind) {
    kind = zipKind;
    // If loose files of another kind were also picked, refuse rather than silently drop them.
    if (looseBases.some(looksLikeFitbit) && kind !== 'fitbit') throw new Error('Those files mix Fitbit and WHOOP data. Import one source at a time.');
    if (looseBases.some((b) => WHOOP_BASE.test(b)) && kind !== 'whoop') throw new Error('Those files mix Fitbit and WHOOP data. Import one source at a time.');
  } else if (looseBases.some(looksLikeFitbit)) {
    kind = 'fitbit';
    if (looseBases.some((b) => WHOOP_BASE.test(b))) throw new Error('Those files mix Fitbit and WHOOP data. Import one source at a time.');
  } else if (looseBases.some((b) => WHOOP_BASE.test(b)) || sniffWhoopHeaders(loose)) {
    kind = 'whoop';
  } else if (looseBases.some((b) => b.endsWith('.csv'))) {
    kind = 'whoop';
  } else {
    throw new Error(
      'Unrecognised files. Choose Apple Health export.xml, a WHOOP export (ZIP or CSV files), or Fitbit Takeout files (Global Export Data JSON, _GoogleData CSV or the Takeout ZIP).',
    );
  }

  onProgress?.(0, 0, kind === 'whoop' ? 'Parsing WHOOP export…' : 'Parsing Fitbit export…');
  const res: SourceParseResult = kind === 'whoop' ? parseWhoop(virtual) : parseFitbit(virtual);
  const keys = Object.keys(res.days).sort();
  if (!keys.length) {
    const why = res.warnings[0] ? ` ${res.warnings[0]}` : '';
    throw new Error(
      kind === 'whoop'
        ? `No WHOOP records were found in those files.${why} A WHOOP export ZIP holds physiological_cycles.csv, sleeps.csv and workouts.csv.`
        : `No Fitbit records were found in those files.${why} Fitbit Takeout ZIPs hold Global Export Data JSON files or _GoogleData CSV files.`,
    );
  }

  return {
    source: kind,
    label: SOURCE_LABELS[kind],
    days: res.days,
    profile: {},
    stats: {
      records: res.stats.records,
      parsed: res.stats.parsed,
      skipped: res.stats.skipped,
      workouts: res.stats.workouts,
      days: keys.length,
      firstDay: keys[0],
      lastDay: keys[keys.length - 1],
    },
    warnings: [...warnings, ...res.warnings],
    eventDates: {},
    bytes: totalBytes,
    files: names,
    filesUsed: res.filesUsed,
  };
}
