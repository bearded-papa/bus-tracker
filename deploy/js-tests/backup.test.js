// The monthly backup reminder's rule (site/js/backup.js): due 30 days after the last backup (or the first use), quiet while snoozed.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../site/js/backup.js'), 'utf8');
const win = {};
new Function('window', 'document', 'localStorage', 'setTimeout', 'setInterval', src)(win, { addEventListener() {}, hidden: true }, { getItem: () => null, setItem() {} }, () => 0, () => 0);

test('backup reminder: due 30 days after the last backup or first use', () => {
  const due = win.btBackupDue;
  assert.equal(due('', '', '', '2026-12-23'), false);                       // nothing to count from yet
  assert.equal(due('', '2026-12-23', '', '2027-01-21'), false);             // 29 days since first use
  assert.equal(due('', '2026-12-23', '', '2027-01-22'), true);              // 30 days
  assert.equal(due('2026-12-23', '2026-01-01', '', '2026-12-23'), false);   // backed up today: never again the same day, however old first use is
  assert.equal(due('2026-11-20', '2026-01-01', '', '2026-12-23'), true);    // the last backup counts, not first use
  assert.equal(due('2026-11-20', '', '2027-01-01', '2026-12-23'), false);   // snoozed until the 1st
  assert.equal(due('2026-11-20', '', '2027-01-01', '2027-01-01'), true);    // snooze over
});
