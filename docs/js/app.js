// Main application: file ingestion, storage, map rendering, filters, stats,
// detail panel with elevation profile, heatmap toggle, export, URL sharing.

const MS_PER_DAY = 86400000;

const map = L.map('map', { preferCanvas: true });
L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
  attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
  maxZoom: 19,
}).addTo(map);
map.setView([56, 10], 7);

// ---------------------------------------------------------------- state --

let allTracks = [];           // every track we know about
let entries = [];             // { track, layer } currently on the map (routes mode)
let heatLayer = null;
let selectedId = null;
let viewMode = 'routes';      // 'routes' | 'heatmap'
let colorMode = 'type';       // 'type' | 'year'
let defaults = {};

// -------------------------------------------------------------- DOM refs --

const els = {
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('file-input'),
  progress: document.getElementById('upload-progress'),
  count: document.getElementById('count'),
  stats: document.getElementById('stats'),
  dateFrom: document.getElementById('date-from'),
  dateTo: document.getElementById('date-to'),
  dateFromLabel: document.getElementById('date-from-label'),
  dateToLabel: document.getElementById('date-to-label'),
  dateTrackFill: document.getElementById('date-track-fill'),
  typeList: document.getElementById('type-list'),
  typeDropdownBtn: document.getElementById('type-dropdown-btn'),
  typeDropdownPanel: document.getElementById('type-dropdown-panel'),
  typeSelectAll: document.getElementById('type-select-all'),
  typeSelectNone: document.getElementById('type-select-none'),
  resetBtn: document.getElementById('reset-btn'),
  clearBtn: document.getElementById('clear-btn'),
  viewRoutes: document.getElementById('view-routes'),
  viewHeatmap: document.getElementById('view-heatmap'),
  colorType: document.getElementById('color-type'),
  colorYear: document.getElementById('color-year'),
  colorCustom: document.getElementById('color-custom'),
  routeColorRow: document.getElementById('route-color-row'),
  routeColor: document.getElementById('route-color'),
  exportGeojson: document.getElementById('export-geojson'),
  exportGpx: document.getElementById('export-gpx'),
  detailPanel: document.getElementById('detail-panel'),
  detailClose: document.getElementById('detail-close'),
  detailTitle: document.getElementById('detail-title'),
  detailMeta: document.getElementById('detail-meta'),
  elevationCanvas: document.getElementById('elevation-canvas'),
  emptyState: document.getElementById('empty-state'),
};

// -------------------------------------------------------------- colors ----

function hashColor(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  return `hsl(${hue}, 70%, 45%)`;
}

function yearColor(year, minYear, maxYear) {
  if (maxYear === minYear) return 'hsl(20, 90%, 50%)';
  const t = (year - minYear) / (maxYear - minYear);
  const hue = 220 - t * 220; // blue (old) -> red (recent)
  return `hsl(${hue}, 80%, 45%)`;
}

function colorFor(track, minYear, maxYear) {
  if (colorMode === 'custom') return els.routeColor.value;
  if (colorMode === 'year') return yearColor(new Date(track.date).getFullYear(), minYear, maxYear);
  return hashColor(track.type || 'Andet');
}

// ---------------------------------------------------------- date slider ---

function dayIndex(iso) { return Math.floor(new Date(iso.slice(0, 10)).getTime() / MS_PER_DAY); }
function dayIndexToDate(day) { return new Date(day * MS_PER_DAY); }
function fmtDayIndex(day) { return dayIndexToDate(day).toISOString().slice(0, 10); }

function updateDateSliderUI() {
  let from = parseInt(els.dateFrom.value, 10);
  let to = parseInt(els.dateTo.value, 10);
  if (from > to) {
    if (this === els.dateFrom) { to = from; els.dateTo.value = to; }
    else { from = to; els.dateFrom.value = from; }
  }
  els.dateFromLabel.textContent = fmtDayIndex(from);
  els.dateToLabel.textContent = fmtDayIndex(to);
  const min = parseInt(els.dateFrom.min, 10);
  const max = parseInt(els.dateFrom.max, 10);
  const pctFrom = ((from - min) / (max - min)) * 100;
  const pctTo = ((to - min) / (max - min)) * 100;
  els.dateTrackFill.style.left = pctFrom + '%';
  els.dateTrackFill.style.width = (pctTo - pctFrom) + '%';
}

