// Tag clean-up (admins):
//  1. Merge duplicate / near-identical tags (case, UK/US spelling, plural, hyphen,
//     word order; likely typos offered unticked), plus a manual merge.
//  2. Remove tags with no biological meaning (MeSH check tags, publication types…).
// Every change is previewed, confirmed, and preceded by a downloaded backup.
import { sb, state, check, fetchAll } from '../db.js';
import { esc, toast, fail, download, parseTags } from '../util.js';
import { confirmDialog, tagInputHtml, readTags } from '../ui.js';
import { reviewTags, withoutTags, findSimilarTags, renameTags } from '../tagclean.js';

const ROW_TABLES = ['papers', 'projects', 'products'];

export async function tagCleanView(root, { params = {} } = {}) {
  const tab = params.tab === 'remove' ? 'remove' : 'merge';
  const counts = check(await sb.from('tag_counts').select('*'));
  const isAdmin = state.profile?.role === 'admin';
  root.innerHTML = `
    <div class="crumbs"><a href="#/admin">Admin</a> /</div>
    <h1>Tag clean-up</h1>
    <p class="muted">${counts.length} tags in use. Nothing changes until you press the button at the bottom and confirm;
      a backup of the old tags downloads first. ${isAdmin ? '' : '<b>Only admins can change tags.</b>'}</p>
    <div class="tabs flat"><a href="#/tags?tab=merge" class="${tab === 'merge' ? 'active' : ''}">Merge duplicates</a>
      <a href="#/tags?tab=remove" class="${tab === 'remove' ? 'active' : ''}">Remove non-informative tags</a></div>
    <div id="tc-body"></div>`;
  const body = root.querySelector('#tc-body');
  const again = () => tagCleanView(root, { params: { tab } });
  if (tab === 'merge') mergePane(body, counts, isAdmin, again);
  else removePane(body, counts, isAdmin, again);
}

