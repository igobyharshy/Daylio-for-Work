// Ladders: streaks and stats for habits with levels.
// Any level counts for the streak (that's the point: a 2-minute level 1 on a bad day keeps it alive).
// Days the habit isn't for (its weekdays) are skipped. Today only breaks a streak once it's over.
import type { Habit, HabitLog } from './types';
import { addDays, isoDate, parseDate, todayISO, weekdayOf } from './time';

export const plus = (day: string, n: number) => isoDate(addDays(parseDate(day), n));
/** "N times a week" habits can be done on any day; the others only on their weekdays */
export const weekly = (h: Habit) => (h.weeklyTarget ?? 0) > 0;
export const isSimple = (h: Habit) => h.mode === 'simple';
export const isFor = (h: Habit, day: string) => weekly(h) || h.days.includes(weekdayOf(day));
export const top = (h: Habit) => (isSimple(h) ? 1 : Math.max(1, h.levels.length));
/** the "missed it" button: your own words, or a default for building / breaking */
export const skipLabel = (h: Habit) => h.skipLabel?.trim() || (h.kind === 'break' ? 'Gave in' : 'Skipped');
export const weekStart = (day: string) => plus(day, -weekdayOf(day));
/** days in the week starting `ws` (a Monday) that reached `min` or higher */
export const weekCount = (m: Map<string, HabitLog>, ws: string, min = 1) => {
  let n = 0;
  for (let i = 0; i < 7; i++) if ((m.get(plus(ws, i))?.level ?? 0) >= min) n++;
  return n;
};

/** level per day for one habit (0 = logged as not done) */
export function logMap(logs: HabitLog[], habitId: string): Map<string, HabitLog> {
  const m = new Map<string, HabitLog>();
  for (const l of logs) if (l.habitId === habitId) m.set(l.day, l);
  return m;
}

const startOf = (h: Habit) => (h.createdAt ? isoDate(new Date(h.createdAt)) : todayISO());

/** current streak: scheduled days in a row with any level, counting back from today (today doesn't break it yet) */
export function streak(h: Habit, m: Map<string, HabitLog>, today = todayISO(), min = 1): number {
  if (weekly(h)) {
    // weeks in a row that reached the target; this week doesn't break it until it's over
    let w = 0;
    const cur = weekStart(today), first = weekStart(earliest(h, m));
    for (let ws = cur, i = 0; ws >= first && i < 600; ws = plus(ws, -7), i++) {
      if (weekCount(m, ws, min) >= h.weeklyTarget) w++;
      else if (ws !== cur) break;
    }
    return w;
  }
  let n = 0;
  const first = earliest(h, m);
  for (let d = today, i = 0; d >= first && i < 3700; d = plus(d, -1), i++) {
    if (!isFor(h, d)) continue;
    const lv = m.get(d)?.level ?? 0;
    if (lv >= min) n++;
    else if (d === today) continue;
    else break;
  }
  return n;
}

/** earliest day that matters: the first log or the day the habit was made */
function earliest(h: Habit, m: Map<string, HabitLog>) {
  let e = startOf(h);
  for (const d of m.keys()) if (d < e) e = d;
  return e;
}

/** longest run of scheduled days with at least `min` */
export function bestStreak(h: Habit, m: Map<string, HabitLog>, today = todayISO(), min = 1): number {
  let best = 0, run = 0;
  if (weekly(h)) {
    const cur = weekStart(today);
    for (let ws = weekStart(earliest(h, m)), i = 0; ws <= cur && i < 600; ws = plus(ws, 7), i++) {
      if (weekCount(m, ws, min) >= h.weeklyTarget) { run++; best = Math.max(best, run); }
      else if (ws !== cur) run = 0;
    }
    return best;
  }
  for (let d = earliest(h, m), i = 0; d <= today && i < 3700; d = plus(d, 1), i++) {
    if (!isFor(h, d)) continue;
    const lv = m.get(d)?.level ?? 0;
    if (lv >= min) { run++; best = Math.max(best, run); }
    else if (d !== today) run = 0;
  }
  return best;
}

export interface HabitStats {
  scheduled: number;   // days it was for (up to yesterday, plus today if logged). N-a-week habits: weeks
  done: number;        // any level. N-a-week habits: weeks that reached the target
  atTop: number;       // the top level
  missed: string[];    // scheduled days with nothing (or 0). N-a-week habits: the first day of each week that fell short
  counts: number[];    // counts[k] = days at level k (index 0 = not done)
  avg: number;         // average level on days it was done
  usual: number;       // most common level when done (0 if never)
}

