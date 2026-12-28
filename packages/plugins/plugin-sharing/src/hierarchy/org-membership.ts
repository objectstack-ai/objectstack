// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ONE organization-membership rule the manager chain is judged by — read by
 * both halves of the manager-chain rule (the write-side gate in `manager-chain-org-gate.ts`
 * and the read-side screen in `resolver.ts`), so the two can never disagree
 * about what "these two users are in different tenants" means.
 *
 * ## Why `sys_member` is the evidence
 *
 * `sys_user` is a GLOBAL identity table with no `organization_id` column — that
 * is the whole reason `own_and_reports` had no org predicate to weave. The
 * org-membership fact lives one table over, in `sys_member`
 * (`{ user_id, organization_id, role }`, better-auth managed), which is also
 * where the platform's own session layer resolves `activeOrganizationId` from
 * (ADR-0093 D1/D2). So the manager chain CAN be tenant-judged; it just cannot be
 * judged from `sys_user` alone.
 *
 * ## Multi-org membership is real — the rule is "share AN org", not "THE org"
 *
 * A user may legitimately hold membership in several organizations (the group
 * shape: a plant membership plus a group membership is the exact pairing
 * `cross-org-approval.dogfood.test.ts` pins). So the predicate is set
 * INTERSECTION, never equality of a single id. A manager with `{plant, group}`
 * and a report with `{plant}` share `plant` and are fine.
 *
 * ## The rule: PROVABLY disjoint, not "not provably equal"
 *
 * {@link provablyDisjointOrgs} refuses only when BOTH sides carry at least one
 * membership row AND the intersection is empty. An EMPTY membership set is not
 * evidence of anything and never triggers a refusal.
 *
 * That asymmetry is deliberate and is the difference between a constraint and an
 * outage:
 *
 *  - a user is created before the membership reconciler binds them (ADR-0093 D2
 *    runs on `user.create.after`, i.e. AFTER the row exists), so at insert time
 *    a brand-new user legitimately has no membership at all;
 *  - `sys_member.organization_id` is documented as null in single-org mode
 *    (`sys-member.object.ts`), so a deployment with no organization dimension
 *    carries no membership evidence by construction — and must keep its manager
 *    chains working exactly as before;
 *  - a refusal that fires on absent evidence would fire on every one of those,
 *    which retires `own_and_reports` rather than constraining it.
 *
 * ## How the rows are read
 *
 * To the end, a page at a time; a read that fails throws
 * ({@link orgMembershipsOf}), and each caller handles that error. A deployment
 * that has no membership table at all has no rows ({@link isObjectAbsent}).
 */

import { isMissingTableError } from '@objectstack/types';
import type { ResolverEngine } from './resolver.js';

/** The better-auth-managed organization-membership table (ADR-0093). */
export const MEMBERSHIP_OBJECT = 'sys_member';

/** People asked for in one membership read, and rows taken in one page of any read here. */
const USERS_PER_READ = 500;
const ROWS_PER_PAGE = 1000;

const SYSTEM_CTX = { isSystem: true } as const;

/** Does `error` say that this deployment has no `object` at all: not registered, or no table for it? */
export function isObjectAbsent(error: unknown, object: string): boolean {
  return (error as { code?: unknown } | null)?.code === 'OBJECT_NOT_FOUND' || isMissingTableError(error, object);
}

/**
 * Every row of `object` that `where` names, in id order, a page at a time. A read
 * that fails, or that cannot be continued, throws: what came back so far is never
 * handed out as the whole.
 */
export async function readToEnd(
  engine: ResolverEngine,
  object: string,
  where: unknown,
  fields: readonly string[],
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let after = '';
  for (;;) {
    const page = await engine.find(object, {
      where: after === '' ? where : { $and: [where, { id: { $gt: after } }] },
      fields: ['id', ...fields],
      orderBy: [{ field: 'id', order: 'asc' }],
      limit: ROWS_PER_PAGE,
      context: SYSTEM_CTX,
    });
    const rows = (Array.isArray(page) ? page : []) as Record<string, unknown>[];
    out.push(...rows);
    if (rows.length < ROWS_PER_PAGE) return out;
    const last = strOrEmpty(rows[rows.length - 1]!.id);
    if (last === '' || last === after) throw new Error(`${object} could not be read to the end`);
    after = last;
  }
}

/**
 * Organization ids each of `userIds` belongs to, as `userId -> Set(orgId)`.
 *
 * Every requested id gets an entry (an empty set when the user holds no
 * membership row), so a caller can tell "no evidence" from "not asked for"
 * without a second lookup. Blank / null `organization_id` values are dropped:
 * a null org on a membership row is single-org mode's spelling of "there is no
 * organization dimension", not an organization named `''`.
 *
 * Reads under a system context, like every other lookup the hierarchy layer
 * makes: this is an integrity check ABOUT the caller, not a read performed AS
 * the caller, and running it through row-level security would make the verdict
 * depend on who happened to trigger the write.
 *
 * Throws when the rows cannot be read: an empty set always means that there is
 * no row.
 */
export async function orgMembershipsOf(
  engine: ResolverEngine,
  userIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const wanted = Array.from(new Set(userIds.filter((u) => !!u)));
  const out = new Map<string, Set<string>>(wanted.map((u) => [u, new Set<string>()]));
  const rows: Record<string, unknown>[] = [];
  try {
    for (let i = 0; i < wanted.length; i += USERS_PER_READ) {
      const users = wanted.slice(i, i + USERS_PER_READ);
      rows.push(...(await readToEnd(engine, MEMBERSHIP_OBJECT, { user_id: { $in: users } }, ['user_id', 'organization_id'])));
    }
  } catch (error) {
    // A deployment without the organizations runtime has no `sys_member` at all:
    // nobody holds a membership there, which this rule reads as no evidence.
    if (isObjectAbsent(error, MEMBERSHIP_OBJECT)) return out;
    throw error;
  }
  for (const r of rows) {
    const user = strOrEmpty(r.user_id);
    const org = strOrEmpty(r.organization_id);
    if (!user || !org) continue;
    const set = out.get(user);
    if (set) set.add(org);
  }
  return out;
}

/**
 * Whether two membership sets are PROVABLY disjoint — both non-empty with an
 * empty intersection. The single predicate the write-side gate, the read-side screen and the boot audit share.
 */
export function provablyDisjointOrgs(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size === 0 || b.size === 0) return false; // absence of evidence
  for (const org of a) if (b.has(org)) return false;
  return true;
}

/**
 * Whether `memberships` proves the user sits OUTSIDE `org` — non-empty and
 * without `org` in it. The read-side spelling of {@link provablyDisjointOrgs}
 * for the case where one side is a single authoritative organization (the
 * caller's active org, which the producer supplies) rather than a set.
 */
export function provablyOutsideOrg(memberships: ReadonlySet<string>, org: string): boolean {
  return memberships.size > 0 && !memberships.has(org);
}

function strOrEmpty(v: unknown): string {
  if (v == null) return '';
  const s = String(v).trim();
  return s;
}
