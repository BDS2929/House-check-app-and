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
  /** The request function the checks and the AI use. onProgress(bytes, thinking) follows a streamed answer. */
  function net(spec, onProgress) {
    var id = 'n' + (seq + 1);
    if (onProgress) progressFns[id] = onProgress;
    return call('http', spec).then(function (s) { delete progressFns[id]; return JSON.parse(s); },
      function (e) { delete progressFns[id]; throw e; });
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
  function browse(url) { if (canBrowse()) A.browse(url); else openLink(url); }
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
  function aiModel() { return provider() === 'claude' ? (getPref('model') || AI.DEFAULT_MODEL) : (getPref('geminiModel') || AI.DEFAULT_GEMINI); }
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
    $('#fNumber').value = input.house.number || '';
    $('#fName').value = input.house.name || '';
    $('#fStreet').value = input.house.street || '';
    $('#fPostcode').value = input.postcode || '';
    $('#fLink').value = input.link || '';
    $('#fNotes').value = input.notes || '';
    $('#formMsg').innerHTML = '';
    $('#runNote').textContent = !aiKey() ? 'No ' + aiName() + ' key yet: the app will collect the data only. Add a key in Settings for the pros and cons.'
      : provider() === 'claude' ? 'Takes two to four minutes. Each report uses your Claude credit.' : 'Takes two to four minutes. Free with Google Gemini (a limited number of reports a day).';
    renderThumbs();
    renderFormLinks();
    show('form');
  }

  function readForm() {
    input.house = { number: $('#fNumber').value.trim(), name: $('#fName').value.trim(), street: $('#fStreet').value.trim() };
    input.postcode = $('#fPostcode').value.trim();
    input.link = $('#fLink').value.trim();
    input.notes = $('#fNotes').value.trim();
  }

  function renderFormLinks() {
    var pc = Checks.normPostcode($('#fPostcode').value);
    var L = pc ? Checks.links(pc) : null;
    var set = function (k, html) { var el = $('[data-links="' + k + '"]'); if (el) el.innerHTML = html; };
    set('listing', L ? '<a href="' + L.rightmoveSold + '" data-browse>Rightmove sold prices for ' + esc(pc) + '</a>' : '<span class="small muted">Enter the postcode for quick links.</span>');
    set('epc', L ? '<a href="' + L.epc + '" data-browse>EPC register for ' + esc(pc) + '</a>' : '');
    set('other', '<a href="https://check-long-term-flood-risk.service.gov.uk/postcode" data-browse>EA long term flood risk</a>');
    if (L) $('#epcSearch').href = L.epc;
    var link = $('#fLink').value.trim();
    $('#openListing').disabled = !/^https?:\/\//.test(link);
    $('#openListing').textContent = /^https?:\/\//.test(link) ? 'Open the listing link' : 'Paste or share the listing link to open it';
  }
  $('#fPostcode').addEventListener('input', renderFormLinks);
  $('#fLink').addEventListener('input', renderFormLinks);
  $('#openListing').addEventListener('click', function () {
    var link = ($('#fLink').value.match(/https?:\/\/\S+/) || [])[0];
    if (link) browse(link);
  });

  /* A capture from the app's browser: the photo replaces the old one, the rest are added. */
  window.__captured = function (kind, dataUrl) {
    if (!input || KINDS.indexOf(kind) < 0) return;
    if (kind === 'photo') input.images.photo = [{ data: dataUrl }];
    else input.images[kind].push({ data: dataUrl });
    renderThumbs();
  };
  window.__browserClosed = function () { renderThumbs(); };
  ['#fNumber', '#fName', '#fPostcode'].forEach(function (sel) { $(sel).addEventListener('input', function () { $('#formMsg').innerHTML = ''; }); });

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
    if (url) { input.link = url; $('#fLink').value = url; renderFormLinks(); }
    else if (text && !imgs.length) { $('#fNotes').value = ($('#fNotes').value ? $('#fNotes').value + '\n' : '') + text; }
    if (!imgs.length) { toast(url ? 'Listing link added.' : 'Text added to your notes.'); return; }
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
    postcode: 'Postcode', sales: 'Sale history', epc: 'EPC (government register)', planning: 'Planning applications', designations: 'Designations',
    flood: 'Flood risk', landfill: 'Historic landfill', ai: 'Writing the report'
  };

  function setStep(id, state, text) {
    var li = $('#st-' + id);
    if (!li) return;
    li.className = state;
    $('.ic', li).textContent = state === 'ok' ? '✓' : state === 'fail' ? '!' : '';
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

  async function runCheck() {
    readForm();
    var msg = $('#formMsg');
    if (!Checks.normPostcode(input.postcode)) { msg.innerHTML = '<div class="err">Enter a full postcode, like OX5 3FE.</div>'; return; }
    if (!input.house.number && !input.house.name) { msg.innerHTML = '<div class="err">Enter the house number or its name.</div>'; return; }
    msg.innerHTML = '';
    var key = aiKey();
    var epcKey = getPref('epcKey');
    $('#steps').innerHTML = Object.keys(STEP_LABELS).filter(function (k) { return (k !== 'ai' || key) && (k !== 'epc' || epcKey); }).map(function (k) {
      return '<li id="st-' + k + '"><span class="ic"></span><div><div class="lbl">' + STEP_LABELS[k] + '</div><div class="txt"></div></div></li>';
    }).join('');
    $('#runAddr').textContent = addressOf(input);
    $('#runMsg').innerHTML = '';
    $('#runDone').hidden = true;
    show('run');
    running = true;
    var data = null, result = null, aiError = '';
    // Progress: the data checks take the first 38% (40% before the AI), the AI the rest
    var dataEnd = key ? 38 : 100, pct = 0, lastSent = -1, lastTime = 0, label = 'Starting…';
    var WEIGHT = { postcode: 4, sales: 12, epc: 16, planning: 24, designations: 29, flood: 35, landfill: 38 };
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
      data = await Checks.runAll({ house: input.house, postcode: input.postcode }, { net: net, readPixels: readPixels, onStep: onStep, epcKey: epcKey });
      if (!data.location) throw new Error((data.steps.postcode && data.steps.postcode.text) || 'The postcode could not be found.');
      if (key) {
        setStep('ai', 'run', 'Preparing the screenshots…');
        setPct(39, 'Preparing the screenshots…');
        var ai = { house: input.house, postcode: input.postcode, link: input.link, notes: input.notes, criteria: getPref('criteria'), images: {} };
        var total = 0;
        for (var k = 0; k < KINDS.length; k++) {
          ai.images[KINDS[k]] = [];
          for (var i = 0; i < input.images[KINDS[k]].length; i++) {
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
        model: result ? (result.model || aiModel()) : null, aiError: aiError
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
    $('#repTitle').innerHTML = esc(saved.address) + '<small>' + esc(niceDate(saved.created)) + (saved.model ? ' · ' + esc(modelName(saved.model)) : '') + '</small>';

    var pics = picturesOf(saved);
    if (pics.photo.length) html += '<img class="hero-photo zoom" src="' + pics.photo[0] + '" alt="The house">';
    var shotsHtml = function (list, cap) {
      return list.length ? '<div class="shots">' + list.map(function (u, i) { return '<img class="zoom" src="' + u + '" alt=""><div class="cap">' + cap + (list.length > 1 ? ' (' + (i + 1) + ' of ' + list.length + ')' : '') + ' · tap to enlarge</div>'; }).join('') + '</div>' : '';
    };
    if (!r) {
      html += '<div class="warn">' + (saved.aiError ? 'The report could not be written: ' + esc(saved.aiError) + '<br><br>' : '') +
        'This check has the data only. ' + (aiKey() ? 'Tap "Write the report" to try again.' : 'Add a free Google Gemini key in Settings, then tap "Write the report".') + '</div>';
      html += '<button class="btn primary" id="writeNow">Write the report</button><div style="height:12px"></div>';
      if (pics.floorplan.length || pics.epc.length) html += '<div class="card"><h2>Floor plan and EPC</h2>' + shotsHtml(pics.floorplan, 'Floor plan') + shotsHtml(pics.epc, 'EPC') + '</div>';
    } else {
      html += '<div class="verdict" style="border-left-color:' + (VERDICT_COLOUR[r.verdict] || 'var(--none)') + '"><div class="v" style="color:' + (VERDICT_COLOUR[r.verdict] || 'var(--ink)') + '">' + esc(r.verdict) + '</div>' +
        '<div class="c">Confidence: ' + esc(String(r.confidence).toLowerCase()) + (r.identified_as ? ' · ' + esc(r.identified_as) : '') + '</div><div class="h">' + esc(r.headline) + '</div></div>';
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
      if (r.value) {
        html += '<div class="card"><h2>Indicative value</h2>' + (r.value.low || r.value.high ? '<div style="font-size:18px;font-weight:700">' + money(r.value.low) + ' – ' + money(r.value.high) + '</div>' + (r.value.central ? '<div class="muted small">Central ' + money(r.value.central) + ' · confidence ' + esc(String(r.value.confidence).toLowerCase()) + '</div>' : '') : '') +
          '<p class="small" style="margin:8px 0 0">' + esc(r.value.basis || 'Not enough evidence for a range.') + '</p><p class="src" style="margin:6px 0 0">Not a valuation. The lender\'s valuer and your surveyor give the formal figure.</p></div>';
      }
      html += list(r.sections, function (s) {
        var rooms = s.title === 'Layout and floor plan' && r.rooms.length ? '<table class="t" style="margin-top:8px"><tr><th>Room</th><th>Size</th><th class="n">m²</th></tr>' + list(r.rooms, function (x) {
          return '<tr><td>' + esc(x.room) + (x.note ? '<div class="src">' + esc(x.note) + '</div>' : '') + '</td><td>' + esc(x.size || '') + '</td><td class="n">' + (x.area_m2 != null ? esc(x.area_m2) : '') + '</td></tr>';
        }) + '</table>' : '';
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
    html += floodCard(d);
    html += dataSection(d);
    html += '<div class="row" style="margin-top:6px"><button class="btn primary" id="pdfSave">Save PDF</button><button class="btn" id="updateCheck">Update</button></div>';
    html += '<div style="height:10px"></div><button class="btn danger" id="delCheck">Delete this check</button>';
    if (saved.usage && saved.usage.input_tokens) html += '<p class="footer-note">' + esc(modelName(saved.model || '')) + ' used ' + saved.usage.input_tokens.toLocaleString('en-GB') + ' input and ' + (saved.usage.output_tokens || 0).toLocaleString('en-GB') + ' output tokens.</p>';
    html += '<p class="footer-note">A desk assessment from public data and your screenshots, written by AI. It can be wrong or incomplete. It is not a survey, a valuation, or legal or financial advice.</p>';
    $('#repBody').innerHTML = html;

    var w = $('#writeNow'); if (w) w.addEventListener('click', function () { rewrite(saved); });
    var am = $('#addMore'); if (am) am.addEventListener('click', function () { openForm(saved.input, saved.id); });
    $('#updateCheck').addEventListener('click', function () { openForm(saved.input, saved.id); });
    $('#delCheck').addEventListener('click', function () { confirmDelete(saved); });
    startFloodMap(d);
    $$('#repBody img.zoom').forEach(function (im) { im.addEventListener('click', function () { $('#viewer img').src = im.src; $('#viewer').classList.add('on'); $('#viewer').scrollTop = 0; }); });
    $('#pdfSave').addEventListener('click', function () { savePdf(saved); });
  }

  function modelName(id) { return AI.modelName(id); }

  /* ------------------------------------------------------------------ flood map on Google Maps */

  function floodCard(d) {
    if (!d || !d.location || !d.flood) return '';
    var near = [d.flood.rivers, d.flood.surface].filter(Boolean).map(function (f) {
      return (f.source === 'Surface water' ? 'surface water ' : 'rivers and sea ') + (f.map && f.map.nearestM != null ? f.map.nearestM + ' m' : 'none within 150 m');
    }).join(' · ');
    var h = '<div class="card"><h2>Flood map</h2><div class="hint">Environment Agency flood risk over Google Maps. Red dot: the house. White ring: 50 m. Yellow ring: 150 m. Coloured areas are where the maps show a chance of flooding; the key is below the map.</div>';
    if (!getPref('googleKey')) return h + '<div class="warn" style="margin:0">Add your Google Maps key in Settings to see the flood map on Google Maps.</div></div>';
    h += '<div class="seg"><button data-fm="both" class="on">Both</button><button data-fm="rivers">Rivers and sea</button><button data-fm="surface">Surface water</button></div>';
    h += '<div class="fmap" id="fmMap">Loading the map…</div>';
    h += '<div class="small">Nearest mapped flood area: ' + esc(near) + '</div>';
    h += '<div class="legend"><img alt="" onerror="this.remove()" src="' + Checks.legendUrl(Checks.EA.rivers) + '"><img alt="" onerror="this.remove()" src="' + Checks.legendUrl(Checks.EA.surface) + '"></div>';
    return h + '</div>';
  }

  function startFloodMap(d) {
    var el = $('#fmMap');
    if (!el || !d.location) return;
    FloodMap.show(el, getPref('googleKey'), d.location.lat, d.location.lng, 'both').then(function (fm) {
      $$('.seg [data-fm]').forEach(function (b) {
        b.addEventListener('click', function () {
          $$('.seg [data-fm]').forEach(function (x) { x.classList.toggle('on', x === b); });
          fm.show(b.getAttribute('data-fm'));
        });
      });
    }).catch(function (e) { el.textContent = e.message || 'The map could not be shown.'; });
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
      var f = i === 0 ? d.flood.rivers : d.flood.surface, src = i === 0 ? Checks.EA.rivers : Checks.EA.surface;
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
      return '<tr><td>' + STEP_LABELS[k] + '</td><td>' + (steps[k].state === 'fail' ? '<span style="color:var(--bad)">Failed: </span>' : '') + esc(steps[k].text) + '</td></tr>';
    }).join('') + '</table>';

    if (d.sales) {
      h += '<h3>Sales of this house (HM Land Registry)</h3>' + (d.sales.house.length ? '<table class="t">' + list(d.sales.house, function (s) {
        return '<tr><td>' + esc(niceDate(s.date)) + '</td><td>' + esc([s.type, s.tenure, s.newBuild ? 'new build' : ''].filter(Boolean).join(', ')) + '</td><td class="n">' + money(s.price) + '</td></tr>';
      }) + '</table>' : '<p class="small muted">None matched. The house may not have sold since 1995, or its address is recorded differently.</p>');
      h += '<h3>All sales in the postcode</h3>' + (d.sales.postcode.length ? '<table class="t">' + list(d.sales.postcode.slice(0, 40), function (s) {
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
      h += '<h3>Planning: this house</h3>' + (d.planning.house.length ? list(d.planning.house, app) : '<p class="small muted">None matched in PlanIt. Older records may be missing: check the council\'s register.</p>');
      h += '<h3>Planning: rest of the postcode</h3>' + (d.planning.postcode.length ? list(d.planning.postcode, app) : '<p class="small muted">None.</p>');
      h += '<h3>Planning: neighbours within 250 m</h3>' + (d.planning.nearby.length ? list(d.planning.nearby.slice(0, 25), app) : '<p class="small muted">None.</p>');
      h += '<h3>Larger developments within 2 km (8 years)</h3>' + ((d.planning.major || []).length ? list(d.planning.major.slice(0, 25), app) : '<p class="small muted">' + (d.planning.majorError ? 'Not available.' : 'None found.') + '</p>');
    }

    if (d.epc) h += epcHtml(d.epc);
    else if (steps.epc && steps.epc.state === 'fail') h += '<h3>EPC (government register)</h3><p class="small" style="color:var(--bad)">The lookup failed. Send this to Claude:</p><pre class="small" style="white-space:pre-wrap;word-break:break-all;background:#0E1525;padding:8px;border-radius:8px">' + esc(steps.epc.text) + '</pre>';
    if (d.designations) {
      var des = function (e) { return '<li>' + esc(e.label) + (e.name ? ': ' + esc(e.name) : '') + (e.distanceM != null ? ' <span class="src">' + e.distanceM + ' m</span>' : '') + (e['documentation-url'] ? ' <a href="' + esc(e['documentation-url']) + '">details</a>' : '') + '</li>'; };
      h += '<h3>Designations at the house</h3>' + (d.designations.here.length ? '<ul class="find">' + list(d.designations.here, des) + '</ul>' : '<p class="small muted">None found (coverage varies by council).</p>');
      h += '<h3>Within 250 m</h3>' + (d.designations.near.length ? '<ul class="find">' + list(d.designations.near, des) + '</ul>' : '<p class="small muted">None found.</p>');
    }

    if (d.flood) {
      h += '<h3>Flood risk (Environment Agency)</h3><table class="t">' + [d.flood.rivers, d.flood.surface].filter(Boolean).map(function (f) {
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
      h += '<h3>Official sites for screenshots</h3><div class="links"><a href="' + d.links.rightmoveSold + '">Rightmove sold prices</a><a href="' + d.links.epc + '">EPC register</a><a href="' + d.links.flood + '">EA flood risk</a><a href="' + d.links.radon + '">Radon map</a><a href="' + d.links.title + '">Land Registry title (£)</a></div>';
    }
    h += '<p class="src" style="margin-top:10px">Contains HM Land Registry data © Crown copyright and database right ' + new Date().getFullYear() + ', OGL v3.0. Planning data from PlanIt and planning.data.gov.uk. Flood and landfill data © Environment Agency.</p>';
    return h + '</div></details>';
  }

  var EPC_COLOURS = { A: '#008054', B: '#19b459', C: '#8dce46', D: '#ffd500', E: '#fcaa65', F: '#ef8023', G: '#e9153b' };
  /** The EPC as found on the government register: a rating chart like the certificate's, and the main features. */
  function epcHtml(e) {
    var h = '<h3>EPC (government register)</h3>';
    if (e.raw) return h + '<p class="small" style="color:var(--bad)">The register answered in a way the app does not understand yet. Send this to Claude:</p><pre class="small" style="white-space:pre-wrap;word-break:break-all;background:#0E1525;padding:8px;border-radius:8px">' + esc(e.raw) + '</pre>';
    var c = e.latest;
    if (!c) return h + '<p class="small muted">No certificate matched this house (' + e.count + ' found in the postcode). Check the register link below.</p>';
    h += '<div class="epc">' + 'ABCDEFG'.split('').map(function (b, i) {
      var cur = c.band === b, pot = c.potentialBand === b;
      return '<div class="er"><span class="eb" style="width:' + (34 + i * 9) + '%;background:' + EPC_COLOURS[b] + '">' + b + '</span>' +
        (cur ? '<span class="ea">Now ' + (c.score != null ? c.score : b) + '</span>' : '') + (pot ? '<span class="ea pot">Could be ' + (c.potentialScore != null ? c.potentialScore : b) + '</span>' : '') + '</div>';
    }).join('') + '</div>';
    var rows = [['Certificate date', c.date && niceDate(c.date)], ['Floor area', c.floorArea && c.floorArea + ' m²'], ['Property', [c.builtForm, c.propertyType].filter(Boolean).join(' ')], ['Built', c.ageBand],
      ['Walls', c.walls], ['Roof', c.roof], ['Floor', c.floor], ['Windows', c.windows], ['Heating', c.heating], ['Fuel', c.fuel], ['Hot water', c.hotWater], ['Habitable rooms', c.rooms]].filter(function (r) { return r[1]; });
    h += '<table class="t">' + rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table>';
    if (c.url) h += '<p class="small" style="margin:6px 0 0"><a href="' + esc(c.url) + '">Open the certificate on GOV.UK</a>' + (e.house.length > 1 ? ' · ' + e.house.length + ' certificates for this house' : '') + '</p>';
    return h;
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

  async function savePdf(saved) {
    var pics = picturesOf(saved), fl = saved.data && saved.data.flood;
    pics.flood = [];
    try { pics.flood = await googleFloodPics(saved); } catch (e) { toast('The Google map could not be added to the PDF (' + (e.message || e) + '). Using the plain flood maps.', 5000); }
    if (!pics.flood.length && fl) pics.flood = (await Promise.all([fl.rivers, fl.surface].filter(function (f) { return f && f.image; }).map(floodJpeg))).filter(Boolean);
    var meta = {
      address: saved.address, date: niceDate(saved.created), model: saved.model ? modelName(saved.model) : '', pictures: pics,
      sources: [
        'Contains HM Land Registry data © Crown copyright and database right ' + new Date(saved.created).getFullYear() + '. Licensed under the Open Government Licence v3.0.',
        'Planning applications: PlanIt (planit.org.uk), from council registers. Designations: planning.data.gov.uk (OGL).',
        'Flood risk, flood warning areas and historic landfill: © Environment Agency copyright and/or database right.',
        (saved.report ? 'Report written by ' + modelName(saved.model || '') + '. ' : '') + 'Screenshots supplied by the buyer: ' + KINDS.map(function (k) { return (saved.input.images[k] || []).length + ' ' + { photo: 'house photo', listing: 'listing', floorplan: 'floor plan', epc: 'EPC', other: 'other' }[k]; }).join(', ') + '.'
      ]
    };
    var b64;
    try { b64 = HousePdf.housePdf(saved.report, meta, saved.data); } catch (e) { toast('Could not make the PDF: ' + e.message); return; }
    var name = 'House check ' + saved.address.replace(/[^A-Za-z0-9 ,-]/g, '').slice(0, 60) + ' ' + saved.created.slice(0, 10) + '.pdf';
    call('savePdf', { name: name, data: b64 }).then(function (uri) {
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
    $('#sCriteria').value = getPref('criteria');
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
  $('#sCriteria').addEventListener('change', function () { setPref('criteria', $('#sCriteria').value.trim()); toast('Saved.'); });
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
