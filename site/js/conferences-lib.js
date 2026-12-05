// Shared, dependency-free helpers for conference tracking. Used by the portal
// (browser) and by scripts/track-conferences.mjs (GitHub Actions, Node 22).
import { decodeEntities, htmlToText } from './products-lib.js';

export const TOPICS = [
  ['rna', 'RNA biology'],
  ['epigenomics', 'Epigenomics & chromatin'],
  ['spatial-omics', 'Spatial omics'],
  ['single-cell', 'Single-cell'],
  ['imaging', 'Imaging & optics'],
  ['genomics', 'Genomics'],
  ['cancer', 'Cancer'],
  ['computational', 'Computational / AI'],
  ['structural', 'Structural'],
  ['other', 'Other'],
];
export const TOPIC_LABEL = Object.fromEntries(TOPICS);
export const REGIONS = ['UK', 'Europe', 'North America', 'Asia', 'Oceania', 'Other', 'Online'];
export const FORMATS = ['in-person', 'hybrid', 'online'];
export const RECURRENCE = ['annual', 'biennial', 'triennial', 'irregular', 'one-off', 'unknown'];
const STEP_YEARS = { annual: 1, biennial: 2, triennial: 3 };

// Words that make a meeting relevant, per topic. Matched case-insensitively on word
// boundaries against the meeting title (and its description where a source gives one).
export const DEFAULT_KEYWORDS = {
  rna: ['rna', 'rnas', 'mrna', 'ncrna', 'lncrna', 'microrna', 'splicing', 'spliceosome', 'translation', 'translational control',
    'ribosome', 'ribosomes', 'epitranscriptom*', 'rna modification*', 'post-transcriptional', 'nucleic acid therap*', 'oligonucleotide*', 'rnai', 'rna-binding'],
  epigenomics: ['epigenetic*', 'epigenom*', 'chromatin', 'histone*', 'dna methylation', 'nucleosome*', 'nuclear organi?ation', '3d genome',
    'genome organi?ation', 'chromosome*', 'gene regulation', 'transcriptional regulation', 'enhancer*', 'cell biology of the nucleus', 'nucleus'],
  'spatial-omics': ['spatial', 'spatial omics', 'spatial biology', 'spatial transcriptomics', 'spatial proteomics', 'tissue atlas', 'cell atlas',
    'multiplexed tissue', 'in situ sequencing', 'merfish', 'seqfish'],
  'single-cell': ['single cell', 'single-cell', 'single molecule', 'single-molecule', 'one molecule at a time'],
  imaging: ['microscopy', 'microscop*', 'imaging', 'bioimag*', 'image analysis', 'optic*', 'photonic*', 'biophotonic*', 'fluorescence',
    'super-resolution', 'light sheet', 'light-sheet', 'smfish', 'fishing for rnas', 'rna imaging', 'expansion microscopy', 'in situ structural', 'cryo-et', 'flim'],
  genomics: ['genomic*', 'genome*', 'sequencing', 'mutation*', 'mutational', 'transcriptom*', 'functional genomics', 'agbt'],
  cancer: ['cancer*', 'tumour*', 'tumor*', 'oncolog*', 'tumour microenvironment', 'tumor microenvironment'],
  computational: ['machine learning', 'deep learning', 'artificial intelligence', 'ai and biology', 'ai in biology', 'computational', 'probabilistic modeling', 'bioinformatic*'],
};

// Words that, in a title, mean "not a scientific meeting about our topics" even if a keyword matched.
const EXCLUDE = /\b(webinar series|job|vacanc|career fair|newsletter|press release|annual report|privacy|cookie|login|sign in|register now|donate)\b/i;

function kwRegex(kw) {
  const body = kw.trim().toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\?/g, '.').replace(/\*/g, '[\\w-]*').replace(/\s+/g, '[\\s-]+');
  return new RegExp(`(^|[^\\w])${body}(?=$|[^\\w])`, 'i');
}
const kwCache = new Map();
function compiled(keywords) {
  const key = JSON.stringify(keywords);
  if (!kwCache.has(key)) kwCache.set(key, Object.entries(keywords).map(([t, list]) => [t, list.map((k) => [k, kwRegex(k)])]));
  return kwCache.get(key);
}

