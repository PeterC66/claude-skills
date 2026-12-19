/* design.exitRowsMax (buses-data plan, the fifth sample, 1 December 2026): at most
 * `max` destination rows at one exit of the internal sheet. East Farleigh's west exit
 * stacked five, "to Tunbridge Wells", "to Pembury", "to Five Oak Green", "to Larkfield"
 * and "to Kings Hill", each with its badges, down the frame edge. Above the cap the
 * rows served by fewest routes become one last row, its badges together and its caption
 * "to A, B & more" (or "to A & B"); the external sheet names every destination. The
 * drafter sets it; absent or not an integer of at least 2, `groups` is left as it is.
 *
 * `groups` is gen_internal.js's list of { label, ms } rows for one exit cluster, in
 * the order they were met; it is changed in place and returned. */
function capExitRows(groups, max) {
  if (!Number.isInteger(max) || max < 2 || groups.length <= max) return groups;
  const rank = groups.map((g, i) => ({ g, i })).sort((a, b) => b.g.ms.length - a.g.ms.length || a.i - b.i);
  const keep = new Set(rank.slice(0, max - 1).map(x => x.g));
  const rest = groups.filter(g => !keep.has(g)), names = rest.map(g => g.label).filter(Boolean);
  const label = names.length <= 2 ? names.join(' & ') : names.slice(0, 2).join(', ') + ' & more';
  const merged = { label: label || null, ms: rest.flatMap(g => g.ms) };
  groups.splice(0, groups.length, ...groups.filter(g => keep.has(g)), merged);
  return groups;
}

/* A RIBBON SPREADS ONE EXIT INTO TWO (engine release 4, Streetly). A styled family's
 * lanes are set apart by their widths, so where it leaves the frame beside a route on
 * another family the cut points can fall more than the cluster distance apart and split
 * one exit into two clusters, each with its own "to Birmingham" row and both crowding
 * one stretch of edge. Two clusters within twice that distance that print the same
 * "to X" are one exit and merge, but only where a styled family's route is in either,
 * so a sheet without one is untouched. Gap devices never merge. Returns a new list;
 * each cluster is an array of events {r, cut:{p:[x,y]}, label, gap}. */
function mergeSharedExits(clusters, { styled, dist }) {
  const out = clusters.map(c => c.slice());
  const cen = c => { let x = 0, y = 0; for (const m of c) { x += m.cut.p[0]; y += m.cut.p[1]; } return [x / c.length, y / c.length]; };
  const labs = c => new Set(c.filter(m => m.label).map(m => m.label));
  for (let merged = true; merged;) {
    merged = false;
    outer: for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j], ab = a.concat(b);
      if (!ab.some(m => styled(m.r)) || ab.some(m => m.gap)) continue;
      const la = labs(a); if (![...labs(b)].some(l => la.has(l))) continue;
      const pa = cen(a), pb = cen(b); if (Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) >= 2 * dist) continue;
      out[i] = ab; out.splice(j, 1); merged = true; break outer;
    }
  }
  return out;
}

/* A ROW READS IN THE ORDER OF THE LANES BENEATH IT (engine 1.2.14, buses-data plan
 * item 21). A row of badges was laid out left to right in draw order, whatever order the
 * lanes reached the frame in, and Peter found Forton's rows at both ends of its A6 bundle
 * reading 40, 41, 42, 940, 941 over lanes reading the other way. Where the exit is through
 * the top or bottom of the frame (the cluster's outward vector `dx, dy` mostly vertical)
 * each row is sorted by the x at which its route's ink meets the frame: the cut point,
 * which is already on the route's lane, or for a ribbon member the nearest point of its
 * own drawn parallel within 4 mm (`ink`, r -> polylines), since a ribbon's members share
 * one lane and so one cut. A row through a side of the frame runs across lanes stacked
 * the other way, so it keeps its order. Ties keep it too. Changes `groups` in place. */
function inkX(m, ink) {
  const p = m.cut.p; let best = 4, bx = p[0];
  for (const pl of (ink && ink[m.r]) || []) for (let i = 0; i + 1 < pl.length; i++) {
    const a = pl[i], b = pl[i + 1], vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2)) : 0;
    const cx = a[0] + vx * t, cy = a[1] + vy * t, d = Math.hypot(p[0] - cx, p[1] - cy);
    if (d < best) { best = d; bx = cx; }
  }
  return bx;
}
function orderRowsByInk(groups, { dx, dy, ink }) {
  if (Math.abs(dy) <= Math.abs(dx)) return groups;
  for (const g of groups) {
    const keyed = g.ms.map((m, i) => ({ m, i, x: inkX(m, ink) }));
    keyed.sort((a, b) => (Math.abs(a.x - b.x) > 1e-6 ? a.x - b.x : a.i - b.i));
    g.ms = keyed.map(k => k.m);
  }
  return groups;
}

module.exports = { capExitRows, mergeSharedExits, orderRowsByInk };
