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
import { needsReflection, tagChipTone, tagDot } from '../lib/select';
import { checkinTrackers } from '../lib/trackers';
import type { TrackerValue, TrackerValues } from '../lib/trackers';
import { isFor, skipLabel, isSimple, logMap } from '../lib/habits';
import { isDone, isOverdue, todayISO, uid, WEEKDAY_SHORT } from '../lib/time';
import type { Task } from '../lib/types';
import { Btn, Dialog, Field as TextField, IBtn, MenuList, Popover, Seg, Switch, cx, useAnchor } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { TimeInput } from '../ui/pickers';
import { useToast } from '../ui/Toast';
import { AddTrackerDialog, EditTrackerDialog, TrackerInput, saveTracker } from './trackers';
import { LevelList, onLabel } from './ladders';
import { Glyph } from '../ui/Glyph';
import { useDragSort } from './dnd';
import { TimelineView } from './timeline';
import { useNavigate } from 'react-router-dom';
import { isNative, useIsMobile } from '../lib/native';
import type { IJPhoneStatus } from '../lib/types';
import type { Tracker } from '../lib/trackers';

const APK_URL = 'https://github.com/igobyharshy/Daylio-for-Work/releases/latest/download/Ontrack.apk';
const PERM_LABEL: Record<string, string> = { notifications: 'Notifications', exactAlarm: 'Alarms & reminders', fullScreen: 'Full-screen alerts', overlay: 'Display over other apps', battery: 'No battery limits' };

const LAST_KEY = 'ot-ij-last';
/** must this tracker be answered at a check-in? (each one has its own switch; before that, one switch for all) */
const trackerRequired = (c: IntervalJournal, id: string) => (c.requiredTrackers ? c.requiredTrackers.includes(id) : c.trackersRequired);
/** snooze lengths: never more than 15 minutes */
const SNOOZE = [5, 10, 15];
/** preview: nothing is saved. test ("Test it" on a computer): a preview whose snooze still counts down and comes back. */
type Active = { slot: number; style: 'notify' | 'alarm'; strict: boolean; ringing: boolean; preview?: boolean; test?: boolean };