// Topics a title (+ optional description) is about, with the words that matched.
// Title matches count fully; description-only matches count half. Generic words
// alone ("genome", "imaging", "cancer") are not enough: at least one core-topic word
// (RNA / epigenomics / spatial / single-cell / imaging) or two topics are needed.
export function relevance(title, description = '', keywords = DEFAULT_KEYWORDS) {
  const t = String(title || ''), d = String(description || '');
  if (!t.trim() || EXCLUDE.test(t)) return { score: 0, topics: [], matched: [] };
  const topics = new Set(), matched = new Set();
  let score = 0;
  for (const [topic, list] of compiled(keywords)) {
    let hit = 0;
    for (const [k, re] of list) {
      if (re.test(t)) { hit = Math.max(hit, 1); matched.add(k); }
      else if (d && re.test(d)) { hit = Math.max(hit, 0.5); matched.add(k); }
    }
    if (hit) { topics.add(topic); score += hit; }
  }
  const core = ['rna', 'epigenomics', 'spatial-omics', 'single-cell', 'imaging'].some((x) => topics.has(x));
  if (!core && topics.size < 2) score = 0;
  return { score, topics: [...topics], matched: [...matched] };
}

// ------------------------------------------------------------------ dates
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DASH = '\\s*(?:-|–|—|to|until)\\s*';
const ORD = '(?:st|nd|rd|th)?';
const iso = (y, m, d) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
};
const mon = (s) => MONTHS[String(s).toLowerCase().slice(0, 3)];

// Find the first date or date range in free text. Handles e.g.
//   "9–12 February 2027", "27 Jun – 2 Jul 2027", "28 Dec 2026 - 2 Jan 2027",
//   "February 9-12, 2027", "June 27 – July 2, 2027", "Feb 9, 2027", "2027-02-09 – 2027-02-12", "12.04.2027 - 15.04.2027".
export function parseDateRange(text) {
  const s = decodeEntities(String(text || '')).replace(/\u00a0/g, ' ');
  const pats = [
    // 2027-02-09 [– 2027-02-12]
    [new RegExp(`(\\d{4})-(\\d{2})-(\\d{2})(?:${DASH}(\\d{4})-(\\d{2})-(\\d{2}))?`), (m) => [iso(+m[1], +m[2], +m[3]), m[4] ? iso(+m[4], +m[5], +m[6]) : null]],
    // 27 Jun 2026 – 2 Jul 2027 / 28 Dec 2026 - 2 Jan 2027
    [new RegExp(`\\b(\\d{1,2})${ORD}\\s+${MON},?\\s+(\\d{4})${DASH}(\\d{1,2})${ORD}\\s+${MON},?\\s+(\\d{4})\\b`, 'i'), (m) => [iso(+m[3], mon(m[2]), +m[1]), iso(+m[6], mon(m[5]), +m[4])]],
    // 27 Jun – 2 Jul 2027
    [new RegExp(`\\b(\\d{1,2})${ORD}\\s+${MON}${DASH}(\\d{1,2})${ORD}\\s+${MON},?\\s+(\\d{4})\\b`, 'i'), (m) => [iso(+m[5], mon(m[2]), +m[1]), iso(+m[5], mon(m[4]), +m[3])]],
    // 9–12 February 2027
    [new RegExp(`\\b(\\d{1,2})${ORD}${DASH}(\\d{1,2})${ORD}\\s+${MON},?\\s+(\\d{4})\\b`, 'i'), (m) => [iso(+m[4], mon(m[3]), +m[1]), iso(+m[4], mon(m[3]), +m[2])]],
    // June 27 – July 2, 2027
    [new RegExp(`\\b${MON}\\s+(\\d{1,2})${ORD}${DASH}${MON}\\s+(\\d{1,2})${ORD},?\\s+(\\d{4})\\b`, 'i'), (m) => [iso(+m[5], mon(m[1]), +m[2]), iso(+m[5], mon(m[3]), +m[4])]],
    // February 9-12, 2027
    [new RegExp(`\\b${MON}\\s+(\\d{1,2})${ORD}${DASH}(\\d{1,2})${ORD},?\\s+(\\d{4})\\b`, 'i'), (m) => [iso(+m[4], mon(m[1]), +m[2]), iso(+m[4], mon(m[1]), +m[3])]],
    // 12.04.2027 - 15.04.2027  (European numeric)
    [new RegExp(`\\b(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})(?:${DASH}(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4}))?\\b`), (m) => [iso(+m[3], +m[2], +m[1]), m[4] ? iso(+m[6], +m[5], +m[4]) : null]],
    // 9 February 2027
    [new RegExp(`\\b(\\d{1,2})${ORD}\\s+${MON},?\\s+(\\d{4})\\b`, 'i'), (m) => [iso(+m[3], mon(m[2]), +m[1]), null]],
    // February 9, 2027
    [new RegExp(`\\b${MON}\\s+(\\d{1,2})${ORD},?\\s+(\\d{4})\\b`, 'i'), (m) => [iso(+m[3], mon(m[1]), +m[2]), null]],
  ];
  let best = null;
  for (const [re, f] of pats) {
    const m = s.match(re);
    if (!m) continue;
    const [start, end] = f(m);
    if (!start) continue;
    // keep the earliest-positioned match; ties go to the more specific (earlier) pattern
    if (!best || m.index < best.index) best = { start, end: end && end >= start ? end : null, index: m.index, text: m[0] };
  }
  return best ? { start: best.start, end: best.end, text: best.text } : null;
}

