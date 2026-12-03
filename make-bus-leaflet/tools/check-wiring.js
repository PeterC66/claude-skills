/*
 * check-wiring.js — is every gate and harness in this repository actually
 * scheduled, and does CI run it the way `npm run` does?
 *
 *   node tools/check-wiring.js            # report; exit 1 if anything is unwired
 *   node tools/check-wiring.js --list     # print the full table, exit 0
 *   node tools/check-wiring.js --json     # the same answer as JSON on stdout,
 *                                         # plus every `npm run` invocation CI
 *                                         # makes; exit code as the report
 *
 * `--json` exists for `tools/prove-all.js` (buses-data OA-351), which runs every
 * invocation this file finds. It adds no enumeration of its own: the list of
 * harnesses has one owner, and it is this file.
 *
 * Run from `C:\Buses\claude-skills\make-bus-leaflet` — the engine's own
 * folder. No placeholders.
 *
 * WHY THIS EXISTS (buses-data OA-224, Tier 2.3). This repository accumulates
 * falsification harnesses faster than it accumulates the CI steps that run them,
 * and the gap is invisible: every one of them passes when a person runs it, and
 * nothing anywhere says which ones a person is the only thing running. The
 * 2026-09-01 codebase review counted the unscheduled files by hand; a count
 * made by hand is right on the day it is made.
 *
 * It asks TWO questions, and the second is the one nobody thinks of:
 *
 *   1. Is every runnable tool reachable by name — does it have an npm script?
 *      A tool nobody can name is a tool nobody adds to a workflow.
 *   2. Does `gates.yml` run it THROUGH that script, or does it rebuild the
 *      command? A rebuilt command is a second copy of the invocation, and the
 *      two drift: four python harnesses are `python` in package.json and
 *      `python3` in the workflow, so `npm run test:prove-red-days-resolution`
 *      and the CI step of the same name are not the same command. On a machine
 *      where `python` is Python 2, or absent, the local one is broken and the
 *      green tick says nothing about it.
 *
 * WHAT IT FOUND ON ITS FIRST RUN, 2026-09-02: `tools/prove-red.js` — the
 * 226-mutation suite that falsifies the whole unit suite — has NEVER been in
 * `gates.yml`. `git log -S` over that file returns nothing. Meanwhile
 * `buses-data/CLAUDE.md` said, in writing, "Both now run in CI too, as steps in
 * the `gates` job — they never did until 2026-08-28", about that suite and
 * `prove-red-gates.js`. One of the two was true.
 *
 * EXCEPTIONS ARE DECLARED, NOT INFERRED. A script may be absent from the
 * workflow only with a written reason, and the reason has to say what would have
 * to change for it to be scheduled. The list is checked in both directions: an
 * exception naming a script that no longer exists is a finding, because
 * otherwise the exception list becomes where stale decisions go to be believed.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ENGINE = path.resolve(__dirname, '..');
const SKILLS = path.resolve(ENGINE, '..');
/** This tool's own manifest, as the workflow spells it: `make-bus-leaflet`. */
const ENGINE_REL = path.basename(ENGINE);
const WORKFLOW = path.join(SKILLS, '.github', 'workflows', 'gates.yml');

/*
 * Files in tools/ that are not runnable tools. Each needs a reason, and the
 * reason has to be about what the file IS, not about whether we got round to it.
 */
const NOT_A_TOOL = {
  'line-ratchet.json': 'the ratchet ledger — data, read by line-ratchet.js',
};
/** Spec files passed AS AN ARGUMENT to another tool; they run nothing alone. */
const SPEC_OF = {
  'branch-coverage.js': /^branch-coverage\..+\.js$/,
};

/*
 * Scripts `gates.yml` does not run, each with the reason it cannot. A reason
 * must say what would have to change — "needs X" — so that a later reader can
 * tell a deliberate exclusion from an oversight nobody revisited.
 *
 * KEYED BY MANIFEST, since OA-346. Two skills in this repository both call a
 * script `test:prove-red`, and a flat table could not tell them apart — nor
 * could the join itself, which is the fault half 2 of that action is about.
 * A key naming no manifest is a finding, like every other entry here.
 */
