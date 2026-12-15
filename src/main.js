import './style.css';
import {
  configureAmap,
  inputTips,
  geocode,
  regeocode,
  transitRoute,
  drivingRoute,
  walkingRoute,
  staticMapUrl,
} from './amap.js';
import { wgs84ToGcj02, formatDistance, formatDuration } from './geo.js';
import { createTrip, updateTrip, tickTrip, advanceManually, routePolyline } from './trip.js';
import {
  requestPermissions,
  getCurrentPosition,
  startTracking,
  stopTracking,
  notify,
  vibrate,
  speak,
} from './native.js';
import { loadAMap } from './map.js';

const $ = (id) => document.getElementById(id);

const SETTINGS_KEY = 'cleannav.settings.v1';
const DEFAULT_SETTINGS = {
  webKey: '',
  jsKey: '',
  jsSecret: '',
  city: '',
  remindDistance: 500,
  voice: true,
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch (e) {
    return { ...DEFAULT_SETTINGS };
  }
}

let settings = loadSettings();
configureAmap(settings);

const state = {
  view: 'home',
  loc: null, // { lng, lat, acc } GCJ-02
  locStatus: 'idle',
  locError: '',
  cityInfo: null,
  origin: null, // { name, address, loc }
  dest: null, // { name, address, loc, city }
  tips: [],
  tipLoading: false,
  mode: 'transit',
  results: [],
  selected: null,
  trip: null,
  tracking: false,
  trackingHandle: null,
  tickTimer: null,
  loading: false,
  error: '',
  sheetOpen: false,
};

// ---------- 通用 ----------
let toastTimer = null;
function setToast(msg, ms = 2200) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function cityForApi() {
  return settings.city || (state.cityInfo && state.cityInfo.city) || '';
}

function showView(v) {
  state.view = v;
  $('view-home').hidden = v !== 'home';
  $('view-trip').hidden = v !== 'trip';
}

// ---------- 定位 ----------
async function locateMe(silent = false) {
  state.locStatus = 'locating';
  state.locError = '';
  renderHomeStatus();
  try {
    const raw = await getCurrentPosition();
    const gcj = wgs84ToGcj02(raw.lng, raw.lat);
    state.loc = { lng: gcj[0], lat: gcj[1], acc: raw.acc };
    state.locStatus = 'ok';
    let name = '我的位置';
    let address = '';
    if (settings.webKey) {
      try {
        const r = await regeocode(state.loc.lng, state.loc.lat);
        state.cityInfo = r;
        name = r.poi || r.street || r.address || '我的位置';
        address = r.address || '';
      } catch (e) {
        console.warn('逆地理失败', e);
      }
    }
    state.origin = { name, address, loc: [state.loc.lng, state.loc.lat] };
    $('origin-input').value = name;
  } catch (e) {
    state.locStatus = 'error';
    state.locError = e.message || '定位失败';
    if (!silent) setToast('定位失败：' + state.locError);
  }
  renderHomeStatus();
  if (state.view === 'home') renderResults();
}

function renderHomeStatus() {
  const el = $('home-status');
  if (state.locStatus === 'locating') {
    el.textContent = '正在定位…';
  } else if (state.locStatus === 'error') {
    el.innerHTML = `<span class="err">定位失败：${esc(state.locError)}</span> <button class="text-btn" id="btn-relocate">重试</button>`;
  } else if (state.locStatus === 'ok' && state.origin) {
    el.textContent = '当前位置：' + (state.origin.address || state.origin.name);
  } else {
    el.textContent = '';
  }
  const btn = $('btn-relocate');
  if (btn) btn.onclick = () => locateMe();
}

