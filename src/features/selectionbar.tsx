// The bar that shows while several tasks (or steps) are picked with Ctrl/Shift-click: act on all of them at once.
import { useEffect } from 'react';
import { useStore } from '../lib/store';
import { isDone, todayISO } from '../lib/time';
import { Btn, IBtn, MenuList, Popover, useAnchor } from '../ui/kit';
import { useToast } from '../ui/Toast';
import { clearSelection, setSelection, useSelection } from './selection';

export function SelectionBar() {
  const st = useStore();
  const toast = useToast();
  const sel = useSelection();
  const sa = useAnchor();
  // Esc, or a plain click away from the picked rows and this bar, lets go
  useEffect(() => {
    if (!sel.ids.length) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') clearSelection(); };
    const down = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (e.shiftKey || e.ctrlKey || e.metaKey || el.closest('[data-sel-id], .sel-bar, .popover, .scrim, .snackbar')) return;
      clearSelection();
    };
    window.addEventListener('keydown', key); window.addEventListener('pointerdown', down, true);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('pointerdown', down, true); };
  }, [sel.ids.length]);
  if (sel.ids.length < 2) return null;
  const n = sel.ids.length;

  if (sel.kind === 'step') {
    const owner = st.tasks.find(t => t.steps.some(s => sel.ids.includes(s.id)));
    if (!owner) return null;
    const save = (steps: typeof owner.steps) => st.updateTask(owner.id, { steps });
    return (
      <div className="sel-bar" role="toolbar" aria-label={`${n} steps picked`}>
        <span className="t-ls sel-n">{n} steps</span>
        <Btn kind="text" icon="checkCircle" onClick={() => { save(owner.steps.map(s => sel.ids.includes(s.id) ? { ...s, done: true } : s)); clearSelection(); }}>Done</Btn>
        <Btn kind="text" icon="trash" onClick={() => { const before = owner.steps; save(before.filter(s => !sel.ids.includes(s.id))); clearSelection(); toast.show(`Deleted ${n} steps`, { icon: 'trash', action: { label: 'Undo', onClick: () => st.updateTask(owner.id, { steps: before }) } }); }}>Delete</Btn>
        <IBtn icon="close" label="Let go (Esc)" onClick={clearSelection} />
      </div>
    );
  }

  const tasks = sel.ids.map(id => st.taskById(id)).filter(Boolean) as NonNullable<ReturnType<typeof st.taskById>>[];
  if (tasks.length < 2) return null;
  const today = todayISO();
  const statuses = st.settings.taskStatuses.filter(s => s.name !== 'Archived');
  return (
    <div className="sel-bar" role="toolbar" aria-label={`${tasks.length} tasks picked`}>
      <span className="t-ls sel-n">{tasks.length} tasks</span>
      <Btn kind="text" icon="flag" onClick={e => sa.open(e)}>Status</Btn>
      <Btn kind="text" icon="checkCircle" onClick={() => { tasks.filter(t => !isDone(t)).forEach(t => st.finishTask(t.id)); toast.show(`Finished ${tasks.length} tasks`, { icon: 'checkCircle', action: { label: 'Undo', onClick: () => tasks.forEach(t => { if (!isDone(t)) st.reopenTask(t.id); }) } }); clearSelection(); }}>Done</Btn>
      <Btn kind="text" icon="sun" onClick={() => { tasks.forEach(t => { if (!t.myDayDate || t.myDayDate > today) st.updateTask(t.id, { myDayDate: today }); }); toast.show(`Added ${tasks.length} tasks to My Day`, { icon: 'sun' }); clearSelection(); }}>My Day</Btn>
      <Btn kind="text" icon="trash" onClick={() => { const undos = tasks.filter(t => !t.runStartedAt).map(t => st.removeTask(t.id)); toast.show(`Deleted ${undos.length} tasks`, { icon: 'trash', action: { label: 'Undo', onClick: () => undos.forEach(u => u()) }, duration: 6000 }); clearSelection(); }}>Delete</Btn>
      <IBtn icon="close" label="Let go (Esc)" onClick={clearSelection} />
      {sa.isOpen && <Popover anchor={sa.el} onClose={sa.close} placement="above-start"><MenuList width={220} onClose={sa.close} items={[{ label: `Move ${tasks.length} tasks to` }, ...statuses.map(s => ({ t: s.name, onClick: () => { tasks.forEach(t => st.setStatus(t.id, s.name)); setSelection([]); toast.show(`Moved ${tasks.length} tasks to ${s.name}`); } }))]} /></Popover>}
    </div>
  );
}
