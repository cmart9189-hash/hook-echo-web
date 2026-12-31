// Hook Echo: start-up, the radar screen, and the glue between the screens.
import { motion, fromStorms } from './wind.js';
import { $, $$, esc, clamp, sleep, native, web, desk, say, store, settings, saveSettings, net, file, clock, dayClock, ago, isoUTC, csv, toast, asleep, metered, foot, hand, shows, safe } from './util.js';
import { tiles } from './pack.js';
import { inverse, dest, circle, compass, height, MI, KT, FT, RAD } from './geo.js';
import { HOME } from './home.js';
import { style, addStreets, shields } from './mapstyle.js';
import { RadarLayer, sample } from './radarlayer.js';
import { PRODUCTS, TYPES, product, table, lut, N, conv, show, reads, unit, colorAt } from './palettes.js';
import { Falls, US, zoneOf, landAt, landsIn, repaint, fallAt, drawFalls, spot, KEY } from './ptype.js';
import { Playback, wait as pace, images, count, inWords } from './playback.js';
import { Split } from './split.js';
import { Engine } from './radar.js';
import * as ov from './overlays.js';
import { Alerts } from './alerts.js';
import { Outlook } from './outlook.js';
import { Forecast, find } from './forecast.js';
import { openTools, openHistory, Slice } from './tools.js';
import { Sizes } from './torsize.js';
import { TornadoTools } from './tornadotools.js';
import { Models, MODELS } from './models.js';
import { drawKey } from './modelfields.js';
import { ModelLayer } from './modellayer.js';
import { choose, heading, when, stale, whichRow, fieldChips, dayTicks, modelSheet } from './modeltab.js';
import { pictures, tint, pixels, side, SIDES, reaches, seeing, coming } from './satellite.js';
import { Flow } from './flow.js';
import { Drive } from './drive.js';
import { strong } from './drivelogic.js';
import { carSheet } from './carsheet.js';
import { waySheet, toMaps, goHere, tell } from './way.js';
import { Obs } from './obs.js';
import { Air } from './air.js';
import { Finder } from './finder.js';
import { Odds } from './odds.js';
import { Paths } from './paths.js';
import { Fronts, TAP } from './fronts.js';
import { Archive } from './archive.js';
import { Nation } from './nation.js';
import { Storm3D } from './storm3d.js';

const ML = window.maplibregl;
const grown = p => { const q = { ...p }; if (q.national && !q.v) q.national++; if (q.national > 1 && !(q.v > 2)) q.national += 2; return { ...q, v: 3 }; };      // new maps took places among the national ones: the precipitation type the second (2.3), velocity and wind speed the third and the fourth (2.5)
export const S = { src: 'site', radar: 'site', pick: { national: 0, satellite: 0, ...grown(store.get('pick', {})) }, playing: false, inspect: false };
const keep = k => store.set('pick', { ...grown(store.kept('pick', {})), [k]: S.pick[k] });      // only the picture that was chosen: another window may have chosen one of the other kind
let guest = false;                                                // what is on the screen came with a link. Until somebody moves the map on the radar tab or chooses another radar, the next start does not know of it
const own = () => { if (!guest || look !== 'near') return; guest = false; if (engine.site && !engine.archive) store.set('site', engine.site); };
export const ctx = { S, me: store.get('me', null), places: store.get('places', HOME ? [HOME] : []) };
export const eyes = () => S.drive === 'phone' || S.drive === 'map';      // drive mode, and somebody looks at this page itself, not at a picture of it that is renewed now and then
const home = () => ctx.me || ctx.places[0] || HOME || { lat: 39.5, lon: -98.35 };      // the last one: the middle of the country

/* ---------- sources other than a single radar ---------- */
const IEM = 'img://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/';
const five = 3e5;
// The national radar is made by the app itself (nation.js), from NOAA's map and the pictures of the single radars. Where NOAA does not answer, the pictures of the Iowa Environmental Mesonet stand in for the echoes: there every radar is stitched together. In drive mode NOAA's map alone is enough.
const stitched = async () => {
  let t = Math.floor((Date.now() - 12e4) / five) * five; try { t = Date.parse((await net('https://mesonet.agron.iastate.edu/data/gis/images/4326/USCOMP/n0q_0.json', { timeout: 6000 })).meta.valid); } catch { /* estimate it */ }
  const n = images(12); return Array.from({ length: n }, (_, i) => n - 1 - i).map(k => k > 11 ? then8(t - k * five) : { t: t - k * five, max: 8, url: `${IEM}nexrad-n0q${k ? '-m' + String(k * 5).padStart(2, '0') + 'm' : ''}/{z}/{x}/{y}.png?b=${t / five}` });
};
const peaks = () => { const t = Math.floor((Date.now() - 12e4) / five) * five, n = images(12, 12); return Array.from({ length: n }, (_, i) => n - 1 - i).map(k => ({ t: t - k * five, url: `${IEM}nexrad-eet${k ? '-m' + String(k * 5).padStart(2, '0') + 'm' : ''}/{z}/{x}/{y}.png?b=${t / five}` })); };      // the same for the echo tops
const loop = () => images(metered() ? 6 : 12), echoes = async kind => { const N = ctx.nation; if (N.fit) try { return await N.frames(S.drive ? 'map' : kind, loop()); } catch (e) { if (navigator.onLine === false) throw e; } return kind === 'top' && !S.drive ? peaks() : stitched(); }, blown = kind => () => ctx.nation.frames(kind, loop());
const NEW = { many: 24, get every() { return metered() ? five : 18e4; } };      // NOAA has a new map every other minute. Each time only the newest picture is a new one, the others of the loop stay
const SOURCES = {
  site: { label: 'One radar', icon: 'radar' },
  national: { label: 'National', icon: 'outlook', items: [
    Object.assign(Object.create(NEW), { n: 'Reflectivity', long: 'National radar', id: 'REF', key: 'dbz', max: 11, frames: async () => (await echoes('ref')).map(f => f.mos ? { ...f, url: `${f.url}#${settings.floor}` } : f) }),      // which weak echoes are hidden (floor) belongs to the address: with another choice all of them are made anew
    Object.assign(Object.create(NEW), { n: 'Precip type', long: 'Precipitation type', falls: true, id: 'TYPE', max: 10, frames: async () => (await echoes('type').finally(() => { if (dim.size) { dim.clear(); round++; } })).map(f => ({ ...f, url: `${f.url}#falls${f.t}.${round}` })) }),
    Object.assign(Object.create(NEW), { n: 'Velocity', long: 'National velocity', id: 'VEL', max: 11, frames: blown('vel') }),
    Object.assign(Object.create(NEW), { n: 'Wind speed', long: 'Wind speed', id: 'WIND', max: 8, frames: blown('wind') }),
    Object.assign(Object.create(NEW), { n: 'Echo tops', long: 'Echo tops', id: 'TOP', key: 'eet', max: 8, frames: () => echoes('top') }),
    { n: '1-hour rain', long: 'Rain, last hour', key: 'rain', max: 8, every: 6 * five, frames: async () => [{ t: Date.now(), est: 1, url: `${IEM}q2-n1p/{z}/{x}/{y}.png?b=${Math.floor(Date.now() / 6e5)}` }] },
    { n: '24-hour rain', long: 'Rain, last 24 hours', key: 'rain', max: 8, every: 12 * five, frames: async () => [{ t: Date.now(), est: 1, url: `${IEM}q2-p24h/{z}/{x}/{y}.png?b=${Math.floor(Date.now() / 36e5)}` }] } ] },
  satellite: { get label() { const it = item(), f = raster && raster.it === it && raster.frames[0]; return it.sides ? SIDES[f && f.side || side()].n : 'Satellite'; }, icon: 'satellite', items: pictures },
  model: { label: 'Models', icon: 'models', items: [] },
};
export const item = () => SOURCES[S.src].items[S.pick[S.src] || 0] || SOURCES[S.src].items[0];
// The national radar of a past day. now: which moment of it to begin with.
const national = (a, b, now) => ({ long: 'National radar', key: 'dbz', max: 8, past: true, now, frames: async () => Array.from({ length: Math.floor((b - a) / five) + 1 }, (_, i) => then8(Math.ceil(a / five) * five + i * five)) });
const then8 = t => ({ t, max: 8, url: `${IEM}ridge::USCOMP-N0Q-${new Date(t).toISOString().slice(0, 16).replace(/\D/g, '')}/{z}/{x}/{y}.png` });      // a national picture that is older than an hour
const TABS = { radar: () => S.radar, satellite: () => 'satellite', models: () => 'model' };      // the tabs with a timeline, and what each one shows
const view = () => S.drive ? 'drive' : S.tab === 'outlook' ? 'outlook' : S.src === 'site' && engine.archive ? 'past' : S.src;
export function overlay() { ov.applyLayers(map, view(), !!engine.archive); obs.show(view()); finder.show(view()); odds.show(view()); paths.show(view()); fronts.show(view()); ctx.archive.look(view()); ctx.tornado.show(view()); put($('#b-metars'), 'aria-pressed', settings.layers.metars); if (map.getLayer('ltg')) map.setPaintProperty('ltg', 'raster-hue-rotate', S.src === 'satellite' ? 270 : 0); if (alerts.old) alerts.draw(); else alerts.badge(); }

