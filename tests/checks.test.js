// Run with: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../app/src/main/assets/checks.js');
const AI = require('../app/src/main/assets/ai.js');
global.btoa = (s) => Buffer.from(s, 'binary').toString('base64');
global.atob = (s) => Buffer.from(s, 'base64').toString('binary');
const P = require('../app/src/main/assets/pdf.js');

test('postcodes are tidied and checked', () => {
  assert.equal(C.normPostcode('ab13fe'), 'AB1 3FE');
  assert.equal(C.normPostcode(' sw1a 1aa '), 'SW1A 1AA');
  assert.equal(C.normPostcode('AB20 1TT'), 'AB20 1TT');
  assert.equal(C.normPostcode('Middleton'), '');
  assert.equal(C.normPostcode('AB1'), '');
});

test('addresses are matched to the house', () => {
  const h = { number: '4', name: '', street: 'Orchard Way' };
  assert.equal(C.matchesHouse('4 Orchard Way, Littlebrook, Middleton AB1 3FE', h), true);
  assert.equal(C.matchesHouse('14 Orchard Way, Littlebrook', h), false);
  assert.equal(C.matchesHouse('Plot 4, Orchard Way, Littlebrook', h), false);
  assert.equal(C.matchesHouse('4 Station Road, Littlebrook', h), false);
  const named = { number: '4', name: 'The Willows', street: 'Orchard Way' };
  assert.equal(C.matchesHouse('The Willows, Orchard Way, Littlebrook', named), true);
  assert.equal(C.matchesHouse('THE WILLOWS, 4, ORCHARD WAY, LITTLEBROOK', named), true);
  assert.equal(C.matchesHouse('Willows Cottage, Orchard Way', { name: 'The Willows', street: 'Orchard Way' }), false);
  assert.equal(C.matchesHouse('The Willows Orchard Way', { name: 'The Willows', street: 'Orchard Way' }), true);
  assert.equal(C.matchesHouse('Old Mill House, Orchard Way', { name: 'Old Mill House' }), true);
  assert.equal(C.matchesHouse('Rose Cottage, High Street', { name: 'Rose Cottage', street: '' }), true);
  // without a street, a number alone still matches
  assert.equal(C.matchesHouse('4 Orchard Way', { number: '4' }), true);
  // flat numbers
  assert.equal(C.matchesHouse('Flat 4, 10 High Street', { number: '10', street: 'High Street' }), true);
  assert.equal(C.matchesHouse('Flat 4, 10 High Street', { number: '4', street: 'High Street' }), false);
  // street abbreviations
  assert.equal(C.matchesHouse('12 Main Rd, Yarnton', { number: '12', street: 'Main Road' }), true);
});

test('distances and circles', () => {
  const d = C.distanceM(51.85, -1.3, 51.851, -1.3);
  assert.ok(Math.abs(d - 111) < 2, 'about 111 m per thousandth of a degree of latitude');
  const box = C.boxAround(51.85, -1.3, 100);
  assert.ok(Math.abs(C.distanceM(51.85, box.w, 51.85, box.e) - 200) < 2);
  assert.match(C.circleWkt(51.85, -1.3, 250), /^POLYGON\(\(-1\.\d+ 51\.\d+, /);
});

test('polygon distance: inside is 0, outside is the gap', () => {
  const lat = 51.85, lng = -1.3;
  const sq = (half) => { const b = C.boxAround(lat, lng, half); return { type: 'Polygon', coordinates: [[[b.w, b.s], [b.e, b.s], [b.e, b.n], [b.w, b.n], [b.w, b.s]]] }; };
  assert.equal(C.polygonDistance(sq(50), lat, lng), 0);
  // a square 100 m to the east, 40 m wide
  const b = C.boxAround(lat, lng + 120 / (111320 * Math.cos(lat * Math.PI / 180)), 20);
  const east = { type: 'MultiPolygon', coordinates: [[[[b.w, b.s], [b.e, b.s], [b.e, b.n], [b.w, b.n], [b.w, b.s]]]] };
  assert.ok(Math.abs(C.polygonDistance(east, lat, lng) - 100) < 2);
  // a hole around the point
  const outer = C.boxAround(lat, lng, 200), hole = C.boxAround(lat, lng, 30);
  const ring = (x) => [[x.w, x.s], [x.e, x.s], [x.e, x.n], [x.w, x.n], [x.w, x.s]];
  assert.ok(C.polygonDistance({ type: 'Polygon', coordinates: [ring(outer), ring(hole)] }, lat, lng) > 25);
});

test('flood map pixels', () => {
  const size = 121, mpp = 300 / size, rgba = new Uint8ClampedArray(size * size * 4);
  // nothing coloured
  let r = C.analyseFloodPixels(rgba, size, size, mpp);
  assert.deepEqual([r.atHouse, r.nearestM, r.within50mPct], [false, null, 0]);
  // a coloured band 20 pixels (about 50 m) east of the centre
  for (let y = 0; y < size; y++) for (let x = 80; x < 90; x++) { const i = (y * size + x) * 4; rgba[i] = 30; rgba[i + 1] = 90; rgba[i + 2] = 200; rgba[i + 3] = 255; }
  r = C.analyseFloodPixels(rgba, size, size, mpp);
  assert.equal(r.atHouse, false);
  assert.ok(r.nearestM >= 48 && r.nearestM <= 52, 'nearest ' + r.nearestM);
  // colour the centre
  const c = (60 * size + 60) * 4; rgba[c + 3] = 255;
  r = C.analyseFloodPixels(rgba, size, size, mpp);
  assert.equal(r.atHouse, true);
  assert.equal(r.nearestM, 0);
});

const SPARQL = {
  head: { vars: ['paon', 'saon', 'street', 'town', 'postcode', 'amount', 'date', 'ptype', 'estate', 'newBuild', 'category'] },
  results: {
    bindings: [
      { paon: { value: 'THE WILLOWS, 4' }, street: { value: 'ORCHARD WAY' }, town: { value: 'MIDDLETON' }, postcode: { value: 'AB1 3FE' }, amount: { value: '625000' }, date: { value: '2017-05-26' }, ptype: { value: 'http://landregistry.data.gov.uk/def/common/detached' }, estate: { value: 'http://landregistry.data.gov.uk/def/common/freehold' }, newBuild: { value: 'false' }, category: { value: 'http://landregistry.data.gov.uk/def/ppi/standardPricePaidTransaction' } },
      { paon: { value: '4' }, street: { value: 'ORCHARD WAY' }, town: { value: 'MIDDLETON' }, postcode: { value: 'AB1 3FE' }, amount: { value: '485000' }, date: { value: '2008-03-14' }, ptype: { value: 'http://landregistry.data.gov.uk/def/common/detached' }, estate: { value: 'http://landregistry.data.gov.uk/def/common/freehold' }, newBuild: { value: 'true' }, category: { value: 'http://landregistry.data.gov.uk/def/ppi/standardPricePaidTransaction' } },
      { paon: { value: '2' }, street: { value: 'ORCHARD WAY' }, town: { value: 'MIDDLETON' }, postcode: { value: 'AB1 3FE' }, amount: { value: '710000' }, date: { value: '2021-09-01' }, ptype: { value: 'http://landregistry.data.gov.uk/def/common/detached' }, estate: { value: 'http://landregistry.data.gov.uk/def/common/freehold' }, newBuild: { value: 'false' }, category: { value: 'http://landregistry.data.gov.uk/def/ppi/additionalPricePaidTransaction' } },
      // the same row twice (it happens with OPTIONAL joins) is kept once
      { paon: { value: '2' }, street: { value: 'ORCHARD WAY' }, town: { value: 'MIDDLETON' }, postcode: { value: 'AB1 3FE' }, amount: { value: '710000' }, date: { value: '2021-09-01' }, ptype: { value: 'http://landregistry.data.gov.uk/def/common/detached' }, category: { value: 'http://landregistry.data.gov.uk/def/ppi/additionalPricePaidTransaction' } }
    ]
  }
};

test('Land Registry answers are read and summarised', () => {
  const q = C.sparqlSales(['ab13fe', 'AB1 3FF'], '2023-12-14');
  assert.match(q, /VALUES \?postcode \{ "AB1 3FE"\^\^xsd:string "AB1 3FF"\^\^xsd:string \}/);
  assert.match(q, /FILTER \(\?date >= "2023-12-14"\^\^xsd:date\)/);
  const sales = C.parseSales(SPARQL);
  assert.equal(sales.length, 3);
  assert.deepEqual(sales[0], { date: '2017-05-26', price: 625000, paon: 'THE WILLOWS, 4', saon: '', street: 'ORCHARD WAY', town: 'MIDDLETON', postcode: 'AB1 3FE', type: 'Detached', tenure: 'Freehold', newBuild: false, standard: true });
  assert.equal(sales[2].standard, false);
  const s = C.summariseSales(sales, sales, { number: '4', name: 'The Willows', street: 'Orchard Way' });
  assert.equal(s.house.length, 2, 'both sales of number 4 / The Willows');
  assert.equal(s.byType[0].type, 'Detached');
  assert.equal(s.byType[0].count, 2, 'the additional (non-standard) sale is left out of the medians');
  assert.equal(C.median([3, 1, 2]), 2);
  assert.equal(C.median([4, 1, 2, 3]), 3);
});

const PLANIT = {
  total: 4, from: 0, to: 4,
  records: [
    { name: 'Mid District/22/01903/F', uid: '22/01903/F', area_name: 'Mid District', address: 'The Willows 4 Orchard Way Littlebrook Middleton AB1 3FE', postcode: 'AB1 3FE', description: 'Single storey rear extension', app_type: 'Full', app_state: 'Permitted', app_size: 'Small', start_date: '2022-06-01', decided_date: '2022-08-01', url: 'https://planning.example-council.gov.uk/Planning/Display/22/01903/F', link: 'https://www.planit.org.uk/planapplic/Mid District/22/01903/F/', distance: 0.004, other_fields: { application_type: 'Householder', decision: 'Approve' } },
    { name: 'Mid District/17/02133/CLUE', uid: '17/02133/CLUE', area_name: 'Mid District', address: '2 Orchard Way Littlebrook AB1 3FE', postcode: 'AB1 3FE', description: 'Certificate of lawful use: office as dwelling', app_type: 'Other', app_state: 'Permitted', start_date: '2017-09-01', distance: 0.03 },
    { name: 'Mid District/24/00001/F', uid: '24/00001/F', area_name: 'Mid District', address: 'Littlebrook Farm, Littlebrook AB1 3AY', postcode: 'AB1 3AY', description: 'New livestock building', app_type: 'Full', app_state: 'Undecided', start_date: '2024-01-10', distance: 0.12 },
    { name: 'Mid District/08/00250/F', uid: '08/00250/F', area_name: 'Mid District', address: 'Plot 4 Land at Orchard Way Littlebrook', description: 'Erection of dwelling', app_type: 'Full', app_state: 'Permitted', start_date: '2008-02-01', distance: 0.01 }
  ]
};

test('planning applications are grouped by house, postcode and neighbours', () => {
  const apps = PLANIT.records.map(C.cleanApp);
  assert.equal(apps[0].ref, '22/01903/F');
  assert.equal(apps[0].distanceM, 4);
  assert.equal(apps[0].decision, 'Approve');
  assert.equal(apps[0].sourceType, 'Householder');
  const g = C.groupPlanning(apps, { number: '4', name: 'The Willows', street: 'Orchard Way' }, 'AB1 3FE');
  assert.deepEqual(g.house.map((a) => a.ref), ['22/01903/F']);
  assert.deepEqual(g.postcode.map((a) => a.ref), ['17/02133/CLUE']);
  assert.deepEqual(g.nearby.map((a) => a.ref).sort(), ['08/00250/F', '24/00001/F']);
  assert.match(C.planitUrl({ pcode: 'AB1 3FE', krad: '0.25' }), /^https:\/\/www\.planit\.org\.uk\/api\/applics\/json\?pcode=AB1%203FE&krad=0\.25$/);
});

test('designations are cleaned', () => {
  const e = C.cleanEntity({ 'entry-date': '2026-01-24', 'start-date': '1975-05-29', 'end-date': '', entity: 44014519, name: 'Riverside Conservation Area', dataset: 'conservation-area', typology: 'geography', reference: 'CONARA/007', prefix: 'conservation-area', 'organisation-entity': 383, geometry: 'MULTIPOLYGON (((-1.36 51.85, …)))', point: 'POINT (-1.356387 51.848768)', quality: 'authoritative', 'documentation-url': 'https://www.westoxon.gov.uk/x' }, 51.8478, -1.3535);
  assert.equal(e.label, 'Conservation area');
  assert.equal(e.name, 'Riverside Conservation Area');
  assert.equal(e['documentation-url'], 'https://www.westoxon.gov.uk/x');
  assert.equal(e.geometry, undefined);
  assert.equal(e.distanceM, undefined, 'an area gets no centre distance');
  const lb = C.cleanEntity({ dataset: 'listed-building', name: 'Littlebrook Bridge', point: 'POINT (-1.3052 51.8560)' }, 51.8563, -1.3071);
  assert.ok(lb.distanceM > 100 && lb.distanceM < 160, String(lb.distanceM));
});

test('flood answers: the band whatever the field is called', () => {
  assert.equal(C.bandFrom({ risk_band: 'Medium', id: 3 }), 'Medium');
  assert.equal(C.bandFrom({ prob_4band: 'very low' }), 'Very low');
  assert.equal(C.bandFrom({ some: 'x' }), '');
  assert.deepEqual(C.parseFloodInfo({ type: 'FeatureCollection', features: [] }).band, 'Very low or none');
  assert.equal(C.parseFloodInfo({ features: [{ properties: { risk_band: 'Low' } }, { properties: { risk_band: 'High' } }] }).band, 'High');
  assert.match(C.wmsUrl(C.EA.surface, 'GetFeatureInfo', { w: -1.31, s: 51.85, e: -1.30, n: 51.86 }, 101, '&i=50&j=50'),
    /nafra2-risk-of-flooding-from-surface-water\/wms\?service=WMS&version=1\.3\.0&request=GetFeatureInfo&layers=rofsw&styles=&crs=CRS:84&bbox=-1\.310000,51\.850000,-1\.300000,51\.860000&width=101&height=101&i=50&j=50$/);
});

test('landfill sites get a distance and a name', () => {
  const lat = 51.85, lng = -1.3, b = C.boxAround(lat, lng + 300 / (111320 * Math.cos(lat * Math.PI / 180)), 50);
  const out = C.parseLandfill({ features: [{ properties: { site_name: 'Old Gravel Pit', lic_hold: 'X', OBJECTID: 7, last_input: '1979-01-01' }, geometry: { type: 'Polygon', coordinates: [[[b.w, b.s], [b.e, b.s], [b.e, b.n], [b.w, b.n], [b.w, b.s]]] } }] }, lat, lng);
  assert.equal(out[0].name, 'Old Gravel Pit');
  assert.ok(Math.abs(out[0].distanceM - 250) < 3, String(out[0].distanceM));
  assert.equal(out[0].info.OBJECTID, undefined);
});

function stubNet(overrides) {
  const calls = [];
  const fn = async (spec) => {
    calls.push(spec);
    const u = spec.url;
    for (const [re, res] of overrides) if (re.test(u)) return typeof res === 'function' ? res(spec) : res;
    return { status: 404, body: '' };
  };
  fn.calls = calls;
  return fn;
}

const ok = (obj) => ({ status: 200, body: JSON.stringify(obj) });

test('all checks run, and a failing source does not stop the others', async () => {
  const net = stubNet([
    [/api\.postcodes\.io\/postcodes\/AB13FE/, ok({ status: 200, result: { postcode: 'AB1 3FE', latitude: 51.8563, longitude: -1.3071, admin_district: 'Mid District', parish: 'Northfield', admin_ward: 'Northfield & Wychwood', region: 'South East' } })],
    [/api\.postcodes\.io\/postcodes\?lon=/, ok({ status: 200, result: [{ postcode: 'AB1 3FE', distance: 0 }, { postcode: 'AB1 3AY', distance: 300 }] })],
    [/landregistry/, ok(SPARQL)],
    [/planit/, ok(PLANIT)],
    [/planning\.data\.gov\.uk/, ok({ entities: [], count: 0 })],
    [/request=GetFeatureInfo/, ok({ type: 'FeatureCollection', features: [] })],
    [/flood-monitoring/, ok({ items: [{ label: 'River Mid District at Littlebrook', riverOrSea: 'River Mid District', notation: '061FWF23Littlebrook' }] })],
    [/historic-landfill/, { status: 500, body: 'Server error' }]
  ]);
  const steps = [];
  const data = await C.runAll({ house: { number: '4', name: 'The Willows', street: 'Orchard Way' }, postcode: 'ab1 3fe' },
    { net, onStep: (id, s) => steps.push(id + ':' + s), pause: async () => {}, now: Date.parse('2026-12-14') });
  assert.equal(data.location.district, 'Mid District');
  assert.equal(data.sales.house.length, 2);
  assert.equal(data.planning.house.length, 1);
  assert.equal(data.flood.rivers.band, 'Very low or none');
  assert.equal(data.flood.areas[0].river, 'River Mid District');
  assert.equal(data.landfill, null);
  assert.equal(data.steps.landfill.state, 'fail');
  assert.ok(steps.includes('flood:ok'));
  // PlanIt is asked for the near search and the larger schemes
  assert.equal(net.calls.filter((c) => /planit/.test(c.url)).length, 2);
  // the Land Registry query is a form POST
  const lr = net.calls.find((c) => /landregistry/.test(c.url));
  assert.equal(lr.method, 'POST');
  assert.match(lr.body, /^query=PREFIX/);
});

test('a bad postcode stops early with a clear message', async () => {
  const net = stubNet([[/api\.postcodes\.io/, { status: 404, body: '{"status":404,"error":"Postcode not found"}' }]]);
  const data = await C.runAll({ house: { number: '1' }, postcode: 'ZZ9 9ZZ' }, { net, pause: async () => {} });
  assert.equal(data.location, null);
  assert.equal(data.steps.postcode.state, 'fail');
  assert.match(data.steps.postcode.text, /ZZ9 9ZZ was not found/);
});

test('the AI request has the method, the data and the screenshots', () => {
  const data = { postcode: 'AB1 3FE', checkedAt: '2026-12-14T10:00:00Z', location: { lat: 51.8563, lng: -1.3071, parish: 'Northfield', district: 'Mid District' },
    sales: C.summariseSales(C.parseSales(SPARQL), C.parseSales(SPARQL), { number: '4', name: 'The Willows' }),
    planning: Object.assign(C.groupPlanning(PLANIT.records.map(C.cleanApp), { number: '4', name: 'The Willows', street: 'Orchard Way' }, 'AB1 3FE'), { major: [] }),
    designations: { here: [], near: [] }, flood: { rivers: { source: 'Rivers and the sea', band: 'Very low or none', map: { atHouse: false, nearestM: null, within50mPct: 0 } }, surface: null, areas: [] }, landfill: [], steps: { landfill: { state: 'ok', text: '' } } };
  const input = { house: { number: '4', name: 'The Willows', street: 'Orchard Way' }, postcode: 'AB1 3FE', notes: 'LPG boiler', criteria: '4 bedrooms', images: { listing: [{ data: 'data:image/jpeg;base64,AAAA' }], floorplan: [], epc: [{ data: 'data:image/png;base64,BBBB', caption: 'part 1 of 2' }], other: [] } };
  const body = AI.buildRequest(data, input, 'claude-opus-5-5');
  assert.equal(body.model, 'claude-opus-5-5');
  assert.deepEqual(body.tool_choice, { type: 'tool', name: 'submit_report' });
  assert.equal(body.tools[0].name, 'submit_report');
  const content = body.messages[0].content;
  const text = content[0].text;
  assert.match(text, /SALES OF THIS HOUSE/);
  assert.match(text, /2017-05-26 \| £625,000 \| Detached \| Freehold/);
  assert.match(text, /22\/01903\/F/);
  // only the house number and the postcode are used: no notes, no wish list
  assert.doesNotMatch(text, /BUYER'S NOTES|LOOKING FOR/);
  assert.doesNotMatch(AI.SYSTEM, /indicative range only when/);
  assert.match(AI.SYSTEM, /Never give a valuation/);
  assert.ok(!AI.REPORT_TOOL.input_schema.properties.value && AI.REPORT_TOOL.input_schema.properties.restrictions);
  const imgs = content.filter((c) => c.type === 'image');
  assert.equal(imgs.length, 2);
  assert.equal(imgs[1].source.media_type, 'image/png');
  assert.ok(content.some((c) => c.type === 'text' && /Screenshot 2 – EPC: part 1 of 2/.test(c.text)));
  assert.match(AI.SYSTEM, /nationally described space standard/);
  // the request is plain JSON
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(body)));
});

test('Claude answers are read, and errors explained', () => {
  const out = AI.parseResponse({ model: 'claude-sonnet-5-5', stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 },
    content: [{ type: 'tool_use', name: 'submit_report', input: { headline: 'Good', verdict: 'Looks good', confidence: 'High', pros: [], cons: [], key_facts: [], value: { basis: 'x', confidence: 'Low' },
      sections: [{ title: 'Flood risk', rating: 'Good', summary: 's' }, { title: 'Listing and sale history', rating: 'Watch', summary: 's' }], questions: { agent: ['q'] }, still_needed: [] } }] });
  assert.equal(out.report.sections[0].title, 'Listing and sale history', 'sections in the method order');
  assert.deepEqual(out.report.questions.solicitor, []);
  assert.deepEqual(out.report.sections[1].findings, []);
  assert.throws(() => AI.parseResponse({ content: [{ type: 'text', text: 'hi' }], stop_reason: 'end_turn' }), /did not return a report/);
  assert.match(AI.apiError(401, '{}'), /key was not accepted/);
  assert.match(AI.apiError(400, '{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}'), /no credit/);
  assert.match(AI.apiError(529, ''), /busy/);
});