// -------------------------------------------------------------- filters ---

function getCheckedTypes() {
  return Array.from(els.typeList.querySelectorAll('input[type="checkbox"]:checked')).map(el => el.value);
}

function filteredTracks() {
  const from = dayIndexToDate(parseInt(els.dateFrom.value, 10));
  const to = new Date(dayIndexToDate(parseInt(els.dateTo.value, 10)).getTime() + MS_PER_DAY - 1);
  const checkedTypes = new Set(getCheckedTypes());
  return allTracks.filter(t => {
    const d = new Date(t.date);
    if (d < from || d > to) return false;
    if (!checkedTypes.has(t.type)) return false;
    return true;
  });
}

function formatDuration(s) {
  if (!s) return '–';
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h > 0 ? `${h}t ${m}m` : `${m}m`;
}

function updateStats(visibleTracks) {
  const totalKm = visibleTracks.reduce((sum, t) => sum + (t.distance_km || 0), 0);
  const longest = visibleTracks.reduce((max, t) => (t.distance_km || 0) > (max.distance_km || 0) ? t : max, { distance_km: 0 });
  els.stats.innerHTML = `
    <div><strong>${visibleTracks.length}</strong> ture</div>
    <div><strong>${totalKm.toFixed(0)}</strong> km i alt</div>
    <div>Længste: <strong>${longest.distance_km ? longest.distance_km.toFixed(1) + ' km' : '–'}</strong></div>
  `;
}

function applyFilters(pushUrl = true) {
  const visible = filteredTracks();
  const years = visible.map(t => new Date(t.date).getFullYear());
  const minYear = Math.min(...years, new Date().getFullYear());
  const maxYear = Math.max(...years, new Date().getFullYear());
  const visibleIds = new Set(visible.map(t => t.id));

  if (viewMode === 'routes') {
    if (heatLayer) { map.removeLayer(heatLayer); heatLayer = null; }
    entries.forEach(({ track, layer }) => {
      const show = visibleIds.has(track.id);
      if (show) {
        layer.setStyle({ color: colorFor(track, minYear, maxYear) });
        if (!map.hasLayer(layer)) layer.addTo(map);
      } else if (map.hasLayer(layer)) {
        map.removeLayer(layer);
      }
    });
  } else {
    entries.forEach(({ layer }) => { if (map.hasLayer(layer)) map.removeLayer(layer); });
    if (heatLayer) map.removeLayer(heatLayer);
    const heatPoints = [];
    visible.forEach(t => t.points.forEach(p => heatPoints.push([p[0], p[1], 0.4])));
    heatLayer = L.heatLayer(heatPoints, {
      radius: 6, blur: 4, maxZoom: 17, max: 1.0,
      gradient: { 0.2: 'blue', 0.4: 'lime', 0.6: 'yellow', 0.8: 'orange', 1.0: 'red' },
    }).addTo(map);
  }

  els.count.textContent = `${visible.length} af ${allTracks.length} ruter vist`;
  updateStats(visible);
  els.emptyState.style.display = allTracks.length === 0 ? 'block' : 'none';
  if (pushUrl) syncUrl();
}

// ------------------------------------------------------------- rendering --

function buildTypeCheckboxes(types) {
  els.typeList.innerHTML = '';
  types.forEach(t => {
    const id = 'type-' + t.replace(/\s+/g, '_');
    const label = document.createElement('label');
    label.innerHTML = `<input type="checkbox" id="${id}" value="${t}" checked> ${t}`;
    els.typeList.appendChild(label);
  });
  updateTypeDropdownLabel();
}

function updateTypeDropdownLabel() {
  const total = els.typeList.querySelectorAll('input[type="checkbox"]').length;
  const checked = getCheckedTypes().length;
  els.typeDropdownBtn.firstChild.textContent =
    checked === total ? 'Alle typer ' : checked === 0 ? 'Ingen typer ' : `${checked} af ${total} typer `;
}

