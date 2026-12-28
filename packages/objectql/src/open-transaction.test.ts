// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, it, expect } from 'vitest';
import { ObjectQL } from './engine.js';
import { canRunInSavepoint, openCommitGroup, openTransactionKind, runInSavepoint } from './open-transaction.js';

function engineWith(ambient: unknown, closed: unknown[] = []) {
  return {
    txStore: { getStore: () => (ambient === undefined ? undefined : { transaction: ambient }) },
    isClosedUnitHandle: (h: unknown) => closed.includes(h),
  };
}

describe('where a write stands with respect to a transaction', () => {
  const a = { tx: 'ambient' };
  const t = { tx: 'threaded' };

  it('answers none with no open transaction', () => {
    expect(openTransactionKind(engineWith(undefined))).toBe('none');
    expect(openTransactionKind(engineWith(a, [a]), a)).toBe('none');
  });

  it('answers joined for the ambient transaction, carried or not', () => {
    expect(openTransactionKind(engineWith(a))).toBe('joined');
    expect(openTransactionKind(engineWith(a), a)).toBe('joined');
  });

  it('answers separate for a carried handle the ambient store does not hold', () => {
    expect(openTransactionKind(engineWith(undefined), t)).toBe('separate');
    expect(openTransactionKind(engineWith(a), t)).toBe('separate');
  });

  it('reads an engine double from the carried handle alone', () => {
    expect(openTransactionKind({}, undefined)).toBe('none');
    expect(openTransactionKind({}, t)).toBe('separate');
  });
});