const named = it => it.say || it.long.toLowerCase(), sorry = it => 'The ' + named(it) + ' pictures are not loading. Tap to try again';
const holds = (c, lng, lat) => { const w = 2 ** c.z; return Math.floor((lng + 180) / 360 * w) === c.x && Math.floor((.5 - Math.asinh(Math.tan(lat * RAD)) / 2 / Math.PI) * w) === c.y; };      // is this place in the square c of the map?
class Raster {                                                    // a loop of picture layers
  constructor(map) { this.map = map; this.frames = []; this.i = -1; this.gen = this.ask = 0; this.up = new Set(); this.tried = new Map(); this.asked = new Map(); this.line = true; this.hidden = false; }
  // What is on screen stays, and can be played, until the new list of pictures is in.
  async load(it) {
    if (this.it && this.it !== it) this.clear(); this.fail = false; this.good = this.bad = 0; this.want = it; this.begun = Date.now(); const g = ++this.ask; hudStatus('Loading ' + named(it));
    let F; try { F = await it.frames(); } catch { if (g === this.ask) { this.fail = true; hudStatus('That map is not answering. Tap to try again'); paint(); } return; }
    if (g !== this.ask) return;
    if (this.it === it && this.up.size && F.length === this.frames.length && F.every((f, k) => f.url === this.frames[k].url)) { this.loadedAt = Date.now(); hudStatus(''); this.mend(true); paint(); return; }      // nothing newer yet
    const at = this.it === it && this.i >= 0 && this.i < this.frames.length - 1 ? this.frames[this.i].t : null;
    this.clear(true); this.gen++; this.it = it; this.frames = F; this.loadedAt = Date.now(); this.i = -1; if (S.playing) hudStatus(''); else this.dull = true;
    let k = it.start ? 0 : F.length - 1; if (it.now) while (k && F[k].t > it.now()) k--; if (at) F.forEach((f, j) => { if (Math.abs(f.t - at) < Math.abs(F[k].t - at)) k = j; });
    this.go(k); if (S.playing) this.all(); paint(); air();
  }
  // Counts pictures as they come in, so a map that never arrives says so.
  heard(ok) { if (ok && !this.line && this.up.size) setTimeout(() => this.mend(), 300); this.line = ok; if (ok) { this.good++; if (this.fail) { this.fail = false; hudStatus(''); paint(); } } else if (++this.bad > 1 && !this.good && !this.fail && this.want) { this.fail = true; hudStatus(sorry(this.want)); paint(); } }
  // The tiles of picture i for this screen, from inside the map library (which comes with the app).
  tiles(i, id = `r${this.gen}-${i}`) { const s = this.map.style, m = s && s.tileManagers[id]; return m ? m._inViewTiles.getAllTiles() : []; }
  // Asks again for what failed: one picture at a time while nothing gets through, all of them once something does. Single tiles are given up after three tries, but not in drive mode, where a gap looks like good weather.
  // Not with the library's refreshTiles(): that draws a tile that never came in, and fails at it.
  mend(all) {
    if (navigator.onLine === false || !this.it) return; const thin = (k, t) => { const f = this.frames[k], c = t.tileID.canonical; return !!f.mos && ctx.nation.thin.has([f.mos, f.t, c.z, c.x, c.y].join('/')); }, torn = k => this.tiles(k).filter(t => t.state === 'errored' || t.state === 'loaded' && thin(k, t)),      // thin: a square of the national radar that some radars are missing in
      times = k => this.tried.get(k) || 0, may = k => all || (this.frames[k].mos ? Date.now() - (this.asked.get(k) || 0) > (S.drive ? 5e3 : 17e3) : S.drive || times(k) < 3 || this.failed(k));      // a radar that did not answer is asked again after a quarter of a minute at the earliest (nation.js), and sooner than that a square would only fail once more
    const L = [...this.up].filter(k => torn(k).length && may(k)).sort((a, b) => (b === this.i) - (a === this.i));
    for (const k of all || this.line ? L : L.slice(0, 1)) { this.tried.set(k, all ? 0 : times(k) + 1); this.asked.set(k, Date.now()); const m = this.map.style.tileManagers[`r${this.gen}-${k}`]; for (const t of torn(k)) m._reloadTile(t.tileID.key, t.state === 'errored' ? 'loading' : 'reloading'); }
  }
  // A tile of the newest picture is not made yet, somewhere the map has moved to since: look again which pictures are whole. Once for each picture.
  hole(url) {
    const n = this.frames.length, f = this.frames[n - 1], it = this.it; if (n < 2 || S.playing || this.holed === f.t || !url.includes('/gibs.') || !url.startsWith(f.url.split('{')[0])) return;
    this.holed = f.t; setTimeout(() => { if (this.it === it && !S.playing) this.load(it); }, 400);
  }
  add(i) {
    if (this.up.has(i) || !this.frames[i]) return; this.up.add(i); if (i !== this.frames.length - 1) this.near = true; const id = `r${this.gen}-${i}`;
    this.map.addSource(id, { type: 'raster', tiles: [this.frames[i].url], tileSize: 256, maxzoom: this.frames[i].max || this.it.max });
    this.map.addLayer({ id, type: 'raster', source: id, layout: { visibility: this.hidden ? 'none' : 'visible' }, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-resampling': this.grain() } }, 'under-radar');
  }
  grain() { return S.src === 'satellite' || settings.smooth || this.it.id === 'WIND' ? 'linear' : 'nearest'; }
  smooth() { for (const k of this.up) this.map.setPaintProperty(`r${this.gen}-${k}`, 'raster-resampling', this.grain()); }
  hide(on) { if (on === this.hidden) return; this.hidden = on; this.shed(); for (const k of this.up) this.map.setLayoutProperty(`r${this.gen}-${k}`, 'visibility', on ? 'none' : 'visible'); }
  all() { for (let k = 0; k < this.frames.length; k++) this.add(k); }
  done(i) { const id = `r${this.gen}-${i}`; return this.up.has(i) && !!this.map.style && !!this.map.getSource(id) && this.map.isSourceLoaded(id) && !(S.drive && this.tiles(i).some(t => t.state === 'loading')); }      // nothing more is on its way. In drive mode with a second look, at the tiles asked for again: once one has failed, the map library calls everything loaded. Elsewhere a loop would stop at every torn picture
  failed(i) { const L = this.tiles(i); return this.done(i) && L.some(t => t.state === 'errored') && !L.some(t => t.hasData()); }     // all of it
  ready(i) { return this.done(i) && !this.failed(i); }                                                                      // everything this screen needs of it is in
  torn(i) { return this.tiles(i).some(t => t.state === 'errored'); }
  whole(i) { return this.ready(i) && !(S.drive && this.tiles(i).some(t => t.state === 'errored' && !this.afar(i, t))); }      // in drive mode, not one square may be missing before it takes the place of what was there
  // A square that lacks nothing but NOAA's map of Alaska, Hawaii, Puerto Rico or Guam, while the car is elsewhere. The rest of the country does not wait for it.
  afar(i, t) { const f = this.frames[i], c = t.tileID.canonical, m = this.map.getCenter(), me = ctx.me; return !!f.mos && ctx.nation.apart.has([f.mos, f.t, c.z, c.x, c.y].join('/')) && !holds(c, m.lng, m.lat) && !(me && holds(c, me.lon, me.lat)); }
  seen(i) { return this.up.has(i) && this.map.getPaintProperty(`r${this.gen}-${i}`, 'raster-opacity') > 0 && this.tiles(i).some(t => t.hasData()); }      // at least a part of it is on the map
  // Is the picture from the time t on the map at this place? Before that nobody has asked for the scans of its radars.
  drawn(t, lng, lat) { const k = this.frames.findIndex(f => f.t === t); return [...k < 0 ? [] : this.tiles(k), ...this.old && this.oldT === t ? this.tiles(0, this.old) : []].some(q => q.hasData() && holds(q.tileID.canonical, lng, lat)); }
  time() { const F = this.frames, i = this.i; return this.whole(i) ? F[i].t : this.old && this.tiles(0, this.old).some(t => t.hasData()) ? this.oldT : this.seen(this.under) ? F[this.under].t : this.seen(i) ? F[i].t : 0; }      // when what is on the map was made. While a newer picture is still coming in, that is the one before it. 0: nothing is there
  go(i) {
    if (!this.frames[i]) return; if (this.old && this.i >= 0 && i !== this.i) this.shed(); if (this.i !== i && this.ready(this.i)) this.under = this.i; this.add(i);
    const op = S.src === 'satellite' ? 1 : settings.opacity, gen = this.gen, late = !this.ready(i), show = (k, v) => this.map.setPaintProperty(`r${gen}-${k}`, 'raster-opacity', v), from = performance.now(); let tidy = false;
    for (const k of this.up) show(k, k === i ? op : late && k === this.under ? op * .3 : 0);      // a picture that is not in yet: the one before stays until then, faintly
    this.i = i; this.shown = `r${gen}-${i}`; clearTimeout(this.wait);
    const look = () => {
      if (gen !== this.gen || i !== this.i) return; const lost = this.failed(i), there = this.ready(i), ms = performance.now() - from, dull = !lost && !there && !S.playing && (this.dull || ms > 900);
      const bare = !this.time(), on = this.time(); if (bare !== this.bare) { this.bare = bare; hud(); inspect(); if (web) web.painted(); } if (on !== this.on) { this.on = on; hud(); anew(); }
      if (lost !== !!this.sad) { this.sad = lost; if (!S.playing) { hudStatus(lost ? 'This picture did not load. Tap to try again' : ''); paint(); } }
      if (dull !== !!this.dull) { this.dull = dull; if (!lost) hudStatus(dull ? 'Loading ' + named(this.it) : this.fail ? sorry(this.it) : ''); }
      if (!tidy && !lost && (there || ms > 8000)) { tidy = true; if (this.under !== i && this.up.has(this.under)) show(this.under, 0); if (this.near && !engine.metered) for (const k of [i + 1, i - 1]) this.add(k); }
      if (!there) this.wait = setTimeout(look, lost || tidy ? 400 : 60);
    };
    if (late || this.near || this.sad || this.dull) look();
  }
  // keep: newer pictures of the same kind are on their way, so the one on screen stays underneath until they are in. In drive mode however long that takes, for a map without storms looks like good weather there. Elsewhere for a while: on a slow line a picture of the national radar takes up to half a minute.
  clear(keep) {
    const long = !!S.drive, more = long && this.old && !this.whole(this.i), stay = keep && (more ? this.old : long && !this.seen(this.i) ? null : this.shown), when = more ? this.oldT : (this.frames[this.i] || {}).t || 0; if (this.old === stay) { clearTimeout(this.late); this.old = null; } this.shed(); for (const l of this.map.getStyle().layers) if (/^r\d+-/.test(l.id) && l.id !== stay) this.lose(l.id);
    if (stay && this.map.getLayer(stay)) { const end = long ? 1 / 0 : Date.now() + (S.src === 'national' ? 45e3 : 8e3), look = () => { if (this.old !== stay) return; if (this.whole(this.i) || Date.now() > end) this.shed(); else this.late = setTimeout(look, 300); }; this.old = stay; this.oldT = when; this.late = setTimeout(look, 300); }
    this.up.clear(); this.tried.clear(); this.asked.clear(); this.sad = this.dull = false; this.frames = []; this.shown = null; this.under = -1; this.near = false; clearTimeout(this.wait); if (!keep) { this.gen++; this.ask++; this.it = this.want = null; this.i = -1; this.fail = false; }
  }
  lose(id) { if (this.map.getLayer(id)) this.map.removeLayer(id); if (this.map.getSource(id)) this.map.removeSource(id); }
  shed() { clearTimeout(this.late); if (this.old) this.lose(this.old); this.old = null; }
}

/* ---------- what is on screen ---------- */
let map, engine, layer = new RadarLayer(), modelLayer = new ModelLayer(), falls = new Falls(), raster, models, flow, alerts, outlook, forecast, sites, slice, drive, obs, finder, odds, paths, fronts, archive, playback, split, deep;
const T = () => S.src === 'site' ? engine : S.src === 'model' ? models : raster;
const air = () => { if (flow) flow.sync(); };                      // the wind particles follow whatever just changed
const sunHeight = ({ lat, lng }, t = Date.now()) => {               // degrees above the horizon, good to about half a degree
  const d = t / 864e5 - 10957.5, g = (357.529 + .98560028 * d) * RAD, l = (280.459 + .98564736 * d + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * RAD, e = 23.439 * RAD, dec = Math.asin(Math.sin(e) * Math.sin(l)), ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) / RAD, h = (280.46062 + 360.98564737 * d + lng - ra) * RAD;
  return Math.asin(Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(h)) / RAD;
};
export const frames = () => T() ? T().frames : [];

let news = '';                                                    // what the radar last said about itself
function hudStatus(text, frac) { const e = $('#hud-status'); e.hidden = !text; e.firstElementChild.textContent = hand(text || ''); e.lastElementChild.style.width = frac ? Math.round(frac * 100) + '%' : 0; }

export function paint() { if (S.drive || !engine) return; if (split) split.paint(); sky(); hud(); timeline(); legend(); inspect(); if (odds) { odds.scan(); paths.scan(); } if (web) web.painted(); }

// The radar in the colours of what falls. While that is still being found out the echoes are grey, and a line of text says so. The national map waits for it, and is grey only if it does not come.
const typed = () => S.src === 'site' && !S.drive && (split && split.typed() || engine.drawn === 'TYPE' && engine.frame && engine.frame.sweep);
const dim = new Map(); let round = 0;                              // the national pictures that are grey, by their times, each with the part of the world that is missing, and how often they were painted anew because of that
const wide = () => S.src === 'national' && raster && raster.it && raster.it.falls ? raster.frames[raster.i] : null;
let skyText = '', due = 0; const soonSky = () => { clearTimeout(due); due = setTimeout(paint, 400); }; function sky() {
  const s = typed(), f = wide(), q = s ? falls.state(zoneOf(s.lat, s.lon), s.start) : f && dim.has(f.t) ? falls.state(dim.get(f.t), f.t) : 'here', holes = S.src === 'national' && !S.playing && !!dial() && raster.i >= 0 && raster.done(raster.i) && raster.torn(raster.i), text = holes ? (/^(VEL|WIND)$/.test(dial()) ? 'Some radars are not answering' : 'Parts of this map are not loading') + '. Tap to try again' : q === 'loading' ? 'Finding out what is falling' : q === 'lost' ? (s && engine.archive ? 'What was falling then could not be found' : 'What is falling is not known right now') + '. Tap to try again' : '';
  const e = $('#hud-status'), up = !e.hidden && e.firstElementChild.textContent, mine = skyText && up === skyText; skyText = text; if (mine ? text !== up : text && !up) hudStatus(text);      // what the radar has to say about itself goes first
}
// A tile of the national radar, painted again by what falls there.
async function fallTile(data, url, t) {
  const [, z, x, y] = /\/(\d+)\/(\d+)\/(\d+)\.png/.exec(url).map(Number), [im, q] = await Promise.all([pixels(data), falls.whole(US, t).catch(() => null)]); if (!q && !dim.has(t)) { dim.set(t, US); paint(); } repaint(new Uint32Array(im.data.buffer), im.width, z, x, y, q, Math.max(5, settings.floor)); return createImageBitmap(im);
}
// The same for a square that the app has made itself, where the strength of the echoes comes as numbers (v). Outside the lower 48 states what falls is known for the surroundings of each radar, and from far out (up to squares of the size FAR) for each of these lands.
const FAR = 5, landOf = (lat, lon) => { if (zoneOf(lat, lon) === US) return US; const s = nearest(lat, lon).s; return zoneOf(s[3], s[4]); };
async function fallSquare({ v, n }, z, x, y, t) {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * y + 1) / 2 ** z))) / RAD, lon = (x + .5) / 2 ** z * 360 - 180, any = v.some(k => k > 1), Z = !any ? [] : z > FAR ? [landOf(lat, lon)] : landsIn(v, n, z, x, y), q = await Promise.all(Z.map(l => falls.whole(l, t).catch(() => null)));
  const im = new ImageData(n, n); if (any) { const lost = Z.find((_, k) => !q[k]); if (lost && !dim.has(t)) { dim.set(t, lost); paint(); } repaint(new Uint32Array(im.data.buffer), n, z, x, y, q, Math.max(5, settings.floor), v); } return createImageBitmap(im);
}
// What the colors mean, and how far to trust them.
export function fallSheet() {
  const one = (k, n, s) => `<div class="row"><i style="flex:none;width:26px;height:26px;border-radius:7px;background:linear-gradient(135deg,${[1, 2, 3].map(i => `rgb(${TYPES[k].c[i]})`).join()})"></i><span class="g"><b>${n}</b><small>${s}</small></span></div>`;
  sheet('Precipitation type', one(1, 'Rain', 'Dark green is light, yellow is heavy') + one(2, 'Mix', 'Rain or snow, right where one turns into the other') + one(3, 'Ice', 'Freezing rain or sleet. The two cannot be told apart reliably, so they share a color') + one(4, 'Snow', 'Deep blue is light, white is heavy') + (S.src === 'site' ? one(5, 'Hail', 'Where the radar echo looks like hail. It may melt on the way down. In a tornado it can be debris') : '')
    + `<p class="small" style="padding-top:14px">The radar shows where something falls and how hard, but it looks far above the ground. What arrives there is worked out for every hour from NOAA's models: temperatures from the ground up to 10,000 feet, and where the model has rain, snow and ice.${S.src === 'site' ? ' Birds, insects and echoes from the ground are left out.' : " Weak echoes more than 30 miles from any rain or snow in NOAA's model are left out. Most of them are birds, insects, the ground, or rain that dries up on the way down. A little light rain or snow that the model missed goes with them."}</p><p class="mute small" style="padding-top:8px">Checked against 42,000 airport reports from five winters, on days the rule had not seen: the type was right 95 times in 100. Ice is the hardest. The map finds 6 to 7 in 10 reports of it, and more often than not where it shows ice, the airport reports rain or snow. So take the color for ice as a warning to look closer.${S.src === 'site' ? " Of the hail marks, 8 in 10 agree with NOAA's own hail marking, and they catch 6 in 10 of NOAA's." : ''}</p>`);
}
// What echo tops are. s: the scan on the map, to name its highest one
export function topSheet(s = null) {
  const T = [['Below 20,000 ft', 'Light showers, the edges of storms, winter weather', 5, 18], ['20,000 to 35,000 ft', 'Rain, and ordinary showers and storms', 22, 33], ['35,000 to 50,000 ft', 'Thunderstorms', 39, 48], ['Above 50,000 ft', 'Very tall storms with a strong updraft', 52, 64]], css = v => `rgb(${colorAt('TOP', v).slice(0, 3).join()})`, hi = s && peak(s);
  sheet('Echo tops', T.map(([n, t, a, b]) => `<div class="row"><i style="flex:none;width:26px;height:26px;border-radius:7px;background:linear-gradient(135deg,${css(a)},${css(b)})"></i><span class="g"><b>${n}</b><small>${t}</small></span></div>`).join('') + (hi ? `<button class="row" data-x="peak"><span class="g"><b>Highest in this scan: ${reads('TOP', hi)}</b><small>${Math.round(hi.d / MI)} miles ${compass(hi.az)} of ${s.info.site || engine.site}. Tap to go there</small></span><svg><use href="#i-right"/></svg></button>` : '')
    + '<p class="small" style="padding-top:14px">How high above sea level the radar still sees rain, hail or snow (an echo of 18 dBZ or more). The taller a storm, the stronger the air that rises in it. A top that climbs fast means that the storm is getting stronger. One that drops fast can mean that it collapses, and then strong wind may reach the ground.</p>'
    + '<p class="small" style="padding-top:8px">Height alone does not make a storm dangerous. In winter, and early in spring, storms with tornadoes can stay well below 35,000 feet.</p>'
    + `<p class="mute small" style="padding-top:8px">${s ? "A radar looks up at certain angles only. Far from it the steps between them are thousands of feet, so tops can lie in rings. Close to it, it cannot look up steeply enough. There the storm goes on above what it sees: the colors are faint, and a value reads \"Over\". NOAA works the tops out for every scan. For storms before May 2020, and for the newest scan, the app does it itself from the full scan. On 14 storms 9 in 10 places came out within 2,000 feet of NOAA's." : "From NOAA's map of all radars, new every two minutes. At a single radar the tops can be up to a few thousand feet different, because this map puts together what all the radars around see."}</p>`, { peek: !!hi }).onclick = e => { if (!e.target.closest('[data-x=peak]')) return; closeSheet(); const [lng, lat] = dest(s.lat, s.lon, hi.az, hi.d); map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 8.5), offset: desk() || split && split.on ? [0, 0] : [0, innerHeight * (CROSS - .5)] }); if (!S.inspect && !desk()) setInspect(true); };      // to where the cross is
}
// The highest echo top of a scan: { v, over, d: how far from the radar, az }. One that stands out from all around it is most likely radio noise.
function peak(s) {
  const { data, ng } = s.d, n = s.n, top = k => data[k] & 127; let b = 0, at = -1; for (let k = 0; k < data.length; k++) { if (top(k) <= b) continue; const a = k / ng | 0, g = k % ng; let near = 0; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if ((i || j) && g + j >= 0 && g + j < ng && top((a + i + n) % n * ng + g + j) >= top(k) - 6) near++; if (near > 2) { b = top(k); at = k; } }
  return at < 0 ? null : { v: (b - s.d.offset) / s.d.scale, over: data[at] > 127, d: s.d.r0 + at % ng * s.d.dr, az: ((at / ng | 0) + .5) * 360 / n };
}
// The same for the maps of the national radar.
function nationSheet() {
  const id = dial(); if (id === 'TOP') return topSheet(); const p = t => `<p class="small" style="padding-top:12px">${t}</p>`, dot = (c, n, s) => `<div class="row"><i style="flex:none;width:26px;height:26px;border-radius:7px;background:linear-gradient(135deg,${c})"></i><span class="g"><b>${n}</b><small>${s}</small></span></div>`, one = 'Every place shows one single radar: the one whose beam passes lowest over it, and so sees best what goes on near the ground. That is mostly the nearest one. Behind a mountain, or when it is silent, the next one takes over.';
  if (id === 'REF') return sheet('National radar', p(one + ' Where the areas of two radars meet, they fade into each other over some 10 miles.') + p('From far out you see NOAA\'s own map of the country, which is new every two minutes. In it, too, the radar that looks closest to the ground counts most. Birds, insects and echoes from the ground are left out.') + '<p class="mute small" style="padding-top:12px">Checked against 93,000 airport reports of 2026: it finds as much of the rain and snow as the map used before, where all radars were mixed, with less than half as many echoes where nothing falls.</p>');
  if (id === 'VEL') return sheet('National velocity', dot('#04761f,#00de3c,#28ffbe,#00deff', 'Toward the radar', 'Green, then blue for the strongest') + dot('#7c0a16,#e21620,#ff5436,#ffa030', 'Away from the radar', 'Red, then orange and yellow') + p(one) + p('Two radars look at the same wind from two sides, so it can be green for the one and red for the next. Where their areas meet, the one color fades into the other. That is where the radar changes, not the wind.')
    + p('<b>A tornado</b> is a small spot with both colors, bright and right beside each other. You see it best when you zoom in. Where the wind spins like that the map takes only one radar, so that it stays sharp.') + '<p class="mute small" style="padding-top:12px">Purple means range folded: the radar cannot tell how fast it moves there. For the wind without the borders between radars, look at Wind speed.</p>');
  sheet('Wind speed', p('How fast the wind blows about 5,000 feet above the ground, in whatever direction. A single radar only knows how fast it comes closer or moves away. This map puts together what all the radars around see from their different sides, so it has no borders between them.')
    + p('It is there where it rains or snows, and up to about 10 miles around that. Where only one radar reaches, the wind is an estimate from the full circle around it.') + p('It shows the wind over a wide area. Gusts, rotation and tornadoes are too small for it. For those take Velocity, or a single radar.') + '<p class="mute small" style="padding-top:12px">Checked against NOAA\'s own analysis of the wind on eight stormy days: half of the speeds were within 5 knots, 8 in 10 within 10 knots. Winds above 50 knots come out about 6 knots too low.</p>');
}
const fallName = k => TYPES[k].n === 'Unknown' ? 'Not known yet' : TYPES[k].n === 'Mix' ? 'Rain or snow' : TYPES[k].say.replace(/^./, c => c.toUpperCase());
// What an echo is, in words.
export const falling = (v, lat, lng) => v.mark & 512 ? ['No precipitation', 0] : (k => [k === 5 ? v.mark & 1024 ? 'Hail or debris' : 'Hail likely' : fallName(k), k])((k => k < 2 && v.mark & 256 ? 5 : k)(falls.kind(zoneOf(v.s.lat, v.s.lon), v.s.start, lat, lng)));

