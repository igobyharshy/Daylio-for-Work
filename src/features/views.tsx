// My Day views: tabs like Notion's database views. "All" is built in (it can be hidden, not deleted);
// every other view shows only the tasks of some areas and/or projects, e.g. "Work life" or "Personal".
// The view also narrows "Plan" (what's due but not on My Day) and the timeline.
import { useState } from 'react';
import { useStore } from '../lib/store';
import { uid } from '../lib/time';
import type { MyDayView, Settings, Task } from '../lib/types';
import { Btn, Chip, Dialog, Field, IBtn, MenuList, Popover, cx, useAnchor } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { useToast } from '../ui/Toast';
import { AreaLabel, AreaProjectsDialog, ManageAreasDialog, useAreas } from './areas';
import { useDragSort } from './dnd';

const KEY = 'ot-myday-tab';

/** does a task belong in this view? (no view = All) */
export function inView(t: Task, v: MyDayView | undefined, s: Settings) {
  if (!v || (!v.areas.length && !v.projects.length)) return true;
  if (!t.projectId) return false;
  return v.projects.includes(t.projectId) || v.areas.includes(s.projectAreas?.[t.projectId] ?? '');
}

/** the view this device is on. "All" when it's hidden falls back to the first view. */
export function useMyDayTab() {
  const st = useStore();
  const views = st.settings.myDayViews ?? [];
  const allHidden = !!st.settings.myDayAllHidden && views.length > 0;
  const [id, setIdS] = useState<string>(() => { try { return localStorage.getItem(KEY) || 'all'; } catch { return 'all'; } });
  const setId = (v: string) => { setIdS(v); try { localStorage.setItem(KEY, v); } catch { /* ignore */ } };
  let view = views.find(v => v.id === id);
  if (!view && (id !== 'all' || allHidden)) view = allHidden ? views[0] : undefined;
  const activeId = view?.id ?? 'all';
  return { views, view, activeId, setId, allHidden, test: (t: Task) => inView(t, view, st.settings) };
}

