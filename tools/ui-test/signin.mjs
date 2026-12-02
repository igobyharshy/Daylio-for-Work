// Sign-in screens on a computer and a phone, light and dark: sign in, create account, forgot.
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const tag = process.argv[2] || 'a';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];
for (const [k, opts] of [['d', { viewport: { width: 1440, height: 900 } }], ['p', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ['t', { viewport: { width: 820, height: 1000 } }]]) {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext(opts);
    const mock = createMock();
    await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
    await ctx.addInitScript(t => { try { localStorage.setItem('ontrack-theme', t); } catch {} }, theme);
    const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' ' + e.message));
    await page.goto('http://localhost:4173/'); await page.waitForSelector('.signin'); await page.waitForTimeout(400);
    await page.screenshot({ path: `tools/ui-test/shots/si-${tag}-${k}-${theme}-in.png` });
    if (theme === 'light') {
      await page.locator('button:has-text("Create an account")').click(); await page.waitForTimeout(300);
      await page.screenshot({ path: `tools/ui-test/shots/si-${tag}-${k}-up.png` });
      // nothing should spill sideways
      const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (over) problems.push(k + ': page scrolls sideways');
    }
    await ctx.close();
  }
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL OK');
await browser.close();
