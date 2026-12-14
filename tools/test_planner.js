// Headless verification of planner.html — runs BOTH inline scripts (engine + planner)
// in one shared vm context, then exercises the DOM-free __planner.planOD search.
// The crux: a planned ride's board/alight times must equal the engine's own
// arrival matrix (deps[k] + plan.st[i]), i.e. the planner never invents timings.
const fs = require('fs'), vm = require('vm');

const html = fs.readFileSync('D:/nj_night_bus/planner.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
ok(scripts.length === 2, 'planner.html has 2 script blocks, got ' + scripts.length);
const src = scripts.join('\n;\n');

function makeEl(id) {
  const cls = new Set();
  return {
    id, checked: false, value: '', textContent: '', innerHTML: '', className: '', style: {},
    dataset: {}, attrs: {}, children: [], hidden: false,
    classList: { toggle(c, f) { const on = f === undefined ? !cls.has(c) : f; on ? cls.add(c) : cls.delete(c); return on; }, add(c) { cls.add(c); }, remove(c) { cls.delete(c); }, contains(c) { return cls.has(c); } },
    listeners: {}, addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 132, height: 92 }; },
    setPointerCapture() {}, releasePointerCapture() {}, closest() { return null; }, contains() { return false; },
    querySelector() { return makeEl(id + '>q'); }, querySelectorAll() { return []; },
    onclick: null, onchange: null, oninput: null, onkeydown: null,
  };
}
const byId = {};
const documentMock = {
  body: makeEl('body'), addEventListener() {},
  getElementById(id) { return byId[id] || (byId[id] = makeEl(id)); },
  createElement(t) { return makeEl('<' + t + '>'); },
  querySelector(s) { return byId['q>' + s] || (byId['q>' + s] = makeEl('q>' + s)); },
  querySelectorAll() { return []; },
};
const lsStore = {};
function autoMock(name) {
  const store = {}; const f = function () { return proxy; };
  const proxy = new Proxy(f, {
    get(t, k) { if (k === Symbol.toPrimitive) return () => name; if (k === 'then') return undefined; if (!(k in store)) store[k] = autoMock(name + '.' + String(k)); return store[k]; },
    apply() { return proxy; }, set(t, k, v) { store[k] = v; return true; },
  });
  return proxy;
}
let tsNow = 1000;
const ctx = vm.createContext({
  document: documentMock,
  window: { _l: {}, addEventListener(t, f) { (this._l[t] = this._l[t] || []).push(f); }, innerWidth: 1400, innerHeight: 900, devicePixelRatio: 1 },
  L: autoMock('L'), performance: { now: () => tsNow }, requestAnimationFrame: () => 0,
  setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0,
  localStorage: { getItem(k) { return k in lsStore ? lsStore[k] : null; }, setItem(k, v) { lsStore[k] = String(v); }, removeItem(k) { delete lsStore[k]; } },
  indexedDB: undefined, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
  fetch: () => Promise.reject(new Error('no net')), navigator: { userAgent: 'node' }, console,
});
vm.runInContext(src + '\n;globalThis.__eng={DATA,SCHED,REAL,planFor,posAt,paxPlan,distM,fmtT};', ctx, { timeout: 60000 });
const P = ctx.__planner;
ok(!!P, '__planner hook exported');
if (!P) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
const DATA = P.DATA, SCHED = P.SCHED;

// 1. realistic mode active
ok(P.REAL === true, 'planner forces REAL=true on load, got ' + P.REAL);
P.setReal(true); P.clearArrCache();

