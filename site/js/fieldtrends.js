// Field trends from ALL indexed literature (OpenAlex counts; nothing is sampled or
// downloaded). Each number is a count of works whose title or abstract matches the
// field definition, optionally AND a technique / topic / country.
// Pure helpers are tested in tests/fieldtrends.test.mjs.
import { fieldTermsToQuery, PLATFORMS } from './platforms.js';

const OA = 'https://api.openalex.org/works';

// Literature queries for each technique class (title + abstract search; quoted phrases, OR).
export const TECH_QUERIES = {
  'Single-cell RNA-seq': '"single-cell RNA-seq" OR "single-cell RNA sequencing" OR "scRNA-seq" OR "single-nucleus RNA-seq" OR "snRNA-seq" OR "single-cell transcriptomics"',
  'Single-cell ATAC-seq': '"scATAC-seq" OR "single-cell ATAC" OR "single-cell chromatin accessibility"',
  'Single-cell multiome / CITE-seq': '"CITE-seq" OR "single-cell multiome" OR "single-cell multi-omics" OR "single-cell multiomics"',
  'Spatial transcriptomics': '"spatial transcriptomics" OR "spatially resolved transcriptomics" OR "Visium" OR "Xenium" OR "MERFISH" OR "CosMx" OR "Slide-seq" OR "Stereo-seq" OR "seqFISH"',
  'Spatial proteomics / multiplex imaging': '"imaging mass cytometry" OR "CODEX" OR "PhenoCycler" OR "multiplexed ion beam imaging" OR "CyCIF" OR "multiplex immunofluorescence" OR "spatial proteomics"',
  'Lineage tracing / barcoding': '"lineage tracing" OR "lineage barcoding" OR "cellular barcoding" OR "clonal barcoding"',
  'Whole-genome sequencing': '"whole-genome sequencing" OR "whole genome sequencing"',
  'Whole-exome / targeted sequencing': '"whole-exome sequencing" OR "exome sequencing" OR "targeted sequencing" OR "targeted panel sequencing"',
  'Long-read sequencing': '"long-read sequencing" OR "long-read" OR "nanopore sequencing" OR "PacBio" OR "Oxford Nanopore"',
  'Bulk RNA-seq': '"RNA-seq" OR "RNA sequencing" OR "transcriptome sequencing"',
  'ChIP-seq / CUT&RUN / CUT&Tag': '"ChIP-seq" OR "CUT&RUN" OR "CUT&Tag" OR "chromatin immunoprecipitation sequencing"',
  'ATAC-seq': '"ATAC-seq" OR "chromatin accessibility"',
  'DNA methylation profiling': '"DNA methylation" OR "bisulfite sequencing" OR "methylome" OR "methylation array"',
  'Hi-C / 3D genome': '"Hi-C" OR "Micro-C" OR "chromosome conformation capture" OR "3D genome" OR "HiChIP"',
  'Ribosome profiling': '"ribosome profiling" OR "Ribo-seq"',
  'Liquid biopsy / cfDNA': '"liquid biopsy" OR "cell-free DNA" OR "cfDNA" OR "ctDNA" OR "circulating tumor DNA" OR "circulating tumour DNA"',
  'CRISPR knockout screens': '"CRISPR screen" OR "CRISPR screens" OR "CRISPR knockout screen" OR "genome-wide CRISPR"',
  'CRISPRi / CRISPRa': '"CRISPRi" OR "CRISPRa" OR "CRISPR interference" OR "CRISPR activation"',
  'Base / prime editing': '"base editing" OR "base editor" OR "prime editing" OR "prime editor"',
  'Perturb-seq': '"Perturb-seq" OR "CROP-seq" OR "single-cell CRISPR screen"',
  'CRISPR-Cas9 editing': '"CRISPR" OR "Cas9"',
  'RNAi / shRNA': '"shRNA" OR "siRNA" OR "RNA interference" OR "RNAi"',
  'Mass-spectrometry proteomics': '"mass spectrometry" OR "proteomics" OR "proteome" OR "phosphoproteomics"',
  'Proximity labelling': '"proximity labeling" OR "proximity labelling" OR "BioID" OR "TurboID" OR "APEX2"',
  'Metabolomics': '"metabolomics" OR "metabolomic" OR "isotope tracing" OR "metabolic flux"',
  'Cryo-EM / structural biology': '"cryo-EM" OR "cryo-electron microscopy" OR "crystal structure" OR "cryo-electron tomography"',
  'AlphaFold / structure prediction': '"AlphaFold" OR "RoseTTAFold" OR "protein structure prediction"',
  'Live-cell imaging': '"live-cell imaging" OR "live cell imaging" OR "time-lapse imaging" OR "intravital imaging"',
  'Super-resolution microscopy': '"super-resolution microscopy" OR "super-resolution" OR "STORM" OR "STED" OR "expansion microscopy"',
  'Light-sheet / 3D imaging': '"light-sheet" OR "light sheet microscopy" OR "tissue clearing"',
  'Electron microscopy': '"electron microscopy" OR "electron tomography" OR "volume EM"',
  'Digital pathology': '"digital pathology" OR "whole-slide image" OR "whole slide images" OR "computational pathology"',
  'Organoids': '"organoid" OR "organoids"',
  'Patient-derived xenografts': '"patient-derived xenograft" OR "patient-derived xenografts" OR "PDX model"',
  'Genetically engineered mouse models': '"genetically engineered mouse" OR "GEMM" OR "transgenic mice" OR "knockout mice"',
  'Zebrafish': '"zebrafish"',
  'iPSC-derived models': '"induced pluripotent stem cell" OR "iPSC" OR "iPSCs"',
  'Organ-on-chip / microfluidics': '"organ-on-chip" OR "organ-on-a-chip" OR "microfluidic"',
  'Flow / mass cytometry': '"flow cytometry" OR "mass cytometry" OR "CyTOF"',
  'TCR / BCR repertoire sequencing': '"TCR sequencing" OR "BCR sequencing" OR "immune repertoire" OR "TCR repertoire"',
  'Deep learning / AI': '"deep learning" OR "machine learning" OR "neural network" OR "foundation model" OR "large language model"',
  'Mendelian randomization / GWAS': '"Mendelian randomization" OR "Mendelian randomisation" OR "GWAS" OR "genome-wide association"',
  'Phylogenetic / evolutionary inference': '"phylogenetic" OR "clonal evolution" OR "evolutionary trajectory"',
  'Mathematical modelling': '"mathematical model" OR "mathematical modeling" OR "mathematical modelling" OR "agent-based model"',
};

