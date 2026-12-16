// Specific platforms / assays / commercial systems within each technology class,
// so fields can be compared on what they actually use (e.g. MERFISH in
// neuroscience vs Visium/Xenium in cancer). Pure; tested in tests/platforms.test.mjs.
//
// Each entry: name, vendor, cls (matches a class in analysis.js TECH_LEXICON where one
// exists), re (case-insensitive), cs (case-sensitive acronyms), q (Europe PMC query).
import { sentences, acronymMatcher } from './analysis.js';

const P = (name, vendor, cls, re, cs, q) => {
  const a = re ? new RegExp(re, 'i') : null, b = cs ? acronymMatcher(cs) : null;
  return { name, vendor, cls, q, test: (x) => !!((a && a.test(x)) || (b && b.test(x))) };
};
const ST = 'Spatial transcriptomics', SC = 'Single-cell RNA-seq', SP = 'Spatial proteomics / multiplex imaging';

export const PLATFORMS = [
  // ---- spatial transcriptomics
  P('Visium (standard)', '10x Genomics', ST, String.raw`\bVisium\b(?!\s*HD)(?![- ]?CytAssist HD)`, null, '"Visium" NOT "Visium HD"'),
  P('Visium HD', '10x Genomics', ST, String.raw`\bVisium\s*HD\b`, null, '"Visium HD"'),
  P('Xenium', '10x Genomics', ST, String.raw`\bXenium\b`, null, '"Xenium"'),
  P('MERFISH / MERSCOPE', 'Vizgen', ST, String.raw`\bMERSCOPE\b|multiplexed error[- ]robust FISH`, String.raw`\bMERFISH\b`, '"MERFISH" OR "MERSCOPE"'),
  P('CosMx SMI', 'NanoString / Bruker', ST, String.raw`\bCosMx\b`, null, '"CosMx"'),
  P('GeoMx DSP', 'NanoString / Bruker', ST, String.raw`\bGeoMx\b|digital spatial profil`, null, '"GeoMx" OR "digital spatial profiling"'),
  P('Stereo-seq', 'BGI / STOmics', ST, String.raw`\bStereo[- ]seq\b|\bSTOmics\b`, null, '"Stereo-seq" OR "STOmics"'),
  P('Slide-seq / Curio Seeker', 'Broad / Curio', ST, String.raw`\bSlide[- ]seq(V2)?\b|Curio Seeker`, null, '"Slide-seq" OR "Slide-seqV2" OR "Curio Seeker"'),
  P('seqFISH / seqFISH+', 'Spatial Genomics', ST, String.raw`\bseqFISH\+?`, null, '"seqFISH"'),
  P('STARmap', 'academic', ST, null, String.raw`\bSTARmap\b`, '"STARmap"'),
  P('DBiT-seq', 'AtlasXomics', ST, String.raw`\bDBiT[- ]seq\b`, null, '"DBiT-seq"'),
  P('Molecular Cartography', 'Resolve Biosciences', ST, String.raw`Molecular Cartography`, null, '"Molecular Cartography"'),
  P('osmFISH / smFISH panels', 'academic', ST, String.raw`\bosmFISH\b|\bsmFISH\b|\bEEL[- ]FISH\b`, null, '"osmFISH" OR "smFISH"'),
  P('HDST / Seq-Scope / Pixel-seq', 'academic', ST, String.raw`\bHDST\b|Seq[- ]Scope|Pixel[- ]seq|Open[- ]ST\b`, null, '"HDST" OR "Seq-Scope" OR "Pixel-seq"'),
  // ---- single-cell RNA-seq
  P('10x Chromium', '10x Genomics', SC, String.raw`10x Genomics Chromium|Chromium (Single Cell|Controller|X\b|iX\b|Next GEM|Flex)|10x (Genomics )?(single[- ]cell|3['′]|5['′])|10x Genomics platform`, null, '"10x Chromium" OR "Chromium Single Cell" OR "10x Genomics single cell"'),
  P('Smart-seq2/3', 'academic', SC, String.raw`\bSmart[- ]seq[23]?\b`, null, '"Smart-seq2" OR "Smart-seq3" OR "Smart-seq"'),
  P('Drop-seq', 'academic', SC, String.raw`\bDrop[- ]seq\b`, null, '"Drop-seq"'),
  P('inDrop', '1CellBio', SC, String.raw`\binDrops?\b`, null, '"inDrop"'),
  P('SPLiT-seq / Parse Evercode', 'Parse Biosciences', SC, String.raw`\bSPLiT[- ]seq\b|Parse Biosciences|Evercode`, null, '"SPLiT-seq" OR "Parse Biosciences" OR "Evercode"'),
  P('sci-RNA-seq', 'academic / Scale Bio', SC, String.raw`\bsci[- ]RNA[- ]seq\d?\b|Scale Bio`, null, '"sci-RNA-seq" OR "Scale Biosciences"'),
  P('BD Rhapsody', 'BD', SC, String.raw`BD Rhapsody`, null, '"BD Rhapsody"'),
  P('Seq-Well', 'academic', SC, String.raw`\bSeq[- ]Well\b`, null, '"Seq-Well"'),
  P('CEL-seq2 / MARS-seq', 'academic', SC, String.raw`\bCEL[- ]seq2?\b|\bMARS[- ]seq2?\b`, null, '"CEL-seq2" OR "MARS-seq"'),
  P('PIPseq / Fluent', 'Fluent / Illumina', SC, String.raw`\bPIPseq\b|Fluent BioSciences`, null, '"PIPseq"'),
  // ---- single-cell epigenomics
  P('10x Multiome', '10x Genomics', 'Single-cell multiome / CITE-seq', String.raw`10x (Genomics )?Multiome|Chromium (Single Cell )?Multiome`, null, '"10x Multiome" OR "Chromium Multiome"'),
  P('CITE-seq', 'academic / BioLegend TotalSeq', 'Single-cell multiome / CITE-seq', String.raw`\bCITE[- ]seq\b|TotalSeq`, null, '"CITE-seq" OR "TotalSeq"'),
  P('SHARE-seq / SNARE-seq', 'academic', 'Single-cell ATAC-seq', String.raw`\bSHARE[- ]seq\b|\bSNARE[- ]seq\b`, null, '"SHARE-seq" OR "SNARE-seq"'),
  P('sci-ATAC-seq', 'academic', 'Single-cell ATAC-seq', String.raw`\bsci[- ]ATAC`, null, '"sci-ATAC-seq"'),
  // ---- spatial proteomics / multiplex imaging
  P('CODEX / PhenoCycler', 'Akoya', SP, String.raw`PhenoCycler`, String.raw`\bCODEX\b`, '"CODEX" OR "PhenoCycler"'),
  P('Imaging mass cytometry (Hyperion)', 'Standard BioTools', SP, String.raw`imaging mass cytometry|Hyperion`, String.raw`\bIMC\b`, '"imaging mass cytometry" OR "Hyperion"'),
  P('MIBI-TOF', 'Ionpath', SP, String.raw`multiplexed ion beam`, String.raw`\bMIBI(-TOF)?\b`, '"MIBI" OR "multiplexed ion beam imaging"'),
  P('CyCIF', 'academic', SP, String.raw`\bt?CyCIF\b|cyclic immunofluorescence`, null, '"CyCIF" OR "cyclic immunofluorescence"'),
  P('COMET', 'Lunaphore', SP, String.raw`Lunaphore`, String.raw`\bCOMET\b`, '"Lunaphore" OR "COMET platform"'),
  P('Orion', 'RareCyte', SP, String.raw`RareCyte`, null, '"RareCyte"'),
  P('MACSima', 'Miltenyi', SP, String.raw`MACSima`, null, '"MACSima"'),
  P('Vectra / Opal mIHC', 'Akoya', SP, String.raw`\bVectra\b|\bOpal\b (multiplex|staining|kit)|Vectra Polaris`, null, '"Vectra" OR "Opal multiplex"'),
  // ---- sequencing instruments
  P('PacBio (Sequel / Revio)', 'PacBio', 'Long-read sequencing', String.raw`\bPacBio\b|Pacific Biosciences|\bRevio\b|\bSequel (II|IIe)\b`, String.raw`\bHiFi\b`, '"PacBio" OR "Pacific Biosciences"'),
  P('Oxford Nanopore', 'Oxford Nanopore', 'Long-read sequencing', String.raw`nanopore|MinION|PromethION|GridION`, String.raw`\bONT\b`, '"nanopore sequencing" OR "MinION" OR "PromethION"'),
  P('Illumina (NovaSeq / NextSeq / HiSeq)', 'Illumina', 'Short-read sequencing', String.raw`\bNovaSeq\b|\bNextSeq\b|\bHiSeq\b|\bMiSeq\b|Illumina (sequenc|platform)`, null, '"NovaSeq" OR "NextSeq" OR "HiSeq"'),
  P('MGI DNBSEQ', 'MGI / BGI', 'Short-read sequencing', String.raw`DNBSEQ|\bBGISEQ\b|\bMGISEQ\b`, null, '"DNBSEQ" OR "BGISEQ" OR "MGISEQ"'),
  P('Element AVITI', 'Element Biosciences', 'Short-read sequencing', String.raw`\bAVITI\b|Element Biosciences`, null, '"AVITI"'),
  // ---- proteomics
  P('Orbitrap (Exploris / Astral)', 'Thermo Fisher', 'Mass-spectrometry proteomics', String.raw`Orbitrap|Exploris|Astral`, null, '"Orbitrap"'),
  P('timsTOF', 'Bruker', 'Mass-spectrometry proteomics', String.raw`timsTOF`, null, '"timsTOF"'),
  P('Olink', 'Olink / Thermo Fisher', 'Affinity proteomics', String.raw`\bOlink\b|proximity extension assay`, null, '"Olink" OR "proximity extension assay"'),
  P('SomaScan', 'SomaLogic / Standard BioTools', 'Affinity proteomics', String.raw`SomaScan|SOMAmer|SomaLogic`, null, '"SomaScan" OR "SomaLogic"'),
  // ---- cytometry
  P('CyTOF (Helios / XT)', 'Standard BioTools', 'Flow / mass cytometry', String.raw`\bCyTOF\b|(?<!imaging )mass cytometr`, null, '"CyTOF" OR "mass cytometry"'),
  P('Spectral flow (Aurora / ID7000)', 'Cytek / Sony', 'Flow / mass cytometry', String.raw`spectral (flow )?cytometr|Cytek|Aurora cytometer|ID7000`, null, '"spectral flow cytometry" OR "Cytek Aurora"'),
  // ---- CRISPR screens and editing
  P('Brunello / Brie libraries', 'Addgene (Broad)', 'CRISPR knockout screens', String.raw`\bBrunello\b|\bBrie library`, null, '"Brunello library"'),
  P('GeCKO library', 'Addgene (Zhang lab)', 'CRISPR knockout screens', String.raw`\bGeCKO(v2)?\b`, null, '"GeCKO"'),
  P('TKOv3 / Avana libraries', 'academic / Broad', 'CRISPR knockout screens', String.raw`\bTKOv3\b|\bAvana\b|\bToronto KnockOut`, null, '"TKOv3" OR "Avana library"'),
  P('Perturb-seq / CROP-seq', 'academic', 'Perturb-seq', String.raw`Perturb[- ]seq|CROP[- ]seq`, null, '"Perturb-seq" OR "CROP-seq"'),
  P('Prime editing (PE2–PE7)', 'academic', 'Base / prime editing', String.raw`prime edit`, String.raw`\bPE[2-7]\b`, '"prime editing"'),
  P('Base editors (ABE / CBE)', 'academic', 'Base / prime editing', String.raw`base edit`, String.raw`\b(ABE8?e?|CBE|BE4(max)?)\b`, '"base editing" OR "base editor"'),
  // ---- liquid biopsy
  P('Guardant360', 'Guardant Health', 'Liquid biopsy / cfDNA', String.raw`Guardant ?360|Guardant Health`, null, '"Guardant360"'),
  P('FoundationOne Liquid CDx', 'Foundation Medicine', 'Liquid biopsy / cfDNA', String.raw`FoundationOne ?Liquid`, null, '"FoundationOne Liquid"'),
  P('Signatera', 'Natera', 'Liquid biopsy / cfDNA', String.raw`Signatera`, null, '"Signatera"'),
  P('CAPP-seq / TAm-seq', 'academic', 'Liquid biopsy / cfDNA', String.raw`\bCAPP[- ]seq\b|\bTAm[- ]seq\b`, null, '"CAPP-seq" OR "TAm-Seq"'),
  // ---- lineage tracing
  P('CellTag / LARRY', 'academic', 'Lineage tracing / barcoding', String.raw`\bCellTag|\bLARRY\b`, null, '"CellTag" OR "LARRY barcoding"'),
  P('GESTALT / CARLIN (CRISPR recorders)', 'academic', 'Lineage tracing / barcoding', String.raw`\bGESTALT\b|\bCARLIN\b|scGESTALT|Polylox`, null, '"GESTALT" OR "CARLIN"'),
  // ---- imaging
  P('Expansion microscopy', 'academic', 'Super-resolution microscopy', String.raw`expansion microscopy`, String.raw`\bExM\b`, '"expansion microscopy"'),
  P('MINFLUX', 'abberior', 'Super-resolution microscopy', String.raw`\bMINFLUX\b`, null, '"MINFLUX"'),
  P('Lattice light-sheet', 'academic / Zeiss', 'Light-sheet / 3D imaging', String.raw`lattice light[- ]sheet`, null, '"lattice light-sheet"'),
];

