# -*- coding: utf-8 -*-
"""Probe Baidu for the newly opened 地铁末班守时公交3号线 (马群→银亿东城, 2026-12-08)."""
import json, os, time
from fetch_baidu import search, inf, bsl, parse_pt, parse_line_geo, DATA


def stop_blinfo(wd):
    d = search(wd, rn=10)
    out = []
    for it in (d or {}).get('content', []):
        if isinstance(it, dict) and '公交车站' in it.get('std_tag', '') and it.get('name') == wd:
            di = inf(it['uid'])
            time.sleep(0.3)
            out = (di or {}).get('content', {}).get('blinfo', [])
            break
    return out


CANDIDATES = ['银亿东城', '马群', '东郊小镇地铁站西', '麒麟门大道西', '泰盈路北']
found = {}
for wd in CANDIDATES:
    bl = stop_blinfo(wd)
    print('=== stop', wd, '| blinfo entries:', len(bl))
    for b in bl:
        addr = b.get('addr', '') or ''
        nm = b.get('name', '') or ''
        if '守时' in addr or '守时' in nm:
            print('   HIT', addr, '|', nm, '|', b.get('uid'))
            found[b['uid']] = {'addr': addr, 'name': nm, 'via_stop': wd}
    time.sleep(0.3)

print('\nunique 守时 uids found:', len(found))
for uid, meta in found.items():
    print(' ', uid, meta)

auth = None
results = []
for uid, meta in found.items():
    d = inf(uid)
    time.sleep(0.3)
    if d and d.get('anti_auth'):
        auth = d['anti_auth']
    b = bsl(uid, auth or '')
    time.sleep(0.3)
    if not b or not b.get('content'):
        print('FAIL bsl', uid, meta)
        continue
    if b.get('anti_auth'):
        auth = b['anti_auth']
    ln = b['content'][0]
    print('\nOK', ln.get('name'))
    print('   raw_name:', ln.get('raw_name'), '| addr:', meta['addr'])
    print('   start/end:', ln.get('startTime'), ln.get('endTime'))
    print('   price:', ln.get('ticketPrice'), '| company:', ln.get('company'))
    print('   stations:', len(ln.get('stations', [])), '| timetable:', repr(ln.get('timetable')))
    print('   timetable_ext:', ln.get('timetable_ext'))
    pl = ln.get('pair_line') or {}
    print('   pair:', pl.get('uid'), pl.get('name'))
    st_names = [s['name'] for s in ln.get('stations', [])]
    print('   stop list:', ' / '.join(st_names))
    geo = parse_line_geo(ln.get('geo'))
    print('   paths:', len(geo), '| first path pts:', len(geo[0]) if geo else 0)
    stations = []
    for s in ln.get('stations', []):
        pt = parse_pt(s.get('geo'))
        stations.append({'name': s['name'], 'uid': s.get('uid'),
                         'lng': pt[0] if pt else None, 'lat': pt[1] if pt else None})
    noxy = [s['name'] for s in stations if s['lng'] is None]
    print('   stations missing coords:', noxy)
    results.append({
        'uid': uid, 'name': ln.get('name'), 'raw_name': ln.get('raw_name') or meta['addr'],
        'start': ln.get('startTime'), 'end': ln.get('endTime'),
        'company': ln.get('company'), 'price': ln.get('ticketPrice'),
        'pair_uid': pl.get('uid'), 'pair_name': pl.get('name'),
        'stations': stations, 'paths': geo,
        'timetable': ln.get('timetable'), 'timetable_ext': ln.get('timetable_ext'),
    })
    json.dump(ln, open(os.path.join(DATA, 'ss3_%s.json' % uid), 'w', encoding='utf-8'), ensure_ascii=False)

json.dump(results, open(os.path.join(DATA, 'probe_ss3.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('\n=== wrote probe_ss3.json with', len(results), 'directions ===')