function hud() {
  document.body.dataset.src = S.src; document.body.classList.toggle('archive', S.src === 'site' && !!engine.archive);
  const f = frames()[T().i], dot = $('#h-dot'); put($('#hud-main'), 'aria-label', S.tab === 'outlook' ? 'Read the outlook' : S.src === 'model' ? 'Change the model' : S.src === 'satellite' ? 'Change the satellite picture' : 'Change radar');
  if (S.tab === 'outlook') { document.body.classList.remove('archive'); $('#h-code').textContent = 'Outlook'; $('#h-name').textContent = outlook.title(); $('#h-what').textContent = 'Storm Prediction Center' + (outlook.issued ? ', ' + clock(outlook.issued) : ''); dot.className = outlook.issued ? 'live' : ''; return; }
  if (S.src === 'model') { const [a, b] = heading(models); $('#h-code').textContent = a; $('#h-name').textContent = b; $('#h-what').textContent = models.fail ? 'Not loading' : when(models); dot.className = !models.shown || models.fail || S.off ? '' : stale(models.shown.frame) ? 'old' : 'live'; }
  else if (S.src === 'site') {
    const s = engine.siteInfo() || ['', '', '']; $('#h-code').textContent = s[0]; $('#h-name').textContent = s[1] + ', ' + s[2] + (f && f.vol.own ? ' · Level III' : '');
    const w = S.deep ? deep.heading(f) : f && f.sweep, last = T().i === frames().length - 1, a = f ? Date.now() - (w ? w.end : f.t) : 0, many = split && split.on, what = [many ? '' : product(S.deep ? deep.of('floor') : engine.drawn).short, w && w.elev !== null ? w.elev.toFixed(1) + '°' : ''].filter(Boolean).join(' ');      // many: each map has its own name on it
    $('#h-what').textContent = !f ? (many ? 'Split screen' : product(engine.product).name) + (engine.archive ? ` · ${clock(engine.archive, 'date')}, ${clock(engine.archive)}` : '') : `${what}${what ? ' · ' : ''}${engine.archive ? clock(f.t, 'date') + ', ' : ''}${w && w.elev === null && last && !engine.archive ? both(w.start, w.end) : clock(w ? w.start : f.t)}${engine.archive ? '' : last ? ' · ' + (f.partial ? 'scanning now' : ago(w ? w.end : f.t) + ' ago') : ''}`;
    dot.className = !f || engine.archive ? '' : last && a < 12 * 6e4 ? 'live' : 'old';
    const flat = untilted(), tl = engine.tilts(), at = tiltIndex(tl); $('#tilt-v').textContent = flat ? 'All' : w && w.elev !== null ? w.elev.toFixed(1) + '°' : '–'; $('#tilt [data-act=tilt-up]').disabled = flat || at >= tl.length - 1; $('#tilt [data-act=tilt-down]').disabled = flat || at <= 0;
  } else {
    const it = item(); $('#h-code').textContent = SOURCES[S.src].label; $('#h-name').textContent = it.n;
    const dead = f ? raster.failed(T().i) || raster.fail && !raster.ready(T().i) : raster.fail, last = T().i === frames().length - 1, t = f && !f.est && raster.time() || f && f.t, bare = f && !raster.time(), fresh = f && Date.now() - t < (it.sides ? 6e6 : 12e5);      // bare: nothing of it is on the map yet, so there is no time to give
    $('#h-what').textContent = dead ? 'Not loading' : bare ? 'Loading' : f && it.needsSun && sunHeight(map.getCenter(), t) < 1 ? `Infrared after dark · ${ago(t)} ago` : f && f.est ? 'Latest picture' : f ? `${clock(t, 'day')} · ${ago(t)} ago` : 'Loading'; dot.className = !f || dead || bare || S.off ? '' : f.est || last && fresh ? 'live' : 'old';
  }
}
const both = (a, b) => { const y = clock(b); return clock(a).replace(/\s?([AP]M|Z)$/, m => y.endsWith(m) ? '' : m) + ' to ' + y; };      // the echo tops come from a whole scan, and that takes four to ten minutes
const untilted = () => !S.deep && (split && split.on ? split.ids : [engine.product]).every(id => id === 'TOP');      // the echo tops are made of all tilts, so there is none to choose
const tiltIndex = tl => { const e = engine.elev; let k = 0; if (e === null) return 0; tl.forEach((x, i) => { if (Math.abs(x - e) < Math.abs(tl[k] - e)) k = i; }); return k; };

export function chips() {
  const src = SOURCES[S.src], mod = S.src === 'model', list = mod ? fieldChips(models) : S.src === 'site' ? PRODUCTS.map(p => [p.id, p.short, p.id === (S.deep ? deep.chip : split ? split.id : engine.product)]).filter(q => !(S.deep && /^(TYPE|TOP)$/.test(q[0]))) : src.items.map((it, i) => [i, it.n, it === item()]);
  if (mod) put($('#which'), 'html', whichRow(models));
  put($('#chips'), 'html', (mod ? '' : `<button class="chip src" data-act="source">${src.label}<svg><use href="#i-down"/></svg></button>`) + list.map(([id, n, on]) => `<button class="chip" data-p="${id}" aria-pressed="${on}">${n}</button>`).join(''));
  const now = [S.src, mod && models.model, ...list.filter(c => c[2]).map(c => c[0])].join(); if (now === centred) return; centred = now;      // leave a row alone that somebody is scrolling
  for (const on of $$('#deck .scroll [aria-pressed=true]')) on.scrollIntoView({ block: 'nearest', inline: 'center' });
}
let centred = '';

const put = (e, k, v) => { if (e['_' + k] !== v) { e['_' + k] = v; if (k === 'html') e.innerHTML = v; else e.setAttribute(k, v); } };      // leaves the page alone when nothing changed
// From when to when the timeline runs. For a past storm all of it is there from the start, and its scans fill it in.
const range = F => { const P = S.src === 'site' && engine.archive ? engine.plan : []; return P.length > 1 ? [P[0].t, Math.max(P[P.length - 1].t, F.length ? F[F.length - 1].t : 0)] : F.length > 1 ? [F[0].t, F[F.length - 1].t] : [0, 0]; };
function timeline() {
  const F = frames(), i = T().i, [a, b] = range(F), x = t => b > a ? clamp((t - a) / (b - a), 0, 1) * 100 : 100, wait = S.src === 'site' && engine.archive ? engine.plan.filter(v => !F.some(f => f.vol.key === v.key)) : [];
  const n = count(), of = (S.src === 'site' ? 'scan' : 'image') + (n === 1 ? '' : 's'); $('#many').hidden = !(n > 1 || S.src === 'site' && engine.archive && n); put($('#many'), 'html', `${n}<small>${of}</small>`); put($('#many'), 'aria-label', `Playback: ${n} ${of}. Change length and speed`); put($('#ticks'), 'class', S.src !== 'model' && F.length + wait.length > 24 ? 'fine' : '');
  put($('#ticks'), 'html', S.src === 'model' ? dayTicks(F, x) : wait.map(v => `<i style="left:${x(v.t)}%" class="wait"></i>`).join('') + F.map(f => `<i style="left:${x(f.t)}%" class="${f.partial ? 'part' : f.stale || S.src === 'site' && !f.sweep ? 'stale' : ''}"></i>`).join(''));
  $('#knob').style.left = (F[i] ? x(F[i].t) : 100) + '%'; $('#knob').hidden = !F.length;
  const f = F[i], last = i === F.length - 1, past = S.src === 'site' && engine.archive;
  put($('#now'), 'html', !f ? past ? `${clock(engine.archive)}<small>Back to live</small>` : '' : f.est ? 'Latest' : `${clock(f.t)}<small>${past ? 'Back to live' : S.src === 'model' ? i !== soon() ? 'Go to now' : f.note === 'now' ? 'Now' : esc(f.note || '') : last ? 'Latest' : 'Go to latest'}</small>`);
  put($('#play use'), 'href', S.playing ? '#i-pause' : '#i-play'); put($('#play'), 'aria-label', S.playing ? 'Pause loop' : 'Play loop');
  put($('#scrub'), 'aria-valuetext', f ? f.est ? 'Latest' : S.src === 'model' ? dayClock(f.t) : clock(f.t) : '');
  const one = S.src === 'site' ? 'scan' : S.src === 'model' ? 'hour' : 'image', [back, on] = $$('#step button'); back.disabled = i <= 0 && !more(-1); on.disabled = !F.length || last && !more(1); put(back, 'aria-label', `One ${one} back`); put(on, 'aria-label', `One ${one} forward`);
}

const RAIN = [[.04, '#0018ff'], [.1, '#003cff'], [.24, '#0090ff'], [.5, '#00fea2'], [.75, '#00fe06'], [1, '#8afe00'], [1.5, '#c6fe00'], [2, '#fed800'], [3, '#fe6000'], [4, '#fe0000'], [6, '#fe0096'], [8, '#fe00d2'], [10, '#fe24fe'], [20, '#fee8fe']];
const KEYS = {                                                    // colour keys for the picture maps, from the tables the maps are drawn with
  dbz: { unit: 'dBZ', ticks: [0, 10, 20, 30, 40, 50, 60], stops: [[-10, '#cfd2b4'], [-5, '#adb3b4'], [0, '#9098b4'], [5, '#6376a8'], [10, '#4568a6'], [12.5, '#518bbb'], [15, '#60b4d4'], [17.5, '#6fd6e8'], [20, '#43d67e'], [22.5, '#10cd17'], [25, '#0eb314'], [27.5, '#0d9e11'], [30, '#0b840e'], [32.5, '#096f0c'], [35, '#327308'], [37.5, '#98a806'], [40, '#ffe200'], [42.5, '#ffc400'], [45, '#ffac00'], [47.5, '#ff8f00'], [49.9, '#ff7a00'], [50, '#f80000'], [52.5, '#cd0000'], [55, '#aa0000'], [57.5, '#7f0000'], [59.9, '#6a0000'], [60, '#ffeaff'], [62.5, '#ffb3ff'], [65, '#f960fa'], [67.5, '#ea2bec'], [69.9, '#d010d8'], [70, '#a400f7'], [74, '#7a00c8']] },
  eet: { unit: 'thousand ft', ticks: [10, 20, 30, 40, 50], stops: [[5, '#415b9e'], [10, '#599fc7'], [15, '#61d6c5'], [19.9, '#5fd8a0'], [20, '#10c816'], [25, '#0d9e11'], [30, '#09730c'], [35, '#6f9207'], [40, '#ffd300'], [45, '#ffa200'], [49.9, '#ff7c00'], [50, '#f10000'], [55, '#aa0000'], [59.9, '#7a0000'], [60, '#fff5ff'], [65, '#ff75ff'], [70, '#e10be3']] },
  rain: { unit: 'in', ticks: [.1, .5, 1, 2, 3, 4, 6, 10], stops: RAIN.map(([v, c]) => [v, c]), x: v => { let i = 1; while (i < RAIN.length - 1 && RAIN[i][0] < v) i++; const [p] = RAIN[i - 1], [q] = RAIN[i]; return (i - 1 + (v - p) / (q - p)) / (RAIN.length - 1); } },
};
const key = () => item().bar || KEYS[item().key];
// The measurement that the national map shows, for its key and for reading values: REF, TYPE, VEL, WIND or null, also for the pictures that stand in. In drive mode it always shows echoes
const dial = () => { if (S.src !== 'national') return null; if (S.drive) return raster && raster.frames[0] && raster.frames[0].mos ? 'REF' : null; const it = item(), f = raster && raster.it === it && raster.frames[0]; return it.id && !(f && !f.mos) ? it.id : null; };
export const readable = () => S.src === 'site' || S.src === 'model' || !!dial();
const kinds = () => S.deep ? null : S.src === 'site' ? engine.drawn === 'TYPE' ? KEY : null : item() && item().falls ? KEY.slice(0, 4) : null;      // the kinds of precipitation in the key: the national map does not know hail
// The key of one measurement of the radar: { a, b }, the values at its two ends. tight: on a narrow one as many of the numbers are left out as it takes for none to touch another. 2: the unit stands somewhere else.
function scale(g, w, id, tight) {
  const p = table(id), a = id === 'REF' ? -5 : p.min, b = id === 'REF' ? 75 : p.max, L = lut(id); g.font = '500 13px "Barlow Condensed"'; g.textBaseline = 'alphabetic'; g.save(); g.beginPath(); g.roundRect(0, 0, w, 10, 5); g.clip();
  for (let x = 0; x < w; x++) { const k = clamp(Math.floor(((a + (x + .5) / w * (b - a)) - p.min) / (p.max - p.min) * N), 0, N - 1) * 4; g.fillStyle = `rgba(${L[k]},${L[k + 1]},${L[k + 2]},${L[k + 3] / 255})`; g.fillRect(x, 0, 1.2, 10); }
  g.restore(); g.textAlign = 'center'; g.fillStyle = '#a9b8b6'; const bare = tight === 2, u = bare ? '' : tight && p.brief || unit(id), end = w - (p.brief || tight ? u ? g.measureText(u).width + 14 : 8 : 30);
  const all = p.ticks.map((t, i) => { const v = p.wind ? t * (settings.radarWind === 'mph' ? MI / 3600 : KT) : t, n = p.wind && t > 0 && p.min < 0 ? '+' + t : String(t); return { i, n, x: (v - a) / (b - a) * w, h: tight ? g.measureText(n).width / 2 + (bare ? 2.4 : 4) : 0 }; }), mid = Math.max(0, p.ticks.indexOf(0));
  let T = all; for (let k = 1; k < 9; k++) { T = all.filter(q => (q.i - mid) % k === 0 && (bare ? q.x > q.h - 3 && q.x < w - q.h + 3 : q.x > 12 && q.x < end)); if (!tight || T.every((q, i) => !i || q.x - q.h > T[i - 1].x + T[i - 1].h)) break; } for (const q of T) g.fillText(q.n, q.x, 26);
  g.textAlign = 'right'; g.fillStyle = '#eef3f1'; g.fillText(u, w, 26); return { a, b };
}
const ready = (c, w) => { const r = Math.min(3, devicePixelRatio || 1), g = c.getContext('2d'); if (c.width !== Math.round(w * r)) { c.width = Math.round(w * r); c.height = 30 * r; } g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, 30); return g; };
export function colorKey(c, id, tight) { const w = c.clientWidth; if (!w) return null; const g = ready(c, w); return id === 'TYPE' ? drawFalls(g, w) || null : scale(g, w, id, tight); }
function legend() {
  if (!engine || split && split.on) return; const mod = S.src === 'model', K = !mod && kinds(); $('#legend').hidden = mod ? !models.field : S.src !== 'site' && !key() && !K && !dial(); put($('#legend'), 'data-falls', K ? 1 : ''); const c = $('#bar'), w = c.clientWidth; if (!w) return; const g = ready(c, w); if (mod) { if (models.field) drawKey(g, w, models.field); return; } if (K) return drawFalls(g, w, K); const own = S.deep ? deep.id : S.src === 'site' ? engine.drawn : dial(); if (own) { S.bar = scale(g, w, own); return; }
  g.font = '500 13px "Barlow Condensed"'; g.fillStyle = '#a9b8b6'; g.textBaseline = 'alphabetic';
  g.save(); g.beginPath(); g.roundRect(0, 0, w, 10, 5); g.clip();
  {
    const K = key(); if (!K) { g.restore(); return; }
    const lo = K.stops[0][0], hi = K.stops[K.stops.length - 1][0], x = K.x || (v => (v - lo) / (hi - lo)), G = g.createLinearGradient(0, 0, w, 0); for (const [v, c] of K.stops) G.addColorStop(clamp(x(v), 0, 1), c); g.fillStyle = G; g.fillRect(0, 0, w, 10); g.restore();
    g.textAlign = 'right'; g.fillStyle = '#eef3f1'; g.fillText(K.unit, w, 26); const end = w - g.measureText(K.unit).width - 14; g.textAlign = 'center'; g.fillStyle = '#a9b8b6'; for (const T of K.ticks) { const [t, name] = Array.isArray(T) ? T : [T, String(T).replace(/^0\./, '.')], q = x(t) * w; if (q > 6 && q < end) g.fillText(name, q, 26); }
  }
}

