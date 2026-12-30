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
const LEAVE = { name: 'bur_leave', label: 'Leave', sharingModel: 'private', fields: { name: text('name'), boss: { type: 'lookup', name: 'boss', label: 'boss', reference: 'bur_leave' } } };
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
    ['repo.findOne({ id: null })', NO_RECORD],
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
    // A bracket in a regular expression closes nothing.
    ...[')', ']', '}'].flatMap((c) => [
      [`repo.find({ where: { name: 'A${c}'.replace(/\\${c}/g, ''), id } })`, '1 rows'],
      [`repo.findOne({ where: { name: 'A${c}'.replace(/\\${c}/g, ''), id } })`, 'A'],
      [`repo.count({ where: { name: 'A${c}'.replace(/\\${c}/g, ''), id } })`, '1'],
    ]),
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

  // `ctx`, `ctx.api` and a handle take a member of the body's own in any spelling,
  // and the call then answers, so a body that may add one is not judged.
  const OWN: ReadonlyArray<readonly [target: string, member: string, call: string]> = [
    ['ctx.api', 'findOne', "ctx.api.findOne('bur_leave')"],
    ['repo', 'get', 'repo.get(id)'],
    ['repo', 'findOne', 'repo.findOne()'],
  ];
  it.each([
    ...OWN.flatMap(([on, name, call]) => [
      `${on}.${name} = mine;`,
      `${on}['${name}'] = mine;`,
      `const key = '${name}'; ${on}[key] = mine;`,
      `Object.assign(${on}, { ${name}: mine });`,
      `Object.defineProperty(${on}, '${name}', { value: mine });`,
      `Reflect.set(${on}, '${name}', mine);`,
      `${on}.__defineGetter__('${name}', () => mine);`,
      `({ m: ${on}.${name} } = { m: mine });`,
      `[[${on}.${name}]] = [[mine]];`,
      `for (${on}.${name} of [mine]);`,
      `const give = (to) => { to.${name} = mine; }; give(${on});`,
      `const other = ${on}; other['${name}'] = mine;`,
      `const box = { it: ${on} }; box.it['${name}'] = mine;`,
    ].map((put) => [put, call])),
    // Where the member is not there yet, these put it there too.
    ...OWN.slice(0, 2).flatMap(([on, name, call]) => [
      `${on}.${name} ??= mine;`,
      `Object.setPrototypeOf(${on}, { ${name}: mine });`,
      `${on}.__proto__ = { ${name}: mine };`,
      `Object.prototype.${name} = mine;`,
      `Object.assign(Object.prototype, { ${name}: mine });`,
    ].map((put) => [put, call])),
    // The whole of `ctx.api`, and what `object` answers.
    ...[
      'ctx.api = { findOne: mine };',
      "ctx['api'] = { findOne: mine };",
      'Object.assign(ctx, { api: { findOne: mine } });',
      'const c = ctx; Object.assign(c, { api: { findOne: mine } });',
      "const api = ctx.api; api['findOne'] = mine;",
      'const { api } = ctx; Object.assign(api, { findOne: mine });',
      'const give = (c) => { Object.assign(c.api, { findOne: mine }); }; give(ctx);',
    ].map((put) => [put, 'ctx.api.findOne(id)']),
    ['ctx.api.object = () => ({ get: mine });', "ctx.api.object('bur_leave').get(id)"],
    ["ctx.api['object'] = () => ({ get: mine });", "ctx.api.object('bur_leave').get(id)"],
  ])('left alone, and the method of the body answers: %s %s', async (put, call) => {
    for (const face of ['action', 'hook'] as const) {
      const source = sourceOf(call, face).replace('const got', `const mine = () => 'mine';\n${put}\nconst got`);
      expect({ reported: hints(face, source).length, threw: await run(face, source) }, face).toEqual({ reported: 0, threw: `${ANSWER}"mine"` });
    }
  }, 30_000);

  // Each of these puts it there without naming one of them: refused, although it answers.
  it.each([
    "const copy = { ...ctx }; copy.api['findOne'] = mine;",
    'Object.assign({}.__proto__, { findOne: mine });',
    "eval(\"ctx.api.findOne = () => 'mine'\");",
  ])('reported, and the method of the body answers: %s', async (put) => {
    for (const face of ['action', 'hook'] as const) {
      const sourceWith = (given: string) => sourceOf('ctx.api.findOne(id)', face).replace('const got', `const mine = () => 'mine';\n${given}\nconst got`);
      expect({ reported: hints(face, sourceWith(put)).length, threw: await run(face, sourceWith(put)) }, face).toEqual({ reported: 1, threw: `${ANSWER}"mine"` });
      expect(hints(face, sourceWith(`${put}\nctx.api.findOne = mine;`)), face).toEqual([]); // the way out
    }
  }, 30_000);

  // The write of a hook that only logs its failure completes; its next publish is refused all the same.
  it("reported, and the write completes: a hook with onError: 'log'", async () => {
    const source = sourceOf('repo.get(id)', 'hook');
    const item = { ...(itemOf('hook', source) as object), onError: 'log' } as any;
    expect(runRuntimeAuthoringRules({ type: 'hook', item, context: { objects: [LEAVE, NOTE] } }).errors.map((e) => e.rule)).toEqual([RULE]);
    bindHooksToEngine(engine, [item], { packageId: 'burlog', bodyRunner: hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'bur' }) });
    try {
      const stored = (await engine.insert('bur_note', { title: 'T', leave_id: id }, SYS)) as { id: string };
      expect(((await engine.find('bur_note', SYS)) as Array<{ id: string }>).map((r) => r.id)).toEqual([stored.id]);
      await engine.delete('bur_note', { where: { id: stored.id }, ...SYS });
    } finally {
      engine.unregisterHooksByPackage('burlog');
    }
  }, 30_000);

  // The reading does not ask whether the call is reached or its failure heard,
  // so these are refused although the body completes.
  it.each([
    ['caught', 'try { await repo.get(id); } catch (e) { /* none */ }'],
    ['caught by the promise', 'await repo.findOne({ id }).catch(() => null);'],
    ['guarded', 'if (repo.get) await repo.get(id);'],
    ['never reached', "if (id === 'x') await repo.findOne();"],
    ['not awaited', 'repo.findOne({ id });'],
  ])('reported, and the body completes: %s', async (_label, call) => {
    for (const face of ['action', 'hook'] as const) {
      const source = sourceOf('repo.count()', face).replace('const got', `${call}\nconst got`);
      expect(hints(face, source), face).toHaveLength(1);
      expect(await run(face, source), face).toContain(`${ANSWER}3`);
    }
  }, 30_000);

  // Each hint, followed: the call beside it is what its words lead to, with
  // FIELD, LOOKUP_FIELD and the values filled in.
  it.each<[refused: string, says: string, followed: string, answer: string]>([
    [`repo.find({ filters: { name: 'A' } })`, "Write `where: { FIELD: 'VALUE' }` in place of `filters`.", `repo.find({ where: { name: 'A' } })`, '1 rows'],
    [`repo.find({ where: { id }, filters: { name: 'B' } })`, 'Move the conditions of `filters` into `where`.', `repo.find({ where: { id, name: 'B' } })`, '0 rows'],
    [`repo.find({ take: 2 })`, 'Write `limit: 10` in place of `take`.', 'repo.find({ limit: 2 })', '2 rows'],
    [`repo.find({ take: 2, limit: 1 })`, 'Remove `take`: `limit` is there already.', 'repo.find({ limit: 1 })', '1 rows'],
    [`repo.find({ pageSize: 2 })`, 'Write `limit: 10` in place of `pageSize`.', 'repo.find({ limit: 2 })', '2 rows'],
    [`repo.find({ page: 2 })`, 'Write `limit: 10, offset: 10` in place of `page`: offset is the number of records to skip, (page - 1) * limit', 'repo.find({ limit: 2, offset: (2 - 1) * 2 })', '1 rows'],
    [`repo.find({ page: 2, pageSize: 2 })`, 'Write `offset: 10` in place of `page`', 'repo.find({ offset: (2 - 1) * 2, limit: 2 })', '1 rows'],
    [`repo.find({ page: 1, pageSize: 10 })`, 'Write `limit: 10` in place of `pageSize`.', 'repo.find({ offset: (1 - 1) * 10, limit: 10 })', '3 rows'],
    ...[`order: 'name'`, `sortBy: 'name'`, `sort: '-name'`, `sortBy: 'name', order: 'desc'`].map((words): [string, string, string, string] => [
      `repo.findOne({ ${words} })`, "Write `orderBy: [{ field: 'FIELD', order: 'asc' }]` in place of `", `repo.findOne({ orderBy: [{ field: 'name', order: '${/desc|-/.test(words) ? 'desc' : 'asc'}' }] })`, /desc|-/.test(words) ? 'C' : 'A',
    ]),
    [`repo.find({ include: ['boss'] })`, 'Write `expand: { LOOKUP_FIELD: {} }` in place of `include`.', 'repo.find({ expand: { boss: {} } })', '3 rows'],
    [`repo.find({ columns: ['name'] })`, "Write `fields: ['FIELD']` in place of `columns`.", `repo.find({ fields: ['name'] })`, '3 rows'],
    // A word nobody knows: a field goes inside `where`, and anything else goes.
    [`repo.find({ name: 'A' })`, 'write find({ where: { name: … } }).', `repo.find({ where: { name: 'A' } })`, '1 rows'],
    ...['find', 'count', 'aggregate'].map((m): [string, string, string, string] => [
      `repo.${m}({ where: { id }, verbose: true })`, `If \`verbose\` is no field of the object, remove it: ${m} takes where, `, `repo.${m}({ where: { id } })`, m === 'count' ? '1' : '1 rows',
    ]),
    [`repo.findOne({ verbose: true })`, 'With nothing left that names a record, write findOne({ where: { … } })', `repo.findOne({ where: { name: 'B' } })`, 'B'],
    [`repo.findOne({ take: 1 })`, 'When any record will do, write find({ limit: 1 }).', 'repo.find({ limit: 1 })', '1 rows'],
    ['repo.count({ limit: 10 })', 'Remove limit: count takes no such option.', 'repo.count({})', '3'],
  ])('the hint of %s says %s, and what it leads to answers', async (refused, says, followed, answer) => {
    for (const face of ['action', 'hook'] as const) {
      const source = sourceOf(refused, face);
      expect(hints(face, source), face).toEqual([expect.stringContaining(says)]);
      expect(await run(face, source), face).not.toContain(ANSWER);
    }
    for (const { face, reported, threw } of await onBothFaces(followed)) {
      expect({ reported, threw }, face).toEqual({ reported: 0, threw: expect.stringContaining(`${ANSWER}${answer}`) });
    }
  }, 30_000);

  // What a hint says a method takes, the engine takes.
  it.each(['find', 'findOne', 'count', 'aggregate'])('each option the hint of %s lists is one the engine lists', async (method) => {
    const source = sourceOf(`repo.${method}({ nope: 1 })`, 'action');
    const legal = /Legal keys for \w+: ([^.]+)\./.exec(await run('action', source))?.[1].split(', ') ?? [];
    const listed = new RegExp(`${method} takes (where, [\\w, ]+)\\.`).exec(hints('action', source)[0])?.[1].split(', ') ?? [];
    expect(listed).toContain('where');
    expect(listed.filter((key) => key !== 'lockRows' && !legal.includes(key))).toEqual([]);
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
