/**
 * Stage 8: the phone app's web export in Supabase mode, at a Pixel 7 size, against a
 * Supabase stack with the dummy seed users: local by default; for the hosted project (dummy data
 * only) set TEST_PASSWORD and SUPABASE_HOST, and clean up after with supabase/tests/tools/hosted-test-cleanup.sh.
 * Locally it needs a fresh 'supabase db reset' (it
 * uploads fixed dummy files, which the duplicate check refuses the second time).
 * Build and serve: see docs/SUPABASE_STAGE_8.md. Run: FIXTURES=<dir> node test/e2e-supabase.cjs
 */
const { chromium, devices } = require('playwright');
const FX = process.env.FIXTURES; // the OCR fixtures folder (lib/ocr-engine/test/run.sh writes it)
if (!FX) { console.error('Set FIXTURES=<ocr fixtures folder>'); process.exit(2); }
const BASE = process.env.APP_URL ?? 'http://127.0.0.1:19940';
const PASSWORD = process.env.TEST_PASSWORD ?? 'Dummy-Passw0rd!';
const SB_HOST = process.env.SUPABASE_HOST ?? '127.0.0.1:54321'; // used to pick out Supabase calls
const results = [];
const ok = (name, pass, extra = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };
const text = async (p) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
const tid = (p, id) => p.locator(`[data-testid="${id}"]`).last();
async function waitText(p, re, ms = 15000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (re.test(await text(p))) return true; await p.waitForTimeout(300); } return false; }
async function signIn(p, email) {
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await tid(p, 'input-auth-email').fill(email);
  await tid(p, 'input-auth-password').fill(PASSWORD);
  await tid(p, 'button-auth-submit').click();
  return waitText(p, /Your books, clearly/);
}
(async () => {
  // In a proxied cloud session the browser must use the proxy to reach a hosted project.
  const b = await chromium.launch(process.env.HTTPS_PROXY && !SB_HOST.startsWith('127.') ? { proxy: { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' } } : {});
  const ctx = await b.newContext({ ...devices['Pixel 7'] });
  const p = await ctx.newPage();
  const errs = []; const net = [];
  p.on('pageerror', (e) => { if (!/Minified React error #418/.test(e.message)) errs.push(e.message.slice(0, 160)); });
  p.on('response', (r) => { const u = r.url(); if (u.includes(SB_HOST)) net.push(`${r.status()} ${r.request().method()} ${u.split(SB_HOST)[1].split('?')[0]}`); });
  const tag = `M${Date.now().toString(36)}`;

  // --- sign-in errors
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await tid(p, 'input-auth-email').fill('alice.rider@lecova.test');
  await tid(p, 'input-auth-password').fill('wrong-password');
  await tid(p, 'button-auth-submit').click();
  ok('wrong password is refused with a clear message', await waitText(p, /not recognised/));
  await tid(p, 'button-switch-auth-mode').click();
  await tid(p, 'input-business-name').fill('Uninvited Ltd');
  await tid(p, 'input-auth-email').fill(`not.invited.${tag}@lecova.test`);
  await tid(p, 'input-auth-password').fill(PASSWORD);
  await tid(p, 'input-auth-confirm-password').fill(PASSWORD);
  await tid(p, 'button-auth-submit').click();
  const refused = await waitText(p, /not (been )?invited|invite[- ]only beta\. Ask|isn't on the invite|not on the (invite|beta) list/i);
  const alert = await p.locator('[role=alert]').allInnerTexts().catch(() => []);
  ok('sign-up with an address that was not invited is refused', refused && alert.length > 0, alert.join(' ').slice(0, 160));
  await tid(p, 'button-switch-auth-mode').click();

  // --- sign in, session kept
  ok('Alice signs in and lands on Home', await signIn(p, 'alice.rider@lecova.test'));
  await p.reload({ waitUntil: 'networkidle' });
  ok('the session survives a reload', await waitText(p, /Your books, clearly/));

  // --- add a transaction
  await p.goto(BASE + '/add-record?type=transaction', { waitUntil: 'networkidle' });
  await tid(p, 'button-transaction-kind-expense').click().catch(() => {});
  await tid(p, 'input-transaction-description').fill(`Phone test fuel ${tag}`);
  await tid(p, 'input-transaction-category').fill('Travel');
  await tid(p, 'input-transaction-amount').fill('23.45');
  await tid(p, 'button-save-record').click();
  await p.waitForTimeout(2500);
  if (/possible duplicate|already/i.test(await text(p))) await tid(p, 'button-save-anyway').click();
  await p.goto(BASE + '/transactions', { waitUntil: 'networkidle' });
  ok('a new expense is saved and listed', await waitText(p, new RegExp(`Phone test fuel ${tag}`)));

  // --- vehicle + journey
  await p.goto(BASE + '/vehicles', { waitUntil: 'networkidle' });
  await tid(p, 'button-add-vehicle').click();
  await tid(p, 'input-vehicle-name').fill(`Test scooter ${tag}`);
  await tid(p, 'button-vehicle-save').click();
  ok('a vehicle is added', await waitText(p, new RegExp(`Test scooter ${tag}`)));
  await p.goto(BASE + '/add-record?type=mileage', { waitUntil: 'networkidle' });
  await tid(p, 'input-mileage-purpose').fill(`Client visit ${tag}`);
  await tid(p, 'input-mileage-distance').fill('12.5');
  await tid(p, 'button-save-record').click();
  await p.waitForTimeout(2500);
  await p.goto(BASE + '/mileage', { waitUntil: 'networkidle' });
  ok('a journey is saved and listed', await waitText(p, new RegExp(`Client visit ${tag}`)));

  // --- invoice
  await p.goto(BASE + '/invoices', { waitUntil: 'networkidle' });
  await tid(p, 'button-new-invoice').click();
  await tid(p, 'input-invoice-customer').fill(`Dummy Customer ${tag}`);
  await tid(p, 'input-invoice-line').fill('Delivery work');
  await tid(p, 'input-invoice-price').fill('150');
  await tid(p, 'button-invoice-create').click();
  ok('a draft invoice is created', await waitText(p, new RegExp(`Dummy Customer ${tag}`)));
  await p.getByText(new RegExp(`Dummy Customer ${tag}`)).first().click();
  await p.getByText('Mark as sent').first().click();
  ok('the invoice is marked as sent', await waitText(p, /Marked as sent/));

  // --- platform statement
  await p.goto(BASE + '/platforms', { waitUntil: 'networkidle' });
  await tid(p, 'button-add-statement').click();
  const day = 1 + (Date.now() % 27);
  const d = `2025-03-${String(day).padStart(2, '0')}`;
  await tid(p, 'input-platform-start').fill(d);
  await tid(p, 'input-platform-end').fill(d);
  await tid(p, 'input-platform-gross').fill('100');
  await tid(p, 'input-platform-payout').fill('100');
  await tid(p, 'button-platform-save').click();
  await p.waitForTimeout(2500);
  const pt = await text(p);
  ok('a platform statement is saved (or refused as a duplicate period)', /Match to bank deposit|already exists/.test(pt));

  // --- receipt scan (file) — read on the device
  await p.goto(BASE + '/scan', { waitUntil: 'networkidle' });
  ok('scan screen describes on-device reading', /on this (phone|device)|on your phone/i.test(await text(p)), (await text(p)).match(/[^.]*read[^.]*\./i)?.[0]?.slice(0, 140));
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), tid(p, 'button-scan-file').click()]);
  await chooser.setFiles(`${FX}/r05-grand-total.png`);
  const read = await waitText(p, /Confirm|Save as|button-scan-confirm/i, 60000);
  await p.waitForTimeout(1000);
  const amount = await tid(p, 'input-scan-amount').inputValue().catch(() => '');
  ok('a receipt photo uploads and is read on the device', read && amount !== '', `amount read: ${amount}`);
  await tid(p, 'input-scan-description').fill(`Scanned receipt ${tag}`);
  // The Transactions tab lists this tax year only; the dummy receipt is dated 2025.
  await tid(p, 'input-scan-date').fill(new Date().toISOString().slice(0, 10));
  await tid(p, 'button-scan-confirm').click();
  await p.waitForTimeout(3000);
  await p.goto(BASE + '/transactions', { waitUntil: 'networkidle' });
  ok('the confirmed receipt becomes a transaction', await waitText(p, new RegExp(`Scanned receipt ${tag}`)));

  // --- statement import (CSV)
  await p.goto(BASE + '/import', { waitUntil: 'networkidle' });
  const [ch2] = await Promise.all([p.waitForEvent('filechooser'), tid(p, 'button-upload-statement').click()]);
  await ch2.setFiles(`${FX}/s01-statement.csv`);
  ok('a CSV statement uploads and opens for review', await waitText(p, /Import \d+ line/, 30000));
  ok('every line waits for a decision first', /Import 0 line/.test(await text(p)));
  const rows = await p.locator('[data-testid^="button-row-skip-"]').count();
  for (let i = 0; i < rows; i++) {
    await tid(p, `button-row-${i === 0 || i === 3 ? 'import' : 'skip'}-${i}`).click();
    await p.waitForTimeout(150);
  }
  ok(`deciding all ${rows} lines (2 import, rest skip) updates the count`, await waitText(p, /Import 2 line/), (await text(p)).match(/Import \d+ line/)?.[0]);
  await tid(p, 'button-import-commit').click();
  ok('the import confirms how many lines were added', await waitText(p, /2 transaction\(s\) added/, 30000));
  await p.goto(BASE + '/import', { waitUntil: 'networkidle' });
  ok('the statement is now listed as imported', await waitText(p, /CSV statement · 30 lines.*imported/), (await text(p)).match(/CSV statement[^·]*·[^·]*·[^·]*·\s*\w+/)?.[0]);

  // --- assistant
  await p.goto(BASE + '/assistant', { waitUntil: 'networkidle' });
  await tid(p, 'input-assistant').fill('How much did I spend on travel?');
  await tid(p, 'button-assistant-ask').click();
  ok('the assistant answers', await waitText(p, /£\d/, 20000));

  // --- reports / home figures
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  ok('home shows figures from the records', await waitText(p, /£\d/));

  // --- sign out
  await p.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await tid(p, 'button-sign-out').click();
  ok('sign out returns to sign-in', await waitText(p, /Welcome back/));
  const stored = await p.evaluate(() => Object.keys(localStorage).filter((k) => /auth|sb-/.test(k)).map((k) => k + ':' + (localStorage.getItem(k) || '').length));
  ok('no session left in the browser after sign out', stored.every((s) => s.endsWith(':0')) , JSON.stringify(stored));

  // --- isolation: Bob cannot see Alice's records
  ok('Bob signs in', await signIn(p, 'bob.trader@lecova.test'));
  await p.goto(BASE + '/transactions', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2500);
  ok("Bob does not see Alice's records", !new RegExp(tag).test(await text(p)));
  await p.goto(BASE + '/invoices', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  ok("Bob does not see Alice's invoices", !new RegExp(tag).test(await text(p)));

  const bad = net.filter((l) => /^5/.test(l));
  ok('no server errors (5xx) from Supabase', bad.length === 0, bad.join(', '));
  ok('no page errors', errs.length === 0, errs.join(' | '));
  const calls = [...new Set(net.map((l) => l.replace(/^\d+ /, '')))];
  console.log('\nSupabase endpoints used:', calls.length); console.log(calls.join('\n'));
  console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
  if (results.includes(false)) process.exitCode = 1;
  await p.screenshot({ path: process.env.SCREENSHOT ?? 'mobile-supabase-end.png' });
  await b.close();
})().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
