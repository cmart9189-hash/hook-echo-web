// What the radar itself can tell about an echo besides how strong it is: whether it is precipitation at all, or birds, insects and the
// ground, and whether it holds hail. Both rules were made from NOAA's own classification of some 200 scans and are checked by
// test/ptype.mjs; tools/ptype/ has how. Joined to radar-worker.js. Radars have what it takes since 2011 to 2013.
(function (root) {
  'use strict';
  const HAIL = 256, NOT = 512, DEBRIS = 1024;                       // marks added to the number of a gate. DEBRIS: hail that could as well be what a tornado has torn up, see below
  const RAIN = [12.124, -60.331, 0.23904, 0.20628, 49.859, -0.64411], ICE = [-13.927, -0.052851, -0.3259, 29.162, 0.0012866, -0.36929, -28.844, 0.073245, 0.31668, -5.6768, -0.020697, -7.581e-05, 0.00057097];

  // For each gate of ray r: the sum over it and the two on either side, and how many of them have a value.
  function along(m, r, s, c) {
    const { ng, data, offset, scale } = m, o = r * ng; let t = 0, k = 0;
    for (let g = -2; g < ng; g++) {
      if (g + 2 < ng) { const v = data[o + g + 2]; if (v > 1) { t += v; k++; } } if (g > 2) { const v = data[o + g - 3]; if (v > 1) { t -= v; k--; } }
      if (g >= 0) { s[g] = (t - k * offset) / scale; c[g] = k; }
    }
  }
  // Calls f(r, z, rho, zdr) for each ray with the averages over five gates and three rays, NaN where fewer than four of the fifteen have a value.
  function around(s, f) {
    const M = ['REF', 'RHO', 'ZDR'].map(k => { const m = s.m[k], a = () => Array.from({ length: 3 }, () => new Float32Array(m.ng)); return { m, S: a(), C: a(), out: new Float32Array(m.ng) }; });
    for (const q of M) for (const j of [-1, 0]) along(q.m, (j + s.n) % s.n, q.S[j + 1], q.C[j + 1]);
    for (let r = 0; r < s.n; r++) {
      for (const { m, S, C, out } of M) {
        const w = (r + 2) % 3; along(m, (r + 1) % s.n, S[w], C[w]); const [a, b, c] = S, [x, y, z] = C;
        for (let g = 0; g < m.ng; g++) { const k = x[g] + y[g] + z[g]; out[g] = k > 3 ? (a[g] + b[g] + c[g]) / k : NaN; }
      }
      f(r, ...M.map(q => q.out));
    }
  }
  const terms = {
    rain: (z, c, d) => [1, c, z, d, c * c, Math.abs(d)],
    hail: (z, c, d, r) => [1, z, d, c, z * z, d * d, c * c, z * d, z * c, d * c, r, r * r, z * r],
  };
  // Marks every gate of a sweep that has the correlation and the differential reflectivity too: the echo as it was, plus HAIL or NOT. Single gates follow those around them.
  // s: a sweep of level2.js. -> its reflectivity with 16 bits a gate. Beyond the reach of the other two, and in old scans, there are no marks.
  function mark(s) {
    const R = s.m.REF, { ng, r0, dr, scale, offset } = R, data = new Uint16Array(s.n * ng); for (let k = 0; k < data.length; k++) data[k] = Math.min(255, R.data[k]); const out = { ...R, bits: 16, data };
    if (!s.m.RHO || !s.m.ZDR || !same(s.m.RHO, R) || !same(s.m.ZDR, R) || R.bits === 16) return out; const W = Math.min(ng, s.m.RHO.ng, s.m.ZDR.ng), dot = (w, t) => { let q = 0; for (let k = 0; k < w.length; k++) q += w[k] * t[k]; return q; }, raw = new Uint8Array(s.n * W);      // 1 echo, 2 no precipitation, 4 hail, 8 with a very low correlation
    around(s, (r, z, c, d) => {
      for (let g = 0, k = r * W, o = r * ng; g < W; g++, k++) {
        const v = R.data[o + g]; if (v < 2) continue; if (!(c[g] === c[g] && d[g] === d[g] && z[g] === z[g])) { raw[k] = (v - offset) / scale < 20 ? 3 : 1; continue; }
        raw[k] = dot(RAIN, terms.rain(z[g], c[g], d[g])) < -.8473 ? 3 : (v - offset) / scale >= 45 && dot(ICE, terms.hail(z[g], c[g], d[g], (r0 + g * dr) / 1000)) > 0 ? c[g] < .8 && r0 + g * dr < 145e3 ? 13 : 5 : 1;      // -.8473: when it is precipitation with 3 chances in 10, it stays
      }
    });
    for (let r = 0; r < s.n; r++) {
      const a = (r + s.n - 1) % s.n * W, b = r * W, c = (r + 1) % s.n * W;
      for (let g = 0; g < W; g++) {
        if (!raw[b + g]) continue; let n = 0, no = 0, ice = 0, low = 0; for (let j = Math.max(0, g - 2); j <= Math.min(W - 1, g + 2); j++) for (const o of [a, b, c]) { const v = raw[o + j]; if (v) { n++; if (v & 2) no++; if (v & 4) ice++; if (v & 8) low++; } }
        if (no * 2 > n) data[r * ng + g] |= NOT; else if (ice * 5 >= n * 2) data[r * ng + g] |= (R.data[r * ng + g] - offset) / scale >= 45 ? HAIL | (low * 2 > ice ? DEBRIS : 0) : 0;      // boards, leaves and dirt of all shapes hardly look alike from one pulse to the next. Hail comes that low only when it is huge. Further than 90 miles away the beam is too high for debris
      }
    }
    // Small islands are mostly chance hits among birds and the ground. Below 4 square kilometers they go, unless there is something strong in them. Echoes too weak to be drawn are no part of one.
    const low = 5 * scale + offset, strong = 35 * scale + offset, end = data.length, seen = new Uint8Array(end), isle = new Int32Array(end), is = k => !(data[k] & NOT) && (data[k] & 255) >= low;      // seen: 1 looked at, 2 part of something larger
    for (let k = 0; k < end; k++) {
      if (seen[k] || !is(k)) continue; if (k % ng && seen[k - 1] === 2 || k >= ng && seen[k - ng] === 2) { seen[k] = 2; continue; } let n = 1, km2 = 0, large = false; isle[0] = k; seen[k] = 1;
      for (let i = 0; i < n && !large; i++) {
        const o = isle[i], r = Math.floor(o / ng), g = o - r * ng, to = Math.min(ng - 1, g + 1); km2 += (r0 + g * dr) * dr * 2 * Math.PI / s.n / 1e6; large = km2 >= 4 || (data[o] & 255) >= strong;
        for (let a = r + s.n - 1; a < r + s.n + 2; a++) for (let q = a % s.n * ng, j = q + Math.max(0, g - 1); j <= q + to; j++) if (seen[j] === 2) large = true; else if (!seen[j] && is(j)) { seen[j] = 1; isle[n++] = j; }
      }
      for (let i = 0; i < n; i++) if (large) seen[isle[i]] = 2; else data[isle[i]] |= NOT;
    }
    return out;
  }
  const same = (a, b) => a.r0 === b.r0 && a.dr === b.dr;
  root.ECHO = { mark, HAIL, NOT, DEBRIS, RAIN, ICE, around, terms };
})(typeof self === 'undefined' ? globalThis : self);
