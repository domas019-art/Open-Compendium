/* Open Compendium - the program around the app.
   It opens one window, shows the app from its own folder, and keeps everything next to the program:
     Libraries\   your compendium and Character Builder files (read only)
     portraits\   pictures (new ones are copied in here)
     Characters\  one file per character (deleted ones go to Characters\Deleted)
     Campaigns\   one file per campaign of the DM's campaign manager (deleted ones go to Campaigns\Deleted)
     Data\        the program's own memory: settings, window size, the prepared library
   It never connects to the internet (every web address is refused), with one exception the player chooses: the
   "Check for updates" button on the Start page asks this program's GitHub page for a newer version (see Updates). */
'use strict';
const { app, BrowserWindow, protocol, session, ipcMain, Menu, nativeTheme, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');

const VERSION = require('./package.json').version;
const HOME = app.isPackaged ? path.dirname(process.execPath) : path.resolve(__dirname, '..', '..');
const WEB = path.join(__dirname, 'web');
const DIRS = {
  Libraries: path.join(HOME, 'Libraries'),
  portraits: path.join(HOME, 'portraits'),
  Characters: path.join(HOME, 'Characters'),
  Campaigns: path.join(HOME, 'Campaigns'),
  Data: path.join(HOME, 'Data'),
};

/* ---------- everything the engine writes stays in the program's folder ---------- */
app.setPath('userData', DIRS.Data);
app.setPath('sessionData', DIRS.Data);
try { app.setPath('crashDumps', path.join(DIRS.Data, 'Crashes')); } catch (e) {}
try { app.setAppLogsPath(path.join(DIRS.Data, 'Logs')); } catch (e) {}

/* ---------- no internet: switch off the engine's own background connections ---------- */
for (const s of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability',
  'no-pings', 'disable-breakpad', 'disable-sync', 'no-default-browser-check', 'disable-client-side-phishing-detection'])
  app.commandLine.appendSwitch(s);
app.commandLine.appendSwitch('disable-features',
  'MediaRouter,OptimizationHints,AutofillServerCommunication,Translate,SpareRendererForSitePerProcess,NetworkTimeServiceQuerying,CertificateTransparencyComponentUpdater,InterestFeedContentSuggestions');

// one copy at a time (two would write the same character files)
if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); if (!w.isVisible()) w.show(); w.focus(); } });

