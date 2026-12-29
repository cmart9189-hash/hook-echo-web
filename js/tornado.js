// Looks for tornadoes in one radar scan. First it finds every spot where the wind turns tightly: toward the radar on one side, away from it right beside. Then it measures
// each spot, 40 numbers in all: how fast and how tight it turns, how deep it is, the echo around it, and whether something that is not rain flies there, which makes the
// correlation coefficient drop (debris). Then it judges them: a small neural network looks at the numbers and at a little picture of the spot, and a forest of decision trees at the numbers.
// Both have learned from scans of past storms, with and without a tornado (tools/tornado/). What they have learned is in tornado-net.js.
// Runs in the radar worker after level2.js, and in Node for the training and the tests.
(function (root) {
  'use strict';
  const RAD = Math.PI / 180, KA = 6371008.8 * 4 / 3, NEAR = 5e3, FAR = 16e4, MOST = 40, SEED = 4.5;      // SEED: the turning from which a spot is looked at, in 1e-3/s
  const NAMES = ['range', 'height', 'width', 'nyq', 'tight', 'broad', 'gate', 'apart', 'depth', 'peak', 'rot1', 'rot3', 'div1', 'div3', 'rough', 'inn', 'out', 'even', 'spread', 'sw1', 'sw3', 'valid', 'tear',
    'z1', 'zmax', 'z10', 'f40', 'f20', 'edge', 'cc1', 'ccmin', 'ccbg', 'a80', 'a90', 'zdeb', 'zdrdeb', 'zdrbg', 'off', 'seeds', 'rank'];
  const val = (M, i) => { const x = M.data[i]; return x > 1 ? (x - M.offset) / M.scale : NaN; };

  // Every gate of M within R metres of a place: fn(index, distance across, distance along, range).
  function around(M, n, r, az, R, fn) {
    const g0 = Math.max(0, Math.ceil((r - R - M.r0) / M.dr)), g1 = Math.min(M.ng - 1, Math.floor((r + R - M.r0) / M.dr)), step = 2 * Math.PI / n, mid = az / step - .5;
    for (let g = g0; g <= g1; g++) {
      const q = M.r0 + g * M.dr, y = q - r, w = Math.sqrt(R * R - y * y), k = Math.min(n / 4, w / (q * step)), a0 = Math.ceil(mid - k), a1 = Math.floor(mid + k);
      for (let a = a0; a <= a1; a++) fn(((a % n) + n) % n * M.ng + g, (a - mid) * step * q, y, q);
    }
  }
  // The plane that fits the wind best: [mean, change across, change along, how far it is off], or null with too few gates.
  function plane(P) {
    const n = P.length / 3; if (n < 6) return null; let sx = 0, sy = 0, sv = 0; for (let i = 0; i < P.length; i += 3) { sx += P[i]; sy += P[i + 1]; sv += P[i + 2]; } sx /= n; sy /= n; sv /= n;
    let xx = 0, yy = 0, xy = 0, xv = 0, yv = 0, vv = 0; for (let i = 0; i < P.length; i += 3) { const x = P[i] - sx, y = P[i + 1] - sy, v = P[i + 2] - sv; xx += x * x; yy += y * y; xy += x * y; xv += x * v; yv += y * v; vv += v * v; }
    const d = xx * yy - xy * xy; if (!(d > 1e-6 * xx * yy) || !d) return null; const b = (xv * yy - yv * xy) / d, c = (yv * xx - xv * xy) / d; return [sv, b, c, Math.sqrt(Math.max(0, vv - b * xv - c * yv) / n)];
  }

  // in: { n, nyq, elev, V (unfolded), ROT, SW, REF, refN, RHO, ZDR, ccN }, the last four from the long-range cut of the same tilt. RHO and ZDR are missing before about 2012.
  // out: [{ r, az, x: the numbers, d: { what they say, for people } }], the strongest first
  function find(S) {
    const { n, V, ROT } = S, step = 2 * Math.PI / n, g0 = Math.max(0, Math.ceil((NEAR - V.r0) / V.dr)), g1 = Math.min(ROT.ng, Math.floor((FAR - V.r0) / V.dr)), thr = ROT.offset + SEED * ROT.scale, seeds = [];
    for (let a = 0; a < n; a++) for (let g = g0, i = a * ROT.ng + g0; g < g1; g++, i++) {
      const v = ROT.data[i]; if (v < thr) continue; const up = (a + 1) % n * ROT.ng + g, dn = (a + n - 1) % n * ROT.ng + g;
      if (ROT.data[i - 1] > v || ROT.data[i + 1] > v || ROT.data[up] > v || ROT.data[dn] > v) continue; seeds.push([v, a, g]);      // the highest of its neighbours
    }
    seeds.sort((a, b) => b[0] - a[0]); const spots = [];
    for (const [v, a, g] of seeds) {
      const r = V.r0 + g * V.dr, az = (a + .5) * step; if (spots.length >= MOST * 3) break;
      if (spots.some(o => { const d = Math.abs(az - o.az), t = Math.min(d, 2 * Math.PI - d) * r; return t * t + (r - o.r) ** 2 < 25e5; })) continue; spots.push({ r, az, a, g, v });
    }
    const L = spots.map(p => couplet(S, p)).filter(Boolean); for (const c of L) c.sum = c.tight * c.peak * Math.sqrt(Math.max(1, echo(S, c))); L.sort((a, b) => b.sum - a.sum); const out = [];
    for (const c of L) { if (out.length >= MOST) break; if (!out.some(o => { const d = Math.abs(c.az - o.az), t = Math.min(d, 2 * Math.PI - d) * c.r; return t * t + (c.r - o.r) ** 2 < 9e6; })) out.push(c); }      // 3 km apart, so each vortex counts once
    out.forEach((c, i) => { measure(S, c, out.length, i); }); return out;
  }

  // The strongest pair of winds on both sides of a spot, taken over three gates in a row so that a single bad one does not count.
  function couplet(S, p) {
    const { n, V } = S, step = 2 * Math.PI / n, K = Math.min(60, Math.ceil(5200 / (p.r * step))), G = Math.max(1, Math.round(1500 / V.dr)), W = 2 * K + 1, H = 2 * G + 3, v = new Float32Array(W * H);
    for (let i = 0; i < W; i++) { const row = ((p.a - K + i) % n + n) % n * V.ng; for (let j = 0; j < H; j++) { const g = p.g - G - 1 + j; v[j * W + i] = g < 0 || g >= V.ng ? NaN : val(V, row + g); } }
    const mid = (j, i) => { const a = v[(j - 1) * W + i], b = v[j * W + i], c = v[(j + 1) * W + i]; if (a !== a) return b !== b ? c : c !== c ? b : (b + c) / 2; if (b !== b) return c !== c ? a : (a + c) / 2; if (c !== c) return (a + b) / 2; return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)); };
    const cell = p.r * step, near = Math.max(1, Math.floor(1700 / cell)), wide = Math.max(2, Math.floor(5000 / cell)), T = new Float32Array(H).fill(NaN), at = [], m = new Float32Array(W); let best = null, broad = 0, gate = 0;
    for (let j = 1; j < H - 1; j++) {
      for (let i = 0; i < W; i++) m[i] = mid(j, i); let t = 0, ti = 0, tk = 0;
      for (let i = 0; i < W - 1; i++) if (m[i] === m[i]) for (let k = 1; k <= wide && i + k < W; k++) {
        const d = m[i + k] - m[i]; if (d !== d) continue; const off = Math.abs(i + k / 2 - K) * cell; if (off > 2600) continue;
        if (k <= near && d > t && off < 1500) { t = d; ti = i; tk = k; } if (d > broad) broad = d; if (k === 1 && off < 1500 && d > gate) gate = d;
      }
      T[j] = t; at[j] = [ti, tk]; if (!best || t > best.t) best = { t, j, i: ti, k: tk };
    }
    if (!best || best.t < 8) return null; let deep = 1; for (let j = best.j + 1; j < H - 1 && T[j] > best.t / 2; j++) deep++; for (let j = best.j - 1; j > 0 && T[j] > best.t / 2; j--) deep++;
    const r = V.r0 + (p.g - G - 1 + best.j) * V.dr, az = ((p.a - K + best.i + best.k / 2 + .5) * step + 2 * Math.PI) % (2 * Math.PI);
    return { r, az, tight: best.t, broad, gate, apart: best.k * cell, depth: deep * V.dr, peak: (p.v - S.ROT.offset) / S.ROT.scale };
  }

  function echo(S, c) { let z = 0; if (S.REF) around(S.REF, S.refN || S.n, c.r, c.az, 2500, i => { const v = val(S.REF, i); if (v > z) z = v; }); return z; }      // the strongest echo there

  function measure(S, c, seeds, rank) {
    const { n, V, SW, REF, RHO, ZDR } = S, { r, az } = c, e = S.elev * RAD, height = Math.sqrt(r * r + KA * KA + 2 * r * KA * Math.sin(e)) - KA, nr = S.refN || n, nc = S.ccN || nr;
    const P1 = [], P3 = [], ring = [], cell = r * 2 * Math.PI / n, R1 = Math.max(1e3, 2.2 * cell), mean = L => L.length ? L.reduce((a, b) => a + b, 0) / L.length : NaN, pick = (L, q) => L.length ? L.sort((a, b) => a - b)[Math.min(L.length - 1, L.length * q | 0)] : NaN;
    let all = 0, have = 0, pairs = 0, torn = 0;
    around(V, n, r, az, 1e4, (i, x, y) => {
      const d = x * x + y * y, v = val(V, i); if (d < 9e6) { all++; if (v === v) have++; } if (v !== v) return;
      if (d < R1 * R1) P1.push(x / 1e3, y / 1e3, v); if (d < 9e6) P3.push(x / 1e3, y / 1e3, v); if (d > 16e6) ring.push(v);
      if (d < 16e6) { const u = val(V, i + 1); if (u === u) { pairs++; if (Math.abs(u - v) > Math.max(20, 1.3 * S.nyq)) torn++; } }
    });
    const a = plane(P1), b = plane(P3), base = ring.length > 30 ? pick(ring, .5) : b ? b[0] : 0, spread = ring.length > 30 ? pick(ring, .9) - pick(ring, .1) : NaN; let lo = Infinity, hi = -Infinity; const near = []; for (let i = 0; i < P3.length; i += 3) if (P3[i] ** 2 + P3[i + 1] ** 2 < 6.25) near.push(P3[i + 2]);
    if (near.length > 8) { lo = pick(near, .05); hi = pick(near, .95); } const inn = lo < 1e9 ? base - lo : NaN, out = hi > -1e9 ? hi - base : NaN, even = Math.min(inn, out) / Math.max(inn, out, 1);
    const s1 = [], s3 = []; if (SW) around(SW, n, r, az, 3e3, (i, x, y) => { const v = val(SW, i); if (v === v) (x * x + y * y < 225e4 ? s1 : s3).push(v); });

    let zn = 0, zs = 0, zmax = NaN, A = 0, zs10 = 0, a40 = 0, a20 = 0, mx = 0, my = 0, mw = 0;
    if (REF) around(REF, nr, r, az, 1e4, (i, x, y, q) => {
      const z = val(REF, i), d = x * x + y * y, w = q; A += w; if (z !== z) return; if (d < 1e6) { zn++; zs += z; } if (d < 625e4 && !(z <= zmax)) zmax = z; if (z > 0) zs10 += z * w; if (z >= 40) a40 += w; if (z >= 20) { a20 += w; const p = (z - 20) * w; mx += x * p; my += y * p; mw += p; }
    });
    // what is not rain or hail: a low correlation where the echo is still strong
    const X = {}; if (RHO && REF) {
      const c1 = [], bg = [], dbg = [], deb = [], same = RHO.dr === REF.dr && RHO.r0 === REF.r0 && nc === nr, zat = (i, q) => { if (same) { const g = i % RHO.ng; return g < REF.ng ? val(REF, (i / RHO.ng | 0) * REF.ng + g) : NaN; } const g = Math.round((q - REF.r0) / REF.dr); return g < 0 || g >= REF.ng ? NaN : val(REF, Math.floor(((i / RHO.ng | 0) + .5) * nr / nc) * REF.ng + g); };
      const dat = (i, q) => { if (!ZDR) return NaN; const g = ZDR.dr === RHO.dr && ZDR.r0 === RHO.r0 ? i % RHO.ng : Math.round((q - ZDR.r0) / ZDR.dr); return g < 0 || g >= ZDR.ng ? NaN : val(ZDR, (i / RHO.ng | 0) * ZDR.ng + g); };
      let a80 = 0, a90 = 0, dx = 0, dy = 0, dw = 0, zd = 0; const fine = [];
      around(RHO, nc, r, az, 1e4, (i, x, y, q) => {
        const p = val(RHO, i); if (p !== p) return; const z = zat(i, q), d = x * x + y * y; if (!(z >= 20)) return; const w = q * 2 * Math.PI / nc * RHO.dr / 1e6;
        if (d < Math.max(1e6, cell * cell * 2)) c1.push(p); if (d > 16e6) { bg.push(p); const k = dat(i, q); if (k === k) dbg.push(k); }
        if (d < 9e6) { fine.push(x, y, p); if (z >= 30) { if (p < .9) { a90 += w; const k = (.95 - p) * w; dx += x * k; dy += y * k; dw += k; } if (p < .8) a80 += w; if (p < .85) { zd = Math.max(zd, z); const k = dat(i, q); if (k === k) deb.push(k); } } }
      });
      let low = NaN; const R2 = Math.max(75e4, cell * cell * 1.7) ; for (let i = 0; i < fine.length; i += 3) { if (fine[i] ** 2 + fine[i + 1] ** 2 > 625e4) continue; let s = 0, k = 0; for (let j = 0; j < fine.length; j += 3) if ((fine[i] - fine[j]) ** 2 + (fine[i + 1] - fine[j + 1]) ** 2 < R2) { s += fine[j + 2]; k++; } if (k > 3 && !(s / k >= low)) low = s / k; }
      Object.assign(X, { cc1: mean(c1), ccmin: low, ccbg: bg.length > 30 ? pick(bg, .5) : NaN, a80, a90, zdeb: zd || NaN, zdrdeb: deb.length > 2 ? mean(deb) : NaN, zdrbg: dbg.length > 30 ? pick(dbg, .5) : NaN, off: dw ? Math.hypot(dx, dy) / dw / 1e3 : NaN });
    }
    const f = { range: r / 1e3, height: height / 1e3, width: cell / 1e3, nyq: S.nyq, tight: c.tight, broad: c.broad, gate: c.gate, apart: c.apart / 1e3, depth: c.depth / 1e3, peak: c.peak, rot1: a ? a[1] : NaN, rot3: b ? b[1] : NaN, div1: a ? a[2] : NaN, div3: b ? b[2] : NaN, rough: b ? b[3] : NaN, inn, out, even, spread,
      sw1: s1.length > 3 ? pick(s1, .8) : NaN, sw3: s3.length > 5 ? pick(s3, .5) : NaN, valid: all ? have / all : 0, tear: pairs ? torn / pairs : 0, z1: zn ? zs / zn : NaN, zmax, z10: A ? zs10 / A : NaN, f40: A ? a40 / A : NaN, f20: A ? a20 / A : NaN, edge: mw ? Math.hypot(mx, my) / mw / 1e4 : NaN, ...X, seeds, rank };
    c.base = base; c.x = NAMES.map(k => f[k] === undefined || !isFinite(f[k]) ? NaN : f[k]); c.f = f; return c;
  }

  // What find() needs, from the sweeps of the lowest tilt: s has the wind, another one, taken a moment before with longer pulses, the echo and the correlation.
  function scene(L2, sweeps, s) {
    const raw = sweeps.filter(x => x.m.RHO && Math.abs(x.elev - s.elev) < .25).sort((a, b) => Math.abs(a.start - s.start) - Math.abs(b.start - s.start))[0], z = L2.refFor(sweeps, s), long = raw && raw.m.REF ? raw : z, V = L2.unfold(s, true, null), ROT = L2.rotation(s, V, z);
    return { n: s.n, nyq: s.nyq, elev: s.elev, V, ROT, SW: s.m.SW, REF: long && long.m.REF, refN: long && long.n, RHO: raw && raw.m.RHO, ZDR: raw && raw.m.ZDR, ccN: raw && raw.n };
  }

  // What the picture network sees: 32 half-degree rays by 24 quarter-kilometre gates around the spot, five layers of bytes, 0 where nothing was measured.
  const LAY = [['V', 2, 128], ['SW', 12, 1], ['REF', 2.5, 40], ['RHO', 240, 1], ['ZDR', 16, 90]], PA = 32, PG = 24;
  function patch(S, c) {
    const o = new Uint8Array(LAY.length * PA * PG); let k = 0; const base = c.base || 0;
    for (const [m, f, z] of LAY) {
      const M = S[m], n = m === 'V' || m === 'SW' ? S.n : m === 'REF' ? S.refN || S.n : S.ccN || S.n; if (!M) { k += PA * PG; continue; }
      for (let i = 0; i < PA; i++) { const az = c.az / RAD + (i - PA / 2 + .5) * .5, row = (Math.floor(az / 360 * n + 1e-6) % n + n) % n * M.ng; for (let j = 0; j < PG; j++, k++) { const g = Math.round((c.r + (j - PG / 2 + .5) * 250 - M.r0) / M.dr); if (g < 0 || g >= M.ng) continue; const v = val(M, row + g); if (v === v) o[k] = Math.max(1, Math.min(255, Math.round((v - (m === 'V' ? base : 0)) * f + z))); } }
    }
    return o;
  }

  // More numbers for the spots that get a closer look: how large and how round the turning is, the wider whirl around it, what stands beside it, the winds over the ground and how much debris there is. W: its wide picture, see view().
  const MORE = ['apart5', 'meso', 'mesow', 'vin', 'vout', 'fast', 'sector', 'area5', 'area10', 'area15', 'round', 'mean3', 'mean5', 'anti', 'back', 'noise', 'sw95', 'z2', 'vil', 'deb6', 'deb10', 'low6', 'cc70', 'cc10', 'debz', 'debzdr', 'debn', 'debfar'];
  function more(S, c, W) {
    const { n, V, ROT, SW, REF, RHO, ZDR } = S, { r, az } = c, nr = S.refN || n, nc = S.ccN || nr, base = c.base || 0, da = 2 * Math.PI / n, f = {}, tenth = (L, q) => L.sort((a, b) => a - b)[Math.min(L.length - 1, L.length * q | 0)];
    let a5 = 0, a10 = 0, a15 = 0, lo = 0, back = 0, s3 = 0, n3 = 0, s5 = 0, n5 = 0, xx = 0, yy = 0, xy = 0, w = 0, neg = 0;
    around(ROT, n, r, az, 8e3, (i, x, y, q) => {
      const v = val(ROT, i); if (v !== v) return; const d = x * x + y * y, A = q * da * ROT.dr / 1e6; if (d < 9e6) { s3 += v * A; n3 += A; } if (d < 25e6) { s5 += v * A; n5 += A; if (v >= 5) a5 += A; if (v >= 10) a10 += A; if (v >= 15) a15 += A; if (v < lo) lo = v; if (v <= -5) neg += A; } else if (v < back) back = v;
      if (v >= 4) { const k = v * A; xx += x * x * k; yy += y * y * k; xy += x * y * k; w += k; }
    });
    if (w) { const a = xx / w, b = yy / w, g = xy / w, t = Math.sqrt((a - b) ** 2 / 4 + g * g), m = (a + b) / 2; f.round = Math.sqrt(Math.max(0, m - t) / (m + t)); }      // 1: as wide as long, 0: a line
    Object.assign(f, { area5: a5, area10: a10, area15: a15, mean3: n3 ? s3 / n3 : NaN, mean5: n5 ? s5 / n5 : NaN, anti: lo, back, noise: n5 ? neg / n5 : NaN });
    // the winds within 5 km: the two ends, how far apart they are and how they lie to the beam. Of three gates in a row the middle one counts, so a single bad one does not
    const L5 = []; let vin = 0, vout = 0; around(V, n, r, az, 5e3, (i, x, y) => {
      const v = val(V, i); if (v !== v) return; L5.push([v, x, y]); if (x * x + y * y > 625e4) return; const a = val(V, i - 1), b = val(V, i + 1); if (a !== a || b !== b) return; const m = Math.max(Math.min(a, b), Math.min(Math.max(a, b), v)); if (m < vin) vin = m; if (m > vout) vout = m;
    });
    if (L5.length > 20) { L5.sort((a, b) => a[0] - b[0]); const k = Math.max(1, L5.length * .02 | 0), mid = L => L.reduce((a, p) => [a[0] + p[1] / L.length, a[1] + p[2] / L.length], [0, 0]), N = mid(L5.slice(0, k)), X = mid(L5.slice(-k)), lo5 = L5[k - 1][0], hi5 = L5[L5.length - k][0]; f.apart5 = Math.hypot(X[0] - N[0], X[1] - N[1]) / 1e3; f.fast = Math.max(hi5 - base, base - lo5); f.sector = Math.atan2(X[0] - N[0], Math.abs(X[1] - N[1])); f.vin = -vin; f.vout = vout; }
    // the wider whirl, out of the wide picture with its squares of a kilometre: three rows together, up to 10 km from side to side
    { let best = 0, far = NaN; const M = VN / 2, row = new Float32Array(VN); for (let j = M - 4; j < M + 4; j++) { for (let i = 0; i < VN; i++) { let s = 0, k = 0; for (let d = -1; d < 2; d++) { const v = W[(j + d) * VN + i]; if (v) { s += v; k++; } } row[i] = k ? s / k : NaN; } for (let i = 0; i < VN; i++) for (let k = 1; k <= 10 && i + k < VN; k++) { if (Math.abs(i + k / 2 - M + .5) > 4) continue; const d = row[i + k] - row[i]; if (d > best) { best = d; far = k; } } } f.meso = best / 2; f.mesow = far; }
    if (SW) { const L = []; around(SW, n, r, az, 2e3, i => { const v = val(SW, i); if (v === v) L.push(v); }); if (L.length > 4) f.sw95 = tenth(L, .95); }
    let vil = 0, va = 0, z2 = 0, zn = 0; if (REF) around(REF, nr, r, az, 5e3, (i, x, y, q) => { const z = val(REF, i); va += q; if (z !== z) return; vil += q * 10 ** (z * .4 / 7); if (x * x + y * y < 4e6) { z2 += z; zn++; } }); f.vil = va ? Math.log1p(vil / va) : NaN; f.z2 = zn ? z2 / zn : NaN;
    if (RHO && REF) {                                              // debris: a low correlation inside a strong echo, how far it reaches and what it is like
      let d6 = 0, d10 = 0, l6 = 0, c7 = 0, far = 0; const C = [], Z = [], D = []; around(RHO, nc, r, az, 1e4, (i, x, y, q) => {
        const p = val(RHO, i); if (!(p < .9)) return; const g = Math.round((q - REF.r0) / REF.dr); if (g < 0 || g >= REF.ng) return; const z = val(REF, Math.min(nr - 1, Math.floor(((i / RHO.ng | 0) + .5) * nr / nc)) * REF.ng + g); if (!(z >= 30)) return; const A = q * 2 * Math.PI / nc * RHO.dr / 1e6, d = Math.hypot(x, y);
        if (d > 3e3 && d < 6e3) l6 += A; if (p >= .85) return; if (d < 6e3) { C.push(p); Z.push(z); far = Math.max(far, d / 1e3); if (ZDR) { const h = Math.round((q - ZDR.r0) / ZDR.dr), k = h < 0 || h >= ZDR.ng ? NaN : val(ZDR, (i / RHO.ng | 0) * ZDR.ng + h); if (k === k) D.push(k); } } if (p >= .8) return; if (d > 3e3) { if (d < 6e3) d6 += A; else d10 += A; } if (p < .7 && d < 6e3) c7 += A;
      });
      Object.assign(f, { deb6: d6, deb10: d10, low6: l6, cc70: c7, debn: C.length }); if (C.length > 3) Object.assign(f, { cc10: tenth(C, .1), debz: tenth(Z, .9), debzdr: D.length ? D.reduce((a, b) => a + b, 0) / D.length : NaN, debfar: far });
    }
    return MORE.map(k => f[k] === undefined || !isFinite(f[k]) ? NaN : f[k]);
  }

  // What lies around it, 15 miles square: 24 by 24 squares of a kilometre, across the beam and along it, six layers of bytes, each the mean of nine places in the square (of the turning the
  // strongest cyclonic one). It shows what kind of storm this is: a hook, a notch in the inflow, a bow in a line. 0 where nothing was measured.
  const WAY = [['V', 2, 128], ['ROT', 4, 128], ['SW', 12, 1], ['REF', 2.5, 40], ['RHO', 240, 1], ['ZDR', 16, 90]], VN = 24, SUB = 3;
  function view(S, c) {
    const e = VN * SUB, m = 1e3 / SUB, o = new Uint8Array(WAY.length * VN * VN), sum = new Float32Array(o.length), num = new Uint8Array(o.length), base = c.base || 0, TAU = 2 * Math.PI, nr = S.refN || S.n, nc = S.ccN || nr;
    const L = WAY.map(([k], q) => [S[k], q < 3 ? S.n : q === 3 ? nr : nc]);
    for (let y = 0; y < e; y++) for (let x = 0; x < e; x++) {
      const X = (x + .5 - e / 2) * m, Y = c.r + (y + .5 - e / 2) * m, R = Math.hypot(X, Y), az = c.az + Math.atan2(X, Y), f = (az / TAU % 1 + 1) % 1, at = (y / SUB | 0) * VN + (x / SUB | 0); let z = NaN;
      const read = q => { const [M, n] = L[q]; if (!M) return NaN; const g = Math.round((R - M.r0) / M.dr); return g < 0 || g >= M.ng ? NaN : val(M, Math.min(n - 1, f * n | 0) * M.ng + g); };
      z = read(3); for (let q = 0; q < WAY.length; q++) {
        const v = q === 3 ? z : q > 3 && !(z >= 20) ? NaN : read(q); if (v !== v) continue; const i = q * VN * VN + at;
        if (q === 1) { if (!num[i] || v > sum[i]) sum[i] = v; num[i] = 1; } else { sum[i] += q ? v : v - base; num[i]++; }
      }
    }
    for (let q = 0, i = 0; q < WAY.length; q++) for (let k = 0; k < VN * VN; k++, i++) if (num[i]) o[i] = Math.max(1, Math.min(255, Math.round(sum[i] / num[i] * WAY[q][1] + WAY[q][2])));
    return o;
  }

  // The wind around the radar, out of the velocities of one low tilt: the farther out, the higher the beam. For six layers up to 3.5 km above the radar [from the west, from the south, how far off, share of the circle], NaN where too little was measured.
  const HIGH = [.1, .4, .8, 1.2, 1.8, 2.5, 3.5];
  function air(S) {
    const { n, V } = S, e = S.elev * RAD, B = HIGH.length - 1, bin = new Int8Array(V.ng).fill(-1), out = [];
    for (let g = 0; g < V.ng; g++) { const r = V.r0 + g * V.dr, h = (Math.sqrt(r * r + KA * KA + 2 * r * KA * Math.sin(e)) - KA) / 1e3; for (let b = 0; b < B; b++) if (h >= HIGH[b] && h < HIGH[b + 1] && r > 3e3) bin[g] = b; }
    const fit = Array.from({ length: B }, () => null), sin = [], cos = []; for (let a = 0; a < n; a++) { const t = (a + .5) * 2 * Math.PI / n; sin.push(Math.sin(t) * Math.cos(e)); cos.push(Math.cos(t) * Math.cos(e)); }
    for (let turn = 0; turn < 3; turn++) {
      const A = Array.from({ length: B }, () => ({ m: new Float64Array(9), y: new Float64Array(3), s: 0, k: 0, on: new Uint8Array(24) }));
      for (let a = 0; a < n; a += 2) for (let g = a >> 1 & 3; g < V.ng; g += 4) {
        const b = bin[g]; if (b < 0) continue; const v = val(V, a * V.ng + g); if (v !== v) continue; const f = fit[b]; if (f) { const d = v - f[0] * sin[a] - f[1] * cos[a] - f[2]; if (Math.abs(d) > Math.max(6, 2 * f[3])) continue; A[b].s += d * d; }
        const q = A[b], x = [sin[a], cos[a], 1]; q.k++; q.on[a * 24 / n | 0] = 1; for (let i = 0; i < 3; i++) { q.y[i] += x[i] * v; for (let j = 0; j < 3; j++) q.m[i * 3 + j] += x[i] * x[j]; }
      }
      A.forEach((q, b) => {
        const m = q.m, y = q.y, D = (a, b, c, d, e, f, g, h, i) => a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g), d = D(...m), seen = q.on.reduce((a, b) => a + b, 0) / 24; if (q.k < 60 || seen < .2 || !(d > 1e-4 * q.k ** 3)) { fit[b] = null; return; }
        const w = [0, 1, 2].map(i => { const M = Array.from(m); for (let k = 0; k < 3; k++) M[k * 3 + i] = y[k]; return D(...M) / d; }); fit[b] = [...w, turn ? Math.sqrt(q.s / q.k) : 12, seen];
      });
    }
    for (const f of fit) out.push(...(f ? [f[0], f[1], f[3], f[4]] : [NaN, NaN, NaN, NaN])); return out;
  }

  // The same for people: 9 miles square, north up. Rows of bytes, 0 where nothing was measured.
  const WIDE = 14400, PX = 72;
  function pictures(S, c) {
    const out = { n: PX }, e = c.r * Math.sin(c.az), nn = c.r * Math.cos(c.az), m = WIDE / PX;
    for (const [k, f, z] of LAY) {
      const M = S[k], n = k === 'V' ? S.n : k === 'REF' ? S.refN || S.n : S.ccN || S.n; if (!M || k === 'SW' || k === 'ZDR') continue; const d = out[k] = new Uint8Array(PX * PX);
      for (let y = 0, i = 0; y < PX; y++) for (let x = 0; x < PX; x++, i++) { const E = e + (x + .5 - PX / 2) * m, N = nn - (y + .5 - PX / 2) * m, g = Math.round((Math.sqrt(E * E + N * N) - M.r0) / M.dr), row = (Math.floor(Math.atan2(E, N) / (2 * Math.PI) * n) + n) % n; if (g < 0 || g >= M.ng) continue; const v = val(M, row * M.ng + g); if (v === v) d[i] = Math.max(1, Math.min(255, Math.round((v - (k === 'V' ? c.base || 0 : 0)) * f + z))); }
    }
    return out;
  }

  // ---- the judgement ----
  let net = null; const bytes = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
  // What the wind around the radar says at a spot: how much it changes with height, how much a storm there takes in of its turning (helicity), how fast it blows and how it lies to the beam. A: see air(), az: where the spot is.
  const AIR = ['shr1', 'shr2', 'shr3', 'srh1', 'srh3', 'mean', 'along', 'across', 'rms', 'turn'];
  function winds(A, az) {
    const L = [0, 1, 2, 3, 4, 5].map(i => A[i * 4 + 3] > .25 ? A.slice(i * 4, i * 4 + 3) : null), on = L.filter(Boolean); if (!on.length) return AIR.map(() => NaN);
    const no = [NaN, NaN], lo = L[0] || L[1] || no, mid = L[2] || L[1] || no, hi = k => L[k] || L[k - 1] || no, avg = i => on.reduce((a, l) => a + l[i], 0) / on.length, U = avg(0), V = avg(1), m = Math.hypot(U, V), th = Math.atan2(U, V), gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const du = hi(5)[0] - lo[0], dv = hi(5)[1] - lo[1], D = Math.hypot(du, dv) + 1e-6, cu = U + 6 * dv / D, cv = V - 6 * du / D;      // where a turning storm would go: with the mean wind and 6 m/s to the right of the change
    const helicity = k => { if (cu !== cu) return NaN; let s = 0, p = L[0]; for (let i = 1; i <= k; i++) { const q = L[i]; if (!q) continue; if (p) s += (q[0] - cu) * (p[1] - cv) - (p[0] - cu) * (q[1] - cv); p = q; } return s; };
    return [gap(mid, lo), gap(hi(4), lo), D - 1e-6, helicity(2), helicity(5), m, m * Math.cos(az - th), m * Math.sin(az - th), avg(2), Math.atan2(du * lo[1] - dv * lo[0], du * lo[0] + dv * lo[1])];
  }

  const wood = t => t && { F: new Uint8Array(bytes(t.f)), T: new Float32Array(bytes(t.t)), R: new Uint16Array(bytes(t.r)), roots: t.roots, base: t.base };
  function load(J) {                                               // weights as 16-bit numbers with a scale for each table, trees as one long list of nodes
    const brain = N => { const W = {}; for (const k in N) { const [f, s] = N[k], q = new Int16Array(bytes(s)), w = W[k] = new Float32Array(q.length); for (let i = 0; i < q.length; i++) w[i] = q[i] * f; } for (const k in W) if (W[k + 'b'] && /\d$/.test(k)) W[k] = sieve(W[k], W[k + 'b'].length); return W; };
    net = { nets: J.nets.map(brain), mean: J.mean, sd: J.sd, log: J.log, flags: J.flags, mix: J.mix, quick: wood(J.quick), trees: wood(J.trees), ef: wood(J.ef), wide: wood(J.wide) };
  }
  // Each tree: from its root to the left while the number is no larger than the threshold (the left child comes right after), otherwise over to the right one. Leaves add up.
  function forest(x, { F, T, R, roots, base }) {
    let sum = base; for (const at of roots) { let i = at; for (;;) { const f = F[i]; if (f === 255) { sum += T[i]; break; } const v = x[f & 127]; i = (v === v ? v <= T[i] : f > 127) ? i + 1 : at + R[i]; } } return sum;
  }
  // Filters of 3 by 3, with nothing around the edge. What is below zero is cut off. Winograd's way does four places at a time with 16 products instead of 36, which takes half as long: the picture goes over
  // in squares of 4 by 4, two apart, is multiplied there with filters that have been brought into the same form by sieve(), and comes back in squares of 2 by 2.
  const SIEVE = [[1, 0, 0], [.5, .5, .5], [.5, -.5, .5], [0, 0, 1]], T16 = new Float64Array(16);
  function sieve(K, co) {
    const ci = K.length / 9 / co, G = new Float32Array(16 * ci * co); for (let o = 0; o < co; o++) for (let i = 0; i < ci; i++) for (let k = 0; k < 16; k++) { let s = 0; for (let j = 0; j < 9; j++) s += SIEVE[k >> 2][j / 3 | 0] * SIEVE[k & 3][j % 3] * K[(o * ci + i) * 9 + j]; G[(k * co + o) * ci + i] = s; } return G;
  }
  function conv(x, ci, h, w, G, B) {
    const co = B.length, H = (h + 1) >> 1, W = (w + 1) >> 1, n = H * W, N = ci * n, e = 2 * W + 2, X = new Float64Array(16 * N), P = new Float64Array((2 * H + 2) * e), M = new Float64Array(16 * n), y = new Float32Array(co * h * w), T = T16;
    for (let i = 0; i < ci; i++) {
      for (let r = 0; r < h; r++) for (let j = 0, p = (i * h + r) * w, q = (r + 1) * e + 1; j < w; j++) P[q + j] = x[p + j];
      for (let r = 0, t = i * n; r < H; r++) for (let j = 0; j < W; j++, t++) {
        for (let k = 0, p = 2 * r * e + 2 * j; k < 16; k += 4, p += e) { const a = P[p], b = P[p + 1], c = P[p + 2], d = P[p + 3]; T[k] = a - c; T[k + 1] = b + c; T[k + 2] = c - b; T[k + 3] = b - d; }
        for (let k = 0; k < 4; k++) { const a = T[k], b = T[4 + k], c = T[8 + k], d = T[12 + k]; X[k * N + t] = a - c; X[(4 + k) * N + t] = b + c; X[(8 + k) * N + t] = c - b; X[(12 + k) * N + t] = b - d; }
      }
    }
    for (let o = 0; o < co; o++) {
      M.fill(0); for (let k = 0; k < 16; k++) {
        const m = k * n, g = (k * co + o) * ci; let i = 0, p = k * N;
        for (; i + 3 < ci; i += 4, p += 4 * n) { const a = G[g + i], b = G[g + i + 1], c = G[g + i + 2], d = G[g + i + 3], q = p + n, r = q + n, s = r + n; for (let t = 0; t < n; t++) M[m + t] += a * X[p + t] + b * X[q + t] + c * X[r + t] + d * X[s + t]; }
        for (; i < ci; i++, p += n) { const a = G[g + i]; for (let t = 0; t < n; t++) M[m + t] += a * X[p + t]; }
      }
      for (let r = 0, t = 0; r < H; r++) for (let j = 0; j < W; j++, t++) {
        for (let k = 0; k < 4; k++) { const m = k * 4 * n + t, a = M[m], b = M[m + n], c = M[m + 2 * n], d = M[m + 3 * n]; T[2 * k] = a + b + c; T[2 * k + 1] = b - c - d; }
        for (let k = 0; k < 2 && 2 * j + k < w; k++) { const q = (o * h + 2 * r) * w + 2 * j + k, a = T[k], b = T[2 + k], c = T[4 + k], d = T[6 + k]; y[q] = Math.max(0, a + b + c + B[o]); if (2 * r + 1 < h) y[q + w] = Math.max(0, b - c - d + B[o]); }
      }
    }
    return y;
  }
  function half(x, c, h, w) { const H = h >> 1, W = w >> 1, y = new Float32Array(c * H * W); for (let i = 0, q = 0; i < c; i++) for (let r = 0; r < H; r++) for (let j = 0; j < W; j++, q++) { const p = (i * h + 2 * r) * w + 2 * j; y[q] = Math.max(x[p], x[p + 1], x[p + w], x[p + w + 1]); } return y; }
  const dense = (x, W, B, cut = true) => { const n = B.length, y = new Float32Array(n); for (let i = 0; i < x.length; i++) { const v = x[i]; if (v) for (let j = 0, k = i * n; j < n; j++) y[j] += v * W[k + j]; } for (let j = 0; j < n; j++) { y[j] += B[j]; if (cut && y[j] < 0) y[j] = 0; } return y; };
  const join = L => { const y = new Float32Array(L.reduce((n, a) => n + a.length, 0)); let k = 0; for (const a of L) { y.set(a, k); k += a.length; } return y; };
  // A picture goes through three rounds of filters, half as large each time. What counts in the end is how much of each pattern there is at the most, on the average, and right in the middle.
  function eye(W, k, y, c, h, w) {
    for (let i = 0; W[k + i]; i++) { if (i) { y = half(y, c, h, w); h >>= 1; w >>= 1; } const B = W[k + i + 'b']; y = conv(y, c, h, w, W[k + i], B); c = B.length; }
    const n = h * w, m = (h / 2 - 1) * w + w / 2 - 1, g = new Float32Array(3 * c); for (let i = 0; i < c; i++) { let a = -Infinity, s = 0; for (let j = i * n; j < (i + 1) * n; j++) { if (y[j] > a) a = y[j]; s += y[j]; } const p = i * n + m; g[i] = a; g[c + i] = s / n; g[2 * c + i] = (y[p] + y[p + 1] + y[p + w] + y[p + w + 1]) / 4; } return g;
  }
  // The bytes of the close picture as layers: wind, its spread, echo, correlation, ZDR, where wind and correlation were measured, and how far across
  function close(P, km) {
    const n = PA * PG, L = new Float32Array(8 * n); for (let i = 0; i < n; i++) {
      const v = P[i], s = P[n + i], z = P[2 * n + i], c = P[3 * n + i], d = P[4 * n + i]; if (v) { L[i] = (v - 128) / 50; L[5 * n + i] = 1; } if (s) L[n + i] = (s - 1) / 100; if (z) L[2 * n + i] = (z - 90) / 60; if (c) { L[3 * n + i] = (Math.max(c, 60) - 238) / 50; L[6 * n + i] = 1; } if (d) L[4 * n + i] = (d - 100) / 50;
      L[7 * n + i] = ((i / PG | 0) - PA / 2 + .5) * Math.PI / 360 * km / 6;
    }
    return L;
  }
  // and those of the wide one: wind, turning, spread, echo, correlation, ZDR, where wind and echo were measured, and how far from the middle
  function around15(P) {
    const n = VN * VN, L = new Float32Array(9 * n), h = VN / 2; for (let i = 0; i < n; i++) {
      const v = P[i], r = P[n + i], s = P[2 * n + i], z = P[3 * n + i], c = P[4 * n + i], d = P[5 * n + i]; if (v) { L[i] = (v - 128) / 50; L[6 * n + i] = 1; } if (r) L[n + i] = (r - 128) / 40; if (s) L[2 * n + i] = (s - 1) / 100; if (z) { L[3 * n + i] = (z - 90) / 60; L[7 * n + i] = 1; } if (c) L[4 * n + i] = (Math.max(c, 60) - 238) / 50; if (d) L[5 * n + i] = (d - 100) / 50;
      const x = (i % VN - h + .5) / h, y = ((i / VN | 0) - h + .5) / h; L[8 * n + i] = Math.sqrt(x * x + y * y);
    }
    return L;
  }
  // x: all the numbers, P: the close picture, Q: the wide one. The mean of the networks
  function network(x, P, Q) {
    const { nets, mean, sd, log, flags } = net, F = new Float32Array(x.length + flags.length), A = close(P, x[0]), B = around15(Q); x.forEach((v, i) => { if (v !== v) return; const q = log[i] ? Math.sign(v) * Math.log1p(Math.abs(v)) : v; F[i] = Math.max(-4, Math.min(4, (q - mean[i]) / sd[i])); }); flags.forEach((f, i) => { F[x.length + i] = x[f] === x[f] ? 1 : 0; });
    let s = 0; for (const W of nets) s += dense(dense(join([dense(eye(W, 'f', A, 8, PA, PG), W.fa, W.fb), dense(eye(W, 'w', B, 9, VN, VN), W.wa, W.wb), dense(F, W.na, W.nb)]), W.ha, W.hb), W.oa, W.ob, false)[0]; return s / nets.length;
  }
  // The networks together with trees that have learned from the same spots: they make different mistakes
  function verdict(x, P, Q) { const own = network(x, P, Q); return net.trees ? net.mix[0] * forest(x, net.trees) + net.mix[1] * own : own; }
  // One score for each spot: 0 is as likely as not, 3 is very sure. Decision trees sort out the spots that are nothing. The others are measured closer, and judged by the networks.
  // SEE: spots below it hardly ever get a mark, not even inside of a tornado warning, so they need no pictures.
  const DULL = -5.5, SEE = -5; function score(S, c) {
    if (!net) load(root.TORNET); c.q = forest(c.x, net.quick); if (c.q < DULL) return c.q - 1; const Q = view(S, c), x = [...c.x, ...more(S, c, Q), ...winds(S.air || (S.air = air(S)), c.az)]; c.all = x; return verdict(x, patch(S, c), Q);
  }
  const might = c => net.ef ? forest(c.x, net.ef) : undefined;                           // how strong it would be as a tornado: 0 is weak, 3 is violent. torlogic.js makes a rating of it
  const wide = c => net.wide ? forest(c.x, net.wide) : undefined;                         // how wide it would be, roughly the natural logarithm of the yards. torlogic.js makes a width of it
  function judge(S, L = find(S)) {
    const no = v => v === undefined || v !== v ? null : v; for (const c of L) if (c.z === undefined) c.z = score(S, c); L.sort((a, b) => b.z - a.z);
    return L.map((c, i) => ({ r: c.r, az: c.az, z: c.z, might: might(c), wide: wide(c), turn: c.tight, apart: c.apart, up: c.f.height * 1e3, dbz: no(c.f.zmax), cc: no(c.f.ccmin), around: no(c.f.ccbg), low: no(c.f.a80) || 0, pics: i < 12 && c.z > SEE ? pictures(S, c) : null }));
  }

  const api = { find, scene, more, MORE, air, AIR, winds, view, VN, WAYS: WAY.length, patch, pictures, load, wood, forest, network, verdict, score, might, wide, judge, NAMES, around, val, PA, PG, LAYERS: LAY.length, SEE };
  if (typeof module !== 'undefined') module.exports = api; else root.TOR = api;
})(typeof self !== 'undefined' ? self : this);
