// Field trends from all indexed literature (OpenAlex counts). The library is only an
// optional comparison line, so these results are free of the library's selection bias.
import { sb, check, fetchAll } from '../db.js';
import { esc, fail, toast, fmtDate } from '../util.js';
import { heatmap, tableView } from './insights.js';
import { QuotaError, TECH_QUERIES, trendFilter, searchFilter, makeClient, shares, trend, yearRange, platformsOf,
  overviewData, techniquesData, platformsData, topicsData, geoData, whoData, venuesData, landmarksData } from '../fieldtrends.js';
import { findTechnologies, selectPapers } from '../analysis.js';
import { shortOa } from '../links.js';
import { addPaperDialog, addedLink } from './addbylink.js';

const regionName = (() => { try { const d = new Intl.DisplayNames(['en'], { type: 'region' }); return (c) => { try { return d.of(String(c).toUpperCase()); } catch { return c; } }; } catch { return (c) => c; } })();
const TREND = { rising: ['new', '▲ rising'], new: ['new', '★ new'], declining: ['rep', '▼ declining'], stable: ['ex', 'stable'] };
const trendPill = (t) => (TREND[t.label] ? `<span class="pill ${TREND[t.label][0]}" title="${t.ratio ? `share in the last 3 complete years ÷ first 3 years = ${t.ratio.toFixed(2)}` : ''}">${TREND[t.label][1]}</span>` : `<span class="muted small">${esc(t.label)}</span>`);
// "Papers" button for any row: lists the works behind it (filter = full OpenAlex filter).
const papersBtn = (filter, label) => `<button type="button" class="small ghost tr-pbtn" data-papers="${esc(filter)}" data-label="${esc(label)}" title="List the papers">📄 Papers</button>`;
const doiOf = (w) => (w.doi ? String(w.doi).replace(/^https?:\/\/doi\.org\//i, '').toLowerCase() : null);
const workToCand = (w) => ({ title: w.display_name, year: w.publication_year, journal: w.primary_location?.source?.display_name, doi: doiOf(w),
  authors: (w.authorships || []).map((x) => x.author?.display_name).filter(Boolean).map((n) => { const p = n.split(/\s+/); return p.length > 1 ? `${p.pop()}, ${p.join(' ')}` : n; }).join('; ') });
const workLi = (w, i, inLib) => `<li class="row between"><span><a target="_blank" rel="noopener" href="${esc(w.doi || 'https://openalex.org/' + shortOa(w.id))}">${esc(w.display_name)}</a>
  <div class="meta">${esc((w.authorships || []).slice(0, 3).map((x) => x.author?.display_name).join(', '))}${(w.authorships || []).length > 3 ? ' et al.' : ''} · ${w.publication_year || ''}
    · <i>${esc(w.primary_location?.source?.display_name || '')}</i> · ${(w.cited_by_count || 0).toLocaleString()} citations</div></span>
  ${inLib ? '<span class="pill ex">in library</span>' : `<button type="button" class="small" data-addw="${i}">Add</button>`}</li>`;

// One click handler for every Papers button on the page.
function wirePapers(out, oa) {
  let libDois = null;
  const libraryDois = async () => (libDois ||= fetchAll('papers', 'doi').then((r) => new Set(r.map((p) => p.doi).filter(Boolean).map((d) => d.toLowerCase()))).catch(() => new Set()));
  out.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-papers]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    // the drawer goes right after the button's table row, or after its block
    const tr = b.closest('tr');
    let drawer = b._drawer;
    if (drawer) { drawer.remove(); b._drawer = null; b.classList.remove('active'); return; }
    if (tr) {
      drawer = document.createElement('tr');
      drawer.className = 'tr-drawer';
      drawer.innerHTML = `<td colspan="${tr.children.length}"><div class="tr-plist"></div></td>`;
      tr.after(drawer);
    } else {
      drawer = document.createElement('div');
      drawer.className = 'tr-drawer card';
      drawer.innerHTML = '<div class="tr-plist"></div>';
      (b.closest('li, p, .tr-topic-btns') || b).after(drawer);
    }
    b._drawer = drawer; b.classList.add('active');
    const box = drawer.querySelector('.tr-plist');
    const st = { sort: 'cited_by_count:desc', page: 1, items: [] };
    const load = async () => {
      box.querySelector('.tr-more')?.remove();
      box.insertAdjacentHTML('beforeend', '<p class="loading small">Loading papers…</p>');
      try {
        const [res, have] = await Promise.all([oa.works(b.dataset.papers, { sort: st.sort, page: st.page }), libraryDois()]);
        box.querySelector('.loading')?.remove();
        const start = st.items.length;
        st.items.push(...res.results);
        if (st.page === 1) {
          box.innerHTML = `<div class="row wrap small tr-phead"><b>${esc(b.dataset.label)}</b> · ${res.count.toLocaleString()} works ·
            <a href="#" data-sort="cited_by_count:desc" class="tag ${st.sort.startsWith('cited') ? 'active' : ''}">most cited</a>
            <a href="#" data-sort="publication_date:desc" class="tag ${st.sort.startsWith('publication') ? 'active' : ''}">newest</a></div><ol class="list small tr-works"></ol>`;
          box.querySelectorAll('[data-sort]').forEach((a) => (a.onclick = (ev) => { ev.preventDefault(); st.sort = a.dataset.sort; st.page = 1; st.items = []; box.innerHTML = ''; load(); }));
        }
        box.querySelector('.tr-works').insertAdjacentHTML('beforeend', res.results.map((w, k) => workLi(w, start + k, doiOf(w) && have.has(doiOf(w)))).join('')
          || '<li class="muted">None</li>');
        if (st.items.length < res.count && st.items.length < 100) box.insertAdjacentHTML('beforeend', '<button type="button" class="small tr-more">Show 10 more</button>');
        box.querySelector('.tr-more')?.addEventListener('click', () => { st.page++; load(); });
        box.querySelectorAll('[data-addw]:not([data-wired])').forEach((btn) => {
          btn.dataset.wired = '1';
          btn.onclick = () => addPaperDialog(workToCand(st.items[+btn.dataset.addw]), { onDone: (paper) => addedLink(btn, paper) });
        });
      } catch (err) { box.querySelector('.loading')?.remove(); box.insertAdjacentHTML('beforeend', `<p class="error small">${esc(err.message)}</p>`); }
    };
    load();
  });
}

