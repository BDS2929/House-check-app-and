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

  /** "sw1a1aa" → "SW1A 1AA"; '' if it does not look like a UK postcode. */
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

  /** "ROSE COTTAGE, 4, MILL LANE" → "Rose Cottage, 4, Mill Lane" (postcodes stay in capitals). */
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
    // "The Willows" also matches "Willows"; a name of one generic word is not enough on its own
    if (name) {
      // The name's words in order ("The Willows" also matches "Willows"), but not when they are part of
      // a different name ("Willows Cottage")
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
    // "Mill Lane" vs "MILL LANE"; "Main Road" vs "MAIN RD"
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
      constituency: r.parliamentary_constituency || '', districtCode: (r.codes && r.codes.admin_district) || '',
      pfa: r.pfa || '', pfaCode: (r.codes && r.codes.pfa) || '',
      lsoa: (r.codes && (r.codes.lsoa21 || r.codes.lsoa)) || '', lsoaName: r.lsoa21 || r.lsoa || '',
      // Scotland's deprivation index uses the 2011 data zones, Northern Ireland's the 2001 super output areas
      lsoa11: (r.codes && (r.codes.lsoa11 || r.codes.lsoa)) || ''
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

  function money(n) { return '£' + Math.round(n).toLocaleString('en-GB'); }

  function median(a) {
    if (!a.length) return null;
    var s = a.slice().sort(function (x, y) { return x - y; }), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  }

  /** Sales summary: this house's history, the postcode's sales and nearby recent sales by type. */
  /**
   * This house: every sale on record. The rest of the postcode: the last 10 years. Nearby: as asked
   * for (3 years). since10 is an ISO date ten years back.
   */
  function summariseSales(subjectSales, nearbySales, house, since10) {
    var mine = subjectSales.filter(function (s) { return matchesHouse(saleAddress(s), house); });
    var postcode = subjectSales.filter(function (s) { return mine.indexOf(s) >= 0 || !since10 || s.date >= since10; });
    var byType = {};
    nearbySales.forEach(function (s) {
      if (!s.standard) return;
      (byType[s.type || 'Other'] = byType[s.type || 'Other'] || []).push(s.price);
    });
    var types = Object.keys(byType).map(function (t) {
      return { type: t, count: byType[t].length, median: median(byType[t]), min: Math.min.apply(null, byType[t]), max: Math.max.apply(null, byType[t]) };
    }).sort(function (a, b) { return b.count - a.count; });
    return { house: mine, postcode: postcode, postcodeSince: since10 || '', postcodeAll: subjectSales.length, nearby: nearbySales, byType: types };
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

  /** The council's planning register (the start of its application pages), for a direct link. */
  function registerOf(apps) {
    var counts = {};
    (apps || []).forEach(function (a) {
      var m = /^(https?:\/\/[^\/]+)(\/[^?#]*?)?(\/[^\/?#]*)?(\?|#|$)/.exec(a.url || '');
      if (m) counts[m[1]] = (counts[m[1]] || 0) + 1;
    });
    var best = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
    return best ? best + '/' : '';
  }

  /**
   * PlanIt, a page at a time: it refuses answers over 1 MB, so pages are kept small, and a page
   * that is still too big is asked for again in halves.
   */
  async function planitSearch(net, params, maxPages, pause) {
    var size = Math.min(parseInt(params.pg_sz, 10) || 100, 100), apps = [], total = 0, page = 1, pages = maxPages || 3;
    while (page <= pages) {
      var res = await net({ url: planitUrl(Object.assign({}, params, { pg_sz: String(size), page: String(page) })), timeout: 60 });
      if (res.status === 400 && /too large/i.test(String(res.body)) && size > 20) {
        // the same records again in smaller pages
        var first = (page - 1) * size;
        size = Math.floor(size / 2);
        page = Math.floor(first / size) + 1;
        pages = Math.ceil((maxPages || 3) * 100 / size);
        continue;
      }
      var j = parseJson(res, 'Planning applications');
      if (j.error) throw new Error('Planning applications: ' + j.error);
      var recs = (j.records || []).map(cleanApp);
      total = j.total || total;
      apps = apps.concat(recs);
      if (recs.length < size || (total && apps.length >= total)) break;
      page++;
      if (pause) await pause(600);
    }
    var seen = {};
    return { total: total || apps.length, apps: apps.filter(function (a) { var k = a.ref + '|' + a.council; if (seen[k]) return false; seen[k] = 1; return true; }) };
  }

  /** Developments that can change an area: new homes, quarries, farms, industry, roads, masts… */
  var MAJOR_WORDS = /\b(\d{2,}|up to \d+|several|multiple)\s*(no\.?\s*)?(new\s+)?(dwellings|homes|houses|units|flats|apartments|plots|lodges|caravans)\b|residential development|housing development|quarry|mineral|aggregate|landfill|waste|recycling|solar (farm|park)|photovoltaic|ground[- ]mounted|battery (storage|energy)|energy storage|wind turbine|anaerobic|warehous|distribution|industrial|employment|business park|data cent|poultry|livestock|cattle|pig unit|intensive|lambing|agricultural building|rail|motorway|bypass|link road|new access road|school|hospital|care home|supermarket|retail park|hotel|caravan|traveller|gypsy|telecommunications|\bmast\b|pylon|overhead line|high voltage|substation|sewage|treatment works|airfield|runway|outline application/i;
  var MINOR_WORDS = /extension|loft|porch|dormer|conservatory|garage|outbuilding|garden room|annex|fell|prune|tree|hedge|works to|advertisement|signage|discharge of condition|non-material|listed building consent|internal alterations|replacement windows|fence|gates/i;

  /**
   * Signs that permitted development rights may be removed or limited at the house: a planning
   * condition (in the house's own permissions, the estate's permission, or neighbours asking to vary
   * it), an Article 4 direction. Each: { restriction, detail, source, certainty, url }.
   */
  var PD_WORDS = /permitted development|\bp\.?d\.? rights|remov\w* (of )?(the )?(pd|permitted)|article 4|class(es)? [a-h]\b(?![a-z])|part 1\b|schedule 2/i;
  var CONDITION_WORDS = /(variation|vary|removal|remove|discharge|non[- ]?material amendment|section 73|s\.?73)\b[^.]{0,40}condition|condition\s*(no\.?\s*)?\d+/i;
  function pdSignals(data) {
    var pl = (data && data.planning) || {}, out = [], seen = {};
    function add(x) { var k = x.restriction + '|' + (x.ref || ''); if (seen[k]) return; seen[k] = 1; out.push(x); }
    function approved(a) { return /approv|grant|permit|allowed|lawful/i.test((a.decision || '') + ' ' + (a.state || '')) && !/refus|reject|withdraw/i.test(a.decision || ''); }
    (pl.house || []).forEach(function (a) {
      var d = a.description || '';
      if (PD_WORDS.test(d)) add({ restriction: 'Permitted development may be limited at this house', detail: a.ref + ': ' + d, source: 'Planning record for the house', certainty: 'Likely', url: a.url, ref: a.ref });
      else if (CONDITION_WORDS.test(d)) add({ restriction: 'A planning condition on this house was changed or discharged', detail: a.ref + ': ' + d + '. Read the condition: it may limit extensions, outbuildings or fences.', source: 'Planning record for the house', certainty: 'To check', url: a.url, ref: a.ref });
    });
    (pl.postcode || []).forEach(function (a) {
      var d = a.description || '';
      // neighbours asking to remove or vary a condition about permitted development: the estate likely has one
      if (PD_WORDS.test(d) && CONDITION_WORDS.test(d)) add({ restriction: 'Neighbours applied to lift a condition on permitted development', detail: a.ref + ' (' + a.address + '): ' + d + '. Houses on the same estate usually carry the same condition.', source: 'Planning record in the postcode', certainty: 'Likely', url: a.url, ref: a.ref });
      else if (PD_WORDS.test(d)) add({ restriction: 'A planning record in the postcode mentions permitted development', detail: a.ref + ' (' + a.address + '): ' + d, source: 'Planning record in the postcode', certainty: 'To check', url: a.url, ref: a.ref });
    });
    // a householder application for works that are normally permitted development: the right may have been removed
    var normallyPd = /single[- ]storey rear|rear extension|outbuilding|garden (room|building)|summer ?house|loft conversion|dormer|porch|garage conversion|convert\w* (the )?garage|fence|wall|gate/i;
    var asks = (pl.house || []).concat(pl.postcode || []).filter(function (a) { return /householder|full/i.test((a.sourceType || '') + ' ' + (a.type || '')) && normallyPd.test(a.description || '') && !PD_WORDS.test(a.description || ''); });
    if (asks.length >= 2) add({ restriction: 'Neighbours needed planning permission for small works', detail: asks.slice(0, 4).map(function (a) { return a.ref + ': ' + a.description; }).join('; ') + '. Works like these are often permitted development; full applications for them can mean a condition or Article 4 direction removes that right.', source: 'Planning records', certainty: 'To check' });
    // the estate's own permission
    var house = (data && data.sales && data.sales.house) || [], newBuild = house.filter(function (s) { return s.newBuild; })[0];
    (pl.estate || []).slice(0, 2).forEach(function (a) {
      if (approved(a) || !a.decision) add({ restriction: 'The estate\'s permission may remove permitted development rights', detail: a.ref + ': ' + a.description + (newBuild ? '. The house was first sold new in ' + String(newBuild.date).slice(0, 4) + '.' : '') + ' Permissions for new estates often include a condition removing extensions, outbuildings or fences from permitted development: read its decision notice.', source: 'Planning record close by', certainty: newBuild ? 'Likely' : 'To check', url: a.url, ref: a.ref });
    });
    if (newBuild && !(pl.estate || []).length) add({ restriction: 'Built as a new home: check its permission for conditions', detail: 'First sold new in ' + String(newBuild.date).slice(0, 4) + '. The planning permission for the house or its estate may remove permitted development rights; the council\'s planning register has its decision notice.', source: 'Sale records', certainty: 'To check' });
    // approved permissions for the house: their conditions are worth reading
    var used = out.map(function (x) { return x.ref; });
    var ok = (pl.house || []).filter(approved).filter(function (a) { return used.indexOf(a.ref) < 0; });
    if (ok.length && !out.some(function (x) { return /this house/.test(x.source); })) add({ restriction: 'Conditions on the house\'s own permissions', detail: ok.slice(0, 5).map(function (a) { return a.ref + (a.decided ? ' (' + a.decided.slice(0, 4) + ')' : ''); }).join(', ') + ': a condition can remove permitted development rights. Read each decision notice.', source: 'Planning records for the house', certainty: 'To check', url: ok[0].url });
    ((data && data.designations && data.designations.here) || []).forEach(function (x) {
      if (/article 4/i.test(x.label)) add({ restriction: 'Article 4 direction: some permitted development removed', detail: (x.name || '') + ' Check which classes of works it covers with the council.', source: 'Public planning data', certainty: 'Confirmed' });
    });
    return out;
  }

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
    rivers: { base: 'https://environment.data.gov.uk/spatialdata/nafra2-risk-of-flooding-from-rivers-and-sea/wms', layer: 'rofrs_4band', name: 'Rivers and the sea', by: 'Environment Agency' },
    surface: { base: 'https://environment.data.gov.uk/spatialdata/nafra2-risk-of-flooding-from-surface-water/wms', layer: 'rofsw', name: 'Surface water', by: 'Environment Agency' }
  };
  /* Wales: Natural Resources Wales, Flood Risk Assessment Wales (DataMapWales, OGL) */
  var NRW_WMS = 'https://datamap.gov.wales/geoserver/ows';
  var NRW = {
    rivers: { base: NRW_WMS, layer: 'inspire-nrw:NRW_FLOOD_RISK_FROM_RIVERS,inspire-nrw:NRW_FLOOD_RISK_FROM_SEA', name: 'Rivers and the sea', by: 'Natural Resources Wales' },
    surface: { base: NRW_WMS, layer: 'inspire-nrw:NRW_FLOOD_RISK_FROM_SURFACE_WATER_SMALL_WATERCOURSES', name: 'Surface water', by: 'Natural Resources Wales' }
  };
  /* Scotland: SEPA flood maps (ArcGIS, OGL). Layers: river 0-2, surface water 3-5, coastal 6-8 (high, medium, low likelihood) */
  var SEPA_MAP = 'https://map.sepa.org.uk/server/rest/services/Open/Flood_Maps/MapServer';
  var SEPA = {
    rivers: { type: 'arcgis', base: SEPA_MAP, layers: [0, 1, 2, 6, 7, 8], bands: { 0: 'High', 1: 'Medium', 2: 'Low', 6: 'High', 7: 'Medium', 8: 'Low' }, name: 'Rivers and the sea', by: 'SEPA' },
    surface: { type: 'arcgis', base: SEPA_MAP, layers: [3, 4, 5], bands: { 3: 'High', 4: 'Medium', 5: 'Low' }, name: 'Surface water', by: 'SEPA' }
  };
  /** The flood map sources for a nation, or null where there is no open flood data (Northern Ireland). */
  function floodSources(country) {
    return country === 'Wales' ? NRW : country === 'Scotland' ? SEPA : country === 'Northern Ireland' ? null : EA;
  }

  /** A flood map picture (transparent PNG) for a lng/lat box, from a WMS or an ArcGIS map service. */
  function mapUrl(src, box, size) {
    if (src.type === 'arcgis') {
      return src.base + '/export?bbox=' + [box.w, box.s, box.e, box.n].map(function (x) { return x.toFixed(6); }).join(',') +
        '&bboxSR=4326&imageSR=4326&size=' + size + ',' + size + '&format=png32&transparent=true&layers=show:' + src.layers.join(',') + '&f=image';
    }
    return wmsUrl(src, 'GetMap', box, size, '&format=image/png&transparent=true');
  }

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
    if (src.type === 'arcgis') {
      return src.base + '/export?bbox=' + [b.minx, b.miny, b.maxx, b.maxy].map(function (v) { return v.toFixed(2); }).join(',') +
        '&bboxSR=3857&imageSR=3857&size=' + w + ',' + h + '&format=png32&transparent=true&layers=show:' + src.layers.join(',') + '&f=image';
    }
    var sw = unmerc(b.minx, b.miny), ne = unmerc(b.maxx, b.maxy);
    return src.base + '?service=WMS&version=1.3.0&request=GetMap&layers=' + src.layer + '&styles=&crs=CRS:84' +
      '&bbox=' + [sw.lng, sw.lat, ne.lng, ne.lat].map(function (v) { return v.toFixed(7); }).join(',') +
      '&width=' + w + '&height=' + h + '&format=image/png&transparent=true';
  }
  function legendUrl(src) {
    if (src.type === 'arcgis') return '';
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
  /** ArcGIS: the highest likelihood layer that covers the point. */
  async function arcgisBand(net, src, lat, lng) {
    var best = '', hits = 0;
    for (var i = 0; i < src.layers.length; i++) {
      var id = src.layers[i];
      var j = parseJson(await net({ url: src.base + '/' + id + '/query?geometry=' + lng.toFixed(6) + ',' + lat.toFixed(6) +
        '&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&returnCountOnly=true&f=json', timeout: 40 }), src.name + ' flood risk');
      if (j.error) throw new Error(src.by + ': ' + (j.error.message || 'error'));
      if (j.count > 0) {
        hits++;
        if (!best || (BAND_ORDER[src.bands[id]] || 0) > (BAND_ORDER[best] || 0)) best = src.bands[id];
      }
    }
    return { band: best || 'Very low or none', features: hits, props: null };
  }

  async function floodSource(net, src, lat, lng, readPixels) {
    var box = boxAround(lat, lng, 60), info, refused = null;
    try {
      if (src.type === 'arcgis') info = await arcgisBand(net, src, lat, lng);
      else info = parseFloodInfo(parseJson(await net({ url: wmsUrl(src, 'GetFeatureInfo', box, 101, '&query_layers=' + src.layer + '&i=50&j=50&info_format=application/json&feature_count=10') }), src.name + ' flood risk'));
    } catch (e) {
      // the question was refused (the surface water service limits requests): the map picture still shows the house
      if (!readPixels || src.type === 'arcgis') throw e;
      refused = e;
      info = { band: null, features: 0, props: null };
    }
    var out = { source: src.name, band: info.band, at: info.features > 0, props: info.props, by: src.by };
    if (readPixels) {
      try {
        var big = boxAround(lat, lng, 150), size = 121;
        var img = await net({ url: mapUrl(src, big, size), binary: true });
        if (img && img.status === 200 && img.base64) {
          out.image = 'data:image/png;base64,' + img.base64;
          var px = await readPixels(out.image, size);
          if (px) out.map = analyseFloodPixels(px, size, size, 300 / size);
          if (refused && out.map) {
            out.band = out.map.atHouse ? 'At risk (band not read: see the official map)' : 'Very low or none';
            out.at = out.map.atHouse;
            out.fromPicture = true;
          }
        }
      } catch (e) {
        out.mapError = String(e.message || e);
      }
    }
    if (refused && !out.fromPicture) throw refused;
    return out;
  }

  async function floodWarningAreas(net, lat, lng) {
    var j = parseJson(await net({ url: 'https://environment.data.gov.uk/flood-monitoring/id/floodAreas?lat=' + lat.toFixed(5) + '&long=' + lng.toFixed(5) + '&dist=1.5' }), 'Flood warning areas');
    return (j.items || []).map(function (a) {
      return { name: a.label || '', river: a.riverOrSea || '', code: a.notation || a.fwdCode || '', description: String(a.description || '').slice(0, 240) };
    });
  }

  /* ------------------------------------------------------------------ 6. historic landfill (Environment Agency) */

  /* ------------------------------------------------------------------ the house's exact position (Google's address lookup) */

  /**
   * The house's own position from its full address. Used only when Google matches the exact building
   * (ROOFTOP) in the same postcode, close to the postcode's centre; otherwise null (the postcode centre stays).
   */
  async function geocodeHouse(net, key, address, postcode, centre) {
    var pc = normPostcode(postcode);
    var url = 'https://maps.googleapis.com/maps/api/geocode/json?address=' + enc(address) + '&components=' + enc('country:GB|postal_code:' + pc) + '&region=uk&key=' + enc(key);
    var j = parseJson(await net({ url: url, timeout: 30, headers: { Referer: 'https://appassets.androidplatform.net/' } }), 'Address lookup');
    if (j.status === 'REQUEST_DENIED') throw new Error('Google refused the address lookup: turn on Geocoding API for your Google Maps key' + (j.error_message ? ' (' + j.error_message.slice(0, 120) + ')' : ''));
    if (j.status === 'OVER_QUERY_LIMIT' || j.status === 'OVER_DAILY_LIMIT') throw new Error('Google\'s address lookup limit is reached for today');
    if (j.status !== 'OK' || !(j.results || []).length) return { used: false, why: 'the address was not found (' + (j.status || 'no answer') + ')' };
    var r = j.results[0], loc = r.geometry && r.geometry.location, type = r.geometry && r.geometry.location_type;
    var rpc = ((r.address_components || []).filter(function (c) { return (c.types || []).indexOf('postal_code') >= 0; })[0] || {}).long_name || '';
    var moved = loc && centre ? Math.round(distanceM(centre.lat, centre.lng, loc.lat, loc.lng)) : null;
    var base = { type: type || '', found: r.formatted_address || '', movedM: moved };
    if (!loc || type !== 'ROOFTOP') return Object.assign(base, { used: false, why: 'Google only found ' + (type === 'GEOMETRIC_CENTER' ? 'the street or area' : 'an approximate point') });
    if (rpc && normPostcode(rpc) !== pc) return Object.assign(base, { used: false, why: 'Google matched a house in another postcode (' + rpc + ')' });
    if (moved != null && moved > 3000) return Object.assign(base, { used: false, why: 'Google\'s point is ' + moved + ' m from the postcode' });
    return Object.assign(base, { used: true, lat: loc.lat, lng: loc.lng });
  }

  /* ------------------------------------------------------------------ ground hazards and past flooding (public BGS, Coal Authority and Environment Agency data) */

  /** Features of a public map layer at the house (ArcGIS query by point). */
  async function atPoint(net, layerUrl, lat, lng, what) {
    var url = layerUrl + '/query?geometry=' + lng.toFixed(6) + ',' + lat.toFixed(6) + '&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=false&f=json';
    var j = parseJson(await net({ url: url, timeout: 40 }), what);
    if (j.error) throw new Error(what + ': ' + (j.error.message || 'error'));
    return (j.features || []).map(function (f) { return f.attributes || {}; });
  }
  var RADON = {
    1: ['Less than 1%', 'Low: no action needed'], 2: ['1 to 3%', 'Radon Affected Area: a test is worth doing'], 3: ['3 to 5%', 'Radon Affected Area: test the house'],
    4: ['5 to 10%', 'Radon Affected Area: test the house; protection may be needed'], 5: ['10 to 30%', 'High: test the house; protection is often needed'], 6: ['More than 30%', 'Very high: test the house; protection is likely to be needed']
  };
  /** Radon: the 1 km square's class (1 to 6) from the UKHSA-BGS Indicative Atlas. */
  async function radonAt(net, lat, lng) {
    var f = await atPoint(net, 'https://map.bgs.ac.uk/arcgis/rest/services/GeoIndex_Onshore/radon/MapServer/0', lat, lng, 'Radon map');
    var c = f.reduce(function (m, x) { return Math.max(m, parseInt(x.CLASS_MAX || x.class_max || x.CLASS || 0, 10) || 0); }, 0);
    if (!c || !RADON[c]) return null;
    return { band: c, of: 6, homes: RADON[c][0], meaning: RADON[c][1], affected: c >= 2, square: (f[0] && (f[0].TILE || f[0].tile)) || '' };
  }
  /** Clay shrink-swell subsidence in the 2030s (BGS GeoClimate UKCP18 open, 2 km grid). */
  async function clayAt(net, lat, lng) {
    var f = await atPoint(net, 'https://map.bgs.ac.uk/arcgis/rest/services/GeoIndex_Onshore/geoclimate_basic/MapServer/3', lat, lng, 'Clay subsidence map');
    var c = f[0] ? String(f[0].CLASS || f[0].class || '').trim() : '';
    if (!c) return null;
    var MEANING = { Improbable: 'Clay shrink-swell subsidence is improbable', Possible: 'Subsidence from clay shrinking and swelling is possible: look for cracks, and trees close to the house', Probable: 'Subsidence from clay shrinking and swelling is probable: ask the surveyor to look closely; insurance may cost more' };
    return { class: c, period: '2030s', meaning: MEANING[c] || String(f[0].LEGEND || f[0].legend || '') };
  }
  /** Coal mining: inside the Coal Mining Reporting Area, and in a Development High Risk Area. */
  /*
   * Coal mining: the Coal Authority's maps on the BGS server. The service has moved before, so each official
   * route is tried in turn: the reporting areas service, the planning constraints service, then its WMS.
   */
  var COAL = 'https://map.bgs.ac.uk/arcgis/rest/services/CoalAuthority/';
  var COAL_WMS = 'https://map.bgs.ac.uk/arcgis/services/CoalAuthority/coalauthority_planning_policy_constraints/MapServer/WMSServer';
  async function coalWms(net, lat, lng, layer) {
    var box = boxAround(lat, lng, 10);
    var res = await net({ url: COAL_WMS + '?service=WMS&version=1.3.0&request=GetFeatureInfo&layers=' + layer + '&query_layers=' + layer + '&styles=&crs=CRS:84&bbox=' +
      [box.w, box.s, box.e, box.n].map(function (x) { return x.toFixed(6); }).join(',') + '&width=21&height=21&i=10&j=10&info_format=text/xml', timeout: 40 });
    if (res.status !== 200 || !/<(FeatureInfoResponse|FIELDS)/i.test(res.body || '')) throw new Error('Coal mining map: no answer (' + res.status + ')');
    var m = /<FIELDS\b([^>]*)\/?>/i.exec(res.body);
    if (!m) return [];
    var at = {}; m[1].replace(/(\w+)="([^"]*)"/g, function (_, k, v) { at[k] = v; });
    return [at];
  }
  async function coalLayer(net, lat, lng, routes) {
    var errs = [];
    for (var i = 0; i < routes.length; i++) {
      try { var r = await routes[i](); return { rows: r, route: i }; } catch (e) { errs.push(String(e.message || e)); }
    }
    throw new Error(errs.join('; '));
  }
  async function coalAt(net, lat, lng) {
    var rp = await coalLayer(net, lat, lng, [
      function () { return atPoint(net, COAL + 'coalauthority_coal_mining_reporting_areas/MapServer/0', lat, lng, 'Coal mining map'); },
      function () { return atPoint(net, COAL + 'coalauthority_planning_policy_constraints/MapServer/3', lat, lng, 'Coal mining map'); },
      function () { return coalWms(net, lat, lng, '3'); }
    ]);
    var high = [];
    if (rp.rows.length) {
      try {
        high = (await coalLayer(net, lat, lng, [
          function () { return atPoint(net, COAL + 'coalauthority_planning_policy_constraints/MapServer/0', lat, lng, 'Coal mining map'); },
          function () { return coalWms(net, lat, lng, '0'); }
        ])).rows;
      } catch (e) { high = []; }
    }
    var r0 = rp.rows[0] || {};
    return {
      reporting: rp.rows.length > 0, highRisk: high.length > 0, coalfield: String(r0.NAME || r0.name || r0.COALFIELD || ''), route: rp.route,
      meaning: !rp.rows.length ? 'Outside the coal mining reporting area: no coal mining report is needed' : high.length ? 'In a coal mining Development High Risk Area: past mining near the surface. Get a coal mining report; the surveyor and lender will ask for it' : 'In the coal mining reporting area: your solicitor should order a coal mining report'
    };
  }
  /** Point in a GeoJSON polygon, and the distance (m) to its nearest edge. */
  function ringsOf(g) { return !g ? [] : g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? [].concat.apply([], g.coordinates) : []; }
  function insideRing(ring, x, y) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function distanceToRings(rings, lat, lng) {
    var kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540, best = Infinity;
    rings.forEach(function (ring) {
      for (var i = 1; i < ring.length; i++) {
        var ax = (ring[i - 1][0] - lng) * kx, ay = (ring[i - 1][1] - lat) * ky, bx = (ring[i][0] - lng) * kx, by = (ring[i][1] - lat) * ky;
        var dx = bx - ax, dy = by - ay, t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
      }
    });
    return best;
  }
  /** Past flooding: the Environment Agency's Recorded Flood Outlines within 250 m (England). */
  async function pastFloods(net, lat, lng) {
    var dLat = 250 / 110540, dLng = 250 / (111320 * Math.cos(lat * Math.PI / 180));
    var url = 'https://environment.data.gov.uk/spatialdata/recorded-flood-outlines/ogc/features/v1/collections/Recorded_Flood_Outlines/items?f=application/geo%2Bjson&limit=100&bbox=' +
      [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map(function (v) { return v.toFixed(6); }).join(',');
    var j = parseJson(await net({ url: url, timeout: 60 }), 'Recorded flood outlines');
    function prop(p, names) { var k = Object.keys(p || {}); for (var i = 0; i < names.length; i++) for (var n = 0; n < k.length; n++) if (k[n].toLowerCase() === names[i]) return p[k[n]]; return ''; }
    var floods = (j.features || []).map(function (f) {
      var rings = ringsOf(f.geometry), at = rings.some(function (r) { return insideRing(r, lng, lat); });
      var d = at ? 0 : distanceToRings(rings, lat, lng), p = f.properties || {};
      return { name: String(prop(p, ['name', 'rec_out_name', 'event_name']) || '').trim(), start: String(prop(p, ['start_date', 'startdate', 'date']) || '').slice(0, 10), end: String(prop(p, ['end_date', 'enddate']) || '').slice(0, 10),
        source: String(prop(p, ['flood_src', 'flood_source', 'source']) || ''), cause: String(prop(p, ['flood_caus', 'flood_cause', 'cause']) || ''), at: at, distanceM: isFinite(d) ? Math.round(d) : null };
    }).filter(function (x) { return x.distanceM == null || x.distanceM <= 250; }).sort(function (a, b) { return (a.distanceM || 0) - (b.distanceM || 0) || b.start.localeCompare(a.start); });
    return { within: 250, count: floods.length, atHouse: floods.some(function (x) { return x.at; }), nearestM: floods.length ? floods[0].distanceM : null, floods: floods.slice(0, 20) };
  }

  async function landfill(net, lat, lng) {
    var box = boxAround(lat, lng, 1000);
    var url = 'https://environment.data.gov.uk/spatialdata/historic-landfill/ogc/features/v1/collections/Historic_Landfill_Sites/items?f=' + enc('application/json') +
      '&bbox=' + [box.w, box.s, box.e, box.n].map(function (x) { return x.toFixed(6); }).join(',') + '&limit=50';
    var j = parseJson(await net({ url: url, timeout: 60 }), 'Historic landfill');
    return parseLandfill(j, lat, lng);
  }

  /* Wales: Natural Resources Wales historic landfill (DataMapWales WFS) */
  async function landfillWales(net, lat, lng) {
    var box = boxAround(lat, lng, 1000);
    var url = NRW_WMS + '?service=WFS&version=1.0.0&request=GetFeature&typeName=inspire-nrw:NRW_Historic_Landfill_Sites&outputFormat=application/json&srsName=EPSG:4326&maxFeatures=50' +
      '&bbox=' + [box.w, box.s, box.e, box.n].map(function (x) { return x.toFixed(6); }).join(',');
    return parseLandfill(parseJson(await net({ url: url, timeout: 60 }), 'Historic landfill (NRW)'), lat, lng);
  }

  /** A site's outer outlines as [[lng, lat], ...] rings, thinned to at most 80 points each, for drawing on a map. */
  function siteOutline(geom) {
    if (!geom || !geom.coordinates) return [];
    if (geom.type === 'Point') return [[[+geom.coordinates[0].toFixed(6), +geom.coordinates[1].toFixed(6)]]];
    var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
    return polys.slice(0, 6).map(function (poly) {
      var ring = poly[0] || [], step = Math.max(1, Math.ceil(ring.length / 80)), out = [];
      for (var i = 0; i < ring.length; i += step) out.push([+(+ring[i][0]).toFixed(6), +(+ring[i][1]).toFixed(6)]);
      return out;
    }).filter(function (r) { return r.length; });
  }

  /** Where a point falls on a Google static map picture (box from staticBox, picture scale 1 or 2). */
  function staticPixel(box, lat, lng, scale) {
    var c = merc(lat, lng), k = (scale || 1) / box.res;
    return { x: (c.x - box.minx) * k, y: (box.maxy - c.y) * k };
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
      var low = {}; Object.keys(p).forEach(function (k) { low[k.toLowerCase()] = p[k]; });
      var yr = function (k) { var m = /^(\d{4})/.exec(String(low[k] || '')); return m ? m[1] : ''; };
      var first = yr('firstinput'), last = yr('lastinput');
      var KINDS = [['inert', 'inert'], ['industrial', 'industrial'], ['commercial', 'commercial'], ['household', 'household'], ['special', 'special (hazardous)'], ['liqsludge', 'liquid sludge'], ['wasteunk', 'unknown']];
      var waste = KINDS.filter(function (w) { return /^y/i.test(String(low[w[0]] || '')); }).map(function (w) { return w[1]; });
      return { name: name || 'Unnamed site', distanceM: d == null ? null : Math.round(d), info: info,
        years: first && last ? (first === last ? first : first + ' to ' + last) : first ? 'from ' + first : last ? 'until ' + last : '',
        waste: waste.join(', '), outline: siteOutline(f.geometry) };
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
        if (nk(keys[j]) === want[i] || nk(keys[j].split('.').pop()) === want[i]) { var v = rec[keys[j]]; if (v !== null && v !== '' && typeof v !== 'object') return v; }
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
  function featDesc(br, name) { var f = br.features.filter(function (x) { return x.name === name; })[0]; return f ? f.description : ''; }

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
    var line = [pick(flat, ['address', 'addressLine1', 'address1', 'address.addressLine1']), pick(flat, ['addressLine2', 'address2', 'address.addressLine2']), pick(flat, ['addressLine3', 'address3', 'address.addressLine3']), pick(flat, ['postTown', 'town'])].filter(Boolean).join(', ');
    var cert = String(pick(flat, ['certificateNumber', 'rrn', 'lmkKey', 'certificateId', 'reportReferenceNumber', 'assessmentId']) || '');
    var score = parseInt(pick(flat, ['currentEnergyEfficiency', 'currentEnergyEfficiencyRating', 'currentEnergyEfficiencyScore', 'energyRatingCurrent', 'energyEfficiencyRating', 'currentSapScore', 'sapScore']), 10);
    var pscore = parseInt(pick(flat, ['potentialEnergyEfficiency', 'potentialEnergyEfficiencyRating', 'potentialEnergyEfficiencyScore', 'energyRatingPotential', 'potentialSapScore']), 10);
    var band = String(pick(flat, ['currentEnergyEfficiencyBand', 'currentEnergyRating', 'currentEnergyBand', 'energyRating', 'currentBand', 'energyBand', 'rating']) || '').toUpperCase().slice(0, 1);
    var pband = String(pick(flat, ['potentialEnergyEfficiencyBand', 'potentialEnergyRating', 'potentialEnergyBand', 'potentialBand']) || '').toUpperCase().slice(0, 1);
    var area = parseFloat(pick(flat, ['totalFloorArea', 'floorArea', 'totalFloorAreaM2']));
    var details = {}, br = epcBreakdown(r);
    Object.keys(flat).forEach(function (k) { var v = String(flat[k]); if (v.length < 220) details[k] = v; });
    return {
      address: line, postcode: String(pick(flat, ['postcode', 'address.postcode']) || ''), certificate: cert,
      band: /^[A-G]$/.test(band) ? band : bandOf(score), score: isNaN(score) ? null : score,
      potentialBand: /^[A-G]$/.test(pband) ? pband : bandOf(pscore), potentialScore: isNaN(pscore) ? null : pscore,
      date: String(pick(flat, ['registrationDate', 'lodgementDate', 'lodgementDateTime', 'inspectionDate', 'dateOfAssessment', 'dateOfRegistration']) || '').slice(0, 10),
      floorArea: isNaN(area) ? null : area,
      propertyType: codeText(pick(flat, ['dwellingType', 'propertyTypeDescription', 'propertyType']), PROPERTY_TYPES), builtForm: /terrace|detached|semi/i.test(String(pick(flat, ['dwellingType']) || '')) ? '' : codeText(pick(flat, ['builtFormDescription', 'builtForm']), BUILT_FORMS),
      ageBand: codeText(pick(flat, ['constructionAgeBandDescription', 'constructionAgeBand', 'constructionAge']) || br.ageBand, AGE_BANDS).replace(/^England and Wales:\s*/i, ''),
      walls: String(pick(flat, ['wallsDescription', 'walls']) || featDesc(br, 'Walls')), roof: String(pick(flat, ['roofDescription', 'roof']) || featDesc(br, 'Roof')),
      floor: String(pick(flat, ['floorDescription']) || featDesc(br, 'Floor')), windows: String(pick(flat, ['windowsDescription', 'glazedType', 'glazingType']) || featDesc(br, 'Windows')),
      heating: String(pick(flat, ['mainheatDescription', 'mainHeatingDescription', 'mainHeating']) || featDesc(br, 'Main heating')), fuel: br.fuel || String(pick(flat, ['mainFuel', 'mainFuelType']) || '').replace(/^\d+$/, ''),
      hotWater: String(pick(flat, ['hotwaterDescription', 'hotWaterDescription']) || featDesc(br, 'Hot water')),
      rooms: String(pick(flat, ['numberHabitableRooms', 'habitableRooms', 'habitableRoomCount']) || ''),
      heatedRooms: String(pick(flat, ['numberHeatedRooms', 'heatedRoomCount']) || ''),
      storeys: String(pick(flat, ['storeyCount', 'numberOfStoreys', 'storeys']) || ''),
      extensions: String(pick(flat, ['extensionsCount', 'extensionCount']) || ''),
      fireplaces: String(pick(flat, ['openFireplacesCount', 'numberOpenFireplaces']) || ''),
      flatLevel: String(pick(flat, ['floorLevel', 'level']) || ''),
      floors: br.floors, roomInRoof: br.roomInRoof,
      url: cert ? 'https://find-energy-certificate.service.gov.uk/energy-certificate/' + encodeURIComponent(cert) : '',
      details: details,
      features: br.features, recommendations: br.recommendations, costs: br.costs, co2: br.co2,
      insulation: br.insulation, insulationSavings: br.insulationSavings, fuelName: br.fuel
    };
  }

  /* The EPC's breakdown: each part of the house with its description and rating (Very good … Very poor),
     the running costs and the recommended improvements. The register has used several layouts, so
     both "walls_description / walls_energy_eff" fields and lists of {name, description, rating} are read. */
  var FEATURE_NAMES = [
    ['Walls', /^walls?$|wall/], ['Roof', /roof/], ['Floor', /^floors?$|floor(?!area)/], ['Windows', /window|glaz/],
    ['Main heating', /^main_?heat(ing)?$|mainheat(?!c)|main_?heating(?!_?cont)/], ['Heating controls', /mainheatc|heating_?cont|controls/],
    ['Hot water', /hot_?water/], ['Lighting', /lighting/], ['Secondary heating', /second_?heat|secondary/]
  ];
  var RATING_WORDS = { 5: 'Very good', 4: 'Good', 3: 'Average', 2: 'Poor', 1: 'Very poor' };
  /* The register's codes for the type, the form and the age of the home (from its own look-up data). */
  var PROPERTY_TYPES = { 0: 'House', 1: 'Bungalow', 2: 'Flat', 3: 'Maisonette', 4: 'Park home' };
  var BUILT_FORMS = { 1: 'Detached', 2: 'Semi-Detached', 3: 'End-Terrace', 4: 'Mid-Terrace', 5: 'Enclosed End-Terrace', 6: 'Enclosed Mid-Terrace' };
  var AGE_BANDS = { A: 'before 1900', B: '1900-1929', C: '1930-1949', D: '1950-1966', E: '1967-1975', F: '1976-1982', G: '1983-1990', H: '1991-1995', I: '1996-2002', J: '2003-2006', K: '2007-2011', L: '2012-2021', M: '2022 onwards' };
  function codeText(v, table) {
    var t = String(v == null ? '' : v).trim();
    return table[t] != null ? table[t] : /^(NR|0)$/.test(t) && table === AGE_BANDS ? '' : t;
  }
  var FLOOR_NAMES = ['Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor'];
  /* The register's improvement codes and fuel codes, in words (from the register's own look-up data). */
  var IMPROVEMENTS = {"1":"Insulate hot water cylinder with 80 mm jacket","2":"Increase hot water cylinder insulation","3":"Add additional 80 mm jacket to hot water cylinder","4":"Hot water cylinder thermostat","5":"Increase loft insulation to 270 mm","6":"Cavity wall insulation","7":"50 mm internal or external wall insulation","8":"Replace single glazed windows with low-E double glazed windows","9":"Secondary glazing to single glazed windows","10":"Draught proof single-glazed windows","11":"Upgrade heating controls","12":"Upgrade heating controls","13":"Upgrade heating controls","14":"Upgrade heating controls","15":"Upgrade heating controls","16":"Time and temperature zone control","17":"Upgrade heating controls","18":"Upgrade heating controls","19":"Solar water heating","20":"Replace boiler with new condensing boiler","21":"Replace boiler with new condensing boiler","22":"Replace boiler with biomass boiler","23":"Wood pellet stove with boiler and radiators","24":"Fan assisted storage heaters and dual immersion cylinder","25":"Fan-assisted storage heaters","26":"Replacement warm air unit","27":"Change heating to gas condensing boiler","28":"Condensing oil boiler with radiators","29":"Change heating to gas condensing boiler","30":"Fan assisted storage heaters and dual immersion cylinder","31":"Fan-assisted storage heaters","32":"Change heating to gas condensing boiler","34":"Solar photovoltaic panels, 2.5 kWp","35":"Low energy lighting for all fixed outlets","36":"Replace heating unit with condensing unit","37":"Install condensing boiler","38":"Install condensing boiler","39":"Wood pellet stove with boiler and radiators","40":"Change room heaters to condensing boiler","41":"Change room heaters to condensing boiler","42":"Replace heating unit with mains gas condensing unit","43":"Condensing oil boiler with radiators","44":"Wind turbine","45":"Flat roof or sloping ceiling insulation","46":"Room-in-roof insulation","47":"Floor insulation","48":"High performance external doors","49":"Heat recovery system for mixer showers","50":"Flue gas heat recovery in conjunction with boiler","51":"Air or ground source heat pump","52":"Air or ground source heat pump with underfloor heating","53":"Micro CHP","54":"Biomass boiler (Exempted Appliance if in Smoke Control Area)","55":"External insulation with cavity wall insulation","56":"Replacement glazing units","57":"Floor insulation (suspended floor)","58":"Floor insulation (solid floor)","59":"High heat retention storage heaters and dual immersion cylinder","60":"High heat retention storage heaters","61":"High heat retention storage heaters and dual immersion cylinder","62":"High heat retention storage heaters","63":"Party wall insulation","65":"External wall insulation","66":"Internal insulation with cavity wall insulation","70":"Water heating controls","72":"Add PV battery","73":"Add PV diverter","75":"Air or ground source heat pump","76":"Air or ground source heat pump with underfloor heating"};
  var FUELS = {"0":"To be used only when there is no heating/hot-water system or data is from a community network","1":"Mains gas","2":"LPG","3":"Bottled LPG","4":"Oil","5":"Anthracite","6":"Wood logs","7":"Bulk wood pellets","8":"Wood chips","9":"Dual fuel - mineral + wood","10":"Electricity","11":"Waste combustion","12":"Biomass","13":"Biogas - landfill","14":"House coal","15":"Smokeless coal","16":"Wood pellets in bags for secondary heating","17":"LPG special condition","18":"B30K (not community)","19":"Bioethanol","20":"Mains gas (community)","21":"LPG (community)","22":"Oil (community)","23":"B30D (community)","24":"Coal (community)","25":"Electricity (community)","26":"Mains gas (not community)","27":"LPG (not community)","28":"Oil (not community)","29":"Electricity (not community)","30":"Waste combustion (community)","31":"Biomass (community)","32":"Biogas (community)","33":"House coal (not community)","34":"Biodiesel from any biomass source","35":"Biodiesel from used cooking oil only","36":"Biodiesel from vegetable oil only (not community)","37":"Appliances able to use mineral oil or liquid biofuel","38":"Gas: bottled LPG (for secondary heating)","39":"Electricity: electricity, unspecified tariff","41":"Community heating schemes: heat from electric heat pump","42":"Community heating schemes: heat from boilers - waste combustion","43":"Community heating schemes: heat from boilers - biomass","44":"Community heating schemes: heat from boilers - biogas","45":"Community heating schemes: waste heat from power stations","46":"Community heating schemes: geothermal heat source","47":"Community heating schemes: high grade heat recovered from process","48":"Community heating schemes: heat from CHP","49":"Community heating schemes: low grade heat recovered from process","50":"Community heating schemes: electricity for pumping in distribution network","51":"Biogas (not community)","52":"Community heating schemes: heat from LPG","53":"Community heating schemes: heat from oil","54":"Community heating schemes: heat from coal","55":"Community heating schemes: heat from B30D","56":"Heat from boilers that can use mineral oil or biodiesel (community)","57":"Heat from boilers using biodiesel from any biomass source (community)","58":"Biodiesel from vegetable oil only (community)","71":"Biodiesel from any biomass source","72":"Biodiesel from used cooking oil only","73":"Biodiesel from vegetable oil only","74":"Appliances able to use mineral oil or liquid biofuel","75":"B30K","76":"Bioethanol from any biomass source","99":"From heat network data (community)"};
  function ratingWord(v) {
    if (v == null || v === '') return '';
    var n = parseInt(v, 10);
    if (!isNaN(n) && RATING_WORDS[n]) return RATING_WORDS[n];
    var t = String(v).toLowerCase().replace(/_/g, ' ');
    var w = ['very good', 'good', 'average', 'very poor', 'poor'].filter(function (x) { return t.indexOf(x) >= 0; })[0];
    return w ? w.charAt(0).toUpperCase() + w.slice(1) : '';
  }
  function featureName(key) {
    var k = String(key || '').toLowerCase().replace(/[^a-z_]/g, '');
    for (var i = 0; i < FEATURE_NAMES.length; i++) if (FEATURE_NAMES[i][1].test(k)) return FEATURE_NAMES[i][0];
    return '';
  }
  function pounds(v) {
    // the certificate can give a money field as an object (for example {"value": 123, "currency": "GBP"})
    if (v && typeof v === 'object') {
      var keys = Object.keys(v), num = null;
      ['value', 'amount', 'saving', 'typical', 'gbp', 'pounds'].some(function (k) { var hit = keys.filter(function (x) { return x.toLowerCase() === k; })[0]; if (hit && v[hit] != null && typeof v[hit] !== 'object') { num = v[hit]; return true; } return false; });
      if (num == null) keys.some(function (k) { if (typeof v[k] === 'number' || /^\d+(\.\d+)?$/.test(String(v[k]))) { num = v[k]; return true; } return false; });
      v = num;
    }
    var t = String(v == null ? '' : v).trim();
    if (!t || /^none$/i.test(t)) return '';
    return /^\d+(\.\d+)?$/.test(t) ? '£' + Math.round(parseFloat(t)).toLocaleString('en-GB') : t;
  }
  /** Walls, roof, floor and windows: insulated or not, from the certificate's own words. */
  function insulationOf(features, extra) {
    var out = [];
    features.forEach(function (f) {
      if (!/^(Walls|Roof|Floor|Windows)/.test(f.name)) return;
      var d = f.description.toLowerCase(), status = '';
      var mm = /(\d+)\s*\+?\s*mm/.exec(d);
      if (/another dwelling (below|above)|other premises (below|above)|\(another dwelling/.test(d)) status = 'Not applicable (another home above or below)';
      else if (f.name.indexOf('Windows') === 0) status = /single glaz/.test(d) ? 'Single glazed' : /triple/.test(d) ? 'Triple glazed' : /secondary glaz/.test(d) ? 'Secondary glazing' : /partial|some double/.test(d) ? 'Partly double glazed' : /double|multiple/.test(d) ? 'Double glazed' : '';
      else if (/no insulation|uninsulated|not insulated/.test(d)) status = 'Not insulated';
      else if (/partial/.test(d)) status = 'Partly insulated';
      else if (f.name.indexOf('Roof') === 0 && mm) status = (+mm[1] >= 200 ? 'Insulated' : +mm[1] >= 100 ? 'Some insulation' : 'Little insulation') + ' (' + mm[1] + ' mm in the loft)';
      else if (/filled cavity|insulated|insulation/.test(d)) status = 'Insulated';
      out.push({ part: f.name, status: status || 'Not stated', description: f.description, rating: f.rating, assumed: /assumed/.test(d) });
    });
    if (extra && extra.glazedPct != null && extra.glazedPct < 100) {
      var win = out.filter(function (x) { return x.part.indexOf('Windows') === 0; })[0], pct = extra.glazedPct + '% of windows double or triple glazed';
      if (win) win.status += ' (' + pct + ')';
      else out.push({ part: 'Windows', status: pct.charAt(0).toUpperCase() + pct.slice(1), description: '', rating: '' });
    }
    return out;
  }
  function epcBreakdown(raw) {
    var list = [], seen = {}, recs = [], costs = {}, misc = {};
    function addFeature(name, desc, rating) {
      if (!name || !desc || /^(n\/a|none|not applicable)$/i.test(String(desc).trim())) return;
      desc = String(desc).trim();
      var key = name + '|' + desc.toLowerCase();
      if (seen[key]) { if (!seen[key].rating) seen[key].rating = ratingWord(rating); return; }
      var same = list.filter(function (f) { return f.name === name || f.name.indexOf(name + ' (') === 0; }).length;
      var item = { name: same ? name + ' (' + (same + 1) + ')' : name, base: name, description: desc, rating: ratingWord(rating) };
      seen[key] = item;
      list.push(item);
    }
    var root = raw && raw.data && !Array.isArray(raw.data) ? raw.data : raw;
    (function walk(o, path) {
      if (o == null) return;
      if (Array.isArray(o)) { o.forEach(function (x) { walk(x, path); }); return; }
      if (typeof o !== 'object') return;
      var keys = Object.keys(o), lk = {};
      keys.forEach(function (k) { lk[k.toLowerCase().replace(/[^a-z0-9]/g, '')] = o[k]; });
      // a list entry such as {name: "wall", description: "...", energy_efficiency_rating: 4}
      var label = lk.name || lk.feature || lk.element;
      var desc = lk.description || lk.desc;
      var rating = lk.energyefficiencyrating != null ? lk.energyefficiencyrating : lk.energyefficiency != null ? lk.energyefficiency : lk.energyeff != null ? lk.energyeff : lk.rating;
      if (typeof label === 'string' && typeof desc === 'string' && featureName(label)) addFeature(featureName(label), desc, rating);
      // a recommended improvement: its title, or the register's text for its code
      if (/recommend|improvement/i.test(path) && (lk.improvementcode != null || lk.improvementtitle || lk.improvementsummarytext || lk.indicativecost != null)) {
        var det = lk.improvementdetails && typeof lk.improvementdetails === 'object' ? lk.improvementdetails : {};
        var texts = det.improvement_texts || det.improvementTexts || {};
        var code = lk.improvementcode != null ? lk.improvementcode : det.improvement_number != null ? det.improvement_number : det.improvementNumber;
        var title = [lk.improvementtitle, lk.improvementsummarytext, texts.improvement_summary, IMPROVEMENTS[String(code)], lk.improvementdescription, texts.improvement_description]
          .filter(function (x) { return x && !/^(none|null)$/i.test(String(x).trim()); })[0];
        var after = lk.energyperformanceratingimprovement != null ? lk.energyperformanceratingimprovement : lk.energyperformancerating;
        var afterBand = String(lk.energyperformancebandimprovement || '').toUpperCase() || (after != null && !isNaN(parseInt(after, 10)) ? bandOf(parseInt(after, 10)) : '');
        if (title) recs.push({ title: String(title).slice(0, 160), cost: pounds(lk.indicativecost).slice(0, 40), saving: pounds(lk.typicalsaving).slice(0, 40),
          ratingAfter: [afterBand, after].filter(function (x) { return x != null && x !== ''; }).join(' '), step: parseInt(lk.sequence, 10) || null });
      }
      keys.forEach(function (k) {
        var v = o[k], kl = k.toLowerCase();
        // flat fields: walls_description + walls_energy_eff, hot_water_description + hot_water_energy_efficiency_rating
        var m = /^(.*?)[_-]?(description|desc)$/.exec(kl);
        if (m && typeof v === 'string' && featureName(m[1])) {
          var r = keys.filter(function (k2) {
            var l2 = k2.toLowerCase();
            return /energy[_-]?eff|efficiency[_-]?rating/.test(l2) && !/environment/.test(l2) && featureName(l2.replace(/[_-]?(energy[_-]?eff|efficiency[_-]?rating).*$/, '')) === featureName(m[1]);
          })[0];
          addFeature(featureName(m[1]), v, r ? o[r] : '');
        }
        // keyed parts: roofs: [{description, energy_efficiency_rating}], window: {description, ...}
        if (featureName(kl) && !/cost|count|area|description|_?type$|transmission|^sap/.test(kl) && typeof v === 'object' && v) {
          (Array.isArray(v) ? v : [v]).forEach(function (x) {
            if (x && typeof x === 'object' && typeof x.description === 'string') addFeature(featureName(kl), x.description, x.energy_efficiency_rating != null ? x.energy_efficiency_rating : x.energyEfficiencyRating);
          });
        }
        // lists of descriptions: main_heating_descriptions, main_heating_controls_descriptions
        if (/descriptions$/.test(kl) && Array.isArray(v) && featureName(kl.replace(/_?descriptions$/, ''))) v.forEach(function (x) { if (typeof x === 'string') addFeature(featureName(kl.replace(/_?descriptions$/, '')), x, ''); });
        // running costs: heating_cost_current, hotWaterCostPotential …
        var c = /(heating|hot[_-]?water|lighting)[_-]?cost[_-]?(current|potential)/.exec(kl);
        if (c && isFinite(parseFloat(v))) { var part = c[1].replace(/[_-]/g, '') === 'hotwater' ? 'Hot water' : c[1].charAt(0).toUpperCase() + c[1].slice(1); (costs[part] = costs[part] || {})[c[2]] = Math.round(parseFloat(v)); }
        var kk = kl.replace(/[_-]/g, '');
        if (/^co2emiss(ions)?current$|^currentcarbonemission$/.test(kk) && isFinite(parseFloat(v))) misc.co2 = parseFloat(v);
        if (kk === 'multipleglazedproportion' && isFinite(parseFloat(v))) misc.glazedPct = Math.round(parseFloat(v));
        if (kk === 'mainfueltype' || kk === 'mainfuel') misc.fuel = FUELS[String(v)] || (isNaN(parseInt(v, 10)) ? String(v) : '');
        if (/^impactof(.+)insulation$/.test(kk) && isFinite(parseFloat(v)) && parseFloat(v) < 0) {
          var what = kk.replace(/^impactof/, '').replace(/insulation$/, '').replace('solidwall', 'solid wall').replace('cavity', 'cavity wall');
          (misc.savings = misc.savings || []).push({ what: what + ' insulation', kwh: Math.round(-parseFloat(v)) });
        }
        if (typeof v === 'object') walk(v, path + '.' + k);
      });
    })(root, '');
    var ordered = [];
    FEATURE_NAMES.forEach(function (f) { list.forEach(function (x) { if (x.base === f[0]) ordered.push({ name: x.name, description: x.description, rating: x.rating }); }); });
    var rs = {};
    recs = recs.filter(function (r) { var k = r.title.toLowerCase(); if (rs[k]) return false; rs[k] = 1; return true; })
      .sort(function (a, b) { return (a.step || 99) - (b.step || 99); }).slice(0, 10);
    // the floors the assessor measured, part by part (main house, extensions), and any room in the roof
    var floors = [], roomInRoof = null, ageBand = '';
    var parts = root && (root.sap_building_parts || root.sapBuildingParts);
    (Array.isArray(parts) ? parts : []).forEach(function (pt, pi) {
      if (!pt || typeof pt !== 'object') return;
      var name = String(pt.identifier || (pi ? 'Extension ' + pi : 'Main house')).replace(/^Main Dwelling$/i, 'Main house');
      if (!ageBand && pt.construction_age_band) ageBand = String(pt.construction_age_band);
      (pt.sap_floor_dimensions || pt.sapFloorDimensions || []).forEach(function (fd) {
        var area = fd.total_floor_area && typeof fd.total_floor_area === 'object' ? fd.total_floor_area.value : fd.total_floor_area;
        var h = fd.room_height && typeof fd.room_height === 'object' ? fd.room_height.value : fd.room_height;
        var n = parseInt(fd.floor, 10);
        if (area) floors.push({ part: name, floor: isNaN(n) ? String(fd.floor || '') : (FLOOR_NAMES[n] || 'Floor ' + n), area: Math.round(parseFloat(area) * 10) / 10, height: h ? Math.round(parseFloat(h) * 100) / 100 : null });
      });
      var rr = pt.sap_room_in_roof || pt.sapRoomInRoof;
      if (rr && rr.floor_area) roomInRoof = { part: name, area: Math.round(parseFloat(rr.floor_area) * 10) / 10 };
    });
    return { features: ordered, recommendations: recs, costs: costs, co2: misc.co2 != null ? misc.co2 : null, fuel: misc.fuel || '',
      insulation: insulationOf(ordered, misc), insulationSavings: misc.savings || [], floors: floors, roomInRoof: roomInRoof, ageBand: ageBand };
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
    // The full certificate (walls, roof, heating… with their ratings) when the search gave only a summary
    if (latest && latest.certificate && !(latest.features && latest.features.length >= 3)) await completeEpc(net, key, latest);
    // Several homes answer to this number or name (flats, "4" and "4A"...): the buyer can pick the right certificate in the report
    var homes = {};
    mine.forEach(function (c) { homes[String(c.address || '').toLowerCase()] = 1; });
    var seen = {};
    var choices = all.filter(function (c) { if (!c.certificate || seen[c.certificate]) return false; seen[c.certificate] = 1; return true; })
      .sort(function (a, b) { return String(a.address).localeCompare(String(b.address), 'en', { numeric: true }) || (b.date || '').localeCompare(a.date || ''); })
      .slice(0, 80).map(function (c) { return { address: c.address, certificate: c.certificate, band: c.band, date: c.date }; });
    return { house: mine, latest: latest, count: all.length, ambiguous: Object.keys(homes).length > 1 ? Object.keys(homes).length : 0, choices: choices,
      addresses: all.map(function (c) { return c.address; }).filter(Boolean) };
  }

  /** Adds the full certificate (parts, insulation, improvements, costs) to a certificate from the search. */
  async function completeEpc(net, key, latest) {
    var headers = { Authorization: 'Bearer ' + key, Accept: 'application/json' };
    var tries = ['/certificate?certificate_number=', '/certificate?certificateNumber=', '/certificate/'];
    for (var i = 0; i < tries.length; i++) {
      try {
        var r = await net({ url: EPC_API + tries[i] + enc(latest.certificate), headers: headers, timeout: 60 });
        if (r.status !== 200) continue;
        // the certificate is one document under "data" (its lists are parts of it, not results)
        var cj = JSON.parse(r.body), rec = cj && cj.data && !Array.isArray(cj.data) ? cj.data : (epcRecords(cj)[0] || cj);
        var full = cleanEpc(rec);
        if (full.walls || full.heating || full.roof || full.features.length) {
          Object.keys(full).forEach(function (k) {
            var v = full[k];
            if (v === '' || v == null) return;
            if (k === 'details') { latest.details = Object.assign({}, latest.details, v); return; }
            if (Array.isArray(v) && !v.length) return;
            if (k === 'costs' && !Object.keys(v).length) return;
            latest[k] = v;
          });
          if (!latest.features.length) latest.certSample = String(r.body).slice(0, 1500);
          return latest;
        }
        latest.certSample = String(r.body).slice(0, 1500);
      } catch (e) { /* the summary is still useful */ }
    }
    return latest;
  }

  /** The buyer picked another certificate in the report: it becomes the house's EPC. */
  async function chooseEpc(net, key, epc, certificate) {
    var pick = (epc.choices || []).filter(function (c) { return c.certificate === certificate; })[0];
    if (!pick) throw new Error('That certificate is not in the list.');
    var latest = cleanEpc({ certificate_number: pick.certificate, address: pick.address, current_energy_efficiency_band: pick.band, registration_date: pick.date });
    latest.address = pick.address; latest.certificate = pick.certificate; latest.date = pick.date; latest.band = String(pick.band || '').toUpperCase();
    await completeEpc(net, key, latest);
    latest.chosen = true;
    return Object.assign({}, epc, { latest: latest, house: [latest], ambiguous: 0 });
  }

  /** "Ground floor 45.8 m² (ceiling 2.45 m), First floor ..." from the certificate's measurements. */
  function floorsText(c) {
    if (!c || !c.floors || !c.floors.length) return '';
    var parts = {};
    c.floors.forEach(function (f) { (parts[f.part] = parts[f.part] || []).push(f.floor + ' ' + f.area + ' m²' + (f.height ? ' (ceiling ' + f.height + ' m)' : '')); });
    var names = Object.keys(parts);
    return names.map(function (n) { return (names.length > 1 ? n + ': ' : '') + parts[n].join(', '); }).join('; ') + (c.roomInRoof ? '; room in the roof ' + c.roomInRoof.area + ' m²' : '');
  }
  /* ------------------------------------------------------------------ the street, from the house number */

  /** "23" or "23a" is a number; anything else is a house name. */
  function parseHouse(text) {
    var t = String(text || '').trim().replace(/\s+/g, ' ');
    if (/^\d+[A-Za-z]?$/.test(t)) return { number: t.toUpperCase(), name: '', street: '' };
    var m = /^(\d+[A-Za-z]?)[, ]+(.+)$/.exec(t);          // "23 Oak Avenue"
    if (m) return { number: m[1].toUpperCase(), name: '', street: m[2] };
    return { number: '', name: t, street: '' };
  }
  /** The street in an address line such as "23, OAK AVENUE, EASTBURY" or "Flat 2, 23 Oak Avenue". */
  function streetFrom(address, house) {
    var parts = String(address || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (house.number) {
        var re = new RegExp('^(?:.*\\s)?' + house.number.replace(/[^0-9A-Z]/gi, '') + '\\s+(.+)$', 'i');
        var m = re.exec(p);
        if (m && /[A-Za-z]{3,}/.test(m[1])) return m[1];
        if (normText(p) === normText(house.number) && parts[i + 1]) return parts[i + 1];
      } else if (house.name && normText(p).indexOf(normText(house.name).replace(/^THE /, '')) >= 0) {
        for (var j = i + 1; j < parts.length; j++) {
          var nxt = parts[j].replace(/^\d+[A-Za-z]?\s*/, '');
          if (/[A-Za-z]{3,}/.test(nxt)) return nxt;
        }
      }
    }
    return '';
  }
  /** The most common street among the addresses that match the house. */
  function pickStreet(addresses, house) {
    var votes = {};
    addresses.forEach(function (a) {
      if (!matchesHouse(a, house)) return;
      var st = streetFrom(a, house);
      if (st) { var k = titleCase(st); votes[k] = (votes[k] || 0) + 1; }
    });
    return Object.keys(votes).sort(function (x, y) { return votes[y] - votes[x]; })[0] || '';
  }

  /* ------------------------------------------------------------------ broadband and mobile (Ofcom) */

  var OFCOM = 'https://api-proxy.ofcom.org.uk';
  // mobile moved in 2025-26 to Ofcom's new portal: one 0-4 score per network (4G and 5G together)
  var OFCOM_MOBILE = 'https://apim-cnapi-shared-prod.azure-api.net/mobilechecker/UPRN/';
  async function ofcom(net, kind, key, postcode) {
    var pc = enc(normPostcode(postcode).replace(' ', ''));
    var res = await net({ url: kind === 'mobile' ? OFCOM_MOBILE + pc : OFCOM + '/' + kind + '/coverage/' + pc, headers: { 'Ocp-Apim-Subscription-Key': key, Accept: 'application/json' }, timeout: 40 });
    if (res.status === 401 || res.status === 403) throw new Error('Ofcom did not accept the ' + kind + ' key (' + res.status + '). Ofcom approves each key: check it is approved for ' + (kind === 'mobile' ? 'Mobile' : 'Broadband') + ' Coverage.');
    if (res.status === 404) return [];
    var j = parseJson(res, 'Ofcom ' + kind);
    if (Array.isArray(j) && j.length && (j[0].Availability || j[0].availability)) j = j[0];   // the new mobile answer is [{PostCode, Availability}]
    var list = j.Availability || j.availability || (Array.isArray(j) ? j : []);
    // the new answer's field names can carry spaces (" uprn ")
    return list.map(function (e) { var o = {}; Object.keys(e || {}).forEach(function (k) { o[k.trim()] = e[k]; }); return o; });
  }
  function lowerKeys(o) { var r = {}; Object.keys(o || {}).forEach(function (k) { r[k.toLowerCase()] = o[k]; }); return r; }
  function premisesOf(entries, house) {
    var mine = (entries || []).filter(function (e) {
      var l = lowerKeys(e);
      return matchesHouse(l.addressshortdescription || l.address_short_description || l.address || '', house);
    });
    return mine[0] || null;
  }
  function num(v) { var n = parseFloat(v); return isFinite(n) && n > 0 ? n : 0; }
  function speedsOf(e) {
    var l = lowerKeys(e);
    var down = Math.max(num(l.maxpredicteddown), num(l.maxbbpredicteddown), num(l.maxsfbbpredicteddown), num(l.maxufbbpredicteddown));
    var up = Math.max(num(l.maxpredictedup), num(l.maxbbpredictedup), num(l.maxsfbbpredictedup), num(l.maxufbbpredictedup));
    return { down: down, up: up, basic: num(l.maxbbpredicteddown), superfast: num(l.maxsfbbpredicteddown), ultrafast: num(l.maxufbbpredicteddown) };
  }
  function bbClass(down) { return down >= 1000 ? 'Gigabit' : down >= 300 ? 'Ultrafast' : down >= 30 ? 'Superfast' : down >= 10 ? 'Basic' : down > 0 ? 'Slow' : 'None'; }
  function broadbandSummary(entries, house) {
    var mine = premisesOf(entries, house), all = (entries || []).map(speedsOf);
    var downs = all.map(function (x) { return x.down; }).filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
    var h = mine ? speedsOf(mine) : null;
    return {
      premises: entries.length, matched: !!mine, address: mine ? String(lowerKeys(mine).addressshortdescription || '') : '',
      house: h && Object.assign(h, { tier: bbClass(h.down) }),
      postcodeBest: downs.length ? downs[downs.length - 1] : 0, postcodeWorst: downs.length ? downs[0] : 0,
      tier: bbClass(h ? h.down : downs.length ? downs[downs.length - 1] : 0)
    };
  }
  var OPS = { EE: 'EE', TF: 'O2', VO: 'Vodafone', H3: 'Three' };
  function signal(v) { var n = parseInt(v, 10); return isNaN(n) ? null : n >= 4 ? 'Likely' : n === 3 ? 'Limited' : n > 0 ? 'Weak' : 'None'; }
  // the new 0-4 score: 4 good indoors and outdoors, 3 good outdoors and variable indoors, 2 good outdoors, 1 variable outdoors, 0 poor or none
  var MC = { 4: 'Good indoors and outdoors', 3: 'Good outdoors, variable indoors', 2: 'Good outdoors only', 1: 'Variable outdoors', 0: 'Poor or none' };
  var MC_OPS = { mc_ee: 'EE', mc_o2: 'O2', mc_vo: 'Vodafone', mc_th: 'Three' };
  function mobileSummary(entries, house) {
    entries = entries || [];
    if (entries.length && Object.keys(lowerKeys(entries[0])).some(function (k) { return MC_OPS[k]; })) return mobileScores(entries, house);
    var e = premisesOf(entries, house) || entries[0];
    if (!e) return null;
    var ops = {};
    Object.keys(e).forEach(function (k) {
      var m = /^(EE|TF|VO|H3)(.*)$/i.exec(k);
      if (!m || /no4g/i.test(k)) return;
      var rest = m[2].toLowerCase(), op = OPS[m[1].toUpperCase()];
      var where = /indoor/.test(rest) ? 'indoor' : /outdoor/.test(rest) ? 'outdoor' : '';
      if (!where) return;
      var what = /5g/.test(rest) ? '5G' : /4g/.test(rest) ? '4G' : /3g/.test(rest) ? '3G' : /voice/.test(rest) ? 'Calls' : /data/.test(rest) ? 'Data' : '';
      if (!what) return;
      (ops[op] = ops[op] || {})[what + ' ' + where] = signal(e[k]);
    });
    return { matched: !!premisesOf(entries, house), operators: ops };
  }

  /** The new Ofcom answer: at the house if found, else the weakest and best score in the postcode for each network. */
  function mobileScores(entries, house) {
    var mine = premisesOf(entries, house), ops = {}, scores = {};
    Object.keys(MC_OPS).forEach(function (k) {
      var vals = (mine ? [mine] : entries).map(function (e) { return parseInt(lowerKeys(e)[k], 10); }).filter(function (n) { return n >= 0 && n <= 4; });
      if (!vals.length) return;
      var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
      scores[MC_OPS[k]] = mine ? hi : lo;
      ops[MC_OPS[k]] = { 'Coverage': mine || lo === hi ? MC[hi] : MC[lo] + ' to ' + MC[hi].toLowerCase() };
    });
    var indoor = Object.keys(scores).filter(function (o) { return scores[o] >= 4; }), outdoor = Object.keys(scores).filter(function (o) { return scores[o] >= 2; });
    return { matched: !!mine, operators: ops, scores: scores, version: 2,
      headline: Object.keys(scores).length ? 'Good indoors on ' + indoor.length + ' of ' + Object.keys(scores).length + ' networks' + (indoor.length ? ' (' + indoor.join(', ') + ')' : '') + '; good outdoors on ' + outdoor.length : '' };
  }

  /* ------------------------------------------------------------------ crime (police.uk) */

  var CRIME = {
    'anti-social-behaviour': 'Anti-social behaviour', 'bicycle-theft': 'Bicycle theft', 'burglary': 'Burglary', 'criminal-damage-arson': 'Criminal damage and arson',
    'drugs': 'Drugs', 'other-theft': 'Other theft', 'possession-of-weapons': 'Possession of weapons', 'public-order': 'Public order', 'robbery': 'Robbery',
    'shoplifting': 'Shoplifting', 'theft-from-the-person': 'Theft from the person', 'vehicle-crime': 'Vehicle crime', 'violent-crime': 'Violence and sexual offences', 'other-crime': 'Other crime'
  };
  function polygonAround(lat, lng, radiusM, points) {
    var out = [];
    for (var i = 0; i < points; i++) {
      var a = 2 * Math.PI * i / points;
      out.push((lat + radiusM * Math.cos(a) / 111320).toFixed(5) + ',' + (lng + radiusM * Math.sin(a) / (111320 * Math.cos(lat * Math.PI / 180))).toFixed(5));
    }
    return out.join(':');
  }
  async function crime(net, lat, lng, pause) {
    var dates = parseJson(await net({ url: 'https://data.police.uk/api/crimes-street-dates', timeout: 30 }), 'Police data');
    var months = dates.map(function (d) { return d.date; }).sort().reverse().slice(0, 12);
    var poly = polygonAround(lat, lng, 500, 12), cats = {}, perMonth = [], streets = {}, total = 0, failed = 0, closest = [], list = [];
    for (var i = 0; i < months.length; i++) {
      try {
        // the police data allows a few requests a second: a refusal (429) waits and tries again
        var res = null;
        for (var t = 0; t < 4; t++) {
          res = await net({ url: 'https://data.police.uk/api/crimes-street/all-crime?poly=' + poly + '&date=' + months[i], timeout: 40 });
          if (res.status !== 429) break;
          if (pause) await pause(1500 * (t + 1));
        }
        var arr = parseJson(res, 'Police data');
        perMonth.push({ month: months[i], count: arr.length });
        arr.forEach(function (c) {
          total++;
          cats[c.category] = (cats[c.category] || 0) + 1;
          var st = c.location && c.location.street && c.location.street.name;
          if (st) streets[st] = (streets[st] || 0) + 1;
          var d = c.location ? distanceM(lat, lng, parseFloat(c.location.latitude), parseFloat(c.location.longitude)) : null;
          if (d != null && d <= 150 && (c.category === 'burglary' || c.category === 'vehicle-crime')) closest.push(c.category);
          // every crime: when, what, where (the nearest public point to it) and what happened next
          var oc = c.outcome_status;
          list.push({ month: c.month || months[i], type: CRIME[c.category] || c.category, slug: c.category, street: String(st || '').replace(/^on or near\s+/i, ''),
            distanceM: d == null ? null : Math.round(d), outcome: oc && oc.category ? oc.category : (c.category === 'anti-social-behaviour' ? '' : 'No outcome recorded yet'), outcomeMonth: oc && oc.date ? oc.date : '' });
        });
      } catch (e) { failed++; }
      if (pause) await pause(250);
    }
    if (failed === months.length) throw new Error('the crime records did not answer');
    list.sort(function (a, b) { return (a.distanceM == null ? 1e9 : a.distanceM) - (b.distanceM == null ? 1e9 : b.distanceM) || b.month.localeCompare(a.month); });
    var byCategory = Object.keys(cats).map(function (k) { return { category: CRIME[k] || k, slug: k, count: cats[k] }; }).sort(function (a, b) { return b.count - a.count; });
    return {
      radiusM: 500, from: perMonth[perMonth.length - 1].month, to: perMonth[0].month, months: perMonth.length, total: total, perMonth: perMonth.slice().reverse(),
      byCategory: byCategory, burglary: cats['burglary'] || 0, vehicle: cats['vehicle-crime'] || 0, near150: closest.length,
      list: list, monthsMissing: failed,
      streets: Object.keys(streets).sort(function (a, b) { return streets[b] - streets[a]; }).slice(0, 5).map(function (k) { return { street: k, count: streets[k] }; }),
      url: 'https://www.police.uk/pu/your-area/'
    };
  }

  /* Crime rate: crimes (not anti-social behaviour) per 1,000 residents in a year near the house, against
     the district, the county's police force area and England and Wales (ONS police recorded crime and
     Census 2021 residents per postcode, both built monthly into the app's data branch). */
  var DATA_URL = 'https://raw.githubusercontent.com/BDS2929/House-check-app-and/data/';
  /** Crimes in a year within a distance, without anti-social behaviour (for a wider rate in quiet places). */
  async function crimeCount(net, lat, lng, pause, radiusM, months) {
    var poly = polygonAround(lat, lng, radiusM, 16), n = 0, ok = 0;
    for (var i = 0; i < months.length; i++) {
      try {
        var res = null;
        for (var t = 0; t < 4; t++) {
          res = await net({ url: 'https://data.police.uk/api/crimes-street/all-crime?poly=' + poly + '&date=' + months[i], timeout: 40 });
          if (res.status !== 429) break;
          if (pause) await pause(1500 * (t + 1));
        }
        parseJson(res, 'Police data').forEach(function (c) {
          if (c.category !== 'anti-social-behaviour' && c.location && distanceM(lat, lng, parseFloat(c.location.latitude), parseFloat(c.location.longitude)) <= radiusM) n++;
        });
        ok++;
      } catch (e) { /* a missing month is scaled up below */ }
      if (pause) await pause(250);
    }
    return ok ? { crimes: Math.round(n * 12 / ok), months: ok } : null;
  }
  /** People living within a distance: the postcodes around the house (at most 100) and their Census 2021 residents. */
  async function residentsWithin(net, lat, lng, radiusM) {
    var res = await net({ url: 'https://api.postcodes.io/postcodes?lon=' + lng + '&lat=' + lat + '&radius=' + radiusM + '&limit=100', timeout: 40 });
    var list = (parseJson(res, 'Postcodes nearby').result || []).filter(function (x) { return x && x.postcode; });
    if (!list.length) return null;
    // in dense streets the 100 postcodes stop short of the distance: the rate then uses the 100th postcode's distance
    var r = list.length >= 100 ? Math.max.apply(null, list.map(function (x) { return x.distance || 0; })) : radiusM;
    var files = {}, people = 0, counted = 0;
    for (var i = 0; i < list.length; i++) {
      var pc = list[i].postcode.replace(/\s+/g, '').toUpperCase(), d = pc.slice(0, -3);
      if (!(d in files)) {
        var f = await net({ url: DATA_URL + 'pop/' + d + '.json', timeout: 40 });
        files[d] = f.status === 200 ? parseJson(f, 'Residents') : null;
      }
      if (files[d] && files[d][pc] != null) { people += files[d][pc]; counted++; }
    }
    if (!Object.keys(files).some(function (k) { return files[k]; })) return null;
    return { people: people, postcodes: counted, radiusM: Math.round(r) };
  }
  async function crimeRates(net) {
    var res = await net({ url: DATA_URL + 'crime_rates.json', timeout: 40 });
    return res.status === 404 ? null : parseJson(res, 'Crime rates');
  }
  /** Low, Below average, Above average or High: the local rate against another area's rate. */
  function crimeClass(local, other) {
    if (local == null || !other) return '';
    var r = local / other;
    return r < 0.7 ? 'Low' : r < 1 ? 'Below average' : r <= 1.4 ? 'Above average' : 'High';
  }
  /**
   * The rate near the house and each comparison. cr: the 500 m crime check; residents: people within the
   * distance; wider: {crimes} over a wider distance when few people live within 500 m; rates: crime_rates.json.
   */
  function crimeRateOf(cr, residents, rates, loc, wider) {
    if (!cr || !residents) return null;
    var radius = residents.radiusM || cr.radiusM, crimes;
    if (wider) crimes = wider.crimes;
    else crimes = Math.round((cr.list || []).filter(function (x) { return x.slug !== 'anti-social-behaviour' && x.distanceM != null && x.distanceM <= radius; }).length * 12 / Math.max(1, cr.months));
    var out = { people: residents.people, postcodes: residents.postcodes, crimes: crimes, radiusM: radius, local: null, district: null, force: null, englandWales: null, period: '' };
    if (residents.people >= 500) out.local = Math.round(crimes / residents.people * 10000) / 10;
    if (rates) {
      out.period = rates.period || '';
      out.englandWales = rates.englandWales || null;
      var pick = function (table, code, name) {
        if (!table) return null;
        if (code && table[code]) return { name: table[code].name || name, rate: table[code].rate };
        var want = squash(name);
        var k = want && Object.keys(table).filter(function (x) { return squash(table[x].name) === want; })[0];
        return k ? { name: table[k].name, rate: table[k].rate } : null;
      };
      out.district = pick(rates.csp, loc.districtCode, loc.district);
      if (out.district && rates.cspPeriod && rates.cspPeriod !== rates.period) out.district.period = rates.cspPeriod;
      out.force = pick(rates.pfa, loc.pfaCode, loc.pfa);
    }
    if (out.local != null) {
      out.classNational = crimeClass(out.local, out.englandWales);
      out.classCounty = out.force ? crimeClass(out.local, out.force.rate) : '';
      out.classDistrict = out.district ? crimeClass(out.local, out.district.rate) : '';
      out.rating = out.classNational || out.classCounty || out.classDistrict;
    }
    return out;
  }
  /** The crime rate as words and rows, for the screen, the PDF and the AI. */
  function crimeRateLines(r) {
    if (!r) return null;
    var rows = [];
    if (r.local != null) rows.push(['Near the house (within ' + r.radiusM + ' m)', r.local, '', 'about ' + r.people.toLocaleString('en-GB') + ' residents, ' + r.crimes + ' crimes a year']);
    if (r.district) rows.push([r.district.name + ' (district)', r.district.rate, r.classDistrict || '', r.district.period ? 'year ending ' + r.district.period : '']);
    if (r.force) rows.push([r.force.name + ' (county police area)', r.force.rate, r.classCounty || '', '']);
    if (r.englandWales) rows.push(['England and Wales (national)', r.englandWales, r.classNational || '', '']);
    var head = r.local == null ? 'No rating: only about ' + r.people + ' people live within ' + r.radiusM + ' m, too few for a fair rate (crimes there are mostly on roads, shops or workplaces).'
      : r.rating + ': ' + r.local + ' crimes per 1,000 residents a year near the house' +
        (r.englandWales ? ', against ' + r.englandWales + ' nationally' : '') + (r.force ? ' and ' + r.force.rate + ' in the ' + r.force.name + ' police area' : '') + '.';
    return { head: head, rating: r.local == null ? '' : r.rating, rows: rows,
      note: 'Crimes per 1,000 residents in a year, without anti-social behaviour. The rating compares the rate near the house with each area: Low is under 70% of that area\'s rate, Below average 70 to 100%, Above average 100 to 140%, High over 140%. Near the house: the last 12 months of street-level police data and Census 2021 residents. Areas: police recorded crime excluding fraud' + (r.period ? ', year ending ' + r.period : '') + '. The county figure is the police force area, the nearest county-level figure published. Shops, stations and town centres raise a rate because their visitors are not residents.' };
  }

  /* ------------------------------------------------------------------ OpenStreetMap: one question for shops, transport and green space */
  var OVERPASS = 'https://overpass-api.de/api/interpreter?data=';
  /** A map feature's position: a point, or the middle of its outline box. */
  function osmPoint(e) {
    if (e.lat != null) return { lat: e.lat, lng: e.lon };
    if (e.center) return { lat: e.center.lat, lng: e.center.lon };
    if (e.bounds) return { lat: (e.bounds.minlat + e.bounds.maxlat) / 2, lng: (e.bounds.minlon + e.bounds.maxlon) / 2 };
    return null;
  }
  function amenityClauses(ll) {
    return AMENITIES.map(function (a) { return 'nwr["' + a.tag + '"~"^(' + a.values.join('|') + ')$"](around:1500,' + ll + ');'; }).join('');
  }
  function transportClauses(ll) {
    return 'nwr["railway"="station"](around:8000,' + ll + ');nwr["railway"~"^(tram_stop|halt)$"](around:3000,' + ll + ');node["highway"="bus_stop"](around:800,' + ll + ');';
  }
  function greenClauses(ll) {
    return 'nwr["leisure"~"^(park|recreation_ground|nature_reserve|common|village_green|playground|garden)$"](around:2000,' + ll + ');' +
      'nwr["landuse"~"^(recreation_ground|village_green)$"](around:2000,' + ll + ');nwr["boundary"="national_park"](around:2000,' + ll + ');';
  }
  // the main public server, then public mirrors of it when the main one is full
  var OVERPASS_MIRRORS = ['https://overpass.private.coffee/api/interpreter?data=', 'https://overpass.kumi.systems/api/interpreter?data='];
  var overpassPause = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  /** The map features in an Overpass answer, or null when the answer is not map data (a busy or error page). */
  function overpassElements(res) {
    if (!res || res.status !== 200) return null;
    try {
      var j = JSON.parse(res.body);
      if (!j || !Array.isArray(j.elements)) return null;
      // a query stopped early says so in "remark" and its list may be cut short
      if (!j.elements.length && /runtime error|timed out|out of memory|rate_limited/i.test(j.remark || '')) return null;
      return j.elements;
    } catch (e) { return null; }
  }
  async function overpass(net, clauses, pause, outlineClauses) {
    // shops and stations: a point each; parks: their outline, to measure to the real edge
    var text = '[out:json][timeout:40];' + (clauses ? '(' + clauses + ');out tags center;' : '') + (outlineClauses ? '(' + outlineClauses + ');out tags geom;' : '');
    var q = encodeURIComponent(text), last = null;
    var tries = [[OVERPASS, 0], [OVERPASS, 3000], [OVERPASS_MIRRORS[0], 0], [OVERPASS_MIRRORS[1], 0], [OVERPASS, 8000]];
    for (var t = 0; t < tries.length; t++) {
      if (tries[t][1]) await (pause || overpassPause)(tries[t][1]);
      var res = null;
      try { res = await net({ url: tries[t][0] + q, timeout: 60 }); } catch (e) { res = null; }
      var els = overpassElements(res);
      if (els) return els;
      last = res;
      // a real refusal of the question (400) is not "busy": no point asking the others
      if (res && res.status === 400) break;
    }
    throw new Error('OpenStreetMap is busy just now' + (last && last.status ? ' (error ' + last.status + ')' : '') + ': run the check again later');
  }
  /** Shops, stations and parks around the house in one request (OpenStreetMap allows few at once per user). */
  async function osmArea(net, lat, lng, pause) {
    var ll = lat.toFixed(6) + ',' + lng.toFixed(6);
    return overpass(net, amenityClauses(ll) + transportClauses(ll), pause, greenClauses(ll));
  }

  /* ------------------------------------------------------------------ amenities (OpenStreetMap, one query) */
  var AMENITIES = [
    { key: 'supermarket', label: 'Supermarket', tag: 'shop', values: ['supermarket'] },
    { key: 'shop', label: 'Convenience shop', tag: 'shop', values: ['convenience'] },
    { key: 'gp', label: 'GP surgery', tag: 'amenity', values: ['doctors'] },
    { key: 'pharmacy', label: 'Pharmacy', tag: 'amenity', values: ['pharmacy'] },
    { key: 'post', label: 'Post office', tag: 'amenity', values: ['post_office'] },
    { key: 'cafe', label: 'Café', tag: 'amenity', values: ['cafe'] },
    { key: 'pub', label: 'Pub', tag: 'amenity', values: ['pub'] },
    { key: 'restaurant', label: 'Restaurant or takeaway', tag: 'amenity', values: ['restaurant', 'fast_food'] },
    { key: 'library', label: 'Library', tag: 'amenity', values: ['library'] }
  ];
  var WALK_M = 800;           // about 10 minutes on foot (straight line × 1.25 at 80 m a minute)
  function walkMin(m) { return Math.max(1, Math.round(m * 1.25 / 80)); }
  /** The nearest of each everyday amenity within 1.5 km, and how many are within a 10-minute walk. */
  async function amenitiesAt(net, lat, lng, els) {
    var R = 1500;
    els = els || await overpass(net, amenityClauses(lat.toFixed(6) + ',' + lng.toFixed(6)));
    var out = { radiusM: R, walkM: WALK_M, items: [] };
    AMENITIES.forEach(function (a) {
      var found = els.map(function (e) {
        var t = e.tags || {}, pt = osmPoint(e);
        if (!pt || a.values.indexOf(t[a.tag]) < 0) return null;
        var d = Math.round(distanceM(lat, lng, pt.lat, pt.lng));
        return d <= R ? { name: t.name || t.brand || '', distanceM: d } : null;
      }).filter(Boolean).sort(function (x, y) { return x.distanceM - y.distanceM; });
      out.items.push({ key: a.key, label: a.label, count: found.length, within: found.filter(function (x) { return x.distanceM <= WALK_M; }).length,
        nearest: found[0] ? { name: found[0].name, distanceM: found[0].distanceM, walkMin: walkMin(found[0].distanceM) } : null });
    });
    out.walkable = out.items.filter(function (x) { return x.within > 0; }).length;
    return out;
  }
  /** The amenities as words, for the screen, the PDF and the AI. */
  function amenityLines(am) {
    if (!am) return null;
    var n = am.walkable, of = am.items.length;
    var rating = n >= 7 ? 'Very walkable' : n >= 4 ? 'Walkable' : n >= 1 ? 'Some within walking distance' : 'Car needed';
    return { rating: rating, head: rating + ': ' + n + ' of ' + of + ' everyday amenities within about a 10-minute walk.',
      rows: am.items.map(function (x) {
        return [x.label, x.nearest ? (x.nearest.name || 'Unnamed') : 'None within 1.5 km', x.nearest ? x.nearest.distanceM + ' m, about ' + x.nearest.walkMin + ' min' : '', x.within ? String(x.within) : '0'];
      }),
      note: 'From OpenStreetMap (© OpenStreetMap contributors, ODbL), mapped by volunteers: a place can be missing or closed. Distances are in a straight line; walking times allow a quarter more for the route.' };
  }

  /* ------------------------------------------------------------------ transport (OpenStreetMap, one query) */
  /** The nearest railway station, tram, metro or underground stop, and the bus stops near the house. */
  async function transportAt(net, lat, lng, els) {
    els = els || await overpass(net, transportClauses(lat.toFixed(6) + ',' + lng.toFixed(6)));
    var rail = [], metro = [], bus = [];
    els.forEach(function (e) {
      var t = e.tags || {}, pt = osmPoint(e);
      // the shared answer also holds shops and parks: only stations, tram stops and bus stops here
      if (!pt || !(t.highway === 'bus_stop' || /^(station|tram_stop|halt)$/.test(t.railway || ''))) return;
      var la = pt.lat, lo = pt.lng;
      // heritage, tourist, disused or proposed lines are not everyday transport
      if (t.usage === 'tourism' || /^(yes|heritage)$/.test(t['railway:preserved'] || '') || t.tourism || t.disused || t['disused:railway'] || t.historic || t.proposed || t.construction) return;
      var x = { name: t.name || '', distanceM: Math.round(distanceM(lat, lng, la, lo)) };
      if (t.highway === 'bus_stop') { if (x.distanceM <= 800) bus.push(x); }
      else if (t.railway === 'tram_stop' || /^(subway|light_rail|monorail)$/.test(t.station || '') || (t.subway === 'yes' && t.train !== 'yes') || (t.light_rail === 'yes' && t.train !== 'yes')) metro.push(x);
      else rail.push(x);
    });
    var near = function (a) { return a.sort(function (p, q) { return p.distanceM - q.distanceM; }); };
    near(rail); near(metro); near(bus);
    // the same stop is often mapped twice (one pole each side of the road): count names once
    var names = {}, busNear = bus.filter(function (b) { return b.distanceM <= 400; }).filter(function (b) { var k = b.name || b.distanceM; if (names[k]) return false; names[k] = 1; return true; });
    var withMin = function (x) { return x ? { name: x.name, distanceM: x.distanceM, walkMin: walkMin(x.distanceM) } : null; };
    return { rail: withMin(rail[0]), rail2: withMin(rail[1]), metro: withMin(metro[0]), bus: withMin(bus[0]), busStops400: busNear.length, busStops800: bus.length };
  }
  function km(m) { return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : m + ' m'; }
  /** Transport as words, for the screen, the PDF and the AI. */
  function transportLines(tr) {
    if (!tr) return null;
    var r = tr.rail, b = tr.busStops400, m = tr.metro;
    // Good needs something within walking reach: a station within 1.5 km, or a further station with a bus stop near the house
    var rating = (r && r.distanceM <= 1200 || m && m.distanceM <= 800) && b >= 1 ? 'Excellent' :
      (r && r.distanceM <= 1500) || (m && m.distanceM <= 1500) || b >= 2 || (r && r.distanceM <= 2500 && tr.bus) ? 'Good' :
      tr.bus || (r && r.distanceM <= 5000) ? 'Limited' : 'Poor';
    var place = function (x) { return (x.name || 'Unnamed') + ', ' + km(x.distanceM) + (x.distanceM <= 2500 ? ' (about ' + x.walkMin + ' min walk)' : ''); };
    var rows = [];
    rows.push(['Railway station', r ? place(r) : 'None within 8 km']);
    if (tr.rail2 && tr.rail2.distanceM <= 5000) rows.push(['Next station', place(tr.rail2)]);
    if (m) rows.push(['Tram, metro or underground', place(m)]);
    rows.push(['Bus stops', tr.bus ? b + ' within 400 m (5 min); nearest ' + (tr.bus.name || 'unnamed') + ', ' + tr.bus.distanceM + ' m' : 'None within 800 m']);
    return { rating: rating, rows: rows,
      head: rating + ' transport: ' + (r ? 'station ' + km(r.distanceM) : 'no station within 8 km') + (m && m.distanceM <= 1500 ? ', tram or metro ' + km(m.distanceM) : '') + ', ' + (tr.bus ? b + ' bus stop' + (b === 1 ? '' : 's') + ' within a 5-minute walk' : 'no bus stop within 800 m') + '.',
      short: (r ? 'station ' + km(r.distanceM) : 'no station nearby') + ' · ' + b + ' bus stop' + (b === 1 ? '' : 's') + ' in 5 min',
      note: 'From OpenStreetMap: stops and stations only, not how often services run; check timetables (Traveline or National Rail). Straight-line distances.' };
  }

  /**
   * A park's outline from an Overpass "geom" answer: way points, or the outer ways of a relation.
   * Returns the distance (m) from the house to its edge (0 inside) and its area (ha), or null without an outline.
   */
  function outlineOf(e) {
    var lines = [];
    if (e.geometry && e.geometry.length) lines.push(e.geometry);
    (e.members || []).forEach(function (m) { if (m.geometry && m.geometry.length && m.role !== 'inner') lines.push(m.geometry); });
    return lines.length ? lines : null;
  }
  function edgeDistance(e, lat, lng) {
    var lines = outlineOf(e);
    if (!lines) return null;
    var kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540, inside = false, best = Infinity, area = 0;
    lines.forEach(function (pts) {
      var xy = pts.map(function (p) { return [(p.lon - lng) * kx, (p.lat - lat) * ky]; });
      for (var i = 0; i < xy.length - 1; i++) {
        var a = xy[i], b = xy[i + 1];
        // the house is at (0, 0): crossings of a ray to the east say whether it is inside (counted over every edge piece)
        if ((a[1] > 0) !== (b[1] > 0) && 0 < (b[0] - a[0]) * (0 - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
        var dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy, t = len ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / len)) : 0;
        var px = a[0] + t * dx, py = a[1] + t * dy;
        best = Math.min(best, Math.sqrt(px * px + py * py));
        area += a[0] * b[1] - b[0] * a[1];
      }
    });
    return { distanceM: inside ? 0 : Math.round(best), areaHa: Math.round(Math.abs(area) / 2 / 10000 * 10) / 10 };
  }

  /* ------------------------------------------------------------------ green space (OpenStreetMap, one query) */
  /** Parks, playing fields, nature reserves and play areas near the house (distance to the edge of their outline box). */
  async function greenAt(net, lat, lng, els) {
    els = els || await overpass(net, '', null, greenClauses(lat.toFixed(6) + ',' + lng.toFixed(6)));
    var kind = function (t) {
      // the shared answer also holds shops and stations: only parks, open spaces and play areas here
      if (!/^(park|recreation_ground|nature_reserve|common|village_green|playground|garden)$/.test(t.leisure || '') && !/^(recreation_ground|village_green)$/.test(t.landuse || '') && t.boundary !== 'national_park') return '';
      if (t.leisure === 'playground') return 'play';
      if (t.leisure === 'garden' && !/^(yes|public|permissive)$/.test(t.access || '') && !t.name) return '';   // private gardens are mapped too
      return 'green';
    };
    var list = els.map(function (e) {
      var t = e.tags || {}, k = kind(t);
      if (!k || /^(private|no)$/.test(t.access || '')) return null;
      var d, areaHa = 0, edge = edgeDistance(e, lat, lng);
      if (edge) { d = edge.distanceM; areaHa = edge.areaHa; }
      else if (e.bounds) {
        var b = e.bounds, clat = Math.max(b.minlat, Math.min(lat, b.maxlat)), clng = Math.max(b.minlon, Math.min(lng, b.maxlon));
        d = distanceM(lat, lng, clat, clng);
        areaHa = distanceM(b.minlat, b.minlon, b.maxlat, b.minlon) * distanceM(b.minlat, b.minlon, b.minlat, b.maxlon) / 10000;
      } else if (e.lat != null) d = distanceM(lat, lng, e.lat, e.lon);
      else return null;
      return { kind: k, name: t.name || '', type: t.leisure || t.landuse || (t.boundary === 'national_park' ? 'national park' : ''), distanceM: Math.round(d), areaHa: Math.round(areaHa * 10) / 10 };
    }).filter(Boolean).sort(function (a, b) { return a.distanceM - b.distanceM; });
    var green = list.filter(function (x) { return x.kind === 'green'; }), play = list.filter(function (x) { return x.kind === 'play'; });
    // a large green space (2 ha or more, about three football pitches) counts for walks and play
    var big = green.filter(function (x) { return x.areaHa >= 2; });
    var w = function (x) { return x ? { name: x.name, type: x.type, distanceM: x.distanceM, walkMin: walkMin(x.distanceM), areaHa: x.areaHa } : null; };
    return { nearest: w(green[0]), large: w(big[0]), play: w(play[0]), within800: green.filter(function (x) { return x.distanceM <= 800; }).length };
  }
  function greenLines(g) {
    if (!g) return null;
    var n = g.nearest, L = g.large;
    var rating = n && n.distanceM <= 300 && L && L.distanceM <= 1000 ? 'Plenty nearby' : n && n.distanceM <= 800 ? 'Some nearby' : n ? 'A walk away' : 'Little mapped nearby';
    var nm = function (x) { return (x.name || 'Unnamed ' + String(x.type).replace(/_/g, ' ')) + ', ' + km(x.distanceM) + ' (about ' + x.walkMin + ' min)'; };
    var rows = [['Nearest green space', n ? nm(n) : 'None within 2 km']];
    if (L && (!n || L.distanceM !== n.distanceM)) rows.push(['Nearest large park or open space', nm(L) + (L.areaHa ? ', about ' + L.areaHa + ' ha' : '')]);
    rows.push(['Play area', g.play ? nm(g.play) : 'None within 2 km']);
    rows.push(['Green spaces within a 10-minute walk', String(g.within800)]);
    return { rating: rating, rows: rows, head: rating + ': ' + (n ? 'nearest green space ' + km(n.distanceM) : 'no green space mapped within 2 km') + (L ? ', a large one ' + km(L.distanceM) : '') + '.',
      short: n ? 'park ' + km(n.distanceM) : 'no park nearby',
      note: 'From OpenStreetMap: parks, playing fields, commons, nature reserves and play areas; distance to the edge of each. Countryside paths and fields are not counted.' };
  }

  /* ------------------------------------------------------------------ road noise (Defra strategic noise maps, England) */
  var NOISE = [
    { key: 'road', name: 'Road traffic', base: 'https://environment.data.gov.uk/spatialdata/road-noise-all-metrics-england-round-4/wms', day: 'Road_Noise_LAeq16hr_England_Round_4_All', night: 'Road_Noise_Lnight_England_Round_4_All' },
    { key: 'rail', name: 'Railways', base: 'https://environment.data.gov.uk/spatialdata/noise-data/wms', day: 'Rail_Noise_LAeq16hr_England_Round_4_All', night: 'Rail_Noise_Lnight_England_Round_4_All' },
    { key: 'air', name: 'Aircraft (major airports)', base: 'https://environment.data.gov.uk/spatialdata/airport-noise-all-metrics-england-round-4/wms', day: 'Airport_Noise_ALL_LAeq16hr', night: 'Airport_Noise_ALL_Lnight' }
  ];
  /** The noise level (dB) in a GetFeatureInfo answer: a band such as "55.0-59.9" or a number. */
  function noiseValue(j) {
    var best = null;
    ((j && j.features) || []).forEach(function (f) {
      var p = f.properties || {};
      Object.keys(p).forEach(function (k) {
        var v = p[k];
        if (typeof v === 'string') { var m = v.match(/(\d{2,3}(?:\.\d+)?)\s*(?:-|–|to)\s*(\d{2,3}(?:\.\d+)?)/) || v.match(/>=?\s*(\d{2,3})/); if (m) v = parseFloat(m[1]); else v = parseFloat(v); }
        if (typeof v === 'number' && isFinite(v) && v >= 30 && v <= 120 && (best == null || v > best)) best = v;
      });
    });
    return best;
  }
  /** Road, rail and aircraft noise at the house, day and night (all six questions at once). */
  async function noiseAt(net, lat, lng) {
    var box = boxAround(lat, lng, 25), out = {}, errors = [];
    await Promise.all(NOISE.reduce(function (list, src) {
      return list.concat(['day', 'night'].map(function (when) {
        var q = { base: src.base, layer: src[when] };
        return net({ url: wmsUrl(q, 'GetFeatureInfo', box, 51, '&query_layers=' + q.layer + '&i=25&j=25&info_format=application/json&feature_count=5'), timeout: 40 }).then(function (res) {
          var j = parseJson(res, src.name + ' noise map'), v = noiseValue(j);
          // a map answer we cannot read is "not checked", never "quiet"
          if (v == null && ((j && j.features) || []).length) throw new Error('level not read (' + JSON.stringify(j.features[0].properties || {}).slice(0, 100) + ')');
          out[src.key + (when === 'day' ? 'Day' : 'Night')] = v;
        }).catch(function (e) { errors.push(src.name + ' ' + when + ': ' + (e.message || e)); out[src.key + (when === 'day' ? 'Day' : 'Night')] = undefined; });
      }));
    }, []));
    if (errors.length === 6) throw new Error(errors[0]);
    out.errors = errors;
    return out;
  }
  /*
   * What a noise level means in daily life. The maps model the average outside the house (day: 7 am to 11 pm).
   * The comparisons are everyday equivalents for that average; closed windows take off roughly 25 dB, open ones 10 to 15.
   */
  var NOISE_DAY = [
    { max: 50, level: 'Quiet', like: 'like living on a quiet residential street or in a village', life: 'traffic barely heard in the garden' },
    { max: 55, level: 'Mostly quiet', like: 'like living on a residential street with some passing traffic', life: 'heard in the garden, easy to talk over; quiet indoors' },
    { max: 60, level: 'Noticeable', like: 'like living near a busy local road', life: 'noticeable in the garden; quiet indoors with windows closed, heard with them open' },
    { max: 65, level: 'Noisy', like: 'like living on a main road', life: 'voices need raising in the garden; you may keep front windows closed' },
    { max: 70, level: 'Very noisy', like: 'like living beside a busy main road', life: 'hard to talk in the garden; good double or acoustic glazing matters' },
    { max: 999, level: 'Extremely noisy', like: 'like living beside a dual carriageway or motorway', life: 'constant noise outdoors; rooms on that side are loud with windows open' }
  ];
  var NOISE_NIGHT = [
    { max: 45, level: 'Quiet at night', life: 'unlikely to disturb sleep' },
    { max: 50, level: 'Some noise at night', life: 'may be noticed with the bedroom window open' },
    { max: 55, level: 'Noisy at night', life: 'can disturb light sleepers with the window open' },
    { max: 999, level: 'Very noisy at night', life: 'likely to disturb sleep unless windows are closed' }
  ];
  var NOISE_WORD = { road: 'traffic', rail: 'train', air: 'aircraft' }, NOISE_MANY = { road: 'traffic', rail: 'trains', air: 'aircraft' };
  function noiseBand(v, scale) { if (v == null) return scale[0]; for (var i = 0; i < scale.length; i++) if (v < scale[i].max) return scale[i]; return scale[scale.length - 1]; }
  function noiseLines(n) {
    if (!n) return null;
    // older checks kept road noise as day and night
    if (n.day !== undefined && n.roadDay === undefined) { n = { roadDay: n.day, roadNight: n.night }; }
    var db = function (v) { return v == null ? '' : ' (about ' + Math.round(v) + ' dB)'; };
    var loudest = null, loudKey = null;
    NOISE.forEach(function (src) { var v = n[src.key + 'Day']; if (v != null && (loudest == null || v > loudest)) { loudest = v; loudKey = src.key; } });
    var day = noiseBand(loudest, NOISE_DAY);
    var nightMax = Math.max.apply(null, NOISE.map(function (src) { return n[src.key + 'Night'] || 0; })) || null;
    var night = noiseBand(nightMax, NOISE_NIGHT);
    var rows = NOISE.map(function (src) {
      var d = n[src.key + 'Day'], ni = n[src.key + 'Night'];
      if (d === undefined && ni === undefined) return [src.name, 'Not checked (map service busy)'];
      if (d === null && ni === null) return [src.name, 'Quiet: below the mapped levels, day and night'];
      var bd = noiseBand(d, NOISE_DAY), bn = noiseBand(ni, NOISE_NIGHT);
      var like = src.key === 'road' ? bd.like : bd.like.replace(/^like /, 'as loud on average as ');
      // the headline explains the loudest source; its row stays short, another source heard gets its own comparison
      var dayText = d === undefined ? 'Day not checked' : d == null ? 'Quiet by day' : bd.level + ' by day' + db(d) + (src.key === loudKey ? '' : ': ' + like);
      var nightText = ni === undefined ? 'night not checked' : ni == null ? 'quiet at night' : bn.level.toLowerCase() + db(ni);
      return [src.name, dayText + ' · ' + nightText];
    });
    var what = loudKey ? NOISE_WORD[loudKey] : '';
    return { rating: day.level, rows: rows,
      head: loudest == null ? 'Quiet: outside the mapped road, rail and aircraft noise, ' + day.like + '.' + (nightMax ? ' ' + night.level + ': ' + night.life + '.' : '')
        : day.level + ': ' + what + ' noise ' + (loudKey === 'road' ? day.like : day.like.replace(/^like /, 'as loud on average as ')) + '; ' + day.life.replace(/traffic/g, NOISE_MANY[loudKey]) + '. ' + night.level + ': ' + night.life + '.',
      short: loudest == null ? 'noise: quiet' : what + ' noise: ' + day.level.toLowerCase(),
      note: 'Defra noise maps (2022, England): modelled outside the house, not measured; day is the 7 am to 11 pm average. Closed windows take off about 25 dB, open ones 10 to 15. The World Health Organization advises road noise below about 53 dB by day and 45 at night for health. Airports: the major ones mapped.' };
  }

  /* ------------------------------------------------------------------ the neighbourhood (deprivation and Census 2021) */
  function nhoodShard(code) { return /^[EWS]01\d{6}$/.test(code) ? code.slice(0, 3) + Math.floor(parseInt(code.slice(3), 10) / 1000) : 'NI'; }
  /** The area code each nation's figures are kept under. */
  function nhoodCode(loc, nation) { return nation === 'Scotland' || nation === 'Northern Ireland' ? loc.lsoa11 || loc.lsoa : loc.lsoa; }
  async function nhoodAt(net, lsoa) {
    if (!/^[EWS]01\d{6}$|^95[A-Z]{2}\d{2}/.test(lsoa || '')) return null;
    var res = await net({ url: DATA_URL + 'nhood/' + nhoodShard(lsoa) + '.json', timeout: 40 });
    if (res.status === 404) return null;
    var row = parseJson(res, 'Neighbourhood figures')[lsoa];
    if (!row) return null;
    var ix = await net({ url: DATA_URL + 'nhood/index.json', timeout: 40 });
    var nat = ix.status === 200 ? parseJson(ix, 'Neighbourhood figures').national : null;
    return { lsoa: lsoa, d: row.d || null, r: row.r || null, a: row.a || null, t: row.t || null, h: row.h || null, national: nat };
  }
  function pct(x, of) { return of ? Math.round(x / of * 100) : 0; }
  function nhoodLines(nb) {
    if (!nb) return null;
    var rows = [], n = nb.national || {};
    // each nation ranks its own areas: the decile compares with that nation only
    var c = String(nb.lsoa || ''), where = /^W/.test(c) ? 'Wales' : /^S/.test(c) ? 'Scotland' : /^95/.test(c) ? 'Northern Ireland' : 'England';
    var index = { England: 'English Indices of Deprivation 2025', Wales: 'Welsh Index of Multiple Deprivation 2025', Scotland: 'Scottish Index of Multiple Deprivation 2020', 'Northern Ireland': 'Northern Ireland Multiple Deprivation Measure 2017' }[where];
    var dep = nb.d ? (nb.d <= 2 ? 'Among the most deprived 20% of neighbourhoods in ' + where : nb.d <= 4 ? 'More deprived than average for ' + where : nb.d <= 6 ? 'Around the middle for ' + where : nb.d <= 8 ? 'Less deprived than average for ' + where : 'Among the least deprived 20% in ' + where) : '';
    if (nb.d) rows.push(['Deprivation (' + index.replace(/.* (\d{4})$/, '$1') + ')', 'Decile ' + nb.d + ' of 10: ' + dep.charAt(0).toLowerCase() + dep.slice(1) + ' (1 is the most deprived tenth, 10 the least)']);
    if (nb.a) {
      var at = nb.a.reduce(function (x, y) { return x + y; }, 0), nt = n.a ? n.a.reduce(function (x, y) { return x + y; }, 0) : 0;
      var cmp = function (i) { return pct(nb.a[i], at) + '%' + (nt ? ' (England and Wales ' + pct(n.a[i], nt) + '%)' : ''); };
      rows.push(['Children under 15', cmp(0)]); rows.push(['Aged 15 to 29', cmp(1)]); rows.push(['Aged 30 to 64', cmp(2)]); rows.push(['Aged 65 and over', cmp(3)]);
    }
    if (nb.t && nb.t[3]) {
      var tc = function (i) { return pct(nb.t[i], nb.t[3]) + '%' + (n.t && n.t[3] ? ' (England and Wales ' + pct(n.t[i], n.t[3]) + '%)' : ''); };
      rows.push(['Homes owned', tc(0)]); rows.push(['Social rented', tc(1)]); rows.push(['Private rented', tc(2)]);
    }
    if (nb.h && nb.h[2]) {
      var hc = function (i) { return pct(nb.h[i], nb.h[2]) + '%' + (n.h && n.h[2] ? ' (England and Wales ' + pct(n.h[i], n.h[2]) + '%)' : ''); };
      rows.push(['Households with dependent children', hc(1)]); rows.push(['People living alone', hc(0)]);
    }
    // short in the report: deprivation and one line on people and homes; every figure still goes to the AI (detail)
    var tot = function (arr) { return arr.reduce(function (x, y) { return x + y; }, 0); };
    var vs = function (x, natX) { return natX == null ? x + '%' : x + '% (' + natX + '%)'; };
    var bits = [];
    if (nb.t && nb.t[3]) bits.push(vs(pct(nb.t[0], nb.t[3]), n.t && n.t[3] ? pct(n.t[0], n.t[3]) : null) + ' owned');
    if (nb.a) bits.push(vs(pct(nb.a[3], tot(nb.a)), n.a ? pct(n.a[3], tot(n.a)) : null) + ' aged 65+');
    if (nb.h && nb.h[2]) bits.push(vs(pct(nb.h[1], nb.h[2]), n.h && n.h[2] ? pct(n.h[1], n.h[2]) : null) + ' families with children');
    var short = [];
    if (nb.d) short.push(['Deprivation', 'Decile ' + nb.d + ' of 10: ' + dep.charAt(0).toLowerCase() + dep.slice(1)]);
    if (bits.length) short.push(['People and homes', bits.join(' · ') + (n.t ? ' (national average in brackets)' : '')]);
    return { rating: nb.d ? 'Decile ' + nb.d + ' of 10' : 'Census 2021', dep: dep, rows: short, detail: rows, head: '',
      short: (nb.d ? 'deprivation ' + nb.d + '/10 · ' : '') + bits.slice(0, 1).join(''),
      note: index + (bits.length ? '; Census 2021' : '') + '. Decile 1 is the most deprived tenth of ' + where + ', 10 the least.' };
  }

  /* ------------------------------------------------------------------ council tax (each council's Band D, built monthly from public data into the app's data branch) */

  var COUNCIL_TAX_URL = 'https://raw.githubusercontent.com/BDS2929/House-check-app-and/data/counciltax.json';
  /* Where to check a house's band (or, in Northern Ireland, its rates) by hand */
  var BAND_LOOKUP = {
    England: 'https://www.tax.service.gov.uk/check-council-tax-band/search',
    Wales: 'https://www.tax.service.gov.uk/check-council-tax-band/search',
    Scotland: 'https://www.saa.gov.uk/',
    'Northern Ireland': 'https://valuationservices.finance-ni.gov.uk/Property/Search'
  };
  var CHIMNIE = 'https://www.chimnie.co.uk/';
  function squash(t) { return String(t || '').toLowerCase().replace(/&/g, 'and').replace(/\b(city|county|borough|district|council|of|the)\b/g, '').replace(/[^a-z]/g, ''); }

  /** The council tax progress line: this house's band only from the official band entered; the council's
   *  Band D charge is shown only as the average reference, never as this house's band. */
  function councilTaxNote(t, v) {
    var head = t.council + ' ' + t.year + ': ';
    var house = v.band ? 'band ' + v.band + ' (official, entered)' + (v.annual ? ' ' + money(v.annual) + ' a year' : '')
      : v.advertBand ? 'the advert says band ' + v.advertBand + ' (not confirmed: check the official band search)'
      : 'this house\'s band is not known: check the official band search';
    return head + house + '. Council average (Band D, not this house\'s band): ' + money(t.bandD) + ' a year';
  }

  /** The council's charge for every band this year: Band D × the legal ratio for each band. */
  async function councilTaxTable(net, nation, code, district) {
    var res = await net({ url: COUNCIL_TAX_URL, timeout: 40 });
    if (res.status === 404) return null;
    var j = parseJson(res, 'Council tax'), n = j[nation];
    if (!n || !n.areas) return null;
    var a = code && n.areas[code];
    if (!a && district) Object.keys(n.areas).some(function (k) { if (squash(n.areas[k].name) && squash(n.areas[k].name) === squash(district)) { a = n.areas[k]; code = k; return true; } return false; });
    if (!a || !a.bandD) return null;
    var ratios = (j.ratios || {})[nation] || {}, bands = {};
    Object.keys(ratios).forEach(function (b) { bands[b] = Math.round(a.bandD * ratios[b]); });
    return { council: district || a.name || '', code: code, year: String(n.year || '').replace('-', '/'), bandD: a.bandD, bands: bands,
      parishAverage: nation === 'England' || nation === 'Wales' };
  }

  /** "Council Tax Band: E", "Council tax band - E", "Council Tax: Band E" in an advert's text. */
  function bandFromText(t) {
    var all = bandsFromText(t);
    return all.length === 1 ? all[0] : '';
  }
  /** Every council tax band an advert mentions (an advert can contradict itself: header A, description F). */
  function bandsFromText(t) {
    var re = /council\s*tax(?:\s*band)?\s*(?:[:\-–]\s*)?(?:band\s*)?([A-I])\b/gi, m, out = [];
    while ((m = re.exec(String(t || '')))) { var b = m[1].toUpperCase(); if (out.indexOf(b) < 0) out.push(b); }
    return out;
  }

  /**
   * The council tax for this house: the band (typed by the buyer, else from the advert they opened)
   * and the council's charge for it this year.
   */
  function councilTaxView(data, input) {
    input = input || {};
    var nation = data.nation || 'England', t = data.councilTax || null;
    var valid = t && t.bands ? Object.keys(t.bands) : (nation === 'Wales' ? 'ABCDEFGHI' : 'ABCDEFGH').split('');
    // only the official band counts (entered by the buyer from the official search); an advert's band is a claim to confirm
    var mine = String(input.councilBand || '').toUpperCase(), band = '', from = '';
    if (mine && valid.indexOf(mine) >= 0) { band = mine; from = 'you'; }
    // the advert's band is ignored: only the official band entered by the buyer counts
    var advertBands = [], advertBand = '';
    var annual = band && t && t.bands[band] ? t.bands[band] : null, annualFrom = annual ? 'council' : '';
    return { nation: nation, band: band, from: from, advertBand: advertBand, advertBands: advertBands, annual: annual, annualFrom: annualFrom, council: (t && t.council) || (data.location && data.location.district) || '',
      year: (t && t.year) || '', bands: (t && t.bands) || null, parishAverage: !!(t && t.parishAverage),
      rates: nation === 'Northern Ireland' ? {} : null,
      lookup: BAND_LOOKUP[nation] || BAND_LOOKUP.England, chimnie: CHIMNIE };
  }

  /**
   * The report says "public data" throughout. These are the attribution lines the data licences
   * require, shown once in small print at the end of the report and the PDF.
   */
  function licences(year) {
    year = year || new Date().getFullYear();
    return 'Public data used under the Open Government Licence v3.0. Contains HM Land Registry data © Crown copyright and database right ' + year +
      '. © Environment Agency copyright and/or database right ' + year + '. Contains Natural Resources Wales information © Natural Resources Wales and database right. © SEPA. ' +
      'Contains public sector information on energy certificates, planning, crime, schools, council tax, broadband and mobile coverage. Map data © Google. Amenities, transport and green space © OpenStreetMap contributors, available under the Open Database Licence (ODbL). Road noise © Department for Environment, Food & Rural Affairs. Deprivation: English Indices of Deprivation 2025 (MHCLG). Census 2021 (ONS).';
  }

  /** The council tax as words, for the report, the PDF and the AI. */
  function councilTaxLines(v) {
    if (v.nation === 'Northern Ireland') {
      var r = v.rates || {};
      return { label: 'Rates', value: r.annual ? 'About ' + money(r.annual) + ' a year' + (r.year ? ' (' + r.year + ')' : '') : 'Domestic rates (no council tax)',
        detail: 'Northern Ireland has domestic rates: the official valuation search gives the yearly bill for each house',
        all: '', short: r.annual ? money(r.annual) + ' a year' : 'Rates' };
    }
    var value = v.band ? 'Band ' + v.band + (v.annual ? ': ' + money(v.annual) + ' a year' : '') : 'Band not confirmed';
    var detail = [];
    if (v.band) detail.push('Official band, entered from the band search');
    var says = v.advertBands && v.advertBands.length > 1 ? 'The advert gives two different bands (' + v.advertBands.join(' and ') + ')' : 'The advert says band ' + v.advertBand;
    if (v.advertBand && v.advertBand !== v.band) detail.push(v.band ? says + ': the official band is used' : says + ': not confirmed. The official band search is always right: check it there and add it with "Update this check"');
    if (v.annualFrom === 'council') detail.push(v.council + ' charge for ' + v.year + (v.parishAverage ? ', including the average parish charge' : ''));
    if (!v.band && !v.advertBand) detail.push('Look the band up on the official band search (always right), then add it with "Update this check"');
    var all = v.bands ? Object.keys(v.bands).map(function (b) { return b + ' ' + money(v.bands[b]); }).join(' · ') : '';
    return { label: 'Council tax', value: value, detail: detail.join('; '), all: all ? 'Every band, ' + v.council + ' ' + v.year + ': ' + all : '', short: v.band ? 'Band ' + v.band : v.advertBand ? 'Advert says ' + v.advertBand + ' (unconfirmed)' : '', confirmed: !!v.band };
  }

  /* ------------------------------------------------------------------ schools (Get Information about Schools, built monthly into the app's data branch) */

  var SCHOOLS_URL = 'https://raw.githubusercontent.com/BDS2929/House-check-app-and/data/schools/';
  var CELL = { lat: 0.2, lng: 0.3 };
  function schoolCells(lat, lng, km) {
    var b = boxAround(lat, lng, km * 1000), out = {};
    for (var y = Math.floor(b.s / CELL.lat); y <= Math.floor(b.n / CELL.lat); y++)
      for (var x = Math.floor(b.w / CELL.lng); x <= Math.floor(b.e / CELL.lng); x++) out[y + '_' + x] = 1;
    return Object.keys(out);
  }
  /* Each nation's school inspectorate and school information service */
  var SCHOOL_NATION = {
    England: { inspector: 'Ofsted', inspect: function (o) { return 'https://reports.ofsted.gov.uk/provider/21/' + o.urn; }, info: function (o) { return 'https://www.compare-school-performance.service.gov.uk/school/' + o.urn; }, admissions: 'https://www.gov.uk/schools-admissions/applying-for-a-place' },
    Wales: { inspector: 'Estyn', inspect: function (o) { return 'https://www.estyn.gov.wales/inspection/search?keywords=' + enc(o.name); }, info: function () { return 'https://mylocalschool.gov.wales/'; }, admissions: 'https://www.gov.wales/school-admissions' },
    Scotland: { inspector: 'Education Scotland', inspect: function (o) { return 'https://education.gov.scot/inspection-and-review/find-an-inspection-report/?q=' + enc(o.name); }, info: function () { return 'https://education.gov.scot/parentzone/find-a-school/'; }, admissions: 'https://www.mygov.scot/school-admissions' },
    'Northern Ireland': { inspector: 'ETI', inspect: function (o) { return 'https://www.etini.gov.uk/publications?search_api_fulltext=' + enc(o.name); }, info: function () { return 'https://www.education-ni.gov.uk/services/schools-plus'; }, admissions: 'https://www.eani.org.uk/parents/admissions' }
  };

  async function schools(net, lat, lng, nation) {
    var rows = [], fields = null, got = 0, built = '';
    var cells = schoolCells(lat, lng, 5);
    for (var i = 0; i < cells.length; i++) {
      var res = await net({ url: SCHOOLS_URL + cells[i] + '.json', timeout: 40 });
      if (res.status === 404) { got++; continue; }
      var j = parseJson(res, 'Schools');
      fields = j.fields; built = j.built || built; got++;
      rows = rows.concat(j.rows || []);
    }
    if (!fields) {
      // no school in these map cells, or no schools list published yet
      var idx = await net({ url: SCHOOLS_URL + 'index.json', timeout: 30 });
      if (idx.status !== 200) throw new Error('the schools list is not available yet');
      return { built: '', primary: [], secondary: [], other: [], admissionsUrl: (SCHOOL_NATION[nation] || SCHOOL_NATION.England).admissions, inspector: (SCHOOL_NATION[nation] || SCHOOL_NATION.England).inspector };
    }
    var list = rows.map(function (r) { var o = {}; fields.forEach(function (f, k) { o[f] = r[k]; }); return o; })
      .map(function (o) { o.distanceM = Math.round(distanceM(lat, lng, o.lat, o.lng)); return o; })
      .filter(function (o) { return o.distanceM <= 5000; })
      .sort(function (a, b) { return a.distanceM - b.distanceM; });
    function links(o) {
      var n = SCHOOL_NATION[o.nation] || SCHOOL_NATION[nation] || SCHOOL_NATION.England;
      o.inspector = n.inspector;
      o.inspectUrl = n.inspect(o);
      o.infoUrl = n.info(o);
      o.ofstedUrl = o.inspectUrl;   // older saved reports
      return o;
    }
    var state = function (o) { return !o.independent && !o.special; };
    var primary = list.filter(function (o) { return /primary|infant|junior|first|all-through/i.test(o.phase) && state(o); }).slice(0, 5).map(links);
    var secondary = list.filter(function (o) { return /secondary|all-through|middle|upper|high/i.test(o.phase) && state(o); }).slice(0, 4).map(links);
    var other = list.filter(function (o) { return o.independent || (!o.phase && state(o)); }).slice(0, 4).map(links);
    var n0 = SCHOOL_NATION[nation] || SCHOOL_NATION.England;
    return { built: built, primary: primary, secondary: secondary, other: other, admissionsUrl: n0.admissions, inspector: n0.inspector };
  }

  /* ------------------------------------------------------------------ insurance: what drives the price (no quote is possible) */

  var INSURANCE_AVERAGE = { combined: 389, buildings: 310, contents: 118, period: 'July to September 2026', source: 'Insurance industry average' };
  function insuranceFactors(data) {
    var f = [], epc = data.epc && data.epc.latest, fl = data.flood || {};
    function band(x) { return x && x.band || ''; }
    var worst = [band(fl.rivers), band(fl.surface)].filter(Boolean);
    if (worst.some(function (b) { return /high|medium/i.test(b); })) f.push({ factor: 'Flood risk', effect: 'Raises the price', detail: 'Rivers and sea: ' + (band(fl.rivers) || 'not checked') + '; surface water: ' + (band(fl.surface) || 'not checked') + '.' });
    else if (worst.length) f.push({ factor: 'Flood risk', effect: 'Neutral', detail: 'Rivers and sea: ' + (band(fl.rivers) || '?') + '; surface water: ' + (band(fl.surface) || '?') + '.' });
    var age = epc && epc.ageBand || '';
    var yr = parseInt((/(\d{4})\D*$/.exec(age) || [])[1] || (/(\d{4})/.exec(age) || [])[1], 10);
    if (/2009|20[1-2]\d/.test(age) || yr >= 2009) f.push({ factor: 'Built from 2009', effect: 'Can raise the price', detail: 'Homes built from 2009 are not covered by Flood Re, the scheme that keeps flood cover affordable.' });
    if (epc && /thatch/i.test(epc.roof || '')) f.push({ factor: 'Thatched roof', effect: 'Raises the price', detail: 'Needs a specialist insurer.' });
    if (epc && /timber frame|system built|park home|cob|prefab/i.test((epc.walls || '') + ' ' + (epc.propertyType || ''))) f.push({ factor: 'Non-standard construction', effect: 'Raises the price', detail: 'Walls: ' + epc.walls + '. Some insurers and lenders treat this as non-standard.' });
    var listed = data.designations && (data.designations.here || []).some(function (d) { return /listed/i.test(d.label); });
    if (listed) f.push({ factor: 'Listed building', effect: 'Raises the price', detail: 'Rebuilding to listed standards costs more; tell the insurer.' });
    if (data.crime) f.push({ factor: 'Burglary nearby', effect: data.crime.burglary >= 24 ? 'Can raise the price' : 'Neutral', detail: data.crime.burglary + ' burglaries within 500 m in the last ' + data.crime.months + ' months.' });
    if (data.landfill && data.landfill.length && data.landfill[0].distanceM != null && data.landfill[0].distanceM < 250) f.push({ factor: 'Landfill close by', effect: 'Ask', detail: 'Historic landfill ' + data.landfill[0].distanceM + ' m away.' });
    f.push({ factor: 'Subsidence', effect: 'Ask', detail: 'Not checked by the app. Clay ground and nearby trees matter; ask the surveyor and the insurer.' });
    return { average: INSURANCE_AVERAGE, factors: f };
  }

  /* ------------------------------------------------------------------ the four nations */

  /*
   * Which open data each nation has. Where a nation has none for a check, the step says so and
   * gives the official place to look, instead of failing or showing another nation's data.
   */
  var NATIONS = {
    England: { sales: true, epc: true, designations: true, warnings: true, landfill: 'ea', crime: true },
    Wales: { sales: true, epc: true, designations: false, warnings: false, landfill: 'nrw', crime: true },
    Scotland: { sales: false, epc: false, designations: false, warnings: false, landfill: false, crime: false },
    'Northern Ireland': { sales: false, epc: false, designations: false, warnings: false, landfill: false, crime: true }
  };
  var ELSEWHERE = {
    Wales: {
      designations: ['Listed buildings and conservation areas in Wales are not in the national planning data. Check Cadw and the council.', 'https://cadw.gov.wales/advice-support/cof-cymru/search-cadw-records'],
      warnings: ['Flood warnings in Wales come from Natural Resources Wales.', 'https://naturalresources.wales/flooding/check-flood-warnings/']
    },
    Scotland: {
      sales: ['Sale prices in Scotland have no free open data per house. The check looks for past prices instead.', 'https://www.ros.gov.uk/'],
      epc: ['Scotland\'s energy certificates are not open data. Check the Scottish EPC register, or the seller\'s Home Report.', 'https://www.scottishepcregister.org.uk/'],
      designations: ['Listed buildings and conservation areas in Scotland: Historic Environment Scotland and the council.', 'https://portal.historicenvironment.scot/'],
      landfill: ['Historic landfill in Scotland: ask the council\'s environmental health team or check SEPA.', 'https://www.sepa.org.uk/environment/land/'],
      crime: ['Police Scotland does not publish street-level crime data. The Scottish Government publishes figures by council area.', 'https://www.gov.scot/collections/recorded-crime-in-scotland/'],
      warnings: ['Flood warnings in Scotland come from SEPA.', 'https://floodline.sepa.org.uk/floodupdates/']
    },
    'Northern Ireland': {
      sales: ['Northern Ireland has no free open sale price data per house. The check looks online for past prices instead.', 'https://www.finance-ni.gov.uk/topics/land-property-services-lps'],
      epc: ['Northern Ireland\'s energy certificates are not open data. Check its EPC register.', 'https://www.epbni.com/'],
      designations: ['Listed buildings and conservation areas in Northern Ireland: Department for Communities.', 'https://www.communities-ni.gov.uk/services/buildings-database'],
      flood: ['Flood maps for Northern Ireland are not open data. Check Flood Maps NI (Department for Infrastructure).', 'https://www.infrastructure-ni.gov.uk/topics/rivers-and-flooding/flood-maps-ni'],
      landfill: ['Historic landfill in Northern Ireland: ask the council or DAERA.', 'https://www.daera-ni.gov.uk/topics/waste'],
      hazards: ['Radon, ground and mining in Northern Ireland: the UKHSA radon map and the Geological Survey of Northern Ireland.', 'https://www.ukradon.org/information/ukmaps'],
      warnings: ['Flood warnings in Northern Ireland: Department for Infrastructure.', 'https://www.nidirect.gov.uk/articles/flooding'],
      counciltax: ['Northern Ireland has domestic rates instead of council tax. The official valuation search gives each house\'s capital value and an estimate of its yearly rates bill.', 'https://valuationservices.finance-ni.gov.uk/Property/Search']
    }
  };
  function nationOf(loc) { return NATIONS[loc && loc.country] ? loc.country : 'England'; }

  /* ------------------------------------------------------------------ handy links for screenshots */

  function links(postcode, lat, lng) {
    var pc = normPostcode(postcode), slug = pc.toLowerCase().replace(' ', '-');
    return {
      rightmoveSold: 'https://www.rightmove.co.uk/house-prices/' + slug + '.html',
      zoopla: 'https://www.zoopla.co.uk/for-sale/property/' + slug + '/?q=' + enc(pc),
      onthemarket: 'https://www.onthemarket.com/for-sale/property/' + slug + '/',
      epc: 'https://find-energy-certificate.service.gov.uk/find-a-certificate/search-by-postcode?postcode=' + enc(pc),
      flood: 'https://check-long-term-flood-risk.service.gov.uk/postcode',
      radon: 'https://www.ukradon.org/information/ukmaps',
      title: 'https://search-property-information.service.gov.uk/',
      councilTax: 'https://www.tax.service.gov.uk/check-council-tax-band/search',
      crime: 'https://www.police.uk/pu/your-area/',
      broadband: 'https://www.ofcom.org.uk/phones-and-broadband/coverage-and-speeds/ofcom-checker'
    };
  }

  /** A Google search for the house's advert, for the app's browser. */
  function googleSearch(address) {
    return 'https://www.google.com/search?q=' + enc('"' + address + '" for sale rightmove OR zoopla OR onthemarket');
  }

  /* ------------------------------------------------------------------ run them all */

  /**
   * input: {house: {number, name, street}, postcode}. opts: {net, readPixels, onStep(id, state, text)}.
   * Every check is tried; one that fails is reported and the others carry on.
   */
  /** Requests to busy public servers: one at a time each, and a refusal for too many requests tried again after a pause. */
  var POLITE = [/^https:\/\/environment\.data\.gov\.uk\//];
  function politeNet(net, pause) {
    var busy = {}, waiting = {};
    function hostOf(u) { for (var i = 0; i < POLITE.length; i++) if (POLITE[i].test(u)) return String(i); return null; }
    function take(h) { return new Promise(function (r) { busy[h] = busy[h] || 0; if (busy[h] < 1) { busy[h]++; r(); } else (waiting[h] = waiting[h] || []).push(r); }); }
    function give(h) { var next = (waiting[h] || []).shift(); if (next) next(); else busy[h]--; }
    return async function (o) {
      var h = hostOf(o.url || '');
      if (h == null) return net(o);
      for (var t = 0; ; t++) {
        await take(h);
        var res;
        try { res = await net(o); } finally { give(h); }
        if (!res || res.status !== 429 || t >= 3) return res;
        await pause(3000 * Math.pow(2, t));   // 3, 6 then 12 seconds
      }
    };
  }

  async function runAll(input, opts) {
    var net = opts.net, step = opts.onStep || function () {}, now = opts.now || Date.now();
    var data = { postcode: normPostcode(input.postcode), house: input.house, checkedAt: new Date(now).toISOString(), steps: {} };
    function note(id, state, text) { data.steps[id] = { state: state, text: text }; step(id, state, text); }
    async function attempt(id, startText, fn) {
      note(id, 'run', startText);
      try { return await fn(); } catch (e) { note(id, 'fail', String(e && e.message || e)); return null; }
    }
    var pause = opts.pause || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    // The environment data server (flood, noise, landfill, past floods) refuses more than a few requests at once from
    // one user: its requests queue two at a time, and a "too many requests" answer is tried again after a pause.
    net = politeNet(opts.net, pause);

    data.location = await attempt('postcode', 'Finding the postcode…', async function () {
      var loc = await lookupPostcode(net, input.postcode);
      note('postcode', 'ok', [loc.parish, loc.district].filter(Boolean).join(', ') || loc.postcode);
      return loc;
    });
    if (!data.location) return data;
    var lat = data.location.lat, lng = data.location.lng;
    var nation = data.nation = nationOf(data.location), has = NATIONS[nation];
    /** A check with no open data in this nation: say so, with the official place to look. */
    function notHere(id, what) {
      var e = (ELSEWHERE[nation] || {})[what] || ['Not available in ' + nation + '.', ''];
      note(id, 'na', e[0]);
      (data.notAvailable = data.notAvailable || []).push({ step: id, text: e[0], url: e[1] });
      return null;
    }
    data.links = links(data.postcode, lat, lng);

    // The house: a number or a name; the street is found from the official records below
    var house = data.house = Object.assign({ number: '', name: '', street: '' }, input.house);
    var addressBook = [];
    data.diag = [];
    function diag(t) { data.diag.push(String(t).slice(0, 600)); }
    function learnStreet(source) {
      if (house.street) return;
      var st = pickStreet(addressBook, house);
      if (st) { house.street = st; data.streetFrom = source; diag('street found from ' + source + ': ' + st); }
      else diag('street not found yet from ' + source + ' (' + addressBook.length + ' addresses)');
    }
    /** Addresses that contain the house number or name, to see why a match did or did not happen. */
    function withHouse(list) {
      var num = normText(house.number), name = normText(house.name).replace(/^THE /, '');
      return list.filter(function (a) {
        var t = ' ' + normText(a) + ' ';
        return (num && new RegExp('(^|[^A-Z0-9])' + num + '($|[^A-Z0-9])').test(t)) || (name && t.indexOf(name) >= 0);
      }).slice(0, 6);
    }

    // Stage 1, together: the records that also tell the street
    var early = [];
    if (!has.sales) data.sales = notHere('sales', 'sales');
    else early.push(attempt('sales', 'Sale history…', async function () {
      var subject = await landRegistry(net, [data.postcode]);
      addressBook = addressBook.concat(subject.map(saleAddress));
      learnStreet('HM Land Registry');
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
      var s = summariseSales(subject, near, house, iso(yearsAgo(10, now)));
      s.nearError = near.length ? '' : nearError;
      if (s.house.length) {
        var last = s.house[0];
        data.address = { line1: titleCase([last.saon, last.paon].filter(Boolean).join(', ') + ' ' + last.street).replace(/\s+,/g, ','), town: titleCase(last.town) };
      }
      note('sales', 'ok', (s.house.length ? s.house.length + ' sale' + (s.house.length > 1 ? 's' : '') + ' of this house, ' : 'No sale of this house found, ') +
        (s.postcode.length - s.house.length) + ' others in the postcode in 10 years, ' + (near.length ? near.length + ' nearby in 3 years' : 'nearby sales not available' + (nearError ? ' (' + nearError + ')' : '')));
      return s;
    }).then(function (v) { data.sales = v; }));

    if (opts.epcKey && !has.epc) data.epc = notHere('epc', 'epc');
    else if (opts.epcKey) {
      early.push(attempt('epc', 'Energy certificate (EPC)…', async function () {
        var e = await epcLookup(net, opts.epcKey, data.postcode, house);
        if (e.addresses) { addressBook = addressBook.concat(e.addresses); learnStreet('EPC register'); }
        diag('EPC: ' + e.count + ' certificates in the postcode; matched: ' + (e.latest ? e.latest.address : 'none') + '; features read: ' + (e.latest && e.latest.features ? e.latest.features.length : 0) + '; insulation parts: ' + (e.latest && e.latest.insulation ? e.latest.insulation.length : 0) + '; improvements: ' + (e.latest && e.latest.recommendations ? e.latest.recommendations.length : 0) +
          (e.latest && e.latest.certSample && !(e.latest.features || []).length ? '; certificate answer starts: ' + e.latest.certSample.slice(0, 300) : ''));
        // the official register: the certificate itself, or the postcode's list when its number is unknown
        e.registerUrl = 'https://find-energy-certificate.service.gov.uk/find-a-certificate/search-by-postcode?postcode=' + enc(data.postcode);
        if (e.latest) e.latest.registerUrl = e.latest.url || e.registerUrl;
        if (e.raw) note('epc', 'fail', 'answer not understood');
        else note('epc', 'ok', e.latest ? 'Rated ' + (e.latest.band || '?') + (e.latest.score != null ? ' (' + e.latest.score + ')' : '') + (e.latest.date ? ', ' + e.latest.date.slice(0, 4) : '') + (e.latest.floorArea ? ', ' + e.latest.floorArea + ' m²' : '') + (e.latest.features && e.latest.features.length ? ', ' + e.latest.features.length + ' parts rated' : '') + (e.latest.insulation && e.latest.insulation.length ? ', insulation read' : '') + (e.latest.recommendations ? ', ' + e.latest.recommendations.length + ' improvement' + (e.latest.recommendations.length === 1 ? '' : 's') + ' recommended' : '') : 'No certificate matched this house (' + e.count + ' in the postcode)');
        return e;
      }).then(function (v) { data.epc = v; }));
    }

    if (opts.broadbandKey) {
      early.push(attempt('broadband', 'Broadband speeds…', async function () {
        var entries = await ofcom(net, 'broadband', opts.broadbandKey, data.postcode);
        addressBook = addressBook.concat(entries.map(function (e) { return lowerKeys(e).addressshortdescription || ''; }));
        learnStreet('Ofcom');
        var b = broadbandSummary(entries, house);
        note('broadband', 'ok', b.house ? b.tier + ', up to ' + b.house.down + ' Mbit/s download' : entries.length ? 'Up to ' + b.postcodeBest + ' Mbit/s in the postcode (house not matched)' : 'No data for this postcode');
        return b;
      }).then(function (v) { data.broadband = v; }));
    }
    if (opts.mobileKey) {
      early.push(attempt('mobile', '4G and 5G coverage…', async function () {
        var m = mobileSummary(await ofcom(net, 'mobile', opts.mobileKey, data.postcode), house);
        if (!m) { note('mobile', 'ok', 'No data for this postcode'); return null; }
        if (m.version === 2) { note('mobile', 'ok', (m.matched ? 'At the house: ' : 'In the postcode: ') + m.headline); return m; }
        var good5 = Object.keys(m.operators).filter(function (o) { return /Likely/.test(m.operators[o]['5G outdoor'] || ''); });
        var good4 = Object.keys(m.operators).filter(function (o) { return /Likely/.test(m.operators[o]['4G indoor'] || m.operators[o]['Data indoor'] || ''); });
        note('mobile', 'ok', '4G indoors: ' + (good4.join(', ') || 'none likely') + '; 5G outdoors: ' + (good5.join(', ') || 'none likely'));
        return m;
      }).then(function (v) { data.mobile = v; }));
    }

    await Promise.all(early);

    if (!data.address && (house.street || house.name)) {
      data.address = { line1: [house.name, [house.number, house.street].filter(Boolean).join(' ')].filter(Boolean).join(', '), town: data.location.town || data.location.parish || data.location.district || '' };
    }

    // Stage 2: the house placed on the map (there is no web search for the advert: the buyer gives its link)
    var advertDone = Promise.resolve();

    // the house's exact position from its full address, when a Google Maps key is set; else the postcode's centre
    data.position = { source: 'postcode', lat: lat, lng: lng };
    if (opts.googleKey) {
      await attempt('position', 'Finding the house on the map…', async function () {
        var addr = data.address && data.address.line1 ? [data.address.line1, data.address.town, data.postcode].filter(Boolean).join(', ') : [house.name, [house.number, house.street].filter(Boolean).join(' '), data.postcode].filter(Boolean).join(', ');
        var g = await geocodeHouse(net, opts.googleKey, addr, data.postcode, { lat: lat, lng: lng });
        diag('Position: ' + JSON.stringify(g).slice(0, 300));
        if (!g.used) { note('position', 'ok', 'Postcode centre used: ' + g.why); data.position.why = g.why; return g; }
        data.location.postcodeLat = lat; data.location.postcodeLng = lng;
        lat = data.location.lat = g.lat; lng = data.location.lng = g.lng;
        data.position = { source: 'address', lat: lat, lng: lng, found: g.found, movedM: g.movedM };
        note('position', 'ok', 'Exact address found' + (g.movedM != null ? ', ' + g.movedM + ' m from the postcode centre' : ''));
        return g;
      });
    } else data.position.why = 'no Google Maps key';

    // Stage 3, together: every check by the house's position
    var area = [];
    area.push(attempt('planning', 'Planning applications…', async function () {
      // Searched by the postcode's coordinates: PlanIt does not know new postcodes (new-build estates)
      var where = { lat: lat.toFixed(6), lng: lng.toFixed(6) };
      var near = await planitSearch(net, Object.assign({ krad: '0.35', pg_sz: '100', compress: '1' }, where), 6, pause);
      var g = groupPlanning(near.apps, house, data.postcode);
      diag('PlanIt: ' + near.apps.length + ' applications within 350 m; matched to the house: ' + g.house.length + '; addresses with the house number/name: ' +
        (withHouse(near.apps.map(function (a) { return a.address + ' [' + (a.postcode || 'no postcode') + ']'; })).join(' | ') || 'none'));
      // this house: its whole history; the rest of the postcode: the last 5 years
      var since = iso(yearsAgo(5, now));
      g.postcodeAll = g.postcode.length;
      g.postcode = g.postcode.filter(function (a) { return (a.received || '') >= since; });
      g.postcodeSince = since;
      // larger developments: the last 7 years only
      var majorSince = iso(yearsAgo(7, now));
      // homes built as an estate: the estate's own permission (any age, close by) is where conditions on the houses are set
      g.estate = g.nearby.filter(function (a) { return isMajor(a) && /dwelling|homes|houses|residential|units/i.test(a.description) && (a.distanceM == null || a.distanceM <= 350); })
        .sort(function (a, b) { return (a.distanceM || 0) - (b.distanceM || 0); }).slice(0, 5);
      var nearMajor = g.nearby.filter(isMajor).filter(function (a) { return (a.received || a.decided || '') >= majorSince; });
      delete g.nearby;
      await pause(800);
      var seenRefs = {};
      g.house.concat(g.postcode).forEach(function (a) { seenRefs[a.ref] = 1; });
      try {
        var big = await planitSearch(net, Object.assign({ krad: '2', start_date: majorSince, pg_sz: '100', compress: '1' }, where), 5, pause);
        // larger schemes: within 2 km in the last 7 years
        g.major = nearMajor.concat(big.apps.filter(isMajor).filter(function (a) { return (a.received || a.decided || '') >= majorSince; })).filter(function (a) { if (seenRefs[a.ref]) return false; seenRefs[a.ref] = 1; return true; })
          .sort(function (a, b) { return (a.distanceM || 0) - (b.distanceM || 0); }).slice(0, 30);
        g.majorChecked = big.apps.length;
      } catch (e) { g.major = nearMajor.slice(0, 30); g.majorError = String(e.message || e); }
      g.majorSince = majorSince;
      g.council = (near.apps[0] && near.apps[0].council) || '';
      g.register = registerOf(near.apps);
      note('planning', 'ok', g.house.length + ' for this house, ' + g.postcode.length + ' elsewhere in the postcode since ' + since.slice(0, 4) + ', ' + (g.major || []).length + ' larger developments');
      return g;
    }).then(function (v) { data.planning = v; }));

    if (!has.designations) data.designations = notHere('designations', 'designations');
    else area.push(attempt('designations', 'Conservation area, listed buildings, green belt…', async function () {
      var d = await designations(net, lat, lng);
      note('designations', 'ok', d.here.length ? d.here.map(function (x) { return x.label; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(', ') : 'None at the house; ' + d.near.length + ' within 250 m');
      return d;
    }).then(function (v) { data.designations = v; }));

    var fsrc = floodSources(nation);
    if (!fsrc) data.flood = notHere('flood', 'flood');
    else area.push(attempt('flood', 'Flood risk (' + fsrc.rivers.by + ')…', async function () {
      var f = { rivers: null, surface: null, areas: [], by: fsrc.rivers.by, nation: nation };
      var errs = [];
      try { f.rivers = await floodSource(net, fsrc.rivers, lat, lng, opts.readPixels); } catch (e) { errs.push(String(e.message || e)); }
      try { f.surface = await floodSource(net, fsrc.surface, lat, lng, opts.readPixels); } catch (e) { errs.push(String(e.message || e)); }
      if (has.warnings) { try { f.areas = await floodWarningAreas(net, lat, lng); } catch (e) { errs.push(String(e.message || e)); } }
      else { var w = (ELSEWHERE[nation] || {}).warnings; if (w) f.warningsLink = { text: w[0], url: w[1] }; }
      if (!f.rivers && !f.surface) throw new Error(errs.join('; ') || 'no answer');
      f.errors = errs;
      // floods recorded within 250 m (England); elsewhere, where to look
      if (nation === 'England') { try { f.pastFlood = await pastFloods(net, lat, lng); } catch (e) { f.pastFlood = null; diag('Past floods: ' + (e.message || e)); } }
      else f.pastFloodNote = nation === 'Wales' ? 'Recorded flood extents in Wales: Natural Resources Wales flood maps.' : 'Past flooding in Scotland: SEPA flood maps.';
      note('flood', 'ok', 'Rivers and sea: ' + (f.rivers ? f.rivers.band : 'not checked (map service busy)') + '; surface water: ' + (f.surface ? f.surface.band : 'not checked (map service busy)') +
        (f.pastFlood ? '; ' + (f.pastFlood.count ? f.pastFlood.count + ' past flood' + (f.pastFlood.count > 1 ? 's' : '') + ' within 250 m' : 'no past floods within 250 m') : ''));
      return f;
    }).then(function (v) { data.flood = v; }));

    if (!has.landfill) data.landfill = notHere('landfill', 'landfill');
    else area.push(attempt('landfill', 'Historic landfill within 1 km…', async function () {
      var l = has.landfill === 'nrw' ? await landfillWales(net, lat, lng) : await landfill(net, lat, lng);
      note('landfill', 'ok', l.length ? l.length + ' site' + (l.length > 1 ? 's' : '') + ', nearest ' + (l[0].distanceM != null ? l[0].distanceM + ' m' : 'nearby') : 'None found within 1 km');
      return l;
    }).then(function (v) { data.landfill = v; }));

    // ground hazards (Great Britain) and past flooding (England)
    if (nation === 'Northern Ireland') data.hazards = notHere('hazards', 'hazards');
    else area.push(attempt('hazards', 'Radon, clay subsidence and coal mining…', async function () {
      var hz = { errors: [] };
      async function one(key, fn) { try { hz[key] = await fn(net, lat, lng); } catch (e) { hz[key] = null; hz.errors.push(key + ': ' + (e.message || e)); } }
      await one('radon', radonAt); await one('clay', clayAt); await one('coal', coalAt);
      if (hz.coal) diag('Coal mining map: answered by route ' + (['reporting areas service', 'planning constraints service', 'WMS'][hz.coal.route] || '?'));
      else if (nation !== 'Northern Ireland') hz.coalNote = { text: 'Not checked: the Mining Remediation Authority\'s map service did not answer. Check the house on its free map viewer.', url: 'https://datamine-cauk.hub.arcgis.com/' };
      if (!hz.radon && !hz.clay && !hz.coal) throw new Error(hz.errors.join('; ') || 'no answer');
      if (hz.errors.length) diag('Ground hazards: ' + hz.errors.join('; '));
      note('hazards', 'ok', [hz.radon ? 'radon band ' + hz.radon.band + ' of 6' : '', hz.clay ? 'clay ' + hz.clay.class.toLowerCase() : '', hz.coal ? (hz.coal.reporting ? 'coal mining area' : 'outside the coalfield') : ''].filter(Boolean).join(', '));
      return hz;
    }).then(function (v) { data.hazards = v; }));

    if (!has.crime) data.crime = notHere('crime', 'crime');
    else area.push(attempt('crime', 'Crime in the last 12 months…', async function () {
      var c = await crime(net, lat, lng, pause);
      if (nation === 'England' || nation === 'Wales') {
        try {
          // few people within 500 m (villages, the countryside): the rate is taken over 1.5 km instead
          var people = await residentsWithin(net, lat, lng, c.radiusM), wider = null;
          if (!people || people.people < 500) {
            var far = await residentsWithin(net, lat, lng, 1500);
            if (far && far.people > (people ? people.people : 0)) {
              wider = await crimeCount(net, lat, lng, pause, far.radiusM, (c.perMonth || []).map(function (m) { return m.month; }));
              if (wider) people = far;
            }
          }
          c.rate = crimeRateOf(c, people, await crimeRates(net), data.location, wider);
          if (c.rate) diag('Crime rate: ' + JSON.stringify(c.rate));
        } catch (e) { diag('Crime rate: ' + (e.message || e)); }
      }
      note('crime', 'ok', c.total + ' crimes within 500 m in ' + c.months + ' months; ' + c.burglary + ' burglaries' +
        (c.rate && c.rate.local != null ? '; ' + c.rate.local + ' per 1,000 residents a year, ' + c.rate.rating : ''));
      return c;
    }).then(function (v) { data.crime = v; }));

    area.push(attempt('schools', 'Schools nearby…', async function () {
      var sc = await schools(net, lat, lng, nation);
      note('schools', 'ok', sc.primary.length + ' primary and ' + sc.secondary.length + ' secondary schools within 5 km' + (sc.primary[0] ? '; nearest primary ' + sc.primary[0].distanceM + ' m' : ''));
      return sc;
    }).then(function (v) { data.schools = v; }));

    // OpenStreetMap: one request for shops, stations and parks; the three results are then worked out side by side
    var osm = null;
    var osmOnce = function () { return osm || (osm = osmArea(net, lat, lng, pause)); };
    area.push(attempt('amenities', 'Shops, GP and cafés nearby…', async function () {
      var am = await amenitiesAt(net, lat, lng, await osmOnce());
      note('amenities', 'ok', am.walkable + ' of ' + am.items.length + ' everyday amenities within a 10-minute walk');
      return am;
    }).then(function (v) { data.amenities = v; }));
    area.push(attempt('transport', 'Stations and bus stops nearby…', async function () {
      var tr = await transportAt(net, lat, lng, await osmOnce()), l = transportLines(tr);
      note('transport', 'ok', l.head);
      return tr;
    }).then(function (v) { data.transport = v; }));
    area.push(attempt('green', 'Parks and green space nearby…', async function () {
      var g = await greenAt(net, lat, lng, await osmOnce());
      note('green', 'ok', greenLines(g).head);
      return g;
    }).then(function (v) { data.green = v; }));

    if (nation === 'England') area.push(attempt('noise', 'Road, rail and aircraft noise…', async function () {
      var n = await noiseAt(net, lat, lng);
      note('noise', 'ok', noiseLines(n).head);
      return n;
    }).then(function (v) { data.noise = v; }));

    area.push(attempt('neighbourhood', 'The neighbourhood: deprivation and Census…', async function () {
      var nb = await nhoodAt(net, nhoodCode(data.location, nation));
      if (!nb) { note('neighbourhood', 'ok', 'No neighbourhood figures for this postcode'); return null; }
      var nl = nhoodLines(nb);
      note('neighbourhood', 'ok', nl.head || nl.rows.map(function (r) { return r[1]; }).join('; '));
      return nb;
    }).then(function (v) { data.neighbourhood = v; }));

    if (nation === 'Northern Ireland') data.councilTax = notHere('counciltax', 'counciltax');
    else area.push(advertDone.then(function () { return attempt('counciltax', 'Council tax for this council…', async function () {
      var t = await councilTaxTable(net, nation, data.location.districtCode, data.location.district);
      if (!t) { note('counciltax', 'ok', 'No figures for ' + (data.location.district || 'this council') + ' yet: check the band and the council\'s charges by hand'); return null; }
      var v = councilTaxView(data, input);
      note('counciltax', 'ok', councilTaxNote(t, v));
      return t;
    }); }).then(function (v) { data.councilTax = v; }));

    await Promise.all(area.concat([advertDone]));

    data.insurance = insuranceFactors(data);

    return data;
  }

  var api = {
    normPostcode: normPostcode, normText: normText, matchesHouse: matchesHouse, distanceM: distanceM, boxAround: boxAround,
    circleWkt: circleWkt, polygonDistance: polygonDistance, analyseFloodPixels: analyseFloodPixels,
    sparqlSales: sparqlSales, parseSales: parseSales, saleAddress: saleAddress, summariseSales: summariseSales, median: median,
    cleanApp: cleanApp, planitSearch: planitSearch, groupPlanning: groupPlanning, planitUrl: planitUrl, cleanEntity: cleanEntity, LABELS: LABELS,
    bandFrom: bandFrom, parseFloodInfo: parseFloodInfo, parseLandfill: parseLandfill, wmsUrl: wmsUrl, EA: EA,
    licences: licences, pounds: pounds, councilTaxTable: councilTaxTable, councilTaxView: councilTaxView, councilTaxNote: councilTaxNote, councilTaxLines: councilTaxLines, bandFromText: bandFromText, bandsFromText: bandsFromText,
    links: links, runAll: runAll, lookupPostcode: lookupPostcode, UA_NOTE: UA_NOTE, titleCase: titleCase, isMajor: isMajor,
    epcRecords: epcRecords, cleanEpc: cleanEpc, epcLookup: epcLookup, bandOf: bandOf, epcBreakdown: epcBreakdown, ratingWord: ratingWord,
    googleSearch: googleSearch, registerOf: registerOf,
    parseHouse: parseHouse, geocodeHouse: geocodeHouse, floorsText: floorsText, completeEpc: completeEpc, pdSignals: pdSignals, crimeClass: crimeClass, edgeDistance: edgeDistance, amenitiesAt: amenitiesAt, osmArea: osmArea, politeNet: politeNet, amenityLines: amenityLines, transportAt: transportAt, transportLines: transportLines, greenAt: greenAt, greenLines: greenLines, noiseAt: noiseAt, noiseValue: noiseValue, noiseLines: noiseLines, nhoodAt: nhoodAt, nhoodShard: nhoodShard, nhoodLines: nhoodLines, crimeRateOf: crimeRateOf, crimeRateLines: crimeRateLines, residentsWithin: residentsWithin, radonAt: radonAt, clayAt: clayAt, coalAt: coalAt, pastFloods: pastFloods, streetFrom: streetFrom, pickStreet: pickStreet, broadbandSummary: broadbandSummary, mobileSummary: mobileSummary, mobileScores: mobileScores,
    polygonAround: polygonAround, crime: crime, schools: schools, schoolCells: schoolCells, insuranceFactors: insuranceFactors, INSURANCE_AVERAGE: INSURANCE_AVERAGE,
    NATIONS: NATIONS, ELSEWHERE: ELSEWHERE, nationOf: nationOf, floodSources: floodSources, NRW: NRW, SEPA: SEPA, mapUrl: mapUrl, landfillWales: landfillWales, floodSource: floodSource,
    merc: merc, siteOutline: siteOutline, staticPixel: staticPixel, tileBox: tileBox, staticBox: staticBox, unmerc: unmerc, wmsBox: wmsBox, legendUrl: legendUrl
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Checks = api;
})(typeof window !== 'undefined' ? window : this);
