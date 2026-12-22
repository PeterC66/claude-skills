---
name: review-bus-codebases
description: Run the recurring style, standards, consistency, structure and maintainability review of the codebases the new BusMaps.uk approach runs — buses-data (the records and checkers), claude-skills (the engine code busmaps builds with) and busmaps (the public pipeline, site and worker) — the same way every time, so each run is comparable with the last. The portal and the hand-map tooling are out of scope. Four read-only reviewers take one slice each from fixed briefs, classify every prior finding as closed, still open or changed before listing new ones, and a measurer prints the standing counts (generator sizes, helper copies, laptop paths, test wiring) as numbers rather than impressions; the consolidating session re-measures the heaviest claims, writes the dated plan and evidence documents into Development Docs, updates the backlog row and re-dates the commitment. Use when asked to "review the codebases", "run the codebase review", "how is the refactor holding", "has the estate drifted", "is it time for the code review", or when the codebase-review commitment on the board falls due. Recommends and records; it does not change code.
---

# Review the bus codebases, the same way every time

**What this is for.** On 2026-09-01 a one-off review found that a refactor's rule had been stated and not followed: the main generator regrew 29% in five days under a rule that said new logic goes in a module. The finding was only possible because somebody compared a number in a headline with `wc -l`. This skill makes that comparison routine. Each run reads the previous run's findings, says which are closed, and prints the same counts, so drift is measured rather than felt. The first run and its plan are `Development Docs\codebase-review_2026-09-01.md` in buses-data (`C:\Buses\buses-data`), and the evidence shape every later run copies is its companion `codebase-review-findings_2026-09-01.md`.

**Cadence, decided by Peter on 2026-09-02:** once after each tier of OA-224 lands, and then fortnightly once Tier 5 is done. The chase is a dated entry `codebase-review` in `Development Docs/commitments.json` in buses-data, which the board prints and bus-work ranks; the last step of every run is to re-date it. **Since 19 December 2026 the plan waits on this review:** item 7, the catalogue run, names it as something to run before the first catalogue build, so a run now is a gate on the catalogue, not only a periodic check.

**This skill changes no code.** Its output is two documents, a backlog row and a commitment date. If a run finds something that needs fixing now, it files it and says so in the plan.

## The three codebases, and what is in scope

The review measures the NEW approach: the plan *Every English town, unattended* (`BusMapsUK/Every English town, unattended - the plan 2026-11-30.md` in buses-data), in which busmaps builds every town's map with the engine it pins. Scope was set on 2026-12-21, when the portal was frozen and retiring and the hand-map process was superseded. Code that the new approach does not run is not reviewed and not measured.

| Repo | Where | In scope | Out of scope |
|---|---|---|---|
| buses-data | `C:\Buses\buses-data` | the documentation checkers, `assemble.mjs`, the hooks, `gates.yml`, the root files, the plan and the backlog | `Areas/`, `Places/` (hand maps), `_archive/`, `_gtfs/` (the old monthly refresh, retired by `_gtfs/refresh-retired.json`) |
| claude-skills | `C:\Buses\claude-skills` | the engine's closure in `make-bus-leaflet/assets/` (the 42 files `engineFiles()` lists), the Python that busmaps calls, the engine's tests and tools | the hand-map tooling in `assets/` (rollout, verify, stage, edit), the satellite skills (`make-place-bus-leaflet`, `bus-work`, `audit-bus-leaflet`, `audit-map-tailoring`), this skill |
| busmaps | `C:\Buses\busmaps` | `pipeline/`, `site/`, `worker/`, `tests/`, the workflows, `towns/` and `state/` as the runbook describes them | none of it: the whole repository is the new approach |
| community-bus-maps | `C:\Buses\community-bus-maps` | nothing | the whole portal (frozen since 4 December 2026, retiring at plan stage E; plan item 10 removes what served the old approach) |

**Run the scope again whenever the plan retires something.** The lists above are the state on 21 December 2026. Plan items 10 and 11 will remove most of what is out of scope; when they land, the out-of-scope rows become empty and the measurer's populations shrink with them. A file the closure stops reaching drops out of the measure by itself.

## Procedure

