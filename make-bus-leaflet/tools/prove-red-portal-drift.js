#!/usr/bin/env node
/*
 * prove-red-portal-drift.js — the board's VENDORING verdict, falsified against a
 * synthetic portal repository built here, in the OS temp dir.
 *
 * WHY THIS FILE EXISTS (OA-200). Until 2026-08-31 `portalDrift()` in status.js
 * compared each skill source against the portal's WORKING TREE, so its verdict
 * was a claim about whichever branch a mutable local checkout happened to be on.
 * On 2026-08-31 it reported
 *
 *     DRIFTED  gen_internal.js -> engine\place\gen_internal.js
 *
 * while `main` was perfectly in sync. The checkout sat on a feature branch cut
 * before the re-vendor merged. The named file was the place generator, the skill
 * change was OA-175's exitCaption(), and the consequence a reader would have seen
 * is the live place engine printing `to X` on both tails of a one-way loop —
 * which is the CORR-001 correspondent's first point, in writing, about a
 * published sheet. A re-vendor PR was one command from being opened, and the only
 * thing that stopped it was a second tool disagreeing.
 *
 * WHAT IT PROVES, AND WHY A SYNTHETIC PORTAL. The claim under test is about the
 * relationship between three trees — the skill source, a named git ref, and a
 * working tree — and the real portal can only ever be in one of those states at a
 * time. So the portal here is BUILT: a git repository holding a manifest and two
 * vendored copies, with `refs/remotes/origin/main` written by hand, which is
 * enough for `git rev-parse --verify origin/main` and `git show origin/main:...`
 * to answer exactly as they do against the real one. Nothing under
 * C:\Buses\community-bus-maps is read, written or checked out.
 *
 * AND SINCE 2026-09-21 IT COVERS THE FIXTURE COPY TOO (buses-data OA-419). The
 * portal vendors two things out of two different repositories: the ENGINE, from
 * the skill tree, and buses-data's GATE FIXTURES, under `gate-fixtures/`. The
 * board asked the first and not the second, so a re-stamp that recut an area
 * fixture read exit 0 on the laptop and went red on the next push to buses-data —
 * the repository that bills. The same three trees, the same one decision, and the
 * last three cases below are that day: in step, BEHIND, and the branch-only
 * re-vendor that made two instruments disagree in the same ten minutes.
 *
 * THE PAIR THAT IS THE ROW. Case 2 puts a STALE file in the checkout while
 * `origin/main` is current, and requires the board to stay GREEN and to name the
 * branch it did not read; case 6 does the population half, adding an unlisted .js
 * on a branch only. Both were red before 2026-08-31 and neither can be caught by
 * exit code alone, which is why every case asserts the rows and the source line
 * rather than the colour.
 *
 * AND SINCE 2026-09-22 (OA-422) A THIRD SHAPE: a re-vendor that merges straight
 * onto `origin/main`, with no branch left behind to name, used to be DRIFTED the
 * instant it landed — four reds under unrelated commit subjects on 2026-09-20/21,
 * each cleared only by the next thing that happened to touch the pin. The three
 * `(OA-422)` cases give that merge the same grace a pushed branch has always had,
 * dated from when the mismatching bytes themselves last changed on `origin/main`,
 * and the control beside the older pair proves it still reddens once that grace
 * runs out.
 *
 * Run it from make-bus-leaflet (no placeholders):
 *     npm run test:prove-red-portal-drift
 *     node tools/prove-red-portal-drift.js --keep    leave the scratch repos on disk
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scratchDir } = require('../assets/scratch');

const SK = path.join(__dirname, '..');
const ASSETS = path.join(SK, 'assets');
const STATUS = path.join(ASSETS, 'status.js');
const KEEP = process.argv.includes('--keep');
/* --keep means the scratch is EVIDENCE: switch off scratch.js's exit sweep, or
 * the paths printed below would name directories that no longer exist. */
if (KEEP) require('../assets/scratch').keepScratch();

/* The two real skill files the synthetic manifest points at. They are named by
 * the manifest's `source`, which status.js resolves under …/.claude/skills — so
 * these must be paths that genuinely exist, or every case reads MISSING and the
 * harness proves nothing about drift. Small files, deliberately: each one is
 * copied into two commits. */
const SOURCE_A = 'make-bus-leaflet/assets/qr.js';
const SOURCE_B = 'make-bus-leaflet/assets/line_endings.js';
const SKILL_ROOT = path.resolve(SK, '..');           // …/.claude/skills

function git(dir, args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function manifest(files) {
  return JSON.stringify({
    _comment: ['A synthetic manifest built by tools/prove-red-portal-drift.js.'],
    skillRootDefault: SKILL_ROOT.replace(/\\/g, '/'),
    files,
  }, null, 2);
}

/* The fixture the OA-419 cases move. One file is enough: the claim under test is
 * about WHICH TREE is compared, not about how many files differ, and a second
 * file would only make the assertions longer. The town name is deliberately not a
 * real one, so a case can never accidentally read the estate. */
const VENDORED_FIXTURE_DIR = 'gate-fixtures';
const FIXTURE_TOWN = 'Harness Town';
const AREA_ORPHAN = 'No Such Harness Town';
const FIXTURE_FILE = 'complexity.json';
const FIXTURE_CURRENT = '{"labels": 2}\n';
const FIXTURE_OLD = '{"labels": 1}\n';

const VENDORED = [
  { path: 'qr.js', kind: 'vendored', source: SOURCE_A, vendoredOn: '2026-08-31' },
  { path: 'place/line_endings.js', kind: 'vendored', source: SOURCE_B, vendoredOn: '2026-08-31' },
  { path: 'wrapper.js', kind: 'portal-owned', reason: 'a portal wrapper with no counterpart in the skills' },
];

/* THE UN-VENDOR ROW (buses-data OA-472). A file origin/main vendors whose skill
 * source is GONE — the only state in which status.js asks whether some branch is
 * removing it. The source path is deliberately one that does not exist. */
const GONE = { path: 'gone.js', kind: 'vendored', source: 'make-bus-leaflet/assets/oa472-no-such-source.js', vendoredOn: '2026-09-25' };

/* THE ADDED ROW (buses-data OA-487). A file an engine change ADDED after the pin:
 * the portal vendors it, and the pinned checkout has no source for it at all. The
 * source path is deliberately one that does not exist here; skillsRepo({ added })
 * decides whether some claude-skills commit after the pin ever had these bytes. */
const ADDED = { path: 'added.js', kind: 'vendored', source: 'make-bus-leaflet/assets/oa487-added-after-pin.js', vendoredOn: '2026-09-27' };
const ADDED_BYTES = Buffer.from('// a module an engine change added after the pin\n');

/* Commit with a CONTROLLED date. The grace rule is the only part of the
 * vendoring row that contains a judgement about time, so the harness has to be
 * able to put a commit on either side of the boundary. Both variables are set
 * because git takes the committer date for `%(committerdate)`, which is what
 * status.js sorts and ages by, and leaving the author date alone would make the
 * fixture describe two different moments. */
function commitAged(dir, message, ageHours) {
  const when = new Date(Date.now() - ageHours * 3600 * 1000).toISOString();
  execFileSync('git', ['commit', '--quiet', '-m', message], {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when },
  });
}

/* Build a synthetic portal. `mainStale` decides what is committed on the ref the
 * board reads; `branch` puts the checkout somewhere else afterwards; `revendorRef`
 * pushes a re-vendor to a remote-tracking ref that is NOT the one the verdict is
 * about, which is the open-PR window. Every knob is one of the trees the row is
 * about, and nothing here touches the real portal.
 *
 * `mainStaleAgeHours` (OA-422) dates the commit that puts the stale content on
 * `main` itself. It defaults to long past the grace window, because every case
 * that predates OA-422 means "this drift has sat here, settled, forever" and
 * must keep reading DRIFTED — only the cases that explicitly name a young age
 * are testing the new merge-lands-with-grace behaviour. */
