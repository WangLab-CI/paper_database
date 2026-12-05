// Conferences: upcoming meetings the lab follows, ranked by date, with deadlines,
// recurrence, members' plans, and meetings found automatically on organiser pages.
import { sb, state, check, personName } from '../db.js';
import { esc, md, fmtDate, toast, fail, download, qs } from '../util.js';
import { modal, confirmDialog, formData } from '../ui.js';
import {
  TOPICS, TOPIC_LABEL, REGIONS, FORMATS, RECURRENCE, DEFAULT_KEYWORDS, DEADLINES,
  nextEdition, projectEditions, supersededProjections, planSeed, upcomingDeadlines, daysBetween, toIcs,
} from '../conferences-lib.js';

const COLS = 'id,name,series,organiser,start_date,end_date,date_text,date_status,city,country,venue,region,format,topics,focus,url,recurrence,recurrence_note,' +
  'abstract_deadline,abstract_note,poster_deadline,early_registration_deadline,registration_deadline,scholarship_deadline,registration_note,notes,sources,' +
  'origin,review,relevance,discovered_from,external_id,created_by,created_at,updated_at,last_checked_at,check_error';
const PLAN = { interested: ['Interested', '☆'], submitting: ['Submitting abstract', '✎'], attending: ['Attending', '✓'], not_going: ['Not going', '✕'] };
const today = () => new Date().toISOString().slice(0, 10);
const SEED_URL = 'data/conferences.json';

