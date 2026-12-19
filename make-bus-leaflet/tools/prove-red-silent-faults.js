#!/usr/bin/env node
/*
 * prove-red-silent-faults.js — each silent-fault check (assets/silent_faults.js) run on
 * the trial sheet that showed its fault, where it must FAIL, and on the sheet where the
 * fault was fixed, where it must PASS (buses-data plan "Every English town,
 * unattended", test T6: "each check is seen red on a known-bad sheet, then green on the
 * fixed one").
 *
 * The sheets are the trial's own builds, which are not in any repository. They were
 * built in the scratch roots of buses-data's `phase1-zero-touch` worktree (`_phase1b/`
 * the re-run of 28 November, `_phase1c/` T1, `_phase1f/` T3, `_phase1g/` one box,
 * `_phase1i/` T3a and #422, and the later samples' roots; `_item21/` engine 1.2.14's seven,
 * copied 19 December 2026). On 3 December 2026 the 31
 * builds named below were copied out, same layout, each root with the
 * `_gtfs/naptan.sqlite` its checks place names with, to
 * `C:/Buses/runs/silent-faults-fixtures`, so that the worktree could go. So this runs on
 * the laptop that holds them and not in CI; test/silent_faults.test.js proves the same
 * checks on synthetic builds there.
 *
 * Two faults were never fixed in the engine — Cirencester's 54 and X54 still have no
 * spoke, East Rainton's external sheet is still empty — so their green side is a clean
 * sheet of another place, a CONTROL, and the table says so rather than calling it a fix.
 *
 * Run from make-bus-leaflet (one optional argument):
 *     node tools/prove-red-silent-faults.js
 *     node tools/prove-red-silent-faults.js --trial "<fixtures folder>"
 * `--trial` defaults to `runs/silent-faults-fixtures` beside <buses>, the buses-data
 * checkout resolved as every engine tool resolves it (--buses, BUSES_DIR, the laptop
 * default), so `C:/Buses/runs/silent-faults-fixtures` on the laptop. A
 * `<fixtures folder>` is any folder with the same layout.
 * Exit 0 every pair held, 1 one did not, 2 the trial folder or a named build is absent.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { checkBuild } = require('../assets/silent_faults');
const { parseArgs, resolveBuses } = require('../assets/cli');

const a = parseArgs(process.argv.slice(2));
const TRIAL = typeof a.trial === 'string' ? a.trial
  : path.join(resolveBuses({ buses: typeof a.buses === 'string' ? a.buses : undefined }), '..', 'runs', 'silent-faults-fixtures');

// [check, red build, green build, what the green side is]
const PAIRS = [
  ['wrong-arm', '_phase1b/Areas/Chard/S4-generate/v1.0_2026-11-28_1442', '_phase1b/Areas/Chard/S4-generate/v1.1_2026-11-28_1655',
    'fixed by #411: the 95\'s "to Merriott" printed north-west, Merriott being east'],
  ['wrong-arm', '_phase1b/Areas/Chudleigh Knighton/S4-generate/v1.0_2026-11-28_1135', '_phase1b/Areas/Chudleigh Knighton/S4-generate/v1.1_2026-11-28_1655',
    'fixed by #411: the 507\'s "to Goodstone" on the Torquay arm'],
  ['panel-no-spoke', '_phase1c/Areas/Cirencester/S4-generate/v1.0_2026-11-29_0812', '_phase1i/Areas/Chard/S4-generate/v4.0_2026-11-30_0536',
    'CONTROL, the fault is not fixed: the 54 and X54 "Cirencester – Stroud" with no spoke'],
  ['spoke-under-panel', '_phase1c/Areas/Upper Saxondale/S4-generate/v1.0_2026-11-29_0838', '_phase1i/Areas/Upper Saxondale/S4-generate/v4.0_2026-11-30_0542',
    'fixed by #418/#422: the G4\'s Bulwell box under the Operators panel'],
  ['spoke-under-panel', '_phase1c/Areas/Wendens Ambo/S4-generate/v1.0_2026-11-29_0829', '_phase1g/Areas/Wendens Ambo/S4-generate/v1.0_2026-11-29_1820',
    'fixed by #418: the Whittlesford and Barley boxes under the Operators panel'],
  ['badge-no-panel', '_phase1b/Areas/Greatham/S4-generate/v1.0_2026-11-28_1100', '_phase1b/_badgefix/Areas/Greatham/S4-generate/v1.0_2026-11-28_2253',
    'fixed by #413: the grey 36A badge on the 36\'s spoke'],
  ['anchor-off-frame', '_phase1c/Areas/Matlock/S4-generate/v1.0_2026-11-29_0816', '_phase1f/Areas/Matlock/S4-generate/v1.0_2026-11-29_1416',
    'fixed by #417: the anchor printed under the footer'],
  ['empty-external', '_phase1c/Areas/East Rainton/S4-generate/v1.0_2026-11-29_0748', '_phase1i/Areas/Chard/S4-generate/v4.0_2026-11-30_0536',
    'CONTROL, the fault is not fixed: the external sheet draws nothing'],
  // The third sample's round (30 November 2026). Red: the third sample's own build
  // (`_phase1s3/`). Green: the same place rebuilt by the fixed engine in `_phase1s3fix/`,
  // read at its NEWEST S4 folder (`@latest`), since a rebuild names its folder by the
  // minute it ran.
  ['text-over-text', '_phase1s3/Areas/Frodsham/S4-generate/v1.0_2026-11-30_1426', '_phase1s3fix/Areas/Frodsham/S4-generate/@latest',
    'fixed by distinct feature keys: "Halton Curve" printed over "Railway"'],
  ['text-over-text', '_phase1s3/Areas/Royal Wootton Bassett/S4-generate/@latest', '_phase1s3fix/Areas/Royal Wootton Bassett/S4-generate/@latest',
    'fixed by distinct feature keys: "Great Western Main Line" over "South Wales Main Line"'],
  ['panel-undrawn', '_phase1s3/Areas/Siddick/S4-generate/@latest', '_phase1s3fix/Areas/Siddick/S4-generate/@latest',
    'fixed by the panel\'s frame test: the 30 on the panel, its line 20 mm below the page, no note'],
  ['text-clipped', '_phase1s3/Areas/Spennymoor/S4-generate/@latest', '_phase1s3fix/Areas/Spennymoor/S4-generate/@latest',
    'fixed by titleFit: "…Newcastle upon Tyne" run off the page'],
  ['index-duplicate', '_phase1s3/Areas/Market Harborough/S4-generate/@latest', '_phase1s3fix/Areas/Market Harborough/S4-generate/@latest',
    'fixed in the index: items 3 and 4 both "Market Harborough Leisure Cen…"'],
  // The fourth sample's round (30 November 2026), its builds in `_phase1s4/`.
  ['text-clipped', '_phase1s4/Areas/Tarleton and Hesketh Bank/S4-generate/@latest', '_phase1s4/Areas/Edwinstowe/S4-generate/@latest',
    'CONTROL, the generator does not fit a title yet: "Buses within…" under the Services heading, "…to nearby places" off the external sheet'],
  // Engine 1.2.14 (buses-data plan item 21, 19 December 2026), its builds in `_item21/`:
  // the three places the plan named, built by the 1.2.13 engine, red; a place with
  // neither fault as each check's green side, a CONTROL, since no engine change fixes
  // either: they are refusals, and the fix is a person's.
  ['cut-off', '_item21/Areas/Flushing/S4-generate/@latest', '_item21/Areas/Girton/S4-generate/@latest',
    'CONTROL: Falmouth\'s 60, 69A and 69S drawn as Flushing\'s, across the harbour, 5-6 km round by road'],
  ['cut-off', '_item21/Areas/Owston Ferry/S4-generate/@latest', '_item21/Areas/Girton/S4-generate/@latest',
    'CONTROL: the 61, 367 and 963 on the far bank of the Trent, no road across'],
  ['end-caption', '_item21/Areas/Holywell Row/S4-generate/@latest', '_item21/Areas/Girton/S4-generate/@latest',
    'CONTROL: the 956\'s "to Bury St Edmunds" at the end its Bury journeys do not leave by'],
  ['end-caption', '_item21/Areas/North Chailey/S4-generate/@latest', '_item21/Areas/Girton/S4-generate/@latest',
    'CONTROL: the 21\'s "to Lewes" printed north and "to Sheffield Park" south, the other way round'],
];
// A FALSE refusal fixed is proved the other way round: the check must now PASS a sheet
// it used to fail, and a person read that sheet as right.
const NOW_PASS = [
  ['wrong-arm', '_phase1s3/Areas/Malmesbury/S4-generate/@latest', 'loops: "to Swindon" and "to Cirencester" are true, the 99 and C62 loop round the town first'],
  ['wrong-arm', '_phase1t4/Areas/Bowdon/S4-generate/v1.0_2026-11-30_1103', 'loops: the 773 rounds the north of the town before leaving east for Timperley'],
  // The fifth sample's round (1 December 2026): four-character keys are drawn as pills,
  // which badgesOf did not read, so Mepal found no Services panel and went blind, and
  // East Hanney's OX1 and BB4 looked listed in no panel. Both pairs read usable.
  ['panel-no-spoke', '_phase1s5/Areas/Mepal/S4-generate/v1.0_2026-11-30_2356', 'pills: ZIP2 and ZIP3 are the Services panel, and each has its spoke'],
  ['panel-undrawn', '_phase1s5/Areas/Mepal/S4-generate/v1.0_2026-11-30_2356', 'pills: ZIP2 and ZIP3 have their own colours and are both drawn'],
  ['badge-no-panel', '_phase1s5/Areas/East Hanney/S4-generate/v1.0_2026-11-30_2346', 'pills: OX1 and BB4 are listed in the operators panel, Thames Travel'],
  // Engine 1.2.14's end-caption, while it was being written: two of its false refusals.
  ['end-caption', '_item21/Areas/Dodworth/S4-generate/@latest', 'loops: the 22A\'s one direction starts and ends in Barnsley; Peter read "to Barnsley" as ok (18 Dec)'],
  ['end-caption', '_item21/Areas/Girton/S4-generate/@latest', 'a wider locality: the 6 passes stops the register files under Cambridge on its way to Oakington'],
  ['end-caption', '_item21/Areas/Cubert/S4-generate/@latest', 'out and back: the 85 runs out along Holywell Road and back in before it leaves for Truro (the 1.2.14 sample)'],
];

if (!fs.existsSync(TRIAL)) {
  console.error(`prove-red-silent-faults.js: no trial folder at ${TRIAL} — pass --trial "<fixtures folder>"`);
  process.exit(2);
}
/* `<…>/S4-generate/@latest` names the newest build in that folder. */
const resolve = (rel) => {
  if (!rel.endsWith('/@latest')) return rel;
  const dir = rel.slice(0, -'/@latest'.length), abs = path.join(TRIAL, dir);
  if (!fs.existsSync(abs)) return rel;
  const v = fs.readdirSync(abs).filter(n => fs.existsSync(path.join(abs, n, 'internal.svg'))).sort().pop();
  return v ? dir + '/' + v : rel;
};
for (const p of PAIRS) { p[1] = resolve(p[1]); p[2] = resolve(p[2]); }
for (const p of NOW_PASS) p[1] = resolve(p[1]);
const missing = [...PAIRS.flatMap(([, r, g]) => [r, g]), ...NOW_PASS.map(p => p[1])].filter(p => !fs.existsSync(path.join(TRIAL, p)));
if (missing.length) {
  console.error('prove-red-silent-faults.js: builds absent from the trial folder, so nothing can be proved:\n  ' + [...new Set(missing)].join('\n  '));
  process.exit(2);
}

