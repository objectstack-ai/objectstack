// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The reads of a sandboxed body that throw whatever the data is, and the
 * publish gate that says so (`body-unrunnable-read`).
 *
 * The rule is an `error`, so it may name only calls no run can make answer.
 * Each call is therefore run and judged in the same case, on the action face
 * and the hook face alike: a real `ObjectQL` on a real better-sqlite3
 * `SqlDriver`, behind the real `QuickJSScriptRunner` and body factories, beside
 * the runtime publish gate's verdict on the same source. What is reported
 * throws; each form its message gives instead, and each legal neighbour,
 * answers.
 *
 * The last case reads the verdict an MCP or Studio author is shown, through the
 * real protocol's `draftPublishJudgement` over a stored draft.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import '../lint-root-preload.testkit.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const RULE = 'body-unrunnable-read';
const text = (name: string) => ({ type: 'text', name, label: name });
const LEAVE = { name: 'bur_leave', label: 'Leave', sharingModel: 'private', fields: { name: text('name') } };
const NOTE = { name: 'bur_note', label: 'Note', sharingModel: 'private', fields: { title: text('title'), leave_id: text('leave_id') } };
const SYSTEM_OBJECTS = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject];
const SYS = { context: { isSystem: true } } as const;
type Face = 'action' | 'hook';
type Refusal = Error & { innerMessage?: string };

const NOT_A_FUNCTION = 'not a function';
const UNKNOWN_KEY = 'does not recognise option';
const WIRE_SPELLING = 'does not accept';
const NO_RECORD = 'selects no particular record';

