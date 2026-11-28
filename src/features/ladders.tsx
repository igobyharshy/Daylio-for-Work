// Ladders (Settings → Experimental): habits with levels.
// Level 1 is the 2-minute version you can do on your worst day; the top level is the full thing.
// Any level keeps the streak. Each day you log the level you reached (or that you didn't do it).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useStore } from '../lib/store';
import { useUI } from '../app/ui';
import { useIsMobile } from '../lib/native';
import type { Habit, HabitLevel, HabitLog } from '../lib/types';
import { bestStreak, isFor, levelName, logMap, plus, stats, streak, TEMPLATES, top } from '../lib/habits';
import { atTime, isoDate, fmtDayShort, parseDate, relDay, todayISO, uid, weekdayOf, WEEKDAY_SHORT } from '../lib/time';
import { Btn, Confirm, Dialog, IBtn, MenuList, Popover, Seg, cx, useAnchor } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { useToast } from '../ui/Toast';
import { EmojiPicker } from './projects';
import { useDragSort } from './dnd';

const MAX_LEVELS = 10;
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const HABIT_EMOJIS = ['🪜', '🏋️', '🏃', '🚴', '🧘', '🤸', '💪', '🥗', '💧', '😴', '🌅', '🛏️', '📖', '✍️', '🧠', '🎸', '🎨', '💻', '🧹', '🪴', '🚭', '📵', '🍬', '🍺', '☕', '💸', '🙏', '❤️', '🦷', '🚶', '🏊', '⚽'];

/** fill colour for level k of n: deeper the higher you climbed */
export function rungColor(k: number, n: number) {
  if (k <= 0) return 'var(--surface-high)';
  const pct = Math.round(28 + (72 * (k - 1)) / Math.max(1, n - 1));
  return `color-mix(in srgb, var(--primary) ${n === 1 ? 100 : pct}%, var(--surface-high))`;
}
/** text on a rung: dark on the pale low rungs, light on the deep top ones (works in light and dark themes) */
export const rungInk = (k: number, n: number) => (n === 1 || k / n > 0.5 ? 'var(--on-primary)' : 'var(--on-surface)');
const dayWord = (d: string) => (d === todayISO() ? 'Today' : relDay(d) === 'yesterday' ? 'Yesterday' : fmtDayShort(d));
const daysText = (days: number[]) => (days.length === 7 ? 'Every day' : days.length === 5 && [0, 1, 2, 3, 4].every(d => days.includes(d)) ? 'Weekdays' : days.length === 2 && days.includes(5) && days.includes(6) ? 'Weekends' : days.slice().sort().map(d => DAY_NAMES[d].slice(0, 3)).join(', '));

