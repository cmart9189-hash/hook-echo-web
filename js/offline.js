// Keeps the page on this device, so that it starts at once and also without a connection (sw.js), says when there is a new version, and puts it among the apps if somebody wants that.
import { $ } from './util.js';

const SW = navigator.serviceWorker, ua = navigator.userAgent, ios = /iP(hone|ad|od)/.test(ua) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1, safari = ios || /Safari/.test(ua) && !/Chrom|Android/.test(ua); let offer = null, reg = null, waiting = null, looked = 0; const hear = new Set();
addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; for (const f of hear) f(); });      // Chrome and Edge ask when the page wants it, not by themselves
addEventListener('appinstalled', () => { offer = null; for (const f of hear) f(); });
export const onOffer = f => hear.add(f);
export const installed = () => ['standalone', 'minimal-ui', 'window-controls-overlay'].some(m => matchMedia(`(display-mode:${m})`).matches) || navigator.standalone === true;
export const forgets = safari && !installed();                       // after a week without a visit Safari throws out what a page has stored, but not what belongs to an app on the Home Screen or in the Dock
export const canInstall = () => !!offer && !installed();
export async function install() { const o = offer; if (!o) return false; offer = null; o.prompt(); const r = await o.userChoice.catch(() => ({})); for (const f of hear) f(); return r.outcome === 'accepted'; }
// How to do it by hand in this browser, where it cannot be done with a button
export function how() {
  if (installed()) return 'It is installed here.';
  if (ios) return 'On an iPhone or iPad: tap <b>Share</b> (in newer versions of Safari first the three dots), then <b>Add to Home Screen</b>. After that Hook Echo opens like an app, without the bars of the browser. It starts empty there: save your places and turn on the alerts once more.';
  if (/Android/.test(ua)) return 'In the menu of the browser, tap <b>Add to Home screen</b> or <b>Install app</b>. On an Android phone, the Hook Echo app can do more: warnings with the page closed, Android Auto and the small window over Google Maps.';
  if (safari) return 'On a Mac with Safari: <b>File</b>, then <b>Add to Dock</b>. It starts empty there: save your places and turn on the alerts once more.';
  if (/Firefox/.test(ua)) return /Windows/.test(ua) ? 'In Firefox on Windows: the icon at the right end of the address bar puts this page in the taskbar.' : 'Firefox can install pages on Windows only. A bookmark does the same, or open this page in Chrome or Edge to install it.'; return 'In Chrome or Edge: the install icon at the right end of the address bar, or in the menu under <b>Install Hook Echo</b>.';
}

function fresh(w) {                                               // a new version has been fetched and waits
  waiting = w; let e = $('#new'); if (e) return; e = document.createElement('div'); e.id = 'new'; e.setAttribute('role', 'status'); e.innerHTML = '<span>A new version is ready</span><button data-n="go">Load it</button><button data-n="x">Later</button>'; document.body.append(e);
  e.onclick = q => { const b = q.target.closest('[data-n]'); if (!b) return; if (b.dataset.n === 'go' && waiting) waiting.postMessage('go'); e.remove(); };
}
const more = () => { if (reg && Date.now() - looked > 36e5 && navigator.onLine !== false) { looked = Date.now(); reg.update().catch(() => {}); } };
export async function begin() {
  if (!SW || !isSecureContext) return; const first = !SW.controller; let gone = false;
  SW.addEventListener('controllerchange', () => {
    if (!first || waiting) { if (!gone) { gone = true; location.reload(); } return; }      // the new version has taken over. The address brings back what is on the screen
    for (const e of performance.getEntriesByType('resource')) if (/\/tiles\/[^/]+\.bin$/.test(e.name)) fetch(e.name).catch(() => {});      // on the first visit the map came before there was anything to keep it. Once more, for the next start without a connection
  });
  SW.addEventListener('message', e => { if (e.data && e.data.warning && window.openAlertId) window.openAlertId(e.data.warning); });
  try { reg = await SW.register('sw.js'); } catch { return; } if (!reg) return; looked = Date.now(); const see = w => { if (w && SW.controller) { if (w.state === 'installed') fresh(w); else w.addEventListener('statechange', () => { if (w.state === 'installed') fresh(w); }); } };
  see(reg.waiting); see(reg.installing); reg.addEventListener('updatefound', () => see(reg.installing)); if (!first) setTimeout(() => reg.update().catch(() => {}), 5e3);      // a browser looks for a new version by itself, but only once sw.js has nothing to do, and that can take minutes
  setInterval(more, 36e5); document.addEventListener('visibilitychange', () => { if (!document.hidden) more(); });
  if (installed() && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});      // then the browser does not throw it out when the disk gets full
}
