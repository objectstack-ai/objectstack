// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The platform administrators' slot across organizations (ruling 7626577500
// on #34409, letter A): which requests OUTSIDE the caller's active
// organization the approvals door serves to a caller in live platform
// standing, and how the caller's own id reads in an approver filter. A leaf
// module: it imports nothing from `../approval-service.ts`, which imports what
// it reads from here.
//
// ## The rule
//
// A request opened on the platform slot (`platform_admin:*`) lives in the
// organization of the record under review, which is by construction one its
// deciders are usually not a member of. The approvals door keeps every other
// request inside the caller's active organization; for a caller the server
// finds in platform standing (`ActingCaller.platformAdmin`, read live from the
// stored rows, never from the session's claim) it also serves, from every
// organization:
//
//   - the requests whose pending slate holds the slot (a mixed slate too), and
//   - the requests acted on under the slot (an action whose `acted_as` is the
//     slot: a decision, a comment, any act its holder took as the slot), so
//     a reviewer keeps sight of what the platform handled, as a position's
//     holders do.
//
// At the list, the count, the open by id (the timeline and attachments
// follow it) and a decision's answer, by one rule. ⛔ Nothing else crosses:
// other requests, the record itself (the slot grants no record read), the
// generic data door and MCP (the kernel wall of ADR-0095 D1), the override.

import type { ActingCaller } from '../approver-address.js';
import { PLATFORM_ADMIN_ADDRESS, actingAddresses, slateHoldsPlatformAdminAddress } from '../approver-address.js';
import type { ApprovalEngine } from './options.js';
import { standbySlateOf } from './named-approvers.js';
import { pendingSlateOf } from './rows.js';

/** System-elevated context for this module's own reads, as the service's. */
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };

/**
 * The requests outside the caller's active organization that the platform
 * slot reaches for this caller: `pending` waits on the slot now, `all` adds
 * those acted on under it. Both empty for a caller not in platform standing,
 * and for a read with no active organization (nothing is walled off there).
 */
export interface PlatformSlotReach {
  readonly pending: ReadonlySet<string>;
  readonly all: ReadonlySet<string>;
}

const NO_REACH: PlatformSlotReach = Object.freeze({ pending: new Set<string>(), all: new Set<string>() });

/** Does the slot reach anything for `caller` in a read narrowed to `tenantOrg`? */
function reachApplies(caller: ActingCaller | null | undefined, tenantOrg: string | null): boolean {
  return Boolean(tenantOrg) && caller?.platformAdmin === true;
}

/** Where a window read says it was cut short. */
export interface ReachLogger { warn?: (message: string, meta?: Record<string, unknown>) => void }

/**
 * {@link PlatformSlotReach} for `caller` in a read narrowed to `tenantOrg`.
 * Two index reads, each pushed down whole, organization included: the
 * pending-approver index for the slot (`(approver, organization_id)`), and
 * the action trail for acts taken under it (`(acted_as, organization_id)`),
 * each outside `tenantOrg` (the ordinary rule already serves its rows), newest
 * first, in the window `cap`. A read that fills its window keeps the newest
 * rows and says so at `warn`, as the approver-index probe does; the list and
 * the count read the same ordered window, so they agree.
 *
 * The answer is a set of request ids that joins the list's filter as an
 * `$in`, not a semi-join: the engine's one semi-join leaf (`ReadableIds`,
 * ADR-0139) stands for the ids of an object's records the caller may read,
 * with no filter of its own and no other column, and both indexes key the
 * request by `request_id`, not by their own `id`.
 */
