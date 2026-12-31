// The national radar. It comes from two sources of the Weather Service:
// * MRMS "Seamless Hybrid Scan Reflectivity", a map of 1 km, every two minutes, without birds, insects and echoes from the ground. In it the radar that looks closest to the ground counts most for a place. The country as a whole is drawn from it.
// * The pictures of the single radars (NEXRAD Level III): N0B the reflectivity of the lowest tilt, N0G its velocity, four times as fine. Closer in, every place gets the picture of one single radar, the
//   one whose lowest beam passes lowest over it. In flat country that is the nearest one. Only along the border to the next radar do the two fade into each other. A radar that is silent is left out, and one
//   whose beam is blocked by a mountain does not count behind it (hills.json). NOAA's map tells where there is weather at all: echoes far from any are not drawn, and a radar without weather in its area is not even asked.
// Runs in a worker after level2.js, which has the unpacking, and in Node for the tests. nation.js gets the files and says what to draw.
(function (root) {
  'use strict';
  const RAD = Math.PI / 180, RE = 6371008.8, KA = RE * 4 / 3, STEP = 25, TURN = 65536 / (2 * Math.PI);      // STEP: distances are kept in steps of 25 m, directions in 65,536 steps
  const REACH = { N0B: 460e3, N0G: 300e3 }, WIDTH = { 153: 250, 154: 250, 165: 250 };      // meters: how far a radar can show something, and how long one gate is in each product
  const B = 16, NONE = 255, CAP = 60, FEW = 1 / 400, NEAR = { rain: 4.5, wind: 10.5 };                                       // NOAA's map is kept in blocks of 16 by 16 points, those without echoes only once. NONE: no radar sees this place. FEW: a radar with less than this share of a square is not worth its file. NEAR: how close to weather an echo has to be, see near below

  // ---- the picture of one radar ----
  // { code, lat, lon, alt, elev, t, n: rays, ng: gates, dr, a, b: a value v stands for a + b v, data }. Row k of the data runs from k to k + 1 n-th of the full circle, clockwise from north. 0: nothing, 1: range folded.
  function read(b, bunzip) {
    let p = 0; for (let k = 0; k < 2; k++) { while (p + 2 < b.length && !(b[p] === 13 && b[p + 1] === 13 && b[p + 2] === 10)) p++; p += 3; }      // two lines of text come first
    if (b.length < p + 140) throw new Error('Too short'); b = b.subarray(p); const h = new DataView(b.buffer, b.byteOffset, b.length), i16 = k => h.getInt16(2 * k), u16 = k => h.getUint16(2 * k); if (i16(9) !== -1) throw new Error('Not a picture of a radar');
    let d = b.subarray(120); if (d[0] === 0x42 && d[1] === 0x5a) d = bunzip(d); if (!d || d.length < 40) throw new Error('It cannot be unpacked'); const v = new DataView(d.buffer, d.byteOffset, d.length), code = i16(0), dr = WIDTH[code];
    if (!dr || v.getInt16(0) !== -1 || v.getUint16(16) !== 16) throw new Error('Another kind of picture'); const ng = v.getUint16(20), rays = v.getUint16(28); if (!rays || !ng) throw new Error('Nothing in it');
    const n = Math.round(3600 / (v.getUint16(34) || 10)), data = new Uint8Array(n * ng); let q = 30;
    for (let r = 0; r < rays && q + 6 <= d.length; r++) { const size = v.getUint16(q), at = (v.getUint16(q + 2) + v.getUint16(q + 4) / 2) / 3600; q += 6; const row = Math.floor((at - Math.floor(at)) * n) % n; data.set(d.subarray(q, Math.min(q + Math.min(size, ng), d.length)), row * ng); q += size + (size & 1); }
    const inc = i16(31) / 10; return { code, lat: h.getInt32(20) / 1000, lon: h.getInt32(24) / 1000, alt: i16(14) * .3048, elev: i16(29) / 10, t: (u16(20) - 1) * 864e5 + h.getUint32(42) * 1000, n, ng, dr, a: i16(30) / 10 - 2 * inc, b: inc, data };
  }
  const POWER = new Float64Array(256).map((_, v) => 10 ** (v / 20));      // how strong an echo is that has the value v: half a dBZ for every step
  // Where a radar's first pulse ends and the next begins it is blind for a moment, which draws thin rings into its picture of the wind. Gaps of up to 4 km between two speeds are closed, evenly from the one to the other, and so are single rays without any between two that have some.
  function mend(s) {
    const most = Math.round(4000 / s.dr), D = s.data, big = 25 / s.b; for (let r = 0; r < s.n; r++) { let last = -1; for (let g = 0, o = r * s.ng; g < s.ng; g++) { const v = D[o + g]; if (v < 2) continue; if (last >= 0 && g - last > 1 && g - last <= most) { const a = D[o + last]; if (Math.abs(v - a) < big) for (let k = last + 1; k < g; k++) D[o + k] = Math.round(a + (v - a) * (k - last) / (g - last)); } last = g; } }
    const n = s.n, ng = s.ng, half = big / 2; for (let r = 0; r < n; r++) { const o = r * ng, a = (r + n - 1) % n * ng, b = (r + 1) % n * ng; for (let g = 0; g < ng; g++) if (D[o + g] < 2) { const x = D[a + g], y = D[b + g]; if (x > 1 && y > 1 && Math.abs(x - y) < half) D[o + g] = x + y >> 1; } } return s;
  }
  // The same with m gates put together along the ray, for a map that is not that fine. Echoes: the mean strength where there is any. Wind: the mean speed. Range folded if most of it is.
  function coarse(s, m) {
    const ng = Math.floor(s.ng / m), data = new Uint8Array(s.n * ng), wind = s.code === 154;
    for (let r = 0; r < s.n; r++) for (let g = 0, o = r * s.ng; g < ng; g++, o += m) { let sum = 0, c = 0, f = 0; for (let j = 0; j < m; j++) { const v = s.data[o + j]; if (v > 1) { sum += wind ? v : POWER[v]; c++; } else if (v) f++; } data[r * ng + g] = f > c ? 1 : c * 2 >= m ? Math.round(wind ? sum / c : 20 * Math.log10(sum / c)) : 0; }
    return { ...s, ng, dr: s.dr * m, data };
  }

  // ---- NOAA's map ----
  // { w, s, e, n: its edges, nx, ny, d: degrees for one point, at: for every block its place in cells (0: no echo, 1: not seen by any radar), cells, near: how far it is to the next echo, one number for every 4 by 4 points }
  // The values are those of N0B: v stands for v / 2 - 33 dBZ, 0 for no echo. In the map of the echo tops (tops) it stands for v / 10 km. gz: the file, unzip(bytes, kind) gives back a stream.
  const KFT = 3.28084 / 10;                                         // from that to thousands of feet
  async function map(gz, unzip, tops) {
    const all = async s => new Uint8Array(await new Response(s).arrayBuffer()), b = await all(unzip(gz, 'gzip')), v = new DataView(b.buffer, b.byteOffset, b.length); let p = 16, G = null, png = null, R = 0, E = 0, D = 0;
    if (b.length < 200 || v.getUint32(0) !== 0x47524942) throw new Error('Not a map');
    while (p + 5 < b.length) { const n = v.getUint32(p), k = b[p + 4]; if (n === 0x37373737 || !n) break; if (k === 3) G = { nx: v.getUint32(p + 30), ny: v.getUint32(p + 34), n: v.getInt32(p + 46) / 1e6, w: v.getUint32(p + 50) / 1e6, dx: v.getUint32(p + 63) / 1e6, dy: v.getUint32(p + 67) / 1e6, scan: b[p + 71] }; if (k === 5) { if (v.getUint16(p + 9) !== 41 || b[p + 19] !== 16) throw new Error('Packed in another way'); R = v.getFloat32(p + 11); E = v.getInt16(p + 15); D = v.getInt16(p + 17); } if (k === 7) png = b.subarray(p + 5, p + n); p += n; }
    if (!G || !png || G.scan || png[0] !== 0x89 || Math.abs(G.dx - G.dy) > 1e-6) throw new Error('Another kind of map'); const { nx, ny } = G, d = G.dx, parts = [], h = new DataView(png.buffer, png.byteOffset, png.length);
    for (let q = 8; q + 12 <= png.length;) { const n = h.getUint32(q), k = h.getUint32(q + 4); if (k === 0x49484452 && (h.getUint32(q + 8) !== nx || h.getUint32(q + 12) !== ny || png[q + 16] !== 16 || png[q + 17] || png[q + 20])) throw new Error('Another kind of picture'); if (k === 0x49444154) parts.push(png.subarray(q + 8, q + 8 + n)); q += 12 + n; }
    const k = new Uint8Array(65536), F = 10 ** -D * 2 ** (E > -100 && E < 100 ? E : 0); for (let x = 0; x < 65536; x++) { const z = R * 10 ** -D + (x << 8 & 0xff00 | x >> 8) * F; k[x] = tops ? z < -2 ? NONE : z <= 0 ? 0 : Math.min(250, Math.max(1, Math.round(z * 10))) : z < -500 ? NONE : z < -32 ? 0 : Math.min(250, Math.max(2, Math.round((z + 33) * 2))); }      // by the two bytes of a number the way they lie in the file, the high one first
    const bx = Math.ceil(nx / B), by = Math.ceil(ny / B), at = new Uint16Array(bx * by), qx = Math.ceil(nx / 4), qy = Math.ceil(ny / 4), any = new Uint8Array(qx * qy), long = nx * 2, wide = bx * B; let cells = new Uint8Array(4096 * B * B), used = 2; cells.fill(NONE, B * B, 2 * B * B);
    let cur = new Uint8Array(long), old = new Uint8Array(long), one = new Uint16Array(cur.buffer), two = new Uint16Array(old.buffer), kind = -1, x = 0, j = 0; const strip = new Uint8Array(wide * B), or = new Uint8Array(bx), and = new Uint8Array(bx).fill(NONE);
    const block = rows => {                                        // sixteen lines are in: keep the blocks with something in them
      const J = ((j - 1) / B | 0) * bx; for (let i = 0; i < bx; i++) { if (!or[i]) at[J + i] = 0; else if (and[i] === NONE) at[J + i] = 1; else { if ((used + 1) * B * B > cells.length) { const c = new Uint8Array(cells.length * 2); c.set(cells); cells = c; } for (let r = 0, p = used * B * B; r < rows; r++) for (let o = r * wide + i * B, e = o + B; o < e; o++) cells[p++] = strip[o]; at[J + i] = used++; } }
      or.fill(0); and.fill(NONE);
    };
    const line = () => {                                          // one line of the picture is complete: undo the packing of a PNG, then keep it
      if (kind === 1) for (let i = 2; i < long; i++) cur[i] += cur[i - 2]; else if (kind === 2) for (let i = 0; i < long; i++) cur[i] += old[i]; else if (kind === 3) { cur[0] += old[0] >> 1; cur[1] += old[1] >> 1; for (let i = 2; i < long; i++) cur[i] += cur[i - 2] + old[i] >> 1; }
      else if (kind === 4) { cur[0] += old[0]; cur[1] += old[1]; for (let i = 2; i < long; i++) { const a = cur[i - 2], u = old[i], c = old[i - 2]; if (u === c) { cur[i] += a; continue; } if (a === c) { cur[i] += u; continue; } const g = a + u - c, pa = g > a ? g - a : a - g, pb = g > u ? g - u : u - g, pc = g > c ? g - c : c - g; cur[i] += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; } } else if (kind) throw new Error('A broken picture');
      for (let b = 0, i = 0, o = j % B * wide, q = (j >> 2) * qx; b < bx; b++) { let p = 0, a = NONE; for (const e = Math.min(i + B, nx); i < e; i++, o++) { const z = k[one[i]]; strip[o] = z; p |= z; a &= z; if (z && z !== NONE) any[q + (i >> 2)] = 1; } or[b] |= p; and[b] &= a; }
      const s = cur, t = one; cur = old; old = s; one = two; two = t; kind = -1; x = 0; j++; if (j % B === 0) block(B);
    };
    const rd = unzip(parts, 'deflate').getReader(); for (let c; !(c = await rd.read()).done;) { const u = c.value; let o = 0; while (o < u.length && j < ny) { if (kind < 0) { kind = u[o++]; continue; } const m = Math.min(long - x, u.length - o); cur.set(m === u.length ? u : u.subarray(o, o + m), x); x += m; o += m; if (x === long) line(); } }
    if (j < ny) throw new Error('A part of the map is missing'); if (ny % B) block(ny % B);
    // near: 0 with an echo in it, otherwise the way to the next one in thirds of these squares of 4 by 4 points (one is about 2.5 miles wide), at most CAP. Once from the top down and once back
    const near = new Uint8Array(qx * qy).fill(CAP); for (let o = 0; o < any.length; o++) if (any[o]) near[o] = 0;
    for (const e of [1, -1]) for (let k = 0, o = e > 0 ? 0 : qx * qy - 1; k < qx * qy; k++, o += e) { let v = near[o]; if (!v) continue; const x = o % qx, a = e > 0 ? x > 0 : x < qx - 1, b = e > 0 ? o >= qx : o < qx * (qy - 1), c = e > 0 ? x < qx - 1 : x > 0; if (a && near[o - e] + 3 < v) v = near[o - e] + 3; if (b) { const p = o - e * qx; if (near[p] + 3 < v) v = near[p] + 3; if (a && near[p - e] + 4 < v) v = near[p - e] + 4; if (c && near[p + e] + 4 < v) v = near[p + e] + 4; } near[o] = v; }
    const west = G.w - d / 2 > 180 ? G.w - d / 2 - 360 : G.w - d / 2, north = G.n + d / 2;
    return { w: west, n: north, e: west + nx * d, s: north - ny * d, nx, ny, d, bx, at, cells: cells.slice(0, used * B * B), qx, qy, near };
  }
  // The value at one point of the map, by its column and row
  const point = (m, i, j) => m.cells[(m.at[(j >> 4) * m.bx + (i >> 4)] * B + (j & 15)) * B + (i & 15)];
  const column = (m, lon) => ((lon - m.w) % 360 + 360) % 360 / m.d;      // may lie outside

  // ---- which radar where ----
  const LOW = .48;      // degrees: the lowest tilt, the same at every radar
  // hide: from how many km on at least half of the lowest beam is hidden by mountains, trees or towers, for each of 360 degrees, 0 where nothing is in its way (hills.json, unpacked by nation.js)
  function site([id, , , lat, lon, alt], hide = null, tilt = LOW) {
    let min = 1e9; if (hide) for (const k of hide) if (k) min = Math.min(min, k * 1000); const veil = hide && hide.map((_, a) => { let m = 0; for (let j = 355; j <= 365; j++) { const k = hide[(a + j) % 360]; if (k && !(m && m < k)) m = k; } return m; }); return { id, lat, lon, alt, tilt, sin: Math.sin(lat * RAD), cos: Math.cos(lat * RAD), up: Math.tan(tilt * RAD), more: Math.tan((tilt + 1) * RAD), part: Math.tan((tilt + .25) * RAD), hide: min < 1e9 ? hide : null, veil, min };      // more: one degree higher, about what NOAA's map takes behind a mountain. part: the middle of what is left of a beam that is half hidden. veil: like hide, but five degrees wider on both sides, for the wind
  }
  // Is at least half of the lowest beam hidden there? d: how far, in meters, x and y: in which direction, to the east and to the north.
  // An echo looks too weak then, so it comes from a higher tilt. The wind does not get slower by it: where such a beam still shows one it is nearly as good as in the open (half of them within 3.6 knots of NOAA's analysis, in the open within 3.1). But in every third place it shows none.
  // So for the wind (wind) this only means: have another radar ready there. How much each of them sees decides then, see fade(). And between two hidden directions there are often some that are nearly half hidden, so it reaches a little further.
  const shut = (s, d, x, y, wind) => { if (!s.hide || d <= s.min) return false; let a = Math.atan2(x, y); if (a < 0) a += 2 * Math.PI; const e = (wind ? s.veil : s.hide)[Math.min(359, Math.floor(a / RAD))]; return !!e && d > e * 1000; };
  // The best radar for one place: { i, high: only with a higher tilt, d, az, h: the middle of the beam above the sea } or null. L: the radars, off: those that are out (a Set of their places in L), wind: for the velocity, which only the lowest tilt has
  function best(L, lat, lon, wind, off) {
    let b = null; const s1 = Math.sin(lat * RAD), c1 = Math.cos(lat * RAD), far = REACH[wind ? 'N0G' : 'N0B'];
    for (let i = 0; i < L.length; i++) {
      const s = L[i]; if (off && off.has(i) || Math.abs(lat - s.lat) > 4.3) continue; const l = (lon - s.lon) * RAD, cl = Math.cos(l), x = c1 * Math.sin(l), y = s.cos * s1 - s.sin * c1 * cl; if (s.sin * s1 + s.cos * c1 * cl < .9) continue;
      const d = RE * Math.asin(Math.min(1, Math.hypot(x, y))); if (d > far) continue; let az = Math.atan2(x, y); if (az < 0) az += 2 * Math.PI;
      const hid = shut(s, d, x, y, wind), h = s.alt + d * (hid ? wind ? s.part : s.more : s.up) + d * d / (2 * KA); if (!b || h < b.h) b = { i, high: hid && !wind, d, az: az / RAD, h };
    } return b;
  }
  const ease = f => f <= 0 ? 0 : f >= 1 ? 1 : f * f * (3 - 2 * f);
  // For one square of the web map (n by n points): which radars each point shows. The lowest beam counts. Where another one is nearly as low, both do, by how much less than `band` meters it is higher. In flat country 400 m make a border some 10 miles wide. For the velocity it is wider, up to 30 miles for the whole country, for there the colors on both sides can be opposites. The closer the map, the narrower it gets: then the data matter more than a smooth picture.
  // num: how many radars a point has. who, az, dist, w: for each of them, point after point, its place in used, in which direction and how far from that radar the point is, and how much it counts (1 to 255). used: [[place in L, high, at how many points], …]. What is high is drawn from NOAA's map.
  // spare: how many of them, the last ones of the point, stand in for one that is half hidden there, as far as it sees no wind: the best radars of those with a free view, or nearly so. null if there are none in the square
  const seam = (z, wind) => !wind ? 400 : z < 7 ? 1300 : z < 8 ? 1000 : z < 9 ? 800 : 600;
  function plan(L, z, x, y, n, { wind = false, off = null, band = seam(z, wind) } = {}) {
    const w = 2 ** z, num = new Uint8Array(n * n), used = [], far = REACH[wind ? 'N0G' : 'N0B'], rim = wind ? 30e3 : 5e3, K0 = 16, m = n / K0, sl = new Float64Array(n), cl = new Float64Array(n), lonOf = i => ((x + (i + .5) / n) / w * 360 - 180) * RAD, latOf = j => Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + (j + .5) / n) / w)));
    let size = n * n, N = 0, who = new Uint8Array(size), az = new Uint16Array(size), dist = new Uint16Array(size), much = new Uint8Array(size), spare = null;
    for (let j = 0; j < n; j++) { const p = latOf(j); sl[j] = Math.sin(p); cl[j] = Math.cos(p); }
    const at = (la, lo) => [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)], gap = (a, b) => 2 * RE * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2)), mid = (i0, i1, j0, j1) => { const c = at(latOf((j0 + j1) / 2), lonOf((i0 + i1) / 2)); return [c, Math.max(...[[i0, j0], [i1, j0], [i0, j1], [i1, j1], [i0, (j0 + j1) / 2], [(i0 + i1) / 2, j1], [(i0 + i1) / 2, j0]].map(([i, j]) => gap(c, at(latOf(j), lonOf(i)))))]; };
    const [c0, r0] = mid(-.5, n - .5, -.5, n - .5), all = []; for (let i = 0; i < L.length; i++) { if (off && off.has(i)) continue; const s = L[i], p = at(s.lat * RAD, s.lon * RAD); if (gap(c0, p) > r0 + far) continue; const sn = new Float64Array(n), cn = new Float64Array(n); for (let k = 0; k < n; k++) { const l = lonOf(k) - s.lon * RAD; sn[k] = Math.sin(l); cn[k] = Math.cos(l); } all.push({ s, i, p, sn, cn, slot: [0, 0], h: 0, x: 0, y: 0, d: 0, hid: false, out: false }); }
    // The blocks first: in each only a few radars can count. Then line by line, for the points have to come in order.
    const K = []; for (let bj = 0; bj < K0 && all.length; bj++) for (let bi = 0; bi < K0; bi++) {
      const i0 = bi * m, j0 = bj * m, [c, r] = mid(i0 - .5, i0 + m - .5, j0 - .5, j0 + m - .5); let top = 1e9; const Q = []; for (const q of all) { const s = q.s, d = gap(c, q.p), lo = Math.max(0, d - r), hi = d + r, hid = s.hide && hi > s.min; if (hi <= far - rim && !(hid && wind)) top = Math.min(top, s.alt + hi * (hid ? s.more : s.up) + hi * hi / (2 * KA)); if (lo <= far) Q.push([s.alt + lo * s.up + lo * lo / (2 * KA), q]); }
      K.push(Q.filter(k => k[0] < top + band).map(k => k[1]));
    }
    // Those of Q that look less than `band` higher than low. late: they only stand in
    const take = (Q, low, o, late) => {
      for (const q of Q) {
        if (q.h > low + band || late && q.out) continue; const f = Math.round(255 * ease(1 - (q.h - low) / band) * ease((far - q.d) / rim)); if (f < 3) continue; const high = q.hid && !wind, k = high ? 1 : 0; if (!q.slot[k]) { used.push([q.i, high, 0]); q.slot[k] = used.length; }
        let a = Math.atan2(q.x, q.y); if (a < 0) a += 2 * Math.PI; used[q.slot[k] - 1][2]++; who[N] = q.slot[k] - 1; az[N] = Math.min(65535, a * TURN); dist[N] = q.d / STEP; much[N++] = f; num[o]++; if (late) (spare ||= new Uint8Array(n * n))[o]++;
      }
    };
    if (all.length) for (let j = 0, o = 0; j < n; j++) for (let i = 0; i < n; i++, o++) {
      const s1 = sl[j], c1 = cl[j], Q = K[(j / m | 0) * K0 + (i / m | 0)]; let low = 1e9, free = 1e9; for (const q of Q) {
        const s = q.s, ex = c1 * q.sn[i], no = s.cos * s1 - s.sin * c1 * q.cn[i], k = ex * ex + no * no, d = RE * Math.sqrt(k) * (1 + k * (1 / 6 + k * 3 / 40)); q.h = 1e9; if (d > far) continue; const hid = shut(s, d, ex, no, wind);
        q.h = s.alt + d * (hid ? wind ? s.part : s.more : s.up) + d * d / (2 * KA); q.x = ex; q.y = no; q.d = d; q.hid = hid; if (q.h < low) low = q.h;
      }
      if (wind) for (const q of Q) { q.out = q.hid && (q.h === low || shut(q.s, q.d, q.x, q.y)); if (!q.out && q.h < free) free = q.h; }      // out: cannot stand in. Only near a hidden direction, and not the lowest itself: it may
      if (low > 1e8) continue; if (N + 2 * Q.length > size) { size *= 2; const g = a => { const b = new a.constructor(size); b.set(a); return b; }; who = g(who); az = g(az); dist = g(dist); much = g(much); }
      take(Q, low, o, false); if (wind && low < free && free < 1e8) take(Q, free, o, true);
    }
    return { z, x, y, n, num, who: who.slice(0, N), az: az.slice(0, N), dist: dist.slice(0, N), w: much.slice(0, N), used, spare, L, band };
  }
  // For every radar of a plan: at how many of its points there is weather, by NOAA's maps M. Without any, its picture is not needed.
  function wet(P, M, wide) {
    const { n, num, who, used } = P, c = used.map(() => 0), G = M.map(m => lines(P, m)); for (let j = 0, o = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, o++) { const e = k + num[o]; if (j & 1 || i & 1) { k = e; continue; } if (e > k && away(M, G, i, j) <= wide) for (; k < e; k++) c[who[k]] += 4; k = e; } return c;
  }
  // For each column and each row of a square of the web map its place among the 4 by 4 squares of NOAA's map, to read between their middles. -1: outside
  function lines({ z, x, y, n }, m) {
    const w = 2 ** z, I = new Float32Array(n), J = new Float32Array(n);
    for (let k = 0; k < n; k++) { const i = column(m, (x + (k + .5) / n) / w * 360 - 180) / 4, j = (m.n - Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + (k + .5) / n) / w))) / RAD) / m.d / 4; I[k] = i < m.qx ? Math.min(m.qx - 1.001, Math.max(0, i - .5)) : -1; J[k] = j >= 0 && j < m.qy ? Math.min(m.qy - 1.001, Math.max(0, j - .5)) : -1; } return { I, J };
  }
  // How far this point is from the next weather, in the steps of near. 0 where NOAA has no map or sees nothing itself: there nobody can tell.
  const away = (M, G, i, j) => {
    for (let k = 0; k < M.length; k++) { const a = G[k].I[i], b = G[k].J[j], m = M[k]; if (a < 0 || b < 0) continue; const p = a | 0, q = b | 0, u = a - p, v = b - q, o = q * m.qx + p, N = m.near, d = (N[o] * (1 - u) + N[o + 1] * u) * (1 - v) + (N[o + m.qx] * (1 - u) + N[o + m.qx + 1] * u) * v; if (d > 4 && point(m, Math.min(m.nx - 1, Math.round(a * 4 + 2)), Math.min(m.ny - 1, Math.round(b * 4 + 2))) === NONE) continue; return d; } return 0;
  };

  // ---- drawing ----
  // From a distance over the ground (in steps of 25 m) to the gate that shows it
  const luts = new Map(); function gates(s) {
    const key = [s.dr, s.ng, s.elev].join(); let g = luts.get(key); if (!g) { if (luts.size > 24) luts.clear(); luts.set(key, g = new Uint16Array(65536)); for (let k = 0; k < 65536; k++) { const c = (k + .5) * STEP / KA; g[k] = Math.min(65535, Math.floor(KA * Math.sin(c) / Math.cos(s.elev * RAD + c) / s.dr)); } } return g;
  }
  // The values of NOAA's maps M in one square of the web map, as in N0B (0: no echo, NONE: not seen). A point that covers several of theirs shows the mean strength of the echoes in it, if they fill at least a third, and of the echo tops (most) the highest one.
  function noaa({ z, x, y, n }, M, most = false) {
    const w = 2 ** z, out = new Uint8Array(n * n).fill(NONE), lat = j => Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + j / n) / w))) / RAD;
    for (const m of M) {
      const c0 = column(m, x / w * 360 - 180), dx = 360 / w / n / m.d; if (c0 >= m.nx && c0 + n * dx < 360 / m.d) continue; const row = new Float64Array(n + 1); for (let j = 0; j <= n; j++) row[j] = (m.n - lat(j)) / m.d; if (row[n] <= 0 || row[0] >= m.ny) continue;
      const k = Math.max(1, Math.min(8, Math.round(dx))), turn = 360 / m.d;      // k by k samples for one point
      for (let j = 0; j < n; j++) {
        const y0 = row[j], dy = row[j + 1] - y0, ky = Math.max(1, Math.min(8, Math.round(dy))); if (y0 + dy <= 0 || y0 >= m.ny) continue;
        for (let i = 0, o = j * n; i < n; i++, o++) {
          if (out[o] !== NONE) continue; let sum = 0, c = 0, all = 0, last = 0, hi = 0;
          for (let b = 0; b < ky; b++) { const q = Math.floor(y0 + (b + .5) / ky * dy); if (q < 0 || q >= m.ny) continue; for (let a = 0; a < k; a++) { let p = Math.floor(c0 + (i + (a + .5) / k) * dx); if (p >= turn) p -= turn; if (p < 0 || p >= m.nx) continue; const v = m.cells[(m.at[(q >> 4) * m.bx + (p >> 4)] * B + (q & 15)) * B + (p & 15)]; if (v === NONE) continue; all++; if (v) { c++; last = v; sum += POWER[v]; if (v > hi) hi = v; } } }
          if (all) out[o] = c * 3 < all ? 0 : most ? hi : c === 1 ? last : c ? Math.round(20 * Math.log10(sum / c)) : 0;
        }
      }
    } return out;
  }
  // The reflectivity in one square of the web map, one byte for each point as in the pictures of the radars. P: from plan(). S: for each of P.used its sweep, or null: then NOAA's map takes its place. M: NOAA's maps.
  function draw(P, S, M, wide = NEAR.rain) {
    const { n, num, who, az, dist, w, used } = P, out = new Uint8Array(n * n), G = S.map(s => s && gates(s)), H = M.map(m => lines(P, m)), D = S.map((s, k) => used[k][1] ? null : s), fill = D.some(s => !s) || num.some(k => !k) ? noaa(P, M) : null;
    for (let j = 0, o = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, o++) {
      const c = num[o]; let v = 0; if (!c) { v = fill[o]; out[o] = v === NONE ? 0 : v; continue; }
      if (c === 1) { const s = D[who[k]], g = s ? G[who[k]][dist[k]] : 0; v = !s ? fill[o] === NONE ? 0 : fill[o] : g < s.ng ? s.data[(az[k] * s.n >>> 16) * s.ng + g] : 0; if (v === 1) v = 0; k++; }
      else { let sum = 0, some = 0, all = 0; for (const e = k + c; k < e; k++) { const s = D[who[k]], g = s ? G[who[k]][dist[k]] : 0, q = !s ? fill[o] === NONE ? 0 : fill[o] : g < s.ng ? s.data[(az[k] * s.n >>> 16) * s.ng + g] : 0; all += w[k]; if (q > 1) { sum += w[k] * q; some += w[k]; } } v = some * 2 >= all ? Math.round(sum / some) : 0; }
      if (v && away(M, H, i, j) > wide) v = 0; out[o] = v;
    } return out;
  }
  // Where the wind spins: a tornado is wind toward the radar right beside wind away from it. A second radar sees the same two from another side, so mixed together they would wipe each other out.
  // near: one number for every degree and every km, from 0 to 255: how close it is to a place where the speed changes by SPIN m/s or more over some 2.5 km across the beam. All of it within 3 km, nothing beyond 8.
  // C: such places that lie together are one whirl, [latitude and longitude of its middle, how many they are]. id: which of them a cell is close to. A long line of them is cut into pieces of 16 km.
  const SPIN = 25, SG = 240; function spin(s) {
    if (s.spin) return s.spin; const n = s.n, m = Math.max(1, Math.round(1000 / s.dr)), V = new Float32Array(n * SG).fill(NaN), hit = [], out = new Uint8Array(360 * SG), id = new Uint16Array(360 * SG), step = 2 * Math.PI / n;
    for (let r = 0, o = 0; r < n; r++) for (let g = 0; g < SG; g++, o++) { let sum = 0, c = 0; for (let k = 0, p = r * s.ng + g * m; k < m && g * m + k < s.ng; k++) { const v = s.data[p + k]; if (v > 1) { sum += v; c++; } } if (c * 2 >= m) V[o] = sum / c * s.b; }
    for (let g = 4; g < SG; g++) { const k = Math.max(1, Math.min(Math.round(n / 30), Math.round(1.25 / ((g + .5) * step)))); for (let r = 0; r < n; r++) if (Math.abs(V[(r + k) % n * SG + g] - V[(r - k + n) % n * SG + g]) >= SPIN) hit.push((r + .5) * step, g + .5); }
    const cells = new Map(), C = [], whose = i => { const x = hit[i + 1] * Math.sin(hit[i]), y = hit[i + 1] * Math.cos(hit[i]); return [x, y, Math.round(x / 4) + 500, Math.round(y / 4) + 500]; };
    for (let i = 0; i < hit.length; i += 2) { const [x, y, p, q] = whose(i), k = p * 1000 + q, c = cells.get(k); if (c) { c.x += x; c.y += y; c.c++; } else cells.set(k, { p, q, x, y, c: 1, g: -1 }); }
    for (const c of cells.values()) {
      if (c.g >= 0) continue; const Q = [c]; c.g = -2; for (const e of Q) for (let k = 0; k < 9; k++) { const f = cells.get((e.p + k % 3 - 1) * 1000 + e.q + (k / 3 | 0) - 1); if (f && f.g === -1) { f.g = -2; Q.push(f); } }
      const wide = Math.max(...['p', 'q'].map(k => Math.max(...Q.map(e => e[k])) - Math.min(...Q.map(e => e[k])))) > 5, part = new Map(); for (const e of Q) { const k = wide ? (e.p >> 2) * 1000 + (e.q >> 2) : 0; let g = part.get(k); if (!g) { part.set(k, g = [C.length, 0, 0, 0]); C.push(g); } e.g = g[0]; g[1] += e.x; g[2] += e.y; g[3] += e.c; }
    }
    s.spin = { near: out, id, C: C.map(([, x, y, c]) => { const d = Math.hypot(x, y) / c * 1000 / RE, z = Math.atan2(x, y), la = Math.asin(Math.sin(s.lat * RAD) * Math.cos(d) + Math.cos(s.lat * RAD) * Math.sin(d) * Math.cos(z)); return [la / RAD, s.lon + Math.atan2(Math.sin(z) * Math.sin(d) * Math.cos(s.lat * RAD), Math.cos(d) - Math.sin(s.lat * RAD) * Math.sin(la)) / RAD, c]; }) };
    for (let i = 0; i < hit.length; i += 2) {
      const a = hit[i], d = hit[i + 1], [, , p, r] = whose(i), g = cells.get(p * 1000 + r).g, wide = Math.min(180, Math.ceil(8 / d / RAD)), a0 = Math.floor(a / RAD);
      for (let q = Math.max(0, Math.floor(d - 8)); q < Math.min(SG, d + 8); q++) for (let j = -wide; j <= wide; j++) { const o = (a0 + j + 720) % 360 * SG + q, y = Math.round(255 * ease((8 - Math.hypot(q + .5 - d, d * ((a0 + j + .5) * RAD - a))) / 5)); if (y > out[o]) { out[o] = y; id[o] = g; } }
    } return s.spin;
  }
  // A whirl belongs to one radar as a whole. Otherwise the border between two of them could run right through a tornado, and it would have four spots instead of two. Each radar sees it a little elsewhere, for they look at other heights and at other times: what lies within 10 km is one.
  // It gets the radar that looks lowest at the middle of them, of those that see it spin. The answer: for each scan of S, for each of its whirls, the place of that radar in S, or -1 if there is one that looks much lower and is not blind there, or if it is so small that it may be noise. at: the places in L of the radars of S
  function owners(L, at, S, band) {
    const all = [], out = S.map(s => s ? new Int16Array(spin(s).C.length).fill(-1) : null); S.forEach((s, k) => { if (s) s.spin.C.forEach(([lat, lon, c], j) => all.push({ k, j, lat, lon, c, x: lon * 111.2 * Math.cos(lat * RAD), in: false })); }); if (all.length > 1500) return out;
    const high = (k, lat, lon, see) => { const s = L[at[k]], y = (lat - s.lat) * 111.2, x = (((lon - s.lon) % 360 + 540) % 360 - 180) * 111.2 * Math.cos((lat + s.lat) / 2 * RAD), d = 1000 * Math.hypot(x, y), hid = shut(s, d, x, y, true); return see && hid && share(S[k])[Math.floor((Math.atan2(x, y) / RAD + 360) % 360) * NG + Math.min(NG - 1, d / DR | 0)] < .2 ? 1e9 : s.alt + d * (hid ? s.part : s.up) + d * d / (2 * KA); };
    for (const c of all) {
      if (c.in) continue; const Q = [c]; c.in = true; for (const e of Q) for (const f of all) if (!f.in && Math.abs(f.lat - e.lat) < .09 && Math.hypot((f.lat - e.lat) * 111.2, (f.lon - e.lon) * 111.2 * Math.cos(e.lat * RAD)) < 10) { f.in = true; Q.push(f); }
      if (Q.reduce((p, q) => p + q.c, 0) < 3) continue; const lat = Q.reduce((p, q) => p + q.lat, 0) / Q.length, lon = Q.reduce((p, q) => p + q.lon, 0) / Q.length; let own = -1, h = 1e9, low = 1e9; for (const q of Q) { const z = high(q.k, lat, lon); if (z < h) { h = z; own = q.k; } } S.forEach((s, k) => { if (s) low = Math.min(low, high(k, lat, lon, true)); }); if (h - low < band / 2) for (const q of Q) out[q.k][q.j] = own;
    } return out;
  }
  // How much of the wind around a place a radar sees, from 0 to 1, in 360 directions by 2 km: the share of its gates with a value, over some 14 degrees and 14 km. One gate for each is enough for that
  function share(s) {
    if (s.share) return s.share; const C = new Float32Array(NR * NG), m = Math.max(1, Math.round(DR / s.dr));
    for (let a = 0, o = 0; a < NR; a++) { const p = Math.floor((a + .5) * s.n / NR) % s.n * s.ng, q = m >> 1, last = Math.min(NG, Math.floor(s.ng / m)); for (let g = 0; g < last; g++) C[o + g] = s.data[p + g * m + q] > 1 ? 1 : 0; o += NG; }
    return s.share = blur(blur(C, 6, 3), 6, 3);
  }
  // The same for the velocity, as colors, for the same wind is toward one radar and away from the next: between two radars the one color fades into the other. tint(s): the 256 colors of a sweep. Range folded, 1, shows only where no other radar sees the wind. A whirl is drawn by its own radar alone, on a map that is close enough to see it.
  // A radar that is half hidden may see the wind in some directions only. Filled up with what the next one sees, that would be stripes of opposite colors, as if the wind turned there. So what counts is how much each of the two sees around a place: the one fades into the other where that changes, and a narrow gap stays a gap.
  // at: nothing is drawn, and the answer is which radar counts most at this one point: its place in who, or -1 for none
  function fade(P, S, M, tint, wide = NEAR.wind, at = -1) {
    const { n, num, who, az, dist, w, used, spare } = P, out = at < 0 ? new Uint32Array(n * n) : null, U = new Float64Array(64), sees = k => { const s = S[who[k]]; return s ? share(s)[(az[k] * NR >>> 16) * NG + Math.min(NG - 1, dist[k] * STEP / DR | 0)] : 0; }, G = S.map(s => s && gates(s)), H = M.map(m => lines(P, m)), T = S.map(s => s && tint(s)), O = P.z > 5 && S.length > 1 ? owners(P.L, used.map(u => u[0]), S, P.band) : null;
    for (let j = 0, o = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, o++) {
      const k0 = k, e = k + num[o], t = e - (spare ? spare[o] : 0); if (!out && o !== at) { k = e; continue; } let R = 0, g = 0, b = 0, A = 0, all = 0, fold = 0, lead = -1, more = 0, main = -1, peak = 0, less = 1, late = 0;      // lead: the radar whose whirl is close by, more: how close. t: from here on they stand in for one that is half hidden. main: which one counts most. less: how much those that stand in count, late: what they would give without that
      if (t < e) {
        let free = .02, most = 0; for (let q = t; q < e; q++) free = Math.max(free, sees(q) * Math.min(1, w[q] / 60)); for (let q = k; q < t; q++) { let f = 1; for (let c = t; f && c < e; c++) if (who[c] === who[q]) f = 0; if (f) { f = ease((sees(q) / free - .25) / .35); most = Math.max(most, f * w[q] / 255); } else f = 1; U[q - k] = f; } less = 1 - most;
      }
      if (O && t > k + 1) {
        let top = 0, own = -1; for (let q = k; q < t; q++) { const r = who[q], s = S[r], km = dist[q] * STEP / 1000 | 0; if (!s || km >= SG || !s.spin.C.length) continue; const c = (az[q] * 360 >>> 16) * SG + km, y = s.spin.near[c]; if (y > top && O[r][s.spin.id[c]] >= 0) { top = y; own = O[r][s.spin.id[c]]; } }
        if (top) for (let q = k; q < t; q++) if (who[q] === own) { const s = S[own], at = G[own][dist[q]]; if (at < s.ng && s.data[(az[q] * s.n >>> 16) * s.ng + at] > 1) { lead = q; more = top / 255; } }
      }
      for (; k < e; k++) { const q = who[k], s = S[q]; if (!s) continue; const at = G[q][dist[k]]; if (at >= s.ng) continue; const v = s.data[(az[k] * s.n >>> 16) * s.ng + at]; if (!v) continue; if (v === 1) { fold = T[q][1]; if (main < 0) main = k; continue; } const c = T[q][v], f = w[k] * (t === e ? 1 : k < t ? U[k - k0] : less) * (1 - more) + (k === lead ? 255 * more : 0), a = (c >>> 24) * f; if (f > peak) { peak = f; main = k; } R += (c & 255) * a; g += (c >> 8 & 255) * a; b += (c >> 16 & 255) * a; A += a; all += f; if (k >= t) late += w[k] * (1 - more); }
      if (!all && !fold) continue; const d = away(M, H, i, j); if (d > wide) continue; if (!out) return main; const f = Math.min(1, (wide - d) / 1.5) * (all ? Math.min(1, late ? (all - late * less) / 60 + less * Math.min(1, late / 60) : all / 60) : 1); if (!all) { out[o] = (Math.round((fold >>> 24) * f) << 24 | fold & 0xffffff) >>> 0; continue; } if (A) out[o] = (Math.round(A / all * f) << 24 | Math.round(b / A) << 16 | Math.round(g / A) << 8 | Math.round(R / A)) >>> 0;
    } return out || -1;
  }

  // ---- the wind from several radars ----
  // A radar only knows how fast the wind blows toward it or away from it, so the same wind is green for one and red for the next. Two or three that look at a place from different sides give the wind itself.
  // For that every radar gets a coarser picture of its velocities, 360 rays by 2 km, with the gaps between the gates closed. v: the speed away from it, c: how much of the place it really sees (0 to 1),
  // ring: the wind [to the east, to the north, trust] on rings around it, where it sees most of the circle: as the beam turns, the wind shows from which side it comes
  const NR = 360, DR = 2000, NG = 150, LEVEL = 1500, NP = 51, TALL = 2500;
  function blur(X, ra, rg) {
    const Y = new Float32Array(X.length), Z = new Float32Array(X.length);
    for (let a = 0; a < NR; a++) { const o = a * NG; let q = 0; for (let g = -rg; g <= rg; g++) q += X[o + Math.max(0, g)]; for (let g = 0; g < NG; g++) { Y[o + g] = q / (2 * rg + 1); q += X[o + Math.min(NG - 1, g + rg + 1)] - X[o + Math.max(0, g - rg)]; } }
    for (let g = 0; g < NG; g++) { let q = 0; for (let a = -ra; a <= ra; a++) q += Y[(a + NR) % NR * NG + g]; for (let a = 0; a < NR; a++) { Z[a * NG + g] = q / (2 * ra + 1); q += Y[(a + ra + 1) % NR * NG + g] - Y[(a - ra + NR) % NR * NG + g]; } } return Z;
  }
  function prep(s) {
    const V = new Float32Array(NR * NG), C = new Float32Array(NR * NG), k = Math.max(1, Math.round(s.n / NR)), m = Math.max(1, Math.round(DR / s.dr));
    for (let a = 0, o = 0; a < NR; a++) for (let g = 0; g < NG; g++, o++) { let sum = 0, c = 0; for (let i = 0; i < k; i++) { const p = (Math.floor(a * s.n / NR) + i) % s.n * s.ng, e = Math.min(s.ng, (g + 1) * m); for (let q = g * m; q < e; q++) { const v = s.data[p + q]; if (v > 1) { sum += v; c++; } } } if (c) { C[o] = c / (k * m); V[o] = (s.a + s.b * sum / c) * C[o]; } }
    const v1 = blur(V, 1, 1), c1 = blur(C, 1, 1), v2 = blur(blur(V, 3, 2), 3, 2), c = blur(blur(C, 3, 2), 3, 2), v = new Float32Array(NR * NG), fit = []; for (let o = 0; o < v.length; o++) v[o] = c1[o] > .15 ? v1[o] / c1[o] : c[o] > .02 ? v2[o] / c[o] : 0;
    for (let g = 0; g < NG; g++) {
      const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], part = new Uint8Array(12); let m = 0; for (let a = 0; a < NR; a++) { const o = a * NG + g; if (C[o] < .2) continue; const z = (a + .5) * RAD, f = [Math.sin(z), Math.cos(z), 1], x = V[o] / C[o]; part[a / 30 | 0]++; m++; for (let i = 0; i < 3; i++) { A[i][3] += f[i] * x; for (let j = 0; j < 3; j++) A[i][j] += f[i] * f[j]; } }
      const cover = part.reduce((p, q) => p + (q > 6), 0); if (cover < 7) { fit.push(null); continue; } A[0][0] += .02 * m; A[1][1] += .02 * m; A[2][2] += .3 * m; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (j !== i) { const f = A[j][i] / A[i][i]; for (let q = 0; q < 4; q++) A[j][q] -= f * A[i][q]; } fit.push([A[0][3] / A[0][0], A[1][3] / A[1][1], Math.min(1, (cover - 6) / 4)]);
    }
    const ring = fit.map((_, g) => { let u = 0, n = 0, t = 0; for (let j = -12; j <= 12; j++) { const x = fit[g + j]; if (!x) continue; const f = (1 - Math.abs(j) / 13) ** 2 * x[2]; u += f * x[0]; n += f * x[1]; t += f; } return t > .3 ? [u / t, n / t, Math.min(1, t / 3)] : null; });
    // The beam climbs on its way out, so the rings also show how the wind changes with height. prof: the wind to the east and to the north every 100 m above the radar, a smooth curve through what the rings say. NaN more than 500 m above or below all of them
    const up = Math.tan(s.elev * RAD), prof = new Float32Array(2 * NP).fill(NaN), P = []; for (let g = 0; g < NG; g++) if (ring[g] && ring[g][2] > .3) { const d = (g + .5) * DR, h = (d * up + d * d / (2 * KA)) / 1000; if (h < 5) P.push([h, ...ring[g]]); }
    if (P.length > 8) {
      const lo = P[0][0], hi = P[P.length - 1][0], n = hi - lo > 2.5 ? 4 : hi - lo > 1 ? 3 : 2, x = h => { const t = (Math.max(lo, Math.min(hi, h)) - lo) / (hi - lo) * 2 - 1; return [1, t, t * t, t * t * t].slice(0, n); }, A = Array.from({ length: n }, () => new Float64Array(n + 2));
      P.forEach(([h, a, b, w], k) => { const f = x(h), u = w * ((P[Math.min(P.length - 1, k + 1)][0] - P[Math.max(0, k - 1)][0]) + .01); for (let i = 0; i < n; i++) { for (let q = 0; q < n; q++) A[i][q] += u * f[i] * f[q]; A[i][n] += u * f[i] * a; A[i][n + 1] += u * f[i] * b; } });
      for (let i = 0; i < n; i++) { A[i][i] += .01 * i; for (let q = 0; q < n; q++) if (q !== i) { const f = A[q][i] / A[i][i]; for (let c = i; c < n + 2; c++) A[q][c] -= f * A[i][c]; } } for (let k = 0; k < NP; k++) { const h = k / 10; if (h < lo - .5 || h > hi + .5) continue; const f = x(h); for (let c = 0; c < 2; c++) prof[2 * k + c] = f.reduce((t, y, i) => t + y * A[i][n + c] / A[i][i], 0); }
    }
    return { v, c, ring, prof };
  }
  // How high the country is around a place: the heights of the radars there, the nearer the more. A single one on a mountain does not say much. Kept for every full degree
  const highs = new WeakMap(); function high(L, lat, lon) {
    let M = highs.get(L); if (!M) highs.set(L, M = new Map()); const la = Math.floor(lat), lo = Math.floor(lon), y = lat - la, x = lon - lo; let h = 0;
    for (let k = 0; k < 4; k++) { const p = la + (k >> 1), q = lo + (k & 1), id = p * 1000 + q; let v = M.get(id); if (v === undefined) { let t = 1e-9, a = 0; for (const s of L) { const dy = s.lat - p, dx = ((s.lon - q) % 360 + 540) % 360 - 180, w = Math.exp(-(dy * dy + (dx * s.cos) ** 2) / 6.5); t += w; a += w * s.alt; } M.set(id, v = a / t); } h += v * (k & 1 ? x : 1 - x) * (k >> 1 ? y : 1 - y); } return h;
  }
  // The wind LEVEL meters above the country, some 5,000 feet, at the points where the columns lon and the rows lat cross: { u, v: to the east and to the north in m/s, NaN where no radar sees any, q: how well it is known, 0 (only its part toward or away from one radar) to 1, a: how much of it to show, 0 to 1: from one radar alone it takes a full circle of wind around it, for one direction does not tell the speed, h: how high above the sea they look there, m: how many radars }.
  // W: for each radar of L what prep() made of its velocities, or null. What counts is how low a radar looks there, and how much it sees. Tested against NOAA's analysis (RAP) on eight stormy days: half of the speeds within 5 knots, 8 in 10 within 10, and half of the directions within 11 degrees.
  // Each radar looks at another height. What its rings say about the change of the wind with height brings its speeds to the one height of the map. Without them only what is usual can be said: close to the ground the wind is slower.
  // tall: how fast a radar counts less for looking higher, in meters. most: how many radars at a place. back, zero: how much the wind leans toward that of the rings, and toward none, where it is not known well. odd: from how many m/s on a radar that does not agree with the others counts less. level: false for the wind right where the beams are
  function winds(L, W, lon, lat, { tall = 1000, most = 5, back = .07, level = true, zero = .001, odd = 14 } = {}) {
    const nx = lon.length, ny = lat.length, u = new Float32Array(nx * ny).fill(NaN), v = new Float32Array(nx * ny).fill(NaN), q = new Float32Array(nx * ny), h = new Float32Array(nx * ny), al = new Float32Array(nx * ny), m = new Uint8Array(nx * ny), far = REACH.N0G, R = [], K = Array.from({ length: most }, () => ({ r: null, alt: 0, h: 0, d: 0, x: 0, y: 0, w: 0, v: 0 }));
    const mid = lon[nx >> 1], wide = Math.abs(lon[nx - 1] - lon[0]) / 2, low = Math.min(lat[0], lat[ny - 1]) - 2.8, top = Math.max(lat[0], lat[ny - 1]) + 2.8;
    for (let i = 0; i < L.length; i++) { const s = L[i]; if (!W[i] || s.lat < low || s.lat > top || Math.abs(((s.lon - mid) % 360 + 540) % 360 - 180) > wide + 6) continue; R.push({ s, w: W[i], sn: Float64Array.from(lon, l => Math.sin((l - s.lon) * RAD)), cn: Float64Array.from(lon, l => Math.cos((l - s.lon) * RAD)) }); }
    for (let j = 0, o = 0; j < ny; j++) {
      const s1 = Math.sin(lat[j] * RAD), c1 = Math.cos(lat[j] * RAD), N = R.filter(r => Math.abs(r.s.lat - lat[j]) < 2.75);
      for (let i = 0; i < nx; i++, o++) {
        let n = 0; for (const r of N) {                            // the few that look lowest there
          const s = r.s, ex = c1 * r.sn[i], no = s.cos * s1 - s.sin * c1 * r.cn[i], k = ex * ex + no * no; if (k > .00222) continue; const d = RE * Math.sqrt(k) * (1 + k / 6); if (d > far || d < 500) continue; const hid = shut(s, d, ex, no, true), z = s.alt + d * (hid ? s.part : s.up) + d * d / (2 * KA); if (n === most && z >= K[n - 1].h) continue;
          let p = n < most ? n++ : n - 1; const t = K[p]; while (p && K[p - 1].h > z) { K[p] = K[p - 1]; p--; } K[p] = t; t.r = r.w; t.alt = s.alt; t.h = z; t.d = d; t.x = ex; t.y = no; t.hid = hid;
        }
        if (!n) continue; const aim = level ? high(L, lat[j], lon[i]) + LEVEL : 0; let a = 0, b = 0, e = 0, f = 0, g = 0, T = 0, H = 0, pu = 0, pv = 0, pt = 0, seen = 0, low = 1e9;      // low: the height of the lowest one. One that is half hidden and sees nothing does not count as low
        for (let k = 0; k < n; k++) {
          const t = K[k], l = Math.hypot(t.x, t.y), fa = (Math.atan2(t.x, t.y) / RAD + 360) % 360 - .5, fg = t.d / DR - .5, a0 = Math.floor(fa), g0 = Math.max(0, Math.min(NG - 2, Math.floor(fg))), ta = fa - a0, tg = Math.max(0, Math.min(1, fg - g0)), A = ((a0 + NR) % NR) * NG + g0, B = ((a0 + 1) % NR) * NG + g0, C = t.r.c, V = t.r.v; t.x /= l; t.y /= l; t.w = 0;
          const w = [(1 - ta) * (1 - tg), (1 - ta) * tg, ta * (1 - tg), ta * tg], P = [A, A + 1, B, B + 1]; let c = 0, y = 0, z = 0; for (let p = 0; p < 4; p++) { const x = C[P[p]]; c += w[p] * x; if (x > .02) { y += w[p] * V[P[p]]; z += w[p]; } } low = Math.min(low, t.h + (t.hid ? 4000 * (1 - ease(c * 1.6)) : 0)); const near = Math.min(1, Math.exp((low - t.h) / tall)) * ease((TALL - t.h + low) / 900) * ease((far - t.d) / 40e3);
          let mu = 0, mv = 0, gr = 1, lean = null; if (level) { const X = t.r.prof, f0 = Math.max(0, Math.min(NP - 1.001, (t.h - t.alt) / 100)), f1 = Math.max(0, Math.min(NP - 1.001, (aim - t.alt) / 100)), k0 = f0 | 0, k1 = f1 | 0, r0 = f0 - k0, r1 = f1 - k1; const u1 = X[2 * k1] * (1 - r1) + X[2 * k1 + 2] * r1, v1 = X[2 * k1 + 1] * (1 - r1) + X[2 * k1 + 3] * r1; mu = u1 - X[2 * k0] * (1 - r0) - X[2 * k0 + 2] * r0; mv = v1 - X[2 * k0 + 1] * (1 - r0) - X[2 * k0 + 3] * r0; if (u1 === u1) lean = [u1, v1]; if (mu !== mu) { mu = mv = 0; gr = Math.pow(Math.max(60, Math.min(1000, aim - t.alt)) / Math.max(60, Math.min(1000, t.h - t.alt)), .2); } } if (lean) { const w = near * ease(1.6 - t.d / 150e3); pu += w * lean[0]; pv += w * lean[1]; pt += w; } else for (const [x, y] of [[t.r.ring[g0], 1 - tg], [t.r.ring[g0 + 1], tg]]) if (x) { const w = near * x[2] * y; pu += w * x[0] * gr; pv += w * x[1] * gr; pt += w; } if (z < .1) continue; t.w = near * ease(c * 1.6); t.v = y / z * gr + mu * t.x + mv * t.y; if (t.w > .001) { seen++; T += t.w; H += t.w * t.h; }
        }
        if (T < .01) continue; const lam = (back * Math.min(1, pt / T) + zero) * T; if (pt) { pu /= pt; pv /= pt; const x = Math.min(1, pt / T); pu *= x; pv *= x; } let x = 0, y = 0;
        for (let turn = 0; turn < (seen > 1 ? 2 : 1); turn++) {      // the second time with less trust in one that does not agree with the others
          a = b = e = f = g = 0; for (let k = 0; k < n; k++) { const t = K[k]; if (t.w <= .001) continue; const w = turn ? t.w / (1 + ((x * t.x + y * t.y - t.v) / odd) ** 2) : t.w; a += w * t.x * t.x; b += w * t.x * t.y; e += w * t.y * t.y; f += w * t.x * t.v; g += w * t.y * t.v; }
          const D = (a + lam) * (e + lam) - b * b, F = f + lam * pu, G = g + lam * pv; x = (F * (e + lam) - b * G) / D; y = ((a + lam) * G - b * F) / D;
        }
        const S = a + e, less = (S - Math.sqrt((a - e) ** 2 + 4 * b * b)) / 2 / T; u[o] = x; v[o] = y; h[o] = H / T; m[o] = seen; const sure = Math.min(1, less / .06 + .7 * Math.min(1, pt / T)); q[o] = sure * ease(T * 6); al[o] = ease((sure - .15) / .35) * ease((T - .06) * 5);
      }
    } return { u, v, q, h, m, a: al };
  }
  const lonAt = (x, w) => x / w * 360 - 180, latAt = (y, w) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / w))) / RAD;
  // The speed of that wind in one square of the web map, as colors. It is worked out every `step` points and runs evenly in between. C: its colors, evenly from 0 to `top` m/s
  function speed(L, W, { z, x, y, n }, M, C, top, step = z < 8 ? 4 : 8) {      // step has to go into n without a rest
    const w = 2 ** z, k = n / step + 1, F = winds(L, W, Float64Array.from({ length: k }, (_, i) => lonAt(x + i * step / n, w)), Float64Array.from({ length: k }, (_, j) => latAt(y + j * step / n, w))), out = new Uint32Array(n * n), G = M.map(m => lines({ z, x, y, n }, m)), Q = [0, 1, k, k + 1], wide = NEAR.wind;
    for (let j = 0, o = 0; j < n; j++) { const fj = (j + .5) / step, a = Math.floor(fj), v = fj - a; for (let i = 0; i < n; i++, o++) {
      const fi = (i + .5) / step, b = Math.floor(fi), u = fi - b, p = a * k + b; let A = 0, U = 0, V = 0; for (let c = 0; c < 4; c++) { const e = p + Q[c], g = F.a[e]; if (!(g > 0)) continue; const f = (c & 1 ? u : 1 - u) * (c > 1 ? v : 1 - v) * g; A += f; U += f * F.u[e]; V += f * F.v[e]; }
      if (A < .02) continue; const d = away(M, G, i, j); if (d > wide) continue; const c = C[Math.min(C.length - 1, Math.floor(Math.hypot(U, V) / A / top * C.length))]; out[o] = (Math.round((c >>> 24) * Math.min(1, A * 1.4) * Math.min(1, (wide - d) / 3)) << 24 | c & 0xffffff) >>> 0;
    } } return out;
  }

  // ---- in the app ----
  // One worker has all that belongs to its moments of the loop. Asked for a square it either draws it, or says what it lacks: maps: NOAA's maps, need: radars whose latest scan it does not know, load: scans it does not have (any more), each to be handed over with m gates put together.
  // scans: for each radar the name of its scan for this moment, or null if there is none.
  function serve() {
    const L2 = root.L2, held = new Map(), unzip = (b, kind) => new Blob(Array.isArray(b) ? b : [b]).stream().pipeThrough(new DecompressionStream(kind)), OWN = { ref: 'N0B', type: 'N0B', vel: 'N0G', wind: 'N0G' }; let L = [], size = 0, room = 1e8, T = {}, rain = [], peaks = null, tints = new Map();
    const drop = k => { const h = held.get(k); if (h) { held.delete(k); size -= h.b; } }, keep = (k, v, b) => { drop(k); held.set(k, { v, b }); size += b; return v; }, get = k => { const h = held.get(k); if (!h) return null; held.delete(k); held.set(k, h); return h.v; };      // what was used last stands at the end
    const trim = () => { for (const k of held.keys()) { if (size <= room) break; drop(k); } };
    const pick = (t, v) => t.L[Math.max(0, Math.min(t.L.length - 1, Math.floor((v - t.min) / (t.max - t.min) * t.L.length)))];
    const echo = floor => rain.floor === floor ? rain : (rain = Object.assign(Uint32Array.from({ length: 256 }, (_, v) => v < 2 || v === NONE || v / 2 - 33 < floor ? 0 : pick(T.ref, v / 2 - 33)), { floor })), tint = s => { const k = s.a + ',' + s.b; let c = tints.get(k); if (!c) tints.set(k, c = Uint32Array.from({ length: 256 }, (_, v) => v > 1 ? pick(T.vel, s.a + s.b * v) : v ? T.fold : 0)); return c; };
    // A scan with m gates put together, from a finer one if that is here
    const sweep = (key, m) => { const own = get(key + ':' + m); if (own) return own; for (let f = m / 2; f >= 1; f /= 2) { const s = get(key + ':' + f); if (s) { const c = coarse(s, m / f); return keep(key + ':' + m, c, c.data.length); } } return null; };
    const blown = key => { const p = get(key + ':w'); if (p) return p; const s = sweep(key, 4); if (!s) return null; const w = prep(s); return keep(key + ':w', w, NR * NG * 8); };
    const fine = (z, y, n) => { const px = 40075e3 * Math.cos(latAt(y + .5, 2 ** z) * RAD) / 2 ** z / n; return px > 900 ? 4 : px > 420 ? 2 : 1; };
    const offs = (scans, z, x, y) => { const S = new Set(), w = 2 ** z, a = lonAt(x, w) - 9, b = lonAt(x + 1, w) + 9, c = latAt(y + 1, w) - 5, d = latAt(y, w) + 5; L.forEach((s, i) => { if (scans[s.id] === null && s.lon > a && s.lon < b && s.lat > c && s.lat < d) S.add(i); }); return S; };
    // The scans for a square: those of the radars that count in it and have weather there
    const gather = ({ z, x, y, n, scans }, M, wind, get1, band) => {
      const off = offs(scans, z, x, y), k = `${band || (wind ? 'w' : 'r')}/${z}/${x}/${y}/${n}/${[...off]}`, P = get(k) || (p => keep(k, p, p.who.length * 6 + n * n))(plan(L, z, x, y, n, { wind, off, band })), C = wet(P, M, wind ? NEAR.wind : NEAR.rain), few = n * n * (band ? FEW / 8 : FEW), need = [], load = [];
      const S = P.used.map(([i, high], q) => { if (high || C[q] < few) return null; const id = L[i].id, key = scans[id]; if (key === undefined) { need.push(id); return null; } const s = get1(key); if (!s) load.push(key); return s; }); return { P, S, need, load, off };
    };
    const maps = zones => { const M = zones.map(k => get('m' + k)), lack = zones.filter((_, i) => !M[i]); return lack.length ? { lack } : { M }; };
    const OPS = {
      async init({ wasm, sites, colors, most }) { await L2.init(wasm); L = sites.map(([s, hide]) => site(s, hide)); T = colors; room = most; },
      async map({ key, b }) { const m = await map(b, unzip, /EchoTop/.test(key)); keep('m' + key, m, m.cells.length + m.near.length + 2 * m.at.length); },
      put({ key, m, b }) { let s = read(b, x => L2.bunzip(x)); if (s.code === 154) mend(s); if (m > 1) s = coarse(s, m); keep(key + ':' + m, s, s.data.length); },
      tile(q) {
        const { kind, z, x, y, n, zones, floor } = q, { M, lack } = maps(zones); if (lack) return { maps: lack }; let v = null, p = null, more = null;      // more: { on: how many radars drew this square, off: which ones around have no scan for this moment, wet: is there weather in it at all }
        if (kind === 'map' || kind === 'top' || z < 7 && OWN[kind] === 'N0B') { v = noaa(q, M, kind === 'top'); for (let o = 0; o < v.length; o++) if (v[o] === NONE) v[o] = 0; }
        else {
          const wind = kind === 'wind', own = OWN[kind] === 'N0G', m = wind ? 4 : fine(z, y, n), { P, S, need, load, off } = gather(q, M, own, k => wind ? blown(k) : sweep(k, m), wind ? TALL : undefined); if (need.length || load.length) return { need, load, m };
          if (wind) { const W = new Array(L.length).fill(null); P.used.forEach((u, k) => { W[u[0]] = S[k]; }); p = speed(L, W, q, M, T.wind.L, T.wind.max); } else if (kind === 'vel') p = fade(P, S, M, tint); else v = draw(P, S, M);
          more = { on: S.filter(Boolean).length, off: [...off].map(i => L[i].id), wet: false }; if (off.size && own) { const H = M.map(g => lines(q, g)); for (let i = 0; i < 256 && !more.wet; i++) more.wet = away(M, H, ((i & 15) + .5) * n >> 4, ((i >> 4) + .5) * n >> 4) <= NEAR.wind; }
        }
        if (kind === 'type') return { v, ...more }; if (v) { const c = kind === 'top' ? peaks = peaks || Uint32Array.from({ length: 256 }, (_, v) => v && v !== NONE ? pick(T.top, v * KFT) : 0) : echo(floor); p = new Uint32Array(n * n); for (let o = 0; o < p.length; o++) p[o] = c[v[o]]; }
        return { p, ...more };      // the bare points: a picture made in here comes out empty or as another one in one of three cases with Safari's engine
      },
      // What the map shows at a place: { v: dBZ or m/s, null for none, id, d, az, h: which radar, how far, in which direction from it and how high it looks, t: when it looked } or, for the wind, { u, v, m: from how many radars }. What the square was drawn from may be gone by now, see trim(): then it says what it lacks, like tile().
      probe({ kind, z, lat, lon, n, zones, scans }) {
        const { M, lack } = maps(zones); if (lack) return { maps: lack }; const own = OWN[kind], G = M.map(m => { const i = column(m, lon), j = (m.n - lat) / m.d; return i < m.nx && j >= 0 && j < m.ny ? point(m, Math.floor(i), Math.floor(j)) : NONE; }), all = G.find(v => v !== NONE), hsr = { v: !all ? null : kind === 'top' ? all * KFT : all / 2 - 33 };
        const H = M.map(m => { const i = column(m, lon) / 4 - .5, j = (m.n - lat) / m.d / 4 - .5; return { I: [i < 0 || i > m.qx - 1 ? -1 : Math.min(i, m.qx - 1.001)], J: [j < 0 || j > m.qy - 1 ? -1 : Math.min(j, m.qy - 1.001)] }; }), d = away(M, H, 0, 0);
        if (kind === 'map' || kind === 'top' || z < 7 && own === 'N0B') return hsr; if (d > (own === 'N0B' ? NEAR.rain : NEAR.wind)) return { v: null };
        const seen = key => [1, 2, 4].map(m => get(key + ':' + m)).find(Boolean) || null, value = (s, w, d, az, g, ray) => { const v = g < w.ng ? w.data[ray * w.ng + g] : 0; return { v: v > 1 ? w.a + w.b * v : null, fold: v === 1, id: s.id, d, az, h: best([s], lat, lon, own === 'N0G').h, t: w.t }; }, w = 2 ** z, x = (lon + 180) / 360 * w, y = (.5 - Math.asinh(Math.tan(lat * RAD)) / 2 / Math.PI) * w, m = kind === 'wind' ? 4 : fine(z, Math.floor(y), n);
        if (own === 'N0G') {      // from the same scans as the square. A radar that nothing is known of (any more) was silent when that was drawn
          const wind = kind === 'wind', all = scans => gather({ z, x: Math.floor(x), y: Math.floor(y), n, scans }, M, true, k => wind ? blown(k) : sweep(k, m) || seen(k), wind ? TALL : undefined); let g = all(scans); if (g.need.length) g = all({ ...scans, ...Object.fromEntries(g.need.map(id => [id, null])) }); const { P, S } = g, near = s => Math.hypot(s.lat - lat, ((s.lon - lon) % 360 + 540) % 360 * Math.cos(lat * RAD) - 180 * Math.cos(lat * RAD)) < 2.8, lost = P.used.map(([i], q) => !S[q] && near(L[i]) && scans[L[i].id]).filter(k => g.load.includes(k)); if (lost.length) return { load: lost, m };      // only what can count at this place
          if (wind) { const W = new Array(L.length).fill(null); P.used.forEach((u, k) => { W[u[0]] = S[k]; }); const F = winds(L, W, [lon], [lat]); return F.a[0] >= .02 ? { u: F.u[0], v: F.v[0], m: F.m[0], q: F.q[0] } : { v: null }; }
          const k = fade(P, S, M, tint, NEAR.wind, Math.floor(y % 1 * n) * n + Math.floor(x % 1 * n)); if (k < 0) return { v: null };      // the radar that counts most in the drawing
          const q = P.who[k]; return value(L[P.used[q][0]], S[q], P.dist[k] * STEP, P.az[k] * 360 / 65536, gates(S[q])[P.dist[k]], P.az[k] * S[q].n >>> 16);
        }
        const off = new Set(); for (let k = 0; k < 7; k++) {
          const b = best(L, lat, lon, false, off); if (!b) break; if (b.high) return hsr; const key = scans[L[b.i].id], w = key && seen(key); if (key && !w) return { load: [key], m }; if (!w) { off.add(b.i); continue; } return value(L[b.i], w, b.d, b.az, Math.floor(b.d / Math.cos(w.elev * RAD) / w.dr), Math.floor(b.az / 360 * w.n) % w.n);
        } return hsr;
      },
      // The wind for the particles, on a grid of the web map: x0, y0 the first point and s the distance, as shares of the world
      flow({ win, scans }) { const { x0, y0, s, nx, ny } = win, F = winds(L, L.map(q => scans[q.id] ? get(scans[q.id] + ':w') || blown(scans[q.id]) : null), Float64Array.from({ length: nx }, (_, i) => lonAt(x0 + i * s, 1)), Float64Array.from({ length: ny }, (_, j) => latAt(y0 + j * s, 1))); for (let o = 0; o < F.q.length; o++) if (F.a[o] < .05) F.u[o] = F.v[o] = NaN; else F.q[o] = Math.min(1, F.a[o] * 1.2); return { ...win, u: F.u, v: F.v, q: F.q }; },
    };
    root.onmessage = async ({ data: { id, op, ...a } }) => { try { const r = await OPS[op](a) ?? null, tr = !r ? [] : op === 'tile' && r.p ? [r.p.buffer] : op === 'tile' && r.v ? [r.v.buffer] : op === 'flow' ? [r.u.buffer, r.v.buffer, r.q.buffer] : []; root.postMessage({ id, r }, tr); } catch (e) { root.postMessage({ id, err: e && e.message || String(e) }); } trim(); };
  }
  if (typeof importScripts === 'function') serve();

  root.NATION = { prep, winds, high, speed, read, mend, coarse, map, point, column, site, best, plan, wet, noaa, draw, spin, share, fade, away, lines, gates, REACH, NEAR, STEP, NONE, TALL, serve };
})(typeof self !== 'undefined' ? self : globalThis);
