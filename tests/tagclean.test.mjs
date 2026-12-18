import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTag, reviewTags, informativeTags, withoutTags, normTag } from '../site/js/tagclean.js';

test('MeSH check tags and publication types are flagged', () => {
  for (const [t, g] of [['Animals', 'organism'], ['humans', 'organism'], ['Mice', 'organism'], ['Mice, Inbred C57BL', 'organism'],
    ['mice, knockout', 'organism'], ['Aged', 'demographic'], ['aged, 80 and over', 'demographic'], ['Male', 'demographic'],
    ['Middle Aged', 'demographic'], ['Journal Article', 'pubtype'], ["Research Support, Non-U.S. Gov't", 'pubtype'],
    ['research support, n.i.h., extramural', 'pubtype'], ['Review', 'pubtype'], ['Time Factors', 'generic'],
    ['Molecular Sequence Data', 'generic'], ['Cell Line, Tumor', 'generic'], ['United States', 'geo'], ['England', 'geo'],
    ['*Humans', 'organism'], ['Mice/genetics', 'organism'], ['2019', 'artefact'], ['x', 'artefact'], ['zotero', 'source']]) {
    assert.equal(classifyTag(t), g, t);
  }
});

test('biologically meaningful tags are kept', () => {
  for (const t of ['tp53', 'organoids', 'spatial transcriptomics', 'merfish', 'mouse models of cancer', 'telomere', 'car-t',
    'dna/chromatin imaging', 'breast neoplasms', 'tumor microenvironment', 'prognosis', 'pregnancy', 'single-cell analysis',
    'gene expression profiling', 'signal transduction', 'humanized mice', 'aging', 'mice models']) {
    assert.equal(classifyTag(t), null, t);
  }
});

test('reviewTags groups and sorts by use; informativeTags filters; withoutTags', () => {
  const g = reviewTags([{ tag: 'humans', n_papers: 50 }, { tag: 'animals', n_papers: 80 }, { tag: 'tp53', n_papers: 9 }, { tag: 'male', n_papers: 3, n_projects: 1 }]);
  assert.deepEqual(g.map((x) => x.key), ['organism', 'demographic']);
  assert.deepEqual(g[0].tags.map((t) => t.tag), ['animals', 'humans']);
  assert.deepEqual(informativeTags(['humans', 'tp53', 'zotero', 'journal article']), ['tp53', 'zotero']);
  assert.deepEqual(withoutTags(['a', 'humans', 'b'], new Set(['humans'])), ['a', 'b']);
  assert.equal(withoutTags(['a'], new Set(['humans'])), null);
  assert.equal(normTag('  *Mice  Inbred '), 'mice inbred');
});

import { findSimilarTags, renameTags, tagKey } from '../site/js/tagclean.js';

const rows = (pairs) => pairs.map(([tag, n]) => ({ tag, n_papers: n }));

test('tagKey folds case, UK/US spelling, plurals, hyphens', () => {
  assert.equal(tagKey('Tumour Microenvironments'), 'tumor microenvironment');
  assert.equal(tagKey('single-cell'), tagKey('Single Cell'));
  assert.equal(tagKey('metastases'), tagKey('metastasis'));
  assert.equal(tagKey('signalling'), tagKey('signaling'));
  assert.notEqual(tagKey('genomics'), tagKey('genomic'));
  assert.equal(tagKey('kras'), 'kras');
});

test('findSimilarTags: certain vs possible matches, target choice', () => {
  const c = findSimilarTags(rows([['tumour microenvironment', 2], ['tumor microenvironment', 5], ['Tumor Microenvironment', 1],
    ['organoid', 1], ['organoids', 9], ['methylation, dna', 6], ['dna methylation', 2], ['immunotherapy', 8], ['immunotheraphy', 1],
    ['tp53', 4], ['tp63', 4], ['cd4', 1], ['cd8', 1], ['il-6', 1], ['il-8', 1], ['brca1', 1], ['brca2', 1], ['merfish', 3]]));
  const find = (t) => c.find((g) => g.tags.some((x) => x.tag === t));
  assert.equal(find('tumour microenvironment').target, 'tumor microenvironment');
  assert.equal(find('tumour microenvironment').tags.length, 3);
  assert.ok(find('organoid').sure);
  assert.equal(find('organoid').target, 'organoids');
  assert.equal(find('methylation, dna').target, 'dna methylation');     // natural word order over MeSH inversion
  assert.equal(find('immunotheraphy').sure, false);                      // typo: offered, not ticked
  assert.equal(find('immunotheraphy').target, 'immunotherapy');
  for (const t of ['tp53', 'cd4', 'il-6', 'brca1', 'merfish']) assert.equal(find(t), undefined, t);
});

