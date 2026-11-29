// Experimental · the alarm clock method (once called the interval journal).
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
import type { TrackerValue, TrackerValues } from '../lib/trackers';
import { isFor, skipLabel, isSimple, logMap, levelName } from '../lib/habits';
import { isDone, isOverdue, todayISO, uid, WEEKDAY_SHORT } from '../lib/time';
import type { Task } from '../lib/types';
import { Btn, IBtn, MenuList, Popover, Seg, Switch, cx } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { TimeInput } from '../ui/pickers';
import { useToast } from '../ui/Toast';
import { TrackerInput } from './trackers';
import { Rungs, onLabel } from './ladders';
import { Glyph } from '../ui/Glyph';
import { useDragSort } from './dnd';
import { useNavigate } from 'react-router-dom';
import { useIsMobile } from '../lib/native';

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
  const [step, setStep] = useState<'main' | 'checkin' | 'ladders'>('main');
  const [flash, setFlash] = useState<string | null>(null);
  const slotDate = new Date(a.slot);
  const today = todayISO();
  const trackers = checkinTrackers(st.settings.trackers);
  const ck = st.checkinFor(today);
  const needCheckin = c.checkin !== 'off' && trackers.length > 0 && !ck?.skipped && trackers.some(t => ck?.values[t.id] == null);
  const ladderOn = !!st.settings.experimental?.ladders;
  const dueHabits = st.habits.filter(h => !h.archived && isFor(h, today));
  const needLadders = ladderOn && c.ladders !== 'off' && dueHabits.some(h => !st.habitLogs.some(l => l.habitId === h.id && l.day === today));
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
  if (c.ladders === 'must' && needLadders) missing.push({ id: 'ladders', msg: 'Log your ladders first' });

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
  if (step === 'checkin') return <IJCheckinStep onBack={() => setStep('main')} poke={poke} />;
  if (step === 'ladders') return <IJLaddersStep onBack={() => setStep('main')} poke={poke} />;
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

        {(over.length > 0 || c.mistake !== 'off' || needCheckin || needLadders) && <div className="ij-sep t-ls c-muted">{c.overRun === 'must' || c.mistake === 'must' || c.checkin === 'must' || c.ladders === 'must' ? 'Also needed' : 'Also, if you like'}</div>}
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
            <Btn kind="tonal" onClick={() => setStep('checkin')}>Do it</Btn>
          </div>
        )}
        {needLadders && (
          <div id="ij-ladders" className={cx('ij-row', flash === 'ladders' && 'flash')}>
            <Icon name="ladder" style={{ color: 'var(--primary)' }} />
            <span className="col grow"><span className="t-ts">Ladders</span><span className="t-bs c-muted">{c.ladders === 'must' ? 'Needed before you save' : `${dueHabits.filter(h => !st.habitLogs.some(l => l.habitId === h.id && l.day === today)).length} not logged yet`}</span></span>
            <Btn kind="tonal" onClick={() => setStep('ladders')}>Do it</Btn>
          </div>
        )}
        <div className="ij-foot">
          <button className={cx('ij-save state', missing.length > 0 && 'wait')} aria-disabled={!!missing.length} onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}

/** Check-in inside the alarm flow: its own screen with a back button, then you're back on the questions. */
function IJCheckinStep({ onBack, poke }: { onBack: () => void; poke: () => void }) {
  const st = useStore();
  const toast = useToast();
  const day = todayISO();
  const trackers = checkinTrackers(st.settings.trackers);
  const [values, setValues] = useState<TrackerValues>(st.checkinFor(day)?.values ?? {});
  const set = (id: string, v: TrackerValue | undefined) => { poke(); setValues(x => { const n = { ...x }; if (v == null) delete n[id]; else n[id] = v; return n; }); };
  return (
    <div className="ij" role="dialog" aria-label="Today’s check-in" onKeyDown={poke} onInput={poke} onPointerDown={poke}>
      <div className="ij-form">
        <header className="ij-head">
          <IBtn icon="back" label="Back" onClick={onBack} />
          <div className="col grow" style={{ minWidth: 0 }}><h1 className="t-hs">Today’s check-in</h1></div>
        </header>
        {trackers.map(t => (
          <div key={t.id} className="ij-step-card">
            <div className="row gap-8"><Icon name={t.icon} size={18} style={{ color: 'var(--on-surface-variant)' }} /><span className="t-ts grow">{t.question || t.name}</span></div>
            <TrackerInput t={t} value={values[t.id]} onChange={v => set(t.id, v)} size="lg" />
          </div>
        ))}
        <div className="ij-foot ij-foot-2">
          <Btn kind="text" onClick={() => { st.skipCheckin(day); onBack(); }}>Skip today</Btn>
          <button className="ij-save state" onClick={() => { st.saveCheckin(day, values); toast.show('Check-in saved', { icon: 'checkCircle', duration: 2000 }); onBack(); }}>Save</button>
        </div>
      </div>
    </div>
  );
}

