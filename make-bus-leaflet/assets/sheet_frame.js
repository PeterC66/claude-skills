'use strict';
/*
 * sheet_frame.js - the internal sheet's map frame, in one place (engine release 3,
 * buses-data plan item 19).
 *
 * WHY THIS IS A MODULE. complexity_score.js decides whether a town is too crowded to
 * draw, and until this release it counted congestion (K5, D5) over the whole matched
 * length of every route, not over the part the sheet shows: a place could be refused
 * for a knot of buses drawn off the paper. On 17 December 2026 a 2 km clip round the
 * anchor, standing in for the frame, took 12 of 27 refused sample places out of RED.
 * The gate now clips to THE frame, and so that the gate and the sheet cannot disagree,
 * gen_internal.js draws with the same function: `frameFrom` is the fit and projection
 * that used to sit inline in gen_internal.js, and `internalFrame` derives its inputs
 * from a routes.json and an S2 folder the way gen_internal.js derives them.
 *
 * test/sheet_frame.test.js runs gen_internal.js on the fixtures and checks that the
 * viewport it prints (EDITOR_KEYS=1) is the one internalFrame computes.
 *
 * Exports:
 *   fixedOrientation(DESIGN)   design.fixedOrientation -> degrees or null (moved here
 *                              verbatim from gen_internal.js; it throws as it did)
 *   internalFooter(RJ)         { PUB, notes, opts }: the internal sheet's footer notes
 *                              and the footerPlateTop/footerBand options
 *   frameFrom({...})           { fit, proj }: fitSet, partnerBoxFit, projection, in the
 *                              order gen_internal.js has always called them, then the
 *                              slide (frame_slide.js) where fitAround.slide asks for one
 *   internalFrame({ RJ, dir }) { XY, MX0, MX1, MY0, MY1, inFrame(ll) } for an S2 folder,
 *                              or null when the frame cannot be worked out
 */
const fs = require('fs');
const path = require('path');
const { footerPlateTop } = require('./footer.js');
const { fitSet } = require('./fit_set.js');
const { frameSlide } = require('./frame_slide.js');
const { projection } = require('./projection.js');
const { internalRoadsConfig } = require('./internal_roads_config.js');
const { partnerBoxFit } = require('./complexity_ladder.js');
const page = require('./page.js');

// design.fixedOrientation: see the long note where gen_internal.js reads it.
function fixedOrientation(DESIGN) {
  const raw = DESIGN.fixedOrientation;
  if (raw == null) return null;                       // auto — the default path
  if (typeof raw === 'string') {
    const w = raw.trim().toLowerCase();
    if (w === 'auto') return null;                    // explicit opt-out, same as absent
    if (w === 'north') return 0;
    if (w !== '' && Number.isFinite(Number(w))) return Number(w);
    throw new Error(`design.fixedOrientation: "${raw}" is not understood. `
      + 'Use "north", "auto", or a number of degrees (0 = north up).');
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  throw new Error(`design.fixedOrientation must be "north", "auto" or a number — got ${JSON.stringify(raw)}.`);
}

// The internal sheet's footer: its two notes and the options footerPlateTop() and
// footerBand() take. The plate's top is the frame's bottom (design.footerSafe), so the
// frame depends on it. See gen_internal.js for `checkedAt` and `publicSheet`.
function internalFooter(RJ) {
  const DESIGN = RJ.design || {};
  const CHECKED_AT = RJ.checkedAt ? ` (${RJ.checkedAt})` : '';
  const PRINT_SAFE = DESIGN.printSafe === false ? null : (DESIGN.printSafe != null ? +DESIGN.printSafe : 5);
  const PUB = page.publicSheet(RJ);
  const notes = [PUB ? PUB.sources : RJ.unreviewedDraft ? page.DRAFT_SOURCES_NOTE : `Routes & stops: UK Bus Open Data Service, cross-checked at bustimes.org${CHECKED_AT}, Open Government Licence v3.0.`,
    PUB ? `${PUB.osmCredit} Stop positions are approximate. ${PUB.checkTimes}`
      : 'Places: © OpenStreetMap contributors (ODbL). Stop positions are approximate; check live times at bustimes.org.'];
  const opts = { notes, safe: PRINT_SAFE,
    url: DESIGN.sheetUrl || null, qr: DESIGN.sheetQr === false ? null : (DESIGN.sheetQr || { mm: 14 }),
    sheetVersion: PUB ? PUB.stamp : DESIGN.sheetVersion || null,
    ...(DESIGN.sheetUrlLabel !== undefined ? { urlLabel: DESIGN.sheetUrlLabel } : {}) };
  return { PUB, notes, opts };
}

// Which stops the frame is fitted to, then lat/lon -> page mm. Exactly the calls
// gen_internal.js made inline before this release, in the same order.
function frameFrom({ routes, atco2ll, IR, ICFG, RP, PREFIX, ANCHOR, ZOOM, OV, DESIGN,
                     FIXED_ORIENTATION, FOOTER_SAFE, FOOTER_PLATE_TOP, refuse, say }) {
  const fit = fitSet({ routes, atco2ll, ir: IR, intownCfg: ICFG, routePaths: RP, prefix: PREFIX, anchor: atco2ll[ANCHOR] });
  const stopPts = partnerBoxFit({ PBOX: DESIGN.partnerBox, atco2ll, refuse, say, core: fit.stopPts.length }) || fit.stopPts;
  const project = ov => projection({ stopPts, atco2ll, ANCHOR, IR, ZOOM, OV: ov, FIXED_ORIENTATION,
                                     FOOTER_SAFE, FOOTER_PLATE_TOP, DESIGN });
  let proj = project(OV);
  // fitAround.slide: the same scale, moved to show the whole of a route that never leaves
  // the town (frame_slide.js). A viewport a person froze is left where they put it.
  const FA = IR && IR.fitAround;
  if (FA && FA.slide && !OV.viewport) {
    const by = frameSlide({ slide: FA.slide, proj, atco2ll, RP, anchor: atco2ll[ANCHOR],
                            halfKm: FA.minHalfKm != null ? FA.minHalfKm : 0.5 });
    if (by.routes.length) {
      const v = proj.viewport;
      proj = project(Object.assign({}, OV, { viewport: Object.assign({}, v, { offX: v.offX + by.dx, offY: v.offY + by.dy }) }));
      say(`frame: moved ${by.dx.toFixed(1)} mm across and ${by.dy.toFixed(1)} mm down to show the whole of ${by.routes.join(', ')}.`);
    }
  }
  return { fit, stopPts, proj };
}

function readJson(dir, name) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch (e) { return null; }
}

