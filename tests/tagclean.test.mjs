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
    'neoplasms/genetics', 'breast neoplasms', 'tumor microenvironment', 'prognosis', 'pregnancy', 'single-cell analysis',
    'gene expression profiling', 'mutation', 'signal transduction', 'humanized mice', 'aging', 'mice models']) {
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
