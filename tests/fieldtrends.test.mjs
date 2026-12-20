import test from 'node:test';
import assert from 'node:assert/strict';
import { QuotaError, TECH_QUERIES, trendFilter, searchFilter, makeClient, shares, trend, yearRange, platformsOf } from '../site/js/fieldtrends.js';
import { TECH_LEXICON } from '../site/js/analysis.js';

test('every technique class has a literature query', () => {
  for (const t of TECH_LEXICON) assert.ok(TECH_QUERIES[t.name], t.name);
  for (const q of Object.values(TECH_QUERIES)) assert.ok(!q.includes(','), 'no commas inside OpenAlex filter values');
});

test('field filter: keywords and/or topics, years, extra AND filters', () => {
  assert.equal(trendFilter({ keywords: 'ecDNA, "extrachromosomal DNA"', from: 2010, to: 2025, extra: [searchFilter('"MERFISH"')] }),
    'title_and_abstract.search:(ecDNA OR "extrachromosomal DNA"),from_publication_date:2010-01-01,to_publication_date:2025-12-31,type:article|review|preprint,title_and_abstract.search:("MERFISH")');
  assert.equal(trendFilter({ topicIds: ['T1', 'T2'] }), 'topics.id:T1|T2,type:article|review|preprint');
  assert.equal(trendFilter({}), null);
});

test('client: group_by, year counts, concurrency limit', async () => {
  let inFlight = 0, peak = 0;
  const fetchFn = async (u) => { inFlight++; peak = Math.max(peak, inFlight); await new Promise((r) => setTimeout(r, 5)); inFlight--;
    return { ok: true, json: async () => (u.includes('group_by=publication_year') ? { group_by: [{ key: '2020', count: 5 }, { key: '2021', count: 9 }] } : { meta: { count: 42 }, results: [] }) }; };
  const c = makeClient({ fetchFn, concurrency: 2, pace: 0, cache: noCache() });
  const ys = await Promise.all(Array.from({ length: 6 }, () => c.years('x')));
  assert.equal(ys[0].get(2021), 9);
  assert.ok(peak <= 2, `peak ${peak}`);
  assert.equal(await c.count('x'), 42);
});

test('trend on shares: rising, declining, stable, new', () => {
  const years = yearRange(2015, 2024);
  const field = new Map(years.map((y) => [y, 100]));
  const s = (vals) => shares(new Map(years.map((y, i) => [y, vals[i]])), field, years);
  assert.equal(trend(s([1, 1, 1, 2, 3, 4, 5, 6, 6, 6]), years, { lastComplete: 2024 }).label, 'rising');
  assert.equal(trend(s([9, 9, 9, 8, 6, 5, 4, 3, 3, 3]), years, { lastComplete: 2024 }).label, 'declining');
  assert.equal(trend(s([5, 5, 5, 5, 5, 5, 5, 5, 5, 5]), years, { lastComplete: 2024 }).label, 'stable');
  assert.equal(trend(s([0, 0, 0, 0, 0, 1, 2, 3, 4, 5]), years, { lastComplete: 2024 }).label, 'new');
  assert.equal(trend(s([1, 1, 1, 1, 1, 1, 1, 1, 1, 50]), years, { lastComplete: 2023 }).label, 'stable', 'incomplete year ignored');
});

test('platforms of a class carry queries', () => {
  const st = platformsOf('Spatial transcriptomics');
  assert.ok(st.some((p) => p.name === 'MERFISH / MERSCOPE' && p.q.includes('MERFISH')));
});

const noCache = () => ({ get: () => null, set() {} });

test('client: on 429 the queue pauses and the request is retried', async () => {
  let calls = 0;
  const fetchFn = async () => (++calls <= 2 ? { ok: false, status: 429, headers: { get: () => null } } : { ok: true, json: async () => ({ meta: { count: 7 } }) });
  const c = makeClient({ fetchFn, pace: 0, baseDelay: 5, cache: noCache() });
  assert.equal(await c.count('x'), 7);
  assert.equal(calls, 3);
});

test('client: gives up with a clear message after the retries', async () => {
  const fetchFn = async () => ({ ok: false, status: 429, headers: { get: () => null } });
  const c = makeClient({ fetchFn, pace: 0, baseDelay: 1, tries: 3, cache: noCache() });
  await assert.rejects(c.count('x'), /OpenAlex is limiting requests \(429/);
});

test('client: cached answers are not fetched again', async () => {
  let calls = 0;
  const store = new Map();
  const cache = { get: (u) => store.get(u) || null, set: (u, v) => store.set(u, v) };
  const fetchFn = async () => { calls++; return { ok: true, json: async () => ({ meta: { count: 3 } }) }; };
  const c = makeClient({ fetchFn, pace: 0, cache });
  await c.count('x'); await c.count('x');
  assert.equal(calls, 1);
});

test('client: a Retry-After of hours stops at once with the resume time, and sends nothing more', async () => {
  let calls = 0;
  const fetchFn = async () => { calls++; return { ok: false, status: 429, headers: { get: (h) => (h === 'Retry-After' ? '16876' : null) } }; };
  const c = makeClient({ fetchFn, pace: 0, cache: noCache() });
  const t0 = Date.now();
  const all = await Promise.allSettled([c.count('a'), c.count('b'), c.count('c')]);
  assert.ok(Date.now() - t0 < 1000, 'did not wait');
  assert.ok(all.every((r) => r.status === 'rejected' && r.reason instanceof QuotaError));
  assert.match(all[0].reason.message, /allowance for this connection is used up.*in 4 h 4\d min/);
  await assert.rejects(c.count('d'), QuotaError);
  assert.equal(calls, 1);
  assert.ok(c.blockedUntil() > Date.now());
});

test('client: short waits are capped at a minute', async () => {
  let calls = 0;
  const fetchFn = async () => (++calls === 1 ? { ok: false, status: 429, headers: { get: (h) => (h === 'Retry-After' ? '1' : null) } } : { ok: true, json: async () => ({ meta: { count: 5 } }) });
  const c = makeClient({ fetchFn, pace: 0, cache: noCache() });
  assert.equal(await c.count('x'), 5);
});
