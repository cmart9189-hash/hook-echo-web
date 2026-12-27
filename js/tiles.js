// The base map in pieces. In the phone's app it is one file of 12 MB. Here only the pieces that are looked at are fetched.
import { sleep } from './util.js';
import { tiles } from './pack.js';
import { piece } from './pieces.js';

const got = new Map(); let there = null;                          // the pieces that are here or on their way, and the list of those there are
const file = async (name, as) => {
  for (let k = 0; ; k++) {                                        // a dropped line: again, a little later each time. The map library itself would leave a hole
    let r = null; try { r = await fetch('tiles/' + name); if (r.ok) return await r[as](); } catch (e) { if (k > 7) throw e; }
    if (r && !r.ok && (r.status < 500 || k > 7)) throw new Error('HTTP ' + r.status); await sleep(Math.min(15000, 500 * 2 ** k));
  }
};
// The app starts when the map is there. On a slow line, or without one, not all of its pieces are: then it starts without them, and they come in later.
export const late = (map, go) => map.once('style.load', () => setTimeout(go, 3000));
const once = (k, make) => { let p = got.get(k); if (!p) { got.set(k, p = make()); p.catch(() => got.delete(k)); } return p; };
export async function tile(set, z, x, y) {
  there = await once('list', () => file('list.json', 'json').then(L => new Set(L))); const n = piece(set, z, x, y);
  return there.has(n) ? (await once(n, () => file(n + '.bin', 'arrayBuffer').then(tiles)))(set, z, x, y) : new ArrayBuffer(0);
}