// The frame a routes.json would be drawn in, from the S2 folder it would be drawn from.
// `overrides` is the town's overrides.json object when there is one (its `internal`
// block can rotate or freeze the fit). Returns null when the inputs are not there:
// no anchor in atco2ll, no routes, or an internalRoads town without its road files.
function internalFrame({ RJ, dir, overrides }) {
  const DESIGN = Object.assign({}, RJ.design || {});
  const atco2ll = readJson(dir, 'atco2ll.json');
  const routes = readJson(dir, 'routes_intown_atco.json') || readJson(dir, 'routes_atco.json');
  const ANCHOR = RJ.anchor || '0500HSTIV002';   // gen_internal.js's default: St Ives, the first map
  if (!atco2ll || !routes || !ANCHOR || !atco2ll[ANCHOR]) return null;
  const IR = internalRoadsConfig(RJ);
  let RP = null, ICFG = {};
  if (IR) {
    RP = readJson(dir, 'routes_paths.json');
    if (!RP) return null;
    ICFG = readJson(dir, 'intown_cfg.json') || {};
  }
  const OV = ((overrides || readJson(dir, 'overrides.json') || {}).internal) || {};
  const FOOTER_SAFE = DESIGN.footerSafe !== false;
  const FOOTER_PLATE_TOP = footerPlateTop(internalFooter(RJ).opts);
  const ZOOM = Object.assign({ corePct: 1.0, comp: 1.0 }, RJ.internalZoom || {});
  const PREFIX = RJ.atcoPrefix || String(ANCHOR).replace(/\d+$/, '');
  const { proj } = frameFrom({ routes, atco2ll, IR, ICFG, RP, PREFIX, ANCHOR, ZOOM, OV, DESIGN,
    FIXED_ORIENTATION: fixedOrientation(DESIGN), FOOTER_SAFE, FOOTER_PLATE_TOP,
    refuse: m => { throw new Error(m); }, say: () => {} });
  const { XY, MX0, MX1, MY0, MY1 } = proj;
  const inFrame = ll => { const [x, y] = XY(ll); return x >= MX0 && x <= MX1 && y >= MY0 && y <= MY1; };
  return { XY, MX0, MX1, MY0, MY1, inFrame, viewport: proj.viewport };
}

module.exports = { fixedOrientation, internalFooter, frameFrom, internalFrame };
