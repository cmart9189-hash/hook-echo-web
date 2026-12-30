// The map on the floor of the view in three dimensions (storm3d.js): borders and roads around a storm, straight from the tiles of the offline map, and the towns.
// The map library can read those tiles as well, but it only has the ones in sight and keeps them to itself.
import { RAD, RE } from './geo.js';
import { ctx } from './app.js';

const Z = 8, kept = new Map();                                     // the finest zoom of that map
const LOOK = [                                                    // layer, which of its lines, color, width, and that of the dark edge below (in 21sts of a km)
  ['county', null, '#ffffff', 2.2, 0, .34], ['road', 3, '#7f8a86', 2, 0, .6], ['road', 2, '#a99a78', 3.2, 0, .8], ['road', 1, '#d9b978', 4.6, 8.5, .95], ['state', null, '#dfe8e6', 4.4, 8, .9], ['natl', null, '#dfe8e6', 5, 9, .9],
];

// ---- a little reader for vector tiles ----
const num = c => { let r = 0, m = 1, x; do { x = c.b[c.p++]; r += (x & 127) * m; m *= 128; } while (x > 127); return r; }, zig = n => n % 2 ? -(n + 1) / 2 : n / 2, text = new TextDecoder();
function fields(b, from, to, f) { const c = { b, p: from }; while (c.p < to) { const t = num(c), w = t % 8, n = (t - w) / 8; if (w === 0) f(n, num(c)); else if (w === 2) { const l = num(c), a = c.p; c.p += l; f(n, a, c.p); } else c.p += w === 5 ? 4 : 8; } }
function lines(b, a, e) {                                         // of one feature: a list of lines, each x, y, x, y ...
  const c = { b, p: a }, L = []; let x = 0, y = 0, l = null; while (c.p < e) { const t = num(c), k = t % 8, n = (t - k) / 8; if (k === 7) { if (l) l.push(l[0], l[1]); continue; } for (let i = 0; i < n; i++) { x += zig(num(c)); y += zig(num(c)); if (k === 1) L.push(l = []); l.push(x, y); } } return L;
}
export function read(buf, want) {
  const b = new Uint8Array(buf), out = {}; fields(b, 0, b.length, (n, a, e) => {
    if (n !== 3) return; let name = '', size = 4096; const F = [], K = [], V = []; fields(b, a, e, (n, p, q) => { if (n === 1) name = text.decode(b.subarray(p, q)); if (n === 2) F.push([p, q]); if (n === 3) K.push(text.decode(b.subarray(p, q))); if (n === 4) { let v = null; fields(b, p, q, (n, x) => { if (n > 3) v = n === 6 ? zig(x) : x; }); V.push(v); } if (n === 5) size = p; });
    if (!want.includes(name)) return; const r = K.indexOf('r'); out[name] = F.map(([p, q]) => { let rank = null, L = []; fields(b, p, q, (n, x, y) => { if (n === 2 && r >= 0) { const c = { b, p: x }; while (c.p < y) { const k = num(c), v = num(c); if (k === r) rank = V[v]; } } if (n === 4) L = lines(b, x, y); }); return { rank, L: L.map(l => l.map(v => v / size)) }; });
  }); return out;
}

const tile = (x, y) => { const k = x + '/' + y; if (!kept.has(k)) { if (kept.size > 24) kept.delete(kept.keys().next().value); kept.set(k, Promise.resolve(ctx.tile(0, Z, x, y)).then(b => read(b, LOOK.map(l => l[0]))).catch(() => { kept.delete(k); return {}; })); } return kept.get(k); };

// Where a place is in the box around Q (storm3.js), in km east and north of its middle, and back
export const spot = (Q, lat, lon) => { const c = 2 * Math.PI * RE * Math.cos(Q.lat * RAD) / 1000, m = l => Math.asinh(Math.tan(l * RAD)) / 2 / Math.PI; return [(lon - Q.lon) / 360 * c, (m(lat) - m(Q.lat)) * c]; };
export const place = (Q, x, y) => { const c = 2 * Math.PI * RE * Math.cos(Q.lat * RAD) / 1000, m = Math.asinh(Math.tan(Q.lat * RAD)) / 2 / Math.PI + y / c; return { lat: Math.atan(Math.sinh(m * 2 * Math.PI)) / RAD, lon: Q.lon + x / c * 360 }; };

// The picture of the land around Q, half km from its middle to the edge, size px wide. It is empty where the offline map has nothing, which is outside the United States.
export async function ground(Q, half, size, canvas) {
  canvas = canvas || document.createElement('canvas'); const n = 2 ** Z, c = 2 * Math.PI * RE * Math.cos(Q.lat * RAD) / 1000, X = (Q.lon + 180) / 360, Y = .5 - Math.asinh(Math.tan(Q.lat * RAD)) / 2 / Math.PI, h = half / c, SIZE = canvas.width = canvas.height = size, px = size / 2 / half / 21, T = []; for (let y = Math.floor((Y - h) * n); y <= Math.floor((Y + h) * n); y++) for (let x = Math.floor((X - h) * n); x <= Math.floor((X + h) * n); x++) T.push([x, y, tile(x, y)]);
  const D = await Promise.all(T.map(async ([x, y, t]) => [x, y, await t])), g = canvas.getContext('2d'), k = SIZE / 2 / h / n; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, SIZE, SIZE); g.lineJoin = 'round'; g.lineCap = 'round';
  for (const [layer, rank, color, line, edge, a] of LOOK) {
    const P = new Path2D(); let any = false; for (const [x, y, t] of D) { const ox = (x - X * n) * k + SIZE / 2, oy = (y - Y * n) * k + SIZE / 2; for (const f of t[layer] || []) if (rank === null || (rank > 2 ? f.rank > 2 : f.rank === rank)) for (const l of f.L) { any = true; for (let i = 0; i < l.length; i += 2) P[i ? 'lineTo' : 'moveTo'](ox + l[i] * k, oy + l[i + 1] * k); } }
    if (!any) continue; if (edge) { g.globalAlpha = .55; g.strokeStyle = '#0a1011'; g.lineWidth = edge * px; g.stroke(P); } g.globalAlpha = a; g.strokeStyle = color; g.lineWidth = line * px; g.stroke(P);
  } g.globalAlpha = 1; return canvas;
}
// The biggest towns in the box, not too close to each other: [{ n, x, y }]
export function towns(Q, most = 9) {
  const L = []; for (const [n, , lon, lat, pop] of ctx.towns || []) { if (Math.abs(lat - Q.lat) > .4 || Math.abs(lon - Q.lon) > .6) continue; const [x, y] = spot(Q, lat, lon); if (Math.abs(x) < Q.half - 1 && Math.abs(y) < Q.half - 1) L.push({ n, x, y, pop }); }
  const out = []; for (const t of L.sort((a, b) => b.pop - a.pop)) if (out.length < most && out.every(o => Math.hypot(o.x - t.x, o.y - t.y) > 4)) out.push(t); return out;
}
