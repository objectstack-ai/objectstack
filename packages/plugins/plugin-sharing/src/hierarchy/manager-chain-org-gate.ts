// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Write-side gate: a `sys_user.manager_id` may not cross an organization
 * boundary.
 *
 * ## What this closes
 *
 * `HierarchyScopeResolver.computeOwnerIds` expands `own_and_reports` along the
 * `sys_user.manager_id` chain. `sys_user` is a global identity table with no
 * `organization_id` column, so for a long time the honest reading was the one
 * the resolver's own comment carried: "there is no org predicate to weave; the
 * owner set is `[me, ...reports]` by identity". One cross-organization
 * `manager_id` row therefore puts ANOTHER tenant's users into the owner set —
 * and the Layer-0 organization filter that would otherwise wall the rows is
 * INERT for an object with no `organization_id` column (the shape
 * `tenant-scope-gate.ts` exists to name). Depth for the two BU scopes is
 * tenant-correct in the owner set itself; `own_and_reports` was not.
 *
 * ## Why the constraint lands on the WRITE, not only on the read
 *
 * Several organizations may share one database, and an admin edit or a CSV
 * import is all it takes to write such a link.
 *
 * So the invariant is made to FAIL LOUDLY AT AUTHORING TIME. That is the
 * contract-first shape AGENTS.md requires — the alternative (tolerate the row,
 * compensate at every consumer) is the lenient-consumer pattern it rejects. The
 * read-side screen in `resolver.ts` is defence in depth for the rows this gate cannot reach, not a substitute for it.
 *
 * ## What it refuses, precisely
 *
 * The rule is `org-membership.ts`'s single predicate: refuse when the report and
 * the proposed manager are **provably disjoint** — both hold at least one
 * `sys_member` row and they share no organization. "Share AN organization" is
 * the test, not "share THE organization": multi-org membership is legitimate
 * (a group CFO holding both a group and a plant membership), so the check is a
 * set intersection.
 *
 * ## What it leaves to the other two guards
 *
 * It judges a write of `sys_user.manager_id`. Rows that were there before it,
 * and links that a later membership change makes crossing, are the resolver's
 * read-side screen's: they widen no owner set. The boot audit
 * (`crossing-manager-audit.ts`) names them to the administrator.
 *
 * ## Deliberate non-features
 *
 *  - **No `isSystem` exemption.** Every authorization middleware in the platform
 *    early-returns on `isSystem`, and better-auth's adapter writes and the REST
 *    import runner both carry it. Skipping system context would exempt IMPORT —
 *    one of the writers it is for — so this integrity check runs on
 *    every context. It is an invariant about the data, not a permission check
 *    about the caller.
 *  - **No env escape hatch.** Same reasoning as the walled membership-policy
 *    gate: the remedy for the refusal is to give the two users a shared
 *    organization, which is one membership row away.
 */

import type { ResolverEngine } from './resolver.js';
import { orgMembershipsOf, provablyDisjointOrgs, readToEnd } from './org-membership.js';

/** The identity table whose `manager_id` column this gate adjudicates. */
export const MANAGER_CHAIN_OBJECT = 'sys_user';

/** The field that forms the `own_and_reports` reporting chain. */
export const MANAGER_CHAIN_FIELD = 'manager_id';

/**
 * Wire error code for the refusal — drawn from ADR-0112's CLOSED STANDARD
 * CATALOG rather than registered as a new extension code. `manager_id` is a
 * lookup to `sys_user`; a manager who shares no organization with the report is
 * not a reference this tenant may point at, which is what `INVALID_REFERENCE`
 * (400) names. ADR-0112 D3 directs a generic condition to the catalog instead of
 * minting a synonym, so there is nothing here for the extension ledger.
 */
export const CROSS_ORG_MANAGER_ERROR_CODE = 'INVALID_REFERENCE';

/** HTTP status the code maps to (ADR-0112 validation class). */
export const CROSS_ORG_MANAGER_ERROR_STATUS = 400;

/**
 * Structural discriminator for THIS refusal, distinct from every other
 * `INVALID_REFERENCE`. Carried as `reason` because the wire `code` is
 * deliberately the generic catalog member — a consumer that needs to branch on
 * "the manager crossed a tenant" reads this, not a bespoke code.
 */
export const CROSS_ORG_MANAGER_REASON = 'cross-organization-manager';

