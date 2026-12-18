// Tag clean-up: list tags with no biological meaning (MeSH check tags, publication
// types, countries…), let an admin review them, then remove the ticked ones from
// every paper, project and product. A backup of the old tags is downloaded first.
import { sb, state, check, fetchAll } from '../db.js';
import { esc, toast, fail, download } from '../util.js';
import { confirmDialog } from '../ui.js';
import { reviewTags, withoutTags } from '../tagclean.js';

const TABLES = [['papers', 'papers'], ['projects', 'projects'], ['products', 'products']];

export async function tagCleanView(root) {
  const counts = check(await sb.from('tag_counts').select('*'));
  const groups = reviewTags(counts);
  const isAdmin = state.profile?.role === 'admin';
  const total = counts.length;
  const flagged = groups.reduce((n, g) => n + g.tags.length, 0);

  root.innerHTML = `
    <div class="crumbs"><a href="#/admin">Admin</a> /</div>
    <h1>Tag clean-up</h1>
    <p class="muted">${total} tags in use; <b>${flagged}</b> look non-informative. Nothing is changed until you press
      <i>Remove ticked tags</i> and confirm. ${isAdmin ? '' : '<b>Only admins can remove tags.</b>'}</p>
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

  const form = root.querySelector('#tc');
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
    const btn = form.querySelector('#tc-go');
    btn.disabled = true; btn.textContent = 'Checking…';
    try {
      // find every row that carries a ticked tag
      const hits = [];
      for (const [table] of TABLES) {
        const rows = await fetchAll(table, 'id,tags').catch(() => []);
        for (const r of rows) { const next = withoutTags(r.tags, drop); if (next) hits.push({ table, id: r.id, tags: r.tags, next }); }
      }
      const n = (t) => hits.filter((h) => h.table === t).length;
      const list = [...drop].slice(0, 30).join(', ') + (drop.size > 30 ? `, … (${drop.size - 30} more)` : '');
      if (!(await confirmDialog(`Remove ${drop.size} tags (${list}) from ${n('papers')} papers, ${n('projects')} projects and ${n('products')} products? `
        + 'A backup file of the old tags will download first.'))) { btn.disabled = false; btn.textContent = 'Remove ticked tags'; return; }
      download(`tag-backup-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify({ removed: [...drop], rows: hits.map(({ table, id, tags }) => ({ table, id, tags })) }, null, 1), 'application/json');
      const prog = form.querySelector('#tc-prog');
      prog.hidden = false; prog.max = hits.length; prog.value = 0;
      btn.textContent = 'Removing…';
      let failed = 0;
      for (const h of hits) {
        const { error } = await sb.from(h.table).update({ tags: h.next }).eq('id', h.id);
        if (error) { failed++; console.warn('Tag clean-up', h.table, h.id, error.message); }
        prog.value++;
      }
      toast(failed ? `Removed from ${hits.length - failed} items; ${failed} failed: try again` : `Removed ${drop.size} tags from ${hits.length} items`, failed ? 'error' : 'ok', 7000);
      tagCleanView(root);
    } catch (err) { fail(err, 'Tag clean-up'); btn.disabled = false; btn.textContent = 'Remove ticked tags'; }
  };
}

const sum = (a, k) => a.reduce((n, x) => n + (x[k] || 0), 0);
