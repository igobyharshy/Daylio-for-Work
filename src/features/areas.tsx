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
  const move = (id: string, dir: -1 | 1) => st.updateSettings(s => {
    const l = [...(s.areas ?? [])], i = l.findIndex(a => a.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= l.length) return {};
    [l[i], l[j]] = [l[j], l[i]];
    return { areas: l };
  });
  return { areas, map, areaOf, setArea, add, update, remove, move };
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

/** rename, reorder and remove areas (projects in a removed area keep going, with no area) */
export function ManageAreasDialog({ onClose }: { onClose: () => void }) {
  const ar = useAreas();
  const st = useStore();
  const [edit, setEdit] = useState<Area | 'new' | null>(null);
  const count = (id: string) => st.projects.filter(p => !p.archived && ar.map[p.id] === id).length;
  return (
    <Dialog onClose={onClose} width={480} label="Areas">
      <span className="t-hs">Areas</span>
      <span className="t-bm c-muted">The parts of your life. Put each project in one, then group Projects and make My Day views by area.</span>
      <div className="col area-list">
        {ar.areas.map((a, i) => (
          <div key={a.id} className="row gap-8 area-row">
            <AreaLabel a={a} />
            <span className="t-bs c-muted grow">{count(a.id)} {count(a.id) === 1 ? 'project' : 'projects'}</span>
            <IBtn sm icon="arrowUp" label="Move up" disabled={i === 0} onClick={() => ar.move(a.id, -1)} />
            <IBtn sm icon="arrowDown" label="Move down" disabled={i === ar.areas.length - 1} onClick={() => ar.move(a.id, 1)} />
            <IBtn sm icon="edit" label={`Rename ${a.name}`} onClick={() => setEdit(a)} />
            <IBtn sm icon="trash" label={`Remove ${a.name}`} onClick={() => ar.remove(a.id)} />
          </div>
        ))}
        {!ar.areas.length && <span className="t-bm c-muted" style={{ padding: '8px 0' }}>No areas yet.</span>}
      </div>
      <div className="dialog-actions"><Btn kind="tonal" icon="add" onClick={() => setEdit('new')}>New area</Btn><span className="spacer" /><Btn onClick={onClose}>Done</Btn></div>
      {edit && <AreaDialog initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)}
        onSave={(name, emoji) => { if (edit === 'new') ar.add(name, emoji); else ar.update(edit.id, { name: name.trim(), emoji }); setEdit(null); }} />}
    </Dialog>
  );
}