/** Details a refusal carries, for a host that wants to re-report it structurally. */
export interface CrossOrgManagerDetails {
  /** The user whose `manager_id` was being written (the report). */
  userId: string;
  /** The proposed manager. */
  managerId: string;
  /** How many organizations the report belongs to (`sys_member`). */
  userOrganizations: number;
  /** How many the proposed manager belongs to. */
  managerOrganizations: number;
}

/** A refused link with the organizations of both people: for the log, never for the answer to the caller. */
export interface RefusedManagerLink {
  userId: string;
  managerId: string;
  userOrganizationIds: string[];
  managerOrganizationIds: string[];
}

/**
 * The refusal. `code` and `status` together are the ADR-0112 envelope — both are
 * asserted by the tests, because a bare `Error` would keep a rejection test green
 * on a driver that throws for an unrelated reason.
 *
 * It names the two people and counts their organizations, as the administrator's
 * endpoint does for the same rule (`admin-set-user-manager.ts`): whoever writes
 * the link may be a member of neither, so which organizations they are goes to
 * the log only ({@link RefusedManagerLink}).
 */
export class CrossOrganizationManagerError extends Error {
  /** Structural tag — survives duplicate module instances, unlike `instanceof`. */
  readonly code = CROSS_ORG_MANAGER_ERROR_CODE;
  readonly status = CROSS_ORG_MANAGER_ERROR_STATUS;
  readonly reason = CROSS_ORG_MANAGER_REASON;
  readonly details: CrossOrgManagerDetails;

  constructor(details: CrossOrgManagerDetails) {
    super(
      `sys_user.manager_id may not cross an organization boundary: user ${details.userId} ` +
        `(member of ${details.userOrganizations} organization(s)) cannot report to manager ` +
        `${details.managerId} (member of ${details.managerOrganizations} organization(s)) — ` +
        `they share none. The 'own_and_reports' hierarchy scope widens along this chain, so a ` +
        `crossing link would put another tenant's users into the owner set. Give the two users a ` +
        `shared organization (sys_member), or set a manager inside the report's own organization.`,
    );
    this.name = 'CrossOrganizationManagerError';
    this.details = details;
  }
}

/**
 * Whether an unknown error is this gate's refusal.
 *
 * Structural (`reason`), not `instanceof`: hosts may reach this package through a
 * dynamic `import()` and may hold a different module instance than the thrower.
 */
export function isCrossOrganizationManagerError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { reason?: unknown }).reason === CROSS_ORG_MANAGER_REASON &&
    (err as { code?: unknown }).code === CROSS_ORG_MANAGER_ERROR_CODE
  );
}

/** Minimal shape of the engine operation context this gate reads. */
interface WriteOpContext {
  object?: string;
  operation?: string;
  data?: unknown;
  options?: { where?: unknown; filter?: unknown } & Record<string, unknown>;
}

/** Engine surface the gate needs: `find` plus the middleware registration seam. */
export interface GuardableEngine extends ResolverEngine {
  registerMiddleware?(
    fn: (ctx: unknown, next: () => Promise<void>) => Promise<void>,
    options?: { object?: string },
  ): void;
}

const WRITE_OPS = new Set(['insert', 'create', 'update', 'upsert']);

/**
 * Install the gate on an ObjectQL engine. Returns `true` when it was installed,
 * `false` when the engine exposes no `registerMiddleware` seam (in which case the
 * caller should say so out loud — the invariant is then unenforced).
 *
 * The check runs BEFORE `next()`: a refused write must never reach the driver.
 *
 * ⛔ Registered for every object, never with `{ object }`: a registration keyed
 * to an object declares a gate on it (`hasObjectMiddleware`), and the analytics
 * native-SQL path gives such an object up (#47749). This gate judges writes
 * alone, and {@link assertManagerChainWithinOrganization} asks for the object.
 */
export function installManagerChainOrgGuard(
  engine: GuardableEngine,
  onRefused?: (link: RefusedManagerLink) => void,
): boolean {
  const reg = engine.registerMiddleware;
  if (typeof reg !== 'function') return false;
  reg.call(
    engine,
    async (ctx: unknown, next: () => Promise<void>) => {
      await assertManagerChainWithinOrganization(engine, ctx as WriteOpContext, onRefused);
      await next();
    },
  );
  return true;
}

/**
 * Throw {@link CrossOrganizationManagerError} when this write would create a
 * cross-organization reporting link. Exported so the rule can be exercised
 * directly, without standing up an engine middleware chain. `onRefused` is told
 * of the refused link first.
 *
 * A lookup that fails throws its own error.
 *
 * Reads nothing and returns immediately when the write does not touch
 * `manager_id` — the hot path (every other `sys_user` write) costs one property
 * read.
 */
