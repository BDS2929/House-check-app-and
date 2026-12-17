"""
Builds the schools list the app uses, for the whole UK (all Open Government Licence):
- England and Wales: the Department for Education's Get Information about Schools (GIAS)
  daily download, with Ofsted grades from Ofsted's monthly management information;
- Scotland: the Scottish Government's School Roll and Locations (maps.gov.scot);
- Northern Ireland: the Department of Education's School Locations (OpenDataNI).

Schools with their grade (England), ages, type and coordinates, split into map cells of
0.2 degrees of latitude by 0.3 degrees of longitude: schools/<lat cell>_<lng cell>.json.
The app downloads the cells within 5 km of a house.

Run by .github/workflows/schools.yml once a month; the result is pushed to the
"data" branch. Usage: python scripts/build_schools.py OUT_DIR
"""
import csv
import datetime
import io
import json
import math
import os
import re
import sys
import urllib.request

from pyproj import Transformer

BASE = 'https://ea-edubase-api-prod.azurewebsites.net/edubase/downloads/public/edubasealldata{}.csv'
CELL_LAT, CELL_LNG = 0.2, 0.3
GROUPS = {'Academies', 'Free Schools', 'Local authority maintained schools', 'Independent schools', 'Special schools', 'Welsh schools'}
FIELDS = ['urn', 'name', 'phase', 'type', 'ages', 'gender', 'religion', 'admissions', 'pupils', 'capacity', 'lat', 'lng',
          'ofsted', 'ofstedDate', 'postcode', 'la', 'website', 'independent', 'special', 'nation']
SCOT_SCHOOLS = 'https://maps.gov.scot/server/rest/services/ScotGov/UtilityGovernmental/MapServer/0/query'
NI_PACKAGE = 'https://admin.opendatani.gov.uk/api/3/action/package_show?id=locate-a-school'
WELSH_PRIMARY = re.compile(r'primary|infant|junior|\bc\.?\s?p\.?\b|\bcp\b|gynradd|babanod|iau\b|church in wales|\br\.?c\.?\b', re.I)
WELSH_SECONDARY = re.compile(r'high school|comprehensive|uwchradd|gyfun|secondary|\bacademy\b|grammar|\bcollege\b', re.I)
WELSH_SKIP = re.compile(r'nursery|meithrin|pupil referral|\bpru\b', re.I)


def download():
    today = datetime.date.today()
    for back in range(14):
        day = (today - datetime.timedelta(days=back)).strftime('%Y%m%d')
        url = BASE.format(day)
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'MyHouseCheck schools data build (github.com/BDS2929/House-check-app-and)'})
            with urllib.request.urlopen(req, timeout=180) as r:
                body = r.read()
            if len(body) > 1_000_000:
                print('downloaded', url, len(body), 'bytes')
                return day, body
            print('too small:', url, len(body))
        except Exception as e:  # noqa: BLE001 - try the day before
            print('not available:', url, e)
    sys.exit('No GIAS download found in the last 14 days')


def iso(d):
    d = (d or '').strip()
    for fmt in ('%d-%m-%Y', '%d/%m/%Y', '%Y-%m-%d'):
        try:
            return datetime.datetime.strptime(d, fmt).date().isoformat()
        except ValueError:
            pass
    return ''


