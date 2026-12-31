// Drive mode: one calm screen for the road. The map follows the car, the nearest radar comes by itself, and a card says in big letters, and out loud, what matters.
// With another app in front, a map app above all, the phone makes the whole page a window as small as a hand (mini): just the map and one line.
// The storm radio, which Android Auto shows as an audio app, runs the same page without the card and the buttons and takes its picture and its words from it (mode 'art').
// The storm map, a small app of its own, puts the page on the whole screen of the car (mode 'map'). The buttons there are Android Auto's, and it passes on what fingers do.
import { $, store, settings, clock, ago, toast, sleep, say, safe } from './util.js';
import { inverse, dest, MI, RAD } from './geo.js';
import { S, ctx, sheet, closeSheet, tab, play, goTo, setSite, setSource, overlay, paint, syncNative, cells, here, afar, eyes } from './app.js';
import { sample } from './radarlayer.js';
import * as ov from './overlays.js';
import { look, card, brief, words, none, moving, Voice } from './drivelogic.js';
import { Way } from './guide.js';
import { addStreets } from './mapstyle.js';
import { find, plain } from './forecast.js';
import { lookUp, parted } from './places.js';

const auto = window.HookDrive || null;                             // the Android side: the voice, a screen that stays on, the storm radio
const STEPS = [10, 24, 60, 140, 250, 500], ROUND = [[2, 4], [5, 10], [10, 25], [25, 50], [50, 100], [100, 200]], LAST = STEPS.length - 2, wide = z => STEPS[z + 1], circles = z => ROUND[z + 1], MIN = 6e4;      // miles across the map, and the circles around the car. Counted from 24 miles on: the closer one, -1, is only for the map in the car
const REACH = 23e4, ON = { phone: 'Drive mode', art: 'Storm radio', map: 'The storm map' };      // how far one radar sees, in meters, and what each of the three calls itself
const ask = (f, ...a) => { try { return auto && auto[f] ? auto[f](...a) : undefined; } catch { return undefined; } };
export const info = () => { try { return JSON.parse(ask('info') || 'null'); } catch { return null; } };

export class Drive {
  constructor() {
    this.set = { voice: true, zoom: 1 }; this.edge = { top: 0, right: 0, bottom: 0, left: 0 }; this.way = new Way(this); this.until = 0; this.pace = 14; this.down = new Map(); const m = ctx.map;      // pace: how much faster than life the practice drive runs
    $('#drive').onclick = e => { const b = e.target.closest('[data-d]'); if (b) this.press(b.dataset.d); };
    for (const k of ['dragstart', 'zoomstart']) m.on(k, e => { if (S.drive && e.originalEvent) this.free = Date.now() + 12e3; });      // somebody looks around: leave the map alone for a moment
    addEventListener('resize', () => { if (!S.drive) return; this.shrink(); this.fit(); for (const ms of [300, 1200]) setTimeout(() => this.shrink(), ms); });      // the phone may say a little later that this is the small window
    document.addEventListener('visibilitychange', () => { clearTimeout(this.leaving); if (S.drive !== 'phone') return; if (this.demo) { if (document.hidden) this.leaving = setTimeout(() => document.hidden && this.demo && this.stop(), 2500); return; } if (!document.hidden && this.deny) this.seek(); if (document.hidden) this.leaving = setTimeout(() => this.rest(), 2500); else if (this.resting) { this.resting = false; this.anew(); this.way.tick(); this.think(); } });
  }
  // Another app is in front, or the screen is off. Android sends no positions then, so this says that it stops, and starts over on the way back.
  rest() { if (S.drive !== 'phone' || !document.hidden) return; this.resting = true; const i = info(); if (!i || !i.talks) this.say(this.way.on ? 'Directions and warnings are paused.' + say('To hear both in the background, start the storm radio.', '').replace(/^(?=.)/, ' ') : 'Drive mode is paused.' + say('For warnings in the background, use the storm radio.', '').replace(/^(?=.)/, ' '), 1); }
  anew() { this.voice = new Voice(); this.opened = this.short = this.deaf = this.gone = this.sought = this.found = this.sharp = this.hazy = this.told = this.lacks = this.thinly = 0; this.began = this.woke = this.beaten = Date.now(); this.trail = []; this.v = 0; this.facts = []; if (this.pos && Date.now() - this.pos.t > 3e4) this.pos = { ...this.pos, old: true }; }

