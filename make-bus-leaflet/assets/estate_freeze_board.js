'use strict';
/*
 * estate_freeze_board.js — THE BOARD OBEYS THE ESTATE FREEZE (buses-data, the plan
 * "Every English town, unattended", Decision 2, Peter 2026-11-29).
 *
 * The freeze forbids any rebuild, rollout or S6 run on an existing map, and from
 * 29 November the worklist stopped raising rows whose only remedy is one of those
 * (bus-work/assets/estate_freeze.mjs). This board did not read the freeze, and it
 * is the "Run gates" step of buses-data's gates.yml, so three of its clauses could
 * turn CI red on a map nobody is allowed to touch:
 *
 *   - QUALITY RATCHET. A frozen sheet does not change, but the scorer does
 *     (quality_metrics.js moved between engine pin 7e63e2b and main), so the same
 *     committed SVG can score worse tomorrow. On 2026-12-03 the board on main was
 *     red for Chatteris, Soham, The Shelfords, Whittlesey and Wisbech internal,
 *     none of whose ci-reference had changed since October; CI was green only
 *     because its pin was behind. The remedy, a rebuild, is frozen.
 *   - S6 LIMIT (OA-484). A published map's stale S6 turns red after 14 days; the
 *     remedy is an S6 run, which is frozen (High Wycombe Aldi, due 2026-12-12).
 *   - S6 CLAIMS OWED CLOCK (OA-484). A decided fact waiting for the rebuild that
 *     prints it turns red after 14 days; the remedy is a rebuild, which is frozen.
 *
 * WHICH MAPS ARE FROZEN. A map whose tracked `ci-reference/build-meta.json` records
 * `builtAt` BEFORE the freeze's `since`. That file is committed, so CI reads the
 * same answer as the laptop. A map built on or after `since` is not frozen, and a
 * map whose build date cannot be read is not frozen either: the failure is a
 * longer red list, never a shorter one.
 *
 * WHAT STAYS RED. Everything else, and above all the byte gate, which rebuilds each
 * map with the engine that drew it and is the estate's regression check on the
 * engine. A freeze file that does not parse, or has no `since`, freezes nothing and
 * says so, as estate_freeze.mjs does.
 *
 * NEVER SILENTLY. Each fault not raised is listed by section and map on one board
 * line and in --json `estateFreeze.notRaised`.
 *
 * tools/prove-red-estate-freeze-board.js falsifies this through status.js itself.
 */
const fs = require('fs');
const path = require('path');

const FILE = 'estate-freeze.json';
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** `<busesDir>/estate-freeze.json`. Absent: `{ on: false }`; unreadable: the same plus a warning. Never throws. */
function readFreeze(busesDir) {
  const file = busesDir ? path.join(busesDir, FILE) : null;
  if (!file || !fs.existsSync(file)) return { on: false };
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    return { on: false, warning: FILE + ' does not parse (' + e.message + ') — the estate is NOT treated as frozen, so every fault is raised.' };
  }
  if (!j || !ISO.test(j.since || '')) return { on: false, warning: FILE + ' has no `since: YYYY-MM-DD` — the estate is NOT treated as frozen, so every fault is raised.' };
  return { on: true, since: j.since };
}

/** The day `<mapDir>/ci-reference/build-meta.json` says the map was built, or null. */
function builtOn(mapDir) {
  try {
    const at = JSON.parse(fs.readFileSync(path.join(mapDir, 'ci-reference', 'build-meta.json'), 'utf8')).builtAt;
    const d = typeof at === 'string' ? at.slice(0, 10) : null;
    return d && ISO.test(d) ? d : null;
  } catch { return null; }
}

/** Is the map in `mapDir` frozen under `freeze`? Unknown build date: no. */
function isFrozenDir(freeze, mapDir) {
  if (!freeze || !freeze.on || !mapDir) return false;
  const d = builtOn(mapDir);
  return !!d && d < freeze.since;
}

/** The names, among `maps` ({ name, dir }), of every frozen map. */
function frozenNames(freeze, maps) {
  return new Set((maps || []).filter(m => isFrozenDir(freeze, m.dir)).map(m => m.name));
}

/**
 * Quality rows, IN PLACE: a REGRESSED row whose sheet sits in a frozen map's
 * ci-reference becomes FROZEN, which no clause counts. Returns what it changed.
 */
function applyToQuality(rows, freeze) {
  const out = [];
  for (const r of rows || []) {
    if (r.status !== 'REGRESSED' || !r.file) continue;
    const dir = path.dirname(path.dirname(r.file));   // <map>/ci-reference/<sheet>.svg -> <map>
    if (path.basename(path.dirname(r.file)) !== 'ci-reference' || !isFrozenDir(freeze, dir)) continue;
    r.status = 'FROZEN';
    r.why = (r.why || []).concat('the sheet is frozen since ' + freeze.since + ' and only the scorer moved; a chore, not red');
    out.push({ section: 'Quality ratchet', map: r.key });
  }
  return out;
}

/** The S6 limit's measurement, IN PLACE: an overdue frozen map moves from `overdue` to `frozen`. */
function applyToS6Limit(m, frozen) {
  if (!m || !m.checked) return [];
  m.frozen = m.overdue.filter(x => frozen.has(x.map));
  m.overdue = m.overdue.filter(x => !frozen.has(x.map));
  return m.frozen.map(x => ({ section: 'S6 limit', map: x.map }));
}

/** The owed-clock pairs past their limit that were held back because their map is frozen. */
function heldOwed(s6, frozen, today = new Date().toISOString().slice(0, 10)) {
  if (!s6 || s6.error !== null || !s6.verdict || !frozen.size) return [];
  const t = s6.today || today;
  return require('./s6_claims.js').owedClock(s6.verdict).filter(o => t > o.due && frozen.has(o.map))
    .map(o => ({ section: 'S6 claims', map: o.map + ' (' + o.id + ')' }));
}

/** The one board line, or null when nothing was held back and the freeze is off and readable. */
function lines(freeze, notRaised) {
  const out = [];
  if (freeze.warning) out.push('  ESTATE FREEZE NOT APPLIED: ' + freeze.warning);
  if (freeze.on) out.push('  ESTATE FROZEN since ' + freeze.since + ' (estate-freeze.json): ' + (notRaised.length
    ? notRaised.length + ' fault(s) whose only remedy is a frozen rebuild or S6 run are reported and NOT red — '
      + notRaised.map(n => '[' + n.section + '] ' + n.map).join(', ')
    : 'no fault was held back.'));
  return out;
}

module.exports = { readFreeze, builtOn, isFrozenDir, frozenNames, applyToQuality, applyToS6Limit, heldOwed, lines, FILE };
