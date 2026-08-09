// GPX / TCX parsing (DOMParser, always available in-browser) + shared helpers
// for turning a raw parsed activity into the track record the app stores.

const GPX_TYPE_TO_LABEL = {
  cycling: 'Cykeltur', running: 'Løb', walking: 'Gåtur', hiking: 'Vandring',
  kayaking: 'Kajakroning', rowing: 'Roning',
};

function haversineKm(a, b) {
  const R = 6371;
  const dLat = (b[0] - a[0]) * Math.PI / 180;
  const dLon = (b[1] - a[1]) * Math.PI / 180;
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(a[0] * Math.PI / 180) * Math.cos(b[0] * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function trackDistanceKm(points) {
  let d = 0;
  for (let i = 0; i < points.length - 1; i++) d += haversineKm(points[i], points[i + 1]);
  return d;
}

function parseGpxText(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const trk = doc.querySelector('trk');
  const points = [];
  const elevations = [];
  const times = [];
  let name = null;
  let gpxType = null;
  if (trk) {
    const nameEl = trk.querySelector('name');
    if (nameEl) name = nameEl.textContent;
    const typeEl = trk.querySelector('type');
    if (typeEl) gpxType = typeEl.textContent;
    trk.querySelectorAll('trkpt').forEach(pt => {
      const lat = parseFloat(pt.getAttribute('lat'));
      const lon = parseFloat(pt.getAttribute('lon'));
      if (Number.isNaN(lat) || Number.isNaN(lon)) return;
      points.push([lat, lon]);
      const ele = pt.querySelector('ele');
      elevations.push(ele ? parseFloat(ele.textContent) : null);
      const time = pt.querySelector('time');
      if (time) times.push(time.textContent);
    });
  }
  return {
    points, elevations,
    start_time: times[0] || null,
    end_time: times[times.length - 1] || null,
    name,
    type: GPX_TYPE_TO_LABEL[(gpxType || '').toLowerCase()] || gpxType,
  };
}

function parseTcxText(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const activity = doc.querySelector('Activity');
  const sport = activity ? activity.getAttribute('Sport') : null;
  const points = [];
  const elevations = [];
  const times = [];
  doc.querySelectorAll('Trackpoint').forEach(tp => {
    const timeEl = tp.querySelector('Time');
    if (timeEl) times.push(timeEl.textContent);
    const pos = tp.querySelector('Position');
    if (pos) {
      const lat = pos.querySelector('LatitudeDegrees');
      const lon = pos.querySelector('LongitudeDegrees');
      if (lat && lon) {
        points.push([parseFloat(lat.textContent), parseFloat(lon.textContent)]);
        const alt = tp.querySelector('AltitudeMeters');
        elevations.push(alt ? parseFloat(alt.textContent) : null);
      }
    }
  });
  return {
    points, elevations,
    start_time: times[0] || null,
    end_time: times[times.length - 1] || null,
    name: null,
    type: GPX_TYPE_TO_LABEL[(sport || '').toLowerCase()] || sport,
  };
}

// ---- turn a {points, elevations, start_time, end_time, name, type, ...}
// parse result into the final stored track record ------------------------

function buildTrackRecord(fname, parsed) {
  const points = parsed.points;
  if (!points || points.length < 2) return null;

  const startDt = parsed.start_time ? new Date(parsed.start_time) : null;
  const endDt = parsed.end_time ? new Date(parsed.end_time) : null;
  if (!startDt || Number.isNaN(startDt.getTime())) return null;

  let distanceKm = parsed.session_distance_m != null ? parsed.session_distance_m / 1000 : null;
  if (!distanceKm) distanceKm = trackDistanceKm(points);

  let durationS = parsed.session_duration_s || null;
  if (!durationS && startDt && endDt && !Number.isNaN(endDt.getTime())) {
    durationS = (endDt.getTime() - startDt.getTime()) / 1000;
  }

  // simplify to keep payload/render cost bounded for very long tracks
  const step = Math.max(1, Math.floor(points.length / 1500));
  const simplifiedPoints = points.filter((_, i) => i % step === 0);
  const simplifiedEle = (parsed.elevations || []).filter((_, i) => i % step === 0);

  return {
    id: fname,
    name: parsed.name || fname,
    type: parsed.type || 'Andet',
    date: startDt.toISOString(),
    distance_km: distanceKm ? Math.round(distanceKm * 100) / 100 : null,
    duration_s: durationS ? Math.round(durationS) : null,
    points: simplifiedPoints,
    elevations: simplifiedEle.some(e => e != null) ? simplifiedEle : null,
  };
}
