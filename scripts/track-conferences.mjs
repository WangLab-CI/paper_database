#!/usr/bin/env node
// Daily conference tracker (run by .github/workflows/track-conferences.yml).
//  1. Recurring meetings: once an edition is over, add the expected next edition
//     (marked "projected"), and remove projections a real entry has replaced.
//  2. Discovery: read each organiser page in conference_sources, keep meetings whose
//     title matches the lab's keywords, add new ones as suggestions for review.
//     A meeting that matches a projected edition is posted to that edition as an
//     announcement (new dates and link), to be applied with one click.
//  3. Watch: read the page of each upcoming accepted meeting, record new text and
//     possible deadlines (abstract, poster, registration…) as updates to review.
// Nothing found automatically overwrites what a member entered.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_KEY (secret key — never ship it to the website).
import { htmlToText, textDiff, sha256 } from '../site/js/products-lib.js';
import {
  DEFAULT_KEYWORDS, extractCandidates, parseIcal, candidatesToSuggestions, projectEditions, supersededProjections,
  findDeadlines, normalizeUrl,
} from '../site/js/conferences-lib.js';

const URL_ = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
if (!URL_ || !KEY) { console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY must be set'); process.exit(1); }
const DRY = process.argv.includes('--dry-run');
const TODAY = process.env.TODAY || new Date().toISOString().slice(0, 10);

const headers = { apikey: KEY, 'Content-Type': 'application/json' };
if (KEY.startsWith('eyJ')) headers.Authorization = `Bearer ${KEY}`;   // legacy JWT service_role key

async function rest(path, { method = 'GET', body, prefer } = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { method, headers: { ...headers, ...(prefer ? { Prefer: prefer } : {}) }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}
const write = async (path, opts) => (DRY ? (console.log('  [dry run]', opts.method, path, JSON.stringify(opts.body).slice(0, 200)), null) : rest(path, opts));

const UA = 'Mozilla/5.0 (compatible; LabPortalTracker/1.0; +https://github.com/WangLab-CI/paper_database)';
const pageCache = new Map();
async function get(url) {
  if (pageCache.has(url)) return pageCache.get(url);
  const p = (async () => {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,text/calendar,*/*;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  })();
  pageCache.set(url, p);
  return p;
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const COLS = 'id,name,series,organiser,start_date,end_date,date_text,date_status,city,country,region,format,topics,focus,url,recurrence,recurrence_note,' +
  'abstract_deadline,poster_deadline,early_registration_deadline,registration_deadline,scholarship_deadline,origin,review,external_id,page_hash,page_text,last_checked_at';

let conferences = await rest(`conferences?select=${COLS}`);
const sources = await rest('conference_sources?select=*&enabled=is.true&order=name');
const setting = (await rest('portal_settings?select=value&key=eq.conference_keywords'))?.[0];
const keywords = setting?.value && typeof setting.value === 'object' ? setting.value : DEFAULT_KEYWORDS;
console.log(`${conferences.length} meetings, ${sources.length} sources${DRY ? ' (dry run)' : ''}, today ${TODAY}`);

// ---------------------------------------------------------------- 1. recurrence
const stale = supersededProjections(conferences);
if (stale.length) {
  await write(`conferences?id=in.(${stale.join(',')})`, { method: 'DELETE' });
  conferences = conferences.filter((c) => !stale.includes(c.id));
}
const projected = projectEditions(conferences, TODAY).filter((p) => !conferences.some((c) => c.external_id === p.external_id));
if (projected.length) {
  const res = await write('conferences?on_conflict=external_id', { method: 'POST', body: projected, prefer: 'resolution=ignore-duplicates,return=representation' });
  conferences.push(...(res || projected));
}
console.log(`Recurrence: ${projected.length} next editions projected, ${stale.length} replaced projections removed`);

// ---------------------------------------------------------------- 2. discovery
let failures = 0;
for (const s of sources) {
  const patch = { last_checked_at: new Date().toISOString(), check_error: null };
  try {
    const body = await get(s.url);
    const cands = s.kind === 'ical' || /BEGIN:VCALENDAR/.test(body.slice(0, 200)) ? parseIcal(body, s.url) : extractCandidates(body, s.url);
    const { suggestions, announcements } = candidatesToSuggestions(cands, { source: s, conferences, keywords, today: TODAY });
    const relevant = cands.length;
    let added = 0;
    if (suggestions.length) {
      const res = await write('conferences?on_conflict=external_id', { method: 'POST', body: suggestions, prefer: 'resolution=ignore-duplicates,return=representation' });
      added = DRY ? suggestions.length : res?.length || 0;
      conferences.push(...(res || suggestions));
    }
    for (const a of announcements) {
      await write('conference_updates?on_conflict=conference_id,external_id', {
        method: 'POST', prefer: 'resolution=ignore-duplicates',
        body: [{ conference_id: a.conference.id, kind: 'announcement', title: `Announced: ${a.candidate.title}`, url: a.candidate.url, created_by: null,
          external_id: `announce:${normalizeUrl(a.candidate.url)}:${a.candidate.start}`.slice(0, 500),
          payload: { title: a.candidate.title, start: a.candidate.start, end: a.candidate.end, location: a.candidate.location, source: s.url } }],
      });
    }
    Object.assign(patch, { last_found: suggestions.length + announcements.length, last_added: added });
    console.log(`- ${s.name}: ${relevant} links/events read, ${added} new suggestions, ${announcements.length} announcements`);
  } catch (e) {
    failures++;
    patch.check_error = String(e.message || e).slice(0, 300);
    console.log(`- ${s.name}: failed (${patch.check_error})`);
  }
  if (!DRY) await rest(`conference_sources?id=eq.${s.id}`, { method: 'PATCH', body: patch }).catch(() => {});
  await pause(1000);
}

// ---------------------------------------------------------------- 3. watch meeting pages
const watch = conferences.filter((c) => c.id && c.url && c.review === 'accepted' && c.origin !== 'projected' && (!c.start_date || (c.end_date || c.start_date) >= TODAY));
let changes = 0, deadlines = 0;
for (const c of watch) {
  const patch = { last_checked_at: new Date().toISOString(), check_error: null };
  try {
    const text = htmlToText(await get(c.url)).slice(0, 60000);
    const hash = await sha256(text);
    const rows = [];
    if (c.page_hash && c.page_hash !== hash) {
      const d = textDiff(c.page_text, text);
      if (d.addedCount) {
        rows.push({ kind: 'page_change', title: `Meeting page updated: ${d.addedCount} new passage${d.addedCount > 1 ? 's' : ''}`, url: c.url,
          external_id: `page:${hash.slice(0, 16)}`, payload: { added: d.added, added_count: d.addedCount, removed_count: d.removedCount } });
        changes++;
      }
    }
    // A page shared by several meetings (e.g. a series page) is only trusted for deadlines
    // when it names no other year than this edition's.
    const year = c.start_date?.slice(0, 4);
    const otherYears = year ? new Set((text.match(/\b20\d{2}\b/g) || []).filter((y) => y !== year && y > TODAY.slice(0, 4))) : new Set();
    if (!otherYears.size) {
      for (const d of findDeadlines(text)) {
        if (d.date < TODAY || (c.start_date && d.date > c.start_date) || c[d.field] === d.date) continue;
        rows.push({ kind: 'deadline', title: `Possible ${d.field.replace(/_/g, ' ')}`, url: c.url, external_id: `deadline:${d.field}:${d.date}`, payload: d });
        deadlines++;
      }
    }
    if (rows.length) {
      await write('conference_updates?on_conflict=conference_id,external_id', {
        method: 'POST', prefer: 'resolution=ignore-duplicates', body: rows.map((r) => ({ ...r, conference_id: c.id, created_by: null })),
      });
    }
    Object.assign(patch, { page_hash: hash, page_text: text });
  } catch (e) {
    failures++;
    patch.check_error = String(e.message || e).slice(0, 300);
  }
  if (!DRY) await rest(`conferences?id=eq.${c.id}`, { method: 'PATCH', body: patch }).catch(() => {});
  await pause(500);
}
console.log(`Watched ${watch.length} meeting pages: ${changes} with new text, ${deadlines} possible deadlines`);
// Individual sites may block bots; that is reported per source/meeting, not as a job failure.
console.log(failures ? `${failures} pages could not be read (see check_error)` : 'All pages read');
