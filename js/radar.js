// Gets radar volumes, live and archived, and turns them into a list of frames.
import { net, file, settings, sleep, store, stamp, asleep, web, GB } from './util.js';
import { zoneOf, since } from './ptype.js';
import { product as prod, PRODUCTS } from './palettes.js';
import * as wind from './wind.js';

const ARCH = 'https://unidata-nexrad-level2.s3.amazonaws.com/', LIVE = 'https://unidata-nexrad-level2-chunks.s3.amazonaws.com/';
const A = [0.5, 0.9, 1.3, 1.8, 2.4, 3.1, 4, 5.1, 6.4, 8, 10, 12.5, 15.6, 19.5], B = [0.5, 1.5, 2.4, 3.4, 4.3, 6, 9.9, 14.6, 19.5], C = [0.5, 1.5, 2.4, 3.4, 4.3, 5.3, 6.2, 7.5, 8.7, 10, 12, 14, 16.7, 19.5];
const VCP = { 12: A, 112: A, 212: A, 215: [0.5, 0.9, 1.3, 1.8, 2.4, 3.1, 4, 5.1, 6.4, 8, 10, 12, 14, 16.7, 19.5], 35: A.slice(0, 9), 31: [0.5, 1.5, 2.5, 3.5, 4.5], 32: [0.5, 1.5, 2.5, 3.5, 4.5], 34: A.slice(0, 5), 11: C, 211: C, 21: B, 121: B, 221: B, 80: B, 90: B };

const WIND = /^(VEL|ROT)$/;
const TOPS = 'https://unidata-nexrad-level3.s3.amazonaws.com/', TOPS_FROM = Date.UTC(2020, 4, 1), LATE = 9e5;      // NOAA's echo tops, since when they are kept there, and how long after its scan a file may still come

class Pool {
  constructor() { this.ws = []; this.wait = new Map(); this.id = 0; this.next = 0; }
  async start() {
    const [wasm, ...code] = await Promise.all(['radar.wasm', 'js/level2.js', 'js/windfit.js', 'js/tornado.js', 'js/tornado-net.js', 'js/echo.js', 'js/storm3.js', 'js/tops.js', 'js/radar-worker.js'].map((u, i) => file(u, i ? 'text' : 'arrayBuffer')));
    const url = URL.createObjectURL(new Blob([code.join('\n')], { type: 'text/javascript' })), n = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
    for (let i = 0; i < n; i++) {
      const w = new Worker(url); this.ws.push(w);
      w.onmessage = e => { const p = this.wait.get(e.data.id); this.wait.delete(e.data.id); if (p) e.data.err ? p[1](new Error(e.data.err)) : p[0](e.data.r); };
      w.onerror = e => { for (const [id, p] of this.wait) if (p[2] === i) { this.wait.delete(id); p[1](new Error(e.message || 'The worker stopped')); } };
    }
    await Promise.all(this.ws.map((_, i) => this.call(i, 'init', { wasm })));
  }
  pick() { return this.next = (this.next + 1) % this.ws.length; }
  call(i, op, args, tr) { return new Promise((ok, no) => { const id = ++this.id; this.wait.set(id, [ok, no, i]); this.ws[i].postMessage({ id, op, ...args }, tr || []); }); }
}

const parseList = x => [...x.matchAll(/<Contents>[\s\S]*?<\/Contents>/g)].map(m => ({ key: /<Key>([^<]+)/.exec(m[0])[1], size: +(/<Size>(\d+)/.exec(m[0]) || [0, 0])[1] }));
const piece = k => +(/-(\d{3})-[SIE]$/.exec(k.key) || [0, 0])[1];      // the number of a piece of a live scan
const s3 = (base, q) => net(base + '?list-type=2&' + new URLSearchParams(q), { as: 'text', timeout: 15000 });
const pad = (n, w = 2) => String(n).padStart(w, '0');
const keyTime = k => { const m = /(\d{4})(\d\d)(\d\d)[_-](\d\d)(\d\d)(\d\d)/.exec(k); return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : 0; };

let own = null;                                                   // scans the archive has lost. They come with the app, rebuilt from coarser Level III data by tools/level3.py
const mine = async () => own = own || await file('past/list.json').catch(() => []);

// Which radars the archive has any scans of on the day (UTC) of t.
export async function sitesOn(t) { const d = stamp(t), x = await s3(ARCH, { prefix: `${d.slice(0, 4)}/${d.slice(4, 6)}/${d.slice(6, 8)}/`, delimiter: '/' }); return new Set([...x.matchAll(/<Prefix>[\d/]+\/([A-Z]{4})\/<\/Prefix>/g)].map(m => m[1])); }
export async function listVolumes(site, from, to) {
  const out = [], days = new Set();
  for (let t = from; t <= to; t += 36e5) days.add(stamp(t).slice(0, 8));
  days.add(stamp(to).slice(0, 8));
  for (const d of days) {
    const prefix = `${d.slice(0, 4)}/${d.slice(4, 6)}/${d.slice(6)}/${site}/`, f = new Date(from);
    const q = { prefix, 'max-keys': 400 };
    if (stamp(from).slice(0, 8) === d) q['start-after'] = `${prefix}${site}${d}_${pad(f.getUTCHours())}${pad(f.getUTCMinutes())}`;
    for (const o of parseList(await s3(ARCH, q))) {
      const name = o.key.split('/').pop(); if (/MDM|\.md|NXL2/i.test(name) || !name.startsWith(site)) continue;
      const t = keyTime(name); if (t >= from && t <= to && o.size > 20000) out.push({ ...o, t });
    }
  }
  if (to < Date.now() - 864e5) for (const f of await mine()) { const t = keyTime(f); if (f.startsWith(site) && t >= from && t <= to && !out.some(v => Math.abs(v.t - t) < 12e4)) out.push({ key: 'past/' + f, size: 1, t, own: true }); }
  return out.sort((a, b) => a.t - b.t);
}

const sameScan = (v, w) => Math.abs(v.t - w.t) < 2e4;      // the same scan? By the time at which it began
const level = (a, b) => a === null || b === null || Math.abs(a - b) < .3;      // the same tilt? The echo tops have none (null) and go with every one
const over = v => !!v.ended || /-E$/.test(v.last || '');      // is a live scan complete?

export class Engine extends EventTarget {
  constructor(sites) { super(); this.sites = sites; this.pool = new Pool(); this.frames = []; this.i = -1; this.gen = 0; this.ctl = new AbortController(); this.product = store.get('product', 'REF'); this.elev = null; this.archive = null; this.busy = 0; this.vcp = 0; this.liveAt = 0; this.seq = 0; this.fits = new Map(); this.plan = []; this.under = new Set(); this.turn = 0; this.asked = -1; this.others = []; this.cap = null; this.out = []; this.due = false; this.bare = new Set(); this.told = 0; this.deep = false; this.absent = new Set(); }      // under: the scans on their way for the loop. turn: goes up when the loop gets another length. asked: at which of these the older scans were asked for last. others: see also(). cap: the longest loop there is room for, { live, before, after }. deep: see inside(). absent: which scans of a live radar turned out not to have which measurement at which tilt
  start() { return this.pool.start(); }
  emit(t, d) { this.dispatchEvent(new CustomEvent(t, { detail: d })); }
  siteInfo(id = this.site) { return this.sites.find(s => s[0] === id); }
  get frame() { return this.frames[this.i] || null; }
  get m() { const m = prod(this.product).m; return this.deep && m === 'TOP' ? 'REF' : m; }
  // The storm is on the screen in 3D (on), which is made of whole scans. The echo tops are not to be seen there, so the loop goes on with the echoes. Working the tops out as well would take every old scan twice.
  inside(on) { const m = this.m; this.deep = on; if (this.m === m) return; if (on) { this.tune = (this.tune || 0) + 1; this.tell(); } else this.retune(); }
  // The product the frame on screen really holds. While a newly chosen one loads, that is still the old one, and it must be
  // drawn, labelled and read as such: reflectivity painted in velocity colours looks like wind.
  get drawn() { const f = this.frame; return !f || f.m === prod(this.product).m ? this.product : PRODUCTS.find(p => p.m === f.m).id; }

