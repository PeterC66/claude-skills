#!/usr/bin/env node
// measure.mjs — the standing counts the codebase review compares between runs.
//
//   node assets/measure.mjs            # a table
//   node assets/measure.mjs --json     # the same numbers as JSON, for saving beside the review
//
// Run from this skill's folder, C:\Buses\claude-skills\review-bus-codebases.
// Reads three checkouts and writes nothing: buses-data, claude-skills (the engine)
// and busmaps (the public pipeline, site and worker). Their locations come from
// BUSES_DIR, SKILLS_DIR and BUSMAPS_DIR, or --buses / --skills / --busmaps, and only
// then from the laptop defaults printed below — the review itself counts laptop-path
// defaults as a finding, so this file states its own.
//
// SCOPE (2026-12-21). The review measures the NEW approach: the plan *Every English
// town, unattended*, in which busmaps builds the catalogue with the engine it pins.
// The portal (community-bus-maps) is frozen and retiring, so it is not measured at
// all. The engine population is what the town entry points reach (engine_version.js's
// engineFiles(), the hashed closure, which is the code a build runs) plus any Python
// in the engine that a busmaps file names. Everything else in the engine — the hand
// map tooling, the rollout and verify scripts, the satellite skills — is not used by
// the new approach and is not counted. buses-data's hand map folders (Areas/, Places/),
// its archive and its retired monthly refresh (_gtfs/) are not counted either.
//
// WHY NUMBERS. The 2026-09-01 review found that a refactor's rule had held for
// zero of the next thirteen commits, and the only reason anyone noticed was a
// count in a headline that no longer matched `wc -l`. Impressions do not drift
// visibly; counts do. Every number here was a finding in an earlier review, so a rise
// in any of them is a finding in the next one before a reviewer has read a line.
//
// These are MEASURES, not gates: nothing here exits non-zero on a count. The
// ratchet in make-bus-leaflet/tools/line-ratchet.js is the gate for the first
// group; the rest are the candidates for the next ratchets.
//
// EXIT CODES. 0 measured; 2 a checkout, the ratchet ledger or the engine's closure
// is missing. A wrong --skills path printed zeros and exited 0 until 2026-09-28
// (review G11): a count over nothing reads exactly like a count of nothing, so an
// absent subject is refused, per the conventions page's "a check that cannot find
// its subject must exit non-zero". assets/test-measure.mjs holds this file to that,
// and to the population rule below; it is `npm run test:measure` here and a gates.yml step.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// THE FLAGS ARE READ BY THE ENGINE'S OWN cli.js, NOT BY A READER OF THIS FILE'S OWN
// (codebase review 2026-10-11, R3 G20). Until then `--buses` given as the LAST
// argument yielded `undefined` and fell through to the laptop default without a
// word — a measurer silently measuring the wrong tree is the fault this file's
// exit-code paragraph above was written against, one flag over. cli.js is in the
// same repository at a fixed relative path, so it is loaded from here rather than
// from `--skills`, which is one of the flags being parsed. Its resolveBuses is flag,
// then env, then laptop; the busmaps checkout has no helper there, so resolveBusmaps
// below follows the same shape.
const requireCjs = createRequire(import.meta.url);
const CLI = requireCjs(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'make-bus-leaflet', 'assets', 'cli.js'));

const LAPTOP_BUSMAPS = 'C:/Buses/busmaps';

const read = (p) => fs.readFileSync(p, 'utf8');
const exists = (p) => fs.existsSync(p);
/*
 * EVERY POPULATION IS WHAT GIT TRACKS, never a walk of the disk (2026-09-28,
 * review R3 F23, R6 N13). A disk walk counts what happens to be lying in a
 * checkout: the 2026-09-14 review reported buses-data's laptop paths doubling in
 * eleven days, and the truth was a worktree left inside that repository, a
 * second copy of every file. `git ls-files` answers the question the review asks,
 * what is in the repository, and has no list to keep: a worktree, a build output
 * or a stray file is untracked, so it is not counted, wherever it is.
 */
function tracked(repo, sub, { exts, skip = [] }) {
  const r = spawnSync('git', ['-C', repo, 'ls-files', '-z', '--', sub], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) return [];
  return r.stdout.split('\0').filter(Boolean)
    .filter((rel) => exts.some((x) => rel.endsWith(x)))
    .filter((rel) => !rel.split('/').some((seg) => skip.includes(seg)))
    .map((rel) => path.join(repo, rel));
}
const isCheckout = (dir) => exists(dir) && spawnSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).status === 0;

const countLines = (p) => { const r = read(p).replace(/\r/g, ''); return r === '' ? 0 : (r.endsWith('\n') ? r.split('\n').length - 1 : r.split('\n').length); };
const countIn = (p, re) => (read(p).match(re) || []).length;
const filesMatching = (files, re) => files.filter(f => re.test(read(f)));

