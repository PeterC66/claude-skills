#!/usr/bin/env node
/*
 * worklist.mjs — ONE ranked list of everything the BusMaps.uk system is waiting
 * on, gathered from the portal and from the local map tree.
 *
 * The problem it solves: the work currently lives in five places (the admin
 * console's applications / map-requests / proposed-updates / messages tabs, the
 * review queue, the monthly upcoming-changes report on disk, and status.js's
 * engine/S6 staleness). Deciding "what should I do next?" meant visiting all of
 * them and then opening a runbook to remember the command. This prints the
 * union, ranked by who is waiting on it, with the exact next command per row.
 *
 * It is READ-ONLY. It never writes to the portal database, never touches map
 * data, and never calls the network except in --url (remote portal) mode.
 *
 * Usage:
 *   node worklist.mjs                 # ranked human list — LIVE portal
 *   node worklist.mjs --local         # the dev checkout instead (opt in)
 *   node worklist.mjs --json          # same items, machine-readable
 *   node worklist.mjs --gates         # + full byte-identical gate run (slow)
 *   node worklist.mjs --limit 5       # print the top N rows only; ranked over all
 *   node worklist.mjs --url https://busmaps.uk --token <OPERATOR_TOKEN>
 *
 * WHICH PORTAL — it will not guess (2026-08-31). Configure BUSMAPS_URL and
 * BUSMAPS_TOKEN (in the portal's own .env is easiest; this tool loads it) and
 * every run reads the live site. With neither set and no --local, this refuses
 * and prints the two lines to add, rather than quietly opening the dev SQLite.
 * It used to default to the dev checkout, and on 2026-08-31 a session asked for
 * "the worklist", got that checkout, and presented a demo customer's publish
 * review as the top blocked item. The banner said LOCAL — dev checkout the
 * whole time. A header you have to read is not a guard.
 *
 * PREFER THE TOKEN, AND THIS IS NOT A STYLE POINT (OA-203, 2026-08-31). A
 * cbm_session value is a PERSON's live admin session. Only four portal routes
 * sit behind step-up, so the same string that lets this tool print a list also
 * approves organisations, invites admins, revokes anybody's sessions and mails
 * every customer — and it was being kept in a file, indefinitely, renewed by
 * its own use. The portal's 2026-08-20 security round had explicitly retired
 * "the standing admin cookie kept in a file on the laptop"; this file put it
 * back eleven days later, because nothing on either side named the other.
 * OPERATOR_TOKEN reads the two lists this tool needs — three reads since
 * 2026-09-05, when GET /api/maps/:id/poi-tiers joined them for the landmark
 * rows (OA-233) — and does nothing else anywhere: GET only, those routes only,
 * refused everywhere else.
 *
 * The cookie is not, incidentally, short-lived — the portal's session window is
 * seven days and SLIDES on use, so every live run here renewed it by a week.
 * What kills it is signing out in the browser, which deletes the very row the
 * copied value names. That is worth knowing before blaming an expiry.
 *
 * WHAT NEITHER CREDENTIAL BUYS is the operator half — accepting a staged
 * refresh, withdrawing a publish request, changing a map's outputs. Those are
 * writes behind a real session, and publishing is behind a 30-minute step-up
 * anchored on SIGN-IN, which any stored credential fails by construction.
 *
 * DEMO ROWS are hidden unless --demo, and never share a band with real work.
 * That is the other half of the same fault: the mode was visible and the ROWS
 * were not, so seven test organisation applications sat in SOMEONE IS BLOCKED
 * and pushed the one real item — a member of the public owed a reply — to
 * fourth. Anything whose title, reason or customer carries "(demo)" is demo.
 *
 * Sources, and where each flag/env comes from:
 *   --portal DIR   BUSMAPS_PORTAL   default C:\Buses\community-bus-maps
 *   --buses  DIR   BUSES_DIR        default C:\Buses\buses-data
 *   --url    URL   BUSMAPS_URL      set => talk HTTP to a remote portal instead
 *                                   of opening the local SQLite
 *   --token  TOK   BUSMAPS_TOKEN    the portal's OPERATOR_TOKEN, sent as an
 *                                   Authorization: Bearer header. PREFER THIS.
 *   --cookie TOK   BUSMAPS_COOKIE   a cbm_session value instead — the old way,
 *                                   kept for a portal deployed before OA-203
 *   --local        (none)           read the dev checkout on purpose
 *   --demo         (none)           include rows belonging to demo customers
 *
 * Zero dependencies (Node core only), matching stage.js / status.js convention.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as conc from './concurrency.mjs';
import { annotateRequest } from './complexity_band.mjs';
import { gatherCiState, ciRows } from './ci_state.mjs';
import { landmarkAnswerItems } from './landmark_answers.mjs';
import { freshPullItems, readCurrentQuery, readRecordedQuery, s2Row } from './fresh_pull.mjs';
import { knobAdoptItems, readKnobInputs } from './knob_adopt.mjs';
import { s1UnhousedItems, readS1Check } from './s1_unhoused.mjs';
import { localDecisionItems } from './local_decisions.mjs';
import { readYourMoveDir, loopHoldItems, loopDraftItems, applyHolds, foldHeldRows, groupUnmatched, holdBanner, staleBlocksWarning } from './loop_your_move.mjs';
import { readRuns, loopHealth, loopRunItems, loopSilentItems, readSchedule } from './loop_runs.mjs';
import { groupForPrint } from './row_groups.mjs';
import { adhocNotTakenFor } from './loop_ready.mjs';
import { unpushedBranchItems } from './unpushed_branches.mjs';
import { readPrSweep, prSweepItems } from './pr_sweep.mjs';
import { worktreeSweepBoard } from './worktree_sweep.mjs';
import { readDirectoryState, directoryLinkItems } from './directory_links.mjs';
import { readCoverageState, directoryCoverageItems } from './directory_coverage.mjs';
import { readPlacesState, directoryPlacesItems } from './directory_places.mjs';
import { unsentLetterItem } from './outbound_letter.mjs';
import { readDeployState, deployPendingItems, DEFAULT_LIVE_URL } from './deploy_pending.mjs';
import { readScanState, bodsScanItems, readGtfsDirt, gtfsUncommittedItems } from './bods_scan.mjs';
import { readGradeState, gradeFor, gradeSentence, gradeWarnings, unattendedRefresh, nothingOwed, placeGradeOpts } from './refresh_grades.mjs';
import { compareRows } from './refresh_deadline.mjs';
import { waitingItems, readReviews, manifestReader } from './ink_review.mjs';
import { parseUpcoming, parseDatasets, rebuiltFromScan, sectionMaps, changesPhrase } from './upcoming_sections.mjs';
import { portalClicks, formatPortalClicks } from './portal_clicks.mjs';
import { undeliveredRows, s5Row, s6Verdict, foldUnderHolds } from './undelivered.mjs';
import { s6RecipeFor } from './s6_next.mjs';
import { assetsDir, parseArgs, resolveBuses, resolvePortal, loadPortalEnv, assertLocalPortalDb } from './engine.mjs';
import { readFreeze, applyFreeze, freezeWarning, frozenKindOf } from './estate_freeze.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// node:sqlite prints an ExperimentalWarning on import. It is the portal's own
// dependency and not this tool's business to announce, and a warning above the
// worklist reads like something is wrong. Drop just that one.
const emit = process.emit;
process.emit = function (name, data, ...rest) {
  if (name === 'warning' && data && data.name === 'ExperimentalWarning' && /SQLite/.test(data.message || '')) return false;
  return emit.apply(process, [name, data, ...rest]);
};

// ---- args + config ---------------------------------------------------------
// The parser, the two resolvers and the .env reader all come from ./engine.mjs,
// which loads the ENGINE's own `cli.js` (OA-232 Tier 2.6). This skill owns the
// BUSES_DIR / BUSMAPS_PORTAL convention -- `make-bus-leaflet/assets/cli.js` says
// so in its header -- and until 2026-09-03 it reached the engine through bare
// path literals and re-implemented the resolution it invented, with a second
// copy of all three functions in push-status.mjs (satellite F12, cross-repo F30).
const args = parseArgs(process.argv.slice(2));
const AS_JSON = !!args.json;
const RUN_GATES = !!args.gates;
// OA-221 — the concurrency verdict. On by default: the whole point is that
// Peter should not have to remember to ask for it.
const SAFE_ONLY = !!args['safe-only'];
const CONDITIONS_ONLY = !!args.conditions;
const SHOW_CONDITIONS = !args['no-conditions'];
// OA-251 — is any repository standing red in CI. ON BY DEFAULT, for the same
// reason the concurrency verdict is: the failure this replaces is nobody being
// told, and a flag you have to remember is not a fix for that. It costs one
// `gh run list` per repository and fails soft to a warning.
const NO_CI = args['no-ci'] || process.env.BUS_WORKLIST_NO_CI === '1';
const SELF_SESSION = (args.session && args.session !== true) ? String(args.session) : (process.env.BUS_SESSION || '');
/* `--self-id <uuid>` is this session's OWN transcript id, and it is what turns
 * the peer line into a quiescence reading a scheduled tick can act on (OA-294).
 * A session finds it on its own scratchpad path: the UUID in
 * `…\Temp\claude\<project>\<uuid>\scratchpad` is the basename of its own
 * `<uuid>.jsonl`. Absent, `peers.quiescentMin` is null and reads as "cannot
 * tell" — which is the answer every caller but a tick should get. */
const SELF_ID = (args['self-id'] && args['self-id'] !== true) ? String(args['self-id']) : (process.env.BUS_SESSION_ID || '');

const PORTAL = resolvePortal(args);

// The portal's own .env is the authority on DATA_DIR / DB_PATH / BUSES_DIR (its
// npm scripts load it with --env-file-if-exists). Read it so this tool always
// looks at the same database the server does, rather than the repo default.
// Real environment wins, so an explicit override still works.
loadPortalEnv(PORTAL);

const BUSES = resolveBuses(args);   // AFTER loadPortalEnv: BUSES_DIR is set in the portal's .env
// --local BEATS a configured BUSMAPS_URL, and this is not a detail. The whole
// point of putting BUSMAPS_URL in the portal's .env is that it is always set --
// so if the env still won, --local would be a flag that silently did nothing on
// exactly the machine it was written for, which is how the first version of
// this change behaved for about ten minutes. Contradicting yourself outright
// (--local AND --url) is a refusal rather than a precedence rule.
if (args.local && args.url) {
  console.error('\n  --local and --url contradict each other. Pick one.\n');
  process.exit(2);
}
const URL_BASE = args.local ? '' : (args.url || process.env.BUSMAPS_URL || '').replace(/\/$/, '');
const COOKIE = args.cookie || process.env.BUSMAPS_COOKIE || '';
const TOKEN = args.token || process.env.BUSMAPS_TOKEN || '';
const REMOTE = !!URL_BASE;
const SHOW_DEMO = !!args.demo;

// Refuse to GUESS which portal was meant. See "WHICH PORTAL" at the top of this
// file. The exit is 2 rather than 1 so a caller can tell "you did not say which
// portal" apart from "the run failed", and it prints on stderr so --json still
// yields nothing parseable on stdout instead of a plausible wrong answer.
// --conditions reads three working trees on this disk and never asks a portal
// anything, so the which-portal refusal below must not stand in its way.
if (!REMOTE && !args.local && !CONDITIONS_ONLY) {
  const envFile = path.join(PORTAL, '.env');
  console.error([
    '',
    '  Which portal? This tool will not guess.',
    '',
    '  For the LIVE site — use the portal\'s OPERATOR_TOKEN, which is a READ-ONLY',
    '  credential for exactly what this tool reads: two lists and, since OA-233,',
    '  each area map\'s landmark answer. Add two lines to',
    `  ${envFile} — this tool reads it, and in the portal repo it is gitignored,`,
    '  so the token stays off GitHub:',
    '',
    '      BUSMAPS_URL=https://busmaps.uk',
    '      BUSMAPS_TOKEN=<the value of OPERATOR_TOKEN on the host>',
    '',
    '  Then every run reads the live portal with no flag to remember.',
    '',
    '  A cbm_session cookie (BUSMAPS_COOKIE) still works for a portal deployed',
    '  before OA-203. Prefer the token: a session cookie is a PERSON\'s admin',
    '  login and can do everything an admin can, not just read a list.',
    '',
    '  For the DEV CHECKOUT, say so: node worklist.mjs --local',
    '',
  ].join('\n'));
  process.exit(2);
}

// The make-bus-leaflet assets dir, from ./engine.mjs -- one candidate list, and
// one that probes for BOTH gate_lib.js and status.js. This file probed only the
// first and push-status.mjs only the second, so on a tree holding one and not
// the other the two tools could resolve different engine folders (F12).
const SK = assetsDir();

/*
 * ---- OA-221: what is safe to do RIGHT NOW ---------------------------------
 *
 * Three working trees decide it, and the third one is easy to forget: the
 * ENGINE repository, which is where every generator lives and which is a
 * different repo from both this data tree and the portal. A build or a gate run
 * while it is mid-edit measures somebody's work in progress.
 *
 * `git -C <assets dir> rev-parse --show-toplevel` finds it rather than a
 * hard-coded path, because the skills tree is reached through a junction and the
 * literal path differs depending on which of the two names you came in by.
 */