function portalRepo({ mainStale = false, mainStaleAgeHours = 999, branch = null, branchStale = false,
                      unlistedOnMain = false, unlistedOnBranch = false,
                      worktreeCurrent = false, noGit = false,
                      revendorRef = null, revendorAgeHours = 0, revendorStale = false,
                      behindRef = null, behindAgeHours = 18,
                      squashedRef = null, squashedAgeHours = 48,
                      unvendor = null, unvendorAgeHours = 0, added = false,
                      fixtureOnMain = null, fixtureOnBranch = null, areaOrphanOnMain = false } = {}) {
  const dir = scratchDir('prove-red-portal-drift-');
  const engine = path.join(dir, 'engine');
  fs.mkdirSync(path.join(engine, 'place'), { recursive: true });

  /* THE VENDORED FIXTURE COPY (buses-data OA-419). The same three trees as the
   * engine rows above, about a different file: `gate-fixtures/` holds this
   * repository's copy of buses-data's `_portal-fixture` folders, and buses-data's
   * own gates.yml asks whether it has fallen behind by checking this repository
   * out at its DEFAULT BRANCH. So a re-vendor sitting on a branch is not an
   * answer, and the only reading that predicts the push is the ref's. */
  const fixtureFile = path.join(dir, VENDORED_FIXTURE_DIR, 'Areas', '_portal-fixture', FIXTURE_TOWN, FIXTURE_FILE);
  const writeFixture = (body) => {
    if (body === null) return;
    fs.mkdirSync(path.dirname(fixtureFile), { recursive: true });
    fs.writeFileSync(fixtureFile, body);
  };

  const current = (rel) => fs.readFileSync(path.join(SKILL_ROOT, rel));
  const stale = (rel) => Buffer.concat([current(rel), Buffer.from('\n// a line the source does not have\n')]);

  /* `withGone` puts the OA-472 row and its file into the tree; off, both are absent.
   * `added` (OA-487) does the same for the ADDED row, on every tree this builds. */
  const writeTree = ({ staleA, unlisted, withGone = false }) => {
    fs.writeFileSync(path.join(engine, 'vendored.json'),
      manifest([...VENDORED, ...(withGone ? [GONE] : []), ...(added ? [ADDED] : [])]));
    if (added) fs.writeFileSync(path.join(engine, ADDED.path), ADDED_BYTES);
    const gone = path.join(engine, GONE.path);
    if (withGone) fs.writeFileSync(gone, '// vendored on main, its skill source since removed\n');
    else if (fs.existsSync(gone)) fs.rmSync(gone);
    fs.writeFileSync(path.join(engine, 'qr.js'), staleA ? stale(SOURCE_A) : current(SOURCE_A));
    fs.writeFileSync(path.join(engine, 'place', 'line_endings.js'), current(SOURCE_B));
    fs.writeFileSync(path.join(engine, 'wrapper.js'), '// portal-owned\n');
    const extra = path.join(engine, 'extra.js');
    if (unlisted) fs.writeFileSync(extra, '// a vendored file nobody listed\n');
    else if (fs.existsSync(extra)) fs.rmSync(extra);
  };

  if (noGit) { writeTree({ staleA: mainStale, unlisted: unlistedOnMain }); writeFixture(fixtureOnMain); return dir; }

  git(dir, ['init', '--quiet']);
  git(dir, ['config', 'user.email', 'harness@example.invalid']);
  git(dir, ['config', 'user.name', 'prove-red-portal-drift']);
  git(dir, ['checkout', '--quiet', '-b', 'main']);
  /* A BRANCH THAT IS MERELY BEHIND (OA-422, 2026-09-23). `main` first holds
   * the source's bytes, a branch is cut there that touches only a portal-owned
   * file, and then `main` moves the vendored file on. The branch still holds
   * the source's bytes without ever having re-vendored anything — the shape of
   * portal PR #333, a dependabot bump named as the re-vendor that reddened
   * buses-data's main on 2026-09-23. */
  if (behindRef) {
    writeTree({ staleA: false, unlisted: false });
    git(dir, ['add', '-A']);
    commitAged(dir, 'main before it moved the vendored file', behindAgeHours + 1);
    git(dir, ['checkout', '--quiet', '-b', behindRef]);
    fs.writeFileSync(path.join(engine, 'wrapper.js'), '// portal-owned, bumped by a dependency PR\n');
    git(dir, ['add', '-A']);
    commitAged(dir, 'a dependency bump that never touches the engine', behindAgeHours);
    git(dir, ['update-ref', 'refs/remotes/origin/' + behindRef, git(dir, ['rev-parse', 'HEAD'])]);
    git(dir, ['checkout', '--quiet', 'main']);
  }
  /* A BRANCH ALREADY SQUASH-MERGED (OA-479, 2026-09-27). A re-vendor branch
   * carries the source's bytes, `main` lands the same bytes as its own squash
   * commit, and `main` then moves the file on. The branch is deleted on origin
   * but this checkout never pruned it -- the three portal refs that held
   * buses-data's push on 2026-09-27 until `git fetch --prune` dropped them. */
  if (squashedRef) {
    writeTree({ staleA: false, unlisted: false });
    fs.writeFileSync(path.join(engine, 'qr.js'), Buffer.concat([current(SOURCE_A), Buffer.from('\n// before the re-vendor\n')]));
    git(dir, ['add', '-A']);
    commitAged(dir, 'main before the re-vendor', squashedAgeHours + 2);
    git(dir, ['checkout', '--quiet', '-b', squashedRef]);
    fs.writeFileSync(path.join(engine, 'qr.js'), current(SOURCE_A));
    git(dir, ['add', '-A']);
    commitAged(dir, 'the re-vendor PR', squashedAgeHours + 1);
    git(dir, ['update-ref', 'refs/remotes/origin/' + squashedRef, git(dir, ['rev-parse', 'HEAD'])]);
    git(dir, ['checkout', '--quiet', 'main']);
    fs.writeFileSync(path.join(engine, 'qr.js'), current(SOURCE_A));
    git(dir, ['add', '-A']);
    commitAged(dir, 'the same re-vendor, squash-merged', squashedAgeHours);
  }
  /* A BRANCH CUT BEFORE THE FILE WAS VENDORED (OA-472, 2026-09-25). `main` first
   * holds a tree without the GONE row, a branch is cut there that touches only a
   * portal-owned file, and then `main` vendors the file. The branch lacks row and
   * file both, by being older — portal #364's shape the day J10 added arm_note.js. */
  if (unvendor === 'predates') {
    writeTree({ staleA: false, unlisted: false, withGone: false });
    git(dir, ['add', '-A']);
    commitAged(dir, 'main before it vendored gone.js', unvendorAgeHours + 1);
    git(dir, ['checkout', '--quiet', '-b', 'predates']);
    fs.writeFileSync(path.join(engine, 'wrapper.js'), '// portal-owned, edited on a branch older than gone.js\n');
    git(dir, ['add', '-A']);
    commitAged(dir, 'a branch that never had gone.js', unvendorAgeHours);
    git(dir, ['update-ref', 'refs/remotes/origin/predates', git(dir, ['rev-parse', 'HEAD'])]);
    git(dir, ['checkout', '--quiet', 'main']);
  }
  writeTree({ staleA: mainStale, unlisted: unlistedOnMain, withGone: !!unvendor });
  writeFixture(fixtureOnMain);
  /* An AREA town the portal vendors that the engine's estate has no pack for
   * (buses-data OA-635): Areas are sourced from test/fixtures/estate, by the town
   * names the portal holds, so an unmatched one must be named and never skipped. */
  if (areaOrphanOnMain) {
    const orphan = path.join(dir, VENDORED_FIXTURE_DIR, 'Areas', '_portal-fixture', AREA_ORPHAN, 'routes.json');
    fs.mkdirSync(path.dirname(orphan), { recursive: true });
    fs.writeFileSync(orphan, '{}\n');
  }
  git(dir, ['add', '-A']);
  if (mainStale) commitAged(dir, 'the state of origin/main', mainStaleAgeHours);
  else git(dir, ['commit', '--quiet', '-m', 'the state of origin/main']);

  /* THE REMOTE-TRACKING REF, WRITTEN BY HAND. There is no remote to fetch from
   * and there does not need to be one: `origin/main` is a ref like any other, and
   * status.js reaches it through rev-parse and `git show`, both of which are
   * indifferent to how it got there. */
  git(dir, ['update-ref', 'refs/remotes/origin/main', git(dir, ['rev-parse', 'HEAD'])]);

  /* A REAL UN-VENDOR (the 2026-09-02 grace): a branch cut from main while it
   * vendored gone.js, which drops the row and the file together. */
  if (unvendor === 'removes') {
    git(dir, ['checkout', '--quiet', '-b', 'unvendor']);
    writeTree({ staleA: mainStale, unlisted: unlistedOnMain, withGone: false });
    git(dir, ['add', '-A']);
    commitAged(dir, 'the un-vendor, sitting in an open PR', unvendorAgeHours);
    git(dir, ['update-ref', 'refs/remotes/origin/unvendor', git(dir, ['rev-parse', 'HEAD'])]);
    git(dir, ['checkout', '--quiet', 'main']);
  }

  if (branch) {
    git(dir, ['checkout', '--quiet', '-b', branch]);
    writeTree({ staleA: branchStale, unlisted: unlistedOnBranch });
    writeFixture(fixtureOnBranch);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '--quiet', '-m', 'the state of the feature branch']);
  }
  /* A re-vendor PUSHED TO A BRANCH: origin/main is stale, and some OTHER
   * remote-tracking ref carries the current source. This is the open-PR window
   * the documented push order creates, and before 2026-08-31 it read DRIFTED —
   * true, useless, and red on every engine rollout. The working tree is left on
   * main's stale content on purpose, so the working-tree PENDING path cannot
   * answer and only the branch rule can. */
  if (revendorRef) {
    git(dir, ['checkout', '--quiet', '-b', revendorRef]);
    /* `revendorStale` makes this a branch that EXISTS and does not carry the
     * fix — a different third content, so it matches neither origin/main nor the
     * skill source. That is the control for the rule reading "is there a branch"
     * when what it must read is "do these BYTES exist on a branch". */
    fs.writeFileSync(path.join(engine, 'qr.js'),
      revendorStale ? Buffer.concat([current(SOURCE_A), Buffer.from('\n// a branch that is not the re-vendor\n')])
                    : current(SOURCE_A));
    git(dir, ['add', '-A']);
    commitAged(dir, 'the re-vendor, sitting in an open PR', revendorAgeHours);
    git(dir, ['update-ref', 'refs/remotes/origin/' + revendorRef, git(dir, ['rev-parse', 'HEAD'])]);
    git(dir, ['checkout', '--quiet', 'main']);
    git(dir, ['checkout', '--quiet', '--', '.']);
  }

  /* An UNCOMMITTED re-vendor: the working tree holds the current source while the
   * ref does not. That is PENDING, and it is the one state the old reading called
   * green. */
  if (worktreeCurrent) fs.writeFileSync(path.join(engine, 'qr.js'), current(SOURCE_A));
  return dir;
}

