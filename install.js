// "Install app" banner. Shows on phones/computers where the app can be installed,
// and disappears for good once the app is installed or opened as an installed app.
(() => {
  const KEY_DONE = 'tos-installed', KEY_SNOOZE = 'tos-install-snooze';
  const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (standalone()) { set(KEY_DONE, '1'); return; }

  const ua = navigator.userAgent;
  const iOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const iOSSafari = iOS && /safari/i.test(ua) && !/crios|fxios|edgios/i.test(ua);
  let deferred = null, bar = null;

  const hide = () => { if (bar) { bar.remove(); bar = null; } };
  const snoozed = () => Date.now() < Number(get(KEY_SNOOZE) || 0);

  function show(mode) {
    if (bar || get(KEY_DONE) === '1' || snoozed() || standalone()) return;
    bar = document.createElement('div');
    bar.id = 'installBar';
    bar.setAttribute('role', 'dialog');
    const text = mode === 'ios'
      ? 'To install: tap the <b>Share</b> button <span aria-hidden="true">⬆️</span>, then <b>Add to Home Screen</b>.'
      : 'Add Integrity Center to your home screen. It opens like an app.';
    bar.innerHTML = `<img src="icon-192.png" alt="" width="44" height="44"><div class="ib-text"><strong>Install Integrity Center</strong><span>${text}</span></div>${mode === 'ios' ? '' : '<button class="ib-go" type="button">Install</button>'}<button class="ib-x" type="button" aria-label="Not now">×</button>`;
    document.body.append(bar);
    bar.querySelector('.ib-x').onclick = () => { set(KEY_SNOOZE, String(Date.now() + 3 * 864e5)); hide(); };
    const go = bar.querySelector('.ib-go');
    if (go) go.onclick = async () => {
      if (!deferred) return;
      deferred.prompt();
      const choice = await deferred.userChoice.catch(() => ({}));
      deferred = null;
      if (choice.outcome === 'accepted') { set(KEY_DONE, '1'); }
      hide();
    };
  }

  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; setTimeout(() => show('prompt'), 1500); });
  window.addEventListener('appinstalled', () => { set(KEY_DONE, '1'); deferred = null; hide(); });
  matchMedia('(display-mode: standalone)').addEventListener?.('change', e => { if (e.matches) { set(KEY_DONE, '1'); hide(); } });
  if (iOSSafari) setTimeout(() => show('ios'), 2500);
})();