**1. Start from the last run.** Find the newest `Development Docs/codebase-review-findings_<date>.md` and `codebase-review_<date>.md` in buses-data and read the plan's *Where this stands* table and the backlog row it names (OA-224 as at 2026-09-02). Before anything else, look for another session already on it with `git log --oneline --since=midnight`, run from the buses-data root, `C:\Buses\buses-data`, with no placeholders — backlog claims were retired by buses-data OA-578 because this shows the same collision.

**2. Measure before anyone reads a line.** Run the measurer from this skill's folder (`C:\Buses\claude-skills\review-bus-codebases`); it takes no placeholders and writes nothing. Save its JSON beside the documents so the next run can diff against it:

```bash
node assets/measure.mjs
```

```bash
node assets/measure.mjs --json > "C:/Buses/buses-data/Development Docs/codebase-review-measures_<date>.json"
```

`<date>` is today as `YYYY-MM-DD`. Compare with the previous JSON by eye or with `diff`; a count that rose is a finding before any reviewer has started. **The JSON from 2026-10-11 and earlier is NOT comparable with this one**, because the populations changed on 21 December 2026 (the portal is gone from the measure, the engine is its closure, and busmaps replaces the portal's groups); the first run in this scope records the new baseline and says so in the plan. **Exit 2 means a checkout, the ratchet ledger or the engine's closure was not found**, and nothing was measured; it never prints zeros for a path it cannot read. Every population it counts comes from `git ls-files` or from the engine's own closure (`engineFiles()`), so a worktree or a stray file inside a checkout is not counted, and its wiring figures are `check-wiring.js`'s own verdict rather than a count of its own. Its flags are `--buses`, `--skills` and `--busmaps`, with the env variables `BUSES_DIR`, `SKILLS_DIR` and `BUSMAPS_DIR`. Its test is `npm run test:measure` from this folder, which CI runs.

**3. Fan out the four reviewers, in parallel, from the briefs.** (Six until 21 December 2026; the portal and satellite slices were retired with that scope.) The briefs are in [`references/briefs/`](references/briefs/), one per slice, and they are the same text every run apart from the date and the previous findings file you name at the top of each. Give every reviewer the path to the previous findings document and require its three-way classification — CLOSED, STILL OPEN, CHANGED — of every prior finding in its slice before it lists anything NEW. That classification is the point of running the same briefs.

| # | Brief | Slice |
|---|---|---|
| 1 | [engine-generators.md](references/briefs/engine-generators.md) | the drawing core: the 42 files the town entry points reach |
| 2 | [engine-pipeline.md](references/briefs/engine-pipeline.md) | the Python and tools busmaps runs, the engine's tests and gates |
| 3 | [busmaps.md](references/briefs/busmaps.md) | the public pipeline, site and report Worker |
| 4 | [data-repo-and-cross-repo.md](references/briefs/data-repo-and-cross-repo.md) | buses-data's own code, and what only a cross-repo view sees |

Every brief is read-only and says so. Reviewers report in one shape: what to preserve, a findings table with file-and-line or a measured count per row, and the smallest structural moves.

**4. Re-check before the findings drive the plan.** Pick the eight or so claims that carry the most weight and re-measure them yourself against the files. A plan built on an unverified report is the *backlog row is a claim* shape. Record what you re-checked in a table in the plan; the first run's table is the model.

**4a. A count in a finding must name its POPULATION, not a folder.** The 2026-09-01 run's Tier 2.3 said "the 19 unscheduled `tools/` files". Nine were real: seven were `branch-coverage.<module>.js` spec files passed as an argument to another tool and running nothing on their own, and three were gitignored scratch a `readdirSync` had swept up. Giving any of those ten an npm script would have been wrong, and the session that acted on the row had to re-derive the number before it could start. So when a finding carries a count, write what makes a file a MEMBER — and prefer a count the reviewer got from `git ls-files` over one from a directory listing. Better still, where the count is the subject of the remedy, **ship the check instead of the number**: `npm run gate:wiring` answers that row's question on every CI run, and a number in a document is only ever right on the day it was written.

**4b. "All of X now does Y" is a claim about a JOIN, and prose cannot hold one.** This review's own plan and three separate documents said both engine falsification harnesses ran in CI. One never had — `git log -S "prove-red.js"` over `gates.yml` returned nothing — and it took a check that enumerates both sets to notice, five days later. If a finding or a plan item is about coverage, the deliverable is the enumeration, not the sentence.

**5. Write the two documents** into `Development Docs/` in buses-data, following [consolidation.md](references/briefs/consolidation.md): `codebase-review-findings_<date>.md` holds the four reports as delivered, and `codebase-review_<date>.md` holds the verdict, the re-check table, the findings grouped, the plan in tiers with effort per item, a not-recommended list, how it sits with the backlog, what surprised us, and a *Where this stands* section that later sessions fill in. Paragraphs are one line; every command names its folder; tables are checked by `check-tables.mjs`.

**6. Backlog and commitment.** Update the backlog row's body with what this run found and what is left; file a new row only for work the plan cannot hold. Then re-date the `codebase-review` entry in `Development Docs/commitments.json`: after the next OA-224 tier while tiers remain, otherwise fourteen days from today. Delete-and-re-add is the convention there, not a done flag.

**7. Checks, stamp, commit, memory.** From the buses-data root, `C:\Buses\buses-data`, with no placeholders, run the four documentation checkers and the backlog check — two of them live in `claude-skills` since 2026-09-04 (buses-data OA-246) and are named by an absolute path that is real rather than a placeholder, and each reads the repository it is RUN FROM, re-stamp, stage by name, read the staged diff as its own command, and commit with a pathspec. Every command below is run from that folder:

```bash
node "C:/Buses/claude-skills/tools/check-tables.mjs"
```

```bash
node "C:/Buses/claude-skills/tools/check-doc-links.mjs"
```

```bash
node Documentation/check-doc-coverage.mjs
```

```bash
node "Development Docs/open-actions/assemble.mjs" --check
```

```bash
python3 "C:/Users/Peter/.claude/skills/stamp-docs/scripts/docstamp.py" --all
```

Then write the round into the project memory store (a `project_codebase_review_<date>` entry and a pointer in `MEMORY.md`).

## What happens to the plan afterwards — decided 2026-09-14, after the fourth run

**NOTHING ENUMERATES A REVIEW PLAN, and every instinct about where it will resurface is wrong.** This was measured on 2026-09-14 rather than assumed, because the fourth run left fourteen tier items filed and nobody could say what would ask for them again. Three answers, all checked: **the `bus-work` worklist does not read the backlog at all** — its sources are the portal, correspondence, `commitments.json`, the BODS scan, S6 staleness, the claims register, CI state, unpushed branches and the loop queues, and there is no open-actions source in `worklist.mjs` — so filing an OA row does **not** put an item on the worklist, which is the obvious reason to file one and it is not true here. **The one worklist row a review produces is its `loop/blocked/` note**, and that row is one-shot: the moment somebody answers it and moves it to `loop/adhoc/ready/`, it stops appearing and every item it did not name goes with it. And **the plan document itself is held only by the previous round's plan and that blocked note**, so `check-doc-coverage.mjs` will not force the question either.

**So the honest tracker is the NEXT review, and it is a real one.** [The consolidation brief](references/briefs/consolidation.md) requires every reviewer to classify every prior finding in its slice as CLOSED, STILL OPEN or CHANGED with the measurement that decides it, before listing anything new. A finding left in the plan is therefore genuinely tracked — just on a fortnightly clock, by a session that will re-measure it rather than take the plan's word. That is what makes the following rule safe rather than negligent.

> **File an OA for what should be worked before the next review. Leave in the plan what the next review can re-ask.**

**Tier 1 is DONE in the round, not filed — and the exception is the case that has now happened.** Its items are by construction under an hour each and need no decision, so filing eight backlog rows costs more in claiming, indexing and committing than the work. The 2026-09-03 round did exactly that and its Tier 1 table says *Done in this run*. The 2026-09-14 round could not, because it was dispatched by the scheduled loop as `sched-0315` and **a tick may not push**, so every item was filed instead. **That is a reason to give Tier 1 one session, not a reason to give it fourteen backlog rows**: when the round is run unattended, raise the `loop/blocked/` note (the four person-only outputs, not the whole plan), and the next interactive session does the whole tier in one sitting. Say in the plan's header that the round departed from *fix the no-decision faults in the same round*, so it is stated rather than left to be noticed.

**Tier 2 is where OA rows belong** — session-sized, with a design decision inside each — and **the plan should already name which ones**, in its *How this sits with the backlog* section. Five is the right order of magnitude; fourteen is not.

**Tier 3 is filed NOWHERE, deliberately.** It is the tier the plan explicitly carries rather than schedules, and rows nobody works make the next round's classification job harder, not easier. The next review re-asks it; that is what Tier 3 means.

**Two things a round must not leave undone.** The plan's *Where this stands* section is filled in by the session that does the work, with the item number, the commit and the proof — the next round reads it. And **a decision the plan puts to Peter carries one recommendation, not a menu**; when he takes it, write the answer into the artefact it is about (the ratchet's own notes block, the register entry, the skill) rather than only into the plan, because the plan is the document nothing enumerates.

