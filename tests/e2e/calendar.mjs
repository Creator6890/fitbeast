// Calendar E2E (WebKit iPhone 14 Pro + desktop viewport). Not part of `npm test`.
// Setup: npm i --no-save playwright && npx playwright install webkit
// Run:   node tests/e2e/calendar.mjs https://creator6890.github.io/fitbeast/
// Screenshots go to ~/.hermes/cache/scratch/cal-shots (or /tmp/cal-shots when that dir is not writable).
import { webkit, devices } from 'playwright';
const URL = process.argv[2] || 'http://localhost:4173/';
const SAMPLE = '/Users/akshaychandra/Documents/fitbeast/samples/sample-healthy.xml';
const SHOTS = process.env.CAL_SHOTS || '/tmp/cal-shots';
import { mkdirSync } from 'node:fs';
mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };
const errs = [];

async function importSample(page) {
  await page.setInputFiles('input[type=file]', SAMPLE);
  await page.waitForFunction(() => document.body.innerText.includes('Key numbers'), null, { timeout: 40000 });
  await page.waitForTimeout(500);
}

const browser = await webkit.launch();
const ctx = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await ctx.newPage();
page.on('pageerror', (e) => errs.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto(URL, { waitUntil: 'networkidle' });
await page.evaluate(() => { indexedDB.deleteDatabase('fitbeast'); localStorage.clear(); });
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(500);
await importSample(page);

// 5 tabs on the bottom nav, Calendar present
const navLabels = await page.locator('.bottom-nav button').allInnerTexts();
check('bottom nav has 5 tabs incl Calendar', navLabels.length === 5 && navLabels.includes('Calendar'), navLabels.join('|'));

await page.locator('.bottom-nav button', { hasText: 'Calendar' }).tap();
await page.waitForSelector('.cal-grid');
await page.waitForTimeout(400);

// ---- month view
check('month grid renders 42 cells', (await page.locator('.cal-grid .cal-cell').count()) === 42);
const monthTitle = await page.locator('.cal-title').innerText();
check('month title is a month + year', /^[A-Z][a-z]+ \d{4}$/.test(monthTitle), monthTitle);
const dataCells = await page.locator('.cal-grid .cal-cell:not(.void)').count();
check('month has days with data', dataCells > 5, `${dataCells} days with rings`);
const selText1 = await page.locator('.cal-strip h3').innerText();
check('selected day strip shows a date', /\d{1,2} \w{3} \d{4}/.test(selText1), selText1);
check('strip has day score ring', (await page.locator('.cal-strip .score-ring').count()) === 1);
check('strip shows key numbers', (await page.locator('.cal-strip .cal-kv').count()) >= 3);
check('month summary has 4 stats', (await page.locator('.cal-grid-card .cal-month-summary > div').count()) === 4);
check('no horizontal overflow (month)', (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0);
await page.screenshot({ path: `${SHOTS}/01-month-mobile.png`, fullPage: true });

// tap another day with data
const cells = page.locator('.cal-grid .cal-cell:not(.void):not(.sel)');
await cells.first().tap();
await page.waitForTimeout(250);
const selText2 = await page.locator('.cal-strip h3').innerText();
check('tapping a day selects it', selText2 !== selText1, selText2);
check('selected cell follows tap', (await page.locator('.cal-grid .cal-cell.sel').count()) === 1);

// metric chip switches the rings
const valBefore = await page.locator('.cal-cell.sel .cal-cell-val').innerText().catch(() => '');
await page.locator('.cal-metric-chips .pick-chip', { hasText: 'Steps' }).tap();
await page.waitForTimeout(250);
check('metric chip becomes active', (await page.locator('.cal-metric-chips .pick-chip.active').innerText()) === 'Steps');
const valAfter = await page.locator('.cal-cell.sel .cal-cell-val').innerText().catch(() => '');
check('cell value changes with metric', valBefore !== valAfter, `${valBefore} → ${valAfter}`);
check('legend mentions Steps + goal', (await page.locator('.cal-grid-card .cal-legend').innerText()).includes('goal'));
await page.screenshot({ path: `${SHOTS}/02-month-steps-mobile.png`, fullPage: true });

// Latest jump (from the earliest day we tapped)
await page.locator('.cal-latest-btn').tap();
await page.waitForTimeout(250);
check('Latest jumps back to newest day', (await page.locator('.cal-strip h3').innerText()) === selText1);
const latestMonth = await page.locator('.cal-title').innerText();
// month navigation
await page.locator('.cal-nav-row .icon-btn').first().tap();
await page.waitForTimeout(250);
const prevMonth = await page.locator('.cal-title').innerText();
check('prev month changes title', prevMonth !== latestMonth, `${latestMonth} → ${prevMonth}`);
await page.locator('.cal-nav-row .icon-btn').nth(1).tap();
await page.waitForTimeout(250);
check('next month returns', (await page.locator('.cal-title').innerText()) === latestMonth, await page.locator('.cal-title').innerText());

// ---- week view
await page.locator('.cal-seg button', { hasText: 'Week' }).tap();
await page.waitForSelector('.wk-bars');
await page.waitForTimeout(350);
check('week view shows 7 day columns', (await page.locator('.wk-col').count()) === 7);
check('week title is a range', /–/.test(await page.locator('.cal-title').innerText()), await page.locator('.cal-title').innerText());
check('week summary has 4 stats', (await page.locator('.cal-week-summary .cal-month-summary > div').count()) === 4);
check('week bars have at least one fill', (await page.locator('.wk-col:not(.empty)').count()) >= 5);
await page.locator('.wk-col').first().tap();
await page.waitForTimeout(250);
check('tapping week bar selects a day', (await page.locator('.wk-col.sel').count()) === 1);
check('no horizontal overflow (week)', (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0);
await page.screenshot({ path: `${SHOTS}/03-week-mobile.png`, fullPage: true });

// ---- day view
await page.locator('.cal-seg button', { hasText: 'Day' }).tap();
await page.waitForSelector('.cal-day-hero');
await page.waitForTimeout(350);
check('day view shows hero with score ring', (await page.locator('.cal-day-hero .score-ring').count()) === 1);
const statCount = await page.locator('.cal-stat').count();
check('day view has key number tiles', statCount >= 6, `${statCount} tiles`);
check('day view has sleep or workouts card', (await page.locator('.cal-sleep, .cal-workouts').count()) >= 1);
check('day header has date', /^\w{3}, \d{1,2} \w{3} \d{4}$/.test(await page.locator('.cal-title').innerText()), await page.locator('.cal-title').innerText());
check('day hero heading is the day verdict', /^(Strong day|Good day|Okay day|Light day|No data recorded)$/.test(await page.locator('.cal-day-hero h1').innerText()), await page.locator('.cal-day-hero h1').innerText());
check('day hero has no duplicate date', !(await page.locator('.cal-day-hero').innerText()).includes(await page.locator('.cal-title').innerText())); 
check('no horizontal overflow (day)', (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0);
await page.screenshot({ path: `${SHOTS}/04-day-mobile.png`, fullPage: true });

// day navigation to an empty day (far future)
const titleBefore = await page.locator('.cal-title').innerText();
await page.locator('.cal-nav-row .icon-btn').nth(1).tap();
await page.waitForTimeout(250);
check('next day changes the date', (await page.locator('.cal-title').innerText()) !== titleBefore, await page.locator('.cal-title').innerText());

// go back to Latest, then to month and tap an empty (void) cell → strip says no data
await page.locator('.cal-latest-btn').tap();
await page.waitForTimeout(200);
await page.locator('.cal-seg button', { hasText: 'Month' }).tap();
await page.waitForSelector('.cal-grid');
await page.waitForTimeout(250);
const voidCell = page.locator('.cal-grid .cal-cell.void:not(.out)').first();
if (await voidCell.count()) {
  await voidCell.tap();
  await page.waitForTimeout(200);
  check('empty day shows no-data strip', (await page.locator('.cal-strip').innerText()).includes('No health data recorded on this day'));
  await page.locator('.cal-strip .ghost-btn').tap();
  await page.waitForSelector('.cal-day-hero');
  await page.waitForTimeout(250);
  check('empty day detail shows empty state text', (await page.locator('.cal-empty-day').count()) >= 1);
  await page.screenshot({ path: `${SHOTS}/05-empty-day-mobile.png`, fullPage: true });
} else {
  console.log('SKIP no void cell in month');
}

// tap target sizes in calendar (visible buttons on day view after returning to Latest)
await page.locator('.cal-latest-btn').tap();
await page.waitForTimeout(300);
const small = await page.evaluate(() => [...document.querySelectorAll('.cal button')].filter((b) => b.offsetParent !== null && b.getBoundingClientRect().height < 32).map((b) => `${(b.className || '').toString().slice(0, 24)}:${Math.round(b.getBoundingClientRect().height)}`));
check('no tiny calendar controls', small.length === 0, small.slice(0, 5).join(','));

check('no JS errors (mobile)', errs.length === 0, errs.slice(0, 3).join(' | '));

// ---- desktop (Chromium 1280×900)
const b2 = await webkit.launch();
const dctx = await b2.newContext({ viewport: { width: 1280, height: 900 } });
const dpage = await dctx.newPage();
const derrs = [];
dpage.on('pageerror', (e) => derrs.push(String(e)));
await dpage.goto(URL, { waitUntil: 'networkidle' });
await dpage.evaluate(() => { indexedDB.deleteDatabase('fitbeast'); localStorage.clear(); });
await dpage.reload({ waitUntil: 'networkidle' });
await dpage.waitForTimeout(500);
await importSample(dpage);
await dpage.locator('.tabs button', { hasText: 'Calendar' }).click();
await dpage.waitForSelector('.cal-grid');
await dpage.waitForTimeout(400);
await dpage.screenshot({ path: `${SHOTS}/06-month-desktop.png`, fullPage: true });
await dpage.locator('.cal-seg button', { hasText: 'Day' }).click();
await dpage.waitForSelector('.cal-day-hero');
await dpage.waitForTimeout(400);
await dpage.screenshot({ path: `${SHOTS}/07-day-desktop.png`, fullPage: true });
check('desktop calendar renders + no errors', derrs.length === 0, derrs.slice(0, 2).join(' | '));
check('desktop day view tiles', (await dpage.locator('.cal-stat').count()) >= 6);

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
await b2.close();
await browser.close();
process.exit(fail ? 1 : 0);
