// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * label-write.land-approval — `--land`'s Tier H approval gate: a Tier H pull request is never readied-and-armed by a
 * seat before an authorized approval is on record (`.claude/skills/pm-dispatch/SKILL.md`, the red line on governed
 * surfaces, and `AGENTS.md` Prime Directive 14).
 *
 * ## Why the door asks
 *
 * `--land` sends `pr_ready`, then `automerge_enable`. On a draft, auto-merge stores nothing, and a Tier H pull used to
 * wait as a draft, so a `--land` sent too early armed nothing. Where the two suites are carried (`handoff-suites.mjs`,
 * `HANDOFF_SUITES_REPOS`) a Tier H pull now waits READY for its approval (ready is what makes `Test Core` and
 * `Test UI` run, and a person is handed only a pull on which both are green), and on a
 * ready pull `automerge_enable` IS stored: the pull would enter the merge queue the moment its required checks turn
 * green. The queue guard still refuses that entry (`check-governed-queue-guard.mjs`, the `merge_group` leg: no
 * authorized approval, no standing authorized enqueue ⇒ red), so nothing lands, but the entry is ejected and every
 * entry behind it is rebuilt. This gate refuses the stroke before anything is sent, in every repository: a pull that
 * waits as a draft elsewhere is refused the same way, since the stroke would ready and arm it.
 *
 * ## What it reads
 *
 *   tier      the spawned reading `--handoff` asks (`check-governed-merges.mjs --pr OWNER/NAME#N --json`), handed in
 *             as `tierReading`. Only `governed: true` with `tier: 'H'` is judged. Not governed, and Tier S, are not
 *             this gate's: `{ judged: false }`, no further read. ⛔ The size limb and a declared narrowing are not
 *             read here either — the queue guard is their fence, as before.
 *   approval  the pull's submitted reviews, every page (`readReviews`), through the queue guard's own
 *             `authorizedApprovalVerdict` (`approvalVerdict`): a latest-decisive APPROVED by an account in
 *             `GOVERNED_APPROVERS`, on any commit. Only when that does not read `approved`, the pull's timeline
 *             (`readTimeline`) through the guard's `standingEnqueueFromTimeline` (`standingVerdict`): an earlier
 *             enqueue by such an account that no later review of theirs voids. Either one is the record the queue
 *             guard itself admits the entry on. ⛔ Never re-spelled here: both verdicts are handed in.
 *
 * FAIL CLOSED: a tier reading with no verdict object, a `governed` that is not a boolean, a governed reading whose
 * tier is neither H nor S, and a review or timeline read that did not answer are `unread: true` — PREREQUISITE (exit
 * 3 at the door), never a pass. A Tier H pull with neither record is a judged refusal (exit 2). ⛔ Zero writes either
 * way.
 *
 * ⛔ No imports, no network, no I/O of its own: every reader is handed in, so `label-write.mjs --self-test` drives the
 * whole gate against its fake board.
 */

/** Where the rule this gate holds is written. */
export const LAND_APPROVAL_RULE_PATH = '.claude/skills/pm-dispatch/SKILL.md';

/**
 * Is this tier reading one the gate judges? Pure. `{ state: 'H' | 'other' | 'unread', why, matched }` — `matched` the
 * tool's post-split slice on Tier H.
 */
