// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32500] May the lines one save creates be stored with one insert
 * (`rowsSavedTogether`), and does each row of such an insert report to its own
 * caller (`listenersOfRow`)? That the two ways store and answer the same is
 * pinned through `POST /batch`, in `packages/rest`.
 */

import { describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { SchemaRegistry } from './registry.js';

const quiet: any = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };

type Fields = Record<string, Record<string, unknown>>;

/** A document with a total of its lines, and the lines. */
function engineOf(line: Fields = {}, doc: Record<string, unknown> = {}) {
  let stored = 0;
  const driver: any = {
    name: 'capture', version: '1.0.0', supports: {},
    async connect() {}, async disconnect() {}, async syncSchema() {},
    async find() { return []; }, async findOne() { return null; }, async count() { return 0; },
    async create(_object: string, data: any) { return { ...data, id: `r${(stored += 1)}` }; },
    async bulkCreate(object: string, rows: any[]) { return Promise.all(rows.map((row) => driver.create(object, row))); },
    async update(_object: string, id: any, data: any) { return { ...data, id }; },
    async delete() { return true; },
  };
  const engine = new ObjectQL({ registry: new SchemaRegistry({ multiTenant: false }), logger: quiet } as any);
  engine.registerDriver(driver, true);
  engine.registry.registerObject({
    name: 'doc', label: 'Document',
    fields: { total: { type: 'summary', label: 'Total', summaryOperations: { object: 'line', field: 'amount', function: 'sum' } } },
    ...doc,
  } as any, 'test', 'test');
  engine.registry.registerObject({
    name: 'line', label: 'Line',
    fields: {
      doc: { type: 'master_detail', label: 'Document', reference: 'doc' },
      product: { type: 'text', label: 'Product' },
      amount: { type: 'number', label: 'Amount' },
      ...line,
    },
  } as any, 'test', 'test');
  return engine;
}

const body = (...capabilities: string[]) => ({ language: 'js', source: 'return;', capabilities });
const refusedAbove = (field: string) => ({
  validations: [{ type: 'cross_field', name: 'cap', message: 'Too much.', condition: `record.${field} > 100`, fields: [field] }],
});

/** The answer for `line` with one app hook on it. */
function withHook(engine: ObjectQL, hook: Record<string, unknown>, event = 'beforeInsert', object = 'line') {
  engine.registerHook(event, async () => {}, { object, meta: { name: 'h', object, events: [event], ...hook } } as any);
  return engine.rowsSavedTogether('line');
}

