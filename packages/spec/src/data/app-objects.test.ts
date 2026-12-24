// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The typed hook, action and job contexts over an app's map of objects.
 *
 * The assertions are the compiler's: `tsconfig.test.json` puts this file in
 * the package's `typecheck`, so an `@ts-expect-error` that stops being needed
 * is an error there. What the runner really hands a body is held by
 * `packages/runtime/src/sandbox/body-context-types.test.ts`, and the map the
 * CLI writes, with an EMPTY map beside it, by
 * `packages/cli/test/generate-types-app-objects.test.ts`.
 *
 * The map below is merged into the whole test program, so its names are ones
 * no other test uses.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import type { AppFieldName, AppObjectName, AppRecord, AppRecordWrite, AppWhere, BodyApi } from './app-objects';
import type { HookContext, HookContextSchema } from './hook.zod';
import type { ActionContext } from '../ui/action-context';
import type { JobContext } from '../system/job-context';
import type { z } from 'zod';

interface BatchRow {
  id: string;
  code: string;
  expires_on: string | null;
  supplier: string | null;
}
interface MoveRow {
  id: string;
  kind: 'receipt' | 'issue' | 'transfer';
  quantity: number;
  note: string | null;
  batch: string | null;
  batches: string[] | null;
  flags: ('late' | 'damaged')[] | null;
  posted: boolean | null;
  total: number | null;
  created_at: string | null;
}

declare module './app-objects' {
  interface AppObjects {
    pin_batch: { read: BatchRow; write: Partial<BatchRow>; links: { supplier: 'pin_supplier_elsewhere' } };
    pin_move: { read: MoveRow; write: Partial<Omit<MoveRow, 'total'>>; links: { batch: 'pin_batch'; batches: 'pin_batch' } };
  }
}

/** Compiled, never called: every statement here is for the compiler. */
const compiled = (..._bodies: unknown[]): void => undefined;

describe('HookContext', () => {
  it('without a parameter is the parse input of the schema, as before', () => {
    expectTypeOf<HookContext>().toEqualTypeOf<z.input<typeof HookContextSchema>>();
    expect(true).toBe(true);
  });

  it('with an object name reads and writes that object', () => {
    compiled(async (ctx: HookContext<'pin_move'>) => {
      const { id, kind } = { ...ctx.previous, ...ctx.input };
      expectTypeOf(id).toEqualTypeOf<string | undefined>();
      // @ts-expect-error the id of the record is `previous.id`
      void ctx.input.id;
      expectTypeOf(kind).toEqualTypeOf<'receipt' | 'issue' | 'transfer' | undefined>();
      ctx.input.quantity = 2;
      ctx.input.note = null;
      expectTypeOf(ctx.input.total).toEqualTypeOf<number | null | undefined>();
      // @ts-expect-error a computed field is read, not assigned
      ctx.input.total = 1;
      // @ts-expect-error no such field on the object
      ctx.input.quantty = 2;
      // @ts-expect-error not an option of the select
      ctx.input.kind = 'reciept';
      // @ts-expect-error no such field on the record
      void ctx.previous?.quantty;
      expectTypeOf(ctx.result).toEqualTypeOf<AppRecord<'pin_move'> | boolean | number | undefined>();
      // @ts-expect-error a body has no engine reference
      void ctx.ql;
      // @ts-expect-error a hook body cannot send mail
      void ctx.email;
    });
    compiled((ctx: HookContext<'pin_move', 'afterFind'>) => expectTypeOf(ctx.result).toEqualTypeOf<MoveRow[] | MoveRow | null>());
    compiled((ctx: HookContext<'pin_move', 'afterDelete'>) => expectTypeOf(ctx.result).toEqualTypeOf<boolean | number | undefined>());
    // A hook on a platform object: its rows are untyped.
    compiled((ctx: HookContext<'sys_user', 'afterInsert'>) => void ctx.result.anything);
    // @ts-expect-error no such platform object
    type _NoPlatformObject = HookContext<'sys_usr'>;
    compiled((ctx: HookContext<'pin_move', 'beforeUpdate' | 'afterUpdate'>) => expectTypeOf(ctx.previous).toEqualTypeOf<MoveRow>());
    compiled((ctx: HookContext<'pin_move', 'afterInsert'>) => expectTypeOf(ctx.result).toEqualTypeOf<MoveRow>());
    // @ts-expect-error no such object
    type _Misspelt = HookContext<'pin_mvoe'>;
    expect(true).toBe(true);
  });
});

