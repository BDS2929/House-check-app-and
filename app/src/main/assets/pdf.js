/*
 * PDF report: a small PDF writer (A4, Helvetica, JPEG pictures, vector shapes; the same one as
 * the app's other projects) and the house report layout. Everything is drawn in the app.
 */
(function () {
  /* The shared checks code (council tax): a global in the app, a module in the tests */
  var Checks = typeof window !== 'undefined' && window.Checks ? window.Checks : (typeof require === 'function' ? require('./checks.js') : null);
  'use strict';

  /* Helvetica / Helvetica-Bold character widths (1/1000 em) for Windows-1252 codes 32 to 255,
     from Adobe's font metrics, so text can be measured and wrapped exactly. */
var HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0, 556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500];
var HELV_B = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0, 556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556];

  // Windows-1252 codes for the characters between 128 and 159
  var CP1252 = { 0x20AC: 128, 0x201A: 130, 0x0192: 131, 0x201E: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x02C6: 136,
    0x2030: 137, 0x0160: 138, 0x2039: 139, 0x0152: 140, 0x017D: 142, 0x2018: 145, 0x2019: 146, 0x201C: 147, 0x201D: 148,
    0x2022: 149, 0x2013: 150, 0x2014: 151, 0x02DC: 152, 0x2122: 153, 0x0161: 154, 0x203A: 155, 0x0153: 156, 0x017E: 158, 0x0178: 159 };
  var SWAP = { 0x2192: '->', 0x2082: '2', 0x2264: '<=', 0x2265: '>=', 0x2248: '~', 0x2212: '-', 0x00A0: ' ', 0xFF0B: '+' };

  /* Text as Windows-1252 codes (characters the font cannot show become close equivalents or '?'). */
  function codes(str) {
    var out = [];
    String(str == null ? '' : str).split('').forEach(function (ch) {
      var c = ch.charCodeAt(0);
      if (SWAP[c]) { SWAP[c].split('').forEach(function (x) { out.push(x.charCodeAt(0)); }); return; }
      if (c >= 32 && c < 127) out.push(c);
      else if (c >= 160 && c <= 255) out.push(c);
      else if (CP1252[c]) out.push(CP1252[c]);
      else if (c === 10 || c === 9) out.push(32);
      else out.push(63);
    });
    return out;
  }

  function widthOf(str, size, bold) {
    var t = bold ? HELV_B : HELV, w = 0;
    codes(str).forEach(function (c) { w += t[c - 32] || 0; });
    return w * size / 1000;
  }

  /* '#rrggbb' or 'rgb(r, g, b)' as PDF colour numbers */
  function hex(c) {
    var rgb = [0, 0, 0], m;
    if ((m = /^#?([0-9a-f]{6})$/i.exec(c || ''))) { var n = parseInt(m[1], 16); rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
    else if ((m = /^rgba?\(([^)]+)\)$/i.exec(c || ''))) rgb = m[1].split(',').slice(0, 3).map(function (x) { return parseFloat(x) || 0; });
    return rgb.map(function (x) { return (x / 255).toFixed(3); }).join(' ');
  }
  function num(x) { return (Math.round(x * 100) / 100).toString(); }

  /* ------------------------------------------------------------------ the PDF writer */

  var W = 595.28, H = 841.89;   // A4 in points; drawing uses a top-left origin

  function Pdf() { this.pages = []; this.images = []; this.links = []; this.anchors = {}; this.page = null; }
  Pdf.prototype.addPage = function () { this.page = []; this.pages.push(this.page); this.links.push([]); return this; };
  /* A clickable area (top-left origin) that opens a web address. */
  Pdf.prototype.link = function (x, y, w, h, url) {
    if (/^https?:\/\/|^#/.test(url || '')) this.links[this.links.length - 1].push({ x: x, y: y, w: w, h: h, url: url });
  };
  Pdf.prototype.op = function (s) { this.page.push(s); };

  Pdf.prototype.text = function (str, x, y, o) {
    o = o || {};
    var size = o.size || 10, bold = !!o.bold, w = widthOf(str, size, bold);
    if (o.align === 'right') x -= w; else if (o.align === 'center') x -= w / 2;
    var bytes = codes(str).map(function (c) {
      var ch = String.fromCharCode(c);
      return ch === '(' || ch === ')' || ch === '\\' ? '\\' + ch : ch;
    }).join('');
    this.op('BT /' + (bold ? 'F2' : 'F1') + ' ' + num(size) + ' Tf ' + hex(o.color || '#1A2233') + ' rg ' + num(x) + ' ' + num(H - y) + ' Td (' + bytes + ') Tj ET');
    return w;
  };

  /* Breaks text into lines no wider than maxW. */
  Pdf.prototype.wrap = function (str, maxW, size, bold) {
    var lines = [];
    String(str || '').split('\n').forEach(function (para) {
      var line = '';
      para.split(' ').forEach(function (word) {
        var t = line ? line + ' ' + word : word;
        if (widthOf(t, size, bold) <= maxW || !line) line = t;
        else { lines.push(line); line = word; }
      });
      lines.push(line);
    });
    return lines;
  };

  /* A paragraph; returns the y below it. */
  Pdf.prototype.para = function (str, x, y, maxW, o) {
    o = o || {};
    var size = o.size || 10, lead = o.lead || size * 1.35, self = this;
    this.wrap(str, maxW, size, o.bold).forEach(function (l, i) { self.text(l, x, y + i * lead, o); });
    return y + this.wrap(str, maxW, size, o.bold).length * lead;
  };

  Pdf.prototype.rect = function (x, y, w, h, o) {
    o = o || {};
    var r = o.r || 0, s = '';
    if (o.fill) s += hex(o.fill) + ' rg ';
    if (o.stroke) s += hex(o.stroke) + ' RG ' + num(o.lw || 0.75) + ' w ';
    if (r > 0) {
      var k = 0.5523 * r, X = x, Y = H - y - h;
      s += num(X + r) + ' ' + num(Y) + ' m ' + num(X + w - r) + ' ' + num(Y) + ' l ' +
        num(X + w - r + k) + ' ' + num(Y) + ' ' + num(X + w) + ' ' + num(Y + r - k) + ' ' + num(X + w) + ' ' + num(Y + r) + ' c ' +
        num(X + w) + ' ' + num(Y + h - r) + ' l ' +
        num(X + w) + ' ' + num(Y + h - r + k) + ' ' + num(X + w - r + k) + ' ' + num(Y + h) + ' ' + num(X + w - r) + ' ' + num(Y + h) + ' c ' +
        num(X + r) + ' ' + num(Y + h) + ' l ' +
        num(X + r - k) + ' ' + num(Y + h) + ' ' + num(X) + ' ' + num(Y + h - r + k) + ' ' + num(X) + ' ' + num(Y + h - r) + ' c ' +
        num(X) + ' ' + num(Y + r) + ' l ' +
        num(X) + ' ' + num(Y + r - k) + ' ' + num(X + r - k) + ' ' + num(Y) + ' ' + num(X + r) + ' ' + num(Y) + ' c h ';
    } else {
      s += num(x) + ' ' + num(H - y - h) + ' ' + num(w) + ' ' + num(h) + ' re ';
    }
    s += o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S';
    this.op(s);
  };

  Pdf.prototype.line = function (x1, y1, x2, y2, o) {
    o = o || {};
    this.op((o.dash ? '[' + o.dash.join(' ') + '] 0 d ' : '') + hex(o.color || '#C7CCD6') + ' RG ' + num(o.lw || 0.75) + ' w ' +
      num(x1) + ' ' + num(H - y1) + ' m ' + num(x2) + ' ' + num(H - y2) + ' l S' + (o.dash ? ' [] 0 d' : ''));
  };

  /* A filled polygon from [[x, y], ...] (top-left origin). */
  Pdf.prototype.poly = function (pts, o) {
    o = o || {};
    if (!pts.length) return;
    var s = (o.fill ? hex(o.fill) + ' rg ' : '') + (o.stroke ? hex(o.stroke) + ' RG ' + num(o.lw || 0.75) + ' w ' : '');
    pts.forEach(function (p, i) { s += num(p[0]) + ' ' + num(H - p[1]) + (i ? ' l ' : ' m '); });
    s += 'h ' + (o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S');
    this.op(s);
  };

  /* A JPEG picture (data URL from a canvas). */
  Pdf.prototype.addJpeg = function (dataUrl, w, h) {
    var b64 = dataUrl.split(',')[1] || '';
    var img = { name: 'Im' + (this.images.length + 1), data: atob(b64), w: w, h: h };
    this.images.push(img);
    return img;
  };
  Pdf.prototype.image = function (img, x, y, w, h) {
    this.op('q ' + num(w) + ' 0 0 ' + num(h) + ' ' + num(x) + ' ' + num(H - y - h) + ' cm /' + img.name + ' Do Q');
  };

  /* Width and height of a JPEG (binary string), from its frame header; null if not a JPEG. */
  function jpegSize(bin) {
    if (!bin || bin.charCodeAt(0) !== 0xFF || bin.charCodeAt(1) !== 0xD8) return null;
    var i = 2, b = function (k) { return bin.charCodeAt(k) & 0xFF; };
    while (i + 9 < bin.length) {
      if (b(i) !== 0xFF) return null;
      var m = b(i + 1);
      if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
      if ((m >= 0xC0 && m <= 0xC3) || (m >= 0xC5 && m <= 0xC7) || (m >= 0xC9 && m <= 0xCB) || (m >= 0xCD && m <= 0xCF)) {
        return { h: (b(i + 5) << 8) + b(i + 6), w: (b(i + 7) << 8) + b(i + 8) };
      }
      i += 2 + (b(i + 2) << 8) + b(i + 3);
    }
    return null;
  }

  /* The finished file as base64. */
  Pdf.prototype.base64 = function () {
    var objs = [], self = this;
    function add(body) { objs.push(body); return objs.length; }
    var catalog = add(null), pagesObj = add(null);
    var f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    var f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    var imgRefs = this.images.map(function (im) {
      return { name: im.name, id: add('<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.data.length + ' >>\nstream\n' + im.data + '\nendstream') };
    });
    var xobj = imgRefs.length ? ' /XObject << ' + imgRefs.map(function (r) { return '/' + r.name + ' ' + r.id + ' 0 R'; }).join(' ') + ' >>' : '';
    // page numbers first, so a link can point to a later page
    var pageIds = this.pages.map(function () { return add(null); });
    var kids = this.pages.map(function (ops, pi) {
      var content = ops.join('\n');
      var c = add('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
      var annots = (self.links[pi] || []).map(function (l) {
        var rect = '/Rect [' + [l.x, H - l.y - l.h, l.x + l.w, H - l.y].map(num).join(' ') + '] /Border [0 0 0]';
        if (l.url.charAt(0) === '#') {
          var t = self.anchors[l.url.slice(1)];
          if (!t) return null;
          return add('<< /Type /Annot /Subtype /Link ' + rect + ' /Dest [' + pageIds[t.page] + ' 0 R /XYZ 0 ' + num(H - t.y) + ' 0] >>');
        }
        var url = l.url.replace(/[^\x21-\x7e]/g, encodeURIComponent).replace(/([\\()])/g, '\\$1');
        return add('<< /Type /Annot /Subtype /Link ' + rect + ' /A << /S /URI /URI (' + url + ') >> >>');
      }).filter(Boolean);
      objs[pageIds[pi] - 1] = '<< /Type /Page /Parent ' + pagesObj + ' 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Contents ' + c + ' 0 R' +
        (annots.length ? ' /Annots [' + annots.map(function (a) { return a + ' 0 R'; }).join(' ') + ']' : '') +
        ' /Resources << /Font << /F1 ' + f1 + ' 0 R /F2 ' + f2 + ' 0 R >>' + xobj + ' >> >>';
      return pageIds[pi];
    });
    objs[catalog - 1] = '<< /Type /Catalog /Pages ' + pagesObj + ' 0 R >>';
    objs[pagesObj - 1] = '<< /Type /Pages /Kids [' + kids.map(function (k) { return k + ' 0 R'; }).join(' ') + '] /Count ' + kids.length + ' >>';
    var out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', offsets = [];
    objs.forEach(function (body, i) { offsets.push(out.length); out += (i + 1) + ' 0 obj\n' + body + '\nendobj\n'; });
    var xref = out.length;
    out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
    offsets.forEach(function (o) { out += ('0000000000' + o).slice(-10) + ' 00000 n \n'; });
    out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root ' + catalog + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    var b = '', CH = 32766;   // a multiple of 3, so the base64 pieces join cleanly
    for (var i = 0; i < out.length; i += CH) b += btoa(out.slice(i, i + CH));
    return b;
  };



  /* ------------------------------------------------------------------ the house report */

  var M = 40, NAVY = '#0D1321', YELLOW = '#FACC15', INK = '#1A2233', GREY = '#5B6478', LIGHT = '#F4F6FA', LINE = '#DCE1EA', BLUE = '#2F7BD0';
  var GOOD = '#1E9E5A', WARN = '#D9822B', BAD = '#D64545', NONE = '#8A93A6', GOLD = '#B98A00';
  var TINT = { '#1E9E5A': '#E2F4EA', '#D9822B': '#FCEEDD', '#D64545': '#FBE3E3', '#8A93A6': '#ECEEF3', '#2F7BD0': '#E1EDFA', '#B98A00': '#FBF3D6', '#B8A13A': '#F6F1D8' };
  var RATING = { 'Good': GOOD, 'Watch': WARN, 'Concern': BAD, 'Not checked': NONE };
  var SEV = { 'High': BAD, 'Medium': WARN, 'Low': '#B8A13A' };
  var VERDICT = { 'Looks good': GOOD, 'Worth pursuing with checks': BLUE, 'Proceed with caution': WARN, 'Serious concerns': BAD, 'Not enough information': NONE };
  var STATE = { 'Permitted': GOOD, 'Conditions': GOOD, 'Rejected': BAD, 'Undecided': WARN, 'Withdrawn': NONE, 'Referred': NONE, 'Unresolved': NONE, 'Other': NONE };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function money(n) { return n == null || !isFinite(n) ? '-' : '£' + Math.round(n).toLocaleString('en-GB'); }
  function day(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? (+m[3]) + ' ' + MON[+m[2] - 1] + ' ' + m[1] : (iso || ''); }
  function cap(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; }
  function tc(s) {
    return String(s || '').toLowerCase().replace(/(^|[\s,(\-\/'&])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); })
      .replace(/\b([a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2})\b/gi, function (m) { return m.toUpperCase(); });
  }
  function addr(s) { return tc([s.saon, s.paon, s.street, s.town].filter(Boolean).join(', ')); }

  /* The app's icon: a yellow house with a tick, s points wide, top-left at (x, y). */
  function logo(p, x, y, s, onLight) {
    var k = s / 108, P = function (a, b) { return [x + a * k, y + b * k]; };
    if (onLight) p.rect(x, y, s, s, { fill: NAVY, r: s * 0.22 });
    p.poly([P(54, 27), P(81, 51), P(75, 51), P(75, 79), P(33, 79), P(33, 51), P(27, 51)], { fill: YELLOW });
    p.poly([P(66, 31), P(72, 31), P(72, 44), P(66, 38.7)], { fill: YELLOW });
    p.line(x + 42 * k, y + 62 * k, x + 51 * k, y + 70 * k, { color: NAVY, lw: 6 * k });
    p.line(x + 51 * k, y + 70 * k, x + 67 * k, y + 53 * k, { color: NAVY, lw: 6 * k });
  }

  function Doc(meta) {
    this.pdf = new Pdf();
    this.meta = meta;
    this.pageNo = 0;
    this.newPage();
  }
  Doc.prototype.newPage = function () {
    var p = this.pdf.addPage();
    this.pageNo++;
    if (this.pageNo > 1) {
      logo(p, M, 16, 15, true);
      p.text('My House Check', M + 21, 27, { size: 8.5, bold: true, color: INK });
      p.text(cap(this.meta.address || '', 70), W - M, 27, { size: 8, color: GREY, align: 'right' });
      p.line(M, 38, W - M, 38, { color: LINE, lw: 0.6 });
      this.y = 64;
    } else this.y = 40;
    p.line(M, H - 34, W - M, H - 34, { color: LINE, lw: 0.6 });
    p.text('A desk assessment from public data and your screenshots. Not a survey, a valuation or legal advice.', M, H - 21, { size: 7, color: GREY });
    p.text('Page ' + this.pageNo, W - M, H - 21, { size: 7.5, color: GREY, align: 'right' });
  };
  Doc.prototype.need = function (h) { if (this.y + h > H - 48) this.newPage(); };

  /* A section title with a coloured bar; pill = {text, color} on the right. */
  Doc.prototype.heading = function (title, color, pill, anchor) {
    this.need(56);
    this.y += 14;
    if (anchor) this.pdf.anchors[anchor] = { page: this.pdf.pages.length - 1, y: Math.max(0, this.y - 30) };
    this.pdf.rect(M, this.y - 12, 4, 16, { fill: color || YELLOW, r: 1.5 });
    this.pdf.text(title, M + 12, this.y, { size: 13.5, bold: true, color: INK });
    if (pill) this.pill(pill.text, W - M, this.y - 1, pill.color, 'right');
    this.y += 16;
  };
  Doc.prototype.sub = function (title, note) {
    this.need(40);
    this.y += 6;
    this.pdf.text(title.toUpperCase(), M, this.y, { size: 8, bold: true, color: GREY });
    if (note) this.pdf.text(note, W - M, this.y, { size: 7.5, color: GREY, align: 'right' });
    this.y += 17;
  };
  /* A small rounded label; align 'right' puts its right edge at x. Returns its width. */
  Doc.prototype.pill = function (text, x, y, color, align) {
    color = color || NONE;
    var w = widthOf(text, 7.5, true) + 12;
    if (align === 'right') x -= w;
    this.pdf.rect(x, y - 9, w, 12.5, { fill: TINT[color] || LIGHT, r: 6 });
    this.pdf.text(text, x + 6, y, { size: 7.5, bold: true, color: color });
    return w;
  };
  Doc.prototype.para = function (str, o) {
    o = o || {};
    var size = o.size || 9.5, lead = o.lead || size * 1.4, x = M + (o.indent || 0), maxW = (o.width || W - M - x);
    var lines = this.pdf.wrap(str, maxW, size, o.bold), self = this;
    lines.forEach(function (l) {
      self.need(lead);
      self.pdf.text(l, x, self.y, { size: size, bold: o.bold, color: o.color || INK });
      if (o.link) self.pdf.link(x, self.y - size, widthOf(l, size, o.bold), size + 3, o.link);
      self.y += lead;
    });
    this.y += o.after == null ? 3 : o.after;
  };
  /* A point with a coloured dot, a bold title, an optional label and its detail. */
  Doc.prototype.point = function (title, detail, color, tag) {
    var p = this.pdf, tw = tag ? widthOf(tag, 7.5, true) + 18 : 0;
    var tl = p.wrap(title, W - 2 * M - 16 - tw, 10, true), dl = detail ? p.wrap(detail, W - 2 * M - 16, 9, false) : [];
    this.need(tl.length * 13 + Math.min(dl.length, 3) * 12.5 + 8);
    p.rect(M + 1, this.y - 7.5, 7, 7, { fill: color, r: 3.5 });
    if (tag) this.pill(tag, W - M, this.y, color, 'right');
    var self = this;
    tl.forEach(function (l) { p.text(l, M + 16, self.y, { size: 10, bold: true, color: INK }); self.y += 13; });
    dl.forEach(function (l) { self.need(12.5); p.text(l, M + 16, self.y, { size: 9, color: '#3A4357' }); self.y += 12.5; });
    this.y += 6;
  };

  /*
   * A table. cols: [{title, w (share of the width), align: 'right'}]; rows: arrays of strings or
   * {text, bold, color, link}. The header is repeated on a new page.
   */
  Doc.prototype.table = function (cols, rows, o) {
    o = o || {};
    var p = this.pdf, self = this, total = W - 2 * M, size = o.size || 8.8, lead = size * 1.32;
    var widths = cols.map(function (c) { return c.w * total; });
    function header(first) {
      self.need(first ? 56 : 30);   // never leave a header alone at the foot of a page
      var x = M;
      cols.forEach(function (c, i) {
        p.text(c.title.toUpperCase(), c.align === 'right' ? x + widths[i] - 6 : x + 6, self.y, { size: 7, bold: true, color: GREY, align: c.align === 'right' ? 'right' : 'left' });
        x += widths[i];
      });
      p.line(M, self.y + 5, W - M, self.y + 5, { color: LINE, lw: 0.8 });
      self.y += 16;
    }
    header(true);
    rows.forEach(function (row, ri) {
      var cells = row.map(function (c, i) {
        var cell = typeof c === 'object' && c ? c : { text: c };
        cell.lines = p.wrap(String(cell.text == null ? '' : cell.text), widths[i] - 12, size, cell.bold);
        return cell;
      });
      var h = Math.max.apply(null, cells.map(function (c) { return c.lines.length; })) * lead + 7;
      if (self.y + h > H - 48) { self.newPage(); header(); }
      if (ri % 2 === 0) p.rect(M, self.y - size - 3, total, h, { fill: LIGHT });
      var x = M;
      cells.forEach(function (c, i) {
        var right = cols[i].align === 'right';
        c.lines.forEach(function (l, k) {
          var tx = right ? x + widths[i] - 6 : x + 6, ty = self.y + k * lead;
          var w = p.text(l, tx, ty, { size: size, bold: c.bold, color: c.color || (c.link ? BLUE : INK), align: right ? 'right' : 'left' });
          if (c.link) p.link(right ? tx - w : tx, ty - size, w, size + 3, c.link);
        });
        x += widths[i];
      });
      self.y += h;
    });
    this.y += 8;
  };

  /* Tiles: [{label, value, sub, color}], three to a row. */
  Doc.prototype.tiles = function (list) {
    var p = this.pdf, gap = 9, tw = (W - 2 * M - 2 * gap) / 3, self = this;
    // the tiles stay together on one page
    var total = 0;
    for (var r0 = 0; r0 < list.length; r0 += 3) total += gap + Math.max.apply(null, list.slice(r0, r0 + 3).map(function (t) {
      var nv = Math.min(2, p.wrap(t.value, tw - 22, 12, true).length), ns = Math.min(4, p.wrap(t.sub || '', tw - 22, 7.8, false).length);
      return 30 + nv * 15 + ns * 10.5 + 6 + (t.anchor ? 12 : 0);
    }));
    if (this.y + total > H - 48 && total < H - 112) this.newPage();
    for (var r = 0; r < list.length; r += 3) {
      var row = list.slice(r, r + 3), th = 0;
      row.forEach(function (t) {
        t.vl = p.wrap(t.value, tw - 22, 12, true).slice(0, 2);
        var sl = p.wrap(t.sub || '', tw - 22, 7.8, false);
        if (sl.length > 4) { sl = sl.slice(0, 4); sl[3] = sl[3].replace(/[\s,;:.]*\S*$/, '') + '…'; }
        t.sl = sl;
        th = Math.max(th, 30 + t.vl.length * 15 + t.sl.length * 10.5 + 6 + (t.anchor ? 12 : 0));
      });
      this.need(th + gap);
      row.forEach(function (t, i) {
        var x = M + i * (tw + gap), y = self.y;
        p.rect(x, y, tw, th, { fill: LIGHT, r: 7 });
        p.rect(x, y + 10, 3.5, th - 20, { fill: t.color || NONE, r: 1.5 });
        p.text(t.label.toUpperCase(), x + 12, y + 17, { size: 7, bold: true, color: GREY });
        t.vl.forEach(function (l, k) { p.text(l, x + 12, y + 34 + k * 15, { size: 12, bold: true, color: INK }); });
        t.sl.forEach(function (l, k) { p.text(l, x + 12, y + 34 + t.vl.length * 15 - 2 + k * 10.5, { size: 7.8, color: GREY }); });
        if (t.anchor) { p.text('See section ›', x + tw - 10, y + th - 9, { size: 7, bold: true, color: BLUE, align: 'right' }); p.link(x, y, tw, th, '#' + t.anchor); }
      });
      this.y += th + gap;
    }
    this.y += 4;
  };

  /* One planning application: reference (clickable), outcome, date and distance, what it is, where. */
  Doc.prototype.application = function (a) {
    var p = this.pdf, self = this;
    var desc = p.wrap(cap(a.description, 330), W - 2 * M - 12, 8.8, false), where = p.wrap(cap(a.address, 140), W - 2 * M - 12, 7.6, false);
    this.need(16 + desc.length * 11.5 + where.length * 10 + 8);
    var w = p.text(a.ref, M + 6, this.y, { size: 9.5, bold: true, color: BLUE });
    p.link(M + 6, this.y - 9.5, w, 12, a.url);
    var st = a.state || a.status || 'Unknown';
    this.pill(st, M + 14 + w, this.y - 0.5, STATE[st] || NONE);
    p.text([day(a.received), a.distanceM > 0 ? a.distanceM + ' m away' : ''].filter(Boolean).join(' · '), W - M - 6, this.y, { size: 8, color: GREY, align: 'right' });
    this.y += 13;
    desc.forEach(function (l) { p.text(l, M + 6, self.y, { size: 8.8, color: INK }); self.y += 11.5; });
    where.forEach(function (l) { p.text(l, M + 6, self.y, { size: 7.6, color: GREY }); self.y += 10; });
    p.line(M, this.y - 2, W - M, this.y - 2, { color: LINE, lw: 0.5 });
    this.y += 10;
  };

  /* A screenshot (JPEG data address), scaled to fit; starts a new page if it would be squeezed. */
  Doc.prototype.picture = function (dataUrl, maxW, maxH, caption) {
    var m = /^data:image\/jpe?g;base64,(.*)$/.exec(dataUrl || '');
    if (!m) return;
    var bin = atob(m[1]), size = jpegSize(bin);
    if (!size || !size.w || !size.h) return;
    var k = Math.min(maxW / size.w, maxH / size.h), w = size.w * k, h = size.h * k;
    var extra = caption ? 16 + 10 * Math.ceil(caption.length * 3.9 / (W - 2 * M)) : 10, room = H - 48 - this.y - extra;
    if (h > room) {
      if (room > 0.7 * h) { k = room / size.h; w = size.w * k; h = room; }
      else { this.newPage(); room = H - 48 - this.y - extra; if (h > room) { k = room / size.h; w = size.w * k; h = room; } }
    }
    var img = this.pdf.addJpeg(dataUrl, size.w, size.h), x = M + (W - 2 * M - w) / 2;
    this.pdf.image(img, x, this.y, w, h);
    this.pdf.rect(x, this.y, w, h, { stroke: LINE, lw: 0.6 });
    this.y += h + 6;
    if (caption) this.para(caption, { size: 7.8, color: GREY, after: 4 });
    this.y += 6;
  };

  var STEP = { postcode: 'Postcode', sales: 'Sale history', advert: 'Advert search', agent: 'Estate agent\'s page', broadband: 'Broadband', mobile: 'Mobile coverage', crime: 'Crime', schools: 'Schools', amenities: 'Amenities', transport: 'Transport', green: 'Green space', noise: 'Noise', neighbourhood: 'Neighbourhood', epc: 'EPC', planning: 'Planning applications', designations: 'Designations', flood: 'Flood risk', landfill: 'Historic landfill', hazards: 'Radon, subsidence and coal mining' };
  var EPC_COL = { A: '#008054', B: '#19B459', C: '#8DCE46', D: '#FFD500', E: '#FCAA65', F: '#EF8023', G: '#E9153B' };

  /* An EPC rating chart like the certificate's: bands A to G, with the current and potential ratings. */
  Doc.prototype.epcChart = function (c) {
    var p = this.pdf, rowH = 15, top, self = this;
    this.need(7 * rowH + 24);
    top = this.y;
    p.text('NOW', M + 330, top - 2, { size: 7, bold: true, color: GREY, align: 'center' });
    p.text('COULD BE', M + 410, top - 2, { size: 7, bold: true, color: GREY, align: 'center' });
    'ABCDEFG'.split('').forEach(function (b, i) {
      var y = top + 6 + i * rowH, w = 70 + i * 26;
      p.rect(M, y, w, rowH - 3, { fill: EPC_COL[b], r: 2 });
      p.text(b, M + w - 12, y + 9.5, { size: 9.5, bold: true, color: '#FFFFFF' });
      var label = function (x, txt, solid) {
        p.rect(x - 30, y - 0.5, 60, rowH - 2, solid ? { fill: EPC_COL[b], r: 3 } : { stroke: EPC_COL[b], lw: 1.2, r: 3 });
        p.text(txt, x, y + 9.5, { size: 9, bold: true, color: solid ? '#FFFFFF' : INK, align: 'center' });
      };
      if (c.band === b) label(M + 330, (c.score != null ? c.score + ' ' : '') + b, true);
      if (c.potentialBand === b) label(M + 410, (c.potentialScore != null ? c.potentialScore + ' ' : '') + b, false);
    });
    this.y = top + 6 + 7 * rowH + 10;
  };

  var RATE_COL = { 'Very good': GOOD, 'Good': GOOD, 'Average': WARN, 'Poor': BAD, 'Very poor': BAD };
  var RATE_ORDER = { 'Very poor': 0, 'Poor': 1, 'Average': 2, 'Good': 3, 'Very good': 4 };
  /* The certificate's breakdown: each part with its rating, worst first; running costs; improvements. */
  Doc.prototype.epcDetails = function (c) {
    if (c.features && c.features.length) {
      this.sub('Breakdown of the property\'s energy performance', 'as on the EPC register');
      this.table([{ title: 'Feature', w: 0.2 }, { title: 'Description', w: 0.58 }, { title: 'Rating', w: 0.22, align: 'right' }],
        c.features.map(function (f) {
          return [{ text: f.name, bold: true }, f.description, { text: f.rating || 'Not rated', bold: true, color: RATE_COL[f.rating] || GREY }];
        }));
    }
    if (c.insulation && c.insulation.length) {
      this.sub('Insulation', 'from the EPC');
      var INS_COL = function (t) { return /^Not insulated|Single glazed|Little/.test(t) ? BAD : /^Partly|Some insulation|Partly double|Secondary/.test(t) ? WARN : /^Insulated|Double|Triple/.test(t) ? GOOD : GREY; };
      this.table([{ title: 'Part', w: 0.2 }, { title: 'Insulation', w: 0.32 }, { title: 'On the certificate', w: 0.48 }],
        c.insulation.map(function (x) { return [{ text: x.part, bold: true }, { text: x.status, bold: true, color: INS_COL(x.status) }, x.description + (x.assumed ? '' : '')]; }));
      if (c.insulationSavings && c.insulationSavings.length) this.para('Heating demand the missing insulation adds, from the certificate: ' + c.insulationSavings.map(function (x) { return x.what + ' about ' + x.kwh.toLocaleString('en-GB') + ' kWh a year'; }).join('; ') + '.', { size: 8.5, color: GREY });
      if (c.insulation.some(function (x) { return x.assumed; })) this.para('"Assumed" means the assessor did not see it: a survey can confirm it.', { size: 8, color: GREY });
    }
    if (c.costs && Object.keys(c.costs).length) {
      this.sub('Energy running costs a year', 'at prices when the certificate was made');
      this.table([{ title: 'Use', w: 0.4 }, { title: 'Now', w: 0.3, align: 'right' }, { title: 'Could be', w: 0.3, align: 'right' }],
        Object.keys(c.costs).map(function (k) { return [k, { text: c.costs[k].current != null ? money(c.costs[k].current) : '', bold: true }, c.costs[k].potential != null ? money(c.costs[k].potential) : '']; }));
    }
    if (c.recommendations && c.recommendations.length) {
      this.sub('Improvements recommended on the EPC', 'in the order given');
      this.table([{ title: 'Improvement', w: 0.44 }, { title: 'Cost', w: 0.22 }, { title: 'Saving a year', w: 0.17, align: 'right' }, { title: 'Rating after', w: 0.17, align: 'right' }],
        c.recommendations.map(function (x, i) { return [(i + 1) + '. ' + x.title, okMoney(x.cost), okMoney(x.saving), { text: x.ratingAfter || '', bold: true }]; }));
    } else if (c.features && c.features.length) this.para('The certificate lists no recommended improvements.', { size: 9, color: GREY });
    var rows = [['Certificate date', c.date && day(c.date)], ['Total floor area', c.floorArea && c.floorArea + ' m²'], ['Property', [c.builtForm, c.propertyType].filter(Boolean).join(' ')], ['Built', c.ageBand], ['Main fuel', c.fuelName || c.fuel], ['Habitable rooms', c.rooms], ['Heated rooms', c.heatedRooms], ['Storeys', c.storeys], ['Extensions', c.extensions], ['Open fireplaces', c.fireplaces], ['Floor of the flat', c.flatLevel], ['Floors measured', Checks.floorsText(c)]];
    if (!(c.features && c.features.length)) rows = rows.concat([['Walls', c.walls], ['Roof', c.roof], ['Floor', c.floor], ['Windows', c.windows], ['Heating', c.heating], ['Hot water', c.hotWater]]);
    rows = rows.filter(function (r) { return r[1]; }).map(function (r) { return [{ text: r[0], color: GREY }, r[1]]; });
    if (c.url) rows.push([{ text: 'Certificate', color: GREY }, { text: c.certificate + ' (open it on the government register)', link: c.url, color: BLUE }]);
    else if (c.registerUrl) rows.push([{ text: 'Certificate', color: GREY }, { text: 'Find it on the government register', link: c.registerUrl, color: BLUE }]);
    if (rows.length) { this.sub('The certificate'); this.table([{ title: 'Item', w: 0.3 }, { title: 'Detail', w: 0.7 }], rows); }
  };

  Doc.prototype.epcSection = function (e) {
    if (e.raw) { this.para('The energy certificate could not be read.', { size: 9, color: BAD }); return; }
    var c = e.latest;
    if (!c) { this.para('No energy certificate matched this house (' + e.count + ' in the postcode).', { size: 9, color: GREY }); return; }
    this.epcChart(c);
    this.epcDetails(c);
  };
  var BAND = { 'High': 4, 'Medium': 3, 'Low': 2, 'Very low': 1, 'Very low or none': 0 };

  /* The six "at a glance" tiles from the data. */
  function glance(data) {
    data = data || {};
    var out = [], notChecked = function (label, step) {
      var st = data.steps && data.steps[step];
      if (st && st.state === 'na') return { label: label, value: 'Not open data', sub: 'Not available in ' + data.nation + ': where to check is at the end of the report', color: NONE };
      return { label: label, value: 'Not checked', sub: 'This check failed: see the app', color: NONE };
    };
    var s = data.sales, ws = null;   // prices found by a web search (older versions) are never shown
    if (!s && data.steps && data.steps.sales && data.steps.sales.state === 'na') {
      out.push(ws && ws.length ? { label: 'Last sold', value: money(ws[0].price), sub: ws[0].date + ' · found online (no open price records in ' + data.nation + ')', color: BLUE }
        : { label: 'Last sold', value: 'Not open data', sub: 'No open sale price records in ' + data.nation, color: NONE });
    }
    else if (!s) out.push(notChecked('Last sold', 'sales'));
    else if (s.house.length) {
      var last = s.house[0], first = s.house[s.house.length - 1];
      out.push({ label: 'Last sold', value: money(last.price), sub: day(last.date) + ' · ' + (s.house.length > 1 ? s.house.length + ' sales since ' + first.date.slice(0, 4) + ' (first ' + money(first.price) + ')' : 'the only sale on record'), color: BLUE });
    } else out.push({ label: 'Last sold', value: 'No sale found', sub: 'No recorded sale matched this house since 1995', color: NONE });
    if (s && s.byType.length && out[0].sub) { var t = s.byType[0]; out[0].sub += ' · nearby ' + t.type.toLowerCase() + ' median ' + money(t.median); }
    var e = data.epc;
    if (e && e.latest) {
      var c = e.latest, good = 'ABC'.indexOf(c.band) >= 0;
      out.push({ label: 'EPC', value: (c.band || '?') + (c.score != null ? ' (' + c.score + ')' : '') + (c.potentialBand ? ', could be ' + c.potentialBand : ''), sub: [c.date && 'Certificate ' + c.date.slice(0, 4), c.floorArea && c.floorArea + ' m²', cap(c.heating, 40)].filter(Boolean).join(' · '), color: good ? GOOD : 'DE'.indexOf(c.band) >= 0 ? WARN : BAD });
    } else if (e) out.push({ label: 'EPC', value: e.raw ? 'Not read' : 'Not found', sub: e.raw ? 'The register answer could not be read' : 'No certificate matched this house', color: NONE });
    else if (!s) out.push(notChecked('Prices nearby', 'sales'));
    else if (s.byType.length) {
      var t2 = s.byType[0];
      out.push({ label: 'Prices nearby', value: money(t2.median), sub: 'Median of ' + t2.count + ' ' + t2.type.toLowerCase() + ' sale' + (t2.count > 1 ? 's' : '') + ' within about 1 km, last 3 years', color: BLUE });
    } else out.push({ label: 'Prices nearby', value: 'Not available', sub: s.nearError ? cap(s.nearError, 70) : 'No nearby sales found', color: NONE });
    var pl = data.planning;
    if (!pl) out.push(notChecked('Planning', 'planning'));
    else {
      var pending = pl.house.concat(pl.postcode, pl.nearby || []).filter(function (a) { return a.state === 'Undecided'; }).length;
      out.push({ label: 'Planning', value: pl.house.length + ' at the house', sub: pl.postcode.length + ' more in the postcode' + (pl.postcodeSince ? ' since ' + pl.postcodeSince.slice(0, 4) : '') + ' · ' + (pl.major || []).length + ' larger developments' + (pending ? ' · ' + pending + ' undecided' : ''), color: pending ? WARN : BLUE });
    }
    var f = data.flood;
    if (!f) out.push(notChecked('Flood risk', 'flood'));
    else {
      var srcs = [f.rivers, f.surface].filter(Boolean), worst = 0, near = null, at = false;
      srcs.forEach(function (x) { worst = Math.max(worst, BAND[x.band] != null ? BAND[x.band] : 2); if (x.at) at = true; if (x.map && x.map.nearestM != null) near = near == null ? x.map.nearestM : Math.min(near, x.map.nearestM); });
      var value = worst <= 1 ? 'Very low' : srcs.map(function (x) { return (x.source === 'Surface water' ? 'Surface water ' : 'Rivers ') + x.band.toLowerCase(); }).join(', ');
      out.push({ label: 'Flood risk', value: value, sub: 'Rivers, sea and surface water · ' + (near == null ? 'no mapped flood area within 150 m' : 'nearest mapped area ' + near + ' m'), color: worst >= 3 ? BAD : worst === 2 || at || (near != null && near < 30) ? WARN : GOOD });
    }
    var d = data.designations;
    if (!d) out.push(notChecked('Designations', 'designations'));
    else {
      var labels = function (list) { return list.map(function (e) { return e.label.replace(/ \(.*\)$/, ''); }).filter(function (v, i, a) { return a.indexOf(v) === i; }); };
      out.push({ label: 'Designations', value: d.here.length ? cap(labels(d.here).join(', '), 40) : 'None at the house', sub: d.near.length ? 'Within 250 m: ' + cap(labels(d.near).join(', '), 80) : 'None found within 250 m', color: d.here.length ? WARN : GOOD });
    }
    var l = data.landfill;
    if (!l) out.push(notChecked('Historic landfill', 'landfill'));
    else if (!l.length) out.push({ label: 'Historic landfill', value: 'None', sub: 'No historic landfill within 1 km', color: GOOD });
    else out.push({ label: 'Historic landfill', value: l[0].distanceM != null ? l[0].distanceM + ' m away' : 'Nearby', sub: cap(tc(l[0].name), 40) + (l.length > 1 ? ' · ' + l.length + ' sites within 1 km' : ''), color: l[0].distanceM < 250 ? BAD : l[0].distanceM < 500 ? WARN : GOOD });
    return out;
  }

  /** Restrictions on changes: the AI's list plus designations and planning records that restrict changes. */
  /** Every restriction on changes: the AI's, designations at the house, permitted development signs, other records. */
  function restrictionsList(r, data) {
    var list = ((r && r.restrictions) || []).slice();
    ((data && data.designations && data.designations.here) || []).forEach(function (x) {
      if (/article 4|conservation|listed|tree|green belt|national landscape|aonb|national park/i.test(x.label)) list.push({ restriction: x.label + (x.name ? ': ' + x.name : ''), detail: '', source: 'Public planning data', certainty: 'Confirmed' });
    });
    if (data) Checks.pdSignals(data).forEach(function (x) { list.push(x); });
    var re = /open[- ]plan|no (fence|wall|extension)/i;
    ((data && data.planning && data.planning.house) || []).concat((data && data.planning && data.planning.postcode) || []).forEach(function (a) {
      if (re.test(a.description)) list.push({ restriction: 'Planning record mentions a restriction', detail: a.ref + ': ' + a.description, source: 'Planning record', certainty: 'To check' });
    });
    var seen = {};
    return list.filter(function (x) { var k = String(x.restriction).toLowerCase().slice(0, 40) + String(x.detail || '').slice(0, 20); if (seen[k]) return false; seen[k] = 1; return true; });
  }
  function restrictionsData(d, r, data) {
    var list = restrictionsList(r, data);
    if (!list.length) d.para('None found in the records. Ask your solicitor to check the title, covenants and the planning conditions on the house.', { color: GREY, size: 9 });
    var col = { Confirmed: BAD, Likely: WARN, 'To check': GOLD };
    list.forEach(function (x) { d.point(x.restriction, [x.detail, x.source && '(' + x.source + ')'].filter(Boolean).join(' '), col[x.certainty] || GOLD, x.certainty || 'To check'); });
    if (data && data.designations) designationsData(d, data);
  }

  /** Schools, crime, broadband and mobile, running costs and insurance: the facts as found. */
  /** Council tax (or rates): band, the council's yearly charge and every band, linked to the official band search. */
  function councilTaxPdf(data, inp) {
    var v = Checks.councilTaxView(data, inp || {}), t = Checks.councilTaxLines(v);
    return [[{ text: t.label, color: GREY }, { text: t.value, bold: true, link: v.lookup }],
      [{ text: '', color: GREY }, { text: t.detail + '.' + (t.all ? ' ' + t.all + '.' : ''), color: GREY }]];
  }

  /** A section's findings, without those that repeat its summary (most of their words already in it). */
  function newFindings(x) {
    var STOP = /^(were|was|are|this|that|with|within|over|from|into|than|they|their|there|have|has|been|total|period|about|which|also|some|more|most|only|house|property)$/;
    var words = function (t) {
      return String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(function (w) { return w.length > 3 && !STOP.test(w); })
        .map(function (w) { return w.replace(/(ing|ed|es|s)$/, '').replace(/^report$/, 'record'); });
    };
    var seen = {}; words(x.summary).forEach(function (w) { seen[w] = 1; });
    return (x.findings || []).filter(function (f) {
      var w = words(f.text);
      if (!w.length) return false;
      var known = w.filter(function (v) { return seen[v]; }).length;
      w.forEach(function (v) { seen[v] = 1; });
      return known / w.length < 0.6;
    });
  }

  /** The crime rating, the crimes by type and the streets with most crimes (the full list stays in the app). */
  function crimePdf(d, cr) {
    var crl = cr.rate && Checks.crimeRateLines ? Checks.crimeRateLines(cr.rate) : null;
    if (crl) {
      d.sub('Compared with the county and the country');
      d.para(crl.head, { size: 10, bold: true });
      if (crl.rows.length) d.table([{ title: 'Area', w: 0.42 }, { title: 'Crimes per 1,000 a year', w: 0.2, align: 'right' }, { title: 'Near the house is', w: 0.38 }],
        crl.rows.map(function (r) { return [r[0] + (r[3] ? '\n' + r[3] : ''), { text: String(r[1]), bold: true }, r[2] ? { text: r[2], bold: true, color: r[2] === 'Low' || r[2] === 'Below average' ? GOOD : r[2] === 'Above average' ? WARN : BAD } : '']; }));
      d.para(crl.note, { size: 8, color: GREY });
      d.sub('Crimes within ' + cr.radiusM + ' m');
    }
    d.table([{ title: 'Type, ' + cr.months + ' months to ' + cr.to + ', within ' + cr.radiusM + ' m', w: 0.75 }, { title: 'Count', w: 0.25, align: 'right' }],
      cr.byCategory.slice(0, 14).map(function (c) { return [c.category, { text: String(c.count), bold: true }]; })
        .concat([[{ text: 'Total', bold: true }, { text: String(cr.total), bold: true }], [{ text: 'Burglary or vehicle crime within 150 m', color: GREY }, { text: String(cr.near150), bold: true }]]));
    if (cr.streets.length) {
      d.sub('Streets where most crimes were recorded');
      d.table([{ title: 'Street (nearest public point)', w: 0.75 }, { title: 'Crimes', w: 0.25, align: 'right' }],
        cr.streets.slice(0, 5).map(function (x) { return [String(x.street).replace(/^On or near\s+/i, ''), { text: String(x.count), bold: true }]; }));
    }
    if ((cr.list || []).length) d.para((cr.list.length === 1 ? 'The crime' : 'Every one of the ' + cr.list.length + ' crimes') + ' (date, street, distance and outcome) is listed in the app under Crime.', { size: 8, color: GREY });
    d.para('Public police data. Each crime is placed at the nearest public point to protect privacy, so the street and distance are approximate.', { size: 8, color: GREY });
  }

  /* ------------------------------------------------------------------ the data under each topic */
  function salesData(d, data) {
    var ws = null;
    if (!data.sales && ws && ws.length) {
      d.sub('Past sale prices (found online)');
      d.table([{ title: 'Date', w: 0.25 }, { title: 'Price', w: 0.25, align: 'right' }, { title: 'Found on', w: 0.5 }], ws.map(function (x) { return [x.date, { text: money(x.price), bold: true }, { text: x.source.replace(/^https:\/\/(www\.)?/, '').slice(0, 60), link: x.source, color: BLUE }]; }));
    }

    var s = data.sales;
    if (s) {
      d.sub('Sales of this house', 'HM Land Registry');
      if (s.house.length) d.table([{ title: 'Date', w: 0.2 }, { title: 'Details', w: 0.58 }, { title: 'Price', w: 0.22, align: 'right' }],
        s.house.map(function (x) { return [day(x.date), [x.type, x.tenure, x.newBuild ? 'new build' : '', x.standard ? '' : 'not a standard sale'].filter(Boolean).join(', '), { text: money(x.price), bold: true }]; }));
      else d.para('No sale matched. The house may not have sold since 1995, or its address is recorded differently.', { color: GREY, size: 9 });
      d.sub('Sales in the postcode' + (s.postcodeSince ? ', last 10 years' : ''), s.postcode.length > 30 ? 'latest 30 of ' + s.postcode.length : '');
      if (s.postcode.length) d.table([{ title: 'Date', w: 0.17 }, { title: 'Address', w: 0.5 }, { title: 'Type', w: 0.15 }, { title: 'Price', w: 0.18, align: 'right' }],
        s.postcode.slice(0, 30).map(function (x) { return [day(x.date), addr(x), x.type, { text: money(x.price), bold: true }]; }));
      else d.para('None found.', { color: GREY, size: 9 });
      d.sub('Nearby sales, last 3 years (about 1 km)');
      if (s.byType.length) d.table([{ title: 'Type', w: 0.34 }, { title: 'Sales', w: 0.14, align: 'right' }, { title: 'Median', w: 0.22, align: 'right' }, { title: 'Range', w: 0.3, align: 'right' }],
        s.byType.map(function (t) { return [t.type, String(t.count), { text: money(t.median), bold: true }, money(t.min) + ' to ' + money(t.max)]; }));
      else d.para('Not available' + (s.nearError ? ': ' + s.nearError : '.'), { color: GREY, size: 9 });
    }

  }
  function planningData(d, data) {
    var pl = data.planning;
    if (pl) {
      if (pl.register) d.para((pl.council || 'The council') + '\'s planning register: ' + pl.register, { size: 8.5, color: BLUE, link: pl.register });
      d.sub('This house, all years');
      if (pl.house.length) pl.house.forEach(function (a) { d.application(a); }); else d.para('None matched in the public planning records. Older records can be missing: check the council\'s register.', { color: GREY, size: 9 });
      d.sub('Rest of the postcode' + (pl.postcodeSince ? ', since ' + day(pl.postcodeSince) : ''));
      if (pl.postcode.length) pl.postcode.forEach(function (a) { d.application(a); }); else d.para('None.', { color: GREY, size: 9 });
      if (pl.nearby && pl.nearby.length) { d.sub('Neighbours within 250 m'); pl.nearby.slice(0, 20).forEach(function (a) { d.application(a); }); }
      d.sub('Larger developments', 'within 2 km in the last 7 years');
      if ((pl.major || []).length) pl.major.slice(0, 20).forEach(function (a) { d.application(a); }); else d.para(pl.majorError ? 'Not available.' : 'None found.', { color: GREY, size: 9 });
    }

  }
  function designationsData(d, data) {
    var des = data.designations;
    if (des) {
      d.sub('Designations');
      var rows = des.here.map(function (e) { return [e.label, e.name || e.reference || '', { text: 'At the house', bold: true }]; })
        .concat(des.near.map(function (e) { return [e.label, e.name || e.reference || '', e.distanceM != null ? e.distanceM + ' m' : 'Within 250 m']; }));
      if (rows.length) d.table([{ title: 'Designation', w: 0.42 }, { title: 'Name', w: 0.38 }, { title: 'Where', w: 0.2, align: 'right' }], rows);
      else d.para('None found at the house or within 250 m. Coverage varies by council.', { color: GREY, size: 9 });
    }

  }
  function floodData(d, data, pics) {
    var f = data.flood;
    if (f) {
      var maps = (pics && pics.flood) || [];
      if (maps.length && maps[0].wide) {
        maps.forEach(function (m) { d.picture(m.data, W - 2 * M, 320, m.label + ' Map data © Google; flood risk from public data.'); });
      } else if (maps.length) {
        var mw = 200;
        d.need(mw + 30);
        maps.slice(0, 2).forEach(function (m, i) {
          var bin = atob(String(m.data).split(',')[1] || ''), sz = jpegSize(bin);
          if (!sz) return;
          var x = M + i * (mw + 12), img = d.pdf.addJpeg(m.data, sz.w, sz.h);
          d.pdf.image(img, x, d.y, mw, mw);
          d.pdf.rect(x, d.y, mw, mw, { stroke: LINE, lw: 0.6 });
          d.pdf.text(m.label, x, d.y + mw + 12, { size: 8, bold: true, color: INK });
        });
        d.y += mw + 22;
        d.para('Each map is 300 m across with the house at the red dot; the dashed ring is 50 m. Coloured areas are mapped flood risk (any band).', { size: 7.8, color: GREY, after: 6 });
      }
      var pos = data.position;
      d.para(pos && pos.source === 'address' ? 'The red dot is the house\'s exact address' + (pos.movedM != null ? ' (' + pos.movedM + ' m from the postcode centre)' : '') + '.' : 'The red dot is the centre of the postcode, so it can be off the house; distances are measured from it.', { size: 8, color: GREY });
      d.table([{ title: 'Source', w: 0.3 }, { title: 'At the house', w: 0.3 }, { title: 'Nearest mapped flood area', w: 0.4, align: 'right' }],
        [f.rivers, f.surface].filter(Boolean).map(function (x) { return [x.source, { text: x.band, bold: true }, x.map ? (x.map.nearestM == null ? 'None within 150 m' : x.map.nearestM + ' m') : '-']; }));
      d.para('Flood warning or alert areas within 1.5 km: ' + (f.areas.length ? f.areas.map(function (a) { return a.name; }).join('; ') : 'none.'), { size: 8.5, color: GREY });
    }
  }
  function groundData(d, data, pics) {
    if (data.landfill) {
      d.sub('Historic landfill within 1 km');
      if (data.landfill.length) {
        var map = pics && pics.landfill;
        if (map && map.data) d.picture(map.data, W - 2 * M, 470, map.label);
        d.table([{ title: 'No.', w: 0.08 }, { title: 'Site', w: 0.34 }, { title: 'Distance', w: 0.14, align: 'right' }, { title: 'Waste', w: 0.28 }, { title: 'Years used', w: 0.16 }],
          data.landfill.slice(0, 10).map(function (l, i) { return [{ text: String(i + 1), bold: true }, tc(l.name), { text: l.distanceM != null ? (l.distanceM === 0 ? 'Under the house' : l.distanceM + ' m') : '-', bold: true, color: l.distanceM != null && l.distanceM < 250 ? WARN : INK }, { text: l.waste || 'Not recorded', color: GREY }, { text: l.years || 'Not recorded', color: GREY }]; }));
        d.para('Distances are in a straight line from the house to the nearest edge of each site. Environment Agency historic landfill records (Natural Resources Wales in Wales). A site under about 250 m away is worth asking your solicitor about (an environmental search).', { size: 7.8, color: GREY, after: 6 });
      } else d.para('None found.', { color: GREY, size: 9 });
    }
  }
  /** Radon, clay subsidence and coal mining (ground); floods recorded within 250 m (flood). */
  function hazardRows(hz) {
    var rows = [];
    if (hz.radon) rows.push([{ text: 'Radon (1 km square)', color: GREY }, { text: 'Band ' + hz.radon.band + ' of 6', bold: true, color: hz.radon.band >= 4 ? BAD : hz.radon.band >= 2 ? WARN : GOOD }, hz.radon.homes + ' of homes above the action level. ' + hz.radon.meaning + '.']);
    if (hz.clay) rows.push([{ text: 'Clay subsidence, 2030s', color: GREY }, { text: hz.clay.class, bold: true, color: hz.clay.class === 'Probable' ? BAD : hz.clay.class === 'Possible' ? WARN : GOOD }, hz.clay.meaning + '.']);
    if (hz.coal) rows.push([{ text: 'Coal mining', color: GREY }, { text: hz.coal.highRisk ? 'High risk area' : hz.coal.reporting ? 'Coal mining area' : 'Outside the coalfield', bold: true, color: hz.coal.highRisk ? BAD : hz.coal.reporting ? WARN : GOOD }, hz.coal.meaning + '.']);
    else if (hz.coalNote) rows.push([{ text: 'Coal mining', color: GREY }, { text: 'Not checked', color: GREY }, { text: hz.coalNote.text, color: BLUE, link: hz.coalNote.url }]);
    return rows;
  }
  function pastFloodData(d, hz) {
    var pf = hz && hz.pastFlood;
    if (!pf) { if (hz && hz.pastFloodNote) d.para('Past flooding: not open data here. ' + hz.pastFloodNote, { size: 8.5, color: GREY }); return; }
    d.sub('Past flooding within 250 m');
    if (!pf.count) { d.para('No flood recorded within 250 m in the Environment Agency\'s records.', { size: 9 }); return; }
    d.para(pf.atHouse ? 'A recorded flood covers the house itself.' : pf.count + ' recorded flood' + (pf.count > 1 ? 's' : '') + ' within 250 m; the nearest ' + pf.nearestM + ' m away.', { size: 9.5, color: pf.atHouse ? BAD : INK });
    d.table([{ title: 'Flood', w: 0.34 }, { title: 'Date', w: 0.18 }, { title: 'Source and cause', w: 0.33 }, { title: 'Distance', w: 0.15, align: 'right' }],
      pf.floods.map(function (f) { return [f.name || 'Recorded flood', f.start ? f.start + (f.end && f.end !== f.start ? ' to ' + f.end : '') : '', [f.source, f.cause].filter(Boolean).join('; '), f.at ? 'At the house' : f.distanceM + ' m']; }));
  }

  function schoolsData(d, data) {
    var sc = data.schools;
    if (sc && (sc.primary.length || sc.secondary.length)) {
      var srow = function (o) {
        return [{ text: o.name, bold: true, link: o.inspectUrl || o.ofstedUrl }, [o.type, o.ages, o.religion].filter(Boolean).join(', '), o.distanceM >= 1000 ? (o.distanceM / 1000).toFixed(1) + ' km' : o.distanceM + ' m', { text: (o.ofsted || (o.inspector && o.inspector !== 'Ofsted' ? 'See ' + o.inspector : 'No grade')) + (o.ofstedDate ? ' (' + o.ofstedDate.slice(0, 4) + ')' : ''), bold: !!o.ofsted && o.ofsted.length < 30 }];
      };
      var cols = [{ title: 'School', w: 0.3 }, { title: 'Type and ages', w: 0.24 }, { title: 'Distance', w: 0.1, align: 'right' }, { title: 'Inspection', w: 0.36 }];
      if (sc.primary.length) { d.sub('Primary'); d.table(cols, sc.primary.map(srow)); }
      if (sc.secondary.length) { d.sub('Secondary'); d.table(cols, sc.secondary.map(srow)); }
      if (sc.other.length) { d.sub('Other schools'); d.table(cols, sc.other.map(srow)); }
      d.para('Straight-line distances. Catchment areas are set by the council and change every year: check each school\'s last allocation distance with the council. Names link to the ' + (sc.inspector || 'Ofsted') + ' reports.', { size: 8, color: GREY });
    }
  }
  function broadbandData(d, data) {
    if (data.broadband || data.mobile) {
      var bb = data.broadband;
      if (bb) d.para(bb.house ? 'Broadband at the house: ' + bb.house.tier + ', up to ' + bb.house.down + ' Mbit/s download and ' + bb.house.up + ' Mbit/s upload.' : 'Broadband (house not matched): up to ' + bb.postcodeBest + ' Mbit/s in the postcode; slowest ' + bb.postcodeWorst + ' Mbit/s.', { size: 9.5 });
      var mo = data.mobile;
      if (mo) {
        var ops = mo.operators, mcols = ['Coverage', '4G indoor', '4G outdoor', '5G outdoor', 'Calls indoor'].filter(function (c) { return Object.keys(ops).some(function (o) { return ops[o][c]; }); });
        if (mcols.length) d.table([{ title: mo.matched ? 'At the house' : 'In the postcode', w: 0.24 }].concat(mcols.map(function (c) { return { title: c, w: 0.76 / mcols.length }; })),
          Object.keys(ops).map(function (o) { return [{ text: o, bold: true }].concat(mcols.map(function (c) { var v = ops[o][c] || '-'; return { text: v, color: v === 'Likely' || /^Good indoors/.test(v) ? GOOD : v === 'Limited' || /^Good outdoors/.test(v) ? WARN : v === 'None' || v === 'Weak' || /^(Variable|Poor)/.test(v) ? BAD : GREY }; })); }));
        if (mo.headline) d.para(mo.headline + '. Ofcom scores 4G and 5G together for each network.', { size: 8.5, color: GREY });
      }
      d.para('Predicted coverage from public data.', { size: 8, color: GREY });
    }
  }
  function costsData(d, data, inp) {
    var ct = data.location ? councilTaxPdf(data, inp) : null, epc = data.epc && data.epc.latest, ins = data.insurance;
    if (ct || ins || (epc && epc.costs && Object.keys(epc.costs).length)) {
      var rows = [];
      if (ct) rows = rows.concat(ct);
      if (epc && epc.costs && Object.keys(epc.costs).length) {
        var tot = Object.keys(epc.costs).reduce(function (t, k) { return t + (epc.costs[k].current || 0); }, 0);
        rows.push([{ text: 'Energy', color: GREY }, 'About ' + money(tot) + ' a year for heating, hot water and lighting (EPC estimate at ' + (epc.date ? epc.date.slice(0, 4) : 'its') + ' prices)' + (epc.fuel ? '; ' + epc.fuel : '') + '.']);
      }
      if (ins) rows.push([{ text: 'Home insurance', color: GREY }, 'No quote is possible from public data. UK average ' + money(ins.average.combined) + ' a year for buildings and contents (' + ins.average.source + ', ' + ins.average.period + ').']);
      d.table([{ title: 'Cost', w: 0.25 }, { title: 'Detail', w: 0.75 }], rows);
      if (ins && ins.factors.length) {
        d.sub('What will affect the insurance price');
        ins.factors.forEach(function (x) { d.para('•  ' + x.factor + ' (' + x.effect.toLowerCase() + '): ' + x.detail, { indent: 6, size: 9, after: 2 }); });
      }
    }
  }
  /** One part of Living here: its line, its table and where the figures come from. */
  function livingTable(d, title, l) {
    d.sub(title);
    if (l.head) d.para(l.head, { size: 10, bold: true });
    d.table([{ title: title, w: 0.38 }, { title: '', w: 0.62 }], l.rows.map(function (r) { return [{ text: r[0], color: GREY }, r[1]]; }));
    d.para(l.note, { size: 8, color: GREY });
  }

  /** Stations and bus stops near the house. */
  function transportData(d, trl) {
    d.sub('Transport');
    d.para(trl.head, { size: 10, bold: true });
    d.table([{ title: 'Transport', w: 0.3 }, { title: 'Nearest', w: 0.7 }], trl.rows.map(function (r) { return [{ text: r[0], color: GREY }, r[1]]; }));
    d.para(trl.note, { size: 8, color: GREY });
  }

  /** Everyday amenities: nearest of each, and how many within a 10-minute walk. */
  function amenitiesData(d, aml) {
    d.para(aml.head, { size: 10, bold: true });
    d.table([{ title: 'Amenity', w: 0.24 }, { title: 'Nearest', w: 0.38 }, { title: 'Distance', w: 0.24 }, { title: 'In 10 min', w: 0.14, align: 'right' }],
      aml.rows.map(function (r) { return [{ text: r[0], color: GREY }, r[1], r[2], { text: r[3], bold: true }]; }));
    d.para(aml.note, { size: 8, color: GREY });
  }

  /**
   * The AI's history kept to this house's advert events (listed, reduced, under offer, withdrawn).
   * The HM Land Registry tables show every sale (this house, the postcode, nearby), so sales are
   * dropped here even when none matched this house: the AI sometimes lists the neighbours' sales.
   * Without sale records (that check failed) the AI history is shown whole.
   */
  function otherPriceEvents(history, sales) {
    if (!sales) return history || [];
    var digits = function (x) { return String(x || '').replace(/[^0-9]/g, ''); };
    var paid = {};
    ['house', 'postcode', 'nearby'].forEach(function (k) { (sales[k] || []).forEach(function (x) { paid[digits(x.price)] = true; }); });
    return (history || []).filter(function (h) {
      var ev = String(h.event || '');
      if (/sale records|land registry|price paid|public records/i.test(h.source || '')) return false;
      if (/list|reduc|price (change|cut|drop|increase|rise)|under offer|\bstc\b|agreed|withdrawn|back on|for sale|marketed|added/i.test(ev)) return true;
      if (/\bsales?\b|\bsold\b|completion|completed|transfer/i.test(ev)) return false;
      var pr = digits(h.price);
      return !(pr && paid[pr]);
    });
  }

  /* ------------------------------------------------------------------ room sizes from the floor plan */

  /** The area of a room in m²: the AI's figure, else worked out from "4.2 x 3.1 m" or "13'9" x 10'2"". Also the two sides in metres. */
  function roomSize(x) {
    var t = String((x && x.size) || ''), m, a = null, b = null;
    if ((m = /(\d+(?:[.,]\d+)?)\s*m?\s*[x×by]+\s*(\d+(?:[.,]\d+)?)\s*m\b/i.exec(t))) { a = parseFloat(m[1].replace(',', '.')); b = parseFloat(m[2].replace(',', '.')); }
    else if ((m = /(\d+)\s*['’]\s*(?:(\d+)\s*(?:"|”|''))?\s*[x×by]+\s*(\d+)\s*['’]\s*(?:(\d+)\s*(?:"|”|''))?/i.exec(t))) {
      a = (+m[1] + (+m[2] || 0) / 12) * 0.3048; b = (+m[3] + (+m[4] || 0) / 12) * 0.3048;
    }
    var area = x && typeof x.area_m2 === 'number' && x.area_m2 > 0 ? x.area_m2 : a && b ? a * b : null;
    return { area: area == null ? null : Math.round(area * 10) / 10, short: a && b ? Math.min(a, b) : null };
  }

  /** What kind of room it is, from its name. */
  function roomKind(name) {
    var n = String(name || '').toLowerCase();
    if (/garage|car ?port/.test(n)) return 'garage';
    if (/en[\s-]?suite|bath|shower|wet ?room/.test(n)) return 'bathroom';
    if (/\bw\.?c\b|cloak|toilet/.test(n)) return 'wc';
    if (/kitchen/.test(n)) return /din|family|breakfast|living|open/.test(n) ? 'kitchendiner' : 'kitchen';
    if (/bed|principal|master|nursery|box ?room/.test(n)) return 'bedroom';
    if (/study|office|den\b/.test(n)) return 'study';
    if (/dining/.test(n)) return 'dining';
    if (/living|sitting|lounge|reception|family|snug|drawing|garden room|conservatory/.test(n)) return 'living';
    if (/hall|landing|utility|store|boot|porch|cupboard|loft|stairs|lobby/.test(n)) return 'other';
    return 'other';
  }

  // [below this: compact, below this: good, else large] in m²
  var ROOM_SCALE = {
    living: [12, 20, 'Compact living room', 'Good-sized living room', 'Spacious living room'],
    kitchen: [7, 12, 'Compact kitchen', 'Good-sized kitchen', 'Large kitchen'],
    kitchendiner: [15, 25, 'Compact kitchen diner', 'Good-sized kitchen diner', 'Large kitchen diner'],
    dining: [9, 14, 'Compact dining room', 'Good-sized dining room', 'Large dining room'],
    bathroom: [3.5, 6, 'Compact bathroom', 'Good-sized bathroom', 'Large bathroom'],
    study: [5, 9, 'Small study (desk only)', 'Good-sized study', 'Large study, could be a bedroom']
  };

  /** One room judged for its type; bedrooms against the national space standard (single 7.5 m², double 11.5 m²). */
  function judgeRoom(x) {
    var k = roomKind(x.room), sz = roomSize(x), a = sz.area, v = { kind: k, area: a, verdict: '', level: '' };
    if (a == null) return v;
    if (k === 'bedroom') {
      if (a < 7.5) { v.verdict = 'Below the single bedroom standard'; v.level = 'bad'; }
      else if (a < 11.5) { v.verdict = 'Single bedroom'; v.level = 'ok'; v.bed = 'single'; }
      else if (a < 15) { v.verdict = 'Double bedroom'; v.level = 'good'; v.bed = 'double'; }
      else { v.verdict = 'Large double bedroom'; v.level = 'good'; v.bed = 'double'; }
      if (a < 7.5) v.bed = 'small';
      if (sz.short != null && sz.short < 2.15) { v.verdict += ', narrow (under 2.15 m)'; v.level = 'bad'; }
      else if (v.bed === 'double' && sz.short != null && sz.short < 2.55) v.verdict += ', narrow for a double (under 2.55 m)';
    } else if (k === 'garage') {
      v.verdict = sz.short == null ? 'Garage' : sz.short >= 3 ? 'Room for a car and to open its doors' : sz.short >= 2.6 ? 'Fits a car, tight to open doors' : 'Too narrow for most cars';
      v.level = sz.short == null || sz.short >= 2.6 ? 'ok' : 'bad';
    } else if (ROOM_SCALE[k]) {
      var sc = ROOM_SCALE[k];
      v.verdict = a < sc[0] ? sc[2] : a < sc[1] ? sc[3] : sc[4]; v.level = a < sc[0] ? 'ok' : 'good';
    }
    return v;
  }

  /** The room table with a verdict for each room, and a summary: bedrooms by size and the rooms' total against the EPC floor area. */
  function roomAnalysis(rooms, epcArea) {
    rooms = rooms || [];
    var rows = rooms.map(function (x) { var j = judgeRoom(x); return { room: x.room, size: x.size || '', area: j.area, kind: j.kind, verdict: j.verdict, level: j.level, bed: j.bed, note: x.note || '' }; });
    var beds = rows.filter(function (x) { return x.kind === 'bedroom'; }), sum = 0, measured = 0;
    rows.forEach(function (x) { if (x.area != null && x.kind !== 'garage') { sum += x.area; measured++; } });
    var lines = [];
    if (beds.length) {
      var dbl = beds.filter(function (x) { return x.bed === 'double'; }).length, sgl = beds.filter(function (x) { return x.bed === 'single'; }).length,
        small = beds.filter(function (x) { return x.bed === 'small'; }).length, unk = beds.length - dbl - sgl - small;
      lines.push(beds.length + ' bedroom' + (beds.length > 1 ? 's' : '') + ' on the plan: ' + [dbl && dbl + ' double', sgl && sgl + ' single', small && small + ' below the single standard', unk && unk + ' not measured'].filter(Boolean).join(', ') +
        ' (national space standard: single at least 7.5 m², double at least 11.5 m²).');
    }
    if (measured) lines.push('The ' + measured + ' measured room' + (measured > 1 ? 's' : '') + ' add up to ' + Math.round(sum) + ' m²' + (epcArea ? ' of the ' + epcArea + ' m² on the energy certificate' + (sum <= epcArea ? ' (halls, landings, stairs and cupboards make up the rest)' : '') : '') + '; the garage is not counted.');
    return { rows: rows, lines: lines };
  }

  /** A money cell, blank when an older check saved it unreadable. */
  function okMoney(v) { var t = v == null ? '' : String(v); return /object Object/.test(t) ? '' : t; }

  /** Key facts with the council tax row from the app (the official band or "not confirmed"), never the AI's own reading. */
  function councilFacts(facts, ctl) {
    if (!ctl || ctl.label !== 'Council tax') return facts || [];
    return (facts || []).map(function (f) {
      if (!/council\s*tax/i.test(f.label || '')) return f;
      return { label: 'Council tax', value: ctl.value, source: ctl.confirmed ? 'official band, entered' : 'not confirmed: official band search' };
    });
  }

  /** A failed check's reason in plain words: no server replies, codes or web addresses in the report. */
  function cleanReason(step, text) {
    var t = String(text || '');
    if (step === 'advert') return /search key|web search|not free/i.test(t) ? 'advert not checked: add a free web search key in the app\'s Settings' : 'advert not checked this time';
    if (/\b429\b|quota|too many requests/i.test(t)) return 'the service was busy or its free limit was reached: try again later';
    t = t.split(/\s\((?:Gemini|Claude|refused|HTTP|\d{3}\b)|\s\{|https?:\/\//)[0].replace(/[\s(.:;,-]+$/, '');
    if (t.length > 140) t = t.slice(0, 140).replace(/\s+\S*$/, '') + '…';
    return t || 'not available this time';
  }
  function notCheckedData(d, data) {
    var steps = data.steps || {}, failed = Object.keys(STEP).filter(function (k) { return steps[k] && steps[k].state === 'fail'; });
    if (failed.length) d.para('Not checked in this report: ' + failed.map(function (k) { return STEP[k] + ' (' + cleanReason(k, steps[k].text) + ')'; }).join('; ') + '.', { size: 8.5, color: BAD });
    if ((data.notAvailable || []).length) {
      d.sub('Not available as open data in ' + data.nation, 'where to check by hand');
      data.notAvailable.forEach(function (x) { d.para('•  ' + x.text + (x.url ? ' ' + x.url : ''), { indent: 6, size: 8.5, color: GREY, after: 2, link: x.url || undefined }); });
    }
  }

  /** Asking price, last sale, council tax and the adverts found, with links. */
  function priceRows(data, adv, inp, noTax) {
    var rows = [], a = null, top = null;   // only the advert the buyer opened, never search results
    if (adv && adv.price) rows.push([{ text: 'Asking price', color: GREY }, { text: adv.price + ' (from the ' + adv.site + ' advert)', bold: true, link: adv.url }]);
    else if (top && (top.price || top.priceText)) rows.push([{ text: 'Asking price', color: GREY }, { text: (top.price ? money(top.price) : top.priceText) + (top.status ? ' · ' + top.status : '') + ' (found online: confirm on the advert)', bold: true }]);
    var last = data.sales && data.sales.house && data.sales.house[0];
    if (last) rows.push([{ text: 'Last sold', color: GREY }, { text: money(last.price) + ' on ' + day(last.date) + ' (public records)', bold: true }]);
    if (data.location && !noTax) rows = rows.concat(councilTaxPdf(data, inp));
    if (a) {
      (a.listings || []).forEach(function (l) {
        rows.push([{ text: 'Advert: ' + l.site, color: GREY }, { text: [l.price ? money(l.price) : l.priceText, l.status, l.agent, l.listed && 'listed ' + l.listed].filter(Boolean).join(' · ') + (l.url ? '  (open the advert)' : ''), color: l.url ? BLUE : INK, link: l.url || undefined }]);
      });
      if (!(a.listings || []).length) rows.push([{ text: 'Advert', color: GREY }, { text: 'No advert found online' + (a.notes ? ': ' + a.notes : '.'), color: GREY }]);
      (a.pages || []).slice(0, 3).forEach(function (pg) { rows.push([{ text: pg.site, color: GREY }, { text: pg.title, color: BLUE, link: pg.url }]); });
    }
    if (inp && inp.link && !(a && (a.listings || []).some(function (l) { return l.url === inp.link; }))) {
      rows.push([{ text: 'Advert', color: GREY }, { text: inp.link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 70) + '  (open the advert)', color: BLUE, link: inp.link }]);
    }
    return rows;
  }

  /**
   * report: the AI report, or null for a check with data only; meta: {address, date, model, sources,
   * pictures: {photo: [], floorplan: [], epc: [], flood: [{label, data}]} as JPEG data addresses};
   * data: what the checks collected. Returns the PDF as base64.
   */
  function housePdf(report, meta, data) {
    var d = new Doc(meta), p = d.pdf, r = report, pics = meta.pictures || {};

    // Cover band
    var addrLines = p.wrap(meta.address || '', W - 2 * M, 14, true);
    var band = 132 + (addrLines.length - 1) * 18;
    p.rect(0, 0, W, band, { fill: NAVY });
    logo(p, M, 22, 30, false);
    p.text('MY HOUSE CHECK', M + 36, 42, { size: 8.5, bold: true, color: YELLOW });
    p.text('Pre-offer house check', M, 84, { size: 22, bold: true, color: '#FFFFFF' });
    addrLines.forEach(function (l, i) { p.text(l, M, 106 + i * 18, { size: 14, bold: true, color: '#FFFFFF' }); });
    p.text('Checked ' + (meta.date || '') + (meta.model ? '  ·  AI report from public data' : ''), M, band - 12, { size: 8.5, color: '#AEB7CA' });
    d.y = band + 20;


    if (r) {
      var vc = VERDICT[r.verdict] || NONE, hl = p.wrap(r.headline || '', W - 2 * M - 34, 10.5, false), bh = 40 + hl.length * 14;
      d.need(bh + 10);
      p.rect(M, d.y, W - 2 * M, bh, { fill: TINT[vc] || LIGHT, r: 8 });
      p.rect(M, d.y, 5, bh, { fill: vc, r: 2 });
      p.text(r.verdict, M + 18, d.y + 22, { size: 14, bold: true, color: vc });
      d.pill('Confidence ' + String(r.confidence || '').toLowerCase(), W - M - 12, d.y + 21, vc, 'right');
      hl.forEach(function (l, i) { p.text(l, M + 18, d.y + 40 + i * 14, { size: 10.5, color: INK }); });
      d.y += bh + 12;
    }

    // ---- one section per topic: the AI's view first, then the data
    var sections = (r && r.sections) || [], used = {};
    function aiFor(t) { return sections.filter(function (x) { return t.ai.indexOf(x.title) >= 0; }); }
    var tiles = glance(data), tileOf = function (label) { return tiles.filter(function (x) { return x.label === label; })[0]; };
    var WORST = { 'Concern': 3, 'Watch': 2, 'Good': 1, 'Not checked': 0 };
    function ratingOf(t) { var a = aiFor(t); if (!a.length) return null; return a.slice().sort(function (x, y) { return (WORST[y.rating] || 0) - (WORST[x.rating] || 0); })[0].rating; }
    function firstSentence(x) { var m = /^(.{20,120}?[.!?])\s/.exec(String(x || '') + ' '); return m ? m[1] : String(x || ''); }
    var hz = data && data.hazards, cr = data && data.crime, sc = data && data.schools, bb = data && data.broadband, rl = restrictionsList(r, data);
    var grl = data && data.green && Checks.greenLines ? Checks.greenLines(data.green) : null, nol = data && data.noise && Checks.noiseLines ? Checks.noiseLines(data.noise) : null, nbl = data && data.neighbourhood && Checks.nhoodLines ? Checks.nhoodLines(data.neighbourhood) : null, tr = data && data.transport, trl = tr && Checks.transportLines ? Checks.transportLines(tr) : null, am = data && data.amenities, aml = am && Checks.amenityLines ? Checks.amenityLines(am) : null, amNear = am && am.items.filter(function (x) { return (x.key === 'supermarket' || x.key === 'shop') && x.nearest; }).sort(function (a, b) { return a.nearest.distanceM - b.nearest.distanceM; })[0];
    var ctl = data && data.location ? Checks.councilTaxLines(Checks.councilTaxView(data, meta.input || {})) : null, epcL = data && data.epc && data.epc.latest;
    var TOPICS = [
      { id: 'price', title: 'Price and sales', ai: ['Listing and sale history', 'Market evidence'], tile: tileOf('Last sold'),
        data: function () { if (pics.photo && pics.photo.length) d.picture(pics.photo[0], W - 2 * M, 220);
          // each sale once: the HM Land Registry table below has them; the AI's history adds only other events (listed, reduced)
          var hist = r ? otherPriceEvents(r.price_history, data && data.sales) : [];
          if (hist.length) { d.sub('Advert history'); d.table([{ title: 'Date', w: 0.2 }, { title: 'Event', w: 0.34 }, { title: 'Price', w: 0.2, align: 'right' }, { title: 'Source', w: 0.26 }], hist.map(function (h) { return [h.date, h.event, { text: h.price || '', bold: true }, { text: h.source || '', color: GREY }]; })); }
          var pr = data ? priceRows(data, meta.advert, meta.input, true).filter(function (row) { return !(data.sales && data.sales.house && data.sales.house.length && row[0] && row[0].text === 'Last sold'); }) : [];
          if (pr.length) { d.sub('Advert'); d.table([{ title: 'Item', w: 0.27 }, { title: 'Details', w: 0.73 }], pr); }
          if (data) salesData(d, data); } },
      { id: 'layout', title: 'Layout and floor plan', ai: ['Layout and floor plan'],
        tile: epcL && (epcL.floorArea || epcL.rooms) ? { value: [epcL.floorArea && epcL.floorArea + ' m²', epcL.rooms && epcL.rooms + ' rooms'].filter(Boolean).join(', '), sub: 'Floor area from the energy certificate', color: BLUE } : null,
        data: function () {
          if (r && r.rooms.length) {
            var ra = roomAnalysis(r.rooms, epcL && epcL.floorArea), lvl = { bad: BAD, ok: WARN, good: GOOD };
            d.table([{ title: 'Room', w: 0.25 }, { title: 'Size', w: 0.17 }, { title: 'Area', w: 0.1, align: 'right' }, { title: 'For its type', w: 0.24 }, { title: 'Note', w: 0.24 }], ra.rows.map(function (x) {
              return [{ text: x.room, bold: true }, x.size, x.area != null ? x.area + ' m²' : '', { text: x.verdict, color: lvl[x.level] || GREY, bold: !!x.verdict }, { text: x.note, color: GREY }]; }));
            ra.lines.forEach(function (l) { d.para(l, { size: 9, color: GREY }); });
          }
          (pics.floorplan || []).slice(0, 1).forEach(function (u) { d.picture(u, W - 2 * M, 560, pics.planFromAdvert ? 'Floor plan, from the advert' : 'Floor plan, from your screenshot'); }); } },
      { id: 'energy', title: 'Energy and construction', ai: ['Energy and construction'], tile: tileOf('EPC'),
        data: function () { if (data && data.epc) { d.y += 4; d.epcSection(data.epc); }
          (pics.epc || []).forEach(function (u, i, a) { d.picture(u, W - 2 * M, 560, 'EPC, from your screenshot' + (a.length > 1 ? ' (' + (i + 1) + ' of ' + a.length + ')' : '')); }); } },
      { id: 'planning', title: 'Planning', ai: ['Planning: this house', 'Planning: postcode and larger schemes'], tile: tileOf('Planning'), data: function () { if (data) planningData(d, data); } },
      { id: 'restrictions', title: 'Restrictions on changes', ai: ['Restrictions on changes', 'Designations'],
        tile: { value: rl.length ? rl.length + ' to know about' : 'None found', sub: rl.length ? cap(rl.map(function (x) { return x.restriction; }).slice(0, 2).join('; '), 110) : 'Ask your solicitor about the title and conditions', color: rl.some(function (x) { return x.certainty === 'Confirmed'; }) ? BAD : rl.length ? WARN : GOOD },
        data: function () { restrictionsData(d, r, data); } },
      { id: 'flood', title: 'Flood risk', ai: ['Flood risk'], tile: (function (t) { var pf = data && data.flood && data.flood.pastFlood; if (t && pf) { t = Object.assign({}, t); t.sub = (pf.count ? (pf.atHouse ? 'Past flood at the house' : pf.count + ' past flood' + (pf.count > 1 ? 's' : '') + ' within 250 m') : 'No past floods within 250 m') + ' · ' + t.sub; if (pf.count && t.color === GOOD) t.color = WARN; } return t; })(tileOf('Flood risk')),
        data: function () { if (data && data.flood) floodData(d, data, pics); pastFloodData(d, data && data.flood); } },
      { id: 'ground', title: 'Ground and environment', ai: ['Ground and environment'],
        tile: hz && (hz.radon || hz.clay || hz.coal) ? { value: [hz.radon ? 'Radon ' + hz.radon.band + '/6' : '', hz.clay ? 'Clay ' + hz.clay.class.toLowerCase() : ''].filter(Boolean).join(', '), sub: [hz.coal ? (hz.coal.reporting ? 'coal mining area' : 'outside the coalfield') : '', data.landfill ? (data.landfill.length ? data.landfill.length + ' landfill site' + (data.landfill.length > 1 ? 's' : '') + ' within 1 km' : 'no landfill within 1 km') : ''].filter(Boolean).join(' · '), color: (hz.radon && hz.radon.band >= 4) || (hz.clay && hz.clay.class === 'Probable') || (hz.coal && hz.coal.highRisk) ? BAD : (hz.radon && hz.radon.band >= 2) || (hz.clay && hz.clay.class === 'Possible') || (hz.coal && hz.coal.reporting) || (data.landfill && data.landfill.length) ? WARN : GOOD } : tileOf('Historic landfill'),
        data: function () { var rows = hz ? hazardRows(hz) : []; if (rows.length) { d.sub('Radon, subsidence and mining'); d.table([{ title: 'Check', w: 0.25 }, { title: 'Result', w: 0.22 }, { title: 'What it means', w: 0.53 }], rows); } if (data && data.landfill) groundData(d, data, pics); } },
      { id: 'crime', title: 'Crime', ai: ['Crime'], tile: cr ? (function (rt) {
          var rate = rt && rt.local != null;
          return { value: rate ? rt.rating : cr.total + ' in ' + cr.months + ' months',
            sub: (rate ? rt.local + ' per 1,000 a year' + (rt.englandWales ? ' (national ' + rt.englandWales + ')' : '') + ' · ' : '') + cr.total + ' within ' + cr.radiusM + ' m in ' + cr.months + ' months · burglary ' + cr.burglary,
            color: !rate ? BLUE : rt.rating === 'Low' || rt.rating === 'Below average' ? GOOD : rt.rating === 'Above average' ? WARN : BAD };
        })(cr.rate) : null,
        data: function () { if (cr) crimePdf(d, cr); } },
      { id: 'schools', title: 'Schools', ai: ['Schools'], tile: sc && (sc.primary[0] || sc.secondary[0]) ? (function (o) { return { value: o.ofsted ? cap(o.ofsted, 24) : (o.distanceM >= 1000 ? (o.distanceM / 1000).toFixed(1) + ' km' : o.distanceM + ' m'), sub: 'Nearest: ' + cap(o.name, 60) + ' (' + (o.distanceM >= 1000 ? (o.distanceM / 1000).toFixed(1) + ' km' : o.distanceM + ' m') + ')', color: BLUE }; })(sc.primary[0] || sc.secondary[0]) : null,
        data: function () { if (sc) schoolsData(d, data); } },
      { id: 'amenities', title: 'Living here', ai: ['Living here'], tile: aml || trl || grl || nol || nbl ? {
          value: aml ? aml.rating : trl ? trl.rating + ' transport' : grl ? grl.rating : nol ? nol.rating + ' road noise' : nbl.rating,
          sub: [aml && am.walkable + '/' + am.items.length + ' amenities in 10 min', trl && trl.short, grl && grl.short, nol && nol.short, nbl && nbl.d && 'deprivation ' + data.neighbourhood.d + '/10'].filter(Boolean).join(' · '),
          color: aml ? (am.walkable >= 4 ? GOOD : am.walkable >= 1 ? WARN : BAD) : BLUE } : null,
        data: function () { if (aml) amenitiesData(d, aml); if (trl) transportData(d, trl); if (grl) livingTable(d, 'Parks and green space', grl); if (nol) livingTable(d, 'Noise', nol); if (nbl) livingTable(d, 'The neighbourhood', nbl); } },
      { id: 'broadband', title: 'Broadband and mobile', ai: ['Broadband and mobile'], tile: bb ? { value: 'Up to ' + (bb.house ? bb.house.down : bb.postcodeBest) + ' Mbit/s', sub: bb.house ? bb.house.tier : 'Best in the postcode', color: BLUE } : null,
        data: function () { if (data && (data.broadband || data.mobile)) broadbandData(d, data); else d.para('Not checked: add the Ofcom broadband and mobile keys in Settings to check this house. Until then, use the official Ofcom coverage checker.', { size: 9, color: GREY }); } },
      { id: 'costs', title: 'Running costs', ai: ['Running costs and insurance'], keepSub: true, tile: ctl ? { value: ctl.value, sub: 'Council tax · ' + cap(ctl.detail, 80), color: BLUE } : null,
        data: function () { if (data) costsData(d, data, meta.input); } }
    ];

    // Summary: the tiles, each opening its section, then the pros and cons
    d.heading('Summary');
    d.tiles(TOPICS.map(function (t) {
      var a = aiFor(t)[0], rt = ratingOf(t), base = t.tile || {};
      return { label: t.title, anchor: t.id, value: base.value || rt || 'See section', sub: t.keepSub && base.sub ? base.sub : a ? firstSentence(a.summary) : (base.sub || ''), color: rt ? RATING[rt] || NONE : base.color || NONE };
    }));
    d.para('Tap a tile to go to its section.', { size: 8, color: GREY, after: 4 });
    if (!r) {
      d.need(46);
      p.rect(M, d.y, W - 2 * M, 38, { fill: LIGHT, r: 7 });
      p.text('No AI report yet', M + 14, d.y + 16, { size: 10, bold: true, color: INK });
      p.text('Add a Gemini or Claude key in the app\'s Settings, then tap Write the report for the pros and cons.', M + 14, d.y + 29, { size: 8.5, color: GREY });
      d.y += 50;
    } else {
      if (r.key_facts.length) {
        // kept in one piece: on the first page under the tiles if it fits, otherwise at the top of the next
        d.need(Math.min(H - 120, 70 + r.key_facts.length * 17));
        d.heading('Key facts');
        d.table([{ title: 'Fact', w: 0.32 }, { title: 'Value', w: 0.43 }, { title: 'Source', w: 0.25 }],
          councilFacts(r.key_facts, ctl).map(function (f) { return [{ text: f.label, color: GREY }, { text: f.value, bold: true }, { text: f.source || '', color: GREY }]; }));
      }
      d.heading('Pros', GOOD);
      if (!r.pros.length) d.para('None identified.', { color: GREY });
      r.pros.forEach(function (x) { d.point(x.title, x.detail + (x.source ? ' (' + x.source + ')' : ''), GOOD); });
      d.heading('Cons', BAD);
      if (!r.cons.length) d.para('None identified.', { color: GREY });
      r.cons.forEach(function (x) { d.point(x.title, x.detail + (x.source ? ' (' + x.source + ')' : ''), SEV[x.severity] || WARN, x.severity); });
    }

    // each topic once
    TOPICS.forEach(function (t, ti) {
      var a = aiFor(t), rt = ratingOf(t);
      if (ti === 0) d.newPage();
      d.heading((ti + 1) + '. ' + t.title, rt ? RATING[rt] || NONE : BLUE, rt ? { text: rt, color: RATING[rt] || NONE } : null, t.id);
      a.forEach(function (x, k) {
        used[x.title] = 1;
        if (a.length > 1) d.sub(x.title, x.rating);
        d.para(x.summary, { after: 5 });
        newFindings(x).forEach(function (f) { d.para('•  ' + f.text, { indent: 6, size: 9, color: '#3A4357', after: 2 }); });
      });
      if (a.length) d.y += 4;
      t.data();
    });
    // anything else the AI wrote
    sections.filter(function (x) { return !used[x.title]; }).forEach(function (x) {
      d.heading(x.title, RATING[x.rating] || NONE, { text: x.rating, color: RATING[x.rating] || NONE });
      d.para(x.summary, { after: 5 });
      newFindings(x).forEach(function (f) { d.para('•  ' + f.text, { indent: 6, size: 9, color: '#3A4357', after: 2 }); });
    });

    if (r) {
      var q = r.questions;
      if (q.agent.length || q.solicitor.length || q.surveyor.length) {
        d.heading('Questions to ask');
        [['For the agent or seller', q.agent], ['For your solicitor', q.solicitor], ['For your surveyor', q.surveyor]].forEach(function (g) {
          if (!g[1].length) return;
          d.sub(g[0]);
          g[1].forEach(function (t, i) { d.para((i + 1) + '.  ' + t, { indent: 4, size: 9.2, after: 2 }); });
          d.y += 4;
        });
      }
      if (r.still_needed.length) {
        d.heading('Still needed from you', GOLD);
        r.still_needed.forEach(function (x) { d.point(x.item, [x.why, x.how && 'How: ' + x.how].filter(Boolean).join(' '), GOLD); });
      }
    }
    d.heading('Data and licences', NONE);
    if (data) notCheckedData(d, data);
    (meta.sources || []).forEach(function (s) { d.para('•  ' + s, { size: 8, color: GREY, after: 1 }); });
    d.y += 6;
    d.para((r ? 'This report was written by an AI from public data and the screenshots supplied, on the date shown. ' : 'This file lists public data collected on the date shown. ') + 'It can be wrong or incomplete. It is not a survey, a valuation, or legal or financial advice. Check anything important with your solicitor, surveyor, lender and the official sources.', { size: 8, color: GREY });
    return p.base64();
  }

  var api = { Pdf: Pdf, housePdf: housePdf, newFindings: newFindings, cleanReason: cleanReason, otherPriceEvents: otherPriceEvents, councilFacts: councilFacts, okMoney: okMoney, roomAnalysis: roomAnalysis, roomSize: roomSize, roomKind: roomKind, widthOf: widthOf, jpegSize: jpegSize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.HousePdf = api;
})();
