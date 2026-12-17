// Run with:  node --test deploy/js-tests/train-calc.test.js
// Tests site/js/train-calc.js: delay wording, clock times on the timetable's day, and which trains a bus can connect with.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'train-calc.js'), 'utf8');
const u = new Function(src + '\nreturn {trainMins,trainStatus,trainSecs,trainEstSecs,trainMatch,TRAIN_SPARE,trainSearch,trainOffset,TRAIN_AHEAD,trainTrim};')();
const hm = (h, m) => h * 3600 + m * 60;

test('minutes late come from the two clock times, across midnight too', () => {
  assert.equal(u.trainMins('12:31', '12:35'), 4); assert.equal(u.trainMins('12:31', '12:31'), 0);
  assert.equal(u.trainMins('23:58', '00:03'), 5); assert.equal(u.trainMins('12:31', 'On time'), null);
});
test('status wording: on time, late with reason, delayed, cancelled', () => {
  assert.deepEqual(u.trainStatus({ time: '12:24', est: 'On time' }), { text: 'on time', late: false });
  const l = u.trainStatus({ time: '12:31', est: '12:35', why: 'a signal fault' }); assert.equal(l.late, true); assert.match(l.text, /4 min late \(12:35\) · a signal fault/);
  assert.equal(u.trainStatus({ time: '12:31', est: 'Delayed' }).late, true);
  assert.match(u.trainStatus({ time: '12:31', est: 'Cancelled' }).text, /^Cancelled/); assert.equal(u.trainStatus({ time: '12:31', est: 'x', cancelled: true }).late, true);
});
test('a clock time is placed on today, or tomorrow when it is clearly earlier', () => {
  assert.equal(u.trainSecs('12:31', hm(12, 0)), hm(12, 31)); assert.equal(u.trainSecs('00:10', hm(23, 40)), hm(24, 10));
  assert.equal(u.trainSecs('bad', 0), null);
  assert.equal(u.trainEstSecs({ time: '12:31', est: '12:35' }, hm(12, 0)), hm(12, 35)); assert.equal(u.trainEstSecs({ time: '12:31', est: 'On time' }, hm(12, 0)), hm(12, 31));
});
test('a bus must arrive the spare time before the train, and the latest such bus is used', () => {
  const buses = [{ ts: hm(12, 0), there: hm(12, 20) }, { ts: hm(12, 8), there: hm(12, 28) }, { ts: hm(12, 14), there: hm(12, 34) }];
  const trains = [{ dep: hm(12, 31), arrY: hm(13, 2) }, { dep: hm(12, 39), arrY: hm(13, 9) }, { dep: hm(12, 36), arrY: hm(13, 0) }];
  const r = u.trainMatch(buses, trains, u.TRAIN_SPARE);
  assert.equal(r.length, 3);
  assert.deepEqual(r.map(x => x.arrY), [hm(13, 0), hm(13, 2), hm(13, 9)]);                    // earliest arrival first
  assert.equal(r.find(x => x.dep === hm(12, 31)).bus.ts, hm(12, 8));                          // 12:28 + 3 min <= 12:31; the 12:34 bus is too late
  assert.equal(r.find(x => x.dep === hm(12, 31)).spareSecs, hm(0, 3));
  assert.equal(r.find(x => x.dep === hm(12, 36)).bus.ts, hm(12, 8));                          // the 12:34 bus + 3 min = 12:37 is after 12:36, so the 12:28 arrival is the latest that works
  assert.equal(r.find(x => x.dep === hm(12, 39)).bus.ts, hm(12, 14));                         // 12:34 + 3 min <= 12:39
});
test('a train nobody can reach in time is left out', () => {
  assert.deepEqual(u.trainMatch([{ ts: hm(12, 0), there: hm(12, 30) }], [{ dep: hm(12, 32), arrY: hm(13, 0) }], u.TRAIN_SPARE), []);
  assert.deepEqual(u.trainMatch([], [{ dep: hm(12, 32), arrY: hm(13, 0) }], u.TRAIN_SPARE), []);
});

const ST = [['LDS', 'Leeds', 53.7948, -1.5475], ['HUD', 'Huddersfield', 53.6483, -1.7981], ['MAN', 'Manchester Piccadilly', 53.4774, -2.2309], ['MCV', 'Manchester Victoria', 53.4873, -2.2423], ['LDY', 'Leeds Road Halt', 53.7, -1.6]];
test('station names are found however the word station, railway or train is added', () => {
  for (const q of ['Leeds', 'leeds railway', 'Leeds train', 'Leeds Railway Station', 'leeds stn', 'LEEDS rail']) assert.equal(u.trainSearch(q, ST)[0].crs, 'LDS', q);
  assert.deepEqual(u.trainSearch('manchester', ST).map(s => s.crs), ['MCV', 'MAN'].sort((a, b) => ST.find(s => s[0] === a)[1].length - ST.find(s => s[0] === b)[1].length));
  assert.equal(u.trainSearch('picc', ST)[0].crs, 'MAN'); assert.equal(u.trainSearch('victoria manch', ST)[0].crs, 'MCV');
});
test('nothing useful typed gives no stations', () => {
  assert.deepEqual(u.trainSearch('railway station', ST), []); assert.deepEqual(u.trainSearch('le', ST), []); assert.deepEqual(u.trainSearch('', ST), []); assert.deepEqual(u.trainSearch('zzzz', ST), []);
});

test('the board window starts later for a plan further ahead, never past what the service allows', () => {
  assert.equal(u.trainOffset(hm(12, 0), hm(12, 0)), 0); assert.equal(u.trainOffset(hm(12, 30), hm(12, 0)), 0);
  assert.equal(u.trainOffset(hm(13, 0), hm(12, 0)), 50); assert.equal(u.trainOffset(hm(15, 0), hm(12, 0)), 119);
  assert.equal(u.TRAIN_AHEAD, 10800);
});

test('a one-minute last bus ride becomes a walk; a real ride is kept', () => {
  const P = { 0: [53.6480, -1.7990], 1: [53.6483, -1.7985], 2: [53.6490, -1.7960], 3: [53.6600, -1.8100] };
  const X = { lat: 53.6483, lon: -1.7981 };
  const dist = (a, b) => Math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 66000);
  const leg = (a, b, ta, tb) => ({ tr: [0, 0, 0, 0, 0, [a, b], [ta, tb]], a: 0, b: 1 });
  const x1 = { legs: [leg(3, 0, hm(9, 11), hm(9, 23)), leg(1, 2, hm(9, 28), hm(9, 29))], there: hm(9, 29) };
  const r = u.trainTrim(x1, i => P[i], X, 1.3, dist);
  assert.equal(r.legs.length, 1); assert.ok(r.trimmed);
  const x2 = { legs: [leg(3, 0, hm(9, 11), hm(9, 23)), leg(1, 2, hm(9, 28), hm(9, 40))], there: hm(9, 40) };
  assert.equal(u.trainTrim(x2, i => P[i], X, 1.3, dist), x2);
  const x3 = { legs: [leg(3, 0, hm(9, 11), hm(9, 23))], there: hm(9, 23) };
  assert.equal(u.trainTrim(x3, i => P[i], X, 1.3, dist), x3);
});
