// Access-log helpers (pure functions, unit-tested in tests/access.test.mjs).

// "Chrome 130 · Windows" from a user-agent string.
export function parseUA(ua = '') {
  if (!ua) return '';
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
    : /Linux/.test(ua) ? 'Linux' : '';
  let m;
  const browser = (m = ua.match(/Edg(?:A|iOS)?\/(\d+)/)) ? `Edge ${m[1]}`
    : (m = ua.match(/OPR\/(\d+)/)) ? `Opera ${m[1]}`
    : (m = ua.match(/(?:Firefox|FxiOS)\/(\d+)/)) ? `Firefox ${m[1]}`
    : (m = ua.match(/(?:Chrome|CriOS)\/(\d+)/)) ? `Chrome ${m[1]}`
    : (m = ua.match(/Version\/(\d+)[\d.]* (?:Mobile\/\S+ )?Safari/)) ? `Safari ${m[1]}`
    : /curl|python|node|axios|Go-http/i.test(ua) ? 'script / API client' : '';
  return [browser, os].filter(Boolean).join(' · ') || 'other';
}

// Public (routable) address? Private, loopback and link-local ones cannot be located.
export function isPublicIp(ip = '') {
  if (!ip) return false;
  if (ip.includes(':')) return !/^(::1$|fc|fd|fe[89ab])/i.test(ip);
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return false;
  return !(p[0] === 10 || p[0] === 127 || p[0] === 0
    || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
    || (p[0] === 192 && p[1] === 168)
    || (p[0] === 169 && p[1] === 254)
    || (p[0] === 100 && p[1] >= 64 && p[1] <= 127));
}

export function locationText(r) {
  const g = r.geo || {};
  const place = [g.city, g.region, g.country || r.country].filter(Boolean);
  // drop a region that repeats the city (e.g. "London, London")
  const out = place.filter((x, i) => i === 0 || x !== place[i - 1]);
  return out.join(', ');
}

// One row per person (by email), newest activity first.
export function summarise(rows) {
  const by = new Map();
  for (const r of rows) {   // rows are newest first
    const k = r.email || r.user_id || 'unknown';
    let s = by.get(k);
    if (!s) {
      s = { key: k, email: r.email, user_id: r.user_id, role: r.role, last: r, signIns: 0, visits: 0, signOuts: 0, ips: new Set(), sites: new Set() };
      by.set(k, s);
    }
    if (r.event === 'sign_in') s.signIns++;
    else if (r.event === 'visit') s.visits++;
    else if (r.event === 'sign_out') s.signOuts++;
    if (r.ip) s.ips.add(r.ip);
    s.sites.add(r.site);
  }
  return [...by.values()];
}

export function toCsv(rows, cols) {
  const q = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map(([h]) => q(h)).join(','), ...rows.map((r) => cols.map(([, f]) => q(f(r))).join(','))].join('\n');
}
