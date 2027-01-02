// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#48213] Which bodies hold records, which of them a database refuses, and the one note where the database is not known. */

import { describe, expect, it } from 'vitest';
import {
  HELD_READ_NEEDS_DATABASE,
  HELD_READ_UNSUPPORTED,
  heldReadFindings,
  heldReadSupportIn,
  holdingBodies,
  validateHeldReads,
  type HeldReadSupport,
} from './held-read-support.js';

const PLAIN = "const o = await ctx.api.object('sale_order').findOne({ where: { id: ctx.input.order }, lockRows: true });";
const IN_TX = `await ctx.api.transaction(async (tx) => {
  const o = await tx.object('sale_order').findOne({ where: { id: ctx.input.order }, lockRows: true });
  await tx.object('sale_order_line').insert({ order: o.id });
});`;

const js = (source: string) => ({ language: 'js', source, capabilities: ['api.read', 'api.write'] });
const action = (source: string, name = 'add_line') => ({ name, type: 'script', body: js(source) });
const hook = (source: string, events: string[], name = 'guard') => ({ name, object: 'sale_order_line', events, body: js(source) });
const objectsOf = (source: string) => holdingBodies({ actions: [action(source)] }).flatMap((b) => b.objects);
const judge = (stack: unknown, support: HeldReadSupport | undefined) => heldReadFindings(holdingBodies(stack), () => support);

describe('the held reads of a body', () => {
  it.each([
    ['a read on ctx.api', PLAIN],
    ['a read on the callback parameter', IN_TX],
    ['a callback with no parentheses', "await ctx.api.transaction(async tx => tx.object('sale_order').find({ lockRows: true }));"],
    ['a function callback', "await ctx.api.transaction(async function (tx) { await tx.object('sale_order').find({ lockRows: true }); });"],
    ['a handle', "const orders = ctx.api.object('sale_order');\nawait orders.find({ where: {}, lockRows: true });"],
    ['an alias', "const { api } = ctx;\nawait api.object(\"sale_order\").find({ lockRows: true });"],
  ])('finds %s', (_, source) => expect(objectsOf(source)).toEqual(['sale_order']));

  it.each([
    ['lockRows: false', "await ctx.api.object('sale_order').find({ lockRows: false });"],
    ['a comment', "// lockRows: true\nawait ctx.api.object('sale_order').find({});"],
    ['an object that is no literal', 'await ctx.api.object(ctx.input.object).find({ lockRows: true });'],
    ['options built elsewhere', "const q = { lockRows: true };\nawait ctx.api.object('sale_order').find(q);"],
    ['a parameter that is no transaction', "rows.map((tx) => tx.object('sale_order').find({ lockRows: true }));"],
  ])('does not find %s', (_, source) => expect(objectsOf(source)).toEqual([]));

  it('names only the objects whose own read holds', () => {
    expect(objectsOf(`${PLAIN}\nawait ctx.api.object('account').find({});`)).toEqual(['sale_order']);
  });

  it('reads the actions of an object, hooks and jobs, each with its path', () => {
    const stack = {
      objects: [{ name: 'sale_order', actions: [action(PLAIN)] }],
      hooks: [hook(PLAIN, ['beforeInsert'])],
      jobs: [{ name: 'nightly', body: js(IN_TX) }],
    };
    expect(holdingBodies(stack).map(({ kind, path, beforeSave, opensTransaction }) => [kind, path, beforeSave, opensTransaction])).toEqual([
      ['action', 'objects[0].actions[0].body.source', false, false],
      ['hook', 'hooks[0].body.source', true, false],
      ['job', 'jobs[0].body.source', false, true],
    ]);
  });
});

