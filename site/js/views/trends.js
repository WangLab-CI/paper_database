// Field trends from all indexed literature (OpenAlex counts). The library is only an
// optional comparison line, so these results are free of the library's selection bias.
import { sb, check, fetchAll } from '../db.js';
import { esc, fail } from '../util.js';
import { heatmap, tableView } from './insights.js';
import { TECH_QUERIES, trendFilter, searchFilter, makeClient, shares, trend, yearRange, platformsOf } from '../fieldtrends.js';
import { findTechnologies, selectPapers } from '../analysis.js';
import { shortOa } from '../links.js';
import { addPaperDialog, addedLink } from './addbylink.js';

const regionName = (() => { try { const d = new Intl.DisplayNames(['en'], { type: 'region' }); return (c) => { try { return d.of(String(c).toUpperCase()); } catch { return c; } }; } catch { return (c) => c; } })();
const TREND = { rising: ['new', '▲ rising'], new: ['new', '★ new'], declining: ['rep', '▼ declining'], stable: ['ex', 'stable'] };
const trendPill = (t) => (TREND[t.label] ? `<span class="pill ${TREND[t.label][0]}" title="${t.ratio ? `share in the last 3 complete years ÷ first 3 years = ${t.ratio.toFixed(2)}` : ''}">${TREND[t.label][1]}</span>` : `<span class="muted small">${esc(t.label)}</span>`);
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
    </form>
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
  if (params.q) run(root, { q: params.q, from: params.from || y - 14, to: params.to || y, lib: params.lib !== '0', field: params.field });
}