export async function platformSlotReach(
  engine: ApprovalEngine,
  caller: ActingCaller | null | undefined,
  tenantOrg: string | null,
  cap: number,
  logger?: ReachLogger,
): Promise<PlatformSlotReach> {
  if (!reachApplies(caller, tenantOrg)) return NO_REACH;
  const window = { orderBy: [{ field: 'created_at', order: 'desc' as const }], limit: cap, context: SYSTEM_CTX };
  const ids = (object: string, found: unknown): string[] => {
    const rows: any[] = Array.isArray(found) ? found : [];
    if (rows.length >= cap) {
      logger?.warn?.('[approvals] platform slot reach hit its window — older requests outside the organization are not served', {
        object, cap,
      });
    }
    return rows.filter((r) => r?.request_id != null).map((r) => String(r.request_id));
  };
  const [waitingRows, actedRows] = await Promise.all([
    engine.find('sys_approval_approver', {
      where: { approver: PLATFORM_ADMIN_ADDRESS, organization_id: { $ne: tenantOrg } },
      fields: ['request_id'], ...window,
    }),
    engine.find('sys_approval_action', {
      where: { acted_as: PLATFORM_ADMIN_ADDRESS, organization_id: { $ne: tenantOrg } },
      fields: ['request_id'], ...window,
    }),
  ]);
  const waiting = ids('sys_approval_approver', waitingRows);
  const acted = ids('sys_approval_action', actedRows);
  const pending = new Set(waiting);
  return { pending, all: new Set([...pending, ...acted]) };
}

/**
 * Does the slot reach the stored request `raw`, which the read narrowed to
 * `tenantOrg` did not find, for `caller`? The by-id form of
 * {@link platformSlotReach}: its pending slate holds the slot, or an action on
 * it was taken under the slot (a decision, a comment, any act as the slot).
 */
export async function platformSlotReachesRequest(
  engine: ApprovalEngine,
  caller: ActingCaller | null | undefined,
  tenantOrg: string | null,
  raw: { id?: unknown; pending_approvers?: unknown; node_config_json?: unknown } | null | undefined,
): Promise<boolean> {
  if (!raw || raw.id == null || !reachApplies(caller, tenantOrg)) return false;
  if (slateHoldsPlatformAdminAddress([...pendingSlateOf(raw), ...standbySlateOf(raw)])) return true;
  const acted = await engine.find('sys_approval_action', {
    where: { request_id: String(raw.id), acted_as: PLATFORM_ADMIN_ADDRESS },
    fields: ['id'], limit: 1, context: SYSTEM_CTX,
  });
  return Array.isArray(acted) && acted.length > 0;
}

/**
 * An approver filter as the door reads it: the caller's own user id stands
 * for every address the caller acts under (`actingAddresses`, the slot
 * included for a caller in platform standing), the fold ruling 6849636735 2B
 * gave the data door's "waiting on me". Every other target is kept as sent.
 * A caller who sends only their own id is served exactly what is waiting on
 * them, wherever the server finds it, without building an identity list.
 */
export function foldOwnApproverId(targets: readonly string[], caller: ActingCaller | null | undefined): string[] {
  if (!caller || !targets.includes(caller.userId)) return [...targets];
  return [...new Set([...targets, ...actingAddresses(caller)])];
}

/** Does an approver filter, as folded, ask for the platform slot? */
export function filterAsksForPlatformSlot(targets: readonly string[]): boolean {
  return slateHoldsPlatformAdminAddress(targets);
}

/**
 * The participant set `visible` with the reach's ids joined to it. `null`
 * ("every request in scope", the override actor) stays `null`: the reach is
 * already in that scope through {@link widenOrgScope}.
 */
export function withReach(visible: Set<string> | null, reach: ReadonlySet<string>): Set<string> | null {
  if (!visible) return visible;
  for (const id of reach) visible.add(id);
  return visible;
}

/**
 * Widen a request filter's organization narrowing by the reach: the rows of
 * `tenantOrg`, or one of `reach`. The filter is changed in place; with an
 * empty reach it is left as it is. Written as an `$and` member so it composes
 * with the filter's own `$or` (the free-text arms) and `id` (the approver and
 * participant narrowing).
 */
export function widenOrgScope(where: Record<string, any>, tenantOrg: string | null, reach: ReadonlySet<string>): void {
  if (!tenantOrg || reach.size === 0 || where.organization_id !== tenantOrg) return;
  delete where.organization_id;
  const ids = [...reach];
  const scope = { $or: [{ organization_id: tenantOrg }, { id: ids.length === 1 ? ids[0] : { $in: ids } }] };
  where.$and = [...(Array.isArray(where.$and) ? where.$and : []), scope];
}
