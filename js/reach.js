// The browser version's way to the weather data. On the phone every request goes through the Android side, see via() in util.js. A page in a browser asks
// the services itself: all of them let any page read their answers, except for the Census Bureau's address search, see census().
// What the Android side does beyond fetching is done here too: only the known services are asked, a dropped line gets a second try, and answers are kept for a while.
import { store, sleep, via } from './util.js';
import { HOSTS } from './hosts.js';                               // tools/web.mjs writes it from native/hosts.txt

const CENSUS = 'geocoding.geo.census.gov';
export async function reach(url, { range, cache, signal } = {}) {
  const host = new URL(url).hostname; if (!HOSTS.includes(host)) throw new TypeError('Not one of the services of this app: ' + host);
  const key = via(url, { range }), old = cache ? await kept(key, cache) : null; if (old) return old;
  const at = Date.now(), r = host === CENSUS ? await census(url, signal) : await go(url, range, signal);      // at: on a slow line the answer is older than its last byte
  return cache && r.ok && r.body ? keep(key, r, at) : r;
}
async function go(url, range, signal) {
  const o = { signal, credentials: 'omit', cache: 'no-store', ...(range ? { headers: { Range: `bytes=${range[0]}-${range[1]}` } } : {}) }, off = () => signal && signal.aborted || navigator.onLine === false;
  for (let n = 0; ; n++) {
    let r = null; try { r = await fetch(url, o); } catch (e) { if (n || off()) throw e; }
    if (r && (r.status < 500 || n)) return r; if (r && r.body) r.body.cancel().catch(() => {}); await sleep(400); if (signal) signal.throwIfAborted();
  }
}

// ---- what was fetched, kept for the next time ----
// The browser's own store would not do: some of the services forbid it, others leave it to guess for how long. Here whoever asks says how old an answer may be.
// It is kept in five shelves. When the newest one is full a new one is begun, and the oldest one goes. That way nobody ever has to look through all of it.
const MB = 2 ** 20, SHELVES = 5, FULL = (matchMedia('(pointer:coarse)').matches ? 120 : 300) * MB / SHELVES, BIG = 40 * MB, NAME = /^hook-echo-net-(\d+)$/;
let shelves = null, line = Promise.resolve(), count = { n: 0, b: 0 };      // the newest shelf first, who waits to put something in, and how full the newest one is
const label = n => 'hook-echo-net-' + n, shelf = async n => { const c = await caches.open(label(n)); return { n, c, has: new Set((await c.keys()).map(q => q.url.slice(q.url.indexOf('/net/?')))) }; };
const open = async () => { try { const N = (await caches.keys()).map(k => NAME.exec(k)).filter(Boolean).map(m => +m[1]).sort((a, b) => b - a); for (const n of N.slice(SHELVES)) caches.delete(label(n)).catch(() => {}); return await Promise.all((N.length ? N.slice(0, SHELVES) : [1]).map(shelf)); } catch { return []; } };      // a browser that keeps nothing: then everything is fetched each time
async function kept(key, secs) {
  for (const s of await (shelves = shelves || open())) if (s.has.has(key)) { let r = null; try { r = await s.c.match(key); } catch { /* the browser threw it out */ } if (!r) { s.has.delete(key); continue; } const age = Date.now() - r.headers.get('he-at'); return age > -6e4 && age < secs * 1000 ? r : null; }
  return null;
}
// Hands the answer on as it comes in. Only when all of it was there is it kept.
function keep(key, r, at) {
  let L = [], n = 0; const pass = new TransformStream({ transform(x, c) { if (L && (n += x.length) <= BIG) L.push(x.slice()); else L = null; c.enqueue(x); }, flush() { if (L) { const all = new Blob(L); line = line.then(() => put(key, all, at)).catch(() => {}); } } });
  return new Response(r.body.pipeThrough(pass), { status: r.status, headers: r.headers });
}
async function put(key, all, at) {
  const L = await shelves; if (!L || !L.length) return; const was = store.get('shelf', null); if (was && (was.n > count.n || was.n === count.n && was.b > count.b)) count = was;      // the page may be open in two windows
  count = count.n < L[0].n ? { n: L[0].n, b: 0 } : count.b > FULL ? { n: count.n + 1, b: 0 } : { ...count }; count.b += all.size; store.set('shelf', count);
  try {
    if (count.n > L[0].n) L.unshift(await shelf(count.n)); for (const old of L.splice(SHELVES)) await caches.delete(label(old.n));
    await L[0].c.put(key, new Response(all, { headers: { 'he-at': at } })); L[0].has.add(key);
  } catch { const old = L.length > 1 ? L.pop() : null; if (old) await caches.delete(label(old.n)).catch(() => {}); }      // the disk is full: the oldest go, and this one is fetched again next time
}

// The Census Bureau's address search does not let a page read its answers. It offers them as a script that hands them over instead. A stranger's script has no business
// in this page, so it runs in a frame of its own (census.html), shut off from everything here. All that comes out of there is the answer.
function census(url, signal) {
  return new Promise((ok, no) => {
    const f = document.createElement('iframe'), end = () => { clearTimeout(t); removeEventListener('message', hear); if (signal) signal.removeEventListener('abort', stop); f.remove(); }, stop = () => { end(); no(new DOMException('Stopped', 'AbortError')); };
    const hear = e => { if (e.source !== f.contentWindow) return; end(); if (e.data && e.data.got) ok(new Response(JSON.stringify(e.data.got))); else no(new TypeError('The Census Bureau did not answer')); }, t = setTimeout(() => { end(); no(new TypeError('The Census Bureau did not answer')); }, 25000);
    if (signal) { if (signal.aborted) return stop(); signal.addEventListener('abort', stop); } addEventListener('message', hear);
    f.setAttribute('sandbox', 'allow-scripts'); f.hidden = true; f.title = 'Address search'; f.src = 'census.html#' + new URLSearchParams({ u: url });      // behind the #, so that the server of this page does not hear of the address
    document.body.append(f);
  });
}
