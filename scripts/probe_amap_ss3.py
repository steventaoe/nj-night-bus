# -*- coding: utf-8 -*-
"""Query Amap for 地铁末班守时公交3号线 / 179路 to source SS3 stops + geometry.

Reuses the Amap client (and its disk cache) from the sibling bus_across_country
workspace, which already holds a Web-service key in amap_key.txt / $AMAP_KEY.
The key is never printed or written into this repo.
"""
import json
import os
import sys

ABC = r'D:\bus_across_country'
sys.path.insert(0, ABC)
os.chdir(ABC)

import src.amap_client as amap  # noqa: E402

OUT = r'D:\nj_night_bus\data\amap_ss3_probe.json'

QUERIES = [
    '地铁末班守时公交3号线',
    '地铁末班守时公交',
    '守时公交3号线',
    '守时公交',
    '179路',
]

found = {}
for q in QUERIES:
    try:
        bls = amap.bus_line(q, city='南京', extensions='all')
    except Exception as e:
        print('QUERY FAIL %-24s %s' % (q, str(e)[:110]))
        continue
    print('=== %-24s -> %d buslines' % (q, len(bls)))
    for b in bls:
        nm = b.get('name', '')
        stops = b.get('busstops') or []
        pl = b.get('polyline') or ''
        print('    name=%-58s start=%s end=%s stops=%2d poly=%d company=%s'
              % (nm[:58], b.get('start_time'), b.get('end_time'),
                 len(stops), len(pl), str(b.get('company'))[:18]))
        td = b.get('timedesc')
        if td:
            print('       timedesc:', str(td)[:200])
        found.setdefault(nm, b)

print('\nunique lines collected:', len(found))
json.dump(list(found.values()), open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('wrote', OUT)

# dump the most relevant candidate in full detail
for key in ('守时', '179'):
    for nm, b in found.items():
        if key in nm:
            print('\n########## FULL: %s ##########' % nm)
            print('id', b.get('id'), '| start_stop', b.get('start_stop'), '| end_stop', b.get('end_stop'))
            print('start_time', b.get('start_time'), '| end_time', b.get('end_time'))
            print('distance', b.get('distance'), '| basic_price', b.get('basic_price'),
                  '| total_price', b.get('total_price'))
            print('company', b.get('company'))
            print('bounds', str(b.get('bounds'))[:120])
            print('timedesc', str(b.get('timedesc'))[:400])
            print('polyline len', len(b.get('polyline') or ''), '| head', (b.get('polyline') or '')[:160])
            for i, s in enumerate(b.get('busstops') or []):
                print('   %2d %-22s %s' % (i, s.get('name'), s.get('location')))
            break
