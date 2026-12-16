import test from 'node:test';
import assert from 'node:assert/strict';
import { keywordMatcher, selectPapers, findTechnologies, sentences, extractOpenQuestions, groupQuestions, milestones, suggestFields } from '../site/js/analysis.js';

const P = (id, year, title, abstract = '', extra = {}) => ({ id, year, title, abstract, tags: [], ...extra });

test('keyword matcher: OR across commas, AND within a term, phrases', () => {
  const ps = [P('a', 2020, 'Telomere crisis in cancer'), P('b', 2021, 'ALT pathway activation', 'alternative lengthening of telomeres'),
    P('c', 2022, 'Crisis management'), P('d', 2022, 'x', '', { oa_meta: { keywords: [{ name: 'Telomerase' }] } })];
  const sel = (q) => ps.filter(keywordMatcher(q)).map((p) => p.id);
  assert.deepEqual(sel('telomere crisis'), ['a']);
  assert.deepEqual(sel('telomere crisis, "alternative lengthening"'), ['a', 'b']);
  assert.deepEqual(sel('telomerase'), ['d']);
  assert.equal(keywordMatcher('  '), null);
});

test('selection: union of sources, then exclusions and year filter', () => {
  const ps = [P('a', 2015, 'Organoid model'), P('b', 2020, 'Other', '', { tags: ['ALT'] }), P('c', 2021, 'Third'), P('d', 2022, 'Organoid again')];
  const links = [{ project_id: 'pr1', paper_id: 'c' }];
  const got = (crit) => selectPapers(ps, crit, links).map((p) => p.id);
  assert.deepEqual(got({ keywords: 'organoid', tags: ['alt'], project_ids: ['pr1'] }), ['a', 'b', 'c', 'd']);
  assert.deepEqual(got({ keywords: 'organoid', excluded_ids: ['d'], paper_ids: ['b'] }), ['a', 'b']);
  assert.deepEqual(got({ keywords: 'organoid', year_from: 2016 }), ['d']);
  assert.deepEqual(got({}), []);
});

test('technologies: specific methods, first year, evidence sentence; acronyms are case-sensitive', () => {
  const ps = [
    P('a', 2019, 'Single-cell RNA-seq of PDAC', 'We profiled 50,000 cells. Organoids were derived from each tumour.'),
    P('b', 2022, 'Spatial atlas', 'Using Visium and CODEX we mapped niches. Values are mean ± SEM.'),
    P('c', 2023, 'Organoid drug screens', 'A CRISPR knockout screen in organoids identified dependencies.'),
  ];
  const t = Object.fromEntries(findTechnologies(ps, [{ name: 'Visium HD', aliases: ['Visium'] }]).map((x) => [x.name, x]));
  assert.equal(t['Organoids'].n, 2);
  assert.equal(t['Organoids'].firstYear, 2019);
  assert.equal(t['Organoids'].papers[0].snippet, 'Organoid drug screens');   // the title itself
  assert.ok(t['Single-cell RNA-seq'] && !t['Bulk RNA-seq']);
  assert.ok(t['Spatial transcriptomics'] && t['Spatial proteomics / multiplex imaging']);
  assert.ok(t['CRISPR knockout screens'] && t['Visium HD']);
  assert.ok(!t['Electron microscopy'], 'SEM in "mean ± SEM" is not a technique');
});

test('sentence splitting keeps abbreviations together and strips section labels', () => {
  assert.deepEqual(sentences('BACKGROUND: Telomeres shorten, e.g. in ageing (Smith et al. 2020). It remains unclear why. Short.'),
    ['Telomeres shorten, e.g. in ageing (Smith et al. 2020).', 'It remains unclear why.']);
});