describe('a write in a savepoint of the open transaction', () => {
  /** An engine over two drivers that record the handle each row was written with. */
  async function boot(nests = true) {
    const written: Array<{ driver: string; object: string; handle: unknown }> = [];
    const ends: string[] = [];
    const handleOf = (name: string): Record<string, unknown> => ({
      name,
      ...(nests ? {
        transaction: async (body: (nested: unknown) => Promise<unknown>) => {
          try {
            const value = await body(handleOf(`${name}/savepoint`));
            ends.push(`release ${name}/savepoint`);
            return value;
          } catch (err) {
            ends.push(`rollback ${name}/savepoint`);
            throw err;
          }
        },
      } : {}),
    });
    const driver = (name: string) => ({
      name, version: '1.0.0', supports: {},
      connect: async () => {}, disconnect: async () => {}, checkHealth: async () => true,
      beginTransaction: async () => handleOf(name),
      commit: async () => { ends.push(`commit ${name}`); }, rollback: async () => { ends.push(`rollback ${name}`); },
      find: async () => [], findOne: async () => null, count: async () => 0,
      create: async (object: string, data: Record<string, unknown>, options?: { transaction?: { name: string } }) => {
        written.push({ driver: name, object, handle: options?.transaction?.name });
        if (data.refused) throw new Error('refused');
        return { ...data };
      },
      update: async () => null, delete: async () => false,
    });
    const engine = new ObjectQL();
    engine.registerDriver(driver('main') as never, true);
    engine.registerDriver(driver('telemetry') as never);
    await engine.init();
    engine.registerObject({ name: 'sp_row', label: 'Row', fields: { note: { type: 'text', label: 'Note' }, refused: { type: 'boolean', label: 'Refused' } } } as never);
    engine.registerObject({
      name: 'sp_ledger', label: 'Ledger', datasource: 'telemetry', lifecycle: { class: 'audit', retention: { maxAge: '365d' } },
      fields: { note: { type: 'text', label: 'Note' } },
    } as never);
    const insert = (object: string, data: Record<string, unknown> = { note: 'x' }) =>
      engine.insert(object, { ...data, organization_id: 'o' }, { context: { isSystem: true } } as never);
    return { engine, insert, written, ends };
  }

  it('publishes the savepoint as the ambient transaction, so what the write sets off runs in it and no other driver gets it', async () => {
    const t = await boot();
    t.engine.registerHook('afterInsert', (async (ctx: { api: any }) => {
      await ctx.api.sudo().object('sp_ledger').create({ note: 'x', organization_id: 'o' });
    }) as never, { object: 'sp_row' } as never);
    await t.engine.transaction(async () => {
      await runInSavepoint(t.engine, async () => {
        await t.insert('sp_row');
        await runInSavepoint(t.engine, () => t.insert('sp_row'));
      });
      await t.insert('sp_row');
    });
    expect(t.written.filter((w) => w.object === 'sp_row').map((w) => w.handle)).toEqual(['main/savepoint', 'main/savepoint/savepoint', 'main']);
    expect(t.written.filter((w) => w.object === 'sp_ledger')).toEqual(Array(3).fill({ driver: 'telemetry', object: 'sp_ledger', handle: undefined }));
    expect(t.ends).toEqual(['release main/savepoint/savepoint', 'release main/savepoint', 'commit main']);
  });

  it('hands a refusal to the caller, who goes on in the transaction', async () => {
    const t = await boot();
    await t.engine.transaction(async () => {
      await expect(runInSavepoint(t.engine, () => t.insert('sp_row', { refused: true }))).rejects.toThrow();
      await t.insert('sp_row');
    });
    expect(t.written.map((w) => w.handle)).toEqual(['main/savepoint', 'main']);
    expect(t.ends).toEqual(['rollback main/savepoint', 'commit main']);
  });

  it('gives work the write did not await no hold on the savepoint', async () => {
    const t = await boot();
    let late!: Promise<unknown>;
    let go!: () => void;
    const gate = new Promise<void>((resolve) => { go = resolve; });
    await t.engine.transaction(async () => {
      await runInSavepoint(t.engine, async () => { late = gate.then(() => t.insert('sp_row')); });
    });
    go();
    await late;
    expect(t.written.map((w) => w.handle)).toEqual([undefined]);
  });

  it('runs the write as it is with no transaction open, or under a handle with no nested form', async () => {
    const t = await boot(false);
    await runInSavepoint(t.engine, () => t.insert('sp_row'));
    await t.engine.transaction(() => runInSavepoint(t.engine, () => t.insert('sp_row')));
    expect(t.written.map((w) => w.handle)).toEqual([undefined, 'main']);
    expect(await runInSavepoint({}, async () => 'ran')).toBe('ran');
  });

  it('answers one commit group for a transaction and its savepoints, and none once it is over', async () => {
    const t = await boot();
    const seen: unknown[] = [];
    let late!: () => unknown;
    expect(openCommitGroup({})).toBeUndefined();
    expect(openCommitGroup(t.engine)).toBeUndefined();
    await t.engine.transaction(async () => {
      seen.push(openCommitGroup(t.engine));
      late = AsyncLocalStorage.bind(() => openCommitGroup(t.engine));
      for (let i = 0; i < 2; i += 1) await runInSavepoint(t.engine, async () => { seen.push(openCommitGroup(t.engine)); });
    });
    await t.engine.transaction(async () => { seen.push(openCommitGroup(t.engine)); });
    expect(seen[0]).toBeDefined();
    expect(seen[1]).toBe(seen[0]);
    expect(seen[2]).toBe(seen[0]);
    expect(seen[3]).toBeDefined();
    expect(seen[3]).not.toBe(seen[0]);
    expect(late()).toBeUndefined();
  });

  it('says beforehand whether a write would get a savepoint', async () => {
    const nesting = await boot();
    expect(canRunInSavepoint(nesting.engine)).toBe(false);
    await nesting.engine.transaction(async () => {
      expect(canRunInSavepoint(nesting.engine)).toBe(true);
      await runInSavepoint(nesting.engine, async () => { expect(canRunInSavepoint(nesting.engine)).toBe(true); });
    });
    const flat = await boot(false);
    await flat.engine.transaction(async () => { expect(canRunInSavepoint(flat.engine)).toBe(false); });
    expect(canRunInSavepoint({})).toBe(false);
  });
});
