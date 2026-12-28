// The weather boundaries, all that needs no map: reads the bulletins of the Weather Prediction Center, finds the analysis for a moment, and works out the lines and their symbols.
const HOUR = 36e5, RAD = Math.PI / 180;
const KIND = { COLD: 'cold', WARM: 'warm', STNRY: 'still', OCFNT: 'mixed', TROF: 'trough' }, LEAP = 16;      // LEAP: degrees. No two points of a real line are that far apart, so one of them is a slip
export const EVERY = 3 * HOUR, LATEST = 8 * HOUR;      // LATEST: an analysis older than that says too little about now

// 7 digits: tenths of a degree. 3 to 5: whole ones. The longitude is west, and the latitude has two digits unless that would be beyond the pole.
function point(w) {
  if (!/^(\d{3,5}|\d{7})$/.test(w)) return null; const n = w.length, k = n === 7 ? 3 : n === 3 || +w.slice(0, 2) > 90 ? 1 : 2, u = n === 7 ? 10 : 1, lat = +w.slice(0, k) / u, lon = +w.slice(k) / u; return lat <= 90 && lon <= 200 ? [lat, lon ? -lon : 0] : null;
}
const apart = (a, b) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos((a[0] + b[0]) / 2 * RAD));
const parts = P => { const out = [[]]; for (const p of P) { const L = out[out.length - 1], q = L[L.length - 1]; if (q && p[0] === q[0] && p[1] === q[1]) continue; if (q && apart(p, q) > LEAP) out.push([p]); else L.push(p); } return out.filter(L => L.length > 1); };
// Pressures and places by turns. Now and then one of them is missing.
function centers(W) { const out = []; let mb = null; for (const w of W) { if (mb === null && /^(8[5-9]\d|9\d\d|10[0-8]\d)$/.test(w)) mb = +w; else { const p = point(w); if (p && mb) out.push({ mb, lat: p[0], lon: p[1] }); mb = null; } } return out; }
// The bulletin tells month, day and hour, but no year: VALID 122812Z. Some of early 1999 have day, hour and minute instead, and those before write the month as a word, VALID 0300Z 28 MAY or VALID 020300ZMAY, of which now and then only a letter is left. near: about when it was. Gives the time and whether a word stood there
const MONTHS = 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC';
function moment(v, near) {
  const [a, b, c, d] = v.slice(1, 5).map(x => x === undefined ? null : +x), k = v[5] && v[5].length === 3 ? MONTHS.indexOf(v[5]) / 3 : -1, named = k >= 0 && k % 1 === 0, word = d !== null || named, day = d === null ? a : d, y = new Date(near).getUTCFullYear(), m = new Date(near).getUTCMonth(), L = [], add = (y, mo, d, h) => { const t = Date.UTC(y, mo, d, h); if (d && h < 24 && new Date(t).getUTCDate() === d) L.push(t); };
  for (const i of [-1, 0, 1]) { if (!word && a > 0 && a < 13) add(y + i, a - 1, b, c); if (c === 0 && named) add(y + i, k, day, b); else if (c === 0 && (word || y < 2000)) add(y, m + i, day, b); }
  return { t: L.length ? L.reduce((p, q) => Math.abs(q - near) < Math.abs(p - near) ? q : p) : null, word };
}