test('open questions: author-stated gaps and future-work statements, grouped', () => {
  const ps = [
    P('a', 2021, 't', 'ALT is active in 10% of cancers. However, how ALT telomeres are maintained in glioma remains unclear. We studied 40 tumours.'),
    P('b', 2023, 't', 'Little is known about how ALT telomeres are maintained in paediatric glioma. Further studies are needed to validate these markers.'),
    P('c', 2022, 't', 'The role of the microbiome in colorectal cancer has not been systematically explored.'),
    P('d', 2022, 't', 'We report a new structure. It binds DNA.'),
  ];
  const qs = extractOpenQuestions(ps);
  assert.deepEqual(qs.map((q) => [q.paperId, q.kind]), [['b', 'gap'], ['b', 'future'], ['c', 'gap'], ['a', 'gap']]);
  assert.match(qs.find((q) => q.paperId === 'a').cue, /remains unclear/);
  const groups = groupQuestions(qs.filter((q) => q.kind === 'gap'));
  const alt = groups.find((g) => g.items.length === 2);
  assert.ok(alt, 'the two ALT-in-glioma gaps are grouped');
  assert.ok(alt.label.includes('alt') || alt.label.includes('glioma'), alt.label.join());
});

test('milestones: most-cited per year (normalised by age), central papers, first technology use', () => {
  const ps = [
    P('a', 2015, 'Old landmark', '', { openalex_id: 'W1', cited_by_count: 900, refs: [] }),
    P('b', 2015, 'Old minor', '', { openalex_id: 'W2', cited_by_count: 15, refs: [] }),
    P('c', 2015, 'Old tiny', '', { openalex_id: 'W5', cited_by_count: 12, refs: [] }),
    P('d', 2020, 'Follow-up', '', { openalex_id: 'W3', cited_by_count: 50, refs: ['W1'] }),
    P('e', 2021, 'Another', '', { openalex_id: 'W4', cited_by_count: 5, refs: ['W1'] }),
    P('f', 2022, 'Third', '', { openalex_id: 'W6', cited_by_count: 1, refs: ['W1', 'W3'] }),
  ];
  const tech = [{ name: 'Organoids', firstYear: 2020, papers: [{ id: 'd', year: 2020 }] }, { name: 'CRISPR knockout screens', firstYear: 2020, papers: [{ id: 'd', year: 2020 }] }];
  const ms = milestones(ps, { technologies: tech, now: 2026 });
  const a = ms.find((m) => m.paperId === 'a');
  assert.deepEqual(a.kinds.sort(), ['central', 'highly_cited']);
  assert.ok(a.reasons.some((r) => r === 'cited by 3 other papers in this set'));
  assert.ok(ms.some((m) => m.paperId === 'b' && m.kinds.includes('highly_cited')));
  assert.ok(!ms.some((m) => m.paperId === 'c'), 'only top 2 per year');
  assert.ok(!ms.some((m) => m.paperId === 'e'), 'fewer than 10 citations is not a milestone');
  const d = ms.find((m) => m.paperId === 'd');
  assert.ok(d.reasons.some((r) => r.startsWith('earliest paper in this set using Organoids')));
  assert.deepEqual(d.techs, ['Organoids', 'CRISPR knockout screens'], 'all first-used technologies kept');
  assert.equal(d.kinds.filter((k) => k === 'tech_first').length, 1);
  assert.deepEqual(ms.map((m) => m.year), [...ms.map((m) => m.year)].sort((x, y) => x - y));
});

test('suggested fields: link communities named by over-represented labels; topic fallback', () => {
  const topic = (name) => ({ oa_meta: { topics: [{ name }], keywords: [] } });
  const A = Array.from({ length: 6 }, (_, i) => P('a' + i, 2020, 't', '', topic('Telomere biology')));
  const B = Array.from({ length: 6 }, (_, i) => P('b' + i, 2021, 't', '', topic('Spatial omics')));
  const links = [];
  for (const g of [A, B]) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) links.push({ source_id: g[i].id, target_id: g[j].id, kind: 'coupled', score: 0.5 });
  links.push({ source_id: 'a0', target_id: 'b0', kind: 'similar', score: 0.3 });
  const f = suggestFields([...A, ...B], links);
  assert.deepEqual(f.map((x) => [x.name, x.size, x.method]).sort(), [['Spatial omics', 6, 'network'], ['Telomere biology', 6, 'network']]);
  const fb = suggestFields([...A, ...B], []);
  assert.deepEqual(fb.map((x) => x.method), ['topics', 'topics']);
});