  status(text, frac) { this.idle = frac === null; this.text = text; this.emit('status', { text, frac }); }

  tilts() {
    const seen = (this.frames.length && this.frame && this.frame.sweep ? this.frame.sweep.elevs : null) || [], base = VCP[this.vcp] || A;
    if (this.frame && this.frame.vol.own && seen.length) return seen; const out = base.map(e => seen.find(s => Math.abs(s - e) < 0.28) ?? e);
    for (const s of seen) if (!out.some(e => Math.abs(e - s) < 0.12)) out.push(s);
    return out.sort((a, b) => a - b);
  }

  clear() {
    const vols = new Set(this.frames.map(f => f.vol)); if (this.live) vols.add(this.live); if (this.tuned) vols.add(this.tuned); this.tuned = null;
    for (const f of this.frames) this.loose(f);
    for (const v of vols) this.pool.call(v.w, 'drop', { vol: v.id });
    this.frames = []; this.i = -1; this.live = null; this.vcp = 0;
  }

  // Which scans of a past storm are in the loop: the storm itself and the hour before it, or as many before and after its time as were chosen (playback.js). usual: how many of each it would be without a choice. now: how many it is.
  cut(L, at = this.archive) {
    let near = 0; L.forEach((v, i) => { if (Math.abs(v.t - at) < Math.abs(L[near].t - at)) near = i; }); const [before, after] = this.plain ? [null, null] : [this.few('before'), this.few('after')], lo = Math.max(0, Math.min(near - 3, L.length - 8)), hi = Math.min(L.length, lo + 8) - 1; let a = lo; while (a && L[a - 1].t > L[lo].t - 63 * 6e4) a--;
    let from = before === null ? a : Math.max(0, near - before), to = after === null ? hi : Math.min(L.length - 1, near + after); if (this.whole) { from = Math.min(from, a); to = Math.max(to, hi); } return { near, plan: L.slice(from, to + 1), storm: L.slice(Math.max(lo, from), Math.min(hi, to) + 1), usual: [near - a, hi - near], now: [near - from, to - near], short: from === a && L[from].t > L[lo].t - 45 * 6e4 };
  }
  // Every scan there is around the time of a past storm, or of the last hours: what can be chosen from.
  async scans() {
    const at = this.archive, now = Date.now(), k = [this.site, at || Math.floor(now / 6e4)].join(); if (this.all && this.all.k === k) return this.all.L;
    const L = await (at ? listVolumes(this.site, at - 7 * 36e5, at + 4 * 36e5) : listVolumes(this.site, now - 7 * 36e5, now + 6e5)); this.all = { k, L }; return L;
  }
  // From when to when there is something to show around a past storm: warnings, airports and tracked storms are fetched for that.
  get span() { const P = this.plan, at = this.archive; return [Math.min(at - 100 * 6e4, P.length ? P[0].t : at) - 3e5, Math.max(at + 35 * 6e4, P.length ? P[P.length - 1].t : at) + 3e5]; }

  // How many scans of a live radar are in the loop, and how many before and after the time of a past storm (null: the usual)
  get many() { return this.cap ? Math.min(settings.frames, this.cap.live) : settings.frames; }
  few(k) { const n = settings.play[k]; return n === null || !this.cap ? n : Math.min(n, this.cap[k]); }
  // The loop on screen gets longer or shorter (settings.frames, settings.play, cap). load: fetch what is missing now. Otherwise that waits for the play button. false: the list of scans did not come, so it can only get shorter.
  async resize(load = true) {
    const gen = this.gen, turn = ++this.turn, all = await this.scans().catch(() => []), L = all.length ? all : this.plan; if (gen !== this.gen || turn !== this.turn || !this.frames.length || this.archive && !L.length) return;
    if (this.asked === turn) load = true; this.turn++;             // play was pressed while the list was on its way: what that began to fetch goes by the old length, and ends here
    const cur = this.frame, live = this.frames.slice(this.frames.findLastIndex(f => !f.vol.liveVol) + 1).slice(-this.max), from = Math.min(...live.map(f => f.vol.t ? f.vol.t - 2e4 : f.t - 6e4)); if (this.archive) this.plan = this.cut(L).plan;      // live: the newest scans, which came in pieces. They have no file of their own yet, or one that is not needed
    const files = L.filter(v => !(v.t > from)), W = this.archive ? this.plan : files.slice(Math.max(0, files.length - this.max + live.length)), want = new Set(W.map(v => v.key)), sure = !!(all.length || this.archive), out = sure ? this.frames.filter(f => !live.includes(f) && !want.has(f.vol.key)) : this.frames.slice(0, Math.max(0, this.frames.length - this.max));
    for (const k of this.under) if (sure && !want.has(k)) this.under.delete(k); this.loading = this.under.size; this.had = this.torn = 0;      // what is on its way for nothing is thrown away when it comes, and what was waiting its turn is off the list
    const at = this.archive, rest = W.filter(v => !this.under.has(v.key) && !this.absent.has(this.lacking(v, this.m, this.elev)) && !this.frames.some(f => f.vol.key === v.key)).sort((a, b) => at ? Math.abs(a.t - at) - Math.abs(b.t - at) : b.t - a.t);
    for (const f of out) this.drop(f); const F = this.frames; let i = F.indexOf(cur); if (i < 0) { i = 0; F.forEach((f, k) => { if (Math.abs(f.t - cur.t) < Math.abs(F[i].t - cur.t)) i = k; }); } this.i = i; if (sure) { this.older = rest.length ? rest : null; this.out = []; } if (load) this.history(); this.emit('frames'); this.emit('frame'); if (this.idle && this.text === this.said) this.tell(); this.emit('span'); return all.length > 0;
  }

  // at: null for live, or a time in the past. plain: the usual loop, whatever was chosen: the practice drive needs its scans. whole: at least the usual loop, for the replay of a tornado.
  async open(site, at = null, plain = false, whole = false) {
    const gen = ++this.gen; this.plain = plain; this.whole = whole; this.turn++; this.under = new Set(); this.all = null; this.ctl.abort(); this.ctl = new AbortController(); this.clear(); this.site = site; this.archive = at; this.wind = null; this.older = null; this.loading = this.had = this.torn = 0; this.plan = []; this.out = []; this.due = false; this.windP = at ? null : Promise.race([this.model(gen), sleep(2500)]); this.paid = false; this.told = 0; this.bare.clear(); this.absent.clear();
    const fill = () => settings.preload !== false && !this.metered; this.mute = this.idle = false; this.lack = ''; if (at && this.product === 'TYPE' && at < this.since) { this.lack = 'precipitation type'; store.set('product', this.product = 'REF'); } this.emit('frames'); this.emit('frame'); this.status('Finding the latest scan', 0);
    try {
      if (at) {
        const { before, after } = settings.play, L = await listVolumes(site, at - (plain ? 100 : Math.max(100, before * 11)) * 6e4, at + (plain ? 60 : Math.max(60, after * 11)) * 6e4);
        if (gen !== this.gen) return; const { near, plan, storm, short } = L.length ? this.cut(L, at) : {};
        if (!L.length || Math.abs(L[near].t - at) > 30 * 6e4) { this.status(`No ${site} scans are archived around that time`, null); return; }
        const first = L[near], turn = this.turn, now = this.spare ? [first] : storm; this.plan = plan; this.older = plan.filter(v => !now.includes(v)).sort((a, b) => Math.abs(a.t - at) - Math.abs(b.t - at));      // the storm itself first, then what was before and after it
        await this.addVolume(first, gen, true); if (gen !== this.gen) return;
        this.emit('past', { lack: this.lack, from: this.plan[0].t, short, own: this.plan.some(v => v.own), full: this.plan[0].own ? (this.plan.find(v => !v.own) || { t: 0 }).t : 0 });
        if (turn !== this.turn) return this.resize(fill());           // another length was chosen meanwhile
        await this.preload(now.filter(v => v !== first).sort((a, b) => Math.abs(a.t - at) - Math.abs(b.t - at)), gen);
        if (gen === this.gen && turn === this.turn && fill()) this.history();
      } else {
        this.follow(gen);
        const now = Date.now(), turn = this.turn; let L = await listVolumes(site, now - Math.max(80, this.many * 11) * 6e4, now + 6e5);
        if (gen !== this.gen) return;
        if (!L.length) L = await listVolumes(site, now - 12 * 36e5, now + 6e5);
        if (gen !== this.gen) return;
        if (turn === this.turn) this.older = L.slice(0, -1).reverse();
        if (L.length) await this.addVolume(L[L.length - 1], gen, true);
        else if (!this.frames.length) { this.mute = true; this.status(`${site} has sent nothing in the last 12 hours`, null); }
        if (gen !== this.gen) return; const load = fill() && !this.lean; if (turn !== this.turn) this.resize(load); else if (load) this.history();      // lean: drive mode shows the newest scan only
      }
    } catch (e) { if (gen === this.gen && !this.frames.length) this.status(navigator.onLine === false ? 'You are offline' : 'Could not reach the radar feed. Tap to try again', null); }
  }

