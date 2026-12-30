// NOAA's odds for every storm (ProbSevere, by NOAA and CIMSS), the part that needs neither map nor page: which file belongs to which time, what is in it, following a storm from file to file, and what to say about it.
import { compass, inverse, inPoly, bounds, KT, MI, FT, RAD } from './geo.js';
import { grade, EF } from './torlogic.js';

export const MIN = 6e4, FIRST = Date.UTC(2020, 9, 14, 21, 28);      // the archive begins on that evening
export const HAZARDS = { tor: { n: 'Tornado', what: 'a tornado', small: '' }, hail: { n: 'Hail', what: 'hail of an inch or more', small: '1 inch or bigger' }, wind: { n: 'Wind', what: 'damaging wind', small: '58 mph or more' } };
const DEG = 111195, HOME = 'https://noaa-mrms-pds.s3.amazonaws.com/';      // metres in a degree of latitude

/* ---------- which file ---------- */
// There is one about every two minutes. Its name is its time, so a list of names has to come first: these addresses list the files from a to b, one address for each day (UTC).
export function lists(a, b) {
  const out = [], D = 864e5; for (let d = Math.floor(a / D); d * D <= b; d++) { const from = Math.max(a, d * D), to = Math.min(b, (d + 1) * D), [, y, m, k, h, n, s] = /(\d+)-(\d+)-(\d+)T(\d+):(\d+):(\d+)/.exec(new Date(from).toISOString()), day = y + m + k; out.push(`${HOME}?list-type=2&prefix=ProbSevere/${day}/&start-after=ProbSevere/${day}/MRMS_PROBSEVERE_${day}_${h}${n}${s}&max-keys=${Math.ceil((to - from) / MIN * .6) + 4}`); }
  return out;
}
export const names = xml => [...xml.matchAll(/<Key>(ProbSevere\/\d+\/MRMS_PROBSEVERE_(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)\.json)<\/Key>/g)].map(m => [Date.UTC(m[2], m[3] - 1, m[4], m[5], m[6], m[7]), m[1]]);
export const address = key => HOME + key;
export const nearest = (L, t, reach) => { let b = null, d = reach; for (const x of L) { const q = Math.abs(x.t - t); if (q <= d) { d = q; b = x; } } return b; };