function selectTrack(track) {
  selectedId = track.id;
  entries.forEach(({ track: t, layer }) => {
    if (!map.hasLayer(layer)) return;
    if (t.id === track.id) { layer.setStyle({ weight: 5, opacity: 1 }); layer.bringToFront(); }
    else { layer.setStyle({ weight: 2, opacity: 0.6 }); }
  });
  showDetail(track);
}

function showDetail(track) {
  els.detailPanel.style.display = 'block';
  els.detailTitle.textContent = track.name || track.id;
  const date = new Date(track.date).toLocaleDateString('da-DK', { year: 'numeric', month: 'long', day: 'numeric' });
  els.detailMeta.innerHTML = `
    <div>${date} · ${track.type}</div>
    <div>${track.distance_km ? track.distance_km.toFixed(2) + ' km' : ''} ${track.duration_s ? '· ' + formatDuration(track.duration_s) : ''}</div>
  `;
  drawElevationProfile(track);
}

function drawElevationProfile(track) {
  const canvas = els.elevationCanvas;
  const ctx = canvas.getContext('2d');
  const w = canvas.width = canvas.clientWidth;
  const h = canvas.height = 120;
  ctx.clearRect(0, 0, w, h);

  const ele = track.elevations;
  if (!ele || !ele.some(e => e != null)) {
    ctx.fillStyle = '#999';
    ctx.font = '12px sans-serif';
    ctx.fillText('Ingen højdedata', 8, h / 2);
    return;
  }

  // cumulative distance per point for the x axis
  const dist = [0];
  for (let i = 1; i < track.points.length; i++) {
    dist.push(dist[i - 1] + haversineKm(track.points[i - 1], track.points[i]));
  }
  const filled = ele.map(e => (e == null ? 0 : e));
  const minE = Math.min(...filled.filter((_, i) => ele[i] != null));
  const maxE = Math.max(...filled.filter((_, i) => ele[i] != null));
  const totalDist = dist[dist.length - 1] || 1;

  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let i = 0; i < filled.length; i++) {
    const x = (dist[i] / totalDist) * w;
    const y = maxE === minE ? h / 2 : h - ((filled[i] - minE) / (maxE - minE)) * (h - 10) - 5;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = 'rgba(252, 76, 2, 0.25)';
  ctx.fill();
  ctx.strokeStyle = '#fc4c02';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#666';
  ctx.font = '11px sans-serif';
  ctx.fillText(`${Math.round(minE)}–${Math.round(maxE)} m`, 4, 12);
}

function renderAllTracks() {
  entries.forEach(({ layer }) => map.removeLayer(layer));
  entries = [];
  const bounds = [];
  allTracks.forEach(t => {
    if (!t.points || t.points.length < 2) return;
    const layer = L.polyline(t.points, { color: hashColor(t.type || 'Andet'), weight: 2, opacity: 0.6 });
    layer.on('click', () => selectTrack(t));
    entries.push({ track: t, layer });
    t.points.forEach(p => bounds.push(p));
  });

  const types = Array.from(new Set(allTracks.map(t => t.type))).sort();
  buildTypeCheckboxes(types);

  const dates = allTracks.map(t => t.date).sort();
  if (dates.length) {
    const minDay = dayIndex(dates[0]);
    const maxDay = dayIndex(dates[dates.length - 1]);
    defaults.dateFromDay = minDay;
    defaults.dateToDay = maxDay;
    [els.dateFrom, els.dateTo].forEach(el => { el.min = minDay; el.max = maxDay; });
    els.dateFrom.value = minDay;
    els.dateTo.value = maxDay;
    updateDateSliderUI();
  }

  applyFromUrl();
  applyFilters(false);
  if (bounds.length) map.fitBounds(bounds);
}

// ------------------------------------------------------------- ingestion --

const EXT_HANDLERS = ['.gpx', '.tcx', '.fit'];

function extKind(name) {
  const lower = name.toLowerCase();
  const gz = lower.endsWith('.gz');
  const base = gz ? lower.slice(0, -3) : lower;
  const kind = EXT_HANDLERS.find(e => base.endsWith(e));
  return kind ? { kind: kind.slice(1), gz } : null;
}

