/*
 * busmaps_build.mjs — the public catalogue build (PeterC66/busmaps, .github/workflows/build.yml)
 * has not run for more than four days, as a worklist row (buses-data plan stage C, C20, 12 December
 * 2026).
 *
 * WHY THIS EXISTS. GitHub's scheduler started build.yml 8h37m late on 4 December, not at all on 8
 * December and 17 hours late on 11 December, so since 12 December the run is started by a
 * Cloudflare cron on the report Worker (busmaps `worker/README.md`, "The build's clock") at 05:45
 * UTC on Tuesdays and Fridays, with GitHub's own cron at 07:41 as the backstop. Either clock can
 * stop without a word — the Worker's token expires or is revoked, GitHub drops a schedule or
 * disables the workflow after sixty quiet days — and a failed run is already chased by the CI-state
 * rows (ci_state.mjs), but a run that never STARTED fails nothing and so mails nobody. This row is
 * that missing signal: it reads the age of the newest run, whatever its outcome.
 *
 * WHAT IT READS. One `gh run list` for build.yml on busmaps' main, and the newest run whose event is
 * `schedule` or `workflow_dispatch` — the two ways the catalogue is built; a hand dispatch counts,
 * because it builds the catalogue just the same. It is dated from createdAt, which is when GitHub
 * accepted the run, not when it ended, so a long run in progress is not stale. More than four days
 * (the Friday-to-Tuesday gap) raises the row; it needs no checkout of busmaps, only `gh`.
 *
 * WHAT IT DOES NOT DO. It never starts a build and never reddens: a build that has not run is a
 * CHORE, rank 4, like the BODS scan that has not run (bods_scan.mjs). No gh, no network, no auth:
 * a warning, never a row and never a throw, the same as ci_state.mjs.
 *
 * PURE CORE, INJECTED EDGE: busmapsBuildItems() is a function of a state object and a clock, and
 * readBusmapsBuild() takes the runner as an argument, which is what lets prove-red-busmaps-build.mjs
 * falsify every verdict with no gh and no network.
 *
 * Zero dependencies (Node core only), matching worklist.mjs.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUSMAPS_SLUG = 'PeterC66/busmaps';
export const BUILD_WORKFLOW = 'build.yml';
export const MAX_AGE_DAYS = 4;
export const COUNTED_EVENTS = new Set(['schedule', 'workflow_dispatch']);

const sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * Read the facts. Returns one of:
 *   { status: 'unreadable', why }      — gh failed or answered something that is not a run list
 *   { status: 'none' }                 — no scheduled or dispatched run among the newest `limit`
 *   { status: 'ok', newest }           — newest is { createdAt, event, status, conclusion, url }
 */
export function readBusmapsBuild({ slug = BUSMAPS_SLUG, run = sh, limit = 30 } = {}) {
  const r = run('gh', ['run', 'list', '-R', slug, '--workflow', BUILD_WORKFLOW, '--branch', 'main',
    '--limit', String(limit), '--json', 'createdAt,event,status,conclusion,url']);
  if (!r || r.status !== 0) {
    const msg = ((r && r.stderr) || '').trim().split('\n')[0] || `exit ${r ? r.status : '?'}`;
    return { status: 'unreadable', why: msg };
  }
  let runs;
  try { runs = JSON.parse(r.stdout); } catch { return { status: 'unreadable', why: 'gh answered something that is not JSON' }; }
  if (!Array.isArray(runs)) return { status: 'unreadable', why: 'gh answered something that is not a list' };
  const counted = runs.filter((x) => x && COUNTED_EVENTS.has(x.event) && Number.isFinite(Date.parse(x.createdAt)));
  if (!counted.length) return { status: 'none' };
  counted.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return { status: 'ok', newest: counted[0] };
}

const DAY = 24 * 3600 * 1000;

/** The row, or nothing, plus the warnings the worklist should print. `now` is milliseconds. */
export function busmapsBuildItems(state, { now = Date.now(), maxAgeDays = MAX_AGE_DAYS, slug = BUSMAPS_SLUG } = {}) {
  const items = [];
  const warnings = [];
  if (!state) return { items, warnings };
  const actions = `https://github.com/${slug}/actions/workflows/${BUILD_WORKFLOW}`;
  const clears = [
    { kind: 'shell', cwd: '(any folder)', cmd: `gh workflow run ${BUILD_WORKFLOW} --repo ${slug} -f scope=scheduled`, note: 'starts the build now, building what a scheduled run builds; the row clears as soon as GitHub accepts it' },
    { kind: 'chat', what: `Then find out which clock stopped. The Worker's: Cloudflare dashboard, Workers & Pages, busmaps-report, Settings, Trigger events — a failed event at 05:45 UTC on a Tuesday or Friday usually means GITHUB_DISPATCH_TOKEN expired (busmaps worker/README.md, "The build's clock", steps 1 and 2). GitHub's: ${actions} — a banner saying the workflow is disabled means re-enable it there (busmaps RUNBOOK.md, "The schedule stopped").` },
  ];

  if (state.status === 'unreadable') {
    warnings.push(`busmaps-build: could not read ${slug}'s ${BUILD_WORKFLOW} runs (${state.why}) — not a verdict about the build.`);
    return { items, warnings };
  }
  if (state.status === 'none') {
    items.push({
      key: 'busmaps-build-stale',
      rank: 4,
      type: 'housekeeping',
      title: `The busmaps catalogue build has no scheduled or dispatched run among its recent runs on main`,
      why: `Neither the report Worker's Cloudflare cron (05:45 UTC, Tuesdays and Fridays) nor GitHub's backstop schedule (07:41) has a run on ${slug} main among the newest the list returns, so the catalogue is not being rebuilt and nothing else says so: a run that never starts fails nothing.`,
      who: '—',
      runbook: 'busmaps',
      ageDays: null,
      do: clears,
    });
    return { items, warnings };
  }
  if (state.status !== 'ok') {
    warnings.push(`busmaps-build: unknown state ${JSON.stringify(state.status)} — nothing raised.`);
    return { items, warnings };
  }

  const created = Date.parse(state.newest.createdAt);
  const ageMs = now - created;
  if (ageMs < 0) {
    warnings.push(`busmaps-build: the newest run is dated ${state.newest.createdAt}, which is in the future — a clock is wrong, and this row will not guess which.`);
    return { items, warnings };
  }
  if (ageMs <= maxAgeDays * DAY) return { items, warnings };

  const days = Math.floor(ageMs / DAY);
  const hours = Math.floor((ageMs % DAY) / 3600000);
  const when = state.newest.createdAt.slice(0, 16).replace('T', ' ');
  items.push({
    key: 'busmaps-build-stale',
    rank: 4,
    type: 'housekeeping',
    title: `The busmaps catalogue build has not run for ${days}d ${hours}h — newest ${state.newest.event} run created ${when} UTC`,
    why: `Runs are due on Tuesdays and Fridays, started at 05:45 UTC by the report Worker's Cloudflare cron with GitHub's 07:41 schedule as the backstop, so no gap should pass ${maxAgeDays} days. A run that never starts fails nothing and mails nobody, so this row is the only thing that says both clocks have stopped. The newest run was ${state.newest.status}${state.newest.conclusion ? ` (${state.newest.conclusion})` : ''}: ${state.newest.url || actions}.`,
    who: '—',
    runbook: 'busmaps',
    ageDays: days,
    do: clears,
  });
  return { items, warnings };
}

// Standalone: `node busmaps_build.mjs` prints what the worklist would say.
function main() {
  console.log(JSON.stringify(busmapsBuildItems(readBusmapsBuild()), null, 2));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
