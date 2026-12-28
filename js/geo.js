// Distances, bearings and radar beam geometry.
export const RE = 6371008.8, KA = RE * 4 / 3, RAD = Math.PI / 180;
export const MI = 1609.344, KT = 0.514444, FT = 0.3048;

export function inverse(la1, lo1, la2, lo2) {                    // metres and degrees from point 1 to point 2
  const p1 = la1 * RAD, p2 = la2 * RAD, dl = (lo2 - lo1) * RAD;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const az = Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
  return { d: 2 * RE * Math.asin(Math.min(1, Math.sqrt(a))), az: (az / RAD + 360) % 360 };
}
export function dest(la, lo, az, d) {                             // [lon, lat]
  const p = la * RAD, t = az * RAD, s = d / RE;
  const q = Math.asin(Math.sin(p) * Math.cos(s) + Math.cos(p) * Math.sin(s) * Math.cos(t));
  return [lo + Math.atan2(Math.sin(t) * Math.sin(s) * Math.cos(p), Math.cos(s) - Math.sin(p) * Math.sin(q)) / RAD, q / RAD];
}
export function circle(la, lo, d, n = 96) { const c = []; for (let i = 0; i <= n; i++) c.push(dest(la, lo, i * 360 / n, d)); return c; }

// 4/3-earth beam: ground distance -> slant range, and height of the beam above the radar.
export const slant = (s, el) => KA * Math.sin(s / KA) / Math.cos(el * RAD + s / KA);
export const ground = (r, el) => KA * Math.asin(r * Math.cos(el * RAD) / Math.sqrt(r * r + KA * KA + 2 * r * KA * Math.sin(el * RAD)));      // and back
export const height = (r, el) => Math.sqrt(r * r + KA * KA + 2 * r * KA * Math.sin(el * RAD)) - KA;

const NAMES = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = d => NAMES[Math.round(((d % 360) + 360) % 360 / 22.5) % 16];

export function inPoly(x, y, g) {                                  // GeoJSON polygon or multipolygon
  if (!g) return false;
  if (g.type === 'GeometryCollection') return g.geometries.some(q => inPoly(x, y, q));
  const ps = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  for (const p of ps) {
    let c = false;
    for (const r of p) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    if (c) return true;
  }
  return false;
}
// What can be measured of an outline: rings with points in them, each of two numbers. null: nothing. Everything that works with outlines would stop at one without points.
const ring = r => Array.isArray(r) && r.length > 2 && r.every(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])), rings = c => Array.isArray(c) && ring(c[0]) ? c.filter(ring) : null, sound = (L, f) => (Array.isArray(L) ? L : []).map(f).filter(Boolean);
export function outline(g) {
  const t = g && g.type, c = t === 'Polygon' ? rings(g.coordinates) : t === 'MultiPolygon' ? sound(g.coordinates, rings) : t === 'GeometryCollection' ? sound(g.geometries, outline) : null;
  return c && c.length ? { type: t, [t === 'GeometryCollection' ? 'geometries' : 'coordinates']: c } : null;
}
export function bounds(g) {
  let a = 180, b = 90, c = -180, d = -90;
  const w = q => typeof q[0] === 'number' ? (a = Math.min(a, q[0]), c = Math.max(c, q[0]), b = Math.min(b, q[1]), d = Math.max(d, q[1])) : q.forEach(w);
  if (g.type === 'GeometryCollection') g.geometries.forEach(q => w(q.coordinates)); else w(g.coordinates);
  return [[a, b], [c, d]];
}
export function distToPoly(lat, lon, g) {                          // metres, 0 when inside
  if (inPoly(lon, lat, g)) return 0;
  let best = 1e12; const k = Math.cos(lat * RAD) * 111195, m = 111195;
  const w = q => {
    if (typeof q[0][0] !== 'number') return q.forEach(w);
    for (let i = 1; i < q.length; i++) {
      const x1 = (q[i - 1][0] - lon) * k, y1 = (q[i - 1][1] - lat) * m, x2 = (q[i][0] - lon) * k, y2 = (q[i][1] - lat) * m;
      const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / L));
      best = Math.min(best, Math.hypot(x1 + t * dx, y1 + t * dy));
    }
  };
  (g.type === 'GeometryCollection' ? g.geometries : [g]).forEach(q => w(q.coordinates));
  return best;
}
