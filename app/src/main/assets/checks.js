/*
 * The data checks: each one asks a free official source about the house or its postcode and
 * turns the answer into a short, plain record. Requests go through `net` (the phone makes them),
 * so everything here can also be tested on a computer with sample answers.
 *
 * Sources: postcodes.io (ONS postcode data), HM Land Registry Price Paid Data, PlanIt (council
 * planning registers), planning.data.gov.uk (designations), Environment Agency flood risk maps,
 * flood warning areas and historic landfill sites.
 */
(function (root) {
  'use strict';

  var UA_NOTE = 'My House Check';

  /* ------------------------------------------------------------------ small helpers */

  /** "ox53fe" → "OX5 3FE"; '' if it does not look like a UK postcode. */
  function normPostcode(s) {
    var t = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(t)) return '';
    return t.slice(0, t.length - 3) + ' ' + t.slice(-3);
  }

  /** Upper case, letters and digits only, single spaces. */
  function normText(s) {
    return String(s || '').toUpperCase().replace(/&/g, ' AND ').replace(/[^A-Z0-9]+/g, ' ').trim();
  }

  function words(s) { return normText(s).split(' ').filter(Boolean); }

  /** "THE DELL, 4, INGLEBY PADDOCKS" → "The Dell, 4, Ingleby Paddocks" (postcodes stay in capitals). */
  function titleCase(s) {
    return String(s || '').toLowerCase().replace(/(^|[\s,(\-\/'&])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); })
      .replace(/\b([a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2})\b/gi, function (m) { return m.toUpperCase(); })
      .replace(/\b(And|Of|The|On|Upon|In)\b(?!,)/g, function (m, w, off) { return off === 0 ? m : m.toLowerCase(); })
      .replace(/^the\b/, 'The');
  }

  var NAME_SUFFIX = { COTTAGE: 1, COTTAGES: 1, HOUSE: 1, FARM: 1, FARMHOUSE: 1, BARN: 1, BARNS: 1, LODGE: 1, MILL: 1, END: 1, VIEW: 1, COURT: 1, HALL: 1, MANOR: 1, CLOSE: 1, PLACE: 1 };
  var STREET_WORDS = { ROAD: 'RD', STREET: 'ST', AVENUE: 'AVE', CLOSE: 'CL', LANE: 'LN', DRIVE: 'DR', COURT: 'CT', CRESCENT: 'CRES', PLACE: 'PL', GARDENS: 'GDNS' };

  /**
   * Does an address (free text) belong to this house? house: {number, name, street}.
   * A number must stand alone (so 4 does not match 14 or "Plot 4" alone when a street is known),
   * and when a street is known it must appear too. A house name matches on its words.
   */
  function matchesHouse(address, house) {
    var a = ' ' + normText(address) + ' ';
    var number = normText(house && house.number);
    var name = normText(house && house.name);
    var street = normText(house && house.street);
    // "The Dell" also matches "Dell"; a name of one generic word is not enough on its own
    if (name) {
      // The name's words in order ("The Dell" also matches "Dell"), but not when they are part of
      // a different name ("Dell Cottage")
      var nameWords = name.split(' ').filter(function (w) { return w !== 'THE'; });
      var phrase = ' ' + nameWords.join(' ') + ' ';
      var at = a.indexOf(phrase);
      if (nameWords.length && at >= 0) {
        var next = a.slice(at + phrase.length).split(' ')[0];
        var partOfOther = NAME_SUFFIX[next] && nameWords.indexOf(next) < 0;
        if (!partOfOther && (!street || streetIn(a, street) || nameWords.join(' ').length >= 6)) return true;
      }
    }
    if (number) {
      var re = new RegExp('(^|[^A-Z0-9])' + number.replace(/ /g, '\\s*') + '($|[^A-Z0-9])');
      var hasNumber = re.test(a) && !new RegExp('(PLOT|PLOTS|UNIT|FLAT)\\s+' + number + '\\b').test(a);
      if (hasNumber) {
        if (!street) return true;
        if (streetIn(a, street)) return true;
      }
    }
    return false;
  }

  function streetIn(paddedAddress, street) {
    if (paddedAddress.indexOf(' ' + street + ' ') >= 0) return true;
    // "Ingleby Paddocks" vs "INGLEBY PADDOCKS"; "Main Road" vs "MAIN RD"
    var sw = street.split(' ');
    var core = sw.filter(function (w) { return !STREET_WORDS[w] && w !== 'THE'; });
    if (!core.length) return false;
    return core.every(function (w) { return paddedAddress.indexOf(' ' + w + ' ') >= 0; });
  }

  /** Distance in metres between two lat/lng points. */
  function distanceM(lat1, lng1, lat2, lng2) {
    var R = 6371000, toR = Math.PI / 180;
    var dLat = (lat2 - lat1) * toR, dLng = (lng2 - lng1) * toR;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  /** Square around a point, half-side in metres: {w, s, e, n} in degrees. */
  function boxAround(lat, lng, half) {
    var dLat = half / 111320, dLng = half / (111320 * Math.cos(lat * Math.PI / 180));
    return { w: lng - dLng, s: lat - dLat, e: lng + dLng, n: lat + dLat };
  }

  /** Circle as a WKT polygon (lng lat), 24 sides. */
  function circleWkt(lat, lng, radius) {
    var pts = [];
    for (var i = 0; i <= 24; i++) {
      var a = (i % 24) / 24 * 2 * Math.PI;
      var dLat = radius * Math.cos(a) / 111320, dLng = radius * Math.sin(a) / (111320 * Math.cos(lat * Math.PI / 180));
      pts.push((lng + dLng).toFixed(6) + ' ' + (lat + dLat).toFixed(6));
    }
    return 'POLYGON((' + pts.join(', ') + '))';
  }

  function enc(s) { return encodeURIComponent(s); }

  function parseJson(res, what) {
    if (!res) throw new Error(what + ': no answer');
    if (res.status === 404) { var e = new Error(what + ': not found'); e.status = 404; throw e; }
    if (res.status === 429) throw new Error(what + ': too many requests, try again in a minute');
    if (res.status >= 400) throw new Error(what + ': error ' + res.status + (res.body ? ' – ' + String(res.body).slice(0, 160) : ''));
    try { return JSON.parse(res.body); } catch (e2) { throw new Error(what + ': unreadable answer'); }
  }

  function iso(d) { return d.toISOString().slice(0, 10); }
  function yearsAgo(n, now) { var d = new Date(now || Date.now()); d.setFullYear(d.getFullYear() - n); return d; }

  /* ------------------------------------------------------------------ geometry for flood and landfill */

  /** Is the point inside a GeoJSON Polygon/MultiPolygon, and how far (m) is its nearest edge? */
  function polygonDistance(geom, lat, lng) {
    if (!geom || !geom.coordinates) return null;
    var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : null;
    if (!polys) {
      if (geom.type === 'Point') return distanceM(lat, lng, geom.coordinates[1], geom.coordinates[0]);
      return null;
    }
    var kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 111320;
    var best = Infinity, inside = false;
    polys.forEach(function (poly) {
      poly.forEach(function (ring, ri) {
        var inRing = false;
        for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          var xi = (ring[i][0] - lng) * kx, yi = (ring[i][1] - lat) * ky;
          var xj = (ring[j][0] - lng) * kx, yj = (ring[j][1] - lat) * ky;
          if ((yi > 0) !== (yj > 0) && 0 < (xj - xi) * (0 - yi) / (yj - yi) + xi) inRing = !inRing;
          // distance from the origin to the segment
          var dx = xj - xi, dy = yj - yi, len = dx * dx + dy * dy;
          var t = len ? Math.max(0, Math.min(1, -(xi * dx + yi * dy) / len)) : 0;
          var px = xi + t * dx, py = yi + t * dy;
          best = Math.min(best, Math.sqrt(px * px + py * py));
        }
        if (ri === 0 && inRing) inside = true;
        if (ri > 0 && inRing) inside = false; // in a hole
      });
    });
    return inside ? 0 : best;
  }

  /**
   * Flood map picture read pixel by pixel: rgba is the image data (width x height, the house at
   * the centre), metresPerPixel its scale. Returns whether the house's spot is coloured, the
   * distance to the nearest coloured pixel and the share of the 50 m circle that is coloured.
   */
  function analyseFloodPixels(rgba, width, height, metresPerPixel) {
    var cx = (width - 1) / 2, cy = (height - 1) / 2;
    var nearest = Infinity, in50 = 0, all50 = 0, centre = false, colours = {};
    for (var y = 0; y < height; y++) {
      for (var x = 0; x < width; x++) {
        var i = (y * width + x) * 4;
        var d = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)) * metresPerPixel;
        var on = rgba[i + 3] > 40;
        if (d <= 50) { all50++; if (on) in50++; }
        if (on) {
          if (d < nearest) nearest = d;
          if (d <= 6) centre = true;
          var key = (rgba[i] >> 4) + ',' + (rgba[i + 1] >> 4) + ',' + (rgba[i + 2] >> 4);
          colours[key] = (colours[key] || 0) + 1;
        }
      }
    }
    return {
      atHouse: centre,
      nearestM: nearest === Infinity ? null : Math.round(nearest),
      within50mPct: all50 ? Math.round(in50 / all50 * 100) : 0,
      colours: Object.keys(colours).length
    };
  }

  /* ------------------------------------------------------------------ 1. postcode */

  async function lookupPostcode(net, postcode) {
    var pc = normPostcode(postcode);
    if (!pc) throw new Error('That postcode does not look right');
    var res = await net({ url: 'https://api.postcodes.io/postcodes/' + enc(pc.replace(' ', '')) });
    if (res && res.status === 404) throw new Error('Postcode ' + pc + ' was not found. Check it and try again.');
    var j = parseJson(res, 'Postcode lookup');
    var r = j.result;
    if (!r || r.latitude == null) throw new Error('This postcode has no map position (it may be new or retired)');
    return {
      postcode: r.postcode || pc, lat: r.latitude, lng: r.longitude,
      district: r.admin_district || '', ward: r.admin_ward || '', parish: r.parish || '',
      county: r.admin_county || '', region: r.region || '', country: r.country || '',
      constituency: r.parliamentary_constituency || ''
    };
  }

  async function nearbyPostcodes(net, lat, lng, radius) {
    var res = await net({ url: 'https://api.postcodes.io/postcodes?lon=' + lng + '&lat=' + lat + '&radius=' + (radius || 800) + '&limit=60' });
    var j = parseJson(res, 'Nearby postcodes');
    return (j.result || []).map(function (r) { return { postcode: r.postcode, distanceM: Math.round(r.distance || 0) }; });
  }

  /* ------------------------------------------------------------------ 2. HM Land Registry sales */

  function sparqlSales(postcodes, sinceIso) {
    var values = postcodes.map(function (p) { return '"' + normPostcode(p).replace(/"/g, '') + '"^^xsd:string'; }).join(' ');
    return [
      'PREFIX lrppi: <http://landregistry.data.gov.uk/def/ppi/>',
      'PREFIX lrcommon: <http://landregistry.data.gov.uk/def/common/>',
      'PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>',
      'SELECT ?paon ?saon ?street ?town ?postcode ?amount ?date ?ptype ?estate ?newBuild ?category WHERE {',
      '  VALUES ?postcode { ' + values + ' }',
      '  ?addr lrcommon:postcode ?postcode .',
      '  ?transx lrppi:propertyAddress ?addr ; lrppi:pricePaid ?amount ; lrppi:transactionDate ?date .',
      '  OPTIONAL { ?transx lrppi:propertyType ?ptype }',
      '  OPTIONAL { ?transx lrppi:estateType ?estate }',
      '  OPTIONAL { ?transx lrppi:newBuild ?newBuild }',
      '  OPTIONAL { ?transx lrppi:transactionCategory ?category }',
      '  OPTIONAL { ?addr lrcommon:paon ?paon }',
      '  OPTIONAL { ?addr lrcommon:saon ?saon }',
      '  OPTIONAL { ?addr lrcommon:street ?street }',
      '  OPTIONAL { ?addr lrcommon:town ?town }',
      sinceIso ? '  FILTER (?date >= "' + sinceIso + '"^^xsd:date)' : '',
      '} ORDER BY DESC(?date) LIMIT 600'
    ].join('\n');
  }

  function lastPart(uri) { var s = String(uri || ''); return s.slice(s.lastIndexOf('/') + 1); }

  var PTYPE = { detached: 'Detached', 'semi-detached': 'Semi-detached', terraced: 'Terraced', 'flat-maisonette': 'Flat', otherPropertyType: 'Other' };

  function parseSales(json) {
    var rows = (json && json.results && json.results.bindings) || [];
    var seen = {};
    return rows.map(function (b) {
      function v(k) { return b[k] ? b[k].value : ''; }
      var cat = lastPart(v('category'));
      return {
        date: v('date').slice(0, 10),
        price: Math.round(parseFloat(v('amount')) || 0),
        paon: v('paon'), saon: v('saon'), street: v('street'), town: v('town'), postcode: v('postcode'),
        type: PTYPE[lastPart(v('ptype'))] || lastPart(v('ptype')),
        tenure: lastPart(v('estate')) === 'leasehold' ? 'Leasehold' : lastPart(v('estate')) === 'freehold' ? 'Freehold' : '',
        newBuild: v('newBuild') === 'true',
        standard: !/additional/i.test(cat)
      };
    }).filter(function (s) {
      var k = [s.date, s.price, s.paon, s.saon, s.postcode].join('|');
      if (seen[k]) return false;
      seen[k] = true;
      return s.price > 0 && s.date;
    });
  }

  function saleAddress(s) {
    return [s.saon, s.paon, s.street, s.town].filter(Boolean).join(', ');
  }

  async function landRegistry(net, postcodes, sinceIso) {
    var body = 'query=' + enc(sparqlSales(postcodes, sinceIso));
    var res = await net({
      url: 'https://landregistry.data.gov.uk/landregistry/query', method: 'POST', body: body, timeout: 90,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/sparql-results+json' }
    });
    return parseSales(parseJson(res, 'Land Registry'));
  }

  function median(a) {
    if (!a.length) return null;
    var s = a.slice().sort(function (x, y) { return x - y; }), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  }

  /** Sales summary: this house's history, the postcode's sales and nearby recent sales by type. */
  function summariseSales(subjectSales, nearbySales, house) {
    var mine = subjectSales.filter(function (s) { return matchesHouse(saleAddress(s), house); });
    var byType = {};
    nearbySales.forEach(function (s) {
      if (!s.standard) return;
      (byType[s.type || 'Other'] = byType[s.type || 'Other'] || []).push(s.price);
    });
    var types = Object.keys(byType).map(function (t) {
      return { type: t, count: byType[t].length, median: median(byType[t]), min: Math.min.apply(null, byType[t]), max: Math.max.apply(null, byType[t]) };
    }).sort(function (a, b) { return b.count - a.count; });
    return { house: mine, postcode: subjectSales, nearby: nearbySales, byType: types };
  }

  /* ------------------------------------------------------------------ 3. planning applications (PlanIt) */

  function planitUrl(params) {
    var q = Object.keys(params).map(function (k) { return k + '=' + enc(params[k]); }).join('&');
    return 'https://www.planit.org.uk/api/applics/json?' + q;
  }

  function cleanApp(r) {
    var o = r.other_fields || {};
    return {
      ref: r.reference || r.uid || '',
      council: r.area_name || '',
      address: r.address || '',
      postcode: r.postcode || '',
      description: String(r.description || '').replace(/\s+/g, ' ').trim(),
      type: r.app_type || o.application_type || '',
      sourceType: o.application_type || '',
      state: r.app_state || '',
      decision: o.decision || '',
      status: o.status || '',
      size: r.app_size || '',
      received: (r.start_date || '').slice(0, 10),
      decided: (r.decided_date || '').slice(0, 10),
      distanceM: r.distance != null ? Math.round(r.distance * 1000) : null,
      url: r.url || '',
      planit: r.link || ''
    };
  }

  async function planitSearch(net, params) {
    var res = await net({ url: planitUrl(params), timeout: 60 });
    var j = parseJson(res, 'Planning applications');
    if (j.error) throw new Error('Planning applications: ' + j.error);
    return { total: j.total || 0, apps: (j.records || []).map(cleanApp) };
  }

  /** Developments that can change an area: new homes, quarries, farms, industry, roads, masts… */
  var MAJOR_WORDS = /\b(\d{2,}|up to \d+|several|multiple)\s*(no\.?\s*)?(new\s+)?(dwellings|homes|houses|units|flats|apartments|plots|lodges|caravans)\b|residential development|housing development|quarry|mineral|aggregate|landfill|waste|recycling|solar (farm|park)|photovoltaic|ground[- ]mounted|battery (storage|energy)|energy storage|wind turbine|anaerobic|warehous|distribution|industrial|employment|business park|data cent|poultry|livestock|cattle|pig unit|intensive|lambing|agricultural building|rail|motorway|bypass|link road|new access road|school|hospital|care home|supermarket|retail park|hotel|caravan|traveller|gypsy|telecommunications|\bmast\b|pylon|overhead line|high voltage|substation|sewage|treatment works|airfield|runway|outline application/i;
  var MINOR_WORDS = /extension|loft|porch|dormer|conservatory|garage|outbuilding|garden room|annex|fell|prune|tree|hedge|works to|advertisement|signage|discharge of condition|non-material|listed building consent|internal alterations|replacement windows|fence|gates/i;

  function isMajor(a) {
    if (/^(large|medium)$/i.test(a.size || '')) return true;
    if (/householder|tree|advert/i.test(a.sourceType || '')) return false;
    var d = a.description || '';
    if (MAJOR_WORDS.test(d)) return true;
    if (/outline/i.test(a.type || '') && !MINOR_WORDS.test(d)) return true;
    return false;
  }

  /** Splits applications into this house, the rest of its postcode, and the neighbours. */
  function groupPlanning(apps, house, postcode) {
    var pc = normPostcode(postcode), out = { house: [], postcode: [], nearby: [] };
    apps.forEach(function (a) {
      var samePc = normPostcode(a.postcode) === pc || normText(a.address).indexOf(normText(pc)) >= 0;
      if (matchesHouse(a.address, house) && (samePc || !a.postcode)) out.house.push(a);
      else if (samePc) out.postcode.push(a);
      else out.nearby.push(a);
    });
    function byDate(a, b) { return (b.received || '').localeCompare(a.received || ''); }
    out.house.sort(byDate);
    out.postcode.sort(byDate);
    return out;
  }

  /* ------------------------------------------------------------------ 4. designations (planning.data.gov.uk) */

  var POINT_DATASETS = ['conservation-area', 'article-4-direction-area', 'tree-preservation-zone', 'green-belt',
    'flood-risk-zone', 'area-of-outstanding-natural-beauty', 'national-park', 'listed-building-outline',
    'site-of-special-scientific-interest', 'ancient-woodland', 'scheduled-monument', 'world-heritage-site',
    'park-and-garden', 'brownfield-land', 'special-area-of-conservation'];
  var NEAR_DATASETS = ['listed-building', 'scheduled-monument', 'brownfield-land', 'ancient-woodland',
    'site-of-special-scientific-interest', 'tree', 'conservation-area', 'park-and-garden'];

  var POINT_LIKE = { 'listed-building': 1, 'tree': 1, 'brownfield-land': 1 };

  var LABELS = {
    'conservation-area': 'Conservation area', 'article-4-direction-area': 'Article 4 direction (permitted development removed)',
    'tree-preservation-zone': 'Tree preservation order area', 'tree': 'Protected tree (TPO)', 'green-belt': 'Green belt',
    'flood-risk-zone': 'Flood zone (rivers and sea)', 'area-of-outstanding-natural-beauty': 'National Landscape (AONB)',
    'national-park': 'National park', 'listed-building-outline': 'Listed building', 'listed-building': 'Listed building',
    'site-of-special-scientific-interest': 'Site of special scientific interest', 'ancient-woodland': 'Ancient woodland',
    'scheduled-monument': 'Scheduled monument', 'world-heritage-site': 'World heritage site',
    'park-and-garden': 'Registered park and garden', 'brownfield-land': 'Brownfield land (previously developed)',
    'special-area-of-conservation': 'Special area of conservation'
  };

  function cleanEntity(e, lat, lng) {
    var out = { dataset: e.dataset, label: LABELS[e.dataset] || e.dataset, name: e.name || '', reference: e.reference || '' };
    Object.keys(e).forEach(function (k) {
      if (/^(geometry|point|entity|prefix|typology|organisation-entity|entry-date|dataset|name|reference|quality)$/.test(k)) return;
      var v = e[k];
      if (v === '' || v == null || typeof v === 'object') return;
      out[k] = String(v).slice(0, 200);
    });
    // A distance only means something for small, point-like records; an area (a canal conservation
    // area, a wood) is "within 250 m" when it crosses the circle, wherever its centre is
    var m = /POINT\s*\(\s*([-0-9.]+)\s+([-0-9.]+)\s*\)/.exec(e.point || '');
    if (m && lat != null && POINT_LIKE[e.dataset]) out.distanceM = Math.round(distanceM(lat, lng, parseFloat(m[2]), parseFloat(m[1])));
    return out;
  }

  function planningDataUrl(base, datasets, extra) {
    return 'https://www.planning.data.gov.uk/entity.json?' + base + datasets.map(function (d) { return '&dataset=' + d; }).join('') + (extra || '');
  }

  async function designations(net, lat, lng) {
    var at = parseJson(await net({ url: planningDataUrl('latitude=' + lat.toFixed(6) + '&longitude=' + lng.toFixed(6), POINT_DATASETS, '&limit=100'), timeout: 60 }), 'Designations');
    var here = (at.entities || []).map(function (e) { return cleanEntity(e, null, null); });
    var near = [], nearError = '';
    try {
      var wkt = circleWkt(lat, lng, 250);
      var nj = parseJson(await net({ url: planningDataUrl('geometry=' + enc(wkt) + '&geometry_relation=intersects', NEAR_DATASETS, '&limit=100'), timeout: 60 }), 'Nearby designations');
      near = (nj.entities || []).map(function (e) { return cleanEntity(e, lat, lng); })
        .filter(function (e) { return !here.some(function (h) { return h.dataset === e.dataset && h.reference === e.reference; }); });
      near.sort(function (a, b) { return (a.distanceM == null ? 9e9 : a.distanceM) - (b.distanceM == null ? 9e9 : b.distanceM); });
    } catch (e) {
      nearError = String(e.message || e);
    }
    return { here: here, near: near.slice(0, 40), nearError: nearError };
  }

  /* ------------------------------------------------------------------ 5. Environment Agency flood risk */

  var EA = {
    rivers: { base: 'https://environment.data.gov.uk/spatialdata/nafra2-risk-of-flooding-from-rivers-and-sea/wms', layer: 'rofrs_4band', name: 'Rivers and the sea' },
    surface: { base: 'https://environment.data.gov.uk/spatialdata/nafra2-risk-of-flooding-from-surface-water/wms', layer: 'rofsw', name: 'Surface water' }
  };

  function wmsUrl(src, request, box, size, extra) {
    return src.base + '?service=WMS&version=1.3.0&request=' + request + '&layers=' + src.layer + '&styles=&crs=CRS:84' +
      '&bbox=' + [box.w, box.s, box.e, box.n].map(function (x) { return x.toFixed(6); }).join(',') +
      '&width=' + size + '&height=' + size + (extra || '');
  }

  /* Web Mercator (EPSG:3857), the projection of Google maps, so flood layers line up with them. */
  var MERC = 20037508.342789244;
  function merc(lat, lng) {
    return { x: lng * MERC / 180, y: Math.log(Math.tan((90 + lat) * Math.PI / 360)) * 6378137 };
  }
  /** The EPSG:3857 box of a Google map tile (x, y, zoom). */
  function tileBox(x, y, z) {
    var size = 2 * MERC / Math.pow(2, z), minx = -MERC + x * size, maxy = MERC - y * size;
    return { minx: minx, miny: maxy - size, maxx: minx + size, maxy: maxy };
  }
  /** The EPSG:3857 box of a Google static map of w x h (logical) pixels at a zoom, centred on a point. */
  function staticBox(lat, lng, zoom, w, h) {
    var res = 2 * MERC / 256 / Math.pow(2, zoom), c = merc(lat, lng);
    return { minx: c.x - w / 2 * res, miny: c.y - h / 2 * res, maxx: c.x + w / 2 * res, maxy: c.y + h / 2 * res, res: res };
  }
  function unmerc(x, y) {
    return { lng: x * 180 / MERC, lat: (2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180 / Math.PI };
  }
  /**
   * A flood layer picture (transparent PNG) covering an EPSG:3857 box. It is asked for in
   * longitude/latitude (CRS:84), which the EA service is known to answer; over a few hundred
   * metres the difference from Google's projection is far below a pixel.
   */
  function wmsBox(src, b, w, h) {
    var sw = unmerc(b.minx, b.miny), ne = unmerc(b.maxx, b.maxy);
    return src.base + '?service=WMS&version=1.3.0&request=GetMap&layers=' + src.layer + '&styles=&crs=CRS:84' +
      '&bbox=' + [sw.lng, sw.lat, ne.lng, ne.lat].map(function (v) { return v.toFixed(7); }).join(',') +
      '&width=' + w + '&height=' + h + '&format=image/png&transparent=true';
  }
  function legendUrl(src) {
    return src.base + '?service=WMS&version=1.3.0&request=GetLegendGraphic&format=image/png&layer=' + src.layer;
  }

  /** The likelihood band in a GetFeatureInfo answer, whatever the field is called. */
  function bandFrom(props) {
    var found = '';
    Object.keys(props || {}).forEach(function (k) {
      var v = String(props[k]);
      if (!found && /^(very low|low|medium|high)$/i.test(v.trim())) found = v.trim();
    });
    if (!found) {
      Object.keys(props || {}).forEach(function (k) {
        var v = String(props[k]);
        if (!found && /risk|band|likelihood|prob/i.test(k) && v && v.length < 40) found = v;
      });
    }
    return found ? found.charAt(0).toUpperCase() + found.slice(1).toLowerCase() : '';
  }

  var BAND_ORDER = { 'High': 4, 'Medium': 3, 'Low': 2, 'Very low': 1 };

  function parseFloodInfo(json) {
    var feats = (json && json.features) || [];
    var bands = feats.map(function (f) { return bandFrom(f.properties); }).filter(Boolean);
    bands.sort(function (a, b) { return (BAND_ORDER[b] || 0) - (BAND_ORDER[a] || 0); });
    var props = feats.length ? feats[0].properties : null;
    return { band: bands[0] || (feats.length ? 'At risk (band not given)' : 'Very low or none'), features: feats.length, props: props };
  }

  /** One flood source at the house (GetFeatureInfo) plus its map picture for the 150 m around it. */
  async function floodSource(net, src, lat, lng, readPixels) {
    var box = boxAround(lat, lng, 60);
    var info = parseFloodInfo(parseJson(await net({ url: wmsUrl(src, 'GetFeatureInfo', box, 101, '&query_layers=' + src.layer + '&i=50&j=50&info_format=application/json&feature_count=10') }), src.name + ' flood risk'));
    var out = { source: src.name, band: info.band, at: info.features > 0, props: info.props };
    if (readPixels) {
      try {
        var big = boxAround(lat, lng, 150), size = 121;
        var img = await net({ url: wmsUrl(src, 'GetMap', big, size, '&format=image/png&transparent=true'), binary: true });
        if (img && img.status === 200 && img.base64) {
          out.image = 'data:image/png;base64,' + img.base64;
          var px = await readPixels(out.image, size);
          if (px) out.map = analyseFloodPixels(px, size, size, 300 / size);
        }
      } catch (e) {
        out.mapError = String(e.message || e);
      }
    }
    return out;
  }

  async function floodWarningAreas(net, lat, lng) {
    var j = parseJson(await net({ url: 'https://environment.data.gov.uk/flood-monitoring/id/floodAreas?lat=' + lat.toFixed(5) + '&long=' + lng.toFixed(5) + '&dist=1.5' }), 'Flood warning areas');
    return (j.items || []).map(function (a) {
      return { name: a.label || '', river: a.riverOrSea || '', code: a.notation || a.fwdCode || '', description: String(a.description || '').slice(0, 240) };
    });
  }

  /* ------------------------------------------------------------------ 6. historic landfill (Environment Agency) */

  async function landfill(net, lat, lng) {
    var box = boxAround(lat, lng, 1000);
    var url = 'https://environment.data.gov.uk/spatialdata/historic-landfill/ogc/features/v1/collections/Historic_Landfill_Sites/items?f=' + enc('application/json') +
      '&bbox=' + [box.w, box.s, box.e, box.n].map(function (x) { return x.toFixed(6); }).join(',') + '&limit=50';
    var j = parseJson(await net({ url: url, timeout: 60 }), 'Historic landfill');
    return parseLandfill(j, lat, lng);
  }

  function parseLandfill(j, lat, lng) {
    return ((j && j.features) || []).map(function (f) {
      var p = f.properties || {}, info = {};
      Object.keys(p).forEach(function (k) {
        var v = p[k];
        if (v === null || v === '' || typeof v === 'object' || /shape|objectid|fid|area|length|globalid/i.test(k)) return;
        info[k] = String(v).slice(0, 120);
      });
      var name = '';
      Object.keys(p).forEach(function (k) { if (!name && /name/i.test(k) && p[k]) name = String(p[k]); });
      var d = polygonDistance(f.geometry, lat, lng);
      return { name: name || 'Unnamed site', distanceM: d == null ? null : Math.round(d), info: info };
    }).sort(function (a, b) { return (a.distanceM == null ? 9e9 : a.distanceM) - (b.distanceM == null ? 9e9 : b.distanceM); });
  }

  /* ------------------------------------------------------------------ 7. EPC (government data service) */

  var EPC_API = 'https://api.get-energy-performance-data.communities.gov.uk/api';
  function nk(k) { return String(k).toLowerCase().replace(/[^a-z0-9]/g, ''); }

  /** The first value whose key (ignoring case and punctuation) is one of the names. */
  function pick(rec, names) {
    var keys = Object.keys(rec || {}), want = names.map(nk);
    for (var i = 0; i < want.length; i++) {
      for (var j = 0; j < keys.length; j++) {
        if (nk(keys[j]) === want[i]) { var v = rec[keys[j]]; if (v !== null && v !== '' && typeof v !== 'object') return v; }
      }
    }
    return '';
  }

  /** The list of certificates in an answer, whatever it is wrapped in. */
  function epcRecords(j) {
    if (Array.isArray(j)) return j;
    if (!j || typeof j !== 'object') return [];
    var keys = ['data', 'rows', 'results', 'certificates', 'items', 'assessments', 'content'];
    for (var i = 0; i < keys.length; i++) {
      var v = j[keys[i]];
      if (Array.isArray(v)) return v;
      if (v && typeof v === 'object') { var inner = epcRecords(v); if (inner.length) return inner; }
    }
    var arrays = Object.keys(j).map(function (k) { return j[k]; }).filter(function (v) { return Array.isArray(v) && v.length && typeof v[0] === 'object'; });
    return arrays[0] || [];
  }

  /** A certificate record in plain fields (and all its simple values, for the AI). */
  function cleanEpc(r) {
    var flat = {};
    (function walk(o, prefix) {
      Object.keys(o || {}).forEach(function (k) {
        var v = o[k];
        if (v === null || v === '') return;
        if (typeof v === 'object' && !Array.isArray(v)) walk(v, prefix + k + '.');
        else if (Array.isArray(v)) { if (v.length && typeof v[0] !== 'object') flat[prefix + k] = v.join(', '); }
        else flat[prefix + k] = v;
      });
    })(r, '');
    var line = [pick(flat, ['address', 'addressLine1', 'address1', 'address.addressLine1']), pick(flat, ['addressLine2', 'address2', 'address.addressLine2']), pick(flat, ['addressLine3', 'address3', 'address.addressLine3'])].filter(Boolean).join(', ');
    var cert = String(pick(flat, ['certificateNumber', 'rrn', 'lmkKey', 'certificateId', 'reportReferenceNumber']) || '');
    var score = parseInt(pick(flat, ['currentEnergyEfficiency', 'currentEnergyEfficiencyRating', 'currentEnergyEfficiencyScore', 'energyEfficiencyRating', 'currentSapScore', 'sapScore']), 10);
    var pscore = parseInt(pick(flat, ['potentialEnergyEfficiency', 'potentialEnergyEfficiencyRating', 'potentialEnergyEfficiencyScore', 'potentialSapScore']), 10);
    var band = String(pick(flat, ['currentEnergyEfficiencyBand', 'currentEnergyRating', 'currentEnergyBand', 'energyRating', 'currentBand', 'energyBand', 'rating']) || '').toUpperCase().slice(0, 1);
    var pband = String(pick(flat, ['potentialEnergyEfficiencyBand', 'potentialEnergyRating', 'potentialEnergyBand', 'potentialBand']) || '').toUpperCase().slice(0, 1);
    var area = parseFloat(pick(flat, ['totalFloorArea', 'floorArea', 'totalFloorAreaM2']));
    var details = {};
    Object.keys(flat).forEach(function (k) { var v = String(flat[k]); if (v.length < 220) details[k] = v; });
    return {
      address: line, postcode: String(pick(flat, ['postcode', 'address.postcode']) || ''), certificate: cert,
      band: /^[A-G]$/.test(band) ? band : bandOf(score), score: isNaN(score) ? null : score,
      potentialBand: /^[A-G]$/.test(pband) ? pband : bandOf(pscore), potentialScore: isNaN(pscore) ? null : pscore,
      date: String(pick(flat, ['registrationDate', 'lodgementDate', 'lodgementDateTime', 'inspectionDate', 'dateOfAssessment', 'dateOfRegistration']) || '').slice(0, 10),
      floorArea: isNaN(area) ? null : area,
      propertyType: String(pick(flat, ['propertyType', 'dwellingType']) || ''), builtForm: String(pick(flat, ['builtForm']) || ''),
      ageBand: String(pick(flat, ['constructionAgeBand', 'constructionAge']) || ''),
      walls: String(pick(flat, ['wallsDescription', 'walls']) || ''), roof: String(pick(flat, ['roofDescription', 'roof']) || ''),
      floor: String(pick(flat, ['floorDescription']) || ''), windows: String(pick(flat, ['windowsDescription', 'glazedType', 'glazingType']) || ''),
      heating: String(pick(flat, ['mainheatDescription', 'mainHeatingDescription', 'mainHeating']) || ''), fuel: String(pick(flat, ['mainFuel', 'mainFuelType']) || ''),
      hotWater: String(pick(flat, ['hotwaterDescription', 'hotWaterDescription']) || ''),
      rooms: String(pick(flat, ['numberHabitableRooms', 'habitableRooms']) || ''),
      url: cert ? 'https://find-energy-certificate.service.gov.uk/energy-certificate/' + encodeURIComponent(cert) : '',
      details: details
    };
  }

  function bandOf(score) {
    if (score == null || isNaN(score)) return '';
    return score >= 92 ? 'A' : score >= 81 ? 'B' : score >= 69 ? 'C' : score >= 55 ? 'D' : score >= 39 ? 'E' : score >= 21 ? 'F' : 'G';
  }

  async function epcLookup(net, key, postcode, house) {
    var headers = { Authorization: 'Bearer ' + key, Accept: 'application/json' }, pc = normPostcode(postcode);
    // The register's exact address form is tried in turn; what each answered is kept to show if none works
    var forms = [
      EPC_API + '/domestic/search?postcode=' + enc(pc),
      EPC_API + '/domestic/search?postcode=' + enc(pc.replace(' ', '')),
      EPC_API + '/domestic/search?postcodes=' + enc(pc),
      EPC_API + '/domestic/search?address=' + enc(pc)
    ];
    var res = null, tried = [];
    for (var f = 0; f < forms.length; f++) {
      res = await net({ url: forms[f], headers: headers, timeout: 60 });
      if (res.status === 401 || res.status === 403) throw new Error('the EPC key was not accepted (' + res.status + ': ' + String(res.body || '').slice(0, 160) + ')');
      tried.push(res.status + ' ' + forms[f].replace(EPC_API, '') + (res.status === 200 ? '' : ' → ' + String(res.body || '').replace(/\s+/g, ' ').slice(0, 160)));
      if (res.status === 200) break;
      if (res.status !== 400 && res.status !== 404 && res.status !== 422) break;
    }
    if (!res || res.status !== 200) {
      var e = new Error('the register did not answer as expected: ' + tried.join(' | '));
      e.tried = tried;
      throw e;
    }
    var j;
    try { j = JSON.parse(res.body); } catch (x) { return { raw: 'Not JSON: ' + String(res.body || '').slice(0, 1200), house: [], count: 0 }; }
    var all = epcRecords(j).map(cleanEpc);
    if (!all.length && !Array.isArray(j) && !epcRecords(j).length && Object.keys(j || {}).length) {
      return { raw: JSON.stringify(j).slice(0, 1500), house: [], count: 0 };
    }
    // Certificates found but none with a readable address: show one, so the reading can be fixed
    if (all.length && !all.some(function (c) { return c.address; })) return { raw: 'Address not found in: ' + JSON.stringify(epcRecords(j)[0]).slice(0, 1400), house: [], count: all.length };
    var mine = all.filter(function (c) { return matchesHouse(c.address, house); }).sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
    var latest = mine[0] || null;
    // The full certificate (walls, roof, heating…) when the search gave only a summary
    if (latest && latest.certificate && !latest.walls && !latest.heating) {
      var tries = ['/certificate?certificate_number=', '/certificate?certificateNumber=', '/certificate/'];
      for (var i = 0; i < tries.length; i++) {
        try {
          var r = await net({ url: EPC_API + tries[i] + enc(latest.certificate), headers: headers, timeout: 60 });
          if (r.status !== 200) continue;
          var cj = JSON.parse(r.body), rec = epcRecords(cj)[0] || (cj && (cj.data && !Array.isArray(cj.data) ? cj.data : cj));
          var full = cleanEpc(rec);
          if (full.walls || full.heating || full.roof) {
            Object.keys(full).forEach(function (k) { if (full[k] !== '' && full[k] != null && !(k === 'details' && !Object.keys(full[k]).length)) latest[k] = k === 'details' ? Object.assign({}, latest.details, full.details) : full[k]; });
            break;
          }
        } catch (e) { /* the summary is still useful */ }
      }
    }
    return { house: mine, latest: latest, count: all.length };
  }

  /* ------------------------------------------------------------------ handy links for screenshots */

  function links(postcode, lat, lng) {
    var pc = normPostcode(postcode), slug = pc.toLowerCase().replace(' ', '-');
    return {
      rightmoveSold: 'https://www.rightmove.co.uk/house-prices/' + slug + '.html',
      epc: 'https://find-energy-certificate.service.gov.uk/find-a-certificate/search-by-postcode?postcode=' + enc(pc),
      flood: 'https://check-long-term-flood-risk.service.gov.uk/postcode',
      radon: 'https://www.ukradon.org/information/ukmaps',
      title: 'https://search-property-information.service.gov.uk/'
    };
  }

  /* ------------------------------------------------------------------ run them all */

  /**
   * input: {house: {number, name, street}, postcode}. opts: {net, readPixels, onStep(id, state, text)}.
   * Every check is tried; one that fails is reported and the others carry on.
   */
  async function runAll(input, opts) {
    var net = opts.net, step = opts.onStep || function () {}, now = opts.now || Date.now();
    var data = { postcode: normPostcode(input.postcode), house: input.house, checkedAt: new Date(now).toISOString(), steps: {} };
    function note(id, state, text) { data.steps[id] = { state: state, text: text }; step(id, state, text); }
    async function attempt(id, startText, fn) {
      note(id, 'run', startText);
      try { return await fn(); } catch (e) { note(id, 'fail', String(e && e.message || e)); return null; }
    }
    var pause = opts.pause || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

    data.location = await attempt('postcode', 'Finding the postcode…', async function () {
      var loc = await lookupPostcode(net, input.postcode);
      note('postcode', 'ok', [loc.parish, loc.district].filter(Boolean).join(', ') || loc.postcode);
      return loc;
    });
    if (!data.location) return data;
    var lat = data.location.lat, lng = data.location.lng;
    data.links = links(data.postcode, lat, lng);

    data.sales = await attempt('sales', 'Sale history (HM Land Registry)…', async function () {
      var subject = await landRegistry(net, [data.postcode]);
      var near = [], nearError = '', since = iso(yearsAgo(3, now));
      try {
        var pcs = (await nearbyPostcodes(net, lat, lng, 1000)).map(function (p) { return p.postcode; }).filter(function (p) { return normPostcode(p) !== data.postcode; }).slice(0, 40);
        if (!pcs.length) nearError = 'no other postcodes within 1 km';
        // a few postcodes per question keeps each one quick; dates are filtered here
        for (var b = 0; b < pcs.length; b += 10) {
          try { near = near.concat(await landRegistry(net, pcs.slice(b, b + 10))); } catch (e) { nearError = String(e.message || e); }
        }
        near = near.filter(function (x) { return x.date >= since; }).sort(function (x, y) { return y.date.localeCompare(x.date); });
      } catch (e) { nearError = String(e.message || e); }
      var s = summariseSales(subject, near, input.house);
      s.nearError = near.length ? '' : nearError;
      if (s.house.length) {
        var last = s.house[0];
        data.address = { line1: titleCase([last.saon, last.paon].filter(Boolean).join(', ') + ' ' + last.street).replace(/\s+,/g, ','), town: titleCase(last.town) };
      }
      note('sales', 'ok', (s.house.length ? s.house.length + ' sale' + (s.house.length > 1 ? 's' : '') + ' of this house, ' : 'No sale of this house found, ') +
        subject.length + ' in the postcode, ' + (near.length ? near.length + ' nearby in 3 years' : 'nearby sales not available' + (nearError ? ' (' + nearError + ')' : '')));
      return s;
    });

    if (opts.epcKey) {
      data.epc = await attempt('epc', 'EPC from the government register…', async function () {
        var e = await epcLookup(net, opts.epcKey, data.postcode, input.house);
        if (e.raw) note('epc', 'fail', 'answer not understood (see What the app found)');
        else note('epc', 'ok', e.latest ? 'Rated ' + (e.latest.band || '?') + (e.latest.score != null ? ' (' + e.latest.score + ')' : '') + (e.latest.date ? ', ' + e.latest.date.slice(0, 4) : '') + (e.latest.floorArea ? ', ' + e.latest.floorArea + ' m²' : '') : 'No certificate matched this house (' + e.count + ' in the postcode)');
        return e;
      });
    }

    data.planning = await attempt('planning', 'Planning applications…', async function () {
      var near = await planitSearch(net, { pcode: data.postcode, krad: '0.25', pg_sz: '300', compress: '1' });
      var g = groupPlanning(near.apps, input.house, data.postcode);
      g.nearby = g.nearby.slice(0, 60);
      await pause(800);
      try {
        var big = await planitSearch(net, { pcode: data.postcode, krad: '2', start_date: iso(yearsAgo(8, now)), not_near: '1', pg_sz: '300', compress: '1' });
        var seenRefs = {};
        g.house.concat(g.postcode, g.nearby).forEach(function (a) { seenRefs[a.ref] = 1; });
        g.major = big.apps.filter(function (a) { return !seenRefs[a.ref] && isMajor(a); }).slice(0, 30);
        g.majorChecked = big.apps.length;
      } catch (e) { g.major = []; g.majorError = String(e.message || e); }
      g.council = (near.apps[0] && near.apps[0].council) || '';
      note('planning', 'ok', g.house.length + ' for this house, ' + g.postcode.length + ' elsewhere in the postcode, ' + (g.major || []).length + ' larger developments within 2 km');
      return g;
    });

    data.designations = await attempt('designations', 'Conservation area, listed buildings, green belt…', async function () {
      var d = await designations(net, lat, lng);
      note('designations', 'ok', d.here.length ? d.here.map(function (x) { return x.label; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(', ') : 'None at the house; ' + d.near.length + ' within 250 m');
      return d;
    });

    data.flood = await attempt('flood', 'Flood risk (Environment Agency)…', async function () {
      var f = { rivers: null, surface: null, areas: [] };
      var errs = [];
      try { f.rivers = await floodSource(net, EA.rivers, lat, lng, opts.readPixels); } catch (e) { errs.push(String(e.message || e)); }
      try { f.surface = await floodSource(net, EA.surface, lat, lng, opts.readPixels); } catch (e) { errs.push(String(e.message || e)); }
      try { f.areas = await floodWarningAreas(net, lat, lng); } catch (e) { errs.push(String(e.message || e)); }
      if (!f.rivers && !f.surface) throw new Error(errs.join('; ') || 'no answer');
      f.errors = errs;
      note('flood', 'ok', 'Rivers and sea: ' + (f.rivers ? f.rivers.band : '?') + '; surface water: ' + (f.surface ? f.surface.band : '?'));
      return f;
    });

    data.landfill = await attempt('landfill', 'Historic landfill within 1 km…', async function () {
      var l = await landfill(net, lat, lng);
      note('landfill', 'ok', l.length ? l.length + ' site' + (l.length > 1 ? 's' : '') + ', nearest ' + (l[0].distanceM != null ? l[0].distanceM + ' m' : 'nearby') : 'None found within 1 km');
      return l;
    });

    return data;
  }

  var api = {
    normPostcode: normPostcode, normText: normText, matchesHouse: matchesHouse, distanceM: distanceM, boxAround: boxAround,
    circleWkt: circleWkt, polygonDistance: polygonDistance, analyseFloodPixels: analyseFloodPixels,
    sparqlSales: sparqlSales, parseSales: parseSales, saleAddress: saleAddress, summariseSales: summariseSales, median: median,
    cleanApp: cleanApp, groupPlanning: groupPlanning, planitUrl: planitUrl, cleanEntity: cleanEntity, LABELS: LABELS,
    bandFrom: bandFrom, parseFloodInfo: parseFloodInfo, parseLandfill: parseLandfill, wmsUrl: wmsUrl, EA: EA,
    links: links, runAll: runAll, lookupPostcode: lookupPostcode, UA_NOTE: UA_NOTE, titleCase: titleCase, isMajor: isMajor,
    epcRecords: epcRecords, cleanEpc: cleanEpc, epcLookup: epcLookup, bandOf: bandOf,
    merc: merc, tileBox: tileBox, staticBox: staticBox, unmerc: unmerc, wmsBox: wmsBox, legendUrl: legendUrl
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Checks = api;
})(typeof window !== 'undefined' ? window : this);