/** Ladders inside the alarm flow: tap the level you reached for each habit (saved as you tap), then go back. */
function IJLaddersStep({ onBack, poke }: { onBack: () => void; poke: () => void }) {
  const st = useStore();
  const day = todayISO();
  const due = st.habits.filter(h => !h.archived && isFor(h, day)).sort((a, b) => a.sort - b.sort);
  return (
    <div className="ij" role="dialog" aria-label="Ladders" onKeyDown={poke} onInput={poke} onPointerDown={poke}>
      <div className="ij-form">
        <header className="ij-head">
          <IBtn icon="back" label="Back" onClick={onBack} />
          <div className="col grow" style={{ minWidth: 0 }}><h1 className="t-hs">Ladders</h1><span className="t-bs c-muted">Tap the level you reached today. It saves as you tap.</span></div>
        </header>
        {!due.length && <span className="t-bm c-muted">Nothing is due today.</span>}
        {due.map(h => {
          const log = logMap(st.habitLogs, h.id).get(day);
          const simple = isSimple(h);
          const set = (k: number | null) => { poke(); st.logHabit(h.id, day, k); };
          return (
            <div key={h.id} className="ij-step-card">
              <div className="row gap-8"><Glyph v={h.emoji} style={{ fontSize: 20 }} /><span className="t-tm grow">{h.name}</span>
                {log && <span className={cx('t-bs', log.level <= 0 ? 'c-error' : 'c-muted')}>{log.level <= 0 ? skipLabel(h) : simple ? 'Done' : levelName(h, log.level)}</span>}</div>
              {simple
                ? <button className={cx('lad-on state', log && log.level > 0 && 'on')} aria-pressed={!!log && log.level > 0} onClick={() => set(log && log.level > 0 ? null : 1)}>
                    <Icon name={log && log.level > 0 ? 'checkCircle' : 'circle'} size={22} />{onLabel(h, !!log && log.level > 0)}
                  </button>
                : <>
                    <Rungs h={h} value={log?.level} onPick={k => set(log?.level === k ? null : k)} />
                    <div className="row"><button className={cx('lad-skip state t-ls', log && log.level <= 0 && 'on')} aria-pressed={!!log && log.level <= 0} onClick={() => set(log && log.level <= 0 ? null : 0)}><Icon name="close" size={16} /><span className="ellipsis">{skipLabel(h)}</span></button></div>
                  </>}
            </div>
          );
        })}
        <div className="ij-foot"><button className="ij-save state" onClick={onBack}>Done</button></div>
      </div>
    </div>
  );
}

// ---------- Settings · Experimental ----------
const REPEAT = [{ v: 30, t: 'Every 30 minutes' }, { v: 60, t: 'Every hour' }, { v: 120, t: 'Every 2 hours' }, { v: 180, t: 'Every 3 hours' }, { v: 0, t: 'At set times' }];
const MODES: { value: ExtraMode; label: string }[] = [{ value: 'off', label: 'Off' }, { value: 'ask', label: 'Ask' }, { value: 'must', label: 'Required' }];
const IDLE: { value: string; label: string }[] = [{ value: '30', label: '30 s' }, { value: '60', label: '1 min' }, { value: '120', label: '2 min' }, { value: '300', label: '5 min' }];
const hm = (t: string) => slotLabel(new Date(`2000-01-01T${t}`));
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** a small dropdown that opens right under its button (also on phones: no sheet for four choices) */
function Select<T extends string | number>({ value, items, onChange, label }: { value: T; items: { v: T; t: string }[]; onChange: (v: T) => void; label: string }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const cur = items.find(i => i.v === value) ?? items[0];
  return (
    <>
      <button type="button" className="ij-select state" aria-label={`${label}: ${cur.t}`} aria-haspopup="menu" aria-expanded={!!el} onClick={e => setEl(el ? null : e.currentTarget)}>
        <span className="grow">{cur.t}</span><Icon name="chevDown" size={20} />
      </button>
      {el && (
        <Popover anchor={el} onClose={() => setEl(null)} sheet={false}>
          <MenuList width={el.offsetWidth} onClose={() => setEl(null)} items={items.map(i => ({ t: i.t, sel: i.v === value, onClick: () => onChange(i.v) }))} />
        </Popover>
      )}
    </>
  );
}

