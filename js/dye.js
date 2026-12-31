// What the see-through storm of the 3D view shows, and how. The worker hands over a block of values (block() in storm3.js), and scene3.js sends rays through it. Here is what lies in between: which values are let
// through (the gate), and the table that says for every piece of a ray what it adds. Each value has the color that the map gives it. The stronger or stranger it is, the more it takes away from what lies behind it.
import { lut, table, N, unit, conv, unconv } from './palettes.js';

export const SIZE = 256, STEP = .6, BINS = 72;                    // values to a side of the table; km between two looks of a ray, if a measurement has no step of its own; columns of the little graph over the gate
export const ECHO = [12, 92];
const [NONE, ALL] = ECHO, clamp = (x, a, b) => x < a ? a : x > b ? b : x;      // the echo in the block, as in storm3.js: the byte 0 stands for -12 dBZ and 255 for 92 more
// lo, hi, none, low, both, steep: for the worker, see block() there. dull, keen: from which value on it gets more solid and up to which, thin, thick: how much it takes away there, per km. self: up to which depends on the storm.
// step: km between two looks of a ray. Debris can be hardly wider than one place of the block, so there it looks more often.
// front: how much of it stands before the cut: 1 all of it, as for things that fill little of the storm. A part of it, for what fills it all, or one would not see the cut. 2: all but the thin haze, or a debris ball right at the cut would
// drown in the rain around it (HAZE in scene3.js).
// span: from where to where the gate can be moved, and in which steps, in the units on screen (mph has some more). gate: how it stands to begin with. least: only in echo of so many dBZ. ways: the two directions
export const KIND = {
  REF: { lo: -12, hi: 80, none: -12, steep: 3, front: .2, dull: 10, keen: 60, thin: .0125, thick: 1, span: [-10, 80, 1], gate: [10, 80] },
  VEL: { lo: -75, hi: 75, none: 0, both: true, steep: 3, front: .2, dull: 6, keen: 45, self: true, thin: .012, thick: 1.6, span: [0, 145, 5], gate: [20, 145], least: 15, ways: ['Both', 'Toward the radar', 'Away from it'] },
  ROT: { lo: -25, hi: 25, none: 0, both: true, steep: 1.5, front: 1, dull: 3, keen: 11, thin: .04, thick: 4, span: [0, 25, 1], gate: [4, 25], least: 25, ways: ['Both', 'Counterclockwise', 'Clockwise'] },
  CC: { lo: .2, hi: 1.06, none: 1, low: true, steep: .03, step: .4, front: 2, dull: .96, keen: .8, thin: .06, thick: 6, span: [.2, 1.05, .01], gate: [.2, 1.05], least: 30 },
  ZDR: { lo: -4, hi: 8, none: 0, steep: .5, front: .2, dull: .5, keen: 5, thin: .025, thick: 1.6, span: [-4, 8, .25], gate: [1, 8], least: 25 },
  SW: { lo: 0, hi: 20, none: 0, steep: 1, front: .2, dull: 3, keen: 14, thin: .02, thick: 1.6, span: [0, 38, 1], gate: [8, 38], least: 25 },
};
KIND.SRV = KIND.VEL;
export const before = (id, g) => g && typeof g.front === 'number' ? g.front : KIND[id].front;
const mph = id => table(id).wind && unit(id) === 'mph';
export const span = id => { const [a, b, s] = KIND[id].span; return mph(id) ? [a, Math.ceil(b * 1.151 / s) * s, s] : [a, b, s]; };
// The gate as it is set (g: what is saved for this measurement, or nothing yet), in the units of the values. An end of the slider lets through all that lies beyond it.
export const usual = id => KIND[id].gate.map((v, i) => { const [a, b, s] = span(id); return i && v === KIND[id].span[1] ? b : mph(id) ? clamp(Math.round(v * 1.151 / s) * s, a, b) : v; }).map(v => unconv(id, v));
export function gate(id, g = {}) {
  const [a, b] = span(id), [f, t] = g.at || usual(id), x = conv(id, f), y = conv(id, t), e = 1e-6; return { from: x <= a + e ? -1e9 : f, to: y >= b - e ? 1e9 : t, way: KIND[id].ways ? g.way || 0 : 0, least: KIND[id].least === undefined ? -1e9 : (g.least ?? KIND[id].least) <= -10 ? -1e9 : g.least ?? KIND[id].least };
}
export const passes = (id, G, v) => { const x = KIND[id].both ? Math.abs(v) : v; return x >= G.from && x <= G.to && !(G.way && (id === 'ROT' ? v * G.way < 0 : v * G.way > 0)); };      // way 1: toward the radar, or counterclockwise. -1: the other one
// How much a value takes away per km. much: 0 to 1, as the slider stands. In its middle it is a cloud to look into, at the end a solid body.
export function dense(id, v, much = .5, keen = KIND[id].keen) {
  const k = KIND[id], x = k.both ? Math.abs(v) : v, g = clamp((x - k.dull) / (keen - k.dull), 0, 1); return k.thin * (k.thick / k.thin) ** g * 2 ** ((much - .5) * 9) + 5 * Math.max(0, much * 2 - 1) ** 3;
}

