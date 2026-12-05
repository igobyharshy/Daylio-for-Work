// 5 Dec batch: Areas, My Day views (+ Plan by view), selection bar flips, snooze flow on a phone, journal calendar,
// per-tracker Required in Alarm Journaling.
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/d5-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd';
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' page error: ' + e.message));
  const tap = async (sel, t = 250) => { const l = page.locator(sel).first(); if (phone) await l.tap(); else await l.click(); await page.waitForTimeout(t); };
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(700);

  // ---- areas ----
  await page.goto('http://localhost:4173/projects'); await page.waitForTimeout(400);
  await tap('.chip:has-text("Areas")');
  for (const [name, i] of [['Career building', 0], ['Looks maxing', 1]]) {
    await tap('.dialog .btn:has-text("New area")');
    await page.locator('.dialog input').last().fill(name);
    await tap('.dialog .btn:has-text("Create area")');
    await tap('.dialog .btn:has-text("Cancel")'); // the "Projects in …" picker that follows
  }
  expect(await page.locator('.area-row').count() === 2, k + ': two areas made');
  await page.screenshot({ path: out + k + '-1-areas.png' });
  await tap('.dialog .btn:has-text("Done")');
  // put Client A in Career building from its menu
  const row = page.locator(phone ? '.proj-row:has-text("Client A"), .task-row:has-text("Client A")' : '.ptable-row:has-text("Client A"), [role=row]:has-text("Client A")').first();
  await page.locator('[aria-label="Project options"]').nth(1).click(); await page.waitForTimeout(250);
  await tap('.menu-item:has-text("Put in an area")');
  await tap('.menu-item:has-text("Career building")');
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  expect(await page.locator('.area-head:has-text("Career building")').count() === 1, k + ': projects grouped by area');
  await page.screenshot({ path: out + k + '-2-projects.png', fullPage: !phone });

  // ---- My Day view ----
  await page.goto('http://localhost:4173/my-day'); await page.waitForTimeout(500);
  await tap('.vtabs-empty .btn:has-text("Add a view")');
  await page.locator('.view-dialog input').first().fill('Work life');
  await tap('.view-dialog .chip:has-text("Career building")');
  await page.screenshot({ path: out + k + '-3-view-dialog.png' });
  await tap('.view-dialog .btn:has-text("Add view")');
  expect(await page.locator('.vtab.on:has-text("Work life")').count() === 1, k + ': the new view is open');
  const inView = await page.locator('.task-row').count();
  await page.screenshot({ path: out + k + '-4-view.png' });
  await tap('.vtab:has-text("All")');
  const inAll = await page.locator('.task-row').count();
  expect(inAll > inView, `${k}: the view shows fewer tasks (${inView} vs ${inAll})`);
  if (await page.locator('.plan-line').count()) {
    await tap('.vtab:has-text("Work life")');
    const t = await page.locator('.plan-line .t-bm').innerText().catch(() => '');
    expect(!t || t.includes('Work life'), k + ': Plan line speaks for the view: ' + t);
  }

  // ---- selection bar flips (computer) ----
  if (!phone) {
    await tap('.vtab:has-text("All")');
    const rows = page.locator('.task-row:not(.phone)');
    await rows.nth(0).click({ modifiers: ['Control'] }); await rows.nth(1).click({ modifiers: ['Control'] });
    expect(await page.locator('.sel-bar .btn:has-text("Remove from My Day")').count() === 1, 'picked My Day tasks offer Remove from My Day');
    await page.screenshot({ path: out + k + '-5-selbar.png' });
    const before = await page.locator('.task-row').count();
    await tap('.sel-bar .btn:has-text("Remove from My Day")', 500);
    expect(await page.locator('.task-row').count() === before - 2, 'two tasks left My Day');
  }

  // ---- journal calendar ----
  await page.goto('http://localhost:4173/journal'); await page.waitForTimeout(500);
  await page.screenshot({ path: out + k + '-6-calendar.png' });

  // ---- Alarm Journaling: trackers each with Required; snooze flow ----
  await page.goto('http://localhost:4173/settings/experimental'); await page.waitForTimeout(400);
  await page.locator('[role=switch][aria-label="Alarm Journaling"]').first().click(); await page.waitForTimeout(300);
  await page.goto('http://localhost:4173/alarm-clock'); await page.waitForTimeout(500);
  await page.locator('.ijs-addq:has-text("Add a tracker")').click(); await page.waitForTimeout(250);
  if (await page.locator('.popover .menu-item').count() > 2) { await page.locator('.popover .menu-item').nth(0).click(); await page.waitForTimeout(250); }
  else await page.keyboard.press('Escape');
  const trk = await page.locator('.ijs-trk').count();
  expect(trk === 0 || await page.locator('.ijs-trk .ijs-req').count() === trk, k + ': each tracker has its own Required');
  await page.locator('.ijs-style:has-text("Alarm")').click(); await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelector('.ijs-trk')?.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: out + k + '-7-trackers.png' });
  await page.locator('.ijs-test').click(); await page.waitForTimeout(5800);
  await page.waitForSelector('.ij');
  await page.screenshot({ path: out + k + '-8-ring.png' });
  await page.locator('.ij-ring .ij-snz:has-text("10 min")').click(); await page.waitForTimeout(400);
  const pill = page.locator('.ij-snzpill');
  expect(await pill.count() === 1, k + ': snoozed pill shows');
  const pb = await pill.boundingBox();
  expect(pb && pb.height <= 52, k + ': pill on one line, height ' + (pb && pb.height));
  await page.screenshot({ path: out + k + '-9-pill.png' });
  await page.locator('.ij-snzpill-go').click(); await page.waitForTimeout(400);
  expect(await page.locator('.ij').count() === 1, k + ': Write now opens the check-in');
  await page.locator('.ij-head .btn:has-text("Snooze")').click(); await page.waitForTimeout(200);
  await page.screenshot({ path: out + k + '-10-form-snooze.png' });
  await page.locator('.ij-snz:has-text("5 min")').first().click(); await page.waitForTimeout(400);
  expect(await page.locator('.ij-snzpill').count() === 1, k + ': snoozing from the form shows the pill too');
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL OK');
await browser.close();