/* A SYNTHETIC CLAUDE-SKILLS (buses-data OA-480), handed to status.js as
 * SKILLS_REPO. HEAD is the PIN, holding SOURCE_A's current bytes; `ahead` says
 * where the portal's bytes — mainStale's, the `stale()` content — live in its
 * history: 'main', a later commit on origin/main (the re-vendored portal the pin
 * has not caught up with); 'branch', a commit on an unmerged side branch; 'before',
 * a commit OLDER than the pin (a portal behind the engine). `originMain: false`
 * leaves the clone with no origin/main, the depth-1 checkout gates.yml used to have.
 * `added` (OA-487) creates ADDED's source with the portal's bytes AFTER the pin:
 * 'main' on origin/main (casing_width.js on 2026-09-27), 'branch' on an unmerged
 * side branch; absent, no commit anywhere ever had it. */
function skillsRepo({ ahead = 'main', originMain = true, added = null } = {}) {
  const dir = scratchDir('prove-red-portal-drift-skills-');
  const file = path.join(dir, SOURCE_A);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const cur = fs.readFileSync(path.join(SKILL_ROOT, SOURCE_A));
  const moved = Buffer.concat([cur, Buffer.from('\n// a line the source does not have\n')]);
  git(dir, ['init', '--quiet']);
  git(dir, ['config', 'user.email', 'harness@example.invalid']);
  git(dir, ['config', 'user.name', 'prove-red-portal-drift']);
  git(dir, ['checkout', '--quiet', '-b', 'main']);
  const put = (buf, msg) => { fs.writeFileSync(file, buf); git(dir, ['add', '-A']); git(dir, ['commit', '--quiet', '-m', msg]); return git(dir, ['rev-parse', 'HEAD']); };
  if (ahead === 'before') put(moved, 'the engine as it was before the pin');
  const pin = put(cur, 'the pinned engine');
  let tip;
  if (ahead === 'main') tip = put(moved, 'the engine after the pin, re-vendored into the portal');
  else {
    if (ahead === 'branch') { git(dir, ['checkout', '--quiet', '-b', 'side']); put(moved, 'an engine PR nobody merged'); git(dir, ['checkout', '--quiet', 'main']); }
    fs.writeFileSync(path.join(dir, 'README.md'), 'main moved on without touching the source\n');
    git(dir, ['add', '-A']); git(dir, ['commit', '--quiet', '-m', 'an unrelated change on main']);
    tip = git(dir, ['rev-parse', 'HEAD']);
  }
  if (added) {
    const addedFile = path.join(dir, ADDED.source);
    fs.mkdirSync(path.dirname(addedFile), { recursive: true });
    if (added === 'branch') git(dir, ['checkout', '--quiet', '-b', 'side-added']);
    fs.writeFileSync(addedFile, ADDED_BYTES);
    git(dir, ['add', '-A']); git(dir, ['commit', '--quiet', '-m', 'an engine change that adds a module']);
    if (added === 'branch') git(dir, ['checkout', '--quiet', 'main']);
    else tip = git(dir, ['rev-parse', 'HEAD']);
  }
  if (originMain) git(dir, ['update-ref', 'refs/remotes/origin/main', tip]);
  git(dir, ['checkout', '--quiet', '--detach', pin]);
  return dir;
}

/* An empty Buses tree, so that nothing but the portal can colour the board. A
 * tree with maps in it would let a byte gate answer for the vendoring row. */
function emptyBuses() {
  return scratchDir('prove-red-portal-drift-buses-');
}

/* An ENGINE ESTATE holding ONE area pack with ONE file, for the OA-419 cases,
 * handed to status.js as --fixture-estate. Since buses-data OA-635 the portal's
 * AREA fixture is vendored from claude-skills' test/fixtures/estate, one
 * `Areas/<Town>/ci-reference` pack per town the portal vendors, so this is the
 * source side of those cases; buses-data stays empty and colours nothing. */
function estateWithFixture(body) {
  const dir = scratchDir('prove-red-portal-drift-estate-');
  const f = path.join(dir, 'Areas', FIXTURE_TOWN, 'ci-reference', FIXTURE_FILE);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body);
  return dir;
}

function board(busesDir, portalDir, statusPath = STATUS, extra = [], env = process.env) {
  let out, code = 0;
  try {
    out = execFileSync(process.execPath,
      [statusPath, '--buses', busesDir, '--portal', portalDir, '--no-quality', '--no-live', '--json', ...extra],
      { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env });
  } catch (e) {
    if (typeof e.status !== 'number') throw e;
    code = e.status; out = e.stdout;
  }
  let json = null;
  try { json = JSON.parse(out); } catch { json = null; }
  return { code, json };
}

const rowFor = (json, needle) => (json.portalDrift || []).find(r => String(r.file).includes(needle));
const statusOf = (r) => !r ? 'ABSENT' : (r.status || (r.same === null ? 'MISSING' : r.same ? 'in sync' : 'DRIFTED'));

