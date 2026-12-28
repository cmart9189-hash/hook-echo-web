// The address of the page says what is on the screen: tab, radar, picture, place, and for a past storm the time. It is kept up to date, so it can be copied, bookmarked or sent
// to somebody, and a reload comes back to the same view. It stands behind a #, which no browser sends to the server. A plain address starts like the app on the phone:
// at the radar seen last, now.
import { $, web, store, clamp, toast, desk, settings, settled, shows, metered } from './util.js';
import { PRODUCTS } from './palettes.js';

const given = new URLSearchParams(location.hash.slice(1)), TAB = /^(radar|satellite|models|outlook)$/, PAGE = /^(alerts|forecast)$/, slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-'), num = x => x === null || x === '' ? NaN : +x;
export const page = [given.get('page'), given.get('tab')].find(x => PAGE.test(x || '')) || '';      // the page beside the map
let A = null, was = '', whose = null, due = 0, last = 0;

// Before the app itself starts: what it reads from its own memory at the start
{
  const p = given.get('show'), m = given.get('model'), f = given.get('map'); if (PRODUCTS.some(x => x.id === p)) store.lend('product', p); if (m) store.lend('model', { m, f: f || 'refc' });
  if (given.has('tab')) { const L = (given.get('split') || '').split(',').filter(id => PRODUCTS.some(x => x.id === id)).slice(0, 3), Q = settings.split; settings.split = { ...Q, n: [1, 2, 4, 4][L.length], more: [...L, ...Q.more.slice(L.length)] }; settled(); }      // a link without it was made with one map on the screen
}
// Did the view come with a link? A reload is none: the entries that this page writes carry a mark (he), and whether the view in them was somebody's own by then.
export const guest = link => { const s = history.state; return s && s.he ? s.own === 0 : link; };
// What the address asks for, in the form of leave() in app.js. null: nothing.
const place = k => { const [lat, lon, zoom] = (given.get(k) || '').split(',').map(num); return lat >= -85 && lat <= 85 && lon >= -180 && lon <= 180 ? { center: { lat, lng: lon }, zoom: zoom > 0 ? clamp(zoom, 2.6, 15.5) : 7 } : null; };
export function back({ S, sites, pictures, national, outlook, engine }) {
  const at = place('at'), tab = TAB.test(given.get('tab') || '') ? given.get('tab') : 'radar'; if (!given.has('tab') && !page && !at && !given.has('site')) return null;
  const site = (given.get('site') || '').toUpperCase(), s = sites.find(q => q[0] === site), t = Date.parse(metered() && given.get('scan') || given.get('t') || ''), hour = Date.parse(given.get('hour') || ''), wide = !s && !given.has('site') && given.get('radar') === 'national', kind = tab === 'satellite' ? 'satellite' : wide ? 'national' : '', k = kind ? (kind === 'national' ? national : pictures).findIndex(p => slug(p.n) === given.get('picture')) : -1, from = given.get('from'), tilt = num(given.get('tilt')), day = num(given.get('day')), risk = given.get('risk');
  if (k >= 0) { S.pick[kind] = k; store.lend('pick', S.pick); } if (tab === 'outlook') { if (Number.isInteger(day) && day > 0 && day < 9) outlook.day = day; if (/^(cat|torn|wind|hail|prob)$/.test(risk || '')) outlook.haz = risk; } if (/^(east|west)$/.test(from || '')) store.lend('side', from); if (tilt > 0 && tilt < 20) engine.elev = tilt;
  const dish = s && { center: { lat: s[3], lng: s[4] }, zoom: 7.3 }, { center, zoom } = at || dish || { center: { lat: 39.5, lng: -98.35 }, zoom: 3.8 }, near = tab !== 'radar' && (place('near') || dish), past = s && t > Date.UTC(1991, 5, 1) && t < Date.now() - 9e5;      // near: where the radar tab goes on when it is opened again
  return { tab, radar: wide ? 'national' : 'site', site: s ? site : undefined, at: past ? t : null, before: null, t: hour > 0 ? hour : null, near: near ? { ...near, by: center } : null, left: Date.now(), center, zoom };
}