const pct = (x) => (x == null ? '–' : `${(x * 100).toFixed(x < 0.01 ? 2 : x < 0.1 ? 1 : 0)}%`);

export async function trendsView(root, { params }) {
  const fields = check(await sb.from('fields').select('*').order('name')).filter((f) => f.keywords);
  const y = new Date().getFullYear();
  const f0 = fields.find((f) => f.id === params.field);
  root.innerHTML = `
    <div class="page-head"><h1>Field trends <small class="muted">all published literature</small></h1></div>
    <p class="muted small">Counts over everything OpenAlex indexes (articles, reviews and preprints; ~250 million works), not a sample and not your library,
      so these trends are free of the library's selection bias. A paper belongs to the field when its title or abstract matches the field terms.
      Trends compare <b>shares of the field</b> (not raw counts, since the whole literature grows every year) in the last 3 complete years against the first 3.
      Counts reflect titles and abstracts, so methods named only in full text are missed.</p>
    <form id="tf" class="card xf">
      <label>Saved field<select name="field"><option value="">—</option>${fields.map((f) => `<option value="${f.id}" ${f.id === params.field ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>
      <label>Field terms <small class="muted">comma = or; words in a term = and; "phrase"</small>
        <input name="q" value="${esc(params.q || f0?.keywords || '')}" placeholder='e.g. ecDNA, "extrachromosomal DNA"' style="min-width:320px" required></label>
      <label>From<input name="from" type="number" value="${params.from || y - 14}" style="width:90px"></label>
      <label>To<input name="to" type="number" value="${params.to || y}" style="width:90px"></label>
      <label class="row"><input type="checkbox" name="lib" ${params.lib === '0' ? '' : 'checked'}> Also show my library's papers in this field</label>
      <button class="primary">Analyse the literature</button>
      <button type="button" class="ghost" id="tf-bg" title="Fetch everything on the lab's server side; you can close the tab">Run in background</button>
    </form>
    <section class="card tr-jobs" id="tr-jobs" hidden></section>
    <div id="tr-out"></div>
    <div id="viz-tip" class="viz-tip" hidden></div>`;
  const form = root.querySelector('#tf');
  form.field.onchange = () => { const f = fields.find((x) => x.id === form.field.value); if (f) form.q.value = f.keywords; };
  form.onsubmit = (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    const qs = new URLSearchParams({ q: d.q, from: d.from, to: d.to, lib: d.lib ? '1' : '0', ...(d.field ? { field: d.field } : {}) });
    if (location.hash === `#/trends?${qs}`) run(root, d); else location.hash = `#/trends?${qs}`;
  };
  form.querySelector('#tf-bg').onclick = async () => {
    const d = Object.fromEntries(new FormData(form));
    if (!d.q.trim()) { form.q.focus(); return; }
    try {
      check(await sb.from('trend_jobs').insert({ q: d.q.trim(), year_from: +d.from, year_to: +d.to }));
      toast('Queued. A scheduled GitHub job picks it up, usually within 15 minutes to a few hours; you can close this tab.', 'ok', 8000);
      jobsList(root);
    } catch (err) { fail(err, /trend_jobs/.test(err.message) ? 'Run in background (re-run the latest supabase/schema.sql first)' : 'Run in background'); }
  };
  jobsList(root);
  if (params.q) run(root, { q: params.q, from: params.from || y - 14, to: params.to || y, lib: params.lib !== '0', field: params.field });
}

