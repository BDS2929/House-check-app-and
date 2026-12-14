/*
 * PDF report: a small PDF writer (A4, Helvetica, JPEG pictures, vector shapes; the same one as
 * My Solar Project) and the house report layout. Everything is drawn in the app.
 */
(function () {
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

  function Pdf() { this.pages = []; this.images = []; this.page = null; }

  Pdf.prototype.addPage = function () { this.page = []; this.pages.push(this.page); return this; };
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
    var kids = this.pages.map(function (ops) {
      var content = ops.join('\n');
      var c = add('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
      return add('<< /Type /Page /Parent ' + pagesObj + ' 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Contents ' + c + ' 0 R' +
        ' /Resources << /Font << /F1 ' + f1 + ' 0 R /F2 ' + f2 + ' 0 R >>' + xobj + ' >> >>');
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

  var M = 40, INK = '#1A2233', GREY = '#5B6478', LIGHT = '#F3F5F9', LINE = '#D9DEE7', ACCENT = '#C99A06';
  var GOOD = '#1E9E5A', WARN = '#D9822B', BAD = '#D64545', NONE = '#8A93A6';
  var RATING = { 'Good': GOOD, 'Watch': WARN, 'Concern': BAD, 'Not checked': NONE };
  var SEV = { 'High': BAD, 'Medium': WARN, 'Low': '#B8A13A' };
  var VERDICT = { 'Looks good': GOOD, 'Worth pursuing with checks': '#3F8FD8', 'Proceed with caution': WARN, 'Serious concerns': BAD, 'Not enough information': NONE };

  function Doc(meta) {
    this.pdf = new Pdf();
    this.meta = meta;
    this.pageNo = 0;
    this.newPage();
  }
  Doc.prototype.newPage = function () {
    this.pdf.addPage();
    this.pageNo++;
    this.y = M + 6;
    var p = this.pdf;
    p.text('My House Check', M, 24, { size: 8, color: GREY });
    p.text(this.meta.address || '', W - M, 24, { size: 8, color: GREY, align: 'right' });
    p.text('Page ' + this.pageNo, W - M, H - 18, { size: 8, color: GREY, align: 'right' });
    p.text('A desk assessment from public data and your screenshots. Not a survey, valuation or legal advice.', M, H - 18, { size: 7.5, color: GREY });
  };
  Doc.prototype.need = function (h) { if (this.y + h > H - M) this.newPage(); };
  Doc.prototype.heading = function (str, color) {
    this.need(48);
    this.y += 8;
    this.pdf.text(str, M, this.y, { size: 13, bold: true, color: color || INK });
    this.pdf.line(M, this.y + 6, W - M, this.y + 6, { color: LINE, lw: 0.8 });
    this.y += 22;
  };
  Doc.prototype.para = function (str, o) {
    o = o || {};
    var size = o.size || 9.5, lead = size * 1.38, x = M + (o.indent || 0), maxW = W - M - x;
    var lines = this.pdf.wrap(str, maxW, size, o.bold), self = this;
    lines.forEach(function (l) {
      self.need(lead);
      self.pdf.text(l, x, self.y, { size: size, bold: o.bold, color: o.color || INK });
      self.y += lead;
    });
    this.y += o.after == null ? 3 : o.after;
  };
  /* A point with a coloured dot, a bold title and its detail. */
  Doc.prototype.point = function (title, detail, color, tag) {
    this.need(30);
    this.pdf.rect(M + 1, this.y - 7, 6, 6, { fill: color, r: 3 });
    this.para((tag ? '[' + tag + '] ' : '') + title, { indent: 14, bold: true, after: 1 });
    if (detail) this.para(detail, { indent: 14, color: '#333B4D', size: 9 });
    this.y += 2;
  };
  /* A screenshot (JPEG data address), scaled to fit; starts a new page if it would not fit. */
  Doc.prototype.picture = function (dataUrl, maxW, maxH, caption) {
    var m = /^data:image\/jpe?g;base64,(.*)$/.exec(dataUrl || '');
    if (!m) return;
    var bin = atob(m[1]), size = jpegSize(bin);
    if (!size || !size.w || !size.h) return;
    var k = Math.min(maxW / size.w, maxH / size.h), w = size.w * k, h = size.h * k;
    var extra = caption ? 26 : 10, room = H - M - this.y - extra;
    if (h > room) {
      if (room > 0.7 * h) { k = room / size.h; w = size.w * k; h = room; }   // shrink a little to fit what is left of the page
      else { this.newPage(); room = H - M - this.y - extra; if (h > room) { k = room / size.h; w = size.w * k; h = room; } }
    }
    var img = this.pdf.addJpeg(dataUrl, size.w, size.h);
    var x = M + (W - 2 * M - w) / 2;
    this.pdf.rect(x - 0.5, this.y - 0.5, w + 1, h + 1, { stroke: LINE, lw: 0.6 });
    this.pdf.image(img, x, this.y, w, h);
    this.y += h + 6;
    if (caption) this.para(caption, { size: 8, color: GREY, after: 4 });
    this.y += 4;
  };

  Doc.prototype.rows = function (rows) {
    var p = this.pdf, self = this;
    rows.forEach(function (r, i) {
      var valueLines = p.wrap(r[1], (W - 2 * M) * 0.58, 9.5, true);
      var h = Math.max(1, valueLines.length) * 13 + 4;
      self.need(h + 2);
      if (i % 2 === 0) p.rect(M, self.y - 11, W - 2 * M, h, { fill: LIGHT });
      p.text(r[0], M + 6, self.y, { size: 9.5, color: GREY });
      valueLines.forEach(function (l, k) { p.text(l, W - M - 6, self.y + k * 13, { size: 9.5, bold: true, color: INK, align: 'right' }); });
      self.y += h;
    });
    this.y += 6;
  };

  function money(n) { return n == null || !isFinite(n) ? '-' : '£' + Math.round(n).toLocaleString('en-GB'); }

  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function day(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? (+m[3]) + ' ' + MON[+m[2] - 1] + ' ' + m[1] : (iso || ''); }
  function addr(s) { return [s.saon, s.paon, s.street, s.town].filter(Boolean).join(', '); }
  var STEP = { postcode: 'Postcode', sales: 'Sale history', planning: 'Planning applications', designations: 'Designations', flood: 'Flood risk', landfill: 'Historic landfill', ai: 'Report' };

  /** The data the checks collected, so every point in the report can be traced to its source. */
  function appendix(d, data) {
    var p = d.pdf;
    d.newPage();
    p.text('What the app found', M, d.y + 6, { size: 17, bold: true, color: INK });
    d.y += 22;
    d.para('The official data behind the report, as collected on ' + day(data.checkedAt) + '.', { size: 9, color: GREY, after: 6 });
    var steps = data.steps || {};
    d.rows(Object.keys(STEP).filter(function (k) { return steps[k] && k !== 'ai'; }).map(function (k) { return [STEP[k], (steps[k].state === 'fail' ? 'Failed: ' : '') + steps[k].text]; }));

    var s = data.sales;
    if (s) {
      d.heading('Sales of this house (HM Land Registry)');
      if (s.house.length) d.rows(s.house.map(function (x) { return [day(x.date) + ' · ' + [x.type, x.tenure, x.newBuild ? 'new build' : ''].filter(Boolean).join(', '), money(x.price)]; }));
      else d.para('None matched. The house may not have sold since 1995, or its address is recorded differently.', { color: GREY });
      d.heading('All sales in the postcode');
      if (s.postcode.length) d.rows(s.postcode.slice(0, 40).map(function (x) { return [day(x.date) + ' · ' + addr(x), money(x.price) + (x.type ? ' · ' + x.type : '')]; }));
      else d.para('None found.', { color: GREY });
      if (s.byType.length) {
        d.heading('Nearby sales, last 3 years (about 800 m)');
        d.rows(s.byType.map(function (t) { return [t.type + ' · ' + t.count + ' sale' + (t.count > 1 ? 's' : ''), 'median ' + money(t.median) + ' (' + money(t.min) + ' to ' + money(t.max) + ')']; }));
      }
    }

    var pl = data.planning;
    if (pl) {
      var app = function (a) {
        var title = a.ref + ' · ' + (a.state || a.status || '?') + ' · ' + day(a.received) + (a.distanceM > 0 ? ' · ' + a.distanceM + ' m' : '');
        d.point(title, [a.description, a.address, a.url].filter(Boolean).join('  |  '), a.state === 'Permitted' || a.state === 'Conditions' ? GOOD : a.state === 'Rejected' ? BAD : a.state === 'Undecided' ? WARN : NONE);
      };
      d.heading('Planning: this house');
      if (pl.house.length) pl.house.forEach(app); else d.para('None matched in PlanIt. Older records may be missing: check the council register.', { color: GREY });
      d.heading('Planning: rest of the postcode');
      if (pl.postcode.length) pl.postcode.forEach(app); else d.para('None.', { color: GREY });
      d.heading('Planning: neighbours within 250 m');
      if (pl.nearby.length) pl.nearby.slice(0, 25).forEach(app); else d.para('None.', { color: GREY });
      d.heading('Larger schemes within 2 km (8 years)');
      if ((pl.major || []).length) pl.major.slice(0, 20).forEach(app); else d.para(pl.majorError ? 'Not available.' : 'None found.', { color: GREY });
    }

    var des = data.designations;
    if (des) {
      var line = function (e) { return e.label + (e.name ? ': ' + e.name : '') + (e.distanceM != null ? ' (' + e.distanceM + ' m)' : ''); };
      d.heading('Designations');
      d.para('At the house: ' + (des.here.length ? des.here.map(line).join('; ') : 'none found (coverage varies by council).'));
      d.para('Within 250 m: ' + (des.near.length ? des.near.map(line).join('; ') : 'none found.'));
    }

    var f = data.flood;
    if (f) {
      d.heading('Flood risk (Environment Agency)');
      d.rows([f.rivers, f.surface].filter(Boolean).map(function (x) {
        return [x.source, x.band + (x.map ? ' · nearest mapped area ' + (x.map.nearestM == null ? 'none within 150 m' : x.map.nearestM + ' m') : '')];
      }));
      d.para('Flood warning or alert areas within 1.5 km: ' + (f.areas.length ? f.areas.map(function (a) { return a.name; }).join('; ') : 'none.'), { size: 9 });
    }
    if (data.landfill) {
      d.heading('Historic landfill within 1 km');
      d.para(data.landfill.length ? data.landfill.slice(0, 10).map(function (l) { return l.name + (l.distanceM != null ? ' (' + l.distanceM + ' m)' : ''); }).join('; ') : 'None found.');
    }
  }

  /**
   * report: the AI report, or null for a check with data only; meta: {address, date, model, sources,
   * pictures: {photo: [], floorplan: [], epc: []} as JPEG data addresses};
   * data: what the checks collected (added as an appendix). Returns the PDF as base64.
   */
  function housePdf(report, meta, data) {
    var d = new Doc(meta), p = d.pdf, r = report;
    // Title block
    p.text('Pre-offer house check', M, d.y + 6, { size: 20, bold: true, color: INK });
    d.y += 26;
    d.para(meta.address || '', { size: 12, bold: true });
    d.para('Checked ' + (meta.date || '') + (meta.model ? ' · ' + meta.model : ''), { size: 9, color: GREY, after: 8 });
    var pics = meta.pictures || {};
    if (pics.photo && pics.photo.length) d.picture(pics.photo[0], W - 2 * M, 230);
    var shots = function (list, caption) { (list || []).forEach(function (u, i) { d.picture(u, W - 2 * M, 560, caption + (list.length > 1 ? ' (' + (i + 1) + ' of ' + list.length + ')' : '')); }); };
    if (!r) {
      d.need(50);
      p.rect(M, d.y - 4, W - 2 * M, 40, { fill: '#F7F8FB', stroke: NONE, lw: 1.2, r: 6 });
      p.text('Data only: no AI report yet', M + 12, d.y + 12, { size: 12, bold: true, color: NONE });
      p.text('Add an AI key in the app\'s Settings and tap Write the report for the pros and cons.', M + 12, d.y + 28, { size: 9.5, color: INK });
      d.y += 48;
      if ((pics.floorplan || []).length) { d.heading('Floor plan'); shots(pics.floorplan, 'Floor plan, from your screenshot'); }
      if ((pics.epc || []).length) { d.heading('EPC'); shots(pics.epc, 'EPC, from your screenshot'); }
    } else {
      var vc = VERDICT[r.verdict] || NONE;
      var headLines = p.wrap(r.headline || '', W - 2 * M - 24, 11, false);
      var boxH = 30 + headLines.length * 15;
      d.need(boxH + 10);
      p.rect(M, d.y - 4, W - 2 * M, boxH, { fill: '#F7F8FB', stroke: vc, lw: 1.2, r: 6 });
      p.text(r.verdict + '  ·  confidence ' + String(r.confidence || '').toLowerCase(), M + 12, d.y + 12, { size: 12, bold: true, color: vc });
      headLines.forEach(function (l, i) { p.text(l, M + 12, d.y + 30 + i * 15, { size: 11, color: INK }); });
      d.y += boxH + 8;

      d.heading('Pros', GOOD);
      if (!r.pros.length) d.para('None identified.');
      r.pros.forEach(function (x) { d.point(x.title, x.detail + (x.source ? ' (' + x.source + ')' : ''), GOOD); });
      d.heading('Cons', BAD);
      if (!r.cons.length) d.para('None identified.');
      r.cons.forEach(function (x) { d.point(x.title, x.detail + (x.source ? ' (' + x.source + ')' : ''), SEV[x.severity] || WARN, x.severity); });

      if (r.key_facts.length) {
        d.heading('Key facts');
        d.rows(r.key_facts.map(function (f) { return [f.label, f.value + (f.source ? ' (' + f.source + ')' : '')]; }));
      }
      if (r.price_history.length) {
        d.heading('Price history');
        d.rows(r.price_history.map(function (h) { return [h.date + ' · ' + h.event, (h.price || '') + (h.source ? ' (' + h.source + ')' : '')]; }));
      }
      if (r.value) {
        d.heading('Indicative value');
        if (r.value.low || r.value.high) d.para(money(r.value.low) + ' to ' + money(r.value.high) + (r.value.central ? ', central ' + money(r.value.central) : '') + ' · confidence ' + String(r.value.confidence || '').toLowerCase(), { bold: true });
        d.para(r.value.basis || 'Not enough evidence for a range.');
        d.para('Not a valuation: the lender\'s valuer and your surveyor give the formal figure.', { size: 8.5, color: GREY });
      }

      r.sections.forEach(function (s) {
        d.heading(s.title);
        p.text(s.rating, W - M, d.y - 22, { size: 9.5, bold: true, color: RATING[s.rating] || NONE, align: 'right' });
        d.para(s.summary, { after: 5 });
        s.findings.forEach(function (f) { d.para('• ' + f.text + (f.source ? ' (' + f.source + ')' : ''), { indent: 8, size: 9, color: '#333B4D', after: 2 }); });
        if (s.title === 'Layout and floor plan' && r.rooms.length) {
          d.y += 4;
          d.rows(r.rooms.map(function (x) { return [x.room + (x.size ? ' · ' + x.size : ''), (x.area_m2 ? x.area_m2 + ' m²' : '') + (x.note ? ' ' + x.note : '')]; }));
        }
        if (s.title === 'Layout and floor plan') shots(pics.floorplan, 'Floor plan, from your screenshot');
        if (s.title === 'Energy and construction') shots(pics.epc, 'EPC, from your screenshot');
      });

      var q = r.questions;
      [['Questions for the agent or seller', q.agent], ['Questions for your solicitor', q.solicitor], ['Questions for your surveyor', q.surveyor]].forEach(function (g) {
        if (!g[1].length) return;
        d.heading(g[0]);
        g[1].forEach(function (t, i) { d.para((i + 1) + '. ' + t, { indent: 4, after: 2 }); });
      });
      if (r.still_needed.length) {
        d.heading('Still needed from you', ACCENT);
        r.still_needed.forEach(function (x) { d.point(x.item, [x.why, x.how && 'How: ' + x.how].filter(Boolean).join(' '), ACCENT); });
      }
    }
    if (data) appendix(d, data);
    d.heading('Sources');
    (meta.sources || []).forEach(function (s) { d.para('• ' + s, { size: 8.5, color: GREY, after: 1 }); });
    d.y += 6;
    d.para((r ? 'This report was written by an AI from public data and the screenshots supplied, on the date shown. ' : 'This file lists public data collected on the date shown. ') + 'It can be wrong or incomplete. It is not a survey, a valuation, or legal or financial advice. Check anything important with your solicitor, surveyor, lender and the official sources.', { size: 8.5, color: GREY });
    return p.base64();
  }

  var api = { Pdf: Pdf, housePdf: housePdf, widthOf: widthOf, jpegSize: jpegSize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.HousePdf = api;
})();