// 2. arrival matrix matches the engine (deps[k] + plan.st[i], null when skipped)
const someKey = Object.keys(SCHED.dirs)[0];
const [srid, sdi] = [someKey.split('|')[0], +someKey.split('|')[1]];
const M = P.arrMat(srid, sdi);
const v = SCHED.dirs[someKey];
ok(Array.isArray(M) && M.length === v.deps.length, 'arrMat rows == deps count');
let amBad = 0, amSkip = 0, amMono = 0;
for (let k = 0; k < M.length; k++) {
  const pl = P.planFor(v, someKey, k);
  if (M[k].length !== pl.st.length) amBad++;
  let prevA = -1;
  for (let i = 0; i < pl.st.length; i++) {
    const expect = pl.sk && pl.sk[i] ? null : v.deps[k] + pl.st[i];
    if (M[k][i] === null) { amSkip++; if (expect !== null) amBad++; }
    else if (Math.abs(M[k][i] - expect) > 1e-6) amBad++;
    else { if (M[k][i] < prevA - 1e-6) amMono++; prevA = M[k][i]; }
  }
}
ok(amBad === 0, 'arrMat cells == deps[k]+st[i] (bad=' + amBad + ')');
ok(amMono === 0, 'arrMat times monotonic per departure (bad=' + amMono + ')');

// 3. walk-neighbour index: sorted, bounded by radius, straight-line/4.5kmh
const wn = P.buildWalk();
ok(wn && typeof wn.get === 'function' && wn.size === Object.keys(DATA.stops).length, 'walk index covers all stops (' + (wn && wn.size) + ')');
const dense = Object.keys(DATA.stops).find(nm => (wn.get(nm) || []).length > 0);
const wl = P.walkList(dense, 15);
let wlSorted = true, wlBound = true;
for (let i = 1; i < wl.length; i++) if (wl[i][1] < wl[i - 1][1] - 1e-9) wlSorted = false;
for (const e of wl) { if (e[1] > 15 + 1e-6) wlBound = false; if (Math.abs(e[2] - e[1] * P.WALK_MPM) > 1e-3) wlBound = false; }
ok(wlSorted, 'walkList sorted by minutes ascending');
ok(wlBound, 'walkList within maxWalkMin and dm==wm*WALK_MPM');

// helpers to validate any itinerary's internal consistency vs the engine
function legsToString(it) { return it.legs.map(l => l.type === 'ride' ? (l.rid + '|' + l.di + ' ' + l.from + '>' + l.to) : ('walk ' + l.from + '>' + l.to)).join(' , '); }
function validate(it, O, D, T0, opt) {
  let bad = [];
  if (!(it.total > 0)) bad.push('total<=0');
  if (Math.abs(it.total - (it.end - it.start)) > 1e-6) bad.push('total!=end-start');
  if (Math.abs(it.start - T0) > 1e-6) bad.push('start!=T0');
  if (it.fare !== 2 * it.rides) bad.push('fare!=2*rides');
  if (it.transfers !== Math.max(0, it.rides - 1)) bad.push('transfers!=rides-1');
  if (it.legs[0].from !== O) bad.push('first leg not from O');
  if (it.legs[it.legs.length - 1].to !== D) bad.push('last leg not to D');
  let prevArr = T0, rides = 0, walkM = 0, walkT = 0, prevType = null;
  const allow = opt.gamble ? opt.gambleMin : 0;
  for (const lg of it.legs) {
    if (lg.type === 'walk' && prevType === 'walk') bad.push('consecutive walk legs (chain)');
    prevType = lg.type;
    if (lg.type === 'walk') {
      // dm is measured between the platforms the adjacent rides actually call at, so the
      // endpoints come from the leg itself; they must still be real platforms of the names.
      const a = lg.fc || P.stC(lg.from), b = lg.tc || P.stC(lg.to);
      if (Math.abs(lg.dm - P.distM(a, b)) > 1.0) bad.push('walk dm!=dist');
      if (!P.pfsOf(lg.from).some(p => Math.abs(p.lat - a[0]) < 1e-9 && Math.abs(p.lng - a[1]) < 1e-9)) bad.push('walk origin not a platform of from');
      if (!P.pfsOf(lg.to).some(p => Math.abs(p.lat - b[0]) < 1e-9 && Math.abs(p.lng - b[1]) < 1e-9)) bad.push('walk target not a platform of to');
      if (Math.abs(lg.wm - lg.dm / P.WALK_MPM) > 1e-6) bad.push('walk wm!=dm/mpm');
      if (lg.dep < prevArr - 1e-6) bad.push('walk dep<prevArr (teleport)');
      if (Math.abs(lg.arr - (lg.dep + lg.wm)) > 1e-6) bad.push('walk arr!=dep+wm');
      if (lg.wm > opt.maxWalkMin + 1e-6) bad.push('walk exceeds maxWalkMin');
      walkM += lg.dm; walkT += lg.wm; prevArr = lg.arr;
    } else {
      rides++;
      const stops = P.dirStops(lg.rid, lg.di), MM = P.arrMat(lg.rid, lg.di);
      if (!MM) { bad.push('no arrMat'); continue; }
      if (stops[lg.fromIdx] !== lg.from || stops[lg.toIdx] !== lg.to) bad.push('ride idx/name mismatch');
      if (lg.toIdx <= lg.fromIdx) bad.push('ride not downstream');
      if (Math.abs(MM[lg.k][lg.fromIdx] - lg.board) > 1e-6) bad.push('board!=arrMat');
      if (Math.abs(MM[lg.k][lg.toIdx] - lg.alight) > 1e-6) bad.push('alight!=arrMat');
      if (lg.board < prevArr - allow - 1e-6) bad.push('board before arrival (teleport)');
      if (lg.alight <= lg.board) bad.push('alight<=board');
      if (!(lg.ratio >= 0 && lg.ratio < 1.6) || !(lg.cap > 0) || !(lg.occ >= 0)) bad.push('crowd out of range');
      prevArr = lg.alight;
    }
  }
  if (rides !== it.rides) bad.push('rides count');
  if (Math.abs(walkM - it.walkM) > 1e-3 || Math.abs(walkT - it.walkT) > 1e-6) bad.push('walk totals');
  return bad;
}