// ---------- the list ----------
export function LaddersPage() {
  const st = useStore();
  const phone = useIsMobile();
  const [edit, setEdit] = useState<Habit | 'new' | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const today = todayISO();
  const live = st.habits.filter(h => !h.archived).sort((a, b) => a.sort - b.sort);
  const archived = st.habits.filter(h => h.archived);
  const due = live.filter(h => isFor(h, today));
  const rest = live.filter(h => !isFor(h, today));
  const logged = due.filter(h => st.habitLogs.some(l => l.habitId === h.id && l.day === today)).length;
  return (
    <>
      <div className="page-head">
        <div className="title"><span className="t-hl">Ladders</span><span className="t-bm c-muted">{live.length ? `${logged} of ${due.length} logged today` : 'Habits with levels'}</span></div>
        <div className="actions">
          {!phone && live.length > 0 && <Btn icon="add" onClick={() => setEdit('new')}>New ladder</Btn>}
        </div>
      </div>
      {!live.length ? <LaddersEmpty onNew={() => setEdit('new')} /> : (
        <div className="lad-list">
          {due.length > 0 && <section className="col gap-8">
            <span className="section-label">Today</span>
            <div className="lad-grid">{due.map(h => <LadderCard key={h.id} h={h} />)}</div>
          </section>}
          {rest.length > 0 && <section className="col gap-8">
            <span className="section-label">Not today</span>
            <div className="lad-grid">{rest.map(h => <LadderCard key={h.id} h={h} rest />)}</div>
          </section>}
          {archived.length > 0 && <section className="col gap-8">
            <button className="lad-arch-toggle state t-ls" onClick={() => setShowArchived(!showArchived)} aria-expanded={showArchived}>
              <Icon name={showArchived ? 'chevDown' : 'chevRight'} size={18} />Archived · {archived.length}
            </button>
            {showArchived && <div className="col gap-4">{archived.map(h => (
              <div key={h.id} className="lad-arch-row">
                <span className="emoji">{h.emoji}</span><span className="t-bl grow">{h.name}</span>
                <Btn kind="text" onClick={() => st.updateHabit(h.id, { archived: false })}>Bring back</Btn>
              </div>
            ))}</div>}
          </section>}
        </div>
      )}
      {phone && live.length > 0 && <>
        <div className="grow" />
        <div className="fab-bar"><button className="fab state" onClick={() => setEdit('new')}><Icon name="add" />New ladder</button></div>
      </>}
      {edit && <LadderEditor habit={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function LaddersEmpty({ onNew }: { onNew: () => void }) {
  return (
    <div className="lad-empty">
      <div className="lad-empty-art" aria-hidden>
        {[5, 4, 3, 2, 1].map(k => <span key={k} style={{ width: `${30 + k * 14}%`, background: rungColor(k, 5) }} />)}
      </div>
      <span className="t-tl">Habits with levels</span>
      <span className="t-bm c-muted lad-empty-p">Level 1 is the version so small you can do it on your worst day. The top level is the whole thing. Any level keeps your streak, so a bad day doesn’t undo a good month.</span>
      <Btn icon="add" onClick={onNew}>New ladder</Btn>
    </div>
  );
}

/** a habit on the list: tap a rung to log today, tap the name for the details */
function LadderCard({ h, rest }: { h: Habit; rest?: boolean }) {
  const st = useStore();
  const nav = useNavigate();
  const today = todayISO();
  const m = useMemo(() => logMap(st.habitLogs, h.id), [st.habitLogs, h.id]);
  const log = m.get(today);
  const s = streak(h, m, today);
  const n = top(h);
  const set = (k: number | null) => st.logHabit(h.id, today, k);
  const status = !log ? (rest ? daysText(h.days) : 'Not logged yet') : log.level <= 0 ? 'Didn’t do it' : `${levelName(h, log.level)}${h.levels[log.level - 1]?.detail ? ` · ${h.levels[log.level - 1].detail}` : ''}`;
  return (
    <div className={cx('lad-card', rest && 'rest', log && log.level > 0 && log.level >= n && 'top')}>
      <button className="lad-card-head state" onClick={() => nav(`/ladders/${h.id}`)} aria-label={`${h.name}: open details`}>
        <span className="lad-emoji emoji">{h.emoji}</span>
        <span className="lad-card-t">
          <span className="t-tm lad-name">{h.name}</span>
          <span className={cx('t-bs lad-status', log && log.level <= 0 ? 'c-error' : 'c-muted')}>{status}</span>
        </span>
        <Streak n={s} />
        <Icon name="chevRight" size={20} className="c-muted" />
      </button>
      {!rest && <>
        <Rungs h={h} value={log?.level} onPick={k => set(log?.level === k ? null : k)} />
        <div className="lad-card-foot">
          <WeekDots h={h} m={m} today={today} />
          <button className={cx('lad-skip state t-ls', log && log.level <= 0 && 'on')} aria-pressed={!!log && log.level <= 0} onClick={() => set(log && log.level <= 0 ? null : 0)}>
            <Icon name="close" size={16} />Didn’t
          </button>
        </div>
      </>}
      {rest && <div className="lad-card-foot"><WeekDots h={h} m={m} today={today} /></div>}
    </div>
  );
}

export function Streak({ n, big }: { n: number; big?: boolean }) {
  return (
    <span className={cx('lad-streak tnum', n > 0 && 'on', big && 'big')} data-tip={`${n}-day streak`} aria-label={`${n}-day streak`}>
      <Icon name={n > 0 ? 'flameFill' : 'flame'} size={big ? 22 : 18} />{n}
    </span>
  );
}

/** horizontal rungs (lowest on the left). Rungs up to the one reached fill in. */
function Rungs({ h, value, onPick }: { h: Habit; value?: number; onPick: (k: number) => void }) {
  const n = top(h);
  return (
    <div className="lad-rungs" role="radiogroup" aria-label={`${h.name}: level reached today`}>
      {Array.from({ length: n }, (_, i) => i + 1).map(k => {
        const filled = (value ?? 0) >= k;
        return (
          <button key={k} role="radio" aria-checked={value === k} aria-label={`${levelName(h, k)}${h.levels[k - 1]?.detail ? `: ${h.levels[k - 1].detail}` : ''}`}
            data-tip={`${levelName(h, k)}${h.levels[k - 1]?.detail ? ` · ${h.levels[k - 1].detail}` : ''}`}
            className={cx('lad-rung state', filled && 'filled', value === k && 'sel')}
            style={filled ? { background: rungColor(k, n), color: rungInk(k, n) } : undefined}
            onClick={() => onPick(k)}>
            {value === k ? <Icon name="check" size={18} /> : <span className="tnum">{k}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** the last seven days as small squares */
function WeekDots({ h, m, today }: { h: Habit; m: Map<string, HabitLog>; today: string }) {
  const n = top(h);
  const since = h.createdAt ? isoDate(new Date(h.createdAt)) : today;
  return (
    <span className="lad-week" aria-label="Last 7 days">
      {Array.from({ length: 7 }, (_, i) => plus(today, i - 6)).map(d => {
        const l = m.get(d), on = isFor(h, d);
        return (
          <span key={d} className={cx('lad-dot', !on && 'off', l && l.level <= 0 && 'miss', !l && on && d < today && d >= since && 'gap', d === today && 'today')}
            style={l && l.level > 0 ? { background: rungColor(l.level, n), color: rungInk(l.level, n) } : undefined}
            data-tip={`${dayWord(d)}: ${l ? levelName(h, l.level) : on ? (d === today ? 'not logged yet' : 'not logged') : 'not a day for it'}`}>
            <span className="lad-dot-l">{WEEKDAY_SHORT[weekdayOf(d)]}</span>
          </span>
        );
      })}
    </span>
  );
}

// ---------- one habit ----------
type Range = '30' | '90' | 'all';

export function LadderPage() {
  const { id } = useParams();
  const st = useStore();
  const nav = useNavigate();
  const ui = useUI();
  const phone = useIsMobile();
  const toast = useToast();
  const h = st.habits.find(x => x.id === id);
  const today = todayISO();
  const [day, setDay] = useState(today);
  const [range, setRange] = useState<Range>('30');
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const ma = useAnchor();
  const logRef = useRef<HTMLDivElement>(null);
  const m = useMemo(() => (h ? logMap(st.habitLogs, h.id) : new Map<string, HabitLog>()), [st.habitLogs, h]);
  useEffect(() => { if (!h) nav('/ladders', { replace: true }); }, [h, nav]);
  if (!h) return null;
  const n = top(h);
  const created = h.createdAt ? isoDate(new Date(h.createdAt)) : today;
  const firstDay = [...m.keys()].reduce((a, b) => (b < a ? b : a), created);
  const spanDays = Math.max(1, Math.round((parseDate(today).getTime() - parseDate(firstDay).getTime()) / 86400000) + 1);
  const win = range === 'all' ? spanDays : Number(range);
  const s = stats(h, m, win, today);
  const cur = streak(h, m, today), best = bestStreak(h, m, today);
  const log = m.get(day);
  const pick = (d: string) => {
    setDay(d);
    if (phone) requestAnimationFrame(() => logRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const entries = st.entries.filter(e => e.habitIds?.includes(h.id)).sort((a, b) => b.whenAt.localeCompare(a.whenAt));
  const archive = () => { st.updateHabit(h.id, { archived: !h.archived }); toast.show(h.archived ? 'Back on your list' : 'Archived. Its history stays.', { icon: 'archive' }); if (!h.archived) nav('/ladders'); };

  return (
    <>
      <div className="breadcrumb"><button className="state" onClick={() => nav('/ladders')}>Ladders</button><Icon name="chevRight" /><span className="row gap-6"><span className="emoji">{h.emoji}</span>{h.name}</span></div>
      <div className="page-head lad-head">
        <span className="lad-head-emoji emoji">{h.emoji}</span>
        <div className="title"><span className="t-hl">{h.name}</span><span className="t-bm c-muted">{h.kind === 'break' ? 'Breaking a habit' : 'Building a habit'} · {daysText(h.days)} · {n} {n === 1 ? 'level' : 'levels'}</span></div>
        <div className="actions">
          <Btn kind="tonal" icon="edit" onClick={() => setEdit(true)}>Edit</Btn>
          <IBtn icon="more" label="More" onClick={e => ma.open(e)} />
        </div>
      </div>
      {ma.isOpen && <Popover anchor={ma.el} onClose={ma.close} placement="below-end">
        <MenuList width={220} onClose={ma.close} items={[
          { t: h.archived ? 'Bring back' : 'Archive', ic: 'archive', onClick: archive },
          { t: 'Delete', ic: 'trash', danger: true, onClick: () => setDel(true) },
        ]} />
      </Popover>}

      <div className="lad-detail">
        <div className="lad-col">
          <div className="lad-panel" ref={logRef}>
            <div className="lad-daynav">
              <IBtn icon="chevLeft" label="Day before" onClick={() => setDay(plus(day, -1))} disabled={day <= plus(firstDay, -60)} />
              <span className="lad-daynav-t">
                <span className="t-tm">{dayWord(day)}</span>
                <span className="t-bs c-muted">{!isFor(h, day) ? 'Not a day for it (you can still log it)' : log ? (log.level > 0 ? 'Logged' : 'Logged as not done') : day === today ? 'Which level did you reach?' : 'Nothing logged'}</span>
              </span>
              <IBtn icon="chevRight" label="Day after" onClick={() => setDay(plus(day, 1))} disabled={day >= today} />
            </div>
            <LadderLog h={h} value={log?.level} onPick={k => st.logHabit(h.id, day, log?.level === k ? null : k)} />
            <div className="lad-log-foot">
              <button className={cx('lad-skip wide state t-ls', log && log.level <= 0 && 'on')} aria-pressed={!!log && log.level <= 0} onClick={() => st.logHabit(h.id, day, log && log.level <= 0 ? null : 0)}>
                <Icon name="close" size={18} />Didn’t do it
              </button>
              {log && <Btn kind="text" onClick={() => st.logHabit(h.id, day, null)}>Clear</Btn>}
            </div>
          </div>
          <HabitNotes h={h} day={day} entries={entries} onOpen={(eid, iso) => ui.openEntry(eid, iso)} />
        </div>

        <div className="lad-col">
          <div className="lad-panel">
            <div className="lad-panel-h">
              <span className="t-ts grow">How it’s going</span>
              <Seg value={range} onChange={setRange} items={[{ value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: 'all', label: 'All' }]} />
            </div>
            <div className="lad-tiles">
              <Tile icon="flameFill" v={cur} l="day streak" hot={cur > 0} />
              <Tile icon="trophy" v={best} l="best streak" />
              <Tile icon="checkCircle" v={s.scheduled ? `${Math.round((s.done / s.scheduled) * 100)}%` : '–'} l={`done · ${s.done} of ${s.scheduled}`} />
              <Tile icon="ladder" v={s.usual ? s.usual : '–'} l={s.usual ? `usual · ${levelName(h, s.usual)}` : 'usual level'} />
              <Tile icon="arrowUp" v={s.atTop} l={`at the top${n > 1 ? ` (${levelName(h, n)})` : ''}`} />
            </div>
            <LevelMix h={h} counts={s.counts} total={s.scheduled} />
          </div>

          <div className="lad-panel">
            <div className="lad-panel-h"><span className="t-ts grow">Every day</span><span className="t-bs c-muted">Tap a day to log it</span></div>
            <Heatmap h={h} m={m} today={today} sel={day} onPick={pick} weeks={phone ? 16 : 26} />
          </div>

          <div className="lad-panel">
            <div className="lad-panel-h"><span className="t-ts grow">Missed</span><span className="t-bs c-muted">{s.missed.length ? `${s.missed.length} in ${range === 'all' ? 'all' : `the last ${range} days`}` : 'None'}</span></div>
            {s.missed.length ? (
              <div className="lad-missed">
                {s.missed.slice().reverse().slice(0, 14).map(d => (
                  <button key={d} className={cx('lad-miss state t-ls', d === day && 'sel')} onClick={() => pick(d)}>{dayWord(d)}</button>
                ))}
                {s.missed.length > 14 && <span className="t-bs c-muted">+{s.missed.length - 14} more</span>}
              </div>
            ) : <span className="t-bm c-muted">{s.scheduled ? 'Not one missed day. Keep climbing.' : 'Nothing to count yet.'}</span>}
          </div>
        </div>
      </div>
      {edit && <LadderEditor habit={h} onClose={() => setEdit(false)} />}
      {del && <Confirm title={`Delete “${h.name}”?`} body={`Its ${m.size} logged ${m.size === 1 ? 'day goes' : 'days go'} too. Journal entries stay. To keep the history, archive it instead.`} confirm="Delete" danger
        onConfirm={() => { st.deleteHabit(h.id); nav('/ladders'); toast.show('Ladder deleted', { icon: 'trash' }); }} onClose={() => setDel(false)} />}
    </>
  );
}

function Tile({ icon, v, l, hot }: { icon: Parameters<typeof Icon>[0]['name']; v: number | string; l: string; hot?: boolean }) {
  return (
    <div className={cx('lad-tile', hot && 'hot')}>
      <Icon name={icon} size={20} />
      <span className="lad-tile-v tnum">{v}</span>
      <span className="t-bs c-muted lad-tile-l">{l}</span>
    </div>
  );
}

/** the big ladder: top level at the top. Tapping a rung logs it; the rungs below fill in. */
function LadderLog({ h, value, onPick }: { h: Habit; value?: number; onPick: (k: number) => void }) {
  const n = top(h);
  return (
    <div className="lad-ladder" role="radiogroup" aria-label="Level reached">
      {Array.from({ length: n }, (_, i) => n - i).map(k => {
        const filled = (value ?? 0) >= k, sel = value === k;
        const lv = h.levels[k - 1];
        return (
          <button key={k} role="radio" aria-checked={sel} className={cx('lad-step state', filled && 'filled', sel && 'sel')} onClick={() => onPick(k)}
            style={filled ? { ['--fill' as string]: rungColor(k, n), ['--ink' as string]: rungInk(k, n) } : undefined}>
            <span className="lad-step-n tnum">{sel ? <Icon name="check" size={18} /> : k}</span>
            <span className="lad-step-t">
              <span className="t-ls">{levelName(h, k)}{k === n && n > 1 ? <span className="lad-step-tag">Top</span> : k === 1 && n > 1 ? <span className="lad-step-tag">Smallest</span> : null}</span>
              {lv?.detail && <span className="t-bs lad-step-d">{lv.detail}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** how often each level was reached, as bars */
function LevelMix({ h, counts, total }: { h: Habit; counts: number[]; total: number }) {
  const n = top(h);
  const max = Math.max(1, ...counts);
  if (!total) return <span className="t-bm c-muted">Log a few days and you’ll see which levels you reach most.</span>;
  return (
    <div className="lad-mix" aria-label="Days at each level">
      {Array.from({ length: n }, (_, i) => n - i).map(k => (
        <div key={k} className="lad-mix-row">
          <span className="t-bs lad-mix-l">{levelName(h, k)}</span>
          <span className="lad-mix-bar"><span style={{ width: `${(counts[k] / max) * 100}%`, background: rungColor(k, n) }} /></span>
          <span className="t-bs tnum lad-mix-v">{counts[k]}</span>
        </div>
      ))}
      <div className="lad-mix-row miss">
        <span className="t-bs lad-mix-l">Not done</span>
        <span className="lad-mix-bar"><span style={{ width: `${(counts[0] / max) * 100}%` }} /></span>
        <span className="t-bs tnum lad-mix-v">{counts[0]}</span>
      </div>
    </div>
  );
}

/** weeks as columns, Monday at the top. Darker = higher level, red edge = missed. */
function Heatmap({ h, m, today, sel, onPick, weeks }: { h: Habit; m: Map<string, HabitLog>; today: string; sel: string; onPick: (d: string) => void; weeks: number }) {
  const n = top(h);
  const end = plus(today, 6 - weekdayOf(today)); // Sunday of this week
  const start = plus(end, -(weeks * 7 - 1));
  const cols = Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => plus(start, w * 7 + d)));
  const created = h.createdAt ? isoDate(new Date(h.createdAt)) : today;
  return (
    <div className="lad-heat-wrap">
      <div className="lad-heat-days" aria-hidden>{WEEKDAY_SHORT.map((l, i) => <span key={i}>{i % 2 === 0 ? l : ''}</span>)}</div>
      <div className="lad-heat" style={{ gridTemplateColumns: `repeat(${weeks}, 1fr)` }}>
        {cols.map((col, w) => (
          <div key={w} className="lad-heat-col">
            {parseDate(col[0]).getDate() <= 7 && <span className="lad-heat-m t-bs c-muted">{parseDate(col[0]).toLocaleDateString(undefined, { month: 'short' })}</span>}
            {col.map(d => {
              const l = m.get(d), on = isFor(h, d), future = d > today;
              const missed = on && !future && d < today && d >= created && (!l || l.level <= 0);
              return (
                <button key={d} disabled={future} className={cx('lad-cell', future && 'future', !on && 'off', missed && 'miss', d === sel && 'sel', d === today && 'today')}
                  style={l && l.level > 0 ? { background: rungColor(l.level, n) } : undefined}
                  aria-label={`${fmtDayShort(d)}: ${l ? levelName(h, l.level) : on ? 'not logged' : 'not a day for it'}`}
                  data-tip={future ? undefined : `${fmtDayShort(d)} · ${l ? levelName(h, l.level) : on ? 'not logged' : 'not a day for it'}`}
                  onClick={() => onPick(d)} />
              );
            })}
          </div>
        ))}
      </div>
      <div className="lad-heat-key t-bs c-muted" aria-hidden>
        <span>Level</span>
        {Array.from({ length: n }, (_, i) => i + 1).map(k => <span key={k} className="lad-cell key" style={{ background: rungColor(k, n) }} />)}
        <span className="grow" />
        <span className="lad-cell key miss" /><span>Missed</span>
      </div>
    </div>
  );
}

/** notes about this habit go to the Journal (linked to it), like notes on tasks */
function HabitNotes({ h, day, entries, onOpen }: { h: Habit; day: string; entries: { id: string; body: string; whenAt: string }[]; onOpen: (id: string, iso: string) => void }) {
  const st = useStore();
  const toast = useToast();
  const [body, setBody] = useState('');
  const save = () => {
    const b = body.trim(); if (!b) return;
    st.addEntry({ body: b, habitIds: [h.id], whenAt: day === todayISO() ? new Date().toISOString() : atTime(day, '20:00').toISOString() });
    setBody('');
    toast.show('Saved to your journal', { icon: 'checkCircle' });
  };
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, 4);
  return (
    <div className="lad-panel">
      <div className="lad-panel-h"><span className="t-ts grow">Notes</span><span className="t-bs c-muted">Saved to your journal</span></div>
      <div className="lad-note">
        <textarea className="lad-note-in" rows={2} value={body} onChange={e => setBody(e.target.value)} spellCheck
          placeholder={day === todayISO() ? 'How did it go today?' : `How did it go ${dayWord(day) === 'Yesterday' ? 'yesterday' : `on ${dayWord(day)}`}?`}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); }}
          ref={el => { if (el) { el.style.height = 'auto'; el.style.height = Math.max(64, el.scrollHeight) + 'px'; } }} aria-label="Note" />
        <Btn disabled={!body.trim()} onClick={save}>Save</Btn>
      </div>
      {entries.length > 0 && <div className="col gap-4">
        {shown.map(e => (
          <button key={e.id} className="lad-entry state" onClick={() => onOpen(e.id, isoDate(new Date(e.whenAt)))}>
            <span className="t-bs c-muted lad-entry-d">{dayWord(isoDate(new Date(e.whenAt)))}</span>
            <span className="t-bm lad-entry-b">{e.body}</span>
          </button>
        ))}
        {entries.length > 4 && <Btn kind="text" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${entries.length}`}</Btn>}
      </div>}
    </div>
  );
}

// ---------- make / edit ----------
function LadderEditor({ habit, onClose }: { habit?: Habit; onClose: () => void }) {
  const st = useStore();
  const nav = useNavigate();
  const toast = useToast();
  const [name, setName] = useState(habit?.name ?? '');
  const [emoji, setEmoji] = useState(habit?.emoji ?? '🪜');
  const [kind, setKind] = useState<Habit['kind']>(habit?.kind ?? 'build');
  const [days, setDays] = useState<number[]>(habit?.days ?? [0, 1, 2, 3, 4, 5, 6]);
  const [levels, setLevels] = useState<HabitLevel[]>(habit?.levels.length ? habit.levels : [1, 2, 3].map(k => ({ id: uid(), name: `Level ${k}`, detail: '' })));
  const [tried, setTried] = useState(false);
  const ea = useAnchor();
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useDragSort((id, _g, before) => {
    setLevels(ls => {
      const f = ls.find(x => x.id === id); if (!f) return ls;
      const rest = ls.filter(x => x.id !== id);
      const at = before ? rest.findIndex(x => x.id === before) : rest.length;
      rest.splice(at < 0 ? rest.length : at, 0, f);
      return rest;
    });
  });
  const setLevel = (id: string, p: Partial<HabitLevel>) => setLevels(ls => ls.map(l => (l.id === id ? { ...l, ...p } : l)));
  const add = () => {
    if (levels.length >= MAX_LEVELS) return;
    setLevels(ls => [...ls, { id: uid(), name: `Level ${ls.length + 1}`, detail: '' }]);
    requestAnimationFrame(() => { const ins = listRef.current?.querySelectorAll<HTMLInputElement>('.lad-ed-detail'); ins?.[ins.length - 1]?.focus(); });
  };
  const applyTemplate = (t: typeof TEMPLATES[number]) => {
    setName(t.name); setEmoji(t.emoji); setKind(t.kind);
    setLevels(t.levels.map(([n, d]) => ({ id: uid(), name: n, detail: d })));
  };
  const ok = name.trim().length > 0 && levels.length > 0 && days.length > 0;
  const save = () => {
    setTried(true);
    if (!ok) return;
    // "Level 3" left as-is stays a default name, so it renumbers when levels move
    const clean = levels.map((l, i) => ({ ...l, name: /^level \d+$/i.test(l.name.trim()) ? `Level ${i + 1}` : l.name.trim(), detail: l.detail.trim() }));
    if (habit) {
      remapLogs(habit, clean, st.habitLogs, st.logHabit);
      st.updateHabit(habit.id, { name: name.trim(), emoji, kind, days: days.slice().sort(), levels: clean });
      toast.show('Ladder saved', { icon: 'checkCircle' });
      onClose();
    } else {
      const h = st.addHabit({ name: name.trim(), emoji, kind, days: days.slice().sort(), levels: clean });
      onClose();
      nav(`/ladders/${h.id}`);
    }
  };
  const fresh = !habit && !name.trim();
  return (
    <Dialog onClose={onClose} width={600} label={habit ? 'Edit ladder' : 'New ladder'} className="lad-ed">
      <div className="lad-ed-head"><span className="t-hs grow">{habit ? 'Edit ladder' : 'New ladder'}</span><IBtn icon="close" label="Close" onClick={onClose} /></div>
      {fresh && <div className="lad-ed-tpl">
        <span className="t-ls c-muted">Start from</span>
        <div className="lad-ed-tpls">
          {TEMPLATES.map(t => <button key={t.name} className="lad-tpl state" onClick={() => applyTemplate(t)}><span className="emoji">{t.emoji}</span><span className="t-ls">{t.name}</span></button>)}
        </div>
      </div>}
      <div className="lad-ed-name">
        <button className="lad-ed-emoji state" onClick={e => ea.open(e)} aria-label="Change icon" data-tip="Change icon"><span className="emoji">{emoji}</span></button>
        <input className={cx('lad-ed-title', tried && !name.trim() && 'bad')} value={name} onChange={e => setName(e.target.value)} placeholder="Name the habit" aria-label="Habit name" autoFocus={!habit} spellCheck />
      </div>
      <div className="ijs-seg lad-ed-kind"><Seg value={kind} onChange={setKind} items={[{ value: 'build', label: 'Build a habit', icon: 'arrowUp' }, { value: 'break', label: 'Break a habit', icon: 'close' }]} /></div>

      <div className="lad-ed-sec">
        <span className="t-ls">Days</span>
        <div className="ijs-days">
          {WEEKDAY_SHORT.map((l, i) => (
            <button key={i} className={cx('ijs-day state', days.includes(i) && 'on')} aria-pressed={days.includes(i)} aria-label={DAY_NAMES[i]}
              onClick={() => setDays(days.includes(i) ? days.filter(x => x !== i) : [...days, i].sort())}>{l}</button>
          ))}
        </div>
        {tried && !days.length && <span className="t-bs c-error">Pick at least one day.</span>}
      </div>

      <div className="lad-ed-sec">
        <span className="row"><span className="t-ls grow">Levels</span><span className="t-bs c-muted tnum">{levels.length} of {MAX_LEVELS}</span></span>
        <span className="t-bs c-muted">{kind === 'break'
          ? 'Level 1 is the loosest limit you can keep on a bad day. The top level is the goal.'
          : 'Level 1 is the 2-minute version you can do on your worst day. The top level is the whole thing.'}</span>
        <div className="lad-ed-levels" data-drop-group="lad-levels" ref={listRef}>
          {levels.map((l, i) => (
            <div key={l.id} className="lad-ed-level" {...drag(l.id)}>
              <span className="ijs-handle" data-drag-handle aria-label="Drag to reorder"><Icon name="drag" size={20} /></span>
              <span className="lad-ed-n tnum" style={{ background: rungColor(i + 1, levels.length), color: rungInk(i + 1, levels.length) }}>{i + 1}</span>
              <span className="lad-ed-fields">
                <input className="lad-ed-lname" value={/^level \d+$/i.test(l.name) ? '' : l.name} placeholder={`Level ${i + 1}`} onChange={e => setLevel(l.id, { name: e.target.value })} aria-label={`Level ${i + 1} name`} spellCheck />
                <input className="lad-ed-detail" value={l.detail} placeholder={i === 0 ? (kind === 'break' ? 'e.g. Under 2 hours' : 'e.g. 500 rope skips') : i === levels.length - 1 && i > 0 ? (kind === 'break' ? 'e.g. Under 20 minutes' : 'e.g. The full workout') : 'What counts'} onChange={e => setLevel(l.id, { detail: e.target.value })} aria-label={`Level ${i + 1}: what counts`} spellCheck />
              </span>
              <IBtn sm icon="trash" label={`Remove level ${i + 1}`} disabled={levels.length <= 1} onClick={() => setLevels(ls => ls.filter(x => x.id !== l.id))} />
            </div>
          ))}
        </div>
        <button className="ijs-addq state" onClick={add} disabled={levels.length >= MAX_LEVELS}><Icon name="add" />{levels.length >= MAX_LEVELS ? '10 levels is the most' : 'Add a harder level'}</button>
      </div>

      <div className="dialog-actions">
        {tried && !name.trim() && <span className="t-bs c-error">Give it a name.</span>}
        <span className="spacer" />
        <Btn kind="text" onClick={onClose}>Cancel</Btn>
        <Btn onClick={save}>{habit ? 'Save' : 'Create ladder'}</Btn>
      </div>
      {ea.isOpen && <EmojiPicker anchor={ea.el} onClose={ea.close} onPick={setEmoji} value={emoji} list={HABIT_EMOJIS} />}
    </Dialog>
  );
}

/** levels were moved or removed: keep each logged day on the same level it was (by id). A removed level falls to the one below it. */
function remapLogs(h: Habit, next: HabitLevel[], logs: HabitLog[], logHabit: (id: string, day: string, level: number | null) => void) {
  const map = new Map<number, number>();
  h.levels.forEach((l, i) => {
    const k = i + 1;
    let to = next.findIndex(x => x.id === l.id) + 1;
    if (!to) {
      // the nearest lower level that still exists
      for (let j = i - 1; j >= 0 && !to; j--) to = next.findIndex(x => x.id === h.levels[j].id) + 1;
      if (!to) to = 1;
    }
    map.set(k, to);
  });
  for (const l of logs) {
    if (l.habitId !== h.id || l.level <= 0) continue;
    const to = map.get(l.level) ?? Math.min(l.level, next.length);
    if (to !== l.level) logHabit(h.id, l.day, to);
  }
}
