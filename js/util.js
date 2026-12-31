// Small helpers shared by every screen.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const native = window.HookNative || null;                 // the Android side, when there is one
export const web = window.HookWeb || null;                       // what the browser version adds (web/js/web.js in the project), when this is that one
export const desk = () => !!web && web.wide.matches;             // the browser version on a computer's screen: the pages stand beside the map
export const say = (phone, browser) => web ? browser : phone;
export const hand = s => web ? web.hand(s) : s;                    // with a mouse nobody taps
export const metered = () => native && native.isMetered ? native.isMetered() : !!web && web.metered();      // on mobile data, or a hotspot
export const shows = page => document.body.dataset.tab === page || document.body.dataset.beside === page;      // is this page open: as a tab, or on a computer's screen beside the map
export const foot = () => $('#deck').offsetHeight + (desk() ? 0 : $('#tabs').offsetHeight);      // how much of the map lies below the controls
export const radio = /[?&]car=/.test((window.location || {}).search), asleep = () => document.hidden && !radio;      // nobody looks. The storm radio's page is never looked at and has to go on

// How much memory the device has, in GB. Browsers say so in steps: 2, 4, 8. Those of Apple and Firefox do not. An iPhone gives a page about as much as a small Android phone.
export const GB = navigator.deviceMemory || (navigator.maxTouchPoints > 1 ? 4 : 8);

const lent = {};                                                  // what the address of the browser version asks for at the start. It is meant for this window alone, so it does not go into the memory that all windows share
export const store = {
  get(k, d) { return k in lent ? lent[k] : this.kept(k, d); },
  kept(k, d) { try { const v = localStorage.getItem('he.' + k); return v === null ? d : JSON.parse(v) ?? d; } catch { return d; } },
  lend(k, v) { lent[k] = v; },
  set(k, v) { delete lent[k]; try { localStorage.setItem('he.' + k, JSON.stringify(v)); return true; } catch { return false; } },      // false: private mode, or full
};

// Boxes with round corners came to the phone's browser with version 99, in 2022. Where it is older, this draws them. r: of all four corners, or a list of them from the top left on, clockwise
const Pen = globalThis.CanvasRenderingContext2D; if (Pen && !Pen.prototype.roundRect) Pen.prototype.roundRect = function (x, y, w, h, r) {
  const [a, b, c, d] = (Array.isArray(r) ? r : [r, r, r, r]).map(v => Math.max(0, Math.min(v || 0, w / 2, h / 2))); this.moveTo(x + a, y); this.arcTo(x + w, y, x + w, y + h, b); this.arcTo(x + w, y + h, x, y + h, c); this.arcTo(x, y + h, x, y, d); this.arcTo(x, y, x + w, y, a); this.closePath();
};

