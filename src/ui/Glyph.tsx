// A project's or ladder's icon: an emoji ("🏋️") or a Material icon stored as "md:FitnessCenter".
// The Material icon data (4,000+ icons) is its own file, loaded the first time an icon is needed.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
const cx = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(' ');

type MdData = Record<string, string>;
let cache: MdData | null = null;
let loading: Promise<MdData> | null = null;
const waiting = new Set<() => void>();
export function loadMdIcons(): Promise<MdData> {
  if (cache) return Promise.resolve(cache);
  loading ??= import('../data/mdIcons.json').then(m => { cache = (m.default ?? m) as MdData; waiting.forEach(f => f()); return cache; });
  return loading;
}
export function useMdIcons(): MdData | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (cache) return;
    const f = () => force(n => n + 1);
    waiting.add(f); loadMdIcons();
    return () => { waiting.delete(f); };
  }, []);
  return cache;
}

export const isMd = (v?: string | null): v is string => !!v && v.startsWith('md:');
/** for places that can only show text (a line of meta text): the emoji, or nothing for a Material icon */
export const emojiText = (v?: string | null) => (isMd(v) ? '' : v ?? '');

export function MdSvg({ name, size, className, style }: { name: string; size?: number | string; className?: string; style?: CSSProperties }) {
  const d = useMdIcons();
  const inner = d?.[name];
  return (
    <svg className={cx('glyph-md', className)} viewBox="0 0 24 24" fill="currentColor" aria-hidden width={size ?? '1em'} height={size ?? '1em'} style={style}
      dangerouslySetInnerHTML={inner ? { __html: inner } : undefined} />
  );
}

/** Use in place of a bare emoji span. Size comes from font-size, like an emoji. */
export function Glyph({ v, className, style }: { v: string; className?: string; style?: CSSProperties }) {
  if (isMd(v)) return <span className={cx('glyph', className)} style={style}><MdSvg name={v.slice(3)} /></span>;
  return <span className={cx('emoji', className)} style={style}>{v}</span>;
}
