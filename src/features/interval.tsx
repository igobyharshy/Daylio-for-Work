// Experimental · Interval journal (the "alarm clock method").
// Every hour (or at set times) Ontrack asks what you did and what's next, to pull you back when you drift.
// - Notification style: a notification (and an in-app prompt while Ontrack is open, on any device).
// - Alarm style (Android app): rings, fills the screen even when locked; strict mode keeps you on the check-in
//   until the required answers are written (see android/.../interval/ for how leaving is prevented).
// Answers are saved as journal entries tagged with the configured tag, one per field, at the check-in time.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../lib/store';
import { ijConfig, DEFAULT_IJ, type ExtraMode, type IJField, type IntervalJournal } from '../lib/types';
import { ijLatest, ijNext, ijSlots, slotLabel, wordCount } from '../lib/interval';
import { IntervalAlarm, nativeIJ, type IJPermissionKind, type IJPermissions } from '../lib/ijnative';
import { needsReflection } from '../lib/select';
import { checkinTrackers } from '../lib/trackers';
import { isDone, isOverdue, todayISO, uid, WEEKDAY_SHORT } from '../lib/time';
import type { Task } from '../lib/types';
import { Btn, IBtn, Seg, Switch, cx } from '../ui/kit';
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

/** The check-in: (alarm) "I'm here" stops the ringing, then the questions. Saves to the journal. */
function IntervalCheckin({ a, c, onDone, onLater }: { a: Active; c: IntervalJournal; onDone: () => void; onLater: () => void }) {
  const st = useStore();
  const toast = useToast();
  const native = nativeIJ();
  const [ringing, setRinging] = useState(a.ringing && a.style === 'alarm');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [why, setWhy] = useState<Record<string, string>>({});
  const [mistake, setMistake] = useState('');
  const [checkinOpen, setCheckinOpen] = useState(false);
  const slotDate = new Date(a.slot);
  const today = todayISO();
  const trackers = checkinTrackers(st.settings.trackers);
  const ck = st.checkinFor(today);
  const needCheckin = c.checkin !== 'off' && trackers.length > 0 && !ck?.skipped && trackers.some(t => ck?.values[t.id] == null);
  // tasks that ran over their estimate, or went past due today, without a note yet
  const over: Task[] = useMemo(() => {
    if (c.overRun === 'off') return [];
    const r = needsReflection(st.tasks);
    const late = st.tasks.filter(t => !isDone(t) && t.dueDate === today && !!t.dueTime && isOverdue(t, st.settings) && t.reflection !== 'done' && !r.includes(t));
    return [...r, ...late].slice(0, 4);
  }, [st.tasks, c.overRun]); // eslint-disable-line
  const lock = a.strict && !a.preview;

  // keep the screen from scrolling behind; Esc only when you're allowed to leave
  useEffect(() => {
    document.body.classList.add('ij-open');
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !lock) close(); };
    window.addEventListener('keydown', k);
    // Android back button: ignored while locked (the app's back handler checks this flag)
    (window as any).__otCheckinLocked = lock;
    return () => { document.body.classList.remove('ij-open'); window.removeEventListener('keydown', k); (window as any).__otCheckinLocked = false; };
  }); // eslint-disable-line

  const here = () => { setRinging(false); if (native && !a.preview) IntervalAlarm.stopRinging().catch(() => {}); };
  const later = () => {
    if (native && !a.preview) IntervalAlarm.later({ minutes: 10 }).catch(() => {});
    onLater();
  };
  const close = () => { if (native && !a.preview) IntervalAlarm.complete({ slot: a.slot }).catch(() => {}); onDone(); };

  const fieldOk = (f: IJField) => { const w = wordCount(vals[f.id] ?? ''); return f.required ? w >= Math.max(1, f.minWords) : !(vals[f.id] ?? '').trim() || w >= f.minWords; };
  const whyOk = (t: Task) => c.overRun !== 'must' || wordCount(why[t.id] ?? '') >= 3;
  const missing: string[] = [];
  c.fields.forEach(f => { if (!fieldOk(f)) missing.push(f.title); });
  over.forEach(t => { if (!whyOk(t)) missing.push(`why “${t.title}” ran over`); });
  if (c.mistake === 'must' && wordCount(mistake) < 3) missing.push('the mistake');
  if (c.checkin === 'must' && needCheckin) missing.push('today’s check-in');

  const save = () => {
    if (missing.length) return;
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
    toast.show(a.preview ? 'That’s how it looks. Nothing was saved.' : 'Saved to your journal. Back to it.', { icon: 'checkCircle', duration: 3500 });
    onDone();
  };

  if (ringing) return (
    <div className="ij ij-ring" role="alertdialog" aria-label={c.headline}>
      <div className="ij-ring-pulse"><Icon name="alarmOn" size={56} /></div>
      <span className="ij-time tnum">{slotLabel(slotDate)}</span>
      <span className="t-hs" style={{ textAlign: 'center' }}>{c.headline}</span>
      <span className="t-bl c-muted" style={{ textAlign: 'center' }}>{c.fields[0]?.title}</span>
      <button className="ij-here state" onClick={here}>I’m here</button>
      {!lock && <Btn kind="text" onClick={later}>Remind me in 10 minutes</Btn>}
      {a.preview && <span className="t-bs c-muted">Preview · nothing rings here</span>}
    </div>
  );
  return (
    <div className="ij" role="dialog" aria-label={c.headline}>
      <div className="ij-form">
        <div className="row gap-12">
          <span className="ij-badge"><Icon name="book" /></span>
          <div className="col grow" style={{ minWidth: 0 }}>
            <span className="t-ls c-muted">{slotLabel(slotDate)} check-in{a.preview ? ' · preview' : ''}</span>
            <span className="t-hs">{c.headline}</span>
          </div>
          {!lock && <IBtn icon="close" label={a.preview ? 'Close preview' : 'Skip this one'} onClick={close} />}
        </div>
        {c.fields.map((f, i) => {
          const w = wordCount(vals[f.id] ?? '');
          const met = w >= f.minWords;
          return (
            <label key={f.id} className="ij-field">
              <span className="row gap-8"><span className="t-ts grow">{f.title}</span><span className="t-bs c-muted">{f.required ? 'Required' : 'Optional'}</span></span>
              <textarea rows={3} autoFocus={i === 0} value={vals[f.id] ?? ''} placeholder={f.prompt} spellCheck
                onChange={e => setVals(v => ({ ...v, [f.id]: e.target.value }))} />
              {f.minWords > 0 && <span className={cx('ij-count t-bs tnum', met ? 'met' : '')}>{w} / {f.minWords} words</span>}
            </label>
          );
        })}
        {over.length > 0 && (
          <div className="ij-extra">
            <span className="t-ts">Ran over or went past due</span>
            <span className="t-bs c-muted">{c.overRun === 'must' ? 'A line on each, then you’re free.' : 'A line on each helps Insights. Optional.'}</span>
            {over.map(t => (
              <label key={t.id} className="ij-field sm">
                <span className="t-bm">{t.title}</span>
                <textarea rows={2} value={why[t.id] ?? ''} placeholder="What happened?" onChange={e => setWhy(v => ({ ...v, [t.id]: e.target.value }))} />
              </label>
            ))}
          </div>
        )}
        {c.mistake !== 'off' && (
          <label className="ij-field sm">
            <span className="row gap-8"><span className="t-ts grow">A mistake to learn from</span><span className="t-bs c-muted">{c.mistake === 'must' ? 'Required' : 'Optional'}</span></span>
            <textarea rows={2} value={mistake} placeholder="Wasted 30 minutes on YouTube before starting…" onChange={e => setMistake(e.target.value)} />
          </label>
        )}
        {needCheckin && (
          <div className="ij-extra row gap-12">
            <Icon name="sun" style={{ color: 'var(--primary)' }} />
            <span className="col grow"><span className="t-ts">Today’s check-in</span><span className="t-bs c-muted">{c.checkin === 'must' ? 'Required before you go' : 'Not done yet · 10 seconds'}</span></span>
            <Btn kind="tonal" onClick={() => setCheckinOpen(true)}>Do it now</Btn>
          </div>
        )}
        <div className="row gap-12 ij-actions">
          {!lock && !a.preview && <Btn kind="text" onClick={later}>In 10 minutes</Btn>}
          <span className="t-bs c-muted grow">{missing.length ? `Still to write: ${missing.slice(0, 2).join(', ')}${missing.length > 2 ? '…' : ''}` : 'All set.'}</span>
          <Btn big disabled={!!missing.length} onClick={save}>{lock ? 'Done, let me go' : 'Save'}</Btn>
        </div>
      </div>
      {checkinOpen && <CheckinDialog onClose={() => setCheckinOpen(false)} />}
    </div>
  );
}

