'use strict';
/* =====================================================================
   FolderWeb 1.4: паутина (секторная и радиальная), дерево, список,
   размеры, фильтр по источнику, контекстное меню, 8 языков и 2 темы.
   ===================================================================== */
const TOKEN = (function () {
  const fromUrl = new URLSearchParams(location.search).get('t');
  if (fromUrl) {
    try { sessionStorage.setItem('fw_tok', fromUrl); } catch {}
    history.replaceState(null, '', '/');
    return fromUrl;
  }
  try { return sessionStorage.getItem('fw_tok') || ''; } catch { return ''; }
})();
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

async function api(name, params = {}, method = 'GET') {
  const qs = new URLSearchParams(params);
  const r = await fetch(`/api/${name}?${qs}`, { method, headers: { 'X-Token': TOKEN } });
  let j;
  try { j = await r.json(); } catch { j = {}; }
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

/* =====================================================================
   Тема и палитра холста
   ===================================================================== */
const COLORS = {};
let INK = '#1f1d1a', INK2 = '#3d3a34', PAPER = '#ebe6da', FIELD = '#f3efe6', ACCENT = '#9a3b1e', RULE2 = '#d6cebe';

function readThemeColors() {
  const s = getComputedStyle(document.documentElement);
  const v = (n) => s.getPropertyValue(n).trim();
  for (const k of ['app', 'proc', 'owned', 'shared', 'temp', 'system', 'registry', 'path']) COLORS[k] = v('--' + k);
  INK = v('--ink'); INK2 = v('--ink-2'); PAPER = v('--paper'); FIELD = v('--field'); ACCENT = v('--accent'); RULE2 = v('--rule-2');
}
function isDark() { return document.documentElement.dataset.theme === 'dark'; }
function syncThemeBtn() { $('#btnTheme').textContent = isDark() ? t('themeLight') : t('themeDark'); }
function syncPrefs() {
  if (!TOKEN) return;
  api('prefs', { theme: isDark() ? 'dark' : 'light', lang: state.lang, layout: state.layout, title: t('brand') }, 'POST').catch(() => {});
}
function setTheme(dark, persist = true) {
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('fw_theme', dark ? 'dark' : 'light'); } catch {}
  readThemeColors();
  syncThemeBtn();
  if (persist) syncPrefs();
  G.dirty = true;
  if (state.data) { renderDetails(); renderActiveDataView(); }
}
$('#btnTheme').addEventListener('click', () => setTheme(!isDark()));
readThemeColors();

/* =====================================================================
   Состояние и локализация
   ===================================================================== */
function detectLang() {
  try {
    const saved = localStorage.getItem('fw_lang');
    if (saved && I18N[saved]) return saved;
  } catch {}
  const nav = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return I18N[nav] ? nav : 'en';
}

const SOURCE_KEYS = ['handle', 'module', 'install', 'exe', 'cwd', 'cmdline', 'name', 'registry', 'shortcut'];
const state = {
  lang: detectLang(),
  appTab: 'running',
  recent: [],
  exe: null, data: null,
  hide: new Set(['system']),
  source: '',
  layers: { proc: true, registry: true, access: true, labels: false },
  layout: 'force',
  view: 'graph',
  panelOpen: true,
  live: false, liveTimer: null, inFlight: false,
  selected: null, hover: null, apps: null,
  sort: { col: 'cat', dir: 1 }, search: '',
  sizes: new Map(),      // lower path -> { bytes, files, dirs, partial } | 'loading'
  measuringAll: false,
  collapsed: new Set(),  // node ids collapsed in tree view
  status: { admin: false, self: '', version: '', native: false },
  openDocKey: null,
};

function dict() { return I18N[state.lang] || I18N.en; }
function locale() { return (LANGS.find((l) => l[0] === state.lang) || LANGS[1])[2]; }
function t(key, vars) {
  let s = dict()[key];
  if (s === undefined) s = I18N.en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
const catName = (c) => dict().catNames[c] || c;
const catShort = (c) => dict().catShort[c] || c;
const srcInfo = (s) => dict().src[s] || [s, ''];

function renderSourceSelect() {
  const sel = $('#srcFilter');
  sel.innerHTML = `<option value="">${esc(t('allSources'))}</option>` +
    SOURCE_KEYS.map((k) => `<option value="${k}">${esc(srcInfo(k)[0])}</option>`).join('');
  sel.value = state.source;
}

function applyI18n() {
  document.documentElement.lang = state.lang;
  document.title = t('brand');
  for (const el of $$('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of $$('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
  for (const el of $$('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  syncThemeBtn();
  renderSourceSelect();
  if (state.live) $('#btnLive').innerHTML = `<span class="ind"></span>${esc(t('watching'))}`;
  if (state.status.version) $('#ver').textContent = t('version', { v: state.status.version });
  if (state.exe) updateTargetHeader();
  renderAppList();
  renderDetails();
  renderActiveDataView();
  updateStatusBar();
  if (state.openDocKey && !$('#modal').classList.contains('hidden')) openDoc(state.openDocKey);
  G.dirty = true;
}

const langSelect = $('#langSelect');
langSelect.innerHTML = LANGS.map(([code, label]) => `<option value="${code}">${label}</option>`).join('');
langSelect.value = state.lang;
langSelect.addEventListener('change', () => {
  state.lang = langSelect.value;
  try { localStorage.setItem('fw_lang', state.lang); } catch {}
  applyI18n();
  syncPrefs();
});

/* =====================================================================
   Утилиты, совпадение поиска и кэш иконок
   ===================================================================== */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pathId = (p) => { let k = p.replace(/\//g, '\\').toLowerCase(); if (k.length > 3) k = k.replace(/\\+$/, ''); return k; };
const sw = (c, shape = 'sq') => `<i class="sw ${shape}" style="--c:${c}"></i>`;

function strHash(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h / 4294967295;
}
function toast(msg, ms = 2600) {
  const el = $('#toast'); el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}
function fmtBytes(b) {
  const u = dict().units; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
}
function copy(text) { navigator.clipboard?.writeText(text).then(() => toast(t('toastCopied'))); }
function setProgress(on) { $('#progress').classList.toggle('hidden', !on); }

function matchesSearch(n, q = state.search) {
  if (!q) return true;
  if ((n.path || '').toLowerCase().includes(q)) return true;
  if ((n.label || '').toLowerCase().includes(q)) return true;
  if (n.files && n.files.some((f) => f.toLowerCase().includes(q))) return true;
  if (n.procs && n.procs.some((p) => p.toLowerCase().includes(q))) return true;
  return false;
}
function matchesSource(n) {
  if (!state.source || n.type !== 'folder') return true;
  return n.touched && (n.sources || []).includes(state.source);
}

const iconCache = new Map();
function iconCacheSet(k, v) {
  if (iconCache.size >= 512 && !iconCache.has(k)) iconCache.clear();
  iconCache.set(k, v);
}
const isExePath = (p) => !!p && /\.(exe|ico|dll)$/i.test(p);
function iconUrl(p) { return `/api/icon?path=${encodeURIComponent(p)}&t=${encodeURIComponent(TOKEN)}`; }

function iconBoxHtml(p, letter, cls) {
  const k = (p || '').toLowerCase();
  const cached = iconCache.get(k);
  const img = isExePath(p) && cached !== false
    ? `<img class="exeimg" src="${esc(iconUrl(p))}" data-ikey="${esc(k)}" alt="" decoding="async">`
    : '';
  return `<div class="${cls}${cached instanceof Image ? ' has-ico' : ''}"><span>${esc(letter)}</span>${img}</div>`;
}
document.addEventListener('load', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('exeimg')) return;
  if (img.naturalWidth > 0) {
    img.parentElement?.classList.add('has-ico');
    if (img.dataset.ikey && !(iconCache.get(img.dataset.ikey) instanceof Image)) {
      iconCacheSet(img.dataset.ikey, img);
      G.dirty = true;
    }
  }
}, true);
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('exeimg')) return;
  if (img.dataset.ikey) iconCacheSet(img.dataset.ikey, false);
  img.remove();
}, true);

function getCanvasIcon(p) {
  if (!isExePath(p)) return null;
  const k = p.toLowerCase();
  const cur = iconCache.get(k);
  if (cur instanceof Image && cur.complete && cur.naturalWidth > 0) return cur;
  if (cur !== undefined) return null;
  iconCacheSet(k, null);
  const img = new Image();
  img.onload = () => { iconCacheSet(k, img.naturalWidth > 0 ? img : false); G.dirty = true; };
  img.onerror = () => { iconCacheSet(k, false); };
  img.src = iconUrl(p);
  return null;
}

/* =====================================================================
   Размер папок (с кэшем и пакетным подсчётом)
   ===================================================================== */
async function measureFolder(path, force = false) {
  const k = pathId(path);
  const cur = state.sizes.get(k);
  if (!force && cur && cur !== 'loading') return cur;
  if (cur === 'loading') return null;
  state.sizes.set(k, 'loading');
  try {
    const r = await api('size', { path });
    state.sizes.set(k, r);
    return r;
  } catch {
    state.sizes.delete(k);
    return null;
  }
}
async function measureAllOwned() {
  if (!state.data || state.measuringAll) return;
  const exe = state.exe;
  const roots = state.data.summary.ownedRoots || [];
  state.measuringAll = true;
  renderDetails();
  if (state.view === 'tree') renderTree();
  for (const p of roots) {
    if (exe !== state.exe) break;
    await measureFolder(p, false);
    if (exe !== state.exe) break;
    renderDetails();
    if (state.view === 'tree') renderTree();
    if (state.view === 'list') renderList();
  }
  state.measuringAll = false;
  if (exe === state.exe) { renderDetails(); renderActiveDataView(); }
}
function isUnderKey(child, parent) {
  return child === parent || child.startsWith(parent.replace(/\\+$/, '') + '\\');
}
function ownedTotalBytes(roots) {
  // исключаем вложенные корни, чтобы не считать дважды
  const keys = roots.map(pathId);
  let sum = 0, count = 0, partial = false;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (keys.some((other, j) => j !== i && other.length < k.length && isUnderKey(k, other))) continue;
    const r = state.sizes.get(k);
    if (r && r !== 'loading') { sum += r.bytes; count++; if (r.partial) partial = true; }
  }
  return { sum, count, partial };
}
function fmtSizeShort(k) {
  const r = state.sizes.get(k);
  if (!r) return '';
  if (r === 'loading') return t('calculating');
  return (r.partial ? '>' : '') + fmtBytes(r.bytes);
}

/* =====================================================================
   Документы и контекстное меню
   ===================================================================== */
function openDoc(key) {
  const pack = DOCS[state.lang] || DOCS.en;
  const d = pack[key] || DOCS.en[key];
  if (!d) return;
  state.openDocKey = key;
  $('#modalTitle').textContent = d.title;
  $('#modalBody').innerHTML = d.html;
  $$('#modalBody [data-ver]').forEach((x) => (x.textContent = state.status.version || ''));
  $('#modal').classList.remove('hidden');
  $('#modalBody').scrollTop = 0;
}
function closeModal() { state.openDocKey = null; $('#modal').classList.add('hidden'); }
$$('[data-doc]').forEach((b) => b.addEventListener('click', () => openDoc(b.dataset.doc)));
$('#modalClose').addEventListener('click', closeModal);
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

const ctxMenu = $('#ctxmenu');
let ctxNode = null;
function showCtxMenu(n, x, y) {
  if (!n) return;
  ctxNode = n;
  const items = [];
  if (n.type !== 'reg') items.push(['open', t('ctxOpen')]);
  items.push(['copy', t('ctxCopy')]);
  if (n.type === 'folder') items.push(['size', t('ctxSize')]);
  if (state.view !== 'graph' && G.nodes.some((g) => g.id === n.id)) items.push(['focus', t('ctxFocus')]);
  if (n.type === 'proc') { items.push(null); items.push(['analyze', t('ctxAnalyze')]); }
  ctxMenu.innerHTML = items.map((it) => it ? `<button data-act="${it[0]}">${esc(it[1])}</button>` : '<hr>').join('');
  ctxMenu.classList.remove('hidden');
  const mw = ctxMenu.offsetWidth, mh = ctxMenu.offsetHeight;
  ctxMenu.style.left = Math.min(x, window.innerWidth - mw - 6) + 'px';
  ctxMenu.style.top = Math.min(y, window.innerHeight - mh - 6) + 'px';
}
function hideCtxMenu() { ctxMenu.classList.add('hidden'); ctxNode = null; }
ctxMenu.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  const n = ctxNode;
  hideCtxMenu();
  if (!b || !n) return;
  if (b.dataset.act === 'open') openPath(n.path);
  else if (b.dataset.act === 'copy') copy(n.path);
  else if (b.dataset.act === 'analyze') selectExe(n.path);
  else if (b.dataset.act === 'focus') focusOnGraph(n.id);
  else if (b.dataset.act === 'size') {
    selectNode(n.id);
    if (!state.panelOpen) togglePanel(true);
    await measureFolder(n.path, true);
    renderDetails(); renderActiveDataView();
  }
});
document.addEventListener('click', (e) => { if (!ctxMenu.contains(e.target)) hideCtxMenu(); });
window.addEventListener('blur', hideCtxMenu);

