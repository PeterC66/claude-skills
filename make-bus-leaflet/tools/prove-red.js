#!/usr/bin/env node
/*
 * prove-red.js — break the engine on purpose, and check the tests notice.
 *
 * WHY THIS FILE EXISTS. "A green check that has never been seen to go red proves
 * nothing" is written into this project's own memory, and it has been paid for
 * more than once: a drift gate that could not run for six weeks, a verify job
 * blind to its own fixture, a board that printed every row correctly and exited
 * 127. A brand-new test suite is exactly the thing that looks like proof and is
 * not. So the suite ships with the falsification alongside it.
 *
 * WHAT IT DOES. Copies assets/ to a scratch directory, then for each mutation
 * below: applies one deliberate edit, runs one test file against the mutated
 * copy (via ENGINE_DIR — see test/_engine.js), and expects that run to FAIL.
 * A mutation the suite does not notice is reported as SURVIVED and exits 1.
 *
 * Nothing under assets/ is touched. Every file there is vendored into the portal
 * and compared by status.js, so an edit in place would surface as portal drift.
 *
 * Run it from make-bus-leaflet:
 *     npm run test:prove-red
 *     node tools/prove-red.js --keep      leave the scratch copy for inspection
 *     node tools/prove-red.js --baseline-only
 *                                         run the baseline and stop: is this tree
 *                                         fit to be mutated at all? Seconds rather
 *                                         than minutes, and the arm the harness
 *                                         drives end to end
 *     node tools/prove-red.js --census-only
 *                                         ask only whether every hashed engine
 *                                         file is named by a mutation (OA-625)
 *     node tools/prove-red.js --file gen_internal.js [--file render.js ...]
 *                                         only the mutations that break the named
 *                                         engine file(s), stale anchors included,
 *                                         and only their suites' baseline. The
 *                                         whole run outlasts a 600 s tool timeout,
 *                                         so an unattended run checks what it
 *                                         edited this way and leaves the rest to
 *                                         gates.yml (2026-10-17, sched-adhoc-1735)
 *
 * THREE OUTCOMES, THREE EXIT CODES (buses-data OA-353). 0 every mutation was
 * caught; 1 the harness RAN and found a hole — a mutation survived, or an anchor
 * is stale; 2 the harness DID NOT RUN, because the baseline was red and not one
 * mutation was attempted, or a --file named no mutation's file. Until 2026-09-14 the third shared the second's exit
 * code and printed one ordinary-looking line, so a day of switched-off coverage
 * read exactly like a day of ordinary failure. See tools/lib/baseline.js.
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { scratchDir } = require('../assets/scratch');
const { EXIT_FOUND_A_HOLE, EXIT_DID_NOT_RUN, checkBaseline, stopLines, readyLine } = require('./lib/baseline');

const SK = path.join(__dirname, '..');
const ASSETS = path.join(SK, 'assets');
const KEEP = process.argv.includes('--keep');
const BASELINE_ONLY = process.argv.includes('--baseline-only');
/* --file, repeatable. undefined is a --file with nothing after it, which must
 * refuse rather than quietly select nothing. */
const ONLY_FILES = process.argv.flatMap((a, i) => a === '--file' ? [process.argv[i + 1]] : []);
/* --keep means the scratch is EVIDENCE: switch off scratch.js's exit sweep, or
 * the paths printed below would name directories that no longer exist. */
if (KEEP) require('../assets/scratch').keepScratch();

/* Each mutation names the file it breaks, the exact text it replaces, what it
 * replaces it with, and the test file that is supposed to object. `find` must
 * appear exactly once in the file — an anchor that matches twice or not at all
 * is a mutation that did not do what it says, which would report a false green
 * just as loudly as the bug it is hunting. */
