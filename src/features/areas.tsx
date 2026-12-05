// Areas (PARA): the parts of your life your projects belong to, like "Career building" or "Health".
// Each project can sit in one area. Stored in settings (areas + projectAreas), so no database change.
import { useState } from 'react';
import { useStore } from '../lib/store';
import { uid } from '../lib/time';
import type { Area, Project } from '../lib/types';
import { Btn, Dialog, Field, IBtn, MenuList, Popover, cx, useAnchor } from '../ui/kit';
import { Glyph } from '../ui/Glyph';
import { Icon } from '../ui/Icon';
import { useToast } from '../ui/Toast';
import { EmojiPicker } from './projects';
import { useDragSort } from './dnd';

export function useAreas() {
  const st = useStore();
  const areas = st.settings.areas ?? [];
  const map = st.settings.projectAreas ?? {};
  const areaOf = (projectId: string | null | undefined): Area | undefined => (projectId ? areas.find(a => a.id === map[projectId]) : undefined);
  const setArea = (projectId: string, areaId: string | null) => st.updateSettings(s => {
    const m = { ...(s.projectAreas ?? {}) };
    if (areaId) m[projectId] = areaId; else delete m[projectId];
    return { projectAreas: m };
  });
  const add = (name: string, emoji?: string) => {
    const a: Area = { id: uid(), name: name.trim(), ...(emoji ? { emoji } : {}) };
    st.updateSettings(s => ({ areas: [...(s.areas ?? []), a] }));
    return a;
  };
  const update = (id: string, patch: Partial<Area>) => st.updateSettings(s => ({ areas: (s.areas ?? []).map(a => (a.id === id ? { ...a, ...patch } : a)) }));
  /** removing an area keeps its projects; they just have no area */
  const remove = (id: string) => st.updateSettings(s => {
    const m = { ...(s.projectAreas ?? {}) };
    for (const k of Object.keys(m)) if (m[k] === id) delete m[k];
    return { areas: (s.areas ?? []).filter(a => a.id !== id), projectAreas: m, myDayViews: (s.myDayViews ?? []).map(v => ({ ...v, areas: v.areas.filter(x => x !== id) })) };
  });
  /** drag-to-reorder: put an area before another one (null = at the end) */
  const moveBefore = (id: string, before: string | null) => st.updateSettings(s => {
    const l = [...(s.areas ?? [])], moving = l.find(a => a.id === id);
    if (!moving) return {};
    const rest = l.filter(a => a.id !== id);
    const at = before ? rest.findIndex(a => a.id === before) : rest.length;
    rest.splice(at < 0 ? rest.length : at, 0, moving);
    return { areas: rest };
  });
  /** which projects sit in an area, set all at once */
  const setProjects = (areaId: string, ids: string[]) => st.updateSettings(s => {
    const m = { ...(s.projectAreas ?? {}) };
    for (const k of Object.keys(m)) if (m[k] === areaId && !ids.includes(k)) delete m[k];
    for (const k of ids) m[k] = areaId;
    return { projectAreas: m };
  });
  return { areas, map, areaOf, setArea, add, update, remove, moveBefore, setProjects };
}

/** an area's label: its emoji (or a generic icon) and name */
export function AreaLabel({ a, muted }: { a?: Area; muted?: boolean }) {
  if (!a) return <span className={cx('row gap-4', muted && 'c-muted')}><Icon name="category" size={16} />No area</span>;
  return <span className="row gap-4">{a.emoji ? <Glyph v={a.emoji} /> : <Icon name="category" size={16} />}<span className="ellipsis">{a.name}</span></span>;
}