export function ViewTabs({ tab }: { tab: ReturnType<typeof useMyDayTab> }) {
  const st = useStore();
  const toast = useToast();
  const [edit, setEdit] = useState<MyDayView | 'new' | null>(null);
  const ma = useAnchor();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const save = (views: MyDayView[], extra: Partial<Settings> = {}) => st.updateSettings({ myDayViews: views, ...extra });
  const views = tab.views;
  // drag a tab sideways to reorder (long-press on touch); "All" stays first
  const drag = useDragSort((id, _g, before) => {
    const moving = views.find(v => v.id === id); if (!moving) return;
    const rest = views.filter(v => v.id !== id);
    const at = before ? rest.findIndex(v => v.id === before) : rest.length;
    rest.splice(at < 0 ? rest.length : at, 0, moving);
    save(rest);
  });
  if (!views.length && !edit) {
    // no views yet: just a quiet way to make one
    return <div className="vtabs-empty"><Btn kind="text" icon="views" onClick={() => setEdit('new')}>Add a view</Btn></div>;
  }
  const openMenu = (e: React.MouseEvent, vid: string) => { e.preventDefault(); e.stopPropagation(); setMenuFor(vid); ma.open(e as never); };
  const cur = views.find(v => v.id === menuFor);
  return (
    <>
      {views.length > 0 && (
        <div className="vtabs" role="tablist" aria-label="My Day views" data-drop-group="vtabs" data-drop-grid>
          {!tab.allHidden && (
            <button role="tab" aria-selected={tab.activeId === 'all'} className={cx('vtab state', tab.activeId === 'all' && 'on')}
              onClick={e => tab.activeId === 'all' ? openMenu(e, 'all') : tab.setId('all')} onContextMenu={e => openMenu(e, 'all')}>
              All{tab.activeId === 'all' && <Icon name="chevDown" size={16} />}
            </button>
          )}
          {views.map(v => (
            <button key={v.id} {...drag(v.id)} data-drag-ok role="tab" aria-selected={tab.activeId === v.id} className={cx('vtab state', tab.activeId === v.id && 'on')}
              onClick={e => tab.activeId === v.id ? openMenu(e, v.id) : tab.setId(v.id)} onContextMenu={e => openMenu(e, v.id)}>
              <span className="ellipsis">{v.name}</span>{tab.activeId === v.id && <Icon name="chevDown" size={16} />}
            </button>
          ))}
          <IBtn icon="add" label="Add a view" onClick={() => setEdit('new')} />
        </div>
      )}
      {ma.isOpen && menuFor && (
        <Popover anchor={ma.el} onClose={ma.close} placement="below-start">
          <MenuList width={240} onClose={ma.close} items={menuFor === 'all' ? [
            { label: 'All tasks' },
            { t: 'Hide “All”', ic: 'eyeOff' as const, disabled: !views.length, sub: views.length ? 'Bring it back from any view’s menu' : 'Add a view first', onClick: () => { st.updateSettings({ myDayAllHidden: true }); tab.setId(views[0].id); } },
          ] : [
            { label: cur?.name ?? 'View' },
            { t: 'Edit view…', ic: 'edit' as const, keepOpen: true, onClick: () => { ma.close(); if (cur) setEdit(cur); } },
            ...(tab.allHidden ? [{ t: 'Show “All” again', ic: 'eye' as const, onClick: () => st.updateSettings({ myDayAllHidden: false }) }] : []),
            { divider: true },
            { t: 'Delete view', ic: 'trash' as const, danger: true, onClick: () => {
              const before = views, wasHidden = st.settings.myDayAllHidden;
              const rest = views.filter(v => v.id !== menuFor);
              save(rest, rest.length ? {} : { myDayAllHidden: false });
              tab.setId('all');
              toast.show(`Deleted “${cur?.name}”`, { icon: 'trash', action: { label: 'Undo', onClick: () => st.updateSettings({ myDayViews: before, myDayAllHidden: wasHidden }) } });
            } },
          ]} />
        </Popover>
      )}
      {edit && <ViewDialog initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSave={v => {
        const exists = views.some(x => x.id === v.id);
        save(exists ? views.map(x => (x.id === v.id ? v : x)) : [...views, v]);
        tab.setId(v.id);
        setEdit(null);
      }} />}
    </>
  );
}