// 4. direct options on a known same-line pair
const r0 = DATA.routes[0];
const d0stops = r0.dirs[0].stops;
const O1 = d0stops[1], D1 = d0stops[Math.min(6, d0stops.length - 1)];
const T0 = P.parseClock('23:00');
const opt = P.defOpt();
const direct = P.directOptions(O1, D1, T0, opt);
ok(direct.length >= 1, 'directOptions finds a same-line trip ' + O1 + '>' + D1 + ' got ' + direct.length);
if (direct.length) {
  const it = direct[0];
  ok(it.rides === 1 && it.transfers === 0 && it.tag === 'direct', 'direct trip is 1 ride 0 transfers');
  const bad = validate(it, O1, D1, T0, opt);
  ok(bad.length === 0, 'direct trip consistent: ' + bad.join('; ') + ' [' + legsToString(it) + ']');
  ok(it.legs[0].board >= T0 + P.BOARD_BUF - 1e-6, 'direct board >= T0+buf');
}

// 5. full planOD across several OD pairs — invariants on every returned itinerary
const pairs = [];
for (let a = 0; a < DATA.routes.length && pairs.length < 8; a += 5) {
  const ra = DATA.routes[a], rb = DATA.routes[(a + 7) % DATA.routes.length];
  const O = ra.dirs[0].stops[1], D = rb.dirs[0].stops[Math.min(4, rb.dirs[0].stops.length - 1)];
  if (O && D && O !== D) pairs.push([O, D]);
}
let seenDirect = 0, seenTransfer = 0, seenWalkLeg = 0, seenLast = 0, totalIt = 0, allBad = [];
for (const [O, D] of pairs) {
  const list = P.planOD(O, D, T0, opt);
  // sorted by end ascending (pref 'fast')
  for (let i = 1; i < list.length; i++) if (list[i].end < list[i - 1].end - 1e-6) allBad.push('not sorted ' + O + '>' + D);
  // no duplicate signatures
  const sigs = new Set(); for (const it of list) { if (sigs.has(it.sig)) allBad.push('dup sig'); sigs.add(it.sig); }
  for (const it of list.slice(0, 6)) {
    totalIt++;
    const bad = validate(it, O, D, T0, opt);
    if (bad.length) allBad.push(O + '>' + D + ': ' + bad.join(','));
    if (it.transfers === 0) seenDirect++;
    if (it.transfers >= 1) seenTransfer++;
    if (it.legs.some(l => l.type === 'walk')) seenWalkLeg++;
    if (it.flags.includes('lastbus')) seenLast++;
  }
}
ok(allBad.length === 0, 'all planOD itineraries engine-consistent (' + totalIt + ' checked): ' + allBad.slice(0, 4).join(' | '));
ok(totalIt > 0, 'planOD produced itineraries, got ' + totalIt);
ok(seenDirect > 0, 'saw at least one direct itinerary (' + seenDirect + ')');
ok(seenTransfer > 0, 'saw at least one transfer itinerary (' + seenTransfer + ')');

