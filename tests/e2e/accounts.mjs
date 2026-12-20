// Accounts + persistence E2E (WebKit). Not part of `npm test`.
// Setup: npm i --no-save playwright && npx playwright install webkit
// Needs the project's db password in ~/.hermes/secrets/fitbeast-supabase.json (see supabase/rls_test.sh for local RLS checks).
// Run:   node tests/e2e/accounts.mjs https://creator6890.github.io/fitbeast/
// It creates two throwaway users (akshay.braindead+fitbeast-e2e1/2@gmail.com), asserts against Postgres, then deletes them.
// End-to-end test for accounts + persistence (WebKit), against a build connected to the live Supabase project.
import { webkit } from 'playwright';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const URL = process.argv[2] || 'http://localhost:4173/';
const E1 = 'akshay.braindead+fitbeast-e2e1@gmail.com';
const E2 = 'akshay.braindead+fitbeast-e2e2@gmail.com';
const PW = 'FitBeast-E2E-2026!';
const SCRATCH = process.env.FITBEAST_SHOTS || '/tmp';
const SECRETS = JSON.parse(readFileSync(`${process.env.HOME}/.hermes/secrets/fitbeast-supabase.json`, 'utf8'));
const CONN = SECRETS.db_conn;
const DBPW = SECRETS.db_password;

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}  ${detail}`);
  }
};
const db = (sql) => {
  try {
    return execSync(`psql "${CONN}" -tAc "${sql.replace(/"/g, '\\"')}"`, { env: { ...process.env, PGPASSWORD: DBPW } }).toString().trim();
  } catch (e) {
    return 'ERR ' + (e.stderr ? e.stderr.toString().slice(0, 200) : e.message);
  }
};
const cleanup = () => db(`delete from auth.users where email in ('${E1}','${E2}')`);
const userId = (email) => db(`select id from auth.users where email='${email}'`);
const metricDays = (email) => db(`select count(*) from public.daily_metrics m join auth.users u on u.id=m.user_id where u.email='${email}'`);
const importRows = (email) => db(`select count(*) from public.health_imports h join auth.users u on u.id=h.user_id where u.email='${email}'`);

cleanup();

const browser = await webkit.launch();
const errors = [];
const newCtx = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/fonts\.g|Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text());
  });
  page.on('dialog', (d) => d.accept());
  return { ctx, page };
};

const openAccount = async (page) => {
  await page.locator('.topbar .mode-badge').click();
  await page.waitForSelector('.modal[aria-label="Account"]', { timeout: 5000 });
};
const authSubmit = async (page, email, pw, create) => {
  if (create) await page.locator('.modal .seg button', { hasText: 'Create account' }).click();
  const inputs = page.locator('.modal .field input');
  await inputs.nth(0).fill(email);
  await inputs.nth(1).fill(pw);
  await page.locator('.modal .solid-btn', { hasText: create ? 'Create account' : 'Sign in' }).click();
};
const waitSignedIn = async (page, email) => {
  await page.waitForFunction((em) => (document.querySelector('.account-hero')?.innerText || '').includes(em), email, { timeout: 20000 });
  await page.waitForFunction(() => /Synced|pending/.test(document.querySelector('.sync-pill')?.innerText || ''), null, { timeout: 20000 });
};
const closeModal = async (page) => {
  await page.locator('.modal-head .icon-btn').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 5000 });
};
const waitOverview = async (page) => {
  await page.waitForFunction(() => document.body.innerText.includes('Key numbers'), null, { timeout: 30000 });
};

// ---------------------------------------------------------------- device 1
const d1 = await newCtx();
let page = d1.page;
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForTimeout(600);
check('onboarding shows sign-in entry', (await page.locator('.topbar .mode-badge').innerText()).includes('sign in'));
check('onboarding shows account CTA', await page.locator('.account-cta button').count() === 1);
await page.screenshot({ path: `${SCRATCH}/acct-shots/01-onboarding.png` });

// create account via the CTA
await page.locator('.account-cta button').click();
await page.waitForSelector('.modal[aria-label="Account"]');
await page.screenshot({ path: `${SCRATCH}/acct-shots/02-signin-sheet.png` });
await authSubmit(page, E1, PW, true);
await waitSignedIn(page, E1);
check('sign-up signs in immediately (autoconfirm)', true);
check('account sheet shows Synced', (await page.locator('.sync-pill').innerText()).includes('Synced'));
await page.screenshot({ path: `${SCRATCH}/acct-shots/03-signed-in-empty.png` });
const id1 = userId(E1);
check('auth user created + profile row via trigger', id1.length === 36 && db(`select count(*) from public.profiles where id='${id1}'`) === '1', `id=${id1}`);
await closeModal(page);