// Any number of bulletins in one text, as [{ t, fine, lines: [{ k, p: [[lat, lon], …] }], highs: [{ mb, lat, lon }], lows }]. A line of a bulletin that begins with a digit goes on where the last one ended. What cannot be read is left out, and the rest still counts. From March 1995 to August 1996 some fronts lack their kind and have only their strength, COLD MDT 36101 35101 MDT 38105 38108. What stands behind the second one is a line of its own, and since its kind is not known it is left out too. In the bulletins with the month as a word, the points of a warm front run the other way than those of all other fronts and of all later bulletins, so they are turned around.
export function read(text, near) {
  const all = []; let b = null, cur = null; const end = () => { if (b) all.push(b); b = cur = null; };
  for (const row of String(text || '').split(/\r?\n/)) {
    const v = /\bVALID\s+(\d\d)?(\d\d)(\d\d)Z(?:\s*(\d\d?)\b)?(?:\s*([A-Z]{1,3})\b)?/.exec(row); if (v) { end(); const { t, word } = moment(v, near); if (t !== null) b = { t, word, S: [] }; continue; }
    if (!b) continue; if (/^\s*(ASUS\d+ [A-Z]{4}|CODSUS|NNNN)\b|\$\$|\x03|\x01/.test(row)) { end(); continue; }
    for (const w of row.split(/\s+/)) if (/^(MDT|STG|WK|WEAK|STNG|MOD)$/.test(w)) { if (cur && cur.L.length) b.S.push(cur = { w: '', L: [] }); } else if (/^[A-Z]{3,}$/.test(w)) b.S.push(cur = { w, L: [] }); else if (w && cur) cur.L.push(w);
  }
  end(); return all.map(({ t, word, S }) => ({ t, fine: S.some(s => KIND[s.w] && s.L.some(w => w.length === 7)), lines: S.filter(s => KIND[s.w]).flatMap(s => parts(s.L.map(point).filter(Boolean)).map(p => ({ k: KIND[s.w], p: word && s.w === 'WARM' ? p.reverse() : p }))), highs: S.filter(s => s.w === 'HIGHS').flatMap(s => centers(s.L)), lows: S.filter(s => s.w === 'LOWS').flatMap(s => centers(s.L)) })).filter(b => b.lines.length);
}
// The analysis nearest to a moment. The same hour is there twice, in tenths and in whole degrees, and once more if it was corrected: the finer one counts, unless half of it is missing, and then the one that came last. L: in the order of the text; newest: whether that begins with the latest
export function pick(L, t, newest = true) {
  if (!L.length) return null; const off = b => Math.abs(b.t - t), best = Math.min(...L.map(off)), H = L.filter(b => off(b) === best), at = Math.max(...H.map(b => b.t)), S = H.filter(b => b.t === at), most = Math.max(...S.map(b => b.lines.length)), whole = S.filter(b => b.lines.length > most / 2), fine = whole.filter(b => b.fine), R = fine.length ? fine : whole; return R[newest ? 0 : R.length - 1];
}
export const last = (L, now) => { const K = L.filter(b => b.t <= now + HOUR); return K.length ? pick(K, Math.max(...K.map(b => b.t))) : null; };
export const heard = text => /\bVALID\s+\d|could not find/i.test(text);      // whether the archive has answered at all: with bulletins, or that there are none
export const due = (a, now) => !a || now > a.t + EVERY + 1.25 * HOUR || !a.fine && now < a.t + EVERY;      // the one in tenths can be a little later than the one in whole degrees, and the next analysis comes out an hour and a half after its hour, sometimes a little sooner

// Where one boundary goes over into the next, the bulletin often leaves a gap of some miles. For the drawing, ends that are that close meet in the middle. L: the lines of an analysis, each gets q, its points to draw
export function join(L, fine) {
  const far = fine ? .45 : 1.2, E = []; for (const l of L) { l.q = l.p.map(p => [...p]); E.push([l, l.q[0]], [l, l.q[l.q.length - 1]]); } const used = new Set();
  for (const e of E) { if (used.has(e)) continue; const G = [e]; for (const o of E) if (!used.has(o) && G.every(g => g[0] !== o[0] && apart(g[1], o[1]) < far)) G.push(o); if (G.length < 2) continue; const m = [0, 1].map(k => G.reduce((x, g) => x + g[1][k], 0) / G.length); for (const g of G) { used.add(g); g[1][0] = m[0]; g[1][1] = m[1]; } } return L;
}

