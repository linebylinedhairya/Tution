// Language (English / Hindi / Marathi) and light / dark mode. The choice is saved on each device.
// Salary slips and Excel downloads stay in English.
(() => {
  const read = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  let lang = read('lang', 'en');
  let theme = read('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  const table = {};
  for (const line of window.TRANSLATIONS.trim().split('\n')) {
    const [en, hi, mr] = line.split('|');
    table[en] = { hi, mr };
  }
  // Sentences that contain names, numbers or dates. {0} is copied; {t0} is translated too.
  const patterns = window.TRANSLATION_PATTERNS.map(([en, hi, mr]) => [new RegExp('^' + en + '$'), { hi, mr }]);
  const dateWords = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\b/g;
  const isDate = s => /^(\w+day,? )?(\d{1,2} \w+|\w+ \d{1,2})(,? \d{4})?$/.test(s) || /^\w+ \d{4}$/.test(s);

  function tr(text) {
    if (lang === 'en') return text;
    const key = text.replace(/\s+/g, ' ').trim();
    if (!key) return text;
    const lead = text.match(/^\s*/)[0], tail = text.match(/\s*$/)[0];
    const done = out => lead + out + tail;
    if (table[key]?.[lang]) return done(table[key][lang]);
    if (key.endsWith(' ·')) return done(tr(key.slice(0, -2)) + ' ·');
    if (isDate(key) && key.search(dateWords) >= 0) return done(key.replace(dateWords, w => table[w]?.[lang] || w));
    if (key.includes(' · ')) return done(key.split(' · ').map(tr).join(' · '));
    for (const [re, out] of patterns) {
      const m = key.match(re);
      if (m) return done(out[lang].replace(/\{(t?)(\d)\}/g, (_, t, i) => t ? tr(m[+i + 1] || '') : (m[+i + 1] || '')));
    }
    if (key.startsWith('· ')) return done('· ' + tr(key.slice(2)));
    return text;
  }

  const ATTRS = ['placeholder', 'title', 'aria-label'];
  const skip = el => !el || el.closest('#printArea, #prefs, textarea, script, style, code, [data-noi18n]');
  // Remember the English original so the language can be switched back at any time.
  function textNode(n) {
    if (skip(n.parentElement)) return;
    if (n.nodeValue !== n.shown) n.original = n.nodeValue;
    const out = tr(n.original);
    n.shown = out;
    if (n.nodeValue !== out) {
      const p = n.parentElement;
      if (p.tagName === 'OPTION' && !p.hasAttribute('value')) p.setAttribute('value', n.original);
      n.nodeValue = out;
    }
  }
  function attributes(el) {
    if (skip(el) && el.tagName !== 'TEXTAREA') return;
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      el.originals ||= {}; el.shownAttrs ||= {};
      const now = el.getAttribute(a);
      if (now !== el.shownAttrs[a]) el.originals[a] = now;
      const out = el.shownAttrs[a] = tr(el.originals[a]);
      if (now !== out) el.setAttribute(a, out);
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return textNode(root);
    if (root.nodeType !== 1) return;
    attributes(root);
    root.childNodes.forEach(walk);
  }

  for (const name of ['confirm', 'prompt', 'alert']) {
    const native = window[name].bind(window);
    window[name] = (message, ...rest) => native(String(message).split('\n').map(tr).join('\n'), ...rest);
  }

  const bar = document.createElement('div');
  bar.id = 'prefs';
  bar.innerHTML = '<select aria-label="Language"><option value="en">English</option><option value="hi">हिन्दी</option><option value="mr">मराठी</option></select><button type="button"></button>';
  const [pick, toggle] = bar.children;

  function apply() {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = lang;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0f1420' : '#ffffff');
    toggle.textContent = theme === 'dark' ? '☀️' : '🌙';
    toggle.title = toggle.ariaLabel = theme === 'dark' ? 'Light mode' : 'Dark mode';
    pick.value = lang;
    walk(document.body);
  }
  pick.onchange = () => { lang = pick.value; save('lang', lang); apply(); };
  toggle.onclick = () => { theme = theme === 'dark' ? 'light' : 'dark'; save('theme', theme); apply(); };

  // Pop-up boxes cover the page, so the controls move inside whichever box is open.
  const place = () => {
    const host = [...document.querySelectorAll('dialog[open]')].pop() || document.body;
    if (bar.parentElement !== host) host.append(bar);
  };

  document.body.append(bar);
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(walk);
      else if (m.type === 'characterData') textNode(m.target);
      else if (m.attributeName !== 'open') attributes(m.target);
    }
    place();
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS, 'open'] });
  apply();
})();