// import healthy demo while signed in
await page.locator('button', { hasText: 'Healthy demo' }).click();
await page.waitForFunction(() => /Imported .* synced to your account/.test(document.querySelector('.toast')?.innerText || ''), null, { timeout: 30000 });
await waitOverview(page);
check('import toast says synced', true);
check('header badge shows cloud account', (await page.locator('.topbar .mode-badge').getAttribute('class')).includes('cloud') && (await page.locator('.topbar .mode-badge').innerText()).includes('akshay.braind'));
check('cloud has 120 daily rows after import', metricDays(E1) === '120', metricDays(E1));
check('cloud has 1 import row', importRows(E1) === '1', importRows(E1));
check('cloud has 1 report snapshot', db(`select count(*) from public.reports r join auth.users u on u.id=r.user_id where u.email='${E1}'`) === '1');
check('profile filled from export (male, 1992-04-18, 178)', db(`select sex||'|'||birth_date||'|'||height_cm from public.profiles where id='${id1}'`) === 'male|1992-04-18|178', db(`select sex||'|'||birth_date||'|'||height_cm from public.profiles where id='${id1}'`));
await page.screenshot({ path: `${SCRATCH}/acct-shots/04-overview-synced.png` });

// reload: session persists, data loads from cloud, no duplicate imports
await page.reload({ waitUntil: 'networkidle' });
await waitOverview(page);
await page.waitForTimeout(1200);
check('after reload: still signed in', (await page.locator('.topbar .mode-badge').getAttribute('class')).includes('cloud'));
check('after reload: still 120 days in cloud (no dup)', metricDays(E1) === '120' && importRows(E1) === '1', `${metricDays(E1)} / ${importRows(E1)}`);
await page.locator('.tabs button', { hasText: 'Data' }).click();
await page.waitForTimeout(500);
check('Data tab shows single import history row', (await page.locator('.table tbody tr').count()) === 1);

// second import while signed in → replaces overlapping days, adds another import row
await page.locator('.tabs button', { hasText: 'Overview' }).click();
await page.waitForTimeout(300);

// forgot password (from signed-in sheet after sign-out below) — do wrong password first
await openAccount(page);
await page.screenshot({ path: `${SCRATCH}/acct-shots/05-account-signed-in.png` });
check('account sheet lists 120 days stored', /120/.test(await page.locator('.modal .kv').first().innerText()));
await page.locator('.modal .ghost-btn', { hasText: 'Sign out' }).click();
await page.waitForFunction(() => !document.querySelector('.modal'), null, { timeout: 8000 });
await page.waitForTimeout(600);
check('after sign out: badge returns to sign in', (await page.locator('.topbar .mode-badge').innerText()).includes('sign in'));
check('after sign out: local mirror keeps the data', (await page.locator('.hero-chips').innerText()).includes('120 days tracked'));

// wrong password shows friendly error
await openAccount(page);
await authSubmit(page, E1, 'definitely-wrong-pw', false);
await page.waitForSelector('.modal .form-error', { timeout: 15000 });
const errText = await page.locator('.modal .form-error').innerText();
check('wrong password shows friendly error', /don't match|Forgot password/i.test(errText), errText);
await page.screenshot({ path: `${SCRATCH}/acct-shots/06-wrong-password.png` });

// forgot password flow
await page.locator('.modal .link-btn', { hasText: 'Forgot password?' }).click();
await page.locator('.modal .field input').first().fill(E1);
await page.locator('.modal .solid-btn', { hasText: 'Send reset link' }).click();
await page.waitForSelector('.modal .form-info', { timeout: 15000 });
check('forgot password shows confirmation', /reset link is on its way/i.test(await page.locator('.modal .form-info').innerText()));
await closeModal(page);

// sign out state persisted across reload
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1000);
check('after reload (signed out): local mode with mirror data', (await page.locator('.topbar .mode-badge').innerText()).includes('sign in') && (await page.locator('.hero-chips').count()) === 1);

// ---------------------------------------------------------------- device 2 (fresh browser storage)
const d2 = await newCtx();
page = d2.page;
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForTimeout(600);
check('device 2 starts empty (onboarding)', (await page.locator('.dropzone').count()) === 1);
await openAccount(page);
await authSubmit(page, E1, PW, false);
await waitSignedIn(page, E1);
check('device 2 signed in: sees 120 cloud days', /120/.test(await page.locator('.modal .kv').first().innerText()), await page.locator('.modal .kv').first().innerText());
await page.screenshot({ path: `${SCRATCH}/acct-shots/07-device2-signed-in.png` });
await closeModal(page);
await waitOverview(page);
check('device 2 shows the report from cloud', (await page.locator('.hero-chips').innerText()).includes('120 days tracked'));