const saved = store.get('settings', {}), usual = {
  utc: false, lite: false, radarWind: 'kt', smooth: false, unfold: true, opacity: 0.9, floor: 5, frames: 8,      // frames: how many scans of a live radar are in the loop
  split: { n: 1, more: ['VEL', 'CC', 'ZDR'], last: null },      // the split screen (split.js): how many maps, what the second to the fourth show, and how many there were the last time
  play: { speed: 1, hold: 1, before: null, after: null, pictures: null },      // the loop: how fast (0 slow to 3), how many seconds it rests on the last picture, how many scans of a past storm before and after its time, how many pictures of the other maps. null: the usual
  stormAuto: true, stormDir: 240, stormKt: 30,
  layers: { warnings: true, watches: true, advisories: false, cells: true, mds: true, reports: false, lightning: false, outlook: false, sites: true, rings: false, roads: true, counties: true, metars: true, tornado: true, size: true, odds: true, paths: true, fronts: true },
  metars: { t: true, td: true, wind: true, gust: true, wx: true, vis: false, ceil: false, p: false, rh: false, feel: false, id: false, cat: true },      // what stands next to each airport
  tornado: { least: .5 },                                           // which findings are marked: .25 the faintest signs too, .5 weak ones, 1 rotation, 2 likely tornadoes only
  odds: { by: 'tor', from: 0 },                                     // NOAA's odds for every storm: of a tornado, hail (hail) or wind (wind), and from which chance on
  paths: { from: 0 },                                               // which possible tornado paths are drawn: all, or from which chance on
  // The storm in three dimensions (storm3d.js): what its floor shows (id), and the cut and the see-through storm, where they have something of their own. What is switched on; body null: only where there are no streaks. part: which of
  // the three the buttons in the bar change. wall, fog: how solid the cut and the storm are. gates: for each measurement which values of the storm are drawn, and how much of it stands before the cut (dye.js).
  deep: { id: 'VEL', cutId: null, bodyId: null, part: 'all', air: true, up: true, down: true, feed: true, body: null, cut: true, names: true, wall: 1, fog: .5, gates: {} },
  wind: { radar: true, satellite: false, models: true, from: 'both', level: '10m', sky: '10m', over: 'auto', rel: 'auto', colour: 'white', amount: 1 },
};
export const settings = { ...usual, ...saved, layers: { ...usual.layers, ...saved.layers }, play: { ...usual.play, ...saved.play }, split: { ...usual.split, ...saved.split }, deep: { ...usual.deep, ...saved.deep, gates: { ...(saved.deep || {}).gates } }, wind: { ...usual.wind, ...saved.wind }, tornado: { ...usual.tornado, ...saved.tornado }, odds: { ...usual.odds, ...saved.odds }, paths: { ...usual.paths, ...saved.paths }, metars: { ...usual.metars, ...saved.metars } };
if (!/^(tor|hail|wind)$/.test(settings.odds.by)) settings.odds.by = usual.odds.by;
{ const D = settings.deep, num = v => typeof v === 'number' && isFinite(v), ok = g => !!g && typeof g === 'object' && (g.at == null || Array.isArray(g.at) && g.at.length === 2 && g.at.every(num) && g.at[0] <= g.at[1]) && ['least', 'way', 'front'].every(k => g[k] == null || num(g[k])); for (const k in D.gates) if (!ok(D.gates[k])) delete D.gates[k]; for (const [k, a] of [['fog', .05], ['wall', .1]]) D[k] = num(D[k]) ? Math.min(1, Math.max(a, D[k])) : usual.deep[k]; }      // written by hand, or by another version: the view would not open with it
if (saved.tornado && saved.tornado.from === 2 && !saved.tornado.least) settings.tornado.least = 2;      // chosen before version 2.6, which could mark only everything it had or the likely ones
// The browser version may be open in two windows. Only what was changed in this one is written, over what the other one has written meanwhile. base: the settings as this window last read or wrote them.
const plain = x => !!x && typeof x === 'object' && !Array.isArray(x), same = (a, b) => JSON.stringify(a) === JSON.stringify(b), copy = x => JSON.parse(JSON.stringify(x)); let base = copy(settings);
export const blend = (mine, was, now) => {
  const out = { ...now }; for (const k in mine) if (!plain(mine[k])) { if (!same(mine[k], was[k])) out[k] = mine[k]; } else { const x = blend(mine[k], was[k] || {}, plain(now[k]) ? now[k] : {}); if (k in now || Object.keys(x).length) out[k] = x; }
  return out;                                                     // what nobody has changed yet is left out: it is the usual
};
export const saveSettings = () => { const all = blend(settings, base, store.kept('settings', {})); base = copy(settings); return store.set('settings', all); };
// One part of something bigger. A fault in it is written to the log, and the rest goes on: a picture that cannot be drawn must never keep a warning from being told.
export const safe = f => { try { return f(); } catch (e) { console.error(e); } };
export const settled = () => { base = copy(settings); };      // what a link asks for is no choice of its own: it is not written with the next one

// In the phone's app every request goes through /net/, which the Android side answers. That avoids cross-site
// limits and lets one place handle caching and time-outs. In the browser version the page asks the services itself (web/js/reach.js).
export const via = (url, o = {}) => '/net/?u=' + encodeURIComponent(url) + (o.range ? '&r=' + o.range[0] + '-' + o.range[1] : '') + (o.cache ? '&c=' + o.cache : '');
const once = (url, o, signal) => web ? web.reach(url, { ...o, signal }) : fetch(via(url, o), { signal });
// The time limit counts from the last byte: a slow line gets there in the end, a silent one is given up. Who starts anew each time on a weak signal never sees a warning.
// It fails with a TimeoutError then, and with an AbortError only if whoever asked does not want it any more (signal).
// pulse: { t, tick(n) } for a big download, one for all the pieces of it: then the last byte in any of them counts. tick hears of every n bytes that come in, and of -n if they were in vain.
async function load(url, o) {
  const ctl = new AbortController(), P = o.pulse || { t: 0 }, limit = o.timeout || 20000, from = performance.now(), read = s => o.as === 'text' ? s : JSON.parse(s), cut = () => ctl.abort(); let t, got = 0, late = false;
  const watch = () => { const left = Math.max(from, P.t) + limit - performance.now(); if (left > 0) t = setTimeout(watch, left); else { late = true; cut(); } }; watch();
  if (o.signal) { if (o.signal.aborted) cut(); o.signal.addEventListener('abort', cut); }
  try {
    const r = await (o.by || once)(url, o, ctl.signal);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    if (r.body) {
      const L = [], d = r.body.getReader(); for (let x; !(x = await d.read()).done;) { const n = x.value.length; L.push(x.value); got += n; P.t = performance.now(); if (P.tick) P.tick(n); }
      const b = new Uint8Array(got); let p = 0; for (const x of L) { b.set(x, p); p += x.length; } return o.as === 'buffer' ? b : read(new TextDecoder().decode(b));
    }
    if (o.as === 'buffer') return new Uint8Array(await r.arrayBuffer());
    return read(await r.text());
  } catch (e) { if (got && P.tick) P.tick(-got); throw late ? new DOMException('No answer', 'TimeoutError') : e; } finally { clearTimeout(t); if (o.signal) o.signal.removeEventListener('abort', cut); }
}

