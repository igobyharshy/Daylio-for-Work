// The icon box for projects and ladders: Emoji tab, Material icons tab, and one search for both.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Popover, Seg, cx } from './kit';
import { Icon } from './Icon';
import { Glyph, MdSvg, isMd, loadMdIcons } from './Glyph';

type EmojiRow = [string, string];
let emojiCache: EmojiRow[] | null = null;
const loadEmoji = () => (emojiCache ? Promise.resolve(emojiCache) : import('../data/emoji.json').then(m => (emojiCache = (m.default ?? m) as EmojiRow[])));

/** words people search for that aren't in the icon's own name */
const ALIASES: Record<string, string> = {
  gym: 'fitness center weights', workout: 'fitness center sports', sleep: 'bedtime hotel bed', money: 'attach money savings payments wallet', finance: 'account balance savings payments',
  hair: 'face content cut', brush: 'brush cleaning', teeth: 'sentiment dentistry', read: 'menu book auto stories', write: 'edit note create', run: 'directions run sprint', walk: 'directions walk',
  water: 'water drop local drink', food: 'restaurant lunch dining', diet: 'restaurant nutrition', code: 'code terminal', meditate: 'self improvement spa', phone: 'smartphone phone android', study: 'school menu book', music: 'music note headphones', clean: 'cleaning services', pill: 'medication vaccines',
};

type Tab = 'emoji' | 'icons';
export function IconPicker({ anchor, onClose, onPick, value, suggested }: { anchor: HTMLElement | null; onClose: () => void; onPick: (v: string) => void; value?: string; suggested?: string[] }) {
  const [tab, setTab] = useState<Tab>(isMd(value) ? 'icons' : 'emoji');
  const [q, setQ] = useState('');
  const [style, setStyle] = useState<'outline' | 'filled'>('outline');
  const [emoji, setEmoji] = useState<EmojiRow[] | null>(emojiCache);
  const [md, setMd] = useState<string[] | null>(null);
  const [limit, setLimit] = useState(240);
  const inRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => { loadEmoji().then(setEmoji); loadMdIcons().then(d => setMd(Object.keys(d))); inRef.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { setLimit(240); bodyRef.current?.scrollTo({ top: 0 }); }, [tab, q, style]);

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const expand = (w: string) => `${w} ${ALIASES[w] ?? ''}`;
  const emojiShown = useMemo(() => {
    if (!emoji) return [];
    if (!words.length) return emoji.map(r => r[0]);
    return emoji.filter(([, n]) => words.every(w => expand(w).split(' ').some(a => a && n.includes(a)))).map(r => r[0]);
  }, [emoji, q]); // eslint-disable-line
  const mdShown = useMemo(() => {
    if (!md) return [];
    const want = (n: string) => (style === 'outline' ? n.startsWith('Outline') : !n.startsWith('Outline'));
    const base = (n: string) => (n.startsWith('Outline') ? n.slice(7) : n).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return md.filter(n => want(n) && (!words.length || words.every(w => expand(w).split(' ').some(a => a && base(n).includes(a)))));
  }, [md, q, style]); // eslint-disable-line
  const list = tab === 'emoji' ? emojiShown : mdShown;

  return (
    <Popover anchor={anchor} onClose={onClose}>
      <div className="menu ipk">
        <div className="ipk-top">
          <div className="seg" role="tablist">
            {(['emoji', 'icons'] as const).map(t => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} className={cx('state', tab === t && 'on')} onClick={() => setTab(t)}>{t === 'emoji' ? 'Emoji' : 'Icons'}</button>
            ))}
          </div>
          <label className="ipk-search">
            <Icon name="search" size={18} />
            <input ref={inRef} value={q} onChange={e => setQ(e.target.value)} placeholder={tab === 'emoji' ? 'Search emoji: gym, sleep…' : 'Search icons: fitness, bed…'} aria-label="Search icons" />
            {q && <button type="button" className="ibtn sm state" aria-label="Clear search" onClick={() => { setQ(''); inRef.current?.focus(); }}><Icon name="close" size={16} /></button>}
          </label>
        </div>
        {tab === 'icons' && <div className="ipk-style"><Seg value={style} onChange={setStyle} items={[{ value: 'outline', label: 'Outlined' }, { value: 'filled', label: 'Filled' }]} /></div>}
        <div className="ipk-body" ref={bodyRef} onScroll={e => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 200) setLimit(l => Math.min(l + 240, list.length)); }}>
          {tab === 'emoji' && !q && suggested && <>
            <div className="t-lm c-muted ipk-h">Suggested</div>
            <div className="ipk-grid">{suggested.map(e => <button key={e} type="button" className={cx('ibtn state emoji', e === value && 'selected')} onClick={() => { onPick(e); onClose(); }} aria-label={`Icon ${e}`} aria-pressed={e === value}>{e}</button>)}</div>
            <div className="t-lm c-muted ipk-h">All emoji</div>
          </>}
          {(tab === 'emoji' ? !emoji : !md) && <div className="t-bm c-muted ipk-empty">Loading…</div>}
          {tab === 'emoji'
            ? <div className="ipk-grid">{emojiShown.slice(0, limit).map(e => <button key={e} type="button" className={cx('ibtn state emoji', e === value && 'selected')} onClick={() => { onPick(e); onClose(); }} aria-label={`Icon ${e}`} aria-pressed={e === value}>{e}</button>)}</div>
            : <div className="ipk-grid">{mdShown.slice(0, limit).map(n => (
                <button key={n} type="button" className={cx('ibtn state ipk-md', value === 'md:' + n && 'selected')} data-tip={n.replace(/^Outline/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2')} onClick={() => { onPick('md:' + n); onClose(); }} aria-label={`Icon ${n}`} aria-pressed={value === 'md:' + n}><MdSvg name={n} size={24} /></button>
              ))}</div>}
          {(tab === 'emoji' ? emoji : md) && !list.length && <div className="t-bm c-muted ipk-empty">Nothing matches “{q}”.</div>}
        </div>
      </div>
    </Popover>
  );
}
export { Glyph };
