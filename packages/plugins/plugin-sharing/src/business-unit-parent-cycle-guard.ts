// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A write that would make a business unit its own ancestor is refused.
 *
 * `sys_business_unit.parent_business_unit_id` is a plain self-lookup, and
 * nothing on the write side judged it: "set A's parent to C" where C sits below
 * A (or is A) was stored. The units of such a loop are reachable from no root,
 * so every descent that starts above them stops reaching them, silently — the
 * `unit_and_subordinates` subtree walk (`business-unit-graph.ts`), the
 * recursive department approver (plugin-approvals), a delegated admin's
 * subtree (plugin-security) and the Setup org chart. The readers each guard
 * themselves against a stored loop with a seen set; this is the write-side
 * refusal that keeps a new one from being stored. Its delete-side twin is the
 * field's `deleteBehavior: 'restrict'`.
 *
 * ## The rule
 *
 * Walk up from the PROPOSED parent. Reaching the unit being written means the
 * write closes a loop: refused with one `VALIDATION_FAILED` naming
 * `parent_business_unit_id` (`invalid_value`), which every HTTP door answers
 * `400` with `fields[]`. Self-parent is the walk's first step.
 *
 * The walk is bounded the way the readers are: a seen set (a loop already
 * stored ABOVE the proposed parent, not passing through this unit, ends the
 * walk — this write does not close it), a unit in another organization ends it
 * (no reader crosses an organization), and a depth bound past which the write
 * is refused because it cannot be judged. A read that fails fails the write:
 * a guard that cannot read the tree never answers "no loop".
 *
 * The proposed parent is read the way the engine reads an id: a non-blank
 * string, or a finite number as its string form (a warn-first deployment can
 * admit a number into a lookup, and the driver stores it as the string). Any
 * other present, non-null value (an object, a boolean, an array, a non-finite
 * number) is refused with the same envelope, because where it would put the
 * unit cannot be judged.
 *
 * ## Which writes, and in what order
 *
 * One hook pair on the table, so every writer meets it: REST by id, the bulk
 * routes, import, MCP, flows and seeds all reach `beforeInsert` /
 * `beforeUpdate`. It is bound twice. In the plugin's `init`, because seed data
 * is written while the plugins start; and again when the kernel is ready, in a
 * transaction, because only then is it known whether the database has any.
 *
 *  - An update is judged only when its patch carries the parent AND changes it
 *    from the stored value. Re-sending the stored parent (a form saves every
 *    field) is not judged, so a unit caught in a loop stored before this guard
 *    can still be renamed — and moving it out of the loop is judged normally.
 *  - A predicate (bulk) update gives every matched unit the same parent. Each
 *    matched row is judged in the engine's per-row fan-out, all before the
 *    driver writes, and each verdict is recorded in the write's shared
 *    `dispatch.scope`, so later rows walk the batch as it would leave the tree.
 *    For one shared parent this is the same verdict as judging the whole
 *    batch's post-image: the write closes a loop exactly when the parent's
 *    chain reaches one of the matched units, and that unit's row is refused.
 *  - A batch insert is judged the same way, row by row in the order given, the
 *    earlier rows of the batch read from the scope, so new units naming each
 *    other as parents are refused before any is written.
 *  - A batch of separate by-id writes (`batchData`, `updateManyData`, a client
 *    loop, in a transaction or not) is a sequence of writes, each judged
 *    against the tree as the earlier ones left it (the reads run inside the
 *    write's transaction). An order whose intermediate state is a loop is
 *    refused at the row that would close it, even when a later row would have
 *    opened it again: write the move that breaks the loop first.
 *
 * ## Two writes at the same moment
 *
 * A under B in one transaction and B under A in another would each walk the
 * tree without the other, and together store the loop. So a change of parent
 * that is judged first holds the unit's organization (`organization-hold.ts`):
 * the second one waits for the first to commit, walks the tree it left, and gets
 * the refusal above. That file lists where nothing can be held.
 *
 * Three writes are not held. An update that leaves the parent as stored sends
 * nothing more than before, so one that re-sends a parent which two other writes
 * change at that moment is not judged. A parent taken away opens no loop. An
 * insert is judged and not held: no stored unit names a new one, unless a system
 * write stored a parent that was missing.
 *
 * Out of scope: loops already stored. Nothing here reports them; the readers'
 * seen sets keep them from hanging a walk.
 */

import { validationFailure } from '@objectstack/types';
import { organizationHold, type OrganizationHoldEngine, type OrganizationHoldOptions } from './organization-hold.js';

export const BU_PARENT_CYCLE_GUARD_PACKAGE = 'plugin-sharing:bu-parent-cycle-guard';

const BUSINESS_UNIT_OBJECT = 'sys_business_unit';
const PARENT_FIELD = 'parent_business_unit_id';

/**
 * How many units above the proposed parent the walk reads before it refuses
 * the write as unjudgeable. An organization tree is a handful of levels deep;
 * the bound exists so a corrupt chain cannot hold the write open.
 */
export const BU_PARENT_CHAIN_MAX_DEPTH = 1000;

/** Key in the write's shared `dispatch.scope`: this batch's judged `unit → parent`. */
const SCOPE_KEY = '__buParentCycleGuardBatchParents';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

interface MinimalEngine extends OrganizationHoldEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => any | Promise<any>,
    options?: { object?: string | string[]; priority?: number; packageId?: string; requireTransaction?: boolean },
  ): void;
  unregisterHooksByPackage(packageId: string): number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * A non-blank string id, a finite number read as its string form (the way the
 * engine's own reference code reads an id), or `null`.
 */
function idOf(v: unknown): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : null;
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/**
 * The proposed parent as an id, `null` for "no parent" (absent, `null` or a
 * blank string), or `undefined` for a value that is no id at all (an object, a
 * boolean, an array, a non-finite number): the guard cannot judge where that
 * value would put the unit, so it never answers "no loop" for it.
 */
function proposedParentOf(v: unknown): string | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return idOf(v);
  return idOf(v) ?? undefined;
}

