// Consistency audit: every page on desktop and phone, screenshots + measured header/rows/padding.
// usage: node tools/ui-test/audit.mjs [tag]
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const tag = process.argv[2] || 'a';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = `tools/ui-test/shots/audit-${tag}-`;
const problems = [];
const routes = ['/my-day', '/planner', '/projects', '/journal', '/insights', '/ladders', '/alarm-clock', '/settings/work-day', '/settings/account', '/settings/experimental', '/settings/appearance', '/settings/trackers', '/settings/statuses', '/settings/notifications', '/settings/default-tags'];
const rows = [];
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd';
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' page error: ' + e.message));
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(800);
  // turn both experiments on
  await page.goto('http://localhost:4173/settings/experimental'); await page.waitForTimeout(500);
  for (const lab of ['Alarm Journaling', 'Habit Ladders']) {
    const sw = page.locator(`[role=switch][aria-label="${lab}"]`).first();
    if (await sw.count() && (await sw.getAttribute('aria-checked')) !== 'true') { await sw.click(); await page.waitForTimeout(300); }
  }
  for (const r of routes) {
    await page.goto('http://localhost:4173' + r); await page.waitForTimeout(700);
    const m = await page.evaluate(() => {
      const px = v => Math.round(parseFloat(v) * 10) / 10;
      const content = document.querySelector('.content');
      const cr = content?.getBoundingClientRect();
      const cs = content ? getComputedStyle(content) : null;
      const head = document.querySelector('.content .page-head');
      const t = head?.querySelector('.title > :first-child');
      const ts = t ? getComputedStyle(t) : null;
      const hr = head?.getBoundingClientRect();
      const nxt = head?.nextElementSibling; const nr = nxt?.getBoundingClientRect();
      const tr = t?.getBoundingClientRect();
      const sub = head?.querySelector('.title > :nth-child(2)'); const ss = sub ? getComputedStyle(sub) : null;
      return {
        url: location.pathname,
        pad: cs ? `${px(cs.paddingTop)}/${px(cs.paddingRight)}/${px(cs.paddingBottom)}/${px(cs.paddingLeft)} gap ${cs.rowGap}` : '-',
        titleX: tr && cr ? Math.round(tr.left - cr.left) : null, titleY: tr && cr ? Math.round(tr.top - cr.top) : null,
        title: ts ? `${ts.fontSize}/${ts.lineHeight} w${ts.fontWeight}` : '-', sub: ss ? `${ss.fontSize}/${ss.lineHeight}` : '-',
        headH: hr ? Math.round(hr.height) : null, gapAfter: hr && nr ? Math.round(nr.top - hr.bottom) : null,
        contentW: cr ? Math.round(cr.width) : null,
      };
    });
    rows.push({ k, r, ...m });
    await page.screenshot({ path: out + k + r.replace(/\//g, '_') + '.png' });
  }
  await ctx.close();
}
console.table(rows);
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'no page errors');
await browser.close();
