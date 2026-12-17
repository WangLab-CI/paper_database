import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveIds, fillIds, minedAccessions, guessDb, accessionLink } from '../site/js/idresolve.js';

// Fake Europe PMC: a journal record and a preprint share a DOI; one PMID-only paper; one title-only paper.
const DB = [
  { id: '111', source: 'MED', pmid: '111', pmcid: 'PMC9', doi: '10.1/journal', title: 'Telomere crisis in cancer', pubYear: '2021' },
  { id: 'PPR5', source: 'PPR', doi: '10.1/journal', title: 'Telomere crisis in cancer (preprint)', pubYear: '2020' },
  { id: 'PPR7', source: 'PPR', doi: '10.1101/2024.01.01.1', title: 'A bioRxiv preprint', pubYear: '2024' },
  { id: '222', source: 'MED', pmid: '222', doi: '10.2/pm', title: 'PMID only paper', pubYear: '2019' },
  { id: '333', source: 'MED', pmid: '333', doi: '10.3/t', title: 'Spatial niches shape tumour evolution', pubYear: '2022' },
  { id: '444', source: 'MED', pmid: '444', doi: '10.4/t', title: 'Spatial niches shape tumour evolution', pubYear: '2010' },
];
const calls = [];
const fetchFn = async (url) => {
  const q = decodeURIComponent(new URL(url).searchParams.get('query'));
  calls.push(q);
  let res = [];
  if (q.startsWith('DOI:')) { const ds = [...q.matchAll(/DOI:"([^"]+)"/g)].map((m) => m[1]); res = DB.filter((r) => ds.includes(r.doi)); }
  else if (q.includes('EXT_ID')) { const ps = [...q.matchAll(/EXT_ID:(\d+)/g)].map((m) => m[1]); res = DB.filter((r) => r.source === 'MED' && ps.includes(r.pmid)); }
  else if (q.startsWith('TITLE:')) { const t = q.slice(7, -1).toLowerCase(); res = DB.filter((r) => r.title.toLowerCase().includes(t)); }
  return { ok: true, json: async () => ({ resultList: { result: res } }) };
};

test('identifiers completed by DOI, PMID and exact title+year', async () => {
  const recs = [
    { doi: '10.1/JOURNAL', title: 'x' },                                   // journal wins over preprint
    { doi: '10.1101/2024.01.01.1', title: 'A bioRxiv preprint' },          // preprint: no PMID, gets Europe PMC id
    { pmid: '222', title: 'PMID only paper' },
    { title: 'Spatial niches shape tumour evolution.', year: 2022 },       // title + year picks 333, not 444
    { title: 'Spatial niches shape tumour evolution', year: 2015 },        // year too far from both
    { doi: '10.9/unknown', title: 'Not indexed' },
  ];
  const out = await resolveIds(recs, { fetchFn });
  assert.deepEqual(out[0], { pmid: '111', pmcid: 'PMC9', doi: '10.1/journal', epmc_id: 'MED:111', preprint: false, via: 'DOI' });
  assert.deepEqual([out[1].pmid, out[1].epmc_id, out[1].preprint], [null, 'PPR:PPR7', true]);
  assert.deepEqual([out[2].doi, out[2].via], ['10.2/pm', 'PMID']);
  assert.deepEqual([out[3].pmid, out[3].via], ['333', 'title']);
  assert.equal(out[4], null);
  assert.equal(out[5], null, 'no title fallback when a DOI exists but is not indexed');
  assert.equal(calls.filter((q) => q.startsWith('DOI:')).length, 1, 'DOIs are batched');
});

test('fill never overwrites, and respects identifiers used by other papers', () => {
  const found = { pmid: '111', doi: '10.1/x', pmcid: 'PMC9', epmc_id: 'MED:111' };
  assert.deepEqual(fillIds({ doi: '10.1/x' }, found), { pmid: '111', pmcid: 'PMC9', epmc_id: 'MED:111' });
  assert.deepEqual(fillIds({ pmid: '5' }, found, { doi: new Set(['10.1/x']), pmid: new Set() }), { pmcid: 'PMC9', epmc_id: 'MED:111' });
  assert.deepEqual(fillIds({}, null), {});
});

test('text-mined data accessions', async () => {
  const f = async () => ({ ok: true, json: async () => [{ source: 'PPR', extId: 'PPR7', annotations: [
    { exact: 'GSE123456', tags: [{ name: 'GSE123456', uri: 'http://identifiers.org/geo/GSE123456' }] },
    { exact: 'PRJNA99', tags: [{ name: 'PRJNA99', uri: 'http://identifiers.org/bioproject/PRJNA99' }] },
    { exact: '1ABC', tags: [{ name: '1ABC', uri: 'http://identifiers.org/uniprot/1ABC' }] },
  ] }] });
  const m = await minedAccessions(['PPR:PPR7'], { fetchFn: f });
  assert.deepEqual(m.get('PPR:PPR7').map((a) => a.acc), ['GSE123456', 'PRJNA99']);
  assert.equal(guessDb('E-MTAB-1234'), 'ArrayExpress');
  assert.equal(accessionLink('GSE1'), 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE1');
});
