// site/whatsnew.json is edited by hand in nearly every pull request, so check the things that go wrong: a missing comma shows up as a parse error,
// a repeated id hides an entry, and an entry without a title or a real date never shows. Entries older than the archive cut live in deploy/docs.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const live = JSON.parse(fs.readFileSync(path.join(root, 'site', 'whatsnew.json'), 'utf8'));
const archive = JSON.parse(fs.readFileSync(path.join(root, 'deploy', 'docs', 'whatsnew-archive.json'), 'utf8'));

test('every entry has an id, a title, text and a real date', () => {
  for (const x of [...live.items, ...archive.items]) {
    assert.ok(x.id && x.title && x.text, 'incomplete entry: ' + JSON.stringify(x).slice(0, 80));
    assert.match(x.date, /^\d{4}-\d{2}-\d{2}$/, 'bad date on ' + x.id);
    assert.ok(!isNaN(new Date(x.date + 'T12:00:00Z')), 'unreadable date on ' + x.id);
  }
});

test('ids are unique across the live file and the archive', () => {
  const seen = new Set();
  for (const x of [...live.items, ...archive.items]) {
    assert.ok(!seen.has(x.id), 'repeated id ' + x.id);
    seen.add(x.id);
  }
});

test('the newest id is in the live file, so the app version stays right', () => {
  const cmp = (a, b) => a.localeCompare(b, 'en', { numeric: true });
  const all = [...live.items, ...archive.items].map(x => x.id).sort(cmp);
  const liveNewest = live.items.map(x => x.id).sort(cmp).pop();
  assert.strictEqual(liveNewest, all[all.length - 1]);
});
