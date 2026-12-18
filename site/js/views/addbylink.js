// Shared: resolve a DOI / PMID / article link to a record (letting the user pick
// when only a search matched), then find-or-create the library paper.
import { informativeTags } from '../tagclean.js';
import { sb, check, cleanPaper, findExisting } from '../db.js';
import { esc } from '../util.js';
import { lookupAny, lookup } from '../metadata.js';
import { modal } from '../ui.js';

// Returns { rec, via } or null if the user cancelled the candidate chooser.
export async function resolveInput(input) {
  const r = await lookupAny(input, { sb });
  if (r.rec) return r;
  return new Promise((resolve) => {
    const m = modal('Which paper is it?', `
      <p class="muted small">The link has no DOI or PMID${r.tried?.length ? ' and the page could not be read' : ''}. These papers match ${esc(r.via.replace(/^Crossref search for /, ''))}:</p>
      <ul class="list">${r.candidates.map((c, i) => `<li><a href="#" data-i="${i}"><b>${esc(c.title)}</b></a>
        <div class="meta">${esc(c.authors)} ${c.year || ''} ${c.journal ? '· <i>' + esc(c.journal) + '</i>' : ''} · ${esc(c.doi)}</div></li>`).join('')}</ul>
      <div class="row end"><button class="ghost" id="none">None of these</button></div>`, { wide: true });
    m.el.querySelectorAll('[data-i]').forEach((a) => (a.onclick = async (e) => {
      e.preventDefault();
      m.el.innerHTML = '<div class="loading">Fetching metadata…</div>';
      try { resolve({ rec: { ...(await lookup(r.candidates[+a.dataset.i].doi)), url: input }, via: 'chosen from Crossref search' }); }
      catch { resolve(null); }
      m.close();
    }));
    m.el.querySelector('#none').onclick = () => { m.close(); resolve(null); };
  });
}

// Returns { id, title, existed }
export async function findOrCreatePaper(rec, extraTags = []) {
  const p = cleanPaper({ ...rec, tags: [...new Set([...informativeTags(rec.tags), ...extraTags])] });
  const ex = await findExisting(p);
  if (ex) return { id: ex.id, title: ex.title, existed: true };
  const row = check(await sb.from('papers').insert(p).select('id,title').single());
  return { ...row, existed: false };
}

