import test from 'node:test';
import assert from 'node:assert/strict';
import { abstractFromIndex, workToPaper, baselineFilter, fetchBaseline, libraryIndex, compareShares } from '../site/js/baseline.js';

test('abstract rebuilt from the inverted index', () => {
  assert.equal(abstractFromIndex({ Telomeres: [0], shorten: [1], 'with': [2], age: [3, 5], and: [4] }), 'Telomeres shorten with age and age');
  assert.equal(abstractFromIndex(null), null);
});

test('OpenAlex work → library-shaped paper', () => {
  const p = workToPaper({ id: 'https://openalex.org/W9', doi: 'https://doi.org/10.1/ABC', display_name: 'T', publication_year: 2022,
    ids: { pmid: 'https://pubmed.ncbi.nlm.nih.gov/123' }, abstract_inverted_index: { Hi: [0] }, cited_by_count: 7,
    authorships: [{ author: { id: 'https://openalex.org/A1', display_name: 'Ann Lee' }, institutions: [] }], referenced_works: ['https://openalex.org/W2'],
    primary_location: { source: { display_name: 'Nature' } }, topics: [] });
  assert.deepEqual([p.id, p.doi, p.pmid, p.abstract, p.authors, p.journal, p.year, p.refs[0], p.baseline],
    ['oa:W9', '10.1/abc', '123', 'Hi', 'Lee, Ann', 'Nature', 2022, 'W2', true]);
});

test('field filter from keywords or topics', () => {
  assert.equal(baselineFilter({ keywords: 'ecDNA, "extrachromosomal DNA"', from: 2016 }),
    'title_and_abstract.search:(ecDNA OR "extrachromosomal DNA"),from_publication_date:2016-01-01,type:article|review|preprint,has_abstract:true');
  assert.equal(baselineFilter({ topicIds: ['T1', 'T2'] }), 'primary_topic.id:T1|T2,type:article|review|preprint,has_abstract:true');
  assert.equal(baselineFilter({}), null);
});

test('baseline fetch: seeded random sample, paged', async () => {
  const urls = [];
  const fetchFn = async (u) => { urls.push(decodeURIComponent(u)); const page = +new URL(u).searchParams.get('page');
    return { ok: true, json: async () => ({ meta: { count: 5000 }, results: Array.from({ length: page === 1 ? 100 : 50 }, (_, i) => ({ id: `https://openalex.org/W${page}${i}`, display_name: 't' })) }) }; };
  const r = await fetchBaseline('primary_topic.id:T1', { size: 150, fetchFn });
  assert.equal(r.papers.length, 150);
  assert.equal(r.total, 5000);
  assert.ok(urls[0].includes('sample=150') && urls[0].includes('seed=42'));
  const c = await fetchBaseline('x', { size: 100, mode: 'cited', fetchFn });
  assert.ok(c.papers.length === 100);
});

test('library membership and share comparison', () => {
  const inLib = libraryIndex([{ doi: '10.1/a' }, { pmid: '5' }, { openalex_id: 'W7' }]);
  assert.ok(inLib({ doi: '10.1/a' }) && inLib({ pmid: 5 }) && inLib({ openalex_id: 'W7' }) && !inLib({ doi: '10.1/b' }));
  const rows = Object.fromEntries(compareShares(
    [{ name: 'MERFISH', n: 30 }, { name: 'Organoids', n: 2 }, { name: 'CODEX', n: 5 }],
    [{ name: 'MERFISH', n: 10 }, { name: 'Organoids', n: 40 }, { name: 'Visium', n: 50 }],
    100, 200).map((r) => [r.name, r]));
  assert.equal(rows.MERFISH.flag, 'over-represented in library');            // 30% vs 5%
  assert.equal(rows.Organoids.flag, 'under-represented in library');         // 2% vs 20%
  assert.equal(rows.Visium.flag, 'missing from library');
  assert.equal(rows.CODEX.flag, 'only in library');
});
