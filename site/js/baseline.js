// Literature baseline: a sample of the field from OpenAlex, shaped like library papers,
// so every Analyze function can run on it and the library can be compared with it.
// Pure parts (abstract reconstruction, comparisons) are tested in tests/baseline.test.mjs.
import { oaRecord, shortOa } from './links.js';
import { fieldTermsToQuery } from './platforms.js';

const OA = 'https://api.openalex.org/works';
const SELECT = 'id,doi,ids,title,display_name,publication_year,primary_location,abstract_inverted_index,authorships,cited_by_count,referenced_works,related_works,topics,keywords,mesh,type';

// OpenAlex stores abstracts as {word: [positions]}.
export function abstractFromIndex(inv) {
  if (!inv) return null;
  const words = [];
  for (const [w, pos] of Object.entries(inv)) for (const p of pos) words[p] = w;
  return words.filter((w) => w !== undefined).join(' ') || null;
}

export function workToPaper(w) {
  const r = oaRecord(w);
  return {
    id: `oa:${r.openalex_id}`, baseline: true,
    title: w.display_name || w.title || '(untitled)', abstract: abstractFromIndex(w.abstract_inverted_index),
    authors: (w.authorships || []).slice(0, 12).map((a) => a.author?.display_name).filter(Boolean)
      .map((n) => { const p = n.split(/\s+/); return p.length > 1 ? `${p.pop()}, ${p.join(' ')}` : n; }).join('; '),
    journal: w.primary_location?.source?.display_name || null, year: w.publication_year ?? null,
    doi: w.doi ? String(w.doi).replace(/^https?:\/\/doi\.org\//i, '').toLowerCase() : null,
    pmid: r.found_ids?.pmid || null, pmcid: r.found_ids?.pmcid || null,
    openalex_id: r.openalex_id, refs: r.refs, cited_by_count: r.cited_by_count, oa_meta: r.oa_meta, tags: [],
  };
}

// How the field is defined for OpenAlex: keywords (searched in title + abstract) or topic IDs.
export function baselineFilter({ keywords, topicIds = [], from, to, types = 'article|review|preprint' }) {
  const f = [];
  const q = fieldTermsToQuery(keywords || '');
  if (q) f.push(`title_and_abstract.search:${q}`);
  else if (topicIds.length) f.push(`primary_topic.id:${topicIds.join('|')}`);
  else return null;
  if (from) f.push(`from_publication_date:${from}-01-01`);
  if (to) f.push(`to_publication_date:${to}-12-31`);
  f.push(`type:${types}`, 'has_abstract:true');
  return f.join(',');
}

// mode 'random': reproducible random sample (seeded); 'cited': most-cited papers.
export async function fetchBaseline(filter, { size = 300, mode = 'random', seed = 42, fetchFn = fetch, onProgress = () => {} } = {}) {
  const per = 100, out = [];
  let total = null;
  for (let page = 1; out.length < size && page <= Math.ceil(size / per); page++) {
    const common = `filter=${encodeURIComponent(filter)}&select=${SELECT}&per-page=${per}&page=${page}`;
    const url = mode === 'random' ? `${OA}?${common}&sample=${size}&seed=${seed}` : `${OA}?${common}&sort=cited_by_count:desc`;
    const r = await fetchFn(url);
    if (!r.ok) throw new Error(`OpenAlex ${r.status}`);
    const j = await r.json();
    total ??= j.meta?.count ?? null;
    const batch = (j.results || []).map(workToPaper);
    out.push(...batch);
    onProgress(out.length, Math.min(size, total ?? size));
    if (batch.length < per) break;
  }
  return { papers: out.slice(0, size), total };
}

// Is a baseline paper also in the library? (DOI, PMID or OpenAlex ID)
export function libraryIndex(library) {
  const doi = new Set(library.map((p) => p.doi).filter(Boolean));
  const pmid = new Set(library.map((p) => p.pmid).filter(Boolean).map(String));
  const oa = new Set(library.map((p) => p.openalex_id).filter(Boolean));
  return (p) => (p.doi && doi.has(p.doi)) || (p.pmid && pmid.has(String(p.pmid))) || (p.openalex_id && oa.has(p.openalex_id));
}

// Share comparison for named items (technologies, platforms, topics…).
// items: [{name, n}] for each side; returns rows with shares, ratio and a plain-language flag.
export function compareShares(libItems, baseItems, nLib, nBase, { minCount = 2 } = {}) {
  const L = new Map(libItems.map((x) => [x.name, x.n])), B = new Map(baseItems.map((x) => [x.name, x.n]));
  return [...new Set([...L.keys(), ...B.keys()])].map((name) => {
    const a = L.get(name) || 0, b = B.get(name) || 0;
    const sa = nLib ? a / nLib : 0, sb = nBase ? b / nBase : 0;
    const ratio = sb ? sa / sb : null;
    let flag = 'similar';
    if (a + b < minCount) flag = 'too few';
    else if (!a && b) flag = 'missing from library';
    else if (a && !b) flag = 'only in library';
    else if (ratio >= 2) flag = 'over-represented in library';
    else if (ratio <= 0.5) flag = 'under-represented in library';
    return { name, n: a, nBase: b, share: sa, shareBase: sb, ratio, flag };
  }).sort((x, y) => Math.max(y.share, y.shareBase) - Math.max(x.share, x.shareBase) || x.name.localeCompare(y.name));
}

// Year profile of each set, as shares, for a bias overview.
export function yearProfile(papers) {
  const m = new Map();
  for (const p of papers) { const y = p.oa_meta?.year ?? p.year; if (y) m.set(y, (m.get(y) || 0) + 1); }
  return m;
}

export { shortOa };