const NOT_IN_CI = {
  'bus-work': {
    // Its sixteen harnesses are all scheduled individually, which is why this is
    // empty rather than absent: an empty table is a manifest that has been looked
    // at, and a missing one is a manifest nobody has.
  },
  'make-bus-leaflet': {
    // FIVE OF THESE REASONS WERE FALSE ON 2026-10-11 (codebase review, R2 N35), each
    // describing where a script ran on the day it was written. The join this table is
    // half of — does buses-data's gates.yml run it? — lives in another repository and
    // nothing here can read it, so the reasons below name the buses-data STEP rather
    // than a hope, and the next review re-reads that file (R2 M20 is the cross-repository
    // join that would make this prose unnecessary).
    'test:prove-red-status':
      'needs the buses estate AND a portal checkout; buses-data\'s own gates.yml runs it in its status job, through this npm script, with both checkouts beside it',
    'test:prove-red-attribution':
      'needs the buses estate; buses-data\'s gates.yml runs it in the step "Prove the attribution gate can go red", through this npm script, beside the gate it falsifies',
    'test:prove-red-external-spokes':
      'reads Ramsey\'s ci-reference AND _gtfs/naptan.sqlite, which is UNTRACKED; against a tracked-only checkout it prints SKIP and exits 0, so no CI job anywhere can give it its subject (buses-data\'s gates.yml says the same, in the comment that declines to wire it). Run by hand on the laptop',
    'gate:attribution':
      'needs the buses estate; run by the rollout, and estate-wide by buses-data\'s gates.yml in the step after its falsifier, through this npm script',
    'gate:latest-mirrors':
      'its subject is each map\'s _latest/verification.docx, which is UNTRACKED and does not survive actions/checkout: buses-data dropped the step on 2026-10-05 (8a455d89) after it read MISSING for every map on a fresh clone. A local instrument now, run by hand from make-bus-leaflet; it would be scheduled again only if the mirror became tracked',
    'test:prove-red-latest-mirrors':
      'builds its own fixture and needs no estate, but it went with its gate when buses-data dropped the pair on 2026-10-05 (8a455d89), so the harness and its subject stay unscheduled together. It would be wired beside the gate wherever the gate is',
    'gate:extraction':
      'needs the buses estate; run by hand after an extraction, where its whole job is to report nothing moved',
    'gate:dark-paths':
      'needs the buses estate; run by the rollout over the sheets it just built',
    'gate:branch-coverage':
      'takes a spec file as its argument and answers a question about the committed maps, not a pass/fail',
    'test:prove-lane-mirror':
      'needs the buses estate AND renders every town twice — minutes, not seconds; run by hand when laneOrientation is touched',
    'census:lanes':
      'needs the buses estate AND renders every internal sheet on it — minutes, not seconds — and answers a question (how the offsetter treats each sheet, OA-176 4.21) rather than a pass/fail; run by hand when lane offsets, laneRibbon or a corridor family are touched. Its tool had no npm script from 2026-09-04 to 2026-09-05, and this check was red on every push in between',
    'sweep:scratch':
      'a housekeeping sweep, not a check — it DELETES scratch folders, and a CI runner has none; run by hand on the laptop. It escaped this file entirely until 2026-09-03 because its name carries neither prefix (the review\'s engine-pipeline N27), which is why the rule above now reads what a script DOES rather than what it is called',
    'test:prove-s6':
      'seeds from a town\'s TRACKED S1/S2/S3 runs and its redteam.json, and is bound to one town by name — its route families, its headsigns, its stop codes. That is a claim about buses-data\'s estate rather than about this engine, and the fixture estate here carries ci-reference packs and one S3 run per map, which is deliberately not enough to pose it. Wired into buses-data\'s own gates.yml on 2026-09-18 (OA-398) IN THE SAME CHANGE that removed it here, because it ran nowhere else and a move without the other half is a deletion. It would come back if this repository gained a fixture town with full stage runs',
    'test:prove-red-silent-faults':
      'its subjects are the zero-touch trial\'s own builds of 28-30 November, kept since 3 December 2026 with their stop registers in C:/Buses/runs/silent-faults-fixtures, which is in no repository and survives no checkout; it exits 2 where they are absent. The same six checks are proved in CI on synthetic builds by test/silent_faults.test.js. Run by hand on the laptop after changing silent_faults.js (buses-data plan T6)',
    'test:prove-red-sweep':
      'its run-4 case asserts an EXACT SET OF SEVEN MAPS BY NAME — the packs with no river geometry of their own — which is a fact about buses-data\'s estate and about nothing here. Re-deriving that set for the fixture estate would be a second implementation of the engine\'s own protection rule, and the harness\'s own header records that the first attempt at exactly that confidently listed a town the rule does not reach. It already ran in buses-data\'s gates.yml, so 2026-09-18 (OA-398) removed it here rather than moving it. It would come back if the fixture estate could state that set without re-deriving it',
    'prove:all':
      'it IS the local run of every step here (buses-data OA-351): it reads this file\'s --json and runs each `npm run` invocation CI makes, so scheduling it would run every harness twice. It would belong in CI only if the workflow stopped running its harnesses one step at a time',
    'measure:days-vocabulary':
      'needs the buses estate, and answers a question — which `days` strings eight towns actually wrote, and what parse_days makes of each — rather than a pass/fail. It is the standing re-measurement behind the fixture list in test/python/test_gtfs_refresh_report.py, which is a copy of an estate this repository cannot see; run it from the buses-data root whenever a town file gains a service, and reconcile what it prints against that list. A gate here would have to assert the vocabulary, and the vocabulary is the half people are allowed to change',
  },
};

