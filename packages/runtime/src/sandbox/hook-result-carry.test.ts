// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A hook body's change to `ctx.result` reaches the caller, and what it did not
 * change keeps the engine's own value.
 *
 * Every case runs one source twice: in process on the engine's objects, and as
 * a body in the sandbox. The two must leave the same `ctx.result`.
 */

import { describe, it, expect, vi } from 'vitest';
import { wrapDeclarativeHook } from '@objectstack/objectql';
import { hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const DUE = new Date('2026-03-01T10:00:00.000Z');
const BYTES = Buffer.from([1, 2, 3]);
const DECIMAL = { units: 125n, scale: 2, toJSON: () => '1.25' };

type Row = Record<string, any>;

function rows(): Row[] {
  const shared = { id: 'c1', label: 'shared', seen_at: DUE };
  return [
    { id: 'a', label: 'one', due: DUE, big: 9007199254740993n, photo: BYTES, note: undefined, ratio: NaN, price: DECIMAL, tags: ['x', 'y'], contact: shared },
    { id: 'b', label: 'two', due: null, big: 2n, photo: null, note: 'kept', ratio: 1.5, price: DECIMAL, tags: [], contact: shared },
    { id: 'c', label: 'three', due: new Date('2026-04-01T00:00:00.000Z'), big: 3n, photo: BYTES, note: 'n', ratio: 0, price: null, tags: null, contact: null },
  ];
}

function logger() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

const runner = new QuickJSScriptRunner();

/** Run `source` as a body on `event` and answer the hook context it leaves. */
async function asBody(source: string, result: unknown, opts: { event?: string; hook?: Row; log?: ReturnType<typeof logger> } = {}): Promise<Row> {
  const ctx: Row = { event: opts.event ?? 'afterFind', object: 'thing', input: {}, result };
  const handler = hookBodyRunnerFactory(runner, { ql: {}, appId: 'app', logger: opts.log } as any)({
    name: 'shape_result', object: 'thing', events: [ctx.event], body: { language: 'js', source }, ...opts.hook,
  } as any)!;
  await handler(ctx);
  return ctx;
}

/** Bind `source` with the hook's own declared policy around it, as the engine runs it. */
function declared(name: string, source: string, policy: Row = {}, log = logger()): (ctx: Row) => Promise<void> {
  const hook = { name, object: 'thing', events: ['afterFind'], body: { language: 'js', source, capabilities: ['api.read', 'log'] }, ...policy } as any;
  const handler = hookBodyRunnerFactory(runner, { ql: {}, appId: 'app', logger: log } as any)(hook)!;
  return wrapDeclarativeHook(hook, handler as any, { logger: logger() as any }) as any;
}

/** Run the same source in process. */
async function inProcess(source: string, result: unknown): Promise<unknown> {
  const ctx: Row = { result };
  await (new Function('ctx', `return (async () => { ${source}\n })();`) as (c: Row) => Promise<void>)(ctx);
  return ctx.result;
}

describe('a body leaves the same ctx.result as the same handler in process', () => {
  const CASES: Array<[name: string, source: string]> = [
    ['a loop changes a key in place', `for (const r of ctx.result) r.label = r.label.toUpperCase();`],
    ['forEach adds a computed key', `ctx.result.forEach((r) => { r.title = r.id + ':' + r.label; });`],
    ['a key is removed', `for (const r of ctx.result) delete r.note;`],
    ['a key is set to null', `ctx.result[1].note = null;`],
    ['rows are spliced out', `ctx.result.splice(0, 2);`],
    ['the list is emptied', `ctx.result.length = 0;`],
    ['a filtered list is assigned', `ctx.result = ctx.result.filter((r) => r.id !== 'b');`],
    ['a mapped list of new rows is assigned', `ctx.result = ctx.result.map((r) => ({ ...r, label: 'new ' + r.label }));`],
    ['a mapped list drops a key', `ctx.result = ctx.result.map(({ note, ...rest }) => rest);`],
    ['a mapped list keeps two keys', `ctx.result = ctx.result.map((r) => ({ id: r.id, label: r.label }));`],
    ['the list is sorted in place', `ctx.result.sort((a, b) => (a.id < b.id ? 1 : -1));`],
    ['a row is added in front', `ctx.result.unshift({ id: 'new', label: 'added' });`],
    ['a nested record is changed', `ctx.result[0].contact.label = 'changed';`],
    ['a nested record two rows share is changed once per row', `for (const r of ctx.result) if (r.contact) r.contact.label += '!';`],
    ['a nested record two rows share is changed through one of them', `delete ctx.result[1].contact.seen_at; ctx.result[1].contact.label = null;`],
    ['a nested record two rows share is changed, then the rows are rebuilt', `ctx.result[0].contact.label = 'x'; ctx.result = ctx.result.map((r) => ({ ...r }));`],
    ['a nested record is rebuilt', `for (const r of ctx.result) if (r.contact) r.contact = { ...r.contact, label: 'rebuilt' };`],
    ['a nested list is changed', `ctx.result[0].tags.push('z');`],
    ['a nested list is filtered', `ctx.result[0].tags = ctx.result[0].tags.filter((t) => t !== 'x');`],
    ['an alias of ctx is used', `const c = ctx; c.result[0].label = 'alias';`],
    ['ctx.result is destructured', `const { result } = ctx; result[0].label = 'taken apart';`],
    ['one new object is put on two rows', `const t = { k: 1 }; ctx.result[0].extra = t; ctx.result[1].extra = t;`],
    ['a new date, a bigint, NaN and undefined are assigned', `const r = ctx.result[1]; r.due = new Date(5); r.big = 7n; r.ratio = NaN; r.note = undefined;`],
    ['a named key is put on the list', `ctx.result.label = 'list';`],
    ['null is assigned', `ctx.result = null;`],
    ['false is assigned', `ctx.result = false;`],
    ['the result is deleted', `delete ctx.result;`],
    ['nothing changes', `for (const r of ctx.result) { r.label = r.label; Object.keys(r); }`],
  ];

  it.each(CASES)('%s', async (_name, source) => {
    const expected = await inProcess(source, rows());
    const { result } = await asBody(source, rows());
    expect(result).toStrictEqual(expected);
  });

  it('a single record is changed, rebuilt and answered as null', async () => {
    for (const source of [`ctx.result.label = 'x';`, `ctx.result = { ...ctx.result, label: 'x' };`, `ctx.result = null;`]) {
      expect((await asBody(source, rows()[0])).result).toStrictEqual(await inProcess(source, rows()[0]));
    }
  });
});

describe('what the body did not change is the engine\'s own value', () => {
  it('a body that changes nothing leaves the same object, untouched', async () => {
    const live = rows();
    const before = live.map((r) => ({ ...r }));
    const { result } = await asBody(`const copy = ctx.result.map((r) => ({ ...r })); copy[0].label = 'scratch';`, live);
    expect(result).toBe(live);
    live.forEach((r, i) => { for (const k of Object.keys(before[i])) expect(r[k]).toBe(before[i][k]); });
  });

  it('an edit in place is made on the engine\'s row, beside its own values', async () => {
    const live = rows();
    const first = live[0];
    const { result } = await asBody(`ctx.result = ctx.result.filter((r) => r.id === 'a'); ctx.result[0].label = 'x';`, live);
    expect((result as Row[])[0]).toBe(first);
    expect(first).toMatchObject({ label: 'x' });
    expect([first.due, first.photo, first.price, first.big, first.ratio]).toEqual([DUE, BYTES, DECIMAL, 9007199254740993n, NaN]);
    expect(first.due).toBe(DUE);
    expect(first.photo).toBe(BYTES);
  });

  it('a rebuilt row keeps a value only while it equals what the body was shown', async () => {
    const { result } = await asBody(
      `ctx.result = ctx.result.map((r) => ({ ...r, due: r.id === 'a' ? '2026-05-05' : r.due, price: null }));`, rows(),
    );
    const [a, , c] = result as Row[];
    expect(a.due).toBe('2026-05-05');
    expect(a.price).toBeNull();
    expect(a.photo).toBe(BYTES);
    expect(a.ratio).toBeNaN();
    expect('note' in a).toBe(true);
    expect(c.due).toEqual(new Date('2026-04-01T00:00:00.000Z'));
  });

  it('a rebuilt row that has no id, or a new one, gets its values back by key', async () => {
    const noId = rows().map(({ id: _id, ...r }) => r);
    const expected = { label: 'x', due: DUE, big: 9007199254740993n };
    const source = `const r = ctx.result[0]; ctx.result = [{ ID label: 'x', due: r.due, big: r.big, ratio: r.ratio }];`;
    const [left] = (await asBody(source.replace('ID', ''), noId)).result as Row[];
    // `null` is the JSON form of every number JSON cannot write, so without an id it stays `null`.
    expect(left).toStrictEqual({ ...expected, ratio: null });
    const [renamed] = (await asBody(source.replace('ID', `id: 'n1',`), rows())).result as Row[];
    expect(renamed).toStrictEqual({ id: 'n1', ...expected, ratio: null });
  });

  it('rows that share an id, and rows whose id the body changed, are left as the body left them', async () => {
    // Without the non-finite number, which a rebuilt row gets back only from the record of its own id.
    const pair = () => rows().slice(0, 2).map(({ ratio: _ratio, ...r }) => r);
    const twins = () => pair().map((r) => ({ ...r, id: 'a' }));
    const sources = [
      `ctx.result = ctx.result.map((r, i) => (i ? { ...r } : { ...r, label: null }));`,
      `ctx.result = ctx.result.map(({ due, note, ...r }) => r);`,
      `ctx.result = ctx.result.map((r) => ({ id: r.id, label: r.label, note: r.note }));`,
      `delete ctx.result[1].due; ctx.result[0].label = null;`,
    ];
    const swaps = [
      `ctx.result = ctx.result.map((r) => ({ ...r, id: r.id === 'a' ? 'b' : 'a' }));`,
      `ctx.result = ctx.result.map(({ due, ...r }) => ({ ...r, id: 'b', label: null }));`,
      `ctx.result[0].id = 'b'; delete ctx.result[0].due;`,
    ];
    for (const [make, list] of [[twins, sources], [pair, swaps]] as const) {
      for (const source of list) {
        expect((await asBody(source, make())).result, source).toStrictEqual(await inProcess(source, make()));
      }
    }
  });

  it('a value the body moved to another key arrives as the text it read', async () => {
    const { result } = await asBody(`ctx.result = [{ when: ctx.result[0].due }];`, rows());
    expect(result).toStrictEqual([{ when: '2026-03-01T10:00:00.000Z' }]);
  });

  it('dates in a list keep their type when the list is changed', async () => {
    const { result } = await asBody(`ctx.result.days.unshift('first');`, { id: 'a', days: [DUE, new Date(0)] });
    expect(result).toStrictEqual({ id: 'a', days: ['first', DUE, new Date(0)] });
  });

  it('a key called __proto__ stays a key', async () => {
    const live = JSON.parse('{"id":"a","__proto__":{"x":1},"label":"l"}') as Row;
    const { result } = await asBody(`ctx.result = [ctx.result, { ...ctx.result }];`, live);
    const [first, copy] = result as Row[];
    expect(first).toBe(live);
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(copy, '__proto__')?.value).toEqual({ x: 1 });
  });
});

