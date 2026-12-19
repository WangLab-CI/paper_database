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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Name the service in error messages ("OpenAlex 429", not a generic host).
export function serviceName(url) {
  const h = new URL(url).hostname;
  return h.includes('openalex') ? 'OpenAlex' : h.includes('ncbi') ? 'PubMed' : h.includes('ebi.ac.uk') ? 'Europe PMC'
    : h.includes('crossref') ? 'Crossref' : h.includes('clinicaltrials') ? 'ClinicalTrials.gov' : h;
}

// Retry transient failures (429 / 5xx / network) with exponential back-off, honouring Retry-After.
export async function fetchJson(url, fetchFn, { tries = 4, baseDelay = 1500 } = {}) {
  let last;
  for (let a = 0; a < tries; a++) {
    try {
      const r = await fetchFn(url);
      if (r.ok) return await r.json();
      last = new Error(`${serviceName(url)} ${r.status}`);
      if (r.status !== 429 && r.status < 500) throw last;               // a real error: do not retry
      const ra = +(r.headers?.get?.('Retry-After') || 0);
      await sleep(ra ? ra * 1000 : baseDelay * 2 ** a);
    } catch (e) {
      last = e;
      if (/ [4]\d\d$/.test(e.message) && !/ 429$/.test(e.message)) throw e;
      await sleep(baseDelay * 2 ** a);
    }
  }
  throw last;
}

async function query(q, pageSize, fetchFn, opts) {
  const url = `${EPMC}?query=${encodeURIComponent(q)}&resultType=lite&format=json&pageSize=${pageSize}`;
  return (await fetchJson(url, fetchFn, opts)).resultList?.result || [];
}

// PubMed fallback for DOI → PMID / PMC ID when Europe PMC is unavailable.
const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
async function pubmedByDoi(dois, fetchFn, opts) {
  const term = dois.map((d) => `"${d.replace(/"/g, '')}"[doi]`).join(' OR ');
  const ids = (await fetchJson(`${EUTILS}/esearch.fcgi?db=pubmed&retmode=json&retmax=${dois.length * 2}&term=${encodeURIComponent(term)}`, fetchFn, opts)).esearchresult?.idlist || [];
  if (!ids.length) return new Map();
  const res = (await fetchJson(`${EUTILS}/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(',')}`, fetchFn, opts)).result || {};
  const out = new Map();
  for (const uid of res.uids || []) {
    const art = res[uid]?.articleids || [];
    const doi = normDoi(art.find((x) => x.idtype === 'doi')?.value);
    const pmc = art.find((x) => x.idtype === 'pmc')?.value || null;
    if (doi) out.set(doi, { pmid: String(uid), pmcid: pmc, doi, epmc_id: `MED:${uid}`, preprint: false, via: 'DOI (PubMed)' });
  }
  return out;
}

const ids = (hit, via) => ({
  pmid: hit.pmid || null, pmcid: hit.pmcid || null, doi: normDoi(hit.doi), epmc_id: hit.source && hit.id ? `${hit.source}:${hit.id}` : null,
  preprint: hit.source === 'PPR', via,
});
const better = (a, b) => (!a ? b : a.source !== 'MED' && b.source === 'MED' ? b : a);

// records: [{ doi, pmid, title, year }]. Returns an array aligned with records:
// { pmid, pmcid, doi, epmc_id, preprint, via } or null when nothing reliable was found.
// The array's .failed holds indices that could not be checked (service down); a failed
// batch never stops the others. onBatch(indices) fires after each batch so callers can save.
export async function resolveIds(records, { fetchFn = fetch, onProgress = () => {}, onBatch = async () => {}, batch = 10, titleSearch = true,
  pace = 350, retry = {} } = {}) {
  const out = records.map(() => null);
  out.failed = new Set();
  let done = 0;
  const tick = (n) => onProgress((done += n), records.length);
  const step = async (indices, fn) => {
    try { await fn(); } catch { for (const i of indices) out.failed.add(i); }
    tick(indices.length);
    await onBatch(indices, out);
    if (pace) await sleep(pace);
  };

  // 1. by DOI (Europe PMC, falling back to PubMed)
  const byDoi = records.map((r, i) => [i, normDoi(r.doi)]).filter(([, d]) => d);
  for (let k = 0; k < byDoi.length; k += batch) {
    const chunk = byDoi.slice(k, k + batch);
    await step(chunk.map(([i]) => i), async () => {
      let best;
      try {
        const hits = await query(chunk.map(([, d]) => `DOI:"${d.replace(/"/g, '')}"`).join(' OR '), chunk.length * 3, fetchFn, retry);
        best = new Map();
        for (const h of hits) { const d = normDoi(h.doi); if (d) best.set(d, better(best.get(d), h)); }
        for (const [i, d] of chunk) if (best.has(d)) out[i] = ids(best.get(d), 'DOI');
      } catch (e) {
        const pm = await pubmedByDoi(chunk.map(([, d]) => d), fetchFn, retry);   // throws if PubMed is down too
        for (const [i, d] of chunk) if (pm.has(d)) out[i] = pm.get(d);
      }
    });
  }
  // 2. by PMID (records without a DOI match)
  const byPmid = records.map((r, i) => [i, r.pmid ? String(r.pmid).trim() : null]).filter(([i, p]) => p && !out[i] && !out.failed.has(i));
  for (let k = 0; k < byPmid.length; k += batch) {
    const chunk = byPmid.slice(k, k + batch);
    await step(chunk.map(([i]) => i), async () => {
      const hits = await query(`(${chunk.map(([, p]) => `EXT_ID:${p.replace(/\D/g, '')}`).join(' OR ')}) AND SRC:MED`, chunk.length * 2, fetchFn, retry);
      const m = new Map(hits.map((h) => [String(h.pmid || h.id), h]));
      for (const [i, p] of chunk) if (m.has(p)) { out[i] = ids(m.get(p), 'PMID'); out.failed.delete(i); }
    });
  }
  // 3. by exact title (+ year) for records with neither identifier
  if (titleSearch) {
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      if (out[i] || r.doi || r.pmid || !r.title || normT(r.title).length < 15) continue;
      await step([i], async () => {
        const words = String(r.title).replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();
        const hits = await query(`TITLE:"${words}"`, 5, fetchFn, retry);
        let pick = null;
        for (const h of hits) {
          if (normT(h.title) !== normT(r.title)) continue;
          if (r.year && h.pubYear && Math.abs(+h.pubYear - +r.year) > 1) continue;
          pick = better(pick, h);
        }
        if (pick) out[i] = ids(pick, 'title');
      });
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
    for (const art of await fetchJson(url, fetchFn)) {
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
