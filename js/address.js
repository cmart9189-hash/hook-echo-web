// The address of the page says what is on the screen: tab, radar, picture, place, and for a past storm the time. It is kept up to date, so it can be copied, bookmarked or sent
// to somebody, and a reload comes back to the same view. It stands behind a #, which no browser sends to the server. A plain address starts like the app on the phone:
// at the radar seen last, now.
import { $, store, clamp, toast, desk, settings } from './util.js';
import { PRODUCTS } from './palettes.js';

const given = new URLSearchParams(location.hash.slice(1)), TAB = /^(radar|satellite|models|outlook)$/, PAGE = /^(alerts|forecast)$/, slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-'), num = x => x === null || x === '' ? NaN : +x;
export const page = [given.get('page'), given.get('tab')].find(x => PAGE.test(x || '')) || '';      // the page beside the map
let A = null, was = '', due = 0, last = 0;

// Before the app itself starts: what it reads from its own memory at the start
{
  const p = given.get('show'), m = given.get('model'), f = given.get('map'); if (PRODUCTS.some(x => x.id === p)) store.set('product', p); if (m) store.set('model', { m, f: f || 'refc' });
  if (given.has('tab')) { const L = (given.get('split') || '').split(',').filter(id => PRODUCTS.some(x => x.id === id)).slice(0, 3), Q = settings.split; settings.split = { ...Q, n: [1, 2, 4, 4][L.length], more: [...L, ...Q.more.slice(L.length)] }; }      // a link without it was made with one map on the screen
}
// What the address asks for, in the form of leave() in app.js. null: nothing.
export function back({ S, sites, pictures, engine }) {
  const [lat, lon, zoom] = (given.get('at') || '').split(',').map(num), tab = TAB.test(given.get('tab') || '') ? given.get('tab') : 'radar'; if (!given.has('tab') && !page && !(lat >= -85 && lat <= 85) && !given.has('site')) return null;
  const site = (given.get('site') || '').toUpperCase(), s = sites.find(q => q[0] === site), t = Date.parse(given.get('t') || ''), k = pictures.findIndex(p => slug(p.n) === given.get('picture')), from = given.get('from'), tilt = num(given.get('tilt'));
  if (k >= 0) { S.pick.satellite = k; store.set('pick', S.pick); } if (/^(east|west)$/.test(from || '')) store.set('side', from); if (tilt > 0 && tilt < 20) engine.elev = tilt;
  const c = lat >= -85 && lat <= 85 && lon >= -180 && lon <= 180 ? { lat, lng: lon } : s ? { lat: s[3], lng: s[4] } : { lat: 39.5, lng: -98.35 }, past = s && t > Date.UTC(1991, 5, 1) && t < Date.now() - 9e5 && tab !== 'models';
  return { tab, radar: s ? 'site' : given.has('site') || given.get('radar') !== 'national' ? 'site' : 'national', site: s ? site : undefined, at: past ? t : null, before: null, t: tab === 'models' && t > 0 ? t : null, near: null, left: Date.now(), center: c, zoom: clamp(zoom > 0 ? zoom : 7, 2.6, 15.5) };
}

const iso = t => new Date(t).toISOString().slice(0, 16) + 'Z';
function text() {
  const { S, map, engine, models, pictures } = A, q = [], tab = S.tab, c = map.getCenter(), z = map.getZoom(), put = (k, v) => q.push(k + '=' + v), page = document.body.dataset.beside;
  put('tab', PAGE.test(tab) ? S.last || 'radar' : tab); if (PAGE.test(tab) || page) put('page', page || tab);
  if (S.radar === 'national') put('radar', 'national'); else if (engine.site) { put('site', engine.site); put('show', engine.product); if (engine.elev !== null) put('tilt', engine.elev.toFixed(1)); if (engine.archive) put('t', iso(engine.archive)); }
  if (tab === 'satellite') { const p = pictures[S.pick.satellite]; if (p) { put('picture', slug(p.n)); if (p.sides) put('from', store.get('side', 'east')); } } if (tab === 'models' && models.model) { put('model', models.model); put('map', models.field); if (models.at && !engine.archive) put('t', iso(models.at)); }
  put('at', `${c.lat.toFixed(z > 11 ? 4 : 3)},${c.lng.toFixed(z > 11 ? 4 : 3)},${+z.toFixed(1)}`); A.split.more(put); return '#' + q.join('&');
}
export function write(now) {
  if (!A || A.S.drive || A.S.playing && !now || A.map.isMoving() && !now) return; const wait = last + 1000 - performance.now(); if (wait > 0 && !now) { if (!due) due = setTimeout(() => { due = 0; write(); }, wait); return; }
  last = performance.now(); const t = text(); if (t === was) return; was = t; try { history.replaceState({ ...history.state, he: 1 }, '', t); } catch { /* the browser has had enough of it for a while */ }
}
export async function share() {
  write(true); const url = location.href, what = A.engine.archive && A.S.src === 'site' ? 'this moment' : 'this view, with the newest data';
  if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({ title: 'Hook Echo', url }); } catch { /* closed again */ } return; }
  try { await navigator.clipboard.writeText(url); toast(`Link copied. It opens ${what}`); } catch { A.sheet('Link to this view', `<label class="field"><input id="l-u" readonly></label><p class="mute small" style="margin-top:10px">Copy it from here. It opens ${what}.</p>`); const f = $('#l-u'); f.value = url; f.select(); }
}

// On a phone the back button first closes what lies on top of the radar, like in the app. For that an entry of its own stands in the history as long as something is open. Browsers
// skip entries that come up without a touch, so it is only made after one. When something is closed in another way, the entry goes as well.
let extra = !!(history.state && history.state.up), quiet = false;
function guard() {
  const up = !desk() && !!A.above(); if (up === extra || quiet) return; extra = up; if (up) { try { history.pushState({ he: 1, up: 1 }, '', location.href); } catch { extra = false; } } else { quiet = true; history.back(); }
}
function popped() {
  if (quiet) quiet = false; else if (extra) { extra = false; if (!desk()) window.onBack(); } was = ''; write(true); guard();
}

export function begin(api) {
  A = api; if (page) A.tab(page); const warning = given.get('warning'); if (/^urn:oid:[\w.]+$/.test(warning || '') && window.openAlertId) window.openAlertId(warning); A.map.on('moveend', () => write()); let soon = 0; for (const k of ['click', 'pointerup', 'keyup']) addEventListener(k, () => { clearTimeout(soon); soon = setTimeout(guard, 90); }, true); addEventListener('popstate', e => { if (e.state && e.state.he || extra || quiet) popped(); }); guard();
  addEventListener('hashchange', () => { if (!(history.state && history.state.he)) location.reload(); });      // another link was put into the address bar. The entries written here carry a mark
}
