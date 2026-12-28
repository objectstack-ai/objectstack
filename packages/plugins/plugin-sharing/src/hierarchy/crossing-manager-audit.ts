// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Read-only audit: which `sys_user.manager_id` links cross an organization
 * boundary RIGHT NOW, and what each consumer of that column quietly does about
 * it.
 *
 * ## Why a report and not a repair
 *
 * The rule has two enforcing halves — a write-side gate (`manager-chain-org-gate.ts`)
 * that refuses a crossing `manager_id` at authoring time, and a read-side screen
 * (`resolver.ts`'s `screenToTenant`) that stops such a row from widening an
 * `own_and_reports` owner set. A write-side constraint structurally cannot
 * retract data that already exists, so a deployment that held a crossing row
 * before the gate landed still holds it. Each reader of the column screens such a
 * row out in silence; nothing tells an operator the row is there.
 *
 * This module makes the residual VISIBLE and does nothing else. Clearing a
 * `manager_id` deletes a real reporting line — destructive to org-chart
 * data, and a bigger act than refusing to walk it. That needs a declared policy,
 * not a default, so this audit never writes.
 *
 * ## Why a count would not have been the deliverable
 *
 * Two consumers of `sys_user.manager_id` leave the crossing manager out, and
 * neither says so to the person who misses something:
 *
 *  - **`own_and_reports` (hierarchy scope).** The resolver drops the report from
 *    the manager's owner set. The reporting line still renders in the org chart,
 *    so from the admin's chair the platform looks broken rather than protective.
 *  - **Approval `manager` routing.** `plugin-approvals` screens the manager to
 *    the request's organization (`ApproverHolders.lookupManager`), so the step
 *    opens no slot for them; a step with nobody else follows its
 *    `onEmptyApprovers`.
 *
 * An audit that could only say "3 rows" would reproduce the illegibility it
 * exists to end, so every finding names both consumers and what each one does.
 *
 * ## What it can and cannot prove — the boundary is the predicate's, not ours
 *
 * The verdict is `org-membership.ts`'s single {@link provablyDisjointOrgs}
 * predicate, the same one both enforcing halves refuse on. It requires
 * POSITIVE evidence on both sides: a report and a manager who each hold at least
 * one `sys_member` row, sharing no organization. Consequences worth stating
 * because they decide how a clean report should be read:
 *
 *  - A link made crossing LATER — the report's `sys_member` row removed without
 *    ever touching `sys_user` — IS caught, because the audit judges current
 *    state and holds no history. But only when the removal leaves the report
 *    with some OTHER membership: strip a user's last membership row and the
 *    audit falls silent, exactly as the write gate and the read screen do,
 *    because an empty membership set is absence of evidence and never proves
 *    anyone is elsewhere.
 *  - A deployment in single-org mode carries null `organization_id` on its
 *    membership rows, so it has no organization dimension and can produce no
 *    findings by construction.
 *
 * That is deliberately the same boundary the enforcing halves draw. An audit
 * that reported MORE than the gate refuses would hand operators a worklist of
 * rows the platform considers fine.
 *
 * ## Why the scan carries no `where` predicate
 *
 * The obvious query is "every `sys_user` with a non-null `manager_id`". It is
 * not used: null handling is the one place drivers in this platform have been
 * measured to disagree (Turso's remote transport emitted `col = NULL`, which is
 * never true in SQL, where local Knex emitted `IS NULL`). A mistranslated
 * null-predicate here returns ZERO ROWS, and zero rows from this module reads as
 * "your deployment is clean" — a false all-clear is the worst failure available
 * to an audit. So the scan filters in memory, where the semantics are ours, and
 * reports {@link CrossingManagerAuditResult.truncated} whenever the read cap was
 * reached so a partial scan can never be mistaken for a clean one. The
 * memberships are read to the end, and a read of them that fails throws.
 */

import type { ResolverEngine } from './resolver.js';
import { orgMembershipsOf, provablyDisjointOrgs } from './org-membership.js';
import { MANAGER_CHAIN_OBJECT, MANAGER_CHAIN_FIELD } from './manager-chain-org-gate.js';

/** Read cap for the identity scan — same order as the resolver's own walks. */
export const CROSSING_MANAGER_AUDIT_LIMIT = 10000;

const SYSTEM_CTX = { isSystem: true } as const;

/** The consumers of `sys_user.manager_id` this audit attributes findings to. */
export type CrossingManagerConsumer = 'own_and_reports' | 'approval_manager';

/**
 * What one crossing link does to one consumer.
 */
export interface CrossingManagerConsumerImpact {
  consumer: CrossingManagerConsumer;
  /** Which user bears the consequence — the report or the manager. */
  affectedUserId: string;
  /** One operator-legible sentence: what the platform quietly does here. */
  effect: string;
}

/** One `sys_user` row whose `manager_id` provably crosses an organization. */
export interface CrossingManagerFinding {
  /** The report — the `sys_user` row carrying the crossing `manager_id`. */
  userId: string;
  /** The manager the crossing link points at. */
  managerId: string;
  /** Sorted organizations `sys_member` proves the report belongs to. */
  userOrganizationIds: string[];
  /** Sorted organizations `sys_member` proves the manager belongs to. */
  managerOrganizationIds: string[];
  /** Per-consumer attribution — never just a count. */
  consumers: CrossingManagerConsumerImpact[];
}

export interface CrossingManagerAuditResult {
  findings: CrossingManagerFinding[];
  /** `sys_user` rows examined. */
  scanned: number;
  /** Of those, how many carried a `manager_id` at all. */
  withManager: number;
  /**
   * Did the scan hit {@link CROSSING_MANAGER_AUDIT_LIMIT}? When true an empty
   * `findings` means "none in the rows we read", NOT "none in the deployment".
   */
  truncated: boolean;
  /**
   * Could `sys_user` be read at all? False on a deployment where the read threw
   * — again, an empty `findings` then proves nothing.
   */
  available: boolean;
}

export interface CrossingManagerAuditOptions {
  /** Override the identity-scan read cap (tests; small deployments). */
  limit?: number;
}

/**
 * Enumerate the `sys_user` rows whose `manager_id` provably crosses an
 * organization boundary. Reads only and writes nothing; throws when the
 * memberships cannot be read.
 *
 * Reads under a system context for the same reason `orgMembershipsOf` does: this
 * is an integrity question ABOUT the data, not a read performed AS anybody, and
 * routing it through row-level security would make the answer depend on who
 * happened to boot the process.
 */
export async function auditCrossingManagerLinks(
  engine: ResolverEngine,
  options?: CrossingManagerAuditOptions,
): Promise<CrossingManagerAuditResult> {
  const limit = options?.limit ?? CROSSING_MANAGER_AUDIT_LIMIT;
  let rows: unknown[];
  try {
    const found = await engine.find(MANAGER_CHAIN_OBJECT, {
      fields: ['id', MANAGER_CHAIN_FIELD],
      limit,
      context: SYSTEM_CTX,
    });
    rows = Array.isArray(found) ? found : [];
  } catch {
    // No identity table reachable (or no engine seam for it). Absence of a read
    // is not evidence of a clean deployment, and `available: false` is how the
    // report says so instead of printing an all-clear.
    return { findings: [], scanned: 0, withManager: 0, truncated: false, available: false };
  }

  const links: Array<{ userId: string; managerId: string }> = [];
  for (const row of rows) {
    const userId = str((row as { id?: unknown })?.id);
    const managerId = str((row as Record<string, unknown>)?.[MANAGER_CHAIN_FIELD]);
    // Self-reference is a different defect (the write gate declines to judge it
    // too), and it can never be crossing: one user's memberships intersect
    // themselves whenever they are non-empty.
    if (!userId || !managerId || userId === managerId) continue;
    links.push({ userId, managerId });
  }

  const result: CrossingManagerAuditResult = {
    findings: [],
    scanned: rows.length,
    withManager: links.length,
    truncated: rows.length >= limit,
    available: true,
  };
  if (links.length === 0) return result;

  const memberships = await orgMembershipsOf(
    engine,
    links.flatMap((l) => [l.userId, l.managerId]),
  );
  const none: ReadonlySet<string> = new Set<string>();
  for (const { userId, managerId } of links) {
    const userOrgs = memberships.get(userId) ?? none;
    const managerOrgs = memberships.get(managerId) ?? none;
    if (!provablyDisjointOrgs(userOrgs, managerOrgs)) continue;
    result.findings.push({
      userId,
      managerId,
      userOrganizationIds: [...userOrgs].sort(),
      managerOrganizationIds: [...managerOrgs].sort(),
      consumers: consumerImpacts(userId, managerId),
    });
  }
  return result;
}

/**
 * The per-row consumer attribution.
 *
 * Both consumers read the same column, so both are affected by every crossing
 * row — but the consequence lands on DIFFERENT people, which is the fact a row
 * count destroys. The ids are woven in per finding so an operator can act on one
 * line without re-deriving who is who.
 */
function consumerImpacts(userId: string, managerId: string): CrossingManagerConsumerImpact[] {
  return [
    {
      consumer: 'own_and_reports',
      affectedUserId: managerId,
      effect:
        `hierarchy scope 'own_and_reports' is SCREENED for this link: the reporting line ` +
        `still renders in the org chart, but ${userId} is dropped from ${managerId}'s owner set, so ` +
        `records owned by ${userId} stay invisible to ${managerId}. Nothing is refused — it reads as ` +
        `"hierarchy sharing is broken" unless this row is known about.`,
    },
    {
      consumer: 'approval_manager',
      affectedUserId: userId,
      effect:
        `an approval step with approverType 'manager' opens no slot for ${managerId} on a request of ` +
        `${userId}, because ${managerId} is not in the request's organization. With no other approver the ` +
        `step follows its onEmptyApprovers.`,
    },
  ];
}

/**
 * The operator-facing message, or `''` when there is genuinely nothing to say.
 *
 * Someone who has never read this file must be able to tell from this text what is wrong, what the platform is quietly doing about it, and
 * what their options are. So the message states the two consumer behaviours per
 * row, and states plainly that no repair is applied and why.
 */
export function formatCrossingManagerAuditReport(result: CrossingManagerAuditResult): string {
  if (!result.available) {
    return (
      `[sharing] cross-organization manager_id audit did not run: sys_user could not be read ` +
      `(no engine seam, or the identity table is absent). No conclusion either way — this is NOT an ` +
      `all-clear.`
    );
  }
  if (result.findings.length === 0) {
    if (!result.truncated) return '';
    return (
      `[sharing] cross-organization manager_id audit is PARTIAL: the scan stopped at the ` +
      `${result.scanned}-row read cap, so "no crossing links found" covers only the rows read, not the ` +
      `deployment.`
    );
  }

  const lines: string[] = [];
  lines.push(
    `[sharing] DATA INTEGRITY: ${result.findings.length} sys_user.${MANAGER_CHAIN_FIELD} link(s) ` +
      `cross an organization boundary (${result.withManager} of ${result.scanned} scanned rows carry a manager). ` +
      `These rows either predate the write-side gate that now refuses them, or were made crossing ` +
      `afterwards by a sys_member change that never touched sys_user. They are reported, NOT repaired: clearing ` +
      `a manager_id deletes a real reporting line, which needs a declared policy rather than a default.`,
  );
  for (const f of result.findings) {
    lines.push(
      `  - report ${f.userId} [orgs: ${orgList(f.userOrganizationIds)}] ` +
        `-> manager ${f.managerId} [orgs: ${orgList(f.managerOrganizationIds)}]`,
    );
    for (const c of f.consumers) {
      lines.push(`      ${c.consumer}: ${c.effect}`);
    }
  }
  lines.push(
    `  Remedy: give the two users a shared organization in sys_member, or clear sys_user.${MANAGER_CHAIN_FIELD} ` +
      `on the report. Until one of those happens both behaviours above stay in force.`,
  );
  if (result.truncated) {
    lines.push(
      `  NOTE: the scan stopped at the ${result.scanned}-row read cap — there may be further crossing links ` +
        `beyond it.`,
    );
  }
  return lines.join('\n');
}

function orgList(ids: readonly string[]): string {
  return ids.length === 0 ? '(none)' : ids.join(', ');
}

function str(v: unknown): string {
  return v == null ? '' : String(v).trim();
}