const MUTATIONS = [
  // projection.js - extracted 2026-08-27 from gen_internal.js. Measured the same
  // day, SIX of its branches are taken by no committed map at all: overrides
  // rotationDeg, design.fixedOrientation, footerSafe:false, the three-zone
  // fisheye, a frozen viewport, and the classic model itself. The byte gate
  // certifies none of them.
  { suite: 'projection.test.js', file: 'projection.js',
    what: 'design.fixedOrientation stops outranking internalRoads.rotationDeg, so the top-level key silently loses',
    find: "  else if(FIXED_ORIENTATION!=null) theta = -FIXED_ORIENTATION*Math.PI/180; // design.fixedOrientation",
    to: "  else if(false) theta = -FIXED_ORIENTATION*Math.PI/180; // design.fixedOrientation" },

  { suite: 'projection.test.js', file: 'projection.js',
    what: 'the published rotation loses its sign, so feeding it back as fixedOrientation mirrors the sheet',
    find: "  const APPLIED_ROTATION_DEG = -theta*180/Math.PI;",
    to: "  const APPLIED_ROTATION_DEG = theta*180/Math.PI;" },

  { suite: 'projection.test.js', file: 'projection.js',
    what: 'a frozen viewport is ignored, so hand-placed stops drift on the next data refresh',
    find: "  if(OV.viewport){ ({minX,maxX,minY,maxY,sc,offX,offY}=OV.viewport); }",
    to: "  if(false){ ({minX,maxX,minY,maxY,sc,offX,offY}=OV.viewport); }" },

  { suite: 'projection.test.js', file: 'projection.js',
    what: 'footerSafe:false keeps the short frame, so the escape hatch stops being one',
    find: "    : 205;",
    to: "    : 192.16;" },

  { suite: 'projection.test.js', file: 'projection.js',
    what: 'the three-zone fisheye collapses to a single band, and midKm/outerComp do nothing',
    find: "  const R1  = (IR && IR.focus.midKm!=null)     ? IR.focus.midKm/111.32 : null;",
    to: "  const R1  = null;" },

  { suite: 'projection.test.js', file: 'projection.js',
    what: 'a detail lens forgets its configured radius and always uses the default',
    find: "    R: (z.radiusKm!=null?z.radiusKm:0.5)/111.32,",
    to: "    R: 0.5/111.32," },

  { suite: 'projection.test.js', file: 'projection.js',
    what: 'the footer gap is not rounded, so the frame bottom carries float noise',
    find: "    ? Math.round((FOOTER_PLATE_TOP - (DESIGN.footerGap!=null?DESIGN.footerGap:3.0))*100)/100",
    to: "    ? (FOOTER_PLATE_TOP - (DESIGN.footerGap!=null?DESIGN.footerGap:3.0)) + 0.001" },

  // svg_primitives.js - extracted 2026-08-27 from gen_internal.js. Measured the
  // same day: seven of the 18 maps with an internal sheet draw a stadium badge,
  // so the SHAPE change is well covered by the byte gate. Two things are not.
  // design.badgeFit is false on ZERO maps, so the opt-out is a dark branch; and
  // gk() emits nothing unless EDITOR_KEYS=1, which no byte gate sets.
  // design.routeTags (buses-data OA-551): opt-in, so no byte gate sees it.
  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'routeTags stops being opt-in, so every map ships tagged route ink and an estate rebuild is owed',
    find: "(RT===true && (kind==='route'||kind==='shared'))",
    to: "((kind==='route'||kind==='shared'))" },
  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'a shared section loses its member, so dimming one route would dim the whole corridor',
    find: "String(key).split('/').pop()",
    to: "String(key)" },
  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'the badge is never wrapped, so clicking a Services row cannot dim the other badges',
    find: "const tagOpen=r=>{ if(RT===true)",
    to: "const tagOpen=r=>{ if(false)" },

  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'the badgeFit opt-out stops working, so a town that asked for plain discs gets stadiums anyway',
    find: "    if(!BFIT) return rad;",
    to: "    if(false) return rad;" },

  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'the 0.3mm inset goes, so X31 - the widest shipped three-character key - turns into a pill on four maps',
    find: "    return (w <= 2*rad-0.3) ? rad : w/2 + 0.35*rad;",
    to: "    return (w <= 2*rad) ? rad : w/2 + 0.35*rad;" },

  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'badgeXWs takes the first route\'s extra rather than the widest, so a bundle reserves too little',
    find: "  const badgeXWs = (list,rad)=> BFIT ? Math.max(0,...list.map(r=>badgeXW(r,rad))) : 0;",
    to: "  const badgeXWs = (list,rad)=> BFIT ? (list.length?badgeXW(list[0],rad):0) : 0;" },

  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'the badge measures the route KEY rather than the label printed in it, so a relabelled route is sized wrong',
    find: "    const w = FONT.textWidth(blab(r), rad, true);   // font-size == rad, Arial Bold",
    to: "    const w = FONT.textWidth(String(r), rad, true);   // font-size == rad, Arial Bold" },

  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'a bundled stack hangs downward from the line instead of straddling it, so half of it sits on the route',
    find: "    const pitch=rad*2+0.5, y0=y-(uniq.length-1)/2*pitch;",
    to: "    const pitch=rad*2+0.5, y0=y;" },

  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'the stack half-height forgets the outermost disc, so labels are allowed to sit on top of it',
    find: "    return {h:(uniq.length-1)/2*pitch + rad, xw};",
    to: "    return {h:(uniq.length-1)/2*pitch, xw};" },

  // OA-024. Both of the two above were ANCHOR-stale the moment badgeStack started
  // deduping, and the harness said so rather than quietly passing 152 of 154 — which
  // is the whole reason its verdict separates "stale" from "caught".
  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'the stack dedupes by route KEY rather than by printed label, so a bundled 301 family prints 301 three times',
    find: "    for(const r of list){ const t=blab(r); if(!seen.has(t)){ seen.add(t); uniq.push(r); } }",
    to: "    for(const r of list){ const t=r; if(!seen.has(t)){ seen.add(t); uniq.push(r); } }" },

  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'the dedupe keeps the LAST member of a duplicate group, so the stack takes a follower colour instead of the leader',
    find: "    for(const r of list){ const t=blab(r); if(!seen.has(t)){ seen.add(t); uniq.push(r); } }",
    to: "    for(const r of list){ const t=blab(r); const i=uniq.findIndex(u=>blab(u)===t); if(i>=0) uniq[i]=r; else { seen.add(t); uniq.push(r); } }" },

  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'gk stops escaping the key, so a feature named with an ampersand writes invalid SVG in editor mode',
    find: "  const gk=(kind,key,inner)=> EDK ? `<g data-kind=\"${kind}\" data-key=\"${esc(key)}\">${inner}</g>`",
    to: "  const gk=(kind,key,inner)=> EDK ? `<g data-kind=\"${kind}\" data-key=\"${key}\">${inner}</g>`" },

  // NOT here, and deliberately: a mutation that deletes badgeStack's one-element
  // fast path SURVIVES, because it is an optimisation and not a branch — with one
  // member y0 collapses to y and (n-1)/2*pitch to 0, so the general loop draws the
  // same bytes. Measured 2026-08-27 at four radii. Leaving an equivalent mutant in
  // this list would teach the next reader to write a test for a difference that
  // does not exist.
  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'the badge text shrinks to fit instead of the disc growing - the fix that was rejected for breaking the 2.4mm legibility floor',
    find: "    out(`<text x=\"${x}\" y=\"${y}\" font-family=\"Arial\" font-weight=\"bold\" font-size=\"${(rad).toFixed(2)}\" fill=\"${TXT[r]||'#fff'}\" text-anchor=\"middle\" dominant-baseline=\"central\">${esc(blab(r))}</text>`);",
    to: "    out(`<text x=\"${x}\" y=\"${y}\" font-family=\"Arial\" font-weight=\"bold\" font-size=\"${(Math.min(rad, rad*2*rad/Math.max(1,hw*2))).toFixed(2)}\" fill=\"${TXT[r]||'#fff'}\" text-anchor=\"middle\" dominant-baseline=\"central\">${esc(blab(r))}</text>`);" },
  // linear_features.js - extracted 2026-08-27 from gen_internal.js. Every branch
  // MEASURED the same day by instrumenting the module and running all 18 maps
  // that have an internal sheet. Covered by the byte gate: projected geometry
  // (11 maps), hide (7), railStitch/railMerge/chequer (6 each), plain stroke
  // (10). DARK - no committed map takes them: the segments/points/move
  // overrides, minSegLen (every railway map takes the chequer, which sets it to
  // 0), a dashed feature (only canal has a dash and no town has a canal), and
  // ties (the chequer sets ties:false, and all six railway maps take it).
  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: "the town style stops outranking the chequer preset, so a per-feature colour is silently ignored",
    find: "    return Object.assign({}, base, mid, own);",
    to: "    return Object.assign({}, base, own, mid);" },

  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: "the whole-feature nudge is dropped, so overrides.move does nothing",
    find: "    if(dx||dy) segs = segs.map(s=>s.map(p=>[p[0]+dx,p[1]+dy]));",
    to: "    if(false) segs = segs.map(s=>s.map(p=>[p[0]+dx,p[1]+dy]));" },

  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: "railStitch chains any two ways that touch, so the St Neots station throat folds back on itself again",
    find: "        if(turnAt(m, jn) > maxTurn) continue;",
    to: "        if(false) continue;" },

  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: "the start-to-start join measures its turn one vertex early again, so a double track folds into a hairpin",
    find: "cands.push([A.slice(1).reverse().concat(B), A.length-1]);",
    to: "cands.push([A.slice(1).reverse().concat(B), A.length-2]);" },

  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: "railMerge keeps every trimmed stretch, so short floating fragments survive",
    find: "      if(kept.some(k=>ptToPoly(p,k)<=tol)){ if(segLen(run)>=minRun) runs.push(run); run=[]; }",
    to: "      if(kept.some(k=>ptToPoly(p,k)<=tol)){ if(run.length) runs.push(run); run=[]; }" },

  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: "railMerge stops trimming and keeps a partly-coincident siding whole, re-doubling the main line",
    find: "    for(const r of runs) kept.push(dropCollinear(r, 0.02));",
    to: "    if(runs.length) kept.push(s);" },

  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: "a feature hidden by override is drawn anyway - every place sheet gets its river back",
    find: "    if(featOv(f).hide) return;",
    to: "    if(false) return;" },

  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: "minSegLen stops dropping the short crossover stubs, so the junction throat splays again",
    find: "      segs = segs.filter(s=>s.length>1 && segLen(s)>=st.minSegLen);",
    to: "      segs = segs.filter(s=>s.length>1);" },

  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: "a dashed feature takes a round cap again, so its gaps fuse into a scalloped solid line",
    find: "      const cap = st.dash ? 'butt' : 'round';",
    to: "      const cap = 'round';" },

  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: "the first cross-tie is drawn at the segment start rather than half a pitch in, so ties pile up at every vertex",
    find: "        for(let dd=step*0.5; dd<L; dd+=step){ const cx=x0+(x1-x0)*dd/L, cy=y0+(y1-y0)*dd/L;",
    to: "        for(let dd=0; dd<L; dd+=step){ const cx=x0+(x1-x0)*dd/L, cy=y0+(y1-y0)*dd/L;" },
  // label_placer.js - extracted 2026-08-27 from gen_internal.js. MEASURED the
  // same day across all 18 maps with an internal sheet: the WHOLE v1 placer is
  // dark. Every map runs v2, so the eight-candidate search, the manual-offset
  // path, the icon-box relaxation and the give-up return are taken by no
  // committed map at all, and this suite is the only thing that covers them.
  // Covered by the byte gate: the v2 branch (18), reserve (18), the v2 queue
  // (17), inkOnWhite (13, all of which darken at least one colour).
  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "the collision test stops being inclusive, so two labels may touch edge to edge",
    find: "  const hit=(b,o)=>!(b[2]<o[0]||b[0]>o[2]||b[3]<o[1]||b[1]>o[3]);",
    to: "  const hit=(b,o)=>!(b[2]<=o[0]||b[0]>=o[2]||b[3]<=o[1]||b[1]>=o[3]);" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "a label stops being allowed to sit beside its own symbol, so every POI name jumps a candidate",
    find: "  const overlaps=(b,skip)=>placed.some(o=>o!==skip && hit(b,o));",
    to: "  const overlaps=(b,skip)=>placed.some(o=>hit(b,o));" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "the icon-relaxation pass counts the icons after all, so it can never find anywhere the first pass did not",
    find: "  const overlapsNoIcons=(b)=>placed.some(o=>!iconBoxes.has(o) && hit(b,o));",
    to: "  const overlapsNoIcons=(b)=>placed.some(o=>hit(b,o));" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "reserve stops telling the v2 solver, so v2 places labels over ink v1 would have dodged",
    find: "    if(LAB && labToo!==false) LAB.block([x0,y0,x1,y1],tag);}",
    to: "    ;}" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "a manual label offset goes back through de-collision, so a hand-placed name moves",
    find: "    if(lov && lov.offset){                       // manual label placement (skip de-collision)",
    to: "    if(false){                       // manual label placement (skip de-collision)" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "the second pass that relaxes the icon boxes is dropped, so a label with nowhere clear of a symbol is lost",
    find: "    if(!chosen && iconBoxes.size){             // nowhere clear of the symbols: fall back to",
    to: "    if(false){             // nowhere clear of the symbols: fall back to" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "the page bound stops applying, so a name at the frame edge runs off the paper or into the panel",
    find: "    const onPage=b=>!(IR && (b[0]<1 || b[2]>MX1+2));   // keep labels on the page / off the panel",
    to: "    const onPage=b=>true;   // keep labels on the page / off the panel" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "v1 overlaps rather than give up, which is the trade the placer exists to refuse",
    find: "    if(!chosen){ return false; }                // give up rather than overlap",
    to: "    if(!chosen){ chosen=[x+2.6,y+0.9,'start']; }                // give up rather than overlap" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "a queued v2 label loses its own-icon exclusion, so the solver treats its own symbol as an obstacle",
    find: "      at:[x,y], text, size:sz, fill:col, italic, own:self||null,",
    to: "      at:[x,y], text, size:sz, fill:col, italic, own:null," },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "the ink floor stops being applied, so a pale route colour prints as unreadable type again",
    find: "    let f = 1, out = hex;",
    to: "    let f = 1, out = hex; if(true) return hex;" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "the darkening scales one channel, so a pale route label changes hue instead of getting darker",
    find: "  const _scaleHex = (hex,f) => '#' + [1,3,5].map(i=>{",
    to: "  const _scaleHex = (hex,f) => '#' + [1,3,5].map((i,j)=>{ if(j) return hex.substr(i,2);" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "the darkening loop loses its bound, so an unreachable floor hangs the build instead of returning",
    find: "    for(let i=0; i<40 && 1.05/(relLum(out)+0.05) < floor; i++){ f *= 0.93; out = _scaleHex(hex, f); }",
    to: "    for(let i=0; i<8 && 1.05/(relLum(out)+0.05) < floor; i++){ f *= 0.93; out = _scaleHex(hex, f); }" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: "the per-call contrast floor is ignored in favour of the design key",
    find: "    const floor = (min!=null) ? min : INK_MIN_CONTRAST;",
    to: "    const floor = INK_MIN_CONTRAST;" },
  // fit_set.js - extracted 2026-08-27 from gen_internal.js. Exactly ONE of the 20
  // committed maps (Ramsey) reaches the off-path rule, and it is the map the rule
  // was written for, so the byte diff certifies this block on a single data point.
  // Every branch below except that one is dark to it.
  { suite: 'fit_set.test.js', file: 'fit_set.js',
    what: 'the three-survivor floor goes, so a broken road match quietly refits the map to whatever is left',
    find: "    if (far.length && near.length >= 3) {",
    to: "    if (far.length) {" },

  { suite: 'fit_set.test.js', file: 'fit_set.js',
    what: 'the off-path distance halves, and stops the map legitimately draws fall out of the fit',
    find: "  const OFFPATH = ir.fitMaxOffPath != null ? ir.fitMaxOffPath : 1500;",
    to: "  const OFFPATH = ir.fitMaxOffPath != null ? ir.fitMaxOffPath : 750;" },

  { suite: 'fit_set.test.js', file: 'fit_set.js',
    what: 'fitMaxOffPath:0 stops disabling the rule, so a town has no escape hatch',
    find: "  if (OFFPATH > 0 && psegs.length) {",
    to: "  if (psegs.length) {" },

  { suite: 'fit_set.test.js', file: 'fit_set.js',
    what: 'an explicit empty fitExtra falls through to extraCore, so a decision reads as an absence',
    find: "  const xc = new Set(ir.fitExtra || ICFG.extraCore || []);",
    to: "  const xc = new Set(ICFG.extraCore || ir.fitExtra || []);" },

  { suite: 'fit_set.test.js', file: 'fit_set.js',
    what: 'distance to a segment is measured to its ends, so a stop beside a long line reads as far away',
    find: "  let t = (px*bx + py*by) / L2; t = Math.max(0, Math.min(1, t));",
    to: "  let t = (px*bx + py*by) / L2; t = t < 0.5 ? 0 : 1;" },

  { suite: 'fit_set.test.js', file: 'fit_set.js',
    what: 'the classic model starts fitting the town core only, and every classic map reframes',
    find: "    for (const r in routes) for (const a of routes[r]) if (atco2ll[a]) stopPts.push(atco2ll[a]);",
    to: "    for (const r in routes) for (const a of routes[r]) if (atco2ll[a] && a.startsWith(prefix)) stopPts.push(atco2ll[a]);" },

  // fitAround, the drafter's frame (buses-data plan T3, 2026-11-29). No committed map
  // sets it, so the byte gate cannot see any of these: the suite is all there is.
  { suite: 'fit_set.test.js', file: 'fit_set.js',
    what: 'fitAround goes back to the prefix, so Cheddleton is a junction at 50 m again and Matlock loses its bus station',
    find: "    if (FA ? kmBetween(anchor, atco2ll[a]) <= FA.radiusKm : (a.startsWith(prefix) || xc.has(a))) stopPts.push(atco2ll[a]);",
    to: "    if (a.startsWith(prefix) || xc.has(a)) stopPts.push(atco2ll[a]);" },

  { suite: 'fit_set.test.js', file: 'fit_set.js',
    what: 'the anchor and its square are left out of the fit, so the bus station can land on the footer line (Folkestone) or under the panel (Nailsworth)',
    find: "  const around = FA ? [anchor, ...anchorSquare(anchor, FA.minHalfKm != null ? FA.minHalfKm : 0.5), ...inc] : [];",
    to: "  const around = [];" },

  { suite: 'fit_set.test.js', file: 'fit_set.js',
    what: 'the square is a point, so a village frame collapses round its handful of stops and the anchor touches the edge',
    find: "  const dLat = halfKm / 111.32, dLon = halfKm / (111.32 * Math.cos(anchor[0] * Math.PI / 180));",
    to: "  const dLat = 0, dLon = 0;" },

  { suite: 'fit_set.test.js', file: 'fit_set.js',
    what: 'the off-path rule throws the anchor square away with the far stops, so a broken match also loses the anchor',
    find: "      stopPts.length = 0; stopPts.push(...near, ...around);",
    to: "      stopPts.length = 0; stopPts.push(...near);" },

  { suite: 'derive_intown.test.js', file: 'derive_intown.js',
    what: 'coreRadiusKm is ignored, so a drafted town is its ATCO block again and its bus station is not in town',
    find: "const CORER=(cfg.coreRadiusKm||0)*1000;",
    to: "const CORER=0;" },

  { suite: 'derive_intown.test.js', file: 'derive_intown.js',
    what: 'coreRadiusKm has no edge, so a stop 3 km out is in town and the frame swallows the neighbour',
    find: "  || (CORER>0 && !!ANC && !!ll[a] && distM(a)<=CORER);",
    to: "  || (CORER>0 && !!ANC && !!ll[a]);" },

  // poi_select.js - extracted 2026-08-27 from gen_internal.js. Unlike
  // strict_guards this block IS covered by the byte gate: measured, every
  // optional branch is exercised by at least one committed map. These six guard
  // the properties that turn on ORDER and on thresholds, which the 20 maps
  // certify only by accident of what happens to be committed today.
  // buses-data OA-165: exactly ONE committed map carries a label offset on a sheet
  // that is schematised (High Wycombe Aldi), so the byte gate holds this rule by
  // one place's data; the mutation holds it by the rule.
  // exit_rows.js -- design.exitRowsMax, East Farleigh's five stacked exit rows (buses-data plan, fifth sample).
  { suite: 'exit_rows.test.js', file: 'exit_rows.js',
    what: 'the cap is never applied, so East Farleigh stacks five "to" rows down one edge again',
    find: "  if (!Number.isInteger(max) || max < 2 || groups.length <= max) return groups;",
    to: "  return groups;" },
  { suite: 'exit_rows.test.js', file: 'exit_rows.js',
    what: 'the rows kept are the first met rather than the ones most routes share',
    find: "b.g.ms.length - a.g.ms.length || a.i - b.i",
    to: "a.i - b.i" },
  { suite: 'exit_rows.test.js', file: 'exit_rows.js',
    what: 'the merged row names every destination, so the caption runs on as long as the rows it replaced',
    find: "names.slice(0, 2).join(', ') + ' & more'",
    to: "names.join(', ')" },
  // landmark_rule.js -- the drafter's landmark rule (buses-data plan T5).
  { suite: 'landmark_rule.test.js', file: 'landmark_rule.js',
    what: 'the walking limit is never applied, so a place a kilometre from any stop is drawn as if a bus served it',
    find: "    if (d > walk) { leftOff.push({ p, reason: 'far', m: Math.round(d) }); continue; }",
    to: "" },
  { suite: 'landmark_rule.test.js', file: 'landmark_rule.js',
    what: 'a place OpenStreetMap marks closed is drawn anyway',
    find: "  if (former.length && (",
    to: "  if (false && (" },
  { suite: 'landmark_rule.test.js', file: 'landmark_rule.js',
    what: "an open supermarket is left off because the building was once a carpet shop (Huntingdon's Food Warehouse)",
    find: "  if (former.length && (",
    to: "  if (former.length && (true || " },
  { suite: 'landmark_rule.test.js', file: 'landmark_rule.js',
    what: 'a place whose end date is a bare year is closed on 1 January of it',
    find: "e < today.slice(0, e.length);",
    to: "e <= today;" },
  { suite: 'landmark_rule.test.js', file: 'landmark_rule.js',
    what: 'the landmarks depend on the day the sheet is drawn, not the day it prints',
    find: "(Number.isNaN(t) ? now : new Date(t))",
    to: "now" },
  { suite: 'landmark_rule.test.js', file: 'landmark_rule.js',
    what: 'the budget is spent on ADMISSION, so a symbol that finds no clear spot still takes its slot (High Wycombe drew 12 under a cap of 30)',
    find: "      if (why) refused.set(p, why); else refused.delete(p);",
    to: "      if (why) refused.set(p, why); else { refused.delete(p); inCell.set(key(x, y), (inCell.get(key(x, y)) || 0) + 1); placed++; }" },
  { suite: 'landmark_rule.test.js', file: 'landmark_rule.js',
    what: 'ties are broken by input order, not OpenStreetMap id, so two runs over one pull can draw different places',
    find: "  kept.sort((a, b) => b.lmScore - a.lmScore || idKey(a) - idKey(b));",
    to: "  kept.sort((a, b) => b.lmScore - a.lmScore);" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: "the schematic honours a geographic label offset again, and puts Aldi's name on the route 27 line",
    find: "  if(!label || notToScale !== 'schematic') return label || null;",
    to: "  return label || null;" },

  // buses-data OA-522: an opt-in symbol gives way to route ink, badges and other symbols.
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'only a pub gives way, so a railway station sits on the bundle over a route badge again (High Wycombe 104)',
    find: "const isOptInSymbol = (cat) => Object.prototype.hasOwnProperty.call(CAT_SWITCH, cat);",
    to: "const isOptInSymbol = (cat) => cat === 'pub';" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'an opt-in symbol whose own spot is clear is moved anyway',
    find: "  if (free(x, y)) return [x, y];",
    to: "" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'an opt-in symbol with no clear spot is carried a millimetre past its reach instead of being left off',
    find: "for (let r = 1; r <= reach + 1e-9; r += 1) {",
    to: "for (let r = 1; r <= reach + 1 + 1e-9; r += 1) {" },

  // buses-data OA-559: a named opt-in symbol with no clear spot is not left off with its name.
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a named opt-in symbol with no clear spot is left off with its name again (Beaconsfield The Chiltern, Ely The High Flyer)',
    find: "const at = named ? clearSpot(",
    to: "const at = false ? clearSpot(" },

  // 2026-10-04: the second look seated two pubs on the X3 ribbon at Godmanchester Co-op Cambridge Road v1.30.
  { suite: 'poi_select.test.js', file: 'gen_internal.js',
    what: 'design.strandedOnInk:false is ignored, so a pub is seated across the ribbon on a map that refused it (Godmanchester v1.30)',
    find: "free:LMR ? lmFree : DESIGN.strandedOnInk===false ? optInInkFree : optInFree,",
    to: "free:LMR ? lmFree : optInFree," },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a stranded symbol is seated wherever it fits, whatever label it costs (March lost Aldi and Heron Foods)',
    find: "(x, y) => free(x, y) && safe(ctx, e, x, y), reach)",
    to: "(x, y) => free(x, y), reach)" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'unseats() forgets the labels a box costs, so every stranded symbol passes its trial',
    find: "const lost = [...before].filter(id => !after.has(id));",
    to: "const lost = [];" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'unseats() ignores whether its own name seats, so a pub with a symbol and no name passes',
    find: "if (req && !after.has(String(req.id))) lost.push(String(req.id));",
    to: "" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: "a customer's must pub is moved or left off like any other",
    find: "const givesWay = (p, o) => isOptInSymbol(p.cat) && p.tier !== 'must' && !(o && (o.pos || o.move));",
    to: "const givesWay = (p, o) => isOptInSymbol(p.cat) && !(o && (o.pos || o.move));" },

  // buses-data OA-523: a symbol is pushed off the town-centre square and its name.
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: "a symbol is pushed off the town-centre square sideways only, so March's town hall sits on the name again",
    find: "      if (i === 0) s.x -= m; else if (i === 1) s.x += m; else if (i === 2) s.y -= m; else s.y += m;",
    to: "      if (i === 0) s.x -= m; else if (i === 1) s.x += m;" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a pinned, hand-placed symbol is pushed off the square like any other',
    find: "    if (s.pinned) continue;\n    for (const [x0, y0, x1, y1] of boxes) {",
    to: "    for (const [x0, y0, x1, y1] of boxes) {" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the same shop under two spellings stops collapsing, so Tesco and Tesco Extra print twice 39 m apart',
    find: "  if(x.includes(y) || y.includes(x)) return d < 60;",
    to: "  if(x.includes(y) || y.includes(x)) return d < 6;" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'excludeName narrows to industrial, so a town cannot drop a named shop again',
    find: "pois=pois.filter(p=>!exRe.test(p.name)); }",
    to: "pois=pois.filter(p=>p.cat!=='industrial'||!exRe.test(p.name)); }" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'an unnamed industrial estate is kept, and prints the words "Industrial Estate" at nothing',
    find: "  pois = pois.filter(p => p.cat!=='industrial' || !!(p.name && p.name!=='Industrial Estate'));",
    to: "  pois = pois.filter(p => p.cat!=='industrial' || !!p.name);" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a green named literally "Park" survives, naming nothing',
    find: "  pois = pois.filter(p=> !(p.cat==='park' && (p.name==='Park'||!p.name)));",
    to: "  pois = pois.filter(p=> !(p.cat==='park' && !p.name));" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the per-town tidy rules stop being applied, so a town cannot shorten a name at all',
    find: "    for(const [re,to] of TIDY) p.name = p.name.replace(re,to);",
    to: "    for(const [re,to] of TIDY) p.name = p.name;" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a category that is off stops defaulting to miss, so allotments and estates appear on every town that has any',
    find: "    return (!!sw && !categoryOn(POI, sw)) || (!!notKept && notKept.has(p));",
    to: "    return (!!notKept && notKept.has(p));" },

  /* buses-data OA-517, Peter's landmark precedence of 2026-09-29: the customer's
   * switch, then a per-place tier, then the map's own switch, then the default.
   * One mutation per edge of that order, each caught by its own OA-517 test. */
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a tier stops beating the map\'s switch, so High Wycombe Aldi loses Tannery Road Ind Est again',
    find: "  const ruleFor = p => { const a = answer(p); return a ? rule(a.v) : defaultRule(p); };",
    to: "  const ruleFor = p => { const a = answer(p); return offHere(p) ? { tier: 'miss', as: null } : a ? rule(a.v) : defaultRule(p); };" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the customer\'s OFF switch stops beating a tier, so a pub they switched off comes back on our must',
    find: "      if(SW[CAT_SWITCH[c[0]]] === false) continue;\n",
    to: "" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the customer\'s ON switch stops beating industrialKeep, so estates they asked for stay off',
    find: "  if(SW.industrial !== true){",
    to: "  if(true){" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the customer\'s switch is folded into our exclude and not kept apart, so no tier can tell theirs from ours',
    find: "    out.customerSwitch = Object.fromEntries(OPT_IN_CATS.filter((c) => typeof sw[c] === 'boolean').map((c) => [c, sw[c]]));\n",
    to: "" },

  /* OA-500, the 28 September review. Default-on has to be switchable OFF, the
   * default-off categories have to stay off, and the four new always-drawn
   * categories and the museum tag each need a test that objects to losing them. */
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'poi.exclude stops switching a category off, so a town cannot turn its pubs off',
    find: "  if (Array.isArray(P.exclude) && P.exclude.includes(cat)) return false;",
    to: "" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'pubs and stations go back to being off by default',
    find: "const DEFAULT_ON_CATS = ['pubs', 'stations'];",
    to: "const DEFAULT_ON_CATS = [];" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'post offices come on by default, which the review put in B',
    find: "const DEFAULT_ON_CATS = ['pubs', 'stations'];",
    to: "const DEFAULT_ON_CATS = ['pubs', 'stations', 'postoffices'];" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'switching a default-on category off writes no exclude, so the default puts it straight back',
    find: "        if (now(c)) exc.push(c);",
    to: "" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'amenity=museum is read no longer, so a drafted town loses its museums again',
    find: "  if(t.tourism==='museum'||t.amenity==='museum') return ['museum', t.name||'Museum'];",
    to: "  if(t.tourism==='museum') return ['museum', t.name||'Museum'];" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'hospitals are fetched and dropped again',
    find: "  if(t.amenity==='hospital')  return ['hospital', t.name||'Hospital'];",
    to: "" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'an arts centre is not a theatre',
    find: "  if(t.amenity==='theatre'||t.amenity==='arts_centre') return ['theatre', t.name||'Theatre'];",
    to: "  if(t.amenity==='theatre') return ['theatre', t.name||'Theatre'];" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the new categories go ABOVE the old ones, so a college tagged as a sports centre changes category',
    find: "  if(t.leisure==='sports_centre'||t.leisure==='fitness_centre') return ['leisure', t.name||'Leisure'];",
    to: "  if(t.amenity==='college') return ['college', t.name||'College'];\n  if(t.leisure==='sports_centre'||t.leisure==='fitness_centre') return ['leisure', t.name||'Leisure'];" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a station prints its bare town name, which reads as a place label on that town\'s own sheet',
    find: "  return /\\b(station|halt|parkway)\\b/i.test(name) ? name : name + ' Station';",
    to: "  return name;" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a pub name is seated with everything else, so it competes with the supermarket for the same space',
    find: "  return p && p.cat === 'pub' ? -1 : 0;",
    to: "  return 0;" },

  { suite: 'poi_pull_query.test.js', file: 'draft_town.py',
    what: 'the unattended drafter stops asking for tourism=museum',
    find: '  way["tourism"="museum"]({box});\n',
    to: '' },

  { suite: 'poi_pull_query.test.js', file: 'overpass-pois.txt',
    what: 'the town pull template stops asking for cinemas and colleges',
    find: 'community_centre|theatre|arts_centre|cinema|college|university|post_office|townhall)$"](52.308,-0.100,52.345,-0.045);\n  way',
    to: 'community_centre|theatre|arts_centre|post_office|townhall)$"](52.308,-0.100,52.345,-0.045);\n  way' },

  /* poi_select.js OA-340, 2026-09-14 — pubs, the second opt-in category. The
   * property the opt-in form was CHOSEN for is that a town which has not asked
   * renders byte-identical, so the first mutation is the one that matters: it is
   * +116 named symbols across the estate, on pages where 98 labels already do
   * not fit. The second is subtler — a 'Pub' fallback reads as a NAME to
   * OA-238's nameless default, so a bare glyph nobody chose reaches the page
   * wearing a label to get past the rule that exists to stop it. */
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a nameless pub falls back to the word "Pub", which walks it past the nameless-miss default',
    find: "  if(t.amenity==='pub') return ['pub', t.name||''];",
    to: "  if(t.amenity==='pub') return ['pub', t.name||'Pub'];" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a pub stops printing its name, so the category delivers a glass symbol and no Wetherspoon',
    find: "const AUTO_NAMED_CATS = ['shop','leisure','school','park','community','allotments','pub','station'];",
    to: "const AUTO_NAMED_CATS = ['shop','leisure','school','park','community','allotments','station'];" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'C15: a drafted row that cannot fit "not shown" keeps its via, and T6 refuses the town',
    find: "    return bare === sub ? [sub] : [sub, bare];",
    to: "    return [sub];" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: "engine 1.2.7: Winscombe's 62 is titled with all three names and runs to the paper's edge",
    find: "true) <= right ? title : parts[0]+' – '+parts[2];",
    to: "true) <= right ? title : title;" },

  // Engine 1.2.11: a subtitle the 2.4 mm floor cannot fit wraps (Ramsey's 301, 18 December 2026).
  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: "engine 1.2.11: Ramsey's 301 subtitle is never wrapped and runs 19.8 mm off the sheet",
    find: "    if(x + w <= right || size*(right-x)/w >= 2.4) return {lines:[sub], size:subFit(routeKey, sub, x, size, right)};",
    to: "    return {lines:[sub], size:subFit(routeKey, sub, x, size, right)};" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'engine 1.2.11: a subtitle a shrink would fit is wrapped instead, so sheets that drew before move',
    find: "    if(x + w <= right || size*(right-x)/w >= 2.4) return",
    to: "    if(x + w <= right) return" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'engine 1.2.11: a wrapped row in an operator-grouped panel does not push the rows below it down',
    find: "        lastSubY=py+3.0+_gextra; py+=_gextra;",
    to: "        lastSubY=py+3.0+_gextra;" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'engine 1.2.11: a wrapped row in a plain panel does not push the rows below it down',
    find: "    lastSubY=py+3.0+_sextra; py+=_sextra;",
    to: "    lastSubY=py+3.0+_sextra;" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'engine 1.2.11: a subtitle is wrapped by words alone, so a line can end on its " · "',
    find: "    for(const part of String(sub).split(' · ')){",
    to: "    for(const part of String(sub).split(' ')){" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: "engine 1.2.11: a part too long for a line is broken where it falls, so Ramsey's day list reads \"Thu,\" / \"Sat)\"",
    find: "      if(cur) { lines.push(cur); cur = ''; }",
    to: "" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the Key loses its pub row, so the sheet draws a symbol nothing on the page explains',
    find: "  if(pois.some(p=>p.cat==='pub')) key.push(['pub','Pub']);",
    to: "" },

  { suite: 'icons.test.js', file: 'icons.js',
    what: 'the pub glyph is unreachable while its colour stays, so the category ships as a plain dot',
    find: "    case 'pub':         // a tapered pint glass, its head separated from the beer",
    to: "    case 'pub-unreachable': // a tapered pint glass, its head separated from the beer" },

  /* OA-453, 2026-09-26 — stations, the third opt-in, guarded the pub's way:
   * the opt-in itself, the blank fallback, the miniature exclusion, the name,
   * the Key row and the glyph each have a mutation their own test must catch. */
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a nameless station falls back to "Station", which walks it past the nameless-miss default',
    find: "  if((t.railway==='station'||t.railway==='halt') && t.station!=='miniature') return ['station', stationName(t.name)];",
    to: "  if((t.railway==='station'||t.railway==='halt') && t.station!=='miniature') return ['station', stationName(t.name)||'Station'];" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a miniature park railway is drawn as a station',
    find: "(t.railway==='station'||t.railway==='halt') && t.station!=='miniature') return",
    to: "(t.railway==='station'||t.railway==='halt')) return" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a station stops printing its name, so the sheet says *a station* and never which',
    find: "const AUTO_NAMED_CATS = ['shop','leisure','school','park','community','allotments','pub','station'];",
    to: "const AUTO_NAMED_CATS = ['shop','leisure','school','park','community','allotments','pub'];" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the Key loses its station row, so the sheet draws a train nothing on the page explains',
    find: "  if(pois.some(p=>p.cat==='station')) key.push(['station','Railway station']);",
    to: "" },

  { suite: 'icons.test.js', file: 'icons.js',
    what: 'the station glyph is unreachable while its colour stays, so the category ships as a plain dot',
    find: "    case 'station':     // a train seen head on: solid cab with a knocked-out",
    to: "    case 'station-unreachable': // a train seen head on: solid cab with a knocked-out" },

  /* 2026-09-27 — the town POI pull must ask for what poi.include can switch on.
   * Beaconsfield switched pubs on and has them only from a one-off top-up; a
   * fresh pull from either query would have brought back none. One mutation per
   * dropped line, in both copies of the query, and one for a category added to
   * classify() that no pull asks for. */
  { suite: 'poi_pull_query.test.js', file: 'overpass-pois.txt',
    what: 'the town pull template stops asking for pub nodes, so poi.include: ["pubs"] draws nothing',
    find: '  node["amenity"="pub"](52.308,-0.100,52.345,-0.045);\n',
    to: '' },

  { suite: 'poi_pull_query.test.js', file: 'overpass-pois.txt',
    what: 'the town pull template stops asking for allotment areas, so poi.include: ["allotments"] draws nothing',
    find: '  way["landuse"="allotments"](52.308,-0.100,52.345,-0.045);\n',
    to: '' },

  { suite: 'poi_pull_query.test.js', file: 'draft_town.py',
    what: 'the unattended drafter stops asking for pubs',
    find: '  way["amenity"="pub"]({box});\n',
    to: '' },

  { suite: 'poi_pull_query.test.js', file: 'draft_town.py',
    what: 'the unattended drafter stops asking for stations, as it never did before 2026-09-27',
    find: '  node["railway"~"^(station|halt)$"]({box});\n',
    to: '' },

  { suite: 'poi_pull_query.test.js', file: 'poi_select.js',
    what: 'the engine gains a switchable category that no pull asks for',
    find: "const OPT_IN_CATS = ['allotments', 'pubs', 'stations', 'postoffices', 'industrial'];",
    to: "const OPT_IN_CATS = ['allotments', 'pubs', 'stations', 'postoffices', 'industrial', 'cafes'];" },

  /* poi_select.js OA-338, 2026-09-13. The three arms of sameThing() and the
   * label rule behind them. Two of these guard a THRESHOLD and one guards the
   * set itself, which is derived from classify() rather than typed -- the
   * mutation below is what stops that derivation being quietly replaced by a
   * literal that happens to agree today. */
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'two DIFFERENT names collapse again when close, so Boots 24 m from Superdrug leaves the St Neots sheet as it did for months',
    find: "  return false;",
    to: "  return d < 60;" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the same-name radius widens to a chain\'s spacing, so four Boots in Wisbech and five libraries in High Wycombe draw as one again',
    find: "  if(a.name === b.name) return d < 250;",
    to: "  if(a.name === b.name) return d < 25000;" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the label rule widens back over the symbol-only categories, so an unnamed town hall silently leaves the sheet',
    find: "  const noName = p => (AUTO_NAMED_CATS.includes(p.cat) ? unnamed(p.name) : !p.name);",
    to: "  const noName = p => unnamed(p.name);" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a category label counts as a name again, so an unnamed sports centre prints the word "Leisure" and merges with every other one',
    find: "function unnamed(name){ return !name || CATEGORY_LABELS.has(name); }",
    to: "function unnamed(name){ return !name; }" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'classify goes back to discarding the real library name, so a town draws one library however many it has',
    find: "  if(t.amenity==='library')   return ['library', t.name||'Library'];",
    to: "  if(t.amenity==='library')   return ['library','Library'];" },

  // poi_select.js applyTiers - the must / may / miss classification, added
  // 2026-08-31 (OA-202). NOT covered by the byte gate in any degree: no
  // committed map carried a `poi.tiers` block on the day it was written, so the
  // 20-map diff certifies only that an absent block changes nothing. These five
  // are the entire cover for what it does when present, and three of them guard
  // properties whose failure mode is SILENCE rather than a wrong sheet.
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a "miss" is kept instead of dropped, so the answer the customer gave is inverted',
    find: "    if(r.tier === 'miss') continue;                // never drawn, never reserved",
    to: "    if(r.tier === 'missing') continue;                // never drawn, never reserved" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a "must" stops being marked, so the tier reaches the placer as an ordinary label',
    find: "    if(r.tier === 'must') p.tier = 'must';",
    to: "    if(r.tier === 'MUST') p.tier = 'must';" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a rename is accepted and then not applied, so the customer\'s own name never prints',
    find: "    if(r.as) p.name = r.as;                        // a rename REPLACES the identity",
    to: "    if(false) p.name = r.as;                        // a rename REPLACES the identity" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'an unmatched key is reported as matched, so a classification that did nothing looks applied',
    find: "    report.unknownTierKeys = Object.keys(TIERS).filter(k=>!used.has(k));",
    to: "    report.unknownTierKeys = [];" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a colliding rename is not reported, so two POIs quietly share one override key',
    find: "    report.renameCollisions = dup;",
    to: "    report.renameCollisions = [];" },

  /* poi_select.js OA-250 item 2, 2026-09-21 — a tier that matched and was then
   * culled by the sheet. EVERY ONE OF THESE FIVE IS INVISIBLE TO THE BYTE GATE,
   * without exception and not merely in degree: the whole subject is a place
   * that draws nothing. Delete culledAfterTiers() outright and all nine
   * committed internal sheets still reproduce byte for byte — measured on
   * 2026-09-21, where the change that added it moved zero bytes on all nine.
   * These mutations are the entire cover for it. */
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the tier key is not stamped onto the POI, so a classified place the sheet culls can no longer be named at all - the exact silence OA-250 item 2 is about',
    find: "    if(a){ used.add(a.key); p.tierKey = a.key; }",
    to: "    if(a){ used.add(a.key); }" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'an osm:<type>/<id> answer is never looked up, so one place of a same-name pair cannot be answered without the other (OA-250 step 2)',
    find: "  if(p.osm && own('osm:' + p.osm))",
    to: "  if(false && p.osm && own('osm:' + p.osm))" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the key reported is the RENAMED one, so whoever wrote the answer is sent looking for a key that is not in their config',
    find: "    else byKey.set(p.tierKey, { key: p.tierKey, why: reason, must: p.tier === 'must' });",
    to: "    else byKey.set(p.tierKey, { key: p.cat + ':' + p.name, why: reason, must: p.tier === 'must' });" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a `hide` the customer wrote themselves is reported as a fault, so the message cries wolf about the one cull that is an answer working',
    find: "    if(!reason || reason === 'hide') continue;",
    to: "    if(!reason) continue;" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the musts stop sorting first, so on High Wycombe the three answers that matter fall outside the six the line prints and are never seen',
    find: "  out.sort((a,b) => (b.must - a.must) || 0);       // stable: insertion order within a tier",
    to: "  out.sort(() => 0);       // stable: insertion order within a tier" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the tail is printed rather than counted, so the build message becomes the 31-key paragraph the cap exists to prevent',
    find: "    + culled.slice(0,6).map(c => '\"'+c.key+'\" ('+where(c)+(c.must?', a \"must\"':'')+')').join(', ')",
    to: "    + culled.map(c => '\"'+c.key+'\" ('+where(c)+(c.must?', a \"must\"':'')+')').join(', ')" },

  /* poi_select.js OA-234 and OA-238, landed together 2026-09-04 inside OA-229's
   * rollout. All four failure modes here are SILENCE — a POI that is deleted, one
   * that is drawn when nobody asked, a shared key nobody is told about, and a town
   * overriding the default without saying so. Only the third has any byte-gate
   * cover at all, and only on the two sheets that lose a symbol; the rest is
   * these four mutations. */
  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'the no-name arm loses its distance bound, so the second unnamed chemist in a town is deleted at any distance - no candidate, no chooser row, no key, no error (OA-234, re-anchored by OA-338)',
    find: "  if(unnamed(a.name) || unnamed(b.name)) return d < 60;",
    to: "  if(unnamed(a.name) || unnamed(b.name)) return true;" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a nameless POI defaults to drawn again, so a bare glyph nobody chose takes a full 4.2mm box on three towns (OA-238)',
    find: "  const defaultRule = p => ({ tier: noName(p) || offHere(p) ? 'miss' : 'may', as: null });",
    to: "  const defaultRule = p => ({ tier: offHere(p) ? 'miss' : 'may', as: null });" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'two candidates sharing one key are not reported, which is the collision OA-234 made reachable and nothing downstream can hold',
    find: "    report.duplicateCandidateKeys = dupK;",
    to: "    report.duplicateCandidateKeys = [];" },

  { suite: 'poi_select.test.js', file: 'poi_select.js',
    what: 'a town that overrides the nameless default is not named, so a sheet disagreeing with the default does it in silence',
    find: "    report.namelessKeptByTier = pois.filter(p => !p.name && explicit(p) && ruleFor(p).tier !== 'miss')",
    to: "    report.namelessKeptByTier = [].filter(p => !p.name && explicit(p) && ruleFor(p).tier !== 'miss')" },

  // gate_lib.js staleInputs — the OA-225 guard. It sits in FRONT of both rollouts'
  // UP-TO-DATE fast path, so a mutation that makes it silent does not degrade a
  // warning, it restores the exact silence that shipped route 20 into High Wycombe's
  // Services panel with no line on the map. Two of the three break it in the SAFE
  // direction (it stops accusing) and one in the dangerous one (it accuses a build
  // that is in step) — a guard wired this far forward has to be falsified both ways.
  { suite: 'stale_inputs.test.js', file: 'gate_lib.js',
    what: 'the clock comparison stops being strict, so an S2 committed inside its own S4 run reads as stale',
    find: "    if (at && at > startedAt) out.push({ stage: st, was: null, now: sx.latest, how: 'timestamp' });",
    to: "    if (at && at >= startedAt) out.push({ stage: st, was: null, now: sx.latest, how: 'timestamp' });" },

  { suite: 'stale_inputs.test.js', file: 'gate_lib.js',
    what: 'the exact signal stops accusing, so a recorded basedOn that no longer matches passes silently',
    find: "      if (basedOn[st] !== sx.latest) out.push({ stage: st, was: basedOn[st], now: sx.latest, how: 'basedOn' });",
    to: "      if (false) out.push({ stage: st, was: basedOn[st], now: sx.latest, how: 'basedOn' });" },

  { suite: 'stale_inputs.test.js', file: 'gate_lib.js',
    what: 'only the geometry stage is asked, so a moved CONFIG rolls forward unremarked',
    find: "  for (const st of ['S2', 'S3']) {",
    to: "  for (const st of ['S2']) {" },

  // pick_route_colour.js — OA-226 moved WHERE it reads from and what it does with a
  // route the sheet does not draw. The first of these breaks it in the direction the
  // row was explicit about: the DEFAULT must go on reading ci-reference, because
  // scoring against the artwork that actually ships is the reason it read the golden
  // master in the first place, and that reason is easy to lose to the fix.
  { suite: 'pick_route_colour.test.js', file: 'pick_route_colour.js',
    what: 'the default source drifts to the half-built run folder, and the tool stops scoring against what ships',
    find: "  routes: source(args['routes-json'], S3, 'routes.json'),",
    to: "  routes: source(args['routes-json'], S3 || stageDir('S3'), 'routes.json')," },

  { suite: 'pick_route_colour.test.js', file: 'pick_route_colour.js',
    what: 'a route with no colour is treated as one that has one, which is the refusal the row is about',
    find: "const isNew = !(route in PALETTE);",
    to: "const isNew = false;" },

  { suite: 'pick_route_colour.test.js', file: 'pick_route_colour.js',
    what: 'a shared edge stops being direction-free, so a route running the other way down a street reads as never touching it',
    find: "const edgeKey = (e) => { const [a, b] = String(e).split('>'); return a < b ? a + '|' + b : b + '|' + a; };",
    to: "const edgeKey = (e) => { const [a, b] = String(e).split('>'); return a + '|' + b; };" },

  /* OA-304 widened the comparison pool from the two WET feature types to every
   * drawn linear feature. The mutations below are the four ways to undo it, and the
   * first is the bug as it actually shipped: the tool offered Wisbech #E69F00
   * against an A47 stroked #e6a532 and reported having measured "1 drawn
   * watercourse". This direction needs mutating more than most, because the failure
   * is one-directional — a missing pool member can only make a candidate look
   * BETTER than it is, so the tool never produces a finding you would notice. */
  { suite: 'pick_route_colour.test.js', file: 'pick_route_colour.js',
    what: 'the pool narrows back to the wet features, so a road or a railway is ink the tool cannot see',
    find: "  .filter((f) => (geo[f.key] || []).length)",
    to: "  .filter((f) => (f.type === 'river' || f.type === 'canal') && (geo[f.key] || []).length)" },

  { suite: 'pick_route_colour.test.js', file: 'pick_route_colour.js',
    what: 'near-neutral furniture joins the pool, so a #333333 railway casing knocks out half the palette on lightness',
    find: "let features = declared.filter((f) => chromaOf(f.colour) >= 8);",
    to: "let features = declared.slice();" },

  { suite: 'pick_route_colour.test.js', file: 'pick_route_colour.js',
    what: 'the legacy river fallback fires on an EMPTY POOL again, so a town drawing a road and no river gets a phantom river',
    find: "if (!(RJ.features || []).length) {",
    to: "if (!features.length) {" },

  { suite: 'pick_route_colour.test.js', file: 'pick_route_colour.js',
    what: 'the copied stroke table drifts from gen_internal.js by one digit — the fault that let it hold two of the five types',
    find: "railway: '#333333', road: '#8c8c8c', generic: '#999999' };",
    to: "railway: '#333333', road: '#8c8c8d', generic: '#999999' };" },

  // strict_guards.js - extracted 2026-08-27 from two copies in gen_internal.js
  // and gen_boarding.js. The byte gate runs with the flag UNSET and no committed
  // map refuses anything, so none of this file is reachable from it; these four
  // are the whole of what keeps the refusal contract honest.
  { suite: 'strict_guards.test.js', file: 'strict_guards.js',
    what: 'refusals become fatal by default, and the byte gate turns red over fixtures that legitimately warn',
    find: "const STRICT_GUARDS = process.env.STRICT_GUARDS === '1';",
    to: "const STRICT_GUARDS = process.env.STRICT_GUARDS !== '0';" },

  { suite: 'strict_guards.test.js', file: 'strict_guards.js',
    what: 'only one trailing newline is stripped, so a caller that added two gets a blank line in the middle of the report',
    find: '  while (t.length && t.charAt(t.length - 1) === NL) t = t.slice(0, -1);',
    to: '  if (t.length && t.charAt(t.length - 1) === NL) t = t.slice(0, -1);' },

  { suite: 'strict_guards.test.js', file: 'strict_guards.js',
    what: 'the banner says "guard" however many refused - the plural branch is the one a real run takes',
    find: "    + (count === 1 ? '' : 's') + ' ' + tail + NL);",
    to: "    + '' + ' ' + tail + NL);" },

  { suite: 'strict_guards.test.js', file: 'strict_guards.js',
    what: 'the module ends the run itself, taking the decision away from callers that end differently on purpose',
    find: '  return true;' + String.fromCharCode(10) + '}' + String.fromCharCode(10) + String.fromCharCode(10) + 'module.exports',
    to: '  process.exitCode = 1;' + String.fromCharCode(10) + '  return true;' + String.fromCharCode(10) + '}' + String.fromCharCode(10) + String.fromCharCode(10) + 'module.exports' },
  { suite: 'quality_metrics_spokes.test.js', file: 'quality_metrics.js',
    what: 'a repeat on a different spoke goes back to being scored (OA-169 reverted)',
    find: '  m.duplicateLabelsNet = m.duplicateLabels - (m.duplicateAcrossSpokes || 0);',
    to: '  m.duplicateLabelsNet = m.duplicateLabels;' },

  { suite: 'quality_metrics_spokes.test.js', file: 'quality_metrics.js',
    what: 'the spoke split escapes its scope and forgives duplicates on an INTERNAL sheet too',
    find: "  const isExternal = base === 'external';",
    to: '  const isExternal = true;' },

  { suite: 'quality_metrics_spokes.test.js', file: 'quality_metrics.js',
    what: 'a label equidistant between two spokes is called unambiguous anyway',
    find: '    return (seq !== null && second - nearest >= capHeight) ? seq : null;',
    to: '    return seq;' },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'a re-wrapped label goes back to reading as a lost one (OA-171 reverted)',
    find: '  return parts && parts.length >= 2 ? parts : null;',
    to: '  return null;' },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'a re-wrap is accepted on merely REUSING the words, not reconstructing the name',
    find: '      if (!present.has(chunk)) continue;',
    to: '      if (!newLabels.some(l => normLabel(l).includes(chunk))) continue;' },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'the sheet-version stamp goes back to counting as a lost label',
    find: '  /^(Valid from .*|Map v[\\d.]+(?: · .*)?|Map version v?[\\d.]+|(?:build|Draft|Preview) v?[\\d.]+(?: · .*)?)$/;',
    to: '  /^(Valid from .*|Map v[\\d.]+(?: · .*)?)$/;' },

  // buses-data OA-607: a legend line the engine DECLARES it reworded is REWORDED, not
  // LOST, only on three conditions; each mutant below drops one, and the guard that
  // matters most (a declaration can never excuse a string in the map's data) has two.
  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'every lost line is honoured as reworded',
    find: '    lost: lost.filter((x) => !excused.has(x)),',
    to: '    lost: [],' },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'the data check is ignored, so a declaration can excuse a road',
    find: '  const ok = claims.filter((c) => !data.has(c.line) && c.parts.every((p) => !data.has(p.t)));',
    to: '  const ok = claims;' },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'a declaration applies before its rewording has happened (now lines not asked)',
    find: '    if (!(e.now || []).every((n) => tileFrom(decodeText(n), onNew))) continue;',
    to: '' },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'a declaration applies to every sheet, not the ones it names',
    find: '    if (Array.isArray(e.sheets) && !e.sheets.includes(sheet)) continue;',
    to: '' },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'a lone wrapped fragment is excused without the rest of its declared line',
    find: '      const parts = tileFrom(decodeText(w), free);',
    to: '      const parts = free.filter((p) => decodeText(w).includes(p.t));' },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'labelDiff stops asking the declarations at all',
    find: '  const { lost, reworded } = rewordedOf(unmatched, {',
    to: '  const lost = unmatched, reworded = [], _unused = ({' },

  // lane_normals.js - four of these six are repairs that were actually tried
  // and measured on the board before the right one was found, so a suite that
  // survives them is a suite that would have let the wrong fix through.
  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'a corridor forgets that two lines can face opposite ways',
    find: '  if (Math.abs(a.ux * b.ux + a.uy * b.uy) < cosAngle) return false;',
    to: '  if ((a.ux * b.ux + a.uy * b.uy) < cosAngle) return false;' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'chain edges go back to walking array positions, and vanish when routes interleave',
    find: '  for (const idx of byRoute.values()) {',
    to: '  for (const idx of [Array.from(segs.keys())]) {' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'a chain edge is allowed to close a cycle and contradict the lateral structure',
    find: '    if (find(i).root === find(j).root) continue;      // bridges only, never a cycle',
    to: '    if (false) continue;      // bridges only, never a cycle' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'components stop being anchored, so a clean corridor can come out mirrored',
    find: '    if (!anchorParity.has(f.root)) anchorParity.set(f.root, f.parity);',
    to: '    if (!anchorParity.has(f.root)) anchorParity.set(f.root, 1);' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'the key-off path starts applying an orientation it was never given',
    find: '    const sg = (sign && bSeg >= 0) ? (sign[bSeg] || 1) : 1;',
    to: '    const sg = (bSeg >= 0 && sign) ? (sign[bSeg] || 1) : -1;' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'an unorientable corridor reports itself as clean',
    find: "    if (union(i, j, rel(segs[i], segs[j])) === 'conflict') conflicts++;",
    to: '    union(i, j, rel(segs[i], segs[j]));' },

  // design.laneRibbon (OA-176 4.21) - one mutation per behaviour the key adds
  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'a chain edge under "continue" goes back to mirroring the bundle at a sharp corner',
    find: "    union(i, j, chainRel === 'continue' ? 1 : rel(segs[i], segs[j]));",
    to: '    union(i, j, rel(segs[i], segs[j]));' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'the parallel filter is dropped, so the normal comes from the nearest segment heading anywhere',
    find: '      if (filter && Math.abs(s.ux * ox + s.uy * oy) < cosAngle) continue;',
    to: '      if (false) continue;' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'a short segment beside a long one is never a corridor neighbour again',
    find: '  return !!alongside && (liesAlongside(a, b, dist) || liesAlongside(b, a, dist));',
    to: '  return false;' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'the lane vertex goes back to the average, so lanes close up at every corner',
    find: '  return [mx * f, my * f];',
    to: '  return [mx, my];' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'the mitre stops being held to its segments, and a short segment folds again',
    find: '  if (reach > 1e-9 && reach * f > room) f = Math.max(1, room / reach);',
    to: '  if (false) f = 1;' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'headings stop being smoothed, and a junction node is jittering again',
    find: '    const a = at(m - w), b = at(m + w);',
    to: '    const a = points[i], b = points[i + 1];' },

  // design.laneRibbon, second half (OA-176 4.24) - the fold. Three of these are
  // the wrong folds High Wycombe's 34 produced first, kept as mutations so the
  // suite would refuse them a second time.
  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'a junction vertex clamped to a segment end can vouch for a run, and the out leg folds onto the arrival road',
    find: '      while (j <= n && (c = cand(j, points))) { asDigitised[j] = c; fold = fold || (c.inside && c.d <= dist); j++; }',
    to: '      while (j <= n && (c = cand(j, points))) { asDigitised[j] = c; fold = fold || (c.d <= dist); j++; }' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'the reach collapses to the distance, and the top of a retrace that opens out is left as a V',
    find: '  const R = reach == null ? 2 * dist : reach;',
    to: '  const R = dist;' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'a run 4 mm away is folded for being within reach, never having come within the distance',
    find: '      while (j <= n && (c = cand(j, points))) { asDigitised[j] = c; fold = fold || (c.inside && c.d <= dist); j++; }',
    to: '      while (j <= n && (c = cand(j, points))) { asDigitised[j] = c; fold = fold || c.inside; j++; }' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'the fold targets the original polyline, so a third pass lands where the second leg used to be',
    find: '    const c = cand(k, out);',
    to: '    const c = cand(k, points);' },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'parallel counts as antiparallel, and a leg running the same way beside an earlier one is folded onto it',
    find: '    const anti = (hx, hy) => hs.some(h => h[0] * hx + h[1] * hy < -cosAngle);',
    to: '    const anti = (hx, hy) => hs.some(h => Math.abs(h[0] * hx + h[1] * hy) > cosAngle);' },

  { suite: 'font_metrics.test.js', file: 'font_metrics.js',
    what: 'an unmapped glyph costs nothing',
    find: 'const FALLBACK = 0.556;', to: 'const FALLBACK = 0;' },

  { suite: 'build_log.test.js', file: 'build_log.js',
    what: 'ink drawn off the page is only a WARN again',
    find: "const OVERFLOWED = /\\bunder the footer plate\\b|\\binside\\/near the footer plate\\b|\\btoo long for this panel\\b|\\bpast the frame edge\\b/i;",
    to: 'const OVERFLOWED = /$^/;' },

  { suite: 'build_log.test.js', file: 'build_log.js',
    what: 'a mapNotes entry buried in the footer plate is only a WARN again (OA-065)',
    find: "|\\binside\\/near the footer plate\\b", to: '' },

  { suite: 'build_log.test.js', file: 'build_log.js',
    what: 'a generator that DIED is only a WARN again',
    find: '          || CRASHED.test(line) || OFF_CHAIN.test(line)) ? \'BLOCKING\' : \'WARN\';',
    to: '          || OFF_CHAIN.test(line)) ? \'BLOCKING\' : \'WARN\';' },

  { suite: 'build_log.test.js', file: 'build_log.js',
    what: 'a non-zero exit stops being blocking on its own account',
    find: 'if (r.ok === false &&', to: 'if (false &&' },

  // --- the two ink-on-ink measures, added 2026-08-28 (OA-021, OA-118) ---
  /* THE FAMILY READER, PUT BACK THE WAY IT WAS (2026-09-05). These two lines
   * hand-rolled `for (const x of ms)` and threw `ms is not iterable` the moment a
   * corridor family arrived in its {routes, style} object form — which took the
   * whole quality ratchet down across the estate, silently, because status.js
   * catches the throw. The mutation restores the old parse; the suite must notice.
   * Written as a mutation and not left as "we watched it go red once", because the
   * thing that failed here was a SECOND reader of a shape the engine already knew,
   * and the next one will be written by somebody who never read this file. */
  { suite: 'quality_metrics_families.test.js', file: 'quality_metrics.js',
    what: 'the panel-only check parses corridor families itself again, so the object form throws',
    find: "    for (const [lead, list] of Object.entries(familyMembers(RJ.internalCorridors))) for (const x of list) if (x !== lead) rides[x] = lead;",
    to: "    for (const [lead, ms] of Object.entries(RJ.internalCorridors || {})) for (const x of ms) rides[x] = lead;" },

  /* And the other direction: a fix that suppressed EVERY route in a family,
   * lead included, would pass every object-form case above and quietly stop
   * reporting a lead that is drawn nowhere. */
  { suite: 'quality_metrics_families.test.js', file: 'quality_metrics.js',
    what: 'a family lead is excused along with its members, so an undrawn lead stops being reported',
    find: "for (const x of list) if (x !== lead) rides[x] = lead;",
    to: "for (const x of list) rides[x] = lead;" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'a badge printed on a badge stops counting',
    find: '    if (over <= T.badgeOverlapMm) continue;',
    to: '    if (true) continue;' },

  // This one used to break the VERDICT. Since the rule was made exact on 2026-08-28
  // (OA-060) `ox`/`oy` are the reported per-axis pair and nothing else, so the same
  // edit now only corrupts what the detail line PRINTS -- and it survived, because
  // no test read that pair. Kept rather than retired, and the suite now asserts the
  // printed figures: a report that quietly lies about how two marks overlap is how
  // OA-021's first cut got believed for a day.
  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'the reported y-overlap measures a stadium as a disc, so the detail line overstates how badly two badges clash',
    find: '    const oy = (a.ry + b.ry) - Math.abs(a.cy - b.cy);',
    to: '    const oy = (Math.max(a.rx, a.ry) + Math.max(b.rx, b.ry)) - Math.abs(a.cy - b.cy);' },

  // OA-477: the grid-set symbol read at its grid corner, which is what the
  // parser did for six weeks while every suite here stayed green.
  { suite: 'quality_metrics_icons.test.js', file: 'quality_metrics.js',
    what: 'a grid-set symbol is read at its grid corner, 2.4 mm up and left of where it is drawn',
    find: '        const [cx, cy] = grid ? apply(m, 12, 12) : apply(m, 0, 0);',
    to: '        const [cx, cy] = apply(m, 0, 0);' },

  { suite: 'quality_metrics_icons.test.js', file: 'quality_metrics.js',
    what: 'a label is tested as the axis-aligned box around it, so a diagonal name covers symbols it never reaches',
    find: '      if (discTouchesQuad(ic, L.quad))',
    to: '      if (((b) => ic.cx + ic.r > b.x0 && ic.cx - ic.r < b.x1 && ic.cy + ic.r > b.y0 && ic.cy - ic.r < b.y1)(quadBox(L.quad)))' },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'a label over a route badge stops counting',
    find: "        detail.labelOverBadge.push({ text: L.text, kind: L.kind, at: [+g.cx.toFixed(1), +g.cy.toFixed(1)] });",
    to: '        void 0;' },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'the badge glyph counts as a map label, so every badge reports itself',
    find: '    if (t.central) continue;', to: '    if (false) continue;' },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'a steep junction counts as a lane crossing',
    find: '    if (cos < COSMAX) continue;                  // steep: a real junction',
    to: '    if (false) continue;' },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'one visual crossing stops being clustered into one site',
    find: '    const near = sites.find(s3 => Math.hypot(s3.x - x, s3.y - y) < T.laneCrossSiteMm);',
    to: '    const near = null;' },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'a route crossing ITSELF counts as two routes crossing',
    find: '    if (a.col === b.col) continue;', to: '    if (false) continue;' },


  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'a sheet with no palette reports a clean ZERO instead of UNKNOWN',
    find: '    labelsOverBadge: (palette && palette.size) ? detail.labelOverBadge.length : null,',
    to: '    labelsOverBadge: detail.labelOverBadge.length,' },

  { suite: 'quality_gate.test.js', file: 'quality_gate.js',
    what: 'the label floor stops being checked',
    find: 'if (now.labels < was.labels)', to: 'if (false && now.labels < was.labels)' },

  { suite: 'quality_gate.test.js', file: 'quality_gate.js',
    what: 'an unknown drop count is read as zero',
    find: 'if (now.drop !== null && was.drop !== null && now.drop < was.drop)',
    to: 'if ((now.drop || 0) < (was.drop || 0))' },

  { suite: 'quality_gate.test.js', file: 'quality_gate.js',
    what: 'a board-wide total sums an uncounted sheet as zero',
    find: 'if (v === null || v === undefined) unknown += 1; else total += v;',
    to: 'total += (v || 0);' },

  { suite: 'quality_gate.test.js', file: 'quality_gate.js',
    what: 'a deadline that has gone by takes the target with it',
    find: 'const next = sorted.find(m => m.by >= today) || sorted[sorted.length - 1];',
    to: 'const next = sorted.find(m => m.by >= today) || sorted[0];' },

  { suite: 'quality_gate.test.js', file: 'quality_gate.js',
    what: '--accept discards the target on the run that moved towards it',
    find: '  if (prev.targets) out.targets = prev.targets;',
    to: '  if (false) out.targets = prev.targets;' },

  // THE NOTE ARM. Five ledger commits (099a2b9, bd9693e, bba5946, b82218d,
  // bec2cd7) each rewrote about 460 of 468 lines because the per-sheet prose was
  // typed into the file by hand at the wrong indent, and nothing ever required
  // the prose in the first place. The first mutation below is that exact bug, and
  // it is the reason the indent assertion is not decoration: a reformat is a green
  // ledger and an unreviewable diff, which is the one state this file cannot see
  // for itself.
  { suite: 'quality_gate.test.js', file: 'quality_gate.js',
    what: 'the ledger indent goes back to two spaces, so every --accept reformats all 468 lines',
    find: 'JSON.stringify(out, null, 1)',
    to: 'JSON.stringify(out, null, 2)' },

  { suite: 'quality_gate.test.js', file: 'quality_gate.js',
    what: 'no sheet has to explain itself, so a raised quality ceiling goes in unexplained',
    find: "const regressedKeys = (rows) => rows.filter(r => r.status === 'REGRESSED').map(r => r.key);",
    to: 'const regressedKeys = () => [];' },

  // ledger_notes.js — the grammar and the refusal shared by quality_gate.js and
  // tools/line-ratchet.js. The line-ratchet half of the same contract lives in
  // tools/prove-red-line-ratchet.js, because this harness copies assets/ and
  // cannot reach a file in tools/.
  { suite: 'ledger_notes.test.js', file: 'ledger_notes.js',
    what: 'a new note REPLACES the entry\'s existing one instead of being appended to it',
    find: '  return existing ? existing + NOTE_SEP + para : para;',
    to: '  return para;' },

  { suite: 'ledger_notes.test.js', file: 'ledger_notes.js',
    what: '--note splits on the LAST equals, so a note containing one loses its head into the key',
    find: "  const i = s.indexOf('=');",
    to: "  const i = s.lastIndexOf('=');" },

  { suite: 'ledger_notes.test.js', file: 'ledger_notes.js',
    what: 'two notes for one key stop being refused, so one of them is silently dropped',
    find: '    if (Object.prototype.hasOwnProperty.call(notes, key)) {',
    to: '    if (false) {' },

  { suite: 'ledger_notes.test.js', file: 'ledger_notes.js',
    what: 'a raise with no note stops being a fault, and the whole refusal is off',
    find: '  const missing = mustExplain.filter(k => !notes[k]);',
    to: '  const missing = [];' },

  { suite: 'ledger_notes.test.js', file: 'ledger_notes.js',
    what: 'a note whose key is a typo is accepted and does nothing',
    find: "  if (stray.length) return { code: 'NOTE_FOR_NO_ROW', keys: stray };",
    to: '  if (false) return null;' },

  // The ORDER of the two faults, which is not a tidiness question: both fire on a
  // mistyped key, and the missing-note one sends a session hunting for a note it
  // is holding in its hand.
  { suite: 'ledger_notes.test.js', file: 'ledger_notes.js',
    what: 'the typo fault defers to the missing-note one, so a mistyped key is reported as an absent note',
    find: "  if (stray.length) return { code: 'NOTE_FOR_NO_ROW', keys: stray };",
    to: "  if (stray.length && !mustExplain.filter(k => !notes[k]).length) return { code: 'NOTE_FOR_NO_ROW', keys: stray };" },

  // The adoption arm, and the one the whole extraction is for. A caller that
  // grows its own parser back is the same arithmetic until the day one of them is
  // fixed, and no other assertion in either suite can see it.
  { suite: 'ledger_notes.test.js', file: 'quality_gate.js',
    what: 'quality_gate.js grows its own note parser back, identical to the shared one, and nothing it writes changes',
    find: "const { parseNoteArg, parseNoteFile, collectNotes, appendNote, noteFault } = NOTES;",
    to: "const { parseNoteFile, collectNotes, appendNote, noteFault } = NOTES;" + String.fromCharCode(10)
      + "const parseNoteArg = (s) => { const i = s.indexOf('='); return { key: s.slice(0, i), text: s.slice(i + 1) }; };" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'mustPlace loses its second, relaxed pass',
    find: 'for (const relax of (it.mustPlace ? [false, true] : [false]))',
    to: 'for (const relax of [false])' },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'a label may be placed over one already placed',
    find: 'if (boxesHit(b, pb.b)) return null;', to: 'if (false) return null;' },

  { suite: 'footer.test.js', file: 'footer.js',
    what: 'the note wraps to the full band again, under the right-hand block',
    find: 'const NOTE_GUTTER = 6;', to: 'const NOTE_GUTTER = -80;' },

  { suite: 'footer.test.js', file: 'footer.js',
    what: 'design.sheetQr.fitUrl is ignored, so a long town page pushes a word of the public date line onto a line of its own (St Ives, engine 1.2)',
    find: '  if (FM && box && qr && qr.fitUrl) {', to: '  if (false) {' },

  { suite: 'geometry.test.js', file: 'quality_metrics.js',
    what: 'middle-anchored text is measured from its left edge',
    find: "const x0 = t.anchor === 'middle' ? t.x - w / 2 : t.anchor === 'end' ? t.x - w : t.x;",
    to: 'const x0 = t.x;' },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: 'the file NAME drops out of the engine hash',
    // Re-anchored 2026-08-30: computePlaceEngineVersion() runs the same loop over
    // the town closure, so the bare line now appears twice. The anchor carries the
    // function head with it rather than being loosened.
    find: "function computeEngineVersion(sk = SK) {\n  const h = crypto.createHash('sha256');\n  for (const name of engineFiles(sk)) {\n    const p = path.join(sk, name);\n    h.update(name + '\\0');",
    to: "function computeEngineVersion(sk = SK) {\n  const h = crypto.createHash('sha256');\n  for (const name of engineFiles(sk)) {\n    const p = path.join(sk, name);\n    h.update(\"\");" },

  // Re-anchored 2026-08-28: sameIgnoringLineEndings stopped normalising inline
  // and now compares BYTES through line_endings.js, so the mutation has to break
  // the comparison rather than the old `norm` helper. Same property either way —
  // a CRLF working tree must not read as vendoring drift.
  // seed_prev_s4.js - the ONE rule the rollout's dry run and its apply now share
  // (OA-013). Two mutations, one per half of the property: the winner, and the
  // report that a choice was made at all. Measured on 2026-08-29, no map on the
  // estate currently has an S4 input that differs from its stage copy, so the
  // live tree cannot tell the fixed rule from the broken one -- these mutations
  // are the only thing that can.
  { suite: 'seed_prev_s4.test.js', file: 'seed_prev_s4.js',
    what: "the apply prefers a pulled stage copy again, so the dry run's diff describes a build it will not make",
    find: "    if (fs.existsSync(to) && !fs.readFileSync(to).equals(fs.readFileSync(from))) shadowed.push(name);\n    fs.copyFileSync(from, to);",
    to: "    if (fs.existsSync(to)) continue;\n    fs.copyFileSync(from, to);" },

  { suite: 'seed_prev_s4.test.js', file: 'seed_prev_s4.js',
    what: 'the overwrite happens silently, so nothing says a stage disagreed',
    find: "    if (fs.existsSync(to) && !fs.readFileSync(to).equals(fs.readFileSync(from))) shadowed.push(name);",
    to: "" },

  // The sidecars, 2026-09-10. Carrying an unplaced-label sidecar forward is INERT
  // while the sheet is still drawn — the generator overwrites or unlinks it in the
  // same run — so nothing could go red until a sheet was DROPPED, and none ever had
  // been until the tube-map diagram was parked (buses-data OA-297 P0-B) and
  // `unplaced-diagram.json` was seeded into two new S4 runs it had no business in.
  // Two mutations, because the fix has two halves that fail in opposite directions:
  // carrying them all, and refusing them by a pattern instead of by the registry.
  { suite: 'seed_prev_s4.test.js', file: 'seed_prev_s4.js',
    what: "a dropped sheet's sidecar is carried forward again, so the parked sheet's last answer is seeded into a build that never drew it",
    find: "    if (SIDECARS.has(name)) { sidecars.push(name); continue; }",
    to: "    // the sidecar is carried like any other .json" },

  { suite: 'seed_prev_s4.test.js', file: 'seed_prev_s4.js',
    what: "the sidecar rule becomes a filename glob, which misses gen_internal.js's own `unplaced.json` and refuses a human's `unplaced-notes.json`",
    find: "    if (SIDECARS.has(name)) { sidecars.push(name); continue; }",
    to: "    if (name.startsWith('unplaced-')) { sidecars.push(name); continue; }" },

  // The STALE-S3 guard, 2026-09-30. It refused every internalRoads key the S3
  // lacked, so St Ives Bus Station's deliberate drop of skeletonMaxW (OA-430) could
  // not go through the rollout. Two mutations, one per direction: the guard going
  // back to refusing every drop, and the guard letting a write-back key through.
  { suite: 'stale_s3_keys.test.js', file: 'seed_prev_s4.js',
    what: 'a key the S3 dropped on purpose is STALE again, so the rollout refuses a deliberate removal',
    find: "    ((earlierS3 || []).some(rj => k in ir(rj)) ? dropped : stale).push(name);",
    to: "    stale.push(name);" },

  { suite: 'stale_s3_keys.test.js', file: 'seed_prev_s4.js',
    what: 'a write-back key an earlier S3 held counts as dropped, so the rollout loses fitExtra and re-fits the map',
    find: "    if (PLACE_WRITE_BACK_IR.includes(k)) { stale.push(name); continue; }",
    to: "" },

  /* build_s4.js — the one build path (buses-data OA-310, 2026-09-12). Its acceptance
   * test is byte-identity against three real S4 runs, which CI cannot hold because
   * those folders are gitignored; these are what stands under it in a fresh clone. */
  { suite: 'build_s4.test.js', file: 'build_s4.js',
    what: "the draw order swaps boarding and diagram, so a place's log lists its entries in a different order",
    find: "const DRAW_ORDER = ['internal', 'external', 'schematic', 'boarding', 'diagram'];",
    to: "const DRAW_ORDER = ['internal', 'external', 'schematic', 'diagram', 'boarding'];" },

  { suite: 'build_s4.test.js', file: 'build_s4.js',
    what: 'the level filter goes, so a town carrying boardingPlan is handed to a generator that reads place.json',
    find: "    .filter(s => s.level === 'both' || s.level === level)",
    to: "" },

  { suite: 'build_s4.test.js', file: 'build_s4.js',
    what: "`has` stops narrowing the plan, so a boarding-only place is asked for an internal sheet it has never had",
    find: "  return DRAW_ORDER.filter(k => declared.has(k)).filter(k => has[k] !== false);",
    to: "  return DRAW_ORDER.filter(k => declared.has(k));" },

  { suite: 'build_s4.test.js', file: 'build_s4.js',
    what: "the place schematic stops forcing OVERRIDES_FILE, and a place's forced-POI labels are silently dropped again",
    find: "             overridesFile: true, crossings: true, out: 'internal-schematic.svg' },",
    to: "             crossings: true, out: 'internal-schematic.svg' }," },

  /* buses-data OA-342, 2026-09-14. The mutation IS the bug: take the default back out
   * and the three rows that named no engine are exactly what they were on 2026-09-13,
   * when a rollout from a worktree put eight hybrid sheets on buses-data's `main`. */
  { suite: 'build_s4.test.js', file: 'build_s4.js',
    what: 'the engine stops being set for every row, so a rollout from a worktree draws some sheets with the INSTALLED engine and stamps them with the branch it is rolling out',
    find: "  const env = { SKILL_ASSETS: SK, ...(r.env || {}) };",
    to: "  const env = { ...(r.env || {}) };" },

  { suite: 'build_s4.test.js', file: 'build_s4.js',
    what: 'the default is spread OVER a row rather than under it, so a row can no longer override the engine — the direction that cannot lose a row is what makes an omission safe',
    find: "  const env = { SKILL_ASSETS: SK, ...(r.env || {}) };",
    to: "  const env = { ...(r.env || {}), SKILL_ASSETS: SK };" },

  /* buses-data OA-342 item 3, 2026-09-14 — the END-TO-END pair, and the second of them
   * is why the new suite exists. `build_s4.test.js` asks sheetEnv() its question
   * directly, so it cannot see a build path that stops CALLING it: measured, the bypass
   * below leaves all twelve of that suite's tests green while a hybrid sheet is drawn.
   * The first is the original bug asserted one level out, because a suite that catches
   * the bypass and not the bug it was written for is covering the wrong half. */
  { suite: 'build_s4_engine_end_to_end.test.js', file: 'build_s4.js',
    what: 'the engine stops being set for every row — the 2026-09-13 bug, seen here as what a spawned generator actually resolved rather than as a key in a returned object',
    find: "  const env = { SKILL_ASSETS: SK, ...(r.env || {}) };",
    to: "  const env = { ...(r.env || {}) };" },

  { suite: 'build_s4_engine_end_to_end.test.js', file: 'build_s4.js',
    what: "the build path stops handing sheetEnv's answer to the spawn, so the RECIPE is immaculate and the sheet is still drawn by whatever engine is installed",
    find: "    const res = runNode(script, dir, env);",
    to: "    const res = runNode(script, dir);" },

  { suite: 'build_s4.test.js', file: 'build_s4.js',
    what: 'the area internal stops asking for build-meta.json, which is what commit S4 refuses an area without',
    find: "    area:  { copy: [[SK, 'gen_internal.js']], script: 'gen_internal.js', meta: true, fatal: true, out: 'internal.svg' },",
    to: "    area:  { copy: [[SK, 'gen_internal.js']], script: 'gen_internal.js', fatal: true, out: 'internal.svg' }," },

  { suite: 'build_s4.test.js', file: 'build_s4.js',
    what: 'the log is written only when the build succeeded — losing the stderr of the one build whose stderr matters most',
    find: "  if (write) {",
    to: "  if (write && !failure) {" },

  { suite: 'build_s4.test.js', file: 'build_s4.js',
    what: 'a fatal generator no longer stops the build, so the rest run over inputs the first one could not read',
    find: "    if (r.fatal && (!res.ok || (r.needsOut && !landed))) {",
    to: "    if (false && r.fatal && (!res.ok || (r.needsOut && !landed))) {" },

  /* render_sweep.js — WHICH ENGINE a --store sweep runs (buses-data OA-342 item 4,
   * 2026-09-14). The first two mutations ARE the bug: they restore the file exactly
   * as it stood while the store sweep ran each pack's own entry generator against the
   * SKILL's shared modules. On a laptop where the two engines agree that is invisible,
   * which is how it survived — so the suite judges the RESOLUTION, and one case makes
   * a generator refuse its own environment. */
  { suite: 'render_sweep.test.js', file: 'render_sweep.js',
    what: "sweepOne stops passing the engine on, so the pack's generator resolves its shared modules from the skill — a latent hybrid, and the OA-132 shape",
    find: "        engineDir: map.engineDir || SK,\n",
    to: "" },

  { suite: 'render_sweep.test.js', file: 'render_sweep.js',
    what: 'enumerateStore stops naming the portal engine, so every store map falls back to SK with nothing saying so',
    find: "      engineDir: portal ? portalFixtureEnv(portal.portalDir, dataDir).SKILL_ASSETS : undefined,",
    to: "      engineDir: undefined," },

  { suite: 'render_sweep.test.js', file: 'render_sweep.js',
    what: 'a portal engine folder is judged present by the FOLDER rather than by a module in it, so an empty engine/ passes and every dependency resolves past it',
    find: "    ok: fs.existsSync(path.join(engineDir, 'engine_paths.js')),",
    to: "    ok: fs.existsSync(engineDir)," },

  { suite: 'render_sweep.test.js', file: 'render_sweep.js',
    what: "the store sweep takes the expert three under the SKILL's file names again, which are not the files the portal runs",
    find: "    ? { dir: expertDir, schematic: 'gen_internal_schematic.js', diagram: 'gen_internal_diagram.js', boarding: 'gen_boarding.js', portalOwned: true }",
    to: "    ? { dir: expertDir, schematic: 'schematize_internal.js', diagram: 'diagram_internal.js', boarding: 'gen_boarding.js', portalOwned: true }" },

  { suite: 'render_sweep.test.js', file: 'render_sweep.js',
    what: 'the expert three stop being marked portal-owned, so the sweep runs a wrapper whose pre-stage sibling is not in the workspace and calls the crash a map that cannot be re-rendered',
    find: "  const add = (key, name, out) => sheets.push({ key, gen: path.join(expert.dir, name), out, portalOwned: expert.portalOwned });",
    to: "  const add = (key, name, out) => sheets.push({ key, gen: path.join(expert.dir, name), out, portalOwned: false });" },

  /* The expert three RUN in a --store sweep since 2026-09-24 (OA-342 item 4's
   * remainder). The first mutation is the file as it stood from 2026-09-14 to
   * 2026-09-24: the wrapper named, then skipped as PORTAL-GEN. The next two take
   * away one half each of running it the way renderMap.js does. */
  { suite: 'render_sweep.test.js', file: 'render_sweep.js',
    what: 'a store sweep goes back to naming the expert three PORTAL-GEN and never running them',
    find: "      const run = runGenerator(s.gen, map.dataDir, {\n",
    to: "      if (s.portalOwned) { rows.push({ sheet: s.key, verdict: 'PORTAL-GEN', lines: [], refusals: [], refused: 0, detail: s.gen }); continue; }\n      const run = runGenerator(s.gen, map.dataDir, {\n" },

  { suite: 'render_sweep.test.js', file: 'render_sweep.js',
    what: 'the expert wrapper is COPIED into the workspace again, away from the pre-stage it finds by __dirname',
    find: "        inPlace: !!s.portalOwned,",
    to: "        inPlace: false," },

  { suite: 'render_sweep.test.js', file: 'render_sweep.js',
    what: "the pack's own generators stay out of the workspace, so the pre-stage cannot find the gen_internal.js the portal would run",
    find: "        withPackGens: !!s.portalOwned,",
    to: "        withPackGens: false," },

  { suite: 'render_sweep.test.js', file: 'gate_lib.js',
    what: 'runGenerator runs a portal-owned wrapper in the LIVE pack instead of in a scratch copy of it',
    find: "  const res = spawnSync(process.execPath, [destGen], { cwd: tmp, env, encoding: 'utf8' });",
    to: "  const res = spawnSync(process.execPath, [destGen], { cwd: inPlace ? dataDir : tmp, env, encoding: 'utf8' });" },

  { suite: 'rollout_crossings.test.js', file: 'build_s4.js',
    what: "the town schematic stops carrying the self-crossing check, which only a build path can ask (OA-240)",
    find: "             crossings: true, out: 'internal-schematic.svg' },\n    place:",
    to: "             out: 'internal-schematic.svg' },\n    place:" },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'line endings are compared literally',
    find: "  return sameBytesIgnoringLineEndings(fs.readFileSync(pathA), fs.readFileSync(pathB));",
    to: "  return fs.readFileSync(pathA).equals(fs.readFileSync(pathB));" },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: 'a file that cannot be read reports "different" instead of "cannot compare"',
    find: 'if (!fs.existsSync(pathA) || !fs.existsSync(pathB)) return null; // can\'t compare',
    to: 'if (!fs.existsSync(pathA) || !fs.existsSync(pathB)) return false;' },

  { suite: 'icons.test.js', file: 'icons.js',
    what: 'a pale backing plate is recoloured charcoal',
    find: "if (lum > 0.75) return `${k}=\"#ffffff\"`;", to: 'if (false) return k;' },

  // quality_metrics.js - the first of these three IS the bug of 2026-08-27,
  // restored exactly. It shipped for eleven days, hid 14 sheets' worth of
  // honest zeroes behind the word UNKNOWN, and no test in this folder objected
  // because no test in this folder read a sidecar.
  { suite: 'quality_metrics.test.js', file: 'quality_metrics.js',
    what: 'an absent sidecar reads as UNKNOWN again on every sheet but the internal one',
    find: '    } else unplaced = [];      // every writer unlinks its sidecar when nothing dropped',
    to: "    } else if (base === 'internal') unplaced = [];" },

  // RE-AIMED 2026-09-10, not retired: the five sheet/sidecar pairs left
  // quality_metrics.js for sheet_registry.js, which is where the sheets are
  // declared. The suite that objects is unchanged — quality_metrics.test.js names
  // all five independently — and only the anchor moved.
  { suite: 'quality_metrics.test.js', file: 'sheet_registry.js',
    what: 'the schematic goes back to having no sidecar of its own',
    find: "  { key: 'schematic', base: 'internal-schematic', optIn: 'internalSchematic', level: 'both',  sidecar: 'unplaced-schematic.json' },",
    to: "  { key: 'schematic', base: 'internal-schematic', optIn: 'internalSchematic', level: 'both' }," },

  { suite: 'quality_metrics.test.js', file: 'quality_metrics.js',
    what: 'a corrupt sidecar is filed under the same word as a sheet type nobody reports',
    find: "    if (unplaced === null) dropState = 'unreadable';   // the file was there and would not parse",
    to: "    if (unplaced === null) dropState = 'no-reporter';" },

  // The fold-in, 2026-08-28 (OA-021). These four defend a DECISION rather than an
  // algorithm, which is unusual here and deliberate: the whole convention is that
  // a measure is scored only once its board is empty, and the two ways to break it
  // are to quietly unscore one that was folded in, or to fold in one that is still
  // red. Both are one-line edits nobody would notice in review.
  // OA-062 and OA-176 4.20, 2026-08-30. `prefer` was computed for 81 of 83 spokes
  // and discarded at this class's door for a fortnight; the mutation that matters
  // is the second, because a preference silently promoted to a rule looks like the
  // fix working.
  // OA-148, 2026-08-30. The chrome exclusion is the half a colour-only harness
  // would miss: without it the warning is right about the collision and wrong
  // about whether anybody should care, which is how a check gets muted.
  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: 'reserve forgets the tag it was given, so every build warning names a coordinate instead of a thing',
    find: "placedTags[placed.length-1]=tag||'';",
    to: "placedTags[placed.length-1]='';" },

  { suite: 'label_placer.test.js', file: 'label_placer.js',
    what: 'the chrome exclusion goes, so a note deliberately drawn in the services panel is reported as a collision',
    find: "  const whatBlocksInk=(b)=>placed.map((o,i)=>hit(b,o) && !CHROME.test(placedTags[i]||'')",
    to: "  const whatBlocksInk=(b)=>placed.map((o,i)=>hit(b,o)" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the caller preferred direction is discarded again, which is the state OA-062 found',
    find: "    if (!it.prefer) return 0;",
    to: "    if (it.prefer || !it.prefer) return 0;" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the preferred direction becomes a rule rather than a cost, so a label sits on ink to obey it',
    find: "  wPrefer: 2.5,",
    to: "  wPrefer: 4000," },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the preference term charges a label that asked for nothing',
    find: "    if (!it.prefer) return 0;",
    to: "    if (!it.prefer) return this.o.wPrefer;" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'a leader goes back to starting at its own badge centre and is painted across the digit',
    find: "          const lead2 = this._leader(it.at, b, it.own, it.leaderFrom);",
    to: "          const lead2 = this._leader(it.at, b, undefined, it.leaderFrom);" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'a leader collapses to its far end, so the rim fix reads as done while no line is drawn',
    find: "    let sx = at[0], sy = at[1];",
    to: "    let sx = ex, sy = ey;" },

  /* OA-302 — a terminus caption and its badge row. Four halves, one mutation each:
   * the caption may not cover its own badge, its leader may not cross a sibling,
   * the leader leaves the badge nearest its end, and it leaves at that badge's rim. */
  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'a terminus caption may cover its own badge again, as Huntingdon\'s "401to Leighton Bromswold" did',
    find: "      if (!boxesHit(b, [m[0] + 0.3, m[1] + 0.3, m[2] - 0.3, m[3] - 0.3])) continue;",
    to: "      continue;" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'a terminus leader may be drawn across a sibling badge in its row again',
    find: "      if (!segHitsBox(cand.leaderSeg, [m[0] + 0.3, m[1] + 0.3, m[2] - 0.3, m[3] - 0.3])) continue;",
    to: "      continue;" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the row\'s badges are ignored and the leader comes out of the row centre again',
    find: "          const lead2 = this._leader(it.at, b, it.own, it.leaderFrom);",
    to: "          const lead2 = this._leader(it.at, b, it.own);" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'a terminus leader takes the largest exit again and is drawn from its badge centre, over the number',
    find: "      if (end) {",
    to: "      if (false) {" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'a badge printed on a badge stops counting as a hard defect, so the ratchet stops seeing it',
    find: "    + (m.badgeOverBadge || 0) + (m.lozengeOverlap || 0)",
    to: "    + (m.lozengeOverlap || 0)" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'a lozenge printed on a lozenge stops counting as a hard defect',
    find: "    + (m.badgeOverBadge || 0) + (m.lozengeOverlap || 0)",
    to: "    + (m.badgeOverBadge || 0)" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'labelsOverBadge is folded in while it still stands at 47, which is how a new gate lands red and gets muted',
    find: "    + (m.panelOnlyServices || 0) + m.strandedFeatureLabels",
    to: "    + (m.panelOnlyServices || 0) + m.strandedFeatureLabels + (m.labelsOverBadge || 0)" },

  // buses-data OA-477, 2026-09-27: a map symbol on a route badge, reported and not
  // scored for the same reason -- 62 on 16 of the 58 ci-reference sheets the day it
  // landed. The third is the stadium read as a disc its half-width wide, the fault
  // badgeOverBadge's first cut had.
  { suite: 'quality_metrics_icons.test.js', file: 'quality_metrics.js',
    what: 'iconOverBadge is folded into hard while it is non-zero on sixteen sheets',
    find: "    + (m.panelOnlyServices || 0) + m.strandedFeatureLabels",
    to: "    + (m.panelOnlyServices || 0) + m.strandedFeatureLabels + (m.iconOverBadge || 0)" },
  { suite: 'quality_metrics_icons.test.js', file: 'quality_metrics.js',
    what: 'a sheet with no palette reports no symbol on a badge as a clean ZERO instead of UNKNOWN',
    find: '    iconOverBadge: (palette && palette.size) ? detail.iconOverBadge.length : null,',
    to: '    iconOverBadge: detail.iconOverBadge.length,' },
  { suite: 'quality_metrics_icons.test.js', file: 'quality_metrics.js',
    what: 'a symbol over a stadium badge is measured against a disc its half-width wide',
    find: '      const deep = -gapMm(disc, g);',
    to: '      const deep = -gapMm(disc, { cx: g.cx, cy: g.cy, rx: g.rx, ry: g.rx });' },

  // OA-148, 2026-08-30. The AABB is what this measure USED to test, and it was
  // reporting two road names as sitting on badges their glyphs come nowhere near.
  // The second mutation is the other direction and matters just as much: a test
  // that never fires is also "exact".
  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'the label-over-badge test goes back to the bounding box, so a badge in the corner of a rotated road name is charged as ink beneath it',
    find: "      if (quadsOverlap(gq, bq)) {",
    to: "      const _bb = quadBox(gq); if (g.cx + g.rx > _bb.x0 && g.cx - g.rx < _bb.x1 && g.cy + g.ry > _bb.y0 && g.cy - g.ry < _bb.y1) {" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'the label-over-badge test stops firing altogether, which an exactness fix would hide',
    find: "      if (quadsOverlap(gq, bq)) {",
    to: "      if (false && quadsOverlap(gq, bq)) {" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'an unmeasurable sheet is charged a defect for the measurement it could not take',
    find: "  if (m.badgeOverBadge > 0) fails.push(m.badgeOverBadge + ' route badges printed on each other');",
    to: "  if (m.badgeOverBadge !== 0) fails.push(m.badgeOverBadge + ' route badges printed on each other');" },

  // OA-060, the badge rule made exact 2026-08-28. The box rule it replaced was not
  // a rounding matter: it accounted for 17 of the 30 overprints the board reported
  // that morning, every one of them a pair of discs with clear paper between them.
  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'the badge rule goes back to a plain box test, so two discs on a diagonal with daylight between them read as an overprint',
    find: "    const over = -gapMm(a, b);",
    to: "    const over = Math.min((a.rx + b.rx) - Math.abs(a.cx - b.cx), (a.ry + b.ry) - Math.abs(a.cy - b.cy));" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'the badge rule goes back to a radial test, so two stadiums sitting tidily side by side read as an overprint',
    find: "    return Math.hypot(dx, a.cy - b.cy) - (a.ry + b.ry);",
    to: "    return Math.hypot(a.cx - b.cx, a.cy - b.cy) - (Math.max(a.rx, a.ry) + Math.max(b.rx, b.ry));" },

  // OA-060, the lozenge measure added 2026-08-28. The FIRST of these is the
  // mutation that matters and it is aimed at the Y term on purpose: a terminus
  // lozenge is 30-40mm wide and 11mm tall, so an x-only or centre-distance rule
  // agrees with the correct one on almost every real pair and diverges only on
  // the column case. OA-021 learned the same lesson on the badges and had to aim
  // its mutation at y for the same reason -- a stadium's rx IS its max.
  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'the lozenge test drops its y term, so two destinations stacked in a tidy column read as an overprint',
    find: "      if (ox <= T.lozengeOverlapMm || oy <= T.lozengeOverlapMm) continue;",
    to: "      if (ox <= T.lozengeOverlapMm) continue;" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'the lozenge test drops its x term, so any two boxes on the same row read as an overprint',
    find: "      if (ox <= T.lozengeOverlapMm || oy <= T.lozengeOverlapMm) continue;",
    to: "      if (oy <= T.lozengeOverlapMm) continue;" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'an external sheet whose lozenge signature matches nothing reports a clean zero instead of UNKNOWN',
    find: "                 : lozenges.length === 0 ? 'signature-lost' : 'counted';",
    to: "                 : 'counted';" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'the measure claims to have checked an internal sheet, which cannot carry a lozenge at all',
    find: "  const lozState = base !== 'external' ? 'not-external'",
    to: "  const lozState = false ? 'not-external'" },

  { suite: 'quality_metrics_ink.test.js', file: 'quality_metrics.js',
    what: 'the detail stops naming the buried destination, leaving a count that cannot say whether to merge or separate',
    find: "        text: a.txt, under: b.txt,",
    to: "        text: '', under: ''," },

  // services_panel.js - extracted 2026-08-27 from gen_internal.js. MEASURED the
  // same day across the 18 maps that draw an internal sheet: NINE of its 35
  // labelled branches are dark, and they include a whole layout (panelCols, 0
  // maps), the whole panelScale opt-out (0), the fare note (0) and keyCols:1 (0).
  // Covered by the byte gate instead: the plain layout (12), panelGroups (5),
  // panelCorridors (1, High Wycombe), the not-shown note (6), a subtitle fitted
  // down (2) and the compressed Key pitch (1, Ely Co-op).
  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'minority.json is never unlinked, so a rebuild whose words went leaves the previous build one behind (OA-529)',
    find: "    if (!notes) { fs.unlinkSync(file); return notes; }",
    to: "    if (!notes) { return notes; }" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'minority.json carries the workings as well as the words, so the portal would copy journey counts it never prints (OA-529)',
    find: "out[r] = { long: notes[r].long, short: notes[r].short };",
    to: "out[r] = notes[r];" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the type scale can no longer be turned off, so the hand-tuned sizes it replaced are unreachable',
    find: "  const PS = PANEL_SCALE_ON ? { head:5.0, title:3.5, sub:2.9, dense:2.45 } : null;",
    to: "  const PS = { head:5.0, title:3.5, sub:2.9, dense:2.45 };" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the no-scale panel loses the 2mm nudge under its heading, so every ungated row moves up',
    find: "  if(!PS) py+=2;",
    to: "  if(!PS) py+=0;" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'panelCols fills row-major, so a column no longer reads top to bottom',
    find: "      const col=Math.floor(i/per), row=i%per;",
    to: "      const col=i%nCol, row=Math.floor(i/nCol);" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the panelCols badge loses its legibility floor, so a tight row prints an unreadable disc rather than warning',
    find: "    const pcolsBadgeR = Math.min(PBR-0.6, Math.max(1.8, crow/2-0.5));",
    to: "    const pcolsBadgeR = Math.min(PBR-0.6, Math.max(0.8, crow/2-0.5));" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'a panelCols subtitle is measured to the sheet trim again, so column one runs under column two',
    find: "      const _sfz=(PRINT_SAFE==null)?_ssz:subFit(r,_stext,_sx,_ssz,cx+cw);",
    to: "      const _sfz=(PRINT_SAFE==null)?_ssz:subFit(r,_stext,_sx,_ssz,297-PRINT_SAFE);" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'subFit shrinks past the 2.4mm print floor instead of refusing and saying so',
    find: "    if(want >= 2.4) return Math.floor(want*100)/100;",
    to: "    if(want >= 0) return Math.floor(want*100)/100;" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the corridor note claims a shared palette on a town that has none',
    find: "      const txt = RJ.corridorNote || (CPAL",
    to: "      const txt = RJ.corridorNote || (true" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'corridorNote:false stops suppressing the sentence',
    find: "    if(RJ.corridorNote!==false){",
    to: "    if(true){" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the duplicated route-number prefix is dropped whether or not printSafe is set, so an ungated town changes',
    find: "      const d = (PRINT_SAFE!=null && !stacked && d0[0])",
    to: "      const d = (!stacked && d0[0])" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'keyCols is ignored and every Key takes the two-column default',
    find: "  const KEY_COLS = Math.max(1, Math.min(3, (DESIGN.keyCols|0) || 2));",
    to: "  const KEY_COLS = 2;" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the Key lists every category again, including ones this sheet draws none of',
    find: "  const key=KEY_ALL.filter(([cat])=>pois.some(p=>p.cat===cat));",
    to: "  const key=KEY_ALL.slice();" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the Key pitch is measured against a footer plate a footerSafe:false sheet does not draw',
    find: "    if((!FTIER && !AE) || !FOOTER_SAFE) return KROW;",
    to: "    if(!FTIER && !AE) return KROW;" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the tier rows are counted off the frequency block again, so a sheet explains a weight no drawn lane uses',
    find: "const used = new Set(order.map(r=>(RJ.frequency||{})[r]).filter(Boolean));",
    to: "const used = new Set(Object.values(RJ.frequency||{}));" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the not-shown note loses its short fallback, so a row one word too long says nothing at all',
    find: "    for(const s of subForms(sub)) for(const note of [NOT_SHOWN_NOTE, NOT_SHOWN_SHORT]){",
    to: "    for(const s of subForms(sub)) for(const note of [NOT_SHOWN_NOTE]){" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'a one-point trim counts as drawn, so a service with no line on the map is badged in silence',
    find: "  const NOT_DRAWN = new Set(panelOrder.filter(r=>!(TRIM && TRIM[r] && TRIM[r].pts && TRIM[r].pts.length>=2 && drawsInFrame(TRIM[r].pts))));",
    to: "  const NOT_DRAWN = new Set(panelOrder.filter(r=>!(TRIM && TRIM[r] && TRIM[r].pts)));" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the fare note wraps at 48 characters, so its box and the panel below it move',
    find: "    for(const wd of words){ if((cur+' '+wd).trim().length>38){ lines.push(cur.trim()); cur=wd; } else cur+=' '+wd; }",
    to: "    for(const wd of words){ if((cur+' '+wd).trim().length>48){ lines.push(cur.trim()); cur=wd; } else cur+=' '+wd; }" },

  // The shared section drawn once (OA-176 4.24, 2026-09-05): a styled
  // internalCorridors family keeps its colours and takes one lane, and the
  // stretch where its members co-run is drawn once more from the leader's
  // geometry. No committed map carries a style, so these five are the only
  // thing under the code until one does.
  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "a styled family is colour-aliased like a plain one, so the 305 is drawn green — the merge Ramsey's S1 forbids",
    find: "    if(g.style && g.style[l]) continue;                  // a styled family keeps its colours",
    to: "    if(false) continue;" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "an unknown style is read as the plain bundle instead of refused, so a typo silently recolours a member",
    find: "      if(!STYLES.has(v.style)) throw new Error(",
    to: "      if(false) throw new Error(" },

  // complexity_score.js writes complexity.json only under --apply (OA-493,
  // 2026-09-28): the tracked S2 output was rewritten by runs made only to read it.
  { suite: 'complexity_score_apply.test.js', file: 'complexity_score.js',
    what: "the scorer writes complexity.json on every run again, so reading a score rewrites a committed S2 file",
    find: "if (apply) fs.writeFileSync(path.join(dir, 'complexity.json'), JSON.stringify(out, null, 2));",
    to: "fs.writeFileSync(path.join(dir, 'complexity.json'), JSON.stringify(out, null, 2));" },

  // K5 and D5 are counted over the sheet's frame (engine release 3, buses-data plan
  // item 19), and the frame is the generator's own (sheet_frame.js).
  { suite: 'sheet_frame.test.js', file: 'complexity_score.js',
    what: "the gate counts every matched point again, so a place is refused for crowding drawn off the paper",
    find: "  if (!inFrame) return pts;",
    to: "  return pts;" },
  { suite: 'sheet_frame.test.js', file: 'sheet_frame.js',
    what: "the gate works the footer out differently from the generator, so it counts a frame nobody draws",
    find: "  const FOOTER_PLATE_TOP = footerPlateTop(internalFooter(RJ).opts);",
    to: "  const FOOTER_PLATE_TOP = footerPlateTop(internalFooter(RJ).opts) - 2;" },
  { suite: 'spread_choice.test.js', file: 'spread_choice.js',
    what: "the spread is chosen on silent faults and soft defects alone, so artwork it buries under the legend is not counted",
    find: "  for (const k of ['silent', 'blocked', 'hard', 'noHelp', 'soft']) {",
    to: "  for (const k of ['silent', 'blocked', 'noHelp', 'soft']) {" },
  { suite: 'spread_choice.test.js', file: 'spread_choice.js',
    what: "a drawing that refused to draw something beats a complete one on defect counts, and the build then stops",
    find: "  for (const k of ['silent', 'blocked', 'hard', 'noHelp', 'soft']) {",
    to: "  for (const k of ['silent', 'hard', 'noHelp', 'soft']) {" },
  { suite: 'spread_choice.test.js', file: 'spread_choice.js',
    what: "a drawing that lost its help panel beats one that kept it on soft defects, so the panel goes where it would have fitted",
    find: "  for (const k of ['silent', 'blocked', 'hard', 'noHelp', 'soft']) {",
    to: "  for (const k of ['silent', 'blocked', 'hard', 'soft']) {" },
  { suite: 'spread_choice.test.js', file: 'spread_choice.js',
    what: "the left-off help panel is not noticed in the build's warnings, so the choice never counts it",
    find: "/was left off/.test(w.text)",
    to: "/NOT DRAWN/.test(w.text)" },
  { suite: 'spread_choice.test.js', file: 'spread_choice.js',
    what: "an unstamped draft is drawn without publicSheet.generated, page.js refuses both drawings, and no town is ever spread",
    find: "    if (routesJson.publicSheet && !routesJson.publicSheet.generated) {",
    to: "    if (false) {" },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: "every member's blocks land in the same place — the phase is lost, which is what a dropped stroke-dashoffset would do on the web",
    find: "  return phase > 0 ? `0 ${f(phase)} ${f(block)} ${f(P - block - phase)}` : `${f(block)} ${f(P - block)}`;",
    to: "  return `${f(block)} ${f(P - block)}`;" },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: "a run continues across a change of group, so a period cut for three members tiles a stretch shared by two",
    find: "    if (key != null && cur && cur.key === key) { cur.i1 = i; continue; }",
    to: "    if (key != null && cur) { cur.i1 = i; continue; }" },

  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: "the parallel is offset to the RIGHT of travel, so the members' order across the lane is mirrored",
    find: "    v.push(L < 1e-9 ? (v[i - 1] || [0, 0]) : [-dy / L * d, dx / L * d]);",
    to: "    v.push(L < 1e-9 ? (v[i - 1] || [0, 0]) : [dy / L * d, -dx / L * d]);" },

  // complexity_ladder.js - extracted 2026-08-27 from gen_internal.js. MEASURED
  // the same day across the 18 maps that draw an internal sheet: only THREE
  // declare corridor families and only ONE - High Wycombe - sets coreBox,
  // stopThinning or corridorPalette at all, so 14 of the 39 labelled branches
  // are dark to the byte gate. Every hand override of the box (w, h, at,
  // minRun), the whole object form of stopThinning, both "true" shorthands and
  // the anchor refusal are certified by complexity_ladder.test.js alone.
  // design.partnerBox (buses-data OA-534): no map adopts it yet, so only the
  // suite stands under it. Un-rotating the wrong way leaves rotation 0 exact and
  // tilts every other partner's box, which is the case a town at -1.7 lives in.
  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "the partner box is un-rotated the wrong way, so a rotated partner's box is drawn tilted on this sheet",
    find: "  const toLL = (u,v) => { const e=u*cs+v*sn, s=-u*sn+v*cs;        // un-rotate",
    to: "  const toLL = (u,v) => { const e=u*cs-v*sn, s=u*sn+v*cs;        // un-rotate" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "a blocked partner-box label corner stops sliding, so a long edge with one icon at its end takes no label",
    find: "      const x0 = (sx>0 ? c[0]+g : c[0]-g-w) + sx*2*k, y0 = sy>0 ? c[1]+g : c[1]-g-ts;",
    to: "      const x0 = (sx>0 ? c[0]+g : c[0]-g-w), y0 = sy>0 ? c[1]+g : c[1]-g-ts;" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "the partner box ring is left open, so its last edge is never drawn",
    find: "  pts.push(pts[0]);\n  return { pts, label: PBOX.label||null };",
    to: "  return { pts, label: PBOX.label||null };" },

  // design.partnerBox.fit (buses-data OA-089) fits the frame to partnerBoxRing and
  // draws partnerBoxGeometry; the two must be one outline, or the frame is fitted
  // to a box the sheet does not draw.
  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "the drawn partner box is shifted one point round its ring, so the frame is fitted to an outline the sheet does not draw",
    find: "  const pts = ring.slice(0,-1).map(XY);",
    to: "  const pts = ring.slice(1).map(XY);" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "every partner box refits the frame, so a sheet that only draws the box loses its stop fit",
    find: "  if(!PBOX || PBOX.fit !== true) return null;",
    to: "  if(!PBOX) return null;" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "a family of one becomes a family, so a lone route is bundled with nothing and loses its own lane",
    find: "    if(list.length<2) continue;",
    to: "    if(list.length<1) continue;" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "the {routes:[…]} spelling of a family is read as empty, so the town silently draws no bundle",
    find: "    const members=Array.isArray(v)?v:((v&&v.routes)||[]);",
    to: "    const members=Array.isArray(v)?v:[];" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "a lead named among its own members is listed twice, so it takes two slots in the badge stack",
    find: "    const list=[k].concat(members.filter(r=>r!==k));",
    to: "    const list=[k].concat(members);" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "colour aliasing invents a palette key, which changes Object.keys(C) and therefore the draw order",
    find: "    if(m in C) C[m] = C[l];",
    to: "    C[m] = C[l];" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "a member with no text colour acquires the lead’s, so a badge is lettered against the wrong ink",
    find: "    if(TXT && (m in TXT)) TXT[m] = TXT[l];",
    to: "    if(TXT) TXT[m] = TXT[l];" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "a route outside every family gets an undefined lane, so the offset maths loses it",
    find: "  const laneKey = CORR ? (r=>CORR.lead[r]||r) : (r=>r);",
    to: "  const laneKey = CORR ? (r=>CORR.lead[r]) : (r=>r);" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "rung 1 starts reporting a shared colour, so a bundled member is force-badged like a rung-3 line",
    find: "  const colourShared = r => !!(CPAL && CPAL.lead[r]);",
    to: "  const colourShared = r => !!((CPAL && CPAL.lead[r]) || (CORR && CORR.lead[r]));" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "coreBox:true stops meaning \"the box with every default\" and turns the rung off instead",
    find: "  const CBOX = RJ.coreBox ? (RJ.coreBox===true?{}:RJ.coreBox) : null;",
    to: "  const CBOX = (RJ.coreBox && RJ.coreBox!==true) ? RJ.coreBox : null;" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "stopThinning:true stops meaning \"thin, with every default\" and turns the rung off instead",
    find: "  const THIN = RJ.stopThinning ? (RJ.stopThinning===true?{}:RJ.stopThinning) : null;",
    to: "  const THIN = (RJ.stopThinning && RJ.stopThinning!==true) ? RJ.stopThinning : null;" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "a hand width grows the box eastwards instead of about its centre, so the town centre moves",
    find: "    if(CBOX.w!=null){ const cx=(x0+x1)/2; x0=cx-CBOX.w/2; x1=cx+CBOX.w/2; }",
    to: "    if(CBOX.w!=null){ x1=x0+CBOX.w; }" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "coreBox.at is read as the top-left corner rather than the centre, so the box lands half a box out",
    find: "      x0=CBOX.at[0]-w/2; x1=CBOX.at[0]+w/2; y0=CBOX.at[1]-h/2; y1=CBOX.at[1]+h/2; }",
    to: "      x0=CBOX.at[0]; x1=CBOX.at[0]+w; y0=CBOX.at[1]; y1=CBOX.at[1]+h; }" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "label:\"\" falls back to \"town centre\", so a town that asked for a wordless box gets words",
    find: "    return { x0,y0,x1,y1, label:(CBOX.label!=null?CBOX.label:'town centre'), sublabel:CBOX.sublabel||null };",
    to: "    return { x0,y0,x1,y1, label:(CBOX.label||'town centre'), sublabel:CBOX.sublabel||null };" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "the box boundary becomes exclusive, so a route ending exactly on the edge is drawn into the box",
    find: "  const inCore = p => !!CORE && p[0]>=CORE.x0 && p[0]<=CORE.x1 && p[1]>=CORE.y0 && p[1]<=CORE.y1;",
    to: "  const inCore = p => !!CORE && p[0]>CORE.x0 && p[0]<CORE.x1 && p[1]>CORE.y0 && p[1]<CORE.y1;" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "minRun:0 stops disabling the stub filter, so the one escape hatch from it is unreachable",
    find: "  const MINRUN = CBOX ? (CBOX.minRun!=null?CBOX.minRun:2.5) : 0;",
    to: "  const MINRUN = CBOX ? (CBOX.minRun||2.5) : 0;" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "the interchange bar rises to three lines, so a two-route stop loses its tick everywhere",
    find: "  const minLines = THIN.minLines!=null?THIN.minLines:2;",
    to: "  const minLines = THIN.minLines!=null?THIN.minLines:3;" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "termini have to be asked for, so stopThinning:true silently deletes every end stop",
    find: "    if(THIN.termini!==false){ keep.add(chain[0]); keep.add(chain[chain.length-1]); }",
    to: "    if(THIN.termini===true){ keep.add(chain[0]); keep.add(chain[chain.length-1]); }" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "interchanges are counted per ROUTE, so a bundled 1/1A/1B reads as three lines at one stop",
    find: "    for(const a of new Set(chain)) (lanes[a]=lanes[a]||new Set()).add(lane); }",
    to: "    for(const a of new Set(chain)) (lanes[a]=lanes[a]||new Set()).add(r); }" },

  { suite: 'complexity_ladder.test.js', file: 'complexity_ladder.js',
    what: "the hand drop list is applied before the anchor is added, so drop can no longer remove it",
    find: "  keep.add(ANCHOR);                                    // the interchange always stays\n  for(const a of (THIN.drop||[])) keep.delete(a);",
    to: "  for(const a of (THIN.drop||[])) keep.delete(a);\n  keep.add(ANCHOR);                                    // the interchange always stays" },


  // engine_version.js - the template hash stopped being a hand-kept list of five
  // on 2026-08-27 and became the transitive closure of what the entry points
  // require. It had to: ten extractions moved most of gen_internal.js into
  // siblings, and MEASURED that day, appending a line to services_panel.js or
  // complexity_ladder.js moved the hash not at all. labeller.js and footer.js had
  // never been in it. These four break the walk in the four ways that matter.
  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: "the _dep/_from idiom is no longer followed, so every module extracted from a generator falls back outside the hash",
    // Re-anchored 2026-09-02 (OA-224 Tier 3.4): the two spellings became one
    // alternation when the resolver moved to engine_paths.js.
    find: "  /_(?:dep|from)\\(\\s*['\"]([\\w.-]+\\.js)['\"]\\s*\\)/g,               // _dep('x.js') / _from('x.js')",
    to: "  /_NEVER_MATCHES_\\(([\\w.-]+\\.js)\\)/g,                            // _dep('x.js') / _from('x.js')" },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: "only _dep is followed and not _from — the half-migration that dropped dash_fit.js out of the closure while the file COUNT stayed at 21",
    find: "  /_(?:dep|from)\\(\\s*['\"]([\\w.-]+\\.js)['\"]\\s*\\)/g,               // _dep('x.js') / _from('x.js')",
    to: "  /_dep\\(\\s*['\"]([\\w.-]+\\.js)['\"]\\s*\\)/g,                          // _dep('x.js') / _from('x.js')" },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: "path.join(__dirname,\"x.js\") is no longer followed, so font_metrics.js and qr.js leave the hash",
    // Re-anchored 2026-08-30: the pattern gained one level of nested parens.
    find: "  /path\\.join\\((?:[^()]|\\([^()]*\\))*?['\"]([\\w.-]+\\.js)['\"]\\s*\\)/g, // path.join(<dir expr>, 'x.js')",
    to: "  /path\\.NEVER\\((?:[^()]|\\([^()]*\\))*?['\"]([\\w.-]+\\.js)['\"]\\s*\\)/g, // path.join(<dir expr>, 'x.js')" },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: "the closure comes back in discovery order, so reordering two requires reports a different engine",
    // Re-anchored 2026-08-30: placeEngineFiles() ends with the same line.
    find: "  // Sorted, so the hash cannot depend on the order the requires happen to appear\n  // in \u2014 an extraction reorders them constantly.\n  return [...seen].sort();",
    to: "  return [...seen];" },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: "a name is followed whether or not the file exists, so a typo in a require invents a hashed file",
    find: "        if (!seen.has(dep) && fs.existsSync(path.join(sk, dep))) queue.push(dep);",
    to: "        if (!seen.has(dep)) queue.push(dep);" },

  // line_endings.js - the normalisation the engine hash, sync_ci_reference.js and
  // the vendoring drift check all share. It was three copies until 2026-08-28,
  // two of them written hours apart WITH THE SAME BUG, so these mutations are
  // aimed at the one implementation now.
  //
  // TWO SUITES ARE NAMED ON PURPOSE. The first pair runs engine_version.test.js,
  // because a change here has to be caught THROUGH A CONSUMER — an engine version
  // that is a property of the checkout is the failure that started this, and a
  // unit test of the helper alone would not have said so. The third runs the
  // helper's own suite, because the fault it describes is not visible in a hash
  // at all: it rewrites the file.
  { suite: 'engine_version.test.js', file: 'line_endings.js',
    what: "line endings go back into the hash, so one commit reports a different engine per checkout",
    find: "    if (buf[i] === CR && buf[i + 1] === LF) continue;",
    to: "    if (false) continue;" },

  { suite: 'engine_version.test.js', file: 'line_endings.js',
    what: "a bare CR is stripped as well as a CRLF pair, so a real content change can hide inside one",
    find: "    if (buf[i] === CR && buf[i + 1] === LF) continue;",
    to: "    if (buf[i] === CR) continue;" },

  // THE ONE THAT CORRUPTED A FIXTURE. Routing the bytes through a UTF-8 string
  // rewrites every byte that is not legal UTF-8 as U+FFFD, and it did that to
  // March's atco2name_all.json — a raw 0x92, the CP1252 quote in "Ramsey St
  // Mary's" — on its first real run. The hash suites cannot see this: the engine
  // sources are all ASCII, so mutating this way leaves the engine version alone.
  // Only a test that feeds it a byte no decoder can represent goes red.
  { suite: 'line_endings.test.js', file: 'line_endings.js',
    what: "the bytes go through a UTF-8 string again, so anything that is not valid UTF-8 is rewritten as U+FFFD",
    find: "function lfBytes(buf) {",
    to: "function lfBytes(buf) {\n  return Buffer.from(buf.toString('utf8').split('\\r\\n').join('\\n'), 'utf8');" },


  // north_arrow.js - extracted 2026-08-27 from gen_internal.js, and the
  // best-covered module of the phase: MEASURED across the 18 maps with an
  // internal sheet, 12 of its 17 labelled branches are live and 13 maps have
  // their arrow moved off the configured spot by the blank-space search. Note
  // the one that only LOOKS dark: northArrow.angle is taken by no internal
  // sheet and by TWELVE derived ones, because schematize_internal.js and
  // diagram_internal.js inject it - the probe renders internal.svg only.
  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "the arrow needs asking for, so every town that lets the engine own it loses its compass",
    find: "  const on = !!(IR && IR.northArrow!==false);",
    to: "  const on = !!(IR && IR.northArrow);" },

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "the northArrow config object is never read, so x, y, len and angle are all ignored",
    find: "  const NA = (IR && IR.northArrow && IR.northArrow!==true) ? IR.northArrow : {};",
    to: "  const NA = {};" },

  // NOT HERE, and deliberately: dropping the `!==true` guard so that NA becomes
  // the boolean `true` is an EQUIVALENT MUTANT. Every read of NA is a property
  // access - NA.len, NA.angle, NA.x, NA.y - and `true.len` is undefined exactly
  // as `{}.len` is, so the guard cannot change an output. It is kept for what it
  // says, not for what it does; the mutation above breaks the same line in the
  // way that IS observable. (Same shape as badgeStack's one-element fast path.)

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "a given angle is used as radians, so every schematic and diagram points 57x the wrong way",
    find: "  const ANG = NA.angle!=null ? NA.angle*Math.PI/180",
    to: "  const ANG = NA.angle!=null ? NA.angle" },

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "north is derived with the rotation instead of against it, mirroring the compass on every rotated town",
    find: "            : Math.atan2(-Math.cos(-theta), Math.sin(-theta));",
    to: "            : Math.atan2(-Math.cos(theta), Math.sin(theta));" },

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "the footprint shrinks to the shaft, so the N and the arrowhead are drawn over whatever is there",
    find: "    return [Math.min(bx,tx)-3.4, Math.min(by,ty)-4.6, Math.max(bx,tx)+3.4, Math.max(by,ty)+4.6];",
    to: "    return [Math.min(bx,tx), Math.min(by,ty), Math.max(bx,tx), Math.max(by,ty)];" },

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "the reservation is taken at the OLD spot, so an auto-placed arrow is left unprotected",
    find: "    reserve(...box(at.x, at.y));",
    to: "    reserve(...box(14, 150));" },

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "an auto placement moves the arrow but never records it, so the drawing goes back to the config",
    find: "      at.x=got.x; at.y=got.y; at.auto=true;",
    to: "      at.auto=true;" },

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "a sheet with no clear spot moves the arrow to nowhere instead of leaving it be",
    find: "      warn('northArrow: no clear spot found on this sheet; left at the configured '",
    to: "      at.x=got.x; at.y=got.y;\n      warn('northArrow: no clear spot found on this sheet; left at the configured '" },

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "the search is given the base point rather than the whole device, so the N may sit on ink",
    find: "    const got = spotSearch(box, at.x, at.y, 0.02);",
    to: "    const got = spotSearch((x,y)=>[x,y,x,y], at.x, at.y, 0.02);" },

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "the letter N is drawn at the tip rather than beyond it, so it sits inside the arrowhead",
    find: "    out(`<text x=\"${(tx+c*3).toFixed(2)}\" y=\"${(ty+s*3+1).toFixed(2)}\" font-family=\"Arial\" font-weight=\"bold\" font-size=\"3.4\" fill=\"#666\" text-anchor=\"middle\">N</text>`);",
    to: "    out(`<text x=\"${tx.toFixed(2)}\" y=\"${ty.toFixed(2)}\" font-family=\"Arial\" font-weight=\"bold\" font-size=\"3.4\" fill=\"#666\" text-anchor=\"middle\">N</text>`);" },

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: "coordinates go out unrounded, so a re-render moves bytes nobody changed",
    find: "    out(`<line x1=\"${bx.toFixed(2)}\" y1=\"${by.toFixed(2)}\" x2=\"${tx.toFixed(2)}\" y2=\"${ty.toFixed(2)}\" stroke=\"#666\" stroke-width=\"0.8\"/>`);",
    to: "    out(`<line x1=\"${bx}\" y1=\"${by}\" x2=\"${tx}\" y2=\"${ty}\" stroke=\"#666\" stroke-width=\"0.8\"/>`);" },


  // feature_labels.js - extracted 2026-08-27 from gen_internal.js, the block
  // extraction 7 left behind. MEASURED across the 18 maps with an internal
  // sheet: 17 of its 34 labelled branches are dark, and among them is every
  // fault path of all four guards. That is the guards WORKING - each was
  // written after a shipped sheet went wrong and the boards were then fixed -
  // but it also means the byte gate certifies none of them. Delete a guard and
  // all 20 maps stay byte-identical, until the next town sites a label badly.
  // 2026-12-02, the road that read as a bus route (Wokingham's A321 and A329). Three
  // behaviours no byte gate can name: the estate's roads are few, and a sheet that
  // goes back to amber is merely a different sheet. These are what say it is WRONG.
  { suite: 'linear_features.test.js', file: 'linear_features.js',
    what: 'a road is drawn as one solid band again, so it reads as a bus route',
    find: '    if(st.cased){',
    to: '    if(false){' },
  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "a road is named in the feature's text colour again, so the drafted blue makes 'A329' read as water",
    find: "const isSign = f => !!f && (f.labelStyle || (f.type === 'road' ? 'sign' : 'text')) === 'sign';",
    to: 'const isSign = f => false;' },
  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: 'auto siting takes the longest run of GEOMETRY again, so a name sits by a stretch buried under a route',
    find: '    const order = seen.length ? [longest(seen), longest(runs)] : [longest(runs)];',
    to: '    const order = [longest(runs)];' },

  // Engine 1.2.2, Chatteris: "High Street" beside a drain, and T7 and 303 ending unmarked at
  // East Park Street. Both keys are the drafter's and no fixture sets them, so no byte gate
  // sees either fix.
  { suite: 'road_labels.test.js', file: 'road_labels.js',
    what: 'roadNameOneRun keeps every run, so the label is the centroid of five villages again',
    find: '    const segs = oneRun(agg[n].segs, inFrame);',
    to: '    const segs = agg[n].segs;' },
  { suite: 'road_labels.test.js', file: 'road_labels.js',
    what: 'a run with no length in the frame can still win, so an off-frame High Street is labelled',
    find: '    if(inLen[root] > 0 && (best === null || inLen[root] > inLen[best])) best = root;',
    to: '    if(best === null || inLen[root] > inLen[best]) best = root;' },
  { suite: 'road_labels.test.js', file: 'road_labels.js',
    what: 'runs never join, so a road broken by an unnamed junction edge is labelled on its shorter half',
    find: '  const near = (a, b) => Math.hypot(a[0]-b[0], a[1]-b[1]) <= RUN_GAP;',
    to: '  const near = (a, b) => Math.hypot(a[0]-b[0], a[1]-b[1]) <= 0;' },
  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: "the anchor's Key row draws the anchor's own 3.4 mm square, which anchor-off-frame reads as the anchor",
    find: 'width="3.2" height="3.2" rx="0.5" fill="#111"/>`);',
    to: 'width="3.4" height="3.4" rx="0.5" fill="#111"/>`);' },
  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: "the anchor row is drawn on the last line-weight row instead of below it",
    find: '    const ty = py+KFIRST+(KEYROWS + (FTIER?0:0.5))*KROW_FIT;',
    to: '    const ty = py+KFIRST+(KEYROWS - 1)*KROW_FIT;' },

  // Engine 1.2.1, Hartshill: "to Dordon" over "Coventry Canal". The fixture estate has no
  // auto name under a caption, so no byte gate sees either half of the fix.
  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: 'auto siting ignores its veto, so a re-sited name lands back under the caption that covered it',
    find: '          if(veto && veto(box)) continue;',
    to: '' },
  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the second look re-sites a feature name without the placed labels, and Hartshill's names stay under its captions",
    find: '    const again = autoFeatureLabel(f, txt, f.labelSize||4, hitsLabel);',
    to: '    const again = autoFeatureLabel(f, txt, f.labelSize||4);' },
  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: 'a name with nowhere clear keeps its old spot, so it is printed under the caption after all',
    find: '    else delete AUTOPOS[f.key];',
    to: '' },
  { suite: 'feature_labels.test.js', file: 'gen_internal.js',
    what: 'gen_internal hands the second look no labels, so it never fires and Hartshill is back as it was',
    find: 'labelBoxes: LAB.solve().filter(r=>r.placed && r.b).map(r=>r.b) });   // a feature name gives way',
    to: 'labelBoxes: [] });   // a feature name gives way' },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "a hidden feature keeps its name, so a suppressed river is labelled on empty paper",
    find: "    if(ov.hide || lov.hide || !f.labelPos) return;",
    to: "    if(lov.hide || !f.labelPos) return;" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the coreBox guard goes, so a feature name prints inside the town-centre box",
    find: "    if(inCore([x,y])){",
    to: "    if(false){" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the panel guard goes, and a river name is struck across the Services list again",
    find: "    if(x>MX1+2){",
    to: "    if(false){" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the panel guard measures from the wrong edge, so nothing to the right ever trips it",
    find: "    if(x>MX1+2){",
    to: "    if(x>MX1+200){" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the footer guard goes, so six sheets print a name under the plate that covers it",
    find: "    if(FOOTER_SAFE && y>FOOTER_PLATE_TOP-1.5){",
    to: "    if(false){" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the footer guard loses its 1.5mm margin, so a name touching the plate is let through",
    find: "    if(FOOTER_SAFE && y>FOOTER_PLATE_TOP-1.5){",
    to: "    if(FOOTER_SAFE && y>FOOTER_PLATE_TOP+1.5){" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the stranded-label check is measured against ALL the geometry, including the part clipped off the page",
    find: "          if(!inFrame([px,py])) continue;",
    to: "          if(false) continue;" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "a long span is tested only at its ends, so a line crossing the frame reads as entirely clipped",
    find: "          const n = Math.max(2, Math.min(64, Math.ceil(Math.hypot(vx,vy)/2)));",
    to: "          const n = 1;" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the stranded threshold triples, so a name 70mm from its river passes without a word",
    find: "      else if(best > 25)",
    to: "      else if(best > 75)" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "\"no geometry at all\" and \"all of it clipped\" collapse into one message, so the remedy is wrong half the time",
    find: "      if(!anyInk)",
    to: "      if(false)" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the auto path stops reading the solved position and draws at the feature default instead",
    find: "      const got = autoPos[f.key];",
    to: "      const got = autoPos[f.key] || {x:0,y:0};" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "a label offset compounds with a hand position instead of losing to it",
    find: "    if(lov.pos){ x=lov.pos.x; y=lov.pos.y; } else if(lov.offset){ x+=lov.offset.dx; y+=lov.offset.dy; }",
    to: "    if(lov.pos){ x=lov.pos.x; y=lov.pos.y; } if(lov.offset){ x+=lov.offset.dx; y+=lov.offset.dy; }" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the label stops following the feature nudge, so a moved river leaves its name behind",
    find: "    x+=(ov.move&&ov.move.dx)||0; y+=(ov.move&&ov.move.dy)||0;               // follow the feature nudge",
    to: "    x+=0; y+=0;               // follow the feature nudge" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "an override text of \"\" falls back to the feature label, so there is no way to draw the line unnamed",
    find: "    const text=lov.text!=null?lov.text:f.label;",
    to: "    const text=lov.text||f.label;" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "labelItalic:false stops meaning upright, so every feature name is italic whatever the town says",
    find: "    const italic=f.labelItalic!==false, size=f.labelSize||4, anchor=lov.anchor||null;",
    to: "    const italic=true, size=f.labelSize||4, anchor=lov.anchor||null;" },

  { suite: 'feature_labels.test.js', file: 'feature_labels.js',
    what: "the feature name goes out unescaped, so an ampersand in a river name breaks the SVG",
    find: "${anchor?` text-anchor=\"${anchor}\"`:''} fill=\"${f.labelColor||'#7fb0d8'}\">${esc(text)}</text>`);",
    to: "${anchor?` text-anchor=\"${anchor}\"`:''} fill=\"${f.labelColor||'#7fb0d8'}\">${text}</text>`);" },

  // The provenance date. A byte gate cannot catch any of these three: it compares a
  // generator against its OWN previous output, so a date that is wrong on every map
  // reproduces perfectly for ever. That is how "(June 2026)" survived on 20 maps
  // until a member of the public reported errors on a sheet whose footer said it had
  // been cross-checked (OA-153).
  { suite: 'provenance_date.test.js', file: 'gen_internal.js',
    what: "the internal footer goes back to a hardcoded cross-check date, identical and wrong on every map",
    find: "const CHECKED_AT = RJ.checkedAt ? ` (${RJ.checkedAt})` : '';",
    to: "const CHECKED_AT = ' (June 2026)';" },

  { suite: 'provenance_date.test.js', file: 'gen_external_radial.js',
    what: "an absent checkedAt falls back to validFrom - a DIFFERENT claim, and already wrong on Huntingdon",
    find: "cross-checked with operators at bustimes.org${D.checkedAt ? ` (${D.checkedAt})` : ''}.`,",
    to: "cross-checked with operators at bustimes.org${D.checkedAt ? ` (${D.checkedAt})` : ` (${D.validFrom})`}.`," },

  // THE TWO BELOW WERE INVISIBLE UNTIL 2026-09-12, and not because the suite was
  // weak: provenance_date.test.js ran over a HAND-TYPED list of two generators while
  // four draw an attribution band, so gen_boarding.js and place/gen_external_places.js
  // were outside the only test in this repository that reads a generator as text.
  // Measured, not argued - the committed test was run against both mutations in a
  // scratch engine and was GREEN on each. The population is now derived from
  // engine_version.js and filtered by footerBand(), so adding a generator adds it here.
  //
  // gen_boarding.js also held ZERO mutations of any kind before these (OA-001's
  // "1 / 4 / 0 / 1 / 1" count, the review's engine N26), so it was the only entry
  // point in its hash whose greenness had never been seen to go red.
  //
  // The place half cannot be mutated from here - prove-red copies the TOWN assets to
  // the scratch dir and the place skill is not copied, so PLACE_PRESENT is false and
  // those files drop out of the population. That is announced by the test rather than
  // silent, and it is why only the two town-side mutations live here.
  { suite: 'provenance_date.test.js', file: 'gen_boarding.js',
    what: "the boarding footer gains a hardcoded month-year - the OA-153 fault in the generator the typed list omitted",
    find: "  validFrom: RJ.validFrom || 'Summer 2026',",
    to: "  validFrom: 'June 2026'," },

  { suite: 'provenance_date.test.js', file: 'gen_boarding.js',
    what: "a footer-drawing generator stops calling footerBand(), silently shrinking the population every assertion runs over",
    find: "out(FOOTER.footerBand({ ...FOOTER_OPTS,",
    to: "out(FOOTER.footerPlate2({ ...FOOTER_OPTS," },

  // dash_fit.js - extracted 2026-08-30 from three copies of the same primitive
  // (OA-167). The whole reason it exists is that a comment saying "change one,
  // change all three" failed TWICE, so the mutations below are what the comment
  // could not be. Note the first one especially: it restores the design that was
  // tried, measured and REJECTED, and a suite that stays green under it is a suite
  // that would let the rejected design come back.
  { suite: 'dash_fit.test.js', file: 'dash_fit.js',
    what: 'the fit target goes back to a whole number of cycles - the design measured on 2026-08-29 and rejected, which took the estate from 2 slivers to SIX',
    find: "const DASH_TARGET = (DASH_ON + DASH_OFF / 2) / DASH_CYCLE;",
    to: "const DASH_TARGET = 1;" },

  { suite: 'dash_fit.test.js', file: 'dash_fit.js',
    what: 'tailInk always answers zero, so every pattern looks clean and the measure certifies whatever it is given',
    find: "  return r < on ? r : 0;",
    to: "  return 0;" },

  { suite: 'dash_fit.test.js', file: 'dash_fit.js',
    what: 'polylineLength measures the straight line between the ends instead of the drawn path, so a multi-point spoke is fitted to the wrong length',
    find: "    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);",
    to: "    len = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);" },

  // build_log.js MEASURED - the third severity (OA-118, 2026-08-30). Two of the
  // three below are about ORDER and ANCHORING rather than about the pattern, which
  // is where this rule can actually go wrong: it is the one rule in that file that
  // classifies on a prefix, and both of its neighbours are phrase rules.
  { suite: 'build_log.test.js', file: 'build_log.js',
    what: 'the phrase rules are consulted before the measurement prefix, so a measurement whose payload says "not drawn" is filed as a refusal and blocks the build',
    find: "  if (MEASURED.test(String(line))) return 'MEASURED';\n  return (REFUSED.test(line) || MEANINGLESS.test(line) || OVERFLOWED.test(line) || OVERPRINTED.test(line)\n          || CRASHED.test(line) || OFF_CHAIN.test(line)) ? 'BLOCKING' : 'WARN';",
    to: "  const base = (REFUSED.test(line) || MEANINGLESS.test(line) || OVERFLOWED.test(line) || OVERPRINTED.test(line)\n          || CRASHED.test(line) || OFF_CHAIN.test(line)) ? 'BLOCKING' : 'WARN';\n  return base === 'WARN' && MEASURED.test(String(line)) ? 'MEASURED' : base;" },

  { suite: 'build_log.test.js', file: 'build_log.js',
    what: 'the measurement pattern loses its start anchor, so any message merely CONTAINING "measure:" is reclassified as a number and stops being read as a fault',
    find: "const MEASURED = /^\\s*measure:\\s/;",
    to: "const MEASURED = /measure:\\s/;" },

  { suite: 'build_log.test.js', file: 'build_log.js',
    what: 'measurements are counted with the warnings again, so every build reports more faults than it has the moment a number is recorded',
    find: "  const nw = entries.length - nm;",
    to: "  const nw = entries.length;" },

  // engine_version.js - the PLACE template (OA-168, 2026-08-30). Every one of
  // these leaves the TOWN hash working perfectly, which is exactly the state the
  // row records: 12 place maps carried a current-looking stamp across a round that
  // moved ink on nine of them.
  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: 'the place closure is empty, so the place template collapses back onto the town one and a place-generator change is invisible again',
    // Re-anchored 2026-09-02 (OA-230): the two walks became one requireClosure().
    find: "function placeEngineFiles(psk = placeAssetsDir()) { return requireClosure(psk, PLACE_ENGINE_FILES); }",
    to: "function placeEngineFiles(psk = placeAssetsDir()) { return requireClosure(psk, []); }" },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: 'a place stamp ignores the town closure, so a gen_internal.js change stops reaching the place sheet it actually draws',
    find: "function computePlaceEngineVersion(sk = SK, psk = placeAssetsDir(sk)) {\n  const h = crypto.createHash('sha256');\n  for (const name of engineFiles(sk)) {",
    to: "function computePlaceEngineVersion(sk = SK, psk = placeAssetsDir(sk)) {\n  const h = crypto.createHash('sha256');\n  for (const name of []) {" },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: 'the place walk stops following requires, so a module the place generators share drops out of the place hash',
    // Re-anchored 2026-09-02 (OA-230): the shared walker's push line is the town
    // mutation's anchor, so this one stops the place ENTRY from being walked at all.
    find: "function placeEngineFiles(psk = placeAssetsDir()) { return requireClosure(psk, PLACE_ENGINE_FILES); }",
    to: "function placeEngineFiles(psk = placeAssetsDir()) { return PLACE_ENGINE_FILES.slice().sort(); }" },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: 'the dependency scanner cannot cross a nested paren again, so dash_fit.js drops out of the closure and the dashed-spoke pattern stops being hashed at all',
    find: "  /path\\.join\\((?:[^()]|\\([^()]*\\))*?['\"]([\\w.-]+\\.js)['\"]\\s*\\)/g, // path.join(<dir expr>, 'x.js')",
    to: "  /path\\.join\\([^()]*?['\"]([\\w.-]+\\.js)['\"]\\s*\\)/g,             // path.join(<dir>, 'x.js')" },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: 'isPlaceRun matches the word anywhere in the path instead of as a folder, so a town called Placesville is stamped with the place template',
    find: "  return path.resolve(dir).split(/[\\\\/]+/).includes('Places');",
    to: "  return path.resolve(dir).includes('Places');" },

  /* labeller.js indexPass -- the numbered place index (2026-08-30, OA-078). Four
   * decisions compose into this pass and any three can be right while the fourth
   * is wrong, so there is one mutation per decision. The third is the one that
   * matters most: a pass that FORCED its markers would drive the drop count to
   * zero and print numbers a reader can neither read nor look up, which is a
   * ratcheted measure bought with a definition change. */
  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the index is numbered in placement order, so the printed list cannot be scanned',
    find: "    placed.sort((a, b) => {",
    to: "    placed.reverse(); if (false) placed.sort((a, b) => {" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'each marker is sized to its OWN digits, so a two-digit ordinal overhangs the box that was reserved',
    find: "    const widest = String(opt.from + Math.min(cap, take.length) - 1).replace(/\\d/g, '8');",
    to: "    const widest = String(opt.from + placed.length);" },

  /* OA-187 (2026-09-01) — `max` stopped being an attempt budget and became the
   * block's capacity. Four clauses, four mutations, and the first is the bug that
   * was actually shipping: it restores the old slice verbatim. The others guard
   * what the fix could plausibly have broken on its way in — an unbounded walk, a
   * box reserved for an ordinal the pass cannot issue, and a walk that overruns
   * the caller's block. */
  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the index spends its rows on candidates that cannot be numbered, so the block is left part empty beside names it never tried (the OA-187 bug, restored)',
    find: "    const take = want.slice(0, ceiling);",
    to: "    const take = want.slice(0, cap);" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the attempt walk is unbounded, so a 260-name sheet runs the placer 260 times to fill a 12-row block',
    find: "    const ceiling = Math.min(want.length, Math.max(cap * 4, cap + 40));",
    to: "    const ceiling = want.length;" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the marker box is sized from the attempt ceiling, so every sheet reserves room for an ordinal the pass can never issue',
    find: "    const widest = String(opt.from + Math.min(cap, take.length) - 1).replace(/\\d/g, '8');",
    to: "    const widest = String(opt.from + take.length - 1).replace(/\\d/g, '8');" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the walk does not stop when the block is full, so more markers are drawn on the map than the caller has rows to list',
    find: "      if (placed.length >= cap) break;      // the block is full: stop looking",
    to: "      if (false) break;" },

  /* OA-213 (2026-09-01) — the marker size stopped being a bare constant and became
   * a relationship with quality_metrics.js's own legibility floor. That is the
   * only reason this one is mutable at all: a lone 2.3 restated in two files has
   * nothing to be wrong against, which is exactly how it survived a year and 27%
   * of the board's hard defects. */
  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the index marker drops back below the print-legibility floor, so every marker on every index sheet is a hard defect again',
    find: "    const opt = Object.assign({ size: 2.4, from: 1, max: Infinity, fill: '#111', gap: 1.7 }, o || {});",
    to: "    const opt = Object.assign({ size: 2.3, from: 1, max: Infinity, fill: '#111', gap: 1.7 }, o || {});" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'the index pass FORCES its markers, so a number is stamped on reserved ink and the drop count falls for nothing',
    find: "                   fill: opt.fill, priority: 0, seq: this.items.length + placed.length };",
    to: "                   fill: opt.fill, priority: 0, mustPlace: true, seq: this.items.length + placed.length };" },

  { suite: 'labeller.test.js', file: 'labeller.js',
    what: "a label's own `gap` is ignored, so an index marker is held at name distance and drops off a crowded sheet",
    find: "    const G0 = it.gap != null ? it.gap : this.o.gap;",
    to: "    const G0 = this.o.gap;" },

  /* north_arrow.js resite -- the compass gets a second look (2026-08-30, OA-124).
   * Both halves need a mutation, and they fail in opposite directions: one moves
   * an arrow nothing landed on, which re-renders the whole estate for nothing;
   * the other overrules a position a town stated on purpose. */
  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: 'the compass is re-sited whether or not a label landed on it, so every sheet moves its arrow for nothing',
    find: "    if(!hit(box(at.x, at.y))) return false;                  // nothing landed on it",
    to: "    hit(box(at.x, at.y));" },

  { suite: 'north_arrow.test.js', file: 'north_arrow.js',
    what: 'a hand-pinned compass is re-sited too, so a stated internalRoads.northArrow:{x,y} is silently overruled',
    find: "    if(!at.auto && NA.x!=null && NA.y!=null) return false;   // hand-pinned: a decision",
    to: "    if(false) return false;" },

  /* services_panel.js endY -- the panel stopped being a pure sink on 2026-08-30
   * (OA-078) so that the place index knows where to start. An endY that is too
   * HIGH prints the index on top of the Key and every byte gate stays green,
   * because the panel's own ink is unchanged: nothing but this measures it. */
  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'endY stops following the frequency-tier rows, so the place index is drawn on top of them',
    find: "      if(ty+1>endY) endY=ty+1;",
    to: "      if(false) endY=ty+1;" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'endY stops following the fare note, so the place index is drawn through it',
    find: "    const fb = fy+(lines.length-1)*3.6+1.6;",
    to: "    const fb = -Infinity;" },

  /* gate_lib.js --set-path '+' (2026-08-30, OA-181). The guard and the escape
   * hatch are one line apart, and breaking either is silent: one makes every
   * typo a new key nothing reads, the other makes a new engine key unreachable
   * from the only tool allowed to write a committed S3. */
  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: "--set-path creates any missing leaf, so a typo becomes a new key nothing reads",
    find: "  if (!(last in o) && !spec.create) throw new Error('--set-path: no such path: ' + spec.path",
    to: "  if (false) throw new Error('--set-path: no such path: ' + spec.path" },

  { suite: 'gate_lib.test.js', file: 'gate_lib.js',
    what: "the '+' prefix is parsed off but never acted on, so a new key in an array element stays unreachable",
    find: "  const create = s.startsWith('+');",
    to: "  const create = false; if (s.startsWith('+')) s = s.slice(0);" },

  /* services_panel.js `rhythm` (2026-08-30). The place index draws its heading on
   * this formula instead of a number of its own, after the first cut put its first
   * entry 1.8mm below the heading -- half the pitch between the entries. What can
   * rot silently now is the EXPORT: a rhythm that is not the panel's own would put
   * the index back on a spacing of its own with every byte gate green, because the
   * panel's own ink would not move. */
  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the exported rhythm drops the air below a heading, so anything drawing under the panel crowds its own first row',
    find: "           rhythm: { gapDown, CAP, DESC, AIR_BELOW_HEAD, AIR_ABOVE_HEAD } };",
    to: "           rhythm: { gapDown: (f,a,r)=>f*DESC+r, CAP, DESC, AIR_BELOW_HEAD, AIR_ABOVE_HEAD } };" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the Key heading is drawn on the row pitch instead of the heading rhythm, so it reads as the first item of its own list',
    find: "  const KFIRST = PS ? gapDown(PS.head,AIR_BELOW_HEAD,RISE_KEY)-1 : 5;",
    to: "  const KFIRST = PS ? PS.sub*CAP : 5;" },

  /* OA-207. The two halves of the panel widening, mutated separately, because the
   * second one is a PARSER fault that was found while writing the fixture for the
   * first and has nothing to do with it. A single mutation covering both would let
   * either fix rot while the other kept the suite green. */
  { suite: 'quality_metrics_panels.test.js', file: 'quality_metrics.js',
    what: 'only the FIRST pinned page device is measured, so the help panel and the stamp bury artwork silently again',
    find: "  const sigPanels = hasPanel ? [] : P.rects.filter(isPageDevice);",
    to: "  const sigPanels = hasPanel ? [] : P.rects.filter(isPageDevice).slice(0, 1);" },

  { suite: 'quality_metrics_panels.test.js', file: 'quality_metrics.js',
    what: 'the attribute-name class loses its digits, so every <line> parses as a zero-length segment at the origin',
    find: "  for (const m of tag.matchAll(/([a-zA-Z][a-zA-Z0-9-]*)=\"([^\"]*)\"/g)) o[m[1]] = m[2];",
    to: "  for (const m of tag.matchAll(/([a-zA-Z-]+)=\"([^\"]*)\"/g)) o[m[1]] = m[2];" },

  /* OA-206. Both commit-time completeness guards. Each mutation neuters exactly one,
   * so the controls in stage_completeness.test.js keep saying what they are for. */
  { suite: 'stage_completeness.test.js', file: 'stage.js',
    what: 'a declared sheet that was never drawn stops being a refusal, which is how Wisbech v3.1 shipped without its schematic',
    find: "          const gone = wanted.filter(s => !fs.existsSync(path.join(runDir, s.out)));",
    to: "          const gone = [];" },

  { suite: 'stage_completeness.test.js', file: 'stage.js',
    what: 'an area S4 with no orientation record commits anyway, so the rotation the build chose is lost with nothing said',
    find: "          if (why && !f['force-meta']) {",
    to: "          if (false) {" },

  /* buses-data OA-318 item 3. The S5 config guard, both ways it can be undone. */
  { suite: 'stage_s5_config.test.js', file: 'stage.js',
    what: 'an S5 holding a superseded routes.json commits, so the portal re-draws the sheet its S4 corrected (St Neots v4.0)',
    find: "        if (body(mine) !== body(theirs)) {",
    to: "        if (false) {" },

  { suite: 'stage_s5_config.test.js', file: 'stage.js',
    what: 'the re-stamped "version" counts as a difference, so every ordinary S5 whose pull re-stamped it is refused',
    find: "          try { const j = JSON.parse(t); delete j.version; return JSON.stringify(j); } catch (e) { return t; } };",
    to: "          try { const j = JSON.parse(t); return JSON.stringify(j); } catch (e) { return t; } };" },

  /* buses-data 60358500. The S6 stale-S4 guard, the three ways it can be undone. */
  { suite: 'stage_s6_stale_s4.test.js', file: 's6_stale_s4.js',
    what: 'an S6 verifying an S2 the latest S4 was not drawn from commits, and stale_inputs.test.js goes red on the push (St Ives, 60358500)',
    find: "  if (!moved.length) return null;\n",
    to: "  return null;\n" },

  { suite: 'stage_s6_stale_s4.test.js', file: 's6_stale_s4.js',
    what: 'the S6\'s own --based-on is ignored, so an S6 that names the S4\'s inputs is refused for a newer S2 it never verified',
    find: "  for (const s of ['S2', 'S3']) if (basedOn[s] && view.stages[s]) view.stages[s] = { ...view.stages[s], latest: basedOn[s] };\n",
    to: "" },

  { suite: 'stage_s6_stale_s4.test.js', file: 'stage.js',
    what: '--force-stale-s4 commits without writing staleS4, so the manifest no longer says what the override recorded',
    find: " if (staleS4) rec.staleS4 = staleS4;\n",
    to: "\n" },

  /* The S5 payload guard (High Wycombe Aldi v1.43, 2026-10-13), both ways it can be undone. */
  { suite: 'stage_s5_config.test.js', file: 's5_payload.js',
    what: 'an S5 holding only the sheets commits, so deliver ships a payload the host verify fails on (ENOENT atco2name.json)',
    find: "  if (!missing.length) return;",
    to: "  return;" },

  { suite: 'stage_s5_config.test.js', file: 's5_payload.js',
    what: 'the payload guard looks at the S5 instead of the S4, so a short S5 always matches itself',
    find: "  return flat(s4Dir).filter(n => !have.has(n));",
    to: "  return flat(runDir).filter(n => !have.has(n));" },

  /* buses-data OA-318, the last item. The area S4 generator guard. */
  { suite: 'stage_s4_generators.test.js', file: 'stage.js',
    what: 'an area S4 drawn in place commits without its generators, so the host pre-flight fails with Cannot find module gen_external.js',
    find: "        if (noGen.length && !f['force-nogen']) {",
    to: "        if (false) {" },

  { suite: 'stage_s4_generators.test.js', file: 'stage.js',
    what: 'the guard stops asking only about sheets that were drawn and demands both generators always',
    find: "        const noGen = GENS.filter(([g, svg]) => fs.existsSync(path.join(runDir, svg)) && !fs.existsSync(path.join(runDir, g)));",
    to: "        const noGen = GENS;" },
  /* OA-224 Tier 3.1. cli.js is the one parser and the one estate resolver, so it
   * is the one place a mistake reaches nine scripts at once. Each mutation below
   * is a change that LOOKS like a tidy-up and silently alters every caller. */
  { suite: 'cli.test.js', file: 'cli.js',
    what: 'the environment variable is dropped, so BUSES_DIR stops working and every machine that is not this laptop is back where it started',
    find: "  return path.resolve((typeof value === 'string' && value) || envValue || fallback);",
    to: "  return path.resolve((typeof value === 'string' && value) || fallback);" },

  { suite: 'cli.test.js', file: 'cli.js',
    what: 'the flag stops outranking the environment, so an explicit --buses is ignored whenever BUSES_DIR happens to be set',
    find: "  return path.resolve((typeof value === 'string' && value) || envValue || fallback);",
    to: "  return path.resolve(envValue || (typeof value === 'string' && value) || fallback);" },

  { suite: 'cli.test.js', file: 'cli.js',
    what: 'a valueless --buses falls through to the default instead of refusing, so a typed flag is silently ignored rather than exiting 2',
    find: "  if (value === true) die(`${flagName} needs a path`);",
    to: "  if (value === true) value = null;" },

  { suite: 'cli.test.js', file: 'cli.js',
    what: 'a repeat flag stops accumulating and keeps only the last, so `--town A --town B` rolls out one town',
    find: "    if (repeat.includes(name)) { f[name].push(argv[++i]); continue; }",
    to: "    if (repeat.includes(name)) { f[name] = [argv[++i]]; continue; }" },

  { suite: 'cli.test.js', file: 'cli.js',
    what: 'an unused repeat flag is undefined rather than an empty array, so every caller that maps over it throws',
    find: "  for (const name of repeat) f[name] = [];",
    to: "  const _unusedRepeatInit = repeat;" },

  { suite: 'cli.test.js', file: 'cli.js',
    what: 'a flag followed by another flag swallows it as a value, so `--apply --force` loses --force and --apply becomes the string "--force"',
    find: "    f[name] = (argv[i + 1] && !argv[i + 1].startsWith('--')) ? argv[++i] : true;",
    to: "    f[name] = (argv[i + 1] !== undefined) ? argv[++i] : true;" },

  { suite: 'cli.test.js', file: 'cli.js',
    what: 'readJson stops naming the file it could not parse, which is the whole reason gate_lib delegates to it',
    find: "  catch (e) { throw new Error(`${file} is not valid JSON — ${e.message}`); }",
    to: "  catch (e) { throw new Error(e.message); }" },

  { suite: 'cli.test.js', file: 'cli.js',
    what: 'a fallback swallows a SYNTAX error as well as an absent file, so a corrupt config reads as a default',
    find: "  if (fallback !== undefined && !fs.existsSync(file)) return fallback;",
    to: "  if (fallback !== undefined) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }" },
  /* OA-224 Tier 3.2. The sheet enumeration, which existed five times and carried
   * the same silent filter three times running. Now one function in gate_lib,
   * so one mutation reaches every consumer — which is the point, and is also why
   * it has to be shown to redden something. */
  { suite: 'find_sheets.test.js', file: 'gate_lib.js',
    what: 'the walk searches Areas/ alone again, so the three standalone places are measured by nothing — the bug that was written three times',
    find: "  walk(path.join(busesDir, 'Places'));",
    to: "  void busesDir;" },

  { suite: 'find_sheets.test.js', file: 'gate_lib.js',
    what: 'the CI fixture stops being excluded, so a byte-for-byte reproduction counts as a shipped map in every board-wide figure',
    find: "      if (e.isDirectory()) { if (e.name !== 'node_modules' && !PLACE_ROOT_EXCLUDE.has(e.name)) walk(p); }",
    to: "      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); }" },

  { suite: 'find_sheets.test.js', file: 'gate_lib.js',
    what: 'a run folder gets counted as the tracked mirror, so the same map is measured twice and the S4 copy wins the sort',
    find: "      else if (e.name.endsWith('.svg') && path.basename(d) === 'ci-reference') out.push(p);",
    to: "      else if (e.name.endsWith('.svg')) out.push(p);" },

  // engine_paths.js — one resolver, extracted 2026-09-02 (OA-224 Tier 3.4) from
  // four spellings across five files. The search has never been wrong; these
  // three break the properties a fifth spelling would have lost silently.
  { suite: 'engine_paths.test.js', file: 'engine_paths.js',
    what: 'SKILL_ASSETS is preferred over a sibling, which is how a held-back gate builds a HYBRID engine that never existed',
    find: "    const local = path.join(callerDir, name);\n    try { if (fs.existsSync(local)) return local; } catch (e) {}\n    if (process.env.SKILL_ASSETS) return path.join(process.env.SKILL_ASSETS, name);",
    to: "    const local = path.join(callerDir, name);\n    if (process.env.SKILL_ASSETS) return path.join(process.env.SKILL_ASSETS, name);\n    try { if (fs.existsSync(local)) return local; } catch (e) {}" },

  // The FOURTH arm, added 2026-09-03 (OA-232 Tier 3.1) so the place skill could
  // stop carrying a resolver of its own. Cut it and a place asset with nothing set
  // cannot resolve a town module at all — which is the state it was in before,
  // held up by a private IIFE rather than by anything shared. WHAT CUTTING IT COSTS
  // CHANGED on 2026-09-20 (buses-data OA-342 item 5): it used to fall to one
  // laptop's path, silently and correctly on that laptop alone; it now refuses. The
  // mutation is unchanged and so is the suite's job — the consequence got louder.
  { suite: 'engine_paths.test.js', file: 'engine_paths.js',
    what: 'the cross-skill arm goes, so a place asset with no SKILL_ASSETS cannot resolve a town module at all',
    find: "    const acrossSkills = path.join(callerDir, ...CROSS_SKILL, name);\n    try { if (fs.existsSync(acrossSkills)) return acrossSkills; } catch (e) {}\n",
    to: "" },

  // THE LAST RESORT IS A REFUSAL, and this mutation is the fault as it actually
  // stood until 2026-09-20 (buses-data OA-342 item 5). `rollout.js` copied
  // gen_internal.js into a scratch folder with no SKILL_ASSETS, every shared module
  // resolved to the engine INSTALLED on this machine rather than the one being
  // rolled out, and the sheet was stamped with the rolling engine's hash. Eight such
  // sheets reached `main` as c879f5a1. This puts that return back.
  //
  // WHY IT DISCRIMINATES WHERE THE OLD SUITE COULD NOT. On the installed engine the
  // fallback path and the engine under test are the SAME folder, so an assertion
  // about which of them answered is vacuous there — the shape gate_lib.js's OA-232
  // comment calls a latent hybrid, and it is why this survived a year of green runs.
  // An assertion that it THROWS is vacuous nowhere, and that is the whole reason the
  // arm became a refusal rather than a warning.
  { suite: 'engine_paths.test.js', file: 'engine_paths.js',
    what: 'the last resort silently returns the INSTALLED engine again, so a copied generator draws with an engine nobody asked for',
    find: "    return refuseNoEngine(name, callerDir);",
    to: "    return ENGINE_HOME + name;" },

  // The same mutation against the other suite that asks the question, because the
  // two ask it of different subjects: this one asks it of build_s4.js's RECIPE —
  // the table whose three bare rows were the original fault — rather than of the
  // resolver on its own.
  { suite: 'build_s4.test.js', file: 'engine_paths.js',
    what: 'the last resort returns the installed engine, so a RECIPE row that loses its SKILL_ASSETS builds a hybrid instead of failing',
    find: "    return refuseNoEngine(name, callerDir);",
    to: "    return ENGINE_HOME + name;" },

  // spawnTarget — the pre-stages' rule, and the one property of it that dep() does
  // not have: the RUN DIRECTORY, not the caller's folder, answers first.
  { suite: 'engine_paths.test.js', file: 'engine_paths.js',
    what: "spawnTarget prefers SKILL_ASSETS over the RUN DIR, so a build's schematic spawns an engine other than its own",
    find: "    const cand = [path.join(runDir, name),\n      process.env.SKILL_ASSETS && path.join(process.env.SKILL_ASSETS, name),\n      path.join(callerDir, name)].filter(Boolean);",
    to: "    const cand = [process.env.SKILL_ASSETS && path.join(process.env.SKILL_ASSETS, name),\n      path.join(runDir, name),\n      path.join(callerDir, name)].filter(Boolean);" },

  { suite: 'engine_paths.test.js', file: 'engine_paths.js',
    what: "the resolver anchors on ITS OWN folder rather than the caller's, so a generator copied beside a copied module reaches past it",
    find: "    const local = path.join(callerDir, name);",
    to: "    const local = path.join(__dirname, name);" },

  { suite: 'engine_paths.test.js', file: 'engine_paths.js',
    what: 'siblingOf SEARCHES instead of pinning, so the labeller and its metrics table can come from two different engines',
    find: "  return function from(name) { return path.join(dir, name); };",
    to: "  return function from(name) { return engineDep(dir)(name); };" },

  // rollout.js — the external generator's name is built in ONE place. This is the
  // fault as it actually stood for a day from 34c0d6c: `detectExternalStyle()` was
  // replaced by a constant and two of its three call sites kept reading a `style`
  // nothing declared, so `rollout.js --apply` threw ReferenceError for every town.
  // Not a syntax error, on a path no gate exercises, one line past where the dry
  // run stops — nothing but this census could see it.
  // The anchor moved to build_s4.js on 2026-09-12 (OA-310) with the copy it names; the
  // census itself is unchanged, because it reads every .js in the engine folder.
  { suite: 'gate_lib.test.js', file: 'build_s4.js',
    what: 'the external generator name is assembled again from a variable nothing declares, so every rebuild throws',
    find: "    area:  { copy: [[SK, EXTERNAL_GENERATOR, 'gen_external.js']], script: 'gen_external.js', fatal: true, out: 'external.svg' },",
    to: "    area:  { copy: [[SK, `gen_external_${style}.js`, 'gen_external.js']], script: 'gen_external.js', fatal: true, out: 'external.svg' }," },

  // external_config_check.js — two routes.json mistakes the external generators draw
  // wrong in silence (buses-data OA-632). Outside the hash on purpose, so a mutation
  // here is the only proof its suite can go red.
  { suite: 'external_config_check.test.js', file: 'external_config_check.js',
    what: 'any shared word or stem counts as the terminus, so "Cadmore End" passes under "Lane End" again',
    find: "  'end', 'green', 'common', 'heath', 'hill', 'bottom', 'cross', 'street', 'upper', 'lower',",
    to: "  'green', 'common', 'heath', 'hill', 'bottom', 'cross', 'street', 'upper', 'lower'," },

  { suite: 'external_config_check.test.js', file: 'external_config_check.js',
    what: 'the last stop is compared with the first, so a list that leaves out its terminus passes',
    find: "    const last = stops[stops.length - 1];",
    to: "    const last = stops[0];" },

  { suite: 'external_config_check.test.js', file: 'build_s4.js',
    what: 'build_s4 stops asking the config check, so build-warnings.txt never names the mistake',
    find: "    if (key === 'external') said.push({ source: 'config',",
    to: "    if (false) said.push({ source: 'config'," },

  // design_key_check.js — a design key no engine file reads (buses-data OA-652).
  // Outside the hash like the check above, so these are its suite's only proof.
  { suite: 'design_key_check.test.js', file: 'design_key_check.js',
    what: 'the read set is emptied, so every committed design key warns as unread',
    find: "    for (const k of s.raw.keys()) read.add(k);",
    to: "    for (const k of [].keys()) read.add(k);" },

  { suite: 'design_key_check.test.js', file: 'design_key_check.js',
    what: 'a top-level key under design is told it is a typo, not to move it up',
    find: "    if (top.has(k)) {",
    to: "    if (false) {" },

  { suite: 'design_key_check.test.js', file: 'build_s4.js',
    what: 'build_s4 stops asking the design-key check, so build-warnings.txt never names an unread key',
    find: "  said.push({ source: 'design',",
    to: "  if (false) said.push({ source: 'design'," },

  // redteam_rejected.js — redteamRejected[] read by claim (buses-data OA-654). Case 6
  // of prove-s6-checks.js is the S6 end; these are the rules.
  { suite: 'redteam_rejected.test.js', file: 'redteam_rejected.js',
    what: 'entries are keyed by route alone, so a terminus rejection clears a serves-town HARD',
    find: "const claimKey = (route, claim = DEFAULT_CLAIM) => `${claim}|${normRoute(route)}`;",
    to: "const claimKey = (route, claim = DEFAULT_CLAIM) => normRoute(route);" },

  { suite: 'redteam_rejected.test.js', file: 'redteam_rejected.js',
    what: 'a terminus entry need not name the termini, so it answers any terminus claim at all',
    find: "    if (claim === 'terminus' && !(Array.isArray(e.termini) && e.termini.length)) missing.push('termini');",
    to: "" },

  { suite: 'redteam_rejected.test.js', file: 'redteam_rejected.js',
    what: 'one named terminus covers the claim, so a new wrong terminus is silenced unread',
    find: "  return asked.length > 0 && asked.every(t => named.has(t));",
    to: "  return asked.length > 0 && asked.some(t => named.has(t));" },

  { suite: 'redteam_rejected.test.js', file: 'redteam_rejected.js',
    what: 'an expired terminus rejection still turns the HARD into a SOFT',
    find: "    return { key: rej.key, severity: null, category: 'terminus', rejection: { ...e, expired: true },",
    to: "    return { key: rej.key, severity: 'soft', category: 'terminus', rejection: { ...e, expired: true }," },

  // via_build_check.js — S6's via-on-chain check asked at S4 (buses-data OA-650). A via
  // this build introduced blocks; one already published warns, so OA-636's maps refresh.
  { suite: 'via_build_check.test.js', file: 'via_build_check.js',
    what: 'the published config is ignored, so every via OA-636 owes blocks the monthly refresh of five maps',
    find: "    if (before.has(keyOf(o))) {",
    to: "    if (false) {" },

  { suite: 'via_build_check.test.js', file: 'via_build_check.js',
    what: 'every via counts as already published, so a village this build borrowed ships with a WARN',
    find: "    if (before.has(keyOf(o))) {",
    to: "    if (true) {" },

  { suite: 'via_build_check.test.js', file: 'via_build_check.js',
    what: "a rollout's map folder is ignored, so its scratch dry run reads every published via as new",
    find: "  const map = mapDir === undefined ? mapDirOf(dir) : mapDir;",
    to: "  const map = mapDirOf(dir);" },

  { suite: 'via_build_check.test.js', file: 'build_log.js',
    what: 'the off-chain phrase leaves the BLOCKING contract, so a borrowed village is filed as WARN',
    find: "          || CRASHED.test(line) || OFF_CHAIN.test(line)) ? 'BLOCKING' : 'WARN';",
    to: "          || CRASHED.test(line)) ? 'BLOCKING' : 'WARN';" },

  { suite: 'via_build_check.test.js', file: 'build_s4.js',
    what: 'build_s4 stops asking the via check, so S4 ships a borrowed village and only S6 finds it',
    find: "  said.push({ source: 'via', stderr:",
    to: "  if (false) said.push({ source: 'via', stderr:" },

  // The spoke's end label (OA-650's second slice, 2026-10-21): new blocks, published
  // warns, and a label wholly past the chain's area edge stays quiet.
  { suite: 'via_build_check.test.js', file: 'via_build_check.js',
    what: "every off-chain label counts as already published, so 401's borrowed Spaldwick ships with a WARN",
    find: "    if (labelsBefore.has(keyOf(o))) {",
    to: "    if (true) {" },

  { suite: 'via_build_check.test.js', file: 'via_build_check.js',
    what: "the area-edge test is dropped, so 904's Peterborough, past where S2 cut its chain, refuses Huntingdon's build",
    find: "      (register.areasOf(name).some(a => mine.has(a)) ? offChain : beyond).push(o);",
    to: "      offChain.push(o);" },

  { suite: 'via_build_check.test.js', file: 'via_build_check.js',
    what: 'a spoke with a chainless route is judged by its other chain alone, so the route that reaches the label is ignored',
    find: "    if (chains.some(c => !c.length)) return;",
    to: "    if (false) return;" },

  // s1_drawn_check.js — every S1 service has a home on the sheet, asked at S4
  // (buses-data OA-655). A gap this build made blocks; one already published warns.
  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: 'every gap counts as already published, so a route S1 gained and S3 forgot ships with a WARN, as Huntingdon\'s X1 did',
    find: "    if (wasShipped) {",
    to: "    if (true) {" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: 'the published build is ignored, so the thirteen maps that already ship a gap have their monthly refresh refused',
    find: "    if (wasShipped) {",
    to: "    if (false) {" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: 'the published S1 is not consulted, so a route S1 gained since the published build reads as already shipped',
    find: "(!listedBefore || listedBefore.has(idOf(s)))",
    to: "true" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: 'hasGtfsShape:false is exempted, which silences Huntingdon\'s X1, RH3 and VL14, the case this check exists for',
    find: "const needsHome = s => s && s.servesTown !== false && s.drawn !== false;",
    to: "const needsHome = s => s && s.servesTown !== false && s.drawn !== false && s.hasGtfsShape !== false;" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: 'notOnLeaflet[] is no longer a home, so every route a town ruled off refuses its build',
    find: "  for (const src of [verified, routes]) for (const r of knownOff(src || {}).found.keys()) set.add(normRoute(r));",
    to: "" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: "a service's key is ignored, so the second service sharing a route number hides behind the first",
    find: "const idOf = s => normRoute(String(s.key || s.route || ''));",
    to: "const idOf = s => normRoute(String(s.route || ''));" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: "a rollout's map folder is ignored, so its scratch dry run never asks the question",
    find: "  const map = mapDir === undefined ? mapDirOf(dir) : mapDir;",
    to: "  const map = mapDirOf(dir);" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: 'no S2 fallback, so the five place maps whose services live in S2 read "not checked" again (OA-660)',
    find: "  return servicesOf(map, manifest, 'S1', id) || servicesOf(map, manifest, 'S2', s2Id);",
    to: "  return servicesOf(map, manifest, 'S1', id);" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: "the S2 a place's S4 run names is ignored, so a rebuild from an older S2 is judged against the newest pull (OA-660)",
    find: "  return (s4 && s4.basedOn && s4.basedOn.S2) || (st.S2 && st.S2.latest) || null;",
    to: "  return (st.S2 && st.S2.latest) || null;" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: "a place's published S2 is not consulted, so a service its S2 gained since the published build reads as already shipped (OA-660)",
    find: "  return (s4 && s4.basedOn && s4.basedOn.S2) || (s3 && s3.basedOn && s3.basedOn.S2) || null;",
    to: "  return null;" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: "S2's list is the published baseline even for a build that read S1's, so St Neots Tesco Extra's shipped 18A refuses its build (OA-660)",
    find: "  const pubS2 = now.stage === 'S2' ? publishedS2Id(manifest) : null;",
    to: "  const pubS2 = publishedS2Id(manifest);" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: 'the boarding index is no home, so High Wycombe High Street reads every route on its sheet as a gap (OA-660)',
    find: "    for (const st of (ix && ix.stands) || []) for (const r of st.routes || []) set.add(normRoute(String(r)));",
    to: "" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: 'boardingPlan.excludeRoutes is no home, so a service a boarding sheet declares off reads as forgotten (OA-660)',
    find: "    for (const r of bp.excludeRoutes || []) set.add(normRoute(String(r)));",
    to: "" },

  { suite: 's1_drawn_check.test.js', file: 's1_drawn_check.js',
    what: 'the published boarding index is not read, so a route the published boarding sheet carried and this build dropped reads as already shipped (OA-660)',
    find: "homes(published, pubS1 ? pubS1.verified : now.verified, path.join(map, 'ci-reference'))",
    to: "homes(published, pubS1 ? pubS1.verified : now.verified, null)" },

  { suite: 's1_drawn_check.test.js', file: 'build_s4.js',
    what: 'build_s4 stops asking the S1 check, so a decided route S3 forgot is found only by S6',
    find: "  said.push({ source: 's1', stderr:",
    to: "  if (false) said.push({ source: 's1', stderr:" },

  // wcag.js — the three colour questions, extracted 2026-09-03 (OA-232 Tier 3.1,
  // OA-135) from seven copies across five files. The danger this module creates is
  // that it makes the three look like one, and every "tidy-up" toward one formula
  // re-tunes ink on twenty sheets with every byte gate green until the render. So
  // the mutations are the three collapses somebody would actually make.
  { suite: 'wcag.test.js', file: 'wcag.js',
    what: 'the brightness proxy gains a gamma decode, so the 0.62 ink test and the 0.75 icon-plate test both move',
    find: "function rawLumBytes(r, g, b) {\n  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;",
    to: "function rawLumBytes(r, g, b) {\n  const d = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };\n  return 0.2126 * d(r) + 0.7152 * d(g) + 0.0722 * d(b);" },

  { suite: 'wcag.test.js', file: 'wcag.js',
    what: 'an unknown colour reads as DARK rather than pale, so `none` and a named colour become ink',
    find: "  if (!m) return 1;",
    to: "  if (!m) return 0;" },

  { suite: 'wcag.test.js', file: 'wcag.js',
    what: 'relLum loses its gamma decode and silently becomes the brightness proxy, so the contrast floor stops meaning a contrast ratio',
    find: "  const srgb = (v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));",
    to: "  const srgb = (v) => v;" },

  { suite: 'wcag.test.js', file: 'wcag.js',
    what: 'the two raw spellings are unified onto one, which is the change that looks like tidying and is not',
    find: "function rawLumUnit(r, g, b) {\n  return 0.2126 * r + 0.7152 * g + 0.0722 * b;",
    to: "function rawLumUnit(r, g, b) {\n  return rawLumBytes(r * 255, g * 255, b * 255);" },

  { suite: 'wcag.test.js', file: 'wcag.js',
    what: 'lab() loses its chroma axes and becomes a lightness, so every route-vs-route and route-vs-river check goes quiet rather than red',
    find: "  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];",
    to: "  return [116 * f(Y) - 16, 0, 0];" },

  // Engine 1.2.7 (17 December 2026): long titles, the gate's families, rows that only come in.
  { suite: 'page.test.js', file: 'page.js',
    what: 'a long title is drawn at 11 mm whatever its room, so it runs off the page',
    find: "  return want >= TITLE_MAX ? TITLE_MAX :",
    to: "  return true ? TITLE_MAX :" },
  { suite: 'complexity_score_apply.test.js', file: 'complexity_score.js',
    what: 'the gate ignores the families the drafter has decided, so Ramsey stops RED for four lines it draws as one',
    find: "if (corridorsFile && !(routesJson",
    to: "if (false && !(routesJson" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'a map note under the numbered index is read as its rows, so two lines wrapping onto "December 2026" refuse the sheet (Houghton Regis, engine 1.2.12)',
    find: "!t.bold && !t.halo && t.size < 3.2",
    to: "!t.bold && t.size < 3.2" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'a row saying the bus only comes in is refused for want of a spoke that would be false',
    find: "destinationsOf(row.desc).filter(d => d !== (b.routes && b.routes.town))",
    to: "destinationsOf(row.desc)" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'a "to X" on a road the bus only comes in by is passed (Ramsey X31)',
    find: "if (o > T.inwardOffKm && n < o - T.inwardGainKm)",
    to: "if (false)" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'inward-exit ignores the ways out the drafter recorded, so a true caption is refused',
    find: "legs((b.full[route] || {}).ways || dirs)",
    to: "legs(dirs)" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'inward-exit passes a drafted sheet it has no drawn line to measure',
    find: "verdict: 'blind', why: 'no routes_paths.json",
    to: "verdict: 'pass', why: 'no routes_paths.json" },
  // engine 1.2.14 (buses-data plan item 21)
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'end-caption passes a caption at the end its journeys do not leave by (Holywell Row)',
    find: "if (!ends.has(side)) findings.push",
    to: "if (false) findings.push" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'cut-off passes a route on a far bank no road reaches (Owston Ferry)',
    find: "if (far.every(x => x.d >= Math.max(T.cutRatio * x.s, x.s + T.cutExtraKm)))",
    to: "if (far.every(x => Number.isFinite(x.d) && x.d >= Math.max(T.cutRatio * x.s, x.s + T.cutExtraKm)))" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'cut-off passes a far bank reached only by a bridge far downstream (Flushing)',
    find: "x.d >= Math.max(T.cutRatio * x.s, x.s + T.cutExtraKm)",
    to: "x.d >= Math.max(30 * x.s, x.s + T.cutExtraKm)" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'cut-off passes a build with no streets to measure',
    find: "verdict: 'blind', why: 'no _roads_osm.json",
    to: "verdict: 'pass', why: 'no _roads_osm.json" },
  // engine 1.2.20
  { suite: 'closed_roads.test.js', file: 'pull_roads.js',
    what: 'a road closed to motor vehicles is driven over (St Ives Bridge, the 9)',
    find: "return !!k && t[k] === 'no';",
    to: "return false;" },
  { suite: 'closed_roads.test.js', file: 'pull_roads.js',
    what: 'a bus gate counts as closed, so buses are sent round it',
    find: "['bus', 'psv', 'motor_vehicle', 'vehicle', 'access'].find",
    to: "['motor_vehicle', 'vehicle', 'access'].find" },
  { suite: 'closed_roads.test.js', file: 'pull_roads.js',
    what: 'a private road counts as closed, which shuts most bus stations',
    find: "return !!k && t[k] === 'no';",
    to: "return !!k && t[k] !== 'yes';" },
  { suite: 'closed_roads.test.js', file: 'match_routes.js',
    what: 'a closed road costs no more than an open one',
    find: "raw * NOBUS_PEN : raw",
    to: "raw : raw" },
  { suite: 'closed_roads.test.js', file: 'match_routes.js',
    what: 'a closed road stays closed though a stop stands on it',
    find: "for (const w of ws) reopened.add(w.id);",
    to: "" },
  { suite: 'closed_roads.test.js', file: 'match_routes.js',
    what: 'a closed road is avoided however far round that is',
    find: "path = dijkstra(A.n, B.n, 'raw');",
    to: "" },
  { suite: 'closed_roads.test.js', file: 'match_routes.js',
    what: 'a loop out of the box is joined by a road no bus takes (Low Road, the 9)',
    find: "if (via > pathKm(path) + GAP_KM) {",
    to: "if (false) {" },
  { suite: 'closed_roads.test.js', file: 'match_routes.js',
    what: 'one stop just off the box is torn into a loop',
    find: "if (via > pathKm(path) + GAP_KM) {",
    to: "if (true) {" },
  { suite: 'closed_roads.test.js', file: 'match_routes.js',
    what: 'a loop the config leaves out still counts as a gap',
    find: "&& !(vx && vx.includes(x)));",
    to: ");" },
  { suite: 'closed_roads.test.js', file: 'match_routes.js',
    what: 'the join between out and back cuts the corner of the sheet (Sandiacre 222)',
    find: "[...out.map(a => atco2ll[a]), nodeLL.get(back[back.length - 1])]",
    to: "[nodeLL.get(back[back.length - 1])]" },
  // engine 1.2.22
  { suite: 'frame_slide.test.js', file: 'sheet_frame.js',
    what: 'the frame does not slide, and a route that never leaves the town is cut off (St Ives 300)',
    find: "if (by.routes.length) {",
    to: "if (false) {" },
  { suite: 'frame_slide.test.js', file: 'sheet_frame.js',
    what: 'a frame somebody froze by hand is slid anyway',
    find: "if (FA && FA.slide && !OV.viewport) {",
    to: "if (FA && FA.slide) {" },
  { suite: 'frame_slide.test.js', file: 'frame_slide.js',
    what: "the town centre may be slid off the sheet",
    find: "holds([anchor, ...anchorSquare(anchor, halfKm), ...(slide.hold || [])].map(XY), 0)",
    to: "holds([anchor].map(XY), 0)" },
  { suite: 'frame_slide.test.js', file: 'frame_slide.js',
    what: "a slide loses more of the town's own stops than it gains",
    find: " || shows(least(got)) < shows([0, 0])) continue;",
    to: ") continue;" },
  { suite: 'frame_slide.test.js', file: 'frame_slide.js',
    what: 'one town route is cut to show another',
    find: "if (pts.every(inside)) must = meet(must, still(holds(pts, LINE_MM)));",
    to: "if (pts.every(inside)) continue;" },
  { suite: 'named_stops.test.js', file: 'labeller.js',
    what: "a must-print caption lands on a stop's printed name (Nether Poppleton's to Askham Bryan)",
    find: "    if (this.printed.some(p => boxesHit(b, p))) return null;",
    to: "" },
  { suite: 'named_stops.test.js', file: 'labeller.js',
    what: "a landmark's leader line is drawn through a stop's printed name (Nether Poppleton's Rawcliffe Bar)",
    find: "if (cand.leaderSeg && this.printed.some(",
    to: "if (false && this.printed.some(" },
  { suite: 'named_stops.test.js', file: 'named_stops.js',
    what: 'the labeller is not told a stop name is printed, so a leader may cross it',
    find: " LAB.printed.push(got.b);",
    to: "" },
  { suite: 'named_stops.test.js', file: 'named_stops.js',
    what: "a stop's name is printed over the route lines",
    find: "maxInk: 0.02 }",
    to: "mustPlace: true, only: ['E'], leader: false }" },
  { suite: 'named_stops.test.js', file: 'named_stops.js',
    what: "a stop's name claims no space, so a street name or a badge is printed over it",
    find: "reserve(...got.b, 'the \"' + n.label + '\" stop name');",
    to: "" },
  { suite: 'named_stops.test.js', file: 'named_stops.js',
    what: 'a stop name with no clear spot is lost and not numbered',
    find: "    placeLabel(x, y, n.label, 2.7, '#111', false, null, own, ask);\n",
    to: "" },
  // engine 1.2.19
  { suite: 'stop_dots.test.js', file: 'gen_internal.js',
    what: 'a dot is drawn on a line that does not pass its stop (2.4 km out at Loftus)',
    find: "if(o.d>DOT_MAX && !baseOv[a])continue;",
    to: "" },
  { suite: 'stop_dots.test.js', file: 'gen_internal.js',
    what: 'a stop the first line misses loses its dot though the next line passes it (Kidlington)',
    find: "if(o.d>DOT_MAX && !baseOv[a])continue;",
    to: "if(o.d>DOT_MAX && !baseOv[a]){ tickSeen.add(a); continue; }" },
  { suite: 'stop_dots.test.js', file: 'gen_internal.js',
    what: 'a stop placed by hand is dropped for being far from its line',
    find: "if(o.d>DOT_MAX && !baseOv[a])continue;",
    to: "if(o.d>DOT_MAX)continue;" },
  // engine 1.2.18
  { suite: 'anchor_mark.test.js', file: 'anchor_mark.js',
    what: 'the anchor keeps a square nothing explains (27 of 33 towns on 1.2.17)',
    find: "if (!on || !sq || ends || stationWords(label)) return svg;",
    to: "if (on || !sq || ends || stationWords(label)) return svg;" },
  { suite: 'anchor_mark.test.js', file: 'anchor_mark.js',
    what: 'the square goes even where the Key explains it',
    find: "if (!on || !sq || ends || stationWords(label)) return svg;",
    to: "if (!on || !sq) return svg;" },
  { suite: 'anchor_mark.test.js', file: 'anchor_mark.js',
    what: 'a rail freight interchange is called a bus interchange (Collingtree)',
    find: "if (/\\bfreight\\b/i.test(s)) return null;",
    to: "" },
  { suite: 'anchor_mark.test.js', file: 'anchor_mark.js',
    what: "the stop's own tick is left on the sheet, so one stop has two dots, 72 mm apart at Little Melton",
    find: "if (tick) svg = svg.replace(tickSvg(tick), '');",
    to: "" },
  { suite: 'anchor_mark.test.js', file: 'anchor_mark.js',
    what: 'the dot is drawn off the line, at the pole beside the road',
    find: "if (e < d) { d = e; best = q; }",
    to: "" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'an anchor drawn as a dot is not found, so four checks go blind',
    find: "Math.abs(c.r - 0.8) < 0.02 && P.texts.some(",
    to: "false && P.texts.some(" },
  // engine 1.2.17
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'straight-line passes a route joined across country (Downside)',
    find: "if (off >= T.chordOffKm || longIn >= T.chordInKm)",
    to: "if (longIn >= T.chordInKm)" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'straight-line passes a long join because streets run beside it (Filton)',
    find: "if (off >= T.chordOffKm || longIn >= T.chordInKm)",
    to: "if (off >= T.chordOffKm)" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'straight-line refuses a short join along a real street (March)',
    find: "if (!nearRoad(p)) off += len / n;",
    to: "off += len / n;" },
  { suite: 'panel_groups.test.js', file: 'panel_groups.js',
    what: 'a company on a line of its own costs a numbered name',
    find: "? 'rows' : 'tight';",
    to: "? 'rows' : 'rows';" },
  { suite: 'panel_groups.test.js', file: 'panel_groups.js',
    what: 'a sheet with no room for headings names no company (Sutton in Ashfield)',
    find: "  if (!op) return forms[0];",
    to: "  return forms[0];" },
  { suite: 'panel_groups.test.js', file: 'panel_groups.js',
    what: 'a row with room for another line gives up its "via" (Helsby)',
    find: "mode === 'rows' ? named.slice(0, 1) : named",
    to: "named" },
  { suite: 'panel_groups.test.js', file: 'panel_groups.js',
    what: 'a company that does not fit its row runs off the page',
    find: "if (measure(t, z) <= room) return t;",
    to: "return t;" },
  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'two short segments at a stop decide a corridor\'s direction again (Clyst St Mary)',
    find: "if (minLen > 0 && segs[i].L < minLen && segs[j].L < minLen) continue;",
    to: "" },
  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'a family lane takes its normal from its lead, wherever the lead is (Morley)',
    find: "return ((here || []).find(m => laneKey(m) === key)) || key;",
    to: "return key;" },
  { suite: 'lane_normals.test.js', file: 'lane_normals.js',
    what: 'a ribbon keeps its leader\'s side, not the corridor\'s (Perranarworthal)',
    find: "return acc < 0 ? -1 : 1;",
    to: "return 1;" },
  { suite: 'exit_rows.test.js', file: 'exit_rows.js',
    what: 'an exit row reads in draw order, not the order of the lanes beneath it (Forton)',
    find: "g.ms = keyed.map(k => k.m);",
    to: "" },
  { suite: 'svg_primitives.test.js', file: 'svg_primitives.js',
    what: 'esc() lets a double quote end the attribute it is written into (S-12)',
    find: ".replace(/\"/g, '&quot;')",
    to: "" },
  { suite: 'unreviewed_draft.test.js', file: 'page.js',
    what: 'a public sheet no longer says it is independent (L-08)',
    find: "Not checked by a person. ' + PUBLIC_INDEPENDENT,",
    to: "Not checked by a person.'," },
  { suite: 'unreviewed_draft.test.js', file: 'page.js',
    what: 'the OpenStreetMap credit no longer names its copyright page (L-05)',
    find: "(ODbL), openstreetmap.org/copyright.';",
    to: "(ODbL).';" },
  { suite: 'panel_groups.test.js', file: 'panel_groups.js',
    what: 'company headings are drawn at the cost of a numbered name (St Ives)',
    find: "  return indexRows(grouped, footerTop) >= Math.min(names, indexRows(measure(false), footerTop));",
    to: "  return true;" },
  { suite: 'panel_groups.test.js', file: 'panel_groups.js',
    what: 'company headings push the Key into the footer',
    find: "  if (grouped.endY > footerTop - CLEAR) return false;",
    to: "" },
  { suite: 'panel_groups.test.js', file: 'panel_groups.js',
    what: 'a company name wider than the column is headed anyway, and runs off the page (Corbridge)',
    find: "  if (heads.some(w => w > grouped.x1 - grouped.x)) return false;",
    to: "" },
  { suite: 'panel_groups.test.js', file: 'panel_groups.js',
    what: 'company headings take the space a note is waiting for',
    find: "  if (notesWaiting) return false;",
    to: "" },
  { suite: 'panel_groups.test.js', file: 'gen_internal.js',
    what: 'measuring the panel for headings leaves a second set of badges in the sheet',
    find: "RJ.panelGroups=g; try { return quietPanel(); } finally { s=drawn; } } });",
    to: "RJ.panelGroups=g; try { return quietPanel(); } finally { } } });" },
  // page.js — the sheet's own size (OA-224 Tier 3.4, engine F15).
  { suite: 'page.test.js', file: 'page.js',
    what: 'the raster size is DERIVED from the mm size, moving every sheet by a third of a pixel',
    find: "const RASTER_W = 3508, RASTER_H = 2480;",
    to: "const RASTER_W = (W * 300) / 25.4, RASTER_H = (H * 300) / 25.4;" },

  { suite: 'page.test.js', file: 'page.js',
    what: 'the root <svg> loses its xmlns, which nothing but a renderer would notice',
    find: "  return `<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"${RASTER_W}\" height=\"${RASTER_H}\" viewBox=\"0 0 ${w} ${h}\">`;",
    to: "  return `<svg width=\"${RASTER_W}\" height=\"${RASTER_H}\" viewBox=\"0 0 ${w} ${h}\">`;" },

  // THE TWO BELOW WERE INVISIBLE UNTIL 2026-09-12, the day after the same fault was
  // found next door in provenance_date.test.js. page.test.js's census of the page size
  // ran over a HAND-TYPED list of three generators while SIX files open a page, so the
  // two pre-stages were outside it — and so was place/gen_external_places.js, which is
  // breaching the rule today (OA-322). Measured, not argued: the committed test was run
  // against both mutations below and was GREEN on each. Neither moves a byte either —
  // an unused `const W` and a root element spelled out to the same characters svgOpen()
  // returns — so the byte gate is green on them too, which is what leaves this test as
  // the only thing standing under them. The population is now derived from
  // engine_version.js and filtered on what each file does, so a generator that starts
  // opening a page joins it here without anybody typing a name.
  { suite: 'page.test.js', file: 'schematize_internal.js',
    what: 'a pre-stage keeps its own copy of the page size in mm — a second home for a number that has to have one, in a file the typed list omitted',
    find: "const { svgOpen } = require(_dep('page.js'));",
    to: "const { svgOpen } = require(_dep('page.js'));\nconst W = 297, H = 210;" },

  { suite: 'page.test.js', file: 'diagram_internal.js',
    what: 'a pre-stage writes the root <svg> out as its own literal instead of calling svgOpen() — the exact shape the place generator is in',
    find: "  let s = svgOpen();",
    to: "  let s = `<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"3508\" height=\"2480\" viewBox=\"0 0 297 210\">`;" },

  // external_primitives.js — the radial's marks, shared with its clone (Tier 3.5).
  // There were TWO wraps here until OA-229 landed on 2026-09-04, and two mutations
  // guarding the difference between them: one saying the extraction had not
  // quietly corrected the defect, one saying the correct spelling had not quietly
  // acquired it. There is ONE wrap now, so there is one mutation — put the defect
  // back. Unlike its two predecessors this one is also caught by the byte gate,
  // because both generators now call it; `wrap` has stopped being code that no
  // sheet can reach, which is the whole point of the row.
  { suite: 'external_primitives.test.js', file: 'external_primitives.js',
    what: 'the empty first line comes back - a one-word label longer than the wrap width is pushed onto line two, leaving a real <text></text> element taking a line of leading on three published sheets',
    find: "    if (!b && (fits || a === '')) a = (a + ' ' + t).trim();",
    to: "    if (!b && fits) a = (a + ' ' + t).trim();" },

  { suite: 'external_primitives.test.js', file: 'external_primitives.js',
    what: "hubEdge ignores its floor, so the town sheet loses the 14mm guard the place sheet deliberately does not have",
    find: "    return denom > 0 ? Math.max(floor, 1 / denom) : Math.max(floor, a, b);",
    to: "    return denom > 0 ? 1 / denom : Math.max(a, b);" },

  { suite: 'external_primitives.test.js', file: 'external_primitives.js',
    what: 'rayToRect returns the LAST wall it tested rather than the nearest, so a spoke overshoots the frame',
    find: "    if (dy > 0) t = Math.min(t, (rect.y1 - hy) / dy); else if (dy < 0) t = Math.min(t, (rect.y0 - hy) / dy);",
    to: "    if (dy > 0) t = (rect.y1 - hy) / dy; else if (dy < 0) t = (rect.y0 - hy) / dy;" },

  { suite: 'external_primitives.test.js', file: 'external_primitives.js',
    what: 'onBadge is told the RADIUS instead of the half-width, so a stadium badge reserves a box narrower than it drew',
    find: "    if (onBadge) onBadge(x, y, hw, r);",
    to: "    if (onBadge) onBadge(x, y, r, r);" },

  { suite: 'external_primitives.test.js', file: 'external_primitives.js',
    what: "the badge text is drawn at the radius rather than 0.95 of it, which is svg_primitives' rule and not this sheet's",
    find: "font-size=\"${(r * 0.95).toFixed(2)}\" fill=\"${TXT[route] || '#fff'}\"",
    to: "font-size=\"${r.toFixed(2)}\" fill=\"${TXT[route] || '#fff'}\"" },

  // internal_roads_config.js — the one reading of internalRoads (OA-230, 2026-09-02).
  // Three readings disagreed about an ABSENT key; the estate cannot certify that
  // case because every schematic town writes the block.
  { suite: 'internal_roads_config.test.js', file: 'internal_roads_config.js',
    what: 'an absent internalRoads key reads as the classic model again — the pre-stages refused it, the generator drew it',
    find: "  if (raw === false) return null;",
    to: "  if (raw == null || raw === false) return null;" },

  { suite: 'internal_roads_config.test.js', file: 'internal_roads_config.js',
    what: 'the focus defaults are dropped, so a town that sets only comp loses its 1.1 km core',
    find: "  o.focus = Object.assign({}, FOCUS_DEFAULTS, u.focus || {});",
    to: "  o.focus = Object.assign({}, u.focus || {});" },

  { suite: 'internal_roads_config.test.js', file: 'internal_roads_config.js',
    what: 'a drawn default moves — the lane gap — and nothing but this suite would say which',
    find: "const IR_DEFAULTS = Object.freeze({ stroke: 1.7, gap: 2.8,",
    to: "const IR_DEFAULTS = Object.freeze({ stroke: 1.7, gap: 2.9," },

  // engine_version.js — the boarding half of the place template, and the two
  // pre-stages as town entry points (OA-230, Tier 4.3).
  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: 'the boarding generator drops out of the place hash again, so a boarding change re-stamps nothing',
    find: "const BOARDING_ENGINE_FILES = ['gen_boarding.js'];",
    to: "const BOARDING_ENGINE_FILES = [];" },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: 'the boarding closure stops excluding the town closure, so footer.js is hashed twice and a town-only edit moves the place hash by two routes',
    find: "function boardingEngineFiles(sk = SK) { return requireClosure(sk, BOARDING_ENGINE_FILES, new Set(engineFiles(sk))); }",
    to: "function boardingEngineFiles(sk = SK) { return requireClosure(sk, BOARDING_ENGINE_FILES); }" },

  { suite: 'engine_version.test.js', file: 'engine_version.js',
    what: 'a name the other half already hashes is followed anyway, so the exclusion is decorative',
    find: "    if (seen.has(name) || already.has(name)) continue;",
    to: "    if (seen.has(name)) continue;" },

  // The two pre-stages cannot be required, so the pin on their frame is a SOURCE
  // pin: flipping footerSafe would be the adoption OA-230 measured and Peter closed
  // on 2026-09-02 (the workspace refit makes the frame moot); it must not come back
  // as a quiet edit.
  { suite: 'pre_stages.test.js', file: 'diagram_internal.js',
    what: 'the diagram pre-stage adopts the footer-safe frame without anyone deciding to',
    find: "const LEGACY_FRAME = { OV: {}, FIXED_ORIENTATION: null, FOOTER_SAFE: false, FOOTER_PLATE_TOP: null, DESIGN: {} };",
    to: "const LEGACY_FRAME = { OV: {}, FIXED_ORIENTATION: null, FOOTER_SAFE: true, FOOTER_PLATE_TOP: 195.16, DESIGN: {} };" },

  { suite: 'pre_stages.test.js', file: 'schematize_internal.js',
    what: 'the schematic pre-stage starts honouring lenses without anyone deciding to',
    find: "  IR: Object.assign({}, IR, { lenses: undefined }),      // the copy had no lens support",
    to: "  IR: IR,      // the copy had no lens support" },

  // The workspace copy (buses-data OA-491): every run-folder json arrives by default.
  // The first three put a hand-kept list back, in the shared helper or in either
  // caller — the shape that lost overrides.json, unplaced.json and journey_weights.json
  // in turn; the last two let a stale OUTPUT of the previous build, or the geographic
  // overrides, into the workspace, where they read as this run's.
  { suite: 'workspace_inputs.test.js', file: 'engine_paths.js',
    what: 'the shared workspace copy goes back to a named list, and a new input is dropped until someone notices',
    find: "    if (!f.endsWith('.json') || NOT_INPUTS.has(f) || !fs.statSync(path.join(runDir, f)).isFile()) continue;",
    to: "    if (!['atco2name.json', 'routes_intown_atco.json', 'intown_cfg.json', 'river_geo.json', 'journey_weights.json'].includes(f) || NOT_INPUTS.has(f)) continue;" },

  { suite: 'workspace_inputs.test.js', file: 'schematize_internal.js',
    what: 'the schematic stops calling the shared copy and grows its own list back',
    find: "copyWorkspaceInputs(DIR, WD);   // every input, FIRST, so the warped files below overwrite theirs (OA-491)",
    to: "for (const f of ['atco2name.json', 'routes_intown_atco.json', 'intown_cfg.json', 'journey_weights.json']) { try { fs.copyFileSync(path.join(DIR, f), path.join(WD, f)); } catch (e) { } }" },

  { suite: 'workspace_inputs.test.js', file: 'diagram_internal.js',
    what: 'the diagram stops calling the shared copy and grows its own list back',
    find: "copyWorkspaceInputs(DIR, WD);   // every input, FIRST, so the warped files below overwrite theirs (OA-491)",
    to: "for (const f of ['atco2name.json', 'routes_intown_atco.json', 'intown_cfg.json', 'river_geo.json', 'journey_weights.json']) { try { fs.copyFileSync(path.join(DIR, f), path.join(WD, f)); } catch (e) { } }" },

  { suite: 'workspace_inputs.test.js', file: 'engine_paths.js',
    what: 'the last build\'s unplaced.json is copied into the workspace and carried out as this run\'s drop report',
    find: "const NOT_INPUTS = new Set(['overrides.json', 'unplaced.json', ",
    to: "const NOT_INPUTS = new Set(['overrides.json', " },

  { suite: 'workspace_inputs.test.js', file: 'engine_paths.js',
    what: 'the geographic overrides.json reaches the workspaces, whose coordinates it does not share',
    find: "const NOT_INPUTS = new Set(['overrides.json', 'unplaced.json', ",
    to: "const NOT_INPUTS = new Set(['unplaced.json', " },

  // The identifying badge and the anchor label (buses-data OA-531): the avoid pass
  // goes back to asking only about other badges, and High Wycombe Town Centre's
  // 102/103/104/105/M40/X74 stack lands on "Oxford Street" again.
  { suite: 'anchor_badge.test.js', file: 'gen_internal.js',
    what: 'the identifying badge stops avoiding the anchor label and prints over "Oxford Street"',
    find: "            if(ANCHOR_BOX && p[0]-2.4-gxw<ANCHOR_BOX[2]",
    to: "            if(false && p[0]-2.4-gxw<ANCHOR_BOX[2]" },

  // The drawn-line casing (buses-data OA-518): the key is read but the bundle loop's
  // casing is still emitted, so the lobes round a collapsed loop come back.
  // design.exitInFrame (buses-data OA-561): the key is read but the frame is never handed to the caption, and Ely Co-op's "to Little Downham" sits above the frame again.
  { suite: 'exit_in_frame.test.js', file: 'gen_internal.js',
    what: 'design.exitInFrame stops bounding the exit caption by the map frame, and a caption can again sit where the gate stops counting it',
    find: ":LAB&&DESIGN.exitInFrame?{bounds:{x0:MX0, y0:MY0, x1:MX1, y1:MY1}}:{}),",
    to: ":LAB&&false?{bounds:{x0:MX0, y0:MY0, x1:MX1, y1:MY1}}:{})," },

  { suite: 'exit_in_frame.test.js', file: 'gen_internal.js',
    what: 'the labeller-less placer forgets design.exitInFrame, and Soham\'s "to Cambridge" runs 1.5 mm past the frame again (engine 1.2)',
    find: "const passes = DESIGN.exitInFrame ? [bb=>bb[0]<MX0 || bb[2]>MX1 || bb[1]<MY0 || bb[3]>MY1, null] : [null];",
    to: "const passes = DESIGN.exitInFrame ? [null, null] : [null];" },

  // design.exitAvoidsInk (buses-data OA-561): the key is read but the ceiling is never handed to the caption, and Ely Co-op's "to Chatteris" prints across the ribbon again.
  { suite: 'exit_avoids_ink.test.js', file: 'gen_internal.js',
    what: 'design.exitAvoidsInk stops giving the exit caption a ceiling on route ink, and a caption can again print across a ribbon',
    find: "...(DESIGN.exitAvoidsInk?{maxInk:0.02}:{})",
    to: "...(false?{maxInk:0.02}:{})" },
  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'maxInk stops refusing an inked spot in the strict pass, and the caption takes the near spot on the ribbon',
    find: "if (it.maxInk != null && ink > it.maxInk && !relaxHard) return null;",
    to: "if (false && ink > it.maxInk && !relaxHard) return null;" },
  { suite: 'labeller.test.js', file: 'labeller.js',
    what: 'maxInk loses its two further rings, and a caption beside a wide badge can no longer clear its own badge',
    find: "const gaps = it.maxInk != null ? [G0, G0 * 1.55, G0 * 2.2, G0 * 3.0] : [G0, G0 * 1.55];",
    to: "const gaps = [G0, G0 * 1.55];" },

  { suite: 'case_drawn_lanes.test.js', file: 'gen_internal.js',
    what: 'internalRoads.caseDrawnLanes stops replacing the bundle casing, and Ely Co-op\'s grey lobes at Tesco return',
    find: "  if(IR.caseDrawnLanes===true) drawnLaneCasings(",
    to: "  if(false) drawnLaneCasings(" },

  { suite: 'pre_stages.test.js', file: 'projection.js',
    what: 'the fit margin default changes, and the pre-stages — which pass none — would lay every schematic out in a different frame',
    find: "  const FM = IR ? (IR.fitMargin!=null?IR.fitMargin:4) : 0;",
    to: "  const FM = IR ? (IR.fitMargin!=null?IR.fitMargin:5) : 0;" },

  // generator_load.test.js - OA-224 Tier 4.1. Both of these are faults NO byte
  // gate can see, which is the whole reason that suite exists. The first is the
  // 2026-09-02 busway fault reproduced exactly: an undeclared helper called at
  // load. The second is subtler and is the one that would make the wrap a
  // decoration - a generator that exports main() AND still draws when required
  // passes every other check in this repository, because a SPAWNED build behaves
  // identically either way.
  { suite: 'generator_load.test.js', file: 'gen_external_radial.js',
    what: 'a generator calls an undeclared helper at load - the exact fault that made gen_external_busway.js unrunnable for a day with every gate green',
    find: "const { footerBand, footerPlateTop } = require(_dep('footer.js'));",
    to: "const { footerBand, footerPlateTop } = require(_dep('footer.js'));" + String.fromCharCode(10) + "const _oops = _notDeclaredAnywhere('svg_primitives.js');" },

  { suite: 'generator_load.test.js', file: 'gen_external_radial.js',
    what: 'the require.main guard goes, so requiring the generator DRAWS - main() is exported but the body never moved behind it',
    find: "if (require.main === module) main();",
    to: "main();" },

  // The two above are both caught by "loads without throwing", because a generator
  // that runs at require time dies looking for routes.json. This third one is the
  // only mutation the THIRD assertion catches alone: a load-time side effect that
  // throws nothing. Without it, "requiring a generator draws NOTHING" would be a
  // test that had never been seen to go red.
  { suite: 'generator_load.test.js', file: 'gen_external_radial.js',
    what: 'a generator gains a harmless-looking side effect at load - it throws nothing, so only the silence assertion can see it',
    find: "const { engineDep, siblingOf } = require(_EP);",
    to: "const { engineDep, siblingOf } = require(_EP);" + String.fromCharCode(10) + "console.log('resolving engine deps');" },

  // road_graph.js - OA-232 Tier 3.3, the graph the two internal pre-stages both
  // build. Two of these break a branch NO COMMITTED MAP REACHES, which is the
  // reason the module has a test at all: the thirteen diagram and schematic byte
  // gates prove the extraction was inert on the estate as it stands, and can say
  // nothing whatever about the arms that estate never takes.
  //
  // The two lsq/dpTol arms below are the exact damage the FIRST DRAFT of the
  // module did by retyping those bodies from their shape instead of splicing
  // them. Both would have compiled; both return plausible numbers for every
  // well-posed system on the estate. They are here so that never passes again.
  { suite: 'road_graph.test.js', file: 'road_graph.js',
    what: 'lsq stops tolerating a rank-deficient system, so an unconstrained corridor solves to Infinity and the sheet is drawn empty',
    find: "    if (Math.abs(M[p * NV + c]) < 1e-12) continue;",
    to: "    if (false) continue;" },

  { suite: 'road_graph.test.js', file: 'road_graph.js',
    what: 'lsq back-substitutes through a zero pivot as well, the other half of the same fault',
    find: "    R[c] = Math.abs(M[c * NV + c]) < 1e-12 ? 0 : s / M[c * NV + c];",
    to: "    R[c] = s / M[c * NV + c];" },

  { suite: 'road_graph.test.js', file: 'road_graph.js',
    what: 'dpTol loses its degenerate-segment arm, so a zero-length span divides by zero',
    find: "    const d = L < 1e-9 ? Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1])",
    to: "    const d = false ? Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1])" },

  // THE SHAPE ARM. A spread reads as the obvious tidy-up of the two literals and
  // is a different object: `ll: undefined` is a KEY, and these pre-stages
  // serialise nodes. Nothing on the estate would have moved.
  { suite: 'road_graph.test.js', file: 'road_graph.js',
    what: 'the two node literals become one spread, so the schematic gains an ll: undefined it never had',
    find: "  const mkNode = withLatLon" + String.fromCharCode(10)
        + "    ? ll => ({ mm: XY(ll), ll: [+ll[0], +ll[1]], adj: new Map() })" + String.fromCharCode(10)
        + "    : ll => ({ mm: XY(ll), adj: new Map() });",
    to: "  const mkNode = ll => ({ mm: XY(ll), ll: withLatLon ? [+ll[0], +ll[1]] : undefined, adj: new Map() });" },

  { suite: 'road_graph.test.js', file: 'road_graph.js',
    what: 'an edge with no name gets undefined instead of null, which JSON.stringify drops rather than writes',
    find: "    ? (a, b, name) => ({ a, b, name: name || null })",
    to: "    ? (a, b, name) => ({ a, b, name: name || undefined })" },

  { suite: 'road_graph.test.js', file: 'road_graph.js',
    what: 'addEdge stops refusing a duplicate, so every corridor gains a parallel edge and degree stops meaning anything',
    find: "    if (na.adj.has(kb)) return;",
    to: "    if (false) return;" },

  { suite: 'road_graph.test.js', file: 'road_graph.js',
    what: 'the REP chains stop being flattened, so an absorbed node points at another absorbed node and its stops land nowhere',
    find: "    for (const k of [...REP.keys()]) REP.set(k, resolve(k));",
    to: "    for (const k of [...REP.keys()]) REP.set(k, REP.get(k));" },

  { suite: 'road_graph.test.js', file: 'road_graph.js',
    what: 'warp returns the caller\u2019s own array rather than a copy, so a later write to the result mutates the input',
    find: "    return sw ? [mm[0] + sx / sw, mm[1] + sy / sw] : mm.slice();",
    to: "    return sw ? [mm[0] + sx / sw, mm[1] + sy / sw] : mm;" },

  { suite: 'road_graph.test.js', file: 'road_graph.js',
    what: 'angdist stops folding past 180, so a 20-degree turn the short way reads as 340',
    find: "const angdist = (a, b) => { let d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };",
    to: "const angdist = (a, b) => Math.abs(a - b) % 360;" },

  // THE ADOPTION ARM, and the one the whole 2026-09-03 review is about. A
  // pre-stage that grows its own copy of a shared function back is invisible to
  // every byte gate and to every other assertion in road_graph.test.js, because
  // the copy is the same arithmetic - until the day one of them is fixed.
  { suite: 'road_graph.test.js', file: 'diagram_internal.js',
    what: 'diagram_internal.js grows its own lsq back, identical to the shared one, and nothing drawn moves',
    find: "const roadOps = roadGraph.graphOps({ XY, withLatLon: true, withName: true });",
    to: "function lsq(NV, rows) { return new Float64Array(NV); }" + String.fromCharCode(10)
      + "const roadOps = roadGraph.graphOps({ XY, withLatLon: true, withName: true });" },

  { suite: 'road_graph.test.js', file: 'schematize_internal.js',
    what: 'schematize_internal.js keeps its own junction contraction instead of calling the shared one',
    find: "const _con = roadOps.contract(N, E, { mergeJn: SCH.mergeJn, mergeEdge: SCH.mergeEdge });",
    to: "const _con = roadOps.contract(N, E, { mergeJn: SCH.mergeJn, mergeEdge: SCH.mergeEdge });" + String.fromCharCode(10)
      + "if (false) { N = N2; E = E2; }" },

  // s6_claims.js - the board's S6-claims section, covered by no suite at all until
  // 2026-09-10. The first mutation below is not an invented fault: it is the code
  // the board actually shipped, which printed "6 queued" over a list of five names
  // for as long as SF-015 was in the register. Nothing was red, nothing crashed,
  // and the entry it dropped was the one class of queued fact no future S6 report
  // will ever re-raise.
  { suite: 's6_claims.test.js', file: 's6_claims.js',
    what: 'the queued LIST goes back to reading the claims, so a register entry no report raises is counted and never named',
    find: "  const queuedFacts = (v.register && v.register.queuedFacts) || [];",
    to: "  const queuedFacts = [...new Map((v.queued || []).map(q => [q.id, { id: q.id, claimed: true }])).values()];" },

  { suite: 's6_claims.test.js', file: 's6_claims.js',
    what: 'claimed:null is read as "nobody raised it", so a --register-only run asserts a negative its coverage half never measured',
    find: "    const unraised = queuedFacts.filter(q => q.claimed === false);",
    to: "    const unraised = queuedFacts.filter(q => !q.claimed);" },

  // refresh_latest.js — which render the `_latest` mirror is taken from when the
  // manifest cannot answer (buses-data OA-368). The first mutation is the code as
  // it stood until 2026-09-16: a text sort, which put `v1.9` after `v1.19` and
  // delivered two of the first customer's four sheets from renders a fortnight
  // old. It is worth carrying as a mutation rather than only as a fixed bug
  // because the fault is INVISIBLE on a map whose low-numbered runs have been
  // pruned away — four of the estate's twenty are in exactly that state, so the
  // listing is correct there by retention policy rather than by code.
  { suite: 'refresh_latest_render_choice.test.js', file: 'refresh_latest.js',
    what: 'the fallback orders the render listing as TEXT again, so v1.9 beats v1.19 and the mirror is a fortnight old',
    find: "    .map(d => ({ d, v: versionOfRunDir(d) }))            // stage.js owns that parse (OA-368)",
    to: "    .map(d => ({ d, v: '0.0' }))" },

  { suite: 'refresh_latest_render_choice.test.js', file: 'refresh_latest.js',
    what: 'anything in S5-render becomes a candidate, so a stray folder that is not a run at all can be mirrored as the newest render',
    find: "    .filter(r => r.v)\n",
    to: "    .map(r => ({ ...r, v: r.v || '0.0' }))\n" },

  // The report search in an ATTACHED worktree (2026-10-11), where S6-verify is a
  // junction onto the main checkout. The first is the code as it stood until
  // then; the second removes the cycle guard and is caught by the spawn timeout,
  // because one back-link alone ends at the OS's own limit and proves nothing.
  { suite: 'refresh_latest_junction.test.js', file: 'refresh_latest.js',
    what: 'a junction is not walked again, so an attached worktree\'s S6-verify is skipped and commit S6 mirrors no verification.docx',
    find: "      if (e.isDirectory() || isDirLink(e, p)) {",
    to: "      if (e.isDirectory()) {" },

  { suite: 'refresh_latest_junction.test.js', file: 'refresh_latest.js',
    what: 'the walk forgets where it has been, so two links back to an ancestor double it at every level',
    find: "    if (seen.has(real)) return;\n",
    to: "" },

  { suite: 'refresh_latest_junction.test.js', file: 'refresh_latest.js',
    what: 'a folder holding its own manifest.json is entered, so a nested map reached by junction supplies this map\'s report (OA-329 fault B)',
    find: "        if (fs.existsSync(path.join(p, 'manifest.json'))) continue;   // a different map — OA-329 fault B\n",
    to: "" },

  /* OA-048. The first two are the bug verbatim, in both directions: the denominator every
   * S6 coverage percentage is struck over counted routes no sheet draws. */
  { suite: 'displayed_routes.test.js', file: 'displayed_routes.js',
    what: 'the palette is unioned back in over the draw order, so a route dropped from routeOrder keeps its place in the denominator on the strength of its legend badge — the state this file was written to end',
    find: "  for (const r of drawnInternal) displayed.add(r);",
    to: "  for (const r of drawnInternal) displayed.add(r);\n  for (const r of Object.keys(palette)) displayed.add(norm(r));" },

  { suite: 'displayed_routes.test.js', file: 'displayed_routes.js',
    what: 'a spoke contributes only the entry key, so every service riding on another route\'s spoke drops out of the denominator although it is drawn',
    find: "  for (const e of (routes.external || [])) for (const r of spokeBadges(e)) displayed.add(norm(r));",
    to: "  for (const e of (routes.external || [])) displayed.add(norm(e.route));" },

  { suite: 'displayed_routes.test.js', file: 'displayed_routes.js',
    what: 'routeOrder and the palette go back to being a UNION rather than gen_internal\'s either/or, which is the same fault one step earlier',
    find: "    ((routes.routeOrder && routes.routeOrder.length) ? routes.routeOrder : Object.keys(palette)).map(norm));",
    to: "    [...(routes.routeOrder || []), ...Object.keys(palette)].map(norm));" },

  { suite: 'displayed_routes.test.js', file: 'displayed_routes.js',
    what: 'an empty routeOrder stops reading as an absent one, so a config with the key present and empty draws nothing at all',
    find: "    ((routes.routeOrder && routes.routeOrder.length) ? routes.routeOrder : Object.keys(palette)).map(norm));",
    to: "    ((routes.routeOrder) ? routes.routeOrder : Object.keys(palette)).map(norm));" },

  { suite: 'displayed_routes.test.js', file: 'displayed_routes.js',
    what: 'spokeBadges stops treating an empty routes[] as an absent one, so a spoke declaring `routes: []` loses its own badge',
    find: "  return (Array.isArray(entry.routes) && entry.routes.length) ? entry.routes : [entry.route];",
    to: "  return Array.isArray(entry.routes) ? entry.routes : [entry.route];" },

  { suite: 'displayed_routes.test.js', file: 'displayed_routes.js',
    what: 'the geometry arm stops falling back when the config names nothing, so a config with no palette and no routeOrder reports on no route at all instead of on all of them',
    find: "  for (const r of Object.keys(intown || {})) if (!drawnInternal.size || drawnInternal.has(norm(r))) displayed.add(norm(r));",
    to: "  for (const r of Object.keys(intown || {})) if (drawnInternal.has(norm(r))) displayed.add(norm(r));" },

  // status.js - the human board and --json must agree on a commitment
  // (buses-data adhoc board-status, 2026-09-30). CI runs --json.
  { suite: 'status_commitment_forms.test.js', file: 'status.js',
    what: 'the --json branch gets a verdict of its own that leaves commitments out, so CI is green for an overdue commitment the human board goes red for',
    find: "      console.log(payload);\n      return bad || deployBad(deploy) || commitBad(commit) ||",
    to: "      console.log(payload);\n      return bad || deployBad(deploy) ||" },

  { suite: 'status_commitment_forms.test.js', file: 'status.js',
    what: 'an OVERDUE commitment stops failing the board in either form',
    find: "  return c.rows.some(r => r.state === 'OVERDUE' || r.state === 'UNDATED');",
    to: "  return c.rows.some(r => r.state === 'UNDATED');" },

  // exit_reasons.js - the board's last line says WHY it exited (2026-10-06): a truncated
  // board that exited 1 was unreadable, and the fault was one overdue commitment row.
  { suite: 'status_exit_line.test.js', file: 'exit_reasons.js',
    what: 'an OVERDUE commitment stops being named in the exit line, so a red board is explained by nothing',
    find: "    if (r.state === 'OVERDUE' || r.state === 'UNDATED') {",
    to: "    if (r.state === 'UNDATED') {" },

  { suite: 'status_exit_line.test.js', file: 'exit_reasons.js',
    what: 'a chore (a portal file AHEAD of the pin) is listed as a fault, so the line names work that is merely due',
    find: "if (r.same !== true && !r.inFlight && !r.pinBehind && !r.frozen)",
    to: "if (r.same !== true && !r.inFlight && !r.frozen)" },

  { suite: 'status_exit_line.test.js', file: 'exit_reasons.js',
    what: 'report() computes the lines and never prints them, so the board ends where it always did',
    find: "for (const l of exitLines(failed, failed ? faultsOf(ctx) : [])) log(l);",
    to: "for (const l of exitLines(failed, failed ? faultsOf(ctx) : [])) void l;" },

  { suite: 'status_exit_line.test.js', file: 'exit_reasons.js',
    what: 'a green board prints nothing it can be grepped for, so an empty tail is read as a truncation',
    find: "if (!failed) return ['EXIT 0: nothing red'];",
    to: "if (!failed) return [];" },

  // shadow_count.js - the board's "clean on today's engine" count (buses-data OA-485 item 3).
  { suite: 'shadow_count.test.js', file: 'shadow_count.js',
    what: 'every stamp counts as taken on today\'s engine, so a week-old count on a superseded engine reads as today\'s',
    find: "    onTodaysEngine: !!currentEngine && s.engine === currentEngine,",
    to: "    onTodaysEngine: true," },

  { suite: 'shadow_count.test.js', file: 'shadow_count.js',
    what: 'a stamp with no places half is read as whole, so half an estate is counted as the estate',
    find: "  if (!whole || !s.towns || !s.places || !Array.isArray(s.towns.maps) || !Array.isArray(s.places.maps)) {",
    to: "  if (!whole || !s.towns || !Array.isArray(s.towns.maps)) {" },

  // pin_clock.js - the pin, not the live template, is the engine clock (buses-data OA-574, A1).
  { suite: 'pin_clock.test.js', file: 'pin_clock.js',
    what: 'the live template is the clock again, so every engine commit makes every map behind',
    find: "  const clock = pin || live;",
    to: "  const clock = live;" },

  { suite: 'pin_clock.test.js', file: 'pin_clock.js',
    what: 'a shadow verdict is accepted on any engine, so a report the live template has moved past still excuses a map',
    find: "  if (!half || !half.engine || (half.engine !== clock && half.engine !== live)) return null;",
    to: "  if (!half) return null;" },

  { suite: 'pin_clock.test.js', file: 'pin_clock.js',
    what: 'a shadow verdict taken before the map was built is accepted, so a rebuild since the report is excused unseen',
    find: "  if (!Number.isFinite(builtMs) || builtMs > shadow.ranAtMs) return null;",
    to: "" },

  { suite: 'pin_clock.test.js', file: 'pin_clock.js',
    what: 'only the pin\'s engine counts again, so every STAMP-STALE map is a row until the bump and a tick re-dry-runs it (OA-574, Beaconsfield Waitrose)',
    find: "(half.engine !== clock && half.engine !== live)",
    to: "half.engine !== clock" },

  { suite: 'pin_clock.test.js', file: 'pin_clock.js',
    what: 'any verdict at all excuses a map, so a rebuild whose ink moves is never owed',
    find: "  if (half && NOTHING_OWED.has(half.status.get(name))) return 'stamp-only';",
    to: "  if (half && half.status.has(name)) return 'stamp-only';" },

  { suite: 'pin_clock.test.js', file: 'pin_clock.js',
    what: 'UP-TO-DATE is not read as nothing owed, so a map the shadow found already current is a row',
    find: "const NOTHING_OWED = new Set(['STAMP-STALE', 'UP-TO-DATE']);",
    to: "const NOTHING_OWED = new Set(['STAMP-STALE']);" },

  { suite: 'pin_clock.test.js', file: 'pin_clock.js',
    what: 'every map the shadow names reads as regressed, so a clean rebuild row is folded away into a hold',
    find: "  return !!half && half.verdict.get(name) === 'regressed';",
    to: "  return !!half && half.verdict.has(name);" },

  { suite: 'pin_clock.test.js', file: 'pin_clock.js',
    what: 'regressed reads no evidence rule, so a regression measured on another engine folds a row',
    find: "  const half = evidence({ kind, builtAt, live, clock: pin || live, shadow });\n  return",
    to: "  const half = shadow && shadow[kind];\n  return" },

  // place_pointer.js - the red arrow at a place map's marker (buses-data OA-509).
  { suite: 'place_pointer.test.js', file: 'place_pointer.js',
    what: 'every town grows an arrow at its interchange, because absent the key means on everywhere',
    find: "  if (v === undefined || v === null) return !!(rj && rj.place) && !(design && design.partnerBox);",
    to: "  if (v === undefined || v === null) return !(design && design.partnerBox);" },

  { suite: 'place_pointer.test.js', file: 'place_pointer.js',
    what: "the head is never tested against the marker's own name, so the arrowhead can land on it",
    find: "      if (nameBox && hit(b, nameBox)) score += 10;",
    to: "      if (false) score += 10;" },

  { suite: 'place_pointer.test.js', file: 'place_pointer.js',
    what: 'the shaft ignores reserved space, so it is drawn across a symbol, a note or the panel',
    find: "      if (overlaps(b)) score += 10;",
    to: "      if (false) score += 10;" },

  { suite: 'place_pointer.test.js', file: 'place_pointer.js',
    what: 'the upper-right preference outweighs a collision, so the arrow keeps its bearing whatever is there',
    find: "const TURN = 3;",
    to: "const TURN = 30;" },

  { suite: 'place_pointer.test.js', file: 'place_pointer.js',
    what: 'a nearby symbol costs nothing, so the arrow crowds a name that has not been placed yet',
    find: "    for (const s of others) if (segDist(s, a.base, a.tail) < CROWD) score += 4;",
    to: "    for (const s of others) if (segDist(s, a.base, a.tail) < CROWD) score += 0;" },

  { suite: 'place_pointer.test.js', file: 'place_pointer.js',
    what: 'a tail off the map frame is accepted, so the arrow runs under the panel or off the page',
    find: "    if (!inside(a.tail)) continue;",
    to: "" },

  { suite: 'place_pointer.test.js', file: 'place_pointer.js',
    what: 'the chosen arrow claims no space, so every later badge and label is placed on top of it',
    find: "  for (const b of best.shaft) reserve(b[0], b[1], b[2], b[3], 'the place pointer');",
    to: "" },

  // note_place.js — a mapNotes entry with no coordinate finds its own ground (buses-data OA-437, A1).
  // No stored map has such a note, so the byte gate never runs the search; note_place.test.js alone holds it.
  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'route ink is ignored, so a searched note is parked on a bus route',
    find: "return d.overlaps(t) || d.inkCover(t) > 0; })) continue;",
    to: "return d.overlaps(t); })) continue;" },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'reserved space is ignored, so a searched note lands on the panel, a symbol or another note',
    find: "return d.overlaps(t) || d.inkCover(t) > 0; })) continue;",
    to: "return d.inkCover(t) > 0; })) continue;" },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'the search tries the narrowest wrap first, so every note is a tall column',
    find: "  for (let w = widest; w >= Math.min(WIDTHS_TO, widest); w -= WIDTHS_STEP) widths.push(w);",
    to: "  for (let w = Math.min(WIDTHS_TO, widest); w <= widest; w += WIDTHS_STEP) widths.push(w);" },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'the hint is ignored, so a town that says where the note belongs gets the bottom-left anyway',
    find: "  const near = d.near || { x: left, y: bottomLimit };",
    to: "  const near = { x: left, y: bottomLimit };" },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'the footer plate is not respected, so a searched note can sit under the backing plate',
    find: "bottomLimit = Math.min(d.frame.y1 - 1, d.footerTop - 2);",
    to: "bottomLimit = d.frame.y1 - 1;" },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'the searched notes ignore the placed labels, so a note lands on an exit caption exactly as the first probe did',
    find: "      overlaps: b => d.overlaps(b) || d.labelBoxes.some(o => hit(b, o)),",
    to: "      overlaps: b => d.overlaps(b)," },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'a searched note claims no space, so the next note and the place index land on it',
    find: "    d.reserve(boxes[i][0], boxes[i][1], boxes[i][2], boxes[i][3], 'a map note');",
    to: "" },

  // No room in the frame (busmaps March, 4 December 2026): the panel column, then a refusal.
  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'the last resort anchors the FIRST line on the footer again, so every line after the heading goes under the plate',
    find: "  const y = n.near ? n.near.y : d.footerTop - 2 - rows[rows.length - 1].dy;",
    to: "  const y = n.near ? n.near.y : d.footerTop - 2;" },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'the last resort only warns, so an unattended build publishes a note drawn over other ink',
    find: "  if (typeof d.refuse === 'function') d.refuse(msg); else d.warn(msg + NL);",
    to: "  d.warn(msg + NL);" },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'a note the frame has no room for is never deferred, so the panel column is never tried',
    find: "    if (!got && Array.isArray(d.later)) { d.later.push(n); continue; }",
    to: "" },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'the panel column ignores what is already in it, so the note lands on the QR code or the place index',
    find: "return !on || !on.length; })) { placed = { y, boxes }; break; }",
    to: "return true; })) { placed = { y, boxes }; break; }" },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'the ink probe counts only routes again, so a note is parked on the river',
    find: "w >= 1.2 && stroke !== 'none' && !pale.has(stroke)",
    to: "w >= 1.2 && stroke === '#route' && !pale.has(stroke)" },

  // A Key too long for the note (busmaps Wisbech, 13 December 2026): it closes up, and the last resort blocks.
  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'the Key is never asked to rise, so a full panel sends the note over the map',
    find: "  return Math.max(0, p.endY + need - (d.footerTop - 2));",
    to: "  return 0;" },

  { suite: 'services_panel.test.js', file: 'services_panel.js',
    what: 'the Key closes up past its 3.6 mm floor, so its pictograms touch',
    find: "    return want >= 3.6 ? want : fit; })();",
    to: "    return want; })();" },

  { suite: 'note_under_key.test.js', file: 'gen_internal.js',
    what: 'the dry run that measures the panel leaves its badges on the sheet',
    find: "panel:()=>{ const drawn=s; try { return quietPanel(); } finally { s=drawn; }",
    to: "panel:()=>{ const drawn=s; try { return quietPanel(); } finally { }" },

  { suite: 'build_log.test.js', file: 'build_log.js',
    what: 'a note printed over the map is only a warning again, so the sheet is published',
    find: " || OVERPRINTED.test(line)",
    to: "" },

  // `then` — a heading and its lines are one block (buses-data OA-437, C4).
  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'the `then` paragraphs are dropped, so a fact line never reaches the sheet and the heading prints alone',
    find: "    .concat((d.then || []).map(p =>",
    to: "    .concat([].map(p =>" },

  { suite: 'note_place.test.js', file: 'note_place.js',
    what: 'a new paragraph opens no gap, so the fact lines run on from the heading as one undivided block',
    find: "const PARA_GAP = 1.6;",
    to: "const PARA_GAP = 0;" },

  // gen_external_radial.js — design.legendFit wraps a legend that has no clear ground (buses-data OA-437, A1 slice 2).
  // No stored map reaches the branch (each has ground or a stored legendWrap), so legend_fit.test.js alone holds it.
  { suite: 'legend_fit.test.js', file: 'gen_external_radial.js',
    what: 'the fit tries the narrowest wrap first, so every fitted legend is a tall thin column',
    find: "for(let n=_longest-1; n>=2 && !_fit; n--){",
    to: "for(let n=2; n<_longest && !_fit; n++){" },

  { suite: 'legend_fit.test.js', file: 'gen_external_radial.js',
    what: 'a stored legendWrap no longer wins, so the engine overrides a town that chose its own wrap',
    find: "if(LEGFIT && !(D.legendWrap && (D.legendWrap.perRow|0) > 0)){",
    to: "if(LEGFIT){" },

  { suite: 'legend_fit.test.js', file: 'gen_external_radial.js',
    what: 'design.legendFit:false is ignored, so a town cannot refuse the fit',
    find: "if(LEGFIT && !(D.legendWrap && (D.legendWrap.perRow|0) > 0)){",
    to: "if(!(D.legendWrap && (D.legendWrap.perRow|0) > 0)){" },

  { suite: 'legend_fit.test.js', file: 'gen_external_radial.js',
    what: 'a wrapped legend counts only its operator name, so the panel ends inside its own badge grid',
    find: ", lx + Math.min(rs.length,LW)*_col);",
    to: ");" },

  // gen_external_radial.js — design.howToUse.fit narrows a help panel that has no clear ground (buses-data OA-437, A1 slice 3).
  // No stored map reaches the branch (each has ground or a stored width), so howto_fit.test.js alone holds it.
  { suite: 'howto_fit.test.js', file: 'gen_external_radial.js',
    what: 'the fit tries the narrowest column first, so every fitted panel is the tallest it could be',
    find: "for(const cw of [84, 76, 68, 60]){",
    to: "for(const cw of [60, 68, 76, 84]){" },

  { suite: 'howto_fit.test.js', file: 'gen_external_radial.js',
    what: 'a stored howToUse.width no longer wins, so the engine overrides a town that chose its own column',
    find: "if(!got.nowhere || HOWTO.width != null || HOWTO.fit === false) break;",
    to: "if(!got.nowhere || HOWTO.fit === false) break;" },

  { suite: 'howto_fit.test.js', file: 'gen_external_radial.js',
    what: 'design.howToUse.fit:false is ignored, so a town cannot refuse the fit',
    find: "if(!got.nowhere || HOWTO.width != null || HOWTO.fit === false) break;",
    to: "if(!got.nowhere || HOWTO.width != null) break;" },

  { suite: 'howto_fit.test.js', file: 'gen_external_radial.js',
    what: 'a default help panel with no room refuses the sheet again, so a place loses its map for its help text',
    find: "if(DESIGN.howToUse == null) process.stderr.write(",
    to: "if(false) process.stderr.write(" },

  { suite: 'howto_fit.test.js', file: 'gen_external_radial.js',
    what: 'a help panel somebody typed is dropped with only a warning, so nobody learns their words are missing',
    find: "if(DESIGN.howToUse == null) process.stderr.write(",
    to: "if(true) process.stderr.write(" },

  // engine_commit.js — the reclaim of a killed run's worktree (buses-data loop
  // adhoc reclaim-worktrees.md, 2026-10-02). Five engine-commit trees from 27–30
  // Sep were still registered on 2026-10-01, because the exit handler never runs
  // for a killed process and `worktree prune` keeps a registration whose folder exists.
  { suite: 'engine_commit_reclaim.test.js', file: 'engine_commit.js',
    what: 'engineDirForCommit never reclaims, so every killed board run leaves a registered tree for ever',
    find: "    reclaimStaleCommitTrees(skillsRoot, { base: path.dirname(path.dirname(dir)) });",
    to: "" },

  { suite: 'engine_commit_reclaim.test.js', file: 'engine_commit.js',
    what: 'the age test is gone, so a board running in another session has its tree removed under it',
    find: "    if (age < hours * 3600e3) continue;",
    to: "" },

  { suite: 'place_pointer.test.js', file: 'place_pointer.js',
    what: 'a town-centre place framed by a partner box gets the red arrow again, pointing at one spot in an area',
    find: "  if (v === undefined || v === null) return !!(rj && rj.place) && !(design && design.partnerBox);",
    to: "  if (v === undefined || v === null) return !!(rj && rj.place);" },

  // trunk_segments.js — internalRoads.trunkSegments (buses-data OA-549, 2026-10-02).
  // Opt-in and set by no fixture map, so the byte gate runs only the OFF path and
  // every clause of the ON path is held by trunk_segments.test.js alone.
  { suite: 'trunk_segments.test.js', file: 'trunk_segments.js',
    what: 'a trunk starts AT minLanes rather than above it, so a street of exactly that many lanes turns grey',
    find: "      if (a && a.length > cfg.minLanes && !keys.has(keyOf(a))) keys.set(keyOf(a), a); } }",
    to: "      if (a && a.length >= cfg.minLanes && !keys.has(keyOf(a))) keys.set(keyOf(a), a); } }" },

  { suite: 'trunk_segments.test.js', file: 'trunk_segments.js',
    what: 'minLength is ignored, so a junction stub a few millimetres long becomes a trunk with two stacks',
    find: "      if (polyLen(pts) < cfg.minLength) continue;",
    to: "" },

  { suite: 'trunk_segments.test.js', file: 'trunk_segments.js',
    what: 'touching bundles stay separate trunks, so the two sides of one street each get two grids of badges',
    find: "    const hit = groups.filter(g => g.some(m => touch(m, c)));",
    to: "    const hit = [];" },

  { suite: 'trunk_segments.test.js', file: 'trunk_segments.js',
    what: 'a lane is hidden wherever its lane set matches, so a flicker at a far junction cuts a hole in its line',
    find: "      const t = trunks.find(t2 => t2.keys.has(k) && nearest(M, t2.polys).d <= CD + t2.span / 2);",
    to: "      const t = trunks.find(t2 => t2.keys.has(k));" },

  { suite: 'trunk_segments.test.js', file: 'trunk_segments.js',
    what: 'a lane meeting a trunk keeps its offset to the end, so the lanes stop in mid-air beside a narrow ribbon',
    find: "  const n = nearest(p, t.polys), k = t.span > 0 ? Math.max(0, cfg.width - stroke) / t.span : 0;",
    to: "  const n = nearest(p, t.polys), k = 1;" },

  { suite: 'trunk_segments.test.js', file: 'trunk_segments.js',
    what: 'a lane that meets no trunk is rebuilt instead of returned, which is the absent-key promise broken',
    find: "  if (runs.length === 1 && !runs[0].head && !runs[0].tail) return [pts];",
    to: "  if (runs.length === 1 && !runs[0].head && !runs[0].tail) return [pts.slice()];" },

  { suite: 'trunk_segments.test.js', file: 'trunk_segments.js',
    what: 'a stack drops its first route, so the reader at that end never learns the bus runs along the trunk',
    find: "      t.drawnEnds.push({ at: c, names: names.slice() });",
    to: "      t.drawnEnds.push({ at: c, names: names.slice(1) });" },

  { suite: 'trunk_segments.test.js', file: 'trunk_segments.js',
    what: 'S6 stops looking for a missing name, so a stack that leaves a lane out passes',
    find: "      const missing = routes.filter(r => !(e.names || []).includes(r));",
    to: "      const missing = [];" },

  { suite: 'trunk_segments.test.js', file: 'trunk_segments.js',
    what: 'every route counts as unseen, so a trunk of through routes draws two grids of every number on it again',
    find: "const unseen = t => t.routes.filter(r => !(t.exits && t.exits.has(r)));",
    to: "const unseen = t => t.routes.slice();" },

  { suite: 'trunk_segments.test.js', file: 'trunk_segments.js',
    what: 'S6 treats a route seen leaving as one that must be named, so the stackless High Wycombe trunk blocks',
    find: "    const ends = t.ends || [], exits = t.exits || [], routes = (t.routes || []).filter(r => !exits.includes(r));",
    to: "    const ends = t.ends || [], exits = t.exits || [], routes = (t.routes || []);" },

  { suite: 'trunk_segments.test.js', file: 'verify_report.js',
    what: 'an incomplete trunk stack is SOFT, so it no longer blocks a delivery',
    find: "    for (const f of trunkFindings(corr.trunks)) add('hard', 'trunk-stack-incomplete',",
    to: "    for (const f of trunkFindings(corr.trunks)) add('soft', 'trunk-stack-incomplete'," },

  // via_on_chain.js — S6's "via" check (buses-data OA-631 part 2, 2026-10-12).
  { suite: 'via_on_chain.test.js', file: 'via_on_chain.js',
    what: 'any chain at all vouches for any place, so Huntingdon v6.0 sends route 9 through Hartford unseen',
    find: "    if (locs.some(l => samePlace(c.name, l))) continue;",
    to: "    if (locs.length) continue;" },

  { suite: 'via_on_chain.test.js', file: 'via_on_chain.js',
    what: 'every name the chain lacks is HARD, so "Wyton" and "the Busway" block a sheet over a word',
    find: "    if (register.isLocality(c.name)) offChain.push(",
    to: "    if (true) offChain.push(" },

  { suite: 'via_on_chain.test.js', file: 'via_on_chain.js',
    what: 'the spoke destination is asked too, so every chain cut at the region edge goes red',
    find: "    for (const name of (sp.stops || []).filter(n => !samePlace(n, sp.label || ''))) claims.push(",
    to: "    for (const name of (sp.stops || [])) claims.push(" },

  { suite: 'via_on_chain.test.js', file: 'via_on_chain.js',
    what: 'a route the sheet does not draw is asked about',
    find: "  const mine = claims.filter(c => c.routes.some(r => displayed.has(norm(r))));",
    to: "  const mine = claims;" },

  { suite: 'via_on_chain.test.js', file: 'via_on_chain.js',
    what: 'the gate is switched off, so a sheet sending a route through a place it never calls at is delivered',
    find: "const GATES = true;",
    to: "const GATES = false;" },

  { suite: 'via_on_chain.test.js', file: 'via_on_chain.js',
    what: 'a bracket is read as places, so "(some via Gransden)" becomes a stop',
    find: "  for (const seg of t.replace(/\\([^)]*\\)/g, ' ').split('·')) {",
    to: "  for (const seg of t.split('·')) {" },

  // The joint-name split (the unattended trial's Ashorne, 18 December 2026).
  { suite: 'via_on_chain.test.js', file: 'via_on_chain.js',
    what: 'the chain\'s names are not passed, so "via Chesterton and Kingston" is split and Kingston refuses Ashorne',
    find: "    const whole = chainNames(r);",
    to: "    const whole = [];" },

  { suite: 'via_on_chain.test.js', file: 'via_on_chain.js',
    what: 'every drawn route\'s chain shelters every name, so a half of a place this route never calls at is waved through',
    find: "  const chainNames = (r) => register ? [...new Set((chainOf(r) || []).flatMap(a => register.localitiesOf(a)))] : [];",
    to: "  const chainNames = () => register ? [...new Set([...displayed].flatMap(x => chainOf(x) || []).flatMap(a => register.localitiesOf(a)))] : [];" },

  { suite: 'via_on_chain.test.js', file: 'via_on_chain.js',
    what: 'a kept name is matched inside a word, so "Kingstone" is swallowed by "Kingston"',
    find: "    t = t.replace(new RegExp(`(^|[^A-Za-z0-9])(${body})(?![A-Za-z0-9])`, 'gi'),",
    to: "    t = t.replace(new RegExp(`()(${body})`, 'gi')," },

  { suite: 'via_on_chain.test.js', file: 'via_on_chain.js',
    what: 'the kept name is never put back, so the check is asked about a placeholder instead of the place',
    find: "      p = restore(p.trim()).replace(/^the\\s+/i, '');",
    to: "      p = p.trim().replace(/^the\\s+/i, '');" },


  // portal_listing.js and engine_lag.js — buses-data OA-607. "Off the portal" may
  // drop a map from the ceiling only on a list somebody read, and only by its name.
  { suite: 'portal_listing.test.js', file: 'portal_listing.js',
    what: 'a list nobody read answers "not listed" instead of "cannot tell"',
    find: "  if (!listing || !Array.isArray(listing.listed)) return null;",
    to: "  if (!listing || !Array.isArray(listing.listed)) return false;" },

  { suite: 'portal_listing.test.js', file: 'portal_listing.js',
    what: 'a map is matched by name only, so one whose public name differs reads as off the portal',
    find: "  return listing.listed.some((p) => p.name === name || p.slug === slug);",
    to: "  return listing.listed.some((p) => p.name === name);" },

  { suite: 'engine_lag_off_portal.test.js', file: 'engine_lag.js',
    what: 'a map off the portal is held to the ceiling again',
    find: "r.days > ceiling && r.onPortal !== false)",
    to: "r.days > ceiling)" },

  { suite: 'engine_lag_off_portal.test.js', file: 'engine_lag.js',
    what: 'a list nobody read drops every map from the ceiling',
    find: "r.days > ceiling && r.onPortal !== false)",
    to: "r.days > ceiling && r.onPortal === true)" },

  // THE CENSUS'S SIX (buses-data OA-625). Hashed files that no mutation named
  // until the census below asked; each suite already existed for five of them.
  { suite: 'arm_note.test.js', file: 'arm_note.js',
    what: 'the panel is sized as if a wrapped note were one line, so its last lines hang below the panel',
    find: "maxY: y + (lines.length - 1) * 3.6 + 2",
    to: "maxY: y + 2" },

  { suite: 'arm_note.test.js', file: 'gen_external_radial.js',
    what: 'a route with two spokes gets an automatic note again',
    find: "const armNote = D.externalNote;",
    to: "const armNote = D.externalNote ?? EXT.filter((b, i) => EXT.findIndex(o => o.route === b.route) < i).map(b => b.route + ' runs as two arms.').join(' ');" },

  { suite: 'arm_note.test.js', file: 'gen_external_radial.js',
    what: 'the hand-written externalNote is no longer drawn',
    find: "  if(armNote){",
    to: "  if(false){" },

  { suite: 'casing_width.test.js', file: 'casing_width.js',
    what: 'the median may widen as well as narrow, so a 3 mm stub between wide streets turns into a grey slab',
    find: "    out[s] = Math.min(segs[s].w, med);",
    to: "    out[s] = med;" },

  { suite: 'casing_width.test.js', file: 'casing_width.js',
    what: 'segments join at a finer precision than the SVG prints, so a knot whose ends agree on paper is three roads',
    find: "const key = (x, y) => x.toFixed(2) + ',' + y.toFixed(2);",
    to: "const key = (x, y) => x.toFixed(4) + ',' + y.toFixed(4);" },

  { suite: 'frame_gaps.test.js', file: 'frame_gaps.js',
    what: 'a stop on a sliver no longer keeps it apart, so a place the route calls at loses its device',
    find: "    if (near && !stopBetween) pairs.splice(i, 2, [pairs[i][0], pairs[i + 1][1]]);",
    to: "    if (near) pairs.splice(i, 2, [pairs[i][0], pairs[i + 1][1]]);" },

  { suite: 'frame_gaps.test.js', file: 'frame_gaps.js',
    what: 'an out-and-back through one point is dropped however long the stretch it hides, which is Ely\'s ZIP corner',
    find: "    const long = a.a != null && b.a != null && b.a - a.a >= OUT_AND_BACK * minDist;",
    to: "    const long = false;" },

  { suite: 'legend_key_to_diagram.test.js', file: 'legend_key.js',
    what: 'the legend badges every route in operators[] again, so a spokeless badge and its empty operator row come back',
    find: "    const rs = all.filter(r => keyed.has(r) || HID.has(r));",
    to: "    const rs = all.slice();" },

  { suite: 'legend_key_to_diagram.test.js', file: 'legend_key.js',
    what: 'a bare localLoops string loses its "local circular" caption and prints a badge with nothing beside it',
    find: "    const t = l.label || 'local circular';",
    to: "    const t = l.label || '';" },

  { suite: 'road_labels.test.js', file: 'road_labels.js',
    what: 'design.roadNamesInFrame is ignored, so New Alresford\'s "Bighton Road" sits on the frame\'s top edge again (engine 1.2)',
    find: '      if(nameBox && (b[0]<nameBox[0] || b[1]<nameBox[1] || b[2]>nameBox[2] || b[3]>nameBox[3]))continue;\n',
    to: '' },

  { suite: 'road_labels.test.js', file: 'road_labels.js',
    what: 'roadLabelExclude does nothing, so every village\'s High Street prints once at their combined centroid',
    find: "  for(const n of (IR.roadLabelExclude||[])) delete agg[n];",
    to: "" },

  { suite: 'road_labels.test.js', file: 'road_labels.js',
    what: 'a pinned name no bus uses is never pulled from roads_geo, so the pin has nothing to place',
    find: ".concat(IR.roadLabelPin||[]);",
    to: ";" },

  { suite: 'road_labels.test.js', file: 'road_labels.js',
    what: 'a placed name claims no box, so the badge pass lands on it - the Great Whyte case the pin exists for',
    find: "      if(blocked(b))continue; reserve(...b);",
    to: "      if(blocked(b))continue;" },

  // qr.js: held by qr.test.js against matrices OpenCV's encoder drew independently.
  { suite: 'qr.test.js', file: 'qr.js',
    what: 'the format string is XORed with the wrong mask, so every code renders and no phone reads it',
    find: "  return ((v << 10) | d) ^ 0x5412;",
    to: "  return ((v << 10) | d) ^ 0x5413;" },

  { suite: 'qr.test.js', file: 'qr.js',
    what: 'L and M swap their format bits, so a reader decodes with the wrong error correction',
    find: "const ECBITS = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 };",
    to: "const ECBITS = { L: 0b00, M: 0b01, Q: 0b11, H: 0b10 };" },

  { suite: 'qr.test.js', file: 'qr.js',
    what: 'the remainder bits are placed dark, against ISO 18004 - the one module our code and OpenCV\'s differ on',
    find: "m[r][c] = bi < bits.length ? bits[bi++] : 0; // remainder bits are light",
    to: "m[r][c] = bi < bits.length ? bits[bi++] : 1; // remainder bits are light" },

  { suite: 'qr.test.js', file: 'qr.js',
    what: 'version 10 keeps the 8-bit count, so a long URL encodes a length its reader cannot parse',
    find: "  push(bytes.length, ver <= 9 ? 8 : 16);  // character count indicator",
    to: "  push(bytes.length, 8);  // character count indicator" },

  { suite: 'qr.test.js', file: 'qr.js',
    what: 'the version block takes the wrong BCH generator, so a version 7+ code names a version it is not',
    find: "d ^= 0x1F25 << (i - 12);",
    to: "d ^= 0x1F24 << (i - 12);" },

  { suite: 'qr.test.js', file: 'qr.js',
    what: 'interleaving stops at group 1\'s length, so a two-group code drops its last data codeword',
    find: "  for (let i = 0; i < Math.max(d1, d2); i++) for (const b of dat) if (i < b.length) out.push(b[i]);",
    to: "  for (let i = 0; i < d1; i++) for (const b of dat) if (i < b.length) out.push(b[i]);" },

  { suite: 'qr.test.js', file: 'qr.js',
    what: 'placement walks into the vertical timing column instead of stepping over it',
    find: "    if (right === 6) right = 5;                     // column 6 is the vertical timing line",
    to: "" },

  { suite: 'qr.test.js', file: 'qr.js',
    what: 'a tied penalty goes to the HIGHER mask, so the same text can draw a different code to the one shipped',
    find: "    if (!best || p < best.p) best = { p, mx };",
    to: "    if (!best || p <= best.p) best = { p, mx };" },

  { suite: 'qr.test.js', file: 'qr.js',
    what: 'the finder-lookalike rule scores nothing, so the mask choice drifts from the standard\'s',
    find: "  for (let r = 0; r < n; r++) for (let c = 0; c + 11 <= n; c++) if (hit(k => m[r][c + k])) p += 40;",
    to: "  for (let r = 0; r < n; r++) for (let c = 0; c + 11 <= n; c++) if (hit(k => m[r][c + k])) p += 0;" },

  // gen_boarding.js had two mutations across 1,499 lines (the 2026-10-11 review's N26).
  { suite: 'page.test.js', file: 'gen_boarding.js',
    what: 'the boarding sheet keeps a page size of its own beside page.js, a second answer to one question',
    find: "const { W, H, svgOpen } = require(_dep('page.js'));",
    to: "const W = 297, H = 210, { svgOpen } = require(_dep('page.js'));" },

  // fact_notes.js - a sheet's own words for a fact, with the reason recorded (buses-data OA-648).
  { suite: 'fact_notes.test.js', file: 'fact_notes.js',
    what: 'factWords is ignored, so a sheet that words a fact its own way can never clear its adopt-knobs row',
    find: "    if (t.text !== f.sheetLine && !t.own) problems.push(",
    to: "    if (t.text !== f.sheetLine) problems.push(" },

  { suite: 'fact_notes.test.js', file: 'fact_notes.js',
    what: 'any factWords counts as a reason, an empty one or true included, so an unexplained override passes',
    find: "const reasoned = (o) => typeof o.factWords === 'string' && o.factWords.trim() !== '';",
    to: "const reasoned = (o) => o.factWords != null;" },

  { suite: 'pull_roads_from_json.test.js', file: 'pull_roads.js',
    what: 'an answer to another box is drawn as this town\'s road graph (buses-data plan T3a)',
    find: "  if (j.query !== q) {",
    to: "  if (false) {" },
  // Engine release 4 (buses-data plan item 18): the shared-road ribbon, Peter's choice of
  // the bundling prototypes, and the outside sheet's badges kept on their own spoke.
  { suite: 'exit_rows.test.js', file: 'exit_rows.js',
    what: 'a ribbon that spreads one exit into two leaves both "to Birmingham" boxes crowding one edge (Streetly)',
    find: "      if (!ab.some(m => styled(m.r)) || ab.some(m => m.gap)) continue;",
    to: "      if (true) continue;" },
  { suite: 'shared_families.test.js', file: 'corun.js',
    what: 'two segments co-run only within half the lateral distance the generator uses, so the finder measures a different sheet',
    find: "  const CD = COR.dist != null ? COR.dist : 2.4;",
    to: "  const CD = COR.dist != null ? COR.dist : 1.2;" },
  { suite: 'shared_families.test.js', file: 'shared_families.js',
    what: 'a tram and a bus are bundled into one ribbon (Cleveleys)',
    find: "    if (ma === null || mb === null || ma !== mb) return 0;      // never two modes, never an unknown",
    to: "    if (false) return 0;" },
  { suite: 'shared_families.test.js', file: 'shared_families.js',
    what: 'families grow by single linkage, so a chain of overlaps on different roads is drawn as one ribbon',
    find: "    if (fa.every(x => fb.every(y => co(x, y)))) {",
    to: "    if (fa.some(x => fb.some(y => co(x, y)))) {" },
  { suite: 'shared_families.test.js', file: 'shared_families.js',
    what: 'the shared length is the longer of the two measures, so a short shuttle claims the trunk route',
    find: "    const s = Math.min(sh(a, b), sh(b, a));",
    to: "    const s = Math.max(sh(a, b), sh(b, a));" },
  { suite: 'styled_ribbon.test.js', file: 'complexity_score.js',
    what: 'the gate counts a parallel ribbon as one line, however wide it is drawn',
    find: "const ribbonLanes = m => (m * RIBBON_STROKE + (RIBBON_PITCH - RIBBON_STROKE)) / RIBBON_PITCH;",
    to: "const ribbonLanes = m => 1;" },
  { suite: 'styled_ribbon.test.js', file: 'gen_internal.js',
    what: 'every lane sits one pitch from the next, so a ribbon covers the lanes beside it (Harpenden)',
    find: "    const ex=arr.map(l=>ribbonExtra(l,r,i)); if(!ex.some(x=>x>0))return null;",
    to: "    const ex=arr.map(l=>ribbonExtra(l,r,i)); return null;" },
  { suite: 'styled_ribbon.test.js', file: 'gen_internal.js',
    what: "a ribbon member loses its dash, so a few-journeys bus reads as a regular one (Grendon's 41B)",
    find: 'stroke-width="${fw(m)}"${fdash(m)} stroke-linecap="${fdash(m)?\'butt\':\'round\'}"',
    to: 'stroke-width="${fw(m)}" stroke-linecap="${fdash(m)?\'butt\':\'round\'}"' },
  { suite: 'styled_ribbon.test.js', file: 'gen_internal.js',
    what: 'a styled member ending beside its lead is silenced, and drops out of the Key\'s "start and finish here" row (Huntingdon)',
    find: "    const ownEnd=!!(CORR && CORR.style && CORR.lead[r] && CORR.style[CORR.lead[r]]);",
    to: "    const ownEnd=false;" },
  { suite: 'external_badge_rows.test.js', file: 'badge_rows.js',
    what: "a spoke's badges stack in one column however short the spoke, and run through the hub (Kidlington)",
    find: "  if (n <= fit) {",
    to: "  if (true) {" },
  { suite: 'silent_faults.test.js', file: 'silent_faults.js',
    what: 'a badge on no spoke that carries its bus passes the checks',
    find: "    if (!on) findings.push({ badge: s.label,",
    to: "    if (false) findings.push({ badge: s.label," },
];

