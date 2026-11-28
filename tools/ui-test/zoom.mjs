// Timeline zoom bar: drag the ends to zoom, the middle to scroll, Ctrl+wheel. usage: node tools/ui-test/zoom.mjs
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd';
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1300, height: 820 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(e.message));
  await page.goto('http://localhost:4173');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(800);
  if (phone) { await page.locator('.ibtn[aria-label="View and filter"]').tap(); await page.locator('.seg button:has-text("Timeline")').tap(); await page.keyboard.press('Escape'); await page.locator('.scrim').first().tap().catch(() => {}); }
  else await page.locator('[aria-label="Timeline"], .seg button:has-text("Timeline"), button[title="Timeline"]').first().click();
  await page.waitForSelector('.tl-zoom-thumb'); await page.waitForTimeout(500);
  await page.evaluate(() => document.querySelector('.tl-zoom').scrollIntoView({ block: 'center' })); await page.waitForTimeout(300);
  // start from the morning: click the left part of the track
  const tr = await page.locator('.tl-zoom-track').boundingBox();
  await page.mouse.click(tr.x + 3, tr.y + tr.height / 2); await page.waitForTimeout(200);
  const hourW = () => page.evaluate(() => document.querySelector('.tl-hour').getBoundingClientRect().width);
  const thumb = () => page.locator('.tl-zoom-thumb').boundingBox();
  const w0 = await hourW(); const t0 = await thumb();
  await page.locator('.tl').screenshot({ path: `tools/ui-test/shots/z-${k}-0.png` });
  // drag the right end to the right: zoom out (more hours, narrower hours)
  const r = await page.locator('.tl-zoom-thumb .end.r').boundingBox();
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await page.mouse.down();
  await page.mouse.move(r.x + 220, r.y + r.height / 2, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(200);
  const w1 = await hourW(); const t1 = await thumb();
  expect(w1 < w0 * 0.85, `${k}: dragging the end did not zoom out (${w0} → ${w1})`);
  expect(t1.width > t0.width, `${k}: thumb did not grow`);
  await page.locator('.tl').screenshot({ path: `tools/ui-test/shots/z-${k}-1-out.png` });
  // drag the left end to the right: zoom in
  const l = await page.locator('.tl-zoom-thumb .end.l').boundingBox();
  await page.mouse.move(l.x + l.width / 2, l.y + l.height / 2); await page.mouse.down();
  await page.mouse.move(l.x + (phone ? 120 : 300), l.y + l.height / 2, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(200);
  const w2 = await hourW();
  expect(w2 > w1 * 1.3, `${k}: dragging the left end did not zoom in (${w1} → ${w2})`);
  await page.locator('.tl').screenshot({ path: `tools/ui-test/shots/z-${k}-2-in.png` });
  // drag the middle: scrolls, same zoom
  const sx0 = await page.evaluate(() => document.querySelector('.tl-scroll').scrollLeft);
  const m = await thumb();
  await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2); await page.mouse.down();
  const room = await page.evaluate(() => { const s = document.querySelector('.tl-scroll'); return s.scrollWidth - s.clientWidth - s.scrollLeft > s.scrollLeft ? 1 : -1; });
  await page.mouse.move(m.x + m.width / 2 + 60 * room, m.y + m.height / 2, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(200);
  const sx1 = await page.evaluate(() => document.querySelector('.tl-scroll').scrollLeft);
  expect(Math.abs(sx1 - sx0) > 30 && Math.abs((await hourW()) - w2) < 1, `${k}: dragging the middle did not scroll (${sx0} → ${sx1})`);
  // zoom all the way out: whole day fits
  for (let i = 0; i < 3; i++) { const rr = await page.locator('.tl-zoom-thumb .end.r').boundingBox(); await page.mouse.move(rr.x + 5, rr.y + 5); await page.mouse.down(); await page.mouse.move(rr.x + 2000, rr.y + 5, { steps: 5 }); await page.mouse.up(); const ll = await page.locator('.tl-zoom-thumb .end.l').boundingBox(); await page.mouse.move(ll.x + 5, ll.y + 5); await page.mouse.down(); await page.mouse.move(ll.x - 2000, ll.y + 5, { steps: 5 }); await page.mouse.up(); }
  await page.waitForTimeout(200);
  const full = await page.evaluate(() => { const s = document.querySelector('.tl-scroll'); return s.scrollWidth - s.clientWidth; });
  expect(full < 4, `${k}: whole day doesn't fit when fully zoomed out (overflow ${full})`);
  await page.locator('.tl').screenshot({ path: `tools/ui-test/shots/z-${k}-3-whole-day.png` });
  if (!phone) {
    // Ctrl + wheel zooms in around the pointer
    const box = await page.locator('.tl-scroll').boundingBox();
    await page.mouse.move(box.x + 600, box.y + 60); await page.keyboard.down('Control');
    for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control'); await page.waitForTimeout(200);
    expect((await hourW()) > 60, 'ctrl+wheel did not zoom in: ' + await hourW());
    // remembered after reload
    const before = await hourW(); await page.reload(); await page.waitForSelector('.tl-zoom-thumb'); await page.waitForTimeout(500);
    expect(Math.abs((await hourW()) - before) < 2, `zoom not remembered (${before} → ${await hourW()})`);
  }
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'no problems');
await browser.close();