// ---------- Settings · Experimental ----------
const EVERY: { value: string; label: string }[] = [{ value: '60', label: 'Every hour' }, { value: '120', label: 'Every 2 hours' }, { value: '180', label: 'Every 3 hours' }, { value: '0', label: 'Set times' }];
const MODES: { value: ExtraMode; label: string }[] = [{ value: 'off', label: 'Off' }, { value: 'ask', label: 'Ask' }, { value: 'must', label: 'Required' }];

export function ExperimentalSettings({ Card, Row }: { Card: React.ComponentType<{ title: string; sub?: string; children: React.ReactNode; right?: React.ReactNode }>; Row: React.ComponentType<{ label: string; sub?: string; children?: React.ReactNode }> }) {
  const st = useStore();
  const c = ijConfig(st.settings);
  const set = (p: Partial<IntervalJournal>) => st.updateSettings({ experimental: { ...(st.settings.experimental ?? {}), intervalJournal: { ...(st.settings.experimental?.intervalJournal ?? {}), ...p } } });
  const native = nativeIJ();
  const next = c.on ? ijNext(c, new Date(), 3) : [];
  const [newTime, setNewTime] = useState('15:00');
  const drag = useDragSort((id, _g, before) => {
    const f = c.fields.find(x => x.id === id); if (!f) return;
    const rest = c.fields.filter(x => x.id !== id);
    const at = before ? rest.findIndex(x => x.id === before) : rest.length;
    rest.splice(at < 0 ? rest.length : at, 0, f);
    set({ fields: rest });
  });
  const setField = (id: string, p: Partial<IJField>) => set({ fields: c.fields.map(f => (f.id === id ? { ...f, ...p } : f)) });
  return (
    <>
      <div className="exp-intro">
        <Icon name="science" size={22} />
        <span className="t-bm">Personal features that go beyond tracking time. They’re off unless you turn them on, so people you share Ontrack with won’t see them.</span>
      </div>
      <Card title="Interval journal" sub="The alarm clock method: every hour (or at times you pick), Ontrack asks what you did and what you’ll do next. It pulls you back when an hour slips into YouTube."
        right={<Switch on={c.on} onChange={v => { if (v) try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch { /* ignore */ } set({ on: v }); }} label="Interval journal" />}>
        {c.on && <>
          <div className="exp-sec">
            <span className="t-ts">When</span>
            <Seg value={String(c.every === 60 || c.every === 120 || c.every === 180 ? c.every : 0)} onChange={v => set({ every: Number(v) })} items={EVERY} />
            {c.every > 0 ? (
              <div className="row gap-16" style={{ flexWrap: 'wrap' }}>
                <span className="row gap-8 t-bm">From <TimeInput value={c.from} onChange={v => set({ from: v })} label="First check-in" /></span>
                <span className="row gap-8 t-bm">to <TimeInput value={c.to} onChange={v => set({ to: v })} label="Last check-in" /></span>
              </div>
            ) : (
              <div className="row gap-8" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                {c.times.slice().sort().map(t => (
                  <span key={t} className="exp-time"><span className="t-lm tnum">{slotLabel(new Date(`2000-01-01T${t}`))}</span><IBtn sm icon="close" label={`Remove ${t}`} onClick={() => set({ times: c.times.filter(x => x !== t) })} /></span>
                ))}
                <TimeInput value={newTime} onChange={setNewTime} label="Add a time" />
                <Btn kind="tonal" icon="add" onClick={() => { if (!c.times.includes(newTime)) set({ times: [...c.times, newTime] }); }}>Add</Btn>
              </div>
            )}
            <div className="row gap-6">
              {WEEKDAY_SHORT.map((l, i) => (
                <button key={i} className={cx('wd-btn state', c.days.includes(i) && 'on')} aria-pressed={c.days.includes(i)}
                  onClick={() => set({ days: c.days.includes(i) ? c.days.filter(x => x !== i) : [...c.days, i].sort() })}>{l}</button>
              ))}
            </div>
            <span className="t-bs c-muted">{next.length ? `Next: ${next.map(d => `${d.toDateString() === new Date().toDateString() ? '' : d.toLocaleDateString(undefined, { weekday: 'short' }) + ' '}${slotLabel(d)}`).join(', ')}` : 'No check-ins with these settings.'} · {ijSlots(c).length} a day</span>
          </div>

          <div className="exp-sec">
            <span className="t-ts">How it reaches you</span>
            <Seg value={c.style} onChange={v => set({ style: v })} items={[{ value: 'notify', label: 'Notification', icon: 'bell' }, { value: 'alarm', label: 'Alarm', icon: 'alarmOn' }]} />
            {c.style === 'notify'
              ? <span className="t-bs c-muted">A notification at each time. Tap it to write. If Ontrack is open on your computer it asks right there.</span>
              : <>
                  <span className="t-bs c-muted">It rings and fills the screen, even on the lock screen. “I’m here” stops the sound, then you write.{!native ? ' The alarm works in the Android app (install the latest version); here you get the in-app prompt.' : ''}</span>
                  <Row label="Keep me on it until I’m done" sub="No skipping, no snoozing. Leaving the app brings the check-in straight back and it rings again."><Switch on={c.strict} onChange={v => set({ strict: v })} label="Strict" /></Row>
                  <Row label="Sound"><Switch on={c.sound} onChange={v => set({ sound: v })} label="Sound" /></Row>
                  <Row label="Vibrate"><Switch on={c.vibrate} onChange={v => set({ vibrate: v })} label="Vibrate" /></Row>
                  {native && <PermissionList strict={c.strict} />}
                </>}
          </div>

          <div className="exp-sec">
            <span className="t-ts">The check-in screen</span>
            <label className="exp-label"><span className="t-ls c-muted">Headline</span>
              <input className="exp-input" value={c.headline} onChange={e => set({ headline: e.target.value })} placeholder={DEFAULT_IJ.headline} /></label>
            <span className="t-ls c-muted">Questions · each answer is saved to your journal as its own entry, tagged “{c.tag}”</span>
            <div className="exp-fields" data-drop-group="ij-fields">
              {c.fields.map(f => (
                <div key={f.id} className="exp-field" {...drag(f.id)}>
                  <span className="rf-handle" data-drag-handle aria-label="Drag to reorder"><Icon name="drag" size={20} /></span>
                  <div className="col gap-6 grow" style={{ minWidth: 0 }}>
                    <input className="exp-input strong" value={f.title} onChange={e => setField(f.id, { title: e.target.value })} aria-label="Question" placeholder="Question" />
                    <input className="exp-input" value={f.prompt} onChange={e => setField(f.id, { prompt: e.target.value })} aria-label="Hint" placeholder="Hint shown in the box" />
                    <div className="row gap-12" style={{ flexWrap: 'wrap' }}>
                      <span className="row gap-6 t-bm">At least
                        <input className="exp-input num tnum" type="number" min={0} max={500} value={f.minWords} onChange={e => setField(f.id, { minWords: Math.max(0, Math.min(500, Number(e.target.value) || 0)) })} aria-label="Minimum words" /> words</span>
                      <span className="row gap-8 t-bm"><Switch on={f.required} onChange={v => setField(f.id, { required: v })} label="Required" />Required</span>
                    </div>
                  </div>
                  <IBtn icon="trash" label="Remove question" disabled={c.fields.length <= 1} onClick={() => set({ fields: c.fields.filter(x => x.id !== f.id) })} />
                </div>
              ))}
            </div>
            <div><Btn kind="tonal" icon="add" onClick={() => set({ fields: [...c.fields, { id: uid(), title: 'New question', prompt: '', minWords: 0, required: false }] })}>Add a question</Btn></div>
          </div>

          <div className="exp-sec">
            <span className="t-ts">While you’re there</span>
            <Row label="Today’s check-in" sub="If you haven’t done it yet"><Seg value={c.checkin} onChange={v => set({ checkin: v })} items={MODES} /></Row>
            <Row label="Tasks that ran over or went past due" sub="Write what happened"><Seg value={c.overRun} onChange={v => set({ overRun: v })} items={MODES} /></Row>
            <Row label="A mistake to learn from"><Seg value={c.mistake} onChange={v => set({ mistake: v })} items={MODES} /></Row>
          </div>

          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
            <Btn kind="tonal" icon="play" onClick={() => window.dispatchEvent(new CustomEvent('ot-ij-try', { detail: {} }))}>Preview the check-in</Btn>
            {native && <Btn kind="outlined" icon="alarmOn" onClick={() => window.dispatchEvent(new CustomEvent('ot-ij-try', { detail: { real: true } }))}>Test the real thing in 5 seconds</Btn>}
          </div>
        </>}
      </Card>
    </>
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