/** a section: title (and a line under it), then its rows */
function Section({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="ijs-sec">
      <header><h3 className="t-tl ijs-sec-t">{title}</h3>{sub && <p className="t-bs c-muted">{sub}</p>}</header>
      <div className="ijs-body">{children}</div>
    </section>
  );
}
/** label (+ explanation) with a switch on the right */
function SwitchRow({ label, sub, on, onChange }: { label: string; sub?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="ijs-row">
      <span className="ijs-text"><span className="t-bl">{label}</span>{sub && <span className="t-bs c-muted">{sub}</span>}</span>
      <Switch on={on} onChange={onChange} label={label} />
    </label>
  );
}
/** label (+ explanation) above a control that takes the full width */
function Field({ label, sub, children }: { label: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="ijs-field">
      <span className="ijs-text"><span className="t-bl">{label}</span>{sub && <span className="t-bs c-muted">{sub}</span>}</span>
      <div className="ijs-ctl">{children}</div>
    </div>
  );
}

export function ExperimentalSettings() {
  const st = useStore();
  const c = ijConfig(st.settings);
  const set = (p: Partial<IntervalJournal>) => st.updateSettings(s => ({ experimental: { ...(s.experimental ?? {}), intervalJournal: { ...(s.experimental?.intervalJournal ?? {}), ...p } } }));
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
  // "Test the alarm": count down so you know it's coming
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!count) return;
    const id = window.setTimeout(() => {
      if (count === 1) { setCount(0); if (!native) window.dispatchEvent(new CustomEvent('ot-ij-try', { detail: { style: c.style } })); }
      else setCount(count - 1);
    }, 1000);
    return () => window.clearTimeout(id);
  }, [count, native, c.style]);
  const test = () => {
    if (count) return;
    if (native) window.dispatchEvent(new CustomEvent('ot-ij-try', { detail: { real: true } }));
    setCount(5);
  };
  const span = slots.length ? `${hm(fromMinutes(slots[0]))}${slots.length > 1 ? `, ${hm(fromMinutes(slots[1]))}` : ''}${slots.length > 2 ? ` … ${hm(fromMinutes(slots[slots.length - 1]))}` : ''}` : '';
  const ordinal = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];

  return (
    <div className="ijs">
      <p className="ijs-note t-bs c-muted"><Icon name="science" size={16} />Experimental features go beyond tracking time. They stay off unless you turn them on, so friends you share Ontrack with won’t see them.</p>
      <div className="set-card ijs-card">
        <label className="ijs-hero">
          <span className="ijs-ic"><Icon name="alarmOn" /></span>
          <span className="ijs-text"><span className="t-tm">Alarm clock method</span><span className="t-bm c-muted">At set times through the day, write what you did and what you’ll do next. It pulls you back when an hour slips away.</span></span>
          <Switch on={c.on} onChange={v => { if (v) try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch { /* ignore */ } set({ on: v }); }} label="Alarm clock method" />
        </label>

        {c.on && <>
          <Section title="When" sub={next ? `Next check-in ${next.toDateString() === new Date().toDateString() ? 'today' : next.toLocaleDateString(undefined, { weekday: 'long' })} at ${slotLabel(next)}` : 'No check-ins with these settings.'}>
            <Field label="Repeat"><Select label="Repeat" value={REPEAT.some(r => r.v === c.every) ? c.every : 60} items={REPEAT} onChange={v => set({ every: v })} /></Field>
            {c.every > 0 ? (
              <Field label="From" sub={slots.length ? `${span} · ${slots.length} a day` : undefined}>
                <div className="ijs-range">
                  <TimeInput value={c.from} onChange={v => set({ from: v })} label="Start" />
                  <span className="t-bm c-muted">to</span>
                  <TimeInput value={c.to} onChange={v => set({ to: v })} label="End" />
                </div>
              </Field>
            ) : (
              <Field label="Times" sub="Tap a time to change it.">
                <div className="ijs-times">
                  {sortedTimes.map(t => (
                    <span key={t} className="ijs-time">
                      <TimeInput value={t} onChange={v => set({ times: c.times.map(x => (x === t ? v : x)) })} label={`Check-in at ${hm(t)}`} />
                      <IBtn sm icon="close" label={`Remove ${hm(t)}`} onClick={() => set({ times: c.times.filter(x => x !== t) })} />
                    </span>
                  ))}
                  <button className="ijs-add state" onClick={addTime}><Icon name="add" size={18} />Add</button>
                </div>
              </Field>
            )}
            <Field label="Days">
              <div className="ijs-days">
                {WEEKDAY_SHORT.map((l, i) => (
                  <button key={i} className={cx('ijs-day state', c.days.includes(i) && 'on')} aria-pressed={c.days.includes(i)} aria-label={DAY_NAMES[i]}
                    onClick={() => set({ days: c.days.includes(i) ? c.days.filter(x => x !== i) : [...c.days, i].sort() })}>{l}</button>
                ))}
              </div>
            </Field>
          </Section>

          <Section title="How it gets you">
            <div className="ijs-styles" role="radiogroup" aria-label="How it gets you">
              {([['notify', 'bell', 'Notification', 'A nudge you can tap'], ['alarm', 'alarmOn', 'Alarm', native ? 'Rings, fills the screen' : 'Rings in the Android app']] as const).map(([v, ic, t, d]) => (
                <button key={v} role="radio" aria-checked={c.style === v} className={cx('ijs-style state', c.style === v && 'on')} onClick={() => set({ style: v })}>
                  <Icon name={ic} /><span className="t-ls">{t}</span><span className="t-bs c-muted">{d}</span>
                </button>
              ))}
            </div>
            {c.style === 'alarm' && <>
              <SwitchRow label="Keep me on it until I’m done" sub="No skipping or snoozing. Leaving brings you straight back." on={c.strict} onChange={turnStrict} />
              <Field label="When I stop writing" sub="The bar at the top runs out, you’re back on the alarm screen. The third time it rings until you save.">
                <div className="ijs-seg"><Seg value={String(IDLE.some(x => Number(x.value) === c.idleSec) ? c.idleSec : 60)} onChange={v => set({ idleSec: Number(v) })} items={IDLE} /></div>
              </Field>
              <SwitchRow label="Sound" on={c.sound} onChange={v => set({ sound: v })} />
              <SwitchRow label="Vibrate" on={c.vibrate} onChange={v => set({ vibrate: v })} />
              {native && <PermissionList strict={c.strict} />}
            </>}
          </Section>

          <Section title="Questions" sub={`Each answer goes to your journal as its own entry, tagged “${c.tag}”.`}>
            <div className="ijs-qs" data-drop-group="ij-fields">
              {c.fields.map((f, i) => (
                <div key={f.id} className="ijs-q" {...drag(f.id)}>
                  <div className="ijs-qhead">
                    <span className="ijs-handle" data-drag-handle aria-label="Drag to reorder"><Icon name="drag" size={20} /></span>
                    <span className="t-ls c-muted grow">{ordinal[i] ?? `Question ${i + 1}`} question</span>
                    <IBtn sm icon="trash" label="Remove question" disabled={c.fields.length <= 1} onClick={() => set({ fields: c.fields.filter(x => x.id !== f.id) })} />
                  </div>
                  <textarea className="ijs-qtext" rows={1} value={f.title} placeholder="Type the question" aria-label="Question"
                    onChange={e => setField(f.id, { title: e.target.value.replace(/\n/g, ' ') })}
                    ref={el => { if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; } }} />
                  <div className="ijs-qfoot">
                    <span className="ijs-stepper" role="group" aria-label="Minimum words">
                      <IBtn sm icon="remove" label="Fewer words" disabled={f.minWords <= 0} onClick={() => setField(f.id, { minWords: Math.max(0, f.minWords - 5) })} />
                      <span className="t-bm tnum">{f.minWords ? `${f.minWords} words` : 'Any length'}</span>
                      <IBtn sm icon="add" label="More words" onClick={() => setField(f.id, { minWords: Math.min(500, f.minWords + 5) })} />
                    </span>
                    <label className="ijs-req t-bm"><Switch on={f.required} onChange={v => setField(f.id, { required: v })} label="Required" />Required</label>
                  </div>
                </div>
              ))}
            </div>
            <button className="ijs-addq state" onClick={() => set({ fields: [...c.fields, { id: uid(), title: '', prompt: '', minWords: 0, required: false }] })}><Icon name="add" />Add a question</button>
          </Section>

          <Section title="Also ask in the check-in" sub="Each one only shows up when it applies. Required means you can’t save without it.">
            <Field label="Today’s check-in" sub="If you haven’t done it yet"><div className="ijs-seg"><Seg value={c.checkin} items={MODES} onChange={v => set({ checkin: v })} /></div></Field>
            <Field label="Tasks that ran over" sub="Over the estimate, or past a due time"><div className="ijs-seg"><Seg value={c.overRun} items={MODES} onChange={v => set({ overRun: v })} /></div></Field>
            <Field label="A mistake to learn from"><div className="ijs-seg"><Seg value={c.mistake} items={MODES} onChange={v => set({ mistake: v })} /></div></Field>
            {!!st.settings.experimental?.ladders && <Field label="Ladders" sub="Habits you haven’t logged today"><div className="ijs-seg"><Seg value={c.ladders} items={MODES} onChange={v => set({ ladders: v })} /></div></Field>}
          </Section>

          <div className="ijs-try">
            <Btn kind="tonal" icon="play" onClick={() => window.dispatchEvent(new CustomEvent('ot-ij-try', { detail: {} }))}>Preview</Btn>
            <button className={cx('ijs-test state', count > 0 && 'counting')} onClick={test} aria-live="polite">
              {count > 0 ? <><span className="ijs-count tnum">{count}</span>{native ? 'Ringing in…' : 'Opening in…'}</> : <><Icon name="alarmOn" size={18} />{native ? 'Test the real alarm' : 'Test it'}</>}
            </button>
          </div>
        </>}
      </div>
      <LaddersCard />
      {count > 0 && <div className="ijs-countdown" aria-hidden><span className="tnum">{count}</span></div>}
    </div>
  );
}

