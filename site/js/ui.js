// Small UI building blocks: modal dialogs and tag inputs.
import { esc, parseTags } from './util.js';

export function modal(title, bodyHtml, { wide = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="ghost close" aria-label="Close">✕</button></div>
      <div class="modal-body">${bodyHtml}</div>
    </div>`;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  wrap.querySelector('.close').onclick = close;
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(wrap);
  wrap.querySelector('input,textarea,select')?.focus();
  return { el: wrap.querySelector('.modal-body'), close };
}

export function confirmDialog(message) {
  return new Promise((resolve) => {
    const m = modal('Please confirm', `<p>${esc(message)}</p>
      <div class="row end"><button class="ghost" data-a="no">Cancel</button><button class="danger" data-a="yes">Confirm</button></div>`);
    m.el.querySelector('[data-a=no]').onclick = () => { m.close(); resolve(false); };
    m.el.querySelector('[data-a=yes]').onclick = () => { m.close(); resolve(true); };
  });
}

// Comma-separated tag input. Existing tags are shown as clickable chips below it
// (most used first, filtered by what is being typed); a click adds or removes one.
// allTags: tag names, or tag_counts rows ({ tag, n_papers, n_projects }).
// opts.suggested: [{ tag, existing, n, why }] shown first as “Suggested for this paper”.
export function tagInputHtml(name, tags = [], allTags = [], { suggested = [] } = {}) {
  const names = (allTags || []).map((t) => (typeof t === 'string' ? { tag: t, n: 0 } : { tag: t.tag, n: (t.n_papers || 0) + (t.n_projects || 0) }))
    .filter((t) => t.tag).sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag));
  return `<span class="tag-field"><input name="${name}" class="tag-input" value="${esc((tags || []).length ? tags.join(', ') + ', ' : '')}"
            placeholder="e.g. tp53, organoids, spatial transcriptomics" autocomplete="off">
          ${suggested.length ? `<span class="tag-sugg"><span class="muted small">Suggested for this paper:</span>
            ${suggested.map((x) => `<button type="button" class="tag-pick sugg ${x.existing ? '' : 'new'}" data-t="${esc(x.tag)}"
              title="${x.existing ? `Lab tag used ${x.n}×` : 'New tag'} · found in ${esc(x.why)}">${esc(x.tag)}${x.existing ? '' : ' <small>new</small>'}</button>`).join(' ')}</span>` : ''}
          ${names.length ? `<span class="tag-picks" data-tags="${esc(JSON.stringify(names.map((t) => t.tag)))}"></span>` : ''}
          <small class="muted">Comma-separated, or click existing tags below. Tags become concept nodes in the graph.</small></span>`;
}

const PICK_MAX = 40;
function renderPicks(field) {
  const input = field.querySelector('.tag-input'); const box = field.querySelector('.tag-picks');
  if (!input) return;
  const now = new Set(parseTags(input.value));
  field.querySelectorAll('.tag-sugg .tag-pick').forEach((b) => b.classList.toggle('on', now.has(b.dataset.t.toLowerCase())));
  if (!box) return;
  let all; try { all = JSON.parse(box.dataset.tags || '[]'); } catch { all = []; }
  const parts = input.value.split(/[,;]/);
  const frag = (parts[parts.length - 1] || '').trim().toLowerCase();
  const chosen = new Set(parseTags(parts.slice(0, -1).join(',')));
  const current = new Set(parseTags(input.value));
  const hits = all.filter((t) => !frag || t.toLowerCase().includes(frag));
  const showAll = field.dataset.all === '1';
  const shown = showAll ? hits : hits.slice(0, PICK_MAX);
  box.innerHTML = `<span class="muted small">Existing tags${frag ? ` matching “${esc(frag)}”` : ''}:</span> `
    + (shown.length ? shown.map((t) => `<button type="button" class="tag-pick ${current.has(t.toLowerCase()) || chosen.has(t.toLowerCase()) ? 'on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join(' ')
      : '<span class="muted small">none — a new tag will be created</span>')
    + (hits.length > shown.length ? ` <button type="button" class="tag-more" title="Show every tag">+ ${hits.length - shown.length} more</button>`
      : showAll && hits.length > PICK_MAX ? ' <button type="button" class="tag-more" data-less="1">− show fewer</button>' : '');
}
if (typeof document !== 'undefined' && !globalThis.__tagPickWired) {
  globalThis.__tagPickWired = true;
  new MutationObserver(() => document.querySelectorAll('.tag-field:not([data-wired])').forEach((f) => { f.dataset.wired = '1'; renderPicks(f); }))
    .observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('input', (e) => { const f = e.target.closest?.('.tag-field'); if (f && e.target.classList.contains('tag-input')) renderPicks(f); });
  document.addEventListener('click', (e) => {
    const more = e.target.closest?.('.tag-more');
    if (more) {
      e.preventDefault();
      const f = more.closest('.tag-field');
      f.dataset.all = more.dataset.less ? '' : '1';
      renderPicks(f);
      return;
    }
    const b = e.target.closest?.('.tag-pick'); if (!b) return;
    e.preventDefault();
    const f = b.closest('.tag-field'); const input = f.querySelector('.tag-input');
    const parts = input.value.split(/[,;]/);
    const typed = (parts[parts.length - 1] || '').trim();
    let tags = parseTags(parts.slice(0, -1).join(','));
    const t = b.dataset.t.toLowerCase();
    if (!typed && tags.includes(t)) tags = tags.filter((x) => x !== t);   // click again to remove
    else if (!tags.includes(t)) tags.push(t);
    input.value = tags.length ? tags.join(', ') + ', ' : '';
    input.focus(); renderPicks(f);
  });
}

export const readTags = (form, name = 'tags') => parseTags(form.elements[name]?.value);

export function formData(form) {
  const o = {};
  for (const el of form.elements) if (el.name) o[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  return o;
}