/** The units already judged in this write, from its shared dispatch scope. */
function batchParents(ctx: any): Map<string, string | null> {
  const scope = ctx?.dispatch?.scope;
  if (!isRecord(scope)) return new Map();
  let map = scope[SCOPE_KEY];
  if (!(map instanceof Map)) {
    map = new Map<string, string | null>();
    scope[SCOPE_KEY] = map;
  }
  return map as Map<string, string | null>;
}

type Verdict = 'clear' | 'loop' | 'too-deep';

/**
 * Does setting `unitId`'s parent to `proposedParent` close a loop? Walks up
 * from the proposed parent, reading each unit's parent from `batch` (this
 * write's earlier rows) or else the store.
 */
export async function businessUnitParentVerdict(
  readParent: (unitId: string) => Promise<{ parent: string | null; organizationId: string | null } | null>,
  unitId: string,
  proposedParent: string,
  organizationId: string | null,
  batch: ReadonlyMap<string, string | null> = new Map(),
): Promise<Verdict> {
  const seen = new Set<string>();
  let current: string | null = proposedParent;
  while (current !== null) {
    if (current === unitId) return 'loop';
    if (seen.has(current)) return 'clear'; // a stored loop above, not through this unit
    if (seen.size >= BU_PARENT_CHAIN_MAX_DEPTH) return 'too-deep';
    seen.add(current);
    if (batch.has(current)) {
      current = batch.get(current) ?? null;
      continue;
    }
    const row = await readParent(current);
    if (!row) return 'clear'; // the chain ends at a unit that is not stored
    if (organizationId && row.organizationId && row.organizationId !== organizationId) return 'clear';
    current = row.parent;
  }
  return 'clear';
}

function refusal(verdict: Exclude<Verdict, 'clear'>, unitId: string, proposedParent: string): Error {
  const message =
    verdict === 'loop'
      ? proposedParent === unitId
        ? `A business unit cannot be its own parent unit: '${unitId}' was chosen as the parent of itself. ` +
          'Choose another unit, or leave Parent Business Unit empty to make it a top-level unit.'
        : `Business unit '${proposedParent}' sits below '${unitId}', so making it the parent would put '${unitId}' ` +
          'under itself, in a loop no top-level unit reaches. Choose a unit that is not below this one, or leave ' +
          'Parent Business Unit empty to make it a top-level unit.'
      : `The units above business unit '${proposedParent}' go more than ${BU_PARENT_CHAIN_MAX_DEPTH} levels deep, ` +
        `so this change cannot be checked for a loop and is not saved.`;
  return validationFailure(message, [{ field: PARENT_FIELD, code: 'invalid_value', message }]);
}