/* ---------- lines and symbols ---------- */
// Everything is measured on the flat map, where the world is 1 wide, x to the east and y to the south.
const flat = ([lat, lon]) => { const s = Math.sin(Math.max(-85, Math.min(85, lat)) * RAD); return [(lon + 180) / 360, .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; }, round = ([x, y]) => [x * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD];
// A smooth line through the points, as a pen would draw it: centripetal Catmull-Rom, which makes no loops. Points in whole degrees are up to 35 miles off and would give a zigzag, so there the inner ones move a little toward their neighbors. Each point of the curve: [x, y, u], u the number of the piece it is on and how far along
export function curve(P, fine = true) {
  let Q = P.map(flat); const n = Q.length; if (!fine && n > 2) Q = Q.map((q, i) => i && i < n - 1 ? [0, 1].map(k => (Q[i - 1][k] + 2 * q[k] + Q[i + 1][k]) / 4) : q); if (n < 3) return Q.map((q, i) => [...q, i]);
  const G = [[2 * Q[0][0] - Q[1][0], 2 * Q[0][1] - Q[1][1]], ...Q, [2 * Q[n - 1][0] - Q[n - 2][0], 2 * Q[n - 1][1] - Q[n - 2][1]]], out = [], gap = (a, b) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-6;
  for (let i = 0; i < n - 1; i++) {
    const [a, b, c, d] = G.slice(i, i + 4), t1 = gap(a, b), t2 = t1 + gap(b, c), t3 = t2 + gap(c, d), mix = (p, q, s, e, t) => [0, 1].map(k => ((e - t) * p[k] + (t - s) * q[k]) / (e - s));
    for (let j = 0; j < 12; j++) { const t = t1 + (t2 - t1) * j / 12, A = mix(a, b, 0, t1, t), B = mix(b, c, t1, t2, t), C = mix(c, d, t2, t3, t); out.push([...mix(mix(A, B, 0, t2, t), mix(B, C, t1, t3, t), t1, t2, t), i + j / 12]); }
  }
  out.push([...Q[n - 1], n - 1]); return out;
}
// The part of a curve between two of its u
export function cut(C, a, b) { const at = u => { let i = 1; while (i < C.length - 1 && C[i][2] < u) i++; const p = C[i - 1], q = C[i], f = Math.max(0, Math.min(1, (u - p[2]) / (q[2] - p[2] || 1))); return [p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1]), u]; }; return [at(a), ...C.filter(p => p[2] > a + 1e-6 && p[2] < b - 1e-6), at(b)]; }

const PITCH = { cold: 37, warm: 37, still: 34, mixed: 38, dry: 13.5 }, BLUE = 'cold', RED = 'warm';      // how far the symbols of a line are apart, on the screen at its usual size
const ARC = Array.from({ length: 13 }, (_, i) => [-Math.cos(i * Math.PI / 12), Math.sin(i * Math.PI / 12)]);
export const grow = z => Math.max(.72, Math.min(1.15, .72 + (z - 3) * .1));      // from far away everything is smaller
// The line of a boundary with its symbols, for the scale of zoom z: { line: [[color, points]], pips: [[color, outline]], arcs: [points] }. side: 1 when the symbols stand to the left of the direction of the points, -1 to the right. to: what is wanted of each point, usually [lon, lat]
export function dress(k, C, z, side = 1, to = round) {
  const px = 1 / (512 * 2 ** z), g = grow(z) * px, S = [0]; for (let i = 1; i < C.length; i++) S.push(S[i - 1] + Math.hypot(C[i][0] - C[i - 1][0], C[i][1] - C[i - 1][1])); const all = S[S.length - 1], out = { line: [], pips: [], arcs: [] }; let near = 1;
  const at = s => { if (s < S[near - 1]) near = 1; while (near < S.length - 1 && S[near] < s) near++; const f = Math.max(0, Math.min(1, (s - S[near - 1]) / (S[near] - S[near - 1] || 1))), p = C[near - 1], q = C[near]; return [p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1])]; };
  const run = (a, b) => [at(a), ...C.filter((p, i) => S[i] > a + px / 9 && S[i] < b - px / 9), at(b)].map(p => to(p)), pitch = PITCH[k] * g, n = Math.max(all > 30 * g ? 2 : 1, Math.round(all / pitch)), every = all / n;
  // A symbol whose foot stands on the line between s - w and s + w, h high
  const foot = (s, w) => { const a = at(s - w), b = at(s + w), x = (b[0] - a[0]) / 2, y = (b[1] - a[1]) / 2; return (u, v) => to([(a[0] + b[0]) / 2 + u * x + v * y * side, (a[1] + b[1]) / 2 + u * y - v * x * side]); };      // u along the line, v away from it, both in halves of the foot
  const tooth = (s, up = 1) => { const f = foot(s, 6.9 * g); return [f(-1, 0), f(0, up * 1.45), f(1, 0), f(-1, 0)]; }, bump = (s, up = 1) => { const f = foot(s, 6.4 * g); return [...ARC.map(([u, v]) => f(u, up * v * 1.08)), f(-1, 0)]; };
  if (k === 'trough' || k === 'dry') { out.line.push([k, C.map(p => to(p))]); if (k === 'dry') for (let i = 0; i < n; i++) { const f = foot((i + .5) * every, 5.4 * g); if (all > 9 * g) out.arcs.push(ARC.map(([u, v]) => f(u, v * 1.15))); } return out; }
  const mid = i => (i + .5) * every, fits = all > 13 * g;
  if (k === 'still') {                                              // by turns: a blue piece with a triangle toward the warm air, a red one with a half circle toward the cold air
    const m = Math.max(2, n); for (let i = 0, e = all / m; i < m; i++) { const c = i % 2 ? RED : BLUE; out.line.push([c, run(i * e, (i + 1) * e)]); if (all / m > 13 * g) out.pips.push([c, i % 2 ? bump((i + .5) * e, -1) : tooth((i + .5) * e)]); } return out;
  }
  out.line.push([k, C.map(p => to(p))]); if (fits) for (let i = 0; i < n; i++) out.pips.push([k, k === 'warm' || k === 'mixed' && i % 2 ? bump(mid(i)) : tooth(mid(i))]); return out;
}

