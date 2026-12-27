// What falls: rain, snow, ice (sleet or freezing rain) or a mix of rain and snow, for every place at a full hour. Worked out from NOAA's
// models: where the 3 km HRRR has rain, snow, freezing rain and sleet, and the temperatures from the ground up to 10,000 feet out of the
// RAP or the GFS. The rule was made from 108,000 reports of airports in five winters. On days it had not seen it was right 95 times
// in 100. Two airports less than ten miles apart agree with each other 97 times in 100. tools/ptype/ has how. Runs in
// ptype-worker.js, on the page and in Node. Needs grid.js.
(function (root) {
  'use strict';
  const NONE = 0, RAIN = 1, MIX = 2, ICE = 3, SNOW = 4, HAIL = 5;
  // A small net: 11 facts, 16 sums of them, 3 answers. A and B are the weights, a and b what is added.
  const A = [
    0.030863, -0.77346, 0.36819, 0.41094, -0.08178, -0.035686, -0.018277, 0.003244, 0.0071837, 0.0077176, -0.0033281,
    0.26779, 0.036305, -0.32925, -0.1897, 0.0099886, 0.0049577, -0.0032476, -0.0055454, -0.011568, -0.0094063, -0.0082289,
    -0.15571, 0.54418, -0.24203, 0.10419, -0.072872, -0.03077, -0.0028025, -0.0017174, -0.0024359, -0.020503, 0.0086262,
    -0.14812, 0.56144, -0.80391, 1.0084, 0.004558, 0.0070685, -0.0046563, 0.0093933, 0.013657, 0.016494, 0.016562,
    -0.25758, 0.50338, 0.24563, 0.42713, -0.010021, -0.0097226, 0.0003594, 0.012635, -0.0078275, 0.0015793, 0.0090834,
    -0.22567, 0.41804, 0.83214, -0.59851, -0.098379, -0.033265, -0.032543, -0.012546, -0.02194, 0.011479, 0.0086948,
    0.15992, -0.13534, 0.18901, -0.19394, 0.11186, 0.024256, 0.014692, 0.021445, 0.0097808, -0.0074085, -0.01477,
    -0.072605, 0.28008, -0.2457, -0.19599, -0.011271, -0.0035741, 0.12033, 0.04291, 0.020905, 0.0063679, -0.04735,
    0.058961, 0.11994, -0.18946, -0.35641, 0.0081918, 0.0032688, -0.0036028, -0.022196, -0.038179, -0.045219, -0.023789,
    0.0037153, 0.10964, -0.15429, -0.2393, 0.15057, 0.065936, 0.020997, -0.021955, -0.020993, 0.00088251, -0.0087436,
    -0.2603, -0.32487, 0.99585, 0.54539, 0.014398, 0.020206, 0.014029, 0.022344, 0.014951, 0.00048139, 0.011487,
    0.052056, 0.0015175, -1.0576, 0.047536, 4.4738e-06, 0.017643, 0.0056183, 0.019954, 0.013968, 0.039449, 0.0020139,
    0.081757, -0.1099, 0.19709, -2.0043, 0.0083773, -0.0018995, -0.0039351, 0.017965, 0.051734, 0.056064, 0.021979,
    0.028701, -0.45392, 0.51389, 0.5603, 0.052744, 0.0097429, 0.0022445, 0.0017827, -0.0052963, -0.0032159, -0.017704,
    -0.42045, -0.26905, -0.16067, -0.0065174, -0.072366, -0.040973, -0.059632, -0.026489, -0.0044434, -0.0060882, 0.017434,
    -0.69266, 0.33384, -1.7781, -0.67653, -0.029568, -0.01522, 0.035672, -0.023974, -0.038345, -0.063846, -0.040799], a = [0.46352, 0.0018237, 0.55622, -0.27489, -0.2556, 0.67325, 0.39087, -0.37139, -0.12837, 0.58395, 0.95599, 0.40969, 0.91988, 0.63399, 0.26534, -0.14802],
  B = [
    -0.68768, -0.017224, -0.7555, 0.045281, -0.2458, -0.69565, 0.91275, -0.49001, 0.0088983, 0.97285, -0.038452, 0.25041, 0.34226, 0.24528, -0.74994, -0.18011,
    0.32852, -0.20728, 0.20253, 0.16646, -0.070641, 0.51032, -0.5713, -0.6285, -0.45987, -1.036, 0.29345, 0.05111, 0.48056, -0.19909, -0.24404, -0.68327,
    0.57026, -0.094592, 0.16645, -0.27124, 0.052913, 0.65154, -0.18765, 1.0255, 0.15647, 0.186, -0.40056, -0.206, -0.44367, -0.58951, 0.42458, 0.47541], b = [0.0017068, 0.009449, -0.20076];
  const IN = 11, MID = 16, h = new Float64Array(MID);

  // x: how near the model has rain, snow, freezing rain and sleet (1 right here, 0 nowhere near), then in degrees C the temperature and the
  // dew point at the ground and the temperatures at 925, 850, 800, 750 and 700 mb. Writes how likely rain, ice and snow are to out, from o on.
  function chances(x, out, o = 0) {
    if (x[4] + x[5] > 12) { out[o] = 1; out[o + 1] = out[o + 2] = 0; return; }      // far too warm for anything else, and warmer than the winters it learned from
    for (let k = 0, w = 0; k < MID; k++) { let s = a[k]; for (let i = 0; i < IN; i++) s += A[w++] * x[i]; h[k] = s > 0 ? s : 0; }
    let r = b[0], i = b[1], s = b[2]; for (let k = 0; k < MID; k++) { const v = h[k]; if (v) { r += B[k] * v; i += B[MID + k] * v; s += B[2 * MID + k] * v; } }
    const m = Math.max(r, i, s); r = Math.exp(r - m); i = Math.exp(i - m); s = Math.exp(s - m); const t = 1 / (r + i + s); out[o] = r * t; out[o + 1] = i * t; out[o + 2] = s * t;
  }
  // Rain or snow, and neither much likelier than the other: a mix. The map (radarlayer.js) goes by the same rule.
  const EVEN = .25;
  const kindOf = (r, i, s) => i >= r && i >= s ? ICE : i < .5 * (r + s) && Math.min(r, s) > EVEN * (r + s) ? MIX : r >= s ? RAIN : SNOW;

  // For every cell the nearest one that is not 0: d holds how far it is (in cells, squared) and v what it is. The way there is handed from neighbour to neighbour, twice down and up.
  function nearest(v, nx, ny) {
    const n = nx * ny, d = new Int32Array(n).fill(2e9), X = new Int16Array(n), Y = new Int16Array(n); for (let k = 0; k < n; k++) if (v[k]) d[k] = 0;
    const from = (k, q, x, y) => { if (d[q] > 1e9) return; const p = X[q] + x, r = Y[q] + y, e = p * p + r * r; if (e < d[k]) { d[k] = e; X[k] = p; Y[k] = r; v[k] = v[q]; } };
    for (let j = 0; j < ny; j++) {
      const o = j * nx; for (let i = 0; i < nx; i++) { const k = o + i; if (!d[k]) continue; if (i) from(k, k - 1, 1, 0); if (j) { from(k, k - nx, 0, 1); if (i) from(k, k - nx - 1, 1, 1); if (i < nx - 1) from(k, k - nx + 1, 1, 1); } }
      for (let i = nx - 2; i >= 0; i--) if (d[o + i]) from(o + i, o + i + 1, 1, 0);
    }
    for (let j = ny - 1; j >= 0; j--) {
      const o = j * nx; for (let i = nx - 1; i >= 0; i--) { const k = o + i; if (!d[k]) continue; if (i < nx - 1) from(k, k + 1, 1, 0); if (j < ny - 1) { from(k, k + nx, 0, 1); if (i) from(k, k + nx - 1, 1, 1); if (i < nx - 1) from(k, k + nx + 1, 1, 1); } }
      for (let i = 1; i < nx; i++) if (d[o + i]) from(o + i, o + i - 1, 1, 0);
    }
    return d;
  }

  // The map of an hour. win: { x0, y0, s, nx, ny }, the first point and the spacing as shares of the web map of the world, rows from north to south.
  // flags: { grid, bits }, 1 rain, 2 snow, 4 freezing rain, 8 sleet for each point of the grid. air: { grid, T: seven fields in K, in the order above }. One of the two may be missing.
  // -> four bytes a point: how likely rain, ice and snow are, and 255. near, a byte a point, gets how many km it is to the next precipitation of the HRRR, 255 at most.
  function raster({ x0, y0, s, nx, ny }, flags, air, near) {
    const n = nx * ny, out = new Uint8Array(n * 4), lat = Float64Array.from({ length: ny }, (_, j) => Math.atan(Math.sinh(Math.PI * (1 - 2 * (y0 + j * s)))) * 180 / Math.PI), clip = (v, m) => v < 0 ? 0 : v > m ? m : v; let bits = null, far = null;
    if (flags) {
      const g = flags.grid; bits = new Uint8Array(n);
      for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) { const [p, q] = GRID.ij(g, (x0 + i * s) * 360 - 180, lat[j]), a = Math.round(p), c = Math.round(q); if (a >= 0 && c >= 0 && a < g.nx && c < g.ny) bits[k] = flags.bits[c * g.nx + a]; }
      far = nearest(bits, nx, ny);
    }
    const x = new Float64Array(IN), p = new Float64Array(3);
    for (let j = 0, k = 0; j < ny; j++) {
      const km = s * 40075 * Math.cos(lat[j] * Math.PI / 180);
      for (let i = 0; i < nx; i++, k++) {
        const w = bits && far[k] < 1e9 ? bits[k] : 0; let sure = true; if (near && far) near[k] = Math.min(255, Math.round(Math.sqrt(far[k]) * km));
        if (air) {
          const by = w ? Math.exp(-Math.sqrt(far[k]) * km / 30) : 0; for (let q = 0; q < 4; q++) x[q] = w >> q & 1 ? by : 0;
          const g = air.grid, [u, v] = GRID.ij(g, (x0 + i * s) * 360 - 180, lat[j]), U = clip(u, g.nx - 1), V = clip(v, g.ny - 1), a = Math.min(Math.floor(U), g.nx - 2), c = Math.min(Math.floor(V), g.ny - 2), e = U - a, f = V - c, o = c * g.nx + a, w1 = (1 - e) * (1 - f), w2 = e * (1 - f), w3 = (1 - e) * f, w4 = e * f;
          for (let q = 0; q < 7; q++) { const t = air.T[q]; x[4 + q] = t[o] * w1 + t[o + 1] * w2 + t[o + g.nx] * w3 + t[o + g.nx + 1] * w4 - 273.15; }
          if (x[5] > x[4]) x[5] = x[4]; chances(x, p);
        } else if (w) { if (w & 12) { p[0] = p[2] = 0; p[1] = 1; } else { p[0] = w === 3 ? .5 : w & 1; p[2] = w === 3 ? .5 : w >> 1; p[1] = 0; } } else sure = false;
        if (sure) { const o = k * 4; out[o] = Math.round(p[0] * 255); out[o + 1] = Math.round(p[1] * 255); out[o + 2] = Math.round(p[2] * 255); out[o + 3] = 255; }
      }
    }
    return out;
  }

  // The fields of a file that count here, by what they are. -> 'rain', 'snow', 'freezing', 'sleet', or the place of a temperature in T
  const FLAG = { 33: 1, 36: 2, 34: 4, 35: 8 }, LEVELS = [925, 850, 800, 750, 700];
  function read(buffers) {
    let flags = null, air = null; const T = [];
    for (const b of buffers) for (const f of GRIB.fields(b)) {
      if (f.disc) continue; const [kind, v] = f.lev || [];
      if (f.cat === 1 && FLAG[f.num] && kind === 1 && !f.stat) { const y = GRIB.unpack(b, f); flags = flags || { grid: f.grid, bits: new Uint8Array(y.length) }; for (let k = 0; k < y.length; k++) if (y[k] > .5) flags.bits[k] |= FLAG[f.num]; flags.n = (flags.n || 0) + 1; }
      const at = f.cat || f.stat ? -1 : kind === 103 && v === 2 ? f.num === 0 ? 0 : f.num === 6 ? 1 : -1 : kind === 100 && f.num === 0 ? LEVELS.indexOf(v / 100) + 2 || -1 : -1; if (at < 0 || at === 1 && f.num !== 6) continue; air = air || { grid: f.grid, T }; T[at] = GRIB.unpack(b, f);
    }
    if (flags && flags.n < 4) flags = null; if (air && [0, 1, 2, 3, 4, 5, 6].some(k => !T[k])) air = null; return { flags, air };
  }

  root.PTYPE = { NONE, RAIN, MIX, ICE, SNOW, HAIL, EVEN, chances, kindOf, nearest, raster, read };
})(globalThis);
