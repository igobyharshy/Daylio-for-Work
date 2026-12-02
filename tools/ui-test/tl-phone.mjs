// Phone timeline: hold a "To plan" task and drag it onto a time; hold a bar to move it; a swipe on a bar scrolls.
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/tlp-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const mock = createMock();
await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
const page = await ctx.newPage(); page.on('pageerror', e => problems.push('page error: ' + e.message));
await page.goto('http://localhost:4173/');
await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(700);
const cdp = await ctx.newCDPSession(page);
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
const drag = async (x, y, x2, y2, hold = 520, steps = 14) => {
  await touch('touchStart', [[x, y]]); await page.waitForTimeout(hold);
  for (let i = 1; i <= steps; i++) { await touch('touchMove', [[x + (x2 - x) * i / steps, y + (y2 - y) * i / steps]]); await page.waitForTimeout(30); }
  await page.screenshot({ path: out + 'mid.png' });
  await touch('touchEnd', []); await page.waitForTimeout(500);
};
// View → Timeline closes the sheet straight away
await page.goto('http://localhost:4173/my-day'); await page.waitForTimeout(500);
await page.locator('[aria-label="View and filter"]').first().tap(); await page.waitForTimeout(400);
await page.locator('.seg button:has-text("Timeline")').first().tap(); await page.waitForTimeout(500);
expect(await page.locator('.tl-page').count() === 1, 'timeline shows');
expect(await page.locator('.popover').count() === 0, 'view sheet closed after picking Timeline');
await page.screenshot({ path: out + '1.png' });
// make sure there's a task to plan
const chips = page.locator('.tl-chip');
const n0 = await chips.count();
expect(n0 > 0, 'tasks waiting in To plan: ' + n0);
if (n0) {
  const title = (await chips.first().locator('.t-bm').innerText()).trim();
  await chips.first().scrollIntoViewIfNeeded();
  const b = await chips.first().boundingBox();
  const body = await page.locator('.tl-body').boundingBox();
  // drag up onto the timeline (the page scrolls up as you near the top)
  await drag(b.x + 120, b.y + b.height / 2, 260, Math.max(body.y + 30, 160), 520, 20);
  await page.waitForTimeout(400);
  const planned = await page.locator(`.tl-row:has-text("${title.slice(0, 20)}") .tl-bar.plan`).count();
  expect(planned > 0, 'dragged task now has a planned bar');
  await page.screenshot({ path: out + '2-planned.png' });
}
// hold a bar and move it right by ~an hour
const bar = page.locator('.tl-bar.plan').first();
if (await bar.count()) {
  await bar.scrollIntoViewIfNeeded();
  const before = await bar.getAttribute('data-tip');
  const bb = await bar.boundingBox();
  await drag(bb.x + bb.width / 2, bb.y + bb.height / 2, bb.x + bb.width / 2 + 60, bb.y + bb.height / 2, 520, 10);
  const after = await page.locator('.tl-bar.plan').first().getAttribute('data-tip');
  expect(before !== after, `holding and dragging moves the bar (${before} → ${after})`); console.log('bar:', before, '→', after);
  // a quick swipe on a bar scrolls instead of moving it
  const sc0 = await page.evaluate(() => document.querySelector('.tl-scroll').scrollLeft);
  const bb2 = await page.locator('.tl-bar.plan').first().boundingBox();
  const tip0 = await page.locator('.tl-bar.plan').first().getAttribute('data-tip');
  await drag(bb2.x + bb2.width / 2, bb2.y + 8, bb2.x + bb2.width / 2 - 150, bb2.y + 8, 30, 8);
  const sc1 = await page.evaluate(() => document.querySelector('.tl-scroll').scrollLeft);
  const tip1 = await page.locator('.tl-bar.plan').first().getAttribute('data-tip');
  expect(tip0 === tip1, 'a swipe doesn\'t move the bar');
  console.log('scroll by swipe:', sc0, '→', sc1);
}
await page.screenshot({ path: out + '3.png', fullPage: true });
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL OK');
await browser.close();
