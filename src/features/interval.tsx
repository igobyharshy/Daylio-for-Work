// Experimental · Interval journal (the "alarm clock method").
// Every hour (or at set times) Ontrack asks what you did and what's next, to pull you back when you drift.
// - Notification style: a notification (and an in-app prompt while Ontrack is open, on any device).
// - Alarm style (Android app): rings, fills the screen even when locked; strict mode keeps you on the check-in
//   until the required answers are written (see android/.../interval/ for how leaving is prevented).
// Answers are saved as journal entries tagged with the configured tag, one per field, at the check-in time.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../lib/store';
import { ijConfig, type ExtraMode, type IJField, type IntervalJournal } from '../lib/types';
import { fromMin as fromMinutes, ijLatest, ijNext, ijSlots, slotLabel, wordCount } from '../lib/interval';
import { IntervalAlarm, nativeIJ, type IJPermissionKind, type IJPermissions } from '../lib/ijnative';
import { needsReflection } from '../lib/select';
import { checkinTrackers } from '../lib/trackers';
import { isDone, isOverdue, todayISO, uid, WEEKDAY_SHORT } from '../lib/time';
import type { Task } from '../lib/types';
import { Btn, IBtn, MenuList, Popover, Switch, cx } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { TimeInput } from '../ui/pickers';
import { useToast } from '../ui/Toast';
import { CheckinDialog } from './trackers';
import { useDragSort } from './dnd';

const LAST_KEY = 'ot-ij-last';
type Active = { slot: number; style: 'notify' | 'alarm'; strict: boolean; ringing: boolean; preview?: boolean };

/** Mounted once in the app shell: keeps the phone's alarms in step with the settings and shows the check-in. */
export function IntervalJournalHost() {
  const st = useStore();
  const c = ijConfig(st.settings);
  const [active, setActive] = useState<Active | null>(null);
  const native = nativeIJ();
  const answered = useCallback((slot: number) => st.entries.some(e => e.tags.includes(c.tag) && new Date(e.whenAt).getTime() === slot), [st.entries, c.tag]);

  // phone app: hand the schedule to Android (fires with the app closed)
  const sig = JSON.stringify([c.on, c.style, c.strict, c.sound, c.vibrate, ijSlots(c), c.days, c.headline]);
  useEffect(() => {
    if (!native || !st.loaded) return;
    IntervalAlarm.configure({ enabled: c.on, style: c.style, strict: c.strict, sound: c.sound, vibrate: c.vibrate, slots: ijSlots(c), days: c.days, headline: c.headline }).catch(() => {});
  }, [sig, native, st.loaded]); // eslint-disable-line

  // phone app: a check-in that fired (opened from the alarm or notification, or waiting when the app comes back)
  useEffect(() => {
    if (!native) return;
    const take = (p: { slot?: number; style?: 'notify' | 'alarm'; strict?: boolean; ringing?: boolean }) => {
      if (p?.slot) setActive(a => (a && a.slot === p.slot ? a : { slot: p.slot!, style: p.style ?? 'notify', strict: !!p.strict, ringing: !!p.ringing }));
    };
    IntervalAlarm.getPending().then(take).catch(() => {});
    const h = IntervalAlarm.addListener('checkin', take);
    const vis = () => { if (document.visibilityState === 'visible') IntervalAlarm.getPending().then(take).catch(() => {}); };
    document.addEventListener('visibilitychange', vis);
    return () => { h.then(x => x.remove()); document.removeEventListener('visibilitychange', vis); };
  }, [native]);

  // everywhere else (web, desktop app, older phone app): ask in the app when a check-in time passes while it's open
  useEffect(() => {
    if (native || !c.on || !st.loaded) return;
    const tick = () => {
      const t = ijLatest(c); if (!t) return;
      const slot = t.getTime();
      const last = Number(localStorage.getItem(LAST_KEY) || 0);
      if (slot <= last || Date.now() - slot > 45 * 60000 || answered(slot)) return;
      localStorage.setItem(LAST_KEY, String(slot));
      setActive(a => a ?? { slot, style: 'notify', strict: false, ringing: false });
      try { if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') new Notification('Ontrack · ' + c.headline, { body: c.fields[0]?.title ?? 'What did you do this hour?', tag: 'ot-ij' }); } catch { /* ignore */ }
    };
    tick();
    const id = window.setInterval(tick, 20000);
    return () => window.clearInterval(id);
  }, [native, c.on, st.loaded, sig, answered]); // eslint-disable-line

  // answered on another device: close here too (and stop this phone's alarm)
  useEffect(() => {
    if (active && !active.preview && answered(active.slot)) {
      if (native) IntervalAlarm.complete({ slot: active.slot }).catch(() => {});
      setActive(null);
    }
  }, [active, answered, native]);

  // Settings → "Try it now"
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail ?? {};
      if (native && d.real) { IntervalAlarm.testNow({ style: c.style, strict: c.strict, seconds: 5 }).catch(() => {}); return; }
      setActive({ slot: Date.now(), style: d.style ?? c.style, strict: false, ringing: (d.style ?? c.style) === 'alarm', preview: true });
    };
    window.addEventListener('ot-ij-try', h);
    return () => window.removeEventListener('ot-ij-try', h);
  }, [native, c.style, c.strict]);

  if (!active) return null;
  const later = (a: Active) => { setActive(null); if (!native && !a.preview) window.setTimeout(() => setActive(x => x ?? { ...a, ringing: false }), 10 * 60000); };
  return createPortal(<IntervalCheckin a={active} c={c} onDone={() => setActive(null)} onLater={() => later(active)} />, document.body);
}

