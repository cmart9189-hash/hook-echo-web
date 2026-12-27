// Where the points of a weather model's grid lie on the earth: the cone map (Lambert) that NOAA's 3 km models use, and
// plain latitude/longitude grids. Runs in the model worker, on the page and in Node.
//
// Lambert:  { kind:'lcc', nx, ny, lat1, lon1, lov, latin1, latin2, dx, dy, R, gridUV }     lat1, lon1 = the south-west corner point
// Lat/lon:  { kind:'ll', nx, ny, lat0, lon0, dlat, dlon, wrap, gridUV }                    lat0, lon0 = the south-west corner point
// Column 0 is the westernmost, row 0 the southernmost; whole numbers are the grid points themselves.
(function (root) {
  'use strict';
  const RAD = Math.PI / 180, memo = new WeakMap(), near = d => d - 360 * Math.floor((d + 180) / 360);     // to -180..180
  let last = null, K = null;                                      // the grid used last and its constants (kept outside it, so that it can be cloned: do not change a descriptor once used)

  function work(g) {
    let k = memo.get(g);
    if (!k) {
      if (g.kind === 'lcc') {
        const a = g.latin1 * RAD, b = g.latin2 * RAD, T = f => Math.tan(Math.PI / 4 + f / 2);
        const n = Math.abs(a - b) < 1e-9 ? Math.sin(a) : Math.log(Math.cos(a) / Math.cos(b)) / Math.log(T(b) / T(a));     // how open the cone is
        k = { n, t: n * RAD, h: n / 2, rf: g.R * Math.cos(a) * T(a) ** n / n, x: 0, y: 0, lat: NaN, r: 0 };
        const s = Math.sin(g.lat1 * RAD), r = k.rf * ((1 - s) / (1 + s)) ** k.h, t = k.t * near(g.lon1 - g.lov);
        k.x = r * Math.sin(t); k.y = r * Math.cos(t);              // the corner, measured from the tip of the cone
      } else k = { mid: g.lon0 + (g.nx - 1) / 2 * g.dlon };
      memo.set(g, k);
    }
    last = g; return K = k;
  }

  const GRID = {
    // Position in the grid, fractional and not limited to it. On a grid that goes round the world i is in [0, nx).
    ij(g, lon, lat) {
      const k = g === last ? K : work(g);
      if (g.kind === 'lcc') {
        if (lat !== k.lat) { const s = Math.sin(lat * RAD); k.lat = lat; k.r = k.rf * Math.pow((1 - s) / (1 + s), k.h); }     // kept, as most callers go along a row
        const t = k.t * near(lon - g.lov); return [(k.r * Math.sin(t) - k.x) / g.dx, (k.y - k.r * Math.cos(t)) / g.dy];
      }
      const j = (lat - g.lat0) / g.dlat;
      if (!g.wrap) return [(near(lon - k.mid) + k.mid - g.lon0) / g.dlon, j];
      const i = (lon - g.lon0 - 360 * Math.floor((lon - g.lon0) / 360)) / g.dlon;
      return [i >= g.nx ? 0 : i, j];
    },
    // The way back. Longitudes run on without a jump, so a mesh over the grid never tears: they go past +-180 where the grid
    // itself crosses the date line, and column nx of a grid that goes round the world is the first column's longitude + 360.
    ll(g, i, j) {
      if (g.kind !== 'lcc') return [g.lon0 + i * g.dlon, g.lat0 + j * g.dlat];
      const k = g === last ? K : work(g), e = k.n < 0 ? -1 : 1, x = (k.x + i * g.dx) * e, y = (k.y - j * g.dy) * e;
      return [g.lov + Math.atan2(x, y) / k.t, 2 * Math.atan(Math.pow(k.rf * e / Math.sqrt(x * x + y * y), 1 / k.n)) / RAD - 90];
    },
    // [s, c]: east = c*u + s*v, north = -s*u + c*v turns wind along the grid's own axes into true wind.
    turn(g, lon) {
      if (g.kind !== 'lcc' || !g.gridUV) return [0, 1];
      const t = (g === last ? K : work(g)).t * near(lon - g.lov); return [Math.sin(t), Math.cos(t)];
    },
  };
  root.GRID = GRID;
})(globalThis);