// OpenAlex filter for the field. Repeating title_and_abstract.search ANDs it with `extra`.
export function trendFilter({ keywords = '', topicIds = [], from, to, extra = [] } = {}) {
  const f = [];
  const q = fieldTermsToQuery(keywords);
  if (q) f.push(`title_and_abstract.search:${q}`);
  if (topicIds.length) f.push(`topics.id:${topicIds.join('|')}`);
  if (!f.length) return null;
  if (from) f.push(`from_publication_date:${from}-01-01`);
  if (to) f.push(`to_publication_date:${to}-12-31`);
  f.push('type:article|review|preprint', ...extra);
  return f.join(',');
}
// OpenAlex rejects commas inside a filter value; our queries never contain one, but be safe.
export const searchFilter = (q) => `title_and_abstract.search:(${String(q).replace(/,/g, ' ')})`;

// OpenAlex client for pages that send many count queries (Trends: ~80 per field).
// - one request at a time, `pace` ms between the end of one and the start of the next
//   (default 0.5 s: well under OpenAlex's limits, so the page is not blocked);
// - should a 429 (too many requests) still come back, the WHOLE queue pauses
//   (Retry-After, else 2, 4, 8… s) and the request is retried;
// - onProgress({ queued, done, cached, pausedUntil }) after every change, for a progress bar;
// - answers are cached in this browser for `ttlHours` (counts change slowly), so
//   reopening a field does not query again.
// Raised when OpenAlex asks for a wait longer than maxPause: its allowance for this
// connection is used up. .until = when it will accept requests again (ms epoch).
export class QuotaError extends Error {
  constructor(until) {
    const t = new Date(until);
    const mins = Math.max(1, Math.round((until - Date.now()) / 60000));
    super(`OpenAlex's request allowance for this connection is used up. It will accept requests again at ${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      + ` (in ${mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`}). Results fetched earlier are kept and still shown.`);
    this.until = until;
  }
}
const BLOCK_KEY = 'oa:blockedUntil';
const storedBlock = () => { try { return +(globalThis.localStorage?.getItem(BLOCK_KEY) || 0); } catch { return 0; } };
const storeBlock = (t) => { try { globalThis.localStorage?.setItem(BLOCK_KEY, String(t)); } catch { /* storage blocked */ } };

// How long an answer stays valid. Counts for years that are over (up to two years
// ago) barely change: 180 days. Anything that includes last year or this year: 7 days.
export function ttlHoursFor(url, now = new Date()) {
  const m = decodeURIComponent(url).match(/to_publication_date:(\d{4})/);
  return m && +m[1] <= now.getFullYear() - 2 ? 180 * 24 : 7 * 24;
}

// SHA-256 of a URL, the key of the shared answer store (works in browsers and Node).
export async function urlKey(url) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// remote: optional shared answer store, { getMany(keys) -> Map(key -> { body, expires_at }),
// putMany([{ key, url, body, fetched_at, expires_at }]) }. Answers found there are not
// fetched again; answers fetched from OpenAlex are saved there for the whole lab.
export function makeClient({ fetchFn = fetch, concurrency = 1, pace = 500, tries = 6, baseDelay = 2000, maxPause = 60000, cache = browserCache(), remote = null, onProgress = () => {} } = {}) {
  let active = 0, pausedUntil = 0, strikes = 0, done = 0, cached = 0, saved = 0, looking = 0;
  // a long block seen earlier (even before a page reload) is respected without asking again
  let blockedUntil = storedBlock() > Date.now() ? storedBlock() : 0;
  const queue = [];
  const failAll = () => { const err = new QuotaError(blockedUntil); while (queue.length) queue.shift().reject(err); progress(); };
  const progress = () => { try { onProgress({ queued: queue.length + active, done, cached, saved, looking, pausedUntil, blockedUntil }); } catch { /* display only */ } };

  // ---- shared store: look up in batches, save in batches
  let lookups = [], lookupTimer = null, saves = [], saveTimer = null;
  const preparing = new Set();               // saves still hashing their key
  const flushLookups = async () => {
    const batch = lookups; lookups = []; lookupTimer = null;
    let found = new Map();
    try {
      const keys = await Promise.all(batch.map((b) => urlKey(b.url)));
      batch.forEach((b, i) => (b.key = keys[i]));
      for (let i = 0; i < keys.length; i += 100) {
        const part = await remote.getMany(keys.slice(i, i + 100));
        for (const [k, v] of part) found.set(k, v);
      }
    } catch { found = new Map(); }             // store unavailable: fall back to OpenAlex
    for (const b of batch) {
      looking--;
      const hit = b.key && found.get(b.key);
      if (hit && new Date(hit.expires_at) > new Date()) {
        saved++;
        cache.set(b.url, hit.body, Math.max(1, (new Date(hit.expires_at) - Date.now()) / 3600e3));
        b.resolve(hit.body);
      } else enqueue(b);
    }
    progress();
  };
  const flushSaves = async () => {
    const batch = saves; saves = []; saveTimer = null;
    if (!batch.length) return;
    try { await remote.putMany(batch); } catch { /* saving is best effort */ }
  };
  const save = async (url, body) => {
    if (!remote) return;
    const now = new Date();
    saves.push({ key: await urlKey(url), url, body, fetched_at: now.toISOString(), expires_at: new Date(now.getTime() + ttlHoursFor(url, now) * 3600e3).toISOString() });
    if (saves.length >= 20) flushSaves(); else if (!saveTimer) saveTimer = setTimeout(flushSaves, 1500);
  };

  // ---- OpenAlex queue
  const run = () => {
    if (active >= concurrency || !queue.length) return;
    const wait = pausedUntil - Date.now();
    if (wait > 0) { setTimeout(run, wait); return; }
    active++;
    const job = queue.shift();
    attempt(job).finally(() => setTimeout(() => { active--; progress(); run(); }, pace));
    run();
  };
  const attempt = async (job) => {
    try {
      const r = await fetchFn(job.url);
      if (r.ok) {
        strikes = 0;
        const j = await r.json();
        cache.set(job.url, j, ttlHoursFor(job.url));
        const sp = save(job.url, j); preparing.add(sp); sp.finally(() => preparing.delete(sp));
        done++; job.resolve(j); return;
      }
      const ra = +(r.headers?.get?.('Retry-After') || 0);
      if (r.status === 429 && ra * 1000 > maxPause) {          // allowance used up: stop instead of waiting hours
        blockedUntil = Date.now() + ra * 1000;
        storeBlock(blockedUntil);
        queue.unshift(job);
        failAll();
        return;
      }
      if ((r.status === 429 || r.status >= 500) && ++job.n < tries) {
        strikes++;
        pausedUntil = Math.max(pausedUntil, Date.now() + Math.min(maxPause, ra ? ra * 1000 : baseDelay * 2 ** Math.min(strikes - 1, 4)));
        queue.unshift(job);                 // retry it first once the pause is over
        progress();
        return;
      }
      job.reject(new Error(r.status === 429 ? 'OpenAlex is limiting requests (429 Too Many Requests). Wait a minute and retry.' : `OpenAlex ${r.status}`));
    } catch (e) {
      if (++job.n < tries) { pausedUntil = Math.max(pausedUntil, Date.now() + baseDelay); queue.unshift(job); return; }
      job.reject(new Error(`OpenAlex could not be reached (${e.message || e})`));
    }
  };
  const enqueue = (job) => {
    if (blockedUntil > Date.now()) { job.reject(new QuotaError(blockedUntil)); return; }
    queue.push(job); progress(); run();
  };
  const get = (url) => {
    const hit = cache.get(url);
    if (hit) { cached++; queueMicrotask(progress); return Promise.resolve(hit); }
    return new Promise((resolve, reject) => {
      const job = { url, resolve, reject, n: 0 };
      if (!remote) { enqueue(job); return; }
      looking++; lookups.push(job); progress();
      if (!lookupTimer) lookupTimer = setTimeout(flushLookups, 40);
    });
  };
  const groupBy = async (filter, key, perPage = 200) => {
    const j = await get(`${OA}?filter=${encodeURIComponent(filter)}&group_by=${key}&per_page=${perPage}`);
    return (j.group_by || []).map((g) => ({ key: g.key, name: g.key_display_name, count: g.count }));
  };
  const years = async (filter) => new Map((await groupBy(filter, 'publication_year')).map((g) => [+g.key, g.count]));
  // Works per year for a filter WITHOUT dates, as two requests that do not depend on the
  // year range chosen: all years up to two years ago (kept 180 days), and last year
  // onwards (kept 7 days). Changing the range, or a new year, only re-fetches the recent part.
  const yearsAll = async (filter) => {
    const cut = new Date().getFullYear() - 1;
    const [a, r] = await Promise.all([years(`${filter},to_publication_date:${cut - 1}-12-31`), years(`${filter},from_publication_date:${cut}-01-01`)]);
    return new Map([...a, ...r]);
  };
  const count = async (filter) => (await get(`${OA}?filter=${encodeURIComponent(filter)}&per-page=1&select=id`)).meta?.count ?? 0;
  // One page of works matching a filter, e.g. the papers behind a row of the Trends page.
  const works = async (filter, { sort = 'cited_by_count:desc', page = 1, perPage = 10 } = {}) => {
    const j = await get(`${OA}?filter=${encodeURIComponent(filter)}&sort=${sort}&per-page=${perPage}&page=${page}&select=id,doi,display_name,publication_year,cited_by_count,authorships,primary_location,type`);
    return { count: j.meta?.count ?? 0, results: j.results || [] };
  };
  const top = async (filter, n = 3) => (await get(`${OA}?filter=${encodeURIComponent(filter)}&sort=cited_by_count:desc&per-page=${n}&select=id,doi,display_name,publication_year,cited_by_count,authorships,primary_location`)).results || [];
  // wait for every answer fetched so far to reach the shared store
  const flush = async () => { await Promise.all([...preparing]); clearTimeout(saveTimer); await flushSaves(); };
  return { get, groupBy, years, yearsAll, count, top, works, flush, blockedUntil: () => (blockedUntil > Date.now() ? blockedUntil : 0) };
}

// ---------------------------------------------------------------- pure metrics
export const yearRange = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// share of the field each year (counts ÷ field counts), ignoring years with no field papers
export function shares(counts, fieldCounts, years) {
  return years.map((y) => (fieldCounts.get(y) ? (counts.get(y) || 0) / fieldCounts.get(y) : null));
}

// Trend over complete years: mean share in the last `k` vs the first `k` years.
export function trend(shareSeries, years, { k = 3, lastComplete = new Date().getFullYear() - 1 } = {}) {
  const pts = years.map((y, i) => [y, shareSeries[i]]).filter(([y, v]) => v != null && y <= lastComplete);
  if (pts.length < 2 * k) return { label: 'too few years', ratio: null };
  const mean = (a) => a.reduce((s, [, v]) => s + v, 0) / a.length;
  const early = mean(pts.slice(0, k)), late = mean(pts.slice(-k));
  if (!early && !late) return { label: 'absent', ratio: null, early, late };
  if (!early) return { label: 'new', ratio: null, early, late };
  const ratio = late / early;
  return { label: ratio >= 1.5 ? 'rising' : ratio <= 0.67 ? 'declining' : 'stable', ratio, early, late };
}

// Platforms of one class, with their literature queries.
export const platformsOf = (cls) => PLATFORMS.filter((p) => p.cls === cls).map((p) => ({ name: p.name, vendor: p.vendor, q: p.q }));

// Small URL → JSON cache in localStorage (per browser). Silently does nothing when
// storage is blocked or full.
export function browserCache(prefix = 'oa2:') {
  const ls = (() => { try { return globalThis.localStorage || null; } catch { return null; } })();
  const mem = new Map();
  const keyOf = (url) => prefix + url;
  // answers saved by an older version of the page (different keys) are dropped once
  try { if (ls) for (let i = ls.length - 1; i >= 0; i--) { const k = ls.key(i); if (k?.startsWith('oa:') && k !== 'oa:blockedUntil') ls.removeItem(k); } } catch { /* storage blocked */ }
  return {
    get(url) {
      if (mem.has(url)) return mem.get(url);
      if (!ls) return null;
      try {
        const raw = ls.getItem(keyOf(url)); if (!raw) return null;
        const { exp, v } = JSON.parse(raw);
        if (Date.now() > exp) { ls.removeItem(keyOf(url)); return null; }
        mem.set(url, v); return v;
      } catch { return null; }
    },
    set(url, v, ttlHours) {
      mem.set(url, v);
      if (!ls) return;
      const put = () => ls.setItem(keyOf(url), JSON.stringify({ t: Date.now(), exp: Date.now() + ttlHours * 3600e3, v }));
      try { put(); } catch {
        try {   // full: drop the oldest half of our entries and try once more
          const mine = [];
          for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k?.startsWith(prefix)) mine.push([k, JSON.parse(ls.getItem(k)).t || 0]); }
          mine.sort((a, b) => a[1] - b[1]).slice(0, Math.max(1, Math.floor(mine.length / 2))).forEach(([k]) => ls.removeItem(k));
          put();
        } catch { /* give up quietly */ }
      }
    },
  };
}

