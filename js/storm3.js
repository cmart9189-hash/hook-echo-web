// A storm in three dimensions, from the tilts of a radar scan: the air that goes through it, its body, and a cut anywhere through it.
// Joined to level2.js, windfit.js and radar-worker.js. Everything stands on one square of the map that goes along with the storm: x km east and y km north
// of its middle, z km above the ground at the radar. A scan takes four to six minutes, so each tilt is moved to where the storm is at one and the same moment.
(function (root) {
  'use strict';
  const RE = 6371008.8, KA = RE * 4 / 3, RAD = Math.PI / 180, TAU = 2 * Math.PI;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x, ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // ---- where things are ----
  // Q: { lat, lon: the middle at the time t; place: { lat, lon, alt } of the radar; move: [east, north] of the storm, m/s; half: km from the middle to the edge }
  // A square of nodes for one tilt, every step km, in the units of the map: 0 to 1 around the world.
  function win(Q, step, start) {
    const p = Q.lat * RAD, w = 1000 / (TAU * RE * Math.cos(p)), n = 2 * Math.round(Q.half / step) + 1, dt = start === undefined ? 0 : (start - Q.t) / 1e6, r = (n - 1) / 2 * step;
    return { x0: (Q.lon + 180) / 360 + (Q.move[0] * dt - r) * w, y0: .5 - Math.asinh(Math.tan(p)) / TAU - (Q.move[1] * dt + r) * w, s: step * w, nx: n, ny: n };
  }
  // Ground distance (m) and direction (0 to 1, clockwise from north) from the radar to a place given in the units of the map.
  function polar({ lat, lon }, X, Y) {
    const p = Math.atan(Math.sinh((.5 - Y) * TAU)), dl = (X * 360 - 180 - lon) * RAD, a = lat * RAD, s1 = Math.sin(a), c1 = Math.cos(a), s2 = Math.sin(p), c2 = Math.cos(p), cl = Math.cos(dl), E = Math.sin(dl) * c2, N = c1 * s2 - s1 * c2 * cl, z = Math.atan2(E, N) / TAU;
    return { d: RE * Math.atan2(Math.hypot(E, N), s1 * s2 + c1 * c2 * cl), a: z < 0 ? z + 1 : z };
  }
  const slant = (el, d) => KA * Math.sin(d / KA) / Math.cos(el + d / KA), high = (el, r) => Math.sqrt(r * r + KA * KA + 2 * r * KA * Math.sin(el)) - KA;      // along the beam, and how high it is there

  // ---- the air ----
  const STEP = 1, DZ = 1, LEVELS = 20, SCALE = 9.5;               // km between nodes sideways and upwards, how many levels, and the height by which the air gets thinner by a factor of e
  function blur(a, n, r) {                                        // a soft average over about r nodes
    const k = Math.ceil(2.6 * r), g = Float64Array.from({ length: k + 1 }, (_, i) => Math.exp(-i * i / 2 / r / r)), t = new Float32Array(n * n), o = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let s = 0, w = 0; for (let d = Math.max(-k, -i); d <= k && i + d < n; d++) { const q = g[Math.abs(d)]; s += a[j * n + i + d] * q; w += q; } t[j * n + i] = s / w; }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let s = 0, w = 0; for (let d = Math.max(-k, -j); d <= k && j + d < n; d++) { const q = g[Math.abs(d)]; s += t[(j + d) * n + i] * q; w += q; } o[j * n + i] = s / w; }
    return o;
  }
  // The wind sideways comes from every tilt by itself (windfit.js). Up and down no radar can see, but air does not vanish: where it flows together near the ground and
  // apart higher up it must rise in between. So w is added up from the ground, thinner air counting less, and what is left over at the top is taken back on the way.
  // T: the velocity tilts, each with S from WF.prep. What each of them says comes first (airTilt), so that the tilts of two scans can stand in for one another.
  // seen: where the radar measured any wind within about a km. The fit reaches further out than that.
  function airTilt(Q, t) {
    const S = t.S, W = win(Q, STEP, t.start), n = W.nx, f = root.WF.fit(S, W), h = new Float32Array(n * n), seen = new Uint8Array(n * n), el = t.elev * RAD, e = Math.ceil(1000 / S.dr);
    for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
      const p = polar(Q.place, W.x0 + i * W.s, W.y0 + j * W.s), r = slant(el, p.d), g = Math.round((r - S.r0) / S.dr), a = Math.floor(p.a * S.n), m = Math.min(8, Math.ceil(1000 / p.d / TAU * S.n)); h[k] = high(el, r) / 1000;
      let c = 0; for (let b = -m; b <= m && c < 4; b++) for (let o = ((a + b) % S.n + S.n) % S.n * S.ng, x = Math.max(0, g - e); x <= Math.min(S.ng - 1, g + e); x++) c += S.C[o + x] & 1; seen[k] = c > 3 ? 1 : 0;
    }
    return { elev: t.elev, start: t.start, u: f.u, v: f.v, q: f.q, h, seen, spins: f.spins.map(p => ({ x: (p.x - W.x0) / W.s * STEP - Q.half, y: Q.half - (p.y - W.y0) / W.s * STEP, r: p.r / 1000, v: p.v * p.m })) };
  }
  // F: those of all tilts, lowest first. Gives u, v (over the ground) and w in m/s, q: how much of it was measured, and roof: up to where the radar saw anything, km.
  function air(Q, F) {
    const n = 2 * Math.round(Q.half / STEP) + 1, N = n * n, u = new Float32Array(N * LEVELS), v = new Float32Array(N * LEVELS), w = new Float32Array(N * LEVELS), q = new Float32Array(N * LEVELS), last = F.length - 1;
    for (let k = 0; k < N; k++) for (let z = 0, l = -1; z < LEVELS; z++) {
      const H = z * DZ, o = z * N + k; while (l < last && F[l + 1].h[k] <= H) l++;
      if (l >= 0 && l < last) { const a = F[l], b = F[l + 1], g = b.h[k] - a.h[k], f = (H - a.h[k]) / (g || 1); u[o] = a.u[k] + (b.u[k] - a.u[k]) * f; v[o] = a.v[k] + (b.v[k] - a.v[k]) * f; q[o] = (a.q[k] + (b.q[k] - a.q[k]) * f) * clamp(2 - g / 3, 0, 1); }
      else { const a = F[Math.max(l, 0)]; u[o] = a.u[k]; v[o] = a.v[k]; q[o] = a.q[k] * Math.max(0, 1 - Math.abs(H - a.h[k]) / 2.5); }
      if (!(u[o] === u[o] && v[o] === v[o])) u[o] = v[o] = q[o] = 0;
    }
    const D = []; for (let z = 0; z < LEVELS; z++) {
      const d = new Float32Array(N), o = z * N; for (let j = 1; j < n - 1; j++) for (let i = 1, k = j * n + 1; i < n - 1; i++, k++) d[k] = (u[o + k + 1] - u[o + k - 1] + v[o + k - n] - v[o + k + n]) / (2000 * STEP) * Math.min(1, q[o + k] * 1.5); D.push(blur(d, n, 1.3 / STEP));
    }
    const M = new Float64Array(LEVELS), R = Float64Array.from({ length: LEVELS }, (_, z) => Math.exp(-z * DZ / SCALE));
    for (let k = 0; k < N; k++) {
      let m = 0, top = LEVELS - 1; for (let z = 1; z < LEVELS; z++) M[z] = m -= (D[z][k] * R[z] + D[z - 1][k] * R[z - 1]) * 500 * DZ;
      while (top > 6 && !(q[top * N + k] > .3)) top--; top = Math.min(LEVELS - 1, top + 1); for (let z = 1; z < top; z++) w[z * N + k] = (M[z] - M[top] * z / top) / R[z];
    }
    const roof = Float32Array.from({ length: N }, (_, k) => F.reduce((t, a) => !a.seen || a.seen[k] ? Math.max(t, a.h[k]) : t, 0)); return { n, N, half: Q.half, u, v, w, q, roof };
  }

  // The rotation of the storm: the whirls that windfit.js finds in each tilt, followed upwards. Of all chains the strongest one near the middle, no whirl more than 4 km from the one below.
  function turn(Q, F) {
    const n = 2 * Math.round(Q.half / STEP) + 1, all = F.map(t => t.spins.filter(p => p.v > 8 && p.r > .7 && p.r < 7 && Math.hypot(p.x, p.y) < 15).map(p => ({ ...p, z: t.h[clamp(Math.round((Q.half - p.y) / STEP), 0, n - 1) * n + clamp(Math.round((p.x + Q.half) / STEP), 0, n - 1)], s: p.v * Math.sqrt(p.r) * Math.exp(-(p.x * p.x + p.y * p.y) / 200) })));
    const next = (p, k) => { let b = null; for (const o of all[k] || []) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < 4 && (!b || o.s * (1 - d / 8) > b.g)) b = { o, g: o.s * (1 - d / 8) }; } return b && b.o; }; let best = [], sum = 0;
    all.forEach((L, k) => { for (const p of L) for (const dir of [0]) { const c = [p]; for (let i = k - 1, o = p, gap = 0; i >= 0 && gap < 2; i--) { const x = next(o, i); if (x) { c.unshift(o = x); gap = 0; } else gap++; } for (let i = k + 1, o = p, gap = 0; i < all.length && gap < 2; i++) { const x = next(o, i); if (x) { c.push(o = x); gap = 0; } else gap++; } const g = c.reduce((t, x) => t + x.s, 0); if (g > sum) { sum = g; best = c; } } });
    return best.length > 1 || best.length && F.length < 4 ? best : [];
  }
  // Puts the middle of the box on the rotation, if there is one within reach (km). Gives the way it went.
  function centre(Q, F, reach = 12) { const L = turn(Q, F).filter((p, i) => p.z < 5 || i < 2).slice(0, 4), m = L.reduce((t, p) => t + p.s, 0); if (!m) return null; const x = L.reduce((t, p) => t + p.x * p.s, 0) / m, y = L.reduce((t, p) => t + p.y * p.s, 0) / m; return Math.hypot(x, y) > reach ? null : [x, y]; }

  // ---- the streams ----
  // Paths that the air takes through the storm, as somebody sees them who moves along with it. Sideways that is the measured wind. How fast it rises comes out too small, for one radar
  // sees only half of what flows together, so the strongest updraft is brought up to TYPICAL, and everything else by the same factor, at most 2.5.
  const TYPICAL = 30, SINK = 9, DT = 15, POINTS = 160, UP = 210, DOWN = 110;      // m/s, seconds between two points of a path, points of a path at most, how many paths are looked for
  function streams(Q, A, F) {
    const { n, N, u, v, w, q } = A, H = Q.half, axis = turn(Q, F), low = axis.filter((p, i) => p.z < 4 || i < 2).slice(0, 3), eye = low.length ? { x: low.reduce((t, p) => t + p.x, 0) / low.length, y: low.reduce((t, p) => t + p.y, 0) / low.length, v: Math.max(...low.map(p => p.v)) } : null, near = eye || { x: 0, y: 0 };
    let U = 0, V = 0, W = 0, C = 0, seed = 7; const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647, out = [], none = { P: new Float32Array(0), len: new Uint8Array(0), kind: new Uint8Array(0), axis, eye, up: null, down: null, feed: null, lift: 0 };
    // where the storm lifts most: the mean of 4 to 8 km, places near the rotation counting more
    let peak = 0, X = 0, Y = 0, most = 0; for (let j = 2; j < n - 2; j++) for (let i = 2; i < n - 2; i++) { const k = j * n + i, x = i * STEP - H, y = H - j * STEP; let s = 0; for (let z = 4; z < 9; z++) s += w[z * N + k] / 5; s *= Math.exp(-((x - near.x) ** 2 + (y - near.y) ** 2) / 160); if (s > peak) { peak = s; X = x; Y = y; } }
    for (let z = 3; z < 11; z++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (Math.hypot(i * STEP - H - X, H - j * STEP - Y) < 4) most = Math.max(most, w[z * N + j * n + i]); none.lift = most; if (most < 5) return none;
    const gain = clamp(TYPICAL / most, 1, 2.5), [me, mn] = Q.move;
    const at = (x, y, z, f) => {                                  // km a second there, false outside the box. C: how fast it rises by the sums above, m/s. f: air that sinks as fast as that says instead
      const a = (x + H) / STEP, b = (H - y) / STEP, c = z / DZ, i = Math.floor(a), j = Math.floor(b), k = clamp(Math.floor(c), 0, LEVELS - 2); if (!(i >= 0 && j >= 0 && i < n - 1 && j < n - 1 && c < LEVELS - 1)) return false;
      const r = a - i, g = b - j, e = clamp(c - k, 0, 1); U = V = W = 0;
      for (let d = 0; d < 8; d++) { const m = (d & 1 ? r : 1 - r) * (d & 2 ? g : 1 - g) * (d & 4 ? e : 1 - e), o = (k + (d >> 2)) * N + (j + (d >> 1 & 1)) * n + i + (d & 1); U += m * u[o]; V += m * v[o]; W += m * w[o]; }
      U = (U - me) / 1000; V = (V - mn) / 1000; C = W * gain; W = (f ? -f(x, y, z) : C) / 1000; return true;
    };
    const step = (p, d, f) => { const [x, y, z] = p; if (!at(x, y, z, f)) return null; if (!at(x + U * d / 2, y + V * d / 2, Math.max(.08, z + W * d / 2), f)) return null; const o = [x + U * d, y + V * d, Math.max(.08, z + W * d), C]; return Math.abs(o[0]) > H - .2 || Math.abs(o[1]) > H - .2 ? null : o; };      // half a step to feel the wind there, then the whole one
    const pick = (S, sum) => { let r = rnd() * sum, k = 0; while (k < S.length - 1 && (r -= S[k][3]) > 0) k++; return [S[k][0] + (rnd() - .5) * STEP, S[k][1] + (rnd() - .5) * STEP, Math.max(.3, S[k][2] + (rnd() - .5) * DZ)]; };
    const places = (z0, z1, f) => { const S = []; let sum = 0; for (let z = z0; z <= z1; z++) for (let j = 2; j < n - 2; j++) for (let i = 2; i < n - 2; i++) { const x = i * STEP - H, y = H - j * STEP, m = f(x, y, z, w[z * N + j * n + i]); if (m > 0) { S.push([x, y, z * DZ, m]); sum += m; } } return [S, sum]; };
    const over = p => { const i = clamp(Math.round((p[0] + H) / STEP), 1, n - 2), j = clamp(Math.round((H - p[1]) / STEP), 1, n - 2); let r = 5; for (let b = -n; b <= n; b += n) for (let a = -1; a < 2; a++) r = Math.max(r, A.roof[j * n + i + b + a]); return p[2] > r + 1; };      // more than a km above all that the radar saw there
    // The updraft, and with it the inflow: from places in the core back to where the air came from, and on to the top. No path ends above the storm.
    { const [S, sum] = places(2, 8, (x, y, z, r) => Math.max(0, r - .25 * most) ** 1.3 * Math.exp(-((x - X) ** 2 + (y - Y) ** 2) / 70));
      for (let k = 0; k < UP && S.length; k++) {
        const s = pick(S, sum), back = [], on = []; let p = s, still = 0; while (back.length < 90 && (p = step(p, -DT))) back.push(p); p = s; while (on.length < 80 && still < 22 && (p = step(p, DT))) { on.push(p); still = p[3] < 2.5 && p[2] > s[2] + 1.5 ? still + 1 : 0; } while (on.length && over(on[on.length - 1])) on.pop();
        let L = [...back.reverse(), [...s, 0], ...on]; const base = L[0][2]; let from = 0; if (base > 2.5) while (from < L.length && L[from][3] < 6) from++; L = L.slice(from).slice(0, POINTS); if (L.length > 20) out.push({ kind: 0, L, part: L.map(p => base > 2.5 ? 1 : ease(base + .4, base + 1.7, p[2])) });
      } }
    // The rear-flank downdraft. No radar sees air sink, and the sums above do not tell where it does: in 22 real storms they let it sink in heavy rain no more often than anywhere else. But nearly every storm
    // that turns like this has such a downdraft, behind the rotation and to the right of that, seen the way the storm goes. So it is drawn at its usual place: sideways it goes with the measured wind, and down as fast as is usual.
    const up = out.length; let down = null; if (eye && eye.v > 9) {
      const wind = z => { let a = 0, b = 0; for (let k = 0; k < N; k++) { a += u[z * N + k]; b += v[z * N + k]; } return [a / N, b / N]; }, [a, b] = wind(6), [c, d] = wind(1), sh = Math.hypot(a - c, b - d) || 1, mv = Math.max(Math.hypot(me, mn), 4), bx = (c - a) / sh - me / mv, by = (d - b) / sh - mn / mv, bl = Math.hypot(bx, by) || 1, ex = (bx * .87 - by * .5) / bl, ey = (by * .87 + bx * .5) / bl;      // against the change of the wind with height and against the way of the storm, then 30 degrees to its right
      const sink = (x, y, z) => { const dx = x - eye.x, dy = y - eye.y, g = Math.hypot(dx, dy) || 1; return SINK * ease(0, .7, (dx * ex + dy * ey) / g) * ease(1.5, 3.5, g) * ease(-10, -6, -g) * ease(0, 1, z) * ease(-5, -3.5, -z); };
      const [S, sum] = places(1, 3, (x, y, z, r) => r > 2 ? 0 : sink(x, y, z));
      if (sum > 0) for (let k = 0; k < DOWN; k++) {
        const s = pick(S, sum), back = [], on = []; let p = s, still = 0; while (back.length < 36 && still < 8 && (p = step(p, -DT, sink)) && p[3] < 4) { back.push(p); still = sink(...p) < .5 ? still + 1 : 0; } p = s; while (on.length < 44 && (p = step(p, DT, sink)) && p[3] < 4) on.push(p);
        const L = [...back.reverse(), [...s, 0], ...on].slice(0, POINTS); if (L.length > 20 && L[0][2] - Math.min(...L.map(p => p[2])) > 1) out.push({ kind: 1, L, part: L.map(() => 1) });
      }
      if (out.length - up > 8) { down = [0, 0, 0]; for (const o of S) for (let i = 0; i < 3; i++) down[i] += o[i] * o[3] / sum; }
    }
    const P = new Float32Array(out.length * POINTS * 4), len = new Uint8Array(out.length), kind = new Uint8Array(out.length); out.forEach((o, k) => { len[k] = o.L.length; kind[k] = o.kind; for (let i = 0; i < POINTS; i++) { const p = o.L[Math.min(i, o.L.length - 1)], b = (k * POINTS + i) * 4; P[b] = p[0]; P[b + 1] = p[1]; P[b + 2] = p[2]; P[b + 3] = o.part[Math.min(i, o.L.length - 1)]; } });
    const mean = (K, f) => { let s = [0, 0, 0], m = 0; for (const o of K) for (const p of o.L) if (f(p)) { for (let i = 0; i < 3; i++) s[i] += p[i]; m++; } return m > 30 ? s.map(x => x / m) : null; }, top = mean(out.slice(0, up), p => p[2] > 5 && p[2] < 7.5 && p[3] > 5), feed = mean(out.slice(0, up).filter(o => o.L[0][2] < 2.5), p => { const d = Math.hypot(p[0] - X, p[1] - Y); return p[2] < 1.6 && d > 8 && d < 13; });
    return { P, len, kind, axis, eye, up: up ? top || [X, Y, 6] : null, down, feed, lift: most };
  }

  // ---- winds that were read the wrong way round ----
  // A radar knows speeds only up to a limit. What is faster comes out as if it blew the other way, and unfold() in level2.js puts that right within each tilt. What it misses stands out from the
  // tilts below and above. Where those two agree and this one differs from both by just the width of that fault, it goes back. At the top of the storm there is only the one below: what differs from it
  // by the width of the fault goes back too, and what differs by about as much in any other way is noise and goes. The wind itself does not change like that within a mile or two.
  // T: the velocity tilts of one scan, lowest first, 16 bits, as unfold() gives them. at: [ground distance (m), direction (0 to 1) from the radar, how far around it]. Only there it looks.
  // The worker looks twice: where the tilts below and above are wrong in the same way, the first look spoils the right one between them, and the second brings it back.
  // Returns how many gates were changed and how many went.
  function mend(T, [far, dir, by] = [2e5, 0, 4e5]) {
    const J = 4, K = 4, todo = []; let back = 0, out = 0;         // rays and gates to a square: they speak together
    const put = (t, a, g, f) => { const ng = t.d.ng; for (let i = a * J; i < Math.min(t.n, a * J + J); i++) for (let j = g * K, e = Math.min(ng, j + K); j < e; j++) f(i * ng + j); };
    for (let m = 1; m < T.length; m++) {
      const t = T[m], { ng, r0, dr, data, scale, offset } = t.d, fold = 2 * (t.nyq || 0); if (!(fold > 16)) continue; const el = t.elev * RAD, na = Math.ceil(t.n / J), nr = Math.ceil(ng / K), say = new Int8Array(na * nr), some = new Uint8Array(nr), L = [];
      const g0 = clamp(Math.floor((slant(el, Math.max(0, far - by)) - r0) / dr / K), 0, nr), g1 = clamp(Math.ceil((slant(el, far + by) - r0) / dr / K), 0, nr), wide = by >= far ? na : Math.min(na, 2 * Math.ceil(Math.asin(by / far) / TAU * na) + 2), a0 = Math.floor(dir * na) - (wide >> 1) + 2 * na;
      for (let g = g0; g < g1; g++) {
        const r = r0 + (g * K + K / 2) * dr, h = high(el, r), d = KA * Math.asin(clamp(r * Math.cos(el) / (KA + h), 0, 1)), lo = T[m - 1], hi = T[m + 1], gl = h - high(lo.elev * RAD, slant(lo.elev * RAD, d)) < 5000, gh = hi && high(hi.elev * RAD, slant(hi.elev * RAD, d)) - h < 5000; if (!gl) continue; some[g] = h > 7000 ? 1 : 3;
        for (let b = 0; b < wide; b++) {
          const a = (a0 + b) % na; L.length = 0; put(t, a, g, k => { if (data[k] > 1) L.push(data[k]); }); if (L.length < 4) continue; L.sort((x, y) => x - y); const v = (L[L.length >> 1] - offset) / scale, z = ((a * J + J / 2) / t.n) % 1, p = gate(lo, d, z), q = gh ? gate(hi, d, z) : NaN; if (!(p < FOLD)) continue;
          const two = q < FOLD; if (two && Math.abs(p - q) > fold * .5) continue; const D = ((two ? (p + q) / 2 : p) - v) / fold, by = Math.round(D); if (Math.abs(D) < .55) continue;
          say[a * nr + g] = by && Math.abs(D - by) < (two ? .3 : .25) ? clamp(by, -2, 2) : !two && Math.abs(D) > .65 ? 9 : 0;
        }
      }
      for (let b = 0; b < wide; b++) for (let g = g0; g < g1; g++) {      // a square on its own may be a tornado, a patch is not. High up two are enough
        const a = (a0 + b) % na, s = say[a * nr + g]; if (!s) continue; let n = 0; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if ((i || j) && g + j >= 0 && g + j < nr && say[((a + i + na) % na) * nr + g + j]) n++; if (n >= some[g]) todo.push([t, a, g, s]);
      }
    }
    for (const [t, a, g, s] of todo) { const { data, scale } = t.d, by = Math.round(s * 2 * t.nyq * scale); put(t, a, g, k => { if (data[k] < 2) return; if (s === 9) { data[k] = 0; out++; } else { data[k] = clamp(data[k] + by, 2, 65535); back++; } }); }
    return { back, out };
  }

  // ---- the floor and the cut ----
  // What a tilt measured at a place of the map: the value of the gate there, NaN for nothing and FOLD where the radar cannot tell.
  const FOLD = 1e9;
  function gate(t, d, a) {
    const D = t.d, el = t.elev * RAD, r = slant(el, d), g = Math.round((r - D.r0) / D.dr); if (!(g >= 0 && g < D.ng)) return NaN;
    const x = D.data[Math.floor(a * t.n) % t.n * D.ng + g]; return x > 1 ? (x - D.offset) / D.scale : x ? FOLD : NaN;
  }
  // rel: [east, north] of the storm, which is taken off a velocity: then it is the wind that the storm feels.
  function floor(Q, t, step, rel) {
    const W = win(Q, step, t.start), n = W.nx, o = new Float32Array(n * n); for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) { const p = polar(Q.place, W.x0 + i * W.s, W.y0 + j * W.s); let x = gate(t, p.d, p.a); if (rel && x < FOLD) x -= rel[0] * Math.sin(p.a * TAU) + rel[1] * Math.cos(p.a * TAU); o[k] = x; }
    return { v: o, n, elev: t.elev, start: t.start };
  }
  // One tilt along the line from A to B ([x, y] in km), at nx places: the value, how high the beam is there, and half its width (km).
  function cutTilt(Q, t, A, B, nx, rel) {
    const W = win(Q, 1, t.start), v = new Float32Array(nx), h = new Float32Array(nx), w = new Float32Array(nx), el = t.elev * RAD;
    for (let i = 0; i < nx; i++) {
      const f = i / (nx - 1), x = A[0] + (B[0] - A[0]) * f, y = A[1] + (B[1] - A[1]) * f, p = polar(Q.place, W.x0 + (x + Q.half) * W.s, W.y0 + (Q.half - y) * W.s), r = slant(el, p.d);
      v[i] = gate(t, p.d, p.a); if (rel && v[i] < FOLD) v[i] -= rel[0] * Math.sin(p.a * TAU) + rel[1] * Math.cos(p.a * TAU); h[i] = high(el, r) / 1000; w[i] = r * .0083 / 1000;
    }
    return { elev: t.elev, start: t.start, v, h, w };
  }
  // The standing cut: nz heights up to top km. Between two beams in a straight line, but where the wind jumps by more than 40 m/s from one to the next the nearer one, and only there where one was.
  // low: how high the lowest beam is at each place. Below it stands what that beam saw, for the picture to show paler.
  function cut(F, nx, nz, top, wind) {
    const o = new Float32Array(nx * nz).fill(NaN), low = new Float32Array(nx).fill(NaN), n = F.length;
    for (let i = 0; i < nx; i++) {
      if (n) low[i] = F[0].h[i];
      for (let z = 0, l = -1; z < nz; z++) {
        const H = (z + .5) / nz * top; while (l < n - 1 && F[l + 1].h[i] <= H) l++; const a = F[l], b = F[l + 1]; let x = NaN;
        if (a && b) { const f = (H - a.h[i]) / (b.h[i] - a.h[i] || 1), p = a.v[i], q = b.v[i]; x = !(p < FOLD && q < FOLD) || wind && Math.abs(p - q) > 40 ? f < .5 ? p : q : p + (q - p) * f; }
        else if (a) x = H - a.h[i] < a.w[i] ? a.v[i] : NaN; else if (b) x = b.v[i];
        o[z * nx + i] = x;
      }
    }
    return { v: o, low, elevs: F.map(t => t.elev) };
  }

  // ---- the see-through storm ----
  // A block of everything that the radar measured, for the eye to look into (scene3.js). No part of the storm is left out: between two beams it goes in a straight line, as in the cut, and at the sides it ends like a piece of cake.
  const CELL = .5, RISE = .5, FLOORS = 40, NONE = -12, ECHO = 92;      // km between its places sideways and upwards, how many levels; what counts for no echo, and how many dBZ above that the largest byte stands for
  // What one tilt says at the places of a level: the mean of four around each, NaN where it knows less than two of them. h: how high the beam is there, w: half its width. rel: as for the floor.
  // mid: the middle one of five instead, the gate at the place and the ones next to it on all four sides. That is for the correlation: a single gate that is wrong is always too low there, and in a mean it would look like debris.
  function blockTilt(Q, t, rel = null, mid = false) {
    const five = [0, 0, 0, 0, 0], W = win(Q, CELL, t.start), n = W.nx, v = new Float32Array(n * n), h = new Float32Array(n * n), w = new Float32Array(n * n), { data, ng, r0, dr, scale, offset } = t.d, el = t.elev * RAD, e = CELL * 250, m = t.n, lat = Q.place.lat * RAD, s1 = Math.sin(lat), c1 = Math.cos(lat), se = Math.sin(el);
    const S = new Float64Array(n), C = new Float64Array(n); for (let i = 0; i < n; i++) { const l = ((W.x0 + i * W.s) * 360 - 180 - Q.place.lon) * RAD; S[i] = Math.sin(l); C[i] = Math.cos(l); }      // the same as polar(), but what is the same all along a row or a column is worked out only once
    for (let j = 0, k = 0; j < n; j++) {
      const y = Math.atan(Math.sinh((.5 - W.y0 - j * W.s) * TAU)), s2 = Math.sin(y), c2 = Math.cos(y); for (let i = 0; i < n; i++, k++) {
        const E = S[i] * c2, N = c1 * s2 - s1 * c2 * C[i], far = Math.sqrt(E * E + N * N), d = RE * Math.atan2(far, s1 * s2 + c1 * c2 * C[i]), q = Math.atan2(E, N) / TAU, z = q < 0 ? q + 1 : q, r = slant(el, d), da = e / (TAU * Math.max(d, 2000)); h[k] = (Math.sqrt(r * r + KA * KA + 2 * r * KA * se) - KA) / 1000; w[k] = r * .0083 / 1000;
        if (mid) {
          const u = Math.floor(z * m) % m, o = Math.round((r - r0) / dr); let c = 0; for (let p = 0; p < 5; p++) { const y = p === 1 ? o - 1 : p === 2 ? o + 1 : o; if (y < 0 || y >= ng) continue; const x = data[(p === 3 ? u + m - 1 : p === 4 ? u + 1 : u) % m * ng + y]; if (x > 1) { let i = c++; for (; i && five[i - 1] > x; i--) five[i] = five[i - 1]; five[i] = x; } }
          v[k] = c < 3 ? NaN : ((c & 1 ? five[c >> 1] : (five[c / 2 - 1] + five[c / 2]) / 2) - offset) / scale; continue;
        }
        const a = Math.floor((z - da + 1) * m) % m * ng, b = Math.floor((z + da) * m) % m * ng, g = Math.round((r - e - r0) / dr), f = Math.round((r + e - r0) / dr); let s = 0, c = 0, x;
        if (g >= 0 && g < ng) { if ((x = data[a + g]) > 1) { s += x; c++; } if ((x = data[b + g]) > 1) { s += x; c++; } } if (f >= 0 && f < ng) { if ((x = data[a + f]) > 1) { s += x; c++; } if ((x = data[b + f]) > 1) { s += x; c++; } }
        v[k] = c < 2 ? NaN : (s / c - offset) / scale - (rel ? (rel[0] * E + rel[1] * N) / (far || 1) : 0);
      }
    }
    return { elev: t.elev, start: t.start, v, h, w };
  }
  // F: what the tilts say, lowest first, those of any other measurement than the echo each with the echo there (r). kind: what the smallest and the largest byte stand for (lo, hi), what is there where nothing is (none), whether small
  // values are the strong ones (low) or both ends are (both), and by how much a strong one changes within a km (steep). wind: where it jumps by more than 40 m/s from one beam to the next the nearer one counts.
  // Four bytes for each place, the northwest corner of the ground first: the value times how sure it is, how sure (half of it below the lowest beam, where no radar looks), the echo, times that too, and how the light falls on it.
  function block(F, { lo, hi, none, low, both, steep }, wind) {
    const n = Math.round(Math.sqrt(F[0].v.length)), N = n * n, M = N * FLOORS, V = new Float32Array(M).fill(NaN), E = F[0].r ? new Float32Array(M).fill(NaN) : V, K = new Uint8Array(M), G = new Float32Array(M), o = new Uint8Array(M * 4), last = F.length - 1, mix = (p, q, f, far) => p === p && q === q && !(far && Math.abs(p - q) > 40) ? p + (q - p) * f : f < .5 ? p : q;
    for (let k = 0; k < N; k++) for (let z = 0, l = -1; z < FLOORS; z++) {
      const H = z * RISE, c = z * N + k; while (l < last && F[l + 1].h[k] <= H) l++; const a = l < 0 ? F[0] : F[l], b = l < last ? F[l + 1] : a, f = l < 0 ? 1 : l < last ? (H - a.h[k]) / (b.h[k] - a.h[k] || 1) : 0; if (l === last && H - a.h[k] >= a.w[k]) break;      // above the highest beam only as far as that one is wide
      V[c] = mix(a.v[k], b.v[k], f, wind); if (E !== V) E[c] = mix(a.r[k], b.r[k], f, false); K[c] = l < 0 ? 128 : 255;
    }
    const s = low ? -1 : 1, bare = none * s, up = CELL / RISE / 1.7, per = 1 / (2 * CELL * steep), one = 255 / (hi - lo), echo = 255 / ECHO; for (let c = 0; c < M; c++) { const v = V[c]; G[c] = v !== v ? bare : both ? Math.abs(v) : v * s; }
    for (let z = 0, c = 0; z < FLOORS; z++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++, c++) {
      const v = V[c], q = c * 4; if (v !== v) { o[q + 3] = 128; continue; } const g = G[c], x = (i ? G[c - 1] : g) - (i < n - 1 ? G[c + 1] : g), y = (j < n - 1 ? G[c + n] : g) - (j ? G[c - n] : g), u = ((z ? G[c - N] : g) - (z < FLOORS - 1 ? G[c + N] : g)) * up, l = Math.sqrt(x * x + y * y + u * u) || 1;      // which way the strength falls there: that is the side it turns to the light, which comes from above and a little from the southwest
      const b = (v - lo) * one, e = (E[c] - NONE) * echo; o[q] = (b < 0 ? 0 : b > 255 ? 255 : b) * K[c] / 255 + .5; o[q + 1] = K[c]; o[q + 2] = e > 0 ? (e > 255 ? 255 : e) * K[c] / 255 + .5 : 0; o[q + 3] = 128 + 127 * (u * .87 - x * .35 - y * .35) / l * Math.min(1, l * per);
    }
    return { data: o, n, nz: FLOORS, cell: CELL, rise: RISE };
  }
  // The heart of a storm that does not turn: its strongest echo from 1.5 to 9 km up, softly averaged, places near the middle counting more. [x, y] in km, or null if there is nothing worth it within reach.
  function core(Q, F, reach) {
    const n = 2 * Math.round(Q.half / CELL) + 1, m = new Float32Array(n * n); for (const t of F) for (let k = 0; k < n * n; k++) if (t.v[k] > m[k] + 30 && (F.length < 3 || t.h[k] > 1.5 && t.h[k] < 9)) m[k] = t.v[k] - 30;
    const s = blur(m, n, 1.9 / CELL); let best = 3, at = null; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = i * CELL - Q.half, y = Q.half - j * CELL, d = Math.hypot(x, y), g = s[j * n + i] * (1 - .5 * d / reach); if (d <= reach && g > best) { best = g; at = [x, y]; } }
    if (at) at.push(F.some(t => t.v.some((v, k) => v >= 40 && t.h[k] > 4.5 && Math.hypot((k % n) * CELL - Q.half - at[0], Q.half - (k / n | 0) * CELL - at[1]) < 6))); return at;      // and whether that is a storm: echo of 40 dBZ higher than 15,000 ft. In plain rain it ends at half of that
  }
  root.ST3 = { win, polar, slant, high, airTilt, air, turn, centre, streams, mend, floor, cutTilt, cut, blockTilt, block, core, blur, ease, clamp, FOLD, STEP, DZ, LEVELS, DT, POINTS };
})(typeof self !== 'undefined' ? self : this);
