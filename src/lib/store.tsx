import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { isMobileNow } from './native';
import { supabase } from './supabase';
import type { Entry, Notif, Project, Settings, Task, ID, TimeBlock, WorkSession, Habit, HabitLog } from './types';
import { DEFAULT_SETTINGS } from './types';
import { blockFromRow, blockToRow, checkinFromRow, checkinToRow, entryFromRow, entryToRow, habitFromRow, habitLogFromRow, habitLogToRow, habitToRow, notifFromRow, notifToRow, projectFromRow, projectToRow, taskFromRow, taskToRow, taskInsertRow } from './db';
import type { Checkin, TrackerValues } from './trackers';
import { buildSample } from './seed';
import { addDays, elapsed, isoDate, nextOccurrence, outcome, parseDate, pinRepeat, todayISO, uid, workSessions, type Outcome } from './time';
import { inMyDay, markTicked } from './select';
import { useToast } from '../ui/Toast';

export interface StoreState {
  loaded: boolean;
  projects: Project[];
  tasks: Task[];
  entries: Entry[];
  notifs: Notif[];
  checkins: Checkin[];
  blocks: TimeBlock[];
  habits: Habit[];
  habitLogs: HabitLog[];
  settings: Settings;
  displayName: string;
  email: string;
  userId: string;
}

export interface Store extends StoreState {
  inbox: Project | undefined;
  projectById: (id: ID | null | undefined) => Project | undefined;
  taskById: (id: ID | null | undefined) => Task | undefined;
  addTask: (t: Partial<Task>) => Task;
  updateTask: (id: ID, patch: Partial<Task>) => void;
  deleteTask: (id: ID) => void;
  startTask: (id: ID) => void;
  pauseTask: (id: ID) => void;
  finishTask: (id: ID, finishedAt?: Date) => Outcome | null;
  reopenTask: (id: ID) => void;
  skipOccurrence: (id: ID) => string | null;
  /** change the status label; leaving Done un-ticks a finished task. Never ticks. */
  setStatus: (id: ID, status: string) => void;
  /** remove locally now, delete on the server after the undo window; returns undo */
  removeTask: (id: ID) => () => void;
  removeEntry: (id: ID) => () => void;
  removeProject: (id: ID, mode: 'move' | 'delete') => () => void;
  reEstimate: (id: ID, addMin: number) => void;
  setFinishTime: (id: ID, at: Date) => void;
  /** move when the task was first started (accidental or late start) */
  setStartTime: (id: ID, at: Date) => void;
  /** change one work session (Timeline · Actual); keeps the recorded time in step */
  editSession: (id: ID, index: number, start: Date, end: Date | null) => void;
  /** replace the whole time log (drawer). The log becomes the recorded time. Returns undo. */
  saveLog: (id: ID, list: WorkSession[]) => () => void;
  /** wipe the timer (started by accident); returns undo */
  resetTimer: (id: ID) => () => void;
  /** plan when to work on a task (null clears it). Planning for today also puts it in My Day. */
  planTask: (id: ID, at: Date | null) => void;
  addBlock: (b: Partial<TimeBlock>) => TimeBlock;
  updateBlock: (id: ID, patch: Partial<TimeBlock>) => void;
  removeBlock: (id: ID) => () => void;
  addProject: (p: Partial<Project>) => Project;
  updateProject: (id: ID, patch: Partial<Project>) => void;
  deleteProject: (id: ID) => void;
  addEntry: (e: Partial<Entry>) => Entry;
  updateEntry: (id: ID, patch: Partial<Entry>) => void;
  deleteEntry: (id: ID) => void;
  addNotif: (n: Partial<Notif>) => void;
  markNotifsRead: (ids?: ID[]) => void;
  /** clear notifications (all, or these); returns undo. The rows go after the undo window. */
  clearNotifs: (ids?: ID[]) => () => void;
  updateSettings: (patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)) => void;
  setDisplayName: (name: string) => void;
  clearSample: () => Promise<void>;
  /** step back / forward through recent changes (Ctrl+Z / Ctrl+Shift+Z). Returns what was undone, or null */
  addHabit: (h: Partial<Habit>) => Habit;
  updateHabit: (id: ID, patch: Partial<Habit>) => void;
  deleteHabit: (id: ID) => void;
  logHabit: (habitId: ID, day: string, level: number | null, note?: string) => void;
  undo: () => string | null;
  redo: () => string | null;
  hasSample: boolean;
  checkinFor: (day: string) => Checkin | undefined;
  saveCheckin: (day: string, values: TrackerValues) => void;
  skipCheckin: (day: string, skipped?: boolean) => void;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider missing');
  return s;
};

type Table = 'projects' | 'tasks' | 'journal_entries' | 'notifications' | 'daily_checkins' | 'time_blocks' | 'habits' | 'habit_logs';

