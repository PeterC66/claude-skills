#!/usr/bin/env node
// test-measure.mjs — the measurer's test (codebase review 2026-09-28, Tier 1.5; rebuilt 2026-12-21).
//
//   npm run test:measure        (from C:\Buses\claude-skills\review-bus-codebases)
//
// measure.mjs had never had a test, and on the fifth run three of its faults
// were found by hand: a wrong path printed zeros and exited 0 (G11), a disk walk
// counted whatever was lying in a checkout, and a substring count disagreed with
// the gate built to answer the same question. Each case below is one of those, or
// one of the 2026-12-21 population rules, against scratch git repositories; no real
// checkout is read except the engine's own engine_version.js and line_endings.js,
// which are copied in so the closure can be listed. Exit 0 all passed, 1 a case failed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MEASURE = path.join(HERE, 'measure.mjs');
const ENGINE_ASSETS = path.join(HERE, '..', '..', 'make-bus-leaflet', 'assets');
const { measure } = await import('./measure.mjs');

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ✓ ${name}`);
  else { failures++; console.error(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'measure-test-'));
const git = (dir, ...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
function repo(name, files) {
  const dir = path.join(scratch, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  for (const [rel, text] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  git(dir, 'add', '-A');
  return dir;
}
const LAPTOP = "const X = 'C:/u3a St Ives/Using AI/Buses';\n";
// The six town entry points, as stubs with no requires: the closure is then exactly these.
const ENTRIES = ['gen_internal.js', 'gen_external_radial.js', 'icons.js', 'lane_normals.js', 'diagram_internal.js', 'schematize_internal.js'];
const engineStubs = Object.fromEntries(ENTRIES.map((f) => [`make-bus-leaflet/assets/${f}`, "'use strict';\n"]));

const BUSES = repo('buses', { 'tool.mjs': LAPTOP, '.claude/hook.mjs': LAPTOP, '_gtfs/refresh.ps1': LAPTOP, 'Areas/x/old.mjs': LAPTOP });
const SKILLS = repo('skills', {
  ...engineStubs,
  'make-bus-leaflet/assets/engine_version.js': fs.readFileSync(path.join(ENGINE_ASSETS, 'engine_version.js'), 'utf8'),
  'make-bus-leaflet/assets/line_endings.js': fs.readFileSync(path.join(ENGINE_ASSETS, 'line_endings.js'), 'utf8'),
  'make-bus-leaflet/assets/a.js': 'one\ntwo\nthree\n',
  'make-bus-leaflet/assets/hand_only.js': LAPTOP,   // not in the closure and named by no busmaps file: not counted
  'make-bus-leaflet/assets/sample_build.py': 'import sys\ntry:\n  pass\nexcept:\n  pass\n',
  'make-bus-leaflet/tools/line-ratchet.json': JSON.stringify({ files: { 'assets/a.js': 3 } }),
  'make-bus-leaflet/package.json': JSON.stringify({ scripts: {} }),
});
const BUSMAPS = repo('busmaps', {
  'pipeline/build.py': 'import subprocess  # runs sample_build.py\n',
  'pipeline/notes.py': LAPTOP,        // busmaps code naming the laptop, on a code line
  'tests/test_one.py': 'pass\n',      // discovered by unittest
  'tests/prove_red.py': 'pass\n',     // a harness no workflow names
  'tests/fixtures/site/engine/draft_town.py': 'pass\n',     // a stand-in a test reads, not a harness
  'worker/report.test.mjs': 'x\n',    // run by name in tests.yml
  '.github/workflows/tests.yml': 'run: python -I -m unittest discover -s tests\n      run: node --test worker/report.test.mjs\n',
});
// Written AFTER `git add`, so untracked: a stray file, and a second copy of the
// repository the way a worktree left inside it is one.
fs.writeFileSync(path.join(BUSES, 'stray.mjs'), LAPTOP);
fs.mkdirSync(path.join(BUSES, 'nested-worktree'), { recursive: true });
fs.writeFileSync(path.join(BUSES, 'nested-worktree', 'tool.mjs'), LAPTOP);

const cli = (...a) => spawnSync(process.execPath, [MEASURE, ...a], { encoding: 'utf8' });

console.log('an absent subject is refused, never measured as zero');
{
  const r = cli('--buses', BUSES, '--skills', path.join(scratch, 'no-such-dir'), '--busmaps', BUSMAPS);
  check('a missing checkout exits 2', r.status === 2, `status ${r.status}`);
  check('and says which one', /claude-skills/.test(r.stderr), r.stderr.trim());
  const plain = path.join(scratch, 'not-a-repo');
  fs.mkdirSync(plain);
  check('a folder that is not a git checkout exits 2', cli('--buses', plain, '--skills', SKILLS, '--busmaps', BUSMAPS).status === 2);
  const noLedger = repo('skills-no-ledger', { 'make-bus-leaflet/assets/a.js': 'x\n' });
  const r2 = cli('--buses', BUSES, '--skills', noLedger, '--busmaps', BUSMAPS);
  check('a missing ratchet ledger exits 2', r2.status === 2, `status ${r2.status}`);
  check('and names the ledger', /ledger/.test(r2.stderr), r2.stderr.trim());
  const noClosure = repo('skills-no-closure', { 'make-bus-leaflet/tools/line-ratchet.json': JSON.stringify({ files: {} }) });
  const r3 = cli('--buses', BUSES, '--skills', noClosure, '--busmaps', BUSMAPS);
  check('an engine with no engine_version.js exits 2 rather than measuring an empty engine', r3.status === 2, `status ${r3.status}`);
  check('a complete set measures and exits 0', cli('--buses', BUSES, '--skills', SKILLS, '--busmaps', BUSMAPS, '--json').status === 0);
}

console.log('the population is what git tracks, and what the new approach runs');
{
  const out = measure({ BUSES, SKILLS, BUSMAPS });
  check('measure() answers', out.ok, out.why);
  const lp = out.ok ? out.result.groups.laptopPaths : {};
  check('two tracked buses-data files name the laptop (one under .claude/); the untracked two do not count',
    lp['files naming the laptop path (buses-data code)'] === 2, `got ${lp['files naming the laptop path (buses-data code)']}`);
  check('the retired _gtfs/ and the hand Areas/ folder are not counted',
    lp['files naming the laptop path (buses-data code)'] === 2);
  check('a hand-only engine file naming the laptop is not counted; the closure and a busmaps-named file are',
    lp['files naming the laptop path (engine files a build runs)'] === 0, `got ${lp['files naming the laptop path (engine files a build runs)']}`);
  check('busmaps code naming the laptop on a code line is counted there',
    lp['  ...of which on a CODE line (busmaps)'] === 1, `got ${lp['  ...of which on a CODE line (busmaps)']}`);
  check('the buses-data laptop files name a home ABSENT from this disk',
    lp['  ...of which name a home ABSENT from this disk (buses-data)'] === 2, `got ${lp['  ...of which name a home ABSENT from this disk (buses-data)']}`);
  check('the ledger\'s file is sized', out.ok && out.result.groups.sizes['a.js'] === 3);
  const tw = out.ok ? out.result.groups.testWiring : {};
  check('the busmaps unittest file is counted', tw['busmaps unittest files (tests/test_*.py)'] === 1, `got ${tw['busmaps unittest files (tests/test_*.py)']}`);
  check('the harness no workflow names is counted, the worker test run by name is not',
    tw['busmaps test files no workflow runs (tests/ harnesses, worker/*.test.mjs)'] === 1, `got ${tw['busmaps test files no workflow runs (tests/ harnesses, worker/*.test.mjs)']}`);
  const er = out.ok ? out.result.groups.errors : {};
  check('a bare except in an engine Python file the build names is counted',
    Object.values(er).includes(1), JSON.stringify(er));
}

console.log('the flags are cli.js\'s and busmaps\': a flag with no value is refused, not defaulted');
{
  // Until 2026-10-11 a trailing `--buses` read as undefined and fell through to the
  // laptop default without a word (review R3 G20).
  const r = cli('--skills', SKILLS, '--busmaps', BUSMAPS, '--buses');
  check('a trailing --buses exits 2', r.status === 2, `exit ${r.status}`);
  check('…and says which flag wanted a path', /--buses needs a path/.test(r.stderr || ''), (r.stderr || '').trim());
  const r2 = cli('--skills', SKILLS, '--buses', BUSES, '--busmaps');
  check('a trailing --busmaps exits 2 and says so', r2.status === 2 && /--busmaps needs a path/.test(r2.stderr || ''), (r2.stderr || '').trim());
}

console.log('the wiring answer is check-wiring.js\'s, and absent is not zero');
{
  const out = measure({ BUSES, SKILLS, BUSMAPS });
  const tw = out.ok ? out.result.groups.testWiring : {};
  check('no check-wiring.js in the checkout gives null findings, not 0', tw['check-wiring.js findings (should be 0)'] === null, `got ${tw['check-wiring.js findings (should be 0)']}`);
  check('the substring count over gates.yml is gone', !Object.keys(tw).some((k) => /in no gates\.yml step/.test(k)));
  check('the portal\'s npm test keys are gone with the portal', !Object.keys(tw).some((k) => /portal/.test(k)));
}

fs.rmSync(scratch, { recursive: true, force: true });
if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nall measure checks passed');