const CASES = [
  {
    label: 'control: origin/main carries the current source',
    make: {},
    expect: 0,
    also: (json, dir) => {
      if (statusOf(rowFor(json, 'qr.js')) !== 'in sync') return 'qr.js read ' + statusOf(rowFor(json, 'qr.js'));
      const s = json.portalDriftSource;
      if (!s || s.ref !== 'origin/main') return 'the board did not say it read origin/main: ' + JSON.stringify(s);
      if (s.branch !== 'main') return 'the checkout should be on main, and the board says ' + s.branch;
      return null;
    },
    what: 'a synthetic portal in sync must be green, or a red one below proves nothing',
  },
  {
    /* THE ROW. Before 2026-08-31 this case went red and named a real file. */
    label: 'the CHECKOUT is stale and origin/main is not',
    make: { branch: 'worklist-demo-applications', branchStale: true },
    expect: 0,
    also: (json, dir) => {
      /* The fixture must not be free: assert the working tree really does differ
       * from the source, so a green here cannot come from having mutated nothing. */
      const onDisk = fs.readFileSync(path.join(dir, 'engine', 'qr.js'));
      const src = fs.readFileSync(path.join(SKILL_ROOT, SOURCE_A));
      if (onDisk.equals(src)) return 'the fixture never made the checkout stale';
      if (statusOf(rowFor(json, 'qr.js')) !== 'in sync') return 'the board judged the CHECKOUT, not the ref: qr.js read ' + statusOf(rowFor(json, 'qr.js'));
      const s = json.portalDriftSource;
      if (!s || s.branch !== 'worklist-demo-applications') return 'the board did not name the branch it declined to read: ' + JSON.stringify(s);
      if (s.ref !== 'origin/main') return 'the board did not read origin/main: ' + JSON.stringify(s);
      return null;
    },
    what: 'OA-200 - this reported DRIFTED about a published sheet, and main was clean',
  },
  {
    label: 'THE GATE: origin/main itself carries a stale copy',
    make: { mainStale: true },
    expect: 1,
    also: (json) => {
      const st = statusOf(rowFor(json, 'qr.js'));
      if (st !== 'DRIFTED') return 'the board went red, but qr.js read ' + st;
      return null;
    },
    what: 'reading a ref must not cost the finding the whole row exists to make',
  },
  {
    /* THE PORTAL FREEZE (buses-data plan, 4 December 2026). The same stale origin/main as
     * THE GATE above, which is this case's red twin, with portal-freeze.json in the buses tree. */
    label: 'the portal is frozen: the same stale copy reads FROZEN and is green',
    make: { mainStale: true },
    buses: () => { const d = emptyBuses(); fs.writeFileSync(path.join(d, 'portal-freeze.json'), '{"since":"2026-12-04"}\n'); return d; },
    expect: 0,
    also: (json) => {
      const r = rowFor(json, 'qr.js');
      if (statusOf(r) !== 'FROZEN' || !r.frozen) return 'qr.js read ' + statusOf(r) + ', not FROZEN';
      return null;
    },
    what: 'a retiring portal owes no re-vendor, so its drift is printed and never red',
  },
  {
    label: 'a portal-freeze.json that does not parse freezes nothing',
    make: { mainStale: true },
    buses: () => { const d = emptyBuses(); fs.writeFileSync(path.join(d, 'portal-freeze.json'), '{"since":'); return d; },
    expect: 1,
    also: (json) => {
      const st = statusOf(rowFor(json, 'qr.js'));
      if (st !== 'DRIFTED') return 'the board went red, but qr.js read ' + st;
      return null;
    },
    what: 'a broken marker must leave the old red in place, never silence it',
  },
  {
    label: 'vendored in the working tree and not merged is PENDING',
    make: { mainStale: true, worktreeCurrent: true },
    expect: 1,
    also: (json) => {
      const st = statusOf(rowFor(json, 'qr.js'));
      if (st !== 'PENDING') return 'expected PENDING, got ' + st;
      return null;
    },
    what: 'the disk agreeing is not the deployable engine being current',
  },
  /* THE 2026-08-31 ROW. A re-vendor pushed to a branch, origin/main still stale:
   * the open-PR window the documented push order creates. Amber, not red — and
   * the four cases after this one are what stop that from being a hole. */
  {
    label: 'a re-vendor pushed to a branch is amber, not DRIFTED',
    make: { mainStale: true, revendorRef: 'revendor', revendorAgeHours: 0 },
    expect: 0,
    also: (json) => {
      const r = rowFor(json, 'qr.js');
      if (!r) return 'no qr.js row at all';
      if (r.status !== 'PENDING') return 'expected PENDING, got ' + statusOf(r);
      if (r.inFlight !== true) return 'expected inFlight, got ' + JSON.stringify(r.inFlight);
      // NAME the ref. A row that says "somewhere" is one nobody can act on, and
      // asserting it is what stops the rule passing because some unrelated ref
      // happened to agree.
      if (r.pendingOn !== 'origin/revendor') return 'expected pendingOn origin/revendor, got ' + r.pendingOn;
      return null;
    },
    what: 'the push order guarantees this window; calling it red reddened two repos on every rollout',
  },
  {
    /* The same fixture, proved RED. This is the assertion that makes the case
     * above mean something: without it, "expect 0" is satisfied by a board that
     * stopped looking at the portal at all. */
    label: '...and the SAME fixture goes red with --drift-grace-hours 0',
    make: { mainStale: true, revendorRef: 'revendor', revendorAgeHours: 0 },
    args: ['--drift-grace-hours', '0'],
    expect: 1,
    also: (json) => {
      const r = rowFor(json, 'qr.js');
      if (r.status !== 'PENDING') return 'expected PENDING, got ' + statusOf(r);
      if (r.inFlight !== false) return 'grace 0 must leave nothing in flight, got ' + JSON.stringify(r.inFlight);
      return null;
    },
    what: 'the amber branch is a judgement about TIME, so it has to be provable at the boundary',
  },
  {
    label: 'a re-vendor that has sat past the grace is RED again',
    make: { mainStale: true, revendorRef: 'revendor', revendorAgeHours: 48 },
    expect: 1,
    also: (json) => {
      const r = rowFor(json, 'qr.js');
      if (r.status !== 'PENDING') return 'expected PENDING, got ' + statusOf(r);
      if (r.inFlight !== false) return 'a 48h-old branch must not be in flight';
      if (!(r.ageHours >= 48)) return 'expected an age of at least 48h, got ' + r.ageHours;
      return null;
    },
    what: 'an abandoned re-vendor branch closes its own hole; this is why no GitHub API is needed',
  },
  {
    /* THE CONTROL THAT MATTERS MOST. The whole change is a way of NOT reporting
     * something, so the case that must stay red is a genuine drift with no branch
     * carrying the fix. If this ever goes green the rule has stopped discriminating
     * and has become a way of never reporting drift at all. */
    label: 'control: drift with NO branch carrying the fix is still RED',
    make: { mainStale: true },
    expect: 1,
    also: (json) => {
      const r = rowFor(json, 'qr.js');
      if (statusOf(r) !== 'DRIFTED') return 'expected DRIFTED, got ' + statusOf(r);
      if (r.inFlight) return 'nothing is in flight here and the board says there is';
      if (r.pendingOn) return 'no ref carries this fix, and the board named ' + r.pendingOn;
      return null;
    },
    what: 'green here would mean the widening had swallowed the finding the row exists for',
  },
  /* THE 2026-09-22 ROW (OA-422). A re-vendor PR merges straight onto `main`
   * with no branch left behind to carry the fix -- the case above's `found`
   * is null, and until now that meant DRIFTED the instant the merge landed,
   * with no grace at all. The three cases below are that window, its
   * boundary, and its own control. */
  {
    label: 'a merge onto origin/main itself is amber within the grace (OA-422)',
    make: { mainStale: true, mainStaleAgeHours: 0 },
    expect: 0,
    also: (json) => {
      const r = rowFor(json, 'qr.js');
      if (!r) return 'no qr.js row at all';
      if (r.status !== 'PENDING') return 'expected PENDING, got ' + statusOf(r);
      if (r.inFlight !== true) return 'expected inFlight, got ' + JSON.stringify(r.inFlight);
      if (r.pendingOn) return 'there is no separate branch here, and the board named ' + r.pendingOn;
      return null;
    },
    what: 'the remedy already merged; only the pin (or the next re-vendor) has not caught up yet',
  },
  {
    /* The same fixture, proved RED, exactly as the branch-flavoured pair above
     * does — without this, "expect 0" above is satisfied by a board that
     * stopped looking at all. */
    label: '...and the SAME fixture goes red with --drift-grace-hours 0 (OA-422)',
    make: { mainStale: true, mainStaleAgeHours: 0 },
    args: ['--drift-grace-hours', '0'],
    expect: 1,
    also: (json) => {
      const r = rowFor(json, 'qr.js');
      if (statusOf(r) !== 'DRIFTED') return 'expected DRIFTED, got ' + statusOf(r);
      if (r.inFlight) return 'grace 0 must leave nothing in flight';
      return null;
    },
    what: 'the amber window is a judgement about TIME, so it has to be provable at the boundary',
  },
  {
    label: 'a merge onto origin/main that has sat past the grace is RED again (OA-422)',
    make: { mainStale: true, mainStaleAgeHours: 48 },
    expect: 1,
    also: (json) => {
      const r = rowFor(json, 'qr.js');
      if (statusOf(r) !== 'DRIFTED') return 'expected DRIFTED, got ' + statusOf(r);
      if (r.inFlight) return 'a 48h-old merge must not be in flight';
      return null;
    },
    what: 'an old, settled drift closes its own hole exactly as the 999h default above already does',
  },
  {
    label: 'a branch merely BEHIND main is no witness to a re-vendor (OA-422)',
    make: { mainStale: true, mainStaleAgeHours: 0, behindRef: 'dependabot', behindAgeHours: 18 },
    expect: 0,
    also: (json, dir) => {
      /* The fixture must not be free: the branch really does carry the source's bytes. */
      const onBranch = execFileSync('git', ['show', 'origin/dependabot:engine/qr.js'], { cwd: dir });
      if (!onBranch.equals(fs.readFileSync(path.join(SKILL_ROOT, SOURCE_A)))) return 'the fixture never put the source bytes on the branch';
      const r = rowFor(json, 'qr.js');
      if (!r) return 'no qr.js row at all';
      if (r.pendingOn) return 'a branch that never touched the file was named as the re-vendor: ' + r.pendingOn;
      if (r.status !== 'PENDING' || r.inFlight !== true) return 'expected the landed-merge grace, got ' + statusOf(r) + ' inFlight ' + JSON.stringify(r.inFlight);
      return null;
    },
    what: 'portal PR #333 did this to buses-data main on 2026-09-23, inside the grace its merge had earned',
  },
  {
    label: 'a branch already squash-merged into main is no witness (OA-479)',
    make: { mainStale: true, mainStaleAgeHours: 0, squashedRef: 'squashed', squashedAgeHours: 48 },
    expect: 0,
    also: (json, dir) => {
      /* The fixture must not be free: the branch carries the source's bytes and is not an ancestor of main. */
      const onBranch = execFileSync('git', ['show', 'origin/squashed:engine/qr.js'], { cwd: dir });
      if (!onBranch.equals(fs.readFileSync(path.join(SKILL_ROOT, SOURCE_A)))) return 'the fixture never put the source bytes on the branch';
      try { execFileSync('git', ['merge-base', '--is-ancestor', 'origin/squashed', 'origin/main'], { cwd: dir, stdio: 'ignore' }); return 'the branch is an ancestor of main, so this is not a squash merge'; } catch { /* as intended */ }
      const r = rowFor(json, 'qr.js');
      if (!r) return 'no qr.js row at all';
      if (r.pendingOn) return 'a branch whose bytes already landed on main was named as the re-vendor: ' + r.pendingOn;
      if (r.status !== 'PENDING' || r.inFlight !== true) return 'expected the landed-merge grace, got ' + statusOf(r) + ' inFlight ' + JSON.stringify(r.inFlight);
      return null;
    },
    what: 'three unpruned portal refs held the buses-data push on 2026-09-27, each a PR merged a day or two before',
  },
  /* THE PIN BEHIND THE PORTAL (buses-data OA-480). Every one past the grace, on a
   * synthetic claude-skills: the first is the chore, the other three the doubts
   * that must stay red. main here went red on every push from 07:45 on 2026-09-27. */
  {
    label: 'the portal AHEAD of the pin, on a later claude-skills main, is PIN-BEHIND (OA-480)',
    make: { mainStale: true, mainStaleAgeHours: 48 }, skills: { ahead: 'main' },
    expect: 0,
    also: (json) => {
      const r = rowFor(json, 'qr.js');
      if (!r || r.same !== false) return 'the fixture never made qr.js differ from the pin';
      if (r.status !== 'PIN-BEHIND' || !r.pinBehind || !r.pinBehind.commit) return 'expected PIN-BEHIND naming a commit, got ' + statusOf(r);
      return null;
    },
    what: 'icons.js, services_panel.js and gen_external_radial.js reddened buses-data main this way',
  },
  {
    label: 'the same bytes only on an unmerged claude-skills BRANCH are DRIFTED (OA-480)',
    make: { mainStale: true, mainStaleAgeHours: 48 }, skills: { ahead: 'branch' },
    expect: 1,
    also: (json) => statusOf(rowFor(json, 'qr.js')) === 'DRIFTED' ? null : 'expected DRIFTED, got ' + statusOf(rowFor(json, 'qr.js')),
    what: 'a portal re-vendored from a PR that never merged is not an engine anybody can adopt',
  },
  {
    label: 'a portal BEHIND the pin is DRIFTED however far main has moved (OA-480)',
    make: { mainStale: true, mainStaleAgeHours: 48 }, skills: { ahead: 'before' },
    expect: 1,
    also: (json) => statusOf(rowFor(json, 'qr.js')) === 'DRIFTED' ? null : 'expected DRIFTED, got ' + statusOf(rowFor(json, 'qr.js')),
    what: 'the original drift this row exists for: the portal needs a re-vendor',
  },
  {
    label: 'a skills clone with no origin/main cannot tell, so DRIFTED (OA-480)',
    make: { mainStale: true, mainStaleAgeHours: 48 }, skills: { ahead: 'main', originMain: false },
    expect: 1,
    also: (json) => statusOf(rowFor(json, 'qr.js')) === 'DRIFTED' ? null : 'expected DRIFTED, got ' + statusOf(rowFor(json, 'qr.js')),
    what: 'could-not-look fails towards red: gates.yml without its fetch of claude-skills main',
  },
  /* A FILE ADDED AFTER THE PIN (buses-data OA-487). The pinned checkout has no
   * source for it, so the row never reached the differ branch above: the first
   * is the chore, the other two the MISSING that must stay red. */
  {
    label: 'a file ADDED after the pin, vendored from a later claude-skills main, is PIN-BEHIND (OA-487)',
    make: { added: true }, skills: { added: 'main' },
    expect: 0,
    also: (json) => {
      if (fs.existsSync(path.join(SKILL_ROOT, ADDED.source))) return 'the fixture source exists in this checkout, so the row never reaches the no-source branch';
      const r = rowFor(json, ADDED.path);
      if (!r) return 'no ' + ADDED.path + ' row at all';
      if (r.status !== 'PIN-BEHIND' || !r.pinBehind || !r.pinBehind.commit) return 'expected PIN-BEHIND naming a commit, got ' + statusOf(r);
      return null;
    },
    what: 'casing_width.js reddened buses-data main this way on 2026-09-27 (run 36324597706)',
  },
  {
    label: 'a vendored file no claude-skills commit ever had is MISSING (OA-487)',
    make: { added: true }, skills: {},
    expect: 1,
    also: (json) => statusOf(rowFor(json, ADDED.path)) === 'MISSING' ? null : 'expected MISSING, got ' + statusOf(rowFor(json, ADDED.path)),
    what: 'a require that throws, with nothing to adopt: the red this row always was',
  },
  {
    label: 'a new file only on an unmerged claude-skills BRANCH is MISSING (OA-487)',
    make: { added: true }, skills: { added: 'branch' },
    expect: 1,
    also: (json) => statusOf(rowFor(json, ADDED.path)) === 'MISSING' ? null : 'expected MISSING, got ' + statusOf(rowFor(json, ADDED.path)),
    what: 'a module vendored from a PR that never merged is not an engine anybody can adopt',
  },
  /* THE UN-VENDOR WITNESS (OA-472). The first case is the control: without it,
   * the second could pass by a board that no longer credits ANY un-vendor. */
  {
    label: 'control: a branch that removes a vendored file is its un-vendor, amber',
    make: { unvendor: 'removes', unvendorAgeHours: 0 },
    expect: 0,
    also: (json) => {
      const r = rowFor(json, 'gone.js');
      if (!r) return 'no gone.js row at all';
      if (r.status !== 'PENDING' || r.unvendor !== true) return 'expected an un-vendor PENDING, got ' + statusOf(r);
      if (r.pendingOn !== 'origin/unvendor') return 'expected pendingOn origin/unvendor, got ' + r.pendingOn;
      return null;
    },
    what: 'the 2026-09-02 grace: a real un-vendor in an open PR is amber, not MISSING',
  },
  {
    label: 'a branch cut BEFORE the file was vendored is no witness to its removal (OA-472)',
    make: { unvendor: 'predates', unvendorAgeHours: 0 },
    expect: 1,
    also: (json, dir) => {
      /* The fixture must not be free: the branch really lacks the row and the file. */
      const m = JSON.parse(execFileSync('git', ['show', 'origin/predates:engine/vendored.json'], { cwd: dir, encoding: 'utf8' }));
      if (m.files.some(e => e.path === GONE.path)) return 'the fixture branch still names gone.js';
      if (git(dir, ['ls-tree', '--name-only', 'origin/predates', 'engine/']).split('\n').includes('engine/' + GONE.path)) return 'the fixture branch still holds gone.js';
      const r = rowFor(json, 'gone.js');
      if (!r) return 'no gone.js row at all';
      if (r.pendingOn) return 'a branch older than the file was named as its un-vendor: ' + r.pendingOn;
      if (statusOf(r) !== 'MISSING') return 'expected MISSING, got ' + statusOf(r);
      return null;
    },
    what: 'portal #364 did this to buses-data main on 2026-09-25, the day J10 vendored arm_note.js',
  },
  {
    /* The other direction: a branch that is NOT a re-vendor must not excuse
     * anything. Same shape as the row above, but the branch carries main's stale
     * content, so no ref anywhere holds the current source. */
    label: 'control: an unrelated branch does not excuse a real drift',
    make: { mainStale: true, revendorRef: 'unrelated', revendorStale: true },
    expect: 1,
    also: (json) => {
      const r = rowFor(json, 'qr.js');
      if (r.inFlight) return 'an unrelated branch was treated as a re-vendor';
      return null;
    },
    what: 'the witness is the BYTES on the ref, never the existence of a branch',
  },
  {
    label: 'an engine .js on origin/main that the manifest never names',
    make: { unlistedOnMain: true },
    expect: 1,
    also: (json) => {
      const st = statusOf(rowFor(json, 'extra.js'));
      if (st !== 'UNLISTED') return 'expected UNLISTED, got ' + st;
      return null;
    },
    what: 'the population check follows the ref, and still counts',
  },
  {
    /* The population half of case 2. A file a feature branch adds is not yet part
     * of the vendored engine, and a disk walk would have called it UNLISTED. */
    label: 'an engine .js that exists only on the feature branch',
    make: { branch: 'add-a-generator', unlistedOnBranch: true },
    expect: 0,
    also: (json, dir) => {
      if (!fs.existsSync(path.join(dir, 'engine', 'extra.js'))) return 'the fixture never added the file to the checkout';
      const r = rowFor(json, 'extra.js');
      if (r) return 'the board named a branch-only file: ' + JSON.stringify(r);
      return null;
    },
    what: 'OA-200, the population half - a disk walk would have called this UNLISTED',
  },
  {
    label: 'a portal that is not a git repository at all',
    make: { noGit: true },
    expect: 0,
    also: (json) => {
      const s = json.portalDriftSource;
      if (!s) return 'the board reported no source at all';
      if (s.ref !== null) return 'there is no git here, and the board claims to have read ' + s.ref;
      if (statusOf(rowFor(json, 'qr.js')) !== 'in sync') return 'the disk fallback did not compare: ' + statusOf(rowFor(json, 'qr.js'));
      return null;
    },
    what: 'the fallback is allowed, and it must SAY it read a working tree',
  },

  /* ---- the VENDORED FIXTURE copy (buses-data OA-419) ---------------------
   * The three cases below are about `gate-fixtures/`, not about `engine/`. On
   * 2026-09-21 a nine-town re-stamp recut `Areas/_portal-fixture/St Ives`, the
   * board read exit 0, and the push went red on buses-data's own gates.yml step
   * *The portal's vendored fixtures are in step with this repository* — one
   * billed run, in the one repository that bills. The middle case is that day. */
  {
    label: 'control: the portal has vendored the current fixture',
    make: { fixtureOnMain: FIXTURE_CURRENT },
    estate: () => estateWithFixture(FIXTURE_CURRENT),
    expect: 0,
    also: (json) => {
      const v = json.portalFixtureVendoring;
      if (!v) return 'the board did not report on the vendored fixtures at all';
      if (v.status !== 'in step') return 'a matching fixture read ' + v.status + ': ' + JSON.stringify(v.behind);
      return null;
    },
    what: 'a fixture in step must read green, or the BEHIND below proves nothing',
  },
  {
    label: 'THE ROW: the source recut the fixture and nobody re-vendored',
    make: { fixtureOnMain: FIXTURE_OLD },
    estate: () => estateWithFixture(FIXTURE_CURRENT),
    /* GREEN ON PURPOSE. This is a CHORE under OA-396: the artwork is right and
     * only the next push is blocked, so the board must SAY it and must not go
     * red. A case expecting exit 1 here would be asking for the thing that rule
     * exists to stop. */
    expect: 0,
    also: (json) => {
      const v = json.portalFixtureVendoring;
      if (!v) return 'the board did not report on the vendored fixtures at all';
      if (v.status !== 'BEHIND') return 'a fixture the portal has not re-vendored read ' + v.status;
      const hit = (v.behind || []).find((b) => String(b.file).includes(FIXTURE_FILE));
      if (!hit) return 'BEHIND, but it did not name the file: ' + JSON.stringify(v.behind);
      if (hit.state !== 'differs') return 'the file was named as ' + hit.state + ', wanted differs';
      return null;
    },
    what: 'the 2026-09-21 red, predicted for free instead of bought at a push',
  },
  {
    /* THE DISCRIMINATOR. This is the state the laptop was actually in that
     * morning: `npm run fixtures:vendor` said `in step` while CI said six files
     * BEHIND, minutes apart, about the same two commits — because the script
     * compares working tree against working tree and a session had already
     * applied the re-vendor on a branch. Both readings were right about
     * different questions, and only the ref's answers *will the next push go
     * red*. It is also the case the self-falsification below requires to fail. */
    label: 'the re-vendor is on a BRANCH and origin/main is still behind',
    make: { fixtureOnMain: FIXTURE_OLD, branch: 'vendor/area-fixture', fixtureOnBranch: FIXTURE_CURRENT },
    estate: () => estateWithFixture(FIXTURE_CURRENT),
    expect: 0,
    also: (json) => {
      const v = json.portalFixtureVendoring;
      if (!v) return 'the board did not report on the vendored fixtures at all';
      if (v.status !== 'BEHIND') return 'the board judged the CHECKOUT, not the ref: it read ' + v.status;
      if (!v.source || v.source.ref !== 'origin/main') return 'the board did not read origin/main: ' + JSON.stringify(v.source);
      if (v.source.branch !== 'vendor/area-fixture') return 'the board did not name the branch it declined to read: ' + JSON.stringify(v.source);
      return null;
    },
    what: 'a fix on a branch is not an answer to whether the push goes red',
  },
  {
    /* THE AREAS HALF (buses-data OA-635). Areas come from the engine's own estate,
     * one pack per town the portal vendors. A town with no pack must read BEHIND
     * and name itself `orphan`; silently skipping it would read `in step` about a
     * fixture nothing can refresh. Green, because it is a chore like the rest. */
    label: 'the portal vendors an area town the engine estate has no pack for',
    make: { fixtureOnMain: FIXTURE_CURRENT, areaOrphanOnMain: true },
    estate: () => estateWithFixture(FIXTURE_CURRENT),
    expect: 0,
    also: (json) => {
      const v = json.portalFixtureVendoring;
      if (!v) return 'the board did not report on the vendored fixtures at all';
      if (v.status !== 'BEHIND') return 'an area town with no estate pack read ' + v.status;
      const hit = (v.behind || []).find((b) => b.state === 'orphan' && String(b.file).includes(AREA_ORPHAN));
      if (!hit) return 'BEHIND, but no orphan row named the town: ' + JSON.stringify(v.behind);
      return null;
    },
    what: 'a vendored area town nothing can refresh, read as in step',
  },
];

