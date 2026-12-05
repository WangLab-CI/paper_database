import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseDateRange, relevance, findDeadlines, addYears, nextEdition, projectEditions, supersededProjections, extractCandidates, parseIcal,
  candidatesToSuggestions, findDuplicate, planSeed, seedRow, upcomingDeadlines, toIcs, guessPlace, titleSimilarity, REGIONS,
} from '../site/js/conferences-lib.js';

test('date ranges in common formats', () => {
  const t = (s, a, b = null) => assert.deepEqual([parseDateRange(s)?.start, parseDateRange(s)?.end], [a, b], s);
  t('9–12 February 2027 · EMBL Heidelberg', '2027-02-09', '2027-02-12');
  t('27 Jun – 2 Jul 2027', '2027-06-27', '2027-07-02');
  t('28 Dec 2026 - 2 Jan 2027', '2026-12-28', '2027-01-02');
  t('February 9-12, 2027', '2027-02-09', '2027-02-12');
  t('June 27 – July 2, 2027', '2027-06-27', '2027-07-02');
  t('Sept 1st - 5th 2027', '2027-09-01', '2027-09-05');
  t('Deadline: 8 December 2026', '2026-12-08');
  t('Abstracts due Jan 15, 2027', '2027-01-15');
  t('2027-04-12 – 2027-04-15', '2027-04-12', '2027-04-15');
  t('12.04.2027 - 15.04.2027', '2027-04-12', '2027-04-15');
  assert.equal(parseDateRange('Marseille 2027'), null);
  assert.equal(parseDateRange('31 February 2027'), null);
  assert.equal(parseDateRange('no date here'), null);
});

test('relevance: core topics alone, generic words need a second topic', () => {
  assert.deepEqual(relevance('RNA Regulation: Mechanisms to Medicine').topics, ['rna']);
  assert.ok(relevance('Chromatin and Epigenetics').topics.includes('epigenomics'));
  assert.ok(relevance('Focus on Microscopy 2027').score > 0);
  assert.ok(relevance('Tissue and Spatial Immunology').topics.includes('spatial-omics'));
  assert.ok(relevance('Cancer Genomics').score > 0, 'two generic topics');
  assert.equal(relevance('Cancer Immunotherapy').score, 0, 'one generic topic only');
  assert.equal(relevance('Plant Evolution').score, 0);
  assert.equal(relevance('Zebrafish development').score, 0, '"fish" is not a keyword');
  assert.equal(relevance('Translational research careers fair').score, 0);
  assert.ok(relevance('Advances in Epitranscriptomics').topics.includes('rna'), 'wildcard');
  assert.equal(relevance('Neuroscience retreat', 'with sessions on spatial biology').score, 0.5, 'description counts half');
  const custom = { rna: ['ribozyme*'] };
  assert.ok(relevance('Ribozymes 2027', '', custom).score > 0);
});

test('deadlines found on a meeting page', () => {
  const text = [
    'Abstract deadline for talks and posters: 8 December 2026',
    'Poster abstract deadline: 15 March 2027',
    'Early registration deadline: 3 February 2027',
    'Registration closes 20 March 2027',
    'Scholarship applications due 8 Dec 2026',
    'Abstract submission opens 24 September 2026',
    'The meeting takes place 4-7 April 2027',
  ].join('\n');
  const d = Object.fromEntries(findDeadlines(text).map((x) => [x.field, x.date]));
  assert.equal(d.abstract_deadline, '2026-12-08');
  assert.equal(d.poster_deadline, '2027-03-15');
  assert.equal(d.early_registration_deadline, '2027-02-03');
  assert.equal(d.registration_deadline, '2027-03-20');
  assert.equal(d.scholarship_deadline, '2026-12-08');
  assert.equal(findDeadlines('Abstract submission opens 24 September 2026').length, 0, '"opens" is not a deadline');
});

test('recurrence: same week, n years later', () => {
  assert.equal(addYears('2027-02-15', 1), '2028-02-14');       // Monday → Monday
  assert.equal(new Date(addYears('2027-06-08', 2)).getUTCDay(), new Date('2027-06-08').getUTCDay());
  assert.equal(nextEdition({ recurrence: 'biennial', start_date: '2027-04-27' }).start_date.slice(0, 4), '2029');
  assert.equal(nextEdition({ recurrence: 'irregular', start_date: '2027-04-27' }), null);
});

