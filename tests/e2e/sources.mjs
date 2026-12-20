// Multi-source import E2E (WebKit, iPhone 14 Pro): Apple XML + WHOOP ZIP/CSV + Fitbit Takeout ZIP/JSON.
// Setup: npm i --no-save playwright && npx playwright install webkit
// Fixtures: node tests/e2e/make-source-fixtures.mjs   (writes to /tmp/fitbeast-src-fixtures)
// Run:     node tests/e2e/sources.mjs https://creator6890.github.io/fitbeast/
// Needs samples/sample-healthy.xml (npm run samples).
// Browser E2E: multi-source import (Apple XML + WHOOP ZIP/CSV + Fitbit Takeout ZIP/JSON) on WebKit iPhone.
import { webkit, devices } from 'playwright';
import { mkdirSync } from 'node:fs';

const URL = process.argv[2] || 'http://localhost:4173/';
const FX = process.env.SOURCES_FX || '/tmp/fitbeast-src-fixtures';
const SAMPLE = process.env.FITBEAST_SAMPLE || `${process.cwd()}/samples/sample-healthy.xml`;
const SHOTS = process.env.SOURCES_SHOTS || '/tmp/fitbeast-src-shots';
mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? ' — ' + extra : ''}`);
};
const errs = [];

const browser = await webkit.launch();
const ctx = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await ctx.newPage();
page.on('pageerror', (e) => errs.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });

// read the local mirror straight out of IndexedDB
const readData = () =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const r = indexedDB.open('fitbeast', 1);
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains('kv')) return resolve(null);
          const tx = db.transaction('kv', 'readonly');
          const g = tx.objectStore('kv').get('data');
          g.onsuccess = () => {
            const d = g.result;
            if (!d) return resolve(null);
            const sources = {};
            for (const k of Object.keys(d.sources || {})) {
              const s = d.sources[k];
              sources[k] = { dayCount: s.dayCount, dayKeys: Object.keys(s.days), days: s.days };
            }
            resolve({ dayKeys: Object.keys(d.days), days: d.days, sources, imports: (d.imports || []).map((i) => ({ fileName: i.fileName, source: i.source, count: i.recordCount })) });
          };
          g.onerror = () => reject(g.error);
        };
      }),
  );
const readSourceDay = (kind, day) =>
  page.evaluate(
    ([k, d]) =>
      new Promise((resolve) => {
        const r = indexedDB.open('fitbeast', 1);
        r.onsuccess = () => {
          const g = r.result.transaction('kv', 'readonly').objectStore('kv').get('data');
          g.onsuccess = () => resolve(g.result?.sources?.[k]?.days?.[d] ?? null);
        };
      }),
    [kind, day],
  );

const toastText = async () => (await page.locator('.toast').innerText().catch(() => '')) || '';
const waitToast = async (re, timeout = 45000) => {
  await page.waitForFunction(
    (src) => new RegExp(src).test(document.querySelector('.toast')?.innerText || ''),
    re,
    { timeout },
  );
  return toastText();
};
const waitImported = async (re) => {
  await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('.toast')?.innerText || ''), re, { timeout: 60000 });
  await page.waitForTimeout(500);
  return toastText();
};
const upload = async (files) => {
  await page.setInputFiles('input[type=file]', files);
};
const dismissToast = async () => {
  const t = page.locator('.toast');
  if (await t.count()) await t.click().catch(() => {});
  await page.waitForTimeout(200);
};
const openData = async () => {
  const desktopTabs = page.locator('.tabs button', { hasText: 'Data' });
  if (await desktopTabs.first().isVisible().catch(() => false)) await desktopTabs.click();
  else await page.locator('.bottom-nav button', { hasText: 'Data' }).tap();
  await page.waitForSelector('.data-grid');
  await page.waitForTimeout(300);
};
const openCalendar = async () => {
  const desktopTabs = page.locator('.tabs button', { hasText: 'Calendar' });
  if (await desktopTabs.first().isVisible().catch(() => false)) await desktopTabs.click();
  else await page.locator('.bottom-nav button', { hasText: 'Calendar' }).tap();
  await page.waitForSelector('.cal-grid, .cal-day-hero');
  await page.waitForTimeout(400);
};

await page.goto(URL, { waitUntil: 'networkidle' });
await page.evaluate(() => new Promise((res) => { const r = indexedDB.deleteDatabase('fitbeast'); r.onsuccess = r.onerror = r.onblocked = () => res(); }));
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(600);

// ---------- 1. Apple Health baseline ----------
await upload(SAMPLE);
await page.waitForFunction(() => document.body.innerText.includes('Key numbers'), null, { timeout: 45000 });
await page.waitForTimeout(600);
let d = await readData();
const appleDays = d.dayKeys.length;
check('Apple import stored 120 days + source entry', appleDays === 120 && d.sources.apple?.dayCount === 120, `${appleDays} days, source ${d.sources.apple?.dayCount}`);
check('import meta tagged source=apple', d.imports[0]?.source === 'apple' && d.imports[0]?.fileName === 'sample-healthy.xml', JSON.stringify(d.imports[0]));
const appleSteps16 = d.days['2026-12-16']?.steps;
const appleRhr16 = d.days['2026-12-16']?.restingHr;
await dismissToast();
await openData();
const srcText0 = await page.locator('.source-card').innerText();
check('Sources card lists Apple Health on mobile', /Apple Health/.test(srcText0) && /120 days/.test(srcText0), srcText0.replace(/\n+/g, ' | ').slice(0, 120));

// ---------- 2. WHOOP ZIP ----------
await upload(`${FX}/whoop-export.zip`);
const toastW = await waitImported(/WHOOP/);
check('WHOOP zip toast reports the import', /Imported .* WHOOP records across 7 days \(2 workouts\)/.test(toastW), toastW.slice(0, 140));
d = await readData();
check('WHOOP added 2 new days past the Apple range', d.dayKeys.length === appleDays + 2 && d.dayKeys.includes('2026-12-21') && d.dayKeys.includes('2026-12-20'), `${d.dayKeys.length} days, last ${d.dayKeys[d.dayKeys.length - 1]}`);
check('WHOOP source entry kept its own 7 days', d.sources.whoop?.dayCount === 7, String(d.sources.whoop?.dayCount));
check('overlap day keeps Apple steps, gains WHOOP recovery', d.days['2026-12-16']?.steps === appleSteps16 && d.days['2026-12-16']?.recoveryPct === 73, `steps ${d.days['2026-12-16']?.steps}, rec ${d.days['2026-12-16']?.recoveryPct}, rhr ${d.days['2026-12-16']?.restingHr}`);
check('WHOOP resting HR did not overwrite Apple resting HR', d.days['2026-12-16']?.restingHr === appleRhr16, `${d.days['2026-12-16']?.restingHr} vs ${appleRhr16}`);
check('WHOOP slept 430 min on 2026-12-21 (nap ignored)', d.days['2026-12-21']?.sleepAsleepMin === 430 && d.days['2026-12-21']?.sleepDeepMin === 92, JSON.stringify({ a: d.days['2026-12-21']?.sleepAsleepMin, d: d.days['2026-12-21']?.sleepDeepMin }));
check('WHOOP workout parsed (Functional Fitness, 60 min, 520 kcal)', JSON.stringify(d.days['2026-12-21']?.workouts) === JSON.stringify([{ type: 'Functional Fitness', min: 60, kcal: 520, km: undefined }]), JSON.stringify(d.days['2026-12-21']?.workouts));
await dismissToast();
await openData();
const srcText1 = await page.locator('.source-card').innerText();
check('Sources card now lists Apple + WHOOP', /Apple Health/.test(srcText1) && /WHOOP/.test(srcText1) && /7 days/.test(srcText1), srcText1.replace(/\n+/g, ' | ').slice(0, 180));
check('mobile Data view has no horizontal overflow', (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0);
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: `${SHOTS}/01-data-sources-mobile.png` });

// Calendar on a WHOOP-only day: Latest = 2026-12-21
await dismissToast();
await openCalendar();
await page.locator('.cal-latest-btn').tap();
await page.waitForTimeout(200);
await page.locator('.cal-seg button', { hasText: 'Day' }).tap();
await page.waitForSelector('.cal-day-hero');
await page.waitForTimeout(400);
const dayText = await page.locator('.main, main').first().innerText().catch(() => page.locator('main').innerText());
check('Calendar latest is the WHOOP-only day', /21 Dec 2026/.test(await page.locator('.cal-title').innerText()), await page.locator('.cal-title').innerText());
check('Day view shows a Recovery tile from WHOOP', /Recovery/i.test(dayText) && /73\s*%/.test(dayText), (dayText.match(/Recovery[^\n]*\n?[^\n]*/) || [''])[0]);
check('Day view lists the WHOOP workout', /Functional Fitness/.test(dayText) && /60 min/.test(dayText));
check('Day view shows WHOOP sleep stages', /Deep 92m/.test(dayText) || /92m/.test(dayText), (dayText.match(/Deep \d+m/) || [''])[0]);
await page.screenshot({ path: `${SHOTS}/02-calendar-whoop-day.png`, fullPage: false });

// ---------- 3. Fitbit Takeout ZIP ----------
await dismissToast();
await openData();
await upload(`${FX}/fitbit-takeout-001.zip`);
const toastF = await waitImported(/Fitbit/);
check('Fitbit zip toast reports the import', /Imported .* Fitbit records across 2 days \(1 workouts\)/.test(toastF), toastF.slice(0, 160));
d = await readData();
check('Fitbit added the 2026-12-22 day', d.dayKeys.length === appleDays + 3 && d.days['2026-12-22'] !== undefined, `${d.dayKeys.length} days`);
const fb22 = d.days['2026-12-22'] || {};
check('Fitbit _GoogleData CSV day: steps 7800, distance 6.2 km, exercise 3 min', fb22.steps === 7800 && fb22.distanceKm === 6.2 && fb22.exerciseMin === 3, JSON.stringify({ s: fb22.steps, d: fb22.distanceKm, e: fb22.exerciseMin }));
check('Fitbit 12-22: sleep bundle from UserSleeps+Stages', fb22.sleepAsleepMin === 445 && fb22.sleepDeepMin === 50 && fb22.sleepCoreMin === 300 && fb22.sleepRemMin === 110 && fb22.sleepAwakeMin === 30 && fb22.sleepStartMin === -50 && fb22.sleepEndMin === 425, JSON.stringify({ a: fb22.sleepAsleepMin, deep: fb22.sleepDeepMin, core: fb22.sleepCoreMin, rem: fb22.sleepRemMin, awake: fb22.sleepAwakeMin, s: fb22.sleepStartMin, e: fb22.sleepEndMin }));
check('Fitbit 12-22: RHR 56.8, HRV 51.5, resp 15.1, weight 74.2 kg, body fat 21.5%', fb22.restingHr === 56.8 && fb22.hrvAvg === 51.5 && fb22.respRate === 15.1 && fb22.weightKg === 74.2 && fb22.bodyFatPct === 21.5, JSON.stringify({ rhr: fb22.restingHr, hrv: fb22.hrvAvg, rr: fb22.respRate, w: fb22.weightKg, f: fb22.bodyFatPct }));
const fbSource18 = await readSourceDay('fitbit', '2026-12-18');
check('Fitbit 12-18 legacy JSON+CSV day parsed', fbSource18 && fbSource18.steps === 6000 && fbSource18.weightKg === 74.8 && fbSource18.bodyFatPct === 22 && fbSource18.hrvAvg === 44 && fbSource18.spo2Avg === 95.8 && fbSource18.respRate === 14.9 && fbSource18.sleepAsleepMin === 460 && fbSource18.workouts?.[0]?.type === 'Run' && fbSource18.workouts?.[0]?.min === 32 && fbSource18.exerciseMin === 32, JSON.stringify({ steps: fbSource18?.steps, w: fbSource18?.weightKg, hrv: fbSource18?.hrvAvg, spo2: fbSource18?.spo2Avg, rr: fbSource18?.respRate, sleep: fbSource18?.sleepAsleepMin, wk: fbSource18?.workouts?.[0], ex: fbSource18?.exerciseMin }));
check('Fitbit entry has 2 days; Apple wins merged 12-18 values', d.sources.fitbit?.dayCount === 2 && d.days['2026-12-18']?.weightKg === 76.7 && (await readSourceDay('fitbit', '2026-12-18'))?.weightKg === 74.8 && d.days['2026-12-18']?.steps !== 6000, `merged steps ${d.days['2026-12-18']?.steps}, merged wt ${d.days['2026-12-18']?.weightKg}, fitbit wt ${(await readSourceDay('fitbit', '2026-12-18'))?.weightKg}`);
check('import history tags source on each row', d.imports.some((i) => i.source === 'whoop') && d.imports.some((i) => i.source === 'fitbit') && d.imports.some((i) => i.source === 'apple'), JSON.stringify(d.imports.map((i) => i.source)));
await dismissToast();
await openData();
const srcText2 = await page.locator('.source-card').innerText();
check('Sources card lists all three sources', /Apple Health/.test(srcText2) && /WHOOP/.test(srcText2) && /Fitbit/.test(srcText2) && /2 days/.test(srcText2), srcText2.replace(/\n+/g, ' | ').slice(0, 220));
check('Sources card explains priority', /takes priority/.test(srcText2));
const histText = await page.locator('table.table').innerText();
check('import history table shows WHOOP and Fitbit rows', /WHOOP/.test(histText) && /Fitbit/.test(histText) && /Apple Health/.test(histText));
await page.locator('.source-card').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: `${SHOTS}/03-data-sources-all.png` });

// ---------- 4. loose Fitbit files (multi-select) ----------
await upload([
  `${FX}/fitbit_loose/steps-2026-12-23.json`,
  `${FX}/fitbit_loose/sleep-2026-12-23.json`,
  `${FX}/fitbit_loose/resting_heart_rate-2026-12-23.json`,
]);
const toastL = await waitImported(/Fitbit export \(3 files\)|3 days|Fitbit/);
check('multi-file Fitbit import works', /Fitbit records across 1 days/.test(toastL), toastL.slice(0, 140));
d = await readData();
check('loose Fitbit files created 2026-12-23', d.days['2026-12-23']?.steps === 5000 && d.days['2026-12-23']?.restingHr === 58.4 && d.days['2026-12-23']?.sleepAsleepMin === 430, JSON.stringify({ s: d.days['2026-12-23']?.steps, r: d.days['2026-12-23']?.restingHr, sl: d.days['2026-12-23']?.sleepAsleepMin }));
check('Fitbit source now has 3 days (merged with earlier zip import)', d.sources.fitbit?.dayCount === 3, String(d.sources.fitbit?.dayCount));

// ---------- 5. loose WHOOP CSV fills the gap on the same day ----------
await dismissToast();
await openData();
await upload([`${FX}/whoop_loose/physiological_cycles.csv`]);
const toastW2 = await waitImported(/WHOOP/);
check('loose WHOOP CSV imports', /WHOOP records across 1 days/.test(toastW2), toastW2.slice(0, 140));
d = await readData();
check('same day: Fitbit steps kept, WHOOP recovery + resting HR added (WHOOP outranks Fitbit)', d.days['2026-12-23']?.steps === 5000 && d.days['2026-12-23']?.recoveryPct === 66 && d.days['2026-12-23']?.restingHr === 57, JSON.stringify({ steps: d.days['2026-12-23']?.steps, rec: d.days['2026-12-23']?.recoveryPct, rhr: d.days['2026-12-23']?.restingHr }));
check('WHOOP source grew to 8 days', d.sources.whoop?.dayCount === 8, String(d.sources.whoop?.dayCount));

// calendar: latest = 2026-12-23, shows both Fitbit and WHOOP data
await dismissToast();
await openCalendar();
await page.locator('.cal-latest-btn').tap();
await page.waitForTimeout(200);
await page.locator('.cal-seg button', { hasText: 'Day' }).tap();
await page.waitForSelector('.cal-day-hero');
await page.waitForTimeout(400);
const day23 = await page.locator('main').innerText();
check('Calendar 23 Dec mixes Fitbit + WHOOP', /23 Dec 2026/.test(await page.locator('.cal-title').innerText()) && /5,000/.test(day23) && /66\s*%/.test(day23) && /57\s*bpm/.test(day23), (day23.match(/\d[\d,.]* (steps|bpm)|Recovery/gi) || []).slice(0, 4).join(','));
check('Calendar day 23 has no horizontal overflow', (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0);
await page.screenshot({ path: `${SHOTS}/04-calendar-merged-day.png` });

// ---------- 6. friendly errors ----------
await dismissToast();
await openData();
await page.waitForSelector('input[type=file]', { state: 'attached' });
await upload([`${FX}/apple-export.zip`]);
await page.waitForSelector('.drop-error', { timeout: 15000 });
const appleZipErr = await page.locator('.drop-error').innerText();
check('Apple export.zip gets the unzip instruction', /Apple Health export\.zip/.test(appleZipErr) && /Unzip it first/.test(appleZipErr), appleZipErr.slice(0, 120));
await upload([`${FX}/fitbit_loose/steps-2026-12-23.json`, `${FX}/whoop_loose/physiological_cycles.csv`]);
await page.waitForFunction(() => /mix Fitbit and WHOOP/.test(document.querySelector('.drop-error')?.innerText || ''), null, { timeout: 15000 });
check('mixing Fitbit + WHOOP files in one pick is refused', /mix Fitbit and WHOOP/.test(await page.locator('.drop-error').innerText()));
check('failed imports did not change the stored day count', (await readData()).dayKeys.length === appleDays + 4, String((await readData()).dayKeys.length));

// Trends shows the WHOOP recovery series
const navTrends = page.locator('.tabs button', { hasText: 'Trends' });
if (await navTrends.first().isVisible().catch(() => false)) await navTrends.click();
else await page.locator('.bottom-nav button', { hasText: 'Trends' }).tap();
await page.waitForTimeout(500);
const trendsText = await page.locator('main').innerText();
check('Trends offers Recovery (WHOOP)', /Recovery \(WHOOP\)/.test(trendsText));
await page.screenshot({ path: `${SHOTS}/05-trends-recovery.png` });

// final integrity + no JS errors
d = await readData();
const mergedDays = Object.keys(d.days).length;
const sourceDays = Object.values(d.sources).reduce((n, s) => Math.max(n, s.dayCount), 0);
check('merged timeline is the union of sources', mergedDays === 124, `${mergedDays} merged days; apple ${d.sources.apple?.dayCount}, whoop ${d.sources.whoop?.dayCount}, fitbit ${d.sources.fitbit?.dayCount} (sourceDays ${sourceDays})`);
const importCount = d.imports.length;
check('five successful imports recorded', importCount === 5, String(importCount));
check('no JS errors during the whole run', errs.length === 0, errs.slice(0, 3).join(' | '));

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
