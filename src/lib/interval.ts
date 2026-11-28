// Interval journal schedule: which minutes of the day it asks, and the next times.
import type { IntervalJournal } from './types';
import { weekdayOf, isoDate, todayISO } from './time';

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export const fromMin = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** minutes after midnight, sorted, unique */
export function ijSlots(c: Pick<IntervalJournal, 'every' | 'from' | 'to' | 'times'>): number[] {
  if (!c.every) return [...new Set(c.times.map(toMin))].sort((a, b) => a - b);
  const a = toMin(c.from), b = toMin(c.to);
  const out: number[] = [];
  for (let m = a; m <= (b >= a ? b : b + 1440); m += Math.max(15, c.every)) out.push(m % 1440);
  return [...new Set(out)].sort((x, y) => x - y);
}

const at = (day: Date, min: number) => { const d = new Date(day); d.setHours(Math.floor(min / 60), min % 60, 0, 0); return d; };

/** the next n check-in times after `from` */
export function ijNext(c: IntervalJournal, from = new Date(), n = 3): Date[] {
  const slots = ijSlots(c); const out: Date[] = [];
  if (!slots.length || !c.days.length) return out;
  for (let i = 0; i < 8 && out.length < n; i++) {
    const day = new Date(from); day.setDate(from.getDate() + i);
    if (!c.days.includes(weekdayOf(isoDate(day)))) continue;
    for (const m of slots) { const t = at(day, m); if (t > from) { out.push(t); if (out.length >= n) break; } }
  }
  return out;
}

/** the latest check-in time at or before `now` today (null if none yet / not a check-in day) */
export function ijLatest(c: IntervalJournal, now = new Date()): Date | null {
  if (!c.days.includes(weekdayOf(todayISO(now)))) return null;
  const past = ijSlots(c).map(m => at(now, m)).filter(t => t <= now);
  return past.length ? past[past.length - 1] : null;
}

export const wordCount = (s: string) => (s.trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
export const slotLabel = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: d.getMinutes() ? '2-digit' : undefined });
