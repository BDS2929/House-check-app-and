/*
 * The AI step: everything the checks found, plus the screenshots, goes to the AI with the
 * assessment method (based on the Ingleby Paddocks pre-offer assessment). The AI answers by
 * filling in a fixed report form, so the app always gets the same structure back.
 * Two providers: Google Gemini (free tier, for testing and the free version) and Claude
 * (paid, for the paid version). Both get the same method, data, screenshots and form.
 */
(function (root) {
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
  var PROVIDERS = { gemini: 'Google Gemini (free)', claude: 'Claude (paid)' };

  var SECTIONS = [
    'Listing and sale history',
    'Layout and floor plan',
    'Energy and construction',
    'Planning: this house',
    'Planning: postcode and neighbours',
    'Flood risk',
    'Ground and environment',
    'Designations and restrictions',
    'Value and market',
    'Fit with what you are looking for'
  ];

  var SYSTEM = [
    'You are a careful UK property analyst writing a pre-offer desk assessment of one house for a home buyer in England or Wales.',
    'The buyer is intelligent but not a surveyor or lawyer. Write in British English, plain words, short sentences. No jargon without a few words of explanation.',
    '',
    'WHAT YOU RECEIVE',
    '- Data the app collected from official sources: HM Land Registry Price Paid Data (sales), PlanIt (an aggregator of council planning registers), planning.data.gov.uk (designations), Environment Agency flood risk maps (rivers and sea; surface water), flood warning areas and historic landfill sites.',
    '- Screenshots the buyer added: the Rightmove or Zoopla listing (description, key features, price history), the floor plan, the EPC, and anything else (council planning register pages, flood maps, notes).',
    '- The buyer\'s own notes and, if given, what they are looking for.',
    '',
    'METHOD',
    '1. Identify the house. Confirm the address, type, bedrooms, bathrooms, tenure, council tax band, EPC rating and floor area from the screenshots and data. If the screenshots seem to show a different house from the address, say so first.',
    '2. Listing and sale history. From the listing screenshots and Land Registry: asking price and qualifier, date first listed, reductions, relistings, agent, every past sale with date and price, and the gain from the last sale to today\'s asking price. Market signals (time on market, reductions, fallen-through sale, change of agent) and what each means for negotiation.',
    '3. Layout and floor plan. Make a room table from the floor plan (room, dimensions, area in m2 you calculate). Check bedroom sizes against the nationally described space standard: single at least 7.5 m2 and 2.15 m wide; double at least 11.5 m2 (main double at least 2.75 m wide, others 2.55 m). Say plainly if the listing overstates bedrooms. Reconcile the floor plan total with the EPC floor area; floor plan totals often include garages and stores. A garage under about 2.6 m inside width is storage, not parking. Comment on practicality, storage, utility, downstairs WC, home office, flow and light, and orientation where the compass or photos show it.',
    '4. Energy and construction. From the EPC: rating and potential, wall, roof, floor and window descriptions, heating and hot water, fuel (mains gas, LPG, oil, electric), renewables, and the recommendations. EPC entries marked "assumed" were not inspected. Estimate the build period and construction type, and flag anything non-standard for lending and insurance. For LPG or oil, ask whether the tank is owned or leased and for a year of bills. Note what a heat pump or solar panels would involve if relevant.',
    '5. Planning at the house. List every application for this house (from the data and any screenshots): reference, what it was, decision and date. Explain what each means: extensions approved (built or not?), refusals and why, conditions (for example removal of permitted development rights; that does not remove Part 14 rights for solar panels and heat pumps by itself), certificates of lawful use, enforcement, trees. Plot numbers in old permissions often differ from house numbers; say if a record may belong to another house. Say "needs planning permission", not "prohibited".',
    '6. Planning around the postcode. What neighbours have done (extensions, loft conversions, refusals), which shows what the council allows. Applications next door or on adjoining land that change noise, smell, traffic or views (farm buildings, new accesses, barn conversions, telecoms masts). Larger schemes within 2 km: what, where, status, and the likely effect on traffic, schools and views. PlanIt can miss older records and building control records: say so and ask for council register screenshots if the house\'s own history looks thin.',
    '7. Flood risk. Use the Environment Agency results, not commercial postcode ratings. Report rivers and sea and surface water separately: the band at the house, and how close the nearest mapped flood area is. Flood Zone 1 homes can still suffer surface water or sewer flooding and flooded access roads; say whether the surroundings suggest that. Mention flood warning areas nearby. Note that homes built from 2009 are not covered by Flood Re, so insurance can cost more.',
    '8. Ground and environment. Historic landfill within 1 km (distance and what it means; under about 250 m is worth asking the environmental search about). Past land use clues (quarries, gravel pits, industry, farms). Radon and ground stability are not checked by the app: say which checks the solicitor\'s searches and the surveyor should cover. Main roads, railways, airfields, pylons, sewage works or farms if the data or screenshots show them.',
    '9. Designations and restrictions. Conservation area, listed building, Article 4 direction, tree preservation orders, green belt, National Landscape, and what each means for alterations, solar panels, windows and trees. If none apply, say so in one line. An empty result does not prove there are none; coverage varies by council.',
    '10. Value and market. Use Land Registry sales: this house\'s last sale, same-postcode sales, and nearby sales of the same type in the last 3 years. Give an indicative range only when the evidence supports it, otherwise say what is missing. Size-adjust: smaller houses sell for more per m2. This is not a valuation; the lender\'s valuer and the surveyor give the formal figure.',
    '11. Fit. If the buyer said what they are looking for, check the house against each point. Otherwise say "Not given" in one line.',
    '',
    'RULES',
    '- Only state facts that the data or screenshots show, and name the source for each (for example "Land Registry", "EPC screenshot", "PlanIt 22/01903/F", "EA flood map"). If something was not checked or is unclear, say so and put it in still_needed. Never invent prices, dates, references or room sizes.',
    '- Separate fact from your judgement ("This suggests…").',
    '- Pros and cons come first and matter most: the 3 to 8 most important points each way, specific to this house, each with the evidence and why it matters. Rank them, most important first. Rate each con High, Medium or Low.',
    '- Section ratings: Good, Watch, Concern, or Not checked (when there was no data for it).',
    '- Questions: specific questions for the estate agent or seller, for the solicitor (searches, title, planning compliance, building control sign-off, covenants, management charges) and for the surveyor.',
    '- still_needed: each item says what to get, why it matters, and the exact phone steps (which site, what to tap, what to capture). Typical items: the council planning register search for the address (both planning and building control), the EPC, the floor plan, the listing\'s price history, the EA long term flood risk page.',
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
        value: { type: 'object', properties: { low: { type: ['number', 'null'] }, high: { type: ['number', 'null'] }, central: { type: ['number', 'null'] }, basis: STR, confidence: { type: 'string', enum: ['High', 'Medium', 'Low', 'None'] } }, required: ['basis', 'confidence'] },
        sections: { type: 'array', items: { type: 'object', properties: { title: { type: 'string', enum: SECTIONS }, rating: { type: 'string', enum: ['Good', 'Watch', 'Concern', 'Not checked'] }, summary: STR, findings: { type: 'array', items: { type: 'object', properties: { text: STR, source: STR }, required: ['text'] } } }, required: ['title', 'rating', 'summary'] } },
        questions: { type: 'object', properties: { agent: { type: 'array', items: STR }, solicitor: { type: 'array', items: STR }, surveyor: { type: 'array', items: STR } } },
        still_needed: { type: 'array', items: { type: 'object', properties: { item: STR, why: STR, how: STR }, required: ['item', 'how'] } }
      },
      required: ['headline', 'verdict', 'confidence', 'pros', 'cons', 'key_facts', 'sections', 'questions', 'still_needed', 'value']
    }
  };

  /* ------------------------------------------------------------------ the data as compact text */

  function money(n) { return n == null || isNaN(n) ? '?' : '£' + Math.round(n).toLocaleString('en-GB'); }
  function cut(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function line(parts) { return parts.map(function (p) { return p == null || p === '' ? '-' : p; }).join(' | '); }

  function compactData(data, input) {
    var out = [], h = input.house || {};
    out.push('HOUSE: ' + [h.name, h.number, h.street].filter(Boolean).join(', ') + ' – postcode ' + (data.postcode || input.postcode) + (data.address ? ' (Land Registry address: ' + data.address.line1 + ', ' + data.address.town + ')' : ''));
    if (data.location) {
      var l = data.location;
      out.push('LOCATION: ' + [l.parish && 'parish ' + l.parish, l.ward && 'ward ' + l.ward, l.district, l.county, l.region].filter(Boolean).join(', ') + ' (' + l.lat.toFixed(5) + ', ' + l.lng.toFixed(5) + ')');
    }
    if (input.link) out.push('LISTING LINK (not opened by the app): ' + input.link);
    if (input.notes) out.push('BUYER\'S NOTES ON THIS HOUSE: ' + cut(input.notes, 1500));
    out.push('WHAT THE BUYER IS LOOKING FOR: ' + (input.criteria ? cut(input.criteria, 1500) : 'Not given'));
    out.push('CHECKED ON: ' + (data.checkedAt || '').slice(0, 10));

    var s = data.sales;
    out.push('');
    if (s) {
      out.push('SALES OF THIS HOUSE (HM Land Registry): ' + (s.house.length ? '' : 'none matched the house number/name in this postcode'));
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
      out.push('PLANNING APPLICATIONS MATCHED TO THIS HOUSE (PlanIt; ref | received | type | outcome | decided | description | council link):');
      if (!p.house.length) out.push('none matched');
      p.house.forEach(function (a) { out.push(row(a) + ' | address: ' + cut(a.address, 120)); });
      out.push('OTHER APPLICATIONS IN THE SAME POSTCODE:');
      if (!p.postcode.length) out.push('none');
      p.postcode.forEach(function (a) { out.push(row(a) + ' | address: ' + cut(a.address, 120)); });
      out.push('NEIGHBOURS WITHIN 250 m (nearest first; distance | ref | address | received | outcome | description):');
      p.nearby.slice(0, 45).forEach(function (a) { out.push(line([a.distanceM != null ? a.distanceM + ' m' : '', a.ref, cut(a.address, 90), a.received, [a.state, a.decision].filter(Boolean).join(' / '), cut(a.description, 200)])); });
      out.push('LARGER DEVELOPMENTS WITHIN 2 km in the last 8 years (new homes, farms, quarries, industry, roads, masts; size | ref | address | received | outcome | description):');
      if (!(p.major || []).length) out.push(p.majorError ? 'not available: ' + p.majorError : 'none found');
      (p.major || []).slice(0, 50).forEach(function (a) { out.push(line([a.size, a.ref, cut(a.address, 90), a.received, [a.state, a.decision].filter(Boolean).join(' / '), cut(a.description, 220)])); });
      if (p.council) out.push('Council: ' + p.council);
    } else out.push('PLANNING: not available (check failed)');

    var e = data.epc;
    if (e) {
      out.push('');
      if (e.raw) out.push('EPC (government register): the answer could not be read');
      else if (!e.latest) out.push('EPC (government register): no certificate matched this house (' + e.count + ' in the postcode)');
      else {
        var c = e.latest;
        out.push('EPC FOR THIS HOUSE (government register, certificate ' + c.certificate + ', ' + c.date + '): rated ' + c.band + (c.score != null ? ' (' + c.score + ')' : '') + ', potential ' + c.potentialBand + (c.potentialScore != null ? ' (' + c.potentialScore + ')' : '') + (c.floorArea ? ', total floor area ' + c.floorArea + ' m2' : ''));
        out.push('EPC DETAILS: ' + cut(Object.keys(c.details).map(function (k) { return k + ': ' + c.details[k]; }).join('; '), 3500));
        if (e.house.length > 1) out.push('EARLIER EPCs FOR THIS HOUSE: ' + e.house.slice(1).map(function (x) { return x.date + ' ' + x.band + (x.score != null ? ' (' + x.score + ')' : ''); }).join('; '));
      }
    }

    var d = data.designations;
    out.push('');
    if (d) {
      var dl = function (e) { var extra = Object.keys(e).filter(function (k) { return ['dataset', 'label', 'name', 'reference', 'distanceM'].indexOf(k) < 0; }).map(function (k) { return k + ': ' + e[k]; }).join('; '); return line([e.label, e.name, e.reference, e.distanceM != null ? e.distanceM + ' m' : '', extra]); };
      out.push('DESIGNATIONS AT THE HOUSE (planning.data.gov.uk): ' + (d.here.length ? '' : 'none found'));
      d.here.forEach(function (e) { out.push(dl(e)); });
      out.push('DESIGNATIONS WITHIN 250 m: ' + (d.near.length ? '' : d.nearError ? 'not available' : 'none found'));
      d.near.forEach(function (e) { out.push(dl(e)); });
    } else out.push('DESIGNATIONS: not available (check failed)');

    var f = data.flood;
    out.push('');
    if (f) {
      out.push('FLOOD RISK (Environment Agency National Flood Risk Assessment maps):');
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
      out.push('HISTORIC LANDFILL SITES within 1 km (Environment Agency): ' + (data.landfill.length ? '' : 'none found'));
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
  function tidyReport(r) {
    r = r || {};
    r.headline = r.headline || '';
    r.verdict = r.verdict || 'Not enough information';
    r.confidence = r.confidence || 'Low';
    r.pros = arr(r.pros); r.cons = arr(r.cons); r.key_facts = arr(r.key_facts);
    r.price_history = arr(r.price_history); r.rooms = arr(r.rooms); r.sections = arr(r.sections); r.still_needed = arr(r.still_needed);
    r.questions = r.questions || {};
    ['agent', 'solicitor', 'surveyor'].forEach(function (k) { r.questions[k] = arr(r.questions[k]); });
    r.value = r.value || { basis: '', confidence: 'None' };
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
      throw new Error(apiError(res.status, res.body));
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
      throw new Error(geminiError(res.status, res.body));
    }
    throw new Error('Gemini did not accept the request.');
  }

  /** One entry point for both providers. opts: {provider, key, model} */
  async function writeReportWith(net, opts, data, input, wait, onProgress) {
    if (opts.provider === 'claude') return writeReport(net, opts.key, buildRequest(data, input, opts.model || DEFAULT_MODEL), wait, onProgress);
    return writeReportGemini(net, opts.key, data, input, opts.model || DEFAULT_GEMINI, wait, onProgress);
  }

  /** Roughly how many bytes a finished streamed report takes, to turn bytes received into a share. */
  var EXPECTED_BYTES = { gemini: 26000, claude: 52000 };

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

  function modelName(id) {
    var m = MODELS.concat(GEMINI_MODELS).filter(function (x) { return x.id === id; })[0];
    return m ? m.name : id;
  }

  var api = {
    GEMINI_MODELS: GEMINI_MODELS, DEFAULT_GEMINI: DEFAULT_GEMINI, PROVIDERS: PROVIDERS, buildGeminiRequest: buildGeminiRequest,
    parseGeminiResponse: parseGeminiResponse, geminiError: geminiError, writeReportGemini: writeReportGemini, writeReportWith: writeReportWith, modelName: modelName,
    parseSSE: parseSSE, claudeFromStream: claudeFromStream, geminiFromStream: geminiFromStream, writingShare: writingShare,
    MODELS: MODELS, DEFAULT_MODEL: DEFAULT_MODEL, SECTIONS: SECTIONS, SYSTEM: SYSTEM, REPORT_TOOL: REPORT_TOOL,
    compactData: compactData, buildRequest: buildRequest, parseResponse: parseResponse, tidyReport: tidyReport,
    apiError: apiError, writeReport: writeReport, money: money
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AI = api;
})(typeof window !== 'undefined' ? window : this);