describe('a change that cannot be carried back fails the operation', () => {
  const REFUSED: Array<[name: string, source: string, says: RegExp]> = [
    ['a function', `ctx.result[0].label = () => 'x';`, /ctx\.result\[0\], key 'label', holds a function/],
    ['a symbol', `ctx.result[0].label = Symbol('x');`, /holds a symbol/],
    ['a promise', `ctx.result[1].note = (async () => 'x')();`, /key 'note', holds an object that is no plain object/],
    ['a Map', `ctx.result = new Map();`, /no plain object/],
    ['a cycle', `ctx.result[0].contact.up = ctx.result[0];`, /holds itself/],
    ['a cycle of new objects', `const a = {}; a.a = a; ctx.result.push(a);`, /holds itself/],
    ['an edit inside bytes', `ctx.result[0].photo.data[0] = 9;`, /ctx\.result\[0\]\.photo\.data is a copy/],
    ['a key made not enumerable', `Object.defineProperty(ctx.result[0], 'label', { enumerable: false });`, /not enumerable/],
    ['a getter that throws', `Object.defineProperty(ctx.result[0], 'label', { enumerable: true, get() { throw new Error('no'); } });`, /could not be read/],
  ];

  it.each(REFUSED)('%s', async (_name, source, says) => {
    const live = rows();
    const before = live.map((r) => ({ ...r, contact: r.contact && { ...r.contact } }));
    const err = await asBody(`ctx.result[2].label = 'also changed'; ${source}`, live).then(() => undefined, (e: Error) => e);
    expect(err?.message).toMatch(says);
    expect(err?.message).toContain(`hook 'shape_result' changed ctx.result`);
    expect((err as { innerMessage?: string }).innerMessage).toBeUndefined();
    expect(live).toStrictEqual(before);
  });

  it('an engine row that takes no edit undoes the edits made before it', async () => {
    const live = rows();
    Object.freeze(live[1]);
    await expect(asBody(`for (const r of ctx.result) r.label = 'x';`, live)).rejects.toThrow(/does not accept the edit/);
    expect(live.map((r) => r.label)).toEqual(['one', 'two', 'three']);
  });

  // The error a hook policy cannot turn into a log line is the one marked as this change's own.
  it('an engine value that fails while the change is worked out is that failure, with its cause', async () => {
    const broken = new Error('gone');
    let armed = false;
    const tags = Object.defineProperty(['x', 'y'], '0', { enumerable: true, configurable: true, get: () => { if (armed) throw broken; return 'x'; } });
    const live = [{ id: 'a', label: 'one', tags }];
    const run = declared('worked_out', `ctx.log.info('now'); ctx.result[0].label = 'x'; ctx.result[0].tags.push('z');`, { onError: 'log' }, { ...logger(), info: vi.fn(() => { armed = true; }) });
    const err = (await run({ event: 'afterFind', object: 'thing', input: {}, result: live }).then(() => undefined, (e: Error) => e)) as Error;
    expect(err?.message).toMatch(/changed ctx\.result, but the change cannot be carried back: working it out failed/);
    expect(err.cause).toBe(broken);
    expect(live[0].label).toBe('one');
  });

  it('an engine row that can be neither edited nor put back is that failure too, and the rest is put back', async () => {
    const stuck = new Proxy({ id: 'b', label: 'two' }, { set: () => false, defineProperty: () => { throw new Error('no'); } });
    const live = [{ id: 'a', label: 'one' }, stuck];
    const run = declared('stuck', `for (const r of ctx.result) r.label = 'x';`, { onError: 'log' });
    await expect(run({ event: 'afterFind', object: 'thing', input: {}, result: live })).rejects.toThrow(/does not accept the edit/);
    expect(live[0].label).toBe('one');
  });

  it('a body that throws changes nothing', async () => {
    const live = rows();
    await expect(asBody(`ctx.result[0].label = 'x'; throw new Error('stop');`, live)).rejects.toThrow('stop');
    expect(live[0].label).toBe('one');
  });
});

