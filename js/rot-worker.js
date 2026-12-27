// Cuts pieces out of one of NOAA's maps of the strongest rotation of the last 60 minutes (MRMS, a GRIB2 file with a gray picture in it, packed with gzip). The map covers the whole country with 98 million points,
// so it is unpacked row by row, only down to the last piece, and never kept as a whole. Started as a worker of its own by paths.js.
async function whole(b, how) { return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream(how))).arrayBuffer()); }
function head(b) {                                                 // what the file says about itself: its grid, how a gray becomes a number (lut), and the packed picture (z: its parts)
  const d = new DataView(b.buffer, b.byteOffset, b.length), sg = v => v > 32767 ? 32768 - v : v, bad = () => { throw new Error('not a rotation map'); }; if (b.length < 200 || d.getUint32(0) !== 0x47524942) bad();
  let p = 16, g = null, q = 0, R = 0, E = 0, D = 0; while (p + 5 < b.length && d.getUint32(p) !== 0x37373737) {
    const n = d.getUint32(p), s = b[p + 4]; if (!n) bad(); if (s === 3) g = { nx: d.getUint32(p + 30), ny: d.getUint32(p + 34), top: d.getInt32(p + 46) / 1e6, left: d.getUint32(p + 50) / 1e6 - 360, dx: d.getUint32(p + 63) / 1e6, dy: d.getUint32(p + 67) / 1e6 };
    if (s === 5) { if (d.getUint16(p + 9) !== 41 || b[p + 19] !== 8) bad(); R = d.getFloat32(p + 11); E = sg(d.getUint16(p + 15)); D = sg(d.getUint16(p + 17)); } if (s === 7) q = p + 5; p += n;
  }
  if (!g || !q) bad(); const z = []; let w = 0; for (q += 8; q + 8 < p;) { const n = d.getUint32(q), t = d.getUint32(q + 4); if (t === 0x49484452) w = d.getUint32(q + 8); if (t === 0x49444154) z.push(b.subarray(q + 8, q + 8 + n)); q += 12 + n; } if (w !== g.nx || !z.length) bad();
  return { ...g, z, lut: Uint8Array.from({ length: 256 }, (_, v) => Math.max(0, Math.min(255, Math.round((R + v * 2 ** E) / 10 ** D)))) };
}
// One row of the picture, out of its packed form r (r[0] says which) and the row above it, b. Both a and b start with a zero.
function unpack(r, a, b, w) {
  const k = r[0]; if (k === 0) { a.set(r); a[0] = 0; } else if (k === 1) { let v = 0; for (let x = 1; x <= w; x++) a[x] = v = v + r[x] & 255; } else if (k === 2) for (let x = 1; x <= w; x++) a[x] = r[x] + b[x];
  else if (k === 3) { let v = 0; for (let x = 1; x <= w; x++) a[x] = v = r[x] + (v + b[x] >> 1) & 255; } else if (k === 4) { let v = 0, c = 0; for (let x = 1; x <= w; x++) { const u = b[x], q = u - c, s = v - c, pa = q < 0 ? -q : q, pb = s < 0 ? -s : s, t = q + s, pc = t < 0 ? -t : t; a[x] = v = r[x] + (pa <= pb && pa <= pc ? v : pb <= pc ? u : c) & 255; c = u; } } else throw new Error('not a picture');
}
async function cut(file, boxes) {                                  // boxes: [south, west, north, east] each. Out come { x0, y0, w, h, top, left, dx, dy, d: the rotation in 0.001 a second, row by row from the north }
  const g = head(await whole(file, 'gzip')), at = (v, n) => Math.max(0, Math.min(n, v)), P = boxes.map(([s, w, n, e]) => { const x0 = at(Math.floor((w - g.left) / g.dx), g.nx), x1 = at(Math.ceil((e - g.left) / g.dx) + 1, g.nx), y0 = at(Math.floor((g.top - n) / g.dy), g.ny), y1 = at(Math.ceil((g.top - s) / g.dy) + 1, g.ny); return { x0, y0, w: x1 - x0, h: y1 - y0, top: g.top, left: g.left, dx: g.dx, dy: g.dy, d: new Uint8Array((x1 - x0) * (y1 - y0)) }; });
  const last = Math.max(0, ...P.map(p => p.w * p.h ? p.y0 + p.h : 0)), n = g.nx + 1; if (!last) return P; const from = new Blob(g.z).stream().pipeThrough(new DecompressionStream('deflate')).getReader(); let a = new Uint8Array(n), b = new Uint8Array(n), row = new Uint8Array(n), have = 0, y = 0;
  while (y < last) {
    const { done, value } = await from.read(); if (done) throw new Error('half a map'); for (let i = 0; i < value.length && y < last;) {
      const k = Math.min(n - have, value.length - i); row.set(value.subarray(i, i + k), have); have += k; i += k; if (have < n) break; have = 0; [a, b] = [b, a]; unpack(row, a, b, g.nx);
      for (const p of P) if (y >= p.y0 && y < p.y0 + p.h) { const o = (y - p.y0) * p.w, x0 = 1 + p.x0; for (let x = 0; x < p.w; x++) p.d[o + x] = g.lut[a[x0 + x]]; } y++;
    }
  } from.cancel().catch(() => {}); return P;
}
if (typeof onmessage !== 'undefined') onmessage = async e => { const { id, file, boxes } = e.data; try { const r = await cut(file, boxes); postMessage({ id, r }, [...new Set(r.map(p => p.d.buffer))]); } catch (x) { postMessage({ id, err: String(x && x.message || x) }); } };
