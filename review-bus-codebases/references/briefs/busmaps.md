# Brief: the public pipeline, site and report Worker

Slice heading in the findings document: **Review 3 — the public pipeline, site and report Worker (busmaps)**.

Subject: the PUBLIC repository `C:\Buses\busmaps` (repo busmaps, GitHub `PeterC66/busmaps`), which builds the catalogue of town maps and publishes them. It is the new approach: its workflow `.github/workflows/build.yml` pins the engine by `ENGINE_SHA`, and nothing in the portal (`community-bus-maps`) is part of it. Your scope is:

- `pipeline/` (every `.py`: `plan_run.py`, `tiles.py`, `region_feed_build.py`, `fingerprint.py`, `tile_record.py`, `near_copies.py`, `publish.py`, `upload_sheets.py`, `print_sheets.py`, `faults.py`, `feed_check.py`, `feed_lacks.py`, `record_failure.py`, `release_args.py`, `services_census.py` and anything else there).
- `site/` (`build_site.py` and the `.js` modules it reads, `preview.py`, `make_fonts.py`, `make_outline.py`, `check_links.py`).
- `worker/` (`report.mjs` and its test).
- `tests/` (every test file and `prove_red.py`, and what `tests.yml` runs).
- `towns/`, `state/` and `RUNBOOK.md`, only for whether the code and the runbook agree on file names, flags and folder layout.
- `.github/workflows/build.yml` and `tests.yml`.

Do not review the engine's drawing code here; another reviewer covers `claude-skills/make-bus-leaflet/assets/`. Read `README.md` in `pipeline/` and `site/` for what each step promises before judging it.

Context you need: the build's trust rests on a few promises, and a review is judged against them. A broken feed must not replace good sheets (the gate). A town's sheets are published only after its upload is read back (`publish.py`). Every path handed to the engine is absolute. `state/` is written only by a run. The public site must not claim anything the bus data cannot settle. Check each promise against the code that keeps it, and cite the line.

Method: read the head of every file and its CLI usage text; grep for `sys.argv`, `argparse`, `sys.exit`, `except:`, `except Exception`, `subprocess`, `shell=True`, `os.environ`, `C:/` and `C:\\` (a laptop path on a code line is a finding), `ENGINE_SHA`, `REPORT_URL`, and `open(` writes into `state/`. For tests, count files `tests/test_*.py` against what `tests.yml` runs, and say which harness no workflow runs.

Review for: CLI consistency across the Python scripts (argv style, usage text, exit codes, JSON on stdout, flags that repeat under two names); duplicated helpers between the Python and the Node modules in `site/` and `worker/` (reading `state/*.json`, escaping HTML, slugging a town name); error handling (a bare or swallowing `except`, a failure that ends a run green); whether every `state/` file has one writer; whether the build's gates fail closed; whether `tests.yml` runs every test file and `build.yml` runs every gate named in its own comments; and whether any file is referenced by a workflow or runbook but absent from the checkout.