async function run(root, d) {
  const out = root.querySelector('#tr-out');
  const from = +d.from, to = +d.to, years = yearRange(from, to);
  const base = trendFilter({ keywords: d.q, from, to });
  if (!base) { out.innerHTML = '<p class="error">Enter field terms.</p>'; return; }
  const oa = makeClient();
  const sec = (id, title) => `<section class="card" id="${id}"><h2>${title}</h2><div class="loading">Counting…</div></section>`;
  out.innerHTML = `<p class="small muted">OpenAlex filter: <code>${esc(base)}</code></p>
    ${sec('tr-overview', 'Size and growth')}${sec('tr-tech', 'Techniques over time')}${sec('tr-topics', 'Topics over time')}
    ${sec('tr-geo', 'Countries')}${sec('tr-who', 'Leading institutions and authors (last 5 years)')}${sec('tr-venues', 'Where it is published')}${sec('tr-land', 'Landmark papers')}`;
  const box = (id) => out.querySelector(`#${id}`);
  const failBox = (id, err) => { box(id).querySelector('.loading')?.remove(); box(id).insertAdjacentHTML('beforeend', `<p class="error">OpenAlex: ${esc(err.message || err)}</p>`); };

  // library papers in this field (optional comparison)
  let lib = null;
  if (d.lib) {
    const all = await fetchAll('papers', 'id,title,abstract,year,tags,oa_meta').catch(() => []);
    lib = selectPapers(all, { keywords: d.q, year_from: from, year_to: to });
  }

  // ---- overview
  let fieldYears;
  try {
    const allYearsFilter = `from_publication_date:${from}-01-01,to_publication_date:${to}-12-31,type:article|review|preprint`;
    const [fy, ay] = await Promise.all([oa.years(base), oa.years(allYearsFilter)]);
    fieldYears = fy;
    const total = years.reduce((s, yy) => s + (fy.get(yy) || 0), 0);
    const perMillion = years.map((yy) => (ay.get(yy) ? ((fy.get(yy) || 0) / ay.get(yy)) * 1e6 : null));
    const t = trend(perMillion.map((v) => (v == null ? null : v / 1e6)), years);
    box('tr-overview').innerHTML = `<h2>Size and growth</h2>
      <p><b>${total.toLocaleString()}</b> works in ${from}–${to}. As a share of all published literature the field is ${trendPill(t)}
        ${t.ratio ? `(${t.ratio.toFixed(2)}× its share of ${years[0]}–${years[2]})` : ''}.
        ${lib ? `Your library has <b>${lib.length}</b> papers matching these terms (${pct(lib.length / (total || 1))} of the field).` : ''}</p>
      ${bars(years, years.map((yy) => fy.get(yy) || 0), 'works per year')}
      ${bars(years, perMillion.map((v) => (v == null ? 0 : Math.round(v))), 'per million works published that year (corrects for the growth of all science)')}
      ${tableView(['Year', 'Works', 'Per million works'], years.map((yy, i) => [yy, fy.get(yy) || 0, perMillion[i] == null ? '' : Math.round(perMillion[i])]))}`;
  } catch (err) { failBox('tr-overview', err); return; }

  // ---- techniques
  techniques(box('tr-tech'), oa, base, fieldYears, years, lib).catch((err) => failBox('tr-tech', err));
  topics(box('tr-topics'), oa, base, fieldYears, years).catch((err) => failBox('tr-topics', err));
  geography(box('tr-geo'), oa, d.q, from, to).catch((err) => failBox('tr-geo', err));
  who(box('tr-who'), oa, d.q, to).catch((err) => failBox('tr-who', err));
  venues(box('tr-venues'), oa, base).catch((err) => failBox('tr-venues', err));
  landmarks(box('tr-land'), oa, d.q, from, to).catch((err) => failBox('tr-land', err));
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

async function techniques(el, oa, base, fieldYears, years, lib) {
  const names = Object.keys(TECH_QUERIES);
  let done = 0;
  const rows = await Promise.all(names.map(async (name) => {
    const ys = await oa.years(`${base},${searchFilter(TECH_QUERIES[name])}`);
    const loading = el.querySelector('.loading'); if (loading) loading.textContent = `Counting… ${++done} / ${names.length} techniques`;
    const total = years.reduce((s, y) => s + (ys.get(y) || 0), 0);
    const sh = shares(ys, fieldYears, years);
    return { name, total, sh, t: trend(sh, years) };
  }));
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
      <tr class="tech-detail" hidden><td colspan="${libT ? 6 : 5}"><p class="small muted">Query: <code>${esc(TECH_QUERIES[r.name])}</code></p><div class="plat-out"></div></td></tr>`).join('')}</tbody></table>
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
    const pls = platformsOf(tr.dataset.name);
    if (!pls.length) { pout.innerHTML = '<p class="muted small">No platforms catalogued for this technique.</p>'; return; }
    pout.innerHTML = '<p class="loading">Counting platforms…</p>';
    try {
      const prow = await Promise.all(pls.map(async (p) => {
        const ys = await oa.years(`${base},${searchFilter(p.q)}`);
        const sh = shares(ys, fieldYears, years);
        return { ...p, total: years.reduce((s, y) => s + (ys.get(y) || 0), 0), sh, t: trend(sh, years) };
      }));
      const all = prow.reduce((s, p) => s + p.total, 0);
      pout.innerHTML = `<table class="tbl"><thead><tr><th>Platform</th><th>Works</th><th>Share of platform mentions</th><th>Over time</th><th>Trend</th></tr></thead><tbody>
        ${prow.sort((a, b) => b.total - a.total).map((p) => `<tr><td>${esc(p.name)} <span class="muted small">${esc(p.vendor)}</span></td><td>${p.total.toLocaleString()}</td>
          <td>${pct(p.total / (all || 1))}</td><td>${strip(p.sh, years)}</td><td>${p.total ? trendPill(p.t) : ''}</td></tr>`).join('')}</tbody></table>`;
    } catch (err) { pout.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  }));
}

async function topics(el, oa, base, fieldYears, years) {
  const top = (await oa.groupBy(base, 'primary_topic.id', 25)).filter((g) => g.name).slice(0, 15);
  const rows = await Promise.all(top.map(async (g) => {
    const ys = await oa.years(`${base},primary_topic.id:${shortOa(g.key)}`);
    const sh = shares(ys, fieldYears, years);
    return { label: g.name, total: g.count, sh, t: trend(sh, years) };
  }));
  const hm = heatmap({
    rows, cols: years.map((y) => ({ label: String(y) })), values: rows.map((r) => r.sh.map((v) => v || 0)),
    rowLabel: (r) => `${r.label} ${r.t.label === 'rising' || r.t.label === 'new' ? '▲' : r.t.label === 'declining' ? '▼' : ''}`,
    fmt: (v) => pct(v), tipFn: (i, j) => `<b>${esc(rows[i].label)}</b><br>${years[j]}: ${pct(rows[i].sh[j])} of the field`,
  });
  el.innerHTML = `<h2>Topics over time</h2>
    <p class="muted small">The field's 15 largest OpenAlex topics (each work's primary topic); colour = share of the field's works that year. ▲ rising / ▼ declining share.</p>
    ${hm.html}
    ${tableView(['Topic', 'Works', 'Trend', ...years], rows.map((r) => [r.label, r.total, r.t.label, ...r.sh.map((v) => pct(v))]))}`;
  hm.bind(el);
}

async function geography(el, oa, q, from, to) {
  const mid = Math.max(from + 4, to - 4);
  const early = trendFilter({ keywords: q, from, to: Math.min(from + 4, to) }), late = trendFilter({ keywords: q, from: mid, to });
  const [all, e, l] = await Promise.all([trendFilter({ keywords: q, from, to }), early, late].map((f) => oa.groupBy(f, 'authorships.countries', 40)));
  const tot = (g) => g.reduce((s, x) => s + x.count, 0);
  const E = new Map(e.map((x) => [x.key, x.count])), L = new Map(l.map((x) => [x.key, x.count]));
  const te = tot(e), tl = tot(l);
  const code = (k) => String(k).split('/').pop();
  el.innerHTML = `<h2>Countries</h2>
    <p class="muted small">Works with at least one author affiliated in each country (whole counting). Share = that country's works ÷ all country assignments in the period;
      compares ${from}–${Math.min(from + 4, to)} with ${mid}–${to}.</p>
    <table class="tbl"><thead><tr><th>Country</th><th>Works ${from}–${to}</th><th>Share ${from}–${Math.min(from + 4, to)}</th><th>Share ${mid}–${to}</th><th></th></tr></thead><tbody>
      ${all.slice(0, 20).map((g) => { const se = (E.get(g.key) || 0) / (te || 1), sl = (L.get(g.key) || 0) / (tl || 1); const r = se ? sl / se : null;
        return `<tr><td>${esc(regionName(code(g.key)))}</td><td>${g.count.toLocaleString()}</td><td>${pct(se)}</td><td>${pct(sl)}</td>
          <td>${r == null ? '<span class="pill new">new</span>' : r >= 1.5 ? '<span class="pill new">▲ growing</span>' : r <= 0.67 ? '<span class="pill rep">▼ shrinking</span>' : ''}</td></tr>`; }).join('')}</tbody></table>`;
}

async function who(el, oa, q, to) {
  const f = trendFilter({ keywords: q, from: to - 4, to });
  const [inst, au] = await Promise.all([oa.groupBy(f, 'authorships.institutions.id', 25), oa.groupBy(f, 'authorships.author.id', 25)]);
  el.innerHTML = `<h2>Leading institutions and authors (${to - 4}–${to})</h2>
    <p class="muted small">By number of works in the field (any author position). Counts measure output, not influence; OpenAlex author disambiguation is imperfect.</p>
    <div class="grid-2"><table class="tbl"><thead><tr><th>Institution</th><th>Works</th></tr></thead><tbody>${inst.filter((g) => g.name).slice(0, 20).map((g) => `<tr><td>${esc(g.name)}</td><td>${g.count}</td></tr>`).join('')}</tbody></table>
    <table class="tbl"><thead><tr><th>Author</th><th>Works</th></tr></thead><tbody>${au.filter((g) => g.name).slice(0, 20).map((g) => `<tr><td><a target="_blank" rel="noopener" href="https://openalex.org/${esc(shortOa(g.key))}">${esc(g.name)}</a></td><td>${g.count}</td></tr>`).join('')}</tbody></table></div>`;
}

async function venues(el, oa, base) {
  const [src, type] = await Promise.all([oa.groupBy(base, 'primary_location.source.id', 20), oa.groupBy(base, 'type', 10)]);
  const tot = type.reduce((s, x) => s + x.count, 0);
  el.innerHTML = `<h2>Where it is published</h2>
    <p class="small">${type.map((t) => `${esc(t.name || t.key)}: <b>${pct(t.count / (tot || 1))}</b>`).join(' · ')}</p>
    <table class="tbl"><thead><tr><th>Journal / server</th><th>Works</th></tr></thead><tbody>${src.filter((g) => g.name).slice(0, 15).map((g) => `<tr><td>${esc(g.name)}</td><td>${g.count.toLocaleString()}</td></tr>`).join('')}</tbody></table>`;
}

async function landmarks(el, oa, q, from, to) {
  const bins = [];
  for (let a = from; a <= to; a += 5) bins.push([a, Math.min(a + 4, to)]);
  const res = await Promise.all(bins.map(([a, b]) => oa.top(trendFilter({ keywords: q, from: a, to: b }), 3)));
  el.innerHTML = `<h2>Landmark papers</h2>
    <p class="muted small">The three most-cited works in the field in each period. Older papers have had longer to collect citations, so compare within a period.</p>
    ${bins.map(([a, b], i) => `<h3>${a}–${b}</h3><ul class="list small">${res[i].map((w, k) => `<li class="row between"><span><a target="_blank" rel="noopener" href="${esc(w.doi || 'https://openalex.org/' + shortOa(w.id))}">${esc(w.display_name)}</a>
      <div class="meta">${esc((w.authorships || []).slice(0, 3).map((x) => x.author?.display_name).join(', '))}${(w.authorships || []).length > 3 ? ' et al.' : ''} · ${w.publication_year}
        · <i>${esc(w.primary_location?.source?.display_name || '')}</i> · ${w.cited_by_count.toLocaleString()} citations</div></span>
      <button class="small" data-land="${i}:${k}">Add</button></li>`).join('') || '<li class="muted">None</li>'}</ul>`).join('')}`;
  el.querySelectorAll('[data-land]').forEach((btn) => (btn.onclick = () => {
    const [i, k] = btn.dataset.land.split(':').map(Number), w = res[i][k];
    addPaperDialog({ title: w.display_name, year: w.publication_year, journal: w.primary_location?.source?.display_name,
      doi: w.doi ? String(w.doi).replace(/^https?:\/\/doi\.org\//i, '').toLowerCase() : null,
      authors: (w.authorships || []).map((x) => x.author?.display_name).filter(Boolean).map((n) => { const p = n.split(/\s+/); return p.length > 1 ? `${p.pop()}, ${p.join(' ')}` : n; }).join('; ') },
    { tags: ['landmark'], onDone: (paper) => addedLink(btn, paper) });
  }));
}