/** make or change a view: its name, then the areas and/or projects it shows */
function ViewDialog({ initial, onClose, onSave }: { initial?: MyDayView; onClose: () => void; onSave: (v: MyDayView) => void }) {
  const st = useStore();
  const ar = useAreas();
  const [v, setV] = useState<MyDayView>(initial ?? { id: uid(), name: '', areas: [], projects: [] });
  const [manage, setManage] = useState(false);
  const projects = st.projects.filter(p => !p.archived);
  const toggle = (k: 'areas' | 'projects', id: string) => setV(x => ({ ...x, [k]: x[k].includes(id) ? x[k].filter(y => y !== id) : [...x[k], id] }));
  const viaArea = (pid: string) => v.areas.includes(ar.map[pid] ?? '');
  const groups = [...ar.areas.map(a => ({ a, list: projects.filter(p => !p.isInbox && ar.map[p.id] === a.id) })), { a: undefined, list: projects.filter(p => p.isInbox || !ar.areas.some(a => a.id === ar.map[p.id])) }].filter(g => g.list.length || (g.a && v.areas.includes(g.a.id)));
  const [fill, setFill] = useState<string | null>(null);
  const fillArea = ar.areas.find(a => a.id === fill);
  const ok = v.name.trim() && (v.areas.length || v.projects.length);
  return (
    <Dialog onClose={onClose} width={560} label={initial ? 'Edit view' : 'New view'} className="view-dialog">
      <span className="t-hs">{initial ? 'Edit view' : 'New view'}</span>
      <Field label="Name" value={v.name} onChange={name => setV(x => ({ ...x, name }))} placeholder="Work life, Personal…" autoFocus={!initial} />
      <div className="col gap-8">
        <div className="row gap-8"><span className="t-ts grow">Areas</span><Btn kind="text" icon="edit" onClick={() => setManage(true)}>{ar.areas.length ? 'Manage' : 'Add areas'}</Btn></div>
        {ar.areas.length ? (
          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
            {ar.areas.map(a => <Chip key={a.id} sel={v.areas.includes(a.id)} emoji={a.emoji} icon={a.emoji ? undefined : 'category'} onClick={() => toggle('areas', a.id)}>{a.name}</Chip>)}
          </div>
        ) : <span className="t-bs c-muted">Group projects into areas of your life (Projects → Areas, or a project’s ⋮ menu), then pick whole areas here.</span>}
      </div>
      <div className="col gap-8">
        <span className="t-ts">Projects</span>
        <span className="t-bs c-muted" style={{ marginTop: -4 }}>Add single projects too. Projects in a picked area are already in.</span>
        <div className="col gap-12 view-projects">
          {groups.map(g => (
            <div key={g.a?.id ?? 'none'} className="col gap-6">
              {ar.areas.length > 0 && <span className="t-bs c-muted"><AreaLabel a={g.a} muted={!g.a} /></span>}
              <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                {!g.list.length && g.a && <span className="row gap-8 t-bs c-muted">No projects in this area yet<Btn kind="text" icon="add" onClick={() => setFill(g.a!.id)}>Add projects</Btn></span>}
                {g.list.map(p => <Chip key={p.id} emoji={p.emoji} sel={v.projects.includes(p.id) || viaArea(p.id)} className={viaArea(p.id) ? 'via-area' : undefined} title={viaArea(p.id) ? 'In because its area is picked' : undefined} onClick={() => { if (!viaArea(p.id)) toggle('projects', p.id); }}>{p.name}</Chip>)}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="dialog-actions"><span className="t-bs c-muted">{!v.name.trim() ? 'Give it a name.' : !(v.areas.length || v.projects.length) ? 'Pick at least one area or project.' : ''}</span><span className="spacer" />
        <Btn kind="text" onClick={onClose}>Cancel</Btn><Btn disabled={!ok} onClick={() => onSave({ ...v, name: v.name.trim() })}>{initial ? 'Save' : 'Add view'}</Btn></div>
      {manage && <ManageAreasDialog onClose={() => setManage(false)} />}
      {fillArea && <AreaProjectsDialog area={fillArea} onClose={() => setFill(null)} />}
    </Dialog>
  );
}

/** a view made of areas that have no projects yet shows nothing (not even "Plan"). Say so, and let you fill it. */
export function ViewEmptyNote({ view }: { view?: MyDayView }) {
  const st = useStore();
  const ar = useAreas();
  const [pick, setPick] = useState<string | null>(null);
  if (!view) return null;
  const live = st.projects.filter(p => !p.archived);
  const hasAny = view.projects.some(id => live.some(p => p.id === id)) || live.some(p => view.areas.includes(ar.map[p.id] ?? ''));
  if (hasAny) return null;
  const empty = ar.areas.filter(a => view.areas.includes(a.id));
  const area = ar.areas.find(a => a.id === pick);
  return (
    <div className="plan-line view-note">
      <Icon name="category" />
      <span className="t-bm grow">{empty.length
        ? `${empty.map(a => a.name).join(' and ')} ${empty.length === 1 ? 'has' : 'have'} no projects yet, so “${view.name}” is empty.`
        : `“${view.name}” has no projects.`}</span>
      {empty.map(a => <Btn key={a.id} kind="tonal" icon="add" onClick={() => setPick(a.id)}>{empty.length === 1 ? 'Add projects' : a.name}</Btn>)}
      {area && <AreaProjectsDialog area={area} onClose={() => setPick(null)} />}
    </div>
  );
}
