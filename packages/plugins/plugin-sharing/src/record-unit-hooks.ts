// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] The hooks by which the save of a record settles the rows of the rules that
 * take their business unit from it (`record-unit-write.ts`).
 *
 * They are bound on every object a rule may take its unit from (`record-unit-object.ts`),
 * whether it has such a rule or not. ⛔ Never by the rules this process has heard of: a rule
 * stored through another server a moment ago binds nothing here, and the save has to be in
 * order with it all the same.
 *
 * The hooks on an update name the fields that count, so the engine gives an update that
 * carries one of them a transaction, or a savepoint of the open one, and an ordinary update
 * pays one read of the object's rules. Where one of the fields is computed on every save,
 * every update asks. An insert asks for none.
 */

import { storedHookRow } from '@objectstack/core';
import { inSeparateTransaction } from '@objectstack/objectql';
import { allAffectedIds, readAffectedRows, stashAffectedRows, type RecomputeEngine } from './bulk-recompute.js';
import type { OptionalSharingLogger } from './logger-shapes.js';
import { recordUnitObject, type RecordUnitObject } from './record-unit-object.js';
import type { SharingRuleService } from './sharing-rule-service.js';
import type { UnitRuleEngine } from './unit-rule-pass.js';
import { unitGrantsCount } from './unit-share-arms.js';

/** Package id of {@link bindRecordUnitHooks}'s hooks. */
export const RECORD_UNIT_HOOK_PACKAGE = 'plugin-sharing:record-unit';

/**
 * Before the object's other hooks, so that a save that cannot keep its rows in step fails
 * before one of them has sent anything, and what the data carries is what was written.
 */
const PRIORITY = 20;

type HookedEngine = UnitRuleEngine & RecomputeEngine & {
  getConfigs?(): Record<string, unknown> | undefined;
  registerHook(event: string, handler: (ctx: any) => any, options?: Record<string, any>): void;
  unregisterHooksByPackage(packageId: string): number;
};

type Followed = Pick<SharingRuleService, 'recordUnitWrites' | 'accessReadsOf'>;

/** What is bound now, per engine: the objects by name, and what their hooks ask. */
const bound = new WeakMap<object, { readonly objects: ReadonlyMap<string, RecordUnitObject>; readonly writes: Followed['recordUnitWrites'] }>();

const NONE: ReadonlyMap<string, RecordUnitObject> = new Map();

/** The objects {@link bindRecordUnitHooks} last bound on, by name: the same map while nothing about them changes. */
export function boundRecordUnits(engine: object): ReadonlyMap<string, RecordUnitObject> {
  return bound.get(engine)?.objects ?? NONE;
}

const same = (one: ReadonlyMap<string, RecordUnitObject>, other: ReadonlyMap<string, RecordUnitObject>): boolean =>
  one.size === other.size && [...one].every(([name, { fields, computed }]) => {
    const there = other.get(name);
    return there !== undefined && there.computed === computed && there.fields.join() === fields.join();
  });

/** Is a save of `object` followed by {@link bindRecordUnitHooks}'s hooks? A restore, which runs none, asks. */
export function followsRecordUnits(engine: object, object: string): boolean {
  return boundRecordUnits(engine).has(object);
}

/** Every registered object that a rule may take its unit from. */
function recordUnitObjects(engine: HookedEngine): RecordUnitObject[] {
  return Object.keys(engine.getConfigs?.() ?? {}).flatMap((name) => {
    const object = unitGrantsCount(engine, name) ? recordUnitObject(engine, name) : null;
    return object ?? [];
  });
}

/**
 * Bind the hooks on the objects as they are registered now, in place of those bound before,
 * and answer the names of those objects. Called again when an object may have gained or lost
 * such a field, or moved to another datasource (`record-unit-binding.ts`); where none has, the
 * hooks bound before stay. Binds nothing where no such rule is served.
 */
export function bindRecordUnitHooks(
  engine: HookedEngine, service: Followed, logger?: OptionalSharingLogger,
): readonly string[] {
  const writes = service.recordUnitWrites;
  const objects = writes ? recordUnitObjects(engine) : [];
  const now = new Map(objects.map((object) => [object.object, object]));
  const before = bound.get(engine);
  if (before && before.writes === writes && same(before.objects, now)) return [...now.keys()];
  engine.unregisterHooksByPackage(RECORD_UNIT_HOOK_PACKAGE);
  bound.set(engine, { objects: now, writes });
  if (!writes) return [];

  for (const { object, fields, computed } of objects) {
    const options = { object, packageId: RECORD_UNIT_HOOK_PACKAGE, priority: PRIORITY, accessReads: () => service.accessReadsOf(object) };
    const onUpdate = { ...options, requireTransaction: 'savepoint', ...(computed ? {} : { transactionFields: fields }) };
    const counts = (data: unknown): boolean => computed
      || (data !== null && typeof data === 'object' && fields.some((field) => Object.prototype.hasOwnProperty.call(data, field)));

    engine.registerHook('afterInsert', async (ctx: any) => {
      const row = (storedHookRow(ctx).result ?? ctx?.input?.data ?? {}) as { id?: unknown };
      const id = String(row.id ?? ctx?.input?.id ?? '');
      if (id) await writes.follow(object, [id], ctx, true);
    }, options);

    engine.registerHook('beforeUpdate', (ctx: any) => stashAffectedRows(engine, object, ctx, logger as never), onUpdate);

    engine.registerHook('afterUpdate', async (ctx: any) => {
      // The first record of an update by condition stands for all of them.
      if (ctx?.dispatch?.mode === 'per-row' && ctx.dispatch.index !== 0) return;
      if (counts(ctx?.input?.data) || inSeparateTransaction(engine)) {
        const ids = allAffectedIds(ctx);
        if (!ids) throw new Error(`[sharing-rule] an update of '${object}' moves records to another business unit and does not say which`);
        await writes.settleUpdate(object, ids, ctx?.dispatch?.mode === 'per-row');
        return;
      }
      const affected = readAffectedRows(ctx);
      if (affected.kind === 'rows') await writes.follow(object, affected.ids, ctx);
      else await writes.withdraw(object, ctx);
    }, onUpdate);
  }
  return objects.map(({ object }) => object);
}