/* =====================================================================
   Список программ (Запущенные / Недавние)
   ===================================================================== */
function appSkeleton(n = 9) {
  return Array.from({ length: n }, (_, i) => `
    <div class="skrow"><div class="sk ico"></div>
      <div class="lines"><div class="sk l" style="width:${55 + ((i * 37) % 35)}%"></div>
      <div class="sk l" style="width:${35 + ((i * 23) % 30)}%"></div></div></div>`).join('');
}
async function loadApps() {
  if (state.appTab === 'running') $('#appList').innerHTML = appSkeleton();
  try {
    state.apps = await api('apps');
    renderAppList();
  } catch (e) {
    if (state.appTab === 'running') {
      $('#appList').innerHTML = `<div class="muted" style="padding:14px">${esc(t('errList', { msg: e.message }))}</div>`;
    }
  }
}
function visibleRunningApps(q) {
  if (!state.apps) return [];
  const showBg = $('#showBg').checked;
  const anyWindowed = state.apps.some((a) => a.windowed);
  return state.apps.filter((a) => {
    if (q) return (a.name + ' ' + a.title + ' ' + a.exe).toLowerCase().includes(q);
    if (showBg) return true;
    return anyWindowed ? a.windowed : !a.system;
  });
}
function renderAppList() {
  const q = $('#appSearch').value.trim().toLowerCase();
  const running = visibleRunningApps(q);
  $('#runCount').textContent = state.apps ? running.length : '';
  $('#recCount').textContent = state.recent.length || '';
  $('#bgWrap').classList.toggle('hidden', state.appTab !== 'running');

  if (state.appTab === 'recent') {
    const items = state.recent.filter((p) => !q || p.toLowerCase().includes(q));
    if (!items.length) {
      $('#appList').innerHTML = `<div class="muted small" style="padding:14px">${esc(q ? t('emptyList') : t('noRecent'))}</div>`;
      return;
    }
    const byExe = new Map((state.apps || []).map((a) => [a.exe.toLowerCase(), a]));
    $('#appList').innerHTML = items.map((p) => {
      const a = byExe.get(p.toLowerCase());
      const name = p.split(/[\\/]/).pop();
      const dir = p.slice(0, Math.max(0, p.length - name.length - 1));
      return `<div class="appitem ${state.exe && p.toLowerCase() === state.exe.toLowerCase() ? 'sel' : ''}" data-exe="${esc(p)}" title="${esc(p)}">
        ${iconBoxHtml(p, name[0]?.toUpperCase() || '?', 'appico')}
        <div class="appmeta">
          <div class="appname">${esc(a?.title && a.title.length < 40 ? a.title : name)}</div>
          <div class="appdesc">${esc(dir)}</div>
        </div>
        ${a ? `<span class="count">${a.count}</span>` : ''}
      </div>`;
    }).join('');
    return;
  }
  if (!state.apps) return;
  if (!running.length) { $('#appList').innerHTML = `<div class="muted small" style="padding:14px">${esc(t('emptyList'))}</div>`; return; }
  $('#appList').innerHTML = running.map((a) => `
    <div class="appitem ${state.exe && a.exe.toLowerCase() === state.exe.toLowerCase() ? 'sel' : ''}" data-exe="${esc(a.exe)}" title="${esc(a.exe)}">
      ${iconBoxHtml(a.exe, a.name[0]?.toUpperCase() || '?', 'appico')}
      <div class="appmeta">
        <div class="appname">${esc(a.title && a.title.length < 40 ? a.title : a.name)}</div>
        <div class="appdesc">${esc(a.name)}${a.company ? ', ' + esc(a.company) : ''}</div>
      </div>
      ${a.count > 1 ? `<span class="count">${a.count}</span>` : ''}
    </div>`).join('');
}
$$('.subtab').forEach((b) => b.addEventListener('click', () => {
  state.appTab = b.dataset.apptab;
  $$('.subtab').forEach((x) => x.classList.toggle('on', x === b));
  renderAppList();
}));
$('#appList').addEventListener('click', (e) => { const it = e.target.closest('.appitem'); if (it) selectExe(it.dataset.exe); });
$('#appSearch').addEventListener('input', renderAppList);
$('#showBg').addEventListener('change', renderAppList);
$('#btnRefreshApps').addEventListener('click', loadApps);

async function browse() {
  toast(t('toastBrowse'));
  try {
    const r = await api('browse', {
      title: t('browseTitle'), prog: t('browseProg'), lnk: t('browseLnk'), all: t('browseAll'),
    }, 'POST');
    if (r.path) selectExe(r.path);
  } catch (e) { toast(t('errGeneric', { msg: e.message })); }
}
$('#btnBrowse').addEventListener('click', browse);
$('#btnBrowse2').addEventListener('click', browse);
$('#btnDemo').addEventListener('click', () => {
  if (state.status.self) { selectExe(state.status.self); toast(t('toastDemo')); }
});
$('#exeInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { const v = e.target.value.trim().replace(/^"|"$/g, ''); if (v) selectExe(v); }
});

/* =====================================================================
   Выбор приложения и анализ
   ===================================================================== */
