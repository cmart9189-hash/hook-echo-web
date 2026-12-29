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
// Canada and Mexico along the border, to within a mile or two, and with the bases in Korea and Japan all that American radars see of other countries. The Weather Service gives no warnings there.
const ABROAD = { type: 'MultiPolygon', coordinates: [[[[-141,69.65],[-141,60.3],[-139.1,60.3],[-137.5,58.9],[-136.5,59.4],[-135.1,59.6],[-133.4,58.4],[-131.85,56.7],[-130,55.9],[-130.3,54.9],[-130.62,54.71],[-133.5,54.4],[-130,50],[-126,48.5],[-124.76,48.49],[-124.01,48.28],[-123.59,48.21],[-123.27,48.27],[-123.12,48.42],[-123.18,48.47],[-123.26,48.68],[-123.01,48.76],[-123,48.79],[-123.01,48.82],[-123.31,48.99],[-95.18,48.99],[-95.16,49.37],[-94.84,49.31],[-94.71,48.81],[-94.59,48.73],[-94.48,48.7],[-94.29,48.71],[-94.23,48.65],[-93.87,48.64],[-93.76,48.52],[-93.49,48.54],[-93.39,48.61],[-92.98,48.62],[-92.65,48.54],[-92.63,48.5],[-92.72,48.46],[-92.49,48.43],[-92.37,48.22],[-92.29,48.25],[-92.28,48.33],[-92.07,48.35],[-91.98,48.24],[-91.74,48.18],[-91.7,48.14],[-91.72,48.11],[-91.59,48.09],[-91.57,48.05],[-91.28,48.06],[-90.87,48.23],[-90.75,48.08],[-90.12,48.12],[-89.92,47.99],[-89.76,48.02],[-89.36,47.98],[-88.64,48.26],[-88.38,48.31],[-84.88,46.9],[-84.77,46.63],[-84.57,46.46],[-84.49,46.46],[-84.39,46.52],[-84.31,46.5],[-84.2,46.55],[-84.11,46.53],[-84.16,46.43],[-84.1,46.22],[-83.96,46.06],[-83.84,46.12],[-83.61,46.12],[-83.46,46.01],[-83.64,45.77],[-83.48,45.77],[-82.55,45.33],[-82.15,43.58],[-82.41,43.05],[-82.53,42.62],[-82.83,42.4],[-83.08,42.31],[-83.16,42.05],[-83.07,41.85],[-82.67,41.67],[-82.42,41.68],[-81.28,42.21],[-80.25,42.37],[-79.02,42.8],[-78.91,42.93],[-79.03,43.01],[-79.06,43.28],[-79.17,43.46],[-78.75,43.62],[-76.84,43.63],[-76.45,44.08],[-76.33,44.18],[-76.19,44.23],[-76.18,44.28],[-76.07,44.35],[-75.87,44.41],[-75.7,44.58],[-75.27,44.86],[-74.9,45.01],[-71.5,45.01],[-71.41,45.2],[-71.45,45.23],[-71.33,45.29],[-71.16,45.25],[-70.99,45.35],[-70.89,45.23],[-70.81,45.42],[-70.7,45.39],[-70.64,45.41],[-70.73,45.49],[-70.69,45.57],[-70.57,45.66],[-70.42,45.72],[-70.42,45.8],[-70.26,45.92],[-70.32,45.98],[-70.31,46.08],[-70.24,46.14],[-70.28,46.21],[-70.19,46.36],[-70.07,46.42],[-70.01,46.7],[-69.24,47.46],[-69.07,47.43],[-69.06,47.27],[-68.91,47.19],[-68.64,47.25],[-68.52,47.3],[-68.39,47.3],[-68.3,47.37],[-67.99,47.22],[-67.81,47.08],[-67.76,45.92],[-67.8,45.88],[-67.81,45.71],[-67.61,45.62],[-67.43,45.6],[-67.43,45.53],[-67.49,45.49],[-67.43,45.39],[-67.47,45.27],[-67.32,45.15],[-67.25,45.21],[-67.18,45.18],[-66.9,44.7],[-66,43.5],[-60,42],[-50,42],[-50,80],[-141,80]]], [[[-117.13,32.53],[-114.72,32.71],[-114.82,32.5],[-111.01,31.33],[-108.21,31.33],[-108.22,31.78],[-106.43,31.76],[-106.36,31.72],[-106.21,31.48],[-105.96,31.37],[-105.36,30.85],[-105.2,30.8],[-104.93,30.61],[-104.86,30.5],[-104.85,30.41],[-104.68,30.19],[-104.68,29.94],[-104.52,29.65],[-104.34,29.52],[-104.27,29.53],[-104.06,29.34],[-103.78,29.27],[-103.77,29.23],[-103.67,29.17],[-103.55,29.15],[-103.39,29.03],[-103.12,29],[-103.1,29.06],[-102.99,29.18],[-102.86,29.23],[-102.9,29.26],[-102.88,29.34],[-102.84,29.37],[-102.84,29.45],[-102.69,29.74],[-102.52,29.78],[-102.41,29.78],[-102.32,29.89],[-102.11,29.8],[-101.81,29.81],[-101.63,29.78],[-101.56,29.79],[-101.55,29.82],[-101.54,29.77],[-101.41,29.78],[-101.36,29.67],[-101.3,29.65],[-101.31,29.6],[-101.23,29.62],[-101.21,29.53],[-101.04,29.46],[-101.01,29.38],[-100.8,29.26],[-100.76,29.17],[-100.67,29.12],[-100.62,28.92],[-100.53,28.83],[-100.38,28.54],[-100.32,28.51],[-100.36,28.48],[-100.28,28.28],[-100.06,28.14],[-99.99,28.01],[-99.88,27.91],[-99.83,27.78],[-99.7,27.66],[-99.6,27.65],[-99.52,27.59],[-99.47,27.43],[-99.52,27.31],[-99.43,27.21],[-99.46,27.06],[-99.25,26.83],[-99.16,26.54],[-99.09,26.48],[-99.11,26.42],[-98.8,26.37],[-98.65,26.24],[-98.58,26.26],[-98.47,26.21],[-98.43,26.22],[-98.22,26.08],[-98.08,26.07],[-98.07,26.04],[-97.8,26.06],[-97.66,26.03],[-97.43,25.85],[-97.35,25.85],[-97.35,25.92],[-97.27,25.96],[-97.14,25.97],[-96,25.96],[-96,14],[-118.5,14],[-118.5,32.4]]]] };
export const abroad = (lat, lon) => lon > 100 && lon < 140 || inPoly(lon, lat, ABROAD);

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