// The Iowa Environmental Mesonet is moving to an address of its own, one piece after the other. Since December 31, 2026 the old address only says of two of them where they are now, and a page in a browser may not even read that. What does
// not come from one of the two, the app asks the other one for. The one that had it comes first the next time (first: which of the two, for each piece). Whether it had it is only known when all of it is there: the Android side says yes to every
// request and breaks off later. In a browser, where a lost request says at once that there was no answer, the other one is left alone for a minute if it had none either (shut).
const SEATS = ['https://mesonet.agron.iastate.edu/', 'https://iem.weather.im/'], first = { geojson: 1, api: 1 }, shut = {};
export async function net(url, o = {}) {
  if (!url.startsWith(SEATS[0])) return load(url, o); const rest = url.slice(SEATS[0].length), part = rest.split('/')[0], a = first[part] || 0, gone = e => o.signal && o.signal.aborted || e.name === 'AbortError', mute = e => !!web && !/^HTTP/.test(e.message);
  try { return await load(SEATS[a] + rest, o); } catch (e) {
    if (gone(e)) throw e; if (e.name === 'TimeoutError') { first[part] = 1 - a; throw e; } if (navigator.onLine === false || Date.now() - (shut[part] || 0) < 6e4) throw e;
    try { const r = await load(SEATS[1 - a] + rest, o); first[part] = 1 - a; return r; } catch (f) { if (gone(f)) throw f; if (mute(e) && mute(f)) shut[part] = Date.now(); throw e; }
  }
}

// A file of the app itself. On the phone it is always there. In a browser the line may drop for a moment, or the server hand out an error instead.
export async function file(name, as = 'json') {
  for (let n = 0; ; n++) {
    const ctl = new AbortController(), late = setTimeout(() => web && ctl.abort(new Error('No answer for ' + name)), n ? 1e4 : 2e4);      // a server that does not answer. Once the file is coming in, it may take its time
    try { const r = await fetch(name, { signal: ctl.signal }); clearTimeout(late); if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`); return await r[as](); } catch (e) { clearTimeout(late); if (!web || n > 2) throw e; await sleep(600 * 2 ** n); }
  }
}

const T = (o, z) => new Intl.DateTimeFormat('en-US', z ? { ...o, timeZone: 'UTC', hour12: false } : o);
const times = () => ({
  hm: [T({ hour: 'numeric', minute: '2-digit' }), T({ hour: '2-digit', minute: '2-digit' }, 1)],
  hms: [T({ hour: 'numeric', minute: '2-digit', second: '2-digit' }), T({ hour: '2-digit', minute: '2-digit', second: '2-digit' }, 1)],
  day: [T({ weekday: 'short', hour: 'numeric', minute: '2-digit' }), T({ weekday: 'short', hour: '2-digit', minute: '2-digit' }, 1)],
  far: [T({ weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' }), T({ weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit' }, 1)],
  date: [T({ month: 'short', day: 'numeric', year: 'numeric' }), T({ month: 'short', day: 'numeric', year: 'numeric' }, 1)],
  wd: [T({ weekday: 'short' }), T({ weekday: 'short' }, 1)], weekday: [T({ weekday: 'long' }), T({ weekday: 'long' }, 1)], md: [T({ month: 'long', day: 'numeric' }), T({ month: 'long', day: 'numeric' }, 1)],
});
let F, zone, seen = 0;                                           // a drive can lead into another time zone
const here = () => { const t = Date.now(); if (Math.abs(t - seen) > 2000) { seen = t; const z = Intl.DateTimeFormat().resolvedOptions().timeZone; if (z !== zone) { zone = z; F = times(); } } return F; };
export const clock = (ms, k = 'hm') => ms ? here()[k][settings.utc ? 1 : 0].format(ms) + (settings.utc && !/^(date|wd|weekday|md)$/.test(k) ? 'Z' : '') : '';
export const dayClock = ms => clock(ms, Math.abs(ms - Date.now()) > 5 * 864e5 ? 'far' : 'day');      // a weekday alone will do for the next few days
export function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  return s < 60 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : s < 172800 ? Math.round(s / 3600) + ' h' : Math.round(s / 86400) + ' days';
}
export const isoUTC = ms => new Date(ms).toISOString();
// A plain table with a line of names on top, as one object a line. None of the tables used here have commas inside a value.
export const csv = t => { const [h, ...L] = t.trim().split(/\r?\n/).map(l => l.split(',')); return L.filter(l => l.length === h.length).map(l => Object.fromEntries(h.map((k, i) => [k, l[i]]))); };
export const stamp = ms => isoUTC(ms).replace(/[-:T]/g, '').slice(0, 12);     // YYYYMMDDHHMM

let toastT;
export function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = hand(msg); t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
}