## What the first run taught about running it

- **Six reviewers converge on the same helpers from different directions** (argument parsing, hashing, escaping). When two slices name the same duplication, it goes in the plan once, under the slice that owns the shared module.
- **Reviewers cannot see history.** The regrowth finding came from `git log`, not from reading the file. Step 2 exists so that the measurer, not a reviewer, carries the numbers that change between runs.
- **The heaviest claims were all true, and re-checking them still earned its place**: it is what let the plan say "verified" rather than "reported".
- **A finding that needs no decision should be fixed in the same round**, not planned. The first run's four faults were each under an hour.

## What the second run taught, 2026-09-03

- **The briefs are verbatim, and the consolidating session broke that on the first repeat.** The run added "context you need" to the engine brief — what Tier 3 had landed — and one item in it was wrong: a `wcag.js` that did not exist. The reviewer measured and reported it as a finding instead of taking the brief's word, which is the behaviour the preamble asks for, but the review then had a finding about its own brief. Hand a reviewer the previous findings document and the plan's *Where this stands* table and let it read what landed; do not summarise the round into the brief.
- **The measurer lied first, and about the thing the last round fixed.** Its portal test-wiring metric assumed `npm test` was an `&&` chain; the chain became a runner on 2026-09-02 and the metric reported every test as "not in npm test" the next morning. It was caught because the number was absurd. `measure.mjs` now reproduces the runner's own owned/unowned/excluded split, keeps the old keys so the previous JSON still diffs, and counts laptop paths on CODE lines separately from header comments — because the conventions pages tell every script header to name the folder it runs from, and that made the comment-inclusive count RISE for a virtue. A measure that cannot tell a comment from a fallback cannot tell a convention followed from one broken. The measurer still has no test of its own; the next run should give it one before trusting a new metric.
- **Ask the previous round's session what it still holds before measuring.** Another session was finishing Tier 5 while this run started; a message to it, and its answer that everything was pushed, is what made the baseline describe a settled tree. `ListAgents` shows who is running; the measurer cannot.
- **What to look for on a repeat run: adoption, not extraction.** The second run's headline was that helpers landed in Tier 3 were adopted exactly where a test asserted the callers ARE the helper (one estate walker, the route table) and nowhere else (`confirm()` 0 callers, `NOW_SQL` 0 callers, a script written with its own argv reader the day after the shared one landed). On any run after a refactor, count the callers of each helper the previous plan landed before counting anything new.