/* ---------- drylines ---------- */
// The bulletin has no word for a dryline, so the airports around each trough decide, piece by piece: humid air on one side, dry air on the other, over a short distance, and the dry side not much colder.
// The numbers were fitted to 119 analyses judged by eye. On 60 new ones the rule found 94 % of the dryline, and 95 % of what it marked was right, where the airports were clear about it.
const KM = 111.195;
const STEP = 25, ALONG = 110, FAR = 160, OFF = 60, BEND = 50;      // km: a line is judged every STEP, by the airports up to ALONG before and behind the place and up to FAR to each side of the step in the moisture, which may lie OFF to the side of the line
const WEST = -106, EAST = -91, SOUTH = 24, NORTH = 50;             // from the foot of the Rockies to the Mississippi: nobody calls anything a dryline outside of that
const ODD = 15;                                                    // °F: a dew point that far from those of all its neighbors is a broken sensor
const FIT = { base: -7.3, step: .43, low: -.21, south: .17, jump: -.35 };      // the weights of traits() below: what a °F of step, a °F too little moisture, a knot of south wind and a °F of cold count
const CHANGE = 7, BLIND = .3, SURE = 4;                            // what a change along the line costs, what a place without airports costs a dryline, and the most a single place can say
const BEHIND = 15;                                                 // km: airports this little behind another front still count, the lines are not that exact
const east = la => la > 29.7 ? EAST : Math.max(-97.2, -93.8 - (29.7 - la) * 1.8);      // no dryline over the Gulf of Mexico
export const REACH = Math.ceil(Math.hypot(ALONG, FAR + OFF));      // km: the reports a line needs lie within this distance of it (246 km, 153 miles)

const vapor = f => { const c = (f - 32) / 1.8; return 6.112 * Math.exp(17.67 * c / (c + 243.5)); };      // hPa; the place of the step is looked for in the vapor pressure, because the dew point jumps about in any dry air
const clip = (x, a, b) => x < a ? a : x > b ? b : x, isNum = x => typeof x === 'number' && isFinite(x);
const lengths = P => { const s = [0]; for (let i = 1; i < P.length; i++) { const [a, o] = P[i - 1], [b, q] = P[i]; s.push(s[i - 1] + KM * Math.hypot(b - a, (q - o) * Math.cos((a + b) / 2 * RAD))); } return s; };
function at(P, s, x) { let i = 1; while (i < s.length - 1 && s[i] < x) i++; const d = s[i] - s[i - 1], f = d ? clip((x - s[i - 1]) / d, 0, 1) : 0, a = P[i - 1], b = P[i]; return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])]; }