// ---------- 目的地搜索 ----------
let tipTimer = null;
function onDestInput() {
  const q = $('dest-input').value.trim();
  $('btn-clear-dest').hidden = !q;
  if (state.dest) state.dest = null;
  clearTimeout(tipTimer);
  if (!q) {
    state.tips = [];
    renderTips();
    return;
  }
  if (!settings.webKey) {
    setToast('请先在设置中填写高德 Web 服务 key');
    return;
  }
  tipTimer = setTimeout(async () => {
    state.tipLoading = true;
    renderTips();
    try {
      const tips = await inputTips(q, cityForApi());
      state.tips = tips.slice(0, 12);
    } catch (e) {
      state.tips = [];
      setToast(e.message);
    }
    state.tipLoading = false;
    renderTips();
  }, 300);
}

function renderTips() {
  const el = $('tips');
  if (state.tipLoading) {
    el.hidden = false;
    el.innerHTML = '<div class="tip-empty">搜索中…</div>';
    return;
  }
  if (!state.tips.length) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  el.hidden = false;
  el.innerHTML = state.tips
    .map(
      (t, i) =>
        `<button class="tip-item" data-tip="${i}"><span class="tip-name">${esc(t.name)}</span><span class="tip-addr">${esc(t.address)}</span></button>`
    )
    .join('');
}

async function pickTip(i) {
  const t = state.tips[i];
  if (!t) return;
  state.tips = [];
  renderTips();
  $('dest-input').value = t.name;
  let loc = t.location;
  let city = '';
  if (!loc) {
    try {
      const g = await geocode(t.name + (t.district ? ' ' + t.district : ''), cityForApi());
      loc = g.location;
      city = g.city;
    } catch (e) {
      setToast('无法解析这个地点：' + e.message);
      return;
    }
  }
  if (!loc) {
    setToast('这个地点没有坐标，换个关键词试试');
    return;
  }
  state.dest = { name: t.name, address: t.address, loc, city };
  $('btn-clear-dest').hidden = false;
  setToast('目的地：' + t.name, 1500);
}

// ---------- 路线查询 ----------
async function searchRoutes() {
  if (!state.origin || !state.origin.loc) {
    setToast('还没有定位到当前位置，请先重试定位');
    return;
  }
  if (!state.dest || !state.dest.loc) {
    setToast('请先搜索并选择目的地');
    return;
  }
  state.loading = true;
  state.error = '';
  state.results = [];
  renderResults();
  try {
    if (state.mode === 'transit') {
      const city = cityForApi();
      if (!city) throw new Error('请先定位当前位置，或在设置里填写城市');
      const cityd = state.dest.city || city;
      const list = await transitRoute(state.origin.loc, state.dest.loc, city, cityd);
      state.results = list.map((p, i) => ({ key: 't' + i, mode: 'transit', plan: p }));
    } else if (state.mode === 'driving') {
      const list = await drivingRoute(state.origin.loc, state.dest.loc);
      state.results = list.map((p, i) => ({ key: 'd' + i, mode: 'driving', plan: p }));
    } else {
      const list = await walkingRoute(state.origin.loc, state.dest.loc);
      state.results = list.map((p, i) => ({ key: 'w' + i, mode: 'walking', plan: p }));
    }
    if (!state.results.length) state.error = '没有找到合适的路线';
  } catch (e) {
    state.error = e.message || '查询失败';
  }
  state.loading = false;
  renderResults();
}

function transitSummary(plan) {
  const items = [];
  for (const seg of plan.segments || []) {
    if (seg.walking && Number(seg.walking.distance) > 0) {
      items.push({ kind: 'walk', text: '步行 ' + formatDistance(Number(seg.walking.distance)) });
    }
    if (seg.bus && seg.bus.buslines && seg.bus.buslines.length) {
      const bl = seg.bus.buslines[0];
      const isSubway = /地铁|轨道|轻轨|磁浮/.test((bl.type || '') + (bl.name || ''));
      const n = (bl.via_stops ? bl.via_stops.length : 0) + 1;
      items.push({
        kind: isSubway ? 'subway' : 'bus',
        text: `${bl.name}（${bl.departure_stop.name} → ${bl.arrival_stop.name}，${n} 站）`,
      });
    }
  }
  return items;
}

