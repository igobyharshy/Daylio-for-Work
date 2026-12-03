// Planner (28 Nov): plan tasks across a week, month, quarter or year, and see projects as spans of time.
// A task's planned day is its My Day date (myDayDate): plan Wednesday and it joins My Day on Wednesday.
// planEnd spreads a task over a few days. Projects use their start and due dates.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../lib/store';
import { useUI } from '../app/ui';
import type { Project, Task } from '../lib/types';
import { addDays, cap, fmtMin, isDone, isoDate, parseDate, todayISO, totalEstimateMin, weekdayOf } from '../lib/time';
import { archivedIds, coverColor, isLive, projectProgress } from '../lib/select';
import { Btn, Chip, IBtn, MenuList, Popover, Seg, cx, useAnchor } from '../ui/kit';
import { Glyph } from '../ui/Glyph';
import { Icon } from '../ui/Icon';
import { useIsMobile } from '../lib/native';
import { useDragSort } from './dnd';
import { FilterButton, FilterChips, applyTaskFilter, useSavedFilter, type TaskFilter } from './tasks';
import { noTextPick, pickClick, useSelection } from './selection';
import { useTaskActions } from './tasks';

export type Scale = 'week' | 'month' | 'quarter' | 'year';
type Mode = 'tasks' | 'projects';
const DAY = 864e5;

// ---------- dates ----------
const iso = (d: Date) => isoDate(d);
const plus = (day: string, n: number) => iso(addDays(parseDate(day), n));
const monday = (day: string) => plus(day, -weekdayOf(day));
const monthStart = (day: string) => day.slice(0, 8) + '01';
const addMonths = (day: string, n: number) => { const d = parseDate(monthStart(day)); d.setMonth(d.getMonth() + n); return iso(d); };
const quarterStart = (day: string) => { const d = parseDate(day); return iso(new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1)); };
const yearStart = (day: string) => day.slice(0, 4) + '-01-01';
const daysBetween = (a: string, b: string) => Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / DAY);
const fmt = (day: string, o: Intl.DateTimeFormatOptions) => parseDate(day).toLocaleDateString(undefined, o);