function findEngineRepo() {
  const explicit = args.engine || process.env.BUS_ENGINE_REPO;
  if (explicit) return path.resolve(explicit);
  if (!SK) return null;
  try {
    const { execFileSync } = require('node:child_process');
    const top = execFileSync('git', ['-C', SK, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return top ? path.resolve(top) : null;
  } catch { return null; }
}
const conditions = conc.readConditions({
  buses: BUSES, portal: PORTAL, engine: findEngineRepo(), selfSession: SELF_SESSION,
  selfId: SELF_ID || null,
});

// `--conditions` answers "can I do anything at all right now?" without gathering
// a single queue. It is the cheapest thing in this file and the one to reach for
// before starting work, so it exits before any portal or map-tree read.
if (CONDITIONS_ONLY) {
  if (AS_JSON) { console.log(JSON.stringify({ conditions, resources: conc.resourceVerdicts(conditions), standingTools: conc.STANDING_TOOLS.map((t) => ({ ...t, ...conc.assess(t.needs, conditions) })) }, null, 2)); process.exit(0); }
  console.log('\n\u2500\u2500 CONDITIONS ' + '\u2500'.repeat(46));
  for (const l of conc.formatConditions(conditions)) console.log(l);
  console.log('\n\u2500\u2500 WHAT THAT MEANS FOR THE STANDING COMMANDS ' + '\u2500'.repeat(16));
  for (const t of conc.STANDING_TOOLS) {
    const { verdict, reasons } = conc.assess(t.needs, conditions);
    console.log(`\n  ${conc.TAG[verdict].padEnd(16)}${t.what}`);
    console.log(`  ${''.padEnd(16)}${t.cmd}`);
    if (t.note) console.log(`  ${''.padEnd(16)}${t.note}`);
    for (const r of reasons) console.log(`  ${''.padEnd(16)}\u2014 ${r.why}`);
  }
  console.log('\n  Run `node worklist.mjs` for the list itself; every row carries the same verdict.\n');
  process.exit(0);
}

const warnings = [];
const items = [];
const add = (it) => items.push(it);
// Threads that declared themselves finished, so no "reply owed" row was raised.
// Surfaced in both outputs for the same reason `adjudicated` is: a suppression
// nobody can see is how a board starts lying.
const correspondenceSettled = [];

const daysSince = (v) => {
  if (!v) return null;
  // SQLite stores "YYYY-MM-DD HH:MM:SS" in UTC; ISO strings pass through.
  const t = new Date(/\d{4}-\d{2}-\d{2} /.test(v) ? `${v.replace(' ', 'T')}Z` : v).getTime();
  return Number.isNaN(t) ? null : Math.floor((Date.now() - t) / 86400000);
};
const appUrl = (p) => `${URL_BASE || process.env.PUBLIC_BASE_URL || 'http://localhost:3000'}${p}`;

// ---- portal source ---------------------------------------------------------
// The portal's queues are ranked by the PORTAL, in src/worklist/index.js — this
// tool does not have its own copy of that logic. Locally it imports that module
// (and the db module it sits on) directly; remotely it GETs the endpoint the
// admin console's To-do tab uses. Either way the console and this terminal show
// the same list, because it is the same code.
//
// Reading is safe while the dev server runs (the portal DB is WAL), which is
// why the worklist has no "stop the dev server first" step.
async function fromLocalPortal() {
  const wlFile = path.join(PORTAL, 'src', 'worklist', 'index.js');
  if (!existsSync(wlFile)) {
    // Two different problems, and saying the wrong one sends you hunting in the
    // wrong place. The second is the live one until PR #5 lands on main.
    warnings.push(existsSync(path.join(PORTAL, 'src', 'db', 'index.js'))
      ? `The portal at ${PORTAL} has no src/worklist/index.js — it predates the worklist (community-bus-maps PR #5). Portal queues skipped; only local-tree items below.`
      : `Portal repo not found at ${PORTAL} — portal queues skipped. Pass --portal, or --url for a remote portal.`);
    return null;
  }
  await assertLocalPortalDb(PORTAL);   // BEFORE either import: both open the db, and a missing one is created (OA-613)
  const { buildWorklist } = await import(pathToFileURL(wlFile).href);
  const db = await import(pathToFileURL(path.join(PORTAL, 'src', 'db', 'index.js')).href);
  return {
    items: buildWorklist({ baseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:3000' }).items,
    // Only needed for the local-tree cross-reference below (which town has a map
    // at all); every ranked portal item already arrived above.
    maps: db.listMaps().map((m) => ({
      id: m.id, slug: m.slug, name: m.name, kind: m.kind, subject: m.subject,
      built: !!m.cur_key, customerName: m.customer_name,
      lastDeliveryAt: m.last_delivery_at, // undefined = a portal checkout older than the field (undelivered.mjs)
    })),
  };
}

async function fromRemotePortal() {
  if (!TOKEN && !COOKIE) {
    warnings.push('--url given but no --token / BUSMAPS_TOKEN (nor a --cookie) — cannot authenticate to the remote portal.');
    return null;
  }
  // The token goes in a header and NEVER in the query string: Caddy's access log
  // records the full request URI, so `?token=` writes a live credential in clear
  // into a file under no retention rule. The portal removed that form on
  // 2026-08-25 and this has never used it.
  const auth = TOKEN
    ? { authorization: `Bearer ${TOKEN}` }
    : { cookie: `cbm_session=${COOKIE}` };
  const get = async (p) => {
    const res = await fetch(`${URL_BASE}${p}`, { headers: auth });
    // The two credentials fail for different reasons and sending you to look at
    // the wrong one costs an evening. A token 401 is nearly always the portal
    // rather than the value: OPERATOR_TOKEN unset on the host, or a build that
    // predates OA-203 and has never heard of it.
    if (res.status === 401 || res.status === 403) {
      throw new Error(TOKEN
        ? `${p} -> ${res.status} (is OPERATOR_TOKEN set on that host, does it match BUSMAPS_TOKEN, and is the deployed build newer than OA-203?)`
        : `${p} -> ${res.status} (session cookie expired — did you sign out in the browser? — or not an admin account?)`);
    }
    if (res.status === 404 && p.startsWith('/api/admin/worklist')) throw new Error('this portal predates /api/admin/worklist — upgrade it');
    if (!res.ok) throw new Error(`${p} -> ${res.status}`);
    return res.json();
  };
  try {
    const [wl, maps] = await Promise.all([get('/api/admin/worklist'), get('/api/maps')]);
    return {
      items: (wl.worklist && wl.worklist.items) || [],
      maps: (maps.maps || []).map((m) => ({
        id: m.id, slug: m.slug, name: m.name, kind: m.kind, subject: m.subject,
        built: !!m.currentVersion, customerName: m.customer && m.customer.name,
        lastDeliveryAt: m.lastDeliveryAt, pendingUpdate: m.pendingUpdate, // undefined = a deploy older than the field (undelivered.mjs); pendingUpdate is for liveVerdict() (OA-658)
      })),
    };
  } catch (e) {
    warnings.push(`Remote portal unreachable (${e.message}) — portal queues skipped.`);
    return null;
  }
}

// ---- local map tree: engine / S6 staleness ---------------------------------
// The cheap signals only (a manifest read + a hash compare); regenerating every
// town to diff the SVG is status.js's job, run only under --gates.
function fromMapTree() {
  if (!SK) { warnings.push('make-bus-leaflet assets not found — local staleness skipped.'); return { towns: [], places: [] }; }
  if (!existsSync(path.join(BUSES, 'Areas'))) { warnings.push(`No Areas dir under ${BUSES} — local staleness skipped.`); return { towns: [], places: [] }; }
  const { findTowns, findPlaces, readJson, latestRunDir } = require(path.join(SK, 'gate_lib.js'));
  const { computeEngineVersion, computePlaceEngineVersion } = require(path.join(SK, 'engine_version.js'));
  const current = computeEngineVersion();
  const currentPlace = computePlaceEngineVersion(); const pinClock = require(path.join(SK, 'pin_clock.js')), PIN = pinClock.readPin(BUSES), SHADOW = pinClock.readShadow(BUSES); // OA-574: the PIN is the clock (pin_clock.js)

  const towns = findTowns(BUSES).map((t) => {
    const m = readJson(path.join(t.dir, 'manifest.json'));
    const s4 = latestRunDir(m, t.dir, 'S4');
    const row = { name: t.name, dir: t.dir, version: s4 ? s4.rec.version : null, built: !!s4, s4Dir: s4 ? s4.dir : null }; // s4Dir: s1_unhoused.mjs reads its routes.json
    if (s4) {
      let routes = {};
      try { routes = readJson(path.join(s4.dir, 'routes.json')); } catch { /* older build */ }
      row.engine = routes.engine || null;
      row.engineStale = pinClock.owes(row.engineStanding = pinClock.standing({ kind: 'town', name: t.name, mapEngine: routes.engine, builtAt: s4.rec.at, live: current, pin: PIN && PIN.engine, shadow: SHADOW }));
      row.shadowRegressed = row.engineStale && pinClock.regressed({ kind: 'town', name: t.name, builtAt: s4.rec.at, live: current, pin: PIN && PIN.engine, shadow: SHADOW }); // OA-574: folds into a hold that names it
    }
    const s6 = latestRunDir(m, t.dir, 'S6');
    const dataRuns = ['S1', 'S2', 'S3']
      .map((k) => m.stages && m.stages[k] && m.stages[k].runs.find((r) => r.id === m.stages[k].latest))
      .filter(Boolean);
    const newestData = dataRuns.reduce((acc, r) => (!acc || r.at > acc ? r.at : acc), null);
    row.s6 = s6 ? s6.rec.id : null;
    row.s6Stale = s6 ? !!(newestData && s6.rec.at < newestData) : true;
    row.s6Age = s6 ? daysSince(s6.rec.at) : null;
    row.s6StaleSince = s6 && row.s6Stale ? require(path.join(SK, 's6_stale_limit.js')).staleSince(m, s6.rec.at) : null; // s6_next.mjs: longest-waiting first
    row.s5 = s5Row(latestRunDir(m, t.dir, 'S5')); // undelivered.mjs: is this render newer than the portal's last delivery
    row.s6v = s6Verdict(s6); // undelivered.mjs: a town whose newest S6 is BLOCKED is not offered for delivery
    row.s2 = s2Row(latestRunDir(m, t.dir, 'S2')); // OA-499: its landmark query is read by fresh_pull.mjs
    return row;
  });
  /*
   * S6 staleness is asked of a PLACE too, since 2026-09-03 (OA-232 Tier 2.6,
   * the review's satellite F21).
   *
   * It was computed for towns only, in the identical eight lines above, and the
   * place branch stopped at "is it built". So the three standalone places, which
   * have no S6 run at all, and the nine nested ones whose answers date from
   * 2026-08-28/29 never reached this board -- and S6 is the cross-model red team,
   * the check that catches a route we draw that no longer runs. A place map is
   * put in front of the public exactly like a town map is.
   *
   * The one thing a place gets that a town does not is `borrowed`. A place may
   * reuse its parent town's blind answer (OA-141/OA-140, Peter's decision on
   * 2026-08-29) and then every HARD it produces is restated as a SOFT, because a
   * town answer is about services serving the TOWN where a place asks about
   * services calling at THESE STOPS. That is evidence rather than a verdict, and
   * a row that did not say so would read as a stronger result than it is.
   */
  const places = findPlaces(findTowns(BUSES), BUSES).map((p) => {
    const m = readJson(path.join(p.dir, 'manifest.json'));
    const s4 = latestRunDir(m, p.dir, 'S4');
    const row = { name: p.name, town: p.town, dir: p.dir, built: !!s4, version: s4 ? s4.rec.version : null, s4Dir: s4 ? s4.dir : null };
    const s6 = latestRunDir(m, p.dir, 'S6');
    const dataRuns = ['S1', 'S2', 'S3']
      .map((k) => m.stages && m.stages[k] && m.stages[k].runs.find((r) => r.id === m.stages[k].latest))
      .filter(Boolean);
    const newestData = dataRuns.reduce((acc, r) => (!acc || r.at > acc ? r.at : acc), null);
    row.s6 = s6 ? s6.rec.id : null;
    row.s6Stale = s6 ? !!(newestData && s6.rec.at < newestData) : true;
    row.s6Age = s6 ? daysSince(s6.rec.at) : null;
    row.s6StaleSince = s6 && row.s6Stale ? require(path.join(SK, 's6_stale_limit.js')).staleSince(m, s6.rec.at) : null; // s6_next.mjs: longest-waiting first
    // A standalone place has no parent town to borrow from: its S6 is its only blind answer.
    row.standalone = !p.town;
    row.s5 = s5Row(latestRunDir(m, p.dir, 'S5')); // undelivered.mjs
    row.s6v = s6Verdict(s6); // undelivered.mjs
    row.s2 = s2Row(latestRunDir(m, p.dir, 'S2')); // OA-499 item 2: a place's pull is read as a town's is
    // WHICH ENGINE DREW IT, asked of a place for the first time (OA-430). The
    // town branch has had these two lines since the hash existed; this one
    // stopped at "is it built", so eleven of the twelve places were behind for
    // weeks with nothing in any feed able to say so. Against the PLACE template,
    // which is a different hash from the town one and not a superset of it.
    if (s4) {
      let pr = {};
      try { pr = readJson(path.join(s4.dir, 'routes.json')); } catch { /* older build */ }
      row.engine = pr.engine || null;
      row.engineStale = pinClock.owes(row.engineStanding = pinClock.standing({ kind: 'place', name: p.name, mapEngine: pr.engine, builtAt: s4.rec.at, live: currentPlace, pin: PIN && PIN.placeEngine, shadow: SHADOW }));
      row.shadowRegressed = row.engineStale && pinClock.regressed({ kind: 'place', name: p.name, builtAt: s4.rec.at, live: currentPlace, pin: PIN && PIN.placeEngine, shadow: SHADOW });
    }
    return row;
  });
  return { towns, places, currentEngine: current, currentPlaceEngine: currentPlace, pinEngine: PIN && PIN.engine, pinPlaceEngine: PIN && PIN.placeEngine };
}

// ---- local map tree: upcoming BODS changes ---------------------------------
// The section-to-map join is the portal's (scripts/lib/upcoming-report.mjs), in
// upcoming_sections.mjs; this file kept an older one until OA-615 found it out.
function fromUpcomingReport() {
  const dir = path.join(BUSES, '_gtfs', 'upcoming');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => /^upcoming-report_\d{4}-\d{2}-\d{2}\.md$/.test(f)).sort();
  if (!files.length) return null;
  const file = path.join(dir, files[files.length - 1]);
  const date = (files[files.length - 1].match(/(\d{4}-\d{2}-\d{2})/) || [])[1];
  const md = readFileSync(file, 'utf8');
  const all = parseUpcoming(md);
  return { file, date, ageDays: daysSince(date), sections: all.filter((s) => s.actionable), placeAware: all.some((s) => s.kind === 'place'), built: parseDatasets(md) };
}

// ---- correspondence: real people waiting on us -----------------------------
//
// ADDED 2026-08-31, and the reason it was added is the whole argument for it.
// A reply to the first member of the public who ever wrote in was drafted on
// the 30th and was still sitting unsent a day later. Eighty commits landed in
// between. The BACKLOG work it raised was picked up promptly -- another session
// read the open actions, claimed one and released half of it overnight --
// because the backlog is indexed, checked in CI, and read by every session that
// starts. The one step nothing could do for him had nothing watching it.
//
// That asymmetry is the point: everything Claude can do gets picked up by the
// next session, so the ONLY step with no reminder is the human one. This source
// exists to put the human step in the same list as everything else.
//
// It reads tracked files and nothing else -- no network, no portal, no email.
//
// A thread record may declare the conversation finished. The vocabulary is
// CLOSED on purpose: matching arbitrary prose would silence a thread that is
// genuinely open, and a suppression rule that guesses wrong is worse than no
// rule, because it is invisible. Everything outside this list keeps nagging.
const SETTLED = /^(dormant|closed|settled)\b/i;

// The status a thread record declares about ITSELF, if it declares one at all,
// and only when the record is at least as new as the message in question.
// Returns the declared text, or '' for "say nothing, raise the row".
function threadSettled(record, lastInboundDate) {
  if (!record) return '';
  const st = /\*\*Status:\*\*(.*)$/m.exec(record);
  if (!st) return '';
  // Strip leading emphasis: these records write both "**Status:** dormant ..."
  // and "**Status:** **open, and the ball is with them.**".
  const status = st[1].replace(/^[\s*_]+/, '').trim();
  if (!SETTLED.test(status)) return '';
  // The stamp is written at commit time, so it dates the last COMMITTED edit: a
  // settled status is not read until it is committed. A declaration older than
  // the message it is supposed to cover has not seen it, and proves nothing.
  const stamp = /<!--\s*docstamp\s+v[\d.]+\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|/.exec(record);
  if (!stamp || stamp[1] < lastInboundDate) return '';
  return status;
}

// A markdown link target percent-encodes a space, and this estate's paths are
// full of them. A target that is not valid encoding is used as written rather
// than thrown away -- the existence test below is what decides either way.
function decodeMaybe(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

function fromCorrespondence() {
  const dir = path.join(BUSES, 'Correspondence');
  if (!existsSync(dir)) return [];
  const out = [];
  let threads;
  try {
    threads = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^CORR-\d+$/.test(e.name)).map((e) => e.name).sort();
  } catch { return []; }

  for (const ref of threads) {
    const tdir = path.join(dir, ref);
    // NNN-YYYY-MM-DD-in|out-slug.md. The number orders the conversation; the
    // date is when the message happened, which is what an age must count from.
    const msgs = readdirSync(tdir)
      .map((n) => /^(\d+)-(\d{4}-\d{2}-\d{2})-(in|out)-.*\.md$/.exec(n))
      .filter(Boolean)
      .map((m) => ({ file: m[0], seq: Number(m[1]), date: m[2], dir: m[3] }))
      .sort((a, b) => a.seq - b.seq);
    if (!msgs.length) continue;

    // A label rather than a name: the thread record is written that way on
    // purpose and this tool must not be the thing that leaks one.
    let label = ref;
    let record = '';
    const readme = path.join(tdir, 'README.md');
    if (existsSync(readme)) {
      record = readFileSync(readme, 'utf8');
      const m = /^#\s+CORR-\d+\s+[\u2014-]\s+(.+)$/m.exec(record);
      if (m) label = `${ref} (${m[1].trim()})`;
    }

    const last = msgs[msgs.length - 1];
    if (last.dir === 'in') {
      // A courtesy acknowledgement is still an inbound message, so direction
      // alone cannot answer "is a reply owed". CORR-002 ended on "Thank you, I
      // have forwarded it" and this source called that a person waiting for 18
      // days, at rank 2, above every row anything could actually finish. The
      // thread record already answered the question in prose nobody read.
      //
      // So read the declaration -- the same move the outbound branch below
      // already makes, and for the same reason: read it rather than infer it.
      // TWO things must hold, and the second is the one that stops this
      // becoming a reminder that never fires:
      //
      //   1. the status begins with a word from a CLOSED list. Any other
      //      prose, a missing field and a missing README all still raise the
      //      row, so an unknown declaration fails towards nagging.
      //   2. the record's docstamp is dated on or after this message. That is
      //      what proves the curator wrote "dormant" having SEEN it. When they
      //      write again the stamp falls behind the new message on its own and
      //      the row comes back with no upkeep at all.
      const settled = threadSettled(record, last.date);
      if (settled) {
        correspondenceSettled.push({ ref, label, since: last.date, status: settled });
        continue;
      }
      // A REPLY MAY BE FILED IN ANOTHER THREAD'S FOLDER, and until 2026-09-08
      // this source could not see one. CORR-002 message 010 forwarded somebody
      // else's suggestion; the answer was addressed to HER and copied to him,
      // so it is CORR-005 message 002 -- the same rule that keeps CORR-002
      // message 008 in his folder because it was written to the forwarder.
      // Nothing was owed and the row said a real person was waiting with
      // nothing written, at rank 2, above every row anything could finish.
      //
      // Declared, not inferred, and the declaration is CHECKABLE, which is what
      // makes it stronger than the prose test above: the inbound message names
      // the file that answers it, and the pointer must RESOLVE. A stale or
      // mistyped path silences nothing. No docstamp test is needed either --
      // the field lives inside the message it is about, so it cannot be a
      // declaration written before the thing it claims to cover.
      //
      // Either a markdown link -- which is what a reader wants and what
      // check-doc-links.mjs already verifies -- or a bare relative path.
      const answered = /\*\*Answered by:\*\*\s*(?:\[[^\]]*\]\(\s*([^)\s]+)\s*\)|([^·\n*]+))/m
        .exec(readFileSync(path.join(tdir, last.file), 'utf8').slice(0, 4000));
      const target = answered ? decodeMaybe((answered[1] || answered[2] || '').trim()) : '';
      if (target && existsSync(path.resolve(tdir, target))) {
        // Named rather than dropped: a suppression somebody can see. The reply
        // raises its own "NOT SENT" row in the thread it actually lives in, so
        // repeating it here would print the same letter twice.
        correspondenceSettled.push({
          ref, label, since: last.date,
          status: `answered elsewhere — ${target}`,
        });
        continue;
      }
      out.push({
        key: `corr-owed-${ref}`, rank: 2, type: 'correspondence',
        title: `${label}: a reply is owed and not drafted`,
        why: `Their message of ${last.date} is the last thing in the thread. A real person is waiting, and nothing has been written.`,
        who: 'Claude drafts it, Peter sends it', runbook: 'correspondence',
        ageDays: daysSince(last.date),
        do: [{ kind: 'chat', what: `Open a chat and say: "triage ${ref}'s latest message and draft the reply".` }],
      });
      continue;
    }

    // An outbound message declares its own state in its header. Read it rather
    // than infer it: "drafted" and "sent" look identical from the outside.
    //
    // IT DECLARES IT IN TWO PLACES, AND READING ONLY ONE MISSED A REAL LETTER.
    // The convention writes the state in the `**Status:**` field AND in the H1
    // title -- "# CORR-005 . message 002 -- outbound, 8 September 2026 --
    // DRAFTED, NOT SENT". On 2026-09-08 only 3 of the estate's 12 outbound
    // messages carried the field at all, while 10 of 12 carried the H1, and
    // CORR-005 message 002 carried the H1 ALONE. So the reply to the Shelfords
    // correspondent -- drafted, unsent, with three people copied on it --
    // raised nothing on this board, which is precisely the reminder-that-never-
    // fires this source was written to prevent. A human opening the file sees
    // the answer in its first line; the tool was reading a key nothing wrote.
    //
    // Both sites are read, and EITHER declaring it unsent raises the row. That
    // is the same failure direction the inbound branch above takes: an unknown
    // or contradictory declaration nags rather than going quiet, because a
    // nag costs a reminder nobody needed and the silence costs a person
    // forgotten. \b matters -- without it "redrafted" in a SENT title would
    // nag for ever, which is the failure at the other end of this trade.
    const head = readFileSync(path.join(tdir, last.file), 'utf8').slice(0, 4000);
    const st = /\*\*Status:\*\*\s*([^\u00b7\n*]+)/.exec(head);
    const h1 = /^#\s+.*$/m.exec(head);
    const status = st ? st[1].trim() : '';
    const declared = [status, h1 ? h1[0] : ''].filter(Boolean);
    if (declared.some((d) => /\bNOT SENT\b|\bDRAFTED\b/i.test(d))) {
      // Held-or-not is outbound_letter.mjs's, because a letter nobody is
      // waiting for is not a debt and rank 3 had no legitimate release.
      out.push(unsentLetterItem({
        ref, label, head, date: last.date, file: last.file,
        buses: BUSES, ageDays: daysSince(last.date),
      }));
    }
  }

  // Every map's local-decisions.json, town and place: questions asked and
  // unanswered, and questions never put to anyone (buses-data OA-083).
  out.push(...localDecisionItems(BUSES, daysSince));
  return out;
}

// ---- commitments: dated obligations with no other witness -------------------
// The one class of work no OTHER source here can see. The portal ranks what its
// own queues hold; the map tree ranks what its files say; the correspondence
// source ranks a real person waiting. A letter WE chose to write, sitting in
// Development Docs, is in none of those -- and nothing on disk changes if it is
// never sent. status.js grew a Commitments section for exactly this and fails
// the board once a date passes; this puts the same rows on the list Peter
// actually works from, because a red CI email is only a reminder if it is read.
//
// DELIBERATELY QUIET UNTIL IT MATTERS. An entry that is comfortably in the
// future is not work, and a worklist that prints everything is one nobody
// finishes. Only OVERDUE (rank 4, YOUR MOVE) and due-soon (rank 7) are emitted;
// an `ok` row prints nothing at all. Same rule the correspondence source
// follows -- it says nothing when no reply is owed.
function fromCommitments() {
  const out = [];
  const f = path.join(BUSES, 'Development Docs', 'commitments.json');
  if (!existsSync(f)) return out;
  let doc;
  try { doc = JSON.parse(readFileSync(f, 'utf8')); } catch {
    // A file we cannot parse is a FAULT, not an empty list. Say so loudly
    // rather than falling quiet -- falling quiet is the shape this whole
    // section exists to prevent.
    out.push({
      key: 'commitments-unreadable', rank: 0, type: 'commitment',
      title: 'commitments.json will not parse',
      why: 'Nothing is watching any dated obligation while this is broken, and it will fail the board too.',
      who: 'Peter', runbook: 'commitments',
      do: [{ kind: 'chat', what: 'Open Development Docs/commitments.json and fix the JSON.' }],
    });
    return out;
  }
  if (!Array.isArray(doc.commitments)) return out;

  const today = Date.now();
  for (const c of doc.commitments) {
    const byMs = Date.parse(String(c.by) + 'T00:00:00Z');
    if (!Number.isFinite(byMs)) continue;
    const days = Math.ceil((byMs - today) / 86400000);
    const warn = Number.isFinite(+c.warnDays) ? +c.warnDays : 14;
    if (days > warn || today < Date.parse(String(c.from) + 'T00:00:00Z')) continue;   // and nothing before a not-before `from` (OA-397 was put to Peter 2 days early: adhoc jobs-too-early, 2026-10-15)

    const overdue = days < 0;
    const steps = [{ kind: 'chat', what: `Read ${c.link || 'Development Docs/commitments.json'} and do it.` }];
    /*
     * ASK WHETHER IT IS ALREADY DONE, and ask it FIRST after the instruction.
     * This file watches in one direction only: it exists because nothing on
     * disk changes when a letter is not sent, and the same is exactly true when
     * Peter sends one. On 2026-09-01 this row said "Send the OSMF enquiry --
     * due 2026-09-08, 7d left" a week after he had sent it, on 2026-08-25, and
     * it would have gone on saying so until the date passed and turned the
     * board red over a letter sitting in somebody's inbox.
     *
     * There is no read-back to add. The evidence is in his sent mail and it is
     * not on this machine, so no check here can reach it. The only channel that
     * exists is him telling a session -- which he will not do unprompted about
     * a row he believes is finished, because from where he sits it IS finished.
     * So the row asks. It costs one line when the answer is no, and the
     * alternative is a list that lies confidently about the one class of work
     * it was built to watch.
     */
    steps.push({ kind: 'chat', what: 'ALREADY DONE IT? Say so — nothing here can see your sent mail, and this row will keep asking until somebody tells it. Then retire the entry, and add the chase or the next step if one is now owed.' });
    steps.push({ kind: 'chat', what: 'When it is done, DELETE its entry from Development Docs/commitments.json — the list stops being read the moment it keeps dead rows.' });
    if (!overdue) steps.push({ kind: 'chat', what: 'If the date is wrong, move it deliberately. Moving a date is a decision; letting it slide is not.' });

    out.push({
      key: `commitment-${c.id}`, rank: overdue ? 4 : 7, type: 'commitment',
      title: overdue
        ? `${c.what} — ${Math.abs(days)}d OVERDUE (was due ${c.by})`
        : `${c.what} — due ${c.by}, ${days}d left`,
      why: c.why || 'A dated commitment with no other watcher.',
      who: c.who || 'Peter', runbook: 'commitments',
      ageDays: overdue ? Math.abs(days) : null,
      do: steps,
    });
  }
  return out;
}

// ---- build the ranked item list --------------------------------------------
const portal = REMOTE ? await fromRemotePortal() : await fromLocalPortal();
const tree = fromMapTree();
const upcoming = fromUpcomingReport();
for (const it of fromCorrespondence()) add(it);
for (const it of fromCommitments()) add(it);
for (const it of waitingItems(readReviews(BUSES), { busesDir: BUSES, assets: HERE, daysSince, portal: REMOTE ? portal : null, manifestOf: BUSES ? manifestReader(BUSES) : null })) add(it);

// A deploy pending is a CHORE, and since 2026-09-17 (buses-data OA-396) this is
// the row that carries it: the board prints a BEHIND deployment and no longer
// exits 1 on it, so without this nothing would chase a merge nobody deployed.
// One header read from the live site and two git questions of the portal
// checkout; a tree with no portal checkout asks nothing of the network, which
// is what keeps every harness fixture quiet. `--no-live` skips it, as it does
// on the board.
{
  const deployState = args['no-live'] ? null
    : await readDeployState({ portalDir: PORTAL, liveUrl: typeof args.live === 'string' ? args.live : DEFAULT_LIVE_URL });
  const deployPending = deployPendingItems(deployState, { portalDir: PORTAL });
  for (const it of deployPending.items) add(it);
  for (const w of deployPending.warnings) warnings.push(w);
}

// The monthly BODS scan not having RUN (buses-data OA-402, R9) is the one fact
// every `refresh` row below is downstream of: a stale report and a quiet month
// are the same board. Its other half is a scan that ran and was never COMMITTED
// (OA-505): the refresh script has no git calls. One directory listing and one
// `git status -- _gtfs`; a tree with no `_gtfs` at all asks nothing.
{
  const scan = bodsScanItems(readScanState({ busesDir: BUSES }), { busesDir: BUSES });
  const dirt = gtfsUncommittedItems(readGtfsDirt({ busesDir: BUSES }), { busesDir: BUSES });
  for (const r of [scan, dirt]) { for (const it of r.items) add(it); warnings.push(...r.warnings); }
}

// Ranks 1-6 and 9 — the portal's own queues, ranked by the portal. Its shell
// steps name their working directory symbolically ("portal") because the server
// cannot know where this laptop keeps the repo; resolve it here.
/*
 * AN AREA REQUEST CARRIES THE TOWN'S COMPLEXITY BAND, OR SAYS IT IS UNSCORED
 * (buses-data OA-088). Approval is the quota gate and the S2 gate runs after
 * it, so RED — the pipeline's one "not a single-sheet town" verdict — used to
 * be found only once the slot was spent. The portal cannot score a town; this
 * machine can, for free, and Peter's guide has promised him the band at gate
 * two since 21 August. The band comes off the town's newest S2 run by its
 * manifest; a town with none gets the step that scores it without spending
 * anything. A place request, and every other item, comes through untouched.
 */
const portalMapById = new Map((portal ? portal.maps : []).map((m) => [String(m.id), m]));
const townDirFor = (name) => {
  const t = tree.towns.find((x) => x.name.toLowerCase() === String(name || '').toLowerCase());
  return t ? t.dir : null;
};
for (const it0 of (portal ? portal.items : [])) {
  const mapId = /^(?:request|build)-(\d+)$/.exec(it0.key || '');
  const it = mapId ? annotateRequest(it0, portalMapById.get(mapId[1]) || null, townDirFor) : it0;
  add({ ...it, do: it.do.map((d) => (d.kind === 'shell' && d.cwd === 'portal' ? { ...d, cwd: PORTAL } : d)) });
}
const haveKey = (k) => items.some((i) => i.key === k);


// 5 — BODS says services change soon and a portal map is drawing the old ones (R4).
//
// The portal raises these too, but only for towns someone has already run
// `npm run check-upcoming` for — it can only rank flags that exist. Reading the
// scan report directly is what this side adds: the changes are visible here the
// moment the report lands. Anything the portal has already flagged arrives above
// with its own item, so skip it rather than print the town twice.
/*
 * HAS THIS MAP ALREADY BEEN ADJUDICATED AGAINST THIS SCAN? (buses-data OA-205)
 *
 * A refresh row is a JOIN against the newest scan report; a `no-rebuild` review in
 * the map's folder clears it, and so (OA-641, `rebuiltFromScan`) does a rebuild from
 * that scan's extract. All 40 High Wycombe items of 2026-08-31 were concluded with no
 * rebuild and the row came back. `refresh_review.mjs` writes the reviews.
 *
 * MATCHED ON THE SCAN DATE AND NOTHING ELSE, which is what makes the suppression
 * safe: reviewing 2026-08-31 cannot silence 2026-09-30, because the row is rebuilt
 * from whatever report is newest and the review names a date. A review of a scan
 * that does not exist cannot be written at all — refresh_review.mjs refuses one.
 *
 * SUPPRESSED, AND COUNTED OUT LOUD. The row is not silently dropped: the header
 * says how many were suppressed and against which scan, so a suppression that has
 * gone wrong is visible in the one place somebody is already reading. A list that
 * hides rows without saying so has the same problem as one carrying rows nobody can
 * clear.
 */
/* COUNTED ONCE PER MAP: an adjudicated map adds no row, so `haveKey` cannot stop a
 * map that two sections match being listed twice (eleven suppressed maps reported as
 * twelve, 2026-09-03). prove-red-refresh-review.mjs cases 18-22 reach this join. */
const adjudicated = [];
const adjudicatedSeen = new Set();
const noteAdjudicated = (key, entry) => {
  if (adjudicatedSeen.has(key)) return;
  adjudicatedSeen.add(key);
  adjudicated.push(entry);
};
const reviewedAgainst = (mapDir, scanDate) => {
  if (!mapDir || !scanDate) return null;
  const f = path.join(mapDir, 'refresh-reviews.json');
  if (!existsSync(f)) return null;
  let j = null;
  try { j = JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
  const hit = (j.reviews || []).find((r) => r.scan === scanDate && r.verdict === 'no-rebuild');
  return hit || null;
};
const rebuiltFrom = (dir, s) => { try { return rebuiltFromScan(JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')), s, upcoming.built); } catch { return null; } }; // OA-641
/*
 * A PLACE HAS ITS OWN FILE, and this resolver is the reason that is true rather
 * than hoped for: a place's row is suppressed by a review in its OWN folder, never
 * its town's, whose frame and services differ (OA-205 item 4); and the folder's
 * name is the second key `sectionMaps()` joins a place section on (OA-615).
 */
const localDirOf = (m) => {
  if (m.kind === 'area') {
    const t = tree.towns.find((x) => x.name.toLowerCase() === (m.name || '').toLowerCase());
    return t ? t.dir : null;
  }
  const want = (m.name || '').toLowerCase();
  const pl = tree.places.find((x) => x.name.toLowerCase() === want)
    || tree.places.find((x) => want.includes(x.name.toLowerCase()));
  return pl ? pl.dir : null;
};
/* The monthly grading, read once (buses-data OA-426): does moving this sheet need a
 * PERSON? Matched to the scan the rows join to BY DATE and never otherwise, and
 * warnings rather than rows — `refresh_grades.mjs` says why at length. */
const grades = readGradeState({ busesDir: BUSES });
/* A refresh row's FIRST step: the one command when a tick can do it, the skill otherwise. */
const rebuildStep = (u, what) => (u ? { kind: 'shell', cwd: u.cwd, cmd: u.cmd } : { kind: 'skill', what });
for (const w of gradeWarnings(grades, upcoming ? upcoming.date : null)) warnings.push(w);
const folderOf = (m) => { const d = localDirOf(m); return d ? path.basename(d) : null; };
const townMaps = (s) => sectionMaps(portal ? portal.maps : [], s, { placeAware: upcoming.placeAware, folderOf });
if (upcoming) {
  for (const s of upcoming.sections) {
    const maps = townMaps(s);
    const when = s.effective ? `, the first taking effect ${s.effective}` : ''; // the scan's own earliest date (refresh_deadline.mjs)
    const localTown = tree.towns.find((t) => t.name.toLowerCase() === s.town.toLowerCase());
    for (const m of maps) {
      if (haveKey(`refresh-${m.slug}`)) continue; // the portal already flagged this one
      const seen = reviewedAgainst(localDirOf(m), upcoming.date) || rebuiltFrom(localDirOf(m), s);
      if (seen) { noteAdjudicated(`map:${m.slug}`, { map: m.name, scan: upcoming.date, by: seen.by, note: seen.note }); continue; }
      const gk = placeGradeOpts(m, tree.places.find((x) => x.dir === localDirOf(m))); const none = nothingOwed(grades, s.town, upcoming.date, gk); // OA-574, OA-628: a NOTHING grade owes nothing; a place reads only its own
      if (none) { noteAdjudicated(`map:${m.slug}`, { map: m.name, scan: upcoming.date, by: 'graded NOTHING', note: none.note }); continue; }
      const skill = m.kind === 'place' ? 'make-place-bus-leaflet' : 'make-bus-leaflet';
      const un = unattendedRefresh(grades, s.town, upcoming.date, { kind: m.kind, assetsDir: SK });
      add({
        key: `refresh-${m.slug}`, rank: 5, type: 'refresh',
        title: `Refresh "${m.name}" — ${changesPhrase(s)} in ${s.town}${when}`,
        why: `The ${upcoming.date} BODS scan found changes this map does not draw yet. Not yet flagged in the portal — run \`npm run check-upcoming\` to record it there too.${gradeSentence(grades, s.town, upcoming.date, gk)}`,
        grade: gradeFor(grades, s.town, upcoming.date, gk),
        unattended: un, effectiveDate: s.effective, map: m.name,
        who: m.customerName || 'unowned', ageDays: upcoming.ageDays, detail: s.body.split('\n').filter((l) => l.trim().startsWith('- ')).slice(0, 6).join('\n'),
        where: appUrl('/app/admin'), runbook: 'R4', skill, subject: s.town, kind: m.kind, slug: m.slug,
        // REMOTE: the target is the live site, so deliver-map.mjs is the only
        // command that actually gets a render there (SSH-based, item 4 of the
        // fool-proofing plan, 2026-08-10) — the bare propose-update.mjs form
        // below only ever writes to a LOCAL DATA_DIR and would silently do
        // nothing useful against a live worklist. LOCAL: propose-update.mjs
        // directly is still simpler/faster for testing against local dev.
        do: [
          rebuildStep(un, `Re-run the ${skill} skill for ${s.town} to produce a fresh S5-render dir.`),
          REMOTE
            ? { kind: 'shell', cwd: PORTAL, cmd: `npm run deliver -- --map ${m.slug} --kind ${m.kind} --src "<fresh S5-render dir>" --note "BODS ${upcoming.date} refresh"` }
            : { kind: 'shell', cwd: PORTAL, cmd: `node scripts/propose-update.mjs --map ${m.slug} --src "<fresh S5-render dir>" --note "BODS ${upcoming.date} refresh"` },
        ],
      });
    }
    if (!maps.length && localTown) {
      const seenLocal = reviewedAgainst(localTown.dir, upcoming.date) || rebuiltFrom(localTown.dir, s);
      if (seenLocal) { noteAdjudicated(`local:${localTown.name.toLowerCase()}`, { map: localTown.name, scan: upcoming.date, by: seenLocal.by, note: seenLocal.note }); continue; }
      const noneLocal = nothingOwed(grades, localTown.name, upcoming.date); // OA-574
      if (noneLocal) { noteAdjudicated(`local:${localTown.name.toLowerCase()}`, { map: localTown.name, scan: upcoming.date, by: 'graded NOTHING', note: noneLocal.note }); continue; }
      // No portal map means no delivery step, so a SAFE row here is finishable end to end.
      const unLocal = unattendedRefresh(grades, localTown.name, upcoming.date, { kind: 'area', assetsDir: SK });
      add({
        key: `refresh-local-${localTown.name}`, rank: 7, type: 'refresh-local',
        title: `Refresh the ${localTown.name} leaflet — ${changesPhrase(s)}${when}`,
        why: `${localTown.name} has a built leaflet (v${localTown.version}) but no portal map, so nothing flags it. The printed sheet is going stale.${gradeSentence(grades, localTown.name, upcoming.date)}`,
        grade: gradeFor(grades, localTown.name, upcoming.date),
        unattended: unLocal, effectiveDate: s.effective, map: localTown.name,
        who: '—', ageDays: upcoming.ageDays, runbook: 'R4', skill: 'make-bus-leaflet', subject: localTown.name,
        do: [rebuildStep(unLocal, `Re-run make-bus-leaflet for ${localTown.name} (S1 → S5).`)],
      });
    }
  }
}

// (Rank 6 / 9 — proposed updates waiting on a customer — arrive from the portal
// above, along with the review, application, request and build queues.)

// 7 — a town's landmark answer is owed somewhere (buses-data OA-233, 2026-09-05).
//
// Two rows, one join, and neither existed until a customer's answer sat committed
// and unbuilt for two days with every board green. The portal's answer lives in
// its overrides; the town's source is its latest S3; the sheet is its latest S4.
// The byte gate reads the S4's OWN routes.json, so an answer that has reached S3
// and not S4 is invisible to it — which is the row that would have raised High
// Wycombe. The comparison is the engine's `compareTiers()`, not a copy of it, so a
// key that can change nothing (OA-517: a `miss` while estates are off, any key the
// customer switched off) is unreachable here as at build time, and raises no row.
//
// Remote: one GET per area map on `/api/maps/:id/poi-tiers`, admitted by the same
// OPERATOR_TOKEN as the two lists. Local: the store's overrides.json and the pack's
// routes.json, read directly. A portal older than the route answers 404 and the
// town is SKIPPED and counted in the header, never silently omitted.
const landmarkAnswers = await (async () => {
  if (!SK || !portal) return { items: [], checked: 0, skipped: [], orphaned: [], warnings: [] };
  const { compareTiers, compareInclude, switchOf, townCandidateKeys } = require(path.join(SK, 'poi_tiers_sync.js'));
  const { readJson: rj, latestRunDir: lrd } = require(path.join(SK, 'gate_lib.js'));
  const dataDir = process.env.DATA_DIR || path.join(PORTAL, 'data');
  const readTown = (dir) => {
    let m; try { m = rj(path.join(dir, 'manifest.json')); } catch { return null; }
    const s3 = lrd(m, dir, 'S3'); if (!s3) return null;
    let routes; try { routes = rj(path.join(s3.dir, 'routes.json')); } catch { return null; }
    const poi = routes.poi || {};
    const s4 = lrd(m, dir, 'S4');
    let s4Tiers, s4Include, s4Exclude; // the S4's poi.include feeds the category-switch half of the unbuilt row (OA-439)
    if (s4) { try { const p4 = rj(path.join(s4.dir, 'routes.json')).poi || {}; s4Tiers = p4.tiers || {}; s4Include = p4.include || []; s4Exclude = p4.exclude || []; } catch { s4Tiers = undefined; } }
    return { s3Tiers: poi.tiers || {}, s4Tiers, s4Include, s4Exclude, poiCfg: poi, s3Id: s3.rec.id, s4Version: s4 ? s4.rec.version : null };
  };
  const blocks = new Map();
  if (REMOTE && TOKEN) {
    await Promise.all(portal.maps.filter((m) => m.kind === 'area').map(async (m) => {
      try {
        const res = await fetch(`${URL_BASE}/api/maps/${m.id}/poi-tiers`, { headers: { authorization: `Bearer ${TOKEN}` } });
        blocks.set(m.id, res.ok ? await res.json() : null);
      } catch { blocks.set(m.id, null); }
    }));
  }
  const readBlock = (m) => {
    if (REMOTE) return blocks.has(m.id) ? blocks.get(m.id) : null;
    const ovPath = path.join(dataDir, 'maps', String(m.id), 'overrides.json');
    const packPath = path.join(dataDir, 'maps', String(m.id), 'data', 'routes.json');
    let ov = {}, pack = {};
    try { ov = JSON.parse(readFileSync(ovPath, 'utf8')); } catch { /* no overrides yet */ }
    try { pack = ((JSON.parse(readFileSync(packPath, 'utf8')).poi || {}).tiers) || {}; } catch { /* no pack */ }
    const saved = (ov.internal && ov.internal.poiTiers) || {};
    return { tiers: { ...pack, ...saved }, include: (ov.internal && ov.internal.poiInclude) || {} };
  };
  return landmarkAnswerItems({
    maps: portal.maps, towns: tree.towns, readBlock, readTown, compareTiers, compareInclude, switchOf,
    readCandidates: townCandidateKeys, syncCmd: 'node poi_tiers_sync.js',
  });
})();
for (const it of landmarkAnswers.items) {
  add({ ...it, do: it.do.map((d) => (d.kind === 'shell' && d.cwd === 'engine-assets' ? { ...d, cwd: SK } : d)) });
}
for (const w of landmarkAnswers.warnings) warnings.push(w);

// The scheduled loop's ONE outbound folder to Peter (OA-283, merged with the
// drop zone by OA-401). It writes loop/your-move/ and stops; until that source
// nothing Peter runs read it, and one of its files was contradicting a row on
// this very list. Absent is the normal state everywhere but this laptop, and the
// classifier, the drafts row and the whole argument are in loop_your_move.mjs.
// ONE read feeds BOTH builders below: reading it twice is how a file could be a
// hold to one and a draft to the other. Holds are applied AFTER every source has
// run, because a hold names a row this file may not have added yet.
const yourMove = readYourMoveDir(path.join(BUSES, 'loop', 'your-move'));
const loopHolds = loopHoldItems({ files: yourMove });
for (const it of loopHolds.items) add(it);

// COMMITTED WORK NOBODY HAS PUSHED, AND NOTHING KNEW IT EXISTED (OA-326,
// 2026-09-12). `countUnpushed` in the CONDITIONS block above answers only for
// the branch each of the three checkouts happens to have out, so a branch held
// in a worktree — or checked out nowhere, the normal end state once a worktree
// is removed — is invisible to it. On the day this was filed the board printed
// `the portal  community-bus-maps — main, clean` while 463 insertions with a
// falsification harness sat on a branch with no pull request and no
// loop/your-move/ item. Computed rather than declared, for the reason in
// unpushed_branches.mjs: a rule telling every tick to declare its own residue
// can be forgotten, and on the day this was found it had been.
//
// IT OPENS NO SOCKET. Patch identity from `git cherry` and refs already on the
// disk; whether a PUSHED branch has an open pull request is the half this
// deliberately does not ask, and the count it does not raise is reported as a
// warning so the narrowing is visible rather than silent.
const stranded = unpushedBranchItems({
  repos: [
    { key: 'portal', name: 'community-bus-maps', dir: PORTAL, prPerChange: true },
    { key: 'engine', name: 'claude-skills', dir: findEngineRepo(), prPerChange: true },
    { key: 'buses', name: 'buses-data', dir: BUSES, prPerChange: false },
  ].filter((r) => !!r.dir),
});
for (const it of stranded.items) add(it);
for (const n of stranded.notes) warnings.push(n);
for (const u of stranded.unreadable) warnings.push(`stranded branches: ${u.name} could not be read — ${u.why}`);

// AND THE HALF THAT ROW SAYS IT DOES NOT ASK (OA-326 item 1, 2026-09-21): whether
// a PUSHED branch has a pull request, and whether one has sat open for weeks.
// IT OPENS NO SOCKET — `node pr_sweep.mjs` writes loop/pr-sweep.json and this only
// reads it, the directory sweep's shape. The argument is in pr_sweep.mjs's header.
const prSweep = prSweepItems({ state: readPrSweep(path.join(BUSES, 'loop')), assetsDir: HERE });
for (const it of prSweep.items) add(it);
for (const n of prSweep.notes) warnings.push(n);
worktreeSweepBoard({ busesDir: BUSES, assetsDir: HERE, add, warnings }); // finished worktrees — the argument is in worktree_sweep.mjs

// IS THE LOOP DOING ANYTHING AT ALL (OA-288). The third fact about the loop and
// the last one with no reader: `loop/your-move/` says these items need you and
// `loop/LOCK.d` says a tick is running now, but when the loop is HALTED there is
// no lock, so `conditions.loopLock` reports `present: false` — identical to
// health. On 2026-09-09 it stopped four ticks running, three of them on a still
// tree left by a finished experiment, and nothing on this board said so.
//
// The causes come from `conditions`, so the row cannot contradict the CONDITIONS
// block above it; the measurement reads only `loop/runs/` filenames and the cron line.
const loopState = loopHealth({ runs: readRuns(path.join(BUSES, 'loop', 'runs')), schedule: readSchedule(path.join(BUSES, 'loop')) }); // OA-608: late against the cron line
const loopIdle = loopRunItems({
  health: loopState,
  stopFile: existsSync(path.join(BUSES, 'loop', 'STOP')),
  treeDirty: !!(conditions.repos.buses && conditions.repos.buses.dirty),
  heldBy: (conditions.loopLock && conditions.loopLock.name) || null,
  busesDir: BUSES,
});
for (const it of loopIdle) add(it);
// OA-408 item 3: the loop that left NO file; transcripts are read only once the newest run is three cadences old.
for (const it of loopSilentItems({ health: loopState, readTurns: conc.readSessionTurns })) add(it);

// THE DRAFTS IN THE SAME FOLDER (2026-09-10, item 7 of Peter's suggestions
// review; moved here from the old drop zone by OA-401). Inert was right and
// unenumerated was not: five drafts sat for up to two days each ending "promote
// it, or file it, if you agree", addressed to a reader this board had never
// shown the folder to. One row for all of them at the bottom of YOUR MOVE.
// `adhoc/ready|doing|done` (loop/adhoc/ before OA-610) is a DIFFERENT channel and is not counted.
const loopDrafts = loopDraftItems({ files: yourMove });
for (const it of loopDrafts) add(it);
for (const it of adhocNotTakenFor(BUSES)) add(it);   // OA-503: a ready/ file the loop is not taking; see loop_ready.mjs

// THE NATIONAL BUS-MAP DIRECTORY'S LINKS (OA-308's "Keeping it true",
// 2026-09-11). A hundred-odd URLs belonging to seventy-six councils, which rot
// without anybody here touching them. `directory.mjs --links` is the check and
// OA-308 ruled it out of CI on purpose — a council page dying on a Tuesday would
// redden `main` with nobody having committed, and this is the repository whose
// Actions minutes are billed. So it runs by hand, and a check that runs by hand
// runs once unless something asks: this is the asking. Monthly, quiet in between.
//
// IT OPENS NO SOCKET. The sweep writes link-check.json and this reads it, because
// a source that fetched 109 council URLs would turn a half-second board into a
// minute-long one and fail on a train — see this file's own header on the network.
const directoryDir = path.join(BUSES, 'BusMapsUK', 'bus-map-directory');
for (const it of directoryLinkItems({ state: readDirectoryState(directoryDir) })) add(it);

// AND THE FRESHNESS OF THE TWO ROWS THE COVERAGE GATE READS (OA-317, 2026-09-12).
// The sweep above proves a URL resolves; this asks whether anybody has re-read
// what the page SAYS. A council quietly adding a town map to a page we already
// record reports LIVE for ever, so `coverage.mjs --check` stays green because
// nobody looked. Narrowed to the authorities `existing-coverage.json` actually
// names — two today, across all 20 maps — which is OA-317's own recommendation:
// the other 74 rows feed the public panel and no gate, and are deliberately on no
// cadence beyond the monthly link sweep. Reads two tracked files, opens no socket,
// and must never enter CI: it is a function of the clock (OA-289).
for (const it of directoryCoverageItems({ state: readCoverageState(directoryDir) })) add(it);

// 7c — the place lookup's edition (buses-data OA-312): the ONS Index of Place Names
// is republished roughly yearly and nothing in CI may ask how old our copy is
// (OA-289), so this row asks a person twice a year. The reasoning is in the module.
for (const it of directoryPlacesItems({ state: readPlacesState(directoryDir) })) add(it);

// 8 — housekeeping: the engine moved on, or nobody has independently verified.
// Grouped, one item per class. Individually these are 15 near-identical rows
// that bury the four things a person is actually waiting on.
for (const t of tree.towns.filter((t) => !t.built)) {
  add({
    key: `nobuild-${t.name}`, rank: 8, type: 'housekeeping',
    title: `${t.name} has a manifest but no S4 build`,
    why: 'Started and never finished, or migrated without a build.', who: '—', runbook: 'R1',
    towns: [t.name],
    do: [{ kind: 'skill', what: `Run make-bus-leaflet for ${t.name} from whichever stage its manifest reached.` }],
  });
}
// OA-499 items 1 and 2: a town or place whose stored landmark pull does not ask
// today's pois_query() question. Before the rebuild rows, because each of those names it.
const freshPull = freshPullItems({ towns: tree.towns, places: tree.places || [], currentQuery: readCurrentQuery(SK), readRecorded: readRecordedQuery, sk: SK || '' });
if (freshPull.warning) warnings.push(freshPull.warning);
for (const it of freshPull.items) add(it);
{ const k = knobAdoptItems({ towns: tree.towns, places: tree.places || [], ...readKnobInputs(SK || '', BUSES) }); if (k.warning) warnings.push(k.warning); for (const it of k.items) add(it); } // OA-437: adopt-knobs-<map>, a typed layout the engine now places
{ const s = readS1Check(SK || ''); if (s.warning) warnings.push(s.warning); for (const it of s1UnhousedItems({ towns: tree.towns, places: tree.places || [], check: s.check, sk: SK || '' })) add(it); } // OA-655: s1-unhoused-<map>, an S1 service the sheet ships with no home
/*
 * ONE REBUILD ROW PER MAP, NOT ONE ROW FOR THE ESTATE (buses-data OA-430, R9 item 6).
 * This was a single `engine-stale` row naming every behind town in its `why`, with
 * `rollout.js --all` for a command — an ALL-OR-NOTHING debt nobody could take a
 * bite out of, and one a loop tick could not claim at all, its whole contract
 * being one unit of work that commits coherently. Section 9 of the review priced
 * that at fifty towns rebuilt in order before an engine change could merge. A map
 * is the unit because a map is what rebuilds, versions and gets looked at, and the
 * estate is done when the last row has gone.
 *
 * IT CAN BE A ROW AT ALL ONLY BECAUSE IT IS A CHORE: status.js gates each map
 * against the engine recorded in its own ci-reference, so a behind map's sheets are
 * still proved to reproduce, and being behind is no longer a red. AND ONLY FOR A MAP
 * THE LIVE SITE LISTS (OA-607): a hidden one is rebuilt when next activated. Asked only
 * when a map is behind; a list nobody could read raises every row, and says so.
 */
const stampOnly = tree.towns.concat(tree.places || []).filter((r) => r.built && r.engineStanding === 'stamp-only').map((r) => r.name); // OA-574: no row, so named instead
const stampOnlyAt = [tree.currentEngine, tree.currentPlaceEngine].filter(Boolean).join(' / ');
const behindMaps = tree.towns.filter((t) => t.built && t.engineStale).map((t) => ({ row: t, place: false }))
  .concat((tree.places || []).filter((p) => p.built && p.engineStale).map((p) => ({ row: p, place: true })));
const portalListing = behindMaps.length ? require(path.join(SK, 'portal_listing.js')) : null;
const listed = portalListing ? await portalListing.read({ liveUrl: typeof args.live === 'string' ? args.live : DEFAULT_LIVE_URL, noLive: !!args['no-live'] }) : null;
const { on: engineStale, off: offPortal } = portalListing ? portalListing.split(behindMaps, listed, (e) => e.row.name) : { on: [], off: [] };
if (listed && !listed.listed) warnings.push(`portal listing not read (${listed.why}) — an engine-rebuild row is raised for every behind map, on the portal or not (OA-607).`);
for (const { row: mapRow, place } of engineStale) {
  const live = place ? tree.currentPlaceEngine : tree.currentEngine, clock = (place ? tree.pinPlaceEngine : tree.pinEngine) || live; // OA-574: clock = the ADOPTED engine
  const tool = place ? 'rollout_places.js' : 'rollout.js';
  const sel = `${place ? '--place' : '--town'} "${mapRow.name}"`;
  add({
    // HYPHEN, NOT COLON: a row key is written into `loop/your-move/` as a FIELD, so
    // `key: engine-rebuild:March` parses as `engine-rebuild` with a value, and
    // `looksLikeRowKey()` refuses it. A gate caught that, not a reader.
    key: `engine-rebuild-${mapRow.name}`, rank: 8, type: 'housekeeping',
    title: `${mapRow.name} was drawn by an older engine`,
    why: `v${mapRow.version} was drawn by ${mapRow.engine || 'an unstamped engine'}; the estate's pinned ${place ? 'PLACE ' : ''}engine is ${clock}${clock !== live ? ` (the live template, ${live}, is ahead of the pin and is not the clock)` : ''}. Its sheets are gated against the engine that drew them, so this is a chore and not a fault: the rebuild is mechanical and bumps one minor version.`
      + (freshPull.owed.has(mapRow.name) ? ` Its landmark pull is also old: take fresh-pull-${mapRow.name} first, or this rebuild draws only the landmarks the stored pull holds.` : ''),
    who: '—', runbook: 'engine', towns: [place ? (mapRow.town || mapRow.name) : mapRow.name],
    ...(mapRow.shadowRegressed ? { foldIntoHold: `the weekly shadow rebuild on ${live} found its rebuild regressed, which is the dry run the hold already quotes` } : {}), // OA-574: a hold naming this row takes it (foldHeldRows)
    do: [ // OA-574: no third step. A STAMP-STALE verdict is nothing owed, and the --rebuild-stale flag that wrote it is gone
      { kind: 'shell', cwd: SK || '', cmd: `node ${tool} ${sel}`, note: 'dry-run — if it says STAMP-STALE or UP-TO-DATE nothing is owed (a stamp-only map is not work, OA-574) and there is no write to run' },
      { kind: 'shell', cwd: SK || '', cmd: `node ${tool} ${sel} --apply --commit`, note: 'writes and commits the map by pathspec (OA-586), when the dry run showed the ink moving; stops on a lost label, which is to be reviewed, never forced. It never pushes' },
    ],
  });
}
// BUILT HERE, NOT YET SENT (buses-data, 2026-10-16) — the join, the time test and the ink compare (2026-10-19) are undelivered.mjs's.
const und = await undeliveredRows({ portalMaps: portal ? portal.maps : [], localRows: tree.towns.concat(tree.places || []), localDirOf, listing: listed, listingLib: SK ? require(path.join(SK, 'portal_listing.js')) : null, liveUrl: typeof args.live === 'string' ? args.live : DEFAULT_LIVE_URL, noLive: !!args['no-live'], remote: REMOTE, portalDir: PORTAL, actionsDir: BUSES ? path.join(BUSES, 'Development Docs', 'open-actions') : null });
for (const w of und.warnings) warnings.push(w); for (const it of und.items) if (!haveKey(it.key)) add(it);
// OA-480: the portal ahead of engine.lock.json's pin is a chore, carried here; the row is built in pin_behind.js.
if (SK && PORTAL && findEngineRepo()) { const it = require(path.join(SK, 'pin_behind.js')).pinBehindItem({ buses: BUSES, portal: PORTAL, skillsRoot: findEngineRepo() }); if (it) add(it); }
if (SK && PORTAL) { const it = require(path.join(SK, 'portal_deps.js')).item(PORTAL); if (it) add(it); } // OA-567: no node_modules is a chore with its repair
const s6UnFor = s6RecipeFor({ towns: tree.towns, places: tree.places || [], undelivered: und.items, assetsDir: SK }); // the ONE S6 a tick may take; s6_next.mjs says why
const s6StalePlaces = (tree.places || []).filter((p) => p.built && p.s6Stale);
if (s6StalePlaces.length) {
  /*
   * The place half of the same row (OA-232 Tier 2.6, satellite F21). Its own
   * item rather than a widening of the town one, because the ACTION differs: a
   * nested place may borrow its parent town's red-team answer and cost nothing,
   * a standalone place cannot and must buy one. Merging the two would print a
   * single instruction that is wrong for one of the groups.
   */
  const standalone = s6StalePlaces.filter((p) => p.standalone);
  const nested = s6StalePlaces.filter((p) => !p.standalone);
  items.push({
    key: 's6-stale-places', rank: 8, type: 'housekeeping',
    title: `${s6StalePlaces.length} place map${s6StalePlaces.length === 1 ? '' : 's'} need an independent (S6) verification pass`,
    why: s6StalePlaces.map((p) => `${p.name} (${p.s6 ? `${p.s6Age}d old, pre-dates the current data` : 'never run'})`).join(', ')
      + '. This board asked the question of towns only until 2026-09-03, so these never appeared'
      + (standalone.length ? `. ${standalone.length} of them ${standalone.length === 1 ? 'is' : 'are'} STANDALONE and cannot borrow a parent town's answer` : '')
      + '.',
    who: '\u2014', runbook: 'S6', towns: s6StalePlaces.map((p) => p.name), ...s6UnFor(s6StalePlaces.map((p) => p.name)),
    do: [
      ...(nested.length ? [{ kind: 'skill', what: `Run S6 for these nested places, one at a time: ${nested.map((p) => p.name).join(', ')}. Run redteam_source.js FIRST — a nested place may reuse its parent town's blind answer, and then every HARD it produces is restated as a SOFT (OA-141).` }] : []),
      ...(standalone.length ? [{ kind: 'skill', what: `Run S6 for these STANDALONE places: ${standalone.map((p) => p.name).join(', ')}. There is no parent town to borrow from, so each needs its own blind answer — 89k–137k tokens apiece, rationed by the month's red-team budget (redteam_source.js says WAIT when it is spent).` }] : []),
    ],
  });
}

const s6Stale = tree.towns.filter((t) => t.built && t.s6Stale);
if (s6Stale.length) {
  add({
    key: 's6-stale', rank: 8, type: 'housekeeping',
    title: `${s6Stale.length} town${s6Stale.length === 1 ? '' : 's'} need an independent (S6) verification pass`,
    why: s6Stale.map((t) => `${t.name} (${t.s6 ? `${t.s6Age}d old, pre-dates the current data` : 'never run'})`).join(', ')
      + '. S6 is the cross-model red-team — it is what catches a route we draw that no longer runs.',
    who: '—', runbook: 'S6', towns: s6Stale.map((t) => t.name), ...s6UnFor(s6Stale.map((t) => t.name)),
    do: [{ kind: 'skill', what: `Run make-bus-leaflet stage S6 for: ${s6Stale.map((t) => t.name).join(', ')}. One town at a time — a HARD finding is a person's call, so it stops the run as a hold.` }],
  });
}

{ const row = require(path.join(SK, 'doc_chores.js')).worklistRow({ buses: BUSES, skills: path.resolve(SK, '..', '..') }); if (row) add(row); }   // housekeeping: document chores, one row (buses-data OA-597); built in doc_chores.js
/*
 * 8 — housekeeping: S6 CLAIMS (buses-data OA-273, 2026-09-08). The rows above ask
 * whether a red team has been RUN; this asks what became of what it SAID. A claim —
 * the red team names a bus we do not carry, or denies one we do — must have a home:
 * the map's own notOnLeaflet/redteamRejected, its parent town's file, or an entry in
 * service-facts.json at the buses root. Two rows can come out of one verdict and
 * they are different work: UNCOVERED (or a decided fact no sheet has learned) is a
 * fault to fix now; QUEUED is the question queue Peter works, one at a time.
 *
 * Delegated to tools/check-s6-claims.mjs rather than re-implemented, and run here
 * because this laptop is the only place verification.json exists. A checker that
 * cannot run is a warning, not silence.
 */
{
  const checker = SK ? path.join(SK, '..', '..', 'tools', 'check-s6-claims.mjs') : null;
  if (!checker || !existsSync(checker)) warnings.push('S6 claims not counted — tools/check-s6-claims.mjs not found beside the engine.');
  else {
    const { spawnSync } = require('node:child_process');
    const r = spawnSync(process.execPath, [checker, '--json', '--require-reports', '--root', BUSES], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let v = null;
    try { v = JSON.parse(r.stdout); } catch { warnings.push(`S6 claims not counted — check-s6-claims.mjs printed no verdict (exit ${r.status}).`); }
    if (v) {
      const faults = (v.uncovered || []).length + ((v.register && v.register.findings) || []).length + ((v.register && v.register.silences) || []).length;
      if (v.red) {
        add({
          key: 's6-claims-uncovered', rank: 8, type: 'housekeeping',
          title: `${faults} S6 claim${faults === 1 ? ' has' : 's have'} no home, or a decision no sheet has learned`,
          why: [
            ...(v.uncovered || []).map((u) => `${u.map}: ${u.route}${u.operator ? ` (${u.operator})` : ''} — ${u.category}, no notOnLeaflet, no redteamRejected, no register entry`),
            ...((v.register && v.register.silences) || []).map((s) => `${s.map} is silent about ${s.route} though ${s.id} decided it`),
            ...((v.register && v.register.findings) || []).map((f) => f.text),
            ...(v.reports === 0 ? ['no map had a verification.json on this disk, so nothing was checked'] : []),
          ].join('; ') + '. A claim written nowhere is re-bought at 89k–137k tokens on the next S6.',
          who: '—', runbook: 'S6', towns: [...new Set([...(v.uncovered || []).map((u) => u.map), ...((v.register && v.register.silences) || []).map((s) => s.map)])],
          do: [
            { kind: 'shell', cwd: BUSES, cmd: 'node "' + checker + '"', note: 'the remedy on each row' },
            { kind: 'skill', what: 'Give each claim a home: a service-facts.json entry (queued is enough), or the map\'s own notOnLeaflet[] / redteamRejected[] if the answer is already known. Runbook: make-bus-leaflet/references/s6-verify.md, "What happens to a claim".' },
          ],
        });
      }
      /*
       * A DECIDED `include` IS A DEBT, AND DECIDING IT TOOK IT OFF THIS LIST
       * (buses-data OA-285). `outcome: include` says the service should appear on
       * the sheet at the NEXT rebuild; until then the map declares it in
       * notOnLeaflet[] so S6 knows it is known, which satisfies the checker's
       * silence test exactly as an `off` does. So the queued row that named the
       * question disappeared when it was answered and nothing replaced it, and the
       * instruction survived only as English inside the register.
       *
       * THE SHEET ANSWERS IT WHERE IT CAN (OA-285, 2026-09-25). A pair with a `probe`
       * and tracked ci-reference/ SVGs has `basis: 'sheet'`: `waiting` means the ink
       * lacks the note. Any other pair is read from the DECLARATION, which a rebuild
       * can leave behind after printing the line (prose right 14/14 against the SVGs,
       * that reading wrong 4), so it says "declared off", never "missing". A paid
       * pair is not work, so only `waiting` raises the row.
       */
      const owed = ((v.register && v.register.owed) || []).filter((o) => o.state === 'waiting');
      if (owed.length) {
        const byDecl = owed.filter((o) => o.basis !== 'sheet');
        add({
          key: 's6-claims-owed', rank: 8, type: 'housekeeping',
          title: `${owed.length} decided service fact${owed.length === 1 ? '' : 's'} ${owed.length === 1 ? 'is' : 'are'} not yet printed on the sheet of ${[...new Set(owed.map((o) => o.map))].join(', ')}${byDecl.length ? ` — ${byDecl.length} of them read only from a declaration, so possibly already printed` : ''}`,
          why: owed.map((o) => `${o.id}: ${o.map} — ${o.basis === 'sheet' ? `none of its shipped sheets prints "${o.sheet.probe}". ` : 'still declared off, and no probe phrase could be read off a shipped sheet. '}${o.owes || `${o.route} is decided \`include\``}`).join('; ')
            + (byDecl.length ? '. READ THE ENTRY BEFORE REBUILDING A MAP READ FROM ITS DECLARATION: where its note opens DELIVERED or DRAWN the line is already printed and a rebuild would print it twice; giving the entry a `probe` makes the shipped sheet answer instead.' : '. Each is read off the shipped ci-reference sheets against the entry\'s `probe` phrase (buses-data OA-285), so the note is genuinely absent from the ink.'),
          who: 'a session, at the next rebuild of that map', runbook: 'S6', towns: [...new Set(owed.map((o) => o.map))],
          do: [
            { kind: 'shell', cwd: BUSES, cmd: 'node "' + checker + '"', note: 'names each entry, whether the shipped sheet or the declaration answered, and what it waits on' },
            { kind: 'skill', what: 'FIRST read the entry\'s own `drawing` note. For a pair read from its declaration, where the note opens DELIVERED, DRAWN or PAID the line is already on that sheet, so write nothing new. Otherwise the next rebuild writes the Services-panel or map-notes line the entry describes — its `reason` and `drawing` say what it must carry — and takes the route out of notOnLeaflet[] in the same run. Runbook: make-bus-leaflet/references/s6-verify.md, "What happens to a claim".' },
          ],
        });
      }
      /*
       * READ THE REGISTER, NOT THE CLAIMS (2026-09-10). This row asks "what
       * questions are open", and until today it answered it from `v.queued`,
       * which is the list of red-team CLAIMS that a queued entry happens to
       * cover. A queued entry with no claim behind it therefore appeared
       * nowhere: OA-004 decision 4 makes a fact about a service estate-wide, so
       * an entry may be queued about a town no red team has read. SF-015 — Tiger
       * on Demand at March, `raisedBy: []` — was queued and then enumerated by
       * nothing Peter runs, while the checker's own text output said "2 queued"
       * and this row said one. The count and the list were in the same JSON
       * object and disagreed. `register.queuedFacts` is the register's own list;
       * `v.queued` is kept as the fallback for an older checker beside a newer
       * worklist, which is the pairing a vendored tool actually produces.
       */
      const qFacts = (v.register && Array.isArray(v.register.queuedFacts)) ? v.register.queuedFacts : null;
      const qids = qFacts ? [...new Set(qFacts.map((q) => q.id))] : [...new Set((v.queued || []).map((q) => q.id))];
      const qTowns = qFacts
        ? [...new Set(qFacts.flatMap((q) => (q.maps && q.maps.length ? q.maps : (q.scope || []).filter((s) => s !== '*'))))]
        : [...new Set((v.queued || []).map((q) => q.map))];
      /* `=== false`, never `!q.claimed`: null means the checker did not look
       * (--register-only), and "not looked at" must not print as "nobody raised
       * it". This board always runs the coverage half, so null should not reach
       * here — which is exactly why it is worth being explicit about. */
      const qUnclaimed = qFacts ? qFacts.filter((q) => q.claimed === false) : [];
      if (qids.length) {
        add({
          key: 's6-claims-queued', rank: 8, type: 'housekeeping',
          title: `${qids.length} service fact${qids.length === 1 ? '' : 's'} queued in service-facts.json, awaiting a decision`,
          why: qids.join(', ') + ' — each is a question written down about a bus, most of them named by a red team.'
            + (qUnclaimed.length ? ` ${qUnclaimed.map((q) => q.id).join(', ')} ${qUnclaimed.length === 1 ? 'was' : 'were'} queued with NO claim behind ${qUnclaimed.length === 1 ? 'it' : 'them'} — an estate-wide fact about a service whose sheet no red team has read — so this row is the only thing that enumerates ${qUnclaimed.length === 1 ? 'it' : 'them'}.` : '')
            + ' The queue is worked one entry at a time: verify against the operator\'s own site or BODS, write the decision in the register, then the map\'s own field.',
          who: 'Peter, or a session applying a decided OA-004 default', runbook: 'S6', towns: qTowns,
          do: [{ kind: 'skill', what: `Work the queued entries in service-facts.json (${qids.join(', ')}): for each, answer its \`question\`, apply its \`default\` only if it names a decided OA-004 default, record decidedOn/decidedBy/outcome/reason/evidence/recheckBy, then write the map's notOnLeaflet[] or verified set. Runbook: s6-verify.md, "What happens to a claim".` }],
        });
      }

      /*
       * THE RECHECK DATES, AND THIS IS THE PLACE THE CLOCK IS READ (buses-data
       * OA-307 step 2). Every decided register entry carries a `recheckBy`, and
       * since 2026-09-12 a researched operator coverage row does too — eighteen
       * dates in a tracked file, and until now NOTHING enumerated any of them.
       * That is the same shape as the queued entry above, which sat unenumerated
       * from the day it was written: a field written down, checked for shape, and
       * reaching nobody.
       *
       * THE CHECKER DELIBERATELY DOES NOT TAKE THIS VERDICT and hands over the
       * dates bare. Comparing a stored date to today inside a gate is a stored
       * answer re-derived against an input nobody declares, and it reddens `main`
       * on the CALENDAR with nobody committing anything (OA-289, measured). A
       * board is the right place for it, because a board is ABOUT today: this row
       * appears the morning a date comes round and goes away when somebody
       * answers it, and neither event is a commit.
       *
       * `null` when the checker is older than this worklist — the vendored-tool
       * pairing the `queuedFacts` fallback above exists for — so an absent field
       * reads as "this checker did not tell me" and never as "nothing is due".
       */
      const recheck = (v.register && Array.isArray(v.register.recheck)) ? v.register.recheck : null;
      if (recheck) {
        const today = new Date().toISOString().slice(0, 10);
        const due = recheck.filter((r) => r && typeof r.by === 'string' && r.by <= today);
        if (due.length) {
          const days = (iso) => Math.max(0, Math.round((Date.parse(today) - Date.parse(iso)) / 86400000));
          add({
            key: 's6-register-recheck', rank: 8, type: 'housekeeping',
            title: `${due.length} register entr${due.length === 1 ? 'y is' : 'ies are'} due a recheck: ${due.map((r) => r.id).join(', ')}`,
            why: due.map((r) => `${r.id} — ${r.what}, due ${r.by} (${days(r.by)}d ago)`).join('; ')
              + '. A recheck date is what somebody wrote down when they decided the entry, and it is the only thing that brings a settled answer back for a second look.'
              + ` ${due.filter((r) => r.kind === 'operator').length ? 'An OPERATOR row asks the coverage question again — what does the operator publish today, and which of our maps does it name. ' : ''}`
              + 'Re-read the entry\'s own `evidence` first: a source that has moved or gone is itself the finding.',
            who: 'a session, or Peter where the answer needs a person', runbook: 'S6',
            towns: [...new Set(due.flatMap((r) => (Array.isArray(r.maps) ? r.maps : [])))],
            ageDays: Math.max(...due.map((r) => days(r.by))),
            do: [
              { kind: 'shell', cwd: BUSES, cmd: 'node "' + checker + '"', note: 'prints every recheck date the register holds, earliest first' },
              { kind: 'skill', what: `Re-read the evidence behind ${due.map((r) => r.id).join(', ')}, then either move the \`recheckBy\` forward with what you found or change the entry. Runbook: s6-verify.md, "What happens to a claim".` },
            ],
          });
        }
      }
    }
  }
}

// ---- CI state (OA-251) -----------------------------------------------------
// THE ONE SOURCE HERE WHOSE ONLY OTHER CHANNEL WAS PETER'S INBOX. Everything
// else on this list is read from a working tree or the portal's database; a
// repository standing red in GitHub Actions was visible only as an email, and on
// 2026-09-05 that channel was measured at ~25 failure mails a day with
// claude-skills red on 21 consecutive runs -- so each push mailed him about a
// red it had inherited, under its own commit message. The three findings
// underneath were fixed because a session went looking, not because anyone was
// told.
//
// Three `gh run list` calls, one per repository, plus one `gh run view` for each
// repository that is actually red. Every failure mode is a warning: no gh, no
// network, no auth and no origin all leave the rest of the list intact. It is
// skipped entirely with --no-ci.
//
// It does NOT overlap `--gates` below. That runs status.js here and asks whether
// the engine still reproduces a committed map; this asks whether the last run
// GitHub actually performed is still failing. Either can be true without the
// other -- a checker that runs only in CI, or a cross-repo pairing, is invisible
// to the local gate by construction.
const CI_DIRS = [
  { name: 'buses-data', dir: BUSES },
  { name: 'claude-skills', dir: findEngineRepo() },
  { name: 'community-bus-maps', dir: PORTAL },
].filter((d) => d.dir);
if (!NO_CI) {
  const ci = gatherCiState({ dirs: CI_DIRS });
  for (const it of ciRows(ci.states)) add(it);
  for (const w of ci.warnings) warnings.push(w);
}

// ---- optional: the expensive proof -----------------------------------------
// Runs before the sort so a failing gate can take rank 0 — nothing else on the
// list is worth doing while the engine no longer reproduces a committed map.
let gates = null;
if (RUN_GATES && SK) {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [path.join(SK, 'status.js'), '--json', '--buses', BUSES, '--portal', PORTAL], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  try { gates = JSON.parse(r.stdout); } catch { warnings.push('status.js --gates run failed; gate columns omitted.'); }
  if (gates) {
    const bad = [
      ...gates.towns.filter((t) => t.internal === 'DIFF' || t.external === 'DIFF').map((t) => `town ${t.name}`),
      ...gates.places.filter((p) => p.internal === 'DIFF' || p.external === 'DIFF').map((p) => `place ${p.name}`),
      ...(gates.portalDrift || []).filter((d) => d.same === false && !d.inFlight && !d.pinBehind).map((d) => `portal vendoring ${d.file}`),
    ];
    for (const b of bad) {
      add({ key: `gate-${b}`, rank: 0, type: 'gate', title: `Gate FAILS: ${b}`, why: 'Regenerating from the current engine does not reproduce the committed output. Investigate before shipping anything.', who: '—', runbook: 'engine', do: [{ kind: 'shell', cwd: SK, cmd: 'node status.js' }] });
    }
  }
}

// ---- demo rows -------------------------------------------------------------
// The seed data (scripts/seed-demo.mjs) names every fake customer "... (demo)",
// and that suffix is the only thing separating a test row from a real one. It
// reaches an item three ways depending on which source built it: the portal
// writes the customer into `why` and sometimes the title, the local refresh
// rows carry it in `who`. Test all three rather than pick one.
//
// THE ROLLUP ROWS ARE THE PORTAL'S TO CLASSIFY, not this pattern's. An item
// like "Decide 8 organisation applications" covers eight underlying records
// and this tool sees only the sentence; if even one of the eight were real the
// row would have to be shown, and if none are it must not be. Only the module
// that built it can tell, so src/worklist/index.js splits that queue itself and
// sets `demo` on the item -- which survives the spread where portal items are
// added above, so this pattern never has to guess at it.
//
// That split exists because of a wrong answer given here on 2026-08-31: the
// eight pending applications on the dev checkout are seven obvious
// "Test <sector>" rows and one called "Ramsey Town Council", and the absence of
// a "(demo)" suffix on the last one was read as evidence it was real. It is
// seeded too (seed-demo.mjs), and the evidence that settles it is the ADDRESS
// -- clerk@ramsey-tc.example, on an RFC 2606 reserved TLD that can never
// receive mail. A name can look real. A reserved domain cannot be one.
// OA-283 — a hold may name the rows it contradicts, and every source has
// now run, so the rows exist to be named. Annotating rather than dropping is the
// point: `st-ives-v10.2-river.md` contradicted `draft-1`, and a row
// that vanished would take its age, its URL and any explanation with it. A hold
// that matched nothing is a stale `Blocks:` and is said out loud, for the reason
// `adjudicated` is printed — a suppression nobody can see is how a board starts
// lying, and an annotation nobody can see is the same fault one step earlier.
//
// A HOLD THAT MATCHED NOTHING HAS THREE POSSIBLE CAUSES AND THE FIRST DRAFT
// NAMED ONLY TWO. It said "either the row has cleared and the blocked file can
// go, or the key is wrong", which is a claim about the hold file — and it
// fired on 2026-09-09 for a hold that was working perfectly, because the portal
// was unreachable that run. `fromRemotePortal()` warns and returns null, every
// `draft-*` row with it, and `draft-1` is then "not on the board" in a sense
// that says nothing whatever about the hold file. Reproduced deliberately
// with `--url https://busmaps.invalid`: both warnings, in that order.
//
// It is the worse direction, too. Acting on "the row has cleared" means deleting
// `st-ives-v10.2-river.md` — the one thing standing between Peter and publishing
// a sheet whose river is in seven fragments. So when the board cannot answer, the
// warning reports exactly that and draws no conclusion: name the floor, and
// refuse a fallback that goes below what saying nothing would have given.
//
// THERE WAS A FOURTH CAUSE AND THE FIRST FIX DID NOT CATCH IT (buses-73, same
// evening). `!!portal` asks *did a source return something*, not *does this board
// know about the thing the hold NAMES*. On `--local` the dev checkout returns an
// object, so `!!portal` was true and the run printed the confident wording about a
// hold on the LIVE portal's draft v10.2, which is not in the dev SQLite at all:
// measured, that run banners LOCAL, emits ZERO `draft-*` rows, and still concluded
// the row had cleared. A completeness test that measures the wrong completeness is
// worse than none, because it reads as the guard being in place. That is this
// estate's named shape *"the portal" means the VPS* — never the laptop's dev copy —
// so the confident sentence now requires the board to be AUTHORITATIVE for the row:
// a portal source reached, and it the live one. Every `draft-*` row comes from that
// source, so REMOTE is the whole test; a hold naming another source would carry it.
// THE FROZEN ESTATE (buses-data plan, Decision 2, 29 Nov 2026; estate_freeze.mjs says why). One filter
// over every source, the portal's own refresh rows included, and BEFORE the holds, so a hold naming a
// frozen row is told apart below from a hold whose row has genuinely cleared.
const freeze = readFreeze(BUSES); if (freeze.warning) warnings.push(freeze.warning);
const frozenOut = applyFreeze(items, freeze); { const w = freezeWarning(freeze, frozenOut); if (w) warnings.push(w); }
const heldRows = applyHolds(items, loopHolds.holds); foldUnderHolds(items); // undelivered.mjs: a hold naming the map carries its undelivered row
const frozenHolds = freeze.on ? heldRows.unmatched.filter((h) => frozenKindOf(h.key)) : [];
heldRows.unmatched = heldRows.unmatched.filter((h) => !frozenHolds.includes(h));
for (const g of groupUnmatched(frozenHolds)) warnings.push(`loop/your-move/${g.file} names ${g.keys.map((k) => `\`${k}\``).join(', ')}, which the frozen estate no longer raises, so its question went with the freeze — /triage may retire it.`);
const foldedRows = foldHeldRows(items); foldedRows.push(...und.folded); // OA-574: a held row the shadow found regressed is the hold's question, not a row; und.folded went to the OA that owns a blocked S6
const boardAuthoritative = !!portal && REMOTE;
// OA-376 — ONE finding per FILE, and a value that is not a key list is a fault in the
// FILE, so the three branches below do not apply to it. Both rules: loop_your_move.mjs.
for (const g of groupUnmatched(heldRows.unmatched)) {
  const plural = g.keys.length > 1;
  const named = `loop/your-move/${g.file} names worklist ${plural ? 'rows' : 'row'} ${g.keys.map((k) => `\`${k}\``).join(', ')}`;
  if (!g.looksLikeKeys) {
    warnings.push(`loop/your-move/${g.file} has a **Blocks:** field that is not a worklist row key — it reads “${g.raw}”. That field names the rows a hold contradicts, one key each, and a sentence belongs in the body. Nothing was held: this is a fault in the FILE and says nothing about any row.`);
  } else if (boardAuthoritative) {
    warnings.push(staleBlocksWarning(g)); // OA-409: an ask outlives its field
  } else if (!portal) {
    warnings.push(`${named} and this run could not check ${plural ? 'them' : 'it'}: the portal queues were skipped, so every row that source would have raised is missing. NOT evidence the row has cleared — do not act on this one until a run that reaches the portal repeats it.`);
  } else {
    warnings.push(`${named} and this run cannot check ${plural ? 'them' : 'it'}: it read the DEV CHECKOUT, not the live portal, so a live draft is absent here by construction. NOT evidence the row has cleared — re-run against the live portal before acting on this one.`);
  }
}

// OA-414 — `decision: peter` + `boardRows:` gates a row: concurrency.mjs.
for (const w of conc.applyDecisionRows(BUSES, items, { applyHolds, groupUnmatched })) warnings.push(w);

const DEMO_RE = /\(demo\)/i;
for (const it of items) {
  if (DEMO_RE.test(`${it.title || ''} ${it.why || ''} ${it.who || ''}`)) it.demo = true;
}
for (const it of items) it.safety = conc.classify(it, conditions); conc.applyTownLocks(items, require(path.join(SK, 'town_lock.js')).heldTowns(BUSES), SELF_SESSION); // OA-552: a held town's rows are BETTER TO DELAY

const demoAll = items.filter((i) => i.demo);
let shown = SHOW_DEMO ? items : items.filter((i) => !i.demo);
// --safe-only is STRICT: only rows nothing contends. CHECK FIRST rows are
// workable and are still hidden by it, because a flag called safe-only that
// showed a row needing care would be the last flag anybody trusted here.
const unsafeHidden = SAFE_ONLY ? shown.filter((i) => i.safety.verdict !== conc.SAFE).length : 0;
if (SAFE_ONLY) shown = shown.filter((i) => i.safety.verdict === conc.SAFE);

// Demo rows last, then rank, then the sooner effective date: refresh_deadline.mjs says why.
shown.sort(compareRows);
const limited = args.limit ? shown.slice(0, Number(args.limit)) : shown;

// OA-417. `shown` and not `limited`, and the reasoning is in portal_clicks.mjs.
const clicks = portalClicks(shown);

// ---- output ----------------------------------------------------------------
const meta = {
  generatedAt: new Date().toISOString(),
  portal: REMOTE ? { mode: 'remote', url: URL_BASE } : { mode: 'local', dir: PORTAL, dataDir: process.env.DATA_DIR || path.join(PORTAL, 'data') },
  buses: BUSES, engine: tree.currentEngine || null,
  upcomingReport: upcoming ? { date: upcoming.date, file: upcoming.file, towns: upcoming.sections.length } : null,
  counts: {
    total: shown.length,
    demoHidden: SHOW_DEMO ? 0 : demoAll.length,
    byType: shown.reduce((a, i) => ({ ...a, [i.type]: (a[i.type] || 0) + 1 }), {}),
  },
  // OA-205: which refresh rows were suppressed, and why. In the JSON as well as on
  // the console, because a caller reading --json must not see a shorter list than a
  // person does with no way to find out why.
  adjudicated,
  // The frozen estate (estate_freeze.mjs): what was not raised, by key and kind, for the same reason.
  frozen: freeze.on ? { since: freeze.since, decision: freeze.decision, notRaised: frozenOut } : null,
  // Which threads declared themselves finished, and what they said. Same
  // argument as `adjudicated` directly above.
  correspondenceSettled,
  offPortal: offPortal.map((e) => e.row.name), // OA-607: behind, unlisted, so no engine-rebuild row
  undeliveredOffPortal: und.off, // unlisted, so no undelivered row (undelivered.mjs)
  stampOnly, // OA-574: behind the pin, but the shadow rebuild reproduced every sheet on an engine it may speak for
  folded: foldedRows, // OA-574: rows taken off the board into the hold that names them
  // OA-221. A caller reading --json must be able to see the same verdict a
  // person does, and the evidence behind it -- otherwise the two disagree and
  // only one of them gets read.
  conditions,
  safeOnly: SAFE_ONLY, unsafeHidden,
  // OA-417 under OA-221's rule: --json sees what a person sees, from one array.
  portalClicks: clicks,
  warnings,
};

if (AS_JSON) {
  console.log(JSON.stringify({ meta: { ...meta, portalLabel: REMOTE ? `REMOTE — LIVE PORTAL (${URL_BASE})` : `LOCAL — dev checkout (${PORTAL})` }, items: limited, gates }, null, 2));
  process.exit(0);
}

const BAND = { 0: 'BROKEN', 1: 'SOMEONE IS BLOCKED', 2: 'SOMEONE IS BLOCKED', 3: 'SOMEONE IS BLOCKED', 4: 'YOUR MOVE', 5: 'YOUR MOVE', 6: 'YOUR MOVE', 7: 'YOUR MOVE', 8: 'HOUSEKEEPING', 9: 'WAITING ON OTHERS' };
const bandOf = (it) => (it.demo ? 'DEMO DATA — nobody is waiting on any of this' : BAND[it.rank]);

// Which portal this run actually looked at is the single easiest thing to
// misread once a real live site exists alongside the dev checkout — a bare
// mode word buried in a summary line is too easy to skim past. Bannerize it.
const modeLabel = REMOTE ? `REMOTE — LIVE PORTAL (${URL_BASE})` : `LOCAL — dev checkout (${PORTAL})`;
const bannerRule = '='.repeat(Math.max(modeLabel.length + 4, 40));
console.log(`\n${bannerRule}`);
console.log(`  ${modeLabel}`);
console.log(bannerRule);
console.log(`BusMaps.uk worklist — ${meta.portal.mode} portal`);
console.log(`engine ${meta.engine || '?'} · ${upcoming ? `BODS scan ${upcoming.date} (${upcoming.ageDays}d old)` : 'no upcoming-changes report found'} · ${shown.length} item(s)\n`);
// OA-417. Above CONDITIONS: the one block written for Peter. Silent when empty.
for (const l of formatPortalClicks(clicks, { truncated: limited.length < shown.length })) console.log(l);
if (SHOW_CONDITIONS) {
  console.log('\u2500\u2500 CONDITIONS ' + '\u2500'.repeat(46));
  for (const l of conc.formatConditions(conditions)) console.log(l);
  const contended = conc.contentions(shown, conditions);
  if (contended.length) {
    console.log('');
    for (const r of contended) {
      console.log(`  ${conc.TAG[r.verdict].padEnd(16)}${conc.NEED_LABEL[r.need] || r.need}`);
      console.log(`  ${''.padEnd(16)}${r.why}`);
    }
  } else {
    console.log(`\n  ${conc.TAG[conc.SAFE].padEnd(16)}nothing on this list is contended \u2014 go ahead`);
  }
  console.log('');
}
for (const w of warnings) console.log(`  ! ${w}`);
if (adjudicated.length) {
  const scanSaid = upcoming ? upcoming.date : '?';
  console.log('  ' + adjudicated.length + ' refresh row' + (adjudicated.length === 1 ? '' : 's')
    + ' suppressed \u2014 already adjudicated against the ' + scanSaid + ' scan and found not to need a rebuild:');
  for (const a of adjudicated) {
    console.log('    ' + a.map + (a.by ? ' (' + a.by + ')' : '') + (a.note ? ' \u2014 ' + a.note.slice(0, 90) : ''));
  }
  console.log('');
}
if (correspondenceSettled.length) {
  console.log('  ' + correspondenceSettled.length + ' thread' + (correspondenceSettled.length === 1 ? '' : 's')
    + ' ended on an inbound message and raised nothing — either the thread record declares the'
    + ' conversation finished, or the message names the reply that answers it in another thread:');
  for (const s of correspondenceSettled) {
    console.log('    ' + s.label + ' — last heard ' + s.since + ' — "' + s.status.slice(0, 70) + '"');
  }
  console.log('');
}
if (offPortal.length) console.log(`  off the portal, so no engine-rebuild row until next activated (OA-607): ${offPortal.map((e) => e.row.name).join(', ')}\n`);
if (stampOnly.length) console.log(`  stamp-only, so no engine-rebuild row: the shadow rebuild reproduced every sheet on the pinned or live engine (${stampOnlyAt}) (OA-574): ${stampOnly.join(', ')}\n`);
if (warnings.length) console.log('');
if (!SHOW_DEMO && demoAll.length) console.log(`  (${demoAll.length} demo-customer row${demoAll.length === 1 ? '' : 's'} hidden — --demo to show)\n`);

let band = null, n = 0;
for (const it of groupForPrint(limited)) { // OA-608: an estate-wide fact prints once; --json keeps a row per map (row_groups.mjs)
  if (bandOf(it) !== band) { band = bandOf(it); console.log(`── ${band} ${'─'.repeat(Math.max(0, 58 - band.length))}`); }
  n++;
  const age = it.ageDays == null ? '' : `  [${it.ageDays}d]`;
  console.log(`\n${String(n).padStart(2)}. ${it.title}${age}`);
  // The verdict sits directly under the title, above the explanation, because it
  // is the thing being scanned for. A banner higher up the page is not a guard.
  if (it.safety) {
    if (it.safety.verdict === conc.SAFE) {
      console.log(`    ${conc.TAG[conc.SAFE]} \u2014 it touches no shared working tree`);
    } else {
      const names = it.safety.reasons.map((r) => conc.NEED_LABEL[r.need] || r.need).join(', ');
      console.log(`    ${conc.TAG[it.safety.verdict]} \u2014 ${names} (why, under CONDITIONS above)`);
    }
  }
  console.log(`    ${it.why}`);
  // THE DETAIL WAS WRITTEN AND NEVER PRINTED, from 2026-08-31 until 2026-09-11.
  // Three row types fill `detail` — the refresh rows with the BODS scan's own
  // bullets, both landmark rows with the landmark keys that differ, and now the
  // directory's dead URLs — and it reached the human output through no path at
  // all: only `--json` carried it, and nobody reads the board as JSON. Each of
  // those rows was quietly answering "which ones?" to an empty room. Printed
  // under the explanation and above any hold, because it is evidence for the
  // sentence above it, not an instruction.
  if (it.detail) for (const l of String(it.detail).split('\n')) console.log(`      ${l}`);
  // OA-283. A hold goes ABOVE the commands and gates them, because the question
  // it answers is whether to act at all — which is upstream of how. The row keeps
  // its place, its age and its link; what it loses is the ability to be read as
  // an instruction. Without this the St Ives row said "Send v10.2 for review"
  // while a hold said in terms that v10.2 must not be sent.
  // OA-414 — two sources, one renderer: `holdBanner` in loop_your_move.mjs.
  for (const fr of it.folded || []) console.log(`    carries ${fr.key}: ${fr.why} (OA-574)`);
  if (it.onHold && it.onHold.length) {
    for (const h of it.onHold) for (const l of holdBanner(h)) console.log(l);
    console.log(`    Only once that is settled:`);
  }
  for (const d of it.do) {
    if (d.kind === 'shell') console.log(`    $ (in ${d.cwd})\n      ${d.cmd}${d.note ? `   # ${d.note}` : ''}`);
    else if (d.kind === 'portal-ui') console.log(`    → ${d.what}  ${d.url}`);
    else console.log(`    → ${d.what}`);
  }
}
const tally = limited.reduce((a, i) => { a[i.safety.verdict] = (a[i.safety.verdict] || 0) + 1; return a; }, {});
console.log(`\n${limited.length === shown.length ? '' : `(${shown.length - limited.length} more) `}Nothing here needs a runbook: run /bus-work and pick a number.`);
console.log(`${tally[conc.SAFE] || 0} safe now \u00b7 ${tally[conc.CHECK] || 0} workable with care \u00b7 ${tally[conc.DELAY] || 0} better to delay${unsafeHidden ? `  (--safe-only hid ${unsafeHidden})` : ''}`);
console.log(`Conditions and the standing commands: node worklist.mjs --conditions\n`);

/*
 * REMOTE PORTAL — the honest state of it.
 *
 * READING a remote portal works today. The portal ranks its own queues in
 * src/worklist/index.js and serves them at GET /api/admin/worklist — the same
 * response its admin console's To-do tab renders — so this tool and the console
 * cannot show two different lists. Locally that module is imported directly;
 * remotely it is fetched with an admin session cookie.
 *
 * DELIVERY does not. import-map.mjs and propose-update.mjs write straight to a
 * local SQLite and DATA_DIR, so they must run on the machine the portal runs on.
 * The remaining portal-side piece is POST /api/admin/ingest: accept a packed
 * S5-render dir plus an operator token (the METRICS_TOKEN pattern already in
 * .env), run the existing import/propose logic server-side, and run the
 * byte-identical verify before accepting.
 */
