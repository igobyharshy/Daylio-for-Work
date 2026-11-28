// Experimental · Interval journal: settings, preview, a check-in that fires on time, required words, saving.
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
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1300, height: 860 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' page error: ' + e.message));
  await page.goto('http://localhost:4173/settings/experimental');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(800);
  await page.goto('http://localhost:4173/settings/experimental'); await page.waitForSelector('.exp-intro');
  await page.screenshot({ path: out + k + '-1-off.png' });
  await page.locator('[aria-label="Interval journal"]').click(); await page.waitForTimeout(300);
  expect(await page.locator('.exp-sec').count() >= 3, k + ': config did not open');
  await page.screenshot({ path: out + k + '-2-on.png', fullPage: true });
  // alarm style shows strict + sound settings
  await page.locator('.exp-sec .seg button:has-text("Alarm")').click(); await page.waitForTimeout(200);
  expect(await page.locator('text=Keep me on it until I’m done').count() === 1, k + ': strict option missing');
  // preview the alarm: rings first, "I'm here" opens the questions
  await page.locator('button:has-text("Preview the check-in")').click(); await page.waitForSelector('.ij');
  expect(await page.locator('.ij-ring').count() === 1, k + ': alarm preview did not start with the ring screen');
  await page.screenshot({ path: out + k + '-3-ring.png' });
  await page.locator('.ij-here').click(); await page.waitForSelector('.ij-form');
  await page.screenshot({ path: out + k + '-4-form.png' });
  const save = page.locator('.ij-actions .btn').last();
  expect(await save.isDisabled(), k + ': save should wait for the required words');
  await page.locator('.ij-field textarea').nth(0).fill('Worked on the planner layout, then drifted to YouTube for twenty minutes.');
  await page.locator('.ij-field textarea').nth(1).fill('Finish the month view tests.');
  await page.waitForTimeout(100);
  expect(!(await save.isDisabled()), k + ': save still disabled after writing enough words');
  const before = mock.db.journal_entries.length;
  await save.click(); await page.waitForTimeout(400);
  expect(mock.db.journal_entries.length === before, k + ': preview should not save');
  // a real check-in: one minute ago, every-hour schedule → set times with the current minute
  const now = new Date(); const hh = String(now.getHours()).padStart(2, '0'), mm = String(now.getMinutes()).padStart(2, '0');
  await page.locator('.exp-sec .seg button:has-text("Notification")').click();
  await page.locator('.exp-sec .seg button:has-text("Set times")').click(); await page.waitForTimeout(200);
  await page.locator('.exp-sec input[aria-label="Add a time"], .exp-sec [aria-label="Add a time"] input').first().fill(`${hh}:${mm}`).catch(async () => {
    // TimeInput may be a custom control; set via evaluate on its inner input
    await page.evaluate(v => { const i = document.querySelector('.exp-sec [aria-label="Add a time"]'); if (i) { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); } }, `${hh}:${mm}`);
  });
  await page.locator('.exp-sec .btn:has-text("Add")').first().click(); await page.waitForTimeout(300);
  await page.evaluate(() => localStorage.removeItem('ot-ij-last'));
  await page.goto('http://localhost:4173/my-day'); await page.waitForTimeout(1500);
  const shown = await page.locator('.ij-form').count();
  expect(shown === 1, k + ': the check-in did not open at its time');
  if (shown) {
    await page.screenshot({ path: out + k + '-5-real.png' });
    await page.locator('.ij-field textarea').nth(0).fill('Answered emails and reviewed the planner for the next sprint properly.');
    await page.locator('.ij-field textarea').nth(1).fill('Ship the interval journal today.');
    await page.locator('.ij-actions .btn').last().click(); await page.waitForTimeout(600);
    const saved = mock.db.journal_entries.filter(e => (e.tags ?? []).includes('Interval'));
    expect(saved.length === 2, k + ': expected 2 interval entries, got ' + saved.length);
    expect(saved.every(e => /^What (did|will) you do/.test(e.body)), k + ': entry body should start with the question');
    expect(await page.locator('.ij').count() === 0, k + ': check-in still open after saving');
    // doesn't ask again for the same time
    await page.reload(); await page.waitForTimeout(1500);
    expect(await page.locator('.ij').count() === 0, k + ': asked again after answering');
  }
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'no problems');
await browser.close();