// Background analyses: queued here, run by the GitHub job "Trend analyses" (scripts/trend-jobs.mjs),
// which saves every OpenAlex answer to the lab's shared store. Opening a finished one is then instant.
async function jobsList(root) {
  const el = root.querySelector('#tr-jobs');
  const { data, error } = await sb.from('trend_jobs').select('*').order('requested_at', { ascending: false }).limit(10);
  if (error || !data?.length) { el.hidden = true; return; }
  const label = { queued: 'queued', running: 'running', done: 'ready', failed: 'failed', waiting: 'waiting for OpenAlex' };
  el.hidden = false;
  el.innerHTML = `<h3>Background analyses</h3>
    <p class="muted small">Run by a scheduled GitHub job, so they continue after you close the tab; results are saved for the whole lab.
      GitHub starts scheduled jobs late when it is busy, so a queued analysis can wait from 15 minutes to a few hours.</p>
    <table class="tbl small"><thead><tr><th>Field terms</th><th>Years</th><th>Status</th><th>Requested</th><th></th></tr></thead><tbody>
    ${data.map((j) => `<tr><td>${esc(j.q)}</td><td>${j.year_from}–${j.year_to}</td>
      <td><span class="pill ${j.status === 'done' ? 'new' : j.status === 'failed' ? 'rep' : ''}">${label[j.status] || esc(j.status)}</span>
        ${j.total ? `<span class="muted">${j.done || 0}/${j.total}</span>` : ''} ${j.message ? `<div class="muted">${esc(j.message)}</div>` : ''}
        ${j.status === 'queued' && Date.now() - new Date(j.requested_at) > 6 * 3600e3 ? `<div class="error">Not picked up after ${Math.floor((Date.now() - new Date(j.requested_at)) / 3600e3)} h: the background runner is probably not set up
          (repository secret <code>SUPABASE_SERVICE_KEY</code>). You can run it in this tab with “Analyse the literature” meanwhile.</div>` : ''}</td>
      <td>${fmtDate(j.requested_at)}</td>
      <td>${j.status === 'done' ? `<a class="button small" href="#/trends?${new URLSearchParams({ q: j.q, from: j.year_from, to: j.year_to, lib: '1' })}">Open</a>` : ''}
        <button type="button" class="ghost small" data-deljob="${j.id}" title="Remove from the list">✕</button></td></tr>`).join('')}</tbody></table>`;
  el.querySelectorAll('[data-deljob]').forEach((b) => (b.onclick = async () => {
    try { check(await sb.from('trend_jobs').delete().eq('id', b.dataset.deljob)); jobsList(root); } catch (err) { fail(err, 'Remove'); }
  }));
  if (data.some((j) => j.status === 'queued' || j.status === 'running' || j.status === 'waiting')) {
    clearTimeout(el._t); el._t = setTimeout(() => { if (el.isConnected) jobsList(root); }, 30000);
  }
}

// The lab's shared store of OpenAlex answers (table oa_cache). Missing table (schema.sql
// not re-run) or any error: the page simply fetches from OpenAlex as before.
const sharedStore = { error: null };
const remoteStore = {
  async getMany(keys) {
    const { data, error } = await sb.from('oa_cache').select('key,body,expires_at').in('key', keys);
    if (error) { sharedStore.error = error.message; throw error; }
    return new Map(data.map((r) => [r.key, r]));
  },
  async putMany(rows) {
    const { error } = await sb.from('oa_cache').upsert(rows, { onConflict: 'key' });
    if (error) { sharedStore.error = error.message; throw error; }
  },
};