  get max() { return this.archive ? this.plan.length + 2 : this.many; }      // the most frames the loop holds
  // Older scans for the loop, newest first. since: only those from then on, the rest waits for the play button. What the loop has no room for is not fetched: it would be thrown away at once.
  history(since = 0) {
    if (!since && this.spare) return; if (!since) this.asked = this.turn; const L = this.older; if (!L || !L.length) return; const room = this.archive ? L.length : Math.min(this.many - 1 - this.had, this.max - this.frames.length - this.loading), N = L.slice(0, Math.max(0, room)).filter(v => v.t > since), rest = since ? L.filter(v => !N.includes(v)) : [];
    this.older = rest.length ? rest : null; this.torn = 0; if (N.length) this.preload(N, this.gen);
  }

  // The scan that comes right before (d < 0) or after those of the loop, if it still waits to be fetched. fetch: that one alone
  next(d) { const F = this.frames, L = this.older; if (!F.length || !L || F.length + this.loading >= this.max) return null; const t = F[d < 0 ? 0 : F.length - 1].t; return L.reduce((b, v) => (v.t - t) * d > 0 && (!b || (v.t - b.t) * d < 0) ? v : b, null); }
  fetch(v) { const k = this.older.indexOf(v), L = this.older.filter(q => q !== v); if (k < this.torn) this.torn--; this.older = L.length ? L : null; this.preload([v], this.gen); }

  async preload(L, gen) {
    const turn = this.turn; let k = 0, n = 0; const lost = []; this.loading += L.length; this.had += L.length; this.emit('loop', { done: 0, of: L.length });
    const run = async () => { while (k < L.length && gen === this.gen) { if (this.lean && !this.archive) { lost.push(...L.slice(k)); this.loading -= L.length - k; k = L.length; break; } if (turn !== this.turn) break; const v = L[k++], U = this.under; U.add(v.key); try { await this.addVolume(v, gen, false); } catch { if (!this.waits(v)) v.tries = (v.tries || 0) + 1; lost.push(v); } if (gen !== this.gen) return; if (U.delete(v.key)) { this.loading--; this.emit('loop', { done: ++n, of: L.length }); } } };
    await Promise.all(this.lanes.map(run));
    if (gen !== this.gen) return; if (!lost.length) return this.refill(); if (turn !== this.turn) { this.resize(!this.metered); return; }      // the loop has another length by now. What is missing in it, that one knows
    const later = v => v.tries > 4 || this.waits(v), again = lost.filter(v => !later(v)), old = this.older || [], n0 = this.torn || 0; this.had -= lost.length;      // The line dropped: once more in a while, then less often, or as soon as it is back. After five times a scan waits for the play button, like the rest of the loop
    this.older = [...again, ...old.slice(0, n0), ...lost.filter(later), ...old.slice(n0)]; this.torn = this.lean ? 0 : n0 + again.length; if (this.torn) setTimeout(() => gen === this.gen && this.mend(), 2e4 * Math.max(1, ...again.map(v => v.tries || 1)));
  }
  // A live scan has several pictures of the lowest tilt, but only one of a higher one or of its echo tops, so the loop gets shorter when one of these is chosen. Then older scans fill it up, those too that were left out because they do not have what was chosen before.
  // On mobile data they wait for the play button, unless that was pressed already. filled: it is not tried twice for the same loop
  refill() {
    if (this.archive || this.lean || this.older || this.loading || this.tuning && this.tuning() || !this.frames.length || this.frames.length >= this.max) return; const k = [this.gen, this.tune, this.frames.length].join();
    if (this.filled !== k) { this.filled = k; this.resize(!this.metered && settings.preload !== false || this.asked === this.turn); }
  }
  lacking(v, m, e) { return v.key + (m === 'TOP' || e === null ? m : e); }      // a scan that does not have a tilt has none of its measurements
  mend() {                                                        // only those that failed: on mobile data the rest of the loop waits for the play button
    if (!this.torn || navigator.onLine === false || !this.older) return; const L = this.older.splice(0, this.torn); this.torn = 0; if (!this.older.length) this.older = null; this.preload(L, this.gen);
  }

  // Next part of a volume file. Whoever asks while one is on its way waits for that one.
  // Whether all of it was there has to be noted before the worker is asked (all): the last part may come in while it looks, and then it has to look again.
  more(v, m, e, least = 0) { return !v.next && v.got >= v.size ? Promise.resolve() : v.next = v.next || this.part(v, m, e, least).finally(() => { v.next = null; }); }      // least: at least so many bytes, for whoever needs the whole file
  // A picture sits about as far into the file of one scan as into that of the next. Once that is known, it is what is asked for.
  fit(m, e) { return [this.site, this.archive, m, e == null || this.elev === null ? 'low' : Math.round(e * 2)].join(); }
  learn(v, m, e, far) { if (far && v.size && !v.own) this.fits.set(this.fit(m, e), { b: far, f: far / v.size }); }
  reach(v, m, e) {
    // The wind over the map comes from the velocity, a little further on in the file than the echoes. The other maps of a split screen may need it too, and the tornado finder that of the lowest tilt.
    const got = v.got || 0, W = settings.wind, echo = !!m && !WIND.test(m), air = echo && (W.radar && W.from !== 'model' || this.others.some(x => /^(VEL|ROT|SW)$/.test(x))), find = echo && settings.layers.tornado && !this.lean, both = air || find;
    const L = (m ? [this.fit(air ? 'VEL' : m, e), ...(find ? [this.fit('VEL', null)] : [])] : []).map(k => this.fits.get(k)), f = L.length && L.every(Boolean) ? { b: Math.max(...L.map(x => x.b)), f: Math.max(...L.map(x => x.f)) } : null;
    const far = f ? Math.floor(Math.max(f.b, f.f * v.size) * 1.03 + 6e4) : 0;      // a whole number: asked for a part that ends before it begins, the archive sends the whole file
    return far > got + 5e4 ? far : got + Math.max(f ? 4e5 : 9e5, v.size * (f ? .06 : m && !both && !WIND.test(m) ? .13 : .18));
  }
  async part(v, m, e, least) {
    if (v.own) { const b = new Uint8Array(await file(v.key, 'arrayBuffer')); v.got = v.size = b.length; await this.pool.call(v.w, 'add', { vol: v.id, bytes: b }, [b.buffer]); return; }
    const n = v.again && v.again.shift() || Math.min(v.size, Math.max(this.reach(v, m, e), (v.got || 0) + least)) | 0;
    let b = await net(ARCH + v.key.split('/').map(encodeURIComponent).join('/'), { as: 'buffer', range: [v.got || 0, n - 1], timeout: 60000, cache: 86400, signal: v.stop || this.ctl.signal });
    if (v.got && b.length === v.size) b = b.subarray(v.got);      // the whole file instead of the rest of it
    if (!b.length) throw new Error('empty'); v.got = (v.got || 0) + b.length; if (b.length > n) v.got = v.size; (v.ends = v.ends || []).push(v.got);
    await this.pool.call(v.w, 'add', { vol: v.id, bytes: b }, [b.buffer]);
  }

