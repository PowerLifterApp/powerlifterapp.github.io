/* The Help search, as the apps do it (HelpSearch.swift). Pure: no page, no storage, so Node can test it
   (tools/site/test_search.js). Every word of the query must start a word of the question, of one of its other
   wordings, or of the answer; ranked in that order. A lead-in such as "how do I" is dropped. */
var PLSearch = (function () {
  'use strict';
  var FILLER = {};
  'how do does can could i me my you to a an the is are what where when why in on of it for with please powerlifter'
    .split(' ').forEach(function (w) { FILLER[w] = 1; });

  /* Lowercase, accents removed, and the spoken and typed forms of a term made one ("1 rm", "e 1 rm", "pull ups"). */
  function fold(text) {
    return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/\be[\s-]*1[\s-]*rm\b/g, 'e1rm').replace(/\b1[\s-]*rm\b/g, '1rm').replace(/\bpull[\s-]*ups?\b/g, 'pullups');
  }
  function tokens(text) { return fold(text).split(/[^a-z0-9]+/).filter(Boolean); }
  function queryWords(text) {
    var all = tokens(text), meaningful = all.filter(function (w) { return !FILLER[w]; });
    return meaningful.length ? meaningful : all;
  }
  function starts(word, list) {
    for (var i = 0; i < list.length; i++) if (list[i].lastIndexOf(word, 0) === 0) return true;
    return false;
  }
  /* rows: {i: id, q: question, a: [wordings], x: answer text, y: spoken line}. */
  function prepare(rows) {
    return rows.map(function (r, order) {
      return {
        row: r, order: order, q: tokens(r.q), a: r.a.map(tokens), x: tokens(r.x + ' ' + r.y),
        phrases: r.a.map(function (w) { return queryWords(w).join(' '); }), qp: queryWords(r.q).join(' ')
      };
    });
  }
  function score(words, phrase, it) {
    var total = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (starts(w, it.q)) total += 100;
      else if (it.a.some(function (l) { return starts(w, l); })) total += 50;
      else if (starts(w, it.x)) total += 10;
      else return null;
    }
    if (it.phrases.indexOf(phrase) >= 0) total += 1000;
    else if (it.phrases.some(function (p) { return p.indexOf(phrase) >= 0; }) || it.qp.indexOf(phrase) >= 0) total += 200;
    return total;
  }
  /* The rows that hold every word of the query, best first. Equal scores keep the catalog's order. */
  function find(query, index) {
    var words = queryWords(query);
    if (!words.length) return [];
    var phrase = words.join(' '), hits = [];
    index.forEach(function (it) { var s = score(words, phrase, it); if (s != null) hits.push({ it: it, s: s }); });
    hits.sort(function (x, y) { return x.s !== y.s ? y.s - x.s : x.it.order - y.it.order; });
    return hits.map(function (h) { return h.it.row; });
  }
  return { tokens: tokens, queryWords: queryWords, prepare: prepare, find: find };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PLSearch;

/* Powerlifter Help: the page's behaviour. No library. The page reads without it: every answer is in the HTML.
   This adds the Appearance switch, the search panel, the filter chips, opening an answer from its link, and
   moving between pages of one platform without a full reload.
   ?theme= and ?look= set the Style and Look for a visit (an app can pass its own). ?preview=1 keeps a page from
   storing anything; with it, ?show=appearance and ?open=<id> pose a page for the preview board.
   Nothing here writes HTML from a string: text reaches the page as text nodes, and the only pages it fetches are
   this site's own. The page's policy (see build_site.py) allows nothing else. */
