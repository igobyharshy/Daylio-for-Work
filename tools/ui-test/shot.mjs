// Quick screenshots: node tools/ui-test/shot.mjs <tag> <route> [d|p|dp] [js-to-run-before-shot] [fullPage]
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const [tag, route, which = 'dp', js = '', full = ''] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd'; if (!which.includes(k)) continue;
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => console.log(k, 'page error', e.message));
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(700);
  await page.goto('http://localhost:4173/settings/experimental'); await page.waitForTimeout(400);
  for (const lab of ['Alarm Journaling', 'Habit Ladders']) {
    const sw = page.locator(`[role=switch][aria-label="${lab}"]`).first();
    if (await sw.count() && (await sw.getAttribute('aria-checked')) !== 'true') { await sw.click(); await page.waitForTimeout(250); }
  }
  await page.goto('http://localhost:4173' + route); await page.waitForTimeout(700);
  if (js) { await page.evaluate(js); await page.waitForTimeout(500); }
  await page.screenshot({ path: `tools/ui-test/shots/s-${tag}-${k}.png`, fullPage: !!full });
  await ctx.close();
}
await browser.close();
