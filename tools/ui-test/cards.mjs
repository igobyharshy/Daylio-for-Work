// Lists every "card" (filled box, radius>0, wide) on each page with its padding and radius, to spot outliers.
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const routes = (process.argv[2] || '/my-day,/planner,/projects,/journal,/insights,/ladders,/alarm-clock,/settings/work-day,/settings/account,/settings/experimental,/settings/appearance,/settings/trackers,/settings/statuses,/settings/notifications,/settings/default-tags').split(',');
const agg = {};
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd';
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage();
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(800);
  await page.goto('http://localhost:4173/settings/experimental'); await page.waitForTimeout(500);
  for (const lab of ['Alarm Journaling', 'Habit Ladders']) {
    const sw = page.locator(`[role=switch][aria-label="${lab}"]`).first();
    if (await sw.count() && (await sw.getAttribute('aria-checked')) !== 'true') { await sw.click(); await page.waitForTimeout(300); }
  }
  for (const r of routes) {
    await page.goto('http://localhost:4173' + r); await page.waitForTimeout(600);
    const list = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('.content *').forEach(el => {
        const s = getComputedStyle(el); const b = el.getBoundingClientRect();
        if (b.width < 240 || b.height < 40) return;
        const bg = s.backgroundColor; const filled = bg !== 'rgba(0, 0, 0, 0)' || s.borderTopWidth !== '0px';
        if (!filled || parseFloat(s.borderTopLeftRadius) === 0) return;
        if (el.matches('button, input, textarea, .btn, .seg, .field, .task-row, .kcard')) return;
        const cls = (typeof el.className === 'string' ? el.className : '').split(' ').filter(Boolean).slice(0, 2).join('.');
        out.push(`${cls || el.tagName} pad ${s.paddingTop}/${s.paddingRight}/${s.paddingBottom}/${s.paddingLeft} r ${s.borderTopLeftRadius}`);
      });
      return out;
    });
    for (const l of new Set(list)) { (agg[k + ' ' + l] ??= []).push(r); }
  }
  await ctx.close();
}
for (const [l, rs] of Object.entries(agg).sort()) console.log(l.padEnd(80), [...new Set(rs)].join(' '));
await browser.close();
