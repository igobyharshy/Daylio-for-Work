// 2 Dec batch: entry sheet, Needs reflection (swipe), notifications clear, reflections switch, Alarm Journaling
// (question tags, timeline step, readable levels), Habit Ladders day switcher, activities with a journal note,
// Crimson theme, multi-select on a computer.
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/dec-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
const only = process.argv[2] || 'dp';
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd'; if (!only.includes(k)) continue;
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' page error: ' + e.message));
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
  const slide = async (sel, dx) => {
    const b = await page.locator(sel).first().boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
    if (phone) { await touch('touchStart', [[x, y]]); for (let i = 1; i <= 10; i++) { await touch('touchMove', [[x + dx * i / 10, y]]); await page.waitForTimeout(20); } await touch('touchEnd', []); }
    else { await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 10; i++) { await page.mouse.move(x + dx * i / 10, y); await page.waitForTimeout(20); } await page.mouse.up(); }
    await page.waitForTimeout(500);
  };
  const tap = async sel => { const l = page.locator(sel).first(); if (phone) await l.tap(); else await l.click(); await page.waitForTimeout(300); };
  const noSideScroll = async where => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && (document.querySelector('.main')?.scrollWidth ?? 0) <= (document.querySelector('.main')?.clientWidth ?? 0) + 1), `${k}: ${where} scrolls sideways`);
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(800);

  // ---- journal: new entry and edit in a sheet ----
  await page.goto('http://localhost:4173/journal'); await page.waitForTimeout(500);
  await tap('.checkin-bar .btn'); await page.waitForTimeout(300);
  await tap('.sheet .btn:has-text("New entry")');
  expect(await page.locator('.dialog.entry-sheet').count() === 1, k + ': New entry opens the entry sheet');
  await page.locator('.entry-sheet textarea').first().fill('Test entry from the sheet');
  await page.screenshot({ path: out + k + '-1-entry-new.png' });
  await tap('.entry-sheet .btn:has-text("Save")');
  expect(await page.locator('.dialog.entry-sheet').count() === 0, k + ': sheet closes on save');
  const first = (await page.locator('.sheet .entry-card').first().innerText());
  expect(first.includes('Test entry from the sheet'), k + ': newest entry is first');
  await tap('.sheet .entry-card');
  expect(await page.locator('.dialog.entry-sheet [aria-label="Delete entry"]').count() === 1, k + ': tapping an entry opens it in the sheet');
  await page.screenshot({ path: out + k + '-2-entry-edit.png' });
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);

  // ---- needs reflection ----
  await page.goto('http://localhost:4173/journal/review'); await page.waitForTimeout(600);
  const n0 = await page.locator('.rv-row').count();
  expect(n0 >= 2, k + ': reflections listed ' + n0);
  await noSideScroll('Needs reflection');
  await page.screenshot({ path: out + k + '-3-review.png' });
  await slide('.rv-list .swipe', 260);
  expect(await page.locator('.rv-row').count() === n0 - 1, k + ': slide right skips');
  await slide('.rv-list .swipe', -260);
  expect(await page.locator('.popover .menu-item:has-text("In 30 min")').count() === 1, k + ': slide left asks when to snooze');
  await page.screenshot({ path: out + k + '-4-snooze.png' });
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  if (await page.locator('.rv-row').count()) {
    await tap('.rv-row');
    expect(await page.locator('.dialog.entry-sheet[aria-label="Reflect"]').count() === 1, k + ': tapping opens the reflect sheet');
    await page.screenshot({ path: out + k + '-5-reflect.png' });
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  }

  // ---- settings → Journal: reflections switch ----
  await page.goto('http://localhost:4173/settings/trackers'); await page.waitForTimeout(500);
  expect(await page.locator('.tab.on:has-text("Journal")').count() === 1, k + ': tab is called Journal');
  await page.screenshot({ path: out + k + '-6-journal-settings.png' });

  // ---- notifications ----
  await page.evaluate(() => {});
  await tap('[aria-label^="Notifications"], [aria-label="Notifications"]').catch(() => {});
  await page.waitForTimeout(300);
  await page.screenshot({ path: out + k + '-7-notifs.png' });
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);

  // ---- experiments on ----
  await page.goto('http://localhost:4173/settings/experimental'); await page.waitForTimeout(400);
  for (const lab of ['Alarm Journaling', 'Habit Ladders']) { const sw = page.locator(`[role=switch][aria-label="${lab}"]`).first(); if ((await sw.getAttribute('aria-checked')) !== 'true') { await sw.click(); await page.waitForTimeout(250); } }
  // ladder from a template
  await page.goto('http://localhost:4173/ladders'); await page.waitForTimeout(400);
  await tap('.btn:has-text("New ladder")');
  await tap('.lad-tpl:has-text("Reading")');
  await tap('.lad-ed .dialog-actions .btn:has-text("Create ladder")');
  await page.waitForTimeout(400);
  expect(await page.locator('.lad-daynav').count() === 1, k + ': day switcher on Habit Ladders');
  await tap('.lad-daynav [aria-label="Day before"]');
  expect((await page.locator('.lad-daynav-t').innerText()).includes('Yesterday'), k + ': went back to yesterday');
  await tap('.lad-rung >> nth=1');
  expect((await page.locator('.lad-status').first().innerText()).includes('10 minutes'), k + ': logged level shows its meaning: ' + await page.locator('.lad-status').first().innerText());
  await page.screenshot({ path: out + k + '-8-ladders-yesterday.png' });

  // ---- alarm journaling page ----
  await page.goto('http://localhost:4173/alarm-clock'); await page.waitForTimeout(500);
  expect((await page.locator('.page-head .t-hl').innerText()).includes('Alarm Journaling'), k + ': renamed Alarm Journaling');
  expect(await page.getByText('A mistake to learn from', { exact: true }).count() === 0, k + ': mistake option gone');
  expect(await page.getByText('Task reflections', { exact: true }).count() > 0, k + ': Task reflections label');
  expect(await page.locator('.ijs-tag').count() > 0, k + ': questions have a tag');
  await tap('.ijs-tag');
  await page.screenshot({ path: out + k + '-9-question-tag.png' });
  await tap('.menu-item:has-text("Idea")');
  expect((await page.locator('.ijs-tag').first().innerText()).includes('Idea'), k + ': question tag changed');
  await page.screenshot({ path: out + k + '-10-alarm-page.png', fullPage: true });
  await tap('.ijs-try .btn:has-text("Preview")'); await page.waitForSelector('.ij');
  if (await page.locator('.ij-here').count()) await tap('.ij-here');
  expect(await page.locator('#ij-timeline').count() === 1, k + ': Today’s timeline row in the check-in');
  await page.locator('#ij-ladders .btn').click().catch(() => {}); await page.waitForTimeout(300);
  if (await page.locator('.lad-levels').count()) { expect((await page.locator('.lad-levels').first().innerText()).includes('One page'), k + ': ladder levels say what they mean'); await page.screenshot({ path: out + k + '-11-ij-ladders.png' }); await tap('.ij-head [aria-label="Back"]'); }
  await page.locator('#ij-timeline .btn').click(); await page.waitForTimeout(500);
  expect(await page.locator('.ij-tl .tl-page').count() === 1, k + ': timeline opens inside the check-in');
  await page.screenshot({ path: out + k + '-12-ij-timeline.png' });
  // add an activity with a journal note from inside the check-in
  await page.locator('.ij-tl .btn:has-text("Activity"), .ij-tl .tl-row.add .tl-lane').first().click(); await page.waitForTimeout(300);
  expect(await page.locator('.popover textarea').count() === 1, k + ': activity editor has a journal field');
  await page.locator('.popover .chip:has-text("Lunch"), .popover button:has-text("Lunch")').first().click();
  await page.locator('.popover textarea').fill('Dal, rice and curd');
  await page.screenshot({ path: out + k + '-13-activity.png' });
  await page.locator('.popover .btn:has-text("Add")').last().click(); await page.waitForTimeout(300);
  await tap('.ij-tl .ij-head [aria-label="Back"]');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  if (await page.locator('.ij').count()) await page.locator('.ij [aria-label="Close"]').first().click().catch(() => {});
  await page.waitForTimeout(300);
  await page.goto('http://localhost:4173/journal?view=list'); await page.waitForTimeout(500);
  expect(await page.locator('text=Dal, rice and curd').count() > 0, k + ': activity note is in the journal');

  // ---- crimson ----
  await page.goto('http://localhost:4173/settings/appearance'); await page.waitForTimeout(400);
  expect(await page.locator('text=Amber').count() === 0, k + ': Amber is gone');
  await page.locator('[aria-label*="Crimson"], button:has-text("Crimson")').first().click().catch(() => problems.push(k + ': no Crimson swatch'));
  await page.waitForTimeout(400);
  await page.goto('http://localhost:4173/my-day'); await page.waitForTimeout(500);
  await page.screenshot({ path: out + k + '-14-crimson-light.png' });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await page.waitForTimeout(200);
  await page.screenshot({ path: out + k + '-15-crimson-dark.png' });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

  // ---- multi-select (computer) ----
  if (!phone) {
    await page.locator('.seg button[aria-label="List"]').first().click().catch(() => {}); await page.waitForTimeout(300);
    const rows = page.locator('.task-row:not(.phone)');
    await rows.nth(0).click({ modifiers: ['Control'] });
    await rows.nth(2).click({ modifiers: ['Shift'] });
    await page.waitForTimeout(200);
    const picked = await page.locator('.sel-multi').count();
    expect(picked === 3, 'ctrl then shift picks three: ' + picked);
    expect(await page.locator('.sel-bar').count() === 1, 'selection bar shows');
    expect(await page.locator('.sheet').count() === 0, 'picking doesn’t open a task');
    await page.screenshot({ path: out + k + '-16-multi.png' });
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    expect(await page.locator('.sel-multi').count() === 0, 'Esc lets go');
  }
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL OK');
await browser.close();