test('the report call retries once when Claude is busy', async () => {
  let n = 0;
  const net = async () => (++n === 1 ? { status: 529, body: '{"error":{"message":"Overloaded"}}' }
    : ok({ content: [{ type: 'tool_use', name: 'submit_report', input: { verdict: 'Looks good' } }], stop_reason: 'tool_use' }));
  const r = await AI.writeReport(net, 'sk-ant-test', { model: 'x' }, async () => {});
  assert.equal(n, 2);
  assert.equal(r.report.verdict, 'Looks good');
  await assert.rejects(AI.writeReport(net, '', {}), /API key/);
});

test('the PDF is a valid file with the report in it', () => {
  const r = AI.tidyReport({ headline: 'A good house – with “quotes” and £ signs.', verdict: 'Worth pursuing with checks', confidence: 'Medium',
    pros: [{ title: 'South garden', detail: 'Faces south.' }], cons: [{ title: 'LPG', detail: 'Expensive heating.', severity: 'Medium' }],
    key_facts: [{ label: 'Asking', value: '£800,000' }], sections: [{ title: 'Layout and floor plan', rating: 'Good', summary: 'Good flow.', findings: [{ text: 'Bed 4 is 7.1 m², below the standard.', source: 'Floor plan' }] }],
    rooms: [{ room: 'Kitchen', size: '5.2 x 4.1 m', area_m2: 21.3 }], value: { low: 700000, high: 760000, basis: 'Comparables.', confidence: 'Medium' } });
  const b64 = P.housePdf(r, { address: '4 Orchard Way, AB1 3FE', date: '14 Dec 2026', sources: ['Land Registry'] });
  const pdf = Buffer.from(b64, 'base64').toString('binary');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.ok(pdf.trim().endsWith('%%EOF'));
  assert.ok(pdf.includes('(South garden)'));
});

const GEM_DATA = { postcode: 'AB1 3FE', checkedAt: '2026-12-14T10:00:00Z', location: { lat: 51.85, lng: -1.3, parish: 'Northfield', district: 'Mid District' }, steps: {} };
const GEM_INPUT = { house: { number: '4' }, postcode: 'AB1 3FE', images: { listing: [{ data: 'data:image/jpeg;base64,AAAA' }], floorplan: [], epc: [], other: [] } };

test('Gemini gets the same method, data and screenshots', () => {
  const b = AI.buildGeminiRequest(GEM_DATA, GEM_INPUT, 'format');
  assert.match(b.systemInstruction.parts[0].text, /nationally described space standard/);
  assert.match(b.systemInstruction.parts[0].text, /Answer only with the completed report form as JSON/);
  assert.doesNotMatch(b.systemInstruction.parts[0].text, /submit_report/);
  const parts = b.contents[0].parts;
  assert.match(parts[0].text, /HOUSE: 4 – postcode AB1 3FE/);
  assert.deepEqual(parts.find((p) => p.inlineData).inlineData, { mimeType: 'image/jpeg', data: 'AAAA' });
  assert.match(parts[parts.length - 1].text, /as JSON that follows the report form/);
  assert.equal(b.generationConfig.responseFormat.text.mimeType, 'application/json');
  assert.equal(b.generationConfig.responseFormat.text.schema.properties.verdict.enum[0], 'Looks good');
  const j = AI.buildGeminiRequest(GEM_DATA, GEM_INPUT, 'json');
  assert.equal(j.generationConfig.responseMimeType, 'application/json');
  assert.ok(j.generationConfig.responseJsonSchema.properties.pros);
  const p = AI.buildGeminiRequest(GEM_DATA, GEM_INPUT, 'plain');
  assert.match(p.contents[0].parts.slice(-1)[0].text, /JSON Schema/);
});

