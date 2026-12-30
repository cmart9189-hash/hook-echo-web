// The thinking behind the tornado paths that needs neither map nor network: from tornado warnings to the ways their storms took, how likely a tornado was on each of them and on which part, and the tornado reports and damage surveys that settle it.
// The numbers come from the 8,551 warned storms of 2021 to 2025, set against the official list of tornadoes, and were tested on days they had not been fitted on (tools/paths/README.md).
import { inverse, MI, KT, RAD } from './geo.js';

export const MIN = 6e4, HOUR = 36e5, DAY = 864e5, STAY = 48 * HOUR;       // STAY: so long a path stays on the map after its storm
export const HALF = 1.5 * MI, WIDE = 12, STEP = .5, NJ = 2 * WIDE / STEP + 1;      // HALF: so many metres to each side of the line go into the strip. Of the miles real tornadoes ran along such a path, 3 of 4 were as close to it as that, and 3 of 5 inside the strip, which is drawn only where one was most likely. WIDE: so many km to each side of a storm's way its rotation is looked at, every STEP km
const KM = 111.195, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), sig = z => 1 / (1 + Math.exp(-z));
// A flat map around a place, in km.
export const flat = (la0, lo0) => { const k = Math.cos(la0 * RAD) * KM; return { xy: (la, lo) => [(lo - lo0) * k, (la - la0) * KM], ll: (x, y) => [la0 + y / KM, lo0 + x / k] }; };

/* ---------- tornado warnings ---------- */
// A message of a warning: { k: its warning, act: NEW, CON, CAN or EXP …, at: when it was sent, from, end, lv: 0 radar indicated, 1 confirmed, 2 considerable, 3 catastrophic, by 10 more if it says so without a confirmed tornado, p: { t, lat, lon, half, to, ms }, the storm's place and movement, poly }
const VTEC = /\/O\.([A-Z]{3})\.([A-Z]{4})\.TO\.W\.(\d{4})\.(\d{6})T(\d{4})Z-(\d{6})T(\d{4})Z\//, utc = (d, h) => +d ? Date.UTC(2000 + +d.slice(0, 2), d.slice(2, 4) - 1, +d.slice(4, 6), +h.slice(0, 2), +h.slice(2)) : 0;
const level = (seen, threat, emergency) => { const sure = /OBSERVED/.test(seen), n = emergency || /CATASTROPHIC/.test(threat) ? 3 : /CONSIDERABLE/.test(threat) ? 2 : +sure; return n && !sure ? n + 10 : n; };
const message = (v, at, lv, p, poly, wfo) => { const end = utc(v[6], v[7]) || at; return { k: `${v[2].slice(1)}.${+v[3]}.${new Date(end).getUTCFullYear()}`, act: v[1], at, from: utc(v[4], v[5]), end, lv, p: p && Math.abs(p.t - at) < 30 * MIN && Math.abs(p.lat) > 1 ? p : null, poly, wfo }; };
// The middle of the places a warning gives: most often it is one, for a row of storms a line of them. half: so many km that line reaches to each side of its way
const middle = (P, to) => { const lat = P.reduce((s, q) => s + q[0], 0) / P.length, lon = P.reduce((s, q) => s + q[1], 0) / P.length, F = flat(lat, lon), a = to * RAD; return { lat, lon, half: +Math.max(...P.map(q => { const [x, y] = F.xy(q[0], q[1]); return Math.abs(x * Math.cos(a) - y * Math.sin(a)); })).toFixed(1) }; };
// From the Weather Service's interface, which keeps the last seven days.
export function fromApi(f) {
  const p = f.properties, q = p.parameters || {}, one = k => q[k] && q[k][0] || '', v = VTEC.exec(one('VTEC')); if (!v) return null;
  const m = /(\d{4}-\d\d-\d\dT[\d:+-]+)\.\.\.\w+\.\.\.(\d+)DEG\.\.\.(\d+)KT\.\.\.([\d.,\s-]+)/.exec(one('eventMotionDescription')), P = m && m[4].trim().split(/\s+/).map(s => s.split(',').map(Number)).filter(c => c.length === 2 && c.every(Number.isFinite)), g = f.geometry;
  return message(v, Date.parse(p.sent), level(one('tornadoDetection'), one('tornadoDamageThreat'), /TORNADO EMERGENCY/i.test(one('NWSheadline'))), P && P.length ? { t: Date.parse(m[1]), ...middle(P, (+m[2] + 180) % 360), to: (+m[2] + 180) % 360, ms: +m[3] * KT } : null, g && g.type === 'Polygon' ? g.coordinates[0] : null, p.senderName);
}
// Out of the text archive of the Iowa Environmental Mesonet, which has them all: several bulletins in one text, each of them in parts for several areas.
const pairs = (s, east) => { const n = s.trim().split(/\s+/).map(Number), out = []; for (let i = 0; i + 1 < n.length; i += 2) { const o = n[i + 1]; out.push([n[i] / 100, (east ? 1 : -1) * (o > 3000 ? o : o + 1e4) / 100]); } return out; };
export function fromText(text) {
  const out = []; for (const b of text.replace(/\r/g, '').split('\u0003')) {
    const h = /^[A-Z]{4}\d\d ([A-Z]{4}) (\d\d)(\d\d)(\d\d)/m.exec(b); if (!h) continue; for (const s of b.split('$$')) {
      const v = VTEC.exec(s); if (!v) continue; const end = utc(v[6], v[7]); if (!end) continue; const d = new Date(end), at = [-1, 0, 1].map(k => Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, +h[2], +h[3], +h[4])).reduce((a, x) => Math.abs(x - end) < Math.abs(a - end) ? x : a);
      const G = /LAT\.\.\.LON\s+((?:\d{4,5}\s+)+)/.exec(s + '\n'), m = /TIME\.\.\.MOT\.\.\.LOC\s+(\d\d)(\d\d)Z\s+(\d+)DEG\s+(\d+)KT\s+((?:\d{4,5}\s+)+)/.exec(s + '\n'), east = v[2] === 'PGUM', one = r => (r.exec(s) || [])[1] || ''; let p = null;
      if (m) { let t = at - at % DAY + m[1] * HOUR + m[2] * MIN; if (t < at - DAY / 2) t += DAY; if (t > at + DAY / 2) t -= DAY; p = { t, ...middle(pairs(m[5], east), (+m[3] + 180) % 360), to: (+m[3] + 180) % 360, ms: +m[4] * KT }; }
      out.push(message(v, at, level(one(/\nTORNADO\.\.\.([A-Z ]+)/), one(/TORNADO DAMAGE THREAT\.\.\.([A-Z ]+)/), /TORNADO EMERGENCY/.test(s)), p, G ? pairs(G[1], east).map(([a, o]) => [o, a]) : null, 'NWS ' + v[2].slice(1)));
    }
  } return out;
}

// From when to when each outline of a warning was the one that counted: until the next message about it, or until its end. L: the messages. [{ k: its office and number, a, b, g: the outline }, …]
export function outlines(L) {
  const M = new Map(), out = [], over = m => m.act === 'CAN' || m.act === 'EXP'; for (const m of L) M.set(m.k, [...(M.get(m.k) || []), m]);
  for (const l of M.values()) {
    const T = [...new Set(l.map(m => m.at))].sort((a, b) => a - b), is = t => l.find(m => m.at === t && !over(m) && m.poly), gone = t => l.some(m => m.at === t && m.act === 'CAN') && !l.some(m => m.at === t && !over(m));      // often only a part of its area is let go
    T.forEach((t, i) => { const m = is(t), next = T.slice(i + 1).find(u => is(u) || gone(u)); if (m && !gone(t)) out.push({ k: m.k.replace(/\.\d+$/, ''), a: t, b: Math.min(m.end, next || m.end), g: { type: 'Polygon', coordinates: [m.poly] } }); });
  } return out;
}

