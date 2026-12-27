// The one script that every old browser can read, so it is written in the old way. If the app cannot start here, it says why in plain words instead of leaving an empty page.
(function () {
  var W = window, open = false;
  var TEXT = {
    old: ['This browser is too old for Hook Echo', 'It runs in Chrome or Edge from version 105 on, in Firefox from 121 on, and in Safari from 16.4 on, which came with iOS 16.4 in March 2023.', 'Update the browser, or on an iPhone or iPad its system, and open this page again.'],
    draw: ['This browser cannot draw the map', 'Hook Echo draws with the graphics card, by way of WebGL 2. That is switched off or missing here.', 'In Chrome or Edge, open Settings, then System, turn on "Use graphics acceleration when available" and restart the browser. Or open this page in another browser.'],
    part: ['Hook Echo did not start', 'Something did not load. Check the connection and try again.', '']
  };
  // why: old, draw or part. more: what the browser says about it, for whoever wants to look into it
  W.HookHalt = function (why, more) {
    if (open || !document.body) { if (!open) document.addEventListener('DOMContentLoaded', function () { W.HookHalt(why, more); }); return; }
    open = true; var T = TEXT[why] || TEXT.part, e = document.createElement('div'), put = function (tag, text, name) { if (!text) return null; var x = document.createElement(tag); x.textContent = text; if (name) x.className = name; e.appendChild(x); return x; };
    e.id = 'halt'; e.setAttribute('role', 'alert'); put('h1', T[0]); put('p', T[1]); put('p', T[2]); put('p', more ? String(more).slice(0, 200) : '', 'dim small'); put('button', 'Try again', 'btn').onclick = function () { this.disabled = true; this.textContent = 'One moment'; again(); }; document.body.appendChild(e);
  };
  // What the browser itself still has of this page may be of two versions, so all of it is fetched anew. If a newer version lies ready on this device (js/offline.js), or can be had, that one takes over.
  function again() {
    var SW = navigator.serviceWorker, done = false, go = function () { if (!done) { done = true; location.reload(); } }; if (!W.fetch || !W.Promise) return go(); setTimeout(go, 15000);
    var take = function (w) { SW.addEventListener('controllerchange', go); w.postMessage('go'); setTimeout(go, 4000); }, files = [location.href.split('#')[0]];
    [].forEach.call(document.querySelectorAll('script[src],link[rel=stylesheet],link[rel=modulepreload]'), function (e) { files.push(e.src || e.href); });
    var anew = function () { Promise.all(files.map(function (u) { return fetch(u, { cache: 'reload' }).then(function (r) { return r.blob(); }).then(null, function () {}); })).then(go, go); };
    (SW && SW.getRegistration ? SW.getRegistration() : Promise.resolve()).then(function (r) {
      if (!r) return anew(); if (r.waiting) return take(r.waiting);
      return r.update().then(null, function () {}).then(function () { var w = r.installing || r.waiting; if (!w) return anew(); var see = function () { if (w.state === 'installed') take(w); if (w.state === 'redundant') go(); }; w.addEventListener('statechange', see); see(); });
    }).then(null, go);
  }
  var fits = 'noModule' in document.createElement('script') && W.WebAssembly && W.DecompressionStream && W.TransformStream && W.OffscreenCanvas && W.createImageBitmap && [].findLast && W.AbortSignal && AbortSignal.prototype.throwIfAborted && W.CSS && CSS.supports && CSS.supports('selector(:has(a))');
  try { new RegExp('(?<=a)b'); } catch (e) { fits = false; }
  if (!fits) W.HookHalt('old');
  // A script or a style sheet of the app that did not arrive: the browser tells it to their own elements only. Or scripts of two versions, which do not go together: that is said to the window.
  W.addEventListener('error', function (e) {
    var t = e.target, up = document.body && document.body.classList.contains('ready'); if (up) return; if (t && (t.tagName === 'SCRIPT' || t.tagName === 'LINK' && t.rel === 'stylesheet')) W.HookHalt('part');
    if (t === W && e.error && e.error.name === 'SyntaxError' && String(e.filename).indexOf(location.origin) === 0) W.HookHalt('part', e.message);
  }, true);
})();