  // ---- the wind over the radar, for unfolding velocity ----
  async model(gen) {
    this.windAt = Date.now(); const s = this.siteInfo(); if (!s) return;
    for (let k = 1; k < 6 && gen === this.gen; k++) {               // until it comes, the storms' own movement has to do
      try { const w = wind.fromModel(await net(wind.url(s[3], s[4]), { cache: 1800, timeout: 20000 })); if (w && gen === this.gen) this.hint(w); return; } catch { await sleep(8000 * k); }
    }
  }
  hint(w) {
    const was = this.wind; if (!w || was && was.from === 'model' && w.from !== 'model') return;
    this.wind = { ...w, alt: (this.siteInfo() || [])[5] || 0 };
    if (this.frames.length && !(was && was.from === w.from)) this.redo(WIND);
  }
  // The wind, or a setting, has changed how some measurements are worked out. test: which ones. Those are done again. all: what the first map shows in any case.
  redo(test, all) { for (const f of this.frames) for (const m in f.more) if (test.test(m)) { f.more[m].old = true; f.asked = null; } if (all || test.test(this.m)) this.retune(); else if (this.wanted.some(m => test.test(m))) this.fill(); }

  async sweep(v, m, elev, opts = {}, onPart) {
    if (m === 'TOP') return this.tops(v, onPart);
    if (WIND.test(m) && this.windP) await this.windP;             // a moment at most, right after opening
    for (;;) {
      const all = v.got >= v.size;
      if (v.got || v.liveVol) { const r = await this.pool.call(v.w, 'get', { vol: v.id, m, elev, opts: { unfold: settings.unfold, floor: settings.floor, wind: this.wind, loose: v.own, all: v.liveVol ? !!v.ended : all, ...opts } }); this.learn(v, m, elev, r.far); if (!r.need || r.none || v.liveVol || all) return r.need ? null : r; }
      if (v.gone) return null; if (onPart) onPart(v.got ? v.got / v.size : 0);      // gone: it has left the loop meanwhile
      await this.more(v, m, elev);
    }
  }

  // ---- the echo tops: one picture made of all tilts of a scan (tops.js) ----
  // Every frame of a scan gets a copy of its own, for each picture has its own place in the memory of the graphics chip. Null: it has none, or it is not over yet.
  async tops(v, onPart) {
    if (v.own || v.liveVol && !over(v)) return null; const p = v.tops = v.tops || this.top(v, onPart); try { const r = await p; return r && { ...r, d: { ...r.d } }; } catch (e) { if (v.tops === p) v.tops = null; throw e; }
  }
  // NOAA's own file has only a few kilobytes. Where there is none it takes the whole scan. A live one is here already, and as a rule before NOAA's file. For a scan that is not on screen the whole of it
  // is fetched on the side and let go right after: a loop of them would fill the memory. again: it begins with the same pieces
  // as the first time, for the phone has kept those. So what the tornado finder needs of every scan is fetched before, and not once more after.
  async top(v, onPart) {
    const live = v.liveVol, stop = v.stop || this.ctl.signal, here = live ? !v.thin : v.size > 0 && v.got >= v.size, near = here || !this.frame || this.frame.vol === v; let b = null;
    if (v.t > TOPS_FROM && !this.bare.has(v.key) && !(live && here && !(Date.now() - v.endAt > 9e4))) {
      try { b = await net(TOPS + this.eet(v), { as: 'buffer', cache: 86400, timeout: 20000, signal: stop }); } catch (e) { if (stop.aborted || navigator.onLine === false || this.metered && !here && !await this.lacks(v, e)) throw e; }
      if (b) try { return await this.pool.call(v.w, 'tops', { bytes: b }, [b.buffer]); } catch { this.bare.add(v.key); }      // a broken file is as good as none
    }
    if (live && v.thin) return null; if (!near && this.spare && this.bulky(v)) throw new Error('This takes the whole scan'); if (!near && !v.got && settings.layers.tornado && !this.lean) await this.more(v, 'REF', null); const w = near ? v : { ...v, id: 't' + ++this.seq, got: 0, next: null, ends: [], again: web ? [] : [...v.ends || []] };
    try { while (!live && w.got < w.size) { if (v.gone) return null; if (!near && this.deep) throw new Error('Not while a storm is shown in 3D'); if (onPart) onPart(w.got / w.size); await this.more(w); } const r = await this.pool.call(w.w, 'tops', { vol: w.id, alt: ((this.siteInfo() || [])[5] || 0) + 20 }); return r.need ? null : r; } finally { if (w !== v) this.pool.call(w.w, 'drop', { vol: w.id }); }
  }
  eet(v) { return `${this.site.slice(1)}_EET_${new Date(v.t).toISOString().slice(0, 19).replace(/\D/g, '_')}`; }      // the name of NOAA's file
  // On mobile data: is it certain that NOAA has no echo tops of this scan? In the phone's app a file that is not there looks just like a line that dropped, so the list of the files is asked, for the whole loop at once. Those of the last minutes may still come.
  async lacks(v, e) {
    if (Date.now() - v.t < LATE) return false; if (v.liveVol) return /^HTTP 4/.test(e.message);
    const all = new Map([...this.plan, ...(this.older || []), ...this.frames.map(f => f.vol), v].filter(v => v.t > TOPS_FROM && Date.now() - v.t > LATE && !v.own && !v.liveVol).map(v => [v.key, v])), L = [...all.values()];
    let x; try { x = await s3(TOPS, { prefix: `${this.site.slice(1)}_EET_`, 'start-after': this.eet({ t: Math.min(...L.map(v => v.t)) - 1e3 }), 'max-keys': L.length + 30 }); } catch { return false; }
    const has = new Set(parseList(x).map(k => k.key)), till = /<IsTruncated>true/.test(x) ? [...has].pop() : '~'; for (const v of L) { const k = this.eet(v); if (k <= till && !has.has(k)) this.bare.add(v.key); } return this.bare.has(v.key);      // the names go by the time
  }
  // On mobile data the echo tops that take the whole scan are loaded for the scan on screen alone, until somebody has said that the loop may take that much (paid). Those are all from before NOAA's files, and later ones that NOAA has no file of (bare).
  // told: how much it was when that was asked. cost: how much it is, in bytes. waits: this scan has to wait for the answer
  bulky(v) { return !v.own && !v.liveVol && (v.t < TOPS_FROM || this.bare.has(v.key)); }
  get heavy() { return (this.m === 'TOP' || this.others.includes('TOP')) && (!!this.archive && this.archive < TOPS_FROM || this.bare.size > 0); }
  get spare() { return this.heavy && !!this.metered && !this.paid; }
  get lanes() { return this.heavy && GB <= 4 ? [0] : [0, 1]; }      // how many scans are fetched at a time. Unpacked, a whole one of 2008 to 2016 takes 60 MB, and more while that goes on
  waits(v) { return this.spare && this.bulky(v) && !v.tops && !(v.got >= v.size); }
  get cost() { const on = this.frame && this.frame.vol; return [...new Set([...this.frames.map(f => f.vol), ...(this.older || [])])].reduce((n, v) => n + (v.tops || !this.bulky(v) || v.got >= v.size ? 0 : (v.size || 0) - (web && v !== on ? 0 : v.got || 0)), 0); }

