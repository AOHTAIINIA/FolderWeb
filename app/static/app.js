'use strict';
/* =====================================================================
   FolderWeb: интерфейс, темы, языки и реальные иконки exe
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
let INK = '#1f1d1a', INK2 = '#3d3a34', PAPER = '#ebe6da', FIELD = '#f3efe6', ACCENT = '#9a3b1e';

function readThemeColors() {
  const s = getComputedStyle(document.documentElement);
  const v = (n) => s.getPropertyValue(n).trim();
  for (const k of ['app', 'proc', 'owned', 'shared', 'temp', 'system', 'registry', 'path']) COLORS[k] = v('--' + k);
  INK = v('--ink'); INK2 = v('--ink-2'); PAPER = v('--paper'); FIELD = v('--field'); ACCENT = v('--accent');
}
function isDark() { return document.documentElement.dataset.theme === 'dark'; }
function syncThemeBtn() { $('#btnTheme').textContent = isDark() ? t('themeLight') : t('themeDark'); }
function syncPrefs() {
  if (!TOKEN) return;
  api('prefs', { theme: isDark() ? 'dark' : 'light', lang: state.lang, title: t('brand') }, 'POST').catch(() => {});
}
function setTheme(dark) {
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('fw_theme', dark ? 'dark' : 'light'); } catch {}
  readThemeColors();
  syncThemeBtn();
  syncPrefs();
  G.dirty = true;
  if (state.data) { renderDetails(); if (state.view === 'list') renderList(); }
}
$('#btnTheme').addEventListener('click', () => setTheme(!isDark()));
readThemeColors();

/* =====================================================================
   Язык (i18n)
   ===================================================================== */
function detectLang() {
  try {
    const saved = localStorage.getItem('fw_lang');
    if (saved && I18N[saved]) return saved;
  } catch {}
  const nav = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return I18N[nav] ? nav : 'en';
}