test('projection of the next edition after a meeting ends, once only', () => {
  const rows = [
    { id: '1', name: 'RNA UK 2026', series: 'RNA UK', start_date: '2026-01-29', end_date: '2026-02-01', recurrence: 'biennial', review: 'accepted', origin: 'seed',
      abstract_deadline: '2025-12-22', region: 'UK', topics: ['rna'] },
    { id: '2', name: 'Keystone D1 RNA Regulation', start_date: '2027-04-04', end_date: '2027-04-07', recurrence: 'annual', review: 'accepted' },
    { id: '3', name: 'One-off 2026', start_date: '2026-03-01', recurrence: 'one-off', review: 'accepted' },
    { id: '4', name: 'Old dismissed 2025', start_date: '2025-03-01', recurrence: 'annual', review: 'dismissed' },
  ];
  const p = projectEditions(rows, '2026-12-05');
  assert.equal(p.length, 1);
  assert.equal(p[0].name, 'RNA UK 2028');
  assert.equal(p[0].start_date.slice(0, 7), '2028-01');
  assert.equal(p[0].abstract_deadline.slice(0, 7), '2027-12');
  assert.equal(p[0].date_status, 'expected');
  assert.equal(p[0].origin, 'projected');
  assert.equal(p[0].external_id, 'projected:rna uk:2028');
  // once projected, the series' latest edition is in the future: nothing more
  assert.equal(projectEditions([...rows, { ...p[0], id: '5' }], '2026-12-05').length, 0);
  // already listed under a different series name → not projected again
  assert.equal(projectEditions([...rows, { id: '6', name: 'RNA UK 2028', series: 'RNA-UK meeting', start_date: '2028-01-27', review: 'accepted' }], '2026-12-05').length, 0);
  // a meeting that was missed for several cycles jumps to the next future one
  const old = projectEditions([{ ...rows[0], start_date: '2020-01-29', end_date: '2020-02-01' }], '2026-12-05');
  assert.equal(old[0].start_date.slice(0, 4), '2028');
});

test('a real entry replaces its projected placeholder', () => {
  const rows = [
    { id: 'p', name: 'RNA UK 2028', series: 'RNA UK', origin: 'projected', start_date: '2028-01-27', review: 'accepted' },
    { id: 'r', name: 'RNA UK 2028 – Windermere', series: 'RNA UK', origin: 'manual', start_date: '2028-01-26', review: 'accepted' },
    { id: 'q', name: 'ELMI 2028', series: 'ELMI', origin: 'projected', start_date: '2028-06-13', review: 'accepted' },
  ];
  assert.deepEqual(supersededProjections(rows), ['p']);
});