export async function assertManagerChainWithinOrganization(
  engine: ResolverEngine,
  opCtx: WriteOpContext,
  onRefused?: (link: RefusedManagerLink) => void,
): Promise<void> {
  if (opCtx?.object !== MANAGER_CHAIN_OBJECT) return;
  const op = String(opCtx?.operation ?? '').toLowerCase();
  if (!WRITE_OPS.has(op)) return;

  const rows = Array.isArray(opCtx.data) ? opCtx.data : [opCtx.data];
  const proposals = rows
    .map((row) => ({ row, managerId: readManagerId(row) }))
    .filter((proposal) => proposal.managerId !== '');
  // `manager_id: null` (clearing the link) is not a crossing and needs no lookup;
  // neither does any write that never mentions the field.
  if (proposals.length === 0) return;

  const links: Array<{ userId: string; managerId: string }> = [];
  for (const { row, managerId } of proposals) {
    // Each row against its OWN manager: a batch carries one link per row, and two
    // links that each stay inside an organization say nothing about each other.
    for (const userId of await resolveTargetUserIds(engine, opCtx, row)) links.push({ userId, managerId });
  }
  // An insert whose row carries no id yet names a user that cannot hold a
  // membership row, so there is no evidence either way and nothing to refuse.
  if (links.length === 0) return;

  const memberships = await orgMembershipsOf(engine, links.flatMap((link) => [link.userId, link.managerId]));
  const empty = new Set<string>();
  for (const { userId, managerId } of links) {
    if (userId === managerId) continue; // self-reference is a different defect
    const userOrgs = memberships.get(userId) ?? empty;
    const managerOrgs = memberships.get(managerId) ?? empty;
    if (!provablyDisjointOrgs(userOrgs, managerOrgs)) continue;
    onRefused?.({
      userId,
      managerId,
      userOrganizationIds: [...userOrgs].sort(),
      managerOrganizationIds: [...managerOrgs].sort(),
    });
    throw new CrossOrganizationManagerError({
      userId,
      managerId,
      userOrganizations: userOrgs.size,
      managerOrganizations: managerOrgs.size,
    });
  }
}

/** The proposed `manager_id` on a write payload row, or `''` when unset/cleared. */
function readManagerId(row: unknown): string {
  if (typeof row !== 'object' || row === null) return '';
  if (!(MANAGER_CHAIN_FIELD in (row as Record<string, unknown>))) return '';
  const raw = (row as Record<string, unknown>)[MANAGER_CHAIN_FIELD];
  return raw == null ? '' : String(raw).trim();
}

/**
 * The `sys_user` ids one row of this write lands on.
 *
 * Ids stated on the row or in a by-id `where` are taken directly; a
 * predicate-shaped update (`multi: true` over a filter) is resolved with a
 * system read of every row it names, so a bulk re-parent is judged row by row
 * rather than waved through.
 */
async function resolveTargetUserIds(
  engine: ResolverEngine,
  opCtx: WriteOpContext,
  row: unknown,
): Promise<string[]> {
  const direct = new Set<string>();
  const own = idOf(row);
  if (own) direct.add(own);
  const where = (opCtx.options?.where ?? opCtx.options?.filter) as unknown;
  for (const id of idsFromWhere(where)) direct.add(id);
  if (direct.size > 0) return [...direct];
  if (where == null) return [];
  const targets = await readToEnd(engine, MANAGER_CHAIN_OBJECT, where, []);
  return targets.map((target) => idOf(target)).filter((id) => id !== '');
}

function idOf(row: unknown): string {
  if (typeof row !== 'object' || row === null) return '';
  const raw = (row as { id?: unknown }).id;
  return raw == null ? '' : String(raw).trim();
}

/** Ids named directly by a `where` — `{ id }` or `{ id: { $in: [...] } }`. */
function idsFromWhere(where: unknown): string[] {
  if (typeof where !== 'object' || where === null || Array.isArray(where)) return [];
  const id = (where as { id?: unknown }).id;
  if (id == null) return [];
  if (typeof id === 'object' && !Array.isArray(id)) {
    const list = (id as { $in?: unknown }).$in;
    if (Array.isArray(list)) return list.map((v) => String(v).trim()).filter(Boolean);
    return [];
  }
  const s = String(id).trim();
  return s ? [s] : [];
}