describe('ActionContext and JobContext', () => {
  it('an action on an object has its record; an action on none has not', () => {
    compiled(async (ctx: ActionContext<'pin_batch', { reason: string }>) => {
      expectTypeOf(ctx.input.reason).toEqualTypeOf<string>();
      expectTypeOf(ctx.record.code).toEqualTypeOf<string>();
      await ctx.api.object('pin_batch').updateById(ctx.recordId, { supplier: ctx.user.id });
      // @ts-expect-error no such parameter
      void ctx.input.raison;
      // @ts-expect-error no such field on the record
      void ctx.record.expires;
    });
    compiled((ctx: ActionContext<'sys_user'>) => void ctx.record.anything);
    // @ts-expect-error an action that names no object has no record
    compiled((ctx: ActionContext) => ctx.record);
    // @ts-expect-error a job has no caller
    compiled((ctx: JobContext) => ctx.user);
    expect(true).toBe(true);
  });
});

describe('ctx.api', () => {
  it('knows the names of the objects', () => {
    expectTypeOf<AppObjectName>().toEqualTypeOf<'pin_batch' | 'pin_move'>();
    compiled((api: BodyApi) => {
      api.object('pin_move');
      // A platform object is known by name, and its rows are untyped.
      void api.object('sys_user').findOne({ where: { anything: 1 }, fields: ['name'] });
      // @ts-expect-error no such object
      api.object('pin_mvoe');
      // @ts-expect-error no such platform object
      api.object('sys_usr');
    });
    expect(true).toBe(true);
  });

  it('checks the condition tree', () => {
    const right: AppWhere<'pin_move'>[] = [
      { kind: 'receipt', quantity: { $gt: 0, $lte: 5 }, note: null },
      { kind: { $in: ['receipt', 'issue'] }, created_at: { $gte: '2026-01-01' }, posted: { $ne: true } },
      { batch: { expires_on: null, supplier: { anything: 1 } }, flags: { $in: ['late'] } },
      { batch: 'an-id', $or: [{ note: { $contains: 'x' } }, { $not: { kind: 'issue' } }] },
      { quantity: { $gt: { $field: 'total' } } },
      { note: { $empty: true }, created_at: { $gte: { $now: true, addDays: -30 }, $lt: new Date() } },
    ];
    expect(right).toHaveLength(6);
    compiled(
      // @ts-expect-error no such field
      { quantty: 1 } satisfies AppWhere<'pin_move'>,
      // @ts-expect-error not an option
      { kind: 'reciept' } satisfies AppWhere<'pin_move'>,
      // @ts-expect-error not an option, in a list
      { kind: { $in: ['reciept'] } } satisfies AppWhere<'pin_move'>,
      // @ts-expect-error no such field of the related record
      { batch: { expires: null } } satisfies AppWhere<'pin_move'>,
      // @ts-expect-error no such field, inside a combinator
      { $or: [{ quantty: 1 }] } satisfies AppWhere<'pin_move'>,
      // @ts-expect-error no such operator
      { quantity: { $gtt: 1 } } satisfies AppWhere<'pin_move'>,
    );
  });

  it('checks reads, writes and what they answer', () => {
    compiled(async (api: BodyApi) => {
      const moves = api.object('pin_move');
      const [row] = await moves.find({
        where: { kind: 'issue' },
        fields: ['id', 'quantity'],
        orderBy: [{ field: 'created_at', order: 'desc' }],
        limit: 10,
      });
      expectTypeOf(row).toEqualTypeOf<MoveRow>();
      // @ts-expect-error no such field on the row
      void row.quantty;
      // @ts-expect-error no such column to read
      await moves.find({ fields: ['quantty'] });
      // @ts-expect-error no such column to sort by
      await moves.find({ orderBy: [{ field: 'quantty' }] });
      // @ts-expect-error a misspelled option of the query
      await moves.find({ filters: { kind: 'issue' } });

      const expanded = await moves.findOne({ where: { id: 'x' }, expand: { batch: { fields: ['code'] } } });
      const batch = expanded?.batch;
      if (batch && typeof batch === 'object') expectTypeOf(batch.code).toEqualTypeOf<string>();
      // The type a variable already has does not decide what a query expands.
      let kept = await moves.findOne({ where: { id: 'x' } });
      kept = kept && (await moves.findOne({ where: { id: kept.id } }));
      // An object named by a value of type `any` is untyped, not every object at once.
      const anyName: any = 'pin_move';
      void (await api.object(anyName).find({ where: { anything: 1 }, fields: ['anything'] }))[0].anything;
      // @ts-expect-error not a reference field
      await moves.find({ expand: { note: {} } });

      await moves.aggregate({
        where: { posted: true },
        groupBy: ['kind', { field: 'created_at', dateGranularity: 'month' }],
        aggregations: [{ function: 'sum', field: 'quantity', alias: 'units' }],
      });
      // @ts-expect-error no such column to add up
      await moves.aggregate({ aggregations: [{ function: 'sum', field: 'quantty', alias: 'units' }] });

      expectTypeOf(await moves.insert({ kind: 'issue' })).toEqualTypeOf<MoveRow>();
      expectTypeOf(await moves.insert([{ kind: 'issue' }])).toEqualTypeOf<MoveRow[]>();
      expectTypeOf(await moves.update({ id: 'x', quantity: 1 })).toEqualTypeOf<MoveRow | null>();
      expectTypeOf(await moves.update({ posted: true }, { where: { kind: 'issue' }, multi: true })).toEqualTypeOf<number | MoveRow | null>();
      await moves.update({ id: 'x' }, { increment: { quantity: { by: -3, min: 0 } }, expect: { posted: false } });
      // @ts-expect-error not a field that holds a number
      await moves.update({ id: 'x' }, { increment: { note: { by: 1 } } });
      // @ts-expect-error no such field to compare
      await moves.update({ id: 'x' }, { expect: { quantty: 1 } });
      // @ts-expect-error an amount is added to one record, not to a list
      await moves.update({}, { where: { kind: 'issue' }, multi: true, increment: { quantity: { by: 1 } } });
      // @ts-expect-error no such key
      await moves.insert({ quantty: 1 });
      // @ts-expect-error a computed field is not written
      await moves.insert({ total: 1 });
      // @ts-expect-error not an option
      await moves.updateById('x', { kind: 'reciept' });

      const each = await moves.updateEach([
        { where: { id: 'x', quantity: { $gte: 3 }, batch: { expires_on: null } }, data: { quantity: 2 } },
        { where: { id: 'y' }, data: { kind: 'issue', note: null } },
      ]);
      expectTypeOf(each).toEqualTypeOf<{ changed: number; unchanged: number[] }>();
      // @ts-expect-error an entry names one record by `id`
      await moves.updateEach([{ where: { kind: 'issue' }, data: { quantity: 1 } }]);
      // @ts-expect-error one record, not a condition on the id
      await moves.updateEach([{ where: { id: { $in: ['x', 'y'] } }, data: { quantity: 1 } }]);
      // @ts-expect-error no such field in the condition
      await moves.updateEach([{ where: { id: 'x', quantty: 1 }, data: { quantity: 1 } }]);
      // @ts-expect-error no such key to write
      await moves.updateEach([{ where: { id: 'x' }, data: { quantty: 1 } }]);
      // @ts-expect-error a computed field is not written
      await moves.updateEach([{ where: { id: 'x' }, data: { total: 1 } }]);
      // @ts-expect-error the record is named in `where` alone
      await moves.updateEach([{ where: { id: 'x' }, data: { id: 'x', quantity: 1 } }]);
      // @ts-expect-error the same, in a row that was read
      await moves.updateEach([{ where: { id: 'x' }, data: { ...{ id: 'x', kind: 'issue' as const }, quantity: 1 } }]);
      // A platform object: its rows are untyped.
      await api.object('sys_user').updateEach([{ where: { id: 1, anything: 1 }, data: { anything: 2 } }]);
      // @ts-expect-error the record is named in `where` alone, for an untyped object too
      await api.object('sys_user').updateEach([{ where: { id: 1 }, data: { id: 1, anything: 2 } }]);
      await moves.delete({ where: { id: 'x' }, expect: { posted: false } });
      // @ts-expect-error no such field to compare
      await moves.delete({ where: { id: 'x' }, expect: { quantty: 1 } });
      // @ts-expect-error a condition on the stored values is for one record
      await moves.delete({ where: { kind: 'issue' }, multi: true, expect: { posted: false } });
      // @ts-expect-error a callback does not cross into the sandbox's host
      await moves.update({ id: 'x' }, { onNotice: () => {} });
      // @ts-expect-error no such field in the condition
      await moves.delete({ where: { quantty: 1 }, multi: true });

      // Known limit: a row built with a spread is not checked for an unknown key.
      const source: AppRecordWrite<'pin_move'> = { kind: 'issue' };
      await moves.insert({ ...source, ...{ quantty: 1 } });

      await api.transaction(async (tx, info) => {
        expectTypeOf(info.owned).toEqualTypeOf<boolean>();
        // @ts-expect-error the api of a transaction is typed the same
        tx.object('pin_mvoe');
      }, { require: true });
    });
    expect(true).toBe(true);
  });
});