const kept = [];

/* Run one case and say whether it behaved as its `expect` and its `also` claim.
 * The colour alone is never the verdict: a board that never LOOKED at the portal
 * is green too, and the two cases this file exists for differ from their opposite
 * only in which tree was read — a fact no exit code carries. */
function runCase(c, statusPath = STATUS) {
  const portal = portalRepo(c.make);
  const buses = c.buses ? c.buses() : emptyBuses();
  const skills = c.skills ? skillsRepo(c.skills) : null;   // OA-480
  const estate = c.estate ? c.estate() : null;              // OA-635
  kept.push(portal, buses, ...(skills ? [skills] : []), ...(estate ? [estate] : []));
  const args = [...(c.args || []), ...(estate ? ['--fixture-estate', estate] : [])];
  const { code, json } = board(buses, portal, statusPath, args, skills ? { ...process.env, SKILLS_REPO: skills } : process.env);
  const wantRed = c.expect !== 0;
  const colourOk = (code !== 0) === wantRed;
  const alsoWhy = json ? c.also(json, portal) : 'the board printed no parseable JSON';
  if (!KEEP) for (const d of [portal, buses, skills, estate].filter(Boolean)) fs.rmSync(d, { recursive: true, force: true });
  return {
    ok: colourOk && !alsoWhy,
    verdict: !colourOk ? (wantRed ? 'SURVIVED' : 'CONTROL RED') : alsoWhy ? 'VACUOUS' : wantRed ? 'caught' : 'green',
    detail: alsoWhy ? 'exit ' + code + ' BUT ' + alsoWhy : 'exit ' + code,
    code, json,
  };
}