const state = {
  lang: detectLang(),
  exe: null, data: null, hide: new Set(['system']),
  layers: { proc: true, registry: true, access: true, labels: false },
  live: false, liveTimer: null, inFlight: false, view: 'graph',
  selected: null, hover: null, apps: null, sort: { col: 'cat', dir: 1 }, search: '',
  status: { admin: false, self: '', version: '' },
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

function applyI18n() {
  document.documentElement.lang = state.lang;
  document.title = t('brand');
  for (const el of $$('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of $$('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
  for (const el of $$('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  syncThemeBtn();
  if (state.live) $('#btnLive').innerHTML = `<span class="ind"></span>${esc(t('watching'))}`;
  if (state.status.version) $('#ver').textContent = t('version', { v: state.status.version });
  if (state.exe) updateTargetHeader();
  if (state.apps) renderApps();
  renderDetails();
  if (state.view === 'list') renderList();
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
   Утилиты и иконки приложений (.exe -> /api/icon)
   ===================================================================== */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pathId = (p) => { let k = p.replace(/\//g, '\\').toLowerCase(); if (k.length > 3) k = k.replace(/\\+$/, ''); return k; };
const sw = (c, shape = 'sq') => `<i class="sw ${shape}" style="--c:${c}"></i>`;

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

const iconCache = new Map(); // lower path -> Image | false | null (loading)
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
  const has = cached instanceof Image ? ' has-ico' : '';
  return `<div class="${cls}${has}"><span>${esc(letter)}</span>${img}</div>`;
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
  img.onload = () => {
    iconCacheSet(k, img.naturalWidth > 0 ? img : false);
    G.dirty = true;
  };
  img.onerror = () => { iconCacheSet(k, false); };
  img.src = iconUrl(p);
  return null;
}

/* =====================================================================
   Документы: политика и условия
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

/* =====================================================================
   Список запущенных программ
   ===================================================================== */
function appSkeleton(n = 9) {
  return Array.from({ length: n }, (_, i) => `
    <div class="skrow"><div class="sk ico"></div>
      <div class="lines"><div class="sk l" style="width:${55 + ((i * 37) % 35)}%"></div>
      <div class="sk l" style="width:${35 + ((i * 23) % 30)}%"></div></div></div>`).join('');
}
async function loadApps() {
  $('#appList').innerHTML = appSkeleton();
  try {
    state.apps = await api('apps');
    renderApps();
  } catch (e) {
    $('#appList').innerHTML = `<div class="muted" style="padding:14px 16px">${esc(t('errList', { msg: e.message }))}</div>`;
  }
}
function renderApps() {
  if (!state.apps) return;
  const q = $('#appSearch').value.trim().toLowerCase();
  const showBg = $('#showBg').checked;
  const anyWindowed = state.apps.some((a) => a.windowed);
  const list = state.apps.filter((a) => {
    if (q) return (a.name + ' ' + a.title + ' ' + a.exe).toLowerCase().includes(q);
    if (showBg) return true;
    return anyWindowed ? a.windowed : !a.system;
  });
  if (!list.length) { $('#appList').innerHTML = `<div class="muted" style="padding:14px 16px">${esc(t('emptyList'))}</div>`; return; }
  $('#appList').innerHTML = list.map((a) => `
    <div class="appitem ${state.exe && a.exe.toLowerCase() === state.exe.toLowerCase() ? 'sel' : ''}" data-exe="${esc(a.exe)}" title="${esc(a.exe)}">
      ${iconBoxHtml(a.exe, a.name[0]?.toUpperCase() || '?', 'appico')}
      <div class="appmeta">
        <div class="appname">${esc(a.title && a.title.length < 40 ? a.title : a.name)}</div>
        <div class="appdesc">${esc(a.name)}${a.company ? ', ' + esc(a.company) : ''}</div>
      </div>
      ${a.count > 1 ? `<span class="count">${a.count}</span>` : ''}
    </div>`).join('');
}
$('#appList').addEventListener('click', (e) => { const it = e.target.closest('.appitem'); if (it) selectExe(it.dataset.exe); });
$('#appSearch').addEventListener('input', renderApps);
$('#showBg').addEventListener('change', renderApps);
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
   Выбор и анализ
   ===================================================================== */
function updateTargetHeader() {
  if (!state.exe) return;
  const file = state.exe.split(/[\\/]/).pop();
  const prod = state.data?.summary?.info?.ProductName;
  const wrap = $('#target');
  wrap.classList.remove('empty');
  wrap.innerHTML = `${iconBoxHtml(state.exe, file[0]?.toUpperCase() || '?', 'tico')}
    <div class="tmeta"><div class="tname">${esc(prod || file)}</div>
    <div class="tpath">${esc(state.exe)}</div></div>`;
}

function selectExe(exe) {
  stopLive();
  state.exe = exe; state.data = null; state.selected = null; state.hover = null;
  G.store.clear(); G.nodes = []; G.links = []; G.firstLoad = true; G.dirty = true;
  updateTargetHeader();
  $('#exeInput').value = exe;
  ['#btnScan', '#btnLive', '#btnLaunch', '#btnReset'].forEach((s) => ($(s).disabled = false));
  $('#empty').classList.add('hidden');
  renderApps();
  analyze(false);
}

function detailsSkeleton() {
  const l = (w, h = 10) => `<div class="sk l" style="width:${w}%;height:${h}px"></div>`;
  return `<div class="sk-block">${l(30, 9)}${l(70, 20)}${l(45)}<div style="height:8px"></div>${l(100, 46)}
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
    const data = await api('graph', { exe: state.exe, hide: [...state.hide].join(',') });
    applyData(data);
  } catch (e) { toast(t('errGeneric', { msg: e.message })); }
}
function applyData(data) {
  state.data = data;
  updateTargetHeader();
  for (const b of $$('[data-count]')) b.textContent = data.summary.allCounts[b.dataset.count] || 0;
  setGraph(data);
  if (state.selected && !G.store.has(state.selected)) state.selected = null;
  renderDetails();
  if (state.view === 'list') renderList();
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
  G.store.clear(); G.firstLoad = true; state.selected = null; state.data = null; analyze(true);
});
$('#btnLaunch').addEventListener('click', async () => {
  try {
    await api('launch', { exe: state.exe }, 'POST');
    toast(t('toastLaunch'));
    setTimeout(() => { if (!state.live) startLive(); }, 1200);
  } catch (e) { toast(t('errLaunch', { msg: e.message })); }
});

/* фильтры и вкладки */
$('#chips').addEventListener('click', (e) => {
  const c = e.target.closest('.chip'); if (!c) return;
  c.classList.toggle('on');
  if (c.dataset.cat) {
    if (c.classList.contains('on')) state.hide.delete(c.dataset.cat); else state.hide.add(c.dataset.cat);
    regraph();
  } else {
    state.layers[c.dataset.layer] = c.classList.contains('on');
    if (c.dataset.layer === 'labels') G.dirty = true; else if (state.data) setGraph(state.data);
  }
});
$$('.tab').forEach((tab) => tab.addEventListener('click', () => {
  $$('.tab').forEach((x) => x.classList.toggle('on', x === tab));
  state.view = tab.dataset.view;
  const g = state.view === 'graph';
  $('#listView').classList.toggle('hidden', g);
  $('#canvas').classList.toggle('hidden', !g);
  $('#legend').classList.toggle('hidden', !g);
  $('#zoomctl').classList.toggle('hidden', !g);
  if (!g) renderList(); else resize();
}));
$('#nodeSearch').addEventListener('input', (e) => { state.search = e.target.value.trim().toLowerCase(); G.searchIdx = -1; G.dirty = true; if (state.view === 'list') renderList(); });
$('#nodeSearch').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !state.search) return;
  const hits = G.nodes.filter((n) => (n.path || '').toLowerCase().includes(state.search));
  if (!hits.length) return toast(t('toastNotFound'));
  G.searchIdx = ((G.searchIdx ?? -1) + 1) % hits.length;
  const n = hits[G.searchIdx]; selectNode(n.id); centerOn(n);
});

/* =====================================================================
   Граф: силовая раскладка (Barnes-Hut) и отрисовка на canvas
   ===================================================================== */
const canvas = $('#canvas');
const ctx = canvas.getContext('2d');
const G = {
  store: new Map(), nodes: [], links: [], adj: new Map(),
  alpha: 0, alphaTarget: 0, view: { x: 0, y: 0, k: 1 }, w: 0, h: 0, dpr: 1,
  dirty: true, firstLoad: true, drag: null, pan: null, anim: null, fading: false,
};
const ALPHA_MIN = 0.002, ALPHA_DECAY = 1 - Math.pow(0.001, 1 / 300), VEL_DECAY = 0.42, THETA2 = 0.81;
const NEW_FADE_MS = 8000;

function radius(n) {
  if (n.type === 'app') return 19;
  if (n.type === 'proc') return 11;
  if (n.type === 'reg') return 7;
  if (!n.touched) return n.ownedRoot ? 6 : 3.5;
  let r = 4.5 + Math.min(7, Math.log2(1 + (n.fileCount || 0)) * 1.1);
  if (n.ownedRoot) r += 2.5;
  return r;
}
function charge(n) { return { app: -760, proc: -380, reg: -140 }[n.type] ?? (n.touched ? -150 : -75); }
function colorOf(n) { return COLORS[n.cat] || COLORS.path; }

function setGraph(data) {
  const now = performance.now();
  const L = state.layers;
  const raw = data.nodes.filter((n) => (n.type !== 'proc' || L.proc) && (n.type !== 'reg' || L.registry));
  const ids = new Set(raw.map((n) => n.id));
  const rawEdges = data.edges.filter((e) => ids.has(e.s) && ids.has(e.t) && (e.kind !== 'access' || L.access));

  const parentOf = new Map();
  for (const kind of ['tree', 'spawn', 'static', 'access'])
    for (const e of data.edges) if (e.kind === kind && !parentOf.has(e.t)) parentOf.set(e.t, e.s);

  const fresh = [];
  const nodes = raw.map((d) => {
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
  for (let pass = 0; pass < 8 && fresh.some((n) => n.x === undefined); pass++) {
    for (const n of fresh) {
      if (n.x !== undefined) continue;
      if (n.type === 'app') { n.x = 0; n.y = 0; continue; }
      const p = G.store.get(parentOf.get(n.id));
      if (p && p.x !== undefined) {
        const a = Math.random() * Math.PI * 2, d = 25 + Math.random() * 30;
        n.x = p.x + Math.cos(a) * d; n.y = p.y + Math.sin(a) * d;
      } else if (pass === 7 || !p) {
        const a = Math.random() * Math.PI * 2, d = 150 + Math.random() * 250;
        n.x = Math.cos(a) * d; n.y = Math.sin(a) * d;
      }
    }
  }
  for (const n of fresh) if (n.x === undefined) { n.x = (Math.random() - 0.5) * 400; n.y = (Math.random() - 0.5) * 400; }

  const deg = new Map();
  for (const e of rawEdges) { deg.set(e.s, (deg.get(e.s) || 0) + 1); deg.set(e.t, (deg.get(e.t) || 0) + 1); }
  const KIND = { tree: { len: 46, str: 1 }, spawn: { len: 130, str: 0.7 }, static: { len: 140, str: 0.12 }, access: { len: 160, str: 0.035 } };
  G.links = rawEdges.map((e) => {
    const s = G.store.get(e.s), t = G.store.get(e.t), k = KIND[e.kind] || KIND.tree;
    const ds = deg.get(e.s), dt = deg.get(e.t);
    return {
      source: s, target: t, kind: e.kind,
      len: k.len + (e.kind === 'tree' ? (t.ownedRoot ? 25 : 0) + t.r + s.r : 0),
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

  if (G.firstLoad) {
    G.alpha = 1;
    for (let i = 0; i < 260; i++) tick();
    G.firstLoad = false;
    fit(false);
  } else if (fresh.length) {
    G.alpha = Math.max(G.alpha, fresh.length > 20 ? 0.5 : 0.25);
  } else {
    G.alpha = Math.max(G.alpha, 0.05);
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
    if (dx === 0 && dy === 0) { dx = (Math.random() - 0.5) * 1e-2; dy = (Math.random() - 0.5) * 1e-2; }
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
    n.vx -= n.x * 0.012 * a; n.vy -= n.y * 0.012 * a;
    if (n.fx != null) { n.x = n.fx; n.y = n.fy; n.vx = 0; n.vy = 0; continue; }
    n.vx *= 1 - VEL_DECAY; n.vy *= 1 - VEL_DECAY;
    n.x += n.vx; n.y += n.vy;
  }
  G.alpha += (G.alphaTarget - G.alpha) * ALPHA_DECAY;
}

/* ---- отрисовка ---- */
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

  for (const l of G.links) {
    const s = l.source, t = l.target;
    const inF = !focus || s.id === fid || t.id === fid;
    let col, alpha, width = lw, dash = null;
    if (l.kind === 'tree') { col = colorOf(t.touched ? t : s); alpha = 0.55; width = 1.2 * lw; }
    else if (l.kind === 'spawn') { col = INK; alpha = 0.72; width = 1.8 * lw; }
    else if (l.kind === 'static') { col = ACCENT; alpha = 0.48; dash = [1.5, 4]; }
    else { col = INK; alpha = isDark() ? 0.2 : 0.16; dash = [4, 4]; }
    if (focus) alpha = inF ? Math.min(1, alpha * 1.8 + 0.15) : alpha * 0.2;
    ctx.globalAlpha = alpha; ctx.strokeStyle = col; ctx.lineWidth = width;
    ctx.setLineDash(dash ? dash.map((x) => x * lw) : []);
    ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(t.x, t.y); ctx.stroke();
  }
  ctx.setLineDash([]);

  const q = state.search;
  let fading = false;
  for (const n of G.nodes) {
    const dim = focus && !focus.has(n.id);
    const col = colorOf(n);
    const hit = q && (n.path || '').toLowerCase().includes(q);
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

  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const fs = 11.5 / k;
  for (const n of G.nodes) {
    const important = n.type === 'app' || n.type === 'proc' || n.ownedRoot;
    const show = state.layers.labels || important || (focus && focus.has(n.id)) ||
      (k > 1.25 && n.touched) || (k > 2 && !n.touched) || (q && (n.path || '').toLowerCase().includes(q));
    if (!show) continue;
    if (focus && !focus.has(n.id) && !important) continue;
    let text = n.label || '';
    if (text.length > 42) text = '...' + text.slice(-40);
    if (n.type === 'proc' && (n.pidsAlive || []).length > 1) text += `  x${n.pidsAlive.length}`;
    ctx.globalAlpha = focus && !focus.has(n.id) ? 0.3 : 1;
    const serif = n.type === 'app' || n.ownedRoot;
    ctx.font = serif ? `${n.type === 'app' ? 700 : 600} ${fs * (n.type === 'app' ? 1.3 : 1.08)}px Georgia`
      : `${important ? 600 : 400} ${fs}px "Segoe UI"`;
    ctx.lineWidth = 4 / k; ctx.strokeStyle = PAPER; ctx.lineJoin = 'miter';
    const y = n.y + n.r * (n.type === 'reg' ? 1.2 : 1) + (n.ownedRoot ? 6 : 3) / k;
    ctx.strokeText(text, n.x, y);
    ctx.fillStyle = important ? INK : INK2;
    ctx.fillText(text, n.x, y);
  }
  ctx.globalAlpha = 1;
  return fading;
}

function loop(now) {
  let active = false;
  if (G.alpha > ALPHA_MIN || G.drag) { tick(); active = true; }
  if (G.anim) {
    const p = Math.min(1, (now - G.anim.t0) / 420), e = 1 - Math.pow(1 - p, 3);
    G.view.x = G.anim.from.x + (G.anim.to.x - G.anim.from.x) * e;
    G.view.y = G.anim.from.y + (G.anim.to.y - G.anim.from.y) * e;
    G.view.k = G.anim.from.k + (G.anim.to.k - G.anim.from.k) * e;
    if (p >= 1) G.anim = null;
    active = true;
  }
  if (active || G.dirty || G.fading) { G.fading = draw(now); G.dirty = false; }
  requestAnimationFrame(loop);
}

/* ---- камера ---- */
function toWorld(sx, sy) { return { x: (sx - G.w / 2 - G.view.x) / G.view.k, y: (sy - G.h / 2 - G.view.y) / G.view.k }; }
function fit(animate = true) {
  if (!G.nodes.length) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of G.nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
  const k = Math.max(0.08, Math.min(2.2, Math.min(G.w / (x1 - x0 + 140), G.h / (y1 - y0 + 140))));
  const to = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k };
  if (animate) G.anim = { t0: performance.now(), from: { ...G.view }, to }; else Object.assign(G.view, to);
  G.dirty = true;
}
function centerOn(n) {
  const k = Math.max(G.view.k, 1.3);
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

/* ---- мышь ---- */
function nodeAt(sx, sy) {
  const p = toWorld(sx, sy);
  let best = null, bd = Infinity;
  for (const n of G.nodes) {
    const d = Math.max(Math.abs(n.x - p.x), Math.abs(n.y - p.y)), lim = n.r * 1.15 + 4 / G.view.k;
    if (d < lim && d < bd) { bd = d; best = n; }
  }
  return best;
}
canvas.addEventListener('mousedown', (e) => {
  const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  const n = nodeAt(sx, sy);
  G.downAt = { sx, sy, moved: false, node: n };
  if (n) { G.drag = n; n.fx = n.x; n.fy = n.y; G.alphaTarget = 0.25; G.alpha = Math.max(G.alpha, 0.25); }
  else G.pan = { sx, sy, vx: G.view.x, vy: G.view.y };
  canvas.classList.add('dragging');
});
window.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  if (G.downAt && Math.hypot(sx - G.downAt.sx, sy - G.downAt.sy) > 3) G.downAt.moved = true;
  if (G.drag) { const p = toWorld(sx, sy); G.drag.fx = p.x; G.drag.fy = p.y; hideTip(); return; }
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
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
}, { passive: false });

function showTip(n, sx, sy) {
  const el = $('#tooltip');
  const srcs = (n.sources || []).map((s) => srcInfo(s)[0]).join(', ');
  el.innerHTML = `<b>${esc(n.label)}</b> <span class="muted">${esc(catName(n.cat))}</span>
    <div class="tp">${esc(n.path)}</div>
    ${srcs ? `<div style="margin-top:3px">${esc(srcs)}</div>` : ''}
    ${n.fileCount ? `<div class="muted">${esc(t('filesSeen', { n: n.fileCount }))}</div>` : ''}`;
  el.classList.remove('hidden');
  const tw = el.offsetWidth, th = el.offsetHeight;
  el.style.left = Math.min(sx + 16, G.w - tw - 8) + 'px';
  el.style.top = Math.min(sy + 16, G.h - th - 8) + 'px';
}
function hideTip() { $('#tooltip').classList.add('hidden'); }

/* =====================================================================
   Панель подробностей
   ===================================================================== */
function selectNode(id) {
  state.selected = id; G.dirty = true; renderDetails();
  if (state.view === 'list') $$('#listView tr[data-id]').forEach((tr) => tr.classList.toggle('sel', tr.dataset.id === id));
}
async function openPath(p) { try { await api('open', { path: p }, 'POST'); } catch (e) { toast(e.message); } }

function renderDetails() {
  const el = $('#details');
  if (!state.data) { el.innerHTML = idleHint(); return; }
  const n = state.selected && G.store.get(state.selected);
  if (!n) return renderSummary(el);
  if (n.type === 'app' || n.type === 'proc') return renderProc(el, n);
  if (n.type === 'reg') return renderReg(el, n);
  return renderFolder(el, n);
}
function idleHint() {
  return `<div class="kicker2">${esc(t('idleKicker'))}</div>
    <div class="dtitle">${esc(t('idleTitle'))}</div>
    <div class="hint" style="margin-top:10px">
      <p>${esc(t('idleP1'))}</p><p>${esc(t('idleP2'))}</p>
    </div>`;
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
  const rows = [
    [COLORS.owned, 'sq', t('rowOwned'), c.owned || 0], [COLORS.shared, 'sq', t('rowShared'), c.shared || 0],
    [COLORS.temp, 'sq', t('rowTemp'), c.temp || 0], [COLORS.system, 'sq', t('rowSystem'), c.system || 0],
    [COLORS.proc, 'hex', t('rowAlive'), s.alive], [COLORS.registry, 'dia', t('rowReg'), s.registry],
  ];
  el.innerHTML = `
    <div class="dhead">${iconBoxHtml(s.exe, name[0]?.toUpperCase() || '?', 'dico')}
      <div><div class="kicker2">${esc(t('summaryKicker'))}</div>
      <div class="dtitle">${esc(name)}</div>
      <div class="dsub">${esc([info.CompanyName, info.ProductVersion && t('version', { v: info.ProductVersion })].filter(Boolean).join(', '))}</div></div></div>
    <div class="dpath">${esc(s.exe)}</div>
    <div class="btnrow">
      ${s.installRoot ? `<button class="btn" data-open="${esc(s.installRoot)}">${esc(t('installFolder'))}</button>` : ''}
      <button class="btn" data-copy="${esc(s.exe)}">${esc(t('copyPath'))}</button>
    </div>
    ${s.alive === 0 ? `<div class="notice">${esc(t('notRunningNote'))}</div>` : ''}
    ${adminNotice(s)}
    <h3>${esc(t('scanSummary'))}</h3>
    <table class="ledger">${rows.map(([col, shape, l, n]) => `<tr><td>${sw(col, shape)}${esc(l)}</td><td class="n">${n}</td></tr>`).join('')}</table>
    <h3>${esc(t('ownedFoldersTitle'))}</h3>
    ${(s.ownedRoots || []).map((p) => `<div class="rowlink" data-node="${esc(pathId(p))}" data-path="${esc(p)}">${sw(COLORS.owned)}<span>${esc(p)}</span></div>`).join('') || `<div class="muted">${esc(t('noneFound'))}</div>`}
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

function renderFolder(el, n) {
  const col = colorOf(n);
  el.innerHTML = `
    <div class="kicker2">${esc(t('folderKicker'))}</div>
    <div class="dtitle">${esc(n.path.split('\\').filter(Boolean).pop() || n.path)}</div>
    <div class="catline" style="--c:${col}">${esc(catName(n.cat))}${n.ownedRoot ? esc(t('ownedRootTag')) : ''}</div>
    <div class="dpath">${esc(n.path)}</div>
    <div class="btnrow">
      <button class="btn" data-open="${esc(n.path)}">${esc(t('open'))}</button>
      <button class="btn" data-copy="${esc(n.path)}">${esc(t('copyPath'))}</button>
      <button class="btn" data-size="${esc(n.path)}">${esc(t('size'))}</button>
    </div>
    <div id="sizeOut" class="muted small"></div>
    ${n.touched ? `<h3>${esc(t('whyLinked'))}</h3>${reasons(n.sources)}` : `<div class="notice">${esc(t('interNote'))}</div>`}
    ${n.procs && n.procs.length ? `<h3>${esc(t('processesTitle'))}</h3><div>${n.procs.map((p) => `<span class="src">${esc(p)}</span>`).join('')}</div>` : ''}
    ${n.files && n.files.length ? `<h3>${esc(t('filesTitle', { n: n.fileCount }))}</h3>
      <div class="filelist">${n.files.map((f) => `<div title="${esc(f)}">${esc(f)}</div>`).join('')}</div>` : ''}
    ${childList(n)}`;
}
function childList(n) {
  const kids = G.links.filter((l) => l.kind === 'tree' && l.source.id === n.id).map((l) => l.target);
  if (!kids.length) return '';
  return `<h3>${esc(t('childrenTitle', { n: kids.length }))}</h3>` + kids.map((k) =>
    `<div class="rowlink" data-node="${esc(k.id)}">${k.touched ? sw(colorOf(k)) : sw('', 'hollow')}<span>${esc(k.label)}</span></div>`).join('');
}

function renderProc(el, n) {
  const info = n.info || {};
  const alive = n.pidsAlive || [];
  const isApp = n.type === 'app';
  const folders = G.links.filter((l) => l.kind === 'access' && l.source.id === n.id).map((l) => l.target);
  const kids = G.links.filter((l) => l.kind === 'spawn' && l.source.id === n.id).map((l) => l.target);
  el.innerHTML = `
    <div class="dhead">${iconBoxHtml(n.path, (n.label || '?')[0].toUpperCase(), 'dico')}
      <div><div class="kicker2">${esc(t(isApp ? 'appKicker' : 'procKicker'))}</div>
      <div class="dtitle">${esc(n.label)}</div>
      <div class="dsub">${esc([info.FileDescription, info.CompanyName].filter(Boolean).join(', '))}</div></div></div>
    <div class="dpath">${esc(n.path)}</div>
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
  el.innerHTML = `
    <div class="kicker2">${esc(t('regKicker'))}</div>
    <div class="dtitle">${esc(n.label)}</div>
    <div class="catline" style="--c:${COLORS.registry}">${esc(t('regSub'))}</div>
    <div class="dpath">${esc(n.path)}</div>
    <div class="btnrow"><button class="btn" data-copy="${esc(n.path)}">${esc(t('copyPath'))}</button></div>
    <h3>${esc(t('whyReg'))}</h3>${reasons(n.sources)}`;
}

$('#details').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-open],[data-copy],[data-size],[data-node],[data-analyze],[data-elevate]');
  if (!b) return;
  if (b.dataset.open) openPath(b.dataset.open);
  else if (b.dataset.copy) copy(b.dataset.copy);
  else if (b.dataset.analyze) selectExe(b.dataset.analyze);
  else if (b.dataset.elevate) {
    try { await api('elevate', {}, 'POST'); toast(t('toastElevate')); setTimeout(() => window.close(), 1200); }
    catch (err) { toast(err.message); }
  } else if (b.dataset.size) {
    const out = $('#sizeOut'); out.textContent = t('calcSize');
    try {
      const r = await api('size', { path: b.dataset.size });
      const loc = locale();
      out.textContent = t('sizeResult', {
        size: fmtBytes(r.bytes), files: r.files.toLocaleString(loc), dirs: r.dirs.toLocaleString(loc),
      }) + (r.partial ? t('sizePartial') : '');
    } catch (err) { out.textContent = err.message; }
  } else if (b.dataset.node) {
    const n = G.store.get(b.dataset.node);
    if (n && G.nodes.includes(n)) { selectNode(n.id); if (state.view === 'graph') centerOn(n); }
    else if (b.dataset.path) openPath(b.dataset.path);
  }
});

/* =====================================================================
   Список
   ===================================================================== */
const CAT_ORDER = { owned: 0, shared: 1, temp: 2, system: 3, path: 4 };
function renderList() {
  const el = $('#listView');
  if (!state.data) { el.innerHTML = ''; return; }
  const q = state.search;
  const rows = state.data.nodes.filter((n) => n.type === 'folder' && n.touched && (!q || n.path.toLowerCase().includes(q)));
  const { col, dir } = state.sort;
  rows.sort((a, b) => {
    let r;
    if (col === 'cat') r = CAT_ORDER[a.cat] - CAT_ORDER[b.cat] || a.path.localeCompare(b.path);
    else if (col === 'files') r = (a.fileCount || 0) - (b.fileCount || 0);
    else if (col === 'src') r = a.sources.length - b.sources.length;
    else r = a.path.localeCompare(b.path);
    return r * dir;
  });
  const th = (key, label) => `<th data-sort="${key}">${esc(label)}${col === key ? ` <span class="dir">${dir > 0 ? '↑' : '↓'}</span>` : ''}</th>`;
  el.innerHTML = `<table class="flist"><thead><tr>
      ${th('cat', t('colType'))}${th('path', t('colFolder'))}${th('src', t('colWhy'))}<th>${esc(t('colProcs'))}</th>${th('files', t('colFiles'))}
    </tr></thead><tbody>${rows.map((n) => `
      <tr data-id="${esc(n.id)}" class="${n.id === state.selected ? 'sel' : ''}">
        <td><span class="cat" style="--c:${colorOf(n)}">${esc(catShort(n.cat))}</span></td>
        <td class="p mono">${esc(n.path)}</td>
        <td>${n.sources.map((s) => `<span class="src">${esc(srcInfo(s)[0])}</span>`).join('')}</td>
        <td>${(n.procs || []).map((p) => `<span class="src">${esc(p)}</span>`).join('')}</td>
        <td class="mono">${n.fileCount || ''}</td>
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
  const tr = e.target.closest('tr[data-id]'); if (tr) { const n = G.store.get(tr.dataset.id); if (n) openPath(n.path); }
});

/* =====================================================================
   Экспорт
   ===================================================================== */
async function download(name, blob) {
  if (state.status.native) {
    try {
      const r = await fetch(`/api/save?name=${encodeURIComponent(name)}`, {
        method: 'POST', headers: { 'X-Token': TOKEN }, body: blob,
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      if (j.path) toast(j.path);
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

/* =====================================================================
   Старт
   ===================================================================== */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (!$('#modal').classList.contains('hidden')) closeModal(); else selectNode(null); }
  if (e.key === 'f' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') fit(true);
});
setInterval(() => { if (!state.status.native) api('ping').catch(() => {}); }, 10000);
window.addEventListener('pagehide', () => {
  if (!state.status.native) navigator.sendBeacon(`/api/bye?t=${encodeURIComponent(TOKEN)}`);
});
api('status').then((s) => {
  state.status = s;
  $('#ver').textContent = t('version', { v: s.version });
  if (!s.self) $('#btnDemo').classList.add('hidden');
  const p = s.prefs || {};
  if (p.theme === 'dark' || p.theme === 'light') {
    const wantDark = p.theme === 'dark';
    if (wantDark !== isDark()) {
      if (wantDark) document.documentElement.dataset.theme = 'dark';
      else delete document.documentElement.dataset.theme;
      readThemeColors();
      syncThemeBtn();
      G.dirty = true;
    }
  }
  if (p.lang && I18N[p.lang] && p.lang !== state.lang) {
    state.lang = p.lang;
    langSelect.value = state.lang;
    applyI18n();
  }
  syncPrefs();
}).catch(() => {});
applyI18n();
resize();
requestAnimationFrame(loop);
loadApps();