/**
 * The functions an app's code shares: `packages/cli/test/generate-types-app-objects.test.ts`
 * compiles the same shapes with an empty map.
 */
describe('a shared function', () => {
  it('takes any object name of the app', () => {
    compiled(async (api: BodyApi, name: AppObjectName, id: string, field: string, row: Record<string, unknown>) => {
      const repo = api.object(name);
      const rows = await repo.find({ where: { id: { $in: [id] } }, fields: ['id'], limit: 1 });
      expectTypeOf(rows[0].id).toEqualTypeOf<string>();
      expectTypeOf((await repo.findOne({ where: { id } }))?.id).toEqualTypeOf<string | undefined>();
      expectTypeOf((await repo.insert({ id })).id).toEqualTypeOf<string>();
      expectTypeOf((await repo.update({ id }))?.id).toEqualTypeOf<string | undefined>();
      await repo.find({ where: { [field]: 1 } });
      await repo.insert(row);
      await repo.updateEach([{ where: { id }, data: row }]);
      // @ts-expect-error a field that only some of the objects have
      void rows[0].quantity;
    });
    expect(true).toBe(true);
  });

  it('passes a typed row, a typed condition and a typed answer through for one object', () => {
    async function store<O extends AppObjectName>(api: BodyApi, name: O, row: AppRecordWrite<O>): Promise<AppRecord<O>> {
      return api.object(name).insert(row);
    }
    async function read<O extends AppObjectName>(api: BodyApi, name: O, where: AppWhere<O>, fields: AppFieldName<O>[]) {
      return api.object(name).find({ where, fields });
    }
    async function byId<O extends AppObjectName>(api: BodyApi, name: O, ids: string[]) {
      const rows = await api.object(name as AppObjectName).find({ where: { id: { $in: ids } } });
      return new Map(rows.map((row) => [row.id, row as AppRecord<O>]));
    }
    compiled(async (api: BodyApi) => {
      expectTypeOf(await store(api, 'pin_move', { kind: 'issue' })).toEqualTypeOf<MoveRow>();
      expectTypeOf(await read(api, 'pin_batch', { code: 'B1' }, ['code'])).toEqualTypeOf<BatchRow[]>();
      expectTypeOf((await byId(api, 'pin_batch', ['x'])).get('x')).toEqualTypeOf<BatchRow | undefined>();
      // @ts-expect-error no such field on that object
      await store(api, 'pin_batch', { kind: 'issue' });
    });
    expect(true).toBe(true);
  });
});
