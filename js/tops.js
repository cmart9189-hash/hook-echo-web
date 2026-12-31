// Echo tops: how high above sea level the echo (18.3 dBZ and more) reaches over each place. NOAA has worked them out for every scan since the spring of 2020, in a small file (read). For older
// scans, and for the one that has just come in, that is done here from all the tilts, by the same rule (make). test/tops.mjs compares the two. Joined to radar-worker.js.
(function (root) {
  'use strict';
  const RAYS = 360, BINS = 346, STEP = 1000, LIMIT = 18.3, HIGHEST = 70, KA = 6371008.8 * 4 / 3, RAD = Math.PI / 180, FT = 304.8;      // the grid of NOAA's files: cells of one degree and one kilometer. FT: a thousand feet in meters
  // A picture of the radar as the map draws it: 0 where there is no echo, otherwise 2 more than the height in thousands of feet, and OVER on top of that where the highest tilt still sees the echo, so
  // that it goes on above it.
  const OVER = 128, sheet = data => ({ data, ng: BINS, r0: STEP / 2, dr: STEP, scale: 1, offset: 2, bits: 8 });

  // NOAA's file, product 135 of the radar: a header, and after it (packed) one ray after the other
  function read(b, unpack) {
    let p = 0; for (let k = 0; k < 2; k++) { while (p < 200 && !(b[p] === 13 && b[p + 1] === 13 && b[p + 2] === 10)) p++; p += 3; }
    const h = new DataView(b.buffer, b.byteOffset + p, b.length - p); if (h.getInt16(18) !== -1 || h.getUint16(30) !== 135) throw new Error('Another kind of file');
    let d = b.subarray(p + 120); if (d[0] === 0x42 && d[1] === 0x5a) d = unpack(d); const v = new DataView(d.buffer, d.byteOffset, d.length), ng = v.getUint16(20), rays = v.getUint16(28); if (v.getInt16(0) !== -1 || v.getUint16(16) !== 16 || !rays || !ng) throw new Error('Another kind of picture');
    const data = new Uint8Array(RAYS * BINS); for (let q = 30, k = 0; k < rays; k++) {
      const n = v.getUint16(q), a = Math.round(v.getUint16(q + 2) / 10) % RAYS * BINS; q += 6; for (let g = 0; g < Math.min(n, ng, BINS); g++) if ((d[q + g] & 127) > 1) data[a + g] = d[q + g]; q += n + (n & 1);
    }
    return { d: sheet(data), start: (h.getUint16(40) - 1) * 864e5 + h.getUint32(42) * 1000, end: (h.getUint16(46) - 1) * 864e5 + h.getUint32(48) * 1000, info: { lat: h.getInt32(20) / 1000, lon: h.getInt32(24) / 1000, vcp: h.getUint16(34) } };
  }

  // The strongest echo of a tilt in each cell (most: as it came, val makes dBZ of it), how high the beam is over each kilometer (H, in thousands of feet), and how many of those the tilt covers (end)
  function cells(t, alt) {
    const { d } = t, el = t.elev * RAD, most = new Uint16Array(RAYS * BINS), H = Float64Array.from({ length: BINS }, (_, g) => (KA * (Math.cos(el) / Math.cos(el + (g + .5) * STEP / KA) - 1) + alt) / FT), to = new Int32Array(d.ng); let ng = 0, end = 0;
    for (; ng < d.ng; ng++) { const r = d.r0 + ng * d.dr, g = Math.floor(KA * Math.atan2(r * Math.cos(el), KA + r * Math.sin(el)) / STEP); if (g >= BINS) break; to[ng] = g; end = g + 1; }
    for (let k = 0; k < t.n; k++) { const a = Math.floor(k * RAYS / t.n) * BINS, o = k * d.ng; for (let g = 0; g < ng; g++) { const x = d.data[o + g], c = a + to[g]; if (x > most[c]) most[c] = x; } }
    return { most, H, end, val: x => x > 1 ? (x - d.offset) / d.scale : -99 };
  }
  // The same from the reflectivity of all tilts T of a scan (Vol.layers in radar-worker.js), the lowest first. alt: how high the dish stands. The top lies between the highest tilt that sees at least
  // 18.3 dBZ and the one above it, in proportion to what those two see. No echo counts as 0 dBZ there. An echo that neither the tilt above nor the one below sees anything of is radio noise, and so is
  // one higher up than any storm (HIGHEST). At the end each cell gets the middle one of its own height and those of the eight around it, as NOAA's are smoother too.
  function make(T, alt) {
    const N = RAYS * BINS, data = new Uint8Array(N); let up = null, own = T.length ? cells(T[T.length - 1], alt) : null; for (let i = T.length - 1; i >= 0; i--) {
      const low = i ? cells(T[i - 1], alt) : null; for (let c = 0; c < N; c++) {
        if (data[c] || own.most[c] < 2) continue; const z = own.val(own.most[c]), g = c % BINS, a = !up || g >= up.end ? -1 : up.H[g] > HIGHEST ? 0 : up.most[c]; let h = own.H[g]; if (!(z >= LIMIT) || h > HIGHEST || low && low.most[c] < 2 && a < 2) continue;
        if (a >= 0) h += (Math.min(up.H[g], HIGHEST) - h) * (z - LIMIT) / (z - Math.max(0, up.val(a))); data[c] = 2 + Math.min(120, Math.max(0, Math.round(h))) + (a < 0 ? OVER : 0);
      }
      up = own; own = low;
    }
    return { d: sheet(middle(data)) };
  }
  function middle(data) {
    const out = new Uint8Array(data.length), L = new Uint8Array(9); for (let a = 0; a < RAYS; a++) for (let g = 0; g < BINS; g++) {
      let n = 0; for (let i = RAYS - 1; i < RAYS + 2; i++) { const o = (a + i) % RAYS * BINS; for (let j = Math.max(0, g - 1); j < Math.min(BINS, g + 2); j++) { const x = data[o + j]; let k = n++; while (k && (L[k - 1] & 127) > (x & 127)) L[k] = L[--k]; L[k] = x; } }
      out[a * BINS + g] = L[n >> 1];
    } return out;
  }
  root.TOPS = { read, make, RAYS, BINS, LIMIT, OVER };
})(typeof self === 'undefined' ? globalThis : self);