// The airports near the line that report a dew point, without the broken ones.
function airports(P, stations) {
  let a0 = 90, a1 = -90, o0 = 180, o1 = -180; for (const [a, o] of P) { a0 = Math.min(a0, a); a1 = Math.max(a1, a); o0 = Math.min(o0, o); o1 = Math.max(o1, o); }
  const da = REACH / KM, dn = da / Math.cos(Math.min(60, Math.max(a1, 0) + da) * RAD), U = []; a0 = Math.max(a0, SOUTH) - da; a1 = Math.min(a1, NORTH) + da; o0 = Math.max(o0, WEST) - dn; o1 = Math.min(o1, EAST) + dn;
  for (const S of stations) if (S.lat > a0 && S.lat < a1 && S.lon > o0 && S.lon < o1 && isNum(S.td)) { const c = Math.cos(S.lat * RAD) * KM, w = isNum(S.kt) && (isNum(S.dir) || !S.kt); U.push({ lat: S.lat, lon: S.lon, c, td: S.td, q: vapor(S.td), t: isNum(S.t) ? S.t : null, x: w ? -S.kt * Math.sin((S.dir || 0) * RAD) : null, y: w ? -S.kt * Math.cos((S.dir || 0) * RAD) : null }); }
  return U.filter(S => { let near = 0, like = 0; for (const T of U) { const y = (T.lat - S.lat) * KM; if (T === S || y > 120 || y < -120) continue; const x = (T.lon - S.lon) * S.c; if (x * x + y * y > 14400) continue; near++; if (Math.abs(T.td - S.td) <= ODD) { like = 1; break; } } return like || near < 3; });
}

