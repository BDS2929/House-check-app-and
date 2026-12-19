/*
 * My House Check: screens and flow. Checks (checks.js) gather the data, AI (ai.js) writes the
 * report, HousePdf (pdf.js) makes the PDF. The phone side (MainActivity) is reached through
 * window.Android; in a plain browser a stand-in can be put in window.__stub for testing.
 */
(function () {
  'use strict';

  var A = window.Android || window.__stub || null;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function money(n) { return n == null || !isFinite(n) ? '–' : '£' + Math.round(n).toLocaleString('en-GB'); }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function niceDate(isoStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoStr || '');
    return m ? (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] : (isoStr || '');
  }
  function chipClass(s) { return String(s || '').replace(/\s+/g, ''); }

  /* ------------------------------------------------------------------ phone bridge */

  var waiting = {}, seq = 0;
  window.__native = function (id, ok, data) {
    var w = waiting[id];
    if (!w) return;
    delete waiting[id];
    if (ok) w.resolve(data); else w.reject(new Error(data || 'failed'));
  };
  function call(method, arg) {
    return new Promise(function (resolve, reject) {
      if (!A || !A[method]) { reject(new Error('Only available in the app')); return; }
      var id = 'n' + (++seq);
      waiting[id] = { resolve: resolve, reject: reject };
      A[method](id, typeof arg === 'string' ? arg : JSON.stringify(arg));
    });
  }
  /** The request function the checks and the AI use: resolves to {status, body} or {status, type, base64}. */
  var progressFns = {};
  window.__progress = function (id, bytes, thinking) { var f = progressFns[id]; if (f) f(bytes, !!thinking); };
  /*
   * The check log: each step and each answer from a service (address, status, time, and the start of
   * any error), to send for support. Keys never go in it: headers are not logged and key-like values
   * are removed from addresses and text.
   */
  var LOG = [];
  function hide(text) {
    return String(text == null ? '' : text)
      .replace(/([?&](?:key|api_key|apikey|subscription-key|access_token|token|code)=)[^&#\s"]+/gi, '$1…')
      .replace(/\b(AIza[0-9A-Za-z_-]{10,}|AQ\.[0-9A-Za-z_.-]{10,}|sk-ant-[0-9A-Za-z_-]+|tvly-[0-9A-Za-z_-]+|eyJ[0-9A-Za-z_.-]{20,})/g, '…')
      .replace(/(Bearer|Authorization|x-goog-api-key|x-api-key|Ocp-Apim-Subscription-Key)["': ]+[^"',\s]+/gi, '$1 …');
  }
  function log(line) {
    var t = new Date();
    LOG.push(('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2) + ':' + ('0' + t.getSeconds()).slice(-2) + ' ' + hide(line));
    if (LOG.length > 400) LOG.splice(0, LOG.length - 400);
  }
  window.addEventListener('error', function (e) { log('page error: ' + (e.message || e) + (e.lineno ? ' (line ' + e.lineno + ')' : '')); });

  /** The request function the checks and the AI use. onProgress(bytes, thinking) follows a streamed answer. */
  function net(spec, onProgress) {
    var id = 'n' + (seq + 1), t0 = Date.now(), what = (spec.method || 'GET') + ' ' + String(spec.url).slice(0, 260);
    if (onProgress) progressFns[id] = onProgress;
    return call('http', spec).then(function (s) {
      delete progressFns[id];
      var r = JSON.parse(s);
      var size = r.base64 ? Math.round(r.base64.length * 0.75) : r.body ? r.body.length : 0;
      log(what + ' → ' + r.status + ' (' + (Date.now() - t0) + ' ms, ' + size + ' bytes)' + (r.location ? ' → ' + String(r.location).slice(0, 160) : '') +
        (r.status >= 400 && r.body ? ' | ' + String(r.body).replace(/\s+/g, ' ').slice(0, 400) : ''));
      return r;
    }, function (e) {
      delete progressFns[id];
      log(what + ' → failed: ' + (e && e.message || e));
      throw e;
    });
  }
  function bg(method) {
    var args = Array.prototype.slice.call(arguments, 1);
    try { if (A && A[method]) A[method].apply(A, args); } catch (e) { /* notifications are a bonus */ }
  }

  var mem = {};
  function getPref(k) {
    try { if (A && A.getPref) return A.getPref(k) || ''; } catch (e) { /* fall through */ }
    try { return localStorage.getItem('hc.' + k) || ''; } catch (e) { return mem[k] || ''; }
  }
  function setPref(k, v) {
    try { if (A && A.setPref) { A.setPref(k, v); return; } } catch (e) { /* fall through */ }
    try { localStorage.setItem('hc.' + k, v); } catch (e) { mem[k] = v; }
  }

  var store = {
    save: function (id, obj) { var s = JSON.stringify(obj); if (A && A.saveReport) return A.saveReport(id, s); mem['r.' + id] = s; return true; },
    load: function (id) { var s = A && A.loadReport ? A.loadReport(id) : mem['r.' + id]; try { return s ? JSON.parse(s) : null; } catch (e) { return null; } },
    remove: function (id) { if (A && A.deleteReport) A.deleteReport(id); delete mem['r.' + id]; }
  };
  function index() { try { return JSON.parse(getPref('reports') || '[]'); } catch (e) { return []; } }
  function setIndex(list) { setPref('reports', JSON.stringify(list)); }

  function toast(msg, ms) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.classList.remove('on'); }, ms || 3200);
  }
  function openLink(url) { if (A && A.open) A.open(url); else window.open(url, '_blank'); }
  function canBrowse() { return !!(A && A.browse); }
  /** Opens a page in the app's browser (with capture buttons), or outside the app if that is not available. */
  var browseFor = null;   // where pictures read from an advert go: the form, or a saved report
  function browse(url, forReport) { browseFor = forReport || null; if (canBrowse()) A.browse(url); else openLink(url); }
  /** The advert the buyer gave: it opens on screen, is read as soon as it has loaded, and closes by itself. */
  function readAdvertAt(url, forReport) {
    browseFor = forReport || null;
    if (A && A.browseRead) A.browseRead(url); else if (canBrowse()) A.browse(url); else openLink(url);
  }
  function say(msg) { if (A && A.say) A.say(msg); else toast(msg, 5000); }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="https://"]');
    if (!a) return;
    if (a.hasAttribute('data-browse')) { e.preventDefault(); browse(a.href); return; }
    if (A && A.open) { e.preventDefault(); openLink(a.href); }
  });

  window.__insets = function (t, b, l, r) {
    var s = document.documentElement.style;
    s.setProperty('--safe-top', t + 'px'); s.setProperty('--safe-bottom', b + 'px');
    s.setProperty('--safe-left', l + 'px'); s.setProperty('--safe-right', r + 'px');
  };
  try { if (A && A.insets) { var ins = JSON.parse(A.insets()); if (ins.top != null) window.__insets(ins.top, ins.bottom, ins.left, ins.right); } } catch (e) { /* none yet */ }

  /* ------------------------------------------------------------------ which AI */

  function provider() { return getPref('provider') === 'claude' ? 'claude' : 'gemini'; }
  function aiKey() { return provider() === 'claude' ? getPref('apiKey') : getPref('geminiKey'); }
  /** The Gemini model: one no longer offered (3.8) falls back to the default (3.5 Flash). */
  function geminiModel() { var m = getPref('geminiModel'); return AI.GEMINI_MODELS.some(function (x) { return x.id === m; }) ? m : AI.DEFAULT_GEMINI; }
  function aiModel() { return provider() === 'claude' ? (getPref('model') || AI.DEFAULT_MODEL) : geminiModel(); }
  function aiName() { return provider() === 'claude' ? 'Claude' : 'Gemini'; }

  /* ------------------------------------------------------------------ screens and back */

  var history = [];
  function show(id, keep) {
    var cur = $('.screen.on');
    if (cur && cur.id !== id && !keep) history.push(cur.id);
    $$('.screen').forEach(function (s) { s.classList.toggle('on', s.id === id); });
    window.scrollTo(0, 0);
  }
  var running = false;
  window.onBack = function () {
    if ($('#viewer').classList.contains('on')) { $('#viewer').classList.remove('on'); return true; }
    if ($('#sheet').classList.contains('on')) { closeSheet(); return true; }
    if (running) { toast('The check is still running. It will finish in a moment.'); return true; }
    var prev = history.pop();
    if (!prev || prev === 'run' || prev === 'welcome') {
      if ($('.screen.on').id === 'home') return false;
      prev = 'home';
    }
    if (prev === 'home') renderHome();
    show(prev, true);
    return true;
  };
  $$('[data-back]').forEach(function (b) { b.addEventListener('click', function () { window.onBack(); }); });

  function sheet(html) { $('#toast').classList.remove('on'); $('#sheetIn').innerHTML = html; $('#sheet').classList.add('on'); }
  function closeSheet() { $('#sheet').classList.remove('on'); }
  $('#sheet').addEventListener('click', function (e) { if (e.target.id === 'sheet') closeSheet(); });

  /* ------------------------------------------------------------------ home */

  var VERDICT_COLOUR = { 'Looks good': 'var(--good)', 'Worth pursuing with checks': 'var(--blue)', 'Proceed with caution': 'var(--watch)', 'Serious concerns': 'var(--bad)', 'Not enough information': 'var(--none)' };

  function renderHome() {
    var list = index();
    $('#keyWarn').innerHTML = aiKey() ? '' : '<div class="warn">No ' + aiName() + ' key yet: checks will collect the data only. Add a free Google Gemini key in <a href="#" id="toSettings">Settings</a> for the pros and cons.</div>';
    var ts = $('#toSettings');
    if (ts) ts.addEventListener('click', function (e) { e.preventDefault(); openSettings(); });
    $('#reportList').innerHTML = list.length ? list.map(function (r) {
      return '<div class="item" data-id="' + esc(r.id) + '"><span class="dot" style="background:' + (VERDICT_COLOUR[r.verdict] || 'var(--none)') + '"></span>' +
        '<div style="flex:1;min-width:0"><div class="t1">' + esc(r.address) + '</div><div class="t2">' + esc(niceDate(r.date)) + ' · ' + esc(r.verdict || 'Data only') + '</div></div></div>';
    }).join('') : '<p class="muted small" style="margin:4px 2px">No checks yet. Tap "Check a house" to start.</p>';
    $$('#reportList .item').forEach(function (el) { el.addEventListener('click', function () { openReport(el.getAttribute('data-id')); }); });
  }

  /* ------------------------------------------------------------------ the form */

  var KINDS = ['photo', 'listing', 'floorplan', 'epc', 'other'];
  var KIND_NAME = { photo: 'House photo', listing: 'Listing', floorplan: 'Floor plan', epc: 'EPC', other: 'Something else' };
  var input = null, editingId = null;

  function blankInput() { return { house: { number: '', name: '', street: '' }, postcode: '', link: '', notes: '', images: { photo: [], listing: [], floorplan: [], epc: [], other: [] } }; }

  function openForm(from, id) {
    input = from ? JSON.parse(JSON.stringify(from)) : blankInput();
    KINDS.forEach(function (k) { input.images[k] = input.images[k] || []; });
    editingId = id || null;
    $('#formTitle').textContent = id ? 'Update this check' : 'Check a house';
    $('#fNumber').value = input.house.number || input.house.name || '';
    $('#fPostcode').value = input.postcode || '';
    $('#fBand').value = input.councilBand || '';
    $('#fLink').value = input.link || '';
    $('#formMsg').innerHTML = '';
    $('#runNote').textContent = (!aiKey() ? 'No ' + aiName() + ' key yet: add one in Settings for the AI report (pros and cons, questions to ask). '
      : provider() === 'claude' ? 'With the AI report: two to four minutes, using your Claude credit. ' : 'With the AI report: two to four minutes, free with Google Gemini (a limited number a day). ') +
      'Without AI: every check on public data, quicker; the AI report can be added later.';
    renderThumbs();
    renderFormLinks();
    var af = $('#advertFound'); if (af) af.innerHTML = input.advert ? '<div class="ok-note">Taken from the ' + esc(input.advert.site) + ' advert' + (input.advert.price ? ': ' + esc(input.advert.price) : '') + '.</div>' : '';
    show('form');
  }

  function readForm() {
    var h = Checks.parseHouse($('#fNumber').value);
    // only the number (or name) and the postcode: the street is found from the records
    input.house = { number: h.number, name: h.name, street: '' };
    input.postcode = $('#fPostcode').value.trim();
    input.councilBand = $('#fBand').value;
    input.link = advertLink($('#fLink').value);
  }

  function renderFormLinks() {
    var pc = Checks.normPostcode($('#fPostcode').value);
    var L = pc ? Checks.links(pc) : null;
    var set = function (k, html) { var el = $('[data-links="' + k + '"]'); if (el) el.innerHTML = html; };
    set('listing', L ? '<a href="' + L.rightmoveSold + '" data-browse>Rightmove sold prices for ' + esc(pc) + '</a>' : '<span class="small muted">Enter the postcode for quick links.</span>');
    set('epc', L ? '<a href="' + L.epc + '" data-browse>EPC register for ' + esc(pc) + '</a>' : '');
    set('other', '<a href="https://check-long-term-flood-risk.service.gov.uk/postcode" data-browse>Official flood risk check (England)</a>');

  }
  $('#fPostcode').addEventListener('input', renderFormLinks);


  /* A capture from the app's browser: the photo replaces the old one, the rest are added. */
  window.__captured = function (kind, dataUrl) {
    if (!input || KINDS.indexOf(kind) < 0) return;
    if (kind === 'photo' || kind === 'floorplan') input.images[kind] = [{ data: dataUrl }];   // one photo and one floor plan only
    else input.images[kind].push({ data: dataUrl });
    renderThumbs();
  };
  window.__browserClosed = function () {
    if (advertWait && !advertBusy) advertWait(false);
    var id = pendingRewrite; pendingRewrite = null; browseFor = null;
    if (!id) { if (input) renderThumbs(); return; }
    var saved = store.load(id);
    if (!saved) return;
    renderReport(saved);
    sheet('<h2 style="margin:0 0 6px">Rewrite the report with the advert?</h2><p class="muted small" style="margin:0">The photos, floor plan, price and description are now in this check. ' + esc(aiName()) + ' rewrites the report with them, in the background.</p><div class="grid"><button class="btn" id="rwLater">Later</button><button class="btn primary" id="rwNow">Rewrite now</button></div>');
    $('#rwLater').addEventListener('click', closeSheet);
    $('#rwNow').addEventListener('click', function () { closeSheet(); rewrite(saved); });
  };
  ['#fNumber', '#fPostcode'].forEach(function (sel) { $(sel).addEventListener('input', function () { $('#formMsg').innerHTML = ''; }); });

  function renderThumbs() {
    KINDS.forEach(function (k) {
      var card = $('.shot[data-kind="' + k + '"]'), imgs = input.images[k];
      $('.thumbs', card).innerHTML = imgs.map(function (im, i) {
        return '<div class="thumb"><img src="' + im.data + '" alt=""><button data-k="' + k + '" data-i="' + i + '" aria-label="Remove">×</button></div>';
      }).join('');
      var c = $('.count', card);
      c.hidden = !imgs.length;
      c.textContent = imgs.length;
    });
    $$('.thumb button').forEach(function (b) {
      b.addEventListener('click', function () {
        input.images[b.getAttribute('data-k')].splice(+b.getAttribute('data-i'), 1);
        renderThumbs();
      });
    });
  }

  var pickKind = 'listing';
  $$('.shot .add').forEach(function (b) {
    b.addEventListener('click', function () {
      pickKind = b.closest('.shot').getAttribute('data-kind');
      $('#filePick').value = '';
      $('#filePick').click();
    });
  });
  $('#filePick').addEventListener('change', function (e) {
    var files = Array.prototype.slice.call(e.target.files || []);
    if (!files.length) return;
    toast('Adding ' + files.length + ' screenshot' + (files.length > 1 ? 's' : '') + '…', 1500);
    Promise.all(files.map(function (f) { return readFileAsDataUrl(f).then(shrink).catch(function () { return null; }); })).then(function (list) {
      list = list.filter(Boolean);
      if (pickKind === 'photo' || pickKind === 'floorplan') input.images[pickKind] = list.slice(0, 1).map(function (d) { return { data: d }; });   // one photo and one floor plan only
      else list.forEach(function (d) { input.images[pickKind].push({ data: d }); });
      renderThumbs();
    });
  });

  function readFileAsDataUrl(f) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsDataURL(f);
    });
  }
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.onload = function () { resolve(im); };
      im.onerror = function () { reject(new Error('not a picture')); };
      im.src = src;
    });
  }
  /** Keeps screenshots sharp enough to read but small: at most 1800 px on the long side, JPEG. */
  function shrink(dataUrl) {
    return loadImage(dataUrl).then(function (im) {
      var k = Math.min(1, 1800 / Math.max(im.naturalWidth, im.naturalHeight));
      var c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      var g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(im, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.86);
    });
  }
  /**
   * For Claude: tall phone screenshots are cut into overlapping pieces so the text stays readable
   * (the API scales big pictures down). Each piece at most 1200 px wide.
   */
  function piecesForAI(dataUrl) {
    return loadImage(dataUrl).then(function (im) {
      var w = im.naturalWidth, h = im.naturalHeight, out = [];
      var pieceH = Math.round(w * 1.25), overlap = Math.round(w * 0.08);
      var starts = [0];
      if (h > w * 1.6) { while (starts[starts.length - 1] + pieceH < h) starts.push(Math.min(h - pieceH, starts[starts.length - 1] + pieceH - overlap)); }
      else pieceH = h;
      starts.forEach(function (y0) {
        var k = Math.min(1, 1200 / w), c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(pieceH * k);
        c.getContext('2d').drawImage(im, 0, y0, w, pieceH, 0, 0, c.width, c.height);
        out.push(c.toDataURL('image/jpeg', 0.86));
      });
      return out;
    });
  }

  /* ------------------------------------------------------------------ shared into the app */

  function takeShared() {
    if (!A || !A.takeShared) return;
    var got;
    try { got = JSON.parse(A.takeShared()); } catch (e) { return; }
    var imgs = got.images || [], text = got.text || '';
    if (!imgs.length && !text) return;
    if (!input || !$('#form').classList.contains('on')) openForm(null);
    var url = (/https?:\/\/\S+/.exec(text) || [])[0];
    if (url) { input.link = url; $('#fLink').value = url; readAdvertAt(url); }
    if (!imgs.length) { if (!url) toast('Only links and screenshots can be shared into the app.'); return; }
    sheet('<h2 style="margin:0">' + imgs.length + ' screenshot' + (imgs.length > 1 ? 's' : '') + ' received</h2><p class="muted small" style="margin:6px 0 0">What do they show?</p>' +
      '<div class="grid">' + KINDS.map(function (k) { return '<button class="btn" data-kind="' + k + '">' + KIND_NAME[k] + '</button>'; }).join('') + '</div>');
    $$('#sheetIn [data-kind]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-kind');
        if (k === 'photo' || k === 'floorplan') input.images[k] = [{ data: imgs[0] }];
        else imgs.forEach(function (d) { input.images[k].push({ data: d }); });
        closeSheet();
        renderThumbs();
        toast('Added to ' + b.textContent.toLowerCase() + '.');
      });
    });
  }
  window.__sharedReady = takeShared;

  /* ------------------------------------------------------------------ running a check */

  var STEP_LABELS = {
    postcode: 'Postcode', sales: 'Sale history', epc: 'Energy certificate (EPC)', broadband: 'Broadband', mobile: '4G and 5G',
    advert: 'The advert', position: 'The house on the map', agent: 'The estate agent\'s advert (photos, floor plan)', planning: 'Planning applications', designations: 'Designations',
    flood: 'Flood risk', landfill: 'Historic landfill', hazards: 'Radon, subsidence, coal mining', crime: 'Crime', schools: 'Schools', amenities: 'Shops, GP and cafés', transport: 'Stations and bus stops', green: 'Parks and green space', noise: 'Road, rail and aircraft noise', neighbourhood: 'The neighbourhood', counciltax: 'Council tax', ai: 'Writing the report'
  };

  function setStep(id, state, text) {
    if (state !== 'run') log('step ' + id + ' ' + state + ': ' + (text || ''));
    var li = $('#st-' + id);
    if (!li) return;
    li.className = state;
    $('.ic', li).textContent = state === 'ok' ? '✓' : state === 'fail' ? '!' : state === 'na' ? '–' : '';
    $('.txt', li).textContent = text || '';
  }

  function readPixels(dataUrl, size) {
    return loadImage(dataUrl).then(function (im) {
      var c = document.createElement('canvas');
      c.width = size; c.height = size;
      var g = c.getContext('2d');
      g.drawImage(im, 0, 0, size, size);
      return g.getImageData(0, 0, size, size).data;
    });
  }

  function addressOf(inp, data) {
    // the address as HM Land Registry records it, when the house has sold since 1995
    if (data && data.address && data.address.line1) return [data.address.line1, data.address.town, Checks.normPostcode(inp.postcode)].filter(Boolean).join(', ');
    var h = inp.house;
    var first = [h.name, [h.number, h.street].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    var place = data && data.location ? (data.location.parish || data.location.district || '') : '';
    return [first || 'House', place, Checks.normPostcode(inp.postcode)].filter(Boolean).join(', ');
  }

  /** useAi: true for the checks and the AI report, false for the public data only. */
  async function runCheck(useAi) {
    if (useAi && !aiKey()) { openSettings(); toast('Add a free Google Gemini key for the AI report, or tap "Check only, without AI".', 6000); return; }
    readForm();
    var msg = $('#formMsg');
    if (!Checks.normPostcode(input.postcode)) { msg.innerHTML = '<div class="err">Enter a full postcode, like SW1A 1AA.</div>'; return; }
    if (!input.house.number && !input.house.name) { msg.innerHTML = '<div class="err">Enter the house number or its name.</div>'; return; }
    if (advertWait) return;   // the advert is already being read
    if (advertToRead(input)) {
      msg.innerHTML = '<div class="hint">Reading the advert first (price, photos and floor plan). The check starts by itself once it closes. <button class="btn small" id="skipAdvert" style="margin-top:8px">Run without it</button></div>';
      $('#skipAdvert').addEventListener('click', function () { if (advertWait) advertWait(false); });
      await readAdvertFirst(input);
    }
    msg.innerHTML = '';
    var key = useAi ? aiKey() : '';
    var epcKey = getPref('epcKey');
    delete input.advertSearch;   // web search results kept by older versions
    var bbKey = getPref('broadbandKey'), mobKey = getPref('mobileKey');
    var shown = Object.keys(STEP_LABELS).filter(function (k) {
      return (k !== 'ai' || key) && (k !== 'epc' || epcKey) && k !== 'advert' && k !== 'agent' && (k !== 'broadband' || bbKey) && (k !== 'mobile' || mobKey);
    });
    $('#steps').innerHTML = shown.map(function (k) {
      return '<li id="st-' + k + '"><span class="ic"></span><div><div class="lbl">' + STEP_LABELS[k] + '</div><div class="txt"></div></div></li>';
    }).join('');
    $('#runAddr').textContent = addressOf(input);
    $('#runMsg').innerHTML = '';
    $('#runDone').hidden = true;
    show('run');
    running = true;
    LOG = [];
    log('My House Check ' + (A && A.version ? A.version() : '') + ' · check of number/name "' + (input.house.number || input.house.name) + '", postcode ' + Checks.normPostcode(input.postcode) +
      ' · AI ' + (key ? aiName() + ' ' + aiModel() : 'none') + ' · advert link ' + (input.link ? 'yes' : 'no') + (input.advert ? ' (taken)' : '') + ' · keys: EPC ' + (epcKey ? 'yes' : 'no') + ', Ofcom ' + (bbKey ? 'yes' : 'no') + '/' + (mobKey ? 'yes' : 'no') + ', Maps ' + (getPref('googleKey') ? 'yes' : 'no'));
    $('#runLog').hidden = false;
    var data = null, result = null, aiError = '';
    // Progress: the data checks take the first 38% (40% before the AI), the AI the rest
    var dataEnd = key ? 38 : 100, pct = 0, lastSent = -1, lastTime = 0, label = 'Starting…';
    function setPct(n, text) {
      pct = Math.max(pct, Math.min(100, Math.round(n)));
      if (text) label = text;
      $('#pctNum').textContent = pct + '%';
      $('#pctBar').style.width = pct + '%';
      $('#pctText').textContent = label;
      var now = Date.now();
      if (pct !== lastSent && (now - lastTime > 900 || pct === 100)) { lastSent = pct; lastTime = now; bg('bgProgress', pct, label); }
    }
    bg('askNotify');
    bg('bgStart', 'Checking ' + addressOf(input));
    pct = 0; setPct(0, 'Starting…');
    // several checks run at once: progress is the share of checks finished, the label what is still running
    var dataSteps = shown.filter(function (k) { return k !== 'ai'; }), busy = {}, finished = {};
    function onStep(id, state, text) {
      setStep(id, state, text);
      if (id === 'ai') return;
      if (state === 'run') busy[id] = 1; else { delete busy[id]; finished[id] = 1; }
      var now = Object.keys(busy), names = now.map(function (k) { return STEP_LABELS[k] || k; });
      var label = !now.length ? 'Checking…' : names.length === 1 ? names[0] + '…' : names[0] + ' and ' + (names.length - 1) + ' more…';
      setPct(Object.keys(finished).filter(function (k) { return dataSteps.indexOf(k) >= 0; }).length / Math.max(1, dataSteps.length) * (dataEnd - 2), label);
    }
    try {
      data = await Checks.runAll({ house: input.house, postcode: input.postcode, councilBand: input.councilBand, advert: input.advert }, { net: net, readPixels: readPixels, onStep: onStep, epcKey: epcKey, broadbandKey: bbKey, mobileKey: mobKey, googleKey: getPref('googleKey') });
      (data.diag || []).forEach(function (d) { log('note: ' + d); });
      if (!data.location) throw new Error((data.steps.postcode && data.steps.postcode.text) || 'The postcode could not be found.');
      if (data.councilTax) {
        // the band may have come from the estate agent's page just read
        var ctv = Checks.councilTaxView(data, input), ctt = Checks.councilTaxLines(ctv);
        var ctText = Checks.councilTaxNote(data.councilTax, ctv);
        setStep('counciltax', 'ok', ctText); data.steps.counciltax = { state: 'ok', text: ctText };
      }
      if (key) {
        setStep('ai', 'run', 'Preparing the screenshots…');
        setPct(39, 'Preparing the screenshots…');
        var ai = { house: data.house || input.house, postcode: input.postcode, advert: input.advert, councilBand: input.councilBand, images: {} };
        var total = 0;
        for (var k = 0; k < KINDS.length; k++) {
          ai.images[KINDS[k]] = [];
          for (var i = 0; i < Math.min(input.images[KINDS[k]].length, KINDS[k] === 'floorplan' ? 1 : 99); i++) {
            var pieces = await piecesForAI(input.images[KINDS[k]][i].data);
            pieces.forEach(function (p, j) {
              if (total >= 30) return;
              total++;
              ai.images[KINDS[k]].push({ data: p, caption: pieces.length > 1 ? 'part ' + (j + 1) + ' of ' + pieces.length + ' of one screenshot' : '' });
            });
          }
        }
        var model = aiModel(), who = aiName(), prov = provider(), aiStart = Date.now();
        var bytes = 0, thinking = false, thinkBytes = 0, writeFrom = -1;
        var writing = function () {
          var writeBytes = writeFrom >= 0 ? bytes - writeFrom : 0;
          var share = AI.writingShare(prov, (Date.now() - aiStart) / 1000, writeBytes, thinkBytes);
          var what = writeFrom >= 0 ? who + ' is writing the report' : thinkBytes ? who + ' is thinking about the house' : who + ' is reading the data and screenshots';
          setPct(40 + 59 * share, what);
          setStep('ai', 'run', what + '…');
        };
        writing();
        var tick = setInterval(writing, 700);
        try {
          result = await AI.writeReportWith(net, { provider: prov, key: key, model: model }, data, ai, null, function (b, th) {
            if (th) thinkBytes = b;                       // still thinking
            else if (writeFrom < 0) writeFrom = thinkBytes; // the report has started
            bytes = b;
          });
          setStep('ai', 'ok', 'Report written');
        } catch (e) {
          aiError = String(e.message || e);
          setStep('ai', 'fail', aiError);
        } finally { clearInterval(tick); }
      }
      // Flood map pictures are kept for the report screen; the big raw answers are not
      var id = editingId || ('r' + Date.now());
      var saved = {
        id: id, version: 1, created: new Date().toISOString(), address: addressOf(input, data),
        input: input, data: data, report: result ? result.report : null, usage: result ? result.usage : null,
        model: result ? (result.model || aiModel()) : null, aiError: aiError, log: LOG.slice()
      };
      store.save(id, saved);
      var list = index().filter(function (r) { return r.id !== id; });
      list.unshift({ id: id, address: saved.address, date: saved.created, verdict: saved.report ? saved.report.verdict : '' });
      setIndex(list);
      setPct(100, 'Done');
      running = false;
      if (saved.report) bg('bgDone', id, 'Your house report is ready', saved.address + ' · ' + saved.report.verdict);
      else if (aiError) bg('bgDone', id, 'House check finished without the report', saved.address + ': ' + aiError);
      else bg('bgDone', id, 'House check ready', saved.address + ' (data only)');
      history = ['home'];
      renderReport(saved);
      show('report', true);
      if (aiError) toast('The report could not be written: ' + aiError, 7000);
    } catch (e) {
      running = false;
      bg('bgFail', 'The check could not finish: ' + (e.message || e));
      $('#runMsg').innerHTML = '<div class="err">' + esc(e.message || e) + '</div>';
      $('#runDone').hidden = false;
    }
  }
  $('#runCheck').addEventListener('click', function () { runCheck(true); });
  $('#runCheck2').addEventListener('click', function () { runCheck(true); });
  $('#runData').addEventListener('click', function () { runCheck(false); });
  $('#runData2').addEventListener('click', function () { runCheck(false); });
  $('#repPdf').addEventListener('click', function () { if (current) savePdf(current); });
  $('#runDone').addEventListener('click', function () { show('form', true); });

  /* ------------------------------------------------------------------ the report screen */

  var current = null;

  function openReport(id) {
    var r = store.load(id);
    if (!r) { toast('That report could not be opened.'); return; }
    renderReport(r);
    show('report');
  }

  function list(items, fn) { return items.map(fn).join(''); }

  function renderReport(saved) {
    current = saved;
    var r = saved.report, d = saved.data || {}, html = '';
    $('#repTitle').innerHTML = esc(saved.address) + '<small>' + esc(niceDate(saved.created)) + (saved.model ? ' · AI report' : '') + '</small>';

    var pics = picturesOf(saved);
    if (pics.photo.length) html += '<img class="hero-photo zoom" src="' + pics.photo[0] + '" alt="The house">';
    var shotsHtml = function (list, cap) {
      return list.length ? '<div class="shots">' + list.map(function (u, i) { return '<img class="zoom" src="' + u + '" alt=""><div class="cap">' + cap + (list.length > 1 ? ' (' + (i + 1) + ' of ' + list.length + ')' : '') + ' · tap to enlarge</div>'; }).join('') + '</div>' : '';
    };
    var advertHtml = advertCard(saved);
    if (!r) {
      html += advertHtml;
      html += '<div class="warn">' + (saved.aiError ? 'The report could not be written: ' + esc(saved.aiError) + '<br><br>' : '') +
        'This check has the data only. ' + (aiKey() ? 'Tap "Write the report" to try again.' : 'Add a free Google Gemini key in Settings, then tap "Write the report".') + '</div>';
      html += '<button class="btn primary" id="writeNow">Write the report</button><div style="height:12px"></div>';
      html += restrictionsCard(null, d);
      if (pics.floorplan.length || pics.epc.length) html += '<div class="card"><h2>Floor plan and EPC</h2>' + shotsHtml(pics.floorplan, 'Floor plan') + shotsHtml(pics.epc, 'EPC') + '</div>';
    } else {
      html += '<div class="verdict" style="border-left-color:' + (VERDICT_COLOUR[r.verdict] || 'var(--none)') + '"><div class="v" style="color:' + (VERDICT_COLOUR[r.verdict] || 'var(--ink)') + '">' + esc(r.verdict) + '</div>' +
        '<div class="c">Confidence: ' + esc(String(r.confidence).toLowerCase()) + (r.identified_as ? ' · ' + esc(r.identified_as) : '') + '</div><div class="h">' + esc(r.headline) + '</div></div>';
      html += advertHtml;
      html += '<div class="card"><h2>Pros</h2><ul class="pc pros">' + (r.pros.length ? list(r.pros, function (p) {
        return '<li><div class="ttl"><span class="mk">+</span><span>' + esc(p.title) + '</span></div><div class="det">' + esc(p.detail) + (p.source ? ' <span class="src">(' + esc(p.source) + ')</span>' : '') + '</div></li>';
      }) : '<li class="muted">None identified.</li>') + '</ul></div>';
      html += '<div class="card"><h2>Cons</h2><ul class="pc cons">' + (r.cons.length ? list(r.cons, function (p) {
        return '<li><div class="ttl"><span class="mk">−</span><span style="flex:1">' + esc(p.title) + '</span><span class="chip ' + chipClass(p.severity) + '">' + esc(p.severity) + '</span></div><div class="det">' + esc(p.detail) + (p.source ? ' <span class="src">(' + esc(p.source) + ')</span>' : '') + '</div></li>';
      }) : '<li class="muted">None identified.</li>') + '</ul></div>';
      if (r.key_facts.length) {
        var ctlFacts = d && d.location ? Checks.councilTaxLines(Checks.councilTaxView(d, saved.input || {})) : null;
        html += '<div class="card"><h2>Key facts</h2><div class="facts">' + list(HousePdf.councilFacts(r.key_facts, ctlFacts), function (f) {
          return '<div class="fact"><div class="l">' + esc(f.label) + '</div><div class="v">' + esc(f.value) + '</div>' + (f.source ? '<div class="src">' + esc(f.source) + '</div>' : '') + '</div>';
        }) + '</div></div>';
      }
      var hist = HousePdf.otherPriceEvents(r.price_history, d.sales);   // sales are in the Land Registry tables
      if (hist.length) {
        html += '<div class="card"><h2>Advert history</h2><ul class="tl">' + list(hist, function (h) {
          return '<li><div class="d">' + esc(h.date) + (h.source ? ' · ' + esc(h.source) : '') + '</div><div><b>' + esc(h.price || '') + '</b> ' + esc(h.event) + '</div></li>';
        }) + '</ul></div>';
      }
      html += restrictionsCard(r, d);
      html += list(r.sections, function (s) {
        var ra = s.title === 'Layout and floor plan' && r.rooms.length ? HousePdf.roomAnalysis(r.rooms, d.epc && d.epc.latest && d.epc.latest.floorArea) : null;
        var rooms = ra ? '<table class="t" style="margin-top:8px"><tr><th>Room</th><th>Size</th><th class="n">m²</th><th>For its type</th></tr>' + list(ra.rows, function (x) {
          return '<tr><td>' + esc(x.room) + (x.note ? '<div class="src">' + esc(x.note) + '</div>' : '') + '</td><td>' + esc(x.size) + '</td><td class="n">' + (x.area != null ? esc(x.area) : '') + '</td><td class="' + ({ bad: 'hz-bad', ok: 'hz-warn', good: 'hz-good' }[x.level] || '') + '">' + esc(x.verdict) + '</td></tr>';
        }) + '</table>' + list(ra.lines, function (l) { return '<p class="small muted" style="margin:6px 0 0">' + esc(l) + '</p>'; }) : '';
        return '<details class="sec"><summary><span class="ttl">' + esc(s.title) + '</span><span class="chip ' + chipClass(s.rating) + '">' + esc(s.rating) + '</span></summary><div class="body"><p>' + esc(s.summary) + '</p>' +
          (HousePdf.newFindings(s).length ? '<ul class="find">' + list(HousePdf.newFindings(s), function (f) { return '<li>' + esc(f.text) + (f.source ? ' <span class="src">(' + esc(f.source) + ')</span>' : '') + '</li>'; }) + '</ul>' : '') + rooms +
          (s.title === 'Layout and floor plan' ? shotsHtml(pics.floorplan, 'Floor plan') : s.title === 'Energy and construction' ? shotsHtml(pics.epc, 'EPC') : '') +
          (s.title === 'Crime' && d && d.crime ? '<h3>The figures</h3>' + crimeHtml(d.crime) : '') + (s.title === 'Living here' && d ? '<h3>The figures</h3>' + livingHtml(d) : '') + '</div></details>';
      });
      var q = r.questions;
      [['Questions for the agent or seller', q.agent], ['Questions for your solicitor', q.solicitor], ['Questions for your surveyor', q.surveyor]].forEach(function (g) {
        if (!g[1].length) return;
        html += '<details class="sec"><summary><span class="ttl">' + g[0] + '</span><span class="chip Notchecked">' + g[1].length + '</span></summary><div class="body"><ol style="margin:0;padding-left:20px">' +
          list(g[1], function (t) { return '<li style="margin-bottom:6px">' + esc(t) + '</li>'; }) + '</ol></div></details>';
      });
      if (r.still_needed.length) {
        html += '<div class="card need"><h2>Still needed from you</h2><ul style="margin:0;padding-left:18px">' + list(r.still_needed, function (x) {
          return '<li><b>' + esc(x.item) + '</b>' + (x.why ? '<div class="small">' + esc(x.why) + '</div>' : '') + (x.how ? '<div class="small muted">How: ' + esc(x.how) + '</div>' : '') + '</li>';
        }) + '</ul><div style="height:10px"></div><button class="btn small" id="addMore">+ Add screenshots and update</button></div>';
      }
    }
    html += localCards(saved);
    html += floodCard(d);
    html += dataSection(d);
    html += '<div class="row" style="margin-top:6px"><button class="btn primary" id="pdfSave">Save PDF</button><button class="btn" id="updateCheck">Update</button></div>';
    html += '<div style="height:10px"></div><button class="btn" id="repLog">Share the check log (for support)</button>';
    html += '<div style="height:10px"></div><button class="btn danger" id="delCheck">Delete this check</button>';
    if (saved.usage && saved.usage.input_tokens) html += '<p class="footer-note">' + esc(modelName(saved.model || '')) + ' used ' + saved.usage.input_tokens.toLocaleString('en-GB') + ' input and ' + (saved.usage.output_tokens || 0).toLocaleString('en-GB') + ' output tokens.</p>';
    html += '<p class="footer-note">A desk assessment from public data and your screenshots, written by AI. It can be wrong or incomplete. It is not a survey, a valuation, or legal or financial advice.</p>';
    $('#repBody').innerHTML = html;

    var w = $('#writeNow'); if (w) w.addEventListener('click', function () { rewrite(saved); });
    var am = $('#addMore'); if (am) am.addEventListener('click', function () { openForm(saved.input, saved.id); });
    $('#updateCheck').addEventListener('click', function () { openForm(saved.input, saved.id); });
    $('#delCheck').addEventListener('click', function () { confirmDelete(saved); });
    $('#repLog').addEventListener('click', function () {
      var lines = (saved.log || []).slice();
      if (saved.data && saved.data.steps) Object.keys(saved.data.steps).forEach(function (k) { if (!saved.log) lines.push('step ' + k + ' ' + saved.data.steps[k].state + ': ' + hide(saved.data.steps[k].text)); });
      shareLog(lines, 'Check of ' + saved.address + ' (' + saved.created.slice(0, 16).replace('T', ' ') + ')');
    });
    startFloodMap(d);
    wireAdvertCard(saved);
    $$('#repBody img.zoom').forEach(function (im) { im.addEventListener('click', function () { $('#viewer img').src = im.src; $('#viewer').classList.add('on'); $('#viewer').scrollTop = 0; }); });
    $('#pdfSave').addEventListener('click', function () { savePdf(saved); });
  }

  function modelName(id) { return AI.modelName(id); }

  /** Shares the check log (or copies it), to paste into a chat for support. */
  function shareLog(lines, title) {
    var text = (title ? title + '\n' : '') + (lines && lines.length ? lines.join('\n') : 'No log yet.');
    if (A && A.shareText) { A.shareText('My House Check log', text); return; }
    try { navigator.clipboard.writeText(text).then(function () { toast('Log copied.'); }, function () { toast('Could not copy the log.'); }); } catch (e) { toast('Could not copy the log.'); }
  }
  $('#runLog').addEventListener('click', function () { shareLog(LOG, 'Check of ' + $('#runAddr').textContent); });

  /* ------------------------------------------------------------------ the advert and the price */

  function listingRows(a, forReport) {
    return (a.listings || []).map(function (l, i) {
      var price = l.price ? money(l.price) : (l.priceText || '');
      return '<div class="adv"><div class="adv-t"><b>' + esc(l.site) + '</b>' + (price ? ' · <span class="adv-p">' + esc(price) + '</span>' : '') + (l.status ? ' · ' + esc(l.status) : '') + '</div>' +
        '<div class="small muted">' + esc([l.priceText && l.price ? l.priceText : '', l.agent, l.listed && 'listed ' + l.listed, l.bedrooms && l.bedrooms + ' bed', l.propertyType].filter(Boolean).join(' · ')) + '</div>' +
        (l.url ? '<button class="btn small primary" data-open-advert="' + esc(l.url) + '">Open the advert' + (forReport ? ' and take the photos' : '') + '</button>' : '<div class="small muted">The search did not give the advert\'s web address.</div>') + '</div>';
    }).join('');
  }
  function otherPages(a) {
    return (a.pages || []).length ? '<div class="small muted" style="margin-top:8px">Other pages the search found:</div><div class="links">' + a.pages.map(function (p) {
      return '<a href="' + esc(p.url) + '" data-browse>' + esc(p.site + ': ' + p.title) + '</a>';
    }).join('') + '</div>' : '';
  }
  function searchLinks(address, postcode) {
    var L = Checks.links(postcode);
    return '<div class="links"><a href="' + esc(L.rightmoveSold) + '" data-browse>Rightmove sold prices</a><a href="' + esc(L.zoopla) + '" data-browse>Zoopla</a><a href="' + esc(L.onthemarket) + '" data-browse>OnTheMarket</a></div>';
  }
  /** Google asks for its search suggestions to be shown with results from its search. */
  function showSearchChips(el, htmlText) {
    if (!el || !htmlText) return;
    try { var root = el.attachShadow({ mode: 'open' }); root.innerHTML = htmlText; } catch (e) { /* not essential */ }
  }

  /** Council tax (or Northern Ireland rates): the band, the council's yearly charge, every band, where to check. */
  function councilTaxCell(saved) {
    var v = Checks.councilTaxView(saved.data || {}, saved.input || {}), t = Checks.councilTaxLines(v);
    var html = '<b>' + esc(t.value) + '</b><div class="src">' + esc(t.detail) + '</div>' + (t.all ? '<div class="src">' + esc(t.all) + '</div>' : '') +
      '<div class="src"><a href="' + esc(v.lookup) + '" data-browse>' + (v.nation === 'Northern Ireland' ? 'Official valuation search' : 'Official band search') + '</a>' +
      (v.nation === 'Northern Ireland' ? '' : ' · <a href="' + esc(v.chimnie) + '" data-browse>Chimnie</a>') + '</div>';
    return { label: t.label, html: html, short: t.short };
  }

  function advertCard(saved) {
    // search results saved by older versions are ignored: only the advert the buyer opened counts
    var d = saved.data || {}, a = null, adv = saved.input && saved.input.advert;
    var h = '<div class="card" id="advertCard"><h2>Price and advert</h2>';
    var rows = [];
    var top = a && a.listings && a.listings[0];
    if (adv && adv.price) rows.push(['Asking price (advert)', esc(adv.price)]);
    else if (top && (top.price || top.priceText)) rows.push(['Asking price (found online)', esc(top.price ? money(top.price) : top.priceText) + (top.status ? ' · ' + esc(top.status) : '')]);
    var last = d.sales && d.sales.house && d.sales.house[0];
    if (last) rows.push(['Last sold', money(last.price) + ' <span class="small muted">' + esc(niceDate(last.date)) + ' (public records)</span>']);
    if (d.location) { var ctl = councilTaxCell(saved); rows.push([ctl.label, ctl.html]); }
    if (rows.length) h += '<table class="t">' + rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>'; }).join('') + '</table>';
    if (adv) h += '<div class="ok-note">Taken ' + (adv.auto ? 'automatically from the estate agent\'s page (' + esc(adv.site) + ')' : 'from the ' + esc(adv.site) + ' advert') + ': ' + [adv.price && 'price', 'house photo', adv.photos > 1 && (adv.photos - 1) + ' more photos', adv.plans ? adv.plans + ' floor plan' + (adv.plans > 1 ? 's' : '') : 'no floor plan found', adv.text && 'description'].filter(Boolean).join(', ') + '.</div>';
    if (a) {
      if (a.listings && a.listings.length) h += listingRows(a, true);
      else h += '<div class="small muted" style="margin:8px 0">No advert was found online for this house' + (a.notes ? ': ' + esc(a.notes) : '.') + '</div>';
      h += otherPages(a);
      h += '<div class="small muted" style="margin-top:8px">Found online. Prices and status come from search results: confirm them on the advert.</div><div class="gchips"></div>';
    } else if (d.steps && d.steps.advert && d.steps.advert.state === 'fail') {
      h += '<div class="small muted" style="margin:8px 0">The search for the advert failed: ' + esc(d.steps.advert.text) + '</div>';
    }
    var link = saved.input && saved.input.link;
    if (link) h += '<div class="row" style="margin-top:10px"><button class="btn small" data-open-advert="' + esc(link) + '">Open the advert</button><span class="small muted" style="align-self:center">' + esc(link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)) + '…</span></div>';
    else if (!adv) h += '<div class="small muted" style="margin:8px 0">No advert link given. Tap Update this check and paste the Rightmove or Zoopla link to add its floor plan and photos.</div>';
    if (!adv && link) h += '<div class="hint" style="margin-top:10px">Tap <b>Open the advert</b>: its price, photos and floor plan are taken, it closes by itself, and the report is rewritten with them.</div>';
    h += searchLinks(saved.address, (saved.input && saved.input.postcode) || d.postcode || '');
    return h + '</div>';
  }
  function wireAdvertCard(saved) {
    $$('#advertCard [data-open-advert]').forEach(function (b) { b.addEventListener('click', function () { readAdvertAt(b.getAttribute('data-open-advert'), saved.id); }); });
    $$('#advertCard [data-browse]').forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); browse(b.getAttribute('href'), saved.id); }, true); });
    var a = null;
    if (a && a.searchHtml) showSearchChips($('#advertCard .gchips'), a.searchHtml);
  }

  /** Downloads a picture from the advert as a JPEG data URL (at most 1800 px). */
  async function fetchPicture(url, referer) {
    var res = await net({ url: url.replace(/^http:/, 'https:'), binary: true, timeout: 40, headers: { Referer: referer } });
    if (res.status !== 200 || !res.base64) throw new Error('picture ' + res.status);
    var type = String(res.type || 'image/jpeg').split(';')[0];
    if (!/^image\//.test(type)) type = 'image/jpeg';
    return shrink('data:' + type + ';base64,' + res.base64);
  }

  /** Adds what advert-reader.js read (photos, floor plans, price, description) to a check's input. */
  async function addAdvertPictures(a, inp, auto) {
    KINDS.forEach(function (k) { inp.images[k] = inp.images[k] || []; });
    var site = a.site || 'advert';
    var photos = [], plans = [];
    for (var i = 0; i < a.photos.length && photos.length < 5; i++) { try { photos.push(await fetchPicture(a.photos[i], a.url)); } catch (e) { /* skip */ } }
    for (var j = 0; j < a.plans.length && plans.length < 3; j++) { try { plans.push(await fetchPicture(a.plans[j], a.url)); } catch (e) { /* skip */ } }
    // replace anything taken from an earlier advert, keep the buyer's own screenshots
    ['photo', 'listing', 'floorplan'].forEach(function (k) { inp.images[k] = inp.images[k].filter(function (x) { return !x.fromAdvert; }); });
    if (photos.length) inp.images.photo = [{ data: photos[0], fromAdvert: true }];
    photos.slice(1).forEach(function (p) { inp.images.listing.push({ data: p, fromAdvert: true }); });
    if (!inp.images.floorplan.length && plans.length) inp.images.floorplan = [{ data: plans[0], fromAdvert: true }];   // one floor plan: the buyer's own if they added one
    inp.advert = { url: a.url, link: inp.link || a.url, site: site, title: a.title, price: a.price, text: a.text, photos: photos.length, plans: plans.length, takenAt: new Date().toISOString(), auto: !!auto };
    if (!inp.link) inp.link = a.url;
    return [a.price && 'price ' + a.price, photos.length ? photos.length + ' photo' + (photos.length > 1 ? 's' : '') : 'no photos', plans.length ? '1 floor plan' : 'no floor plan'].filter(Boolean).join(', ');
  }

  /** What advert-reader.js read from the advert the buyer opened: the pictures are downloaded and added. */
  window.__advert = async function (json) {
    var a; try { a = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { say('The advert could not be read.'); if (advertWait) advertWait(false); return; }
    var target = browseFor ? store.load(browseFor) : null;
    var inp = target ? target.input : input;
    if (!inp) { if (advertWait) advertWait(false); return; }
    advertBusy = true;
    try {
      say('Getting the pictures from ' + (a.site || 'the advert') + '…');
      var got = await addAdvertPictures(a, inp, false);
      say('Added from the advert: ' + got + (/no floor plan/.test(got) ? '. No floor plan found: open the advert again, open its floor plan and tap Floor plan' : '') + '.');
      if (target) {
        store.save(target.id, target);
        pendingRewrite = target.id;
      } else renderThumbs();
    } finally {
      advertBusy = false;
      if (advertWait) advertWait(true);
    }
  };

  /**
   * A check with an advert link that hasn't been read yet: the advert opens and is read first, so its
   * price, photos and floor plan go into the check. The check starts once the pictures are in, or
   * when the advert is closed without being read, or when the buyer taps "Run without it".
   */
  var advertWait = null, advertBusy = false;
  function advertToRead(inp) {
    return !!(inp.link && A && A.browseRead && !(inp.advert && (inp.advert.link === inp.link || inp.advert.url === inp.link)));
  }
  function readAdvertFirst(inp) {
    return new Promise(function (done) {
      advertWait = function (ok) { advertWait = null; done(ok); };
      readAdvertAt(inp.link);
    });
  }
  var pendingRewrite = null;


  /** A Rightmove, Zoopla or OnTheMarket advert link from what was pasted (a shared text often has words around it). */
  function advertLink(text) {
    var m = /https?:\/\/[^\s"'<>]+/.exec(String(text || '').trim());
    return m ? m[0].replace(/[).,;]+$/, '') : '';
  }
  function isPortal(url) { return /^https?:\/\/([a-z0-9-]+\.)*(rightmove\.co\.uk|zoopla\.co\.uk|onthemarket\.com)\//i.test(url || ''); }
  /** On the form: open the advert the buyer pasted, so its photos and floor plan can be taken before the check. */
  $('#openLink').addEventListener('click', function () {
    var url = advertLink($('#fLink').value), out = $('#advertFound');
    if (!url) { out.innerHTML = '<div class="err" style="margin:8px 0 0">Paste the advert\'s link first.</div>'; return; }
    if (!isPortal(url)) out.innerHTML = '<div class="warn" style="margin:8px 0 0">This is not a Rightmove, Zoopla or OnTheMarket link: it opens, but the photos may not be readable.</div>';
    input.link = url;
    $('#fLink').value = url;
    readAdvertAt(url);
  });

  /* ------------------------------------------------------------------ flood map on Google Maps */

  /** Where the red dot comes from: the exact address, or the postcode's centre (approximate). */
  function positionText(d) {
    var p = d.position;
    if (p && p.source === 'address') return 'Red dot: the house\'s exact address' + (p.movedM != null ? ' (' + p.movedM + ' m from the postcode centre)' : '') + '.';
    return 'Red dot: the centre of the postcode, so it can be off the house' + (p && p.why ? ' (' + p.why + ')' : '') + '. Distances are measured from it.';
  }

  function floodCard(d) {
    if (!d || !d.location || !d.flood) return '';
    var near = [d.flood.rivers, d.flood.surface].filter(Boolean).map(function (f) {
      return (f.source === 'Surface water' ? 'surface water ' : 'rivers and sea ') + (f.map && f.map.nearestM != null ? f.map.nearestM + ' m' : 'none within 150 m');
    }).join(' · ');
    var fsrc = Checks.floodSources(d.nation || 'England');
    var h = '<div class="card"><h2>Flood map</h2><div class="hint">Public flood risk data over Google Maps. Red dot: the house. White ring: 50 m. Yellow ring: 150 m. Coloured areas are where the maps show a chance of flooding; the key is below the map.</div>';
    if (!getPref('googleKey')) return h + '<div class="warn" style="margin:0">Add your Google Maps key in Settings to see the flood map on Google Maps.</div></div>';
    h += '<div class="seg"><button data-fm="both" class="on">Both</button><button data-fm="rivers">Rivers and sea</button><button data-fm="surface">Surface water</button></div>';
    h += '<div class="fmap" id="fmMap">Loading the map…</div>';
    h += '<div class="small">Nearest mapped flood area: ' + esc(near) + '</div>';
    h += '<div class="src">' + esc(positionText(d)) + '</div>';
    if (fsrc.rivers.type !== 'arcgis') h += '<div class="legend"><img alt="" onerror="this.remove()" src="' + Checks.legendUrl(fsrc.rivers) + '"><img alt="" onerror="this.remove()" src="' + Checks.legendUrl(fsrc.surface) + '"></div>';
    return h + '</div>';
  }

  function startFloodMap(d) {
    var el = $('#fmMap');
    if (!el || !d.location) return;
    liveMap = null;
    FloodMap.show(el, getPref('googleKey'), d.location.lat, d.location.lng, 'both', Checks.floodSources(d.nation || 'England')).then(function (fm) {
      liveMap = fm;
      $$('.seg [data-fm]').forEach(function (b) {
        b.addEventListener('click', function () {
          $$('.seg [data-fm]').forEach(function (x) { x.classList.toggle('on', x === b); });
          fm.show(b.getAttribute('data-fm'));
        });
      });
    }).catch(function (e) { el.textContent = e.message || 'The map could not be shown.'; });
  }

  var liveMap = null;
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  /**
   * For the PDF: the flood map exactly as the app shows it, copied from the screen, one picture per
   * flood layer (rivers and the sea, surface water).
   */
  async function liveFloodPics(saved) {
    var d = saved.data, el = $('#fmMap');
    if (!liveMap || !el || !d || !d.flood || !A || !A.snap || !(window.google && google.maps)) return [];
    var out = [], map = liveMap.map;
    var srcs = [['rivers', d.flood.rivers], ['surface', d.flood.surface]].filter(function (x) { return x[1]; });
    // what the buyer was looking at, put back afterwards: scroll positions, map position, layer
    var scrolled = [], node = el.parentNode;
    for (; node && node.nodeType === 1; node = node.parentNode) if (node.scrollHeight > node.clientHeight) scrolled.push([node, node.scrollTop]);
    var page = document.scrollingElement || document.documentElement;
    scrolled.push([page, page.scrollTop]);
    var was = { center: map.getCenter ? map.getCenter() : null, zoom: map.getZoom ? map.getZoom() : null, layer: ($('.seg [data-fm].on') || { getAttribute: function () { return 'both'; } }).getAttribute('data-fm') };
    try {
    for (var i = 0; i < srcs.length; i++) {
      var f = srcs[i][1];
      try { await call('freeze', { text: 'Export in progress\nFlood map ' + (i + 1) + ' of ' + srcs.length + '…' }); } catch (e) { /* not in the app */ }
      map.setCenter({ lat: d.location.lat, lng: d.location.lng });
      map.setZoom(17);
      liveMap.show(srcs[i][0]);
      $$('.seg [data-fm]').forEach(function (x) { x.classList.toggle('on', x.getAttribute('data-fm') === srcs[i][0]); });
      el.scrollIntoView({ block: 'center' });
      await new Promise(function (r) { google.maps.event.addListenerOnce(map, 'idle', r); setTimeout(r, 4000); });
      // the flood layer's own tiles come after the map's: wait until they have all arrived
      var lay = liveMap.layers && liveMap.layers[srcs[i][0]];
      if (lay) await new Promise(function (r) { google.maps.event.addListenerOnce(lay, 'tilesloaded', r); setTimeout(r, 15000); });
      await wait(800);
      var rc = el.getBoundingClientRect();
      var pic = await call('snap', { x: rc.left, y: rc.top, w: rc.width, h: rc.height });
      out.push({ wide: true, label: f.source + ': ' + f.band + ' at the house (red dot); nearest mapped flood area ' + (f.map && f.map.nearestM != null ? f.map.nearestM + ' m' : 'not within 150 m') + '. White ring 50 m, yellow ring 150 m. The darker the blue, the higher the chance of flooding.', data: pic });
    }
    } finally {
      if (was.center) map.setCenter(was.center);
      if (was.zoom != null) map.setZoom(was.zoom);
      liveMap.show(was.layer);
      $$('.seg [data-fm]').forEach(function (x) { x.classList.toggle('on', x.getAttribute('data-fm') === was.layer); });
      scrolled.forEach(function (x) { x[0].scrollTop = x[1]; });
    }
    return out;
  }

  /** For the PDF: a Google satellite map with each historic landfill site outlined and numbered, the house and a 1 km ring, as JPEG. */
  async function googleLandfillPic(saved) {
    var key = getPref('googleKey'), d = saved.data;
    if (!key || !d || !d.location || !d.landfill || !d.landfill.length) return null;
    var sites = d.landfill.slice(0, 10), lat = d.location.lat, lng = d.location.lng, w = 640, h = 480;
    var far = 0;
    sites.forEach(function (l) { (l.outline || []).forEach(function (r) { r.forEach(function (p) { far = Math.max(far, Checks.distanceM(lat, lng, p[1], p[0])); }); }); });
    var z = far && far < 220 ? 16 : far && far < 480 ? 15 : 14;
    var base = await net({ url: 'https://maps.googleapis.com/maps/api/staticmap?center=' + lat.toFixed(6) + ',' + lng.toFixed(6) + '&zoom=' + z + '&size=' + w + 'x' + h + '&scale=2&maptype=hybrid&key=' + encodeURIComponent(key), binary: true, headers: { Referer: 'https://appassets.androidplatform.net/' } });
    if (base.status !== 200 || !base.base64) throw new Error('Google static map: ' + base.status);
    var img = await loadImage('data:' + (base.type || 'image/png').split(';')[0] + ';base64,' + base.base64);
    var box = Checks.staticBox(lat, lng, z, w, h), mPerPx = box.res * Math.cos(lat * Math.PI / 180) / 2;
    var c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = w * 2; c.height = h * 2;
    g.drawImage(img, 0, 0, c.width, c.height);
    var cx = c.width / 2, cy = c.height / 2;
    // the 1 km ring (and 250 m, the distance worth asking about)
    g.setLineDash([14, 10]); g.lineWidth = 3; g.strokeStyle = '#FACC15'; g.beginPath(); g.arc(cx, cy, 1000 / mPerPx, 0, 2 * Math.PI); g.stroke();
    g.strokeStyle = '#FFFFFF'; g.beginPath(); g.arc(cx, cy, 250 / mPerPx, 0, 2 * Math.PI); g.stroke(); g.setLineDash([]);
    sites.forEach(function (l, i) {
      var sx = 0, sy = 0, n = 0;
      (l.outline || []).forEach(function (ring) {
        var pts = ring.map(function (p) { return Checks.staticPixel(box, p[1], p[0], 2); });
        if (pts.length === 1) { g.fillStyle = 'rgba(234,88,12,0.75)'; g.beginPath(); g.arc(pts[0].x, pts[0].y, 14, 0, 2 * Math.PI); g.fill(); }
        else {
          g.beginPath(); pts.forEach(function (p, k) { if (k) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }); g.closePath();
          g.fillStyle = 'rgba(234,88,12,0.38)'; g.fill(); g.lineWidth = 4; g.strokeStyle = '#EA580C'; g.stroke();
        }
        pts.forEach(function (p) { sx += p.x; sy += p.y; n++; });
      });
      if (!n) return;
      // the number, kept on the picture even for a site partly off the edge
      var x = Math.max(26, Math.min(c.width - 26, sx / n)), y = Math.max(26, Math.min(c.height - 26, sy / n));
      g.fillStyle = '#EA580C'; g.strokeStyle = '#FFFFFF'; g.lineWidth = 4; g.beginPath(); g.arc(x, y, 22, 0, 2 * Math.PI); g.fill(); g.stroke();
      g.fillStyle = '#FFFFFF'; g.font = 'bold 26px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), x, y + 1);
    });
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = '#E0313B'; g.strokeStyle = '#FFFFFF'; g.lineWidth = 4; g.beginPath(); g.arc(cx, cy, 11, 0, 2 * Math.PI); g.fill(); g.stroke();
    var note = 'Historic landfill: ' + sites.length + ' site' + (sites.length > 1 ? 's' : '') + ' within 1 km';
    g.font = 'bold 26px sans-serif';
    var tw = g.measureText(note).width;
    g.fillStyle = 'rgba(13,19,33,0.82)'; g.fillRect(16, c.height - 62, tw + 32, 46);
    g.fillStyle = '#FFFFFF'; g.fillText(note, 32, c.height - 30);
    return { data: c.toDataURL('image/jpeg', 0.88), label: 'Historic landfill sites (orange, numbered as in the table) and the house (red dot). Yellow dashed ring 1 km, white dashed ring 250 m. Map data © Google; landfill from public records.' };
  }

  /** For the PDF: a Google satellite map with each flood layer, the house and the rings, as JPEG. */
  async function googleFloodPics(saved) {
    var key = getPref('googleKey'), d = saved.data;
    if (!key || !d || !d.location || !d.flood) return [];
    var lat = d.location.lat, lng = d.location.lng, z = 17, w = 640, h = 480;   // about 470 x 350 m, so the 150 m ring fits
    var base = await net({ url: 'https://maps.googleapis.com/maps/api/staticmap?center=' + lat.toFixed(6) + ',' + lng.toFixed(6) + '&zoom=' + z + '&size=' + w + 'x' + h + '&scale=2&maptype=hybrid&key=' + encodeURIComponent(key), binary: true, headers: { Referer: 'https://appassets.androidplatform.net/' } });
    if (base.status !== 200 || !base.base64) throw new Error('Google static map: ' + base.status + ' ' + String(base.body || '').slice(0, 120));
    var baseImg = await loadImage('data:' + (base.type || 'image/png').split(';')[0] + ';base64,' + base.base64);
    var box = Checks.staticBox(lat, lng, z, w, h), mPerPx = box.res * Math.cos(lat * Math.PI / 180) / 2;
    var out = [];
    for (var i = 0; i < 2; i++) {
      var fs = Checks.floodSources(d.nation || 'England'), f = i === 0 ? d.flood.rivers : d.flood.surface, src = i === 0 ? fs.rivers : fs.surface;
      if (!f) continue;
      var c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = w * 2; c.height = h * 2;
      g.drawImage(baseImg, 0, 0, c.width, c.height);
      // the flood layer for exactly this map (asked twice if the first answer is not a picture)
      var ovImg = null;
      for (var t = 0; t < 2 && !ovImg; t++) {
        try {
          var ov = await net({ url: Checks.wmsBox(src, box, w * 2, h * 2), binary: true, timeout: 60 });
          if (ov.status === 200 && ov.base64) ovImg = await loadImage('data:' + (ov.type || 'image/png').split(';')[0] + ';base64,' + ov.base64);
        } catch (e) { ovImg = null; }
      }
      if (!ovImg) throw new Error('the ' + f.source.toLowerCase() + ' flood layer did not load');
      var oc = document.createElement('canvas'), og = oc.getContext('2d');
      oc.width = c.width; oc.height = c.height;
      og.drawImage(ovImg, 0, 0, oc.width, oc.height);
      var px = og.getImageData(0, 0, oc.width, oc.height).data, shaded = 0;
      for (var k = 3; k < px.length; k += 16) if (px[k] > 40) shaded++;
      g.globalAlpha = 0.72; g.drawImage(oc, 0, 0); g.globalAlpha = 1;
      var cx = c.width / 2, cy = c.height / 2;
      g.lineWidth = 3; g.strokeStyle = '#FFFFFF'; g.beginPath(); g.arc(cx, cy, 50 / mPerPx, 0, 2 * Math.PI); g.stroke();
      g.strokeStyle = '#FACC15'; g.lineWidth = 2.5; g.beginPath(); g.arc(cx, cy, 150 / mPerPx, 0, 2 * Math.PI); g.stroke();
      g.fillStyle = '#E0313B'; g.strokeStyle = '#FFFFFF'; g.lineWidth = 4; g.beginPath(); g.arc(cx, cy, 11, 0, 2 * Math.PI); g.fill(); g.stroke();
      // a label on the picture, so it is clear the flood layer is on it even where nothing is shaded
      var note = f.source + ' flood map' + (shaded ? ': shaded areas can flood' : ': no mapped flood area in this view');
      g.font = 'bold 26px sans-serif';
      var tw = g.measureText(note).width;
      g.fillStyle = 'rgba(13,19,33,0.82)'; g.fillRect(16, c.height - 62, tw + 32, 46);
      g.fillStyle = '#FFFFFF'; g.fillText(note, 32, c.height - 30);
      out.push({ wide: true, label: f.source + ': ' + f.band + ' at the house; nearest mapped flood area ' + (f.map && f.map.nearestM != null ? f.map.nearestM + ' m' : 'not within 150 m') + '. White ring 50 m, yellow ring 150 m. The darker the blue, the higher the chance of flooding.', data: c.toDataURL('image/jpeg', 0.88) });
    }
    return out;
  }

  /** The buyer's photo, floor plan and EPC screenshots of a saved check, as data addresses. */
  function picturesOf(saved) {
    var im = (saved.input && saved.input.images) || {}, get = function (k) { return (im[k] || []).map(function (x) { return x.data || x; }).filter(Boolean); };
    return { photo: get('photo').slice(0, 1), floorplan: get('floorplan').slice(0, 1), epc: get('epc'), planFromAdvert: !!((im.floorplan || [])[0] || {}).fromAdvert };
  }
  $('#viewer').addEventListener('click', function () { $('#viewer').classList.remove('on'); });

  /* What the app found, so every point can be checked against its source */
  function dataSection(d) {
    var h = '<details class="sec"><summary><span class="ttl">What the app found</span><span class="chip Notchecked">data</span></summary><div class="body">';
    var steps = d.steps || {};
    h += '<table class="t">' + Object.keys(STEP_LABELS).filter(function (k) { return steps[k]; }).map(function (k) {
      return '<tr><td>' + STEP_LABELS[k] + '</td><td>' + (steps[k].state === 'fail' ? '<span style="color:var(--bad)">Failed: </span>' : steps[k].state === 'na' ? '<span class="muted">Not available in ' + esc(d.nation || '') + ': </span>' : '') + esc(steps[k].text) + '</td></tr>';
    }).join('') + '</table>';
    if ((d.notAvailable || []).length) {
      h += '<h3>Where to check by hand (' + esc(d.nation) + ')</h3><ul class="find">' + d.notAvailable.map(function (x) { return '<li>' + esc(x.text) + (x.url ? ' <a href="' + esc(x.url) + '" data-browse>Open</a>' : '') + '</li>'; }).join('') + '</ul>';
    }

    if (d.sales) {
      h += '<h3>Sales of this house</h3>' + (d.sales.house.length ? '<table class="t">' + list(d.sales.house, function (s) {
        return '<tr><td>' + esc(niceDate(s.date)) + '</td><td>' + esc([s.type, s.tenure, s.newBuild ? 'new build' : ''].filter(Boolean).join(', ')) + '</td><td class="n">' + money(s.price) + '</td></tr>';
      }) + '</table>' : '<p class="small muted">None matched. The house may not have sold since 1995, or its address is recorded differently.</p>');
      h += '<h3>Sales in the postcode' + (d.sales.postcodeSince ? ' (last 10 years)' : '') + '</h3>' + (d.sales.postcode.length ? '<table class="t">' + list(d.sales.postcode.slice(0, 40), function (s) {
        return '<tr><td>' + esc(niceDate(s.date)) + '<div class="src">' + esc(Checks.titleCase(Checks.saleAddress(s))) + '</div></td><td>' + esc(s.type) + '</td><td class="n">' + money(s.price) + '</td></tr>';
      }) + '</table>' : '<p class="small muted">None found.</p>');
      if (!d.sales.byType.length && d.sales.nearError) h += '<h3>Nearby sales, last 3 years</h3><p class="small muted">Not available: ' + esc(d.sales.nearError) + '</p>';
      if (d.sales.byType.length) {
        h += '<h3>Nearby sales, last 3 years (about 800 m)</h3><table class="t"><tr><th>Type</th><th class="n">Sales</th><th class="n">Median</th><th class="n">Range</th></tr>' + list(d.sales.byType, function (t) {
          return '<tr><td>' + esc(t.type) + '</td><td class="n">' + t.count + '</td><td class="n">' + money(t.median) + '</td><td class="n">' + money(t.min) + '–' + money(t.max) + '</td></tr>';
        }) + '</table>';
      }
    }

    if (d.planning) {
      var app = function (a) {
        return '<div class="app"><div class="a1"><span class="ref">' + (a.url ? '<a href="' + esc(a.url) + '">' + esc(a.ref) + '</a>' : esc(a.ref)) + '</span><span class="chip ' + chipClass(a.state) + '">' + esc(a.state || a.status || '?') + '</span>' +
          '<span class="src">' + esc(niceDate(a.received)) + (a.distanceM != null && a.distanceM > 0 ? ' · ' + a.distanceM + ' m' : '') + '</span></div>' +
          '<div class="desc">' + esc(a.description) + '</div><div class="src">' + esc(a.address) + '</div></div>';
      };
      var pl = d.planning;
      if (pl.register) h += '<p class="small" style="margin:8px 0 0"><a href="' + esc(pl.register) + '">Open ' + esc(pl.council || 'the council') + '\'s planning register</a> · each reference opens its council page</p>';
      h += '<h3>Planning: this house (all years)</h3>' + (pl.house.length ? list(pl.house, app) : '<p class="small muted">None matched in the public planning records. Older records may be missing: check the council\'s register.</p>');
      h += '<h3>Planning: rest of the postcode' + (pl.postcodeSince ? ' since ' + esc(niceDate(pl.postcodeSince)) : '') + '</h3>' + (pl.postcode.length ? list(pl.postcode, app) : '<p class="small muted">None.</p>');
      if (pl.nearby && pl.nearby.length) h += '<h3>Planning: neighbours within 250 m</h3>' + list(pl.nearby.slice(0, 25), app);
      h += '<h3>Larger developments (within 2 km, last 7 years)</h3>' + ((pl.major || []).length ? list(pl.major.slice(0, 25), app) : '<p class="small muted">' + (pl.majorError ? 'Not available.' : 'None found.') + '</p>');
    }

    if (d.epc) h += epcHtml(d.epc);
    else if (steps.epc && steps.epc.state === 'fail') h += '<h3>Energy certificate (EPC)</h3><p class="small" style="color:var(--bad)">The check failed. Copy the check log and send it:</p><pre class="small" style="white-space:pre-wrap;word-break:break-all;background:#0E1525;padding:8px;border-radius:8px">' + esc(steps.epc.text) + '</pre>';
    if (d.designations) {
      var des = function (e) { return '<li>' + esc(e.label) + (e.name ? ': ' + esc(e.name) : '') + (e.distanceM != null ? ' <span class="src">' + e.distanceM + ' m</span>' : '') + (e['documentation-url'] ? ' <a href="' + esc(e['documentation-url']) + '">details</a>' : '') + '</li>'; };
      h += '<h3>Designations at the house</h3>' + (d.designations.here.length ? '<ul class="find">' + list(d.designations.here, des) + '</ul>' : '<p class="small muted">None found (coverage varies by council).</p>');
      h += '<h3>Within 250 m</h3>' + (d.designations.near.length ? '<ul class="find">' + list(d.designations.near, des) + '</ul>' : '<p class="small muted">None found.</p>');
    }

    if (d.flood) {
      h += '<h3>Flood risk</h3><table class="t">' + [d.flood.rivers, d.flood.surface].filter(Boolean).map(function (f) {
        return '<tr><td>' + esc(f.source) + '</td><td><b>' + esc(f.band) + '</b>' + (f.map ? '<div class="src">Nearest mapped area: ' + (f.map.nearestM == null ? 'none within 150 m' : f.map.nearestM + ' m') + ' · ' + f.map.within50mPct + '% of the 50 m circle</div>' : '') + '</td></tr>';
      }).join('') + '</table>';
      var imgs = [d.flood.rivers, d.flood.surface].filter(function (f) { return f && f.image; });
      if (imgs.length) {
        h += '<div class="floodimg" style="margin-top:8px">' + list(imgs, function (f) {
          return '<figure><div class="box"><img src="' + f.image + '" alt=""><span class="ring"></span><span class="pin"></span></div><figcaption>' + esc(f.source) + ' · 300 m square, ring 50 m</figcaption></figure>';
        }) + '</div>';
      }
      var pf = d.flood.pastFlood;
      if (pf) h += '<h3>Past flooding within 250 m</h3>' + (pf.count ? '<p class="small"><b class="' + (pf.atHouse ? 'hz-bad' : 'hz-warn') + '">' + (pf.atHouse ? 'A recorded flood covers the house' : pf.count + ' recorded, nearest ' + pf.nearestM + ' m') + '</b></p><table class="t"><tr><th>Flood</th><th>Date</th><th class="n">Distance</th></tr>' +
        pf.floods.map(function (f) { return '<tr><td>' + esc(f.name || 'Recorded flood') + (f.source || f.cause ? '<div class="src">' + esc([f.source, f.cause].filter(Boolean).join('; ')) + '</div>' : '') + '</td><td>' + esc(f.start || '') + '</td><td class="n">' + (f.at ? 'At the house' : f.distanceM + ' m') + '</td></tr>'; }).join('') + '</table>' : '<p class="small"><b class="hz-good">None recorded</b> in the Environment Agency\'s records.</p>');
      else if (d.flood.pastFloodNote) h += '<p class="small muted">Past flooding: not open data here. ' + esc(d.flood.pastFloodNote) + '</p>';
      if (d.flood.areas.length) h += '<p class="small" style="margin:8px 0 0">Flood warning or alert areas within 1.5 km: ' + esc(d.flood.areas.map(function (a) { return a.name; }).join('; ')) + '</p>';
    }
    if (d.hazards) h += hazardsHtml(d.hazards);
    if (d.landfill) {
      h += '<h3>Historic landfill within 1 km</h3>' + (d.landfill.length ? '<ul class="find">' + list(d.landfill.slice(0, 10), function (l, i) { return '<li><b>' + (i + 1) + '.</b> ' + esc(l.name) + (l.distanceM != null ? ' <b class="' + (l.distanceM < 250 ? 'hz-warn' : '') + '">' + (l.distanceM === 0 ? 'under the house' : l.distanceM + ' m') + '</b>' : '') + ([l.waste, l.years].filter(Boolean).length ? '<div class="src">' + esc([l.waste && 'Waste: ' + l.waste, l.years && 'used ' + l.years].filter(Boolean).join(' · ')) + '</div>' : '') + '</li>'; }) + '</ul><p class="small muted">The PDF shows these sites on a Google map, numbered the same way.</p>' : '<p class="small muted">None found.</p>');
    }
    if (d.links) {
      h += '<h3>Official sites for screenshots</h3><div class="links"><a href="' + d.links.rightmoveSold + '">Rightmove sold prices</a><a href="' + d.links.epc + '">EPC register</a><a href="' + d.links.flood + '">Flood risk (official)</a><a href="' + d.links.radon + '">Radon map</a><a href="' + d.links.title + '">Title register (£)</a></div>';
    }
    h += '<p class="src" style="margin-top:10px">' + esc(Checks.licences()) + '</p>';
    return h + '</div></details>';
  }

  var EPC_COLOURS = { A: '#008054', B: '#19b459', C: '#8dce46', D: '#ffd500', E: '#fcaa65', F: '#ef8023', G: '#e9153b' };
  /** The EPC as found on the government register: a rating chart like the certificate's, and the main features. */
  function epcHtml(e) {
    var h = '<h3>Energy certificate (EPC)</h3>';
    if (e.raw) return h + '<p class="small" style="color:var(--bad)">The certificate could not be read. Copy the check log (below) and send it.</p>';
    var c = e.latest;
    if (!c) return h + '<p class="small muted">No certificate matched this house (' + e.count + ' found in the postcode). Check the register link below.</p>';
    h += '<div class="epc">' + 'ABCDEFG'.split('').map(function (b, i) {
      var cur = c.band === b, pot = c.potentialBand === b;
      return '<div class="er"><span class="eb" style="width:' + (34 + i * 9) + '%;background:' + EPC_COLOURS[b] + '">' + b + '</span>' +
        (cur ? '<span class="ea">Now ' + (c.score != null ? c.score : b) + '</span>' : '') + (pot ? '<span class="ea pot">Could be ' + (c.potentialScore != null ? c.potentialScore : b) + '</span>' : '') + '</div>';
    }).join('') + '</div>';
    var rows = [['Certificate date', c.date && niceDate(c.date)], ['Floor area', c.floorArea && c.floorArea + ' m²'], ['Property', [c.builtForm, c.propertyType].filter(Boolean).join(' ')], ['Built', c.ageBand], ['Fuel', c.fuelName || c.fuel], ['Habitable rooms', c.rooms], ['Heated rooms', c.heatedRooms], ['Storeys', c.storeys], ['Extensions', c.extensions], ['Open fireplaces', c.fireplaces], ['Floor of the flat', c.flatLevel], ['Floors measured', Checks.floorsText(c)]];
    if (!(c.features && c.features.length)) rows = rows.concat([['Walls', c.walls], ['Roof', c.roof], ['Floor', c.floor], ['Windows', c.windows], ['Heating', c.heating], ['Hot water', c.hotWater]]);
    rows = rows.filter(function (r) { return r[1]; });
    h += '<table class="t">' + rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table>';
    if (c.features && c.features.length) {
      h += '<h3>Breakdown of the property\'s energy performance</h3><table class="t"><tr><th>Feature</th><th>Description</th><th class="n">Rating</th></tr>' + c.features.map(function (f) {
        return '<tr><td>' + esc(f.name) + '</td><td>' + esc(f.description) + '</td><td class="n">' + rateChip(f.rating) + '</td></tr>';
      }).join('') + '</table>';
    }
    if (c.insulation && c.insulation.length) {
      var insCls = function (t) { return /^Not insulated|Single glazed|Little/.test(t) ? 'vp' : /^Partly|Some insulation|Secondary/.test(t) ? 'a' : /^Insulated|Double|Triple/.test(t) ? 'g' : 'n'; };
      h += '<h3>Insulation</h3><table class="t">' + c.insulation.map(function (x) {
        return '<tr><td>' + esc(x.part) + '</td><td><span class="rate ' + insCls(x.status) + '">' + esc(x.status) + '</span><div class="src">' + esc(x.description) + '</div></td></tr>';
      }).join('') + '</table>';
      if (c.insulationSavings && c.insulationSavings.length) h += '<p class="src">Heating demand the missing insulation adds, from the certificate: ' + esc(c.insulationSavings.map(function (x) { return x.what + ' about ' + x.kwh.toLocaleString('en-GB') + ' kWh a year'; }).join('; ')) + '.</p>';
      if (c.insulation.some(function (x) { return x.assumed; })) h += '<p class="src">"Assumed" means the assessor did not see it: a survey can confirm it.</p>';
    }
    if (c.costs && Object.keys(c.costs).length) {
      h += '<h3>Energy running costs (on the certificate)</h3><table class="t"><tr><th></th><th class="n">Now</th><th class="n">Could be</th></tr>' + Object.keys(c.costs).map(function (k) {
        return '<tr><td>' + esc(k) + '</td><td class="n">' + (c.costs[k].current != null ? money(c.costs[k].current) : '') + '</td><td class="n">' + (c.costs[k].potential != null ? money(c.costs[k].potential) : '') + '</td></tr>';
      }).join('') + '</table><p class="src">At energy prices when the certificate was made' + (c.date ? ' (' + esc(niceDate(c.date)) + ')' : '') + '.</p>';
    }
    if (c.recommendations && c.recommendations.length) {
      h += '<h3>Improvements recommended on the EPC</h3><table class="t"><tr><th>In this order</th><th>Cost</th><th class="n">Saving a year</th><th class="n">Rating after</th></tr>' + c.recommendations.map(function (r, n) {
        return '<tr><td>' + (n + 1) + '. ' + esc(r.title) + '</td><td>' + esc(HousePdf.okMoney(r.cost)) + '</td><td class="n">' + esc(HousePdf.okMoney(r.saving)) + '</td><td class="n"><b>' + esc(r.ratingAfter || '') + '</b></td></tr>';
      }).join('') + '</table>';
    } else if (c.features && c.features.length) h += '<p class="small muted">The certificate lists no recommended improvements.</p>';
    if (!(c.features && c.features.length) && c.certSample) h += '<p class="small muted">The breakdown could not be read from the certificate. Copy the check log (below) and send it.</p>';
    var reg = c.url || c.registerUrl || e.registerUrl;
    if (reg) h += '<p class="small" style="margin:6px 0 0"><a href="' + esc(reg) + '">' + (c.url ? 'Open the certificate on the government register' + (c.certificate ? ' (' + esc(c.certificate) + ')' : '') : 'Find the certificate on the government register') + '</a>' + (e.house.length > 1 ? ' · ' + e.house.length + ' certificates for this house' : '') + '</p>';
    return h;
  }

  var RATE_ORDER = { 'Very poor': 0, 'Poor': 1, 'Average': 2, 'Good': 3, 'Very good': 4 };
  function rateOrder(r) { return r in RATE_ORDER ? RATE_ORDER[r] : 5; }
  function rateChip(r) {
    var c = { 'Very good': 'vg', 'Good': 'g', 'Average': 'a', 'Poor': 'p', 'Very poor': 'vp' }[r] || 'n';
    return '<span class="rate ' + c + '">' + esc(r || 'Not rated') + '</span>';
  }

  /** Restrictions on changes: what the AI found, plus designations that restrict changes. */
  function restrictionsFromData(d) {
    var out = [];
    ((d.designations && d.designations.here) || []).forEach(function (x) {
      if (/article 4|conservation|listed|tree|green belt|national landscape|aonb|national park/i.test(x.label)) out.push({ restriction: x.label + (x.name ? ': ' + x.name : ''), detail: '', source: 'Public planning data', certainty: 'Confirmed' });
    });
    // permitted development: conditions in the house's, the estate's and neighbours' permissions; Article 4
    Checks.pdSignals(d).forEach(function (x) { out.push(x); });
    var re = /open[- ]plan|no (fence|wall|extension)/i;
    ((d.planning && d.planning.house) || []).concat((d.planning && d.planning.postcode) || []).forEach(function (a) {
      if (re.test(a.description)) out.push({ restriction: 'Planning record mentions a restriction', detail: a.ref + ': ' + a.description, source: 'Planning record', certainty: 'To check', url: a.url });
    });
    return out;
  }
  function restrictionsCard(r, d) {
    var list1 = (r && r.restrictions) || [], list2 = restrictionsFromData(d);
    var seen = {}, all = list1.concat(list2).filter(function (x) { var k = String(x.restriction).toLowerCase().slice(0, 40) + (x.detail || '').slice(0, 20); if (seen[k]) return false; seen[k] = 1; return true; });
    var h = '<div class="card"><h2>Restrictions on changes</h2>';
    if (!all.length) return h + '<p class="small muted" style="margin:0">None found in the records. Ask your solicitor to check the title, covenants and the planning conditions on the house.</p></div>';
    return h + '<ul class="pc cons">' + all.map(function (x) {
      var c = { Confirmed: 'High', Likely: 'Medium', 'To check': 'Low' }[x.certainty] || 'Low';
      return '<li><div class="ttl"><span class="mk">!</span><span style="flex:1">' + esc(x.restriction) + '</span><span class="chip ' + c + '">' + esc(x.certainty || 'To check') + '</span></div>' +
        (x.detail ? '<div class="det">' + esc(x.detail) + '</div>' : '') + (x.source ? '<div class="src">' + (x.url ? '<a href="' + esc(x.url) + '">' + esc(x.source) + '</a>' : esc(x.source)) + '</div>' : '') + '</li>';
    }).join('') + '</ul></div>';
  }

  var SCHOOL_SOURCE = {
    England: 'Public schools data with the latest Ofsted grades',
    Wales: 'Public schools data',
    Scotland: 'Public schools data',
    'Northern Ireland': 'Public schools data (the open list dates from 2016: check Schools Plus for changes)'
  };

  /** Radon, clay subsidence, coal mining and floods recorded nearby. */
  function hazardsHtml(hz) {
    var row = function (what, value, cls, detail) { return '<tr><td>' + what + '</td><td><b class="' + cls + '">' + esc(value) + '</b>' + (detail ? '<div class="src">' + esc(detail) + '</div>' : '') + '</td></tr>'; };
    var h = '<h3>Radon, subsidence and coal mining</h3><table class="t">';
    var pf = null;
    if (pf) h += row('Past flooding within 250 m', pf.count ? (pf.atHouse ? 'Recorded at the house' : pf.count + ' recorded, nearest ' + pf.nearestM + ' m') : 'None recorded', pf.atHouse ? 'hz-bad' : pf.count ? 'hz-warn' : 'hz-good', pf.floods.slice(0, 4).map(function (f) { return [f.name, f.start && f.start.slice(0, 4), f.source].filter(Boolean).join(', '); }).join('; '));
    else if (hz.pastFloodNote) h += row('Past flooding', 'Not open data', '', hz.pastFloodNote);
    if (hz.radon) h += row('Radon (1 km square)', 'Band ' + hz.radon.band + ' of 6', hz.radon.band >= 4 ? 'hz-bad' : hz.radon.band >= 2 ? 'hz-warn' : 'hz-good', hz.radon.homes + ' of homes above the action level. ' + hz.radon.meaning);
    if (hz.clay) h += row('Clay subsidence, 2030s', hz.clay.class, hz.clay.class === 'Probable' ? 'hz-bad' : hz.clay.class === 'Possible' ? 'hz-warn' : 'hz-good', hz.clay.meaning);
    if (hz.coal) h += row('Coal mining', hz.coal.highRisk ? 'High risk area' : hz.coal.reporting ? 'Coal mining area' : 'Outside the coalfield', hz.coal.highRisk ? 'hz-bad' : hz.coal.reporting ? 'hz-warn' : 'hz-good', hz.coal.meaning);
    else if (hz.coalNote) h += '<tr><td>Coal mining</td><td><b>Not checked</b><div class="src"><a href="' + esc(hz.coalNote.url) + '" data-browse>' + esc(hz.coalNote.text) + '</a></div></td></tr>';
    return h + '</table><p class="src">Public data: Environment Agency, British Geological Survey, UK Health Security Agency, Coal Authority.</p>';
  }

  /** The crime figures and every crime recorded near the house. */
  /** Amenities, transport, green space, road noise and the neighbourhood. */
  function livingHtml(d) {
    var part = function (title, l, good) {
      if (!l) return '';
      return '<h3>' + esc(title) + '</h3>' + (l.head ? '<p><b class="' + (good == null ? '' : good ? 'hz-good' : 'hz-warn') + '">' + esc(l.head) + '</b></p>' : '') + '<table class="t">' +
        l.rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table><p class="src">' + esc(l.note) + '</p>';
    };
    var g = d.green ? Checks.greenLines(d.green) : null, n = d.noise ? Checks.noiseLines(d.noise) : null, nb = d.neighbourhood ? Checks.nhoodLines(d.neighbourhood) : null;
    return amenityTable(d.amenities) + transportTable(d.transport) + part('Parks and green space', g, g && g.rating !== 'Little mapped nearby' && g.rating !== 'A walk away') +
      part('Noise', n, n && (n.rating === 'Quiet' || n.rating === 'Moderate')) + part('The neighbourhood', nb, null);
  }
  /** Stations and bus stops near the house. */
  function transportTable(tr) {
    var l = tr ? Checks.transportLines(tr) : null;
    if (!l) return '';
    return '<h3>Transport</h3><p><b class="' + (l.rating === 'Excellent' || l.rating === 'Good' ? 'hz-good' : l.rating === 'Limited' ? 'hz-warn' : 'hz-bad') + '">' + esc(l.head) + '</b></p><table class="t">' +
      l.rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table><p class="src">' + esc(l.note) + '</p>';
  }
  /** Everyday amenities near the house: the walkability line and the nearest of each. */
  function amenityTable(am) {
    if (!am) return '';
    var aml = Checks.amenityLines(am);
    return '<p><b class="' + (am.walkable >= 4 ? 'hz-good' : am.walkable >= 1 ? 'hz-warn' : 'hz-bad') + '">' + esc(aml.head) + '</b></p><table class="t"><tr><th>Amenity</th><th>Nearest</th><th class="n">In 10 min</th></tr>' +
      aml.rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + (r[2] ? '<div class="src">' + esc(r[2]) + '</div>' : '') + '</td><td class="n">' + r[3] + '</td></tr>'; }).join('') +
      '</table><p class="src">' + esc(aml.note) + '</p>';
  }
  function crimeHtml(cr) {
    var crl = cr.rate ? Checks.crimeRateLines(cr.rate) : null, cls = function (c) { return c === 'Low' || c === 'Below average' ? 'hz-good' : c === 'Above average' ? 'hz-warn' : c ? 'hz-bad' : ''; };
    var h = crl ? '<p><b class="' + cls(crl.rating) + '">' + esc(crl.head) + '</b></p>' +
      '<table class="t"><tr><th>Area</th><th class="n">Per 1,000 a year</th><th>Near the house is</th></tr>' + crl.rows.map(function (r) {
        return '<tr><td>' + esc(r[0]) + (r[3] ? '<div class="src">' + esc(r[3]) + '</div>' : '') + '</td><td class="n">' + r[1] + '</td><td><b class="' + cls(r[2]) + '">' + esc(r[2]) + '</b></td></tr>';
      }).join('') + '</table><p class="src">' + esc(crl.note) + '</p>' : '';
    h += '<p class="small">' + cr.total + ' crimes recorded within ' + cr.radiusM + ' m from ' + esc(niceMonth(cr.from)) + ' to ' + esc(niceMonth(cr.to)) + ' (' + cr.months + ' months). Burglary or vehicle crime within 150 m: ' + cr.near150 + '.</p>' +
      '<table class="t"><tr><th>Type</th><th class="n">Count</th></tr>' + cr.byCategory.map(function (c) { return '<tr><td>' + esc(c.category) + '</td><td class="n">' + c.count + '</td></tr>'; }).join('') + '</table>' +
      (cr.streets.length ? '<p class="small">Most often recorded on: ' + esc(cr.streets.map(function (x) { return x.street + ' (' + x.count + ')'; }).join(', ')) + '.</p>' : '');
    if ((cr.list || []).length) {
      h += '<details style="margin-top:8px"><summary class="small"><b>Every crime (' + cr.list.length + '), nearest first</b></summary><table class="t" style="margin-top:6px"><tr><th>Month</th><th>Type</th><th>Where</th><th>Outcome</th></tr>' +
        cr.list.map(function (x) {
          return '<tr><td>' + esc(niceMonth(x.month)) + '</td><td>' + esc(x.type) + '</td><td>' + esc(x.street || 'Not given') + (x.distanceM != null ? '<div class="src">' + x.distanceM + ' m away</div>' : '') + '</td><td>' + esc(x.outcome || '') + (x.outcomeMonth ? '<div class="src">' + esc(niceMonth(x.outcomeMonth)) + '</div>' : '') + '</td></tr>';
        }).join('') + '</table></details>';
    }
    return h + '<p class="src">Public police data. Each crime is placed at the nearest public point (a street or landmark) to protect privacy, so the street and distance are approximate. <a href="' + esc(cr.url) + '">Crime map</a></p>';
  }
  function niceMonth(m) {
    var x = /^(\d{4})-(\d{2})/.exec(m || '');
    return x ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+x[2] - 1] + ' ' + x[1] : (m || '');
  }

  /** Schools, crime, broadband and mobile, running costs and insurance. */
  function localCards(saved) {
    var d = saved.data || {}, h = '';
    function sec(title, chip, body) { return '<details class="sec"><summary><span class="ttl">' + title + '</span><span class="chip Notchecked">' + chip + '</span></summary><div class="body">' + body + '</div></details>'; }
    if (d.schools) {
      var sc = d.schools, row = function (o) {
        return '<tr><td>' + esc(o.name) + '<div class="src">' + esc([o.type, o.ages, o.gender !== 'Mixed' ? o.gender : '', o.religion, o.admissions === 'Selective' ? 'selective' : '', o.pupils && o.capacity ? o.pupils + '/' + o.capacity + ' pupils' : ''].filter(Boolean).join(' · ')) + '</div>' +
          '<div class="src"><a href="' + esc(o.inspectUrl || o.ofstedUrl) + '">' + esc(o.inspector || 'Ofsted') + '</a>' + (o.infoUrl || o.performanceUrl ? ' · <a href="' + esc(o.infoUrl || o.performanceUrl) + '">school information</a>' : '') + '</div></td><td class="n">' + (o.distanceM >= 1000 ? (o.distanceM / 1000).toFixed(1) + ' km' : o.distanceM + ' m') + '</td><td>' + esc(o.ofsted || (o.inspector && o.inspector !== 'Ofsted' ? 'See ' + o.inspector : 'No grade')) + (o.ofstedDate ? '<div class="src">' + esc(niceDate(o.ofstedDate)) + '</div>' : '') + '</td></tr>';
      };
      var body = '';
      [['Primary', sc.primary], ['Secondary', sc.secondary], ['Other schools', sc.other]].forEach(function (g) {
        if (g[1].length) body += '<h3>' + g[0] + '</h3><table class="t"><tr><th>School</th><th class="n">Distance</th><th>Inspection</th></tr>' + g[1].map(row).join('') + '</table>';
      });
      body += '<p class="small">Catchment areas are set by the council and change every year: check the council\'s admissions pages for each school\'s last allocation distance. <a href="' + esc(sc.admissionsUrl) + '">How school places are given</a>.</p><p class="src">' + esc(SCHOOL_SOURCE[d.nation] || SCHOOL_SOURCE.England) + (sc.built ? ' (' + esc(sc.built) + ')' : '') + '. Distances are in a straight line.</p>';
      h += sec('Schools', (sc.primary.length + sc.secondary.length) + ' nearby', body);
    } else if (d.steps && d.steps.schools && d.steps.schools.state === 'fail') h += sec('Schools', 'not checked', '<p class="small muted">' + esc(d.steps.schools.text) + '</p>');
    if ((d.amenities || d.transport || d.green || d.noise || d.neighbourhood) && !(saved.report && (saved.report.sections || []).some(function (s) { return s.title === 'Living here'; }))) h += sec('Living here', d.amenities ? d.amenities.walkable + ' of ' + d.amenities.items.length + ' in 10 min' : 'the area', livingHtml(d));
    // crime: inside the report's own Crime section when there is one, so it appears once
    var crimeInReport = saved.report && (saved.report.sections || []).some(function (s) { return s.title === 'Crime'; });
    if (d.crime && !crimeInReport) h += sec('Crime', d.crime.total + ' in a year', crimeHtml(d.crime));
    if (d.broadband || d.mobile) {
      var body2 = '';
      if (d.broadband) {
        var bb = d.broadband;
        body2 += '<h3>Broadband</h3><p class="small">' + (bb.house ? '<b>' + esc(bb.house.tier) + '</b>: up to ' + bb.house.down + ' Mbit/s download and ' + bb.house.up + ' Mbit/s upload at the house.' : 'House not matched. In the postcode: up to ' + bb.postcodeBest + ' Mbit/s (slowest ' + bb.postcodeWorst + ').') + '</p>';
      }
      if (d.mobile) {
        var ops = d.mobile.operators, cols = ['Coverage', '4G indoor', '4G outdoor', '5G outdoor', 'Calls indoor'];
        cols = cols.filter(function (c) { return Object.keys(ops).some(function (o) { return ops[o][c]; }); });
        body2 += '<h3>Mobile' + (d.mobile.matched ? ' at the house' : ' in the postcode') + '</h3><table class="t"><tr><th></th>' + cols.map(function (c) { return '<th>' + c + '</th>'; }).join('') + '</tr>' +
          Object.keys(ops).map(function (o) { return '<tr><td>' + esc(o) + '</td>' + cols.map(function (c) { return '<td>' + esc(ops[o][c] || '–') + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
      }
      body2 += '<p class="src">Predicted coverage from public data. <a href="' + esc((d.links && d.links.broadband) || '') + '">Official coverage checker</a></p>';
      h += sec('Broadband and mobile', d.broadband && d.broadband.house ? d.broadband.house.tier : 'coverage', body2);
    }
    var ct = d.location ? councilTaxCell(saved) : null, epc = d.epc && d.epc.latest, ins = d.insurance;
    if (ct || (epc && epc.costs && Object.keys(epc.costs).length) || ins) {
      var body3 = '<table class="t">';
      if (ct) body3 += '<tr><td>' + ct.label + '</td><td>' + ct.html + '</td></tr>';
      if (epc && epc.costs && Object.keys(epc.costs).length) {
        var tot = Object.keys(epc.costs).reduce(function (t, k) { return t + (epc.costs[k].current || 0); }, 0);
        body3 += '<tr><td>Energy</td><td>About ' + money(tot) + ' a year<div class="src">EPC estimate for heating, hot water and lighting at ' + esc(epc.date ? epc.date.slice(0, 4) : 'its') + ' prices' + (epc.fuel ? ' · ' + esc(epc.fuel) : '') + '</div></td></tr>';
      }
      if (ins) body3 += '<tr><td>Home insurance</td><td>No quote possible. UK average ' + money(ins.average.combined) + ' a year for buildings and contents<div class="src">' + esc(ins.average.source + ', ' + ins.average.period) + '</div></td></tr>';
      body3 += '</table>';
      if (ins && ins.factors.length) body3 += '<h3>What will affect the insurance price</h3><ul class="find">' + ins.factors.map(function (x) { return '<li><b>' + esc(x.factor) + '</b> (' + esc(x.effect.toLowerCase()) + '): ' + esc(x.detail) + '</li>'; }).join('') + '</ul>';
      h += sec('Running costs and insurance', ct && ct.short ? ct.short : 'costs', body3);
    }
    return h ? '<div class="card"><h2>The area and running costs</h2>' + h + '</div>' : '';
  }

  async function rewrite(saved) {
    if (!aiKey()) { openSettings(); toast('Add a free Google Gemini key first.'); return; }
    openForm(saved.input, saved.id);
    runCheck(true);
  }

  function confirmDelete(saved) {
    sheet('<h2 style="margin:0 0 6px">Delete this check?</h2><p class="muted small" style="margin:0">' + esc(saved.address) + '</p><div class="grid"><button class="btn" id="delNo">Keep</button><button class="btn danger" id="delYes">Delete</button></div>');
    $('#delNo').addEventListener('click', closeSheet);
    $('#delYes').addEventListener('click', function () {
      store.remove(saved.id);
      setIndex(index().filter(function (r) { return r.id !== saved.id; }));
      closeSheet();
      history = [];
      renderHome();
      show('home', true);
    });
  }

  /** A flood map picture (transparent PNG) on a light background with the house and the 50 m ring, as JPEG. */
  function floodJpeg(f) {
    return loadImage(f.image).then(function (im) {
      var n = 480, c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = n; c.height = n;
      g.fillStyle = '#EEF2F7'; g.fillRect(0, 0, n, n);
      g.imageSmoothingEnabled = false;
      g.drawImage(im, 0, 0, n, n);
      g.setLineDash([8, 6]); g.strokeStyle = '#333'; g.lineWidth = 2;
      g.beginPath(); g.arc(n / 2, n / 2, n / 6, 0, 2 * Math.PI); g.stroke();
      g.setLineDash([]); g.fillStyle = '#E0313B'; g.strokeStyle = '#fff'; g.lineWidth = 3;
      g.beginPath(); g.arc(n / 2, n / 2, 9, 0, 2 * Math.PI); g.fill(); g.stroke();
      return { label: f.source + ': ' + f.band, data: c.toDataURL('image/jpeg', 0.9) };
    }).catch(function () { return null; });
  }

  /**
   * The PDF. The screen is covered first ("Export in progress", over a still picture of it), so the
   * flood map moving and changing layers for its copies is not seen.
   */
  var exporting = false;
  async function savePdf(saved) {
    if (exporting) return;
    exporting = true;
    var covered = false;
    try { await call('freeze', { text: 'Export in progress…' }); covered = true; } catch (e) { /* not in the app */ }
    try { await buildPdf(saved); }
    finally {
      exporting = false;
      if (covered) call('unfreeze', {}).catch(function () {});
    }
  }

  async function buildPdf(saved) {
    var pics = picturesOf(saved), fl = saved.data && saved.data.flood;
    pics.flood = [];
    // the flood map: Google's map with the flood layer drawn on it by the app; a copy of the map on
    // screen only if Google's map picture is refused (Maps Static API not turned on for the key)
    var why = '';
    if (fl && !getPref('googleKey')) why = 'no Google Maps key in Settings';
    else if (fl) {
      try { await call('freeze', { text: 'Export in progress\nFlood map…' }); } catch (e) { /* not in the app */ }
      try { pics.flood = await googleFloodPics(saved); } catch (e) { why = e.message || String(e); pics.flood = []; }
      if (!pics.flood.length) { try { pics.flood = await liveFloodPics(saved); } catch (e) { pics.flood = []; } }
    }
    if (saved.data && saved.data.landfill && saved.data.landfill.length && getPref('googleKey')) {
      try { await call('freeze', { text: 'Export in progress\nLandfill map…' }); } catch (e) { /* not in the app */ }
      try { pics.landfill = await googleLandfillPic(saved); } catch (e) { pics.landfill = null; log('note: landfill map not drawn: ' + (e.message || e)); }
    }
    try { await call('freeze', { text: 'Export in progress\nWriting the PDF…' }); } catch (e) { /* not in the app */ }
    if (fl && !pics.flood.length) toast('The flood map could not be put on the Google map in the PDF (' + why + '). The PDF has the flood maps on their own.', 7000);
    if (!pics.flood.length && fl) pics.flood = (await Promise.all([fl.rivers, fl.surface].filter(function (f) { return f && f.image; }).map(floodJpeg))).filter(Boolean);
    var meta = {
      address: saved.address, date: niceDate(saved.created), model: saved.model ? 'AI' : '', pictures: pics,
      sources: [
        (saved.report ? 'Report written by AI from the data above. ' : '') + 'Screenshots supplied by the buyer: ' + KINDS.map(function (k) { return (saved.input.images[k] || []).length + ' ' + { photo: 'house photo', listing: 'listing', floorplan: 'floor plan', epc: 'EPC', other: 'other' }[k]; }).join(', ') + '.',
        Checks.licences(new Date(saved.created).getFullYear())
      ]
    };
    var b64;
    meta.advert = saved.input && saved.input.advert;
    meta.input = saved.input || {};
    try { b64 = HousePdf.housePdf(saved.report, meta, saved.data); } catch (e) { toast('Could not make the PDF: ' + e.message); return; }
    var name = 'House check ' + saved.address.replace(/[^A-Za-z0-9 ,-]/g, '').slice(0, 60) + ' ' + saved.created.slice(0, 10) + '.pdf';
    return call('savePdf', { name: name, data: b64 }).then(function (uri) {
      call('unfreeze', {}).catch(function () {});
      sheet('<h2 style="margin:0 0 6px">PDF saved</h2><p class="muted small" style="margin:0">In Downloads › My House Check</p><div class="grid"><button class="btn primary" id="pdfOpen">Open</button><button class="btn" id="pdfShare">Share</button></div>');
      $('#pdfOpen').addEventListener('click', function () { A.openFile(uri); closeSheet(); });
      $('#pdfShare').addEventListener('click', function () { A.shareFile(uri); closeSheet(); });
    }).catch(function (e) { toast('Could not save the PDF: ' + e.message); });
  }

  /* ------------------------------------------------------------------ settings */

  /** Google's new auth keys start with "AQ." (older standard keys with "AIza"). */
  function isGeminiKey(k) { return /^(AQ\.[0-9A-Za-z_.-]{20,}|AIza[0-9A-Za-z_-]{20,})$/.test(k); }
  window.__isGeminiKey = isGeminiKey;

  function renderModels() {
    var list = provider() === 'claude' ? AI.MODELS : AI.GEMINI_MODELS, cur = aiModel(), pref = provider() === 'claude' ? 'model' : 'geminiModel';
    $('#sModels').innerHTML = list.map(function (m) {
      return '<label class="radio"><input type="radio" name="model" value="' + m.id + '"' + (m.id === cur ? ' checked' : '') + '><span><b>' + esc(m.name) + '</b><br><span class="small muted">' + esc(m.note) + '</span></span></label>';
    }).join('');
    $$('#sModels input').forEach(function (r) { r.addEventListener('change', function () { setPref(pref, r.value); toast('Model: ' + modelName(r.value)); }); });
  }

  function renderProviders() {
    var cur = provider();
    var notes = { gemini: 'Free tier, for testing and the free version.', claude: 'Paid per report, for the paid version.' };
    $('#sProviders').innerHTML = Object.keys(AI.PROVIDERS).map(function (k) {
      return '<label class="radio"><input type="radio" name="provider" value="' + k + '"' + (k === cur ? ' checked' : '') + '><span><b>' + esc(AI.PROVIDERS[k]) + '</b><br><span class="small muted">' + notes[k] + '</span></span></label>';
    }).join('');
    $$('#sProviders input').forEach(function (r) {
      r.addEventListener('change', function () { setPref('provider', r.value); renderProviders(); renderModels(); toast('Reports will be written by ' + aiName() + '.'); });
    });
    $('#geminiCard').hidden = cur !== 'gemini';
    $('#claudeCard').hidden = cur !== 'claude';
  }

  function openSettings() {
    $('#sKey').value = getPref('apiKey');
    $('#sGemKey').value = getPref('geminiKey');
    $$('[data-show]').forEach(function (b) { $('#' + b.getAttribute('data-show')).type = 'password'; b.textContent = 'Show'; });
    $('#sBbKey').value = getPref('broadbandKey');
    $('#sMobKey').value = getPref('mobileKey');
    $('#sEpcKey').value = getPref('epcKey');
    $('#sGoogleKey').value = getPref('googleKey');
    renderProviders();
    renderModels();
    var v = ''; try { v = A && A.version ? A.version() : 'browser'; } catch (e) { v = '?'; }
    $('#sVersion').textContent = 'Version ' + v + (A && A.isStore && A.isStore() ? '' : ' (test version, updates from GitHub)');
    $('#sUpdate').hidden = !!(A && A.isStore && A.isStore());
    show('settings');
  }
  $('#openSettings').addEventListener('click', openSettings);
  $$('[data-show]').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = $('#' + b.getAttribute('data-show'));
      k.type = k.type === 'password' ? 'text' : 'password';
      b.textContent = k.type === 'password' ? 'Show' : 'Hide';
    });
  });
  $('#sKeySave').addEventListener('click', function () {
    var k = $('#sKey').value.trim();
    if (k && !/^sk-ant-/.test(k)) { toast('That does not look like a Claude key (they start with sk-ant-).'); return; }
    setPref('apiKey', k);
    toast(k ? 'Claude key saved.' : 'Key removed.');
  });
  $('#sKeyClear').addEventListener('click', function () { $('#sKey').value = ''; setPref('apiKey', ''); toast('Key removed.'); });
  $('#sGemSave').addEventListener('click', function () {
    var k = $('#sGemKey').value.trim();
    if (k && !isGeminiKey(k)) { toast('That does not look like a Gemini key (they start with AQ. or AIza).'); return; }
    setPref('geminiKey', k);
    toast(k ? 'Gemini key saved.' : 'Key removed.');
  });
  $('#sGemClear').addEventListener('click', function () { $('#sGemKey').value = ''; setPref('geminiKey', ''); toast('Key removed.'); });
  $('#sOfcomSave').addEventListener('click', function () {
    setPref('broadbandKey', $('#sBbKey').value.trim()); setPref('mobileKey', $('#sMobKey').value.trim());
    toast('Ofcom keys saved.');
  });
  $('#sOfcomClear').addEventListener('click', function () { $('#sBbKey').value = ''; $('#sMobKey').value = ''; setPref('broadbandKey', ''); setPref('mobileKey', ''); toast('Keys removed.'); });
  $('#sGoogleSave').addEventListener('click', function () {
    var k = $('#sGoogleKey').value.trim();
    if (k && !/^(AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_.-]{20,})$/.test(k)) { toast('That does not look like a Google key (they start with AIza).'); return; }
    setPref('googleKey', k);
    toast(k ? 'Google Maps key saved.' : 'Key removed.');
  });
  $('#sGoogleClear').addEventListener('click', function () { $('#sGoogleKey').value = ''; setPref('googleKey', ''); toast('Key removed.'); });
  $('#sEpcSave').addEventListener('click', function () {
    var k = $('#sEpcKey').value.trim().replace(/^Bearer\s+/i, '');
    if (k && (k.length < 16 || /\s/.test(k))) { toast('That does not look like an EPC key.'); return; }
    setPref('epcKey', k);
    toast(k ? 'EPC key saved: the next check will look up the certificate.' : 'Key removed.');
  });
  $('#sEpcClear').addEventListener('click', function () { $('#sEpcKey').value = ''; setPref('epcKey', ''); toast('Key removed.'); });
  $('#sUpdate').addEventListener('click', function () { if (A && A.checkUpdate) A.checkUpdate(); });

  /* ------------------------------------------------------------------ start */

  $('#newCheck').addEventListener('click', function () { openForm(null); });
  $('#welcomeGo').addEventListener('click', function () { setPref('welcomed', '1'); renderHome(); show('home', true); });

  renderHome();
  show(getPref('welcomed') ? 'home' : 'welcome', true);
  setTimeout(takeShared, 300);

  /* A tapped "Report ready" notification opens that report. */
  window.__openReady = function () {
    var id = '';
    try { id = A && A.takeOpenReport ? A.takeOpenReport() : ''; } catch (e) { id = ''; }
    if (!id || running) return;
    if (current && current.id === id && $('#report').classList.contains('on')) return;
    history = ['home'];
    openReport(id);
  };
  setTimeout(window.__openReady, 350);

  window.__houseApp = { openForm: openForm, openReport: openReport, renderReport: renderReport, runCheck: runCheck, show: show, input: function () { return input; } };
})();
