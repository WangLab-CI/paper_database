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
