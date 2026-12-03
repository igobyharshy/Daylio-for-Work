// Habit Ladders: list page (day switcher) and a habit's page (heatmap) on a computer and a phone.
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const tag = process.argv[2] || 'a';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];
for (const [k, opts] of [['d', { viewport: { width: 1440, height: 900 } }], ['p', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]]) {
  const ctx = await browser.newContext(opts);
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' ' + e.message));
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(700);
  await page.goto('http://localhost:4173/settings/experimental'); await page.waitForTimeout(400);
  await page.locator('[role=switch][aria-label="Habit Ladders"]').first().click(); await page.waitForTimeout(300);
  await page.goto('http://localhost:4173/ladders'); await page.waitForTimeout(400);
  for (const t of ['Reading', 'Workout']) {
    await page.locator('.btn:has-text("New ladder"), .fab, [aria-label="New ladder"]').first().click(); await page.waitForTimeout(300);
    await page.locator(`.lad-tpl:has-text("${t}")`).click(); await page.waitForTimeout(200);
    await page.locator('.lad-ed .dialog-actions .btn:has-text("Create ladder")').click(); await page.waitForTimeout(400);
  }
  await page.locator('.lad-rung >> nth=1').click(); await page.waitForTimeout(300);
  await page.screenshot({ path: `tools/ui-test/shots/lp-${tag}-${k}-list.png` });
  await page.locator('.lad-card-head').first().click(); await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector('.lad-heat-wrap')?.scrollIntoView({ block: 'center' })); await page.waitForTimeout(300);
  await page.screenshot({ path: `tools/ui-test/shots/lp-${tag}-${k}-page.png` });
  const over = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  if (over) problems.push(k + ': habit page scrolls sideways');
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL OK');
await browser.close();