describe('rowsSavedTogether', () => {
  it('names the parents of an object nothing depends on the order of', () => {
    expect(engineOf().rowsSavedTogether('line')).toEqual(['doc']);
    expect(engineOf().rowsSavedTogether('no_such_object')).toBeUndefined();
  });

  it('an app hook that could look for the row before keeps them one by one', () => {
    for (const hook of [{ body: body('api.read') }, { body: body('log', 'api.write') }, { handler: 'inProcess' }, { body: { language: 'js', source: 'return;' } }]) {
      expect(withHook(engineOf(), hook)).toBeUndefined();
    }
    // `ctx.dispatch` numbers the rows of one insert: every one is the first when they are stored by themselves.
    expect(withHook(engineOf(), { body: { ...body('log'), source: 'ctx.input.product = String(ctx.dispatch.index);' } })).toBeUndefined();
    expect(withHook(engineOf(), { body: body('log') })).toEqual(['doc']);
    expect(withHook(engineOf(), { body: { language: 'expression', source: '1' } })).toEqual(['doc']);
    expect(withHook(engineOf(), { body: body('api.write') }, 'beforeUpdate')).toEqual(['doc']);
  });

  it('so does every app hook that runs after a row is stored, an async one too', () => {
    expect(withHook(engineOf(), { body: body('log') }, 'afterInsert')).toBeUndefined();
    expect(withHook(engineOf(), { body: body('api.write'), async: true }, 'afterInsert')).toBeUndefined();
  });

  it('a hook of the save whose second run would be seen keeps them one by one', () => {
    const beside = (hook: Record<string, unknown> | undefined, event = 'beforeInsert', action: 'create' | 'update' = 'create') => {
      const engine = engineOf();
      engine.registerHook(event, async () => {}, { object: 'doc', ...(hook ? { meta: { name: 'h', object: 'doc', events: [event], ...hook } } : {}) } as any);
      return engine.rowsSavedTogether('line', [{ object: 'doc', action }]);
    };
    expect(beside({ handler: 'inProcess' })).toBeUndefined();
    expect(beside({ body: body('log', 'email.send') }, 'afterInsert')).toBeUndefined();
    expect(beside(undefined)).toBeUndefined();
    expect(beside(undefined, 'afterInsert')).toBeUndefined();
    // The roll-up of the lines updates the document.
    expect(withHook(engineOf(), { handler: 'inProcess' }, 'beforeUpdate', 'doc')).toBeUndefined();
    expect(withHook(engineOf(), { body: body('email.send') })).toBeUndefined();
    // What it did is rolled back, or it runs once: after the commit, or not in this save.
    expect(beside({ body: body('log', 'api.write', 'crypto.uuid') })).toEqual(['doc']);
    expect(beside({ body: body('email.send'), async: true }, 'afterInsert')).toEqual(['doc']);
    expect(beside({ body: body('email.send') }, 'beforeInsert', 'update')).toEqual(['doc']);
  });

  it('so does one it reaches: a hook that writes other records runs theirs', () => {
    const reaches = (own: string, there: Record<string, unknown> | undefined, elsewhere = 'log_entry') => {
      const engine = engineOf();
      const on = (object: string, hook: Record<string, unknown> | undefined) => engine.registerHook('beforeInsert', async () => {}, { object, ...(hook ? { meta: { name: object, object, events: ['beforeInsert'], ...hook } } : {}) } as any);
      on('doc', { body: body(own) });
      on(elsewhere, there);
      return engine.rowsSavedTogether('line', [{ object: 'doc', action: 'create' }]);
    };
    expect(reaches('api.write', { handler: 'inProcess' })).toBeUndefined();
    expect(reaches('api.write', { body: body('email.send') })).toBeUndefined();
    expect(reaches('api.write', { body: body('api.write') })).toEqual(['doc']);
    // One in code, registered by name: a flow that runs before the save. The platform's, on its own objects, is not asked.
    expect(reaches('api.write', undefined)).toBeUndefined();
    expect(reaches('api.write', undefined, 'sys_log')).toEqual(['doc']);
    expect(reaches('api.read', { handler: 'inProcess' })).toEqual(['doc']);
  });

  it('a kernel package\'s code hook on its own object is not asked, whatever the object is called', () => {
    // The hosted AI service guards `ai_conversations` in code. HotCRM's lines, whose hooks write other records, went one by one there.
    const reached = (scope: string | undefined, object = 'ai_conversations') => {
      const engine = engineOf();
      if (scope) engine.registry.installPackage({ id: 'com.example.ai', name: 'AI', version: '1.0.0', type: 'plugin', scope } as any, 'code' as any);
      engine.registry.registerObject({ name: 'ai_conversations', label: 'Conversation', fields: { title: { type: 'text', label: 'Title' } } } as any, 'com.example.ai');
      engine.registerHook('beforeInsert', async () => {}, { object: 'doc', meta: { name: 'h', object: 'doc', events: ['beforeInsert'], body: body('api.write') } } as any);
      engine.registerHook('beforeInsert', async () => {}, { object: ['sys_log', object], packageId: 'com.example.ai' } as any);
      return engine.rowsSavedTogether('line', [{ object: 'doc', action: 'create' }]);
    };
    expect(reached('system')).toEqual(['doc']);
    expect(reached('cloud')).toEqual(['doc']);
    // An app's object, one of a package nobody installed, and a kernel package's hook on an app's object still count.
    expect(reached('project')).toBeUndefined();
    expect(reached(undefined)).toBeUndefined();
    expect(reached('system', 'line_note')).toBeUndefined();
  });

  it('inside an open transaction the caller could not take a refused save back', async () => {
    const engine = engineOf();
    (engine as any).txStore.run({ transaction: {} }, () => { expect(engine.rowsSavedTogether('line')).toBeUndefined(); });
    expect(engine.rowsSavedTogether('line')).toEqual(['doc']);
  });

  it('one such hook is enough', () => {
    const engine = engineOf();
    withHook(engine, { body: body('log') });
    expect(withHook(engine, { body: body('api.read') })).toBeUndefined();
  });

  it('a hook or a middleware registered in code for the object by name does too', () => {
    const hooked = engineOf();
    hooked.registerHook('afterInsert', async () => {}, { object: 'line' } as any);
    expect(hooked.rowsSavedTogether('line')).toBeUndefined();
    const wrapped = engineOf();
    wrapped.registerMiddleware(async (_ctx: any, next: any) => next(), { object: 'line' } as any);
    expect(wrapped.rowsSavedTogether('line')).toBeUndefined();
  });

  it('so do a rule that reads the total and a computed field of the line that does', () => {
    expect(engineOf({}, refusedAbove('total')).rowsSavedTogether('line')).toBeUndefined();
    const share = { type: 'formula', label: 'Share', expression: { dialect: 'cel', source: 'record.amount / record.doc.total' } };
    expect(engineOf({ share }).rowsSavedTogether('line')).toBeUndefined();
  });
});

