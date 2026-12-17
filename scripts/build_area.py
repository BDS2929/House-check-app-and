"""
Builds the area data the app reads from its "data" branch, all public data (Open Government Licence):

- broadband/<district>.json  Ofcom Connected Nations: fixed broadband coverage per postcode
                             (residential premises), one file per postcode district (OX5, SW1A ...).
- oa/<cell>.json             ONS Census 2021: residents of each output area at its population-weighted
                             centre, by map cell (0.2 x 0.3 degrees, as the schools), to count the people
                             living within a distance of a house.
- crime_rates.json           ONS police recorded crime: crimes per 1,000 residents by police force area,
                             by community safety partnership (district) and for England and Wales.
- voa/<council code>.json    VOA Council Tax stock of properties: homes by band and property type in each
                             neighbourhood (LSOA), to give the likely band of a house.

Usage: python scripts/build_area.py OUT_DIR [broadband] [oa] [crime] [voa]
Each part is built on its own: a failure in one leaves the others.
"""
import csv
import datetime
import io
import json
import os
import re
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import zipfile

UA = {'User-Agent': 'MyHouseCheck data build (github.com/BDS2929/House-check-app-and)'}
CELL_LAT, CELL_LNG = 0.2, 0.3
csv.field_size_limit(10 ** 8)


def get(url, timeout=300, binary=True):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read()
    return data if binary else data.decode('utf-8', errors='replace')


def get_to_file(url, timeout=1800):
    req = urllib.request.Request(url, headers=UA)
    f = tempfile.NamedTemporaryFile(delete=False, suffix='.bin')
    with urllib.request.urlopen(req, timeout=timeout) as r:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
    f.close()
    print('  downloaded', url, os.path.getsize(f.name) // 1024, 'KB')
    return f.name


def links_in(page_url, pattern):
    html = get(page_url, binary=False)
    out = []
    for m in re.finditer(r'<a\b[^>]*href="([^"]+)"[^>]*>(.*?)</a>', html, re.S | re.I):
        href, text = m.group(1), re.sub(r'<[^>]+>', ' ', m.group(2))
        text = re.sub(r'\s+', ' ', text).strip()
        if re.search(pattern, href + ' ' + text, re.I):
            out.append((text, urllib.parse.urljoin(page_url, href.replace('&amp;', '&'))))
    return list(dict.fromkeys(out))


def write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))


def num(v):
    try:
        return float(str(v).replace(',', '').replace('%', '').strip())
    except ValueError:
        return None


MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']


# ------------------------------------------------------------------ broadband (Ofcom Connected Nations)

def csv_members(path):
    """Every CSV inside a ZIP, also inside ZIPs within it: (name, opener)."""
    out = []

    def walk(zf, prefix):
        for info in zf.infolist():
            name = info.filename
            if name.lower().endswith('.zip'):
                inner = zipfile.ZipFile(io.BytesIO(zf.read(info)))
                walk(inner, prefix + name + '/')
            elif name.lower().endswith('.csv'):
                out.append((prefix + name, lambda zf=zf, info=info: zf.open(info)))
    walk(zipfile.ZipFile(path), '')
    return out


BB_FIELDS = [  # key in the app, header pattern
    ('s', r'^sfbb availability'),
    ('u100', r'^ufbb \(100\s*mbit/s\) availability'),
    ('u', r'^ufbb availability'),
    ('g', r'^gigabit availability'),
    ('no10', r'unable to receive decent broadband from fixed'),
    ('fwa', r'able to receive decent broadband from fwa'),
]