/* THE CENSUS (buses-data OA-625). Every file in the town hash and the boarding
 * closure must be the subject of at least one mutation above, or carry a reasoned
 * entry here. Nothing asked before: three hashed files had no mutation on
 * 2026-09-28, the review left the census for the next one, and it found six on
 * 2026-10-11 (qr.js among them, for the fifth review running). A list is derived
 * from engine_version.js, so a new engine file joins the census by being required,
 * and a file that gains a mutation must lose its entry here, or the census goes red
 * for that too. An entry is a reason, not a placeholder. */
const UNMUTATED = new Map([
]);
const { engineFiles, boardingEngineFiles } = require('../assets/engine_version');
const hashed = [...new Set([...engineFiles(ASSETS), ...boardingEngineFiles(ASSETS)])].sort();
const named = new Set(MUTATIONS.map(m => m.file));
const holes = hashed.filter(f => !named.has(f) && !UNMUTATED.has(f));
const staleEntries = [...UNMUTATED.keys()].filter(f => named.has(f) || !hashed.includes(f));
console.log(`census: ${hashed.length} hashed engine files, ${hashed.filter(f => named.has(f)).length} mutated, `
  + `${hashed.filter(f => !named.has(f) && UNMUTATED.has(f)).length} excused, ${holes.length} with neither, ${staleEntries.length} stale excuses.`);