/* ---------- reading a value off the radar ---------- */
// s, id: a sweep and its measurement. Otherwise what the (first) map shows.
export function valueAt(lng, lat, s = S.src === 'site' && engine.frame && engine.frame.sweep, id = engine.drawn) {
  if (!s) return null; const { d, az } = inverse(s.lat, s.lon, lat, lng), q = sample(s, id, d, az, layer.opt.storm); return { ...q, d, h: height(q.r, s.elev) + s.alt, s };
}
const heightNote = (id, v) => id === 'TOP' ? 'above sea level' : `beam ${(Math.round(v.h / FT / 100) * 100).toLocaleString()} ft`;      // what stands beside a value about its height
// What the map shows at a point of the window, for the pointer of a mouse: { text, more, c: the color it is drawn in } or null.
function read(p) {
  if (S.tab === 'outlook') return null; const q = map.unproject(p); if (S.src === 'model') { const m = modelAt(q.lng, q.lat); return m ? { text: m.text } : null; } if (S.src === 'national') { const r = nationAt(q.lng, q.lat, true); if (!S.inspect) markNation(r); return r && r.text !== 'No echo' ? r : null; } if (S.src !== 'site') return null;
  const v = valueAt(q.lng, q.lat), id = engine.drawn, mk = $('#bar-mark'); if (!v || v.v === null && v.raw !== 1) { if (!S.inspect) mk.hidden = true; return null; } const w = id === 'TYPE' && v.v !== null ? falling(v, q.lat, q.lng) : null;
  if (!S.inspect && S.bar) { mk.hidden = v.v === null || !!w && !w[1]; if (!mk.hidden) mk.style.left = (w ? spot(w[1], v.v) : clamp((v.v - S.bar.a) / (S.bar.b - S.bar.a), 0, 1)) * 100 + '%'; }
  return { text: v.v === null ? 'Range folded' : w ? `${w[0]}, ${show(id, v.v)}` : reads(id, v), more: `${Math.round(v.d / MI)} mi ${compass(v.az)} of ${engine.site} · ${heightNote(id, v)}` };
}
// The national map is drawn by workers, and only they know what it shows at a place: { v: the value, null for none, k: what falls, text, more } or null while the picture is not there yet.
// t: the picture meant, the one that is on the map. While a newer one is on its way that is the one before it. A radar counts as silent as long as its scan is only on its way, so "No echo" holds only where the picture is drawn.
async function nationSays(lng, lat, t = raster ? raster.time() : 0) {
  const it = item(), id = dial(), f = raster && raster.frames[raster.i]; if (!id || !f || !f.mos || !t) return null; const z = clamp(Math.round(map.getZoom() + 1), 0, it.max), r = await ctx.nation.probe(f.mos, t, z, lat, lng, anew); if (!r || r.v === null && !raster.drawn(t, lng, lat)) return null;
  const from = r.id ? `${Math.round(r.d / MI)} mi ${compass(r.az)} of ${r.id} · beam ${(Math.round(r.h / FT / 100) * 100).toLocaleString()} ft · ${clock(r.t)}` : "from NOAA's map of all radars";
  if (id === 'WIND') { if (r.v === null) return { v: null, text: 'No wind seen here', more: '' }; const v = Math.hypot(r.u, r.v), deg = (Math.atan2(-r.u, -r.v) / RAD + 360) % 360; return { v, text: `${show(id, v)} from the ${compass(deg)}`, more: `about 5,000 ft up, ${r.m > 1 ? `seen by ${r.m} radars` : 'estimated from one radar'}` }; }
  if (r.v === null) return { v: null, text: r.fold ? 'Range folded' : 'No echo', more: r.fold ? from : '' }; if (id !== 'TYPE') return { v: r.v, text: show(id, r.v), more: id === 'TOP' ? 'above sea level, ' + from : from };
  const k = fallAt(falls.at((z > FAR ? landOf : landAt)(lat, lng), t), lat, lng, r.v, Math.max(5, settings.floor)); return k < 0 ? { v: null, text: 'No echo', more: '' } : { v: r.v, k, text: `${fallName(k)}, ${show(id, r.v)}`, more: from };
}
const CROSS = .42;                                               // how far down the screen of a phone the cross stands (#cross in app.css)
// The answer comes a moment later, and then the page asks once more. Until then the last answer stands, if it is about the same picture. Where there was none, it asks again after a while. And with every square that comes in it asks anew (start), for only then all radars of that place are known.
const told = [0, 1].map(() => ({ k: '', t: 0, id: '', r: null, busy: false })); let late = 0;      // one for the cross, one for the pointer of a mouse
const anew = () => { clearTimeout(late); for (const q of told) clearTimeout(q.wait); if (told.some(q => q.busy)) { late = setTimeout(anew, 200); return; } for (const q of told) q.k = ''; if (S.src !== 'national') return; if (S.inspect) inspect(); if (web) web.painted(); };
function nationAt(lng, lat, mouse) {
  const q = told[mouse ? 1 : 0], id = dial(), f = raster && raster.frames[raster.i], t = f && f.mos ? raster.time() : 0; if (!id || !t) return null; const k = [id, t, settings.radarWind, settings.utc, clamp(Math.round(map.getZoom() + 1), 0, item().max), lng.toFixed(3), lat.toFixed(3)].join();
  if (q.k !== k && !q.busy) { q.busy = true; nationSays(lng, lat, t).catch(() => null).then(r => { Object.assign(q, { k, t, id, r, busy: false }); clearTimeout(q.wait); if (!r) q.wait = setTimeout(anew, 3000); if (S.src === 'national') { if (mouse) web.painted(); else if (S.inspect) inspect(); } }); } return q.t === t && q.id === id ? q.r : null;
}
const markNation = r => { const mk = $('#bar-mark'), fall = r && r.k !== undefined; mk.hidden = !r || r.v === null || (fall ? r.k < 1 : !S.bar); if (!mk.hidden) mk.style.left = (fall ? spot(r.k, r.v, KEY.slice(0, 4)) : clamp((r.v - S.bar.a) / (S.bar.b - S.bar.a), 0, 1)) * 100 + '%'; };
function inspect() {
  const can = S.tab !== 'outlook' && readable(); document.body.classList.toggle('inspect', S.inspect && can); if (split && split.on) { $('#bar-mark').hidden = true; return split.mark(); } if (!S.inspect || !map || !can) { $('#bar-mark').hidden = true; return; } const p = desk() ? map.getCenter() : map.unproject([innerWidth / 2, innerHeight * CROSS]), b = $('#cross b'), mk = $('#bar-mark');
  if (S.src === 'model') { const m = models.value(p.lng, p.lat), f = models.shown && models.shown.frame; b.innerHTML = `${m ? m.text : models.shown ? 'Nothing here' : 'Loading'}${f ? `<small>${dayClock(f.t)}</small>` : ''}`; mk.hidden = true; return; }
  if (S.src === 'national') { const r = nationAt(p.lng, p.lat); markNation(r); b.innerHTML = r ? r.text + (r.more ? `<small>${r.more}</small>` : '') : raster.time() ? 'Looking' : 'Loading'; return; }
  const v = valueAt(p.lng, p.lat);
  if (!v) { const f = S.src === 'site' && engine.frame; b.innerHTML = f && !f.sweep && !f.stale ? 'Not in this scan' : 'No scan here yet'; mk.hidden = true; return; }
  const id = engine.drawn, w = id === 'TYPE' && v.v !== null ? falling(v, p.lat, p.lng) : null; b.innerHTML = `${w ? w[0] : v.v !== null ? reads(id, v) : v.raw === 1 ? 'Range folded' : 'No echo'}<small>${w ? show(id, v.v) + ' · ' : ''}${Math.round(v.d / MI)} mi ${compass(v.az)} of ${v.s.info.site || engine.site}${id === 'TOP' && v.v === null ? '' : ' · ' + heightNote(id, v)}</small>`;
  mk.hidden = v.v === null || !!w && !w[1]; if (w) { if (w[1]) mk.style.left = spot(w[1], v.v) * 100 + '%'; } else if (v.v !== null) mk.style.left = clamp((v.v - S.bar.a) / (S.bar.b - S.bar.a), 0, 1) * 100 + '%';
}

/* ---------- playing and scrubbing ---------- */
const soon = () => { let k = 0; models.frames.forEach((f, i) => { if (Math.abs(f.t - Date.now()) < Math.abs(models.frames[k].t - Date.now())) k = i; }); return k; };      // the forecast hour nearest to now
let owed = null; export function goTo(i) { owed = null; T().go(i); if (S.src !== 'site') paint(); }
// The buttons for one scan back and one forward (an hour of a forecast, or a picture of the others). On mobile data the rest of the loop is not fetched until somebody asks for it: then only the scan that is wanted, and the step is made as soon as that one is in.
const more = d => S.src === 'site' && engine.next(d);
export function hop(d) {
  play(false); const i = T().i + d; if (S.src !== 'site' && S.src !== 'model') raster.all(); if (i >= 0 && i < frames().length) return goTo(i);
  if (!owed || owed.gen !== engine.gen || owed.d !== d) { const v = more(d); owed = v ? { gen: engine.gen, key: v.key, d } : null; if (v) engine.fetch(v); } timeline();      // a second tap while that scan is on its way changes nothing
}
const repay = () => { if (!owed) return; const F = engine.frames, k = F.findIndex(f => f.vol.key === owed.key); if (owed.gen !== engine.gen || S.playing) owed = null; else if (k >= 0) goTo(k); };      // a new scan may have come in meanwhile and be on screen: the one that was asked for still comes
// The forecast at a place. While the hour in the title loads, the map still shows another one, so that one's time goes with the number.
const modelAt = (lng, lat) => { const v = models.value(lng, lat), s = models.shown, f = models.frames[models.i]; return v && (f && f.t === s.frame.t ? v : { ...v, text: `${v.text} at ${dayClock(s.frame.t)}` }); };
let timer, waited = 0, slow = false;
const meter = () => { if (models && (web || native && native.isMetered)) engine.metered = models.metered = metered(); };
// So do the echo tops of older storms. It says how much that is, and loads the loop when play is pressed once more. A little is loaded without a question, and what comes on top of the amount that was named counts as a little up to a fifth of it.
const dear = () => { const n = engine.cost; if (n < Math.max(2e7, engine.told * 1.2)) { engine.paid = true; return false; } engine.told = n; toast(`These echo tops are made of whole scans. This loop takes about ${Math.round(n / 1e7) * 10} MB of your mobile data. Press play again to load it`, 8000); return true; };
export function play(on = !S.playing) {
  if (on && S.deep && metered() && deep.dear()) return;             // a loop in three dimensions takes every scan in full: on mobile data it says so first
  if (on && S.src === 'site' && !S.deep && engine.spare && dear()) return;
  S.playing = on; clearTimeout(timer); waited = 0; if (slow) { slow = false; hudStatus(''); } if (on) meter(); if (models) { models.playing = on && S.src === 'model'; if (models.playing && models.hop > 1) toast('To save mobile data, the loop skips some hours'); }
  if (on) {
    if (S.src === 'site') { engine.history(); if (engine.heavy) { engine.heal(true); split.mend(); } if (playback && playback.bad) playback.apply(); } else if (S.src !== 'model') raster.all(); else if (models.i >= models.frames.length - 1) goTo(0);
    const step = () => {
      const F = frames(), n = F.length; if (!S.playing) return; if (!TABS[S.tab] || asleep()) { timer = setTimeout(step, 400); return; } if (S.src === 'site' && !S.deep && engine.spare) { play(false); return play(true); }      // such echo tops were chosen while the loop plays: it asks now
      const next = k => S.src === 'model' ? models.next(k) : k + 1 < n ? k + 1 : 0, off = navigator.onLine === false, wait = () => { timer = setTimeout(step, 90); }; let i = next(T().i), end = n - 1;
      if (S.deep) {                                                // in three dimensions every scan has to be loaded in full first, and worked out
        const k = deep.after(i = T().i); if (n < 2) return wait(); if (k === null) { if (++waited > 7) { slow = true; hudStatus(off ? 'You are offline' : 'Building the loop in 3D', deep.done); } return wait(); } i = k; end = deep.ring[1];
      }
      if (S.src !== 'site' && n > 1 && !T().ready(i)) {            // a picture is not shown until it is in
        if (++waited > 7) { slow = true; hudStatus(off ? 'You are offline' : 'Loading the loop', S.src === 'model' ? 0 : F.filter((_, k) => raster.ready(k)).length / n); } if (waited < 130 && !T().failed(i)) return wait();
        const at = T().i; for (let k = 0; k < n && i !== at && !T().ready(i); k++) i = next(i);           // after 12 seconds: on to one that is in
        if (i === at || !T().ready(i)) { if (S.src === 'model' && waited % 33 === 0) models.retry(); if (waited < 130 || !off && (S.src !== 'model' || models.jobs.size)) return wait(); play(false); return toast(off ? 'You are offline, so the loop has stopped' : 'The next hours did not load, so the loop has stopped'); }
      }
      waited = 0; if (slow) { slow = false; hudStatus(''); }
      if (n > 1) goTo(i); if (i === n - 1 && !/site|model/.test(S.src) && raster.it && Date.now() - raster.begun > raster.it.every) raster.load(raster.it);      // newer pictures come in while the loop rests at its end
      timer = setTimeout(step, pace(S.deep ? 620 : S.src === 'site' ? 190 : S.src === 'model' ? 260 : 230, S.src === 'model' ? !models.next(i) : i === end));
    };
    timer = setTimeout(step, 120);
  }
  timeline(); air(); if (odds) { odds.scan(); paths.scan(); } if (slice && !on) slice.follow(); if (S.deep) deep.run();
}
function scrubTo(x) { const r = $('#scrub').getBoundingClientRect(), F = frames(), [a, b] = range(F); if (F.length < 2) return; const t = a + clamp((x - r.left) / r.width, 0, 1) * (b - a); let k = 0; F.forEach((f, i) => { if (Math.abs(f.t - t) < Math.abs(F[k].t - t)) k = i; }); goTo(k); }