async function run(root, d) {
  const out = root.querySelector('#tr-out');
  const from = +d.from, to = +d.to, years = yearRange(from, to);
  const base = trendFilter({ keywords: d.q, from, to });
  if (!base) { out.innerHTML = '<p class="error">Enter field terms.</p>'; return; }
  // One OpenAlex request at a time, 0.5 s apart, so OpenAlex does not block the page.
  // Answers are cached in this browser for 3 days, so reopening a field is instant.
  // A progress bar (with time left, and any pause OpenAlex asks for) is refreshed every second.
  const t0 = Date.now();
  let last = { queued: 0, done: 0, cached: 0, pausedUntil: 0 }, timer = null;
  const drawProgress = () => {
    const el = out.querySelector('#tr-status');
    if (!el || !el.isConnected) { clearInterval(timer); timer = null; return; }
    const { queued, done, cached, saved = 0, looking = 0, pausedUntil, blockedUntil } = last;
    const total = done + queued;
    const bar = el.querySelector('progress');
    if (blockedUntil > Date.now()) {          // OpenAlex said to come back much later: say so plainly, no countdown
      clearInterval(timer); timer = null;
      el.hidden = false;
      el.querySelector('.tr-ptext').innerHTML = `<span class="error">${esc(new QuotaError(blockedUntil).message)}</span>`;
      el.querySelector('.tr-eta').textContent = '';
      return;
    }
    if (!queued && looking) {
      el.hidden = false;
      el.querySelector('.tr-ptext').textContent = `Checking the lab's saved results for ${looking} answers…`;
      return;
    }
    if (!queued) {
      clearInterval(timer); timer = null;
      el.querySelector('.tr-ptext').textContent = `Done in ${Math.round((Date.now() - t0) / 1000)} s: ${saved} answers from the lab's saved results, ${cached} from this browser, ${done} new from OpenAlex (now saved for the lab).`
        + (sharedStore.error ? ` Saved results are not available (${sharedStore.error}); re-run the latest supabase/schema.sql.` : '');
      el.querySelector('.tr-eta').textContent = '';
      bar.max = 1; bar.value = 1;
      setTimeout(() => { if (!last.queued && !out.querySelector('.tr-libnote')?.textContent.includes('Loading')) el.hidden = true; }, 5000);
      return;
    }
    el.hidden = false;
    bar.max = total; bar.value = done;
    const perReq = done >= 3 ? (Date.now() - t0) / done : 900;
    const wait = Math.max(0, pausedUntil - Date.now());
    el.querySelector('.tr-ptext').textContent = wait
      ? `OpenAlex asked the page to slow down: waiting ${Math.ceil(wait / 1000)} s, then continuing (${done} of ${total} requests done).`
      : `Fetching from OpenAlex, one request every 0.5 s: ${done} of ${total} requests done${saved ? ` (${saved} more answers came from the lab's saved results)` : ''}.`;
    el.querySelector('.tr-eta').textContent = `about ${Math.max(1, Math.round((queued * perReq + wait) / 1000))} s left`;
  };
  const oa = makeClient({ pace: globalThis.__OA_PACE_MS ?? 500, remote: remoteStore, onProgress: (p) => {
    last = p;
    if (!timer && p.queued && !p.blockedUntil) timer = setInterval(drawProgress, 1000);
    drawProgress();
  } });
  // per-section counter in each section's loading line
  const scoped = (id) => {
    const c = { req: 0, done: 0 };
    const tick = () => { const l = out.querySelector(`#${id} .loading`); if (l) l.textContent = `Counting… ${c.done} of ${c.req} requests for this section done`; };
    const wrap = (fn) => async (...a) => { c.req++; tick(); try { return await fn(...a); } finally { c.done++; tick(); } };
    return { ...oa, groupBy: wrap(oa.groupBy), years: wrap(oa.years), yearsAll: wrap(oa.yearsAll), count: wrap(oa.count), top: wrap(oa.top) };
  };
  const sec = (id, title) => `<section class="card" id="${id}"><h2>${title}</h2><div class="loading">Counting…</div></section>`;
  out.innerHTML = `<p class="small muted">OpenAlex filter: <code>${esc(base)}</code></p>
    <div class="tr-progress" id="tr-status"><div class="row between small"><span class="tr-ptext">Starting…</span><span class="tr-eta muted"></span></div><progress value="0" max="1"></progress>
      <div class="small muted tr-libnote" hidden></div></div>
    ${sec('tr-overview', 'Size and growth')}${sec('tr-tech', 'Techniques over time')}${sec('tr-topics', 'Topics over time')}
    ${sec('tr-geo', 'Countries')}${sec('tr-who', 'Leading institutions and authors (last 5 years)')}${sec('tr-venues', 'Where it is published')}${sec('tr-land', 'Landmark papers')}`;
  const box = (id) => out.querySelector(`#${id}`);
  wirePapers(out, oa);
  if (oa.blockedUntil()) { last = { ...last, blockedUntil: oa.blockedUntil() }; drawProgress(); }   // still blocked from an earlier run
  // A failed section keeps its heading, says why, and offers Retry (answers already fetched are cached).
  const failBox = (id, err, retry) => {
    const el = box(id);
    el.querySelector('.loading')?.remove();
    el.querySelector('.tr-fail')?.remove();
    const msg = String(err?.message || err);
    el.insertAdjacentHTML('beforeend', `<p class="error tr-fail">${esc(/^OpenAlex/.test(msg) ? msg : 'OpenAlex: ' + msg)}
      ${retry ? ' <button type="button" class="small">Retry</button>' : ''}</p>`);
    const b = el.querySelector('.tr-fail button');
    if (b) b.onclick = () => { el.querySelector('.tr-fail').remove(); el.insertAdjacentHTML('beforeend', '<div class="loading">Counting…</div>'); retry(); };
  };
  const section = (id, fn) => { const go = () => fn().catch((err) => failBox(id, err, go)); go(); };

  // Library papers in this field (optional comparison). Loaded alongside the OpenAlex
  // counts, not before them, and only the columns needed (not the stored OpenAlex
  // metadata, which is large); its progress shows under the bar.
  const libNote = (html) => { const n = out.querySelector('.tr-libnote'); if (n) { n.hidden = !html; n.innerHTML = html || ''; } };
  let libP = Promise.resolve(null);
  if (d.lib) {
    libNote('Loading your library\'s papers for the comparison…');
    libP = fetchAll('papers', 'id,title,abstract,year,tags,oa_year:oa_meta->year')
      .then((rows) => {
        const lib = selectPapers(rows.map((p) => ({ ...p, oa_meta: p.oa_year != null ? { year: +p.oa_year } : null })), { keywords: d.q, year_from: from, year_to: to });
        libNote(`Your library: ${rows.length.toLocaleString()} papers loaded, ${lib.length} in this field.`);
        return lib;
      })
      .catch((err) => { libNote(`<span class="error">Library comparison skipped: ${esc(err.message || err)}</span>`); return null; });
  }

  // ---- overview
  let fieldYears;
  try {
    const { fy, ay } = await overviewData(scoped('tr-overview'), d.q);
    fieldYears = fy;
    const total = years.reduce((s, yy) => s + (fy.get(yy) || 0), 0);
    const perMillion = years.map((yy) => (ay.get(yy) ? ((fy.get(yy) || 0) / ay.get(yy)) * 1e6 : null));
    const t = trend(perMillion.map((v) => (v == null ? null : v / 1e6)), years);
    box('tr-overview').innerHTML = `<h2>Size and growth</h2>
      <p><b>${total.toLocaleString()}</b> works in ${from}–${to}. As a share of all published literature the field is ${trendPill(t)}
        ${t.ratio ? `(${t.ratio.toFixed(2)}× its share of ${years[0]}–${years[2]})` : ''}.
        <span class="tr-libsent"></span></p>
      ${bars(years, years.map((yy) => fy.get(yy) || 0), 'works per year')}
      ${bars(years, perMillion.map((v) => (v == null ? 0 : Math.round(v))), 'per million works published that year (corrects for the growth of all science)')}
      ${tableView(['Year', 'Works', 'Per million works'], years.map((yy, i) => [yy, fy.get(yy) || 0, perMillion[i] == null ? '' : Math.round(perMillion[i])]))}`;
    libP.then((lib) => { const sp = box('tr-overview').querySelector('.tr-libsent');
      if (lib && sp) sp.innerHTML = `Your library has <b>${lib.length}</b> papers matching these terms (${pct(lib.length / (total || 1))} of the field).`; });
  } catch (err) {
    failBox('tr-overview', err, () => run(root, d));
    // the other sections are scaled by the field's yearly counts, so they cannot start without them
    for (const id of ['tr-tech', 'tr-topics', 'tr-geo', 'tr-who', 'tr-venues', 'tr-land']) {
      const l = box(id)?.querySelector('.loading');
      if (l) l.outerHTML = '<p class="muted small">Not started: this needs the field\'s yearly counts from “Size and growth” above.</p>';
    }
    return;
  }

  // ---- techniques
  // queued smallest first so most of the page fills in while the ~45 technique counts run
  section('tr-geo', () => geography(box('tr-geo'), scoped('tr-geo'), d.q, from, to));
  section('tr-who', () => who(box('tr-who'), scoped('tr-who'), d.q, to));
  section('tr-venues', () => venues(box('tr-venues'), scoped('tr-venues'), d.q, from, to));
  section('tr-land', () => landmarks(box('tr-land'), scoped('tr-land'), d.q, from, to));
  section('tr-topics', () => topics(box('tr-topics'), scoped('tr-topics'), d.q, from, to, base, fieldYears, years));
  section('tr-tech', async () => techniques(box('tr-tech'), scoped('tr-tech'), d.q, base, fieldYears, years, await libP));
}

function bars(years, vals, caption) {
  const max = Math.max(1, ...vals), W = Math.min(820, 40 + years.length * 34), H = 110, bw = (W - 40) / years.length;
  return `<div class="hm-wrap"><svg class="barchart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(caption)}">
    ${vals.map((v, i) => { const h = v ? Math.max(2, (v / max) * (H - 30)) : 0; return `<rect class="bar" x="${34 + i * bw + 2}" y="${H - 18 - h}" width="${bw - 4}" height="${h}" rx="2"><title>${years[i]}: ${v.toLocaleString()}</title></rect>`; }).join('')}
    ${years.map((yy, i) => (i % Math.ceil(years.length / 10) ? '' : `<text class="ax" x="${34 + i * bw + bw / 2}" y="${H - 4}" text-anchor="middle">${yy}</text>`)).join('')}
    <text class="ax" x="2" y="12">${max.toLocaleString()}</text></svg></div><p class="muted small">${esc(caption)}</p>`;
}

const strip = (sh, years) => {
  const mx = Math.max(...sh.filter((v) => v != null), 0);
  return `<svg width="${years.length * 9}" height="12" class="strip">${sh.map((v, i) => { const s = v && mx ? Math.min(7, 1 + Math.floor((v / mx) * 6.99)) : 0;
    return `<rect class="hm-cell s${s}" x="${i * 9}" y="0" width="8" height="12"><title>${years[i]}: ${pct(v)} of the field</title></rect>`; }).join('')}</svg>`;
};

async function techniques(el, oa, q, base, fieldYears, years, lib) {
  const rows = (await techniquesData(oa, q)).map(({ name, ys }) => {
    const total = years.reduce((s, y) => s + (ys.get(y) || 0), 0);
    const sh = shares(ys, fieldYears, years);
    return { name, total, sh, t: trend(sh, years) };
  });
  const fieldTotal = years.reduce((s, y) => s + (fieldYears.get(y) || 0), 0);
  const libT = lib ? new Map(findTechnologies(lib).map((t) => [t.name, t.n / (lib.length || 1)])) : null;
  const used = rows.filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
  const order = { new: 0, rising: 1, stable: 2, declining: 3 };
  el.innerHTML = `<h2>Techniques over time</h2>
    <p class="muted small">Works in the field whose title or abstract names each technique (queries listed under each row). Share = technique works ÷ field works that year.
      Sorted by total; trend compares the share in the last 3 complete years with the first 3.${libT ? ' “Your library” = share of your papers in this field naming the technique (title and abstract).' : ''}
      Click a row for its platforms.</p>
    <div class="row wrap small">Show: <a href="#" class="tag active" data-sort="total">most used</a><a href="#" class="tag" data-sort="trend">rising first</a></div>
    <table class="tbl tech-tbl tr-tech"><thead><tr><th>Technique</th><th>Works</th><th>Share of field</th><th>${years[0]}–${years.at(-1)}</th><th>Trend</th>${libT ? '<th>Your library</th>' : ''}</tr></thead>
    <tbody>${used.map((r) => `<tr class="tech-row" data-name="${esc(r.name)}" data-total="${r.total}" data-trend="${order[r.t.label] ?? 9}${(9 - (r.t.ratio || 0)).toFixed(3)}"><td><b>${esc(r.name)}</b></td>
      <td>${r.total.toLocaleString()}</td><td>${pct(r.total / (fieldTotal || 1))}</td><td>${strip(r.sh, years)}</td><td>${trendPill(r.t)}</td>
      ${libT ? `<td>${pct(libT.get(r.name) || 0)}</td>` : ''}</tr>
      <tr class="tech-detail" hidden><td colspan="${libT ? 6 : 5}"><p class="small muted">Query: <code>${esc(TECH_QUERIES[r.name])}</code> ${papersBtn(`${base},${searchFilter(TECH_QUERIES[r.name])}`, r.name)}</p><div class="plat-out"></div></td></tr>`).join('')}</tbody></table>
    ${rows.filter((r) => !r.total).length ? `<p class="muted small">Not found in this field: ${rows.filter((r) => !r.total).map((r) => esc(r.name)).join(', ')}.</p>` : ''}`;
  el.querySelectorAll('[data-sort]').forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    el.querySelectorAll('[data-sort]').forEach((x) => x.classList.toggle('active', x === a));
    const tb = el.querySelector('tbody');
    const pairs = [...tb.querySelectorAll('.tech-row')].map((r) => [r, r.nextElementSibling]);
    pairs.sort(([x], [z]) => (a.dataset.sort === 'total' ? +z.dataset.total - +x.dataset.total : x.dataset.trend.localeCompare(z.dataset.trend)));
    for (const [r, d] of pairs) tb.append(r, d);
  }));
  el.querySelectorAll('.tech-row').forEach((tr) => (tr.onclick = async () => {
    const det = tr.nextElementSibling; det.hidden = !det.hidden;
    const pout = det.querySelector('.plat-out');
    if (det.hidden || pout.dataset.done) return;
    pout.dataset.done = '1';
    if (!platformsOf(tr.dataset.name).length) { pout.innerHTML = '<p class="muted small">No platforms catalogued for this technique.</p>'; return; }
    pout.innerHTML = '<p class="loading">Counting platforms…</p>';
    try {
      const prow = (await platformsData(oa, q, tr.dataset.name)).map((p) => {
        const sh = shares(p.ys, fieldYears, years);
        return { ...p, total: years.reduce((s, y) => s + (p.ys.get(y) || 0), 0), sh, t: trend(sh, years) };
      });
      const all = prow.reduce((s, p) => s + p.total, 0);
      pout.innerHTML = `<table class="tbl"><thead><tr><th>Platform</th><th>Works</th><th>Share of platform mentions</th><th>Over time</th><th>Trend</th></tr></thead><tbody>
        ${prow.sort((a, b) => b.total - a.total).map((p) => `<tr><td>${esc(p.name)} <span class="muted small">${esc(p.vendor)}</span> ${p.total ? papersBtn(`${base},${searchFilter(p.q)}`, p.name) : ''}</td><td>${p.total.toLocaleString()}</td>
          <td>${pct(p.total / (all || 1))}</td><td>${strip(p.sh, years)}</td><td>${p.total ? trendPill(p.t) : ''}</td></tr>`).join('')}</tbody></table>`;
    } catch (err) { pout.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  }));
}

