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
  function say(msg) { if (A && A.say) A.say(msg); else toast(msg, 5000); }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="https://"]');
    if (!a) return;
    if (a.hasAttribute('data-browse')) { e.preventDefault(); browse(a.href); return; }
    if (A && A.open) { e.preventDefault(); openLink(a.href); }
  });

  /* "Add the key" links in a report: Settings, at that key */
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('.toSettings2');
    if (!a) return;
    e.preventDefault();
    openSettings();
    setTimeout(function () { var k = $('#sBbKey'); if (k) k.scrollIntoView({ block: 'center' }); }, 150);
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
  function aiModel() { return provider() === 'claude' ? (getPref('model') || AI.DEFAULT_MODEL) : (getPref('geminiModel') || AI.DEFAULT_GEMINI); }
  function aiName() { return provider() === 'claude' ? 'Claude' : 'Gemini'; }
  /** A short tag for a key (to remember something about it without keeping the key twice). */
  function keyTag(k) { k = String(k || ''); var h = 0; for (var i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0; return k ? k.length + ':' + h : ''; }

  /** The free web search key, plus the AI that reads its results (or searches itself when there is no search key). */
  function advertSearchOpts() {
    var t = getPref('searchKey'), g = getPref('geminiKey'), c = getPref('apiKey'), o = t ? { searchKey: t } : {};
    if (g) Object.assign(o, { geminiKey: g, geminiModel: getPref('geminiModel') || AI.DEFAULT_GEMINI });
    else if (c && provider() === 'claude') Object.assign(o, { claudeKey: c, claudeModel: 'claude-haiku-5-5' });
    return o.searchKey || o.geminiKey || o.claudeKey ? o : null;
  }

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
    setTimeout(showConfirmed, 0);
    $('#formMsg').innerHTML = '';
    $('#runNote').textContent = !aiKey() ? 'No ' + aiName() + ' key yet: the app will collect the data only. Add a key in Settings for the pros and cons.'
      : provider() === 'claude' ? 'Takes two to four minutes. Each report uses your Claude credit.' : 'Takes two to four minutes. Free with Google Gemini (a limited number of reports a day).';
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
    var nb = $('#fBand').value;
    if (nb !== (input.councilBand || '')) { input.councilBandFrom = ''; input.councilBandAddress = ''; }   // chosen by hand
    input.councilBand = nb;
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
    if (kind === 'photo') input.images.photo = [{ data: dataUrl }];
    else input.images[kind].push({ data: dataUrl });
    renderThumbs();
  };
  window.__browserClosed = function () {
    var id = pendingRewrite, again = pendingRender; pendingRewrite = null; pendingRender = null; browseFor = null;
    if (!id && again) { var s0 = store.load(again); if (s0) renderReport(s0); return; }
    if (!id) { if (input) renderThumbs(); return; }
    var saved = store.load(id);
    if (!saved) return;
    renderReport(saved);
    sheet('<h2 style="margin:0 0 6px">Rewrite the report with the advert?</h2><p class="muted small" style="margin:0">The photos, floor plan, price and description are now in this check. ' + esc(aiName()) + ' rewrites the report with them, in the background.</p><div class="grid"><button class="btn" id="rwLater">Later</button><button class="btn primary" id="rwNow">Rewrite now</button></div>');
    $('#rwLater').addEventListener('click', closeSheet);
    $('#rwNow').addEventListener('click', function () { closeSheet(); retryReport(saved); });
  };
  ['#fNumber', '#fPostcode'].forEach(function (sel) { $(sel).addEventListener('input', function () { $('#formMsg').innerHTML = ''; showConfirmed(); }); });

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
      if (pickKind === 'photo') input.images.photo = list.slice(0, 1).map(function (d) { return { data: d }; });   // one photo only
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
  function shrink(dataUrl, maxSide) {
    return loadImage(dataUrl).then(function (im) {
      var k = Math.min(1, (maxSide || 1800) / Math.max(im.naturalWidth, im.naturalHeight));
      var c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      var g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(im, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', maxSide > 1800 ? 0.92 : 0.86);
    });
  }
  /**
   * For Claude: tall phone screenshots are cut into overlapping pieces so the text stays readable
   * (the API scales big pictures down). Each piece at most 1200 px wide.
   */
  function piecesForAI(dataUrl, kind) {
    // floor plans and EPCs carry small print (room sizes, ratings): they go at full size, cut only when very tall
    var sharp = kind === 'floorplan' || kind === 'epc';
    return loadImage(dataUrl).then(function (im) {
      var w = im.naturalWidth, h = im.naturalHeight, out = [];
      var pieceH = Math.round(w * (sharp ? 1.6 : 1.25)), overlap = Math.round(w * 0.08);
      var starts = [0];
      if (h > w * (sharp ? 2.2 : 1.6)) { while (starts[starts.length - 1] + pieceH < h) starts.push(Math.min(h - pieceH, starts[starts.length - 1] + pieceH - overlap)); }
      else pieceH = h;
      starts.forEach(function (y0) {
        var k = Math.min(1, (sharp ? 2000 : 1200) / w), c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(pieceH * k);
        c.getContext('2d').drawImage(im, 0, y0, w, pieceH, 0, 0, c.width, c.height);
        out.push(c.toDataURL('image/jpeg', sharp ? 0.92 : 0.86));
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
    if (url) { input.link = url; browse(url); }
    if (!imgs.length) { if (!url) toast('Only links and screenshots can be shared into the app.'); return; }
    sheet('<h2 style="margin:0">' + imgs.length + ' screenshot' + (imgs.length > 1 ? 's' : '') + ' received</h2><p class="muted small" style="margin:6px 0 0">What do they show?</p>' +
      '<div class="grid">' + KINDS.map(function (k) { return '<button class="btn" data-kind="' + k + '">' + KIND_NAME[k] + '</button>'; }).join('') + '</div>');
    $$('#sheetIn [data-kind]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-kind');
        if (k === 'photo') input.images.photo = [{ data: imgs[0] }];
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
    advert: 'The advert', agent: 'The estate agent\'s advert (photos, floor plan)', planning: 'Planning applications', designations: 'Designations',
    flood: 'Flood risk', landfill: 'Historic landfill', crime: 'Crime', schools: 'Schools', counciltax: 'Council tax', ai: 'Writing the report'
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
    // the address the buyer confirmed before the check
    if (inp.confirmed && inp.confirmed.address) return inp.confirmed.address;
    // the address as HM Land Registry records it, when the house has sold since 1995
    if (data && data.address && data.address.line1) return [data.address.line1, data.address.town, Checks.normPostcode(inp.postcode)].filter(Boolean).join(', ');
    var h = inp.house;
    var first = [h.name, [h.number, h.street].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    var place = data && data.location ? (data.location.parish || data.location.district || '') : '';
    return [first || 'House', place, Checks.normPostcode(inp.postcode)].filter(Boolean).join(', ');
  }

  /* ------------------------------------------------------------------ the full address, confirmed before the checks */

  function confirmKey() { return String($('#fNumber').value || '').trim().toUpperCase().replace(/\s+/g, ' ') + '|' + Checks.normPostcode(input.postcode); }

  async function confirmAddress(ck) {
    var typed = String($('#fNumber').value || '').trim();
    sheet('<h2 style="margin:0 0 6px">Finding the address…</h2><p class="muted small" style="margin:0">Looking up ' + esc(typed) + ', ' + esc(Checks.normPostcode(input.postcode)) + ' on public records.</p>');
    var r;
    try { r = await Checks.findAddresses(net, input.postcode, typed, { epcKey: getPref('epcKey') }); }
    catch (e) { closeSheet(); $('#formMsg').innerHTML = '<div class="err">' + esc(e.message || e) + '</div>'; return; }
    var list = r.matches.length ? r.matches : r.all, pc = r.postcode;
    var intro = r.matches.length === 1 ? 'Found on public records:' : r.matches.length ? r.matches.length + ' homes match "' + typed + '". Pick the right one:' :
      r.all.length ? 'No address on public records matches "' + typed + '" in ' + pc + '. If the house is below, pick it:' :
      'No addresses on public records for ' + pc + ' (new homes are often missing). The check can still run with what you typed.';
    var html = '<h2 style="margin:0 0 6px">Is this the house?</h2><p class="muted small" style="margin:0 0 8px">' + esc(intro) + '</p>' +
      (list.length ? '<div class="addr-list">' + list.map(function (x, i) {
        return '<label class="addr"><input type="radio" name="addrPick" value="' + i + '"' + (list.length === 1 ? ' checked' : '') + '><span><b>' + esc(x.address) + '</b>, ' + esc(pc) + '<span class="src"> · ' + esc(x.from.join(' and ')) + '</span></span></label>';
      }).join('') + '</div>' : '') +
      '<div class="grid" style="margin-top:12px"><button class="btn" id="addrNone">' + (list.length ? 'Not listed: use what I typed' : 'Run with what I typed') + '</button>' +
      (list.length ? '<button class="btn primary" id="addrOk">Confirm and check</button>' : '<button class="btn" id="addrBack">Change the address</button>') + '</div>';
    sheet(html);
    var ok = $('#addrOk');
    if (ok) ok.addEventListener('click', function () {
      var sel = document.querySelector('input[name="addrPick"]:checked');
      if (!sel) { toast('Tap the house in the list first.'); return; }
      var x = list[+sel.value];
      input.confirmed = { key: ck, address: x.address + ', ' + pc, house: { flat: x.flat || '', number: x.number || '', name: x.name || '', street: x.street || '' }, from: x.from, at: new Date().toISOString() };
      closeSheet();
      showConfirmed();
      runCheck();
    });
    $('#addrNone').addEventListener('click', function () {
      input.confirmed = { key: ck, address: '', house: Checks.parseHouse(typed), unlisted: true, at: new Date().toISOString() };
      closeSheet();
      showConfirmed();
      runCheck();
    });
    var back = $('#addrBack'); if (back) back.addEventListener('click', function () { closeSheet(); $('#fNumber').focus(); });
  }

  /** Under the form: the address the check will use. */
  function showConfirmed() {
    var el = $('#fConfirmed');
    if (!el || !input) return;
    var c = input.confirmed, ok = c && c.key === confirmKey();
    el.innerHTML = ok ? (c.address ? '✓ ' + esc(c.address) : 'Not on public records: the check uses what you typed.') : '';
    el.hidden = !ok;
  }

  async function runCheck() {
    readForm();
    var msg = $('#formMsg');
    if (!Checks.normPostcode(input.postcode)) { msg.innerHTML = '<div class="err">Enter a full postcode, like SW1A 1AA.</div>'; return; }
    if (!input.house.number && !input.house.name) { msg.innerHTML = '<div class="err">Enter the house number or its name.</div>'; return; }
    msg.innerHTML = '';
    // the buyer confirms the full address first (once for this number and postcode)
    var ck = confirmKey();
    if (!input.confirmed || input.confirmed.key !== ck) { confirmAddress(ck); return; }
    input.house = Object.assign({}, input.house, input.confirmed.house);
    var key = aiKey();
    var epcKey = getPref('epcKey');
    var searchOpts = advertSearchOpts(), bbKey = getPref('broadbandKey'), mobKey = getPref('mobileKey');
    $('#steps').innerHTML = Object.keys(STEP_LABELS).filter(function (k) {
      return (k !== 'ai' || key) && (k !== 'epc' || epcKey) && (k !== 'advert' && k !== 'agent' || searchOpts) && (k !== 'mobile' || mobKey);
    }).map(function (k) {
      return '<li id="st-' + k + '"><span class="ic"></span><div><div class="lbl">' + STEP_LABELS[k] + '</div><div class="txt"></div></div></li>';
    }).join('');
    $('#runAddr').textContent = addressOf(input);
    $('#runMsg').innerHTML = '';
    $('#runDone').hidden = true;
    show('run');
    running = true;
    LOG = [];
    log('My House Check ' + (A && A.version ? A.version() : '') + ' · check of number/name "' + (input.house.number || input.house.name) + '", postcode ' + Checks.normPostcode(input.postcode) +
      ' · AI ' + (key ? aiName() + ' ' + aiModel() : 'none') + ' · keys: search ' + (getPref('searchKey') ? 'yes' : 'no') + ', EPC ' + (epcKey ? 'yes' : 'no') + ', Ofcom ' + (bbKey ? 'yes' : 'no') + '/' + (mobKey ? 'yes' : 'no') + ', Maps ' + (getPref('googleKey') ? 'yes' : 'no'));
    $('#runLog').hidden = false;
    var data = null, result = null, aiError = '';
    // Progress: the data checks take the first 38% (40% before the AI), the AI the rest
    var dataEnd = key ? 38 : 100, pct = 0, lastSent = -1, lastTime = 0, label = 'Starting…';
    var WEIGHT = { postcode: 2, sales: 7, epc: 10, broadband: 11, mobile: 12, advert: 16, planning: 23, designations: 26, flood: 31, landfill: 32, crime: 35, schools: 37, counciltax: 38 };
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
    function onStep(id, state, text) {
      setStep(id, state, text);
      if (state === 'run') setPct(pct, (STEP_LABELS[id] || '') + '…');
      else if (WEIGHT[id]) setPct(WEIGHT[id] * dataEnd / 38);
    }
    try {
      var findAdvert = null;
      if (searchOpts) findAdvert = function (d) {
        var addr = addressOf(input, d);
        // a search from the last few days for the same address is reused
        var old = input.advertSearch;
        if (old && old.address === addr && Date.now() - Date.parse(old.checkedAt) < 3 * 864e5) return Promise.resolve(old);
        // Google's own search refused this key lately: not asked again for a week
        var refused = null; try { refused = JSON.parse(getPref('groundingRefused') || 'null'); } catch (x) { refused = null; }
        var opts2 = Object.assign({}, searchOpts, { skipGrounding: !!(refused && refused.key === keyTag(searchOpts.geminiKey) && Date.now() - refused.at < 7 * 864e5) });
        return AI.findAdvert(net, opts2, { address: addr, nation: d.nation, street: (d.house && d.house.street) || '', postcode: d.postcode || input.postcode })
          .then(function (a) { input.advertSearch = a; return a; }, function (e) {
            if (e && e.needsKey && !opts2.skipGrounding && searchOpts.geminiKey) setPref('groundingRefused', JSON.stringify({ key: keyTag(searchOpts.geminiKey), at: Date.now() }));
            throw e;
          });
      };
      data = await Checks.runAll({ house: input.house, postcode: input.postcode, councilBand: input.councilBand, advert: input.advert }, { net: net, readPixels: readPixels, onStep: onStep, epcKey: epcKey, findAdvert: findAdvert, broadbandKey: bbKey, mobileKey: mobKey });
      (data.diag || []).forEach(function (d) { log('note: ' + d); });
      if (!data.location) throw new Error((data.steps.postcode && data.steps.postcode.text) || 'The postcode could not be found.');
      if (searchOpts && data.advert) {
        setStep('agent', 'run', 'Reading the estate agent\'s page…');
        try { var got = await agentAdvert(data.advert, input); setStep('agent', 'ok', got); data.steps.agent = { state: 'ok', text: got }; }
        catch (e) { var why = String(e.message || e); setStep('agent', 'fail', why); data.steps.agent = { state: 'fail', text: why }; }
      }
      if (data.councilTax) {
        // the band may have come from the estate agent's page just read
        var ctv = Checks.councilTaxView(data, input), ctt = Checks.councilTaxLines(ctv);
        var ctText = data.councilTax.council + ' ' + data.councilTax.year + ': ' + (ctv.band ? ctt.value + ' (band from ' + ctv.from + ')' : 'band not found yet: "Find the official band" in the report');
        setStep('counciltax', 'ok', ctText); data.steps.counciltax = { state: 'ok', text: ctText };
      }
      if (key) {
        try { result = await writeAiReport(data, input, setPct); noteBandSeen(result && result.report, input); }
        catch (e) { aiError = String(e.message || e); }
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
  $('#runCheck').addEventListener('click', runCheck);
  $('#runCheck2').addEventListener('click', runCheck);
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
        'The checks are saved. ' + (aiKey() ? 'Tap "Write the report" to try the AI again: the checks are not run again.' + (/429|quota|limit/i.test(saved.aiError || '') ? ' The AI\'s free allowance may be used up for today: try later, or pick another model in Settings.' : '') : 'Add a free Google Gemini key in Settings, then tap "Write the report".') + '</div>';
      html += '<div class="grid"><button class="btn primary" id="writeNow">Write the report</button><button class="btn" id="writeModel">AI model…</button></div><div style="height:12px"></div>';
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
        html += '<div class="card"><h2>Key facts</h2><div class="facts">' + list(r.key_facts, function (f) {
          return '<div class="fact"><div class="l">' + esc(f.label) + '</div><div class="v">' + esc(f.value) + '</div>' + (f.source ? '<div class="src">' + esc(f.source) + '</div>' : '') + '</div>';
        }) + '</div></div>';
      }
      if (r.price_history.length) {
        html += '<div class="card"><h2>Price history</h2><ul class="tl">' + list(r.price_history, function (h) {
          return '<li><div class="d">' + esc(h.date) + (h.source ? ' · ' + esc(h.source) : '') + '</div><div><b>' + esc(h.price || '') + '</b> ' + esc(h.event) + '</div></li>';
        }) + '</ul></div>';
      }
      html += restrictionsCard(r, d);
      html += list(r.sections, function (s) {
        var rooms = s.title === 'Layout and floor plan' && r.rooms.length ? '<table class="t" style="margin-top:8px"><tr><th>Room</th><th>Size</th><th class="n">m²</th></tr>' + list(r.rooms, function (x) {
          return '<tr><td>' + esc(x.room) + (x.note ? '<div class="src">' + esc(x.note) + '</div>' : '') + '</td><td>' + esc(x.size || '') + '</td><td class="n">' + (x.area_m2 != null ? esc(x.area_m2) : '') + '</td></tr>';
        }) + '</table>' : '';
        var fpc = s.title === 'Layout and floor plan' && r.floor_plan_check, fpRows = fpc ? [['Floor plan total', fpc.plan_total], ['EPC floor area', fpc.epc_total], ['Bedrooms', fpc.bedrooms], ['Bathrooms', fpc.bathrooms], ['Reception rooms', fpc.receptions], ['Difference', fpc.difference]].filter(function (x) { return x[1]; }) : [];
        if (fpRows.length) rooms += '<h3>Floor plan against the EPC</h3><table class="t">' + fpRows.map(function (x) { return '<tr><td>' + x[0] + '</td><td>' + esc(x[1]) + '</td></tr>'; }).join('') + '</table>';
        return '<details class="sec"><summary><span class="ttl">' + esc(s.title) + '</span><span class="chip ' + chipClass(s.rating) + '">' + esc(s.rating) + '</span></summary><div class="body"><p>' + esc(s.summary) + '</p>' +
          (s.findings.length ? '<ul class="find">' + list(s.findings, function (f) { return '<li>' + esc(f.text) + (f.source ? ' <span class="src">(' + esc(f.source) + ')</span>' : '') + '</li>'; }) + '</ul>' : '') + rooms +
          (s.title === 'Layout and floor plan' ? shotsHtml(pics.floorplan, 'Floor plan') : s.title === 'Energy and construction' ? shotsHtml(pics.epc, 'EPC') : '') + '</div></details>';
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

    var w = $('#writeNow'); if (w) w.addEventListener('click', function () { retryReport(saved); });
    var wm = $('#writeModel'); if (wm) wm.addEventListener('click', function () { openSettings(); });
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
    return '<div class="links"><a href="' + esc(Checks.googleSearch(address)) + '" data-browse>Search Google for the advert</a><a href="' + esc(L.rightmoveSold) + '" data-browse>Rightmove sold prices</a><a href="' + esc(L.zoopla) + '" data-browse>Zoopla</a><a href="' + esc(L.onthemarket) + '" data-browse>OnTheMarket</a></div>';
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
      (v.official ? '' : '<button class="btn small band-lookup" data-url="' + esc(v.lookup) + '" style="margin-top:6px">Find the official band</button>');
    return { label: t.label, html: html, short: t.short };
  }

  function advertCard(saved) {
    var d = saved.data || {}, a = d.advert, adv = saved.input && saved.input.advert;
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
    } else if (!getPref('searchKey')) {
      h += '<div class="warn" style="margin:8px 0">The advert was not searched: the check needs the free web search key (1,000 searches a month, no card). <a href="#" id="toSearchKey">Add it in Settings</a>, then run the check again.</div>';
    }
    if (!adv) h += '<div class="hint" style="margin-top:10px">In the advert, tap <b>Take photos, floor plan and price from this advert</b> at the bottom. They are added to this check and the report is rewritten with them.</div>';
    h += searchLinks(saved.address, (saved.input && saved.input.postcode) || d.postcode || '');
    return h + '</div>';
  }
  function wireAdvertCard(saved) {
    $$('#advertCard [data-open-advert]').forEach(function (b) { b.addEventListener('click', function () { browse(b.getAttribute('data-open-advert'), saved.id); }); });
    $$('#advertCard [data-browse]').forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); browse(b.getAttribute('href'), saved.id); }, true); });
    var tk = $('#toSearchKey');
    if (tk) tk.addEventListener('click', function (e) { e.preventDefault(); openSettings(); setTimeout(function () { var k = $('#sSearchKey'); if (k) { k.scrollIntoView({ block: 'center' }); k.focus(); } }, 150); });
    var a = saved.data && saved.data.advert;
    if (a && a.searchHtml) showSearchChips($('#advertCard .gchips'), a.searchHtml);
  }

  /** Downloads a picture from the advert as a JPEG data URL (at most 1800 px). */
  async function fetchPicture(url, referer, maxSide) {
    var res = await net({ url: url.replace(/^http:/, 'https:'), binary: true, timeout: 40, headers: { Referer: referer } });
    if (res.status !== 200 || !res.base64) throw new Error('picture ' + res.status);
    var type = String(res.type || 'image/jpeg').split(';')[0];
    if (!/^image\//.test(type)) type = 'image/jpeg';
    return shrink('data:' + type + ';base64,' + res.base64, maxSide);
  }

  /** Adds what advert-reader.js read (photos, floor plans, price, description) to a check's input. */
  async function addAdvertPictures(a, inp, auto) {
    KINDS.forEach(function (k) { inp.images[k] = inp.images[k] || []; });
    var site = a.site || 'advert';
    var photos = [], plans = [];
    for (var i = 0; i < a.photos.length && photos.length < 5; i++) { try { photos.push(await fetchPicture(a.photos[i], a.url)); } catch (e) { /* skip */ } }
    for (var j = 0; j < a.plans.length && plans.length < 3; j++) { try { plans.push(await fetchPicture(a.plans[j], a.url, 2600)); } catch (e) { /* skip */ } }
    // replace anything taken from an earlier advert, keep the buyer's own screenshots
    ['photo', 'listing', 'floorplan'].forEach(function (k) { inp.images[k] = inp.images[k].filter(function (x) { return !x.fromAdvert; }); });
    if (photos.length) inp.images.photo = [{ data: photos[0], fromAdvert: true }];
    photos.slice(1).forEach(function (p) { inp.images.listing.push({ data: p, fromAdvert: true }); });
    plans.forEach(function (p) { inp.images.floorplan.push({ data: p, fromAdvert: true }); });
    inp.advert = { url: a.url, site: site, title: a.title, price: a.price, text: a.text, photos: photos.length, plans: plans.length, takenAt: new Date().toISOString(), auto: !!auto };
    if (!inp.link) inp.link = a.url;
    return [a.price && 'price ' + a.price, photos.length ? photos.length + ' photo' + (photos.length > 1 ? 's' : '') : 'no photos', plans.length ? plans.length + ' floor plan' + (plans.length > 1 ? 's' : '') : 'no floor plan'].filter(Boolean).join(', ');
  }

  /** What advert-reader.js read from the advert the buyer opened: the pictures are downloaded and added. */
  window.__advert = async function (json) {
    var a; try { a = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { say('The advert could not be read.'); return; }
    var target = browseFor ? store.load(browseFor) : null;
    var inp = target ? target.input : input;
    if (!inp) return;
    say('Getting the pictures from ' + (a.site || 'the advert') + '…');
    var got = await addAdvertPictures(a, inp, false);
    say('Added from the advert: ' + got + (/no floor plan/.test(got) ? ' (open the floor plan and tap Floor plan below)' : '') + '. Tap Done when finished.');
    if (target) {
      store.save(target.id, target);
      pendingRewrite = target.id;
    } else renderThumbs();
  };
  var pendingRewrite = null, pendingRender = null;

  /**
   * The page the buyer is looking at in the app's browser, read by the app itself when they tap the
   * button (one request for that page, as their own view: no script runs in the website).
   */
  window.__readPage = async function (kind, url, html) {
    var target = browseFor ? store.load(browseFor) : null;
    var inp = target ? target.input : input;
    if (!inp) return;
    try {
      // the app's browser hands over the page as it fetched it; otherwise the app asks for it once
      if (!html) {
        var res = await net({ url: url, timeout: 40 });
        if (res.status !== 200 || !res.body) throw new Error('the page did not open (' + res.status + ')');
        html = res.body;
      }
      var doc = new DOMParser().parseFromString(html, 'text/html');
      if (kind === 'band') {
        var b = Checks.bandFromPage(doc);
        if (!b) { say('No band on this page: open the house in the list of addresses, then tap the button again.'); return; }
        // a house in another postcode is not taken (the buyer opened the wrong one)
        var pc = /\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\s*$/i.exec(b.address || '');
        if (pc && inp.postcode && Checks.normPostcode(pc[1]) !== Checks.normPostcode(inp.postcode)) {
          say('This page is for ' + b.address + ', not ' + Checks.normPostcode(inp.postcode) + '. Open the right house in the list, then tap the button again.');
          return;
        }
        if (b.band) {
          inp.councilBand = b.band; inp.councilBandFrom = 'the official register'; inp.councilBandAddress = b.address || ''; inp.councilBandAt = new Date().toISOString();
          say('Council tax band ' + b.band + (b.address ? ' for ' + b.address : '') + ', from the official register. Tap Done to go back.');
        } else {
          inp.niRates = { annual: b.rates, capitalValue: b.capitalValue, from: 'the official register', address: b.address || '' };
          say('Rates of about £' + Math.round(b.rates).toLocaleString('en-GB') + ' a year, from the official valuation search. Tap Done to go back.');
        }
        if (target) { store.save(target.id, target); pendingRender = target.id; }
        else { if (b.band) $('#fBand').value = b.band; renderThumbs(); }
        return;
      }
      var a = window.readAdvertPage(doc, url, null);
      if (!a.photos.length && !a.plans.length && !a.price) { say('Nothing could be read from this page. Use the buttons below to keep what is on screen.'); return; }
      await window.__advert(a);
    } catch (e) { say('This page could not be read (' + (e.message || e) + '). Use the buttons below to keep what is on screen.'); }
  };

  /* "Find the official band": the official register in the app's browser, for this check */
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('.band-lookup');
    if (!b) return;
    ev.preventDefault();
    browse(b.getAttribute('data-url'), current && $('#report').classList.contains('on') ? current.id : null);
  });

  /**
   * The estate agent's own advert, found by the web search, is read during the check: one page,
   * then its pictures. Rightmove, Zoopla and the other portals are never opened by the app.
   */
  async function agentAdvert(search, inp) {
    if (inp.advert && !inp.advert.auto) return 'Already taken from the advert you opened';
    // only an advert the search names as this house's listing, on a site that is not a portal
    var pages = (search.listings || []).filter(function (l) { return l.url && !AI.siteOf(l.url); }).map(function (l) { return l.url; });
    if (!pages.length) return 'Not on an estate agent\'s own site in the search (Rightmove and Zoopla need your tap: see the report)';
    var res = await net({ url: pages[0], timeout: 40 });
    if (res.status !== 200 || !res.body) throw new Error('the agent\'s page did not open (' + res.status + ')');
    var doc = new DOMParser().parseFromString(res.body, 'text/html');
    var a = window.readAdvertPage(doc, pages[0], null);
    if (!a.photos.length && !a.plans.length && !a.price) return 'Nothing could be read from ' + a.site;
    return 'From ' + a.site + ': ' + await addAdvertPictures(a, inp, true);
  }

  /** On the form: search for the advert straight away, so its photos can be taken before the check. */
  async function findAdvertNow() {
    readForm();
    var out = $('#advertFound'), opts = advertSearchOpts();
    if (!opts) { out.innerHTML = '<div class="warn" style="margin:8px 0 0">Add a free web search key or a Gemini key in Settings first.</div>'; return; }
    if (!Checks.normPostcode(input.postcode) || (!input.house.number && !input.house.name)) { out.innerHTML = '<div class="err" style="margin:8px 0 0">Enter the house number or name and the postcode first.</div>'; return; }
    var btn = $('#findAdvert'); btn.disabled = true; btn.textContent = 'Searching the web…';
    try {
      var loc = null; try { loc = await Checks.lookupPostcode(net, input.postcode); } catch (e) { /* the address is still usable */ }
      var addr = addressOf(input, loc ? { location: loc } : null);
      var a = await AI.findAdvert(net, opts, { address: addr, nation: loc ? Checks.nationOf(loc) : '', street: input.house.street || '', postcode: input.postcode });
      input.advertSearch = a;
      out.innerHTML = (a.listings.length ? listingRows(a, false) : '<div class="small muted" style="margin:8px 0">No advert found for this house' + (a.notes ? ': ' + esc(a.notes) : '.') + '</div>') + otherPages(a) + '<div class="gchips"></div>';
      showSearchChips($('#advertFound .gchips'), a.searchHtml);
      $$('#advertFound [data-open-advert]').forEach(function (b) { b.addEventListener('click', function () { browse(b.getAttribute('data-open-advert')); }); });
      var first = a.listings.filter(function (l) { return l.url; })[0];
      if (first && !input.link) input.link = first.url;
    } catch (e) {
      out.innerHTML = '<div class="err" style="margin:8px 0 0">' + esc(e.message || e) + '</div>';
    } finally { btn.disabled = false; btn.textContent = 'Find the advert'; }
  }
  $('#findAdvert').addEventListener('click', findAdvertNow);

  /* ------------------------------------------------------------------ flood map on Google Maps */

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
      map.setCenter({ lat: d.location.lat, lng: d.location.lng });
      map.setZoom(17);
      liveMap.show(srcs[i][0]);
      $$('.seg [data-fm]').forEach(function (x) { x.classList.toggle('on', x.getAttribute('data-fm') === srcs[i][0]); });
      el.scrollIntoView({ block: 'center' });
      await new Promise(function (r) { google.maps.event.addListenerOnce(map, 'idle', r); setTimeout(r, 4000); });
      var rc0 = el.getBoundingClientRect();
      exportCover('Export in progress\nCopying flood map ' + (i + 1) + ' of ' + srcs.length + '…', rc0);
      await wait(2500);   // the flood layer's own tiles come after the map's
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
      try {
        var ov = await net({ url: Checks.wmsBox(src, box, w * 2, h * 2), binary: true });
        if (ov.status === 200 && ov.base64) { g.globalAlpha = 0.72; g.drawImage(await loadImage('data:image/png;base64,' + ov.base64), 0, 0, c.width, c.height); g.globalAlpha = 1; }
      } catch (e) { /* the base map with the house is still useful */ }
      var cx = c.width / 2, cy = c.height / 2;
      g.lineWidth = 3; g.strokeStyle = '#FFFFFF'; g.beginPath(); g.arc(cx, cy, 50 / mPerPx, 0, 2 * Math.PI); g.stroke();
      g.strokeStyle = '#FACC15'; g.lineWidth = 2.5; g.beginPath(); g.arc(cx, cy, 150 / mPerPx, 0, 2 * Math.PI); g.stroke();
      g.fillStyle = '#E0313B'; g.strokeStyle = '#FFFFFF'; g.lineWidth = 4; g.beginPath(); g.arc(cx, cy, 11, 0, 2 * Math.PI); g.fill(); g.stroke();
      out.push({ wide: true, label: f.source + ': ' + f.band + ' at the house; nearest mapped flood area ' + (f.map && f.map.nearestM != null ? f.map.nearestM + ' m' : 'not within 150 m') + '. White ring 50 m, yellow ring 150 m.', data: c.toDataURL('image/jpeg', 0.88) });
    }
    return out;
  }

  /** The buyer's photo, floor plan and EPC screenshots of a saved check, as data addresses. */
  function picturesOf(saved) {
    var im = (saved.input && saved.input.images) || {}, get = function (k) { return (im[k] || []).map(function (x) { return x.data || x; }).filter(Boolean); };
    return { photo: get('photo').slice(0, 1), floorplan: get('floorplan'), epc: get('epc') };
  }
  $('#viewer').addEventListener('click', function () { $('#viewer').classList.remove('on'); });

  /* What the app found, so every point can be checked against its source */
  function dataSection(d) {
    var h = '<details class="sec"><summary><span class="ttl">What the app found</span><span class="chip Notchecked">data</span></summary><div class="body">';
    var steps = d.steps || {};
    h += '<table class="t">' + Object.keys(STEP_LABELS).filter(function (k) { return steps[k]; }).map(function (k) {
      return '<tr><td>' + STEP_LABELS[k] + '</td><td>' + (steps[k].state === 'fail' ? '<span style="color:var(--bad)">Failed: </span>' : steps[k].state === 'na' ? (/Settings/.test(steps[k].text) ? '' : '<span class="muted">Not available in ' + esc(d.nation || '') + ': </span>') : '') + esc(steps[k].text) + '</td></tr>';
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
        h += '<h3>Nearby sales, last ' + (d.sales.nearYears || 3) + ' years (about ' + (d.sales.nearKm || 1) + ' km)</h3><table class="t"><tr><th>Type</th><th class="n">Sales</th><th class="n">Median</th><th class="n">Range</th></tr>' + list(d.sales.byType, function (t) {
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
      h += '<h3>Larger developments (any age close by; 2 km, 8 years)</h3>' + ((pl.major || []).length ? list(pl.major.slice(0, 25), app) : '<p class="small muted">' + (pl.majorError ? 'Not available.' : 'None found.') + '</p>');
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
      if (d.flood.areas.length) h += '<p class="small" style="margin:8px 0 0">Flood warning or alert areas within 1.5 km: ' + esc(d.flood.areas.map(function (a) { return a.name; }).join('; ')) + '</p>';
    }
    if (d.landfill) {
      h += '<h3>Historic landfill within 1 km</h3>' + (d.landfill.length ? '<ul class="find">' + list(d.landfill.slice(0, 10), function (l) { return '<li>' + esc(l.name) + (l.distanceM != null ? ' <span class="src">' + l.distanceM + ' m</span>' : '') + '</li>'; }) + '</ul>' : '<p class="small muted">None found.</p>');
    }
    if (d.links) {
      h += '<h3>Official sites for screenshots</h3><div class="links"><a href="' + d.links.rightmoveSold + '">Rightmove sold prices</a><a href="' + d.links.epc + '">EPC register</a><a href="' + d.links.flood + '">Flood risk (official)</a><a href="' + d.links.radon + '">Radon map</a><a href="' + d.links.title + '">Title register (£)</a></div>';
    }
    h += '<p class="src" style="margin-top:10px">' + esc(Checks.licences()) + '</p>';
    return h + '</div></details>';
  }

  var EPC_COLOURS = { A: '#008054', B: '#19b459', C: '#8dce46', D: '#ffd500', E: '#fcaa65', F: '#ef8023', G: '#e9153b' };
  /** The EPC as found on the government register: a rating chart like the certificate's, and the main features. */
  /** The buyer picks the house's certificate from those in the postcode; then the report can be rewritten. */
  function chooseEpcSheet(saved) {
    var e = saved.data && saved.data.epc;
    if (!e || !e.choices) return;
    sheet('<h2 style="margin:0 0 6px">Which certificate is the house?</h2><p class="muted small" style="margin:0 0 8px">Energy certificates in ' + esc(saved.data.postcode || '') + ', newest first for each home.</p><div class="addr-list">' +
      e.choices.map(function (x, i) {
        var on = e.latest && e.latest.certificate === x.certificate;
        return '<label class="addr"><input type="radio" name="epcPick" value="' + i + '"' + (on ? ' checked' : '') + '><span><b>' + esc(x.address) + '</b><span class="src"> · rated ' + esc(String(x.band || '').toUpperCase()) + ', ' + esc(x.date ? niceDate(x.date) : '') + '</span></span></label>';
      }).join('') + '</div><div class="grid" style="margin-top:12px"><button class="btn" id="epcNo">Cancel</button><button class="btn primary" id="epcYes">Use this certificate</button></div>');
    $('#epcNo').addEventListener('click', closeSheet);
    $('#epcYes').addEventListener('click', async function () {
      var sel = document.querySelector('input[name="epcPick"]:checked');
      if (!sel) { toast('Tap the house in the list first.'); return; }
      var pick = e.choices[+sel.value];
      $('#sheetIn').innerHTML = '<h2 style="margin:0">Reading the certificate…</h2>';
      try {
        saved.data.epc = await Checks.chooseEpc(net, getPref('epcKey'), e, pick.certificate);
        store.save(saved.id, saved);
        renderReport(saved);
        if (aiKey()) {
          sheet('<h2 style="margin:0 0 6px">Rewrite the report with this certificate?</h2><p class="muted small" style="margin:0">Only the report is written again; the checks are not run again.</p><div class="grid"><button class="btn" id="rwLater2">Later</button><button class="btn primary" id="rwNow2">Rewrite now</button></div>');
          $('#rwLater2').addEventListener('click', closeSheet);
          $('#rwNow2').addEventListener('click', function () { closeSheet(); retryReport(saved); });
        } else closeSheet();
      } catch (x) { closeSheet(); toast('The certificate could not be read: ' + (x.message || x), 6000); }
    });
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('#epcChoose');
    if (b && current) { ev.preventDefault(); chooseEpcSheet(current); }
  });

  function epcHtml(e) {
    var h = '<h3>Energy certificate (EPC)</h3>';
    if (e.raw) return h + '<p class="small" style="color:var(--bad)">The certificate could not be read. Copy the check log (below) and send it.</p>';
    var c = e.latest;
    var choose = e.choices && e.choices.length && getPref('epcKey') ? '<button class="btn small" id="epcChoose" style="margin:6px 0">' + (c ? 'Not this house? Pick the certificate' : 'Pick the certificate from the ' + e.choices.length + ' in the postcode') + '</button>' : '';
    if (!c) return h + '<p class="small muted">No certificate matched this house (' + e.count + ' found in the postcode).</p>' + choose;
    if (e.ambiguous) h += '<div class="warn">' + e.ambiguous + ' homes in the postcode answer to this number or name. The latest certificate among them is shown: check the address below is the house.</div>';
    h += '<p class="small"><b>' + esc(c.address || '') + '</b>' + (c.chosen ? ' <span class="muted">(picked by you)</span>' : '') + '</p>' + choose;
    h += '<div class="epc">' + 'ABCDEFG'.split('').map(function (b, i) {
      var cur = c.band === b, pot = c.potentialBand === b;
      return '<div class="er"><span class="eb" style="width:' + (34 + i * 9) + '%;background:' + EPC_COLOURS[b] + '">' + b + '</span>' +
        (cur ? '<span class="ea">Now ' + (c.score != null ? c.score : b) + '</span>' : '') + (pot ? '<span class="ea pot">Could be ' + (c.potentialScore != null ? c.potentialScore : b) + '</span>' : '') + '</div>';
    }).join('') + '</div>';
    var rows = [['Certificate date', c.date && niceDate(c.date)], ['Floor area', c.floorArea && c.floorArea + ' m²'], ['Property', [c.builtForm, c.propertyType].filter(Boolean).join(' ')], ['Built', c.ageBand], ['Fuel', c.fuelName || c.fuel], ['Habitable rooms', c.rooms], ['Floors measured', Checks.floorsText(c)], ['Heated rooms', c.heatedRooms], ['Storeys', c.storeys], ['Extensions', c.extensions], ['Open fireplaces', c.fireplaces], ['Floor of the flat', c.flatLevel]];
    if (!(c.features && c.features.length)) rows = rows.concat([['Walls', c.walls], ['Roof', c.roof], ['Floor', c.floor], ['Windows', c.windows], ['Heating', c.heating], ['Hot water', c.hotWater]]);
    rows = rows.filter(function (r) { return r[1]; });
    h += '<table class="t">' + rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table>';
    if (c.features && c.features.length) {
      h += '<h3>What is good and what is not</h3><table class="t">' + c.features.slice().sort(function (x, y) { return rateOrder(x.rating) - rateOrder(y.rating); }).map(function (f) {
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
        return '<tr><td>' + (n + 1) + '. ' + esc(r.title) + '</td><td>' + esc(r.cost || '') + '</td><td class="n">' + esc(r.saving || '') + '</td><td class="n"><b>' + esc(r.ratingAfter || '') + '</b></td></tr>';
      }).join('') + '</table>';
    } else if (c.features && c.features.length) h += '<p class="small muted">The certificate lists no recommended improvements.</p>';
    if (!(c.features && c.features.length) && c.certSample) h += '<p class="small muted">The breakdown could not be read from the certificate. Copy the check log (below) and send it.</p>';
    if (c.url) h += '<p class="small" style="margin:6px 0 0"><a href="' + esc(c.url) + '">Open the certificate</a>' + (e.house.length > 1 ? ' · ' + e.house.length + ' certificates for this house' : '') + '</p>';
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
    var re = /permitted development|remov\w* (of )?(pd|permitted)|class [a-e]\b|article 4|open[- ]plan|restrict\w*|no (fence|wall|extension)|condition \d+.*(fence|wall|extension|garage|enclos)/i;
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
    if (d.crime) {
      var cr = d.crime, crl = Checks.crimeRateLines(cr.rate);
      var rateHtml = crl ? '<p class="small"><b>' + esc(crl.head) + '</b></p>' + (crl.rows.length ? '<table class="t"><tr><th>Crimes per 1,000 residents a year</th><th class="n">Rate</th></tr>' +
        crl.rows.map(function (x, i) { return '<tr><td>' + esc(x[0]) + (x[2] ? '<div class="src">' + esc(x[2]) + '</div>' : '') + '</td><td class="n">' + (i === 0 ? '<b>' + x[1] + '</b>' : x[1]) + '</td></tr>'; }).join('') + '</table>' : '') +
        '<p class="src">' + esc(crl.note) + '</p>' : '';
      h += sec('Crime', cr.rate && cr.rate.local != null ? cr.rate.vsEnglandWales + ' average' : cr.total + ' in a year', rateHtml + '<p class="small">' + cr.total + ' crimes recorded within ' + cr.radiusM + ' m from ' + esc(cr.from) + ' to ' + esc(cr.to) + ' (' + cr.months + ' months). Burglary or vehicle crime within 150 m: ' + cr.near150 + '.</p>' +
        '<table class="t">' + cr.byCategory.map(function (c) { return '<tr><td>' + esc(c.category) + '</td><td class="n">' + c.count + '</td></tr>'; }).join('') + '</table>' +
        (cr.streets.length ? '<p class="small">Most often recorded on: ' + esc(cr.streets.map(function (x) { return x.street + ' (' + x.count + ')'; }).join(', ')) + '.</p>' : '') +
        '<p class="src">Public crime data. Locations are approximate (snapped to nearby points). <a href="' + esc(cr.url) + '">Crime map</a></p>');
    }
    if (!d.broadband && d.steps && d.steps.broadband && d.steps.broadband.state === 'na') {
      h += sec('Broadband and mobile', 'not checked', '<p class="small">' + esc(d.steps.broadband.text) + '</p><p class="small"><a href="' + esc((d.links && d.links.broadband) || 'https://www.ofcom.org.uk/mobile-coverage-checker') + '">Open the official coverage checker</a> · <a href="#" class="toSettings2">Add the Ofcom key</a></p>');
    }
    if (d.broadband || d.mobile) {
      var body2 = '';
      if (d.broadband) {
        var bbl = Checks.broadbandLines(d.broadband);
        body2 += '<h3>Broadband</h3><p class="small"><b>' + esc(bbl.head) + '</b></p>' +
          (bbl.lines.length ? '<table class="t">' + bbl.lines.map(function (x) { return '<tr><td>' + esc(x[0]) + '</td><td class="n">' + esc(x[1]) + '</td></tr>'; }).join('') + '</table>' : '') +
          (bbl.note ? '<p class="src">' + esc(bbl.note) + '</p>' : '');
      }
      if (d.mobile) {
        var ops = d.mobile.operators, cols = ['4G indoor', '4G outdoor', '5G outdoor', 'Calls indoor'];
        cols = cols.filter(function (c) { return Object.keys(ops).some(function (o) { return ops[o][c]; }); });
        body2 += '<h3>Mobile' + (d.mobile.matched ? ' at the house' : ' in the postcode') + '</h3><table class="t"><tr><th></th>' + cols.map(function (c) { return '<th>' + c + '</th>'; }).join('') + '</tr>' +
          Object.keys(ops).map(function (o) { return '<tr><td>' + esc(o) + '</td>' + cols.map(function (c) { return '<td>' + esc(ops[o][c] || '–') + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
      }
      body2 += '<p class="src">Predicted coverage from public data. <a href="' + esc((d.links && d.links.broadband) || '') + '">Official coverage checker</a></p>';
      h += sec('Broadband and mobile', d.broadband ? (Checks.broadbandLines(d.broadband).short || 'coverage') : 'coverage', body2);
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

  /**
   * The AI step on its own: the screenshots, then the report from the data. Used by the full check
   * and by "Write the report again", which reuses the saved data. One more try on a passing fault
   * (busy, overloaded, timed out).
   */
  async function writeAiReport(data, input, setPct) {
    var key = aiKey();
    setStep('ai', 'run', 'Preparing the screenshots…');
    setPct(39, 'Preparing the screenshots…');
    var ai = { house: data.house || input.house, postcode: input.postcode, advert: input.advert, councilBand: input.councilBand, address: input.confirmed && input.confirmed.address, images: {} };
    var total = 0;
    for (var k = 0; k < KINDS.length; k++) {
      ai.images[KINDS[k]] = [];
      var list = (input.images && input.images[KINDS[k]]) || [];
      for (var i = 0; i < list.length; i++) {
        var pieces = await piecesForAI(list[i].data, KINDS[k]);
        pieces.forEach(function (p, j) {
          if (total >= 30) return;
          total++;
          ai.images[KINDS[k]].push({ data: p, caption: pieces.length > 1 ? 'part ' + (j + 1) + ' of ' + pieces.length + ' of one screenshot' : '' });
        });
      }
    }
    var model = aiModel(), who = aiName(), prov = provider();
    for (var attempt = 1; ; attempt++) {
      var aiStart = Date.now(), bytes = 0, thinkBytes = 0, writeFrom = -1;
      var writing = function () {
        var writeBytes = writeFrom >= 0 ? bytes - writeFrom : 0;
        var share = AI.writingShare(prov, (Date.now() - aiStart) / 1000, writeBytes, thinkBytes);
        var what = writeFrom >= 0 ? who + ' is writing the report' : thinkBytes ? who + ' is thinking about the house' : who + ' is reading the data and screenshots';
        setPct(40 + 59 * share, what);
        setStep('ai', 'run', what + (attempt > 1 ? ' (second try)' : '') + '…');
      };
      writing();
      var tick = setInterval(writing, 700);
      try {
        var result = await AI.writeReportWith(net, { provider: prov, key: key, model: model }, data, ai, null, function (b, th) {
          if (th) thinkBytes = b;                       // still thinking
          else if (writeFrom < 0) writeFrom = thinkBytes; // the report has started
          bytes = b;
        });
        setStep('ai', 'ok', 'Report written');
        return result;
      } catch (e) {
        var why = String(e.message || e);
        log('AI attempt ' + attempt + ' failed: ' + why);
        if (attempt < 2 && /\b(500|502|503|504)\b|overload|unavailable|busy|timed? ?out|network|connection|stream/i.test(why)) {
          setStep('ai', 'run', 'The AI was busy: trying again in a few seconds…');
          await new Promise(function (r) { setTimeout(r, 6000); });
          continue;
        }
        setStep('ai', 'fail', why);
        throw e;
      } finally { clearInterval(tick); }
    }
  }

  /** A band the AI read in a screenshot or the advert: used for the council tax when no other source gave one. */
  function noteBandSeen(report, inp) {
    var b = report && report.council_tax_band_seen, band = String(b && b.band || '').trim().toUpperCase().replace(/^BAND\s*/, '');
    if (/^[A-I]$/.test(band)) inp.bandSeen = { band: band, source: String(b.source || '') };
  }

  /** The report again from the saved data: only the AI step runs. */
  async function retryReport(saved) {
    if (running) { toast('A check is already running.'); return; }
    if (!aiKey()) { openSettings(); toast('Add a free Google Gemini key first.'); return; }
    $('#steps').innerHTML = '<li id="st-ai"><span class="ic"></span><div><div class="lbl">' + STEP_LABELS.ai + '</div><div class="txt"></div></div></li>';
    $('#runAddr').textContent = saved.address;
    $('#runMsg').innerHTML = '<div class="ok-note">Using the data from the check of ' + esc(niceDate(saved.created)) + ': only the report is written again.</div>';
    $('#runDone').hidden = true;
    show('run');
    running = true;
    LOG = (saved.log || []).slice();
    log('Writing the report again · AI ' + aiName() + ' ' + aiModel());
    var pct = 0;
    function setPct(n, text) {
      pct = Math.max(pct, Math.min(100, Math.round(n)));
      $('#pctNum').textContent = pct + '%';
      $('#pctBar').style.width = pct + '%';
      if (text) $('#pctText').textContent = text;
      bg('bgProgress', pct, text || '');
    }
    bg('askNotify');
    bg('bgStart', 'Writing the report for ' + saved.address);
    setPct(38, 'Starting…');
    var result = null, aiError = '';
    try { result = await writeAiReport(saved.data, saved.input, setPct); noteBandSeen(result && result.report, saved.input); }
    catch (e) { aiError = String(e.message || e); }
    running = false;
    if (result) {
      saved.report = result.report; saved.usage = result.usage; saved.model = result.model || aiModel(); saved.aiError = '';
    } else saved.aiError = aiError;
    saved.log = LOG.slice();
    store.save(saved.id, saved);
    setIndex(index().map(function (r) { return r.id === saved.id ? Object.assign({}, r, { verdict: saved.report ? saved.report.verdict : r.verdict }) : r; }));
    setPct(100, 'Done');
    if (result) bg('bgDone', saved.id, 'Your house report is ready', saved.address + ' · ' + saved.report.verdict);
    else bg('bgDone', saved.id, 'The report could not be written', saved.address + ': ' + aiError);
    history = ['home'];
    renderReport(saved);
    show('report', true);
    if (aiError) toast('The report could not be written: ' + aiError, 7000);
  }

  async function rewrite(saved) {
    if (!aiKey()) { openSettings(); toast('Add a free Google Gemini key first.'); return; }
    openForm(saved.input, saved.id);
    runCheck();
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
   * "Export in progress", drawn in the page: everything is dimmed and still except the flood map's
   * own box, which is copied for the PDF (the copy reads only that box, so the cover is not in it).
   */
  function exportCover(text, hole) {
    var c = $('#exportCover');
    if (!c) { c = document.createElement('div'); c.id = 'exportCover'; document.body.appendChild(c); }
    var W = window.innerWidth, H = window.innerHeight, panel = function (x, y, w, h) { return w > 0 && h > 0 ? '<div class="ec-p" style="left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px"></div>' : ''; };
    var panels, at;
    if (hole) {
      var t = Math.max(0, Math.floor(hole.top) - 1), b = Math.min(H, Math.ceil(hole.bottom) + 1), l = Math.max(0, Math.floor(hole.left) - 1), r = Math.min(W, Math.ceil(hole.right) + 1);
      panels = panel(0, 0, W, t) + panel(0, b, W, H - b) + panel(0, t, l, b - t) + panel(r, t, W - r, b - t);
      // the message sits clear of the map: above it when there is room, else below
      at = t > 150 ? 'bottom:' + (H - t + 14) + 'px' : 'top:' + (b + 14) + 'px';
    } else { panels = panel(0, 0, W, H); at = 'top:40%'; }
    c.innerHTML = '<div class="ec-block"></div>' + panels + '<div class="ec-msg" style="' + at + '"><span class="ec-spin"></span>' + esc(text) + '</div>';
  }
  function exportUncover() { var c = $('#exportCover'); if (c) c.remove(); }

  var exporting = false;
  async function savePdf(saved) {
    if (exporting) return;
    exporting = true;
    exportCover('Export in progress…');
    try { await buildPdf(saved); }
    finally { exporting = false; exportUncover(); }
  }

  async function buildPdf(saved) {
    var pics = picturesOf(saved), fl = saved.data && saved.data.flood;
    pics.flood = [];
    try { pics.flood = await liveFloodPics(saved); } catch (e) { pics.flood = []; }
    exportCover('Export in progress\nWriting the PDF…');
    if (!pics.flood.length) {
      try { pics.flood = await googleFloodPics(saved); } catch (e) { toast('The Google map could not be added to the PDF (' + (e.message || e) + '). Using the plain flood maps.', 5000); }
    }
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
      exportUncover();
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
    $('#sSearchKey').value = getPref('searchKey');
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
  $('#sSearchSave').addEventListener('click', function () {
    var k = $('#sSearchKey').value.trim();
    if (k && !AI.isSearchKey(k)) { toast('That does not look like a Tavily key (they start with tvly-).'); return; }
    setPref('searchKey', k);
    toast(k ? 'Web search key saved.' : 'Key removed.');
  });
  $('#sSearchClear').addEventListener('click', function () { $('#sSearchKey').value = ''; setPref('searchKey', ''); toast('Key removed.'); });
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
