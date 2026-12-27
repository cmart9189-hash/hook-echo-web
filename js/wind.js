// The wind over a radar, which settles which way a folded velocity really points.
// Live radar takes it from the forecast model; a past storm uses the way its storm cells were moving.
const PRES = [975, 925, 850, 700, 600, 500, 400, 300], R = Math.PI / 180, KT = 0.514444;

export const url = (lat, lon) => `https://api.open-meteo.com/v1/gfs?latitude=${lat}&longitude=${lon}&wind_speed_unit=ms&timeformat=unixtime&past_hours=2&forecast_hours=3&hourly=` + PRES.flatMap(p => ['wind_speed', 'wind_direction', 'geopotential_height'].map(k => `${k}_${p}hPa`)).join(',');

export function fromModel(j, now = Date.now() / 1000) {
  const h = j.hourly, i = h.time.reduce((b, t, k) => Math.abs(t - now) < Math.abs(h.time[b] - now) ? k : b, 0), L = [];
  for (const p of PRES) { const [w, d, z] = ['wind_speed', 'wind_direction', 'geopotential_height'].map(k => (h[`${k}_${p}hPa`] || [])[i]); if ([w, d, z].every(Number.isFinite)) L.push([z, -w * Math.sin(d * R), -w * Math.cos(d * R)]); }
  return L.length > 2 ? { L: L.sort((a, b) => a[0] - b[0]), pull: .01, from: 'model' } : null;
}

// cells: [{ from (degrees), kt, vil }]. Average movement, big storms counting more: { from, kt } or null.
export function motion(cells) {
  let u = 0, v = 0, n = 0; for (const c of cells) if (c.kt > 3) { const w = 10 + c.vil; u += Math.sin(c.from * R) * c.kt * w; v += Math.cos(c.from * R) * c.kt * w; n += w; }
  return n ? { from: (Math.atan2(u, v) / R + 360) % 360, kt: Math.hypot(u, v) / n } : null;
}
export const fromStorms = m => m && { L: [[0, -Math.sin(m.from * R) * m.kt * KT, -Math.cos(m.from * R) * m.kt * KT]], pull: .004, from: 'storms' };
