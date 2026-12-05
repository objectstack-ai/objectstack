// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The timing constants of the approval service: the reminder cooldown, the SLA
// escalation job's name, interval and acting identity, and the cutoff that
// gates the escalation-enabled flip. A leaf module: it imports nothing from
// `../approval-service.ts`, which re-exports every name here.

/** Minimum time between submitter reminders on one request. */
export const REMIND_COOLDOWN_MS = 4 * 60 * 60 * 1000;

/** Named job under which the SLA escalation scan is registered (ADR-0042). */
export const ESCALATION_JOB_NAME = 'approvals-sla-escalation';
/** Default interval between SLA escalation scans. */
export const ESCALATION_SCAN_INTERVAL_MS = 5 * 60 * 1000;
/**
 * The SLA sweep's ACTING identity — what it names as `actorId` when it
 * auto-decides through `decide()` under {@link SYSTEM_CTX}, because the
 * system-context arm of `resolveActor` requires an explicit actor.
 *
 * ⛔ It is never RECORDED. Every actor column the sweep writes — the
 * `escalate` row, the auto-decision it then takes, `sys_notification.actor_id`
 * through `notify` — is a `sys_user` lookup, and under ADR-0118 D1 such a
 * column holds a user id or `null`, never a sentinel: a machine has no
 * `sys_user` id, so it records `null` ({@link recordedActor}). That the sweep
 * acted is the row's own kind (`escalate`, with the configured action in its
 * comment), and its auto-decision is the `approve` / `reject` the same
 * request records right after it. Rows stored before this rule carried this
 * string in `actor_id`; the boot-time `backfillActionSlots` nulls them.
 */
export const SLA_ACTOR_ID = 'system:sla';
/**
 * Read-side legacy window for the #12278 `escalation.enabled` default flip
 * (maintainer ruling 2026-08-27, Option C).
 *
 * Until the flip, `ApprovalEscalationSchema` declared `enabled` with
 * `.default(false)` while this sweep never read the key — and the
 * approval-node executor parses node config through that schema before
 * `openNodeRequest` snapshots it onto the request row. Every request opened
 * from a flow that OMITTED `enabled` therefore stores a MATERIALIZED
 * `enabled: false` in `node_config_json`, byte-identical to an authored
 * `false`, and every such stored row is escalating today (measured basis on
 * the ruling: the console inspector cannot author a `timeoutHours` without
 * toggling the switch on, so no stored `false + timeoutHours` row carries an
 * enforceable off-intent that today's runtime honours).
 *
 * The sweep's `enabled === false ⇒ skip` gate below therefore applies only to
 * snapshots created at/after this cutoff (written by post-flip code, where
 * `false` survives the parse only when an author wrote it). Older snapshots
 * keep today's behaviour — they escalate — and the window retires itself as
 * those pending requests drain; no tenant row is ever rewritten.
 *
 * Known, deliberate bound (recorded on #12278): an install that upgrades LONG
 * after this date has pending requests created between the cutoff and its
 * upgrade whose materialized `false` post-dates the cutoff; those honour the
 * declared off. The alternative (a per-install marker or a stored-data
 * normalization) buys that edge back at the price of new machinery or tenant
 * writes — both rejected as the more expensive option under the ruling's
 * "pick the cheaper transition" instruction.
 */
export const ESCALATION_ENABLED_FLIP_CUTOFF_MS = Date.parse('2026-08-28T00:00:00Z');
