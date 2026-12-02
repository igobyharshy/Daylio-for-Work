// Every place in the app, in one list for the sidebar (PC) and the bottom bar (phone).
// Experimental places appear only when switched on in Settings → Experimental.
import { useStore } from '../lib/store';
import { myDayTasks, needsReflection } from '../lib/select';
import { isDone } from '../lib/time';
import type { IconName } from '../ui/Icon';
import { todayISO } from '../lib/time';
import { isFor } from '../lib/habits';
import { ijConfig } from '../lib/types';

export interface NavItem { to: string; label: string; icon: IconName; on: IconName; badge: number; badgeTip?: string; experimental?: boolean }

/** the bar keeps these four when there are more than five places (the rest are under More) */
export const DEFAULT_PINS = ['/my-day', '/planner', '/projects', '/journal'];

export function useNavItems(): NavItem[] {
  const st = useStore();
  const left = myDayTasks(st.tasks, st.projects).filter(t => !isDone(t)).length;
  const reflect = needsReflection(st.settings.reflections === false ? [] : st.tasks).length;
  const items: NavItem[] = [
    { to: '/my-day', label: 'My Day', icon: 'sun', on: 'sunFill', badge: left },
    { to: '/planner', label: 'Planner', icon: 'planner', on: 'plannerFill', badge: 0 },
    { to: '/projects', label: 'Projects', icon: 'folder', on: 'folderFill', badge: 0 },
    { to: '/journal', label: 'Journal', icon: 'book', on: 'bookFill', badge: reflect, badgeTip: `${reflect} ${reflect === 1 ? 'task' : 'tasks'} to reflect on` },
    { to: '/insights', label: 'Insights', icon: 'insights', on: 'insights', badge: 0 },
  ];
  if (st.settings.experimental?.ladders) {
    const today = todayISO();
    const open = st.habits.filter(h => !h.archived && isFor(h, today) && !st.habitLogs.some(l => l.habitId === h.id && l.day === today)).length;
    items.push({ to: '/ladders', label: 'Habit Ladders', icon: 'ladder', on: 'ladderFill', badge: open, badgeTip: `${open} ${open === 1 ? 'habit' : 'habits'} to log today`, experimental: true });
  }
  // the alarm clock method's settings live on their own page while it's on
  if (ijConfig(st.settings).on) items.push({ to: '/alarm-clock', label: 'Alarm Journaling', icon: 'alarmOn', on: 'alarmOn', badge: 0, experimental: true });
  return items;
}

/** phones: which items sit in the bar. Up to five: all of them. More: the pinned four + More. */
export function barItems(items: NavItem[], pins: string[] | undefined): { bar: NavItem[]; more: boolean } {
  if (items.length <= 5) return { bar: items, more: false };
  // the person's own pins, exactly (one to four); nothing valid pinned → the default four
  let want = (pins ?? []).filter(p => items.some(i => i.to === p)).slice(0, 4);
  if (!want.length) want = DEFAULT_PINS.filter(p => items.some(i => i.to === p));
  // keep the app's order so the bar never shuffles
  want = items.map(i => i.to).filter(t => want.includes(t));
  return { bar: want.map(p => items.find(i => i.to === p)!), more: true };
}