test('Gemini answers are read, including fenced JSON, and limits explained', () => {
  const r = AI.parseGeminiResponse({ modelVersion: 'gemini-3.5-flash', usageMetadata: { promptTokenCount: 9000, candidatesTokenCount: 3000, thoughtsTokenCount: 500 },
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking…', thought: true }, { text: '```json\n{"verdict":"Proceed with caution","headline":"h","pros":[{"title":"a","detail":"b"}]}\n```' }] } }] });
  assert.equal(r.report.verdict, 'Proceed with caution');
  assert.equal(r.report.pros.length, 1);
  assert.deepEqual(r.usage, { input_tokens: 9000, output_tokens: 3500 });
  assert.throws(() => AI.parseGeminiResponse({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"a":' }] } }] }), /cut off/);
  assert.throws(() => AI.parseGeminiResponse({ promptFeedback: { blockReason: 'SAFETY' } }), /refused the request \(SAFETY\)/);
  assert.match(AI.geminiError(429, '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded"}}'), /free Gemini limit is used up/);
  assert.match(AI.geminiError(400, '{"error":{"code":400,"status":"INVALID_ARGUMENT","message":"API key not valid. Please pass a valid API key."}}'), /Gemini API key was not accepted/);
  assert.match(AI.geminiError(401, '{"error":{"code":401,"status":"UNAUTHENTICATED","message":"Request had invalid authentication credentials."}}'), /did not accept this Gemini key/);
  assert.equal(AI.modelName('gemini-3.5-flash'), 'Gemini 3.5 Flash');
  assert.equal(AI.modelName('claude-sonnet-5-5'), 'Claude Sonnet 5.5');
});

test('Gemini: tries another request shape if the first is not recognised', async () => {
  const seen = [];
  const net = async (spec) => {
    const body = JSON.parse(spec.body);
    seen.push(Object.keys(body.generationConfig).join(','));
    assert.equal(spec.headers['x-goog-api-key'], 'AIzaTEST');
    assert.match(spec.url, /\/v1beta\/models\/gemini-3\.5-flash:streamGenerateContent\?alt=sse$/);
    assert.equal(spec.stream, true);
    if (body.generationConfig.responseFormat) return { status: 400, body: '{"error":{"code":400,"message":"Invalid JSON payload received. Unknown name \\"responseFormat\\" at \'generation_config\': Cannot find field.","status":"INVALID_ARGUMENT"}}' };
    return ok({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"verdict":"Looks good"}' }] } }] });
  };
  const r = await AI.writeReportWith(net, { provider: 'gemini', key: 'AIzaTEST' }, GEM_DATA, GEM_INPUT, async () => {});
  assert.equal(r.report.verdict, 'Looks good');
  assert.equal(r.model, 'gemini-3.5-flash');
  assert.deepEqual(seen, ['maxOutputTokens,temperature,responseMimeType,responseJsonSchema,thinkingConfig'], 'the accepted form first');
  await assert.rejects(AI.writeReportWith(net, { provider: 'gemini', key: '' }, GEM_DATA, GEM_INPUT), /Gemini API key/);
  const limited = async () => ({ status: 429, body: '{"error":{"status":"RESOURCE_EXHAUSTED","message":"quota"}}' });
  await assert.rejects(AI.writeReportWith(limited, { provider: 'gemini', key: 'AIzaX' }, GEM_DATA, GEM_INPUT), /limit is used up/);
});

test('the PDF adds what the app found, and works for a data-only check', () => {
  const data = { checkedAt: '2026-12-14T10:00:00Z', steps: { postcode: { state: 'ok', text: 'Northfield, Mid District' }, landfill: { state: 'fail', text: 'error 500' } },
    sales: C.summariseSales(C.parseSales(SPARQL), C.parseSales(SPARQL), { number: '4', name: 'The Willows' }),
    planning: Object.assign(C.groupPlanning(PLANIT.records.map(C.cleanApp), { number: '4', name: 'The Willows', street: 'Orchard Way' }, 'AB1 3FE'), { major: [] }),
    designations: { here: [], near: [{ label: 'Listed building', name: 'Littlebrook Bridge', distanceM: 135 }] },
    flood: { rivers: { source: 'Rivers and the sea', band: 'Very low or none', map: { nearestM: 87 } }, surface: null, areas: [{ name: 'River Mid District at Littlebrook' }] }, landfill: null };
  const pdf = (r) => Buffer.from(P.housePdf(r, { address: '4 Orchard Way', date: '14 Dec 2026' }, data), 'base64').toString('binary');
  const only = pdf(null);
  assert.ok(only.startsWith('%PDF-1.4') && only.includes('(No AI report yet)'));
  for (const t of ['(Summary)', '(PRICE AND SALES)', '(See section', '/Dest [', '(SALES OF THIS HOUSE)', '(22/01903/F)', 'Littlebrook Bridge', 'Not checked in this report: Historic landfill \\(error 500\\)', '/URI (https://planning.example-council.gov.uk/Planning/Display/22/01903/F)']) assert.ok(only.includes(t), t);
  const full = pdf(AI.tidyReport({ verdict: 'Looks good', headline: 'h', pros: [{ title: 'Big garden', detail: 'd' }] }));
  assert.ok(full.includes('(Big garden)') && full.includes('(1. Price and sales)') && !full.includes('What the app found'));
  assert.equal((full.match(/\(\d+\. [A-Z][^)]*\) Tj/g) || []).length, 12, 'each topic once');
});

const JPEG_40x20 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wgARCAAUACgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAL/xAAVAQEBAAAAAAAAAAAAAAAAAAAABf/aAAwDAQACEAMQAAABsSqYAAAAH//EABQQAQAAAAAAAAAAAAAAAAAAADD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAACD/2gAIAQMBAT8BX//EABQRAQAAAAAAAAAAAAAAAAAAACD/2gAIAQIBAT8BX//EABQQAQAAAAAAAAAAAAAAAAAAADD/2gAIAQEABj8Cf//EABQQAQAAAAAAAAAAAAAAAAAAADD/2gAIAQEAAT8hf//aAAwDAQACAAMAAAAQAAAAAA//xAAUEQEAAAAAAAAAAAAAAAAAAAAg/9oACAEDAQE/EF//xAAUEQEAAAAAAAAAAAAAAAAAAAAg/9oACAECAQE/EF//xAAUEAEAAAAAAAAAAAAAAAAAAAAw/9oACAEBAAE/EH//2Q==';

test('the PDF shows the house photo, floor plan and EPC pictures', () => {
  assert.deepEqual(P.jpegSize(Buffer.from(JPEG_40x20.split(',')[1], 'base64').toString('binary')), { w: 40, h: 20 });
  assert.equal(P.jpegSize('not a jpeg'), null);
  const meta = { address: 'x', date: 'd', pictures: { photo: [JPEG_40x20], floorplan: [JPEG_40x20, JPEG_40x20], epc: ['data:image/png;base64,AAAA'] } };
  const withReport = Buffer.from(P.housePdf(AI.tidyReport({ verdict: 'Looks good', sections: [{ title: 'Layout and floor plan', rating: 'Good', summary: 's' }] }), meta), 'base64').toString('binary');
  assert.equal((withReport.match(/\/Subtype \/Image/g) || []).length, 2, 'photo and one floor plan only; the PNG is skipped');
  assert.ok(withReport.includes('(Floor plan, from your screenshot)'));
  const dataOnly = Buffer.from(P.housePdf(null, meta, null), 'base64').toString('binary');
  assert.equal((dataOnly.match(/\/Subtype \/Image/g) || []).length, 2);
  meta.pictures.planFromAdvert = true;
  assert.ok(Buffer.from(P.housePdf(null, meta, null), 'base64').toString('binary').includes('(Floor plan, from the advert)'));
});

test('addresses read well, and only real developments count as larger schemes', () => {
  assert.equal(C.titleCase('THE WILLOWS, 4 ORCHARD WAY'), 'The Willows, 4 Orchard Way');
  assert.equal(C.titleCase('LAND NORTH OF STATION ROAD'), 'Land North of Station Road');
  const major = (d, extra) => C.isMajor(Object.assign({ description: d, size: '', type: 'Full', sourceType: '' }, extra || {}));
  assert.equal(major('Proposed loggias to either side of the property. Single storey rear extensions.'), false);
  assert.equal(major('Erection of single storey rear extension'), false);
  assert.equal(major('Construction of agricultural livestock building and creation of new access'), true);
  assert.equal(major('Outline application for up to 120 dwellings with access'), true);
  assert.equal(major('Extraction of limestone and quarry restoration'), true);
  assert.equal(major('Anything at all', { size: 'Large' }), true);
  assert.equal(major('Rear extension', { type: 'Outline' }), false);
});

test('the sale history gives the Land Registry address, and asks about nearby sales in small groups', async () => {
  const lrBodies = [];
  const net = stubNet([
    [/api\.postcodes\.io\/postcodes\/AB13ET/, ok({ result: { postcode: 'AB1 3ET', latitude: 51.857, longitude: -1.306, parish: 'Southfield', admin_district: 'Mid District' } })],
    [/api\.postcodes\.io\/postcodes\?lon=/, ok({ result: Array.from({ length: 25 }, (_, i) => ({ postcode: 'AB1 3A' + String.fromCharCode(65 + i), distance: i * 30 })) })],
    [/landregistry/, (spec) => { lrBodies.push(decodeURIComponent(spec.body)); return ok(SPARQL); }],
    [/planit/, ok({ records: [] })], [/planning\.data/, ok({ entities: [] })], [/GetFeatureInfo/, ok({ features: [] })], [/flood-monitoring/, ok({ items: [] })], [/historic-landfill/, ok({ features: [] })]
  ]);
  const data = await C.runAll({ house: { number: '4' }, postcode: 'AB1 3ET' }, { net, pause: async () => {}, now: Date.parse('2026-12-14') });
  assert.deepEqual(data.address, { line1: 'The Willows, 4 Orchard Way', town: 'Middleton' });
  assert.equal(lrBodies.length, 1 + 3, 'own postcode, then 25 nearby postcodes in groups of 10');
  assert.ok(!/FILTER/.test(lrBodies[1]), 'dates are filtered in the app');
  assert.match(data.steps.sales.text, /nearby sales not available/);
});

test('streamed answers are put back together, with progress along the way', async () => {
  const report = { verdict: 'Proceed with caution', headline: 'Check the LPG', pros: [{ title: 'Garden', detail: 'Big' }] };
  const json = JSON.stringify(report);
  // Gemini: several events, a thought part to skip, usage at the end
  const gem = [json.slice(0, 20), json.slice(20, 50), json.slice(50)].map((t, i) =>
    'data: ' + JSON.stringify({ candidates: [{ content: { parts: i === 0 ? [{ text: 'hmm', thought: true }, { text: t }] : [{ text: t }] }, finishReason: i === 2 ? 'STOP' : undefined }], usageMetadata: i === 2 ? { promptTokenCount: 100, candidatesTokenCount: 50 } : undefined, modelVersion: 'gemini-3.5-flash' })).join('\r\n\r\n');
  const g = AI.parseGeminiResponse(AI.geminiFromStream(gem));
  assert.equal(g.report.verdict, 'Proceed with caution');
  assert.deepEqual(g.usage, { input_tokens: 100, output_tokens: 50 });
  // Claude: tool input arrives as pieces of JSON
  const ev = (o) => 'event: ' + o.type + '\ndata: ' + JSON.stringify(o) + '\n\n';
  const cl = ev({ type: 'message_start', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 900, output_tokens: 1 } } }) +
    ev({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', name: 'submit_report', input: {} } }) +
    [json.slice(0, 7), json.slice(7, 40), json.slice(40)].map((p) => ev({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: p } })).join('') +
    ev({ type: 'content_block_stop', index: 0 }) + ev({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 321 } }) + ev({ type: 'message_stop' });
  const c = AI.parseResponse(AI.claudeFromStream(cl));
  assert.equal(c.report.headline, 'Check the LPG');
  assert.equal(c.usage.output_tokens, 321);
  assert.equal(c.model, 'claude-sonnet-5-5');
  assert.throws(() => AI.claudeFromStream(ev({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })), /Overloaded/);
  // the progress callback reaches the request, and the request asks for a stream
  const seen = [];
  const net = async (spec, onProgress) => { onProgress(1000); onProgress(5000); seen.push(JSON.parse(spec.body).stream); return { status: 200, body: cl }; };
  const bytes = [];
  const r = await AI.writeReportWith(net, { provider: 'claude', key: 'sk-ant-x' }, GEM_DATA, GEM_INPUT, async () => {}, (b) => bytes.push(b));
  assert.equal(r.report.verdict, 'Proceed with caution');
  assert.deepEqual(bytes, [1000, 5000]);
  assert.deepEqual(seen, [true]);
  // the share of writing done only goes up, and stays below 100% until the answer is in
  let last = -1;
  for (const [t, b] of [[0, 0], [20, 0], [40, 0], [50, 3000], [60, 12000], [70, 24000], [80, 30000], [120, 90000]]) {
    const v = AI.writingShare('gemini', t, b);
    assert.ok(v >= last && v < 1, t + ' ' + b + ' ' + v);
    last = v;
  }
  assert.ok(AI.writingShare('gemini', 60, 45000) > 0.85);
});

test('Gemini thinking: streamed when possible, left out if not known, and the bar keeps moving', async () => {
  const shapes = [];
  const net = async (spec) => {
    const g = JSON.parse(spec.body).generationConfig;
    shapes.push(Object.keys(g).filter((k) => /response|thinking/.test(k)).join('+'));
    if (g.responseFormat) return { status: 400, body: '{"error":{"message":"Unknown name \"responseFormat\""}}' };
    if (g.thinkingConfig) return { status: 400, body: '{"error":{"message":"Unknown name \"thinkingConfig\" at generation_config"}}' };
    return ok({ candidates: [{ content: { parts: [{ text: '{"verdict":"Looks good"}' }] } }] });
  };
  const r = await AI.writeReportWith(net, { provider: 'gemini', key: 'AQ.x' }, GEM_DATA, GEM_INPUT, async () => {});
  assert.equal(r.report.verdict, 'Looks good');
  assert.deepEqual(shapes, ['responseMimeType+responseJsonSchema+thinkingConfig', 'responseFormat+thinkingConfig', 'responseMimeType+responseJsonSchema']);
  assert.deepEqual(AI.buildGeminiRequest(GEM_DATA, GEM_INPUT, 'json', true).generationConfig.thinkingConfig, { includeThoughts: true, thinkingLevel: 'high' });
  // waiting alone keeps creeping (it never sits still), thinking adds to it, and it stays below the writing
  const w = (t, wb, tb) => AI.writingShare('gemini', t, wb, tb);
  assert.ok(w(40, 0, 0) < w(90, 0, 0) && w(90, 0, 0) < w(240, 0, 0) && w(600, 0, 0) <= 0.3);
  assert.ok(w(60, 0, 6000) > w(60, 0, 0));
  assert.ok(w(60, 13000, 6000) > w(60, 0, 8000));
});

test('EPC from the government register: found, matched, read, and shown', async () => {
  const rec = (n, date, band, score) => ({ certificateNumber: '0300-0000-0000-000' + n, addressLine1: n + ' Orchard Way', addressLine2: 'Littlebrook', postcode: 'AB1 3ET',
    currentEnergyEfficiencyBand: band, currentEnergyEfficiency: score, potentialEnergyEfficiencyBand: 'B', potentialEnergyEfficiency: 84, registrationDate: date, totalFloorArea: 182 });
  const calls = [];
  const net = async (spec) => {
    calls.push(spec);
    assert.equal(spec.headers.Authorization, 'Bearer TOKEN123');
    if (/domestic\/search\?postcode=AB1%203ET$/.test(spec.url)) return ok({ data: { assessments: [rec(4, '2012-05-01', 'D', 60), rec(4, '2021-04-12', 'C', 71), rec(2, '2020-01-01', 'C', 70)] } });
    if (/certificate\?certificate_number=0300-0000-0000-0004$/.test(spec.url)) return ok({ data: Object.assign(rec(4, '2021-04-12', 'C', 71), { wallsDescription: 'Cavity wall, as built, insulated (assumed)', mainheatDescription: 'Boiler and radiators, LPG', mainFuel: 'LPG' }) });
    return { status: 404, body: '' };
  };
  const e = await C.epcLookup(net, 'TOKEN123', 'ab1 3et', { number: '4', street: 'Orchard Way' });
  assert.equal(e.count, 3);
  assert.equal(e.house.length, 2);
  assert.equal(e.latest.date, '2021-04-12');
  assert.equal(e.latest.band, 'C');
  assert.equal(e.latest.walls, 'Cavity wall, as built, insulated (assumed)');
  assert.equal(e.latest.url, 'https://find-energy-certificate.service.gov.uk/energy-certificate/0300-0000-0000-0004');
  // older-style field names work too
  const old = C.cleanEpc({ 'lmk-key': 'abc', address1: '4 Orchard Way', 'current-energy-rating': 'E', 'current-energy-efficiency': '45', 'lodgement-date': '2015-03-03', 'total-floor-area': '120.5', 'walls-description': 'Solid brick' });
  assert.deepEqual([old.band, old.score, old.date, old.floorArea, old.walls], ['E', 45, '2015-03-03', 120.5, 'Solid brick']);
  // an answer it cannot read is kept to show, not hidden
  const odd = await C.epcLookup(async () => ok({ message: 'something new' }), 'T', 'AB1 3ET', { number: '4' });
  assert.match(odd.raw, /something new/);
  await assert.rejects(C.epcLookup(async () => ({ status: 401, body: '' }), 'T', 'AB1 3ET', { number: '4' }), /EPC key was not accepted/);
  // in the AI request and the PDF
  const data = { postcode: 'AB1 3ET', checkedAt: '2026-12-14T10:00:00Z', location: { lat: 51.85, lng: -1.3 }, steps: {}, epc: e };
  assert.match(AI.compactData(data, { house: { number: '4' }, postcode: 'AB1 3ET' }), /EPC FOR THIS HOUSE \(certificate 0300-0000-0000-0004, 2021-04-12\): rated C \(71\), potential B \(84\), total floor area 182 m2/);
  const pdf = Buffer.from(P.housePdf(null, { address: 'x', date: 'd' }, data), 'base64').toString('binary');
  assert.ok(pdf.includes('(3. Energy and construction)') && pdf.includes('(71 C)') && pdf.includes('(84 B)') && pdf.includes('(Cavity wall, as built, insulated \\(assumed\\))'));
  assert.ok(pdf.includes('/URI (https://find-energy-certificate.service.gov.uk/energy-certificate/0300-0000-0000-0004)'));
});

test('EPC: tries the likely request forms and says exactly what the register answered', async () => {
  const seen = [];
  const net404 = async (spec) => { seen.push(spec.url.replace('https://api.get-energy-performance-data.communities.gov.uk/api', '')); return { status: 404, body: '{"error":"Not Found"}' }; };
  await assert.rejects(C.epcLookup(net404, 'T', 'AB1 3ET', { number: '4' }), (e) => /did not answer as expected: 404 \/domestic\/search\?postcode=AB1%203ET → \{"error":"Not Found"\}/.test(e.message) && e.tried.length === 4);
  assert.deepEqual(seen, ['/domestic/search?postcode=AB1%203ET', '/domestic/search?postcode=AB13ET', '/domestic/search?postcodes=AB1%203ET', '/domestic/search?address=AB1%203ET']);
  // second form works
  let n = 0;
  const net2 = async () => (++n === 1 ? { status: 400, body: 'bad postcode' } : ok({ data: [{ certificateNumber: '1', addressLine1: '4 Orchard Way', currentEnergyEfficiencyBand: 'C', registrationDate: '2021-01-01' }] }));
  const e2 = await C.epcLookup(net2, 'T', 'AB1 3ET', { number: '4' });
  assert.equal(e2.latest.band, 'C');
  // records with no readable address are shown, not silently dropped
  const e3 = await C.epcLookup(async () => ok({ data: [{ uprn: 1, rating: 'C' }] }), 'T', 'AB1 3ET', { number: '4' });
  assert.match(e3.raw, /Address not found in/);
});

test('flood layers line up with Google maps (Web Mercator)', () => {
  const m = C.merc(0, 0);
  assert.ok(Math.abs(m.x) < 1e-6 && Math.abs(m.y) < 1e-6);
  const t = C.tileBox(0, 0, 0);
  assert.ok(Math.abs(t.minx + 20037508.34) < 1 && Math.abs(t.maxy - 20037508.34) < 1);
  // tile containing the house at zoom 17 contains its Mercator point
  const lat = 51.857, lng = -1.306, z = 17, n = 2 ** z;
  const x = Math.floor((lng + 180) / 360 * n), y = Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n);
  const b = C.tileBox(x, y, z), p = C.merc(lat, lng);
  assert.ok(p.x >= b.minx && p.x <= b.maxx && p.y >= b.miny && p.y <= b.maxy);
  // a 640 px wide static map at zoom 17 is about 760 m across at this latitude
  const s = C.staticBox(lat, lng, 17, 640, 400);
  const widthM = (s.maxx - s.minx) * Math.cos(lat * Math.PI / 180);
  assert.ok(widthM > 440 && widthM < 500, String(widthM));
  const back = C.unmerc(p.x, p.y);
  assert.ok(Math.abs(back.lat - lat) < 1e-9 && Math.abs(back.lng - lng) < 1e-9);
  const u = C.wmsBox(C.EA.surface, s, 1280, 960);
  assert.match(u, /request=GetMap&layers=rofsw&styles=&crs=CRS:84&bbox=[^&]+&width=1280&height=960&format=image\/png&transparent=true$/);
  const bb = /bbox=([^&]+)/.exec(u)[1].split(',').map(Number);
  assert.ok(bb[0] < lng && bb[2] > lng && bb[1] < lat && bb[3] > lat);
  assert.ok(Math.abs((bb[0] + bb[2]) / 2 - lng) < 1e-6 && Math.abs((bb[1] + bb[3]) / 2 - lat) < 1e-4);
  assert.match(C.legendUrl(C.EA.rivers), /request=GetLegendGraphic&format=image\/png&layer=rofrs_4band$/);
});


test('only the house number and postcode: the street is found from the records', () => {
  assert.deepEqual(C.parseHouse(' 23 '), { number: '23', name: '', street: '' });
  assert.deepEqual(C.parseHouse('The Willows'), { number: '', name: 'The Willows', street: '' });
  assert.equal(C.pickStreet(['23, OAK AVENUE, EASTBURY', '21, OAK AVENUE, EASTBURY', 'FLAT 23, OTHER ROAD', '123 Long Lane'], { number: '23' }), 'Oak Avenue');
  assert.equal(C.pickStreet(['THE WILLOWS, 4, ORCHARD WAY, LITTLEBROOK'], { name: 'The Willows' }), 'Orchard Way');
  assert.equal(C.pickStreet(['4, ORCHARD WAY'], { number: '5' }), '');
});

test('EPC breakdown: each part with its rating, costs and improvements, in both register layouts', () => {
  const a = C.epcBreakdown({ propertySummary: [
    { name: 'wall', description: 'Cavity wall, as built, insulated (assumed)', energyEfficiencyRating: 4 },
    { name: 'roof', description: 'Pitched, 270 mm loft insulation', energyEfficiencyRating: 4 },
    { name: 'main_heating', description: 'Boiler and radiators, LPG', energyEfficiencyRating: 2 },
    { name: 'main_heating_controls', description: 'Programmer, room thermostat and TRVs', energyEfficiencyRating: 4 },
    { name: 'lighting', description: 'Low energy lighting in all fixed outlets', energyEfficiencyRating: 5 }],
    recommendedImprovements: [{ improvementTitle: 'Solar water heating', indicativeCost: '£4,000 - £6,000', typicalSaving: '£45' }],
    heatingCostCurrent: 1200, heatingCostPotential: 900, hotWaterCostCurrent: 300 });
  assert.deepEqual(a.features.map((f) => f.name + ':' + f.rating), ['Walls:Good', 'Roof:Good', 'Main heating:Poor', 'Heating controls:Good', 'Lighting:Very good']);
  assert.deepEqual(a.costs, { Heating: { current: 1200, potential: 900 }, 'Hot water': { current: 300 } });
  assert.equal(a.recommendations[0].title, 'Solar water heating');
  const b = C.epcBreakdown({ walls_description: 'Solid brick, as built, no insulation (assumed)', walls_energy_eff: 'Very Poor', mainheatcont_description: 'Programmer and room thermostat', mainheatc_energy_eff: 'Average' });
  assert.deepEqual(b.features.map((f) => f.name + ':' + f.rating), ['Walls:Very poor', 'Heating controls:Average']);
  // the cleaned certificate carries the breakdown, and fills the old fields from it
  const c = C.cleanEpc({ certificateNumber: '1234-5678', currentEnergyEfficiencyBand: 'D', propertySummary: [{ name: 'wall', description: 'Timber frame', energyEfficiencyRating: 3 }] });
  assert.equal(c.walls, 'Timber frame');
  assert.equal(c.features[0].rating, 'Average');
});

test('Ofcom: broadband at the house and 4G/5G by network', () => {
  const bb = C.broadbandSummary([
    { UPRN: 1, AddressShortDescription: '21 Oak Avenue', MaxBbPredictedDown: 17, MaxSfbbPredictedDown: 80, MaxUfbbPredictedDown: 0, MaxBbPredictedUp: 1, MaxSfbbPredictedUp: 20 },
    { UPRN: 2, AddressShortDescription: '23 Oak Avenue', MaxBbPredictedDown: 17, MaxSfbbPredictedDown: 80, MaxUfbbPredictedDown: 1000, MaxUfbbPredictedUp: 220 }
  ], { number: '23', street: 'Oak Avenue' });
  assert.equal(bb.house.down, 1000);
  assert.equal(bb.house.up, 220);
  assert.equal(bb.tier, 'Gigabit');
  assert.equal(bb.postcodeWorst, 80);
  const mob = C.mobileSummary([{ AddressShortDescription: '23 Oak Avenue', EEVoiceIndoor: 4, EEVoiceIndoorNo4g: 3, EEData4GIndoor: 3, EEData4GOutdoor: 4, EEData5GOutdoor: 4, TFData4GIndoor: 0, VOData5GOutdoor: 0, H3Data4GOutdoor: 4 }], { number: '23' });
  assert.equal(mob.matched, true);
  assert.deepEqual(mob.operators.EE, { 'Calls indoor': 'Likely', '4G indoor': 'Limited', '4G outdoor': 'Likely', '5G outdoor': 'Likely' });
  assert.equal(mob.operators.O2['4G indoor'], 'None');
  assert.equal(mob.operators.Three['4G outdoor'], 'Likely');
});

test('crime from police.uk: a year within 500 m, by type and street', async () => {
  const months = ['2026-10', '2026-09', '2026-08'].map((d) => ({ date: d }));
  const crimeAt = (cat, lat, lng, street) => ({ category: cat, location: { latitude: String(lat), longitude: String(lng), street: { name: street } } });
  const net = stubNet([
    [/crimes-street-dates/, ok(months)],
    [/all-crime.*date=2026-10/, ok([crimeAt('burglary', 51.8564, -1.3072, 'On or near Orchard Way'), crimeAt('anti-social-behaviour', 51.858, -1.31, 'On or near Station Road')])],
    [/all-crime.*date=2026-09/, ok([crimeAt('vehicle-crime', 51.86, -1.31, 'On or near Station Road')])],
    [/all-crime.*date=2026-08/, { status: 503, body: '' }]
  ]);
  const c = await C.crime(net, 51.8563, -1.3071, null);
  assert.equal(c.total, 3);
  assert.equal(c.burglary, 1);
  assert.equal(c.near150, 1);
  assert.equal(c.from, '2026-09');
  assert.deepEqual(c.streets[0], { street: 'On or near Station Road', count: 2 });
  const poly = /poly=([^&]+)/.exec(net.calls[1].url)[1].split(':');
  assert.equal(poly.length, 12);
});

test('schools: the nearest by phase, from the monthly data, with Ofsted links', async () => {
  const fields = ['urn', 'name', 'phase', 'type', 'ages', 'gender', 'religion', 'admissions', 'pupils', 'capacity', 'lat', 'lng', 'ofsted', 'ofstedDate', 'postcode', 'la', 'website', 'independent', 'special'];
  const rows = [
    [1, 'Near Primary', 'Primary', 'Academy', '4 to 11', 'Mixed', '', '', 200, 210, 51.857, -1.306, 'Good', '2022-01-01', 'AB1 1AA', 'Westshire', '', false, false],
    [2, 'Far Primary', 'Primary', 'Academy', '4 to 11', 'Mixed', '', '', 200, 210, 51.95, -1.306, 'Good', '', 'AB1 1AB', 'Westshire', '', false, false],
    [3, 'Big Secondary', 'Secondary', 'Academy', '11 to 18', 'Mixed', '', '', 1100, 1200, 51.84, -1.29, 'Outstanding', '2023-02-01', 'AB1 2NT', 'Westshire', '', false, false],
    [4, 'Prep School', '', 'Other independent school', '3 to 13', 'Mixed', '', '', 300, 400, 51.86, -1.3, '', '', 'AB1 3XX', 'Westshire', '', true, false]
  ];
  const net = stubNet([[/schools\/259_-5\.json/, ok({ built: '2026-12-17', fields, rows })], [/schools\/.*\.json/, { status: 404, body: '' }]]);
  const sc = await C.schools(net, 51.8563, -1.3071);
  assert.deepEqual(sc.primary.map((x) => x.name), ['Near Primary']);
  assert.equal(sc.secondary[0].name, 'Big Secondary');
  assert.equal(sc.other[0].name, 'Prep School');
  assert.equal(sc.primary[0].ofstedUrl, 'https://reports.ofsted.gov.uk/provider/21/1');
  // nothing published yet: a clear message
  await assert.rejects(C.schools(stubNet([]), 51.8563, -1.3071), /not available yet/);
});

const COUNCIL_TAX = {
  ratios: { England: { A: 6 / 9, B: 7 / 9, C: 8 / 9, D: 1, E: 11 / 9, F: 13 / 9, G: 15 / 9, H: 18 / 9 }, Wales: { A: 6 / 9, B: 7 / 9, C: 8 / 9, D: 1, E: 11 / 9, F: 13 / 9, G: 15 / 9, H: 18 / 9, I: 21 / 9 },
    Scotland: { A: 240 / 360, B: 280 / 360, C: 320 / 360, D: 1, E: 473 / 360, F: 585 / 360, G: 705 / 360, H: 882 / 360 } },
  England: { year: '2026-27', areas: { E07000999: { name: 'Mid District', bandD: 2250 } } },
  Wales: { year: '2026-27', areas: { W06000099: { name: 'Valley', bandD: 1800 } } },
  Scotland: { year: '2026-27', areas: { S12000099: { name: 'Glen', bandD: 1440 } } }
};

test('the full check: street found, planning by coordinates, 5 years for the postcode, new data in the AI and the PDF', async () => {
  const months = [{ date: '2026-10' }];
  const planitNear = { records: [
    { reference: '22/01903/F', address: '4 Orchard Way Littlebrook AB1 3FE', postcode: 'AB1 3FE', description: 'Single storey rear extension', start_date: '2022-06-01', app_state: 'Permitted', url: 'https://planning.example-council.gov.uk/Planning/Display/22/01903/F', distance: 0.01, area_name: 'Mid District' },
    { reference: '03/00001/F', address: '4 Orchard Way Littlebrook AB1 3FE', postcode: 'AB1 3FE', description: 'Conservatory', start_date: '2003-02-01', app_state: 'Permitted', url: 'https://planning.example-council.gov.uk/Planning/Display/03/00001/F', distance: 0.01 },
    { reference: '24/00002/F', address: '2 Orchard Way Littlebrook AB1 3FE', postcode: 'AB1 3FE', description: 'Fence, removal of condition 7 (permitted development rights)', start_date: '2024-03-01', app_state: 'Permitted', url: 'https://planning.example-council.gov.uk/Planning/Display/24/00002/F', distance: 0.03 },
    { reference: '12/00003/F', address: '2 Orchard Way Littlebrook AB1 3FE', postcode: 'AB1 3FE', description: 'Porch', start_date: '2012-03-01', app_state: 'Permitted', distance: 0.03 },
    { reference: '19/00004/F', address: '9 Station Road Littlebrook AB1 3AX', postcode: 'AB1 3AX', description: 'Rear extension', start_date: '2019-03-01', app_state: 'Permitted', distance: 0.2 },
    { reference: '05/00005/OUT', address: 'Land at Littlebrook', postcode: '', description: 'Outline application for 24 dwellings', start_date: '2005-03-01', app_state: 'Permitted', distance: 0.3 }
  ] };
  const net = stubNet([
    [/api\.postcodes\.io\/postcodes\/AB13FE/, ok({ result: { postcode: 'AB1 3FE', latitude: 51.8563, longitude: -1.3071, admin_district: 'Mid District', parish: 'Northfield', region: 'South East' } })],
    [/postcodes\?lon/, ok({ result: [] })],
    [/landregistry/, ok(SPARQL)],
    [/planit.*krad=0\.35/, (spec) => { assert.match(spec.url, /lat=51\.856300&lng=-1\.307100/); assert.doesNotMatch(spec.url, /pcode=/); return ok(planitNear); }],
    [/planit.*krad=2/, ok({ records: [] })],
    [/planning\.data/, ok({ entities: [] })], [/GetFeatureInfo/, ok({ features: [] })], [/flood-monitoring/, ok({ items: [] })], [/historic-landfill/, ok({ features: [] })],
    [/crimes-street-dates/, ok(months)], [/all-crime/, ok([{ category: 'burglary', location: { latitude: '51.8563', longitude: '-1.3071', street: { name: 'On or near Orchard Way' } } }])],
    [/raw\.githubusercontent\.com.*index\.json/, ok({ built: '2026-12-17' })],
    [/raw\.githubusercontent\.com.*counciltax\.json/, ok(COUNCIL_TAX)], [/raw\.githubusercontent/, { status: 404, body: '' }],
    [/broadband\/coverage\/AB13FE/, (spec) => { assert.equal(spec.headers['Ocp-Apim-Subscription-Key'], 'bb'); return ok({ Availability: [{ AddressShortDescription: '4 Orchard Way', MaxUfbbPredictedDown: 1000, MaxUfbbPredictedUp: 1000 }] }); }],
    [/mobilechecker\/UPRN\/AB13FE/, ok([{ PostCode: 'AB13FE', Availability: [{ ' uprn ': '1', ' address_short_description ': '4 Orchard Way', Mc_EE: 4, Mc_TH: 2, Mc_O2: 3, Mc_VO: 0 }] }])]
  ]);
  const data = await C.runAll({ house: { number: '4' }, postcode: 'AB1 3FE' },
    { net, pause: async () => {}, now: Date.parse('2026-12-14'), broadbandKey: 'bb', mobileKey: 'mob', findAdvert: async () => ({ listings: [], pages: [], councilTax: { band: 'F', annual: 3251, year: '2026/27' }, by: 'Gemini 2.5 Flash with Google Search' }) });
  assert.equal(data.house.street, 'Orchard Way');
  assert.deepEqual(data.planning.house.map((a) => a.ref), ['22/01903/F', '03/00001/F'], 'the whole history of the house');
  assert.deepEqual(data.planning.postcode.map((a) => a.ref), ['24/00002/F'], 'the rest of the postcode: 5 years only');
  assert.deepEqual(data.planning.major.map((a) => a.ref), [], 'larger developments: the last 7 years only');
  assert.deepEqual(data.planning.estate.map((a) => a.ref), ['05/00005/OUT'], 'an older scheme close by is kept as the estate\'s permission');
  assert.equal(data.planning.nearby, undefined);
  assert.equal(data.planning.register, 'https://planning.example-council.gov.uk/');
  assert.equal(data.broadband.tier, 'Gigabit');
  assert.equal(data.mobile.operators.EE.Coverage, 'Good indoors and outdoors'); assert.equal(data.mobile.operators.Vodafone.Coverage, 'Poor or none');
  assert.equal(data.crime.burglary, 1);
  assert.deepEqual(data.schools.primary, []);
  assert.ok(data.insurance.factors.some((f) => f.factor === 'Subsidence'));
  const text = AI.compactData(data, { house: data.house, postcode: 'AB1 3FE' });
  assert.match(text, /CRIME \(public street-level data/);
  assert.match(text, /BROADBAND \(predicted\): at the house up to 1000 Mbit\/s/);
  assert.match(text, /COUNCIL TAX: Band not confirmed/);
  assert.doesNotMatch(text, /web search|found online/i);
  assert.match(text, /Every band, Mid District 2026\/27: A £1,500 · B £1,750/);
  assert.equal(data.steps.counciltax.state, 'ok');
  assert.doesNotMatch(text, /PlanIt|Land Registry|police\.uk|Ofcom|planning\.data|Environment Agency|Gemini/, 'no service names in the AI data');
  assert.match(text, /HOME INSURANCE: no quote possible/);
  assert.match(text, /OTHER APPLICATIONS IN THE SAME POSTCODE SINCE 2021-12-14/);
  const report = { headline: 'x', verdict: 'Proceed with caution', confidence: 'Medium', pros: [], cons: [], key_facts: [], price_history: [], rooms: [],
    sections: [{ title: 'Energy and construction', rating: 'Watch', summary: 's', findings: [] }], restrictions: [{ restriction: 'Permitted development rights removed', detail: 'Condition 7 of the estate permission', source: 'PlanIt', certainty: 'Likely' }],
    questions: { agent: [], solicitor: [], surveyor: [] }, still_needed: [] };
  data.epc = { latest: { band: 'D', score: 60, potentialBand: 'B', potentialScore: 82, features: [{ name: 'Walls', description: 'Cavity, insulated', rating: 'Good' }], costs: { Heating: { current: 1200 } }, recommendations: [] }, house: [], count: 1 };
  const pdf = Buffer.from(P.housePdf(AI.tidyReport ? AI.tidyReport(report) : report, { address: '4 Orchard Way', date: '14 Dec 2026', pictures: {} }, data), 'base64').toString('latin1');
  assert.match(pdf, /Restrictions on changes/);
  assert.match(pdf, /Permitted development rights removed/);
  assert.match(pdf, /Breakdown of the property/i);
  assert.match(pdf, /\(8\. Crime\)/);
  assert.match(pdf, /\(11\. Broadband and mobile\)/);
  assert.match(pdf, /\(12\. Running costs\)/);
  assert.match(pdf, /Band not confirmed/);
  const named = pdf.match(/.{0,60}(PlanIt|police\.uk|Ofcom Connected|planning\.data|report by Gemini).{0,60}/);
  assert.equal(named && named[0], null, 'no service names in the PDF body');
  assert.doesNotMatch(pdf, /Indicative value/);
  assert.equal((pdf.match(/431\.72 [\d.]+ Td \(COULD BE\)/g) || []).length, 1, 'the EPC chart appears once');
});

test('the four nations: each uses its own sources, and says where to check when there is no open data', async () => {
  const common = [
    [/planit/, ok({ records: [] })], [/raw\.githubusercontent\.com.*index\.json/, ok({ built: '2026-12-17' })], [/raw\.githubusercontent/, { status: 404, body: '' }],
    [/crimes-street-dates/, ok([{ date: '2026-10' }])], [/all-crime/, ok([])]
  ];
  // Scotland: SEPA flood maps; no Land Registry, EPC API, designations, landfill or street crime
  const scot = stubNet([
    [/api\.postcodes\.io\/postcodes\/PH1/, ok({ result: { postcode: 'PH1 5AA', latitude: 56.396, longitude: -3.432, country: 'Scotland', admin_district: 'Perth and Kinross' } })],
    [/map\.sepa\.org\.uk.*MapServer\/1\/query/, ok({ count: 1 })], [/map\.sepa\.org\.uk.*MapServer\/2\/query/, ok({ count: 1 })], [/map\.sepa\.org\.uk.*\/query/, ok({ count: 0 })]
  ].concat(common));
  const s = await C.runAll({ house: { number: '12' }, postcode: 'PH1 5AA' }, { net: scot, pause: async () => {}, now: Date.parse('2026-12-14'), epcKey: 'k' });
  assert.equal(s.nation, 'Scotland');
  assert.equal(s.flood.rivers.band, 'Medium');
  assert.equal(s.flood.surface.band, 'Very low or none');
  assert.equal(s.flood.by, 'SEPA');
  for (const id of ['sales', 'epc', 'designations', 'landfill', 'crime']) assert.equal(s.steps[id].state, 'na', id);
  assert.ok(!scot.calls.some((c) => /landregistry|get-energy-performance|planning\.data|environment\.data\.gov\.uk|data\.police\.uk/.test(c.url)), 'no England-only service is asked');
  assert.ok(s.notAvailable.some((x) => /scottishepcregister/.test(x.url)));
  assert.match(AI.compactData(s, { house: {}, postcode: 'PH1 5AA' }), /NATION: Scotland[\s\S]*NOT AVAILABLE IN SCOTLAND \(sales\)/);
  assert.match(C.wmsBox(C.SEPA.rivers, C.tileBox(1, 1, 17), 256, 256), /MapServer\/export\?bbox=.*&bboxSR=3857&imageSR=3857&size=256,256.*layers=show:0,1,2,6,7,8&f=image$/);
  // Wales: NRW flood maps and landfill; Land Registry and EPC as in England
  const wales = stubNet([
    [/api\.postcodes\.io\/postcodes\/LL26/, ok({ result: { postcode: 'LL26 0AA', latitude: 53.1385, longitude: -3.7975, country: 'Wales', admin_district: 'Conwy' } })],
    [/postcodes\?lon/, ok({ result: [] })], [/landregistry/, ok(SPARQL)],
    [/datamap\.gov\.wales.*GetFeatureInfo.*FLOOD_RISK_FROM_RIVERS/, ok({ features: [{ properties: { risk: 'High' } }] })],
    [/datamap\.gov\.wales.*GetFeatureInfo/, ok({ features: [] })],
    [/datamap\.gov\.wales.*WFS.*Historic_Landfill/, ok({ features: [{ properties: { SITE_NAME: 'Old Tip' }, geometry: { type: 'Point', coordinates: [-3.7975, 53.1395] } }] })]
  ].concat(common));
  const w = await C.runAll({ house: { number: '4' }, postcode: 'LL26 0AA' }, { net: wales, pause: async () => {}, now: Date.parse('2026-12-14') });
  assert.equal(w.nation, 'Wales');
  assert.equal(w.flood.rivers.band, 'High');
  assert.equal(w.flood.by, 'Natural Resources Wales');
  assert.equal(w.landfill[0].name, 'Old Tip');
  assert.equal(w.steps.designations.state, 'na');
  assert.ok(wales.calls.some((c) => /landregistry/.test(c.url)));
  // Northern Ireland: no open flood maps; police.uk does cover it
  const ni = stubNet([[/api\.postcodes\.io\/postcodes\/BT1/, ok({ result: { postcode: 'BT1 5AA', latitude: 54.597, longitude: -5.93, country: 'Northern Ireland' } })]].concat(common));
  const n = await C.runAll({ house: { number: '1' }, postcode: 'BT1 5AA' }, { net: ni, pause: async () => {}, now: Date.parse('2026-12-14') });
  assert.equal(n.steps.flood.state, 'na');
  assert.equal(n.steps.crime.state, 'ok');
  assert.ok(n.notAvailable.some((x) => /flood-maps-ni/.test(x.url)));
  // the PDF says where to check, and gives the web search's sale prices
  n.advert = { listings: [], pages: [], sales: [{ date: '2019-06', price: 245000, source: 'https://www.propertypal.com/x' }], by: 'x' };
  const pdf = Buffer.from(P.housePdf(null, { address: '1 X Street, Belfast', date: '17 Dec 2026', pictures: {} }, n), 'base64').toString('latin1');
  assert.match(pdf, /NOT AVAILABLE AS OPEN DATA IN NORTHERN IRELAND/i);
  assert.doesNotMatch(pdf, /PAST SALE PRICES|found online/i);
  assert.match(pdf, /Not open data/);
});

test('schools in each nation link to their own inspectorate', async () => {
  const fields = ['urn', 'name', 'phase', 'type', 'ages', 'gender', 'religion', 'admissions', 'pupils', 'capacity', 'lat', 'lng', 'ofsted', 'ofstedDate', 'postcode', 'la', 'website', 'independent', 'special', 'nation'];
  const rows = [[5244439, 'Perth Academy', 'Secondary', 'Secondary', '', '', '', '', 1100, null, 56.39, -3.45, '', '', 'PH1 1NJ', 'Perth and Kinross', '', false, false, 'Scotland']];
  const cell = C.schoolCells(56.396, -3.432, 5)[0];
  const net = stubNet([[new RegExp('schools/' + cell + '\\.json'), ok({ built: '2026-12-17', fields, rows })], [/schools\//, { status: 404, body: '' }]]);
  const sc = await C.schools(net, 56.396, -3.432, 'Scotland');
  assert.equal(sc.secondary[0].inspector, 'Education Scotland');
  assert.match(sc.secondary[0].inspectUrl, /education\.gov\.scot/);
  assert.equal(sc.inspector, 'Education Scotland');
});

test('PlanIt answers are fetched in small pages, and a page that is too big is asked for again in halves', async () => {
  const rec = (i) => ({ reference: 'R' + i, address: i + ' Orchard Way', description: 'x', start_date: '2020-01-01' });
  const net = stubNet([[/planit/, (spec) => {
    const size = +/pg_sz=(\d+)/.exec(spec.url)[1], page = +/page=(\d+)/.exec(spec.url)[1];
    if (size > 50) return { status: 400, body: '{"error": "Response content too large: 1023164 > 1000000"}' };
    const all = Array.from({ length: 120 }, (_, i) => rec(i));
    return ok({ total: 120, records: all.slice((page - 1) * size, page * size) });
  }]]);
  const r = await C.planitSearch(net, { lat: '51', lng: '-1', krad: '0.35', pg_sz: '100' }, 6);
  assert.equal(r.apps.length, 120);
  assert.equal(new Set(r.apps.map((a) => a.ref)).size, 120);
  assert.ok(net.calls.every((c) => /pg_sz=(100|50)&/.test(c.url) || /pg_sz=(100|50)$/.test(c.url) || /pg_sz=\d+/.test(c.url)));
});

test('council tax: only the official band entered by the buyer counts; the advert\'s band is ignored', async () => {
  const net = stubNet([[/counciltax\.json/, ok(COUNCIL_TAX)]]);
  const t = await C.councilTaxTable(net, 'England', 'E07000999', 'Mid District');
  assert.equal(t.bands.D, 2250); assert.equal(t.bands.A, 1500); assert.equal(t.bands.H, 4500); assert.equal(t.year, '2026/27');
  const byName = await C.councilTaxTable(net, 'England', 'E06000000', 'Mid District Council');
  assert.equal(byName.bandD, 2250, 'found by the council name when the code is new');
  const wales = await C.councilTaxTable(net, 'Wales', 'W06000099', 'Valley');
  assert.equal(wales.bands.I, 4200, 'band I in Wales');
  const scot = await C.councilTaxTable(net, 'Scotland', 'S12000099', 'Glen');
  assert.equal(scot.bands.E, 1892, 'Scotland uses its own ratios');
  const data = { nation: 'England', councilTax: t, location: { district: 'Mid District' }, advert: { councilTax: { band: 'C', annual: 1999 } } };
  let v = C.councilTaxView(data, {});
  assert.equal(v.band, '', 'a band from an old web search is not used');
  v = C.councilTaxView(data, { advert: { text: 'Tenure: Freehold\nCouncil Tax Band: E\nEPC: C' } });
  assert.equal(v.band, '', 'the advert does not set the band'); assert.equal(v.advertBand, '', 'the advert band is ignored'); assert.equal(v.annual, null);
  const adv = C.councilTaxLines(v);
  assert.equal(adv.value, 'Band not confirmed');
  assert.doesNotMatch(adv.detail, /advert/);
  assert.match(adv.detail, /official band search \(always right\)/);
  v = C.councilTaxView(data, { councilBand: 'g', advert: { text: 'Council tax - band E' } });
  assert.equal(v.band, 'G'); assert.equal(v.from, 'you'); assert.equal(v.annual, 3750);
  assert.doesNotMatch(C.councilTaxLines(v).detail, /advert/);
  v = C.councilTaxView(Object.assign({}, data, { advert: null }), { councilBand: 'I' });
  assert.equal(v.band, '', 'no band I in England');
  const lines = C.councilTaxLines(C.councilTaxView(Object.assign({}, data, { advert: null }), {}));
  assert.equal(lines.value, 'Band not confirmed');
  assert.match(lines.detail, /official band search/);
  assert.match(lines.all, /^Every band, Mid District 2026\/27: A £1,500 · B £1,750 · C £2,000 · D £2,250/);
  assert.equal(C.bandFromText('Council Tax: Band B'), 'B');
  assert.equal(C.bandFromText('council tax band d.'), 'D');
  assert.equal(C.bandFromText('No band here'), '');
  const ni = C.councilTaxLines(C.councilTaxView({ nation: 'Northern Ireland', location: {} }, {}));
  assert.equal(ni.label, 'Rates');
  assert.match(C.councilTaxView({ nation: 'Northern Ireland' }, {}).lookup, /finance-ni\.gov\.uk/);
});

test('sales: every sale of the house, the rest of the postcode for the last 10 years only', () => {
  const sale = (a, date) => ({ paon: a, street: 'ORCHARD WAY', date, price: 300000, standard: true });
  const subject = [sale('4', '2005-01-01'), sale('2', '2010-06-01'), sale('6', '2020-03-01'), sale('8', '2016-12-20')];
  const s = C.summariseSales(subject, [], { number: '4' }, '2016-12-14');
  assert.deepEqual(s.house.map((x) => x.date), ['2005-01-01'], 'the house keeps its old sale');
  assert.deepEqual(s.postcode.map((x) => x.paon), ['4', '6', '8'], 'other sales before 2016-12-14 are left out');
  assert.equal(s.postcodeAll, 4);
});

test('EPC: the certificate document (data object), its insulation and improvements from the register codes', () => {
  const cert = { data: {
    certificate_number: '0000-1111-2222-3333-4444', current_energy_efficiency_band: 'd', current_energy_efficiency_rating: 58, potential_energy_efficiency_band: 'b', potential_energy_efficiency_rating: 84,
    registration_date: '2023-04-02', total_floor_area: 92, main_fuel_type: '26', multiple_glazed_proportion: 80,
    construction_age_band: { description: 'England and Wales: 1950-1966' },
    property_summary: [
      { name: 'wall', description: 'Cavity wall, as built, no insulation (assumed)', energy_efficiency_rating: 2 },
      { name: 'roof', description: 'Pitched, 100 mm loft insulation', energy_efficiency_rating: 3 },
      { name: 'floor', description: 'Solid, no insulation (assumed)', energy_efficiency_rating: 0 },
      { name: 'window', description: 'Partial double glazing', energy_efficiency_rating: 2 },
      { name: 'main_heating', description: 'Boiler and radiators, mains gas', energy_efficiency_rating: 4 }
    ],
    main_heating_controls_descriptions: ['Programmer, room thermostat and TRVs'],
    heat_demand: { impact_of_cavity_insulation: -1850, impact_of_loft_insulation: -420, impact_of_solid_wall_insulation: 0 },
    heating_cost_current: 980, heating_cost_potential: 640, hot_water_cost_current: 210, hot_water_cost_potential: 120,
    recommended_improvements: [
      { improvement_code: '6', improvement_title: '', improvement_description: null, indicative_cost: '£500 - £1,500', typical_saving: '210', energy_performance_band_improvement: 'c', energy_performance_rating_improvement: 66, sequence: 1 },
      { improvement_code: '5', improvement_title: '', indicative_cost: '£100 - £350', typical_saving: '45', energy_performance_band_improvement: 'c', energy_performance_rating_improvement: 68, sequence: 2 },
      { improvement_code: '34', improvement_title: '', indicative_cost: '£8,000 - £10,000', typical_saving: '320', energy_performance_band_improvement: 'b', energy_performance_rating_improvement: 84, sequence: 3 }
    ]
  } };
  const c = C.cleanEpc(cert.data);
  assert.equal(c.band, 'D'); assert.equal(c.score, 58); assert.equal(c.potentialBand, 'B');
  assert.equal(c.fuel, 'Mains gas (not community)');
  assert.equal(c.ageBand, '1950-1966');
  assert.deepEqual(c.recommendations.map((r) => r.title), ['Cavity wall insulation', 'Increase loft insulation to 270 mm', 'Solar photovoltaic panels, 2.5 kWp']);
  assert.equal(c.recommendations[0].saving, '£210');
  assert.equal(c.recommendations[2].ratingAfter, 'B 84');
  const ins = Object.fromEntries(c.insulation.map((x) => [x.part, x.status]));
  assert.equal(ins.Walls, 'Not insulated');
  assert.equal(ins.Roof, 'Some insulation (100 mm in the loft)');
  assert.equal(ins.Floor, 'Not insulated');
  assert.equal(ins.Windows, 'Partly double glazed (80% of windows double or triple glazed)');
  assert.deepEqual(c.insulationSavings, [{ what: 'cavity wall insulation', kwh: 1850 }, { what: 'loft insulation', kwh: 420 }]);
  assert.ok(c.features.some((f) => f.name === 'Heating controls' && /TRVs/.test(f.description)));
  const text = AI.compactData({ epc: { latest: c, house: [c], count: 1 }, postcode: 'AB1 3FE' }, { house: { number: '4' } });
  assert.match(text, /EPC INSULATION \(part \| status \| certificate wording\): Walls \| Not insulated/);
  assert.match(text, /EPC HEATING DEMAND THAT INSULATION WOULD SAVE \(kWh a year\): cavity wall insulation 1,850/);
  assert.match(text, /EPC RECOMMENDED IMPROVEMENTS \(in order; cost \| yearly saving \| rating after\): 1\. Cavity wall insulation, cost £500 - £1,500, saves about £210 a year, then C 66/);
  const pdf = Buffer.from(P.housePdf(null, { address: '4 Orchard Way', date: '14 Dec 2026', pictures: {} }, { epc: { latest: c, house: [c], count: 1 }, postcode: 'AB1 3FE' }), 'base64').toString('latin1');
  assert.match(pdf, /\(INSULATION\)/);
  assert.match(pdf, /IMPROVEMENTS RECOMMENDED ON THE EPC/);
  assert.match(pdf, /RATING AFTER/);
});


test('EPC lookup: the certificate answer is one document under "data", with its lists inside', async () => {
  const net = stubNet([
    [/domestic\/search\?postcode=AB1%203ET$/, ok({ data: { assessments: [{ certificateNumber: '0300-0000-0000-0009', addressLine1: '9 Orchard Way', postcode: 'AB1 3ET', registrationDate: '2024-02-01', currentEnergyEfficiencyBand: 'E' }] } })],
    [/certificate\?certificate_number=0300-0000-0000-0009$/, ok({ data: { certificate_number: '0300-0000-0000-0009', current_energy_efficiency_band: 'e', current_energy_efficiency_rating: 48,
      property_summary: [{ name: 'wall', description: 'Solid brick, as built, no insulation (assumed)', energy_efficiency_rating: 1 }, { name: 'roof', description: 'Pitched, 270 mm loft insulation', energy_efficiency_rating: 4 }],
      recommended_improvements: [{ improvement_code: '7', improvement_title: '', indicative_cost: '£4,000 - £14,000', typical_saving: '410', energy_performance_band_improvement: 'd', energy_performance_rating_improvement: 61, sequence: 1 }] } })]
  ]);
  const e = await C.epcLookup(net, 'token', 'AB1 3ET', { number: '9' });
  assert.equal(e.latest.features.length, 2);
  assert.equal(e.latest.insulation[0].status, 'Not insulated');
  assert.equal(e.latest.insulation[1].status, 'Insulated (270 mm in the loft)');
  assert.equal(e.latest.recommendations[0].title, '50 mm internal or external wall insulation');
  assert.ok(!net.calls.some((c) => /recommendations/.test(c.url)), 'no call to an endpoint that does not exist');
});


test('permitted development: conditions in the house\'s, the estate\'s and neighbours\' records', () => {
  const data = {
    planning: {
      house: [{ ref: '19/0100/HH', description: 'Single storey rear extension', decision: 'Approved', decided: '2019-05-01', type: 'Full', sourceType: 'Householder', url: 'u1' }],
      postcode: [
        { ref: '22/0300/F', address: '6 Orchard Way', description: 'Variation of condition 12 (removal of permitted development rights) of 15/0001/F to allow a garden room', decision: 'Refused', url: 'u2' },
        { ref: '21/0200/HH', address: '8 Orchard Way', description: 'Erection of a garden outbuilding', type: 'Full', sourceType: 'Householder', url: 'u3' },
        { ref: '20/0201/HH', address: '9 Orchard Way', description: 'Single storey rear extension', type: 'Full', sourceType: 'Householder', url: 'u4' }],
      estate: [{ ref: '15/0001/F', description: 'Erection of 42 dwellings with access and open space', decision: 'Approved', distanceM: 120, url: 'u5' }]
    },
    sales: { house: [{ date: '2017-06-30', newBuild: true }] },
    designations: { here: [{ label: 'Article 4 direction (permitted development removed)', name: 'Northfield' }] }
  };
  const s = C.pdSignals(data);
  const by = (t) => s.find((x) => x.restriction.startsWith(t));
  assert.equal(by('Neighbours applied to lift').certainty, 'Likely');
  assert.equal(by('Neighbours needed planning permission').certainty, 'To check');
  assert.match(by('The estate').detail, /first sold new in 2017/);
  assert.equal(by('The estate').certainty, 'Likely');
  assert.match(by('Conditions on the house').detail, /19\/0100\/HH/);
  assert.equal(by('Article 4').certainty, 'Confirmed');
  assert.deepEqual(C.pdSignals({}), []);
});

test('radon, clay subsidence, coal mining and past floods from public maps', async () => {
  const seen = [];
  const net = async (spec) => {
    seen.push(spec.url);
    if (/radon\/MapServer\/0\/query/.test(spec.url)) return ok({ features: [{ attributes: { TILE: 'SP4815', CLASS_MAX: 4 } }] });
    if (/geoclimate_basic\/MapServer\/3\/query/.test(spec.url)) return ok({ features: [{ attributes: { CLASS: 'Possible' } }] });
    if (/planning_policy_constraints\/MapServer\/3\/query/.test(spec.url)) return ok({ features: [{ attributes: { NAME: 'Northfield Coalfield' } }] });
    if (/planning_policy_constraints\/MapServer\/0\/query/.test(spec.url)) return ok({ features: [] });
    if (/recorded-flood-outlines/.test(spec.url)) return ok({ type: 'FeatureCollection', features: [
      { properties: { name: 'Mid Brook 2007', start_date: '2007-07-20', end_date: '2007-07-25', flood_src: 'main river', flood_caus: 'channel capacity exceeded' },
        geometry: { type: 'Polygon', coordinates: [[[-1.3060, 51.8560], [-1.3050, 51.8560], [-1.3050, 51.8570], [-1.3060, 51.8570], [-1.3060, 51.8560]]] } },
      { properties: { name: 'At the house', start_date: '1947-03-15' }, geometry: { type: 'Polygon', coordinates: [[[-1.3075, 51.8558], [-1.3068, 51.8558], [-1.3068, 51.8568], [-1.3075, 51.8568], [-1.3075, 51.8558]]] } }] });
    return { status: 404, body: '' };
  };
  const lat = 51.8563, lng = -1.3071;
  const r = await C.radonAt(net, lat, lng);
  assert.equal(r.band, 4); assert.equal(r.affected, true); assert.match(r.meaning, /test the house/);
  assert.equal((await C.clayAt(net, lat, lng)).class, 'Possible');
  const coal = await C.coalAt(net, lat, lng);
  assert.equal(coal.reporting, true); assert.equal(coal.highRisk, false); assert.match(coal.meaning, /coal mining report/);
  const pf = await C.pastFloods(net, lat, lng);
  assert.equal(pf.count, 2); assert.equal(pf.atHouse, true); assert.equal(pf.floods[0].name, 'At the house');
  assert.ok(pf.floods[1].distanceM > 50 && pf.floods[1].distanceM < 150, String(pf.floods[1].distanceM));
  assert.match(seen.find((u) => /recorded-flood/.test(u)), /bbox=-1\.31\d+,51\.85\d+,-1\.30\d+,51\.85\d+/);
  const pdf = Buffer.from(P.housePdf(null, { address: '4 Orchard Way', date: '17 Dec 2026' }, { checkedAt: '2026-12-17', steps: {}, flood: { rivers: { source: 'Rivers and the sea', band: 'Very low' }, surface: null, areas: [], pastFlood: pf }, landfill: [], hazards: { radon: r, clay: { class: 'Possible', meaning: 'm' }, coal: coal, errors: [] } }), 'base64').toString('latin1');
  for (const t of ['(Band 4 of 6)', '(Possible)', '(Coal mining area)', '(PAST FLOODING WITHIN 250 M)', '(At the house)', '(Radon 4/6, Clay possible)']) assert.ok(pdf.includes(t), t);
});

test('EPC in the register\'s newer format: parts by name, improvements by number, floors measured, codes in words', () => {
  const doc = {
    uprn: 1, address_line_1: '4 Orchard Way', post_town: 'Middleton', current_energy_efficiency_band: 'E', energy_rating_current: 50, energy_rating_potential: 72,
    dwelling_type: 'Mid-terrace house', property_type: 0, built_form: 4, total_floor_area: 91.6, habitable_room_count: 5, extensions_count: 1, registration_date: '2024-05-04',
    roofs: [{ description: 'Pitched, 25 mm loft insulation', energy_efficiency_rating: 2 }], walls: [{ description: 'Solid brick, as built, no insulation (assumed)', energy_efficiency_rating: 1 }],
    floors: [{ description: 'Suspended, no insulation (assumed)', energy_efficiency_rating: 0 }], window: { description: 'Fully double glazed', energy_efficiency_rating: 3 },
    main_heating: [{ description: 'Boiler and radiators, mains gas', energy_efficiency_rating: 4 }], main_heating_controls: [{ description: 'Programmer, room thermostat and TRVs', energy_efficiency_rating: 4 }],
    hot_water: { description: 'From main system', energy_efficiency_rating: 4 }, lighting: { description: 'Low energy lighting in all fixed outlets', energy_efficiency_rating: 5 },
    sap_windows: [{ orientation: 1, window_area: 2 }], heating_cost_current: 900, heating_cost_potential: 600,
    renewable_heat_incentive: { impact_of_loft_insulation: -2114, impact_of_solid_wall_insulation: -3560 },
    suggested_improvements: [{ sequence: 1, typical_saving: 360, indicative_cost: '£100 - £350', improvement_details: { improvement_number: 5 }, energy_performance_rating: 56 },
      { sequence: 2, typical_saving: 210, indicative_cost: 9000, improvement_details: { improvement_number: 65 }, energy_performance_rating: 70 }],
    sap_building_parts: [{ identifier: 'Main Dwelling', construction_age_band: 'B', sap_floor_dimensions: [{ floor: 0, total_floor_area: { value: 45.82 }, room_height: { value: 2.45 } }, { floor: 1, total_floor_area: { value: 45.82 }, room_height: { value: 2.6 } }] }]
  };
  const c = C.cleanEpc(doc);
  assert.deepEqual([c.band, c.score, c.potentialBand, c.potentialScore], ['E', 50, 'C', 72]);
  assert.equal(c.propertyType, 'Mid-terrace house'); assert.equal(c.ageBand, '1900-1929'); assert.equal(c.address, '4 Orchard Way, Middleton');
  assert.deepEqual(c.features.map((f) => f.name), ['Walls', 'Roof', 'Floor', 'Windows', 'Main heating', 'Heating controls', 'Hot water', 'Lighting']);
  assert.equal(c.features[0].rating, 'Very poor');
  assert.deepEqual(c.recommendations.map((r) => [r.title, r.cost, r.saving, r.ratingAfter]), [['Increase loft insulation to 270 mm', '£100 - £350', '£360', 'D 56'], ['External wall insulation', '£9,000', '£210', 'C 70']]);
  assert.equal(c.insulation.find((x) => x.part === 'Roof').status, 'Little insulation (25 mm in the loft)');
  assert.deepEqual(c.insulationSavings.map((x) => x.what), ['loft insulation', 'solid wall insulation']);
  assert.equal(C.floorsText(c), 'Ground floor 45.8 m² (ceiling 2.45 m), First floor 45.8 m² (ceiling 2.6 m)');
  assert.equal(c.rooms, '5'); assert.equal(c.extensions, '1');
});


test('the house\'s exact position from Google\'s address lookup, only when it is the building in the same postcode', async () => {
  const answer = (o) => async (spec) => { assert.match(spec.url, /geocode\/json\?address=4%20Orchard%20Way.*components=country%3AGB%7Cpostal_code%3AAB1%203FE/); assert.equal(spec.headers.Referer, 'https://appassets.androidplatform.net/'); return ok(o); };
  const centre = { lat: 51.8563, lng: -1.3071 };
  const res = (type, pc, lat, lng) => ({ status: 'OK', results: [{ formatted_address: '4 Orchard Way, Middleton ' + pc, geometry: { location: { lat, lng }, location_type: type }, address_components: [{ long_name: pc, types: ['postal_code'] }] }] });
  const g = await C.geocodeHouse(answer(res('ROOFTOP', 'AB1 3FE', 51.8571, -1.3080)), 'AIzaX', '4 Orchard Way, Middleton, AB1 3FE', 'ab13fe', centre);
  assert.equal(g.used, true); assert.ok(g.movedM > 90 && g.movedM < 120, String(g.movedM));
  assert.equal((await C.geocodeHouse(answer(res('GEOMETRIC_CENTER', 'AB1 3FE', 51.857, -1.308)), 'k', '4 Orchard Way, Middleton, AB1 3FE', 'AB1 3FE', centre)).used, false);
  assert.match((await C.geocodeHouse(answer(res('ROOFTOP', 'AB1 3FF', 51.857, -1.308)), 'k', '4 Orchard Way, Middleton, AB1 3FE', 'AB1 3FE', centre)).why, /another postcode/);
  await assert.rejects(C.geocodeHouse(answer({ status: 'REQUEST_DENIED', error_message: 'This API project is not authorized to use this API.' }), 'k', '4 Orchard Way, Middleton, AB1 3FE', 'AB1 3FE', centre), /turn on Geocoding API/);
});

test('findings that repeat the summary are left out', () => {
  const x = { summary: '8 crimes were recorded within 500 metres over 12 months, including 1 burglary and 1 vehicle crime.', findings: [
    { text: '8 total crimes were reported within 500 metres over the 12-month period.' },
    { text: 'Two incidents were recorded 15 metres away on Ingleby Paddocks: ask the neighbours about them.' }] };
  assert.deepEqual(P.newFindings(x).map((f) => f.text.slice(0, 13)), ['Two incidents']);
});

test('crime rating against the district, the county police area and the country', () => {
  const C = require('../app/src/main/assets/checks.js');
  assert.strictEqual(C.crimeClass(50, 100), 'Low');
  assert.strictEqual(C.crimeClass(80, 100), 'Below average');
  assert.strictEqual(C.crimeClass(120, 100), 'Above average');
  assert.strictEqual(C.crimeClass(150, 100), 'High');
  const list = [];
  for (let i = 0; i < 60; i++) list.push({ slug: 'burglary', distanceM: 100 + i });
  for (let i = 0; i < 40; i++) list.push({ slug: 'anti-social-behaviour', distanceM: 50 });
  const cr = { radiusM: 500, months: 12, list };
  const rates = { period: 'June 2026', englandWales: 84.6, pfa: { E23000029: { name: 'Thames Valley', rate: 64.1 } }, csp: { E22000305: { name: 'Cherwell', rate: 69.7 } }, cspPeriod: 'March 2024' };
  const r = C.crimeRateOf(cr, { people: 1000, postcodes: 40, radiusM: 500 }, rates, { districtCode: 'E07000177', district: 'Cherwell', pfaCode: 'E23000029', pfa: 'Thames Valley' });
  assert.strictEqual(r.crimes, 60);
  assert.strictEqual(r.local, 60);
  assert.strictEqual(r.classNational, 'Below average');
  assert.strictEqual(r.classCounty, 'Below average');
  assert.strictEqual(r.district.name, 'Cherwell');
  const l = C.crimeRateLines(r);
  assert.match(l.head, /^Below average: 60 crimes per 1,000/);
  assert.strictEqual(l.rows.length, 4);
  const few = C.crimeRateOf(cr, { people: 200, postcodes: 5, radiusM: 1500 }, rates, {}, { crimes: 30 });
  assert.strictEqual(few.local, null);
  assert.match(C.crimeRateLines(few).head, /^No rating/);
});

test('failed checks print a clean reason in the PDF, never a server reply', () => {
  const P = require('../app/src/main/assets/pdf.js');
  const adv = "Google's search is not free with this Gemini key. Add a free web search key in Settings (1,000 searches a month, no card) and the check will find the advert. (Gemini 3.5 Flash-Lite: refused with 429 (You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.g))";
  assert.match(P.cleanReason('advert', adv), /^advert not checked/);
  assert.doesNotMatch(P.cleanReason('advert', adv), /429|quota|https/);
  assert.match(P.cleanReason('ai', 'refused with 429 (You exceeded your current quota)'), /busy or its free limit/);
  assert.strictEqual(P.cleanReason('epc', 'EPC register: not found (HTTP 404 {"error":1})'), 'EPC register: not found');
});

test('amenities: nearest of each and how many within a 10-minute walk, from one OpenStreetMap query', async () => {
  const C = require('../app/src/main/assets/checks.js');
  let url = '';
  const net = async (o) => { url = o.url; return { status: 200, body: JSON.stringify({ elements: [
    { type: 'node', lat: 51.8355, lon: -1.2963, tags: { shop: 'supermarket', name: 'Co-op' } },
    { type: 'way', center: { lat: 51.8450, lon: -1.2963 }, tags: { amenity: 'doctors', name: 'Health Centre' } },
    { type: 'node', lat: 51.8352, lon: -1.2963, tags: { amenity: 'cafe' } },
    { type: 'node', lat: 51.8352, lon: -1.2963, tags: { amenity: 'fast_food', name: 'Chips' } }] }) }; };
  const am = await C.amenitiesAt(net, 51.8350, -1.2963);
  assert.match(decodeURIComponent(url), /overpass-api\.de.*"shop"~"\^\(supermarket\)\$"\]\(around:1500,51\.835000,-1\.296300\)/);
  const by = Object.fromEntries(am.items.map((x) => [x.key, x]));
  assert.strictEqual(by.supermarket.nearest.name, 'Co-op');
  assert.strictEqual(by.supermarket.within, 1);
  assert.strictEqual(by.gp.within, 0);
  assert.ok(by.gp.nearest.distanceM > 500);
  assert.strictEqual(by.restaurant.count, 1);
  assert.strictEqual(am.walkable, 3);
  const l = C.amenityLines(am);
  assert.match(l.head, /^Some within walking distance: 3 of 9/);
  assert.strictEqual(l.rows.find((r) => r[0] === 'Pub')[1], 'None within 1.5 km');
});

test('transport: nearest station, tram or metro, and bus stops, without heritage lines or duplicate poles', async () => {
  const C = require('../app/src/main/assets/checks.js');
  const net = async () => ({ status: 200, body: JSON.stringify({ elements: [
    { type: 'node', lat: 51.8440, lon: -1.2963, tags: { railway: 'station', name: 'Oxford Parkway' } },
    { type: 'node', lat: 51.8360, lon: -1.2963, tags: { railway: 'station', name: 'Steam Halt', usage: 'tourism' } },
    { type: 'node', lat: 51.8700, lon: -1.2963, tags: { railway: 'station', name: 'Tackley' } },
    { type: 'node', lat: 51.8355, lon: -1.2963, tags: { highway: 'bus_stop', name: 'High Street' } },
    { type: 'node', lat: 51.8356, lon: -1.2964, tags: { highway: 'bus_stop', name: 'High Street' } },
    { type: 'node', lat: 51.8370, lon: -1.2963, tags: { highway: 'bus_stop', name: 'Church' } }] }) });
  const tr = await C.transportAt(net, 51.8350, -1.2963);
  assert.strictEqual(tr.rail.name, 'Oxford Parkway');
  assert.strictEqual(tr.busStops400, 2);
  assert.strictEqual(tr.metro, null);
  const l = C.transportLines(tr);
  assert.strictEqual(l.rating, 'Excellent');
  assert.match(l.head, /station 1\.0 km.*2 bus stops within a 5-minute walk/);
  assert.match(l.rows[1][1], /^Tackley/);
});

test('green space: nearest, large and play area, private gardens left out', async () => {
  const C = require('../app/src/main/assets/checks.js');
  const net = async () => ({ status: 200, body: JSON.stringify({ elements: [
    { type: 'way', bounds: { minlat: 51.8352, minlon: -1.2970, maxlat: 51.8356, maxlon: -1.2960 }, tags: { leisure: 'park', name: 'Pocket Park' } },
    { type: 'way', bounds: { minlat: 51.8380, minlon: -1.3000, maxlat: 51.8420, maxlon: -1.2900 }, tags: { leisure: 'recreation_ground', name: 'Rec' } },
    { type: 'way', bounds: { minlat: 51.8350, minlon: -1.2964, maxlat: 51.8351, maxlon: -1.2962 }, tags: { leisure: 'garden' } },
    { type: 'node', lat: 51.8360, lon: -1.2963, tags: { leisure: 'playground' } }] }) });
  const g = await C.greenAt(net, 51.8350, -1.2963);
  assert.strictEqual(g.nearest.name, 'Pocket Park');
  assert.strictEqual(g.large.name, 'Rec');
  assert.ok(g.large.areaHa >= 2);
  assert.strictEqual(g.play.distanceM, 111);
  assert.strictEqual(C.greenLines(g).rating, 'Plenty nearby');
});

test('road noise: the level from a band or a number, quiet when outside the bands', () => {
  const C = require('../app/src/main/assets/checks.js');
  assert.strictEqual(C.noiseValue({ features: [{ properties: { NoiseClass: '60.0-64.9' } }] }), 60);
  assert.strictEqual(C.noiseValue({ features: [{ properties: { GRAY_INDEX: 57.3 } }] }), 57.3);
  assert.strictEqual(C.noiseValue({ features: [] }), null);
  assert.strictEqual(C.noiseLines({ day: null, night: null }).rating, 'Quiet');
  assert.strictEqual(C.noiseLines({ day: 66, night: 58 }).rating, 'Very noisy');
});

test('neighbourhood: deprivation decile and Census shares against England and Wales', async () => {
  const C = require('../app/src/main/assets/checks.js');
  assert.strictEqual(C.nhoodShard('E01028521'), 'E0128');
  assert.strictEqual(C.nhoodShard('W01000123'), 'W010');
  const urls = [];
  const net = async (o) => { urls.push(o.url); return o.url.endsWith('index.json')
    ? { status: 200, body: JSON.stringify({ national: { a: [10, 11, 27, 11], t: [61, 17, 20, 100], h: [30, 28, 100] } }) }
    : { status: 200, body: JSON.stringify({ E01028521: { d: 9, r: 30000, a: [300, 200, 700, 300], t: [400, 50, 50, 500], h: [100, 200, 500] } }) }; };
  const nb = await C.nhoodAt(net, 'E01028521');
  assert.match(urls[0], /\/data\/nhood\/E0128\.json$/);
  const l = C.nhoodLines(nb);
  assert.strictEqual(l.rows.length, 2, 'two short lines');
  assert.strictEqual(l.rows[0][1], 'Decile 9 of 10: among the least deprived 20% in England');
  assert.match(l.rows[1][1], /^80% \(61%\) owned · 20% \(19%\) aged 65\+ · 40% \(28%\) families with children/);
  assert.ok(l.detail.some((r) => r[0] === 'Homes owned' && r[1] === '80% (England and Wales 61%)'), 'every figure still goes to the AI');
  assert.strictEqual(await C.nhoodAt(net, 'S01000001'), null);
});

test('checks run in stages: records together, then the position, then the area checks together', async () => {
  const C = require('../app/src/main/assets/checks.js');
  let inFlight = 0, maxArea = 0, lrDone = 0, geocodeAt = -1, calls = 0;
  const net = async (o) => {
    const u = o.url, n = ++calls;
    inFlight++;
    await new Promise((r) => setTimeout(r, 15));
    inFlight--;
    if (/postcodes\.io\/postcodes\/[A-Z0-9]+$/.test(u)) return { status: 200, body: JSON.stringify({ result: { postcode: 'OX5 1AA', latitude: 51.83, longitude: -1.29, country: 'England', admin_district: 'Cherwell', codes: {} } }) };
    if (/landregistry/.test(u)) { lrDone = n; return { status: 200, body: JSON.stringify({ results: { bindings: [] } }) }; }
    if (/geocode/.test(u)) { geocodeAt = n; return { status: 200, body: JSON.stringify({ status: 'ZERO_RESULTS', results: [] }) }; }
    if (/planit|police|overpass|bgs|environment\.data|planning\.data|raw\.githubusercontent/.test(u)) maxArea = Math.max(maxArea, inFlight + 1);
    return { status: 404, body: '' };
  };
  const d = await C.runAll({ house: { number: '1' }, postcode: 'OX5 1AA' }, { net, googleKey: 'k', pause: async () => {} });
  assert.ok(d.location);
  assert.ok(geocodeAt > lrDone, 'the position is looked up after the sale records');
  assert.ok(maxArea >= 3, 'area checks overlap (' + maxArea + ' at once)');
});

test('deprivation in Scotland and Northern Ireland, compared with that nation only', async () => {
  const C = require('../app/src/main/assets/checks.js');
  assert.strictEqual(C.nhoodShard('S01012345'), 'S0112');
  assert.strictEqual(C.nhoodShard('95AA02W1'), 'NI');
  const net = async (o) => o.url.endsWith('index.json') ? { status: 200, body: '{"national":null}' }
    : { status: 200, body: JSON.stringify({ '95AA02W1': { d: 2, r: 150 }, S01012345: { d: 7, r: 4800 } }) };
  const ni = C.nhoodLines(await C.nhoodAt(net, '95AA02W1'));
  assert.match(ni.rows[0][1], /among the most deprived 20% of neighbourhoods in Northern Ireland/);
  assert.match(ni.note, /Northern Ireland Multiple Deprivation Measure 2017/);
  const sc = C.nhoodLines(await C.nhoodAt(net, 'S01012345'));
  assert.match(sc.note, /2020/);
  assert.match(sc.rows[0][1], /less deprived than average for Scotland/);
});

test('noise: road, rail and aircraft together; unread answers are not checked, not quiet', () => {
  const C = require('../app/src/main/assets/checks.js');
  const l = C.noiseLines({ roadDay: null, roadNight: null, railDay: 62, railNight: 55, airDay: null, airNight: undefined });
  assert.strictEqual(l.rating, 'Noisy');
  assert.match(l.head, /^Noisy: train noise as loud on average as living on a main road/);
  assert.match(l.head, /Very noisy at night: likely to disturb sleep/);
  assert.match(l.rows[1][1], /^Noisy by day \(about 62 dB\) · very noisy at night \(about 55 dB\)$/);
  assert.match(l.rows[2][1], /night not checked/);
  assert.strictEqual(l.short, 'train noise: noisy');
  const quiet = C.noiseLines({ roadDay: null, roadNight: null, railDay: null, railNight: null, airDay: null, airNight: null });
  assert.match(quiet.head, /^Quiet: outside the mapped road, rail and aircraft noise, like living on a quiet residential street/);
  assert.strictEqual(C.noiseLines({ day: null, night: null }).rating, 'Quiet');
});

test('shops, stations and parks: one OpenStreetMap request, each check takes only its own features', async () => {
  const C = require('../app/src/main/assets/checks.js');
  let calls = 0;
  const net = async (o) => { calls++; return { status: 200, body: JSON.stringify({ elements: [
    { type: 'node', lat: 51.8355, lon: -1.2963, tags: { shop: 'supermarket', name: 'Co-op' } },
    { type: 'way', bounds: { minlat: 51.8352, minlon: -1.2970, maxlat: 51.8356, maxlon: -1.2960 }, tags: { leisure: 'park', name: 'Pocket Park' } },
    { type: 'node', lat: 51.8440, lon: -1.2963, tags: { railway: 'station', name: 'Oxford Parkway' } },
    { type: 'node', lat: 51.8356, lon: -1.2963, tags: { highway: 'bus_stop', name: 'High Street' } }] }) }; };
  const els = await C.osmArea(net, 51.835, -1.2963);
  const [am, tr, g] = await Promise.all([C.amenitiesAt(net, 51.835, -1.2963, els), C.transportAt(net, 51.835, -1.2963, els), C.greenAt(net, 51.835, -1.2963, els)]);
  assert.strictEqual(calls, 1, 'one request for all three');
  assert.strictEqual(am.items.find((x) => x.key === 'supermarket').nearest.name, 'Co-op');
  assert.strictEqual(tr.rail.name, 'Oxford Parkway');
  assert.strictEqual(tr.busStops400, 1);
  assert.strictEqual(g.nearest.name, 'Pocket Park');
  assert.ok(!g.play, 'a shop or station is never a park');
});

test('the environment data server: two requests at a time, and "too many requests" tried again', async () => {
  const C = require('../app/src/main/assets/checks.js');
  let inFlight = 0, most = 0, refusals = 0;
  const raw = async (o) => {
    inFlight++; most = Math.max(most, inFlight);
    await new Promise((r) => setTimeout(r, 10));
    inFlight--;
    if (/surface/.test(o.url) && refusals < 2) { refusals++; return { status: 429, body: 'You are making too many requests.' }; }
    return { status: 200, body: '{}' };
  };
  const net = C.politeNet(raw, async () => {});
  const urls = ['rivers', 'surface', 'noise1', 'noise2', 'noise3', 'noise4', 'landfill'].map((k) => 'https://environment.data.gov.uk/x/' + k);
  const res = await Promise.all(urls.map((url) => net({ url })));
  assert.ok(most <= 2, 'at most two at once (' + most + ')');
  assert.ok(res.every((r) => r.status === 200), 'the refused surface water map was tried again');
  assert.strictEqual(refusals, 2);
  const other = await net({ url: 'https://data.police.uk/api/x' });
  assert.strictEqual(other.status, 200);
});

test('coal mining: when one map service is not found, the next official route answers', async () => {
  const C = require('../app/src/main/assets/checks.js');
  const urls = [];
  const net = async (o) => {
    urls.push(o.url);
    if (/coal_mining_reporting_areas/.test(o.url)) return { status: 200, body: '{"error":{"code":404,"message":"Service not found","details":[]}}' };
    if (/planning_policy_constraints\/MapServer\/3\//.test(o.url)) return { status: 200, body: JSON.stringify({ features: [{ attributes: { NAME: 'Leicestershire' } }] }) };
    if (/planning_policy_constraints\/MapServer\/0\//.test(o.url)) return { status: 200, body: '{"features":[]}' };
    return { status: 404, body: '' };
  };
  const r = await require('../app/src/main/assets/checks.js').coalAt(net, 52.7, -1.4);
  assert.strictEqual(r.reporting, true);
  assert.strictEqual(r.route, 1);
  assert.strictEqual(r.highRisk, false);
  assert.match(r.meaning, /reporting area/);
});

test('transport: a station 2.4 km away with no bus stop nearby is Limited, not Good', () => {
  const C = require('../app/src/main/assets/checks.js');
  const far = { rail: { name: 'Tackley', distanceM: 2400, walkMin: 38 }, rail2: null, metro: null, bus: null, busStops400: 0, busStops800: 0 };
  assert.strictEqual(C.transportLines(far).rating, 'Limited');
  assert.strictEqual(C.transportLines(Object.assign({}, far, { bus: { name: 'Green', distanceM: 600, walkMin: 9 } })).rating, 'Good');
  assert.strictEqual(C.transportLines(Object.assign({}, far, { rail: { name: 'X', distanceM: 9000, walkMin: 140 } })).rating, 'Poor');
});

test('OpenStreetMap busy: tried again, then the public mirror', async () => {
  const C = require('../app/src/main/assets/checks.js');
  const hosts = [];
  const net = async (o) => {
    hosts.push(o.url.split('/')[2]);
    if (/overpass-api\.de/.test(o.url)) return { status: 502, body: '# 502 Gateway Timeout This Overpass API server is currently at capacity.' };
    return { status: 200, body: JSON.stringify({ elements: [{ type: 'node', lat: 51.8355, lon: -1.2963, tags: { shop: 'supermarket', name: 'Co-op' } }] }) };
  };
  const els = await C.osmArea(net, 51.835, -1.2963, async () => {});
  assert.deepStrictEqual(hosts, ['overpass-api.de', 'overpass-api.de', 'overpass.private.coffee']);
  assert.strictEqual(els.length, 1);
  const allBusy = async () => ({ status: 504, body: 'busy' });
  await assert.rejects(C.osmArea(allBusy, 51.835, -1.2963, async () => {}), /busy just now \(error 504\)/);
});

test('flood: a refused surface water question is answered from the map picture', async () => {
  const C = require('../app/src/main/assets/checks.js');
  const size = 121, px = new Uint8ClampedArray(size * size * 4);   // an empty (transparent) picture: no risk at the house
  const net = async (o) => /GetFeatureInfo/.test(o.url) ? { status: 429, body: 'You are making too many requests.' } : { status: 200, base64: 'iVBORw0KGgo=' };
  const f = await C.floodSource(net, { base: 'https://environment.data.gov.uk/spatialdata/nafra2-risk-of-flooding-from-surface-water/wms', layer: 'rofsw', name: 'Surface water', by: 'Environment Agency' }, 51.8, -1.27, async () => px);
  assert.strictEqual(f.band, 'Very low or none');
  assert.strictEqual(f.fromPicture, true);
});


test('price and sales: each sale once (no repeat of the Land Registry sales in the AI history or as Last sold)', () => {
  const P = require('../app/src/main/assets/pdf.js');
  const sales = { house: [{ date: '2024-10-11', price: 118750 }, { date: '2020-09-18', price: 115000 }] };
  const hist = [
    { date: '11 October 2024', event: 'Sold', price: '£118,750', source: 'public sale records' },
    { date: '18 September 2020', event: 'Completion', price: '£115,000', source: 'public sale records' },
    { date: 'March 2024', event: 'Listed for sale', price: '£125,000', source: 'the advert' }];
  const left = P.otherPriceEvents(hist, sales);
  assert.deepStrictEqual(left.map((h) => h.event), ['Listed for sale']);
  assert.strictEqual(P.otherPriceEvents(hist, null).length, 3, 'without sale records the AI history is shown whole');
});

test('advert history: no neighbours\' sales when no sale matched this house; listing events stay', () => {
  const P = require('../app/src/main/assets/pdf.js');
  const sales = { house: [], postcode: [{ date: '2018-01-10', price: 440000 }, { date: '2025-08-22', price: 780000 }], nearby: [{ date: '2024-05-01', price: 610000 }] };
  const hist = [
    { date: '2018-01-10', event: 'Sale of 9 The Homestead', price: '£440,000', source: 'public sale records' },
    { date: '2025-08-22', event: 'Sale of 1 The Homestead', price: '£780,000', source: 'the advert' },
    { date: '2024-05-01', event: 'Neighbour', price: '£610,000', source: '' },
    { date: 'Oct 2026', event: 'Listed for sale', price: '£780,000', source: 'the advert' },
    { date: 'Nov 2026', event: 'Price reduced', price: '£750,000', source: 'the advert' },
    { date: 'Dec 2026', event: 'Sold STC', price: '£750,000', source: 'the advert' }];
  assert.deepStrictEqual(P.otherPriceEvents(hist, sales).map((h) => h.event), ['Listed for sale', 'Price reduced', 'Sold STC']);
});

test('OpenStreetMap: a mirror answering a busy page (not map data) is skipped for the next server', async () => {
  const C = require('../app/src/main/assets/checks.js');
  const hosts = [];
  const net = async (o) => {
    const h = o.url.split('/')[2]; hosts.push(h);
    if (h === 'overpass-api.de') return { status: 502, body: '# 502 Gateway Timeout' };
    if (h === 'overpass.private.coffee') return { status: 200, body: '<html>Too many requests, slow down</html>' };
    return { status: 200, body: JSON.stringify({ elements: [{ type: 'node', lat: 51.8, lon: -1.3, tags: { amenity: 'pub', name: 'The Lamb' } }] }) };
  };
  const els = await C.osmArea(net, 51.8, -1.3, async () => {});
  assert.deepStrictEqual(hosts, ['overpass-api.de', 'overpass-api.de', 'overpass.private.coffee', 'overpass.kumi.systems']);
  assert.strictEqual(els[0].tags.name, 'The Lamb');
});

test('parks: measured to the real boundary, not the outline box (a big park beside a village)', async () => {
  const C = require('../app/src/main/assets/checks.js');
  const lat = 51.8344, lng = -1.3472;
  // an L-shaped park: its box covers the house, but the house is outside it (about 220 m to the west edge)
  const park = { type: 'relation', bounds: { minlat: 51.82, minlon: -1.36, maxlat: 51.86, maxlon: -1.33 }, tags: { leisure: 'park', name: 'Big Park' },
    members: [{ type: 'way', role: 'outer', geometry: [{ lat: 51.86, lon: -1.36 }, { lat: 51.86, lon: -1.33 }, { lat: 51.84, lon: -1.33 }, { lat: 51.84, lon: -1.344 }, { lat: 51.82, lon: -1.344 }, { lat: 51.82, lon: -1.36 }, { lat: 51.86, lon: -1.36 }] }] };
  const inPark = { type: 'way', tags: { leisure: 'park', name: 'Green' }, geometry: [{ lat: 51.834, lon: -1.348 }, { lat: 51.834, lon: -1.346 }, { lat: 51.835, lon: -1.346 }, { lat: 51.835, lon: -1.348 }, { lat: 51.834, lon: -1.348 }] };
  const e1 = C.edgeDistance(park, lat, -1.340);
  assert.ok(e1.distanceM > 150 && e1.distanceM < 300, 'outside the L: ' + e1.distanceM + ' m');
  assert.ok(e1.areaHa > 500, 'a big park: ' + e1.areaHa + ' ha');
  assert.strictEqual(C.edgeDistance(inPark, lat, lng).distanceM, 0, 'inside a park is 0 m');
  const net = async () => ({ status: 200, body: JSON.stringify({ elements: [park] }) });
  const g = await C.greenAt(net, lat, -1.340);
  assert.ok(g.nearest.distanceM > 150, 'no more "0 m" from the box');
});

test('council tax: the advert band is ignored, and every council tax line comes from the app', () => {
  const C = require('../app/src/main/assets/checks.js');
  const P = require('../app/src/main/assets/pdf.js');
  const t = { council: 'West Oxfordshire', year: '2026/27', bandD: 2567, bands: { A: 1711, B: 1997, C: 2282, D: 2567, E: 3137, F: 3708, G: 4278, H: 5134 } };
  const data = { nation: 'England', councilTax: t, location: { district: 'West Oxfordshire' } };
  const v = C.councilTaxView(data, { advert: { text: 'Council Tax Band: A ... council tax band F' } });
  const two = C.councilTaxLines(v);
  assert.strictEqual(two.value, 'Band not confirmed');
  assert.doesNotMatch(two.detail, /advert/);
  assert.strictEqual(C.councilTaxNote(t, v), "West Oxfordshire 2026/27: this house's band is not known: check the official band search. Council average (Band D, not this house's band): £2,567 a year");
  const facts = [{ label: 'Council Tax Band', value: 'Band F (£3,708/yr 2026/27)', source: 'the advert text' }, { label: 'Tenure', value: 'Freehold', source: 'the advert' }];
  const fixed = P.councilFacts(facts, two);
  assert.deepStrictEqual(fixed[0], { label: 'Council tax', value: 'Band not confirmed', source: 'not confirmed: official band search' });
  assert.strictEqual(fixed[1].value, 'Freehold');
  const mine = C.councilTaxLines(C.councilTaxView(data, { councilBand: 'F', advert: { text: 'Council Tax Band: A' } }));
  assert.strictEqual(P.councilFacts(facts, mine)[0].value, 'Band F: £3,708 a year');
  assert.strictEqual(P.councilFacts(facts, mine)[0].source, 'official band, entered');
});


test('rooms are judged for their type, money given as an object reads, and landfill sites are numbered with waste and years', () => {
  const P = require('../app/src/main/assets/pdf.js');
  const C = require('../app/src/main/assets/checks.js');
  const ra = P.roomAnalysis([{ room: 'Bedroom 3', size: '3.68 x 2.64 m' }, { room: 'Principal Bedroom', size: '3.60 x 3.53 m' }, { room: 'Box room', size: '2.0 x 2.4 m' }, { room: 'Bedroom 4', size: "11'9\" x 9'7\"" },
    { room: 'Kitchen / Dining Room', size: '8.25 x 4.40 m', area_m2: 36.3 }, { room: 'Garage', size: '5.90 x 2.40 m' }, { room: 'Hall', size: '' }], 139);
  assert.deepStrictEqual(ra.rows.map((x) => x.verdict), ['Single bedroom', 'Double bedroom', 'Below the single bedroom standard, narrow (under 2.15 m)', 'Single bedroom', 'Large kitchen diner', 'Too narrow for most cars', '']);
  assert.match(ra.lines[0], /^4 bedrooms on the plan: 1 double, 2 single, 1 below the single standard/);
  assert.match(ra.lines[1], /add up to 74 m² of the 139 m² on the energy certificate/);
  assert.strictEqual(P.roomKind('Box room'), 'bedroom'); assert.strictEqual(P.roomKind('Utility'), 'other');
  assert.strictEqual(C.pounds({ value: 123, currency: 'GBP' }), '£123');
  assert.strictEqual(P.okMoney('[object Object]'), '');
  const l = C.parseLandfill({ features: [{ properties: { site_name: 'Old Tip', firstinput: '1937-01-01Z', lastinput: '1978-01-01Z', inert: 'Yes', household: 'Yes', special: null },
    geometry: { type: 'Polygon', coordinates: [[[-1.401, 51.801], [-1.399, 51.801], [-1.399, 51.803], [-1.401, 51.801]]] } }] }, 51.8, -1.4);
  assert.strictEqual(l[0].years, '1937 to 1978'); assert.strictEqual(l[0].waste, 'inert, household'); assert.strictEqual(l[0].outline[0].length, 4);
  const box = C.staticBox(51.8, -1.4, 14, 640, 480), px = C.staticPixel(box, 51.8, -1.4, 2);
  assert.ok(Math.abs(px.x - 640) < 0.01 && Math.abs(px.y - 480) < 0.01, 'the house is at the centre of the picture');
});

test('mobile: Ofcom\'s new 0-4 score per network, at the house or as a range in the postcode', () => {
  const C = require('../app/src/main/assets/checks.js');
  const rows = [{ ' uprn ': '1', ' address_short_description ': '2 RENOWN COURT', Mc_EE: 4, Mc_TH: 3, Mc_O2: 4, Mc_VO: 2 }, { ' uprn ': '2', ' address_short_description ': '4 RENOWN COURT', Mc_EE: 3, Mc_TH: 1, Mc_O2: 4, Mc_VO: 2 }]
    .map((e) => { const o = {}; Object.keys(e).forEach((k) => { o[k.trim()] = e[k]; }); return o; });
  const at = C.mobileSummary(rows, { number: '2', street: 'Renown Court' });
  assert.strictEqual(at.matched, true);
  assert.strictEqual(at.operators.EE.Coverage, 'Good indoors and outdoors');
  assert.strictEqual(at.headline, 'Good indoors on 2 of 4 networks (EE, O2); good outdoors on 4');
  const pc = C.mobileSummary(rows, { number: '9', street: 'Elsewhere' });
  assert.strictEqual(pc.matched, false);
  assert.strictEqual(pc.operators.Three.Coverage, 'Variable outdoors to good outdoors, variable indoors');
});