// ------------------------------------------------------------ data for the Trends page
// The page and the background job (scripts/trend-jobs.mjs) call these same functions,
// so the job fetches exactly the answers the page will look for.
export const ALL_LIT = 'type:article|review|preprint';
export const fieldBase = (q) => trendFilter({ keywords: q });
const shortId = (u) => String(u || '').replace('https://openalex.org/', '');

// works per year: the field, and all literature (for "per million works")
export async function overviewData(oa, q) {
  const [fy, ay] = await Promise.all([oa.yearsAll(fieldBase(q)), oa.yearsAll(ALL_LIT)]);
  return { fy, ay };
}

// works per year naming each technique (independent of the year range)
export async function techniquesData(oa, q) {
  return Promise.all(Object.keys(TECH_QUERIES).map(async (name) => ({ name, ys: await oa.yearsAll(`${fieldBase(q)},${searchFilter(TECH_QUERIES[name])}`) })));
}

// works per year naming each platform of a technique class
export async function platformsData(oa, q, cls) {
  return Promise.all(platformsOf(cls).map(async (p) => ({ ...p, ys: await oa.yearsAll(`${fieldBase(q)},${searchFilter(p.q)}`) })));
}

// the field's 15 largest primary topics in the range, each with works per year
export async function topicsData(oa, q, from, to) {
  const top = (await oa.groupBy(trendFilter({ keywords: q, from, to }), 'primary_topic.id', 25)).filter((g) => g.name).slice(0, 15);
  return Promise.all(top.map(async (g) => ({ ...g, id: shortId(g.key), ys: await oa.yearsAll(`${fieldBase(q)},primary_topic.id:${shortId(g.key)}`) })));
}