export function StoreProvider({ session, children }: { session: Session; children: ReactNode }) {
  const toast = useToast();
  const userId = session.user.id;
  const [state, setState] = useState<StoreState>({
    loaded: false, projects: [], tasks: [], entries: [], notifs: [], checkins: [], blocks: [], habits: [], habitLogs: [], settings: DEFAULT_SETTINGS,
    displayName: '', email: session.user.email ?? '', userId,
  });
  const stateRef = useRef(state);
  stateRef.current = state;

  const fail = useCallback((err: unknown) => {
    console.error(err);
    toast.show('Couldn’t save that change. Check your connection and try again.', { icon: 'warn' });
  }, [toast]);

  const write = useCallback(async (p: PromiseLike<{ error: any }>) => {
    try { const { error } = await p; if (error) fail(error); } catch (e) { fail(e); }
  }, [fail]);

  // ---------- load ----------
  const load = useCallback(async (initial: boolean) => {
    const [pr, tr, er, nr, sr, cr, br, hr, lr] = await Promise.all([
      supabase.from('projects').select('*').order('sort'),
      supabase.from('tasks').select('*').order('sort'),
      supabase.from('journal_entries').select('*').order('when_at', { ascending: false }),
      supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('user_settings').select('*').maybeSingle(),
      supabase.from('daily_checkins').select('*').order('day', { ascending: false }).limit(400),
      supabase.from('time_blocks').select('*').order('start_at'),
      supabase.from('habits').select('*').order('sort'),
      supabase.from('habit_logs').select('*').order('day', { ascending: false }).limit(5000),
    ]);
    // meetings & breaks are optional: if that table can't be read, the rest of the app still loads
    if (br.error) console.warn('time_blocks not available', br.error);
    const blocks = (br.data ?? []).map(blockFromRow);
    // Ladders are optional too
    if (hr.error || lr.error) console.warn('habits not available', hr.error ?? lr.error);
    const habits = (hr.data ?? []).map(habitFromRow);
    const habitLogs = (lr.data ?? []).map(habitLogFromRow);
    const err = pr.error || tr.error || er.error || nr.error || sr.error || cr.error;
    if (err) { fail(err); return; }
    let projects = (pr.data ?? []).map(projectFromRow);
    let tasks = (tr.data ?? []).map(taskFromRow);
    let entries = (er.data ?? []).map(entryFromRow);
    const notifs = (nr.data ?? []).map(notifFromRow);
    let checkins = (cr.data ?? []).map(checkinFromRow);
    let settingsRow = sr.data;

    // First run: settings row, Inbox, sample data
    if (initial && (!settingsRow || !settingsRow.seeded)) {
      let inbox = projects.find(p => p.isInbox);
      if (!inbox) {
        inbox = { id: uid(), name: 'Inbox', emoji: '📥', cover: 'grey', status: 'In progress', archived: false, startDate: null, dueDate: null, dueTime: null, tags: [], isInbox: true, sort: 0, isSample: false, createdAt: new Date().toISOString() };
        const { error } = await supabase.from('projects').insert({ ...projectToRow(inbox), user_id: userId });
        if (error) { fail(error); return; }
        projects = [inbox, ...projects];
      }
      if (!settingsRow) {
        const meta = (session.user.user_metadata?.name as string | undefined)?.trim();
        const name = meta || (session.user.email ?? '').split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        const { data, error } = await supabase.from('user_settings').insert({ user_id: userId, display_name: name, data: DEFAULT_SETTINGS, seeded: false }).select().single();
        if (error) { fail(error); return; }
        settingsRow = data;
      }
      const sample = buildSample(inbox.id);
      const r1 = await supabase.from('projects').insert(sample.projects.map(p => ({ ...projectToRow(p), user_id: userId })));
      const r2 = r1.error ? r1 : await supabase.from('tasks').insert(sample.tasks.map(t => ({ ...taskInsertRow(t), user_id: userId })));
      const r3 = r2.error ? r2 : await supabase.from('journal_entries').insert(sample.entries.map(e => ({ ...entryToRow(e), user_id: userId })));
      const r4 = r3.error ? r3 : await supabase.from('daily_checkins').upsert(sample.checkins.map(c => ({ ...checkinToRow(c), user_id: userId })), { onConflict: 'user_id,day', ignoreDuplicates: true });
      if (r4.error) { fail(r4.error); }
      else {
        projects = [...projects, ...sample.projects];
        tasks = [...tasks, ...sample.tasks];
        entries = [...sample.entries, ...entries];
        checkins = [...sample.checkins.filter(c => !checkins.some(x => x.day === c.day)), ...checkins];
        await supabase.from('user_settings').update({ seeded: true }).eq('user_id', userId);
      }
    }
    const sd = settingsRow?.data ?? {};
    const jd = { ...DEFAULT_SETTINGS.journalDefaults, ...(sd.journalDefaults ?? {}) };
    // old defaults that framed every entry as a mistake: no tag by default now
    if (jd.manual === 'Mistake') jd.manual = '';
    if (jd.fromTask === 'Task delay') jd.fromTask = '';
    setState(s => ({
      ...s, loaded: true, projects, tasks, entries, notifs, checkins, blocks, habits, habitLogs,
      settings: {
        ...DEFAULT_SETTINGS, ...sd, notif: { ...DEFAULT_SETTINGS.notif, ...(sd.notif ?? {}) }, journalDefaults: jd,
        // "Archived" is a flag for projects now, not a status
        projectStatuses: (sd.projectStatuses ?? DEFAULT_SETTINGS.projectStatuses).filter((x: { name: string }) => x.name !== 'Archived'),
        journalTags: sd.journalTags && !sd.journalTags.includes('Win') && sd.journalTags.join() === 'Task delay,Mistake,Lesson,Idea' ? [...sd.journalTags, 'Win'] : (sd.journalTags ?? DEFAULT_SETTINGS.journalTags),
      },
      displayName: settingsRow?.display_name ?? '',
    }));
  }, [fail, session.user.email, userId]);

  useEffect(() => { load(true); }, [load]);

  // refresh when returning to the app (other device may have changed data)
  useEffect(() => {
    let last = Date.now();
    const onVis = () => { if (document.visibilityState === 'visible' && Date.now() - last > (isMobileNow() ? 3000 : 30000)) { last = Date.now(); load(false); } };
    const onOnline = () => { last = Date.now(); load(false); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onOnline);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('online', onOnline); };
  }, [load]);

  // realtime: merge changes from other devices
  useEffect(() => {
    const map: Record<Table, [keyof StoreState, (r: any) => any]> = {
      projects: ['projects', projectFromRow], tasks: ['tasks', taskFromRow], journal_entries: ['entries', entryFromRow], notifications: ['notifs', notifFromRow], daily_checkins: ['checkins', checkinFromRow], time_blocks: ['blocks', blockFromRow], habits: ['habits', habitFromRow], habit_logs: ['habitLogs', habitLogFromRow],
    };
    const ch = supabase.channel('sync-' + userId);
    (Object.keys(map) as Table[]).forEach(table => {
      ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `user_id=eq.${userId}` }, (payload: any) => {
        const [key, from] = map[table];
        setState(s => {
          const list = s[key] as any[];
          if (payload.eventType === 'DELETE') return { ...s, [key]: list.filter(x => x.id !== payload.old.id) };
          const item = from(payload.new);
          const i = list.findIndex(x => x.id === item.id);
          if (i === -1) return { ...s, [key]: table === 'journal_entries' || table === 'notifications' ? [item, ...list] : [...list, item] };
          const next = list.slice(); next[i] = item; return { ...s, [key]: next };
        });
      });
    });
    ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'user_settings', filter: `user_id=eq.${userId}` }, (payload: any) => {
      setState(s => ({ ...s, settings: { ...s.settings, ...(payload.new.data ?? {}) }, displayName: payload.new.display_name }));
    });
    ch.subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [userId]);

  // ---------- local mutation helpers ----------
  const patchList = <K extends 'projects' | 'tasks' | 'entries' | 'notifs' | 'checkins' | 'blocks' | 'habits' | 'habitLogs'>(key: K, id: ID, patch: any) =>
    setState(s => ({ ...s, [key]: (s[key] as any[]).map(x => (x.id === id ? { ...x, ...patch } : x)) }));

  // ---------- tasks ----------
  const updateTask = useCallback((id: ID, patch: Partial<Task>) => {
    // a multi-day plan can't end before it starts: moving or clearing the first day trims the span
    if ('myDayDate' in patch && !('planEnd' in patch)) {
      const cur = stateRef.current.tasks.find(x => x.id === id);
      if (cur?.planEnd && (!patch.myDayDate || cur.planEnd <= patch.myDayDate)) patch = { ...patch, planEnd: null };
    }
    patchList('tasks', id, patch);
    write(supabase.from('tasks').update(taskToRow(patch)).eq('id', id));
  }, [write]);

  const addTask = useCallback((t: Partial<Task>): Task => {
    const s = stateRef.current;
    const maxSort = s.tasks.reduce((m, x) => Math.max(m, x.sort), 0);
    const inbox = s.projects.find(p => p.isInbox);
    const task: Task = {
      id: uid(), projectId: inbox?.id ?? null, title: '', status: s.settings.taskStatuses.find(x => x.note?.startsWith('Default'))?.name ?? 'Not started',
      dueDate: null, dueTime: null, estimateMin: null, reEstimates: [], myDayDate: null, remindAt: null, remindedAt: null,
      steps: [], note: '', elapsedMs: 0, runStartedAt: null, pausedAt: null, firstStartedAt: null, finishedAt: null, plannedStart: null, sessions: [], reflection: 'none',
      snoozeUntil: null, sort: maxSort + 1, isSample: false, createdAt: new Date().toISOString(), repeat: null, planEnd: null, ...t,
    };
    setState(st => ({ ...st, tasks: [...st.tasks, task] }));
    write(supabase.from('tasks').insert({ ...taskInsertRow(task), user_id: userId }));
    return task;
  }, [write, userId]);

  const deleteTask = useCallback((id: ID) => {
    setState(s => ({ ...s, tasks: s.tasks.filter(t => t.id !== id), entries: s.entries.map(e => e.taskIds.includes(id) ? { ...e, taskIds: e.taskIds.filter(x => x !== id) } : e) }));
    write(supabase.from('tasks').delete().eq('id', id));
    stateRef.current.entries.filter(e => e.taskIds.includes(id)).forEach(e =>
      write(supabase.from('journal_entries').update({ task_ids: e.taskIds.filter(x => x !== id) }).eq('id', e.id)));
  }, [write]);

  const pauseTask = useCallback((id: ID) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t || !t.runStartedAt) return;
    const now = new Date().toISOString();
    updateTask(id, { elapsedMs: elapsed(t), runStartedAt: null, pausedAt: now, sessions: closeOpen(workSessions(t), now) });
  }, [updateTask]);

  const startTask = useCallback((id: ID) => {
    const s = stateRef.current;
    s.tasks.filter(t => t.runStartedAt && t.id !== id).forEach(t => pauseTask(t.id));
    const t = s.tasks.find(x => x.id === id);
    if (!t) return;
    const now = new Date().toISOString();
    const today = todayISO();
    // log a new work session; a task timed before sessions existed keeps its old stretch first
    const prev = closeOpen(workSessions({ ...t, runStartedAt: null }), now);
    updateTask(id, {
      sessions: [...prev, { s: now, e: null }],
      runStartedAt: now, firstStartedAt: t.firstStartedAt ?? now, status: 'In progress', pausedAt: null,
      finishedAt: null, myDayDate: inMyDay(t, today) ? t.myDayDate : today, // working on it puts it in today's My Day
    });
    // starting work moves a not-started project to In progress
    const p = s.projects.find(x => x.id === t.projectId);
    if (p && !p.isInbox && ['Not started', 'Backlog'].includes(p.status)) updateProject(p.id, { status: 'In progress' });
  }, [pauseTask, updateTask]);

  const finishTask = useCallback((id: ID, at?: Date): Outcome | null => {
    const s = stateRef.current;
    const t = s.tasks.find(x => x.id === id);
    if (!t) return null;
    // finished = when the work stopped. A running timer stops now; otherwise the last stretch in the time log
    // ended it (worked 1–3 pm yesterday, ticked today → finished yesterday 3 pm). No log → now.
    const lastEnd = t.runStartedAt ? null : t.sessions.reduce<string | null>((m, x) => x.e && (!m || x.e > m) ? x.e : m, null);
    const finishedAt = at ?? (lastEnd ? new Date(lastEnd) : new Date());
    if (isoDate(finishedAt) !== todayISO()) markTicked(id);
    const ms = t.runStartedAt ? elapsed(t, finishedAt.getTime()) : t.elapsedMs;
    const done: Task = { ...t, elapsedMs: ms, runStartedAt: null, finishedAt: finishedAt.toISOString(), status: 'Done' };
    const o = outcome(done, s.settings);
    const needs = s.settings.reflections !== false && t.reflection === 'none' && ((o.diffMin ?? 0) > 0 || (o.lateMin ?? 0) > 0);
    // repeating task: the next one is created now (To Do style), so there's never a pile of missed copies
    let repeat = t.repeat;
    if (t.repeat && !t.isSample && !(t.repeat.nextId && s.tasks.some(x => x.id === t.repeat!.nextId))) {
      const next = spawnNext(t);
      repeat = { ...t.repeat, nextId: next.id };
      o.next = next.dueDate;
    }
    updateTask(id, { elapsedMs: ms, runStartedAt: null, pausedAt: null, finishedAt: done.finishedAt, status: 'Done', reflection: needs ? 'needed' : t.reflection,
      ...(t.sessions.length ? { sessions: closeOpen(t.sessions, done.finishedAt!) } : {}), ...(repeat !== t.repeat ? { repeat } : {}) });
    return o;
  }, [updateTask]); // eslint-disable-line react-hooks/exhaustive-deps

  /** the next copy of a repeating task: same title, project, estimate, steps (unticked), note and time of day */
  const spawnNext = (t: Task): Task => {
    const r = pinRepeat(t.repeat!, t.dueDate);
    const due = nextOccurrence(r, t.dueDate);
    const shift = (iso: string | null) => {
      if (!iso || !t.dueDate) return null;
      const days = Math.round((parseDate(due).getTime() - parseDate(t.dueDate).getTime()) / 864e5);
      return addDays(new Date(iso), days).toISOString();
    };
    return addTask({
      title: t.title, projectId: t.projectId, dueDate: due, dueTime: t.dueTime, estimateMin: t.estimateMin,
      steps: t.steps.map(x => ({ ...x, id: uid(), done: false })), note: t.note,
      remindAt: t.remindAt ? shift(t.remindAt) : null,
      // a repeating task that lived in My Day joins My Day again on its next day
      myDayDate: t.myDayDate ? due : null,
      repeat: { freq: r.freq, every: r.every, ...(r.days ? { days: r.days } : {}), ...(r.monthDay != null ? { monthDay: r.monthDay } : {}), nextId: null },
      sort: t.sort + 0.5,
    });
  };

  /** skip this one: move it to the next date the rule lands on */
  const skipOccurrence = useCallback((id: ID) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t || !t.repeat) return null;
    const due = nextOccurrence(t.repeat, t.dueDate);
    updateTask(id, { dueDate: due, myDayDate: t.myDayDate ? due : null, plannedStart: null });
    return due;
  }, [updateTask]);

  const reopenTask = useCallback((id: ID) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t) return;
    updateTask(id, { finishedAt: null, status: t.elapsedMs > 0 ? 'In progress' : 'Not started', reflection: t.reflection === 'needed' ? 'none' : t.reflection,
      ...(t.repeat?.nextId ? { repeat: { ...t.repeat, nextId: null } } : {}) });
    // un-finishing takes back the copy it created, if nothing has happened to it yet
    const n = t.repeat?.nextId ? stateRef.current.tasks.find(x => x.id === t.repeat!.nextId) : null;
    if (n && !n.firstStartedAt && !n.finishedAt) deleteTask(n.id);
  }, [updateTask, deleteTask]);

  const setStatus = useCallback((id: ID, status: string) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t || t.status === status) return;
    if (t.finishedAt && status !== 'Done') updateTask(id, { status, finishedAt: null, reflection: t.reflection === 'needed' ? 'none' : t.reflection });
    else updateTask(id, { status });
  }, [updateTask]);

  // ---------- deletes with an undo window ----------
  const pending = useRef(new Map<string, number>());
  const later = useCallback((key: string, run: () => void) => {
    const id = window.setTimeout(() => { pending.current.delete(key); run(); }, 6500);
    pending.current.set(key, id);
    return () => { window.clearTimeout(id); pending.current.delete(key); };
  }, []);
  const removeTask = useCallback((id: ID) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t) return () => {};
    setState(s => ({ ...s, tasks: s.tasks.filter(x => x.id !== id) }));
    const cancel = later('t' + id, () => deleteTask(id));
    return () => { cancel(); setState(s => ({ ...s, tasks: s.tasks.some(x => x.id === id) ? s.tasks : [...s.tasks, t] })); };
  }, [later]);
  const removeEntry = useCallback((id: ID) => {
    const e = stateRef.current.entries.find(x => x.id === id);
    if (!e) return () => {};
    setState(s => ({ ...s, entries: s.entries.filter(x => x.id !== id) }));
    const cancel = later('e' + id, () => write(supabase.from('journal_entries').delete().eq('id', id)));
    return () => { cancel(); setState(s => ({ ...s, entries: s.entries.some(x => x.id === id) ? s.entries : [e, ...s.entries] })); };
  }, [later, write]);
  const removeBlock = useCallback((id: ID) => {
    const b = stateRef.current.blocks.find(x => x.id === id);
    if (!b) return () => {};
    setState(s => ({ ...s, blocks: s.blocks.filter(x => x.id !== id) }));
    const cancel = later('b' + id, () => write(supabase.from('time_blocks').delete().eq('id', id)));
    return () => { cancel(); setState(s => ({ ...s, blocks: s.blocks.some(x => x.id === id) ? s.blocks : [...s.blocks, b] })); };
  }, [later, write]);
  // flush pending deletes if the tab closes during the undo window
  useEffect(() => {
    const flush = () => { pending.current.forEach(id => window.clearTimeout(id)); };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  const reEstimate = useCallback((id: ID, addMin: number) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t) return;
    updateTask(id, { reEstimates: [...t.reEstimates, { at: new Date().toISOString(), addMin }] });
  }, [updateTask]);

  /**
   * Edit one work session. The recorded time (elapsedMs) moves by the same amount, so a task that was
   * paused keeps its pauses. A running session can only move its start.
   */
  const editSession = useCallback((id: ID, index: number, start: Date, end: Date | null) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t) return;
    const list = workSessions(t).map(x => ({ ...x }));
    const old = list[index];
    if (!old) return;
    const s = start.toISOString();
    const patch: Partial<Task> = {};
    let ms = t.elapsedMs;
    let e: string | null = end ? end.toISOString() : null;
    if (old.e) {
      if (!e) e = old.e;
      ms += (new Date(e).getTime() - start.getTime()) - (new Date(old.e).getTime() - new Date(old.s).getTime());
    } else {
      e = null;
      if (t.runStartedAt && t.runStartedAt === old.s) patch.runStartedAt = s;
      else ms += new Date(old.s).getTime() - start.getTime();
    }
    list[index] = { s, e };
    list.sort((a, b) => a.s.localeCompare(b.s));
    patch.sessions = list;
    patch.elapsedMs = Math.max(0, ms);
    patch.firstStartedAt = list[0].s;
    if (t.finishedAt) { const last = list[list.length - 1]; if (last.e) patch.finishedAt = last.e; }
    updateTask(id, patch);
  }, [updateTask]);

  const setFinishTime = useCallback((id: ID, at: Date) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t || !t.finishedAt) return;
    const list = workSessions(t);
    const i = list.length - 1;
    if (i < 0) { updateTask(id, { finishedAt: at.toISOString() }); return; }
    editSession(id, i, new Date(list[i].s), at);
  }, [updateTask, editSession]);

  const setStartTime = useCallback((id: ID, at: Date) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t || !t.firstStartedAt) return;
    const list = workSessions(t);
    if (!list.length) { updateTask(id, { firstStartedAt: at.toISOString() }); return; }
    editSession(id, 0, at, list[0].e ? new Date(list[0].e) : null);
  }, [updateTask, editSession]);

  const saveLog = useCallback((id: ID, input: WorkSession[]) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t) return () => {};
    const keep: Partial<Task> = { sessions: t.sessions, elapsedMs: t.elapsedMs, firstStartedAt: t.firstStartedAt, finishedAt: t.finishedAt, runStartedAt: t.runStartedAt, pausedAt: t.pausedAt };
    const list = input.map(x => ({ s: x.s, e: x.e })).sort((a, b) => a.s.localeCompare(b.s));
    const open = list.find(x => !x.e);
    const closed = (l: WorkSession[]) => l.reduce((a, x) => a + (x.e ? Math.max(0, new Date(x.e).getTime() - new Date(x.s).getTime()) : 0), 0);
    // An old timer saved only first start → last stop, so its stretch includes breaks and the recorded time is
    // less than the stretch. Keep that difference while the old stretch is untouched; editing it drops it.
    const old = workSessions(t);
    const offset = t.elapsedMs - closed(old);
    const first = old[0];
    const keepsOld = !!first?.e && list.some(x => x.s === first.s && x.e === first.e);
    const patch: Partial<Task> = {
      sessions: list,
      elapsedMs: Math.max(0, closed(list) + (offset < -60000 && keepsOld ? offset : 0)),
      firstStartedAt: list[0]?.s ?? null,
    };
    if (t.runStartedAt) patch.runStartedAt = open ? open.s : t.runStartedAt;
    if (t.finishedAt) { const last = list[list.length - 1]; if (last?.e) patch.finishedAt = last.e; }
    updateTask(id, patch);
    return () => updateTask(id, keep);
  }, [updateTask]);

  const resetTimer = useCallback((id: ID) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t) return () => {};
    const keep: Partial<Task> = { firstStartedAt: t.firstStartedAt, runStartedAt: t.runStartedAt, pausedAt: t.pausedAt, finishedAt: t.finishedAt, elapsedMs: t.elapsedMs, sessions: t.sessions, reEstimates: t.reEstimates, status: t.status, reflection: t.reflection };
    const first = stateRef.current.settings.taskStatuses.find(x => x.note?.startsWith('Default'))?.name ?? 'Not started';
    updateTask(id, { firstStartedAt: null, runStartedAt: null, pausedAt: null, finishedAt: null, elapsedMs: 0, sessions: [], reEstimates: [], status: first, reflection: 'none' });
    return () => updateTask(id, keep);
  }, [updateTask]);

  const planTask = useCallback((id: ID, at: Date | null) => {
    const t = stateRef.current.tasks.find(x => x.id === id);
    if (!t) return;
    const patch: Partial<Task> = { plannedStart: at ? at.toISOString() : null };
    const today = todayISO();
    if (at && isoDate(at) === today && !inMyDay(t, today) && !t.finishedAt) patch.myDayDate = today;
    updateTask(id, patch);
  }, [updateTask]);

  // ---------- time blocks (meetings, lunch, breaks) ----------
  const addBlock = useCallback((b: Partial<TimeBlock>): TimeBlock => {
    const now = new Date();
    const block: TimeBlock = { id: uid(), title: '', kind: 'meeting', startAt: now.toISOString(), endAt: new Date(now.getTime() + 30 * 60000).toISOString(), note: '', createdAt: now.toISOString(), ...b };
    setState(st => ({ ...st, blocks: [...st.blocks, block] }));
    write(supabase.from('time_blocks').insert({ ...blockToRow(block), user_id: userId }));
    return block;
  }, [write, userId]);
  const updateBlock = useCallback((id: ID, patch: Partial<TimeBlock>) => {
    patchList('blocks', id, patch);
    write(supabase.from('time_blocks').update(blockToRow(patch)).eq('id', id));
  }, [write]);

  // ---------- Ladders (habits with levels) ----------
  const addHabit = useCallback((h: Partial<Habit>): Habit => {
    const s = stateRef.current;
    const habit: Habit = { id: uid(), name: '', emoji: '🪜', kind: 'build', levels: [], days: [0, 1, 2, 3, 4, 5, 6], archived: false, mode: 'levels', weeklyTarget: 0, skipLabel: '', sort: (s.habits.reduce((m, x) => Math.max(m, x.sort), 0) || 0) + 1, createdAt: new Date().toISOString(), ...h };
    setState(st => ({ ...st, habits: [...st.habits, habit] }));
    write(supabase.from('habits').insert({ ...habitToRow(habit), user_id: userId }));
    return habit;
  }, [write, userId]);
  const updateHabit = useCallback((id: ID, patch: Partial<Habit>) => {
    patchList('habits', id, patch);
    write(supabase.from('habits').update(habitToRow(patch)).eq('id', id));
  }, [write]);
  const deleteHabit = useCallback((id: ID) => {
    setState(st => ({ ...st, habits: st.habits.filter(x => x.id !== id), habitLogs: st.habitLogs.filter(l => l.habitId !== id) }));
    write(supabase.from('habits').delete().eq('id', id));
  }, [write]);
  /** set the level reached on a day (0 = didn't do it); null clears the day */
  const logHabit = useCallback((habitId: ID, day: string, level: number | null, note?: string) => {
    const cur = stateRef.current.habitLogs.find(l => l.habitId === habitId && l.day === day);
    if (level == null && note == null) {
      if (!cur) return;
      setState(st => ({ ...st, habitLogs: st.habitLogs.filter(l => l.id !== cur.id) }));
      write(supabase.from('habit_logs').delete().eq('id', cur.id));
      return;
    }
    if (cur) {
      const patch: Partial<HabitLog> = { ...(level != null ? { level } : {}), ...(note != null ? { note } : {}) };
      patchList('habitLogs', cur.id, patch);
      write(supabase.from('habit_logs').update(habitLogToRow(patch)).eq('id', cur.id));
    } else {
      const log: HabitLog = { id: uid(), habitId, day, level: level ?? 0, note: note ?? '', createdAt: new Date().toISOString() };
      setState(st => ({ ...st, habitLogs: [log, ...st.habitLogs] }));
      write(supabase.from('habit_logs').insert({ ...habitLogToRow(log), user_id: userId }));
    }
  }, [write, userId]);

  // ---------- projects ----------
  const addProject = useCallback((p: Partial<Project>): Project => {
    const s = stateRef.current;
    const proj: Project = {
      id: uid(), name: 'Untitled project', emoji: '📁', cover: 'purple', status: 'Not started', archived: false, startDate: null, dueDate: null, dueTime: null,
      tags: [...s.settings.projectDefaultTags], isInbox: false, sort: s.projects.reduce((m, x) => Math.max(m, x.sort), 0) + 1,
      isSample: false, createdAt: new Date().toISOString(), ...p,
    };
    setState(st => ({ ...st, projects: [...st.projects, proj] }));
    write(supabase.from('projects').insert({ ...projectToRow(proj), user_id: userId }));
    return proj;
  }, [write, userId]);

  const updateProject = useCallback((id: ID, patch: Partial<Project>) => {
    patchList('projects', id, patch);
    write(supabase.from('projects').update(projectToRow(patch)).eq('id', id));
  }, [write]);

  const removeProject = useCallback((id: ID, mode: 'move' | 'delete') => {
    const s = stateRef.current;
    const inbox = s.projects.find(p => p.isInbox);
    const p = s.projects.find(x => x.id === id);
    if (!inbox || !p || id === inbox.id) return () => {};
    const own = s.tasks.filter(t => t.projectId === id);
    setState(st => ({
      ...st, projects: st.projects.filter(x => x.id !== id),
      tasks: mode === 'delete' ? st.tasks.filter(t => t.projectId !== id) : st.tasks.map(t => (t.projectId === id ? { ...t, projectId: inbox.id } : t)),
    }));
    const cancel = later('p' + id, async () => {
      if (mode === 'delete') await write(supabase.from('tasks').delete().eq('project_id', id));
      else await write(supabase.from('tasks').update({ project_id: inbox.id }).eq('project_id', id));
      await write(supabase.from('projects').delete().eq('id', id));
    });
    return () => {
      cancel();
      setState(st => ({ ...st, projects: [...st.projects.filter(x => x.id !== id), p], tasks: [...st.tasks.filter(t => !own.some(o => o.id === t.id)), ...own] }));
    };
  }, [later, write]);

  const deleteProject = useCallback((id: ID) => {
    const s = stateRef.current;
    const inbox = s.projects.find(p => p.isInbox);
    if (!inbox || id === inbox.id) return;
    setState(st => ({ ...st, projects: st.projects.filter(p => p.id !== id), tasks: st.tasks.map(t => (t.projectId === id ? { ...t, projectId: inbox.id } : t)) }));
    (async () => {
      await write(supabase.from('tasks').update({ project_id: inbox.id }).eq('project_id', id));
      await write(supabase.from('projects').delete().eq('id', id));
    })();
  }, [write]);

  // ---------- journal ----------
  const addEntry = useCallback((e: Partial<Entry>): Entry => {
    const entry: Entry = { id: uid(), body: '', whenAt: new Date().toISOString(), tags: [], taskIds: [], habitIds: [], trackerValues: {}, isSample: false, createdAt: new Date().toISOString(), ...e };
    setState(st => ({ ...st, entries: [entry, ...st.entries] }));
    write(supabase.from('journal_entries').insert({ ...entryToRow(entry), user_id: userId }));
    return entry;
  }, [write, userId]);
  const updateEntry = useCallback((id: ID, patch: Partial<Entry>) => {
    patchList('entries', id, patch);
    write(supabase.from('journal_entries').update(entryToRow(patch)).eq('id', id));
  }, [write]);
  const deleteEntry = useCallback((id: ID) => {
    setState(st => ({ ...st, entries: st.entries.filter(e => e.id !== id) }));
    write(supabase.from('journal_entries').delete().eq('id', id));
  }, [write]);

  // ---------- notifications ----------
  const addNotif = useCallback((n: Partial<Notif>) => {
    const notif: Notif = { id: uid(), kind: 'info', title: '', body: '', taskId: null, readAt: null, createdAt: new Date().toISOString(), ...n };
    setState(st => ({ ...st, notifs: [notif, ...st.notifs] }));
    write(supabase.from('notifications').insert({ ...notifToRow(notif), user_id: userId }));
  }, [write, userId]);
  const markNotifsRead = useCallback((ids?: ID[]) => {
    const now = new Date().toISOString();
    const targets = stateRef.current.notifs.filter(n => !n.readAt && (!ids || ids.includes(n.id))).map(n => n.id);
    if (!targets.length) return;
    setState(st => ({ ...st, notifs: st.notifs.map(n => (targets.includes(n.id) ? { ...n, readAt: now } : n)) }));
    write(supabase.from('notifications').update({ read_at: now }).in('id', targets));
  }, [write]);

  const clearNotifs = useCallback((ids?: ID[]) => {
    const gone = stateRef.current.notifs.filter(n => !ids || ids.includes(n.id));
    if (!gone.length) return () => {};
    const set = new Set(gone.map(n => n.id));
    setState(st => ({ ...st, notifs: st.notifs.filter(n => !set.has(n.id)) }));
    const cancel = later('n' + gone.map(n => n.id).join(','), () => write(supabase.from('notifications').delete().in('id', [...set])));
    return () => { cancel(); setState(st => ({ ...st, notifs: [...gone.filter(n => !st.notifs.some(x => x.id === n.id)), ...st.notifs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) })); };
  }, [later, write]);

  // ---------- settings ----------
  const updateSettings = useCallback((patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)) => {
    // build on the newest settings, even when two changes land before the next render
    const cur = stateRef.current.settings;
    const next = { ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) };
    stateRef.current = { ...stateRef.current, settings: next };
    setState(st => ({ ...st, settings: next }));
    write(supabase.from('user_settings').update({ data: next }).eq('user_id', userId));
  }, [write, userId]);
  const setDisplayName = useCallback((name: string) => {
    setState(st => ({ ...st, displayName: name }));
    write(supabase.from('user_settings').update({ display_name: name }).eq('user_id', userId));
  }, [write, userId]);

  const clearSample = useCallback(async () => {
    const s = stateRef.current;
    const inbox = s.projects.find(p => p.isInbox);
    // keep the user's own tasks that live in sample projects: move them to Inbox
    const sampleProjectIds = s.projects.filter(p => p.isSample).map(p => p.id);
    setState(st => ({
      ...st,
      projects: st.projects.filter(p => !p.isSample),
      tasks: st.tasks.filter(t => !t.isSample).map(t => (t.projectId && sampleProjectIds.includes(t.projectId) ? { ...t, projectId: inbox?.id ?? null } : t)),
      entries: st.entries.filter(e => !e.isSample),
      checkins: st.checkins.filter(c => !c.isSample),
    }));
    if (inbox && sampleProjectIds.length) await write(supabase.from('tasks').update({ project_id: inbox.id }).eq('is_sample', false).in('project_id', sampleProjectIds));
    await write(supabase.from('journal_entries').delete().eq('is_sample', true));
    await write(supabase.from('daily_checkins').delete().eq('is_sample', true));
    await write(supabase.from('tasks').delete().eq('is_sample', true));
    await write(supabase.from('projects').delete().eq('is_sample', true));
  }, [write]);

  // ---------- daily check-in ----------
  const saveCheckin = useCallback((day: string, values: TrackerValues) => {
    const existing = stateRef.current.checkins.find(c => c.day === day);
    if (existing) {
      patchList('checkins', existing.id, { values, skipped: false, isSample: false });
      write(supabase.from('daily_checkins').update({ values, skipped: false, is_sample: false }).eq('id', existing.id));
    } else {
      const c: Checkin = { id: uid(), day, values, skipped: false, isSample: false };
      setState(st => ({ ...st, checkins: [c, ...st.checkins] }));
      write(supabase.from('daily_checkins').insert({ ...checkinToRow(c), user_id: userId }));
    }
  }, [write, userId]);
  const skipCheckin = useCallback((day: string, skipped = true) => {
    const existing = stateRef.current.checkins.find(c => c.day === day);
    if (existing) {
      patchList('checkins', existing.id, { skipped });
      write(supabase.from('daily_checkins').update({ skipped }).eq('id', existing.id));
    } else {
      const c: Checkin = { id: uid(), day, values: {}, skipped, isSample: false };
      setState(st => ({ ...st, checkins: [c, ...st.checkins] }));
      write(supabase.from('daily_checkins').insert({ ...checkinToRow(c), user_id: userId }));
    }
  }, [write, userId]);

  // ---------- undo history ----------
  // Every user action marks the store; the first mark snapshots the lists, and ~0.7s after the last mark the
  // snapshot is compared with the new state. The rows that changed become one undo step (a burst of edits,
  // a bulk paste or a project delete with its tasks is one step). Undo writes the old rows back (upsert, so
  // a row that was already deleted comes back too) and deletes rows the step added.
  const hist = useRef({ undo: [] as UndoStep[], redo: [] as UndoStep[], open: null as Snap | null, timer: 0, applying: false });
  const closeStep = useCallback(() => {
    const h = hist.current;
    window.clearTimeout(h.timer);
    if (!h.open) return;
    const changes = diffSnaps(h.open, snapOf(stateRef.current));
    h.open = null;
    if (!changes.length) return;
    h.undo.push({ changes, label: describe(changes) });
    if (h.undo.length > UNDO_LIMIT) h.undo.shift();
    h.redo = [];
  }, []);
  const mark = useCallback(() => {
    const h = hist.current;
    if (h.applying) return;
    if (!h.open) h.open = snapOf(stateRef.current);
    window.clearTimeout(h.timer);
    h.timer = window.setTimeout(closeStep, 700);
  }, [closeStep]);
  const applyRows = useCallback((changes: UndoChange[], useBefore: boolean) => {
    const rowOf = (c: UndoChange) => (useBefore ? c.before : c.after);
    setState(s => {
      const next: any = { ...s };
      for (const t of UNDO_TABLES) {
        let list = s[t] as any[];
        for (const c of changes) {
          if (c.table !== t) continue;
          const row = rowOf(c), id = (c.before ?? c.after).id;
          list = row ? (list.some(x => x.id === id) ? list.map(x => (x.id === id ? row : x)) : [...list, row]) : list.filter(x => x.id !== id);
        }
        next[t] = list;
      }
      return next;
    });
    // a row coming back must not be deleted by a delete that is still waiting out its undo window
    for (const c of changes) {
      const row = rowOf(c);
      if (!row) continue;
      const key = ({ tasks: 't', entries: 'e', blocks: 'b', projects: 'p', habits: 'h', habitLogs: 'l' } as const)[c.table] + row.id;
      const tid = pending.current.get(key);
      if (tid != null) { window.clearTimeout(tid); pending.current.delete(key); }
    }
    (async () => {
      for (const t of UNDO_TABLES) for (const c of changes) {
        const row = rowOf(c);
        if (c.table === t && row) await write(supabase.from(DB_TABLE[t]).upsert({ ...TO_ROW[t](row), user_id: userId }));
      }
      for (const t of [...UNDO_TABLES].reverse()) for (const c of changes) {
        if (c.table === t && !rowOf(c)) await write(supabase.from(DB_TABLE[t]).delete().eq('id', (c.before ?? c.after).id));
      }
    })();
  }, [write, userId]);
  const undo = useCallback(() => {
    closeStep();
    const h = hist.current, step = h.undo.pop();
    if (!step) return null;
    h.applying = true; applyRows(step.changes, true); h.applying = false;
    h.redo.push(step);
    return step.label;
  }, [closeStep, applyRows]);
  const redo = useCallback(() => {
    closeStep();
    const h = hist.current, step = h.redo.pop();
    if (!step) return null;
    h.applying = true; applyRows(step.changes, false); h.applying = false;
    h.undo.push(step);
    return step.label;
  }, [closeStep, applyRows]);

  const store = useMemo<Store>(() => {
    const pMap = new Map(state.projects.map(p => [p.id, p]));
    const tMap = new Map(state.tasks.map(t => [t.id, t]));
    return {
      ...state,
      inbox: state.projects.find(p => p.isInbox),
      projectById: id => (id ? pMap.get(id) : undefined),
      taskById: id => (id ? tMap.get(id) : undefined),
      // user actions are recorded for undo
      ...recorded(mark, {
        addTask, updateTask, deleteTask, startTask, pauseTask, finishTask, reopenTask, skipOccurrence, reEstimate, setFinishTime, setStatus, removeTask, removeEntry, removeProject,
        setStartTime, editSession, saveLog, resetTimer, planTask, addBlock, updateBlock, removeBlock,
        addProject, updateProject, deleteProject, addEntry, updateEntry, deleteEntry,
        addHabit, updateHabit, deleteHabit, logHabit,
      }),
      addNotif, markNotifsRead, clearNotifs, updateSettings, setDisplayName, clearSample, saveCheckin, skipCheckin, undo, redo,
      checkinFor: (day: string) => state.checkins.find(c => c.day === day),
      hasSample: state.projects.some(p => p.isSample) || state.tasks.some(t => t.isSample) || state.entries.some(e => e.isSample) || state.checkins.some(c => c.isSample),
    };
  }, [state, mark, undo, redo, setStartTime, editSession, saveLog, resetTimer, planTask, addBlock, updateBlock, removeBlock, setStatus, removeTask, removeEntry, removeProject, saveCheckin, skipCheckin, addTask, updateTask, deleteTask, startTask, pauseTask, finishTask, reopenTask, skipOccurrence, reEstimate, setFinishTime, addProject, updateProject, deleteProject, addEntry, updateEntry, deleteEntry, addHabit, updateHabit, deleteHabit, logHabit, addNotif, markNotifsRead, clearNotifs, updateSettings, setDisplayName, clearSample]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

/** close the running session (if any) at `at` */
function closeOpen(list: WorkSession[], at: string): WorkSession[] {
  return list.map(x => (x.e ? x : { s: x.s, e: at < x.s ? x.s : at }));
}

/** re-render every `ms` (for live timers) */
export function useNow(ms = 1000, active = true) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, active]);
  return now;
}

