// Keeps an open app on the latest release: when you come back to it (and every 10 minutes), check whether a new
// version was deployed and reload quietly. Matters most in the Android app, which can stay open for days.
import { useEffect } from 'react';

const current = () => document.querySelector<HTMLScriptElement>('script[type=module][src*="/assets/index-"]')?.getAttribute('src') ?? null;

async function newer(): Promise<boolean> {
  const mine = current();
  if (!mine) return false; // dev server
  try {
    const r = await fetch(`/index.html?v=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return false;
    const m = (await r.text()).match(/\/assets\/index-[^"']+\.js/);
    return !!m && m[0] !== mine;
  } catch { return false; }
}

/** reload only when nothing is being typed or edited, so no one loses a half-written note */
const busy = () => !!document.querySelector('.popover, .scrim, .add-panel, .ob, .log-edit') ||
  !!(document.activeElement as HTMLElement | null)?.matches?.('input, textarea, [contenteditable=true]');

export function useAutoUpdate() {
  useEffect(() => {
    let last = 0;
    const check = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 60_000) return;
      last = Date.now();
      if (await newer() && !busy()) location.reload();
    };
    const onVis = () => { void check(); };
    document.addEventListener('visibilitychange', onVis);
    const id = window.setInterval(() => { last = 0; void check(); }, 10 * 60_000);
    return () => { document.removeEventListener('visibilitychange', onVis); window.clearInterval(id); };
  }, []);
}

/** newest desktop app (desktop/package.json version). Bump both together when the desktop shell changes. */
export const LATEST_DESKTOP = '1.2.0';
const DESKTOP_DL = 'https://github.com/igobyharshy/Daylio-for-Work/releases/download/desktop/';
const isNewerVersion = (a: string, b: string) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); }
  return false;
};
/** The desktop app loads the live site, so most updates arrive by themselves. When the app's own shell changes
 *  (new window behaviour, menus…), tell people once per version, with a download link. */
export function useDesktopUpdateNudge(show: (msg: string, url: string) => void) {
  useEffect(() => {
    const m = navigator.userAgent.match(/OntrackDesktop(?:\/([\d.]+))?/);
    if (!m) return;
    const have = m[1] ?? '1.0.0';
    if (!isNewerVersion(LATEST_DESKTOP, have)) return;
    const key = 'ontrack-desktop-nudge-' + LATEST_DESKTOP;
    try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch { /* ignore */ }
    const file = /Mac/.test(navigator.platform) ? 'Ontrack.dmg' : /Linux/.test(navigator.platform) ? 'Ontrack.AppImage' : 'Ontrack-Setup.exe';
    const t = setTimeout(() => show('A new version of the desktop app is ready: it opens in your theme, with no white flash.', DESKTOP_DL + file), 4000);
    return () => clearTimeout(t);
  }, [show]);
}
