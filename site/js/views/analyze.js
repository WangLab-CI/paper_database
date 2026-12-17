// Analyze: choose a set of papers (keywords, tags, projects, hand-picked, or a
// suggested field), then analyse it for enabling technologies, open questions and
// milestones. Results can be pinned into a saved field and curated by the lab.
import { sb, state, check, fetchAll, allTags, personName } from '../db.js';
import { esc, md, toast, fail, authorsShort, fmtDate } from '../util.js';
import { modal, confirmDialog, tagInputHtml, readTags, formData } from '../ui.js';
import { paperPicker } from './papers.js';
import { selectPapers, findTechnologies, extractOpenQuestions, groupQuestions, milestones, suggestFields } from '../analysis.js';
import { findPlatforms, comparePlatforms, fieldTermsToQuery, platformMix, PLATFORMS } from '../platforms.js';
import { epmcUrl } from '../products-lib.js';
import { authorStats, whiteSpace, findAbbreviations, entrezQuery, trialsQuery, trialSummary } from '../fieldtools.js';
import { labelsOf } from '../insights-data.js';
import { shortOa } from '../links.js';
import { minedAccessions, accessionLink } from '../idresolve.js';
import { fetchBaseline, baselineFilter, libraryIndex, compareShares } from '../baseline.js';
import { lookup } from '../metadata.js';
import { findOrCreatePaper } from './addbylink.js';

const TABS = [
  ['Learn the field', [['papers', 'Papers'], ['tech', 'Enabling technologies'], ['questions', 'Open questions'], ['milestones', 'Milestones'], ['people', 'People & labs'], ['glossary', 'Glossary']]],
  ['Find directions', [['whitespace', 'White space'], ['datasets', 'Datasets'], ['clinical', 'Clinical'], ['curated', 'Curated']]],
];
const OA = 'https://api.openalex.org/works';
const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const STATUS = [['open', 'Open'], ['partly_answered', 'Partly answered'], ['resolved', 'Resolved'], ['not_applicable', 'Not applicable']];
const EMPTY = { name: '', description: '', keywords: '', tags: [], project_ids: [], paper_ids: [], excluded_ids: [], year_from: null, year_to: null };

let data = null;          // library data, loaded once per visit
let crit = { ...EMPTY };  // current selection (unsaved edits included)
let field = null;         // saved field being edited, if any
let baseline = null;      // literature baseline sample: { key, papers, total, filter, mode, size, from }

export async function analyzeView(root, { params }) {
  const [papers, projectLinks, projects, products, links, fields, tags] = await Promise.all([
    fetchAll('papers', 'id,title,authors,year,journal,abstract,tags,doi,pmid,pmcid,epmc_id,openalex_id,refs,cited_by_count,oa_meta'),
    fetchAll('project_papers', 'project_id,paper_id'),
    sb.from('projects').select('id,title,status').order('title').then(check),
    sb.from('products').select('name,vendor,aliases,category').then(check).catch(() => []),
    fetchAll('paper_links', 'source_id,target_id,kind,score').catch(() => []),
    sb.from('fields').select('*').order('name').then(check),
    allTags(),
  ]);
  data = { papers, projectLinks, projects, products, links, fields, tags: tags.map((t) => t.tag), byId: new Map(papers.map((p) => [p.id, p])) };
  field = params.field ? fields.find((f) => f.id === params.field) || null : null;
  crit = field ? { ...EMPTY, ...field } : params.field === 'new' || !crit ? { ...EMPTY } : crit;
  renderPage(root, params.tab || 'papers');
}

function renderPage(root, tab) {
  const set = selectPapers(data.papers, crit, data.projectLinks);
  const suggestions = suggestFields(data.papers, data.links);
  root.innerHTML = `
    <div class="page-head"><h1>Analyze a field</h1>
      <div class="row">
        <select id="fld-pick"><option value="">Saved fields…</option>
          ${data.fields.map((f) => `<option value="${f.id}" ${field?.id === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
        <a class="button" href="#/analyze?field=new">New</a>
      </div></div>
    <p class="muted small">Choose papers by keywords, tags, projects or by hand (any combination; a paper in any of them is included), or start from a field
      suggested by your library. The analyses are rule-based and every result links to the paper and sentence it came from. Save the selection as a field
      to pin results and track them with the lab.</p>
    <div class="analyze-wrap">
      <aside class="card analyze-side">
        ${field ? `<h2>${esc(field.name)}</h2>${field.description ? `<div class="md small">${md(field.description)}</div>` : ''}
          <p class="meta">Saved by ${esc(personName(field.created_by))} · updated ${fmtDate(field.updated_at)}</p>
          ${field.keywords ? `<p class="small"><a href="#/digest?field=${field.id}">New papers in the weekly digest for this field →</a><br>
            <a href="#/trends?field=${field.id}&q=${encodeURIComponent(field.keywords)}">Trends of this field in all published literature →</a></p>` : ''}` : '<h2>Selection</h2>'}
        <details class="sugg-box" ${field || crit.keywords || crit.tags.length || crit.project_ids.length || crit.paper_ids.length ? '' : 'open'}>
          <summary><b>Suggested fields</b> <small class="muted">from your library (${suggestions.length})</small></summary>
        <p class="muted small">${suggestions[0]?.method === 'network'
          ? 'Groups of papers that cite each other, share references or use similar wording (community detection on the links from Import → Link papers). Named by their most over-represented topics and keywords.'
          : 'Grouped by OpenAlex primary topic. Run Import → Link papers automatically for groups based on citations.'}</p>
        <div class="sugg-fields">${suggestions.map((g, i) => `
          <button type="button" class="sugg-field" data-i="${i}" title="${esc(g.terms.map((t) => t.label).join(' · '))}">
            <b>${esc(g.name)}</b><span class="muted small">${g.size} papers${g.years ? ` · ${g.years[0]}–${g.years[1]}` : ''}</span>
            <span class="small">${esc(g.terms.slice(1, 4).map((t) => t.label).join(' · '))}</span></button>`).join('') || '<p class="muted small">Not enough papers yet.</p>'}</div>
        </details>
        <form id="crit">
          <label>Keywords <small class="muted">comma = or; words in a term must all appear; "quoted phrase"</small>
            <textarea name="keywords" rows="2" placeholder='telomere crisis, "alternative lengthening", ALT glioma'>${esc(crit.keywords || '')}</textarea></label>
          <label>Tags ${tagInputHtml('tags', crit.tags, data.tags)}</label>
          <label>Papers linked to projects<select name="project_ids" multiple size="${Math.min(6, Math.max(3, data.projects.length))}">
            ${data.projects.map((p) => `<option value="${p.id}" ${crit.project_ids.includes(p.id) ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</select></label>
          <div class="yr"><label>From year<input name="year_from" type="number" value="${crit.year_from || ''}"></label>
            <label>To year<input name="year_to" type="number" value="${crit.year_to || ''}"></label></div>
          <p class="small"><b>${crit.paper_ids.length}</b> added by hand · <b>${crit.excluded_ids.length}</b> excluded
            <button type="button" class="small" id="add-papers">+ Add papers</button>
            ${crit.excluded_ids.length ? '<button type="button" class="small ghost" id="restore">Restore excluded</button>' : ''}</p>
          <div class="row wrap">
            <button class="primary">Apply</button>
            <button type="button" id="save">${field ? 'Save changes' : 'Save as field…'}</button>
            ${field ? '<button type="button" class="ghost" id="saveas">Save as new…</button><button type="button" class="ghost danger" id="del">Delete</button>' : ''}
          </div>
        </form>
      </aside>
      <section class="card analyze-main">
        <div class="row between wrap"><h2>${set.length} papers selected</h2>
          ${set.length ? `<span class="muted small">${yearSpan(set)} · ${set.filter((p) => p.oa_meta).length} with OpenAlex data</span>` : ''}</div>
        ${TABS.map(([group, tabs]) => `<nav class="tabs flat grouped"><span class="tab-group">${group}</span>${tabs.filter(([k]) => k !== 'curated' || field)
          .map(([k, l]) => `<a href="#" data-tab="${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}</nav>`).join('')}
        ${set.length ? baselineBar(set) : ''}
        <div id="atab"></div>
      </section>
    </div>`;

  const go = (t) => renderPage(root, t);
  root.querySelectorAll('[data-tab]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); go(a.dataset.tab); }));
  root.querySelector('#fld-pick').onchange = (e) => { location.hash = e.target.value ? `#/analyze?field=${e.target.value}` : '#/analyze?field=new'; };
  const form = root.querySelector('#crit');
  const readForm = () => {
    const d = formData(form);
    crit = { ...crit, keywords: d.keywords.trim(), tags: readTags(form), project_ids: [...form.elements.project_ids.selectedOptions].map((o) => o.value),
      year_from: d.year_from ? +d.year_from : null, year_to: d.year_to ? +d.year_to : null };
  };
  form.onsubmit = (e) => { e.preventDefault(); readForm(); go(tab); };
  root.querySelector('#add-papers').onclick = () => { readForm(); paperPicker((id) => { crit.paper_ids = [...new Set([...crit.paper_ids, id])]; crit.excluded_ids = crit.excluded_ids.filter((x) => x !== id); go(tab); }, new Set(set.map((p) => p.id))); };
  root.querySelector('#restore')?.addEventListener('click', () => { readForm(); crit.excluded_ids = []; go(tab); });
  root.querySelectorAll('.sugg-field').forEach((b) => (b.onclick = () => {
    const g = suggestions[+b.dataset.i];
    crit = { ...EMPTY, paper_ids: g.paperIds, name: g.name, description: `Suggested from the library: ${g.terms.map((t) => t.label).join(' · ')}` };
    field = null;
    history.replaceState(null, '', '#/analyze');
    go(tab);
    toast(`Selected ${g.size} papers in “${g.name}”. Save it as a field to keep it.`);
  }));
  root.querySelector('#save').onclick = () => { readForm(); field ? saveField(root, tab, false) : saveField(root, tab, true); };
  root.querySelector('#saveas')?.addEventListener('click', () => { readForm(); saveField(root, tab, true); });
  root.querySelector('#del')?.addEventListener('click', async () => {
    if (!(await confirmDialog(`Delete the field “${field.name}” and its curated items? Papers are not affected.`))) return;
    try { check(await sb.from('fields').delete().eq('id', field.id)); location.hash = '#/analyze?field=new'; } catch (err) { fail(err); }
  });

  const el = root.querySelector('#atab');
  if (!set.length) { el.innerHTML = '<p class="muted">Choose papers on the left, or click a suggested field.</p>'; return; }
  bindBaselineBar(root, set, tab);
  const tech = findTechnologies(set);
  if (tab === 'papers') papersTab(el, set, root, tab);
  else if (tab === 'tech') techTab(el, set, tech);
  else if (tab === 'questions') questionsTab(el, set);
  else if (tab === 'milestones') milestonesTab(el, set, tech);
  else if (tab === 'curated') curatedTab(el, root);
  else if (tab === 'people') peopleTab(el, set);
  else if (tab === 'glossary') glossaryTab(el, set, tech);
  else if (tab === 'whitespace') whitespaceTab(el, set, tech);
  else if (tab === 'datasets') datasetsTab(el, set);
  else if (tab === 'clinical') clinicalTab(el, set);
}

const yearSpan = (set) => { const ys = set.map((p) => p.oa_meta?.year ?? p.year).filter(Boolean); return ys.length ? `${Math.min(...ys)}–${Math.max(...ys)}` : 'no years'; };
const plink = (p) => `<a href="#/paper/${p.id}">${esc(p.title)}</a>`;
const pmeta = (p) => `${esc(authorsShort(p.authors))} ${p.oa_meta?.year ?? p.year ?? ''}${p.journal ? ' · <i>' + esc(p.journal) + '</i>' : ''}`;

async function saveField(root, tab, asNew) {
  const m = modal(asNew ? 'Save as field' : 'Save field', `<form>
    <label>Name<input name="name" required value="${esc(asNew && field ? '' : crit.name || field?.name || '')}" placeholder="e.g. Telomere maintenance in cancer"></label>
    <label>Description <small class="muted">scope, inclusion criteria (Markdown)</small><textarea name="description" rows="3">${esc(crit.description || field?.description || '')}</textarea></label>
    <div class="row end"><button class="primary">Save</button></div></form>`);
  m.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    const row = { name: d.name.trim(), description: d.description, keywords: crit.keywords || null, tags: crit.tags, project_ids: crit.project_ids,
      paper_ids: crit.paper_ids, excluded_ids: crit.excluded_ids, year_from: crit.year_from, year_to: crit.year_to };
    try {
      const saved = asNew || !field ? check(await sb.from('fields').insert(row).select('*').single())
        : check(await sb.from('fields').update(row).eq('id', field.id).select('*').single());
      m.close(); toast('Field saved', 'ok');
      if (location.hash === `#/analyze?field=${saved.id}`) analyzeView(root, { params: { field: saved.id, tab } });
      else location.hash = `#/analyze?field=${saved.id}`;
    } catch (err) { fail(err, 'Save'); }
  };
}

// Pin an analysis result into the saved field's curated list.
async function pin(kind, text, paperId) {
  if (!field) { toast('Save the selection as a field first (left panel) to pin results.', 'error', 6000); return false; }
  try {
    check(await sb.from('field_items').insert({ field_id: field.id, kind, text, paper_id: paperId || null, status: kind === 'question' ? 'open' : 'not_applicable' }));
    toast('Pinned to the field (Curated tab)', 'ok');
    return true;
  } catch (err) { fail(err, 'Pin'); return false; }
}
const bindPins = (el, items) => el.querySelectorAll('[data-pin]').forEach((b) => (b.onclick = async () => {
  const it = items[+b.dataset.pin];
  if (await pin(it.kind, it.text, it.paperId)) { b.textContent = '✓ pinned'; b.disabled = true; }
}));

// ------------------------------------------------------------------ papers
function papersTab(el, set, root, tab) {
  const b = currentBase();
  const bias = b ? biasOverview(set, b) : null;
  const topics = new Map();
  for (const p of set) { const t = p.oa_meta?.topics?.[0]?.name; if (t) topics.set(t, (topics.get(t) || 0) + 1); }
  const sorted = [...set].sort((a, b) => (b.oa_meta?.year ?? b.year ?? 0) - (a.oa_meta?.year ?? a.year ?? 0));
  el.innerHTML = `
    ${bias ? bias.html : ''}
    ${yearBars(set)}
    ${topics.size ? `<p class="small"><b>Main OpenAlex topics:</b> ${[...topics].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t, n]) => `${esc(t)} (${n})`).join(' · ')}</p>` : ''}
    <ul class="list">${sorted.slice(0, 300).map((p) => `<li class="row between"><div>${plink(p)}<div class="meta">${pmeta(p)}</div></div>
      <button class="ghost small" data-ex="${p.id}" title="Exclude from this selection">✕</button></li>`).join('')}</ul>
    ${sorted.length > 300 ? `<p class="muted small">…and ${sorted.length - 300} more</p>` : ''}`;
  bias?.bind(el);
  el.querySelectorAll('[data-ex]').forEach((b) => (b.onclick = () => {
    crit.excluded_ids = [...new Set([...crit.excluded_ids, b.dataset.ex])];
    crit.paper_ids = crit.paper_ids.filter((x) => x !== b.dataset.ex);
    renderPage(root, tab);
  }));
}

