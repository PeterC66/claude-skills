#!/usr/bin/env node
'use strict';
/*
 * spread_choice.js - draw a town's external sheet with and without design.spokeSpread
 * and say which is better (engine release 3, buses-data plan item 19).
 *
 * WHY. spokeSpread fans the spokes round the hub so close bearings stop sharing a
 * corridor. It is a per-composition judgement, which is why it was never made a
 * default: on 17 December 2026, drawn both ways on 45 sample sheets, 16 improved and
 * 8 got worse, and the spread clears the spoke under the Operators panel that refused
 * Hetton-le-Hole. An unattended build has nobody to judge, so it draws both and keeps
 * the better.
 *
 * "BETTER" COUNTS WHAT LIES UNDER THE PANELS. In August 2026 the spread buried 62
 * pieces of artwork under the legend while every other number improved
 * (references/gotchas.md), so the comparison is, in this order, and the spread wins
 * only when it is strictly better:
 *   1. the external sheet's silent faults (silent_faults.js spoke-under-panel and
 *      empty-external: a box or badge under a panel refuses the town);
 *   2. what the sheet refused to draw (build_log.js BLOCKING), which stops the build;
 *   3. quality_metrics.js `hard`, which includes symbolsUnderLegend;
 *   4. a "How to use this map" panel left off for want of room, which stops nothing;
 *   5. quality_metrics.js `soft`.
 * A tie keeps the sheet unspread, the drawing every town had before this release.
 *
 * HOW. Each drawing is made in its own scratch folder holding the S2 run's files and
 * the drafted routes.json, by build_s4.js's buildSheets() for the external sheet only,
 * so the trial is the generator the build will run. Nothing in the town is written:
 * the caller (draft_town.py) records the choice as design.spokeSpread in routes.json,
 * so a rebuild draws the same sheet without choosing again.
 *
 * Usage, from any folder; both paths are real files or folders, not placeholders:
 *   node spread_choice.js --s2 "<S2 run folder>" --routes "<drafted routes.json>" [--json]
 * Prints the verdict; --json prints { choice: "spread" | "plain", plain, spread }.
 * Exit 0 with a choice; 1 when neither drawing could be made or measured.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const SILENT = ['spoke-under-panel', 'empty-external'];

function draw(s2, rj, spread) {
  const { buildSheets } = require('./build_s4.js');
  const { analyse } = require('./quality_metrics.js');
  const { checkBuild } = require('./silent_faults.js');
  const { generatedDate } = require('./sheet_stamps.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spread-' + (spread ? 'on-' : 'off-')));
  try {
    for (const f of fs.readdirSync(s2)) {
      const p = path.join(s2, f);
      if (fs.statSync(p).isFile()) fs.copyFileSync(p, path.join(dir, f));
    }
    const routesJson = JSON.parse(JSON.stringify(rj));
    routesJson.design = Object.assign({}, routesJson.design || {});
    if (spread) routesJson.design.spokeSpread = true; else delete routesJson.design.spokeSpread;
    // S3 is not stamped yet: `stage.js stamps` writes publicSheet.generated into S4, and
    // page.js refuses a public sheet without it. Supply today's, in stamps' own words.
    if (routesJson.publicSheet && !routesJson.publicSheet.generated) {
      routesJson.publicSheet = Object.assign({}, routesJson.publicSheet,
        { generated: generatedDate('v0_' + new Date().toISOString().slice(0, 10)) });
    }
    fs.writeFileSync(path.join(dir, 'routes.json'), JSON.stringify(routesJson, null, 2));
    let r;
    try { r = buildSheets({ dir, level: 'area', routesJson, sheets: ['external'], buildMeta: false, write: false }); }
    catch (e) { return { drawn: false, why: e.message }; }
    const svg = path.join(dir, 'external.svg');
    if (!r.ok || !fs.existsSync(svg)) return { drawn: false, why: r.failure ? String(r.failure.stderr).split('\n')[0] : 'no external.svg' };
    const q = analyse(svg);
    const m = q.metrics || q;
    const sf = checkBuild(dir);
    const silent = sf.checks.filter(c => SILENT.includes(c.id) && c.verdict === 'fail').map(c => c.id);
    const blocked = r.blockers.filter(w => w.source === 'external').length;
    const noHelp = r.warnings.some(w => w.code === 'howToUse' && /was left off/.test(w.text)) ? 1 : 0;
    return { drawn: true, silent, blocked, hard: m.hard, noHelp, soft: m.soft, symbolsUnderLegend: m.symbolsUnderLegend || 0 };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// -1 when a is better than b, 1 when worse, 0 when they tie.
function compare(a, b) {
  if (a.drawn !== b.drawn) return a.drawn ? -1 : 1;
  for (const k of ['silent', 'blocked', 'hard', 'noHelp', 'soft']) {
    const x = k === 'silent' ? a.silent.length : a[k] || 0, y = k === 'silent' ? b.silent.length : b[k] || 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function choose(s2, rj) {
  const plain = draw(s2, rj, false), spread = draw(s2, rj, true);
  if (!plain.drawn && !spread.drawn) return { choice: null, plain, spread };
  return { choice: compare(spread, plain) < 0 ? 'spread' : 'plain', plain, spread };
}

function main() {
  const { parseArgs } = require('./cli.js');
  const a = parseArgs(process.argv.slice(2));
  if (typeof a.s2 !== 'string' || typeof a.routes !== 'string') {
    console.error('usage: node spread_choice.js --s2 "<S2 run folder>" --routes "<routes.json>" [--json]');
    process.exit(1);
  }
  const rj = JSON.parse(fs.readFileSync(path.resolve(a.routes), 'utf8'));
  const v = choose(path.resolve(a.s2), rj);
  if (a.json) console.log(JSON.stringify(v));
  else {
    const say = (n, d) => n + ': ' + (d.drawn ? `silent ${d.silent.length ? d.silent.join(',') : 0}, hard ${d.hard}, soft ${d.soft} (under the legend ${d.symbolsUnderLegend})` : 'not drawn - ' + d.why);
    console.log(say('plain ', v.plain));
    console.log(say('spread', v.spread));
    console.log('choice: ' + (v.choice || 'neither could be drawn'));
  }
  process.exit(v.choice ? 0 : 1);
}

if (require.main === module) main();
module.exports = { choose, compare, draw, SILENT };
