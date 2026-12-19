/*
 * unreviewed_draft.test.js — routes.json `unreviewedDraft: true` makes a sheet say what
 * it is, on both generators, and is inert where it is absent.
 *
 * WHY. On the Phase 1 zero-touch trial (buses-data, 2026-11-28) every one of the twenty
 * unattended sheet pairs credited a bustimes.org cross-check that never ran, and none
 * carried the "unreviewed draft" watermark draft_town.py's docstring had promised since
 * August. Twelve of those pairs told a reader something false. The key is page.js's
 * `draftWatermark` and `DRAFT_SOURCES_NOTE`, read by gen_internal.js and
 * gen_external_radial.js.
 *
 * WHAT IS ASSERTED. Each generator, run on the fixture estate's March pack with the key
 * set, drops the cross-check claim, prints the draft note and draws the watermark LAST
 * (immediately before </svg>, so nothing is drawn over it). With the key absent or
 * false the output is the committed sheet byte for byte — the gate status.js runs over
 * the estate says the same, and this is the case it would say it for.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR } = require('./_engine');

const FIXTURE = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'March', 'ci-reference');
const { draftWatermark, DRAFT_SOURCES_NOTE } = require(path.join(ENGINE_DIR, 'page.js'));

function run(gen, sheet, mutate) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unreviewed-'));
  try {
    fs.cpSync(FIXTURE, tmp, { recursive: true });
    if (mutate) {
      const f = path.join(tmp, 'routes.json');
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      mutate(d);
      fs.writeFileSync(f, JSON.stringify(d));
    }
    const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, gen)], { cwd: tmp, encoding: 'utf8',
      env: { ...process.env, SKILL_ASSETS: ENGINE_DIR, LEAFLET_DIR: tmp } });
    assert.strictEqual(r.status, 0, gen + ' failed: ' + r.stderr);
    return fs.readFileSync(path.join(tmp, sheet + '.svg'), 'utf8');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const norm = s => s.replace(/\r\n/g, '\n');

test('the watermark is nothing when the key is absent or false, and a group when it is set', () => {
  assert.strictEqual(draftWatermark(undefined), '');
  assert.strictEqual(draftWatermark(false), '');
  const wm = draftWatermark(true);
  assert.match(wm, /^<g [^>]*rotate\(-24 148\.50 105\.00\)/);
  assert.match(wm, />UNREVIEWED DRAFT</);
  assert.ok(wm.endsWith('</g>'));
});

for (const [gen, sheet] of [['gen_internal.js', 'internal'], ['gen_external_radial.js', 'external']]) {
  test(`${gen}: with unreviewedDraft the footer drops the cross-check claim and the watermark is drawn last`, () => {
    const svg = run(gen, sheet, d => { d.unreviewedDraft = true; });
    assert.ok(!/cross-checked/.test(svg), 'the footer still claims a bustimes.org cross-check');
    assert.ok(svg.includes('NOT yet checked against bustimes.org'), 'the draft note is not in the footer');
    const wm = draftWatermark(true);
    assert.ok(svg.trimEnd().endsWith(wm + '\n</svg>') || svg.trimEnd().endsWith(wm + '</svg>'),
      'the watermark is not the last thing drawn');
  });

  test(`${gen}: absent or false, the sheet is the committed one byte for byte`, () => {
    const committed = norm(fs.readFileSync(path.join(FIXTURE, sheet + '.svg'), 'utf8'));
    assert.strictEqual(norm(run(gen, sheet)), committed);
    assert.strictEqual(norm(run(gen, sheet, d => { d.unreviewedDraft = false; })), committed);
  });
}

/*
 * routes.json `publicSheet` (engine 1.0.1, buses-data plan C6): with `unreviewedDraft`,
 * the sheet stops calling itself a draft and prints the dated line, one sentence on
 * checking times, the licence and engine release, and the town's page. Peter agreed the
 * wording on 1 December 2026. Without `unreviewedDraft` the key is ignored, because a
 * person who checked the sheet must not leave it saying "not checked by a person".
 */
const { publicSheet, PUBLIC_CHECK_TIMES, PUBLIC_FEED_LACKS, PUBLIC_INDEPENDENT, PUBLIC_OSM_CREDIT } = require(path.join(ENGINE_DIR, 'page.js'));
const PUB = { page: 'busmaps.uk/march', release: '1.0.1', generated: '1 December 2026' };

test('publicSheet is inert without unreviewedDraft, and refuses a public sheet with no date', () => {
  assert.strictEqual(publicSheet({ publicSheet: PUB }), null);
  assert.strictEqual(publicSheet({ unreviewedDraft: true }), null);
  assert.throws(() => publicSheet({ unreviewedDraft: true, publicSheet: { ...PUB, generated: undefined } }),
    /publicSheet\.generated is missing/);
});

