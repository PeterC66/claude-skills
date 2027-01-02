/*
 * arm_note.js — draws the hand-written `externalNote` under the external
 * radial's legend, as one wrapped paragraph.
 *
 * NOTHING WRITES THIS NOTE AUTOMATICALLY. Until 2 January 2027 a route leading
 * more than one spoke got "A runs as two arms — to Dereham and to Kings Lynn."
 * That is true of any bus that runs THROUGH the town, so it repeated what the
 * badges show and read as if the route split. Peter had it removed. Where a
 * route really does split, say so in `externalNote`.
 *
 * WHY A MODULE. The OA-001 rule is that generator logic goes in a module. It is
 * not in external_primitives.js because that is shared with the PLACE external,
 * and a change there moves the place engine hash for a note places never draw.
 *
 * Pure: the generator hands in its own wrapper, text measure and escaper, so this
 * file measures and wraps exactly as the sheet does and requires nothing.
 */
'use strict';

// Draws the note at (x, y), wrapped to `width` mm, and returns the ink's right
// and bottom edges so the panel can be sized from them.
function drawArmNote({ note, x, y, width, out, wrapMm, measureText, esc }) {
  const lines = wrapMm(note, width, 2.9);
  lines.forEach((ln, i) => out(`<text x="${x}" y="${(y + i * 3.6).toFixed(2)}" font-family="Arial" font-size="2.9" fill="#666">${esc(ln)}</text>`));
  return { maxX: x + Math.max(...lines.map(ln => measureText(ln, 2.9))), maxY: y + (lines.length - 1) * 3.6 + 2 };
}

module.exports = { drawArmNote };
