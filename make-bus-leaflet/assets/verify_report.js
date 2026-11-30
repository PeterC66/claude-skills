#!/usr/bin/env node
/*
 * verify_report.js — Stage S6 independent verification engine for make-bus-leaflet.
 *
 * Runs the "antagonistic" verification pass: it diffs an INDEPENDENT blind
 * red-team re-derivation of the town's services (redteam.json — produced by a
 * separate sub-agent that never saw our stored data; see references/s6-verify.md)
 * against our own pipeline outputs, AND runs structural / geographic sanity
 * checks that don't need the red-team at all. Every finding is classified:
 *
 *   HARD  — blocks the build loudly (exit 1). The displayed leaflet would be
 *           wrong or undrawable:
 *             • a displayed route with no full-chain data
 *             • a terminus mismatch vs S1 (chain ends somewhere else entirely)
 *             • a route drawn the wrong direction out of town
 *             • implausible stop counts (nothing to draw)
 *             • an orphan drawn stop with no coordinate
 *             • we display a service the red-team says does NOT serve the town
 *   SOFT  — logged only (exit 0): name/spelling, operator label, off-by-one,
 *           day variants, inclusion candidates, things the red-team couldn't
 *           confirm.
 *
 * Inputs (read from the working dir; override the dir with VERIFY_DIR):
 *   redteam.json            (the blind red-team JSON; optional — sanity-only without it)
 *   verified-services.json  (S1)
 *   routes.json             (S3 — incl. `notShown[]`, routes carried in the panel with no
 *                            line, and `redteamRejected[]`, red-team claims checked and rejected)
 *   routes_full_atco.json   (S2 — full both-direction chains)
 *   routes_intown_atco.json (S2 — the drawn display subset)
 *   atco2ll.json            (S2 — coords for every full-chain stop)
 *   atco2name.json          (S2 — stop names, for evidence; optional)
 *   intown_cfg.json         (S2 — anchor / prefix; optional)
 *
 * Output:
 *   verification.json       (every check, classified, with evidence + summary)
 *   console summary
 *   exit code 1 if any HARD finding, else 0.
 *
 * Usage:  node verify_report.js            (in the S6 run dir, after pulling inputs)
 *         VERIFY_DIR=/path node verify_report.js
 *         VERIFY_NAPTAN=/path/naptan.sqlite node verify_report.js
 *                                          (the DfT stop register, for the terminus
 *                                           check's localities — found by walking up
 *                                           to `_gtfs/` when this is not set)
 *
 * Zero dependencies (Node core only).
 */
const fs = require('fs');
const path = require('path');
const { assertNoCollision } = require('./index_guard');
const { knownOff } = require('./known_off');
const { checkDrawnWindow } = require('./window_contiguity');
const { displayedRoutes } = require('./displayed_routes');
const { continuationBearing } = require('./direction_continuation');
const { trunkFindings } = require('./trunk_segments');
const { viaOnChain, openRegister } = require('./via_on_chain');
const { frameWindow } = require('./frame_window');

