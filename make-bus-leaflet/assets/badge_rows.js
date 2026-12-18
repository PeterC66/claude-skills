'use strict';
/*
 * badge_rows.js - where the outside sheet puts a spoke's route badges (engine release 4,
 * buses-data plan item 18).
 *
 * A COLUMN THAT DOES NOT FIT WRAPS ACROSS THE LINE. The badges stack hubward from the
 * destination box one pitch apart, and nothing asked whether the spoke was long enough:
 * Kidlington's Oxford spoke, 11 minutes long, carries nine buses, and the seventh to ninth
 * ran through the hub onto the Banbury arm, where they read as buses to Banbury
 * (Cleveleys' Blackpool arm did the same). `fit` is how many badges fit between the first
 * and the hub's clear zone; a longer list is laid in rows of `per` centred on the line,
 * box end first, so every badge stays on its own spoke. A list that fits gets exactly the
 * spots the single column always had. silent_faults.js badge-off-arm refuses a sheet
 * where a badge still lands off its spoke.
 *
 * spokeBadgeSpots({ n, tx, ty, dx, dy, px, py, boff, pitch, t, R0, half }) returns n
 * [x, y] spots in badge order: (tx, ty) the box end, (dx, dy) the unit vector away from
 * the hub, (px, py) its perpendicular, boff the first badge's distance in from the box,
 * pitch the badge spacing, t the spoke's length, R0 the hub's clear radius and half a
 * badge's half-width.
 */
function spokeBadgeSpots({ n, tx, ty, dx, dy, px, py, boff, pitch, t, R0, half }) {
  const fit = Math.max(1, Math.floor((t - boff - (R0 + half)) / pitch) + 1);
  const spots = [];
  if (n <= fit) {
    for (let i = 0; i < n; i++) spots.push([tx - dx * (boff + i * pitch), ty - dy * (boff + i * pitch)]);
    return spots;
  }
  const per = Math.ceil(n / fit);
  for (let j = 0; j * per < n; j++) {
    const len = Math.min(per, n - j * per);
    const ax = tx - dx * (boff + j * pitch), ay = ty - dy * (boff + j * pitch);
    for (let k = 0; k < len; k++) { const o = (k - (len - 1) / 2) * pitch; spots.push([ax + px * o, ay + py * o]); }
  }
  return spots;
}

module.exports = { spokeBadgeSpots };
