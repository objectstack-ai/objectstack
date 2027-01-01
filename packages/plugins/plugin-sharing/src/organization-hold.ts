// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Hold an organization's row until the write of one of its business units has
 * committed, so that a guard judges the tree no other write is changing.
 *
 * `company-limit-guard.ts` counts the companies of the tree, and
 * `business-unit-parent-cycle-guard.ts` walks up it. Each reads first and the
 * driver writes later, so two writes at the same moment would each read the tree
 * without the other. A guard bound with `requireTransaction` runs in the
 * transaction of the write: it holds the organization here and reads after that.
 * The second write waits for the first to commit, and reads what it stored,
 * because the engine reads at READ COMMITTED.
 *
 * One row for the whole tree, and not the units that are read: two crossed
 * moves would each hold the unit the other one needs. Both guards hold the same
 * row, several organizations always in one order, and the one that comes second
 * in a write finds it held and sends nothing (the write's `dispatch.scope`).
 *
 * Nothing can be held for a write with no transaction, on a driver with no row
 * locks, for a unit stored with no organization, while the server starts, on a
 * deployment with no organization records, for an organization that is not found,
 * and for one on another datasource than its units. A write has no transaction
 * where the driver has none, and where the units are not on the default
 * datasource, the only one the engine opens a transaction on. The guard then
 * judges what it reads, and says so once for each reason. On SQLite the hold
 * locks no row and needs to lock none: the file has one writer.
 */

const UNIT_OBJECT = 'sys_business_unit';
const ORGANIZATION_OBJECT = 'sys_organization';
/** Key in the write's shared `dispatch.scope`: the organizations this write holds. */
const SCOPE_KEY = '__organizationsHeld';

/** The engine as far as the hold uses it. */
export interface OrganizationHoldEngine {
  find(object: string, query?: any, options?: { lockRows?: boolean }): Promise<any[]>;
  getSchema?(object: string): unknown;
  getDriverForObject?(object: string): unknown;
}

export interface OrganizationHoldOptions {
  /** The guard runs in the transaction of the write. Only where `canRequireTransaction` answers `true`. */
  readonly requireTransaction?: boolean;
  /** Bound for the writes made while the server starts, before it is known whether the database has transactions. */
  readonly starting?: boolean;
  readonly logger?: Partial<Record<'warn' | 'info' | 'debug', (message: string, meta?: Record<string, unknown>) => void>>;
}

/** Hold the named organizations for the write of `ctx`. `null` is the units with no organization. */
export type HoldOrganizations = (ctx: any, organizationIds: ReadonlyArray<string | null>) => Promise<void>;

/** The organizations this write holds already, whichever guard held them. */
function heldBy(ctx: any): Set<string> {
  const scope = ctx?.dispatch?.scope;
  if (scope === null || typeof scope !== 'object') return new Set();
  return (scope[SCOPE_KEY] ??= new Set<string>()) as Set<string>;
}

/** `unheld` is what the log says, for a reason, when a guard judges with nothing held. */
export function organizationHold(
  engine: OrganizationHoldEngine,
  options: OrganizationHoldOptions,
  unheld: (reason: string) => string,
): HoldOrganizations {
  const said = new Set<string>();
  const say = (level: 'warn' | 'info' | 'debug', reason: string, organizationId: string | null): void => {
    if (said.has(reason)) return;
    said.add(reason);
    options.logger?.[level]?.(unheld(reason), { organizationId });
  };

  const hold = async (ctx: any, held: Set<string>, organizationId: string | null): Promise<void> => {
    if (organizationId === null) return say('debug', 'the unit is stored with no organization', organizationId);
    if (options.requireTransaction !== true) {
      return options.starting === true
        ? say('debug', 'the server is starting', organizationId)
        : say('info', 'a write of a business unit has no transaction here', organizationId);
    }
    if (!engine.getSchema?.(ORGANIZATION_OBJECT)) return say('debug', 'this deployment has no organization records', organizationId);
    const driver = engine.getDriverForObject?.(ORGANIZATION_OBJECT) as { supports?: { lockRows?: boolean } } | undefined;
    if (driver !== engine.getDriverForObject?.(UNIT_OBJECT)) {
      return say('warn', 'the organization is on another datasource than its business units', organizationId);
    }
    if (driver?.supports?.lockRows !== true) return say('info', 'the database has no row locks', organizationId);
    const context = {
      isSystem: true, positions: [], permissions: [], tenantId: organizationId,
      ...(ctx?.transaction != null ? { transaction: ctx.transaction } : {}),
    };
    const rows = await engine.find(ORGANIZATION_OBJECT, { where: { id: organizationId }, fields: ['id'], context }, { lockRows: true });
    if (!Array.isArray(rows) || rows.length === 0) return say('warn', 'the organization the unit names was not found', organizationId);
    held.add(organizationId);
  };

  return async (ctx, organizationIds) => {
    const held = heldBy(ctx);
    // One order for every write, so that two that need the same two organizations never hold one each.
    const inOrder = [...new Set(organizationIds)].sort((a, b) => ((a ?? '') < (b ?? '') ? -1 : 1));
    for (const organizationId of inOrder) {
      if (organizationId === null || !held.has(organizationId)) await hold(ctx, held, organizationId);
    }
  };
}