/* ---------- what is in it ---------- */
const num = v => { const x = v === undefined || v === null || v === '' ? NaN : +v; return Number.isFinite(x) ? x : null; };
function middle(r) {                                               // of the area inside the outline
  let a = 0, x = 0, y = 0; const [x0, y0] = r; for (let i = 0; i < r.length - 2; i += 2) { const p = r[i] - x0, q = r[i + 1] - y0, u = r[i + 2] - x0, v = r[i + 3] - y0, c = p * v - u * q; a += c; x += c * (p + u); y += c * (q + v); }
  return Math.abs(a) > 1e-9 ? [x0 + x / (3 * a), y0 + y / (3 * a)] : [x0, y0];
}
// Of a million storms in the new version, none went faster than 77 mph. In the older one, 1 file in 38 has some that do, most of them at more than 100 mph. Such a file has the movement of all its storms wrong, the slower ones too. In the new version a storm that fast is on its own: the others keep theirs.
const way = (e, n) => Math.hypot(e, n) < 35 ? { e, n } : { e: 0, n: 0, wild: true };      // metres per second
// { t, old: the version before August 2025, S: the storms, the likeliest tornado first }
export function read(j, t) {
  const S = []; for (const f of j.features || []) {
    const g = f && f.geometry, p = f && f.properties || {}, M = f && f.models || {}; if (!g || !g.coordinates) continue; const R = (g.type === 'MultiPolygon' ? g.coordinates.map(q => q[0]) : g.type === 'Polygon' ? [g.coordinates[0]] : []).sort((a, b) => b.length - a.length)[0]; if (!R || R.length < 4) continue;
    const ring = new Float32Array(R.length * 2), box = [180, 90, -180, -90]; R.forEach((q, i) => { for (const k of [0, 1]) { ring[i * 2 + k] = q[k]; box[k] = Math.min(box[k], q[k]); box[k + 2] = Math.max(box[k + 2], q[k]); } }); const [lon, lat] = middle(ring); if (!(Math.abs(lat) < 90 && Math.abs(lon) <= 180)) continue; const odds = k => Math.min(100, Math.max(0, num((M[k] || {}).PROB) || 0)), air = ['PWAT', 'EBSHEAR', 'MEANWIND_1-3kmAGL'].some(k => num(p[k]) !== 0), of = k => air ? num(p[k]) : null;      // all three are 0 where the file has no numbers for the air around a storm
    S.push({ id: String(p.ID), tor: odds('probtor'), hail: odds('probhail'), wind: odds('probwind'), ...way(num(p.MOTION_EAST) || 0, -(num(p.MOTION_SOUTH) || 0)), lat, lon, ring, box,
      k: { spin: num(p.MAXLLAZ), ice: num(p.MESH), shear: of('EBSHEAR'), srh: of('SRH01KM'), cape: of('MLCAPE'), lcl: of('LCL'), glm: num(p.AccumFCD), rate: num(p.FLASH_RATE), wind: of('MEANWIND_1-3kmAGL'), fuel: of('CAPE_M10M30'), up: num(String(p.AVG_BEAM_HGT || '').split(' ')[0]) } });
  }
  const old = !/3/.test(j.product || ''); if (old && S.some(s => s.wild)) for (const s of S) Object.assign(s, way(1e3, 0));
  return { t, old, S: S.sort((a, b) => b.tor - a.tor || b.wind + b.hail - a.wind - a.hail) };
}
// A storm a while later or earlier, if it goes on as it does: how far it moves in degrees, and there its outline as [[lon, lat], …] with its middle.
export const drift = (s, ms) => [s.e * ms / 1e3 / DEG / Math.cos(s.lat * RAD), s.n * ms / 1e3 / DEG];
export function at(s, ms) { const [x, y] = drift(s, ms), ring = []; for (let i = 0; i < s.ring.length; i += 2) ring.push([s.ring[i] + x, s.ring[i + 1] + y]); return { lat: s.lat + y, lon: s.lon + x, ring }; }
export const moving = s => { const ms = Math.hypot(s.e, s.n); return { ms, kt: ms / KT, to: (Math.atan2(s.e, s.n) / RAD + 360) % 360, from: (Math.atan2(-s.e, -s.n) / RAD + 360) % 360 }; };
export const has = (ring, lon, lat) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = ring[i], [p, q] = ring[j]; if (b > lat !== q > lat && lon < (p - a) * (lat - b) / (q - b) + a) c = !c; } return c; };
// How far it is from a place to an outline, and in which direction: { d: metres, az: degrees }. d is 0 inside.
export function apart(ring, lat, lon) {
  if (has(ring, lon, lat)) return { d: 0, az: 0 }; const k = Math.cos(lat * RAD); let d = 9e9, b = ring[0]; for (let i = 1; i < ring.length; i++) { const [p, q] = ring[i - 1], x = (p - lon) * k, y = q - lat, u = (ring[i][0] - p) * k, v = ring[i][1] - q, f = Math.min(1, Math.max(0, -(x * u + y * v) / (u * u + v * v || 1))), h = Math.hypot(x + f * u, y + f * v); if (h < d) { d = h; b = [p + f * u / k, q + f * v]; } } return inverse(lat, lon, b[1], b[0]);
}
// When it comes over a place, if it goes on as it does. q is where it is now (at), and the search goes on for so many minutes. { min, d: 0 } once its outline gets there. Otherwise how near it comes, when, and on which side, as { min, d, az }, or null if that is not asked for.
export function comes(s, q, lat, lon, mins = 60, near = true) {
  let b = null; for (let m = 0; m <= mins; m++) { const [x, y] = drift(s, m * MIN); if (has(q.ring, lon - x, lat - y)) return { min: m, d: 0 }; if (near) { const v = apart(q.ring, lat - y, lon - x); if (!b || v.d < b.d) b = { min: m, ...v }; } } return b;
}
// The towns it comes over in the next hour, the biggest nine of them, in the order of time: [{ n, min }], 0 for those under it now. list: [[name, state, lon, lat, people], …]
export function towns(s, q, list, mins = 60) {
  const [x, y] = drift(s, mins * MIN), X = q.ring.map(p => p[0]), Y = q.ring.map(p => p[1]), a = Math.min(...X) + Math.min(0, x), c = Math.max(...X) + Math.max(0, x), b = Math.min(...Y) + Math.min(0, y), d = Math.max(...Y) + Math.max(0, y), out = [];
  for (const [n, st, lon, lat, pop] of list) { if (lon < a || lon > c || lat < b || lat > d) continue; const r = comes(s, q, lat, lon, mins, false); if (r) out.push({ n: `${n}, ${st}`, min: r.min, pop }); }
  return out.sort((a, b) => b.pop - a.pop).slice(0, 9).sort((a, b) => a.min - b.min);
}
// Do a warning (g, its area) and the storm at q belong together? The storm's middle or a third of its outline lies in the warning, or a tenth of the warning lies in the outline: a storm can be far larger than the area that is warned of its tornado.
export function meets(q, g) {
  const [[a, b], [c, d]] = bounds(g), R = q.ring; if (R.every(p => p[0] < a) || R.every(p => p[0] > c) || R.every(p => p[1] < b) || R.every(p => p[1] > d)) return false; if (inPoly(q.lon, q.lat, g) || R.filter(p => inPoly(p[0], p[1], g)).length > R.length / 3) return true;
  let n = 0, k = 0; for (let i = .5; i < 12; i++) for (let j = .5; j < 12; j++) { const x = a + (c - a) * i / 12, y = b + (d - b) * j / 12; if (inPoly(x, y, g)) { n++; if (has(R, x, y)) k++; } } return k > n / 10;
}