function updateTargetHeader() {
  if (!state.exe) return;
  const file = state.exe.split(/[\\/]/).pop();
  const prod = state.data?.summary?.info?.ProductName;
  const wrap = $('#target');
  wrap.classList.remove('empty');
  wrap.innerHTML = `${iconBoxHtml(state.exe, file[0]?.toUpperCase() || '?', 'tico')}
    <div class="tmeta"><div class="tname">${esc(prod || file)}</div>
    <div class="tpath copyable" title="${esc(t('clickCopyTitle'))}">${esc(state.exe)}</div></div>`;
  wrap.querySelector('.tpath').onclick = () => copy(state.exe);
}
function pushRecentLocal(exe) {
  const norm = exe.replace(/\//g, '\\');
  state.recent = [norm, ...state.recent.filter((p) => p.toLowerCase() !== norm.toLowerCase())].slice(0, 6);
}
function selectExe(exe) {
  stopLive();
  state.exe = exe; state.data = null; state.selected = null; state.hover = null;
  state.sizes.clear(); state.measuringAll = false; state.collapsed.clear();
  G.store.clear(); G.nodes = []; G.links = []; G.firstLoad = true; G.morph = null; G.dirty = true;
  pushRecentLocal(exe);
  updateTargetHeader();
  $('#exeInput').value = exe;
  ['#btnScan', '#btnLive', '#btnLaunch', '#btnReset'].forEach((s) => ($(s).disabled = false));
  $('#empty').classList.add('hidden');
  syncGraphChrome();
  renderAppList();
  analyze(false);
}

function detailsSkeleton() {
  const l = (w, h = 10) => `<div class="sk l" style="width:${w}%;height:${h}px"></div>`;
  return `<div class="sk-block">${l(30, 9)}${l(70, 20)}${l(45)}<div style="height:8px"></div>${l(100, 44)}
    <div style="height:14px"></div>${l(35, 12)}${l(100)}${l(100)}${l(100)}${l(100)}
    <div style="height:14px"></div>${l(50, 12)}${l(90)}${l(80)}${l(85)}</div>`;
}
async function analyze(reset) {
  if (!state.exe || state.inFlight) return;
  state.inFlight = true;
  const exe = state.exe;
  const first = !state.data;
  if (first) {
    $('#graphSkeleton').classList.toggle('hidden', state.view !== 'graph');
    $('#details').innerHTML = detailsSkeleton();
  }
  setProgress(true);
  try {
    const data = await api('analyze', { exe, hide: [...state.hide].join(','), reset: reset ? 1 : 0 });
    if (exe !== state.exe) return;
    applyData(data);
  } catch (e) {
    toast(t('errAnalyze', { msg: e.message }), 5000);
    if (first) renderDetails();
  } finally {
    state.inFlight = false; setProgress(false);
    $('#graphSkeleton').classList.add('hidden');
  }
}
async function regraph() {
  if (!state.exe) return;
  try {
    applyData(await api('graph', { exe: state.exe, hide: [...state.hide].join(',') }));
  } catch (e) { toast(t('errGeneric', { msg: e.message })); }
}

function buildIndices(data) {
  G.treeParent = new Map();
  G.treeKids = new Map();
  G.allById = new Map(data.nodes.map((n) => [n.id, n]));
  for (const e of data.edges) {
    if (e.kind === 'tree') {
      G.treeParent.set(e.t, e.s);
      if (!G.treeKids.has(e.s)) G.treeKids.set(e.s, []);
      G.treeKids.get(e.s).push(e.t);
    }
  }
}
function applyData(data) {
  state.data = data;
  buildIndices(data);
  updateTargetHeader();
  for (const b of $$('[data-count]')) b.textContent = data.summary.allCounts[b.dataset.count] || 0;
  setGraph(data);
  if (state.selected && !G.allById.has(state.selected)) state.selected = null;
  syncGraphChrome();
  updateStatusBar();
  renderDetails();
  renderActiveDataView();
}

function updateStatusBar() {
  const el = $('#statusbar');
  if (!state.data || state.view !== 'graph') { el.classList.add('hidden'); return; }
  const shown = filteredFolders().length;
  const fresh = state.data.nodes.filter((n) => n.type === 'folder' && n.touched && n.new).length;
  el.innerHTML = esc(t('statusBar', { scan: state.data.summary.scan, shown, total: state.data.summary.folders })) +
    (fresh ? `<span class="newb">${esc(t('statusBarNew', { n: fresh }))}</span>` : '');
  el.classList.remove('hidden');
}
function filteredFolders() {
  if (!state.data) return [];
  return state.data.nodes.filter((n) => n.type === 'folder' && n.touched && matchesSource(n) && matchesSearch(n));
}

function startLive() {
  state.live = true;
  $('#btnLive').classList.add('on');
  $('#btnLive').innerHTML = `<span class="ind"></span>${esc(t('watching'))}`;
  analyze(false);
  state.liveTimer = setInterval(() => analyze(false), 3000);
}
function stopLive() {
  state.live = false; clearInterval(state.liveTimer);
  $('#btnLive').classList.remove('on');
  $('#btnLive').textContent = t('watch');
}
$('#btnScan').addEventListener('click', () => analyze(false));
$('#btnLive').addEventListener('click', () => (state.live ? stopLive() : startLive()));
$('#btnReset').addEventListener('click', () => {
  state.sizes.clear(); state.collapsed.clear(); G.store.clear(); G.firstLoad = true; state.selected = null; state.data = null; analyze(true);
});
$('#btnLaunch').addEventListener('click', async () => {
  try {
    await api('launch', { exe: state.exe }, 'POST');
    toast(t('toastLaunch'));
    setTimeout(() => { if (!state.live) startLive(); }, 1200);
  } catch (e) { toast(t('errLaunch', { msg: e.message })); }
});

/* фильтры, виды и панель деталей */
function toggleCategory(cat, forceOn = false) {
  const chip = $(`#chips .chip[data-cat="${cat}"]`);
  if (!chip) return;
  const on = forceOn ? true : !state.hide.has(cat) ? false : true;
  if (on) state.hide.delete(cat); else state.hide.add(cat);
  chip.classList.toggle('on', on);
  regraph();
}
$('#chips').addEventListener('click', (e) => {
  const c = e.target.closest('.chip[data-cat]');
  if (c) toggleCategory(c.dataset.cat);
});
$('#srcFilter').addEventListener('change', (e) => {
  state.source = e.target.value;
  if (state.data) { setGraph(state.data); updateStatusBar(); renderActiveDataView(); }
});
$('#graphctl').addEventListener('click', (e) => {
  const gm = e.target.closest('.gmode[data-layout]');
  if (gm) return setLayout(gm.dataset.layout, true);
  const gc = e.target.closest('.gchip[data-layer]');
  if (!gc) return;
  gc.classList.toggle('on');
  state.layers[gc.dataset.layer] = gc.classList.contains('on');
  if (gc.dataset.layer === 'labels') G.dirty = true;
  else if (state.data) setGraph(state.data);
});
function syncGraphChrome() {
  const g = state.view === 'graph';
  const has = !!state.data;
  $('#canvas').classList.toggle('hidden', !g);
  $('#treeView').classList.toggle('hidden', state.view !== 'tree');
  $('#listView').classList.toggle('hidden', state.view !== 'list');
  $('#legend').classList.toggle('hidden', !g);
  $('#zoomctl').classList.toggle('hidden', !g);
  $('#graphctl').classList.toggle('hidden', !(g && has));
  $('#statusbar').classList.toggle('hidden', !(g && has));
  $('#empty').classList.toggle('hidden', has);
}
function setView(v) {
  state.view = v;
  $$('.tab[data-view]').forEach((x) => x.classList.toggle('on', x.dataset.view === v));
  syncGraphChrome();
  if (v === 'graph') resize(); else renderActiveDataView();
}
function renderActiveDataView() {
  if (state.view === 'tree') renderTree();
  else if (state.view === 'list') renderList();
}
$$('.tab[data-view]').forEach((tab) => tab.addEventListener('click', () => setView(tab.dataset.view)));

function togglePanel(open = !state.panelOpen) {
  state.panelOpen = open;
  $('#app').classList.toggle('panel-closed', !open);
  $('#btnPanel').classList.toggle('on', open);
  if (state.view === 'graph') resize();
}
$('#btnPanel').addEventListener('click', () => togglePanel());

$('#nodeSearch').addEventListener('input', (e) => {
  state.search = e.target.value.trim().toLowerCase();
  G.searchIdx = -1;
  G.dirty = true;
  updateStatusBar();
  renderActiveDataView();
  if (state.selected) renderDetails();
});
$('#nodeSearch').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !state.search) return;
  const hits = G.nodes.filter((n) => matchesSearch(n));
  if (!hits.length) return toast(t('toastNotFound'));
  G.searchIdx = ((G.searchIdx ?? -1) + 1) % hits.length;
  focusOnGraph(hits[G.searchIdx].id);
});

function focusOnGraph(id) {
  if (state.view !== 'graph') setView('graph');
  const n = G.store.get(id);
  selectNode(id);
  if (n && G.nodes.includes(n)) centerOn(n);
}

/* =====================================================================
   Граф: секторная силовая раскладка, радиальная раскладка и canvas
   ===================================================================== */
const canvas = $('#canvas');
const ctx = canvas.getContext('2d');
const G = {
  store: new Map(), allById: new Map(), treeParent: new Map(), treeKids: new Map(),
  nodes: [], links: [], adj: new Map(), rings: [],
  alpha: 0, alphaTarget: 0, view: { x: 0, y: 0, k: 1 }, w: 0, h: 0, dpr: 1,
  dirty: true, firstLoad: true, drag: null, pan: null, anim: null, morph: null, fading: false,
};
const ALPHA_MIN = 0.002, ALPHA_DECAY = 1 - Math.pow(0.001, 1 / 280), VEL_DECAY = 0.42, THETA2 = 0.81;
const NEW_FADE_MS = 8000;

function radius(n) {
  if (n.type === 'app') return 20;
  if (n.type === 'proc') return 11;
  if (n.type === 'reg') return 7;
  if (!n.touched) return n.ownedRoot ? 6.5 : 3.5;
  let r = 4.5 + Math.min(7, Math.log2(1 + (n.fileCount || 0)) * 1.1);
  if (n.ownedRoot) r += 2.8;
  return r;
}
function charge(n) { return { app: -820, proc: -400, reg: -150 }[n.type] ?? (n.touched ? -155 : -80); }
function colorOf(n) { return COLORS[n.cat] || COLORS.path; }

function visibleGraphSubset(data) {
  const L = state.layers;
  const keep = new Set();
  for (const n of data.nodes) {
    if (n.type === 'app') keep.add(n.id);
    else if (n.type === 'proc' && L.proc) keep.add(n.id);
    else if (n.type === 'reg' && L.registry) keep.add(n.id);
    else if (n.type === 'folder' && (!state.source || matchesSource(n))) {
      keep.add(n.id);
      if (state.source) {
        let p = G.treeParent.get(n.id);
        while (p && !keep.has(p)) { keep.add(p); p = G.treeParent.get(p); }
      }
    }
  }
  const nodes = data.nodes.filter((n) => keep.has(n.id));
  const edges = data.edges.filter((e) => keep.has(e.s) && keep.has(e.t) && (e.kind !== 'access' || L.access));
  return { nodes, edges };
}

function sectorAngle(n, ownedIdx, ownedTotal) {
  const h = strHash(n.id);
  const rad = (d) => (d * Math.PI) / 180;
  if (n.type === 'proc') return rad(18 + h * 84);
  if (n.type === 'reg') return rad(-28 + h * 34);
  if (n.cat === 'temp') return rad(-48 + h * 26);
  if (n.cat === 'shared') return rad(108 + h * 50);
  if (n.cat === 'system') return rad(-78 + h * 34);
  if (ownedIdx >= 0 && ownedTotal > 0) return rad(165 + ((ownedIdx + 0.5) / ownedTotal) * 140);
  return rad(165 + h * 140);
}

function computeRadialTargets(nodes, edges) {
  const app = nodes.find((n) => n.type === 'app');
  if (!app) return { targets: new Map(), rings: [] };
  const ids = new Set(nodes.map((n) => n.id));
  const kids = new Map(nodes.map((n) => [n.id, []]));
  const hasParent = new Set([app.id]);

  // сначала иерархия процессов и папок
  const treeEdges = edges.filter((e) => e.kind === 'spawn' || e.kind === 'tree');
  const ownedIds = nodes.filter((n) => n.ownedRoot).sort((a, b) => a.path.localeCompare(b.path)).map((n) => n.id);
  for (const id of ownedIds) {
    kids.get(app.id).push(id);
    hasParent.add(id);
  }
  for (const e of treeEdges) {
    if (ids.has(e.s) && ids.has(e.t) && !hasParent.has(e.t)) {
      kids.get(e.s).push(e.t);
      hasParent.add(e.t);
    }
  }
  // оставшиеся корни (верхние чужие, временные, процессы без родителя, реестр) цепляем прямо к центру
  const order = { owned: 0, proc: 1, reg: 2, temp: 3, shared: 4, system: 5, path: 6 };
  const orphans = nodes.filter((n) => !hasParent.has(n.id))
    .sort((a, b) => (order[a.cat] ?? 9) - (order[b.cat] ?? 9) || (a.path || '').localeCompare(b.path || ''));
  for (const o of orphans) {
    kids.get(app.id).push(o.id);
    hasParent.add(o.id);
  }
  const weight = new Map();
  const seen = new Set();
  function calcW(id) {
    if (seen.has(id)) return 1;
    seen.add(id);
    const ch = kids.get(id) || [];
    const w = ch.length ? ch.reduce((s, c) => s + calcW(c), 0) : 1;
    weight.set(id, w);
    return w;
  }
  calcW(app.id);

  const step = [0, 155, 285, 405, 515, 620, 720];
  const radiusAt = (d) => (d < step.length ? step[d] : step[step.length - 1] + (d - step.length + 1) * 98);
  const targets = new Map([[app.id, { x: 0, y: 0 }]]);
  let maxD = 0;
  const placed = new Set([app.id]);
  function layout(id, a0, a1, depth) {
    const ch = (kids.get(id) || []).filter((c) => !placed.has(c));
    if (!ch.length) return;
    maxD = Math.max(maxD, depth);
    const total = ch.reduce((s, c) => s + (weight.get(c) || 1), 0);
    let a = a0;
    const r = radiusAt(depth);
    for (const c of ch) {
      placed.add(c);
      const span = ((weight.get(c) || 1) / total) * (a1 - a0);
      const mid = a + span / 2;
      targets.set(c, { x: Math.cos(mid) * r, y: Math.sin(mid) * r });
      layout(c, a, a + span, depth + 1);
      a += span;
    }
  }
  layout(app.id, -Math.PI * 0.85, Math.PI * 1.15, 1);
  const rings = [];
  for (let d = 1; d <= maxD; d++) rings.push(radiusAt(d));
  return { targets, rings };
}