/* ---------- changing what is shown ---------- */
export function setSource(src) {
  if (S.deep && src !== 'site') deep.stop();
  if (src === 'site' || src === 'national') { S.radar = src; if (S.src !== src && TABS[S.tab] && S.tab !== 'radar') return tab('radar'); }      // these two live on the radar tab
  const was = S.src, playing = S.playing; if (playing) play(false); if (src === 'satellite') first(); S.src = src;
  overlay(); layer.on = src === 'site' && S.tab !== 'outlook'; modelLayer.on = src === 'model' && S.tab !== 'outlook'; hudStatus(src === 'site' ? news : '');
  if (was === 'model' && src !== 'model') models.drop();
  if (src === 'site' || src === 'model') raster.clear(); if (src === 'model') choose(); else if (src !== 'site') raster.load(item()); else { const f = engine.frame; layer.show(f && f.sweep, engine.drawn); if (was !== 'site' && !engine.frames.length) engine.open(engine.site, engine.archive); cells(); }      // show: scans went on coming in, and the product may have changed, while another map was open
  closer(); chips(); paint(); map.triggerRepaint(); if (!turning) split.sync(); if (playing && S.tab === 'radar' && was !== 'model' && was !== 'satellite') play(true); air(); requestAnimationFrame(deckHeight);
}
// Drive mode, with more on the map than one radar can see: the national picture takes its place. The radar goes on in the background, for what is said about rain at the car. past: from when to when, and what time it is there, for the practice drive.
let far = 0; export function afar(on, past) {
  S.src = on ? 'national' : 'site'; layer.on = true; if (on) {
    raster.load(past ? national(...past) : SOURCES.national.items[0]); clearInterval(far); far = setInterval(() => { if (S.src !== 'national' || !S.drive) return clearInterval(far); if (raster.whole(raster.i)) { clearInterval(far); layer.on = false; map.triggerRepaint(); } }, 150);      // the one radar stays until the picture is there
  } else { raster.clear(); const f = engine.frame; layer.show(f && f.sweep, engine.drawn); } hudStatus(''); inspect(); map.triggerRepaint();
}
export function setSite(id, { fly = true, at = null, stay = false, to = null, plain = false, whole = false } = {}) {      // stay: do not leave the tab that is open. to: where to look, if not at the radar. plain: with the usual loop. whole: with that or more
  const land = S.radar === 'national'; if (guest && engine.site && id !== engine.site) guest = false; if (!at !== !engine.archive) closeSheet(); if (S.src !== 'site' && !stay) setSource('site');      // what the sheet tells is about another time
  if (S.deep && at !== engine.archive) deep.stop();      // the storm in 3D is one of the time that is left now
  if (at && !engine.archive) S.before = { site: engine.site, land, ...here() }; if (!at) { S.before = null; if (!S.drive && !guest) store.set('site', id); } layer.show(null); ctx.site = id; const s = sites.find(q => q[0] === id); ov.setSites(map, sites.filter(q => q[0] === id || stood(q[0], at || Date.now())), id); if (!S.drive) ov.setRings(map, s[3], s[4]); cellsFor = tables = null; cellList = []; ctx.cellsAt = 0; S.motion = null; ov.setCells(map, []); opts();
  if (fly) map.flyTo({ center: to || [s[4], s[3]], zoom: to ? 7.8 : Math.max(6.4, Math.min(here().zoom, 8.5)), speed: 1.6 });
  engine.open(id, at, plain, whole); if (S.deep) deep.moved(); stretch = at ? engine.span : null; alerts.past(at, stretch || []); obs.past(at, s, stretch); overlay(); cells(); closer();
}
// The loop of a past storm got longer than what was asked for around it: the warnings, airports and tracked storms of the rest.
let stretch = null; function reach() { const at = engine.archive; if (!at || !stretch) return; const [a, b] = engine.span; if (a >= stretch[0] && b <= stretch[1]) return; stretch = [Math.min(a, stretch[0]), Math.max(b, stretch[1])]; alerts.past(at, stretch); obs.past(at, engine.siteInfo(), stretch); obs.load(); cellsFor = null; cells(); }
// Leaving a past storm goes back to the radar and view you came from, or to the national map (land).
export function goLive() { const b = S.before; setSite(b ? b.site : engine.site, { fly: false }); if (b) map.flyTo({ center: b.center, zoom: b.zoom, speed: 2.2 }); else map.jumpTo(here()); if (b && b.land) setSource('national'); }      // the second one moves nothing that is not moving already, but the view is kept together with its radar
function closer() {                                               // panned away from this radar, or off the edge of a map: offer what sees this place
  const e = $('#hud-near'), c = map.getCenter(), cur = engine.siteInfo(); let to = null, text = '';
  if (S.src === 'site' && S.tab === 'radar' && !engine.archive && cur && map.getZoom() > 6) { const b = nearest(c.lat, c.lng), d = inverse(c.lat, c.lng, cur[3], cur[4]).d; if (b.s[0] !== cur[0] && d > b.d * 1.3 + 45e3 && b.d < 3e5) { to = ['site', b.s[0]]; text = `Closer radar: ${b.s[0]}, ${b.s[1]}`; } }
  else if (S.tab === 'models' && S.src === 'model' && models.shown && !models.value(c.lng, c.lat)) { to = ['model', 'gfs']; text = `${MODELS[models.shown.model].n} does not reach here. Show GFS`; }
  else if (S.tab === 'satellite' && S.src === 'satellite' && !reaches(item(), c)) { to = seeing(item(), c); text = to ? `${item().sides ? SIDES[side()].n : item().n} does not reach here. Show ${pictures[to[1]].n === item().n ? SIDES[to[2]].n : pictures[to[1]].n}` : 'No satellite picture reaches here'; }
  e.hidden = !text; if (text && text !== e.textContent) e.textContent = text; e.to = to; const off = !!text && S.src !== 'site'; if (off !== !!S.off) { S.off = off; hud(); }      // no green dot for a map that ends before here
}
function nearer() {                                               // the offer was taken
  const [what, id, west] = $('#hud-near').to || []; if (!what) return; $('#hud-near').hidden = true;
  if (what === 'site') { setSite(id, { fly: false }); map.jumpTo(here()); }      // the map stays, but the view is kept together with its radar
  if (what === 'model') choose(id); if (what === 'picture') picture(id, west);
}
// Until somebody has chosen a picture: the first one, or where that does not reach (Alaska), GeoColor.
function first() { const h = home(), c = { lng: h.lon, lat: h.lat }; if (!store.get('pick', null)) S.pick.satellite = !reaches(pictures[0], c) && reaches(pictures[1], c) ? 1 : 0; }
function picture(i, s) {                                          // a satellite picture, and which satellite it comes from
  if (s && s !== side()) { raster.clear(); store.set('side', s); } if (i !== undefined) { S.pick.satellite = i; keep('satellite'); } raster.load(item()); chips(); paint(); closer();
}
// Two radars were moved. New Orleans: KLIX sent until November 27, 2023, and KHDC from March 23, 2024 on. Jackson, Mississippi: KJAN until April 2004, then KDGX. t: for which time.
const MOVED = { KLIX: [0, Date.UTC(2023, 10, 27, 14)], KHDC: [Date.UTC(2024, 2, 23, 21, 30), 9e15], KJAN: [0, Date.UTC(2004, 3, 12, 7)], KDGX: [Date.UTC(2004, 3, 1, 16, 45), 9e15] }, stood = (id, t) => !MOVED[id] || t >= MOVED[id][0] && t <= MOVED[id][1];
export const nearest = (lat, lon, n = 1, t = Date.now()) => { const L = sites.filter(s => stood(s[0], t)).map(s => ({ s, ...inverse(lat, lon, s[3], s[4]) })).sort((a, b) => a.d - b.d); return n === 1 ? L[0] : L.slice(0, n); };

export function sheet(title, html, { peek = false, onclose } = {}) {
  const s = $('#sheet'); if (S.onclose) { const f = S.onclose; S.onclose = null; f(); }
  $('#sheet-t').textContent = title; $('#sheet-b').innerHTML = hand(html); $('#sheet-b').scrollTop = 0; s.classList.toggle('peek', peek); s.classList.add('on'); const over = !peek && !desk(); if (flow) flow.hold(over); $('#scrim').classList.toggle('on', over); S.onclose = onclose || null; if (web) { web.room(); web.opened(s); } return $('#sheet-b');
}
export function closeSheet() { if (flow) flow.hold(false); $('#sheet').classList.remove('on'); $('#scrim').classList.remove('on'); if (S.onclose) { const f = S.onclose; S.onclose = null; f(); } if (web) { web.room(); web.closed($('#sheet')); } }

// One map serves every tab. The radar comes back just as it was left. The others open on the same place from further out,
// and come back as they were left too, unless the map has gone somewhere else in the meantime.
const LOOK = { radar: 'near', satellite: 'wide', models: 'wide', outlook: 'far' }, OUT = { wide: 5, far: 4.3 }, views = {};
let turning = false, look = 'near', going = null, moved = false;                      // moved: by a finger, on the tab that is open
export const here = () => going || { center: map.getCenter(), zoom: map.getZoom() };
const middle = () => web && web.middle() || map.getCenter();             // what is kept of the place: on a computer the middle as it is without the panel beside the map
function turn(name, now) {
  const to = LOOK[name]; if (!to || to === look) return; const v = views[to], same = v && Math.hypot((v.by.lng - now.center.lng) * .77, v.by.lat - now.center.lat) < .5;
  const go = v && (to === 'near' || same) ? { center: v.center, zoom: v.zoom } : { center: now.center, zoom: v ? v.zoom : Math.min(OUT[to], now.zoom) };
  views[look] = { ...now, by: go.center }; look = to; moved = false; map.easeTo({ ...go, duration: 500 }); going = map.isMoving() ? go : null;
}
export function tab(name) {
  if (desk() && web.side(name)) return;                            // there the warnings and the forecast stand beside the map, which stays
  if (name !== S.tab) closeSheet(); if (name !== 'radar') { if (S.deep) deep.stop(); if (S.choosing) deep.leave(); } if (!/^(alerts|forecast)$/.test(name)) S.last = name; S.tab = name; document.body.dataset.tab = name;
  for (const b of $$('#tabs button')) b.toggleAttribute('aria-current', false), b.dataset.tab === name && b.setAttribute('aria-current', 'page');
  if (outlook) {
    outlook.show(name === 'outlook'); const src = TABS[name] ? TABS[name]() : S.src, see = name !== 'outlook', now = here(); if (src !== S.src) { turning = true; try { setSource(src); } finally { turning = false; } } split.sync(true);      // turn() looks after the zoom
    layer.on = S.src === 'site' && see; modelLayer.on = S.src === 'model' && see; raster.hide(!see); map.triggerRepaint(); paint(); closer(); overlay();
    turn(name, now); air();
  }
  if (name === 'alerts') alerts.page(); if (name === 'forecast') forecast.page(); if (TABS[name]) requestAnimationFrame(() => { legend(); deckHeight(); });
}

function satSheet() {
  const row = (d, n, s, on) => `<button class="row" ${d}><span class="g"><b>${n}</b><small>${s}</small></span>${on ? '<svg style="color:var(--wheat)"><use href="#i-check"/></svg>' : ''}</button>`;
  sheet('Satellite', pictures.map((p, i) => row(`data-i="${i}"`, p.n, p.about, p === item())).join('') + '<h3 class="h">Which satellite, for GeoColor and Dust</h3>' + Object.entries(SIDES).map(([k, v]) => row(`data-side="${k}"`, v.n, v.about, k === side())).join('') + '<p class="mute small" style="padding-top:12px">The other pictures join both satellites together.</p>').onclick = e => {
    const a = e.target.closest('button[data-side]'), b = e.target.closest('button[data-i]'); if (!a && !b) return; closeSheet(); picture(b ? +b.dataset.i : undefined, a && a.dataset.side);
  };
}
function sourceSheet() {
  const row = (d, icon, n, s, end) => `<button class="row" ${d}><svg><use href="#i-${icon}"/></svg><span class="g"><b>${n}</b><small>${s}</small></span>${end}</button>`, on = '<svg style="color:var(--wheat)"><use href="#i-check"/></svg>', go = '<svg><use href="#i-right"/></svg>';
  sheet('Show on the map', row('data-src="site"', 'radar', 'One radar', 'Full detail from a single dish: velocity, rotation, tilts', S.src === 'site' ? on : '') + row('data-src="national"', 'outlook', 'National', 'Every place from the radar that sees it best. Also the wind: velocity and speed', S.src === 'national' ? on : '')
    + row('data-tab="models"', 'models', 'Models', 'What the forecast models expect, hour by hour', go) + row('data-tab="satellite"', 'satellite', 'Satellite', 'Clouds seen from space', go) + (S.src === 'site' ? '<h3 class="h">Radar</h3>' + siteRows() : '')).onclick = e => {
    const a = e.target.closest('button[data-src]'), b = e.target.closest('[data-site]'), t = e.target.closest('button[data-tab]');      // the page itself carries marks of the same names
    if (a) { closeSheet(); setSource(a.dataset.src); } if (b) { closeSheet(); use(b.dataset.site); } if (t) tab(t.dataset.tab);
  };
}
const use = id => setSite(id, view() === 'past' ? { at: odds.time()[0] } : {});      // another radar for what is on screen: a past storm stays at its time
const siteRows = () => { const c = map.getCenter(); return nearest(c.lat, c.lng, 6, view() === 'past' ? engine.archive : undefined).map(({ s, d }) => `<button class="row" data-site="${s[0]}"><span class="num" style="width:54px">${s[0]}</span><span class="g">${esc(s[1])}, ${s[2]}</span><span class="mute">${Math.round(d / MI)} mi</span></button>`).join('') + '<p class="mute small" style="padding:10px 0">Or tap any ring on the map to use that radar.</p>'; };

function siteSheet() { if (S.src === 'model') return modelSheet(); if (S.src === 'satellite') return satSheet(); if (S.src !== 'site') return sourceSheet(); const s = engine.siteInfo(); sheet('Choose a radar', siteRows() + `<div class="btns"><button class="btn alt" data-x="near">Nearest to me</button><button class="btn alt" data-x="hist"><svg><use href="#i-clock"/></svg>Past storms</button></div>`).onclick = e => { const b = e.target.closest('[data-site]'), x = e.target.closest('[data-x]'); if (b) { closeSheet(); use(b.dataset.site); } if (x && x.dataset.x === 'near') { closeSheet(); const h = ctx.me || ctx.places[0] || HOME; if (h) setSite(nearest(h.lat, h.lon).s[0]); else locate(); } if (x && x.dataset.x === 'hist') openHistory(); }; }

