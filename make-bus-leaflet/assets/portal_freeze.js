'use strict';
/**
 * portal_freeze.js — THE PORTAL TAKES NO MORE ENGINE RE-VENDORS (buses-data, the plan
 * `BusMapsUK/Every English town, unattended - the plan 2026-11-30.md`, Peter, 4 December 2026).
 *
 * The portal at busmaps.uk retires at stage E. Its maps are frozen (`estate-freeze.json`, Decision 2),
 * its own fixtures are drawn by its own vendored copy, and the new site, busmaps, pins an engine tag
 * of its own. So an engine change that leaves a vendored file behind no longer owes the portal a
 * re-vendor, a pull request and the deploy that follows: nothing any reader sees would change.
 *
 * While `portal-freeze.json` sits at the root of the buses tree (`--buses`), a vendoring row that
 * would have gated reads FROZEN: printed on the board, never red, and never a worklist row. Delete
 * the file to lift it. NO-MANIFEST and UNLISTED still gate, because they are faults inside the
 * portal's own tree rather than distance from the skills. A file that does not parse freezes
 * nothing and says so on stderr, so a broken marker can only leave the old red in place.
 *
 * It lives in the buses tree and not beside this file so that every harness building its own
 * scratch tree keeps the unfrozen behaviour; CI's tree is `test/fixtures/estate/`, which carries a
 * copy. tools/prove-red-portal-drift.js proves it both ways.
 */
const fs = require('fs');
const path = require('path');

const FILE = 'portal-freeze.json';
const STILL_GATED = new Set(['NO-MANIFEST', 'UNLISTED']);

/** `{ on, since, warning }` for `<busesDir>/portal-freeze.json`. Never throws. */
function readPortalFreeze(busesDir) {
  const p = busesDir ? path.join(busesDir, FILE) : null;
  if (!p || !fs.existsSync(p)) return { on: false };
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (j && typeof j.since === 'string' && j.since) return { on: true, since: j.since };
    return { on: false, warning: FILE + ' has no "since", so it freezes nothing' };
  } catch (e) {
    return { on: false, warning: FILE + ' does not parse (' + e.message + '), so it freezes nothing' };
  }
}

/** Marks each drift row that would gate as `frozen` while the portal is frozen. Returns the rows. */
function apply(rows, busesDir) {
  const f = readPortalFreeze(busesDir);
  if (f.warning) process.stderr.write('portal_freeze: ' + f.warning + '\n');
  if (!f.on) return rows;
  for (const r of rows) {
    if (r.same === true || r.inFlight || r.pinBehind || STILL_GATED.has(r.status)) continue;
    r.frozen = true;
    r.status = 'FROZEN';
    r.note = 'the portal takes no engine re-vendor since ' + f.since + ' (' + FILE + '): a chore, not red';
  }
  return rows;
}

module.exports = { readPortalFreeze, apply, FILE };
