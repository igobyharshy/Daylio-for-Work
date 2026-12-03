// 3 Dec batch: list mode (Shift+Enter, editable rows) for tasks and steps, filters that stay, Planner multi-project
// filter, journal calendar (no dots) + list rows + big entry box, ladders heatmap, theme on a cold start.
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/d3-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd';
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' page error: ' + e.message));
  const tap = async sel => { const l = page.locator(sel).first(); if (phone) await l.tap(); else await l.click(); await page.waitForTimeout(250); };
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(700);

  // ---- list mode for tasks ----
  await page.goto('http://localhost:4173/my-day'); await page.waitForTimeout(500);
  const before = await page.locator('.task-row').count();
  await tap('.add-bar');
  const input = page.locator('.add-panel input[aria-label="Task title"]');
  await input.fill('First of many');
  if (phone) await tap('.add-panel .chip:has-text("Several")'); else await input.press('Shift+Enter');
  await page.waitForTimeout(200);
  expect(await page.locator('.paste-in').count() === 2, k + ': list mode with the typed task + a new row: ' + await page.locator('.paste-in').count());
  await page.keyboard.type('Second one');
  const nl = phone ? 'Enter' : 'Shift+Enter'; // touch keyboards: Enter makes another row
  await page.keyboard.press(nl); await page.keyboard.type('Third one');
  await page.keyboard.press(nl); await page.keyboard.type('Drop me');
  await page.locator('.paste-in').nth(1).fill('Second one, edited');
  console.log(k, 'rows', await page.locator('.paste-in').count(), await page.locator('.paste-in').evaluateAll(n => n.map(x => x.value)));
  await page.screenshot({ path: out + k + '-0-list.png' });
  await page.locator('.paste-items li').nth(3).locator('[aria-label^="Leave out"]').click();
  await page.screenshot({ path: out + k + '-1-list.png' });
  if (phone) await tap('.paste-head .btn:has-text("Add")'); else await page.locator('.paste-in').nth(2).press('Enter');
  await page.waitForTimeout(600);
  const after = await page.locator('.task-row').count();
  expect(after - before === 3, `${k}: three tasks added (${before} → ${after})`);
  expect(await page.locator('.task-row:has-text("Second one, edited")').count() === 1, k + ': edited row kept its edit');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);

  // ---- list mode for steps ----
  await tap('.task-row:has-text("Third one")'); await page.waitForTimeout(400);
  const step = page.locator('input[aria-label="Add a step"]');
  await step.click(); await step.fill('Step A'); await step.press('Shift+Enter'); await page.keyboard.type('Step B');
  if (phone) await tap('.paste-head .btn:has-text("Add")'); else await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  expect(await page.locator('.step-row').count() === 2, k + ': two steps added from the list: ' + await page.locator('.step-row').count());
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  if (phone) { await page.goBack().catch(() => {}); await page.waitForTimeout(300); }

  // ---- My Day filter stays ----
  if (!phone) {
    await page.goto('http://localhost:4173/my-day'); await page.waitForTimeout(400);
    await tap('[aria-label="Filter tasks"]');
    await page.locator('.popover .chip').filter({ hasText: 'Client A' }).first().click(); await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.reload(); await page.waitForSelector('.content'); await page.waitForTimeout(800);
    expect(await page.locator('.chip.sel:has-text("Client A")').count() > 0, 'My Day filter survives a reload');
    await page.screenshot({ path: out + k + '-2-filter.png' });
    // planner: two projects
    await page.goto('http://localhost:4173/planner'); await page.waitForTimeout(500);
    await tap('[aria-label="Filter tasks"]');
    await page.locator('.popover .chip').filter({ hasText: 'Client A' }).first().click(); await page.waitForTimeout(150);
    await page.locator('.popover .chip').filter({ hasText: 'Motion' }).first().click(); await page.waitForTimeout(150);
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    expect(await page.locator('.chip.sel:has-text("Client A")').count() > 0 && await page.locator('.chip.sel:has-text("Motion")').count() > 0, 'Planner filters by two projects');
    await page.screenshot({ path: out + k + '-3-planner-filter.png' });
  }

  // ---- journal ----
  await page.goto('http://localhost:4173/journal'); await page.waitForTimeout(500);
  expect(await page.locator('.jcal-day .dot').count() === 0, k + ': no tag dots in the calendar');
  await page.screenshot({ path: out + k + '-4-calendar.png' });
  await page.locator('.page-head [aria-label="List"], .page-head .seg button:nth-child(2)').first().click().catch(() => {}); await page.waitForTimeout(400);
  if (await page.locator('.jl-row').count()) {
    const first = await page.locator('.jl-row .text > :first-child').first().getAttribute('class');
    expect(first.includes('tnum'), k + ': list row starts with the time');
  }
  await page.screenshot({ path: out + k + '-5-list.png' });
  await page.goto('http://localhost:4173/journal'); await page.waitForTimeout(400);
  await tap('.checkin-bar .btn');
  await tap('.sheet .btn:has-text("New entry")');
  const h = await page.locator('.entry-sheet textarea').first().evaluate(n => n.getBoundingClientRect().height);
  expect(h >= 200, k + ': entry box is big: ' + h);
  await page.screenshot({ path: out + k + '-6-entry.png' });
  await ctx.close();
}
// ---- cold start in dark: no light frame ----
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage();
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(500);
  await page.goto('http://localhost:4173/settings/appearance'); await page.waitForTimeout(400);
  await page.locator('button:has-text("Dark"), [role=radio]:has-text("Dark")').first().click(); await page.waitForTimeout(500);
  // reload and sample the theme on every frame until the app is up
  await page.addInitScript(() => { window.__themes = []; const tick = () => { window.__themes.push(document.documentElement.dataset.theme || 'none'); if (window.__themes.length < 400) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await page.reload(); await page.waitForSelector('.content'); await page.waitForTimeout(800);
  const seen = await page.evaluate(() => [...new Set(window.__themes)]);
  expect(!seen.includes('light'), 'dark cold start never shows light: ' + seen.join(','));
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL OK');
await browser.close();
