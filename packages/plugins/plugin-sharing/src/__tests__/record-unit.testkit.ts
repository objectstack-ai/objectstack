// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] What the tests of a rule that takes its business unit from the record
 * share: the waits, two units, and transactions held open at a point the test chooses.
 *
 * `.testkit.ts`, not `.test.ts`: it holds no assertions and is not collected as a suite.
 * Only tests import it, so it is never bundled into `dist`.
 */

import { DEAL, deferred, SYSTEM } from './rule-pass.testkit.js';
import {
  bootUnitDatabase, pause, RULE, type Database, type UnitDatabase, type UnitDatabaseOptions, type UnitServer,
} from './unit-rule-pass.testkit.js';

export const EAST = 'bu_east';
export const SOUTH = 'bu_south';
/** A second object whose records name a unit. */
export const CASE = 'record_unit_case';
/** Longer than any case needs, so that a slow machine does not decide one. What is to fail at a bound sets it lower. */
export const WAITS = { ruleWriteMs: 30_000, updateMs: 30_000, followMs: 30_000 } as const;
/** Long enough for a statement to reach the database and wait there. */
export const REACHES_THE_LOCK_MS = 200;

/** A promise, and whether it has ended. */
export function watched<T>(promise: Promise<T>) {
  const state = { ended: false };
  const done = promise.finally(() => { state.ended = true; });
  done.catch(() => {});
  return { state, done };
}

/** Transactions a test left open, which would keep its database from closing. */
const open = new Set<() => Promise<void>>();

/** Run `body` in a transaction of `server` that stays open until `commit` or `rollback`. */
export async function openWith(server: UnitServer, body: () => Promise<unknown>) {
  const over = deferred();
  const reached = deferred();
  let undo = false;
  const done = server.ql.transaction(async () => {
    await body();
    reached.resolve();
    await over.promise;
    if (undo) throw new Error('rolled back by the test');
  }, SYSTEM as never);
  done.catch(() => {});
  const rollback = async () => { undo = true; over.resolve(); await done.catch(() => {}); };
  open.add(rollback);
  void done.finally(() => { open.delete(rollback); }).catch(() => {});
  await Promise.race([reached.promise, done]);
  return { commit: async () => { over.resolve(); await done; }, rollback };
}

export async function bootRecordUnits(database: Database, options: UnitDatabaseOptions = {}) {
  const t: UnitDatabase = await bootUnitDatabase(database, { recordUnits: WAITS, patienceMs: 30_000, ...options });
  await t.unit(1, EAST);
  await t.unit(1, SOUTH);
  const other = await t.boot();
  for (const server of [t.one, other]) {
    server.ql.registerObject({
      name: CASE, label: 'Case', sharingModel: 'private',
      fields: {
        stage: { type: 'text', label: 'Stage' }, organization_id: { type: 'text', label: 'Organization' },
        unit_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Unit' },
      },
    } as never);
    await server.ql.syncObjectSchema(CASE);
    // As when the registry changes: the hooks bound before are replaced.
    server.modules.bindRecordUnitHooks(server.ql as never, server.rules);
    // A test runs the pass of a rule itself, so that it sees what the writes alone left.
    server.ql.unregisterHooksByPackage(server.modules.RULE_REBIND_TRIGGER_PACKAGE);
  }
  const write = (server: UnitServer, { insert } = server.ql) => ({
    insert: (data: Record<string, unknown>) => insert.call(server.ql, DEAL, { stage: 'open', owner_id: 'u_owner', ...data } as never, { context: IN(data) } as never),
    update: (id: string, data: Record<string, unknown>) => server.ql.update(DEAL, { id, ...data }, { context: SYSTEM } as never),
    updateWhere: (where: Record<string, unknown>, data: Record<string, unknown>) =>
      server.ql.update(DEAL, data, { where, multi: true, context: SYSTEM } as never),
    rule: (data: Record<string, unknown>, id = RULE) => server.ql.update('sys_sharing_rule', { id, ...data }, { context: SYSTEM } as never),
  });
  return {
    ...t, other, by: write(t.one), byOther: write(other),
    close: async () => {
      for (const rollback of open) await rollback();
      await t.close();
    },
    /** `record unit` for each row of the rule. */
    shared: async (rule = RULE) => (await t.rowsOf(rule)).map((row) => `${row.record_id} ${row.recipient_id}`),
    record: async (id: string) => (await t.read(DEAL, { id }))[0],
    /** Every rule a save of the first server owes a pass is marked. */
    marked: (): Promise<void> => (t.one.rules as any).unitRules.owing.whenMarked(),
    owed: async (rule = RULE) => Boolean((await t.read('sys_sharing_rule_pass', { rule }))[0]?.owed),
  };
}

export type RecordUnitDatabase = Awaited<ReturnType<typeof bootRecordUnits>>;

/** The system, writing inside the organization of `data`. */
const IN = (data: Record<string, unknown>) => ({ isSystem: true, tenantId: data.organization_id ?? 'org_a', positions: [], permissions: [] }) as never;

export { pause };
