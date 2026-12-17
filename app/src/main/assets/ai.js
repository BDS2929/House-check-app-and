/*
 * The AI step: everything the checks found, plus the screenshots, goes to the AI with the
 * assessment method (a structured pre-offer desk assessment). The AI answers by
 * filling in a fixed report form, so the app always gets the same structure back.
 * Two providers: Google Gemini (free tier, for testing and the free version) and Claude
 * (paid, for the paid version). Both get the same method, data, screenshots and form.
 */
(function (root) {
  /* The shared checks code (council tax): a global in the app, a module in the tests */
  var Checks = root && root.Checks ? root.Checks : (typeof require === 'function' ? require('./checks.js') : null);
  'use strict';

  var MODELS = [
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', note: 'Recommended: thorough and quick' },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: 'Most careful, costs more' },
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: 'Cheapest, less detail' }
  ];
  var DEFAULT_MODEL = MODELS[0].id;

  var GEMINI_MODELS = [
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', note: 'Recommended: free tier, reads screenshots well' },
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', note: 'Free tier, quicker, less detail' }
  ];
  var DEFAULT_GEMINI = GEMINI_MODELS[0].id;

  var OPENAI_MODELS = [
    { id: 'gpt-6-luna', name: 'GPT-6 Luna', note: 'Recommended: about 1p a report, reads screenshots' },
    { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', note: 'More thorough, about 15p a report' }
  ];
  var DEFAULT_OPENAI = OPENAI_MODELS[0].id;
  var PROVIDERS = { gemini: 'Google Gemini (free)', openai: 'ChatGPT (OpenAI, paid)', claude: 'Claude (paid)' };

  var SECTIONS = [
    'Listing and sale history',
    'Layout and floor plan',
    'Energy and construction',
    'Planning: this house',
    'Planning: postcode and larger schemes',
    'Restrictions on changes',
    'Flood risk',
    'Ground and environment',
    'Designations',
    'Crime',
    'Schools',
    'Broadband and mobile',
    'Running costs and insurance',
    'Market evidence'
  ];

  var SYSTEM = [
    'You are a careful UK property analyst writing a pre-offer desk assessment of one house for a home buyer anywhere in the UK.',
    'The data says which nation the house is in. Use that nation\'s rules and words: England (stamp duty, Ofsted, council tax bands A to H); Wales (Land Transaction Tax, Estyn, council tax bands A to I); Scotland (offers over and closing dates, the seller\'s Home Report with its survey and EPC, missives, LBTT, Education Scotland, council tax bands A to H); Northern Ireland (domestic rates on the capital value instead of council tax, ETI, LPS). Where the data says a check is not available in that nation, say where to check instead; never apply another nation\'s data or rules.',
    'The buyer is intelligent but not a surveyor or lawyer. Write in British English, plain words, short sentences. No jargon without a few words of explanation.',
    '',
    'WHAT YOU RECEIVE',
    '- Public data the app collected from official records: recorded sale prices, the energy certificate (rating, the rated parts of the house, insulation, running costs, recommended improvements), council planning applications, designations, flood risk maps (rivers and sea; surface water), flood warning areas, historic landfill sites, street crime, schools with their inspection grades, broadband and mobile coverage, and the council\'s council tax for each band.',
    '- An online search for the advert and the council tax band, and anything taken from the advert itself (photos, floor plan, price, description).',
    '- Screenshots the buyer added, if any.',
    '- The buyer gave only the house number (or name) and the postcode. Do not assume anything about the buyer, their budget or what they want.',
    '',
    'METHOD',
    '1. Identify the house. Confirm the address, type, bedrooms, bathrooms, tenure, council tax band, EPC rating and floor area from the data, the advert and any screenshots. If the advert seems to show a different house from the address, say so first.',
    '2. Listing and sale history. From the advert, the online search and the public sale records: asking price and qualifier, date first listed, reductions, relistings, agent, every past sale with date and price. Market signals (time on market, reductions, fallen-through sale, change of agent).',
    '3. Layout and floor plan. Make a room table from the floor plan (room, dimensions, area in m2 you calculate). Check bedroom sizes against the nationally described space standard: single at least 7.5 m2 and 2.15 m wide; double at least 11.5 m2 (main double at least 2.75 m wide, others 2.55 m). Say plainly if the listing overstates bedrooms. Reconcile the floor plan total with the EPC floor area; floor plan totals often include garages and stores. A garage under about 2.6 m inside width is storage, not parking. Comment on practicality, storage, utility, downstairs WC, home office, flow and light, and orientation where the compass or photos show it.',
    '4. Energy and construction. From the EPC breakdown: for each rated part (walls, roof, floor, windows, heating, controls, hot water, lighting) say what it is and whether it is good or bad, and what that means in practice (for example "cavity walls insulated: good"; "solid floor, no insulation: cold floors, hard to improve"). Name the weakest parts first. Then the insulation: walls, loft or roof (with the depth when given), floor and glazing, each insulated or not, and the heating demand each missing insulation adds. Then every improvement the EPC recommends, in its order, with the cost, the yearly saving and the rating it would reach. Give the running costs. EPC entries marked "assumed" were not inspected. Estimate the build period and construction type, and flag anything non-standard for lending and insurance. For LPG or oil, ask whether the tank is owned or leased and for a year of bills. Note what a heat pump or solar panels would involve if relevant.',
    '5. Planning at the house. List every application for this house (from the data and any screenshots): reference, what it was, decision and date. Explain what each means: extensions approved (built or not?), refusals and why, conditions (for example removal of permitted development rights; that does not remove Part 14 rights for solar panels and heat pumps by itself), certificates of lawful use, enforcement, trees. Plot numbers in old permissions often differ from house numbers; say if a record may belong to another house. Say "needs planning permission", not "prohibited".',
    '6. Planning in the postcode (last 5 years) and larger schemes. What neighbours in the same postcode have done recently, which shows what the council allows. Larger schemes nearby and within 2 km: what, where, status, and the likely effect on traffic, schools and views. For a new-build estate, the estate\'s own permission (often a larger scheme close by) is where conditions on the houses are set. PlanIt can miss older records and building control records: say so if the house\'s own history looks thin.',
    '6b. Restrictions on changes. List every restriction the data or screenshots show, or strongly suggest, on extending or altering the house, fences, walls, hedges, outbuildings, windows, roofs, solar panels and trees: Article 4 directions, conservation area, listed building, tree preservation orders, permitted development rights removed by a planning condition, open-plan front gardens, conditions in the estate\'s permission, refusals that show what the council will not accept, and covenants mentioned in the advert. Put each one in the restrictions list with its source, even if it is only suspected (then say what to check). If none were found, say so and say what the solicitor should check.',
    '7. Flood risk. Use the public flood maps in the data, not commercial postcode ratings. Report rivers and sea and surface water separately: the band at the house, and how close the nearest mapped flood area is. Flood Zone 1 homes can still suffer surface water or sewer flooding and flooded access roads; say whether the surroundings suggest that. Mention flood warning areas nearby. Note that homes built from 2009 are not covered by Flood Re, so insurance can cost more.',
    '8. Ground and environment. Historic landfill within 1 km (distance and what it means; under about 250 m is worth asking the environmental search about). Past land use clues (quarries, gravel pits, industry, farms). Radon and ground stability are not checked by the app: say which checks the solicitor\'s searches and the surveyor should cover. Main roads, railways, airfields, pylons, sewage works or farms if the data or screenshots show them.',
    '9. Designations. Conservation area, listed building, Article 4 direction, tree preservation orders, green belt, National Landscape, and what each means for alterations, solar panels, windows and trees. If none apply, say so in one line. An empty result does not prove there are none; coverage varies by council.',
    '10. Crime. From the public crime data: the total within 500 m over the months given, the main types, burglary and vehicle crime, and whether crimes cluster on particular streets. Facts only; do not call an area safe or unsafe.',
    '11. Schools. The nearest primary and secondary schools with distance, type, ages and Ofsted grade and date. Catchment areas are set by the council and change each year: say that the council\'s admissions team or the school\'s last allocation distance must be checked.',
    '12. Broadband and mobile. The predicted best broadband (download and upload) at the house or in the postcode, and indoor 4G and outdoor 5G by network.',
    '13. Running costs and insurance. Council tax band and the yearly charge (the data gives the council\'s charge for each band; say where the band came from and that it should be confirmed on the official band search), EPC running costs, heating fuel. Insurance: no quote is possible; give the national average from the data and the factors for this house that push the price up or down.',
    '14. Market evidence. Facts only, no valuation and no price estimate: this house\'s past sales, sales in the postcode, nearby sales of the same type in the last 3 years (count, median, range), the asking price and any reductions. Do not give a value, a range or an opinion on whether the price is fair.',
    '',
    'RULES',
    '- Only state facts that the data or screenshots show, and say where each comes from in plain words (for example "public sale records", "the EPC", "planning application 22/01903/F", "public flood maps", "the advert", "your screenshot"). Never name a website, data provider, service, API or AI model: call them public data or public records. If something was not checked or is unclear, say so and put it in still_needed. Never invent prices, dates, references or room sizes.',
    '- Separate fact from your judgement ("This suggests…").',
    '- Pros and cons come first and matter most: the 3 to 8 most important points each way, specific to this house, each with the evidence and why it matters. Rank them, most important first. Rate each con High, Medium or Low.',
    '- Section ratings: Good, Watch, Concern, or Not checked (when there was no data for it).',
    '- Questions: specific questions for the estate agent or seller, for the solicitor (searches, title, planning compliance, building control sign-off, covenants, management charges) and for the surveyor.',
    '- still_needed: only what the app could not get. Each item says what to get, why it matters, and the exact phone steps. Do not ask for anything the data already has (for example the EPC breakdown or the flood map when they are in the data).',
    '- Never give a valuation, a price estimate or an indicative range.',
    '- Money: £ with thousands separators. Dates: day month year.',
    '- Fill in the report form completely by calling submit_report once.'
  ].join('\n');

  var STR = { type: 'string' };
  var REPORT_TOOL = {
    name: 'submit_report',
    description: 'Submit the finished pre-offer assessment of the house.',
    input_schema: {
      type: 'object',
      properties: {
        headline: { type: 'string', description: 'One sentence: the overall view of this house.' },
        verdict: { type: 'string', enum: ['Looks good', 'Worth pursuing with checks', 'Proceed with caution', 'Serious concerns', 'Not enough information'] },
        confidence: { type: 'string', enum: ['High', 'Medium', 'Low'], description: 'How complete the evidence was.' },
        identified_as: { type: 'string', description: 'The address as identified, and whether the screenshots match it.' },
        pros: { type: 'array', items: { type: 'object', properties: { title: STR, detail: STR, source: STR }, required: ['title', 'detail'] } },
        cons: { type: 'array', items: { type: 'object', properties: { title: STR, detail: STR, severity: { type: 'string', enum: ['High', 'Medium', 'Low'] }, source: STR }, required: ['title', 'detail', 'severity'] } },
        key_facts: { type: 'array', description: 'Asking price, last sold, type, bedrooms, bathrooms, floor area, EPC, council tax, tenure, heating, flood risk, designations.', items: { type: 'object', properties: { label: STR, value: STR, source: STR }, required: ['label', 'value'] } },
        price_history: { type: 'array', description: 'Listing events and sales in date order, oldest first.', items: { type: 'object', properties: { date: STR, event: STR, price: STR, source: STR }, required: ['date', 'event'] } },
        rooms: { type: 'array', description: 'Room table from the floor plan; empty if no floor plan.', items: { type: 'object', properties: { room: STR, size: STR, area_m2: { type: ['number', 'null'] }, note: STR }, required: ['room'] } },
        restrictions: { type: 'array', description: 'Every restriction on changes to the house or garden, found or suspected.', items: { type: 'object', properties: { restriction: STR, detail: STR, source: STR, certainty: { type: 'string', enum: ['Confirmed', 'Likely', 'To check'] } }, required: ['restriction', 'detail', 'certainty'] } },
        sections: { type: 'array', items: { type: 'object', properties: { title: { type: 'string', enum: SECTIONS }, rating: { type: 'string', enum: ['Good', 'Watch', 'Concern', 'Not checked'] }, summary: STR, findings: { type: 'array', items: { type: 'object', properties: { text: STR, source: STR }, required: ['text'] } } }, required: ['title', 'rating', 'summary'] } },
        questions: { type: 'object', properties: { agent: { type: 'array', items: STR }, solicitor: { type: 'array', items: STR }, surveyor: { type: 'array', items: STR } } },
        still_needed: { type: 'array', items: { type: 'object', properties: { item: STR, why: STR, how: STR }, required: ['item', 'how'] } }
      },
      required: ['headline', 'verdict', 'confidence', 'pros', 'cons', 'key_facts', 'sections', 'restrictions', 'questions', 'still_needed']
    }
  };

  /* ------------------------------------------------------------------ the data as compact text */

  function money(n) { return n == null || isNaN(n) ? '?' : '£' + Math.round(n).toLocaleString('en-GB'); }
  function cut(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function line(parts) { return parts.map(function (p) { return p == null || p === '' ? '-' : p; }).join(' | '); }

  function compactData(data, input) {
    var out = [], h = input.house || {};
    out.push('HOUSE: ' + [h.name, h.number, h.street].filter(Boolean).join(', ') + ' – postcode ' + (data.postcode || input.postcode) + (data.address ? ' (address in the sale records: ' + data.address.line1 + ', ' + data.address.town + ')' : ''));
    if (data.location) {
      var l = data.location;
      out.push('LOCATION: ' + [l.parish && 'parish ' + l.parish, l.ward && 'ward ' + l.ward, l.district, l.county, l.region].filter(Boolean).join(', ') + ' (' + l.lat.toFixed(5) + ', ' + l.lng.toFixed(5) + ')');
    }
    var ad = data.advert;
    if (ad) {
      if (ad.listings && ad.listings.length) {
        out.push('ADVERTS FOUND ONLINE (prices and status come from search results, so confirm them on the advert):');
        ad.listings.forEach(function (l) {
          out.push('- ' + [l.site, l.price ? money(l.price) : '', l.priceText, l.status, l.agent && 'agent ' + l.agent, l.listed && 'listed ' + l.listed, l.bedrooms && l.bedrooms + ' bedrooms', l.propertyType, l.summary].filter(Boolean).join(' · ') + (l.url ? ' – ' + l.url : ''));
        });
      } else out.push('ADVERT SEARCH: no advert found online for this house.' + (ad.notes ? ' ' + ad.notes : ''));
    }
    var adv = input.advert;
    if (adv) {
      out.push('ADVERT OPENED BY THE BUYER (' + adv.site + ', ' + adv.url + '): price ' + (adv.price || 'not shown') + '. The house photo, ' + (adv.photos || 0) + ' advert photos and ' + (adv.plans || 0) + ' floor plan(s) from it are attached.');
      if (adv.text) out.push('ADVERT TEXT (from the agent): ' + cut(adv.text, 6000));
    }
    if (ad && ad.sales && ad.sales.length) {
      out.push('PAST SALE PRICES FOUND ONLINE (no official open price data in ' + (data.nation || 'this nation') + '; confirm them): ' + ad.sales.map(function (x) { return x.date + ' ' + money(x.price) + ' (' + x.source + ')'; }).join('; '));
    }
    if (data.location && Checks) {
      var ctv = Checks.councilTaxView(data, input || {}), ctl = Checks.councilTaxLines(ctv);
      out.push((ctl.label === 'Rates' ? 'RATES (Northern Ireland)' : 'COUNCIL TAX') + ': ' + ctl.value + '. ' + ctl.detail + '.' + (ctl.all ? ' ' + ctl.all + '.' : ''));
    }
    out.push('NATION: ' + (data.nation || 'England'));
    (data.notAvailable || []).forEach(function (x) { out.push('NOT AVAILABLE IN ' + String(data.nation).toUpperCase() + ' (' + x.step + '): ' + x.text + (x.url ? ' Check: ' + x.url : '')); });
    out.push('CHECKED ON: ' + (data.checkedAt || '').slice(0, 10));

    var s = data.sales;
    out.push('');
    if (s) {
      out.push('SALES OF THIS HOUSE (public records): ' + (s.house.length ? '' : 'none matched the house number/name in this postcode'));
      s.house.forEach(function (x) { out.push(line([x.date, money(x.price), x.type, x.tenure, x.newBuild ? 'new build' : '', x.standard ? '' : 'additional price paid (not a standard sale)', require_addr(x)])); });
      out.push('ALL SALES IN THE POSTCODE (newest first, date | price | type | tenure | address):');
      s.postcode.slice(0, 60).forEach(function (x) { out.push(line([x.date, money(x.price), x.type, x.tenure, require_addr(x)])); });
      out.push('NEARBY SALES IN THE LAST 3 YEARS within about 1 km, by type (count, median, lowest, highest):' + (s.nearError ? ' not available (' + s.nearError + ')' : ''));
      s.byType.forEach(function (t) { out.push(line([t.type, t.count, money(t.median), money(t.min), money(t.max)])); });
      out.push('NEARBY SALES LIST (newest first, date | price | type | postcode | address):');
      s.nearby.filter(function (x) { return x.standard; }).slice(0, 90).forEach(function (x) { out.push(line([x.date, money(x.price), x.type, x.postcode, [x.saon, x.paon, x.street].filter(Boolean).join(' ')])); });
    } else out.push('SALES: not available (check failed)');

    var p = data.planning;
    out.push('');
    if (p) {
      var row = function (a) { return line([a.ref, a.received, a.type + (a.sourceType ? ' (' + a.sourceType + ')' : ''), [a.state, a.decision].filter(Boolean).join(' / '), a.decided && 'decided ' + a.decided, cut(a.description, 400), a.url]); };
      out.push('PLANNING APPLICATIONS MATCHED TO THIS HOUSE (public planning records; ref | received | type | outcome | decided | description | council link):');
      if (!p.house.length) out.push('none matched');
      p.house.forEach(function (a) { out.push(row(a) + ' | address: ' + cut(a.address, 120)); });
      out.push('OTHER APPLICATIONS IN THE SAME POSTCODE SINCE ' + (p.postcodeSince || '') + ':');
      if (!p.postcode.length) out.push('none');
      p.postcode.forEach(function (a) { out.push(row(a) + ' | address: ' + cut(a.address, 120)); });
      out.push('LARGER DEVELOPMENTS: any age within about 350 m, and within 2 km in the last 8 years (new homes, farms, quarries, industry, roads, masts; distance | size | ref | address | received | outcome | description):');
      if (!(p.major || []).length) out.push(p.majorError ? 'not available: ' + p.majorError : 'none found');
      (p.major || []).slice(0, 50).forEach(function (a) { out.push(line([a.distanceM != null ? a.distanceM + ' m' : '', a.size, a.ref, cut(a.address, 90), a.received, [a.state, a.decision].filter(Boolean).join(' / '), cut(a.description, 220)])); });
      if (p.council) out.push('Council: ' + p.council);
    } else out.push('PLANNING: not available (check failed)');

    var e = data.epc;
    if (e) {
      out.push('');
      if (e.raw) out.push('EPC: the certificate could not be read');
      else if (!e.latest) out.push('EPC: no certificate matched this house (' + e.count + ' in the postcode)');
      else {
        var c = e.latest;
        out.push('EPC FOR THIS HOUSE (certificate ' + c.certificate + ', ' + c.date + '): rated ' + c.band + (c.score != null ? ' (' + c.score + ')' : '') + ', potential ' + c.potentialBand + (c.potentialScore != null ? ' (' + c.potentialScore + ')' : '') + (c.floorArea ? ', total floor area ' + c.floorArea + ' m2' : ''));
        if (c.features && c.features.length) {
          out.push('EPC BREAKDOWN (part | description | rating):');
          c.features.forEach(function (f) { out.push(line([f.name, f.description, f.rating || 'not rated'])); });
        }
        if (c.costs && Object.keys(c.costs).length) out.push('EPC RUNNING COSTS A YEAR (at the time of the certificate): ' + Object.keys(c.costs).map(function (k) { return k + ' ' + money(c.costs[k].current || 0) + (c.costs[k].potential ? ' (could be ' + money(c.costs[k].potential) + ')' : ''); }).join('; '));
        if (c.insulation && c.insulation.length) out.push('EPC INSULATION (part | status | certificate wording): ' + c.insulation.map(function (x) { return [x.part, x.status, x.description].filter(Boolean).join(' | '); }).join('; '));
        if (c.insulationSavings && c.insulationSavings.length) out.push('EPC HEATING DEMAND THAT INSULATION WOULD SAVE (kWh a year): ' + c.insulationSavings.map(function (x) { return x.what + ' ' + x.kwh.toLocaleString('en-GB'); }).join('; '));
        if (c.recommendations && c.recommendations.length) out.push('EPC RECOMMENDED IMPROVEMENTS (in order; cost | yearly saving | rating after): ' + c.recommendations.map(function (r, i) { return (i + 1) + '. ' + [r.title, r.cost && 'cost ' + r.cost, r.saving && 'saves about ' + r.saving + ' a year', r.ratingAfter && 'then ' + r.ratingAfter].filter(Boolean).join(', '); }).join('; '));
        else out.push('EPC RECOMMENDED IMPROVEMENTS: none listed on the certificate');
        if (c.fuelName) out.push('EPC MAIN FUEL: ' + c.fuelName);
        out.push('EPC DETAILS: ' + cut(Object.keys(c.details).map(function (k) { return k + ': ' + c.details[k]; }).join('; '), 3000));
        if (e.house.length > 1) out.push('EARLIER EPCs FOR THIS HOUSE: ' + e.house.slice(1).map(function (x) { return x.date + ' ' + x.band + (x.score != null ? ' (' + x.score + ')' : ''); }).join('; '));
      }
    }

    var d = data.designations;
    out.push('');
    if (d) {
      var dl = function (e) { var extra = Object.keys(e).filter(function (k) { return ['dataset', 'label', 'name', 'reference', 'distanceM'].indexOf(k) < 0; }).map(function (k) { return k + ': ' + e[k]; }).join('; '); return line([e.label, e.name, e.reference, e.distanceM != null ? e.distanceM + ' m' : '', extra]); };
      out.push('DESIGNATIONS AT THE HOUSE (public planning data): ' + (d.here.length ? '' : 'none found'));
      d.here.forEach(function (e) { out.push(dl(e)); });
      out.push('DESIGNATIONS WITHIN 250 m: ' + (d.near.length ? '' : d.nearError ? 'not available' : 'none found'));
      d.near.forEach(function (e) { out.push(dl(e)); });
    } else out.push('DESIGNATIONS: not available (check failed)');

    if (data.crime) {
      var cr = data.crime;
      out.push('');
      out.push('CRIME (public street-level data, within ' + cr.radiusM + ' m, ' + cr.from + ' to ' + cr.to + ', ' + cr.months + ' months): ' + cr.total + ' in total; burglary ' + cr.burglary + '; vehicle crime ' + cr.vehicle + '; burglary or vehicle crime within 150 m: ' + cr.near150);
      out.push('BY TYPE: ' + cr.byCategory.map(function (c) { return c.category + ' ' + c.count; }).join('; '));
      if (cr.streets.length) out.push('STREETS WITH MOST CRIMES: ' + cr.streets.map(function (x) { return x.street + ' ' + x.count; }).join('; '));
    }
    if (data.schools) {
      var sc = data.schools, sl = function (o) { return line([o.name, o.distanceM + ' m', o.phase, o.type, o.ages, o.gender !== 'Mixed' ? o.gender : '', o.religion, o.admissions === 'Selective' ? 'selective' : '', o.pupils && o.capacity ? o.pupils + ' pupils / ' + o.capacity + ' places' : '', (o.inspector || 'Ofsted') + ': ' + (o.ofsted || 'no grade in the data') + (o.ofstedDate ? ' (' + o.ofstedDate + ')' : '')]); };
      out.push('');
      out.push('NEAREST STATE PRIMARY SCHOOLS (official school list, distance in a straight line; inspections by ' + (sc.inspector || 'Ofsted') + '):');
      sc.primary.forEach(function (o) { out.push(sl(o)); });
      out.push('NEAREST STATE SECONDARY SCHOOLS:');
      sc.secondary.forEach(function (o) { out.push(sl(o)); });
      if (sc.other.length) { out.push('OTHER SCHOOLS NEARBY (independent, or type not given):'); sc.other.forEach(function (o) { out.push(sl(o)); }); }
    }
    if (data.broadband) {
      var bb = data.broadband;
      out.push('');
      out.push('BROADBAND (predicted): ' + (bb.house ? 'at the house up to ' + bb.house.down + ' Mbit/s down and ' + bb.house.up + ' up (' + bb.house.tier + ')' : 'house not matched; in the postcode the best is ' + bb.postcodeBest + ' Mbit/s and the worst ' + bb.postcodeWorst));
    }
    if (data.mobile) {
      out.push('MOBILE COVERAGE (predicted' + (data.mobile.matched ? ', at the house' : ', for the postcode') + '): ' + Object.keys(data.mobile.operators).map(function (o) { var x = data.mobile.operators[o]; return o + ': ' + Object.keys(x).map(function (k) { return k + ' ' + x[k]; }).join(', '); }).join(' | '));
    }
    if (data.insurance) {
      var ins = data.insurance;
      out.push('HOME INSURANCE: no quote possible. National average combined buildings and contents ' + money(ins.average.combined) + ' a year (' + ins.average.period + ', ' + ins.average.source + '). Factors for this house: ' + ins.factors.map(function (x) { return x.factor + ' (' + x.effect + '): ' + x.detail; }).join(' '));
    }

    var f = data.flood;
    out.push('');
    if (f) {
      out.push('FLOOD RISK (public flood maps):');
      [f.rivers, f.surface].forEach(function (r) {
        if (!r) return;
        var m = r.map ? ('house spot inside a mapped flood area (any band, including very low): ' + (r.map.atHouse ? 'yes' : 'no') + '; nearest mapped flood area: ' + (r.map.nearestM == null ? 'none within 150 m' : r.map.nearestM + ' m') + '; share of the 50 m around the house that is mapped: ' + r.map.within50mPct + '%') : 'map picture not read';
        var raw = r.at && r.props ? ' | map attributes at the house: ' + cut(JSON.stringify(r.props), 300) : '';
        out.push(line([r.source, 'band at the house: ' + r.band, m]) + raw);
      });
      out.push('FLOOD WARNING AND ALERT AREAS within 1.5 km: ' + (f.areas.length ? '' : 'none'));
      f.areas.slice(0, 10).forEach(function (a) { out.push(line([a.name, a.river, a.code])); });
      if (f.errors && f.errors.length) out.push('Flood checks with errors: ' + f.errors.join('; '));
    } else out.push('FLOOD: not available (check failed)');

    out.push('');
    if (data.landfill) {
      out.push('HISTORIC LANDFILL SITES within 1 km (public data): ' + (data.landfill.length ? '' : 'none found'));
      data.landfill.slice(0, 12).forEach(function (x) { out.push(line([x.name, x.distanceM != null ? x.distanceM + ' m' : '', Object.keys(x.info).map(function (k) { return k + ': ' + x.info[k]; }).join('; ')])); });
    } else out.push('HISTORIC LANDFILL: not available (check failed)');

    var failed = Object.keys(data.steps || {}).filter(function (k) { return data.steps[k].state === 'fail'; });
    if (failed.length) {
      out.push('');
      out.push('CHECKS THAT FAILED (treat as not checked): ' + failed.map(function (k) { return k + ' (' + data.steps[k].text + ')'; }).join('; '));
    }
    return out.join('\n');

    function require_addr(x) { return [x.saon, x.paon, x.street, x.town].filter(Boolean).join(', '); }
  }

  /* ------------------------------------------------------------------ the request */

  var KIND_LABEL = { photo: 'photo of the house', listing: 'listing (Rightmove/Zoopla)', floorplan: 'floor plan', epc: 'EPC', other: 'other' };

  function imageBlock(dataUrl) {
    var m = /^data:(image\/[a-z+]+);base64,(.*)$/.exec(dataUrl || '');
    if (!m) return null;
    return { type: 'image', source: { type: 'base64', media_type: m[1] === 'image/jpg' ? 'image/jpeg' : m[1], data: m[2] } };
  }

  /** input: {house, postcode, link, notes, criteria, images: {listing: [{data, caption}], floorplan, epc, other}} */
  function buildRequest(data, input, model) {
    var content = [{ type: 'text', text: 'Here is everything collected for this house.\n\n' + compactData(data, input) }];
    var n = 0;
    ['photo', 'listing', 'floorplan', 'epc', 'other'].forEach(function (kind) {
      ((input.images || {})[kind] || []).forEach(function (img) {
        var b = imageBlock(img.data || img);
        if (!b) return;
        n++;
        content.push({ type: 'text', text: 'Screenshot ' + n + ' – ' + KIND_LABEL[kind] + (img.caption ? ': ' + img.caption : '') });
        content.push(b);
      });
    });
    if (!n) content.push({ type: 'text', text: 'No screenshots were added: say what the listing, floor plan and EPC screenshots would add, in still_needed.' });
    content.push({ type: 'text', text: 'Now write the assessment by calling submit_report. Pros and cons first, most important first.' });
    return {
      model: model || DEFAULT_MODEL,
      max_tokens: 20000,
      system: SYSTEM,
      tools: [REPORT_TOOL],
      tool_choice: { type: 'tool', name: 'submit_report' },
      messages: [{ role: 'user', content: content }]
    };
  }

  function arr(x) { return Array.isArray(x) ? x : []; }

  /** Fills gaps so the screen never breaks on a missing part. */
  /* The report speaks of public data, not of the services behind it (in case the AI names one). */
  var SOURCE_WORDS = [
    [/\b(?:HM\s+)?Land Registry(?: Price Paid(?: Data)?)?\b/g, 'public sale records'],
    [/\bplanning\.data\.gov\.uk\b/gi, 'public planning data'],
    [/\bPlanIt\b/g, 'planning records'],
    [/\bpolice\.uk\b/gi, 'public crime data'],
    [/\bOfcom(?: Connected Nations)?\b/g, 'the official coverage data'],
    [/\b(?:the )?(?:EA|Environment Agency|Natural Resources Wales|NRW|SEPA) (flood (?:risk )?maps?|data|results)\b/g, 'the public $1'],
    [/\b(?:Google )?Gemini(?: [\d.]+(?: Flash(?:-Lite)?| Pro)?)?\b/g, 'the online search'],
    [/\bGoogle Search\b/g, 'an online search']
  ];
  function publicWords(t) {
    if (typeof t !== 'string') return t;
    SOURCE_WORDS.forEach(function (w) { t = t.replace(w[0], w[1]); });
    return t;
  }
  function plainSources(o) {
    if (Array.isArray(o)) return o.map(plainSources);
    if (o && typeof o === 'object') { Object.keys(o).forEach(function (k) { if (k !== 'url') o[k] = plainSources(o[k]); }); return o; }
    return publicWords(o);
  }

  function tidyReport(r) {
    r = plainSources(r || {});
    r.headline = r.headline || '';
    r.verdict = r.verdict || 'Not enough information';
    r.confidence = r.confidence || 'Low';
    r.pros = arr(r.pros); r.cons = arr(r.cons); r.key_facts = arr(r.key_facts);
    r.price_history = arr(r.price_history); r.rooms = arr(r.rooms); r.sections = arr(r.sections); r.still_needed = arr(r.still_needed);
    r.questions = r.questions || {};
    ['agent', 'solicitor', 'surveyor'].forEach(function (k) { r.questions[k] = arr(r.questions[k]); });
    r.restrictions = Array.isArray(r.restrictions) ? r.restrictions : [];
    delete r.value;
    r.sections.forEach(function (s) { s.findings = arr(s.findings); });
    var order = {};
    SECTIONS.forEach(function (t, i) { order[t] = i; });
    r.sections.sort(function (a, b) { return (order[a.title] == null ? 99 : order[a.title]) - (order[b.title] == null ? 99 : order[b.title]); });
    return r;
  }

  /** The API's answer → {report, usage, stopReason}; throws with a plain message if unusable. */
  function parseResponse(j) {
    var block = arr(j && j.content).filter(function (c) { return c.type === 'tool_use' && c.name === 'submit_report'; })[0];
    if (!block) throw new Error(j && j.stop_reason === 'max_tokens' ? 'The report was too long and got cut off. Try again.' : 'Claude did not return a report. Try again.');
    if (j.stop_reason === 'max_tokens') throw new Error('The report was cut off before the end. Try again.');
    return { report: tidyReport(block.input), usage: j.usage || {}, stopReason: j.stop_reason, model: j.model };
  }

  function apiError(status, body) {
    var msg = '';
    try { var e = JSON.parse(body); msg = (e.error && e.error.message) || ''; } catch (x) { msg = String(body || '').slice(0, 200); }
    if (status === 401) return 'Your Claude API key was not accepted. Check it in Settings.';
    if (status === 403) return 'Your Claude API key is not allowed to do this (' + msg + ').';
    if (/credit balance/i.test(msg)) return 'Your Claude account has no credit left. Add credit at platform.claude.com/settings/billing.';
    if (status === 404 || /model/i.test(msg) && status === 400) return 'This AI model is not available to your key (' + msg + '). Pick another in Settings.';
    if (status === 413) return 'The screenshots are too large together. Remove a few and try again.';
    if (status === 429) return 'Too many requests to Claude just now. Wait a minute and try again.';
    if (status === 529 || status >= 500) return 'Claude is busy just now. Try again in a minute.';
    return 'Claude answered with an error ' + status + (msg ? ': ' + msg : '');
  }

  /** net: same request function as the checks. Retries once when Claude is busy. */
  /* ------------------------------------------------------------------ streamed answers */

  /** The JSON events of a server-sent events answer ("data: {...}" lines). */
  function parseSSE(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (l) {
      if (l.slice(0, 5) !== 'data:') return;
      var d = l.slice(5).trim();
      if (!d || d === '[DONE]') return;
      try { out.push(JSON.parse(d)); } catch (e) { /* a broken line is skipped */ }
    });
    return out;
  }

  /** A streamed Claude answer put back together as one ordinary answer. */
  function claudeFromStream(body) {
    var events = parseSSE(body);
    if (!events.length) return JSON.parse(body);
    var msg = { content: [], usage: {}, stop_reason: null, model: '' }, blocks = {}, partial = {};
    events.forEach(function (e) {
      if (e.type === 'error') throw new Error('Claude stopped with an error: ' + ((e.error && e.error.message) || 'unknown'));
      if (e.type === 'message_start' && e.message) { msg.model = e.message.model || ''; msg.usage = e.message.usage || {}; }
      if (e.type === 'content_block_start') { blocks[e.index] = e.content_block || {}; partial[e.index] = ''; }
      if (e.type === 'content_block_delta' && e.delta) {
        if (e.delta.type === 'input_json_delta') partial[e.index] = (partial[e.index] || '') + (e.delta.partial_json || '');
        if (e.delta.type === 'text_delta' && blocks[e.index]) blocks[e.index].text = (blocks[e.index].text || '') + e.delta.text;
      }
      if (e.type === 'message_delta') {
        if (e.delta && e.delta.stop_reason) msg.stop_reason = e.delta.stop_reason;
        if (e.usage) Object.keys(e.usage).forEach(function (k) { msg.usage[k] = e.usage[k]; });
      }
    });
    Object.keys(blocks).sort(function (a, b) { return a - b; }).forEach(function (i) {
      var b = blocks[i];
      if (b.type === 'tool_use') { try { b.input = JSON.parse(partial[i] || '{}'); } catch (x) { if (msg.stop_reason !== 'max_tokens') throw new Error('Claude returned an unreadable report. Try again.'); b.input = {}; } }
      msg.content.push(b);
    });
    return msg;
  }

  /** A streamed Gemini answer put back together as one ordinary answer. */
  function geminiFromStream(body) {
    var events = parseSSE(body);
    if (!events.length) return JSON.parse(body);
    var text = '', finish = '', usage = {}, version = '', feedback = null;
    events.forEach(function (e) {
      if (e.error) throw new Error(geminiError(e.error.code || 500, JSON.stringify(e)));
      var c = e.candidates && e.candidates[0];
      if (c && c.content && c.content.parts) c.content.parts.forEach(function (p) { if (p.text && !p.thought) text += p.text; });
      if (c && c.finishReason) finish = c.finishReason;
      if (e.usageMetadata) usage = e.usageMetadata;
      if (e.modelVersion) version = e.modelVersion;
      if (e.promptFeedback) feedback = e.promptFeedback;
    });
    if (!text && feedback) return { promptFeedback: feedback };
    return { candidates: [{ finishReason: finish || 'STOP', content: { parts: [{ text: text }] } }], usageMetadata: usage, modelVersion: version };
  }

  async function writeReport(net, apiKey, body, wait, onProgress) {
    if (!apiKey) throw new Error('Add your Claude API key in Settings first.');
    wait = wait || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    body = Object.assign({}, body, { stream: true });
    for (var attempt = 0; attempt < 2; attempt++) {
      var res = await net({
        url: 'https://api.anthropic.com/v1/messages', method: 'POST', timeout: 600, stream: true,
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(body)
      }, onProgress);
      if (res.status === 200) return parseResponse(claudeFromStream(res.body));
      if ((res.status === 529 || res.status === 503 || res.status === 500) && attempt === 0) { await wait(15000); continue; }
      throw aiFail(apiError(res.status, res.body), res.status === 429 || /credit balance/i.test(String(res.body || '')));
    }
  }

  /* ------------------------------------------------------------------ Google Gemini */

  /** The same request in Gemini's shape. variant: 'format' (responseFormat), 'json' (responseJsonSchema), 'plain'. */
  function buildGeminiRequest(data, input, variant, thoughts) {
    var claude = buildRequest(data, input, 'x');
    var parts = [];
    claude.messages[0].content.forEach(function (c) {
      if (c.type === 'text') parts.push({ text: c.text });
      else if (c.type === 'image') parts.push({ inlineData: { mimeType: c.source.media_type, data: c.source.data } });
    });
    var last = parts[parts.length - 1];
    last.text = 'Now write the assessment as JSON that follows the report form exactly. Pros and cons first, most important first.';
    var schema = REPORT_TOOL.input_schema;
    if (variant === 'plain') last.text += '\n\nThe report form (JSON Schema):\n' + JSON.stringify(schema);
    var gen = { maxOutputTokens: 32768, temperature: 0.4 };
    if (variant === 'format') gen.responseFormat = { text: { mimeType: 'application/json', schema: schema } };
    else if (variant === 'json') { gen.responseMimeType = 'application/json'; gen.responseJsonSchema = schema; }
    else gen.responseMimeType = 'application/json';
    // Summaries of Gemini's thinking are streamed too, so the app can show progress while it thinks
    if (thoughts) gen.thinkingConfig = { includeThoughts: true };
    return {
      systemInstruction: { parts: [{ text: SYSTEM.replace('- Fill in the report form completely by calling submit_report once.', '- Answer only with the completed report form as JSON.') }] },
      contents: [{ role: 'user', parts: parts }],
      generationConfig: gen
    };
  }

  /** Gemini's answer → {report, usage, model}; throws with a plain message if unusable. */
  function parseGeminiResponse(j) {
    var cand = j && j.candidates && j.candidates[0];
    if (!cand) {
      var why = j && j.promptFeedback && j.promptFeedback.blockReason;
      throw new Error(why ? 'Gemini refused the request (' + why + ').' : 'Gemini did not return a report. Try again.');
    }
    if (cand.finishReason === 'MAX_TOKENS') throw new Error('The report was cut off before the end. Try again.');
    var text = arr(cand.content && cand.content.parts).filter(function (p) { return p.text && !p.thought; }).map(function (p) { return p.text; }).join('');
    var m = /\{[\s\S]*\}/.exec(text.replace(/^```(?:json)?/m, '').replace(/```\s*$/m, ''));
    if (!m) throw new Error('Gemini did not return a report. Try again.');
    var report;
    try { report = JSON.parse(m[0]); } catch (e) { throw new Error('Gemini returned an unreadable report. Try again.'); }
    var u = j.usageMetadata || {};
    return { report: tidyReport(report), usage: { input_tokens: u.promptTokenCount || 0, output_tokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) }, model: j.modelVersion || '' };
  }

  /** An error whose message is shown; limit: the AI's allowance is used up, so another AI can be tried. */
  function aiFail(msg, limit) { var e = new Error(msg); e.limit = !!limit; return e; }

  function geminiError(status, body) {
    var msg = '', reason = '';
    try { var e = JSON.parse(body).error || {}; msg = e.message || ''; reason = e.status || ''; } catch (x) { msg = String(body || '').slice(0, 200); }
    if (/API key not valid|API_KEY_INVALID/i.test(msg)) return 'Your Gemini API key was not accepted. Check it in Settings.';
    if (status === 401 || /ACCESS_TOKEN_TYPE_UNSUPPORTED|invalid authentication credentials/i.test(msg)) return 'Google did not accept this Gemini key. In AI Studio, create a new key (in a new project if needed), paste it in Settings and try again.';
    if (status === 429 || reason === 'RESOURCE_EXHAUSTED') return 'The free Gemini limit is used up for now. Wait a minute and try again (daily limits reset at 8 or 9 in the morning UK time).';
    if (status === 403) return 'Your Gemini key is not allowed to do this (' + msg + ').';
    if (status === 404) return 'This Gemini model is not available (' + msg + '). Pick another in Settings.';
    if (/location is not supported/i.test(msg)) return 'Gemini is not available in your country with this key.';
    if (status >= 500) return 'Gemini is busy just now. Try again in a minute.';
    return 'Gemini answered with an error ' + status + (msg ? ': ' + msg : '');
  }

  /** True when a 400 is about the request's shape (an unknown field), so another shape may work. */
  function shapeProblem(status, body) {
    return status === 400 && /Unknown name|Invalid JSON payload|Cannot find field|responseFormat|responseJsonSchema|schema|thinking|thought/i.test(String(body || ''));
  }

  async function writeReportGemini(net, apiKey, data, input, model, wait, onProgress) {
    if (!apiKey) throw new Error('Add your Gemini API key in Settings first.');
    wait = wait || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    // Request shapes, newest first; if Gemini does not know a field, the next shape leaves it out
    var variants = [{ f: 'format', t: true }, { f: 'json', t: true }, { f: 'json', t: false }, { f: 'plain', t: false }], busyRetried = false;
    for (var i = 0; i < variants.length; i++) {
      var res = await net({
        url: 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model || DEFAULT_GEMINI) + ':streamGenerateContent?alt=sse',
        method: 'POST', timeout: 300, stream: true,
        headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
        body: JSON.stringify(buildGeminiRequest(data, input, variants[i].f, variants[i].t))
      }, onProgress);
      if (res.status === 200) {
        var out = parseGeminiResponse(geminiFromStream(res.body));
        out.model = model || DEFAULT_GEMINI;
        return out;
      }
      if (shapeProblem(res.status, res.body) && i < variants.length - 1) continue;
      if ((res.status === 503 || res.status === 500) && !busyRetried) { busyRetried = true; await wait(15000); i--; continue; }
      throw aiFail(geminiError(res.status, res.body), res.status === 429 || /RESOURCE_EXHAUSTED/.test(String(res.body || '')));
    }
    throw new Error('Gemini did not accept the request.');
  }

  /* ------------------------------------------------------------------ ChatGPT (OpenAI) */

  /** The same request in OpenAI's Chat Completions shape. variant: 'schema' (the report form as a JSON schema) or 'json'. */
  function buildOpenAIRequest(data, input, model, variant) {
    var claude = buildRequest(data, input, 'x');
    var content = [];
    claude.messages[0].content.forEach(function (c) {
      if (c.type === 'text') content.push({ type: 'text', text: c.text });
      else if (c.type === 'image') content.push({ type: 'image_url', image_url: { url: 'data:' + c.source.media_type + ';base64,' + c.source.data, detail: 'high' } });
    });
    var last = content[content.length - 1];
    last.text = 'Now write the assessment as JSON that follows the report form exactly. Pros and cons first, most important first.';
    if (variant === 'json') last.text += '\n\nThe report form (JSON Schema):\n' + JSON.stringify(REPORT_TOOL.input_schema);
    return {
      model: model || DEFAULT_OPENAI,
      messages: [
        { role: 'system', content: SYSTEM.replace('- Fill in the report form completely by calling submit_report once.', '- Answer only with the completed report form as JSON.') },
        { role: 'user', content: content }
      ],
      response_format: variant === 'json' ? { type: 'json_object' } : { type: 'json_schema', json_schema: { name: 'house_report', schema: REPORT_TOOL.input_schema, strict: false } },
      max_completion_tokens: 32000,
      stream: true,
      stream_options: { include_usage: true }
    };
  }

  /** A streamed OpenAI answer put back together: {text, finish, usage, model, refusal}. */
  function openaiFromStream(body) {
    var events = parseSSE(body), out = { text: '', finish: '', usage: null, model: '', refusal: '' };
    if (!events.length) {
      var j = JSON.parse(body), c0 = j.choices && j.choices[0];
      return { text: (c0 && c0.message && c0.message.content) || '', finish: (c0 && c0.finish_reason) || '', usage: j.usage || null, model: j.model || '', refusal: (c0 && c0.message && c0.message.refusal) || '' };
    }
    events.forEach(function (e) {
      if (e.error) throw aiFail(openaiError(500, JSON.stringify(e)));
      var c = e.choices && e.choices[0];
      if (c && c.delta && c.delta.content) out.text += c.delta.content;
      if (c && c.delta && c.delta.refusal) out.refusal += c.delta.refusal;
      if (c && c.finish_reason) out.finish = c.finish_reason;
      if (e.usage) out.usage = e.usage;
      if (e.model) out.model = e.model;
    });
    return out;
  }

  function parseOpenAIResponse(o) {
    if (o.refusal && !o.text) throw new Error('ChatGPT refused to write the report (' + o.refusal.slice(0, 120) + ').');
    if (o.finish === 'length') throw new Error('The report was cut off before the end. Try again.');
    var report = jsonIn(o.text);
    if (!report) throw new Error(o.text ? 'ChatGPT returned an unreadable report. Try again.' : 'ChatGPT did not return a report. Try again.');
    var u = o.usage || {};
    return { report: tidyReport(report), usage: { input_tokens: u.prompt_tokens || 0, output_tokens: u.completion_tokens || 0 }, model: o.model || '' };
  }

  function openaiError(status, body) {
    var msg = '', code = '', type = '';
    try { var e = JSON.parse(body).error || {}; msg = e.message || ''; code = e.code || ''; type = e.type || ''; } catch (x) { msg = String(body || '').slice(0, 200); }
    if (status === 401 || code === 'invalid_api_key') return 'Your ChatGPT (OpenAI) key was not accepted. Check it in Settings.';
    if (/insufficient_quota|credit_balance_exhausted|billing/i.test(code + ' ' + type + ' ' + msg)) return 'Your OpenAI account has no credit left. Add credit at platform.openai.com (Settings, Billing).';
    if (status === 429) return 'Too many requests to ChatGPT just now. Wait a minute and try again.';
    if (status === 404 || code === 'model_not_found') return 'This ChatGPT model is not available to your key (' + msg + '). Pick another in Settings.';
    if (status === 413 || /context_length|too large/i.test(code + ' ' + msg)) return 'The screenshots are too large together. Remove a few and try again.';
    if (status === 403) return 'Your OpenAI key is not allowed to do this (' + msg + ').';
    if (status >= 500) return 'ChatGPT is busy just now. Try again in a minute.';
    return 'ChatGPT answered with an error ' + status + (msg ? ': ' + msg : '');
  }

  async function writeReportOpenAI(net, apiKey, data, input, model, wait, onProgress) {
    if (!apiKey) throw new Error('Add your ChatGPT (OpenAI) key in Settings first.');
    wait = wait || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var variants = ['schema', 'json'], busyRetried = false;
    for (var i = 0; i < variants.length; i++) {
      var res = await net({
        url: 'https://api.openai.com/v1/chat/completions', method: 'POST', timeout: 600, stream: true,
        headers: { Authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
        body: JSON.stringify(buildOpenAIRequest(data, input, model, variants[i]))
      }, onProgress);
      if (res.status === 200) {
        var out = parseOpenAIResponse(openaiFromStream(res.body));
        out.model = model || DEFAULT_OPENAI;
        return out;
      }
      // a model that does not take the report form as a schema gets it in the message instead
      if (res.status === 400 && /response_format|json_schema|schema/i.test(String(res.body || '')) && i < variants.length - 1) continue;
      if (res.status >= 500 && !busyRetried) { busyRetried = true; await wait(15000); i--; continue; }
      var body = String(res.body || '');
      throw aiFail(openaiError(res.status, body), res.status === 429 || /insufficient_quota|credit_balance_exhausted/.test(body));
    }
    throw new Error('ChatGPT did not accept the request.');
  }

  /** One entry point for every provider. opts: {provider, key, model} */
  async function writeReportWith(net, opts, data, input, wait, onProgress) {
    if (opts.provider === 'claude') return writeReport(net, opts.key, buildRequest(data, input, opts.model || DEFAULT_MODEL), wait, onProgress);
    if (opts.provider === 'openai') return writeReportOpenAI(net, opts.key, data, input, opts.model || DEFAULT_OPENAI, wait, onProgress);
    return writeReportGemini(net, opts.key, data, input, opts.model || DEFAULT_GEMINI, wait, onProgress);
  }

  /** Roughly how many bytes a finished streamed report takes, to turn bytes received into a share. */
  var EXPECTED_BYTES = { gemini: 26000, claude: 52000, openai: 60000 };

  /**
   * Share (0 to 0.99) of the AI step done. Before the report starts: a slow creep with time that
   * never stops, plus the thinking received so far. Then by the size of the report so far; it
   * slows near the end rather than stopping. thinkBytes and writeBytes are counted separately.
   */
  function writingShare(provider, seconds, writeBytes, thinkBytes) {
    var before = Math.min(0.3, 0.16 * (1 - Math.exp(-seconds / 60)) + 0.14 * Math.min(1, (thinkBytes || 0) / 8000));
    var x = (writeBytes || 0) / (EXPECTED_BYTES[provider] || 30000);
    var f = x <= 0.9 ? x : 0.9 + 0.09 * (1 - Math.exp(-(x - 0.9) * 4));
    return Math.min(0.99, before + (0.99 - before) * f);
  }

  /* ------------------------------------------------------------------ finding the advert with a web search */

  var SITES = [
    { name: 'Rightmove', host: 'rightmove.co.uk', page: /\/properties\/\d+/ },
    { name: 'Zoopla', host: 'zoopla.co.uk', page: /\/(for-sale|new-homes|to-rent)\/details\/\d+/ },
    { name: 'OnTheMarket', host: 'onthemarket.com', page: /\/details\/\d+/ },
    { name: 'PrimeLocation', host: 'primelocation.com', page: /\/details\/\d+/ }
  ];
  function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } }
  function siteOf(u) { var h = hostOf(u); return SITES.filter(function (x) { return h === x.host || h.slice(-x.host.length - 1) === '.' + x.host; })[0] || null; }
  function bareUrl(u) { try { var x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname).replace(/\/$/, '').toLowerCase(); } catch (e) { return ''; } }
  /** Pages that are about one property (an advert, a sold-price page, an agent's property page). */
  function propertyPage(u) {
    var site = siteOf(u);
    if (site) return site.page.test(new URL(u).pathname) || /\/house-prices\/details\//.test(u) || /\/property-history\//.test(u);
    return /propert|for-sale|for_sale|details|listing|house|cottage|\/\d{4,}/i.test(u);
  }

  function advertPrompt(ctx) {
    return [
      'Find the estate agent advert for this exact house in the UK' + (ctx.nation ? ' (' + ctx.nation + ')' : '') + ': ' + ctx.address + '.',
      'Search Rightmove, Zoopla, OnTheMarket and local estate agents\' websites. I want the current advert if the house is on the market (for sale, under offer or sold subject to contract); otherwise the most recent past advert, with what happened to it.',
      'Only include adverts for this exact house: the house number or name and the street must match. Ignore other houses in the same road or development.',
      'Reply with JSON only, no other text, in this form:',
      'Look for the same house on the estate agent\'s own website too, and include it as a separate listing with the agent\'s web address.',
      ctx.nation === 'Northern Ireland' ? 'Also find the domestic rates for this exact house (capital value and the annual rates bill) from Land & Property Services or the advert; put them in councilTax with band "Rates".' : 'Also find the council tax band of this exact house and the annual council tax for that band this year from the council (including any parish charge if shown).',
      ctx.nation === 'Scotland' || ctx.nation === 'Northern Ireland' ? 'Also list every past sale price of this exact house that the search results show (sold price pages), with the date and the web address.' : '',
      '{"listings":[{"site":"Rightmove","url":"the exact address of the advert from the search results","price":650000,"priceText":"Guide price £650,000","status":"For sale","agent":"agent name and branch","listed":"2026-10","bedrooms":4,"propertyType":"Detached house","summary":"one line about the advert"}],"councilTax":{"band":"F","annual":3250,"year":"2026/27","council":"the council","source":"web address where you found it"},"sales":[{"date":"2019-06","price":245000,"source":"web address"}],"notes":"anything useful, e.g. reduced, withdrawn, sold"}',
      'If nothing is found reply {"listings":[],"councilTax":null,"notes":"what you searched"}. Never make up a web address, a price, a band or an agent.'
    ].filter(Boolean).join('\n');
  }
  function jsonIn(text) {
    var t = String(text || '').replace(/```(?:json)?/gi, '');
    var a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
  }
  function priceOf(v) {
    var n = typeof v === 'number' ? v : parseInt(String(v || '').replace(/[^\d]/g, ''), 10);
    return n >= 20000 && n <= 60000000 ? n : null;
  }

  /**
   * Keeps only adverts whose address came from the search itself: a web address the AI gives is
   * used only when the search returned it (or a page on the same site about one property).
   */
  function tidyAdverts(j, sources) {
    var srcs = (sources || []).filter(function (x) { return x && /^https:\/\//.test(x.url); });
    var used = {};
    var listings = ((j && j.listings) || []).slice(0, 5).map(function (l) {
      var want = bareUrl(l.url), site = siteOf(l.url) || SITES.filter(function (x) { return String(l.site || '').toLowerCase().indexOf(x.name.toLowerCase()) >= 0; })[0];
      var hit = srcs.filter(function (x) { return want && bareUrl(x.url) === want; })[0];
      if (!hit && site) hit = srcs.filter(function (x) { return siteOf(x.url) === site && site.page.test(new URL(x.url).pathname) && !used[x.url]; })[0];
      if (!hit && !site && hostOf(l.url)) hit = srcs.filter(function (x) { return hostOf(x.url) === hostOf(l.url) && !used[x.url]; })[0];
      if (hit) used[hit.url] = 1;
      return {
        site: site ? site.name : String(l.site || hostOf(hit && hit.url) || 'Estate agent').slice(0, 40),
        url: hit ? hit.url : null, price: priceOf(l.price), priceText: String(l.priceText || '').slice(0, 60),
        status: String(l.status || '').slice(0, 40), agent: String(l.agent || '').slice(0, 80), listed: String(l.listed || '').slice(0, 20),
        bedrooms: parseInt(l.bedrooms, 10) || null, propertyType: String(l.propertyType || '').slice(0, 40), summary: String(l.summary || '').slice(0, 200)
      };
    }).filter(function (l) { return l.url || l.price || l.priceText; });
    var pages = srcs.filter(function (x) { return !used[x.url] && propertyPage(x.url); }).slice(0, 6)
      .map(function (x) { return { url: x.url, title: String(x.title || hostOf(x.url)).slice(0, 90), site: (siteOf(x.url) || {}).name || hostOf(x.url) }; });
    var ct = j && j.councilTax, councilTax = null;
    if (ct && /^[A-I]$/i.test(String(ct.band || '').trim())) {
      councilTax = { band: String(ct.band).trim().toUpperCase(), annual: (function (n) { return n >= 200 && n <= 20000 ? Math.round(n) : null; })(typeof ct.annual === 'number' ? ct.annual : parseFloat(String(ct.annual || '').replace(/[^\d.]/g, ''))),
        year: String(ct.year || '').slice(0, 12), council: String(ct.council || '').slice(0, 60), source: /^https:\/\//.test(ct.source || '') ? String(ct.source).slice(0, 200) : '' };
    }
    if (ct && /^rates$/i.test(String(ct.band || '').trim())) councilTax = { band: 'Rates', annual: priceOf(ct.annual) && priceOf(ct.annual) < 20000 ? priceOf(ct.annual) : (parseFloat(String(ct.annual || '').replace(/[^\d.]/g, '')) || null), year: String(ct.year || '').slice(0, 12), council: String(ct.council || '').slice(0, 60), source: '' };
    // past sale prices found by the search (Scotland and Northern Ireland have no open price data)
    var sales = ((j && j.sales) || []).map(function (x) {
      var hit = srcs.filter(function (y) { return bareUrl(y.url) === bareUrl(x.source) || hostOf(y.url) === hostOf(x.source); })[0];
      return { date: String(x.date || '').slice(0, 10), price: priceOf(x.price), source: hit ? hit.url : '' };
    }).filter(function (x) { return x.price && /^\d{4}/.test(x.date) && x.source; }).slice(0, 10);
    return { listings: listings, pages: pages, councilTax: councilTax, sales: sales, notes: String((j && j.notes) || '').slice(0, 400) };
  }

  /** Gemini with Google Search. Free with the 2.5 models (a daily allowance); the 3.x models need billing for search. */
  var SEARCH_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-flash-lite-preview-09-2025'];
  /** Why Google refused a web search on one model, in a few words. */
  function searchRefusal(status, body) {
    var msg = '';
    try { msg = (JSON.parse(body).error || {}).message || ''; } catch (x) { msg = String(body || ''); }
    if (status === 404 || /no longer available|not found/i.test(msg)) return 'model not available to this key';
    if (status === 429 && /limit: ?0|free_tier|FreeTier|grounding|search/i.test(msg)) return 'Google Search not included in the free tier for this model';
    if (status === 429) return 'refused with 429 (' + (msg ? msg.replace(/\s+/g, ' ').slice(0, 140) : 'no message') + ')';
    if (status === 400 && /search|grounding|tool/i.test(msg)) return 'Google Search not allowed on this model';
    return 'error ' + status + (msg ? ': ' + msg.slice(0, 90) : '');
  }
  async function findAdvertGemini(net, key, ctx, userModel) {
    var models = SEARCH_MODELS.concat(userModel && SEARCH_MODELS.indexOf(userModel) < 0 ? [userModel] : []), last = '', tried = [];
    for (var i = 0; i < models.length; i++) {
      var res = await net({
        url: 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(models[i]) + ':generateContent',
        method: 'POST', timeout: 120, headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: advertPrompt(ctx) }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0 } })
      });
      if (res.status !== 200) {
        last = geminiError(res.status, res.body);
        if (res.status === 401 || /API key not valid/i.test(String(res.body))) throw new Error(last);
        tried.push(modelName(models[i]) + ': ' + searchRefusal(res.status, res.body));
        continue;   // model gone, or no search allowance left on it: try the next
      }
      var j = JSON.parse(res.body), c = (j.candidates || [])[0] || {}, gm = c.groundingMetadata || {};
      var text = ((c.content && c.content.parts) || []).map(function (p) { return p.thought ? '' : p.text || ''; }).join('');
      // the search's links are Google redirects: read where each one goes, without opening the page
      var chunks = (gm.groundingChunks || []).map(function (g) { return g.web; }).filter(Boolean).slice(0, 10);
      var sources = await Promise.all(chunks.map(function (w) {
        if (!/^https:\/\/vertexaisearch\.cloud\.google\.com\//.test(w.uri)) return Promise.resolve({ url: w.uri, title: w.title });
        return net({ url: w.uri, follow: false, timeout: 20 }).then(function (r) {
          return { url: r.location && /^https:\/\//.test(r.location) ? r.location : null, title: w.title };
        }, function () { return { url: null, title: w.title }; });
      }));
      var out = tidyAdverts(jsonIn(text), sources);
      out.searchHtml = gm.searchEntryPoint && gm.searchEntryPoint.renderedContent ? String(gm.searchEntryPoint.renderedContent).slice(0, 20000) : '';
      out.by = modelName(models[i]) + ' with Google Search';
      return out;
    }
    var e = new Error('Google\'s web search is not available with this Gemini key (' + tried.join('; ') + '). ' +
      (tried.some(function (t) { return /free tier/.test(t); }) ? 'With billing turned on for the key\'s Google Cloud project, Gemini 3 includes 5,000 searches a month at no charge. ' : '') +
      'Use "Search Google for the advert" in the report instead.');
    e.tried = tried;
    throw e;
  }

  async function findAdvertClaude(net, key, ctx, model) {
    var res = await net({
      url: 'https://api.anthropic.com/v1/messages', method: 'POST', timeout: 180,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: model || 'claude-haiku-5-5', max_tokens: 2000,
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 4, user_location: { type: 'approximate', country: 'GB' } }],
        messages: [{ role: 'user', content: advertPrompt(ctx) }]
      })
    });
    if (res.status !== 200) throw new Error(apiError(res.status, res.body));
    var j = JSON.parse(res.body), sources = [], text = '';
    (j.content || []).forEach(function (b) {
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) b.content.forEach(function (r) { if (r.url) sources.push({ url: r.url, title: r.title }); });
      if (b.type === 'text') text += b.text;
    });
    var out = tidyAdverts(jsonIn(text), sources);
    out.by = modelName(model || 'claude-haiku-5-5') + ' with web search';
    return out;
  }

  /* ------------------------------------------------------------------ the web search through Tavily
   * A free key (1,000 searches a month, no card) from app.tavily.com. Three or four searches per
   * check; the AI then picks out the adverts for this exact house, using only the addresses found. */

  var PORTAL_HOSTS = ['rightmove.co.uk', 'zoopla.co.uk', 'onthemarket.com', 'primelocation.com'];
  function isSearchKey(k) { return /^tvly-[0-9A-Za-z_-]{10,}$/.test(String(k || '').trim()); }

  async function tavily(net, key, body) {
    var res = await net({
      url: 'https://api.tavily.com/search', method: 'POST', timeout: 60,
      headers: { Authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify(Object.assign({ search_depth: 'basic', max_results: 10, country: 'united kingdom', include_answer: false }, body))
    });
    var msg = '';
    try { var e = JSON.parse(res.body); msg = (e.detail && (e.detail.error || e.detail)) || e.error || e.message || ''; } catch (x) { msg = ''; }
    if (res.status === 401 || res.status === 403) { var a = new Error('The web search key was not accepted. Check it in Settings.'); a.fatal = true; throw a; }
    if (res.status === 432 || res.status === 433) { var q = new Error('This month\'s free web searches are used up (they start again on the 1st).'); q.fatal = true; throw q; }
    if (res.status === 429) throw new Error('The web search is busy; try again in a minute.');
    if (res.status !== 200) throw new Error('The web search answered ' + res.status + (msg ? ': ' + String(msg).slice(0, 120) : ''));
    var j = JSON.parse(res.body);
    return (j.results || []).filter(function (r) { return r && /^https:\/\//.test(r.url); })
      .map(function (r) { return { url: r.url, title: String(r.title || '').slice(0, 200), content: String(r.content || '').replace(/\s+/g, ' ').slice(0, 600) }; });
  }

  /** The searches for one house: the portals, the agents' own sites, the council tax, and past prices where there is no open price data. */
  function searchQueries(ctx) {
    var a = ctx.address, out = [
      { why: 'portals', query: a + ' for sale', include_domains: PORTAL_HOSTS },
      { why: 'agents', query: a + ' for sale estate agent', exclude_domains: PORTAL_HOSTS },
      { why: 'tax', query: a + (ctx.nation === 'Northern Ireland' ? ' domestic rates capital value' : ' council tax band') }
    ];
    if (ctx.nation === 'Scotland' || ctx.nation === 'Northern Ireland') out.push({ why: 'sold', query: a + ' sold price' });
    return out;
  }

  function judgePrompt(ctx, results) {
    return [advertPrompt(ctx).replace(/^Find the estate agent advert/, 'Below are web search results. From them, find the estate agent advert').replace(/Search Rightmove, Zoopla, OnTheMarket and local estate agents' websites\. /, ''),
      'Use only these results: every web address in your answer must be one of them. Portal adverts often hide the house number: then match the street, the postcode, the type and the bedrooms, and say in the summary how sure the match is.',
      '', 'SEARCH RESULTS:'
    ].concat(results.map(function (r, i) { return '[' + (i + 1) + '] ' + r.url + '\n' + r.title + '\n' + r.content; })).join('\n');
  }

  /** The AI (no web access needed) reads the results and answers in JSON. */
  async function judgeResults(net, opts, prompt) {
    if (opts.geminiKey) {
      var model = opts.geminiModel || DEFAULT_GEMINI;
      var res = await net({
        url: 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
        method: 'POST', timeout: 120, headers: { 'x-goog-api-key': opts.geminiKey, 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } })
      });
      if (res.status !== 200) throw new Error(geminiError(res.status, res.body));
      var c = (JSON.parse(res.body).candidates || [])[0] || {};
      return { json: jsonIn(((c.content && c.content.parts) || []).map(function (p) { return p.thought ? '' : p.text || ''; }).join('')), by: modelName(model) };
    }
    if (opts.claudeKey) {
      var r = await net({
        url: 'https://api.anthropic.com/v1/messages', method: 'POST', timeout: 120,
        headers: { 'x-api-key': opts.claudeKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: opts.claudeModel || 'claude-haiku-5-5', max_tokens: 2000, messages: [{ role: 'user', content: prompt }] })
      });
      if (r.status !== 200) throw new Error(apiError(r.status, r.body));
      return { json: jsonIn((JSON.parse(r.body).content || []).map(function (b) { return b.type === 'text' ? b.text : ''; }).join('')), by: modelName(opts.claudeModel || 'claude-haiku-5-5') };
    }
    return null;
  }

  /** Without an AI: portal and agent pages that name the street, as possible adverts. */
  function guessAdverts(ctx, results) {
    var street = String(ctx.street || '').toLowerCase(), pc = String(ctx.postcode || '').toLowerCase().split(' ')[0];
    var listings = results.filter(function (r) {
      var t = (r.title + ' ' + r.content).toLowerCase();
      return propertyPage(r.url) && street && t.indexOf(street) >= 0 && (!pc || t.indexOf(pc) >= 0 || siteOf(r.url));
    }).slice(0, 3).map(function (r) {
      var site = siteOf(r.url), price = /£\s?([\d,]{5,})/.exec(r.title + ' ' + r.content);
      return { site: site ? site.name : hostOf(r.url), url: r.url, priceText: price ? '£' + price[1] : '', summary: 'Possible match (same street): check it is this house. ' + r.title.slice(0, 120) };
    });
    var band = null;
    results.some(function (r) { var m = /council\s*tax\s*band[:\s-]*([A-I])\b/i.exec(r.content); if (m && street && (r.title + r.content).toLowerCase().indexOf(street) >= 0) { band = m[1].toUpperCase(); return true; } return false; });
    return { listings: listings, councilTax: band ? { band: band } : null, notes: 'Matched by street name only.' };
  }

  async function findAdvertTavily(net, opts, ctx) {
    var qs = searchQueries(ctx), results = [], seen = {}, failed = [];
    for (var i = 0; i < qs.length; i++) {
      var body = Object.assign({}, qs[i]); delete body.why;
      try {
        (await tavily(net, opts.searchKey, body)).forEach(function (r) { var k = bareUrl(r.url); if (!seen[k]) { seen[k] = 1; results.push(r); } });
      } catch (e) {
        if (e.fatal) throw e;
        failed.push(qs[i].why + ': ' + e.message);
      }
    }
    if (!results.length && failed.length) throw new Error('The web search failed (' + failed.join('; ') + ')');
    var judged = null, why = '';
    if (results.length) {
      try { judged = await judgeResults(net, opts, judgePrompt(ctx, results.slice(0, 30))); } catch (e) { why = e.message; }
    }
    var out = tidyAdverts(judged && judged.json ? judged.json : guessAdverts(ctx, results), results);
    if (!judged || !judged.json) out.notes = (out.notes ? out.notes + ' ' : '') + (why ? '(The AI could not check the results: ' + why + ')' : '');
    // other pages: only those about the same street (a search also returns other houses nearby)
    var street = String(ctx.street || '').toLowerCase();
    out.pages = out.pages.filter(function (pg) {
      var r = results.filter(function (x) { return x.url === pg.url; })[0];
      return street && r && (r.title + ' ' + r.content + ' ' + r.url).toLowerCase().replace(/-/g, ' ').indexOf(street) >= 0;
    });
    out.by = 'Web search';
    out.searched = qs.length - failed.length;
    return out;
  }

  /**
   * opts: {searchKey, geminiKey, geminiModel, claudeKey, claudeModel}; ctx: {address, street, postcode, nation}.
   * The free web search key first; then Gemini's own Google Search (free only where Google still allows it); then Claude.
   */
  async function findAdvert(net, opts, ctx) {
    var out, first = null;
    if (opts.searchKey) {
      try { out = await findAdvertTavily(net, opts, ctx); } catch (e) { first = e; }
    }
    if (!out) {
      try {
        if (opts.geminiKey) out = await findAdvertGemini(net, opts.geminiKey, ctx, opts.geminiModel);
        else if (opts.claudeKey) out = await findAdvertClaude(net, opts.claudeKey, ctx, opts.claudeModel);
      } catch (e) {
        if (first) throw first;
        if (opts.geminiKey && e.tried) throw new Error('Google\'s search is not free with this Gemini key. Add a free web search key in Settings (1,000 searches a month, no card) and the check will find the advert. (' + e.tried.join('; ') + ')');
        throw e;
      }
      if (!out && first) throw first;
      if (!out) throw new Error('Add a free web search key or a Gemini key in Settings to search for the advert.');
    }
    out.address = ctx.address;
    out.checkedAt = new Date().toISOString();
    return out;
  }

  function modelName(id) {
    var m = MODELS.concat(GEMINI_MODELS, OPENAI_MODELS).filter(function (x) { return x.id === id; })[0];
    if (m) return m.name;
    var g = /^gemini-([\d.]+)-(flash|pro)(-lite)?$/.exec(id || '');
    return g ? 'Gemini ' + g[1] + ' ' + (g[2] === 'pro' ? 'Pro' : 'Flash') + (g[3] ? '-Lite' : '') : id;
  }

  var api = {
    GEMINI_MODELS: GEMINI_MODELS, DEFAULT_GEMINI: DEFAULT_GEMINI, PROVIDERS: PROVIDERS, buildGeminiRequest: buildGeminiRequest,
    OPENAI_MODELS: OPENAI_MODELS, DEFAULT_OPENAI: DEFAULT_OPENAI, buildOpenAIRequest: buildOpenAIRequest, openaiFromStream: openaiFromStream, parseOpenAIResponse: parseOpenAIResponse, openaiError: openaiError, writeReportOpenAI: writeReportOpenAI,
    parseGeminiResponse: parseGeminiResponse, geminiError: geminiError, writeReportGemini: writeReportGemini, writeReportWith: writeReportWith, modelName: modelName,
    parseSSE: parseSSE, claudeFromStream: claudeFromStream, geminiFromStream: geminiFromStream, writingShare: writingShare,
    MODELS: MODELS, DEFAULT_MODEL: DEFAULT_MODEL, SECTIONS: SECTIONS, SYSTEM: SYSTEM, REPORT_TOOL: REPORT_TOOL,
    compactData: compactData, buildRequest: buildRequest, parseResponse: parseResponse, tidyReport: tidyReport, publicWords: publicWords,
    apiError: apiError, writeReport: writeReport, money: money,
    findAdvert: findAdvert, findAdvertTavily: findAdvertTavily, searchQueries: searchQueries, guessAdverts: guessAdverts, isSearchKey: isSearchKey, tidyAdverts: tidyAdverts, searchRefusal: searchRefusal, jsonIn: jsonIn, advertPrompt: advertPrompt, siteOf: siteOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AI = api;
})(typeof window !== 'undefined' ? window : this);
