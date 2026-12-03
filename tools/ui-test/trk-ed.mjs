// Settings → Journal: the page, the add-tracker dialog and the tracker editor on a phone and a computer.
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
  await page.locator('[role=switch][aria-label="Alarm Journaling"]').first().click(); await page.waitForTimeout(300);
  await page.goto('http://localhost:4173/settings/trackers'); await page.waitForTimeout(500);
  await page.screenshot({ path: `tools/ui-test/shots/te-${tag}-${k}-page.png`, fullPage: true });
  await page.locator('.trk-head .btn:has-text("Add tracker")').click(); await page.waitForTimeout(400);
  await page.locator('.dialog button.col.gap-8').first().click(); await page.waitForTimeout(400);
  await page.screenshot({ path: `tools/ui-test/shots/te-${tag}-${k}-editor.png` });
  // anything wider than the dialog = sideways drag on a phone
  const wide = await page.evaluate(() => { const d = document.querySelector('.dialog'); if (!d) return 'no dialog'; const r = d.getBoundingClientRect(); const out = [...d.querySelectorAll('*')].filter(n => { const b = n.getBoundingClientRect(); return b.width > 0 && (b.right > r.right + 1 || b.left < r.left - 1); }).slice(0, 5).map(n => n.className + ' ' + Math.round(n.getBoundingClientRect().right)); return { sw: d.scrollWidth, cw: d.clientWidth, out }; });
  console.log(k, JSON.stringify(wide));
  for (const ty of ['Levels', 'Group', 'Duration', 'Count', 'Time of day']) {
    await page.locator(`.dialog button:has-text("${ty}")`).first().click(); await page.waitForTimeout(250);
    const w = await page.evaluate(() => { const d = document.querySelector('.dialog'); const r = d.getBoundingClientRect(); return { sw: d.scrollWidth, cw: d.clientWidth, doc: document.documentElement.scrollWidth, out: [...d.querySelectorAll('*')].filter(n => { const b = n.getBoundingClientRect(); return b.width > 0 && b.right > r.right + 1; }).slice(0, 4).map(n => (n.className || n.tagName) + ' ' + Math.round(n.getBoundingClientRect().right)) }; });
    if (w.sw > w.cw + 1 || w.out.length || w.doc > (k === 'p' ? 391 : 1441)) problems.push(k + ' ' + ty + ': ' + JSON.stringify(w));
    if (k === 'p') await page.screenshot({ path: `tools/ui-test/shots/te-${tag}-${k}-${ty.replace(/ /g, '')}.png` });
  }
  await page.locator('.dialog button:has-text("Points")').first().click(); await page.waitForTimeout(200);
  // checkboxes: tagged + alarm together
  await page.locator('.dialog .t-bm:has-text("Journal entries tagged")').click().catch(() => {});
  await page.locator('[role=checkbox]:has-text("Alarm Journaling check-ins")').click().catch(() => problems.push(k + ': no alarm checkbox'));
  const checked = await page.locator('[role=checkbox][aria-checked=true]').count();
  if (checked !== 2) problems.push(k + ': tagged + alarm both ticked: ' + checked);
  await page.screenshot({ path: `tools/ui-test/shots/te-${tag}-${k}-editor2.png`, fullPage: true });
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL OK');
await browser.close();
