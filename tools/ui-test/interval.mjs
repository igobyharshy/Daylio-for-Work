// Experimental · Interval journal: settings, preview, inactivity strikes, a check-in that fires on time, saving.
// usage: node tools/ui-test/interval.mjs
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/ij-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd';
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' page error: ' + e.message));
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(800);
  await page.goto('http://localhost:4173/settings/experimental'); await page.waitForSelector('.ijs-card');
  await page.screenshot({ path: out + k + '-1-off.png' });
  await page.locator('.ijs-hero [aria-label="Interval journal"]').click(); await page.waitForTimeout(300);
  expect(await page.locator('.ijs-sec').count() === 4, k + ': expected 4 sections');
  await page.screenshot({ path: out + k + '-2-on.png', fullPage: true });
  // repeat dropdown: a small menu under the button, not a sheet
  await page.locator('.ij-select[aria-label^="Repeat"]').click();
  expect(await page.locator('.popover.as-sheet').count() === 0, k + ': repeat opened as a sheet');
  await page.screenshot({ path: out + k + '-2b-dropdown.png' }); await page.locator('.menu-item:has-text("Every 2 hours")').click(); await page.waitForTimeout(200);
  expect((await page.locator('.ij-select[aria-label^="Repeat"]').innerText()).includes('Every 2 hours'), k + ': repeat dropdown did not change');
  // start at 8:15 → chips show :15
  await page.locator('input[aria-label="Start"]').fill('08:15'); await page.waitForTimeout(200);
  const sum = await page.locator('.ijs-field:has-text("From") .ijs-text').first().innerText();
  expect(/8:15 AM, 10:15 AM/.test(sum), k + ': times should follow the start: ' + sum);
  // alarm card
  await page.locator('.ijs-style:has-text("Alarm")').click(); await page.waitForTimeout(200);
  expect(await page.locator('text=Keep me on it until I’m done').count() === 1, k + ': strict option missing');
  await page.screenshot({ path: out + k + '-3-alarm.png', fullPage: true });
  // test button counts down 5 → 1, then opens
  await page.locator('.ijs-test').click(); await page.waitForTimeout(300);
  expect(await page.locator('.ijs-countdown').count() === 1, k + ': no countdown');
  await page.screenshot({ path: out + k + '-3b-countdown.png' });
  await page.waitForSelector('.ij-ring', { timeout: 8000 }).catch(async () => { problems.push(k + ': test did not open after the countdown'); await page.screenshot({ path: out + k + '-err.png' }); console.log(problems); });
  await page.locator('.ij-here').click(); await page.locator('.ij-head [aria-label="Close preview"]').click(); await page.waitForTimeout(300);
  // preview with a 1.5 s inactivity window: two quiet strikes, then it rings
  await page.evaluate(() => { window.__ijIdleMs = 1500; });
  await page.locator('.ijs-try .btn:has-text("Preview")').click(); await page.waitForSelector('.ij-ring');
  await page.screenshot({ path: out + k + '-4-ring.png' });
  await page.locator('.ij-here').click(); await page.waitForSelector('.ij-form');
  expect(await page.locator('.ij-idle').count() === 1, k + ': no inactivity bar');
  await page.screenshot({ path: out + k + '-5-form.png' });
  // tap Save too early: a message, no save
  await page.locator('.ij-save').click({ force: true }); await page.waitForTimeout(300);
  expect(await page.locator('.snackbar:has-text("What did you do this hour")').count() === 1, k + ': early save should explain what is missing');
  for (let strike = 1; strike <= 3; strike++) {
    await page.waitForSelector('.ij-ring', { timeout: 5000 }).catch(() => problems.push(k + ': strike ' + strike + ' did not go back to the alarm screen'));
    const txt = await page.locator('.ij-ring').innerText().catch(() => '');
    if (strike < 3) expect(/Still with me/.test(txt), k + `: strike ${strike} text: ${txt.slice(0, 60)}`);
    else expect(/Ringing until you/.test(txt), k + ': third strike should ring: ' + txt.slice(0, 60));
    if (strike === 3) await page.screenshot({ path: out + k + '-6-third.png' });
    await page.locator('.ij-here').click(); await page.waitForSelector('.ij-form');
  }
  expect(await page.locator('.ij-loud').count() === 1, k + ': loud banner missing after the third lapse');
  await page.evaluate(() => { window.__ijIdleMs = 600000; });
  await page.locator('.ij-q textarea').nth(0).fill('Worked on the planner layout, then drifted to YouTube for twenty minutes.');
  await page.locator('.ij-q textarea').nth(1).fill('Finish the month view tests.');
  const before = mock.db.journal_entries.length;
  await page.locator('.ij-save').click(); await page.waitForTimeout(400);
  expect(await page.locator('.ij').count() === 0, k + ': preview did not close after saving');
  expect(mock.db.journal_entries.length === before, k + ': preview should not save');
  // a real check-in at the current minute, via set times
  await page.locator('.ijs-style:has-text("Notification")').click();
  await page.locator('.ij-select[aria-label^="Repeat"]').click(); await page.locator('.menu-item:has-text("At set times")').click(); await page.waitForTimeout(200);
  await page.locator('.ijs-add').click(); await page.waitForTimeout(200);
  const now = new Date(); const t = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  await page.locator('.ijs-time input[type=time]').last().fill(t); await page.waitForTimeout(300);
  await page.screenshot({ path: out + k + '-7-times.png', fullPage: true });
  await page.evaluate(() => localStorage.removeItem('ot-ij-last'));
  await page.goto('http://localhost:4173/my-day'); await page.waitForTimeout(1500);
  const shown = await page.locator('.ij-form').count();
  expect(shown === 1, k + ': the check-in did not open at its time ' + t);
  if (shown) {
    await page.locator('.ij-q textarea').nth(0).fill('Answered emails and reviewed the planner for the next sprint properly.');
    await page.locator('.ij-q textarea').nth(1).fill('Ship the interval journal today.');
    await page.locator('.ij-save').click(); await page.waitForTimeout(600);
    const saved = mock.db.journal_entries.filter(e => (e.tags ?? []).includes('Interval'));
    expect(saved.length === 2, k + ': expected 2 interval entries, got ' + saved.length);
    await page.reload(); await page.waitForTimeout(1500);
    expect(await page.locator('.ij').count() === 0, k + ': asked again after answering');
  }
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'no problems');
await browser.close();
