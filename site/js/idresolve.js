// Complete missing identifiers (DOI ↔ PMID, PMC ID, Europe PMC ID) from Europe PMC,
// which indexes PubMed, PMC and preprint servers. Used during import and to repair
// the library. Matching rules, in order of confidence:
//   1. DOI     → exact DOI match           (batched)
//   2. PMID    → exact PubMed ID match     (batched)
//   3. neither → exact title match (letters/digits only) and publication year within ±1
// A journal record (MED) is preferred over a preprint record (PPR) with the same DOI.

const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';
const normT = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
const normDoi = (d) => (d ? String(d).toLowerCase().trim() : null);

async function query(q, pageSize, fetchFn) {
  const url = `${EPMC}?query=${encodeURIComponent(q)}&resultType=lite&format=json&pageSize=${pageSize}`;
  const r = await fetchFn(url);
  if (!r.ok) throw new Error(`Europe PMC ${r.status}`);
  return (await r.json()).resultList?.result || [];
}

const ids = (hit, via) => ({
  pmid: hit.pmid || null, pmcid: hit.pmcid || null, doi: normDoi(hit.doi), epmc_id: hit.source && hit.id ? `${hit.source}:${hit.id}` : null,
  preprint: hit.source === 'PPR', via,
});
const better = (a, b) => (!a ? b : a.source !== 'MED' && b.source === 'MED' ? b : a);

// records: [{ doi, pmid, title, year }]. Returns an array aligned with records:
// { pmid, pmcid, doi, epmc_id, preprint, via } or null when nothing reliable was found.
export async function resolveIds(records, { fetchFn = fetch, onProgress = () => {}, batch = 20, titleSearch = true } = {}) {
  const out = records.map(() => null);
  let done = 0;
  const tick = (n) => onProgress((done += n), records.length);

  // 1. by DOI
  const byDoi = records.map((r, i) => [i, normDoi(r.doi)]).filter(([, d]) => d);
  for (let k = 0; k < byDoi.length; k += batch) {
    const chunk = byDoi.slice(k, k + batch);
    const hits = await query(chunk.map(([, d]) => `DOI:"${d.replace(/"/g, '')}"`).join(' OR '), chunk.length * 3, fetchFn);
    const best = new Map();
    for (const h of hits) { const d = normDoi(h.doi); if (d) best.set(d, better(best.get(d), h)); }
    for (const [i, d] of chunk) if (best.has(d)) out[i] = ids(best.get(d), 'DOI');
    tick(chunk.length);
  }
  // 2. by PMID (records without a DOI match)
  const byPmid = records.map((r, i) => [i, r.pmid ? String(r.pmid).trim() : null]).filter(([i, p]) => p && !out[i]);
  for (let k = 0; k < byPmid.length; k += batch) {
    const chunk = byPmid.slice(k, k + batch);
    const hits = await query(`(${chunk.map(([, p]) => `EXT_ID:${p.replace(/\D/g, '')}`).join(' OR ')}) AND SRC:MED`, chunk.length * 2, fetchFn);
    const m = new Map(hits.map((h) => [String(h.pmid || h.id), h]));
    for (const [i, p] of chunk) if (m.has(p)) out[i] = ids(m.get(p), 'PMID');
    tick(chunk.length);
  }
  // 3. by exact title (+ year) for records with neither identifier
  if (titleSearch) {
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      if (out[i] || r.doi || r.pmid || !r.title || normT(r.title).length < 15) continue;
      const words = String(r.title).replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();
      const hits = await query(`TITLE:"${words}"`, 5, fetchFn);
      let pick = null;
      for (const h of hits) {
        if (normT(h.title) !== normT(r.title)) continue;
        if (r.year && h.pubYear && Math.abs(+h.pubYear - +r.year) > 1) continue;
        pick = better(pick, h);
      }
      if (pick) out[i] = ids(pick, 'title');
      tick(1);
    }
  }
  return out;
}

