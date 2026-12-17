"""
Builds the council tax table the app uses: each council's Band D council tax for the
current year (public data, Open Government Licence), so the app can give the annual
council tax for a band:

- England: "Council Tax levels set by local authorities in England" (GOV.UK), average
  Band D including parish precepts, by billing authority (ONS code);
- Wales: "Council tax levels" (GOV.WALES), Band D including community councils;
- Scotland: "Council Tax datasets" (GOV.SCOT), Band D by council.

Northern Ireland has domestic rates instead of council tax.
Output: OUT_DIR/counciltax.json. Usage: python scripts/build_counciltax.py OUT_DIR
"""
import io
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from datetime import date

import pandas as pd

UA = {'User-Agent': 'MyHouseCheck data build (github.com/BDS2929/House-check-app-and)'}
CODE = re.compile(r'^[ESW]\d{8}$')


def get(url, timeout=120):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def sheets(raw, url):
    ext = url.lower().split('?')[0].rsplit('.', 1)[-1]
    if ext == 'csv':
        return {'csv': pd.read_csv(io.BytesIO(raw), header=None, dtype=str)}
    engine = 'odf' if ext == 'ods' else None
    return pd.read_excel(io.BytesIO(raw), sheet_name=None, header=None, dtype=str, engine=engine)


def year_label(text):
    m = re.search(r'(20\d\d)\s*(?:-|to|/)\s*(?:20)?(\d\d)', text or '')
    return (int(m.group(1)), '%s-%s' % (m.group(1), m.group(2)[-2:])) if m else (0, '')


def money(v):
    try:
        x = float(str(v).replace(',', '').replace('£', '').strip())
        return round(x, 2) if 300 < x < 10000 else None
    except ValueError:
        return None


def squash(t):
    t = re.sub(r'\b(city|county|borough|district|council|of|the|and)\b', '', str(t).lower().replace('&', 'and'))
    return re.sub(r'[^a-z]', '', t)


# council names as the postcode data gives them, with other spellings used in the tables
SCOTLAND = ['Aberdeen City', 'Aberdeenshire', 'Angus', 'Argyll and Bute', 'Clackmannanshire', 'Dumfries and Galloway', 'Dundee City',
            'East Ayrshire', 'East Dunbartonshire', 'East Lothian', 'East Renfrewshire', 'City of Edinburgh', 'Na h-Eileanan Siar|Eilean Siar|Western Isles|Comhairle nan Eilean Siar',
            'Falkirk', 'Fife', 'Glasgow City', 'Highland', 'Inverclyde', 'Midlothian', 'Moray', 'North Ayrshire', 'North Lanarkshire',
            'Orkney Islands|Orkney', 'Perth and Kinross', 'Renfrewshire', 'Scottish Borders', 'Shetland Islands|Shetland', 'South Ayrshire',
            'South Lanarkshire', 'Stirling', 'West Dunbartonshire', 'West Lothian']
WALES = ['Isle of Anglesey|Anglesey', 'Gwynedd', 'Conwy', 'Denbighshire', 'Flintshire', 'Wrexham', 'Ceredigion', 'Pembrokeshire',
         'Carmarthenshire', 'Swansea', 'Neath Port Talbot', 'Bridgend', 'Vale of Glamorgan', 'Cardiff', 'Rhondda Cynon Taf|Rhondda Cynon Taff',
         'Caerphilly', 'Blaenau Gwent', 'Torfaen', 'Monmouthshire', 'Newport', 'Powys', 'Merthyr Tydfil']


def name_index(names):
    out = {}
    for entry in names:
        variants = entry.split('|')
        for v in variants:
            out[squash(v)] = variants[0]
    return out


def best_column(cells, data_rows, first_row):
    """The column holding this year's Band D: plausible amounts in most rows, the newest year, Band D wording."""
    width = max(len(r) for r in cells)
    heads = [i for i in range(max(0, first_row - 6), first_row) if sum(1 for c in cells[i] if c.strip()) >= 2]
    best = None
    for j in range(width):
        vals = [money(cells[i][j]) if j < len(cells[i]) else None for i in data_rows]
        share = sum(1 for v in vals if v) / max(1, len(vals))
        if share < 0.8:
            continue
        head = ' '.join(cells[i][j] for i in heads if j < len(cells[i])).lower()
        if re.search(r'chang|increase|%|percent|per dwelling|excluding|excl\.|requirement|tax base|taxbase', head):
            continue
        score = (year_label(head)[0], ('band d' in head) + ('includ' in head or 'incl' in head) + ('area' in head), -j)
        if best is None or score > best[0]:
            best = (score, j, head)
    return best


def band_d_from(frames, code_pattern, names=None):
    """Rows for each council (by its code, or its name when the table has no codes) and this year's Band D."""
    index = name_index(names) if names else {}
    best = {}
    for sheet, df in frames.items():
        cells = df.fillna('').astype(str).values.tolist()
        keys = []
        for i, row in enumerate(cells):
            code = next((c.strip() for c in row if code_pattern.match(c.strip())), None)
            name = next((index[squash(c)] for c in row[:4] if c.strip() and squash(c) in index), None) if index else None
            if code or name:
                keys.append((i, code or 'name:' + name, name or next((c.strip() for c in row if c.strip() and not code_pattern.match(c.strip()) and money(c) is None), '')))
        if len(keys) < 10:
            continue
        rows = [k[0] for k in keys]
        col = best_column(cells, rows, rows[0])
        if not col:
            print('  sheet', repr(sheet), len(keys), 'areas, but no Band D column')
            continue
        found = {}
        for i, key, name in keys:
            v = money(cells[i][col[1]]) if col[1] < len(cells[i]) else None
            if v:
                found[key] = {'name': name, 'bandD': v}
        print('  sheet', repr(sheet), 'column', col[1], repr(col[2][:140]), '->', len(found), 'areas; e.g.', list(found.items())[:2])
        if len(found) > len(best):
            best = found
            band_d_from.head = col[2]
    return best


