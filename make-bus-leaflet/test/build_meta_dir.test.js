/*
 * build_meta_dir — build-meta.json is written into the build folder, not the shell's.
 *
 * gen_internal.js reads its inputs from and writes internal.svg into `DIR`, which is
 * LEAFLET_DIR when set and the working folder when not. Until 2026-12-18 its sidecar
 * build-meta.json went to BUILD_META_DIR when set and the WORKING FOLDER when not, so
 * a hand redraw run as `LEAFLET_DIR=<run folder> node gen_internal.js` drew the sheet
 * into the run folder and dropped the sidecar wherever the shell happened to be. On
 * 18 December 2026 the Ramsey proof for engine 1.2.11 left one untracked in the
 * engine's own assets/ folder and one in the root of buses-data that way.
 *
 * The three cases are the three ways the generator is run: by hand with LEAFLET_DIR
 * from another folder (the fault), by build_s4.js with BUILD_META_DIR set (which must
 * still win), and by the portal with only cwd set (which must not move).
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR } = require('./_engine.js');

const FIXTURE = path.join(__dirname, 'fixtures', 'anchor-badge');
const META = 'build-meta.json';

function runFolder(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-meta-' + tag + '-'));
  for (const f of fs.readdirSync(FIXTURE)) fs.copyFileSync(path.join(FIXTURE, f), path.join(dir, f));
  return dir;
}

function draw({ cwd, env }) {
  const base = { ...process.env, SKILL_ASSETS: ENGINE_DIR, OVERRIDES_FILE: '' };
  delete base.LEAFLET_DIR;
  delete base.BUILD_META_DIR;
  const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, 'gen_internal.js')],
    { cwd, env: { ...base, ...env }, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'gen_internal.js failed: ' + String(r.stderr).slice(-400));
}

test('LEAFLET_DIR set and run from another folder: the sidecar goes with the sheet', (t) => {
  const dir = runFolder('leaflet');
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'build-meta-shell-'));
  t.after(() => { for (const d of [dir, elsewhere]) fs.rmSync(d, { recursive: true, force: true }); });
  draw({ cwd: elsewhere, env: { LEAFLET_DIR: dir } });
  assert.ok(fs.existsSync(path.join(dir, 'internal.svg')), 'internal.svg was not drawn into LEAFLET_DIR');
  assert.ok(!fs.existsSync(path.join(elsewhere, META)),
    'build-meta.json was written into the working folder, not the build folder');
  assert.ok(fs.existsSync(path.join(dir, META)), 'build-meta.json is not in the build folder');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, META), 'utf8')).generator, 'gen_internal.js');
});

test('BUILD_META_DIR still wins over LEAFLET_DIR', (t) => {
  const dir = runFolder('explicit');
  const metaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-meta-target-'));
  t.after(() => { for (const d of [dir, metaDir]) fs.rmSync(d, { recursive: true, force: true }); });
  draw({ cwd: dir, env: { LEAFLET_DIR: dir, BUILD_META_DIR: metaDir } });
  assert.ok(fs.existsSync(path.join(metaDir, META)), 'build-meta.json is not in BUILD_META_DIR');
  assert.ok(!fs.existsSync(path.join(dir, META)), 'build-meta.json was also written into the build folder');
});

test('run in the build folder with neither variable set: the sidecar lands there (the portal path)', (t) => {
  const dir = runFolder('cwd');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  draw({ cwd: dir, env: {} });
  assert.ok(fs.existsSync(path.join(dir, META)), 'build-meta.json is not in the working build folder');
});
