// Find tags that carry no biological meaning: MeSH check tags (Animals, Humans,
// Mice, Aged, Male…), publication types and funding labels, generic study-design
// headings, countries, and import artefacts. Pure functions; no database access.

const set = (s) => new Set(s.split('|'));

// Each group: key, label, why (shown to the user), on (ticked by default), test(normalised tag).
const ORGANISM = set('animals|animal|humans|human|mice|mouse|rats|rat|rabbits|dogs|cats|cattle|swine|sheep|chickens|' +
  'zebrafish|drosophila|drosophila melanogaster|xenopus|xenopus laevis|caenorhabditis elegans|saccharomyces cerevisiae|' +
  'macaca mulatta|primates|cricetinae|guinea pigs|mammals|vertebrates|eukaryota|rodentia|murinae|muridae|sus scrofa');
const ORGANISM_RE = /^(mice|rats|rats?|mouse),\s*(inbred|knockout|transgenic|nude|scid|mutant strains|congenic|hairless|obese)\b/;
const DEMOGRAPHIC = set('male|female|aged|adult|middle aged|aged, 80 and over|aged 80 and over|80 and over|young adult|adolescent|' +
  'child|child, preschool|preschool|infant|infant, newborn|newborn|frail elderly|elderly|middle-aged');
const PUBTYPE = set('journal article|article|research article|research-article|original article|original research|review|review article|' +
  'reviews|review literature as topic|systematic review|meta-analysis|comparative study|english abstract|letter|editorial|comment|' +
  'news|case reports|clinical trial|randomized controlled trial|multicenter study|observational study|validation study|' +
  'evaluation study|preprint|historical article|published erratum|retracted publication|practice guideline|guideline|' +
  'video-audio media|introductory journal article|congress|lecture|biography|portrait|twin study|clinical study|' +
  'non-u.s. gov\'t|u.s. gov\'t|p.h.s.|n.i.h.|extramural|intramural');
const PUBTYPE_RE = /^(research support|journal article|clinical trial|controlled clinical trial)\b|\bgov'?t\b|\bn\.i\.h\b|non-p\.h\.s/;
const GENERIC = set('time factors|reproducibility of results|sensitivity and specificity|retrospective studies|prospective studies|' +
  'cohort studies|follow-up studies|cross-sectional studies|case-control studies|longitudinal studies|treatment outcome|' +
  'risk factors|risk assessment|incidence|prevalence|molecular sequence data|base sequence|amino acid sequence|' +
  'sequence alignment|sequence homology, amino acid|cells, cultured|cell line|cell line, tumor|cell line, transformed|' +
  'models, biological|models, animal|models, genetic|models, molecular|models, theoretical|models, statistical|' +
  'disease models, animal|computer simulation|algorithms|statistics as topic|data interpretation, statistical|' +
  'surveys and questionnaires|questionnaires|pilot projects|feasibility studies|research design|reference values|' +
  'methods|time|kinetics|dose-response relationship, drug|cells|biology|research|science|medicine|' +
  'hela cells|hek293 cells|cos cells|nih 3t3 cells|3t3 cells|cricetulus|cho cells');
const GEO = set('united states|usa|u.s.|china|japan|germany|france|italy|spain|united kingdom|uk|great britain|england|' +
  'scotland|wales|ireland|canada|australia|new zealand|india|brazil|korea|republic of korea|south korea|taiwan|' +
  'netherlands|sweden|norway|denmark|finland|switzerland|austria|belgium|israel|singapore|hong kong|europe|asia|' +
  'africa|north america|south america|cambridge|london|boston|new york|california');
const SOURCE = set('zotero|from-literature|imported|import|mendeley|endnote|papers|pubmed|europe pmc|scopus|web of science');

