// The browser version on a computer's screen: the sections in a bar at the left, the pages in a panel beside the map, and all controls of the map in one bar below it.
// The map itself always fills the window. The panel and the bars lie over it, and the map is told how much of it they cover (its padding), so that its middle is the middle of what is in sight.
// Everything here also has to put up with the window getting smaller than that, down to the layout of the phone, and larger again.
import { $, $$ } from './util.js';

const RAIL = 76, wide = window.HookWeb.wide, B = document.body; let A = null;      // A: what app.js hands over in begin()
const button = (id, act, name, icon) => `<button${id ? ` id="${id}"` : ''} data-act="${act}" aria-label="${name}"><svg><use href="#i-${icon}"/></svg></button>`;
// More signs for the ones in index.html
$('svg defs').insertAdjacentHTML('beforeend', '<symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol><symbol id="i-minus" viewBox="0 0 24 24"><path d="M5 12h14"/></symbol><symbol id="i-help" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.8"/><path d="M9.4 9.4a2.7 2.7 0 1 1 4 2.5c-.9.5-1.4 1-1.4 2.1"/><circle cx="12" cy="17" r="1" fill="currentColor" stroke="none"/></symbol><symbol id="i-link" viewBox="0 0 24 24"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3A4.5 4.5 0 0 0 13 4.6l-1.3 1.3M14 10a4.5 4.5 0 0 0-6.4 0l-3 3A4.5 4.5 0 0 0 11 19.4l1.3-1.3"/></symbol>');
$('#tabs').insertAdjacentHTML('beforebegin', `<div id="rail"><img src="icons/icon-48.png" alt="" width="40" height="40">${button('b-find', 'find', 'Search', 'search')}</div><div id="rail-end">${button('b-link', 'link', 'Copy a link to this view', 'link')}${button('b-help', 'help', 'Help and about', 'help')}</div>`);
$('#step').insertAdjacentHTML('afterend', `<div id="zoom" aria-label="Zoom">${button('', 'zoom-in', 'Zoom in', 'plus')}${button('', 'zoom-out', 'Zoom out', 'minus')}</div><div id="tip" aria-hidden="true" hidden></div>`);
$('#page-forecast').insertAdjacentHTML('afterend', button('side-x', 'side-close', 'Close', 'x'));
for (const [act, n] of [['layers', 'Layers'], ['split', 'Split'], ['wind', 'Wind'], ['metars', 'METARs'], ['tornado', 'Tornado'], ['locate', 'My place'], ['tools', 'Tools']]) $(`#side [data-act=${act}]`).dataset.n = n;

// ---- how much of the map is covered ----
const opened = () => $('#sheet').classList.contains('on') || !!B.dataset.beside, deck = () => parseFloat(document.documentElement.style.getPropertyValue('--deck')) || 0;
const cover = () => !wide.matches || A && A.S.drive ? { left: 0, top: 0, right: 0, bottom: 0 } : { left: RAIL + (opened() ? $('#sheet').offsetWidth : 0), top: 0, right: 0, bottom: deck() };
const NONE = { left: 0, top: 0, right: 0, bottom: 0 }; let pad = NONE, press = null, trip = null, fresh = true, laid = wide.matches;      // press: the last click on the map. trip: the last flight of the map that somebody asked for. laid: the layout that this was made for
// The panel came or went, or the bar below has another height. What is on the map stays where it is, only its middle is another place now. A flight under way goes on, to the new middle.
export function room() {
  if (!A || laid !== wide.matches) return; const p = cover(), open = p.left > RAIL, came = open && !B.classList.contains('panel'); B.classList.toggle('panel', open); if (A.split.on) { pad = NONE; return A.split.fit(); } if (p.left === pad.left && p.bottom === pad.bottom) return;
  const m = A.map, fly = m.isMoving() && trip; if (fresh) { fresh = false; pad = p; m.jumpTo({ center: m.getCenter(), padding: p }); return; }      // at the start the middle that was asked for is meant to be in the middle of what is in sight
  if (m.isMoving() && !fly) { m.once('moveend', () => room()); return; }      // somebody is dragging it right now
  pad = p; const { width: W, height: H } = m.transform, c = m.unproject([(p.left + W) / 2, (H - p.bottom) / 2]); trip = null; m.jumpTo({ center: c, padding: p }); if (fly) { fly(); return; }
  if (came && press && performance.now() - press.t < 1500) { const q = m.project(press.at), need = p.left + 90 - q.x; if (need > 0 && q.x > -50) m.panBy([-need, 0], { duration: 260 }); }      // what was clicked is not to end up below the panel
}
// The middle of the map as it is without the panel. This one is kept for the next visit and stands in a link: the panel opens again after the start, and the map would go half a panel further to the side every time.
const mid = () => { const { width: W, height: H } = A.map.transform, p = A.split.on ? NONE : pad; return [(Math.min(p.left, RAIL) + W) / 2, (H - p.bottom) / 2]; };
export const middle = () => !A ? null : pad.left > RAIL && !A.split.on ? A.map.unproject(mid()) : A.map.getCenter();
// After the split screen, where no map lies under anything: the one map fills the window again
export const center = () => { at = null; fresh = true; pad = NONE; room(); };
// The part of the map in sight, in pixels of the window
export const area = () => { const p = cover(); return { left: p.left, top: p.top, right: innerWidth - p.right, bottom: innerHeight - p.bottom }; };
export const box = g => { const a = area(); return [a.left + g, a.top + g, a.right - g, a.bottom - g]; };
// How much to leave free around something that is to be shown whole. The map adds what is covered.
export const free = () => { const a = area(), w = a.right - a.left, low = Math.max(0, ...[...$('#hud').children].map(c => c.getBoundingClientRect()).filter(r => r.width).map(r => r.bottom)); return { top: Math.min(low + 16, (a.bottom - a.top) * .3), bottom: 34, left: Math.min(50, w * .1), right: Math.min(110, w * .2) }; };