function setLayout(mode, animate = true) {
  state.layout = mode;
  $$('.gmode[data-layout]').forEach((b) => b.classList.toggle('on', b.dataset.layout === mode));
  syncPrefs();
  if (!G.nodes.length) return;
  if (mode === 'radial') {
    const rawEdges = G.links.map((l) => ({ s: l.source.id, t: l.target.id, kind: l.kind }));
    const { targets, rings } = computeRadialTargets(G.nodes, rawEdges);
    G.rings = rings;
    G.alpha = 0;
    const items = G.nodes.map((n) => {
      const to = targets.get(n.id) || { x: n.x, y: n.y };
      return { n, fx: n.x, fy: n.y, tx: to.x, ty: to.y };
    });
    if (animate) G.morph = { t0: performance.now(), items };
    else { for (const it of items) { it.n.x = it.tx; it.n.y = it.ty; it.n.vx = 0; it.n.vy = 0; } fit(false); }
  } else {
    G.rings = [];
    G.morph = null;
    G.alpha = 0.7;
    if (!animate) { for (let i = 0; i < 240; i++) tick(); fit(false); }
  }
  G.dirty = true;
}

function setGraph(data) {
  const now = performance.now();
  const sub = visibleGraphSubset(data);
  const ownedList = sub.nodes.filter((n) => n.ownedRoot).sort((a, b) => a.path.localeCompare(b.path)).map((n) => n.id);
  const parentOf = new Map();
  for (const kind of ['tree', 'spawn', 'static', 'access'])
    for (const e of data.edges) if (e.kind === kind && !parentOf.has(e.t)) parentOf.set(e.t, e.s);

  const fresh = [];
  const nodes = sub.nodes.map((d) => {
    let n = G.store.get(d.id);
    if (n) Object.assign(n, d);
    else {
      n = Object.assign({ vx: 0, vy: 0, born: G.firstLoad ? 0 : now }, d);
      G.store.set(d.id, n); fresh.push(n);
    }
    n.r = radius(n); n.q = charge(n);
    if (n.type === 'app' || n.type === 'proc') getCanvasIcon(n.path);
    return n;
  });

  // детерминированное секторное размещение новых узлов
  for (let pass = 0; pass < 8 && fresh.some((n) => n.x === undefined); pass++) {
    for (const n of fresh) {
      if (n.x !== undefined) continue;
      if (n.type === 'app') { n.x = 0; n.y = 0; continue; }
      const oi = ownedList.indexOf(n.id);
      if (oi >= 0) {
        const a = sectorAngle(n, oi, ownedList.length);
        n.x = Math.cos(a) * 185; n.y = Math.sin(a) * 185; continue;
      }
      const p = G.store.get(parentOf.get(n.id));
      if (p && p.x !== undefined && p.type !== 'app') {
        const base = Math.atan2(p.y, p.x);
        const a = base + (strHash(n.id) - 0.5) * 1.3;
        const dist = 36 + strHash(n.id + 'd') * 28;
        n.x = p.x + Math.cos(a) * dist; n.y = p.y + Math.sin(a) * dist;
      } else if (pass === 7 || !p || p.type === 'app') {
        const a = sectorAngle(n, -1, ownedList.length);
        const dist = (n.type === 'proc' ? 140 : 210) + strHash(n.id + 'r') * 65;
        n.x = Math.cos(a) * dist; n.y = Math.sin(a) * dist;
      }
    }
  }
  for (const n of fresh) if (n.x === undefined) { n.x = 120; n.y = 120; }

  const deg = new Map();
  for (const e of sub.edges) { deg.set(e.s, (deg.get(e.s) || 0) + 1); deg.set(e.t, (deg.get(e.t) || 0) + 1); }
  const KIND = { tree: { len: 48, str: 1 }, spawn: { len: 132, str: 0.72 }, static: { len: 155, str: 0.1 }, access: { len: 170, str: 0.03 } };
  G.links = sub.edges.map((e) => {
    const s = G.store.get(e.s), t = G.store.get(e.t), k = KIND[e.kind] || KIND.tree;
    const ds = deg.get(e.s), dt = deg.get(e.t);
    return {
      source: s, target: t, kind: e.kind,
      len: k.len + (e.kind === 'tree' ? (t.ownedRoot ? 26 : 0) + t.r + s.r : 0),
      str: k.str / Math.min(ds, dt), bias: ds / (ds + dt),
    };
  });
  G.adj = new Map();
  for (const l of G.links) {
    if (!G.adj.has(l.source.id)) G.adj.set(l.source.id, new Set());
    if (!G.adj.has(l.target.id)) G.adj.set(l.target.id, new Set());
    G.adj.get(l.source.id).add(l.target.id); G.adj.get(l.target.id).add(l.source.id);
  }
  G.nodes = nodes;

  if (state.layout === 'radial') {
    setLayout('radial', !G.firstLoad);
    G.firstLoad = false;
  } else if (G.firstLoad) {
    G.rings = [];
    G.alpha = 1;
    for (let i = 0; i < 260; i++) tick();
    G.firstLoad = false;
    fit(false);
  } else if (fresh.length) {
    G.alpha = Math.max(G.alpha, fresh.length > 20 ? 0.45 : 0.22);
  } else {
    G.alpha = Math.max(G.alpha, 0.04);
  }
  G.dirty = true;
}

/* ---- Barnes-Hut ---- */
function buildQuad(nodes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) { if (n.x < x0) x0 = n.x; if (n.y < y0) y0 = n.y; if (n.x > x1) x1 = n.x; if (n.y > y1) y1 = n.y; }
  const size = Math.max(x1 - x0, y1 - y0, 1) + 1;
  const root = { x0, y0, size, n: null, kids: null, extra: null };
  for (const n of nodes) qInsert(root, n, 0);
  qSum(root);
  return root;
}
function qInsert(q, n, d) {
  if (q.kids) return qKid(q, n, d);
  if (!q.n) { q.n = n; return; }
  if (d > 32) { (q.extra || (q.extra = [])).push(n); return; }
  const old = q.n; q.n = null; q.kids = [null, null, null, null];
  qKid(q, old, d); qKid(q, n, d);
}
function qKid(q, n, d) {
  const h = q.size / 2, i = (n.x >= q.x0 + h ? 1 : 0) + (n.y >= q.y0 + h ? 2 : 0);
  let k = q.kids[i];
  if (!k) k = q.kids[i] = { x0: q.x0 + (i & 1 ? h : 0), y0: q.y0 + (i & 2 ? h : 0), size: h, n: null, kids: null, extra: null };
  qInsert(k, n, d + 1);
}
function qSum(q) {
  let m = 0, cx = 0, cy = 0;
  if (q.kids) { for (const k of q.kids) if (k) { qSum(k); m += k.m; cx += k.cx * k.m; cy += k.cy * k.m; } }
  else { const pts = q.extra ? [q.n, ...q.extra] : [q.n]; for (const p of pts) if (p) { m += p.q; cx += p.x * p.q; cy += p.y * p.q; } }
  q.m = m; q.cx = m ? cx / m : 0; q.cy = m ? cy / m : 0;
}
function qApply(n, q, alpha) {
  if (!q || !q.m) return;
  let dx = q.cx - n.x, dy = q.cy - n.y, l = dx * dx + dy * dy;
  if (q.kids) {
    if ((q.size * q.size) / THETA2 < l) {
      if (l < 1) l = 1;
      n.vx += (dx * q.m * alpha) / l; n.vy += (dy * q.m * alpha) / l;
      return;
    }
    for (const k of q.kids) qApply(n, k, alpha);
    return;
  }
  const pts = q.extra ? [q.n, ...q.extra] : [q.n];
  for (const p of pts) {
    if (!p || p === n) continue;
    dx = p.x - n.x; dy = p.y - n.y;
    if (dx === 0 && dy === 0) { dx = 0.01; dy = -0.01; }
    l = dx * dx + dy * dy; if (l < 1) l = 1;
    n.vx += (dx * p.q * alpha) / l; n.vy += (dy * p.q * alpha) / l;
  }
}
function tick() {
  const a = G.alpha, nodes = G.nodes;
  if (!nodes.length) return;
  for (const l of G.links) {
    const s = l.source, t = l.target;
    let dx = t.x + t.vx - s.x - s.vx, dy = t.y + t.vy - s.y - s.vy;
    const d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
    const k = ((d - l.len) / d) * a * l.str;
    dx *= k; dy *= k;
    t.vx -= dx * l.bias; t.vy -= dy * l.bias;
    s.vx += dx * (1 - l.bias); s.vy += dy * (1 - l.bias);
  }
  const root = buildQuad(nodes);
  for (const n of nodes) qApply(n, root, a);
  for (const n of nodes) {
    const pull = n.type === 'app' ? 0.08 : 0.014;
    n.vx -= n.x * pull * a; n.vy -= n.y * pull * a;
    if (n.fx != null) { n.x = n.fx; n.y = n.fy; n.vx = 0; n.vy = 0; continue; }
    n.vx *= 1 - VEL_DECAY; n.vy *= 1 - VEL_DECAY;
    n.x += n.vx; n.y += n.vy;
  }
  G.alpha += (G.alphaTarget - G.alpha) * ALPHA_DECAY;
}

/* ---- отрисовка с защитой от наложения подписей ---- */
function resize() {
  const r = canvas.getBoundingClientRect();
  G.dpr = window.devicePixelRatio || 1; G.w = r.width; G.h = r.height;
  canvas.width = Math.round(r.width * G.dpr); canvas.height = Math.round(r.height * G.dpr);
  G.dirty = true;
}
window.addEventListener('resize', resize);

function focusSet() {
  const id = state.hover || state.selected;
  if (!id) return null;
  const s = new Set([id]);
  for (const x of G.adj.get(id) || []) s.add(x);
  return s;
}
function hexPath(x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  }
  ctx.closePath();
}
function shapePath(n, pad = 0, forceSquare = false) {
  const r = n.r + pad;
  if (n.type === 'proc' && !forceSquare) return hexPath(n.x, n.y, r * 1.08);
  ctx.beginPath();
  if (n.type === 'reg') {
    ctx.moveTo(n.x, n.y - r * 1.2); ctx.lineTo(n.x + r * 1.2, n.y); ctx.lineTo(n.x, n.y + r * 1.2); ctx.lineTo(n.x - r * 1.2, n.y); ctx.closePath();
  } else {
    ctx.rect(n.x - r, n.y - r, r * 2, r * 2);
  }
}

