// Ontrack desktop: a window around the live Ontrack (https://beingontrack.vercel.app), like Notion's desktop app.
// Same account, same data, and it updates itself with every web release. Built by .github/workflows/desktop.yml.
const { app, BrowserWindow, Menu, shell, session, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

// ONTRACK_DEV_URL (e.g. http://localhost:4173/my-day) is only for testing the shell against a local build
const DEV = process.env.ONTRACK_DEV_URL || '';
const HOME = DEV || 'https://beingontrack.vercel.app/my-day';
// every address Ontrack has lived at stays inside the app; anything else opens in the browser
const OWN_HOSTS = ['beingontrack.vercel.app', 'ontrack-harshy.vercel.app', 'ontrack-harshy1.vercel.app', 'daylioforwork.vercel.app'];
const isMac = process.platform === 'darwin';
const own = url => { try { const u = new URL(url); return (u.protocol === 'https:' && OWN_HOSTS.includes(u.hostname)) || (!!DEV && u.origin === new URL(DEV).origin); } catch { return false; } };

app.setAppUserModelId('app.ontrack.desktop'); // Windows notifications show "Ontrack"
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
const loadState = () => { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return { width: 1280, height: 820 }; } };
// the page's background (your theme) is remembered so the next start opens in it, not white
let pageBg = loadState().bg;
const saveState = () => {
  if (!win || win.isDestroyed()) return;
  try { fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized(), bg: pageBg })); } catch { /* ignore */ }
};
const readBg = async () => {
  try {
    const bg = (await win.webContents.executeJavaScript("getComputedStyle(document.documentElement).getPropertyValue('--surface').trim()")) || '';
    if (/^#[0-9a-f]{6}$/i.test(bg) && bg !== pageBg) { pageBg = bg; win.setBackgroundColor(bg); saveState(); }
  } catch { /* page not ready */ }
};

function createWindow() {
  const s = loadState();
  win = new BrowserWindow({
    x: s.x, y: s.y, width: s.width || 1280, height: s.height || 820, minWidth: 380, minHeight: 520,
    title: 'Ontrack', backgroundColor: s.bg || (nativeTheme.shouldUseDarkColors ? '#141218' : '#fffbfe'), show: false, autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { spellcheck: true, contextIsolation: true, sandbox: true },
  });
  if (s.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  ['resize', 'move', 'close'].forEach(ev => win.on(ev, saveState));

  const wc = win.webContents;
  wc.setUserAgent(wc.getUserAgent() + ' OntrackDesktop/' + app.getVersion());
  win.loadURL(HOME);
  // keep the remembered background in step with the theme (checked after load and every half minute)
  wc.on('did-finish-load', () => setTimeout(readBg, 2500));
  setInterval(readBg, 30000);
  // test hook: save a screenshot after load, then quit (used by CI / local checks only)
  if (process.env.ONTRACK_SHOT) wc.once('did-finish-load', () => setTimeout(async () => {
    fs.writeFileSync(process.env.ONTRACK_SHOT, (await wc.capturePage()).toPNG());
    console.log('spellcheck:', await wc.executeJavaScript('document.documentElement.spellcheck'), 'ua:', wc.getUserAgent().includes('OntrackDesktop'));
    app.quit();
  }, 3500));

  // links to other sites open in the normal browser; Ontrack's own pages stay here
  wc.setWindowOpenHandler(({ url, frameName }) => {
    // the pop-out mini timer: a small window that stays on top of everything
    if (frameName === 'ontrack-mini' && (url === 'about:blank' || url === '')) return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 240, height: 240, minWidth: 160, minHeight: 160, title: 'Ontrack timer', alwaysOnTop: true, autoHideMenuBar: true,
        minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: false, backgroundColor: '#fffbfe',
        icon: path.join(__dirname, 'build', 'icon.png'), webPreferences: { spellcheck: false },
      },
    };
    if (own(url)) { win.loadURL(url); return { action: 'deny' }; }
    if (/^(https?|mailto):/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('did-create-window', child => {
    child.setAlwaysOnTop(true, 'floating');
    child.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    child.setMenuBarVisibility(false);
  });
  wc.on('will-navigate', (e, url) => { if (!own(url) && !url.startsWith('file:')) { e.preventDefault(); if (/^(https?|mailto):/.test(url)) shell.openExternal(url); } });
  // no internet: a friendly page that retries
  wc.on('did-fail-load', (_e, code, _d, url, isMain) => { if (isMain && code !== -3 && own(url)) win.loadFile(path.join(__dirname, 'offline.html')); });

  // right-click: spelling suggestions, then cut / copy / paste
  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (p.misspelledWord) {
      p.dictionarySuggestions.slice(0, 5).forEach(w => items.push({ label: w, click: () => wc.replaceMisspelling(w) }));
      if (!p.dictionarySuggestions.length) items.push({ label: 'No suggestions', enabled: false });
      items.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' });
    }
    if (p.isEditable) items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' });
    else if (p.selectionText) items.push({ role: 'copy' });
    if (p.linkURL && !own(p.linkURL)) items.push({ type: 'separator' }, { label: 'Open link in browser', click: () => shell.openExternal(p.linkURL) });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
}

// Ctrl/⌘+Z: Ontrack's own undo (tasks, projects, journal) unless you're typing, where it undoes the typing.
// On Windows/Linux the page already gets the keys, so the menu items only show the shortcut.
const undoJs = redo => `(() => { const a = document.activeElement; const typing = a && (a.isContentEditable || /^(INPUT|TEXTAREA)$/.test(a.tagName));
  if (typing) document.execCommand(${redo ? "'redo'" : "'undo'"});
  else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: ${redo}, bubbles: true, cancelable: true })); })()`;
function buildMenu() {
  const edit = { label: 'Edit', submenu: [
    { label: 'Undo', accelerator: 'CmdOrCtrl+Z', registerAccelerator: isMac, click: () => win?.webContents.executeJavaScript(undoJs(false)) },
    { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', registerAccelerator: isMac, click: () => win?.webContents.executeJavaScript(undoJs(true)) },
    { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'selectAll' },
  ] };
  const view = { label: 'View', submenu: [
    { label: 'My Day', accelerator: 'CmdOrCtrl+1', click: () => win?.loadURL('https://beingontrack.vercel.app/my-day') },
    { label: 'Projects', accelerator: 'CmdOrCtrl+2', click: () => win?.loadURL('https://beingontrack.vercel.app/projects') },
    { label: 'Journal', accelerator: 'CmdOrCtrl+3', click: () => win?.loadURL('https://beingontrack.vercel.app/journal') },
    { label: 'Insights', accelerator: 'CmdOrCtrl+4', click: () => win?.loadURL('https://beingontrack.vercel.app/insights') },
    { type: 'separator' }, { role: 'reload' }, { role: 'forceReload' }, { type: 'separator' },
    { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CmdOrCtrl+=', visible: false }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' },
    { type: 'separator' }, { role: 'toggleDevTools' },
  ] };
  const nav = { label: 'Go', submenu: [
    { label: 'Back', accelerator: isMac ? 'Cmd+[' : 'Alt+Left', click: () => win?.webContents.navigationHistory.goBack() },
    { label: 'Forward', accelerator: isMac ? 'Cmd+]' : 'Alt+Right', click: () => win?.webContents.navigationHistory.goForward() },
  ] };
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : [{ label: 'File', submenu: [{ role: 'quit' }] }]),
    edit, view, nav, { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Open Ontrack in the browser', click: () => shell.openExternal('https://beingontrack.vercel.app') }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
app.whenReady().then(() => {
  if (!isMac) try { session.defaultSession.setSpellCheckerLanguages(['en-US', 'en-GB']); } catch { /* ignore */ }
  // notifications (estimate ran out, reminders) are allowed; other permissions only for Ontrack
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(own(wc.getURL()) && ['notifications', 'clipboard-read', 'clipboard-sanitized-write'].includes(perm)));
  buildMenu();
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); else win?.show(); });
});
app.on('window-all-closed', () => { if (!isMac) app.quit(); });