function layersSheet() {
  const rows = [['warnings', 'Warnings', 'Tornado, severe, flash flood and other polygons'], ['watches', 'Watches', 'Tornado and severe thunderstorm watch counties'], ['cells', 'Storm tracks', 'Each cell with its next hour, hail and rotation markers'], ['mds', 'Mesoscale discussions', 'Where the Storm Prediction Center is looking'], ['reports', 'Storm reports', 'Tornado, hail and wind reports, last 6 hours'], ['lightning', 'Lightning', 'Strike density, last 15 minutes'], ['sites', 'Radar sites', ''], ['rings', 'Range rings', '50, 100 and 150 miles'], ['roads', 'Highways', ''], ['counties', 'County lines', '']];
  const sw = (k, on, n, s) => `<button class="row" role="switch" aria-checked="${on}" data-k="${k}"><span class="g"><b>${n}</b>${s ? `<small>${s}</small>` : ''}</span><i class="sw"></i></button>`;
  const now = view(), note = now === 'model' ? 'Warnings, storms and radar sites are about now, so they are not drawn on forecast maps.' : now === 'past' ? 'Watches, reports and lightning are about now, so they are not drawn on a past storm.' : '';
  const b = sheet('Layers', (TABS[S.tab] ? `<button class="row" data-x="playback"><span class="g"><b>Playback</b><small>${inWords()}</small></span><svg><use href="#i-right"/></svg></button>` : '') + (S.tab === 'radar' && S.src === 'site' ? `<div class="row"><span class="g"><b>Split screen</b><small>Several measurements side by side</small></span><div class="seg" role="group" aria-label="How many maps" style="width:${split.most > 2 ? 186 : 136}px">${[[1, 'One'], [2, 'Two'], [4, 'Four']].filter(q => q[0] <= split.most).map(([n, t]) => `<button data-split="${n}" aria-pressed="${n === split.n}">${t}</button>`).join('')}</div></div>` : '') + (TABS[S.tab] ? `<button class="row" data-x="wind"><span class="g"><b>Wind particles</b><small>${flow.on ? 'On' : 'Off'} here. Where the wind comes from, height, color</small></span><svg><use href="#i-right"/></svg></button>` : '') + (ov.fits('metars', now) ? `<div class="row two"><button class="g" data-x="metars"><b>METARs</b><small>Airport weather. <span style="color:var(--wheat)">Choose what to show</span></small></button><button role="switch" aria-checked="${settings.layers.metars}" aria-label="METARs" data-k="L.metars"><i class="sw"></i></button></div>` : '') + `<button class="row" data-x="tornado"><span class="g"><b>Tornado tools</b><small>AI tornado ID, size, storm odds, paths, archive</small></span><svg><use href="#i-right"/></svg></button>` + (ov.fits('fronts', now) ? `<div class="row two"><button class="g" data-x="fronts"><b>Weather boundaries</b><small><span id="fr-note">${fronts.note()}</span>. <span style="color:var(--wheat)">What they mean</span></small></button><button role="switch" aria-checked="${settings.layers.fronts}" aria-label="Weather boundaries" data-k="L.fronts"><i class="sw"></i></button></div>` : '') + rows.filter(([k]) => ov.fits(k, now)).map(([k, n, s]) => sw('L.' + k, settings.layers[k], n, s)).join('') + (note ? `<p class="mute small" style="padding-top:10px">${note}</p>` : '') + (desk() ? '' : `<h3 class="h">In the car</h3><button class="row" data-x="car"><span class="g"><b>${say('Drive mode and Android Auto', 'Drive mode')}</b><small>How ${say('to set it up', 'it works')}, and a practice drive</small></span><svg><use href="#i-right"/></svg></button>`) + `<h3 class="h">Radar picture</h3>${sw('smooth', settings.smooth, 'Smooth', 'Blend between gates. Off shows the raw data')}${sw('unfold', settings.unfold, 'Unfold velocity', 'Fixes speeds beyond what the radar can measure directly')}
    <label class="row"><span class="g"><b>Strength</b><input type="range" min=".3" max="1" step=".05" value="${settings.opacity}" data-r="opacity"></span></label><label class="row"><span class="g"><b>Hide echoes below <output id="fl">${settings.floor}</output> dBZ</b><input type="range" min="-20" max="35" step="5" value="${settings.floor}" data-r="floor" aria-label="Hide echoes below, in dBZ"></span></label>
    <h3 class="h">Units and data</h3><div class="row"><span class="g"><b>Wind speed on the maps</b></span><div class="seg" style="width:150px">${['kt', 'mph'].map(u => `<button data-u="${u}" aria-pressed="${settings.radarWind === u}">${u}</button>`).join('')}</div></div>${sw('utc', settings.utc, 'Times in UTC', '')}${web ? sw('lite', settings.lite, 'Save data', 'Loads less by itself, for mobile data or a hotspot') : ''}
    <h3 class="h">Where it all comes from</h3><p class="mute small" style="padding-bottom:8px">Radar: NOAA NEXRAD Level II, by way of Unidata and Amazon's open data program. Warnings, forecasts and discussions: National Weather Service. While its server is down, its warnings come by way of the Iowa Environmental Mesonet. Outlooks: Storm Prediction Center. National radar: NOAA's map of all radars (MRMS) and NEXRAD Level III, by way of NOAA's and Unidata's open data programs. Which hills hide a radar's view was worked out from the terrain tiles on AWS (3DEP, GMTED2010 and SRTM data courtesy of the U.S. Geological Survey, ETOPO1 by NOAA, INEGI, and information licensed under the Open Government Licence – Canada), and produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. Echo tops: NOAA's radars (Level III) and its map of all radars, or worked out by this app from the full scan. Rain totals, storm tracks and reports: Iowa Environmental Mesonet. METARs: National Weather Service and Iowa Environmental Mesonet. The AI tornado ID and the guesses of the wind and the size learned from NEXRAD scans, from the Storm Prediction Center's tornado database and from winds that radar trucks measured, with the air around those from ERA5 (Copernicus Climate Change Service). They also go by the National Weather Service's tornado warnings and by NOAA's RAP model. Storm odds: NOAA/CIMSS ProbSevere, by way of NOAA's open data program. Tornado paths: worked out by this app from the National Weather Service's warnings and NOAA's rotation tracks (MRMS). Weather boundaries: surface analysis of NOAA's Weather Prediction Center, by way of the Iowa Environmental Mesonet. Archive of tornadoes: NOAA's Storm Prediction Center, and the Weather Service's damage surveys and reports by way of the Iowa Environmental Mesonet. Satellite: NOAA nowCOAST and NASA GIBS, from the GOES satellites. Precipitation type: worked out by this app from NOAA's HRRR, RAP and GFS models and from the radar. Forecast maps: HRRR, RRFS and GFS from NOAA's open data program; ECMWF and ECMWF AI (AIFS) contain modified ECMWF open data, © ECMWF, licensed CC BY 4.0. Lightning: NOAA nowCOAST. HRRR profiles: Open-Meteo. Map: Natural Earth, US Census, GeoNames, and up close © OpenStreetMap contributors, OpenMapTiles and OpenFreeMap. It is drawn by MapLibre.${say(" Hook Echo Map, the small app for the car, uses Google's Android libraries and the Kotlin library (Apache License 2.0).", '')}</p>`);
  b.onclick = e => {
    const r = e.target.closest('[data-k]'), u = e.target.closest('[data-u]'), n = e.target.closest('[data-split]'); if (n) return split.set(+n.dataset.split);
    if (r) { const on = r.getAttribute('aria-checked') !== 'true', k = r.dataset.k; r.setAttribute('aria-checked', on); if (k.startsWith('L.')) { settings.layers[k.slice(2)] = on; overlay(); refreshLayers(); } else { settings[k] = on; if (k === 'unfold') engine.redo(/^(VEL|ROT)$/, true); if (k === 'lite') meter(); opts(); paint(); } }
    if (e.target.closest('[data-x=wind]')) return flow.options(); if (e.target.closest('[data-x=playback]')) return playback.open(); if (e.target.closest('[data-x=metars]')) return obs.options(); if (e.target.closest('[data-x=tornado]')) return ctx.tornado.open(); if (e.target.closest('[data-x=fronts]')) return fronts.open(); if (e.target.closest('[data-x=car]')) return carSheet();
    if (u) { settings.radarWind = u.dataset.u; $$('[data-u]', b).forEach(x => x.setAttribute('aria-pressed', x === u)); paint(); obs.tune(); }
    saveSettings(); if (S.deep) deep.tuned();
  };
  b.oninput = e => { const k = e.target.dataset.r; if (!k) return; settings[k] = +e.target.value; if (k === 'floor') $('#fl').textContent = settings.floor; opts(); saveSettings(); if (S.deep) deep.touch(); };
  b.onchange = e => { if (e.target.dataset.r !== 'floor') return; if (S.deep) deep.tuned(); engine.redo(/^(RHO|ZDR)$/); if (wide()) round++; if (S.src === 'national' && raster.it && /^(REF|TYPE)$/.test(raster.it.id)) raster.load(raster.it); };
}
export function opts() {
  let st = null; const m = settings.stormAuto && S.motion ? S.motion : { from: settings.stormDir, kt: settings.stormKt }; const to = (m.from + 180) * RAD; st = [Math.sin(to) * m.kt * KT, Math.cos(to) * m.kt * KT]; S.stormNow = m;
  layer.set({ alpha: settings.opacity, smooth: settings.smooth ? 1 : 0, floor: settings.floor <= -20 ? -99 : settings.floor, storm: st }); if (raster && raster.i >= 0) { raster.smooth(); raster.go(raster.i); } fade(); air();
}

// While the hour asked for is still on its way (or did not come), the map of another hour stays up, but faint.
function fade() { modelLayer.set({ alpha: settings.opacity * (models && models.wait && models.shown && !models.ready(models.i) ? .3 : 1) }); }

/* ---------- storm cells, reports, discussions, lightning ---------- */
let cellsFor = null, cellList = [], tables = null;               // tables: for a past storm, what this radar tracked in each of its scans
// On the road only the storms a driver should know of are marked, without their numbers.
const mark = () => ov.setCells(map, S.drive ? cellList.filter(strong).map(c => ({ ...c, id: '' })) : cellList), marks = () => { ctx.cellsAt = Date.now(); mark(); if (S.deep) deep.moves(); };
export async function cells(need = S.deep) {
  const past = engine.archive; if (S.src !== 'site' && (past || !ov.fits('cells', view())) || !need && !S.drive && !settings.layers.cells && !split.shows('SRV') && !(past && split.shows('VEL', 'ROT'))) return;
  const id = engine.site.slice(1), site = engine.site; if (cellsFor && cellsFor.id === id && (past || Date.now() - cellsFor.t < 15e4)) return mark(); cellsFor = { id, t: Date.now() }; if (past) return cellsThen(past, id, site); if (!past && cellList.some(c => Date.now() - c.t > 25 * 6e4)) { cellList = []; ov.setCells(map, []); }
  try { const j = await net('https://mesonet.agron.iastate.edu/geojson/nexrad_attr.py', { timeout: 25000, cache: 120 }); if (engine.site === site && !engine.archive) useCells(j, id); } catch { cellsFor = null; }
}
const cellOf = (p, lon, lat, t) => ({ id: p.storm_id, lon, lat, from: +p.drct, kt: +p.sknt, tvs: p.tvs && p.tvs !== 'NONE' ? 1 : 0, meso: p.meso && p.meso !== 'NONE' ? 1 : 0, mesoRank: p.meso, posh: +p.posh, poh: +p.poh, size: +p.max_size || 0, vil: +p.vil || 0, dbz: +p.max_dbz, top: +p.top || 0, t });
async function cellsThen(past, id, site) {
  const span = stretch; try {
    const day = ms => isoUTC(ms).slice(0, 16) + 'Z', x = await net(`https://mesonet.agron.iastate.edu/cgi-bin/request/gis/nexrad_storm_attrs.py?fmt=csv&radar=${id}&sts=${day(stretch[0])}&ets=${day(stretch[1])}`, { as: 'text', timeout: 25000, cache: 86400 }); if (engine.site !== site || engine.archive !== past || stretch !== span) return;      // the loop is longer by now, and its table on the way
    const M = new Map(); for (const r of csv(x.replace(/^.*/, h => h.toLowerCase()))) { const v = r.valid, t = Date.UTC(+v.slice(0, 4), v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(8, 10), +v.slice(10, 12)); if (t && r.lat) M.set(t, [...(M.get(t) || []), cellOf(r, +r.lon, +r.lat, t)]); }
    tables = [...M].sort((a, b) => a[0] - b[0]); const near = tables.reduce((a, b) => !a || Math.abs(b[0] - past) < Math.abs(a[0] - past) ? b : a, null); if (near) { S.motion = motion(near[1]); engine.hint(fromStorms(S.motion)); opts(); }      // one movement for the whole replay, so that storm-relative velocity does not flicker
    then(); paint();
  } catch { cellsFor = null; }
}
// In the replay of a past storm the warnings and the tracked storms go with the scan on screen.
function then() {
  const f = engine.frame; if (!engine.archive || !f) return; const t = f.sweep ? f.sweep.start : f.t; if (!S.drive) alerts.scan(t); obs.scan(t); if (!tables) return;
  const b = tables.reduce((a, b) => !a || Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a, null), L = b && Math.abs(b[0] - t) < 8 * 6e4 ? b[1] : []; if (L !== cellList && L.length + cellList.length) { cellList = L; marks(); }
}
function useCells(j, id) {
  cellList = j.features.filter(f => f.properties.nexrad === id).map(f => cellOf(f.properties, ...f.geometry.coordinates, Date.parse(f.properties.valid))).filter(c => !(Date.now() - c.t > 25 * 6e4));
  marks(); S.motion = motion(cellList); engine.hint(fromStorms(S.motion)); opts(); paint();
}
async function mds() { try { const j = await net('https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/spc_mesoscale_discussion/MapServer/0/query?where=1%3D1&outFields=*&f=geojson'); ctx.mds = j.features.filter(f => f.properties.name && f.properties.name !== 'NoArea' && f.geometry).map(f => ({ ...f, properties: { n: f.properties.name.replace(/^.*?(\d+)\D*$/, 'MD $1'), num: (/(\d+)/.exec(f.properties.name) || [])[1] } })); ov.put(map, 'md', ctx.mds); } catch { /* next time */ } }
const KIND = { T: 'T', C: 'T', H: 'H', G: 'W', D: 'W', O: 'W', N: 'W', F: 'F', E: 'F', S: 'S', s: 'S', 5: 'S' };
async function reports() { try { const j = await net('https://mesonet.agron.iastate.edu/geojson/lsr.geojson?hours=6', { timeout: 25000, cache: 240 }); useReports(j); } catch { /* next time */ } }
const said = t => t.replace(/^NON-TSTM WND/i, 'Wind').replace(/^MARINE TSTM WIND/i, 'Marine thunderstorm wind').replace(/TSTM WND/i, 'Thunderstorm wind').replace(/\bGST\b/i, 'gust').replace(/\bDMG\b/i, 'damage').toLowerCase().replace(/^./, c => c.toUpperCase());
const useReports = j => ov.put(map, 'lsr', j.features.map(f => { const p = f.properties, k = KIND[p.type] || 'O'; return { ...f, properties: { k, s: k === 'T' ? 0 : k === 'H' || k === 'W' ? 1 : 2, i: JSON.stringify({ x: said(p.typetext || 'Report'), m: p.magnitude, u: p.unit, c: p.city, y: p.county, s: p.state, r: (p.remark || '').replace(/&&/g, '').trim(), o: p.source, t: p.valid }) } }; }));
function lightning(on) {
  const has = map.getSource('ltg'); if (has) { map.removeLayer('ltg'); map.removeSource('ltg'); } if (!on) return;
  map.addSource('ltg', { type: 'raster', tileSize: 256, tiles: [`img://nowcoast.noaa.gov/geoserver/observations/lightning_detection/ows?service=WMS&version=1.3.0&request=GetMap&layers=ldn_lightning_strike_density&styles=&format=image/png&transparent=true&crs=EPSG:3857&width=256&height=256&bbox={bbox-epsg-3857}&b=${Math.floor(Date.now() / 3e5)}`] });
  map.addLayer({ id: 'ltg', type: 'raster', source: 'ltg', layout: { visibility: ov.fits('lightning', view()) ? 'visible' : 'none' }, paint: { 'raster-opacity': .9, 'raster-fade-duration': 0, 'raster-hue-rotate': S.src === 'satellite' ? 270 : 0 } }, 'over-radar');      // violet over the cloud pictures: yellow and red mean cold tops there
}
function refreshLayers() { const L = settings.layers; if (L.cells) cells(); if (L.mds) mds(); if (L.reports) reports(); if (!!map.getSource('ltg') !== L.lightning) lightning(L.lightning); alerts.draw(); obs.load(); }

function cellSheet(p) {
  const c = cellList.find(x => x.id === p.id) || p, to = (c.from + 180) % 360, past = engine.archive, at = min => (c.t || Date.now()) + min * 6e4, ahead = x => at(x.min) > Date.now() - 6e4, eta = past ? [] : arrivals(c.lat, c.lon, c.from, c.kt, 90).filter(ahead), h = ctx.me || ctx.places[0] || HOME, way = h && !past && pathTo(c.lat, c.lon, c.from, c.kt, h.lat, h.lon), me = way && ahead(way) && way;
  sheet('Storm ' + c.id, `<p class="mute">Seen by ${engine.site} at ${clock(c.t)}</p><div>${c.tvs ? '<span class="tag hot">Tornado vortex signature</span>' : ''}${c.meso ? `<span class="tag" style="background:#ffe24a;color:#221">Rotation${/^\d+/.test(c.mesoRank) ? ', strength ' + parseInt(c.mesoRank) + ' of 25' : ''}</span>` : ''}${c.size ? `<span class="tag">Hail to ${c.size} in</span>` : ''}${c.posh ? `<span class="tag">Severe hail chance ${c.posh}%</span>` : ''}<span class="tag">${c.dbz} dBZ</span><span class="tag">Top ${Math.round(c.top)},000 ft</span><span class="tag">VIL ${Math.round(c.vil)}</span></div><div id="s-odds"></div>
    <h3 class="h">${c.kt > 3 ? `Moving ${compass(to)} at ${Math.round(c.kt * 1.15078)} mph` : c.kt > 0 ? 'Nearly stationary' : 'Movement not known yet'}</h3>${me ? `<p style="margin-bottom:8px">On this track it ${me.off < 5000 ? 'passes over' : `passes ${Math.round(me.off / MI)} mi ${me.side} of`} you around <b>${clock(at(me.min))}</b>.</p>` : ''}${eta.length ? eta.map(a => `<div class="row"><span class="num" style="width:76px">${clock(at(a.min))}</span><span class="g">${esc(a.n)}</span><span class="mute" data-at="${at(a.min)}">${left(at(a.min))}</span></div>`).join('') : past ? '' : `<p class="mute">${c.kt > 0 ? 'No towns on its path in the next 90 minutes.' : 'The radar has only just told this storm apart. Its path comes with one of the next scans.'}</p>`}`, { peek: true }).onclick = e => { if (e.target.closest('[data-x=odds]')) odds.detail(odds.hit); };
  odds.fill(odds.there(c.lat, c.lon, 8e3, past ? 0 : c.t || Date.now()));      // in a past storm the same odds as at the sign on the map
}
const left = t => Math.max(0, Math.round((t - Date.now()) / 6e4)) + ' min';
// Towns within about 5 miles of a storm's straight-line path, in order of arrival.
export function arrivals(lat, lon, from, kt, mins, list) {
  if (!(kt > 3)) return []; const out = [], v = kt * KT * 60, to = from + 180;
  for (const [n, st, x, y, pop] of list || ctx.towns || []) { if (Math.abs(y - lat) > 2 || Math.abs(x - lon) > 2.6) continue; const { d, az } = inverse(lat, lon, y, x), a = (az - to) * RAD, along = d * Math.cos(a), off = Math.abs(d * Math.sin(a)); if (along > 1500 && off < 8000 && along / v <= mins) out.push({ n: n + ', ' + st, min: along / v, pop, off }); }
  return out.sort((a, b) => b.pop - a.pop).slice(0, 9).sort((a, b) => a.min - b.min);
}
export function pathTo(lat, lon, from, kt, y, x) { const { d, az } = inverse(lat, lon, y, x), a = (az - from - 180) * RAD, along = d * Math.cos(a), off = d * Math.sin(a); if (!(kt > 3) || along < 0 || Math.abs(off) > 32000) return null; const min = along / (kt * KT * 60); return min > 120 ? null : { min, off: Math.abs(off), side: compass(from + 180 + (off > 0 ? -90 : 90)) }; }