/* A COPY OF THE ENGINE WITH OA-200 TAKEN BACK OUT. `ref = null` is precisely the
 * pre-2026-08-31 behaviour: no ref is read, the manifest and every file come off
 * the working tree, and the population is a disk walk. It is one line because the
 * fix is one decision.
 *
 * WHY THIS IS HERE AT ALL. Seven green rows above are exactly what a harness that
 * asserts nothing also prints. The two cases this file was written for — a stale
 * CHECKOUT and a branch-only file — are green under the fix and were red before
 * it, and nothing else in this project can tell those two states apart. So the
 * harness falsifies ITSELF: it re-runs those two against the old behaviour and
 * requires both to fail. If a later edit makes them pass under `ref = null` they
 * have stopped testing the thing they are named for, and this says so.
 *
 * SINCE OA-419 THERE ARE TWO MUTATIONS, one per block, and each is the same
 * decision written twice: read a NAMED REF, or read whatever is on this disk.
 * They are separate strings rather than one global replace because `portalDrift()`
 * and `portalFixtureVendoring()` both open with `const ref = source && source.ref`
 * and a replace that hit the wrong one would mutate a block the case does not
 * name — which is the shape of a harness that goes red for a reason of its own. */
const MUTATION_OA200 = {
  file: 'status.js',
  find: '  const ref = source && source.ref;\n',
  replace: '  const ref = null; // MUTATED by prove-red-portal-drift.js: the pre-OA-200 reading\n',
  why: 'portalDrift() no longer picks its ref from portalSource()',
};
const MUTATION_OA419 = {
  file: 'portal_fixtures.js',
  find: '  const ref = source && source.ref;   // the ref CI checks out, never this laptop\'s disk',
  replace: '  const ref = null; // MUTATED by prove-red-portal-drift.js: the pre-OA-419 reading, the DISK',
  why: 'fixtureVendoring() no longer picks its ref from the source it is handed',
};
/* THE THIRD, for OA-422: a merge that lands its bytes on `ref` itself no
 * longer earns any grace at all, which is exactly the reading this row
 * replaced. Targets the `if (inFlight)` guard rather than the `ageHours`
 * computation above it, because a case that mutates only the DATE could
 * still pass by accident if the harness's own clock arithmetic happened to
 * agree, and a mutation that flips just `row.inFlight` after the guard has
 * already fired would still leave `row.status` set to PENDING — the guard
 * itself is the one mutation that removes the grace rather than just its own
 * label. */
const MUTATION_OA422 = {
  file: 'status.js',
  find: '        if (inFlight) {\n',
  replace: '        if (false) { // MUTATED by prove-red-portal-drift.js: the pre-OA-422 reading, no grace on a merge\n',
  why: 'a merge landing directly on origin/main no longer gets any grace window',
};

/* AND THE FOURTH, for the 2026-09-23 half of OA-422 and for OA-479: any ref
 * holding the source's bytes is a witness again, even bytes main already had --
 * a branch merely behind main, and a squash-merged branch nobody pruned. */
const MUTATION_WITNESS = {
  file: 'status.js',
  find: ' && !landedOnMain(cand.ref, rel)) return cand;',
  replace: ') return cand; // MUTATED by prove-red-portal-drift.js: bytes main already had are a witness again',
  why: 'vendoredOnOtherRef() no longer asks whether main already had the ref bytes',
};

/* AND THE FIFTH, for OA-472: a branch that never had the file is an un-vendor
 * witness again, as long as it lacks the row and the file. */
const MUTATION_OA472 = {
  file: 'status.js',
  find: '    if (!forkBlob(cand.ref, rel)) continue;',
  replace: '    // MUTATED by prove-red-portal-drift.js: a branch older than the file is a witness again',
  why: 'unvendoredOnOtherRef() no longer asks whether the branch ever had the file',
};

/* AND THE SIXTH AND SEVENTH, for OA-480: PIN-BEHIND folded back into the exit
 * code (the red main carried), and the witness widened from `pin..origin/main` to
 * every ref, which would excuse a branch or a portal behind the pin. */
const MUTATION_OA480_GATE = {
  file: 'status.js',
  find: '!r.inFlight && !r.pinBehind && !r.frozen)',
  replace: '!r.inFlight && !r.frozen) // MUTATED by prove-red-portal-drift.js: PIN-BEHIND gates again',
  why: 'the exit code no longer exempts a PIN-BEHIND row',
};
/* THE PORTAL FREEZE (buses-data plan, 4 December 2026): a FROZEN row folded back into the exit code. */
const MUTATION_PORTAL_FREEZE = {
  file: 'status.js',
  find: '!r.pinBehind && !r.frozen)',
  replace: '!r.pinBehind) // MUTATED by prove-red-portal-drift.js: FROZEN gates again',
  why: 'the exit code no longer exempts a FROZEN row',
};
const MUTATION_OA480_WITNESS = {
  file: 'pin_behind.js',
  find: "['log', '--format=%H', pinSha + '..' + tipSha, '--', rel]",
  replace: "['log', '--format=%H', '--all', '--', rel] /* MUTATED by prove-red-portal-drift.js */",
  why: 'pin_behind.js no longer confines the witness to pin..origin/main',
};