function notAnIdRefusal(unitId: string | null, value: unknown): Error {
  const kind = Array.isArray(value) ? 'an array' : typeof value === 'number' ? 'a non-finite number' : `a ${typeof value}`;
  const unit = unitId === null ? 'the new business unit' : `business unit '${unitId}'`;
  const message =
    `The parent chosen for ${unit} is ${kind}, not the id of a business unit, so this change ` +
    'cannot be checked for a loop and is not saved. Choose a unit by its id, or leave Parent Business Unit empty ' +
    'to make it a top-level unit.';
  return validationFailure(message, [{ field: PARENT_FIELD, code: 'invalid_value', message }]);
}

/** Bind the `sys_business_unit` parent-loop guard (idempotent: a rebind replaces it). */
export function bindBusinessUnitParentCycleGuard(engine: MinimalEngine, options: OrganizationHoldOptions = {}): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') engine.unregisterHooksByPackage(BU_PARENT_CYCLE_GUARD_PACKAGE);

  const holdOrganizations = organizationHold(engine, options, (reason) =>
    `[business-unit-parent] The units above a new parent were read without a lock: ${reason}. `
    + 'Two changes at the same moment may each pass, and together put two units under each other.');

  const guard = (insert: boolean) => async (ctx: any) => {
    const data = ctx?.input?.data;
    if (!isRecord(data) || !Object.prototype.hasOwnProperty.call(data, PARENT_FIELD)) return;
    const previous = isRecord(ctx?.previous) ? ctx.previous : {};
    const unitId = insert ? idOf(data.id) : (idOf(ctx?.input?.id) ?? idOf(previous.id));
    const proposedParent = proposedParentOf(data[PARENT_FIELD]);
    if (proposedParent === undefined) throw notAnIdRefusal(unitId, data[PARENT_FIELD]);
    // A new unit with no id yet is no unit's parent, so it cannot close a loop.
    if (unitId === null) return;
    const batch = batchParents(ctx);
    // Re-sending the stored parent is not a parent change.
    const unchanged = !insert && proposedParent === idOf(previous[PARENT_FIELD]);
    if (proposedParent !== null && !unchanged) {
      const organizationId =
        idOf(data.organization_id) ?? idOf(previous.organization_id) ?? (insert ? idOf(ctx?.session?.organizationId) : null);
      // Both organizations of a unit that changes it, as `company-limit-guard.ts` holds them after this.
      if (!insert) await holdOrganizations(ctx, [organizationId, idOf(previous.organization_id) ?? organizationId]);
      const transaction = ctx?.transaction;
      const context = transaction != null ? { ...SYSTEM_CTX, transaction } : SYSTEM_CTX;
      const readParent = async (id: string) => {
        let rows: any[];
        try {
          rows = await engine.find(BUSINESS_UNIT_OBJECT, {
            where: { id },
            fields: ['id', PARENT_FIELD, 'organization_id'],
            limit: 1,
            context,
          });
        } catch (err) {
          throw Object.assign(
            new Error(
              `Business unit '${id}' could not be read, so the new parent of '${unitId}' cannot be checked for a ` +
                `loop and the change is not saved: ${err instanceof Error ? err.message : String(err)}`,
            ),
            { cause: err },
          );
        }
        const row = Array.isArray(rows) ? rows[0] : undefined;
        if (!isRecord(row)) return null;
        return { parent: idOf(row[PARENT_FIELD]), organizationId: idOf(row.organization_id) };
      };
      const verdict = await businessUnitParentVerdict(readParent, unitId, proposedParent, organizationId, batch);
      if (verdict !== 'clear') throw refusal(verdict, unitId, proposedParent);
    }
    batch.set(unitId, proposedParent);
  };

  const opts = { object: BUSINESS_UNIT_OBJECT, packageId: BU_PARENT_CYCLE_GUARD_PACKAGE, priority: 100 };
  engine.registerHook('beforeInsert', guard(true), opts);
  engine.registerHook('beforeUpdate', guard(false), { ...opts, ...(options.requireTransaction === true ? { requireTransaction: true } : {}) });
}