function draw(now) {
  const { w, h, dpr, view } = G, k = view.k;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!G.nodes.length) return false;
  ctx.translate(w / 2 + view.x, h / 2 + view.y);
  ctx.scale(k, k);
  const focus = focusSet();
  const fid = state.hover || state.selected;
  const lw = 1 / Math.sqrt(k);

  // концентрические направляющие в радиальном режиме
  if (G.rings.length) {
    ctx.strokeStyle = RULE2; ctx.lineWidth = lw; ctx.globalAlpha = 0.75;
    for (const r of G.rings) {
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  for (const l of G.links) {
    const s = l.source, t = l.target;
    const inF = !focus || s.id === fid || t.id === fid;
    let col, alpha, width = lw, dash = null;
    if (l.kind === 'tree') { col = colorOf(t.touched ? t : s); alpha = 0.55; width = 1.2 * lw; }
    else if (l.kind === 'spawn') { col = INK; alpha = 0.72; width = 1.8 * lw; }
    else if (l.kind === 'static') { col = ACCENT; alpha = 0.42; dash = [1.5, 4]; }
    else { col = INK; alpha = isDark() ? 0.16 : 0.12; dash = [4, 4]; }
    if (focus) alpha = inF ? Math.min(1, alpha * 1.9 + 0.15) : alpha * 0.16;
    ctx.globalAlpha = alpha; ctx.strokeStyle = col; ctx.lineWidth = width;
    ctx.setLineDash(dash ? dash.map((x) => x * lw) : []);
    ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(t.x, t.y); ctx.stroke();
  }
  ctx.setLineDash([]);

  const q = state.search;
  let fading = false;
  for (const n of G.nodes) {
    const hit = q && matchesSearch(n, q);
    const dim = (focus && !focus.has(n.id)) || (q && !hit && !focus);
    const col = colorOf(n);
    let base = dim ? 0.2 : 1;
    if (n.type === 'proc' && !(n.pidsAlive || []).length) base *= 0.45;
    ctx.globalAlpha = base;
    const ico = (n.type === 'app' || n.type === 'proc') ? getCanvasIcon(n.path) : null;

    if (n.type === 'app') {
      shapePath(n, 0, true);
      if (ico) {
        const pad = 4;
        ctx.fillStyle = FIELD; ctx.fill();
        ctx.drawImage(ico, n.x - n.r + pad, n.y - n.r + pad, (n.r - pad) * 2, (n.r - pad) * 2);
        ctx.strokeStyle = INK; ctx.lineWidth = 1.8 * lw; ctx.stroke();
      } else {
        ctx.fillStyle = INK; ctx.fill();
        ctx.fillStyle = PAPER; ctx.font = `700 ${n.r * 1.15}px Georgia`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText((n.label || '?')[0].toUpperCase(), n.x, n.y + 1);
      }
    } else if (n.type === 'proc' && ico) {
      const pad = 2.5;
      shapePath(n, 0, true);
      ctx.fillStyle = FIELD; ctx.fill();
      ctx.drawImage(ico, n.x - n.r + pad, n.y - n.r + pad, (n.r - pad) * 2, (n.r - pad) * 2);
      ctx.strokeStyle = COLORS.proc; ctx.lineWidth = 1.2 * lw; ctx.stroke();
    } else if (!n.touched && n.type === 'folder') {
      shapePath(n); ctx.fillStyle = PAPER; ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 1.3 * lw; ctx.stroke();
    } else {
      shapePath(n); ctx.fillStyle = col; ctx.fill();
      if (n.ownedRoot) { ctx.strokeStyle = col; ctx.lineWidth = 1.2 * lw; shapePath(n, 3.5); ctx.stroke(); }
    }
    if (n.born && now - n.born < NEW_FADE_MS) {
      fading = true;
      ctx.globalAlpha = base * (1 - (now - n.born) / NEW_FADE_MS);
      ctx.strokeStyle = ACCENT; ctx.lineWidth = 2 * lw; shapePath(n, 5, !!ico); ctx.stroke();
    }
    if (n.id === state.selected || hit) {
      ctx.globalAlpha = 1; ctx.strokeStyle = n.id === state.selected ? INK : ACCENT; ctx.lineWidth = 1.8 * lw;
      shapePath(n, n.ownedRoot ? 6.5 : 3.5, !!ico); ctx.stroke();
    }
  }

  // подписи в экранных координатах с проверкой пересечений
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const cands = [];
  for (const n of G.nodes) {
    const isFocus = n.id === fid;
    const hit = q && matchesSearch(n, q);
    const important = n.type === 'app' || n.type === 'proc' || n.ownedRoot;
    const show = isFocus || hit || state.layers.labels || important || (focus && focus.has(n.id)) ||
      (k > 1.25 && n.touched) || (k > 2.1 && !n.touched);
    if (!show) continue;
    if (focus && !focus.has(n.id) && !important) continue;
    const prio = isFocus ? 0 : n.type === 'app' ? 1 : hit ? 2 : n.ownedRoot ? 3 : n.type === 'proc' ? 4 : (focus && focus.has(n.id)) ? 5 : 6;
    cands.push({ n, prio, important, isFocus, hit });
  }
  cands.sort((a, b) => a.prio - b.prio);
  const placed = [];
  for (const c of cands) {
    const n = c.n;
    let text = n.label || '';
    if (text.length > 38) text = '...' + text.slice(-36);
    if (n.type === 'proc' && (n.pidsAlive || []).length > 1) text += ` x${n.pidsAlive.length}`;
    const pxSize = n.type === 'app' ? 14.5 : n.ownedRoot ? 12.2 : 11.2;
    const serif = n.type === 'app' || n.ownedRoot;
    ctx.font = serif ? `${n.type === 'app' ? 700 : 600} ${pxSize}px Georgia`
      : `${c.important ? 600 : 400} ${pxSize}px "Segoe UI"`;
    const sx = w / 2 + view.x + n.x * k;
    const sy = h / 2 + view.y + (n.y + n.r * (n.type === 'reg' ? 1.2 : 1)) * k + (n.ownedRoot ? 6 : 3);
    if (sx < -160 || sx > w + 160 || sy < -30 || sy > h + 30) continue;
    const tw = ctx.measureText(text).width + 8;
    const th = pxSize + 3;
    const box = [sx - tw / 2, sy, sx + tw / 2, sy + th];
    if (c.prio >= 2 && !state.layers.labels && placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) {
      continue;
    }
    placed.push(box);
    ctx.globalAlpha = (focus && !focus.has(n.id)) || (q && !c.hit && !focus && c.prio > 2) ? 0.3 : 1;
    ctx.lineWidth = 4; ctx.strokeStyle = PAPER; ctx.lineJoin = 'round';
    ctx.strokeText(text, sx, sy);
    ctx.fillStyle = c.hit ? ACCENT : c.important ? INK : INK2;
    ctx.fillText(text, sx, sy);
  }
  ctx.globalAlpha = 1;
  return fading;
}

function loop(now) {
  let active = false;
  if (G.morph) {
    const p = Math.min(1, (now - G.morph.t0) / 380), e = 1 - Math.pow(1 - p, 3);
    for (const it of G.morph.items) {
      it.n.x = it.fx + (it.tx - it.fx) * e;
      it.n.y = it.fy + (it.ty - it.fy) * e;
      it.n.vx = 0; it.n.vy = 0;
    }
    if (p >= 1) { G.morph = null; fit(true); }
    active = true;
  } else if (state.layout === 'force' && (G.alpha > ALPHA_MIN || G.drag)) {
    tick(); active = true;
  }
  if (G.anim) {
    const p = Math.min(1, (now - G.anim.t0) / 380), e = 1 - Math.pow(1 - p, 3);
    G.view.x = G.anim.from.x + (G.anim.to.x - G.anim.from.x) * e;
    G.view.y = G.anim.from.y + (G.anim.to.y - G.anim.from.y) * e;
    G.view.k = G.anim.from.k + (G.anim.to.k - G.anim.from.k) * e;
    if (p >= 1) G.anim = null;
    active = true;
  }
  if (active || G.dirty || G.fading) { G.fading = draw(now); G.dirty = false; }
  requestAnimationFrame(loop);
}

/* ---- камера и мышь ---- */
function toWorld(sx, sy) { return { x: (sx - G.w / 2 - G.view.x) / G.view.k, y: (sy - G.h / 2 - G.view.y) / G.view.k }; }
function fit(animate = true) {
  if (!G.nodes.length || !G.w || !G.h) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of G.nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
  const k = Math.max(0.08, Math.min(2.1, Math.min((G.w - 40) / (x1 - x0 + 160), (G.h - 60) / (y1 - y0 + 160))));
  const to = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k + 12 };
  if (animate) G.anim = { t0: performance.now(), from: { ...G.view }, to }; else Object.assign(G.view, to);
  G.dirty = true;
}
function centerOn(n) {
  const k = Math.max(G.view.k, 1.35);
  G.anim = { t0: performance.now(), from: { ...G.view }, to: { k, x: -n.x * k, y: -n.y * k } };
}
function zoomAt(sx, sy, factor) {
  const k0 = G.view.k, k1 = Math.max(0.05, Math.min(6, k0 * factor));
  const cx = sx - G.w / 2, cy = sy - G.h / 2;
  G.view.x = cx - ((cx - G.view.x) * k1) / k0;
  G.view.y = cy - ((cy - G.view.y) * k1) / k0;
  G.view.k = k1; G.dirty = true;
}
$('#zIn').onclick = () => zoomAt(G.w / 2, G.h / 2, 1.3);
$('#zOut').onclick = () => zoomAt(G.w / 2, G.h / 2, 1 / 1.3);
$('#zFit').onclick = () => fit(true);