function yearBars(set) {
  const ys = set.map((p) => p.oa_meta?.year ?? p.year).filter(Boolean);
  if (!ys.length) return '';
  const y0 = Math.min(...ys), y1 = Math.max(...ys), years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i);
  const c = years.map((y) => ys.filter((x) => x === y).length), max = Math.max(...c);
  const W = Math.min(760, 40 + years.length * 22), H = 90, bw = (W - 30) / years.length;
  return `<div class="hm-wrap"><svg class="barchart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Papers per year">
    ${c.map((n, i) => { const h = n ? Math.max(2, (n / max) * (H - 24)) : 0; return `<rect class="bar" x="${20 + i * bw + 1}" y="${H - 16 - h}" width="${bw - 2}" height="${h}" rx="2"><title>${years[i]}: ${n} papers</title></rect>`; }).join('')}
    ${years.map((y, i) => (i % Math.ceil(years.length / 10) ? '' : `<text class="ax" x="${20 + i * bw + bw / 2}" y="${H - 3}" text-anchor="middle">${y}</text>`)).join('')}
    <text class="ax" x="2" y="12">${max}</text></svg></div>`;
}

// ------------------------------------------------------------------ technologies
function techTab(el, set, tech, view = el.dataset.view || 'classes') {
  el.dataset.view = view;
  const platforms = findPlatforms(set, data.products);
  el.innerHTML = `
    <nav class="subtabs">${[['classes', 'Technology classes'], ['platforms', 'Platforms & products'], ['fields', 'Across fields (literature)']]
      .map(([k, l]) => `<a href="#" data-view="${k}" class="${k === view ? 'active' : ''}">${l}</a>`).join('')}</nav>
    <div id="tview"></div>`;
  el.querySelectorAll('[data-view]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); techTab(el, set, tech, a.dataset.view); }));
  const box = el.querySelector('#tview');
  if (view === 'classes') techClasses(box, set, tech, platforms);
  else if (view === 'platforms') techPlatforms(box, set, platforms);
  else techAcrossFields(box, platforms);
}

function techClasses(el, set, tech, platforms) {
  const b = currentBase();
  const cmp = b ? new Map(compareShares(tech.map((t) => ({ name: t.name, n: t.n })), findTechnologies(b.papers).map((t) => ({ name: t.name, n: t.n })),
    set.length, b.papers.length).map((r) => [r.name, r])) : null;
  const missingInLib = cmp ? [...cmp.values()].filter((r) => r.flag === 'missing from library' && r.nBase >= 3) : [];
  const ys = set.map((p) => p.oa_meta?.year ?? p.year).filter(Boolean);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const cats = [...new Set(tech.map((t) => t.category))];
  const strip = (t) => {
    const n = y1 - y0 + 1, w = Math.max(3, Math.min(10, Math.floor(160 / n)));
    const mx = Math.max(...Object.values(t.byYear));
    return `<svg width="${n * w}" height="12" class="strip">${Array.from({ length: n }, (_, i) => { const v = t.byYear[y0 + i] || 0; const s = v ? Math.min(7, 1 + Math.floor((v / mx) * 6.99)) : 0;
      return `<rect class="hm-cell s${s}" x="${i * w}" y="0" width="${w - 1}" height="12"><title>${y0 + i}: ${v}</title></rect>`; }).join('')}</svg>`;
  };
  const mix = (t) => {
    const ps = platforms.filter((p) => p.cls === t.name);
    if (!ps.length) return '';
    const unnamed = t.n - new Set(ps.flatMap((p) => p.papers.map((h) => h.id))).size;
    return `<div class="pmix"><b class="small">Platforms used</b>${ps.map((p) => `<div class="pm-row"><span>${esc(p.name)} <span class="muted">${esc(p.vendor)}</span></span>
      <span class="nbar"><span style="width:${Math.round((p.n / t.n) * 100)}%"></span></span> <span class="small">${p.n} (${Math.round((p.n / t.n) * 100)}%)</span></div>`).join('')}
      ${unnamed > 0 ? `<div class="small muted">${unnamed} paper${unnamed > 1 ? 's' : ''} do not name a platform.</div>` : ''}</div>`;
  };
  const items = [];
  el.innerHTML = `
    <p class="muted small">Broad technique classes named in titles and abstracts (curated list of ~45). Counts are papers mentioning the technique, which includes papers
      that only discuss it. Click a class for the <b>specific platforms</b> it is done with and the sentence that mentions it. The coloured strip shows papers per year, ${y0}–${y1}.</p>
    <div class="row wrap small">Category: <a href="#" class="tag active" data-cat="">All</a>${cats.map((c) => `<a href="#" class="tag" data-cat="${esc(c)}">${esc(c)}</a>`).join('')}</div>
    ${tech.length ? `<table class="tbl tech-tbl"><thead><tr><th>Technology class</th><th>Category</th><th>Papers</th><th>First used</th><th>${y0}–${y1}</th>${cmp ? '<th>Literature</th>' : ''}<th></th></tr></thead><tbody>
      ${tech.map((t, i) => { items.push({ kind: 'technology', text: `${t.name}: used in ${t.n} papers (${t.firstYear}–${t.lastYear})` });
        const np = platforms.filter((p) => p.cls === t.name).length;
        return `<tr class="tech-row" data-i="${i}" data-cat="${esc(t.category)}"><td><b>${esc(t.name)}</b>${np ? ` <span class="pill ex">${np} platform${np > 1 ? 's' : ''}</span>` : ''}</td><td class="small muted">${esc(t.category)}</td>
          <td><span class="nbar"><span style="width:${Math.round(t.share * 100)}%"></span></span> ${t.n} <span class="muted small">(${Math.round(t.share * 100)}%)</span></td>
          <td>${t.firstYear || ''}</td><td>${strip(t)}</td>${cmp ? `<td>${pct(cmp.get(t.name).shareBase)} ${flagPill(cmp.get(t.name).flag)}</td>` : ''}<td><button class="small ghost" data-pin="${i}">Pin</button></td></tr>
          <tr class="tech-detail" data-for="${i}" hidden><td colspan="${cmp ? 7 : 6}">${mix(t)}<ul class="small">${t.papers.slice(0, 25).map((h) => {
            const p = data.byId.get(h.id); return `<li>${plink(p)} <span class="muted">${h.year || ''}</span><br><span class="muted">“${esc(h.snippet)}”</span></li>`; }).join('')}</ul>
            ${t.papers.length > 25 ? `<p class="muted small">…and ${t.papers.length - 25} more</p>` : ''}</td></tr>`; }).join('')}
    </tbody></table>` : '<p class="muted">No known technologies mentioned in these titles/abstracts.</p>'}
    ${missingInLib.length ? `<p class="small"><b>Used in the literature sample but not in your papers:</b> ${missingInLib.map((r) => `${esc(r.name)} (${pct(r.shareBase)})`).join(' · ')}</p>` : ''}
    ${cmp ? '<p class="muted small">Literature = share of the baseline sample mentioning the technique. Over- or under-represented = at least twice or half the literature share.</p>' : ''}`;
  el.querySelectorAll('.tech-row').forEach((r) => (r.onclick = (e) => {
    if (e.target.closest('button')) return;
    const d = el.querySelector(`.tech-detail[data-for="${r.dataset.i}"]`); d.hidden = !d.hidden;
  }));
  el.querySelectorAll('a[data-cat]').forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    el.querySelectorAll('a[data-cat]').forEach((x) => x.classList.toggle('active', x === a));
    el.querySelectorAll('.tech-row').forEach((r) => { r.hidden = !!a.dataset.cat && r.dataset.cat !== a.dataset.cat; });
    el.querySelectorAll('.tech-detail').forEach((d) => { d.hidden = true; });
  }));
  bindPins(el, items);
}