/*
 * Steps that run a RAW command instead of an npm script, each with the reason it
 * cannot be routed through one. Keyed by the step's `name:`, which is what a
 * reader of the workflow sees; two steps sharing a name share one entry, which is
 * why the reason has to be about the KIND of command rather than about one job.
 *
 * WHY THIS TABLE EXISTS (buses-data OA-346, from the 2026-09-14 review's R2 N34).
 * Question 2 below asks whether CI runs a script THROUGH `npm run` — but it could
 * only ask that of a command it recognised as belonging to a script. A step with
 * a raw `run:` was invisible to the whole check by construction, which is the
 * same blind spot one level up: the instrument could only see what it already
 * knew the form of. A raw step is now a finding unless it is declared here, so
 * the population the question is asked of is every step in the file.
 *
 * `npm ci` and `npm test` are raw by this rule too, deliberately: the rule is
 * structural — every command line in the step is `npm run <script>`, or the step
 * is declared — because any rule that special-cased a list of "fine" commands
 * would be a second list to keep true.
 */
const RAW_STEPS = {
  'Install engine dependencies':
    'npm ci — installing the dependencies is what makes the scripts runnable, so it cannot itself be one. Appears in every unit job and the status job',
  'Unit suite':
    '`npm test` is npm\'s own lifecycle script and `npm run test` is the same command; there is nothing to drift',
  'All three unit jobs succeeded':
    'the join that keeps the required check named `unit` true of all three unit jobs. It reads `needs`, which exists only inside the workflow run, so no script outside it has anything to be given',
  'Install the engine\'s Python dependencies':
    'pip install -r requirements.txt — the same shape as npm ci, one layer down',
  'Prove the stamp policy and its scope rule can go red':
    'runs in skills/stamp-docs, which has NO package.json, so there is no script to route through. It would stop being raw only if that skill gained a manifest — and then it would join the manifest enumeration below',
  'Prove stamping at commit time makes the committed stamp describe its commit':
    'the same skills/stamp-docs, with NO package.json -- see the policy entry above. It drives docstamp.py --staged and the audit through real hooks in a scratch repository, and it stops being raw on the day that skill gains a manifest, together with the entry above',
  'Prove the file-hygiene checker can go red':
    'a shared checker in skills/tools/, run from the repository root, which has no package.json — the shared tools are deliberately outside every skill\'s manifest so all three repositories can run them the same way',
  'Files carry no BOM, no trailing whitespace, no missing newline':
    'the same shared skills/tools/ checker; see the entry above',
  'Prove the table checker can go red':
    'a shared checker in skills/tools/ — see above',
  'Prove the doc-link checker can go red':
    'a shared checker in skills/tools/ — see above',
  'Prove the acronym checker can go red':
    'a shared checker in skills/tools/ — see above',
  'Prove the exclusion-field gate can go red':
    'a shared checker in skills/tools/ — see above',
  'Prove the S6 claims gate can go red':
    'a shared checker in skills/tools/ — see above',
  'Tables are still tables':
    'a shared checker in skills/tools/ — see above',
  'Links, anchors, §n citations and documented commands':
    'a shared checker in skills/tools/ — see above',
  'Every short form a reader meets is one they can look up':
    'a shared checker in skills/tools/ — see above',
  'Fetch the portal\'s branch tips (so an open re-vendor reads pending, not DRIFTED)':
    'raw git against the checked-out portal — plumbing for the step after it, not a gate, and it belongs to no skill',
  'Which two commits is this verdict about':
    'a shell block writing the step summary — it names the two SHAs this verdict is about and runs no tool. It said THREE until 2026-09-18, when OA-398 removed the buses-data checkout',
  'What Node does the deployment image use?':
    'a shell block reading the portal\'s Dockerfile; its subject is the portal repository, which has its own manifest and its own workflow',
  'Run gates (JSON + step summary)':
    'a shell block running assets/gates.js and writing its JSON into the step summary; the redirection is the point and cannot live in a script',
};