/* ---------- touch ---------- */
let held = false;                                                 // a finger was held on the map and has opened the tools there. Some browsers send a tap when it is lifted, and that would close them again
function tapMap(e) {
  if (slice.active || S.drive || held) return; S.tapped = e.originalEvent.timeStamp; if (S.choosing) return deep.pick(e); const box = 14, q = [[e.point.x - box, e.point.y - box], [e.point.x + box, e.point.y + box]], ids = l => l.filter(i => map.getLayer(i));
  // What is right under the finger counts first, an airport too, then what is close to it, and of several of a kind the most dangerous one. The ring of the radar on screen does nothing, so it is not in the way.
  const at = p => map.queryRenderedFeatures(p, { layers: ids(['tor-i', 'odds-i', 'cells-i', 'lsr-i', 'sites-i']) }).filter(f => f.layer.id !== 'sites-i' || f.properties.id !== engine.site), under = at(e.point), field = map.queryRenderedFeatures(e.point, { layers: ids(['obs-c', 'obs-d']) }).some(f => map.project(f.geometry.coordinates).dist(e.point) < 10), near = under.length || field ? under : at(q), by = l => near.filter(f => f.layer.id === l).sort((a, b) => (b.properties.p || 0) - (a.properties.p || 0))[0];
  if (S.tab === 'outlook') return outlook.tap(e);
  if (S.src === 'model') { const v = modelAt(e.lngLat.lng, e.lngLat.lat); if ($('#sheet').classList.contains('peek')) closeSheet(); return v && !(web && web.reads()) && toast(v.text); }
  const t = by('tor-i'); if (t) return finder.tap(t.geometry.coordinates); const p = by('odds-i'); if (p && odds.tap(p.properties.id, p.geometry.coordinates)) return;
  // Paths: their numbers and reports count as signs too, and then the lines of those that are over. But a warning in effect comes before any line, also before that of the storm it is about.
  const way = (r, ...l) => map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ids(l) }); if (paths.tap(way(3, 'ways-i', 'paths-i', 'past-i', 'ways-d', 'paths-d'))) return;
  const c = by('cells-i'); if (c) return cellSheet(c.properties);
  const r = by('lsr-i'); if (r) { const p = JSON.parse(r.properties.i); return sheet(p.x, `<p><b>${esc(p.c)}</b>, ${esc(p.y)} County, ${esc(p.s)} · ${clock(Date.parse(p.t), 'day')}</p>${p.m ? `<p class="tag">${esc(p.m)} ${esc((p.u || '').toLowerCase())}</p>` : ''}<p style="margin-top:10px">${esc(p.r || '')}</p><p class="mute small" style="margin-top:8px">Reported by ${esc(p.o || 'unknown')}</p>`, { peek: true }); }
  // An airport is met by its numbers too. Where it shares its place with a radar, the ring is the radar's.
  const s = by('sites-i'), o = map.queryRenderedFeatures([[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]], { layers: ids(['obs-c', 'obs-d']) }), off = f => map.project(f.geometry.coordinates).dist(e.point), a = o.sort((x, y) => off(x) - off(y))[0], dish = s && s.properties.id !== engine.site && !(a && (off(s) > 12 || off(s) > off(a) + 2)) && s;
  if (dish) return use(dish.properties.id); if (a && obs.open(a.properties.at)) return;
  const w = map.queryRenderedFeatures(e.point, { layers: ids(['warn-fill', 'watch-fill']) }), warned = view() === 'past' ? [] : w.filter(f => f.layer.id === 'warn-fill' && f.properties.p >= 80), old = () => paths.tap(way(8, 'paths-d', 'paths-l', 'paths-c', 'paths-r', 'past-d', 'past-l')) || paths.tap(way(0, 'paths-f'));
  if (!warned.length && old() || warned.length && alerts.tap(warned) || paths.tap(way(8, 'ways-d', 'ways-l', 'ways-c', 'ways-r')) || odds.touch(e.lngLat.lat, e.lngLat.lng) || warned.length && old() || paths.tap(way(0, 'ways-f')) || !w.some(f => f.layer.id === 'warn-fill' && f.properties.p >= 80) && fronts.tap(way(7, ...TAP), e.lngLat) || w.length && alerts.tap(w)) return;      // a tornado, severe thunderstorm or flash flood warning in effect comes first, then the storm itself. A flood warning can last for days, and in a replay the warnings are over: there the lines come first
  const m = ctx.mds && map.queryRenderedFeatures(q, { layers: ids(['md-l']) }); if (m && m.length) return outlook.discussion(m[0].properties.num);
  if ($('#sheet').classList.contains('peek')) closeSheet();
}
async function hold(e) { if (S.drive || slice.active) return; if (S.choosing) return deep.pick(e, true); const { lng, lat } = e.lngLat, see = S.tab !== 'outlook', n = see && S.src === 'national' && dial() ? await Promise.race([nationSays(lng, lat).catch(() => null), sleep(500)]) : null, m = see && S.src === 'model' && models.value(lng, lat), c = split.cur; openTools({ lng, lat, v: see && (split.on ? c && valueAt(lng, lat, c.s, c.product) : valueAt(lng, lat)), id: c && c.product, m, n }); }      // of several maps the one under the finger counts

export async function locate(quiet) {
  try {
    const ask = (fine, wait) => new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: fine, timeout: wait, maximumAge: quiet ? 6e5 : 3e4 }));
    const p = await ask(!quiet, 12000).catch(e => { if (e && e.code === 1) throw e; return ask(quiet, 25000); });      // the other kind of fix, in case this phone has only one
    ctx.me = { lat: +p.coords.latitude.toFixed(4), lon: +p.coords.longitude.toFixed(4) }; store.set('me', ctx.me); ov.put(map, 'me', [ov.pt(ctx.me.lon, ctx.me.lat, {})]); syncNative(); if (shows('forecast') && !forecast.place) forecast.page();
    if (S.src === 'satellite' && item().sides && raster.frames[0] && raster.frames[0].side !== side()) raster.load(item());                // the other satellite sees this place better
    if (!quiet) { own(); const n = nearest(ctx.me.lat, ctx.me.lon).s[0]; map.flyTo({ center: [ctx.me.lon, ctx.me.lat], zoom: Math.max(look === 'near' ? 8 : 6, here().zoom), speed: 1.8 }); if (n !== engine.site && S.src === 'site') setSite(n, { fly: false }); }
    return ctx.me;
  } catch (e) { if (!quiet) toast(e && e.code === 1 ? say('Location is off for this app. You can turn it on in Android settings', 'Your browser does not tell this page where you are. You can allow it in its settings for this page') : 'Could not get a location fix'); return null; }
}
// The very first fix: start from where this person is. It can take a while to come, so it leaves alone what they have chosen or moved in the meantime.
function settle(me, first) {
  if (engine.site !== first || engine.archive || moved && look === 'near') return; const c = { lng: me.lon, lat: me.lat }, n = nearest(me.lat, me.lon).s[0];
  if (look !== 'near') views.near = { ...views.near, center: c }; if (!moved) map.jumpTo({ center: c, zoom: here().zoom }); if (n !== first) setSite(n, { fly: false, stay: true });
}
// The browser version may be open in two windows, so only what was changed in this one goes into the list. had: the places as this window last read or wrote them.
let had = JSON.stringify(ctx.places);
export function savePlaces() {
  const old = JSON.parse(had), now = store.get('places', old), has = (L, p) => L.some(q => q.n === p.n && q.lat === p.lat && q.lon === p.lon), other = JSON.stringify(ctx.places) !== had;
  ctx.places = [...ctx.places.filter(p => has(now, p) || !has(old, p)), ...now.filter(p => !has(old, p) && !has(ctx.places, p))]; const ok = store.set('places', ctx.places); if (ok) had = JSON.stringify(ctx.places); spots(); syncNative();
  if (!ok && web && other) setTimeout(() => toast('This browser keeps nothing for this page, so the places are gone when you close it', 6000), 3000);
}
const spots = () => ov.put(map, 'places', ctx.places.map(p => ov.pt(p.lon, p.lat, { n: p.n.split(',')[0] })));
// Another window has changed the places, the own position or the alerts
function adopt() {
  const L = store.get('places', ctx.places), me = store.get('me', ctx.me), moved = JSON.stringify(L) !== had; if (moved) { ctx.places = L; had = JSON.stringify(L); spots(); } if (me && (!ctx.me || me.lat !== ctx.me.lat || me.lon !== ctx.me.lon)) { ctx.me = me; ov.put(map, 'me', [ov.pt(me.lon, me.lat, {})]); }
  syncNative(); if (window.onNative) window.onNative(); if (moved) { alerts.refresh(); forecast.listed(); }
}
export function syncNative() { const n = native || web && web.watch; if (n && n.setAlerts) n.setAlerts(JSON.stringify({ ...store.get('push', { on: false }), places: [...(ctx.me && store.get('push', {}).me !== false ? [{ n: 'your location', ...ctx.me }] : []), ...ctx.places] })); }
export const deckHeight = () => {
  document.documentElement.style.setProperty('--deck', (desk() && S.tab === 'outlook' ? $('#odeck').offsetHeight : foot()) + 'px'); if (web) web.room(); if (split) split.fit();
  const e = $('#side'), L = document.body.classList; L.remove('low'); if (e.scrollHeight > e.clientHeight + 1) L.add('low');      // not enough room for all of its buttons: the one for 3D makes some, see app.css
};

const tilt = d => { if (untilted()) return; const tl = engine.tilts(), i = tiltIndex(tl) + d; if (tl[i] !== undefined) { engine.setTilt(i === 0 ? null : tl[i]); $('#tilt-v').textContent = tl[i].toFixed(1) + '°'; } };

function wire() {
  $('#tabs').onclick = e => { const b = e.target.closest('button'); if (b) tab(b.dataset.tab); };
  $('#hud-main').onclick = () => S.tab === 'outlook' ? outlook.read() : siteSheet(); $('#hud-status').onclick = () => again(); $('#hud-wind').onclick = () => flow.options();
  $('#hud-old').onclick = () => { alerts.refresh(); toast('Checking the Weather Service'); }; addEventListener('online', () => { meter(); if (ctx.retry) ctx.retry(); }); if (navigator.connection && navigator.connection.addEventListener) navigator.connection.addEventListener('change', meter);
  $('#hud-alert').onclick = () => tab('alerts'); $('#hud-tor').onclick = () => finder.tapped(); $('#hud-near').onclick = nearer; $('#hud-past').onclick = e => e.target.closest('[data-x=off]') ? archive.clear() : archive.show(archive.on && archive.on.Q ? 'maybe' : 'real', archive.on && archive.on.q);
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return; const a = b.dataset.act;
    if (a === 'close') closeSheet(); if (a === 'layers') layersSheet(); if (a === 'locate') locate(); if (a === 'source') S.src === 'satellite' ? satSheet() : sourceSheet(); if (a === 'tools') openTools(); if (a === 'tornado') ctx.tornado.open(); if (a === 'wind') flow.toggle(); if (a === 'split') split.toggle(); if (a === 'metars') obs.options(); if (a === 'drive') drive.start(); if (a === 'earlier' || a === 'later') hop(a === 'later' ? 1 : -1); if (a === 'deep') deep.start();
    if (a === 'tilt-up' || a === 'tilt-down') tilt(a === 'tilt-up' ? 1 : -1);
  });
  $('#scrim').onclick = closeSheet;
  $('#chips').onclick = e => { const b = e.target.closest('[data-p]'); if (!b) return; if (S.src === 'site') { if (S.deep) return deep.choose(b.dataset.p); if (b.dataset.p === 'TYPE' && engine.archive && engine.archive < engine.since) return toast(`What was falling is only known from ${clock(engine.since, 'date')} on`, 5000); split.choose(b.dataset.p); if (/^(SRV|VEL|ROT)$/.test(b.dataset.p)) cells(); air(); } else if (S.src === 'model') return choose(undefined, b.dataset.p); else { S.pick[S.src] = +b.dataset.p; keep(S.src); raster.load(item()); closer(); } chips(); paint(); };
  $('#which').onclick = e => { const b = e.target.closest('[data-m]'); if (b) choose(b.dataset.m); };
  $('#play').onclick = () => play(); $('#now').onclick = () => { if (S.src === 'site' && engine.archive) return goLive(); play(false); goTo(S.src === 'model' ? soon() : frames().length - 1); };
  const sc = $('#scrub'); let down = false; sc.onpointerdown = e => { down = true; sc.setPointerCapture(e.pointerId); play(false); if (S.src === 'site') engine.history(); else if (S.src !== 'model') raster.all(); scrubTo(e.clientX); }; sc.onpointermove = e => down && scrubTo(e.clientX); sc.onpointerup = sc.onpointercancel = () => { down = false; };
  sc.onkeydown = e => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k) goTo(clamp(T().i + k, 0, frames().length - 1)); };
  // A finger that comes down on a slider on its way through a page moves it at once, before the page begins to scroll with it (pointercancel). Then the slider goes back to where it was.
  const sh = $('#sheet'), hd = $('#sheet > header'); let slid = null; sh.addEventListener('pointerdown', e => { const i = e.target; slid = i.type === 'range' ? [i, i.value] : null; }, true); sh.addEventListener('pointercancel', () => { if (!slid) return; const [i, v] = slid; slid = null; if (i.value === v) return; i.value = v; for (const k of ['input', 'change']) i.dispatchEvent(new Event(k, { bubbles: true })); }, true);
  let y0 = null; sh.addEventListener('click', e => { if (e.timeStamp - S.tapped < 500) { e.stopPropagation(); e.preventDefault(); } }, true);      // a second tap right after one on the map is meant to zoom in, not for the page that has just come up under the finger. By the time of the touches: a busy phone hands them on later
  hd.onpointerdown = e => { if (desk() || e.target.closest('button')) return; y0 = e.clientY; hd.setPointerCapture(e.pointerId); sh.style.transition = 'none'; }; hd.onpointermove = e => { if (y0 !== null) sh.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; }; hd.onpointerup = hd.onpointercancel = e => { if (y0 === null) return; const d = e.clientY - y0; y0 = null; sh.style.transition = sh.style.transform = ''; if (d > 80) closeSheet(); };
  addEventListener('resize', () => { deckHeight(); if (split) split.sync(true); paint(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { meter(); alerts.refresh(); forecast.tend(); refreshLayers(); if (S.src === 'model') models.refresh(); else if (S.src !== 'site' && raster.it && Date.now() - raster.loadedAt > raster.it.every) raster.load(raster.it); paint(); air(); } });
  window.onBack = () => { const f = above(); if (f) f(); return !!f; };
  window.setInsets = (t, b) => { document.documentElement.style.setProperty('--top', t + 'px'); document.documentElement.style.setProperty('--bot', b + 'px'); deckHeight(); };
  window.openAlertId = id => { if (S.drive) return; if (id === 'list') closeSheet(); tab('alerts'); if (id !== 'list') alerts.openId(id); };      // from a notification
}
// What lies on top of the radar, and how it goes away: the back key takes one after the other. null: nothing.
const above = () => slice.active ? () => slice.stop() : $('#sheet').classList.contains('on') ? closeSheet : S.deep ? () => deep.stop() : S.choosing ? () => deep.back() : S.drive ? () => drive.stop() : S.inspect ? () => setInspect(false) : S.tab !== 'radar' ? () => tab('radar') : null;
// Tapping the message, or the connection coming back, tries what did not load once more.
function again(quiet) { falls.again(); ctx.nation.again(); if (S.src === 'model') quiet && models.frames.length ? models.refresh() : models.open(models.model, models.field); else if (S.src === 'site') { if (!engine.frames.length) engine.open(engine.site, engine.archive); else { engine.mend(); finder.mend(); split.mend(); } } else if (!quiet || raster.fail) raster.load(item()); else raster.mend(true); }
export function setInspect(on) { if (on && S.deep) deep.stop(); if (on && S.choosing) deep.leave(); S.inspect = on; document.body.classList.toggle('inspect', on); $('#bar-mark').hidden = true; inspect(); }

