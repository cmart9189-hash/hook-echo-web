// The first file the browser version runs. The app looks for this name to know that there is no phone around it (js/util.js), and web.js fills it in.
const wide = matchMedia('(min-width:1000px) and (min-height:560px)');      // a computer's screen. The same line stands in web.css
window.HookWeb = { wide };

// Drive mode keeps the screen on. On the phone the Android side does that.
let lock = null, want = false;
const hold = async () => { if (!want || lock || document.hidden || !navigator.wakeLock) return; try { const l = lock = await navigator.wakeLock.request('screen'); l.addEventListener('release', () => { if (lock === l) lock = null; }); if (!want) l.release(); } catch { lock = null; } };
document.addEventListener('visibilitychange', hold);              // the browser lets go of it whenever the page is out of sight
window.HookDrive = { awake(on) { want = !!on; if (on) hold(); else if (lock) lock.release(); } };
