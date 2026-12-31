// Playback: how many scans the loop has, how fast it runs and how long it rests at the end. The number next to the play button opens this.
import { $, $$, clock, settings, saveSettings, clamp, toast, radio, GB, web, store } from './util.js';
import { S, ctx, sheet, frames, item, paint } from './app.js';

const P = settings.play, MIN = 6e4, SPEED = ['Slow', 'Normal', 'Fast', 'Fastest'], REST = [0, 1, 2, 4];
// A scan of a storm takes 5 to 9 MB of memory, so the longest loop depends on how much the device has.
const [MOST, BEFORE, AFTER] = GB > 4 ? [40, 40, 20] : GB > 2 ? [30, 24, 12] : [14, 14, 6];
export const LIVE = [3, MOST], IMAGES = [4, 24], ROOM = { live: MOST, before: BEFORE, after: AFTER };      // ROOM: the longest loops. With several maps on the screen they are shorter (engine.cap, split.js)
if (settings.frames > MOST) settings.frames = MOST;              // chosen when there was one limit for all
// Milliseconds until the next picture. base: at the usual speed. end: this is the last one.
export const wait = (base, end) => end && P.hold ? P.hold * 1000 + 100 : base * ([2, 1, .55, .3][P.speed] || 1);
export const images = (usual, most = IMAGES[1]) => Math.min(most, P.pictures || usual);      // how many pictures of a national or satellite map

const past = () => S.src === 'site' && !!ctx.engine.archive, many = n => `${n} ${S.src === 'site' ? 'scan' : 'image'}${n === 1 ? '' : 's'}`;
export const count = () => S.src !== 'site' ? frames().length : past() ? ctx.engine.plan.length : ctx.engine.many, LONG = 20;
export const inWords = () => `${many(count())}, ${SPEED[P.speed].toLowerCase()} speed`;
const span = ms => { const m = Math.round(ms / MIN); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const seg = (k, L, now) => `<div class="seg" role="group">${L.map(([v, n]) => `<button data-${k}="${v}" aria-pressed="${v === now}">${n}</button>`).join('')}</div>`;
const tune = (k, n, [a, b], v) => `<div class="row"><span class="g"><span class="two"><b>${n}</b><output id="pb-${k}"></output></span><span class="tune"><button data-less="${k}" aria-label="One less">−</button><input type="range" data-n="${k}" min="${a}" max="${Math.max(a, b)}" value="${v}" aria-label="${n}"><button data-more="${k}" aria-label="One more">+</button></span></span></div>`;

// Whether a long loop is on the screen right now is noted in a small database of its own. What the settings are kept in reaches the disk only seconds later, so an app that was swiped away would look like one that had ended by itself.
const disk = typeof indexedDB === 'undefined' ? null : new Promise(ok => { try { const r = indexedDB.open('loop', 1); r.onupgradeneeded = () => r.result.createObjectStore('long'); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); } catch { ok(null); } });
const long = async v => { const d = await disk; if (!d) return false; const t = d.transaction('long', v === undefined ? 'readonly' : 'readwrite'), s = t.objectStore('long'), q = v === undefined ? s.get(1) : s.put(v, 1); if (t.commit) t.commit(); return new Promise(ok => { q.onsuccess = () => ok(q.result); q.onerror = () => ok(false); }); };
const LOCK = 'long loop', locks = navigator.locks;

export class Playback {
  constructor(engine) {
    this.E = engine; for (const k of ['frames', 'loop']) engine.addEventListener(k, () => this.tell());
    // Should a long loop be too much for the device all the same, the app ends. To not end again at every start, it then begins with the usual loops. up: a long one is on the screen right now.
    // As long as it is, the page also holds a lock: then a second window does not take it for one that has ended. The car's page is none of this, it runs beside the one on the phone.
    this.up = false; if (!radio) {
      let free = null; const set = up => { if (up === this.up) return; this.up = up; long(up); if (free) free(); free = null; if (up && locks) { const over = new Promise(ok => { free = ok; }); locks.request(LOCK, { mode: 'shared' }, () => over).catch(() => {}); } }, mark = () => set(!document.hidden && engine.frames.length * (1 + engine.others.length / 2) > LONG);
      this.first = this.ended(); engine.addEventListener('frames', mark); document.addEventListener('visibilitychange', mark); addEventListener('pagehide', () => set(false));
    }
    addEventListener('online', () => { if (this.bad && S.src === 'site') this.apply(); });
  }
  async ended() {
    if (!await long() || locks && (await locks.query()).held.some(l => l.name === LOCK)) return; if (!this.up) long(false);
    if (web) { const was = store.get('ended', 0); store.set('ended', Date.now()); if (Date.now() - was > 9e5) return; }      // a browser is also ended with the computer. Only the second time within a quarter of an hour it is the loop
    settings.frames = Math.min(settings.frames, 8); P.before = P.after = null; if (ctx.split) ctx.split.set(1); else settings.split.n = 1; saveSettings(); if (this.E.frames.length) this.E.resize(!this.E.metered); paint(); setTimeout(() => toast('The app ended while a long loop was open. Loops have their usual length again', 7000), 2500);
  }

