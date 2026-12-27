// Turns downloaded forecast messages into pictures, and keeps the model winds that the particles ask for.
// Joined to grid.js and grib.js and started from a blob by models.js. MW lets the tests reach the sums.
(function (root) {
  'use strict';
  const IN = 1 / 25.4, GONE = -32768, NONE = 0, RAIN = 1, MIX = 2, ICE = 3, SNOW = 4;

  // From the file's units to the map's: [times, plus]. ECMWF's own parameters (numbers above 191) give rain and snow in metres and
  // cloud as a share of 1; everyone else has mm of water and per cent. Snow given as water is taken to lie ten times as deep.
  const own = f => f.num > 191, same = () => [1, 0], fahrenheit = () => [1.8, -459.67];
  const UNIT = {
    temp: fahrenheit, dew: fahrenheit, pres: () => [.01, 0], pwat: () => [IN, 0], cloud: f => [own(f) ? 100 : 1, 0],
    rain: f => [own(f) ? 1000 * IN : IN, 0], snow: f => [f.num === 29 ? 1000 * IN : own(f) ? 1e4 * IN : 10 * IN, 0],     // 29: depth of new snow, in metres
  };

  const read = (b, k = 0) => { const F = GRIB.fields(b), f = F[Math.min(k, F.length - 1)]; if (!f) throw new Error('No data in the reply'); return { f, a: GRIB.unpack(b, f) }; };

  // Numbers to 1..65535, 0 where there are none.
  function pack(a, [scale, offset], times = 1, plus = 0) {
    const n = a.length, out = new Uint16Array(n), m = times * scale, c = plus * scale + offset + .5;
    for (let k = 0; k < n; k++) { const r = a[k] * m + c; if (r === r) out[k] = r < 1 ? 1 : r > 65535 ? 65535 : r; }
    return out;
  }
  const speed = (u, v) => { for (let k = 0; k < u.length; k++) u[k] = Math.sqrt(u[k] * u[k] + v[k] * v[k]); return u; };

  // ---- what falls, and how hard (mm of water an hour) ----
  const BITS = [NONE, RAIN, SNOW, MIX, ICE, MIX, MIX, MIX];       // by rain + 2 * snow + 4 * (freezing rain or ice pellets)
  const CODE = [NONE, RAIN, RAIN, ICE, MIX, SNOW, MIX, MIX, ICE, ICE, ICE, RAIN, ICE];     // WMO table 4.201
  const FALL = {
    // NOAA: a rate, then yes or no for rain, snow, freezing rain and ice pellets.
    flags(parts) {
      const { f, a } = read(parts[0]), n = a.length, kinds = new Uint8Array(n);
      [1, 2, 4, 4].forEach((bit, q) => { const y = read(parts[q + 1]).a; for (let k = 0; k < n; k++) if (y[k] > .5) kinds[k] |= bit; });
      for (let k = 0; k < n; k++) { a[k] *= 3600; kinds[k] = BITS[kinds[k]]; }
      return { grid: f.grid, rate: a, kinds };
    },
    // ECMWF: a rate and a code.
    codes(parts) {
      const { f, a } = read(parts[0]), y = read(parts[1]).a, n = a.length, kinds = new Uint8Array(n);
      for (let k = 0; k < n; k++) { a[k] *= 3600; kinds[k] = CODE[Math.round(y[k])] || NONE; }
      return { grid: f.grid, rate: a, kinds };
    },
    // ECMWF AI: only totals since the start, of everything and of snow, now and (unless that is the start) some hours earlier.
    sums(parts, hours) {
      const mm = b => { const r = read(b); if (own(r.f)) for (let k = 0; k < r.a.length; k++) r.a[k] *= 1000; return r; };
      const [all, snow, all0, snow0] = parts.map(mm), a = all.a, n = a.length, kinds = new Uint8Array(n);
      for (let k = 0; k < n; k++) {
        const w = a[k] - (all0 ? all0.a[k] : 0), s = snow.a[k] - (snow0 ? snow0.a[k] : 0), r = Math.max(w, s) / hours, share = s / Math.max(w, s);
        a[k] = r > 0 ? r : 0; if (r >= .05) kinds[k] = share > .75 ? SNOW : share < .25 ? RAIN : MIX;      // less than that is mostly rounding
      }
      return { grid: all.f.grid, rate: a, kinds };
    },
  };
  // Some wet points have no type (one in ten of the GFS's in the tropics). They take that of their neighbours; far from any it is rain.
  function fill(kinds, rate, nx) {
    const n = kinds.length; let todo = []; for (let k = 0; k < n; k++) if (!kinds[k] && rate[k] >= .1) todo.push(k);
    for (let pass = 0; pass < 5 && todo.length; pass++) {
      const put = [], left = [];
      for (const k of todo) {
        const c = [0, 0, 0, 0, 0]; let best = 0;
        for (const d of [-nx - 1, -nx, -nx + 1, -1, 1, nx - 1, nx, nx + 1]) { const q = kinds[k + d]; if (q && ++c[q] > c[best]) best = q; }
        best ? put.push(k, best) : left.push(k);
      }
      for (let i = 0; i < put.length; i += 2) kinds[put[i]] = put[i + 1];
      todo = left;
    }
    for (const k of todo) kinds[k] = RAIN;
  }

  // ---- winds, in hundredths of a m/s along the grid's own axes ----
  const winds = new Map();                                        // key -> { g, u, v }
  function short(a, out = new Int16Array(a.length), at = 0) {
    for (let k = 0; k < a.length; k++) { const v = a[k] * 100; out[at + k] = v !== v ? GONE : v > 32767 ? 32767 : v < -32767 ? -32767 : Math.round(v); }
    return out;
  }

  // Wind towards the east and north on the nodes of a window, blended between the four grid points round each. NaN off the grid.
  function sample({ g, u, v }, { x0, y0, s, nx, ny }) {
    const U = new Float32Array(nx * ny).fill(NaN), V = new Float32Array(nx * ny).fill(NaN), lon = [], turn = [], mx = g.wrap ? g.nx - 1 : g.nx - 2, my = g.ny - 2;
    for (let i = 0; i < nx; i++) { lon.push((x0 + i * s) * 360 - 180); turn.push(GRID.turn(g, lon[i])); }
    for (let j = 0, k = 0; j < ny; j++) {
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y0 + j * s)))) * 180 / Math.PI;
      for (let i = 0; i < nx; i++, k++) {
        const [x, y] = GRID.ij(g, lon[i], lat); if (!(x >= 0 && y >= 0 && x <= (g.wrap ? g.nx : g.nx - 1) && y <= g.ny - 1)) continue;
        const a = Math.min(Math.floor(x), mx), b = Math.min(Math.floor(y), my), fx = x - a, fy = y - b, p = b * g.nx + a, q = a + 1 === g.nx ? p - a : p + 1, r = g.nx;
        if (u[p] === GONE || u[q] === GONE || u[p + r] === GONE || u[q + r] === GONE) continue;
        const A = (1 - fx) * (1 - fy), B = fx * (1 - fy), C = (1 - fx) * fy, D = fx * fy, [t, c] = turn[i];
        const e = (u[p] * A + u[q] * B + u[p + r] * C + u[q + r] * D) / 100, n = (v[p] * A + v[q] * B + v[p + r] * C + v[q + r] * D) / 100;
        U[k] = c * e + t * n; V[k] = c * n - t * e;
      }
    }
    return { u: U, v: V };
  }

  const ops = {
    // One finished picture. parts: the messages, in the order of the recipe in models.js.
    pic({ field, how, parts, hours, pack: p }) {
      if (field === 'ptype') {
        const { grid, rate, kinds } = FALL[how](parts, hours); fill(kinds, rate, grid.nx);
        const data = pack(rate, p); for (let k = 0; k < data.length; k++) if (!kinds[k]) data[k] = 0;
        return { grid, d: { nx: grid.nx, ny: grid.ny, data, scale: p[0], offset: p[1] }, kinds };
      }
      const { f, a } = read(parts[0]), g = f.grid; if (parts[1]) speed(a, read(parts[1], 1).a);
      return { grid: g, d: { nx: g.nx, ny: g.ny, data: pack(a, p, ...(UNIT[field] || same)(f)), scale: p[0], offset: p[1] } };
    },
    put({ key, parts }) { const [u, v] = parts.map((b, k) => read(b, k)); winds.set(key, { g: u.f.grid, u: short(u.a), v: short(v.a) }); return u.f.grid; },
    // A wind that comes a band of rows at a time: c is 'u' or 'v', h what GRIB.simple said about its message.
    space({ key, g }) { const n = g.nx * g.ny; winds.set(key, { g, u: new Int16Array(n).fill(GONE), v: new Int16Array(n).fill(GONE) }); },
    rows({ key, c, h, from, to, bytes }) { const W = winds.get(key); if (W) short(GRIB.rows(h, bytes, from, to), W[c], from * W.g.nx); },
    look({ key, win }) { const W = winds.get(key); return W ? sample(W, win) : null; },
    drop({ key }) { winds.delete(key); },
  };

  root.MW = { ops, pack, sample };
  root.onmessage = e => {
    const { id, op, ...a } = e.data; let r, err;
    try { r = ops[op](a); } catch (x) { err = String(x && x.message || x); }
    root.postMessage(err ? { id, err } : { id, r }, err || !r ? [] : r.d ? [r.d.data.buffer, ...(r.kinds ? [r.kinds.buffer] : [])] : r.u ? [r.u.buffer, r.v.buffer] : []);
  };
})(globalThis);
