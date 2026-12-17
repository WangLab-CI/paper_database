// Weekly digest, synced from the WangLab-CI/preprint-digest GitHub Action.
// Saved fields act as alerts: each paper shows which fields' keywords it matches.
import { sb, check, fetchAll } from '../db.js';
import { esc, toast, fail, fmtDate } from '../util.js';
import { keywordMatcher } from '../analysis.js';
import { lookup } from '../metadata.js';
import { findOrCreatePaper } from './addbylink.js';

const SEEN = 'portal:digestSeen';
const getSeen = () => { try { return localStorage.getItem(SEEN) || ''; } catch { return ''; } };
const setSeen = (t) => { try { localStorage.setItem(SEEN, t); } catch { /* private mode */ } };

// Which saved fields (by keywords) does a digest item fall into?
export function fieldMatches(item, fields) {
  const p = { title: item.title, abstract: item.abstract, tags: item.topics || [] };
  return fields.filter((f) => f.keywords && keywordMatcher(f.keywords)?.(p));
}

export async function digestView(root, { params }) {
  const digests = check(await sb.from('digests').select('*').order('window_end', { ascending: false }).limit(52));
  if (!digests.length) {
    root.innerHTML = `<div class="card"><h1>Weekly digest</h1><p>No digests have been copied to the portal yet.</p>
      <p class="muted small">The weekly digest (repository <code>WangLab-CI/preprint-digest</code>) copies each week's ranked papers here once its
      <code>SUPABASE_SERVICE_KEY</code> secret is set. Past weeks can be loaded with its “Copy past digests to the lab portal” workflow.</p></div>`;
    return;
  }
  const d = digests.find((x) => x.id === params.d) || digests[0];
  const [items, lib, fields] = await Promise.all([
    fetchAll('digest_items', '*', (q) => q.eq('digest_id', d.id).order('rank')),
    fetchAll('papers', 'id,doi,pmid,title'),
    sb.from('fields').select('id,name,keywords').order('name').then(check).catch(() => []),
  ]);
  const byDoi = new Map(lib.filter((p) => p.doi).map((p) => [p.doi, p.id]));
  const byPmid = new Map(lib.filter((p) => p.pmid).map((p) => [String(p.pmid), p.id]));
  const byTitle = new Map(lib.map((p) => [String(p.title).toLowerCase().replace(/[^a-z0-9]/g, ''), p.id]));
  const inLib = (it) => (it.doi && byDoi.get(it.doi)) || (it.pmid && byPmid.get(String(it.pmid))) || byTitle.get(String(it.title).toLowerCase().replace(/[^a-z0-9]/g, ''));
  const lastSeen = getSeen();
  const isLatest = d.id === digests[0].id;
  for (const it of items) it.fields = fieldMatches(it, fields);

  const f = { topic: params.topic || '', field: params.field || '', kind: params.kind || '', q: params.q || '', min: +(params.min || 0) };
  const topics = [...new Set(items.flatMap((it) => it.topics || []))].sort();
  const shown = items.filter((it) => (!f.topic || (it.topics || []).includes(f.topic))
    && (!f.field || (f.field === 'any' ? it.fields.length : it.fields.some((x) => x.id === f.field)))
    && (!f.kind || (f.kind === 'preprint' ? it.is_preprint : !it.is_preprint))
    && (!f.min || (it.final_score || 0) >= f.min)
    && (!f.q || `${it.title} ${it.abstract} ${it.authors}`.toLowerCase().includes(f.q.toLowerCase())));
  const st = d.stats || {};
  const qs = (o) => '#/digest?' + new URLSearchParams(Object.entries({ d: d.id, ...f, ...o }).filter(([, v]) => v !== '' && v !== 0 && v != null)).toString();

  root.innerHTML = `
    <div class="page-head"><h1>Weekly digest</h1>
      <select id="dg-week">${digests.map((x) => `<option value="${x.id}" ${x.id === d.id ? 'selected' : ''}>${fmtDate(x.window_start)} – ${fmtDate(x.window_end)}</option>`).join('')}</select></div>
    <p class="muted small">${esc(d.title)} · ${items.length} papers ranked by Claude from the abstract (relevance to the lab's interests, significance, standing of the group)
      ${st.scanned ? ` · ${st.scanned.toLocaleString()} papers scanned` : ''}${d.issue_url ? ` · <a target="_blank" rel="noopener" href="${esc(d.issue_url)}">GitHub issue ↗</a>` : ''}.
      Summaries are machine-written from abstracts: check the paper before relying on them.
      Field badges mark papers matching a saved field's keywords (<a href="#/analyze">Analyze</a>).</p>
    <form id="dg-filter" class="viz-controls">
      <label>Topic<select name="topic"><option value="">All</option>${topics.map((t) => `<option ${t === f.topic ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <label>Saved field<select name="field"><option value="">Any paper</option><option value="any" ${f.field === 'any' ? 'selected' : ''}>In any of my fields</option>
        ${fields.map((x) => `<option value="${x.id}" ${x.id === f.field ? 'selected' : ''}>${esc(x.name)} (${items.filter((it) => it.fields.some((y) => y.id === x.id)).length})</option>`).join('')}</select></label>
      <label>Type<select name="kind"><option value="">All</option><option value="preprint" ${f.kind === 'preprint' ? 'selected' : ''}>Preprints</option><option value="journal" ${f.kind === 'journal' ? 'selected' : ''}>Journal papers</option></select></label>
      <label>Min. score<select name="min">${[0, 5, 6, 7, 8].map((n) => `<option value="${n}" ${n === f.min ? 'selected' : ''}>${n || 'Any'}</option>`).join('')}</select></label>
      <label>Search<input name="q" value="${esc(f.q)}" placeholder="title, abstract, author"></label>
    </form>
    <p class="small"><b>${shown.length}</b> of ${items.length} papers${isLatest && lastSeen ? ` · ${items.filter((it) => it.created_at > lastSeen).length} new since your last visit` : ''}</p>
    <ol class="digest-list">${shown.map((it) => {
      const lid = inLib(it);
      return `<li data-id="${it.id}">
        <div class="dg-rank">${it.rank}</div>
        <div class="dg-body">
          <div class="row between wrap"><div>
            ${isLatest && lastSeen && it.created_at > lastSeen ? '<span class="pill new">new</span> ' : ''}
            <a class="dg-title" target="_blank" rel="noopener" href="${esc(it.url || (it.doi ? 'https://doi.org/' + it.doi : '#'))}">${esc(it.title)}</a></div>
            <div class="dg-score" title="relevance ${it.relevance} · significance ${it.significance} · group standing ${it.group_standing}">${(it.final_score ?? 0).toFixed(1)}</div></div>
          <div class="meta">${esc(shortAuthors(it.authors))} · <i>${esc(it.venue || it.source || '')}</i> · ${fmtDate(it.pub_date)}${it.is_preprint ? ' · <b>preprint</b>' : ''}
            · relevance ${it.relevance ?? '–'} / significance ${it.significance ?? '–'} / group ${it.group_standing ?? '–'}</div>
          <div class="dg-badges">${(it.topics || []).filter((t) => t !== 'other').map((t) => `<a class="tag" href="${qs({ topic: t })}">${esc(t)}</a>`).join(' ')}
            ${it.watched_authors?.length ? `<span class="pill ex" title="Watched author">★ ${esc(it.watched_authors.join(', '))}</span>` : ''}
            ${it.fields.map((x) => `<a class="pill new" href="${qs({ field: x.id })}" title="Matches the keywords of this saved field">${esc(x.name)}</a>`).join(' ')}</div>
          ${it.summary ? `<p class="dg-summary">${esc(it.summary)}</p>` : ''}
          ${it.why_relevant ? `<p class="small"><b>Why it matters to us:</b> ${esc(it.why_relevant)}</p>` : ''}
          <div class="row wrap">
            ${lid ? `<a class="button small" href="#/paper/${lid}">In library →</a>` : (it.doi || it.pmid) ? '<button class="small dg-add">Add to library</button>' : ''}
            ${it.abstract ? `<details><summary class="small">Abstract</summary><p class="small">${esc(it.abstract)}</p></details>` : ''}
          </div>
        </div></li>`;
    }).join('') || '<li class="muted">No papers match these filters.</li>'}</ol>`;

  if (isLatest) setSeen(new Date().toISOString());
  root.querySelector('#dg-week').onchange = (e) => { location.hash = `#/digest?d=${e.target.value}`; };
  const form = root.querySelector('#dg-filter');
  form.onsubmit = (e) => { e.preventDefault(); };
  const apply = () => { const v = Object.fromEntries(new FormData(form)); location.hash = qs({ ...v, min: +v.min || 0 }); };
  form.querySelectorAll('select').forEach((s) => (s.onchange = apply));
  form.q.onchange = apply;
  root.querySelectorAll('.dg-add').forEach((b) => (b.onclick = async () => {
    const it = items.find((x) => x.id === b.closest('li').dataset.id);
    b.disabled = true; b.textContent = 'Adding…';
    try {
      let rec;
      try { rec = await lookup(it.doi || `PMID:${it.pmid}`); }
      catch { rec = { title: it.title, doi: it.doi, pmid: it.pmid, journal: it.venue, year: it.pub_date ? +it.pub_date.slice(0, 4) : null, abstract: it.abstract, url: it.url,
        authors: (it.authors || '').split(', ').map((n) => { const p = n.trim().split(/\s+/); return p.length > 1 ? `${p.pop()}, ${p.join(' ')}` : n; }).join('; ') }; }
      const paper = await findOrCreatePaper({ ...rec, abstract: rec.abstract || it.abstract }, ['digest']);
      b.outerHTML = `<a class="button small" href="#/paper/${paper.id}">${paper.existed ? 'In library' : '✓ Added'} →</a>`;
      toast(paper.existed ? 'Already in the library' : 'Added to the library (tagged “digest”)', 'ok');
    } catch (err) { fail(err, 'Add'); b.disabled = false; b.textContent = 'Add to library'; }
  }));
}

const shortAuthors = (s) => { const a = String(s || '').split(', ').filter(Boolean); return a.length > 4 ? `${a.slice(0, 3).join(', ')} … ${a.at(-1)}` : a.join(', '); };

// Home card: this week's top papers and field alerts
export async function digestSummary(n = 5) {
  const [d] = check(await sb.from('digests').select('id,window_start,window_end').order('window_end', { ascending: false }).limit(1));
  if (!d) return null;
  const [items, fields] = await Promise.all([
    check(await sb.from('digest_items').select('id,rank,title,url,doi,final_score,topics,abstract,created_at,is_preprint').eq('digest_id', d.id).order('rank').limit(100)),
    sb.from('fields').select('id,name,keywords').then(check).catch(() => []),
  ]);
  const alerts = fields.map((f) => ({ f, n: items.filter((it) => fieldMatches(it, [f]).length).length })).filter((x) => x.n);
  return { d, top: items.slice(0, n), total: items.length, alerts, newCount: getSeen() ? items.filter((it) => it.created_at > getSeen()).length : items.length };
}
