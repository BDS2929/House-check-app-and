"""
Builds the schools list the app uses, from the Department for Education's
Get Information about Schools (GIAS) daily download (Open Government Licence).

Open state and independent schools in England (and the Welsh schools GIAS lists),
with their Ofsted grade, ages, type and coordinates, split into map cells of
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
import sys
import urllib.request

from pyproj import Transformer

BASE = 'https://ea-edubase-api-prod.azurewebsites.net/edubase/downloads/public/edubasealldata{}.csv'
CELL_LAT, CELL_LNG = 0.2, 0.3
GROUPS = {'Academies', 'Free Schools', 'Local authority maintained schools', 'Independent schools', 'Special schools', 'Welsh schools'}
FIELDS = ['urn', 'name', 'phase', 'type', 'ages', 'gender', 'religion', 'admissions', 'pupils', 'capacity', 'lat', 'lng',
          'ofsted', 'ofstedDate', 'postcode', 'la', 'website', 'independent', 'special']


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


def main(out_dir):
    day, body = download()
    csv.field_size_limit(10_000_000)
    text = body.decode('cp1252', errors='replace')
    rows = csv.DictReader(io.StringIO(text))
    to_wgs = Transformer.from_crs('EPSG:27700', 'EPSG:4326', always_xy=True)
    cells, count, skipped = {}, 0, 0
    for r in rows:
        if not (r.get('EstablishmentStatus (name)') or '').startswith('Open'):
            continue
        group = r.get('EstablishmentTypeGroup (name)') or ''
        if group not in GROUPS:
            continue
        phase = r.get('PhaseOfEducation (name)') or ''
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
        rec = [
            num(r.get('URN')), (r.get('EstablishmentName') or '').strip(), phase if phase != 'Not applicable' else '',
            (r.get('TypeOfEstablishment (name)') or '').strip(),
            '%s to %s' % (low, high) if low is not None and high is not None else '',
            (r.get('Gender (name)') or '').strip(),
            '' if (r.get('ReligiousCharacter (name)') or '').strip() in ('', 'None', 'Does not apply', 'Not applicable') else r.get('ReligiousCharacter (name)').strip(),
            (r.get('AdmissionsPolicy (name)') or '').strip() if (r.get('AdmissionsPolicy (name)') or '').strip() not in ('Not applicable', 'Non-selective') else '',
            num(r.get('NumberOfPupils')), num(r.get('SchoolCapacity')), round(lat, 5), round(lng, 5),
            '' if rating in ('', 'Not applicable') else rating, iso(r.get('OfstedLastInsp')),
            (r.get('Postcode') or '').strip(), (r.get('LA (name)') or '').strip(), (r.get('SchoolWebsite') or '').strip(),
            independent, special,
        ]
        key = '%d_%d' % (math.floor(lat / CELL_LAT), math.floor(lng / CELL_LNG))
        cells.setdefault(key, []).append(rec)
        count += 1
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