  start(mode = 'phone') {
    if (S.drive) return; const E = ctx.engine; closeSheet(); if (S.deep) ctx.deep.stop(); if (S.choosing) ctx.deep.leave(); play(false);
    this.was = { tab: S.tab, src: S.src, site: E.archive && S.before ? S.before.site : E.site, center: ctx.map.getCenter(), zoom: ctx.map.getZoom(), product: E.product, elev: E.elev }; this.k = mode === 'map' ? 1.5 : 1.25; this.mini = false; this.key = mode === 'phone' ? 'drive' : 'drive-' + mode; this.set = { voice: true, zoom: 1, ...store.get(this.key, {}) }; this.fresh();
    this.was.radar = S.radar; if (S.tab !== 'radar') tab('radar'); this.was.near = here(); S.drive = mode; ctx.split.sync(true);      // near: the radar tab's own view, whatever tab this was started from
    if (S.src !== 'site') setSource('site'); document.body.classList.add('drive', 'drive-' + mode); $('#drive').hidden = false; if (mode === 'map') $('#d-turn').after($('#d-trip')); else $('#d-bar').prepend($('#d-trip')); E.lean = true; this.sizes();
    if (E.product !== 'REF') { E.setProduct('REF'); store.set('product', this.was.product); } if (E.elev !== null) E.setTilt(null); if (E.archive) setSite(this.was.site, { fly: false }); goTo(E.frames.length - 1);
    if (window.ResizeObserver && !this.eye) { this.eye = new ResizeObserver(() => $('#drive').style.setProperty('--bar', $('#d-bar').offsetHeight + 'px')); this.eye.observe($('#d-bar')); }      // with large text the bar grows, and what stands above it moves up
    clearInterval(this.beat); this.beat = setInterval(() => this.tick(), 1000);      // before what follows: the warnings are told even if some of that fails
    for (const f of [() => ctx.flow.sync(), () => ask('awake', true), () => this.buttons(), overlay, () => this.home(), () => this.demo || this.way.load(), () => this.fit(), () => this.show(), () => this.watch(), () => ctx.alerts.refresh(), cells]) safe(f);
  }
  // With directions on, the button for the map goes from the street to the whole route. What was chosen without them stays as it was.
  get z() { const v = this.way.view; return this.way.on && eyes() && typeof v === 'number' ? v : this.set.zoom; }
  changed() { if (!S.drive) return; this.buttons(); this.show(); this.thought = 0; if (eyes()) this.follow(true); }      // a new route, or none any more
  // to: { n, lat, lon }, or { q } from the car, with the words somebody has spoken.
  async toward(to) {
    if (this.demo) this.live(); const W = this.way, mine = ++W.choice; if (!to.q) return W.start(to); const q = to.q.trim(), [name, st] = parted(q), key = s => plain(s).replace(/[,\s]+/g, ' ').trim(), asked = [key(q), st && key(`${name} ${st}`)], same = n => asked.includes(key(n)) || asked.includes(key(n.replace(/, [A-Z]{2}$/, ''))), p = [...store.get('ways', []), ...ctx.places].find(p => isFinite(p.lat) && isFinite(p.lon) && same(p.n)); if (p) return W.start(p);
    if (/^(my )?(home|house|work|office)$/i.test(q)) return this.tell(`${/^my /i.test(q) ? 'Your ' + q.slice(3) : q[0].toUpperCase() + q.slice(1)} is not known yet. Choose the place on the phone.`); const near = t => !!ctx.me && inverse(ctx.me.lat, ctx.me.lon, ctx.towns[t.i][3], ctx.towns[t.i][2]).d < 24e4;
    const T = find(q).filter(t => same(`${t.n}, ${t.s}`)), t = T.find(near) || T[0]; let spare = null, big = false;      // a town only by its whole name: Love's is not Loves Park. And of several the one nearby: Abilene is also in Texas
    if (t) { const [n, s, lon, lat, people] = ctx.towns[t.i]; spare = { n: `${n}, ${s}`, lat, lon }; if (st === s || near(t)) return W.start(spare); big = people > 2e4; }      // one far away, said without its state, may also be a shop around the corner or a village too small for the list: Perkins, OK and St. George, UT
    this.tell(`Looking for ${q}.`);
    let L = null; try { const s = lookUp(q.replace(/^the /i, ''), ctx.me); L = await (big ? Promise.race([s, sleep(5000)]) : s); } catch { /* said below */ } if (!S.drive || W.choice !== mine) return;      // something else was chosen in the meantime, or the directions were ended
    const place = L && (big ? L.find(p => p.town && p.d !== null && p.d < 24e4 && same(p.n)) : L[0]) || spare; if (place) W.start(place); else this.tell(L ? `Nothing was found for ${q}.` : 'The address search does not answer right now. Towns work without it.');
  }
  tell(t) { this.say(t, 1); if (S.drive === 'map') toast(t, 5000); }      // an answer to something that was asked in the car, also for those who have switched the voice off
  fresh() { this.anew(); this.free = this.thought = this.asked = 0; this.pos = this.at = this.course = null; this.resting = this.deny = false; this.down.clear(); }
  stop(talk) {                                                     // talk: let the last words out
    if (!S.drive) return; if (this.way.on) { const i = info() || {}; if (S.drive === 'phone' && (!i.radio || this.lent && !i.car)) this.way.end(true); else this.way.leave(); } clearInterval(this.beat); clearInterval(this.clockwork); if (this.id !== undefined) navigator.geolocation.clearWatch(this.id); this.id = undefined; if (!talk) { ask('hush'); if (window.speechSynthesis) speechSynthesis.cancel(); } ask('awake', false); if (this.lent) { const i = info() || {}; if (i.radio && !i.car) ask('open', 'radio-off'); } this.lent = false;
    if (S.src !== 'site') afar(false); const w = this.was, E = ctx.engine, demo = this.demo; this.demo = null; document.body.classList.remove('drive', 'drive-mini', 'drive-' + S.drive); this.mini = false; S.drive = null; this.sizes(); $('#drive').hidden = true; E.lean = false;
    const s = $('#map').style; s.width = s.height = s.transform = ''; ctx.map.setPixelRatio(Math.min(devicePixelRatio || 1, 2.5)); ctx.map.resize(); ctx.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); ctx.map.setBearing(0);
    ov.put(ctx.map, 'me', ctx.me ? [ov.pt(ctx.me.lon, ctx.me.lat, {})] : []); const q = E.siteInfo(); if (q) ov.setRings(ctx.map, q[3], q[4]);
    if (E.product !== w.product) E.setProduct(w.product); if (w.elev !== null) E.setTilt(w.elev); if (demo || E.archive || navigator.onLine !== false && E.frames.some(f => f.vol.thin)) setSite(demo ? w.site : E.site, { fly: false }); else { store.set('site', E.site); if (!E.metered && settings.preload !== false) E.history(); cells(); }      // thin: scans of which only the lowest tilt was fetched
    ctx.map.jumpTo({ center: demo || !this.pos || !ctx.me ? w.near.center : [ctx.me.lon, ctx.me.lat], zoom: w.near.zoom }); if (w.src !== 'site' && w.tab === 'radar') setSource(w.src); if (w.tab !== 'radar') { S.radar = w.radar; tab(w.tab); } ctx.split.sync(true); overlay(); ctx.flow.sync(); paint(); if (!demo) syncNative();
  }

  /* ---------- where the car is ---------- */
  watch() {
    if (S.drive !== 'phone' && auto) return ask('fixes', true);      // for the storm radio the Android side sends them, see fix()
    if (!navigator.geolocation) { this.deny = true; return; } if (this.id !== undefined) navigator.geolocation.clearWatch(this.id);
    this.id = navigator.geolocation.watchPosition(p => this.fix({ lat: p.coords.latitude, lon: p.coords.longitude, t: Date.now(), mps: p.coords.speed, az: p.coords.heading, acc: p.coords.accuracy }), e => { if (e.code === 1) { this.deny = true; this.show(); } }, { enableHighAccuracy: true, maximumAge: 1500, timeout: 20000 });
  }
  seek() { this.deny = false; this.tried = Date.now(); this.watch(); this.show(); }      // once refused, a watch stays silent, even when the location is allowed later
  fix(p) {
    if (!S.drive || this.demo && !p.demo) return; this.deny = false; if (!p.old && !this.found) this.found = Date.now(); const last = this.trail[this.trail.length - 1];
    if (!p.old) { if (last && p.acc > 2500 && p.t - last.t < 6e4) return; if (last && p.t - last.t > 9e4) this.trail = []; this.trail.push(p); while (p.t - this.trail[0].t > 18e4) this.trail.shift(); }      // a guess by cell tower is worse than the last good fix
    this.pos = p; if (p.acc < 1500) this.sharp = Date.now(); Object.assign(this, moving(this.trail)); if (this.course !== null) this.head = this.course;
    if (!p.old && !p.demo && (!ctx.me || inverse(ctx.me.lat, ctx.me.lon, p.lat, p.lon).d > 2500)) { const first = !ctx.me; ctx.me = { lat: +p.lat.toFixed(4), lon: +p.lon.toFixed(4) }; store.set('me', ctx.me); if (first || !ctx.alerts.around(p) || Date.now() - (this.asked || 0) > 6e4) { this.asked = Date.now(); syncNative(); ctx.alerts.refresh(); } }
    this.way.fix(p); this.follow(); this.nearest(); if (!p.demo && Date.now() - (this.thought || 0) > 2500) this.think();
  }
  home() { if (ctx.me) return this.fix({ ...ctx.me, t: Date.now(), mps: 0, az: null, acc: 5000, old: true }); ov.put(ctx.map, 'me', []); ov.setRings(ctx.map, 0, 0, []); }      // until the first fix comes, the place the app knows, if any
  noPlace(off) { this.deny = true; this.off = off === true; this.show(); }      // from the storm radio. off: location is switched off on the whole phone
  // Not found yet, or lost on the way. A parked car may send nothing new.
  lost() { const p = this.pos; return this.demo ? '' : !p || p.old ? 'no' : Date.now() - p.t > (this.v > 3 ? 2 : 5) * MIN ? 'old' : ''; }
  // Nothing but guesses that are wrong by a mile or two.
  vague() { const p = this.pos; return !this.demo && !!p && !p.old && !(p.acc < 1500) && Date.now() - Math.max(this.sharp, this.began) > (this.barred() ? 5e3 : 2 * MIN); }
  barred() { const t = Date.now(); if (!(t - this.looked < 5000)) { this.looked = t; this.bar = !!(info() || {}).rough; } return this.bar; }      // the phone may tell this app only its approximate place. If not, it is still looking for the satellites
  // The nearest radar that works. A little loyal to the one on screen, so that it does not change back and forth.
  nearest() {
    if (this.demo) return; const p = this.pos, E = ctx.engine, now = Date.now(), D = s => inverse(p.lat, p.lon, s[3], s[4]).d, ok = s => !(this.down.get(s[0]) > now), cur = E.siteInfo(); let best = null, d = 1e12;
    for (const s of ctx.sites) if (!/^K(LIX|JAN)$/.test(s[0]) && ok(s)) { const x = D(s); if (x < d) { d = x; best = s; } }
    if (best && best[0] !== E.site && (!cur || !ok(cur) || d < D(cur) * .75 || D(cur) > 23e4)) { this.since = now; setSite(best[0], { fly: false, stay: true }); this.follow(true); }
  }
  // A radar that sends nothing new for a while is off for repair. The next one takes over, as long as the line itself is fine.
  sick() {
    const E = ctx.engine, f = E.frames[E.frames.length - 1], now = Date.now(), line = now - ctx.alerts.at < 2 * MIN; if (!line || E.gen !== this.gen) { this.gen = E.gen; this.cut = now; }      // after a dead zone everything starts over, and so does the patience
    if (this.demo || !line || now - Math.max(this.began, this.since || 0, this.cut || 0) < (f || E.mute ? 45e3 : 4 * MIN)) return;      // no scan yet: more likely a slow line than a silent radar, and starting over would not help
    if (!f || now - (f.sweep ? f.sweep.end : f.t) > 25 * MIN) { this.down.set(E.site, now + 20 * MIN); this.nearest(); }
  }

  /* ---------- the map ---------- */
  // What the card and the buttons leave free of the map.
  room() {
    const k = this.k, q = this.edge; if (S.drive === 'art') return { top: 0, right: 0, bottom: 0, left: 0 }; const a = $('#d-top').getBoundingClientRect();
    if (S.drive === 'map') { const side = innerWidth > innerHeight, on = a.height > 9; return { top: (on && !side ? a.bottom : q.top) / k, right: q.right / k, bottom: q.bottom / k, left: (on && side ? a.right : q.left) / k }; }
    if (this.mini) return { top: a.bottom / k, right: 0, bottom: 0, left: 0 }; const b = $('#d-bar').getBoundingClientRect(), wide = innerWidth > innerHeight && innerWidth >= 560; return wide ? { top: 0, right: 0, bottom: 0, left: Math.max(a.right, b.right) / k } : { top: a.bottom / k, right: 0, bottom: (innerHeight - b.top) / k, left: 0 };
  }
  // Where the map can be seen at all. The land beside the card counts too: without radar it would look as if nothing were going on there.
  open() { const k = this.k, q = this.edge; return S.drive === 'map' ? { top: q.top / k, right: q.right / k, bottom: q.bottom / k, left: q.left / k } : S.drive === 'phone' && !this.mini && innerWidth > innerHeight ? { top: 0, right: 0, bottom: 0, left: 0 } : this.room(); }
  // In a car the screen is further away than in the hand, so the whole map is drawn a quarter larger.
  fit() { const s = $('#map').style, k = this.k; s.width = 100 / k + '%'; s.height = 100 / k + '%'; s.transform = `scale(${k})`; ctx.map.resize(); ctx.map.setPixelRatio(Math.min(devicePixelRatio || 1, 2.5) * k); this.at = null; this.follow(true); }
  // From far out the arrow would hide the storm it is about, so it gets smaller there. And on the car's screens and in the small window, more towns fit in than on the phone, which without this showed none at 500 miles.
  sizes() { const m = ctx.map, on = S.drive, few = !on || on === 'phone' && !this.mini; m.setLayoutProperty('me-i', 'icon-size', !on ? 1 : this.mini ? .6 : ['interpolate', ['linear'], ['zoom'], 4, .55, 6.5, 1]); m.setFilter('town', ['<=', ['get', 'z'], ['+', ['zoom'], few ? .35 : 1.35]]); }
  shrink() { const on = S.drive === 'phone' && ask('small') === true; if (!S.drive || on === this.mini) return; this.mini = on; this.k = on ? 1 : 1.25; this.sizes(); if (on) closeSheet(); document.body.classList.toggle('drive-mini', on); this.show(); this.fit(); }
  mark() { const p = this.pos; if (p) ov.put(ctx.map, 'me', [ov.pt(p.lon, p.lat, this.course !== null && this.course !== undefined ? { i: 'car', r: this.head } : { i: 'me' })]); }
  follow(now, smooth) {
    const p = this.pos, m = ctx.map; if (!p) return; if (this.way.close) return this.way.follow(now); const key = [p.lat.toFixed(4), p.lon.toFixed(4), Math.round((this.head || 0) / 4), this.z].join(); if (!now && key === this.at) return; this.at = key;
    this.mark(); if (Date.now() < this.free && !now) return; if (now) this.free = 0;
    const r = this.room(), w = Math.min(innerWidth / this.k - r.left - r.right, innerHeight / this.k - r.top - r.bottom), zoom = Math.log2(78271.517 * Math.cos(p.lat * RAD) * Math.max(120, w) / (wide(this.z) * MI)), c = m.getCenter(), px = m.project([p.lon, p.lat]), mid = { x: (r.left + innerWidth / this.k - r.right) / 2, y: (r.top + innerHeight / this.k - r.bottom) / 2 };
    ov.setRings(m, p.lat, p.lon, circles(this.z)); if (!now && Math.hypot(px.x - mid.x, px.y - mid.y) < 1.5 && Math.abs(zoom - m.getZoom()) < .02 && c) return;      // not even a pixel
    m[smooth ? 'easeTo' : 'jumpTo']({ center: [p.lon, p.lat], zoom, bearing: 0, padding: r, ...(smooth ? { duration: 350 } : {}) }); if (now) { clearTimeout(this.soon); this.soon = setTimeout(() => this.reach(), smooth ? 380 : 0); }
  }
  // One radar sees 143 miles around itself. Where that leaves a good part of the map empty, the national picture takes over. It goes when the radar fills the map again. This also holds where somebody has moved the map to.
  reach() {
    if (!S.drive || !this.pos) return; const E = ctx.engine, q = E.siteInfo(), m = ctx.map, r = this.open(), W = innerWidth / this.k - r.left - r.right, H = innerHeight / this.k - r.top - r.bottom, far = S.src === 'national', D = this.demo; if (!q) return; let n = 0;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) { const p = m.unproject([r.left + W * (i + .5) / 6, r.top + H * (j + .5) / 6]); if (inverse(q[3], q[4], p.lat, p.lng).d < REACH) n++; }
    if (!E.frames.some(f => f.sweep) && (far || Date.now() - Math.max(this.began, this.since || 0) > 2e4)) n = 0;      // this radar sends nothing, or nothing yet
    if (far ? n < 33 : n > 26) return; this.whole = 0; afar(!far, D && [D.from - 5 * MIN, D.to, () => D.t || D.from]); this.age();
  }
  // A newer national picture comes every five minutes, two or three minutes late. mend: it is time to ask again for what did not come.
  renew(mend) { const R = ctx.raster, it = R.it || R.want, f = R.frames[R.frames.length - 1], t = Date.now(); if (!it) return; if (R.fail ? mend : !it.past && f && t - f.t > 6.5 * MIN && t - R.loadedAt > MIN) R.load(it); else if (mend) R.mend(); }
  // Fingers on the car's screen, in pixels of that screen. The map stays where they leave it for half a minute.
  finger(k, x, y, f) {
    if (!S.drive || !this.pos) return; const m = ctx.map, u = (devicePixelRatio || 1) * this.k; this.way.halt(); if (this.way.close) this.way.glue(null); if (!(Date.now() < this.free)) this.mark(); this.free = Date.now() + 3e4; this.at = null;
    if (k === 'drag') m.panBy([x / u, y / u], { duration: 0 }); if (k === 'fling') m.panBy([-x / u * .2, -y / u * .2], { duration: 400 });
    if (k === 'scale' && f > 0) m.easeTo({ zoom: m.getZoom() + Math.log2(f), ...(x >= 0 && y >= 0 ? { around: m.unproject([x / u, y / u]) } : {}), duration: Math.abs(Math.log2(f)) > .6 ? 300 : 0 });
  }
  // The edges of the car's screen that Android Auto may cover with its buttons, in pixels of that screen.
  inset(top, right, bottom, left) { const u = devicePixelRatio || 1, s = document.body.style; this.edge = { top: top / u, right: right / u, bottom: bottom / u, left: left / u }; for (const k in this.edge) s.setProperty('--e-' + k, this.edge[k] + 'px'); if (S.drive) { this.show(); this.follow(true); } }
  // How many miles the map shows right now, whoever has moved it.
  across() { const m = ctx.map, r = this.room(), w = Math.min(innerWidth / this.k - r.left - r.right, innerHeight / this.k - r.top - r.bottom); return Math.max(120, w) * 78271.517 * Math.cos(m.getCenter().lat * RAD) / 2 ** m.getZoom() / MI; }
  // In the car: a step closer or further out, from whatever is on the screen. With directions on, the closest one is the street.
  step(closer) {
    const W = this.way, m = ctx.map; if (Date.now() < this.free) { this.free = Date.now() + 3e4; return m.easeTo({ zoom: m.getZoom() + (closer ? 1 : -1), duration: 250 }); }
    const a = this.across(), i = closer ? STEPS.findLastIndex(w => w < a * .9) : STEPS.findIndex(w => w > a * 1.1), n = i >= 0 ? i - 1 : closer ? -1 : LAST; if (W.on) W.view = i < 0 && closer ? 'street' : n; else this.set.zoom = n;
    if (!W.close) W.glue(null); this.follow(true, !W.close); this.show(); store.set(this.key, this.set);
  }
  // In the car: the big picture, 500 miles, and with the same button back to what was there before.
  far() {
    const W = this.way, v = W.on ? W.view : this.set.zoom, back = v === LAST && !(Date.now() < this.free && this.across() < 400), n = back ? this.near ?? 1 : LAST; if (v !== LAST) this.near = v;
    if (W.on) W.view = n; else this.set.zoom = typeof n === 'number' ? n : 1; this.free = 0; if (!W.close) W.glue(null); this.follow(true, !W.close); this.show(); store.set(this.key, this.set);
  }

  /* ---------- what matters ---------- */
  now() { return this.demo ? this.demo.t : Date.now(); }
  echo() {
    const E = ctx.engine, f = E.frame, s = f && f.sweep, q = E.siteInfo(); if (!s || E.drawn !== 'REF' || !q) return null;
    return { age: Math.max(0, (this.now() - s.end) / 1000), at: (la, lo) => { const { d, az } = inverse(q[3], q[4], la, lo); return d > 23e4 ? null : sample(s, 'REF', d, az).v; } };
  }
  // When all warnings for this place were last known: the severe ones of the whole country, and those for its county. 0: never.
  asOf() { const A = ctx.alerts, s = this.pos && A.around(this.pos); return s ? Math.min(A.at, s.t, this.fault || 1 / 0) : 0; }
  // Something is missing that the card must not hide.
  trouble() { const A = ctx.alerts, at = this.asOf(); if (this.demo) return ''; if (this.fault) return 'Warnings cannot be checked'; if (this.lost() === 'old') return `No position since ${clock(this.pos.t)}`; if (!at) return !A.at ? A.err ? 'Warnings are not loading' : 'Getting the warnings' : A.blind ? 'Not all warnings are loading' : 'Getting the warnings'; return Date.now() - at > 5 * MIN ? `Warnings are from ${clock(at)}` : this.vague() ? 'Your position is only approximate' : ''; }
  // The Weather Service's server is down and the second source stands in: the warnings are all there, but a new watch would not be.
  thin() { const A = ctx.alerts; return !this.demo && A.spare > 0 && A.blind && Date.now() - A.nws > 2.5 * MIN; }
  astray() { return this.lost() === 'old' && this.v > 3 && Date.now() - this.pos.t > 10 * MIN; }      // where the car was then says nothing any more
  think(mine) {                                                   // mine: the practice drive has its own clock, and only that one counts there. A new scan on screen comes with the warnings of its own time
    if (!S.drive || !this.pos || this.resting) return; if (this.demo && !mine) return this.demo.t ? undefined : this.show(); if (this.astray()) { this.facts = []; this.thought = Date.now(); return this.show(); } this.thought = Date.now(); const A = ctx.alerts, past = !!ctx.engine.archive, still = !!this.lost();
    const all = safe(() => ({ now: this.now(), pos: this.pos, v: still ? 0 : this.v || 0, course: still ? null : this.course ?? null, warnings: past ? A.old || [] : A.now(), mine: past ? [] : [...A.mine.values()].filter(m => m.n.includes('your location')).map(m => m.a), cells: [], drift: null, echo: null, age: 0, inside: this.facts.filter(f => f.kind === 'here').map(f => f.key), way: null }));
    const C = safe(() => ctx.cells() || []), e = safe(() => this.echo()), way = past || still ? null : safe(() => this.way.path()) || null;      // the storms, the radar and the route each for themselves: if one makes trouble, the others go on
    const full = all && safe(() => look({ ...all, cells: C || [], drift: S.motion, echo: e && e.age < 1200 ? e.at : null, age: e ? e.age : 0, way })), F = full || all && safe(() => look(all));      // at the least the warnings alone
    this.part = !full || !C; this.fault = F ? 0 : this.fault || Date.now(); if (F) this.facts = F;      // part: without the storms. fault: since when not even the warnings can be checked. Both are said on the card
    safe(() => this.show()); if (F) this.speak();                  // the voice does not wait for the picture
  }
  tick() {
    if (!S.drive || this.resting) return; safe(() => this.shrink()); const t = Date.now(); if (t - this.beaten > 10 * MIN) { ctx.alerts.refresh(); safe(() => this.anew()); } else if (t - this.beaten > 8000) this.woke = t; this.beaten = t; const fair = t - this.woke > 2e4;      // the phone has slept, and this page with it: first let it catch up
    if (this.deny && S.drive === 'phone' && t - (this.tried || 0) > 6000) { this.tried = t; const i = info(); if (i && i.place !== 'no') this.seek(); }
    if (Date.now() - (this.thought || 0) > 4500 && !this.demo) safe(() => this.think()); if (!this.demo) safe(() => this.way.tick()); safe(() => this.sick()); if (!this.pos) safe(() => this.show()); if (S.drive === 'map' && this.free && t > this.free) { this.free = 0; safe(() => this.follow(true, !this.way.close)); } safe(() => this.reach()); safe(() => { const near = ctx.map.getZoom() > 9.4; if (near && navigator.onLine !== false) addStreets(ctx.map); $('#d-credit').hidden = !(near && ctx.map.getSource('ofm')); }); safe(() => this.age());
    const at = this.asOf(), late = !this.demo && at && t - at > 10 * MIN; if (late && !this.deaf && fair) { this.deaf = 1; this.told = t; this.say('No answer from the Weather Service for ten minutes. New warnings may be missing.', 1); } if (!late && at && this.deaf) { this.deaf = 0; this.say('Warnings are up to date again.', 1); }
    if ((this.deaf || this.short) && !(at && !late) && fair && t - this.told > 10 * MIN) { this.told = t; this.say(at ? 'New warnings are still not loading.' : 'The warnings are still not loading.', 1); }
    if (!this.thin()) this.thinly = 0; else if (!this.thinly && this.opened && fair && t - ctx.alerts.nws > 10 * MIN) { this.thinly = 1; this.say('The server of the Weather Service is down. Its warnings come in over another line, but a new watch may be missing.', 1); }
    if (this.vague() && !this.hazy) { this.hazy = 1; this.say('Your position is only approximate.' + (this.barred() ? ' On the phone, allow the precise location for Hook Echo.' : ''), 1); }
    const no = this.lost(), gone = no === 'old' || this.way.blind(24), radio = S.drive !== 'phone'; if (no === 'no' && !this.sought && (this.deny || Date.now() - this.began > 25e3)) { this.sought = 1; this.say(radio ? this.off ? 'I cannot see where you are. Location is switched off on the phone.' : 'I cannot see where you are. On the phone, allow location for Hook Echo all the time.' : this.deny ? 'Location is off for Hook Echo. Turn it on in the settings of the phone.' : 'Still looking for your position.', 1); }
    if (gone && !this.gone && fair) { this.gone = 1; this.say('I have lost your position.', 1); } if (!no && !gone && this.gone) { this.gone = 0; this.say('Your position is back.', 1); }
  }

  /* ---------- the card ---------- */
  show() {
    const F = this.facts, bad = this.trouble(), top = F[0], calm = !top || !top.level, L = []; let head, sub = '', level = top ? top.level : 0;
    if (this.demo && !this.demo.t) { head = 'Loading the drive'; sub = this.demo.wait || ''; }
    else if (this.deny) { level = 0; head = 'Location is off'; sub = S.drive === 'phone' ? say('Turn it on for Hook Echo in Android settings', 'Allow it for this page in your browser') : this.off ? 'Switch it on in the settings of the phone' : 'Allow it all the time for Hook Echo on the phone'; }
    else if (!this.pos || this.pos.old) { level = 0; head = 'Finding your position'; sub = 'This can take a moment indoors'; }
    else if (calm && bad) { head = bad; sub = this.vague() && /position/.test(bad) ? this.barred() ? 'Allow the precise location for Hook Echo' : 'Waiting for a better one' : ctx.alerts.at || ctx.alerts.err ? 'Still trying' : 'One moment'; }
    else if (calm) { const f = top && card(top, clock); head = none(F); sub = f ? eyes() ? [f.head, f.sub].filter(Boolean).join(', ') : brief(top, clock) : this.part ? 'Storms cannot be checked right now' : this.tracked() ? 'No strong storms around you' : ''; }
    else {      // the car's screen has room for one thing. Below it stands only what nobody may miss: a tornado warning nearby, and that something is not coming in
      ({ head, sub } = card(top, clock)); const rest = F.slice(1), more = S.drive === 'map' ? rest.filter(f => f.level > 1 && f.a && /^(Tornado|Extreme Wind)/.test(f.a.event)).slice(0, 1) : rest.slice(0, 2);
      for (const f of more) { const c = card(f, clock); L.push(eyes() ? [c.head, c.sub].filter(Boolean).join(' · ') : brief(f, clock)); } if (bad) L.push(bad);
    }
    if (calm && this.thin() && !this.deny && this.pos && !this.pos.old) L.push('Watches may be missing');      // beside a warning that would only be clutter
    if (this.dumb()) L.push(`This ${say('phone', 'browser')} has no voice, so nothing is read out`);
    if (this.mini) { if (!calm) { head = brief(top, clock); sub = bad; } else if (sub === 'No strong storms around you') sub = ''; else if (!bad && top && !this.lost() && !this.deny) { head = brief(top, clock); sub = ''; } if (this.note > Date.now()) sub = 'The voice is off'; }
    const put = (q, t) => { const e = $(q); if (e.textContent !== t) e.textContent = t; }, D = this.demo; $('#d-demo').hidden = !D; put('#d-demo', D ? `Practice drive · May 20, 2013${D.t ? ', ' + clock(D.t) : ''}` : '');
    put('#d-head', head); put('#d-sub', sub); $('#d-card').dataset.level = level; $('#d-card').dataset.bad = bad || this.deny || S.drive === 'map' && !this.way.on && (this.demo ? !this.demo.t : !this.pos || this.pos.old) ? 1 : 0; const more = $('#d-more'), html = L.map(t => `<p>${t.replace(/[<&]/g, '')}</p>`).join(''); if (more.innerHTML !== html) { more.innerHTML = html; more.hidden = !L.length; }
    this.way.show(); if (S.drive === 'map') this.squeeze(); const h = $('#d-top').offsetHeight; if (h !== this.tall) { $('#d-top').classList.toggle('bare', !h); this.tall = h; this.at = null; if (eyes() && !(Date.now() < this.free)) this.follow(true); }      // not while somebody looks around
    const W = this.way.on && this.way.lines(); this.age(); this.report({ level, head, sub, more: L, ...(W ? { way: this.deny ? [head, sub] : calm || !bad ? W : [W[0], bad], brief: calm ? this.deny ? '' : bad : brief(top, clock) } : {}) });      // way: two lines for the car, the second gives way to what is wrong
  }
  // On a low screen in the car not everything fits. First the time of arrival goes, then the small print of the warning, and last, line by line, what stands below it.
  squeeze() { const T = $('#d-top'), free = innerHeight - this.edge.top - this.edge.bottom - 24; for (const n of [0, 1, 2, 3, 4]) { T.dataset.fit = n; if (T.offsetHeight <= free) return; } }
  tracked() { const t = ctx.cellsAt; return !!t && Date.now() - t < 15 * MIN; }
  age() {
    const E = ctx.engine, R = ctx.raster, far = S.src === 'national' && (R.whole(R.i) || !ctx.layer.on || !ctx.layer.cur), load = this.demo && !this.demo.t, f = far ? R.frames[R.i] : E.frame, s = f && f.sweep; this.whole = far ? R.time() : s ? s.end : 0;      // whole: the time of the picture on the map. One radar where the whole country should be is said, for beyond its reach the map is empty and looks like good weather
    const end = this.whole, art = S.drive === 'art', c = this.way.close ? null : circles(this.z), e = $('#d-age'), one = S.src === 'national' && !far, gap = far && !R.old && R.torn(R.i), name = far ? 'National radar' : one ? 'One radar only,' : 'Radar', text = load ? 'Loading the drive' : !end ? `Waiting for the ${far && !art ? 'national ' : ''}radar` : art ? `${clock(end)}${gap ? ' · with gaps' : one ? ' · one radar' : this.pos ? ` · ${wide(this.z)} mi` : ''}` : `${name} ${this.demo ? (one ? '' : 'of ') + clock(end) : ago(far ? Math.min(end, Date.now() - MIN) : end) + ' ago'}${gap ? ' · parts are missing' : !this.pos || !c || this.mini || Date.now() < this.free ? '' : ` · circles ${c[0]} and ${c[1]} mi`}`;
    if (e.textContent !== text) e.textContent = text; e.classList.toggle('old', !load && (end ? this.now() - end : 1e12) > 15 * MIN); this.seen = end;
  }
  // The storm radio shows this beside its picture. The beat tells it that this page is still alive.
  report(c) { const j = JSON.stringify({ ...c, radar: this.seen ? clock(this.seen) : '', wide: wide(this.z), voice: this.set.voice, demo: !!this.demo, beat: Math.floor(Date.now() / 2e4) }); if (j !== this.sent) { this.sent = j; ask('state', j); } }

  /* ---------- the voice ---------- */
  speak() {
    if (this.pos.old) return; const now = this.now(), f = ctx.engine.frame, F = this.facts, any = F.some(f => f.level), at = this.demo ? 1 : this.asOf(), early = Date.now() - Math.max(this.began, this.found) < 15e3;      // at 0: some or all of the warnings have never come in
    if (!this.opened) {                                            // waits a little for the warnings and the radar, but not with something urgent
      if (early && (this.trouble() || !f || !f.sweep) && !this.demo && !(F[0] && F[0].level > 2)) return; this.opened = 1; this.short = !at && !early; if (this.short) this.told = Date.now();
      if (this.short && !any) return this.say(`${ON[S.drive]} is on, but ${ctx.alerts.at ? 'not all warnings' : 'the warnings'} are ${ctx.alerts.at ? '' : 'not '}loading yet.`, 1);
      const stale = !this.demo && at && Date.now() - at; if (stale > 10 * MIN) { this.deaf = 1; this.told = Date.now(); } if (stale > 5 * MIN && !any) return this.say(`${ON[S.drive]} is on, but the warnings are from ${clock(at)}. New ones may be missing.`, 1);
      const o = this.voice.open(F, now, clock); return this.say((this.demo ? 'This is a practice drive with the weather of May 20, 2013. ' : '') + o.text + (this.short ? ' Other warnings may be missing.' : ''), o.level);
    }
    if (at) this.lacks = 0; else this.lacks = this.lacks || Date.now();
    if (!at && !early && Date.now() - this.lacks > 3e4 && !this.short && !this.deaf) { this.short = true; this.told = Date.now(); this.say('Some warnings are not loading.', 1); } else if (at && this.short) { this.short = false; this.say(any ? 'All warnings are loading now.' : `The warnings are here now. ${none(F)}.`, 1); }
    const L = this.voice.next(F, now, clock, !this.demo && Date.now() - at > 5 * MIN); if (L.length) this.say(L.map(m => m.text).join(' '), Math.max(...L.map(m => m.level)));      // in one piece, or the second urgent line would cut off the first
  }
  say(text, level = 1) {
    this.last = text; if (level === 3 && S.drive === 'phone') closeSheet(); if (this.demo) this.demo.hold = Date.now() + 1200 + text.length * 68; if (eyes() && !this.set.voice || !text) return; if (level !== 4) this.until = Math.max(this.until, Date.now()) + 900 + text.length * 68;      // 4: a turn, right now. It goes before everything but an urgent warning. 5: a turn that is coming up, the first to be left out
    if (auto && auto.say) ask('say', text, level); else if (window.speechSynthesis) { const t = Date.now(); if (level === 4) { if (!(this.loud > t)) speechSynthesis.cancel(); } else if (level === 3) { if (!(this.loud > t)) speechSynthesis.cancel(); this.loud = t + 1200 + text.length * 68; } speechSynthesis.speak(new SpeechSynthesisUtterance(text)); }
  }
  again() {
    if (this.way.on && S.drive !== 'phone') { this.way.retry(); this.say(this.way.words(), 5); }
    if (this.lost() === 'no') return this.say(this.deny ? 'I cannot see where you are. Location is off.' : 'I do not know yet where you are.', 1);
    const L = this.facts.filter((f, i) => f.level || !i).slice(0, 2), bad = this.trouble(); this.say([bad && (/osition/.test(bad) ? this.lost() ? 'Your position is not up to date.' : 'Your position is only approximate.' : 'The warnings are not up to date.'), !L.some(f => f.level) && (!bad || /approximate/.test(bad)) && none(this.facts) + '.', ...L.map(f => words(f, clock)), this.thin() && 'Watches may be missing.'].filter(Boolean).join(' '), 1);
  }

  /* ---------- buttons ---------- */
  // Who says it if something on the phone's screen is tapped: this page (''), the storm radio or the map in the car ('car'), or nobody. Then these are the words for it.
  // Whether the phone cannot speak, asked for only now and then. The storm radio finds out by itself.
  dumb() { const t = Date.now(); if (S.drive === 'art' || !this.set.voice) return false; if (!(t - this.heard < 2e4)) { this.heard = t; this.mum = (info() || {}).voice === 'none'; } return this.mum; }
  mouth() { if (S.drive !== 'phone') return ''; if (!this.set.voice) return 'The voice is off'; const i = info() || {}; return i.mute ? 'The voice is switched off in the car' : i.talks ? 'car' : ''; }
  repeat() {
    const m = this.mouth(); if (m === 'car') return ask('radio', 'again'); if (!m) return this.again();
    if (!this.mini) return toast(m); this.note = Date.now() + 4000; this.show(); setTimeout(() => S.drive && this.show(), 4100);
  }
  // The voice is back here, because the storm radio or the map in the car has gone off. Nobody knows what they were about to say, so what is urgent is said once more.
  back() { const L = S.drive && !this.resting ? this.facts.filter(f => f.level > 1).slice(0, 2) : []; if (L.length) this.say(L.map(f => words(f, clock)).join(' '), 2); }
  press(k) {
    if (k === 'exit') return this.stop(); if (k === 'again') return this.repeat(); if (k === 'back') return this.back(); if (k === 'end') { if (!this.way.on && !this.demo) this.way.load(); return this.way.end(S.drive !== 'phone'); } if (k === 'trip') return this.way.on && this.way.sheet();
    if (k === 'turn') { if (!this.way.on) return; this.way.retry(); const m = this.mouth(); if (m === 'car') return ask('radio', 'turn'); if (m) return this.mini || toast(m); return this.say(this.way.words(), 5); }
    if (k === 'far') return this.far(); if (k === 'try') return this.demo || this.tryOut(S.drive); if (k === 'live') return this.demo && this.live();
    if (k === 'zoom' && this.way.on && S.drive === 'phone') { this.way.next(); this.free = 0; if (!this.way.close) this.way.glue(null); this.follow(true); this.show(); return this.buttons(); }
    if (k === 'me') { this.free = 0; return this.follow(true, !this.way.close); } if (k === 'all') { if (this.way.on) { this.way.view = 'all'; this.free = 0; this.follow(true); this.show(); } return; } if (S.drive === 'map' && (k === 'in' || k === 'out')) return this.step(k === 'in');
    const z = this.set.zoom, n = { zoom: (z + 1) % (LAST + 1), in: Math.max(0, z - 1), out: Math.min(LAST, z + 1), z0: 0, z1: 1, z2: 2, z3: 3, z4: 4 }[k];
    if (n !== undefined) { this.set.zoom = n; this.free = 0; this.follow(true, eyes()); this.show(); }
    const on = { voice: !this.set.voice, mute: false, loud: true }[k];      // the phone's button also switches what is on in the car
    if (on !== undefined) { const car = S.drive === 'phone' && (info() || {}).radio; this.set.voice = on; if (car) ask('open', on ? 'voice-on' : 'radio-off'); if (on) this.again(); else { ask('hush'); if (window.speechSynthesis) speechSynthesis.cancel(); } }
    if (k === 'car') return ctx.carSheet(); if (k === 'way') return this.way.on ? this.way.sheet() : ctx.waySheet();
    this.buttons(); if (this.mini || S.drive !== 'phone') this.show(); store.set(this.key, this.set);
  }
  buttons() { const v = $('#drive [data-d=voice]'); v.setAttribute('aria-pressed', this.set.voice); v.querySelector('use').setAttribute('href', this.set.voice ? '#i-voice' : '#i-mute'); v.querySelector('span').textContent = this.set.voice ? 'Voice on' : 'Voice off'; $('#drive [data-d=zoom] span').textContent = this.way.on && this.way.label() || `${wide(this.z)} mi`; $('#drive [data-d=way] span').textContent = this.way.on ? 'Route' : 'Directions'; }

  /* ---------- a drive to try it with ---------- */
  live() { if (S.src !== 'site') afar(false); this.demo = null; this.fresh(); setSite(this.was.site, { fly: false }); this.home(); this.way.load(); this.show(); this.watch(); ctx.alerts.refresh(); }      // the storm radio and the small window go on with the weather of today
  // North on I-35 from Purcell to Oklahoma City on May 20, 2013, straight at the Moore tornado. Radar, warnings and storms are the real ones of that afternoon, the car is made up.
  async tryOut(mode = 'phone') {
    if (S.drive) this.stop(); const ROAD = [[35.014, -97.361], [35.138, -97.391], [35.223, -97.482], [35.339, -97.487], [35.392, -97.494], [35.468, -97.516]], from = Date.UTC(2013, 4, 20, 19, 47), to = Date.UTC(2013, 4, 20, 20, 24); this.demo = { t: 0, hold: 0, from, to }; this.start(mode); const D = this.demo, E = ctx.engine; if (this.set.zoom > 2) { this.set.zoom = 1; this.buttons(); }      // from far out there is not much to see of it
    setSite('KTLX', { at: Date.UTC(2013, 4, 20, 20, 16), fly: false, plain: true }); this.fix({ lat: ROAD[0][0], lon: ROAD[0][1], t: from, mps: 0, az: 0, acc: 5, demo: true }); this.follow(true);
    let again = 0; const need = () => { const P = E.plan.filter(v => v.t > from - 6 * MIN && v.t < to), n = P.filter(v => E.frames.some(f => f.vol.key === v.key && f.sweep)).length; D.wait = P.length ? `Radar of May 20, 2013: ${n} of ${P.length}` : 'Radar of May 20, 2013'; if (P.length && Date.now() > again && (E.older || []).some(v => !(v.tries > 4))) { again = Date.now() + 6000; E.history(); } return P.length && n >= P.length && ctx.alerts.kinds && ctx.alerts.kinds.size > 2; };      // all three kinds of warnings, or its first words would be wrong. What fails is tried again every 6 seconds, five times at most
    for (let i = 0; i < 480 && this.demo === D && !need(); i++) { this.show(); await new Promise(r => setTimeout(r, 250)); } if (this.demo !== D) return; if (!need()) { if (S.drive !== 'phone' || this.mini) { this.say('The practice drive did not load.', 1); return this.live(); } this.stop(); return toast('The radar of that day did not load. Try again later'); }
    const legs = []; let all = 0; for (let i = 1; i < ROAD.length; i++) { const q = inverse(...ROAD[i - 1], ...ROAD[i]); legs.push({ a: ROAD[i - 1], from: all, ...q }); all += q.d; } D.t = from; let was = Date.now();
    clearInterval(this.clockwork); this.clockwork = setInterval(() => {
      if (this.demo !== D) return clearInterval(this.clockwork); const real = Date.now(), dt = Math.min(1000, real - was); was = real; if (real > D.hold) D.t = Math.min(to, D.t + dt * this.pace); const s = Math.min(all, (D.t - from) / 1000 * 28.5), L = legs.filter(l => l.from <= s).pop(), q = dest(...L.a, L.az, s - L.from);
      const i = E.frames.reduce((b, f, k) => (f.sweep ? f.sweep.end : f.t) <= D.t ? k : b, 0); if (i !== E.i) E.go(i); if (S.src === 'national') { const R = ctx.raster, k = R.frames.reduce((b, f, k) => f.t <= D.t ? k : b, 0); if (R.it && k !== R.i) R.go(k); } this.fix({ lat: q[1], lon: q[0], t: D.t, mps: s < all ? 28.5 : 0, az: L.az, acc: 5, demo: true }); ctx.alerts.scan(D.t); this.think(true);
      if (D.t >= to && real > D.hold) { clearInterval(this.clockwork); this.say('That was the practice drive.', 1); if (S.drive !== 'phone' || this.mini) return this.live(); this.stop(true); toast('That was the drive through Moore. Drive mode works the same way on the road', 5000); }
    }, 250);
  }
}