// Platforms in this set vs a comparison set from the library
function techPlatforms(el, set, platforms, cmpKey = el.dataset.cmp || (currentBase() ? 'base' : 'rest')) {
  el.dataset.cmp = cmpKey;
  const setIds = new Set(set.map((p) => p.id));
  const suggestions = suggestFields(data.papers, data.links);
  const options = [...(currentBase() ? [['base', 'Literature baseline (OpenAlex sample)']] : []), ['rest', 'Rest of the library'],
    ...data.fields.filter((f) => f.id !== field?.id).map((f) => [`field:${f.id}`, `Field: ${f.name}`]),
    ...suggestions.map((g, i) => [`sugg:${i}`, `Suggested: ${g.name}`])];
  let other;
  if (cmpKey === 'base' && currentBase()) other = currentBase().papers;
  else if (cmpKey === 'rest' || cmpKey === 'base') other = data.papers.filter((p) => !setIds.has(p.id));
  else if (cmpKey.startsWith('field:')) { const f = data.fields.find((x) => `field:${x.id}` === cmpKey); other = f ? selectPapers(data.papers, { ...EMPTY, ...f }, data.projectLinks) : []; }
  else { const g = suggestions[+cmpKey.split(':')[1]]; const ids = new Set(g?.paperIds || []); other = data.papers.filter((p) => ids.has(p.id)); }
  const rows = comparePlatforms(platforms, findPlatforms(other, data.products), set.length, other.length);
  const classes = [...new Set(rows.map((r) => r.cls))];
  const pct = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
  const items = [];
  el.innerHTML = `
    <p class="muted small">Specific instruments, assays and kits named in titles and abstracts (catalogue of ${PLATFORMS.length}, plus the products tracked under Tech).
      Share = papers naming the platform ÷ papers in the set. Comparing shares shows which platforms this field chooses more, or less, than the comparison set.
      With few papers, treat differences as leads to check, not estimates.</p>
    <label class="row small">Compare with <select id="cmp">${options.map(([v, l]) => `<option value="${esc(v)}" ${v === cmpKey ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <span class="muted">(${other.length} papers)</span></label>
    ${rows.length ? classes.map((c) => `<h3>${esc(c)}</h3><table class="tbl plat-tbl"><thead><tr><th>Platform</th><th>Vendor</th><th>This set (${set.length})</th><th>Comparison (${other.length})</th><th></th><th></th></tr></thead><tbody>
      ${rows.filter((r) => r.cls === c).map((r) => { const i = items.push({ kind: 'technology', text: `${r.name} (${r.vendor}): ${r.n} of ${set.length} papers in this field` }) - 1;
        const diff = r.only === 'set' ? '<span class="pill new">only here</span>' : r.only === 'other' ? '<span class="pill rep">not used here</span>'
          : r.ratio >= 1.5 ? `<span class="pill new">${r.ratio.toFixed(1)}× more here</span>` : r.ratio <= 0.67 ? `<span class="pill rep">${(1 / r.ratio).toFixed(1)}× less here</span>` : '<span class="muted small">similar</span>';
        return `<tr><td><b>${esc(r.name)}</b></td><td class="small muted">${esc(r.vendor)}</td>
          <td><span class="nbar"><span style="width:${Math.round(r.share * 100)}%"></span></span> ${r.n} <span class="muted small">(${pct(r.share)})</span></td>
          <td><span class="nbar alt"><span style="width:${Math.round(r.shareOther * 100)}%"></span></span> ${r.nOther} <span class="muted small">(${pct(r.shareOther)})</span></td>
          <td>${diff}</td><td>${r.n ? `<button class="small ghost" data-pin="${i}">Pin</button>` : ''}</td></tr>`; }).join('')}</tbody></table>`).join('')
      : '<p class="muted">No specific platforms are named in these papers or the comparison set.</p>'}`;
  el.querySelector('#cmp').onchange = (e) => techPlatforms(el, set, platforms, e.target.value);
  bindPins(el, items);
}

// Whole-literature comparison: platform mix within a class, per field, from Europe PMC counts.
function techAcrossFields(el, platforms) {
  const classes = [...new Set([...PLATFORMS.map((p) => p.cls), ...data.products.map((p) => p.category).filter(Boolean)])];
  const used = new Map(); for (const p of platforms) used.set(p.cls, (used.get(p.cls) || 0) + p.n);
  const defCls = [...used].sort((a, b) => b[1] - a[1])[0]?.[0] || 'Spatial transcriptomics';
  const thisField = crit.keywords || field?.name || '';
  const y = new Date().getFullYear();
  el.innerHTML = `
    <p class="muted small">Which platforms different fields use for the same kind of experiment, across the whole literature rather than your library.
      For each field and platform, the portal counts Europe PMC records that mention the platform <i>and</i> match the field terms (full text for open-access papers,
      abstracts otherwise), then shows each platform's share of all platform mentions in that field, so large and small fields compare fairly.
      Counts include papers that only cite or discuss a platform.</p>
    <form id="xf" class="xf">
      <label>Technology class<select name="cls">${classes.map((c) => `<option ${c === defCls ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label>Field A <small class="muted">this field</small><input name="f1" value="${esc(thisField)}" placeholder="e.g. telomere, ALT"></label>
      <label>Field B<input name="f2" placeholder="e.g. neuroscience, brain"></label>
      <label>Field C<input name="f3" placeholder="e.g. cancer, tumour"></label>
      <label>Published since<select name="since">${[2, 3, 5, 10].map((n) => `<option value="${y - n + 1}" ${n === 5 ? 'selected' : ''}>${y - n + 1}</option>`).join('')}</select></label>
      <button class="primary">Compare</button>
    </form>
    <p class="muted small">Field terms: commas mean “or”, words within a term must all appear, quotes for exact phrases.</p>
    <div id="xf-out"></div>`;
  const form = el.querySelector('#xf');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(form);
    const out = el.querySelector('#xf-out');
    const pls = [...PLATFORMS.filter((p) => p.cls === d.cls),
      ...data.products.filter((p) => p.category === d.cls && !PLATFORMS.some((x) => x.cls === d.cls && x.name.toLowerCase().startsWith(p.name.toLowerCase())))
        .map((p) => ({ name: p.name, vendor: p.vendor || '', q: [p.name, ...(p.aliases || [])].map((a) => `"${a.replace(/"/g, '')}"`).join(' OR ') }))];
    const fields = [['All literature', ''], ...[d.f1, d.f2, d.f3].map((t) => [t.trim(), fieldTermsToQuery(t)]).filter(([t]) => t)];
    if (!pls.length) { out.innerHTML = '<p class="muted">No platforms are catalogued for this class.</p>'; return; }
    out.innerHTML = `<p class="loading">Counting ${pls.length * fields.length} combinations in Europe PMC…</p>`;
    const jobs = [];
    for (const [fname, fq] of fields) for (const pl of pls) jobs.push({ fname, pl: pl.name, q: fq ? `(${pl.q}) AND ${fq}` : `(${pl.q})` });
    try {
      const counts = {};
      for (let i = 0; i < jobs.length; i += 6) {
        await Promise.all(jobs.slice(i, i + 6).map(async (j) => {
          const r = await (await fetch(epmcUrl(j.q, { from: `${d.since}-01-01`, pageSize: 1 }))).json();
          (counts[j.fname] ||= {})[j.pl] = r.hitCount || 0;
        }));
        const pr = out.querySelector('.loading'); if (pr) pr.textContent = `Counting… ${Math.min(i + 6, jobs.length)} / ${jobs.length}`;
      }
      const mix = platformMix(counts);
      const names = fields.map(([f]) => f);
      const order = [...pls].sort((a, b) => (counts['All literature'][b.name] || 0) - (counts['All literature'][a.name] || 0));
      const step = (x) => (x <= 0 ? 0 : Math.min(7, 1 + Math.floor(x * 6.999 / 0.6)));   // 60%+ share = darkest
      out.innerHTML = `
        <div class="hm-wrap"><table class="tbl xf-tbl"><thead><tr><th>${esc(d.cls)} platform</th>${names.map((f) => `<th>${esc(f)}<br><span class="muted small">${mix[f].total.toLocaleString()} mentions</span></th>`).join('')}</tr></thead>
        <tbody>${order.map((pl) => `<tr><td><b>${esc(pl.name)}</b> <span class="muted small">${esc(pl.vendor)}</span></td>${names.map((f) => {
          const sh = mix[f].shares[pl.name] || 0, n = counts[f][pl.name] || 0;
          return `<td class="xf-cell"><span class="sw s${step(sh)}"></span> ${mix[f].total ? `${Math.round(sh * 100)}%` : '–'} <span class="muted small">(${n.toLocaleString()})</span></td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="muted small">Europe PMC records published since ${d.since}. Percentages are each platform's share of all mentions of ${esc(d.cls)} platforms within that column;
          one paper mentioning two platforms counts for both. Queries: ${fields.filter(([, q]) => q).map(([f, q]) => `<code>${esc(f)}</code> → <code>${esc(q)}</code>`).join('; ')}.</p>`;
    } catch (err) { out.innerHTML = `<p class="error">Europe PMC: ${esc(err.message)}</p>`; }
  };
}

// ------------------------------------------------------------------ open questions
function questionsTab(el, set) {
  const all = extractOpenQuestions(set);
  const withFuture = el.dataset.future === '1';
  const qs = all.filter((q) => withFuture || q.kind === 'gap');
  const groups = groupQuestions(qs);
  const items = [];
  const mark = (s, cue) => esc(s).replace(esc(cue), `<mark>${esc(cue)}</mark>`);
  el.innerHTML = `
    <p class="muted small">Sentences in abstracts where authors state a gap, e.g. “remains unclear”, “little is known”, “has not been systematically explored”.
      Similar statements are grouped. These are the authors' framing at publication time, so some may since have been answered. Pin the ones worth tracking,
      then record their status on the Curated tab.</p>
    <label class="row small"><input type="checkbox" id="q-future" ${withFuture ? 'checked' : ''}> Include “further studies are needed” statements
      (${all.filter((q) => q.kind === 'future').length})</label>
    <p class="small"><b>${qs.length}</b> statements from <b>${new Set(qs.map((q) => q.paperId)).size}</b> of ${set.length} papers, in ${groups.length} groups.
      ${set.filter((p) => !p.abstract).length ? `<span class="muted">${set.filter((p) => !p.abstract).length} papers have no abstract stored.</span>` : ''}</p>
    ${groups.map((g) => `<div class="qgroup"><h3>${g.label.length ? esc(g.label.join(' · ')) : 'Other'} <small class="muted">${g.papers} paper${g.papers > 1 ? 's' : ''}</small></h3>
      <ul class="list">${g.items.map((q) => { const i = items.push({ kind: 'question', text: q.sentence, paperId: q.paperId }) - 1; const p = data.byId.get(q.paperId);
        return `<li class="row between"><div><span class="q">${mark(q.sentence, q.cue)}</span>
          <div class="meta">${plink(p)} · ${q.year || ''}${q.kind === 'future' ? ' · <i>future work</i>' : ''}</div></div>
          <button class="small ghost" data-pin="${i}">Pin</button></li>`; }).join('')}</ul></div>`).join('') || '<p class="muted">No gap statements found in these abstracts.</p>'}`;
  el.querySelector('#q-future').onchange = (e) => { el.dataset.future = e.target.checked ? '1' : ''; questionsTab(el, set); };
  bindPins(el, items);
  const b = currentBase();
  if (b) {
    // group library and literature gap statements together; keep groups no library paper raises
    const lib = qs.map((q) => ({ ...q, src: 'lib' }));
    const lit = extractOpenQuestions(b.papers).filter((q) => withFuture || q.kind === 'gap').map((q) => ({ ...q, src: 'base' }));
    const both = groupQuestions([...lib, ...lit]);
    const notInLib = both.filter((g) => g.items.every((q) => q.src === 'base')).slice(0, 15);
    const shared = both.filter((g) => g.items.some((q) => q.src === 'base') && g.items.some((q) => q.src === 'lib')).length;
    const byId = new Map(b.papers.map((p) => [p.id, p]));
    el.insertAdjacentHTML('beforeend', `<section class="card-inset"><h3>Gaps raised in the literature sample</h3>
      <p class="small">${lit.length} gap statements in ${b.papers.length} baseline papers; ${shared} of their themes also appear in your papers.
        These themes are raised in the literature but by none of your papers, so the library may under-represent them:</p>
      ${notInLib.map((g) => `<div class="qgroup"><h4>${g.label.length ? esc(g.label.join(' · ')) : 'Other'} <small class="muted">${g.papers} paper${g.papers > 1 ? 's' : ''}</small></h4>
        <ul class="list small">${g.items.slice(0, 4).map((q) => { const p = byId.get(q.paperId); return `<li>${esc(q.sentence)}<div class="meta">${p ? blink(p) : ''} · ${q.year || ''}</div></li>`; }).join('')}</ul></div>`).join('')
        || '<p class="muted small">None: every theme in the sample is also raised in your papers.</p>'}</section>`);
  }
}

// ------------------------------------------------------------------ milestones
async function milestonesTab(el, set, tech) {
  const ms = milestones(set, { technologies: tech });
  const pinned = field ? check(await sb.from('field_items').select('*').eq('field_id', field.id).eq('kind', 'milestone')) : [];
  const KIND = { highly_cited: 'Highly cited', central: 'Central in this set', tech_first: 'First use' };
  const items = [];
  const byYear = new Map();
  for (const m of ms) (byYear.get(m.year) || byYear.set(m.year, []).get(m.year)).push(m);
  for (const p of pinned) { const pp = p.paper_id && data.byId.get(p.paper_id); const y = pp ? pp.oa_meta?.year ?? pp.year : null;
    (byYear.get(y ?? 0) || byYear.set(y ?? 0, []).get(y ?? 0)).push({ pinned: p, paperId: p.paper_id }); }
  const noCites = set.filter((p) => p.cited_by_count == null).length;
  el.innerHTML = `
    <p class="muted small">Candidate milestones, from three signals: the two most-cited papers of each year in this set (citations per year since publication,
      so old and new papers compare fairly; at least 10 citations), papers cited by 3 or more other papers in this set, and the first paper in the set using each technology.
      Citation counts come from OpenAlex${noCites ? `; ${noCites} papers have none yet (run Import → Link papers)` : ''}. Pin the ones the lab agrees on.</p>
    <ol class="timeline ms-timeline">${[...byYear].sort((a, b) => a[0] - b[0]).map(([y, evs]) => `<li><div class="ms-year">${y || 'Undated'}</div>
      ${evs.map((m) => {
        const p = data.byId.get(m.paperId);
        if (m.pinned) return `<div class="ms-ev pinned"><span class="kind">Pinned</span> ${esc(m.pinned.text)}${p ? `<div class="meta">${plink(p)}</div>` : ''}${m.pinned.note ? `<div class="small">${esc(m.pinned.note)}</div>` : ''}</div>`;
        const i = items.push({ kind: 'milestone', text: `${m.techs.length ? `First use of ${m.techs.join(', ')}: ` : ''}${p.title}`, paperId: p.id }) - 1;
        return `<div class="ms-ev">${m.kinds.map((k) => `<span class="kind k-${k}">${KIND[k]}${k === 'tech_first' ? ': ' + esc(m.techs.join(', ')) : ''}</span>`).join(' ')}
          <div>${plink(p)}</div><div class="meta">${pmeta(p)}</div><div class="small muted">${m.reasons.map(esc).join('; ')}</div>
          <button class="small ghost" data-pin="${i}">Pin</button></div>`;
      }).join('')}</li>`).join('') || '<li class="muted">No milestones found.</li>'}</ol>`;
  bindPins(el, items);
  const b = currentBase();
  if (b) {
    const inLib = libraryIndex(data.papers);
    const byId = new Map(b.papers.map((p) => [p.id, p]));
    const msB = milestones(b.papers, { technologies: findTechnologies(b.papers) }).filter((m) => !inLib(byId.get(m.paperId)) && m.kinds.some((k) => k !== 'tech_first'));
    const list = msB.map((m) => byId.get(m.paperId));
    el.insertAdjacentHTML('beforeend', `<section class="card-inset"><h3>Literature milestones not in your library <small class="muted">${msB.length}</small></h3>
      <p class="muted small">The same rules applied to the baseline sample${b.mode === 'random' ? ' (a random sample: some landmarks may not be in it; try “most cited”)' : ''}.</p>
      <ul class="list small">${msB.map((m, i) => { const p = byId.get(m.paperId); return `<li class="row between"><span><b>${m.year}</b> ${blink(p)}
        <div class="meta">${m.reasons.map(esc).join('; ')}</div></span><button class="small" data-badd="${i}">Add</button></li>`; }).join('') || '<li class="muted">None: your library has them all.</li>'}</ul></section>`);
    bindAdds(el, list);
  }
}

// ------------------------------------------------------------------ curated
async function curatedTab(el, root) {
  const rows = check(await sb.from('field_items').select('*').eq('field_id', field.id).order('created_at'));
  const groups = [['question', 'Open questions'], ['technology', 'Enabling technologies'], ['milestone', 'Milestones'], ['note', 'Notes']];
  el.innerHTML = `
    <div class="row between"><p class="muted small">What the lab has pinned for this field. Track each open question's status and add notes on new evidence.</p>
      <button class="small" id="ci-add">+ Add item</button></div>
    ${groups.map(([k, label]) => { const xs = rows.filter((r) => r.kind === k); return xs.length ? `<h3>${label} <small class="muted">${xs.length}</small></h3>
      <ul class="list">${xs.map((r) => { const p = r.paper_id && data.byId.get(r.paper_id); return `<li data-id="${r.id}">
        <div class="row between wrap"><div style="flex:1;min-width:260px">${esc(r.text)}${p ? `<div class="meta">${plink(p)} · ${pmeta(p)}</div>` : ''}
          ${r.note ? `<div class="small md">${md(r.note)}</div>` : ''}<div class="meta">added by ${esc(personName(r.created_by))}, ${fmtDate(r.created_at)}</div></div>
        <div class="row">${k === 'question' ? `<select class="ci-status">${STATUS.map(([v, l]) => `<option value="${v}" ${v === r.status ? 'selected' : ''}>${l}</option>`).join('')}</select>` : ''}
          <button class="small ghost ci-note">✎ note</button><button class="small ghost ci-del">✕</button></div></div></li>`; }).join('')}</ul>` : ''; }).join('')
      || '<p class="muted">Nothing pinned yet. Use “Pin” on the other tabs, or add an item.</p>'}`;
  const reload = () => curatedTab(el, root);
  el.querySelector('#ci-add').onclick = () => {
    const m = modal('Add to field', `<form>
      <label>Type<select name="kind">${groups.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
      <label>Text<textarea name="text" rows="3" required placeholder="e.g. Is ALT activation an early or late event in glioma evolution?"></textarea></label>
      <label>Note<input name="note"></label><div class="row end"><button class="primary">Add</button></div></form>`);
    m.el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault(); const d = formData(e.target);
      try { check(await sb.from('field_items').insert({ field_id: field.id, kind: d.kind, text: d.text.trim(), note: d.note || null, status: d.kind === 'question' ? 'open' : 'not_applicable' })); m.close(); reload(); }
      catch (err) { fail(err); }
    };
  };
  el.querySelectorAll('li[data-id]').forEach((li) => {
    const r = rows.find((x) => x.id === li.dataset.id);
    li.querySelector('.ci-status')?.addEventListener('change', async (e) => { try { check(await sb.from('field_items').update({ status: e.target.value }).eq('id', r.id)); toast('Status updated', 'ok'); } catch (err) { fail(err); } });
    li.querySelector('.ci-note').onclick = () => {
      const m = modal('Note', `<form><textarea name="note" rows="4" placeholder="New evidence, who is following it… (Markdown)">${esc(r.note || '')}</textarea><div class="row end"><button class="primary">Save</button></div></form>`);
      m.el.querySelector('form').onsubmit = async (e) => { e.preventDefault(); try { check(await sb.from('field_items').update({ note: e.target.note.value || null }).eq('id', r.id)); m.close(); reload(); } catch (err) { fail(err); } };
    };
    li.querySelector('.ci-del').onclick = async () => { try { check(await sb.from('field_items').delete().eq('id', r.id)); reload(); } catch (err) { fail(err); } };
  });
}

// ------------------------------------------------------------------ people & labs
const fieldTerms = () => crit.keywords || field?.name || '';
const topTopicIds = (set, n = 3) => {
  const c = new Map();
  for (const p of set) { const t = p.oa_meta?.topics?.[0]; if (t?.id) c.set(t.id, { name: t.name, n: (c.get(t.id)?.n || 0) + 1 }); }
  return [...c].sort((a, b) => b[1].n - a[1].n).slice(0, n).map(([id, v]) => ({ id, ...v }));
};

function peopleTab(el, set) {
  const { people, institutions } = authorStats(set);
  const topics = topTopicIds(set);
  const y = new Date().getFullYear();
  el.innerHTML = `
    <p class="muted small">Who works on this, from the OpenAlex author records of the papers in this set. Senior = last author, usually the PI in biomedicine.
      “Recent” = papers from the last 3 years. Name disambiguation in OpenAlex is imperfect, and consortium papers keep only their first 20 and last 10 authors.</p>
    ${people.length ? `<div class="grid-2">
      <section><h3>People in your papers</h3><table class="tbl"><thead><tr><th>Name</th><th>Institution</th><th title="papers in this set">Papers</th><th title="as last author">Senior</th><th title="last 3 years">Recent</th><th>Latest</th></tr></thead><tbody>
        ${people.slice(0, 30).map((a) => `<tr><td><a target="_blank" rel="noopener" href="https://openalex.org/${esc(a.id)}">${esc(a.name)}</a></td><td class="small">${esc(a.institution || '')}</td>
          <td>${a.n}</td><td>${a.senior || ''}</td><td>${a.recent || ''}</td><td>${a.lastYear || ''}</td></tr>`).join('')}</tbody></table></section>
      <section><h3>Institutions</h3><table class="tbl"><thead><tr><th>Institution</th><th>Papers</th><th>Recent</th></tr></thead><tbody>
        ${institutions.slice(0, 20).map((i) => `<tr><td>${esc(i.name)} <span class="muted small">${esc(i.country || '')}</span></td><td>${i.papers}</td><td>${i.recent || ''}</td></tr>`).join('')}</tbody></table></section>
    </div>` : '<p class="muted">No OpenAlex author data for these papers yet (Insights → Fetch metadata, or Import → Link papers).</p>'}
    <section class="card-inset"><h3>Leading authors in the whole field <small class="muted">OpenAlex, ${y - 4}–${y}</small></h3>
      ${topics.length ? `<p class="small muted">Most prolific authors and institutions across all papers whose primary OpenAlex topic is one of this set's top topics:
        ${topics.map((t) => esc(t.name)).join(' · ')}. Paper counts, not quality; review-heavy or consortium authors rank high.</p>
        <button class="small" id="pp-go">Look up</button><div id="pp-out"></div>` : '<p class="muted small">Needs OpenAlex topics for these papers.</p>'}</section>`;
  const b = currentBase();
  if (b) {
    const lit = authorStats(b.papers).people.filter((a) => a.senior > 0).slice(0, 20);
    const mine = new Set(people.map((a) => a.id));
    const cover = lit.filter((a) => mine.has(a.id)).length;
    el.insertAdjacentHTML('beforeend', `<section class="card-inset"><h3>Senior authors in the literature sample</h3>
      <p class="small">${cover} of the ${lit.length} most frequent senior authors in the ${b.papers.length}-paper sample also appear in your papers.</p>
      <table class="tbl"><thead><tr><th>Name</th><th>Institution</th><th>Senior-author papers in sample</th><th></th></tr></thead><tbody>
      ${lit.map((a) => `<tr><td><a target="_blank" rel="noopener" href="https://openalex.org/${esc(a.id)}">${esc(a.name)}</a></td><td class="small">${esc(a.institution || '')}</td>
        <td>${a.senior}</td><td>${mine.has(a.id) ? '<span class="pill ex">in your papers</span>' : '<span class="pill rep">not in your papers</span>'}</td></tr>`).join('')}</tbody></table></section>`);
  }
  el.querySelector('#pp-go')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const out = el.querySelector('#pp-out');
    out.innerHTML = '<p class="loading">Asking OpenAlex…</p>';
    try {
      const f = `primary_topic.id:${topics.map((t) => t.id).join('|')},from_publication_date:${y - 4}-01-01`;
      const [au, inst] = await Promise.all(['authorships.author.id', 'authorships.institutions.id'].map((g) =>
        fetch(`${OA}?filter=${f}&group_by=${g}&per_page=25`).then((r) => r.json())));
      const known = new Set(people.map((p) => p.id));
      out.innerHTML = `<div class="grid-2"><table class="tbl"><thead><tr><th>Author</th><th>Papers</th><th></th></tr></thead><tbody>
        ${(au.group_by || []).slice(0, 25).map((g) => { const id = shortOa(g.key); return `<tr><td><a target="_blank" rel="noopener" href="https://openalex.org/${esc(id)}">${esc(g.key_display_name)}</a></td>
          <td>${g.count}</td><td>${known.has(id) ? '<span class="pill ex">in your papers</span>' : ''}</td></tr>`; }).join('')}</tbody></table>
        <table class="tbl"><thead><tr><th>Institution</th><th>Papers</th></tr></thead><tbody>
        ${(inst.group_by || []).filter((g) => g.key_display_name).slice(0, 25).map((g) => `<tr><td>${esc(g.key_display_name)}</td><td>${g.count}</td></tr>`).join('')}</tbody></table></div>`;
    } catch (err) { out.innerHTML = `<p class="error">OpenAlex: ${esc(err.message)}</p>`; }
  });
}

// ------------------------------------------------------------------ white space
const techQuery = (name) => name.split(' / ').map((x) => `"${x.replace(/"/g, '').trim()}"`).join(' OR ');

function whitespaceTab(el, set, tech, level = el.dataset.level || 'topic') {
  el.dataset.level = level;
  const ws = whiteSpace(set, tech, (p) => labelsOf(p, level));
  const gaps = ws.cells.filter((c) => c.gap).sort((a, b) => b.expected - a.expected);
  const base = currentBase();
  const verdict = new Map();
  if (base) {
    const techB = new Map(findTechnologies(base.papers).map((t) => [t.name, new Set(t.papers.map((h) => h.id))]));
    const lab = new Map(base.papers.map((p) => [p.id, new Set(labelsOf(p, level))]));
    const N = base.papers.length;
    for (const g of gaps) {
      const ids = techB.get(g.tech) || new Set();
      const topicN = [...lab.values()].filter((ls) => ls.has(g.topic)).length;
      const obs = [...ids].filter((id) => lab.get(id)?.has(g.topic)).length;
      const exp = (ids.size * topicN) / (N || 1);
      const v = exp < 1.5 ? { k: 'unclear', t: `too few literature papers to judge (${obs} observed, ${exp.toFixed(1)} expected)` }
        : obs / exp <= 0.34 ? { k: 'gap', t: `rare in the literature too (${obs} vs ${exp.toFixed(1)} expected): a genuine gap` }
          : obs / exp >= 0.67 ? { k: 'blind', t: `common in the literature (${obs} vs ${exp.toFixed(1)} expected): a blind spot of your library, not of the field` }
            : { k: 'unclear', t: `somewhat under-studied in the literature (${obs} vs ${exp.toFixed(1)} expected)` };
      verdict.set(`${g.tech}|${g.topic}`, v);
    }
  }
  const cell = (t, c) => ws.cells.find((x) => x.tech === t && x.topic === c);
  el.innerHTML = `
    <p class="muted small">Pairs of a technique and a topic that are each common in this set but rarely appear in the same paper. Expected = papers using the technique
      × papers on the topic ÷ ${ws.N} (if they were unrelated); a cell is flagged when expected ≥ 1.5 and observed ≤ a third of that.
      A gap can mean an untried opportunity, or that the technique does not suit the question: check the wider literature (button) before acting on it.
      ${currentBase() ? 'Each gap is also checked against the literature baseline: <b>genuine gap</b> = rare there too; <b>library blind spot</b> = common in the field, just missing from your papers.' : '<b>Build the literature baseline</b> (above) to tell genuine gaps from blind spots of your library.'}</p>
    <label class="small">Topics from <select id="ws-level">${[['topic', 'OpenAlex topics'], ['topic_all', 'All 3 topics per paper'], ['keyword', 'OpenAlex keywords'], ['mesh', 'MeSH major terms'], ['tag', 'Lab tags']]
      .map(([v, l]) => `<option value="${v}" ${v === level ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${ws.rows.length && ws.cols.length ? `<div class="hm-wrap"><table class="tbl ws-tbl"><thead><tr><th>Technique \\ topic</th>${ws.cols.map((c) => `<th title="${esc(c.name)}">${esc(c.name.length > 26 ? c.name.slice(0, 25) + '…' : c.name)}<br><span class="muted small">${c.n}</span></th>`).join('')}</tr></thead>
      <tbody>${ws.rows.map((r) => `<tr><td><b>${esc(r.name)}</b> <span class="muted small">${r.n}</span></td>${ws.cols.map((c) => { const x = cell(r.name, c.name);
        return `<td class="${x.gap ? 'ws-gap' : ''}" title="observed ${x.observed}, expected ${x.expected}">${x.observed}<span class="muted small"> / ${x.expected}</span></td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
      <h3>Candidate gaps <small class="muted">${gaps.length}</small></h3>
      <ul class="list">${gaps.slice(0, 20).map((g, i) => `<li data-g="${i}"><b>${esc(g.tech)}</b> × <b>${esc(g.topic)}</b>
        <span class="muted small">· ${g.observed} paper${g.observed === 1 ? '' : 's'} vs ${g.expected} expected</span>
        ${verdict.has(`${g.tech}|${g.topic}`) ? (() => { const v = verdict.get(`${g.tech}|${g.topic}`); return `<div class="small"><span class="pill ${v.k === 'gap' ? 'new' : v.k === 'blind' ? 'rep' : 'ex'}">${v.k === 'gap' ? 'genuine gap' : v.k === 'blind' ? 'library blind spot' : 'unclear'}</span> Literature sample: ${esc(v.t)}</div>`; })() : ''}
        <div class="row small"><button class="small ws-check">Check the wider literature</button><button class="small ghost ws-idea">Start an idea from this</button></div>
        <div class="ws-out small"></div></li>`).join('') || '<li class="muted">No strong gaps at this level; try another topic source.</li>'}</ul>`
      : '<p class="muted">Needs at least a few papers per technique and topic (3 or more).</p>'}`;
  el.querySelector('#ws-level').onchange = (e) => whitespaceTab(el, set, tech, e.target.value);
  el.querySelectorAll('li[data-g]').forEach((li) => {
    const g = gaps[+li.dataset.g];
    li.querySelector('.ws-check').onclick = async (e) => {
      e.target.disabled = true;
      const out = li.querySelector('.ws-out');
      out.textContent = 'Counting in Europe PMC (last 5 years)…';
      try {
        const from = `${new Date().getFullYear() - 4}-01-01`, t = `(${techQuery(g.tech)})`, c = `("${g.topic.replace(/"/g, '')}")`;
        const [both, topic] = await Promise.all([`${t} AND ${c}`, c].map((q) => fetch(epmcUrl(q, { from, pageSize: 1 })).then((r) => r.json()).then((j) => j.hitCount || 0)));
        out.innerHTML = `In the wider literature since ${from.slice(0, 4)}: <b>${both.toLocaleString()}</b> of ${topic.toLocaleString()} papers mentioning “${esc(g.topic)}”
          also mention ${esc(g.tech)} (${topic ? ((both / topic) * 100).toFixed(1) : 0}%). Queries: <code>${esc(t)} AND ${esc(c)}</code>.`;
      } catch (err) { out.textContent = `Europe PMC: ${err.message}`; }
    };
    li.querySelector('.ws-idea').onclick = async (e) => {
      try {
        const row = check(await sb.from('projects').insert({ title: `${g.tech} applied to ${g.topic}`, status: 'idea',
          summary: `Candidate gap from Analyze → White space${field ? ` (field “${field.name}”)` : ''}: ${g.tech} and ${g.topic} are each common in the selected papers but appear together in ${g.observed} paper(s) where ${g.expected} would be expected if unrelated.`,
          open_questions: 'Has this been tried and not reported? Is the technique suited to the question?', tags: [] }).select('id').single());
        e.target.outerHTML = `<a class="button small" href="#/project/${row.id}">Idea created →</a>`;
      } catch (err) { fail(err, 'Create idea'); }
    };
  });
}

// ------------------------------------------------------------------ datasets
async function geoSummaries(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    const j = await (await fetch(`${EUTILS}/esummary.fcgi?db=gds&retmode=json&id=${ids.slice(i, i + 100).join(',')}`)).json();
    for (const uid of j.result?.uids || []) out.push(j.result[uid]);
  }
  return out.filter((d) => d.entrytype === 'GSE' || String(d.accession || '').startsWith('GSE'));
}
const geoRow = (d, papersByPmid) => {
  const linked = (d.pubmedids || []).map((id) => papersByPmid.get(String(id))).filter(Boolean);
  return `<li><a target="_blank" rel="noopener" href="https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${esc(d.accession)}"><b>${esc(d.accession)}</b></a> ${esc(d.title)}
    <div class="meta">${esc(d.taxon || '')} · ${esc(d.gdstype || '')} · ${d.n_samples || '?'} samples · ${esc(d.pdat || '')}
      ${linked.length ? ` · from ${linked.map((p) => `<a href="#/paper/${p.id}">${esc(p.title.slice(0, 60))}${p.title.length > 60 ? '…' : ''}</a>`).join(', ')}` : ''}</div>
    <details><summary class="small">Summary</summary><p class="small">${esc(d.summary || '')}</p></details></li>`;
};

