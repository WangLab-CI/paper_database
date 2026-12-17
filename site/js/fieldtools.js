// Field tools on a selected paper set: people & labs, white space, glossary seeds,
// and query builders for datasets (GEO) and clinical trials. Pure; tested in
// tests/fieldtools.test.mjs.
import { sentences } from './analysis.js';

const yearOf = (p) => p.oa_meta?.year ?? p.year ?? null;

// ------------------------------------------------------------------ people & labs
// Authors in the set (OpenAlex IDs). "Senior" = last author, the usual PI position in
// biomedicine; consortium papers store only their first 20 and last 10 authors.
export function authorStats(papers, { now = new Date().getFullYear(), recentYears = 3 } = {}) {
  const A = new Map(), I = new Map();
  for (const p of papers) {
    const as = p.oa_meta?.authors || [];
    const y = yearOf(p);
    as.forEach((a, i) => {
      if (!a.id) return;
      const r = A.get(a.id) || A.set(a.id, { id: a.id, name: a.name, papers: new Set(), senior: 0, first: 0, recent: 0, citations: 0, inst: new Map(), lastYear: 0 }).get(a.id);
      r.papers.add(p.id);
      if (a.pos === 'last' || (i === as.length - 1 && as.length > 1)) r.senior++;
      if (a.pos === 'first' || i === 0) r.first++;
      if (y && y > now - recentYears) r.recent++;
      if (y && y > r.lastYear) r.lastYear = y;
      r.citations += p.cited_by_count || 0;
      for (const it of a.inst || []) r.inst.set(it.name, (r.inst.get(it.name) || 0) + 1);
    });
    const seen = new Set();
    for (const a of as) for (const it of a.inst || []) {
      if (!it.id || seen.has(it.id)) continue;
      seen.add(it.id);
      const r = I.get(it.id) || I.set(it.id, { id: it.id, name: it.name, country: it.country, papers: 0, recent: 0 }).get(it.id);
      r.papers++;
      if (y && y > now - recentYears) r.recent++;
    }
  }
  const people = [...A.values()].map((r) => ({ ...r, n: r.papers.size, papers: [...r.papers],
    institution: [...r.inst].sort((a, b) => b[1] - a[1])[0]?.[0] || null, inst: undefined }))
    .sort((a, b) => b.senior - a.senior || b.n - a.n || b.citations - a.citations || a.name.localeCompare(b.name));
  const institutions = [...I.values()].sort((a, b) => b.papers - a.papers || a.name.localeCompare(b.name));
  return { people, institutions };
}

// ------------------------------------------------------------------ white space
// Co-occurrence of technology classes (rows) with topics (columns) in the set.
// expected = rowTotal × colTotal / N (independence). A cell is a candidate gap when both
// the technology and the topic are common in the set but rarely appear together.
export function whiteSpace(papers, technologies, labelsOf, { minMarginal = 3, maxCols = 12 } = {}) {
  const N = papers.length;
  const colCount = new Map();
  const labels = new Map(papers.map((p) => [p.id, new Set(labelsOf(p))]));
  for (const ls of labels.values()) for (const l of ls) colCount.set(l, (colCount.get(l) || 0) + 1);
  const cols = [...colCount].filter(([, n]) => n >= minMarginal).sort((a, b) => b[1] - a[1]).slice(0, maxCols).map(([l]) => l);
  const rows = technologies.filter((t) => t.n >= minMarginal);
  const cells = [];
  for (const t of rows) {
    const ids = new Set(t.papers.map((h) => h.id));
    for (const c of cols) {
      let obs = 0;
      for (const id of ids) if (labels.get(id)?.has(c)) obs++;
      const exp = (ids.size * colCount.get(c)) / N;
      cells.push({ tech: t.name, topic: c, observed: obs, expected: +exp.toFixed(2), ratio: exp ? +(obs / exp).toFixed(2) : null,
        gap: exp >= 1.5 && obs / exp <= 0.34 });
    }
  }
  return { rows: rows.map((t) => ({ name: t.name, n: t.n })), cols: cols.map((c) => ({ name: c, n: colCount.get(c) })), cells, N };
}

