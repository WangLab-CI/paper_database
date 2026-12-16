// Field analysis on a chosen set of papers. Pure functions, unit-tested in
// tests/analysis.test.mjs. Every result points back to the paper (and, where
// relevant, the sentence) it came from, so nothing is asserted without a source.
import { tokenize, textSimilarity } from './links.js';
import { louvain } from './insights-data.js';

const yearOf = (p) => p.oa_meta?.year ?? p.year ?? null;

// ------------------------------------------------------------------ selection
// "Telomere, ALT" → any term; words within a term must all appear; "quoted phrase" exact.
export function keywordMatcher(query) {
  const terms = String(query || '').split(/[,;\n]/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!terms.length) return null;
  const parsed = terms.map((t) => {
    const phrases = [...t.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const words = t.replace(/"[^"]*"/g, ' ').split(/\s+/).filter(Boolean);
    return { phrases, words };
  });
  return (p) => {
    const hay = [p.title, p.abstract, (p.tags || []).join(' '), ...(p.oa_meta?.keywords || []).map((k) => k.name),
      ...(p.oa_meta?.mesh || []).map((m) => m.name), ...(p.oa_meta?.topics || []).map((t) => t.name)].join(' ').toLowerCase();
    return parsed.some(({ phrases, words }) => phrases.every((ph) => hay.includes(ph)) && words.every((w) => hay.includes(w)));
  };
}

// Union of the chosen sources, then filters. Returns papers in the set.
export function selectPapers(papers, crit = {}, projectLinks = []) {
  const ids = new Set();
  const kw = keywordMatcher(crit.keywords);
  const tags = new Set((crit.tags || []).map((t) => t.toLowerCase()));
  const projects = new Set(crit.project_ids || []);
  if (kw) for (const p of papers) if (kw(p)) ids.add(p.id);
  if (tags.size) for (const p of papers) if ((p.tags || []).some((t) => tags.has(t.toLowerCase()))) ids.add(p.id);
  if (projects.size) for (const l of projectLinks) if (projects.has(l.project_id)) ids.add(l.paper_id);
  for (const id of crit.paper_ids || []) ids.add(id);
  for (const id of crit.excluded_ids || []) ids.delete(id);
  return papers.filter((p) => ids.has(p.id)
    && (!crit.year_from || (yearOf(p) && yearOf(p) >= crit.year_from))
    && (!crit.year_to || (yearOf(p) && yearOf(p) <= crit.year_to)));
}

// ------------------------------------------------------------------ enabling technologies
// Curated lexicon of methods/platforms (biomedical). `re` is case-insensitive; `cs` holds
// acronyms matched case-sensitively (so "SEM", "palm" or "ont" in prose are not hits).
// Acronym matching: any capitalisation that has an uppercase letter after the first
// character (MERFISH, merFISH, MerFISH, seqFISH), so ordinary words capitalised at the
// start of a sentence ("Comet", "Palm") do not match. Distinctive names that are not
// English words also match in all-lowercase (merfish, cytof).
const ANY_CASE = new Set(['merfish', 'merscope', 'cytof', 'cycif', 'tcycif', 'mibi', 'mibi-tof', 'seqfish', 'seqfish+', 'starmap', 'gwas', 'wgs', 'pdx', 'pdxs', 'gemm', 'gemms']);
export function acronymMatcher(pattern) {
  const re = new RegExp(pattern, 'gi');
  return { test: (x) => { re.lastIndex = 0; for (const m of String(x).matchAll(re)) {
    const w = m[0];
    if (/[A-Z]/.test(w.slice(1)) || ANY_CASE.has(w.toLowerCase())) return true;
  } return false; } };
}

const T = (name, cat, re, cs = null) => {
  const a = re ? new RegExp(re, 'i') : null, b = cs ? acronymMatcher(cs) : null;
  return { name, category: cat, re: { test: (x) => !!((a && a.test(x)) || (b && b.test(x))) } };
};
export const TECH_LEXICON = [
  // sequencing & genomics
  T('Single-cell RNA-seq', 'Single-cell & spatial', String.raw`\b(single[- ]cell|single[- ]nucle(us|i)|sc|sn)[- ]?RNA[- ]?seq|\bscRNA|\bsnRNA|single[- ]cell transcriptom`),
  T('Single-cell ATAC-seq', 'Single-cell & spatial', String.raw`\bsc[- ]?ATAC|single[- ]cell (chromatin accessibility|ATAC)`),
  T('Single-cell multiome / CITE-seq', 'Single-cell & spatial', String.raw`\bmultiome\b|\bCITE[- ]seq\b|\bREAP[- ]seq\b|single[- ]cell multi[- ]?omic`),
  T('Spatial transcriptomics', 'Single-cell & spatial', String.raw`spatial(ly resolved)? transcriptom|\bVisium\b|\bXenium\b|\bMERFISH\b|\bCosMx\b|\bseqFISH|\bSlide[- ]seq|\bStereo[- ]seq|\bGeoMx\b`),
  T('Spatial proteomics / multiplex imaging', 'Single-cell & spatial', String.raw`PhenoCycler|imaging mass cytometry|multiplex(ed)? (immuno)?(fluorescence|imaging)|CyCIF`, String.raw`\b(CODEX|IMC|MIBI)\b`),
  T('Lineage tracing / barcoding', 'Single-cell & spatial', String.raw`lineage tracing|lineage barcod|cellular barcod|clonal barcod|\bLARRY\b|\bCellTag`),
  T('Whole-genome sequencing', 'Genomics', String.raw`whole[- ]genome sequencing`, String.raw`\bWGS\b`),
  T('Whole-exome / targeted sequencing', 'Genomics', String.raw`whole[- ]exome|targeted (panel )?sequencing|exome sequencing`, String.raw`\bWES\b`),
  T('Long-read sequencing', 'Genomics', String.raw`long[- ]read|nanopore|\bPacBio\b|single[- ]molecule real[- ]time`, String.raw`\b(ONT|HiFi)\b`),
  T('Bulk RNA-seq', 'Genomics', String.raw`(?<!(single[- ](cell|nucleus|nuclei)|spatial)[- ])\bRNA[- ]seq(uencing)?\b|(?<!single[- ]cell )transcriptome sequencing`),
  T('ChIP-seq / CUT&RUN / CUT&Tag', 'Epigenomics', String.raw`\bChIP[- ]seq|\bCUT&(RUN|Tag)|\bCUT and (RUN|Tag)|chromatin immunoprecipitation`),
  T('ATAC-seq', 'Epigenomics', String.raw`\bATAC[- ]seq|chromatin accessibility`),
  T('DNA methylation profiling', 'Epigenomics', String.raw`bisulfite|methylation array|\bEPIC array|\b450K\b|methylome|\bEM[- ]seq\b`),
  T('Hi-C / 3D genome', 'Epigenomics', String.raw`\bHi[- ]?C\b|\bMicro[- ]C\b|chromosome conformation|\b3D genome|\bHiChIP\b|\bPLAC[- ]seq`),
  T('Ribosome profiling', 'Genomics', String.raw`ribosome profiling|\bRibo[- ]seq`),
  T('Liquid biopsy / cfDNA', 'Clinical genomics', String.raw`liquid biops|cell[- ]free DNA|\bcfDNA\b|\bctDNA\b|circulating tumou?r DNA`),
  // genome editing & screens
  T('CRISPR knockout screens', 'Genome editing & screens', String.raw`CRISPR (knock[- ]?out )?screen|genome[- ]wide (CRISPR )?screen|pooled (CRISPR )?screen|sgRNA librar`),
  T('CRISPRi / CRISPRa', 'Genome editing & screens', String.raw`\bCRISPR ?(i|a)\b|CRISPR interference|CRISPR activation|dCas9`),
  T('Base / prime editing', 'Genome editing & screens', String.raw`base edit|prime edit`, String.raw`\b(ABE8?e?|CBE|PE2|PE3)\b`),
  T('Perturb-seq', 'Genome editing & screens', String.raw`Perturb[- ]seq|CROP[- ]seq|single[- ]cell CRISPR screen`),
  T('CRISPR-Cas9 editing', 'Genome editing & screens', String.raw`CRISPR|Cas9|Cas12|Cas13`),
  T('RNAi / shRNA', 'Genome editing & screens', String.raw`\bshRNA|\bsiRNA|RNA interference|\bRNAi\b`),
  // proteomics & biochemistry
  T('Mass-spectrometry proteomics', 'Proteomics & biochemistry', String.raw`mass spectrometr|\bLC[- ]MS|proteom|\bTMT\b|\bDIA[- ]MS|phosphoproteom`),
  T('Proximity labelling', 'Proteomics & biochemistry', String.raw`proximity (labell?ing|ligation)|\bBioID\b|\bTurboID\b`, String.raw`\bAPEX2?\b`),
  T('Metabolomics', 'Proteomics & biochemistry', String.raw`metabolom|metabolic flux|isotope tracing|\b13C[- ]`),
  T('Cryo-EM / structural biology', 'Proteomics & biochemistry', String.raw`cryo[- ]?EM|cryo[- ]electron|crystal structure|X[- ]ray crystallograph|cryo[- ]ET\b`),
  T('AlphaFold / structure prediction', 'Computation & AI', String.raw`AlphaFold|RoseTTAFold|structure prediction|ESMFold`),
  // imaging
  T('Live-cell imaging', 'Imaging', String.raw`live[- ]cell imaging|time[- ]lapse (imaging|microscopy)|intravital`),
  T('Super-resolution microscopy', 'Imaging', String.raw`super[- ]resolution|expansion microscopy|structured illumination`, String.raw`\b(STORM|PALM|STED)\b`),
  T('Light-sheet / 3D imaging', 'Imaging', String.raw`light[- ]sheet|tissue clearing|\bCLARITY\b|\biDISCO`),
  T('Electron microscopy', 'Imaging', String.raw`electron microscop|volume EM|FIB[- ]SEM|electron tomograph`),
  T('Digital pathology', 'Imaging', String.raw`digital pathology|whole[- ]slide imag|histopatholog(y|ical) imag`, String.raw`\bWSIs?\b`),
  // models
  T('Organoids', 'Model systems', String.raw`organoid`),
  T('Patient-derived xenografts', 'Model systems', String.raw`patient[- ]derived xenograft`, String.raw`\b(PDX|PDXs|PDOX)\b`),
  T('Genetically engineered mouse models', 'Model systems', String.raw`genetically engineered mouse|conditional knock[- ]?out mice|transgenic mice|knock[- ]?in mice`, String.raw`\bGEMMs?\b`),
  T('Zebrafish', 'Model systems', String.raw`zebrafish|danio rerio`),
  T('iPSC-derived models', 'Model systems', String.raw`induced pluripotent|\biPSCs?\b`),
  T('Organ-on-chip / microfluidics', 'Model systems', String.raw`organ[- ]on[- ](a[- ])?chip|microfluidic`),
  // cytometry & immunology
  T('Flow / mass cytometry', 'Cytometry & immunology', String.raw`flow cytometr|mass cytometr|\bCyTOF\b`, String.raw`\bFACS\b`),
  T('TCR / BCR repertoire sequencing', 'Cytometry & immunology', String.raw`TCR[- ]seq|BCR[- ]seq|(T|B)[- ]cell receptor (repertoire )?sequencing|immune repertoire`),
  // computation
  T('Deep learning / AI', 'Computation & AI', String.raw`deep learning|neural network|machine learning|transformer model|foundation model|large language model|convolutional`, String.raw`\bLLMs?\b`),
  T('Mendelian randomization / GWAS', 'Computation & AI', String.raw`Mendelian randomi[sz]ation|genome[- ]wide association`, String.raw`\bGWAS\b`),
  T('Phylogenetic / evolutionary inference', 'Computation & AI', String.raw`phylogen|clonal evolution|evolutionary (trajector|reconstruct)|molecular clock`),
  T('Mathematical modelling', 'Computation & AI', String.raw`mathematical model|agent[- ]based model|stochastic model|ordinary differential equation`),
];

// Sentence splitter that keeps "e.g." / "et al." / "Fig. 1" intact.
export function sentences(text, minLen = 20) {
  return String(text || '')
    .replace(/\b(e\.g|i\.e|et al|Fig|Figs|vs|approx|ca|cf|resp)\./gi, (m) => m.replace('.', '§'))
    .split(/(?<=[.!?])\s+(?=[A-Z(\[])/)
    .map((s) => s.replace(/§/g, '.').replace(/^(BACKGROUND|INTRODUCTION|METHODS|RESULTS|CONCLUSIONS?|OBJECTIVES?|PURPOSE|AIMS?|SIGNIFICANCE|FINDINGS|INTERPRETATION)\s*:?\s*/i, '').trim())
    .filter((s) => s.length > minLen);
}

// extra: [{ name, category, aliases[] }] e.g. lab-tracked products from the Tech tab
export function findTechnologies(papers, extra = []) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // product names are chosen by the lab, so they match in any capitalisation
  const lex = [...TECH_LEXICON, ...extra.map((x) => T(x.name, x.category || 'Lab-tracked products',
    [x.name, ...(x.aliases || [])].filter(Boolean).map((a) => `\\b${esc(a)}\\b`).join('|')))];
  const out = [];
  for (const t of lex) {
    const hits = [];
    for (const p of papers) {
      const s = [p.title || '', ...sentences(p.abstract, 8)].find((x) => x && t.re.test(x));   // titles always, however short
      if (s) hits.push({ id: p.id, year: yearOf(p), snippet: s.length > 260 ? s.slice(0, 257) + '…' : s, inTitle: t.re.test(p.title || '') });
    }
    if (!hits.length) continue;
    const years = hits.map((h) => h.year).filter(Boolean);
    const byYear = {};
    for (const y of years) byYear[y] = (byYear[y] || 0) + 1;
    out.push({ name: t.name, category: t.category, n: hits.length, share: hits.length / papers.length,
      firstYear: years.length ? Math.min(...years) : null, lastYear: years.length ? Math.max(...years) : null, byYear,
      papers: hits.sort((a, b) => (b.year || 0) - (a.year || 0)) });
  }
  // a broad entry (e.g. CRISPR-Cas9) should not hide the specific ones; sort by use
  return out.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

// ------------------------------------------------------------------ open questions
// Author-stated gaps in abstracts ("remains unclear", "little is known", "further studies are needed").
const GAP_CUES = [
  ['gap', String.raw`\b(remain|remains|remained)\s+(largely\s+|still\s+|poorly\s+|mostly\s+|completely\s+)?(unknown|unclear|elusive|obscure|controversial|undefined|unexplored|uncharacteri[sz]ed|unresolved|enigmatic|a mystery|an open question|to be (determined|elucidated|established|explored|defined|clarified|investigated))`],
  ['gap', String.raw`\b(is|are|was|were)\s+(still\s+|largely\s+|currently\s+|presently\s+|thus far\s+)?(unknown|unclear|not (yet\s+)?(well\s+|fully\s+|completely\s+)?(understood|known|characteri[sz]ed|defined)|poorly (understood|characteri[sz]ed|defined)|incompletely understood|debated|controversial|elusive)`],
  ['gap', String.raw`\b(little|less|nothing|limited information) is known\b`],
  ['gap', String.raw`\b(has|have) (not|never|rarely) been (fully\s+|systematically\s+|comprehensively\s+|directly\s+|thoroughly\s+)?(explored|investigated|characteri[sz]ed|addressed|determined|established|examined|studied|elucidated|tested|defined|assessed)`],
  ['gap', String.raw`\bit (is|remains) (unclear|unknown|not known|uncertain|undetermined|an open question)\b`],
  ['gap', String.raw`\b(open|key|unanswered|outstanding|unresolved|fundamental|central) questions?\b|\bknowledge gaps?\b|\bgaps? in (our )?(knowledge|understanding)`],
  ['gap', String.raw`\b(lack|paucity|absence|scarcity|dearth) of (data|evidence|studies|knowledge|understanding|information|tools|models|biomarkers|methods)`],
  ['future', String.raw`\b(further|future|additional|larger|prospective) (studies|work|research|investigations?|trials|validation|experiments)\s+(is|are|will be|would be)?\s*(needed|required|warranted|necessary)`],
  ['future', String.raw`\bwarrants? further (investigation|study|research)`],
].map(([kind, re]) => ({ kind, re: new RegExp(re, 'i') }));

export function extractOpenQuestions(papers) {
  const out = [];
  for (const p of papers) {
    for (const s of sentences(p.abstract)) {
      const cue = GAP_CUES.find((c) => c.re.test(s));
      if (!cue) continue;
      const m = s.match(cue.re);
      out.push({ paperId: p.id, year: yearOf(p), kind: cue.kind, sentence: s.length > 400 ? s.slice(0, 397) + '…' : s,
        cue: m[0], cited_by: p.cited_by_count ?? null });
    }
  }
  return out.sort((a, b) => (b.year || 0) - (a.year || 0));
}

// Group similar gap statements (TF-IDF over the sentences, connected components).
export function groupQuestions(qs, { minScore = 0.22 } = {}) {
  const docs = qs.map((q, i) => ({ id: String(i), title: q.sentence, abstract: '' }));
  const pairs = textSimilarity(docs, { minScore, maxPerPaper: 6 });
  const parent = qs.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const { a, b } of pairs) parent[find(+a)] = find(+b);
  const groups = new Map();
  qs.forEach((q, i) => (groups.get(find(i)) || groups.set(find(i), []).get(find(i))).push(q));
  // label each group by its most frequent informative terms
  const df = new Map();
  for (const q of qs) for (const t of new Set(tokenize(q.sentence))) df.set(t, (df.get(t) || 0) + 1);
  const CUEWORDS = new Set(['unknown', 'unclear', 'remains', 'remain', 'understood', 'poorly', 'known', 'little', 'studies', 'needed', 'further', 'future', 'required', 'warranted', 'lack', 'question', 'questions', 'elusive', 'whether', 'investigated', 'explored', 'established', 'determined', 'however', 'still', 'largely', 'fully', 'characterized', 'characterised', 'mechanisms', 'mechanism', 'role']);
  return [...groups.values()].map((items) => {
    const tf = new Map();
    for (const q of items) for (const t of new Set(tokenize(q.sentence))) if (!CUEWORDS.has(t)) tf.set(t, (tf.get(t) || 0) + 1);
    const label = [...tf].filter(([t, n]) => items.length === 1 || n >= 2)
      .sort((x, y) => y[1] / Math.sqrt(df.get(y[0])) - x[1] / Math.sqrt(df.get(x[0])) || x[0].localeCompare(y[0])).slice(0, 3).map(([t]) => t);
    return { label, items: items.sort((a, b) => (b.year || 0) - (a.year || 0)), papers: new Set(items.map((q) => q.paperId)).size };
  }).sort((a, b) => b.papers - a.papers || b.items.length - a.items.length);
}

// ------------------------------------------------------------------ milestones
export function milestones(papers, { technologies = [], now = new Date().getFullYear(), perYear = 2 } = {}) {
  const inSet = new Map(papers.filter((p) => p.openalex_id).map((p) => [p.openalex_id, p]));
  const localCites = new Map();
  for (const p of papers) for (const r of new Set(p.refs || [])) if (inSet.has(r)) localCites.set(r, (localCites.get(r) || 0) + 1);
  const events = [];
  // 1. most cited per year (citations per year since publication, to compare old and new papers fairly)
  const byYear = new Map();
  for (const p of papers) {
    const y = yearOf(p);
    if (!y || p.cited_by_count == null) continue;
    (byYear.get(y) || byYear.set(y, []).get(y)).push({ p, rate: p.cited_by_count / Math.max(1, now - y + 1) });
  }
  for (const [y, list] of byYear) {
    list.sort((a, b) => b.rate - a.rate).slice(0, perYear).filter((x) => x.p.cited_by_count >= 10).forEach(({ p, rate }) =>
      events.push({ year: y, kind: 'highly_cited', paperId: p.id,
        reason: `${p.cited_by_count.toLocaleString()} citations (${rate.toFixed(0)}/year), among the 2 most cited of ${y} in this set` }));
  }
  // 2. central within the set: cited by several papers of the set
  const central = [...localCites].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 15);
  for (const [oa, n] of central) {
    const p = inSet.get(oa);
    if (yearOf(p)) events.push({ year: yearOf(p), kind: 'central', paperId: p.id, reason: `cited by ${n} other papers in this set` });
  }
  // 3. first use of each technology within the set
  for (const t of technologies) {
    if (!t.firstYear) continue;
    const first = t.papers.filter((h) => h.year === t.firstYear);
    if (first.length) events.push({ year: t.firstYear, kind: 'tech_first', paperId: first[0].id, tech: t.name,
      reason: `earliest paper in this set using ${t.name}${first.length > 1 ? ` (with ${first.length - 1} other${first.length > 2 ? 's' : ''})` : ''}` });
  }
  // merge events on the same paper
  const merged = new Map();
  for (const e of events) {
    const k = e.paperId;
    if (!merged.has(k)) merged.set(k, { ...e, kinds: [e.kind], reasons: [e.reason], techs: e.tech ? [e.tech] : [] });
    else {
      const m = merged.get(k);
      if (!m.kinds.includes(e.kind)) m.kinds.push(e.kind);
      m.reasons.push(e.reason);
      if (e.tech) m.techs.push(e.tech);
    }
  }
  return [...merged.values()].sort((a, b) => a.year - b.year);
}

// ------------------------------------------------------------------ suggested fields
// Communities in the paper-link network (citations, shared references, similar wording);
// falls back to OpenAlex primary topics when the library has no links yet.
export function suggestFields(papers, links, { minSize = 3, max = 12 } = {}) {
  const ids = new Set(papers.map((p) => p.id));
  const W = { cites: 1, coupled: 1, similar: 0.6, manual: 1 };
  const agg = new Map();
  for (const l of links) {
    if (!ids.has(l.source_id) || !ids.has(l.target_id) || !(l.kind in W)) continue;
    const [a, b] = l.source_id < l.target_id ? [l.source_id, l.target_id] : [l.target_id, l.source_id];
    const k = a + '|' + b;
    agg.set(k, (agg.get(k) || 0) + W[l.kind] * (l.kind === 'cites' || l.kind === 'manual' ? 1 : Math.max(0.2, l.score || 0.2)));
  }
  const byId = new Map(papers.map((p) => [p.id, p]));
  let groups = [];
  let method = 'network';
  if (agg.size >= 5) {
    const edges = [...agg].map(([k, weight]) => { const [a, b] = k.split('|'); return { a, b, weight }; });
    const comm = louvain([...new Set(edges.flatMap((e) => [e.a, e.b]))].sort(), edges);
    const g = new Map();
    for (const [id, c] of comm) (g.get(c) || g.set(c, []).get(c)).push(byId.get(id));
    groups = [...g.values()];
  } else {
    method = 'topics';
    const g = new Map();
    for (const p of papers) { const t = p.oa_meta?.topics?.[0]?.name; if (t) (g.get(t) || g.set(t, []).get(t)).push(p); }
    groups = [...g.values()];
  }
  // describe each group by labels that are over-represented relative to the whole library
  const labelsOf = (p) => [...new Set([...(p.oa_meta?.topics || []).map((t) => t.name), ...(p.oa_meta?.keywords || []).map((k) => k.name), ...(p.tags || [])])];
  const libFreq = new Map();
  for (const p of papers) for (const l of labelsOf(p)) libFreq.set(l, (libFreq.get(l) || 0) + 1);
  return groups.filter((ps) => ps.length >= minSize).map((ps) => {
    const f = new Map();
    for (const p of ps) for (const l of labelsOf(p)) f.set(l, (f.get(l) || 0) + 1);
    const lift = (l, n) => (n / ps.length) / (libFreq.get(l) / papers.length);
    const terms = [...f].filter(([, n]) => n >= Math.max(2, ps.length * 0.15))
      .sort((a, b) => lift(b[0], b[1]) * Math.log(1 + b[1]) - lift(a[0], a[1]) * Math.log(1 + a[1])).slice(0, 4).map(([l, n]) => ({ label: l, n }));
    const years = ps.map(yearOf).filter(Boolean);
    return { name: terms[0]?.label || 'Unlabelled group', terms, paperIds: ps.map((p) => p.id), size: ps.length,
      years: years.length ? [Math.min(...years), Math.max(...years)] : null, method };
  }).sort((a, b) => b.size - a.size).slice(0, max);
}
