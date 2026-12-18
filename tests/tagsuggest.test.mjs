import test from 'node:test';
import assert from 'node:assert/strict';
import { tagIndex, suggestTags, techTerms, toExistingSpelling } from '../site/js/tagsuggest.js';

const idx = tagIndex([{ tag: 'spatial transcriptomics', n_papers: 12 }, { tag: 'tumor microenvironment', n_papers: 7 }, { tag: 'humans', n_papers: 90 },
  { tag: 'organoids', n_papers: 20 }, { tag: 'tp53', n_papers: 4 }, { tag: 'spatial', n_papers: 3 }, { tag: 'zotero', n_papers: 50 }, { tag: 'fibroblasts', n_papers: 2 }]);
const paper = { title: 'Tumour niches mapped by spatial transcriptomics with MERFISH',
  abstract: 'We profiled cancer-associated fibroblast niches in patient-derived organoid models using Xenium. TP53 mutant tumours showed more.' };

test('existing lab tags first, matched across spelling and plurals; check/source tags never suggested', () => {
  const s = suggestTags(paper, idx, { keywords: ['Tumour Microenvironment', 'Humans', 'spatial omics'], techs: techTerms(paper) });
  const tags = s.map((x) => x.tag);
  assert.ok(tags.indexOf('tumor microenvironment') >= 0 && s.find((x) => x.tag === 'tumor microenvironment').existing);
  assert.ok(tags.includes('spatial transcriptomics') && tags.includes('organoids') && tags.includes('fibroblasts') && tags.includes('tp53'));
  assert.ok(!tags.includes('humans') && !tags.includes('zotero'));
  assert.ok(!tags.includes('spatial'), 'covered by spatial transcriptomics');
  const firstNew = s.findIndex((x) => !x.existing);
  assert.ok(s.slice(firstNew).every((x) => !x.existing), 'existing before new');
  assert.ok(tags.includes('merfish') && tags.includes('xenium') && tags.includes('spatial omics'));
});

test('toExistingSpelling maps same-term keywords onto lab tags', () => {
  assert.deepEqual(toExistingSpelling(['Tumour microenvironments', 'organoid', 'novel thing'], idx), ['tumor microenvironment', 'organoids', 'novel thing']);
});
