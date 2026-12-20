// Browser smoke test: drives every view of the portal against the in-memory
// mock client. Usage:
//   LIBS_DIR=/path/with/npm-packed/libs node tests/e2e/smoke.mjs
// LIBS_DIR must contain vis-network-9.1.9/, marked-12.0.2/, dompurify-3.1.6/
// (unpacked `npm pack` tarballs) so no CDN access is needed.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');  // pre-installed globally or via npm i -D playwright
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = process.env.SITE_DIR || path.resolve(here, '../../site');
const LIBS = process.env.LIBS_DIR;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(SITE, p);
  if (!f.startsWith(SITE) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  let body = fs.readFileSync(f);
  if (p === '/js/config.js') body = Buffer.from(String(body).replace('__SUPABASE_URL__', 'https://mock.supabase.co').replace('__SUPABASE_ANON_KEY__', 'anon').replace('__LAB_NAME__', 'Test Lab'));
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  res.end(body);
}).listen(0);
const BASE = `http://127.0.0.1:${server.address().port}/`;

const CDN = {
  '@supabase/supabase-js@2.45.4/+esm': path.join(here, 'mock-supabase.js'),
  'vis-network@9.1.9/standalone/umd/vis-network.min.js': `${LIBS}/vis-network-9.1.9/package/standalone/umd/vis-network.min.js`,
  'marked@12.0.2/marked.min.js': `${LIBS}/marked-12.0.2/package/marked.min.js`,
  'dompurify@3.1.6/dist/purify.min.js': `${LIBS}/dompurify-3.1.6/package/dist/purify.min.js`,
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
await page.addInitScript(() => { window.__OA_PACE_MS = 0; });   // the portal spaces OpenAlex requests ~1 s apart; not needed against the mock
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  if (/status of 429/.test(m.text())) return;   // the simulated OpenAlex rate limit (trends test)
  errors.push(`console: ${m.text()}`);
});
// Fake OpenAlex: paper 10.1000/a cites 10.1000/b; both share 3 references and 2 authors
const oaAuth = (id, name, inst, cc) => ({ author: { id: `https://openalex.org/${id}`, display_name: name }, author_position: 'middle',
  institutions: [{ id: `https://openalex.org/I${inst}`, display_name: inst, country_code: cc }], countries: [cc] });
const oaTopic = (id, name, sub, field) => ({ id: `https://openalex.org/${id}`, display_name: name, score: 0.9,
  subfield: { display_name: sub }, field: { display_name: field }, domain: { display_name: 'Life Sciences' } });
const OAW = {
  '10.1000/a': { id: 'https://openalex.org/W1', doi: 'https://doi.org/10.1000/a', ids: {}, cited_by_count: 10, publication_year: 2021,
    topics: [oaTopic('T1', 'Cancer Genomics', 'Oncology', 'Medicine')], related_works: ['https://openalex.org/W80'],
    keywords: [{ display_name: 'PARP inhibitor', score: 0.7 }], mesh: [{ descriptor_name: 'Poly(ADP-ribose) Polymerase Inhibitors', is_major_topic: true }],
    authorships: [oaAuth('A1', 'Ann Smith', 'Cambridge', 'GB'), oaAuth('A2', 'Bo Li', 'Cambridge', 'GB'), oaAuth('A3', 'Cy Doe', 'MIT', 'US')],
    referenced_works: ['https://openalex.org/W2', 'https://openalex.org/W7', 'https://openalex.org/W8', 'https://openalex.org/W9'] },
  '10.1000/b': { id: 'https://openalex.org/W2', doi: 'https://doi.org/10.1000/b', ids: {}, cited_by_count: 3, publication_year: 2024,
    topics: [oaTopic('T2', 'Spatial Transcriptomics', 'Molecular Biology', 'Biochemistry')], related_works: ['https://openalex.org/W80'],
    authorships: [oaAuth('A1', 'Ann Smith', 'Cambridge', 'GB'), oaAuth('A2', 'Bo Li', 'Cambridge', 'GB')],
    referenced_works: ['https://openalex.org/W7', 'https://openalex.org/W8', 'https://openalex.org/W9'] },
};
const oaMeta = (id, title) => ({ id: `https://openalex.org/${id}`, doi: `https://doi.org/10.5555/${id.toLowerCase()}`, display_name: title, publication_year: 2015,
  cited_by_count: 1234, primary_location: { source: { display_name: 'Nature Methods' } }, authorships: [oaAuth('A9', 'Dee Founder', 'EMBL', 'DE')] });