// The table: for the values at the two ends of a step what it adds, r, g, b and how much it covers. Between the two the value goes in a straight line, and the sums along that line come from running totals.
export const step = id => KIND[id].step || STEP;
export function dye(id, G, much, keen) {
  const far = step(id), k = KIND[id], p = table(id), L = lut(id), o = new Float32Array(SIZE * SIZE * 4), T = new Float64Array(SIZE + 1), K = new Float64Array(SIZE * 3 + 3);
  for (let i = 0; i < SIZE; i++) { const v = k.lo + i / (SIZE - 1) * (k.hi - k.lo), q = clamp(Math.floor((v - p.min) / (p.max - p.min) * N), 0, N - 1) * 4, s = passes(id, G, v) ? dense(id, v, much, keen) : 0; T[i + 1] = T[i] + s; for (let c = 0; c < 3; c++) K[i * 3 + 3 + c] = K[i * 3 + c] + s * L[q + c] / 255; }
  for (let a = 0; a < SIZE; a++) for (let b = a; b < SIZE; b++) {
    const t = T[b + 1] - T[a]; if (!(t > 0)) continue; const q = (b * SIZE + a) * 4, w = (a * SIZE + b) * 4, m = 1 - Math.exp(-t / (b - a + 1) * far); for (let c = 0; c < 3; c++) o[q + c] = o[w + c] = (K[b * 3 + 3 + c] - K[a * 3 + c]) / t; o[q + 3] = o[w + 3] = m;
  }
  return o;
}

// One walk through the block, for the places where the echo is strong enough: how often each of the 256 bytes occurs there, and from where to where. With that every other gate is known at once, while a finger still moves it.
export function survey({ data, n, nz }, least) {
  const many = new Float64Array(256), B = new Int16Array(256 * 6), e = least < -1e8 ? -1 : (least + NONE) / ALL * 255; for (let i = 0; i < 256; i++) { B[i * 6] = B[i * 6 + 1] = B[i * 6 + 2] = 999; B[i * 6 + 3] = B[i * 6 + 4] = B[i * 6 + 5] = -1; }
  for (let z = 0, c = 0; z < nz; z++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++, c += 4) {
    const s = data[c + 1]; if (!s || data[c + 2] * 255 < e * s) continue; const v = s === 255 ? data[c] : Math.min(255, Math.round(data[c] * 255 / s)), q = v * 6; many[v] += s; if (i < B[q]) B[q] = i; if (j < B[q + 1]) B[q + 1] = j; if (z < B[q + 2]) B[q + 2] = z; if (i > B[q + 3]) B[q + 3] = i; if (j > B[q + 4]) B[q + 4] = j; if (z > B[q + 5]) B[q + 5] = z;
  }
  return { many, B };
}
// Where in the block the gate lets anything through: [from, to] in km east, north and up, null for nothing at all
export function room({ n, nz, cell, rise }, { B }, id, G) {
  const k = KIND[id], lo = [999, 999, 999], hi = [-1, -1, -1]; for (let i = 0; i < 256; i++) if (B[i * 6 + 3] >= 0 && passes(id, G, k.lo + i / 255 * (k.hi - k.lo))) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], B[i * 6 + d]); hi[d] = Math.max(hi[d], B[i * 6 + 3 + d]); }
  if (hi[0] < 0) return null; const H = (n - 1) / 2 * cell, x = i => clamp(i, 0, n - 1) * cell - H; return [[x(lo[0] - 1), -x(hi[1] + 1), Math.max(0, lo[2] - 1) * rise], [x(hi[0] + 1), -x(lo[1] - 1), Math.min(nz - 1, hi[2] + 1) * rise]];
}
// How often each value occurs, for the graph over the gate: BINS columns from 0 to 1, along the way that the gate can be moved. A column takes in two, three or four of the 256 values, so what counts is their mean. The square root of
// it, or the rare ones, which are the ones that matter, would hardly show.
export function graph({ many }, id) {
  const k = KIND[id], [a, b] = span(id).map(v => unconv(id, v)), H = new Float32Array(BINS), C = new Uint8Array(BINS); for (let i = 0; i < 256; i++) { const v = k.lo + i / 255 * (k.hi - k.lo), x = clamp(Math.floor(((k.both ? Math.abs(v) : v) - a) / (b - a) * BINS), 0, BINS - 1); H[x] += many[i]; C[x]++; } for (let x = 0; x < BINS; x++) H[x] /= C[x] || 1;
  const m = Math.max(...H) || 1; return H.map(v => Math.sqrt(v / m));
}
// How fast the fast air of this storm is: 99 of 100 places in echo are slower. One storm blows much harder than the next, and that is where its wind is as solid as it gets. null: not enough echo to tell
export function fast({ data }, id) {
  const k = KIND[id], H = new Uint32Array(256), e = (20 + NONE) / ALL * 255; let m = 0; for (let c = 0; c < data.length; c += 4) if (data[c + 1] === 255 && data[c + 2] >= e) { H[Math.min(255, Math.round(Math.abs(k.lo + data[c] / 255 * (k.hi - k.lo)) / k.hi * 255))]++; m++; }
  if (m < 1500) return null; let i = 255, s = 0; while (i > 0 && (s += H[i]) < m * .01) i--; return clamp(i / 255 * k.hi, 18, 60);
}
// The gate in words: "over 40 dBZ", "0.80 to 0.93". none of it is closed: ''. side: the direction, where only one of the two is shown
export const side = (id, G) => G.way ? ', only ' + KIND[id].ways[G.way > 0 ? 1 : 2].toLowerCase() : '';
export function words(id, G) {
  const u = id === 'ROT' ? ' on the scale' : unit(id) && ' ' + unit(id), say = v => { const x = conv(id, v); return (id === 'CC' ? x.toFixed(2) : String(id === 'ZDR' ? Math.round(x * 100) / 100 : Math.round(x))).replace('-', '−'); }, a = G.from > -1e8, b = G.to < 1e8;
  return a && b ? `${say(G.from)} to ${say(G.to)}${u}` : a ? `over ${say(G.from)}${u}` : b ? `under ${say(G.to)}${u}` : '';
}