// 6. threshold enforcement: tiny maxTotal yields nothing beyond it
const tight = P.defOpt({ maxTotal: 5 });
let over = 0;
for (const [O, D] of pairs) for (const it of P.planOD(O, D, T0, tight)) if (it.total > 5 + 1e-6) over++;
ok(over === 0, 'maxTotal respected (violations=' + over + ')');

// 7. walk legs honour maxWalkMin
let walkOver = 0;
for (const [O, D] of pairs) for (const it of P.planOD(O, D, T0, opt)) for (const l of it.legs) if (l.type === 'walk' && l.wm > opt.maxWalkMin + 1e-6) walkOver++;
ok(walkOver === 0, 'no walk leg exceeds maxWalkMin (violations=' + walkOver + ')');

// 8. transfer waits (waits[1..]) never exceed maxTransferWait; initial wait is capped only by maxTotal
let waitOver = 0, initOver = 0;
for (const [O, D] of pairs) for (const it of P.planOD(O, D, T0, opt)) {
  for (const w of it.waits.slice(1)) if (w > opt.maxTransferWait + 1e-6) waitOver++;
  if (it.waits.length && it.waits[0] > opt.maxTotal + 1e-6) initOver++;
}
ok(waitOver === 0, 'no transfer wait exceeds maxTransferWait (violations=' + waitOver + ')');
ok(initOver === 0, 'initial wait within maxTotal (violations=' + initOver + ')');

// 9. gamble: negative waits only appear when gamble enabled, and are flagged
const noG = P.defOpt({ gamble: false });
let negNoG = 0;
for (const [O, D] of pairs) for (const it of P.planOD(O, D, T0, noG)) for (const w of it.waits) if (w < -1e-6) negNoG++;
ok(negNoG === 0, 'no negative (gamble) waits when gamble disabled, got ' + negNoG);
const gOpt = P.defOpt({ gamble: true, gambleMin: 4 });
let negFlagBad = 0, negSeen = 0;
for (const [O, D] of pairs) for (const it of P.planOD(O, D, T0, gOpt)) {
  const hasNeg = it.waits.some(w => w < -1e-6);
  if (hasNeg) { negSeen++; if (!it.flags.includes('gamble')) negFlagBad++; if (it.waits.some(w => w < -gOpt.gambleMin - 1e-6)) negFlagBad++; }
}
ok(negFlagBad === 0, 'negative waits flagged "gamble" and within gambleMin (bad=' + negFlagBad + ')');

// 10. dijkstra returns a valid O->D chain or null
let djOk = true, djFound = 0;
for (const [O, D] of pairs) {
  const it = P.dijkstra(O, D, T0, opt);
  if (it) { djFound++; const bad = validate(it, O, D, T0, opt); if (bad.length) djOk = false; }
}
ok(djOk, 'dijkstra itineraries consistent');

// 11. last-bus flag correctness via mkItin on a real final departure
const lk = Object.keys(SCHED.dirs).find(k => SCHED.dirs[k].deps.length >= 2);
const lv = SCHED.dirs[lk], lastK = lv.deps.length - 1;
const [lrid, ldi] = [lk.split('|')[0], +lk.split('|')[1]];
const ls = P.dirStops(lrid, ldi), LM = P.arrMat(lrid, ldi);
if (LM && LM[lastK][0] != null && LM[lastK][ls.length - 1] != null) {
  const synth = P.mkItin([{ type: 'ride', rid: lrid, di: ldi, k: lastK, fromIdx: 0, toIdx: ls.length - 1, from: ls[0], to: ls[ls.length - 1], board: LM[lastK][0], alight: LM[lastK][ls.length - 1] }], LM[lastK][0] - 1, 'x');
  ok(synth.flags.includes('lastbus'), 'final departure flagged lastbus');
} else ok(true, 'lastbus synth skipped (no clean final departure)');