function nodeAt(sx, sy) {
  const p = toWorld(sx, sy);
  let best = null, bd = Infinity;
  for (const n of G.nodes) {
    const d = Math.max(Math.abs(n.x - p.x), Math.abs(n.y - p.y)), lim = n.r * 1.15 + 5 / G.view.k;
    if (d < lim && d < bd) { bd = d; best = n; }
  }
  return best;
}
canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  hideCtxMenu();
  const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  const n = nodeAt(sx, sy);
  G.downAt = { sx, sy, moved: false, node: n };
  if (n) {
    G.drag = n; n.fx = n.x; n.fy = n.y;
    if (state.layout === 'force') { G.alphaTarget = 0.22; G.alpha = Math.max(G.alpha, 0.22); }
  } else {
    G.pan = { sx, sy, vx: G.view.x, vy: G.view.y };
  }
  canvas.classList.add('dragging');
});
window.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  if (G.downAt && Math.hypot(sx - G.downAt.sx, sy - G.downAt.sy) > 3) G.downAt.moved = true;
  if (G.drag) {
    const p = toWorld(sx, sy);
    G.drag.fx = p.x; G.drag.fy = p.y; G.drag.x = p.x; G.drag.y = p.y; G.dirty = true; hideTip(); return;
  }
  if (G.pan) { G.view.x = G.pan.vx + sx - G.pan.sx; G.view.y = G.pan.vy + sy - G.pan.sy; G.dirty = true; hideTip(); return; }
  if (e.target !== canvas) return;
  const n = nodeAt(sx, sy);
  const id = n ? n.id : null;
  if (id !== state.hover) { state.hover = id; G.dirty = true; }
  canvas.classList.toggle('hover', !!n);
  if (n) showTip(n, sx, sy); else hideTip();
});
window.addEventListener('mouseup', () => {
  if (G.downAt && !G.downAt.moved) selectNode(G.downAt.node ? G.downAt.node.id : null);
  if (G.drag) { G.drag.fx = null; G.drag.fy = null; G.alphaTarget = 0; }
  G.drag = null; G.pan = null; G.downAt = null;
  canvas.classList.remove('dragging');
});
canvas.addEventListener('mouseleave', () => { state.hover = null; G.dirty = true; hideTip(); });
canvas.addEventListener('dblclick', (e) => {
  const r = canvas.getBoundingClientRect();
  const n = nodeAt(e.clientX - r.left, e.clientY - r.top);
  if (n && n.type !== 'reg') openPath(n.path);
});
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  const n = nodeAt(e.clientX - r.left, e.clientY - r.top);
  if (n) { hideTip(); selectNode(n.id); showCtxMenu(n, e.clientX, e.clientY); }
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
}, { passive: false });

function showTip(n, sx, sy) {
  const el = $('#tooltip');
  const srcs = (n.sources || []).map((s) => srcInfo(s)[0]).join(', ');
  const sz = n.type === 'folder' ? fmtSizeShort(n.id) : '';
  el.innerHTML = `<b>${esc(n.label)}</b> <span class="muted">${esc(catName(n.cat))}</span>
    <div class="tp">${esc(n.path)}</div>
    ${srcs ? `<div style="margin-top:3px">${esc(srcs)}</div>` : ''}
    ${n.fileCount || sz ? `<div class="muted">${[n.fileCount && t('filesSeen', { n: n.fileCount }), sz].filter(Boolean).join(', ')}</div>` : ''}`;
  el.classList.remove('hidden');
  const tw = el.offsetWidth, th = el.offsetHeight;
  el.style.left = Math.min(sx + 16, G.w - tw - 8) + 'px';
  el.style.top = Math.min(sy + 16, G.h - th - 8) + 'px';
}
function hideTip() { $('#tooltip').classList.add('hidden'); }

/* =====================================================================
   Дерево (сгруппированное по смыслу)
   ===================================================================== */
function renderTree() {
  const el = $('#treeView');
  if (!state.data) { el.innerHTML = ''; return; }
  const folders = filteredFolders();
  const byCat = { owned: [], shared: [], temp: [], system: [] };
  for (const n of folders) (byCat[n.cat] || byCat.shared).push(n);

  function renderSubtree(rootList, showFullTop) {
    const set = new Set(rootList.map((n) => n.id));
    const kids = new Map();
    const tops = [];
    for (const n of rootList) {
      let p = G.treeParent.get(n.id);
      while (p && !set.has(p)) p = G.treeParent.get(p);
      if (p) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(n); }
      else tops.push(n);
    }
    const sortByPath = (a, b) => a.path.localeCompare(b.path);
    tops.sort(sortByPath);
    for (const arr of kids.values()) arr.sort(sortByPath);

    function walk(n, parentPath) {
      const ch = kids.get(n.id) || [];
      const col = state.collapsed.has(n.id) && !state.search;
      const text = parentPath ? (n.path.slice(parentPath.length).replace(/^\\+/, '') || n.path) : (showFullTop ? n.path : n.label);
      const sz = fmtSizeShort(n.id);
      const row = `<div class="trow ${n.id === state.selected ? 'sel' : ''}" data-id="${esc(n.id)}" title="${esc(n.path)}">
        <button class="ttog" data-tog="${ch.length ? esc(n.id) : ''}" tabindex="-1">${ch.length ? (col ? '+' : '-') : ''}</button>
        ${sw(colorOf(n))}
        <span class="tlabel ${!parentPath && n.ownedRoot ? 'root' : ''}">${esc(text)}</span>
        ${n.ownedRoot ? `<span class="tag">${esc(t('rootShort'))}</span>` : ''}
        ${n.new ? `<span class="tag new">${esc(t('newTag'))}</span>` : ''}
        ${n.fileCount ? `<span class="tmeta2">${n.fileCount}</span>` : ''}
        ${sz ? `<span class="tmeta2">${esc(sz)}</span>` : (!parentPath && n.ownedRoot ? `<button class="btn xs" data-tsize="${esc(n.id)}">${esc(t('size'))}</button>` : '')}
        <button class="btn xs" data-topen="${esc(n.id)}">${esc(t('open'))}</button>
      </div>`;
      if (!ch.length || col) return row;
      return row + `<div class="tguide">${ch.map((c) => walk(c, n.path)).join('')}</div>`;
    }
    return tops.map((n) => walk(n, '')).join('');
  }

  const sections = [];
  const groups = [
    ['owned', COLORS.owned, t('groupOwned')],
    ['shared', COLORS.shared, t('groupShared')],
    ['temp', COLORS.temp, t('groupTemp')],
    ['system', COLORS.system, t('groupSystem')],
  ];
  for (const [cat, col, title] of groups) {
    if (!byCat[cat].length) continue;
    sections.push(`<section class="tgroup"><div class="tghead">${sw(col)}${esc(title)}<b>${byCat[cat].length}</b></div>${renderSubtree(byCat[cat], true)}</section>`);
  }

  // дерево процессов
  const procs = state.data.nodes.filter((n) => (n.type === 'app' || n.type === 'proc') && matchesSearch(n));
  if (procs.length && !state.source) {
    const pset = new Set(procs.map((n) => n.id));
    const pkids = new Map();
    const hasP = new Set();
    for (const e of state.data.edges) {
      if (e.kind === 'spawn' && pset.has(e.s) && pset.has(e.t)) {
        if (!pkids.has(e.s)) pkids.set(e.s, []);
        pkids.get(e.s).push(G.allById.get(e.t));
        hasP.add(e.t);
      }
    }
    const ptops = procs.filter((n) => !hasP.has(n.id));
    const pwalk = (n) => {
      const ch = pkids.get(n.id) || [];
      const alive = (n.pidsAlive || []).length;
      const row = `<div class="trow ${n.id === state.selected ? 'sel' : ''}" data-id="${esc(n.id)}" title="${esc(n.path)}">
        <span class="ttog"></span>
        ${iconBoxHtml(n.path, (n.label || '?')[0].toUpperCase(), 'pico')}
        <span class="tlabel ${alive ? '' : 'dim'}">${esc(n.label)}</span>
        <span class="tmeta2">${alive ? `x${alive}` : t('statusStopped')}</span>
        <button class="btn xs" data-topen="${esc(n.id)}">${esc(t('open'))}</button>
      </div>`;
      return ch.length ? row + `<div class="tguide">${ch.map(pwalk).join('')}</div>` : row;
    };
    sections.push(`<section class="tgroup"><div class="tghead">${sw(COLORS.proc, 'hex')}${esc(t('groupProcs'))}<b>${procs.length}</b></div>${ptops.map(pwalk).join('')}</section>`);
  }

  // реестр
  const regs = state.data.nodes.filter((n) => n.type === 'reg' && matchesSearch(n));
  if (regs.length && (!state.source || state.source === 'registry')) {
    const rows = regs.map((n) => `<div class="trow ${n.id === state.selected ? 'sel' : ''}" data-id="${esc(n.id)}">
      <span class="ttog"></span>${sw(COLORS.registry, 'dia')}<span class="tlabel">${esc(n.path)}</span>
      <button class="btn xs" data-tcopy="${esc(n.id)}">${esc(t('copyPath'))}</button></div>`).join('');
    sections.push(`<section class="tgroup"><div class="tghead">${sw(COLORS.registry, 'dia')}${esc(t('groupReg'))}<b>${regs.length}</b></div>${rows}</section>`);
  }

  const hasOwned = (state.data.summary.ownedRoots || []).length > 0;
  el.innerHTML = `<div class="treebar">
      <div class="grp">
        <button class="btn quiet xs" data-treeact="expand">${esc(t('expandAll'))}</button>
        <button class="btn quiet xs" data-treeact="collapse">${esc(t('collapseAll'))}</button>
        ${hasOwned ? `<button class="btn quiet xs" data-treeact="sizes" ${state.measuringAll ? 'disabled' : ''}>${esc(state.measuringAll ? t('calculating') : t('calcAllSizes'))}</button>` : ''}
      </div>
      <span class="muted small mono">${esc(t('statusBar', { scan: state.data.summary.scan, shown: folders.length, total: state.data.summary.folders }))}</span>
    </div>` + (sections.join('') || `<div class="muted" style="padding:14px 0">${esc(t('emptyTable'))}</div>`);
}
$('#treeView').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-treeact]');
  if (act) {
    if (act.dataset.treeact === 'expand') { state.collapsed.clear(); renderTree(); }
    else if (act.dataset.treeact === 'collapse') {
      for (const n of state.data.nodes) if (n.type === 'folder') state.collapsed.add(n.id);
      renderTree();
    } else measureAllOwned();
    return;
  }
  const tog = e.target.closest('[data-tog]');
  if (tog && tog.dataset.tog) {
    const id = tog.dataset.tog;
    if (state.collapsed.has(id)) state.collapsed.delete(id); else state.collapsed.add(id);
    return renderTree();
  }
  const op = e.target.closest('[data-topen]');
  if (op) { const n = G.allById.get(op.dataset.topen); if (n) openPath(n.path); return; }
  const cp = e.target.closest('[data-tcopy]');
  if (cp) { const n = G.allById.get(cp.dataset.tcopy); if (n) copy(n.path); return; }
  const sz = e.target.closest('[data-tsize]');
  if (sz) {
    const n = G.allById.get(sz.dataset.tsize);
    if (n) { await measureFolder(n.path, true); renderTree(); renderDetails(); }
    return;
  }
  const row = e.target.closest('.trow[data-id]');
  if (row) selectNode(row.dataset.id);
});
$('#treeView').addEventListener('dblclick', (e) => {
  const row = e.target.closest('.trow[data-id]');
  const n = row && G.allById.get(row.dataset.id);
  if (n && n.type !== 'reg') openPath(n.path);
});
$('#treeView').addEventListener('contextmenu', (e) => {
  const row = e.target.closest('.trow[data-id]');
  const n = row && G.allById.get(row.dataset.id);
  if (n) { e.preventDefault(); selectNode(n.id); showCtxMenu(n, e.clientX, e.clientY); }
});

