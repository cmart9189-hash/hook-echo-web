// Makes the map of what falls at a full hour out of the model files. Joined to grid.js, j2k.js, grib.js and ptypelogic.js and started from a blob by ptype.js.
'use strict';
self.onmessage = ({ data: { id, win, files } }) => {
  try {
    const { flags, air } = PTYPE.read(files); if (!flags && !air) throw new Error('The model files hold nothing of use');
    const near = flags && new Uint8Array(win.nx * win.ny), data = PTYPE.raster(win, flags, air, near); self.postMessage({ id, r: { data, near, how: flags && air ? 'both' : flags ? 'flags' : 'air' } }, near ? [data.buffer, near.buffer] : [data.buffer]);
  } catch (e) { self.postMessage({ id, err: String(e && e.message || e) }); }
};
