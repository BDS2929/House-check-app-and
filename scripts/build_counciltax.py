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


def band_d_from(frames, code_pattern=CODE, prefer=('including parish', 'incl', 'area band d', 'band d')):
    """Finds rows with an area code and the Band D figure for the newest year in any sheet."""
    best = {}
    for name, df in frames.items():
        df = df.fillna('')
        cells = df.astype(str).values.tolist()
        # header rows: any row mentioning Band D
        heads = [i for i, row in enumerate(cells[:60]) if any('band d' in c.lower() for c in row)]
        if not heads:
            continue
        header = [' '.join(cells[h][j] for h in heads[:4]).lower() for j in range(len(cells[0]))]
        # the column to read: newest year, then the preferred wording
        scored = []
        for j, h in enumerate(header):
            if 'band d' not in h and not re.search(r'20\d\d', h):
                continue
            y = year_label(h)[0]
            p = next((len(prefer) - k for k, w in enumerate(prefer) if w in h), 0)
            scored.append(((y, p), j))
        if not scored:
            continue
        scored.sort(reverse=True)
        col = scored[0][1]
        found = {}
        for row in cells[max(heads) + 1:]:
            code = next((c.strip() for c in row if code_pattern.match(c.strip())), None)
            if not code or col >= len(row):
                continue
            v = money(row[col])
            if v:
                name_cell = next((c.strip() for c in row if c.strip() and not code_pattern.match(c.strip()) and not money(c) and len(c.strip()) > 2), '')
                found[code] = {'name': name_cell, 'bandD': v}
        print('  sheet', repr(name), 'column', repr(header[col][:120]), '->', len(found), 'areas')
        if len(found) > len(best):
            best = found
    return best


def england():
    q = 'https://www.gov.uk/api/search.json?' + urllib.parse.urlencode({
        'q': 'Council Tax levels set by local authorities in England', 'order': '-public_timestamp', 'count': 20,
        'fields': 'title,link,public_timestamp'})
    res = json.loads(get(q))['results']
    pubs = [r for r in res if re.search(r'council tax levels set by local authorities in england \d{4} to \d{4}', r['title'], re.I)]
    pubs.sort(key=lambda r: year_label(r['title'])[0], reverse=True)
    print('England publications:', [p['title'] for p in pubs[:3]])
    for pub in pubs[:2]:
        content = json.loads(get('https://www.gov.uk/api/content' + pub['link']))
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
        print('England files:', [t for t, _ in atts][:15])
        # Band D by billing authority first
        atts.sort(key=lambda a: (('band d' in a[0].lower()) + ('billing' in a[0].lower() or 'authorit' in a[0].lower()) + ('table' in a[0].lower())), reverse=True)
        for title, url in atts[:6]:
            try:
                print(' trying', title, url)
                found = band_d_from(sheets(get(url), url), re.compile(r'^E0[6-9]\d{6}$'))
                if len(found) > 250:
                    return year_label(pub['title'])[1], found
            except Exception as e:  # noqa: BLE001
                print('  could not read:', e)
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
    pages = links_in('https://www.gov.wales/council-tax-statistics', r'council-tax-levels')
    pages = sorted({u for _, u in pages}, key=lambda u: year_label(u.replace('april-', '').replace('-march-', '-'))[0], reverse=True)
    print('Wales pages:', pages[:3])
    for page in pages[:2]:
        files = links_in(page, r'\.(ods|xlsx|csv)')
        print('Wales files:', [t or u for t, u in files][:8])
        for _, url in files:
            try:
                found = band_d_from(sheets(get(url), url), re.compile(r'^W06\d{6}$'))
                if len(found) >= 20:
                    return year_label(page)[1], found
            except Exception as e:  # noqa: BLE001
                print('  could not read:', e)
    return '', {}


def scotland():
    files = links_in('https://www.gov.scot/publications/council-tax-datasets/', r'\.(xlsx|ods|csv)')
    files.sort(key=lambda f: year_label(f[0] + ' ' + f[1])[0], reverse=True)
    print('Scotland files:', [t or u for t, u in files][:8])
    for title, url in files[:6]:
        try:
            found = band_d_from(sheets(get(url), url), re.compile(r'^S12\d{6}$'))
            if len(found) >= 30:
                return year_label(title + ' ' + url)[1], found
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
