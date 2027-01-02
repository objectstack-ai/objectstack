// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #48223 — the doors that write ONE job say on `advisories` that it was
 * stored and not scheduled, as the batch publish does on the job's element (ADR-0153 D11).
 *
 * Before, a save and a single publish answered it as `projectionApplied`
 * alone, which the Console does not read: a job the job service had refused
 * was told as "saved and live". `projectionApplied` stays as it was.
 */

import { beforeEach, describe, expect, it } from 'vitest';
// Paid at collection, not inside a case's clock: the save door reaches it dynamically.
import '@objectstack/lint';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';

type Row = Record<string, unknown>;
const PKG = 'app.demo';
const REASON = "job 'nightly' is stored and NOT scheduled: the job service did not accept its schedule";

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === '$or') return (value as Row[]).some((clause) => matches(row, clause));
    if (key.startsWith('$')) throw new Error(`this stub does not implement the combinator ${key}`);
    return value === undefined || row[key] === value;
  });
}

/** An engine that stores the metadata tables in memory and nothing else. */
function engineStub(): any {
  const tables = new Map<string, Row[]>();
  const rowsOf = (table: string) => tables.get(table) ?? tables.set(table, []).get(table)!;
  let id = 0;
  return {
    findOne: async (table: string, opts: { where: Row }) => {
      assertEngineFindOnePredicate(table, opts);
      return rowsOf(table).find((row) => matches(row, opts.where)) ?? null;
    },
    find: async (table: string, opts?: { where?: Row; limit?: number }) =>
      rowsOf(table).filter((row) => matches(row, opts?.where ?? {})).slice(0, opts?.limit),
    insert: async (table: string, data: Row) => {
      const row = { ...data, id: `r${(id += 1)}` };
      rowsOf(table).push(row);
      return { id: row.id };
    },
    update: async (table: string, data: Row, opts: { where: Row }) => {
      assertEngineUpdateDispatch(data, opts);
      const row = rowsOf(table).find((held) => matches(held, opts.where));
      return { id: row ? Object.assign(row, data).id : null };
    },
    delete: async (table: string, opts: { where: Row }) => {
      assertEngineDeleteDispatch(opts);
      const held = rowsOf(table);
      const at = held.findIndex((row) => matches(row, opts.where));
      if (at >= 0) held.splice(at, 1);
      return { deleted: at >= 0 ? 1 : 0 };
    },
    count: async () => 0,
    transaction: async (run: (ctx: unknown, info: { owned: boolean }) => unknown) => run(undefined, { owned: true }),
    registry: {
      registerItem: () => {}, unregisterItem: () => {}, removeRuntimeShadow: () => false, removeOverlayEntry: () => true,
      listItems: () => [], getItem: () => undefined, getObject: () => undefined, getArtifactItem: () => undefined,
      getPackage: (name: string) => (name === PKG ? { manifest: { id: name } } : undefined),
    },
  };
}

const job = { name: 'nightly', label: 'Nightly orders', schedule: { type: 'cron', expression: '99 99 * * *' }, pull: { mapping: 'orders' } };
const SENTENCE = '“Nightly orders”已保存，但不会运行。请检查它的运行时间和所属组织，然后重新保存。';
const DOORS = ['a save', 'a publish', 'a package publish'] as const;

describe.each(DOORS)('%s that writes one job', (door) => {
  let projector: () => Promise<{ notice?: string } | void>;
  let protocol: any;
  beforeEach(() => {
    protocol = new ObjectStackProtocolImplementation(engineStub(), () => new Map(), 'env_prod');
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    protocol.registerMutationProjector('job', async (evt: { state: string }) => (evt.state === 'draft' ? undefined : projector()));
  });

  async function write(userTextLocales?: string[]): Promise<any> {
    const at = { type: 'job', name: job.name, packageId: PKG, ...(userTextLocales ? { userTextLocales } : {}) };
    if (door === 'a save') return protocol.saveMetaItem({ ...at, item: job, mode: 'publish' });
    const draft = await protocol.saveMetaItem({ ...at, item: job, mode: 'draft' });
    expect(draft.advisories).toBeUndefined();
    if (door === 'a publish') return protocol.publishMetaItem(at);
    const batch = await protocol.publishPackageDrafts({ packageId: PKG, ...(userTextLocales ? { userTextLocales } : {}) });
    expect(batch.failed).toEqual([]);
    return { success: batch.success, ...batch.published[0] };
  }

  it('says that the job is not scheduled, once, in the reader\'s language', async () => {
    projector = async () => { throw new Error(REASON); };
    const answer = await write(['zh-CN', 'en']);

    expect(answer.success).toBe(true);
    // The batch's element has no such key; the single doors keep theirs.
    expect(answer.projectionApplied).toEqual(door === 'a package publish' ? undefined : { success: false, error: REASON });
    expect(answer.advisories).toEqual([expect.objectContaining({
      rule: 'job-not-scheduled', severity: 'warning', message: REASON,
      userMessage: SENTENCE,
    })]);
  });

  it('adds no key for a job that is scheduled', async () => {
    projector = async () => undefined;
    const answer = await write();
    expect(answer).not.toHaveProperty('advisories');
  });

  it('leaves a notice where it was: on `projectionApplied`, and on the batch\'s element', async () => {
    projector = async () => ({ notice: 'its mapping is not there yet' });
    const answer = await write();
    if (door === 'a package publish') {
      expect(answer.advisories).toEqual([expect.objectContaining({ rule: 'job-schedule-notice', severity: 'info' })]);
    } else {
      expect(answer.projectionApplied).toEqual({ success: true, notice: 'its mapping is not there yet' });
      expect(answer).not.toHaveProperty('advisories');
    }
  });
});