// The whole country, for the first visit. In a small window the question where to look lies over the lower half of the map, or beside it on a phone held sideways.
export const whole = () => {
  const m = A.map, b = [[-124.8, 24.4], [-66.9, 49.4]]; if (wide.matches) return m.fitBounds(b, { padding: A.split.free() || { top: 84, bottom: 14, left: 14, right: 84 }, animate: false });
  const e = $('#sheet'), [W, H] = [innerWidth, innerHeight], beside = e.offsetWidth < W * .7 && e.offsetHeight > H * .6, p = beside ? { top: 8, bottom: 8, left: e.offsetLeft + e.offsetWidth + 6, right: 54 } : { top: 96, bottom: Math.min(H * .6, e.offsetHeight + 8), left: 6, right: 6 };
  const c = m.cameraForBounds(b, { padding: p }); m.jumpTo({ center: [-95.85, 37.95], zoom: Math.max(m.getMinZoom(), c ? c.zoom : 0) }); m.panBy([(p.right - p.left) / 2, (p.bottom - p.top) / 2], { animate: false });      // the map does not go out as far as a small window would need, so its middle counts
};

// ---- the pages beside the map ----
const PANE = /^(alerts|forecast)$/;
const mark = () => { $('#sheet').setAttribute('aria-modal', !wide.matches); for (const b of $$('#tabs button')) if (PANE.test(b.dataset.tab) && wide.matches) b.setAttribute('aria-expanded', B.dataset.beside === b.dataset.tab); else b.removeAttribute('aria-expanded'); };
const put = name => { if (name) B.dataset.beside = name; else B.removeAttribute('data-beside'); mark(); };
export function side(name) {
  if (!A || !PANE.test(name)) return false; A.closeSheet(); put(name); (name === 'alerts' ? A.ctx.alerts : A.ctx.forecast).page(); $('#page-' + name).scrollTop = 0; room(); into($('#page-' + name)); window.HookWeb.painted(); return true;
}
export const toggle = name => B.dataset.beside === name && !$('#sheet').classList.contains('on') && close();
export function close() { const n = B.dataset.beside; if (!n) return false; put(''); room(); out($('#page-' + n)); window.HookWeb.painted(); return true; }
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b && wide.matches && B.dataset.beside === b.dataset.tab && !$('#sheet').classList.contains('on')) { e.stopPropagation(); close(); } }, true);      // once more on the same one closes it
// Whoever opens a panel with a key is in it with the next Tab, and back at the same button when it closes. With the mouse the focus stays where it is, and nothing keeps it that is out of sight.
let typed = false; const before = new Map(); for (const [k, v] of [['keydown', true], ['pointerdown', false]]) addEventListener(k, () => { typed = v; }, true); for (const s of ['#sheet-b', '#page-alerts', '#page-forecast']) $(s).tabIndex = -1;
export const into = e => { const a = document.activeElement; if (!typed || e.contains(a)) return; if (a !== B) before.set(e, a); (e.id === 'sheet' ? $('#sheet-b') : e).focus({ preventScroll: true }); };
export const out = e => { const a = document.activeElement, to = before.get(e); before.delete(e); if (a !== B && !e.contains(a)) return; a.blur(); if (typed && to && to.isConnected && to.getClientRects().length) to.focus({ preventScroll: true }); };
// The window got smaller or larger than what this layout takes. The same place stays in the middle.
function turn() {
  const { S, map: m } = A, c = middle(), still = !m.isMoving(); laid = wide.matches; $(wide.matches ? '#play' : '#tilt').after($('#step')); const page = wide.matches ? S.tab : B.dataset.beside;      // with that much room the buttons for one scan back and forward stand in the time line, next to play
  if (PANE.test(page || '')) { if (wide.matches) { A.tab(S.last || 'radar'); side(page); } else { put(''); A.tab(page); } }
  const s = $('#sheet'); if (s.classList.contains('on')) { const over = !s.classList.contains('peek') && !wide.matches; A.flow.hold(over); $('#scrim').classList.toggle('on', over); } mark(); A.deckHeight(); room(); A.chips(); A.paint();
  m.resize(); if (still && !m.isMoving()) { const q = m.project(c), [x, y] = mid(); if (Math.hypot(q.x - x, q.y - y) > 1) m.panBy([q.x - x, q.y - y], { animate: false }); }
}