// ---------------------------------------------------------------------------
// One "Add to library" dialog for every place a paper is found (digest, Analyze,
// Insights, Tech, Trends). Fetches full metadata, completes identifiers, and in the
// same step applies tags, a project link, a saved field and the reading list.
// If the paper is already in the library, these are applied to it instead.
// cand: { title, doi, pmid, authors, journal, year, abstract, url }
export async function addPaperDialog(cand, { tags = [], onDone = () => {} } = {}) {
  const { state, allTags } = await import('../db.js');
  const { tagInputHtml, readTags, formData } = await import('../ui.js');
  const { RELATIONS, toast, fail, authorsShort } = await import('../util.js');
  const [projects, fields, tagNames] = await Promise.all([
    sb.from('projects').select('id,title,status').neq('status', 'archived').order('updated_at', { ascending: false }).then(check),
    sb.from('fields').select('id,name,paper_ids,excluded_ids').order('name').then(check).catch(() => []),
    allTags().catch(() => []),
  ]);
  // suggest tags: the lab's existing tags first (same term in title/abstract/keywords), then new ones
  const { tagIndex, suggestTags, techTerms, toExistingSpelling } = await import('../tagsuggest.js');
  const index = tagIndex(tagNames);
  const suggested = suggestTags(cand, index, { keywords: [...tags, ...(cand.tags || [])], techs: techTerms(cand) });
  const prefill = [...new Set([...toExistingSpelling(tags, index), ...suggested.filter((x) => x.existing && x.strong).slice(0, 4).map((x) => x.tag)])];
  const m = modal('Add to library', `<form class="add-dlg">
    <p><b>${esc(cand.title || '(untitled)')}</b><br><span class="meta">${esc(authorsShort(cand.authors || ''))} ${cand.year || ''}
      ${cand.journal ? '· <i>' + esc(cand.journal) + '</i>' : ''}${cand.doi ? ' · ' + esc(cand.doi) : ''}</span></p>
    <label>Tags ${tagInputHtml('tags', prefill, tagNames, { suggested })}</label>
    <div class="grid-2">
      <label>Link to project / idea<select name="project"><option value="">—</option><option value="__new">＋ New project / idea…</option>${projects.map((p) => `<option value="${p.id}">${esc(p.title)} (${p.status})</option>`).join('')}</select></label>
      <label>Relation<select name="relation">${RELATIONS.map((r) => `<option>${r}</option>`).join('')}</select></label>
    </div>
    <label class="new-proj" hidden>New project title<input name="newProject" placeholder="Short, specific working title"></label>
    <label class="row"><input type="checkbox" name="direct"> ★ Directly relevant to that project</label>
    <label>Add to saved field<select name="field"><option value="">—</option>${fields.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select></label>
    <label class="row"><input type="checkbox" name="toread"> Put on my reading list (to read)</label>
    <div class="row end"><button class="primary">Add</button></div></form>`, { wide: true });
  const form = m.el.querySelector('form');
  const newBox = form.querySelector('.new-proj');
  form.elements.project.onchange = () => {
    newBox.hidden = form.elements.project.value !== '__new';
    if (!newBox.hidden) form.elements.newProject.focus();
  };
  return new Promise((resolve) => {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const d = formData(form);
      if (d.project === '__new' && !(d.newProject || '').trim()) { toast('Give the new project a title, or choose “—”.', 'error'); form.elements.newProject.focus(); return; }
      const btn = form.querySelector('button.primary');
      btn.disabled = true; btn.textContent = 'Adding…';
      try {
        // 1. full metadata (falls back to what the page already had)
        let rec = null;
        try { rec = cand.doi ? await lookup(cand.doi) : cand.pmid ? await lookup(`PMID:${cand.pmid}`) : null; } catch { rec = null; }
        rec = { ...cand, ...Object.fromEntries(Object.entries(rec || {}).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length))) };
        // 2. complete identifiers (PMID / PMC / Europe PMC) when missing
        if (!rec.pmid || !rec.epmc_id) {
          try {
            const { resolveIds, fillIds } = await import('../idresolve.js');
            const [f] = await resolveIds([rec], { pace: 0, retry: { tries: 2, baseDelay: 800 } });
            Object.assign(rec, fillIds(rec, f));
          } catch { /* optional */ }
        }
        // 3. find or create, then merge tags into an existing paper
        const want = readTags(form);
        const paper = await findOrCreatePaper(rec, want);
        if (paper.existed && want.length) {
          const { data } = await sb.from('papers').select('tags').eq('id', paper.id).single();
          const merged = [...new Set([...(data?.tags || []), ...want])];
          if (merged.length !== (data?.tags || []).length) check(await sb.from('papers').update({ tags: merged }).eq('id', paper.id));
        }
        // 4. project (new or existing), field, reading list
        if (d.project === '__new') {
          const title = (d.newProject || '').trim();
          const row = check(await sb.from('projects').insert({ title, status: 'idea', tags: want }).select('id').single());
          d.project = row.id; d.newProjectCreated = true;
        }
        if (d.project) {
          check(await sb.from('project_papers').upsert({ project_id: d.project, paper_id: paper.id, relation: d.relation, direct: !!d.direct },
            { onConflict: 'project_id,paper_id' }));
        }
        if (d.field) {
          const f = fields.find((x) => x.id === d.field);
          check(await sb.from('fields').update({ paper_ids: [...new Set([...(f.paper_ids || []), paper.id])],
            excluded_ids: (f.excluded_ids || []).filter((x) => x !== paper.id) }).eq('id', f.id));
        }
        if (d.toread) {
          check(await sb.from('paper_notes').upsert({ paper_id: paper.id, user_id: state.user.id, reading_status: 'to_read' }, { onConflict: 'paper_id,user_id' }));
        }
        m.close();
        const what = [d.project && (d.newProjectCreated ? 'linked to the new project' : 'linked to the project'), d.field && 'added to the field', d.toread && 'on your reading list'].filter(Boolean);
        toast(`${paper.existed ? 'Already in the library' : 'Added to the library'}${what.length ? '; ' + what.join(', ') : ''}`, 'ok', 5000);
        onDone(paper); resolve(paper);
      } catch (err) { fail(err, 'Add'); btn.disabled = false; btn.textContent = 'Add'; }
    };
  });
}

// Replace an "Add" button with a link to the paper once added.
export const addedLink = (btn, paper) => { btn.outerHTML = `<a class="button small" href="#/paper/${paper.id}">${paper.existed ? 'In library' : '✓ Added'} →</a>`; };