for (const f of holes) console.log(`  HOLE   ${f} is hashed and no mutation names it: add one above, or a reasoned UNMUTATED entry`);
for (const f of staleEntries) console.log(`  STALE  ${f} is excused in UNMUTATED but ${named.has(f) ? 'a mutation names it' : 'is no longer hashed'}: delete the entry`);
const censusRed = holes.length + staleEntries.length > 0;
if (process.argv.includes('--census-only')) { process.exitCode = censusRed ? EXIT_FOUND_A_HOLE : 0; return; }

/* --file narrows everything below to the mutations of the named files. A name no
 * mutation uses is a refusal, not an empty green: "0 mutations, 0 survived" for a
 * misspelt file would read exactly like a pass. */
const unknownFiles = ONLY_FILES.filter(f => f === undefined || f.startsWith('--') || !named.has(f));
if (unknownFiles.length) {
  for (const f of unknownFiles) console.error(`prove-red: --file ${f === undefined ? '(nothing after it)' : f} names no mutation's file, so nothing was run.`);
  console.error(`  The files mutations name are the "file" column of the full run, e.g. ${[...named].slice(0, 3).join(', ')}.`);
  process.exitCode = EXIT_DID_NOT_RUN;
  return;
}
const SELECTED = ONLY_FILES.length ? MUTATIONS.filter(m => ONLY_FILES.includes(m.file)) : MUTATIONS;
if (ONLY_FILES.length) console.log(`--file: ${SELECTED.length} of ${MUTATIONS.length} mutations, for ${ONLY_FILES.join(', ')}.`);

