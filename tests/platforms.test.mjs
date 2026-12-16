import test from 'node:test';
import assert from 'node:assert/strict';
import { findPlatforms, comparePlatforms, fieldTermsToQuery, platformMix, PLATFORMS } from '../site/js/platforms.js';

const P = (id, abstract, year = 2024) => ({ id, title: 't', abstract, year });
const names = (ps, products) => findPlatforms(ps, products).map((x) => x.name).sort();

test('distinguishes platforms within spatial transcriptomics', () => {
  assert.deepEqual(names([P('a', 'We profiled tumours with Visium HD and validated with Xenium.')]), ['Visium HD', 'Xenium']);
  assert.deepEqual(names([P('a', 'Sections were profiled on the 10x Visium platform.')]), ['Visium (standard)']);
  assert.deepEqual(names([P('a', 'We used MERFISH to map 500 genes in the mouse cortex.')]), ['MERFISH / MERSCOPE']);
  assert.deepEqual(names([P('a', 'Spatial profiling used CosMx SMI and GeoMx DSP.')]), ['CosMx SMI', 'GeoMx DSP']);
  for (const v of ['merFISH', 'MerFISH', 'MERFISH', 'merfish']) assert.deepEqual(names([P('a', `Brain sections were imaged by ${v} across 500 genes.`)]), ['MERFISH / MERSCOPE'], v);
  assert.deepEqual(names([P('a', 'Comet assays measured DNA damage after treatment.')]), [], 'sentence-initial ordinary word is not the COMET platform');
  assert.deepEqual(names([P('a', 'DNA damage was measured with the comet assay.')]), []);
  assert.deepEqual(names([P('a', 'Multiplex imaging used the COMET platform (Lunaphore).')]), ['COMET']);
  assert.deepEqual(names([P('a', 'Reads came from ont and hifi runs.')]), [], 'lowercase ambiguous acronyms do not match');
});

test('single-cell and other classes; generic words do not trigger', () => {
  assert.deepEqual(names([P('a', 'Cells were captured with the Chromium Single Cell 3′ kit (10x Genomics).')]), ['10x Chromium']);
  assert.deepEqual(names([P('a', 'Chromium exposure increased lung cancer risk.')]), [], 'the element chromium is not 10x');
  assert.deepEqual(names([P('a', 'We used Smart-seq2 and SPLiT-seq.')]), ['SPLiT-seq / Parse Evercode', 'Smart-seq2/3']);
  assert.deepEqual(names([P('a', 'Imaging mass cytometry (IMC) and CODEX panels were used.')]), ['CODEX / PhenoCycler', 'Imaging mass cytometry (Hyperion)']);
  assert.deepEqual(names([P('a', 'Libraries were sequenced on a NovaSeq 6000 and PacBio Revio.')]), ['Illumina (NovaSeq / NextSeq / HiSeq)', 'PacBio (Sequel / Revio)']);
});

test('lab-tracked product replaces the catalogue entry of the same name', () => {
  const r = findPlatforms([P('a', 'We used Visium HD.')], [{ name: 'Visium HD', vendor: '10x Genomics', category: 'Spatial transcriptomics', aliases: [] }]);
  assert.equal(r.length, 1);
  assert.equal(r[0].vendor, '10x Genomics');
  assert.equal(r[0].q, '"Visium HD"', 'literature query built from the product name');
  assert.equal(findPlatforms([P('a', 'we used visium hd here.')], [{ name: 'Visium HD', aliases: [] }]).length, 1, 'products match any capitalisation');
});

test('comparison with another set: shares, ratio, exclusive use', () => {
  const a = [{ name: 'MERFISH / MERSCOPE', vendor: 'Vizgen', cls: 'x', n: 6 }, { name: 'Xenium', vendor: '10x', cls: 'x', n: 2 }];
  const b = [{ name: 'Xenium', vendor: '10x', cls: 'x', n: 10 }, { name: 'Visium HD', vendor: '10x', cls: 'x', n: 5 }];
  const c = Object.fromEntries(comparePlatforms(a, b, 20, 100).map((r) => [r.name, r]));
  assert.equal(c['MERFISH / MERSCOPE'].only, 'set');
  assert.equal(c['Visium HD'].only, 'other');
  assert.equal(c['Xenium'].share, 0.1);
  assert.equal(c['Xenium'].shareOther, 0.1);
  assert.equal(c['Xenium'].ratio, 1);
});

test('field terms → Europe PMC query; mix normalised within each field', () => {
  assert.equal(fieldTermsToQuery('neuroscience'), 'neuroscience');
  assert.equal(fieldTermsToQuery('cancer, "tumour microenvironment"'), '(cancer OR "tumour microenvironment")');
  assert.equal(fieldTermsToQuery('mouse brain, cortex'), '((mouse AND brain) OR cortex)');
  const m = platformMix({ neuro: { MERFISH: 30, Xenium: 10 }, cancer: { MERFISH: 5, Xenium: 45 } });
  assert.equal(m.neuro.shares.MERFISH, 0.75);
  assert.equal(m.cancer.shares.Xenium, 0.9);
  assert.equal(m.cancer.total, 50);
});

test('every platform has a literature query and a class', () => {
  for (const p of PLATFORMS) { assert.ok(p.q && p.cls && p.vendor, p.name); }
});