export const TAG_GROUPS = [
  { key: 'organism', label: 'Organism / species check tags', on: true,
    why: 'MeSH “check tags” added to almost every indexed paper (Animals, Humans, Mice, Rats…). They describe what was studied in, not the biology.',
    test: (t) => ORGANISM.has(t) || ORGANISM_RE.test(t) },
  { key: 'demographic', label: 'Age / sex check tags', on: true,
    why: 'MeSH age and sex check tags (Male, Female, Aged, Adult, Middle Aged…). Present on most clinical papers; they do not separate topics.',
    test: (t) => DEMOGRAPHIC.has(t) },
  { key: 'pubtype', label: 'Publication types & funding labels', on: true,
    why: 'Article type and funder labels (Journal Article, Review, Research Support, N.I.H., Extramural…). Bibliographic, not biological.',
    test: (t) => PUBTYPE.has(t) || PUBTYPE_RE.test(t) },
  { key: 'generic', label: 'Generic study-design / method headings', on: true,
    why: 'Indexing headings that apply to any field (Time Factors, Reproducibility of Results, Molecular Sequence Data, Cells, Cultured, Disease Models, Animal…).',
    test: (t) => GENERIC.has(t) },
  { key: 'geo', label: 'Countries & places', on: true,
    why: 'Geographic headings (United States, China, England…). Where the authors or patients were, not what the paper is about.',
    test: (t) => GEO.has(t) },
  { key: 'artefact', label: 'Import artefacts', on: true,
    why: 'Numbers, single characters, reference-manager flags and very long strings left over from imports.',
    test: (t) => /^[\d\s.,:;/#-]+$/.test(t) || t.length < 2 || t.length > 80 || /^[#_]/.test(t) || /\bno (doi|pdf|abstract)\b|^to[- ]?read$|^read$|^unread$|^duplicate/.test(t) },
  { key: 'source', label: 'Source labels (where a paper came from)', on: false,
    why: 'Added by imports to record provenance (zotero, from-literature). Not biological, but useful for finding a batch again; kept unless you tick them.',
    test: (t) => SOURCE.has(t) },
];

// Lower-case, drop MeSH major-topic stars and surrounding punctuation, collapse spaces.
export function normTag(tag) {
  return String(tag || '').toLowerCase().replace(/\*/g, '').replace(/\s+/g, ' ').replace(/^[\s'"]+|[\s'"]+$/g, '').trim();
}

// The group a tag falls into, or null when it looks meaningful. A MeSH heading with a
// subheading ("Mice/genetics") is judged by its main heading.
export function classifyTag(tag) {
  const t = normTag(tag);
  const main = t.includes('/') && !/^[\d\s./-]+$/.test(t) ? t.split('/')[0].trim() : t;
  for (const g of TAG_GROUPS) if (g.test(t) || (main !== t && g.key !== 'artefact' && g.test(main))) return g.key;
  return null;
}

// counts: [{ tag, n_papers, n_projects }] (the tag_counts view).
// Returns the groups that have tags, each with its tags sorted by use.
export function reviewTags(counts) {
  const out = TAG_GROUPS.map((g) => ({ key: g.key, label: g.label, why: g.why, on: g.on, tags: [] }));
  const byKey = Object.fromEntries(out.map((g) => [g.key, g]));
  for (const c of counts || []) {
    const k = classifyTag(c.tag);
    if (k) byKey[k].tags.push({ tag: c.tag, papers: c.n_papers || 0, projects: c.n_projects || 0 });
  }
  for (const g of out) g.tags.sort((a, b) => b.papers + b.projects - a.papers - a.projects || a.tag.localeCompare(b.tag));
  return out.filter((g) => g.tags.length);
}

// Drop non-informative tags (every group ticked by default) from a list of tags
// coming from a file or a metadata service. Source labels are kept.
const DROP = new Set(TAG_GROUPS.filter((g) => g.on).map((g) => g.key));
export const informativeTags = (tags) => (tags || []).filter((t) => !DROP.has(classifyTag(t)));

// Remove `drop` (a Set of tags) from one row's tags; null when nothing changes.
export function withoutTags(tags, drop) {
  const next = (tags || []).filter((t) => !drop.has(t));
  return next.length === (tags || []).length ? null : next;
}

// ------------------------------------------------------------------ duplicates
// Spelling variants that name the same thing.
const UK_US = [[/tumour/g, 'tumor'], [/colour/g, 'color'], [/behaviour/g, 'behavior'], [/haem/g, 'hem'], [/oesophag/g, 'esophag'],
  [/oestr/g, 'estr'], [/anaem/g, 'anem'], [/leukaem/g, 'leukem'], [/foet/g, 'fet'], [/paediatr/g, 'pediatr'], [/ageing/g, 'aging'],
  [/signalling/g, 'signaling'], [/modelling/g, 'modeling'], [/labelling/g, 'labeling'], [/travelling/g, 'traveling'],
  [/centre/g, 'center'], [/fibre/g, 'fiber'], [/litre/g, 'liter'], [/isation/g, 'ization'], [/ise(d|s)?\b/g, 'ize$1'], [/yse(d|s)?\b/g, 'yze$1']];
const IRREGULAR = { metastases: 'metastasis', analyses: 'analysis', hypotheses: 'hypothesis', syntheses: 'synthesis', nuclei: 'nucleus',
  mice: 'mouse', bacteria: 'bacterium', criteria: 'criterion', phenomena: 'phenomenon', loci: 'locus', fungi: 'fungus',
  stimuli: 'stimulus', indices: 'index', matrices: 'matrix', vertices: 'vertex', diagnoses: 'diagnosis', prognoses: 'prognosis' };
const NO_STRIP = /(ss|us|is|ics|sis|xis|ous|as|os)$/;   // keep: mass, virus, metastasis, genomics, axis, ras, kras…

function singular(w) {
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (w.length < 4 || /\d/.test(w) || NO_STRIP.test(w)) return w;
  if (/ies$/.test(w) && w.length > 4) return w.slice(0, -3) + 'y';
  if (/(ch|sh|x|ss)es$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w)) return w.slice(0, -1);
  return w;
}

// Canonical form: case, MeSH stars, hyphens/underscores/dots, UK/US spelling, plurals.
export function tagKey(tag) {
  let t = normTag(tag).replace(/[‐-―]/g, '-').replace(/['’]/g, '');
  for (const [re, to] of UK_US) t = t.replace(re, to);
  return t.split(/[\s\-_.,;:()]+/).filter(Boolean).map(singular).join(' ');
}
// Same words in any order ("transcriptomics, spatial" = "spatial transcriptomics").
const setKey = (k) => k.split(' ').sort().join(' ');
const compactKey = (k) => k.replace(/ /g, '');

function editDistance1(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return a === b;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
// Typos only: long enough words, and never a change in a number (tp53/tp63, cd4/cd8, il-6/il-8).
function typoPair(a, b) {
  if (Math.min(a.length, b.length) < 7 || !editDistance1(a, b)) return false;
  return a.replace(/\D/g, '') === b.replace(/\D/g, '');
}

// counts: tag_counts rows. Returns clusters of tags that look like one concept:
// [{ tags: [{ tag, papers, projects }], target, sure, reason }], most used first.
// sure = same canonical form (case, spelling, plural, hyphen, word order);
// otherwise a likely typo or a run-together form, left for a person to decide.
export function findSimilarTags(counts) {
  const items = (counts || []).filter((c) => c.tag).map((c) => ({ tag: c.tag, papers: c.n_papers || 0, projects: c.n_projects || 0, key: tagKey(c.tag) }));
  const parent = items.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const why = new Map();   // root -> reasons
  const join = (i, j, reason) => {
    const a = find(i), b = find(j);
    if (a !== b) parent[b] = a;
    const r = find(i);
    why.set(r, new Set([...(why.get(a) || []), ...(why.get(b) || []), reason]));
  };
  const pairReason = (a, b) => (a === b ? 'form' : setKey(a) === setKey(b) ? 'order' : 'compact');
  const byKey = (f) => {
    const m = new Map();
    items.forEach((x, i) => { const k = f(x.key); if (!k) return; if (m.has(k)) join(m.get(k), i, pairReason(items[m.get(k)].key, x.key)); else m.set(k, i); });
  };
  byKey((k) => k);
  byKey(setKey);
  byKey(compactKey);
  // likely typos: compare within buckets of similar length to keep this cheap
  const byLen = new Map();
  items.forEach((x, i) => { const L = x.key.length; (byLen.get(L) || byLen.set(L, []).get(L)).push(i); });
  for (const [L, idx] of byLen) {
    const near = [...idx, ...(byLen.get(L + 1) || [])];
    for (const i of idx) for (const j of near) if (j > i && find(i) !== find(j) && typoPair(items[i].key, items[j].key)) join(i, j, 'typo');
  }
  const groups = new Map();
  items.forEach((x, i) => { const r = find(i); (groups.get(r) || groups.set(r, []).get(r)).push(x); });
  const out = [];
  for (const [r, g] of groups) {
    if (g.length < 2) continue;
    const reasons = why.get(r) || new Set();
    g.sort((a, b) => b.papers + b.projects - a.papers - a.projects || a.tag.length - b.tag.length || a.tag.localeCompare(b.tag));
    const sure = !reasons.has('typo') && !reasons.has('compact');
    // most used; but prefer the lower-case spelling of it (tags are typed in lower case)
    // and natural word order over MeSH inversion ("dna methylation", not "methylation, dna")
    const pool = g.filter((x) => !x.tag.includes(',')).length ? g.filter((x) => !x.tag.includes(',')) : g;
    const target = pool.find((x) => x.tag === x.tag.toLowerCase() && x.tag === pool[0].tag.toLowerCase())?.tag || pool[0].tag;
    out.push({ tags: g.map(({ tag, papers, projects }) => ({ tag, papers, projects })), target, sure,
      reason: reasons.has('typo') ? 'one letter apart' : reasons.has('compact') ? 'same letters, different spacing' : reasons.has('order') ? 'same words, different order' : 'same term (case, spelling, plural or hyphen)' });
  }
  return out.sort((a, b) => b.sure - a.sure || sumUse(b) - sumUse(a));
}
const sumUse = (c) => c.tags.reduce((n, t) => n + t.papers + t.projects, 0);

// Rename tags on one row: map is Map(oldTag -> newTag). Null when nothing changes.
export function renameTags(tags, map) {
  const before = tags || [];
  const next = [...new Set(before.map((t) => map.get(t) ?? t))];
  return next.length === before.length && next.every((t, i) => t === before[i]) ? null : next;
}