// 12. dedupSort ordering by preference key
const prefFirst = P.defOpt({ pref: 'first' });
let firstOrdOk = true;
for (const [O, D] of pairs) {
  const list = P.planOD(O, D, T0, prefFirst);
  for (let i = 1; i < list.length; i++) {
    const ka = list[i - 1].tIdx * 60 + list[i - 1].end, kb = list[i].tIdx * 60 + list[i].end;
    if (kb < ka - 1e-6) firstOrdOk = false;
  }
}
ok(firstOrdOk, 'pref=first sorts by (tIdx*60+end) ascending');

// 13. day-type switch clears cache and stays consistent
P.setDayType('weekend'); P.clearArrCache();
let dtBad = 0;
for (const [O, D] of pairs.slice(0, 3)) for (const it of P.planOD(O, D, T0, opt).slice(0, 3)) { const bad = validate(it, O, D, T0, opt); if (bad.length) dtBad++; }
ok(dtBad === 0, 'weekend day-type itineraries still engine-consistent (bad=' + dtBad + ')');
ok(P.DAYTYPE === 'weekend', 'setDayType reflected, got ' + P.DAYTYPE);

// 14. UI: instant custom autocomplete replaces the laggy native datalist; map pick-point buttons
ok(html.indexOf('function acMatch') >= 0, 'custom autocomplete acMatch present (matches on 1st char)');
ok(html.indexOf("acBox.id='plac'") >= 0, 'autocomplete dropdown element #plac created');
ok(html.indexOf('list="plstops"') < 0 && html.indexOf('<datalist id=') < 0, 'native datalist removed from the station inputs');
ok(html.indexOf('compositionend') >= 0 && html.indexOf('isComposing') >= 0, 'autocomplete is IME-aware (compositionend + isComposing guard)');
ok(html.indexOf('id="pickfrom"') >= 0 && html.indexOf('id="pickto"') >= 0, 'map pick-point buttons for origin & destination');
ok(html.indexOf('function nearestStop') >= 0 && html.indexOf("map.on('click'") >= 0, 'pick snaps to nearest stop on map click');

