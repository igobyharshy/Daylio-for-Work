// Experimental · Ladders (habits with levels) + the navigation (sidebar section on PC, More on phones).
// usage: node tools/ui-test/ladders.mjs
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/lad-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
const dark = process.argv.includes('--dark');
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd';
  const ctx = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }), colorScheme: dark ? 'dark' : 'light' });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  if (dark) await ctx.addInitScript(() => { setInterval(() => { if (document.documentElement.dataset.theme !== 'dark') document.documentElement.dataset.theme = 'dark'; }, 50); });
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' page error: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|realtime|websocket/i.test(m.text())) problems.push(k + ' console: ' + m.text().slice(0, 160)); });
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(800);
  if (dark) { await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark')); }

  // off: the page isn't reachable and nav has five places
  await page.goto('http://localhost:4173/ladders'); await page.waitForTimeout(500);
  expect(page.url().includes('/settings/experimental'), k + ': /ladders should redirect while off, got ' + page.url());
  if (phone) expect(await page.locator('.m-nav .m-nav-item').count() === 5, k + ': 5 tabs while off');
  // turn it on
  await page.locator('.ijs-hero [aria-label="Habit Ladders"]').click(); await page.waitForTimeout(300);
  await page.screenshot({ path: out + k + '-0-setting.png', fullPage: true });
  if (phone) {
    const tabs = await page.locator('.m-nav .m-nav-item').allInnerTexts();
    expect(tabs.length === 5 && tabs[4].includes('More'), k + ': expected 4 tabs + More: ' + tabs.join('|'));
    expect(!tabs.some(t => t.includes('Insights')), k + ': Insights should move to More');
  } else {
    expect(await page.locator('.nav .nav-section:has-text("Experimental")').count() === 1, k + ': sidebar Experimental label');
    expect(await page.locator('.nav a[href="/ladders"]').count() === 1, k + ': sidebar Ladders link');
  }
  await page.locator('.exp-open .btn:has-text("Open Ladders")').click(); await page.waitForSelector('.lad-empty');
  await page.screenshot({ path: out + k + '-1-empty.png' });

  // new ladder from a template
  await page.locator('.lad-empty .btn:has-text("New ladder")').click(); await page.waitForSelector('.lad-ed');
  await page.screenshot({ path: out + k + '-2-editor-new.png' });
  await page.locator('.lad-tpl:has-text("Workout")').click(); await page.waitForTimeout(150);
  expect(await page.locator('.lad-ed-level').count() === 5, k + ': template should give 5 levels');
  for (let i = 0; i < 5; i++) await page.locator(".lad-ed .ijs-addq").click();
  expect(await page.locator('.lad-ed-level').count() === 10, k + ': max 10 levels');
  expect(await page.locator('.lad-ed .ijs-addq').isDisabled(), k + ': add should be disabled at 10');
  for (let i = 0; i < 5; i++) await page.locator('.lad-ed-level').last().locator('[aria-label^="Remove level"]').click();
  expect(await page.locator('.lad-ed-level').count() === 5, k + ': back to 5');
  await page.locator('.lad-ed-lname').first().fill('Tiny');
  await page.screenshot({ path: out + k + '-3-editor-filled.png' });
  await page.locator('.lad-ed .dialog-actions .btn:has-text("Create ladder")').click();
  await page.waitForSelector('.lad-detail');
  expect(page.url().includes('/ladders/'), k + ': should open the new ladder');

  // log today at level 3
  await page.locator('.lad-step:has-text("Level 3")').click(); await page.waitForTimeout(200);
  expect(await page.locator('.lad-step.sel').innerText().then(t => t.includes('Level 3')), k + ': level 3 selected');
  expect(await page.locator('.lad-step.filled').count() === 3, k + ': rungs 1–3 filled');
  const streak1 = await page.locator('.lad-tile').first().innerText();
  expect(/^\s*1\b/m.test(streak1.replace(/\n/g, ' ').trim().split(' ')[0]) || streak1.includes('1'), k + ': streak 1: ' + streak1);
  // yesterday: didn't
  await page.locator('[aria-label="Day before"]').click(); await page.waitForTimeout(150);
  expect((await page.locator('.lad-daynav-t').innerText()).includes('Yesterday'), k + ': day nav to yesterday');
  await page.locator('.lad-skip.wide').click(); await page.waitForTimeout(200);
  expect(await page.locator('.lad-cell.miss').count() >= 1, k + ': missed day on heatmap');
  expect(await page.locator('.lad-miss').count() === 1, k + ': one missed chip');
  // two days ago: level 5 via the heatmap
  const cells = page.locator('.lad-cell:not(.future):not(.key)');
  const n = await cells.count();
  await cells.nth(n - 3).click(); await page.waitForTimeout(200);
  await page.locator('.lad-step:has-text("Full workout")').click(); await page.waitForTimeout(200);
  // a note
  await page.locator('[aria-label="Day after"]').click(); await page.locator('[aria-label="Day after"]').click(); await page.waitForTimeout(100);
  await page.locator('.lad-note-in').fill('Short on time, did half the gym.');
  await page.locator('.lad-note .btn:has-text("Save")').click(); await page.waitForTimeout(300);
  expect(await page.locator('.lad-entry').count() === 1, k + ': note listed');
  await page.screenshot({ path: out + k + '-4-detail.png', fullPage: true });

  // edit: remove level 1 → today's level 3 becomes level 2 (same rung)
  await page.locator('.lad-head .btn:has-text("Edit")').click(); await page.waitForSelector('.lad-ed');
  await page.locator('.lad-ed-level').first().locator('[aria-label^="Remove level"]').click();
  await page.locator('.lad-ed .dialog-actions .btn:has-text("Save")').click(); await page.waitForTimeout(300);
  const sel = await page.locator('.lad-step.sel').innerText().catch(() => '');
  expect(sel.includes('Level 2') && sel.includes('half'), k + ': remap kept the same rung: ' + sel.replace(/\n/g, ' '));

  // the list
  await page.goto('http://localhost:4173/ladders'); await page.waitForSelector('.lad-card');
  const st0 = await page.locator('.lad-status').first().innerText();
  expect(st0.includes('Level 2'), k + ': list status shows today: ' + st0);
  await page.locator('.lad-rung').nth(3).click(); await page.waitForTimeout(150);
  expect((await page.locator('.lad-status').first().innerText()).includes('Full workout'), k + ': rung tap logs');
  await page.locator('.lad-rung').nth(3).click(); await page.waitForTimeout(150);
  expect((await page.locator('.lad-status').first().innerText()).includes('Not logged'), k + ': tapping again clears');
  await page.locator('.lad-rung').nth(1).click(); await page.waitForTimeout(150);
  await page.screenshot({ path: out + k + '-5-list.png' });
  // second ladder (break) so the list has two
  await page.locator(phone ? '.fab:has-text("New ladder")' : '.page-head .btn:has-text("New ladder")').click(); await page.waitForSelector('.lad-ed');
  await page.locator('.lad-tpl:has-text("Less scrolling")').click();
  await page.locator('.lad-ed .dialog-actions .btn:has-text("Create ladder")').click(); await page.waitForSelector('.lad-detail');
  await page.goto('http://localhost:4173/ladders'); await page.waitForSelector('.lad-card');
  expect(await page.locator('.lad-card').count() === 2, k + ': two ladders');
  await page.screenshot({ path: out + k + '-6-list2.png', fullPage: true });

  // journal shows the link
  await page.goto('http://localhost:4173/journal'); await page.waitForTimeout(400);
  await page.locator('.seg button[data-tip="List"], .seg button[aria-label="List"]').first().click().catch(() => {});
  await page.waitForTimeout(300);
  expect(await page.locator('text=🏋️ Workout').count() >= 1, k + ': journal entry shows the ladder');

  if (phone) {
    // More sheet
    await page.locator('.m-nav [aria-label="More places"]').click(); await page.waitForSelector('.m-more'); await page.waitForTimeout(500);
    expect(await page.locator('.m-more-tile').count() === 6, k + ': 6 places in More');
    await page.screenshot({ path: out + k + '-7-more.png' });
    await page.locator('.m-more-pin[aria-label="Pin Ladders to the bar"]').click(); await page.waitForTimeout(200);
    expect(await page.locator('.snackbar:has-text("four")').count() === 1, k + ': 4-pin limit message');
    await page.locator('.m-more-pin[aria-label="Unpin Planner from the bar"]').click();
    await page.locator('.m-more-pin[aria-label="Pin Ladders to the bar"]').click(); await page.waitForTimeout(200);
    await page.locator('.m-more-tile:has-text("Insights") .m-more-go').click(); await page.waitForTimeout(400);
    expect(page.url().includes('/insights'), k + ': More navigates');
    const tabs = await page.locator('.m-nav .m-nav-item').allInnerTexts();
    expect(tabs.some(t => t.includes('Ladders')) && !tabs.some(t => t.includes('Planner')), k + ': pins changed the bar: ' + tabs.join('|'));
    expect(await page.locator('.m-nav [aria-label="More places"].on').count() === 1, k + ': More active on an unpinned page');
    await page.screenshot({ path: out + k + '-8-bar.png' });
    // swipe up on the bar opens More
    const box = await page.locator('.m-nav').boundingBox();
    await page.mouse.move(box.x + 100, box.y + 30); await page.mouse.down(); await page.mouse.move(box.x + 102, box.y - 40, { steps: 5 }); await page.mouse.up();
    await page.waitForTimeout(300);
    expect(await page.locator('.m-more').count() === 1, k + ': swipe up should open More');
  }
  // delete
  await page.goto('http://localhost:4173/ladders'); await page.waitForSelector('.lad-card');
  await page.locator('.lad-card-head').first().click(); await page.waitForSelector('.lad-detail');
  await page.locator('.lad-head [aria-label="More"]').click(); await page.locator('.menu-item:has-text("Delete")').click();
  await page.locator('.dialog .btn:has-text("Delete")').click(); await page.waitForTimeout(400);
  expect(page.url().endsWith('/ladders'), k + ': back to list after delete');
  expect(await page.locator('.lad-card').count() === 1, k + ': one left');
  await ctx.close();
}
await browser.close();
console.log(problems.length ? problems.join('\n') : 'no problems');