// Merge resolved identifiers into a record without overwriting what it already has.
// `taken` = identifiers already used by other library papers (to respect unique columns).
export function fillIds(rec, found, taken = { doi: new Set(), pmid: new Set() }) {
  if (!found) return {};
  const patch = {};
  if (!rec.pmid && found.pmid && !taken.pmid.has(String(found.pmid))) patch.pmid = String(found.pmid);
  if (!rec.doi && found.doi && !taken.doi.has(found.doi)) patch.doi = found.doi;
  if (!rec.pmcid && found.pmcid) patch.pmcid = found.pmcid;
  if (!rec.epmc_id && found.epmc_id) patch.epmc_id = found.epmc_id;
  return patch;
}

// Accession numbers text-mined by Europe PMC from full text (works for preprints too).
// articleIds: ['MED:123', 'PMC:PMC456', 'PPR:PPR789']. Returns Map articleId → [{acc, db, uri}].
const DATA_DBS = /\b(geo|arrayexpress|ena|ena\.embl|sra|bioproject|biosample|dbgap|ega|pride|metabolights|zenodo|figshare|dryad|empiar|emdb|pdb)\b/i;
export async function minedAccessions(articleIds, { fetchFn = fetch } = {}) {
  const out = new Map();
  for (let k = 0; k < articleIds.length; k += 8) {
    const chunk = articleIds.slice(k, k + 8);
    const url = `https://www.ebi.ac.uk/europepmc/annotations_api/annotationsByArticleIds?articleIds=${encodeURIComponent(chunk.join(','))}&type=${encodeURIComponent('Accession Numbers')}&format=JSON`;
    const r = await fetchFn(url);
    if (!r.ok) throw new Error(`Europe PMC annotations ${r.status}`);
    for (const art of await r.json()) {
      const key = `${art.source}:${art.extId}`;
      const accs = new Map();
      for (const a of art.annotations || []) for (const t of a.tags || []) {
        const uri = t.uri || '';
        const db = (uri.match(/identifiers\.org\/([^/:]+)/) || [])[1] || '';
        if (!DATA_DBS.test(db) && !/^(GSE|GDS|E-[A-Z]{4}-|PRJ|SR[APRX]|ER[APRX]|EGA)/.test(t.name || a.exact || '')) continue;
        const acc = t.name || a.exact;
        if (acc && !accs.has(acc)) accs.set(acc, { acc, db: db || guessDb(acc), uri });
      }
      out.set(key, [...accs.values()]);
    }
  }
  return out;
}

export function guessDb(acc) {
  if (/^G(SE|DS|SM|PL)\d/.test(acc)) return 'GEO';
  if (/^E-[A-Z]{4}-\d/.test(acc)) return 'ArrayExpress';
  if (/^PRJ[EDN][A-Z]\d/.test(acc)) return 'BioProject';
  if (/^[SED]R[APRX]\d/.test(acc)) return 'SRA/ENA';
  if (/^EGA[SD]\d/.test(acc)) return 'EGA';
  if (/^PXD\d/.test(acc)) return 'PRIDE';
  return 'other';
}

export function accessionLink(acc, db) {
  if (/^G(SE|DS|SM|PL)\d/.test(acc)) return `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${acc}`;
  if (/^E-[A-Z]{4}-\d/.test(acc)) return `https://www.ebi.ac.uk/biostudies/arrayexpress/studies/${acc}`;
  if (/^PRJ/.test(acc)) return `https://www.ncbi.nlm.nih.gov/bioproject/${acc}`;
  if (/^[SED]R[APRX]\d/.test(acc)) return `https://www.ebi.ac.uk/ena/browser/view/${acc}`;
  if (/^EGA/.test(acc)) return `https://ega-archive.org/search/${acc}`;
  if (/^PXD/.test(acc)) return `https://www.ebi.ac.uk/pride/archive/projects/${acc}`;
  return `https://identifiers.org/${db ? db.toLowerCase() + ':' : ''}${acc}`;
}