def num(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


OFSTED_PAGES = [
    'https://www.gov.uk/api/content/government/statistics/monthly-management-information-ofsteds-school-inspections-outcomes',
    'https://www.gov.uk/api/content/government/statistical-data-sets/monthly-management-information-ofsteds-school-inspections-outcomes',
]
REPORT_CARD = ('inclusion', 'curriculum', 'achievement', 'attendance', 'behaviour', 'personal development', 'leadership', 'early years', 'post-16', 'safeguarding')
SHORT_AREA = [('safeguarding', 'Safeguarding'), ('inclusion', 'Inclusion'), ('curriculum', 'Curriculum'), ('achievement', 'Achievement'), ('behaviour', 'Behaviour'),
              ('personal development', 'Personal development'), ('leadership', 'Leadership'), ('early years', 'Early years'), ('post-16', 'Post-16')]
SHORT_GRADE = {'strong standard': 'Strong', 'expected standard': 'Expected', 'exceptional': 'Exceptional', 'needs attention': 'Needs attention',
               'urgent improvement': 'Urgent improvement', 'met': 'met', 'not met': 'not met'}
GRADES = {'1': 'Outstanding', '2': 'Good', '3': 'Requires improvement', '4': 'Inadequate'}


def get(url, timeout=180):
    req = urllib.request.Request(url, headers={'User-Agent': 'MyHouseCheck schools data build (github.com/BDS2929/House-check-app-and)'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def ofsted_grades():
    """URN -> (grade text, date), from Ofsted's monthly management information (latest inspections)."""
    links = []
    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if k in ('url', 'href') and isinstance(v, str) and v.lower().endswith(('.csv', '.ods', '.xlsx')):
                    links.append((o.get('title') or '', v))
                walk(v)
        elif isinstance(o, list):
            for x in o:
                walk(x)
    for page_url in OFSTED_PAGES:
        try:
            walk(json.loads(get(page_url)))
        except Exception as e:  # noqa: BLE001
            print('Ofsted page not available:', page_url, e)
    print('Ofsted files:', [t for t, _ in links][:12])
    def when(l):  # the "as at" date in the title, newest first
        m = __import__('re').search(r'(\d{1,2}) (\w+) (\d{4})', l[0] + ' ' + l[1].replace('_', ' '))
        if not m:
            return ''
        for fmt in ('%d %B %Y', '%d %b %Y'):
            try:
                return datetime.datetime.strptime(' '.join(m.groups()), fmt).date().isoformat()
            except ValueError:
                pass
        return ''
    pick = [l for l in links if l[1].lower().endswith('.csv') and 'latest' in (l[0] + l[1]).lower() and 'state' in (l[0] + l[1]).lower() and 'independent' not in (l[0] + l[1]).lower()]
    pick.sort(key=when, reverse=True)
    print('Ofsted latest-inspection files:', [(when(l), l[0]) for l in pick[:3]])
    if not pick:
        print('no Ofsted CSV found')
        return {}
    url = pick[0][1]
    if url.startswith('/'):
        url = 'https://www.gov.uk' + url
    try:
        raw = get(url)
    except Exception as e:  # noqa: BLE001
        print('Ofsted CSV not available:', url, e)
        return {}
    text = raw.decode('utf-8-sig', errors='replace') if raw[:3] == b'\xef\xbb\xbf' else raw.decode('cp1252', errors='replace')
    lines = text.splitlines()
    start = next((i for i, l in enumerate(lines[:30]) if 'urn' in l.lower().split(',')[0].lower() or ',urn,' in (',' + l.lower() + ',') or l.lower().startswith('"urn')), 0)
    reader = csv.DictReader(io.StringIO('\n'.join(lines[start:])))
    heads = reader.fieldnames or []
    print('Ofsted CSV:', url)
    print('Ofsted columns:', [h for h in heads][:60])
    def col(*words):
        for h in heads:
            hl = h.lower()
            if all(w in hl for w in words):
                return h
        return None
    urn_c = col('urn')
    overall_c = col('overall effectiveness') or col('overall', 'effectiveness')
    date_c = col('inspection', 'end', 'date') or col('publication', 'date') or col('inspection', 'date')
    card = [h for h in heads if any(w in h.lower() for w in REPORT_CARD) and 'previous' not in h.lower() and 'oeif' not in h.lower()]
    other_overall = [h for h in heads if 'overall effectiveness' in h.lower() and h != overall_c]
    ungraded_c = next((h for h in heads if 'ungraded' in h.lower() and 'outcome' in h.lower()), None)
    ungraded_date_c = next((h for h in heads if 'ungraded' in h.lower() and 'publication' in h.lower()), None)
    oeif_parts = [(h, n) for w, n in (('quality of education', 'Quality of education'), ('behaviour and attitudes', 'Behaviour'), ('personal development', 'Personal development'), ('leadership and management', 'Leadership'))
                  for h in heads if 'oeif' in h.lower() and w in h.lower()]
    oeif_date_c = next((h for h in heads if 'oeif' in h.lower() and 'publication' in h.lower()), None) or next((h for h in heads if 'oeif' in h.lower() and 'start date' in h.lower()), None)
    out = {}
    for r in reader:
        urn = num(r.get(urn_c)) if urn_c else None
        if not urn:
            continue
        grade = ''
        # a report card (inspections from November 2025) comes first: it is the newer judgement
        if card:
            parts = []
            for h in card:
                v = (r.get(h) or '').strip()
                if not v or v.lower() in ('null', 'na', 'n/a', 'not applicable', '9', 'not inspected'):
                    continue
                area = next((n for w, n in SHORT_AREA if w in h.lower()), h.strip())
                parts.append(area + ' ' + SHORT_GRADE.get(v.lower(), v))
            grade = ('Report card: ' + ', '.join(parts)) if parts else ''
        when = iso(r.get(date_c)) if date_c and grade else ''
        if not grade and overall_c:
            v = (r.get(overall_c) or '').strip()
            grade = GRADES.get(v, v if v and v.lower() not in ('null', 'not judged', '9', 'na') else '')
            for h in other_overall:          # an earlier graded inspection, when the latest was ungraded
                if grade:
                    break
                v = (r.get(h) or '').strip()
                if v in GRADES:
                    grade = GRADES[v]
            if not grade and oeif_parts:
                # from September 2024 to November 2025 there was no overall grade, only these judgements
                bits = []
                for h, name in oeif_parts:
                    v = (r.get(h) or '').strip()
                    if v in GRADES:
                        bits.append(name + ' ' + GRADES[v].lower())
                grade = ('Judgements: ' + ', '.join(bits)) if bits else ''
            when = iso(r.get(oeif_date_c)) if oeif_date_c and grade else ''
            if not grade and ungraded_c:
                # an ungraded inspection that kept the earlier grade: "School remains Good"
                v = (r.get(ungraded_c) or '').strip()
                if v and v.upper() != 'NULL':
                    grade = v
                    when = iso(r.get(ungraded_date_c)) if ungraded_date_c else ''
        out[urn] = (grade[:220], when)
    print('Ofsted grades read:', len(out), 'overall column:', overall_c, 'report card columns:', card)
    from collections import Counter
    print('examples:', [v for v in list(out.values()) if v[0].startswith('Report')][:2], Counter(v[0] for v in out.values() if not v[0].startswith('Report')).most_common(6), 'with a date:', sum(1 for v in out.values() if v[1]))
    return out


def keyed(attrs):
    """Case- and punctuation-free keys, to read datasets whose column names vary."""
    return {re.sub(r'[^a-z0-9]', '', k.lower()): v for k, v in attrs.items()}


def first(d, *names):
    for n in names:
        for k, v in d.items():
            if n in k and v not in (None, '', 'NULL'):
                return v
    return None


def scotland():
    """Scottish Government School Roll and Locations: every school with its position."""
    out, offset = [], 0
    while True:
        url = SCOT_SCHOOLS + '?where=1%3D1&outFields=*&outSR=4326&returnGeometry=true&f=json&resultRecordCount=1000&resultOffset=' + str(offset)
        page = json.loads(get(url))
        feats = page.get('features') or []
        if offset == 0 and feats:
            print('Scotland fields:', list(feats[0].get('attributes', {}).keys()))
        for f in feats:
            a, g = keyed(f.get('attributes') or {}), f.get('geometry') or {}
            if g.get('x') is None or g.get('y') is None:
                continue
            uid = str(first(a, 'schuid') or '')
            kind = str(first(a, 'schooltype', 'type') or '')
            phase = 'Secondary' if uid.endswith('S') and not uid.endswith('SP') or 'second' in kind.lower() else 'Primary' if uid.endswith('P') or 'primary' in kind.lower() else ''
            special = uid.endswith('SP') or 'special' in kind.lower()
            out.append([num(first(a, 'seedcode', 'seed')), str(first(a, 'schoolname', 'name') or '').strip(), phase, kind or ('Special school' if special else ''), '', '',
                        str(first(a, 'denomination') or '') if str(first(a, 'denomination') or '').lower() not in ('non-denominational', 'non denominational', 'none') else '',
                        '', num(first(a, 'pupilroll', 'roll', 'pupils')), None, round(g['y'], 5), round(g['x'], 5), '', '', str(first(a, 'postcode') or ''),
                        str(first(a, 'laname', 'localauthority', 'council') or ''), '', False, special, 'Scotland'])
        if not page.get('exceededTransferLimit') and len(feats) < 1000:
            break
        offset += len(feats)
        if offset > 20000:
            break
    return out


def northern_ireland():
    """Department of Education (NI) School Locations, from OpenDataNI."""
    pkg = json.loads(get(NI_PACKAGE))
    res = [r for r in pkg['result']['resources'] if str(r.get('format', '')).lower() == 'csv' or str(r.get('url', '')).lower().endswith('.csv')]
    if not res:
        raise RuntimeError('no CSV in the OpenDataNI dataset')
    def newest(r):
        years = re.findall(r'(20\d\d)', (r.get('name') or '') + ' ' + (r.get('url') or ''))
        return (max(years) if years else '0000', r.get('last_modified') or r.get('metadata_modified') or r.get('created') or '')
    res.sort(key=newest, reverse=True)
    print('NI files:', [(r.get('name'), newest(r)) for r in res][:8])
    raw = get(res[0]['url'])
    text = raw.decode('utf-8-sig', errors='replace')
    rows = list(csv.DictReader(io.StringIO(text)))
    print('NI file:', res[0]['url'], 'columns:', list(rows[0].keys()) if rows else [])
    out = []
    for r in rows:
        a = keyed(r)
        lat, lng = first(a, 'latitude'), first(a, 'longitude')
        try:
            lat, lng = float(lat), float(lng)
        except (TypeError, ValueError):
            continue
        kind = str(first(a, 'institutiontype', 'institut1', 'type') or '')
        if 'nursery' in kind.lower() and 'primary' not in kind.lower():
            continue
        phase = 'Primary' if 'primary' in kind.lower() and 'post' not in kind.lower() else 'Secondary' if any(w in kind.lower() for w in ('secondary', 'grammar', 'post primary', 'post-primary')) else ''
        out.append([num(first(a, 'deref', 'reference', 'institutionref')), str(first(a, 'institutionname', 'institutio', 'name') or '').strip(), phase, kind, '', '', str(first(a, 'management', 'category') or ''),
                    'Selective' if 'grammar' in kind.lower() else '', num(first(a, 'enrolment', 'pupils')), None, round(lat, 5), round(lng, 5), '', '', str(first(a, 'postcode') or ''),
                    str(first(a, 'county', 'town') or ''), '', False, 'special' in kind.lower(), 'Northern Ireland'])
    return out


def main(out_dir):
    day, body = download()
    csv.field_size_limit(10_000_000)
    text = body.decode('cp1252', errors='replace')
    rows = csv.DictReader(io.StringIO(text))
    print('GIAS Ofsted columns:', [h for h in (rows.fieldnames or []) if 'fsted' in h.lower() or 'inspect' in h.lower()])
    grades = ofsted_grades()
    to_wgs = Transformer.from_crs('EPSG:27700', 'EPSG:4326', always_xy=True)
    cells, count, skipped = {}, 0, 0
    for r in rows:
        if not (r.get('EstablishmentStatus (name)') or '').startswith('Open'):
            continue
        group = r.get('EstablishmentTypeGroup (name)') or ''
        if group not in GROUPS:
            continue
        phase = r.get('PhaseOfEducation (name)') or ''
        name = (r.get('EstablishmentName') or '').strip()
        nation = 'Wales' if group == 'Welsh schools' else 'England'
        if nation == 'Wales':
            # GIAS gives Welsh schools without a phase: it is read from the name
            if WELSH_SKIP.search(name):
                continue
            phase = 'Secondary' if WELSH_SECONDARY.search(name) else 'Primary' if WELSH_PRIMARY.search(name) else ''
        independent = group == 'Independent schools'
        special = group == 'Special schools' or 'special' in (r.get('TypeOfEstablishment (name)') or '').lower()
        if phase in ('Nursery', '16 plus') and not independent:
            continue
        e, n = num(r.get('Easting')), num(r.get('Northing'))
        if not e or not n:
            skipped += 1
            continue
        lng, lat = to_wgs.transform(e, n)
        low, high = num(r.get('StatutoryLowAge')), num(r.get('StatutoryHighAge'))
        rating = (r.get('OfstedRating (name)') or '').strip()
        insp = iso(r.get('OfstedLastInsp'))
        g = grades.get(num(r.get('URN')))
        if g and g[0]:
            rating, insp = g[0], g[1] or insp
        rec = [
            num(r.get('URN')), name, phase if phase != 'Not applicable' else '',
            (r.get('TypeOfEstablishment (name)') or '').strip(),
            '%s to %s' % (low, high) if low is not None and high is not None else '',
            (r.get('Gender (name)') or '').strip(),
            '' if (r.get('ReligiousCharacter (name)') or '').strip() in ('', 'None', 'Does not apply', 'Not applicable') else r.get('ReligiousCharacter (name)').strip(),
            (r.get('AdmissionsPolicy (name)') or '').strip() if (r.get('AdmissionsPolicy (name)') or '').strip() not in ('Not applicable', 'Non-selective') else '',
            num(r.get('NumberOfPupils')), num(r.get('SchoolCapacity')), round(lat, 5), round(lng, 5),
            '' if rating in ('', 'Not applicable') else rating, insp,
            (r.get('Postcode') or '').strip(), (r.get('LA (name)') or '').strip(), (r.get('SchoolWebsite') or '').strip(),
            independent, special, nation,
        ]
        key = '%d_%d' % (math.floor(lat / CELL_LAT), math.floor(lng / CELL_LNG))
        cells.setdefault(key, []).append(rec)
        count += 1
    for reader in (scotland, northern_ireland):
        try:
            extra = reader()
        except Exception as e:  # noqa: BLE001 - the rest of the UK is still published
            print(reader.__name__, 'failed:', e)
            extra = []
        for rec in extra:
            key = '%d_%d' % (math.floor(rec[10] / CELL_LAT), math.floor(rec[11] / CELL_LNG))
            cells.setdefault(key, []).append(rec)
            count += 1
        print(reader.__name__, 'schools:', len(extra))
    os.makedirs(os.path.join(out_dir, 'schools'), exist_ok=True)
    built = '%s-%s-%s' % (day[:4], day[4:6], day[6:])
    for key, recs in cells.items():
        with open(os.path.join(out_dir, 'schools', key + '.json'), 'w', encoding='utf-8') as f:
            json.dump({'built': built, 'fields': FIELDS, 'rows': recs}, f, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(out_dir, 'schools', 'index.json'), 'w', encoding='utf-8') as f:
        json.dump({'built': built, 'schools': count, 'cells': sorted(cells)}, f)
    with open(os.path.join(out_dir, 'README.md'), 'w', encoding='utf-8') as f:
        f.write('Data for My House Check, built automatically. Schools: Department for Education, Get Information about Schools, %s. Contains public sector information licensed under the Open Government Licence v3.0.\n' % built)
    print('schools:', count, 'cells:', len(cells), 'without coordinates:', skipped)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'out')
