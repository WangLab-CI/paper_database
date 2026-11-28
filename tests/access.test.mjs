import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUA, isPublicIp, locationText, summarise, toCsv } from '../site/js/access.js';

test('parseUA', () => {
  assert.equal(parseUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'), 'Chrome 130 · Windows');
  assert.equal(parseUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.2849.68'), 'Edge 130 · Windows');
  assert.equal(parseUA('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'), 'Safari 18 · macOS');
  assert.equal(parseUA('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'), 'Safari 18 · iOS');
  assert.equal(parseUA('Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0'), 'Firefox 132 · Linux');
  assert.equal(parseUA('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'), 'Chrome 130 · Android');
  assert.equal(parseUA('curl/8.5.0'), 'script / API client');
  assert.equal(parseUA(''), '');
});

test('isPublicIp', () => {
  for (const ip of ['131.111.8.46', '203.0.113.5', '2001:630:212::1']) assert.ok(isPublicIp(ip), ip);
  for (const ip of ['10.1.2.3', '172.20.0.1', '192.168.1.1', '127.0.0.1', '169.254.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '', 'abc'])
    assert.ok(!isPublicIp(ip), ip);
});

test('locationText', () => {
  assert.equal(locationText({ country: 'GB' }), 'GB');
  assert.equal(locationText({ country: 'GB', geo: { city: 'Cambridge', region: 'England', country: 'United Kingdom' } }), 'Cambridge, England, United Kingdom');
  assert.equal(locationText({ geo: { city: 'London', region: 'London', country: 'United Kingdom' } }), 'London, United Kingdom');
  assert.equal(locationText({}), '');
});

test('summarise groups by person, newest first', () => {
  const rows = [
    { email: 'a@x', event: 'visit', ip: '1.1.1.1', site: 'todo', created_at: '3' },
    { email: 'b@x', event: 'sign_in', ip: '2.2.2.2', site: 'portal', created_at: '2', role: 'pending' },
    { email: 'a@x', event: 'sign_in', ip: '3.3.3.3', site: 'portal', created_at: '1' },
  ];
  const s = summarise(rows);
  assert.deepEqual(s.map((p) => p.email), ['a@x', 'b@x']);
  assert.equal(s[0].signIns, 1); assert.equal(s[0].visits, 1); assert.equal(s[0].ips.size, 2);
  assert.equal(s[0].last.created_at, '3');
  assert.equal(s[1].role, 'pending');
});

test('toCsv quotes commas, quotes and newlines', () => {
  const csv = toCsv([{ a: 'x,y', b: 'say "hi"', c: 'l1\nl2', d: null }], [['A', (r) => r.a], ['B', (r) => r.b], ['C', (r) => r.c], ['D', (r) => r.d]]);
  assert.equal(csv, 'A,B,C,D\n"x,y","say ""hi""","l1\nl2",');
});