/*
 * THE ENGINE'S POPULATION: the files a town build runs. engine_version.js walks the
 * requires out of the six entry points and returns the closure (engineFiles()), so
 * the list is the engine's own and not a second one kept here. Refused, not empty,
 * when the closure cannot be read: a measure over no engine files would look measured.
 */
function engineClosure(ENGINE) {
  const ev = path.join(ENGINE, 'assets', 'engine_version.js');
  if (!exists(ev)) return { ok: false, why: `no engine_version.js at ${ev} — the engine's hashed closure is the population for the engine groups` };
  try {
    return { ok: true, files: requireCjs(ev).engineFiles(path.join(ENGINE, 'assets')) };
  } catch (e) {
    return { ok: false, why: `engine_version.js could not list the closure: ${e.message}` };
  }
}

/*
 * The measurement over three checkouts, as a function the test can call.
 * Returns `{ ok: true, result }`, or `{ ok: false, why }` when a checkout, the
 * ratchet ledger or the engine's closure is missing; the CLI turns that into exit 2.
 */
export function measure({ BUSES, SKILLS, BUSMAPS, now = new Date() }) {
  for (const [name, dir, flag] of [['buses-data', BUSES, 'buses'], ['claude-skills', SKILLS, 'skills'], ['busmaps', BUSMAPS, 'busmaps']]) {
    if (!isCheckout(dir)) return { ok: false, why: `${name}: ${dir} is not a git checkout — pass --${flag} or set its variable` };
  }
  const ENGINE = path.join(SKILLS, 'make-bus-leaflet');
  const ledgerPath = path.join(ENGINE, 'tools', 'line-ratchet.json');
  if (!exists(ledgerPath)) return { ok: false, why: `no ratchet ledger at ${ledgerPath} — the sizes group would be empty and look measured` };
  const closure = engineClosure(ENGINE);
  if (!closure.ok) return closure;

  const m = {};   // group -> { metric: value }
  const note = {}; // metric -> what it means, for the table

  // ---- the populations ------------------------------------------------------------
  // Engine JS: the closure. Engine Python: the .py files under assets/ whose name a
  // busmaps file mentions (sample_build.py, draft_town.py, osm_index.py, naptan_build.py,
  // gtfs_build.py and whatever else the build calls). A join against the disk, so a
  // Python file the new approach stops naming drops out of the count by itself.
  const busmapsCode = tracked(BUSMAPS, '.', { exts: ['.js', '.mjs', '.py'], skip: ['fixtures', '__pycache__', 'node_modules'] });
  const busmapsText = tracked(BUSMAPS, '.', { exts: ['.js', '.mjs', '.py', '.yml', '.md', '.json'], skip: ['__pycache__', 'node_modules'] })
    .map(read).join('\n');
  const engineJs = closure.files.map((n) => path.join(ENGINE, 'assets', n));
  const enginePy = tracked(SKILLS, 'make-bus-leaflet/assets', { exts: ['.py'] })
    .filter((f) => busmapsText.includes(path.basename(f)));
  const engineUsed = [...engineJs, ...enginePy];

  // ---- 1. sizes the ratchet holds ---------------------------------------------
  m.sizes = {};
  const ledger = JSON.parse(read(ledgerPath));
  for (const rel of Object.keys(ledger.files)) {
    const abs = path.join(ENGINE, rel);
    m.sizes[path.basename(rel)] = exists(abs) ? countLines(abs) : null;
  }
  note.sizes = 'lines; the ratchet ceilings are in make-bus-leaflet/tools/line-ratchet.json';

  // ---- 2. helper copies ----------------------------------------------------------
  m.copies = {
    'parseArgs bodies (engine files a build runs)': filesMatching(engineUsed, /function\s+parseArgs\s*\(/).length,
    'esc() definitions (engine files a build runs)': filesMatching(engineJs, /(^|\n)\s*(function\s+esc\s*\(|const\s+esc\s*=)/).length,
    'findSheets definitions (engine files a build runs)': filesMatching(engineUsed, /function\s+findSheets\s*\(/).length,
    'wcag luminance implementations (engine files a build runs)': filesMatching(engineJs, /0\.2126|0\.7152/).length,
  };
  note.copies = 'independent implementations among the files the new approach runs; each should fall to one';

  // ---- 3. the laptop as a dependency -------------------------------------------
  const laptop = /u3a St Ives|C:\/Buses\/|C:\\Buses\\|C:\/Claude\/|C:\\Claude\\/;
  // Retired code is not counted: `_gtfs/` holds the old monthly refresh, retired on
  // 4 December 2026 by _gtfs/refresh-retired.json (plan item 10 deletes it). Areas/ and
  // Places/ are the hand maps, which the new approach does not read.
  const busesCode = tracked(BUSES, '.', { exts: ['.js', '.mjs', '.py', '.ps1'], skip: ['Areas', 'Places', '_archive', '_gtfs', 'Temp'] });
  // Two counts per repo, because the 2026-09-03 run found the first one RISING for a
  // reason that was a virtue: the conventions pages require every script's header to
  // say which folder it runs from, and that folder is the laptop's. A path in a comment
  // is a documented default; a path on a code line is a fallback that runs. Only the
  // second is the finding, so it is measured on its own. A code line is one not starting
  // with //, #, * or /*.
  const codeLineNames = (p) => read(p).split(/\r?\n/).some(l => laptop.test(l) && !/^\s*(\/\/|#|\*|\/\*)/.test(l));
  // A THIRD LINE, FOR A HOME THAT IS NOT THERE (2026-10-11). A path naming a folder that
  // DOES NOT EXIST on this disk is the old home after a move, and a move leaves it with
  // every count above unchanged. The home is the drive plus the first two folders,
  // tested with existsSync, so the line is a measurement of THIS disk and reads as zero
  // on a machine that has none of them.
  const homeOf = (token) => token.replace(/\\\\/g, '/').replace(/\\/g, '/').split('/').slice(0, 3).join('/');
  const namesAbsentHome = (p) => read(p).split(/\r?\n/).some(l => laptop.test(l)
    && [...l.matchAll(/[A-Za-z]:(?:\\\\|[\\/])[^\s'"`)\]|,;]*/g)].some(mt => !exists(homeOf(mt[0]))));
  m.laptopPaths = {
    'files naming the laptop path (buses-data code)': filesMatching(busesCode, laptop).length,
    'files naming the laptop path (engine files a build runs)': filesMatching(engineUsed, laptop).length,
    'files naming the laptop path (busmaps code)': filesMatching(busmapsCode, laptop).length,
    '  ...of which on a CODE line (buses-data)': busesCode.filter(codeLineNames).length,
    '  ...of which on a CODE line (engine files a build runs)': engineUsed.filter(codeLineNames).length,
    '  ...of which on a CODE line (busmaps)': busmapsCode.filter(codeLineNames).length,
    '  ...of which name a home ABSENT from this disk (buses-data)': busesCode.filter(namesAbsentHome).length,
    '  ...of which name a home ABSENT from this disk (engine files a build runs)': engineUsed.filter(namesAbsentHome).length,
    '  ...of which name a home ABSENT from this disk (busmaps)': busmapsCode.filter(namesAbsentHome).length,
  };
  note.laptopPaths = 'files containing the laptop path anywhere, then only on a code line (a header comment naming the folder to run from is the convention, not a finding), then naming a home this disk does not have (a move\'s leftovers; measured on this machine)';

  // ---- 4. test wiring -----------------------------------------------------------
  const engineTests = tracked(SKILLS, 'make-bus-leaflet/test', { exts: ['.test.js'] });
  const engineTools = tracked(SKILLS, 'make-bus-leaflet/tools', { exts: ['.js', '.py'] });
  const enginePkg = exists(path.join(ENGINE, 'package.json')) ? JSON.parse(read(path.join(ENGINE, 'package.json'))) : { scripts: {} };
  // busmaps tests: unittest discovers test_*.py under tests/ (tests.yml runs it), and the
  // report Worker's *.test.mjs runs by name. A file in either place that no workflow runs
  // is the finding; the join is read from busmaps' own workflows. What sits under
  // tests/fixtures/ is data a test reads, so it is neither.
  const busmapsWorkflowText = tracked(BUSMAPS, '.github/workflows', { exts: ['.yml'] }).map(read).join('\n');
  const busmapsTestPy = tracked(BUSMAPS, 'tests', { exts: ['.py'] }).filter(f => !/[\\/]fixtures[\\/]/.test(f));
  const unittestFiles = busmapsTestPy.filter(f => /[\\/]test_[^\\/]+\.py$/.test(f));
  const harnessFiles = busmapsTestPy.filter(f => !/[\\/]test_[^\\/]+\.py$/.test(f));
  const workerTests = tracked(BUSMAPS, 'worker', { exts: ['.test.mjs'] });
  const unrunFiles = [...harnessFiles, ...workerTests].filter(f => !busmapsWorkflowText.includes(path.basename(f)));
  m.testWiring = {
    ...wiringVerdict(SKILLS),
    'engine tools/* files': engineTools.filter(f => !/branch-coverage\./.test(path.basename(f))).length,
    'engine tests requiring ../assets/ directly': filesMatching(engineTests, /require\(['"]\.\.\/assets\//).length,
    'engine test files': engineTests.length,
    "engine npm scripts invoking 'python ' (CI uses python3)": Object.values(enginePkg.scripts || {}).filter(s => /^python /.test(String(s))).length,
    'busmaps unittest files (tests/test_*.py)': unittestFiles.length,
    'busmaps test files no workflow runs (tests/ harnesses, worker/*.test.mjs)': unrunFiles.length,
  };
  note.testWiring = 'what runs where; every "not in" and "no workflow runs" should be zero, and every declared exception has a written reason in check-wiring.js';

  // ---- 5. swallowed errors in the generators -------------------------------------
  // The generators the build runs. A generator in the closure is measured; one that
  // is not (the hand-map generators) is not, so the label counts what is there.
  const gens = engineJs.filter(f => /^(gen_|diagram_|schematize_)/.test(path.basename(f)));
  m.errors = {
    [`empty catch blocks (${gens.length} generators the build runs)`]: gens.reduce((n, f) => n + countIn(f, /catch\s*(\(\s*\w*\s*\))?\s*\{\s*\}/g), 0),
    'bare except: (engine Python a build runs)': enginePy.reduce((n, f) => n + countIn(f, /^\s*except\s*:/gm), 0),
  };
  note.errors = 'places a fault is discarded';

  // Local date, not toISOString(): a run after 23:00 BST would otherwise be dated yesterday.
  const today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  return { ok: true, result: { measured: today, roots: { BUSES, SKILLS, BUSMAPS }, groups: m }, note };
}

/*
 * WHETHER EVERY ENGINE TOOL RUNS IN CI is check-wiring.js's question, and this
 * asks it rather than answering it again (2026-09-28, review R2 N37). When a measurer
 * and a gate disagree about a join, the gate enumerates both sides. null when the
 * checkout has no check-wiring.js, or the gate's answer cannot be read.
 */
function wiringVerdict(SKILLS) {
  const cw = path.join(SKILLS, 'make-bus-leaflet', 'tools', 'check-wiring.js');
  const keys = ['check-wiring.js findings (should be 0)', 'scripts declared not in CI, each with a reason (check-wiring.js)'];
  if (!exists(cw)) return { [keys[0]]: null, [keys[1]]: null };
  const r = spawnSync(process.execPath, [cw, '--json'], { cwd: path.dirname(path.dirname(cw)), encoding: 'utf8', maxBuffer: 1 << 26 });
  let j = null;
  try { j = JSON.parse(r.stdout); } catch { /* reported as null below: an answer we could not read is not a zero */ }
  if (!j) return { [keys[0]]: null, [keys[1]]: null };
  return {
    [keys[0]]: (j.findings || []).length,
    [keys[1]]: Object.values(j.notInCi || {}).reduce((n, o) => n + Object.keys(o).length, 0),
  };
}

// The busmaps checkout: `--busmaps`, then `BUSMAPS_DIR`, then the laptop.
function resolveBusmaps(args = {}, env = process.env) {
  if (args.busmaps === true) CLI.die('--busmaps needs a path');
  return path.resolve((typeof args.busmaps === 'string' && args.busmaps) || env.BUSMAPS_DIR || LAPTOP_BUSMAPS);
}

// ---- the command line ---------------------------------------------------------
function main() {
  const argv = process.argv.slice(2);
  const args = CLI.parseArgs(argv);
  const BUSES = CLI.resolveBuses(args);
  const BUSMAPS = resolveBusmaps(args);
  // The skills checkout defaults to the one THIS FILE is in — two folders up — which
  // is the one default here that is not a laptop path, because it is not a path at all.
  if (args.skills === true) CLI.die('--skills needs a path');
  const SKILLS = path.resolve(args.skills || process.env.SKILLS_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
  const out = measure({ BUSES, SKILLS, BUSMAPS });
  if (!out.ok) { console.error('measure.mjs: ' + out.why); process.exit(2); }
  const { result, note } = out;
  if (argv.includes('--json')) { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); return; }
  console.log('codebase-review measures, ' + result.measured);
  console.log('  buses-data ' + BUSES + '\n  claude-skills ' + SKILLS + '\n  busmaps ' + BUSMAPS + '\n');
  for (const [g, metrics] of Object.entries(result.groups)) {
    console.log(g + '  (' + (note[g] || '') + ')');
    const w = Math.max(...Object.keys(metrics).map(k => k.length));
    for (const [k, v] of Object.entries(metrics)) console.log('  ' + k.padEnd(w) + '  ' + (v == null ? '-' : v));
    console.log('');
  }
  console.log('Save with --json beside the review documents and diff against the previous run.');
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