async function parseOneFile(name, arrayBuffer) {
  const info = extKind(name);
  if (!info) return null;
  let bytes = new Uint8Array(arrayBuffer);
  if (info.gz) bytes = pako.ungzip(bytes);

  if (info.kind === 'fit') {
    return buildTrackRecord(name, parseFitArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  if (info.kind === 'gpx') return buildTrackRecord(name, parseGpxText(text));
  if (info.kind === 'tcx') return buildTrackRecord(name, parseTcxText(text));
  return null;
}

async function ingestFiles(fileList) {
  const files = Array.from(fileList);
  els.progress.style.display = 'block';
  const newTracks = [];
  const existingIds = new Set(allTracks.map(t => t.id));
  let processed = 0;

  for (const file of files) {
    processed++;
    els.progress.textContent = `Behandler ${processed}/${files.length}: ${file.name}`;
    try {
      if (file.name.toLowerCase().endsWith('.zip')) {
        const zip = await JSZip.loadAsync(file);
        const zipEntries = Object.values(zip.files).filter(f => !f.dir && extKind(f.name));
        for (const zf of zipEntries) {
          const buf = await zf.async('arraybuffer');
          const base = zf.name.split('/').pop();
          if (existingIds.has(base)) continue;
          const track = await parseOneFile(base, buf);
          if (track) { newTracks.push(track); existingIds.add(base); }
        }
      } else if (extKind(file.name)) {
        if (existingIds.has(file.name)) continue;
        const buf = await file.arrayBuffer();
        const track = await parseOneFile(file.name, buf);
        if (track) { newTracks.push(track); existingIds.add(file.name); }
      }
    } catch (e) {
      console.error('Kunne ikke parse', file.name, e);
    }
    // yield to the UI thread periodically
    if (processed % 5 === 0) await new Promise(r => setTimeout(r, 0));
  }

  els.progress.style.display = 'none';
  if (newTracks.length) {
    allTracks = allTracks.concat(newTracks);
    await dbPutAll(newTracks);
    renderAllTracks();
  }
}

// ------------------------------------------------------------------- URL --

function syncUrl() {
  const params = new URLSearchParams();
  params.set('from', els.dateFrom.value);
  params.set('to', els.dateTo.value);
  params.set('types', getCheckedTypes().join(','));
  params.set('view', viewMode);
  params.set('color', colorMode);
  if (colorMode === 'custom') params.set('routeColor', els.routeColor.value);
  history.replaceState(null, '', '?' + params.toString());
}

function applyFromUrl() {
  const params = new URLSearchParams(location.search);
  if (params.has('from')) els.dateFrom.value = params.get('from');
  if (params.has('to')) els.dateTo.value = params.get('to');
  updateDateSliderUI();
  if (params.has('types')) {
    const wanted = new Set(params.get('types').split(',').filter(Boolean));
    els.typeList.querySelectorAll('input[type="checkbox"]').forEach(el => { el.checked = wanted.has(el.value); });
  }
  if (params.has('routeColor')) els.routeColor.value = params.get('routeColor');
  if (params.has('view')) setViewMode(params.get('view'), false);
  if (params.has('color')) setColorMode(params.get('color'), false);
}

// ---------------------------------------------------------------- export --

function downloadBlob(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function exportGeojson() {
  const tracks = filteredTracks();
  const geojson = {
    type: 'FeatureCollection',
    features: tracks.map(t => ({
      type: 'Feature',
      properties: { name: t.name, type: t.type, date: t.date, distance_km: t.distance_km, duration_s: t.duration_s },
      geometry: { type: 'LineString', coordinates: t.points.map(p => [p[1], p[0]]) },
    })),
  };
  downloadBlob('ruter.geojson', JSON.stringify(geojson), 'application/geo+json');
}

function exportGpx() {
  const tracks = filteredTracks();
  const trks = tracks.map(t => `
  <trk>
    <name>${escapeXml(t.name || t.id)}</name>
    <trkseg>
${t.points.map(p => `      <trkpt lat="${p[0]}" lon="${p[1]}"></trkpt>`).join('\n')}
    </trkseg>
  </trk>`).join('\n');
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="strava-map">${trks}
</gpx>`;
  downloadBlob('ruter.gpx', gpx, 'application/gpx+xml');
}

function escapeXml(s) {
  return String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}

// ---------------------------------------------------------------- modes ---

function setViewMode(mode, push = true) {
  viewMode = mode;
  els.viewRoutes.classList.toggle('active', mode === 'routes');
  els.viewHeatmap.classList.toggle('active', mode === 'heatmap');
  applyFilters(push);
}

function setColorMode(mode, push = true) {
  colorMode = mode;
  els.colorType.classList.toggle('active', mode === 'type');
  els.colorYear.classList.toggle('active', mode === 'year');
  els.colorCustom.classList.toggle('active', mode === 'custom');
  els.routeColorRow.style.display = mode === 'custom' ? 'block' : 'none';
  applyFilters(push);
}

// --------------------------------------------------------------- events --

els.dropzone.addEventListener('click', () => els.fileInput.click());
els.fileInput.addEventListener('change', e => ingestFiles(e.target.files));
['dragover', 'dragenter'].forEach(evt => els.dropzone.addEventListener(evt, e => {
  e.preventDefault(); els.dropzone.classList.add('dragover');
}));
['dragleave', 'drop'].forEach(evt => els.dropzone.addEventListener(evt, e => {
  e.preventDefault(); els.dropzone.classList.remove('dragover');
}));
els.dropzone.addEventListener('drop', e => { if (e.dataTransfer.files.length) ingestFiles(e.dataTransfer.files); });

[els.dateFrom, els.dateTo].forEach(el => el.addEventListener('input', function () {
  updateDateSliderUI.call(this); applyFilters();
}));
els.typeList.addEventListener('change', () => { updateTypeDropdownLabel(); applyFilters(); });

els.typeDropdownBtn.addEventListener('click', () => els.typeDropdownPanel.classList.toggle('open'));
document.addEventListener('click', e => {
  if (!els.typeDropdownPanel.contains(e.target) && e.target !== els.typeDropdownBtn && !els.typeDropdownBtn.contains(e.target)) {
    els.typeDropdownPanel.classList.remove('open');
  }
});
els.typeSelectAll.addEventListener('click', () => {
  els.typeList.querySelectorAll('input[type="checkbox"]').forEach(el => el.checked = true);
  updateTypeDropdownLabel(); applyFilters();
});
els.typeSelectNone.addEventListener('click', () => {
  els.typeList.querySelectorAll('input[type="checkbox"]').forEach(el => el.checked = false);
  updateTypeDropdownLabel(); applyFilters();
});

els.routeColor.addEventListener('input', () => applyFilters());
els.resetBtn.addEventListener('click', () => {
  els.dateFrom.value = defaults.dateFromDay;
  els.dateTo.value = defaults.dateToDay;
  updateDateSliderUI();
  els.typeList.querySelectorAll('input[type="checkbox"]').forEach(el => el.checked = true);
  applyFilters();
});
els.clearBtn.addEventListener('click', async () => {
  if (!confirm('Slet alle indlæste ruter fra denne browser?')) return;
  await dbClear();
  allTracks = [];
  entries.forEach(({ layer }) => map.removeLayer(layer));
  entries = [];
  if (heatLayer) { map.removeLayer(heatLayer); heatLayer = null; }
  renderAllTracks();
  els.detailPanel.style.display = 'none';
});
els.viewRoutes.addEventListener('click', () => setViewMode('routes'));
els.viewHeatmap.addEventListener('click', () => setViewMode('heatmap'));
els.colorType.addEventListener('click', () => setColorMode('type'));
els.colorYear.addEventListener('click', () => setColorMode('year'));
els.colorCustom.addEventListener('click', () => setColorMode('custom'));
els.exportGeojson.addEventListener('click', exportGeojson);
els.exportGpx.addEventListener('click', exportGpx);
els.detailClose.addEventListener('click', () => { els.detailPanel.style.display = 'none'; selectedId = null; });

// ---------------------------------------------------------------- init ----

(async function init() {
  allTracks = await dbGetAll();
  renderAllTracks();
})();