// ---------------------------------------------------------------- second account isolation
await openAccount(page);
await page.locator('.modal .ghost-btn', { hasText: 'Sign out' }).click();
await page.waitForFunction(() => !document.querySelector('.modal'), null, { timeout: 8000 });
await page.waitForTimeout(500);
await openAccount(page);
await authSubmit(page, E2, PW, true);
await waitSignedIn(page, E2);
check('second account starts with 0 cloud days', /^0$/m.test((await page.locator('.modal .kv').first().innerText()).split('\n').pop().trim()));
await closeModal(page);
await page.waitForTimeout(500);
check('second account sees empty state (not account 1 data)', (await page.locator('.dropzone').count()) === 1);
await page.locator('button', { hasText: 'Concerning demo' }).click();
await page.waitForFunction(() => /Imported .* synced to your account/.test(document.querySelector('.toast')?.innerText || ''), null, { timeout: 30000 });
await waitOverview(page);
check('second account report is the concerning one (31/100)', (await page.locator('.score-num').innerText()).trim() === '31', await page.locator('.score-num').innerText());
check('cloud rows are separate per user', metricDays(E2) === '120' && metricDays(E1) === '120');
check('account 1 import history still 1 row', importRows(E1) === '1');
check('account 2 import history 1 row', importRows(E2) === '1');
await page.screenshot({ path: `${SCRATCH}/acct-shots/08-second-account.png` });

// sign back in as E1 from device 2 → sees E1 data (healthy 92), not E2's
await openAccount(page);
await page.locator('.modal .ghost-btn', { hasText: 'Sign out' }).click();
await page.waitForFunction(() => !document.querySelector('.modal'), null, { timeout: 8000 });
await page.waitForTimeout(500);
await openAccount(page);
await authSubmit(page, E1, PW, false);
await waitSignedIn(page, E1);
await closeModal(page);
await page.waitForTimeout(800);
check('back on account 1: healthy report (92)', (await page.locator('.score-num').innerText()).trim() === '92', await page.locator('.score-num').innerText());

// ---------------------------------------------------------------- offline import → outbox → sync
// Block supabase.co requests to simulate a dead connection while "online".
await d2.ctx.route('**/*.supabase.co/**', (route) => route.abort());
await page.locator('.tabs button', { hasText: 'Data' }).click();
await page.waitForTimeout(400);
const input = page.locator('input[type=file]');
await input.setInputFiles('/Users/akshaychandra/Documents/fitbeast/samples/sample-risk.xml');
await page.waitForFunction(() => /will sync when online/.test(document.querySelector('.toast')?.innerText || ''), null, { timeout: 30000 });
check('offline import: saved locally + queued message', true);
await page.waitForTimeout(400);
await page.locator('.tabs button', { hasText: 'Data' }).click();
await page.waitForSelector('.data-grid', { timeout: 10000 });
check('offline import: pending changes surfaced on dataset', /Waiting to sync/.test(await page.locator('.data-grid').innerText()));
await page.screenshot({ path: `${SCRATCH}/acct-shots/09-offline-queued.png` });
await d2.ctx.unroute('**/*.supabase.co/**');
await page.evaluate(() => window.dispatchEvent(new Event('online')));
await page.waitForFunction(() => /Synced .*queued change/.test(document.querySelector('.toast')?.innerText || ''), null, { timeout: 30000 });
check('back online: outbox flushed automatically', true);
await page.waitForTimeout(500);
check('offline import reached cloud (report snapshots grew)', db(`select count(*) from public.reports r join auth.users u on u.id=r.user_id where u.email='${E1}'`) === '2', db(`select count(*) from public.reports r join auth.users u on u.id=r.user_id where u.email='${E1}'`));
await page.screenshot({ path: `${SCRATCH}/acct-shots/10-after-sync.png` });

// ---------------------------------------------------------------- delete account (E2)
await openAccount(page);
await page.locator('.modal .ghost-btn', { hasText: 'Sign out' }).click();
await page.waitForFunction(() => !document.querySelector('.modal'), null, { timeout: 8000 });
await page.waitForTimeout(500);
await openAccount(page);
await authSubmit(page, E2, PW, false);
await waitSignedIn(page, E2);
check('E2 signed back in on device 2', true);
await page.screenshot({ path: `${SCRATCH}/acct-shots/11-before-delete.png` });
await page.locator('.modal .danger-btn', { hasText: 'Delete account' }).click();
await page.waitForFunction(() => /Account and all its data were deleted/.test(document.querySelector('.toast')?.innerText || ''), null, { timeout: 20000 });
check('delete account: toast confirms', true);
await page.waitForTimeout(800);
check('delete account: auth user gone', userId(E2) === '', userId(E2));
check('delete account: cloud data cascaded', metricDays(E2) === '0' && importRows(E2) === '0');
check('delete account: UI back to onboarding local mode', (await page.locator('.dropzone').count()) === 1 && (await page.locator('.topbar .mode-badge').innerText()).includes('sign in'));
check('other account untouched by deletion', userId(E1).length === 36 && metricDays(E1) === '120');

// ---------------------------------------------------------------- cleanup + report
check('no JS errors during the run', errors.length === 0, errors.slice(0, 4).join(' | '));
cleanup();
check('cleanup removed test users', db(`select count(*) from auth.users where email in ('${E1}','${E2}')`) === '0');

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail === 0 ? 0 : 1);