/** pick a project's area (a sheet on phones): every area, "No area", and a way to make one or manage them */
export function AreaPicker({ p, anchor, onClose }: { p: Project; anchor: HTMLElement | null; onClose: () => void }) {
  const ar = useAreas();
  const cur = ar.map[p.id];
  const [dialog, setDialog] = useState<'new' | 'manage' | null>(null);
  const toast = useToast();
  if (dialog === 'new') return <AreaDialog onClose={onClose} onSave={(name, emoji) => { const a = ar.add(name, emoji); ar.setArea(p.id, a.id); toast.show(`${p.name} is in ${a.name}`); onClose(); }} />;
  if (dialog === 'manage') return <ManageAreasDialog onClose={onClose} />;
  return (
    <Popover anchor={anchor} onClose={onClose} placement="below-end">
      <MenuList width={280} onClose={onClose} items={[
        { label: `Area for ${p.name}` },
        ...ar.areas.map(a => ({ t: a.name, emoji: a.emoji, ic: a.emoji ? undefined : 'category' as const, sel: cur === a.id, onClick: () => ar.setArea(p.id, a.id) })),
        { t: 'No area', ic: 'close' as const, sel: !cur, onClick: () => ar.setArea(p.id, null) },
        { divider: true },
        { t: 'New area…', ic: 'add' as const, keepOpen: true, onClick: () => setDialog('new') },
        ...(ar.areas.length ? [{ t: 'Manage areas…', ic: 'edit' as const, keepOpen: true, onClick: () => setDialog('manage') }] : []),
      ]} />
    </Popover>
  );
}

/** a small button that shows a project's area and opens the picker */
export function AreaButton({ p, sm }: { p: Project; sm?: boolean }) {
  const ar = useAreas();
  const a = useAnchor();
  if (p.isInbox) return null;
  const area = ar.areaOf(p.id);
  return (
    <>
      <button className={cx('area-btn state t-ls', sm && 'sm', !area && 'none')} onClick={e => { e.stopPropagation(); a.open(e); }} aria-label={`Area: ${area?.name ?? 'none'}. Change`}>
        <AreaLabel a={area} /><Icon name="chevDown" size={16} />
      </button>
      {a.isOpen && <AreaPicker p={p} anchor={a.el} onClose={a.close} />}
    </>
  );
}

export function AreaDialog({ initial, onClose, onSave }: { initial?: Area; onClose: () => void; onSave: (name: string, emoji?: string) => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [emoji, setEmoji] = useState(initial?.emoji ?? '');
  const ea = useAnchor();
  const ok = name.trim().length > 0;
  return (
    <Dialog onClose={onClose} width={420} label={initial ? 'Rename area' : 'New area'}>
      <span className="t-hs">{initial ? 'Edit area' : 'New area'}</span>
      <span className="t-bm c-muted">A part of your life your projects belong to, like Career building, Health or Home.</span>
      <div className="row gap-12">
        <button className="emoji-btn state" onClick={e => ea.open(e)} aria-label="Pick an icon">{emoji ? <Glyph v={emoji} /> : <Icon name="category" />}</button>
        <Field label="Name" value={name} onChange={setName} autoFocus className="grow" onKeyDown={e => { if (e.key === 'Enter' && ok) onSave(name, emoji || undefined); }} />
      </div>
      {ea.isOpen && <EmojiPicker anchor={ea.el} onClose={ea.close} value={emoji} onPick={v => { setEmoji(v); ea.close(); }} />}
      <div className="dialog-actions"><span className="spacer" /><Btn kind="text" onClick={onClose}>Cancel</Btn><Btn disabled={!ok} onClick={() => onSave(name, emoji || undefined)}>{initial ? 'Save' : 'Create area'}</Btn></div>
    </Dialog>
  );
}

/** rename, reorder (drag the handle) and remove areas, and pick which projects sit in each.
 *  Projects in a removed area keep going, with no area. */
export function ManageAreasDialog({ onClose }: { onClose: () => void }) {
  const ar = useAreas();
  const st = useStore();
  const [edit, setEdit] = useState<Area | 'new' | null>(null);
  const [pick, setPick] = useState<Area | null>(null);
  const drag = useDragSort((id, _g, before) => ar.moveBefore(id, before));
  const inArea = (id: string) => st.projects.filter(p => !p.archived && !p.isInbox && ar.map[p.id] === id);
  return (
    <Dialog onClose={onClose} width={480} label="Areas">
      <span className="t-hs">Areas</span>
      <span className="t-bm c-muted">The parts of your life. Put projects in each one, then group Projects and make My Day views by area. Drag to reorder.</span>
      <div className="col area-list" data-drop-group="areas">
        {ar.areas.map(a => {
          const ps = inArea(a.id);
          return (
            <div key={a.id} className="row gap-8 area-row" {...drag(a.id)}>
              <span className="area-handle" data-drag-handle aria-label={`Drag to reorder ${a.name}`}><Icon name="drag" size={20} /></span>
              <span className="col grow" style={{ minWidth: 0 }}>
                <span className="t-bl"><AreaLabel a={a} /></span>
                <button className={cx('area-count state t-bs', !ps.length && 'none')} onClick={() => setPick(a)}>
                  {ps.length ? <span className="ellipsis">{ps.map(p => p.name).join(', ')}</span> : <span>No projects yet · Add projects</span>}
                </button>
              </span>
              <IBtn sm icon="folder" label={`Projects in ${a.name}`} onClick={() => setPick(a)} />
              <IBtn sm icon="edit" label={`Rename ${a.name}`} onClick={() => setEdit(a)} />
              <IBtn sm icon="trash" label={`Remove ${a.name}`} onClick={() => ar.remove(a.id)} />
            </div>
          );
        })}
        {!ar.areas.length && <span className="t-bm c-muted" style={{ padding: '8px 0' }}>No areas yet.</span>}
      </div>
      <div className="dialog-actions"><Btn kind="tonal" icon="add" onClick={() => setEdit('new')}>New area</Btn><span className="spacer" /><Btn onClick={onClose}>Done</Btn></div>
      {edit && <AreaDialog initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)}
        onSave={(name, emoji) => { if (edit === 'new') { const a = ar.add(name, emoji); setEdit(null); setPick(a); } else { ar.update(edit.id, { name: name.trim(), emoji }); setEdit(null); } }} />}
      {pick && <AreaProjectsDialog area={pick} onClose={() => setPick(null)} />}
    </Dialog>
  );
}