  // The whole wind over a window of the map, from the velocity of the scan on screen or of frame f, whatever product that shows. Null when it has none.
  // Where a scan still running has not been yet, the one before it fills in, if it is at hand; done is false until the frame's own velocity is all in,
  // so ask again a little later. Changes no frame and tells nobody.
  async flow(win, f = this.frame, wait = true) {
    if (!f || !f.sweep) return null; if (this.windP) await this.windP;
    const v = f.vol, { elev, lat, lon, alt } = f.sweep, opts = v.liveVol ? { pick: 'near', at: f.t, partial: true } : {};
    const before = async () => { const p = this.frames[this.frames.indexOf(f) - 1]; return p && p.sweep && level(p.sweep.elev, elev) && f.t - p.t < 9e5 ? this.flow(win, p, false) : null; };
    for (;;) {
      const all = v.got >= v.size, r = v.got || v.liveVol ? await this.pool.call(v.w, 'wind', { vol: v.id, elev, opts, win, lat, lon, alt, wind: this.wind }) : { need: true };
      this.learn(v, 'VEL', elev, r.far); const runs = v.liveVol && !v.ended;                     // a sweep from well before the frame is a stand-in too
      if (!r.need) { const w = { ...win, ...r, t: r.start }, o = r.done ? null : await before(); if (runs && r.start < f.t - 5e3) w.done = false; return o ? lay(w, o) : w; }
      if (v.liveVol) { const o = runs ? await before() : null; return o && { ...o, done: false }; } if (all || !this.uses(v)) return null;      // all in, or dropped meanwhile
      if (!wait) { this.more(v, 'VEL', elev).catch(() => {}); return null; }                     // for the next time
      await this.more(v, 'VEL', elev);
    }
  }

  // What the tornado finder sees in the scan of frame f. Null when that has no wind, or not yet: the piece of a live scan that belongs to the frame may still be on its way.
  // not: the cuts of this scan that have been looked at already. If it is one of those, only its number comes back.
  async spots(f, not = []) {
    const v = f.vol, live = v.liveVol; if (v.own) return null;
    for (;;) {
      const all = v.got >= v.size, r = v.got || live ? await this.pool.call(v.w, 'tornado', { vol: v.id, not, ...(live ? { pick: 'near', at: f.t } : {}) }) : { need: true }; this.learn(v, 'VEL', null, r.far);
      if (!r.need) return r.known ? r : this.place(r); if (live || all || !this.uses(v)) return null; await this.more(v, 'VEL', null);
    }
  }

  place(r) {                                                      // add where the radar is
    const s = this.siteInfo(), I = r.info || {};
    r.lat = I.lat && Math.abs(I.lat - s[3]) < .5 ? I.lat : s[3]; r.lon = I.lat && Math.abs(I.lat - s[3]) < .5 ? I.lon : s[4]; r.alt = I.alt || s[5] + 20; return r;
  }
  dress(r) { if (r.info && r.info.vcp) this.vcp = r.info.vcp; return this.place(r); }

  async addVolume(v, gen, show) {
    const file = v; v = { ...v, id: 'v' + ++this.seq, w: this.pool.pick(), got: v.got || 0, stop: this.ctl.signal };       // stop: another radar or another storm was opened, so no more of this one
    if (show) this.status('Loading ' + this.site, 0.1);
    let m, e, r; const get = async () => { try { r = await this.sweep(v, m = this.m, e = this.elev, {}, f => show && this.status('Loading ' + this.site, Math.max(.15, f))); } catch (x) { this.pool.call(v.w, 'drop', { vol: v.id }); throw x; } }; await get();
    // A past storm may lack what was chosen before: its radar did not scan this tilt, or did not measure the correlation yet. Then the lowest tilt, then reflectivity.
    // The same with the tilt when another live radar is opened that does not scan that high, unless its scan running now does.
    while (!r && show && gen === this.gen && (this.archive || e !== null && !this.frames.length)) {
      if (m === this.m && e === this.elev) { if (e !== null) this.elev = null; else if (m !== 'REF') { this.lack = prod(this.product).name.toLowerCase(); store.set('product', this.product = 'REF'); } else break; }      // otherwise something else has been chosen meanwhile
      await get();
    }
    while (!r && !show && gen === this.gen && (m !== this.m || e !== this.elev)) await get();      // something else was chosen while it came in
    if (gen !== this.gen || !r || !show && !this.under.has(v.key)) {
      this.pool.call(v.w, 'drop', { vol: v.id }); if (gen !== this.gen) return; if (!show) { if (!r && this.under.has(v.key)) { if (this.archive) this.out.push(file); else this.absent.add(this.lacking(v, m, e)); } return; }      // out: scans of a past storm without what is chosen now. They come back as soon as something else is
      this.nil = v.key + m + e; if (this.frames.length) this.tell(); else this.status('This scan has no ' + prod(this.product).name.toLowerCase(), null); return;      // nil: see pollFinished()
    }
    const f = { t: r.start, vol: v, sweep: this.dress(r), m, e };
    if (!show && this.others.length) { await this.extras(f); if (gen !== this.gen || !this.under.has(v.key)) { this.pool.call(v.w, 'drop', { vol: v.id }); return; } }      // a scan of the loop comes with everything that is shown of it. The one on screen does not wait for that
    if (m !== this.m || e !== this.elev) f.stale = true;
    this.insert(f, show); if (f.stale) this.retune(); else if (show) this.extras(f);
  }

  insert(f, show) {
    // The same scan may come twice: from the live feed and from the archive, or from the feed once more after a long silence. Of two scans the time counts at which they began. A frame's own time does not: the dish may have been at a high tilt a few seconds before the next scan began.
    const twin = this.frames.findIndex(x => x.vol === f.vol ? Math.abs(x.t - f.t) < 2e4 : sameScan(x.vol, f.vol) || x.sweep && f.sweep && Math.abs(x.sweep.start - f.sweep.start) < 2e3);
    if (twin >= 0) {
      const w = this.frames[twin], cur = this.frame;
      if (w.vol !== f.vol && w.vol.liveVol && !f.vol.liveVol && !w.partial) { if (!this.frames.some(x => x.vol === f.vol)) this.pool.call(f.vol.w, 'drop', { vol: f.vol.id }); return; }
      this.loose(w); this.frames[twin] = f; if (w.vol !== f.vol) { for (const x of this.frames.filter(x => x.vol === w.vol)) { this.loose(x); this.frames.splice(this.frames.indexOf(x), 1); } this.i = this.frames.indexOf(this.frames.includes(cur) ? cur : f); } this.forget(w.vol);
    } else {
      const cur = this.frame, atEnd = this.i === this.frames.length - 1;
      this.frames.push(f); this.frames.sort((a, b) => a.t - b.t);
      while (this.frames.length > this.max) this.drop(this.frames[0]);
      if (!cur || (this.archive ? show : atEnd)) this.i = this.archive ? this.frames.indexOf(f) : this.frames.length - 1;      // on a live radar, whoever looks at the newest picture goes on with the newest one
      else this.i = Math.max(0, this.frames.indexOf(cur));
    }
    this.tell(); this.emit('frames'); this.emit('frame');
  }
  // The whole volume, for a cross-section: the newest one that is finished.
  async full(onPart) {
    let f = this.frame; if (!f) return null;
    if (f.vol.liveVol && !f.vol.ended) f = this.frames.slice(0, this.i).reverse().find(x => x.vol !== f.vol && (!x.vol.liveVol || x.vol.ended)) || f;
    const v = f.vol; while (!v.liveVol && v.got < v.size) { onPart(v.got / v.size); await this.more(v); } return f;
  }
  drop(f) {
    this.loose(f); this.frames.splice(this.frames.indexOf(f), 1); this.forget(f.vol);
  }
  uses(v) { return v === this.live || v === this.tuned || this.frames.some(x => x.vol === v); }      // tuned: retune() is at work with it
  forget(v) { if (this.uses(v)) return; v.gone = true; this.pool.call(v.w, 'drop', { vol: v.id }); }