## What the fifth run taught, 2026-09-28

- **Expect to transcribe the reports yourself.** All six reviewers' `.output` transcript files were 0 bytes on disk, so the reports existed only as hand-back messages and no script could lift them. Write each one into the findings document, or into a scratch file, as it arrives, rather than waiting for all six.
- **When the measurer and a gate disagree about a join, the gate wins.** `measure.mjs` counted 15 engine tools "in no `gates.yml` step" by substring. `npm run gate:wiring` read the same tree the same afternoon and was green, with 16 declared not in CI. The measurer has been wrong for three runs running, each time about the metric just fixed. The pattern is a disk walk standing in for `git ls-files`, and a substring standing in for a join. Until the measurer takes its populations from git, check any count it reports that drives a finding against the instrument built for that question. *(It does from 2026-09-28, Tier 1.5 of this run: populations from `git ls-files`, the wiring figure from `check-wiring.js --json`, exit 2 on a missing subject, and a test. Still check a new metric against its instrument before trusting it.)*
- **Hunt for the extraction that dropped a caller.** The run's worst fault was a function moved into a module and neither exported nor imported. It was called from a `setInterval` inside an empty `catch`, so it failed silently for 25 days. A reviewer found it with a rough scan for names that are called but never declared. On a run after any file split, ask a reviewer for that scan across the split files.
- **A Tier 1 that spans three repositories and a deploy goes to one fresh session, filed as one backlog row.** Do not add it to the end of the review conversation, and do not file it as eight rows. State the departure in the plan's header.