/** tick the projects that belong in an area. A project sits in one area, so ticking one from another area moves it. */
export function AreaProjectsDialog({ area, onClose }: { area: Area; onClose: () => void }) {
  const ar = useAreas();
  const st = useStore();
  const projects = st.projects.filter(p => !p.archived && !p.isInbox);
  const [sel, setSel] = useState<string[]>(() => projects.filter(p => ar.map[p.id] === area.id).map(p => p.id));
  const toggle = (id: string) => setSel(l => (l.includes(id) ? l.filter(x => x !== id) : [...l, id]));
  return (
    <Dialog onClose={onClose} width={440} label={`Projects in ${area.name}`}>
      <span className="t-hs">Projects in {area.name}</span>
      <span className="t-bm c-muted">Tick the projects that belong here. A project sits in one area, so ticking one from another area moves it.</span>
      <div className="col area-pick">
        {projects.map(p => {
          const other = ar.areaOf(p.id);
          const on = sel.includes(p.id);
          return (
            <button key={p.id} className={cx('row gap-12 area-pick-row state', on && 'on')} onClick={() => toggle(p.id)} aria-pressed={on}>
              <Icon name={on ? 'checkBox' : 'checkBoxOff'} className="area-pick-box" />
              <Glyph v={p.emoji} />
              <span className="t-bl grow ellipsis" style={{ textAlign: 'left' }}>{p.name}</span>
              {other && other.id !== area.id && <span className="t-bs c-muted ellipsis" style={{ maxWidth: 140 }}>{on ? 'moves from' : 'in'} {other.name}</span>}
            </button>
          );
        })}
        {!projects.length && <span className="t-bm c-muted" style={{ padding: '8px 0' }}>No projects yet.</span>}
      </div>
      <div className="dialog-actions"><span className="t-bs c-muted">{sel.length} picked</span><span className="spacer" /><Btn kind="text" onClick={onClose}>Cancel</Btn><Btn onClick={() => { ar.setProjects(area.id, sel); onClose(); }}>Save</Btn></div>
    </Dialog>
  );
}