/* =====================================================================
   Список (таблица)
   ===================================================================== */
const CAT_ORDER = { owned: 0, shared: 1, temp: 2, system: 3, path: 4 };
function renderList() {
  const el = $('#listView');
  if (!state.data) { el.innerHTML = ''; return; }
  const rows = filteredFolders();
  const { col, dir } = state.sort;
  const sizeVal = (n) => { const r = state.sizes.get(n.id); return r && r !== 'loading' ? r.bytes : -1; };
  rows.sort((a, b) => {
    let r;
    if (col === 'cat') r = CAT_ORDER[a.cat] - CAT_ORDER[b.cat] || a.path.localeCompare(b.path);
    else if (col === 'files') r = (a.fileCount || 0) - (b.fileCount || 0);
    else if (col === 'src') r = a.sources.length - b.sources.length;
    else if (col === 'size') r = sizeVal(a) - sizeVal(b);
    else r = a.path.localeCompare(b.path);
    return r * dir;
  });
  const th = (key, label, cls = '') => `<th data-sort="${key}" class="${cls}">${esc(label)}${col === key ? ` <span class="dir">${dir > 0 ? '↑' : '↓'}</span>` : ''}</th>`;
  el.innerHTML = `<table class="flist"><thead><tr>
      ${th('cat', t('colType'))}${th('path', t('colFolder'))}${th('src', t('colWhy'))}<th>${esc(t('colProcs'))}</th>${th('files', t('colFiles'), 'num')}${th('size', t('size'), 'num')}
    </tr></thead><tbody>${rows.map((n) => `
      <tr data-id="${esc(n.id)}" class="${n.id === state.selected ? 'sel' : ''}">
        <td><span class="cat" style="--c:${colorOf(n)}">${esc(catShort(n.cat))}</span>${n.new ? ` <span class="tag new">${esc(t('newTag'))}</span>` : ''}</td>
        <td class="p mono">${esc(n.path)}</td>
        <td>${n.sources.map((s) => `<span class="src">${esc(srcInfo(s)[0])}</span>`).join('')}</td>
        <td>${(n.procs || []).map((p) => `<span class="src">${esc(p)}</span>`).join('')}</td>
        <td class="mono num">${n.fileCount || ''}</td>
        <td class="mono num">${esc(fmtSizeShort(n.id))}</td>
      </tr>`).join('')}</tbody></table>
      ${rows.length ? '' : `<div class="muted" style="padding:14px 0">${esc(t('emptyTable'))}</div>`}`;
}
$('#listView').addEventListener('click', (e) => {
  const thEl = e.target.closest('th[data-sort]');
  if (thEl) {
    const c = thEl.dataset.sort;
    state.sort = { col: c, dir: state.sort.col === c ? -state.sort.dir : 1 };
    return renderList();
  }
  const tr = e.target.closest('tr[data-id]'); if (tr) selectNode(tr.dataset.id);
});
$('#listView').addEventListener('dblclick', (e) => {
  const tr = e.target.closest('tr[data-id]');
  const n = tr && G.allById.get(tr.dataset.id);
  if (n) openPath(n.path);
});
$('#listView').addEventListener('contextmenu', (e) => {
  const tr = e.target.closest('tr[data-id]');
  const n = tr && G.allById.get(tr.dataset.id);
  if (n) { e.preventDefault(); selectNode(n.id); showCtxMenu(n, e.clientX, e.clientY); }
});

/* =====================================================================
   Панель подробностей
   ===================================================================== */
function selectNode(id) {
  state.selected = id;
  G.dirty = true;
  renderDetails();
  if (state.view === 'list') $$('#listView tr[data-id]').forEach((tr) => tr.classList.toggle('sel', tr.dataset.id === id));
  if (state.view === 'tree') $$('#treeView .trow[data-id]').forEach((r) => r.classList.toggle('sel', r.dataset.id === id));
}
async function openPath(p) { try { await api('open', { path: p }, 'POST'); } catch (e) { toast(e.message); } }

function renderDetails() {
  const el = $('#details');
  if (!state.data) { el.innerHTML = idleHint(); return; }
  const n = state.selected && G.allById.get(state.selected);
  if (!n) return renderSummary(el);
  if (n.type === 'app' || n.type === 'proc') return renderProc(el, n);
  if (n.type === 'reg') return renderReg(el, n);
  return renderFolder(el, n);
}
function backRow(n) {
  const canFocus = state.view !== 'graph' && G.nodes.some((g) => g.id === n.id);
  return `<div class="backrow">
    <button class="linkbtn" data-back="1">&larr; ${esc(t('backToSummary'))}</button>
    ${canFocus ? `<button class="linkbtn" data-focus="${esc(n.id)}">${esc(t('ctxFocus'))}</button>` : ''}
  </div>`;
}
function idleHint() {
  return `<div class="kicker2">${esc(t('idleKicker'))}</div>
    <div class="dtitle">${esc(t('idleTitle'))}</div>
    <div class="hint" style="margin-top:10px"><p>${esc(t('idleP1'))}</p><p>${esc(t('idleP2'))}</p></div>`;
}
function adminNotice(s) {
  if (state.status.admin) return '';
  const need = s.denied > 0;
  return `<div class="notice ${need ? 'warn' : ''}">
    ${esc(need ? t('adminDenied', { n: s.denied }) : t('adminHint'))}
    <button class="btn" data-elevate="1">${esc(t('adminBtn'))}</button></div>`;
}

function renderSummary(el) {
  const s = state.data.summary, info = s.info || {}, c = s.allCounts || {};
  const name = info.ProductName || s.exe.split('\\').pop();
  const catRows = [
    ['owned', COLORS.owned, 'sq', t('rowOwned'), c.owned || 0],
    ['shared', COLORS.shared, 'sq', t('rowShared'), c.shared || 0],
    ['temp', COLORS.temp, 'sq', t('rowTemp'), c.temp || 0],
    ['system', COLORS.system, 'sq', t('rowSystem'), c.system || 0],
  ];
  const roots = s.ownedRoots || [];
  const tot = ownedTotalBytes(roots);
  const maxBytes = roots.reduce((m, p) => {
    const r = state.sizes.get(pathId(p));
    return r && r !== 'loading' ? Math.max(m, r.bytes) : m;
  }, 0);

  el.innerHTML = `
    <div class="dhead">${iconBoxHtml(s.exe, name[0]?.toUpperCase() || '?', 'dico')}
      <div><div class="kicker2">${esc(t('summaryKicker'))}</div>
      <div class="dtitle">${esc(name)}</div>
      <div class="dsub">${esc([info.CompanyName, info.ProductVersion && t('version', { v: info.ProductVersion })].filter(Boolean).join(', '))}</div></div></div>
    <div class="dpath" data-copy="${esc(s.exe)}" title="${esc(t('clickCopyTitle'))}">${esc(s.exe)}</div>
    <div class="btnrow">
      ${s.installRoot ? `<button class="btn" data-open="${esc(s.installRoot)}">${esc(t('installFolder'))}</button>` : ''}
      <button class="btn" data-copy="${esc(s.exe)}">${esc(t('copyPath'))}</button>
    </div>
    ${s.alive === 0 ? `<div class="notice">${esc(t('notRunningNote'))}</div>` : ''}
    ${adminNotice(s)}
    <h3>${esc(t('scanSummary'))}</h3>
    <table class="ledger">
      ${catRows.map(([cat, col, shape, l, n]) => `<tr class="click ${state.hide.has(cat) ? 'off' : ''}" data-catrow="${cat}"><td>${sw(col, shape)}${esc(l)}</td><td class="n">${n}</td></tr>`).join('')}
      <tr><td>${sw(COLORS.proc, 'hex')}${esc(t('rowAlive'))}</td><td class="n">${s.alive}</td></tr>
      <tr><td>${sw(COLORS.registry, 'dia')}${esc(t('rowReg'))}</td><td class="n">${s.registry}</td></tr>
    </table>
    <div class="hrow">
      <h3>${esc(t('ownedFoldersTitle'))}</h3>
      ${roots.length ? `<button class="linkbtn" data-allsize="1">${esc(state.measuringAll ? t('calculating') : t('calcAllSizes'))}</button>` : ''}
    </div>
    ${roots.map((p) => {
      const k = pathId(p);
      const r = state.sizes.get(k);
      const sz = fmtSizeShort(k);
      const pct = maxBytes > 0 && r && r !== 'loading' ? Math.max(2, Math.round((r.bytes / maxBytes) * 100)) : 0;
      return `<div class="rootitem" data-node="${esc(k)}" data-path="${esc(p)}">
        <div class="roottop">${sw(COLORS.owned)}<span class="rp">${esc(p)}</span>${sz ? `<span class="rsz">${esc(sz)}</span>` : ''}</div>
        ${pct ? `<div class="bar"><span style="width:${pct}%"></span></div>` : ''}
      </div>`;
    }).join('') || `<div class="muted small">${esc(t('noneFound'))}</div>`}
    ${tot.count ? `<div class="totalrow"><span>${esc(t('totalSize'))}</span><span class="mono">${tot.partial ? '>' : ''}${esc(fmtBytes(tot.sum))}</span></div>` : ''}
    <h3>${esc(t('howToRead'))}</h3>
    <div class="hint">
      <p>${esc(t('helpP1'))}</p><p>${esc(t('helpP2'))}</p><p>${esc(t('helpP3'))}</p>
      <p>${esc(t('helpP4', { scan: s.scan, folders: s.folders }))}${state.live ? esc(t('helpWatching')) : ''}</p>
    </div>`;
}

function reasons(srcs) {
  return (srcs || []).map((s) => {
    const r = srcInfo(s);
    return `<div class="reason"><b>${esc(r[0])}</b><small>${esc(r[1])}</small></div>`;
  }).join('');
}
function breadcrumbs(n) {
  const chain = [];
  let p = G.treeParent.get(n.id);
  while (p) {
    const pn = G.allById.get(p);
    if (!pn) break;
    chain.unshift(pn);
    p = G.treeParent.get(p);
  }
  if (!chain.length) return '';
  return `<div class="crumbs">${chain.map((x) => `<button data-node="${esc(x.id)}">${esc(x.label)}</button>`).join('<span>/</span>')}</div>`;
}
function fmtSizeFull(r) {
  if (!r) return '';
  if (r === 'loading') return t('calcSize');
  const loc = locale();
  return t('sizeResult', { size: fmtBytes(r.bytes), files: r.files.toLocaleString(loc), dirs: r.dirs.toLocaleString(loc) }) +
    (r.partial ? t('sizePartial') : '');
}