// Less weight for airports far away, and for those right on the step, which can belong to either side
const pull = (z, r) => r > FAR ? 0 : z.w * Math.min(1, (r + 5) / 25) * (1 - .5 * r / FAR);
// The best place for a step in the moisture near the line: how many km to the left of it, and whether the moist air is on the left. null where the airports are too few.
function split(N) {
  let best = 0, d = 0, left = true;
  for (let k = -OFF; k <= OFF; k += 15) {
    let a = 0, b = 0, p = 0, q = 0, na = 0, nb = 0; for (const z of N) { const r = z.v - k; if (r > 0) { const g = pull(z, r); a += g; p += g * z.S.q; if (g) na++; } else { const g = pull(z, -r); b += g; q += g * z.S.q; if (g) nb++; } }
    if (!na || !nb || na + nb < 3 || a < .3 || b < .3) continue; const j = p / a - q / b, g = Math.abs(j) * Math.sqrt(a * b / (a + b)) * (1 - (k / OFF / 2) ** 2); if (g > best) { best = g; d = k; left = j > 0; }
  }
  return best ? { d, left } : null;
}
// What the airports say about each STEP of the line: the mean air on both sides of the step in the moisture. m is null where they are too few.
function probe(P, stations, fronts = []) {
  const s = lengths(P), all = s[s.length - 1], n = Math.max(1, Math.round(all / STEP)), len = all / n, U = airports(P, stations), out = [];
  for (let i = 0; i < n; i++) {
    const [la, lo] = at(P, s, (i + .5) * len), o = { la, lo, m: null }; out.push(o); if (la < SOUTH || la > NORTH || lo < WEST || lo > east(la)) continue;
    const A = at(P, s, (i + .5) * len - BEND), B = at(P, s, (i + .5) * len + BEND), c = Math.cos(la * RAD) * KM; let ex = (B[1] - A[1]) * c, ey = (B[0] - A[0]) * KM; const h = Math.hypot(ex, ey) || 1; ex /= h; ey /= h;
    const N = []; for (const S of U) { const y = (S.lat - la) * KM; if (y > REACH || y < -REACH) continue; const x = (S.lon - lo) * c, u = (x * ex + y * ey) / ALONG, v = y * ex - x * ey; if (u < 1 && u > -1 && v < FAR + OFF && v > -FAR - OFF) N.push({ v, w: 1 - u * u, S }); }      // v: km to the left of the line
    const b = split(N); if (!b) continue; const { d, left } = b;
    // Another front between the line and the dry air? Then the airports on this side of it tell whether it is dry here too, or only behind the front.
    let l = -Infinity, r = Infinity; for (const F of fronts) for (let j = 1, u0, v0; j <= F.length; j++) { const y = (F[j - 1][0] - la) * KM, x = (F[j - 1][1] - lo) * c, u = x * ex + y * ey, v = y * ex - x * ey; if (j > 1 && u0 * u < 0) { const w = v0 - u0 * (v - v0) / (u - u0); if (w < 0) l = Math.max(l, w - BEHIND); else r = Math.min(r, w + BEHIND); } u0 = u; v0 = v; }
    const M = [0, 0, 0, 0, 0, 0], D = [0, 0, 0, 0, 0, 0], E = [0, 0, 0, 0, 0, 0];      // weights and sums of the moist side, the dry side, the dry side up to the next front: dew point; temperature; wind from the south
    const add = (Z, g, S) => { Z[0] += g; Z[1] += g * S.td; if (S.t !== null) { Z[2] += g; Z[3] += g * S.t; } if (S.y !== null) { Z[4] += g; Z[5] += g * S.y; } };
    for (const z of N) { const g = pull(z, Math.abs(z.v - d)); if (!g) continue; if (z.v > d === left) add(M, g, z.S); else { add(D, g, z.S); if (z.v > l && z.v < r) add(E, g, z.S); } }
    const X = E[0] >= .3 ? E : D; Object.assign(o, { left, off: left ? d : -d, m: M[1] / M[0], d: X[1] / X[0], warm: M[2] && X[2] ? X[3] / X[2] - M[3] / M[2] : 0, south: M[4] ? M[5] / M[4] : 0 });
  }
  return { s, len, out };
}
// The odds (logarithm) that such a place belongs to a dryline
const traits = o => ({ step: Math.min(22, o.m - o.d), low: Math.max(0, 50 - o.m) + Math.max(0, 46 - o.m), south: clip(o.south, -5, 15), jump: Math.max(0, -o.warm - 10) });
const odds = o => { const t = traits(o); let z = FIT.base; for (const k in t) z += FIT[k] * t[k]; return clip(z, -SURE, SURE); };