const verdictOf = (rel, id) => {
  const r = checkBuild(path.join(TRIAL, rel));
  const c = r.checks.find(x => x.id === id);
  return { verdict: c.verdict, detail: c.why || (c.findings || []).map(f => f.label || f.route || f.badge || f.name || (f.a && f.a + ' / ' + f.b) || f.text || f.why).filter(Boolean).slice(0, 3).join(', ') };
};
const place = (rel) => { const s = rel.split('/'); return s[s.indexOf('Areas') + 1] + ' ' + s.slice(0, s.indexOf('Areas')).join('/'); };

let failures = 0;
console.log(`prove-red-silent-faults — every check red on its known-bad trial sheet, green on the fixed one\ntrial folder: ${TRIAL}\n`);
for (const [id, red, green, what] of PAIRS) {
  const r = verdictOf(red, id), g = verdictOf(green, id);
  const ok = r.verdict === 'fail' && g.verdict === 'pass';
  if (!ok) failures++;
  console.log(`${ok ? 'HELD' : 'FAIL'}  ${id}: ${what}`);
  console.log(`      red   ${place(red).padEnd(34)} ${r.verdict.toUpperCase()}${r.detail ? '  (' + r.detail + ')' : ''}`);
  console.log(`      green ${place(green).padEnd(34)} ${g.verdict.toUpperCase()}${g.detail ? '  (' + g.detail + ')' : ''}`);
}
let fixedFalse = 0;
for (const [id, rel, what] of NOW_PASS) {
  const v = verdictOf(rel, id), ok = v.verdict === 'pass';
  if (!ok) failures++; else fixedFalse++;
  console.log(`${ok ? 'HELD' : 'FAIL'}  ${id} no longer refuses: ${what}`);
  console.log(`      now   ${place(rel).padEnd(34)} ${v.verdict.toUpperCase()}${v.detail ? '  (' + v.detail + ')' : ''}`);
}
const checks = new Set(PAIRS.map(p => p[0]));
console.log(`\n${failures ? 'FAILED' : 'OK'} — ${PAIRS.length + NOW_PASS.length - failures} of ${PAIRS.length + NOW_PASS.length} held: ${PAIRS.length} red/green pairs over ${checks.size} checks, ${fixedFalse} of ${NOW_PASS.length} false refusals now passed`);
process.exit(failures ? 1 : 0);
