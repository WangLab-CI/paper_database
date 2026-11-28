// Admin-only access log: who signed in or visited, when, from where, on what.
// Rows come from public.access_log (written by every signed-in visit; IP,
// country and browser are taken by the database from the request) and from
// Supabase's own sign-in records (auth schema, via admin-only functions).
import { sb, state, check, fetchAll } from '../db.js';
import { esc, fail, toast, fmtDateTime, download, debounce } from '../util.js';
import { confirmDialog } from '../ui.js';
import { parseUA, isPublicIp, locationText, summarise, toCsv } from '../access.js';

const EVENTS = { sign_in: 'Sign-in', visit: 'Visit', sign_out: 'Sign-out' };
const SITES = { portal: 'Portal', todo: 'To-do' };
const ROLE = (r) => (r === 'pending' ? '<span class="badge no-access" title="Signed in but not on the allowlist: saw no data">no access</span>'
  : r === 'admin' ? '<span class="badge">admin</span>' : '');
const nameFor = (r) => {
  const p = r.user_id && state.profiles.get(r.user_id);
  return p?.full_name || (r.email ? r.email.split('@')[0] : 'deleted account');
};
const MAX_ROWS = 500;

export async function accessView(root, { params }) {
  if (state.profile.role !== 'admin') {
    root.innerHTML = '<div class="card"><h1>Access log</h1><p>Only lab admins can see the access log.</p></div>';
    return;
  }
  const days = [1, 7, 30, 90, 365].includes(Number(params.days)) ? Number(params.days) : 30;
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const [rows, audit, sessions] = await Promise.all([
    fetchAll('access_log', 'id,user_id,email,role,site,event,ip,country,user_agent,geo,created_at',
      (q) => q.gte('created_at', since).order('created_at', { ascending: false })),
    sb.rpc('admin_auth_audit', { since }),
    sb.rpc('admin_auth_sessions'),
  ]);

  const f = { who: params.who || '', site: '', event: '', q: '' };
  root.innerHTML = `
    <div class="page-head">
      <h1>Access log</h1>
      <div class="row wrap">
        <select id="days" aria-label="Period">
          ${[[1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last 12 months']]
            .map(([d, l]) => `<option value="${d}" ${d === days ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <button id="csv">Export CSV</button>
      </div>
    </div>
    <p class="muted small">Every sign-in, sign-out and visit (first page load per browser tab) to the portal and the to-do site.
      Person, time, IP address, country and browser are recorded by the database from the session and the request, not supplied by the web page,
      and entries cannot be edited or deleted. Entries older than 12 months are removed automatically. Members are told about this on the sign-in page.</p>
    <section class="card">
      <div class="row between wrap"><h2>People</h2><span id="geo-box"></span></div>
      <div class="tbl-wrap"><table class="tbl" id="people"></table></div>
    </section>
    <section class="card">
      <div class="row between wrap"><h2>Events</h2>
        <div class="row wrap filters-inline">
          <select id="f-who" aria-label="Person"><option value="">Everyone</option></select>
          <select id="f-site" aria-label="Site"><option value="">Both sites</option>${Object.entries(SITES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
          <select id="f-event" aria-label="Event"><option value="">All events</option>${Object.entries(EVENTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
          <input id="f-q" type="search" placeholder="IP, place, browser…" aria-label="Search">
        </div></div>
      <div class="tbl-wrap"><table class="tbl" id="events"></table></div>
      <p class="muted small" id="events-note"></p>
    </section>
    <section class="card">
      <h2>Supabase sign-in records</h2>
      <p class="muted small">Kept by Supabase’s sign-in service, independently of the website, so they also show sign-ins that did not
        open a page (for example, direct use of the API with a member’s account).</p>
      <div id="auth-records"></div>
    </section>`;

  // ---- people
  const people = summarise(rows);
  const whoSel = root.querySelector('#f-who');
  whoSel.innerHTML += people.map((p) => `<option value="${esc(p.key)}">${esc(nameFor(p.last))}${p.email ? ` (${esc(p.email)})` : ''}</option>`).join('');
  whoSel.value = people.some((p) => p.key === f.who) ? f.who : '';
  f.who = whoSel.value;

  const renderPeople = () => {
    root.querySelector('#people').innerHTML = people.length ? `
      <thead><tr><th>Person</th><th>Last seen</th><th>Sign-ins</th><th>Visits</th><th>IP addresses</th><th>Last location</th><th>Last device</th></tr></thead>
      <tbody>${people.map((p) => `<tr class="${p.role === 'pending' ? 'row-warn' : ''}">
        <td><a href="#" data-who="${esc(p.key)}">${esc(nameFor(p.last))}</a> ${ROLE(p.role)}<div class="muted small">${esc(p.email || '')}</div></td>
        <td>${fmtDateTime(p.last.created_at)}<div class="muted small">${SITES[p.last.site] || ''} · ${EVENTS[p.last.event] || ''}</div></td>
        <td>${p.signIns}</td><td>${p.visits}</td>
        <td>${p.ips.size}<div class="muted small">${esc(p.last.ip || '')}</div></td>
        <td>${esc(locationText(p.last)) || '<span class="muted">—</span>'}${p.last.geo?.org ? `<div class="muted small">${esc(p.last.geo.org)}</div>` : ''}</td>
        <td>${esc(parseUA(p.last.user_agent)) || '<span class="muted">—</span>'}</td></tr>`).join('')}</tbody>`
      : '<tbody><tr><td class="muted">No activity in this period.</td></tr></tbody>';
    root.querySelectorAll('[data-who]').forEach((a) => (a.onclick = (e) => {
      e.preventDefault();
      whoSel.value = a.dataset.who; f.who = a.dataset.who; renderEvents();
      root.querySelector('#events').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
  };

  // ---- events
  const filtered = () => rows.filter((r) => (!f.who || (r.email || r.user_id || 'unknown') === f.who)
    && (!f.site || r.site === f.site) && (!f.event || r.event === f.event)
    && (!f.q || [r.ip, locationText(r), r.geo?.org, parseUA(r.user_agent), r.email].join(' ').toLowerCase().includes(f.q.toLowerCase())));
  const renderEvents = () => {
    const list = filtered();
    root.querySelector('#events').innerHTML = `
      <thead><tr><th>Time</th><th>Person</th><th>Site</th><th>Event</th><th>IP address</th><th>Location</th><th>Device</th></tr></thead>
      <tbody>${list.slice(0, MAX_ROWS).map((r) => `<tr class="${r.role === 'pending' ? 'row-warn' : ''}">
        <td class="nowrap">${fmtDateTime(r.created_at)}</td>
        <td>${esc(nameFor(r))} ${ROLE(r.role)}</td>
        <td>${SITES[r.site] || esc(r.site)}</td>
        <td>${EVENTS[r.event] || esc(r.event)}</td>
        <td><code>${esc(r.ip || '—')}</code></td>
        <td>${esc(locationText(r))}${r.geo?.org ? ` <span class="muted small">· ${esc(r.geo.org)}</span>` : ''}</td>
        <td title="${esc(r.user_agent || '')}">${esc(parseUA(r.user_agent))}</td></tr>`).join('')
        || '<tr><td colspan="7" class="muted">No matching events.</td></tr>'}</tbody>`;
    root.querySelector('#events-note').textContent = list.length > MAX_ROWS
      ? `Showing the newest ${MAX_ROWS} of ${list.length} matching events. Export CSV for all of them.` : `${list.length} events.`;
  };

  // ---- opt-in location lookup (sends IP addresses to a third-party service)
  const renderGeo = () => {
    const todo = [...new Set(rows.filter((r) => !r.geo && isPublicIp(r.ip)).map((r) => r.ip))];
    const box = root.querySelector('#geo-box');
    box.innerHTML = todo.length ? `<button class="small" id="geo">Look up approximate locations (${todo.length} address${todo.length > 1 ? 'es' : ''})</button>` : '';
    const b = box.querySelector('#geo');
    if (b) b.onclick = () => lookUp(todo.slice(0, 50), b);
  };
  const lookUp = async (ips, btn) => {
    if (!(await confirmDialog(`This sends ${ips.length} IP address${ips.length > 1 ? 'es' : ''} to the public geolocation service ipapi.co `
      + '(fallback: ipwho.is) to estimate city, region and network operator. Locations from IP addresses are approximate '
      + '(often only the city of the internet provider). Continue?'))) return;
    btn.disabled = true;
    let found = 0;
    for (const ip of ips) {
      btn.textContent = `Looking up ${found + 1}/${ips.length}…`;
      const geo = await geolocate(ip);
      if (!geo) continue;
      try {
        check(await sb.from('access_log').update({ geo }).eq('ip', ip));
        rows.filter((r) => r.ip === ip).forEach((r) => (r.geo = geo));
        found++;
      } catch (e) { fail(e, 'Location not saved'); break; }
    }
    toast(`Located ${found} of ${ips.length} addresses`, found ? 'ok' : 'error');
    people.splice(0, people.length, ...summarise(rows));
    renderPeople(); renderEvents(); renderGeo();
  };

  // ---- Supabase auth records
  const recs = root.querySelector('#auth-records');
  const auditRows = audit.error ? null : audit.data || [];
  const sessRows = sessions.error ? null : sessions.data || [];
  recs.innerHTML = `
    <h3>Sign-in events (${days === 1 ? 'last 24 hours' : `last ${days} days`})</h3>
    ${auditRows === null ? `<p class="notice small">Not available: ${esc(audit.error.message)}. Re-run <code>supabase/schema.sql</code> to install the admin functions.</p>`
      : auditRows.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Time</th><th>Account</th><th>Action</th><th>Method</th><th>IP address</th></tr></thead><tbody>
        ${auditRows.map((a) => `<tr><td class="nowrap">${fmtDateTime(a.created_at)}</td><td>${esc(a.email || '')}</td><td>${esc((a.action || '').replace(/_/g, ' '))}</td>
          <td>${esc(a.provider || '')}</td><td><code>${esc(a.ip || '—')}</code></td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted small">None recorded. If members have signed in during this period, the Supabase project may be set to keep its auth audit log outside the database (Supabase → Authentication → Audit logs); it can then be viewed there.</p>'}
    <h3>Current sessions</h3>
    ${sessRows === null ? `<p class="notice small">Not available: ${esc(sessions.error.message)}</p>`
      : sessRows.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Account</th><th>Signed in</th><th>Last active</th><th>IP address</th><th>Device</th></tr></thead><tbody>
        ${sessRows.map((x) => `<tr><td>${esc(x.email || '')}</td><td class="nowrap">${fmtDateTime(x.created_at)}</td><td class="nowrap">${fmtDateTime(x.refreshed_at) || '—'}</td>
          <td><code>${esc(x.ip || '—')}</code></td><td title="${esc(x.user_agent || '')}">${esc(parseUA(x.user_agent || ''))}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted small">No active sessions.</p>'}`;

  // ---- wiring
  root.querySelector('#days').onchange = (e) => { location.hash = `#/access?days=${e.target.value}`; };
  whoSel.onchange = () => { f.who = whoSel.value; renderEvents(); };
  root.querySelector('#f-site').onchange = (e) => { f.site = e.target.value; renderEvents(); };
  root.querySelector('#f-event').onchange = (e) => { f.event = e.target.value; renderEvents(); };
  root.querySelector('#f-q').oninput = debounce((e) => { f.q = e.target.value.trim(); renderEvents(); }, 200);
  root.querySelector('#csv').onclick = () => {
    const csv = toCsv(filtered(), [
      ['time_utc', (r) => r.created_at], ['name', nameFor], ['email', (r) => r.email], ['role', (r) => r.role],
      ['site', (r) => r.site], ['event', (r) => r.event], ['ip', (r) => r.ip], ['location', locationText],
      ['network', (r) => r.geo?.org], ['device', (r) => parseUA(r.user_agent)], ['user_agent', (r) => r.user_agent],
    ]);
    download(`access-log-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
  };
  renderPeople(); renderEvents(); renderGeo();
}

async function geolocate(ip) {
  const get = async (url) => {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };
  try {
    const j = await get(`https://ipapi.co/${encodeURIComponent(ip)}/json/`);
    if (!j.error && (j.city || j.country_name))
      return { city: j.city || null, region: j.region || null, country: j.country_name || null, org: j.org || null, source: 'ipapi.co' };
  } catch { /* try the fallback */ }
  try {
    const j = await get(`https://ipwho.is/${encodeURIComponent(ip)}`);
    if (j.success !== false && (j.city || j.country))
      return { city: j.city || null, region: j.region || null, country: j.country || null, org: j.connection?.org || j.connection?.isp || null, source: 'ipwho.is' };
  } catch { /* give up on this address */ }
  return null;
}
