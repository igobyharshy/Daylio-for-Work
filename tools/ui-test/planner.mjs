// Planner (week / month / quarter / year, tasks + projects) and the project Calendar view.
// usage: node tools/ui-test/planner.mjs
import { createRequire } from 'node:module';
import { createMock } from './mock.mjs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = 'tools/ui-test/shots/pl-';
const problems = []; const expect = (c, m) => { if (!c) problems.push(m); };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
async function open(opts) {
  const ctx = await browser.newContext(opts);
  const mock = createMock();
  await ctx.route(/supabase\.co\/(auth|rest)\//, r => mock.handle(r)); await ctx.route(/supabase\.co\/realtime/, r => r.abort());
  const page = await ctx.newPage(); page.on('pageerror', e => problems.push('page error: ' + e.message));
  await page.goto('http://localhost:4173');
  await page.fill('input[name=email]', 'a@b.c'); await page.fill('input[name=password]', 'test-password');
  await page.click('button[type=submit]'); await page.waitForSelector('.content'); await page.waitForTimeout(800);
  return { ctx, page, mock };
}
async function dragTo(page, from, to, touch) {
  await page.locator(to).first().scrollIntoViewIfNeeded().catch(() => {});
  const a = await page.locator(from).first().boundingBox(), b = await page.locator(to).first().boundingBox();
  if (!a || !b) { problems.push('drag: missing ' + (!a ? from : to)); return; }
  const gx = a.x + Math.min(110, a.width / 2);
  await page.mouse.move(gx, a.y + a.height / 2); await page.mouse.down();
  await page.mouse.move(gx + 10, a.y + a.height / 2 + 10, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + Math.min(b.height / 2, 30), { steps: 12 }); await page.waitForTimeout(100);
  await page.mouse.up(); await page.waitForTimeout(500);
}
const today = new Date(); const mon = new Date(today); mon.setDate(today.getDate() - ((today.getDay() + 6) % 7));
mon.setDate(mon.getDate() + 7); // next week
const wed = new Date(mon); wed.setDate(mon.getDate() + 2);

// desktop
{
  const { ctx, page, mock } = await open({ viewport: { width: 1440, height: 900 } });
  await page.locator('.nav a:has-text("Planner"), .nav button:has-text("Planner")').first().click(); await page.waitForSelector('.pl-week');
  await page.locator('.seg button:has-text("Week")').click(); await page.locator('.seg button:has-text("Tasks")').click(); await page.waitForTimeout(300);
  await page.screenshot({ path: out + 'd-1-week.png' });
  await page.locator('[aria-label="Next week"]').click(); await page.waitForTimeout(300);
  const trayN = await page.locator('.pl-tray .pl-item').count();
  expect(trayN > 0, 'tray empty');
  const first = (await page.locator('.pl-tray .pl-item .pl-title').first().innerText()).trim();
  await dragTo(page, '.pl-tray .pl-item', `[data-drop-group="d:${iso(wed)}"]`);
  const row = mock.db.tasks.find(r => r.title === first);
  expect(row?.my_day_date === iso(wed), `dragged "${first}" should be planned Wed ${iso(wed)}, got ${row?.my_day_date}`);
  expect(await page.locator(`[data-drop-group="d:${iso(wed)}"] .pl-title:text-is("${first}")`).count() === 1, 'card not shown on Wednesday');
  // spread over 2 days via the ⋮ menu
  await page.locator(`[data-drop-group="d:${iso(wed)}"] .pl-item:has-text("${first}")`).hover();
  await page.locator(`[data-drop-group="d:${iso(wed)}"] .pl-item:has-text("${first}") .row-more`).click();
  await page.locator('.menu-item:has-text("2 days")').click(); await page.waitForTimeout(400);
  const thu = new Date(wed); thu.setDate(wed.getDate() + 1);
  expect(mock.db.tasks.find(r => r.title === first)?.plan_end === iso(thu), 'spread 2 days did not set plan_end');
  expect(await page.locator(`[data-drop-group="d:${iso(thu)}"] .pl-title:text-is("${first}")`).count() === 1, 'two-day task not on Thursday');
  await page.screenshot({ path: out + 'd-2-week-planned.png' });
  // move it to Friday: keeps 2 days
  const fri = new Date(wed); fri.setDate(wed.getDate() + 2); const sat = new Date(wed); sat.setDate(wed.getDate() + 3);
  await dragTo(page, `[data-drop-group="d:${iso(wed)}"] .pl-item:has-text("${first}")`, `[data-drop-group="d:${iso(fri)}"]`);
  const r2 = mock.db.tasks.find(r => r.title === first);
  expect(r2?.my_day_date === iso(fri) && r2?.plan_end === iso(sat), `move kept span? ${r2?.my_day_date} ${r2?.plan_end}`);
  // drag back to the tray: unplanned
  await dragTo(page, `[data-drop-group="d:${iso(fri)}"] .pl-item:has-text("${first}")`, '.pl-tray-list');
  expect(mock.db.tasks.find(r => r.title === first)?.my_day_date == null, 'drag to tray did not unplan');
  // month, quarter, year
  for (const s of ['Month', 'Quarter', 'Year']) { await page.locator(`.seg button:has-text("${s}")`).click(); await page.waitForTimeout(400); await page.screenshot({ path: out + `d-3-${s.toLowerCase()}.png` }); }
  // year: drop a task on next month
  const nm = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  if (nm.getFullYear() === today.getFullYear()) {
    const t2 = (await page.locator('.pl-tray .pl-item .pl-title').first().innerText()).trim();
    await dragTo(page, '.pl-tray .pl-item', `[data-drop-group="m:${iso(nm)}"]`);
    expect(mock.db.tasks.find(r => r.title === t2)?.my_day_date === iso(nm), 'drop on a month did not plan the 1st');
  }
  // projects
  await page.locator('.seg button:has-text("Projects")').click(); await page.locator('.seg button:has-text("Month")').click(); await page.waitForTimeout(400);
  await page.screenshot({ path: out + 'd-4-projects-month.png' });
  const bar = page.locator('.gantt-bar').first();
  if (await bar.count()) {
    const id = await page.evaluate(() => document.querySelector('.gantt-bar').closest('.gantt-row').querySelector('.gantt-label .t-bm').textContent);
    const before = { ...mock.db.projects.find(p => p.name === id) };
    const b = await bar.boundingBox(); const dayW = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.gantt')).getPropertyValue('--day-w')));
    await page.mouse.move(b.x + b.width / 2, b.y + 14); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + dayW * 3 + 2, b.y + 14, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(400);
    const after = mock.db.projects.find(p => p.name === id);
    expect(before && after && after.start_date !== before.start_date, `moving a bar didn't change dates (${before?.start_date} → ${after?.start_date})`);
  } else problems.push('no project bars this month');
  for (const s of ['Week', 'Quarter', 'Year']) { await page.locator(`.seg button:has-text("${s}")`).click(); await page.waitForTimeout(300); await page.screenshot({ path: out + `d-5-projects-${s.toLowerCase()}.png` }); }
  // project calendar view
  await page.locator('.nav a:has-text("Projects")').first().click(); await page.waitForTimeout(400);
  await page.locator('text=Brand refresh').first().click(); await page.waitForTimeout(500);
  await page.locator('.seg button[aria-label="Calendar"], .seg button[data-tip="Calendar"]').first().click().catch(() => problems.push('no Calendar view button'));
  await page.waitForSelector('.pcal'); await page.waitForTimeout(300);
  await page.screenshot({ path: out + 'd-6-project-calendar.png', fullPage: true });
  await ctx.close();
}
// phone
{
  const { ctx, page, mock } = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.locator('.m-nav-item:has-text("Planner")').tap(); await page.waitForSelector('.planner');
  await page.locator('.seg button:has-text("W")').first().tap().catch(() => {}); await page.locator('.seg button[aria-label="Tasks"]').tap(); await page.waitForTimeout(300);
  await page.screenshot({ path: out + 'p-1-week.png' });
  await page.locator('.pl-tray-btn').tap(); await page.waitForSelector('.pl-sheet');
  await page.screenshot({ path: out + 'p-2-tray.png' });
  const name = (await page.locator('.pl-sheet .pl-item .title').first().innerText()).trim();
  await page.locator('.pl-sheet .pl-item [aria-label="Pick a day"]').first().tap(); await page.waitForSelector('.pl-pick');
  await page.screenshot({ path: out + 'p-3-pick.png' });
  await page.locator('.pl-pick button').nth(1).tap(); await page.waitForTimeout(400);
  expect(!!mock.db.tasks.find(r => r.title === name)?.my_day_date, 'phone pick-a-day did not plan');
  await page.locator('.pl-sheet [aria-label="Close"]').tap().catch(() => {}); await page.waitForTimeout(300);
  await page.locator('.seg button:has-text("M")').first().tap(); await page.waitForTimeout(400);
  await page.screenshot({ path: out + 'p-4-month.png', fullPage: true });
  await page.locator('.seg button[aria-label="Projects"]').tap(); await page.waitForTimeout(400);
  await page.screenshot({ path: out + 'p-5-projects.png' });
  await page.locator('.seg button:has-text("Y")').first().tap(); await page.waitForTimeout(300);
  await page.screenshot({ path: out + 'p-6-projects-year.png' });
  await ctx.close();
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'no problems');
await browser.close();