const scratch = scratchDir('prove-red-');
const engine = path.join(scratch, 'assets');
fs.cpSync(ASSETS, engine, { recursive: true });

const runSuite = (suite) => spawnSync(process.execPath, ['--test', '--test-reporter=spec', path.join(SK, 'test', suite)],
  { cwd: SK, env: { ...process.env, ENGINE_DIR: engine }, encoding: 'utf8' });

let survived = 0, broken = 0;
const rows = [];

// A baseline first: the copied engine, unmutated, must be green. Otherwise every
// "the suite noticed" below could be the copy failing rather than the mutation.
// The STOP is reported by tools/lib/baseline.js and exits 2 rather than 1, because
// "the harness did not run" and "a mutation survived" are two different answers
// that shared one exit path until OA-353 (buses-data).
const suites = [...new Set(SELECTED.map(m => m.suite))];
const verdict = checkBaseline({ suites, mutationCount: SELECTED.length, runSuite });
if (!verdict.ok) {
  for (const line of stopLines(verdict)) console.error(line);
  for (const r of verdict.red) { console.error(`\n--- ${r.suite}, unmutated ---`); console.error(r.output); }
  if (!KEEP) fs.rmSync(scratch, { recursive: true, force: true });
  process.exitCode = EXIT_DID_NOT_RUN;
  return;
}
if (BASELINE_ONLY) {
  console.log(readyLine(verdict));
  if (!KEEP) fs.rmSync(scratch, { recursive: true, force: true });
  else console.log('scratch copy left at ' + scratch);
  return;
}

