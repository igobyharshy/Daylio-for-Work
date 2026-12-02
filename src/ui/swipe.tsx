// SwipeRow: slide a row sideways to act on it (touch and mouse). The action under the row shows as you slide,
// and it fires once you pass about a third of the row. Used by Needs reflection (right = skip, left = snooze)
// and by notifications (either way = clear).
import { useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { cx } from './kit';

export interface SwipeAction { label: string; icon: IconName; tone: 'primary' | 'tertiary' | 'neutral' | 'error'; run: () => void }

export function SwipeRow({ right, left, children, className, label }: {
  /** sliding to the right reveals and runs this */
  right?: SwipeAction;
  /** sliding to the left reveals and runs this */
  left?: SwipeAction;
  children: ReactNode; className?: string; label?: string;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const s = useRef<{ x: number; y: number; id: number; mode: 'idle' | 'slide' | 'scroll'; dx: number; w: number } | null>(null);
  const [dir, setDir] = useState<'r' | 'l' | null>(null);
  const [armed, setArmed] = useState(false);
  const set = (dx: number, anim = false) => {
    const el = inner.current; if (!el) return;
    el.style.transition = anim ? 'transform 180ms var(--ease)' : 'none';
    el.style.transform = dx ? `translateX(${dx}px)` : '';
  };
  const reset = () => { set(0, true); setDir(null); setArmed(false); };
  return (
    <div className={cx('swipe', dir && 'on-' + dir, armed && 'armed', className)} aria-label={label}>
      {right && <div className={cx('swipe-bg r', 'tone-' + right.tone)} aria-hidden><Icon name={right.icon} size={20} />{right.label}</div>}
      {left && <div className={cx('swipe-bg l', 'tone-' + left.tone)} aria-hidden>{left.label}<Icon name={left.icon} size={20} /></div>}
      <div ref={inner} className="swipe-fg"
        onPointerDown={e => {
          if (e.button !== 0 || (e.target as HTMLElement).closest('input, textarea, a, [data-no-swipe]')) return;
          s.current = { x: e.clientX, y: e.clientY, id: e.pointerId, mode: 'idle', dx: 0, w: e.currentTarget.offsetWidth };
        }}
        onPointerMove={e => {
          const st = s.current; if (!st || st.id !== e.pointerId) return;
          let dx = e.clientX - st.x; const dy = e.clientY - st.y;
          if (st.mode === 'idle') {
            if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { st.mode = 'scroll'; return; }
            if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) { st.mode = 'slide'; e.currentTarget.setPointerCapture(e.pointerId); } else return;
          }
          if (st.mode !== 'slide') return;
          if ((dx > 0 && !right) || (dx < 0 && !left)) dx = dx / 6; // nothing that way: just a little give
          st.dx = dx; set(dx);
          setDir(dx > 0 ? 'r' : dx < 0 ? 'l' : null);
          setArmed(Math.abs(dx) > st.w * 0.33 && (dx > 0 ? !!right : !!left));
        }}
        onPointerUp={e => {
          const st = s.current; s.current = null; if (!st || st.mode !== 'slide') return;
          // the click that follows a slide isn't a tap
          const stop = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
          window.addEventListener('click', stop, { capture: true, once: true });
          setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 300);
          const act = Math.abs(st.dx) > st.w * 0.33 ? (st.dx > 0 ? right : left) : undefined;
          if (!act) { reset(); return; }
          set(st.dx > 0 ? st.w : -st.w, true);
          setTimeout(() => { act.run(); reset(); }, 180);
        }}
        onPointerCancel={() => { s.current = null; reset(); }}>
        {children}
      </div>
    </div>
  );
}