function datasetsTab(el, set) {
  const pmids = set.map((p) => p.pmid).filter(Boolean);
  const papersByPmid = new Map(set.filter((p) => p.pmid).map((p) => [String(p.pmid), p]));
  const artOf = (p) => p.epmc_id || (p.pmid ? `MED:${p.pmid}` : p.pmcid ? `PMC:${p.pmcid}` : null);
  const artIds = set.map(artOf).filter(Boolean);
  const paperByArt = new Map(set.filter(artOf).map((p) => [artOf(p), p]));
  el.innerHTML = `
    <p class="muted small">Public datasets you could re-analyse, from NCBI GEO (functional genomics: RNA-seq, single-cell, ChIP/ATAC, methylation, many spatial studies).
      Search other repositories with the links below.</p>
    <section><h3>Data from papers in this set</h3>
      <p class="small muted">${pmids.length} of ${set.length} papers have a PMID (needed for GEO links); ${artIds.length} have a Europe PMC record (used for accessions mined from
        full texts, including preprints). Missing identifiers? <a href="#/import">Import → Complete missing identifiers in the library</a>.</p>
      <div class="row wrap">${pmids.length ? '<button class="small" id="ds-linked">GEO series linked to these papers</button>' : ''}
        ${artIds.length ? '<button class="small" id="ds-mined">Data accessions cited in their full texts</button>' : ''}</div>
      <ul class="list" id="ds-linked-out"></ul><div id="ds-mined-out"></div></section>
    <section><h3>Search GEO for this field</h3>
      <form id="ds-form" class="xf"><label>Field terms<input name="q" value="${esc(fieldTerms())}" placeholder="e.g. ecDNA, glioblastoma"></label>
        <label>Data type (optional)<input name="t" placeholder='e.g. "single cell", spatial'></label>
        <label>Organism<select name="org"><option value="">Any</option><option>Homo sapiens</option><option>Mus musculus</option></select></label>
        <button class="primary">Search</button></form>
      <div id="ds-out"></div>
      <p class="small muted">Elsewhere: <span id="ds-links"></span></p></section>`;
  const setLinks = (q) => { el.querySelector('#ds-links').innerHTML = [
    ['ArrayExpress / BioStudies', `https://www.ebi.ac.uk/biostudies/arrayexpress/studies?query=${encodeURIComponent(q)}`],
    ['CELLxGENE (single-cell)', 'https://cellxgene.cziscience.com/collections'],
    ['Human Cell Atlas', `https://explore.data.humancellatlas.org/projects?filter=${encodeURIComponent('[]')}`],
    ['SRA', `https://www.ncbi.nlm.nih.gov/sra?term=${encodeURIComponent(q)}`],
    ['Zenodo', `https://zenodo.org/search?q=${encodeURIComponent(q)}&f=resource_type%3Adataset`]].map(([l, u]) => `<a target="_blank" rel="noopener" href="${u}">${l} ↗</a>`).join(' · '); };
  setLinks(fieldTerms());
  el.querySelector('#ds-linked')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const out = el.querySelector('#ds-linked-out');
    out.innerHTML = '<li class="loading">Asking NCBI…</li>';
    try {
      const uids = new Set();
      for (let i = 0; i < pmids.length; i += 150) {
        const j = await (await fetch(`${EUTILS}/elink.fcgi?dbfrom=pubmed&db=gds&retmode=json&id=${pmids.slice(i, i + 150).join(',')}`)).json();
        for (const ls of j.linksets || []) for (const db of ls.linksetdbs || []) for (const id of db.links || []) uids.add(id);
      }
      const ds = uids.size ? await geoSummaries([...uids]) : [];
      out.innerHTML = ds.map((d) => geoRow(d, papersByPmid)).join('') || '<li class="muted">No GEO series are linked to these papers.</li>';
    } catch (err) { out.innerHTML = `<li class="error">NCBI: ${esc(err.message)}</li>`; }
  });
  el.querySelector('#ds-mined')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const out = el.querySelector('#ds-mined-out');
    out.innerHTML = `<p class="loading">Asking Europe PMC about ${artIds.length} papers…</p>`;
    try {
      const m = await minedAccessions(artIds);
      const rows = [...m].filter(([, accs]) => accs.length);
      out.innerHTML = rows.length ? `<p class="small muted">Accession numbers that Europe PMC text-mined from the papers (data availability statements, methods);
        a mention can also be someone else's dataset the paper re-used.</p>
        <table class="tbl"><thead><tr><th>Paper</th><th>Data</th></tr></thead><tbody>${rows.map(([art, accs]) => { const p = paperByArt.get(art);
          return `<tr><td>${p ? plink(p) : esc(art)}</td><td>${accs.map((a) => `<a target="_blank" rel="noopener" href="${esc(accessionLink(a.acc, a.db))}">${esc(a.acc)}</a> <span class="muted small">${esc(a.db)}</span>`).join(' · ')}</td></tr>`; }).join('')}</tbody></table>`
        : '<p class="muted">Europe PMC found no data accession numbers in these papers (it can only mine open-access full texts and preprints).</p>';
    } catch (err) { out.innerHTML = `<p class="error">Europe PMC: ${esc(err.message)}</p>`; }
  });
  el.querySelector('#ds-form').onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    const out = el.querySelector('#ds-out');
    const q = [entrezQuery(d.q), d.t ? entrezQuery(d.t) : '', d.org ? `"${d.org}"[Organism]` : '', 'gse[ETYP]'].filter(Boolean).join(' AND ');
    setLinks(d.q);
    out.innerHTML = '<p class="loading">Searching GEO…</p>';
    try {
      const j = await (await fetch(`${EUTILS}/esearch.fcgi?db=gds&retmode=json&retmax=40&term=${encodeURIComponent(q)}`)).json();
      const ids = j.esearchresult?.idlist || [];
      const ds = ids.length ? await geoSummaries(ids) : [];
      out.innerHTML = `<p class="small">${Number(j.esearchresult?.count || 0).toLocaleString()} series match <code>${esc(q)}</code>; showing ${ds.length} most recent.</p>
        <ul class="list">${ds.map((x) => geoRow(x, papersByPmid)).join('')}</ul>`;
    } catch (err) { out.innerHTML = `<p class="error">NCBI: ${esc(err.message)}</p>`; }
  };
}