  open() {
    const b = sheet('Playback', '<div id="pb"></div>'); this.load();
    b.onclick = e => {
      const t = e.target.closest('button'), d = t && t.dataset; if (!d) return;
      if (d.speed) P.speed = +d.speed; if (d.rest) P.hold = +d.rest; if (d.speed || d.rest) { saveSettings(); $$(d.speed ? '[data-speed]' : '[data-rest]', b).forEach(x => x.setAttribute('aria-pressed', x === t)); }
      const k = d.less || d.more; if (k) { const i = $(`[data-n=${k}]`, b); i.value = +i.value + (d.more ? 1 : -1); this.tell(); clearTimeout(this.soon); this.soon = setTimeout(() => this.set(), 500); }      // several taps are one change
      if (d.to) { $('[data-n=live], [data-n=images]', b).value = d.to; this.set(); } if ('usual' in d) { P.before = P.after = null; this.apply(); this.fill(); }
    };
    b.oninput = () => this.tell(); b.onchange = () => this.set();
  }

  // What the page is about: one radar at a time of its own, or a kind of picture. Which scans there are comes from the archive, for the times and the ends of the sliders.
  get about() { return [S.src, S.src === 'site' ? this.E.gen : ''].join(); }
  load() {
    const E = this.E, k = this.on = this.about; this.L = this.C = null; this.fill(); if (S.src !== 'site') return;
    E.scans().then(L => { if (!$('#pb') || k !== this.about || !L.length) return; this.L = L; if (past()) this.C = E.cut(L); this.fill(); if (this.bad) this.apply(); }, () => {      // no connection: once more in a while, as long as the page is open
      const p = $('#pb-look'); if (p) p.textContent = 'The list of scans did not load. Trying again'; clearTimeout(this.later); this.later = setTimeout(() => k === this.about && !this.L && $('#pb') && $('#sheet').classList.contains('on') && this.load(), 5000); });
  }

  // What the sliders say: the number of scans of a live radar or of images, or those before and after the time of a past storm.
  get now() { const v = k => { const i = $(`#pb [data-n=${k}]`); return i ? +i.value : null; }; return { live: v('live'), images: v('images'), before: v('before'), after: v('after') }; }

  fill() {
    const C = this.C, E = this.E, K = E.cap || ROOM, most = k => Math.max(K[k], C ? C.usual[k === 'before' ? 0 : 1] : 0), src = S.src, it = src === 'national' || src === 'satellite' ? item() : null, can = it && it.many, quick = src === 'site' ? [...new Set([6, 12, 20, 30, 40].map(n => Math.min(n, K.live)))] : [6, 12, 18, 24].filter(n => n <= can);
    $('#pb').innerHTML = `<p class="tor-top" style="margin-bottom:2px"><b id="pb-n"></b><span id="pb-t"></span></p><p class="mute small" id="pb-s" role="status" style="min-height:20px"></p>`
      + (past() ? C ? tune('before', `Before ${clock(this.L[C.near].t)}`, [0, Math.min(most('before'), C.near)], C.now[0]) + tune('after', `After ${clock(this.L[C.near].t)}`, [0, Math.min(most('after'), this.L.length - 1 - C.near)], C.now[1]) + `<div class="btns" id="pb-u"><button class="btn alt" data-usual>The storm and the hour before it</button></div>` : '<p class="mute" id="pb-look">Looking up which scans there are</p>'
        : src === 'site' ? tune('live', 'Scans in the loop', [LIVE[0], K.live], E.many) + seg('to', quick.map(n => [n, n]), E.many) : can > 1 ? tune('images', 'Images in the loop', [IMAGES[0], can], clamp(frames().length, IMAGES[0], can)) + seg('to', quick.map(n => [n, n]), frames().length) : '')
      + (src === 'site' && E.cap ? '<p class="mute small" style="padding-top:12px">The longest loops only fit when there is one map on the screen.</p>' : '')
      + `<h3 class="h">Speed</h3>${seg('speed', SPEED.map((n, i) => [i, n]), P.speed)}<h3 class="h">Pause at the end</h3>${seg('rest', REST.map(s => [s, s ? s + ' s' : 'None']), P.hold)}`;
    this.tell();
  }

