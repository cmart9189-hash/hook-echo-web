// Where the browser version starts, just before the app itself (js/app.js). It fills in what the app finds under this name (web in js/util.js). Nothing in web/js may import app.js:
// it would start before this is done. What these files need of it comes with begin().
import './first.js';
import { settings } from './util.js';
import { VERSION } from './hosts.js';
import { reach } from './reach.js';
import { tile, late } from './tiles.js';
import * as desk from './desk.js';
import * as address from './address.js';
import * as watch from './watch.js';
import * as offline from './offline.js';
import * as pages from './pages.js';
import * as keys from './keys.js';

const W = window.HookWeb, line = () => navigator.connection || {}, mouse = matchMedia('(hover:hover) and (pointer:fine)');
Object.assign(W, {
  version: VERSION, reach, tile, late, watch, room: desk.room, side: desk.side, center: desk.center, lost: desk.lost, area: desk.area, free: desk.free, box: desk.box, reads: desk.reads, back: address.back,
  metered: () => settings.lite || !!line().saveData || line().type === 'cellular',
  hand: s => mouse.matches ? s.replace(/\bTap\b/g, 'Click').replace(/\btap\b/g, 'click') : s,
  painted() { desk.painted(); address.write(); },
  nowhere: e => { e.innerHTML = '<h1 style="font-size:30px;margin-bottom:12px">Forecast</h1><p>Save a place or allow the location, and its forecast will be here.</p><button class="btn" data-act="find" style="margin-top:14px">Choose a place</button>'; },
  // The app did not start. Most of the time a computer that draws no 3D pictures for web pages is behind it, or a file that did not come
  failed(e) { let gl = null; try { gl = document.createElement('canvas').getContext('webgl2'); } catch { /* none */ } if (gl) window.HookHalt('part', (e.message || '').startsWith('{') ? '' : e.message); else window.HookHalt('draw'); },
  begin(api) {
    for (const part of [desk, address, watch, pages, keys, offline]) part.begin(api);
    document.addEventListener('click', e => { const b = e.target.closest('[data-act]'), k = b && b.dataset.act; if (k === 'find') pages.search(); if (k === 'help') pages.help(); if (k === 'link') address.share(); });
    if (!api.known && !api.back) { pages.search(true); desk.whole(); } else if (navigator.permissions) navigator.permissions.query({ name: 'geolocation' }).then(p => { if (p.state === 'granted') api.locate(true); }, () => {});      // the browser is only asked for the place when somebody wants it, but once that is allowed the mark on the map goes along
  },
});
