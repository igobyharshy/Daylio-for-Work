// 5 Dec follow-up: drag to reorder areas and view tabs (no up/down arrows), pick projects for an area,
// a view whose areas are empty says so, and once filled its Plan line shows only that view's tasks.
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/d5b-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
for (const phone of [false, true]) {
  const k = phone ? 'p' : 'd';
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push(k + ' page error: ' + e.message));
  const tap = async (sel, t = 250) => { const l = page.locator(sel).first(); if (phone) await l.tap(); else await l.click(); await page.waitForTimeout(t); };
  const mdrag = async (from, to, dx = 0, dy = -8) => {
    const a = await page.locator(from).first().boundingBox(), b = await page.locator(to).first().boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 4, a.y + a.height / 2 + 4, { steps: 3 });
    await page.mouse.move(b.x + (dx ? dx : b.width / 2), b.y + (dy < 0 ? 4 : b.height / 2), { steps: 10 });
    await page.mouse.up(); await page.waitForTimeout(300);
  };
  await page.goto('http://localhost:4173/');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(700);

  await page.goto('http://localhost:4173/projects'); await page.waitForTimeout(400);
  await tap('.chip:has-text("Areas")');
  for (const name of ['Work Life', 'Career Building']) {
    await tap('.dialog .btn:has-text("New area")');
    await page.locator('.dialog input').last().fill(name);
    await tap('.dialog .btn:has-text("Create area")');
    expect(await page.locator('.dialog .t-hs:has-text("Projects in ' + name + '")').count() === 1, k + ': making an area asks for its projects');
    await tap('.dialog .btn:has-text("Cancel")');
  }
  expect(await page.locator('.area-row [aria-label="Move up"]').count() === 0, k + ': no up/down arrows');
  expect(await page.locator('.area-count:has-text("No projects yet")').count() === 2, k + ': empty areas say so');
  if (!phone) {
    await mdrag('.area-row:has-text("Career Building") .area-handle', '.area-row:has-text("Work Life")');
    const names = await page.locator('.area-row .t-bl').allInnerTexts();
    expect(names[0].includes('Career'), k + ': dragged Career Building to the top: ' + names.join(' | '));
  }
  await page.screenshot({ path: out + k + '-1-areas.png' });
  await tap('.dialog .btn:has-text("Done")');

  // a view made from an empty area
  await page.goto('http://localhost:4173/my-day'); await page.waitForTimeout(500);
  await tap('.vtabs-empty .btn:has-text("Add a view")');
  await page.locator('.view-dialog input').first().fill('Work Life');
  await tap('.view-dialog .chip:has-text("Work Life")');
  expect(await page.locator('.view-dialog :text("No projects in this area yet")').count() === 1, k + ': view dialog flags the empty area');
  await page.screenshot({ path: out + k + '-2-dialog.png' });
  await tap('.view-dialog .btn:has-text("Add view")');
  expect(await page.locator('.view-note:has-text("no projects yet")').count() === 1, k + ': empty view explains itself');
  await page.screenshot({ path: out + k + '-3-empty-view.png' });
  await tap('.view-note .btn:has-text("Add projects")');
  await tap('.area-pick-row:has-text("Motion reel")');
  await tap('.dialog .btn:has-text("Save")', 400);
  expect(await page.locator('.view-note').count() === 0, k + ': note gone once the area has a project');
  const plan = await page.locator('.plan-line:has(.btn:text-is("Plan")) .t-bm').first().innerText().catch(() => '');
  expect(plan.includes('in Work Life'), k + ': Plan line in the view: ' + plan);
  await tap('.plan-line .btn:has-text("Plan")', 350);
  const offered = await page.locator('.popover .t-bl.ellipsis, .sheet .t-bl.ellipsis').allInnerTexts();
  expect(offered.length > 0 && offered.every(t => /Color grade|Export motion|motion/i.test(t)), k + ': Plan offers only view tasks: ' + offered.join(' | '));
  await page.screenshot({ path: out + k + '-4-view-plan.png' });
  await page.keyboard.press('Escape'); await page.waitForTimeout(250);

  // second view, then drag tabs
  if (!phone) {
    await tap('.vtabs [aria-label="Add a view"]');
    await page.locator('.view-dialog input').first().fill('Personal');
    await tap('.view-dialog .chip:has-text("Career Building")');
    await tap('.view-dialog .btn:has-text("Add view")');
    await mdrag('.vtab:has-text("Personal")', '.vtab:has-text("Work Life")', 6, 1);
    const tabs = await page.locator('.vtab').allInnerTexts();
    expect(tabs[1]?.includes('Personal'), k + ': dragged Personal before Work Life: ' + tabs.join(' | '));
    await page.screenshot({ path: out + k + '-5-tabs.png' });
    await tap('.vtab.on');
    expect(await page.locator('.menu-item:has-text("Move left")').count() === 0, k + ': no Move left/right in the tab menu');
    await page.keyboard.press('Escape');
  }

  // new project dialog has Area
  await page.goto('http://localhost:4173/projects'); await page.waitForTimeout(400);
  await tap('.btn:has-text("New project")');
  expect(await page.locator('.dialog .prop-row:has-text("Area")').count() === 1, k + ': new project has an Area row');
  await page.screenshot({ path: out + k + '-6-newproject.png' });
  await ctx.close();
}
await browser.close();
console.log(problems.length ? problems.join('\n') : 'ALL OK');
