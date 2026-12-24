// Docs viewer: shows the repository's own markdown pages (one copy of the docs) with the vendored `marked` reader.
// Routing: docs.html#page or docs.html#page/heading-id. build.sh puts the markdown under docs/.
const REPO = 'https://github.com/bearded-papa/bus-tracker/blob/main/';
// slug -> [title, group, path in the repository]
const PAGES = {
  readme: ['Overview and quick start', 'Getting started', 'README.md'],
  install: ['Installing and updating', 'Getting started', 'deploy/docs/install.md'],
  'timetable-data': ['Timetable data', 'Getting started', 'deploy/docs/timetable-data.md'],
  troubleshooting: ['Troubleshooting', 'Getting started', 'deploy/docs/troubleshooting.md'],
  trains: ['Trains', 'Features', 'deploy/docs/trains.md'],
  alerts: ['Alerts', 'Features', 'deploy/docs/alerts.md'],
  'backup-restore': ['Backup and restore', 'Looking after it', 'deploy/docs/backup-restore.md'],
  privacy: ['Privacy and external services', 'Looking after it', 'deploy/docs/privacy.md'],
  architecture: ['How it fits together', 'Project', 'deploy/docs/architecture.md'],
  'technical-notes': ['Technical notes', 'Project', 'deploy/docs/technical-notes.md'],
  development: ['Development', 'Project', 'deploy/docs/development.md'],
  decisions: ['Decisions', 'Project', 'deploy/docs/DECISIONS.md'],
  credits: ['Credits and data sources', 'Project', 'deploy/docs/credits.md'],
  'how-this-was-built': ['How this was built', 'Project', 'deploy/docs/how-this-was-built.md'],
  roadmap: ['Roadmap', 'Project', 'ROADMAP.md'],
  contributing: ['Contributing', 'Project', 'CONTRIBUTING.md'],
  security: ['Security policy', 'Project', 'SECURITY.md'],
  conduct: ['Code of conduct', 'Project', 'CODE_OF_CONDUCT.md'],
};
const byPath = Object.fromEntries(Object.entries(PAGES).map(([s, p]) => [p[2].toLowerCase(), s]));
const $ = id => document.getElementById(id);
const nav = $('nav'), art = $('art'), toc = $('toc');
let current = '';

function ghSlug(text, seen) {
  let s = text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-');
  const n = seen[s] || 0; seen[s] = n + 1;
  return n ? s + '-' + n : s;
}

function buildNav(filter) {
  nav.textContent = '';
  const f = (filter || '').toLowerCase(); let group = '';
  for (const [slug, [title, g]] of Object.entries(PAGES)) {
    if (f && !title.toLowerCase().includes(f)) continue;
    if (g !== group) { group = g; const h = document.createElement('h4'); h.textContent = g; nav.append(h); }
    const a = document.createElement('a'); a.href = '#' + slug; a.textContent = title; if (slug === current) a.className = 'on'; nav.append(a);
  }
}

// Turn a link or image address found in a page into one that works on the website.
function resolve(url, fromPath) {
  if (!url || /^(https?:|mailto:|data:)/.test(url)) return { keep: true };
  if (url.startsWith('#')) return { page: current, anchor: url.slice(1) };
  const [pathPart, anchor] = url.split('#');
  const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/') + 1) : '';
  const parts = (pathPart.startsWith('/') ? pathPart.slice(1) : dir + pathPart).split('/'), out = [];
  for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
  const repoPath = out.join('/');
  return { repoPath, anchor: anchor || '' };
}

function fixLinks(root, fromPath) {
  root.querySelectorAll('a[href]').forEach(a => {
    const r = resolve(a.getAttribute('href'), fromPath); if (r.keep) return;
    if (r.page) { a.setAttribute('href', '#' + r.page + (r.anchor ? '/' + r.anchor : '')); return; }
    const slug = byPath[r.repoPath.toLowerCase()];
    if (slug) a.setAttribute('href', '#' + slug + (r.anchor ? '/' + r.anchor : ''));
    else { a.setAttribute('href', REPO + r.repoPath + (r.anchor ? '#' + r.anchor : '')); }
  });
  root.querySelectorAll('img[src]').forEach(img => {
    const r = resolve(img.getAttribute('src'), fromPath); if (r.keep) return;
    if (r.repoPath.startsWith('deploy/docs/')) img.setAttribute('src', 'docs/' + r.repoPath.slice('deploy/docs/'.length));
  });
}

async function show(slug, anchor) {
  const page = PAGES[slug] || PAGES.readme; if (!PAGES[slug]) slug = 'readme';
  if (slug !== current) {
    current = slug; buildNav($('q').value);
    art.textContent = 'Loading...';
    const file = page[2].startsWith('deploy/docs/') ? 'docs/' + page[2].slice('deploy/docs/'.length) : 'docs/' + page[2];
    let md;
    try { const r = await fetch(file); if (!r.ok) throw new Error(r.status); md = await r.text(); }
    catch (e) { art.textContent = 'This page could not be loaded. Open it on GitHub instead: '; const a = document.createElement('a'); a.href = REPO + page[2]; a.textContent = page[2]; art.append(a); return; }
    art.innerHTML = window.marked.parse(md, { gfm: true });
    const seen = {}; toc.textContent = '';
    const tt = document.createElement('b'); tt.textContent = 'On this page'; toc.append(tt);
    art.querySelectorAll('h1,h2,h3,h4').forEach(h => {
      h.id = ghSlug(h.textContent, seen);
      if (h.tagName === 'H2') { const a = document.createElement('a'); a.href = '#' + slug + '/' + h.id; a.textContent = h.textContent; toc.append(a); }
    });
    fixLinks(art, page[2]);
    const crumb = document.createElement('div'); crumb.className = 'crumb'; crumb.textContent = 'Docs › ' + page[1];
    art.prepend(crumb);
    const edit = document.createElement('p'); edit.className = 'edit';
    const ea = document.createElement('a'); ea.href = REPO + page[2]; ea.textContent = 'View or edit this page on GitHub'; edit.append(ea); art.append(edit);
    document.title = page[0] + ' - Bus tracker docs';
  }
  if (anchor) { const t = document.getElementById(anchor); if (t) t.scrollIntoView(); } else window.scrollTo(0, 0);
}

function route() { const [slug, anchor] = decodeURIComponent(location.hash.slice(1)).split('/'); show(slug || 'readme', anchor); }
$('q').addEventListener('input', e => buildNav(e.target.value));
addEventListener('hashchange', route);
route();
