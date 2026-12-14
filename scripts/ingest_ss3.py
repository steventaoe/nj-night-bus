# -*- coding: utf-8 -*-
"""Ingest 地铁末班守时公交3号线 (SS3, 马群→银亿东城, opened 2026-12-08 24:00).

Amap's /v3/bus/linename already indexes the line (id 900000262869) with all 19
published stops and a full polyline. Amap returns GCJ-02; this repo stores
WGS-84, so coordinates go through fetch_baidu.gcj2wgs — the same conversion
the rest of the dataset used. Two artifacts are written:

  data/ss_<uid>.json   Baidu-detail-shaped record so build_schedule.py's
                       ss_*.json glob finds a `timetable` for the direction.
  data/lines_wgs84.json  the direction appended in crawler shape.

Cross-checks before writing:
  * stop names/order must equal the 南京公交集团 announcement (19 stops)
  * 马群 (already in the network) must land near its existing WGS-84 position
"""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__)))
from fetch_baidu import gcj2wgs, DATA  # noqa: E402

# 19 stops exactly as published (现代快报 / 南京晨报, 2026-12-08/09)
OFFICIAL = ['马群', '麒麟门大道西', '芝嘉花园', '百水桥地铁站西', '省勘查技术院',
            '麒麟门西', '文荟路北', '悦民路中', '泰盈路', '泰盈路北', '锦绣花园南',
            '麒麟山庄', '东郊小镇地铁站西', '东郊小镇·邻里中心', '东郊小镇·第四街区',
            '东郊小镇·第三街区', '银亿东城·十街区', '银亿东城·十一街区', '银亿东城']

AMAP_NAME = '地铁末班守时公交3号线(马群--银亿东城)'
# Baidu-style single-dash name so build_network.parse_endpoints splits cleanly
STORED_NAME = '地铁末班守时公交3号线(马群-银亿东城)'
RAW_NAME = '地铁末班守时公交'

probe = json.load(open(os.path.join(DATA, 'amap_ss3_probe.json'), encoding='utf-8'))
line = next(b for b in probe if b.get('name') == AMAP_NAME)
uid = str(line['id'])
print('amap line id (used as uid):', uid)
print('distance km:', line.get('distance'), '| price:', line.get('basic_price'),
      '| start_time:', line.get('start_time'), '| end_time:', line.get('end_time'))

# ---- 1. stop names/order must match the announcement exactly ----
amap_stops = line.get('busstops') or []
got = [s.get('name') for s in amap_stops]
assert got == OFFICIAL, 'stop list mismatch vs official announcement:\n got %s\n exp %s' % (got, OFFICIAL)
print('OK: 19 stop names and order match the official announcement')


def to_wgs(loc):
    lng, lat = (float(v) for v in loc.split(','))
    return gcj2wgs(lng, lat)


# ---- 2. 马群 must land near its existing WGS-84 position in the network ----
net = json.load(open(os.path.join(DATA, 'network.json'), encoding='utf-8'))
existing = net['stops'].get('马群')
new_mq = to_wgs(amap_stops[0]['location'])
if existing:
    import math
    dlat = (new_mq[1] - existing['lat']) * 110.9
    dlng = (new_mq[0] - existing['lng']) * math.cos(math.radians(32.05)) * 111.32
    off = math.hypot(dlat, dlng) * 1000
    print('sanity: 马群 existing (%.6f,%.6f) vs converted (%.6f,%.6f) -> %.1f m apart'
          % (existing['lng'], existing['lat'], new_mq[0], new_mq[1], off))
    assert off < 600, '马群 conversion off by %.1f m — coordinate system mismatch?' % off
else:
    print('WARN: 马群 not in existing stop index')

# ---- 3. build the direction ----
stations = [{'name': s['name'], 'uid': s.get('id'), 'lng': to_wgs(s['location'])[0],
             'lat': to_wgs(s['location'])[1]} for s in amap_stops]
assert all(s['lng'] is not None for s in stations)

pts = [p for p in (line.get('polyline') or '').split(';') if p]
path = [list(to_wgs(p)) for p in pts]
print('polyline vertices:', len(path))
assert len(path) >= 2

# straight-line length of the converted path, as a check on the 8.428 km figure
import math
KX = math.cos(math.radians(32.05)) * 111.32
KY = 110.9
tot = sum(math.hypot((b[1] - a[1]) * KX, (b[0] - a[0]) * KY)
          for a, b in zip(path, path[1:]))
print('converted path length: %.3f km (amap reports %s km, announcement 8.6 km)'
      % (tot, line.get('distance')))

# 每日 24:00 (= 00:00) 从马群始发，每日一班，单向
# build_schedule.py shifts deps[0] < 720 by +1440, so '00:00' -> minute 1440.
TIMETABLE = '00:00'

detail = {
    'uid': uid, 'name': STORED_NAME, 'raw_name': RAW_NAME,
    'startTime': TIMETABLE, 'endTime': TIMETABLE,
    'company': '南京公交集团江南客运公司', 'ticketPrice': 200,
    'timetable': TIMETABLE, 'timetable_ext': '',
    'source': '高德 /v3/bus/linename id=%s（GCJ-02→WGS-84 转换）；'
              '站序与发车时刻经南京公交集团 2026-12-08 公告核对' % uid,
    'amap_distance_km': line.get('distance'),
    'amap_bounds': line.get('bounds'),
    'stations': stations,
    'paths': [path],
    'pair_line': {},
}
dp = os.path.join(DATA, 'ss_%s.json' % uid)
json.dump(detail, open(dp, 'w', encoding='utf-8'), ensure_ascii=False)
print('wrote', os.path.basename(dp))

# ---- 4. append to lines_wgs84.json (crawler shape) ----
lw = os.path.join(DATA, 'lines_wgs84.json')
lines = json.load(open(lw, encoding='utf-8'))
have = {l['uid'] for l in lines}
if uid in have:
    print('already present in lines_wgs84.json, skipping append')
else:
    lines.append({
        'uid': uid, 'name': STORED_NAME, 'raw_name': RAW_NAME,
        'start': TIMETABLE, 'end': TIMETABLE,
        'company': detail['company'], 'price': detail['ticketPrice'],
        'pair_uid': None, 'pair_name': None,
        'stations': stations, 'paths': [path],
        'timetable': TIMETABLE, 'timetable_ext': '',
    })
    json.dump(lines, open(lw, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('appended to lines_wgs84.json, total directions:', len(lines))

print('\nstop coordinates (WGS-84):')
for i, s in enumerate(stations):
    print('  %2d %-20s %.6f,%.6f' % (i, s['name'], s['lng'], s['lat']))