// ---------- undo helpers ----------
const UNDO_LIMIT = 50;
const UNDO_TABLES = ['projects', 'tasks', 'entries', 'blocks', 'habits', 'habitLogs'] as const;
type UndoTable = typeof UNDO_TABLES[number];
type Snap = Pick<StoreState, UndoTable>;
interface UndoChange { table: UndoTable; before: any | null; after: any | null }
interface UndoStep { changes: UndoChange[]; label: string }
const DB_TABLE: Record<UndoTable, string> = { projects: 'projects', tasks: 'tasks', entries: 'journal_entries', blocks: 'time_blocks', habits: 'habits', habitLogs: 'habit_logs' };
const TO_ROW: Record<UndoTable, (x: any) => any> = { projects: projectToRow, tasks: taskToRow, entries: entryToRow, blocks: blockToRow, habits: habitToRow, habitLogs: habitLogToRow };
const snapOf = (s: StoreState): Snap => ({ projects: s.projects, tasks: s.tasks, entries: s.entries, blocks: s.blocks, habits: s.habits, habitLogs: s.habitLogs });
function diffSnaps(a: Snap, b: Snap): UndoChange[] {
  const out: UndoChange[] = [];
  for (const t of UNDO_TABLES) {
    if (a[t] === b[t]) continue;
    const am = new Map((a[t] as any[]).map(x => [x.id, x])), bm = new Map((b[t] as any[]).map(x => [x.id, x]));
    for (const id of new Set([...am.keys(), ...bm.keys()])) {
      const x = am.get(id) ?? null, y = bm.get(id) ?? null;
      if (x === y) continue;
      if (x && y && JSON.stringify(x) === JSON.stringify(y)) continue;
      out.push({ table: t, before: x, after: y });
    }
  }
  return out;
}
function describe(changes: UndoChange[]): string {
  const main = changes.find(c => c.table === 'projects' && (!c.before || !c.after)) ?? changes.find(c => c.table === 'tasks') ?? changes[0];
  const row = main.after ?? main.before;
  const raw = row.title ?? row.name ?? (row.body ? String(row.body).split('\n')[0] : '') ?? '';
  const name = raw ? `“${raw.length > 32 ? raw.slice(0, 31) + '…' : raw}”` : ({ tasks: 'a task', projects: 'a project', entries: 'a journal entry', blocks: 'a time block', habits: 'a ladder', habitLogs: 'a ladder level' } as const)[main.table];
  const verb = !main.before ? 'adding' : !main.after ? 'deleting' : 'changes to';
  const same = changes.filter(c => c.table === main.table && !c.before === !main.before && !c.after === !main.after).length;
  if (same > 1 && !main.before) return `adding ${same} ${main.table === 'tasks' ? 'tasks' : 'items'}`;
  return `${verb} ${name}`;
}
/** wrap each action so calling it marks an undo step */
function recorded<T extends Record<string, (...a: any[]) => any>>(mark: () => void, fns: T): T {
  const out: any = {};
  for (const k in fns) out[k] = (...a: any[]) => { mark(); return fns[k](...a); };
  return out;
}