## What the sixth run taught, 2026-10-11

- **An item the previous plan's *Where this stands* retired by decision is CLOSED, and the reviewer says so rather than re-asking it.** R4 put the portal's `.dockerignore` and container memory limit to Peter "rather than a fourth re-ask"; both had been retired under Decision C on 2026-09-28, written into that plan's *Where this stands*, which the brief tells reviewers to read — but the findings document they classify against still listed both as open, and the findings document won. The brief preamble now says it in the classification sentence: a prior finding that the previous plan's *Where this stands* records as retired by decision is CLOSED (retired by decision), with the decision named, and is not put to Peter again. The consolidating session checks every "put to Peter" in a report against that section before it reaches the plan.
- **A folder move is a refactor of every absolute path, and the move's read-backs prove only that the new home works.** OA-611's read-backs all passed and none asked whether anything still named the old homes; the measurer's laptop-path lines did not move either, because a dead path and a live one match the same pattern. The measurer now has a third line per repository — files naming a home ABSENT from this disk — beside the two it had. After any move, read that line first.
- **A test can look dead from one shell and alive from another.** `stale_inputs.test.js` defaulted to the old home and did a bare `return` when it was missing, so it read as "green without running since the move" — and on the laptop a user-scope `BUSES_DIR` made it run. Anything leaning on a user-scope variable works on one machine and skips silently on the next; the fix is the shared skip helper, not the variable.
- **A list filed for a reader in another repository is a list nobody reads.** OA-507 was filed so the next hash-mover would find the ride-along items, and lived only in buses-data; two hash-moving changes in claude-skills went past it. A pointer now sits where the hash-mover works (`changing-the-engine.md` and the place `SKILL.md`'s hash note). When a plan files a row for "whoever next touches X", put one sentence beside X.

## What the seventh run taught, 2026-12-22

- **Prove a guard on what reaches it, not on what it would do.** The worst finding was a refusal that is documented, tested and unreachable: its input is grouped by the very key it checks for duplicates, and its test passes because it takes its rows from a hand map where a person had already separated them. When a brief asks whether a gate fails open, trace what a real run hands it.
- **Run a count of a fault first where the fault is known to be.** The consolidating session's first count of the same fault found almost none and missed the known case, because it matched on identical stops and the two buses use different bays. If the known case is not in the results, the count is wrong.
- **A re-check refutes something most runs, so check the "found no match" claims too.** One reviewer reported that no test covered a log line, and a test asserts it. A claim that something is absent rests on one search and is cheap to repeat.
- **Read what a cost is measured against before putting it to Peter.** The nightly checks' six hours a month read as money until the push preflight printed that they sit inside an allowance that was mostly unspent.
- **Work the unattended plan must wait on goes into that plan as numbered items**, not into open actions: its item 7 waits on them by number, and it is what sessions work from. Open actions hold the rest.
- **The transcripts were 0 bytes for the third run running**, so write each report out as it arrives.

## What the scope change of 21 December 2026 decided

- **The review follows the new approach, not the old one.** The portal was frozen on 4 December 2026 and retires at plan stage E; the hand maps and the monthly refresh are retired; busmaps builds every town with the engine it pins. A review that spends a reviewer's time on code the build never runs is measuring the past, so the slices were cut to what runs.
- **The engine population is the engine's own closure.** `engineFiles()` in `engine_version.js` lists the files the town entry points reach, and the measurer and the engine brief both start from it, so the list is never kept by hand here. Python is the exception: a `.py` file counts when a busmaps file names it, which is the same join the measurer makes.
- **Three briefs went and one came.** `portal-src.md`, `portal-ops.md` and `satellite-skills.md` were deleted, and `busmaps.md` replaced them. The two engine briefs and the data brief were narrowed rather than replaced. The headings were renumbered 1 to 4, so the first run in this scope is not comparable with the six-slice runs by slice number.
- **The first run in this scope must record a new baseline.** Its measures are not diffable against the JSON from 2026-10-11, and its findings document says so in the header, so nobody reads a fall in a count as progress.
- **Each run checks the scope against the plan.** If the plan has retired more since, the out-of-scope rows in the table above move, and the briefs change to match, dated, in the same commit.