  // When a live loop of n scans begins. The radar repeats its lowest tilt within a scan and each repeat counts here, so what is loaded says it best. The list of scans helps with the rest.
  since(n) {
    const F = frames(), L = this.L, k = F.length - n; if (k >= 0 && F.length) return F[k].t; if (!L) return 0;
    const old = F.length ? L.filter(v => v.t < F[0].t - 6e4 && v.key !== F[0].vol.key).length : L.length; return old ? L[Math.max(0, old + k)].t : F.length ? F[0].t : 0;
  }

  // The numbers and times that go with the sliders, also while one of them is being moved.
  tell() {
    if (!$('#pb-n') || !$('#sheet').classList.contains('on')) return; if (this.on !== this.about) return this.load(); const E = this.E, L = this.L, C = this.C, q = this.now, F = frames(), site = S.src === 'site'; let n = count(), a = 0, z = 0;
    if (past()) { if (C && q.before !== null) { n = q.before + q.after + 1; a = L[C.near - q.before].t; z = L[C.near + q.after].t; $('#pb-before').textContent = `${many(q.before)}`; $('#pb-after').textContent = `${many(q.after)}`; $('#pb-u').hidden = q.before === C.usual[0] && q.after === C.usual[1]; } }
    else if (site) { n = q.live; $('#pb-live').textContent = many(n); a = this.since(n); }
    else { if (q.images !== null) { n = q.images; $('#pb-images').textContent = many(n); } if (F.length > 1 && !F[0].est) { a = F[0].t; z = F[F.length - 1].t; } }
    $$('#pb [data-to]').forEach(x => x.setAttribute('aria-pressed', +x.dataset.to === n)); const far = z - a > 20 * 36e5;
    $('#pb-n').textContent = many(n); $('#pb-t').innerHTML = !a ? '' : z ? `${clock(a, far ? 'day' : 'hm')} to ${clock(z, far ? 'day' : 'hm')}<small>${span(z - a)}</small>` : `The last ${span(Date.now() - a)}<small>From ${clock(a)} to now</small>`;
    const has = F.filter(f => !f.stale).length, lack = n === count() && !E.loading && !(E.older && E.older.length) ? 0 : Math.max(0, Math.min(n, L ? L.length : n) - has), got = F.map(f => f.vol && !f.vol.own && (E.heavy && E.bulky(f.vol) ? f.vol.size : f.vol.got) || 0).filter(Boolean), mb = got.length ? got.reduce((x, y) => x + y, 0) / got.length / 1e6 : 0, size = mb ? `about ${Math.max(1, Math.round(lack * mb))} MB` : '';      // lack: scans without the chosen tilt are left out of the loop, so there may be fewer than chosen, and none on its way. size: by what the scans so far have cost
    $('#pb-s').textContent = !site ? '' : !lack ? 'All loaded' : E.metered && !S.playing ? `${lack} more to load${size ? ', ' + size : ''}. On mobile data they load when you press play` : `${E.loading ? 'Loading' : 'To load:'} ${lack} more${size ? ', ' + size : ''}`;
  }

  set() {
    clearTimeout(this.soon); if (!$('#pb')) return; const q = this.now, C = this.C;
    if (q.live !== null) { if (q.live === this.E.many && !this.bad) return; settings.frames = q.live; } else if (q.images !== null) { if (q.images === frames().length) return; P.pictures = q.images; }
    else if (q.before !== null) { if (q.before === C.now[0] && q.after === C.now[1] && !this.bad) return; this.E.whole = false; P.before = q.before === C.usual[0] ? null : q.before; P.after = q.after === C.usual[1] ? null : q.after; } else return;
    this.apply();
  }
  apply() {
    saveSettings(); const E = this.E, q = this.now, more = S.src === 'site' && (past() ? P.before === null && P.after === null || q.before + q.after + 1 > E.plan.length : settings.frames > E.frames.length);
    if (S.src !== 'site') ctx.raster.load(item()).then(() => this.tell()); else { if (this.C) this.C = E.cut(this.L); E.resize(S.playing || !E.metered).then(ok => { this.bad = ok === false && more; if (this.bad) toast('The list of scans did not load. Check the connection and try again'); }); } paint(); this.tell();
  }
}
