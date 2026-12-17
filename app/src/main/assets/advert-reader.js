/*
 * Reads one advert page: the photos, the floor plans, the price and the agent's description.
 * Used two ways:
 *  - inside the page the buyer opened in the app's browser, when they tap "Take photos, floor plan
 *    and price" (the last line returns a JSON string);
 *  - by the app on an estate agent's own page found by the web search (readAdvertPage on a parsed copy).
 */
function readAdvertPage(document, pageUrl, window) {
  var location = new URL(pageUrl);
  var out = { url: location.href, site: location.hostname.replace(/^www\./, ''), title: document.title || '', price: '', photos: [], plans: [], text: '' };
  var PLAN = /floor[\s_-]*plan|floorplan|_FLP_|\/flp\/|floor_plan|\bFP\d*\b/i;
  var JUNK = /logo|icon|sprite|avatar|branding|badge|placeholder|blank|pixel|tracking|\.svg(\?|$)|map(s)?\.(googleapis|gstatic)|staticmap/i;
  function abs(u) {
    if (!u) return '';
    u = String(u).trim().replace(/\\\//g, '/');
    if (u.indexOf('//') === 0) u = 'https:' + u;
    try { u = new URL(u, pageUrl).href; } catch (e) { return ''; }
    return /^https?:\/\//.test(u) ? u : '';
  }
  function add(list, u) {
    u = abs(u);
    if (!u || JUNK.test(u) || /^data:/.test(u)) return;
    if (out.photos.indexOf(u) >= 0 || out.plans.indexOf(u) >= 0) return;
    list.push(u);
  }
  function addAny(u, hint) { add(PLAN.test(String(u) + ' ' + (hint || '')) ? out.plans : out.photos, u); }

  // Rightmove keeps the advert in a page model
  try {
    var model = window && window.PAGE_MODEL;
    if (!model) {    // a copy of the page has the model only as script text
      var sm = /PAGE_MODEL\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/.exec(document.documentElement.innerHTML);
      if (sm) model = JSON.parse(sm[1]);
    }
    var pm = model && (model.propertyData || model);
    if (pm && (pm.images || pm.floorplans)) {
      (pm.images || []).forEach(function (i) { add(out.photos, i.url || i.srcUrl); });
      (pm.floorplans || []).forEach(function (i) { add(out.plans, i.url || i.srcUrl); });
      if (pm.prices) out.price = [pm.prices.displayPriceQualifier, pm.prices.primaryPrice].filter(Boolean).join(' ');
      if (pm.text) out.text = [pm.text.propertyPhrase, (pm.keyFeatures || []).join('. '), pm.text.description].filter(Boolean).join('\n');
      if (pm.tenure && pm.tenure.tenureType) out.text += '\nTenure: ' + pm.tenure.tenureType;
      if (pm.livingCosts && pm.livingCosts.councilTaxBand) out.text += '\nCouncil tax band: ' + pm.livingCosts.councilTaxBand;
    }
  } catch (e) { /* not Rightmove */ }

  // The page's main picture
  ['meta[property="og:image"]', 'meta[name="twitter:image"]'].forEach(function (q) { var m = document.querySelector(q); if (m) add(out.photos, m.content); });

  // Structured data (most portals and agents' sites)
  function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o['@graph']) walk(o['@graph']);
    var im = o.image || o.photo;
    if (im) (Array.isArray(im) ? im : [im]).forEach(function (x) { addAny(typeof x === 'string' ? x : x && (x.url || x.contentUrl), x && (x.name || x.caption)); });
    var of = o.offers;
    if (of && !out.price) { var p = (Array.isArray(of) ? of[0] : of) || {}; if (p.price) out.price = '£' + Number(p.price).toLocaleString('en-GB'); }
    if (o.description && !out.text && String(o.description).length > 80) out.text = String(o.description);
  }
  Array.prototype.forEach.call(document.querySelectorAll('script[type="application/ld+json"]'), function (s) {
    try { walk(JSON.parse(s.textContent)); } catch (e) { /* ignore */ }
  });

  // Pictures on the page (the floor plan is often a picture with "floor plan" in its name or caption)
  Array.prototype.forEach.call(document.querySelectorAll('img, source'), function (im) {
    var u = im.currentSrc || im.getAttribute('src') || im.getAttribute('data-src') || im.getAttribute('data-lazy') || (im.srcset || '').split(' ')[0];
    var hint = (im.alt || '') + ' ' + (im.title || '') + ' ' + (im.closest && im.closest('[aria-label]') ? im.closest('[aria-label]').getAttribute('aria-label') : '');
    var w = im.naturalWidth || im.width || 0;
    if (PLAN.test(u + ' ' + hint)) add(out.plans, u);
    else if (w >= 300 || /\.(jpe?g|webp)(\?|$)/i.test(u) && w === 0) add(out.photos, u);
  });

  // Floor plans named in the page's data but not shown yet (galleries load them when opened)
  var html = document.documentElement.innerHTML, re = /https?:(?:\\?\/){2}[^"'\s<>()]+?\.(?:jpe?g|png|gif|webp)/gi, m, n = 0;
  while ((m = re.exec(html)) && n++ < 2000) { var u = m[0].replace(/\\\//g, '/'); if (PLAN.test(u)) add(out.plans, u); }
  // Zoopla lists floor plans by file name in a "floorPlan" block
  var fp = /"floorPlan"\s*:\s*\{[\s\S]{0,1500}?\}\s*\]?/.exec(html);
  if (fp && /zoopla/.test(location.hostname)) {
    var fre = /"filename"\s*:\s*"([^"]+\.(?:jpe?g|png|gif))"/gi, f;
    while ((f = fre.exec(fp[0]))) add(out.plans, 'https://lc.zoocdn.com/u/2400/1800/' + f[1]);
  }

  // Price and description from the text if nothing better was found
  var body = document.body ? document.body.innerText || document.body.textContent || '' : '';
  if (!out.price) {
    var pm2 = body.match(/(Guide price|Offers in excess of|Offers over|Offers in the region of|Asking price|Fixed price|OIRO|OIEO|Price)?[:\s]*£\s?\d{1,3}(,\d{3})+/i);
    if (pm2) out.price = pm2[0].replace(/\s+/g, ' ').trim();
  }
  if (!out.text) {
    var main = document.querySelector('[itemprop="description"], [data-testid*="description"], article, main') || document.body;
    if (main) {
      var copy = main.cloneNode(true);
      Array.prototype.forEach.call(copy.querySelectorAll('script, style, noscript, nav, header, footer'), function (x) { x.remove(); });
      Array.prototype.forEach.call(copy.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6, br, tr, dd, dt'), function (x) { x.appendChild(document.createTextNode('\n')); });
      out.text = (copy.innerText || copy.textContent || '').replace(/[ \t]+/g, ' ');
    }
  }
  out.text = String(out.text).replace(/\n{3,}/g, '\n\n').slice(0, 8000);
  out.photos = out.photos.slice(0, 12);
  out.plans = out.plans.slice(0, 4);
  return out;
}
if (typeof window !== 'undefined') window.readAdvertPage = readAdvertPage;
// In the advert page itself (the app's browser): read it and give the answer back
(typeof window !== 'undefined' && !window.__houseCheckApp) ? JSON.stringify(readAdvertPage(document, location.href, window)) : null;
