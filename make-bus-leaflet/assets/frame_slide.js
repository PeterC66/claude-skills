'use strict';
/*
 * frame_slide.js — how far the internal sheet's frame slides, at the same scale, to show
 * the whole of a route that never leaves the town (`internalRoads.fitAround.slide`,
 * engine 1.2.22).
 *
 * The frame is fitted to every drawn stop in reach of the anchor, neighbouring villages'
 * stops included, and centred on them. St Ives' 300, its town service, ran off the top of
 * the live sheet and back while the foot of the paper held Fenstanton's stops (Peter,
 * 30 December 2026).
 *
 * CONTRACT. `frameSlide({ slide, proj, atco2ll, RP, anchor, halfKm })` returns
 * `{ dx, dy, routes }`: page mm to add to the fit's offsets, and the routes the slide
 * brings wholly inside. `slide` is what the drafter decided from NaPTAN:
 *   routes  the routes whose every stop is the town's own
 *   keep    the town's own drawn stops (ATCO codes), the last to give way
 *   hold    [lat,lon] points that must stay on the sheet: the hub's square
 * It reads no files. sheet_frame.js calls it, so the complexity gate, the shared-road
 * search, the silent-fault checks and the generator all have the slid frame.
 *
 * WHAT GIVES WAY, IN ORDER. First what is not listed: a neighbouring place's stops, and the
 * river's nearest point. If that is not enough, the town's own stops at the edge, but only
 * where the slid frame shows at least as many of the town's own stops as it did: St Neots' 61
 * dips off the foot of the sheet, and one stop at the top of it kept the whole loop off. Never
 * the anchor's square (halfKm either side), the hub, or a town route already shown whole.
 * A slide brings a route wholly inside or is not made: more of a loop is still a loop cut off.
 * Routes are tried in the order given, each within what the ones before it need, and the
 * frame moves the least that does it.
 */
const { anchorSquare } = require('./fit_set.js');

const LINE_MM = 3;   // a line stays this far inside the edge: half a 6 mm badge, or a shared road's outer lane
const STOP_MM = 1;   // and a stop this far: its dot's 0.8 mm radius and the ring round it

function boxOf(pts) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, x1, y0, y1];
}

function frameSlide({ slide, proj, atco2ll, RP, anchor, halfKm }) {
  const none = { dx: 0, dy: 0, routes: [] };
  if (!slide || !anchor || !(slide.routes || []).length) return none;
  const { XY, MX0, MX1, MY0, MY1 } = proj;
  const inside = ([x, y]) => x >= MX0 && x <= MX1 && y >= MY0 && y <= MY1;
  // The slides that keep a box inside the frame, as [least dx, most dx, least dy, most dy].
  const holds = (pts, room) => { const [x0, x1, y0, y1] = boxOf(pts);
    return [MX0 + room - x0, MX1 - room - x1, MY0 + room - y0, MY1 - room - y1]; };
  // What the frame shows already is never pushed out; standing still is always allowed.
  const still = r => [Math.min(r[0], 0), Math.max(r[1], 0), Math.min(r[2], 0), Math.max(r[3], 0)];
  const meet = (a, b) => [Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.min(a[3], b[3])];

  const least = m => [[m[0], m[1]], [m[2], m[3]]].map(([lo, hi]) => Math.round(Math.max(lo, Math.min(hi, 0)) * 1e6) / 1e6 || 0);
  const own = (slide.keep || []).filter(a => atco2ll[a]).map(a => XY(atco2ll[a]));
  const shows = ([dx, dy]) => own.filter(([x, y]) => inside([x + dx, y + dy])).length;

  // `may` is where the frame may go without losing anything of the town's; `must` lets its edge stops go.
  let must = still(holds([anchor, ...anchorSquare(anchor, halfKm), ...(slide.hold || [])].map(XY), 0));
  const cut = [];
  for (const r of slide.routes) {
    const e = ((RP && RP.routes) || {})[r];
    if (!e || !e.pts || e.pts.length < 2 || e.contStart || e.contEnd) continue;   // not drawn, or runs past the roads fetched
    const pts = e.pts.map(XY);
    if (pts.every(inside)) must = meet(must, still(holds(pts, LINE_MM)));
    else cut.push([r, pts]);
  }
  let may = must;
  for (const p of own) if (inside(p)) may = meet(may, still(holds([p], STOP_MM)));

  const fits = m => m[0] <= m[1] && m[2] <= m[3];
  const routes = [];
  for (const [r, pts] of cut) {
    const need = holds(pts, LINE_MM);
    let got = meet(may, need);
    if (!fits(got)) got = meet(must, need);
    if (!fits(got) || shows(least(got)) < shows([0, 0])) continue;
    may = got; must = meet(must, need); routes.push(r);
  }
  if (!routes.length) return none;
  const [dx, dy] = least(may);
  return { dx, dy, routes };
}

module.exports = { frameSlide, LINE_MM, STOP_MM };