function renderResults() {
  const el = $('results');
  if (state.loading) {
    el.innerHTML = '<div class="placeholder">正在查询路线…</div>';
    return;
  }
  if (state.error) {
    el.innerHTML = `<div class="placeholder err">${esc(state.error)}</div>`;
    return;
  }
  if (!state.results.length) {
    el.innerHTML =
      state.origin && state.dest
        ? ''
        : '<div class="placeholder">输入目的地，点击「查询路线」开始</div>';
    return;
  }
  el.innerHTML = state.results
    .map((r, i) => {
      const p = r.plan;
      if (r.mode === 'transit') {
        const items = transitSummary(p);
        const rideCount = items.filter((s) => s.kind === 'bus' || s.kind === 'subway').length;
        const transferCount = Math.max(0, rideCount - 1);
        const transferTag =
          transferCount > 0 ? `<span class="tag tag-transfer">换乘 ${transferCount} 次</span>` : '';
        const tags = items
          .map((s) => `<span class="tag tag-${s.kind}">${esc(s.text)}</span>`)
          .join('<span class="tag-arrow">›</span>');
        const fee = p.fee != null ? ` · ¥${p.fee}` : '';
        return `<button class="result-card" data-result="${i}">
          <div class="result-top"><span class="result-time">${formatDuration(p.cost)}</span><span class="result-meta">步行 ${formatDistance(p.walkingDistance)}${fee}</span></div>
          <div class="result-tags">${transferTag}${tags}</div>
        </button>`;
      }
      const toll = p.tolls ? ` · 过路费 ¥${p.tolls}` : '';
      return `<button class="result-card" data-result="${i}">
        <div class="result-top"><span class="result-time">${formatDuration(p.cost)}</span><span class="result-meta">${formatDistance(p.distance)}${toll}</span></div>
        <div class="result-tags"><span class="tag">${r.mode === 'driving' ? '驾车' : '步行'}</span></div>
      </button>`;
    })
    .join('');
}

// ---------- 选择方案 / 行程 ----------
function selectResult(r) {
  if (state.tracking) stopTrip();
  state.selected = r;
  state.trip = createTrip(r.plan, r.mode, state.dest ? state.dest.loc : null);
  state.tracking = false;
  showView('trip');
  renderTrip();
  setupMap();
}