const args = process.argv.slice(2);
if (args.some((a) => a === '--help' || a === '-h')) {
  console.log('usage: node tools/check-wiring.js [--list | --json]   (run from make-bus-leaflet/)');
  process.exit(2);
}
const listAll = args.includes('--list');
const asJson = args.includes('--json');
const unknown = args.filter((a) => a !== '--list' && a !== '--json');
if (unknown.length) {
  console.error(`unknown argument: ${unknown.join(' ')}`);
  process.exit(2);
}

if (!fs.existsSync(WORKFLOW)) {
  console.error(`Cannot find the workflow at ${WORKFLOW}.`);
  console.error('This check reads gates.yml; without it there is nothing to compare against.');
  process.exit(2);
}

const gitLines = (argv, cwd) => require('child_process')
  .execFileSync('git', argv, { cwd, encoding: 'utf8' })
  .split(/\r?\n/).filter(Boolean);

/*
 * EVERY PACKAGE MANIFEST IN THE REPOSITORY, enumerated rather than listed
 * (buses-data OA-346 half 2, from the 2026-09-14 review's R3 G3).
 *
 * This check read ONE manifest — the engine's — for its whole life, while
 * `bus-work` holds sixteen falsification harnesses of its own, twelve of them
 * written in a fortnight. The fastest-growing corpus in the estate was outside
 * the join whose entire job is to ask whether a harness is scheduled, and a join
 * instrument with a blind spot is worse than none: it reports the healthiest
 * possible state about the half it can see and says nothing about the other.
 *
 * ENUMERATED FROM GIT, not from a list, or this row repeats itself the next time
 * a skill grows a package.json — and from the index rather than the disk, for the
 * reason the tools/ enumeration below gives.
 */
const manifestDirs = gitLines(['ls-files', '--full-name', '*package.json'], SKILLS)
  .filter((f) => !f.includes('node_modules/'))
  .map((f) => path.posix.dirname(f))
  .filter((d) => d && d !== '.')
  .sort();

const yml = fs.readFileSync(WORKFLOW, 'utf8');