// ---- the mouse ----
// Beside it stands what the map shows there, and the key of the colors points at it. Over what can be clicked it becomes a hand.
let at = null, due = 0, shown = '', on = true; const mouse = matchMedia('(hover:hover)');
const CLICK = ['tor-i', 'odds-i', 'cells-i', 'lsr-i', 'sites-i', 'obs-c', 'obs-d', 'warn-fill', 'watch-fill', 'md-l', 'ways-i', 'paths-i', 'past-i', 'ways-d', 'paths-d', 'past-d', 'ways-l', 'paths-l', 'past-l', 'ways-c', 'paths-c', 'front-x', 'front-h'];
export const reads = () => on && mouse.matches && wide.matches;
export const setReads = x => { on = x; tip(); };
export const painted = () => { if (at) later(); };
export const lost = () => { at = null; };                        // the maps of the split screen have moved
function later() { if (!due) due = requestAnimationFrame(() => { due = 0; tip(); }); }
function tip() {
  const e = $('#tip'), m = A.map, { S } = A, still = at && !m.isMoving() && !S.drive, many = A.split.on, v = still && !many && reads() ? A.read(at) : null; e.hidden = !v; if (!still) { if (many) A.split.mark(null); return; }
  const over = S.tab !== 'outlook' && m.queryRenderedFeatures([at.x, at.y], { layers: CLICK.filter(l => m.getLayer(l)) }).some(f => !(f.layer.id === 'sites-i' && f.properties.id === A.engine.site)); m.getCanvas().style.cursor = over ? 'pointer' : ''; if (many) A.split.mark(reads() ? at : null);
  if (!v) return; const html = `<b>${v.text}</b>${v.more ? `<small>${v.more}</small>` : ''}`; if (html !== shown) e.innerHTML = shown = html;
  const w = e.offsetWidth, h = e.offsetHeight, a = area(), x = at.x + 18 + w > a.right - 8 ? at.x - w - 14 : at.x + 18, y = at.y + 20 + h > a.bottom - 8 ? at.y - h - 12 : at.y + 20; e.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
}

export function begin(api) {
  A = api; const m = A.map; for (const k of ['flyTo', 'easeTo', 'fitBounds']) { const f = m[k].bind(m); m[k] = (...a) => { if (deep) return f(...a); const go = () => { deep++; try { return f(...a); } finally { deep--; trip = m.isMoving() ? go : null; } }; return go(); }; }
  m.on('moveend', () => { if (!m.isMoving()) trip = null; later(); }); m.on('movestart', later); for (const k of ['mousedown', 'touchstart']) m.on(k, e => { press = { t: performance.now(), at: e.lngLat }; });
  m.on('mousemove', e => { at = e.point; later(); }); m.getCanvasContainer().addEventListener('mouseleave', () => { at = null; $('#tip').hidden = true; if (A.split.on) A.split.mark(null); if (!A.S.inspect) $('#bar-mark').hidden = true; });
  wide.addEventListener('change', turn); const R = new ResizeObserver(() => { if (wide.matches) A.deckHeight(); }); R.observe($('#deck')); R.observe($('#odeck')); new ResizeObserver(() => A.paint()).observe($('#bar'));
  document.addEventListener('click', e => { const b = e.target.closest('button'), k = b && b.dataset.act; if (/^zoom-/.test(k) && A.S.deep) A.ctx.deep.zoom(k === 'zoom-in' ? .75 : 1.33); else if (k === 'zoom-in') m.zoomIn({}, { originalEvent: e }); else if (k === 'zoom-out') m.zoomOut({}, { originalEvent: e }); if (k === 'side-close') close(); if (e.detail && b && (wide.matches || mouse.matches)) b.blur(); });      // after a click with the mouse the space bar is for the loop again, not for that button
  turn();
}
let deep = 0;                                                     // one flight is often made of others: fitBounds asks for a flyTo