describe('what a database refuses', () => {
  const everyBody = {
    actions: [action(PLAIN, 'plain'), action(IN_TX, 'in_tx')],
    hooks: [
      hook(PLAIN, ['beforeUpdate'], 'before'), hook(IN_TX, ['beforeUpdate'], 'before_tx'),
      hook(PLAIN, ['afterUpdate'], 'after'), hook(IN_TX, ['afterUpdate'], 'after_tx'),
    ],
  };
  const named = (support: HeldReadSupport | undefined) => judge(everyBody, support).map((f) => /"(.*?)"/.exec(f.where)![1]);

  it('nothing where records can be locked, or the database is not known', () => {
    expect(named('locks')).toEqual([]);
    expect(named(undefined)).toEqual([]);
  });

  it('every body where nothing holds', () => {
    expect(named('none')).toEqual(['plain', 'in_tx', 'before', 'before_tx', 'after', 'after_tx']);
  });

  it('with short transactions only: a before* hook either way, and any other body outside ctx.api.transaction', () => {
    expect(named('short')).toEqual(['plain', 'before', 'before_tx', 'after']);
  });

  it('says what to do, by the body', () => {
    const [plain, before] = judge({ actions: [action(PLAIN)], hooks: [hook(PLAIN, ['beforeInsert'])] }, 'short');
    expect(plain).toMatchObject({ severity: 'warning', rule: HELD_READ_UNSUPPORTED, where: 'action "add_line" › body', path: 'actions[0].body.source' });
    expect(plain.hint).toContain('into one ctx.api.transaction callback');
    expect(plain.message).toContain('every time the action reaches it');
    const [after] = judge({ hooks: [hook(PLAIN, ['afterInsert'])] }, 'short');
    expect(after.message).toContain('a save of one record opens none');
    expect(before.message).toContain('before its own record is written');
    expect(before.hint).toContain('atomic batch');
    expect(before.hint).toContain('ctx.api.transaction of an action');
  });
});

describe('what an engine holds', () => {
  const engine = (supports: object, over: object = {}) => ({
    getDriverForObject: () => ({ supports }), getSchema: () => ({}), canRequireTransaction: () => true, ...over,
  });
  const answer = (host: unknown, objects: unknown[] = []) => heldReadSupportIn(host, objects)('sale_order');

  it('reads the driver of the object', () => {
    expect(answer(engine({ lockRows: true }))).toBe('locks');
    expect(answer(engine({ shortTransactions: true, lockRowsInShortTransaction: true }))).toBe('short');
    expect(answer(engine({ lockRows: false }))).toBe('none');
  });

  it('an object no transaction reaches is not held, whatever its driver can do', () => {
    expect(answer(engine({ lockRows: true }, { canRequireTransaction: () => false }))).toBe('none');
    expect(answer(engine({ lockRows: true }, { getSchema: () => ({ external: {} }) }))).toBe('none');
  });

  it('judges nothing it cannot know', () => {
    expect(answer(undefined)).toBeUndefined();
    expect(answer({ getDriverForObject: () => undefined })).toBeUndefined();
    expect(answer(engine({}, { getDriverForObject: () => { throw new Error('not connected'); } }))).toBeUndefined();
    const unregistered = engine({}, { getSchema: () => undefined });
    expect(answer(unregistered, [{ name: 'sale_order', datasource: 'warehouse' }])).toBeUndefined();
    expect(answer(unregistered, [{ name: 'sale_order' }])).toBe('none');
  });
});

describe('where the database is not known', () => {
  it('says one note for the whole stack, naming every body', () => {
    const findings = validateHeldReads({ actions: [action(PLAIN), action(IN_TX, 'close')], hooks: [hook(PLAIN, ['beforeInsert'])] });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'info', rule: HELD_READ_NEEDS_DATABASE, path: 'actions[0].body.source',
      where: 'action "add_line", action "close", hook "guard"',
    });
  });

  it('says nothing when no body holds records', () => {
    expect(validateHeldReads({ actions: [action('return 1;')] })).toEqual([]);
    expect(validateHeldReads(undefined)).toEqual([]);
  });
});