def broadband(out_dir):
    year = datetime.date.today().year
    pages = []
    for y in (year, year - 1):
        pages.append('https://www.ofcom.org.uk/phones-and-broadband/coverage-and-speeds/connected-nations-%d/data-downloads-%d' % (y, y))
    for y in (year, year - 1):
        pages.append('https://www.ofcom.org.uk/phones-and-broadband/coverage-and-speeds/connected-nations-update-spring-%d' % y)
    zips = []
    for p in pages:
        try:
            found = links_in(p, r'\.zip|download')
        except Exception as e:  # noqa: BLE001
            print('  page', p, e)
            continue
        found = [x for x in found if re.search(r'zip', x[1], re.I)]
        print('  page', p, '->', [t for t, _ in found][:12])
        zips += [x for x in found if re.search(r'fixed', x[0] + x[1], re.I) and not re.search(r'performance|mobile', x[0] + x[1], re.I)]
        if zips:
            break
    if not zips:
        raise SystemExit('no fixed coverage ZIP found')
    for title, url in zips:
        path = get_to_file(url)
        members = csv_members(path)
        names = [n for n, _ in members]
        print('  in', title, len(names), 'CSV files, e.g.', names[:4])
        pcs = [m for m in members if re.search(r'postcode_res', m[0], re.I)] or [m for m in members if re.search(r'postcode', m[0], re.I)]
        if not pcs:
            continue
        stamp = re.search(r'(20\d\d)(\d\d)_', pcs[0][0])
        period = '%s %s' % (MONTHS[int(stamp.group(2)) - 1], stamp.group(1)) if stamp else ''
        by_district, cols_shown = {}, False
        for name, opener in pcs:
            with opener() as raw:
                rows = csv.reader(io.TextIOWrapper(raw, encoding='utf-8-sig', errors='replace'))
                head = next(rows)
                low = [h.strip().lower() for h in head]
                idx = {}
                for key, pat in BB_FIELDS:
                    for i, h in enumerate(low):
                        if re.search(pat, h) and i not in idx.values():
                            idx[key] = i
                            break
                pc_i = next((i for i, h in enumerate(low) if h in ('postcode_space', 'postcode space')), None)
                if pc_i is None:
                    pc_i = next((i for i, h in enumerate(low) if h.startswith('postcode') and 'area' not in h), 0)
                if not cols_shown:
                    print('  columns', head)
                    print('  read as', {k: head[i] for k, i in idx.items()}, 'postcode', head[pc_i])
                    cols_shown = True
                for r in rows:
                    if len(r) <= pc_i:
                        continue
                    pc = re.sub(r'\s+', '', r[pc_i]).upper()
                    if len(pc) < 5:
                        continue
                    district = pc[:-3]
                    vals = []
                    for key, _ in BB_FIELDS:
                        v = num(r[idx[key]]) if key in idx and idx[key] < len(r) else None
                        vals.append(None if v is None else int(round(v)))
                    by_district.setdefault(district, {})[pc] = vals
        n = sum(len(v) for v in by_district.values())
        print('  broadband:', n, 'postcodes in', len(by_district), 'districts; period', period)
        if n < 100000:
            continue
        for d, pcs_ in by_district.items():
            write_json(os.path.join(out_dir, 'broadband', d + '.json'), {'period': period, 'fields': [k for k, _ in BB_FIELDS], 'pc': pcs_})
        return
    raise SystemExit('no postcode broadband data read')


# ------------------------------------------------------------------ residents by output area (ONS Census 2021)

ARCGIS = 'https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services/{}/FeatureServer/0/query'
OA_SERVICES = ['OA_December_2021_EW_PWC_V4', 'Output_Areas_2021_PWC_V3', 'Output_Areas_2021_PWC']


def services(pattern):
    """The ONS map services whose names match: the names change with each version."""
    try:
        j = json.loads(get('https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services?f=json', timeout=120))
        names = [x['name'] for x in j.get('services', []) if x.get('type') == 'FeatureServer' and re.search(pattern, x['name'], re.I)]
        print('  map services matching', pattern, names[:20])
        return names
    except Exception as e:  # noqa: BLE001
        print('  services list failed', e)
        return []


HUB_ITEMS = {'OA': ['558170d37ab04f34845034db91a86914', 'b9b2b2440af240ce9d30a1d39a7507c2'], 'LSOA': []}