function main() {   // OA-344: the body is guarded, not re-indented — see test/asset_load.test.js
const DIR = process.env.VERIFY_DIR || process.cwd();
const P = (f) => path.join(DIR, f);
function readJSON(f, optional) {
  const fp = P(f);
  if (!fs.existsSync(fp)) {
    if (optional) return null;
    console.error('verify_report.js: missing required input ' + f + ' in ' + DIR);
    process.exit(2);
  }
  return JSON.parse(fs.readFileSync(fp, 'utf8'));
}

// ---------- load ----------
// --sanity-only: the structural checks alone, on an unattended draft (buses-data plan T6) - no red team, no refusal, sanity.json; draft_town.py runs it on every build.
const SANITY = process.argv.includes('--sanity-only') || process.env.VERIFY_SANITY_ONLY === '1';
function readRedteam() {                    // unescape HTML entities the agent may emit (P&amp;R, Mon &amp; Fri)
  const fp = P('redteam.json');
  if (SANITY || !fs.existsSync(fp)) return null;
  const raw = fs.readFileSync(fp, 'utf8')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return JSON.parse(raw);
}
const redteam   = readRedteam();
/* Declared here rather than beside the downgrade loop far below, because the
 * missing-service row now needs to know whether the answer was borrowed at the
 * moment it is written — a `const` in the temporal dead zone throws, and this is
 * the one fact about the red team that several checks want. The reasoning about
 * what borrowing does and does not preserve stays with the downgrade loop. */
const BORROWED = (redteam && redteam._borrowedFrom) || null;
const verified  = SANITY && process.env.VERIFY_SERVICES ? JSON.parse(fs.readFileSync(process.env.VERIFY_SERVICES, 'utf8')) : readJSON('verified-services.json');
const routes    = readJSON('routes.json');

/*
 * PRECONDITION -- refuse to run on an uncurated S1 (added 2026-08-27).
 *
 * A town auto-drafted by draft_town.py holds GTFS HEADSIGNS in `termini` where a
 * real S1 pass holds SETTLEMENT names. Every terminus check then fails by
 * construction, and the five red-team ones are not independent corroboration
 * because both sides read the same field. Ramsey returned 12 terminus HARDs on
 * that basis alone on 2026-08-26, on a sheet whose Services panel was correct
 * throughout -- a large, confident, unactionable count that buries the findings
 * that matter. Its own DRAFT-REVIEW.md had predicted every one of them and had
 * sat unread since 4 August.
 *
 * So the S1 pass is owed FIRST. Exit 3 (distinct from 2, a missing input) and say
 * what to do. VERIFY_ALLOW_UNCURATED=1 forces the run anyway -- for proving this
 * gate, and for deliberately measuring what an uncurated town scores.
 */
let UNCURATED = null;                       // reasons array when the S1 is a draft, else null
{
  const reasons = [];
  if (routes._bootstrap) reasons.push('routes.json carries _bootstrap ("' + String(routes._bootstrap).slice(0, 120) + '")');
  // DIR is <town>/S6-verify/<date> (or <town>/Places/<place>/S6-verify/<date>), so
  // the build folder is two levels up.
  const buildDir = path.resolve(DIR, '..', '..');
  const draft = path.join(buildDir, 'DRAFT-REVIEW.md');
  if (fs.existsSync(draft)) reasons.push(draft + ' is present and unactioned');
  if (reasons.length && process.env.VERIFY_ALLOW_UNCURATED !== '1' && !SANITY) {
    console.error('-'.repeat(64));
    console.error('verify_report.js: REFUSING TO RUN - this town has an uncurated S1.');
    console.error('-'.repeat(64));
    for (const r of reasons) console.error('  * ' + r);
    console.error('');
    console.error('  An auto-drafted verified-services.json holds GTFS headsigns where a real');
    console.error('  S1 pass holds settlement names, so every terminus check fails by');
    console.error('  construction and the HARD count says nothing about the sheet. Do the S1');
    console.error('  pass first, and read DRAFT-REVIEW.md - it usually already names the');
    console.error('  findings a run would rediscover.');
    console.error('');
    console.error('  To run anyway (the count will not be readable): VERIFY_ALLOW_UNCURATED=1');
    console.error('-'.repeat(64));
    process.exit(3);
  }
  if (reasons.length) {
    UNCURATED = reasons;
    console.error('verify_report.js: WARNING - running on an uncurated S1 (VERIFY_ALLOW_UNCURATED=1).');
    for (const r of reasons) console.error('  * ' + r);
    console.error('  Terminus findings below are reported SOFT: the field they read holds stop');
    console.error('  names, so they are artefacts of the draft, not statements about the sheet.\n');
  }
}
const full      = readJSON('routes_full_atco.json');
const intownFile = readJSON('routes_intown_atco.json');
const ll        = readJSON('atco2ll.json');
const names     = readJSON('atco2name.json', true) || {};
const intownCfg = readJSON('intown_cfg.json', true) || {};
// match_cfg.json skipRoutes get NO line but stay in routes_intown_atco.json, which
// gen_internal reads for stops. S-1b/S-1d subtract them (Soham, 2026-09-24; gotchas.md).
const SKIPPED   = (readJSON('match_cfg.json', true) || {}).skipRoutes || [];
// A drafted town's drawn window is its frame, not its ATCO block (frame_window.js says why); null if hand-built.
const FRAME = frameWindow({ intownCfg, full, ll, jw: readJSON('journey_weights.json', true) });
const intown = FRAME ? FRAME.window : intownFile;

// ---------- helpers ----------
const findings = [];
let fid = 0;
function add(severity, category, message, evidence, route, source) {
  findings.push({
    id: 'F' + (++fid).toString().padStart(3, '0'),
    severity, category,
    route: route || null,
    message,
    evidence: evidence || {},
    source: source || 'sanity',
  });
}
const hard = () => findings.filter(f => f.severity === 'hard');
const soft = () => findings.filter(f => f.severity === 'soft');

const { normRoute } = require('./redteam_agree');
const { readRejections, rejectionFor: rejectionOf, terminusVerdict, uncontestedText, claimOf } = require('./redteam_rejected');
/*
 * A route NUMBER is not a unique key, and two different things were indexed on it
 * as if it were.
 *
 * OURS. verified-services.json already carries `key` wherever the number repeats:
 * Wisbech runs two route 46s (Stagecoach East to March, Lynx to King's Lynn) and
 * keys them `46` and `46L` -- exactly how routes_full_atco, routes_intown_atco and
 * the palette key them. This file indexed on the number alone, so the Lynx entry
 * silently overwrote the Stagecoach one: route 46's drawn chain was checked against
 * the LYNX termini, and 46L was never checked at all. `ourKey` reads the field the
 * data has been carrying all along.
 *
 * THEIRS. The red team writes what the operator BRANDS, so `46 (Lynx)`,
 * `ZIP2 (Ely Zipper 2)` and `102 (Flightline)` normalise to keys we do not hold and
 * the same route then appears TWICE -- once as `not-confirmed <ours>` and once as
 * `missing-service <theirs>`. Seen on March, Beaconsfield and Wisbech in one run,
 * and the Wisbech case read as a gap in data that was already correct. `baseRoute`
 * strips the brand so the two sides pair on the number and are then told apart by
 * operator, which is the only thing that actually distinguishes them.
 */
const ourKey    = (s) => normRoute(s && (s.key || s.route));
const baseRoute = (r) => { const n = normRoute(r); return n.replace(/\(.*\)$/, '') || n; };
/*
 * THEIRS, SECOND SHAPE (OA-262 item 2). A red team also writes a SLASHED variant
 * list -- `18/18A`, `32/32A`, `67 / 67B` -- which the bracket strip leaves alone,
 * so it keys on a name no town carries. St Neots draws 18 and declares 18A a
 * `subServices` variant in the same file, and one run reported 18/18A missing AND
 * its own 18 unconfirmed: one route, two findings, contradicting each other.
 *
 * FULL key first, parts after, so a slashed name we genuinely do not carry is
 * still reported under the name they wrote rather than half of it -- the arm
 * prove-s6-checks.js s15 holds, because widening a match SILENCES findings.
 */
const routeKeys = (r) => {
  const b = baseRoute(r);
  if (!b.includes('/')) return [b];
  const parts = b.split('/').map(p => normRoute(p)).filter(p => p && p !== b);
  return [b, ...parts];
};
function localityToken(atco) {           // 0500H<LLLL>nnn -> "LLLL"
  const m = String(atco).match(/^[0-9]{4}[A-Z]([A-Z]{4})/);
  return m ? m[1] : null;
}
function placeToken(name) {               // "St Ives" -> "STIV", "Ramsey" -> "RAMS"
  const a = String(name).toUpperCase().replace(/[^A-Z]/g, '');
  return a.slice(0, 4) || null;
}
// Locality CODE -> settlement NAME(s). The HAND FILE is now the offline fallback
// only: `_gtfs/naptan.sqlite` carries LocalityName and ParentLocalityName for every
// stop in the DfT register, so where the register is on disk it answers this question
// from data instead of from a file somebody remembered to seed. A code with no entry
// on EITHER side is UNVERIFIABLE, never a mismatch — see naptan_localities.json's
// own comment, which still governs.
const LOCALITY_NAMES = (() => {
  try {
    const p = path.join(__dirname, 'naptan_localities.json');
    return JSON.parse(fs.readFileSync(p, 'utf8')).localities || {};
  } catch { return {}; }
})();
/*
 * THE REGISTER, AND WHY THE JOIN IS ON OUR OWN TOKEN AND NOT ON NPTG (OA-038).
 *
 * Two gazetteers were built on 2026-08-22 by concurrent sessions and neither knew
 * about the other: this file's hand-seeded `naptan_localities.json`, which had ONE
 * entry (CITY -> Cambridge), and `_gtfs/naptan.sqlite`, 127,658 stops from the DfT
 * register carrying a real locality name and parent for every one. The register is
 * strictly better and it independently settled the route 69 question by giving
 * Eynesbury a parent locality of St Neots. Left alone the two would have drifted.
 *
 * The join is NOT on `NptgLocalityCode`. That column holds the national code
 * (E0043711), and the code this file compares against is the four-letter mnemonic
 * `localityToken()` slices out of an ATCO code. Those are different code spaces and
 * a lookup on the wrong one returns nothing at all — measured, and the reason this
 * comment exists. So the map is keyed by running `localityToken()` over the
 * register's OWN ATCOCode column: whatever token our rule computes for a chain end,
 * the same rule computed the key. That makes the join exact by construction rather
 * than by agreeing with NPTG's semantics, which it does not always do — an ATCO
 * whose fifth character belongs to the mnemonic shifts the slice (1500 R AYLE ->
 * "AYLE" for Rayleigh), and a shifted token still matches itself.
 *
 * THE REGISTER IS GITIGNORED, SO CI NEVER HAS ONE. `_gtfs/*.sqlite` is 38 MB of
 * rebuildable data and is not in any repository, which means this whole path is
 * inert on a fresh clone and the hand file is what answers there. Two consequences
 * worth stating rather than discovering: a finding can legitimately appear in CI
 * and not on the laptop, and a test of this code CANNOT borrow the real register --
 * it has to build its own, which is what prove-s6-checks.js does through
 * VERIFY_NAPTAN. A check sited where its subject cannot exist proves nothing.
 *
 * Only about 7,200 of the 127,658 stops produce a token at all: the pattern is a
 * Cambridgeshire-style code and most areas (Buckinghamshire's 0400…) are numeric.
 * That is not a gap. A chain end whose ATCO yields no token is one `localityToken()`
 * already returns null for, so it was unverifiable before this change and still is.
 *
 * THIS CAN ONLY REMOVE FINDINGS, NEVER ADD ONE. nameMatchesLocality returns a
 * boolean and a false is what raises a finding, so a new source of TRUE is
 * one-directional. If the register is absent, unreadable, or built by a Node
 * without node:sqlite, the lookup yields nothing and the pre-2026-08-31 behaviour
 * stands — which is the safe direction to fail in.
 */
function findUp(startDir, ...rel) {
  let d = path.resolve(startDir);
  for (;;) {
    const cand = path.join(d, ...rel);
    if (fs.existsSync(cand)) return cand;
    const parent = path.dirname(d);
    if (parent === d) return null;
    d = parent;
  }
}
const REGISTER_NAMES = (() => {
  let map = null;                          // built once, on first use
  return (code) => {
    if (map === null) {
      map = new Map();
      try {
        // VERIFY_NAPTAN names the register explicitly; without it, walk up from the
        // run directory to `_gtfs/` the way boarding_index.py's find_up does.
        const db_path = process.env.VERIFY_NAPTAN || findUp(DIR, '_gtfs', 'naptan.sqlite');
        if (!db_path || !fs.existsSync(db_path)) return [];
        // node:sqlite is Node core but still flagged experimental, and its warning
        // would land in the middle of an S6 console summary. Silence that ONE
        // warning across the require, then hand emitWarning straight back.
        const emit = process.emitWarning;
        process.emitWarning = (w, ...rest) => {
          const s = typeof w === 'string' ? w : (w && w.message) || '';
          if (/SQLite is an experimental feature/.test(s)) return;
          return emit.call(process, w, ...rest);
        };
        let DatabaseSync;
        try { ({ DatabaseSync } = require('node:sqlite')); }
        finally { process.emitWarning = emit; }
        const db = new DatabaseSync(db_path, { readOnly: true });
        const rows = db.prepare(
          'select ATCOCode, LocalityName, ParentLocalityName from naptan'
        ).all();
        for (const r of rows) {
          const t = localityToken(r.ATCOCode);
          if (!t) continue;
          let set = map.get(t);
          if (!set) { set = new Set(); map.set(t, set); }
          if (r.LocalityName) set.add(r.LocalityName);
          if (r.ParentLocalityName) set.add(r.ParentLocalityName);
        }
        db.close();
      } catch { /* no register, or no node:sqlite -- fall back to the hand file */ }
    }
    const s = map.get(code);
    return s ? [...s] : [];
  };
})();
// Does settlement `name` denote locality code `code`? Prefix rule first (STNE~STNS,
// BUCK~BUCN), then the REGISTER, then the hand file for anything the register on
// this disk does not reach.
function nameMatchesLocality(name, code) {
  const pt = placeToken(name);
  if (!pt || !code) return false;
  if (code === pt || code.slice(0, 3) === pt.slice(0, 3)) return true;
  if (REGISTER_NAMES(code).some(n => placeToken(n) === pt)) return true;
  return (LOCALITY_NAMES[code] || []).some(n => placeToken(n) === pt);
}
// The operator and day normalisers, and their OA-156 history, live in redteam_agree.js,
// which redteam_source.js shares so the reuse rule and S6 read one rule (OA-575).
const { tokenize, opTokens, overlaps, normDays } = require('./redteam_agree');

function haversineKm(a, b) {
  const R = 6371, toR = Math.PI / 180;
  const dLat = (b[0] - a[0]) * toR, dLon = (b[1] - a[1]) * toR;
  const la1 = a[0] * toR, la2 = b[0] * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function bearing(a, b) {                   // degrees 0..360 from a to b
  const toR = Math.PI / 180;
  const dLon = (b[1] - a[1]) * toR;
  const la1 = a[0] * toR, la2 = b[0] * toR;
  const y = Math.sin(dLon) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function angleDiff(a, b) { let d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }

// ---------- derive the displayed-route set + anchor ----------

/* DISPLAYED MEANS ON THE SHEET, NOT PRESENT IN THE GEOMETRY (OA-004, 2026-08-29;
 * the narrowing that could not bite, and both halves of what does, OA-048 2026-09-19).
 * The derivation and its whole argument are displayed_routes.js; what stays here is the
 * call and the fact that `displayed` is the denominator of every coverage figure below.
 */
const { displayed } = displayedRoutes({ routes, intown: intownFile, norm: normRoute });   // the file: what is displayed does not change with the window

// anchor coordinate (for direction checks)
let anchorLL = null;
const anchorAtco = intownCfg.anchor || routes.anchor;
if (anchorAtco && ll[anchorAtco]) anchorLL = ll[anchorAtco];
if (!anchorLL) { // centroid of locality-prefix stops as a fallback
  const pre = intownCfg.prefix;
  const pts = Object.keys(ll).filter(a => pre ? a.startsWith(pre) : false).map(a => ll[a]);
  if (pts.length) anchorLL = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

// index full-chain helpers
function fullEntry(route) {
  const key = Object.keys(full || {}).find(k => normRoute(k) === normRoute(route));
  return key ? full[key] : null;
}
function fullDirections(fe) {              // array of {name,stops}
  if (!fe) return [];
  const dirs = [];
  if (fe.directions) for (const k of Object.keys(fe.directions)) dirs.push(fe.directions[k]);
  if (fe.canonical) for (const d of fe.canonical) dirs.push(d);
  return dirs.filter(d => d && Array.isArray(d.stops) && d.stops.length);
}
function fullAllStops(fe) {
  if (!fe) return [];
  if (Array.isArray(fe.all)) return fe.all;
  const s = new Set();
  for (const d of fullDirections(fe)) for (const a of d.stops) s.add(a);
  return [...s];
}

const CIRCULAR = new Set((intownCfg.circular || []).map(normRoute));

/*
 * NOT SHOWN ON THIS MAP -- a DECLARATION, not an inference (OA-049).
 *
 * A service can be real, correct and deliberately undrawn. The two St Neots place
 * sheets carry routes 112 and 193 as Services-panel rows with no line, because the
 * Ivel Sprinter is a Bedfordshire community service outside the BODS region we pull
 * -- there is no chain to draw and there never will be from this data. The sheets
 * already say so in words: services_panel.js appends "not shown on this map" to the
 * row, and routes.json has carried `notShownNote` / `notShownNoteShort` to change
 * those words since that convention landed.
 *
 * S6 could not tell that from a route whose geometry has genuinely gone missing, so
 * it called both HARD `no-full-chain`. On current data that one category was the
 * ENTIRE distance between two BLOCKED places and two clean ones -- 2 hard apiece and
 * nothing else -- which is the shape of a check that has stopped being believed.
 *
 * `routes.json notShown[]` is the missing declaration, and it is deliberately a
 * declaration rather than a smarter check. Inferring it -- "no chain and no palette
 * entry, so it must be on purpose" -- would make a genuinely broken route
 * indistinguishable from an intended one, which is the fault this check exists to
 * catch. Someone has to write the route down.
 *
 * A declaration that can only ever quieten a finding is a mute button, so this one
 * is checked in both directions (see S-1b below): declaring a route not shown when
 * the sheet DOES draw it is itself HARD, and declaring one the sheet does not carry
 * at all is a stale entry and is reported.
 */
const NOT_SHOWN = new Set((routes.notShown || []).map(normRoute));

/*
 * A ROUTE THE TOWN HAS ALREADY RULED OFF -- the same argument as `notShown[]` above,
 * one file to the left (OA-259, 2026-09-06). That key is about a route the sheet
 * CARRIES with no line; this is about one the sheet does not carry and somebody
 * decided it should not. `verified-services.json` has four ways to say it and S6 read
 * one, only in the `servesTown:false` direction -- so written truthfully the entry was
 * invisible and the route came back a `missing-service` inclusion candidate every run.
 * Huntingdon's red team named the same seven routes on both its runs at 89k-137k tokens
 * an answer. No new key: the towns had written it, four ways, and the READER was
 * missing. Why four, and the parity harness that holds the JS and Python halves
 * together: assets/known_off.js. Full argument: references/s6-verify.md.
 */
const KNOWN_OFF = new Map();
const KNOWN_OFF_SKIPPED = [];
{
  const k = knownOff(verified);
  for (const [route, rec] of k.found) KNOWN_OFF.set(normRoute(route), { ...rec, route });
  KNOWN_OFF_SKIPPED.push(...k.skipped);
}

/*
 * THE RED TEAM WAS CHECKED AND IS WRONG -- a DECLARATION, not an inference.
 *
 * The blind red team is the most valuable input this stage has and it is not an
 * oracle. Its answer comes from public web sources, so it cannot see a BODS
 * calendar that started yesterday, and it reasons about a town by its name
 * rather than by NaPTAN's locality tree. Both of those produced the same false
 * HARD twice on St Neots route 69: the red team called the "Eynesbury Tesco"
 * stop a data-extraction artefact, when NaPTAN gives 0500HEYNE001
 * ParentLocalityName "St Neots" and BODS carries the service from 20 Aug 2026,
 * a calendar that opened the day before that red team ran. Peter adjudicated it
 * on 2026-08-22 and wrote the evidence down -- and S6 went on reporting it HARD,
 * because there was nowhere to put the answer.
 *
 * A finding that is known-wrong and cannot be recorded is the most dangerous
 * kind of red: it is re-litigated every run, it blocks delivery on a settled
 * question, and the pressure it creates is to waive the town or mute the check.
 * That is how a real finding eventually stops being read.
 *
 * `routes.json redteamRejected[]` is where the answer goes. Same discipline as
 * `notShown[]` above -- a declaration rather than a smarter check, because
 * inferring it would make a genuine defect indistinguishable from an adjudicated
 * one -- and the same refusal to be a mute button:
 *
 *   - it NEVER goes silent. Honouring an entry still emits a SOFT naming the
 *     date, the decider and the evidence, so every report carries the
 *     adjudication instead of hiding it.
 *   - an entry missing `decidedOn`, `decidedBy` or `why` silences NOTHING. The
 *     HARD fires as it always did and the malformed entry is reported beside it
 *     (S-1c). An undated, unexplained rejection is precisely the mute button
 *     this exists to avoid being.
 *   - `recheckBy` is optional and, once past, the entry STOPS silencing and the
 *     HARD returns naming the expiry -- the rule scripts/s6-waivers.json applies
 *     to a deferral, for the same reason.
 *   - it is checked in the other direction (R-1b): a rejection for a route our
 *     own drawn data no longer places in the town is HARD, because the red team
 *     may have become right and the entry would be silencing it; a rejection
 *     this red team does not contradict, or one for a route the sheet does not
 *     carry, is a stale leftover and is reported.
 * Since OA-654 an entry is keyed by route and `claim` (serves-town by default, or
 * terminus); redteam_rejected.js holds the rules and says why.
 */
const TODAY_ISO = new Date().toISOString().slice(0, 10);
const { byKey: REDTEAM_REJECTED, bad: REDTEAM_REJECTED_BAD } = readRejections(routes.redteamRejected);
const REDTEAM_REJECTION_USED = new Set();   // claimKeys this run's red team did contradict
/** The live rejection of this claim about a route, or null. An `expired` one does not silence. */
const rejectionFor = (r, claim = 'serves-town') => rejectionOf(REDTEAM_REJECTED, r, claim, TODAY_ISO);
/** A terminus finding, or what the S3's rejection of exactly this claim makes it (OA-654). */
function terminusFinding(sev, r, rtTermini, msg, evidence) {
  const t = terminusVerdict(REDTEAM_REJECTED, r, rtTermini, msg, TODAY_ISO);
  if (t) REDTEAM_REJECTION_USED.add(t.key);
  add(t ? (t.severity || sev) : sev, t ? t.category : 'terminus', t ? t.text : msg, t ? { ...evidence, rejection: t.rejection } : evidence, r, 'redteam');
}

// =====================================================================
// SANITY CHECKS (no red-team needed)
// =====================================================================

// S-1: every displayed route has full-chain data -- unless the config declares it undrawn
for (const r of displayed) {
  const fe = fullEntry(r);
  const dirs = fullDirections(fe);
  if (fe && dirs.length) continue;
  if (NOT_SHOWN.has(normRoute(r))) {
    add('soft', 'declared-not-shown',
      `Route ${r} has no full-chain data, and routes.json declares it — it is a panel row carried on purpose with no line on the map, not missing geometry. The sheet says so too ("not shown on this map").`,
      { route: r, hasEntry: !!fe, directions: dirs.length, declared: true }, r);
    continue;
  }
  add('hard', 'no-full-chain',
    `Displayed route ${r} has no full-chain data in routes_full_atco.json.`,
    { route: r, hasEntry: !!fe, directions: dirs.length }, r);
}

/*
 * S-1b: the declaration checked the other way, so it cannot be used as a mute button.
 *
 * Two ways a `notShown` entry can be wrong, and neither is quiet:
 *   - the sheet DRAWS the route. Then the declaration is false, the row's own
 *     subtitle will not say "not shown", and whatever the entry was written to
 *     silence is still there unexamined. HARD.
 *   - the sheet does not carry the route at all -- no palette entry, no panel row.
 *     Then it is a leftover from a config the sheet has moved past, and the next
 *     reader will trust it. Reported SOFT rather than HARD: it hides nothing, it
 *     just is not true any more.
 */
for (const d of NOT_SHOWN) {
  const drawn = lineDrawnStops(d);
  if (drawn.length >= 2) {
    add('hard', 'declared-not-shown',
      `routes.json declares route ${d} is not shown on this map, but the drawn set gives it ${drawn.length} stops — the sheet draws it. Either the declaration is stale, or it is silencing a finding about a route that is on the sheet.`,
      { route: d, drawnStops: drawn.length }, d);
  } else if (!displayed.has(normRoute(d))) {
    add('soft', 'declared-not-shown',
      `routes.json declares route ${d} is not shown on this map, but the sheet does not carry it at all — no palette entry and no panel row. The entry is stale.`,
      { route: d, drawnStops: drawn.length, inDisplayed: false }, d);
  }
}

/*
 * S-1d: the same both-directions guard, and the half that needs no red team. ONE arm,
 * not two: `notShown[]`'s stale arm is meaningful because a declared route the sheet
 * does not carry is a leftover, whereas here that IS the declaration's point and the
 * arm would fire on all 18 of High Wycombe's entries every run. What remains is the
 * abuse case -- a route declared off that the sheet DRAWS, settled by the drawn set
 * alone.
 */
for (const [norm, rec] of KNOWN_OFF) {
  const drawn = lineDrawnStops(norm);
  if (drawn.length >= 2) {
    add('hard', 'known-off',
      `${rec.field} declares route ${rec.route} is deliberately not carried (${rec.reason || 'no reason recorded'}), but the drawn set gives it ${drawn.length} stops — the sheet draws it. Either the declaration is stale, or it is silencing a finding about a route that is on the sheet.`,
      { route: rec.route, field: rec.field, reason: rec.reason || null, drawnStops: drawn.length }, rec.route);
  }
}

/* S-1e: an entry naming a CLASS rather than a route -- Beaconsfield's
 * `{group: "Dedicated school services"}`. Nothing can match a route against it, so it
 * is reported rather than letting a whole fleet look adjudicated. */
for (const s of KNOWN_OFF_SKIPPED) {
  add('soft', 'known-off',
    `${s.field} carries an entry with no \`route\`${s.entry.group ? ` (group: "${s.entry.group}")` : ''} — it names a class of services rather than one route, so nothing can match a red-team finding against it. Every service it means is still an inclusion candidate as far as this report is concerned.`,
    { field: s.field, entry: s.entry });
}

/*
 * S-1c: a rejection that cannot be honoured. It silences nothing — the HARD it
 * was written for fires as it always did — but it is reported, because an entry
 * sitting in routes.json looking like an adjudication is worse than no entry.
 */
for (const bad of REDTEAM_REJECTED_BAD) {
  add('soft', 'redteam-rejected',
    bad.unknownClaim
      ? `routes.json has a redteamRejected entry for route ${bad.route} rejecting a "${bad.claim}" claim, which S6 does not know (serves-town or terminus) — it silences nothing.`
      : `routes.json has a redteamRejected entry for route ${bad.route} missing ${bad.missing.join(', ')} — it silences nothing. A rejection needs a date, a decider and a reason${bad.claim === 'terminus' ? ', and a terminus rejection the termini it rejects' : ''}, or it is a mute button with a respectable name.`,
    { route: bad.route, claim: bad.claim, missing: bad.missing, unknownClaim: !!bad.unknownClaim }, bad.route);
}

// S-2: every drawn ATCO has a coordinate (orphan stop check) -- from the file the generator is handed
for (const r of Object.keys(intownFile || {})) {
  for (const a of intownFile[r]) {
    if (!ll[a]) {
      add('hard', 'orphan-stop',
        `Drawn stop ${a} (route ${r}) has no coordinate in atco2ll.json.`,
        { route: r, atco: a, name: names[a] || null }, r);
    }
  }
}

// S-3: stop counts plausible -- "too many" from the frame, "nothing to draw" from the file (frame_window.js)
for (const r of displayed) {
  const seq = intownByNorm(r);
  const fileSeq = FRAME ? byNormIn(intownFile, r) : seq;
  const fe = fullEntry(r);
  const fullN = fe ? fullAllStops(fe).length : 0;
  const inN = seq ? seq.length : 0;
  const where = FRAME ? ` within the ${FRAME.coreRadiusKm} km frame` : '';
  // A route declared not shown has nothing to draw by declaration: the panel row says
  // "not shown on this map" and S-1b HARDs the declaration if the sheet draws it after
  // all. Crays Hill's 94 and B5 (buses-data plan, fourth sample, 30 Nov 2026) were
  // refused here though both rows said so, the treatment Kingsdon's 376 passed with.
  if (fileSeq && fileSeq.length === 0 && NOT_SHOWN.has(normRoute(r))) {
    add('soft', 'declared-not-shown', `Route ${r} has 0 drawn stops, and routes.json declares it not shown on this map — the panel row says so.`, { route: r, declared: true }, r);
  } else if (fileSeq && fileSeq.length === 0) {
    add('hard', 'count', `Displayed route ${r} has 0 drawn stops (nothing to draw).`, { route: r }, r);
  } else if (inN > 80) {
    add('hard', 'count', `Displayed route ${r} has an implausible drawn-stop count (${inN}${where}).`, { route: r, inTown: inN, frameKm: FRAME ? FRAME.coreRadiusKm : null }, r);
  } else if (inN >= 45) {
    add('soft', 'count', `Route ${r} has a high drawn-stop count (${inN}${where}) — sanity-check it isn't accidentally drawing the full chain.`, { route: r, inTown: inN, frameKm: FRAME ? FRAME.coreRadiusKm : null }, r);
  }
  if (fe && fullN < 2) {
    add('hard', 'count', `Route ${r} full chain has < 2 stops (${fullN}); cannot be a real route.`, { route: r, full: fullN }, r);
  }
}
function byNormIn(win, r) { const k = Object.keys(win || {}).find(k2 => normRoute(k2) === normRoute(r)); return k ? win[k] : null; }
function intownByNorm(r) { return byNormIn(intown, r); }
// the drawn stops of a route that really gets a LINE: a skipRoutes entry gets none
function lineDrawnStops(r) { return SKIPPED.some(x => normRoute(x) === normRoute(r)) ? [] : (intownByNorm(r) || []); }

// Locality tokens at both ends of every direction of a route's full chain.
// Chain ends OUTSIDE the NaPTAN "0500H<LLLL>nnn" locality-coded style yield no token
// (a cross-border town has them: St Neots' 905 ends at Bedford Bus Station 020035035).
// Count those as UNVERIFIABLE rather than as a mismatch, or an entirely correct route
// gets a false HARD just for leaving the county.
// The town's own locality token, from the in-town ATCO prefix ("0500FWISH" -> "WISH").
const TOWN_TOKEN = localityToken(intownCfg.prefix || routes.atcoPrefix || '');
// Does every end of every direction of this chain sit in the town's own locality?
// Compared on three characters, the same rule nameMatchesLocality uses, so a
// neighbouring sub-locality counts as still-in-town: Wisbech is WISH and Wisbech
// St Mary is WISM. A chain like that has not left town and so cannot be evidence
// about a terminus beyond it. No town token => cannot tell => false, never suppress.
function chainNeverLeavesTown(fe) {
  if (!TOWN_TOKEN) return false;
  const { endTokens, untokenisedEnds } = chainEnds(fe);
  if (untokenisedEnds || !endTokens.size) return false;
  return [...endTokens].every(t => t.slice(0, 3) === TOWN_TOKEN.slice(0, 3));
}

function chainEnds(fe) {
  const endTokens = new Set(); let untokenisedEnds = 0;
  for (const d of fullDirections(fe)) {
    for (const a of [d.stops[0], d.stops[d.stops.length - 1]]) {
      const t = localityToken(a);
      if (t) endTokens.add(t); else untokenisedEnds++;
    }
  }
  endTokens.delete(null);
  return { endTokens, untokenisedEnds };
}

// S-4: routes_full termini align with S1 declared termini.
// Indexed on the SERVICE's own key, so a town with two same-numbered routes gets
// each checked against its own chain rather than one of them checked twice.
const vsByRoute = {};
for (const s of (verified.services || [])) vsByRoute[ourKey(s)] = s;
// The assertion the 2026-08-27 fix did not carry. `ourKey` is the RIGHT key today,
// but nothing here would notice if a future map's `key` field were absent or
// duplicated -- the index would quietly shrink again and every route would still
// appear exactly once. Measured 2026-08-28: `key` is present on 4 of 8 towns and
// 0 of 12 places, so the fallback to `route` is the live path on most of the estate.
// One line, and it is the only thing that tells "indexed" from "deduplicated".
assertNoCollision(vsByRoute, (verified.services || []), 'verify_report verified-services');
/* COVERAGE IS COUNTED, NOT ASSUMED — the same contract S-5 adopted on 2026-08-29
 * (OA-048), applied to the terminus check on 2026-08-29 (OA-156) once the same
 * measurement was made of it. Every displayed route lands in exactly one of
 * three buckets and `summary.terminusCoverage.accountsForAll` asserts
 * checked + unavailable + skipped == displayed.
 *
 * WHAT THE MEASUREMENT FOUND, and it is not what OA-156 expected. 217 of the
 * estate's 280 terminus findings were routes where the chain offered NO
 * locality-coded end at all, so nothing was compared — and 41 of those are on
 * TOWNS, not places: High Wycombe printed 34 such rows and Beaconsfield 7,
 * because Buckinghamshire's ATCO codes are not in the 0500H<LLLL>nnn style this
 * check reads. The terminus check has therefore never once run on either town,
 * and it said so 34 times rather than once. One row per route, in the language
 * of a comparison, is how a check that cannot run reads as a check that looked.
 *
 * So an unavailable route no longer prints its own row. It joins a bucket, and
 * ONE grouped `terminus-unavailable` finding names them all with the reason —
 * exactly the shape `direction-unavailable` already uses. A REAL mismatch, on a
 * route where the comparison could and did run, still prints per route and
 * still goes HARD. */
const termChecked = [];
const termUnavailable = [];
const termSkipped = [];
for (const r of displayed) {
  const vs = vsByRoute[r];
  const fe = fullEntry(r);
  if (!vs || !fe || !Array.isArray(vs.termini) || vs.termini.length === 0) {
    termSkipped.push({ route: r, reason: !fe ? 'no-full-chain' : (!vs ? 'not-in-verified-set' : 'no-declared-termini') });
    continue;
  }
  const { endTokens, untokenisedEnds } = chainEnds(fe);
  /*
   * NOTHING TO COMPARE AGAINST. Not one end of one direction of this chain
   * carries a NaPTAN locality code, so the check has no right-hand side. Both
   * former wordings for this case were misleading in the same direction: the
   * cross-border arm said "could not verify either declared terminus - N chain
   * end(s) are not NaPTAN locality-coded ... Confirm by hand", once per route,
   * and the default arm said "neither declared terminus appears at the ends of
   * its full chain (chain ends: )" as a HARD, which states a disagreement about
   * an empty list. Unavailable is the true thing to say, and it is one fact
   * about the build, not N facts about N routes.
   */
  if (endTokens.size === 0) {
    termUnavailable.push({ route: r, reason: 'no-chain-end-locality-tokens', untokenisedEnds, termini: vs.termini });
    continue;
  }
  const results = vs.termini.map(t => {
    const pt = placeToken(t);
    const matched = [...endTokens].some(et => nameMatchesLocality(t, et));
    return { terminus: t, token: pt, matched: !!matched };
  });
  const nMatched = results.filter(x => x.matched).length;
  // A PLACE has no hand-verified terminus list. Its termini come from routes.json's
  // curated destinations[] where those exist, and otherwise from raw BODS headsigns —
  // and a headsign ("Market Square", "Tesco") is not a settlement, so it can never match
  // a locality code. Scoring that as HARD made every route of every place fail and left
  // a place's hard count unreadable (10 of St Neots Town Centre's 13, 2026-08-21).
  // Say plainly that the check is unavailable rather than inventing a pass for it: the
  // independent terminus signal for a place is the red-team comparison further down.
  if (nMatched === 0 && vs.terminiSource) {
    termUnavailable.push({ route: r, reason: vs.terminiSource === 'gtfs-headsign' ? 'place-termini-are-headsigns' : 'place-termini-are-destinations',
      terminiSource: vs.terminiSource, termini: vs.termini, chainEndTokens: [...endTokens] });
    continue;
  }
  if (nMatched === 0 && chainNeverLeavesTown(fe)) {
    /*
     * A TRUNCATED chain: both ends of every direction sit inside the town, while the
     * declared termini are settlements beyond it. Wisbech's `excel` was the worked
     * example — 15 local stops against declared termini of Peterborough and Norwich —
     * until 2026-08-31, when that chain turned out to be truncated by the DATE its
     * bustimes pull ran on rather than by anything about the route, and re-pulling it
     * gave 95 stops running the full Peterborough–Norwich length. The shape below is
     * still real and still worth suppressing; it just no longer has a live example in
     * this estate, and prove-s6-checks.js now BUILDS one rather than borrowing it.
     * "Neither declared terminus appears at the ends of its full chain"
     * is then perfectly true and says nothing about the sheet, which draws the route
     * correctly as two external spokes. The chain never left town, so it cannot
     * confirm OR contradict a terminus beyond it -- the check did not run.
     */
    termUnavailable.push({ route: r, reason: 'chain-truncated-to-local-stops', termini: vs.termini,
      chainEndTokens: [...endTokens], truncatedChain: true,
      hasExternalEntry: (routes.external || []).some(e => normRoute(e.route) === r) });
    continue;
  }
  /* Past here the comparison RAN: at least one chain end carried a locality code
   * and was matched against the declared termini. Whatever it says now is a
   * statement about this route, not about the instrument. */
  termChecked.push(r);
  if (nMatched === 0 && untokenisedEnds) {
    add('soft', 'terminus',
      `Route ${r}: neither declared terminus (${vs.termini.join(', ')}) matches the ${endTokens.size} locality-coded chain end(s) present (${[...endTokens].join(', ')}), and a further ${untokenisedEnds} end(s) carry no NaPTAN locality code, so the comparison is only partial. Confirm by hand.`,
      { route: r, termini: vs.termini, chainEndTokens: [...endTokens], untokenisedEnds, results }, r);
  } else if (nMatched === 0) {
    /*
     * An UNCURATED S1 fails this check by construction, so under the override that
     * let the run happen at all, do not dress the artefact up as a HARD. The
     * declared "termini" are GTFS headsigns -- stop names like "Bus Station" or
     * "New Road" -- and a stop name can never match a locality code however right
     * the sheet is. Ramsey scored 12 terminus HARDs this way on 2026-08-26 on a
     * sheet that was correct throughout. The default path refuses to run at all,
     * so nothing bad gets a PASS out of this; the override exists to let someone
     * see the other checks, and this keeps their count readable.
     */
    add(UNCURATED ? 'soft' : 'hard', 'terminus',
      UNCURATED
        ? `Route ${r}: terminus not checkable - this town's S1 is an unreviewed draft, so its declared termini (${vs.termini.join(', ')}) are GTFS stop names rather than settlements and can never match a chain-end locality (chain ends: ${[...endTokens].join(', ')}). An artefact of the draft, not a statement about the sheet. Do the S1 pass.`
        : `Route ${r}: neither declared terminus (${vs.termini.join(', ')}) appears at the ends of its full chain (chain ends: ${[...endTokens].join(', ')}).`,
      { route: r, termini: vs.termini, chainEndTokens: [...endTokens], uncuratedS1: !!UNCURATED, results }, r);
  } else if (nMatched < vs.termini.length) {
    add('soft', 'terminus',
      `Route ${r}: terminus name(s) not all confirmed at the chain ends — ${results.filter(x => !x.matched).map(x => x.terminus).join(', ')} (likely naming, chain ends: ${[...endTokens].join(', ')}).`,
      { route: r, termini: vs.termini, chainEndTokens: [...endTokens], results }, r);
  }
}

/* ONE finding for every route the terminus check could not run on, in the shape
 * `direction-unavailable` established. `allBlind` is the field that separates a
 * sheet whose terminus sanity has never been tested from one where a single
 * route was awkward — until 2026-08-29 both produced N identical-looking rows
 * and no reader could tell N-of-N from N-of-many. */
if (termUnavailable.length) {
  const REASON_TEXT = {
    'no-chain-end-locality-tokens': 'no end of any direction of the drawn chain carries a NaPTAN locality code, so there is nothing to compare a terminus against (normal wherever the local ATCO codes are not in the 0500H<LLLL>nnn style — every route of High Wycombe and Beaconsfield is here)',
    'place-termini-are-headsigns': 'our "termini" are raw BODS headsigns rather than settlements, and routes.json names no destinations[] entry for these routes',
    'place-termini-are-destinations': 'our "termini" are place destinations — a landmark a rider can reach, which is what a place map is for, not the settlement the route terminates in',
    'chain-truncated-to-local-stops': 'the chain in routes_full_atco.json never leaves the town, so it can neither confirm nor contradict a terminus beyond it (these routes are drawn from external[], which is where the real destination is asserted)',
  };
  const byReason = {};
  for (const u of termUnavailable) (byReason[u.reason] = byReason[u.reason] || []).push(u.route);
  const bits = Object.entries(byReason).map(([k, rs]) => `${rs.join(', ')} — ${REASON_TEXT[k] || k}`);
  const allBlind = termChecked.length === 0;
  add('soft', 'terminus-unavailable',
    (allBlind
      ? `Terminus not checkable on ANY of the ${displayed.size} displayed route${displayed.size === 1 ? '' : 's'} — this sheet has no terminus check at all, not a partial one: ${bits.join('; ')}.`
      : `Terminus not checkable on ${termUnavailable.length} of ${displayed.size} displayed route${displayed.size === 1 ? '' : 's'} (checked on ${termChecked.length}: ${termChecked.join(', ')}): ${bits.join('; ')}.`)
    + ` Nothing was compared on these routes, so this is a limit of the check rather than evidence about the sheet — read the termini on _latest/internal.jpg instead.`,
    { routes: termUnavailable, checkedRoutes: termChecked, skipped: termSkipped, displayedRoutes: displayed.size, allBlind }, null);
}

// S-4b (buses-data OA-631): every spoke stop and Services-panel "via" place lies on the route's own chain; the rule is via_on_chain.js.
const via = viaOnChain({ routes, displayed, norm: normRoute, chainOf: r => fullAllStops(fullEntry(r)),
  register: openRegister(process.env.VERIFY_NAPTAN || findUp(DIR, '_gtfs', 'naptan.sqlite')) });
for (const o of via.offChain) add(via.severity, 'via-off-chain', `Route ${o.route}: the sheet sends it through ${o.name} (${o.where}), a NaPTAN locality on none of its own chain's stops (${o.chainLocalities.join(', ')}).`, o, o.route);
if (via.notRun || via.unverifiable.length) add('soft', 'via-unverifiable', via.notRun ? `Via places not checked: ${via.notRun}.` : `Via places not checkable (${via.checked} checked): ${via.unverifiable.map(u => `${u.route} ${u.name} — ${u.why}`).join('; ')}.`, { notRun: via.notRun, unverifiable: via.unverifiable, checked: via.checked }, null);

/* S-5: direction sanity — the drawn edge stop heads toward the terminus.
 *
 * COVERAGE IS COUNTED, NOT ASSUMED (OA-048, measured 2026-08-29). Every route
 * that this check skips lands in `dirUnavailable` and is reported — but as ONE
 * soft finding per town, so a town where the check runs on six routes of seven
 * and a town where it runs on NONE score identically in every count anybody
 * reads. Measured across the eight towns on 2026-08-29 the check was
 * unavailable on 55 of 95 displayed routes — 57% — and on March it was
 * unavailable on 7 of 7, a whole town whose direction sanity has never once
 * been tested. It has produced zero HARDs and five SOFTs in its life.
 *
 * That is the "a metric shaped for one artefact" shape, so the fraction now goes
 * into summary.directionCoverage and onto the console, where the next reader
 * gets the number without re-deriving it. The count below is the only thing that
 * knows it; `findings.length` cannot express a check that did not run. */
const dirUnavailable = [];
const dirChecked = [];
/* Routes the loop never even considers. They were silent until 2026-08-29, and
 * the silence made the check's own account of itself too flattering: High
 * Wycombe reported "not checkable on 26 of 34", which reads as 8 checked, and
 * the true figure was 0 of 34. Eight routes left through these two `continue`s
 * and were counted nowhere. A circular route genuinely has no direction to
 * check and is not a gap; a route with no chain is. Both are recorded, so
 * checked + unavailable + skipped == displayed and the coverage figure below
 * is an arithmetic identity rather than a claim. */
const dirSkipped = [];
/*
 * DOES THE CHAIN CONTINUE BEYOND WHAT WE DRAW? (OA-048, 2026-08-29.)
 *
 * A route the direction check declines is one of two quite different things,
 * and until now the report could not tell them apart. Either the full chain in
 * routes_full_atco.json runs on past the last stop this sheet draws — in which
 * case the data to reason about the exit EXISTS and only the instrument is
 * missing — or the drawn window already reaches both ends of the chain, and no
 * instrument whatever could say which way the route leaves, because there is
 * nothing beyond it.
 *
 * Measured over the eight towns on 2026-08-29: of the 55 routes the check
 * declines, 44 have a continuation and 11 do not. That is the denominator any
 * future attempt at this check has to be designed against, and it is recorded
 * here rather than re-derived, because it costs one pass over data already
 * loaded and it cannot be wrong: it asserts nothing about geometry, only about
 * whether a chain has stops past the ones we drew.
 *
 * IT DELIBERATELY DOES NOT RAISE A FINDING. Two instruments for using that
 * continuation were built and measured on 2026-08-29 and BOTH produce large
 * angles on sheets that are correct — the counter-examples are named in OA-048.
 * Recording the count is the honest half; a check would have been red on day
 * one, and a gate that is red on day one gets muted.
 */
function chainContinuesBeyondDrawn(fe, seq) {
  const drawn = new Set(seq || []);
  for (const d of fullDirections(fe)) {
    const last = d.stops.length - 1;
    let lastDrawn = -1;
    for (let i = 0; i <= last; i++) if (drawn.has(d.stops[i])) lastDrawn = i;
    if (lastDrawn >= 0 && lastDrawn < last) return true;
  }
  return false;
}
if (anchorLL) {
  for (const r of displayed) {
    if (CIRCULAR.has(r)) { dirSkipped.push({ route: r, reason: 'circular' }); continue; }
    const seq = intownByNorm(r);
    const fe = fullEntry(r);
    if (!seq || seq.length < 2 || !fe) {
      dirSkipped.push({ route: r, reason: !fe ? 'no-full-chain' : 'fewer-than-two-drawn-stops', drawnStops: seq ? seq.length : 0 });
      continue;
    }
    // Edge stop = the route's OUT-OF-TOWN continuation, i.e. a derive_intown BUFFER stop
    // (outside the town prefix / extraCore), not merely the farthest drawn stop. In an
    // elongated town the farthest drawn stop can be a core stop on the opposite side from
    // the exit: St Neots' 66 exits north via Little Paxton toward Huntingdon but its
    // farthest drawn stop is Eaton Socon, 2.35 km to the SOUTH-WEST — which read as
    // "drawn the wrong way" (175° out) when the map was entirely correct.
    const corePrefix = intownCfg.prefix || null;
    const extraCore = new Set(intownCfg.extraCore || []);
    const isCore = FRAME ? FRAME.isCore : (a => (corePrefix && a.startsWith(corePrefix)) || extraCore.has(a));
    const edgeCands = corePrefix || FRAME ? seq.filter(a => !isCore(a)) : [];
    /*
     * THE CHECK NEEDS AT LEAST TWO BUFFER STOPS TO ASSERT ANYTHING (added 2026-08-27).
     *
     * The comment above explains at length why the farthest DRAWN stop is the wrong
     * choice. The line that used to stand here -- `edgeCands.length ? edgeCands : seq`
     * -- then fell straight back to that rejected behaviour whenever a route had NO
     * buffer stop, comparing an in-town stop's bearing against the terminus, which
     * asserts nothing at all. With exactly ONE buffer stop the selector has no choice
     * and returns it whichever way it points.
     *
     * On 2026-08-26 all four direction HARDs across seven towns (Huntingdon T1,
     * March 32, Ramsey 32, Ramsey X31) came from routes below this threshold, and
     * every one was wrong: Ramsey's 32 and X31 were called "drawn the wrong way" on
     * the strength of a single Bury stop 207 degrees south, on a sheet that correctly
     * draws both leaving north-east under "to March" and "to Peterborough". The only
     * two findings from routes where the selector had a genuine choice (St Ives 301
     * and 5A) were SOFT, and both were real.
     *
     * So say the check is unavailable, which is true, rather than manufacturing a
     * HARD. A route with two or more buffer stops still goes HARD exactly as before.
     */
    if (edgeCands.length < 2) {
      // ONE finding per town, not one per route. Wisbech draws no buffer stop on
      // seven of its eleven routes, and seven identical rows is the same "large
      // SOFT count" noise this fix exists to remove.
      dirUnavailable.push({ route: r, bufferStops: edgeCands.length, drawnStops: seq.length,
        chainContinues: chainContinuesBeyondDrawn(fe, seq) });
      continue;
    }
    let edge = null, edgeD = -1;
    for (const a of edgeCands) { if (!ll[a]) continue; const d = haversineKm(anchorLL, ll[a]); if (d > edgeD) { edgeD = d; edge = a; } }
    // A route can have TWO out-of-town ends (St Neots' 905: Cambridge east, Bedford
    // west; a two-arm route likewise). Comparing the drawn edge stop against only the
    // single farthest chain stop flagged 905 as "drawn the wrong way" when its edge stop
    // was correctly heading for the OTHER terminus. Compare against every chain end and
    // keep the closest match — a genuinely reversed route still misses them all.
    const termCands = [];
    for (const d of fullDirections(fe)) {
      for (const a of [d.stops[0], d.stops[d.stops.length - 1]]) {
        if (ll[a] && haversineKm(anchorLL, ll[a]) > 0.5) termCands.push(a);
      }
    }
    let term = null, termD = -1;
    for (const a of fullAllStops(fe)) { if (!ll[a]) continue; const d = haversineKm(anchorLL, ll[a]); if (d > termD) { termD = d; term = a; } }
    if (term && !termCands.includes(term)) termCands.push(term);
    if (!edge || !termCands.length || edgeD < 0.2) {
      // Still a route the check said nothing about, so it is still uncovered.
      // Counting only the two-buffer-stop refusal above would have flattered the
      // coverage figure with the very routes it is meant to expose.
      dirUnavailable.push({ route: r, bufferStops: edgeCands.length, drawnStops: seq.length, reason: 'no-meaningful-buffer',
        chainContinues: chainContinuesBeyondDrawn(fe, seq) });
      continue;
    }
    dirChecked.push(r);
    const bEdge = bearing(anchorLL, ll[edge]);
    let bTerm = null, diff = Infinity;
    for (const a of termCands) {
      const b = bearing(anchorLL, ll[a]), dd = angleDiff(bEdge, b);
      if (dd < diff) { diff = dd; bTerm = b; term = a; }
    }
    // A route that leaves one way and then TURNS is not reversed (OA-416): a terminus
    // disagreement is HARD only if the chain's own next stops disagree too.
    const cont = diff > 90 ? continuationBearing(fullDirections(fe), edge, new Set(seq), bEdge,
      { ll, anchorLL, haversineKm, bearing, angleDiff }) : null;
    const contDiff = cont ? angleDiff(bEdge, cont.bearing) : null;
    const contEv = cont ? { continuation: cont.stops, continuationNames: cont.stops.map(a => names[a] || null),
      continuationBearing: +cont.bearing.toFixed(1), continuationApart: +contDiff.toFixed(1) } : {};
    if (diff > 90 && cont && contDiff <= 90) {
      add('soft', 'direction',
        `Route ${r} leaves town on bearing ${bEdge.toFixed(0)}° and its terminus lies at ${bTerm.toFixed(0)}° (${diff.toFixed(0)}° apart), but the chain's own next stops past the edge (${cont.stops.map(a => names[a] || a).join(', ')}) lie at ${cont.bearing.toFixed(0)}°, ${contDiff.toFixed(0)}° from it: the route turns after leaving town, so this is not a reversal — glance at the drawn arm.`,
        { route: r, edge, edgeName: names[edge] || null, edgeBearing: +bEdge.toFixed(1), terminus: term, terminusName: names[term] || null, terminusBearing: +bTerm.toFixed(1), angleApart: +diff.toFixed(1), turns: true, ...contEv }, r);
    } else if (diff > 90) {
      add('hard', 'direction',
        `Route ${r} appears drawn the wrong way: its edge stop leaves town on bearing ${bEdge.toFixed(0)}° but the terminus lies at ${bTerm.toFixed(0)}° (${diff.toFixed(0)}° apart)`
        + (cont ? `, and the chain's own next stops past the edge lie at ${cont.bearing.toFixed(0)}° (${contDiff.toFixed(0)}° apart).` : ', and the chain has no stops beyond the edge to say otherwise.'),
        { route: r, edge, edgeName: names[edge] || null, edgeBearing: +bEdge.toFixed(1), terminus: term, terminusName: names[term] || null, terminusBearing: +bTerm.toFixed(1), angleApart: +diff.toFixed(1), ...contEv }, r);
    } else if (diff > 55) {
      add('soft', 'direction',
        `Route ${r}: edge stop bearing (${bEdge.toFixed(0)}°) is somewhat off the terminus bearing (${bTerm.toFixed(0)}°, ${diff.toFixed(0)}° apart) — check the drawn arm.`,
        { route: r, edge, edgeBearing: +bEdge.toFixed(1), terminusBearing: +bTerm.toFixed(1), angleApart: +diff.toFixed(1) }, r);
    }
  }
}

if (dirUnavailable.length) {
  if (!intownCfg.prefix) {
    /*
     * A PLACE has no intown_cfg.json at all, so there is no in-town ATCO prefix and
     * `isCore` can never be true -- the buffer-stop set is empty for every route on
     * every place, always has been, and the check has therefore only ever run in the
     * fallback mode its own comment rejects. Worth stating plainly, because
     * references/s6-verify.md cited St Neots Town Centre's route 66 as corroborated
     * by "two independent checks"; it was one real check (the red-team terminus,
     * which still fires) plus this one, which was structurally incapable of
     * disagreeing with anything.
     */
    add('soft', 'direction-unavailable',
      `Direction not checkable on any route: this build declares no in-town ATCO prefix (intown_cfg.json is absent, which is normal for a PLACE), so nothing distinguishes an out-of-town stop from an in-town one and the check has no edge stop to reason from. It is unavailable here by construction, not failing. The independent direction-ish signal for a place is the red-team terminus comparison.`,
      // allBlind is true here by construction, not by measurement: with no prefix
      // there is no route this check can ever reach. Carried in the same field as
      // the town branch so one reader can ask one question of both.
      { routes: dirUnavailable, checkedRoutes: dirChecked, reason: 'no-intown-prefix', displayedRoutes: displayed.size, allBlind: true }, null);
  } else {
    const none = dirUnavailable.filter(d => d.bufferStops === 0).map(d => d.route);
    const one  = dirUnavailable.filter(d => d.bufferStops === 1).map(d => d.route);
    const thin = dirUnavailable.filter(d => d.reason === 'no-meaningful-buffer').map(d => d.route);
    const bits = [];
    if (none.length) bits.push(`${none.join(', ')} (no buffer stop drawn, so the check would compare an in-town stop against the terminus)`);
    if (one.length) bits.push(`${one.join(', ')} (one buffer stop, so the selector returns it whichever way it points)`);
    if (thin.length) bits.push(`${thin.join(', ')} (buffer stops within 200 m of the anchor, or no chain end far enough out to compare against)`);
    /* NONE of them is different in kind from SOME of them, and until 2026-08-29
     * the two produced the same single soft row. March is the live case: 7 of 7,
     * a town whose direction sanity has never been tested at all, reading in
     * every count exactly like St Ives' 1 of 9. */
    const allBlind = dirChecked.length === 0;
    add('soft', 'direction-unavailable',
      (allBlind
        ? `Direction not checkable on ANY of the ${displayed.size} displayed route${displayed.size === 1 ? '' : 's'} — this sheet has no direction check at all, not a partial one: ${bits.join('; ')}.`
        : `Direction not checkable on ${dirUnavailable.length} of ${displayed.size} displayed route${displayed.size === 1 ? '' : 's'} (checked on ${dirChecked.length}: ${dirChecked.join(', ')}): ${bits.join('; ')}.`)
      + ` The check needs at least two out-of-town buffer stops before the edge stop it picks means anything. Read those arms on _latest/internal.jpg instead — this is a limit of the check, not a fault in the sheet.`
      + ` The full chain runs on past the drawn window on ${dirUnavailable.filter(d => d.chainContinues).length} of these ${dirUnavailable.length}, so the data to reason about their exits exists even though this instrument cannot use it (OA-048).`,
      { routes: dirUnavailable, checkedRoutes: dirChecked, needed: 2, displayedRoutes: displayed.size, allBlind,
        withChainContinuation: dirUnavailable.filter(d => d.chainContinues).length }, null);
  }
}

// S-5b: is the DRAWN WINDOW one unbroken run of the chain's IN-TOWN calls?
// OA-048's third instrument, 2026-09-15. The instrument, its three rejected
// narrowings and the falsification that rejected an 85% floor are in
// window_contiguity.js; this is the call, and the summary block below reports
// how much of it ran. It reaches the routes S-5 cannot (79 of 96 against 26)
// and does NOT replace S-5: a route drawn the wrong way out of town has a
// perfectly contiguous window.
const win = checkDrawnWindow({ displayed, intownCfg, CIRCULAR, intownByNorm, fullEntry, fullDirections, names, add, isCore: FRAME && FRAME.isCore });

// S-6: complexity-ladder remedies assert things about the real world, so check
// what the generator measured about them. Both are SOFT: they are judgement
// calls a human signed off, not data errors — but a bundle whose members barely
// co-run, or a hue shared by unrelated corridors, makes the MAP say something
// false, which is exactly what S6 exists to surface. Absent file => no findings
// (a town with no corridorPalette / internalCorridors never writes one).
{
  const corr = readJSON('corridors_report.json', true);
  /*
   * A STYLED FAMILY KEEPS EVERY MEMBER'S OWN COLOUR, WHICH IS THE ONE THING THIS
   * FINDING USED TO ASSERT IT DOES NOT (OA-249). Since OA-176 4.24 an
   * `internalCorridors` entry may be `{routes,style}` rather than a bare array, and
   * for one of those "a second same-coloured line going elsewhere" is false --
   * Ramsey's 303 keeps its green over the 64% it does not share. The generator's
   * stderr warning was muted for a styled family in that change; this was not.
   *
   * READ FROM `routes.json`, NOT FROM THE REPORT. Adding `style` to
   * corridors_report.json was the obvious fix and the expensive one: that file is an
   * S4 output mirrored into `ci-reference/` for every map, so it needs a re-sync and
   * a re-accept estate-wide. The report already carries `lead`, and `lead` IS the
   * key into `internalCorridors` -- reachable from an input S6 loads, and no byte
   * moves. Before denormalising into a shared artefact, check the join keys.
   */
  const familyStyle = (lead) => {
    const ic = (routes && routes.internalCorridors) || {};
    let e = Object.prototype.hasOwnProperty.call(ic, lead) ? ic[lead] : undefined;
    if (e === undefined) {                  // config keys are written by hand; pair on the normalised number
      const k = Object.keys(ic).find(x => normRoute(x) === normRoute(lead));
      if (k !== undefined) e = ic[k];
    }
    return (e && typeof e === 'object' && !Array.isArray(e) && e.style) ? String(e.style) : null;
  };
  if (corr) {
    for (const fam of (corr.families || [])) {
      if (!fam.weakMembers || !fam.weakMembers.length) continue;
      const worst = (fam.members || []).filter(m => fam.weakMembers.includes(m.route));
      const style = familyStyle(fam.lead);
      const shares = worst.map(m => `${m.route} ${Math.round((m.sharedFraction || 0) * 100)}%`).join(', ');
      /* Reported either way, SOFT either way. Skipping the styled case was OA-249's
       * other option and it throws away the number: a member sharing a third of its
       * route is worth a look even when the drawing is honest. */
      add('soft', 'weak-corridor-bundle',
        style
          ? `internalCorridors groups ${fam.routes.join('/')} as a family, and ${fam.weakMembers.join(', ')} co-run with it over less than ${Math.round((corr.sharedMin || 0.6) * 100)}% of their route (${shares}). The family carries style "${style}", so every member keeps its own colour and the unshared stretch draws alone in that colour, as it would with no family at all — this is the size of the shared stretch, not a defect. Worth confirming the family still earns its place.`
          : `internalCorridors bundles ${fam.routes.join('/')} as one drawn line, but ${fam.weakMembers.join(', ')} co-run with the family over less than ${Math.round((corr.sharedMin || 0.6) * 100)}% of their route. The rest draws as a second same-coloured line going elsewhere.`,
        { lead: fam.lead, routes: fam.routes, weak: fam.weakMembers, style: style || null,
          overlap: worst.map(m => `${m.route}=${m.sharedFraction}`) },
        fam.lead, 'corridors_report');
    }
    for (const cl of (corr.colourClashes || [])) {
      add('soft', 'colour-clash',
        `Colour ${cl.colour} is shared by unrelated corridor groups (${cl.groups.join(', ')}). With corridorPalette in force a reader reads one colour as one corridor, so this asserts a corridor that does not exist.`,
        { colour: cl.colour, groups: cl.groups }, null, 'corridors_report');
    }
    if (corr.colours && corr.colours.distinctColours > 12) {
      add('soft', 'palette-exhausted',
        `${corr.colours.drawnLines} lines are drawn in ${corr.colours.distinctColours} distinct colours (ambiguity ${corr.colours.ambiguity}x). The colour-blind-safe palettes hold about 12 usable hues, so colour no longer identifies a line.`,
        corr.colours, null, 'corridors_report');
    }
    // OA-549: a trunk's grey ribbon hides its lanes, so a stack that leaves one out says that bus is not there. HARD; the rule is trunkFindings().
    for (const f of trunkFindings(corr.trunks)) add('hard', 'trunk-stack-incomplete', `Trunk ${f.id} draws its lanes as one grey ribbon, and ${f.problem}${f.lanes && f.lanes.length ? ` (lane${f.lanes.length > 1 ? 's' : ''} ${f.lanes.join(', ')})` : ''}. Its stacks are the only place a reader can see which buses run along it.`,
      f, f.missing && f.missing.length === 1 ? f.missing[0] : null, 'corridors_report');
  }
}

// =====================================================================
// RED-TEAM DIFF (needs redteam.json)
// =====================================================================
if (redteam) {
  const rtServices = redteam.services || [];
  const rtExcluded = redteam.excluded || [];

  /*
   * PAIR the two sides on the route NUMBER, then tell same-numbered routes apart by
   * OPERATOR -- see the baseRoute comment above for why a plain number index
   * double-counted every branded route and mis-paired every duplicated one.
   *
   * Pass 1 pairs on operator-token overlap. Pass 2 pairs a single leftover on each
   * side, because that IS a disagreement about the operator and check (b) below is
   * the one that should say so. Anything still unpaired on their side is a genuine
   * `missing-service` candidate; anything unpaired on ours is `not-confirmed`.
   */
  function group(list, keyOf) {
    const m = new Map();
    for (const s of list) { const b = baseRoute(keyOf(s)); if (!m.has(b)) m.set(b, []); m.get(b).push(s); }
    return m;
  }
  /*
   * `lastResort` is TRUE for the red team's services[] and FALSE for its excluded[].
   *
   * In services[], a single leftover on each side is a disagreement about the
   * OPERATOR, and check (b) below is the one that should say so -- pairing them is
   * how that SOFT gets raised at all.
   *
   * In excluded[] it is the opposite, and pairing on a mismatched operator inverts
   * the red team's meaning. St Ives' red team excluded `5A (Peterborough)`,
   * Stagecoach East, whose own reason says in terms that the St Ives 5A is
   * STEPHENSONS and that a different Stagecoach 5A had taken over the bustimes URL.
   * A last-resort pairing turned that into "red-team says route 5A does NOT serve
   * the town, but we draw it" -- a HARD manufactured out of the red team telling us
   * we were right. An exclusion of a same-numbered route run by someone else is not
   * a statement about ours.
   *
   * Where either side names no operator there is nothing to reconcile on, so fall
   * back to exact key equality, which is what this code did before it could pair
   * at all.
   */
  function pairGroups(ours, theirs, lastResort) {
    const taken = new Set(), out = new Map();
    for (const o of ours) {
      const a = opTokens(o.operator);
      if (!a.length) continue;
      const i = theirs.findIndex((t, j) => !taken.has(j) && opTokens(t.operator).length && overlaps(a, opTokens(t.operator)));
      if (i >= 0) { taken.add(i); out.set(o, theirs[i]); }
    }
    // Nothing to reconcile on: one side named no operator. Exact key only.
    for (const o of ours) {
      if (out.has(o)) continue;
      const i = theirs.findIndex((t, j) => !taken.has(j)
        && (!opTokens(o.operator).length || !opTokens(t.operator).length)
        && normRoute(t.route) === normRoute(o.route));
      if (i >= 0) { taken.add(i); out.set(o, theirs[i]); }
    }
    if (lastResort) {
      const freeOurs = ours.filter(o => !out.has(o));
      const freeTheirs = theirs.filter((_, j) => !taken.has(j));
      if (freeOurs.length === 1 && freeTheirs.length === 1) out.set(freeOurs[0], freeTheirs[0]);
    }
    return out;
  }
  const ourGroups    = group(verified.services || [], s => s.route);
  const rtGroups     = group(rtServices, s => s.route);
  const rtExclGroups = group(rtExcluded, s => s.route);
  const pairedRt = new Map(), pairedExcl = new Map();
  /*
   * PASS 1 pairs on the key BOTH sides wrote, as before. PASS 2 offers each
   * still-unpaired group the entries filed under a SLASHED key one of whose parts
   * is our key. A second pass rather than a widened index, for two failure modes:
   * an exact match must outrank a slashed near-miss, and one `18/18A` must not be
   * handed to two of our routes -- which a widened index does silently to a town
   * carrying both 18 and 18A. One entry reaches ONE route, so a red team naming
   * three (High Wycombe's "LGW / LHR / OXF") is heard by the first only; the rest
   * still report as not-confirmed, which is weaker than the truth but not silence.
   */
  for (const [base, ours] of ourGroups) {
    for (const [k, v] of pairGroups(ours, rtGroups.get(base) || [], true)) pairedRt.set(k, v);
    for (const [k, v] of pairGroups(ours, rtExclGroups.get(base) || [], false)) pairedExcl.set(k, v);
  }
  const slashTaken = new Set();
  const slashedFor = (groups, base) => {
    const out = [];
    for (const [k, v] of groups) {
      if (k === base || !k.includes('/') || !routeKeys(k).includes(base)) continue;
      for (const s of v) if (!slashTaken.has(s)) out.push(s);
    }
    return out;
  };
  for (const [base, ours] of ourGroups) {
    const free = ours.filter(o => !pairedRt.has(o));
    if (free.length) for (const [k, v] of pairGroups(free, slashedFor(rtGroups, base), true)) { pairedRt.set(k, v); slashTaken.add(v); }
    const freeX = ours.filter(o => !pairedExcl.has(o));
    if (freeX.length) for (const [k, v] of pairGroups(freeX, slashedFor(rtExclGroups, base), false)) { pairedExcl.set(k, v); slashTaken.add(v); }
  }
  const rtConsumed = new Set([...pairedRt.values()]);
  /* The red-team terminus comparison keeps its own coverage buckets, separate
   * from the sanity check's, because they can differ: the sanity check compares
   * OUR declared termini against the chain, the red team's compares THEIRS
   * against the same chain, and a route can be skipped by one and not the other
   * (a place has terminiSource, so its own comparison is unavailable, while the
   * red-team one still runs wherever the chain has a locality-coded end). */
  const rtTermChecked = [];
  const rtTermUnavailable = [];

  // Sub-service aliases: a red-team-found "301S/301V/301X" maps to our parent
  // "301" if we model it as a variant/arm subService. Don't flag those as
  // missing — they're the same branded corridor.
  const aliasOf = {};                       // normRoute(sub) -> normRoute(parent)
  // `variants`/`arms` may be written as a single object {subServices,note} (the
  // schema example + St Neots) OR as an array of such groups — accept both.
  const asGroups = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? [x] : []);
  for (const vs of (verified.services || [])) {
    const parent = normRoute(vs.route);
    for (const grp of [...asGroups(vs.variants), ...asGroups(vs.arms)]) {
      for (const sub of (grp.subServices || [])) aliasOf[normRoute(sub)] = parent;
    }
  }
  // routes our own data marks as NOT serving the town (so we can flag the
  // inverse conflict: red-team says it DOES serve).
  const notServe = {};                      // normRoute -> entry
  for (const e of (verified.notOnLeaflet || [])) if (e.servesTown === false) notServe[normRoute(e.route)] = e;

  // for each of OUR verified/displayed services, diff against the red-team
  for (const vs of (verified.services || [])) {
    const r = ourKey(vs);
    const rt = pairedRt.get(vs) || null;
    const excl = pairedExcl.get(vs) || null;
    const isDisplayed = displayed.has(r);

    // (a) red-team says it does NOT serve the town, but we display/include it
    if ((excl && excl.servesTown === false) || (rt && rt.servesTown === false)) {
      const ev = excl || rt;
      if (isDisplayed || vs.servesTown) {
        const rej = rejectionFor(r);
        // The red team DID make this claim about this route, so R-1b must not
        // then report the entry as silencing nothing. Marked here rather than in
        // the honoured arm alone: the first draft marked it only on success, and
        // the dangerous arm below emitted a HARD ("your own data no longer
        // supports this") beside a SOFT saying the red team makes no such claim
        // -- two findings contradicting each other about one entry.
        if (rej) REDTEAM_REJECTION_USED.add(rej.key);
        const drawnStops = (intownByNorm(r) || []).length;
        /*
         * `servesTown` IS A FACT ABOUT THE WORLD; `displayed` IS A DECISION ABOUT A
         * SHEET, and this sentence conflated them (OA-262 item 1). It said "but we
         * include it" on any disagreement, drawn or not, sitting directly above its
         * own evidence reading `displayed: false, drawnStops: 0` -- which is where
         * OA-004's fortnight-long claim that two published sheets drew a closed-door
         * school service came from. The finding is correctly raised either way, so
         * no verdict was ever wrong and nothing automated could have caught it.
         *
         * Three states; only the first keeps the original wording. The third -- we
         * neither draw it nor claim it -- never reaches here, because of the
         * `if (isDisplayed || vs.servesTown)` guard above. Do not weaken that guard
         * without reading this: it turns silence into the wrong sentence.
         */
        const why  = ev.reason ? ' (' + ev.reason + ')' : '';
        const base = isDisplayed
          ? `Red-team says route ${r} does NOT serve the town${why}, but we include it and draw it.`
          : `Red-team says route ${r} does NOT serve the town${why}. No sheet here draws it — it is in neither routeOrder nor the palette, and our drawn data gives it ${drawnStops} in-town stop(s) — while our verified set records \`servesTown: true\`. So this is a disagreement about the FACT, and no reader of this sheet is being shown the route.`;
        const evidence = { route: r, ours: { servesTown: vs.servesTown, displayed: isDisplayed, drawnStops }, redteam: { servesTown: ev.servesTown, reason: ev.reason || null } };
        if (rej && rej.expired) {
          // A dated re-check that has come due stops silencing, exactly as an
          // expired row in s6-waivers.json does. Louder than a missing entry,
          // because somebody meant to look again and has not.
          add('hard', 'serves-town', `${base} routes.json rejected this claim on ${rej.entry.decidedOn} (${rej.entry.decidedBy}), but that rejection asked to be re-checked by ${rej.entry.recheckBy} and the date has passed — it no longer silences anything. Re-check, then move the date or drop the route.`,
            { ...evidence, rejection: { ...rej.entry, expired: true } }, r, 'redteam');
        } else if (rej && drawnStops === 0) {
          // R-1b, the dangerous direction: we asserted the red team was wrong,
          // and our OWN drawn data no longer puts this route in the town. The
          // entry would now be muting a claim that has become correct.
          add('hard', 'redteam-rejected', `routes.json rejects the red team's claim that route ${r} does not serve the town (${rej.entry.decidedOn}, ${rej.entry.decidedBy}), but our own drawn data now gives it NO stops in the town — so the rejection is silencing a finding that may have become true. Re-check it before this report is trusted.`,
            { ...evidence, rejection: rej.entry }, r, 'redteam');
        } else if (rej) {

          add('soft', 'redteam-rejected', `${base} This claim was checked and REJECTED on ${rej.entry.decidedOn} by ${rej.entry.decidedBy}: ${rej.entry.why}${rej.entry.evidence ? ' Evidence: ' + rej.entry.evidence + '.' : ''}${rej.entry.recheckBy ? ' Re-check by ' + rej.entry.recheckBy + '.' : ' The entry carries no re-check date, so it is reported in full on every run rather than fading out.'} Our drawn data gives the route ${drawnStops} stop(s) in the town.`,
            { ...evidence, rejection: rej.entry }, r, 'redteam');
        } else {
          /*
           * SEVERITY FOLLOWS THE SHEET, NOT THE FACT (Peter's decision, 2026-09-06,
           * buses-data OA-004 question 5). Drawn => HARD: a reader is being shown a
           * bus the red team says does not serve the town, which is the case that
           * strands somebody. NOT drawn => SOFT: still raised, and it is a real
           * curation lead, but nothing a reader can see is wrong so it must not
           * block a delivery. Same rule as the X46 adjudication -- exclude by
           * default only where being wrong strands a passenger.
           *
           * The two rejection arms above keep HARD deliberately and are NOT this
           * question: an EXPIRED rejection is somebody's own re-check date having
           * passed, and R-1b is a rejection that may have become wrong. Both are
           * about the state of an adjudication, not about what the sheet draws.
           */
          add(isDisplayed ? 'hard' : 'soft', 'serves-town', base, evidence, r, 'redteam');
        }
      }
      continue;
    }

    if (!rt) {
      // we have it; red-team didn't list it as serving (and didn't exclude it)
      if (vs.servesTown !== false) {
        add('soft', 'not-confirmed',
          `Route ${r} is in our verified set but the red-team did not independently confirm it serves the town.`,
          { route: r, ours: { operator: vs.operator, termini: vs.termini } }, r, 'redteam');
      }
      continue;
    }

    // (b) operator
    const oOurs = opTokens(vs.operator), oRt = opTokens(rt.operator);
    if (oOurs.length && oRt.length && !overlaps(oOurs, oRt)) {
      add('soft', 'operator',
        `Route ${r} operator differs: ours "${vs.operator}" vs red-team "${rt.operator}".`,
        { route: r, ours: vs.operator, redteam: rt.operator, confidence: rt.confidence || null, notes: rt.notes || null }, r, 'redteam');
    }

    // (c) termini (independent)
    if (Array.isArray(vs.termini) && Array.isArray(rt.termini) && rt.termini.length) {
      if (vs.terminiSource) {
        /*
         * PLACE. Our own "termini" are headsigns or landmarks and will never match a
         * settlement name, so comparing the two name lists is meaningless — it was
         * scoring HARD on every route (4 of St Neots Town Centre's 13, 2026-08-21).
         *
         * Compare the red-team's settlements against the LOCALITY CODES at the ends of
         * our drawn chain instead. That is a real assertion and it can still fail: the
         * red-team put route 66 at Fenstanton where our chain ends at Huntingdon.
         * It is not circular — the red-team is sourced blind, independently of BODS.
         */
        const feRt = fullEntry(r);
        const { endTokens: ends, untokenisedEnds: untok } = feRt
          ? chainEnds(feRt)
          : { endTokens: new Set(), untokenisedEnds: 0 };
        /*
         * NOTHING TO COMPARE AGAINST (OA-156 source one, 2026-08-29). With no
         * locality-coded chain end there is no right-hand side, and the sentence
         * this used to print — "NEITHER red-team terminus ... is a locality at
         * the ends of our drawn chain (chain ends: )" — states a disagreement
         * about an empty list. It was the single largest line item in S6's
         * output: 85 rows across five maps, 32 of them on one sheet. The routes
         * join the same bucket the sanity check uses and are reported once.
         */
        if (ends.size === 0) {
          rtTermUnavailable.push({ route: r, reason: 'no-chain-end-locality-tokens', untokenisedEnds: untok, redteam: rt.termini });
        } else {
          rtTermChecked.push(r);
          const res = rt.termini.map(t => ({
            terminus: t,
            matched: [...ends].some(et => nameMatchesLocality(t, et)),
          }));
          const nM = res.filter(x => x.matched).length;
          const unmatched = res.filter(x => !x.matched).map(x => x.terminus);
          if (nM === 0) {
            // A comparison DID run here: at least one chain end carried a locality
            // code and none of the red team's termini matched it. Partial evidence
            // (some ends untokenised) still softens it, as before.
            terminusFinding(untok ? 'soft' : 'hard', r, rt.termini,
              `Route ${r}: NEITHER red-team terminus (${rt.termini.join(', ')}) is a locality at the ends of our drawn chain (chain ends: ${[...ends].join(', ')}${untok ? `, plus ${untok} end(s) with no NaPTAN locality code` : ''}).`,
              { route: r, redteam: rt.termini, chainEndTokens: [...ends], untokenisedEnds: untok, ours: vs.termini, terminiSource: vs.terminiSource, results: res });
          } else if (nM < rt.termini.length) {
            add('soft', 'terminus',
              `Route ${r}: red-team terminus ${unmatched.join(', ')} is not a locality at either end of our drawn chain (chain ends: ${[...ends].join(', ')}).`,
              { route: r, redteam: rt.termini, chainEndTokens: [...ends], untokenisedEnds: untok, ours: vs.termini, terminiSource: vs.terminiSource, results: res }, r, 'redteam');
          }
        }
      } else {
        // TOWN. Both sides are hand-asserted settlement names, so compare them directly.
        const rtTokens = rt.termini.map(placeToken).filter(Boolean);
        const res = vs.termini.map(t => ({ terminus: t, matched: overlaps([placeToken(t)], rtTokens) || rt.termini.some(x => overlaps(tokenize(t), tokenize(x))) }));
        const nM = res.filter(x => x.matched).length;
        if (nM === 0) {
          // Same artefact as S-4 above, and NOT independent corroboration of it:
          // both sides read the same `termini` field. Five of Ramsey's twelve came
          // from here, and counting them as a second opinion is what made the
          // draft's noise look like agreement between two checks.
          // An uncurated S1 is "not comparable", not a claim, so no rejection answers it.
          if (UNCURATED) add('soft', 'terminus',
            `Route ${r}: terminus not comparable - our termini (${vs.termini.join(', ')}) are GTFS stop names from an unreviewed S1 draft, so they cannot match the red team's settlements (${rt.termini.join(', ')}). This reads the same field S-4 does, so it is not a second opinion. Do the S1 pass.`,
            { route: r, ours: vs.termini, redteam: rt.termini, uncuratedS1: true }, r, 'redteam');
          else terminusFinding('hard', r, rt.termini, `Route ${r}: our termini (${vs.termini.join(', ')}) match NEITHER red-team terminus (${rt.termini.join(', ')}).`,
            { route: r, ours: vs.termini, redteam: rt.termini, uncuratedS1: false });
        } else if (nM < vs.termini.length) {
          add('soft', 'terminus',
            `Route ${r}: a terminus differs from the red-team — ours (${vs.termini.join(', ')}) vs red-team (${rt.termini.join(', ')}).`,
            { route: r, ours: vs.termini, redteam: rt.termini, results: res }, r, 'redteam');
        }
      }
    }

    /*
     * (d) days — THREE ANSWERS, NOT ONE (OA-156 source three, 2026-08-29).
     *
     * A single `days` category made a data gap, a qualification and a
     * contradiction all read alike. Measured across the estate's 102 findings:
     * 18 were pure wording, 15 were our own value reading "?", 35 were the red
     * team saying our days plus a qualification, and 34 were a real difference
     * of fact. Only the last of those four is a disagreement about which days a
     * bus runs, and it was 1 row in 3.
     *
     * The eighteen disappear in normDays above. The other three keep their rows
     * and get their own category, so a reader can sort them and `status.js` can
     * count them separately. NONE of them is dropped: a qualification like
     * "Sat & Sun only, 13 June-13 Sept (summer seasonal)" is real information
     * about a service, and the point is to stop it looking like a contradiction.
     */
    if (vs.days && rt.days && normDays(vs.days) !== normDays(rt.days)) {
      const ours = normDays(vs.days), theirs = normDays(rt.days);
      if (String(vs.days).trim() === '?') {
        add('soft', 'days-unknown',
          `Route ${r} has no operating days in our data ("?"); the red-team gives "${rt.days}". This is a gap on our side, not a disagreement.`,
          { route: r, ours: vs.days, redteam: rt.days }, r, 'redteam');
      } else if (ours && theirs.startsWith(ours)) {
        add('soft', 'days-qualified',
          `Route ${r}: the red-team agrees on the days and adds a qualification we do not carry — ours "${vs.days}" vs red-team "${rt.days}". Decide whether the qualification belongs on the sheet; the days themselves do not differ.`,
          { route: r, ours: vs.days, redteam: rt.days }, r, 'redteam');
      } else {
        add('soft', 'days',
          `Route ${r} operating days differ: ours "${vs.days}" vs red-team "${rt.days}".`,
          { route: r, ours: vs.days, redteam: rt.days }, r, 'redteam');
      }
    }
  }

  /* ONE row for every route the red-team terminus comparison could not run on
   * (OA-156, 2026-08-29), in the shape `direction-unavailable` established and
   * the sanity check now shares. This was the single largest line item in S6's
   * whole output before the fix. */
  if (rtTermUnavailable.length) {
    const rs = rtTermUnavailable.map(u => u.route);
    const allBlind = rtTermChecked.length === 0;
    add('soft', 'terminus-unavailable',
      (allBlind
        ? `Red-team terminus comparison not possible on ANY route it named — no end of any direction of our drawn chains carries a NaPTAN locality code, so there was nothing to compare a settlement name against: ${rs.join(', ')}.`
        : `Red-team terminus comparison not possible on ${rs.length} route${rs.length === 1 ? '' : 's'} (${rs.join(', ')}) — no end of those chains carries a NaPTAN locality code, so nothing was compared. It ran on ${rtTermChecked.length}: ${rtTermChecked.join(', ')}.`)
      + ` This is a limit of the check, not a disagreement with the red team.`,
      { routes: rtTermUnavailable, checkedRoutes: rtTermChecked, allBlind }, null, 'redteam');
  }

  // (e) red-team found a town service we don't have (handle aliases + explicit exclusions)
  for (const rt of rtServices) {
    if (rt.servesTown === false) continue;
    if (rtConsumed.has(rt)) continue;       // already paired with one of ours above
    const r = baseRoute(rt.route);
    /* A leftover slashed key must reach these three tables too, or the pairing fix
     * above half-lands and `301S/301V` arrives as news despite both being declared
     * sub-services. Only the LOOKUP widens: `r` stays the name THEY wrote. */
    const lookup = (t) => routeKeys(rt.route).find(k => (t instanceof Map ? t.has(k) : Object.prototype.hasOwnProperty.call(t, k)));
    const rAlias = lookup(aliasOf);
    if (rAlias) {                           // it's a sub-service of one of ours
      add('soft', 'sub-service',
        `Red-team lists ${r} separately; we model it as a variant of ${aliasOf[rAlias]} — confirm the variant routeing/days are captured.`,
        { route: r, parent: aliasOf[rAlias], redteam: { termini: rt.termini, days: rt.days, notes: rt.notes || null } }, r, 'redteam');
      continue;
    }
    const rNotServe = lookup(notServe);
    if (rNotServe) {                        // WE say it doesn't serve town; red-team says it does
      const ns = notServe[rNotServe];
      add('soft', 'serves-town-conflict',
        `We list route ${r} as NOT serving the town (${ns.note || ns.reason || 'excluded'}), but the red-team finds it DOES${rt.notes ? ' — ' + rt.notes : ''}. Re-examine.`,
        { route: r, ours: { servesTown: false, note: ns.note || ns.reason || null }, redteam: { operator: rt.operator, termini: rt.termini, days: rt.days, confidence: rt.confidence || null, notes: rt.notes || null } }, r, 'redteam');
      continue;
    }
    const rKnownOff = lookup(KNOWN_OFF);
    if (rKnownOff) {                        // the town has already ruled on it
      /* NOT a silence: the row appears carrying the town's OWN words, so the reader
       * confirms a decision instead of meeting the route as news for the eighth time.
       * The abuse case is S-1d above, which asks the red team nothing. */
      const rec = KNOWN_OFF.get(rKnownOff);
      add('soft', 'known-off',
        `Red-team lists route ${r} (${rt.operator || '?'}) serving the town; the town's \`${rec.field}\` already rules it off — ${rec.reason || 'no reason recorded, which is itself worth fixing'}. Confirm the decision still holds${rt.notes ? ' against: ' + rt.notes : ''}.`,
        { route: r, ours: { field: rec.field, reason: rec.reason || null },
          redteam: { operator: rt.operator, termini: rt.termini, days: rt.days, confidence: rt.confidence || null, notes: rt.notes || null } }, r, 'redteam');
      continue;
    }
    /*
     * A SECOND RED-TEAM ENTRY ON A ROUTE WE ALREADY CARRY is a disagreement about
     * the OPERATOR, not a service we are missing (OA-274 fault 1, 2026-09-09).
     *
     * Ely Co-op's blind answer wrote route 9 twice -- Stagecoach East, medium
     * confidence, off a CPCA article about shared commercial and subsidised
     * journeys, and A2B Bus and Coach, high confidence, off the BODS
     * registration. The pairing above is deliberately one-to-one, so our single
     * route 9 took one of them and the other arrived here and was reported
     * "absent from our verified set -- inclusion candidate". The sheet draws
     * route 9. The report contradicted its own inputs, which is the shape this
     * check exists to avoid.
     *
     * The fall-through asked *did this entry pair?* where the question is *do we
     * carry this route at all?*. A leftover is the NORMAL shape of a second entry
     * rather than evidence of a missing service, so the route index decides and
     * the operator arm gets to say the true thing.
     *
     * It is the LOOKUP that widens, exactly as in the three arms above: a slashed
     * key reaches our plain one, and `r` stays the name THEY wrote. A route
     * neither of whose keys we carry is untouched and still fires missing-service
     * -- the arm prove-s6-checks.js s15 and s19 hold, because a widened match
     * silences findings and that is the direction this must not fail in.
     */
    const ourSame = routeKeys(rt.route).map(k => ourGroups.get(k)).find(g => g && g.length);
    if (ourSame) {
      const oursOps = [...new Set(ourSame.map(o => o.operator).filter(Boolean))];
      add('soft', 'operator',
        `Route ${r} operator differs: the red-team names a SECOND operator "${rt.operator || '?'}" on a route we already carry as ${oursOps.length ? oursOps.map(o => `"${o}"`).join(' / ') : 'an entry naming no operator'}. It is not a missing service — the route is in our verified set — so confirm which operator runs it${rt.notes ? ' against: ' + rt.notes : '.'}`,
        { route: r, ours: oursOps, redteam: rt.operator || null, secondEntry: true,
          confidence: rt.confidence || null, notes: rt.notes || null,
          redteamTermini: rt.termini || null, redteamDays: rt.days || null }, r, 'redteam');
      continue;
    }
    /*
     * A BORROWED ANSWER IS A SUPERSET, AND THE ROW HAS TO SAY SO (OA-156 source
     * two, 2026-08-29). A place inside a mapped town borrows that town's blind
     * answer under OA-141, and the town answer is about services serving the
     * TOWN while the place draws only what calls at its own stops. High Wycombe
     * Aldi draws 12 services against a borrowed answer naming 44, so 36 of its
     * 64 soft findings were "inclusion candidate" leads for routes that do not
     * call at an Aldi car park.
     *
     * These are NOT suppressed, and that is deliberate: St Neots Co-op's W9 and
     * W10 leads come out of exactly this path and are real (OA-050). What was
     * missing is the reason — nothing in the row said whether the red team was
     * asked about this map or about its parent. Now it does, and a reader can
     * sort a superset artefact from a lead without knowing OA-141 exists.
     */
    add('soft', 'missing-service',
      BORROWED
        ? `Red-team lists route ${r} (${rt.operator || '?'}) serving ${BORROWED.map || 'the parent town'}, but it is absent from our verified set. The answer was BORROWED from ${BORROWED.map || 'another map'}, which is about services serving that town rather than services calling at this map's own stops — so a route that never comes near here will appear on this list. Confirm against the stops this map draws before treating it as an inclusion candidate.`
        : `Red-team lists route ${r} (${rt.operator || '?'}) serving the town, but it is absent from our verified set — inclusion candidate.`,
      { route: r, borrowedFrom: BORROWED ? (BORROWED.map || null) : null, supersetArtefactPossible: !!BORROWED,
        redteam: { operator: rt.operator, termini: rt.termini, days: rt.days, confidence: rt.confidence || null, notes: rt.notes || null } }, r, 'redteam');
  }

  /*
   * R-1b: every rejection this run did NOT need. A declaration that silences
   * nothing is not harmless — the next reader takes it for a live
   * adjudication and stops asking. SOFT rather than HARD in both arms below,
   * matching notShown's stale arm: it hides nothing, it just is not true now.
   */
  for (const [key, e] of REDTEAM_REJECTED) {
    if (REDTEAM_REJECTION_USED.has(key)) continue;
    const r = normRoute(e.route);
    // An expired serves-town entry is HARD above; an expired terminus one got here because the claim is not made.
    if (claimOf(e) !== 'terminus' && e.recheckBy && String(e.recheckBy) < TODAY_ISO) continue;
    const carried = displayed.has(r) || (verified.services || []).some(v => normRoute(ourKey(v)) === r);
    if (!carried) {
      add('soft', 'redteam-rejected',
        `routes.json rejects a red-team claim about route ${r} (${e.decidedOn}, ${e.decidedBy}), but the sheet does not carry that route at all — no panel row and nothing in our verified set. The entry is stale.`,
        { route: r, claim: claimOf(e), rejection: e, inDisplayed: false }, r, 'redteam');
    } else {
      add('soft', 'redteam-rejected', uncontestedText(e), { route: r, claim: claimOf(e), rejection: e, redteamClaimPresent: false }, r, 'redteam');
    }
  }
}

/* =====================================================================
 * A BORROWED RED TEAM BLOCKS NOTHING (OA-141, decided by Peter 2026-08-29).
 *
 * A place inside a mapped town draws a subset of that town's services, and its
 * town usually already owns a recent blind answer. Reusing it takes seven of the
 * ten unverified place maps to zero cost. The independence argument survives
 * whole -- the red team never saw our data either way, and blindness does not
 * decay by being read twice.
 *
 * What does NOT survive is the SCOPE. A town's answer is about *services serving
 * the town*; a place asks *services calling at these stops*. The town answer can
 * be legitimately silent about a service that reaches the place but not the
 * centre, and its termini are settlements where a place map wants landmarks. So
 * a borrowed answer is evidence, not a verdict: every HARD it produces is
 * restated as a SOFT, carrying the reason, and none of them is dropped. The
 * sanity checks -- which read our own data, not the red team's -- are untouched.
 *
 * `_borrowedFrom` is stamped by redteam_source.js onto the COPY it places in the
 * run dir, never onto the answer in its own build. An answer that was not
 * borrowed carries no such field and nothing here fires.
 * ===================================================================== */
const downgraded = [];
if (BORROWED) {
  for (const f of findings) {
    if (f.source !== 'redteam' || f.severity !== 'hard') continue;
    f.severity = 'soft';
    f.evidence = Object.assign({}, f.evidence, { downgradedFromHard: true, borrowedFrom: BORROWED });
    f.message += ` [Downgraded HARD→soft: this red-team answer was derived for ${BORROWED.map || 'another map'}, not for this one. It is scoped to services serving that map, so it cannot settle a question about these stops on its own — read it, do not be blocked by it. Buy this map its own answer to restore a blocking verdict.]`;
    downgraded.push(f.id);
  }
}

// =====================================================================
// emit
// =====================================================================
const out = {
  town: routes.town || verified.town || 'this town',
  generatedAt: new Date().toISOString().slice(0, 16),
  redteamPresent: !!redteam,
  redteamSources: redteam ? (redteam.sourcesConsulted || []) : [],
  inputs: {
    verifiedOn: verified.verifiedOn || null,
    routesVersion: routes.version || null,
    displayedRoutes: [...displayed].sort(),
  },
  // An uncurated S1 cannot produce a verdict, only a partial one. Say so in the
  // file as well as on the console: `pass` would otherwise read true for a town
  // whose terminus checks were all downgraded because they could not run, and a
  // true in a JSON file outlives the console banner that qualified it.
  uncuratedS1: UNCURATED || null,
  sanityOnly: SANITY,
  drawnWindow: FRAME ? { from: 'frame', coreRadiusKm: FRAME.coreRadiusKm, anchor: FRAME.anchor } : { from: 'routes_intown_atco.json' },   // what S-3, S-5, S-5b read
  summary: {
    checks: findings.length,
    hard: hard().length,
    soft: soft().length,
    pass: hard().length === 0 && !UNCURATED,
    verdict: UNCURATED ? 'not-verified-uncurated-s1' : (hard().length === 0 ? 'pass' : 'blocked'),
    /* A pass reached with a borrowed red team is a weaker pass, and the file has
     * to say so — the console banner that qualified it does not outlive the JSON. */
    borrowedRedteam: BORROWED || null,
    downgradedFromHard: downgraded,
    /* How much of S-5 actually RAN (OA-048). A verdict of `pass` says nothing
     * about the routes no check looked at, and this is the one check on the
     * sheet that can be structurally unavailable rather than merely quiet — on
     * a PLACE it is unavailable always, by construction, and has been for its
     * whole life. Recorded so a reader of the file, and status.js after it, can
     * see the denominator instead of inferring it from an absent finding. */
    directionCoverage: {
      checked: dirChecked.length,
      unavailable: dirUnavailable.length,
      // Circular routes and routes with no chain: not candidates, so not a gap
      // in the same sense — but counted, because uncounted is how the old figure
      // came out 8 routes too kind to itself.
      skipped: dirSkipped.length,
      skippedBy: dirSkipped.reduce((a, s) => (a[s.reason] = (a[s.reason] || 0) + 1, a), {}),
      displayed: displayed.size,
      pct: displayed.size ? Math.round(100 * dirChecked.length / displayed.size) : 0,
      // checked + unavailable + skipped must equal displayed, or one of the exits
      // above has gone quiet again. Recorded rather than asserted so a stale file
      // still says which.
      accountsForAll: dirChecked.length + dirUnavailable.length + dirSkipped.length === displayed.size,
      /* Of the routes the check declined, how many have a chain that runs on
       * past the drawn window — i.e. how much of the gap is reachable at all by
       * any future instrument. 44 of 55 across the eight towns on 2026-08-29. */
      unavailableWithChainContinuation: dirUnavailable.filter(d => d.chainContinues).length,
    },
    /* How much of S-4 actually RAN (OA-156, 2026-08-29). The same argument as
     * directionCoverage above and the same arithmetic identity — added once the
     * measurement showed the terminus check is unavailable on 217 of the
     * estate's routes and had never once run on two whole towns, which no count
     * in this file could express. */
    terminusCoverage: {
      checked: termChecked.length,
      unavailable: termUnavailable.length,
      unavailableBy: termUnavailable.reduce((a, u) => (a[u.reason] = (a[u.reason] || 0) + 1, a), {}),
      skipped: termSkipped.length,
      skippedBy: termSkipped.reduce((a, u) => (a[u.reason] = (a[u.reason] || 0) + 1, a), {}),
      displayed: displayed.size,
      pct: displayed.size ? Math.round(100 * termChecked.length / displayed.size) : 0,
      accountsForAll: termChecked.length + termUnavailable.length + termSkipped.length === displayed.size,
    },
    // How much of S-5b ran (OA-048): the same contract as the two above, because a
    // check that can decline has to say how often it did. `anyDirectionGappy` is
    // the count BEFORE the completeness floor, so the floor can be re-measured
    // from the reports rather than from the comment that argues for it.
    windowCoverage: {
      checked: win.checked.length,
      unavailable: win.unavailable.length,
      unavailableBy: win.unavailable.reduce((a, u) => (a[u.reason] = (a[u.reason] || 0) + 1, a), {}),
      skipped: win.skipped.length,
      skippedBy: win.skipped.reduce((a, s) => (a[s.reason] = (a[s.reason] || 0) + 1, a), {}),
      displayed: displayed.size,
      pct: displayed.size ? Math.round(100 * win.checked.length / displayed.size) : 0,
      accountsForAll: win.checked.length + win.unavailable.length + win.skipped.length === displayed.size,
      anyDirectionGappy: win.anyDirGappy,
    },
  },
  findings,
};
fs.writeFileSync(P(SANITY ? 'sanity.json' : 'verification.json'), JSON.stringify(out, null, 2) + '\n');

// console summary
const bar = '─'.repeat(64);
console.log(bar);
console.log(`Verification — ${out.town}  (routes v${out.inputs.routesVersion || '?'}, S1 ${out.inputs.verifiedOn || '?'})`);
console.log(`Red-team: ${out.redteamPresent ? (BORROWED ? `BORROWED from ${BORROWED.map || '?'} (${BORROWED.run || '?'}) — nothing it says can block` : 'present') : 'ABSENT (sanity checks only)'}   Displayed: ${out.inputs.displayedRoutes.join(', ')}`);
console.log(bar);
if (!findings.length) console.log('  No findings — all checks clean.');
for (const sev of ['hard', 'soft']) {
  const fs2 = findings.filter(f => f.severity === sev);
  if (!fs2.length) continue;
  console.log(`\n${sev === 'hard' ? '■ HARD (blocks build)' : '□ soft (logged)'} — ${fs2.length}:`);
  for (const f of fs2) console.log(`  [${f.id}] ${f.category}${f.route ? ' ' + f.route : ''}: ${f.message}`);
}
console.log('\n' + bar);
if (SANITY) {
  console.log(`SANITY ONLY: ${hard().length ? 'HARD ✗' : 'no hard finding'}  (${out.summary.hard} hard, ${out.summary.soft} soft)  → sanity.json - structural checks only, never a verification`);
} else if (UNCURATED) {
  console.log(`RESULT: NOT VERIFIED — uncurated S1  (${out.summary.hard} hard, ${out.summary.soft} soft)  → verification.json`);
  console.log('        The terminus checks could not run, so this is a PARTIAL result and');
  console.log('        NOT a pass. Do the S1 pass and re-run without VERIFY_ALLOW_UNCURATED.');
} else {
  console.log(`RESULT: ${out.summary.pass ? 'PASS ✓' : 'BLOCKED ✗'}  (${out.summary.hard} hard, ${out.summary.soft} soft)  → verification.json`);
}
// The coverage line prints next to the verdict on purpose: a PASS is a statement
// about the checks that RAN, and S-5 is the one that can decline to run at all.
const dc = out.summary.directionCoverage;
const skipBits = Object.entries(dc.skippedBy).map(([k, n]) => `${n} ${k}`).join(', ');
console.log(`        direction check ran on ${dc.checked}/${dc.displayed} displayed routes (${dc.pct}%)`
  + (dc.checked === 0 ? ' — NONE, so this verdict says nothing about which way anything is drawn' : '')
  + (skipBits ? `; ${dc.skipped} not candidates (${skipBits})` : ''));
const tc = out.summary.terminusCoverage;
console.log(`        terminus check ran on ${tc.checked}/${tc.displayed} displayed routes (${tc.pct}%)`
  + (tc.checked === 0 ? ' — NONE, so this verdict says nothing about where anything terminates' : '')
  + (tc.skipped ? `; ${tc.skipped} not candidates (${Object.entries(tc.skippedBy).map(([k, n]) => `${n} ${k}`).join(', ')})` : ''));
if (!tc.accountsForAll) {
  console.log(`        WARNING: ${tc.checked}+${tc.unavailable}+${tc.skipped} != ${tc.displayed} — a route left S-4 by an unrecorded path.`);
}
if (downgraded.length) {
  console.log(`        ${downgraded.length} red-team HARD${downgraded.length === 1 ? '' : 's'} restated as soft (${downgraded.join(', ')}) — the answer was bought for ${BORROWED.map || 'another map'}.`);
  console.log(`        Buy this map its own red team to make them blocking again.`);
}
if (!dc.accountsForAll) {
  console.log(`        WARNING: ${dc.checked}+${dc.unavailable}+${dc.skipped} != ${dc.displayed} — a route left S-5 by an unrecorded path, so the coverage figure understates the gap.`);
}
// S-5b prints beside the other two because its whole point is the denominator.
const wc = out.summary.windowCoverage;
console.log(`        drawn-window check ran on ${wc.checked}/${wc.displayed} displayed routes (${wc.pct}%)`
  + (wc.checked === 0 ? ' — NONE, so this verdict says nothing about holes in the drawn window' : '')
  + (wc.skipped ? `; ${wc.skipped} not candidates (${Object.entries(wc.skippedBy).map(([k, n]) => `${n} ${k}`).join(', ')})` : '')
  + (wc.anyDirectionGappy ? `; ${wc.anyDirectionGappy} gappy in some direction before the completeness floor` : ''));
if (FRAME) console.log(`        drawn window read from the frame (${FRAME.coreRadiusKm} km round ${FRAME.anchor}), not routes_intown_atco.json - a drafted town`);
if (!wc.accountsForAll) {
  console.log(`        WARNING: ${wc.checked}+${wc.unavailable}+${wc.skipped} != ${wc.displayed} — a route left S-5b by an unrecorded path.`);
}
console.log(bar);

// 3 = could not verify (uncurated S1), the same code the refusal above uses;
// 1 = verified and BLOCKED; 0 = verified and clean.
process.exit(SANITY ? (hard().length ? 1 : 0) : UNCURATED ? 3 : (out.summary.pass ? 0 : 1));
}

if (require.main === module) main();
module.exports = { main };