describe('a read that always throws, in a sandboxed body', () => {
  // One engine for the file: a read leaves nothing behind, and each case checks
  // that the three leaves it reads are still the only ones.
  let engine: ObjectQL;
  let dir: string;
  let id: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-body-unrunnable-reads-'));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    await driver.initObjects([LEAVE, NOTE, ...SYSTEM_OBJECTS] as any[]);
    engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    for (const o of [LEAVE, NOTE, ...SYSTEM_OBJECTS]) engine.registry.registerObject(o as any);
    ({ id } = (await engine.insert('bur_leave', { name: 'A' }, SYS)) as { id: string });
    for (const name of ['B', 'C']) await engine.insert('bur_leave', { name }, SYS);
  });
  afterAll(async () => {
    await engine?.destroy();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The prefix a body that got its answer throws it under. */
  const ANSWER = 'answered ';
  /** A body that evaluates `call` and throws what it answered; the hook face reads the record's id off the row that ran it. */
  const sourceOf = (call: string, face: Face) =>
    `const id = ${face === 'action' ? 'ctx.recordId' : 'ctx.input.leave_id'};\nconst none = null;\nconst repo = ctx.api.object('bur_leave');\n` +
    `const got = await ${call};\nthrow new Error('${ANSWER}' + (Array.isArray(got) ? got.length + ' rows' : got === undefined ? 'nothing' : got && got.name ? got.name : JSON.stringify(got)));`;
  const itemOf = (face: Face, source: string) => {
    const body = { language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction'] };
    return face === 'action'
      ? { name: 'bur_decide', label: 'Decide', objectName: 'bur_leave', type: 'script', body }
      : { name: 'bur_sweep', object: 'bur_note', events: ['afterInsert'], body };
  };

  /** The hints the publish gate gives for the body, by this rule. */
  const hints = (face: Face, source: string): string[] =>
    runRuntimeAuthoringRules({ type: face, item: itemOf(face, source) as any, context: { objects: [LEAVE, NOTE] } })
      .errors.filter((e) => e.rule === RULE)
      .map((e) => e.hint ?? '');

  let hooks = 0;
  /** Runs the body and returns what it threw. */
  async function run(face: Face, source: string): Promise<string> {
    const item = itemOf(face, source) as any;
    const thrown = (running: Promise<unknown>) => running.then(() => 'completed', (e: Refusal) => e.innerMessage ?? e.message);
    if (face === 'action') {
      const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'bur' })(item);
      return thrown(handler!({ recordId: id, record: {}, executionContext: { userId: 'u_bur', isSystem: true } }));
    }
    const packageId = `bur${(hooks += 1)}`;
    bindHooksToEngine(engine, [{ ...item, name: packageId }], { packageId, bodyRunner: hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'bur' }) });
    try {
      return await thrown(engine.insert('bur_note', { title: 'T', leave_id: id }, SYS));
    } finally {
      engine.unregisterHooksByPackage(packageId);
    }
  }

  /** Runs and judges `call` on both faces. */
  async function onBothFaces(call: string) {
    const answers = [];
    for (const face of ['action', 'hook'] as const) {
      const source = sourceOf(call, face);
      answers.push({ face, reported: hints(face, source).length, threw: await run(face, source) });
    }
    expect(((await engine.find('bur_leave', SYS)) as Array<{ name: string }>).map((r) => r.name).sort().join('')).toBe('ABC');
    expect(await engine.find('bur_note', SYS)).toEqual([]);
    return answers;
  }

  it.each([
    ...['find', 'findOne', 'count', 'aggregate', 'query'].map((m) => [`ctx.api.${m}('bur_leave', { where: { name: 'A' } })`, NOT_A_FUNCTION]),
    [`ctx.api.insert('bur_leave', { name: 'N' })`, NOT_A_FUNCTION],
    ...['get', 'findById', 'list', 'first'].map((m) => [`repo.${m}(id)`, NOT_A_FUNCTION]),
    // A `findOne` that selects nothing, whatever its other keys hold.
    ['repo.findOne()', NO_RECORD],
    ['repo.findOne({})', NO_RECORD],
    ['repo.findOne({ id })', UNKNOWN_KEY],
    ['repo.findOne({ id: none })', NO_RECORD],
    ['repo.findOne({ limit: 1 })', NO_RECORD],
    [`repo.findOne({ fields: ['name'], context: {} })`, NO_RECORD],
    ['repo.findOne({ where: {} })', NO_RECORD],
    ['repo.findOne({ filter: {} })', NO_RECORD],
    ['repo.findOne(5)', NO_RECORD],
    [`repo.findOne('abc')`, UNKNOWN_KEY],
    ['repo.findOne([id])', UNKNOWN_KEY],
    // A key the method does not take, with a value there.
    ...['find', 'findOne', 'count', 'aggregate'].flatMap((m) => [
      [`repo.${m}({ name: 'A' })`, UNKNOWN_KEY],
      [`repo.${m}({ where: { name: 'A' }, open: true })`, UNKNOWN_KEY],
      [`repo.${m}({ where: { name: 'A' }, cursor: 'x' })`, UNKNOWN_KEY],
      [`repo.${m}('abc')`, UNKNOWN_KEY],
      [`repo.${m}(['A'])`, UNKNOWN_KEY],
    ]),
    ...['find', 'findOne'].flatMap((m) => [
      [`repo.${m}({ where: { name: 'A' }, sort: 'name' })`, WIRE_SPELLING],
      [`repo.${m}({ where: { name: 'A' }, select: ['name'] })`, WIRE_SPELLING],
      [`repo.${m}({ where: { name: 'A' }, skip: 0 })`, WIRE_SPELLING],
      [`repo.${m}({ where: { name: 'A' }, populate: ['x'] })`, WIRE_SPELLING],
    ]),
    [`repo.find({ groupBy: ['name'] })`, UNKNOWN_KEY],
    ...['count', 'aggregate'].flatMap((m) =>
      [`sort: 'name'`, `select: ['name']`, `orderBy: [{ field: 'name', order: 'asc' }]`, `fields: ['name']`, 'limit: 10', 'top: 10', 'lockRows: true', `tenantId: 'x'`].map(
        (option) => [`repo.${m}({ where: { name: 'A' }, ${option} })`, UNKNOWN_KEY],
      ),
    ),
  ])('reported, and it throws: %s', async (call, why) => {
    for (const { face, reported, threw } of await onBothFaces(call)) {
      expect(reported, face).toBe(1);
      expect(threw, face).toContain(why);
      expect(threw, face).not.toContain(ANSWER);
    }
  }, 30_000);

  it.each([
    // The forms the hints give.
    ['repo.findOne({ where: { id } })', 'A'],
    [`repo.findOne({ where: { name: 'B' } })`, 'B'],
    [`repo.findOne({ where: { name: { $ne: 'A' } }, orderBy: [{ field: 'name', order: 'asc' }] })`, 'B'],
    [`repo.findOne({ orderBy: [{ field: 'name', order: 'desc' }] })`, 'C'],
    ['repo.find({ limit: 1 })', '1 rows'],
    [`repo.find({ where: { name: 'A' } })`, '1 rows'],
    [`repo.find({ orderBy: [{ field: 'name', order: 'asc' }], fields: ['name'], offset: 1, limit: 10 })`, '2 rows'],
    [`repo.count({ where: { name: 'A' } })`, '1'],
    [`repo.aggregate({ where: { name: { $in: ['A', 'B'] } }, groupBy: ['name'], aggregations: [{ function: 'count', alias: 'total' }] })`, '2 rows'],
    // Legal neighbours of what is reported.
    [`repo.find({ filter: { name: 'A' } })`, '1 rows'],
    [`repo.findOne({ filter: { name: 'A' } })`, 'A'],
    [`repo.count({ filter: { name: 'A' } })`, '1'],
    ['repo.find()', '3 rows'],
    ['repo.find({})', '3 rows'],
    ['repo.count()', '3'],
    ['repo.aggregate()', '3 rows'],
    ['repo.find({ top: 2 })', '2 rows'],
    [`repo.findOne({ where: {}, orderBy: [{ field: 'name', order: 'desc' }] })`, 'C'],
    [`repo.findOne({ where: {}, search: 'B' })`, 'B'],
    [`repo.findOne({ search: 'B' })`, 'B'],
    [`repo.count({ search: 'B' })`, '1'],
    [`repo.find({ where: { name: 'A' }, open: null })`, '1 rows'],
    [`repo.find('')`, '3 rows'],
    ['repo.find([])', '3 rows'],
    ['repo.find([undefined])', '3 rows'],
    ['repo.find(5)', '3 rows'],
    ['repo.find({ id: none })', '3 rows'],
    [`repo.findOne({ where: { name: 'A' }, note: none })`, 'A'],
    // It runs, and does nothing: the method is not there to call.
    [`ctx.api.findOne?.('bur_leave')`, 'nothing'],
    ['repo.get?.(id)', 'nothing'],
    // Held records, in the transaction they need.
    [`ctx.api.transaction(async () => ctx.api.object('bur_leave').find({ where: { id }, lockRows: true }))`, '1 rows'],
    [`ctx.api.transaction(async () => ctx.api.object('bur_leave').findOne({ where: { id }, lockRows: true }))`, 'A'],
    // The body's own names.
    [`((ctx) => ctx.api.findOne('x'))({ api: { findOne: () => 'mine' } })`, '"mine"'],
    [`((repo) => repo.get('x'))(new Map([['x', 'mine']]))`, '"mine"'],
  ])('left alone, and it answers: %s', async (call, answer) => {
    for (const { face, reported, threw } of await onBothFaces(call)) {
      expect({ reported, threw }, face).toEqual({ reported: 0, threw: expect.stringContaining(`${ANSWER}${answer}`) });
    }
  }, 30_000);

  // It throws for one value and answers every record for another, so it is not
  // the rule's: the reading does not know which.
  it('left alone, although it throws when the id has a value: find({ id })', async () => {
    for (const { face, reported, threw } of await onBothFaces('repo.find({ id })')) {
      expect(reported, face).toBe(0);
      expect(threw, face).toContain(UNKNOWN_KEY);
    }
  }, 30_000);

  // The rule's lists of keys are the engine's: it reports none the engine takes,
  // and no key outside the engine's list is left alone.
  it.each(['find', 'findOne', 'count', 'aggregate'])('reports no key the engine lists as legal for %s, and each other one', async (method) => {
    const legal = /Legal keys for \w+: ([^.]+)\./.exec(await run('action', sourceOf(`repo.${method}({ nope: 1 })`, 'action')))?.[1].split(', ') ?? [];
    expect(legal).toContain('where');
    // Beside a `where`, so that a `findOne` selects a record.
    const reported = (key: string) => hints('action', sourceOf(`repo.${method}({ where: { id }, ${key}: 1 })`, 'action')).length > 0;
    expect(legal.filter((key) => key !== 'where' && reported(key))).toEqual([]);
    const words = ['where', 'fields', 'orderBy', 'limit', 'offset', 'search', 'searchFields', 'expand', 'groupBy', 'aggregations', 'having', 'timezone', 'tenantId', 'transaction'];
    expect(words.filter((key) => !legal.includes(key) && !reported(key))).toEqual([]);
  }, 30_000);

  it('the verdict on a stored draft: not publishable with each call, publishable with the right form', async () => {
    const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map([['objectql', engine]]) as any);
    const packageId = 'com.qa.bur';
    await protocol.installPackage({ manifest: { id: packageId, name: 'bur', version: '1.0.0', type: 'app', namespace: 'bur' } });
    const verdict = async (type: Face, call: string) => {
      const item = itemOf(type, sourceOf(call, type));
      await protocol.saveMetaItem({ type, name: item.name, item, packageId, mode: 'draft' });
      const { refusals } = await protocol.draftPublishJudgement({ type, name: item.name, packageId });
      return refusals.map((r: { rule?: string }) => r.rule);
    };
    for (const face of ['action', 'hook'] as const) {
      for (const call of [`ctx.api.findOne('bur_leave', { where: { id } })`, 'repo.get(id)', 'repo.findOne({ id })', `repo.find({ sort: 'name' })`]) {
        expect(await verdict(face, call), `${face} ${call}`).toEqual([RULE]);
      }
      expect(await verdict(face, 'repo.findOne({ where: { id } })'), face).toEqual([]);
    }
  }, 60_000);
});