  // What tell() has said goes along with the picture. Other messages stay.
  go(i) { if (i === this.i || !this.frames[i]) return; this.i = i; this.emit('frame'); if (this.frame.stale && this.spare) this.heal(); if (this.idle && this.text !== this.why && (!this.text || this.text === this.said)) this.tell(); }

  // From when on it is known what falls at this radar.
  get since() { const s = this.siteInfo(); return s ? since(zoneOf(s[3], s[4])) : 0; }
  setProduct(id) { if (id === this.product) return; const m = this.m; this.product = id; store.set('product', id); if (this.m !== m) this.retune(); else this.emit('frame'); }
  setTilt(e) { this.elev = e; this.retune(); }

  // Product, tilt or a setting changed: redo the frame on screen first, then the rest. A frame whose new picture does not come because the line drops goes on showing the old one (stale).
  // L: only these frames, for another try.
  async retune(L = null) {
    const gen = this.gen, tune = this.tune = (this.tune || 0) + 1, m = this.m, e = this.elev, same = this.tuning = () => gen === this.gen && tune === this.tune;
    if (!L && this.out.length) { this.older = [...(this.older || []), ...this.out.splice(0)]; this.due = !this.metered && settings.preload !== false; }
    const run = this.live, now = !L && run && !run.ended && !this.frames.some(f => f.vol !== run && sameScan(f.vol, run)) ? run : null, what = prod(this.product).name.toLowerCase(), was = this.tuned; let got = null; this.tuned = now; if (was && was !== now) this.forget(was); if (this.frames.length && !L) this.status('Loading ' + what, .2);
    // The pieces of the scan in progress are all here, so its newest picture needs no download and comes first. Until then the one before stays on the map. If the dish has not reached this
    // tilt yet, its frames go, and come back as it does: then all maps, the time and the bar go back to the scan before together.
    if (now && this.frames.some(f => f.vol !== now)) {
      const r = await this.sweep(now, m, e, { pick: 'last' }).catch(() => null); if (r && same()) { got = { t: r.start, vol: now, sweep: this.dress(r), m, e, count: r.count, partial: false }; await this.extras(got); } if (!same()) return;      // with what the other maps show of it, so that all of them change at once
      const cur = this.frame, end = this.i === this.frames.length - 1; for (const f of this.frames.filter(f => f.vol === now)) { this.loose(f); this.frames.splice(this.frames.indexOf(f), 1); } if (got) { this.frames.push(got); this.frames.sort((a, b) => a.t - b.t); while (this.frames.length > this.max) this.drop(this.frames[0]); }      // the next scan may have begun by now
      this.i = !cur || end || cur.vol === now ? this.frames.length - 1 : Math.max(0, this.frames.indexOf(cur)); this.emit('frames'); this.emit('frame'); if (got && got === this.frame) this.status('', null);
    }
    const list = L || [this.frame, ...this.frames.filter(f => f !== this.frame).reverse()].filter(f => f && f !== got);
    const one = async f => {
      const X = this.extras(f); let r = null, lost = false; try { r = await this.sweep(f.vol, m, e, f.vol.liveVol ? { pick: 'near', at: f.t } : {}); } catch { lost = true; } if (this.wanted.includes(f.m)) await X;      // another map still draws what this one has shown so far
      if (!same() || !this.frames.includes(f)) return;
      if (lost) { f.stale = true; if (f === this.frame) { this.status(`Could not load ${what}. Trying again soon`, null); this.emit('frame'); } return; }
      this.emit('free', f.sweep); f.sweep = r ? this.dress(r) : null; f.m = m; f.e = e; f.stale = false; f.partial = r ? !r.done : false; this.trim(f);
      if (f === this.frame) { this.tell(); this.emit('frame'); }
    };
    if (list.length) await one(list[0]);
    if (now && same()) { await this.takeLive(now, gen).catch(() => {}); await this.repeats(now, same); await this.fresh(now); }
    const rest = list.slice(1); if (m === 'TOP') for (const f of rest.filter(f => this.waits(f.vol))) { rest.splice(rest.indexOf(f), 1); f.stale = true; } await Promise.all(this.lanes.map(async () => { while (rest.length && same()) { const f = rest.shift(); if (this.frames.includes(f)) await one(f); } }));      // the loop has room for so many: some may have made way
    if (!L) for (const v of new Set(this.frames.map(f => f.vol).filter(v => v.liveVol && v !== now))) if (same()) await this.repeats(v, same);
    if (this.tuning === same) this.tuning = null; if (!same()) return; this.single(); this.tuned = null; if (now) this.forget(now); if (this.frame && !this.frame.stale) this.tell(); this.emit('frames');      // while the loop plays, another picture may be on the screen by now than the one that was done first
    if (this.soon === tune || this.spare && this.frame && this.frame.stale && this.frame !== list[0]) this.heal();      // somebody has pressed play meanwhile, or gone on to another scan
    if (this.due) { this.due = false; this.history(); } else this.refill();
  }
  // Why the scan on the screen is empty, if it is. Nothing is said as long as it has not been looked at for the tilt and the measurement that are chosen now.
  get why() { const f = this.frame; return !f || f.sweep || f.stale || f.m !== this.m || f.e !== this.elev ? '' : f.vol.liveVol && !f.vol.ended ? 'Not in this scan yet' : 'This scan has no ' + prod(this.product).name.toLowerCase(); }
  tell() { if (this.frame) this.status(this.said = this.why, null); }
  // A scan that came in live has a frame for each time the dish went through the lowest tilt. The higher ones come only once, so there all these frames show the same picture: one is enough. The others come back with the lowest tilt, see repeats(). An empty one goes as well if the scan has a picture: the dish was just at this tilt when it was chosen, and only one frame got what was there.
  single() {
    const cur = this.frame, twin = (x, f) => !x.stale && x.vol === f.vol && (!f.sweep || x.sweep && x.sweep.start === f.sweep.start); let c = cur;
    for (const f of this.frames.filter((f, k) => f.vol.liveVol && !f.stale && this.frames.some((x, n) => (n > k || x.sweep && !f.sweep) && twin(x, f)))) { if (f === c) c = this.frames.findLast(x => x.sweep && twin(x, f)) || this.frames.findLast(x => twin(x, f)); this.loose(f); this.frames.splice(this.frames.indexOf(f), 1); }
    if (c !== cur || this.frame !== cur) { this.i = this.frames.indexOf(c); this.emit('frame'); }
  }
  // Many radars go through the lowest tilt several times in one scan. Of a scan that came in live, all of these pictures are in the loop: here come the ones that are missing.
  async repeats(v, same) {
    const m = this.m, e = this.elev, f = this.frames.filter(f => f.vol === v).pop(), here = at => this.frames.some(x => sameScan(x.vol, v) && Math.abs(x.t - at) < 2e4 || x.vol === v && x.m === m && x.e === e && x.sweep && Math.abs(x.sweep.start - at) < 2e4); if (this.lean || !f || !f.sweep) return;
    for (const at of [...f.sweep.runs || []].reverse()) {
      if (!same()) return; if (here(at) || this.frames.length >= this.max && at < this.frames[0].t) continue;
      let r; try { r = await this.sweep(v, m, e, { pick: 'near', at }); } catch { return; }
      if (!same()) return; if (r && !here(r.start)) { const x = { t: r.start, vol: v, sweep: this.dress(r), m, e, count: r.count, partial: false }; await this.extras(x); if (!same() || here(x.t)) this.loose(x); else this.insert(x, false); }      // it may be the newest one, which then comes on the screen: with what the other maps show of it
    }
  }
  // Another try for what did not come. Not while the first one is still at it. soon: right after that one, then. Play was pressed, and scans that waited for it would wait on
  heal(soon) { if (this.tuning && this.tuning()) { if (soon) this.soon = this.tune; return; } if (navigator.onLine === false) return; const c = this.frame, L = this.frames.filter(f => f.stale && f !== c && !(this.m === 'TOP' && this.waits(f.vol))).reverse(); if (c && c.stale) L.unshift(c); if (L.length) this.retune(L); }