// ------------------------------------------------------------------ clinical translation
function clinicalTab(el, set) {
  el.innerHTML = `
    <p class="muted small">Registered clinical studies (ClinicalTrials.gov) matching the field's terms: where the field is being tested in patients, with which
      interventions, by whom, and at what stage. Matching is by text, so check each trial's conditions and interventions.</p>
    <form id="ct-form" class="xf">
      <label>Condition / field terms<input name="q" value="${esc(fieldTerms())}" placeholder="e.g. glioblastoma, ecDNA"></label>
      <label>Intervention (optional)<input name="i" placeholder="e.g. PARP inhibitor"></label>
      <label>Status<select name="status"><option value="">Any</option><option value="RECRUITING,NOT_YET_RECRUITING,ACTIVE_NOT_RECRUITING,ENROLLING_BY_INVITATION">Open or active</option><option value="COMPLETED">Completed</option></select></label>
      <button class="primary">Search trials</button></form>
    <div id="ct-out"></div>`;
  el.querySelector('#ct-form').onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    const out = el.querySelector('#ct-out');
    const params = new URLSearchParams({ format: 'json', pageSize: '100', countTotal: 'true', 'query.term': trialsQuery(d.q) });
    if (d.i) params.set('query.intr', trialsQuery(d.i));
    if (d.status) params.set('filter.overallStatus', d.status);
    const web = `https://clinicaltrials.gov/search?term=${encodeURIComponent(d.q)}${d.i ? `&intr=${encodeURIComponent(d.i)}` : ''}`;
    out.innerHTML = '<p class="loading">Searching ClinicalTrials.gov…</p>';
    try {
      const j = await (await fetch(`https://clinicaltrials.gov/api/v2/studies?${params}`)).json();
      const studies = (j.studies || []).map((s) => {
        const ps = s.protocolSection || {};
        return { id: ps.identificationModule?.nctId, title: ps.identificationModule?.briefTitle, status: ps.statusModule?.overallStatus,
          start: ps.statusModule?.startDateStruct?.date, phases: ps.designModule?.phases || [], sponsor: ps.sponsorCollaboratorsModule?.leadSponsor?.name,
          conditions: ps.conditionsModule?.conditions || [], interventions: (ps.armsInterventionsModule?.interventions || []).map((x) => x.name),
          enrolment: ps.designModule?.enrollmentInfo?.count };
      });
      const sm = trialSummary(studies);
      const code = (k) => k.replace(/_/g, ' ').toLowerCase().replace(/^phase(\d)/, 'phase $1');   // PHASE2 → phase 2
      const bars = (rows, fmt = (k) => k) => { const mx = Math.max(1, ...rows.map((r) => r[1])); return rows.map(([k, n]) => `<div class="pm-row"><span>${esc(fmt(k))}</span><span class="nbar"><span style="width:${(n / mx) * 100}%"></span></span><span class="small">${n}</span></div>`).join(''); };
      out.innerHTML = `<p class="small">${(j.totalCount ?? studies.length).toLocaleString()} studies match; summarising the ${studies.length} most relevant. <a target="_blank" rel="noopener" href="${web}">Open on ClinicalTrials.gov ↗</a></p>
        ${studies.length ? `<div class="grid-2"><div class="pmix"><b class="small">Phase</b>${bars(sm.phases, code)}</div><div class="pmix"><b class="small">Status</b>${bars(sm.statuses, code)}</div>
          <div class="pmix"><b class="small">Most frequent interventions</b>${bars(sm.interventions)}</div><div class="pmix"><b class="small">Lead sponsors</b>${bars(sm.sponsors)}</div></div>
        <table class="tbl"><thead><tr><th>Trial</th><th>Phase</th><th>Status</th><th>Start</th><th>Sponsor</th></tr></thead><tbody>
          ${studies.map((s) => `<tr><td><a target="_blank" rel="noopener" href="https://clinicaltrials.gov/study/${esc(s.id)}">${esc(s.id)}</a> ${esc(s.title || '')}
            <div class="meta">${esc(s.conditions.slice(0, 3).join(', '))}${s.interventions.length ? ` · ${esc(s.interventions.slice(0, 3).join(', '))}` : ''}${s.enrolment ? ` · n=${s.enrolment}` : ''}</div></td>
            <td class="small">${esc(s.phases.join(', ').replace(/PHASE/g, 'Ph ') || '–')}</td><td class="small">${esc((s.status || '').replace(/_/g, ' ').toLowerCase())}</td>
            <td class="small">${esc(s.start || '')}</td><td class="small">${esc(s.sponsor || '')}</td></tr>`).join('')}</tbody></table>` : ''}`;
    } catch (err) {
      out.innerHTML = `<p class="error">ClinicalTrials.gov could not be reached from the browser (${esc(err.message)}). <a target="_blank" rel="noopener" href="${web}">Run the same search on ClinicalTrials.gov ↗</a></p>`;
    }
  };
}

