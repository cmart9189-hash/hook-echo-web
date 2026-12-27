// The Directions sheet: where to, and who shows the way. Hook Echo does it itself, over the radar (guide.js). Google Maps is the second choice, with the radar on top of it as a small window.
import { S, ctx, sheet, closeSheet } from './app.js';
import { store, esc, toast, web } from './util.js';
import { find } from './forecast.js';
import { inverse } from './geo.js';
import { info } from './drive.js';
import { lookUp } from './places.js';
import { brief } from './route.js';

const auto = window.HookDrive || null, SHOWN = 4; let open = false, asked = false, turn = 0, look = 0;
const $q = () => { const e = document.querySelector('#w-q'); return e ? e.value.trim() : ''; };
document.addEventListener('visibilitychange', () => { if (!open || document.hidden || !maps()) return; const q = $q(); waySheet(); if (q) { const e = document.querySelector('#w-q'); e.value = q; e.oninput(); } });      // back from the settings, where the small window may have been switched on
const line = (k, t, more = '', icon = 'i-way') => `<button class="row" data-w="${k}"><svg><use href="#${icon}"/></svg><span class="g"><b>${esc(t)}</b>${more ? `<small>${esc(more)}</small>` : ''}</span></button>`;
export const can = () => !!(auto && auto.way);                   // Google Maps: only on the phone, not in a browser
const maps = () => can() && store.get('way-by', 'here') === 'maps';
// Places kept from before 1.7 are { n, q } with q as Google Maps got it: a position, or only words.
const placed = d => { if (isFinite(d.lat) && isFinite(d.lon)) return d; const m = d.exact && /^(-?[\d.]+),(-?[\d.]+)$/.exec(d.q || ''); return m ? { ...d, lat: +m[1], lon: +m[2] } : d; };
const sure = d => isFinite(d.lat) && isFinite(d.lon);

