// The base map's own file format: a list of its tiles (set, zoom, column, row, where, how long), then the tiles one after the other, each packed with gzip.
// Gives back what finds a tile: set 0 is the United States in detail, set 1 the coast of the rest of the world.
export function tiles(b) {
  const v = new DataView(b), n = v.getUint32(4, true), ix = new Map();
  for (let i = 0; i < n; i++) { const p = 8 + i * 14; ix.set(((v.getUint8(p) * 16 + v.getUint8(p + 1)) * 65536 + v.getUint16(p + 2, true)) * 65536 + v.getUint16(p + 4, true), p + 6); }
  return async (set, z, x, y) => { const q = ix.get(((set * 16 + z) * 65536 + x) * 65536 + y); if (!q) return new ArrayBuffer(0); const o = v.getUint32(q, true), l = v.getUint32(q + 4, true); return new Response(new Blob([new Uint8Array(b, o, l)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); };
}
