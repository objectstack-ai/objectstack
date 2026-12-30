// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx.api.object(X).delete(id)` in a sandboxed body can never delete, and the
 * publish gate says so (`body-delete-options-invalid`).
 *
 * The rule is an `error`, so it may name only calls no run can make succeed.
 * Each shape below is therefore run and judged in the same case, on the action
 * face and the hook face alike: a real `ObjectQL` on a real better-sqlite3
 * `SqlDriver`, behind the real `QuickJSScriptRunner` and body factories, beside
 * the runtime publish gate's verdict on the same source. What is reported
 * throws and deletes no row; what is left alone deletes, except
 * `delete({ id, multi: true })` with a null id: the engine refuses that call,
 * and the rule does not report it.
 *
 * The last case reads the verdict an MCP or Studio author is shown, through the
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
import type { EngineDeleteOptions } from '@objectstack/spec/data';
import { actionBodyRunnerFactory, hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const RULE = 'body-delete-options-invalid';
const text = (name: string) => ({ type: 'text', name, label: name });
const LEAVE = { name: 'bdoi_leave', label: 'Leave', sharingModel: 'private', fields: { name: text('name') } };
const NOTE = { name: 'bdoi_note', label: 'Note', sharingModel: 'private', fields: { title: text('title'), leave_id: text('leave_id') } };
const SYS = { context: { isSystem: true } } as const;
type Face = 'action' | 'hook';

describe('delete(id) in a sandboxed body', () => {
  let cleanup: Array<() => unknown> = [];
  afterEach(async () => {
    for (const step of cleanup.reverse()) await step();
    cleanup = [];
  });

  /** An engine holding the leaves A, B and C; `id` is A's. */
  async function boot(extra: unknown[] = []) {
    const dir = mkdtempSync(join(tmpdir(), 'os-body-delete-options-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    await driver.initObjects([LEAVE, NOTE, ...extra] as any[]);
    const engine = new ObjectQL();
    cleanup.push(() => engine.destroy());
    engine.registerDriver(driver as any, true);
    await engine.init();
    for (const o of [LEAVE, NOTE, ...extra]) engine.registry.registerObject(o as any);
    const row = (await engine.insert('bdoi_leave', { name: 'A' }, SYS)) as { id: string };
    for (const name of ['B', 'C']) await engine.insert('bdoi_leave', { name }, SYS);
    return { engine, id: row.id };
  }

  /** A body that deletes with `args`; the hook face reads the record's id off the row that ran it. */
  const sourceOf = (args: string, face: Face = 'action') => {
    const ref = face === 'action' ? 'ctx.recordId' : 'ctx.input.leave_id';
    return [
      `const id = ${ref}; const row = { id: ${ref}, leave_id: ${ref} }; const none = null;`,
      `const withId = { where: { id: ${ref} } }; let rowId = ${ref}; (rowId) = { where: { id: ${ref} } };`,
      `const filters = { byId: { where: { id: ${ref} } } }; filters.leaveId = { where: { id: ${ref} } };`,
      `await ctx.api.object('bdoi_leave').delete(${args});`,
    ].join('\n');
  };
  const body = (source: string) => ({ language: 'js', source, capabilities: ['api.write'] });
  const itemOf = (face: Face, source: string) =>
    face === 'action'
      ? { name: 'bdoi_drop', label: 'Drop', objectName: 'bdoi_leave', type: 'script', body: body(source) }
      : { name: 'bdoi_sweep', object: 'bdoi_note', events: ['afterInsert'], body: body(source) };

  /** Whether the publish gate reports the rule on the body. */
  const reported = (face: Face, source: string): boolean =>
    runRuntimeAuthoringRules({ type: face, item: itemOf(face, source) as any, context: { objects: [LEAVE, NOTE] } }).errors.some((e) => e.rule === RULE);

  /** Runs the body; the thrown refusal, or `null` when it completed. */
  async function run(face: Face, engine: ObjectQL, id: string, source: string): Promise<Error | null> {
    const item = itemOf(face, source) as any;
    const settled = (run: Promise<unknown>) => run.then(() => null, (e: Error) => e);
    if (face === 'action') {
      const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'bdoi' })(item);
      return settled(handler!({ recordId: id, record: {}, executionContext: { userId: 'u_bdoi', isSystem: true } }));
    }
    const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'bdoi' });
    bindHooksToEngine(engine, [item], { packageId: 'bdoi', bodyRunner });
    return settled(engine.insert('bdoi_note', { title: 'T', leave_id: id }, SYS));
  }
  const left = async (engine: ObjectQL) =>
    ((await engine.find('bdoi_leave', SYS)) as Array<{ name: string }>).map((r) => r.name).sort().join('');

  /** Runs and judges `args` on both faces, each on its own engine. */
  async function onBothFaces(args: string) {
    const answers = [];
    for (const face of ['action', 'hook'] as const) {
      const { engine, id } = await boot();
      const source = sourceOf(args, face);
      answers.push({ face, reported: reported(face, source), threw: (await run(face, engine, id, source)) instanceof Error, left: await left(engine) });
    }
    return answers;
  }
  const both = (answer: { reported: boolean; threw: boolean; left: string }) => [{ face: 'action', ...answer }, { face: 'hook', ...answer }];

  it.each([
    ['a record id', 'id'],
    ['a record id by its path', 'row.id'],
    ['a record id by a path the body set to an id', 'row.leave_id'],
    ['an id literal', `'rec_1'`],
    ['an empty id', `''`],
    ['a number, which leaves no option at all', '5'],
    ['an id, and a second argument', `id, { reason: 'x' }`],
    ['an id, and the right options second', 'id, { where: { id } }'],
    ['a number, and a bulk delete second', '5, { multi: true }'],
    ['the id as an option', '{ id }'],
    ['the same, null at run time', '{ id: none }'],
    ['another field as an option', `{ name: 'A' }`],
    ['a list', '[id]'],
    ['an empty list', '[]'],
    ['no argument', ''],
    ['no option', '{}'],
    ['an option that names no record', `{ timezone: 'UTC' }`],
    ['a value that is never null, beside `where`', `{ where: { id }, reason: 'x' }`],
    ['a value that is never null, beside `multi`', `{ id: 'x', multi: true }`],
    ['a filter with no id, and no `multi`', `{ where: { name: 'A' } }`],
    ['the same under the `filter` alias', `{ filter: { name: 'A' } }`],
    ['an id inside `$and`, and no `multi`', '{ where: { $and: [{ id }] } }'],
    ['an empty filter, and no `multi`', '{ where: {} }'],
  ])('reported, and it never deletes: %s', async (_shape, args) => {
    expect(await onBothFaces(args)).toEqual(both({ reported: true, threw: true, left: 'ABC' }));
  }, 30_000);

  it.each([
    ['the id in `where`', '{ where: { id } }'],
    ['the `filter` alias of `where`', '{ filter: { id } }'],
    ['a list of ids', '{ where: { id: { $in: [id] } }, multi: true }'],
    ['another filter, with `multi`', `{ where: { name: 'A' }, multi: true }`],
    ['a stray key that is null at run time', '{ where: { id }, note: none }'],
    ['a bracket in a regular expression', `{ where: { name: 'A}'.replace(/\\}/g, ''), id: { $in: [id] } }, multi: true }`],
    ['a second argument, which nothing reads', '{ where: { id } }, { reason: 1 }'],
    ['the options held in a name spelled like an id', 'withId'],
    ['the same, and a second argument', 'withId, { note: 1 }'],
    ['the same, assigned to the name in parentheses', 'rowId'],
    ['the options held in a member spelled like an id', 'filters.byId'],
    ['the same, assigned to the member', 'filters.leaveId'],
  ])('left alone, and it deletes the one record: %s', async (_shape, args) => {
    expect(await onBothFaces(args)).toEqual(both({ reported: false, threw: false, left: 'BC' }));
  }, 30_000);

  // With no condition beside it, a nullish stray key on a `multi: true` delete is refused, not read as every row.
  it('left alone, and the engine refuses it: a misplaced id that is null, beside `multi`', async () => {
    const args = '{ id: none, multi: true }';
    expect(await onBothFaces(args)).toEqual(both({ reported: false, threw: true, left: 'ABC' }));
    for (const face of ['action', 'hook'] as const) {
      const { engine, id } = await boot();
      const refusal = await run(face, engine, id, sourceOf(args, face));
      expect(refusal, face).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
      expect(refusal?.message, face).toContain(`'id' is null on a multi: true delete`);
    }
  }, 30_000);

  it('reports no key the engine lists as legal for delete', async () => {
    const { engine } = await boot();
    // Deliberately off the contract: the engine's own refusal lists what it takes.
    const offContract = { bdoi_no_such_option: 1, ...SYS } as unknown as EngineDeleteOptions;
    const refusal = await engine.delete('bdoi_leave', offContract).then(() => '', (e: Error) => e.message);
    const legal = /Legal keys for delete: ([^.]+)\./.exec(refusal)?.[1].split(', ') ?? [];
    expect(legal).toContain('where');
    const beside = (key: string) => reported('action', sourceOf(key === 'where' ? '{ where: { id } }' : `{ where: { id }, ${key}: 1 }`));
    expect(legal.filter(beside)).toEqual([]);
    expect(beside('bdoi_no_such_option')).toBe(true);
  }, 30_000);

  it('the verdict on a stored draft: not publishable with the wrong form, publishable with the right one', async () => {
    const { engine } = await boot([SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject]);
    const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map([['objectql', engine]]) as any);
    const packageId = 'com.qa.bdoi';
    await protocol.installPackage({ manifest: { id: packageId, name: 'bdoi', version: '1.0.0', type: 'app', namespace: 'bdoi' } });
    const verdict = async (type: Face, args: string) => {
      const item = itemOf(type, sourceOf(args, type));
      await protocol.saveMetaItem({ type, name: item.name, item, packageId, mode: 'draft' });
      const { refusals } = await protocol.draftPublishJudgement({ type, name: item.name, packageId });
      return refusals.map((r: { rule?: string }) => r.rule);
    };
    for (const face of ['action', 'hook'] as const) {
      for (const wrong of ['id', 'id, { reason: 1 }', '{ id }']) expect(await verdict(face, wrong), `${face} ${wrong}`).toEqual([RULE]);
      expect(await verdict(face, '{ where: { id } }'), face).toEqual([]);
    }
  }, 30_000);
});