export function landTierState(reading, { tierH = 'H', tierS = 'S' } = {}) {
  const v = reading?.json;
  if (!v || typeof v !== 'object') return { state: 'unread', why: `the tier reading gave no verdict object (${reading?.detail || 'no answer'})`, matched: [] };
  if (typeof v.governed !== 'boolean') return { state: 'unread', why: 'the tier reading carries no boolean `governed`', matched: [] };
  if (v.governed === false) return { state: 'other', why: 'not governed', matched: [] };
  const matched = Array.isArray(v.matched) ? v.matched : [];
  if (v.tier === tierH) return { state: 'H', why: `Tier H (${matched.map((s) => `\`${s?.glob}\`×${s?.files?.length ?? 0}`).join(', ') || 'no slice named'})`, matched };
  if (v.tier === tierS) return { state: 'other', why: 'Tier S', matched };
  return { state: 'unread', why: `the tier reading is governed with tier ${JSON.stringify(v.tier ?? null)}, which is neither H nor S`, matched };
}

/**
 * The gate (header). Every reader is handed in:
 *   tierReading({ repo, issue })  → `{ exit, json, detail }`, as `readGovernedTier` answers
 *   readReviews()                 → `{ rows }` or `{ unread }`
 *   readTimeline()                → `{ rows }` or `{ unread }`
 *   approvalVerdict(rows, head)   → the queue guard's `authorizedApprovalVerdict`
 *   standingVerdict(events)       → the queue guard's `standingEnqueueFromTimeline`
 *
 * @returns {Promise<{ judged: false, tier: string } | { judged: true, ok: boolean, tier: string, basis?: 'approval'|'standing', by?: string[], why?: string, clear?: string, unread?: true }>}
 */
export async function landApprovalGate({ repo, issue, headSha = null, tierReading, readReviews, readTimeline, approvalVerdict, standingVerdict, tiers = undefined }) {
  const tier = landTierState(await tierReading({ repo, issue }), tiers);
  if (tier.state === 'unread') {
    return { judged: true, ok: false, unread: true, tier: tier.why, why: `${tier.why} — whether ${repo}#${issue} is Tier H is NOT MEASURED`, clear: 'land again once the tier reading answers' };
  }
  if (tier.state !== 'H') return { judged: false, tier: tier.why };
  const reviews = await readReviews();
  if (reviews?.unread || !Array.isArray(reviews?.rows)) {
    return { judged: true, ok: false, unread: true, tier: tier.why, why: `${reviews?.unread ?? 'the pull\'s reviews did not read'} — whether an authorized approval is on record is NOT MEASURED`, clear: 'land again once the reviews read' };
  }
  const approval = approvalVerdict(reviews.rows, headSha);
  if (approval?.state === 'approved') return { judged: true, ok: true, tier: tier.why, basis: 'approval', by: [...(approval.approvers ?? [])] };
  const timeline = await readTimeline();
  if (timeline?.unread || !Array.isArray(timeline?.rows)) {
    return { judged: true, ok: false, unread: true, tier: tier.why, why: `${timeline?.unread ?? 'the pull\'s timeline did not read'} — whether an authorized enqueue stands is NOT MEASURED`, clear: 'land again once the timeline reads' };
  }
  const standing = standingVerdict(timeline.rows);
  if (standing?.state === 'stands') return { judged: true, ok: true, tier: tier.why, basis: 'standing', by: [standing.login] };
  const others = approval?.unauthorizedApprovers?.length ? `; approved only by ${approval.unauthorizedApprovers.map((l) => `\`${l}\``).join(', ')}, outside GOVERNED_APPROVERS` : '';
  return {
    judged: true,
    ok: false,
    tier: tier.why,
    why: `no authorized approval is on record (${approval?.reviewsRead ?? reviews.rows.length} review(s) read${others}) and no authorized enqueue stands (${standing?.reason ?? 'none read'})`,
    clear: 'hand it over with `label-write.mjs --handoff` (in a repository that carries `Test Core` and `Test UI`, once both are green on its head) and land it after the authorized approval',
  };
}

/** The refusal line a failed gate prints: the tier, why, and what clears it. Pure. */
export function landApprovalRefusal(gate) {
  return `--land REFUSED by the Tier H approval gate (${LAND_APPROVAL_RULE_PATH}, the red line on governed surfaces) — tier: ${gate.tier} · why: ${gate.why} · a Tier H pull is never queued or armed before its authorized approval · to clear: ${gate.clear}.`;
}