function renderFolder(el, n) {
  const col = colorOf(n);
  const sz = state.sizes.get(n.id);
  const q = state.search;
  const files = (n.files || []).slice();
  if (q) files.sort((a, b) => (b.toLowerCase().includes(q) ? 1 : 0) - (a.toLowerCase().includes(q) ? 1 : 0));
  const procByName = new Map(state.data.nodes.filter((x) => x.type === 'app' || x.type === 'proc').map((x) => [x.label, x.id]));
  const kids = (G.treeKids.get(n.id) || []).map((id) => G.allById.get(id)).filter(Boolean);

  el.innerHTML = `${backRow(n)}${breadcrumbs(n)}
    <div class="kicker2">${esc(t('folderKicker'))}</div>
    <div class="dtitle">${esc(n.path.split('\\').filter(Boolean).pop() || n.path)}</div>
    <div class="catline" style="--c:${col}">${esc(catName(n.cat))}${n.ownedRoot ? esc(t('ownedRootTag')) : ''}</div>
    <div class="dpath" data-copy="${esc(n.path)}" title="${esc(t('clickCopyTitle'))}">${esc(n.path)}</div>
    <div class="btnrow">
      <button class="btn" data-open="${esc(n.path)}">${esc(t('open'))}</button>
      <button class="btn" data-copy="${esc(n.path)}">${esc(t('copyPath'))}</button>
      <button class="btn" data-size="${esc(n.path)}">${esc(t('size'))}</button>
    </div>
    <div id="sizeOut" class="muted small mono">${esc(fmtSizeFull(sz))}</div>
    ${n.touched ? `<h3>${esc(t('whyLinked'))}</h3>${reasons(n.sources)}` : `<div class="notice">${esc(t('interNote'))}</div>`}
    ${n.procs && n.procs.length ? `<h3>${esc(t('processesTitle'))}</h3><div>${n.procs.map((p) => {
      const pid = procByName.get(p);
      return pid ? `<button class="src click" data-node="${esc(pid)}">${esc(p)}</button>` : `<span class="src">${esc(p)}</span>`;
    }).join('')}</div>` : ''}
    ${files.length ? `<h3>${esc(t('filesTitle', { n: n.fileCount }))}</h3>
      <div class="filelist">${files.map((f) => `<div class="${q && f.toLowerCase().includes(q) ? 'hit' : ''}" title="${esc(f)}">${esc(f)}</div>`).join('')}</div>` : ''}
    ${kids.length ? `<h3>${esc(t('childrenTitle', { n: kids.length }))}</h3>` + kids.map((k) =>
      `<div class="rowlink" data-node="${esc(k.id)}">${k.touched ? sw(colorOf(k)) : sw('', 'hollow')}<span>${esc(k.label)}</span></div>`).join('') : ''}`;
}

function renderProc(el, n) {
  const info = n.info || {};
  const alive = n.pidsAlive || [];
  const isApp = n.type === 'app';
  const folders = state.data.edges.filter((e) => e.kind === 'access' && e.s === n.id).map((e) => G.allById.get(e.t)).filter(Boolean);
  const kids = state.data.edges.filter((e) => e.kind === 'spawn' && e.s === n.id).map((e) => G.allById.get(e.t)).filter(Boolean);
  el.innerHTML = `${backRow(n)}
    <div class="dhead">${iconBoxHtml(n.path, (n.label || '?')[0].toUpperCase(), 'dico')}
      <div><div class="kicker2">${esc(t(isApp ? 'appKicker' : 'procKicker'))}</div>
      <div class="dtitle">${esc(n.label)}</div>
      <div class="dsub">${esc([info.FileDescription, info.CompanyName].filter(Boolean).join(', '))}</div></div></div>
    <div class="dpath" data-copy="${esc(n.path)}" title="${esc(t('clickCopyTitle'))}">${esc(n.path)}</div>
    <div class="btnrow">
      <button class="btn" data-open="${esc(n.path)}">${esc(t('showExe'))}</button>
      <button class="btn" data-copy="${esc(n.path)}">${esc(t('copyPath'))}</button>
      ${!isApp ? `<button class="btn" data-analyze="${esc(n.path)}">${esc(t('analyzeSep'))}</button>` : ''}
    </div>
    <h3>${esc(t('statusTitle'))}</h3>
    <div class="kv">
      <div>${esc(t('statusLabel'))}</div><div>${esc(alive.length ? t('statusRunning', { n: alive.length }) : t('statusStopped'))}</div>
      ${alive.length ? `<div>PID</div><div class="mono">${alive.slice(0, 30).join(', ')}${alive.length > 30 ? '...' : ''}</div>` : ''}
      ${info.ProductVersion ? `<div>${esc(t('versionLabel'))}</div><div>${esc(info.ProductVersion)}</div>` : ''}
      ${n.cwd && n.cwd.length ? `<div>${esc(t('cwdLabel'))}</div><div class="mono">${n.cwd.map(esc).join('<br>')}</div>` : ''}
    </div>
    ${n.denied ? `<div class="notice warn">${esc(t('procDenied'))}</div>` : ''}
    ${n.cmdlines && n.cmdlines.length ? `<h3>${esc(t('cmdlineTitle'))}</h3>${n.cmdlines.map((c) => `<div class="cmd">${esc(c)}</div>`).join('')}` : ''}
    ${kids.length ? `<h3>${esc(t('spawnsTitle'))}</h3>${kids.map((k) => `<div class="rowlink" data-node="${esc(k.id)}">${sw(COLORS.proc, 'hex')}${esc(k.label)}</div>`).join('')}` : ''}
    ${folders.length ? `<h3>${esc(t('accessesTitle', { n: folders.length }))}</h3>${folders.map((k) => `<div class="rowlink" data-node="${esc(k.id)}">${sw(colorOf(k))}<span>${esc(k.path)}</span></div>`).join('')}` : ''}`;
}

function renderReg(el, n) {
  el.innerHTML = `${backRow(n)}
    <div class="kicker2">${esc(t('regKicker'))}</div>
    <div class="dtitle">${esc(n.label)}</div>
    <div class="catline" style="--c:${COLORS.registry}">${esc(t('regSub'))}</div>
    <div class="dpath" data-copy="${esc(n.path)}" title="${esc(t('clickCopyTitle'))}">${esc(n.path)}</div>
    <div class="btnrow"><button class="btn" data-copy="${esc(n.path)}">${esc(t('copyPath'))}</button></div>
    <h3>${esc(t('whyReg'))}</h3>${reasons(n.sources)}`;
}

$('#details').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-back],[data-focus],[data-open],[data-copy],[data-size],[data-allsize],[data-node],[data-analyze],[data-elevate],[data-catrow]');
  if (!b) return;
  if (b.dataset.back) selectNode(null);
  else if (b.dataset.focus) focusOnGraph(b.dataset.focus);
  else if (b.dataset.open) openPath(b.dataset.open);
  else if (b.dataset.copy) copy(b.dataset.copy);
  else if (b.dataset.analyze) selectExe(b.dataset.analyze);
  else if (b.dataset.allsize) measureAllOwned();
  else if (b.dataset.catrow) toggleCategory(b.dataset.catrow);
  else if (b.dataset.elevate) {
    try { await api('elevate', {}, 'POST'); toast(t('toastElevate')); setTimeout(() => window.close(), 1200); }
    catch (err) { toast(err.message); }
  } else if (b.dataset.size) {
    const out = $('#sizeOut'); if (out) out.textContent = t('calcSize');
    const r = await measureFolder(b.dataset.size, true);
    renderDetails(); renderActiveDataView();
    if (!r && out) out.textContent = t('errGeneric', { msg: 'size' });
  } else if (b.dataset.node) {
    const id = b.dataset.node;
    if (G.allById.has(id)) {
      selectNode(id);
      if (state.view === 'graph') { const gn = G.store.get(id); if (gn && G.nodes.includes(gn)) centerOn(gn); }
    } else if (b.dataset.path) {
      openPath(b.dataset.path);
    }
  }
});

/* =====================================================================
   Экспорт и старт
   ===================================================================== */
async function download(name, blob) {
  if (state.status.native) {
    try {
      const r = await fetch(`/api/save?name=${encodeURIComponent(name)}`, {
        method: 'POST', headers: { 'X-Token': TOKEN }, body: blob,
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      if (j.path) toast(t('exportSaved', { path: j.path }));
    } catch (e) { toast(t('errGeneric', { msg: e.message })); }
    return;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const baseName = () => (state.exe || 'graph').split(/[\\/]/).pop().replace(/\.exe$/i, '');
$('#exportPng').onclick = () => {
  if (!G.nodes.length) return toast(t('toastPickFirst'));
  const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height;
  const x = c.getContext('2d'); x.fillStyle = PAPER; x.fillRect(0, 0, c.width, c.height); x.drawImage(canvas, 0, 0);
  c.toBlob((b) => download(`${t('exportPrefix')}-${baseName()}.png`, b));
};
$('#exportJson').onclick = () => {
  if (!state.data) return toast(t('toastPickFirst'));
  download(`${t('exportPrefix')}-${baseName()}.json`, new Blob([JSON.stringify(state.data, null, 2)], { type: 'application/json' }));
};

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    hideCtxMenu();
    if (!$('#modal').classList.contains('hidden')) closeModal();
    else selectNode(null);
  }
  if (e.key === 'f' && !['INPUT', 'SELECT'].includes(document.activeElement.tagName) && state.view === 'graph') fit(true);
});
setInterval(() => { if (!state.status.native) api('ping').catch(() => {}); }, 10000);
window.addEventListener('pagehide', () => {
  if (!state.status.native) navigator.sendBeacon(`/api/bye?t=${encodeURIComponent(TOKEN)}`);
});
api('status').then((s) => {
  state.status = s;
  $('#ver').textContent = t('version', { v: s.version });
  $('#adminTag').classList.toggle('hidden', !s.admin);
  if (!s.self) $('#btnDemo').classList.add('hidden');
  const p = s.prefs || {};
  if (Array.isArray(p.recent)) { state.recent = p.recent; renderAppList(); }
  if (p.layout === 'radial' || p.layout === 'force') {
    state.layout = p.layout;
    $$('.gmode[data-layout]').forEach((b) => b.classList.toggle('on', b.dataset.layout === p.layout));
  }
  if ((p.theme === 'dark' || p.theme === 'light') && (p.theme === 'dark') !== isDark()) {
    setTheme(p.theme === 'dark', false);
  }
  if (p.lang && I18N[p.lang] && p.lang !== state.lang) {
    state.lang = p.lang;
    langSelect.value = state.lang;
    applyI18n();
  }
  syncPrefs();
}).catch(() => {});

applyI18n();
syncGraphChrome();
resize();
requestAnimationFrame(loop);
loadApps();