// Platforms mentioned in each paper's title/abstract. `products`: lab-tracked products
// from the Tech tab ({name, vendor, category, aliases}); a product with the same name as a
// catalogue platform replaces it, so nothing is counted twice.
export function findPlatforms(papers, products = []) {
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const own = products.map((x) => P(x.name, x.vendor || '', x.category || 'Lab-tracked products',   // any capitalisation
    [x.name, ...(x.aliases || [])].filter(Boolean).map((a) => `\\b${escRe(a)}\\b`).join('|'), null,
    [x.name, ...(x.aliases || [])].filter(Boolean).map((a) => `"${a.replace(/"/g, '')}"`).join(' OR ')));
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const ownNames = new Set(products.map((x) => norm(x.name)));
  const catalogue = PLATFORMS.filter((p) => !ownNames.has(norm(p.name)) && !ownNames.has(norm(p.name.split(' (')[0])));
  const out = [];
  for (const pl of [...catalogue, ...own]) {
    const hits = [];
    for (const paper of papers) {
      const s = [paper.title || '', ...sentences(paper.abstract, 8)].find((x) => x && pl.test(x));
      if (s) hits.push({ id: paper.id, year: paper.oa_meta?.year ?? paper.year ?? null, snippet: s.length > 260 ? s.slice(0, 257) + '…' : s });
    }
    if (!hits.length) continue;
    const years = hits.map((h) => h.year).filter(Boolean);
    out.push({ name: pl.name, vendor: pl.vendor, cls: pl.cls, q: pl.q, n: hits.length, share: hits.length / papers.length,
      firstYear: years.length ? Math.min(...years) : null, papers: hits.sort((a, b) => (b.year || 0) - (a.year || 0)) });
  }
  return out.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

// Platform use in the set vs a comparison set (rest of library, or another field).
// Share = papers mentioning the platform / papers in that set. Ratio is shown only when both counts exist.
export function comparePlatforms(setPlatforms, otherPlatforms, nSet, nOther) {
  const other = new Map(otherPlatforms.map((p) => [p.name, p]));
  const names = new Set([...setPlatforms.map((p) => p.name), ...otherPlatforms.map((p) => p.name)]);
  const base = new Map([...setPlatforms, ...otherPlatforms].map((p) => [p.name, p]));
  return [...names].map((name) => {
    const a = setPlatforms.find((p) => p.name === name)?.n || 0, b = other.get(name)?.n || 0;
    const sa = nSet ? a / nSet : 0, sb = nOther ? b / nOther : 0;
    return { name, vendor: base.get(name).vendor, cls: base.get(name).cls, n: a, nOther: b, share: sa, shareOther: sb,
      ratio: a && b ? sa / sb : null, only: a && !b ? 'set' : !a && b ? 'other' : null };
  }).sort((x, y) => y.n - x.n || y.nOther - x.nOther || x.name.localeCompare(y.name));
}

// ---------------------------------------------------------------- whole-literature comparison
// "telomere crisis, \"alternative lengthening\"" → ((telomere AND crisis) OR "alternative lengthening")
export function fieldTermsToQuery(text) {
  const terms = String(text || '').split(/[,;\n]/).map((t) => t.trim()).filter(Boolean);
  if (!terms.length) return '';
  const one = (t) => {
    const phrases = [...t.matchAll(/"([^"]+)"/g)].map((m) => `"${m[1]}"`);
    const words = t.replace(/"[^"]*"/g, ' ').split(/\s+/).filter(Boolean).map((w) => w.replace(/[()]/g, ''));
    const parts = [...phrases, ...words];
    return parts.length > 1 ? `(${parts.join(' AND ')})` : parts[0];
  };
  const q = terms.map(one).filter(Boolean);
  return q.length > 1 ? `(${q.join(' OR ')})` : q[0];
}

// counts: { [field]: { [platform]: hitCount } } → per field, each platform's share of
// all mentions of platforms in that class (so fields of different size are comparable).
export function platformMix(counts) {
  const out = {};
  for (const [f, byP] of Object.entries(counts)) {
    const total = Object.values(byP).reduce((s, n) => s + (n || 0), 0);
    out[f] = { total, shares: Object.fromEntries(Object.entries(byP).map(([p, n]) => [p, total ? (n || 0) / total : 0])) };
  }
  return out;
}

export const PLATFORM_CLASSES = [...new Set(PLATFORMS.map((p) => p.cls))];