/* AND THE EIGHTH, for OA-487: a row with no source at the pin is MISSING again
 * without asking whether a later claude-skills main added it. */
const MUTATION_OA487 = {
  file: 'status.js',
  find: 'const hit = !skillBuf && refBuf &&',
  replace: 'const hit = false /* MUTATED by prove-red-portal-drift.js: the pre-OA-487 reading */ &&',
  why: 'a row with no source at the pin no longer asks pin_behind.js',
};

function regressedStatus(mutations = [MUTATION_OA200]) {
  const root = scratchDir('prove-red-portal-drift-engine-');
  const dst = path.join(root, 'assets');
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(ASSETS, { withFileTypes: true })) {
    if (e.isDirectory()) continue;
    fs.copyFileSync(path.join(ASSETS, e.name), path.join(dst, e.name));
  }
  const f = path.join(dst, 'status.js');
  /* THE MUTATION NAMES ITS OWN FILE. The fixture half lives in portal_fixtures.js
   * since OA-419, and both modules open their block with the same line — so a
   * replace that did not say which file it meant would silently mutate the wrong
   * one and the case would fail for a reason it does not name. */
  const edit = (file, find, replace, why) => {
    const target = path.join(dst, file);
    let src = fs.readFileSync(target, 'utf8');
    if (!src.includes(find)) throw new Error('prove-red-portal-drift: ' + why + ' — re-point this file at whatever replaced `' + find.trim() + '` in ' + file + '.');
    fs.writeFileSync(target, src.replace(find, replace));
  };
  for (const m of mutations) edit(m.file, m.find, m.replace, m.why);
  /* AND THE SKILL ROOT, WHICH IS NOT DECORATION. status.js derives it from its own
   * location, so a copy running out of the OS temp dir resolves every manifest
   * `source` to a path that does not exist and every row reads MISSING. The first
   * cut of this self-falsification did exactly that and scored both regression
   * cases as "goes red" — red, and for a reason that has nothing to do with which
   * tree was read. A harness that accepts any red is not a harness. */
  edit('status.js', "  const SKILL_ROOT = path.resolve(SK, '..', '..');",
       '  const SKILL_ROOT = ' + JSON.stringify(SKILL_ROOT) + ';',
       'portalDrift() no longer derives SKILL_ROOT from SK');
  kept.push(root);
  return { statusPath: f, root };
}

const rows = [];
let failed = 0;
for (const c of CASES) {
  const r = runCase(c);
  if (!r.ok) failed++;
  rows.push([r.verdict, c.label, r.detail, c.what]);
}

/* The self-falsification. Only the two cases whose subject is WHICH TREE was
 * read: the other five are about drift itself and would go the same way under
 * either reading, so requiring them to fail would be requiring the wrong thing. */
/* Each names the row the OLD reading must produce, not merely that something went
 * wrong. `MISSING` is what a copy that cannot find the skill sources reports, and
 * it is the red this pair scored on its first run — so the reason is asserted. */
const REGRESSION_SUBJECTS = [
  { label: 'the CHECKOUT is stale and origin/main is not', file: 'qr.js', want: 'DRIFTED' },
  { label: 'an engine .js that exists only on the feature branch', file: 'extra.js', want: 'UNLISTED' },
];
const inj = regressedStatus();
for (const sub of REGRESSION_SUBJECTS) {
  const c = CASES.find(x => x.label === sub.label);
  if (!c) throw new Error('prove-red-portal-drift: no case named "' + sub.label + '" — the self-falsification list is out of date.');
  const r = runCase(c, inj.statusPath);
  const got = r.json ? statusOf(rowFor(r.json, sub.file)) : '(no JSON)';
  const rightReason = !r.ok && got === sub.want;
  if (!rightReason) failed++;
  rows.push([r.ok ? 'STILL PASSES' : rightReason ? 'goes red' : 'RED, WRONG CAUSE',
    'with OA-200 removed: ' + c.label,
    sub.file + ' read ' + got + ' (wanted ' + sub.want + ')',
    r.ok ? 'THIS CASE NO LONGER TESTS WHICH TREE WAS READ'
      : rightReason ? 'the case discriminates: it was red before the fix'
      : 'red for a reason that is not the old reading']);
}
if (!KEEP) fs.rmSync(inj.root, { recursive: true, force: true });

/* THE SAME SELF-FALSIFICATION FOR THE FIXTURE BLOCK (OA-419). Its discriminating
 * case is the branch-only re-vendor, for the same reason as the engine one above:
 * every other fixture case would go the same way whichever tree was read, and
 * requiring them to fail would be requiring the wrong thing. Under the disk
 * reading the branch's copy answers and the block reads `in step` — which is
 * exactly what the bare `fixtures:vendor` said on the laptop that morning while
 * CI was red. The assertion is on the WORD, not on the colour: this block never
 * changes the exit code, so a harness reading the exit code alone could not tell
 * the two readings apart at all. */
const FIXTURE_REGRESSION = 'the re-vendor is on a BRANCH and origin/main is still behind';
{
  const c = CASES.find((x) => x.label === FIXTURE_REGRESSION);
  if (!c) throw new Error('prove-red-portal-drift: no case named "' + FIXTURE_REGRESSION + '" — the self-falsification list is out of date.');
  const injF = regressedStatus([MUTATION_OA419]);
  const r = runCase(c, injF.statusPath);
  const got = r.json && r.json.portalFixtureVendoring ? r.json.portalFixtureVendoring.status : '(no JSON)';
  const rightReason = !r.ok && got === 'in step';
  if (!rightReason) failed++;
  rows.push([r.ok ? 'STILL PASSES' : rightReason ? 'goes red' : 'RED, WRONG CAUSE',
    'with OA-419 removed: ' + c.label,
    'the fixture block read ' + got + ' (wanted in step)',
    r.ok ? 'THIS CASE NO LONGER TESTS WHICH TREE WAS READ'
      : rightReason ? 'the case discriminates: the disk reading calls it in step'
      : 'wrong for a reason that is not the disk reading']);
  if (!KEEP) fs.rmSync(injF.root, { recursive: true, force: true });
}

/* THE SELF-FALSIFICATION FOR THE GRACE WINDOW ITSELF (OA-422). Its
 * discriminating case is the fresh merge onto `origin/main` with no branch
 * behind it: every other case above would go the same way whether or not the
 * grace exists, because they are all either in sync, excused by a BRANCH, or
 * aged past any grace already. Under the pre-OA-422 reading a fresh merge is
 * DRIFTED the instant it lands, which is the four-reds cost this row exists
 * to remove — so the case that must flip from green to red when the window is
 * mutated away is this one. */
const GRACE_REGRESSION = 'a merge onto origin/main itself is amber within the grace (OA-422)';
{
  const c = CASES.find((x) => x.label === GRACE_REGRESSION);
  if (!c) throw new Error('prove-red-portal-drift: no case named "' + GRACE_REGRESSION + '" — the self-falsification list is out of date.');
  const injG = regressedStatus([MUTATION_OA422]);
  const r = runCase(c, injG.statusPath);
  const got = r.json ? statusOf(rowFor(r.json, 'qr.js')) : '(no JSON)';
  const rightReason = !r.ok && got === 'DRIFTED';
  if (!rightReason) failed++;
  rows.push([r.ok ? 'STILL PASSES' : rightReason ? 'goes red' : 'RED, WRONG CAUSE',
    'with OA-422 removed: ' + c.label,
    'qr.js read ' + got + ' (wanted DRIFTED)',
    r.ok ? 'THIS CASE NO LONGER TESTS THE GRACE WINDOW'
      : rightReason ? 'the case discriminates: a fresh merge was red before the fix'
      : 'red for a reason that is not the old, grace-less reading']);
  if (!KEEP) fs.rmSync(injG.root, { recursive: true, force: true });
}

/* THE SAME FOR THE WITNESS RULE (OA-422, 2026-09-23). Under the old rule the
 * behind branch is named, past its grace, and the board goes red — the colour
 * buses-data's main actually turned. */
const WITNESS_REGRESSION = 'a branch merely BEHIND main is no witness to a re-vendor (OA-422)';
{
  const c = CASES.find((x) => x.label === WITNESS_REGRESSION);
  if (!c) throw new Error('prove-red-portal-drift: no case named "' + WITNESS_REGRESSION + '" — the self-falsification list is out of date.');
  const injW = regressedStatus([MUTATION_WITNESS]);
  const r = runCase(c, injW.statusPath);
  const row = r.json ? rowFor(r.json, 'qr.js') : null;
  const rightReason = !r.ok && r.code !== 0 && !!row && row.pendingOn === 'origin/dependabot';
  if (!rightReason) failed++;
  rows.push([r.ok ? 'STILL PASSES' : rightReason ? 'goes red' : 'RED, WRONG CAUSE',
    'with the witness rule removed: ' + c.label,
    'qr.js pendingOn ' + (row ? row.pendingOn : '(no row)') + ' (wanted origin/dependabot)',
    r.ok ? 'THIS CASE NO LONGER TESTS THE WITNESS RULE'
      : rightReason ? 'the case discriminates: a behind branch was red before the fix'
      : 'red for a reason that is not the old witness rule']);
  if (!KEEP) fs.rmSync(injW.root, { recursive: true, force: true });
}