// All messages of one warning together: { k, from, end, P: the storm's places, T: [[when, level], …], G: [[when, area], …] }
export function events(L) {
  const M = new Map(), out = [], over = m => m.act === 'CAN' || m.act === 'EXP', stays = new Set(L.filter(m => !over(m)).map(m => m.k + m.at)); for (const m of [...L].sort((a, b) => a.at - b.at)) {
    let e = M.get(m.k); if (!e || m.act === 'NEW' && m.at >= e.end) { e = { k: e ? `${m.k}.${+(e.k.split('.')[3] || 1) + 1}` : m.k, from: m.from || m.at, end: m.end, P: [], T: [], G: [] }; M.set(m.k, e); out.push(e); }      // now and then a number is given to a second warning, somewhere else
    if (over(m)) { if (m.act === 'CAN' && !stays.has(m.k + m.at)) e.end = Math.min(e.end, m.at); continue; }      // often only a part of its area is let go
    e.end = m.end; e.T.push([m.at, m.lv]); if (m.poly) e.G.push([m.at, m.poly]); if (!m.p || beyond(m.p, m.poly) > 60) continue; const i = e.P.findIndex(p => p.t === m.p.t); if (i < 0) e.P.push(m.p); else e.P[i] = m.p;      // an update often puts right where the storm was a few minutes ago. A place far outside of its own warning is a slip
  }
  return out.filter(e => e.P.length).map(e => { e.P.sort((a, b) => a.t - b.t); return e; });
}
// How many km a place is outside of an area, about: to the nearest of its corners
function beyond(p, G) { if (!G) return 0; let c = false, d = 1e9; for (let i = 0, j = G.length - 1; i < G.length; j = i++) { const [x, y] = G[i], [u, v] = G[j]; if (y > p.lat !== v > p.lat && p.lon < (u - x) * (p.lat - y) / (v - y) + x) c = !c; d = Math.min(d, apart(p.lat, p.lon, y, x)); } return c ? 0 : d; }
// Where a storm is at the time t if it goes on as it did at p.
const onward = (p, t) => { const s = p.ms * (t - p.t) / 1e6 / KM, a = p.to * RAD; return [p.lat + s * Math.cos(a), p.lon + s * Math.sin(a) / Math.cos(p.lat * RAD)]; }, apart = (a, b, c, d) => Math.hypot(a - c, (b - d) * Math.cos(a * RAD)) * KM;
const nearest = (P, t) => P.reduce((a, b) => Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a);
// A storm gets a new warning every half hour or so, and at the border of two offices one from each. Those that carry on where another one is are about the same storm: { K: its warnings, from, end, P, T, G }
export function chains(E, reach = 9) {
  const out = []; for (const e of [...E].sort((a, b) => a.P[0].t - b.P[0].t)) {
    const p = e.P[0], two = c => e.P.some(p => { const q = nearest(c.P, p.t); return Math.abs(p.t - q.t) <= 8 * MIN && apart(p.lat, p.lon, ...onward(q, p.t)) > 11 + Math.max(p.half || 0, q.half || 0); });      // two: at some time they were in two places, so they are two storms side by side
    let best = null; for (const c of out) { if (p.t > c.end + 15 * MIN || p.t < c.P[0].t) continue; const q = nearest(c.P, p.t), d = apart(p.lat, p.lon, ...onward(q, p.t)), lim = reach + .15 * Math.abs(p.t - q.t) / MIN; if (d < lim && (!best || d / lim < best.d) && !two(c)) best = { d: d / lim, c }; }
    if (best) { const c = best.c; c.K.push(e.k); c.end = Math.max(c.end, e.end); c.P = [...c.P, ...e.P].sort((a, b) => a.t - b.t); c.T = [...c.T, ...e.T].sort((a, b) => a[0] - b[0]); c.G.push(...e.G); } else out.push({ K: [e.k], from: e.from, end: e.end, P: e.P, T: e.T, G: e.G, ai: [] });
  } return out;
}

// What the AI tornado ID saw goes to the storm it belongs to: the closest one that was within about 6 miles of it at that time. What is left over is returned. A: [{ t, lat, lon, q: percent, l: its level, site }, …]
export function give(C, A) {
  const rest = []; for (const m of A) { let b = null, d = 1e4; for (const c of C) { if (m.t < c.P[0].t - 20 * MIN || m.t > c.end + 10 * MIN) continue; const p = nearest(c.P, m.t), e = apart(m.lat, m.lon, ...onward(p, m.t)) * 1e3; if (e < d) { d = e; b = c; } } if (b) b.ai.push(m); else rest.push(m); } for (const c of C) c.ai.sort((a, b) => a.t - b.t); return rest;
}
// Storms without a tornado warning in which the AI saw a likely tornado at least once. ids: the names of those known already, as [[name, its marks], …]. wind: how the storms move, for one that was seen in a single scan only, { to, ms }
export function alone(A, ids = [], wind = null) {
  const G = []; for (const m of [...A].sort((a, b) => a.t - b.t)) { let b = null, d = 1; for (const g of G) { const p = g[g.length - 1], dt = (m.t - p.t) / 1e3; if (dt < 20 && m.site === p.site || dt > 720) continue; const e = apart(m.lat, m.lon, p.lat, p.lon) / (2.5 + .028 * dt); if (e < d) { d = e; b = g; } } if (b) b.push(m); else G.push([m]); }
  return G.filter(g => g.some(m => m.l > 1)).map(g => {
    const a = g[0], z = g[g.length - 1], dt = (z.t - a.t) / 1e3, v = dt > 200 ? inverse(a.lat, a.lon, z.lat, z.lon) : null, w = v ? { to: v.az, ms: Math.min(40, v.d / dt) } : wind; if (!w) return null; const old = ids.find(([, X]) => X.some(x => Math.abs(x[0] - a.t) < 2 * MIN && apart(x[1], x[2], a.lat, a.lon) < 5));
    return { K: [old ? old[0] : `AI.${a.site}.${new Date(a.t).toISOString().replace(/[-:T]/g, '').slice(0, 12)}.${Math.round(a.lat * 50)}.${Math.round(-a.lon * 50)}`], from: a.t - 5 * MIN, end: z.t + 8 * MIN, P: g.map(m => ({ t: m.t, lat: m.lat, lon: m.lon, ...w })), T: [], G: [], ai: g };
  }).filter(Boolean);
}

/* ---------- the way of a storm ---------- */
// As a smooth line, a point every half km: { F: its flat map, A: [{ t, x, y, nx, ny }, …] }. n points to the left of the way. It starts a quarter of an hour before the first place a forecaster gave and goes on for up to half an hour after the last one, but not longer than the warning.
// Where the AI tornado ID has seen the rotation itself (c.ai), that counts more.
export function axis(c, { before = 15, after = 30, bw = 8 } = {}) {
  const P = c.P, ai = c.ai || [], la0 = P.reduce((s, p) => s + p.lat, 0) / P.length, lo0 = P.reduce((s, p) => s + p.lon, 0) / P.length, F = flat(la0, lo0), Q = [], R = [], out = [], last = P[P.length - 1].t / MIN;
  for (const p of P) { const [x, y] = F.xy(p.lat, p.lon), v = Math.max(2.5, p.ms) * .06, a = p.to * RAD, vx = v * Math.sin(a), vy = v * Math.cos(a), t = p.t / MIN; Q.push([t, x, y, 1], [t - 8, x - 8 * vx, y - 8 * vy, .25], [t + 8, x + 8 * vx, y + 8 * vy, .25]); }
  for (const p of ai) Q.push([p.t / MIN, ...F.xy(p.lat, p.lon), 4]); const seen = ai.map(p => p.t / MIN), t0 = Math.min(P[0].t / MIN - before, ...seen), t1 = Math.max(Math.min(c.end / MIN, last + after), last + 2, ...seen);
  for (let t = t0; t <= t1; t++) {                                // a straight line through all places, each weighed by how close in time it is
    let near = 1e9, s = 0, st = 0, sx = 0, sy = 0, tt = 0, tx = 0, ty = 0; for (const q of Q) near = Math.min(near, Math.abs(q[0] - t)); const h = Math.max(bw, near * .9);
    for (const [a, x, y, g] of Q) { const d = a - t, w = g * Math.exp(-.5 * (d / h) ** 2); s += w; st += w * d; sx += w * x; sy += w * y; tt += w * d * d; tx += w * d * x; ty += w * d * y; } const D = s * tt - st * st + 1e-9; R.push([t, (tt * sx - st * tx) / D, (tt * sy - st * ty) / D]);
  }
  let left = 0; for (let i = 1; i < R.length; i++) { const [a, x, y] = R[i - 1], [b, u, v] = R[i], d = Math.hypot(u - x, v - y); while (left <= d) { const f = d ? left / d : 0; out.push({ t: (a + f * (b - a)) * MIN, x: x + f * (u - x), y: y + f * (v - y) }); left += STEP; if (!d) break; } left -= d; if (left < 0) left = STEP; }
  const n = out.length, W = 6; out.forEach((p, i) => { const a = out[Math.max(0, i - W)], b = out[Math.min(n - 1, i + W)], d = Math.hypot(b.x - a.x, b.y - a.y) || 1; p.nx = -(b.y - a.y) / d; p.ny = (b.x - a.x) / d; }); return { F, A: out };
}