// The storm `cur` of the file C in another file, or null. It keeps its number most of the time. When it gets a new one, the storm is taken that is where this one has to be by then, unless that one is in both files under a number of its own.
const GAP = 17 * MIN; function same(cur, C, P) {
  const by = at(cur, P.t - C.t), far = q => inverse(by.lat, by.lon, q.lat, q.lon).d, limit = 7e3 + 9 * Math.abs(C.t - P.t) / 1e3, q = P.S.find(x => x.id === cur.id); if (q && far(q) <= 4 * limit) return q;
  const own = new Set(C.S.map(x => x.id)); let b = null, d = limit; for (const x of P.S) { if (own.has(x.id) || Math.abs(x.lat - by.lat) > .5) continue; const v = far(x); if (v < d) { d = v; b = x; } } return b;
}
// Where it was in the files before (L: oldest first), back to an hour ago: [[file, storm], …], oldest first.
export function trace(L, F, s, back = 62 * MIN) {
  const out = [[F, s]]; let cur = s, C = F; for (const P of L.filter(x => x.t < F.t && F.t - x.t <= back).reverse()) { if (C.t - P.t > GAP) break; const q = same(cur, C, P); if (q) { out.push([P, q]); cur = q; C = P; } } return out.reverse();
}
// And what has become of it up to a later file G: the last file it is in, and the storm there. gap: files are missing on the way, so nobody knows yet what came after.
export function onward(L, F, s, G) { let C = F, cur = s, t = F.t; for (const P of L) { if (P.t <= F.t || P.t > G.t) continue; if (P.t - t > GAP) return { F: C, s: cur, gap: true }; t = P.t; const q = t - C.t <= GAP && same(cur, C, P); if (q) { cur = q; C = P; } } return { F: C, s: cur, gap: t < G.t }; }