describe('the comparison is not the body\'s to change', () => {
  const EDIT = `ctx.result[0].label = 'x'; ctx.result.pop();`;
  it.each([
    ['JSON', `JSON.stringify = () => 'null'; JSON.parse = () => null;`],
    ['toJSON on every object', `Object.prototype.toJSON = () => ({}); String.prototype.toJSON = () => 'z';`],
    ['Array.prototype', `for (const k of ['push', 'map', 'slice', 'join', 'forEach']) Array.prototype[k] = () => { throw new Error('mine'); }; Object.defineProperty(Array.prototype, '0', { set() {}, get() { return 'mine'; }, configurable: true });`],
    ['Map and Reflect', `Map.prototype.get = () => undefined; Map.prototype.set = () => {}; globalThis.Map = null; Reflect.ownKeys = () => []; Reflect.apply = () => 'mine';`],
    ['Object', `Object.keys = () => []; Object.is = () => true; Object.create = () => ({}); Object.getOwnPropertyDescriptor = () => undefined;`],
    ['the context global', `globalThis.__ctx = { result: null, input: {} };`],
  ])('%s', async (_name, tamper) => {
    // The edit first where the tampering takes the body's own tools away.
    const live = rows();
    const { result } = await asBody(`${EDIT} ${tamper}`, live);
    expect((result as Row[]).map((r) => r.label)).toEqual(['x', 'two']);
    expect((result as Row[])[0].due).toBe(DUE);
  });

  it('a getter and a proxy are read once, as what they answer', async () => {
    const { result } = await asBody(
      `let n = 0; Object.defineProperty(ctx.result[0], 'label', { enumerable: true, get: () => 'read ' + (++n) });
       ctx.result = new Proxy(ctx.result, {});`, rows(),
    );
    expect((result as Row[]).map((r) => r.label)).toEqual(['read 1', 'two', 'three']);
  });

  it('a getter that never returns is cut off', { timeout: 30_000 }, async () => {
    await expect(asBody(`Object.defineProperty(ctx.result[0], 'label', { enumerable: true, get() { for (;;) {} } });`, rows()))
      .rejects.toThrow(/took too long/);
  });

  it('the comparison does not spend the body\'s time', async () => {
    // Reading the key takes longer than the body may run, and only the comparison reads it.
    const source = `Object.defineProperty(ctx.result[0], 'label', {
      enumerable: true, get() { const until = Date.now() + 400; while (Date.now() < until); return 'slow'; },
    });`;
    const { result } = await asBody('', rows(), { hook: { body: { language: 'js', source, timeoutMs: 200 } } });
    expect((result as Row[])[0].label).toBe('slow');
  });
});