/* AND FOR THE UN-VENDOR WITNESS (OA-472). Under the old rule the older branch is
 * named, inside the grace, and the board stays green over a vendored file with no
 * source — a real MISSING hidden by a branch's age. */
const UNVENDOR_REGRESSION = 'a branch cut BEFORE the file was vendored is no witness to its removal (OA-472)';
{
  const c = CASES.find((x) => x.label === UNVENDOR_REGRESSION);
  if (!c) throw new Error('prove-red-portal-drift: no case named "' + UNVENDOR_REGRESSION + '" — the self-falsification list is out of date.');
  const injU = regressedStatus([MUTATION_OA472]);
  const r = runCase(c, injU.statusPath);
  const row = r.json ? rowFor(r.json, 'gone.js') : null;
  const rightReason = !r.ok && !!row && row.pendingOn === 'origin/predates';
  if (!rightReason) failed++;
  rows.push([r.ok ? 'STILL PASSES' : rightReason ? 'goes red' : 'RED, WRONG CAUSE',
    'with the OA-472 rule removed: ' + c.label,
    'gone.js pendingOn ' + (row ? row.pendingOn : '(no row)') + ' (wanted origin/predates)',
    r.ok ? 'THIS CASE NO LONGER TESTS THE UN-VENDOR WITNESS'
      : rightReason ? 'the case discriminates: an older branch hid the file before the fix'
      : 'wrong for a reason that is not the old witness rule']);
  if (!KEEP) fs.rmSync(injU.root, { recursive: true, force: true });
}

/* AND FOR THE SQUASH-MERGED WITNESS (OA-479). Under the old rule the stale ref is
 * named, past its grace, and the board goes red -- the preflight's red that morning. */
const SQUASH_REGRESSION = 'a branch already squash-merged into main is no witness (OA-479)';
{
  const c = CASES.find((x) => x.label === SQUASH_REGRESSION);
  if (!c) throw new Error('prove-red-portal-drift: no case named "' + SQUASH_REGRESSION + '" — the self-falsification list is out of date.');
  const injS = regressedStatus([MUTATION_WITNESS]);
  const r = runCase(c, injS.statusPath);
  const row = r.json ? rowFor(r.json, 'qr.js') : null;
  const rightReason = !r.ok && r.code !== 0 && !!row && row.pendingOn === 'origin/squashed';
  if (!rightReason) failed++;
  rows.push([r.ok ? 'STILL PASSES' : rightReason ? 'goes red' : 'RED, WRONG CAUSE',
    'with the OA-479 rule removed: ' + c.label,
    'qr.js pendingOn ' + (row ? row.pendingOn : '(no row)') + ' (wanted origin/squashed)',
    r.ok ? 'THIS CASE NO LONGER TESTS THE SQUASH-MERGE RULE'
      : rightReason ? 'the case discriminates: an unpruned merged branch was red before the fix'
      : 'red for a reason that is not the old witness rule']);
  if (!KEEP) fs.rmSync(injS.root, { recursive: true, force: true });
}

/* AND FOR PIN-BEHIND (OA-480): the chore goes red when it is gated again, and the
 * two stay-red cases go green when the witness is any ref rather than pin..main. */
const PIN_REGRESSIONS = [
  { mutation: MUTATION_OA480_GATE, label: 'the portal AHEAD of the pin, on a later claude-skills main, is PIN-BEHIND (OA-480)', wantCode: 1, want: 'PIN-BEHIND' },
  { mutation: MUTATION_OA480_WITNESS, label: 'the same bytes only on an unmerged claude-skills BRANCH are DRIFTED (OA-480)', wantCode: 0, want: 'PIN-BEHIND' },
  { mutation: MUTATION_OA480_WITNESS, label: 'a portal BEHIND the pin is DRIFTED however far main has moved (OA-480)', wantCode: 0, want: 'PIN-BEHIND' },
  // OA-487: the added file goes red without the fix, and a branch-only one goes green with a widened witness.
  { mutation: MUTATION_OA487, label: 'a file ADDED after the pin, vendored from a later claude-skills main, is PIN-BEHIND (OA-487)', file: ADDED.path, wantCode: 1, want: 'MISSING' },
  { mutation: MUTATION_OA480_WITNESS, label: 'a new file only on an unmerged claude-skills BRANCH is MISSING (OA-487)', file: ADDED.path, wantCode: 0, want: 'PIN-BEHIND' },
  // The portal freeze: the frozen case goes red with the row still FROZEN, so the exemption is the only thing keeping it green.
  { mutation: MUTATION_PORTAL_FREEZE, label: 'the portal is frozen: the same stale copy reads FROZEN and is green', wantCode: 1, want: 'FROZEN' },
];
for (const p of PIN_REGRESSIONS) {
  const c = CASES.find((x) => x.label === p.label);
  if (!c) throw new Error('prove-red-portal-drift: no case named "' + p.label + '" — the self-falsification list is out of date.');
  const injP = regressedStatus([p.mutation]);
  const r = runCase(c, injP.statusPath);
  const file = p.file || 'qr.js';
  const got = r.json ? statusOf(rowFor(r.json, file)) : '(no JSON)';
  const rightReason = !r.ok && r.code === p.wantCode && got === p.want;
  if (!rightReason) failed++;
  rows.push([r.ok ? 'STILL PASSES' : rightReason ? 'goes wrong' : 'WRONG, BAD CAUSE',
    'with ' + p.mutation.why + ': ' + c.label,
    'exit ' + r.code + ', ' + file + ' read ' + got + ' (wanted exit ' + p.wantCode + ', ' + p.want + ')',
    r.ok ? 'THIS CASE NO LONGER TESTS THE PIN-BEHIND RULE'
      : rightReason ? 'the case discriminates' : 'wrong for a reason that is not the mutation']);
  if (!KEEP) fs.rmSync(injP.root, { recursive: true, force: true });
}

/* AND THE WORKLIST'S HALF (OA-480): pinBehindRows() names qr.js against a later
 * main and nothing against a side branch, from the lock's pin rather than HEAD. */
const PIN_ROWS = [{ ahead: 'main', want: 1 }, { ahead: 'branch', want: 0 }, { ahead: 'before', want: 0 }];
for (const p of PIN_ROWS) {
  const portal = portalRepo({ mainStale: true, mainStaleAgeHours: 48 });
  const skills = skillsRepo({ ahead: p.ahead });
  const pin = git(skills, ['rev-parse', 'HEAD']);
  git(skills, ['checkout', '--quiet', '--detach', 'refs/remotes/origin/main']);   // the laptop: checkout at main, pin in the lock
  const got = require('../assets/pin_behind.js').pinBehindRows({ portal, skillsRoot: skills, pin }).rows;
  const ok = got.length === p.want && (!p.want || got[0].file === 'qr.js');
  if (!ok) failed++;
  rows.push([ok ? (p.want ? 'green' : 'caught') : 'WRONG', 'pinBehindRows, the portal\'s bytes ' + (p.ahead === 'main' ? 'on a later main' : p.ahead === 'branch' ? 'on a side branch' : 'before the pin'),
    got.length + ' row(s), wanted ' + p.want, 'the worklist\'s engine-stale-pin row is the same witness as the board\'s']);
  if (!KEEP) for (const d of [portal, skills]) fs.rmSync(d, { recursive: true, force: true });
}

const TOTAL = CASES.length + REGRESSION_SUBJECTS.length + 5 + PIN_REGRESSIONS.length + PIN_ROWS.length;
const w = [14, 62, 46];
for (const r of rows) console.log(r[0].padEnd(w[0]) + r[1].padEnd(w[1]) + r[2].padEnd(w[2]) + r[3]);
if (KEEP) for (const k of kept) console.log('kept  ' + k);

if (failed) {
  console.error('\n' + failed + ' of ' + TOTAL + ' cases did not behave as claimed — the vendoring verdict is not what status.js says it is.');
  process.exitCode = 1;
} else {
  console.log('\nall ' + TOTAL + ' cases behaved as claimed: the verdict is about a named ref, it still goes red when that ref is stale, '
    + 'a local re-vendor that has not merged reads PENDING rather than green, the population follows the ref too, a portal with no git says so, '
    + 'the VENDORED FIXTURE copy is read off the same ref and says BEHIND without going red, '
    + 'a merge landing straight on origin/main gets the same grace a pushed branch always has, '
    + 'a branch merely behind main is never named as its re-vendor, '
    + 'a branch older than a vendored file is never named as its un-vendor, '
    + 'a branch already squash-merged into main is never named as its re-vendor, '
    + 'a portal ahead of the pinned engine on a later claude-skills main is a PIN-BEHIND chore while a branch, a behind portal or a clone with no main stays DRIFTED, '
    + 'a file added after the pin is the same chore while one no merged commit ever had stays MISSING, '
    + 'and every tree/time/witness/pin case goes wrong the moment its own fix is taken back out.');
}