// Apply `change(tags) -> newTags | null` to every row of `tables`, after confirmation.
async function applyToRows({ tables, change, describe, backupName, btn, prog, busy }) {
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Checking…';
  try {
    const hits = [];
    for (const table of tables) {
      const rows = await fetchAll(table, 'id,tags').catch(() => []);
      for (const r of rows) { const next = change(r.tags); if (next) hits.push({ table, id: r.id, tags: r.tags, next }); }
    }
    const n = (t) => hits.filter((h) => h.table === t).length;
    const where = [`${n('papers')} papers`, `${n('projects')} projects`, `${n('products')} products`, tables.includes('fields') ? `${n('fields')} saved fields` : '']
      .filter(Boolean).join(', ');
    if (!hits.length) { toast('No paper, project or product carries these tags.', 'error'); btn.disabled = false; btn.textContent = label; return false; }
    if (!(await confirmDialog(`${describe} This changes ${where}. A backup file of the old tags will download first.`))) {
      btn.disabled = false; btn.textContent = label; return false;
    }
    download(`${backupName}-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify({ change: describe, rows: hits.map(({ table, id, tags }) => ({ table, id, tags })) }, null, 1), 'application/json');
    prog.hidden = false; prog.max = hits.length; prog.value = 0;
    btn.textContent = busy;
    let failed = 0;
    for (const h of hits) {
      const { error } = await sb.from(h.table).update({ tags: h.next }).eq('id', h.id);
      if (error) { failed++; console.warn('Tag clean-up', h.table, h.id, error.message); }
      prog.value++;
    }
    toast(failed ? `Updated ${hits.length - failed} items; ${failed} failed: try again` : `Updated ${hits.length} items`, failed ? 'error' : 'ok', 7000);
    return true;
  } catch (err) { fail(err, 'Tag clean-up'); btn.disabled = false; btn.textContent = label; return false; }
}

// ------------------------------------------------------------------ merge
function mergePane(body, counts, isAdmin, again) {
  const clusters = findSimilarTags(counts);
  const use = (t) => `<span class="muted small">${t.papers}${t.projects ? ` + ${t.projects} proj.` : ''}</span>`;
  body.innerHTML = `
    <form id="tm">
      <p class="muted">${clusters.length ? `<b>${clusters.length}</b> group${clusters.length === 1 ? '' : 's'} of tags look like the same term.` : 'No duplicate tags found.'}
        Ticked groups are certain matches (letter case, UK/US spelling, singular/plural, hyphen or space, word order).
        Unticked groups are possible matches (one letter apart, or run together); check them before ticking.
        Each tag in a group is replaced by the tag in the box on the right. You can edit it.</p>
      ${clusters.map((c, i) => `<div class="card tm-row">
        <label class="row tm-pick"><input type="checkbox" name="c" value="${i}" ${c.sure ? 'checked' : ''}></label>
        <div class="tm-tags">${c.tags.map((t) => `<span class="tm-tag">${esc(t.tag)} ${use(t)}</span>`).join('')}
          <div class="muted small">${esc(c.reason)}</div></div>
        <label class="tm-into">→ <input name="into-${i}" value="${esc(c.target)}" list="tm-dl-${i}" autocomplete="off">
          <datalist id="tm-dl-${i}">${c.tags.map((t) => `<option value="${esc(t.tag)}">`).join('')}</datalist></label>
      </div>`).join('')}
      <section class="card">
        <h3>Merge other tags by hand</h3>
        <p class="muted small">For synonyms the automatic check cannot see, e.g. <i>scrna-seq</i> and <i>single-cell rna sequencing</i>.</p>
        <label>Tags to merge ${tagInputHtml('manual', [], counts)}</label>
        <label>Into <input name="manualInto" placeholder="the tag to keep (existing or new)"></label>
      </section>
      <div class="card row wrap tc-bar"><span id="tm-sum"></span>
        ${isAdmin ? '<button class="primary" id="tm-go">Merge ticked tags</button>' : ''}</div>
      <progress id="tm-prog" hidden></progress>
    </form>`;
  const form = body.querySelector('#tm');
  const plan = () => {
    const map = new Map();
    for (const b of form.querySelectorAll('input[name=c]:checked')) {
      const c = clusters[+b.value];
      const into = parseTags(form.elements[`into-${b.value}`].value)[0];
      if (into) for (const t of c.tags) if (t.tag !== into) map.set(t.tag, into);
    }
    const into = parseTags(form.manualInto.value)[0];
    if (into) for (const t of readTags(form, 'manual')) if (t !== into) map.set(t, into);
    // a target that is itself being merged away follows its own target
    for (const [k, v] of map) { let x = v, guard = 0; while (map.has(x) && guard++ < 10) x = map.get(x); map.set(k, x); }
    return map;
  };
  const summary = () => {
    const map = plan();
    form.querySelector('#tm-sum').innerHTML = `<b>${map.size}</b> tags will be renamed into <b>${new Set(map.values()).size}</b>`;
    const go = form.querySelector('#tm-go'); if (go) go.disabled = !map.size;
  };
  form.addEventListener('input', summary);
  form.addEventListener('change', summary);
  form.addEventListener('click', () => setTimeout(summary, 0));   // tag-picker chips
  summary();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const map = plan();
    if (!map.size || !isAdmin) return;
    const groups = new Map();
    for (const [from, to] of map) (groups.get(to) || groups.set(to, []).get(to)).push(from);
    const text = [...groups].slice(0, 12).map(([to, from]) => `${from.join(', ')} → ${to}`).join('; ') + (groups.size > 12 ? `; … (${groups.size - 12} more)` : '');
    const done = await applyToRows({
      tables: [...ROW_TABLES, 'fields'], change: (tags) => renameTags(tags, map),
      describe: `Merge ${map.size} tags: ${text}.`, backupName: 'tag-merge-backup',
      btn: form.querySelector('#tm-go'), prog: form.querySelector('#tm-prog'), busy: 'Merging…',
    });
    if (done) again();
  };
}

// ------------------------------------------------------------------ remove
function removePane(body, counts, isAdmin, again) {
  const groups = reviewTags(counts);
  const flagged = groups.reduce((n, g) => n + g.tags.length, 0);
  body.innerHTML = `
    <p class="muted"><b>${flagged}</b> tags look non-informative.</p>
    ${flagged ? `<form id="tc">
      ${groups.map((g) => `<section class="card tc-group">
        <label class="row tc-head"><input type="checkbox" data-group="${g.key}" ${g.on ? 'checked' : ''}>
          <b>${esc(g.label)}</b> <span class="muted">&nbsp;· ${g.tags.length} tags · ${sum(g.tags, 'papers')} paper tags</span></label>
        <p class="muted small">${esc(g.why)}</p>
        <div class="tc-tags">${g.tags.map((t) => `<label class="tc-tag"><input type="checkbox" name="t" value="${esc(t.tag)}" data-g="${g.key}" ${g.on ? 'checked' : ''}>
          ${esc(t.tag)} <span class="muted small">${t.papers}${t.projects ? ` + ${t.projects} proj.` : ''}</span></label>`).join('')}</div>
      </section>`).join('')}
      <div class="card row wrap tc-bar"><span id="tc-sum"></span>
        ${isAdmin ? '<button class="primary danger" id="tc-go">Remove ticked tags</button>' : ''}</div>
      <progress id="tc-prog" hidden></progress>
    </form>` : '<div class="card">No non-informative tags found.</div>'}`;
  if (!flagged) return;

  const form = body.querySelector('#tc');
  const ticked = () => [...form.querySelectorAll('input[name=t]:checked')].map((b) => b.value);
  const byTag = new Map(counts.map((c) => [c.tag, c]));
  const summary = () => {
    const t = ticked();
    const uses = t.reduce((n, x) => n + (byTag.get(x)?.n_papers || 0), 0);
    form.querySelector('#tc-sum').innerHTML = `<b>${t.length}</b> tags ticked · used ${uses} times on papers`;
    const go = form.querySelector('#tc-go'); if (go) go.disabled = !t.length;
  };
  form.querySelectorAll('[data-group]').forEach((g) => (g.onchange = () => {
    form.querySelectorAll(`input[data-g="${g.dataset.group}"]`).forEach((b) => (b.checked = g.checked)); summary();
  }));
  form.querySelectorAll('input[name=t]').forEach((b) => (b.onchange = () => {
    const all = [...form.querySelectorAll(`input[data-g="${b.dataset.g}"]`)];
    const head = form.querySelector(`[data-group="${b.dataset.g}"]`);
    head.checked = all.every((x) => x.checked); head.indeterminate = !head.checked && all.some((x) => x.checked);
    summary();
  }));
  summary();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const drop = new Set(ticked());
    if (!drop.size || !isAdmin) return;
    const list = [...drop].slice(0, 30).join(', ') + (drop.size > 30 ? `, … (${drop.size - 30} more)` : '');
    const done = await applyToRows({
      tables: ROW_TABLES, change: (tags) => withoutTags(tags, drop),
      describe: `Remove ${drop.size} tags (${list}).`, backupName: 'tag-backup',
      btn: form.querySelector('#tc-go'), prog: form.querySelector('#tc-prog'), busy: 'Removing…',
    });
    if (done) again();
  };
}

const sum = (a, k) => a.reduce((n, x) => n + (x[k] || 0), 0);