// NOAA's maps of the strongest rotation of the last 60 minutes, one for each full hour. The hours a way needs, as numbers since 1970, and for each of them the piece of the map: [south, west, north, east]
export function pieces({ F, A }) {
  const B = new Map(); for (const p of A) { const [la, lo] = F.ll(p.x, p.y); for (const h of new Set([Math.ceil((p.t - 10 * MIN) / HOUR), Math.ceil((p.t + 10 * MIN) / HOUR)])) { const b = B.get(h); if (b) { b[0] = Math.min(b[0], la); b[1] = Math.min(b[1], lo); b[2] = Math.max(b[2], la); b[3] = Math.max(b[3], lo); } else B.set(h, [la, lo, la, lo]); } }
  for (const b of B.values()) { const pa = (WIDE + 2) / KM, po = pa / Math.cos((b[0] + b[2]) / 2 * RAD); b[0] -= pa; b[1] -= po; b[2] += pa; b[3] += po; } return B;
}
export const rotationFile = h => { const s = new Date(h * HOUR).toISOString().replace(/[-:T]/g, ''), d = s.slice(0, 8); return `https://noaa-mrms-pds.s3.amazonaws.com/CONUS/RotationTrack60min_00.50/${d}/MRMS_RotationTrack60min_00.50_${d}-${s.slice(8, 10)}0000.grib2.gz`; };
// The rotation beside the way, NJ values across for each of its points, out of the pieces got: hour → { x0, y0, w, h, top, left, dx, dy, d: bytes }
export function beside({ F, A }, got) {
  const M = new Float32Array(A.length * NJ); let have = 0; A.forEach((p, s) => {
    let any = false; for (const h of new Set([Math.ceil((p.t - 10 * MIN) / HOUR), Math.ceil((p.t + 10 * MIN) / HOUR)])) {
      const q = got.get(h); if (!q || !q.d) continue; for (let j = 0; j < NJ; j++) {
        const o = j * STEP - WIDE, [la, lo] = F.ll(p.x + p.nx * o, p.y + p.ny * o), gx = (lo - q.left) / q.dx - q.x0, gy = (q.top - la) / q.dy - q.y0, x = Math.floor(gx), y = Math.floor(gy); if (x < 0 || y < 0 || x + 1 >= q.w || y + 1 >= q.h) continue;
        const a = gx - x, b = gy - y, k = y * q.w + x, v = (q.d[k] * (1 - a) + q.d[k + 1] * a) * (1 - b) + (q.d[k + q.w] * (1 - a) + q.d[k + q.w + 1] * a) * b; if (v > M[s * NJ + j]) M[s * NJ + j] = v; if (j === NJ >> 1) any = true;      // where a piece ends too early, it says nothing
      }
    } if (any) have++;
  }); return { M, have };
}
// The ridge of the strongest rotation along the way: how many km to the left of it, for each of its points, and how strong it is there (in 0.001 a second). It may not jump, and far from the forecasters' line it has to be stronger.
export function ridge(M, n) {
  const mid = NJ >> 1, S = new Float32Array(n * NJ), B = new Int8Array(n * NJ), val = new Float32Array(n * NJ);
  for (let s = 0; s < n; s++) { const bg = [...M.subarray(s * NJ, s * NJ + NJ)].sort((a, b) => a - b)[mid]; for (let j = 0; j < NJ; j++) val[s * NJ + j] = Math.max(0, Math.min(40, M[s * NJ + j]) - bg) - .1 * ((j - mid) * STEP) ** 2; }
  for (let j = 0; j < NJ; j++) S[j] = val[j]; for (let s = 1; s < n; s++) for (let j = 0; j < NJ; j++) { let b = -1e9, k = 0; for (let d = -1; d <= 1; d++) { const i = j + d; if (i < 0 || i >= NJ) continue; const v = S[(s - 1) * NJ + i] - (d ? 3 : 0); if (v > b) { b = v; k = d; } } S[s * NJ + j] = b + val[s * NJ + j]; B[s * NJ + j] = k; }
  let j = 0; for (let i = 1; i < NJ; i++) if (S[(n - 1) * NJ + i] > S[(n - 1) * NJ + j]) j = i; const J = new Int16Array(n), off = new Float32Array(n), v = new Float32Array(n); for (let s = n - 1; s >= 0; s--) { J[s] = j; j += B[s * NJ + j]; }
  for (let s = 0; s < n; s++) { let a = 0, w = 0; for (let k = -4; k <= 4; k++) if (J[s + k] !== undefined) { const g = 5 - Math.abs(k); a += g * J[s + k]; w += g; } off[s] = (a / w - mid) * STEP; const i = Math.round(a / w); for (let k = -1; k <= 1; k++) if (i + k >= 0 && i + k < NJ) v[s] = Math.max(v[s], M[s * NJ + i + k]); } return { off, v };
}

// The line itself, [[lon, lat, t], …], with only as many points as it takes: at any time, it is not off by more than so many km.
export function line({ F, A }, off = null, tol = .2) {
  const P = A.map((p, i) => { const o = off ? off[i] : 0, x = p.x + p.nx * o, y = p.y + p.ny * o, [la, lo] = F.ll(x, y); return { x, y, t: p.t, q: [+lo.toFixed(4), +la.toFixed(4), Math.round(p.t)] }; }), keep = new Uint8Array(P.length), todo = [[0, P.length - 1]]; if (!P.length) return []; keep[0] = keep[P.length - 1] = 1;
  while (todo.length) { const [a, b] = todo.pop(), p = P[a], q = P[b]; let d = tol, k = 0; for (let i = a + 1; i < b; i++) { const f = (P[i].t - p.t) / (q.t - p.t || 1), e = Math.hypot(P[i].x - p.x - f * (q.x - p.x), P[i].y - p.y - f * (q.y - p.y)); if (e > d) { d = e; k = i; } } if (k) { keep[k] = 1; todo.push([a, k], [k, b]); } }
  return P.filter((p, i) => keep[i]).map(p => p.q);
}