// ------------------------------------------------------------------ glossary
async function glossaryTab(el, set, tech) {
  const rows = check(await (field ? sb.from('glossary').select('*').or(`field_id.eq.${field.id},field_id.is.null`) : sb.from('glossary').select('*').is('field_id', null)).order('term'));
  const have = new Set(rows.map((r) => r.term.toLowerCase()));
  const abbr = findAbbreviations(set).filter((a) => !have.has(a.short.toLowerCase())).slice(0, 40);
  const techs = tech.filter((t) => !have.has(t.name.toLowerCase())).slice(0, 15);
  const q = el.dataset.q || '';
  const shown = rows.filter((r) => !q || `${r.term} ${r.definition} ${(r.aliases || []).join(' ')}`.toLowerCase().includes(q.toLowerCase()));
  el.innerHTML = `
    <div class="row between wrap"><p class="muted small">Shared glossary: terms, abbreviations and assays a newcomer needs.
      ${field ? `Entries belong to this field (“${esc(field.name)}”) or are lab-wide.` : 'Save a field to keep field-specific entries; these are lab-wide.'}</p>
      <div class="row"><input id="gl-q" value="${esc(q)}" placeholder="Search glossary"><button class="small primary" id="gl-add">+ Add term</button></div></div>
    <table class="tbl"><thead><tr><th>Term</th><th>Definition</th><th>Scope</th><th></th></tr></thead><tbody>
      ${shown.map((r) => `<tr data-id="${r.id}"><td><b>${esc(r.term)}</b>${r.aliases?.length ? `<div class="meta">${esc(r.aliases.join(', '))}</div>` : ''}</td>
        <td><div class="md small">${md(r.definition) || '<span class="muted">(no definition yet)</span>'}</div>${r.paper_id && data.byId.get(r.paper_id) ? `<div class="meta">e.g. ${plink(data.byId.get(r.paper_id))}</div>` : ''}</td>
        <td class="small muted">${r.field_id ? 'this field' : 'lab-wide'}</td>
        <td><button class="small ghost gl-edit">✎</button><button class="small ghost gl-del">✕</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No entries yet. Accept suggestions below or add your own.</td></tr>'}</tbody></table>
    <h3>Suggested from these papers</h3>
    <p class="muted small">Abbreviations defined in the abstracts (“long form (ABBR)”) and techniques used. Accept to add them, then refine the wording.</p>
    <ul class="list">${abbr.map((a, i) => `<li class="row between"><span><b>${esc(a.short)}</b>: ${esc(a.long)} <span class="muted small">· defined in ${a.n} paper${a.n > 1 ? 's' : ''}</span></span>
        <button class="small" data-abbr="${i}">Accept</button></li>`).join('')}
      ${techs.map((t, i) => `<li class="row between"><span><b>${esc(t.name)}</b> <span class="muted small">· technique used in ${t.n} papers (${esc(t.category)})</span></span>
        <button class="small" data-tech="${i}">Accept</button></li>`).join('')}
      ${!abbr.length && !techs.length ? '<li class="muted">No new suggestions.</li>' : ''}</ul>`;
  const reload = () => glossaryTab(el, set, tech);
  const save = async (row, id) => {
    try {
      check(id ? await sb.from('glossary').update(row).eq('id', id) : await sb.from('glossary').insert({ field_id: field?.id || null, ...row }));
      reload();
    } catch (err) { fail(err, /duplicate/i.test(err.message || '') ? 'That term is already in the glossary' : 'Glossary'); }
  };
  const editor = (r = {}) => {
    const m = modal(r.id ? 'Edit term' : 'Add term', `<form>
      <label>Term<input name="term" required value="${esc(r.term || '')}"></label>
      <label>Definition <small class="muted">Markdown</small><textarea name="definition" rows="4">${esc(r.definition || '')}</textarea></label>
      <label>Also known as <small class="muted">comma-separated</small><input name="aliases" value="${esc((r.aliases || []).join(', '))}"></label>
      <div class="row end"><button class="primary">Save</button></div></form>`);
    m.el.querySelector('form').onsubmit = (e) => { e.preventDefault(); const d = formData(e.target); m.close();
      save({ term: d.term.trim(), definition: d.definition, aliases: d.aliases.split(',').map((x) => x.trim()).filter(Boolean) }, r.id); };
  };
  el.querySelector('#gl-add').onclick = () => editor();
  el.querySelector('#gl-q').onchange = (e) => { el.dataset.q = e.target.value; reload(); };
  el.querySelectorAll('tr[data-id]').forEach((tr) => {
    const r = rows.find((x) => x.id === tr.dataset.id);
    tr.querySelector('.gl-edit').onclick = () => editor(r);
    tr.querySelector('.gl-del').onclick = async () => { try { check(await sb.from('glossary').delete().eq('id', r.id)); reload(); } catch (err) { fail(err); } };
  });
  el.querySelectorAll('[data-abbr]').forEach((b) => (b.onclick = () => { const a = abbr[+b.dataset.abbr];
    save({ term: a.short, definition: a.long, source: 'abbreviation', paper_id: a.paperIds[0] }); }));
  el.querySelectorAll('[data-tech]').forEach((b) => (b.onclick = () => { const t = tech.filter((x) => !have.has(x.name.toLowerCase()))[+b.dataset.tech];
    const pl = findPlatforms(set, data.products).filter((p) => p.cls === t.name).map((p) => p.name);
    save({ term: t.name, definition: `${t.category} technique.${pl.length ? ` Platforms seen in these papers: ${pl.join(', ')}.` : ''}`, source: 'technology', paper_id: t.papers[0]?.id }); }));
}

// ================================================================== literature baseline
const baseKey = () => JSON.stringify([crit.keywords || '', crit.tags, crit.project_ids, crit.paper_ids, crit.excluded_ids, crit.year_from, crit.year_to]);
const currentBase = () => (baseline && baseline.key === baseKey() ? baseline : null);
const ext = (p) => (p.doi ? `https://doi.org/${p.doi}` : `https://openalex.org/${p.openalex_id}`);
const blink = (p) => `<a target="_blank" rel="noopener" href="${esc(ext(p))}">${esc(p.title)}</a>`;
const pct = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
const FLAG = { 'over-represented in library': 'new', 'only in library': 'new', 'under-represented in library': 'rep', 'missing from library': 'rep' };
const flagPill = (f) => (FLAG[f] ? `<span class="pill ${FLAG[f]}">${esc(f)}</span>` : `<span class="muted small">${esc(f)}</span>`);

function baselineBar(set) {
  const b = currentBase();
  const topics = topTopicIds(set);
  const def = crit.keywords ? `keywords: <code>${esc(crit.keywords)}</code>` : topics.length ? `the set's main OpenAlex topics: ${topics.map((t) => esc(t.name)).join(' · ')}` : null;
  const y = new Date().getFullYear();
  const stale = baseline && !b;
  return `<details class="base-bar" ${b || stale ? 'open' : ''}><summary><b>Compare with the literature</b>
      ${b ? `<span class="pill new">on: ${b.papers.length} papers, ${b.mode === 'random' ? 'random sample' : 'most cited'} of ${b.total?.toLocaleString() ?? '?'}</span>`
        : stale ? '<span class="pill rep">selection changed: rebuild</span>' : '<span class="muted small">off</span>'}</summary>
    <p class="muted small">Your library is a selected sample: what the lab chose to collect. The baseline is a sample of the whole field from OpenAlex, defined by
      ${def || '<i>keywords or OpenAlex topics (none available yet)</i>'}. Every analysis then shows the literature alongside your papers and flags
      differences as possible library bias. A random sample (fixed seed, so it is reproducible) represents the field; “most cited” represents its landmarks.</p>
    ${def ? `<form id="bl-form" class="xf">
      <label>Sample<select name="mode"><option value="random" ${b?.mode !== 'cited' ? 'selected' : ''}>Random sample of the field</option><option value="cited" ${b?.mode === 'cited' ? 'selected' : ''}>Most-cited papers</option></select></label>
      <label>Size<select name="size">${[200, 300, 500].map((n) => `<option ${n === (b?.size || 300) ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>Published since<select name="from">${[5, 10, 15, 25].map((n) => `<option value="${y - n + 1}" ${y - n + 1 === (b?.from || y - 9) ? 'selected' : ''}>${y - n + 1}</option>`).join('')}</select></label>
      <button class="primary">${b ? 'Rebuild' : 'Build baseline'}</button>${b ? '<button type="button" class="ghost" id="bl-off">Turn off</button>' : ''}
    </form><div id="bl-status" class="small">${b ? `OpenAlex filter: <code>${esc(b.filter)}</code>` : ''}</div>` : ''}
  </details>`;
}

function bindBaselineBar(root, set, tab) {
  const form = root.querySelector('#bl-form');
  if (!form) return;
  root.querySelector('#bl-off')?.addEventListener('click', () => { baseline = null; renderPage(root, tab); });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(form), st = root.querySelector('#bl-status');
    const filter = baselineFilter({ keywords: crit.keywords, topicIds: topTopicIds(set).map((t) => t.id), from: +d.from, to: crit.year_to });
    st.innerHTML = `Sampling OpenAlex… <progress max="${d.size}" value="0"></progress>`;
    form.querySelector('button.primary').disabled = true;
    try {
      const r = await fetchBaseline(filter, { size: +d.size, mode: d.mode, onProgress: (n) => { const pr = st.querySelector('progress'); if (pr) pr.value = n; } });
      if (!r.papers.length) { st.textContent = 'OpenAlex returned no papers for this field definition.'; form.querySelector('button.primary').disabled = false; return; }
      baseline = { key: baseKey(), papers: r.papers, total: r.total, filter, mode: d.mode, size: +d.size, from: +d.from };
      renderPage(root, tab);
    } catch (err) { st.innerHTML = `<span class="error">OpenAlex: ${esc(err.message)}</span>`; form.querySelector('button.primary').disabled = false; }
  };
}

async function addFromBaseline(btn, p) {
  btn.disabled = true; btn.textContent = 'Adding…';
  try {
    let rec;
    try { rec = p.doi ? await lookup(p.doi) : null; } catch { rec = null; }
    rec = rec || { title: p.title, doi: p.doi, pmid: p.pmid, authors: p.authors, journal: p.journal, year: p.year, abstract: p.abstract };
    const r = await findOrCreatePaper({ ...rec, abstract: rec.abstract || p.abstract }, ['from-literature']);
    btn.outerHTML = `<a class="button small" href="#/paper/${r.id}">${r.existed ? 'In library' : '✓ Added'} →</a>`;
  } catch (err) { fail(err, 'Add'); btn.disabled = false; btn.textContent = 'Add'; }
}
const bindAdds = (el, list) => el.querySelectorAll('[data-badd]').forEach((b) => (b.onclick = () => addFromBaseline(b, list[+b.dataset.badd])));

function biasOverview(set, b) {
  const inLib = libraryIndex(data.papers);
  const covered = b.papers.filter(inLib).length;
  const bins = [[0, 2010, '≤2010'], [2011, 2015, '2011–15'], [2016, 2020, '2016–20'], [2021, 9999, '2021–']];
  const share = (ps, lo, hi) => ps.filter((p) => { const y = p.oa_meta?.year ?? p.year; return y >= lo && y <= hi; }).length / (ps.length || 1);
  const topicsOf = (ps) => { const m = new Map(); for (const p of ps) { const t = p.oa_meta?.topics?.[0]?.name; if (t) m.set(t, (m.get(t) || 0) + 1); } return [...m].map(([name, n]) => ({ name, n })); };
  const tc = compareShares(topicsOf(set), topicsOf(b.papers), set.length, b.papers.length).filter((r) => r.flag !== 'similar' && r.flag !== 'too few').slice(0, 10);
  const med = (ps) => { const c = ps.map((p) => p.cited_by_count).filter((x) => x != null).sort((a, z) => a - z); return c.length ? c[Math.floor(c.length / 2)] : null; };
  const preprint = (ps) => ps.filter((p) => /rxiv|preprint/i.test(p.journal || '') || p.oa_meta?.type === 'preprint').length / (ps.length || 1);
  const missing = b.papers.filter((p) => !inLib(p)).sort((x, y) => (y.cited_by_count || 0) - (x.cited_by_count || 0)).slice(0, 10);
  const html = `<section class="card-inset"><h3>Library vs literature</h3>
    <p class="small">Your library contains <b>${covered}</b> of the ${b.papers.length} baseline papers (${pct(covered / b.papers.length)}).
      Median citations: library ${med(set) ?? '–'}, literature ${med(b.papers) ?? '–'}. Preprints: library ${pct(preprint(set))}, literature ${pct(preprint(b.papers))}.</p>
    <table class="tbl"><thead><tr><th>Published</th>${bins.map(([, , l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>
      <tr><td>Library</td>${bins.map(([lo, hi]) => `<td>${pct(share(set, lo, hi))}</td>`).join('')}</tr>
      <tr><td>Literature</td>${bins.map(([lo, hi]) => `<td>${pct(share(b.papers, lo, hi))}</td>`).join('')}</tr></tbody></table>
    ${tc.length ? `<h4>Topics that differ most</h4><table class="tbl"><thead><tr><th>OpenAlex topic</th><th>Library</th><th>Literature</th><th></th></tr></thead><tbody>
      ${tc.map((r) => `<tr><td>${esc(r.name)}</td><td>${pct(r.share)}</td><td>${pct(r.shareBase)}</td><td>${flagPill(r.flag)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${missing.length ? `<h4>Most-cited baseline papers not in your library</h4><ul class="list small">${missing.map((p, i) => `<li class="row between"><span>${blink(p)}
      <span class="muted">${p.year || ''} · ${(p.cited_by_count || 0).toLocaleString()} citations</span></span><button class="small" data-badd="${i}">Add</button></li>`).join('')}</ul>` : ''}
  </section>`;
  return { html, bind: (el) => bindAdds(el, missing) };
}
