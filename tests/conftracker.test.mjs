// Runs scripts/track-conferences.mjs against a local stub of Supabase REST + organiser sites.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { htmlToText, sha256 } from '../site/js/products-lib.js';

const meetingPage = (extra) => `<html><head><title>Keystone D1</title></head><body><h1>RNA Regulation: Mechanisms to Medicine</h1>
  <p>4–7 April 2027, Seoul, South Korea</p>${extra}</body></html>`;

test('conference tracker: projects, discovers, announces and watches', async () => {
  const oldText = htmlToText(meetingPage(''));
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    calls.push({ m: req.method, u: req.url, body: body && JSON.parse(body), key: req.headers.apikey });
    const base = `http://127.0.0.1:${srv.address().port}`;
    const u = req.url;
    if (u.startsWith('/rest/v1/conferences?select')) {
      res.end(JSON.stringify([
        { id: 'c1', name: 'Keystone D1 RNA Regulation', start_date: '2027-04-04', end_date: '2027-04-07', url: `${base}/d1`, review: 'accepted', origin: 'seed',
          recurrence: 'irregular', abstract_deadline: null, page_hash: await sha256(oldText), page_text: oldText },
        { id: 'c2', name: 'RNA UK 2026', series: 'RNA UK', start_date: '2026-01-29', end_date: '2026-02-01', recurrence: 'biennial', review: 'accepted', origin: 'seed', region: 'UK', topics: ['rna'] },
        { id: 'c3', name: 'ELMI 2027', series: 'ELMI', start_date: '2026-06-22', end_date: '2026-06-25', recurrence: 'annual', review: 'accepted', origin: 'seed' },
        { id: 'c4', name: 'ELMI 2027', series: 'ELMI', start_date: '2027-06-21', origin: 'projected', review: 'accepted', external_id: 'projected:elmi:2027' },
        { id: 'c5', name: 'Spatial Omics Summit', url: 'https://ex.org/summit', review: 'dismissed', origin: 'discovered' },
      ]));
    } else if (u.startsWith('/rest/v1/conference_sources?select')) {
      res.end(JSON.stringify([{ id: 's1', name: 'Example meetings', url: `${base}/listing`, kind: 'listing', region: 'Europe', enabled: true }]));
    } else if (u.startsWith('/rest/v1/portal_settings')) {
      res.end('[]');
    } else if (u === '/listing') {
      res.end(`<ul>
        <li><a href="/m/chromatin">Chromatin and Epigenetics</a> 27–29 April 2027, Heidelberg</li>
        <li><a href="/m/elmi">ELMI 2027 – European Light Microscopy Initiative</a> 22–25 June 2027, Genoa</li>
        <li><a href="https://ex.org/summit">Spatial Omics Summit</a> 3 May 2027</li>
        <li><a href="/m/plants">Plant Development</a> 3 May 2027</li></ul>`);
    } else if (u === '/d1') {
      res.end(meetingPage('<p>Short talk abstract deadline: 8 December 2026</p><p>Poster abstract deadline: 15 March 2027</p>'));
    } else if (req.method === 'POST' && u.startsWith('/rest/v1/conferences')) {
      res.end(JSON.stringify(calls.at(-1).body.map((r, i) => ({ ...r, id: `new${i}` }))));
    } else { res.statusCode = 204; res.end(); }
  }).listen(0);
  const port = srv.address().port;
  const out = await new Promise((resolve) => execFile(process.execPath, ['scripts/track-conferences.mjs'], {
    env: { ...process.env, SUPABASE_URL: `http://127.0.0.1:${port}`, SUPABASE_SERVICE_KEY: 'sb_secret_test', TODAY: '2026-12-05', HTTPS_PROXY: '', https_proxy: '' },
  }, (err, stdout, stderr) => resolve(stdout + stderr)));
  srv.close();

  const posted = (path) => calls.filter((c) => c.m === 'POST' && c.u.startsWith(path)).flatMap((c) => c.body);
  const confs = posted('/rest/v1/conferences');
  const projected = confs.filter((r) => r.origin === 'projected');
  assert.deepEqual(projected.map((r) => r.name), ['RNA UK 2028'], out);
  const found = confs.filter((r) => r.origin === 'discovered');
  assert.deepEqual(found.map((r) => r.name), ['Chromatin and Epigenetics'], 'dismissed, irrelevant and projected-matching meetings are not suggested');
  assert.equal(found[0].start_date, '2027-04-27');
  assert.equal(found[0].review, 'suggested');

  const updates = posted('/rest/v1/conference_updates');
  const ann = updates.find((r) => r.kind === 'announcement');
  assert.equal(ann.conference_id, 'c4');
  assert.equal(ann.payload.start, '2027-06-22');
  const dl = updates.filter((r) => r.kind === 'deadline' && r.conference_id === 'c1').map((r) => [r.payload.field, r.payload.date]);
  assert.deepEqual(dl, [['abstract_deadline', '2026-12-08'], ['poster_deadline', '2027-03-15']]);
  assert.ok(updates.some((r) => r.kind === 'page_change' && r.conference_id === 'c1'), 'new text on the page');
  assert.ok(calls.filter((c) => c.u.startsWith('/rest/v1/conference_updates')).every((c) => c.u.includes('on_conflict=conference_id,external_id')));

  const src = calls.find((c) => c.m === 'PATCH' && c.u.startsWith('/rest/v1/conference_sources'));
  assert.equal(src.body.last_added, 1);
  assert.equal(src.body.check_error, null);
  assert.ok(calls.every((c) => !c.key || c.key === 'sb_secret_test'));
});