def england():
    y0 = date.today().year if date.today().month >= 4 else date.today().year - 1
    for y in (y0, y0 - 1):
        slug = 'council-tax-levels-set-by-local-authorities-in-england-%d-to-%d' % (y, y + 1)
        try:
            content = json.loads(get('https://www.gov.uk/api/content/government/statistics/' + slug))
        except Exception as e:  # noqa: BLE001 - not published yet
            print('England', slug, e)
            continue
        atts = []
        def walk(o):
            if isinstance(o, dict):
                if isinstance(o.get('url'), str) and re.search(r'\.(ods|xlsx|csv)(\?|$)', o['url'], re.I):
                    atts.append((o.get('title') or '', o['url']))
                for v in o.values():
                    walk(v)
            elif isinstance(o, list):
                for v in o:
                    walk(v)
        walk(content)
        atts = list(dict.fromkeys(atts))
        print('England files:', atts)
        # the local authority table first, then the summary tables
        atts.sort(key=lambda a: ('local authority' in a[0].lower()) * 2 + ('table' in a[0].lower()), reverse=True)
        for title, url in atts:
            try:
                found = band_d_from(sheets(get(url), url), re.compile(r'^E0[6-9]\d{6}$'))
                if len(found) > 250:
                    return '%d-%02d' % (y, (y + 1) % 100), found
            except Exception as e:  # noqa: BLE001
                print('  could not read', title, e)
    return '', {}


def links_in(page_url, pattern):
    html = get(page_url).decode('utf-8', errors='replace')
    out = []
    for m in re.finditer(r'href="([^"]+)"[^>]*>([^<]*)<', html):
        href, text = m.group(1), m.group(2)
        if re.search(pattern, href + ' ' + text, re.I):
            out.append((text.strip(), urllib.parse.urljoin(page_url, href)))
    return out


def wales():
    pages = [u for _, u in links_in('https://www.gov.wales/council-tax-levels', r'council-tax-levels-april-\d{4}-march-\d{4}')]
    pages = [u for u in dict.fromkeys(pages) if not re.search(r'-(html|announcement)$', u)]
    pages.sort(key=lambda u: int(re.search(r'april-(\d{4})', u).group(1)), reverse=True)
    print('Wales pages:', pages[:3])
    for page in pages[:2]:
        files = links_in(page, r'\.(ods|xlsx|csv)')
        print('Wales files:', files[:6])
        for _, url in files:
            try:
                found = band_d_from(sheets(get(url), url), re.compile(r'^W06\d{6}$'), WALES)
                if len(found) >= 20:
                    y = int(re.search(r'april-(\d{4})', page).group(1))
                    return '%d-%02d' % (y, (y + 1) % 100), found
            except Exception as e:  # noqa: BLE001
                print('  could not read:', e)
    return '', {}


def scotland():
    files = links_in('https://www.gov.scot/publications/council-tax-datasets/', r'\.(xlsx|ods|csv)')
    # the long series of Band D by council
    files.sort(key=lambda f: ('band d' in f[0].lower()) * 2 + ('by band' in f[0].lower()), reverse=True)
    print('Scotland files:', [t for t, _ in files][:8])
    for title, url in files[:4]:
        try:
            found = band_d_from(sheets(get(url), url), re.compile(r'^S12\d{6}$'), SCOTLAND)
            if len(found) >= 30:
                years = re.findall(r'(20\d\d)\s*-\s*(\d\d)', getattr(band_d_from, 'head', ''))
                return ('%s-%s' % years[-1]) if years else '', found
        except Exception as e:  # noqa: BLE001
            print('  could not read:', e)
    return '', {}


def main(out_dir):
    out = {'ratios': {
        'England': {'A': 6 / 9, 'B': 7 / 9, 'C': 8 / 9, 'D': 1, 'E': 11 / 9, 'F': 13 / 9, 'G': 15 / 9, 'H': 18 / 9},
        'Wales': {'A': 6 / 9, 'B': 7 / 9, 'C': 8 / 9, 'D': 1, 'E': 11 / 9, 'F': 13 / 9, 'G': 15 / 9, 'H': 18 / 9, 'I': 21 / 9},
        'Scotland': {'A': 240 / 360, 'B': 280 / 360, 'C': 320 / 360, 'D': 1, 'E': 473 / 360, 'F': 585 / 360, 'G': 705 / 360, 'H': 882 / 360}}}
    for nation, fn in (('England', england), ('Wales', wales), ('Scotland', scotland)):
        try:
            year, areas = fn()
        except Exception as e:  # noqa: BLE001 - the other nations are still published
            print(nation, 'failed:', e)
            year, areas = '', {}
        print(nation, year, len(areas), 'areas', list(areas.items())[:2])
        out[nation] = {'year': year, 'areas': areas}
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, 'counciltax.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'out')