const heardOf = { t: 0 };      // when the last byte of any picture came in: on a slow line many wait their turn, and only when nothing at all comes any more they are given up
const isPicture = b => { const [p, q] = new Uint8Array(b, 0, Math.min(2, b.byteLength)); return p === 0x89 && q === 0x50 || p === 0xff && q === 0xd8 || p === 0x52 && q === 0x49 || p === 0x47 && q === 0x49; };      // PNG, JPEG, WebP, GIF. The phone labels every answer the same
async function pack() {                                           // the offline map file. In the browser version it comes in pieces
  const tile = ctx.tile = web ? web.tile : tiles(await (await fetch('tiles.bin')).arrayBuffer()), get = set => async p => ({ data: await tile(set, ...p.url.split('://')[1].split('/').map(Number)) });
  ML.addProtocol('base', get(0)); ML.addProtocol('world', get(1));
  ML.addProtocol('img', async (p, ctl) => { const mine = raster && !p.url.includes('lightning'), [url, how] = p.url.slice(6).split('#'), early = coming.get('https://' + url); try { let data = early && await early.then(b => b.buffer, () => null); if (!data) data = (await net('https://' + url, { as: 'buffer', cache: /default\/default|\?b=|&b=/.test(url) ? 300 : 7200, signal: ctl.signal, pulse: heardOf, timeout: web ? 20000 : 45000 })).buffer; if (!isPicture(data)) throw new Error('Not a picture'); if (how) data = await (how.startsWith('falls') ? fallTile(data, url, parseInt(how.slice(5))) : tint(data, url, how)); if (mine) raster.heard(true); return { data }; } catch (e) { if (mine && !ctl.signal.aborted) { raster.heard(false); raster.hole(p.url); } throw ctl.signal.aborted ? e : Object.assign(new Error(e.message), { status: 404 }); } });      // told this, the map library shows the next coarser picture in the empty square. It asks for that one itself
  ML.addProtocol('mos', async (p, ctl) => { try { const [, kind, t, z, x, y] = /^mos:\/\/(\w+)\/(\d+)\/(\d+)\/(\d+)\/(\d+)/.exec(p.url).map((q, i) => i > 1 ? +q : q), r = await ctx.nation.tile(kind, t, z, x, y, ctl.signal), data = r.im || await fallSquare(r, z, x, y, t); if (r.on !== 0) raster.heard(true); if (/^(vel|wind)$/.test(kind)) flow.later(500); if (skyText) soonSky(); return { data }; } catch (e) { if (ctl.signal.aborted) throw e; raster.heard(false); soonSky(); throw Object.assign(new Error(e.message), { status: 404 }); } });      // the squares of the national radar
}

// Pieces of the map below the radar that did not come, the streets among them. The map library itself only asks again when somebody zooms. Each piece in sight is asked for again, first soon and then every minute.
const patched = new Map(), patch = () => {
  const M = map.style && map.style.tileManagers, now = Date.now(); if (!M || navigator.onLine === false) return; if (map.getSource('ofm') && map.getZoom() > 8.6) addStreets(map);      // the list of the pieces may be missing as well
  for (const k of ['base', 'world', 'ofm']) if (M[k]) for (const t of M[k]._inViewTiles.getAllTiles()) {
    const id = k + t.tileID.key, p = patched.get(id) || { n: 0, t: 0 }; if (t.state === 'loaded') patched.delete(id); if (t.state !== 'errored' || now < p.t) continue;
    patched.set(id, { n: p.n + 1, t: now + Math.min(6e4, 1e4 * 2 ** p.n) }); t.actor = null; M[k]._reloadTile(t.tileID.key, 'loading');      // without its worker a piece is loaded like the first time. Otherwise the library waits for an answer that nobody has asked for. As 'expired' it would count as there, and the coarser one that stands in for it would go
  }
};

// What is on the screen, for the next start: when the page has to load itself again, or when the phone's screen is closed for the map in the car (Hover.leave).
const leave = () => ({ drive: S.drive === 'phone' && !drive.demo, tab: S.tab, radar: S.radar, site: engine.site, at: engine.archive, before: S.before, t: models && models.at, near: look !== 'near' && views.near, left: Date.now(), ...here(), ...(going ? {} : { center: middle() }) });
async function start() {
  wire(); tab('radar'); deckHeight();
  [sites, ctx.towns] = await Promise.all([file('sites.json'), file('towns.json'), pack(), ...['500 24px "Barlow Condensed Medium"', '600 24px "Barlow Condensed SemiBold"', '500 13px "Barlow Condensed"'].map(f => Promise.race([document.fonts.load(f).catch(() => {}), sleep(6000)]))]);      // without its own letters the app starts all the same
  ctx.sites = sites; ctx.nation = new Nation(sites); engine = ctx.engine = new Engine(sites); if (web || native && native.isMetered) engine.metered = metered();
  const last = web && store.get('asked', false) === true && sites.find(s => s[0] === store.get('site', null)), h = !ctx.me && !ctx.places[0] && last ? { lat: last[3], lon: last[4] } : home(), known = !!(ctx.me || ctx.places[0] || HOME || last), view = store.get('view', null) || { c: [h.lon, h.lat], z: known ? 7.3 : 3.8 };
  map = ctx.map = new ML.Map({ container: 'map', style: style(), center: view.c, zoom: view.z, minZoom: 2.6, maxZoom: 15.5, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, renderWorldCopies: false, fadeDuration: 120, maxPitch: 0, refreshExpiredTiles: false, canvasContextAttributes: { contextType: 'webgl2', antialias: false, preserveDrawingBuffer: !!window.TEST }, pixelRatio: Math.min(devicePixelRatio || 1, 2.5) });
  map.touchZoomRotate.disableRotation(); map.keyboard.disableRotation();
  map.on('error', e => { if (window.TEST) console.log('map:', e.error && e.error.message); });
  map.once('style.load', () => shields(map)); map.on('webglcontextrestored', () => { try { sessionStorage.setItem('back', JSON.stringify(leave())); } catch { /* then it starts at the radar */ } location.reload(); });       // the phone took the graphics memory back while we were away
  await new Promise(r => { map.once('load', r); if (web) web.late(map, r); });
  map.addLayer(layer, 'under-radar'); map.addLayer(modelLayer, 'under-radar'); ov.install(map); raster = ctx.raster = new Raster(map); playback = new Playback(engine); models = ctx.models = new Models({ metered: engine.metered }); ctx.layer = layer; flow = ctx.flow = new Flow(map, engine, models); split = ctx.split = new Split(map, engine, layer); alerts = ctx.alerts = new Alerts(); outlook = ctx.outlook = new Outlook(); forecast = ctx.forecast = new Forecast(); slice = ctx.slice = new Slice(); deep = ctx.deep = new Storm3D(); ctx.cells = () => cellList; ctx.carSheet = carSheet; ctx.waySheet = waySheet; ctx.toMaps = toMaps; ctx.goHere = goHere; tell(); drive = ctx.drive = new Drive(); obs = ctx.obs = new Obs(map, sheet, overlay); ctx.air = new Air(); finder = ctx.finder = new Finder(map, engine); ctx.air.addEventListener('change', () => finder.renew()); odds = ctx.odds = new Odds(map, engine); paths = ctx.paths = new Paths(map, engine); fronts = ctx.fronts = new Fronts(map, engine); archive = ctx.archive = new Archive(map); ctx.size = new Sizes(engine); ctx.tornado = new TornadoTools(engine);
  overlay(); savePlaces(); if (ctx.me) ov.put(map, 'me', [ov.pt(ctx.me.lon, ctx.me.lat, {})]); opts();
  map.on('sourcedata', e => { if (e.tile && S.src === 'national' && raster && [raster.shown, raster.old].includes(e.sourceId)) { clearTimeout(late); late = setTimeout(() => { hud(); anew(); }, 300); } });
  map.on('click', tapMap); map.on('contextmenu', hold); map.on('move', () => { if (S.inspect) inspect(); if (!S.drive) odds.moved(); });
  let tm; map.on('touchstart', e => { clearTimeout(tm); odds.calm(); if (e.points.length === 1) tm = setTimeout(() => { held = true; hold(e); }, 620); }); for (const k of ['touchend', 'touchcancel', 'move']) map.on(k, () => clearTimeout(tm)); for (const k of ['touchend', 'touchcancel']) map.on(k, () => { if (held) setTimeout(() => { held = false; }, 350); });
  for (const k of ['dragstart', 'zoomstart']) map.on(k, e => { if (e.originalEvent) moved = true; });
  map.on('moveend', e => { if (S.drive) return; going = null; if (e.originalEvent) own(); const c = middle(); if (!engine.archive && look === 'near' && !guest) store.set('view', { c: [+c.lng.toFixed(4), +c.lat.toFixed(4)], z: +map.getZoom().toFixed(2) }); if (map.getZoom() > 8.6 && navigator.onLine !== false) addStreets(map); $('#credit').hidden = map.getZoom() < 9.5 || !map.getSource('ofm'); alerts.moved(); obs.moved(); odds.moved(); paths.moved(); fronts.moved(); archive.moved(); ctx.tornado.turn(); closer(); });
  layer.falls = s => falls.at(zoneOf(s.lat, s.lon), s.start); falls.addEventListener('change', () => { map.triggerRepaint(); if (typed()) paint(); else if (wide() && dim.size) { if ([...dim].some(([t, z]) => falls.state(z, t) === 'here')) raster.load(raster.it); else paint(); } }); falls.addEventListener('free', e => layer.drop(e.detail)); $('#legend').onclick = () => kinds() ? fallSheet() : S.src === 'site' && !S.deep && engine.drawn === 'TOP' ? topSheet(engine.frame && engine.frame.sweep) : dial() && nationSheet();
  engine.addEventListener('frame', () => { const f = engine.frame; if (S.src === 'site' || S.drive) layer.show(f && f.sweep, engine.drawn); then(); finder.scan(); paint(); if (S.drive) drive.think(); if (S.src === 'site') flow.later(0); slice.follow(); if (S.deep) deep.follow(); });
  engine.addEventListener('span', reach); $('#many').onclick = () => playback.open();
  engine.addEventListener('past', e => { reach();
    const d = e.detail, lack = d.lack && `These scans have no ${d.lack}. Showing reflectivity instead`, long = d.full ? `The full scans before ${clock(d.full)} are lost. The hour before is there in coarser Level III data${engine.m === 'TOP' ? ', without echo tops' : ''}` : d.own ? 'The full scans of this time are lost. Coarser Level III data stands in for them' : '';
    const say = [lack, long || (d.short ? `The archive has no ${engine.site} scans from before ${clock(d.from)}` : engine.metered && engine.older ? 'To save mobile data, the hour before loads when you press play' : '')].filter(Boolean).join('. '); if (lack) chips(); if (say) toast(say, ...(lack || long ? [6000] : []));
  }); engine.addEventListener('frames', () => { finder.scan(); repay(); if (S.src === 'site') timeline(); if (S.deep) deep.follow(); }); engine.addEventListener('live', () => S.src === 'site' && paint()); engine.addEventListener('piece', () => { finder.scan(); if (S.deep) deep.piece(); });
  engine.addEventListener('free', e => e.detail && layer.free(e.detail)); engine.addEventListener('status', e => { news = e.detail.text || ''; if (S.src === 'site') { hudStatus(news, e.detail.frac); if (!news) sky(); } if (e.detail.frac === null) finder.draw(); });
  models.addEventListener('frame', () => { const s = models.shown; if (S.src !== 'model') return; if (!models.ready(models.i)) flow.halt(); modelLayer.show(s && s.pic, s && s.field); map.triggerRepaint(); paint(); if (!S.playing) closer(); flow.later(S.playing ? 0 : models.metered ? 900 : 350); });
  models.addEventListener('frames', () => { if (S.src === 'model') { chips(); paint(); } }); models.addEventListener('status', e => { models.fail = !!e.detail.fail; models.wait = !!e.detail.text; fade(); if (S.src === 'model') { hudStatus(e.detail.text, e.detail.frac); hud(); } }); models.addEventListener('free', e => e.detail && modelLayer.free(e.detail));
  chips(); await engine.start();
  const saved = store.get('site', null), id = saved && sites.some(s => s[0] === saved) ? saved : nearest(h.lat, h.lon).s[0]; let back = null; try { back = JSON.parse(sessionStorage.getItem('back')); sessionStorage.removeItem('back'); } catch { /* none */ } const q = new URLSearchParams(location.search), car = q.get('car'); if (!car) { back = back || store.get('back', null); store.set('back', null); if (back && Date.now() - back.left > 3 * 36e5) back = null; const link = !!web && !back && !!(back = web.back({ S, sites, pictures, national: SOURCES.national.items, outlook, engine })); if (web) guest = web.guest(link); if (!known && !back) S.radar = 'national'; }
  setSite(back && back.site || id, { fly: false, at: back && back.at }); if (back) S.before = back.before || (back.at && !guest ? { site: id, center: { lng: view.c[0], lat: view.c[1] }, zoom: view.z } : null);      // a page of the browser version that was loaded again during a past storm: back to live goes home
  alerts.refresh(); refreshLayers(); syncNative();
  if (back) { S.radar = back.radar; models.at = back.t; models.chosen = Date.now(); } tab('radar'); if (back && back.tab !== 'radar') tab(back.tab); if (back && back.near) views.near = back.near; if (back) map.jumpTo({ center: back.center, zoom: back.zoom }); document.body.classList.add('ready'); window.HE = { S, ctx, engine, layer, map, paint, setSource, setSite, tab, play, goTo, raster, models, modelLayer, flow, drive, obs, finder, odds, paths, fronts, archive, split, deep, hop, nation: ctx.nation, choose, here, useCells, useReports, setInspect, leave: () => store.set('back', leave()) };
  if (native && native.ready) native.ready(); if (web) web.begin({ S, ctx, split, above, map, engine, models, raster, outlook, flow, slice, tab, play, goTo, hop, setSite, setSource, setInspect, sheet, closeSheet, paint, hud, chips, adopt, side, inspect, read, find, valueAt, falling, nearest, locate, settle, own, guest: () => guest, savePlaces, leave, deckHeight, tilt, choose, picture, meter, use, pictures, national: SOURCES.national.items, known, saved, id, back }); else if (!store.get('asked', false)) { store.set('asked', true); locate(true).then(me => me && !saved && settle(me, id)); } else locate(true);
  if (car) { drive[q.get('try') ? 'tryOut' : 'start'](car); if (q.get('z')) drive.press('z' + q.get('z')); history.replaceState(null, '', '?car=' + car); }      // the storm radio and the map in the car open the same page. If it has to load itself again, the rest of the address does not hold any more
  else if (window.HookDrive && HookDrive.small) { if (back && back.drive || HookDrive.small() === true) drive.start(); else HookDrive.awake(false); }      // the small window belongs to drive mode, also when the page had to start again in it
  ctx.retry = () => { patched.clear(); patch(); engine.heal(); split.mend(); odds.mend(); paths.mend(); fronts.mend(); alerts.refresh(); forecast.tend(); refreshLayers(); again(true); if (alerts.wake) alerts.wake(); };
  // Every five seconds. Each part stands for itself, so a fault in one does not stop the others, and the warnings come first.
  let n = 0; const each = (k, ...L) => { if (n % k === 0) for (const f of L) safe(f); }, dead = () => !engine.frames.length && /try again|offline/.test(news) && navigator.onLine !== false;
  for (;;) {
    await sleep(5000); if (asleep()) continue; n++;
    each(S.drive ? 6 : alerts.err || alerts.blind ? 4 : 12, () => alerts.refresh()); each(3, () => engine.heal(), patch);
    if (S.drive) { each(18, () => cells()); each(4, () => dead() && engine.open(engine.site, engine.archive)); each(1, () => S.src === 'national' && drive.renew(n % 4 === 0)); continue; }
    each(1, hud, () => ctx.tornado.turn()); each(3, () => split.mend(), () => obs.load(), () => fronts.scan(), () => odds.scan(), () => paths.scan(), () => { for (const e of $$('#sheet.on [data-at]')) e.textContent = left(+e.dataset.at); });
    if (n % 12 === 6) safe(() => forecast.tend()); each(36, () => refreshLayers()); each(60, () => settings.layers.lightning && lightning(true));
    if (S.src === 'model') each(24, () => models.refresh()); else if (S.src === 'site') each(4, () => dead() && again(true));
    else { each(1, () => raster.it && !S.playing && Date.now() - raster.loadedAt > raster.it.every && raster.load(raster.it)); each(4, () => raster.fail ? raster.load(item()) : raster.mend()); }
    each(4, () => S.tab === 'outlook' && outlook.A === null && outlook.load());
  }
}
start().catch(e => { console.error(e); if (web) web.failed(e); else hudStatus('Something went wrong starting up: ' + e.message); });
