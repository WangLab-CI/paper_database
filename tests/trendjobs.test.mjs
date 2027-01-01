import test from 'node:test';
import assert from 'node:assert/strict';
import { runJobs, withOpenAlexAuth } from '../scripts/trend-jobs.mjs';
import { makeClient, gatherTrends } from '../site/js/fieldtrends.js';

// a fake Supabase (trend_jobs + oa_cache over REST) and a fake OpenAlex
function fakes({ quota = false } = {}) {
  const db = { jobs: [{ id: 'j1', q: 'ecDNA', year_from: 2014, year_to: 2026, status: 'queued', requested_at: '2026-12-01' }], cache: new Map() };
  const oaCalls = [];
  const json = (b, status = 200, headers = {}) => ({ ok: status < 400, status, headers: { get: (h) => headers[h] ?? null }, json: async () => b, text: async () => JSON.stringify(b) });
  const fetchFn = async (url, opts = {}) => {
    const u = decodeURIComponent(url);
    if (u.includes('/rest/v1/trend_jobs')) {
      if (!opts.method) return json(db.jobs.filter((j) => j.status === 'queued' || j.status === 'waiting'));
      if (opts.method === 'PATCH') { const id = u.match(/id=eq\.([\w-]+)/)[1]; Object.assign(db.jobs.find((j) => j.id === id), JSON.parse(opts.body)); return json(null, 204); }
    }
    if (u.includes('/rest/v1/oa_cache')) {
      if (!opts.method) { const keys = u.match(/key=in\.\(([^)]*)\)/)[1].split(','); return json(keys.filter((k) => db.cache.has(k)).map((k) => ({ key: k, ...db.cache.get(k) }))); }
      if (opts.method === 'POST') { for (const r of JSON.parse(opts.body)) db.cache.set(r.key, r); return json(null, 201); }
      if (opts.method === 'DELETE') return json(null, 204);
    }
    throw new Error('unexpected ' + u);
  };
  const oaFetch = async (url) => {
    oaCalls.push(url);
    if (quota) return json({}, 429, { 'Retry-After': '20000' });
    const u = decodeURIComponent(url);
    if (u.includes('group_by=publication_year')) return json({ group_by: [{ key: '2020', count: 10 }, { key: '2025', count: 20 }] });
    if (u.includes('group_by=')) return json({ group_by: [{ key: 'https://openalex.org/T1', key_display_name: 'A topic', count: 5 }] });
    return json({ meta: { count: 1 }, results: [] });
  };
  return { db, fetchFn, oaFetch, oaCalls };
}

test('background job fetches everything once and saves it; the page then needs no OpenAlex request', async () => {
  const f = fakes();
  await runJobs({ url: 'https://x.supabase.co', key: 'sb_secret_x', fetchFn: f.fetchFn, oaFetch: f.oaFetch, pace: 0, log: () => {} });
  assert.equal(f.db.jobs[0].status, 'done');
  assert.ok(f.oaCalls.length > 60, `fetched ${f.oaCalls.length}`);
  assert.equal(f.db.cache.size, new Set(f.oaCalls).size, 'every answer saved');
  // the page, with an empty browser cache, reads it all from the shared store
  const pageCalls = [];
  const remote = { getMany: async (keys) => new Map(keys.filter((k) => f.db.cache.has(k)).map((k) => [k, f.db.cache.get(k)])), putMany: async () => {} };
  const oa = makeClient({ fetchFn: async (u) => { pageCalls.push(u); return f.oaFetch(u); }, pace: 0, remote, cache: { get: () => null, set() {} } });
  await gatherTrends(oa, { q: 'ecDNA', from: 2014, to: 2026 });
  assert.equal(pageCalls.length, 0);
  // a different year range: year-by-year counts are shared, only range-specific lists are new
  await gatherTrends(oa, { q: 'ecDNA', from: 2016, to: 2026 });
  assert.ok(pageCalls.length > 0 && pageCalls.every((u) => !decodeURIComponent(u).includes('group_by=publication_year')), 'no year counts re-fetched');
});

test('background job waits when OpenAlex says the allowance is used up', async () => {
  const f = fakes({ quota: true });
  await runJobs({ url: 'https://x.supabase.co', key: 'sb_secret_x', fetchFn: f.fetchFn, oaFetch: f.oaFetch, pace: 0, log: () => {} });
  assert.equal(f.db.jobs[0].status, 'waiting');
  assert.ok(new Date(f.db.jobs[0].not_before) > new Date());
  assert.match(f.db.jobs[0].message, /continues automatically/);
});

test('OpenAlex identification is added to requests only', () => {
  assert.equal(withOpenAlexAuth('https://api.openalex.org/works?filter=x', { apiKey: 'k1', mailto: 'lab@x.org' }), 'https://api.openalex.org/works?filter=x&api_key=k1&mailto=lab%40x.org');
  assert.equal(withOpenAlexAuth('https://api.openalex.org/works?filter=x', {}), 'https://api.openalex.org/works?filter=x');
  assert.equal(withOpenAlexAuth('https://x.supabase.co/rest/v1/oa_cache', { apiKey: 'k1' }), 'https://x.supabase.co/rest/v1/oa_cache');
});
