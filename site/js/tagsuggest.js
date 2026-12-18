// Suggest tags for a paper, preferring the lab's existing tags.
//  - existing tags whose term appears in the title / abstract (spelling, plural and
//    hyphen differences ignored), title matches first;
//  - keywords from the file, the digest or Europe PMC, mapped onto an existing tag
//    when one is the same term, otherwise offered as new;
//  - named technologies / platforms (MERFISH, Visium HD, CRISPR screens…), same rule.
// Pure functions: no database access.
import { tagKey, classifyTag } from './tagclean.js';
import { findTechnologies } from './analysis.js';
import { findPlatforms } from './platforms.js';

// counts: tag_counts rows. Non-informative and source tags are never suggested.
// keep: tags an admin chose to keep in the tag clean-up (suggested even if they look generic).
export function tagIndex(counts, keep = new Set()) {
  const entries = [];
  const byKey = new Map();
  for (const c of counts || []) {
    if (!c.tag || (classifyTag(c.tag) && !keep.has(c.tag))) continue;
    const key = tagKey(c.tag);
    if (key.length < 3 || key.includes('/')) continue;
    const n = (c.n_papers || 0) + (c.n_projects || 0);
    const prev = byKey.get(key);
    if (!prev || n > prev.n) {
      const e = { tag: c.tag, key, n, pad: ` ${key} ` };
      if (prev) entries.splice(entries.indexOf(prev), 1, e); else entries.push(e);
      byKey.set(key, e);
    }
  }
  return { entries, byKey };
}

const padText = (s) => ` ${tagKey(s || '')} `;
const count = (hay, needle) => { let n = 0, i = 0; while ((i = hay.indexOf(needle, i)) >= 0) { n++; i += needle.length; } return n; };

// paper: { title, abstract }. opts.keywords: candidate terms (file keywords, digest topics…);
// opts.techs: technology names found in the paper. Returns
// [{ tag, existing: bool, n (library uses), why: 'title' | 'abstract' | 'keyword' | 'technology', strong }]
export function suggestTags(paper, index, { keywords = [], techs = [], maxExisting = 8, maxNew = 5 } = {}) {
  const title = padText(paper.title);
  const abs = padText(paper.abstract);
  const out = new Map();
  const add = (s) => { const k = s.tag.toLowerCase(); if (!out.has(k)) out.set(k, s); };

  // 1. keywords and technologies: use the existing spelling when it is the same term
  const fromTerm = (term, why) => {
    const t = String(term || '').trim();
    if (!t || classifyTag(t)) return;
    const e = index.byKey.get(tagKey(t));
    if (e) add({ tag: e.tag, existing: true, n: e.n, why, strong: true });
    else if (t.length >= 3 && t.length <= 60) add({ tag: t.toLowerCase(), existing: false, n: 0, why, strong: false });
  };
  keywords.forEach((k) => fromTerm(k, 'keyword'));
  techs.forEach((k) => fromTerm(k, 'technology'));

  // 2. existing tags mentioned in the text
  const hits = [];
  for (const e of index.entries) {
    const inTitle = title.includes(e.pad);
    const inAbs = inTitle ? 0 : count(abs, e.pad);
    if (inTitle || inAbs) hits.push({ e, score: (inTitle ? 10 : 0) + Math.min(inAbs, 5) + e.key.split(' ').length });
  }
  hits.sort((a, b) => b.score - a.score || b.e.n - a.e.n);
  for (const { e, score } of hits) add({ tag: e.tag, existing: true, n: e.n, why: score >= 10 ? 'title' : 'abstract', strong: score >= 10 });

  // a term already covered by a longer existing tag ("spatial" inside "spatial transcriptomics") adds nothing
  const all = [...out.values()];
  const keep = all.filter((s) => !all.some((o) => o !== s && o.existing && o.tag.length > s.tag.length && ` ${tagKey(o.tag)} `.includes(` ${tagKey(s.tag)} `) && (s.why === 'title' || s.why === 'abstract')));
  const existing = keep.filter((s) => s.existing).slice(0, maxExisting);
  const fresh = keep.filter((s) => !s.existing).slice(0, maxNew);
  return [...existing, ...fresh];
}

// Map terms onto the lab's existing spellings where they are the same term.
export function toExistingSpelling(terms, index) {
  return [...new Set((terms || []).map((t) => index.byKey.get(tagKey(t))?.tag || t))];
}

// Named technologies and platforms in a paper, as tag-like terms.
export function techTerms(paper, products = []) {
  const p = [{ id: '_', title: paper.title || '', abstract: paper.abstract || '' }];
  const names = [...findPlatforms(p, products).map((x) => x.name), ...findTechnologies(p, products).map((x) => x.name)];
  return [...new Set(names.map((n) => n.split(' (')[0].split(' / ')[0].trim()).filter(Boolean))];
}
