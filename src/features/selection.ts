// Picking several tasks (or several steps) on a computer: Ctrl/⌘-click adds or removes one, Shift-click takes
// everything between the last pick and this one (in the order you see them). Drag any picked one and they all
// move together; the bar at the bottom can set their status, finish them, or put them in My Day.
// Rows opt in with data-sel-id / data-sel-kind and the 'sel-multi' class when picked.
import { useSyncExternalStore } from 'react';

export type SelKind = 'task' | 'step';
let ids: string[] = [];
let kind: SelKind = 'task';
let anchor: string | null = null;
const subs = new Set<() => void>();
let snap: { ids: string[]; kind: SelKind } = { ids, kind };
const emit = () => { snap = { ids, kind }; subs.forEach(f => f()); };

export function useSelection() {
  return useSyncExternalStore(cb => { subs.add(cb); return () => subs.delete(cb); }, () => snap);
}
export const isPicked = (id: string) => ids.includes(id);
export function clearSelection() { if (!ids.length) return; ids = []; anchor = null; emit(); }
export function setSelection(next: string[], k: SelKind = kind) { ids = next; kind = k; emit(); }

/** the rows of this kind, in the order they're on screen */
const onScreen = (k: SelKind) => Array.from(document.querySelectorAll<HTMLElement>(`[data-sel-kind="${k}"][data-sel-id]`)).map(n => n.dataset.selId!);

/**
 * Call from a row's click. Returns true when the click was a pick (Ctrl/⌘ or Shift): don't open the row then.
 * A plain click while things are picked just clears the picks (and the row opens as usual).
 */
export function pickClick(e: React.MouseEvent | MouseEvent, id: string, k: SelKind): boolean {
  const add = e.ctrlKey || e.metaKey, range = e.shiftKey;
  if (!add && !range) { clearSelection(); return false; }
  e.preventDefault(); e.stopPropagation();
  if (k !== kind) { ids = []; anchor = null; kind = k; }
  if (range && anchor) {
    const order = [...new Set(onScreen(k))];
    const a = order.indexOf(anchor), b = order.indexOf(id);
    if (a >= 0 && b >= 0) {
      const span = order.slice(Math.min(a, b), Math.max(a, b) + 1);
      ids = add ? [...new Set([...ids, ...span])] : [...new Set([...ids.filter(x => x === anchor), ...span])];
      emit();
      return true;
    }
  }
  // Ctrl/⌘ (or the first Shift-click): toggle this one. The row that was open counts as picked too.
  ids = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
  anchor = id;
  emit();
  return true;
}

/** Shift-clicks shouldn't select the text on the rows */
export const noTextPick = (e: React.MouseEvent) => { if (e.shiftKey) e.preventDefault(); };

/** what's moving when you drag `id`: every pick (on-screen order) if it's one of them, otherwise just it */
export function movingWith(id: string): string[] {
  if (ids.length < 2 || !ids.includes(id)) return [id];
  const order = onScreen(kind).filter(x => ids.includes(x));
  return order.length ? [...new Set(order)] : ids;
}