let oaLimited = 0;   // > 0: answer that many RNAi technique queries with 429 Too Many Requests
let oaExhausted = false;   // true: every request gets 429 with Retry-After of ~4.7 hours (allowance used up)
await page.route('https://api.openalex.org/**', (route) => {
  const u = decodeURIComponent(route.request().url());
  if (oaExhausted) return route.fulfill({ status: 429, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Retry-After', 'Retry-After': '16876' }, body: '' });
  if (oaLimited > 0 && u.includes('"RNAi"')) { oaLimited--; return route.fulfill({ status: 429, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' }); }
  let body;
  if (u.includes('abstract_inverted_index')) {   // literature baseline sample
    const inv = (t) => { const o = {}; t.split(' ').forEach((w, i) => { (o[w] ||= []).push(i); }); return o; };
    const W = (i, title, abs, cited, year, author, extra = {}) => ({ id: `https://openalex.org/WB${i}`, display_name: title, publication_year: year, cited_by_count: cited,
      abstract_inverted_index: inv(abs), primary_location: { source: { display_name: 'Nature' } }, referenced_works: [], related_works: [], ids: {}, keywords: [], mesh: [],
      topics: [{ id: 'https://openalex.org/T200', display_name: 'Spatial tumour ecology', score: 0.9, subfield: { display_name: 'Oncology' }, field: { display_name: 'Medicine' } }],
      authorships: [{ author: { id: 'https://openalex.org/AX' + i, display_name: 'Junior ' + i }, author_position: 'first', institutions: [] },
        { author: { id: `https://openalex.org/${author[0]}`, display_name: author[1] }, author_position: 'last', institutions: [{ id: 'https://openalex.org/I9', display_name: 'Broad Institute', country_code: 'US' }] }], ...extra });
    body = { meta: { count: 5000 }, results: [
      W(1, 'Xenium maps immune niches', 'We used Xenium on 40 tumours. How immune niches form remains unclear.', 900, 2019, ['A77', 'Lee Leader']),
      W(2, 'Organoid co-culture of niches', 'Organoids reveal niche signals. Little is known about fibroblast niche memory.', 300, 2021, ['A77', 'Lee Leader']),
      W(3, 'CODEX atlas of stroma', 'CODEX imaging of stroma in 100 tumours.', 120, 2022, ['APS', 'Sam Spatial']),
      W(4, 'Lineage tracing in niches', 'Lineage tracing shows niche origin. Further studies are needed.', 40, 2023, ['A78', 'Kim Other']),
      W(5, 'Spatial atlas of PDAC', 'Already in the library.', 50, 2024, ['APS', 'Sam Spatial'], { doi: 'https://doi.org/10.1000/b' }),
    ] };
  } else if (u.includes('title_and_abstract.search') && u.includes('group_by=publication_year')) {   // field trends
    const ys = Array.from({ length: 15 }, (_, i) => 2012 + i);
    const n = (y) => (u.includes('MERFISH') ? (y - 2011) * 3 : u.includes('"RNAi"') ? (2027 - y) * 2 : u.includes('primary_topic.id:T') ? 40 : 100);
    body = { group_by: ys.map((y) => ({ key: String(y), count: n(y) })) };
  } else if (!u.includes('title_and_abstract') && u.includes('group_by=publication_year') && /(from|to)_publication_date/.test(u) && !u.includes('primary_topic')) {
    body = { group_by: Array.from({ length: 15 }, (_, i) => ({ key: String(2012 + i), count: 1e6 })) };   // all literature
  } else if (u.includes('group_by=primary_topic.id')) body = { group_by: [{ key: 'https://openalex.org/T200', key_display_name: 'Spatial tumour ecology', count: 600 }] };
  else if (u.includes('group_by=authorships.countries')) {
    const early = /to_publication_date:201[0-6]-12-31/.test(u);   // early period: China smaller, UK larger
    body = { group_by: [{ key: 'https://openalex.org/countries/GB', key_display_name: 'United Kingdom', count: early ? 600 : 300 }, { key: 'https://openalex.org/countries/CN', key_display_name: 'China', count: early ? 50 : 200 }] };
  }
  else if (u.includes('group_by=primary_location.source.id')) body = { group_by: [{ key: 'https://openalex.org/S1', key_display_name: 'Nature Communications', count: 80 }] };
  else if (u.includes('group_by=type')) body = { group_by: [{ key: 'article', key_display_name: 'article', count: 900 }, { key: 'preprint', key_display_name: 'preprint', count: 100 }] };
  else if (u.includes('authorships.countries:CN') && u.includes('select=')) {   // papers behind the China row
    const newest = u.includes('sort=publication_date:desc');
    body = { meta: { count: 2 }, results: [
      { id: 'https://openalex.org/WC1', doi: 'https://doi.org/10.1/cn-cited', display_name: 'Highly cited China spatial study', publication_year: 2018, cited_by_count: 800, authorships: [{ author: { display_name: 'Wei Zhang' } }], primary_location: { source: { display_name: 'Cell' } } },
      { id: 'https://openalex.org/WC2', doi: 'https://doi.org/10.1/cn-new', display_name: 'Newest China spatial study', publication_year: 2026, cited_by_count: 1, authorships: [], primary_location: { source: { display_name: 'bioRxiv' } } },
    ][newest ? 'reverse' : 'slice']() };
  }
  else if (u.includes('sort=cited_by_count:desc') && u.includes('title_and_abstract')) body = { results: [{ id: 'https://openalex.org/W5', doi: 'https://doi.org/10.1/land', display_name: 'A landmark spatial paper', publication_year: 2016, cited_by_count: 3000, authorships: [], primary_location: { source: { display_name: 'Cell' } } }] };
  else if (u.includes('group_by=authorships.author.id')) body = { group_by: [{ key: 'https://openalex.org/APS', key_display_name: 'Sam Spatial', count: 41 }, { key: 'https://openalex.org/A77', key_display_name: 'Lee Leader', count: 55 }] };
  else if (u.includes('group_by=authorships.institutions.id')) body = { group_by: [{ key: 'https://openalex.org/I9', key_display_name: 'Broad Institute', count: 120 }] };
  else if (u.includes('group_by=')) body = { group_by: [{ key: '2021', count: u.includes('primary_topic') ? 50 : 1e6 }, { key: '2024', count: u.includes('primary_topic') ? 90 : 1.1e6 }] };
  else if (u.includes('filter=openalex:')) body = { results: ['W7', 'W8', 'W9', 'W80'].filter((w) => u.includes(w)).map((w) => oaMeta(w, `Landmark method ${w}`)) };
  else if (u.includes('filter=cites:')) body = { results: [{ ...oaMeta('W60', 'New work citing both'), publication_year: 2026, referenced_works: ['https://openalex.org/W1', 'https://openalex.org/W2'] }] };
  else body = { results: Object.entries(OAW).filter(([d]) => u.includes(d)).map(([, w]) => w) };
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
});
// Fake Crossref: DOI lookup, Elsevier PII (alternative-id) and bibliographic search
const CR = {
  '10.1038/s41586-026-0001': ['A Visium HD atlas of colorectal cancer', 'Nature', 'Oliveira'],
  '10.1093/nar/gkad999': ['Telomere length dynamics in human cancer', 'Nucleic Acids Research', 'Kim'],
  '10.1016/j.cell.2024.01.012': ['ALT telomeres in paediatric glioma', 'Cell', 'Patel'],
};
const crWork = (doi) => ({ DOI: doi, title: [CR[doi][0]], author: [{ family: CR[doi][2], given: 'A' }], 'container-title': [CR[doi][1]],
  issued: { 'date-parts': [[2024]] }, type: 'journal-article' });
await page.route('https://api.crossref.org/**', (route) => {
  const u = decodeURIComponent(route.request().url());
  let body;
  if (u.includes('alternative-id:S0092867424001234')) body = { message: { items: [{ DOI: '10.1016/j.cell.2024.01.012' }] } };
  else if (u.includes('query.bibliographic=')) body = { message: { items: [crWork('10.1093/nar/gkad999')] } };
  else {
    const doi = Object.keys(CR).find((d) => u.toLowerCase().includes(d));
    const any = (u.match(/\/works\/(10\.[^?&]+)/) || [])[1];   // any other DOI: a generic record (no lookups beyond the fakes)
    body = doi ? { message: crWork(doi) } : any ? { message: { DOI: any, title: ['Work ' + any], author: [], 'container-title': ['J'], issued: { 'date-parts': [[2020]] }, type: 'journal-article' } } : null;
  }
  route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body || {}) });
});
// Fake NCBI E-utilities (GEO) and ClinicalTrials.gov
await page.route('https://eutils.ncbi.nlm.nih.gov/**', (route) => {
  const u = decodeURIComponent(route.request().url());
  const gse = (uid, acc, title, pm) => ({ uid, accession: acc, title, summary: 'Summary of ' + acc, taxon: 'Homo sapiens', gdstype: 'Expression profiling by high throughput sequencing', n_samples: 12, pdat: '2024/05/01', entrytype: 'GSE', pubmedids: pm });
  let body;
  if (u.includes('elink.fcgi')) body = { linksets: [{ linksetdbs: [{ links: ['200001'] }] }] };
  else if (u.includes('esearch.fcgi')) body = { esearchresult: { count: '57', idlist: ['200002'] } };
  else body = { result: { uids: u.includes('200001') ? ['200001'] : ['200002'],
    200001: gse('200001', 'GSE111111', 'Spatial niches RNA-seq', ['30000005']), 200002: gse('200002', 'GSE222222', 'Tumour niche atlas', []) } };
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
});
await page.route('https://clinicaltrials.gov/api/**', (route) => {
  const st = (id, phase, status, sponsor, intr) => ({ protocolSection: { identificationModule: { nctId: id, briefTitle: 'Trial ' + id }, statusModule: { overallStatus: status, startDateStruct: { date: '2025-01' } },
    designModule: { phases: phase, enrollmentInfo: { count: 40 } }, sponsorCollaboratorsModule: { leadSponsor: { name: sponsor } }, conditionsModule: { conditions: ['Pancreatic cancer'] },
    armsInterventionsModule: { interventions: [{ name: intr }] } } });
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({ totalCount: 2, studies: [st('NCT01', ['PHASE2'], 'RECRUITING', 'Cancer Research UK', 'olaparib'), st('NCT02', ['PHASE1'], 'COMPLETED', 'Pharma X', 'olaparib')] }) });
});
// Fake Europe PMC (technology tracking)
await page.route('https://www.ebi.ac.uk/europepmc/**', (route) => {
  const u = decodeURIComponent(route.request().url());
  if (u.includes('annotations_api')) {
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(u.includes('MED:30000006') ? [{ source: 'MED', extId: '30000006', annotations: [{ exact: 'GSE999999', tags: [{ name: 'GSE999999', uri: 'http://identifiers.org/geo/GSE999999' }] }] }] : []) });
  }
  if (u.includes('DOI:"10.5555/needs-pmid"')) {
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ hitCount: 1, resultList: { result: [{ id: '39999999', source: 'MED', pmid: '39999999', pmcid: 'PMC777', doi: '10.5555/needs-pmid', title: 'Needs a PMID', pubYear: '2023' }] } }) });
  }
  // platform × field counts (pageSize=1 with a platform query): MERFISH-heavy neuroscience, Xenium/Visium-heavy cancer
  if (/pageSize=1(&|$)/.test(u) && u.includes('FIRST_PDATE') && !u.includes('PUB_YEAR')) {
    const base = u.includes('"MERFISH"') ? 100 : u.includes('"Xenium"') ? 150 : u.includes('"Visium HD"') ? 50 : u.includes('"Visium" NOT') ? 200 : 5;
    const mult = u.includes('neuroscience') ? (u.includes('"MERFISH"') ? 3 : 0.2) : u.includes('cancer') ? (u.includes('"MERFISH"') ? 0.3 : 2) : 1;
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ hitCount: Math.round(base * mult), resultList: { result: [] } }) });
  }
  const body = u.includes('PUB_YEAR:')
    ? { hitCount: 10 + (+u.match(/PUB_YEAR:(\d+)/)[1] - 2016) * 7, resultList: { result: [] } }
    : { hitCount: 2, resultList: { result: [
      { id: '41000001', source: 'MED', pmid: '41000001', doi: '10.1038/s41586-026-0001', title: 'A Visium HD atlas of colorectal cancer.', authorString: 'Oliveira M, Smith A.',
        journalTitle: 'Nature', pubYear: '2026', firstPublicationDate: '2026-10-20', citedByCount: 42 },
      { id: 'PPR900', source: 'PPR', title: 'Benchmarking Visium HD against Xenium', authorString: 'Roe J.', pubYear: '2026', firstPublicationDate: '2026-10-28', citedByCount: 0 },
    ] } };
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
});
await page.route('https://cdn.jsdelivr.net/npm/**', (route) => {
  const key = route.request().url().split('/npm/')[1];
  const file = CDN[key];
  if (!file) return route.abort();
  route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(file) });
});

let step = 0;
const ok = (msg) => console.log(`  ✓ ${++step}. ${msg}`);
const shot = (n) => page.screenshot({ path: path.join(process.env.SHOT_DIR || '/tmp', `portal-${n}.png`), fullPage: false });
const go = async (hash) => { await page.goto(BASE + hash); await page.waitForFunction(() => !document.querySelector('#app > .loading')); };
const toastText = () => page.locator('#toasts').innerText();

