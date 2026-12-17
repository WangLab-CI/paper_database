import test from 'node:test';
import assert from 'node:assert/strict';
import { authorStats, whiteSpace, findAbbreviations, entrezQuery, trialSummary } from '../site/js/fieldtools.js';

const A = (id, name, inst = 'Cambridge', pos) => ({ id, name, pos, inst: [{ id: 'I' + inst, name: inst, country: 'GB' }] });

test('people: senior (last) authors ranked first, institutions counted once per paper', () => {
  const ps = [
    { id: 'p1', year: 2025, cited_by_count: 10, oa_meta: { authors: [A('a', 'Ann'), A('b', 'Bo'), A('pi', 'Pat PI', 'Cambridge', 'last')] } },
    { id: 'p2', year: 2020, cited_by_count: 50, oa_meta: { authors: [A('b', 'Bo'), A('pi', 'Pat PI', 'Cambridge', 'last')] } },
    { id: 'p3', year: 2024, cited_by_count: 5, oa_meta: { authors: [A('c', 'Cy', 'MIT'), A('x', 'Xi', 'MIT', 'last')] } },
  ];
  const { people, institutions } = authorStats(ps, { now: 2026 });
  assert.equal(people[0].name, 'Pat PI');
  assert.deepEqual([people[0].n, people[0].senior, people[0].citations, people[0].recent], [2, 2, 60, 1]);
  assert.equal(people.find((x) => x.name === 'Bo').senior, 0);
  assert.deepEqual(institutions.map((i) => [i.name, i.papers]), [['Cambridge', 2], ['MIT', 1]]);
});

test('white space: common technology and topic that rarely co-occur', () => {
  const P = (id, topic) => ({ id, topic });
  const papers = [...Array.from({ length: 6 }, (_, i) => P('a' + i, 'Glioma')), ...Array.from({ length: 6 }, (_, i) => P('b' + i, 'Breast cancer'))];
  const techs = [{ name: 'MERFISH', n: 6, papers: ['a0', 'a1', 'a2', 'a3', 'a4', 'a5'].map((id) => ({ id })) },
    { name: 'Organoids', n: 6, papers: ['a0', 'b1', 'b2', 'a3', 'b4', 'b5'].map((id) => ({ id })) }];
  const ws = whiteSpace(papers, techs, (p) => [p.topic]);
  const cell = (t, c) => ws.cells.find((x) => x.tech === t && x.topic === c);
  assert.equal(cell('MERFISH', 'Breast cancer').observed, 0);
  assert.equal(cell('MERFISH', 'Breast cancer').expected, 3);
  assert.equal(cell('MERFISH', 'Breast cancer').gap, true);
  assert.equal(cell('MERFISH', 'Glioma').gap, false);
  assert.equal(cell('Organoids', 'Breast cancer').gap, false);
});

test('abbreviations defined in abstracts become glossary seeds', () => {
  const ps = [
    { id: '1', title: 't', abstract: 'Extrachromosomal DNA (ecDNA) drives oncogene amplification. We used alternative lengthening of telomeres (ALT) markers.' },
    { id: '2', title: 't', abstract: 'Cells with extrachromosomal DNA (ecDNA) evolve rapidly. Results were significant (P < 0.05) in all (n = 12) cases.' },
  ];
  const ab = Object.fromEntries(findAbbreviations(ps).map((x) => [x.short, x]));
  assert.equal(ab.ecDNA.long, 'Extrachromosomal DNA');
  assert.equal(ab.ecDNA.n, 2);
  assert.equal(ab.ALT.long, 'alternative lengthening of telomeres');
  assert.ok(!ab.P && !ab.n, 'statistics in brackets are not abbreviations');
});

test('query builders and trial summary', () => {
  assert.equal(entrezQuery('ecDNA, "extrachromosomal DNA", oncogene amplification'), '(ecDNA OR "extrachromosomal DNA" OR (oncogene AND amplification))');
  const s = trialSummary([{ phases: ['PHASE2'], status: 'RECRUITING', sponsor: 'X', interventions: ['olaparib'] },
    { phases: ['PHASE2', 'PHASE3'], status: 'COMPLETED', sponsor: 'X', interventions: ['olaparib', 'ATR inhibitor'] }, { phases: [], status: 'RECRUITING' }]);
  assert.deepEqual(s.phases, [['PHASE2', 2], ['PHASE3', 1], ['NA', 1]]);
  assert.deepEqual(s.statuses[0], ['RECRUITING', 2]);
  assert.deepEqual(s.interventions[0], ['olaparib', 2]);
});