// ------------------------------------------------------------------ glossary seeds
// Abbreviations defined in the text: "long form (SF)" (Schwartz & Hearst 2003, simplified):
// the short form's first letter must start a word of the long form, and its other
// letters must appear in order.
export function findAbbreviations(papers, { min = 1 } = {}) {
  const found = new Map();
  const re = /((?:[\w-]+[ ,]+){1,10}?)\(([A-Za-z][A-Za-z0-9-]{1,9})\)/g;
  for (const p of papers) {
    for (const s of sentences(`${p.title || ''}. ${p.abstract || ''}`, 8)) {
      for (const m of s.matchAll(re)) {
        const sf = m[2];
        if (!/[A-Z]/.test(sf) || /^\d/.test(sf) || sf.length < 2) continue;
        const lf = bestLongForm(m[1].trim().replace(/,$/, ''), sf);
        if (!lf) continue;
        const key = sf;
        const r = found.get(key) || found.set(key, { short: sf, forms: new Map(), papers: new Set() }).get(key);
        r.forms.set(lf, (r.forms.get(lf) || 0) + 1);
        r.papers.add(p.id);
      }
    }
  }
  return [...found.values()].filter((r) => r.papers.size >= min).map((r) => ({
    short: r.short, long: [...r.forms].sort((a, b) => b[1] - a[1])[0][0], n: r.papers.size, paperIds: [...r.papers],
  })).sort((a, b) => b.n - a.n || a.short.localeCompare(b.short));
}

function bestLongForm(candidate, sf) {
  const words = candidate.split(/\s+/);
  const letters = sf.toLowerCase().replace(/[^a-z]/g, '');
  for (let k = Math.min(words.length, sf.length + 5); k >= 1; k--) {
    const lf = words.slice(-k).join(' ');
    if (lf.toLowerCase()[0] !== letters[0]) continue;
    // every letter of the short form, in order, somewhere in the long form
    let i = 0;
    for (const ch of lf.toLowerCase()) if (ch === letters[i]) i++;
    if (i === letters.length && k <= letters.length + 4) {
      // prefer the shortest long form that starts with the right letter at a word start
      for (let j = 1; j <= k; j++) {
        const shorter = words.slice(-j).join(' ');
        let q = 0;
        for (const ch of shorter.toLowerCase()) if (ch === letters[q]) q++;
        if (shorter.toLowerCase()[0] === letters[0] && q === letters.length) return shorter;
      }
      return lf;
    }
  }
  return null;
}

// ------------------------------------------------------------------ external query builders
// Field terms (comma = or; words in a term = and; "phrase") → NCBI Entrez query (GEO).
export function entrezQuery(text) {
  const terms = String(text || '').split(/[,;\n]/).map((t) => t.trim()).filter(Boolean);
  const one = (t) => {
    const parts = [...[...t.matchAll(/"([^"]+)"/g)].map((m) => `"${m[1]}"`), ...t.replace(/"[^"]*"/g, ' ').split(/\s+/).filter(Boolean)];
    return parts.length > 1 ? `(${parts.join(' AND ')})` : parts[0];
  };
  const q = terms.map(one).filter(Boolean);
  return q.length > 1 ? `(${q.join(' OR ')})` : q[0] || '';
}

// Same terms for ClinicalTrials.gov's query.term (its syntax uses AND / OR and quotes too).
export const trialsQuery = entrezQuery;

// Summarise trials by phase and status.
export function trialSummary(studies) {
  const by = (f) => { const m = new Map(); for (const s of studies) for (const v of f(s)) m.set(v, (m.get(v) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  return {
    phases: by((s) => s.phases?.length ? s.phases : ['NA']),
    statuses: by((s) => [s.status || 'UNKNOWN']),
    sponsors: by((s) => [s.sponsor || 'Unknown']).slice(0, 8),
    interventions: by((s) => (s.interventions || []).slice(0, 5)).slice(0, 12),
  };
}
