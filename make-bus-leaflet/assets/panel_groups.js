/*
 * panel_groups.js — group the Services list by company, where the sheet has the room.
 *
 * routes.json `panelGroups: "ifRoom"` (draft_town.py only). A hand config says `true`,
 * and a person has seen what the headings cost: each takes about 8 mm of the one panel
 * column, and what stands below them is the Key and then the numbered place list. With
 * `true` on a drafted St Ives (17 December 2026) the list no longer fitted, so a school
 * was on the map by its symbol alone with nothing to say so.
 *
 * So the panel is measured both ways before either is drawn, and the headings stay only
 * when all four hold:
 *   - the Key still ends clear of the footer;
 *   - the numbered list has rows for as many names as it would have without them;
 *   - no note is waiting for the space under the Key (note_place.js), which is refused
 *     rather than drawn over the map when it does not fit.
 *   - every heading fits the column: Corbridge's "Stagecoach Cumbria and North Lancashire /
 *     Stagecoach North East" ran 19 mm off the page, and would need type below 2.4 mm.
 * Grouping is a kindness to the reader; a name is a fact, and a fact wins.
 */
'use strict';

/* The numbered list's own spacing at its defaults (gen_internal.js, THE NUMBERED PLACE
 * INDEX). A drafted town sets no design.placeIndex, so nothing else applies here. */
const SZ = 2.5, PITCH = SZ * 1.36, HEADSZ = 3.4, COLS = 2, MIN_ROWS = 2, CLEAR = 2.0;

function indexRows(panel, footerTop) {
  const R = panel.rhythm;
  const head = panel.endY + R.gapDown(2.9, R.AIR_ABOVE_HEAD, HEADSZ * R.CAP);
  const first = head + R.gapDown(HEADSZ, R.AIR_BELOW_HEAD, SZ * R.CAP);
  const per = Math.floor((footerTop - CLEAR - first) / PITCH) + 1;
  return per >= MIN_ROWS ? per * COLS : 0;
}

/* measure(grouped) draws the panel nowhere and returns what drawServicesPanel() does;
 * `names` is how many labels the map could not place, `heads` each heading's width. -> true to draw the headings. */
function groupsFit({ measure, names, heads, notesWaiting, footerTop }) {
  if (notesWaiting) return false;
  const grouped = measure(true);
  if (grouped.endY > footerTop - CLEAR) return false;
  if (heads.some(w => w > grouped.x1 - grouped.x)) return false;
  return indexRows(grouped, footerTop) >= Math.min(names, indexRows(measure(false), footerTop));
}

module.exports = { groupsFit, indexRows };