/** The check-in.
 *  Alarm style: rings until "I'm here". While you write, a bar at the top drains when you stop typing; when it runs
 *  out you're back on the "I'm here" screen. The first two times that's silent; the third time it rings and keeps
 *  ringing until you save. Leaving the app (strict) brings you straight back, silently. */
function IntervalCheckin({ a, c, onDone, onLater }: { a: Active; c: IntervalJournal; onDone: () => void; onLater: () => void }) {
  const st = useStore();
  const toast = useToast();
  const native = nativeIJ() && !a.preview;
  const alarm = a.style === 'alarm';
  const [phase, setPhase] = useState<'ring' | 'form'>(alarm ? 'ring' : 'form');
  const [strikes, setStrikes] = useState(0);
  const loud = strikes >= 3;
  const [vals, setVals] = useState<Record<string, string>>({});
  const [why, setWhy] = useState<Record<string, string>>({});
  const [mistake, setMistake] = useState('');
  const [checkinOpen, setCheckinOpen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const slotDate = new Date(a.slot);
  const today = todayISO();
  const trackers = checkinTrackers(st.settings.trackers);
  const ck = st.checkinFor(today);
  const needCheckin = c.checkin !== 'off' && trackers.length > 0 && !ck?.skipped && trackers.some(t => ck?.values[t.id] == null);
  const over: Task[] = useMemo(() => {
    if (c.overRun === 'off') return [];
    const r = needsReflection(st.tasks);
    const late = st.tasks.filter(t => !isDone(t) && t.dueDate === today && !!t.dueTime && isOverdue(t, st.settings) && t.reflection !== 'done' && !r.includes(t));
    return [...r, ...late].slice(0, 4);
  }, [st.tasks, c.overRun]); // eslint-disable-line
  const lock = a.strict && !a.preview;

  useEffect(() => {
    document.body.classList.add('ij-open');
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !lock) close(); };
    window.addEventListener('keydown', k);
    return () => { document.body.classList.remove('ij-open'); window.removeEventListener('keydown', k); };
  }); // eslint-disable-line

  // ----- inactivity bar (alarm style, while writing) -----
  const idleMs = (window as unknown as { __ijIdleMs?: number }).__ijIdleMs ?? Math.max(15, c.idleSec || 60) * 1000; // __ijIdleMs: UI tests only
  const lastAct = useRef(Date.now());
  const [left, setLeft] = useState(1);
  const poke = () => { lastAct.current = Date.now(); };
  useEffect(() => {
    if (!alarm || phase !== 'form') return;
    lastAct.current = Date.now();
    const id = window.setInterval(() => {
      const f = 1 - (Date.now() - lastAct.current) / idleMs;
      if (f <= 0) {
        const n = strikes + 1;
        setStrikes(n);
        setPhase('ring');
        if (n >= 3) { if (native) IntervalAlarm.ring().catch(() => {}); }
        else try { navigator.vibrate?.([200, 120, 200]); } catch { /* ignore */ }
      } else setLeft(f);
    }, 200);
    return () => window.clearInterval(id);
  }, [alarm, phase, strikes, idleMs, native]);

  const here = () => {
    // the first ring stops when you say you're here; after the third lapse it rings until you're done
    if (!loud && native) IntervalAlarm.stopRinging().catch(() => {});
    setLeft(1); setPhase('form');
  };
  const later = () => { if (native) IntervalAlarm.later({ minutes: 10 }).catch(() => {}); onLater(); };
  const close = () => { if (native) IntervalAlarm.complete({ slot: a.slot }).catch(() => {}); onDone(); };

  // what's still missing, in order, with where to jump
  const missing: { id: string; msg: string }[] = [];
  c.fields.forEach(f => {
    const w = wordCount(vals[f.id] ?? ''), need = f.required ? Math.max(1, f.minWords) : (vals[f.id] ?? '').trim() ? f.minWords : 0;
    if (w < need) missing.push({ id: 'f-' + f.id, msg: w === 0 ? `Write something for “${f.title}”` : `${need - w} more word${need - w > 1 ? 's' : ''} for “${f.title}”` });
  });
  if (c.overRun === 'must') over.forEach(t => { if (wordCount(why[t.id] ?? '') < 3) missing.push({ id: 'o-' + t.id, msg: `Say why “${t.title}” ran over` }); });
  if (c.mistake === 'must' && wordCount(mistake) < 3) missing.push({ id: 'mistake', msg: 'Write down the mistake' });
  if (c.checkin === 'must' && needCheckin) missing.push({ id: 'checkin', msg: 'Do today’s check-in first' });

  const save = () => {
    if (missing.length) {
      const m = missing[0];
      toast.show(m.msg, { icon: 'info', duration: 2600 });
      setFlash(m.id); setTimeout(() => setFlash(null), 900);
      const el = document.getElementById('ij-' + m.id);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      (el?.querySelector('textarea, button') as HTMLElement | null)?.focus();
      poke();
      return;
    }
    if (!a.preview) {
      const whenAt = new Date(a.slot).toISOString();
      c.fields.forEach(f => { const v = (vals[f.id] ?? '').trim(); if (v) st.addEntry({ body: `${f.title}\n${v}`, tags: [c.tag], whenAt }); });
      over.forEach(t => {
        const v = (why[t.id] ?? '').trim(); if (!v) return;
        const tag = st.settings.journalDefaults.overEstimate;
        st.addEntry({ body: v, tags: tag ? [tag] : [], taskIds: [t.id], whenAt });
        st.updateTask(t.id, { reflection: 'done', snoozeUntil: null });
      });
      if (mistake.trim()) st.addEntry({ body: mistake.trim(), tags: st.settings.journalTags.includes('Mistake') ? ['Mistake'] : [], whenAt });
      if (native) IntervalAlarm.complete({ slot: a.slot }).catch(() => {});
      localStorage.setItem(LAST_KEY, String(a.slot));
    }
    toast.show(a.preview ? 'That’s how it looks. Nothing was saved.' : 'Saved to your journal. Back to it.', { icon: 'checkCircle', duration: 3000 });
    onDone();
  };

  if (phase === 'ring') return (
    <div className={cx('ij ij-ring', strikes > 0 && !loud && 'quiet')} role="alertdialog" aria-label={c.headline}>
      <div className="ij-ring-pulse"><Icon name="alarmOn" size={56} /></div>
      <span className="ij-time tnum">{slotLabel(slotDate)}</span>
      <span className="t-hs" style={{ textAlign: 'center' }}>{strikes === 0 ? c.headline : loud ? 'Ringing until you’re done' : 'Still with me?'}</span>
      <span className="t-bl c-muted" style={{ textAlign: 'center', maxWidth: 340 }}>
        {strikes === 0 ? c.fields[0]?.title : loud ? 'You stopped writing three times. It keeps ringing while you write, and stops when you save.' : `You stopped writing. ${3 - strikes === 1 ? 'Next time' : 'If it happens twice more'}, it rings until you’re done.`}
      </span>
      <button className="ij-here state" onClick={here}>{strikes === 0 ? 'I’m here' : 'Back to writing'}</button>
      {!lock && strikes === 0 && <Btn kind="text" onClick={later}>Remind me in 10 minutes</Btn>}
      {a.preview && <span className="t-bs c-muted">Preview · nothing rings here</span>}
    </div>
  );
  return (
    <div className="ij" role="dialog" aria-label={c.headline} onKeyDown={poke} onInput={poke} onPointerDown={poke}>
      {alarm && <div className="ij-idle" aria-hidden><i style={{ width: `${left * 100}%` }} className={cx(left < 0.3 && 'low')} /></div>}
      <div className="ij-form">
        <header className="ij-head">
          <div className="col grow" style={{ minWidth: 0 }}>
            <span className="t-ls c-muted">{slotLabel(slotDate)} check-in{a.preview ? ' · preview' : ''}</span>
            <h1 className="t-hs">{c.headline}</h1>
          </div>
          {!lock && !a.preview && <Btn kind="text" onClick={later}>In 10 min</Btn>}
          {!lock && <IBtn icon="close" label={a.preview ? 'Close preview' : 'Skip this one'} onClick={close} />}
        </header>
        {loud && <div className="ij-loud t-bm"><Icon name="alarmOn" size={18} />Ringing until you save.</div>}

        {c.fields.map((f, i) => {
          const w = wordCount(vals[f.id] ?? '');
          return (
            <label key={f.id} id={'ij-f-' + f.id} className={cx('ij-q', flash === 'f-' + f.id && 'flash')}>
              <span className="ij-qtitle t-tm">{f.title}{!f.required && <span className="t-bs c-muted"> · optional</span>}</span>
              <textarea rows={3} autoFocus={i === 0} value={vals[f.id] ?? ''} placeholder={f.prompt || 'Write here'} spellCheck
                onChange={e => setVals(v => ({ ...v, [f.id]: e.target.value }))} />
              {f.minWords > 0 && <span className={cx('ij-count t-bs tnum', w >= f.minWords && 'met')}>{w >= f.minWords ? <Icon name="check" size={14} /> : null}{w} / {f.minWords} words</span>}
            </label>
          );
        })}

        {(over.length > 0 || c.mistake !== 'off' || needCheckin) && <div className="ij-sep t-ls c-muted">{c.overRun === 'must' || c.mistake === 'must' || c.checkin === 'must' ? 'Also needed' : 'Also, if you like'}</div>}
        {over.map(t => (
          <label key={t.id} id={'ij-o-' + t.id} className={cx('ij-q sm', flash === 'o-' + t.id && 'flash')}>
            <span className="ij-qtitle t-ts"><Icon name="warn" size={16} style={{ color: 'var(--tertiary)' }} />Why did “{t.title}” run over?</span>
            <textarea rows={2} value={why[t.id] ?? ''} placeholder="What happened?" onChange={e => setWhy(v => ({ ...v, [t.id]: e.target.value }))} />
          </label>
        ))}
        {c.mistake !== 'off' && (
          <label id="ij-mistake" className={cx('ij-q sm', flash === 'mistake' && 'flash')}>
            <span className="ij-qtitle t-ts">A mistake to learn from{c.mistake !== 'must' && <span className="t-bs c-muted"> · optional</span>}</span>
            <textarea rows={2} value={mistake} placeholder="Wasted 30 minutes on YouTube before starting…" onChange={e => setMistake(e.target.value)} />
          </label>
        )}
        {needCheckin && (
          <div id="ij-checkin" className={cx('ij-row', flash === 'checkin' && 'flash')}>
            <Icon name="sun" style={{ color: 'var(--primary)' }} />
            <span className="col grow"><span className="t-ts">Today’s check-in</span><span className="t-bs c-muted">{c.checkin === 'must' ? 'Needed before you save' : 'Not done yet · 10 seconds'}</span></span>
            <Btn kind="tonal" onClick={() => setCheckinOpen(true)}>Do it</Btn>
          </div>
        )}
        <div className="ij-foot">
          <button className={cx('ij-save state', missing.length > 0 && 'wait')} aria-disabled={!!missing.length} onClick={save}>Save</button>
        </div>
      </div>
      {checkinOpen && <CheckinDialog onClose={() => setCheckinOpen(false)} />}
    </div>
  );
}

