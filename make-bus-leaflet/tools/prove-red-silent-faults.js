#!/usr/bin/env node
/*
 * prove-red-silent-faults.js — each silent-fault check (assets/silent_faults.js) run on
 * the trial sheet that showed its fault, where it must FAIL, and on the sheet where the
 * fault was fixed, where it must PASS (buses-data plan "Every English town,
 * unattended", test T6: "each check is seen red on a known-bad sheet, then green on the
 * fixed one").
 *
 * The sheets are the trial's own builds, which are not in any repository: they live in
 * the scratch roots of buses-data's `.claude/worktrees/phase1-zero-touch` worktree
 * (`_phase1b/` the re-run of 28 November, `_phase1c/` T1, `_phase1f/` T3, `_phase1g/`
 * one box, `_phase1i/` T3a and #422). So this runs on the laptop that holds them and not
 * in CI; test/silent_faults.test.js proves the same checks on synthetic builds there.
 *
 * Two faults were never fixed in the engine — Cirencester's 54 and X54 still have no
 * spoke, East Rainton's external sheet is still empty — so their green side is a clean
 * sheet of another place, a CONTROL, and the table says so rather than calling it a fix.
 *
 * Run from make-bus-leaflet (one optional argument):
 *     node tools/prove-red-silent-faults.js
 *     node tools/prove-red-silent-faults.js --trial "<the phase1-zero-touch worktree>"
 * `--trial` defaults to `<buses>/.claude/worktrees/phase1-zero-touch`, where <buses> is
 * resolved as every engine tool resolves it (--buses, BUSES_DIR, the laptop default).
 * Exit 0 every pair held, 1 one did not, 2 the trial folder or a named build is absent.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { checkBuild } = require('../assets/silent_faults');
const { parseArgs, resolveBuses } = require('../assets/cli');

const a = parseArgs(process.argv.slice(2));
const TRIAL = typeof a.trial === 'string' ? a.trial
  : path.join(resolveBuses({ buses: typeof a.buses === 'string' ? a.buses : undefined }), '.claude', 'worktrees', 'phase1-zero-touch');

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
];

if (!fs.existsSync(TRIAL)) {
  console.error(`prove-red-silent-faults.js: no trial folder at ${TRIAL} — pass --trial "<the phase1-zero-touch worktree>"`);
  process.exit(2);
}
const missing = PAIRS.flatMap(([, r, g]) => [r, g]).filter(p => !fs.existsSync(path.join(TRIAL, p)));
if (missing.length) {
  console.error('prove-red-silent-faults.js: builds absent from the trial folder, so nothing can be proved:\n  ' + [...new Set(missing)].join('\n  '));
  process.exit(2);
}

const verdictOf = (rel, id) => {
  const r = checkBuild(path.join(TRIAL, rel));
  const c = r.checks.find(x => x.id === id);
  return { verdict: c.verdict, detail: c.why || (c.findings || []).map(f => f.label || f.route || f.badge || f.name || f.why).filter(Boolean).slice(0, 3).join(', ') };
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
const checks = new Set(PAIRS.map(p => p[0]));
console.log(`\n${failures ? 'FAILED' : 'OK'} — ${PAIRS.length - failures} of ${PAIRS.length} pairs held, over ${checks.size} checks`);
process.exit(failures ? 1 : 0);