// 15. 票价与支付方式换乘优惠（南京公交）：fareFor 只读 legs[].type/.board，可用合成行程精确验证
const fakeItin = boards => ({ legs: boards.map(b => ({ type: 'ride', board: b })) });
ok(!!P.PAY_METHODS && ['cash', 'adult', 'student', 'senior'].every(k => k in P.PAY_METHODS), 'PAY_METHODS 含现金/乘车码·成人卡·学生/60-69·70+/残疾 四种支付方式');
ok(P.PAY_METHODS.cash.rate === 1 && P.PAY_METHODS.adult.rate === 0.8 && P.PAY_METHODS.student.rate === 0.5 && P.PAY_METHODS.senior.rate === 0, '折扣率：现金全价 / 成人卡8折 / 学生·60-69半价 / 70+免票');
ok(P.TRANSFER_WINDOW === 90 && Math.abs(P.TRANSFER_CREDIT - 1.6) < 1e-9 && P.BASE_FARE === 2, '换乘优惠参数：基础¥2、90分钟窗口、公交换公交立减¥1.6');
ok(P.fareFor(fakeItin([1000]), 'cash') === 2 && P.fareFor(fakeItin([1000]), 'adult') === 1.6 && P.fareFor(fakeItin([1000]), 'student') === 1 && P.fareFor(fakeItin([1000]), 'senior') === 0, '单程票价：现金¥2 / 成人卡¥1.6 / 学生¥1 / 70+¥0');
ok(P.fareFor(fakeItin([1000, 1050]), 'adult') === 1.6, '成人卡90分钟内换乘：第2程立减¥1.6后免费 → 全程¥1.6');
ok(P.fareFor(fakeItin([1000, 1050]), 'student') === 1, '学生/60-69卡90分钟内换乘：第2程免费 → 全程¥1');
ok(P.fareFor(fakeItin([1000, 1050]), 'cash') === 4, '现金/乘车码无换乘优惠：两程¥4');
ok(P.fareFor(fakeItin([1000, 1050]), 'senior') === 0, '70+/残疾全程免票¥0');
ok(P.fareFor(fakeItin([1000, 1100]), 'adult') === 3.2, '成人卡换乘超90分钟：第2程不享立减 → ¥1.6+¥1.6=¥3.2');
ok(P.fareFor(fakeItin([1000, 1100]), 'student') === 2, '学生卡换乘超90分钟：¥1+¥1=¥2');
ok(P.fareFor(fakeItin([1000, 1090]), 'adult') === 1.6, '恰好90分钟（含边界）仍享换乘立减');
ok(P.fareFor(fakeItin([1000, 1090.5]), 'adult') === 3.2, '超过90分钟窗口不享立减');
ok(P.fareFor(fakeItin([1000, 1020, 1040]), 'adult') === 1.6 && P.fareFor(fakeItin([1000, 1020, 1040]), 'cash') === 6, '三程均在窗口内：成人卡¥1.6、现金¥6');
ok(P.fareFor({ legs: [{ type: 'ride', board: 1000 }, { type: 'walk' }, { type: 'ride', board: 1030 }] }, 'adult') === 1.6, '步行接驳段不计入票价');
ok(P.fmtFare(1.6) === '¥1.6' && P.fmtFare(2) === '¥2' && P.fmtFare(0) === '¥0' && P.fmtFare(3.2) === '¥3.2', 'fmtFare：整数不带小数、非整数保留一位');
let fareMonoBad = 0, fareCashBad = 0;
for (const [O, D] of pairs) for (const it of P.planOD(O, D, T0, opt).slice(0, 4)) {
  const c = P.fareFor(it, 'cash'), a = P.fareFor(it, 'adult'), s = P.fareFor(it, 'student'), sr = P.fareFor(it, 'senior');
  if (!(sr <= s + 1e-9 && s <= a + 1e-9 && a <= c + 1e-9)) fareMonoBad++;
  if (c !== 2 * it.rides) fareCashBad++;
}
ok(fareMonoBad === 0, '真实方案票价单调：免票 ≤ 学生 ≤ 成人 ≤ 现金 (bad=' + fareMonoBad + ')');
ok(fareCashBad === 0, '现金票价 === 基准 2×乘车段数，与 it.fare 一致 (bad=' + fareCashBad + ')');

// 16. 候车显示移到两段线路之间、底部仅总候车；支付方式选择控件
ok(html.indexOf('function waitNodeHTML') >= 0, '段间候车连接条 waitNodeHTML 存在');
ok(html.indexOf('换乘候车') >= 0 && html.indexOf('总候车') >= 0, '渲染含"换乘候车"(段间)与"总候车"(底部汇总)');
ok(html.indexOf('waitTxt') < 0, '底部不再逐段罗列候车(waitTxt 已移除)');
ok(html.indexOf('id="plpay"') >= 0 && html.indexOf('data-pay="adult"') >= 0 && html.indexOf('data-pay="student"') >= 0 && html.indexOf('data-pay="senior"') >= 0, '支付方式选择控件 #plpay 含成人卡/学生·60-69/70+ 选项');
ok(html.indexOf('function fareFor') >= 0 && html.indexOf('TRANSFER_WINDOW=90') >= 0, 'fareFor 与 90 分钟换乘窗口已注入页面');

