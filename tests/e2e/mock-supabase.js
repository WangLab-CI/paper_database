// In-memory stand-in for @supabase/supabase-js used ONLY by the browser smoke
// test. Implements the subset of the PostgREST query builder the portal uses
// and mimics the schema's triggers (project versioning, profiles, tag view).
const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

const ME = '00000000-0000-0000-0000-00000000000a';
const DB = window.__MOCK_DB__ = {
  profiles: [
    { id: ME, email: 'pi@lab.org', full_name: 'Test PI', role: 'admin', created_at: now() },
    { id: '00000000-0000-0000-0000-00000000000b', email: 'stu@lab.org', full_name: 'Student B', role: 'member', created_at: now() },
    { id: '00000000-0000-0000-0000-00000000000c', email: 'new@x.org', full_name: 'Newcomer', role: 'pending', created_at: now() },
  ],
  allowlist: [{ email: 'pi@lab.org', role: 'admin', created_at: now() }, { email: 'stu@lab.org', role: 'member', created_at: now() }],
  access_log: [],
  papers: [], paper_notes: [], paper_links: [], products: [], product_projects: [], product_events: [], projects: [], project_versions: [], project_papers: [], project_updates: [],
  conferences: [], conference_plans: [], conference_updates: [], portal_settings: [],
  conference_sources: [{ id: 'src1', name: 'EMBL events', url: 'https://www.embl.org/events/', kind: 'listing', region: 'Europe', enabled: true, created_by: null,
    last_checked_at: now(), last_found: 3, last_added: 1, check_error: null, created_at: now() }],
};
// A meeting that has already happened (rolls forward), and one found automatically by the daily job.
DB.conferences.push(
  { id: uuid(), name: 'RNA UK 2026', series: 'RNA UK', organiser: 'RNA UK', start_date: '2026-01-29', end_date: '2026-02-01', date_status: 'confirmed', city: 'Windermere', country: 'UK',
    region: 'UK', format: 'in-person', topics: ['rna'], focus: 'UK RNA community', url: 'https://www.rnauk.org/', recurrence: 'biennial', abstract_deadline: '2025-12-22',
    notes: '', sources: [], origin: 'manual', review: 'accepted', external_id: 'manual:rnauk2026', created_by: ME, created_at: now(), updated_at: now() },
  { id: uuid(), name: 'Spatial Omics in Cancer Workshop', start_date: '2027-10-04', end_date: '2027-10-06', date_status: 'confirmed', topics: ['spatial-omics', 'cancer'],
    url: 'https://www.embl.org/events/spatial-cancer-27', region: 'Europe', organiser: 'EMBL events', notes: 'Found automatically on EMBL events. Matched: spatial, cancer.',
    sources: [], origin: 'discovered', review: 'suggested', relevance: 1.5, external_id: 'found:embl.org/events/spatial-cancer-27', created_by: null, created_at: now(), updated_at: now() },
);
const P1 = uuid(), P2 = uuid(), PR1 = uuid();
DB.papers.push(
  { id: P1, title: 'TP53 loss drives organoid fitness', authors: 'Smith, John; Doe, Ann', journal: 'Nature', year: 2021, abstract: 'An abstract about TP53.', doi: '10.1000/a', pmid: '111', arxiv_id: null, url: null, pdf_url: null, bibtex_key: null, entry_type: 'article', tags: ['tp53', 'organoids'], added_by: ME, created_at: now(), updated_at: now() },
  { id: P2, title: 'Spatial atlas of PDAC', authors: 'Lee, K', journal: 'Cell', year: 2024, abstract: null, doi: '10.1000/b', pmid: null, arxiv_id: null, url: null, pdf_url: null, bibtex_key: null, entry_type: 'article', tags: ['pdac', 'organoids'], added_by: ME, created_at: now(), updated_at: now() },
);
DB.projects.push({ id: PR1, title: 'Organoid TP53 screen', status: 'idea', summary: 'Seed summary', hypothesis: 'H0', rationale: '', aims: '', open_questions: '', next_steps: '', tags: ['tp53'], owner_id: ME, collaborators: [], version: 1, last_change_note: null, last_edited_by: ME, created_at: now(), updated_at: now() });
DB.project_versions.push({ id: 1, project_id: PR1, version: 1, snapshot: { ...DB.projects[0] }, change_note: 'Created', edited_by: ME, created_at: now() });
DB.project_papers.push({ project_id: PR1, paper_id: P1, relation: 'supports', note: 'key', added_by: ME, created_at: now() });

