// Makes the numbers of air.js out of the messages of a model file: the square root of the significant tornado parameter at every point of the model. Joined to grid.js, j2k.js and grib.js and started from a blob.
'use strict';
const airOf = (() => {
  // What each message is: energy, the lid on it, turning in the lowest kilometer, wind change up to 6 km (east and north), temperature and dew point at the ground
  const kind = f => {
    const [a, v] = f.lev || [], deep = Math.max(v || 0, f.lev2 ? f.lev2[1] : 0); if (f.disc) return null;
    if (f.cat === 7) return f.num === 6 && a === 1 ? 'cape' : f.num === 7 && a === 1 ? 'lid' : f.num === 8 && a === 103 && deep === 1000 ? 'turn' : null;
    if (f.cat === 2) return a === 103 && deep === 6000 ? { 15: 'east', 16: 'north' }[f.num] || null : null;
    return f.cat === 0 && a === 103 && v === 2 ? { 0: 't', 6: 'td' }[f.num] || null : null;
  }, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  return files => {
    const F = {}; let grid = null; for (const b of files) for (const f of GRIB.fields(b)) { const k = kind(f); if (k && !F[k]) { F[k] = GRIB.unpack(b, f); grid = grid || f.grid; } }
    const { cape, lid, turn, east, north, t, td } = F, gone = ['cape', 'lid', 'turn', 'east', 'north', 't', 'td'].filter(k => !F[k]); if (gone.length) throw new Error('The model file lacks ' + gone.join(', '));
    const root = new Float32Array(grid.nx * grid.ny); for (let i = 0; i < root.length; i++) {      // each part is 1 where strong tornadoes are common: energy 1500 J/kg, cloud base 1000 m or lower, turning 150 m²/s², wind change 20 m/s, a lid of no more than 50 J/kg. With one of 200 nothing rises
      const base = Math.max(0, 125 * (t[i] - td[i])), wind = Math.hypot(east[i], north[i]);
      root[i] = Math.sqrt(Math.max(0, cape[i]) / 1500 * clamp((2000 - base) / 1000, 0, 1) * Math.max(0, turn[i]) / 150 * (wind < 12.5 ? 0 : Math.min(wind, 30) / 20) * clamp((200 + Math.min(lid[i], 0)) / 150, 0, 1));
    }
    return { grid, root };
  };
})();
self.onmessage = ({ data: { id, files } }) => { try { const r = airOf(files); self.postMessage({ id, r }, [r.root.buffer]); } catch (e) { self.postMessage({ id, err: String(e && e.message || e) }); } };