export function waySheet() {
  const i = info() || {}, G = maps(), W = ctx.drive.way, say = !G ? i.car ? 'Hook Echo shows and speaks the way itself. In the car, the map on the car\'s screen or the storm radio says the turns and shows the route.' : `Hook Echo shows the way over the radar and says every turn. ${web ? 'With another app in front or the screen off it pauses.' : `${i.hover === 'ok' && i.follows ? 'When you open another app, it goes on in a small window. With the screen off' : 'With another app in front or the screen off'} it goes on only while the storm radio or the map in the car is running (see “In the car”).`}`
    : i.car ? 'Android Auto is connected. Google Maps shows the way on the car\'s screen, and the storm radio starts beside it with its radar picture. If Google Maps on the phone does not take the place now, choose it on the car\'s screen.'
      : i.hover === 'none' ? 'Google Maps shows the way. This phone has no small windows, so the storm radio reads out the warnings.' : i.hover === 'off' ? 'Small windows are switched off for Hook Echo. Switch them on, and the radar stays on top of Google Maps. Without them, the storm radio reads out the warnings.' : 'Google Maps shows the way. Hook Echo stays on top of it as a small window with the radar, and goes on talking.';
  const b = sheet('Directions', `${can() ? `<div class="seg" role="group" aria-label="Who shows the way" style="margin-bottom:12px"><button data-w="here" aria-pressed="${!G}">Hook Echo</button><button data-w="maps" aria-pressed="${G}">Google Maps</button></div>` : ''}<p>${say}</p>${G && i.hover === 'off' && !i.car ? '<button class="btn" data-w="hover" style="margin:10px 0 14px">Allow the small window</button>' : ''}
    ${!G && i.rough ? '<div id="w-rough"><p style="padding-top:12px">Directions need your precise location. So far Hook Echo may only use the approximate one.</p><button class="btn" data-w="place" style="margin:10px 0 4px">Allow the precise location</button></div>' : ''}${W.on ? `<button class="row" data-w="now"><svg><use href="#i-way"/></svg><span class="g"><b>On the way to ${esc(W.to.n)}</b><small>Turns, other ways, and the end of the directions</small></span></button>` : ''}
    <label class="field" style="margin-top:12px"><svg><use href="#i-search"/></svg><input id="w-q" type="search" placeholder="Town, address or place" autocomplete="off" enterkeyhint="search"></label><div id="w-r" style="margin-top:8px" aria-live="polite"></div>
    ${G ? i.car || i.hover !== 'ok' ? '' : '<p class="mute small" style="padding-top:12px">Drag the small window where you want it. Spread two fingers on it to make it larger. Tap it for its buttons.</p>' : '<p class="mute small" style="padding-top:12px">Hook Echo knows no traffic jams and may not know a closed road. Google Maps does. Routes and addresses come from free services with data © OpenStreetMap contributors and the US Census Bureau. They receive your position and the place you want to go to.</p>'}<p class="mute small" style="padding-top:8px">Choose the place before you drive.</p>`, { onclose: () => { open = false; turn++; clearInterval(look); } }); open = true; clearInterval(look); if (b.querySelector('#w-rough')) look = setInterval(() => { if ((info() || {}).rough) return; clearInterval(look); const e = b.querySelector('#w-rough'); if (e) e.remove(); }, 1000);
  let L = []; const box = b.querySelector('#w-r'), field = b.querySelector('#w-q'), put = (d, more, icon) => { L.push(d); return line(L.length - 1, d.n, more, icon); }, near = (a, c) => Math.abs(a.lat - c.lat) < .02 && Math.abs(a.lon - c.lon) < .02;
  const towns = q => find(q).slice(0, SHOWN).map(t => { const [n, s, lon, lat] = ctx.towns[t.i]; return put({ n: `${n}, ${s}`, lat, lon }, 'Town'); }).join('');
  const list = () => {
    const q = $q(); L = []; turn++; if (q) { box.innerHTML = towns(q) + (G ? put({ n: q, q }, 'Look it up in Google Maps', 'i-search') : line('find', `Search for “${q}”`, 'Addresses and places', 'i-search')); return; }
    const old = store.get('ways', []).map(placed); box.innerHTML = old.map(d => put(d, sure(d) ? d.sub || '' : G ? 'Look it up in Google Maps' : 'Search for it', 'i-clock')).join('') + ctx.places.filter(p => !old.some(d => d.n === p.n) && !(ctx.me && near(p, ctx.me))).slice(0, 6).map(p => put({ n: p.n, lat: p.lat, lon: p.lon }, 'One of your places', 'i-star')).join('') + (G ? line('map', 'Only open Google Maps', 'Search there', 'i-outlook') : '') + (old.length ? line('forget', 'Forget the last places', '', 'i-x') : '');
  };
  const seek = async q => {
    if (!q) return; const mine = ++turn; field.blur(); L = []; const T = towns(q); box.innerHTML = T + '<p class="mute" style="padding:12px 4px">Searching…</p>'; let R = null; try { R = await lookUp(q, ctx.me); } catch { /* said below */ } if (mine !== turn) return;
    box.innerHTML = T + (R ? R.map(p => put({ n: p.n, sub: p.sub, lat: p.lat, lon: p.lon }, [p.sub, p.d !== null && brief(p.d)].filter(Boolean).join(' · '))).join('') : '') + (R && R.length ? '' : `<p class="mute" style="padding:12px 4px">${R ? 'Nothing found. Try it with the town, like “300 SW 10th Ave, Topeka”' : 'The address search does not answer right now. Towns work without it'}.</p>`) + (R ? '' : line('find', 'Try again', '', 'i-search')) + (can() ? line('ask', 'Look it up in Google Maps', '', 'i-outlook') : '');
  };
  const go = d => { if (!d) return; if (!G && !sure(d)) { field.value = d.n; return seek(d.n); } if (G) toMaps(d); else goHere(d); };
  list(); field.oninput = list; field.onkeydown = e => { if (e.key !== 'Enter' || !$q()) return; e.preventDefault(); if (G) { field.blur(); go(L[L.length - 1]); } else seek($q()); };
  b.onclick = e => {
    const w = e.target.closest('[data-w]'); if (!w) return; const k = w.dataset.w; if (k === 'here' || k === 'maps') { const q = $q(); store.set('way-by', k); waySheet(); if (q) { const f = document.querySelector('#w-q'); f.value = q; f.oninput(); } return; }
    if (k === 'hover' || k === 'place') return auto.open(k); if (k === 'forget') { store.set('ways', []); tell(); return list(); } if (k === 'find') return seek($q()); if (k === 'now') return W.sheet(); if (k === 'ask') return toMaps({ n: $q(), q: $q() }); if (k === 'map') return toMaps(null); go(L[+k]);
  };
}
const keep = d => { store.set('ways', [d, ...store.get('ways', []).map(placed).filter(o => o.n !== d.n || sure(o) && sure(d) && inverse(o.lat, o.lon, d.lat, d.lon).d > 500)].slice(0, SHOWN)); tell(); };
export function tell() { if (auto && auto.ways) try { auto.ways(JSON.stringify(store.get('ways', []).map(placed).filter(sure).map(d => ({ n: d.n, sub: d.sub || '', lat: d.lat, lon: d.lon })))); } catch { /* an older Android side */ } }      // so that the car's list has them too

// Both start drive mode if it is not on. A real road never goes with the practice drive.
const where = i => { if (i.place !== 'no' || i.car || asked) return true; asked = true; toast('First allow the location. Then choose the place again', 6000); return false; };
// d: { n: what it is called, lat, lon }
export function goHere(d) {
  closeSheet(); keep(d); const i = info() || {}, D = ctx.drive; if (S.drive && D.demo) D.stop(); if (!S.drive) D.start(); else if (i.place === 'no') D.seek();
  if (i.car && !i.radio && auto) auto.open('radio'); D.toward(d);      // in the car the storm radio takes the route from the store
}
// d: { n, lat, lon } or { n, q } with words to look for, or null for just the map app
export function toMaps(d) {
  closeSheet(); if (d) keep(d); const i = info() || {}, D = ctx.drive, on = S.drive && !i.car && !D.demo; if (D.way.on) D.way.end(true); if (S.drive && (i.car || D.demo)) D.stop(); if (!i.car && !S.drive) D.start();      // in the car the storm radio does the talking
  if (i.place === 'no' && on) D.seek(); if (!where(i)) return;      // drive mode has just asked for it, and that question must not end up in the small window
  if (!i.car && !i.radio) D.lent = true;      // then the storm radio only stands in for the small window, and ends with drive mode
  auto.way(d ? sure(d) ? `${d.lat},${d.lon}` : d.q || d.n : '', !!(d && sure(d)));
}
