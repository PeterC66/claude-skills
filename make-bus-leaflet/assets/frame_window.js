/*
 * frame_window.js — the drawn window S6 reads on a DRAFTED town: the frame, not the
 * ATCO block (buses-data plan "Every English town, unattended", T6, 2026-11-30).
 *
 * routes_intown_atco.json is what S2 hands the generator, and on a hand-built town it
 * is also what the sheet draws, because the town's ATCO prefix is the town. A town
 * drafted by draft_town.py (T3 on) declares `coreRadiusKm` in intown_cfg.json, and
 * there the two part company: its prefix is the anchor's whole ATCO block, which
 * derive_intown keeps entire, while the generator frames the sheet by distance
 * (`internalRoads.fitAround`, fit_set.js, the same radius) and cuts every line where
 * it leaves the frame. Read as the drawn window, the file put 84 to 102 "drawn" stops
 * on Chudleigh Knighton's 39, Ferndown's X6 and Perranarworthal's 36 -- HARD, on
 * sheets that draw a dozen -- and picked Chudleigh Knighton's 508's edge stop from a
 * stretch of block the sheet never shows, a "drawn the wrong way" about nothing.
 *
 * So on a drafted town verify_report.js's S-3, S-5 and S-5b read the window this
 * returns: the same derivation (derive_intown.js deriveIntown), with a stop core only
 * when it is within coreRadiusKm of the anchor whatever its code, and derive_intown's
 * own one-stop buffer and maxEdgeKm cap for the edge.
 *
 * IT IS THE FRAME'S LEAST EXTENT, and each check has to read the bound that keeps it
 * true. The printed frame is wider than the circle, since the map is fitted to its
 * box, so a stop inside this window is drawn but a stop outside it may be drawn too.
 * "Too many stops" and the direction check's edge read this window; "nothing to
 * draw" and the orphan check read the file. Read from the circle, "nothing to draw"
 * went HARD on Ferndown's 704 (first stop 1.23 km out) and Rudloe's X31 (1.41 km),
 * both drawn on their sheets. tools/prove-s6-checks.js case 1c holds both halves.
 *
 * Returns null for a town with no coreRadiusKm -- every hand-built map -- which then
 * reads routes_intown_atco.json exactly as before.
 */
'use strict';
const { deriveIntown } = require('./derive_intown');

/**
 * @param {object} a
 * @param {object} a.intownCfg  intown_cfg.json (coreRadiusKm, anchor, buf, maxEdgeKm)
 * @param {object} a.full       routes_full_atco.json
 * @param {object} a.ll         atco2ll.json
 * @param {object|null} a.jw    journey_weights.json, when the build has one
 * @returns {null|{coreRadiusKm:number, anchor:string, window:object, isCore:function}}
 */
function frameWindow({ intownCfg, full, ll, jw = null }) {
  const cfg = intownCfg || {};
  const km = +cfg.coreRadiusKm || 0;
  if (!(km > 0) || !cfg.anchor || !ll || !ll[cfg.anchor] || !full) return null;
  const { intown: window, isCore } = deriveIntown(full, ll, cfg, { jw, frameOnly: true });
  return { coreRadiusKm: km, anchor: cfg.anchor, window, isCore };
}

module.exports = { frameWindow };
