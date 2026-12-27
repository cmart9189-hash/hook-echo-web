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
    e.id = 'halt'; e.setAttribute('role', 'alert'); put('h1', T[0]); put('p', T[1]); put('p', T[2]); put('p', more ? String(more).slice(0, 200) : '', 'dim small'); put('button', 'Try again', 'btn').onclick = function () { location.reload(); }; document.body.appendChild(e);
  };
  var fits = 'noModule' in document.createElement('script') && W.WebAssembly && W.DecompressionStream && W.TransformStream && W.OffscreenCanvas && W.createImageBitmap && [].findLast && W.AbortSignal && AbortSignal.prototype.throwIfAborted;
  try { new RegExp('(?<=a)b'); } catch (e) { fits = false; }
  if (!fits) W.HookHalt('old');
  // a script of the app that did not arrive. The browser tells it to the script's own element only
  W.addEventListener('error', function (e) { var t = e.target; if (t && t.tagName === 'SCRIPT') W.HookHalt('part'); }, true);
})();