  // ---- the other maps of a split screen (split.js) ----
  // They show other measurements of the same scans. others: which ones. f.more: what a frame holds of them, { measurement: { s: the sweep, null if this scan has none, e: the tilt asked for } }.
  // What is not in there is on its way. Or the line dropped: then it is asked for again when the frame comes up.
  also(L) { L = [...new Set(L)]; if (L.join() === this.others.join()) return; this.others = L; this.fill(); }
  get wanted() { return this.others.filter(m => m !== this.m); }      // what the first map shows is in the frame itself
  loose(f) { this.emit('free', f.sweep); for (const m in f.more) this.emit('free', f.more[m].s); f.more = null; }
  has(f, m) { const x = f.more && f.more[m]; return !!x && x.e === this.elev && !x.old; }
  // Every frame gets what it lacks, the one on screen first.
  async fill() {
    const gen = this.gen, round = this.round = (this.round || 0) + 1, cur = this.frame, L = this.frames.filter(f => f !== cur).reverse(); if (cur) await this.extras(cur);
    await Promise.all(this.lanes.map(async () => { while (L.length && gen === this.gen && round === this.round) { const f = L.shift(); if (this.frames.includes(f)) await this.extras(f); } }));
  }
  // What this frame lacks
  async extras(f) {
    f.more = f.more || {}; await Promise.all(this.wanted.filter(m => !this.has(f, m)).map(m => this.extra(f, m)));
    this.trim(f); this.emit('more', f);
  }
  // What no map shows any more goes as soon as everything they do show is in. Until then a map keeps the measurement it had before.
  trim(f) { const all = this.wanted.every(m => this.has(f, m)); for (const m in f.more) if (all && !this.others.includes(m) || m === f.m && m === this.m) { this.emit('free', f.more[m].s); delete f.more[m]; } }
  extra(f, m) {
    const v = f.vol, live = v.liveVol, gen = this.gen, e = this.elev, k = m + e, A = f.asked = f.asked || new Map(); if (A.has(k)) return A.get(k); if (m === 'TOP' && f !== this.frame && this.waits(v)) return null;      // it is asked for again when this scan comes on screen
    const p = (async () => {
      let r; try { r = await this.sweep(v, m, e, live ? { pick: 'near', at: f.t, partial: true } : {}); } catch { return; } if (r && live && r.count < 30) r = null;
      if (gen !== this.gen || e !== this.elev || !f.more || !this.others.includes(m) || f.asked !== A) return; const was = f.more[m]; if (r && was && was.s && was.e === e && !was.old && was.s.start === r.start && was.s.count === r.count) return;      // nothing new
      if (r) { this.place(r); const at = this.frames.indexOf(f), q = !r.done && (at < 0 ? this.frames.filter(x => x.t < f.t - 2e4).pop() : this.frames[at - 1]), o = q && this.held(q, m); if (o && level(o.elev, r.elev)) mix(r, o); } if (was) this.emit('free', was.s); f.more[m] = { s: r, e }; this.emit('more', f);
    })().finally(() => A.delete(k)); A.set(k, p); return p;
  }
  held(f, m) { return f.m === m ? f.sweep : f.more && f.more[m] ? f.more[m].s : undefined; }      // measurement m of a frame. null: its scan has none. undefined: not there yet
  // The scan that is coming in right now: with every piece of it, what its frames lack of the other measurements. The dish gets to those a little later, so the newest frame asks until it is past them.
  async fresh(v) {
    const L = this.frames.filter(f => f.vol === v), last = L[L.length - 1]; if (!this.wanted.length) return;
    await Promise.all(L.map(f => { f.more = f.more || {}; return Promise.all(this.wanted.map(m => { const s = this.has(f, m) && f.more[m].s; return s && s.done && (f !== last || s.start > f.t - 5e3) ? null : this.extra(f, m); })); }));
  }
  // The same for a map: of a scan still running that has not got there yet, the scan before stands in. { s, old: it is that one }
  other(m, f = this.frame) {
    if (!f) return { s: null }; const s = this.held(f, m); if (s || !f.vol.liveVol || f.vol.ended || !f.sweep) return { s };
    for (let i = this.frames.indexOf(f) - 1; i >= 0 && f.t - this.frames[i].t < 9e5; i--) { const o = this.held(this.frames[i], m); if (o && level(o.elev, f.sweep.elev)) return { s: o, old: true }; } return { s };
  }

  // ---- live feed: pieces of the scan arrive while the dish is still turning ----
  async probe(site, n) { const k = parseList(await s3(LIVE, { prefix: `${site}/${n}/`, 'max-keys': 1 }))[0]; return k ? { n, t: keyTime(k.key.split('/').pop()) } : null; }

  async newest(site) {                                            // volume numbers go round 1-999
    const wrap = n => (n - 1 + 999) % 999 + 1; let best = null, step = 56;
    const look = async ns => { const r = await Promise.all(ns.map(n => this.probe(site, wrap(n)).catch(() => null))); for (const x of r) if (x && (!best || x.t > best.t)) best = x; };
    const last = store.get('vol.' + site, null);
    if (last && Date.now() - last.t < 6 * 36e5) { const est = Math.round((Date.now() - last.t) / 27e4); await look([last.n, last.n + (est >> 1), last.n + est - 3, last.n + est - 1, last.n + est, last.n + est + 2]); step = Math.max(4, est); }
    if (!best) { await look(Array.from({ length: 18 }, (_, i) => 1 + i * 56)); step = 56; }
    if (!best) return null;
    while (step > 1) { const s = Math.max(1, Math.ceil(step / 8)), b = best.n; await look(Array.from({ length: 8 }, (_, i) => b + (i + 1) * s)); step = best.n === b && s === 1 ? 1 : s; if (s === 1 && best.n === b) break; if (s === 1) step = 2; }
    store.set('vol.' + site, best); return best;
  }

