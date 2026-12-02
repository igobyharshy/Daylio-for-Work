// 29 Nov housekeeping: More sheet (pins only when editing), alarm clock page + snooze, planner views.
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/hk-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd';
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' page error: ' + e.message));
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(700);
  await page.goto('http://localhost:4173/settings/experimental'); await page.waitForTimeout(400);
  expect(await page.locator('.ijs-sec').count() === 0, k + ': experimental tab has no alarm settings');
  for (const lab of ['Alarm Journaling', 'Habit Ladders']) await page.locator(`[role=switch][aria-label="${lab}"]`).first().click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: out + k + '-1-exp.png' });
  await page.locator('.exp-open .btn:has-text("Open settings")').click(); await page.waitForTimeout(400);
  expect(page.url().endsWith('/alarm-clock'), k + ': opens the alarm page');
  expect(await page.locator('.ijs-sec').count() >= 5, k + ': alarm sections on the page');
  const testBtn = page.locator('.ijs-test');
  expect((await testBtn.innerText()).trim() === 'Test it', k + ': test button says Test it: ' + await testBtn.innerText());
  const tb = await testBtn.boundingBox(); expect(tb.height <= 44, k + ': Test it on one line');
  await page.screenshot({ path: out + k + '-2-alarm.png', fullPage: true });

  // preview with alarm style: ring screen has snooze 5/10/15
  await page.locator('.ijs-style:has-text("Alarm")').click(); await page.waitForTimeout(200);
  await page.locator('.ijs-try .btn:has-text("Preview")').click(); await page.waitForSelector('.ij'); await page.waitForTimeout(300);
  expect(await page.locator('.ij-ring .ij-snz').count() === 3, k + ': three snooze buttons on the ring screen');
  await page.screenshot({ path: out + k + '-3-ring.png' });
  await page.locator('.ij-here').click(); await page.waitForTimeout(300);
  await page.locator('.ij-head .btn:has-text("Snooze")').click(); await page.waitForTimeout(200);
  expect(await page.locator('.ij-form .ij-snz').count() === 3, k + ': snooze under the header');
  await page.screenshot({ path: out + k + '-4-form.png' });
  await page.locator('.ij-form .ij-snz:has-text("15 min")').click(); await page.waitForTimeout(300);
  expect(await page.locator('.ij').count() === 0, k + ': snooze closes the check-in');

  if (phone) {
    await page.goto('http://localhost:4173/settings/account'); await page.waitForTimeout(400);
    expect(!(await page.locator('[aria-label="More places"]').getAttribute('class')).includes(' on'), 'More not lit on Settings');
    await page.locator('[aria-label="More places"]').click(); await page.waitForTimeout(400);
    const tiles = await page.locator('.m-more-tile').count();
    expect(tiles === 3, 'More shows only the places not in the bar: ' + tiles);
    expect(await page.locator('.m-more-pin').count() === 0, 'no pins until editing');
    await page.screenshot({ path: out + k + '-5-more.png' });
    await page.locator('.m-more-head [aria-label="Choose what’s in the bar"]').click(); await page.waitForTimeout(300);
    expect(await page.locator('.m-more-pin').count() === 7, 'editing shows every place with a pin');
    await page.screenshot({ path: out + k + '-6-more-edit.png' });
    await page.keyboard.press('Escape');
  }
  // planner views
  for (const sc of phone ? ['M', 'Q'] : ['Month', 'Quarter', 'Year']) {
    await page.goto('http://localhost:4173/planner'); await page.waitForTimeout(400);
    await page.locator(`.pl-nav .seg button:has-text("${sc}")`).first().click(); await page.waitForTimeout(400);
    await page.screenshot({ path: out + k + '-pl-' + sc + '.png' });
  }
  await page.locator('.pl-nav .seg button').first().click(); await page.waitForTimeout(300);
  if (phone) { await page.locator('.pl-tray-btn').click(); await page.waitForTimeout(400); await page.screenshot({ path: out + k + '-pl-tray.png' }); }
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL OK');
await browser.close();
