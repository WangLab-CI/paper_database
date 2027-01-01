// Runs queued Trends analyses in the background (GitHub job "Trend analyses").
// For each queued job it makes exactly the OpenAlex requests the Trends page would
// (site/js/fieldtrends.js gatherTrends + platform breakdowns), and saves every answer
// in the lab's shared store (table oa_cache). Opening the analysis afterwards is then
// instant, and later analyses only fetch what is new or expired.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_KEY (secret key: bypasses Row Level Security).
// Optional: OPENALEX_API_KEY and/or OPENALEX_MAILTO, added to every OpenAlex request so
// it counts against the lab's own allowance rather than the shared one of GitHub's
// machines. They are added when sending only, never to the saved URLs.
import { makeClient, gatherTrends, platformsData, TECH_QUERIES, QuotaError, yearRange } from '../site/js/fieldtrends.js';

const BUDGET_MS = 50 * 60 * 1000;          // leave time before the workflow's 60-minute limit

export function supabaseRest({ url, key, fetchFn = fetch }) {
  const base = url.replace(/\/$/, '') + '/rest/v1';
  const headers = (extra = {}) => ({ apikey: key, 'Content-Type': 'application/json', ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), ...extra });
  const call = async (path, opts = {}) => {
    const r = await fetchFn(base + path, { ...opts, headers: headers(opts.headers) });
    if (!r.ok) throw new Error(`Supabase ${r.status} on ${path.split('?')[0]}: ${(await r.text()).slice(0, 300)}`);
    return r.status === 204 ? null : r.json().catch(() => null);
  };
  return {
    call,
    remote: {
      async getMany(keys) {
        const rows = await call(`/oa_cache?select=key,body,expires_at&key=in.(${keys.join(',')})`);
        return new Map((rows || []).map((r) => [r.key, r]));
      },
      async putMany(rows) {
        await call('/oa_cache?on_conflict=key', { method: 'POST', body: JSON.stringify(rows), headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
      },
    },
  };
}

export async function runJobs({ url, key, fetchFn = fetch, oaFetch = fetchFn, pace = 500, now = () => Date.now(), log = console.log } = {}) {
  const t0 = now();
  const db = supabaseRest({ url, key, fetchFn });
  const patch = (id, body) => db.call(`/trend_jobs?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(body), headers: { Prefer: 'return=minimal' } });
  const nowIso = new Date(now()).toISOString();
  // queued jobs, jobs whose OpenAlex wait is over, and runs that died (running for over 2 h)
  const jobs = await db.call(`/trend_jobs?select=*&or=(status.eq.queued,and(status.eq.waiting,not_before.lt.${nowIso}),and(status.eq.running,started_at.lt.${new Date(now() - 2 * 3600e3).toISOString()}))&order=requested_at.asc&limit=20`);
  log(`${jobs.length} trend analyses to run`);
  const summary = [];
  for (const job of jobs) {
    if (now() - t0 > BUDGET_MS) { log('Time budget used; the rest continue next run.'); break; }
    let last = { done: 0, saved: 0, queued: 0 }, lastWrite = 0;
    const oa = makeClient({ fetchFn: oaFetch, pace, remote: db.remote, onProgress: (p) => {
      last = p;
      if (now() - lastWrite > 10000) { lastWrite = now(); patch(job.id, { done: p.done + p.saved, total: p.done + p.saved + p.queued }).catch(() => {}); }
    } });
    await patch(job.id, { status: 'running', started_at: new Date(now()).toISOString(), message: null, not_before: null });
    try {
      const from = +job.year_from, to = +job.year_to;
      const data = await gatherTrends(oa, { q: job.q, from, to });
      // platform breakdowns for techniques found in the field (the page fetches these on click)
      const years = yearRange(from, to);
      const found = data.techniques.filter((t) => years.some((y) => t.ys.get(y))).map((t) => t.name).filter((n) => TECH_QUERIES[n]);
      for (const cls of found) await platformsData(oa, job.q, cls);
      await oa.flush();
      const n = last.done + last.saved;
      await patch(job.id, { status: 'done', done: n, total: n, finished_at: new Date(now()).toISOString(),
        message: `${last.done} new answers from OpenAlex, ${last.saved} already saved` });
      summary.push(`${job.q}: done (${last.done} fetched, ${last.saved} saved before)`);
    } catch (err) {
      await oa.flush().catch(() => {});
      if (err instanceof QuotaError) {
        await patch(job.id, { status: 'waiting', not_before: new Date(err.until).toISOString(), done: last.done + last.saved,
          message: `OpenAlex asked to wait until ${new Date(err.until).toISOString().slice(0, 16).replace('T', ' ')} UTC; continues automatically after that.` });
        summary.push(`${job.q}: waiting for OpenAlex until ${new Date(err.until).toISOString()}`);
        break;                                // same connection: the other jobs would be refused too
      }
      await patch(job.id, { status: 'failed', finished_at: new Date(now()).toISOString(), message: String(err.message || err).slice(0, 500) });
      summary.push(`${job.q}: failed (${err.message})`);
    }
  }
  // tidy the store: answers expired for over 30 days are not worth keeping
  await db.call(`/oa_cache?expires_at=lt.${new Date(now() - 30 * 86400e3).toISOString()}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => {});
  summary.forEach((l) => log(l));
  return summary;
}

// Adds the lab's OpenAlex identification to a request URL (not to the cache key).
export function withOpenAlexAuth(url, { apiKey = '', mailto = '' } = {}) {
  if (!url.includes('api.openalex.org')) return url;
  const extra = [apiKey && `api_key=${encodeURIComponent(apiKey)}`, mailto && `mailto=${encodeURIComponent(mailto)}`].filter(Boolean).join('&');
  return extra ? `${url}${url.includes('?') ? '&' : '?'}${extra}` : url;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) { console.log('::warning::SUPABASE_URL / SUPABASE_SERVICE_KEY not set - nothing to do.'); process.exit(0); }
  const auth = { apiKey: process.env.OPENALEX_API_KEY || '', mailto: process.env.OPENALEX_MAILTO || '' };
  console.log(`OpenAlex identification: ${auth.apiKey ? 'API key' : 'no API key'}${auth.mailto ? ', contact email' : ''}`);
  runJobs({ url, key, oaFetch: (u) => fetch(withOpenAlexAuth(u, auth)) }).catch((e) => { console.error(e); process.exit(1); });
}