test('candidates from JSON-LD events and from links with dates beside them', () => {
  const html = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[
      {"@type":"Event","name":"EMBO Workshop: The Epitranscriptome","startDate":"2027-09-28","endDate":"2027-10-01","url":"/event/27-epitranscriptome",
       "location":{"@type":"Place","name":"EMBL","address":{"addressLocality":"Heidelberg","addressCountry":"Germany"}}}]}</script></head>
    <body><nav><a href="/about">About us and our mission statement</a></nav>
      <ul><li><a href="/meetings/chromatin-27">Chromatin and Epigenetics</a><span>27 – 29 April 2027 · Heidelberg</span></li>
          <li><a href="/meetings/plants">Plant Development 2027</a><span>3–6 May 2027</span></li>
          <li><a href="/meetings/old">Single Cell Biology 2024</a></li>
          <li><a href="mailto:x@y.org">Contact the conference office team</a></li></ul></body></html>`;
  const c = extractCandidates(html, 'https://meetings.example.org/');
  const ld = c.find((x) => x.via === 'json-ld');
  assert.equal(ld.url, 'https://meetings.example.org/event/27-epitranscriptome');
  assert.equal(ld.start, '2027-09-28');
  assert.equal(ld.location, 'EMBL, Heidelberg, Germany');
  const chrom = c.find((x) => x.title === 'Chromatin and Epigenetics');
  assert.deepEqual([chrom.start, chrom.end], ['2027-04-27', '2027-04-29']);
  assert.ok(!c.some((x) => /About us/.test(x.title)), 'navigation ignored');
  assert.ok(!c.some((x) => x.url?.startsWith('mailto:')));

  const known = [{ id: 'k', name: 'EMBO Workshop – The Epitranscriptome', start_date: '2027-09-28', review: 'accepted', origin: 'seed' }];
  const { suggestions } = candidatesToSuggestions(c, { source: { name: 'Example', url: 'https://meetings.example.org/', region: 'Europe' }, conferences: known, today: '2026-12-05' });
  assert.deepEqual(suggestions.map((s) => s.name), ['Chromatin and Epigenetics'], 'known, irrelevant and old meetings left out');
  const s = suggestions[0];
  assert.equal(s.review, 'suggested');
  assert.equal(s.region, 'Europe');
  assert.equal(s.external_id, 'found:meetings.example.org/meetings/chromatin-27');
  assert.ok(s.topics.includes('epigenomics'));
});

test('a found meeting matching a projected edition becomes an announcement', () => {
  const conferences = [{ id: 'p1', name: 'ELMI 2028', series: 'ELMI', origin: 'projected', start_date: '2028-06-13', review: 'accepted' }];
  const cands = [{ title: 'ELMI 2028 – light microscopy meeting', url: 'https://elmi.example/2028', start: '2028-06-06', end: '2028-06-09', via: 'link' }];
  const r = candidatesToSuggestions(cands, { source: { url: 'https://x' }, conferences, today: '2026-12-05' });
  assert.equal(r.suggestions.length, 0);
  assert.equal(r.announcements[0].conference.id, 'p1');
});

test('dismissed meetings are never suggested again', () => {
  const conferences = [{ id: 'd', name: 'Spatial Omics Summit', url: 'https://ex.org/spatial-summit', review: 'dismissed' }];
  const cands = [{ title: 'Spatial Omics Summit', url: 'https://www.ex.org/spatial-summit/?utm_source=x', start: '2027-05-01', via: 'link' }];
  assert.equal(candidatesToSuggestions(cands, { source: { url: 'https://ex.org' }, conferences, today: '2026-12-05' }).suggestions.length, 0);
});

test('duplicate detection: URL, or similar title with nearby dates', () => {
  const rows = [{ name: 'RNA 2027 – 32nd Annual Meeting of the RNA Society', start_date: '2027-06-08', url: 'https://rnasociety.org/rna2027' }];
  assert.ok(findDuplicate({ title: 'RNA 2027', url: 'https://other.org/x', start: '2027-06-08' }, rows));
  assert.ok(!findDuplicate({ title: 'RNA 2027', url: 'https://other.org/x', start: '2027-11-01' }, rows), 'same name, other dates');
  assert.ok(findDuplicate({ title: 'anything', url: 'https://www.rnasociety.org/rna2027/' }, rows));
  assert.ok(titleSimilarity('Microscopy Conference MC 2027', 'Single Molecule Localization Microscopy Symposium') < 0.8, 'one shared generic word is not enough');
});

test('iCalendar feed', () => {
  const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Spatial Biology Europe\r\nDTSTART;VALUE=DATE:20270519\r\nDTEND;VALUE=DATE:20270521\r\n' +
    'LOCATION:London\\, UK\r\nURL:https://sb.example/2027\r\nDESCRIPTION:Spatial transcriptomics and \r\n proteomics\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  const [e] = parseIcal(ics);
  assert.deepEqual([e.title, e.start, e.end, e.location, e.url], ['Spatial Biology Europe', '2027-05-19', '2027-05-20', 'London, UK', 'https://sb.example/2027']);
  assert.match(e.description, /transcriptomics and proteomics/);
  assert.equal(guessPlace(e.location).region, 'UK');
});

test('curated list: rows, no duplicates, fills only empty fields', () => {
  const seed = JSON.parse(fs.readFileSync(new URL('../site/data/conferences.json', import.meta.url)));
  assert.ok(seed.length > 50);
  const ids = new Set();
  for (const s of seed) {
    const r = seedRow(s);
    assert.ok(r.name, 'name');
    assert.ok(!ids.has(r.external_id), `duplicate id ${r.external_id}`);
    ids.add(r.external_id);
    for (const f of ['start_date', 'end_date', 'abstract_deadline', 'poster_deadline', 'early_registration_deadline', 'registration_deadline', 'scholarship_deadline'])
      assert.ok(r[f] == null || /^\d{4}-\d{2}-\d{2}$/.test(r[f]) && !isNaN(Date.parse(r[f])), `${r.name}: ${f}=${r[f]}`);
    assert.ok(!r.end_date || r.end_date >= r.start_date, `${r.name}: end before start`);
    assert.ok(r.region === null || REGIONS.includes(r.region));
    assert.ok(r.url === null || /^https?:\/\//.test(r.url), `${r.name}: url`);
  }
  const first = planSeed(seed, []);
  assert.equal(first.add.length, seed.length);
  const db = first.add.map((r, i) => ({ ...r, id: String(i) }));
  db[0] = { ...db[0], focus: 'edited by a member', abstract_deadline: null };
  const again = planSeed(seed, db);
  assert.equal(again.add.length, 0);
  const fix = again.fill.find((x) => x.id === '0');
  if (seed[0].abstract_deadline) assert.equal(fix.patch.abstract_deadline, seed[0].abstract_deadline);
  assert.ok(!fix || !('focus' in fix.patch), 'member edits are kept');
});

test('upcoming deadlines and calendar export', () => {
  const c = { id: 'c1', name: 'Keystone D4; Epigenetics', start_date: '2027-04-12', end_date: '2027-04-15', review: 'accepted', city: 'Banff', country: 'Canada',
    abstract_deadline: '2026-12-17', poster_deadline: '2027-03-23', early_registration_deadline: '2026-11-01', url: 'https://k.org/d4' };
  const d = upcomingDeadlines([c], '2026-12-05');
  assert.deepEqual(d.map((x) => [x.field, x.days]), [['abstract_deadline', 12], ['poster_deadline', 108]]);
  const ics = toIcs([c], { stamp: '2026-12-05T00:00:00Z' });
  assert.match(ics, /DTSTART;VALUE=DATE:20270412\r\nDTEND;VALUE=DATE:20270416/);
  assert.match(ics, /SUMMARY:Keystone D4\\; Epigenetics/);
  assert.match(ics, /SUMMARY:Deadline: Talk abstract/);
  assert.ok(ics.split('\r\n').every((l) => l.length <= 75));
});