  async follow(gen, at = null) {
    const site = this.site, ok = () => gen === this.gen;
    let quiet = 0, lost = 0, fails = 0;
    if (!at) try { at = await this.newest(site); } catch { /* fall back to finished scans */ }
    if (!ok()) return;
    if (!at || Date.now() - at.t > 40 * 6e4) return this.pollFinished(gen);
    let v = null;
    const begin = n => { if (Date.now() - this.windAt > 27e5) this.model(gen); v = { id: 'v' + ++this.seq, w: this.pool.pick(), liveVol: true, n, last: '' }; };
    begin(at.n);
    try { while (ok()) {
      if (await this.away()) return this.open(site);
      let ended = false;
      try {
        const q = { prefix: `${site}/${v.n}/`, 'max-keys': 200 }; if (v.last) q['start-after'] = v.last;
        const listed = await s3(LIVE, q); if (!ok()) return; if (lost && Date.now() - lost > 4 * 6e4) return this.open(site); if (fails > 1) this.tell(); lost = fails = 0;
        const keys = parseList(listed).filter(k => !v.t || keyTime(k.key.split('/').pop()) === v.t);
        if (!ok()) return;
        if (keys.length) {
          if (!v.t) { v.t = keyTime(keys[0].key.split('/').pop()); if (Date.now() - v.t > 40 * 6e4) keys.length = 0; }
          quiet = 0;
          let L = [...v.skip || [], ...keys], skip = [];
          const take = async L => { const pulse = { t: 0 }, got = await Promise.all(L.map(k => net(LIVE + k.key, { as: 'buffer', timeout: 25000, pulse, signal: this.ctl.signal }))); for (const b of got) if (ok()) await this.pool.call(v.w, 'add', { vol: v.id, bytes: b, chunk: true }, [b.buffer]); };
          if (this.lean && L.length) {                             // drive mode shows the lowest tilt alone. The other tilts are most of the bytes, so they stay where they are
            if (v.low === undefined) { if (!v.last && !v.head) { await take(L.slice(0, 1)); v.head = L[0].key; } if (!ok()) return; v.low = await this.pool.call(v.w, 'low', { vol: v.id }); }
            if (v.low && v.last && piece({ key: v.last }) > v.low.find((x, i) => v.low[i + 1] !== x + 1) + 1 && !this.frames.some(f => f.vol === v)) v.low = null;      // it is not where it should be: take everything
            if (v.low) { skip = L.filter(k => !v.low.includes(piece(k))); L = L.filter(k => v.low.includes(piece(k))); }
          }
          await take(L.filter(k => k.key !== v.head)); if (!ok()) return; v.skip = skip.filter(k => k.key !== v.head); v.thin = v.thin || skip.length > 0;
          if (keys.length) v.last = keys[keys.length - 1].key;
          const was = this.live; this.live = v; this.liveAt = Date.now(); if (was && was !== v) this.forget(was); await this.takeLive(v, gen); if (!ok()) return; await this.finish(v, ok); if (!ok()) return;
          { const m = this.m, e = this.elev; await this.repeats(v, () => ok() && m === this.m && e === this.elev); if (!ok()) return; }      // this scan may have been under way for minutes when the radar was chosen, or have gone on while the line was down
          await this.fresh(v); if (!ok()) return; this.emit('piece');
          ended = v.ended = /-E$/.test(v.last); if (ended) v.endAt = Date.now();
        } else quiet++;
        if (!ended && quiet >= 4) { const nx = await this.probe(site, v.n % 999 + 1).catch(() => null); if (nx && (!v.t || nx.t > v.t)) ended = true; else if (quiet > 80) return this.pollFinished(gen); }
      } catch { quiet++; lost = lost || Date.now(); if (++fails === 2 && ok() && this.frames.length) this.status('No connection. Showing the last scan received', null); }
      if (ended) { if (!v.ended && v.t) { v.ended = true; v.endAt = Date.now(); if (this.m === 'TOP') await this.takeLive(v, gen).catch(() => {}); await this.fresh(v).catch(() => {}); if (!ok()) return; } store.set('vol.' + site, { n: v.n, t: v.t }); const n = v.n % 999 + 1; this.forget(v); begin(n); await sleep(2500); } else await sleep(quiet > 6 ? 12000 : 6000);
    } } finally { if (!ok()) this.pool.call(v.w, 'drop', { vol: v.id }); }      // left while its first pieces were coming in: nobody else knows of them
  }

  async takeLive(v, gen) {
    const m = this.m, e = this.elev, r = m === 'TOP' ? await this.tops(v) : await this.pool.call(v.w, 'get', { vol: v.id, m, elev: e, opts: { pick: 'last', partial: true, all: false, unfold: settings.unfold, floor: settings.floor, wind: this.wind } });
    if (gen !== this.gen || m !== this.m || e !== this.elev || !r || r.need || r.count < 30) return;
    const at = t => Math.abs(t - r.start) < 20000, old = this.frames.find(f => f.vol === v && (at(f.t) || (f.sweep ? f.m === m && f.e === e && at(f.sweep.start) : !f.stale)));      // a frame keeps the time at which it was put in, and another tilt has another time. Or it was empty, because the dish had not been there yet
    const low = old ? this.frames.indexOf(old) - 1 : this.frames.length - 1;
    if (old && old.sweep && old.count === r.count) return;
    this.dress(r);
    if (!r.done) { const p = this.frames[low]; if (p && p.sweep && p.m === m && p.e === e) mix(r, p.sweep); }        // fresh rays over the scan before
    if (old) { const bare = !old.sweep; if (bare) old.t = r.start; this.emit('free', old.sweep); old.sweep = r; old.m = m; old.e = e; old.count = r.count; old.partial = !r.done; this.emit(old === this.frame ? 'frame' : 'frames'); if (bare && old === this.frame) this.tell(); }
    else { const f = { t: r.start, vol: v, sweep: r, m, e, count: r.count, partial: !r.done }; this.insert(f, true); }
    this.emit('live');
  }

  // A picture that was still being scanned when the line dropped or the phone went to sleep. The dish has gone on since, so by now all of it is there.
  async finish(v, ok) {
    for (const f of this.frames.filter(f => f.vol === v).slice(0, -1)) if (f.partial && f.sweep) {
      const m = this.m, e = this.elev, r = f.m === m && f.e === e && await this.sweep(v, m, e, { pick: 'near', at: f.t }).catch(() => null); if (!r || !ok() || m !== this.m || e !== this.elev || !this.frames.includes(f) || !(r.count > f.count) || Math.abs(r.start - f.t) > 2e4) continue;
      this.emit('free', f.sweep); f.sweep = this.dress(r); f.count = r.count; f.partial = false; this.emit(f === this.frame ? 'frame' : 'frames');
    }
  }

  // Waits while the app is in the background. True if that lasted long enough that the loop is stale.
  async away() { if (!asleep()) return false; const t = Date.now(), gen = this.gen; while (asleep() && gen === this.gen) await sleep(1000); return gen === this.gen && Date.now() - t > 9 * 6e4; }

  async pollFinished(gen) {                                       // when the live feed is down, take whole scans as they are filed
    for (let n = 0; gen === this.gen; n++) {
      await sleep(this.frames.length ? 45000 : 15000); if (gen !== this.gen) return; if (await this.away()) return this.open(this.site);
      try {
        const last = this.frames.length ? this.frames[this.frames.length - 1].t : 0, L = await listVolumes(this.site, Date.now() - 40 * 6e4, Date.now() + 6e5), v = L[L.length - 1];
        if (gen !== this.gen) return; if (v && !last && this.nil !== v.key + this.m + this.elev) return this.open(this.site);                  // the first try had no signal: start over
        if (v && v.t > last + 60000 && this.nil !== v.key + this.m + this.elev) await this.addVolume(v, gen, true);      // nil: this one does not have what is chosen. No need to load it again and again
        if (n % 4 === 3 && gen === this.gen) { const at = await this.newest(this.site); if (gen !== this.gen) return; if (at && Date.now() - at.t < 40 * 6e4) return this.follow(gen, at); }
      } catch { /* try again next time */ }
    }
  }
}

function mix(r, p) {
  const a = r.d, b = p.d; if (!b || a.ng !== b.ng || r.n !== p.n || a.dr !== b.dr || a.bits !== b.bits || a.scale !== b.scale) return;
  for (let k = 0; k < r.n; k++) if (!r.seen[k]) a.data.set(b.data.subarray(k * b.ng, (k + 1) * b.ng), k * a.ng);
  r.edge = true;
}

function lay(r, o) {                                              // wind r over the older wind o, which shows where r has not measured
  const { x0, y0, s, nx, ny } = r, bare = p => { const i = Math.round((p.x - x0) / s), j = Math.round((p.y - y0) / s); return i < 0 || j < 0 || i >= nx || j >= ny || !(r.q[j * nx + i] > .5); };
  r.spins = [...r.spins, ...o.spins.filter(bare)];
  for (let k = 0; k < nx * ny; k++) {
    if (o.u[k] !== o.u[k]) continue; const b = r.u[k] === r.u[k] ? (1 - r.q[k]) * o.q[k] : 0;
    if (b) { r.u[k] += (o.u[k] - r.u[k]) * b; r.v[k] += (o.v[k] - r.v[k]) * b; r.q[k] += b; r.w[k] = Math.max(r.w[k], o.w[k] * b); }
    else if (r.u[k] !== r.u[k]) { r.u[k] = o.u[k]; r.v[k] = o.v[k]; r.q[k] = o.q[k]; r.w[k] = o.w[k]; }
  }
  return r;
}