protocol.registerSchemesAsPrivileged([{ scheme: 'oc', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

/* ---------- files ---------- */
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.xml': 'text/xml',
  '.part': 'text/xml', '.txt': 'text/plain', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const inside = (base, p) => { const r = path.resolve(base, p); return (r === base || r.startsWith(base + path.sep)) ? r : null; };
async function exists(p) { try { return (await fsp.stat(p)).isFile(); } catch (e) { return false; } }
async function walk(base, rel = '', out = []) {
  let list = [];
  try { list = await fsp.readdir(path.join(base, rel), { withFileTypes: true }); } catch (e) { return out; }
  for (const d of list) {
    const r = rel ? rel + '/' + d.name : d.name;
    if (d.isDirectory()) await walk(base, r, out);
    else if (d.isFile()) { try { const s = await fsp.stat(path.join(base, r)); out.push({ p: r, s: s.size, m: Math.round(s.mtimeMs) }); } catch (e) {} }
  }
  return out;
}
// a picture asked for by name only (characters from the original builder): look in the subfolders too
async function findByName(base, name) {
  const want = name.toLowerCase();
  const hit = (await walk(base)).find(f => path.basename(f.p).toLowerCase() === want);
  return hit ? path.join(base, hit.p) : null;
}
function reply(status, body, type) {
  return new Response(body, { status, headers: { 'content-type': type || 'text/plain', 'cache-control': 'no-store' } });
}

/* oc://app/...  the app, plus  /Libraries/..., /portraits/...  and  /_list/<folder>  (what is in a folder) */
async function serve(request) {
  const u = new URL(request.url);
  let p; try { p = decodeURIComponent(u.pathname).replace(/^\/+/, ''); } catch (e) { return reply(400, 'bad address'); }
  const m = /^_list\/(Libraries|portraits)$/.exec(p);
  if (m) return reply(200, JSON.stringify(await walk(DIRS[m[1]])), 'application/json');
  let file = null;
  const top = p.split('/')[0];
  if (top === 'Libraries' || top === 'portraits') {
    file = inside(DIRS[top], p.slice(top.length + 1));
    if (file && !(await exists(file)) && top === 'portraits') file = await findByName(DIRS.portraits, path.basename(file));
  } else file = inside(WEB, p || 'index.html');
  if (!file || !(await exists(file))) return reply(404, 'not found');
  return reply(200, await fsp.readFile(file), MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
}


/* ---------- updates: only when the player clicks "Check for updates" ----------
   Asks GitHub for this program's latest release. A release can carry an update package (every file of the program,
   in one file) and its signature. The package is installed only if the signature was made with the project's own
   private key, which never goes to GitHub: an update can't be faked even by someone who gets into the GitHub page.
   Only GitHub addresses are allowed, only over https; nothing about the player or the characters is sent.
   Nothing found, no connection, anything odd: the program says nothing and carries on. */
const UPDATE_REPO = 'domas019-art/open-compendium';
const UPDATE_ASSET = 'open-compendium-update.ocpkg';
const UPDATE_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAXjM/8DYnDK/Tzu3g1VrSOnIXJWYyUHVj+SNthayFPfo=
-----END PUBLIC KEY-----`;
// what an update may write, inside the program's folder: the program itself, its read-me and the core library
const UPDATE_PATHS = /^(resources\/app\/[A-Za-z0-9_\-./ ]+|README\.txt|Libraries\/open-compendium-core\.part)$/;
let updSes = null, pendingUpdate = null;
function updateSession() {
  if (updSes) return updSes;
  updSes = session.fromPartition('oc-updates', { cache: false });
  updSes.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
    let ok = false;
    try { const u = new URL(d.url); ok = u.protocol === 'https:' && /^(api\.github\.com|github\.com|([a-z0-9-]+\.)*githubusercontent\.com)$/.test(u.hostname); } catch (e) {}
    cb({ cancel: !ok });
  });
  return updSes;
}
const verParts = v => String(v || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
function isNewer(a, b) { const x = verParts(a), y = verParts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }
async function getUpdate(url, max) {
  const r = await updateSession().fetch(url, { headers: { 'User-Agent': 'Open-Compendium/' + VERSION, Accept: 'application/octet-stream' } });
  if (!r.ok) throw new Error('download ' + r.status);
  const b = Buffer.from(await r.arrayBuffer()); if (b.length > max) throw new Error('too big'); return b;
}
async function checkUpdate() {
  pendingUpdate = null;
  try {
    const r = await updateSession().fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`,
      { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Open-Compendium/' + VERSION } });
    if (!r.ok) return { none: true };
    const j = await r.json(), v = String(j.tag_name || '').replace(/^v/i, '');
    const a = (j.assets || []).find(x => x.name === UPDATE_ASSET), s = (j.assets || []).find(x => x.name === UPDATE_ASSET + '.sig');
    if (!v || !isNewer(v, VERSION) || !a || !s) return { none: true };
    pendingUpdate = { version: v, pkg: a.browser_download_url, sig: s.browser_download_url };
    return { version: v };
  } catch (e) { return { none: true }; }
}
async function installUpdate() {
  const p = pendingUpdate; if (!p) return { ok: false };
  try {
    const pkg = await getUpdate(p.pkg, 64 * 1024 * 1024), sig = Buffer.from((await getUpdate(p.sig, 4096)).toString('utf8').trim(), 'base64');
    if (!crypto.verify(null, pkg, UPDATE_KEY, sig)) return { ok: false, why: 'unsigned' };
    const o = JSON.parse(pkg.toString('utf8'));
    if (o.format !== 1 || String(o.version) !== p.version || !o.files || typeof o.files !== 'object') return { ok: false, why: 'bad' };
    const out = [];
    for (const [rel, b64] of Object.entries(o.files)) {
      if (!UPDATE_PATHS.test(rel) || rel.split('/').some(x => x === '..' || x === '.' || !x)) return { ok: false, why: 'bad' };
      const file = path.resolve(HOME, ...rel.split('/'));
      if (!file.startsWith(HOME + path.sep)) return { ok: false, why: 'bad' };
      out.push([file, Buffer.from(String(b64), 'base64')]);
    }
    // everything checked first; then each file written next to the old one and swapped in
    for (const [file, data] of out) { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file + '.update', data); }
    for (const [file] of out) await fsp.rename(file + '.update', file);
    pendingUpdate = null;
    return { ok: true, version: p.version };
  } catch (e) { return { ok: false, why: 'failed' }; }
}

/* ---------- characters: one file each, named after the character ---------- */
const charFiles = new Map();   // character id -> {file, text}
const safeName = s => (String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/[. ]+$/, '').trim() || 'Unnamed').slice(0, 80);
async function writeAtomic(file, text) {
  const tmp = file + '.saving';
  await fsp.writeFile(tmp, text, 'utf8');
  await fsp.rename(tmp, file);
}
/* Folders: each subfolder of Characters is a group (like the original builder's folder list); Deleted is not one. */
const BIN = 'Deleted';
const folderPath = f => f ? path.join(DIRS.Characters, safeName(f)) : DIRS.Characters;
async function listFolders() {
  let ds = [];
  try { ds = await fsp.readdir(DIRS.Characters, { withFileTypes: true }); } catch (e) {}
  return ds.filter(d => d.isDirectory() && d.name.toLowerCase() !== BIN.toLowerCase()).map(d => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
}
async function readFolder(dir, folder, out) {
  let names = [];
  try { names = await fsp.readdir(dir); } catch (e) { return; }
  for (const n of names) {
    if (!/\.json$/i.test(n)) continue;
    const file = path.join(dir, n);
    try {
      const text = await fsp.readFile(file, 'utf8');
      const c = JSON.parse(text);
      if (!c || typeof c !== 'object' || !c.id || !c.abilities) continue;
      // the same id twice (a character file copied in the folder): the copy is a character of its own, with a new id
      // (saved with it the next time characters are saved), so both show
      if (out[c.id]) { let n = 0; const base = 'c' + Date.now().toString(36); do c.id = base + (n++ ? '_' + n : ''); while (out[c.id]); }
      c.folder = folder;             // where the file is decides the folder
      out[c.id] = c; charFiles.set(c.id, { file, text });
    } catch (e) { console.warn('could not read', n, e.message); }
  }
  // a save cut short (power cut, pulled flash drive): keep it if it is complete and newer, otherwise drop it
  for (const n of names) {
    if (!/\.json\.saving$/i.test(n)) continue;
    const tmp = path.join(dir, n);
    try {
      const text = await fsp.readFile(tmp, 'utf8'); const c = JSON.parse(text);
      const known = c && c.id && charFiles.get(c.id);
      if (c && c.id && (!known || (await fsp.stat(tmp)).mtimeMs > (await fsp.stat(known.file)).mtimeMs)) {
        const file = known ? known.file : tmp.replace(/\.saving$/i, '');
        await fsp.rename(tmp, file); c.folder = folder; out[c.id] = c; charFiles.set(c.id, { file, text });
      } else await fsp.unlink(tmp);
    } catch (e) { await fsp.unlink(tmp).catch(() => {}); }
  }
}
async function loadChars() {
  await fsp.mkdir(DIRS.Characters, { recursive: true }).catch(() => {});
  const out = {};
  await readFolder(DIRS.Characters, '', out);
  for (const f of await listFolders()) await readFolder(path.join(DIRS.Characters, f), f, out);
  return out;
}
let syncing = Promise.resolve();
function queue(job) { const p = syncing.then(job); syncing = p.catch(e => console.warn('save failed', e)); return p; }
const syncChars = json => queue(() => doSync(json));
async function doSync(json) {
  const chars = JSON.parse(json);
  await fsp.mkdir(DIRS.Characters, { recursive: true });
  const taken = new Set();
  for (const [id, info] of charFiles) if (chars[id]) taken.add(info.file.toLowerCase());
  for (const [id, c] of Object.entries(chars)) {
    const text = JSON.stringify(c, null, 1);
    const old = charFiles.get(id);
    const dir = folderPath(c.folder || '');
    await fsp.mkdir(dir, { recursive: true });
    const stem = safeName(c.name);
    let file = old && path.dirname(old.file) === dir && path.basename(old.file, '.json').replace(/ \(\d+\)$/, '') === stem ? old.file : null;
    if (!file) {
      for (let i = 1; i < 1000; i++) {
        const f = path.join(dir, (i === 1 ? stem : `${stem} (${i})`) + '.json');
        if (!taken.has(f.toLowerCase()) && !(await exists(f))) { file = f; break; }
      }
    }
    if (old && old.file === file && old.text === text) continue;
    await writeAtomic(file, text);
    taken.add(file.toLowerCase());
    if (old && old.file !== file) { await fsp.unlink(old.file).catch(() => {}); taken.delete(old.file.toLowerCase()); }
    charFiles.set(id, { file, text });
  }
  // characters deleted in the app: their files are moved to Characters\Deleted, not destroyed
  for (const [id, info] of [...charFiles]) {
    if (chars[id]) continue;
    const bin = path.join(DIRS.Characters, BIN);
    await fsp.mkdir(bin, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    await fsp.rename(info.file, path.join(bin, path.basename(info.file, '.json') + ' ' + stamp + '.json')).catch(() => {});
    charFiles.delete(id);
  }
}
// folder changes: a new (empty) folder, a renamed one, a removed empty one
async function folderOp(op, a, b) {
  return queue(async () => {
    const A = a ? folderPath(a) : null;
    if (op === 'make') { await fsp.mkdir(A, { recursive: true }); return path.basename(A); }
    if (op === 'rename') {
      const B = folderPath(b);
      if (A.toLowerCase() !== B.toLowerCase() && await fsp.stat(B).then(() => true, () => false)) throw new Error('A folder with that name already exists.');
      await fsp.rename(A, B);
      for (const info of charFiles.values()) if (path.dirname(info.file) === A) info.file = path.join(B, path.basename(info.file));
      return path.basename(B);
    }
    if (op === 'remove') { await fsp.rmdir(A); return true; }      // only an empty folder can be removed
  });
}
// a character deleted before anything was chosen for it: its file is removed for good (no copy in Deleted)
function purgeChar(id) {
  return queue(async () => { const info = charFiles.get(id); if (!info) return; await fsp.unlink(info.file).catch(() => {}); charFiles.delete(id); });
}
// show a character's file in Explorer
function showChar(id) {
  const info = charFiles.get(id);
  if (info) shell.showItemInFolder(info.file); else shell.openPath(DIRS.Characters);
}

/* ---------- campaigns: one file each in Campaigns, named after the campaign ----------
   The page sends all campaigns; each is written if it changed. A campaign deleted in the app is moved to
   Campaigns\Deleted, never destroyed. */
const campFiles = new Map();   // campaign id -> {file, text}
async function loadCamps() {
  await fsp.mkdir(DIRS.Campaigns, { recursive: true }).catch(() => {});
  const out = {};
  let names = [];
  try { names = await fsp.readdir(DIRS.Campaigns); } catch (e) {}
  for (const n of names) {
    if (!/\.json$/i.test(n)) continue;
    const file = path.join(DIRS.Campaigns, n);
    try {
      const text = await fsp.readFile(file, 'utf8'), c = JSON.parse(text);
      if (!c || typeof c !== 'object' || !c.id || c.kind !== 'campaign') continue;
      if (out[c.id]) c.id = 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      out[c.id] = c; campFiles.set(c.id, { file, text });
    } catch (e) { console.warn('could not read', n, e.message); }
  }
  return out;
}
const syncCamps = json => queue(async () => {
  const camps = JSON.parse(json);
  await fsp.mkdir(DIRS.Campaigns, { recursive: true });
  const taken = new Set([...campFiles].filter(([id]) => camps[id]).map(([, i]) => i.file.toLowerCase()));
  for (const [id, c] of Object.entries(camps)) {
    if (!c || c.kind !== 'campaign') continue;
    const text = JSON.stringify(c, null, 1), old = campFiles.get(id), stem = safeName(c.name || 'Campaign');
    let file = old && path.basename(old.file, '.json').replace(/ \(\d+\)$/, '') === stem ? old.file : null;
    if (!file) for (let i = 1; i < 1000; i++) {
      const f = path.join(DIRS.Campaigns, (i === 1 ? stem : `${stem} (${i})`) + '.json');
      if (!taken.has(f.toLowerCase()) && !(await exists(f))) { file = f; break; }
    }
    if (old && old.file === file && old.text === text) continue;
    await writeAtomic(file, text); taken.add(file.toLowerCase());
    if (old && old.file !== file) { await fsp.unlink(old.file).catch(() => {}); taken.delete(old.file.toLowerCase()); }
    campFiles.set(id, { file, text });
  }
  for (const [id, info] of [...campFiles]) {
    if (camps[id]) continue;
    const bin = path.join(DIRS.Campaigns, BIN);
    await fsp.mkdir(bin, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    await fsp.rename(info.file, path.join(bin, path.basename(info.file, '.json') + ' ' + stamp + '.json')).catch(() => {});
    campFiles.delete(id);
  }
});
function showCamps() { fsp.mkdir(DIRS.Campaigns, { recursive: true }).then(() => shell.openPath(DIRS.Campaigns), () => {}); }

/* ---------- homebrew packs: one .part file each in Libraries\Homebrew ----------
   The page sends the whole file; it is written under the pack's name. A pack that is deleted, or renamed (written
   under its new name), is moved to Homebrew\Deleted, never destroyed. */
const HOMEBREW = () => path.join(DIRS.Libraries, 'Homebrew');
const packFile = name => path.join(HOMEBREW(), safeName(name) + '.part');
function savePack(name, text, oldName) {
  return queue(async () => {
    await fsp.mkdir(HOMEBREW(), { recursive: true });
    const file = packFile(name);
    await writeAtomic(file, String(text));
    if (oldName && packFile(oldName).toLowerCase() !== file.toLowerCase()) await binPack(oldName);
    return path.basename(file);
  });
}
async function binPack(name) {
  const file = packFile(name);
  if (!(await exists(file))) return false;
  const bin = path.join(HOMEBREW(), 'Deleted');
  await fsp.mkdir(bin, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  await fsp.rename(file, path.join(bin, safeName(name) + ' ' + stamp + '.part'));
  return true;
}
const deletePack = name => queue(() => binPack(name));
async function showPack(name) {
  const file = packFile(name);
  if (await exists(file)) shell.showItemInFolder(file);
  else { await fsp.mkdir(HOMEBREW(), { recursive: true }); shell.openPath(HOMEBREW()); }
}

/* ---------- a new picture is copied into the portraits folder ---------- */
async function savePicture(name, bytes) {
  await fsp.mkdir(DIRS.portraits, { recursive: true });
  const clean = safeName(name || 'picture.png');
  const dot = clean.lastIndexOf('.'), stem = dot > 0 ? clean.slice(0, dot) : clean, ext = dot > 0 ? clean.slice(dot) : '.png';
  const buf = Buffer.from(bytes);
  for (let i = 1; i < 1000; i++) {
    const n = i === 1 ? stem + ext : `${stem} (${i})${ext}`, file = path.join(DIRS.portraits, n);
    let old = null; try { old = await fsp.readFile(file); } catch (e) {}
    if (old && old.equals(buf)) return n;          // the same picture is already there
    if (old) continue;
    await fsp.writeFile(file, buf);
    return n;
  }
  return null;
}

/* ---------- the window ---------- */
const WINFILE = path.join(DIRS.Data, 'window.json');
function loadWin() { try { return JSON.parse(fs.readFileSync(WINFILE, 'utf8')); } catch (e) { return {}; } }
function saveWin(w) {
  try {
    const b = w.getNormalBounds();
    fs.mkdirSync(DIRS.Data, { recursive: true });
    fs.writeFileSync(WINFILE, JSON.stringify({ ...b, max: w.isMaximized(), zoom: w.webContents.getZoomFactor() }));
  } catch (e) {}
}

function watchFolders(win) {
  for (const key of ['Libraries', 'portraits']) {
    let t = null;
    try {
      fs.watch(DIRS[key], { recursive: true }, () => {
        clearTimeout(t);
        t = setTimeout(() => { if (!win.isDestroyed()) win.webContents.send('folder-changed', key); }, 1200);
      });
    } catch (e) { /* folder missing or not watchable: the app still works, it just won't notice changes */ }
  }
}

function createWindow() {
  const s = loadWin();
  const win = new BrowserWindow({
    x: s.x, y: s.y, width: s.width || 1400, height: s.height || 900, minWidth: 900, minHeight: 600,
    title: 'Open Compendium', icon: path.join(__dirname, 'icon.png'), show: false, autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17161a' : '#f6f4ef',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false,
      spellcheck: false, additionalArguments: ['--oc-version=' + VERSION],
    },
  });
  if (s.max) win.maximize();
  win.once('ready-to-show', () => { if (s.zoom) zoomTo(s.zoom); win.show(); });
  // a slow first start (Windows checking the program file) must not leave a hidden window: show it anyway after a moment
  setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) win.show(); }, 2500);
  // before closing, the app saves anything not yet saved (at most a few seconds)
  let closing = false;
  win.on('close', e => {
    saveWin(win);
    if (closing) return;
    e.preventDefault(); closing = true;
    const done = () => { if (!win.isDestroyed()) win.destroy(); };
    ipcMain.handleOnce('app:flushed', async () => { await syncing; setImmediate(done); });
    win.webContents.send('app:flush');
    setTimeout(done, 4000);
  });

  // stay on the app: no leaving the page, no new windows
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('oc://app/')) e.preventDefault(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // keys a browser would have: zoom, reload, full screen, developer tools
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    const wc = win.webContents, ctrl = i.control || i.meta;
    if (ctrl && (i.key === '=' || i.key === '+')) { zoomTo(wc.getZoomFactor() + 0.1); e.preventDefault(); }
    else if (ctrl && i.key === '-') { zoomTo(wc.getZoomFactor() - 0.1); e.preventDefault(); }
    else if (ctrl && i.key === '0') { zoomTo(1); e.preventDefault(); }
    else if (i.key === 'F5' || (ctrl && i.key.toLowerCase() === 'r')) { wc.reload(); e.preventDefault(); }
    else if (i.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (i.key === 'F12' || (ctrl && i.shift && i.key.toLowerCase() === 'i')) { wc.toggleDevTools(); e.preventDefault(); }
  });
  // zoom only with the keys (Ctrl + / - / 0), not the mouse wheel (too easy to do by accident); the page shows it when it isn't 100%
  function zoomTo(f) { const wc = win.webContents; wc.setZoomFactor(Math.round(Math.max(0.5, Math.min(3, f)) * 10) / 10); wc.send('zoom', wc.getZoomFactor()); }
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  win.webContents.on('did-finish-load', () => win.webContents.send('zoom', win.webContents.getZoomFactor()));
  ipcMain.removeHandler('zoom:reset'); ipcMain.handle('zoom:reset', () => zoomTo(1));
  ipcMain.removeHandler('zoom:get'); ipcMain.handle('zoom:get', () => win.webContents.getZoomFactor());

  // right-click: cut, copy and paste in text boxes, copy on selected text
  win.webContents.on('context-menu', (e, p) => {
    const t = [];
    if (p.isEditable) t.push({ role: 'cut', label: 'Cut', enabled: p.editFlags.canCut }, { role: 'copy', label: 'Copy', enabled: p.editFlags.canCopy },
      { role: 'paste', label: 'Paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll', label: 'Select all' });
    else if (p.selectionText && p.selectionText.trim()) t.push({ role: 'copy', label: 'Copy' });
    if (t.length) Menu.buildFromTemplate(t).popup({ window: win });
  });

  win.loadURL('oc://app/index.html');
  watchFolders(win);
  return win;
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  const ses = session.defaultSession;
  // refuse every web address: the program only ever shows its own files
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*', 'file://*/*'] },
    (d, cb) => cb({ cancel: !d.url.startsWith('devtools://') }));
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(['clipboard-sanitized-write', 'fullscreen'].includes(perm)));
  ses.setPermissionCheckHandler((wc, perm) => ['clipboard-sanitized-write', 'fullscreen'].includes(perm));
  try { ses.setSpellCheckerEnabled(false); } catch (e) {}
  protocol.handle('oc', serve);

  for (const d of [DIRS.Data, DIRS.Characters, DIRS.portraits]) await fsp.mkdir(d, { recursive: true }).catch(() => {});

  ipcMain.handle('update:check', () => checkUpdate());
  ipcMain.handle('update:install', () => installUpdate());
  // start again on the new version (the window saves the characters on its way out, as when it is closed)
  ipcMain.handle('update:restart', e => { app.relaunch(); BrowserWindow.fromWebContents(e.sender)?.close(); });
  ipcMain.handle('chars:load', () => loadChars());
  ipcMain.handle('camps:load', () => loadCamps());
  ipcMain.handle('camps:sync', (e, json) => syncCamps(json));
  ipcMain.handle('camps:show', () => showCamps());
  ipcMain.handle('chars:sync', (e, json) => syncChars(json));
  ipcMain.handle('folders:list', () => listFolders());
  ipcMain.handle('folders:op', (e, op, a, b) => folderOp(op, a, b));
  ipcMain.handle('chars:purge', (e, id) => purgeChar(String(id || '')));
  ipcMain.handle('chars:show', (e, id) => showChar(id));
  ipcMain.handle('picture:save', (e, name, bytes) => savePicture(name, bytes));
  ipcMain.handle('pack:save', (e, name, text, oldName) => savePack(String(name || ''), String(text || ''), String(oldName || '')));
  ipcMain.handle('pack:delete', (e, name) => deletePack(String(name || '')));
  ipcMain.handle('pack:show', (e, name) => showPack(String(name || '')));

  createWindow();
});
app.on('window-all-closed', async () => { await syncing; app.quit(); });
