# Brief: the data repository's own code, and cross-repository consistency

Slice heading in the findings document: **Review 4 — the data repository's own code, and cross-repository consistency**.

Subject A — the DATA repository `C:\Buses\buses-data` (repo buses-data): its own code and structure, not the map data itself. Cover `Documentation/*.mjs` (the checkers and their prove-red harnesses), `Development Docs/open-actions/assemble.mjs` and its README, `.githooks/pre-commit`, `.github/workflows/gates.yml`, `.gitignore` and `.gitattributes`, and the loose files at the root (which are tracked, which are referenced by nothing, which sit outside every checker's scope). Leave out `Areas/`, `Places/`, `_archive/` and `_gtfs/`: the hand maps are retired by plan item 10, and `_gtfs/refresh-retired.json` retires the monthly refresh, so their code is not the new approach. Read `CLAUDE.md` here fully; it is the stated convention, and check its stated counts against the files. The new approach's own plan is `BusMapsUK/Every English town, unattended - the plan 2026-11-30.md`; read its *Where it stands* section and the rules that bind, and note any place where `CLAUDE.md` still describes the hand process as current.

Subject B — CROSS-REPOSITORY consistency across the three repositories in scope: buses-data, claude-skills (the engine in `make-bus-leaflet/assets`, the code the new approach runs) and busmaps (`C:\Buses\busmaps`, the public pipeline and site). The portal `community-bus-maps` is frozen and retiring, so it is not in scope. Other reviewers are reading each codebase's internals; your job is what only a cross-repo view can see:

- Tooling baseline: does any repo have an ESLint, Prettier, EditorConfig, ruff or pyproject config; an `engines` field; lockfile discipline; `.gitattributes`; a Node version pinned the same way? Report a three-column table.
- Module systems: count `.js` (CJS) vs `.mjs` (ESM) vs `.py` per repo, and where one repo's ESM script loads another's CJS module.
- Naming conventions across repos: kebab-case vs snake_case file names (count each per repo), and whether the rule is written anywhere.
- The CI pipelines: what each repo's workflows run, what one repo's CI checks out of another (busmaps' `build.yml` checks out the engine at `ENGINE_SHA`), the dependency graph, any check that runs in a repo other than the one whose subject it tests (the OA-218 principle), and harnesses that run in two repos.
- The pin: whether busmaps' `ENGINE_SHA` in `build.yml` and the engine tag named in its comments and in `make-bus-leaflet/SKILL.md` agree, and whether any document still names an engine version the pin has passed.
- Documentation topology: each repo's `CLAUDE.md` length, and whether they overlap or contradict on the same facts (test counts, harness counts, the freeze files — check each stated number).
- Hardcoded laptop paths in code, per repo, and whether an env convention exists that they ignore.
- Version and stamp schemes, and whether any is derivable from another.
- Shared concepts named differently across repos (town/area/place/map/sheet/pack/version/update/run/stage/build), with examples and glossary rows.