// 17. 同名多站台：实体站台坐标、同名换乘步行与地图标记
const pfOf = nm => P.pfsOf(nm);
const allNames = Object.keys(P.DATA.stops);
const multi = allNames.filter(nm => pfOf(nm).length > 1);
ok(multi.length === 739, '739 个站名有 ≥2 个实体站台，got ' + multi.length);
ok(pfOf('玉桥商业广场').length === 2, '玉桥商业广场 拆为 2 个站台');
const yq = P.pfWalk('玉桥商业广场', 'Y32', 0, '玉桥商业广场', 'Y32', 1);
ok(Math.abs(yq - 166.5) < 2, '玉桥商业广场 上下行站台相距 ~166.5 m，got ' + yq.toFixed(1));
const njn = P.pfWalk('南京南站', 'Y8', 0, '南京南站', 'Y8', 1);
ok(njn > 40 && njn < 50, '南京南站 Y8 到达/出发站台相距 ~44.8 m，got ' + njn.toFixed(1));
ok(P.pfWalk('新街口东', 'Y1', 0, '新街口东', 'Y1', 1) > 350, '新街口东 上下行站台相距 >350 m');
ok(Math.max(...multi.map(nm => P.DATA.stops[nm].spread)).toFixed(1) === '470.8', '最大站台间距 470.8 m（方山艺术营）');
// index coordinate must be a real platform (the busiest one), never the mean of two kerbs
let offPf = 0;
for (const nm of allNames) { const c = P.stC(nm); if (!pfOf(nm).some(p => Math.abs(p.lat - c[0]) < 1e-9 && Math.abs(p.lng - c[1]) < 1e-9)) offPf++; }
ok(offPf === 0, '站点索引坐标落在某个真实站台上（非均值），off=' + offPf);
// stC(nm,rid,di) resolves to the platform that rid|di actually calls at
let wrongPf = 0;
for (const nm of allNames) { const s = P.DATA.stops[nm];
  for (const rid in s.routes) for (const di of s.routes[rid]) {
    const c = P.stC(nm, rid, di), p = P.pfFor(nm, rid, di);
    if (!p || Math.abs(p.lat - c[0]) > 1e-9 || Math.abs(p.lng - c[1]) > 1e-9) wrongPf++;
    else if (!p.uses[rid] || p.uses[rid].indexOf(di) < 0) wrongPf++;
  } }
ok(wrongPf === 0, 'stC(nm,rid,di) 命中该线路方向实际停靠的站台，bad=' + wrongPf);
// walk graph costs are nearest-platform distances: a lower bound, so pruning keeps every
// pair that any specific platform combination could reach (superset property)
let lbBad = 0;
for (const nm of allNames) { const L = P.walkList(nm, 20);
  for (const e of L) { const nb = e[0], dmin = P.pfPairMin(nm, nb);
    if (Math.abs(dmin - e[2]) > 1e-6) lbBad++;
    const sa = P.DATA.stops[nm].routes, sb = P.DATA.stops[nb].routes;
    for (const ra in sa) for (const da of sa[ra]) for (const rb in sb) for (const db of sb[rb]) {
      const d = P.pfWalk(nm, ra, da, nb, rb, db);
      if (d == null || d < dmin - 1e-6) lbBad++;
    } } }
ok(lbBad === 0, '步行图取最近站台下界，任意实际站台组合都不会更远，bad=' + lbBad);
// every walk leg in every returned plan is platform-exact and never departs before alighting
let zeroSameBad = 0;
for (const [O, D] of pairs) for (const it of P.planOD(O, D, T0, opt)) {
  let prevRide = null;
  for (const lg of it.legs) {
    if (lg.type === 'walk') {
      if (lg.from === lg.to && pfOf(lg.from).length > 1 && !(lg.dm > 1)) zeroSameBad++;
      if (prevRide && lg.dep < prevRide.alight - 1e-6) zeroSameBad++;
    } else prevRide = lg;
  }
}
ok(zeroSameBad === 0, '同名换乘按真实站台间步行计费、且不早于下车时刻，bad=' + zeroSameBad);
ok(html.indexOf('号站台') >= 0 && html.indexOf('function pfFor') >= 0 && html.indexOf('function repairWalks') >= 0, '页面注入站台弹窗标记与 pfFor/repairWalks');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