/** Mounted once in the app shell: keeps the phone's alarms in step with the settings and shows the check-in. */
export function IntervalJournalHost() {
  const st = useStore();
  const c = ijConfig(st.settings);
  const [active, setActive] = useState<Active | null>(null);
  const native = nativeIJ();
  // a check-in was answered when an entry sits at its time with the method's tag or one of its questions' tags
  const answered = useCallback((slot: number) => {
    const tags = new Set([c.tag, ...c.fields.map(f => f.tag).filter(Boolean)]);
    return st.entries.some(e => new Date(e.whenAt).getTime() === slot && e.tags.some(t => tags.has(t)));
  }, [st.entries, c.tag, c.fields]);
  // "A mistake to learn from" is gone: a question does it now. Whoever had it on gets it as a question tagged Mistake.
  useEffect(() => {
    const stored = st.settings.experimental?.intervalJournal?.mistake;
    if (!st.loaded || !c.on || !stored || stored === 'off') return;
    const tag = st.settings.journalTags.includes('Mistake') ? 'Mistake' : c.tag;
    st.updateSettings(s => ({ experimental: { ...(s.experimental ?? {}), intervalJournal: { ...(s.experimental?.intervalJournal ?? {}), mistake: 'off',
      fields: [...c.fields, { id: uid(), title: 'A mistake to learn from', prompt: '', minWords: c.mistake === 'must' ? 3 : 0, required: c.mistake === 'must', tag }] } } }));
  }, [st.loaded, c.on, c.mistake]); // eslint-disable-line react-hooks/exhaustive-deps

  // phone app: hand the schedule to Android (fires with the app closed)
  const sig = JSON.stringify([c.on, c.style, c.strict, c.sound, c.vibrate, ijSlots(c), c.days, c.headline]);
  // Also again every time the app comes back, so the next alarm is always set, and tell the other devices
  // (Settings on the computer shows "Your phone rings next at …", or what's wrong).
  const report = useRef<(p: Omit<IJPhoneStatus, 'at'>) => void>(() => {});
  report.current = p => {
    const old = c.phone;
    const same = old && old.app === p.app && old.next === p.next && old.missing.join() === p.missing.join() && Date.now() - old.at < 6 * 3600_000;
    if (same) return;
    st.updateSettings(s => ({ experimental: { ...(s.experimental ?? {}), intervalJournal: { ...(s.experimental?.intervalJournal ?? {}), phone: { ...p, at: Date.now() } } } }));
  };
  useEffect(() => {
    if (!isNative || !st.loaded) return;
    const sync = async () => {
      if (!native) { if (c.on) report.current({ app: 'old', next: 0, missing: [] }); return; }
      try {
        const r = await IntervalAlarm.configure({ enabled: c.on, style: c.style, strict: c.strict, sound: c.sound, vibrate: c.vibrate, slots: ijSlots(c), days: c.days, headline: c.headline });
        if (!c.on) return;
        const p = await IntervalAlarm.permissions().catch(() => null);
        const need: (keyof IJPermissions)[] = c.style === 'alarm' ? ['notifications', 'exactAlarm', 'fullScreen', ...(c.strict ? ['overlay' as const] : [])] : ['notifications'];
        report.current({ app: 'native', next: r?.next ?? 0, missing: p ? need.filter(k => !p[k]) : [] });
      } catch { /* ignore */ }
    };
    void sync();
    const vis = () => { if (document.visibilityState === 'visible') void sync(); };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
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

  // everywhere else (computers and the web if you want it there too, and phone apps too old to ring):
  // ask in the app when a check-in time passes while it's open
  useEffect(() => {
    if (native || !c.on || !st.loaded || (!isNative && !c.computer)) return;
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
  }, [native, c.on, c.computer, st.loaded, sig, answered]); // eslint-disable-line

  // answered on another device: close here too (and stop this phone's alarm)
  useEffect(() => {
    if (active && !active.preview && answered(active.slot)) {
      if (native) IntervalAlarm.complete({ slot: active.slot }).catch(() => {});
      setActive(null);
    }
  }, [active, answered, native]);

  const [snoozed, setSnoozed] = useState<{ a: Active; until: number } | null>(null);
  // web and computers: when the snooze runs out, ask again (the phone app rings by itself)
  useEffect(() => {
    if (!snoozed) return;
    const t = window.setTimeout(() => { setSnoozed(null); if (!native || snoozed.a.test) setActive(x => x ?? { ...snoozed.a, ringing: snoozed.a.style === 'alarm' }); }, Math.max(0, snoozed.until - Date.now()));
    return () => window.clearTimeout(t);
  }, [snoozed, native]);

  // Settings → "Try it now"
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail ?? {};
      if (native && d.real) { IntervalAlarm.testNow({ style: c.style, strict: c.strict, seconds: 5 }).catch(() => {}); return; }
      setActive({ slot: Date.now(), style: d.style ?? c.style, strict: false, ringing: (d.style ?? c.style) === 'alarm', preview: true, test: !!d.style });
    };
    window.addEventListener('ot-ij-try', h);
    return () => window.removeEventListener('ot-ij-try', h);
  }, [native, c.style, c.strict]);

  // snooze (5, 10 or 15 min). The phone app re-rings by itself and shows a countdown notification you can tap;
  // in the app (every device) a small pill counts down too: tap "Write now" when you're free sooner.
  const later = (a: Active, min: number) => {
    setActive(null);
    if (a.preview && !a.test) return;
    const until = Date.now() + min * 60000;
    setSnoozed({ a, until });
  };
  const writeNow = () => {
    if (!snoozed) return;
    if (native && !snoozed.a.test) IntervalAlarm.cancelSnooze().catch(() => { /* older app: it still rings later */ });
    setActive({ ...snoozed.a, ringing: false });
    setSnoozed(null);
  };
  return (
    <>
      {snoozed && !active && <SnoozePill until={snoozed.until} onNow={writeNow} />}
      {active && createPortal(<IntervalCheckin a={active} c={c} onDone={() => { setActive(null); setSnoozed(null); }} onLater={min => later(active, min)} />, document.body)}
    </>
  );
}

/** a snoozed check-in counting down; "Write now" opens it straight away */
function SnoozePill({ until, onNow }: { until: number; onNow: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick(x => x + 1), 1000); return () => window.clearInterval(t); }, []);
  const left = Math.max(0, until - Date.now());
  return createPortal(
    <div className="ij-snzpill" role="status">
      <Icon name="alarmOn" size={18} />
      <span className="t-ls">Snoozed</span>
      <span className="t-bm tnum">{Math.floor(left / 60000)}:{String(Math.floor(left / 1000) % 60).padStart(2, '0')}</span>
      <button className="ij-snzpill-go state" onClick={onNow}>Write now</button>
    </div>, document.body);
}