// ---------- Settings · Experimental ----------
const REPEAT = [{ v: 30, t: 'Every 30 minutes' }, { v: 60, t: 'Every hour' }, { v: 120, t: 'Every 2 hours' }, { v: 180, t: 'Every 3 hours' }, { v: 0, t: 'At set times' }];
const MODES: { v: ExtraMode; t: string; sub: string }[] = [{ v: 'off', t: 'Don’t ask', sub: '' }, { v: 'ask', t: 'Ask', sub: 'You can leave it empty' }, { v: 'must', t: 'Required', sub: 'Needed before you can save' }];
const IDLE = [{ v: 30, t: '30 seconds' }, { v: 60, t: '1 minute' }, { v: 120, t: '2 minutes' }, { v: 300, t: '5 minutes' }];

/** a compact dropdown: the button shows the choice, the menu lists them */
function Select<T extends string | number>({ value, items, onChange, label }: { value: T; items: { v: T; t: string; sub?: string }[]; onChange: (v: T) => void; label: string }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const cur = items.find(i => i.v === value) ?? items[0];
  return (
    <>
      <button type="button" className="ij-select state" aria-label={`${label}: ${cur.t}`} aria-haspopup="menu" onClick={e => setEl(e.currentTarget)}>
        <span className="grow">{cur.t}</span><Icon name="chevDown" size={18} />
      </button>
      {el && (
        <Popover anchor={el} onClose={() => setEl(null)}>
          <MenuList width={Math.max(220, el.offsetWidth)} onClose={() => setEl(null)} items={items.map(i => ({ t: i.t, sub: i.sub || undefined, sel: i.v === value, onClick: () => onChange(i.v) }))} />
        </Popover>
      )}
    </>
  );
}