// Earlier access-log entries: a member from Cambridge, and a stranger refused access.
let logId = 1;
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
DB.access_log.push(
  { id: logId++, user_id: '00000000-0000-0000-0000-00000000000b', email: 'stu@lab.org', role: 'member', site: 'todo', event: 'visit', ip: '131.111.8.46', country: 'GB', user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', geo: null, created_at: ago(2) },
  { id: logId++, user_id: '00000000-0000-0000-0000-00000000000b', email: 'stu@lab.org', role: 'member', site: 'portal', event: 'sign_in', ip: '131.111.8.46', country: 'GB', user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', geo: null, created_at: ago(3) },
  { id: logId++, user_id: '00000000-0000-0000-0000-00000000000c', email: 'new@x.org', role: 'pending', site: 'portal', event: 'sign_in', ip: '198.51.100.23', country: 'US', user_agent: 'curl/8.5.0', geo: null, created_at: ago(30) },
  { id: logId++, user_id: '00000000-0000-0000-0000-00000000000b', email: 'stu@lab.org', role: 'member', site: 'portal', event: 'visit', ip: '10.0.0.4', country: null, user_agent: '', geo: null, created_at: ago(24 * 60) },
);
const AUTH_AUDIT = [{ created_at: ago(3), email: 'stu@lab.org', action: 'login', provider: 'email', ip: '131.111.8.46' }];
const AUTH_SESSIONS = [{ email: 'stu@lab.org', created_at: ago(3), refreshed_at: ago(1), ip: '131.111.8.46', user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.1 Safari/605.1.15' }];

const CONTENT = ['title', 'status', 'summary', 'hypothesis', 'rationale', 'aims', 'open_questions', 'next_steps', 'tags', 'collaborators', 'owner_id'];
const DEFAULTS = {
  papers: () => ({ id: uuid(), tags: [], entry_type: 'article', added_by: ME, created_at: now(), updated_at: now() }),
  paper_notes: () => ({ id: uuid(), user_id: ME, body: '', rating: null, reading_status: 'to_read', created_at: now(), updated_at: now() }),
  projects: () => ({ id: uuid(), status: 'idea', summary: '', hypothesis: '', rationale: '', aims: '', open_questions: '', next_steps: '', tags: [], owner_id: ME, collaborators: [], version: 1, last_edited_by: ME, created_at: now(), updated_at: now() }),
  project_papers: () => ({ direct: false, relation: 'background', added_by: ME, created_at: now() }),
  project_updates: () => ({ id: uuid(), author_id: ME, created_at: now() }),
  allowlist: () => ({ role: 'member', created_at: now() }),
  products: () => ({ id: uuid(), aliases: [], tags: [], notes: '', created_by: ME, created_at: now(), updated_at: now() }),
  product_projects: () => ({ created_at: now() }),
  product_events: () => ({ id: uuid(), payload: {}, created_by: ME, created_at: now() }),
  access_log: () => {   // mimic access_log_stamp(): server fills identity, IP, browser
    const me = DB.profiles.find((x) => x.id === ME);
    return { id: logId++, user_id: ME, email: me.email, role: me.role, site: 'portal', ip: '203.0.113.5', country: 'GB', user_agent: navigator.userAgent, geo: null, created_at: now() };
  },
  paper_links: () => ({ created_by: ME, created_at: now(), score: null, shared: null, note: null }),
  conferences: () => ({ id: uuid(), topics: [], sources: [], notes: '', date_status: 'confirmed', origin: 'manual', review: 'accepted', created_by: ME, created_at: now(), updated_at: now() }),
  conference_plans: () => ({ user_id: ME, note: '', updated_at: now() }),
  conference_updates: () => ({ id: uuid(), payload: {}, resolved: false, created_by: ME, created_at: now() }),
  conference_sources: () => ({ id: uuid(), kind: 'listing', enabled: true, created_by: ME, created_at: now() }),
  portal_settings: () => ({ updated_by: ME, updated_at: now() }),
};
const UNIQUE = { papers: [['id'], ['doi'], ['pmid'], ['arxiv_id']], paper_links: [['source_id', 'target_id', 'kind']], product_events: [['product_id', 'external_id']], product_projects: [['product_id', 'project_id']], paper_notes: [['paper_id', 'user_id']], project_papers: [['project_id', 'paper_id']], allowlist: [['email']],
  conferences: [['external_id']], conference_plans: [['conference_id', 'user_id']], conference_updates: [['conference_id', 'external_id']], conference_sources: [['url']], portal_settings: [['key']] };

function snapshot(p, note) {
  const { last_change_note, version, created_at, updated_at, last_edited_by, ...snap } = p;
  DB.project_versions.push({ id: DB.project_versions.length + 1, project_id: p.id, version: p.version, snapshot: structuredClone(snap), change_note: note, edited_by: ME, created_at: now() });
}

function tagCounts() {
  const m = new Map();
  for (const p of DB.papers) for (const t of p.tags) { const r = m.get(t) || { tag: t, n_papers: 0, n_projects: 0 }; r.n_papers++; m.set(t, r); }
  for (const p of DB.projects) for (const t of p.tags) { const r = m.get(t) || { tag: t, n_papers: 0, n_projects: 0 }; r.n_projects++; m.set(t, r); }
  return [...m.values()];
}

const table = (t) => (t === 'tag_counts' ? tagCounts() : DB[t]);
const singular = (t) => t.replace(/s$/, '');

function splitTop(s) {
  const out = []; let d = 0, cur = '';
  for (const c of s) { if (c === '(') d++; if (c === ')') d--; if (c === ',' && !d) { out.push(cur.trim()); cur = ''; } else cur += c; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function project(row, srcTable, cols) {
  if (!cols || cols === '*') return { ...row };
  const out = {};
  for (const c of splitTop(cols)) {
    const m = c.match(/^(?:(\w+):)?(\w+)(!inner)?\((.*)\)$/s);
    const jp = c.match(/^(\w+):(\w+)->(\w+)$/);      // alias:jsoncol->key
    if (jp) { out[jp[1]] = row[jp[2]]?.[jp[3]] ?? null; continue; }
    if (!m) { if (c === '*') Object.assign(out, row); else out[c] = row[c]; continue; }
    const [, alias, tgt, , sub] = m;
    const fk = `${singular(tgt)}_id`;
    if (fk in row) {
      const parent = DB[tgt].find((r) => r.id === row[fk]);
      out[alias || tgt] = parent ? project(parent, tgt, sub) : null;
    } else {
      const back = `${singular(srcTable)}_id`;
      out[alias || tgt] = DB[tgt].filter((r) => r[back] === row.id).map((r) => project(r, tgt, sub));
    }
  }
  return out;
}

class Q {
  constructor(t) { Object.assign(this, { t, op: 'select', filters: [], embedFilters: [], orders: [], from: 0, to: Infinity, cols: '*', returning: false }); }
  select(cols = '*', opts = {}) { if (this.op === 'select') { this.cols = cols; this.opts = opts; } else { this.returning = true; this.cols = cols; } return this; }
  insert(rows) { this.op = 'insert'; this.payload = [].concat(rows); return this; }
  upsert(rows, opts = {}) { this.op = 'upsert'; this.payload = [].concat(rows); this.ignoreDup = !!opts.ignoreDuplicates; return this; }
  update(p) { this.op = 'update'; this.payload = p; return this; }
  delete() { this.op = 'delete'; return this; }
  _f(col, fn) { if (col.includes('.')) { const [a, c] = col.split('.'); this.embedFilters.push([a, c, fn]); } else this.filters.push((r) => fn(r[col])); return this; }
  eq(c, v) { return this._f(c, (x) => x === v); }
  neq(c, v) { return this._f(c, (x) => x !== v); }
  gte(c, v) { return this._f(c, (x) => x >= v); }
  in(c, vs) { return this._f(c, (x) => vs.includes(x)); }
  not(c, op, v) { return this._f(c, (x) => (op === 'is' && v === null ? x != null : x !== v)); }
  contains(c, vs) { return this._f(c, (x) => vs.every((v) => (x || []).includes(v))); }
  ilike(c, pat) { const re = new RegExp('^' + pat.replace(/\\([%_\\])/g, '$1').replace(/[.*+?^${}()|[\]]/g, '\\$&').replace(/%/g, '.*') + '$', 'i'); return this._f(c, (x) => re.test(x || '')); }
  textSearch(c, q) {
    const words = q.toLowerCase().split(/\s+/).filter((w) => w && !w.startsWith('-'));
    this.filters.push((r) => { const hay = [r.title, r.authors, r.journal, r.abstract].join(' ').toLowerCase(); return words.every((w) => hay.includes(w.replace(/"/g, ''))); });
    return this;
  }
  order(c, { ascending = true } = {}) { this.orders.push([c, ascending]); return this; }
  range(a, b) { this.from = a; this.to = b; return this; }
  limit(n) { this.to = this.from + n - 1; return this; }
  maybeSingle() { this.single_ = 'maybe'; return this; }
  single() { this.single_ = 'one'; return this; }
  then(res, rej) { try { return Promise.resolve(this.exec()).then(res, rej); } catch (e) { return Promise.resolve({ data: null, error: { message: e.message } }).then(res, rej); } }

  matchRows() { return table(this.t).filter((r) => this.filters.every((f) => f(r))); }
  violates(row, self) {
    for (const cols of UNIQUE[this.t] || []) {
      if (cols.some((c) => row[c] == null)) continue;
      if (DB[this.t].some((r) => r !== self && cols.every((c) => r[c] === row[c]))) return cols;
    }
  }
  exec() {
    let rows;
    if (this.op === 'select') {
      rows = this.matchRows();
      let out = rows.map((r) => project(r, this.t, this.cols));
      for (const [alias, col, fn] of this.embedFilters) out = out.map((r) => ({ ...r, [alias]: r[alias].filter((x) => fn(x[col])) }));
      if (/!inner/.test(this.cols)) for (const m of this.cols.matchAll(/(\w+):\w+!inner/g)) out = out.filter((r) => r[m[1]].length);
      for (const [c, asc] of [...this.orders].reverse()) out.sort((a, b) => ((a[c] ?? '') > (b[c] ?? '') ? 1 : (a[c] ?? '') < (b[c] ?? '') ? -1 : 0) * (asc ? 1 : -1));
      const count = out.length;
      out = out.slice(this.from, this.to + 1);
      if (this.opts?.head) return { data: null, count, error: null };
      return this.finish(out, this.opts?.count ? count : null);
    }
    if (this.op === 'insert' || this.op === 'upsert') {
      const made = [];
      for (const p of this.payload) {
        const row = { ...(DEFAULTS[this.t]?.() || {}), ...p };
        const clash = this.violates(row);
        if (clash) {
          if (this.op === 'upsert' && this.ignoreDup) continue;
          if (this.op === 'upsert') { const ex = DB[this.t].find((r) => clash.every((c) => r[c] === row[c])); Object.assign(ex, p, { updated_at: now() }); made.push(ex); continue; }
          return { data: null, error: { message: `duplicate key value violates unique constraint (${clash})` } };
        }
        DB[this.t].push(row); made.push(row);
        if (this.t === 'projects') snapshot(row, 'Created');
        if (this.t === 'allowlist') DB.profiles.filter((x) => x.email === row.email).forEach((x) => (x.role = row.role));
      }
      return this.finish(made.map((r) => project(r, this.t, this.cols)));
    }
    if (this.op === 'update') {
      rows = this.matchRows();
      for (const r of rows) {
        const before = structuredClone(r);
        Object.assign(r, this.payload);
        if (this.t === 'projects') {
          if (CONTENT.some((k) => JSON.stringify(before[k]) !== JSON.stringify(r[k]))) { r.version = before.version + 1; r.updated_at = now(); snapshot(r, r.last_change_note); }
          else r.version = before.version;
        }
        if (this.t === 'allowlist') DB.profiles.filter((p) => p.email === r.email).forEach((p) => (p.role = r.role));
      }
      return this.finish(rows.map((r) => project(r, this.t, this.cols)));
    }
    if (this.op === 'delete') {
      rows = this.matchRows();
      DB[this.t] = DB[this.t].filter((r) => !rows.includes(r));
      if (this.t === 'allowlist') rows.forEach((a) => DB.profiles.filter((p) => p.email === a.email).forEach((p) => (p.role = 'pending')));
      return { data: null, error: null };
    }
  }
  finish(out, count = null) {
    if (this.op !== 'select' && !this.returning && !this.single_) return { data: null, error: null };
    if (this.single_ === 'one') return out.length === 1 ? { data: out[0], error: null } : { data: null, error: { message: `expected 1 row, got ${out.length}` } };
    if (this.single_ === 'maybe') return { data: out[0] ?? null, error: null };
    return { data: out, count, error: null };
  }
}

export function createClient() {
  const session = { user: { id: ME, email: 'pi@lab.org' } };
  let listener = null;
  // Simulate a signed-out visitor returning from an expired email link.
  const signedOut = /error_code=/.test(location.hash) || /token_hash=/.test(location.search);
  return {
    from: (t) => new Q(t),
    rpc: async (fn, args = {}) => {
      if (fn === 'admin_auth_audit') return { data: AUTH_AUDIT.filter((a) => a.created_at >= (args.since || '')), error: null };
      if (fn === 'admin_auth_sessions') return { data: AUTH_SESSIONS, error: null };
      return { data: null, error: { message: `function ${fn} not found` } };
    },
    functions: { invoke: async () => ({ data: null, error: new Error('Function not deployed') }) },
    auth: {
      onAuthStateChange(cb) { listener = cb; setTimeout(() => cb('INITIAL_SESSION', signedOut ? null : session), 0); return { data: { subscription: { unsubscribe() {} } } }; },
      signOut: async () => ({ error: null }),
      signInWithOAuth: async () => ({ error: null }),
      signInWithOtp: async () => ({ error: null }),
      verifyOtp: async ({ token, token_hash }) => {
        if (token_hash ? token_hash !== 'good-hash' : token !== '123456') return { data: null, error: { message: 'Token has expired or is invalid' } };
        setTimeout(() => listener?.('SIGNED_IN', session), 0);
        return { data: { session }, error: null };
      },
    },
  };
}