/*
 * Parse the workflow into STEPS rather than into a flat list of command lines.
 * A step is `{ name, dir, cmds }` — its `name:`, its `working-directory:` if it
 * declares one, and every command line it actually runs.
 *
 * It used to be flat, and two things were impossible while it was: a step with a
 * raw command could not be named (there was nothing to name), and a `npm run X`
 * could not be attributed to the MANIFEST it runs against, so a script called X
 * in one skill read as scheduled because a different skill's step of the same
 * name existed. Both are the same fault — the flat list threw away the only two
 * fields that say what a command is about.
 *
 * Only what CI actually RUNS. A tool named in a comment is not scheduled, and
 * this workflow is heavily commented — the whole point is to ask what it reads.
 * That holds INSIDE a `run: |` block too: a `#` line there is a shell comment.
 */
function parseSteps(text) {
  const indentOf = (l) => l.match(/^\s*/)[0].length;
  const steps = [];
  let cur = null;
  let blockIndent = null;
  for (const line of text.split(/\r?\n/)) {
    if (blockIndent !== null) {
      if (/^\s*$/.test(line)) continue;
      if (indentOf(line) > blockIndent) {
        const cmd = line.trim();
        if (!cmd.startsWith('#')) cur.cmds.push(cmd);
        continue;
      }
      blockIndent = null;
    }
    const start = line.match(/^\s*-\s+name:\s*(.+)$/);
    if (start) {
      cur = { name: start[1].trim().replace(/^['"]|['"]$/g, ''), dir: null, cmds: [] };
      steps.push(cur);
      continue;
    }
    if (!cur) continue;
    const wd = line.match(/^\s*working-directory:\s*(.+)$/);
    if (wd) { cur.dir = wd[1].trim().replace(/^['"]|['"]$/g, ''); continue; }
    const run = line.match(/^(\s*)run:\s*(.*)$/);
    if (run) {
      const rest = run[2].trim();
      if (/^[|>][+-]?$/.test(rest)) blockIndent = run[1].length;
      else if (rest) cur.cmds.push(rest);
    }
  }
  return steps;
}

const steps = parseSteps(yml);
const runSteps = steps.flatMap((s) => s.cmds);
const ciCommands = runSteps.join('\n');

const findings = [];
const rows = [];

/*
 * A step belongs to a manifest when its `working-directory:` IS that manifest's
 * directory. The workflow checks this repository out under `skills/`, so the
 * value reads `skills/bus-work`; matching on the tail rather than on the whole
 * path keeps that checkout path out of this file, since it is the workflow's
 * choice and not ours.
 *
 * THIS IS THE HALF THAT WAS NOT MERELY MISSING BUT WRONG. Matching `npm run X`
 * against every command in the file — which is what a flat list can do — reads
 * `bus-work`'s `test:prove-red` as scheduled because the ENGINE has a step of
 * that name. Two skills here both call a script `test:prove-red`, so widening the
 * join without scoping it would have manufactured a green answer for a script no
 * step runs, in the check whose subject is exactly that mistake.
 */
const stepsIn = (rel) => steps.filter((s) => s.dir && (s.dir === rel || s.dir.endsWith(`/${rel}`)));

/*
 * A script is in the join when its command NAMES A FILE — `node tools/x.js`,
 * `python3 test/python/run.py`, `node assets/prove-red-loop-lock.mjs`.
 *
 * It was `tools/*.(js|py)` until OA-346, which was the engine's own layout
 * written into the rule: `bus-work` keeps its harnesses in `assets/`, so every
 * one of them failed the test for not being in a folder its skill does not have.
 * What a script DOES is a fact; where one skill happens to put its tools is not.
 *
 * An aggregate — `npm run a && npm run b` — names no file and stays outside,
 * which is right: it is an alias for other scripts, and each of those is asked
 * about on its own. `npm test` (`node --test`) is outside for the same reason
 * and `gates.yml` runs it by name. `test:python` used to be outside because it
 * names a .py that is not under tools/; it is now INSIDE the join and green,
 * which is one small thing this widening bought.
 */
const NAMES_A_FILE = /[\w./@-]*[\w-]+\.(?:js|mjs|cjs|py)\b/;

/** One manifest's answer, so the report can say how big the join actually is. */
const audited = [];
/*
 * Every `npm run <script> [-- <args>]` line a step runs in a manifest's own
 * working-directory, with its arguments as the workflow spells them. Read by
 * `--json` only; the report above does not need them. The same line appearing
 * twice in one manifest is one invocation.
 */
const invocations = [];
const NPM_RUN_LINE = /^npm run ([\w:.-]+)(?:\s+--\s+(.*))?\s*$/;

for (const rel of manifestDirs) {
  const dir = path.join(SKILLS, ...rel.split('/'));
  const scripts = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts || {};
  const mySteps = stepsIn(rel);
  const myCommands = mySteps.flatMap((s) => s.cmds).join('\n');
  const notInCi = NOT_IN_CI[rel] || {};

  // --- 1. every runnable tool is reachable by name --------------------------
  //
  // Asked of a manifest that HAS a tools/ folder. It is a question about that
  // convention — one folder holding the runnable gates — and a skill that keeps
  // its harnesses beside its code has no such folder to audit. Question 2 below
  // is the one that reaches every manifest.
  //
  // TRACKED files, not the disk. tools/ collects gitignored scratch (a gate's
  // before/after baselines), and a check that read the disk would report a
  // neighbouring session's working files as unscheduled tools.
  const toolFiles = gitLines(['ls-files', 'tools/'], dir)
    .map((f) => f.replace(/^tools\//, '')).sort();
  const sourceFiles = gitLines(['ls-files', '*.js', '*.mjs', '*.cjs'], dir).sort();
  const allScriptText = Object.values(scripts).join('\n');
  for (const file of toolFiles) {
    if (NOT_A_TOOL[file]) continue;
    const owner = Object.entries(SPEC_OF).find(([, re]) => re.test(file));
    if (owner) continue;
    // tools/lib/ holds LIBRARIES — code a tool requires and nothing runs (the
    // first is tools/lib/baseline.js, buses-data OA-353, 2026-09-16). "Which npm
    // script names it" has no answer for a library by construction, so asking
    // it here reported the estate's first shared library as an unscheduled tool.
    // The question that DOES apply is the mirror one: does any tracked source in
    // this manifest load it. A library nobody requires is a dark file — the
    // shape gen_external_busway.js took for a day (buses-data CLAUDE.md, "none
    // of those gates can see a file no map runs") — and this is the only place
    // that asks. Matched on a require()/import string ending in lib/<stem>, with
    // or without its extension, so a mention in a comment is not a reader.
    if (file.startsWith('lib/')) {
      const stem = file.replace(/^lib\//, '').replace(/\.(?:c?js|mjs)$/, '');
      const loads = new RegExp(`(?:require\\(|from\\s+)['"][^'"]*\\blib/${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.c?js|\\.mjs)?['"]`);
      const readers = sourceFiles.filter((f) => f !== `tools/${file}`
        && loads.test(fs.readFileSync(path.join(dir, f), 'utf8')));
      if (!readers.length) {
        findings.push(`${rel}/tools/${file} is required by no tracked source — a library nothing loads is a dark file. Delete it, or require it from the tool it serves.`);
      }
      continue;
    }
    if (!/\.(js|py)$/.test(file)) {
      findings.push(`${rel}/tools/${file} is neither a .js/.py tool nor declared in NOT_A_TOOL.`);
      continue;
    }
    if (!allScriptText.includes(`tools/${file}`)) {
      findings.push(`${rel}/tools/${file} has no npm script — nothing can name it, so nothing will schedule it.`);
    }
  }
  if (rel === ENGINE_REL) {
    for (const file of Object.keys(NOT_A_TOOL)) {
      if (!toolFiles.includes(file)) findings.push(`NOT_A_TOOL names tools/${file}, which is not there. Delete the entry.`);
    }
  }

  // --- 2. every gate and harness is scheduled, and scheduled BY NAME ---------
  //
  // EVERY SCRIPT THAT NAMES A FILE, not every script whose NAME begins test: or
  // gate:.
  //
  // It was the prefix rule until 2026-09-03, and the 2026-09-03 review found what
  // that costs (engine-pipeline N27): `sweep:scratch` -> `tools/sweep-scratch.js`
  // was named, unscheduled and undeclared, and invisible to the check whose whole
  // job is to notice that. A NAME is a convention somebody has to remember; what a
  // script DOES is a fact. Any future harness registered under a third prefix
  // escaped the old rule the same way, silently, which is the failure mode this
  // file exists to end -- the same shape as the four python/python3 divergences
  // below, one level up.
  const gateScripts = Object.keys(scripts).filter((n) => NAMES_A_FILE.test(scripts[n]));
  for (const name of gateScripts) {
    const cmd = scripts[name];
    const target = (cmd.match(NAMES_A_FILE) || [])[0];
    const viaNpm = new RegExp(`npm run ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'm').test(myCommands);
    const rebuilt = !viaNpm && target && myCommands.includes(target);
    const status = viaNpm ? 'npm run' : rebuilt ? 'REBUILT' : 'absent';
    rows.push({ manifest: rel, name, cmd, status });

    if (rebuilt) {
      const ciLine = mySteps.flatMap((s) => s.cmds).find((l) => l.includes(target)) || '';
      findings.push(
        `${rel} ${name}: CI rebuilds the command instead of running the script.\n` +
        `      package.json:  ${cmd}\n` +
        `      gates.yml:     ${ciLine}\n` +
        `      Two copies of one invocation drift. Use \`npm run ${name}\`.`);
    }
    if (status === 'absent' && !notInCi[name]) {
      findings.push(
        `${rel} ${name} is in no workflow step running in ${rel}. Either add it to\n` +
        `      gates.yml, or declare it in NOT_IN_CI["${rel}"] with a reason saying what\n` +
        `      would have to change.`);
    }
  }

  for (const name of Object.keys(notInCi)) {
    if (!gateScripts.includes(name)) {
      findings.push(`NOT_IN_CI["${rel}"] names "${name}", which is not a script any more. Delete the entry.`);
    } else if (!notInCi[name].trim()) {
      findings.push(`NOT_IN_CI["${rel}"]["${name}"] has no reason. An exclusion with no reason is a hole.`);
    }
  }

  for (const st of mySteps) {
    for (const line of st.cmds) {
      const m = line.match(NPM_RUN_LINE);
      if (!m || invocations.some((v) => v.manifest === rel && v.line === line)) continue;
      invocations.push({ manifest: rel, step: st.name, script: m[1], args: m[2] || '', line });
    }
  }

  audited.push({ rel, tools: toolFiles.length, gates: gateScripts.length, steps: mySteps.length });
}

for (const rel of Object.keys(NOT_IN_CI)) {
  if (!manifestDirs.includes(rel)) {
    findings.push(`NOT_IN_CI names the manifest "${rel}", which this repository does not have. Delete the entry.`);
  }
}

// --- 3. `npm run <name> --flag` silently loses the flag ---------------------
//
// npm parses a `--flag` after the script name as an npm CONFIG option, not as an
// argument to the script: it warns on stderr and passes the script nothing. The
// separator is `--`. This is not hypothetical -- it is how this very check was
// wired in on 2026-09-02: two steps became
// `npm run test:prove-red-rollout-stamp --buses "..."`, npm ate `--buses`, the
// tool fell back to its laptop default and CI failed on a Windows path. Worse
// than failing: a tool whose default happens to be right would have gone GREEN
// while being handed nothing.
for (const line of runSteps) {
  const m = line.match(/npm run ([\w:.-]+)\s+(--[\w-]+)/);
  if (m && m[2] !== '--') {
    findings.push(
      `a workflow step passes a flag to npm, not to the script:\n` +
      `      ${line}\n` +
      `      npm reads "${m[2]}" as its own config and the script is handed nothing.\n` +
      `      Write \`npm run ${m[1]} -- ${m[2]} ...\`.`);
  }
}

// --- 4. every RAW step is declared ------------------------------------------
//
// A step is routed if EVERY command line in it is `npm run <script>`; anything
// else is raw and needs an entry in RAW_STEPS. Structural, not a list of
// commands we have decided are acceptable — a rule that named `npm ci` and `pip`
// as fine would be a second list to keep true, and the next raw form would slip
// in under it exactly as raw steps slipped past the whole check until now.
const isNpmRun = (c) => /^npm run [\w:.-]+/.test(c);
const rawSteps = steps.filter((s) => s.cmds.length && !s.cmds.every(isNpmRun));
for (const st of rawSteps) {
  if (RAW_STEPS[st.name] === undefined) {
    findings.push(
      `the step "${st.name}" runs a raw command, and RAW_STEPS does not declare it.\n` +
      `      gates.yml:     ${st.cmds[0]}${st.cmds.length > 1 ? `   (+${st.cmds.length - 1} more line(s))` : ''}\n` +
      `      A raw command is a second copy of an invocation with no script behind it.\n` +
      `      Either run it through an npm script, or declare it in RAW_STEPS with a\n` +
      `      reason saying why it cannot be one.`);
  } else if (!RAW_STEPS[st.name].trim()) {
    findings.push(`RAW_STEPS["${st.name}"] has no reason. An exclusion with no reason is a hole.`);
  }
}
const rawNames = new Set(rawSteps.map((s) => s.name));
for (const name of Object.keys(RAW_STEPS)) {
  if (!rawNames.has(name)) {
    findings.push(
      `RAW_STEPS names the step "${name}", which no longer runs a raw command.\n` +
      `      Delete the entry — otherwise this table is where stale decisions go to be believed.`);
  }
}

// --- report ----------------------------------------------------------------

// THE REPORT SAYS WHAT THE JOIN COVERED, not just what it found. A join
// instrument that prints a verdict and not a population cannot be read for the
// thing that was wrong with it for its whole life — that it was asking about one
// manifest out of two. The per-manifest line is how a reader sees a skill enter
// the join, or fail to.
const declaredExceptions = Object.values(NOT_IN_CI).reduce((n, t) => n + Object.keys(t).length, 0);
const byStatus = (s) => rows.filter((r) => r.status === s).length;

if (asJson) {
  process.stdout.write(JSON.stringify({
    skills: SKILLS,
    manifests: audited,
    rows,
    notInCi: NOT_IN_CI,
    invocations,
    rawSteps: rawSteps.map((s) => s.name),
    findings,
  }, null, 2) + '\n');
  process.exit(findings.length ? 1 : 0);
}

console.log(`check-wiring — ${SKILLS}`);
console.log(`  ${audited.length} package manifest(s) in the join, ${rows.length} script(s) naming a file between them`);
for (const a of audited) {
  console.log(`    ${a.rel.padEnd(18)} ${String(a.gates).padStart(3)} gate script(s), ${String(a.tools).padStart(3)} file(s) in tools/, ${String(a.steps).padStart(3)} workflow step(s)`);
}
console.log(`  scheduled by name: ${byStatus('npm run')}   rebuilt in the workflow: ${byStatus('REBUILT')}   not in CI: ${byStatus('absent')} (${declaredExceptions} declared)`);
console.log(`  ${steps.length} workflow step(s), ${rawSteps.length} of them running a raw command (${Object.keys(RAW_STEPS).length} declared)`);

if (listAll) {
  console.log('');
  const sorted = rows.sort((a, b) => a.manifest.localeCompare(b.manifest) || a.name.localeCompare(b.name));
  for (const r of sorted) {
    const declared = (NOT_IN_CI[r.manifest] || {})[r.name];
    const note = r.status === 'absent' && declared ? `  — ${declared}` : '';
    console.log(`  ${r.status.padEnd(8)} ${r.manifest.padEnd(17)} ${r.name.padEnd(34)}${note}`);
  }
  process.exit(0);
}

if (findings.length) {
  console.log('');
  for (const f of findings) console.error(`  ! ${f}`);
  console.error(`\ncheck-wiring: ${findings.length} finding(s).`);
  process.exit(1);
}
console.log('  every tool is named, every gate is scheduled, and CI runs each one through its own script.');
process.exit(0);