async function topics(el, oa, q, from, to, base, fieldYears, years) {
  const rows = (await topicsData(oa, q, from, to)).map((g) => {
    const sh = shares(g.ys, fieldYears, years);
    return { label: g.name, key: g.id, total: g.count, sh, t: trend(sh, years) };
  });
  const hm = heatmap({
    rows, cols: years.map((y) => ({ label: String(y) })), values: rows.map((r) => r.sh.map((v) => v || 0)),
    rowLabel: (r) => `${r.label} ${r.t.label === 'rising' || r.t.label === 'new' ? '▲' : r.t.label === 'declining' ? '▼' : ''}`,
    fmt: (v) => pct(v), tipFn: (i, j) => `<b>${esc(rows[i].label)}</b><br>${years[j]}: ${pct(rows[i].sh[j])} of the field`,
  });
  el.innerHTML = `<h2>Topics over time</h2>
    <p class="muted small">The field's 15 largest OpenAlex topics (each work's primary topic); colour = share of the field's works that year. ▲ rising / ▼ declining share.</p>
    ${hm.html}
    <p class="small tr-topic-btns">List papers by topic: ${rows.map((r) => papersBtn(`${base},primary_topic.id:${r.key}`, r.label).replace('📄 Papers', esc(r.label))).join(' ')}</p>
    ${tableView(['Topic', 'Works', 'Trend', ...years], rows.map((r) => [r.label, r.total, r.t.label, ...r.sh.map((v) => pct(v))]))}`;
  hm.bind(el);
}