def hub_centres(level):
    """The ONS Open Geography portal's CSV download of the centres (no token needed)."""
    from pyproj import Transformer
    bng = Transformer.from_crs('EPSG:27700', 'EPSG:4326', always_xy=True)
    for item in HUB_ITEMS.get(level, []):
        for url in ('https://hub.arcgis.com/api/download/v1/items/%s/csv?redirect=true&layers=0' % item,
                    'https://open-geography-portalx-ons.hub.arcgis.com/api/download/v1/items/%s/csv?redirect=true&layers=0' % item,
                    'https://www.arcgis.com/sharing/rest/content/items/%s/data' % item):
            try:
                raw = get(url, timeout=600)
                text = raw.decode('utf-8-sig', errors='replace')
                rows = csv.reader(io.StringIO(text))
                head = [h.strip() for h in next(rows)]
                low = [h.lower() for h in head]
                print('  hub', url, len(raw) // 1024, 'KB; columns', head[:10])
                ci = next(i for i, h in enumerate(low) if re.match(r'^(oa|lsoa)\d\dcd$', h))
                li = next((i for i, h in enumerate(low) if h in ('lat', 'latitude', 'y_lat')), None)
                gi = next((i for i, h in enumerate(low) if h in ('long', 'lon', 'lng', 'longitude', 'x_long')), None)
                xi = next((i for i, h in enumerate(low) if h in ('x', 'bng_e', 'easting')), None)
                yi = next((i for i, h in enumerate(low) if h in ('y', 'bng_n', 'northing')), None)
                pts = {}
                for r in rows:
                    try:
                        if li is not None and gi is not None:
                            pts[r[ci]] = (float(r[li]), float(r[gi]))
                        else:
                            lng, lat = bng.transform(float(r[xi]), float(r[yi]))
                            pts[r[ci]] = (lat, lng)
                    except (ValueError, IndexError, TypeError):
                        continue
                print('  centres from the portal download:', len(pts))
                if len(pts) > 150000:
                    return pts
            except Exception as e:  # noqa: BLE001
                print('  hub', url, 'failed:', e)
    return None


def oa_centres(level='OA'):
    pts = hub_centres(level)
    if pts:
        return pts
    found = services(r'(^OA|Output_Area).*2021.*(PWC|Centroid)' if level == 'OA' else r'(LSOA|Lower_Layer|LLSOA).*2021.*(PWC|Centroid)')
    names = list(dict.fromkeys(sorted(found, key=lambda n: re.findall(r'V(\d+)', n)[-1:] or ['0'], reverse=True) + (OA_SERVICES if level == 'OA' else ['LSOA_PopCentroids_EW_2021_V4'])))
    for svc in names:
        pts, offset = {}, 0
        try:
            while True:
                q = urllib.parse.urlencode({'where': '1=1', 'outFields': '*', 'outSR': '4326', 'f': 'json', 'returnGeometry': 'true',
                                            'resultOffset': offset, 'resultRecordCount': 2000, 'orderByFields': 'FID'})
                j = json.loads(get(ARCGIS.format(svc) + '?' + q, timeout=120))
                if 'error' in j:
                    raise RuntimeError(j['error'])
                feats = j.get('features') or []
                for f in feats:
                    a = f.get('attributes') or {}
                    code = next((v for k, v in a.items() if re.match(r'^(OA|LSOA)\d\dCD$', k, re.I)), None)
                    g = f.get('geometry') or {}
                    if code and 'x' in g:
                        pts[code] = (g['y'], g['x'])
                if offset == 0:
                    print('  ', svc, 'fields', list((feats[0].get('attributes') or {}).keys()) if feats else None)
                offset += len(feats)
                if not feats or not j.get('exceededTransferLimit') and len(feats) < 2000:
                    break
            print('  centres from', svc, len(pts))
            if len(pts) > (150000 if level == 'OA' else 30000):
                return pts
        except Exception as e:  # noqa: BLE001
            print('  ', svc, 'failed:', e)
    raise RuntimeError('no %s centres' % level)


def oa_people(level='OA'):
    path = get_to_file('https://www.nomisweb.co.uk/output/census/2021/census2021-ts001.zip')
    for name, opener in csv_members(path):
        if not re.search(r'-%s\.csv$' % level.lower(), name, re.I):
            continue
        with opener() as raw:
            rows = csv.reader(io.TextIOWrapper(raw, encoding='utf-8-sig'))
            head = next(rows)
            print('  ', name, head)
            ci = next(i for i, h in enumerate(head) if h.strip().lower() == 'geography code')
            vi = next((i for i, h in enumerate(head) if re.search(r'total', h, re.I) and re.search(r'value|residents', h, re.I)), len(head) - 1)
            out = {}
            for r in rows:
                v = num(r[vi])
                if v is not None:
                    out[r[ci]] = int(v)
            print('  residents for', len(out), 'output areas; total', sum(out.values()))
            return out
    raise SystemExit('no output area file in the census ZIP')


def oa(out_dir):
    try:
        people, pts = oa_people('OA'), oa_centres('OA')
    except Exception as e:  # noqa: BLE001 - neighbourhoods (LSOA, about 1,500 people) instead of output areas
        print('  output areas failed (%s): using neighbourhoods' % e)
        people, pts = oa_people('LSOA'), oa_centres('LSOA')
    cells = {}
    for code, (lat, lng) in pts.items():
        p = people.get(code)
        if p is None:
            continue
        cy, cx = int(lat // CELL_LAT), int(lng // CELL_LNG)
        c = cells.setdefault((cy, cx), [])
        c += [int(round((lat - cy * CELL_LAT) * 1e4)), int(round((lng - cx * CELL_LNG) * 1e4)), p]
    for (cy, cx), flat in cells.items():
        write_json(os.path.join(out_dir, 'oa', '%d_%d.json' % (cy, cx)), {'origin': [round(cy * CELL_LAT, 4), round(cx * CELL_LNG, 4)], 'scale': 1e4, 'd': flat})
    print('  output areas written in', len(cells), 'cells')


# ------------------------------------------------------------------ crime rates (ONS police recorded crime)

def ons_xlsx(dataset_url):
    files = links_in(dataset_url, r'\.xlsx')
    def when(u):
        m = re.search(r'yearending([a-z]+)(\d{4})', u, re.I)
        if not m:
            return (0, 0)
        mon = next((i for i, x in enumerate(MONTHS) if x.lower().startswith(m.group(1).lower()[:3])), 0)
        return (int(m.group(2)), mon)
    files.sort(key=lambda f: when(f[1]), reverse=True)
    print('  ', dataset_url, '->', [u for _, u in files][:3])
    if not files:
        raise RuntimeError('no spreadsheet on ' + dataset_url)
    return files[0][1]


def rate_table(book, code_re, prefer):
    """Rows with an area code and the crime rate per 1,000 (total recorded crime excluding fraud)."""
    import pandas as pd  # noqa: F401
    best, info = {}, ''
    for sheet, df in book.items():
        cells = df.fillna('').astype(str).values.tolist()
        top = ' '.join(' '.join(r) for r in cells[:8]).lower()
        rows = [i for i, r in enumerate(cells) if any(code_re.match(c.strip()) for c in r)]
        if len(rows) < 20:
            continue
        first = rows[0]
        heads = [' '.join(cells[i][j] for i in range(max(0, first - 6), first) if j < len(cells[i])).lower() for j in range(max(len(r) for r in cells))]
        cand = []
        for j, h in enumerate(heads):
            vals = [num(cells[i][j]) if j < len(cells[i]) else None for i in rows]
            if sum(1 for v in vals if v is not None) < 0.8 * len(rows):
                continue
            score = 0
            if 'rate' in h or 'per 1,000' in h or ('rate' in top and 'per 1,000' in top):
                score += 4
            if 'total recorded crime' in h:
                score += 3
            if 'excluding fraud' in h or 'excl' in h:
                score += 2
            if re.search(r'number|change|%|percent', h):
                score -= 5
            med = sorted(v for v in vals if v is not None)[len(vals) // 2]
            if not 10 <= med <= 400:   # crimes per 1,000 residents in a year
                score -= 10
            cand.append((score, -j, j, h))
        if not cand:
            continue
        cand.sort(reverse=True)
        score, _, j, h = cand[0]
        found = {}
        for i in rows:
            r = cells[i]
            code = next(c.strip() for c in r if code_re.match(c.strip()))
            name = next((c.strip() for c in r if c.strip() and not re.match(r'^[EWKSN]\d{8}$', c.strip()) and num(c) is None), '')
            name = re.sub(r'\s*\[note \d+\]', '', name)
            v = num(r[j]) if j < len(r) else None
            if v is not None:
                found[code] = {'name': name, 'rate': round(v, 1), '_row': i}
        width = max(len(cells[i]) for i in rows)
        best_col, best_n = None, 0
        for c in range(width):
            vals = [cells[i][c].strip() for i in rows if c < len(cells[i])]
            texts = [v for v in vals if v and not re.match(r'^[EWKSN]\d{8}$', v) and num(v) is None]
            if len(texts) >= 0.8 * len(rows) and len(set(texts)) > best_n:
                best_col, best_n = c, len(set(texts))
        for code, v in found.items():
            if best_col is not None and best_col < len(cells[v['_row']]):
                v['name'] = re.sub(r'\s*\[note \d+\]', '', cells[v['_row']][best_col].strip())
        for v in found.values():
            v.pop('_row', None)
        print('   sheet', repr(sheet), 'column', j, repr(h[:150]), 'score', score, '->', len(found), 'areas; e.g.', list(found.items())[:2])
        if score > 0 and len(found) > len(best):
            best, info = found, h
    return best, info


def crime(out_dir):
    import pandas as pd
    out = {}
    url = ons_xlsx('https://www.ons.gov.uk/peoplepopulationandcommunity/crimeandjustice/datasets/policeforceareadatatables')
    book = pd.read_excel(io.BytesIO(get(url)), sheet_name=None, header=None, dtype=str)
    pfa, head = rate_table(book, re.compile(r'^(E23|W15|K04|E92|W92|K03)\d{6}$'), 'pfa')
    period = re.search(r'year ending (\w+ \d{4})', url.replace('-', ' ') + ' ' + head, re.I)
    m = re.search(r'yearending(\w+?)(\d{4})', url, re.I)
    out['period'] = (m.group(1).capitalize() + ' ' + m.group(2)) if m else (period.group(1) if period else '')
    out['pfa'] = {k: v for k, v in pfa.items() if re.match(r'^(E23|W15)', k)}
    nat = next((v for k, v in pfa.items() if re.match(r'^(K04|K03)', k)), None)
    out['englandWales'] = nat['rate'] if nat else None
    print('  police force areas:', len(out['pfa']), '; England and Wales', out['englandWales'], '; period', out['period'])
    try:
        url = ons_xlsx('https://www.ons.gov.uk/peoplepopulationandcommunity/crimeandjustice/datasets/recordedcrimedatabycommunitysafetypartnershiparea')
        book = pd.read_excel(io.BytesIO(get(url)), sheet_name=None, header=None, dtype=str)
        csp, _ = rate_table(book, re.compile(r'^(E22|W22|E06|E07|E08|E09|W06)\d{6}$'), 'csp')
        out['csp'] = csp
        m2 = re.search(r'yearending(\w+?)(\d{4})', url, re.I)
        out['cspPeriod'] = (m2.group(1).capitalize() + ' ' + m2.group(2)) if m2 else ''
        print('  community safety partnerships:', len(csp))
    except Exception as e:  # noqa: BLE001
        print('  district rates failed:', e)
    if len(out['pfa']) < 30:
        raise SystemExit('too few police force areas')
    write_json(os.path.join(out_dir, 'crime_rates.json'), out)


# ------------------------------------------------------------------ council tax bands by neighbourhood (VOA stock of properties)

def voa(out_dir):
    year = datetime.date.today().year
    files = []
    for y in (year, year - 1):
        try:
            c = json.loads(get('https://www.gov.uk/api/content/government/statistics/council-tax-stock-of-properties-%d' % y))
        except Exception as e:  # noqa: BLE001
            print('  VOA', y, e)
            continue
        def walk(o):
            if isinstance(o, dict):
                if isinstance(o.get('url'), str) and re.search(r'\.(zip|csv|xlsx|ods)(\?|$)', o['url'], re.I):
                    files.append((o.get('title') or '', o['url']))
                for v in o.values():
                    walk(v)
            elif isinstance(o, list):
                for v in o:
                    walk(v)
        walk(c)
        files = list(dict.fromkeys(files))
        print('  VOA', y, 'files:', [t for t, _ in files])
        pick = [f for f in files if re.search(r'3\.1', f[0])]
        if pick:
            files = pick
            break
        files = []
    if not files:
        raise SystemExit('no CTSOP3.1 table found')
    title, url = files[0]
    path = get_to_file(url)
    members = csv_members(path) if url.lower().endswith('.zip') or zipfile.is_zipfile(path) else [(url, lambda: open(path, 'rb'))]
    by_la, shown = {}, False
    for name, opener in members:
        with opener() as raw:
            rows = csv.reader(io.TextIOWrapper(raw, encoding='utf-8-sig', errors='replace'))
            head = [h.strip() for h in next(rows)]
            low = [h.lower() for h in head]
            if not shown:
                print('  ', name, head[:40])
                shown = True
            gi = next((i for i, h in enumerate(low) if h in ('geography', 'geog')), None)
            ei = next((i for i, h in enumerate(low) if h in ('ecode', 'la_code', 'lsoa_code', 'code')), None)
            ai = next((i for i, h in enumerate(low) if h in ('area_name', 'name')), None)
            bi = next((i for i, h in enumerate(low) if h == 'band'), None)
            types = [(i, h[:-6]) for i, h in enumerate(head) if h.upper().endswith('_TOTAL')]
            if bi is None or ei is None or not types:
                print('   skipped: columns not understood', name)
                continue
            la = None
            for r in rows:
                if len(r) < len(head):
                    continue
                geog = r[gi].strip().upper() if gi is not None else ''
                code = r[ei].strip()
                if geog in ('LAUA', 'LA', 'LAD') or re.match(r'^[EW]0[6-9]\d{6}$', code):
                    la = code
                if not (geog == 'LSOA' or re.match(r'^[EW]01\d{6}$', code)):
                    continue
                band = r[bi].strip().upper()
                if band not in list('ABCDEFGHI'):
                    continue
                entry = by_la.setdefault(la or 'unknown', {}).setdefault(code, {})
                for i, t in types:
                    v = num(r[i])
                    if v:
                        entry.setdefault(t, {})[band] = int(v)
    n = sum(len(v) for v in by_la.values())
    print('  VOA neighbourhoods:', n, 'in', len(by_la), 'councils; e.g.', next(iter(next(iter(by_la.values())).items())) if by_la else None)
    if n < 20000:
        raise SystemExit('too few neighbourhoods read')
    m = re.search(r'(20\d\d)', title)
    for la, lsoas in by_la.items():
        write_json(os.path.join(out_dir, 'voa', la + '.json'), {'year': m.group(1) if m else '', 'lsoa': lsoas})


def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else 'out'
    parts = sys.argv[2:] or ['broadband', 'oa', 'crime', 'voa']
    failed = []
    for p in parts:
        t = time.time()
        print('==', p)
        try:
            globals()[p](out_dir)
        except BaseException as e:  # noqa: BLE001 - the other parts are still built
            print('==', p, 'FAILED:', repr(e))
            failed.append(p)
        print('==', p, 'took', int(time.time() - t), 's')
    if failed and len(failed) == len(parts):
        sys.exit(1)


if __name__ == '__main__':
    main()