const iso = t => new Date(t).toISOString().slice(0, 16) + 'Z', scan = Date.parse(given.get('scan') || ''), MIN = 6e4;
// No more digits than the picture needs. Around one's own place never more than two (about a mile), however close the map is: a link goes to others, and it is not to tell them which house it was made in.
const spot = (c, z) => { const own = [A.ctx.me, ...A.ctx.places].some(p => p && Math.abs(p.lat - c.lat) < .025 && Math.abs(p.lon - c.lng) < .025), d = own || z <= 10 ? 2 : z > 12 ? 4 : 3; return `${c.lat.toFixed(d)},${c.lng.toFixed(d)}`; };
// The time of a past storm, and when another scan than that is on the screen, that one too. One from far outside of the usual loop is a time of its own: whoever opens the link has the usual loop.
const times = (put, E, now) => { const t = E.archive, f = A.S.playing && !now ? null : E.frame, d = f ? (f.t - t) / MIN : 0; if (d < -58 || d > 20) return put('t', iso(f.t)); put('t', iso(t)); if (f && Math.abs(d) > 1.5) put('scan', iso(f.t)); };
function text(now) {
  const { S, map, engine, models, outlook, pictures, national } = A, q = [], tab = PAGE.test(S.tab) ? S.last || 'radar' : S.tab, put = (k, v) => q.push(k + '=' + v), page = document.body.dataset.beside || PAGE.test(S.tab) && S.tab, at = (c, z) => `${spot(c, z)},${+z.toFixed(1)}`, near = A.leave().near;
  put('tab', tab); if (page) put('page', page);
  if (S.radar === 'national') { put('radar', 'national'); if (tab === 'radar') put('picture', slug((national[S.pick.national] || national[0]).n)); } else if (engine.site) { put('site', engine.site); put('show', engine.product); if (engine.elev !== null) put('tilt', engine.elev.toFixed(1)); if (engine.archive) times(put, engine, now); }
  if (tab === 'satellite') { const p = pictures[S.pick.satellite]; if (p) { put('picture', slug(p.n)); if (p.sides) put('from', A.side()); } } if (tab === 'models' && models.model) { put('model', models.model); put('map', models.field); if (models.at) put('hour', iso(models.at)); } if (tab === 'outlook') { put('day', outlook.day); put('risk', outlook.haz); }
  put('at', at(web.middle(), map.getZoom())); if (near && near.center) put('near', at(near.center, near.zoom)); A.split.more(put); return '#' + q.join('&');
}
export function write(now) {
  if (!A || A.S.drive || A.map.isMoving() && !now) return; const wait = last + 1000 - performance.now(); if (wait > 0 && !now) { if (!due) due = setTimeout(() => { due = 0; write(); }, wait); return; }
  last = performance.now(); const t = text(now), own = A.guest() ? 0 : 1; if (t === was && own === whose) return; was = t; whose = own; try { history.replaceState({ ...history.state, he: 1, own }, '', t); } catch { /* the browser has had enough of it for a while */ }
}
export async function share() {
  write(true); const url = location.href, what = (A.engine.archive && A.S.src === 'site' ? 'this moment' : 'this view, with the newest data') + (shows('forecast') ? '. The forecast there is the one for their own place' : '');
  if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({ title: 'Hook Echo', url }); } catch { /* closed again */ } return; }
  try { await navigator.clipboard.writeText(url); toast(`Link copied. It opens ${what}`); } catch { A.sheet('Link to this view', `<label class="field"><input id="l-u" readonly></label><p class="mute small" style="margin-top:10px">Copy it from here. It opens ${what}.</p>`); const f = $('#l-u'); f.value = url; f.select(); }
}

// On a phone the back button first closes what lies on top of the radar, like in the app. For that an entry of its own stands in the history as long as something is open. Browsers
// skip entries that come up without a touch, so it is only made after one. When something is closed in another way, the entry goes as well.
let extra = !!(history.state && history.state.up), quiet = false;
function guard() {
  const up = !desk() && !!A.above(); if (up === extra || quiet) return; extra = up; if (up) { try { history.pushState({ ...history.state, he: 1, up: 1 }, '', location.href); } catch { extra = false; } } else { quiet = true; history.back(); }
}
function popped() {
  if (quiet) quiet = false; else if (extra) { extra = false; if (!desk()) window.onBack(); } else if (was && location.hash !== was) return location.reload();      // back to another link that was open in this tab before
  was = ''; write(true); guard();
}

// The loop of a past storm comes in one scan after the other. The one from the link is shown as soon as it is there, unless somebody has gone on by then.
function seek() {
  const { engine: E } = A, at = E.archive, stop = () => { E.removeEventListener('frames', look); for (const k of ['pointerdown', 'keydown']) removeEventListener(k, stop, true); };
  const look = () => { if (!at || E.archive !== at) return stop(); const i = E.frames.findIndex(f => f.t > scan - MIN && f.t < scan + 2 * MIN); if (i >= 0) { stop(); A.goTo(i); } }; E.addEventListener('frames', look); for (const k of ['pointerdown', 'keydown']) addEventListener(k, stop, true); look();
}

export function begin(api) {
  A = api; if (page) A.tab(page); const warning = given.get('warning'); if (/^(urn:oid:[\w.]+|[A-Z]{4}\.[A-Z]{2}\.[A-Z]\.\d{4}\.[\w:-]+)$/.test(warning || '') && window.openAlertId) window.openAlertId(warning); if (scan > 0) seek(); A.map.on('moveend', () => write()); let soon = 0; for (const k of ['click', 'pointerup', 'keyup']) addEventListener(k, () => { clearTimeout(soon); soon = setTimeout(guard, 90); }, true); addEventListener('popstate', e => { if (e.state && e.state.he || extra || quiet) popped(); }); guard();
  addEventListener('hashchange', () => { if (!(history.state && history.state.he)) location.reload(); });      // another link was put into the address bar. The entries written here carry a mark
}
