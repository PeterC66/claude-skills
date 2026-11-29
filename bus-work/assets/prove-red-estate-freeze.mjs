#!/usr/bin/env node
/* Prove that while <buses>/estate-freeze.json exists the worklist raises no
 * per-map upkeep row, says so out loud, and touches nothing else; and that a
 * freeze file it cannot read freezes nothing (buses-data, the plan's Decision 2,
 * 2026-11-29; estate_freeze.mjs says why).
 *
 * From this folder (C:\Buses\claude-skills\bus-work\assets), with no
 * placeholders:
 *
 *   node prove-red-estate-freeze.mjs
 *
 * WHAT IS BEING FALSIFIED. END TO END through worklist.mjs: a fixture tree holding
 * one town, Alpha, with a manifest and no S4 (so the tree raises `nobuild-Alpha`),
 * and a fake portal on 127.0.0.1 whose own worklist raises `refresh-alpha` (frozen)
 * and `proposed-7` (not frozen). Each freeze case is paired with the run that has no
 * freeze file, because a filter that drops everything "passes" every frozen case.
 * A hold naming `refresh-alpha` must be told apart from a stale hold while frozen,
 * and must hold the row as before when not. Then frozenKindOf() against every kind,
 * the longer-prefix-first rule, and keys that only look alike.
 *
 * Then the MUTATION arm: a scratch copy of bus-work, make-bus-leaflet and
 * make-place-bus-leaflet assets, one deliberate break each, and the case that must
 * object to it. Nothing in the real tree is edited. No network beyond 127.0.0.1.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILLS = path.resolve(HERE, '..', '..');
let bad = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok  ${name}`);
  else { bad++; console.error(`  ✗   ${name}${extra ? ' — ' + extra : ''}`); }
};

// ---- the fixture: Alpha has a manifest and no build ----
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'estate-freeze-'));
const dir = path.join(root, 'Areas', 'Alpha');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ stages: {} }));
const FREEZE = path.join(root, 'estate-freeze.json');
const setFreeze = (text) => (text === null ? fs.rmSync(FREEZE, { force: true }) : fs.writeFileSync(FREEZE, text));
const GOOD = JSON.stringify({ since: '2026-11-29', decision: 'the plan, Decision 2' });
const HOLDS = path.join(root, 'loop', 'your-move');
fs.mkdirSync(HOLDS, { recursive: true });
const HOLD = path.join(HOLDS, 'some-hold.md');
const writeHold = () => fs.writeFileSync(HOLD, '# Alpha refresh waits on you\n\n**Raised by:** test, 2026-11-29.\n\n**Blocks:** `refresh-alpha`\n\n## What is needed from you\n\nDecide.\n');
const clearHold = () => fs.rmSync(HOLD, { force: true });

// ---- the fake portal: its own worklist raises one frozen row and one that is not ----
const portalItem = (key, type) => ({ key, rank: 5, type, title: key, why: 'test', who: '—', do: [] });
const server = http.createServer((req, res) => {
  const send = (o) => { res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify(o)); };
  if (req.url === '/api/admin/worklist') return send({ ok: true, worklist: { items: [portalItem('refresh-alpha', 'refresh'), portalItem('proposed-7', 'proposed')] } });
  if (req.url === '/api/maps') return send({ ok: true, maps: [] });
  if (req.url === '/api/public/maps') return send({ ok: true, maps: [] });
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

/** Run a worklist.mjs (the real one, or a mutant) against the fixture. */
async function worklist(tool) {
  const args = [tool, '--json', '--no-ci', '--url', BASE, '--token', 't', '--live', BASE, '--buses', root, '--portal', path.join(root, 'no-portal-here')];
  const { stdout } = await run('node', args, { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, BUS_SKILL_ASSETS: '', BUSMAPS_URL: '', BUSMAPS_TOKEN: '' } });
  const j = JSON.parse(stdout);
  const w = j.meta.warnings || [];
  const has = (k) => j.items.some((i) => i.key === k);
  return {
    refresh: has('refresh-alpha'), nobuild: has('nobuild-Alpha'), proposed: has('proposed-7'),
    heldRefresh: j.items.some((i) => i.key === 'refresh-alpha' && (i.onHold || []).length),
    frozenLine: w.find((x) => /^ESTATE FROZEN/.test(x)) || '',
    unread: w.some((x) => /estate-freeze\.json (does not parse|has no `since)/.test(x)),
    holdLines: w.filter((x) => x.includes('some-hold.md')),
    meta: j.meta.frozen,
  };
}
const unfrozen = (r) => r.refresh && r.nobuild && r.proposed && !r.frozenLine && r.meta === null;

const CASES = {
  async 'CONTROL: no freeze file: both per-map rows are raised and nothing is said'(tool) {
    setFreeze(null);
    const r = await worklist(tool);
    return unfrozen(r) && !r.unread ? null : JSON.stringify(r);
  },
  async 'frozen: neither per-map row is raised, proposed-7 stays, and both are counted by kind'(tool) {
    setFreeze(GOOD);
    try {
      const r = await worklist(tool);
      const n = r.meta && r.meta.notRaised ? r.meta.notRaised.map((x) => `${x.key}:${x.kind}`).sort().join(',') : '';
      return !r.refresh && !r.nobuild && r.proposed && /2 per-map rows not raised/.test(r.frozenLine)
        && /refresh ×1/.test(r.frozenLine) && /nobuild ×1/.test(r.frozenLine) && /2026-11-29/.test(r.frozenLine)
        && n === 'nobuild-Alpha:nobuild,refresh-alpha:refresh' ? null : JSON.stringify(r);
    } finally { setFreeze(null); }
  },
  async 'a freeze file that does not parse freezes nothing, and says so'(tool) {
    setFreeze('{ not json');
    try { const r = await worklist(tool); return unfrozen(r) && r.unread ? null : JSON.stringify(r); } finally { setFreeze(null); }
  },
  async 'a freeze file with no since date freezes nothing, and says so'(tool) {
    setFreeze(JSON.stringify({ decision: 'x' }));
    try { const r = await worklist(tool); return unfrozen(r) && r.unread ? null : JSON.stringify(r); } finally { setFreeze(null); }
  },
  async 'frozen: a hold naming refresh-alpha is told it went with the freeze, and only that'(tool) {
    setFreeze(GOOD); writeHold();
    try {
      const r = await worklist(tool);
      return !r.refresh && r.holdLines.length === 1 && /went with the freeze/.test(r.holdLines[0]) ? null : JSON.stringify(r);
    } finally { setFreeze(null); clearHold(); }
  },
  async 'CONTROL: not frozen: the same hold holds the row, and says nothing of a freeze'(tool) {
    setFreeze(null); writeHold();
    try {
      const r = await worklist(tool);
      return r.heldRefresh && !r.holdLines.some((x) => /freeze/.test(x)) ? null : JSON.stringify(r);
    } finally { clearHold(); }
  },
  async 'frozenKindOf: every kind, the longer prefix first, and keys that only look alike'(tool) {
    const mod = await import(pathToFileURL(path.join(path.dirname(tool), 'estate_freeze.mjs')).href + `?t=${Date.now()}`);
    const want = {
      'refresh-local-Ramsey': 'refresh-local', 'refresh-st-ives': 'refresh', 'engine-rebuild-High Wycombe Aldi': 'engine-rebuild',
      'undelivered-highwycombe-aldi': 'undelivered', 's6-stale-places': 's6-stale-places', 's6-stale': 's6-stale',
      's6-claims-owed': 's6-claims-owed', 'fresh-pull-Wisbech': 'fresh-pull', 'adopt-knobs-Soham': 'adopt-knobs',
      's1-unhoused-March': 's1-unhoused', 'landmark-owed-3': 'landmark-owed', 'landmark-unbuilt-3': 'landmark-unbuilt', 'nobuild-Alpha': 'nobuild',
      'proposed-7': null, 'draft-1': null, 'corr-asked-Ramsey': null, 'commitment-node-26-lts': null, 'loop-hold-x': null,
      's6-claims-uncovered': null, 's6-register-recheck': null, 'refreshments-due': null, 'engine-stale-pin': null,
    };
    const wrong = Object.entries(want).filter(([k, v]) => mod.frozenKindOf(k) !== v).map(([k, v]) => `${k}: got ${mod.frozenKindOf(k)}, want ${v}`);
    return wrong.length ? wrong.join('; ') : null;
  },
};

try {
  console.log('1. cases against the real worklist.mjs');
  for (const [name, fn] of Object.entries(CASES)) {
    let why; try { why = await fn(path.join(HERE, 'worklist.mjs')); } catch (e) { why = 'threw: ' + e.message.split('\n')[0]; }
    check(name, why === null, why || '');
  }

  console.log('2. mutants — each must turn its case red');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'estate-freeze-mutants-'));
  const copy = (rel) => fs.cpSync(path.join(SKILLS, rel), path.join(scratch, rel), { recursive: true, filter: (p) => !/node_modules/.test(p) });
  for (const rel of ['bus-work/assets', 'make-bus-leaflet/assets', 'make-place-bus-leaflet/assets']) copy(rel);
  const MUTANTS = [
    { what: 'worklist.mjs never applies the freeze', file: 'bus-work/assets/worklist.mjs',
      find: 'const frz = freezeBoard({ busesDir: BUSES, items, warnings });', repl: 'const frz = freezeBoard({ busesDir: null, items, warnings });', must: 'frozen: neither per-map row is raised, proposed-7 stays, and both are counted by kind' },
    { what: 'the freeze is applied without saying so', file: 'bus-work/assets/estate_freeze.mjs',
      find: 'if (w) warnings.push(w);', repl: '', must: 'frozen: neither per-map row is raised, proposed-7 stays, and both are counted by kind' },
    { what: 'a freeze file that does not parse freezes everything', file: 'bus-work/assets/estate_freeze.mjs',
      find: 'return { on: false, warning: `estate-freeze.json does not parse', repl: "return { on: true, since: '2026-11-29', warning: `estate-freeze.json does not parse", must: 'a freeze file that does not parse freezes nothing, and says so' },
    { what: 'worklist.mjs never sorts the holds', file: 'bus-work/assets/worklist.mjs',
      find: ' frz.sortHolds(heldRows);', repl: '', must: 'frozen: a hold naming refresh-alpha is told it went with the freeze, and only that' },
    { what: 'a hold naming a frozen row reads as a stale hold', file: 'bus-work/assets/estate_freeze.mjs',
      find: 'const frozen = heldRows.unmatched.filter((h) => frozenKindOf(h.key));', repl: 'const frozen = [];', must: 'frozen: a hold naming refresh-alpha is told it went with the freeze, and only that' },
    { what: 'the shorter prefix is tried first', file: 'bus-work/assets/estate_freeze.mjs',
      find: "'refresh-local', 'refresh',", repl: "'refresh', 'refresh-local',", must: 'frozenKindOf: every kind, the longer prefix first, and keys that only look alike' },
    { what: 'a prefix matches without its hyphen', file: 'bus-work/assets/estate_freeze.mjs',
      find: "key === k || String(key || '').startsWith(`${k}-`)", repl: "String(key || '').startsWith(k)", must: 'frozenKindOf: every kind, the longer prefix first, and keys that only look alike' },
  ];
  for (const m of MUTANTS) {
    const f = path.join(scratch, m.file);
    const orig = fs.readFileSync(f, 'utf8');
    if (orig.split(m.find).length !== 2) { check(`anchor for "${m.what}" appears exactly once`, false, m.file); continue; }
    fs.writeFileSync(f, orig.replace(m.find, m.repl));
    let why;
    try { why = await CASES[m.must](path.join(scratch, 'bus-work/assets/worklist.mjs')); } catch (e) { why = 'threw: ' + e.message.split('\n')[0]; }
    fs.writeFileSync(f, orig);
    check(`RED on "${m.what}" (${m.must})`, why !== null, 'the case still passed — the mutant SURVIVED');
  }
  fs.rmSync(scratch, { recursive: true, force: true });
} finally {
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(bad ? `\nprove-red-estate-freeze: ${bad} failure(s)` : '\nprove-red-estate-freeze: every case held and every mutant was caught');
process.exit(bad ? 1 : 0);