try {
  // signed-out visitor returning from an expired magic link
  await page.goto(BASE + '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  await page.waitForSelector('text=already been used or expired');
  await page.fill('#magic [name=email]', 'pi@lab.org');
  await page.click('#magic button');
  await page.waitForSelector('#otp:not([hidden])');
  await page.fill('#otp [name=token]', '000000');
  await page.click('#otp button.primary');
  await page.waitForSelector('.toast.error');
  await page.fill('#otp [name=token]', '123456');
  await page.click('#otp button.primary');
  await page.waitForSelector('text=Welcome');
  errors.length = 0;   // the wrong-code toast is an expected error
  ok('expired link explained; 6-digit code sign-in works');

  // email link (token_hash): opening it spends nothing; the button does
  await page.goto(BASE + '?token_hash=used-hash&type=email');
  await page.click('#finish');
  await page.waitForSelector('text=expired or was already used');
  if (new URL(page.url()).search) throw new Error('token_hash should be removed from the address');
  await page.goto(BASE + '?token_hash=good-hash&type=email');
  await page.waitForSelector('text=Finish signing in');
  if (await page.evaluate(() => document.querySelector('#topbar').hidden === false)) throw new Error('should not be signed in before the click');
  await page.click('#finish');
  await page.waitForSelector('text=Welcome');
  errors.length = 0;
  ok('email link needs a click to sign in (mail scanners cannot use it up); used link explained');

  await go('#/');
  await page.waitForSelector('text=Welcome');
  ok('home renders, admin logged in');
  await shot('home');

  await go('#/papers');
  await page.waitForSelector('.paper-row');
  if ((await page.locator('.paper-row').count()) !== 2) throw new Error('expected 2 papers');
  await page.fill('#filters [name=q]', 'spatial');
  await page.press('#filters [name=q]', 'Enter');
  await page.waitForFunction(() => document.querySelectorAll('.paper-row').length === 1);
  ok('paper list + search');
  await page.click('.tagbar a.tag >> nth=0');
  await page.waitForSelector('.tag.active');
  ok('tag filter');

  await go('#/papers');
  await page.click('.paper-row a.title >> text=TP53');
  await page.waitForSelector('.paper-detail');
  await page.selectOption('#my-note [name=reading_status]', 'reading');
  await page.selectOption('#my-note [name=rating]', '4');
  await page.fill('#my-note textarea', '**Key** finding: <script>alert(1)</script>');
  await page.click('#my-note button.primary');
  await page.waitForSelector('#del-note');
  ok('save personal note on paper');
  await shot('paper');

  await go('#/import');
  await page.setInputFiles('#file', { name: 'lib.bib', mimeType: 'text/plain', buffer: Buffer.from(
    `@article{a, title={TP53 loss drives organoid fitness}, doi={10.1000/a}, year=2021}
     @article{b, title={New paper on CAR-T}, author={Wang, G and Li, X}, journal={Science}, year={2025}, keywords={car-t, immunotherapy}, doi={10.9999/new}}
     @article{c, title={Another with organoids}, author={Kim, H}, year={2022}, keywords={organoids}}
     @article{d, title={Needs a PMID in organoids}, author={Roe, J}, year={2023}, doi={10.5555/needs-pmid}, keywords={Humans, Tumour Organoid}}`) });
  await page.waitForSelector('#go');
  const summary = await page.locator('#bulk-out p').first().innerText();
  if (!/4 references parsed · 3 new/.test(summary.replace(/\s+/g, ' '))) throw new Error('bad import summary: ' + summary);
  const cov = (await page.locator('#bulk-out p:has-text("Identifiers in the file")').innerText()).replace(/\s+/g, ' ');
  if (!/3 with DOI · 0 with PMID · 1 with neither/.test(cov)) throw new Error('coverage: ' + cov);
  await page.waitForSelector('#bulk-opts input[name=sugg][value="organoids"]:checked');      // lab tag found in a title
  await page.fill('#bulk-opts [name=tags]', 'zotero');
  await page.click('#go');
  await page.waitForSelector('#bulk-out .import-report');
  await page.waitForSelector('.import-report:has-text("Identifiers completed: 1 PMIDs")');
  const filled = await page.evaluate(() => window.__MOCK_DB__.papers.find((p) => p.doi === '10.5555/needs-pmid'));
  if ([...filled.tags].sort().join() !== 'organoids,tumour organoid,zotero') throw new Error('import tags: ' + filled.tags.join());
  if (filled.pmid !== '39999999' || filled.pmcid !== 'PMC777' || filled.epmc_id !== 'MED:39999999') throw new Error('ids not completed: ' + JSON.stringify(filled));
  await page.click('#ids-go');
  await page.waitForSelector('#ids-out:has-text("Done:")');
  ok('BibTeX bulk import with duplicate matching; identifiers completed from Europe PMC');

  // import into a project: existing papers are matched, tagged, filled and linked
  await go('#/projects');
  await page.click('.pcard a.title >> text=Organoid TP53 screen');
  await page.click('.tabs a:has-text("Papers")');
  await page.click('a:has-text("Import file into project")');
  await page.setInputFiles('#file', { name: 'collection.ris', mimeType: 'text/plain', buffer: Buffer.from(
    'TY  - JOUR\nTI  - Spatial atlas of PDAC\nAB  - Filled abstract from Zotero.\nDO  - 10.1000/b\nER  - \n' +
    'TY  - JOUR\nTI  - Telomere crisis drives evolution\nAU  - Roe, J\nPY  - 2019\nER  - \n') });
  await page.waitForSelector('#go');
  const s2 = (await page.locator('#bulk-out p').first().innerText()).replace(/\s+/g, ' ');
  if (!/2 references parsed · 1 new · 1 already in library/.test(s2)) throw new Error('plan summary: ' + s2);
  if (!(await page.locator('#bulk-opts [name=project] option:checked').innerText()).includes('Organoid TP53 screen')) throw new Error('project not preselected');
  await page.fill('#bulk-opts [name=tags]', 'telomere-review');
  await page.locator('#bulk-opts').scrollIntoViewIfNeeded();
  await shot('import-project');
  await page.selectOption('#bulk-opts [name=relation]', 'supports');
  await page.click('#go');
  await page.waitForSelector('.import-report:has-text("2 papers linked")');
  const db = await page.evaluate(() => {
    const D = window.__MOCK_DB__; const sp = D.papers.find((x) => x.title === 'Spatial atlas of PDAC');
    return { tags: sp.tags, abstract: sp.abstract, n: D.papers.filter((x) => x.title === 'Spatial atlas of PDAC').length,
      links: D.project_papers.filter((l) => l.relation === 'supports').length };
  });
  if (db.n !== 1 || !db.tags.includes('telomere-review') || db.abstract !== 'Filled abstract from Zotero.' || db.links < 2)
    throw new Error('existing paper not merged: ' + JSON.stringify(db));
  ok('import into project: duplicate merged (tag + abstract), all papers linked');

  // automatic paper links
  await page.waitForSelector('#lb button.primary');
  await page.click('#lb button.primary');
  await page.waitForSelector('#lb-status .ok');
  const lbText = (await page.locator('#lb-status').innerText()).replace(/\s+/g, ' ');
  if (!/Stored 1 citation links, 1 shared-reference links/.test(lbText)) throw new Error('link builder: ' + lbText);
  ok('build links: citation + shared-reference links from OpenAlex');

  await go('#/papers?tag=zotero');
  if ((await page.locator('.paper-row').count()) !== 4) throw new Error('imported + matched papers not tagged');
  ok('bulk tag applied to new and already-present papers');

  await go('#/papers?q=TP53');
  await page.click('.paper-row a.title');
  await page.waitForSelector('#related h3:has-text("Cites (in library)")');
  await page.waitForSelector('#related h3:has-text("Shares references")');
  await page.click('#add-rel');
  await page.waitForSelector('.pick:not(.disabled)');
  await page.click('.pick:not(.disabled) >> nth=0');
  await page.fill('.modal [name=note]', 'same model system');
  await page.click('.modal button.primary');
  await page.waitForSelector('#related h3:has-text("Linked by lab members")');
  ok('paper page shows related papers; manual link added');

  await go('#/projects');
  await page.waitForSelector('.pcard');
  await page.click('#new');
  await page.fill('.modal [name=title]', 'Spatial PDAC niches');
  await page.fill('.modal [name=summary]', 'Map stromal niches.');
  await page.fill('.modal [name=tags]', 'pdac, spatial');
  await page.click('.modal button.primary');
  await page.waitForSelector('.project-head h1:text("Spatial PDAC niches")');
  await page.waitForSelector('#suggest li:has-text("Spatial atlas of PDAC")');
  const why = await page.locator('#suggest li:has-text("Spatial atlas of PDAC") .reasons').innerText();
  if (!/tags\/topics: pdac/.test(why)) throw new Error('suggestion reasons: ' + why);
  ok('create project → suggestions with reasons');
  await page.locator('#suggest').scrollIntoViewIfNeeded();
  await shot('suggest');
  await page.click('.tabs a:has-text("Overview")');
  await page.waitForSelector('#edit');

  await page.click('#edit');
  await page.fill('.modal [name=hypothesis]', 'CAF subtypes define immune exclusion zones.');
  await page.fill('.modal [name=change_note]', 'Added hypothesis after lab meeting');
  await page.click('.modal button.primary');
  await page.waitForFunction(() => document.body.innerText.includes('CAF subtypes'));
  ok('edit project → new version');

  await page.click('.tabs a:has-text("Papers")');
  await page.waitForSelector('#add');
  await page.click('#add');
  await page.waitForSelector('.pick');
  await page.click('.pick >> text=Spatial atlas');
  await page.selectOption('.modal [name=relation]', 'supports');
  await page.click('.modal button.primary');
  await page.waitForSelector('.rel-supports');
  ok('link paper to project with relation');

  await page.click('.tabs a:has-text("Timeline")');
  await page.fill('#post textarea', 'Pilot Visium run looks promising.');
  await page.click('#post button');
  await page.waitForSelector('.t-update');
  ok('post timeline update');

  await page.click('.tabs a:has-text("History")');
  await page.waitForSelector('#diff ins');
  const ins = await page.locator('#diff ins').first().innerText();
  if (!ins.includes('CAF')) throw new Error('diff missing insertion');
  ok('history diff shows inserted hypothesis');
  await shot('history');

  // status drag on board
  await go('#/projects');
  await page.dragAndDrop('.pcard:has-text("Spatial PDAC")', '.col[data-status=pilot]');
  await page.waitForSelector('.col[data-status=pilot] .pcard:has-text("Spatial PDAC")');
  ok('drag card to change status');
  await shot('board');

  await go('#/graph');
  await page.waitForSelector('#g-canvas canvas');
  await page.waitForTimeout(1500);
  const nNodes = await page.evaluate(() => document.querySelector('#g-canvas canvas') && true);
  if (!nNodes) throw new Error('graph canvas missing');
  await page.check('[data-type=person]');
  await page.fill('#g-search', 'organoids');
  await page.press('#g-search', 'Enter');
  await page.waitForSelector('#g-info h3');
  ok('graph renders, search selects node');
  // the layout must be frozen after it settles: two screenshots 1.5 s apart are identical
  await page.click('#g-clear').catch(() => {});
  await page.waitForTimeout(2500);
  const g1 = await page.locator('#g-canvas canvas').screenshot();
  await page.waitForTimeout(1500);
  const g2 = await page.locator('#g-canvas canvas').screenshot();
  if (!g1.equals(g2)) throw new Error('graph is still moving after layout');
  ok('graph layout is frozen (no jiggle)');
  await page.click('#g-focus');
  await page.waitForTimeout(800);
  await shot('graph');

  await go('#/admin');
  await page.waitForSelector('text=Waiting for access');
  await page.click('[data-approve="new@x.org"]');
  await page.waitForFunction(() => !document.body.innerText.includes('Waiting for access'));
  ok('admin approves pending user');

  // ---- Technologies
  await go('#/tech');
  await page.click('#add');
  await page.fill('.modal [name=name]', 'https://www.10xgenomics.com/products/visium-hd');
  await page.press('.modal [name=name]', 'Tab');
  if ((await page.inputValue('.modal [name=url]')) !== 'https://www.10xgenomics.com/products/visium-hd') throw new Error('url not taken from name');
  if (!(await page.inputValue('.modal [name=vendor]')).startsWith('10xgenomics')) throw new Error('vendor not guessed');
  await page.fill('.modal [name=name]', 'Visium HD');
  await page.fill('.modal [name=vendor]', '10x Genomics');
  await page.fill('.modal [name=category]', 'Spatial transcriptomics');
  await page.fill('.modal [name=aliases]', 'Visium High Definition');
  await page.selectOption('.modal [name=projects]', { label: 'Organoid TP53 screen (idea)' });
  await page.click('.modal button.primary');
  await page.waitForSelector('h1:has-text("Visium HD")');
  await page.waitForSelector('#ev-papers li:has-text("A Visium HD atlas of colorectal cancer")');
  await page.waitForSelector('#trend svg .bar');
  await page.waitForSelector('#cited li:has-text("A Visium HD atlas")');
  const q = await page.locator('code').first().innerText();
  if (q !== '("Visium HD" OR "Visium High Definition")') throw new Error('query: ' + q);
  ok('technology added from link: literature, yearly trend, most-cited');

  // simulate the daily job's page-change event, then add a lab note
  await page.evaluate(() => { const D = window.__MOCK_DB__; D.product_events.push({ id: 'pc1', product_id: D.products[0].id, kind: 'page_change',
    title: 'Product page updated: 1 new passage', url: D.products[0].url, event_date: '2026-11-01', external_id: 'page:abc', created_by: null,
    created_at: new Date().toISOString(), payload: { added: ['New: Visium HD 3\' assay now supports FFPE.'], added_count: 1, removed_count: 0 } }); });
  await page.click('#note');
  await page.fill('.modal [name=title]', 'Quote received: £2.1k per slide');
  await page.click('.modal button.primary');
  await page.waitForSelector('#ev-updates li:has-text("Quote received")');
  await page.waitForSelector('#ev-updates li:has-text("Product page updated")');
  await page.click('#ev-updates summary');
  await page.waitForSelector('#ev-updates ins:has-text("supports FFPE")');
  await page.click('#ev-papers li:has-text("colorectal") .ev-add');
  await page.click('.modal .add-dlg button.primary');
  await page.waitForSelector('#ev-papers li:has-text("colorectal") a:has-text("Added")', { timeout: 40000 });
  ok('technical updates, lab note, add paper to library');
  await shot('tech');

  await go('#/projects');
  await page.click('.pcard a.title >> text=Organoid TP53 screen');
  await page.waitForSelector('.project-head a:has-text("Visium HD")');
  await go('#/');
  await page.waitForSelector('#tech-updates li:has-text("Quote received")');
  await go('#/tech');
  await page.waitForSelector('.tech-card:has-text("Visium HD")');
  ok('technology shown on project, home and list pages');

  // ---- Papers of direct relevance + add by web link
  await go('#/projects');
  await page.click('.pcard a.title >> text=Organoid TP53 screen');
  await page.waitForSelector('.direct-card:has-text("None yet")');
  await page.fill('#dr-add [name=q]', 'https://www.nature.com/articles/s41586-026-0001');
  await page.click('#dr-add button');
  await page.waitForSelector('.modal:has-text("A Visium HD atlas")');
  await page.fill('.modal [name=note]', 'Same spatial readout in a human tumour cohort');
  await page.click('.modal button.primary');
  await page.waitForSelector('.direct-list li:has-text("A Visium HD atlas") .why:has-text("Same spatial readout")');
  // a link with no identifier: page reader not deployed → Crossref title search → choose
  await page.fill('#dr-add [name=q]', 'https://academic.oup.com/nar/article/52/1/1/7654321/telomere-length-dynamics-in-human-cancer');
  await page.click('#dr-add button');
  await page.click('.modal a:has-text("Telomere length dynamics in human cancer")');
  await page.waitForSelector('.modal:has-text("Why is it directly relevant")');
  await page.click('.modal button.primary');
  await page.waitForSelector('.direct-list li:has-text("Telomere length dynamics")');
  ok('papers of direct relevance: add by Nature link and by unidentified link (title match)');
  // promote from the Papers tab, then demote from Overview
  await page.click('.tabs a:has-text("Papers")');
  await page.click('li[data-pid]:has-text("Telomere crisis drives evolution") button.star');
  await page.waitForSelector('li[data-pid]:has-text("Telomere crisis drives evolution") button.star.on');
  await page.click('.tabs a:has-text("Overview")');
  await page.waitForSelector('.direct-list li:has-text("Telomere crisis drives evolution")');
  await page.click('.direct-list li:has-text("Telomere crisis") .dr-unstar');
  await page.waitForFunction(() => !document.querySelector('.direct-list')?.innerText.includes('Telomere crisis'));
  if ((await page.locator('.direct-list > li').count()) !== 2) throw new Error('direct list count');
  await page.locator('.direct-card').scrollIntoViewIfNeeded();
  await shot('direct');
  ok('star / unstar between Papers tab and direct-relevance list');

  // Import page: Cell (Elsevier PII) link → Crossref → editor
  await go('#/import');
  await page.fill('#lookup [name=id]', 'https://www.cell.com/cell/fulltext/S0092-8674(24)00123-4');
  await page.click('#lookup button');
  await page.waitForSelector('#lookup-out textarea[name=title]');
  if (!(await page.inputValue('#lookup-out textarea[name=title]')).includes('ALT telomeres')) throw new Error('PII lookup');
  ok('add literature by Cell/ScienceDirect link (PII → DOI)');

  // ---- Analyze a field
  await page.evaluate(() => {
    const D = window.__MOCK_DB__, id = (i) => '00000000-0000-4000-8000-0000000000' + String(10 + i);
    const mk = (i, year, title, abstract, cited, refs, topic) => ({ id: id(i), title, abstract, authors: 'Author' + i + ', A', journal: 'J', year, tags: [],
      doi: null, arxiv_id: null, url: null, pdf_url: null, bibtex_key: null, entry_type: 'article', added_by: D.profiles[0].id,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(), openalex_id: 'WA' + i, refs, cited_by_count: cited,
      pmid: String(30000000 + i),
      oa_meta: { v: 2, year, topics: [{ id: topic.startsWith('T') ? 'T100' : 'T200', name: topic }], keywords: [], mesh: [],
        authors: [{ id: 'AF' + i, name: 'First ' + i, pos: 'first', inst: [{ id: 'I1', name: 'Cambridge', country: 'GB' }] },
                  { id: topic.startsWith('T') ? 'APT' : 'APS', name: topic.startsWith('T') ? 'Pat Telomere' : 'Sam Spatial', pos: 'last', inst: [{ id: 'I2', name: 'Crick', country: 'GB' }] }] } });
    const T = 'Telomere maintenance in cancer', S = 'Spatial tumour ecology';
    D.papers.push(
      mk(1, 2012, 'Telomere crisis drives genome instability', 'Telomere crisis causes chromothripsis. How cells escape crisis remains unclear.', 900, [], T),
      mk(2, 2016, 'ALT telomeres in glioma', 'We used whole-genome sequencing of 200 gliomas. Little is known about how ALT telomeres are maintained in glioma.', 300, ['WA1'], T),
      mk(3, 2019, 'Organoid models of ALT', 'Organoids were derived from ALT-positive tumours. A CRISPR knockout screen identified dependencies. How ALT telomeres are maintained in organoids remains unclear.', 120, ['WA1', 'WA2'], T),
      mk(4, 2023, 'Single-cell view of telomere crisis', 'Single-cell RNA-seq of 50,000 cells. Further studies are needed to validate these markers.', 15, ['WA1', 'WA2', 'WA3'], T),
      mk(5, 2018, 'Spatial niches in PDAC', 'Spatial transcriptomics revealed fibroblast niches. The origin of these niches has not been systematically explored.', 200, [], S),
      mk(6, 2021, 'CODEX imaging of tumours', 'Using CODEX we mapped immune niches in tumours. Values are mean ± SEM.', 80, ['WA5'], S),
      mk(7, 2022, 'Visium atlas of tumour niches', 'Spatial transcriptomics atlas of tumour niches.', 40, ['WA5', 'WA6'], S),
      mk(8, 2024, 'Niche evolution in tumours', 'How tumour niches evolve remains unclear.', 3, ['WA5', 'WA6', 'WA7'], S),
    );
    const L = (a, b) => D.paper_links.push({ source_id: id(a), target_id: id(b), kind: 'coupled', score: 0.6, shared: 4, created_by: null, created_at: '' });
    for (const g of [[1, 2, 3, 4], [5, 6, 7, 8]]) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) L(g[i], g[j]);
  });
  await go('#/analyze');
  await page.waitForSelector('.sugg-field:has-text("Telomere maintenance in cancer")');
  await page.click('.sugg-field:has-text("Telomere maintenance in cancer")');
  await page.waitForSelector('h2:has-text("4 papers selected")');
  await page.click('[data-tab=tech]');
  await page.waitForSelector('.tech-row:has-text("Organoids")');
  await page.click('.tech-row:has-text("Whole-genome sequencing")');
  await page.waitForSelector('.tech-detail:not([hidden]):has-text("We used whole-genome sequencing of 200 gliomas")');
  await page.click('[data-tab=questions]');
  await page.waitForSelector('.qgroup mark:has-text("remains unclear")');
  const grouped = await page.locator('.qgroup:has-text("ALT telomeres in glioma"):has-text("Organoid models of ALT")').count();
  if (!grouped) throw new Error('ALT maintenance gaps not grouped');
  await page.click('[data-tab=milestones]');
  await page.waitForSelector('.ms-ev:has-text("Telomere crisis drives genome instability") .kind:has-text("Highly cited")');
  await page.waitForSelector('.ms-ev:has-text("Telomere crisis drives genome instability") .kind:has-text("Central in this set")');
  await page.waitForSelector('.ms-ev .kind:has-text("First use:"):has-text("Organoids")');
  ok('analyze: suggested field → technologies (with evidence), open questions (grouped), milestones');
  await shot('analyze-milestones');

  // keyword selection, save as field, pin, curate
  await go('#/analyze?field=new');
  await page.fill('#crit [name=keywords]', 'spatial, niche');
  await page.click('#crit button.primary');
  await page.waitForFunction(() => { const m = document.querySelector('.analyze-main h2')?.textContent.match(/(\d+) papers selected/); return m && +m[1] >= 4; });
  await page.click('#save');
  await page.fill('.modal [name=name]', 'Spatial tumour ecology');
  await page.click('.modal button.primary');
  await page.waitForFunction(() => /field=[\w-]{20,}/.test(location.hash));
  await page.waitForSelector('.analyze-side h2:has-text("Spatial tumour ecology")');
  await page.click('[data-tab=questions]');
  await page.click('.qgroup li:has-text("How tumour niches evolve") [data-pin]');
  await page.waitForSelector('.qgroup li:has-text("How tumour niches evolve") [data-pin]:has-text("pinned")');
  await page.click('[data-tab=curated]');
  await page.waitForSelector('#atab li:has-text("How tumour niches evolve remains unclear")');
  await page.selectOption('#atab li .ci-status', 'partly_answered');
  await page.waitForFunction(() => window.__MOCK_DB__.field_items[0]?.status === 'partly_answered');
  await page.click('[data-tab=tech]');
  await page.waitForSelector('.tech-row:has-text("Spatial proteomics / multiplex imaging")');
  if (await page.locator('.tech-row:has-text("Electron microscopy")').count()) throw new Error('SEM counted as electron microscopy');
  // platform mix inside a class
  await page.click('.tech-row:has-text("Spatial transcriptomics")');
  await page.waitForSelector('.tech-detail:not([hidden]) .pmix .pm-row:has-text("Visium")');
  // platforms vs the rest of the library
  await page.click('.subtabs a[data-view=platforms]');
  await page.waitForSelector('.plat-tbl tr:has-text("CODEX / PhenoCycler") .pill:has-text("only here")');
  await page.selectOption('#cmp', { label: 'Suggested: Telomere maintenance in cancer' });
  await page.waitForSelector('.plat-tbl tr:has-text("Visium (standard)")');
  // whole-literature comparison across fields
  await page.click('.subtabs a[data-view=fields]');
  await page.selectOption('#xf [name=cls]', 'Spatial transcriptomics');
  if ((await page.inputValue('#xf [name=f1]')) !== 'spatial, niche') throw new Error('field A should default to this field\'s keywords');
  await page.fill('#xf [name=f2]', 'neuroscience');
  await page.fill('#xf [name=f3]', 'cancer');
  await page.click('#xf button.primary');
  await page.waitForSelector('.xf-tbl');
  const row = async (name) => (await page.locator(`.xf-tbl tr:has(td b:text-is("${name}"))`).innerText()).replace(/\s+/g, ' ');
  const merfish = await row('MERFISH / MERSCOPE'), xenium = await row('Xenium');
  // columns: All literature | Field A (spatial, niche) | neuroscience | cancer
  const pcts = (r) => [...r.matchAll(/(\d+)%/g)].map((m) => +m[1]);
  if (!(pcts(merfish)[2] > pcts(merfish)[3])) throw new Error('MERFISH should dominate neuroscience: ' + merfish);
  if (!(pcts(xenium)[3] > pcts(xenium)[2])) throw new Error('Xenium should dominate cancer: ' + xenium);
  await page.locator('.xf-tbl').scrollIntoViewIfNeeded();
  await shot('platforms-fields');
  await shot('analyze-tech');
  ok('analyze: keyword selection saved as field; pin open question; curate status');

  // learning & direction tools on the saved field
  await page.click('[data-tab=people]');
  await page.waitForSelector('#atab table tr:has-text("Sam Spatial")');
  await page.click('#pp-go');
  await page.waitForSelector('#pp-out tr:has-text("Lee Leader")');
  await page.waitForSelector('#pp-out tr:has-text("Sam Spatial") .pill:has-text("in your papers")');
  await shot('people');
  await page.click('[data-tab=glossary]');
  await page.waitForSelector('#atab li:has-text("Spatial transcriptomics") [data-tech]');
  await page.click('#atab li:has-text("Spatial transcriptomics") [data-tech]');
  await page.waitForSelector('#atab tr:has-text("Spatial transcriptomics") td:has-text("this field")');
  await page.click('[data-tab=datasets]');
  await page.click('#ds-linked');
  await page.waitForSelector('#ds-linked-out li:has-text("GSE111111"):has-text("Spatial niches in PDAC")');
  await page.click('#ds-mined');
  await page.waitForSelector('#ds-mined-out tr:has-text("CODEX imaging of tumours") a:has-text("GSE999999")');
  await page.click('#ds-form button.primary');
  await page.waitForSelector('#ds-out li:has-text("GSE222222")');
  await page.click('[data-tab=clinical]');
  await page.fill('#ct-form [name=q]', 'pancreatic cancer');
  await page.click('#ct-form button.primary');
  await page.waitForSelector('#ct-out tr:has-text("NCT01")');
  await page.waitForSelector('#ct-out .pm-row:has-text("olaparib")');
  await shot('clinical');
  await page.click('[data-tab=whitespace]');
  await page.waitForSelector('#ws-level');
  ok('analyze: people & labs, glossary, datasets (GEO), clinical trials, white space');

  // literature baseline comparison
  await page.click('.base-bar summary');
  await page.selectOption('#bl-form [name=size]', '200');
  await page.click('#bl-form button.primary');
  await page.waitForSelector('.base-bar .pill:has-text("on: 5 papers, random sample of 5,000")');
  await page.click('[data-tab=papers]');
  await page.waitForSelector('#atab h3:has-text("Library vs literature")');
  await page.waitForSelector('#atab p:has-text("Your library contains 1 of the 5 baseline papers")');
  await page.click('[data-tab=tech]');
  await page.click('.subtabs a[data-view=classes]');
  await page.waitForSelector('.tech-tbl th:has-text("Literature")');
  await page.waitForSelector('.tech-row:has-text("Spatial transcriptomics") td:has-text("%")');
  await page.click('[data-tab=questions]');
  await page.waitForSelector('#atab h3:has-text("Gaps raised in the literature sample")');
  await page.click('[data-tab=milestones]');
  await page.waitForSelector('#atab h3:has-text("Literature milestones not in your library")');
  await page.click('#atab li:has-text("Xenium maps immune niches") [data-badd]');
  await page.click('.modal .add-dlg button.primary');
  await page.waitForSelector('#atab li:has-text("Xenium maps immune niches") a:has-text("Added")');
  await page.click('[data-tab=people]');
  await page.waitForSelector('#atab tr:has-text("Lee Leader") .pill:has-text("not in your papers")');
  await page.waitForSelector('#atab tr:has-text("Sam Spatial") .pill:has-text("in your papers")');
  await shot('baseline-people');
  ok('literature baseline: bias overview, technologies, gaps, milestones (add), people');

  // ---- Weekly digest (synced from preprint-digest) with field alerts
  await page.evaluate(() => {
    const D = window.__MOCK_DB__, now = new Date().toISOString();
    D.digests.push({ id: 'dg1', window_start: '2026-12-03', window_end: '2026-12-09', title: 'Weekly preprint & paper digest · 03 Dec – 09 Dec 2026',
      issue_url: 'https://github.com/WangLab-CI/preprint-digest/issues/9', stats: { scanned: 2400 }, created_at: now });
    const it = (rank, title, abstract, extra) => ({ id: 'di' + rank, digest_id: 'dg1', rank, source: 'bioRxiv', external_id: 'x' + rank, title, abstract,
      authors: 'Ann Lee, Bo Chen', venue: 'bioRxiv', pub_date: '2026-12-05', url: 'https://www.biorxiv.org/content/10.1101/x' + rank, doi: '10.1038/s41586-026-0001',
      pmid: null, is_preprint: true, relevance: 9, significance: 7, group_standing: 6, final_score: 8.1 - rank / 10, paper_type: 'research',
      topics: ['spatial omics'], summary: 'Summary ' + rank, why_relevant: 'Why ' + rank, watched_authors: [], created_at: now, ...extra });
    D.digest_items.push(
      it(1, 'Tumour niches mapped by spatial transcriptomics', 'Fibroblast niche organisation in tumours.', { doi: '10.1093/nar/gkad999', watched_authors: ['Bo Chen'] }),
      it(2, 'Chromatin tracing in neurons', 'Imaging of chromatin in the brain and in organoids.', { topics: ['DNA/chromatin imaging'], doi: '10.1016/j.cell.2024.01.012' }),
      it(3, 'A new organoid biobank', 'Organoids from 100 patients.', { topics: ['cancer biology'], is_preprint: false, venue: 'Cell', doi: '10.1000/a' }),
    );
  });
  await go('#/digest');
  await page.waitForSelector('.digest-list li:has-text("Tumour niches mapped by spatial transcriptomics") .pill:has-text("Spatial tumour ecology")');
  await page.waitForSelector('.digest-list li:has-text("Tumour niches") .pill:has-text("★ Bo Chen")');
  if ((await page.locator('.digest-list > li').count()) !== 3) throw new Error('3 digest papers expected');
  await page.selectOption('#dg-filter [name=field]', 'any');
  await page.waitForFunction(() => document.querySelectorAll('.digest-list > li').length === 1);
  await page.selectOption('#dg-filter [name=field]', '');
  await page.waitForFunction(() => document.querySelectorAll('.digest-list > li').length === 3);
  await page.selectOption('#dg-filter [name=kind]', 'journal');
  await page.waitForFunction(() => document.querySelectorAll('.digest-list > li').length === 1);
  await page.waitForSelector('.digest-list li:has-text("organoid biobank") a:has-text("In library")');   // same DOI as a library paper
  await page.selectOption('#dg-filter [name=kind]', '');
  await page.waitForFunction(() => document.querySelectorAll('.digest-list > li').length === 3);
  await page.click('.digest-list li:has-text("Chromatin tracing") .dg-add');
  await page.waitForSelector('.modal .add-dlg');
  // suggestions: the lab's existing tag found in the abstract comes before new ones
  const sugg = await page.evaluate(() => [...document.querySelectorAll('.modal .tag-sugg .tag-pick')].map((b) => b.dataset.t + (b.classList.contains('new') ? '(new)' : '')));
  if (sugg[0] !== 'organoids') throw new Error('existing lab tag should be suggested first: ' + sugg.join(', '));
  const tv = await page.inputValue('.modal [name=tags]');
  if (tv.includes('digest') || !tv.toLowerCase().includes('dna/chromatin imaging')) throw new Error('default tags wrong: ' + tv);
  // existing tags are offered as chips; typing filters them, a click adds one
  await page.waitForSelector('.modal .tag-picks .tag-pick');
  await page.fill('.modal [name=tags]', 'dna/chromatin imaging, orga');
  await page.dispatchEvent('.modal [name=tags]', 'input');
  await page.waitForFunction(() => [...document.querySelectorAll('.modal .tag-picks .tag-pick')].every((b) => b.dataset.t.includes('orga')));
  await page.click('.modal .tag-picks .tag-pick[data-t="organoids"]');
  if (await page.inputValue('.modal [name=tags]') !== 'dna/chromatin imaging, organoids, ') throw new Error('tag pick did not add: ' + await page.inputValue('.modal [name=tags]'));
  // a new project can be created from the dialog
  await page.selectOption('.modal [name=project]', '__new');
  await page.waitForSelector('.modal .new-proj:not([hidden])');
  await page.fill('.modal [name=newProject]', 'Chromatin imaging in tumours');
  await page.selectOption('.modal [name=relation]', 'method');
  await page.check('.modal [name=direct]');
  await page.selectOption('.modal [name=field]', { label: 'Spatial tumour ecology' });
  await page.check('.modal [name=toread]');
  await shot('add-dialog');
  await page.click('.modal .add-dlg button.primary');
  await page.waitForSelector('.digest-list li:has-text("Chromatin tracing") a:has-text("Added")');
  const added = await page.evaluate(() => {
    const D = window.__MOCK_DB__, p = D.papers.find((x) => x.doi === '10.1016/j.cell.2024.01.012');
    return p && { tags: p.tags, link: D.project_papers.find((l) => l.paper_id === p.id), field: D.fields.find((f) => f.name === 'Spatial tumour ecology')?.paper_ids.includes(p.id),
      note: D.paper_notes.find((n) => n.paper_id === p.id)?.reading_status };
  });
  const np = await page.evaluate(() => window.__MOCK_DB__.projects.find((x) => x.title === 'Chromatin imaging in tumours'));
  if (!np || added?.link?.project_id !== np.id) throw new Error('new project not created/linked: ' + JSON.stringify(np));
  if (!added || added.tags.includes('digest') || !added.tags.includes('organoids') || added.link?.relation !== 'method' || !added.link?.direct || !added.field || added.note !== 'to_read')
    throw new Error('add dialog did not apply everything: ' + JSON.stringify(added));
  await shot('digest');
  await go('#/');
  await page.waitForSelector('#digest-card li:has-text("Tumour niches mapped")');
  await page.waitForSelector('#digest-card a:has-text("Spatial tumour ecology (1)")');
  ok('weekly digest: ranked papers, field alerts, filters, add to library, home card');

  // ---- Field trends over all literature
  await go('#/trends');
  await page.fill('#tf [name=q]', 'spatial, niche');
  await page.fill('#tf [name=from]', '2012');
  await page.fill('#tf [name=to]', '2026');
  await page.click('#tf button.primary');
  await page.waitForSelector('#tr-overview p:has-text("1,500 works in 2012–2026")');
  await page.waitForSelector('#tr-tech tr.tech-row:has-text("Spatial transcriptomics") .pill:has-text("rising")');
  await page.waitForSelector('#tr-tech tr.tech-row:has-text("RNAi / shRNA") .pill:has-text("declining")');
  await page.click('#tr-tech tr.tech-row:has-text("Spatial transcriptomics")');
  await page.waitForSelector('#tr-tech .plat-out tr:has-text("MERFISH / MERSCOPE")');
  await page.waitForSelector('#tr-topics svg.heatmap');
  await page.waitForSelector('#tr-geo tr:has-text("China") .pill:has-text("▲ 4.0×")');            // absolute counts, not share
  await page.waitForSelector('#tr-geo tr:has-text("United Kingdom") .pill:has-text("▼ 0.50×")');
  await page.waitForSelector('#tr-geo th:has-text("2024")');                                      // yearly counts for recent years
  // the papers behind a row: most cited first, then newest; add one to the library
  await page.click('#tr-geo tr:has-text("China") [data-papers]');
  await page.waitForSelector('#tr-geo .tr-drawer .tr-works li:first-child:has-text("Highly cited China spatial study")');
  await page.click('#tr-geo .tr-drawer [data-sort="publication_date:desc"]');
  await page.waitForSelector('#tr-geo .tr-drawer .tr-works li:first-child:has-text("Newest China spatial study")');
  await page.click('#tr-geo .tr-drawer li:has-text("Newest China spatial study") [data-addw]');
  await page.click('.modal .add-dlg button.primary');
  await page.waitForSelector('#tr-geo .tr-drawer li:has-text("Newest China spatial study") a:has-text("Added")');
  await page.locator('#tr-geo').scrollIntoViewIfNeeded();
  await shot('trends-papers');
  await page.click('#tr-geo tr:has-text("China") [data-papers]');                                // closes again
  await page.waitForSelector('#tr-geo .tr-drawer', { state: 'detached' });
  if (await page.locator('#tr-venues [data-papers]').count() < 3 || !(await page.locator('#tr-who [data-papers]').count()) || !(await page.locator('#tr-topics [data-papers]').count()))
    throw new Error('papers buttons missing from venues / who / topics');
  await page.waitForSelector('#tr-venues tr:has-text("Nature Communications")');
  await page.waitForSelector('#tr-land li:has-text("A landmark spatial paper")');
  await page.click('#tr-land li:has-text("A landmark spatial paper") [data-land]');
  await page.click('.modal .add-dlg button.primary');
  await page.waitForSelector('#tr-land li:has-text("A landmark spatial paper") a:has-text("Added")');
  await page.waitForSelector('#tr-overview p:has-text("Your library has")');
  await page.locator('#tr-tech').scrollIntoViewIfNeeded();
  await shot('trends');
  ok('field trends from all literature: growth, techniques (rising/declining, platforms), topics, countries, venues, landmarks');

  // OpenAlex rate-limits (429): the queue pauses and retries instead of failing the section
  // every answer is now saved (browser + the lab's shared store): a second identical run sends nothing
  const before = (await page.evaluate(() => window.__MOCK_DB__.oa_cache.length));
  if (before < 30) throw new Error('answers not saved to the shared store: ' + before);
  const sent = { n: 0 }; const countOa = (r) => { if (r.url().includes('api.openalex.org')) sent.n++; };
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('oa2:')) localStorage.removeItem(k); });
  page.on('request', countOa);
  await go('#/');
  await go('#/trends?q=spatial%2C+niche&from=2012&to=2026&lib=1');
  await page.waitForSelector('#tr-status .tr-ptext:has-text("from the lab\'s saved results")');
  await page.waitForSelector('#tr-tech tr.tech-row:has-text("Spatial transcriptomics")');
  page.off('request', countOa);
  if (sent.n) throw new Error(`${sent.n} OpenAlex requests although every answer was saved`);
  // run in background: queued for the server job
  await page.click('#tf-bg');
  await page.waitForSelector('#tr-jobs tr:has-text("spatial, niche") .pill:has-text("queued")');
  if (!(await page.evaluate(() => window.__MOCK_DB__.trend_jobs.some((j) => j.q === 'spatial, niche' && j.year_from === 2012 && j.year_to === 2026))))
    throw new Error('background job not stored');
  await page.evaluate(() => { const j = window.__MOCK_DB__.trend_jobs[0]; j.status = 'done'; j.done = j.total = 80; });
  await go('#/'); await go('#/trends?q=spatial%2C+niche&from=2012&to=2026&lib=1');
  await page.waitForSelector('#tr-jobs tr:has-text("spatial, niche") a:has-text("Open")');
  await shot('trends-jobs');

  // forget saved answers so the next runs really ask OpenAlex
  await page.evaluate(() => { window.__MOCK_DB__.oa_cache.length = 0; for (const k of Object.keys(localStorage)) if (k.startsWith('oa2:')) localStorage.removeItem(k); });
  oaLimited = 2;
  await page.evaluate(() => { window.__OA_PACE_MS = 60; });                    // slow enough to watch the progress bar
  await page.fill('#tf [name=to]', '2025');
  await page.click('#tf button.primary');
  await page.waitForSelector('#tr-status:not([hidden]) .tr-ptext:has-text("requests done")');
  await page.waitForSelector('#tr-tech .loading:has-text("requests for this section done")');
  await page.locator('#tr-status').scrollIntoViewIfNeeded();
  await shot('trends-progress');
  await page.waitForSelector('#tr-status .tr-ptext:has-text("Done in")', { timeout: 60000 });
  await page.evaluate(() => { window.__OA_PACE_MS = 0; });
  await page.waitForSelector('#tr-overview p:has-text("works in 2012–2025")');
  await page.waitForSelector('#tr-tech tr.tech-row:has-text("RNAi / shRNA")', { timeout: 40000 });
  if (oaLimited !== 0) throw new Error('rate-limited request was not retried');
  if (await page.locator('#tr-tech .error').count()) throw new Error('rate limit surfaced as an error');
  // allowance used up (Retry-After of hours): stop at once, say when, and do not ask again after a reload
  await page.evaluate(() => { window.__MOCK_DB__.oa_cache.length = 0; for (const k of Object.keys(localStorage)) if (k.startsWith('oa2:')) localStorage.removeItem(k); });
  oaExhausted = true;
  await page.fill('#tf [name=to]', '2023');
  await page.click('#tf button.primary');
  await page.waitForSelector('#tr-status .tr-ptext:has-text("allowance for this connection is used up")', { timeout: 10000 });
  await page.waitForSelector('#tr-overview .error:has-text("in 4 h")');
  await shot('trends-quota');
  oaExhausted = false;                                                      // OpenAlex would answer now, but the page must not ask
  const asked = { n: 0 };
  const count = (req) => { if (req.url().includes('api.openalex.org')) asked.n++; };
  page.on('request', count);
  await go('#/');
  await go('#/trends?q=spatial%2C+niche&from=2012&to=2022&lib=1');              // a fresh run (new page state) remembers the block
  await page.waitForSelector('#tr-status .tr-ptext:has-text("allowance for this connection is used up")', { timeout: 10000 });
  page.off('request', count);
  if (asked.n) throw new Error(`${asked.n} OpenAlex requests sent while blocked`);
  await page.evaluate(() => localStorage.removeItem('oa:blockedUntil'));
  ok('trends: OpenAlex 429 handled by pausing and retrying; a long block stops at once and is remembered');

  // ---- Insights
  await go('#/insights?tab=trends&level=topic');
  await page.waitForSelector('svg.heatmap .hm-cell.s7');
  await page.hover('svg.heatmap .hm-cell.s7 >> nth=0');
  await page.waitForSelector('#viz-tip:not([hidden])');
  await page.click('svg.heatmap .hm-rl.clickable:has-text("Cancer Genomics")');
  await page.waitForSelector('svg.linechart circle.pt.c2');
  ok('insights: topic × year heatmap, tooltip, library-vs-literature trend');
  await shot('insights-trends');

  await go('#/insights?tab=trends&level=keyword');
  await page.waitForSelector('svg.heatmap text:has-text("PARP inhibitor")');
  await go('#/insights?tab=trends&level=mesh_all');
  await page.fill('.viz-controls [name=q]', 'polymerase');
  await page.press('.viz-controls [name=q]', 'Enter');
  await page.waitForFunction(() => location.hash.includes('q=polymerase'));
  await page.waitForSelector('svg.heatmap text:has-text("Poly(ADP-ribose)")');
  ok('insights: keyword / MeSH levels and label filter');

  await go('#/insights?tab=geo');
  await page.waitForSelector('svg.heatmap text:has-text("United Kingdom")');
  ok('insights: countries × fields heatmap');
  await go('#/insights?tab=geo&by=institution');
  await page.waitForSelector('svg.heatmap text:has-text("Cambridge")');

  await go('#/insights?tab=groups');
  await page.waitForSelector('.gcard:has-text("Ann Smith")');
  await page.waitForSelector('#co-net canvas');
  ok('insights: collaboration group detected');
  await shot('insights-groups');

  await go('#/insights?tab=missing');
  await page.waitForSelector('#m-cited li:has-text("Landmark method W7")');
  await page.waitForSelector('#m-related li:has-text("Landmark method W80")');
  await page.click('#m-cite-go');
  await page.waitForSelector('#m-citing li:has-text("New work citing both")');
  await page.click('#m-cited li >> nth=0 >> button');
  await page.click('.modal .add-dlg button.primary');
  await page.waitForSelector('#m-cited li >> nth=0 >> a:has-text("Added")');
  ok('insights: foundational / emerging / suggested works; add to library');
  await shot('insights-missing');

  // access log (admin only)
  if (!(await page.evaluate(() => window.__MOCK_DB__.access_log.some((r) => r.event === 'sign_in' && r.email === 'pi@lab.org'))))
    throw new Error('sign-in was not logged');
  await page.waitForSelector('#nav-access:not([hidden])');
  await page.route('https://ipapi.co/**', (route) => {
    const ip = route.request().url().split('/')[3];
    const body = ip === '198.51.100.23' ? { error: true, reason: 'RateLimited' }
      : { city: 'Cambridge', region: 'England', country_name: 'United Kingdom', org: 'University of Cambridge' };
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  });
  await page.route('https://ipwho.is/**', (route) => route.fulfill({ status: 200, contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ success: true, city: 'Ashburn', region: 'Virginia', country: 'United States', connection: { org: 'Example Hosting' } }) }));
  await go('#/access?days=7');
  await page.waitForSelector('#people tr.row-warn:has-text("new@x.org")');
  await page.waitForSelector('#people td:has-text("Safari 18 · macOS")');
  await page.waitForSelector('#people td:has-text("script / API client")');
  if (await page.locator('#events td:has-text("10.0.0.4")').count()) throw new Error('7-day window should exclude the 60-day-old entry');
  await page.selectOption('#f-event', 'sign_in');
  await page.waitForFunction(() => [...document.querySelectorAll('#events tbody tr')].every((tr) => tr.innerText.includes('Sign-in')));
  await page.selectOption('#f-event', '');
  await page.fill('#f-q', '131.111');
  await page.waitForFunction(() => document.querySelectorAll('#events tbody tr').length === 2);
  await page.fill('#f-q', '');
  await page.waitForFunction(() => document.querySelectorAll('#events tbody tr').length > 2);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#csv')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  if (!csv.startsWith('time_utc,name,email') || !csv.includes('new@x.org')) throw new Error('CSV export: ' + csv.slice(0, 300));
  await page.click('#geo');
  await page.click('.modal [data-a=yes]');
  await page.waitForSelector('#people td:has-text("Cambridge, England, United Kingdom")');
  await page.waitForSelector('#people td:has-text("Ashburn, Virginia, United States")');
  await page.waitForSelector('#auth-records td:has-text("login")');
  await page.waitForSelector('#auth-records td:has-text("Safari 18 · macOS")');
  ok('access log: sign-in recorded; people, filters, CSV, location lookup, Supabase records');
  await shot('access');
  await go('#/access?days=90');
  await page.waitForSelector('#events td:has-text("10.0.0.4")');
  if (await page.locator('#geo').count()) throw new Error('private address must not be offered for lookup');
  ok('access log: longer period; private addresses not sent for lookup');

  await go('#/me');
  await page.fill('#me [name=full_name]', 'Renamed PI');
  await page.click('#me button');
  await page.waitForSelector('#user-name:has-text("Renamed PI")');
  ok('profile rename');

  // ---- delete papers: from the list and from a paper's page
  await page.evaluate(() => {
    const D = window.__MOCK_DB__, t = new Date().toISOString();
    D.papers.push({ id: 'del-1', title: 'Paper to delete from list', authors: 'X, A', year: 2020, tags: [], added_by: D.profiles[0].id, created_at: t, updated_at: t },
      { id: 'del-2', title: 'Paper to delete from page', authors: 'Y, B', year: 2021, tags: [], added_by: D.profiles[0].id, created_at: t, updated_at: t });
  });
  await go('#/papers?q=' + encodeURIComponent('to delete'));
  await page.waitForSelector('.paper-row:has-text("Paper to delete from list") [data-del]');
  await page.click('.paper-row:has-text("Paper to delete from list") [data-del]');
  await page.click('.modal [data-a=yes]');
  await page.waitForSelector('.paper-row:has-text("Paper to delete from list")', { state: 'detached' });
  await go('#/paper/del-2');
  await page.click('#del');
  await page.click('.modal [data-a=yes]');
  await page.waitForFunction(() => location.hash.startsWith('#/papers'));
  const left = await page.evaluate(() => window.__MOCK_DB__.papers.filter((p) => p.id.startsWith('del-')).length);
  if (left) throw new Error('papers not deleted');
  ok('delete papers from the list and the paper page');

  // ---- tag clean-up: review non-informative tags, remove only the ticked ones
  await page.evaluate(() => {
    const D = window.__MOCK_DB__, t = new Date().toISOString();
    D.papers.push({ id: 'tc-1', title: 'Tag clean-up paper one', authors: 'Z, A', year: 2020, tags: ['humans', 'animals', 'tp53', 'journal article'], added_by: D.profiles[0].id, created_at: t, updated_at: t },
      { id: 'tc-2', title: 'Tag clean-up paper two', authors: 'Z, B', year: 2021, tags: ['mice', 'aged', 'organoids', 'junk-tag'], added_by: D.profiles[0].id, created_at: t, updated_at: t });
  });
  await go('#/admin');
  await page.click('a:has-text("Tag clean-up")');
  await page.click('.tabs a:has-text("Remove non-informative")');
  await page.waitForSelector('.tc-group:has-text("Organism / species") input[value="humans"]');
  await page.waitForSelector('.tc-group:has-text("Age / sex") input[value="aged"]');
  await page.waitForSelector('.tc-group:has-text("Publication types") input[value="journal article"]');
  if (await page.locator('.tc-tag input[value="tp53"]:checked, .tc-tag input[value="organoids"]:checked').count()) throw new Error('meaningful tags ticked for removal');
  if (await page.isChecked('.tc-group:has-text("Source labels") input[data-group]').catch(() => false)) throw new Error('source labels ticked by default');
  await page.uncheck('.tc-tag input[value="mice"]');                     // keep one on purpose
  await page.fill('#tc [name=manualRemove]', 'junk-tag, ');               // and remove one by hand
  await page.dispatchEvent('#tc [name=manualRemove]', 'input');
  await page.click('#tc-go');
  await page.waitForSelector('.modal:has-text("changes 2 papers")');
  if (await page.locator('.modal:has-text("backup")').count()) throw new Error('backup should be off by default');
  await page.click('.modal [data-a=yes]');
  await page.waitForFunction(() => window.__MOCK_DB__.papers.find((p) => p.id === 'tc-1').tags.join() === 'tp53');
  const t2 = await page.evaluate(() => window.__MOCK_DB__.papers.find((p) => p.id === 'tc-2').tags.join());
  if (t2 !== 'mice,organoids') throw new Error('tag clean-up removed the wrong tags: ' + t2);
  await shot('tag-cleanup');
  ok('tag clean-up: review groups, untick, remove from papers');

  // ---- tag merge: certain duplicates ticked, typos unticked, manual merge, fields renamed too
  await page.evaluate(() => {
    const D = window.__MOCK_DB__, t = new Date().toISOString();
    D.papers.push({ id: 'tm-1', title: 'Merge paper one', authors: 'M, A', year: 2020, tags: ['tumour microenvironment', 'organoid', 'scrna-seq'], added_by: D.profiles[0].id, created_at: t, updated_at: t },
      { id: 'tm-2', title: 'Merge paper two', authors: 'M, B', year: 2021, tags: ['tumor microenvironment', 'immunotheraphy', 'single-cell rna sequencing'], added_by: D.profiles[0].id, created_at: t, updated_at: t },
      { id: 'tm-3', title: 'Merge paper three', authors: 'M, C', year: 2022, tags: ['tumor microenvironment', 'immunotherapy', 'organoids'], added_by: D.profiles[0].id, created_at: t, updated_at: t });
    D.fields[0].tags = ['tumour microenvironment'];
  });
  await go('#/tags');
  await page.waitForSelector('.tm-row:has-text("tumour microenvironment") input[name=c]:checked');
  if (await page.inputValue('.tm-row:has-text("tumour microenvironment") .tm-into input') !== 'tumor microenvironment') throw new Error('merge target wrong');
  await page.waitForSelector('.tm-row:has-text("immunotheraphy") input[name=c]:not(:checked)');
  await page.fill('#tm [name=manual]', 'scrna-seq, ');
  await page.fill('#tm [name=manualInto]', 'single-cell rna sequencing');
  await page.click('#tm-go');
  await page.waitForSelector('.modal:has-text("scrna-seq → single-cell rna sequencing")');
  await page.click('.modal [data-a=yes]');
  await page.waitForFunction(() => window.__MOCK_DB__.papers.find((p) => p.id === 'tm-1').tags.join() === 'tumor microenvironment,organoids,single-cell rna sequencing');
  const after = await page.evaluate(() => ({ p2: window.__MOCK_DB__.papers.find((p) => p.id === 'tm-2').tags.join(), f: window.__MOCK_DB__.fields[0].tags.join() }));
  if (after.p2 !== 'tumor microenvironment,immunotheraphy,single-cell rna sequencing' || after.f !== 'tumor microenvironment') throw new Error('merge wrong: ' + JSON.stringify(after));
  // reject the typo suggestion: it disappears, stays hidden after reload, and can be restored
  await page.click('.tm-row:has-text("immunotheraphy") [data-reject]');
  await page.waitForSelector('.tm-row:has-text("immunotheraphy")', { state: 'detached' });
  await go('#/tags?tab=merge');
  await page.waitForSelector('.tc-hidden summary:has-text("1 rejected suggestion")');
  if (await page.locator('.tm-row:has-text("immunotheraphy")').count()) throw new Error('rejected merge offered again');
  const dec = await page.evaluate(() => window.__MOCK_DB__.tag_decisions.map((d) => d.kind + ':' + d.value).join());
  if (dec !== 'separate:immunotheraphy | immunotherapy') throw new Error('decision not stored: ' + dec);
  await page.click('.tc-hidden summary');
  await page.click('[data-restore]');
  await page.waitForSelector('.tm-row:has-text("immunotheraphy")');
  // removal: keep a suggested tag; the tag picker can show every tag
  await go('#/tags?tab=remove');
  await page.click('.tc-tag:has(input[value="mice"]) .tc-keep');
  await page.waitForSelector('.tc-tag input[value="mice"]', { state: 'detached' });
  await page.waitForSelector('.tc-hidden summary:has-text("tags kept")');
  await page.evaluate(() => { const D = window.__MOCK_DB__, t = new Date().toISOString();
    D.papers.push({ id: 'many-tags', title: 'Many tags', authors: 'Q, A', year: 2020, tags: Array.from({ length: 50 }, (_, i) => 'extra tag ' + i), added_by: D.profiles[0].id, created_at: t, updated_at: t }); });
  await go('#/admin');
  await go('#/tags?tab=remove');
  await page.click('#tc .tag-more');
  await page.waitForFunction(() => document.querySelectorAll('#tc .tag-picks .tag-pick').length > 50);
  await shot('tag-merge');
  ok('tag merge: duplicates, typo left unticked, manual merge, saved fields renamed');

  // XSS: note body script must not be in DOM as element
  await go('#/papers');
  const scripts = await page.evaluate(() => [...document.querySelectorAll('#app script')].length);
  if (scripts) throw new Error('script injected');
  ok('no script injection');

  if (errors.length) throw new Error('Browser errors:\n' + errors.join('\n'));
  console.log(`\nALL ${step} SMOKE STEPS PASSED`);
} catch (e) {
  console.error('\nFAILED at step', step + 1, '\n', e.message, '\n', errors.join('\n'));
  await shot('failure');
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
