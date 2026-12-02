// Ladders round 2: drag to sort, your own "missed" label, on/off habits, times-a-week, stay on the list after Create,
// the searchable icon picker, and the check-in / ladders screens inside the alarm clock method.
// usage: node tools/ui-test/ladders2.mjs
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/l2-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const mock = createMock();
await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
const page = await ctx.newPage(); page.on('pageerror', e => problems.push('page error: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|realtime|websocket/i.test(m.text())) problems.push('console: ' + m.text().slice(0, 160)); });
await page.goto('http://localhost:4173/');
await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(800);
await page.goto('http://localhost:4173/settings/experimental'); await page.waitForTimeout(400);
await page.locator('.ijs-hero [aria-label="Habit Ladders"]').click(); await page.waitForTimeout(200);
await page.goto('http://localhost:4173/ladders'); await page.waitForSelector('.lad-empty');

// 1. Workout template -> 5 times a week, custom missed label, stays on the list
await page.locator('.lad-empty .btn:has-text("New ladder")').click(); await page.waitForSelector('.lad-ed');
await page.locator('.lad-tpl:has-text("Workout")').click();
expect(await page.locator('.ijs-day.on').innerText().then(t => t.trim() === '5'), 'workout template: 5 times a week');
await page.locator('.lad-ed input[placeholder="Skipped"]').fill('Skipped workout');
await page.screenshot({ path: out + '1-editor.png' });
await page.locator('.lad-ed .btn:has-text("Create ladder")').click(); await page.waitForTimeout(400);
expect(page.url().endsWith('/ladders'), 'stays on the ladders list after Create: ' + page.url());
expect(await page.locator('.lad-card').count() === 1, 'one card');
expect(await page.locator('.lad-skip').first().innerText().then(t => t.includes('Skipped workout')), 'card button uses the custom label');
expect(await page.locator('.lad-card-t').first().innerText().then(t => t.includes('0 of 5')), 'weekly progress 0 of 5');

// 2. simple habits
for (const [tpl] of [['Brush every night'], ['Hair care']]) {
  await page.locator('.page-head .btn:has-text("New ladder")').click(); await page.waitForSelector('.lad-ed');
  await page.locator(`.lad-tpl:has-text("${tpl}")`).click();
  expect(await page.locator('.lad-ed-level').count() === 0, tpl + ': no levels section');
  await page.locator('.lad-ed .btn:has-text("Create ladder")').click(); await page.waitForTimeout(300);
}
expect(await page.locator('.lad-card').count() === 3, 'three cards');
expect(await page.locator('.lad-on').count() === 2, 'two on/off buttons');
await page.locator('.lad-on').first().click(); await page.waitForTimeout(200);
expect(await page.locator('.lad-on.on').count() === 1, 'on/off logs');
await page.locator('.lad-on').nth(1).click(); await page.waitForTimeout(200);
await page.screenshot({ path: out + '2-list.png' });
const wkText = await page.locator('.lad-card:has-text("Hair care") .lad-card-t').innerText();
expect(wkText.includes('1 of 3'), 'hair care 1/3: ' + wkText);

// 3. drag the last card to the top
const names = async () => page.locator('.lad-card .lad-name').allInnerTexts();
const before = await names();
const last = page.locator('.lad-card').last().locator('.lad-card-head'); const first = page.locator('.lad-card').first();
const lb = await last.boundingBox(), fb = await first.boundingBox();
await page.mouse.move(lb.x + 100, lb.y + 20); await page.mouse.down(); await page.mouse.move(lb.x + 100, lb.y - 20, { steps: 4 });
await page.mouse.move(fb.x + 20, fb.y + 20, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(300);
const after = await names();
expect(after[0] === before[before.length - 1], 'drag reorders: ' + before.join(',') + ' -> ' + after.join(','));
expect(page.url().endsWith('/ladders'), 'drag does not open a card');

// 4. detail page of the weekly levels habit
await page.locator('.lad-card:has-text("Workout") .lad-card-head').click(); await page.waitForSelector('.lad-detail');
await page.locator('.lad-step:has-text("Level 2")').click(); await page.waitForTimeout(200);
expect(await page.locator('.lad-skip.wide').innerText().then(t => t.includes('Skipped workout')), 'detail uses custom label');
await page.screenshot({ path: out + '3-detail.png', fullPage: true });
await page.goBack(); await page.waitForSelector('.lad-grid');

// 5. icon picker
await page.locator('.page-head .btn:has-text("New ladder")').click(); await page.waitForSelector('.lad-ed');
await page.locator('.lad-ed-emoji').click(); await page.waitForSelector('.ipk');
await page.locator('.ipk-search input').fill('gym'); await page.waitForTimeout(300);
expect(await page.locator('.ipk-grid button').count() > 0, 'emoji search "gym" finds something');
await page.locator('.ipk [role=tab]:has-text("Icons")').click(); await page.waitForTimeout(800);
await page.locator('.ipk-search input').fill('fitness'); await page.waitForTimeout(300);
const nIcons = await page.locator('.ipk-md').count();
expect(nIcons > 0, 'icon search finds fitness icons: ' + nIcons);
await page.screenshot({ path: out + '4-picker.png' });
await page.locator('.ipk-md').first().click(); await page.waitForTimeout(300);
expect(await page.locator('.lad-ed-emoji svg.glyph-md').count() === 1, 'picked Material icon shows in the editor');
await page.locator('.lad-ed-title').fill('Gym icon test');
await page.locator('.lad-ed .btn:has-text("Create ladder")').click(); await page.waitForTimeout(500);
expect(await page.locator('.lad-card svg.glyph-md').count() === 1, 'Material icon shows on the card');

// 6. alarm clock method: renamed, headings, check-in + ladders screens
await page.goto('http://localhost:4173/settings/experimental'); await page.waitForTimeout(500);
expect(await page.locator('text=Alarm Journaling').count() > 0, 'renamed');
expect(await page.locator('text=Interval journal').count() === 0, 'no "Interval journal" left in settings');
await page.locator('.ijs-hero [aria-label="Alarm Journaling"]').click(); await page.waitForTimeout(300);
await page.goto('http://localhost:4173/alarm-clock'); await page.waitForTimeout(500);
await page.screenshot({ path: out + '5-settings.png', fullPage: true });
expect(await page.locator('.ijs-field:has-text("Ladders")').count() >= 1, 'Ladders row under Also ask');
await page.locator('.ijs-try .btn:has-text("Preview")').first().click(); await page.waitForSelector('.ij'); await page.waitForTimeout(300);
await page.screenshot({ path: out + '6-checkin.png' });
const doit = page.locator('#ij-checkin .btn:has-text("Do it")');
if (await doit.count()) {
  await doit.click(); await page.waitForTimeout(300);
  expect(await page.locator('.ij [aria-label="Back"]').count() === 1, 'check-in screen has a back button');
  await page.screenshot({ path: out + '7-checkin-screen.png' });
  await page.locator('.ij [aria-label="Back"]').click(); await page.waitForTimeout(200);
} else problems.push('no check-in row in the alarm flow (no daily trackers in the mock?)');
await page.locator('#ij-ladders .btn:has-text("Do it")').click(); await page.waitForTimeout(300);
await page.screenshot({ path: out + '8-ladders-screen.png' });
expect(await page.locator('.ij .ij-step-card').count() >= 3, 'ladders screen lists habits');
await page.locator('.ij .ij-foot .ij-save').click(); await page.waitForTimeout(200);
expect(await page.locator('.ij-q').count() >= 1, 'back on the questions');

console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL OK');
await browser.close();