// ------------------------------------------------------------------ formatting
const D = (iso, o) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
export function fmtRange(c) {
  if (!c.start_date) return esc(c.date_text || 'TBC');
  const s = c.start_date, e = c.end_date && c.end_date !== c.start_date ? c.end_date : null;
  let txt;
  if (!e) txt = D(s, { day: 'numeric', month: 'short', year: 'numeric' });
  else if (s.slice(0, 7) === e.slice(0, 7)) txt = `${D(s, { day: 'numeric' })}–${D(e, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  else if (s.slice(0, 4) === e.slice(0, 4)) txt = `${D(s, { day: 'numeric', month: 'short' })}–${D(e, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  else txt = `${D(s, { day: 'numeric', month: 'short', year: 'numeric' })}–${D(e, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  if (c.date_status === 'expected') return `<span title="${esc(c.date_text || 'Expected dates; not yet confirmed by the organiser')}">~${txt}</span>`;
  return txt;
}
const shortDate = (iso) => D(iso, { day: 'numeric', month: 'short', year: 'numeric' });

function deadline(iso, label = '') {
  if (!iso) return '';
  const n = daysBetween(today(), iso);
  const cls = n < 0 ? 'past' : n <= 14 ? 'urgent' : n <= 45 ? 'soon' : '';
  const when = n < 0 ? 'passed' : n === 0 ? 'today' : `in ${n} d`;
  return `<div class="dl ${cls}">${label ? `<span class="muted">${esc(label)}</span> ` : ''}<b>${shortDate(iso)}</b> <span class="dl-n">${when}</span></div>`;
}
const place = (c) => [c.venue, c.city, c.country].filter(Boolean).join(', ');
const regionBadge = (c) => (c.region ? `<span class="pill reg reg-${esc(c.region.toLowerCase().replace(/\s+/g, '-'))}">${esc(c.region)}</span>` : '');
const topicChips = (c) => (c.topics || []).filter((t) => t !== 'other').map((t) => `<span class="tag t-${esc(t)}">${esc(TOPIC_LABEL[t] || t)}</span>`).join(' ');
function recurrenceText(c) {
  if (!c.recurrence || c.recurrence === 'unknown') return '';
  const nx = nextEdition(c);
  return `${esc(c.recurrence)}${nx ? ` · next ${esc(nx.label)}` : ''}`;
}
function halfYear(c) {
  if (!c.start_date) return 'Dates to be announced';
  return `${c.start_date.slice(0, 4)} — ${+c.start_date.slice(5, 7) <= 6 ? 'first' : 'second'} half`;
}

// ------------------------------------------------------------------ data
async function loadAll() {
  const [confs, plans, updates] = await Promise.all([
    sb.from('conferences').select(COLS).order('start_date', { ascending: true, nullsFirst: false }).then(check),
    sb.from('conference_plans').select('*').then(check),
    sb.from('conference_updates').select('*').eq('resolved', false).order('created_at', { ascending: false }).limit(200).then(check),
  ]);
  return { confs, plans, updates };
}

// Roll recurring meetings forward and remove placeholders a real entry replaced.
// Safe to run from several browsers at once: projected rows have a unique external_id.
async function housekeeping(confs) {
  let changed = false;
  const stale = supersededProjections(confs);
  if (stale.length) { check(await sb.from('conferences').delete().in('id', stale)); changed = true; }
  const fresh = projectEditions(confs.filter((c) => !stale.includes(c.id)), today())
    .filter((p) => !confs.some((c) => c.external_id === p.external_id));
  if (fresh.length) {
    check(await sb.from('conferences').upsert(fresh, { onConflict: 'external_id', ignoreDuplicates: true }));
    changed = true;
  }
  return changed;
}

let seedCache = null;
async function loadSeed() {
  if (seedCache) return seedCache;
  try {
    const r = await fetch(SEED_URL, { cache: 'no-cache' });
    seedCache = r.ok ? await r.json() : [];
  } catch { seedCache = []; }
  return seedCache;
}

// ------------------------------------------------------------------ list view
export async function conferencesView(root, { params, isCurrent }) {
  let { confs, plans, updates } = await loadAll();
  try { if (await housekeeping(confs)) ({ confs, plans, updates } = await loadAll()); } catch (e) { console.warn('Conference housekeeping', e); }
  if (isCurrent && !isCurrent()) return;
  const seed = await loadSeed();
  const seedPlan = planSeed(seed, confs);

  const f = { topic: params.topic || '', region: params.region || '', q: (params.q || '').toLowerCase(), past: params.past === '1', mine: params.mine === '1' };
  const plansBy = plans.reduce((m, p) => m.set(p.conference_id, [...(m.get(p.conference_id) || []), p]), new Map());
  const myPlan = (id) => (plansBy.get(id) || []).find((p) => p.user_id === state.user.id);
  const t = today();
  const match = (c) => (!f.topic || (c.topics || []).includes(f.topic))
    && (!f.region || (f.region === 'uk' ? c.region === 'UK' : f.region === 'europe' ? ['UK', 'Europe'].includes(c.region) : !['UK', 'Europe'].includes(c.region)))
    && (!f.q || [c.name, c.series, c.organiser, c.focus, c.city, c.country, c.notes].join(' ').toLowerCase().includes(f.q))
    && (!f.mine || (myPlan(c.id) && myPlan(c.id).status !== 'not_going'));
  const accepted = confs.filter((c) => c.review === 'accepted');
  const upcoming = accepted.filter((c) => f.past || !c.start_date || (c.end_date || c.start_date) >= t).filter(match)
    .sort((a, b) => (a.start_date || '9999').localeCompare(b.start_date || '9999') || a.name.localeCompare(b.name));
  const pastCount = accepted.filter((c) => c.start_date && (c.end_date || c.start_date) < t).length;
  const suggestions = confs.filter((c) => c.review === 'suggested').sort((a, b) => (b.relevance || 0) - (a.relevance || 0));
  const deadlines = upcomingDeadlines(accepted.filter(match), t).slice(0, 12);
  const byId = new Map(confs.map((c) => [c.id, c]));
  const openUpdates = updates.filter((u) => byId.get(u.conference_id)?.review === 'accepted' && u.kind !== 'note');

  const groups = [];
  for (const c of upcoming) {
    const g = halfYear(c);
    if (!groups.length || groups.at(-1)[0] !== g) groups.push([g, []]);
    groups.at(-1)[1].push(c);
  }
  const link = (o) => `#/conferences${qs({ topic: f.topic, region: f.region, q: params.q || '', past: f.past ? '1' : '', mine: f.mine ? '1' : '', ...o })}`;

  root.innerHTML = `
    <div class="page-head"><h1>Conferences</h1>
      <div class="row wrap">
        <button id="ics" title="Calendar file with meetings and deadlines in the current view">Export calendar</button>
        <button id="csv">Export CSV</button>
        <button class="primary" id="add">+ Add meeting</button>
      </div></div>
    <p class="muted small">Meetings on RNA biology, epigenomics, spatial omics and multiplexed imaging, ranked by date. Dates marked ~ are expected,
      not yet confirmed by the organiser. Recurring meetings roll forward automatically after each edition, and the daily job looks for new meetings on
      organiser pages (they appear under <i>Suggested</i>) and for deadline announcements on each meeting's page.</p>

    ${seedPlan.add.length || seedPlan.fill.length ? `<div class="card notice-card">
      <b>Curated list:</b> ${seedPlan.add.length ? `${seedPlan.add.length} meeting${seedPlan.add.length > 1 ? 's' : ''} not yet in the portal` : ''}
      ${seedPlan.add.length && seedPlan.fill.length ? ' · ' : ''}${seedPlan.fill.length ? `${seedPlan.fill.length} with details to fill in (empty fields only)` : ''}
      <button class="small primary" id="seed">Import</button>
      <span class="muted small">From <code>site/data/conferences.json</code> in the portal's repository.</span></div>` : ''}

    <div class="conf-filters card">
      <div class="row wrap">
        <a class="tag ${!f.topic ? 'active' : ''}" href="${link({ topic: '' })}">All topics</a>
        ${TOPICS.filter(([k]) => k !== 'other').map(([k, l]) => `<a class="tag ${f.topic === k ? 'active' : ''}" href="${link({ topic: k })}">${esc(l)}</a>`).join('')}
      </div>
      <div class="row wrap" style="margin-top:8px">
        ${[['', 'Anywhere'], ['uk', 'UK'], ['europe', 'UK & Europe'], ['intl', 'Outside Europe']].map(([k, l]) =>
          `<a class="button small ${f.region === k ? 'primary' : ''}" href="${link({ region: k })}">${l}</a>`).join('')}
        <a class="button small ${f.mine ? 'primary' : ''}" href="${link({ mine: f.mine ? '' : '1' })}">My meetings</a>
        <a class="button small ${f.past ? 'primary' : ''}" href="${link({ past: f.past ? '' : '1' })}">${f.past ? 'Hide' : 'Show'} past (${pastCount})</a>
        <form id="search" class="row" style="margin-left:auto"><input name="q" placeholder="Search meetings…" value="${esc(params.q || '')}"></form>
      </div>
    </div>

    <section class="card">
      <h2>Next deadlines</h2>
      ${deadlines.length ? `<ul class="list deadlines">${deadlines.map((d) => `<li class="row between wrap">
        <span><a href="#/conference/${d.conference.id}">${esc(d.conference.name)}</a> <span class="muted small">· ${esc(d.label)}${d.conference.date_status === 'expected' ? ' · projected' : ''}</span></span>
        ${deadline(d.date)}</li>`).join('')}</ul>` : '<p class="muted">No upcoming deadlines in this view.</p>'}
    </section>

    ${suggestions.length ? `<section class="card" id="suggested">
      <details ${params.suggested ? 'open' : ''}><summary><h2 style="display:inline">Suggested <span class="pill new">${suggestions.length}</span></h2>
        <span class="muted small">found automatically on organiser pages: accept to add to the list, or dismiss (it will not be suggested again)</span></summary>
      <ul class="list">${suggestions.map((c) => `<li data-id="${c.id}" class="row between wrap">
        <div style="flex:1;min-width:260px">${c.url ? `<a target="_blank" rel="noopener" href="${esc(c.url)}">${esc(c.name)} ↗</a>` : esc(c.name)}
          <div class="meta">${c.start_date ? fmtRange(c) : 'dates not found'} · ${esc(c.organiser || '')} ${regionBadge(c)} ${topicChips(c)}</div>
          <div class="meta">${esc(c.notes || '')}</div></div>
        <div class="row"><button class="small primary s-accept">Accept…</button><button class="small ghost s-dismiss">Dismiss</button></div></li>`).join('')}</ul>
      </details></section>` : ''}

    ${openUpdates.length ? `<section class="card" id="updates"><h2>Changes found on meeting pages <span class="pill new">${openUpdates.length}</span></h2>
      <p class="muted small">From the daily job. Possible deadlines and announcements can be applied with one click; nothing is changed until you do.</p>
      ${updateList(openUpdates, byId, true)}</section>` : ''}

    ${groups.length ? groups.map(([g, rows]) => `<section class="card conf-group">
      <h2>${esc(g)}</h2>
      <div class="table-wrap"><table class="conf-table">
        <thead><tr><th>Dates</th><th>Meeting</th><th>Location</th><th>Focus</th><th>Talk abstract</th><th>Poster / registration</th><th>Lab</th></tr></thead>
        <tbody>${rows.map((c) => row(c, plansBy.get(c.id) || [])).join('')}</tbody></table></div></section>`).join('')
      : '<div class="card muted">No meetings in this view.</div>'}

    <section class="card">
      <details id="discovery"><summary><h2 style="display:inline">Automatic discovery</h2>
        <span class="muted small">organiser pages the daily job reads, and the words that make a meeting relevant</span></summary>
        <div id="sources"><div class="loading">Loading…</div></div></details>
    </section>`;

  root.querySelector('#add').onclick = () => conferenceModal(null, () => conferencesView(root, { params }));
  root.querySelector('#search').onsubmit = (e) => { e.preventDefault(); location.hash = link({ q: e.target.q.value.trim() }); };
  root.querySelector('#ics').onclick = () => download('conferences.ics', toIcs(upcoming), 'text/calendar');
  root.querySelector('#csv').onclick = () => download('conferences.csv', toCsv(upcoming), 'text/csv');
  root.querySelector('#seed')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      if (seedPlan.add.length) check(await sb.from('conferences').upsert(seedPlan.add, { onConflict: 'external_id', ignoreDuplicates: true }));
      for (const x of seedPlan.fill) check(await sb.from('conferences').update(x.patch).eq('id', x.id));
      toast(`Imported ${seedPlan.add.length}, updated ${seedPlan.fill.length}`, 'ok');
      conferencesView(root, { params });
    } catch (err) { fail(err, 'Import'); e.target.disabled = false; }
  });
  root.querySelectorAll('#suggested li[data-id]').forEach((li) => {
    const c = byId.get(li.dataset.id);
    li.querySelector('.s-accept').onclick = () => conferenceModal({ ...c, review: 'accepted' }, () => conferencesView(root, { params: { ...params, suggested: '1' } }), { accepting: true });
    li.querySelector('.s-dismiss').onclick = async () => {
      try { check(await sb.from('conferences').update({ review: 'dismissed' }).eq('id', c.id)); li.remove(); } catch (err) { fail(err); }
    };
  });
  bindUpdates(root.querySelector('#updates'), openUpdates, byId, () => conferencesView(root, { params }));
  root.querySelectorAll('.conf-table tr[data-id]').forEach((tr) => {
    tr.querySelector('.plan-btn')?.addEventListener('click', (e) => { e.stopPropagation(); planMenu(e.target, byId.get(tr.dataset.id), myPlan(tr.dataset.id), () => conferencesView(root, { params })); });
  });
  root.querySelector('#discovery').addEventListener('toggle', (e) => { if (e.target.open) sourcesPanel(root.querySelector('#sources')); }, { once: true });
}

function row(c, plans) {
  const regs = [
    c.poster_deadline ? deadline(c.poster_deadline, 'Poster') : '',
    c.scholarship_deadline ? deadline(c.scholarship_deadline, 'Scholarship') : '',
    c.early_registration_deadline ? deadline(c.early_registration_deadline, 'Early reg') : '',
    c.registration_deadline ? deadline(c.registration_deadline, 'Registration') : '',
  ].join('');
  const mine = plans.find((p) => p.user_id === state.user.id);
  return `<tr data-id="${c.id}" class="${c.origin === 'projected' ? 'projected' : ''} ${c.start_date && (c.end_date || c.start_date) < today() ? 'is-past' : ''}">
    <td class="nowrap">${fmtRange(c)}${c.date_status === 'expected' ? `<div class="meta">${c.origin === 'projected' ? 'projected' : 'expected'}</div>` : ''}</td>
    <td><a href="#/conference/${c.id}"><b>${esc(c.name)}</b></a>
      <div class="meta">${esc(c.organiser || '')}${c.url ? ` · <a target="_blank" rel="noopener" href="${esc(c.url)}">site ↗</a>` : ''}</div>
      ${recurrenceText(c) ? `<div class="meta">↻ ${recurrenceText(c)}</div>` : ''}</td>
    <td>${esc([c.city, c.country].filter(Boolean).join(', ') || '—')}<div>${regionBadge(c)} ${c.format && c.format !== 'in-person' ? `<span class="pill rep">${esc(c.format)}</span>` : ''}</div></td>
    <td><div class="small">${esc(c.focus || '')}</div><div>${topicChips(c)}</div></td>
    <td>${deadline(c.abstract_deadline)}${c.abstract_note ? `<div class="meta clamp">${esc(c.abstract_note)}</div>` : ''}</td>
    <td>${regs}${c.registration_note ? `<div class="meta clamp">${esc(c.registration_note)}</div>` : ''}</td>
    <td class="plans">${plans.filter((p) => p.status !== 'not_going').map((p) => `<span class="plan p-${p.status}" title="${esc(personName(p.user_id))}: ${PLAN[p.status][0]}">${PLAN[p.status][1]} ${esc(initials(personName(p.user_id)))}</span>`).join(' ')}
      <button class="small ghost plan-btn" title="Set your plan">${mine ? PLAN[mine.status][1] : '+ plan'}</button></td>
  </tr>`;
}
const initials = (n) => String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase();

function planMenu(anchor, c, mine, reload) {
  const m = modal(`Your plan: ${c.name}`, `<form>
    <div class="row wrap">${Object.entries(PLAN).map(([k, [l, i]]) => `<label class="radio"><input type="radio" name="status" value="${k}" ${mine?.status === k ? 'checked' : ''}> ${i} ${l}</label>`).join('')}</div>
    <label>Note <small class="muted">visible to the lab</small><input name="note" value="${esc(mine?.note || '')}" placeholder="e.g. submitting the spatial FISH abstract"></label>
    <div class="row end">${mine ? '<button type="button" class="ghost" id="clear">Remove</button>' : ''}<button class="primary">Save</button></div></form>`);
  const form = m.el.querySelector('form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(form);
    const status = form.querySelector('input[name=status]:checked')?.value;
    if (!status) return toast('Choose one option');
    try {
      check(await sb.from('conference_plans').upsert({ conference_id: c.id, user_id: state.user.id, status, note: d.note.trim() }, { onConflict: 'conference_id,user_id' }));
      m.close(); reload();
    } catch (err) { fail(err); }
  };
  m.el.querySelector('#clear')?.addEventListener('click', async () => {
    try { check(await sb.from('conference_plans').delete().eq('conference_id', c.id).eq('user_id', state.user.id)); m.close(); reload(); } catch (err) { fail(err); }
  });
}

// ------------------------------------------------------------------ updates (page changes, deadlines, announcements)
const FIELD_LABEL = Object.fromEntries(DEADLINES);
function updateList(list, byId, showConf = false) {
  if (!list.length) return '<p class="muted">Nothing yet.</p>';
  return `<ul class="list events">${list.map((u, i) => {
    const c = byId.get(u.conference_id), pl = u.payload || {};
    let body = '', action = '';
    if (u.kind === 'deadline') {
      body = `<div class="small">${esc(FIELD_LABEL[pl.field] || pl.field)}: <b>${shortDate(pl.date)}</b>${c?.[pl.field] ? ` (currently ${shortDate(c[pl.field])})` : ' (currently empty)'}</div>
        <div class="small muted">“${esc(pl.line || '')}”</div>`;
      action = '<button class="small primary u-apply">Apply</button>';
    } else if (u.kind === 'announcement') {
      body = `<div class="small">Found: ${u.url ? `<a target="_blank" rel="noopener" href="${esc(u.url)}">${esc(pl.title || u.title)}</a>` : esc(pl.title || u.title)}
        · ${pl.start ? fmtRange({ start_date: pl.start, end_date: pl.end }) : ''}${pl.location ? ` · ${esc(pl.location)}` : ''}</div>`;
      action = '<button class="small primary u-apply">Use these dates</button>';
    } else if (u.kind === 'page_change' && pl.added?.length) {
      body = `<details><summary class="small">What appeared on the page (${pl.added_count})</summary>
        <ul class="small">${pl.added.map((a) => `<li><ins>${esc(a)}</ins></li>`).join('')}</ul></details>`;
    } else if (u.kind === 'note') {
      body = `${pl.body ? `<div class="md small">${md(pl.body)}</div>` : ''}<div class="meta">${esc(personName(u.created_by))}</div>`;
    }
    return `<li data-u="${i}"><div class="row between wrap"><div style="flex:1;min-width:240px">
      <span class="kind k-${u.kind}">${{ page_change: 'Page change', deadline: 'Deadline', announcement: 'Announcement', note: 'Note' }[u.kind]}</span>
      ${showConf && c ? `<a href="#/conference/${c.id}"><b>${esc(c.name)}</b></a> · ` : ''}${u.kind === 'note' ? `<b>${esc(u.title)}</b>` : esc(u.kind === 'deadline' || u.kind === 'announcement' ? '' : u.title)}
      <span class="meta">${fmtDate(u.created_at)}</span>${body}</div>
      <div class="row">${action}${u.kind === 'note' ? (u.created_by === state.user.id ? '<button class="small ghost u-del">delete</button>' : '') : '<button class="small ghost u-dismiss">Dismiss</button>'}</div></div></li>`;
  }).join('')}</ul>`;
}

function bindUpdates(root, list, byId, reload) {
  root?.querySelectorAll('li[data-u]').forEach((li) => {
    const u = list[+li.dataset.u], pl = u.payload || {};
    const resolve = async () => check(await sb.from('conference_updates').update({ resolved: true }).eq('id', u.id));
    li.querySelector('.u-apply')?.addEventListener('click', async () => {
      try {
        const patch = u.kind === 'deadline' ? { [pl.field]: pl.date }
          : { start_date: pl.start, end_date: pl.end || null, date_status: 'confirmed', date_text: null, url: u.url || byId.get(u.conference_id)?.url, origin: 'manual' };
        check(await sb.from('conferences').update(patch).eq('id', u.conference_id));
        await resolve(); toast('Applied', 'ok'); reload();
      } catch (err) { fail(err); }
    });
    li.querySelector('.u-dismiss')?.addEventListener('click', async () => { try { await resolve(); li.remove(); } catch (err) { fail(err); } });
    li.querySelector('.u-del')?.addEventListener('click', async () => {
      try { check(await sb.from('conference_updates').delete().eq('id', u.id)); li.remove(); } catch (err) { fail(err); }
    });
  });
}

// ------------------------------------------------------------------ detail
export async function conferenceView(root, { id }) {
  const [c, plans, updates] = await Promise.all([
    sb.from('conferences').select(COLS).eq('id', id).maybeSingle().then(check),
    sb.from('conference_plans').select('*').eq('conference_id', id).then(check),
    sb.from('conference_updates').select('*').eq('conference_id', id).order('created_at', { ascending: false }).limit(100).then(check),
  ]);
  if (!c) { root.innerHTML = '<div class="card">Not found. <a href="#/conferences">Back</a></div>'; return; }
  const mine = plans.find((p) => p.user_id === state.user.id);
  const canDelete = state.profile.role === 'admin' || c.created_by === state.user.id || ['discovered', 'projected'].includes(c.origin);
  const byId = new Map([[c.id, c]]);
  const nx = nextEdition(c);
  const reload = () => conferenceView(root, { id });

  root.innerHTML = `
    <div class="crumbs"><a href="#/conferences">Conferences</a> /</div>
    <div class="card">
      <div class="row between wrap"><div><h1 style="margin:0">${esc(c.name)}</h1>
        <div class="meta">${esc(c.organiser || '')}${c.series && c.series !== c.name ? ` · series: ${esc(c.series)}` : ''}</div></div>
        <div class="row"><button id="plan">${mine ? `${PLAN[mine.status][1]} ${PLAN[mine.status][0]}` : 'Set my plan'}</button>
          <button id="ics">Add to calendar</button><button id="edit">Edit</button>${canDelete ? '<button class="ghost danger" id="del">Delete</button>' : ''}</div></div>
      ${c.review === 'suggested' ? '<p class="notice">Suggested automatically; not yet accepted into the list. Use <b>Edit</b> to check the details and accept it.</p>' : ''}
      ${c.origin === 'projected' ? '<p class="notice">Projected from the previous edition. Dates, deadlines and venue are estimates until the organiser announces them.</p>' : ''}
      <div class="conf-facts">
        <div><span class="muted">Dates</span><b>${fmtRange(c)}</b>${c.date_text && c.start_date ? `<div class="meta">${esc(c.date_text)}</div>` : ''}</div>
        <div><span class="muted">Where</span><b>${esc(place(c) || '—')}</b> ${regionBadge(c)} ${c.format ? `<span class="pill rep">${esc(c.format)}</span>` : ''}</div>
        <div><span class="muted">Recurrence</span><b>${esc(c.recurrence || '—')}</b>${c.recurrence_note ? `<div class="meta">${esc(c.recurrence_note)}</div>` : ''}${nx ? `<div class="meta">next expected ${esc(nx.label)}</div>` : ''}</div>
        <div><span class="muted">Focus</span>${esc(c.focus || '—')}<div>${topicChips(c)}</div></div>
      </div>
      <div class="links" style="margin-top:8px">${c.url ? `<a target="_blank" rel="noopener" href="${esc(c.url)}">Meeting page ↗</a>` : ''}
        ${(c.sources || []).filter((s) => s !== c.url).map((s, i) => `<a target="_blank" rel="noopener" href="${esc(s)}">source ${i + 1} ↗</a>`).join(' ')}</div>
    </div>
    <div class="grid-2">
      <section class="card"><h2>Deadlines</h2>
        <table class="kv">${DEADLINES.map(([f, l]) => `<tr><th>${l}</th><td>${c[f] ? deadline(c[f]) : '<span class="muted">—</span>'}</td></tr>`).join('')}</table>
        ${c.abstract_note ? `<p class="small"><b>Abstracts:</b> ${esc(c.abstract_note)}</p>` : ''}
        ${c.registration_note ? `<p class="small"><b>Registration:</b> ${esc(c.registration_note)}</p>` : ''}
      </section>
      <section class="card"><h2>Who in the lab</h2>
        ${plans.length ? `<ul class="list">${plans.map((p) => `<li><span class="plan p-${p.status}">${PLAN[p.status][1]} ${PLAN[p.status][0]}</span> ${esc(personName(p.user_id))}
          ${p.note ? `<div class="meta">${esc(p.note)}</div>` : ''}</li>`).join('')}</ul>` : '<p class="muted">Nobody has set a plan yet.</p>'}
        ${c.notes ? `<h2>Notes</h2><div class="md">${md(c.notes)}</div>` : ''}
      </section>
    </div>
    <section class="card">
      <div class="row between"><h2>Updates & notes</h2><button class="small" id="note">+ Add note</button></div>
      <p class="muted small">The daily job reads the meeting page${c.last_checked_at ? ` (last ${fmtDate(c.last_checked_at)})` : ''}${c.check_error ? ` — <span class="error">last check failed: ${esc(c.check_error)}</span>` : ''}
        and lists new text, possible deadlines and announcements here.</p>
      <div id="upd">${updateList(updates, byId)}</div>
    </section>`;

  root.querySelector('#plan').onclick = (e) => planMenu(e.target, c, mine, reload);
  root.querySelector('#ics').onclick = () => download(`${c.name.replace(/[^\w]+/g, '_').slice(0, 60)}.ics`, toIcs([c]), 'text/calendar');
  root.querySelector('#edit').onclick = () => conferenceModal(c, reload);
  root.querySelector('#del')?.addEventListener('click', async () => {
    const msg = c.origin === 'discovered' || c.origin === 'projected' ? `Delete ${c.name}? It may be suggested or projected again; use Edit → Dismiss to hide it for good.` : `Delete ${c.name}?`;
    if (!(await confirmDialog(msg))) return;
    try { check(await sb.from('conferences').delete().eq('id', id)); location.hash = '#/conferences'; } catch (err) { fail(err); }
  });
  root.querySelector('#note').onclick = () => {
    const m = modal(`Note on ${c.name}`, `<form>
      <label>Title<input name="title" required placeholder="e.g. Talk slots mostly invited; poster deadline is the realistic target"></label>
      <label>Details<textarea name="body" rows="5" placeholder="Markdown supported"></textarea></label>
      <div class="row end"><button class="primary">Save</button></div></form>`);
    m.el.querySelector('form').onsubmit = async (ev) => {
      ev.preventDefault();
      const d = formData(ev.target);
      try {
        check(await sb.from('conference_updates').insert({ conference_id: id, kind: 'note', title: d.title.trim(), external_id: `note:${crypto.randomUUID()}`, payload: { body: d.body } }));
        m.close(); reload();
      } catch (err) { fail(err); }
    };
  };
  bindUpdates(root.querySelector('#upd'), updates, byId, reload);
}

// ------------------------------------------------------------------ add / edit
const TEXT = (k, l, ph = '', type = 'text') => (c) => `<label>${l}<input name="${k}" type="${type}" value="${esc(c?.[k] ?? '')}" placeholder="${esc(ph)}"></label>`;
function conferenceModal(c, done, { accepting = false } = {}) {
  const sel = (k, opts, label) => `<label>${label}<select name="${k}"><option value="">—</option>${opts.map((o) => `<option ${c?.[k] === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
  const m = modal(accepting ? 'Accept suggested meeting' : c ? `Edit ${c.name}` : 'Add meeting', `<form class="conf-form">
    ${TEXT('name', 'Name', 'e.g. RNA 2027 – 32nd Annual Meeting of the RNA Society')(c)}
    <div class="grid-2">${TEXT('url', 'Meeting page <small class="muted">watched by the daily job</small>', 'https://…', 'url')(c)}
      ${TEXT('series', 'Series <small class="muted">recurring name without the year</small>', 'e.g. RNA Society Annual Meeting')(c)}</div>
    <div class="grid-3">${TEXT('start_date', 'Start', '', 'date')(c)}${TEXT('end_date', 'End', '', 'date')(c)}
      ${sel('date_status', ['confirmed', 'expected'], 'Dates are')}</div>
    ${TEXT('date_text', 'Date note <small class="muted">when exact dates are unknown</small>', 'e.g. late Jan 2028')(c)}
    <div class="grid-3">${TEXT('organiser', 'Organiser')(c)}${TEXT('city', 'City')(c)}${TEXT('country', 'Country')(c)}</div>
    <div class="grid-3">${TEXT('venue', 'Venue')(c)}${sel('region', REGIONS, 'Region')}${sel('format', FORMATS, 'Format')}</div>
    ${TEXT('focus', 'Focus', 'one line')(c)}
    <fieldset><legend class="small">Topics</legend><div class="row wrap">${TOPICS.map(([k, l]) => `<label class="radio"><input type="checkbox" name="topic" value="${k}" ${(c?.topics || []).includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}</div></fieldset>
    <div class="grid-2">${sel('recurrence', RECURRENCE, 'Recurrence')}${TEXT('recurrence_note', 'Recurrence note', 'e.g. biennial, odd years')(c)}</div>
    <div class="grid-3">${DEADLINES.map(([k, l]) => TEXT(k, l, '', 'date')(c)).join('')}</div>
    ${TEXT('abstract_note', 'Abstract note', 'e.g. not yet posted; 2025 edition closed ~10 weeks before')(c)}
    ${TEXT('registration_note', 'Registration note')(c)}
    <label>Notes<textarea name="notes" rows="3" placeholder="Markdown">${esc(c?.notes || '')}</textarea></label>
    <div class="row between">${accepting ? '<button type="button" class="ghost" id="dismiss">Dismiss suggestion</button>' : '<span></span>'}
      <button class="primary">${accepting ? 'Accept' : 'Save'}</button></div></form>`, { wide: true });
  const form = m.el.querySelector('form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(form);
    const row = {};
    for (const k of ['name', 'url', 'series', 'start_date', 'end_date', 'date_text', 'organiser', 'city', 'country', 'venue', 'region', 'format', 'focus',
      'recurrence', 'recurrence_note', 'abstract_note', 'registration_note', ...DEADLINES.map(([k2]) => k2)]) row[k] = String(d[k] ?? '').trim() || null;
    row.date_status = d.date_status || 'confirmed';
    row.notes = d.notes || '';
    row.topics = [...form.querySelectorAll('input[name=topic]:checked')].map((x) => x.value);
    if (!row.name) return toast('A name is needed');
    if (row.start_date && row.end_date && row.end_date < row.start_date) return toast('The end date is before the start date');
    if (accepting || c?.review === 'suggested') row.review = 'accepted';
    if (c?.origin === 'projected' && row.date_status === 'confirmed') row.origin = 'manual';
    if (c && c.url !== row.url) Object.assign(row, { page_hash: null, page_text: null, check_error: null });
    if (row.url && !(c?.sources || []).includes(row.url) && !c) row.sources = [row.url];
    try {
      const saved = c?.id ? check(await sb.from('conferences').update(row).eq('id', c.id).select('id').single())
        : check(await sb.from('conferences').insert({ ...row, origin: 'manual' }).select('id').single());
      m.close();
      if (!c) location.hash = `#/conference/${saved.id}`; else done?.();
    } catch (err) { fail(err, 'Save'); }
  };
  m.el.querySelector('#dismiss')?.addEventListener('click', async () => {
    try { check(await sb.from('conferences').update({ review: 'dismissed' }).eq('id', c.id)); m.close(); done?.(); } catch (err) { fail(err); }
  });
}

// ------------------------------------------------------------------ discovery sources and keywords
async function sourcesPanel(box) {
  const [sources, setting] = await Promise.all([
    sb.from('conference_sources').select('*').order('name').then(check),
    sb.from('portal_settings').select('value').eq('key', 'conference_keywords').maybeSingle().then(check),
  ]);
  const kw = setting?.value || DEFAULT_KEYWORDS;
  box.innerHTML = `
    <p class="muted small">Each day the job (<code>.github/workflows/track-conferences.yml</code>) reads these pages, keeps meetings whose title matches the
      keywords below and that start in the next ~2.5 years, and adds the ones not already listed or dismissed under <i>Suggested</i>.
      Pages that list meetings as schema.org events or iCalendar feeds give the most reliable dates.</p>
    <table class="conf-table small"><thead><tr><th>Source</th><th>Region</th><th>Last check</th><th>Relevant / new</th><th></th></tr></thead><tbody>
      ${sources.map((s) => `<tr data-id="${s.id}"><td><a target="_blank" rel="noopener" href="${esc(s.url)}">${esc(s.name)} ↗</a> ${s.kind === 'ical' ? '<span class="pill rep">iCal</span>' : ''}
        ${s.enabled ? '' : '<span class="pill rep">off</span>'}${s.check_error ? `<div class="error small">${esc(s.check_error)}</div>` : ''}</td>
        <td>${esc(s.region || '—')}</td><td>${s.last_checked_at ? fmtDate(s.last_checked_at) : '<span class="muted">not yet</span>'}</td>
        <td>${s.last_found ?? '—'} / ${s.last_added ?? '—'}</td>
        <td class="nowrap"><button class="small ghost s-toggle">${s.enabled ? 'Turn off' : 'Turn on'}</button>
          ${state.profile.role === 'admin' || s.created_by === state.user.id ? '<button class="small ghost danger s-del">Remove</button>' : ''}</td></tr>`).join('')}
    </tbody></table>
    <form id="src-add" class="grid-3" style="margin-top:8px">
      <input name="name" required placeholder="Name, e.g. Crick events">
      <input name="url" type="url" required placeholder="https://… listing page or .ics feed">
      <div class="row"><select name="region"><option value="">region…</option>${REGIONS.map((r) => `<option>${r}</option>`).join('')}</select>
        <select name="kind"><option value="listing">web page</option><option value="ical">iCal feed</option></select><button class="primary">Add</button></div>
    </form>
    <h3>Keywords per topic</h3>
    <p class="muted small">A meeting is kept if its title contains a word for RNA, epigenomics, spatial omics, single-cell or imaging, or words from two
      other topics (e.g. "cancer" + "genomics"). <code>*</code> matches any ending, e.g. <code>epigenetic*</code>. One topic per line: <code>topic: word, word</code>.</p>
    <form id="kw"><textarea name="kw" rows="9" class="mono small">${esc(Object.entries(kw).map(([t, l]) => `${t}: ${l.join(', ')}`).join('\n'))}</textarea>
      <div class="row end"><button type="button" class="ghost" id="kw-reset">Reset to defaults</button><button class="primary">Save keywords</button></div></form>`;
  const reload = () => sourcesPanel(box);
  box.querySelectorAll('tr[data-id]').forEach((tr) => {
    const s = sources.find((x) => x.id === tr.dataset.id);
    tr.querySelector('.s-toggle').onclick = async () => { try { check(await sb.from('conference_sources').update({ enabled: !s.enabled }).eq('id', s.id)); reload(); } catch (err) { fail(err); } };
    tr.querySelector('.s-del')?.addEventListener('click', async () => {
      if (!(await confirmDialog(`Stop reading ${s.name}?`))) return;
      try { check(await sb.from('conference_sources').delete().eq('id', s.id)); reload(); } catch (err) { fail(err); }
    });
  });
  box.querySelector('#src-add').onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    try { check(await sb.from('conference_sources').insert({ name: d.name.trim(), url: d.url.trim(), region: d.region || null, kind: d.kind })); reload(); }
    catch (err) { fail(err, 'Add source'); }
  };
  const saveKw = async (value) => {
    try {
      check(await sb.from('portal_settings').upsert({ key: 'conference_keywords', value, updated_by: state.user.id }, { onConflict: 'key' }));
      toast('Keywords saved', 'ok'); reload();
    } catch (err) { fail(err); }
  };
  box.querySelector('#kw').onsubmit = (e) => {
    e.preventDefault();
    const value = {};
    for (const line of e.target.kw.value.split('\n')) {
      const m = line.match(/^\s*([\w-]+)\s*:\s*(.*)$/);
      if (!m) continue;
      const words = m[2].split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
      if (words.length) value[m[1].toLowerCase()] = words;
    }
    if (!Object.keys(value).length) return toast('No keywords found; use "topic: word, word"');
    saveKw(value);
  };
  box.querySelector('#kw-reset').onclick = () => saveKw(DEFAULT_KEYWORDS);
}

// ------------------------------------------------------------------ export
function toCsv(rows) {
  const cols = ['name', 'start_date', 'end_date', 'date_status', 'date_text', 'organiser', 'city', 'country', 'region', 'format', 'focus', 'topics', 'recurrence',
    'abstract_deadline', 'abstract_note', 'poster_deadline', 'scholarship_deadline', 'early_registration_deadline', 'registration_deadline', 'registration_note', 'url'];
  const cell = (v) => { const s = Array.isArray(v) ? v.join('; ') : String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(','), ...rows.map((r) => cols.map((k) => cell(r[k])).join(','))].join('\n');
}

// ------------------------------------------------------------------ home page widget
export async function upcomingConferenceDeadlines(n = 6) {
  const rows = check(await sb.from('conferences').select(COLS).eq('review', 'accepted'));
  return upcomingDeadlines(rows, today()).slice(0, n);
}
export { deadline as deadlineHtml };