describe('which events, and async', () => {
  it('a change on a before event goes nowhere, as in process the engine sets its own result over it', async () => {
    const ctx = await asBody(`ctx.result = [{ id: 'x' }];`, undefined, { event: 'beforeFind' });
    expect(ctx.result).toBeUndefined();
  });

  it.each(['afterInsert', 'afterUpdate', 'afterDelete', 'afterFind'])('%s carries', async (event) => {
    expect((await asBody(`ctx.result = false;`, true, { event })).result).toBe(false);
  });

  it('an assignment on an event with no result is carried', async () => {
    expect((await asBody(`ctx.result = 3;`, undefined, { event: 'afterDelete' })).result).toBe(3);
    expect('result' in (await asBody(`void 0;`, undefined, { event: 'afterDelete' }))).toBe(true);
  });

  it('an async hook changes nothing and says so once', async () => {
    const log = logger();
    const live = rows();
    const handler = hookBodyRunnerFactory(runner, { ql: {}, appId: 'app', logger: log } as any)({
      name: 'late', object: 'thing', events: ['afterFind'], async: true, body: { language: 'js', source: `if (ctx.result[0].id === 'a') ctx.result[0].label = 'x';` },
    } as any)!;
    await handler({ event: 'afterFind', object: 'thing', input: {}, result: [{ id: 'z' }] });
    expect(log.warn).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i++) await handler({ event: 'afterFind', object: 'thing', input: {}, result: live });
    expect(live[0].label).toBe('one');
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0][0]).toContain(`hook 'late' is declared 'async: true' and changed ctx.result`);
  });
});