for (const [gen, sheet] of [['gen_internal.js', 'internal'], ['gen_external_radial.js', 'external']]) {
  test(`${gen}: a public sheet carries the agreed footer and no watermark`, () => {
    const svg = run(gen, sheet, d => { d.unreviewedDraft = true; d.publicSheet = PUB; });
    assert.ok(svg.includes('Generated automatically on 1 December 2026 from the Bus Open Data Service '
      + '(Open Government Licence v3.0) and OpenStreetMap. Not checked by a person.'), 'no dated line');
    const words = svg.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');   // read across the footer's wrap
    assert.ok(words.includes(PUBLIC_CHECK_TIMES), 'no check-times sentence');
    assert.ok(svg.includes('Map: CC BY 4.0 · engine 1.0.1'), 'no licence and release stamp');
    assert.ok(/Valid from [^<]* · Spotted a mistake\? busmaps\.uk\/march · /.test(svg), 'no page address');
    // plan C15 item 4: every public sheet says the buses the feed lacks are not drawn
    assert.ok(svg.includes('busmaps.uk/march · ' + PUBLIC_FEED_LACKS + '<'), 'no standing line about missing buses');
    // engine 1.2.14, the site readiness review: L-08 on both sheets, L-05 on the internal
    // one, which is the sheet that draws OpenStreetMap's places
    assert.ok(words.includes(PUBLIC_INDEPENDENT), 'the sheet does not say it is independent');
    if (sheet === 'internal') assert.ok(words.includes(PUBLIC_OSM_CREDIT) && words.includes('OpenStreetMap contributors (ODbL), openstreetmap.org/copyright'),
      'the OpenStreetMap credit does not name its copyright page');
    assert.ok(words.includes('not made or endorsed by any council, bus operator or the Department for Transport'), 'the independence sentence lost its words');
    assert.ok(!svg.includes('UNREVIEWED DRAFT'), 'the watermark is still drawn');
    assert.ok(!/cross-checked|NOT yet checked|operator apps|check live times at/.test(svg), 'old footer wording left');
  });
}

// plan C16 item 11, engine 1.2: the drafter points design.sheetUrl at the town's page, the
// footer draws the QR code with the address beside it, and the date line stops repeating it.
for (const [gen, sheet] of [['gen_internal.js', 'internal'], ['gen_external_radial.js', 'external']]) {
  test(`${gen}: a public sheet with a QR code to its page says the address once, beside the code`, () => {
    const svg = run(gen, sheet, d => {
      d.unreviewedDraft = true; d.publicSheet = PUB;
      d.design = { ...(d.design || {}), sheetUrl: PUB.page, sheetUrlLabel: '' };
    });
    assert.ok(svg.includes('>busmaps.uk/march<'), 'no address beside the code');
    assert.ok(/<path d="M[^"]+" fill="#111111"\/>/.test(svg), 'no QR code drawn');
    assert.ok(svg.includes('Spotted a mistake? Scan the code · '), 'the date line does not point at the code');
    assert.strictEqual(svg.split('busmaps.uk/march').length - 1, 1, 'the address is printed twice');
    assert.ok(svg.includes('Valid from ') && svg.includes(' · ' + PUBLIC_FEED_LACKS + '<'), 'the standing line went too');
  });
}

test('stamps writes the public date from the run folder, and only where a public sheet was asked for', () => {
  const { stampSheetVersion, generatedDate } = require(path.join(ENGINE_DIR, 'sheet_stamps.js'));
  assert.strictEqual(generatedDate('v1.0_2026-12-01_1611'), '1 December 2026');
  assert.strictEqual(generatedDate('v2.3_2027-09-28_0900'), '28 September 2027');
  assert.strictEqual(generatedDate('not-a-run'), null);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pubstamp-'));
  try {
    const f = path.join(tmp, 'routes.json');
    fs.writeFileSync(f, JSON.stringify({ publicSheet: { page: 'busmaps.uk/x', release: '1.0.1' } }));
    stampSheetVersion(f, 'v1.0_2026-12-01_1611');
    assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).publicSheet.generated, '1 December 2026');
    fs.writeFileSync(f, JSON.stringify({}));
    stampSheetVersion(f, 'v1.0_2026-12-01_1611');
    assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).publicSheet, undefined);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the draft note is one sentence a reader can act on, with no cross-check claim in it', () => {
  assert.ok(!/cross-checked/.test(DRAFT_SOURCES_NOTE));
  assert.match(DRAFT_SOURCES_NOTE, /Open Government Licence v3\.0/);
});