function renderTrip() {
  const trip = state.trip;
  if (!trip) return;
  const modeLabel = { transit: '公交/地铁', driving: '驾车', walking: '步行' }[trip.mode] || '';
  $('trip-head').innerHTML = `
    <div class="trip-title">${esc(state.origin ? state.origin.name : '起点')} → ${esc(state.dest ? state.dest.name : '终点')}</div>
    <div class="trip-sub">${modeLabel} · ${trip.stages.length} 段</div>`;

  const p = trip.progress;
  const prog = $('trip-progress');
  if (!p) {
    prog.innerHTML = `<div class="progress-idle">${state.tracking ? '正在等待定位…' : '准备好后点击「开始行程」'}</div>`;
  } else if (p.kind === 'walk') {
    prog.innerHTML = `
      <div class="prog-main">${esc(p.title)}</div>
      <div class="prog-row"><span>剩余距离</span><b>${formatDistance(p.remainDist)}</b></div>`;
  } else if (p.kind === 'bus' || p.kind === 'subway') {
    const cur = trip.stages[trip.stageIndex];
    const isSubway = cur && cur.kind === 'subway';
    const eta = p.subwayEta && p.subwayEta.byTime ? ' · 按时间估算' : '';
    const nt = p.nextTransfer;
    prog.innerHTML = `
      <div class="prog-main">${esc(p.title)}</div>
      <div class="prog-big">还有 <b>${p.remainStops}</b> 站到 ${esc(p.targetStop || '')}${eta}</div>
      <div class="prog-row"><span>距下车站</span><b>${formatDistance(p.remainDist)}</b></div>
      ${nt ? `<div class="prog-note prog-transfer">到站后换乘 ${esc(nt.name)}${nt.from ? '（' + esc(nt.from) + ' 上车）' : ''}</div>` : ''}
      ${isSubway ? '<div class="prog-note">地铁段：地下无 GPS 时按运行时间估算，到站后可手动点「下一段」</div>' : ''}`;
  } else {
    prog.innerHTML = `
      <div class="prog-main">${esc(p.title)}</div>
      <div class="prog-row"><span>距目的地</span><b>${formatDistance(p.remainDist)}</b></div>`;
  }

  const stagesEl = $('trip-stages');
  if (trip.mode === 'transit') {
    stagesEl.innerHTML = trip.stages
      .map((s, i) => {
        const cls = i < trip.stageIndex ? 'stage done' : i === trip.stageIndex ? 'stage current' : 'stage';
        if (s.kind === 'walk') {
          return `<div class="${cls}"><span class="stage-idx">${i + 1}</span><div class="stage-body"><div class="stage-name">步行 ${formatDistance(s.distance)}</div><div class="stage-desc">${esc(s.instruction)}</div></div></div>`;
        }
        const n = Math.max(0, (s.stops ? s.stops.length : 1) - 1);
        const sub = s.kind === 'subway';
        const desc = `${s.departure ? s.departure.name : ''} → ${s.arrival ? s.arrival.name : ''} · ${n} 站${s.duration ? ' · 约 ' + formatDuration(s.duration) : ''}`;
        return `<div class="${cls}"><span class="stage-idx">${i + 1}</span><div class="stage-body"><div class="stage-name"><span class="tag tag-${s.kind}">${sub ? '地铁' : '公交'}</span> ${esc(s.name)}</div><div class="stage-desc">${esc(desc)}</div></div></div>`;
      })
      .join('');
  } else {
    const step = trip.stages[trip.stepIndex];
    stagesEl.innerHTML = step
      ? `<div class="stage current"><span class="stage-idx">›</span><div class="stage-body"><div class="stage-name">${esc(step.instruction)}</div><div class="stage-desc">${step.road ? esc(step.road) + ' · ' : ''}${formatDistance(step.distance)}</div></div></div>`
      : '';
  }

  $('btn-start').hidden = state.tracking;
  $('btn-advance').hidden = !(state.tracking && trip.mode === 'transit' && !trip.finished);
  $('btn-end').hidden = !state.tracking;
  $('btn-start').textContent = trip.finished ? '行程已结束' : '开始行程';
  $('btn-start').disabled = !!trip.finished;
}

// ---------- 行程执行 ----------
let wakeLock = null;