function IntervalCheckin({ a, c, onDone, onLater }: { a: Active; c: IntervalJournal; onDone: () => void; onLater: (min: number) => void }) {
  const st = useStore();
  const toast = useToast();
  const native = nativeIJ() && !a.preview;
  const alarm = a.style === 'alarm';
  // an alarm starts on the ring screen; "Write now" from a snooze (not ringing) goes straight to writing
  const [phase, setPhase] = useState<'ring' | 'form'>(alarm && a.ringing ? 'ring' : 'form');
  const [strikes, setStrikes] = useState(0);
  const loud = strikes >= 3;
  const [vals, setVals] = useState<Record<string, string>>({});
  const [why, setWhy] = useState<Record<string, string>>({});
  const asked = c.trackers.map(id => st.settings.trackers.find(t => t.id === id)).filter((t): t is Tracker => !!t && !t.archived);
  const [tv, setTv] = useState<TrackerValues>({});
  const setT = (id: string, v: TrackerValue | undefined) => setTv(x => { const n = { ...x }; if (v == null || (Array.isArray(v) && !v.length)) delete n[id]; else n[id] = v; return n; });
  const [step, setStep] = useState<'main' | 'checkin' | 'ladders' | 'timeline'>('main');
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
    const r = needsReflection(st.settings.reflections === false ? [] : st.tasks);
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
  const [snoozing, setSnoozing] = useState(false);
  const snooze = (min: number) => {
    if (native) IntervalAlarm.later({ minutes: min, strict: a.strict }).catch(() => {});
    toast.show(a.preview && !a.test ? `Snoozed for ${min} minutes (preview, nothing rings).` : `Snoozed. It comes back in ${min} minutes.`, { icon: 'alarmOn', duration: 3000 });
    onLater(min);
  };
  const snoozeRow = (
    <div className="ij-snooze" role="group" aria-label="Snooze">
      <span className="t-ls c-muted">Snooze</span>
      {SNOOZE.map(m => <button key={m} className="ij-snz state" onClick={() => snooze(m)}>{m} min</button>)}
    </div>
  );
  const close = () => { if (native) IntervalAlarm.complete({ slot: a.slot }).catch(() => {}); onDone(); };

  // what's still missing, in order, with where to jump
  const missing: { id: string; msg: string }[] = [];
  c.fields.forEach(f => {
    const w = wordCount(vals[f.id] ?? ''), need = f.required ? Math.max(1, f.minWords) : (vals[f.id] ?? '').trim() ? f.minWords : 0;
    if (w < need) missing.push({ id: 'f-' + f.id, msg: w === 0 ? `Write something for “${f.title}”` : `${need - w} more word${need - w > 1 ? 's' : ''} for “${f.title}”` });
  });
  asked.forEach(t => { if (trackerRequired(c, t.id) && tv[t.id] == null) missing.push({ id: 't-' + t.id, msg: `Answer “${t.question || t.name}”` }); });
  if (c.overRun === 'must') over.forEach(t => { if (wordCount(why[t.id] ?? '') < 3) missing.push({ id: 'o-' + t.id, msg: `Say why “${t.title}” ran over` }); });
  if (c.checkin === 'must' && needCheckin) missing.push({ id: 'checkin', msg: 'Do today’s check-in first' });
  if (c.ladders === 'must' && needLadders) missing.push({ id: 'ladders', msg: 'Log your ladders first' });

  const save = () => {
    if (missing.length) {
      const m = missing[0];
      toast.show(m.msg, { icon: 'info', duration: 2600 });
      setFlash(m.id); setTimeout(() => setFlash(null), 900);
      const el = document.getElementById('ij-' + m.id);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      (el?.querySelector('textarea, button, input') as HTMLElement | null)?.focus();
      poke();
      return;
    }
    if (!a.preview) {
      const whenAt = new Date(a.slot).toISOString();
      // tracker answers go on the first answer's entry (or an entry of their own if nothing was written)
      let withTrackers = false;
      const trackerValues = Object.keys(tv).length ? tv : undefined;
      c.fields.forEach(f => {
        const v = (vals[f.id] ?? '').trim(); if (!v) return;
        st.addEntry({ body: `${f.title}\n${v}`, tags: [f.tag || c.tag], whenAt, ...(!withTrackers && trackerValues ? { trackerValues } : {}) });
        withTrackers = true;
      });
      if (!withTrackers && trackerValues) st.addEntry({ body: `${slotLabel(slotDate)} check-in`, tags: [c.tag], whenAt, trackerValues });
      over.forEach(t => {
        const v = (why[t.id] ?? '').trim(); if (!v) return;
        const tag = st.settings.journalDefaults.overEstimate;
        st.addEntry({ body: v, tags: tag ? [tag] : [], taskIds: [t.id], whenAt });
        st.updateTask(t.id, { reflection: 'done', snoozeUntil: null });
      });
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
      {strikes === 0 && snoozeRow}
      {a.preview && <span className="t-bs c-muted">Preview · nothing rings here</span>}
    </div>
  );
  if (step === 'checkin') return <IJCheckinStep onBack={() => setStep('main')} poke={poke} />;
  if (step === 'ladders') return <IJLaddersStep onBack={() => setStep('main')} poke={poke} />;
  if (step === 'timeline') return <IJTimelineStep onBack={() => setStep('main')} poke={poke} />;
  return (
    <div className="ij" role="dialog" aria-label={c.headline} onKeyDown={poke} onInput={poke} onPointerDown={poke}>
      {alarm && <div className="ij-idle" aria-hidden><i style={{ width: `${left * 100}%` }} className={cx(left < 0.3 && 'low')} /></div>}
      <div className="ij-form">
        <header className="ij-head">
          <div className="col grow" style={{ minWidth: 0 }}>
            <span className="t-ls c-muted">{slotLabel(slotDate)} check-in{a.preview ? ' · preview' : ''}</span>
            <h1 className="t-hs">{c.headline}</h1>
          </div>
          <Btn kind={snoozing ? 'tonal' : 'text'} icon="alarmOn" onClick={() => setSnoozing(!snoozing)} aria-expanded={snoozing}>Snooze</Btn>
          {!lock && <IBtn icon="close" label={a.preview ? 'Close preview' : 'Skip this one'} onClick={close} />}
        </header>
        {snoozing && snoozeRow}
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

        {asked.map(t => (
          <div key={t.id} id={'ij-t-' + t.id} className={cx('ij-q ij-trk', flash === 't-' + t.id && 'flash')}>
            <span className="ij-qtitle t-tm">{t.question || t.name}{!trackerRequired(c, t.id) && <span className="t-bs c-muted"> · optional</span>}</span>
            <TrackerInput t={t} value={tv[t.id]} onChange={v => { poke(); setT(t.id, v); }} size="lg" />
          </div>
        ))}

        {(over.length > 0 || needCheckin || needLadders || c.timeline !== 'off') && <div className="ij-sep t-ls c-muted">{c.overRun === 'must' || c.checkin === 'must' || c.ladders === 'must' ? 'Also needed' : 'Also, if you like'}</div>}
        {over.map(t => (
          <label key={t.id} id={'ij-o-' + t.id} className={cx('ij-q sm', flash === 'o-' + t.id && 'flash')}>
            <span className="ij-qtitle t-ts"><Icon name="warn" size={16} style={{ color: 'var(--tertiary)' }} />Why did “{t.title}” run over?</span>
            <textarea rows={2} value={why[t.id] ?? ''} placeholder="What happened?" onChange={e => setWhy(v => ({ ...v, [t.id]: e.target.value }))} />
          </label>
        ))}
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
            <span className="col grow"><span className="t-ts">Habit Ladders</span><span className="t-bs c-muted">{c.ladders === 'must' ? 'Needed before you save' : `${dueHabits.filter(h => !st.habitLogs.some(l => l.habitId === h.id && l.day === today)).length} not logged yet`}</span></span>
            <Btn kind="tonal" onClick={() => setStep('ladders')}>Do it</Btn>
          </div>
        )}
        {c.timeline !== 'off' && (
          <div id="ij-timeline" className="ij-row">
            <Icon name="timeline" style={{ color: 'var(--primary)' }} />
            <span className="col grow"><span className="t-ts">Today’s timeline</span><span className="t-bs c-muted">Add lunch, breaks, travel, and fix the times</span></span>
            <Btn kind="tonal" onClick={() => setStep('timeline')}>Open</Btn>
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

/** Today's timeline inside the alarm flow: add activities and correct times bit by bit, every check-in, so the
 *  day adds up by evening. Sits under sheets and menus so the task drawer and the activity editor open on top. */
function IJTimelineStep({ onBack, poke }: { onBack: () => void; poke: () => void }) {
  return (
    <div className="ij ij-tl" role="dialog" aria-label="Today’s timeline" onKeyDown={poke} onInput={poke} onPointerDown={poke}>
      <div className="ij-tl-in">
        <header className="ij-head">
          <IBtn icon="back" label="Back" onClick={onBack} />
          <div className="col grow" style={{ minWidth: 0 }}><h1 className="t-hs">Today’s timeline</h1><span className="t-bs c-muted">Add what wasn’t a task (lunch, a meeting, travel) and drag anything that’s off.</span></div>
        </header>
        <TimelineView />
        <div className="ij-foot"><button className="ij-save state" onClick={onBack}>Done</button></div>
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
    <div className="ij" role="dialog" aria-label="Habit Ladders" onKeyDown={poke} onInput={poke} onPointerDown={poke}>
      <div className="ij-form">
        <header className="ij-head">
          <IBtn icon="back" label="Back" onClick={onBack} />
          <div className="col grow" style={{ minWidth: 0 }}><h1 className="t-hs">Habit Ladders</h1><span className="t-bs c-muted">Tap the level you reached today. It saves as you tap.</span></div>
        </header>
        {!due.length && <span className="t-bm c-muted">Nothing is due today.</span>}
        {due.map(h => {
          const log = logMap(st.habitLogs, h.id).get(day);
          const simple = isSimple(h);
          const set = (k: number | null) => { poke(); st.logHabit(h.id, day, k); };
          return (
            <div key={h.id} className="ij-step-card">
              <div className="row gap-8"><Glyph v={h.emoji} style={{ fontSize: 20 }} /><span className="t-tm grow">{h.name}</span>
                {log && log.level <= 0 && <span className="t-bs c-error">{skipLabel(h)}</span>}</div>
              {simple
                ? <button className={cx('lad-on state', log && log.level > 0 && 'on')} aria-pressed={!!log && log.level > 0} onClick={() => set(log && log.level > 0 ? null : 1)}>
                    <Icon name={log && log.level > 0 ? 'checkCircle' : 'circle'} size={22} />{onLabel(h, !!log && log.level > 0)}
                  </button>
                : <>
                    <LevelList h={h} value={log?.level} onPick={k => set(log?.level === k ? null : k)} />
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
    <section className="set-card ijs-sec">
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

/** The alarm clock method's own page (Settings → Experimental only has its switch). Under More / the sidebar. */
export function AlarmClockPage() {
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
    <>
      <div className="page-head">
        <div className="title">
          <span className="t-hl">Alarm Journaling</span>
          <span className="t-bm c-muted">{next ? `Next check-in ${next.toDateString() === new Date().toDateString() ? 'today' : next.toLocaleDateString(undefined, { weekday: 'long' })} at ${slotLabel(next)}` : 'No check-ins with these settings'}</span>
        </div>
      </div>
      <div className="ijs">
          <Section title="When">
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

          <Section title="Where it rings" sub="The Android app rings, even with the app closed. A computer can’t make you stop, so it stays quiet there unless you turn it on.">
            <PhoneStatus c={c} />
            <SwitchRow label="Also ask on computers" sub="A silent prompt while Ontrack is open on a computer or in a browser." on={c.computer} onChange={v => set({ computer: v })} />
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
              <SwitchRow label="Keep me on it until I’m done" sub="No skipping, and leaving brings you straight back. You can still snooze for up to 15 minutes." on={c.strict} onChange={turnStrict} />
              <Field label="When I stop writing" sub="The bar at the top runs out, you’re back on the alarm screen. The third time it rings until you save.">
                <div className="ijs-seg"><Seg value={String(IDLE.some(x => Number(x.value) === c.idleSec) ? c.idleSec : 60)} onChange={v => set({ idleSec: Number(v) })} items={IDLE} /></div>
              </Field>
              <SwitchRow label="Sound" on={c.sound} onChange={v => set({ sound: v })} />
              <SwitchRow label="Vibrate" on={c.vibrate} onChange={v => set({ vibrate: v })} />
              {native && <PermissionList strict={c.strict} />}
            </>}
          </Section>

          <Section title="Questions" sub="Each answer goes to your journal as its own entry, with the question’s tag. A mistake to learn from, an idea: make it a question and tag it.">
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
                    <QuestionTag value={f.tag || c.tag} onChange={tag => setField(f.id, { tag })} />
                    <label className="ijs-req t-bm"><Switch on={f.required} onChange={v => setField(f.id, { required: v })} label="Required" />Required</label>
                  </div>
                </div>
              ))}
            </div>
            <button className="ijs-addq state" onClick={() => set({ fields: [...c.fields, { id: uid(), title: '', prompt: '', minWords: 0, required: false }] })}><Icon name="add" />Add a question</button>
          </Section>

          <IJTrackers c={c} set={set} />

          <Section title="Also ask in the check-in" sub="Each one only shows up when it applies. Required means you can’t save without it.">
            <Field label="Today’s check-in" sub="If you haven’t done it yet"><div className="ijs-seg"><Seg value={c.checkin} items={MODES} onChange={v => set({ checkin: v })} /></div></Field>
            <Field label="Task reflections" sub="Tasks that ran over their estimate or past a due time: say why"><div className="ijs-seg"><Seg value={c.overRun} items={MODES} onChange={v => set({ overRun: v })} /></div></Field>
            <Field label="Today’s timeline" sub="Add activities like lunch or travel, and fix the times"><div className="ijs-seg"><Seg value={c.timeline === 'off' ? 'off' : 'ask'} items={MODES.filter(m => m.value !== 'must')} onChange={v => set({ timeline: v })} /></div></Field>
            {!!st.settings.experimental?.ladders && <Field label="Habit Ladders" sub="Habits you haven’t logged today"><div className="ijs-seg"><Seg value={c.ladders} items={MODES} onChange={v => set({ ladders: v })} /></div></Field>}
          </Section>

        <Section title="Try it" sub={native ? 'Preview shows the check-in without saving. Test it rings this phone for real in 5 seconds.' : 'Preview shows the check-in without saving anything.'}>
          <div className="ijs-try">
            <Btn kind="tonal" icon="play" onClick={() => window.dispatchEvent(new CustomEvent('ot-ij-try', { detail: {} }))}>Preview</Btn>
            <button className={cx('ijs-test state', count > 0 && 'counting')} onClick={test} aria-live="polite">
              {count > 0 ? <><span className="ijs-count tnum">{count}</span>{native ? 'Ringing in…' : 'Opening in…'}</> : <><Icon name="alarmOn" size={18} />Test it</>}
            </button>
          </div>
        </Section>
      </div>
      {count > 0 && <div className="ijs-countdown" aria-hidden><span className="tnum">{count}</span></div>}
    </>
  );
}

/** Settings → Experimental: just the switches, a line on each, and a way in. The settings live on their own pages. */
export function ExperimentalSettings() {
  const st = useStore();
  const nav = useNavigate();
  const phone = useIsMobile();
  const c = ijConfig(st.settings);
  const next = c.on ? ijNext(c, new Date(), 1)[0] : null;
  const where = phone ? 'Also under More in the bar at the bottom.' : 'Also in the sidebar, under Experimental.';
  return (
    <div className="ijs">
      <p className="ijs-note t-bs c-muted"><Icon name="science" size={16} />Experimental features go beyond tracking time. They stay off unless you turn them on, so friends you share Ontrack with won’t see them.</p>
      <ExpCard icon="alarmOn" title="Alarm Journaling" body="At set times through the day, write what you did and what you’ll do next. It pulls you back when an hour slips away."
        on={c.on} onChange={v => {
          if (v) try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch { /* ignore */ }
          st.updateSettings(s => ({ experimental: { ...(s.experimental ?? {}), intervalJournal: { ...(s.experimental?.intervalJournal ?? {}), on: v } } }));
        }}
        open={<Btn kind="tonal" icon="alarmOn" onClick={() => nav('/alarm-clock')}>Open settings</Btn>}
        hint={next ? `Next check-in ${next.toDateString() === new Date().toDateString() ? 'today' : next.toLocaleDateString(undefined, { weekday: 'long' })} at ${slotLabel(next)}. ${where}` : where} />
      <LaddersCard />
    </div>
  );
}

/** one experimental feature: icon, name, a line about it and its switch; when on, a way in */
function ExpCard({ icon, title, body, on, onChange, open, hint }: { icon: 'alarmOn' | 'ladder'; title: string; body: string; on: boolean; onChange: (v: boolean) => void; open: React.ReactNode; hint: string }) {
  return (
    <div className="set-card exp-card">
      <label className="ijs-hero">
        <span className="ijs-ic"><Icon name={icon} /></span>
        <span className="ijs-text"><span className="t-tm">{title}</span><span className="t-bm c-muted">{body}</span></span>
        <Switch on={on} onChange={onChange} label={title} />
      </label>
      {on && <div className="exp-open">{open}<span className="t-bs c-muted">{hint}</span></div>}
    </div>
  );
}

/** "Your phone rings next at 3:00 PM", or what's stopping it. Reported by the phone app itself. */
function PhoneStatus({ c }: { c: IntervalJournal }) {
  const native = nativeIJ();
  const p = c.phone;
  const when = (ms: number) => { const d = new Date(ms); return `${d.toDateString() === new Date().toDateString() ? 'today' : d.toLocaleDateString(undefined, { weekday: 'long' })} at ${slotLabel(d)}`; };
  const ago = (ms: number) => { const m = Math.round((Date.now() - ms) / 60000); return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  let tone: 'ok' | 'warn' = 'warn', title: string, body: React.ReactNode = null, action: React.ReactNode = null;
  if (isNative && !native) {
    title = 'This phone app is too old to ring';
    body = 'Install the new Ontrack app. Your data is in your account, so you only sign in again.';
    action = <Btn kind="filled" icon="download" onClick={() => window.open(APK_URL, '_blank')}>Get the new app</Btn>;
  } else if (!p) {
    title = native ? 'Setting up the alarm on this phone…' : 'Your phone hasn’t set the alarm yet';
    body = native ? null : <>Open Ontrack on your Android phone once. If it doesn’t say it’s set, <a href={APK_URL} target="_blank" rel="noreferrer">install the newest app</a>.</>;
  } else if (p.app === 'old') {
    title = 'Your phone app is too old to ring';
    body = <>It can only show a silent prompt while it’s open. <a href={APK_URL} target="_blank" rel="noreferrer">Install the new app</a> on your phone (open this link there).</>;
  } else if (!p.next) {
    title = 'No alarm set on your phone';
    body = 'There are no check-ins with these settings, or the phone hasn’t caught up yet. Open Ontrack on your phone.';
  } else if (p.next < Date.now() - 15 * 60000) {
    title = 'Your phone hasn’t checked in since ' + when(p.at);
    body = 'Open Ontrack on your phone so it sets the next alarm. If the phone was off or the app was force-stopped, alarms stop until you open it.';
  } else {
    tone = p.missing.length ? 'warn' : 'ok';
    title = `Your phone ${c.style === 'alarm' ? 'rings' : 'reminds you'} next ${when(p.next)}`;
    body = p.missing.length
      ? <>But it still needs: {p.missing.map(k => PERM_LABEL[k] ?? k).join(', ')}. {native ? 'Allow them below.' : 'Open Ontrack on your phone to allow them.'}</>
      : `Checked ${ago(p.at)}.`;
  }
  return (
    <div className={cx('ijs-phone', tone)} role="status">
      <Icon name={tone === 'ok' ? 'checkCircle' : 'warn'} size={20} />
      <span className="col grow" style={{ minWidth: 0 }}><span className="t-ts">{title}</span>{body && <span className="t-bs c-muted">{body}</span>}</span>
      {action}
    </div>
  );
}

/** Trackers asked at every check-in (any tracker that isn't in the daily check-in), and making a new one here. */
function IJTrackers({ c, set }: { c: IntervalJournal; set: (p: Partial<IntervalJournal>) => void }) {
  const st = useStore();
  const toast = useToast();
  const am = useAnchor();
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<Tracker | Omit<Tracker, 'id'> | null>(null);
  const asked = c.trackers.map(id => st.settings.trackers.find(t => t.id === id)).filter((t): t is Tracker => !!t && !t.archived);
  const others = st.settings.trackers.filter(t => !t.archived && t.askOn !== 'checkin' && !c.trackers.includes(t.id));
  return (
    <Section title="Trackers" sub="Asked at every check-in, saved on that hour’s entry. Turn on Required for the ones that must be answered. Your daily check-in trackers are asked once a day instead (below).">
      {asked.length > 0 && <div className="ijs-trks">
        {asked.map(t => (
          <div key={t.id} className="ijs-trk">
            <Icon name={t.icon} size={20} style={{ color: 'var(--on-surface-variant)' }} />
            <button className="col grow state" style={{ textAlign: 'left', minWidth: 0 }} onClick={() => setEdit(t)}>
              <span className="t-ts">{t.name}</span><span className="t-bs c-muted ellipsis">{t.question}</span>
            </button>
            <label className="ijs-req t-bm"><Switch on={trackerRequired(c, t.id)} onChange={v => {
              const cur = c.requiredTrackers ?? (c.trackersRequired ? asked.map(x => x.id) : []);
              set({ requiredTrackers: v ? [...new Set([...cur, t.id])] : cur.filter(x => x !== t.id) });
            }} label={`${t.name} required`} />Required</label>
            <IBtn sm icon="close" label={`Stop asking ${t.name}`} onClick={() => set({ trackers: c.trackers.filter(x => x !== t.id), requiredTrackers: c.requiredTrackers?.filter(x => x !== t.id) })} />
          </div>
        ))}
      </div>}
      <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
        <button className="ijs-addq state" style={{ flex: 1 }} onClick={e => (others.length ? am.open(e) : setAdding(true))}><Icon name="add" />Add a tracker</button>
      </div>
      {am.isOpen && <Popover anchor={am.el} onClose={am.close} placement="below-start"><MenuList width={300} onClose={am.close} items={[
        { label: 'Your trackers' },
        ...others.map(t => ({ t: t.name, ic: t.icon, sub: t.question, onClick: () => set({ trackers: [...c.trackers, t.id] }) })),
        { divider: true },
        { t: 'New tracker', ic: 'add' as const, onClick: () => setAdding(true) },
      ]} /></Popover>}
      {adding && <AddTrackerDialog onClose={() => setAdding(false)} onPick={t => { setAdding(false); setEdit({ ...t, askOn: t.askOn === 'checkin' ? 'alarm' : t.askOn }); }} />}
      {edit && <EditTrackerDialog initial={edit} onClose={() => setEdit(null)} onSave={(t, alarm) => {
        const isNew = !st.settings.trackers.some(x => x.id === t.id && !x.archived);
        saveTracker(st, t, alarm);
        if (isNew) toast.show(t.askOn === 'checkin' ? `${t.name} added to the daily check-in` : `${t.name} is asked at every check-in`, { icon: 'checkCircle' });
        setEdit(null);
      }} />}
    </Section>
  );
}

/** Ladders on/off. On adds it to the sidebar (PC) and to More in the bar (phone). */
function LaddersCard() {
  const st = useStore();
  const nav = useNavigate();
  const on = !!st.settings.experimental?.ladders;
  const phone = useIsMobile();
  return (
    <ExpCard icon="ladder" title="Habit Ladders" body="Habits with levels, from the 2-minute version up to the whole thing. Any level keeps your streak."
      on={on} onChange={v => st.updateSettings(s => ({ experimental: { ...(s.experimental ?? {}), ladders: v } }))}
      open={<Btn kind="tonal" icon="ladder" onClick={() => nav('/ladders')}>Open Habit Ladders</Btn>}
      hint={phone ? 'Also under More in the bar at the bottom.' : 'Also in the sidebar, under Experimental.'} />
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

/** a question's journal tag: any journal tag, or a new one */
function QuestionTag({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const st = useStore();
  const a = useAnchor();
  const [adding, setAdding] = useState<string | null>(null);
  const tone = tagChipTone(value);
  const tags = [...new Set([value, ...st.settings.journalTags])];
  const add = () => {
    const t = (adding ?? '').trim(); if (!t) return;
    if (!st.settings.journalTags.includes(t)) st.updateSettings({ journalTags: [...st.settings.journalTags, t] });
    onChange(t); setAdding(null);
  };
  return (
    <>
      <button className="select-btn state ijs-tag" style={{ background: tone?.[0], color: tone?.[1] }} onClick={e => a.open(e)} aria-label={`Tag: ${value}`}>
        <Icon name="tag" size={16} style={{ color: 'inherit' }} /><span className="ellipsis">{value}</span><Icon name="chevDown" size={16} style={{ color: 'inherit' }} />
      </button>
      {a.isOpen && <Popover anchor={a.el} onClose={a.close} placement="below-start"><MenuList width={220} onClose={a.close}
        items={[{ label: 'Save answers with the tag' }, ...tags.map(t => ({ t, dot: tagDot(t), sel: t === value, onClick: () => onChange(t) })), { divider: true }, { t: 'New tag…', ic: 'add' as const, onClick: () => setAdding('') }]} /></Popover>}
      {adding !== null && (
        <Dialog onClose={() => setAdding(null)} width={380} label="New tag">
          <span className="t-hs">New journal tag</span>
          <TextField label="Name" value={adding} onChange={setAdding} autoFocus bg="var(--surface-high)" onKeyDown={e => e.key === 'Enter' && add()} />
          <div className="dialog-actions"><span className="spacer" /><Btn kind="text" onClick={() => setAdding(null)}>Cancel</Btn><Btn disabled={!adding.trim()} onClick={add}>Add tag</Btn></div>
        </Dialog>
      )}
    </>
  );
}
