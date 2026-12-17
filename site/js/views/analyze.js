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

const TABS = [['papers', 'Papers'], ['tech', 'Enabling technologies'], ['questions', 'Open questions'], ['milestones', 'Milestones'], ['curated', 'Curated']];
const STATUS = [['open', 'Open'], ['partly_answered', 'Partly answered'], ['resolved', 'Resolved'], ['not_applicable', 'Not applicable']];
const EMPTY = { name: '', description: '', keywords: '', tags: [], project_ids: [], paper_ids: [], excluded_ids: [], year_from: null, year_to: null };

let data = null;          // library data, loaded once per visit
let crit = { ...EMPTY };  // current selection (unsaved edits included)
let field = null;         // saved field being edited, if any

export async function analyzeView(root, { params }) {
  const [papers, projectLinks, projects, products, links, fields, tags] = await Promise.all([
    fetchAll('papers', 'id,title,authors,year,journal,abstract,tags,doi,openalex_id,refs,cited_by_count,oa_meta'),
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
          ${field.keywords ? `<p class="small"><a href="#/digest?field=${field.id}">New papers in the weekly digest for this field →</a></p>` : ''}` : '<h2>Selection</h2>'}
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
        <nav class="tabs flat">${TABS.filter(([k]) => k !== 'curated' || field).map(([k, l]) => `<a href="#" data-tab="${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}</nav>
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
  const tech = findTechnologies(set);
  if (tab === 'papers') papersTab(el, set, root, tab);
  else if (tab === 'tech') techTab(el, set, tech);
  else if (tab === 'questions') questionsTab(el, set);
  else if (tab === 'milestones') milestonesTab(el, set, tech);
  else if (tab === 'curated') curatedTab(el, root);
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
  const topics = new Map();
  for (const p of set) { const t = p.oa_meta?.topics?.[0]?.name; if (t) topics.set(t, (topics.get(t) || 0) + 1); }
  const sorted = [...set].sort((a, b) => (b.oa_meta?.year ?? b.year ?? 0) - (a.oa_meta?.year ?? a.year ?? 0));
  el.innerHTML = `
    ${yearBars(set)}
    ${topics.size ? `<p class="small"><b>Main OpenAlex topics:</b> ${[...topics].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t, n]) => `${esc(t)} (${n})`).join(' · ')}</p>` : ''}
    <ul class="list">${sorted.slice(0, 300).map((p) => `<li class="row between"><div>${plink(p)}<div class="meta">${pmeta(p)}</div></div>
      <button class="ghost small" data-ex="${p.id}" title="Exclude from this selection">✕</button></li>`).join('')}</ul>
    ${sorted.length > 300 ? `<p class="muted small">…and ${sorted.length - 300} more</p>` : ''}`;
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
    ${tech.length ? `<table class="tbl tech-tbl"><thead><tr><th>Technology class</th><th>Category</th><th>Papers</th><th>First used</th><th>${y0}–${y1}</th><th></th></tr></thead><tbody>
      ${tech.map((t, i) => { items.push({ kind: 'technology', text: `${t.name}: used in ${t.n} papers (${t.firstYear}–${t.lastYear})` });
        const np = platforms.filter((p) => p.cls === t.name).length;
        return `<tr class="tech-row" data-i="${i}" data-cat="${esc(t.category)}"><td><b>${esc(t.name)}</b>${np ? ` <span class="pill ex">${np} platform${np > 1 ? 's' : ''}</span>` : ''}</td><td class="small muted">${esc(t.category)}</td>
          <td><span class="nbar"><span style="width:${Math.round(t.share * 100)}%"></span></span> ${t.n} <span class="muted small">(${Math.round(t.share * 100)}%)</span></td>
          <td>${t.firstYear || ''}</td><td>${strip(t)}</td><td><button class="small ghost" data-pin="${i}">Pin</button></td></tr>
          <tr class="tech-detail" data-for="${i}" hidden><td colspan="6">${mix(t)}<ul class="small">${t.papers.slice(0, 25).map((h) => {
            const p = data.byId.get(h.id); return `<li>${plink(p)} <span class="muted">${h.year || ''}</span><br><span class="muted">“${esc(h.snippet)}”</span></li>`; }).join('')}</ul>
            ${t.papers.length > 25 ? `<p class="muted small">…and ${t.papers.length - 25} more</p>` : ''}</td></tr>`; }).join('')}
    </tbody></table>` : '<p class="muted">No known technologies mentioned in these titles/abstracts.</p>'}`;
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
function techPlatforms(el, set, platforms, cmpKey = el.dataset.cmp || 'rest') {
  el.dataset.cmp = cmpKey;
  const setIds = new Set(set.map((p) => p.id));
  const suggestions = suggestFields(data.papers, data.links);
  const options = [['rest', 'Rest of the library'],
    ...data.fields.filter((f) => f.id !== field?.id).map((f) => [`field:${f.id}`, `Field: ${f.name}`]),
    ...suggestions.map((g, i) => [`sugg:${i}`, `Suggested: ${g.name}`])];
  let other;
  if (cmpKey === 'rest') other = data.papers.filter((p) => !setIds.has(p.id));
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