/** first and last day shown for a scale */
function rangeOf(scale: Scale, anchor: string): [string, string] {
  if (scale === 'week') { const s = monday(anchor); return [s, plus(s, 6)]; }
  if (scale === 'month') { const s = monthStart(anchor); return [s, plus(addMonths(s, 1), -1)]; }
  if (scale === 'quarter') { const s = quarterStart(anchor); return [s, plus(addMonths(s, 3), -1)]; }
  const s = yearStart(anchor); return [s, plus(addMonths(s, 12), -1)];
}
function step(scale: Scale, anchor: string, dir: number) {
  if (scale === 'week') return plus(anchor, 7 * dir);
  if (scale === 'month') return addMonths(anchor, dir);
  if (scale === 'quarter') return addMonths(anchor, 3 * dir);
  return addMonths(anchor, 12 * dir);
}
function rangeLabel(scale: Scale, [a, b]: [string, string]) {
  if (scale === 'week') return a.slice(0, 7) === b.slice(0, 7)
    ? `${fmt(a, { day: 'numeric' })} – ${fmt(b, { day: 'numeric', month: 'long', year: 'numeric' })}`
    : `${fmt(a, { day: 'numeric', month: 'short' })} – ${fmt(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  if (scale === 'month') return fmt(a, { month: 'long', year: 'numeric' });
  if (scale === 'quarter') return `Q${Math.floor(parseDate(a).getMonth() / 3) + 1} ${a.slice(0, 4)} · ${fmt(a, { month: 'short' })} – ${fmt(b, { month: 'short' })}`;
  return a.slice(0, 4);
}

// ---------- tasks on the plan ----------
export const planStart = (t: Task) => t.myDayDate;
export const planLast = (t: Task) => (t.myDayDate ? (t.planEnd && t.planEnd > t.myDayDate ? t.planEnd : t.myDayDate) : null);
const spanDays = (t: Task) => (t.myDayDate && t.planEnd && t.planEnd > t.myDayDate ? daysBetween(t.myDayDate, t.planEnd) + 1 : 1);
const onDay = (t: Task, day: string) => !!t.myDayDate && t.myDayDate <= day && planLast(t)! >= day;
const overlaps = (t: Task, a: string, b: string) => !!t.myDayDate && t.myDayDate <= b && planLast(t)! >= a;

/** what dropping on a planner zone means. d:<day> exact day · w:<monday> that week · m:<1st> that month · tray: unplan */
function useDropPlan() {
  const st = useStore();
  return (id: string, group: string) => {
    const t = st.tasks.find(x => x.id === id); if (!t) return;
    const today = todayISO();
    if (group === 'tray') { st.updateTask(id, { myDayDate: null, planEnd: null, plannedStart: null }); return; }
    const [kind, day] = [group.slice(0, 1), group.slice(2)];
    if (kind === 'd') {
      const len = spanDays(t) - 1;
      st.updateTask(id, { myDayDate: day, planEnd: len ? plus(day, len) : null, ...(t.plannedStart && isoDate(new Date(t.plannedStart)) !== day ? { plannedStart: null } : {}) });
      return;
    }
    // a week or month without a set day: its first day (or today, if that's already passed)
    const first = day;
    const start = first < today && (kind === 'w' ? plus(first, 6) : plus(addMonths(first, 1), -1)) >= today ? today : first;
    if (t.myDayDate && (kind === 'w' ? monday(t.myDayDate) === day : monthStart(t.myDayDate) === day)) return; // already in there
    st.updateTask(id, { myDayDate: start, planEnd: null, plannedStart: null });
  };
}

// ---------- page ----------
export function PlannerPage() {
  const phone = useIsMobile();
  const [mode, setModeS] = useState<Mode>(() => (localStorage.getItem('ot-planner-mode') as Mode) || 'tasks');
  const [scale, setScaleS] = useState<Scale>(() => (localStorage.getItem('ot-planner-scale') as Scale) || 'week');
  const [anchor, setAnchor] = useState(todayISO());
  // filter like My Day's (several projects, status, due), kept until you clear it
  const [filter, setFilter] = useSavedFilter('planner');
  const focus = filter.projects.length === 1 ? filter.projects[0] : null; // one project picked: new tasks go to it
  const setMode = (m: Mode) => { setModeS(m); try { localStorage.setItem('ot-planner-mode', m); } catch { /* ignore */ } };
  const setScale = (s: Scale) => { setScaleS(s); try { localStorage.setItem('ot-planner-scale', s); } catch { /* ignore */ } };
  const range = rangeOf(scale, anchor);
  const today = todayISO();
  const isNow = today >= range[0] && today <= range[1];
  const [trayOpen, setTrayOpen] = useState(false);
  // scale and moving through time: beside the mode on a computer, a row of its own on a phone
  const nav = (
    <div className="pl-nav">
      <Seg value={scale} onChange={setScale} items={[{ value: 'week', label: phone ? 'W' : 'Week', tip: 'Week' }, { value: 'month', label: phone ? 'M' : 'Month', tip: 'Month' }, { value: 'quarter', label: phone ? 'Q' : 'Quarter', tip: 'Quarter' }, { value: 'year', label: phone ? 'Y' : 'Year', tip: 'Year' }]} />
      <div className="row gap-2">
        <IBtn icon="chevLeft" label={`Previous ${scale}`} onClick={() => setAnchor(step(scale, anchor, -1))} />
        <Btn kind={isNow ? 'text' : 'tonal'} onClick={() => setAnchor(today)} disabled={isNow}>Today</Btn>
        <IBtn icon="chevRight" label={`Next ${scale}`} onClick={() => setAnchor(step(scale, anchor, 1))} />
      </div>
    </div>
  );

  return (
    <div className={cx('planner', phone && 'phone')}>
      <div className="page-head">
        <div className="title">
          <span className="t-hl">Planner</span>
          <span className="t-bm c-muted">{rangeLabel(scale, range)}</span>
        </div>
        <div className="actions">
          <Seg value={mode} onChange={setMode} items={phone
            ? [{ value: 'tasks', icon: 'checklist', tip: 'Tasks' }, { value: 'projects', icon: 'gantt', tip: 'Projects' }]
            : [{ value: 'tasks', label: 'Tasks', icon: 'checklist' }, { value: 'projects', label: 'Projects', icon: 'gantt' }]} />
          {mode === 'tasks' && <FilterButton value={filter} onChange={setFilter} showProjects />}
          {!phone && nav}
        </div>
      </div>
      {phone && nav}
      {mode === 'tasks' && <FilterChips value={filter} onChange={setFilter} />}

      {mode === 'tasks'
        ? <TaskPlanner scale={scale} range={range} focus={focus} filter={filter} trayOpen={trayOpen} setTrayOpen={setTrayOpen} onZoom={(s, d) => { setScale(s); setAnchor(d); }} />
        : <ProjectPlanner scale={scale} range={range} />}
    </div>
  );
}

// ---------- tasks ----------
function TaskPlanner({ scale, range, focus, filter, trayOpen, setTrayOpen, onZoom }: {
  scale: Scale; range: [string, string]; focus: string | null; filter: TaskFilter; trayOpen: boolean; setTrayOpen: (v: boolean) => void; onZoom: (s: Scale, day: string) => void;
}) {
  const st = useStore();
  const phone = useIsMobile();
  const arch = useMemo(() => archivedIds(st.projects), [st.projects]);
  const drop = useDropPlan();
  const drag = useDragSort((_id, group, _b, ids) => ids.forEach(x => drop(x, group)));
  const live = applyTaskFilter(st.tasks.filter(t => isLive(t, arch)), filter, st.settings);
  const planned = live.filter(t => overlaps(t, range[0], range[1]));
  const unplanned = live.filter(t => !isDone(t) && !t.myDayDate);
  const tray = <Tray tasks={unplanned} drag={drag} focus={focus} onClose={phone ? () => setTrayOpen(false) : undefined} />;
  return (
    <div className="pl-body">
      {!phone && tray}
      <div className="pl-main">
        {phone && (
          <button className="pl-tray-btn state" onClick={() => setTrayOpen(true)}>
            <Icon name="add" /><span className="t-lm grow">Plan tasks from your projects</span><span className="t-bs c-muted">{unplanned.length} not planned</span>
          </button>
        )}
        {scale === 'week' && <WeekTasks range={range} tasks={planned} drag={drag} focus={focus} />}
        {scale === 'month' && <MonthTasks range={range} tasks={planned} drag={drag} focus={focus} onZoom={onZoom} />}
        {scale === 'quarter' && <QuarterTasks range={range} tasks={planned} drag={drag} onZoom={onZoom} />}
        {scale === 'year' && <YearTasks range={range} tasks={planned} drag={drag} onZoom={onZoom} />}
      </div>
      {phone && trayOpen && <div className="pl-sheet-scrim" onClick={() => setTrayOpen(false)}><div className="pl-sheet" onClick={e => e.stopPropagation()}>{tray}</div></div>}
    </div>
  );
}

type Drag = ReturnType<typeof useDragSort>;

/** tasks not on the plan yet, by project: drag one onto a day (or tap ⊕ on a phone) */
function Tray({ tasks, drag, focus, onClose }: { tasks: Task[]; drag: Drag; focus: string | null; onClose?: () => void }) {
  const st = useStore();
  const [q, setQ] = useState('');
  const [mini, setMiniS] = useState(() => !onClose && localStorage.getItem('ot-planner-tray') === 'mini');
  const setMini = (v: boolean) => { setMiniS(v); try { localStorage.setItem('ot-planner-tray', v ? 'mini' : 'open'); } catch { /* ignore */ } };
  const shown = tasks.filter(t => !q || t.title.toLowerCase().includes(q.toLowerCase()));
  const groups = useMemo(() => {
    const m = new Map<string, Task[]>();
    shown.forEach(t => { const k = t.projectId ?? ''; m.set(k, [...(m.get(k) ?? []), t]); });
    return [...m.entries()].map(([pid, ts]) => ({ p: st.projectById(pid), ts: ts.sort((a, b) => (a.dueDate ?? '9') < (b.dueDate ?? '9') ? -1 : a.dueDate === b.dueDate ? a.sort - b.sort : 1) }))
      .sort((a, b) => (a.p?.isInbox ? 1 : 0) - (b.p?.isInbox ? 1 : 0) || (a.p?.sort ?? 0) - (b.p?.sort ?? 0));
  }, [shown, st]);
  if (mini) return (
    <aside className="pl-tray mini card" data-drop-group="tray">
      <IBtn icon="chevRight" label="Show tasks that aren't planned" onClick={() => setMini(false)} />
      <span className="pl-mini-label t-ls">Not planned · {tasks.length}</span>
    </aside>
  );
  return (
    <aside className="pl-tray card">
      <div className="row gap-8" style={{ padding: '12px 8px 4px 16px' }}>
        <span className="t-ts grow">Not planned <span className="c-muted t-bm">{tasks.length}</span></span>
        {onClose ? <IBtn icon="close" label="Close" onClick={onClose} /> : <IBtn icon="chevLeft" label="Hide this list" onClick={() => setMini(true)} />}
      </div>
      <span className="t-bs c-muted" style={{ padding: '0 16px 8px' }}>{onClose ? 'Tap the calendar button to pick a day, or hold and drag a task onto a day.' : 'Drag a task onto a day. Drag one back here to take it off the plan.'}</span>
      <div style={{ padding: '0 12px 8px' }}><input className="pl-search" placeholder="Search tasks" value={q} onChange={e => setQ(e.target.value)} aria-label="Search tasks" /></div>
      <div className="pl-tray-list" data-drop-group="tray">
        {groups.map(g => (
          <div key={g.p?.id ?? 'none'} className="pl-tray-group">
            {!focus && <div className="pl-tray-ph t-ls"><Glyph v={g.p?.emoji ?? '📥'} />{g.p?.name ?? 'Inbox'}<span className="c-muted"> · {g.ts.length}</span></div>}
            {g.ts.map(t => <TaskChip key={t.id} t={t} drag={drag} tray />)}
          </div>
        ))}
        {!tasks.length && <span className="t-bm c-muted" style={{ padding: 16 }}>Everything open is planned. Nice.</span>}
        {!!tasks.length && !shown.length && <span className="t-bm c-muted" style={{ padding: 16 }}>No tasks match.</span>}
      </div>
    </aside>
  );
}

/** a task on the planner: drag it to another day; tap to open; ⋮ for days, moving and unplanning */
function TaskChip({ t, drag, tray, compact, day }: { t: Task; drag: Drag; tray?: boolean; compact?: boolean; day?: string }) {
  const st = useStore();
  const ui = useUI();
  const act = useTaskActions();
  const ma = useAnchor();
  const pa = useAnchor();
  const p = st.projectById(t.projectId);
  const done = isDone(t);
  const n = spanDays(t);
  const late = !done && !!planLast(t) && planLast(t)! < todayISO();
  const cont = day && n > 1 ? (day === t.myDayDate ? 'first' : day === planLast(t) ? 'last' : 'mid') : null;
  const phone = useIsMobile();
  const menuBtn = tray
    ? <IBtn sm={!phone} icon="event" label="Pick a day" tip={false} className="no-drag" onClick={e => { e.stopPropagation(); pa.open(e as any); }} />
    : <IBtn sm={!phone} icon="moreV" label="More" tip={false} className={cx('no-drag', !phone && 'row-more')} onClick={e => { e.stopPropagation(); ma.open(e as any); }} />;
  const check = (sm: boolean) => (
    <button className={cx('check', sm && 'sm', done && 'on')} aria-label={done ? 'Mark not done' : 'Mark done'} onClick={e => { e.stopPropagation(); act.toggleDone(t); }}>
      <Icon name={done ? 'checkCircle' : 'circle'} size={sm ? 20 : undefined} />
    </button>
  );
  // the same pieces as a task anywhere else: project · estimate (· days · due · not done yet)
  const meta = <>
    {p && !p.isInbox ? <><Glyph v={p.emoji} /> {p.name}</> : 'Inbox'}
    {t.estimateMin ? ` · ${fmtMin(totalEstimateMin(t))}` : ''}
    {n > 1 ? ` · ${n} days` : ''}
    {tray && t.dueDate ? ` · due ${cap(fmt(t.dueDate, { day: 'numeric', month: 'short' }))}` : ''}
    {late && <span className="c-error"> · not done yet</span>}
  </>;
  const picked = useSelection().ids.includes(t.id);
  const common = {
    ...drag(t.id),
    'data-sel-id': t.id, 'data-sel-kind': 'task',
    onMouseDown: noTextPick,
    onClick: (e: React.MouseEvent) => { if (!pickClick(e, t.id, 'task')) ui.openTask(t.id); },
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); ma.open(e as any); },
  };
  return (
    <>
      {compact ? (
        <div className={cx('pl-chip compact state', done && 'done', late && 'late', cont && 'span-' + cont, picked && 'sel-multi')} {...common}>
          <span className={cx('ellipsis pl-title', done && 'c-muted')}>{t.title || 'Untitled task'}</span>
        </div>
      ) : phone ? (
        // phones: exactly a My Day row (check, title, one quiet line), with the planner's menu
        <div className={cx('task-row phone pl-item', done && 'done', cont && 'span-' + cont, picked && 'sel-multi')} {...common}>
          {check(false)}
          <div className="text">
            <span className="title clamp2">{t.title || 'Untitled task'}</span>
            <span className="line ellipsis">{meta}</span>
          </div>
          <div className="trail">{menuBtn}</div>
        </div>
      ) : (
        // computers: a board card, like My Day's board (the day columns are too narrow for a check)
        <div className={cx('kcard pl-item', done && 'done', cont && 'span-' + cont, picked && 'sel-multi')} {...common}>
          <div className="row gap-4" style={{ alignItems: 'flex-start' }}>
            {tray && check(true)}
            <span className={cx('t-bl grow pl-title clamp3', done && 'c-muted')} style={{ paddingTop: tray ? 4 : 0 }}>{t.title || 'Untitled task'}</span>
            {menuBtn}
          </div>
          <span className="t-bs c-muted pl-meta clamp2" style={tray ? { paddingLeft: 32 } : undefined}>{meta}</span>
        </div>
      )}
      {ma.isOpen && <ChipMenu t={t} anchor={ma.el} onClose={ma.close} />}
      {pa.isOpen && <PickDay t={t} anchor={pa.el} onClose={pa.close} />}
    </>
  );
}

function ChipMenu({ t, anchor, onClose }: { t: Task; anchor: HTMLElement | null; onClose: () => void }) {
  const st = useStore();
  const ui = useUI();
  const act = useTaskActions();
  const today = todayISO();
  const start = t.myDayDate ?? today;
  const n = spanDays(t);
  const spread = (k: number) => st.updateTask(t.id, { myDayDate: start, planEnd: k > 1 ? plus(start, k - 1) : null });
  return (
    <Popover anchor={anchor} onClose={onClose}>
      <MenuList width={240} onClose={onClose} items={[
        { t: 'Open', ic: 'chevRight', onClick: () => ui.openTask(t.id) },
        { t: isDone(t) ? 'Mark not done' : 'Mark done', ic: 'check', onClick: () => act.toggleDone(t) },
        { divider: true },
        { label: 'Spread over' },
        ...[1, 2, 3, 5].map(k => ({ t: k === 1 ? 'One day' : `${k} days`, ic: 'weekView' as const, sel: n === k, onClick: () => spread(k) })),
        { divider: true },
        { t: 'Today', ic: 'sun', onClick: () => st.updateTask(t.id, { myDayDate: today }) },
        { t: 'Tomorrow', ic: 'event', onClick: () => st.updateTask(t.id, { myDayDate: plus(today, 1) }) },
        { t: 'Next week', ic: 'event', onClick: () => st.updateTask(t.id, { myDayDate: plus(monday(today), 7) }) },
        { t: 'Take off the plan', ic: 'close', onClick: () => st.updateTask(t.id, { myDayDate: null, planEnd: null, plannedStart: null }) },
      ]} />
    </Popover>
  );
}

/** phones (and the tray's calendar button): pick a day this week or next */
function PickDay({ t, anchor, onClose }: { t: Task; anchor: HTMLElement | null; onClose: () => void }) {
  const st = useStore();
  const today = todayISO();
  const m = monday(today);
  const days = Array.from({ length: 14 }, (_, i) => plus(m, i)).filter(d => d >= today);
  return (
    <Popover anchor={anchor} onClose={onClose}>
      <div className="menu" style={{ width: 300, padding: 12 }}>
        <span className="t-ts">Plan “{t.title}”</span>
        <div className="pl-pick">
          {days.map(d => (
            <button key={d} className={cx('state', d === today && 'today')} onClick={() => { st.updateTask(t.id, { myDayDate: d, planEnd: null }); onClose(); }}>
              <span className="t-ls">{d === today ? 'Today' : fmt(d, { weekday: 'short' })}</span><span className="t-tl tnum">{parseDate(d).getDate()}</span>
            </button>
          ))}
        </div>
        <div className="row gap-8" style={{ marginTop: 8 }}>
          <Btn kind="text" onClick={() => { st.updateTask(t.id, { myDayDate: monthStart(addMonths(today, 1)), planEnd: null }); onClose(); }}>Next month</Btn>
        </div>
      </div>
    </Popover>
  );
}

/** quick add on a day: lands on that day (and in the focused project, if one is picked) */
function DayAdd({ day, focus }: { day: string; focus: string | null }) {
  const st = useStore();
  const [on, setOn] = useState(false);
  const [v, setV] = useState('');
  const add = () => {
    if (v.trim()) st.addTask({ title: v.trim(), projectId: focus ?? st.inbox?.id ?? null, myDayDate: day, dueDate: day });
    setV(''); setOn(false);
  };
  if (!on) return <button className="pl-add state" onClick={() => setOn(true)}><Icon name="add" size={16} />Add</button>;
  return <input autoFocus className="pl-add-input" value={v} placeholder="Task name" onChange={e => setV(e.target.value)} onBlur={add}
    onKeyDown={e => { if (e.key === 'Enter') add(); if (e.key === 'Escape') { setV(''); setOn(false); } }} />;
}

const sumMin = (ts: Task[]) => ts.reduce((a, t) => a + (isDone(t) ? 0 : totalEstimateMin(t) / spanDays(t)), 0);

function WeekTasks({ range, tasks, drag, focus }: { range: [string, string]; tasks: Task[]; drag: Drag; focus: string | null }) {
  const today = todayISO();
  const phone = useIsMobile();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!phone || today < range[0] || today > range[1]) return;
    const el = ref.current?.querySelector('.pl-day.today') as HTMLElement | null;
    if (el && weekdayOf(today) > 0) el.scrollIntoView({ block: 'start' });
  }, [range[0]]); // eslint-disable-line
  const days = Array.from({ length: 7 }, (_, i) => plus(range[0], i));
  return (
    <div className="pl-week" ref={ref}>
      {days.map(d => {
        const ts = tasks.filter(t => onDay(t, d)).sort((a, b) => Number(isDone(a)) - Number(isDone(b)) || spanDays(b) - spanDays(a) || a.sort - b.sort);
        const est = sumMin(ts);
        const estTag = est > 0 ? <span className="t-bs c-muted tnum pl-est" data-tip="Estimated work planned">{fmtMin(Math.round(est))}</span> : null;
        return (
          <section key={d} className={cx('pl-day', d === today && 'today', d < today && 'past')}>
            <header>
              <span className="t-ls">{fmt(d, { weekday: 'short' })}</span>
              <span className="pl-daynum tnum">{parseDate(d).getDate()}</span>
              <span className="grow" />
              {phone && estTag}
            </header>
            <div className="pl-drop" data-drop-group={`d:${d}`}>
              {ts.map(t => <TaskChip key={t.id + d} t={t} drag={drag} day={d} />)}
            </div>
            <div className="pl-foot"><DayAdd day={d} focus={focus} />{!phone && estTag}</div>
          </section>
        );
      })}
    </div>
  );
}

function MonthTasks({ range, tasks, drag, focus, onZoom }: { range: [string, string]; tasks: Task[]; drag: Drag; focus: string | null; onZoom: (s: Scale, d: string) => void }) {
  const phone = useIsMobile();
  const today = todayISO();
  const first = monday(range[0]);
  const weeks = Math.ceil((daysBetween(first, range[1]) + 1) / 7);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => plus(first, i));
  const [sel, setSel] = useState<string>(today >= range[0] && today <= range[1] ? today : range[0]);
  useEffect(() => { setSel(s => (s >= range[0] && s <= range[1] ? s : today >= range[0] && today <= range[1] ? today : range[0])); }, [range[0]]); // eslint-disable-line
  const max = phone ? 0 : 3;
  return (
    <>
      <div className={cx('pl-month', phone && 'phone')}>
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(w => <span key={w} className="pl-wd t-ls c-muted">{phone ? w[0] : w}</span>)}
        {cells.map(d => {
          const ts = tasks.filter(t => onDay(t, d));
          const out = d < range[0] || d > range[1];
          return (
            <div key={d} className={cx('pl-cell', out && 'out', d === today && 'today', phone && sel === d && 'sel')} data-drop-group={`d:${d}`}
              onClick={phone ? () => setSel(d) : undefined}>
              <span className="pl-cellnum tnum">{parseDate(d).getDate()}</span>
              {phone
                ? <span className="pl-dots">{ts.slice(0, 3).map(t => <i key={t.id} className={cx(isDone(t) && 'done')} />)}{ts.length > 3 && <b>+</b>}</span>
                : <>
                    {ts.slice(0, max).map(t => <TaskChip key={t.id + d} t={t} drag={drag} compact day={d} />)}
                    {ts.length > max && <button className="pl-more-btn t-bs state" onClick={() => onZoom('week', d)}>+{ts.length - max} more</button>}
                  </>}
            </div>
          );
        })}
      </div>
      {phone && (
        <section className="pl-day pl-selday">
          <header><span className="t-ts">{cap(fmt(sel, { weekday: 'long', day: 'numeric', month: 'long' }))}</span></header>
          <div className="pl-drop" data-drop-group={`d:${sel}`}>
            {tasks.filter(t => onDay(t, sel)).map(t => <TaskChip key={t.id} t={t} drag={drag} day={sel} />)}
          </div>
          <DayAdd day={sel} focus={focus} />
        </section>
      )}
    </>
  );
}

function QuarterTasks({ range, tasks, drag, onZoom }: { range: [string, string]; tasks: Task[]; drag: Drag; onZoom: (s: Scale, d: string) => void }) {
  const today = todayISO();
  const weeks: string[] = [];
  for (let w = monday(range[0]); w <= range[1]; w = plus(w, 7)) weeks.push(w);
  return (
    <div className="pl-rows">
      {weeks.map(w => {
        const ts = tasks.filter(t => overlaps(t, w, plus(w, 6)));
        const now = today >= w && today <= plus(w, 6);
        return (
          <section key={w} className={cx('pl-rowsec', now && 'today', plus(w, 6) < today && 'past')}>
            <button className="pl-rowlabel state" onClick={() => onZoom('week', w)} data-tip="Open this week">
              <span className="t-ls">{fmt(w, { day: 'numeric', month: 'short' })} – {fmt(plus(w, 6), { day: 'numeric', month: 'short' })}</span>
              <span className="t-bs c-muted">{ts.length ? `${ts.length} ${ts.length === 1 ? 'task' : 'tasks'}` : now ? 'This week' : ''}</span>
            </button>
            <div className="pl-drop wrap" data-drop-group={`w:${w}`}>
              {ts.map(t => <TaskChip key={t.id} t={t} drag={drag} compact />)}
              {!ts.length && <span className="t-bs c-muted pl-hint">Drop tasks for this week</span>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function YearTasks({ range, tasks, drag, onZoom }: { range: [string, string]; tasks: Task[]; drag: Drag; onZoom: (s: Scale, d: string) => void }) {
  const today = todayISO();
  const months = Array.from({ length: 12 }, (_, i) => addMonths(range[0], i));
  return (
    <div className="pl-year">
      {months.map(m => {
        const end = plus(addMonths(m, 1), -1);
        const ts = tasks.filter(t => overlaps(t, m, end));
        const open = ts.filter(t => !isDone(t)).length;
        return (
          <section key={m} className={cx('pl-mcard card', today >= m && today <= end && 'today', end < today && 'past')}>
            <button className="pl-mhead state" onClick={() => onZoom('month', m)} data-tip="Open this month">
              <span className="t-ts grow">{fmt(m, { month: 'long' })}</span>
              <span className="t-bs c-muted">{ts.length ? `${open} open · ${ts.length - open} done` : ''}</span>
            </button>
            <div className="pl-drop wrap" data-drop-group={`m:${m}`}>
              {ts.slice(0, 8).map(t => <TaskChip key={t.id} t={t} drag={drag} compact />)}
              {ts.length > 8 && <button className="pl-more-btn t-bs state" onClick={() => onZoom('month', m)}>+{ts.length - 8} more</button>}
              {!ts.length && <span className="t-bs c-muted pl-hint">Drop tasks for {fmt(m, { month: 'long' })}</span>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---------- projects ----------
/** Projects as bars between their start and due dates. Drag a bar to move it, its ends to change the dates,
 *  or drag across an empty row to give a project dates. Dots under a bar are its tasks planned on those days. */
function ProjectPlanner({ scale, range }: { scale: Scale; range: [string, string] }) {
  const st = useStore();
  const nav = useNavigate();
  const phone = useIsMobile();
  const [hideDone, setHideDone] = useState(true);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  useEffect(() => {
    const el = wrapRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const labelW = phone ? 124 : 240;
  const days = daysBetween(range[0], range[1]) + 1;
  const minDay = scale === 'week' ? 44 : scale === 'month' ? (phone ? 22 : 26) : scale === 'quarter' ? (phone ? 6 : 8) : (phone ? 2.2 : 2.4);
  const dayW = Math.max(minDay, (w - labelW - 2) / days);
  const laneW = dayW * days;
  const X = (day: string) => daysBetween(range[0], day) * dayW;
  const today = todayISO();
  const list = st.projects.filter(p => !p.archived && !p.isInbox && (!hideDone || p.status !== 'Done')).sort((a, b) => (a.startDate ?? a.dueDate ?? '9') < (b.startDate ?? b.dueDate ?? '9') ? -1 : 1);

  // drag state for bars
  const [drag, setDrag] = useState<{ id: string; edge: 'move' | 'start' | 'end' | 'new'; x0: number; s0: string; e0: string; s: string; e: string; moved: boolean } | null>(null);
  const dragRef = useRef(drag); dragRef.current = drag;
  const begin = (e: React.PointerEvent, p: Project, edge: 'move' | 'start' | 'end' | 'new', s0: string, e0: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id: p.id, edge, x0: e.clientX, s0, e0, s: s0, e: e0, moved: false });
  };
  const move = (e: React.PointerEvent) => {
    const d = dragRef.current; if (!d) return;
    const dd = Math.round((e.clientX - d.x0) / dayW);
    if (!d.moved && Math.abs(e.clientX - d.x0) < 4) return;
    let s = d.s0, en = d.e0;
    if (d.edge === 'move') { s = plus(d.s0, dd); en = plus(d.e0, dd); }
    if (d.edge === 'start') s = dd > daysBetween(d.s0, d.e0) ? d.e0 : plus(d.s0, dd);
    if (d.edge === 'end' || d.edge === 'new') en = plus(d.e0, dd) < d.s0 ? d.s0 : plus(d.e0, dd);
    setDrag({ ...d, s, e: en, moved: true });
  };
  const up = () => {
    const d = dragRef.current; setDrag(null); if (!d) return;
    const p = st.projectById(d.id); if (!p) return;
    if (!d.moved) { if (d.edge === 'move') nav(`/projects/${p.id}`); return; }
    st.updateProject(p.id, { startDate: d.s, dueDate: d.e });
  };
  // open on today (or the first bar), not the start of the period
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const firstBar = list.map(p => p.startDate ?? p.dueDate).filter((d): d is string => !!d && d >= range[0] && d <= range[1]).sort()[0];
    const target = today >= range[0] && today <= range[1] ? today : firstBar;
    el.scrollLeft = target ? Math.max(0, X(target) - dayW * (scale === 'week' ? 0 : 2)) : 0;
  }, [range[0], scale, Math.round(dayW)]); // eslint-disable-line
  const lastPointer = useRef('mouse');
  const dayAt = (e: { currentTarget: EventTarget; clientX: number }) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return plus(range[0], Math.max(0, Math.min(days - 1, Math.floor((e.clientX - r.left) / dayW))));
  };

  // header ticks
  const ticks: { day: string; label: string; strong?: boolean }[] = [];
  if (scale === 'week' || scale === 'month') for (let i = 0; i < days; i++) { const d = plus(range[0], i); ticks.push({ day: d, label: scale === 'week' ? fmt(d, { weekday: 'short', day: 'numeric' }) : String(parseDate(d).getDate()), strong: weekdayOf(d) === 0 }); }
  if (scale === 'quarter') for (let d = monday(range[0]) < range[0] ? plus(monday(range[0]), 7) : range[0]; d <= range[1]; d = plus(d, 7)) ticks.push({ day: d, label: fmt(d, { day: 'numeric', month: 'short' }), strong: true });
  if (scale === 'year') for (let i = 0; i < 12; i++) { const d = addMonths(range[0], i); ticks.push({ day: d, label: fmt(d, { month: phone ? 'narrow' : 'short' }), strong: true }); }

  return (
    <div className="col gap-8">
      <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
        <span className="t-bm c-muted grow">{phone ? 'Drag a bar to move a project, its ends to change dates. Tap an empty row to give it two weeks.' : 'Drag a bar to move a project, drag its ends to change the dates, or drag across an empty row to give it dates. Click a bar to open the project.'}</span>
        <Chip sel={!hideDone} onClick={() => setHideDone(!hideDone)} icon={hideDone ? 'eyeOff' : 'eye'}>Done projects</Chip>
      </div>
      <div ref={wrapRef} className="gantt card" style={{ '--label-w': labelW + 'px', '--day-w': dayW + 'px' } as React.CSSProperties}>
        <div className="gantt-scroll" ref={scrollRef}>
          <div style={{ width: labelW + laneW }}>
            <div className="gantt-head">
              <div className="gantt-corner t-bs c-muted">{list.length} {list.length === 1 ? 'project' : 'projects'}</div>
              <div className="gantt-ticks" style={{ width: laneW }}>
                {ticks.map(t => <span key={t.day} className={cx('t-bs', t.strong && 'strong', t.day === today && 'today')} style={{ left: X(t.day) }}>{t.label}</span>)}
                {today >= range[0] && today <= range[1] && <i className="gantt-now" style={{ left: X(today) + dayW / 2 }} />}
              </div>
            </div>
            <div className="gantt-body">
              <div className="gantt-grid" style={{ left: labelW, width: laneW }}>
                {(scale === 'week' || scale === 'month') && Array.from({ length: days }, (_, i) => { const d = plus(range[0], i); return weekdayOf(d) >= 5 ? <i key={d} className="gantt-weekend" style={{ left: i * dayW, width: dayW }} /> : null; })}
                {ticks.map(t => <i key={t.day} className="gantt-line" style={{ left: X(t.day) }} />)}
                {today >= range[0] && today <= range[1] && <i className="gantt-now" style={{ left: X(today) + dayW / 2 }} />}
              </div>
              {list.map(p => {
                const live = drag?.id === p.id ? drag : null;
                const s = live ? live.s : p.startDate ?? p.dueDate;
                const e = live ? live.e : p.dueDate ?? p.startDate;
                const pr = projectProgress(st.tasks, p);
                const has = !!s && !!e;
                const vis = has && s! <= range[1] && e! >= range[0];
                const left = vis ? Math.max(0, X(s!)) : 0, right = vis ? Math.min(laneW, X(e!) + dayW) : 0;
                const col = coverColor[p.cover] ?? coverColor.purple;
                const dots = st.tasks.filter(t => t.projectId === p.id && t.myDayDate && t.myDayDate >= range[0] && t.myDayDate <= range[1]);
                return (
                  <div key={p.id} className="gantt-row">
                    <button className="gantt-label state" onClick={() => nav(`/projects/${p.id}`)}>
                      <Glyph v={p.emoji} />
                      <span className="col" style={{ minWidth: 0 }}>
                        <span className="t-bm ellipsis">{p.name}</span>
                        <span className="t-bs c-muted ellipsis">{has ? `${cap(fmt(s!, { day: 'numeric', month: 'short' }))} – ${fmt(e!, { day: 'numeric', month: 'short' })}` : 'No dates'}{pr.total ? ` · ${pr.pct}%` : ''}</span>
                      </span>
                    </button>
                    <div className="gantt-lane" style={{ width: laneW }}
                      onPointerDown={ev => { lastPointer.current = ev.pointerType; if ((!has || !vis) && ev.pointerType === 'mouse') { const d = dayAt(ev); begin(ev, p, 'new', d, d); } }}
                      onClick={ev => { if ((!has || !vis) && lastPointer.current !== 'mouse') { const d = dayAt(ev); st.updateProject(p.id, { startDate: d, dueDate: plus(d, 13) }); } }}
                      onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
                      {vis && (
                        <div className={cx('gantt-bar', p.status === 'Done' && 'done', live && 'active')} style={{ left, width: Math.max(dayW, right - left), background: col[0], color: col[1], borderColor: col[1] }}
                          data-tip={`${p.name}: ${fmt(s!, { day: 'numeric', month: 'short' })} – ${fmt(e!, { day: 'numeric', month: 'short', year: 'numeric' })} · ${daysBetween(s!, e!) + 1} days`}
                          onPointerDown={ev => begin(ev, p, 'move', s!, e!)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
                          <i className="gantt-fill" style={{ width: `${pr.pct}%`, background: col[1] }} />
                          {s! >= range[0] && <span className="h start" onPointerDown={ev => begin(ev, p, 'start', s!, e!)} />}
                          <span className="lbl t-ls">{right - left > 70 ? p.name : ''}</span>
                          {e! <= range[1] && <span className="h end" onPointerDown={ev => begin(ev, p, 'end', s!, e!)} />}
                        </div>
                      )}
                      {has && !vis && <span className="gantt-off t-bs c-muted">{e! < range[0] ? `← ended ${fmt(e!, { day: 'numeric', month: 'short' })}` : `starts ${fmt(s!, { day: 'numeric', month: 'short' })} →`}</span>}
                      {!has && <span className="gantt-off t-bs c-muted">{phone ? 'Tap a day to start it there' : 'Drag across to set dates'}</span>}
                      {dots.map(t => <i key={t.id} className={cx('gantt-dot', isDone(t) && 'done')} style={{ left: X(t.myDayDate!) + dayW / 2 }} data-tip={`${t.title} · ${fmt(t.myDayDate!, { weekday: 'short', day: 'numeric', month: 'short' })}`} />)}
                    </div>
                  </div>
                );
              })}
              {!list.length && <div className="t-bm c-muted" style={{ padding: 20 }}>No projects yet.</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Project page, Calendar view: the month with this project's tasks on their planned days (due dates flagged). */
export function ProjectCalendar({ projectId, tasks }: { projectId: string; tasks: Task[] }) {
  const phone = useIsMobile();
  const [anchor, setAnchor] = useState(todayISO());
  const range = rangeOf('month', anchor);
  const drop = useDropPlan();
  const drag = useDragSort((_id, group, _b, ids) => ids.forEach(x => drop(x, group)));
  const today = todayISO();
  const isNow = today >= range[0] && today <= range[1];
  const planned = tasks.filter(t => overlaps(t, range[0], range[1]));
  const dueOnly = tasks.filter(t => !t.myDayDate && !isDone(t) && t.dueDate && t.dueDate >= range[0] && t.dueDate <= range[1]);
  const unplanned = tasks.filter(t => !isDone(t) && !t.myDayDate);
  const [, zoom] = useState(0);
  return (
    <div className={cx('pl-body pcal', phone && 'phone')}>
      {!phone && <Tray tasks={unplanned} drag={drag} focus={projectId} />}
      <div className="pl-main">
        <div className="row gap-8" style={{ marginBottom: 8 }}>
          <span className="t-ts grow">{fmt(range[0], { month: 'long', year: 'numeric' })}</span>
          <IBtn icon="chevLeft" label="Previous month" onClick={() => setAnchor(addMonths(anchor, -1))} />
          <Btn kind={isNow ? 'text' : 'tonal'} disabled={isNow} onClick={() => setAnchor(today)}>Today</Btn>
          <IBtn icon="chevRight" label="Next month" onClick={() => setAnchor(addMonths(anchor, 1))} />
        </div>
        {phone && unplanned.length > 0 && <PhoneUnplanned tasks={unplanned} drag={drag} />}
        <MonthTasks range={range} tasks={planned} drag={drag} focus={projectId} onZoom={() => zoom(x => x + 1)} />
        {dueOnly.length > 0 && (
          <div className="pcal-due">
            <span className="t-ls c-muted"><Icon name="flag" size={16} /> Due this month, not planned yet</span>
            <div className="pl-drop wrap">{dueOnly.map(t => <TaskChip key={t.id} t={t} drag={drag} tray />)}</div>
          </div>
        )}
      </div>
    </div>
  );
}

function PhoneUnplanned({ tasks, drag }: { tasks: Task[]; drag: Drag }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pcal-un">
      <button className="pl-tray-btn state" onClick={() => setOpen(!open)}><Icon name={open ? 'chevDown' : 'chevRight'} /><span className="t-lm grow">Not planned</span><span className="t-bs c-muted">{tasks.length}</span></button>
      {open && <div className="pl-drop" data-drop-group="tray">{tasks.map(t => <TaskChip key={t.id} t={t} drag={drag} tray />)}</div>}
    </div>
  );
}
