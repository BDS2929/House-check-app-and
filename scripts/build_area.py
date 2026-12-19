"""
Builds the area data the app reads from its "data" branch, all public data (Open Government Licence):

- broadband/<district>.json  Ofcom Connected Nations: fixed broadband coverage per postcode
                             (residential premises), one file per postcode district (OX5, SW1A ...).
- pop/<district>.json        ONS Census 2021 (Nomis P001): usual residents of each postcode, to count the
                             people living within a distance of a house.
- crime_rates.json           ONS police recorded crime: crimes per 1,000 residents by police force area,
                             by community safety partnership (district) and for England and Wales.
- voa/<council code>.json    VOA Council Tax stock of properties: homes by band and property type in each
                             neighbourhood (LSOA), to give the likely band of a house.

Usage: python scripts/build_area.py OUT_DIR [broadband] [pop] [crime] [voa]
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


def get_to_file(url, timeout=1800, tries=4):
    """Download to a temporary file, trying again when the connection drops."""
    for t in range(tries):
        try:
            return _get_to_file(url, timeout)
        except Exception as e:  # noqa: BLE001
            print('  download failed (' + repr(e) + '), try', t + 1)
            if t == tries - 1:
                raise
            time.sleep(10 * (t + 1))


def _get_to_file(url, timeout=1800):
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


# ------------------------------------------------------------------ residents by postcode (ONS Census 2021, Nomis)

def pop(out_dir):
    """Usual residents of each postcode (Census 2021, England and Wales): pop/<district>.json {postcode: residents}."""
    path = get_to_file('https://www.nomisweb.co.uk/output/census/2021/pcd_p001.csv')
    by_district = {}
    with open(path, encoding='utf-8-sig', errors='replace') as f:
        rows = csv.reader(f)
        head = [h.strip() for h in next(rows)]
        low = [h.lower() for h in head]
        print('  columns', head)
        pi = next(i for i, h in enumerate(low) if 'postcode' in h)
        si = next((i for i, h in enumerate(low) if h == 'sex' or 'sex' in h and 'count' not in h and 'value' not in h), None)
        ti = next((i for i, h in enumerate(low) if re.search(r'^count$|total|all persons|usual residents|value|observation', h) and i != pi and i != si and 'code' not in h and 'label' not in h), None)
        if ti is None:
            ti = len(head) - 1
        print('  reading postcode', head[pi], '; residents', head[ti], '; sex', head[si] if si is not None else None)
        shown = 0
        for r in rows:
            if len(r) <= max(pi, ti):
                continue
            v = num(r[ti])
            pc = re.sub(r'\s+', '', r[pi]).upper()
            if v is None or len(pc) < 5:
                continue
            if shown < 3:
                print('   row', r)
                shown += 1
            d = by_district.setdefault(pc[:-3], {})
            if si is not None and re.search(r'all|total|persons', r[si], re.I):
                continue   # a total row: the rows by sex are added up instead
            d[pc] = d.get(pc, 0) + int(v)   # female + male
    n = sum(len(v) for v in by_district.values())
    total = sum(sum(v.values()) for v in by_district.values())
    print('  residents for', n, 'postcodes in', len(by_district), 'districts; total', total)
    if n < 500000:
        raise SystemExit('too few postcodes read')
    for d, pcs in by_district.items():
        write_json(os.path.join(out_dir, 'pop', d + '.json'), pcs)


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


# ------------------------------------------------------------------ neighbourhood (deprivation and Census 2021)

IMD_CSV = 'https://assets.publishing.service.gov.uk/media/691ded56d140bbbaa59a2a7d/File_7_IoD2025_All_Ranks_Scores_Deciles_Population_Denominators.csv'
CENSUS_ZIP = 'https://www.nomisweb.co.uk/output/census/2021/census2021-{}.zip'


def shard(code):
    """The file a neighbourhood is kept in: E0128 holds E01028000 to E01028999; Northern Ireland's areas are in NI."""
    if not re.match(r'^[EWS]01\d{6}$', code):
        return 'NI'
    return code[:3] + str(int(code[3:]) // 1000)


def census_lsoa(table):
    """Rows of a Census 2021 bulk table for each LSOA: (header, {lsoa: [values]})."""
    path = get_to_file(CENSUS_ZIP.format(table))
    members = [m for m in csv_members(path) if re.search(r'-lsoa\.csv$', m[0], re.I)]
    if not members:
        raise SystemExit(table + ': no LSOA file in ' + str([m[0] for m in csv_members(path)]))
    rows = {}
    with members[0][1]() as raw:
        r = csv.reader(io.TextIOWrapper(raw, encoding='utf-8-sig', errors='replace'))
        head = [re.sub(r';\s*measures:\s*Value$', '', h.strip(), flags=re.I) for h in next(r)]
        ci = next(i for i, h in enumerate(head) if h.lower() == 'geography code')
        print('  ', table, 'columns', head[ci + 1:])
        for row in r:
            if len(row) > ci and re.match(r'^[EW]01\d{6}$', row[ci]):
                rows[row[ci]] = [num(x) or 0 for x in row]
    return head, rows


def pick(head, pattern, required=True):
    idx = [i for i, h in enumerate(head) if re.search(pattern, h, re.I)]
    if not idx and required:
        raise SystemExit('no column matches ' + pattern)
    return idx


WIMD_PAGE = 'https://www.gov.wales/welsh-index-multiple-deprivation-2025'
SIMD_CSV = 'https://www.opendata.nhs.scot/dataset/78d41fa9-1a62-4f7b-9edb-3e8522a93378/resource/acade396-8430-4b34-895a-b3e757fa346e/download/simd2020v2_22062020.csv'
NIMDM_CSV = 'https://admin.opendatani.gov.uk/dataset/e202fde9-7f0b-4d88-8711-e18a8817cff8/resource/60f31f62-53e7-424c-8fb5-d3b1c66ea277/download/nimdm2017-soa.csv'
# Scotland's Census 2022 by data zone (2011), from the UK Data Service
SCOT = {'age': '70f5a213-720d-4461-8180-f0d2e181de56', 'tenure': '4652be48-ac8b-4128-b34a-3c83bc11bb78', 'hh': 'b307f489-2e74-419f-9cd7-460f3e7e783e'}


def decile(rank, total):
    return max(1, min(10, -(-rank * 10 // total)))


def dep_wales(data):
    links = links_in(WIMD_PAGE, r'index and domain ranks by small area')
    print('  WIMD links', links[:3])
    url = next(u for t, u in links if re.search(r'\.ods|\.xlsx', u, re.I) or 'rank' in t.lower())
    import pandas as pd
    path = get_to_file(url)
    book = pd.read_excel(path, sheet_name=None, engine='odf' if url.lower().endswith('.ods') else None, header=None)
    n = 0
    for name, df in book.items():
        rows = df.astype(str).values.tolist()
        hi = next((i for i, r in enumerate(rows[:15]) if any(re.search(r'LSOA code', c, re.I) for c in r)), None)
        if hi is None:
            continue
        head = rows[hi]
        print('  WIMD sheet', name, head[:8])
        ci = next(i for i, h in enumerate(head) if re.search(r'LSOA code', h, re.I))
        ri = next(i for i, h in enumerate(head) if re.search(r'^\s*WIMD\s*2025\s*$|WIMD 2025 (overall )?rank|^WIMD\b', h, re.I))
        for r in rows[hi + 1:]:
            if re.match(r'^W01\d{6}$', r[ci]) and num(r[ri]):
                data.setdefault(r[ci], {})['d'] = decile(int(num(r[ri])), 1917)
                data[r[ci]]['r'] = int(num(r[ri]))
                n += 1
        if n:
            break
    print('  WIMD 2025 ranks for', n, 'neighbourhoods')


def dep_scotland(data):
    path = get_to_file(SIMD_CSV)
    n = 0
    with open(path, encoding='utf-8-sig', errors='replace') as f:
        for r in csv.DictReader(f):
            dz = r.get('DataZone') or r.get('Datazone') or ''
            if re.match(r'^S01\d{6}$', dz):
                data.setdefault(dz, {})['d'] = int(num(r.get('SIMD2020V2CountryDecile')) or 0)
                data[dz]['r'] = int(num(r.get('SIMD2020V2Rank')) or 0)
                n += 1
    print('  SIMD 2020v2 for', n, 'data zones')


def dep_ni(data):
    path = get_to_file(NIMDM_CSV)
    n = 0
    with open(path, encoding='utf-8-sig', errors='replace') as f:
        rows = csv.reader(f)
        head = next(rows)
        print('  NIMDM columns', head[:10])
        ci = next(i for i, h in enumerate(head) if re.search(r'SOA\d*\s*$|SOA2001|SOA_?code', h, re.I))
        ri = next(i for i, h in enumerate(head) if re.search(r'MDM.*rank|Multiple Deprivation Measure Rank', h, re.I))
        for r in rows:
            if len(r) > max(ci, ri) and r[ci].strip() and num(r[ri]):
                data.setdefault(r[ci].strip(), {})['d'] = decile(int(num(r[ri])), 890)
                data[r[ci].strip()]['r'] = int(num(r[ri]))
                n += 1
    print('  NIMDM 2017 for', n, 'super output areas')


def ukds_rows(resource_id):
    """A Scotland's Census 2022 table by data zone: (header, rows)."""
    url = None
    try:
        meta = json.loads(get('https://statistics.ukdataservice.ac.uk/api/3/action/resource_show?id=' + resource_id, binary=False))
        url = meta['result']['url']
    except Exception as e:  # noqa: BLE001
        print('  resource_show refused:', repr(e))
        # the dataset page links the file itself
        for pkg in ['scotland-s-census-2022-uv102b-age-20-categories-by-sex', 'scotland-s-census-2022-uv404-tenure-households', 'scotland-s-census-2022-uv113-household-composition-households']:
            try:
                found = links_in('https://statistics.ukdataservice.ac.uk/dataset/' + pkg + '/resource/' + resource_id, r'download|\.csv')
                print('  links on the resource page', found[:5])
                url = next((u for t, u in found if u.lower().endswith('.csv')), None)
                if url:
                    break
            except Exception as e2:  # noqa: BLE001
                print('  resource page refused:', repr(e2))
    if not url:
        raise SystemExit('no file for ' + resource_id)
    path = get_to_file(url)
    with open(path, encoding='utf-8-sig', errors='replace') as f:
        rows = list(csv.reader(f))
    print('  ', url.rsplit('/', 1)[-1], 'first rows', rows[:4])
    hi = next(i for i, r in enumerate(rows[:20]) if any(re.search(r'data ?zone|DZ2011|geography', c, re.I) for c in r))
    return [h.strip() for h in rows[hi]], rows[hi + 1:]


def scot_census(data, nat):
    # each table: columns after the data zone, either one per category (wide) or category and count columns (long)
    def by_zone(resource_id):
        head, rows = ukds_rows(resource_id)
        zi = next(i for i, h in enumerate(head) if re.search(r'data ?zone|DZ2011|geography code|^geography$', h, re.I))
        out = {}
        long = [i for i, h in enumerate(head) if re.search(r'^(count|value|observation|number)', h, re.I)]
        for r in rows:
            if len(r) <= zi:
                continue
            m = re.search(r'S01\d{6}', r[zi])
            if not m:
                continue
            if long:
                cat = ' '.join(r[i] for i in range(len(r)) if i != zi and i not in long)
                out.setdefault(m.group(0), {})[cat] = out.get(m.group(0), {}).get(cat, 0) + (num(r[long[0]]) or 0)
            else:
                out[m.group(0)] = {head[i]: num(r[i]) or 0 for i in range(len(r)) if i != zi and i < len(head)}
        sample = next(iter(out.values()), {})
        print('   categories', list(sample.keys())[:40])
        return out

    def total(row, pat, exclude=None):
        return sum(v for k, v in row.items() if re.search(pat, k, re.I) and not (exclude and re.search(exclude, k, re.I)))

    age = by_zone(SCOT['age'])
    for dz, row in age.items():
        row = {k: v for k, v in row.items() if not re.search(r'\b(male|female)\b', k, re.I) or re.search(r'all|total', k, re.I)} or row
        a = [total(row, r'\b(0 to 4|5 to 9|10 to 14)\b'), total(row, r'\b(15 to 19|20 to 24|25 to 29)\b'),
             total(row, r'\b(30 to 34|35 to 39|40 to 44|45 to 49|50 to 54|55 to 59|60 to 64)\b'), total(row, r'\b(65 to 69|70 to 74|75 to 79|80 to 84|85 to 89|90 and over|85 and over)\b')]
        if sum(a):
            data.setdefault(dz, {})['a'] = [int(x) for x in a]
            nat['a'] = [x + y for x, y in zip(nat['a'], data[dz]['a'])]
    ten = by_zone(SCOT['tenure'])
    for dz, row in ten.items():
        t = [total(row, r'owned', r'shared|all'), total(row, r'social rented|council|housing association', r'all'), total(row, r'private rented', r'all'),
             max([v for k, v in row.items() if re.search(r'^all|total', k, re.I)] or [0])]
        if t[3]:
            data.setdefault(dz, {})['t'] = [int(x) for x in t]
            nat['t'] = [x + y for x, y in zip(nat['t'], data[dz]['t'])]
    hh = by_zone(SCOT['hh'])
    for dz, row in hh.items():
        h = [total(row, r'one person', r'all'), total(row, r'dependent child', r'non-dependent|no dependent'), max([v for k, v in row.items() if re.search(r'^all|total', k, re.I)] or [0])]
        if h[2]:
            data.setdefault(dz, {})['h'] = [int(x) for x in h]
            nat['h'] = [x + y for x, y in zip(nat['h'], data[dz]['h'])]
    print('  Scotland', nat)


def nhood(out_dir):
    """nhood/<shard>.json {lsoa: {d: IMD decile (England), a: ages, t: tenure, h: households}} and nhood/index.json."""
    data = {}
    # deprivation (England, 2025): 1 = most deprived tenth of neighbourhoods
    path = get_to_file(IMD_CSV)
    with open(path, encoding='utf-8-sig', errors='replace') as f:
        r = csv.reader(f)
        head = [h.strip() for h in next(r)]
        print('  IMD columns', head[:8])
        ci = next(i for i, h in enumerate(head) if re.search(r'LSOA code', h, re.I))
        di = next(i for i, h in enumerate(head) if re.search(r'Index of Multiple Deprivation.*Decile', h, re.I))
        ri = next(i for i, h in enumerate(head) if re.search(r'Index of Multiple Deprivation.*Rank', h, re.I))
        for row in r:
            if len(row) > max(ci, di) and row[ci].startswith('E01'):
                data.setdefault(row[ci], {})['d'] = int(num(row[di]) or 0)
                data[row[ci]]['r'] = int(num(row[ri]) or 0)
    print('  deprivation for', len(data), 'neighbourhoods')
    nat = {'a': [0, 0, 0, 0], 't': [0, 0, 0, 0], 'h': [0, 0, 0]}
    # ages: 0-14, 15-29, 30-64, 65 and over (five-year bands)
    head, rows = census_lsoa('ts007a')
    bands = [(lo, pick(head, r'Aged (%s)' % '|'.join(pat))) for lo, pat in [
        (0, ['4 years and under', '5 to 9 years', '10 to 14 years']),
        (1, ['15 to 19 years', '20 to 24 years', '25 to 29 years']),
        (2, ['30 to 34', '35 to 39', '40 to 44', '45 to 49', '50 to 54', '55 to 59', '60 to 64']),
        (3, ['65 to 69', '70 to 74', '75 to 79', '80 to 84', '85 years and over'])]]
    for code, v in rows.items():
        a = [int(sum(v[i] for i in idx)) for _, idx in bands]
        data.setdefault(code, {})['a'] = a
        nat['a'] = [x + y for x, y in zip(nat['a'], a)]
    # tenure of households: owned, social rented, private rented, all
    head, rows = census_lsoa('ts054')
    own = pick(head, r'Tenure of household: Owned$')
    soc = pick(head, r'Tenure of household: Social rented$')
    pri = pick(head, r'Tenure of household: Private rented$')
    tot = pick(head, r'Tenure of household: Total')
    for code, v in rows.items():
        t = [int(v[own[0]]), int(v[soc[0]]), int(v[pri[0]]), int(v[tot[0]])]
        data.setdefault(code, {})['t'] = t
        nat['t'] = [x + y for x, y in zip(nat['t'], t)]
    # households: one person, with dependent children, all
    head, rows = census_lsoa('ts003')
    one = pick(head, r'One person household$')
    kids = pick(head, r': (With )?dependent children$')
    tot = pick(head, r'Household composition: Total')
    print('  one-person', [head[i] for i in one], '; dependent children', [head[i] for i in kids])
    for code, v in rows.items():
        h = [int(v[one[0]]), int(sum(v[i] for i in kids)), int(v[tot[0]])]
        data.setdefault(code, {})['h'] = h
        nat['h'] = [x + y for x, y in zip(nat['h'], h)]
    print('  neighbourhoods', len(data), '; England and Wales', nat)
    scot = {'a': [0, 0, 0, 0], 't': [0, 0, 0, 0], 'h': [0, 0, 0]}
    for part, fn in [('Wales deprivation', lambda: dep_wales(data)), ('Scotland deprivation', lambda: dep_scotland(data)),
                     ('Northern Ireland deprivation', lambda: dep_ni(data)), ('Scotland Census', lambda: scot_census(data, scot))]:
        try:
            fn()
        except Exception as e:  # noqa: BLE001 - the rest is still built
            import traceback
            print('  ', part, 'FAILED:', repr(e), traceback.format_exc()[-700:].replace('\n', ' | '))
    if len(data) < 30000:
        raise SystemExit('too few neighbourhoods')
    shards = {}
    for code, v in data.items():
        shards.setdefault(shard(code), {})[code] = v
    for k, v in shards.items():
        write_json(os.path.join(out_dir, 'nhood', k + '.json'), v)
    write_json(os.path.join(out_dir, 'nhood', 'index.json'), {'national': nat, 'scotland': scot if scot['t'][3] else None, 'imd': 'English Indices of Deprivation 2025', 'census': 'Census 2021', 'built': time.strftime('%Y-%m-%d')})


def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else 'out'
    parts = sys.argv[2:] or ['broadband', 'pop', 'crime', 'voa', 'nhood']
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