async function startTrip() {
  if (!state.trip || state.trip.finished) return;
  await requestPermissions();
  try {
    state.trackingHandle = await startTracking(onTrackingLocation, onTrackingError);
  } catch (e) {
    setToast('无法开启定位：' + (e.message || e));
    return;
  }
  state.tracking = true;
  const now = Date.now();
  state.trip.startedAt = now;
  state.trip.stageEnteredAt = now;
  if (state.loc) processLocation(state.loc.lng, state.loc.lat);
  startTick();
  try {
    if (navigator.wakeLock && navigator.wakeLock.request) {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch (e) {
    /* ignore */
  }
  renderTrip();
  setToast('行程已开始，后台定位已开启', 2200);
}

function onTrackingLocation(raw) {
  const gcj = wgs84ToGcj02(raw.lng, raw.lat);
  state.loc = { lng: gcj[0], lat: gcj[1], acc: raw.acc };
  processLocation(gcj[0], gcj[1]);
}

function onTrackingError(err) {
  console.warn('tracking error', err);
  setToast('定位异常：' + (err && err.message ? err.message : '请检查定位权限'), 3000);
}

function processLocation(lng, lat) {
  if (!state.trip || !state.tracking) return;
  const events = updateTrip(state.trip, [lng, lat], settings);
  applyEvents(events);
  updateMapMe([lng, lat]);
  renderTrip();
}

function applyEvents(events) {
  for (const ev of events) {
    if (ev.type === 'remind' || ev.type === 'arrive' || ev.type === 'done' || ev.type === 'step') {
      notify(ev.title, ev.body);
      vibrate();
      if (settings.voice && ev.speak) speak(ev.speak);
      setToast(ev.body, 3200);
    }
    if (ev.type === 'done') {
      stopTrip();
    }
  }
}

async function stopTrip() {
  state.tracking = false;
  stopTick();
  if (state.trackingHandle) {
    try {
      await stopTracking(state.trackingHandle);
    } catch (e) {
      /* ignore */
    }
    state.trackingHandle = null;
  }
  if (wakeLock) {
    try {
      await wakeLock.release();
    } catch (e) {
      /* ignore */
    }
    wakeLock = null;
  }
  if (state.trip) state.trip.finished = true;
  renderTrip();
}

function startTick() {
  stopTick();
  state.tickTimer = setInterval(() => {
    if (!state.trip || !state.tracking) return;
    const events = tickTrip(state.trip, settings);
    if (events.length) applyEvents(events);
    renderTrip();
  }, 1000);
}

function stopTick() {
  if (state.tickTimer) {
    clearInterval(state.tickTimer);
    state.tickTimer = null;
  }
}

function onAdvance() {
  if (!state.trip) return;
  const events = advanceManually(state.trip);
  applyEvents(events);
  renderTrip();
}

// ---------- 地图 ----------
let amap = null;
let mapKind = 'none';
let mapMe = null;

async function setupMap() {
  const el = $('map');
  if (!state.trip) return;
  if (settings.jsKey) {
    try {
      const AMap = await loadAMap(settings.jsKey, settings.jsSecret);
      if (!amap) {
        el.innerHTML = '';
        amap = new AMap.Map(el, { zoom: 15, viewMode: '2D' });
      }
      mapKind = 'js';
      mapMe = null;
      drawJsMap();
      return;
    } catch (e) {
      console.warn('JS 地图不可用，降级静态地图', e);
    }
  }
  mapKind = 'static';
  drawStaticMap();
}

function drawJsMap() {
  if (!amap || !state.trip || !window.AMap) return;
  const AMap = window.AMap;
  amap.clearMap();
  mapMe = null;
  const pts = routePolyline(state.trip.stages);
  if (pts.length > 1) {
    amap.add(
      new AMap.Polyline({
        path: pts,
        strokeColor: '#2563eb',
        strokeWeight: 6,
        strokeOpacity: 0.85,
        showDir: true,
      })
    );
  }
  const mk = (pos, color) =>
    new AMap.Marker({
      position: pos,
      content: `<div class="map-dot" style="background:${color}"></div>`,
      offset: new AMap.Pixel(-8, -8),
    });
  if (pts.length) amap.add(mk(pts[0], '#16a34a'));
  if (state.dest) amap.add(mk(state.dest.loc, '#dc2626'));
  if (state.loc) {
    mapMe = new AMap.Marker({
      position: [state.loc.lng, state.loc.lat],
      content: '<div class="map-me"></div>',
      offset: new AMap.Pixel(-10, -10),
      zIndex: 200,
    });
    amap.add(mapMe);
  }
  if (pts.length > 1) {
    amap.setFitView(null, false, [60, 60, 60, 60]);
  }
}

function updateMapMe(loc) {
  if (mapKind === 'js' && amap && window.AMap) {
    if (!mapMe) {
      const AMap = window.AMap;
      mapMe = new AMap.Marker({
        position: loc,
        content: '<div class="map-me"></div>',
        offset: new AMap.Pixel(-10, -10),
        zIndex: 200,
      });
      amap.add(mapMe);
    } else {
      mapMe.setPosition(loc);
    }
  }
}

function drawStaticMap() {
  const el = $('map');
  if (!state.trip) return;
  if (!settings.webKey) {
    el.innerHTML = '<div class="map-empty">填写高德 key 后显示地图</div>';
    return;
  }
  const pts = routePolyline(state.trip.stages);
  const center = state.loc
    ? [state.loc.lng, state.loc.lat]
    : pts[0] || (state.dest && state.dest.loc) || [116.397, 39.908];
  const markers = [];
  if (state.loc) markers.push([state.loc.lng, state.loc.lat]);
  if (state.dest) markers.push(state.dest.loc);
  const url = staticMapUrl(settings.webKey, center, 14, pts.length ? [pts] : [], markers);
  el.innerHTML = `<img class="static-map" src="${esc(url)}" alt="路线地图" />`;
}

// ---------- 设置 ----------
function openSheet() {
  $('set-webkey').value = settings.webKey || '';
  $('set-jskey').value = settings.jsKey || '';
  $('set-secret').value = settings.jsSecret || '';
  $('set-city').value = settings.city || '';
  $('set-dist').value = settings.remindDistance || 500;
  $('set-voice').checked = settings.voice !== false;
  $('sheet').hidden = false;
  $('sheet-mask').hidden = false;
  state.sheetOpen = true;
}

function closeSheet() {
  $('sheet').hidden = true;
  $('sheet-mask').hidden = true;
  state.sheetOpen = false;
}

function saveSheet() {
  const prevJsKey = settings.jsKey;
  const prevSecret = settings.jsSecret;
  settings = {
    webKey: $('set-webkey').value.trim(),
    jsKey: $('set-jskey').value.trim(),
    jsSecret: $('set-secret').value.trim(),
    city: $('set-city').value.trim(),
    remindDistance: Math.max(100, Number($('set-dist').value) || 500),
    voice: $('set-voice').checked,
  };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  configureAmap(settings);
  closeSheet();
  if (settings.jsKey !== prevJsKey || settings.jsSecret !== prevSecret) {
    if (amap) {
      try {
        amap.destroy();
      } catch (e) {
        /* ignore */
      }
      amap = null;
      mapMe = null;
    }
    if (state.view === 'trip' && state.trip) setupMap();
  }
  if (settings.webKey) locateMe(true);
  setToast('设置已保存');
}

// ---------- 事件 ----------
function bindEvents() {
  $('btn-settings').onclick = openSheet;
  $('sheet-mask').onclick = closeSheet;
  $('btn-sheet-cancel').onclick = closeSheet;
  $('btn-sheet-save').onclick = saveSheet;

  $('dest-input').addEventListener('input', onDestInput);
  $('dest-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('dest-input').blur();
      state.tips = [];
      renderTips();
      if (state.dest) searchRoutes();
    }
  });
  $('btn-clear-dest').onclick = () => {
    state.dest = null;
    state.results = [];
    state.error = '';
    $('dest-input').value = '';
    $('btn-clear-dest').hidden = true;
    renderResults();
  };
  $('tips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tip]');
    if (b) pickTip(Number(b.dataset.tip));
  });
  $('mode-row').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b) return;
    state.mode = b.dataset.mode;
    document.querySelectorAll('.mode-btn').forEach((x) => x.classList.toggle('active', x === b));
    state.results = [];
    state.error = '';
    renderResults();
  });
  $('btn-search').onclick = searchRoutes;
  $('results').addEventListener('click', (e) => {
    const b = e.target.closest('[data-result]');
    if (b) selectResult(state.results[Number(b.dataset.result)]);
  });
  $('btn-start').onclick = startTrip;
  $('btn-end').onclick = () => stopTrip();
  $('btn-advance').onclick = onAdvance;
  $('btn-back').onclick = () => {
    if (state.tracking) stopTrip();
    showView('home');
  };
}

async function init() {
  bindEvents();
  renderHomeStatus();
  renderResults();
  if (!settings.webKey) {
    openSheet();
    setToast('先填写高德 Web 服务 key', 2600);
  }
  await requestPermissions();
  locateMe(true);
}

init();