// Countries: an early and a recent period of equal length (complete years only), and
// one column per recent year.
export function geoPeriods(from, to, now = new Date()) {
  const lastFull = Math.min(to, now.getFullYear() - 1);
  const span = Math.max(1, Math.min(5, Math.floor((lastFull - from + 1) / 2)));
  return { lastFull, e0: from, e1: from + span - 1, l0: lastFull - span + 1, l1: lastFull, recent: yearRange(Math.max(from, to - 4), to) };
}
export async function geoData(oa, q, from, to) {
  const P = geoPeriods(from, to);
  const f = (a, b) => trendFilter({ keywords: q, from: a, to: b });
  const [all, e, l, ...perYear] = await Promise.all([f(from, to), f(P.e0, P.e1), f(P.l0, P.l1), ...P.recent.map((y) => f(y, y))]
    .map((x) => oa.groupBy(x, 'authorships.countries', 50)));
  return { ...P, all, e, l, perYear };
}

// institutions and authors, last five years
export async function whoData(oa, q, to) {
  const f = trendFilter({ keywords: q, from: to - 4, to });
  const [inst, au] = await Promise.all([oa.groupBy(f, 'authorships.institutions.id', 25), oa.groupBy(f, 'authorships.author.id', 25)]);
  return { f, inst, au };
}

// journals / servers and publication types
export async function venuesData(oa, q, from, to) {
  const base = trendFilter({ keywords: q, from, to });
  const [src, type] = await Promise.all([oa.groupBy(base, 'primary_location.source.id', 20), oa.groupBy(base, 'type', 10)]);
  return { base, src, type };
}

// the three most-cited works in each five-year period
export async function landmarksData(oa, q, from, to) {
  const bins = [];
  for (let a = from; a <= to; a += 5) bins.push([a, Math.min(a + 4, to)]);
  const res = await Promise.all(bins.map(([a, b]) => oa.top(trendFilter({ keywords: q, from: a, to: b }), 3)));
  return { bins, res };
}

// Everything the page shows on opening (platform breakdowns and paper lists are
// fetched when clicked). Small sections first.
export async function gatherTrends(oa, { q, from, to }) {
  const overview = await overviewData(oa, q);
  const [geo, who, venues, landmarks, topics, techniques] = await Promise.all([
    geoData(oa, q, from, to), whoData(oa, q, to), venuesData(oa, q, from, to), landmarksData(oa, q, from, to),
    topicsData(oa, q, from, to), techniquesData(oa, q)]);
  return { overview, geo, who, venues, landmarks, topics, techniques };
}