/* ---------- what to say about it ---------- */
export const LEVELS = [1, 5, 15, 30, 50], COLORS = ['#8fa09d', '#e8eef0', '#ffdb45', '#ff9b21', '#fb3b2f', '#f45be8'];      // told apart by the colorblind as well, and the number is always next to them
export const level = p => { let i = 0; while (i < 5 && p >= LEVELS[i]) i++; return i; };
export const percent = p => p < 1 ? '<1%' : Math.round(p) + '%';
// How many storms with such odds had a tornado then or within the next hour. Counted from one random moment of every hour (August 2025 to December 2026) or every three hours (October 2020 to August 2025, the older version), a million storms each time, against the tornado reports and the official tornado list.
const TRUE = { now: [[1, '1 in 650'], [2, '1 in 300'], [3, '1 in 140'], [5, '1 in 60'], [10, '1 in 30'], [15, '1 in 15'], [20, '1 in 10'], [30, '1 in 5'], [40, '1 in 4'], [50, '2 in 5'], [60, 'half']], old: [[1, '1 in 260'], [2, '1 in 150'], [3, '1 in 90'], [5, '1 in 40'], [10, '1 in 25'], [15, '1 in 20'], [20, '1 in 13'], [30, '1 in 11'], [40, '1 in 7'], [50, '1 in 5'], [70, '1 in 4'], [80, 'half']] };
export function often(p, old) { let s = ''; for (const [a, b] of TRUE[old ? 'old' : 'now']) if (p >= a) s = b; return s ? `${s === 'half' ? 'About half of the storms' : `About ${s} storms`} with odds like these had a tornado right then or within the hour` : 'Hardly any storm with odds this low makes a tornado'; }
const word = (v, L) => L.find(x => v < x[0])[1];
export function facts(s, unit = 'mph') {                            // what NOAA's numbers for the storm mean, in plain words: [[name, text], …]
  const k = s.k, F = [], sp = kt => unit === 'mph' ? `${Math.round(kt * KT / (MI / 3600))} mph` : `${Math.round(kt)} kt`;
  if (k.spin !== null) F.push(['Rotation', word(k.spin, [[.0065, 'Weak'], [.0125, 'Moderate'], [9, 'Strong']]) + ' near the ground, as the radars see it']);
  if (k.ice !== null) F.push(['Hail', k.ice < .25 ? 'None to speak of' : `Up to about ${k.ice.toFixed(1)} inch${k.ice.toFixed(1) === '1.0' ? '' : 'es'}`]);
  const f = Math.round(k.glm || k.rate || 0); if (f) F.push(['Lightning', `${f} flash${f === 1 ? '' : 'es'} ${k.glm ? 'in 5 minutes' : 'a minute'}`]);
  if (k.cape !== null) F.push(['Storm fuel', `${word(k.cape, [[250, 'Hardly any'], [1000, 'A little'], [2500, 'A lot'], [4000, 'Very much'], [1e9, 'Extreme']])} (CAPE ${Math.round(k.cape).toLocaleString('en-US')})`]);
  if (k.shear !== null) F.push(['Wind shear', `${word(k.shear, [[25, 'Weak'], [40, 'Moderate'], [55, 'Strong'], [1e9, 'Very strong']])}: the wind changes by ${sp(k.shear)} with height`]);
  if (k.srh !== null) F.push(['Low-level spin', `${word(k.srh, [[100, 'Little'], [200, 'Some'], [350, 'A lot'], [1e9, 'Extreme']])} in the lowest 3,000 ft (SRH ${Math.round(k.srh)})`]);
  if (k.lcl) F.push(['Cloud base', `About ${(Math.round(k.lcl / FT / 100) * 100).toLocaleString('en-US')} ft${k.lcl < 500 && s.tor >= 1 ? ', low, as tornadoes like it' : ''}`]); return F;
}
// How strong the strongest tornado within the hour would be, if there is one, from five of NOAA's numbers. These are the shear, the wind at 3,000 to 10,000 ft (both in knots), the rotation, the storm's fuel where hail grows, and how high the radars' beams are there (1,000 ft).
// Fitted on 15,500 looks at storms that went on to make a rated tornado, October 2020 to December 2025, and tested on 5,000 looks on other days (tools/odds/strength.py). The odds of the ratings that came out of it are, a step of 2.64 up, those of the AI's score, so what comes out here is such a score too, and one curve makes a wind of both.
const MIGHT = { shear: .01828, wind: .03477, spin: .9317, fuel: .05581, up: .09042, step: 2.64 };
export function strength({ k }) {
  if ([k.shear, k.wind, k.spin, k.fuel, k.up].includes(null)) return null; const x = MIGHT.shear * k.shear + MIGHT.wind * k.wind + MIGHT.spin * Math.log(Math.max(0, k.spin) + .002) + MIGHT.fuel * Math.sqrt(Math.max(0, k.fuel)) + MIGHT.up * Math.min(20, Math.max(0, k.up)); return grade((x + MIGHT.step) / EF.slope);
}
// Where it has been going: { was, min, up: 1, 0 or -1 } against a quarter of an hour or so ago, or null.
export function trend(T, k = 'tor') {
  const [F, s] = T[T.length - 1]; let b = null; for (const [P, q] of T) if (F.t - P.t >= 9 * MIN && (!b || Math.abs(F.t - P.t - 15 * MIN) < Math.abs(b.min * MIN - 15 * MIN))) b = { was: q[k], min: Math.round((F.t - P.t) / MIN) };
  if (!b) return null; const d = s[k] - b.was; return { ...b, up: Math.abs(d) < Math.max(2, .2 * Math.max(s[k], b.was)) ? 0 : Math.sign(d) };
}
export const heading = s => { const m = moving(s); return s.wild ? 'Movement not known' : m.ms < 1.5 ? 'Hardly moving' : `Moving ${compass(m.to)} at ${Math.round(m.ms * 3600 / MI)} mph`; };
