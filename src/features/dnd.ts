import { useCallback, useEffect, useRef } from 'react';
import { movingWith } from './selection';

/**
 * Pointer-based drag and drop for task lists and boards (mouse, pen and touch).
 * - Draggables: spread `dragProps(id)` on the element (it gets data-drag-id).
 *   Mouse drags start after a 6px move anywhere on the item; touch drags start from an element with [data-drag-handle],
 *   or anywhere on the item after a long press (~0.4 s). A long press released without moving fires `ot-longpress` on the item.
 * - Drop zones: any element with data-drop-group="<name>" whose children are the draggables in order.
 * onDrop(id, group, beforeId, ids) — beforeId is the item it was dropped above (null = end of the group). ids: everything
 * that moves (several when the dragged item is one of several picked with Ctrl/Shift-click; see selection.ts).
 */
export function useDragSort(onDrop: (id: string, group: string, beforeId: string | null, ids: string[]) => void) {
  const cb = useRef(onDrop); cb.current = onDrop;
  const st = useRef<{ id: string; el: HTMLElement; x: number; y: number; dx: number; dy: number; ghost?: HTMLElement; active: boolean; target?: { group: string; before: string | null }; lx: number; ly: number; timer?: number; long?: boolean; travelled?: boolean } | null>(null);
  const noScroll = useCallback((ev: TouchEvent) => { if (ev.cancelable) ev.preventDefault(); }, []);

  const clearMarks = () => {
    document.querySelectorAll('.drop-before, .drop-end, .drop-over').forEach(n => n.classList.remove('drop-before', 'drop-end', 'drop-over'));
  };

  const move = useCallback((e: PointerEvent) => {
    const s = st.current; if (!s) return;
    if (s.long && Math.hypot(e.clientX - s.x, e.clientY - s.y) >= 8) s.travelled = true;
    if (!s.active) {
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
      lift(s);
    }
    track(s, e);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const lift = (s: NonNullable<typeof st.current>) => {
      s.active = true;
      const r = s.el.getBoundingClientRect();
      const g = s.el.cloneNode(true) as HTMLElement;
      g.classList.add('drag-ghost');
      // dragging several picked items: one ghost with a count, the others fade where they are
      const many = movingWith(s.id);
      if (many.length > 1) {
        g.dataset.count = String(many.length); g.classList.add('many');
        many.forEach(id => document.querySelectorAll<HTMLElement>(`[data-drag-id="${id}"]`).forEach(n => n.classList.add('dragging')));
      }
      Object.assign(g.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', pointerEvents: 'none', zIndex: '100', margin: '0' });
      document.body.appendChild(g);
      s.ghost = g; s.dx = s.x - r.left; s.dy = s.y - r.top;
      s.el.classList.add('dragging');
      document.body.classList.add('is-dragging');
      // auto-scroll the page (and a board sideways) when dragging near an edge
      s.timer = window.setInterval(() => {
        const c = st.current; if (!c) return;
        const main = document.querySelector('.main') as HTMLElement | null;
        const r = main?.getBoundingClientRect();
        if (main && r) {
          if (c.ly < r.top + 72) main.scrollTop -= 14;
          else if (c.ly > r.bottom - 72) main.scrollTop += 14;
        }
        const board = (document.elementFromPoint(c.lx, c.ly) as HTMLElement | null)?.closest('.board') as HTMLElement | null;
        if (board) { const b = board.getBoundingClientRect(); if (c.lx < b.left + 60) board.scrollLeft -= 14; else if (c.lx > b.right - 60) board.scrollLeft += 14; }
      }, 16);
  };

  const track = (s: NonNullable<typeof st.current>, e: PointerEvent) => {
    s.lx = e.clientX; s.ly = e.clientY;
    e.preventDefault();
    if (s.ghost) { s.ghost.style.left = e.clientX - s.dx + 'px'; s.ghost.style.top = e.clientY - s.dy + 'px'; }
    clearMarks();
    const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const zone = under?.closest('[data-drop-group]') as HTMLElement | null;
    if (!zone) { s.target = undefined; return; }
    const items = Array.from(zone.querySelectorAll<HTMLElement>('[data-drag-id]')).filter(n => n !== s.el && !n.classList.contains('dragging') && n.closest('[data-drop-group]') === zone);
    let next: HTMLElement | undefined;
    if (zone.hasAttribute('data-drop-grid')) {
      // cards in rows and columns: drop before the card whose left half you're over, after it if you're over its right half
      const hit = items.find(n => { const r = n.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
      if (hit) { const r = hit.getBoundingClientRect(); next = e.clientX < r.left + r.width / 2 ? hit : items[items.indexOf(hit) + 1]; }
      else next = items.find(n => { const r = n.getBoundingClientRect(); return e.clientY < r.top || (e.clientY <= r.bottom && e.clientX < r.left); });
    } else next = items.find(n => { const r = n.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    s.target = { group: zone.dataset.dropGroup!, before: next?.dataset.dragId ?? null };
    zone.classList.add('drop-over');
    if (next) next.classList.add('drop-before'); else zone.classList.add('drop-end');
  };

  const end = useCallback(() => {
    const s = st.current; st.current = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('touchmove', noScroll);
    if (!s) return;
    window.clearInterval(s.timer);
    clearMarks();
    s.el.classList.remove('dragging');
    document.querySelectorAll('.dragging').forEach(n => n.classList.remove('dragging'));
    document.body.classList.remove('is-dragging');
    s.ghost?.remove();
    if (s.active) {
      // swallow the click that follows a drag
      const stop = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 50);
      // a long press that never moved is a "show the menu" gesture, not a drop
      if (s.long && !s.travelled) { s.el.dispatchEvent(new CustomEvent('ot-longpress', { bubbles: true })); return; }
      const ids = movingWith(s.id);
      if (s.target && !ids.includes(s.target.before ?? '')) cb.current(s.id, s.target.group, s.target.before, ids);
    }
  }, [move, noScroll]);

  useEffect(() => () => { end(); }, [end]);

  const dragProps = useCallback((id: string) => ({
    'data-drag-id': id,
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement;
      const handle = !!t.closest('[data-drag-handle]');
      const blocker = t.closest('button, input, textarea, a, [role="button"], .no-drag');
      if (!handle && blocker && !blocker.hasAttribute('data-drag-ok')) return;
      if (e.pointerType !== 'mouse' && !handle) {
        // touch: hold to pick up; moving first means the finger is scrolling
        const el = e.currentTarget, x = e.clientX, y = e.clientY;
        let lx = x, ly = y;
        const early = (ev: PointerEvent) => { lx = ev.clientX; ly = ev.clientY; if (Math.hypot(lx - x, ly - y) > 8) abort(); };
        const abort = () => { window.clearTimeout(wait); window.removeEventListener('pointermove', early); window.removeEventListener('pointerup', abort); window.removeEventListener('pointercancel', abort); };
        const wait = window.setTimeout(() => {
          abort();
          const s: NonNullable<typeof st.current> = { id, el, x, y, dx: 0, dy: 0, active: false, lx, ly, long: true, travelled: false };
          st.current = s;
          lift(s);
          if (s.ghost) { s.ghost.classList.add('lifted'); s.ghost.style.left = lx - s.dx + 'px'; s.ghost.style.top = ly - s.dy + 'px'; }
          try { navigator.vibrate?.(12); } catch { /* no vibration */ }
          window.addEventListener('touchmove', noScroll, { passive: false });
          window.addEventListener('pointermove', move, { passive: false });
          window.addEventListener('pointerup', end);
          window.addEventListener('pointercancel', end);
        }, 380);
        window.addEventListener('pointermove', early);
        window.addEventListener('pointerup', abort);
        window.addEventListener('pointercancel', abort);
        return;
      }
      st.current = { id, el: e.currentTarget, x: e.clientX, y: e.clientY, dx: 0, dy: 0, active: false, lx: e.clientX, ly: e.clientY };
      window.addEventListener('pointermove', move, { passive: false });
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    },
  }), [move, end, noScroll]);

  return dragProps;
}