/* ---------- along a line [[lon, lat, t], …] ---------- */
// Where the storm was at the time t, and how it moved: { lon, lat, to, ms }. Before its start and after its end: at that end.
export function place(L, t) {
  let i = 1; while (i < L.length - 1 && L[i][2] < t) i++; if (L.length < 2) return { lon: L[0][0], lat: L[0][1], to: 0, ms: 0 }; const a = L[i - 1], b = L[i], f = clamp((t - a[2]) / (b[2] - a[2] || 1), 0, 1), { d, az } = inverse(a[1], a[0], b[1], b[0]); return { lon: a[0] + f * (b[0] - a[0]), lat: a[1] + f * (b[1] - a[1]), to: az, ms: d / Math.max(1, (b[2] - a[2]) / 1e3) };
}
// The part of it from one time to another.
export const cut = (L, a, b) => { const l = L[L.length - 1]; a = Math.max(a, L[0][2]); b = Math.min(b, l[2]); if (!(b > a)) return []; const p = place(L, a), q = place(L, b); return [[p.lon, p.lat, a], ...L.filter(x => x[2] > a && x[2] < b), [q.lon, q.lat, b]]; };
export const length = L => { let d = 0; for (let i = 1; i < L.length; i++) d += inverse(L[i - 1][1], L[i - 1][0], L[i][1], L[i][0]).d; return d; };      // metres
// The closest it came to a place, and when, in metres: { d, t }. late: only within so long of the time when.
export function closest(L, lat, lon, when = 0, late = 1e15) {
  const F = flat(lat, lon), P = L.map(q => F.xy(q[1], q[0])); let d = 1e9, t = L[0][2]; for (let i = 0; i < L.length; i++) {
    const [x, y] = P[Math.max(0, i - 1)], [u, v] = P[i], a = L[Math.max(0, i - 1)][2], b = L[i][2], g = (u - x) ** 2 + (v - y) ** 2 || 1; let f = clamp(-(x * (u - x) + y * (v - y)) / g, 0, 1); if (late < 1e15) { const lo = (when - late - a) / (b - a || 1), hi = (when + late - a) / (b - a || 1); if (hi < 0 || lo > 1) continue; f = clamp(f, Math.max(0, lo), Math.min(1, hi)); }
    const e = Math.hypot(x + f * (u - x), y + f * (v - y)); if (e < d) { d = e; t = a + f * (b - a); } } return { d: d * 1e3, t };
}
// The strip along it, so many metres to each side, as the ring of an area. Its bends are rounded off first, and what would fold over itself is left out.
export function strip(L, half = HALF) {
  if (L.length < 2) return null; const F = flat(L[0][1], L[0][0]), h = half / 1e3, P = L.map(q => F.xy(q[1], q[0])), Q = [P[0]]; let left = 1; for (let i = 1; i < P.length; i++) { const [x, y] = P[i - 1], [u, v] = P[i], d = Math.hypot(u - x, v - y); let s = left; for (; s <= d; s += 1) Q.push([x + s / d * (u - x), y + s / d * (v - y)]); left = s - d; } const e = P[P.length - 1]; if (Q.length < 2 || Math.hypot(e[0] - Q[Q.length - 1][0], e[1] - Q[Q.length - 1][1]) > .3) Q.push(e); else Q[Q.length - 1] = e;
  const n = Q.length, W = 3, C = Q.map((q, i) => { const w = Math.min(W, i, n - 1 - i); let x = 0, y = 0; for (let k = -w; k <= w; k++) { x += Q[i + k][0]; y += Q[i + k][1]; } return [x / (2 * w + 1), y / (2 * w + 1)]; }), dir = i => { const a = C[Math.max(0, i - 1)], b = C[Math.min(n - 1, i + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
  const side = s => C.map((c, i) => { const [x, y] = dir(i); return [c[0] - s * y * h, c[1] + s * x * h]; }).filter(p => C.every(c => Math.hypot(c[0] - p[0], c[1] - p[1]) > h * .97)), cap = (i, s) => { const [x, y] = dir(i), a0 = Math.atan2(y, x), O = []; for (let k = 1; k < 8; k++) { const a = a0 + s * (Math.PI / 2 - k * Math.PI / 8); O.push([C[i][0] + h * Math.cos(a), C[i][1] + h * Math.sin(a)]); } return O; };
  const back = (() => { const [x, y] = dir(0), a0 = Math.atan2(-y, -x), O = []; for (let k = 1; k < 8; k++) { const a = a0 + Math.PI / 2 - k * Math.PI / 8; O.push([C[0][0] + h * Math.cos(a), C[0][1] + h * Math.sin(a)]); } return O; })();
  const ring = [...side(1), ...cap(n - 1, 1), ...side(-1).reverse(), ...back].map(([x, y]) => { const [la, lo] = F.ll(x, y); return [+lo.toFixed(4), +la.toFixed(4)]; }); return [...ring, ring[0]];
}
// Where a storm goes from a place. Of the tornadoes that came down within the next 45 minutes, 8 out of 10 did so inside this fan. It begins ROOM km behind the storm, is as wide to each side there, and gets wider from there on. half: so many km wider still, for a row of storms. { ring, marks: [[minutes, line across it, its middle], …] }
export const AHEAD = [15, 30, 45], ROOM = 6;
export function fan({ lat, lon, to, ms, half = 0 }) {
  const v = Math.max(ms, 2) * .06, F = flat(lat, lon), a = to * RAD, sx = Math.sin(a), sy = Math.cos(a), far = v * AHEAD[AHEAD.length - 1], wide = d => ROOM + half + .2 * d, at = (d, w) => { const [la, lo] = F.ll(sx * d + sy * w, sy * d - sx * w); return [+lo.toFixed(4), +la.toFixed(4)]; };      // d: km ahead, w: km to its right
  const arc = (d, w, deep, s) => Array.from({ length: 13 }, (_, i) => { const g = (i / 12 - .5) * Math.PI; return at(d + s * deep * Math.cos(g), s * w * Math.sin(g)); }), ring = [...arc(far, wide(far), 4, 1), ...arc(0, wide(0), ROOM, -1)];
  return { ring: [...ring, ring[0]], marks: AHEAD.map(m => [m, [at(v * m, -wide(v * m)), at(v * m, wide(v * m))], at(v * m, 0)]) };
}

/* ---------- a path, as the app keeps it ---------- */
// { id: its first warning, k: all of them, a, b: from when to when it was under a warning, o: [[when, level], …], the messages that spoke of a confirmed or a very dangerous tornado, w: so many km to each side of the line, if the warnings were for a row of storms, p: its line [[lon, lat, t], …], r: the reports on it, x: what the AI tornado ID saw on it, [[t, lat, lon, percent, level], …],
//   z: which part of it has been laid along the ridge of the rotation, 0 to 1, v: the strongest rotation on it, [minutes a step, …], from its start, h: a mark of what it was made from }
export const state = c => [c.P.length, c.T.length, c.end / MIN, c.ai.length].join('.');
export function begin(c, got = null) { const ax = axis(c), q = { id: c.K[0], k: c.K, a: c.from, b: c.end, o: c.T.filter(m => m[1]), w: Math.round(Math.max(0, ...c.P.map(p => p.half || 0))), p: null, r: [], x: c.ai.map(m => [m.t, m.lat, m.lon, m.q, m.l]), z: 0, v: null, h: state(c) }; lay(q, ax, got); return q; }
// Its line along the ridge of the rotation, as far as there are maps of it (got). ax: the way it starts from
export function lay(q, ax, got) {
  if (!got) { q.p = line(ax); return q; } const n = ax.A.length, { M, have } = beside(ax, got); if (!have) { q.p = q.p || line(ax); return q; } const { off, v } = ridge(M, n), P = ax.A, step = Math.max(1, Math.ceil((P[n - 1].t - P[0].t) / MIN / 60)), V = []; P.forEach((p, i) => { const k = Math.floor((p.t - P[0].t) / MIN / step); while (V.length <= k) V.push(0); V[k] = Math.max(V[k], Math.round(v[i])); });
  q.p = line(ax, off); q.z = +(have / n).toFixed(2); q.v = [step, ...V]; return q;
}
// The strongest rotation of a path, and how many of 100 storms with a tornado warning since 2021 had less.
const RANKS = [[0, 0], [6, 5], [8, 10], [9.9, 20], [11.4, 30], [12.9, 40], [14.1, 50], [15.8, 60], [17.4, 70], [19.7, 80], [23.6, 90], [27.2, 95], [36.7, 99], [255, 99]];
export const rank = v => { let i = 1; while (i < RANKS.length - 1 && RANKS[i][0] < v) i++; const [a, x] = RANKS[i - 1], [b, y] = RANKS[i]; return Math.round(clamp(x + (v - a) / (b - a) * (y - x), 0, 99)); };
// A kept line as a way again, a point every half km.
export function along(L) {
  const la0 = L.reduce((s, p) => s + p[1], 0) / L.length, lo0 = L.reduce((s, p) => s + p[0], 0) / L.length, F = flat(la0, lo0), P = L.map(p => [...F.xy(p[1], p[0]), p[2]]), out = [{ x: P[0][0], y: P[0][1], t: P[0][2] }]; let left = STEP; for (let i = 1; i < P.length; i++) { const [x, y, a] = P[i - 1], [u, v, b] = P[i], d = Math.hypot(u - x, v - y); let s = left; for (; s <= d; s += STEP) { const f = s / d; out.push({ x: x + f * (u - x), y: y + f * (v - y), t: a + f * (b - a) }); } left = s - d; }
  const n = out.length, W = 6; out.forEach((p, i) => { const a = out[Math.max(0, i - W)], b = out[Math.min(n - 1, i + W)], d = Math.hypot(b.x - a.x, b.y - a.y) || 1; p.nx = -(b.y - a.y) / d; p.ny = (b.x - a.x) / d; }); return { F, A: out };
}

/* ---------- how likely a tornado was, and where ---------- */
// What the warnings say up to the time t: how many minutes the storm was under one, how many of their messages spoke of a confirmed or a very dangerous tornado, and the worst of them
export const signs = (q, t = 1e15) => { const O = q.o.filter(m => m[0] <= t); return { min: clamp((Math.min(t, q.b) - q.a) / MIN, 0, 240), seen: O.length, lv: Math.max(0, ...O.map(m => m[1] % 10)) }; };
// Of the tornadoes that get reported at all, how many had a first report after so many hours. The surveys of the damage often take days.
const HEARD = [[0, 0], [1, .2], [3, .23], [6, .26], [12, .36], [24, .53], [36, .61], [48, .7], [72, .81], [96, .87], [168, .98], [240, 1]];
const heard = h => { let i = 1; while (i < HEARD.length - 1 && HEARD[i][0] < h) i++; const [a, x] = HEARD[i - 1], [b, y] = HEARD[i]; return clamp(x + (h - a) / (b - a) * (y - x), 0, 1); };
// The chance that there was a tornado on this path or, while the storm is under a warning (live), that there has been one so far or will be within the hour. t: as of when, now: what has been reported by then
// 9 out of 10 paths with a tornado had a report on them, and 4 out of 100 without one had one all the same. So a report settles it, and the longer there is none, the less likely it gets.
export function chance(q, { t = 1e15, live = false, now = 1e15 } = {}) {
  const ai = Math.max(0, ...q.x.filter(m => m[0] <= t).map(m => m[3])) / 100, hours = Math.max(0, now - q.b) / HOUR, s = signs(q, t), d = Math.log1p(s.min / 15), o = s.seen ? 1 : 0, m = clamp(s.seen - 1, 0, 4) / 4, warned = !/^AI/.test(q.id);
  if (q.r.some(r => r.t <= t + 10 * MIN)) return Math.max(ai, warned ? sig(1.785 + .418 * d + .277 * o + .606 * m) : .9); if (live) return warned ? Math.max(ai, sig(-1.253 + .486 * d + 2.33 * o + 1.285 * m)) : ai; return quiet(Math.max(ai, warned ? sig(-2.483 + d + 2.482 * o + 1.051 * m) : 0), hours);
}
const quiet = (p, h) => { const g = heard(h), o = Math.min(p, .995) / (1 - Math.min(p, .995)) * (1 - .88 * g) / (1 - .04 * g); return o / (1 + o); };      // nobody has reported one yet
// On which part of its path a tornado was most likely, if there was one: [[from, to], …] as times. Of the miles real tornadoes ran along such a path, 8 of 9 were on these parts, which are a bit more than half of it. Where there are reports they are a third of it, and held 6 of 7. up: only what is known at that time
export function likely(q, up = 1e15) {
  const { F, A } = along(q.p), n = A.length, near = (d, h) => Math.exp(-Math.abs(d) / h), least = L => L.reduce((a, b) => Math.min(a, Math.abs(b)), 9999), O = q.o.filter(m => m[0] <= up), X = q.x.filter(m => m[4] > 1 && m[0] <= up), end = Math.min(q.b, Math.max(up, q.a)), ai = /^AI/.test(q.id);
  const K = q.r.filter(r => r.t <= up + 10 * MIN).map(r => { const [x, y] = F.xy(r.lat, r.lon); let b = 0, d = 1e9; A.forEach((p, i) => { if (Math.abs(p.t - r.t) > 20 * MIN) return; const e = Math.hypot(p.x - x, p.y - y); if (e < d) { d = e; b = i; } }); return b; });
  const S = A.map((p, i) => {
    const seen = least(O.map(m => (p.t - m[0]) / MIN)), big = least(O.filter(m => m[1] % 10 > 1).map(m => (p.t - m[0]) / MIN)), b = clamp((q.a - p.t) / MIN, 0, 30) / 10, z = clamp((q.b - p.t) / MIN, 0, 20) / 10;
    return ai ? .05 : sig(K.length ? -5.326 - 1.005 * b + .912 * z + 1.021 * near(seen, 15) + 1.83 * near(big, 10) + 3.559 * near(least(K.map(k => (i - k) * STEP)), 10) : -5.656 - .855 * b + 1.381 * z + 2.731 * near(seen, 15) + 1.394 * near(big, 10));
  }); if (X.length) { const top = Math.max(...S); A.forEach((p, i) => { if (X.some(m => Math.abs(m[0] - p.t) <= 4 * MIN)) S[i] = Math.max(S[i], ai ? 1 : top); }); }      // where the AI saw a likely tornado
  const top = Math.max(...S) * (K.length ? .27 : .3), out = []; for (let i = 0; i < n; i++) if (S[i] >= top) { const l = out[out.length - 1]; if (l && (i - l[1]) * STEP <= 4) l[1] = i; else out.push([i, i]); }
  const long = out.filter(([a, b]) => (b - a) * STEP >= 2); return (long.length ? long : out).map(([a, b]) => [Math.round(A[a].t), Math.round(A[b].t)]).filter(s => s[0] < end + 30 * MIN);
}
// The reports that lie on a path: within 10 km of where the storm was at that time, give or take 20 minutes. A report belongs to one path only, the one closest to it, and goes into its r. a, b: from when to when R has all there are. What lies partly outside of that keeps what it has
const alike = (p, q) => p.t === q.t && p.at === q.at && p.who === q.who;
export function share(Q, R, a = -1e15, b = 1e15) {
  for (const q of Q) if (q.p[0][2] - 20 * MIN >= a && q.p[q.p.length - 1][2] + 20 * MIN <= b) q.r = []; for (const r of R) { let b = null, d = 1e4; for (const q of Q) { const [x, y, t] = q.p[0], e = q.p[q.p.length - 1]; if (r.t < t - 20 * MIN || r.t > e[2] + 20 * MIN || Math.min(Math.abs(x - r.lon), Math.abs(e[0] - r.lon)) > 12 || Math.abs(y - r.lat) > 12) continue; const c = closest(q.p, r.lat, r.lon, r.t, 20 * MIN).d; if (c < d) { d = c; b = q; } } if (b) { const i = b.r.findIndex(x => alike(x, r)); if (i < 0) b.r.push(r); else b.r[i] = r; } r.on = b ? b.id : ''; } for (const q of Q) q.r.sort((x, y) => x.t - y.t);
}

/* ---------- keeping them ---------- */
// A path as a short list of numbers, and back. Its line: steps of 0.0001 degrees and of 10 seconds.
const steps = L => { const O = []; let x = 0, y = 0, t = 0; for (const p of L) { const a = Math.round(p[0] * 1e4), b = Math.round(p[1] * 1e4), c = Math.round(p[2] / 1e4); O.push(a - x, b - y, c - t); x = a; y = b; t = c; } return O; }, walk = O => { const L = []; let x = 0, y = 0, t = 0; for (let i = 0; i + 2 < O.length; i += 3) { x += O[i]; y += O[i + 1]; t += O[i + 2]; L.push([x / 1e4, y / 1e4, t * 1e4]); } return L; };
export const short = t => t.length > 180 ? t.slice(0, 178).replace(/\s\S*$/, '') + ' …' : t;
const rel = (t, a) => Math.round((t - a) / MIN), deg = v => +v.toFixed(3);
export const pack = q => [q.id, q.k.slice(1).join(' '), q.a / MIN, rel(q.b, q.a), q.o.flatMap(m => [rel(m[0], q.a), m[1]]), steps(q.p), q.r.map(r => [rel(r.t, q.a), deg(r.lat), deg(r.lon), r.who, r.at, short(r.txt), r.st, ...(r.ef >= 0 ? [r.ef] : [])]), q.x.map(m => [rel(m[0], q.a), deg(m[1]), deg(m[2]), m[3], m[4]]), q.z, q.v || 0, q.h, ...(q.w ? [q.w] : [])];
export function unpack(L) { const [id, k, a, b, o, p, r, x, z, v, h, w = 0] = L, t = m => (a + m) * MIN, O = []; for (let i = 0; i < o.length; i += 2) O.push([t(o[i]), o[i + 1]]); return { id, k: [id, ...(k ? k.split(' ') : [])], a: a * MIN, b: t(b), o: O, w, p: walk(p), r: r.map(r => ({ t: t(r[0]), lat: r[1], lon: r[2], who: r[3], at: r[4], txt: r[5], st: r[6], ...(r.length > 7 ? { ef: r[7] } : {}), on: id })), x: x.map(m => [t(m[0]), ...m.slice(1)]), z, v: v || null, h }; }

// The same for a report and for a surveyed tornado.
export const keyed = s => { s.key = `S${Math.round(s.t / MIN)}.${Math.round(s.lat * 1e3)}`; return s; };      // its name on the map and in the archive
export const packReport = r => [Math.round(r.t / MIN), r.lat, r.lon, r.at, r.st, r.who, short(r.txt), ...(r.ef >= 0 ? [r.ef] : [])], unpackReport = l => ({ t: l[0] * MIN, lat: l[1], lon: l[2], at: l[3], st: l[4], who: l[5], txt: l[6], ...(l.length > 7 ? { ef: l[7] } : {}) });
const SURVEY = ['lat', 'lon', 'lat2', 'lon2', 'ef', 'mph', 'mi', 'yd', 'dead', 'hurt', 'name', 'at', 'st', 'to', 'st2', 'id'];
// was: only with those that NOAA's final records have otherwise than the team's statement did (tools/paths/records.mjs): [[the tornado as the statement had it: [its minute, its minutes on the ground, lat, lon, lat2, lon2], and if it was told as two, the other one: […, its statement]], { what has been changed: how it was }]
export const packSurvey = s => [Math.round(s.t / MIN), Math.round((s.end - s.t) / MIN), ...SURVEY.map(k => s[k]), ...(s.was ? [s.was] : [])], unpackSurvey = l => keyed({ t: l[0] * MIN, end: (l[0] + l[1]) * MIN, ...Object.fromEntries(SURVEY.map((k, i) => [k, l[i + 2]])), ...(l[18] ? { was: l[18] } : {}) });
export const told = s => s.was ? s.was[0].map(([m, n, lat, lon, lat2, lon2, id = s.id]) => ({ ...s, t: m * MIN, end: (m + n) * MIN, lat, lon, lat2, lon2, id })) : [s], record = s => /-(?:SE|DAT)\d/.test(s.id || '');      // told: as its statements had it. record: whether it is known from NOAA's records only, not from a statement
// What was changed, in words: The survey team's statement had …
export function former(s) {
  if (!s.was) return ''; const w = s.was[1]; if (s.was[0].length > 1) return Object.keys(w).length ? `The survey teams' statements had it as two tornadoes. By NOAA's records it was one, and the numbers here are for all of it.` : '';
  const h = 't' in w ? (w.t * MIN - s.t) / HOUR : 0, many = (n, one, more) => n === 1 ? one : `${['two', 'three'][n - 2] || n} ${more}`, off = h > 0 ? 'later' : 'earlier', mi = w.mi && +w.mi.toFixed(w.mi < 1 ? 2 : 1), L = [Math.abs(h) > 12 ? `a date ${many(Math.max(1, Math.round(Math.abs(h) / 24)), 'one day', 'days')} ${off}` : Math.abs(h) > .6 ? `a time ${many(Math.round(Math.abs(h)), 'an hour', 'hours')} ${off}` : '', w.ef >= 0 ? `an EF${w.ef}` : w.ef === -1 ? 'no rating' : '', w.mph ? `${w.mph} mph` : '', mi ? `${mi} mile${mi === 1 ? '' : 's'}` : '', w.yd ? `a width of ${w.yd} yard${w.yd === 1 ? '' : 's'}` : ''].filter(Boolean);
  return L.length ? `The survey team's statement had ${L.length > 1 ? L.slice(0, -1).join(', ') + ' and ' + L[L.length - 1] : L[0]}. The numbers here are from NOAA's final records.` : '';
}

/* ---------- tornado reports ---------- */
const table = t => { const [h, ...L] = t.trim().split(/\r?\n/).map(l => l.split(',')); return L.filter(l => l.length === h.length).map(l => Object.fromEntries(h.map((k, i) => [k, l[i]]))); };
export const PLACE = /^\s*(\d+(?:\.\d+)?)?\s*(?:mi(?:les?)?\.?\s+)?((?:[NS]|[EW]|[NS][EW]|[NS][NS][EW]|[EW][NS][EW]))\s+(?:[Oo][Ff]\s+)?([A-Z].*)$/;      // 3 WSW Buna
export const spot = s => { const m = PLACE.exec(s || ''); return m ? Math.round(+m[1] || 0) ? `${Math.round(+m[1])} mi ${m[2]} of ${m[3]}` : m[3] : (s || '').trim(); };
// [{ t, lat, lon, at: the place, st, who, txt, ef: if it names a rating }], the oldest first. IEM puts underscores where commas were.
export function reports(text) {
  return table(text).filter(r => r.TYPETEXT === 'TORNADO' && +r.LAT && /^\d{12}$/.test(r.VALID)).map(r => {
    const v = r.VALID, x = r.REMARK.replace(/_ ?/g, ', ').replace(/, $/, '').replace(/\s+/g, ' ').replace(/(\d), (\d{3})\b/g, '$1,$2').replace(/^\*{3}\s*(?:(\d+) FATAL)?\W*(?:(\d+) INJ)?\s*\*{3}\s*/, (m, a, b) => a || b ? [a && `${a} killed`, b && `${b} hurt`].filter(Boolean).join(', ') + '. ' : '').trim(), e = /survey/i.test(r.SOURCE) ? [...x.matchAll(/\bEF-?\s?([0-5])\b/gi)].map(m => +m[1]) : [];
    return { t: Date.UTC(+v.slice(0, 4), v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(8, 10), +v.slice(10, 12)), lat: +r.LAT, lon: +r.LON, at: spot(r.CITY), st: /^[A-Z]{2}$/.test(r.STATE) ? r.STATE : '', who: r.SOURCE, txt: x === 'None' ? '' : x, ...(e.length ? { ef: Math.max(...e) } : {}) };      // it tells how the tornado grew, so the highest counts
  }).sort((a, b) => a.t - b.t);
}
// Many reports are about the same tornado: those within 5 miles and a quarter of an hour of one another are taken together. [[report, …], …]
export function bunches(R) { const out = []; for (const r of R) { const b = out.find(b => b.some(q => Math.abs(q.t - r.t) < 15 * MIN && apart(q.lat, q.lon, r.lat, r.lon) < 8)); if (b) b.push(r); else out.push([r]); } return out; }

/* ---------- damage surveys ---------- */
const ZONE = { EST: 5, EDT: 4, CST: 6, CDT: 5, MST: 7, MDT: 6, PST: 8, PDT: 7, AKST: 9, AKDT: 8, HST: 10, AST: 4, ADT: 3, UTC: 0, GMT: 0 }, STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA VI WA WV WI WY'.split(' '), num = s => { const m = /(\d*\.?\d+)/.exec(s || ''); return m ? +m[1] : null; };
// 04/14/2026, 4-14-26, 2026-04-14, April 14, 2026, Tuesday, Apr 14 2026 or 14-Apr-2026, and 10:26 PM EDT or 2226 EDT. zone: the one of the office, for a time without one. ET, CT … are summer time from the second Sunday of March to the first one of November
const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' '), summer = (y, m, d) => { const n = (k, w) => 1 + (7 - new Date(Date.UTC(y, k, 1)).getUTCDay()) % 7 + 7 * w, x = m * 100 + d; return x >= 200 + n(2, 1) && x < 1000 + n(10, 0); };
const when = (d, h, zone = '') => {
  [d, h] = [d, h].map(s => (s || '').replace(/_/g, ' ')); d = d.replace(/\b(\d{4})\s*[/-]\s*(\d{1,2})\s*[/-]\s*(\d{1,2})\b/, '$2/$3/$1').replace(/\b(\d{1,2})[ -]([a-z]{3,9})[ -](\d{4})\b/i, '$2 $1 $3'); const a = /(\d{1,2})\s*[/ -]\s*(\d{1,2})\s*[/ -]\s*(\d{4}|\d\d)/.exec(d), w = !a && [...d.matchAll(/([a-z]{3})[a-z]*[.,]?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/gi)].find(m => MON.includes(m[1].toLowerCase())), b = /(\d{1,2}):?(\d\d)\s*([AP])\.?M\b\.?\s*([A-Z]{2,4}\b)?/i.exec(h) || /\b([01]?\d|2[0-3]):?([0-5]\d)()\s*([A-Z]{2,4}\b)?/i.exec(h); if (!a && !w || !b) return null;
  const [y, m, k] = a ? [+a[3] < 100 ? 2000 + +a[3] : +a[3], a[1] - 1, +a[2]] : [+w[3], MON.indexOf(w[1].toLowerCase()), +w[2]], z = (b[4] || zone).toUpperCase().replace(/^([ECMP])T$/, (x, c) => c + (summer(y, m, k) ? 'DT' : 'ST')); return Date.UTC(y, m, k, (b[3] ? +b[1] % 12 + (/p/i.test(b[3]) ? 12 : 0) : +b[1]) + (ZONE[z] ?? ZONE[zone] ?? 6), +b[2]);
};
const point = s => { const m = /(-?\d{1,2}\.\d+)\s*°?\s*N?\s*[/,;\s]\s*(-?\d{2,3}\.\d+)/i.exec(s || ''); if (!m) return null; const la = +m[1], lo = -Math.abs(+m[2]); return la > 13 && la < 72 && lo < -60 && lo > -180 ? [la, lo] : null; };
const named = s => { const S = (s.replace(/\b\d+(?:\.\d+)?\s*(?:mi(?:les?)?\.?\s*)?[NSEW]{1,3}\b|\b[NSEW]{1,3}\s+of\b/gi, ' ').match(/\b[A-Z]{2}\b/g) || []).filter(x => STATES.includes(x)), st = S[S.length - 1] || '', p = s.split(/\s*\/\s*|,/)[0].replace(/\s+/g, ' ').trim(); return [spot(p), st]; };
const miles = (a, b, c, d) => apart(a, b, c, d) * 1e3 / MI, long = s => { const n = num(s); return n === null ? null : /y(?:ar)?ds?\b/i.test(s) ? +(n / 1760).toFixed(2) : /f(?:ee|oo)?t\b/i.test(s) ? +(n / 5280).toFixed(2) : n; };
// The Weather Service's surveys, out of the texts its offices send, as many as there are in it: [{ t, end, lat, lon, lat2, lon2, ef: -1 (not known) to 5, mph, mi, yd, dead, hurt, name, at, st, to, st2, id: the name of the text }]. day: some time close to when they were sent, which the texts give only as the day of the month. home: finds the state of a place, for the texts that do not name it
export function surveys(text, day, home = () => '') {
  const out = []; for (const x of text.replace(/\r/g, '').split('\u0003')) {
    const h = /^([A-Z]{4}\d\d) ([A-Z]{4}) (\d\d)(\d\d)(\d\d)[^\n]*\n([A-Z0-9]{4,6})/m.exec(x), body = x.replace(/\b(Start|End)_(?=(?:Location|Lat\/Lon|Date|Time)\s*:)/gi, '$1 ').replace(/([^\n])[ \t]+((?:(?:Start|End) (?:Location|Lat\/Lon|Date|Time)|Estimated Peak Winds?|Path (?:Length|Width) \/\w+\/|Fatalities|Injuries|Survey Summary)[ \t]*:)/gi, '$1\n$2').split(/^\s*Rating\s*:/im), zone = (/^\s*\d{3,4} [AP]M ([A-Z]{3,4}) /m.exec(x) || [])[1] || ''; if (body.length < 2) continue;
    for (let i = 1; i < body.length; i++) {
      const b = 'Rating:' + body[i], one = k => { const m = new RegExp('^\\s*(?:' + k + ')\\s*(?:\\/[^/\\n]*\\/|\\([^)\\n]*\\))?\\s*:\\s*(\\S.*)$', 'im').exec(b); return m ? m[1].trim() : ''; };
      const r = one('Rating'), a = point(one('Start Lat/Lon')), z = point(one('End Lat/Lon')) || a, t = when(one('Start Date'), one('Start Time'), zone), e = /\bE?F\s*-?\s*([0-5])\b/i.exec(r); if (!a || !t || !e && !/^E?F\s*-?\s*[UX?]|unk/i.test(r)) continue;      // straight-line winds have no rating of this kind
      const L = body[i - 1].trimEnd().split('\n'), N = []; for (let k = L.length - 1; k >= 0 && k > L.length - 9; k--) { const l = L[k].trim(); if (!l) { if (N.length) break; continue; } N.unshift(l); if (/^\./.test(l)) break; } const name = N.join(' ').replace(/^\.+/, '').replace(/\.+$/, '').replace(/\s+/g, ' ').trim();
      if (/straight.?line|microburst|downburst|\bTSTM\b|wind damage/i.test(name) && !/tornado/i.test(name)) continue; const w = one('(?:Max(?:imum)? )?Path Width'), wide = num(w), mi = long(one('Path Length')), end = when(one('End Date') || one('Start Date'), one('End Time'), zone); let [at, st] = named(one('Start Location')), [to, st2] = named(one('End Location')); if (h && h[2] === 'TJSJ') st = st2 = 'PR'; st = st || home(...a); st2 = st2 || home(...z);
      let id = ''; if (h) { const d = new Date(day || t), s = [-1, 0, 1].map(k => Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, +h[3], +h[4], +h[5])).filter(s => s > t).reduce((p, q) => Math.abs(q - (day || t)) < Math.abs(p - (day || t)) ? q : p, 9e15); if (s < 9e15) id = `${new Date(s).toISOString().replace(/[-:T]/g, '').slice(0, 12)}-${h[2]}-${h[1]}-${h[6]}`; }
      out.push({ t, end: end && end >= t && end - t < 6 * HOUR ? end : t, lat: a[0], lon: a[1], lat2: z[0], lon2: z[1], ef: e ? +e[1] : -1, mph: num((one('Estimated Peak Winds?') || one('Peak Winds?(?: Estimated)?')).replace(/^.*\D(\d+)/, '$1')), mi: mi ?? +miles(...a, ...z).toFixed(2), yd: wide === null ? null : /\bmi(?:les?)?\b/i.test(w) ? Math.round(wide * 1760) : /f(ee|oo)t/i.test(w) ? Math.round(wide / 3) : wide, dead: num(one('Fatalities')) || 0, hurt: num(one('Injuries')) || 0, name: name.length < 90 ? name : '', at, st, to, st2: st2 || st, id });
    }
  } return out;
}
// What to call a surveyed tornado: the name its office gave it, if it is one, or else the place where it began.
export function called(s) {
  let n = s.name.replace(/^(?:tornado\s*(?:#|no\.?|number)?|#|no\.?|number)\s*\d+\s*[-:.,]+\s*/i, '').replace(/^tornado\s*#?\s*\d+\s*\((.*)\)$/i, '$1').trim(); if (!/[a-z]{3}/i.test(n) || n.length > 60 || /^(?:possible |confirmed |brief )?tornado(?:es)?\s*#?\s*\d*$|survey|statement|correct|preliminary|update|information|\d{5}|\bEF-?\s?\d.*\bEF-?\s?\d/i.test(n)) return `${s.at}${s.st ? ', ' + s.st : ''}`;
  const low = w => w.length > 3 && !STATES.includes(w) ? w[0] + w.slice(1).toLowerCase() : w; if (n === n.toUpperCase()) n = n.toLowerCase().replace(/(^|[\s/(-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(Of|To|And|The|Near|From)\b(?!$)/g, (w, x, i) => i ? w.toLowerCase() : w).replace(/\b(?:[NS][NSew]?[ew]|[EW][ns][ew])\b/g, w => w.toUpperCase()).replace(/\b([A-Z][a-z])(?=$|,|\)|\s+(?:Tornado|County|to|and)\b)/g, w => STATES.includes(w.toUpperCase()) ? w.toUpperCase() : w); else n = n.replace(/\b[A-Z]{4,}\b/g, low);
  const far = p => { const q = p.replace(/^(\d+(?:\.\d+)?\s*(?:mi(?:les?)?\.?\s+)?)([nsew]{1,3})(?=\s)/i, (m, a, b) => a.toLowerCase() + b.toUpperCase()); return /^\d/.test(q) ? spot(q) : q; }, bare = n.replace(/\s+tornado$/i, ''); if (/^\d/.test(n) && far(bare) !== bare) return bare.split(/( to |, or | or )/).map(p => /^,? (?:to|or) $/.test(p) ? p : far(p)).join('');      // 4 S Diller Tornado
  return n;
}
// What the survey team wrote about one of them, in paragraphs, out of the text its office sent. o: the tornado as surveys() gave it
export function story(text, o) {
  for (const b of text.replace(/\r/g, '').split(/^\s*Rating\s*:/im).slice(1)) {
    const a = /^\s*Start Lat\/Lon[^:\n]*:\s*(.*)$/im.exec(b), p = a && point(a[1]); if (!p || Math.abs(p[0] - o.lat) + Math.abs(p[1] - o.lon) > .004) continue; const m = /^[ \t]*(?:Survey |Damage )?Summary[ \t]*:?[ \t]*\n?([\s\S]*)/im.exec(b); if (!m) continue;
    const s = m[1].split(/\n\s*(?:&&|\$\$|\.{1,3}[A-Z][^\n]*|EF ?Scale:)|\n[ \t]*\n[ \t]*(?:EF|The Enhanced Fujita)[ -]*Scale/i)[0]; return s.split(/\n[ \t]*\n/).map(x => x.replace(/\s+/g, ' ').trim()).filter(x => x.length > 8);
  } return [];
}
// How far a place is from the straight line of a surveyed tornado, in miles.
export const aside = (s, lat, lon) => { const F = flat(lat, lon), [x, y] = F.xy(s.lat, s.lon), [u, v] = F.xy(s.lat2, s.lon2), g = (u - x) ** 2 + (v - y) ** 2, f = g ? clamp(-(x * (u - x) + y * (v - y)) / g, 0, 1) : 0; return Math.hypot(x + f * (u - x), y + f * (v - y)) * 1e3 / MI; };
// The same tornado comes in several texts: with each update, and from both offices where it crossed the border between them. The last word counts. L: the oldest first
// Two that stand in the same text are two tornadoes, however close they are, unless it says the very same thing twice. base: a list they are to be added to, which has been through this already. done: so has L, and none of it is about the same tornado as another
export function merge(L, base = [], done = false) {
  const out = [...base], free = done && new Set(base), from = s => s.id.slice(13, 17), near = (o, s) => miles(o.lat, o.lon, s.lat, s.lon), ends = (o, s) => miles(o.lat2, o.lon2, s.lat2, s.lon2), named = (o, s) => !!o.name && o.name === s.name, along = (a, b) => Math.max(aside(b, a.lat, a.lon), aside(b, a.lat2, a.lon2)), touch = (a, b) => Math.min(aside(a, b.lat, b.lon), aside(a, b.lat2, b.lon2), aside(b, a.lat, a.lon), aside(b, a.lat2, a.lon2));      // touch: how close the lines of two come to each other
  const same = (o, s) => o.was ? [o, ...told(o)].some(o => match(o, s)) : match(o, s), match = (o, s) => {
    const m = Math.abs(o.t - s.t) / MIN, d = near(o, s); if (o.id && o.id === s.id) return m < 25 && d < .1 && ends(o, s) < .1; if (m < 25 && (d < .8 || from(o) === from(s) && (named(o, s) ? d < 12 : d < 2.5 && touch(o, s) < 1))) return true;
    return m < 25 * 60 && (d < .3 && ends(o, s) < .3 || d < 2.5 && named(o, s) && from(o) === from(s)) || s.t < o.end + 4 * MIN && o.t < s.end + 4 * MIN && Math.min(along(o, s), along(s, o)) < 1.2;      // the time put right later, by an hour or a day, or two told as one
  };
  for (const s of L) {
    const C = (free ? [...free] : out).filter(o => same(o, s)).map(o => [Math.min(...(o.was ? [o, ...told(o)] : [o]).map(q => near(q, s) + Math.abs(q.t - s.t) / MIN / 10)) + (named(o, s) ? 0 : .5), o]).sort((a, b) => a[0] - b[0]); if (!C.length) { out.push(s); continue; } const o = C[0][1]; if (s.id && o.id && told(o).some(q => s.id.slice(0, 12) < q.id.slice(0, 12) || free && s.id === q.id)) continue;      // an older text that comes once more, or the very one that base has it from
    if (o.was && o.was[0].length > 1 && !told(o).every(q => along(q, s) < 1.2)) continue;      // told as two, and this is about one half only: the whole stays
    out[out.indexOf(o)] = s; if (free) free.delete(o); for (const [, x] of C.slice(1)) if (x.id !== s.id && (near(x, s) < .3 && (ends(x, s) < .3 || named(x, s)) || x.id !== o.id && along(x, s) < .6)) {      // it was told once more, or has turned out to be a part of this one
      out.splice(out.indexOf(x), 1); if (free) free.delete(x); }
  } return out;
}
// Whether a report is about a surveyed tornado: close to its line while it was on the ground, give or take 45 minutes. Those of a survey team are right about the place, but their time can be wrong by an hour or a day.
export const about = (r, s) => r.t > s.t - 45 * MIN && r.t < s.end + 45 * MIN && aside(s, r.lat, r.lon) < 6.2 || /survey/i.test(r.who) && Math.abs(r.t - s.t) < 26 * HOUR && aside(s, r.lat, r.lon) < 2;
