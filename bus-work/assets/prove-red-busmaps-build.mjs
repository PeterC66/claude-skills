#!/usr/bin/env node
/* Prove the busmaps-build row can appear AND stay quiet (buses-data plan C20, 12 December 2026).
 *
 * From this folder (C:\Buses\claude-skills\bus-work\assets); there are no placeholders:
 *
 *   node prove-red-busmaps-build.mjs
 *
 * Each case is a pair, as in prove-red-deploy-pending.mjs: a row that never fires is the failure
 * this source exists to prevent, because a catalogue build that never starts mails nobody; a row
 * that fires on a healthy week is muted inside a fortnight, and every row beside it with it.
 *
 * No gh and no network: readBusmapsBuild() takes the runner as an argument, and the clock is
 * injected, so the four-day boundary is exact. Exit 0 every check passed, 1 otherwise.
 */
import { readBusmapsBuild, busmapsBuildItems, MAX_AGE_DAYS } from './busmaps_build.mjs';

let bad = 0, ran = 0;
const check = (label, ok, detail) => { ran++; if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${ok || detail == null ? '' : ' -- ' + detail}`); };

const DAY = 24 * 3600 * 1000;
const NOW = Date.parse('2026-12-15T12:00:00Z');   // a Tuesday, after that morning's 05:45 slot
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const runOf = (ago, event = 'schedule', extra = {}) => ({ createdAt: iso(NOW - ago), event, status: 'completed', conclusion: 'success', url: 'https://github.com/PeterC66/busmaps/actions/runs/1', ...extra });

/* A gh stub that records what it was asked and answers a fixed list. */
function ghStub(runs, { status = 0, stdout = null, stderr = '' } = {}) {
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, ...args].join(' ')); return { status, stdout: stdout ?? JSON.stringify(runs), stderr }; };
  return { run, calls };
}
const verdict = (runs, opts = {}) => busmapsBuildItems(readBusmapsBuild({ run: ghStub(runs).run }), { now: NOW, ...opts });

console.log('\n1. It asks gh for build.yml on busmaps main, nothing wider');
{
  const g = ghStub([]);
  readBusmapsBuild({ run: g.run });
  const c = g.calls[0] || '';
  check('one call', g.calls.length === 1, g.calls.join(' | '));
  check('repo, workflow and branch named', /-R PeterC66\/busmaps/.test(c) && /--workflow build\.yml/.test(c) && /--branch main/.test(c), c);
  check('createdAt and event asked for', /--json \S*createdAt/.test(c) && /--json \S*event/.test(c), c);
}

console.log('\n2. A healthy week stays quiet: the newest run is a day old');
{
  const r = verdict([runOf(1 * DAY, 'workflow_dispatch'), runOf(4 * DAY + 3 * 3600000)]);
  check('no row, no warning', r.items.length === 0 && r.warnings.length === 0, JSON.stringify(r));
}

console.log('\n3. THE ROW: the newest scheduled or dispatched run is more than four days old');
{
  const r = verdict([runOf(6 * DAY + 2 * 3600000), runOf(9 * DAY)]);
  const row = r.items[0] || {};
  check('exactly one row, key busmaps-build-stale', r.items.length === 1 && row.key === 'busmaps-build-stale', JSON.stringify(r.items.map((i) => i.key)));
  check('rank 4, a chore and not a red', row.rank === 4 && row.type === 'housekeeping', `${row.rank} ${row.type}`);
  check('dated from the NEWEST run (6d 2h, not 9d)', /6d 2h/.test(row.title || ''), row.title);
  check('ageDays is 6', row.ageDays === 6, String(row.ageDays));
  check('the first step starts the build as a schedule would', /gh workflow run build\.yml --repo PeterC66\/busmaps -f scope=scheduled/.test((row.do || [{}])[0].cmd || ''), JSON.stringify(row.do));
  check('and the next names both clocks', /Trigger events/.test((row.do || [{}, {}])[1].what || '') && /disabled/.test((row.do || [{}, {}])[1].what || ''), (row.do || [])[1]?.what);
}

console.log(`\n4. The boundary: exactly ${MAX_AGE_DAYS} days is quiet, a second past it is not`);
{
  check('exactly four days: quiet', verdict([runOf(MAX_AGE_DAYS * DAY)]).items.length === 0);
  check('four days and a second: the row', verdict([runOf(MAX_AGE_DAYS * DAY + 1000)]).items.length === 1);
}

console.log('\n5. Only schedule and workflow_dispatch count; the newest is found whatever the list order');
{
  const pushOnly = verdict([runOf(1 * DAY, 'push'), runOf(1 * DAY, 'pull_request'), runOf(5 * DAY, 'schedule')]);
  check('a recent push or pull_request run does not hide a stale build', pushOnly.items.length === 1, JSON.stringify(pushOnly.items.map((i) => i.title)));
  const shuffled = verdict([runOf(8 * DAY), runOf(2 * DAY, 'workflow_dispatch'), runOf(5 * DAY)]);
  check('the newest is chosen by createdAt, not by position', shuffled.items.length === 0, JSON.stringify(shuffled.items.map((i) => i.title)));
}

console.log('\n6. A run in progress or a failed run still counts as the build having STARTED');
{
  check('in progress a day ago: quiet', verdict([runOf(1 * DAY, 'schedule', { status: 'in_progress', conclusion: '' })]).items.length === 0);
  check('failed a day ago: quiet (the CI rows own failures)', verdict([runOf(1 * DAY, 'schedule', { conclusion: 'failure' })]).items.length === 0);
}

console.log('\n7. No run at all is a row, never silence');
{
  const r = verdict([runOf(1 * DAY, 'push')]);
  check('one row, ageDays null', r.items.length === 1 && r.items[0].ageDays === null, JSON.stringify(r.items));
}

console.log('\n8. A blind reading is a warning, never a row and never a throw');
{
  const failed = busmapsBuildItems(readBusmapsBuild({ run: ghStub([], { status: 1, stderr: 'gh: not logged in\nmore' }).run }), { now: NOW });
  check('gh failed: no row', failed.items.length === 0, JSON.stringify(failed.items));
  check('gh failed: a warning quoting it', failed.warnings.length === 1 && /not logged in/.test(failed.warnings[0]), JSON.stringify(failed.warnings));
  const junk = busmapsBuildItems(readBusmapsBuild({ run: ghStub([], { stdout: '<html>' }).run }), { now: NOW });
  check('junk: no row, one warning', junk.items.length === 0 && junk.warnings.length === 1, JSON.stringify(junk));
  const future = verdict([runOf(-2 * DAY)]);
  check('a run dated in the future: a warning, no row', future.items.length === 0 && /future/.test(future.warnings[0] || ''), JSON.stringify(future));
}

console.log('\n9. Replayed on the real history: Friday 4 December fired, Tuesday 8 December did not');
{
  // Scheduled runs only, as GitHub created them: 2 Dec (dispatch), 4 Dec 14:54 (schedule, 8h37m late).
  const real = [
    { createdAt: '2026-12-04T14:54:26Z', event: 'schedule', status: 'completed', conclusion: 'success' },
    { createdAt: '2026-12-02T23:32:11Z', event: 'workflow_dispatch', status: 'completed', conclusion: 'success' },
  ];
  const at = (s) => busmapsBuildItems(readBusmapsBuild({ run: ghStub(real).run }), { now: Date.parse(s) });
  check('Tuesday 8 December 12:00: quiet (3d 21h)', at('2026-12-08T12:00:00Z').items.length === 0);
  check('Wednesday 9 December 12:00: the row (4d 21h)', at('2026-12-09T12:00:00Z').items.length === 1);
}

console.log(`\n${ran - bad}/${ran} checks passed${bad ? `, ${bad} FAILED` : ''}.`);
process.exit(bad ? 1 : 0);
