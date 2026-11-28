// Entry point: authentication gate + hash router.
import { sb, configured, state, loadProfiles } from './db.js';
import { esc, fail, toast } from './util.js';
import { homeView } from './views/home.js';
import { papersView, paperView } from './views/papers.js';
import { projectsView, projectView } from './views/projects.js';
import { graphView } from './views/graph.js';
import { importView } from './views/import.js';
import { adminView, meView } from './views/admin.js';
import { insightsView } from './views/insights.js';
import { productsView, productView } from './views/products.js';
import { labName, loginScreen as login, pendingScreen as pending } from './auth.js';

document.title = labName;
document.getElementById('lab-name').textContent = labName;

const app = document.getElementById('app');
const loginScreen = (msg = '') => login(app, { msg, tagline: 'Papers, project ideas and how they connect. Members only.' });
const pendingScreen = () => pending(app);

const routes = [
  [/^\/?$/, homeView, 'home'],
  [/^\/papers$/, papersView, 'papers'],
  [/^\/paper\/([\w-]+)$/, paperView, 'papers'],
  [/^\/projects$/, projectsView, 'projects'],
  [/^\/project\/([\w-]+)$/, projectView, 'projects'],
  [/^\/graph$/, graphView, 'graph'],
  [/^\/insights$/, insightsView, 'insights'],
  [/^\/tech$/, productsView, 'tech'],
  [/^\/tech\/([\w-]+)$/, productView, 'tech'],
  [/^\/import$/, importView, 'import'],
  [/^\/admin$/, adminView, 'admin'],
  [/^\/me$/, meView, ''],
];

let renderSeq = 0;
async function route() {
  if (!state.profile || state.profile.role === 'pending') return;
  const hash = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = hash.split('?');
  const params = Object.fromEntries(new URLSearchParams(query));
  for (const [re, view, nav] of routes) {
    const m = path.match(re);
    if (!m) continue;
    document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === nav));
    const seq = ++renderSeq;
    app.innerHTML = '<div class="loading">Loading…</div>';
    app.className = `view-${nav || 'me'}`;
    try {
      await view(app, { id: m[1], params, isCurrent: () => seq === renderSeq });
    } catch (e) {
      fail(e, 'Page failed to load');
      const msg = String(e?.message || e);
      const outdated = /(column|relation|table) [\w."]+ does not exist|Could not find the '?[\w.]+'? (column|table)|schema cache/i.test(msg);
      app.innerHTML = outdated
        ? `<div class="card error-card"><h3>The database needs updating</h3>
            <p>The portal was updated and uses database changes that have not been applied yet.</p>
            <ol><li>Copy the latest <a target="_blank" rel="noopener" href="https://github.com/WangLab-CI/paper_database/blob/main/supabase/schema.sql">supabase/schema.sql</a>.</li>
              <li>Paste it into the Supabase SQL Editor and click <b>Run query</b> (safe: it only adds what is missing).</li>
              <li>Reload this page.</li></ol>
            <p class="muted small">Ask a portal admin if you don't have access to Supabase. Details: <code>${esc(msg)}</code></p></div>`
        : `<div class="card error-card"><h3>Something went wrong</h3><pre>${esc(msg)}</pre></div>`;
    }
    window.scrollTo(0, 0);
    return;
  }
  app.innerHTML = '<div class="card"><h3>Not found</h3><a href="#/">Go home</a></div>';
}

async function onSession(session) {
  if (!session) {
    state.user = state.profile = null;
    return loginScreen();
  }
  if (state.user?.id === session.user.id && state.profile) return;
  state.user = session.user;
  const { data, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  if (error) return fail(error, 'Profile');
  if (!data) return loginScreen('Your profile was not created. Has supabase/schema.sql been run?');
  state.profile = data;
  if (data.role === 'pending') return pendingScreen();
  await loadProfiles();
  document.getElementById('topbar').hidden = false;
  document.getElementById('user-name').innerHTML = `<a href="#/me">${esc(data.full_name || data.email)}</a>`;
  document.getElementById('nav-admin').hidden = data.role !== 'admin';
  // Clean OAuth/magic-link tokens out of the URL
  if (/access_token|code=/.test(location.href)) history.replaceState(null, '', location.pathname + '#/');
  route();
}

if (!configured) {
  app.innerHTML = `<div class="login card"><h2>Portal not configured</h2>
    <p>Set <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> as GitHub repository variables
    (Settings → Secrets and variables → Actions → Variables) and re-run the deploy workflow,
    or edit <code>site/js/config.js</code>. See README.</p></div>`;
} else {
  document.getElementById('btn-signout').onclick = async () => { await sb.auth.signOut(); toast('Signed out'); };
  sb.auth.onAuthStateChange((_evt, session) => { setTimeout(() => onSession(session), 0); });
  window.addEventListener('hashchange', route);
}
