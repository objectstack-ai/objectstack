// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D7] The primary-record arm the sharing service adds to the read
 * scope of a task or a note: which arms it writes, when it writes none
 * (D7.4, D7.6), that a failed read of the held names fails the scope (D7.5),
 * and what boot says once (D7.2, D7.3, D7.4).
 */

import { describe, it, expect, vi } from 'vitest';
import { isReadableIds } from '@objectstack/spec/data';
import {
  heldPrimaryRecordObjects,
  primaryRecordReadArms,
  reportPrimaryRecordArmAtBoot,
  type PrimaryRecordArmEngine,
} from './primary-record-read-arm.js';

const plain = (name: string) => ({ name, fields: { name: { type: 'text' } } });
const MEMBER = { userId: 'u1', tenantId: 'org_1' } as never;

function engineOf(opts: {
  held?: Array<string | null>;
  leaf?: boolean | undefined;
  objects?: unknown[];
  middleware?: string[];
  aggregate?: PrimaryRecordArmEngine['aggregate'] | null;
} = {}): PrimaryRecordArmEngine & { aggregate: ReturnType<typeof vi.fn> } {
  const aggregate = opts.aggregate === null
    ? undefined
    : vi.fn(opts.aggregate ?? (async () => (opts.held ?? []).map((name) => ({ object_name: name, held: 1 }))));
  return {
    registry: { getAllObjects: () => opts.objects ?? [plain('sys_task'), plain('sys_note'), plain('crm_account'), plain('crm_project'), plain('crm_gated')] },
    hasObjectMiddleware: (object: string) => (opts.middleware ?? []).includes(object),
    resolveEffectiveDatasource: () => undefined,
    ...('leaf' in opts && opts.leaf === undefined ? {} : { compilesReadableIdsLeafFor: () => opts.leaf ?? true }),
    getDriverForObject: () => ({ name: 'memory' }),
    ...(aggregate ? { aggregate } : {}),
  } as never;
}

describe('[ADR-0139 D7] the primary-record arm of a task or note read scope', () => {
  it('one arm per held object that is a parent: the pointer names it and record_id is its ReadableIds leaf', async () => {
    const engine = engineOf({ held: ['crm_project', 'crm_account', 'crm_ghost', 'sys_note', null], middleware: [] });
    const arms = await primaryRecordReadArms(engine, 'sys_task', MEMBER);
    expect(arms.map((arm) => arm.object_name)).toEqual(['crm_account', 'crm_project']);
    for (const arm of arms) {
      const leaf = (arm.record_id as { $in: unknown }).$in;
      expect(isReadableIds(leaf)).toBe(true);
      expect((leaf as { object: string }).object).toBe(arm.object_name);
    }
  });

  it('the held names are one grouped read of object_name under system authority, and no parent is read', async () => {
    const engine = engineOf({ held: ['crm_account'] });
    expect(await heldPrimaryRecordObjects(engine, 'sys_note')).toEqual(['crm_account']);
    expect(engine.aggregate).toHaveBeenCalledTimes(1);
    expect(engine.aggregate).toHaveBeenCalledWith(
      'sys_note',
      { where: { object_name: { $ne: null } }, groupBy: ['object_name'], aggregations: [{ function: 'count', field: 'object_name', alias: 'held' }] },
      { context: { isSystem: true } },
    );
  });

  it('no arm, and no read, for another object, an external principal, or a driver that does not declare the leaf', async () => {
    const engine = engineOf({ held: ['crm_account'] });
    expect(await primaryRecordReadArms(engine, 'crm_account', MEMBER)).toEqual([]);
    expect(await primaryRecordReadArms(engine, 'sys_task', { userId: 'u9', audience: 'external' } as never)).toEqual([]);
    const withoutLeaf = engineOf({ held: ['crm_account'], leaf: false });
    expect(await primaryRecordReadArms(withoutLeaf, 'sys_task', MEMBER)).toEqual([]);
    const cannotAnswer = engineOf({ held: ['crm_account'], leaf: undefined });
    expect(await primaryRecordReadArms(cannotAnswer, 'sys_task', MEMBER)).toEqual([]);
    for (const e of [engine, withoutLeaf, cannotAnswer]) expect(e.aggregate).not.toHaveBeenCalled();
  });

  it('no arm when the column holds no name, or only names that are withheld', async () => {
    expect(await primaryRecordReadArms(engineOf({ held: [] }), 'sys_task', MEMBER)).toEqual([]);
    expect(await primaryRecordReadArms(engineOf({ held: ['sys_task', 'crm_gated'], middleware: ['crm_gated'] }), 'sys_task', MEMBER)).toEqual([]);
  });

  it('a failed read of the held names fails the scope: never a scope without its arms', async () => {
    const failing = engineOf({ aggregate: async () => { throw new Error('driver down'); } });
    await expect(primaryRecordReadArms(failing, 'sys_task', MEMBER)).rejects.toThrow('driver down');
    await expect(primaryRecordReadArms(engineOf({ aggregate: null }), 'sys_task', MEMBER)).rejects.toThrow(/no aggregate\(\)/);
  });

  it('boot names the withheld objects once per work object, at info, and refuses nothing', () => {
    const log = { info: vi.fn(), warn: vi.fn() };
    const reports = reportPrimaryRecordArmAtBoot(engineOf({ middleware: ['crm_gated'] }), log);
    expect(reports.map((r) => r.object)).toEqual(['sys_task', 'sys_note']);
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledTimes(2);
    const [message, meta] = log.info.mock.calls[0]!;
    expect(message).toContain("'crm_gated' (it, or an object its read access is derived from, is narrowed by an object-scoped read middleware)");
    expect(message).toContain("'sys_note' (a task or a note is never read through a task or a note)");
    expect(message).not.toContain('crm_account');
    expect(meta).toMatchObject({ object: 'sys_task' });
  });

  it('boot warns once per work object stored by a driver that does not declare the leaf, naming the driver', () => {
    const log = { info: vi.fn(), warn: vi.fn() };
    reportPrimaryRecordArmAtBoot(engineOf({ leaf: false }), log);
    expect(log.info).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(log.warn.mock.calls[0]![0]).toContain("'sys_task' is stored by driver 'memory'");
    expect(log.warn.mock.calls[0]![1]).toEqual({ object: 'sys_task', driver: 'memory' });
  });

  it('boot warns once per work object on an engine without the member, and names no withheld object', () => {
    const log = { info: vi.fn(), warn: vi.fn() };
    const engine = engineOf({ leaf: undefined, middleware: ['crm_gated'] });
    const reports = reportPrimaryRecordArmAtBoot(engine, log);
    expect(reports).toEqual([
      { object: 'sys_task', engineWithoutMember: true, withheld: [] },
      { object: 'sys_note', engineWithoutMember: true, withheld: [] },
    ]);
    expect(log.info).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(log.warn.mock.calls[0]![0]).toContain('this engine has no compilesReadableIdsLeafFor()');
    expect(log.warn.mock.calls[0]![1]).toEqual({ object: 'sys_task' });
  });

  it('boot says nothing when the work objects are not registered, or there is no engine', () => {
    const log = { info: vi.fn(), warn: vi.fn() };
    expect(reportPrimaryRecordArmAtBoot(engineOf({ objects: [plain('crm_account')] }), log)).toEqual([]);
    expect(reportPrimaryRecordArmAtBoot(undefined, log)).toEqual([]);
    expect(log.info).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });
});