describe('rowsSavedTogether: a hook with `batch: true`', () => {
  const batch = { batch: true, body: body('api.read', 'api.write') };

  it('keeps nothing one by one, on either event; another hook of the app still does', () => {
    expect(withHook(engineOf(), batch)).toEqual(['doc']);
    expect(withHook(engineOf(), batch, 'afterInsert')).toEqual(['doc']);
    expect(withHook(engineOf(), { batch: true })).toEqual(['doc']); // in process
    // One that may write other records reaches the hooks of those.
    const reaching = engineOf();
    withHook(reaching, { handler: 'inProcess' }, 'beforeInsert', 'log_entry');
    expect(withHook(reaching, batch)).toBeUndefined();
    expect(withHook(reaching, { batch: true })).toBeUndefined();
    const engine = engineOf();
    withHook(engine, batch);
    expect(withHook(engine, { body: body('api.read') })).toBeUndefined();
  });

  it('lifts a rule of the parent that reads the total, not one of the line or of another object', () => {
    expect(withHook(engineOf({}, refusedAbove('total')), batch)).toEqual(['doc']);
    expect(withHook(engineOf({}, { fields: { total: { type: 'summary', label: 'Total', max: 100, summaryOperations: { object: 'line', field: 'amount', function: 'sum' } } } }), batch)).toEqual(['doc']);
    const locked = { type: 'number', label: 'Extra', readonlyWhen: 'parent.total > 100' };
    expect(withHook(engineOf({ locked }), batch)).toBeUndefined();
    const other = engineOf();
    other.registry.registerObject({
      name: 'memo', label: 'Memo', fields: { doc: { type: 'lookup', label: 'Document', reference: 'doc' } }, ...refusedAbove('doc.total'),
    } as any, 'test', 'test');
    expect(withHook(other, batch)).toBeUndefined();
  });

  it('answers for an object without one as before', () => {
    const engine = engineOf({}, refusedAbove('total'));
    engine.registerHook('beforeInsert', async () => {}, { object: 'doc', meta: { name: 'h', object: 'doc', events: ['beforeInsert'], ...batch } } as any);
    expect(engine.rowsSavedTogether('line')).toBeUndefined();
  });
});

describe('insert: listenersOfRow', () => {
  const locked = { amount: { type: 'number', label: 'Amount', readonly: true } };

  it('tells each row its own dropped fields, and the write\'s own listener nothing', async () => {
    const heard: unknown[] = [];
    const all: unknown[] = [];
    await engineOf(locked).insert('line', [{ product: 'a', amount: 1 }, { product: 'b' }, { product: 'c', amount: 3 }], {
      onFieldsDropped: (drop) => all.push(drop),
      listenersOfRow: (index: number) => ({ onFieldsDropped: (drop) => heard.push([index, drop.fields]) }),
    });
    expect(heard).toEqual([[0, ['amount']], [2, ['amount']]]);
    expect(all).toEqual([]);
  });

  it('gives each row\'s hooks its own notice listener', async () => {
    const engine = engineOf();
    engine.registerHook('afterInsert', async (ctx: any) => { ctx.input.options.onNotice?.({ message: ctx.result.product }); }, { object: 'line' } as any);
    const heard: unknown[] = [];
    await engine.insert('line', [{ product: 'a' }, { product: 'b' }], {
      listenersOfRow: (index: number) => ({ onNotice: (notice: any) => heard.push([index, notice.message]) }),
    } as any);
    expect(heard).toEqual([[0, 'a'], [1, 'b']]);
  });

  it('is not read for one record', async () => {
    const all: unknown[] = [];
    await engineOf(locked).insert('line', { product: 'a', amount: 1 }, {
      onFieldsDropped: (drop) => all.push(drop.fields),
      listenersOfRow: () => { throw new Error('asked'); },
    });
    expect(all).toEqual([['amount']]);
  });
});
