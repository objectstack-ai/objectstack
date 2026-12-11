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
//   - the requests decided under the slot (`acted_as` is the slot), so a
//     reviewer keeps sight of what the platform decided, as a position's
//     holders do.
//
// At the list, the count, the open by id (the timeline and attachments
// follow it) and a decision's answer, by one rule. ⛔ Nothing else crosses:
// other requests, the record itself (the slot grants no record read), the
// generic data door and MCP (the kernel wall of ADR-0095 D1), the override.

import type { ActingCaller } from '../approver-address.js';
import { PLATFORM_ADMIN_ADDRESS, actingAddresses, slateHoldsPlatformAdminAddress } from '../approver-address.js';
import type { ApprovalEngine } from './options.js';
import { pendingSlateOf } from './rows.js';

/** System-elevated context for this module's own reads, as the service's. */
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };

/**
 * The requests outside the caller's active organization that the platform
 * slot reaches for this caller: `pending` waits on the slot now, `all` adds
 * those decided under it. Both empty for a caller not in platform standing,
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

/**
 * {@link PlatformSlotReach} for `caller` in a read narrowed to `tenantOrg`.
 * Two index reads, each in the window `cap`: the pending-approver index for
 * the slot, and the action trail for decisions taken under it. A row of the
 * caller's own organization is left out: the ordinary rule already serves it.
 */
export async function platformSlotReach(
  engine: ApprovalEngine,
  caller: ActingCaller | null | undefined,
  tenantOrg: string | null,
  cap: number,
): Promise<PlatformSlotReach> {
  if (!reachApplies(caller, tenantOrg)) return NO_REACH;
  const outside = (rows: unknown): string[] => (Array.isArray(rows) ? rows : [])
    .filter((r: any) => r?.request_id != null && r.organization_id !== tenantOrg)
    .map((r: any) => String(r.request_id));
  const [waiting, decided] = await Promise.all([
    engine.find('sys_approval_approver', {
      where: { approver: PLATFORM_ADMIN_ADDRESS },
      fields: ['request_id', 'organization_id'], limit: cap, context: SYSTEM_CTX,
    }),
    engine.find('sys_approval_action', {
      where: { acted_as: PLATFORM_ADMIN_ADDRESS },
      fields: ['request_id', 'organization_id'], limit: cap, context: SYSTEM_CTX,
    }),
  ]);
  const pending = new Set(outside(waiting));
  return { pending, all: new Set([...pending, ...outside(decided)]) };
}

/**
 * Does the slot reach the stored request `raw`, which the read narrowed to
 * `tenantOrg` did not find, for `caller`? The by-id form of
 * {@link platformSlotReach}: its pending slate holds the slot, or an action on
 * it was taken under the slot.
 */
export async function platformSlotReachesRequest(
  engine: ApprovalEngine,
  caller: ActingCaller | null | undefined,
  tenantOrg: string | null,
  raw: { id?: unknown; pending_approvers?: unknown; node_config_json?: unknown } | null | undefined,
): Promise<boolean> {
  if (!raw || raw.id == null || !reachApplies(caller, tenantOrg)) return false;
  if (slateHoldsPlatformAdminAddress(pendingSlateOf(raw))) return true;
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
