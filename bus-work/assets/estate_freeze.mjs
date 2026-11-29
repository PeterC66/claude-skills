/*
 * THE ESTATE IS FROZEN (buses-data, the plan "Every English town, unattended",
 * Decision 2, Peter 2026-11-29): no rebuilds, no rollouts, no S6 runs and no
 * changes made for a correspondent, on any existing town or place map. Each map
 * stays live as it is until its unattended replacement is judged usable or it is
 * six months past its last hand check.
 *
 * So a worklist row whose ONLY remedy is a rebuild, a re-pull, an S6 run or a
 * delivery of an existing map is work nobody will do, and every engine fix would
 * add more of them. While `<buses>/estate-freeze.json` exists those rows are not
 * raised. The declaration is a FILE in buses-data rather than a date in this code,
 * so lifting the freeze is deleting it, and no tool here types a date.
 *
 * NEVER SILENTLY. Every row not raised is counted by kind in one warning and in
 * --json `meta.frozen`, because a list that hides rows without saying so is the
 * fault OA-205 named. A freeze file that does not parse, or has no `since` date,
 * freezes NOTHING and says so: the failure is a longer board, never a shorter one.
 *
 * WHAT IS NOT FROZEN. A portal `proposed-*` or `draft-*` row is a choice Peter
 * makes about something already built, not a rebuild; correspondence, commitments,
 * loop holds, CI and the engine pin are not per-map upkeep. Only the kinds below.
 *
 * prove-red-estate-freeze.mjs falsifies all of this end to end through worklist.mjs.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { groupUnmatched } from './loop_your_move.mjs';

/* Longer prefixes FIRST, so `refresh-local-X` counts as refresh-local and not
 * refresh, and `s6-stale-places` as itself and not s6-stale. */
export const FROZEN_KINDS = [
  'refresh-local', 'refresh', 'engine-rebuild', 'undelivered',
  's6-stale-places', 's6-stale', 's6-claims-owed',
  'fresh-pull', 'adopt-knobs', 's1-unhoused', 'landmark-owed', 'landmark-unbuilt', 'nobuild',
];

/** The frozen kind a row key belongs to, or null. */
export const frozenKindOf = (key) => FROZEN_KINDS.find((k) => key === k || String(key || '').startsWith(`${k}-`)) || null;

/** Read `<busesDir>/estate-freeze.json`. Absent is `{ on: false }`; unreadable is the same plus a warning. */
export function readFreeze(busesDir) {
  const file = busesDir ? path.join(busesDir, 'estate-freeze.json') : null;
  if (!file || !existsSync(file)) return { on: false };
  let j;
  try { j = JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    return { on: false, warning: `estate-freeze.json does not parse (${e.message}) — the estate is NOT treated as frozen, so every per-map row is raised.` };
  }
  if (!j || !/^\d{4}-\d{2}-\d{2}$/.test(j.since || '')) {
    return { on: false, warning: 'estate-freeze.json has no `since: YYYY-MM-DD` — the estate is NOT treated as frozen, so every per-map row is raised.' };
  }
  return { on: true, since: j.since, decision: j.decision || null };
}

/** Remove every frozen row from `items` IN PLACE; returns `[{ key, kind }]` for what it removed. */
export function applyFreeze(items, freeze) {
  const notRaised = [];
  if (!freeze || !freeze.on) return notRaised;
  for (let i = items.length - 1; i >= 0; i--) {
    const kind = frozenKindOf(items[i].key);
    if (!kind) continue;
    notRaised.unshift({ key: items[i].key, kind });
    items.splice(i, 1);
  }
  return notRaised;
}

/**
 * The whole of worklist.mjs's wiring, kept here because that file has a line ceiling
 * (make-bus-leaflet/tools/line-ratchet.js, the OA-001 rule). Called once every source
 * has run and BEFORE the holds are applied: it reads the file, drops the frozen rows
 * from `items`, and pushes its warnings. `sortHolds(heldRows)` is then called on what
 * applyHolds() returned, and takes a hold naming a frozen row out of `unmatched` with
 * a warning of its own, so it is not mistaken for a hold whose row genuinely cleared.
 * `meta` is what --json carries as `meta.frozen`.
 */
export function freezeBoard({ busesDir, items, warnings }) {
  const freeze = readFreeze(busesDir);
  if (freeze.warning) warnings.push(freeze.warning);
  const notRaised = applyFreeze(items, freeze);
  const w = freezeWarning(freeze, notRaised);
  if (w) warnings.push(w);
  return {
    meta: freeze.on ? { since: freeze.since, decision: freeze.decision, notRaised } : null,
    sortHolds(heldRows) {
      if (!freeze.on) return;
      const frozen = heldRows.unmatched.filter((h) => frozenKindOf(h.key));
      heldRows.unmatched = heldRows.unmatched.filter((h) => !frozen.includes(h));
      for (const g of groupUnmatched(frozen)) warnings.push(`loop/your-move/${g.file} names ${g.keys.map((k) => `\`${k}\``).join(', ')}, which the frozen estate no longer raises, so its question went with the freeze — /triage may retire it.`);
    },
  };
}

/** The one warning line that says the freeze is on and what it held back; null when it is off. */
export function freezeWarning(freeze, notRaised) {
  if (!freeze || !freeze.on) return null;
  const by = notRaised.reduce((a, r) => ({ ...a, [r.kind]: (a[r.kind] || 0) + 1 }), {});
  const list = Object.entries(by).map(([k, n]) => `${k} ×${n}`).join(', ') || 'none today';
  return `ESTATE FROZEN since ${freeze.since}${freeze.decision ? ` (${freeze.decision})` : ''}: ${notRaised.length} per-map row${notRaised.length === 1 ? '' : 's'} not raised — ${list}. Delete estate-freeze.json at the buses root to raise them again.`;
}
