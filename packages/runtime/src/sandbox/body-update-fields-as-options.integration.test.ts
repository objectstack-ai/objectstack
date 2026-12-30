// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx.api.object(X).update(id, { …fields })` in a sandboxed body can never
 * write, and the publish gate says so (`body-update-fields-as-options`).
 *
 * The rule is an `error`, so it may name only calls no run can make succeed.
 * Each shape below is therefore run and judged in the same case: a real
 * `ObjectQL` on a real better-sqlite3 `SqlDriver`, behind the real
 * `QuickJSScriptRunner` and body factories, beside the runtime publish gate's
 * verdict on the same source. What is reported throws and moves no row; what
 * is left alone either writes, or is not this rule's to answer.
 *
 * The last cases read the verdict an MCP or Studio author is shown, through the
 * real protocol's `draftPublishJudgement` over a stored draft.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import '../lint-root-preload.testkit.js';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { runRuntimeAuthoringRules } from '@objectstack/lint/runtime';
import { SysMetadataAuditObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import type { EngineUpdateOptions } from '@objectstack/spec/data';
import { actionBodyRunnerFactory, hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const RULE = 'body-update-fields-as-options';
const text = (name: string) => ({ type: 'text', name, label: name });
const LEAVE = { name: 'bufo_leave', label: 'Leave', sharingModel: 'private', fields: { name: text('name'), decision: text('decision') } };
const NOTE = { name: 'bufo_note', label: 'Note', sharingModel: 'private', fields: { title: text('title'), leave: text('leave') } };
const SYS = { context: { isSystem: true } } as const;

describe('update(id, { fields }) in a sandboxed body', () => {
  let cleanup: Array<() => unknown> = [];
  afterEach(async () => {
    for (const step of cleanup.reverse()) await step();
    cleanup = [];
  });

  async function boot(extra: unknown[] = []) {
    const dir = mkdtempSync(join(tmpdir(), 'os-body-update-options-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    await driver.initObjects([LEAVE, NOTE, ...extra] as any[]);
    const engine = new ObjectQL();
    cleanup.push(() => engine.destroy());
    engine.registerDriver(driver as any, true);
    await engine.init();
    for (const o of [LEAVE, NOTE, ...extra]) engine.registry.registerObject(o as any);
    const row = (await engine.insert('bufo_leave', { name: 'A', decision: 'open' }, SYS)) as { id: string };
    return { engine, id: row.id };
  }

  const sourceOf = (args: string) =>
    [
      `const id = ctx.recordId; const none = null; const withId = { id: ctx.recordId, decision: 'approved' };`,
      `let rowId = ctx.recordId; (rowId) = { id: ctx.recordId, decision: 'approved' };`,
      `globalThis.leaveId = { id: ctx.recordId, decision: 'approved' }; this.taskId = { id: ctx.recordId, decision: 'approved' };`,
      `await ctx.api.object('bufo_leave').update(${args});`,
    ].join('\n');
  const actionItem = (source: string) => ({
    name: 'bufo_decide', label: 'Decide', objectName: 'bufo_leave', type: 'script', body: { language: 'js', source, capabilities: ['api.write'] },
  });
  const hookItem = (source: string) => ({
    name: 'bufo_stamp', object: 'bufo_note', events: ['afterInsert'], body: { language: 'js', source, capabilities: ['api.write'] },
  });

  /** Whether the publish gate reports the rule on `item`. */
  const reported = (type: 'action' | 'hook', item: unknown): boolean =>
    runRuntimeAuthoringRules({ type, item: item as any, context: { objects: [LEAVE, NOTE] } }).errors.some((e) => e.rule === RULE);

  /** Runs the action on the one record; the thrown refusal, or `null` when it completed. */
  async function runAction(engine: ObjectQL, id: string, source: string): Promise<Error | null> {
    const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'bufo' })(actionItem(source) as any);
    return handler!({ recordId: id, record: {}, executionContext: { userId: 'u_bufo', isSystem: true } }).then(() => null, (e: Error) => e);
  }
  const decision = async (engine: ObjectQL) => ((await engine.find('bufo_leave', SYS)) as Array<{ decision: string }>)[0].decision;

  it.each([
    ['a field value, after a record id', `id, { decision: 'approved' }`],
    ['the same, null at run time', `id, { decision: none }`],
    ['a literal null', `id, { decision: null }`],
    ['a numeric id, null at run time', `5, { decision: none }`],
    ['fields beside a real option', `id, { decision: 'approved', multi: false }`],
    ['a value that is never null, after a data object', `{ id, name: 'Z' }, { decision: 'approved' }`],
    ['a value that is never null, beside `where`', `{ name: 'Z' }, { where: { id }, decision: 'approved' }`],
    ['the id among the options', `{ decision: 'approved' }, { id: 'x' }`],
  ])('reported, and it never writes: %s', async (_shape, args) => {
    const { engine, id } = await boot();
    expect(reported('action', actionItem(sourceOf(args)))).toBe(true);
    expect(await runAction(engine, id, sourceOf(args)), 'the call must fail the action').toBeInstanceOf(Error);
    expect(await decision(engine)).toBe('open');
  }, 30_000);

  it.each([
    ['the id in the data', `{ id, decision: 'approved' }`],
    ['the id in `where`', `{ decision: 'approved' }, { where: { id } }`],
    ['the `filter` alias of `where`', `{ decision: 'approved' }, { filter: { id } }`],
    ['a bracket in a regular expression', `{ decision: 'approved' }, { where: { id: id.replace(/\\}/g, ''), decision: { $in: ['open'] } }, multi: true }`],
    ['a data object, and a stray key that is null at run time', `{ id, decision: 'approved' }, { note: none }`],
    ['the same data object, held in a name spelled like an id', `withId, { note: ctx.input.note }`],
    ['the same, assigned to the name in parentheses', `rowId, { note: ctx.input.note }`],
    ['the same, held in a global written as `globalThis.NAME`', `leaveId, { note: ctx.input.note }`],
    ['the same, held in a global written as `this.NAME`', `taskId, { note: ctx.input.note }`],
  ])('left alone, and it writes: %s', async (_shape, args) => {
    const { engine, id } = await boot();
    expect(reported('action', actionItem(sourceOf(args)))).toBe(false);
    expect(await runAction(engine, id, sourceOf(args))).toBeNull();
    expect(await decision(engine)).toBe('approved');
  }, 30_000);

  // Under `multi: true` the engine takes a bare id as the data: a number runs to
  // the end, a string reaches the driver. So `multi` is no proof of a refusal.
  // `where: {}` says every row; without it the unset `note` is what is refused.
  it.each([
    ['a number, which does not throw', `5, { multi: true, where: {}, note: null }`, false],
    ['a string, which only the SQL driver refuses', `id, { multi: true, where: {}, note: null }`, true],
  ])('left alone, because the engine itself does not refuse a bare id under `multi`: %s', async (_shape, args, driverRefuses) => {
    const { engine, id } = await boot();
    expect(reported('action', actionItem(sourceOf(args)))).toBe(false);
    expect((await runAction(engine, id, sourceOf(args))) !== null).toBe(driverRefuses);
    expect(await decision(engine)).toBe('open');
  }, 30_000);

  it('a hook body: the call aborts the write that ran it, and is reported at the hook door', async () => {
    const { engine, id } = await boot();
    const run = async (source: string) => {
      const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'bufo' });
      bindHooksToEngine(engine, [hookItem(source) as any], { packageId: 'bufo', bodyRunner });
      return engine.insert('bufo_note', { title: 'T', leave: id }, SYS).then(() => null, (e: Error) => e);
    };
    const wrong = `await ctx.api.object('bufo_leave').update(ctx.input.leave, { decision: 'approved' });`;
    const right = `await ctx.api.object('bufo_leave').updateById(ctx.input.leave, { decision: 'approved' });`;
    expect([reported('hook', hookItem(wrong)), reported('hook', hookItem(right))]).toEqual([true, false]);
    expect(await run(wrong)).toBeInstanceOf(Error);
    expect(await decision(engine)).toBe('open');
    expect(await run(right)).toBeNull();
    expect(await decision(engine)).toBe('approved');
  }, 30_000);

  it('reports no key the engine lists as legal for update', async () => {
    const { engine, id } = await boot();
    // Deliberately off the contract: the engine's own refusal lists what it takes.
    const offContract = { bufo_no_such_option: 1, ...SYS } as unknown as EngineUpdateOptions;
    const refusal = await engine.update('bufo_leave', { id }, offContract).then(() => '', (e: Error) => e.message);
    const legal = /Legal keys for update: ([^.]+)\./.exec(refusal)?.[1].split(', ') ?? [];
    expect(legal).toContain('where');
    expect(legal.filter((key) => reported('action', actionItem(sourceOf(`{ id }, { ${key}: 1 }`))))).toEqual([]);
    expect(reported('action', actionItem(sourceOf('{ id }, { bufo_no_such_option: 1 }')))).toBe(true);
  }, 30_000);

  it('the verdict on a stored draft: not publishable with the wrong form, publishable with the right one', async () => {
    const { engine } = await boot([SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject]);
    const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map([['objectql', engine]]) as any);
    const packageId = 'com.qa.bufo';
    await protocol.installPackage({ manifest: { id: packageId, name: 'bufo', version: '1.0.0', type: 'app', namespace: 'bufo' } });
    const verdict = async (type: string, item: { name: string }) => {
      await protocol.saveMetaItem({ type, name: item.name, item, packageId, mode: 'draft' });
      const { refusals } = await protocol.draftPublishJudgement({ type, name: item.name, packageId });
      return refusals.map((r: { rule?: string }) => r.rule);
    };
    const wrong = sourceOf(`id, { decision: 'approved' }`);
    const right = sourceOf(`{ id, decision: 'approved' }`);
    expect(await verdict('action', actionItem(wrong))).toEqual([RULE]);
    expect(await verdict('action', actionItem(right))).toEqual([]);
    expect(await verdict('hook', hookItem(wrong))).toEqual([RULE]);
    expect(await verdict('hook', hookItem(right))).toEqual([]);
  }, 30_000);
});
