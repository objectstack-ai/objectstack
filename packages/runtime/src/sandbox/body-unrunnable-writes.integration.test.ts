// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx.api.object(X).upsert`, `.updateMany`, `.deleteMany` and `.deleteById` in a
 * sandboxed body can never run, and the publish gate says so
 * (`body-unrunnable-write`). Neither can any write on `ctx.api` itself.
 *
 * The rule is an `error`, so it may name only calls no run can make succeed.
 * Each call is therefore run and judged in the same case, on the action face
 * and the hook face alike: a real `ObjectQL` on a real better-sqlite3
 * `SqlDriver`, behind the real `QuickJSScriptRunner` and body factories, beside
 * the runtime publish gate's verdict on the same source. What is reported
 * throws and changes no row; each form its message gives instead writes.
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
import { actionBodyRunnerFactory, hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const RULE = 'body-unrunnable-write';
const text = (name: string) => ({ type: 'text', name, label: name });
const LEAVE = { name: 'buw_leave', label: 'Leave', sharingModel: 'private', fields: { name: text('name') } };
const NOTE = { name: 'buw_note', label: 'Note', sharingModel: 'private', fields: { title: text('title'), leave_id: text('leave_id') } };
const SYS = { context: { isSystem: true } } as const;
type Face = 'action' | 'hook';
type Refusal = Error & { code?: string; status?: number; innerMessage?: string };

describe('a write method no script can run, in a sandboxed body', () => {
  let cleanup: Array<() => unknown> = [];
  afterEach(async () => {
    for (const step of cleanup.reverse()) await step();
    cleanup = [];
  });

  /** An engine holding the leaves A, B and C; `id` is A's. */
  async function boot(extra: unknown[] = []) {
    const dir = mkdtempSync(join(tmpdir(), 'os-body-unrunnable-writes-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    await driver.initObjects([LEAVE, NOTE, ...extra] as any[]);
    const engine = new ObjectQL();
    cleanup.push(() => engine.destroy());
    engine.registerDriver(driver as any, true);
    await engine.init();
    for (const o of [LEAVE, NOTE, ...extra]) engine.registry.registerObject(o as any);
    const row = (await engine.insert('buw_leave', { name: 'A' }, SYS)) as { id: string };
    for (const name of ['B', 'C']) await engine.insert('buw_leave', { name }, SYS);
    return { engine, id: row.id };
  }

  /** A body that runs `call` on a `repo` handle; the hook face reads the record's id off the row that ran it. */
  const sourceOf = (call: string, face: Face = 'action') =>
    `const id = ${face === 'action' ? 'ctx.recordId' : 'ctx.input.leave_id'};\nconst repo = ctx.api.object('buw_leave');\n${call}`;
  const body = (source: string) => ({ language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction'] });
  const itemOf = (face: Face, source: string) =>
    face === 'action'
      ? { name: 'buw_sync', label: 'Sync', objectName: 'buw_leave', type: 'script', body: body(source) }
      : { name: 'buw_sweep', object: 'buw_note', events: ['afterInsert'], body: body(source) };

  /** Whether the publish gate reports the rule on the body. */
  const reported = (face: Face, source: string): boolean =>
    runRuntimeAuthoringRules({ type: face, item: itemOf(face, source) as any, context: { objects: [LEAVE, NOTE] } }).errors.some((e) => e.rule === RULE);

  /** Runs the body; the thrown refusal, or `null` when it completed. */
  async function run(face: Face, engine: ObjectQL, id: string, source: string, ql: unknown = engine): Promise<Refusal | null> {
    const item = itemOf(face, source) as any;
    const settled = (running: Promise<unknown>) => running.then(() => null, (e: Refusal) => e);
    if (face === 'action') {
      const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: ql as any, appId: 'buw' })(item);
      return settled(handler!({ recordId: id, record: {}, executionContext: { userId: 'u_buw', isSystem: true } }));
    }
    const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'buw' });
    bindHooksToEngine(engine, [item], { packageId: 'buw', bodyRunner });
    return settled(engine.insert('buw_note', { title: 'T', leave_id: id }, SYS));
  }
  /** The leaves' names, in order. */
  const leaves = async (engine: ObjectQL) =>
    ((await engine.find('buw_leave', SYS)) as Array<{ name: string }>).map((r) => r.name).sort().join('');

  /** Runs and judges `call` on both faces, each on its own engine. */
  async function onBothFaces(call: string) {
    const answers = [];
    for (const face of ['action', 'hook'] as const) {
      const { engine, id } = await boot();
      const source = sourceOf(call, face);
      const refusal = await run(face, engine, id, source);
      answers.push({ face, reported: reported(face, source), refusal, leaves: await leaves(engine), notes: ((await engine.find('buw_note', SYS)) as unknown[]).length });
    }
    return answers;
  }

  it.each([
    ['upsert with a match key', `await repo.upsert({ id, name: 'Z' }, ['id']);`, /findOne.*update\(\{ id, … \}\).*insert\(\{ … \}\)/],
    ['upsert of a new record', `await repo.upsert({ name: 'N' });`, /findOne.*update\(\{ id, … \}\).*insert\(\{ … \}\)/],
    ['updateMany by a filter', `await repo.updateMany({ name: 'Z' }, { where: { name: 'A' } });`, /update\(\{ … \}, \{ where, multi: true \}\)/],
    ['updateMany by ids', `await repo.updateMany([{ id, name: 'Z' }]);`, /update\(\{ … \}, \{ where, multi: true \}\)/],
    ['deleteMany by a filter', `await repo.deleteMany({ where: { name: 'A' } });`, /delete\(\{ where, multi: true \}\)/],
    ['deleteMany by ids', `await repo.deleteMany([id]);`, /delete\(\{ where, multi: true \}\)/],
    ['deleteMany with the right options', `await repo.deleteMany({ where: { id }, multi: true });`, /delete\(\{ where, multi: true \}\)/],
  ])('reported, and refused with a code and the form that works: %s', async (_shape, call, form) => {
    for (const answer of await onBothFaces(call)) {
      expect(answer, answer.face).toMatchObject({ reported: true, leaves: 'ABC', notes: 0 });
      expect(answer.refusal, answer.face).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(answer.refusal?.innerMessage, answer.face).toMatch(form);
    }
  }, 30_000);

  // The sandbox installs no such name, so the refusal is the VM's own.
  it('reported, and it is not a method there: deleteById', async () => {
    for (const answer of await onBothFaces('await repo.deleteById(id);')) {
      expect(answer, answer.face).toMatchObject({ reported: true, leaves: 'ABC', notes: 0 });
      expect(answer.refusal?.message, answer.face).toContain('not a function');
    }
  }, 30_000);

  // `ctx.api` offers no write: each name of the sandbox's list, and the one it does not install. An `insert` there is
  // reported by `body-unrunnable-read`, whose own file runs it.
  it.each([
    ['update', `await ctx.api.update('buw_leave', { id, name: 'Z' });`],
    ['updateById', `await ctx.api.updateById('buw_leave', id, { name: 'Z' });`],
    ['updateEach', `await ctx.api.updateEach('buw_leave', [{ where: { id }, data: { name: 'Z' } }]);`],
    ['delete', `await ctx.api.delete('buw_leave', { where: { id } });`],
    ['updateMany', `await ctx.api.updateMany('buw_leave', { name: 'Z' }, { where: { id } });`],
    ['deleteMany', `await ctx.api.deleteMany('buw_leave', { where: { id } });`],
    ['upsert', `await ctx.api.upsert('buw_leave', { id, name: 'Z' });`],
    ['deleteById', `await ctx.api.deleteById('buw_leave', id);`],
    ['update, through a local', `const api = ctx.api; await api.update('buw_leave', { id, name: 'Z' });`],
    ['update, in a transaction', `await ctx.api.transaction(async () => { await ctx.api.update('buw_leave', { id, name: 'Z' }); });`],
  ])('reported, and ctx.api itself has no such method: %s', async (_method, call) => {
    for (const answer of await onBothFaces(call)) {
      expect(answer, answer.face).toMatchObject({ reported: true, leaves: 'ABC', notes: 0 });
      expect(answer.refusal?.message, answer.face).toContain('not a function');
    }
  }, 30_000);

  // In process `ctx.api` is this class, so an inline handler the build lowers fails there as well.
  it('the context of a handler that runs in process has none of the names either', async () => {
    const { engine } = await boot();
    const api = engine.createContext({ isSystem: true }) as unknown as Record<string, unknown>;
    for (const name of ['insert', 'update', 'updateById', 'updateEach', 'delete', 'updateMany', 'deleteMany', 'upsert', 'deleteById']) {
      expect(typeof api[name], name).toBe('undefined');
    }
    expect(typeof api.object).toBe('function');
  }, 30_000);

  // A method the body puts there itself answers, so the gate says nothing.
  it.each(['ctx.api.update = mine;', "ctx.api['update'] = mine;", 'Object.assign(ctx.api, { update: mine });'])(
    'left alone, and the method of the body answers: %s',
    async (put) => {
      for (const answer of await onBothFaces(`const mine = () => 'mine';\n${put}\nif (ctx.api.update('buw_leave') !== 'mine') throw new Error('not mine');`)) {
        expect(answer, answer.face).toMatchObject({ reported: false, refusal: null, leaves: 'ABC' });
      }
    },
    30_000,
  );

  const READ_THEN_WRITE = (name: string, to: string) =>
    `const found = await repo.findOne({ where: { name: '${name}' } });\nif (found) await repo.update({ id: found.id, name: '${to}' }); else await repo.insert({ name: '${name}' });`;

  it.each([
    ['update by id', `await repo.update({ id, name: 'Z' });`, 'BCZ'],
    ['updateById', `await repo.updateById(id, { name: 'Z' });`, 'BCZ'],
    ['updateEach', `await repo.updateEach([{ where: { id }, data: { name: 'Z' } }]);`, 'BCZ'],
    ['update by a filter, for updateMany', `await repo.update({ name: 'Z' }, { where: { name: { $in: ['A', 'B'] } }, multi: true });`, 'CZZ'],
    ['delete by a filter, for deleteMany', `await repo.delete({ where: { name: { $in: ['A', 'B'] } }, multi: true });`, 'C'],
    ['delete by id, for deleteById', 'await repo.delete({ where: { id } });', 'BC'],
    ['findOne then update, for upsert', READ_THEN_WRITE('A', 'Z'), 'BCZ'],
    ['findOne then insert, for upsert', READ_THEN_WRITE('N', 'Z'), 'ABCN'],
    // It runs, and does nothing: the method is not there to call.
    ['an optional call of deleteById', 'await repo.deleteById?.(id);', 'ABC'],
  ])('left alone, and it runs: %s', async (_shape, call, after) => {
    for (const answer of await onBothFaces(call)) {
      expect(answer, answer.face).toMatchObject({ reported: false, refusal: null, leaves: after, notes: answer.face === 'hook' ? 1 : 0 });
    }
  }, 30_000);

  // The gate does not read a transaction's own handle; the sandbox refuses it all the same.
  it('refuses the call on the handle of a transaction too', async () => {
    const call = `await ctx.api.transaction(async (tx) => { await tx.object('buw_leave').upsert({ name: 'N' }); });`;
    for (const answer of await onBothFaces(call)) {
      expect(answer, answer.face).toMatchObject({ reported: false, refusal: { code: 'VALIDATION_ERROR', status: 400 }, leaves: 'ABC', notes: 0 });
    }
  }, 30_000);

  // A body without the grant hears of the grant first, as before.
  it.each(['upsert', 'updateMany', 'deleteMany'])('%s without `api.write` is still a missing grant', async (method) => {
    const { engine, id } = await boot();
    const source = sourceOf(`await repo.${method}({ where: { id } });`);
    const item = { ...itemOf('action', source), body: { ...body(source), capabilities: [] } } as any;
    const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'buw' })(item);
    await expect(handler!({ recordId: id, record: {}, executionContext: { userId: 'u_buw', isSystem: true } })).rejects.toMatchObject({
      code: 'INSUFFICIENT_PRIVILEGES',
      status: 403,
    });
  }, 30_000);

  // A host engine with neither `createContext` nor `object` is reached through
  // `buildEngineRepoFacade`, whose `upsert` used to insert a second record.
  it('refuses the three names over a host engine that offers its bare calls only', async () => {
    const { engine, id } = await boot();
    const bare = {
      find: engine.find.bind(engine),
      insert: engine.insert.bind(engine),
      update: engine.update.bind(engine),
      delete: engine.delete.bind(engine),
    };
    for (const call of [`await repo.upsert({ name: 'N' });`, `await repo.updateMany({ name: 'Z' }, { where: { id } });`, 'await repo.deleteMany({ where: { id } });']) {
      expect(await run('action', engine, id, sourceOf(call), bare), call).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(await leaves(engine), call).toBe('ABC');
    }
    expect(await run('action', engine, id, sourceOf(`await repo.insert({ name: 'N' });`), bare)).toBeNull();
    expect(await leaves(engine)).toBe('ABCN');
  }, 30_000);

  it('the verdict on a stored draft: not publishable with each call, publishable with the right form', async () => {
    const { engine } = await boot([SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject]);
    const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map([['objectql', engine]]) as any);
    const packageId = 'com.qa.buw';
    await protocol.installPackage({ manifest: { id: packageId, name: 'buw', version: '1.0.0', type: 'app', namespace: 'buw' } });
    const verdict = async (type: Face, call: string) => {
      const item = itemOf(type, sourceOf(call, type));
      await protocol.saveMetaItem({ type, name: item.name, item, packageId, mode: 'draft' });
      const { refusals } = await protocol.draftPublishJudgement({ type, name: item.name, packageId });
      return refusals.map((r: { rule?: string }) => r.rule);
    };
    for (const face of ['action', 'hook'] as const) {
      for (const method of ['upsert', 'updateMany', 'deleteMany', 'deleteById']) {
        expect(await verdict(face, `await repo.${method}({ where: { id } });`), `${face} ${method}`).toEqual([RULE]);
      }
      for (const method of ['update', 'delete']) {
        expect(await verdict(face, `await ctx.api.${method}('buw_leave', { where: { id } });`), `${face} ctx.api.${method}`).toEqual([RULE]);
      }
      expect(await verdict(face, 'await repo.delete({ where: { id } });'), face).toEqual([]);
    }
  }, 30_000);
});