// Countries: growth judged on absolute output (works per period), not share.
// Periods are complete calendar years only, so a part-year does not read as decline.
async function geography(el, oa, q, from, to) {
  const { lastFull, e0, e1, l0, l1, recent, all, e, l, perYear } = await geoData(oa, q, from, to);
  const M = (g) => new Map(g.map((x) => [x.key, x.count]));
  const E = M(e), L = M(l), Y = perYear.map(M);
  const tot = (g) => g.reduce((s, x) => s + x.count, 0);
  const te = tot(e), tl = tot(l);
  const fieldRatio = te ? tl / te : null;
  const code = (k) => String(k).split('/').pop();
  const n = (v) => (v || 0).toLocaleString();
  el.innerHTML = `<h2>Countries</h2>
    <p class="muted small">Works with at least one author affiliated in each country (whole counting, so a paper can count for several countries).
      <b>Change</b> compares the number of works in ${e0}–${e1} with ${l0}–${l1} (complete years only): ▲ growing at ≥1.5×, ▼ shrinking at ≤0.67×.
      ${fieldRatio ? `For reference, all country assignments in the field changed ${fieldRatio.toFixed(2)}× over the same periods.` : ''}
      Share = the country's works ÷ all country assignments in that period.</p>
    <div class="hm-wrap"><table class="tbl tr-geo-tbl"><thead><tr><th>Country</th><th>Works ${from}–${to}</th>
      <th>${e0}–${e1}<br><span class="muted small">works (share)</span></th><th>${l0}–${l1}<br><span class="muted small">works (share)</span></th><th>Change</th>
      ${recent.map((y) => `<th>${y}${y > lastFull ? '*' : ''}</th>`).join('')}</tr></thead><tbody>
      ${all.slice(0, 20).map((g) => {
        const ne = E.get(g.key) || 0, nl = L.get(g.key) || 0;
        const r = ne ? nl / ne : null;
        const pill = !ne ? (nl ? '<span class="pill new">new</span>' : '') : r >= 1.5 ? `<span class="pill new">▲ ${r.toFixed(1)}×</span>`
          : r <= 0.67 ? `<span class="pill rep">▼ ${r.toFixed(2)}×</span>` : `<span class="muted small">${r.toFixed(2)}×</span>`;
        return `<tr><td>${esc(regionName(code(g.key)))} ${papersBtn(`${trendFilter({ keywords: q, from, to })},authorships.countries:${code(g.key)}`, `${regionName(code(g.key))}, ${from}–${to}`)}</td><td>${n(g.count)}</td>
          <td>${n(ne)} <span class="muted small">(${pct(ne / (te || 1))})</span></td><td>${n(nl)} <span class="muted small">(${pct(nl / (tl || 1))})</span></td>
          <td>${pill}</td>${Y.map((m) => `<td>${n(m.get(g.key))}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div>
    ${to > lastFull ? `<p class="muted small">* ${to} is not complete yet; it is shown but not used for Change.</p>` : ''}`;
}

async function who(el, oa, q, to) {
  const { f, inst, au } = await whoData(oa, q, to);
  el.innerHTML = `<h2>Leading institutions and authors (${to - 4}–${to})</h2>
    <p class="muted small">By number of works in the field (any author position). Counts measure output, not influence; OpenAlex author disambiguation is imperfect.</p>
    <div class="grid-2"><table class="tbl"><thead><tr><th>Institution</th><th>Works</th></tr></thead><tbody>${inst.filter((g) => g.name).slice(0, 20).map((g) => `<tr><td>${esc(g.name)} ${papersBtn(`${f},authorships.institutions.id:${shortOa(g.key)}`, `${g.name}, ${to - 4}–${to}`)}</td><td>${g.count}</td></tr>`).join('')}</tbody></table>
    <table class="tbl"><thead><tr><th>Author</th><th>Works</th></tr></thead><tbody>${au.filter((g) => g.name).slice(0, 20).map((g) => `<tr><td><a target="_blank" rel="noopener" href="https://openalex.org/${esc(shortOa(g.key))}">${esc(g.name)}</a> ${papersBtn(`${f},authorships.author.id:${shortOa(g.key)}`, `${g.name}, ${to - 4}–${to}`)}</td><td>${g.count}</td></tr>`).join('')}</tbody></table></div>`;
}

async function venues(el, oa, q, from, to) {
  const { base, src, type } = await venuesData(oa, q, from, to);
  const tot = type.reduce((s, x) => s + x.count, 0);
  el.innerHTML = `<h2>Where it is published</h2>
    <p class="small">${type.map((t) => `${esc(t.name || t.key)}: <b>${pct(t.count / (tot || 1))}</b> ${papersBtn(`${base},type:${String(t.key).split('/').pop()}`, t.name || t.key)}`).join(' · ')}</p>
    <table class="tbl"><thead><tr><th>Journal / server</th><th>Works</th></tr></thead><tbody>${src.filter((g) => g.name).slice(0, 15).map((g) => `<tr><td>${esc(g.name)} ${papersBtn(`${base},primary_location.source.id:${shortOa(g.key)}`, g.name)}</td><td>${g.count.toLocaleString()}</td></tr>`).join('')}</tbody></table>`;
}

async function landmarks(el, oa, q, from, to) {
  const { bins, res } = await landmarksData(oa, q, from, to);
  el.innerHTML = `<h2>Landmark papers</h2>
    <p class="muted small">The three most-cited works in the field in each period. Older papers have had longer to collect citations, so compare within a period.</p>
    ${bins.map(([a, b], i) => `<h3>${a}–${b}</h3><ul class="list small">${res[i].map((w, k) => `<li class="row between"><span><a target="_blank" rel="noopener" href="${esc(w.doi || 'https://openalex.org/' + shortOa(w.id))}">${esc(w.display_name)}</a>
      <div class="meta">${esc((w.authorships || []).slice(0, 3).map((x) => x.author?.display_name).join(', '))}${(w.authorships || []).length > 3 ? ' et al.' : ''} · ${w.publication_year}
        · <i>${esc(w.primary_location?.source?.display_name || '')}</i> · ${w.cited_by_count.toLocaleString()} citations</div></span>
      <button class="small" data-land="${i}:${k}">Add</button></li>`).join('') || '<li class="muted">None</li>'}</ul>`).join('')}`;
  el.querySelectorAll('[data-land]').forEach((btn) => (btn.onclick = () => {
    const [i, k] = btn.dataset.land.split(':').map(Number), w = res[i][k];
    addPaperDialog(workToCand(w), { tags: ['landmark'], onDone: (paper) => addedLink(btn, paper) });
  }));
}