function Group({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="ij-group">
      <div className="ij-gtext"><span className="t-ts">{title}</span>{sub && <span className="t-bs c-muted">{sub}</span>}</div>
      <div className="ij-gbody">{children}</div>
    </div>
  );
}
function Line({ label, children, sub }: { label: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="ij-line">
      <div className="ij-ltext"><span className="t-bl">{label}</span>{sub && <span className="t-bs c-muted">{sub}</span>}</div>
      <div className="ij-lctl">{children}</div>
    </div>
  );
}
const hm = (t: string) => slotLabel(new Date(`2000-01-01T${t}`));

export function ExperimentalSettings() {
  const st = useStore();
  const c = ijConfig(st.settings);
  const set = (p: Partial<IntervalJournal>) => st.updateSettings({ experimental: { ...(st.settings.experimental ?? {}), intervalJournal: { ...(st.settings.experimental?.intervalJournal ?? {}), ...p } } });
  const native = nativeIJ();
  const slots = ijSlots(c);
  const next = c.on ? ijNext(c, new Date(), 1)[0] : null;
  const drag = useDragSort((id, _g, before) => {
    const f = c.fields.find(x => x.id === id); if (!f) return;
    const rest = c.fields.filter(x => x.id !== id);
    const at = before ? rest.findIndex(x => x.id === before) : rest.length;
    rest.splice(at < 0 ? rest.length : at, 0, f);
    set({ fields: rest });
  });
  const setField = (id: string, p: Partial<IJField>) => set({ fields: c.fields.map(f => (f.id === id ? { ...f, ...p } : f)) });
  const sortedTimes = c.times.slice().sort();
  const addTime = () => {
    const last = sortedTimes[sortedTimes.length - 1];
    let m = last ? (Number(last.slice(0, 2)) + 1) * 60 + Number(last.slice(3)) : 9 * 60;
    if (m >= 24 * 60) m = 9 * 60;
    let t = fromMinutes(m);
    while (c.times.includes(t)) { m = (m + 15) % 1440; t = fromMinutes(m); }
    set({ times: [...c.times, t] });
  };
  const turnStrict = (v: boolean) => {
    set({ strict: v });
    // strict needs "Display over other apps" to bring the check-in back: ask right away
    if (v && native) IntervalAlarm.permissions().then(p => { if (!p.overlay) IntervalAlarm.openPermission({ kind: 'overlay' }); }).catch(() => {});
  };
  return (
    <div className="ij-set">
      <span className="exp-note t-bs c-muted"><Icon name="science" size={16} />Experimental features go beyond tracking time. They stay off unless you turn them on, so friends you share Ontrack with won’t see them.</span>
      <section className="set-card ij-card">
        <div className="ij-top">
          <span className="ij-ic"><Icon name="alarmOn" /></span>
          <div className="col gap-4 grow" style={{ minWidth: 0 }}>
            <span className="t-tm">Interval journal</span>
            <span className="t-bm c-muted">The alarm clock method. At set times through the day, write what you did and what you’ll do next. It pulls you back when an hour slips into YouTube.</span>
          </div>
          <Switch on={c.on} onChange={v => { if (v) try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch { /* ignore */ } set({ on: v }); }} label="Interval journal" />
        </div>
        {c.on && <>
          <Group title="When" sub={next ? `Next check-in: ${next.toDateString() === new Date().toDateString() ? 'today' : next.toLocaleDateString(undefined, { weekday: 'long' })} at ${slotLabel(next)}` : 'No check-ins with these settings yet.'}>
            <Line label="Repeat">
              <Select label="Repeat" value={REPEAT.some(r => r.v === c.every) ? c.every : 60} items={REPEAT} onChange={v => set({ every: v })} />
            </Line>
            {c.every > 0 ? (
              <Line label="Between" sub="Check-ins follow the start time: start at 8:15 and you get 8:15, 9:15, 10:15…">
                <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                  <TimeInput value={c.from} onChange={v => set({ from: v })} label="Start" />
                  <span className="t-bm c-muted">and</span>
                  <TimeInput value={c.to} onChange={v => set({ to: v })} label="End" />
                </div>
              </Line>
            ) : (
              <Line label="Times">
                <div className="ij-times">
                  {sortedTimes.map(t => (
                    <span key={t} className="ij-time-chip">
                      <TimeInput value={t} onChange={v => set({ times: c.times.map(x => (x === t ? v : x)) })} label={`Check-in at ${hm(t)}`} />
                      <IBtn sm icon="close" label={`Remove ${hm(t)}`} onClick={() => set({ times: c.times.filter(x => x !== t) })} />
                    </span>
                  ))}
                  <Btn kind="tonal" icon="add" onClick={addTime}>Add a time</Btn>
                </div>
              </Line>
            )}
            <Line label="Days">
              <div className="row gap-6">
                {WEEKDAY_SHORT.map((l, i) => (
                  <button key={i} className={cx('wd-btn state', c.days.includes(i) && 'on')} aria-pressed={c.days.includes(i)}
                    aria-label={['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][i]}
                    onClick={() => set({ days: c.days.includes(i) ? c.days.filter(x => x !== i) : [...c.days, i].sort() })}>{l}</button>
                ))}
              </div>
            </Line>
            {c.every > 0 && slots.length > 0 && (
              <div className="ij-preview">
                <span className="t-ls c-muted">{slots.length} check-in{slots.length > 1 ? 's' : ''} a day</span>
                <div className="ij-pchips">{slots.map(m => <span key={m} className="t-bs tnum">{hm(fromMinutes(m))}</span>)}</div>
              </div>
            )}
          </Group>

          <Group title="How it gets you" sub={c.style === 'alarm' ? 'Rings and opens on top of everything, even the lock screen.' : 'A quiet nudge you can tap.'}>
            <div className="ij-styles" role="radiogroup" aria-label="How it gets you">
              {([['notify', 'bell', 'Notification', 'A notification at each time. On your computer, Ontrack asks right there.'],
                ['alarm', 'alarmOn', 'Alarm', native ? 'Rings and fills the screen until you’ve written it.' : 'Rings and fills the screen. Needs the Android app; elsewhere it asks in the app.']] as const).map(([v, ic, t, d]) => (
                <button key={v} role="radio" aria-checked={c.style === v} className={cx('ij-style state', c.style === v && 'on')} onClick={() => set({ style: v })}>
                  <Icon name={ic} /><span className="t-ts">{t}</span><span className="t-bs c-muted">{d}</span>
                  {c.style === v && <Icon name="checkCircle" size={20} className="ij-style-check" />}
                </button>
              ))}
            </div>
            {c.style === 'alarm' && <div className="ij-rows">
              <Line label="Keep me on it until I’m done" sub="No skipping or snoozing. Leaving brings you straight back.">
                <Switch on={c.strict} onChange={turnStrict} label="Keep me on it until I’m done" />
              </Line>
              <Line label="When I stop writing" sub="A bar drains at the top. When it runs out you’re back on the alarm screen; the third time it rings until you save.">
                <Select label="When I stop writing" value={IDLE.some(x => x.v === c.idleSec) ? c.idleSec : 60} items={IDLE} onChange={v => set({ idleSec: v })} />
              </Line>
              <Line label="Sound"><Switch on={c.sound} onChange={v => set({ sound: v })} label="Sound" /></Line>
              <Line label="Vibrate"><Switch on={c.vibrate} onChange={v => set({ vibrate: v })} label="Vibrate" /></Line>
              {native && <PermissionList strict={c.strict} />}
            </div>}
          </Group>

          <Group title="Questions" sub={`Each answer is saved to your journal as its own entry, tagged “${c.tag}”. Drag to reorder.`}>
            <div className="ij-qhead t-ls c-muted" aria-hidden><span /><span>Question</span><span>Minimum</span><span>Required</span><span /></div>
            <div className="ij-qs" data-drop-group="ij-fields">
              {c.fields.map(f => (
                <div key={f.id} className="ij-qrow" {...drag(f.id)}>
                  <span className="rf-handle" data-drag-handle aria-label="Drag to reorder"><Icon name="drag" size={20} /></span>
                  <input className="ij-input" value={f.title} onChange={e => setField(f.id, { title: e.target.value })} aria-label="Question" placeholder="Type a question" />
                  <span className="ij-words"><input className="ij-input num tnum" type="number" min={0} max={500} value={f.minWords}
                    onChange={e => setField(f.id, { minWords: Math.max(0, Math.min(500, Number(e.target.value) || 0)) })} aria-label="Minimum words" /><span className="t-bs c-muted">words</span></span>
                  <span className="ij-req"><Switch on={f.required} onChange={v => setField(f.id, { required: v })} label="Required" /><span className="t-bs c-muted ij-req-l">Required</span></span>
                  <IBtn icon="trash" label="Remove question" disabled={c.fields.length <= 1} onClick={() => set({ fields: c.fields.filter(x => x.id !== f.id) })} />
                </div>
              ))}
            </div>
            <div><Btn kind="text" icon="add" onClick={() => set({ fields: [...c.fields, { id: uid(), title: '', prompt: '', minWords: 0, required: false }] })}>Add a question</Btn></div>
          </Group>

          <Group title="Also ask" sub="Things worth catching while you’re there.">
            <Line label="Today’s check-in" sub="Only if you haven’t done it yet"><Select label="Today’s check-in" value={c.checkin} items={MODES} onChange={v => set({ checkin: v })} /></Line>
            <Line label="Tasks that ran over" sub="Over the estimate, or past a due time"><Select label="Tasks that ran over" value={c.overRun} items={MODES} onChange={v => set({ overRun: v })} /></Line>
            <Line label="A mistake to learn from"><Select label="A mistake to learn from" value={c.mistake} items={MODES} onChange={v => set({ mistake: v })} /></Line>
          </Group>

          <div className="ij-try">
            <Btn kind="tonal" icon="play" onClick={() => window.dispatchEvent(new CustomEvent('ot-ij-try', { detail: {} }))}>Preview</Btn>
            {native && <Btn kind="outlined" icon="alarmOn" onClick={() => window.dispatchEvent(new CustomEvent('ot-ij-try', { detail: { real: true } }))}>Try the real one in 5 seconds</Btn>}
          </div>
        </>}
      </section>
    </div>
  );
}

/** Android: what the alarm needs, with a button for each missing one */
function PermissionList({ strict }: { strict: boolean }) {
  const [p, setP] = useState<IJPermissions | null>(null);
  const load = () => IntervalAlarm.permissions().then(setP).catch(() => setP(null));
  useEffect(() => { load(); const v = () => document.visibilityState === 'visible' && load(); document.addEventListener('visibilitychange', v); return () => document.removeEventListener('visibilitychange', v); }, []);
  if (!p) return null;
  const items: { k: IJPermissionKind; label: string; why: string; need: boolean }[] = [
    { k: 'notifications', label: 'Notifications', why: 'To show the check-in', need: true },
    { k: 'exactAlarm', label: 'Alarms & reminders', why: 'To ring on the minute', need: true },
    { k: 'fullScreen', label: 'Full-screen alerts', why: 'To open over the lock screen', need: true },
    { k: 'overlay', label: 'Display over other apps', why: 'To bring the check-in back if you leave', need: strict },
    { k: 'battery', label: 'No battery limits', why: 'So Android doesn’t silence it', need: true },
  ];
  const missing = items.filter(i => i.need && !p[i.k]);
  return (
    <div className="exp-perms">
      <span className="t-ls c-muted">{missing.length ? `${missing.length} permission${missing.length > 1 ? 's' : ''} needed` : 'Everything the alarm needs is allowed'}</span>
      {items.filter(i => i.need).map(i => (
        <div key={i.k} className="row gap-10 exp-perm">
          <Icon name={p[i.k] ? 'checkCircle' : 'warn'} size={20} style={{ color: p[i.k] ? 'var(--success)' : 'var(--warning)' }} />
          <span className="col grow"><span className="t-bm">{i.label}</span><span className="t-bs c-muted">{i.why}</span></span>
          {!p[i.k] && <Btn kind="tonal" onClick={() => IntervalAlarm.openPermission({ kind: i.k }).then(() => setTimeout(load, 800)).catch(() => {})}>Allow</Btn>}
        </div>
      ))}
    </div>
  );
}