for (const m of SELECTED) {
  const p = path.join(engine, m.file);
  const original = fs.readFileSync(p, 'utf8');
  const hits = original.split(m.find).length - 1;
  if (hits !== 1) {
    rows.push(['ANCHOR', m.file, m.what, `the text to replace appears ${hits} times, not once`]);
    broken++;
    continue;
  }
  fs.writeFileSync(p, original.replace(m.find, m.to));
  const r = runSuite(m.suite);
  fs.writeFileSync(p, original);
  if (r.status === 0) {
    rows.push(['SURVIVED', m.file, m.what, `${m.suite} stayed green`]);
    survived++;
  } else {
    const first = (r.stdout.match(/^✖ (.+?) \(/m) || [, '(a test)'])[1];
    rows.push(['caught', m.file, m.what, `${m.suite}: ${first}`]);
  }
}

const w = (s, n) => String(s).padEnd(n).slice(0, n);
console.log('\nMutation testing — one deliberate break at a time, against a scratch copy of assets/\n');
console.log(w('verdict', 9) + w('file', 22) + w('what was broken', 52) + 'which test objected');
console.log('-'.repeat(140));
for (const [v, f, what, detail] of rows) console.log(w(v, 9) + w(f, 22) + w(what, 52) + detail);
console.log('-'.repeat(140));
console.log(`${rows.length} mutations, ${rows.length - survived - broken} caught, ${survived} survived, ${broken} anchors stale.\n`);
if (censusRed) console.log(`The census found ${holes.length} unmutated and ${staleEntries.length} stale (listed at the top): a hole in the harness, not in the suite.\n`);
if (survived || broken) {
  console.log('A mutation that SURVIVED is a hole in the suite: the engine did something wrong and');
  console.log('nothing said so. A stale ANCHOR means this file has drifted from the engine it edits.');
}
if (!KEEP) fs.rmSync(scratch, { recursive: true, force: true });
else console.log('scratch copy left at ' + scratch);
process.exitCode = (survived || broken || censusRed) ? EXIT_FOUND_A_HOLE : 0;