const DEADLINE_KINDS = [
  ['abstract_deadline', /abstract|talk|oral|short talk|call for papers|submission/i],
  ['poster_deadline', /poster/i],
  ['early_registration_deadline', /early[\s-]*(bird|registration|rate|fee)/i],
  ['scholarship_deadline', /scholarship|bursar|travel (grant|award|fellowship)|fellowship|stipend/i],
  ['registration_deadline', /registration|register/i],
];
// Deadlines mentioned on a conference page: lines that contain "deadline"/"closes"/"due"
// plus a date. Returns [{ field, date, line }]. Poster is checked before abstract when both appear.
export function findDeadlines(text) {
  const out = [];
  const seen = new Set();
  for (const line of String(text || '').split('\n')) {
    if (line.length > 400 || !/deadline|closes?|close on|due\b|until|no later than|submit by/i.test(line)) continue;
    if (/\bopens?\b/i.test(line) && !/deadline|closes?/i.test(line)) continue;
    const d = parseDateRange(line);
    if (!d) continue;
    let field = null;
    if (/poster/i.test(line) && !/talk|oral|speaker/i.test(line)) field = 'poster_deadline';
    else for (const [f, re] of DEADLINE_KINDS) if (re.test(line)) { field = f; break; }
    if (!field) continue;
    const key = `${field}:${d.start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ field, date: d.end || d.start, line: line.slice(0, 240) });
  }
  return out;
}

// ------------------------------------------------------------------ recurrence
export function addYears(isoDate, n) {
  if (!isoDate) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  // Keep the same weekday: move by whole weeks closest to n years (meetings are booked by week).
  const base = Date.UTC(y, m - 1, d);
  const target = Date.UTC(y + n, m - 1, Math.min(d, 28));
  const weeks = Math.round((target - base) / (7 * 864e5));
  return new Date(base + weeks * 7 * 864e5).toISOString().slice(0, 10);
}

export const stepYears = (recurrence) => STEP_YEARS[recurrence] || null;

const DATE_FIELDS = ['start_date', 'end_date', 'abstract_deadline', 'poster_deadline', 'early_registration_deadline', 'registration_deadline', 'scholarship_deadline'];
const fmtMonth = (isoDate) => new Date(isoDate + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

// Expected next edition of a recurring meeting (not stored): same week, n years later.
export function nextEdition(c) {
  const n = stepYears(c.recurrence);
  if (!n || !c.start_date) return null;
  const start = addYears(c.start_date, n);
  return { start_date: start, end_date: c.end_date ? addYears(c.end_date, n) : null, label: `~${fmtMonth(start)}` };
}

export const seriesKey = (c) => String(c.series || c.name || '').toLowerCase()
  .replace(/\b(19|20)\d{2}\b/g, '').replace(/\b\d+(st|nd|rd|th)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Projected rows to add: for each recurring series whose latest edition has ended,
// the expected next edition (dates and deadlines moved by the recurrence, flagged
// "expected"). Only past editions roll forward, so the list never runs far ahead.
export function projectEditions(conferences, today = new Date().toISOString().slice(0, 10)) {
  const bySeries = new Map();
  for (const c of conferences) {
    if (c.review === 'dismissed' || !c.start_date) continue;
    const k = seriesKey(c);
    if (!k) continue;
    if (!bySeries.has(k) || c.start_date > bySeries.get(k).start_date) bySeries.set(k, c);
  }
  const out = [];
  for (const [k, c] of bySeries) {
    const n = stepYears(c.recurrence);
    if (!n || c.review !== 'accepted') continue;
    if ((c.end_date || c.start_date) >= today) continue;
    let row = { ...c }, steps = 0;
    while ((row.end_date || row.start_date) < today && steps < 6) {
      const next = {};
      for (const f of DATE_FIELDS) next[f] = row[f] ? addYears(row[f], n) : null;
      row = { ...row, ...next };
      steps++;
    }
    const year = row.start_date.slice(0, 4);
    const name = projectedName(c.name, c.start_date.slice(0, 4), year);
    // already listed under another series name (e.g. entered by hand or from the curated list)?
    if (conferences.some((x) => x !== c && x.start_date && (seriesKey(x) === k || titleSimilarity(x.name, name) >= 0.8) &&
      Math.abs(Date.parse(x.start_date) - Date.parse(row.start_date)) < 120 * 864e5)) continue;
    out.push({
      name,
      series: c.series || c.name, organiser: c.organiser, city: c.city, country: c.country, venue: null, region: c.region,
      format: c.format, topics: c.topics || [], focus: c.focus, url: c.url, recurrence: c.recurrence, recurrence_note: c.recurrence_note,
      ...Object.fromEntries(DATE_FIELDS.map((f) => [f, row[f]])),
      date_text: `~${fmtMonth(row.start_date)} (projected)`,
      date_status: 'expected', origin: 'projected', review: 'accepted',
      abstract_note: row.abstract_deadline ? 'Projected from the previous edition; check the meeting site.' : 'Not yet announced.',
      registration_note: null,
      notes: `Projected from ${c.name} (${c.start_date}${c.end_date ? ' to ' + c.end_date : ''}), assuming the ${c.recurrence} cycle continues. ` +
        'Dates, deadlines and venue are estimates until the organiser announces them.',
      sources: c.url ? [c.url] : [],
      external_id: `projected:${k}:${year}`,
    });
  }
  return out;
}

function projectedName(name, oldYear, newYear) {
  const s = String(name || '');
  return s.includes(oldYear) ? s.split(oldYear).join(newYear) : `${s} ${newYear}`;
}

// ------------------------------------------------------------------ discovery
// Candidates on an organiser's listing page: schema.org Event JSON-LD first, then links.
export function extractCandidates(html, baseUrl) {
  const s = String(html || '');
  const out = [];
  const seen = new Set();
  const push = (c) => {
    if (!c.title || !c.url) return;
    const key = normalizeUrl(c.url);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  };
  for (const ev of jsonLdEvents(s)) {
    const url = absUrl(ev.url || ev['@id'], baseUrl);
    const loc = [].concat(ev.location || [])[0] || {};
    const addr = loc.address || {};
    push({
      title: clean(ev.name), url, start: isoOf(ev.startDate), end: isoOf(ev.endDate),
      location: clean(typeof addr === 'string' ? addr : [loc.name, addr.addressLocality, addr.addressCountry?.name || addr.addressCountry].filter(Boolean).join(', ')),
      description: clean(ev.description).slice(0, 600), via: 'json-ld',
    });
  }
  // Anchor fallback: link text + the text right after it (dates are usually beside the title).
  const body = s.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ').replace(/<(nav|footer|header)[\s\S]*?<\/\1>/gi, ' ');
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(body))) {
    const href = m[1].match(/href\s*=\s*["']([^"'#][^"']*)["']/i)?.[1];
    if (!href || /^(mailto|tel|javascript):/i.test(href)) continue;
    const title = clean(m[2].replace(/<[^>]+>/g, ' '));
    if (title.length < 12 || title.length > 220 || /^(read more|more info|register|details|find out more|view|learn more)/i.test(title)) continue;
    // text beside the link, within the same list item / row / card (stops at the next link or item)
    const tail = body.slice(re.lastIndex, re.lastIndex + 700);
    const stop = tail.search(/<a\b|<\/(li|tr|article)>|<(li|tr|article)\b/i);
    const after = clean((stop >= 0 ? tail.slice(0, stop) : tail).replace(/<[^>]+>/g, '\n')).slice(0, 300);
    const head = body.slice(Math.max(0, m.index - 400), m.index);
    const startAt = Math.max(...['</a>', '<li', '<tr', '<article', '</li>', '</tr>'].map((x) => head.toLowerCase().lastIndexOf(x)));
    const before = clean((startAt >= 0 ? head.slice(startAt) : head).replace(/<[^>]*>?/g, '\n')).slice(-160);
    const d = parseDateRange(title) || parseDateRange(after) || parseDateRange(before);
    push({ title, url: absUrl(decodeEntities(href), baseUrl), start: d?.start || null, end: d?.end || null, location: null, description: after, via: 'link' });
  }
  return out;
}

function jsonLdEvents(html) {
  const out = [];
  const re = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(walk);
    const type = [].concat(x['@type'] || []).join(' ');
    if (/Event\b/.test(type)) out.push(x);
    if (x['@graph']) walk(x['@graph']);
    if (x.itemListElement) walk([].concat(x.itemListElement).map((i) => i.item || i));
  };
  while ((m = re.exec(html))) { try { walk(JSON.parse(m[1].trim())); } catch { /* invalid JSON-LD */ } }
  return out;
}

// iCalendar feed → candidates
export function parseIcal(text, baseUrl = '') {
  const unfolded = String(text || '').replace(/\r?\n[ \t]/g, '');
  const out = [];
  for (const block of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const get = (k) => {
      const m = block.match(new RegExp(`^${k}(?:;[^:\\n]*)?:(.*)$`, 'mi'));
      return m ? m[1].replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim() : null;
    };
    const d = (v) => (v && /^\d{8}/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null);
    let end = d(get('DTEND'));
    const allDay = /DTEND;VALUE=DATE:/i.test(block);
    if (end && allDay) end = new Date(Date.parse(end) - 864e5).toISOString().slice(0, 10);   // DTEND is exclusive for all-day events
    const url = get('URL') || (get('DESCRIPTION') || '').match(/https?:\/\/\S+/)?.[0] || baseUrl;
    out.push({ title: clean(get('SUMMARY')), url: absUrl(url, baseUrl), start: d(get('DTSTART')), end, location: clean(get('LOCATION')),
      description: clean(get('DESCRIPTION')).slice(0, 600), via: 'ical' });
  }
  return out.filter((c) => c.title);
}

export function normalizeUrl(u) {
  try {
    const x = new URL(u);
    x.hash = '';
    for (const p of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_)/i.test(p)) x.searchParams.delete(p);
    return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + (x.search || '')).toLowerCase();
  } catch { return String(u || '').toLowerCase().trim(); }
}

const STOP = new Set(['the', 'of', 'and', 'in', 'on', 'for', 'a', 'an', 'to', 'meeting', 'conference', 'symposium', 'workshop', 'annual', 'international', 'embo', 'embl', 'keystone', 'cshl', 'grc', 'gordon', 'research']);
const GENERIC = [...new Set(Object.values(DEFAULT_KEYWORDS).flat().flatMap((k) => k.split(/\s+/)).map((w) => w.replace(/[^a-z-]/g, '')).filter((w) => w.length >= 4))];
const words = (s) => new Set(String(s || '').toLowerCase().replace(/\b(19|20)\d{2}\b/g, ' ').split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
export function titleSimilarity(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  // Overlap relative to the shorter title, so "RNA 2027" matches its long official name;
  // but a one-word title must match a short title, or "Microscopy Conference" would match every microscopy meeting.
  const lo = Math.min(A.size, B.size), hi = Math.max(A.size, B.size);
  if (lo >= 2 || hi <= 2) return n / lo;
  const [only] = A.size === 1 ? A : B;                 // e.g. "ELMI" (distinctive) vs "Microscopy" (a topic word)
  return GENERIC.some((g) => only.startsWith(g)) ? n / hi : n;
}

// Is this candidate already known (any review state, so dismissed ones stay dismissed)?
export function findDuplicate(cand, conferences) {
  const u = cand.url ? normalizeUrl(cand.url) : null;
  for (const c of conferences) {
    // A series page is often shared by every edition: a link or name only identifies
    // the same meeting when the dates agree (within ~45 days) or one side has none.
    if (cand.start && c.start_date && Math.abs(Date.parse(cand.start) - Date.parse(c.start_date)) >= 45 * 864e5) continue;
    if (u && c.url && normalizeUrl(c.url) === u) return c;
    if (u && c.external_id && c.external_id === `found:${u}`) return c;
    if (titleSimilarity(cand.title, c.name) >= 0.8) return c;
  }
  return null;
}

// Turn relevant candidates from one source into suggested conference rows.
// A candidate that matches a *projected* edition (an expected meeting the portal
// created from the previous one) is returned as an announcement for that row instead.
export function candidatesToSuggestions(cands, { source, conferences, keywords = DEFAULT_KEYWORDS, today = new Date().toISOString().slice(0, 10), horizonDays = 900 }) {
  const suggestions = [], announcements = [];
  const known = [...conferences];
  const maxDay = new Date(Date.parse(today) + horizonDays * 864e5).toISOString().slice(0, 10);
  for (const c of cands) {
    const rel = relevance(c.title, c.via === 'link' ? '' : c.description, keywords);
    if (!rel.score) continue;
    if (c.start && (c.end || c.start) < today) continue;
    if (c.start && c.start > maxDay) continue;
    if (!c.start && /\b(20[01]\d|202[0-5])\b/.test(c.title)) continue;    // an old edition's page
    const dup = findDuplicate(c, known);
    if (dup) {
      if (dup.origin === 'projected' && dup.id && c.start && c.url) announcements.push({ conference: dup, candidate: c });
      continue;
    }
    const row = {
      name: c.title, series: null, organiser: source.name || null, url: c.url,
      start_date: c.start || null, end_date: c.end || null,
      date_text: c.start ? null : 'Dates not found on the listing; open the link',
      date_status: c.start ? 'confirmed' : 'expected',
      topics: rel.topics, focus: null, city: null, country: null, region: source.region || null,
      notes: `Found automatically on ${source.name || source.url}${c.location ? ` (location given: ${c.location})` : ''}. Matched: ${rel.matched.slice(0, 6).join(', ')}.`,
      sources: [source.url], origin: 'discovered', review: 'suggested', discovered_from: source.url,
      external_id: `found:${normalizeUrl(c.url)}`.slice(0, 500), relevance: Math.round(rel.score * 10) / 10,
    };
    if (c.location) Object.assign(row, guessPlace(c.location));
    suggestions.push(row);
    known.push(row);
  }
  return { suggestions, announcements };
}

// Projected placeholders that a real entry for the same meeting has replaced.
export function supersededProjections(conferences) {
  const real = conferences.filter((c) => c.origin !== 'projected' && c.review !== 'dismissed' && c.start_date);
  return conferences.filter((p) => p.origin === 'projected' && p.start_date && real.some((c) =>
    (seriesKey(c) === seriesKey(p) || titleSimilarity(c.name, p.name) >= 0.8) &&
    Math.abs(Date.parse(c.start_date) - Date.parse(p.start_date)) < 120 * 864e5)).map((p) => p.id);
}

const UK = /\b(uk|united kingdom|england|scotland|wales|northern ireland|london|cambridge|oxford|hinxton|manchester|edinburgh|glasgow|birmingham|bristol|windermere|york|leeds|liverpool|dundee|cardiff|belfast|newcastle|nottingham|sheffield)\b/i;
const EUROPE = /\b(germany|france|italy|spain|portugal|netherlands|belgium|switzerland|austria|sweden|norway|denmark|finland|ireland|poland|czech|hungary|greece|croatia|slovenia|estonia|latvia|lithuania|luxembourg|iceland|heidelberg|berlin|munich|paris|strasbourg|lyon|barcelona|madrid|lisbon|amsterdam|the hague|leiden|brussels|geneva|basel|zurich|lausanne|vienna|stockholm|copenhagen|oslo|helsinki|dublin|prague|warsaw|genoa|rome|milan|trieste|athens|crete)\b/i;
const NAMER = /\b(usa|united states|canada|ny|ma|ca|nh|ri|me|vt|tx|fl|cold spring harbor|boston|new york|san diego|san francisco|banff|whistler|keystone|montr[eé]al|toronto|vancouver|orlando|washington)\b/;
const ASIA = /\b(japan|china|korea|singapore|india|taiwan|hong kong|israel|tokyo|osaka|kyoto|seoul|beijing|shanghai|suzhou)\b/i;
export function guessPlace(loc) {
  const s = String(loc || '');
  const region = UK.test(s) ? 'UK' : EUROPE.test(s) ? 'Europe' : NAMER.test(s) || /united states|canada/i.test(s) ? 'North America'
    : ASIA.test(s) ? 'Asia' : /\b(australia|new zealand)\b/i.test(s) ? 'Oceania' : /virtual|online/i.test(s) ? 'Online' : null;
  const parts = s.split(',').map((x) => x.trim()).filter(Boolean);
  return { region, city: parts.length > 1 ? parts.at(-2) : parts[0] || null, country: parts.length > 1 ? parts.at(-1) : null };
}

// ------------------------------------------------------------------ helpers
const clean = (s) => decodeEntities(String(s || '')).replace(/\s+/g, ' ').trim();
const isoOf = (v) => (v && /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : v ? parseDateRange(String(v))?.start || null : null);
function absUrl(u, base) {
  if (!u) return null;
  try { return new URL(String(u).trim(), base || undefined).href; } catch { return null; }
}

// Plain text of a conference page, for change detection and deadline finding.
export const pageText = (html) => htmlToText(html).slice(0, 60000);

// Curated list (site/data/conferences.json) → rows to add and empty fields to fill.
const SEED_FIELDS = ['name', 'series', 'organiser', 'start_date', 'end_date', 'date_text', 'date_status', 'city', 'country', 'venue', 'region', 'format',
  'topics', 'focus', 'url', 'recurrence', 'recurrence_note', 'abstract_deadline', 'abstract_note', 'poster_deadline', 'early_registration_deadline',
  'registration_deadline', 'scholarship_deadline', 'registration_note', 'notes', 'sources'];
export function seedId(s) {
  return `seed:${seriesKey(s).replace(/\s+/g, '-')}:${(s.start_date || s.date_text || '').slice(0, 4) || 'tbc'}`;
}
export function seedRow(s) {
  const row = { origin: 'seed', review: 'accepted', external_id: s.external_id || seedId(s) };
  for (const f of SEED_FIELDS) {
    let v = s[f];
    if (f === 'date_status') v = s.date_status || s.status || 'confirmed';
    if ((f === 'topics' || f === 'sources') && !Array.isArray(v)) v = [];
    row[f] = v === undefined || v === '' ? null : v;
  }
  row.topics = row.topics || [];
  row.sources = row.sources || [];
  if (!REGIONS.includes(row.region)) row.region = null;
  if (!FORMATS.includes(row.format)) row.format = null;
  if (!RECURRENCE.includes(row.recurrence)) row.recurrence = row.recurrence ? 'unknown' : null;
  if (!['confirmed', 'expected'].includes(row.date_status)) row.date_status = 'confirmed';
  return row;
}
// Compare the curated list with the database: new meetings, and fields that are
// empty in the database but filled in the curated list (nothing is overwritten).
export function planSeed(seed, conferences) {
  const byExt = new Map(conferences.filter((c) => c.external_id).map((c) => [c.external_id, c]));
  const add = [], fill = [];
  for (const s of seed) {
    const row = seedRow(s);
    const ex = byExt.get(row.external_id) || findDuplicate({ title: row.name, url: row.url, start: row.start_date }, conferences);
    if (!ex) { add.push(row); continue; }
    if (ex.review === 'dismissed') continue;
    // A projected placeholder is replaced by the curated entry as a whole.
    if (ex.origin === 'projected') { fill.push({ id: ex.id, name: ex.name, patch: { ...row } }); continue; }
    const patch = {};
    for (const f of SEED_FIELDS) {
      const empty = ex[f] == null || ex[f] === '' || (Array.isArray(ex[f]) && !ex[f].length);
      const has = row[f] != null && row[f] !== '' && !(Array.isArray(row[f]) && !row[f].length);
      if (empty && has) patch[f] = row[f];
    }
    if (Object.keys(patch).length) fill.push({ id: ex.id, name: ex.name, patch });
  }
  return { add, fill };
}

// ------------------------------------------------------------------ deadlines
export const DEADLINES = [
  ['abstract_deadline', 'Talk abstract'],
  ['poster_deadline', 'Poster abstract'],
  ['scholarship_deadline', 'Scholarship / bursary'],
  ['early_registration_deadline', 'Early registration'],
  ['registration_deadline', 'Registration'],
];
export function upcomingDeadlines(conferences, today = new Date().toISOString().slice(0, 10)) {
  const out = [];
  for (const c of conferences) {
    if (c.review !== 'accepted') continue;
    for (const [f, label] of DEADLINES) if (c[f] && c[f] >= today) out.push({ conference: c, field: f, label, date: c[f], days: daysBetween(today, c[f]) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// ------------------------------------------------------------------ iCalendar export
const icsEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
const icsDate = (d) => d.replace(/-/g, '');
const fold = (line) => line.length <= 74 ? line : line.match(/.{1,73}/g).join('\r\n ');
export function toIcs(conferences, { withDeadlines = true, stamp = new Date().toISOString() } = {}) {
  const dt = stamp.replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lab Portal//Conferences//EN', 'CALSCALE:GREGORIAN'];
  const ev = (uid, start, end, summary, desc, url, loc) => {
    const endEx = new Date(Date.parse(end || start) + 864e5).toISOString().slice(0, 10);
    lines.push('BEGIN:VEVENT', `UID:${uid}@lab-portal`, `DTSTAMP:${dt}`, `DTSTART;VALUE=DATE:${icsDate(start)}`, `DTEND;VALUE=DATE:${icsDate(endEx)}`,
      fold(`SUMMARY:${icsEsc(summary)}`));
    if (loc) lines.push(fold(`LOCATION:${icsEsc(loc)}`));
    if (url) lines.push(fold(`URL:${url}`));
    if (desc) lines.push(fold(`DESCRIPTION:${icsEsc(desc)}`));
    lines.push('END:VEVENT');
  };
  for (const c of conferences) {
    if (!c.start_date) continue;
    const place = [c.venue, c.city, c.country].filter(Boolean).join(', ');
    ev(`${c.id}`, c.start_date, c.end_date, `${c.date_status === 'expected' ? '[expected] ' : ''}${c.name}`, [c.focus, c.url].filter(Boolean).join('\n'), c.url, place);
    if (withDeadlines) for (const [f, label] of DEADLINES) if (c[f]) ev(`${c.id}-${f}`, c[f], c[f], `Deadline: ${label} – ${c.name}`, c.url || '', c.url, null);
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
