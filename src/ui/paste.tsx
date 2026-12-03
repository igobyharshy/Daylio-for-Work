import { useEffect, useRef, type RefObject } from 'react';
import { Btn, IBtn } from './kit';
import { Icon } from './Icon';

/** Lines of a pasted list, with bullets, numbers and checkboxes removed. Null when it's just one line.
 *  Handles lists copied from Notion, ChatGPT, Google Docs, Markdown, Trello and plain notes. */
export function splitPastedList(text: string | null | undefined): string[] | null {
  if (!text || !/\r|\n/.test(text.trim())) return null;
  const items = text.split(/\r\n|\r|\n|\u2028/).map(cleanLine).filter(Boolean);
  return items.length >= 2 ? items.slice(0, 100) : null;
}
const cleanLine = (l: string) => l
  .replace(/^\s*#{1,6}\s+/, '')                                   // markdown headings
  .replace(/^\s*(?:[-*+•◦▪▫‣⁃–—·●○■□►▸➤✓✔☐☑✅]|\d{1,3}[.)]|[a-zA-Z][.)](?=\s))\s*/, '') // bullet, "1." "1)" "a)"
  .replace(/^\[(?: |x|X)?\]\s*/, '')                              // "[ ]" / "[x]" checkboxes
  .replace(/^(\*\*|__)(.+)\1$/, '$2')                             // **bold line**
  .replace(/\s+/g, ' ')
  .trim();

/** Catch a multi-line paste in a single-line box (keyboard paste, the context menu, or a phone keyboard's
 *  clipboard chip) before the browser squashes it into one line. */
export function useListPaste(ref: RefObject<HTMLInputElement | null>, onList: (items: string[]) => void, enabled = true) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const take = (e: Event, text: string | null | undefined) => {
      const items = splitPastedList(text);
      if (!items) return;
      e.preventDefault();
      onList(items);
    };
    const onPaste = (e: ClipboardEvent) => take(e, e.clipboardData?.getData('text/plain'));
    const onBefore = (e: InputEvent) => {
      if (e.inputType === 'insertFromPaste' || e.inputType === 'insertText' || e.inputType === 'insertReplacementText')
        take(e, e.data ?? e.dataTransfer?.getData('text/plain'));
    };
    el.addEventListener('paste', onPaste);
    el.addEventListener('beforeinput', onBefore);
    return () => { el.removeEventListener('paste', onPaste); el.removeEventListener('beforeinput', onBefore); };
  });
}

/** Several at once (pasted, or started with Shift+Enter): one editable row per item.
 *  In a row: Shift+Enter adds a row below, Enter adds them all, Backspace on an empty row removes it,
 *  Esc leaves list mode. Pasting a list into a row adds its lines there. Empty rows are skipped. */
export function PastedList({ items, noun, onChange, onAdd, onCancel }: { items: string[]; noun: [string, string]; onChange: (items: string[]) => void; onAdd: () => void; onCancel: () => void }) {
  const real = items.filter(x => x.trim()).length;
  const word = real === 1 ? noun[0] : noun[1];
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  // started with Shift+Enter (or Several): the empty last row gets the cursor straight away
  const want = useRef<number | null>(items.length && !items[items.length - 1].trim() ? items.length - 1 : null);
  // a new empty row (Shift+Enter) gets the cursor
  const prevLen = useRef(items.length);
  useEffect(() => {
    if (items.length > prevLen.current && !items[items.length - 1].trim() && want.current == null) want.current = items.length - 1;
    prevLen.current = items.length;
    if (want.current != null) { const el = refs.current[want.current]; if (el) { el.focus(); const n = el.value.length; el.setSelectionRange(n, n); } want.current = null; }
  });
  const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  const set = (i: number, v: string) => onChange(items.map((x, j) => j === i ? v : x));
  const insertAfter = (i: number, more: string[]) => { want.current = i + more.length; onChange([...items.slice(0, i + 1), ...more, ...items.slice(i + 1)]); };
  const remove = (i: number) => { const n = items.filter((_, j) => j !== i); if (!n.length) { onCancel(); return; } want.current = Math.max(0, i - 1); onChange(n); };
  return (
    <div className="paste-list" role="region" aria-label={`List: ${real} ${word}`}>
      <div className="paste-head">
        <Icon name="bullets" size={18} />
        <span className="t-ls grow">One {noun[0]} per line<span className="t-bs c-muted paste-keys"> · Shift+Enter for another · Enter adds all</span></span>
        <Btn kind="text" onPointerDown={e => e.preventDefault()} onClick={onCancel}>Cancel</Btn>
        <Btn disabled={!real} onPointerDown={e => e.preventDefault()} onClick={onAdd}>Add {real} {word}</Btn>
      </div>
      <ol className="paste-items">
        {items.map((x, i) => (
          <li key={i}>
            <input ref={el => { refs.current[i] = el; }} className="paste-in t-bm" value={x} placeholder={i === items.length - 1 ? `Another ${noun[0]}` : ''} aria-label={`${noun[0]} ${i + 1}`} enterKeyHint={touch ? 'next' : 'enter'}
              onChange={e => set(i, e.target.value)}
              onPaste={e => { const more = splitPastedList(e.clipboardData.getData('text/plain')); if (!more) return; e.preventDefault(); if (x.trim()) insertAfter(i, more); else { want.current = i + more.length - 1; onChange([...items.slice(0, i), ...more, ...items.slice(i + 1)]); } }}
              onKeyDown={e => {
                // keyboards: Shift+Enter = another row, Enter = add them all. Touch keyboards have no Shift:
                // there Enter gives another row (an empty row's Enter adds them all), and the button adds them.
                if (e.key === 'Enter' && (e.shiftKey || (touch && x.trim()))) { e.preventDefault(); insertAfter(i, ['']); }
                else if (e.key === 'Enter') { e.preventDefault(); if (real) onAdd(); }
                else if (e.key === 'Backspace' && !x && items.length > 1) { e.preventDefault(); remove(i); }
                else if (e.key === 'ArrowDown' && i < items.length - 1) { e.preventDefault(); refs.current[i + 1]?.focus(); }
                else if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); refs.current[i - 1]?.focus(); }
                else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
              }} />
            <IBtn sm icon="close" label={`Leave out “${x || 'this one'}”`} onPointerDown={e => e.preventDefault()} onClick={() => remove(i)} />
          </li>
        ))}
      </ol>
      <button className="paste-more state t-bm" onPointerDown={e => e.preventDefault()} onClick={() => insertAfter(items.length - 1, [''])}><Icon name="add" size={18} />Another {noun[0]}</button>
    </div>
  );
}