describe('a run its hook no longer waits for', () => {
  const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** A `ctx.api` whose nth read answers after the nth wait. */
  const api = (...waits: number[]) => ({ object: () => ({ findOne: async () => { await later(waits.shift() ?? 0); return null; } }) });
  const READS = `await ctx.api.object('other').findOne({ where: { id: 'x' } });`;
  const context = (over: Row = {}): Row => ({ event: 'afterFind', object: 'thing', input: {}, result: rows(), ...over });

  it('changes nothing after the wait ended, also not over what a later hook left', async () => {
    const ctx = context({ api: api(300) });
    await declared('slow', `const mine = ctx.result.slice(); ${READS} mine[0].label = 'late'; ctx.result = mine;`, { onError: 'log', timeoutMs: 100 })(ctx);
    await declared('next', `ctx.result = ctx.result.map((r) => ({ ...r, label: 'next' }));`)(ctx);
    const left = ctx.result;
    await later(500);
    expect(ctx.result).toBe(left);
    expect(left.map((r: Row) => r.label)).toEqual(['next', 'next', 'next']);
  });

  it('changes nothing while a retry waits, nor after the retry has answered', async () => {
    const ctx = context({ api: api(600, 0) });
    const source = `const n = ctx.result[0].label; ${READS} ctx.result[0].label = n + '!'; ctx.result.push({ id: 'n' });`;
    const run = declared('retried', source, { timeoutMs: 400, retryPolicy: { maxRetries: 1, backoffMs: 500 } })(ctx);
    await later(750);
    expect(ctx.result.map((r: Row) => r.label), 'the first run ended between the two').toEqual(['one', 'two', 'three']);
    await run;
    await later(300);
    expect(ctx.result.map((r: Row) => r.label)).toEqual(['one!', 'two', 'three', undefined]);
  });

  it.each([
    ['ctx.input.x', `ctx.input.name = 'late';`],
    ['a new ctx.input.data', `ctx.input.data = { name: 'late' };`],
    ['ctx.input.id', `ctx.input.id = 'late';`],
    ['a removed key', `delete ctx.input.name;`],
    ['a value inside a key', `ctx.input.meta.at = 'late';`],
    ['the returned object', `return { name: 'late', id: 'late', data: { name: 'late' } };`],
  ])('changes no key of ctx.input, of any form: %s', async (_form, change) => {
    let answer!: (row: null) => void;
    const asked = new Promise<null>((resolve) => { answer = resolve; });
    const hook = { name: 'slow', object: 'thing', events: ['beforeUpdate'], onError: 'log', body: { language: 'js', source: `${READS} ${change}`, capabilities: ['api.read'] } } as any;
    const handler = hookBodyRunnerFactory(runner, { ql: {}, appId: 'app' } as any)(hook)!;
    const sent = () => ({ name: 'sent', meta: { at: 'sent' } });
    /** One write's hook, and its input when the run has ended: with a limit the answer comes after it, without one at once. */
    const input = async (timeoutMs?: number): Promise<unknown> => {
      let ended!: Promise<void>;
      const ctx = context({ event: 'beforeUpdate', input: sent(), result: undefined, api: { object: () => ({ findOne: () => asked }) } });
      const run = wrapDeclarativeHook({ ...hook, timeoutMs }, ((c: any) => (ended = handler(c))) as any, { logger: logger() as any })(ctx as any);
      if (timeoutMs !== undefined) await run;
      answer(null);
      await ended;
      await run;
      return ctx.input;
    };
    expect(await input(20)).toStrictEqual(sent());
    expect(await input(), 'CONTROL: a run its hook waits for').not.toStrictEqual(sent());
  });

  it('is not started when the wait ended before it could start', async () => {
    let zone!: (answer: Row) => void;
    const settings = { get: async () => undefined, getMany: () => new Promise((resolve) => { zone = resolve; }) };
    const run = vi.fn(async () => ({ value: { name: 'late' } }));
    const hook = { name: 'waits', object: 'thing', events: ['beforeInsert'], onError: 'log', body: { language: 'js', source: 'void 0;' } } as any;
    const handler = hookBodyRunnerFactory({ run } as any, { ql: {}, appId: 'app', getService: () => settings } as any)(hook)!;
    const start = async (timeoutMs?: number): Promise<Row> => {
      let ended!: Promise<void>;
      const ctx = context({ event: 'beforeInsert', input: { data: { name: 'sent' }, options: {} }, result: undefined, api: { executionContext: { isSystem: true } } });
      const waited = wrapDeclarativeHook({ ...hook, timeoutMs }, ((c: any) => (ended = handler(c))) as any, { logger: logger() as any })(ctx as any);
      if (timeoutMs !== undefined) await waited;
      else await later(0);
      zone({ timezone: { value: 'Asia/Tokyo' } });
      await ended;
      await waited;
      return ctx.input;
    };
    const input = await start(20);
    expect(run).not.toHaveBeenCalled();
    expect(input).toStrictEqual({ data: { name: 'sent' }, options: {} });
    expect(await start(), 'CONTROL: a hook that waits').toStrictEqual({ data: { name: 'late' }, options: {} });
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Both timers fire before anything else runs, so nothing but the end of the wait itself decides.
  it.each(['before', 'after'])('changes nothing when it finishes in the tick the wait ends in, just %s it', async (order) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const commit = vi.fn(() => []);
      let finish!: (result: unknown) => void;
      const finished = new Promise((resolve) => { finish = resolve; });
      const finishAtTheEnd = () => setTimeout(() => finish({ value: { returned: 1 }, mutatedInput: { written: 1 }, resultChange: { commit } }), 100);
      if (order === 'before') finishAtTheEnd();
      const hook = { name: 'tied', object: 'thing', events: ['afterFind'], onError: 'log', timeoutMs: 100, body: { language: 'js', source: 'void 0;' } } as any;
      const handler = hookBodyRunnerFactory({ run: () => finished } as any, { ql: {}, appId: 'app' } as any)(hook)!;
      const ctx = context();
      const run = wrapDeclarativeHook(hook, handler as any, { logger: logger() as any })(ctx as any);
      for (let i = 0; i < 10; i++) await Promise.resolve();
      if (order === 'after') finishAtTheEnd();
      expect(vi.getTimerCount()).toBe(2);
      vi.advanceTimersByTime(100);
      await run;
      await finished;
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect(commit).not.toHaveBeenCalled();
      expect(ctx.result).toHaveLength(3);
      expect(ctx.input).toStrictEqual({});
    } finally {
      vi.useRealTimers();
    }
  });

  it('CONTROL: a run that finishes in time changes the result', async () => {
    const ctx = context({ api: api(20) });
    await declared('timely', `${READS} ctx.result = [];`, { timeoutMs: 5_000 })(ctx);
    expect(ctx.result).toEqual([]);
  });
});
