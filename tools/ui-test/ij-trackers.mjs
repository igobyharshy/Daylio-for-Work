// Alarm clock method round 3: phone status card, "also ask on computers", trackers at every check-in;
// tracker editor (name vs question preview, type grid) and the compact duration input.
// usage: node tools/ui-test/ij-trackers.mjs
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/ijt-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd';
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' page error: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|realtime|websocket/i.test(m.text())) problems.push(k + ' console: ' + m.text().slice(0, 160)); });
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(800);

  // duration input in the journal check-in
  await page.goto('http://localhost:4173/journal'); await page.waitForTimeout(800);
  const logBtn = page.locator('.checkin-bar .btn:has-text("Log check-in"), .checkin-bar .btn:has-text("Continue"), .checkin-bar .btn:has-text("Edit")').first();
  if (await logBtn.count()) { await logBtn.click(); await page.waitForTimeout(600); }
  const dur = page.locator('.dur').first();
  if (await dur.count()) {
    await dur.locator('[aria-label="Hours"]').fill('7'); await dur.locator('[aria-label="Minutes"]').fill('30');
    await page.waitForTimeout(150);
    expect(await dur.locator('[aria-label="Hours"]').inputValue() === '7' && await dur.locator('[aria-label="Minutes"]').inputValue() === '30', k + ': duration typed 7h30');
    await dur.locator('[aria-label="15 minutes more"]').click();
    expect(await dur.locator('[aria-label="Minutes"]').inputValue() === '45', k + ': +15 → 7h45');
    const box = await dur.boundingBox(); const card = await page.evaluate(() => { const d = document.querySelector('.dur'); let el = d?.parentElement; while (el && el.scrollWidth <= el.clientWidth + 1 && el.clientWidth < 360) el = el.parentElement; const r = (el ?? d).getBoundingClientRect(); return { x: r.x, width: r.width }; });
    expect(box.width < 300, k + ': duration control compact: ' + box.width);
    if (card) expect(box.x + box.width <= card.x + card.width + 1, k + ': duration inside its card');
    await page.screenshot({ path: out + k + '-1-journal.png' });
  } else problems.push(k + ': no duration input on Journal');

  // turn on the alarm clock method, add a tracker from its settings
  await page.goto('http://localhost:4173/settings/experimental'); await page.waitForTimeout(500);
  await page.locator('.ijs-hero [aria-label="Alarm Journaling"]').click(); await page.waitForTimeout(300);
  await page.goto('http://localhost:4173/alarm-clock'); await page.waitForTimeout(500);
  expect(await page.locator('.ijs-phone').count() === 1, k + ': phone status card');
  expect((await page.locator('.ijs-phone').innerText()).includes('phone'), k + ': phone status text');
  await page.locator('.ijs-sec:has-text("Trackers") .ijs-addq').click(); await page.waitForTimeout(200);
  const newItem = page.locator('.menu :text("New tracker")');
  if (await newItem.count()) await newItem.click();
  await page.waitForTimeout(300);
  await page.locator('.dlg-low button:has-text("Levels")').last().click(); await page.waitForTimeout(300);
  expect(await page.locator('.trk-types').count() === 1, k + ': type grid');
  await page.locator('input[placeholder="e.g. Pride meter"]').fill('Pride meter');
  let prev = await page.locator('.trk-prev-head').innerText();
  expect(prev.includes('Pride meter') && prev.includes('Your question'), k + ': name shows as name, not as the question: ' + prev);
  await page.locator('input[placeholder="e.g. How proud are you of this hour?"]').fill('How proud are you of this hour?');
  prev = await page.locator('.trk-prev-head').innerText();
  expect(prev.includes('How proud are you'), k + ': question in preview');
  expect(await page.locator('[role=checkbox][aria-checked=true]:has-text("Alarm Journaling check-ins")').count() === 1, k + ': new tracker from here defaults to alarm check-ins');
  await page.screenshot({ path: out + k + '-2-editor.png', fullPage: true });
  await page.locator('.dlg-low .btn:has-text("Add tracker")').click(); await page.waitForTimeout(400);
  expect(await page.locator('.ijs-trk:has-text("Pride meter")').count() === 1, k + ': tracker listed in the alarm settings');
  await page.screenshot({ path: out + k + '-3-settings.png', fullPage: true });

  // preview check-in shows it
  await page.locator('.ijs-try .btn:has-text("Preview")').click(); await page.waitForSelector('.ij'); await page.waitForTimeout(300);
  expect(await page.locator('.ij-trk:has-text("How proud are you")').count() === 1, k + ': tracker asked in the check-in');
  await page.screenshot({ path: out + k + '-4-checkin.png', fullPage: true });
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL OK');
await browser.close();