/** Ladders on/off. On adds it to the sidebar (PC) and to More in the bar (phone). */
function LaddersCard() {
  const st = useStore();
  const nav = useNavigate();
  const on = !!st.settings.experimental?.ladders;
  const phone = useIsMobile();
  return (
    <div className="set-card ijs-card">
      <label className="ijs-hero">
        <span className="ijs-ic"><Icon name="ladder" /></span>
        <span className="ijs-text"><span className="t-tm">Ladders</span><span className="t-bm c-muted">Habits with levels, from the 2-minute version up to the whole thing. Any level keeps your streak.</span></span>
        <Switch on={on} onChange={v => st.updateSettings(s => ({ experimental: { ...(s.experimental ?? {}), ladders: v } }))} label="Ladders" />
      </label>
      {on && <div className="ijs-try"><Btn kind="tonal" icon="ladder" onClick={() => nav('/ladders')}>Open Ladders</Btn><span className="t-bs c-muted">{phone ? 'Also under More in the bar at the bottom.' : 'Also in the sidebar, under Experimental.'}</span></div>}
    </div>
  );
}

/** Android: only what's still missing for the alarm, each with an Allow button. Nothing when all is allowed. */
function PermissionList({ strict }: { strict: boolean }) {
  const [p, setP] = useState<IJPermissions | null>(null);
  const load = () => IntervalAlarm.permissions().then(setP).catch(() => setP(null));
  useEffect(() => { load(); const v = () => document.visibilityState === 'visible' && load(); document.addEventListener('visibilitychange', v); return () => document.removeEventListener('visibilitychange', v); }, []);
  if (!p) return null;
  const items: { k: IJPermissionKind; label: string; need: boolean }[] = [
    { k: 'notifications', label: 'Notifications', need: true },
    { k: 'exactAlarm', label: 'Alarms & reminders', need: true },
    { k: 'fullScreen', label: 'Full-screen alerts', need: true },
    { k: 'overlay', label: 'Display over other apps', need: strict },
    { k: 'battery', label: 'No battery limits', need: true },
  ];
  const missing = items.filter(i => i.need && !p[i.k]);
  if (!missing.length) return null;
  return (
    <div className="ijs-perms" role="group" aria-label="Permissions the alarm needs">
      <span className="ijs-perms-h t-ls"><Icon name="warn" size={18} />The alarm needs {missing.length === 1 ? 'one more permission' : `${missing.length} more permissions`}</span>
      {missing.map(i => (
        <div key={i.k} className="ijs-perm">
          <span className="t-bm grow">{i.label}</span>
          <Btn kind="tonal" onClick={() => IntervalAlarm.openPermission({ kind: i.k }).then(() => setTimeout(load, 800)).catch(() => {})}>Allow</Btn>
        </div>
      ))}
    </div>
  );
}