(function () {
  'use strict';
  var doc = document, root = doc.documentElement, body = doc.body;
  var params = new URLSearchParams(location.search);
  var preview = !!params.get('preview');
  var calm = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function all(sel, el) { return Array.prototype.slice.call((el || doc).querySelectorAll(sel)); }
  function one(sel, el) { return (el || doc).querySelector(sel); }
  function make(tag, cls, text) { var el = doc.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; }
  function keep(key, value) { if (preview) return; try { localStorage.setItem(key, value); sessionStorage.removeItem(key); } catch (e) { /* storage is off: the choice lasts for this page */ } }
  function linkOf(e) { return e.target && e.target.closest ? e.target.closest('a') : null; }

  /* Appearance: Look (System, Light, Dark) and Style (Standard, Iron, Clipboard), as in the app. It lives in
     the header, which stays put from page to page. */
  var pop = doc.getElementById('appearance'), popBtn = one('[data-appearance]');
  function paintAppearance() {
    var style = root.getAttribute('data-theme') || 'standard', look = root.getAttribute('data-look') || 'auto';
    all('[data-style]', pop).forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-style') === style)); });
    all('[data-look]', pop).forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-look') === look)); });
  }
  function closePop() { if (pop && !pop.hidden) { pop.hidden = true; popBtn.setAttribute('aria-expanded', 'false'); } }
  if (pop && popBtn) {
    paintAppearance();
    popBtn.addEventListener('click', function (e) { e.stopPropagation(); pop.hidden = !pop.hidden; popBtn.setAttribute('aria-expanded', String(!pop.hidden)); });
    pop.addEventListener('click', function (e) {
      e.stopPropagation();
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-style')) {
        var style = b.getAttribute('data-style');
        if (style === 'standard') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', style);
        keep('pl.theme', style);
      } else if (b.hasAttribute('data-look')) {
        var look = b.getAttribute('data-look');
        if (look === 'auto') root.removeAttribute('data-look'); else root.setAttribute('data-look', look);
        keep('pl.look', look);
      }
      paintAppearance();
    });
    if (preview && params.get('show') === 'appearance') { pop.hidden = false; popBtn.setAttribute('aria-expanded', 'true'); }
  }

  /* Search. The rules are in search.js (PLSearch); this part draws the results. */
  var queryWords = PLSearch.queryWords;
  function matcher(words) {
    var parts = words.map(function (w) { return w.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'); });
    return new RegExp('(^|[^A-Za-z0-9])(' + parts.join('|') + ')', 'gi');
  }
  function marked(el, text, words) {
    var re = matcher(words), last = 0, m;
    while ((m = re.exec(text))) {
      var at = m.index + m[1].length;
      el.appendChild(doc.createTextNode(text.slice(last, at)));
      el.appendChild(make('mark', '', m[2]));
      last = at + m[2].length;
    }
    el.appendChild(doc.createTextNode(text.slice(last)));
    return el;
  }
  function snippet(text, words) {
    var m = matcher(words).exec(text), from = m ? Math.max(0, m.index - 48) : 0;
    if (from > 0) { var sp = text.indexOf(' ', from); from = sp >= 0 && sp < from + 20 ? sp + 1 : from; }
    var cut = text.slice(from, from + 150);
    return (from > 0 ? '…' : '') + cut + (from + 150 < text.length ? '…' : '');
  }
  var indexes = {};   /* index address -> its rows, ready to search (or the callbacks waiting for them) */
  var search = null;  /* the search field of the page now showing */
  function loadIndex(then) {   /* then(rows), or then(null) when the index did not load */
    var src = new URL(body.getAttribute('data-index'), location.href).href, held = indexes[src];
    if (held && held.rows) { then(held.rows); return; }
    if (held) { held.waiting.push(then); return; }
    held = indexes[src] = { waiting: [then] };
    var s = doc.createElement('script');
    s.src = src;
    var give = function (rows) { held.waiting.splice(0).forEach(function (f) { f(rows); }); };
    s.onload = function () { held.rows = PLSearch.prepare(window.PL_INDEX || []); give(held.rows); };
    /* Not kept, so the next letter typed asks for it again. */
    s.onerror = function () { delete indexes[src]; s.remove(); give(null); };
    doc.head.appendChild(s);
  }
  function initSearch() {
    var form = one('main .search');
    search = null;
    if (!form) return;
    var input = one('input', form), panel = one('.results', form), base = body.getAttribute('data-base') || '';
    var shown = [], picked = -1;
    var open = function (yes) {
      panel.hidden = !yes;
      form.classList.toggle('open', yes);
      input.setAttribute('aria-expanded', String(yes && shown.length > 0));
    };
    var shut = function () { pick(-1); open(false); };
    /* The keyboard stays in the field; aria-activedescendant tells a screen reader which answer is picked. */
    var pick = function (n) {
      picked = n;
      shown.forEach(function (a, i) { a.setAttribute('aria-selected', String(i === n)); });
      if (shown[n]) { input.setAttribute('aria-activedescendant', shown[n].id); shown[n].scrollIntoView({ block: 'nearest' }); }
      else input.removeAttribute('aria-activedescendant');
    };
    var say = function (text) {
      var none = make('div', 'none'), mail = make('a', 'btn', 'Email us');
      none.appendChild(make('p', '', text)).setAttribute('role', 'status');
      mail.href = body.getAttribute('data-mailto');
      none.appendChild(mail);
      panel.appendChild(none);
    };
    var render = function (rows) {
      var query = input.value.trim();
      panel.textContent = ''; shown = []; pick(-1);
      if (!query) { open(false); return; }
      var words = queryWords(query), found = rows ? PLSearch.find(query, rows) : [];
      if (!rows) say('Search did not load. Check your connection and type again.');
      else if (!found.length) say('No answer found for “' + query + '”.');
      found.slice(0, 12).forEach(function (r, n) {
        var a = make('a', 'hit'); a.id = 'hit-' + n; a.href = base + r.t + '.html#' + r.i; a.setAttribute('role', 'option');
        a.appendChild(make('small', '', r.s));
        a.appendChild(marked(make('b'), r.q, words));
        a.appendChild(marked(make('span'), snippet(r.x, words), words));
        panel.appendChild(a); shown.push(a);
      });
      /* A list box may hold nothing but choices, so it is one only while it has some. */
      if (shown.length) panel.setAttribute('role', 'listbox'); else panel.removeAttribute('role');
      open(true);
    };
    var run = function () { loadIndex(render); };
    input.addEventListener('focus', function () { loadIndex(function (rows) { if (input.value.trim()) render(rows); }); });
    input.addEventListener('input', run);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); pick(Math.min(picked + 1, shown.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); pick(Math.max(picked - 1, 0)); }
      else if (e.key === 'Escape') { if (input.value) { input.value = ''; render([]); } else input.blur(); }
    });
    form.addEventListener('submit', function (e) { e.preventDefault(); var a = shown[picked < 0 ? 0 : picked]; if (a) a.click(); });
    panel.addEventListener('click', shut);
    all('main [data-try]').forEach(function (b) {
      b.addEventListener('click', function () { input.value = b.getAttribute('data-try'); run(); if (!preview) input.focus(); });
    });
    search = { form: form, input: input, shut: shut };
    var asked = new URLSearchParams(location.search).get('q');
    if (asked) { input.value = asked; run(); }
  }
  doc.addEventListener('click', function (e) {
    closePop();
    if (search && !search.form.contains(e.target) && !(e.target.closest && e.target.closest('[data-try]'))) search.shut();
  });
  doc.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closePop();
    if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && search && !/^(INPUT|TEXTAREA)$/.test(doc.activeElement.tagName)) { e.preventDefault(); search.input.focus(); }
  });

  /* Topic pages: the chips filter by need; a link opens its answer. */
  function initTopic() {
    var rows = all('main .qlist .qa'), chips = all('main [data-filter]');
    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        var kind = chip.getAttribute('data-filter');
        chips.forEach(function (c) { c.setAttribute('aria-pressed', String(c === chip)); });
        rows.forEach(function (r) { r.hidden = kind !== 'all' && r.getAttribute('data-kind') !== kind; });
      });
    });
    var expand = one('main [data-expand]');
    if (expand) expand.addEventListener('click', function () {
      var open = expand.textContent === 'Open all';
      rows.forEach(function (r) { r.open = open; });
      expand.textContent = open ? 'Close all' : 'Open all';
    });
  }
  /* Bring the part of the page the address names into view; an answer is opened. False when it names nothing here. */
  function openTarget() {
    var id = '';
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (e) { return false; }
    var el = id ? doc.getElementById(id) : null;
    if (!el) return false;
    if (el.tagName === 'DETAILS') {
      if (el.hidden) { var every = one('main [data-filter="all"]'); if (every) every.click(); }
      el.open = true; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    }
    el.scrollIntoView({ block: 'start' });
    return true;
  }

  /* Copy the address, or a link to one answer. */
  function copy(text, el, done) {
    var finish = function () {
      if (el.label == null) el.label = el.textContent;   /* a second tap finds "Copied" here, not the label */
      clearTimeout(el.timer);
      el.textContent = done;
      el.timer = setTimeout(function () { el.textContent = el.label; }, 1600);
    };
    var byHand = function () {
      var t = make('textarea'); t.value = text; body.appendChild(t); t.select();
      try { if (doc.execCommand('copy')) finish(); } catch (e) { /* refused: the label stays, so nothing claims it was copied */ }
      body.removeChild(t);
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(finish, byHand);
    else byHand();
  }
  function initCopy() {
    all('main [data-copy]').forEach(function (b) { b.addEventListener('click', function () { copy(b.getAttribute('data-copy'), one('span', b) || b, 'Copied'); }); });
    all('main [data-copy-link]').forEach(function (a) {
      a.addEventListener('click', function (e) { e.preventDefault(); copy(new URL(a.getAttribute('href'), location.href).href, a, 'Link copied'); });
    });
  }
  function initPage() { initSearch(); initTopic(); initCopy(); }

  /* Moving between pages. A link to another page of the same platform, in the same folder, is fetched and its
     <main> put in place of this one: the header, the stylesheet and the fonts stay loaded, and the browser draws
     the change where it can. Every other link, and any failure, is an ordinary page load. */
  var main = one('main'), showing = location.pathname, pages = {};
  var turn = 0;   /* counts moves, so a page that arrives after a newer move (a quick Back, a second tap) is dropped */
  function folder(path) { return path.slice(0, path.lastIndexOf('/') + 1); }
  function fetchPage(url) {
    var key = url.pathname;
    if (!pages[key]) {
      pages[key] = fetch(key, { credentials: 'same-origin' }).then(function (r) {
        if (!r.ok) throw new Error('status ' + r.status);
        return r.text();
      });
      pages[key].catch(function () { delete pages[key]; });
    }
    return pages[key];
  }
  function inPlace(a, e) {
    if (!a || !main || a.target || a.hasAttribute('download') || a.hasAttribute('data-copy-link')) return null;
    if (!window.fetch || !window.DOMParser || !history.pushState || location.protocol === 'file:') return null;
    if (e && (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return null;
    var url;
    try { url = new URL(a.href); } catch (x) { return null; }
    if (url.origin !== location.origin || folder(url.pathname) !== folder(location.pathname)) return null;
    if (!/(\.html|\/)$/.test(url.pathname) || url.pathname === location.pathname) return null;
    return url;
  }
  function place(url, html, how, mine) {
    var next = new DOMParser().parseFromString(html, 'text/html'), nextMain = next.querySelector('main'), nb = next.body;
    var same = function (name) { return nb.getAttribute(name) === body.getAttribute(name); };
    /* A page from a newer publish, or from the other platform, is loaded whole. */
    if (!nextMain || !same('data-build') || !same('data-platform') || !same('data-base')) return false;
    var change = function () {
      if (mine !== turn) return;
      if (how.push) history.pushState({}, '', url.href);
      showing = location.pathname;
      doc.title = next.title;
      body.className = nb.className;
      var fresh = doc.importNode(nextMain, true);
      main.parentNode.replaceChild(fresh, main);
      main = fresh;
      var canon = one('link[rel="canonical"]'), nextCanon = next.querySelector('link[rel="canonical"]');
      if (canon && nextCanon) canon.setAttribute('href', nextCanon.getAttribute('href'));
      closePop();
      initPage();
      if (!openTarget()) window.scrollTo(0, how.y || 0);
      main.setAttribute('tabindex', '-1');
      main.focus({ preventScroll: true });
    };
    if (doc.startViewTransition && !calm) doc.startViewTransition(change); else change();
    return true;
  }
  function go(url, how) {
    var mine = ++turn, whole = function () { if (mine === turn) location.href = url.href; };
    fetchPage(url).then(function (html) { if (mine === turn && !place(url, html, how, mine)) whole(); }, whole);
  }
  doc.addEventListener('click', function (e) {
    var url = inPlace(linkOf(e), e);
    if (!url) return;
    e.preventDefault();
    try { history.replaceState({ y: window.scrollY }, ''); } catch (x) { /* too many moves at once: Back opens at the top */ }
    go(url, { push: true });
  });
  window.addEventListener('popstate', function (e) {
    turn += 1;
    if (location.pathname === showing) return;   /* only the #part changed: hashchange below sees to it */
    if (folder(location.pathname) !== folder(showing)) { location.reload(); return; }
    go(new URL(location.href), { push: false, y: e.state && e.state.y });
  });
  /* Fetch a page as soon as a link to it is pointed at or touched, so the tap finds it ready. */
  function warm(e) { var url = inPlace(linkOf(e)); if (url) fetchPage(url).catch(function () {}); }
  doc.addEventListener('mouseover', warm);
  doc.addEventListener('touchstart', warm, { passive: true });
  doc.addEventListener('focusin', warm);

  /* One video at a time: starting one pauses any other (the Why page shows three). */
  doc.addEventListener('play', function (e) { all('video').forEach(function (v) { if (v !== e.target) v.pause(); }); }, true);

  initPage();
  window.addEventListener('hashchange', openTarget);
  openTarget();
  if (preview && params.get('open')) { var posed = doc.getElementById(params.get('open')); if (posed) posed.open = true; }
})();