// line: [[lat, lon], ...] of one trough line; stations: [{ lat, lon, t, td, dir, kt }] in °F and knots, any of them null; fronts, if known: the other lines of the same analysis, each [[lat, lon], ...].
// Gives the pieces of the line, in order and together the whole of it: { dry, pts, moist: 'left' or 'right' of the way the points go, td: [moist side, dry side], the mean of the whole piece, spots: [[lat, lon, moist side, dry side], …] along it }. moist and td are null where no airport is near.
export function drylines(line, stations, fronts) {
  const P = line.filter((p, i) => !i || p[0] !== line[i - 1][0] || p[1] !== line[i - 1][1]), none = [{ dry: false, pts: P, moist: null, td: null }];
  if (P.length < 2 || !P.some((p, i) => i && Math.max(p[0], P[i - 1][0]) > SOUTH && Math.min(p[0], P[i - 1][0]) < NORTH && Math.max(p[1], P[i - 1][1]) > WEST && Math.min(p[1], P[i - 1][1]) < EAST)) return none;
  const { s, len, out } = probe(P, stations || [], fronts || []), n = out.length, C = CHANGE;
  // The likeliest course along the line: 0 no dryline, 1 with the moist air to the left, 2 to the right. A change costs, so that it does not turn to and fro.
  let cost = [0, C / 2, C / 2]; const from = [];
  for (const o of out) { const z = o.m === null ? -BLIND : odds(o), gain = [0, o.m === null || o.left ? z : -SURE, o.m === null || !o.left ? z : -SURE], F = [], next = []; for (let k = 0; k < 3; k++) { let b = 0, v = Infinity; for (let j = 0; j < 3; j++) { const w = cost[j] + (j === k ? 0 : j && k ? 2 * C : C); if (w < v) { v = w; b = j; } } F.push(b); next.push(v - gain[k]); } from.push(F); cost = next; }
  let k = cost.indexOf(Math.min(cost[0], cost[1] + C / 2, cost[2] + C / 2)); if (k < 0) k = cost[1] < cost[2] ? 1 : 2; const way = []; for (let i = n - 1; i >= 0; i--) { way[i] = k; k = from[i][k]; }
  const R = []; for (let i = 0; i < n; i++) { const r = R[R.length - 1]; if (r && r.k === way[i]) r.b = i + 1; else R.push({ k: way[i], a: i, b: i + 1 }); }
  return R.map(({ k, a, b }) => {
    const x0 = a * len, x1 = b * len, pts = [a ? at(P, s, x0) : P[0]]; for (let i = 0; i < P.length; i++) if (s[i] > x0 + .01 && s[i] < x1 - .01) pts.push(P[i]); pts.push(b < n ? at(P, s, x1) : P[P.length - 1]);
    const O = out.slice(a, b).filter(o => o.m !== null), left = k ? k === 1 : O.filter(o => o.left).length * 2 >= O.length, Q = O.filter(o => o.left === left), mean = q => Math.round(Q.reduce((x, o) => x + o[q], 0) / Q.length);
    return { dry: k > 0, pts, moist: k || O.length ? left ? 'left' : 'right' : null, td: Q.length ? [mean('m'), mean('d')] : null, spots: Q.map(o => [o.la, o.lo, Math.round(o.m), Math.round(o.d)]) };
  });
}

// The same pieces as parts of the curve: [{ dry, moist, td, a, b }], a and b as in the u of curve(). null: nothing of it is a dryline
export function pieces(line, stations, fronts) {
  const R = drylines(line, stations, fronts); if (!R.some(r => r.dry)) return null; const s = lengths(line), u = x => { let i = 1; while (i < s.length - 1 && s[i] < x) i++; return i - 1 + clip((x - s[i - 1]) / (s[i] - s[i - 1] || 1), 0, 1); }; let x = 0;
  return R.map((r, i) => { const a = u(x); x += lengths(r.pts).pop(); return { dry: r.dry, moist: r.moist, td: r.td, spots: r.spots, a, b: i < R.length - 1 ? u(x) : line.length - 1 }; });
}
// The airports whose reports the rule needs: those within REACH of a trough where a dryline can be. places: [{ id, lat, lon }]
export function around(lines, places) {
  const Q = []; for (const l of lines) if (l.k === 'trough') { const s = lengths(l.p), n = Math.max(1, Math.ceil(s[s.length - 1] / 40)); for (let i = 0; i <= n; i++) { const q = at(l.p, s, i * s[s.length - 1] / n); if (q[0] >= SOUTH && q[0] <= NORTH && q[1] >= WEST && q[1] <= east(q[0])) Q.push(q); } }
  return Q.length ? places.filter(p => Q.some(q => { const y = (p.lat - q[0]) * KM, x = (p.lon - q[1]) * Math.cos(q[0] * RAD) * KM; return x * x + y * y < REACH * REACH; })) : [];
}
// The table of the airports, as the rule wants it: of each the report closest to the time t, with a dew point if there is one. places: Map, id -> { lat, lon }
export function weather(rows, t, places) {
  const best = new Map(), num = x => x === '' || x === undefined || isNaN(x) ? null : +x; for (const r of rows) { const id = r.station, p = places.get(id) || places.get('K' + id), off = Math.abs(Date.parse(String(r.valid).replace(' ', 'T') + 'Z') - t), o = best.get(id), none = num(r.dwpf) === null; if (!p || !(off < 1.2 * HOUR) || o && (o.none < none || o.none === none && o.off <= off)) continue; best.set(id, { off, none, lat: p.lat, lon: p.lon, t: num(r.tmpf), td: num(r.dwpf), dir: num(r.drct), kt: num(r.sknt) }); }
  return [...best.values()];
}
