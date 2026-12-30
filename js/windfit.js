// Turns one unfolded velocity sweep, which only knows motion to and from the radar, into the whole wind over a window of the map.
// Joined to level2.js and radar-worker.js. WF.prep() does what a sweep needs once, WF.fit() the rest for each window.
// The wind is a background by height, plus round vortices fitted to the couplets, plus the smoothest field that explains what is left.
(function (root) {
  'use strict';
  const RE = 6371008.8, KA = RE * 4 / 3, RAD = Math.PI / 180, TAU = 2 * Math.PI, NO = -32768, RF = NO + 2;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x, ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // ---- 1. which gates to believe ----
  // Velocities are whole numbers here, .05 m/s each. They come back as value * 2 + 1 where a gate is believed and value * 2 where it is not,
  // NO without a value and RF where the echo of an earlier pulse hides it.
  // Here and below each long loop has a function to itself: the browser then compiles it once, and does not throw the code away when the loop ends.
  const HALO = 24, LINK = 8;                                      // rays repeated beyond north; m/s by which neighbours may differ
  let mem = {};                                                   // work space, used again for the next sweep
  const room = (name, T, n) => { const m = mem[name]; return m && m.length >= n ? m : mem[name] = new T(Math.ceil(n * 1.1)); };

  function clean({ ng, r0, dr, data, scale, offset }, n, nyq) {
    let far = 0; for (let a = 0; a < n; a++) { const i = a * ng; let g = ng - 1; while (g > far && data[i + g] < 2) g--; if (g > far) far = g; }
    const m = far + 1, W = n * m, A0 = HALO * m;
    const Q = { n, m, W, A0, r0, dr, T: Math.round(Math.min(LINK, .35 * nyq) * 20), fold: Math.round(40 * nyq), wild: 26 * nyq, N: 0, runs: 0, L: 0,
      V: room('V', Int16Array, W + 2 * A0), idx: room('idx', Int32Array, W), row: new Int32Array(n + 1), lab: room('lab', Int32Array, W), par: null, size: null, odd: [] };
    const hide = room('hide', Int32Array, W), hid = load(Q, data, ng, offset, 20 / scale, hide); mend(Q);
    Q.par = new Int32Array(Q.runs + 1); Q.size = new Int32Array(Q.runs + 1); label(Q); count(Q); const alone = judge(Q);
    Q.V.copyWithin(0, W, W + A0); Q.V.copyWithin(W + A0, A0, 2 * A0);
    const cg = Math.max(1, Math.round(1000 / dr)), ca = Math.max(1, Math.round(n / 180)), mg = Math.ceil(m / cg), ma = Math.ceil(n / ca), num = () => new Float32Array(mg * ma);
    const K = { cg, ca, mg, ma, S: num(), M: num(), O: num(), B: new Uint8Array(mg * ma), P: new Uint8Array(mg * ma), F: null, calm: null }, ok = room('ok', Uint8Array, W);
    check(Q, K, ok); spokes(K); noise(K); const C = write(Q, K, ok); for (let p = 0; p < hid; p++) C[hide[p]] = RF;
    return { C, ng: m, alone, K: { cg, ca, mg, ma, P: K.P, calm: K.calm } };
  }
  // V: the values, from A0 on, with HALO rays over again on either side; idx: the gates that hold something, ray after ray, and row: where each ray starts in
  // it; odd: where a ray jumps by about a fold.
  function load(Q, data, ng, offset, k, hide) {
    const { n, m, A0, T, wild, V, idx, row, odd } = Q; let N = 0, runs = 0, hid = 0;
    for (let a = 0, i = 0; a < n; a++) {
      const q = a * ng; let was = -9, b = 0;
      for (let g = 0; g < m; g++, i++) {
        const x = data[q + g]; if (x < 2) { V[A0 + i] = NO; if (x) hide[hid++] = i; continue; }
        const v = Math.round((x - offset) * k), j = v - b; V[A0 + i] = v;
        if (i !== was + 1 || j > T || j < -T) { runs++; if (i - was < 10 && (j > wild || j < -wild)) odd.push(N); }
        idx[N++] = i; was = i; b = v;
      }
      row[a + 1] = N;
    }
    Q.N = N; Q.runs = runs; return hid;
  }
  // A short stretch of a ray that jumps away by a whole fold and back again goes back if the rays beside it agree.
  function mend({ n, m, W, A0, V, idx, row, odd, fold, wild }) {
    const gap = (a, b) => a === NO ? 0 : Math.min(Math.abs(a - b), fold);
    for (const p of odd) {
      const i = idx[p], a = i / m | 0, by = a ? -m : W - m, bz = a < n - 1 ? m : m - W, j = V[A0 + i] - V[A0 + idx[p - 1]], f = j > 0 ? -fold : fold;
      if (j < wild && j > -wild || i - idx[p - 1] > 3) continue;
      for (let q = p; q < row[a + 1] - 1 && q < p + 14 && idx[q + 1] - idx[q] < 4; q++) {
        const t = V[A0 + idx[q + 1]] - V[A0 + idx[q]]; if (t * j > 0 || Math.abs(t) < wild * .75) continue;
        let was = Math.abs(j) + Math.abs(t), now = Math.abs(j + f) + Math.abs(t - f);
        for (let c = p; c <= q; c++) { const o = A0 + idx[c], z = V[o], l = V[o + by], r = V[o + bz]; was += gap(l, z) + gap(r, z); now += gap(l, z + f) + gap(r, z + f); }
        if (now < was * .8) for (let c = p; c <= q; c++) V[A0 + idx[c]] += f;
        break;
      }
    }
  }
  // Patches of gates that agree with their neighbours: lab says which one a gate belongs to, size how many gates it has.
  const first = (par, x) => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
  function seam({ A0, T, V, idx, row, lab, par }, a, by) {        // joins those of ray a with those of the ray by gates away
    let la = 0, lb = 0;
    for (let p = row[a], e = row[a + 1]; p < e; p++) {
      const i = idx[p], w = V[A0 + i + by]; if (w === NO) continue; const q = V[A0 + i] - w; if (q > T || q < -T) continue;
      const x = lab[i], y = lab[i + by]; if (x === la && y === lb) continue; la = x; lb = y;
      const s = first(par, x), t = first(par, y); if (s < t) par[t] = s; else if (t < s) par[s] = t;
    }
  }
  function label(Q) {
    const { n, m, W, A0, T, V, idx, row, lab, par } = Q; let L = 0;
    for (let a = 0; a < n; a++) {
      let was = -9, b = 0;
      for (let p = row[a], e = row[a + 1]; p < e; p++) { const i = idx[p], v = V[A0 + i], q = v - b; if (i !== was + 1 || q > T || q < -T) { L++; par[L] = L; } lab[i] = L; was = i; b = v; }
      if (a) seam(Q, a, -m);
    }
    seam(Q, 0, W - m); for (let x = 1; x <= L; x++) par[x] = first(par, x); Q.L = L;
  }
  function count({ N, idx, lab, par, size }) { for (let p = 0; p < N; p++) { const i = idx[p]; size[lab[i] = par[lab[i]]]++; } }
  function gates({ N, idx, lab }, slot, list, cells) { for (let p = 0; p < N; p++) { const i = idx[p], s = slot[lab[i]]; if (s >= 0) { const q = list[s]; cells[q.at + q.z++] = i; } } }
  // A small patch whose whole edge jumps was folded once too often, or is an aircraft or interference. Gives those that nothing touches.
  function judge(Q) {
    const { n, m, W, A0, V, idx, lab, size, odd, fold, L, N } = Q, slot = new Int32Array(L + 1).fill(-1), list = [], alone = [], out = [], jumps = []; let tot = 0;
    for (let x = 1; x <= L; x++) if (size[x] > 2 && size[x] <= 400) { slot[x] = list.length; list.push({ at: tot, z: 0, n: size[x] }); tot += size[x]; }
    const cells = new Int32Array(tot); gates(Q, slot, list, cells);
    const spoke = q => {                                          // a few rays wide and long
      const a0 = cells[q.at] / m | 0; let lo = 0, hi = 0, g0 = m, g1 = 0;
      for (let c = q.at; c < q.at + q.n; c++) {
        const g = cells[c] % m; let a = (cells[c] / m | 0) - a0; if (a > n / 2) a -= n;
        lo = Math.min(lo, a); hi = Math.max(hi, a); g0 = Math.min(g0, g); g1 = Math.max(g1, g);
      }
      return hi - lo < 5 && g1 - g0 > 24;
    };
    for (const q of list) {
      const own = lab[cells[q.at]], end = q.at + q.n; let open = 0, was = 0, up = 0, dn = 0, pos = 0; jumps.length = 0;
      for (let c = q.at; c < end; c++) {
        const i = cells[c], g = i % m, v = V[A0 + i];
        for (let e = 0; e < 4; e++) {                             // the gate next to it, or the one after that where there is a hole
          const st = e === 0 ? -1 : e === 1 ? 1 : e === 2 ? -m : m; let p = i, w = NO, k = 0;
          while (w === NO && ++k < 3) { if (e < 2 && (g + k * st < 0 || g + k * st >= m)) break; p = i + k * st; if (p < 0) p += W; else if (p >= W) p -= W; w = V[A0 + p]; }
          if (w === NO) { open++; continue; } if (lab[p] === own || size[lab[p]] < 8) continue;
          const j = w - v, s = Math.abs(j); was += Math.min(s, fold); up += Math.min(Math.abs(j - fold), fold); dn += Math.min(Math.abs(j + fold), fold); if (j > 0) pos++; jumps.push(s);
        }
      }
      const nb = jumps.length, now = Math.min(up, dn); if (nb < 5 || nb < open * .25) { if (q.n > 4 && q.n <= 120) alone.push(cells.slice(q.at, end)); continue; }
      if (now < .5 * was) { const s = up < dn ? fold : -fold; for (let c = q.at; c < end; c++) V[A0 + cells[c]] += s; continue; }
      if (now < .75 * was) { out.push(q); continue; }             // not sure which way: leave it out
      if (q.n < 5 || q.n > 120 && !spoke(q) || Math.max(pos, nb - pos) < .9 * nb) continue;
      jumps.sort((a, b) => a - b); const mid = jumps[nb >> 1]; if (mid > 200 && jumps[nb * .85 | 0] < 1.6 * mid) out.push(q);
    }
    // Two patches that meet along a ray at a whole fold cannot both be right, and nature does not do that within a gate: leave out the smaller.
    const seams = new Map(), bad = new Set();
    for (const p of odd) {
      const x = idx[p - 1], y = idx[p], j = Math.abs(V[A0 + y] - V[A0 + x]), k = Math.min(lab[x], lab[y]) * (L + 1) + Math.max(lab[x], lab[y]);
      if (lab[x] === lab[y] || j < .75 * fold || j > 1.25 * fold) continue;
      const t = (seams.get(k) || 0) + 1; seams.set(k, t); if (t === 3) { const q = size[lab[x]] < size[lab[y]] ? lab[x] : lab[y]; if (size[q] <= 1500) bad.add(q); }
    }
    for (const q of out) for (let c = q.at; c < q.at + q.n; c++) lab[cells[c]] = -1;
    if (bad.size) for (let p = 0; p < N; p++) if (bad.has(lab[idx[p]])) lab[idx[p]] = -1;
    return alone;
  }

  // A gate stays when enough of the 5 x 5 around it agree, or when it stands at a clean step between two sides, as in a tight couplet.
  function two(n1, x1, y1, n2, x2, y2, v) {                       // sums over the gate's own side and over the other
    if (n1 < 4 || n2 < 4) return false; const m1 = x1 / n1, m2 = x2 / n2, q = Math.abs(m1 - m2), w = Math.abs(v - m1); if (q < 200) return false;
    const s = (y1 - x1 * m1 + y2 - x2 * m2) / (n1 + n2 - 2) + 400; return q * q > 20 * s * (1 / n1 + 1 / n2) && w < Math.max(q * .75, 2.6 * Math.sqrt(s)) && w < Math.abs(v - m2);
  }
  function most(V, T, j, v, st, h) {                              // 1 when most of them agree, 0 when too few hold anything, else -1
    const lo = v - T, hi = v + T; let s = -1, t = -1;             // no branches here: in noise they are always guessed wrong
    for (let p = j - h * st, e = j + h * st; p <= e; p += st) for (let x = p - 2; x <= p + 2; x++) { const w = V[x]; s -= ~(w - lo | hi - w) >> 31; t -= NO - w >> 31; }
    return (h === 2 ? s >= 5 && s * 2 >= t : s >= 3 && s * 2.5 >= t) ? 1 : t < 8 ? 0 : -1;
  }
  const rn = new Float64Array(5), rx = new Float64Array(5), ry = new Float64Array(5);
  function step(V, j, v, st) {
    for (let r = 0; r < 5; r++) { let N = 0, X = 0, Y = 0;
      for (let x = j + (r - 2) * st - 2, e = x + 4; x <= e; x++) { const w = V[x]; if (w !== NO) { N++; X += w; Y += w * w; } }
      rn[r] = N; rx[r] = X; ry[r] = Y;
    }
    const n2 = rn[2], x2 = rx[2], y2 = ry[2], aN = rn[0] + rn[1], aX = rx[0] + rx[1], aY = ry[0] + ry[1], bN = rn[3] + rn[4], bX = rx[3] + rx[4], bY = ry[3] + ry[4];
    if (two(n2 + bN, x2 + bX, y2 + bY, aN, aX, aY, v) || two(n2 + aN, x2 + aX, y2 + aY, bN, bX, bY, v) || two(n2 + rn[3], x2 + rx[3], y2 + ry[3], aN, aX, aY, v)
      || two(n2 + rn[1], x2 + rx[1], y2 + ry[1], bN, bX, bY, v)) return true;
    let cN = 0, cX = 0, cY = 0, fN = 0, fX = 0, fY = 0, zN = 0, zX = 0, zY = 0, uN = 0, uX = 0, uY = 0;
    for (let p = j - st; p <= j + st; p += st) for (let x = -3; x <= 3; x++) {
      const w = V[p + x]; if (w === NO) continue; const y = w * w; if (x < 0) { cN++; cX += w; cY += y; } if (x > 0) { fN++; fX += w; fY += y; }
      if (x >= 0 && x < 3) { zN++; zX += w; zY += y; } if (x <= 0 && x > -3) { uN++; uX += w; uY += y; }
    }
    return two(zN, zX, zY, cN, cX, cY, v) || two(uN, uX, uY, fN, fX, fY, v);
  }
  const says = (w, lo, hi) => { const a = (w - lo | hi - w) >> 31; return a + 1 + 9 * (a & NO - w >> 31); };      // 1 when it agrees, 0 without a value, else -9
  // In each cell of 1 km x 2 degrees M counts the gates, O those that hardly move and S those that stay; P those with a neighbour on either side across the
  // beam, and B those of them that stand out from both by more than 4 m/s, or more where rays are wide: a few in a hundred in rain and snow, half among birds.
  function check({ n, m, A0, T, V, idx, row, lab, size, r0, dr }, { S, M, O, B, P, cg, ca, mg }, ok) {
    const by = new Int32Array(m), wide = new Uint8Array(m), cell = new Int32Array(m), far = new Int32Array(m);
    for (let g = 0; g < m; g++) {
      const w = (r0 + g * dr) * TAU / n; by[g] = clamp(Math.round(250 / w), 1, HALO >> 1) * m; wide[g] = w > 520 ? 1 : 2; cell[g] = g / cg | 0; far[g] = 160 * Math.max(1, w / 700);
    }
    for (let a = 0; a < n; a++) {
      const c0 = (a / ca | 0) * mg, i0 = a * m;
      for (let p = row[a], e = row[a + 1]; p < e; p++) {
        const i = idx[p], g = i - i0; ok[i] = 0; if (g < 3 || g > m - 4) continue;
        const j = A0 + i, v = V[j], c = c0 + cell[g], st = by[g], lo = v - T, hi = v + T, l = V[j - st], r = V[j + st]; M[c]++; if (v < 25 && v > -25) O[c]++;
        if (l !== NO && r !== NO) { P[c]++; if (Math.abs(2 * v - l - r) > far[g]) B[c]++; } if (lab[i] < 0) continue;
        const y = says(V[j - 1], lo, hi) + says(V[j + 1], lo, hi) + says(l, lo, hi) + says(r, lo, hi);   // three agree and none does not: no need to look closer
        let good = y > 2 && (y > 3 || size[lab[i]] > 30); if (!good) { const x = most(V, T, j, v, st, wide[g]); good = x > 0 || x < 0 && step(V, j, v, st); }
        if (good) { ok[i] = 1; S[c]++; }
      }
    }
  }
  function spokes({ S, mg, ma, cg, ca }) {                        // interference: a bare spoke of echo, long and only a cell or two wide
    const full = cg * ca, at = (a, g) => S[((a + ma) % ma) * mg + g], bare = full * .06;
    for (let a = 0; a < ma; a++) for (let g = 0, from = -1, last = -9; g <= mg; g++) {
      if (g < mg && at(a, g) > full * .2 && at(a - 2, g) <= bare && at(a + 2, g) <= bare && (at(a - 1, g) <= bare || at(a + 1, g) <= bare)) { if (from < 0) from = g; last = g; }
      else if (from >= 0 && g - last > 2) { if (last - from >= Math.max(14, 10 * last * TAU / ma)) S.fill(-999, a * mg + from, a * mg + last + 1); from = -1; }
    }
  }
  function near(X, mg, ma) {                                      // sums over the 3 x 3 cells round each
    const A = new Float32Array(mg * ma), B = new Float32Array(mg * ma);
    for (let a = 0, c = 0; a < ma; a++) for (let g = 0; g < mg; g++, c++) A[c] = Math.max(0, X[c]) + (g ? Math.max(0, X[c - 1]) : 0) + (g < mg - 1 ? Math.max(0, X[c + 1]) : 0);
    for (let a = 0, c = 0; a < ma; a++) { const u = ((a + ma - 1) % ma) * mg, d = ((a + 1) % ma) * mg; for (let g = 0; g < mg; g++, c++) B[c] = A[c] + A[u + g] + A[d + g]; }
    return B;
  }
  function box(X, mg, ma, w, d) {                                 // sums over the cells up to w away along the beam and d across it, running
    const A = new Float32Array(mg * ma), B = new Float32Array(mg * ma);
    for (let a = 0, c = 0; a < ma; a++) for (let i = a * mg, g = -w, s = 0; g < mg; g++) {
      if (g + w < mg) s += X[i + g + w]; if (g < 0) continue; A[c++] = s; if (g >= w) s -= X[i + g - w];
    }
    for (let g = 0; g < mg; g++) for (let a = -2 * d, s = 0; a < ma; a++) {
      s += A[(a + d + ma) % ma * mg + g]; if (a < 0) continue; B[a * mg + g] = s; s -= A[(a - d + ma) % ma * mg + g];
    }
    return B;
  }
  // F: where most gates fail it is all noise, and so are a few gates on their own: 0. Sparse gates that hardly move are the ground: 2. And calm: how closely
  // the wind may follow single gates. Not at all where many stand out from their neighbours both here and either in much of the ring or strongly for some way
  // around: those are birds, each flying its own way. The top of a storm is as rough, but only here and there.
  function noise(K) {
    const { S, M, O, mg, ma } = K, s3 = near(S, mg, ma), t3 = near(M, mg, ma), z3 = near(O, mg, ma), F = K.F = new Uint8Array(mg * ma), full = 3 * K.cg * K.ca;
    const share = (w, d, few) => { const b = box(K.B, mg, ma, w, d), p = box(K.P, mg, ma, w, d); return b.map((x, c) => x / (p[c] + few)); };
    const own = share(2, 2, 20), part = share(7, 10, 50), ring = share(7, (ma >> 1) - 1, 50);
    K.calm = own.map((x, c) => 1 - .98 * Math.min(ease(.1, .3, x), Math.max(ease(.1, .3, ring[c]), ease(.2, .4, part[c]))));
    for (let a = 0, c = 0; a < ma; a++) for (let g = 0; g < mg; g++, c++) {
      const s = s3[c], t = t3[c], all = full * (Math.min(mg - 1, g + 1) - Math.max(0, g - 1) + 1); F[c] = S[c] < 0 || s < 8 || s < t / 2 ? 0 : t < all * .35 && z3[c] > t * .4 ? 2 : 1;
    }
  }
  function write({ n, m, W, A0, V, idx, row }, { F, cg, ca, mg }, ok) {
    const C = new Int16Array(W).fill(NO), cell = new Int32Array(m); for (let g = 0; g < m; g++) cell[g] = g / cg | 0;
    for (let a = 0; a < n; a++) {
      const c0 = (a / ca | 0) * mg, i0 = a * m;
      for (let p = row[a], e = row[a + 1]; p < e; p++) { const i = idx[p], v = V[A0 + i], x = F[c0 + cell[i - i0]]; C[i] = v * 2 + (ok[i] && (x === 1 || x === 2 && (v > 30 || v < -30)) ? 1 : 0); }
    }
    return C;
  }

  // ---- 2. the wind over the radar by height, ring by ring, from the sweep and from the profile ----
  const SEC = 72, TIE = 12;                                       // sectors in a ring, and how firmly a ring holds on to the next
  function sectors(S) {
    const { C, n, ng } = S, per = Math.max(4, Math.round(clamp(300 / Math.max(S.se, 1e-3), 1000, 5000) / S.dr)), nr = Math.max(2, Math.ceil(S.all / per)),
      sum = new Float64Array(nr * SEC), cnt = new Float64Array(nr * SEC);
    for (let a = 0, i = 0; a < n; a++) for (let k = Math.floor((a + .5) / n * SEC), g = 0; g < ng; k += SEC) {
      let t = 0, c = 0; for (const e = Math.min(ng, g + per); g < e; g++, i++) { const x = C[i], o = -(x & 1); t += x >> 1 & o; c -= o; }
      sum[k] += t; cnt[k] += c;
    }
    S.Z = { sum, cnt, per, nr };
  }
  // Fits (east, north) to every ring at once, outliers counting little, each ring tied to its neighbours and to the profile. The wind of
  // the vortices in the list is taken off first: a hurricane is no background.
  function rings(S, list = []) {
    const { sum, cnt, per, nr } = S.Z, { se, ce, wind } = S, wd = per * S.dr, need = per * S.n / SEC * .04,
      sn = new Float64Array(SEC), cs = new Float64Array(SEC), val = new Float64Array(nr * SEC), Q = new Float64Array(nr * 2),
      [s3, c3] = [Math.sin, Math.cos].map(f => Float64Array.from({ length: list.length && 3 * SEC }, (_, i) => f(((i / 3 | 0) + .5 + (i % 3 - 1) / 3) * TAU / SEC)));
    const L = wind && wind.L && wind.L.length ? wind.L : null, pull = L ? wind.from === 'model' ? 4 : 1.5 : 0, off = new Float64Array(nr); let used = 0;
    for (let s = 0; s < SEC; s++) { sn[s] = Math.sin((s + .5) * TAU / SEC); cs[s] = Math.cos((s + .5) * TAU / SEC); }
    for (let i = 0; i < nr; i++) {
      const r = S.r0 + (i + .5) * wd;
      for (let s = 0; s < SEC; s++) {
        const k = i * SEC + s; if (cnt[k] < need) { val[k] = NaN; continue; } val[k] = sum[k] / cnt[k] / 20 / ce; used++; if (!list.length) continue; let t = 0;
        for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) {
          const d = (r + p * wd / 3) * ce, X = d * s3[3 * s + q + 1], Y = d * c3[3 * s + q + 1];
          for (const f of list) {
            const x = (X - f.E) / f.r, y = (Y - f.N) / f.r, r2 = x * x + y * y, Z = edge(f.r);
            if (r2 < Z) t += f.v * f.m * 2 / (1 + r2) * (1 - r2 / Z) ** 2 * (x * Y - y * X) / d;
          }
        }
        val[k] -= t / 9;
      }
      if (L) {
        const h = Math.sqrt(r * r + KA * KA + 2 * r * KA * se) - KA + (S.alt || 0); let k = 1; while (k < L.length - 1 && L[k][0] < h) k++;
        const A = L[k - 1], B = L[k] || A, f = clamp((h - A[0]) / (B[0] - A[0] || 1), 0, 1); Q[2 * i] = A[1] + (B[1] - A[1]) * f; Q[2 * i + 1] = A[2] + (B[2] - A[2]) * f;
      }
    }
    const W = Float64Array.from(Q), D = new Float64Array(nr * 3), q = new Float64Array(nr * 2);
    for (let it = 0; it < 8; it++) {
      for (let i = 0; i < nr; i++) {
        let aa = 0, ab = 0, bb = 0, qa = 0, qb = 0, so = 0, sw = 0;
        for (let s = 0; s < SEC; s++) {
          const v = val[i * SEC + s] - off[i]; if (v !== v) continue; const e = v - W[2 * i] * sn[s] - W[2 * i + 1] * cs[s], w = it || L ? 1 / (1 + e * e / 25) : 1;
          aa += w * sn[s] * sn[s]; ab += w * sn[s] * cs[s]; bb += w * cs[s] * cs[s]; qa += w * sn[s] * v; qb += w * cs[s] * v; so += w * e; sw += w;
        }
        if (se > .05) off[i] = (so + sw * off[i] - 60 * se) / (sw + 10);   // rain falls: towards the radar on a steep tilt
        const t = (i ? TIE : 0) + (i < nr - 1 ? TIE : 0) + pull + 1e-3;
        D[3 * i] = aa + t; D[3 * i + 1] = ab; D[3 * i + 2] = bb + t;
        q[2 * i] = qa + pull * Q[2 * i]; q[2 * i + 1] = qb + pull * Q[2 * i + 1];
      }
      for (let i = 1; i < nr; i++) {                              // 2 x 2 blocks on three diagonals: down, then back up
        const j = 3 * i - 3, d = TIE / (D[j] * D[j + 2] - D[j + 1] ** 2), ia = D[j + 2] * d, ib = -D[j + 1] * d, ic = D[j] * d, x = q[2 * i - 2], y = q[2 * i - 1];
        D[3 * i] -= TIE * ia; D[3 * i + 1] -= TIE * ib; D[3 * i + 2] -= TIE * ic; q[2 * i] += ia * x + ib * y; q[2 * i + 1] += ib * x + ic * y;
      }
      for (let i = nr - 1; i >= 0; i--) {
        const j = 3 * i, up = i < nr - 1 ? TIE : 0, d = D[j] * D[j + 2] - D[j + 1] ** 2, x = q[2 * i] + (up && up * W[2 * i + 2]), y = q[2 * i + 1] + (up && up * W[2 * i + 3]);
        W[2 * i] = (D[j + 2] * x - D[j + 1] * y) / d; W[2 * i + 1] = (D[j] * y - D[j + 1] * x) / d;
      }
    }
    return { W, off, known: used > 0 || !!L };
  }

  // ---- 3. the nodes of a grid: where they lie from the radar, and what it measured there ----
  // One window or the whole sweep, h metres between nodes. What the steps below fill in: sa, ca, r, m, f, calm (gather), ub, vb, e (ground), all (seek),
  // A, Q, a, b (solve), d (reach).
  const grid = (x0, y0, s, nx, ny, h) => ({ x0, y0, s, nx, ny, h, calm: null, sa: null, ca: null, r: null, m: null, f: null, ub: null, vb: null, e: null, all: null,
    A: null, Q: null, a: null, b: null, d: null });
  function polar(S, x, y) {                                       // world position -> ground range, azimuth, and how much more the beam points round by then
    const p = Math.atan(Math.sinh((.5 - y) * TAU)), dl = (x * 360 - 180 - S.lon) * RAD, s2 = Math.sin(p), c2 = Math.cos(p), sl = Math.sin(dl), cl = Math.cos(dl), { s1, c1 } = S;
    const E = sl * c2, N = c1 * s2 - s1 * c2 * cl, az = Math.atan2(E, N);
    return { d: RE * Math.atan2(Math.hypot(E, N), s1 * s2 + c1 * c2 * cl), az: az < 0 ? az + TAU : az, turn: Math.atan2(sl * c1, c1 * s2 * cl - s1 * c2) - az };
  }
  const slant = (S, d) => KA * Math.sin(d / KA) / Math.cos(S.el + d / KA);
  // Beam direction (sa, ca), slant range r, mean m of the believed gates in the node's own square, the share f of it they fill, and how calm it is there.
  // Positions are worked out for every eighth node; between those a straight line is good to a few parts in a thousand of a step.
  function gather(S, G) {
    const { C, n, ng, r0, dr, ce, T } = S, { nx, ny, h } = G, N = nx * ny, dth = TAU / n,
      cx = Math.ceil((nx - 1) / 8) + 2, cy = Math.ceil((ny - 1) / 8) + 2, P = new Float64Array(cx * cy * 4), L = new Float64Array(cx * 4);
    const sa = G.sa = new Float32Array(N), ca = G.ca = new Float32Array(N), m = G.m = new Float32Array(N), f = G.f = new Float32Array(N), rg = G.r = new Float32Array(N),
      qt = G.calm = new Float32Array(N).fill(1), { cg, ca: cc, mg, ma, calm } = S.K, Hg = Math.max(.5, h / 2 / dr), sg = Math.max(1, Math.floor(Hg / 3));
    for (let j = 0, k = 0; j < cy; j++) for (let i = 0; i < cx; i++, k += 4) {
      const q = polar(S, G.x0 + i * 8 * G.s, G.y0 + j * 8 * G.s); P[k] = q.d * Math.sin(q.az); P[k + 1] = q.d * Math.cos(q.az); P[k + 2] = Math.cos(q.turn); P[k + 3] = Math.sin(q.turn);
    }
    for (let j = 0, k = 0; j < ny; j++) {
      const c = (j >> 3) * cx * 4, fy = (j & 7) / 8; for (let q = 0; q < cx * 4; q++) L[q] = P[c + q] + (P[c + cx * 4 + q] - P[c + q]) * fy;
      for (let i = 0; i < nx; i++, k++) {
        const o = (i >> 3) * 4, t = (i & 7) / 8,
          X = L[o] + (L[o + 4] - L[o]) * t, Y = L[o + 1] + (L[o + 5] - L[o + 1]) * t,
          gc = L[o + 2] + (L[o + 6] - L[o + 2]) * t, gs = L[o + 3] + (L[o + 7] - L[o + 3]) * t;
        const d = Math.sqrt(X * X + Y * Y) + 1e-6, sz = X / d, cz = Y / d, q = d / 2000, b = q < 498 ? q | 0 : 498, r = T[b] + (T[b + 1] - T[b]) * (q - b), gf = (r - r0) / dr;
        sa[k] = sz * gc + cz * gs; ca[k] = cz * gc - sz * gs; rg[k] = r; if (gf > ng + Hg || gf < -Hg) continue;
        const af = Math.atan2(X, Y) / dth - .5, Ha = Math.min(n / 8, Math.max(.5, h / 2 / (r * dth))), da = Math.max(1, Math.floor(Ha / 3)),
          g0 = Math.max(0, Math.ceil(gf - Hg - .5)), g1 = Math.min(ng - 1, Math.floor(gf + Hg + .5)), a1 = af + Ha + .5;
        let sw = 0, sv = 0, tw = 0;
        for (let a = Math.ceil(af - Ha - .5); a <= a1; a += da) {
          const wa = Math.min(1, Ha + .5 - Math.abs(a - af)); if (wa <= 0) continue; const i0 = (a < 0 ? a + n : a >= n ? a - n : a) * ng;
          for (let g = g0; g <= g1; g += sg) {
            const w = wa * Math.min(1, Hg + .5 - Math.abs(g - gf)); if (w <= 0) continue; tw += w;
            const x = C[i0 + g]; if (x & 1) { sw += w; sv += w * (x >> 1); }
          }
        }
        if (sw < .3) continue; m[k] = sv / sw / 20 / ce; f[k] = sw / tw; qt[k] = calm[Math.min(ma - 1, (af < 0 ? af + n : af) / cc | 0) * mg + clamp(gf / cg | 0, 0, mg - 1)];
      }
    }
    return G;
  }
  function ground(S, G, B = S.B) {                                // the background at the nodes, and e: what it leaves of the measurements
    const { W, off } = B, { per, nr } = S.Z, { r, sa, ca, m, f } = G, N = r.length, K = 1 / (per * S.dr),
      ub = G.ub = G.ub || new Float32Array(N), vb = G.vb = G.vb || new Float32Array(N), e = G.e = new Float32Array(N);
    for (let k = 0; k < N; k++) {
      const t = clamp((r[k] - S.r0) * K - .5, 0, nr - 1.001), b = t | 0, q = t - b, i = 2 * b, u = ub[k] = W[i] + (W[i + 2] - W[i]) * q, v = vb[k] = W[i + 1] + (W[i + 3] - W[i + 1]) * q;
      if (f[k]) e[k] = m[k] - off[b] - u * sa[k] - v * ca[k];
    }
    return G;
  }

  // ---- 4. couplets: round vortices fitted to e. Speed v * 2r / (1 + r²), r in core radii, cyclonic when v > 0 ----
  const V0 = 7;                                                   // the least speed worth calling one, m/s
  const edge = r => (7 + 7 * ease(4000, 10000, r)) ** 2;          // where its wind ends, in core radii, squared: further out for a hurricane
  function fitAt(G, cx, cy, R) {                                  // least squares: e = c0 + v * turning + d * spreading, over 2.5 core radii
    const { nx, ny, h, e, f, sa, ca } = G, q = R / h, st = Math.max(1, Math.floor(q / 2.5)), n = Math.ceil(2.5 * q / st),
      ci = Math.round(cx), cj = Math.round(cy), k0 = clamp(cj, 0, ny - 1) * nx + clamp(ci, 0, nx - 1), s0 = sa[k0], c0 = ca[k0];
    let w0 = 0, w1 = 0, w2 = 0, w11 = 0, w12 = 0, w22 = 0, y0 = 0, y1 = 0, y2 = 0, yy = 0, tot = 0, near = 0, all = 0,
      l1 = 0, l2 = 0, l3 = 0, r1 = 0, r2 = 0, r3 = 0, e1 = 0, e2 = 0, e3 = 0, o1 = 0, o2 = 0;
    for (let dj = -n; dj <= n; dj++) for (let di = -n; di <= n; di++) {
      const i = ci + di * st, j = cj + dj * st, x = (i - cx) / q, y = (cy - j) / q, z = x * x + y * y; if (z > 6.25) continue;
      const om = 1 - .096 * z; tot += om; if (z < 2.25) all++; if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
      const k = j * nx + i, w = Math.min(1, f[k] * 1.5) * om; if (!w) continue; if (z < 2.25) near += Math.min(1, f[k] * 2);
      const s = sa[k], c = ca[k], p = 2 / (1 + z), t = p * (x * c - y * s), u = p * (x * s + y * c), v = e[k], wt = w * t, wv = w * v;
      w0 += w; w1 += wt; w2 += w * u; w11 += wt * t; w12 += wt * u; w22 += w * u * u; y0 += wv; y1 += wv * t; y2 += wv * u; yy += wv * v;
      if (t < 0) { l1 += wt; l2 += wv * t; l3 += wt * t; } else { r1 += wt; r2 += wv * t; r3 += wt * t; }     // each half alone
      if (Math.abs(x * s0 + y * c0) > 1.4) { e1 += wt * t; e2 += wv * t; e3 += wt; } if (z > 3.2) { o1 += w; o2 += wv; }   // the ends along the beam, and the rim
    }
    if (w0 < tot * .45 || near < all * .6) return null;
    const m1 = w1 / w0, m2 = w2 / w0, a = w11 - w1 * m1, b = w12 - w1 * m2, c = w22 - w2 * m2,
      p = y1 - y0 * m1, q2 = y2 - y0 * m2, D = a * c - b * b, Z = yy - y0 * y0 / w0;
    if (D <= 1e-6 * a * c || Z <= 0) return null;
    const v = (p * c - q2 * b) / D, d = (q2 * a - p * b) / D, k = y0 / w0 - v * m1 - d * m2;
    return { cx, cy, R, v, d, c0: k, ev: (v * p + d * q2) / Z, evr: v * p / Z, left: l3 > 0 ? (l2 - k * l1) / l3 / v : 0, right: r3 > 0 ? (r2 - k * r1) / r3 / v : 0,
      end: e1 > .02 * w11 ? (e2 - k * e3) / e1 / v : 1, off: o1 > 0 ? Math.abs(k - o2 / o1) / Math.abs(v) : 0, cov: w0 / tot };
  }
  const worth = F => F ? Math.abs(F.v) * Math.min(1, F.evr * 1.2) * Math.pow(F.R, .15) : -1;
  // How rough e is round about, and on: how much more of the shear goes on 2.5 to 5 radii away (of 900 m at least) than a round vortex leaves there,
  // along the best line on either side: 0 for a vortex, 1 for a front.
  function around(G, F) {
    const { nx, ny, h, e, f, sa, ca, all } = G, { cx, cy, R } = F, q = R / h, l = Math.max(R, 900) / h, ci = Math.round(cx), cj = Math.round(cy),
      k0 = clamp(cj, 0, ny - 1) * nx + clamp(ci, 0, nx - 1), s = sa[k0], c = ca[k0],
      st = Math.max(1, Math.floor(q / 1.5)), n = Math.ceil(5 * q / st), v = [];
    for (let dj = -n; dj <= n; dj++) for (let di = -n; di <= n; di++) {
      const i = ci + di * st, j = cj + dj * st, z = (di * di + dj * dj) * st * st / q / q; if (z < 4.8 || z > 25 || i < 1 || j < 1 || i >= nx - 1 || j >= ny - 1) continue;
      const k = j * nx + i; if (f[k] && f[k - 1] && f[k + 1] && f[k - nx] && f[k + nx]) v.push(Math.abs(e[k] - (e[k - 1] + e[k + 1] + e[k - nx] + e[k + nx]) / 4));
    }
    v.sort((a, b) => a - b); F.rough = v.length > 6 ? v[v.length * .7 | 0] : 1.5; F.on = 0;
    const side = (u, w, cs, sn, sg) => {                          // mean of e beside the line, u radii along it
      let m = 0, t = 0;
      for (let a = -.6; a < .7; a += .6) for (let b = .5; b < 1.6; b += .5) {
        const x = (w + sg * b) * cs + (u + a) * sn, y = (u + a) * cs - (w + sg * b) * sn, i = Math.round(cx + (x * c + y * s) * l), j = Math.round(cy - (y * c - x * s) * l);
        if (i >= 0 && j >= 0 && i < nx && j < ny && f[j * nx + i]) { m++; t += all[j * nx + i]; }
      }
      return m > 2 ? t / m : NaN;
    };
    const jump = (u, cs, sn) => {
      let top = NaN;
      for (const w of [-.8, 0, .8]) { const d = (side(u, w, cs, sn, 1) - side(u, w, cs, sn, -1)) * Math.sign(F.v); if (!(d <= top)) top = d === d ? d : top; }
      return top;
    };
    const goes = [NaN, NaN];
    for (let a = -4; a <= 4; a++) for (let b = 0; b < 2; b++) {
      const cs = Math.cos(a * .2), sn = Math.sin(a * .2); let t = 0, m = 0;
      for (const u of [2.5, 3.3, 4.1, 5]) {
        const p = jump(b ? -u : u, cs, sn), z = 4 / (2 + (u * l / q) ** 2);
        if (p === p) { t += clamp((p / Math.abs(F.v) - z) / (1.5 - z), 0, 1); m++; }
      }
      if (m && !(goes[b] > t / m)) goes[b] = t / m;
    }
    const [A, B] = goes; F.on = A === A && B === B ? Math.min(A, B) : 1.35 * (A === A ? A : B || 0);   // half the story counts for more
  }
  // How sure it is a vortex, 0 to 1: strong for its size, for the width of the beam, for the share of it that was seen and for the noise there, well
  // fitted, both halves alike, no stronger at the ends, centred on the air around it, more turning than spreading, and no piece of a front. The other
  // way round is rare: ask for more. A large one has to fit better in the end, since a front or a jet looks like half of one. Clear-air scans fold every 20 to
  // 30 m/s: a small one there is a mistake in the unfolding.
  function trust(S, G, F) {
    if (!F || S.nyq < 16 && F.R < 2500) return 0;
    const V = Math.abs(F.v), wide = G.r[clamp(Math.round(F.cy), 0, G.ny - 1) * G.nx + clamp(Math.round(F.cx), 0, G.nx - 1)] * TAU / S.n;
    const need = V0 + (F.v < 0 ? 4 : 0) + 2.5 * clamp((1500 - F.R) / 900, 0, 1) + 12 * (1 - F.cov) + 6 * ease(900, 1400, wide) * (1 - ease(.5, .8, F.R / wide)); if (V < need) return 0;
    const big = S.firm ? ease(3000, 8000, F.R) : 0, m = ease(.5 + .35 * big, .75 + .15 * big, F.ev + (F.evr - F.ev) * big) * ease(.3, .55, Math.min(F.left, F.right))
      * (1 - ease(1.45, 1.9, F.end)) * (1 - ease(.15, .32, F.off)) * ease(.5, 1, V / (Math.abs(F.d) + 1e-6)); if (m < .02) return 0;
    around(G, F); const lim = .33 + .09 * ease(1, 2.5, F.R / wide);             // one no wider than the beam says little about what lies along it
    return m * ease(need, need + 4.5, V - 2.5 * Math.max(0, F.rough - .8)) * (1 - ease(lim, lim + .14, F.on));
  }
  function refine(G, F, lo, hi) {                                 // walk to the best centre and size
    let best = F, g0 = worth(F), step = Math.max(.5, F.R / G.h * .35), sr = 1.35;
    for (let it = 0; it < 7 && step >= .12; it++) {
      let moved = false;
      for (let d = 0; d < 6; d++) {
        const R = best.R * (d === 4 ? sr : d === 5 ? 1 / sr : 1); if (R < lo * G.h || R > hi * G.h) continue;
        const T = fitAt(G, best.cx + (d === 0 ? step : d === 1 ? -step : 0), best.cy + (d === 2 ? step : d === 3 ? -step : 0), R), g = worth(T);
        if (g > g0 && T.v * F.v > 0) { best = T; g0 = g; moved = true; }
      }
      if (!moved) { step /= 2; sr = Math.sqrt(sr); }
    }
    return best;
  }
  function ragged({ K, r0, dr }, r, az, R) {                      // the share of gates among birds, 0 to 1, in the ring from 2 to 5 core radii (or 4 km)
    const { P, calm, cg, ca, mg, ma } = K, D = Math.max(5 * R, 4000), lg = dr * cg, la = r * TAU / ma, g0 = (r - r0) / lg - .5, a0 = az / TAU * ma - .5,
      da = Math.min(ma / 2 - 1, D / la), dg = D / lg; let b = 0, p = 20;
    for (let g = Math.max(0, Math.ceil(g0 - dg)); g <= Math.min(mg - 1, g0 + dg); g++) for (let a = Math.ceil(a0 - da); a <= a0 + da; a++) {
      const z = Math.hypot((g - g0) * lg, (a - a0) * la), c = ((a + ma) % ma) * mg + g; if (z > 2 * R && z < D) { b += P[c] * (1 - calm[c]); p += P[c]; }
    }
    return b / p;
  }
  // How much of its wind is still there 2 to 5 core radii away across the beam, on the better side. Beside an aircraft there is none.
  function tail({ C, n, ng, r0, dr, ce }, F, r, az, w, R, U) {
    const a0 = az / (TAU / n) - .5, g0 = (r - r0) / dr, na = Math.min(n / 4, Math.ceil(5 * R / w)), ne = Math.ceil(5 * R / dr),
      da = Math.max(1, na / 12 | 0), dg = Math.max(1, ne / 12 | 0), V = [[], []], T = [0, 0];
    for (let a = Math.ceil(a0 - na); a <= a0 + na; a += da) for (let g = Math.max(0, Math.ceil(g0 - ne)); g <= Math.min(ng - 1, g0 + ne); g += dg) {
      const x = (a - a0) * w / R, y = (g - g0) * dr / R, z = x * x + y * y; if (z < 4 || z > 25 || Math.abs(y) > Math.abs(x)) continue;
      const c = C[((a % n + n) % n) * ng + g], b = x > 0 ? 1 : 0; if (c > RF && c & 1) { V[b].push((c >> 1) / 20 / ce - U); T[b] += 2 * x / (1 + z); }
    }
    return Math.max(...V.map((v, b) => v.length < 4 ? -1 : v.sort((p, q) => p - q)[v.length >> 1] / F.v * v.length / T[b]));
  }
  // Looks at the gates themselves, believed or not: how much of what they say the vortex accounts for; whether the shear is only a mistake in the
  // unfolding, where neighbours differ by next to nothing or by a whole fold; and whether nearly all of them lie on two levels, as beside a front,
  // where the sea shines through the rain, or at the edge of a patch folded wrongly. In a vortex the speeds between are there too.
  // Nor is a gate beside one that an earlier pulse hides to be trusted, nor a weak one among birds, nor a couplet of a few gates in air that does not turn
  // around it (an aircraft), nor a strong one in broken echo, since nothing says how to unfold patches that do not touch (dust, chaff).
  function proof(S, G, F) {
    const { C, n, ng, r0, dr, ce, nyq } = S, k = clamp(Math.round(F.cy), 0, G.ny - 1) * G.nx + clamp(Math.round(F.cx), 0, G.nx - 1), s = Math.abs(F.v);
    const { d, az } = polar(S, G.x0 + F.cx * G.s, G.y0 + F.cy * G.s), r = slant(S, d), w = r * TAU / n, U = G.ub[k] * G.sa[k] + G.vb[k] * G.ca[k], R = Math.max(F.R, w * .75, dr);
    const a0 = az / (TAU / n) - .5, g0 = (r - r0) / dr, na = Math.min(n / 4, Math.ceil(2 * R / w)), ne = Math.ceil(2 * R / dr), da = Math.max(1, na / 8 | 0), dg = Math.max(1, ne / 8 | 0);
    const H = new Uint16Array(512), bin = 4 / Math.max(2, .35 * s), four = i => H[i] + H[i - 1] + H[i - 2] + H[i - 3];
    let all = 0, m = 0, X = 0, Y = 0, Z = 0, some = 0, flips = 0, by = 0, a = 3, b = 0;
    const pair = (c, q) => { if (q <= RF) return; const j = Math.abs((c >> 1) - (q >> 1)) / 40 / nyq; if (j > .85 && j < 1.15) flips++; else if (j > .16) some++; };
    for (let a = Math.ceil(a0 - na); a <= a0 + na; a += da) for (let g = Math.max(0, Math.ceil(g0 - ne)); g <= Math.min(ng - 1, g0 + ne); g += dg) {
      const x = (a - a0) * w / R, y = (g - g0) * dr / R, z = x * x + y * y, i = ((a % n + n) % n) * ng + g; if (z > 4) continue;
      const c = C[i], c1 = C[i + 1], c2 = C[i - 1], c3 = C[i + ng < C.length ? i + ng : g], c4 = C[i >= ng ? i - ng : i + C.length - ng];
      if (c <= RF) { if ((c1 > RF) + (c2 > RF) + (c3 > RF) + (c4 > RF) < 3) all++; continue; }                         // a single missing gate is no gap
      if (g < ng - 1) pair(c, c1); pair(c, c3); if (c1 === RF || c2 === RF || c3 === RF || c4 === RF) by++;
      const v = (c >> 1) / 20 / ce - U; let t = Math.abs(v - F.c0 - 2 / (1 + z) * (F.v * x + F.d * y));
      if (t > nyq) t = Math.abs(t - 2 * nyq * Math.round(t / (2 * nyq))); m++; all++; X += v; Y += v * v; Z += t * t; H[clamp(Math.round(v * bin) + 256, 0, 511)]++;
    }
    if (m < 7) return 0; for (let i = 3; i < 512; i++) if (four(i) > four(a)) a = i; for (let i = 3; i < 512; i++) if (Math.abs(i - a) > 3) b = Math.max(b, four(i));
    const birds = 30 * ragged(S, r, az, F.R), torn = ease(.6, .9, s / nyq) * (1 - ease(10000, 16000, F.R)) * (1 - ease(.55, .78, m / all)),
      few = (1 - ease(1.7, 2.4, F.R / w)) * (1 - ease(700, 1100, F.R)), plane = few && few * (1 - ease(.4, .55, tail(S, F, r, az, w, R, U)));
    return ease(.2, .45, 1 - Z / (Y - X * X / m + 1e-6)) * (1 - ease(.3, .6, flips / (some + 3))) * (1 - ease(.6, .78, (four(a) + b) / m)) * (1 - ease(.11, .2, by / m))
      * ease(birds, birds + 5, s) * (1 - torn) * (1 - plane);
  }
  function placed(S, G, F) {                                      // as it is kept: world position, metres east and north of the radar, core radius, speed, trust
    const x = G.x0 + F.cx * G.s, y = G.y0 + F.cy * G.s, p = polar(S, x, y);
    let m = trust(S, G, F) * ease(1.2, 2, p.d / F.R); if (m > .02) m *= proof(S, G, F);      // one around the radar itself would not show
    return { x, y, r: F.R, v: F.v, m, E: p.d * Math.sin(p.az), N: p.d * Math.cos(p.az) };
  }
  function spin(G, list, sign, e, u, v) {                         // adds the vortices' wind to u and v, or its share along the beam to e
    const { nx, ny, h, sa, ca } = G;
    for (const q of list) {
      const cx = (q.x - G.x0) / G.s, cy = (q.y - G.y0) / G.s, R = Math.max(q.r, .8 * h), V = sign * q.v * q.m * q.r / R, z = R / h,
        Z = edge(q.r), w = Math.sqrt(Z) * z, i0 = Math.max(0, Math.ceil(cx - w)), i1 = Math.min(nx - 1, Math.floor(cx + w));
      for (let j = Math.max(0, Math.ceil(cy - w)), j1 = Math.min(ny - 1, Math.floor(cy + w)); j <= j1; j++) for (let i = i0, k = j * nx + i0; i <= i1; i++, k++) {
        const x = (i - cx) / z, y = (cy - j) / z, r2 = x * x + y * y; if (r2 >= Z) continue;
        const t = 1 - r2 / Z, p = V * 2 / (1 + r2) * t * t;
        if (e) e[k] += p * (x * ca[k] - y * sa[k]); else { u[k] -= p * y; v[k] += p * x; }
      }
    }
  }
  function shear({ nx, ny, e, f, sa, ca }) {                       // across the beam
    const sh = new Float32Array(nx * ny);
    for (let j = 1; j < ny - 1; j++) for (let i = 1, k = j * nx + 1; i < nx - 1; i++, k++) {
      if (!f[k - 1] || !f[k + 1] || !f[k - nx] || !f[k + nx]) continue; let a = e[k + 1] - e[k - 1], b = e[k - nx] - e[k + nx];
      if (f[k - nx + 1] && f[k - nx - 1] && f[k + nx + 1] && f[k + nx - 1]) {
        const x = e[k - nx + 1] - e[k + nx - 1], y = e[k + nx + 1] - e[k - nx - 1];
        a = (a * 2 + x + y) / 4; b = (b * 2 + x - y) / 4;
      }
      sh[k] = a * ca[k] - b * sa[k];
    }
    return sh;
  }
  const crest = (sh, nx, k, x) => { for (let q = k - 2 * nx; q <= k + 2 * nx; q += nx) for (let p = q - 2; p <= q + 2; p++) if (Math.abs(sh[p]) > x) return false; return true; };
  function peaks(sh, nx, ny) {
    const out = [];
    for (let j = 2; j < ny - 2; j++) for (let i = 2, k = j * nx + 2; i < nx - 2; i++, k++) { const x = Math.abs(sh[k]); if (x >= 7 && crest(sh, nx, k, x)) out.push([x, i, j]); }
    return out.sort((a, b) => b[0] - a[0]).slice(0, 24);
  }
  function seek(S, G, list) {                                     // fits again what coarser grids found, then looks for more
    const { nx, ny, h } = G, e0 = G.all = G.e, e = G.e = Float32Array.from(e0); spin(G, list, -1, e);
    const whole = (cx, cy, R) => { const z = 4.1 * R / h; return G === S.top || cx > z && cy > z && cx < nx - 1 - z && cy < ny - 1 - z; };   // enough around it to judge
    for (const q of list) {
      const cx = (q.x - G.x0) / G.s, cy = (q.y - G.y0) / G.s; if (q.r > 7 * h && G !== S.top || !whole(cx, cy, q.r)) continue;
      spin(G, [q], 1, e); const F = fitAt(G, cx, cy, Math.max(q.r, 1.2 * h));
      if (F && F.v * q.v > 0) {                                   // a tighter one may fit better but be less sure: then keep the wide one
        const a = placed(S, G, refine(G, F, 1.1, 9)), b = a.m < .9 ? placed(S, G, F) : a; Object.assign(q, Math.abs(a.v * a.m) < Math.abs(b.v * b.m) ? b : a);
      }
      spin(G, [q], -1, e);
    }
    list = list.filter(q => q.m > .02);
    const same = (p, q) => Math.hypot(p.E - q.E, p.N - q.N) < .8 * Math.max(p.r, q.r) && !(p.r > 3 * q.r && Math.abs(q.v) > Math.abs(p.v));   // a tornado inside a wide one is its own
    for (const [, i, j] of peaks(shear(G), nx, ny)) {
      let F = null; for (const R of [1.2, 1.8, 2.7]) { const T = fitAt(G, i, j, R * h); if (worth(T) > worth(F)) F = T; } if (!F || Math.abs(F.v) < V0) continue;
      F = refine(G, F, 1.1, 6); if (!whole(F.cx, F.cy, F.R)) continue;
      const q = placed(S, G, F); if (q.m < .02 || list.some(p => same(p, q))) continue;
      list.push(q); spin(G, [q], -1, e);
    }
    G.e = e0; return list;
  }

  // ---- 5. the smooth rest: agrees with the measurements and bends as little as they allow ----
  function blur(A, nx, ny, r) {                                   // running mean over 2r + 1 nodes each way
    const d = 1 / (2 * r + 1), T = new Float32Array(nx), B = A.slice(), s = new Float64Array(nx);
    for (let j = -r; j <= r; j++) for (let i = 0, q = clamp(j, 0, ny - 1) * nx; i < nx; i++) s[i] += B[q + i];
    for (let j = 0; j < ny; j++) {
      const q = j * nx, a = Math.min(ny - 1, j + r + 1) * nx, b = Math.max(0, j - r) * nx;
      for (let i = 0; i < nx; i++) { A[q + i] = s[i] * d; s[i] += B[a + i] - B[b + i]; }
    }
    for (let j = 0; j < ny; j++) {
      const q = j * nx; let t = 0; for (let i = 0; i < nx; i++) T[i] = A[q + i]; for (let i = -r; i <= r; i++) t += T[clamp(i, 0, nx - 1)];
      for (let i = 0; i < nx; i++) { A[q + i] = t * d; t += T[Math.min(nx - 1, i + r + 1)] - T[Math.max(0, i - r)]; }
    }
  }
  function lift(X, G, Y, U) {                                     // adds the values Y of grid U to X on grid G, bilinear
    const { nx, ny } = G, ux = U.nx, q = G.s / U.s, ax = (G.x0 - U.x0) / U.s, ay = (G.y0 - U.y0) / U.s, I = new Int32Array(nx), F = new Float64Array(nx);
    for (let i = 0; i < nx; i++) { const x = clamp(ax + i * q, 0, ux - 1.001); I[i] = x; F[i] = x - I[i]; }
    for (let j = 0, k = 0; j < ny; j++) {
      const y = clamp(ay + j * q, 0, U.ny - 1.001), j0 = (y | 0) * ux, fy = y - (y | 0);
      for (let i = 0; i < nx; i++, k++) { const p = j0 + I[i], fx = F[i], a = Y[p], b = Y[p + ux], c = a + (Y[p + 1] - a) * fx; X[k] += c + (b + (Y[p + ux + 1] - b) * fx - c) * fy; }
    }
    return X;
  }
  // Minimises  sum wo (a sa + b ca - e)² + bending, where bending = al (|grad a|² + |grad b|²) + kp div². How dear spreading is against turning (1 to 30)
  // is read off e itself: a wind that only turns changes three times as much across the beam as along it, one that only spreads the other way round.
  function slopes({ nx, ny, h, e, f, sa, ca, r, calm }, S, A, Q) {      // squares of what e changes per metre across the beam and along it, less what noise would do
    const dth = TAU / S.n, nz0 = 4 / (h * h * Math.max(1, h / S.dr));
    for (let j = 0, k = 0; j < ny - 1; j++, k++) for (let i = 0; i < nx - 1; i++, k++) {
      const k2 = k + nx; if (!f[k] || !f[k + 1] || !f[k2] || !f[k2 + 1]) continue;
      const p = e[k2 + 1] - e[k], q = e[k + 1] - e[k2], ex = (p + q) / 2 / h, ey = (q - p) / 2 / h,
        ga = ex * ca[k] - ey * sa[k], gr = ex * sa[k] + ey * ca[k], nz = nz0 / (Math.max(1, h / (r[k] * dth)) * f[k]);
      A[k] = Math.max(0, ga * ga - nz) * calm[k]; Q[k] = Math.max(0, gr * gr - nz) * calm[k];
    }
  }
  function weigh({ h, f, r, calm, A, Q }, N, al, kp, wo) {
    for (let k = 0; k < N; k++) {
      const p = A[k] + 6.25e-7, q = Q[k] + 3.75e-7, x = 3 * p - q, y = 3 * q - p, R = y <= 0 ? 30 : x <= 0 ? 1 : clamp(x / y, 1, 30), L = Math.max(250, .0058 * r[k]);
      al[k] = 1 / (1 + (A[k] + Q[k]) * 6944); kp[k] = al[k] * (R - 1) * .25; wo[k] = f[k] * calm[k] * h * h / (L * L);      // stiffness halves at a shear of .012 / s
    }
  }
  function solve(S, G, up, its) {
    const { nx, ny, h } = G, N = nx * ny, A = G.A = new Float32Array(N), Q = G.Q = new Float32Array(N), a = G.a = new Float32Array(N), b = G.b = new Float32Array(N);
    slopes(G, S, A, Q); blur(A, nx, ny, 2); blur(Q, nx, ny, 2); if (up) { lift(A, G, up.A, up); lift(Q, G, up.Q, up); lift(a, G, up.a, up); lift(b, G, up.b, up); }
    const K = { N, nx, ny, al: null, kp: null, wo: null, ra: null, rb: null, pa: null, pb: null, qa: null, qb: null, M: null, O: null, P: null, A: null, B: null, D: null };
    for (const q in K) if (!K[q]) K[q] = room('cg' + q, Float32Array, N);
    weigh(G, N, K.al, K.kp, K.wo); blocks(K, G, h * h / 1.6e9, !!up); cg(K, a, b, its); return G;
  }
  // Conjugate gradients, 2 x 2 blocks for a head start. A, B, D: what the measurements ask for; M, O, P: the inverse of the whole block at a node.
  function blocks({ N, nx, ny, al, kp, wo, ra, rb, M, O, P, A, B, D }, { e, sa, ca }, cb, held) {
    const X = nx - 1, Y = ny - 1;
    for (let k = 0; k < N; k++) {
      const x = wo[k] * sa[k], y = wo[k] * ca[k]; M[k] = A[k] = x * sa[k] + cb; O[k] = B[k] = x * ca[k]; P[k] = D[k] = y * ca[k] + cb; ra[k] = x * e[k]; rb[k] = y * e[k];
    }
    bends(X, Y, nx, al, kp, M, O, P);
    for (let k = 0; k < N; k++) { const d = 1 / (M[k] * P[k] - O[k] * O[k]), t = M[k]; M[k] = P[k] * d; P[k] = t * d; O[k] = -O[k] * d; }
    if (!held) return;                                            // else the edge keeps the coarser grid's answer
    for (let i = 0; i < nx; i++) { const k = N - 1 - i; M[i] = O[i] = P[i] = M[k] = O[k] = P[k] = 0; }
    for (let i = 0; i < N; i += nx) { const k = i + X; M[i] = O[i] = P[i] = M[k] = O[k] = P[k] = 0; }
  }
  function bends(X, Y, nx, al, kp, M, O, P) {                     // adds the bending to the blocks
    const both = (k, x) => { M[k] += x; P[k] += x; };
    for (let j = 0; j < Y; j++) {
      let k = j * nx;
      for (let i = 0; i < X; i++, k++) {
        const w = al[k], x = kp[k], y = w + x, z = w + y; M[k] += z; P[k] += z; O[k] -= x; M[k + 1] += y; P[k + 1] += y; O[k + 1] += x;
        M[k + nx] += y; P[k + nx] += y; O[k + nx] += x; M[k + nx + 1] += x; P[k + nx + 1] += x; O[k + nx + 1] -= x;
      }
      both(k, al[k]); both(k + nx, al[k]);
    }
    for (let i = 0, k = Y * nx; i < X; i++, k++) { both(k, al[k]); both(k + 1, al[k]); }
  }
  function along({ nx, pa, pb, qa, qb, A, B, D }, j, g) {         // the next direction p = q + g p along a row, and in q what the measurements make of it; returns p . q
    let sum = 0;
    for (let k = j * nx, end = k + nx; k < end; k++) {
      const x = qa[k] + g * pa[k], y = qb[k] + g * pb[k], t = A[k] * x + B[k] * y, u = B[k] * x + D[k] * y; pa[k] = x; pb[k] = y; qa[k] = t; qb[k] = u; sum += x * t + y * u;
    }
    return sum;
  }
  function across({ nx, pa, pb, qa, qb, al, kp }, j) {            // adds the bending between two rows
    const X = nx - 1; let k = j * nx, a0 = pa[k], b0 = pb[k], a2 = pa[k + nx], b2 = pb[k + nx], u = 0, v = 0, z = 0, sum = 0;      // u, v, z: what a cell leaves for the next
    for (let i = 0; i < X; i++, k++) {
      const w = al[k], a1 = pa[k + 1], b1 = pb[k + 1], a3 = pa[k + nx + 1], b3 = pb[k + nx + 1],
        e1 = a1 - a0, e2 = b1 - b0, e3 = a2 - a0, e4 = b2 - b0, dv = e1 + a3 - a2 + b0 + b1 - b2 - b3, d1 = w * e1, d2 = w * e2, d3 = w * e3, d4 = w * e4, d = kp[k] * dv;
      sum += d1 * e1 + d2 * e2 + d3 * e3 + d4 * e4 + d * dv;
      qa[k] += u - d1 - d3 - d; qb[k] += v + d - d2 - d4; u = d1 + d; v = d2 + d;
      qa[k + nx] += z + d3 - d; qb[k + nx] += d4 - d - z; z = d;
      a0 = a1; b0 = b1; a2 = a3; b2 = b3;
    }
    const w = al[k], e3 = a2 - a0, e4 = b2 - b0; qa[k] += u - w * e3; qb[k] += v - w * e4; qa[k + nx] += z + w * e3; qb[k + nx] += w * e4 - z; return sum + w * (e3 * e3 + e4 * e4);
  }
  function last({ nx, ny, pa, pb, qa, qb, al }) {                 // and along the last row
    let sum = 0;
    for (let i = 1, k = (ny - 1) * nx; i < nx; i++, k++) {
      const w = al[k], e1 = pa[k + 1] - pa[k], e2 = pb[k + 1] - pb[k]; sum += w * (e1 * e1 + e2 * e2);
      qa[k] -= w * e1; qa[k + 1] += w * e1; qb[k] -= w * e2; qb[k + 1] += w * e2;
    }
    return sum;
  }
  function op(K, g) { let sum = along(K, 0, g); for (let j = 1; j < K.ny; j++) sum += along(K, j, g) + across(K, j - 1); return sum + last(K); }       // q = all of it times p; returns p . q
  function left({ N, ra, rb, qa, qb, M, O, P }, t) {              // what is left after a step of t, and in q the same with the blocks taken out; returns their product
    let sum = 0;
    for (let k = 0; k < N; k++) {
      const x = ra[k] - t * qa[k], y = rb[k] - t * qb[k], u = M[k] * x + O[k] * y, v = O[k] * x + P[k] * y; ra[k] = x; rb[k] = y; qa[k] = u; qb[k] = v; sum += u * x + v * y;
    }
    return sum;
  }
  function go(a, p, t) { for (let k = 0; k < a.length; k++) a[k] += t * p[k]; }
  function cg(K, a, b, its) {
    const { pa, pb, qa, qb } = K; pa.fill(0); pb.fill(0); qa.set(a); qb.set(b); op(K, 0); let rz = left(K, 1); pa.fill(0); pb.fill(0);      // the first guess goes through as if it were a direction
    for (let it = 0, g = 0, end = Math.max(1e-9, 1e-6 * rz); it < its && rz > end; it++) { const t = rz / op(K, g), was = rz; go(a, pa, t); go(b, pb, t); rz = left(K, t); g = rz / was; }
  }
  function pass(d, nx, ny, a, b, s) {                             // one way over the grid (s: 1 or -1), each node no farther than its neighbours let it be
    for (let j = 0, k = s > 0 ? 0 : nx * ny - 1; j < ny; j++) for (let i = 0; i < nx; i++, k += s) {
      let x = d[k]; if (i) x = Math.min(x, d[k - s] + a);
      if (j) { const q = k - s * nx; x = Math.min(x, d[q] + a); if (i) x = Math.min(x, d[q - s] + b); if (i < nx - 1) x = Math.min(x, d[q + s] + b); }
      d[k] = x;
    }
  }
  function reach(G, up) {                                         // km from each node to the nearest believed gate; of those outside the coarser grid knows, at the edge
    const { nx, ny, f } = G, N = nx * ny, d = G.d = new Float32Array(N), a = G.h / 1000, o = up ? 1 : 0;
    if (up) lift(d, G, up.d, up); for (let j = o; j < ny - o; j++) d.fill(99, j * nx + o, (j + 1) * nx - o);
    for (let k = 0; k < N; k++) if (f[k]) d[k] = 0;
    pass(d, nx, ny, a, a * Math.SQRT2, 1); pass(d, nx, ny, a, a * Math.SQRT2, -1);
  }

  // ---- all that does not depend on the window ----
  // r: a sweep as Vol.get gives it, already unfolded; place: { lat, lon, alt } of the radar; wind: the engine's profile, or null.
  function prep(r, place, wind) {
    const el = r.elev * RAD, nyq = r.nyq > 5 ? r.nyq : 26, p1 = place.lat * RAD;
    const S = { ...clean(r.d, r.n, nyq), n: r.n, all: r.d.ng, r0: r.d.r0, dr: r.d.dr, nyq, el, se: Math.sin(el), ce: Math.cos(el),
      lat: place.lat, lon: place.lon, alt: place.alt, s1: Math.sin(p1), c1: Math.cos(p1), wind, T: null, end: 0, Z: null, B: null, top: null, firm: false, list: null };
    S.T = Float64Array.from({ length: 500 }, (_, i) => slant(S, i * 2000));    // no wind is claimed beyond
    S.end = wind && wind.from === 'model' ? S.r0 + r.d.ng * S.dr + 30000 : S.r0 + S.ng * S.dr + 60000;
    sectors(S); S.B = rings(S);
    // A few gates on their own must fit in with the rest, and move.
    let odd = false; const { W } = S.B, { per, nr } = S.Z;
    for (const L of S.alone) {
      let s = 0, t = 0;
      for (const i of L) {
        const v = S.C[i] >> 1, b = 2 * Math.min(nr - 1, i % S.ng / per | 0), z = ((i / S.ng | 0) + .5) / S.n * TAU;
        t += v; s += v / 20 / S.ce - W[b] * Math.sin(z) - W[b + 1] * Math.cos(z);
      }
      if (Math.abs(s / L.length) > 12 || Math.abs(t / L.length) < 24) { odd = true; for (const i of L) S.C[i] &= ~1; }
    }
    if (odd) sectors(S); S.alone = null;
    // The whole sweep on a coarse grid: for hurricanes, and as the frame of every window.
    const R = Math.min(S.r0 + S.ng * S.dr + 15000, 470000), h = clamp(R / 48, 2500, 5000), k = 2 * Math.ceil(R / h / 2),
      s = h / (TAU * RE * S.c1), x0 = (S.lon + 180) / 360 - k * s, y0 = .5 - Math.asinh(Math.tan(p1)) / TAU - k * s;
    const G = S.top = ground(S, gather(S, grid(x0, y0, s, 2 * k + 1, 2 * k + 1, h))), H = ground(S, gather(S, grid(x0, y0, 2 * s, k + 1, k + 1, 2 * h))); let list = seek(S, G, []);
    // A hurricane shows only once its wind is out of the background, so the first two rounds are easy on large ones.
    let was = 0; for (let i = 0; i < 4 && list.length && (i < 3 || list.length !== was); i++) { S.firm = i > 1; was = list.length; S.B = rings(S, list); ground(S, G); list = seek(S, G, list); }
    S.firm = true; if (list.length !== was) { S.B = rings(S, list); ground(S, G); }
    S.list = list; ground(S, H); spin(H, list, -1, H.e); solve(S, H, null, 36); const e = Float32Array.from(G.e); spin(G, list, -1, G.e); solve(S, G, H, 10); G.e = e; reach(G, null); return S;
  }

  function join(end, D, r, ub, vb, ta, tb, a, b, u, v, q) {       // u and v come in as the wind of the small vortices; returns how many nodes were measured
    let n = 0;
    for (let k = 0; k < q.length; k++) {
      if (r[k] > end) { u[k] = v[k] = NaN; continue; }
      const z = q[k] = 1 - ease(.5, 6, D[k]), y = 1 - ease(8, 45, D[k]); if (z > .95) n++;
      u[k] = ub[k] + y * ta[k] + z * (a[k] + u[k] - ta[k]);
      v[k] = vb[k] + y * tb[k] + z * (b[k] + v[k] - tb[k]);
    }
    return n;
  }
  function busy(nx, ny, h, u, v, q, w) {                          // strong turning or squeezing earns more particles
    const o = Math.max(1, Math.round(500 / h)), K = 1 / (2 * o * h);
    for (let j = o; j < ny - o; j++) for (let i = o, k = j * nx + o; i < nx - o; i++, k++) {
      if (q[k] < .3) continue;
      const c = k - o * nx, d = k + o * nx, vo = (v[k + o] - v[k - o] - u[c] + u[d]) * K, di = (u[k + o] - u[k - o] + v[c] - v[d]) * K,
        s = Math.sqrt(vo * vo + .5 * di * di);
      if (s > .004) w[k] = ease(.004, .02, s) * q[k];
    }
  }

  // ---- one window: { x0, y0, s, nx, ny } in world units -> u, v (m/s east and north), q, w, n nodes measured, spins ----
  function fit(S, win, opt = {}) {
    const N = win.nx * win.ny, u = new Float32Array(N), v = new Float32Array(N), q = new Float32Array(N), w = new Float32Array(N), its = opt.its || [5, 8, 12, 20, 30];
    const mid = Math.atan(Math.sinh((.5 - win.y0 - win.ny / 2 * win.s) * TAU)), h0 = win.s * TAU * RE * Math.cos(mid), lv = [grid(win.x0, win.y0, win.s, win.nx, win.ny, h0)];
    if (!(h0 > 1)) return { u, v, q, w, n: 0, spins: [] };                       // no place on this earth
    let l0 = 0; while (h0 * 2 ** (l0 + 1) <= 400 || N / 4 ** l0 > 45000) l0++;      // no finer than the gates, nor than there is time for
    for (let l = 1; l <= l0 || lv[l - 1].h < 2400; l++) {
      const p = lv[l - 1], M = l <= l0 ? 1 : 6;
      lv.push(grid(p.x0 - 2 * M * p.s, p.y0 - 2 * M * p.s, 2 * p.s, Math.ceil((p.nx - 1) / 2) + 1 + 2 * M, Math.ceil((p.ny - 1) / 2) + 1 + 2 * M, 2 * p.h));
    }
    const use = lv.slice(l0), Z = use[0], top = S.top; let list = S.list.map(q => ({ ...q }));
    for (const G of use) ground(S, gather(S, G));
    for (let l = use.length - 1; l >= 0; l--) list = seek(S, use[l], list);
    // The background once more without the large ones, and each vortex against the new one.
    const big = list.filter(p => Math.abs(p.v * p.m) * p.r > 15000);
    if (big.length) {
      const B = rings(S, big); for (const G of use) ground(S, G, B);
      for (const p of list) {
        const G = use.find(G => p.r <= 7 * G.h) || use[use.length - 1], e = G.e; G.e = Float32Array.from(e); spin(G, list.filter(o => o !== p), -1, G.e);
        const F = fitAt(G, (p.x - G.x0) / G.s, (p.y - G.y0) / G.s, Math.max(p.r, 1.1 * G.h)); if (F && F.v * p.v > 0) p.v = F.v; G.e = e;
      }
    }
    let up = top; for (let l = use.length - 1; l >= 0; l--) { const G = use[l]; spin(G, list, -1, G.e); solve(S, G, up, its[Math.min(l, 4)]); reach(G, up); up = G; }
    // Together: all of it where gates are, the coarse part and the large vortices fading out slowly beyond them, the detail within 6 km.
    const G = lv[0], on = (A, U = Z) => U === G ? A : lift(new Float32Array(N), G, A, U), far = list.filter(p => p.r > 4000), near = list.filter(p => p.r <= 4000);
    const D = on(Z.d), ub = on(Z.ub), vb = on(Z.vb), r = on(Z.r), a = on(Z.a), b = on(Z.b), ta = on(top.a, top), tb = on(top.b, top);
    spin(G, far, 1, null, ta, tb); spin(G, far, 1, null, a, b); spin(G, near, 1, null, u, v);
    const n = join(S.B.known ? S.end : -1, D, r, ub, vb, ta, tb, a, b, u, v, q);
    busy(G.nx, G.ny, h0, u, v, q, w); blur(w, G.nx, G.ny, clamp(Math.round(600 / h0), 1, 6)); for (let k = 0; k < N; k++) w[k] = Math.min(1, w[k] * 1.6);
    return { u, v, q, w, n, spins: list.map(({ x, y, r, v, m }) => ({ x, y, r, v, m })) };
  }

  const api = { prep, fit };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WF = api;
})(typeof self !== 'undefined' ? self : this);
