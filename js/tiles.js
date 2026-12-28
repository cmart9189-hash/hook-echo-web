// The base map in pieces. In the phone's app it is one file of 12 MB. Here only the pieces that are looked at are fetched.
import { net, sleep } from './util.js';
import { tiles } from './pack.js';
import { piece } from './pieces.js';

const got = new Map(); let there = null;                          // the pieces that are here or on their way, and the list of those there are
const line = () => new Promise(ok => addEventListener('online', ok, { once: true })), beat = { t: 0 };      // beat: the last byte of any piece
const file = async (name, as) => {
  for (let k = 0; ; k++) {                                        // a dropped line: again, a little later each time. The map library itself would leave a hole
    try { return await net('tiles/' + name, { as, pulse: beat, by: (u, o, signal) => fetch(u, { signal }) }); } catch (e) { if (navigator.onLine === false) { await line(); k = -1; continue; } if (k > 7 || /HTTP [34]/.test(e.message)) throw e; }      // without a connection too, for this device may have the piece (sw.js)
    await sleep(Math.min(15000, 500 * 2 ** k));
  }
};
// The app starts when the map is there. On a slow line, or without one, not all of its pieces are: then it starts without them, and they come in later.
export const late = (map, go) => map.once('style.load', () => setTimeout(go, 3000));
const once = (k, make) => { let p = got.get(k); if (!p) { got.set(k, p = make()); p.catch(() => got.delete(k)); } return p; };
export async function tile(set, z, x, y) {
  there = await once('list', () => file('list.json', 'json').then(L => new Set(L))); const n = piece(set, z, x, y);
  return there.has(n) ? (await once(n, () => file(n + '.bin', 'buffer').then(b => tiles(b.buffer))))(set, z, x, y) : new ArrayBuffer(0);
}