test('renameTags maps and de-duplicates', () => {
  const m = new Map([['organoid', 'organoids'], ['tumour microenvironment', 'tumor microenvironment']]);
  assert.deepEqual(renameTags(['organoid', 'organoids', 'tp53'], m), ['organoids', 'tp53']);
  assert.deepEqual(renameTags(['tumour microenvironment'], m), ['tumor microenvironment']);
  assert.equal(renameTags(['tp53'], m), null);
});

import { meshMain, pairKey } from '../site/js/tagclean.js';

test('broad headings and very common tags are offered unticked; kept tags never', () => {
  assert.equal(classifyTag('Neoplasms/genetics'), 'broad');
  assert.equal(classifyTag('Gene Expression Regulation, Neoplastic'), 'broad');
  const counts = [{ tag: 'cancer biology', n_papers: 40 }, { tag: 'tp53', n_papers: 5 }, { tag: 'humans', n_papers: 80 }, { tag: 'pregnancy', n_papers: 2 }];
  const g = reviewTags(counts, { nPapers: 100, keep: new Set(['humans']) });
  const common = g.find((x) => x.key === 'common');
  assert.deepEqual(common.tags.map((t) => t.tag), ['cancer biology']);
  assert.equal(common.on, false);
  assert.ok(!g.some((x) => x.tags.some((t) => t.tag === 'humans')));
  assert.deepEqual(informativeTags(['humans', 'tp53'], new Set(['humans'])), ['humans', 'tp53']);
});

test('MeSH subheadings merge into the main heading; non-MeSH slashes do not', () => {
  assert.equal(meshMain('Tumor Suppressor Protein p53/genetics*'), 'tumor suppressor protein p53');
  assert.equal(meshMain('Neoplasms/drug therapy/pathology'), 'neoplasms');
  assert.equal(meshMain('dna/chromatin imaging'), null);
  const c = findSimilarTags(rows([['Tumor Suppressor Protein p53/genetics', 3], ['Tumor Suppressor Protein p53/metabolism', 2],
    ['tumor suppressor protein p53', 1], ['Organoids/pathology', 2], ['dna/chromatin imaging', 4], ['dna', 1]]));
  const p53 = c.find((g) => g.tags.some((t) => t.tag === 'tumor suppressor protein p53'));
  assert.equal(p53.target, 'tumor suppressor protein p53');
  assert.equal(p53.tags.length, 3);
  assert.ok(p53.sure);
  assert.ok(!c.some((g) => g.tags.some((t) => t.tag === 'dna/chromatin imaging')));
  const lone = c.find((g) => g.tags.some((t) => t.tag === 'Organoids/pathology'));
  assert.equal(lone.target, 'organoids');                               // a lone subheading is simplified
  assert.ok(!c.some((g) => g.tags.some((t) => t.tag === 'dna')));
});

test('rejected pairs are not suggested again', () => {
  const counts = rows([['cart', 2], ['car-t', 3], ['organoid', 1], ['organoids', 4], ['Organoids', 1]]);
  const sep = new Set([pairKey('cart', 'car-t'), pairKey('organoid', 'organoids')]);
  const c = findSimilarTags(counts, { separate: sep });
  assert.ok(!c.some((g) => g.tags.some((t) => t.tag === 'cart')));
  const org = c.find((g) => g.tags.some((t) => t.tag === 'organoids'));
  assert.ok(org, 'organoids/Organoids still offered');
});