/** stats over the last `days` days (including today if logged) */
export function stats(h: Habit, m: Map<string, HabitLog>, days = 30, today = todayISO()): HabitStats {
  const counts = new Array(top(h) + 1).fill(0);
  const missed: string[] = [];
  let scheduled = 0, done = 0, atTop = 0, sum = 0;
  const windowStart = plus(today, -(days - 1));
  const e = earliest(h, m);
  const first = e > windowStart ? e : windowStart;
  if (weekly(h)) {
    // levels: over the days you logged. Weeks: how many reached the target (the week in progress only counts once it has)
    for (let d = first; d <= today; d = plus(d, 1)) {
      const l = m.get(d); if (!l) continue;
      const lv = Math.min(top(h), l.level);
      counts[lv]++;
      if (lv > 0) { sum += lv; if (lv >= top(h)) atTop++; }
    }
    const cur = weekStart(today);
    for (let ws = weekStart(first); ws <= cur; ws = plus(ws, 7)) {
      const hit = weekCount(m, ws) >= h.weeklyTarget;
      if (ws === cur && !hit) continue;
      scheduled++;
      if (hit) done++; else missed.push(ws);
    }
    let usualW = 0;
    for (let k = 1; k < counts.length; k++) if (counts[k] > 0 && (!usualW || counts[k] >= counts[usualW])) usualW = k;
    return { scheduled, done, atTop, missed, counts, avg: counts.slice(1).reduce((a, c) => a + c, 0) ? sum / counts.slice(1).reduce((a, c) => a + c, 0) : 0, usual: usualW };
  }
  for (let d = first; d <= today; d = plus(d, 1)) {
    if (!isFor(h, d)) continue;
    const lv = Math.min(top(h), m.get(d)?.level ?? 0);
    if (d === today && !m.has(d)) continue; // today isn't over
    scheduled++;
    counts[lv]++;
    if (lv > 0) { done++; sum += lv; if (lv >= top(h)) atTop++; }
    else missed.push(d);
  }
  // the level you most often reach (ties go to the higher level)
  let usual = 0;
  for (let k = 1; k < counts.length; k++) if (counts[k] > 0 && (!usual || counts[k] >= counts[usual])) usual = k;
  return { scheduled, done, atTop, missed, counts, avg: done ? sum / done : 0, usual };
}

export const levelName = (h: Habit, k: number) => (k <= 0 ? skipLabel(h) : h.levels[k - 1]?.name?.trim() || `Level ${k}`);

/** starting points for a new ladder */
export const TEMPLATES: { name: string; emoji: string; kind: 'build' | 'break'; levels: [string, string][]; mode?: 'levels' | 'simple'; weekly?: number }[] = [
  { name: 'Workout', emoji: '🏋️', kind: 'build', weekly: 5, levels: [['Level 1', '500 rope skips · 5 min'], ['Level 2', '1,000 skips + crunches'], ['Level 3', 'Gym, half the workout'], ['Level 4', 'Gym, most of it'], ['Level 5', 'Full workout, clean sets']] },
  { name: 'Less scrolling', emoji: '📵', kind: 'break', levels: [['Level 1', 'Under 2 hours'], ['Level 2', 'Under 1 hour'], ['Level 3', 'Under 40 minutes'], ['Level 4', 'Under 30 minutes'], ['Level 5', 'Under 20 minutes']] },
  { name: 'Morning routine', emoji: '🌅', kind: 'build', levels: [['Level 1', 'Made the bed'], ['Level 2', '+ water and stretch'], ['Level 3', 'The whole routine']] },
  { name: 'Reading', emoji: '📖', kind: 'build', levels: [['Level 1', 'One page'], ['Level 2', '10 minutes'], ['Level 3', '30 minutes']] },
  { name: 'Brush every night', emoji: '🪥', kind: 'build', mode: 'simple', levels: [] },
  { name: 'Hair care', emoji: '💇', kind: 'build', mode: 'simple', weekly: 3, levels: [] },
];

/** a level in words: its name and what it means ("Level 2 · 1,000 rope skips") */
export function levelText(h: Habit, k: number) {
  const d = h.levels[k - 1]?.detail?.trim();
  return d && k > 0 ? `${levelName(h, k)} · ${d}` : levelName(h, k);
}
