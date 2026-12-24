// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The engine half of the `defaultValue` runtime-token contract (#4560, #4597).
 *
 * `applyFieldDefaults` owns the WHOLE token family (`DEFAULT_VALUE_TOKENS`):
 *
 *   - `current_user` — stamps the acting user's id on insert, and with NO
 *     authenticated user (system / anonymous writes) deliberately leaves the
 *     field UNSET rather than invent an owner.
 *   - `NOW()` — stamps the insert-time clock, in the storage shape the field's
 *     declared type calls for.
 *
 * Both halves are the same crack seen from opposite sides. `current_user` was
 * known to the engine and not to the DDL, so a SQL column
 * `DEFAULT 'current_user'` filled the gap the engine had deliberately left
 * (#4560). `NOW()` was known to the SQL driver and not to the engine, so the
 * literal four characters `NOW()` went to every driver — hidden on SQL by
 * `formatInput`'s safety net, and on memory/mongodb either REJECTED by the
 * engine's own write validator or, on a `readonly`/`system` field that
 * `validateRecord` skips, stored verbatim (#4597).
 *
 * So these tests pin one property above all: a token is resolved by the ENGINE,
 * identically for every datasource, and the spelling it matches is the SPEC's
 * (`DEFAULT_VALUE_TOKENS`) — the same set a driver's DDL consults when deciding
 * which `defaultValue`s may become a physical column DEFAULT.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectQL } from './engine.js';
import { DEFAULT_VALUE_TOKEN_CURRENT_USER, DEFAULT_VALUE_TOKEN_NOW } from '@objectstack/spec/data';

/** `YYYY-MM-DDTHH:MM:SS.sssZ` — the canonical stored instant (ADR-0053). */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function makeStubDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (obj: string) => {
    let s = stores.get(obj);
    if (!s) { s = new Map(); stores.set(obj, s); }
    return s;
  };
  let nextId = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {} as any,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; },
    async find(object: string) { return Array.from(storeFor(object).values()); },
    async findOne(object: string) { return storeFor(object).values().next().value ?? null; },
    async create(object: string, data: Record<string, unknown>) {
      nextId += 1;
      const id = (data.id as string) ?? `r_${nextId}`;
      const row = { ...data, id };
      storeFor(object).set(id, row);
      return row;
    },
    async update() { return null; },
    async upsert(object: string, data: Record<string, unknown>) { return this.create(object, data); },
    async delete() { return true; },
    async count(object: string) { return storeFor(object).size; },
    async bulkCreate(object: string, rows: Record<string, unknown>[]) {
      return Promise.all(rows.map((r) => this.create(object, r)));
    },
    async bulkUpdate() { return []; },
    async bulkDelete() {},
    async updateMany() { return 0; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, stores };
}

const owned = {
  name: 'tok_doc',
  label: 'Doc',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    title: { name: 'title', label: 'Title', type: 'text' as const },
    owner: {
      name: 'owner', label: 'Owner', type: 'user' as const,
      reference: 'sys_user', defaultValue: DEFAULT_VALUE_TOKEN_CURRENT_USER,
    },
  },
};

describe('[#4560] the `current_user` defaultValue token is engine-owned', () => {
  let engine: ObjectQL;

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registerDriver(makeStubDriver().driver, true);
    await engine.init();
    engine.registry.registerObject(owned);
  });

  it('stamps the acting user id on an authenticated insert', async () => {
    const row: any = await engine.insert('tok_doc', { title: 'A' }, { context: { userId: 'usr_7' } } as any);
    expect(row.owner).toBe('usr_7');
  });

  it('leaves the field UNSET on a system/anonymous insert — never the literal token', async () => {
    // The seed-replay / package-install / boot-provisioning shape. This is the
    // decision a column DEFAULT used to override, writing the literal string
    // `current_user` into a lookup('sys_user') column (#4560).
    const row: any = await engine.insert('tok_doc', { title: 'B' }, { context: { isSystem: true } } as any);
    // [#29538] The answer is the next read's record: a column nothing was
    // stored in reads `null`. "Unset" is the STORED row's own: no key at all.
    expect(row.owner).toBeNull();
    const stored = await engine.getDriverForObject('tok_doc')!.findOne('tok_doc', { where: { id: row.id } });
    expect(stored).not.toHaveProperty('owner');
  });

  it('an explicit null is treated as "not supplied" and still resolves the token (#2706)', async () => {
    const row: any = await engine.insert('tok_doc', { title: 'C', owner: null }, { context: { userId: 'usr_9' } } as any);
    expect(row.owner).toBe('usr_9');
  });

  it('a NEAR-MISS spelling is a literal, not a token — it is an authoring error, not an alias', async () => {
    engine.registry.registerObject({
      ...owned,
      name: 'tok_typo',
      fields: { ...owned.fields, owner: { ...owned.fields.owner, defaultValue: 'CURRENT_USER' } },
    } as any);
    const row: any = await engine.insert('tok_typo', { title: 'D' }, { context: { userId: 'usr_1' } } as any);
    // Deliberately NOT resolved: widening the match would make a genuinely
    // intended literal unstorable. Lint catches the typo at authoring time.
    expect(row.owner).toBe('CURRENT_USER');
  });
});

describe('[#4597] the `NOW()` defaultValue token is engine-owned too', () => {
  let engine: ObjectQL;

  const stamped = {
    name: 'probe_now',
    label: 'Probe',
    fields: {
      id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
      title: { name: 'title', label: 'Title', type: 'text' as const },
      // The issue's exact repro: a plain (NOT readonly) datetime, so the
      // engine's own write validator sees the value it just defaulted.
      seen_at: {
        name: 'seen_at', label: 'Seen At', type: 'datetime' as const,
        defaultValue: DEFAULT_VALUE_TOKEN_NOW,
      },
    },
  };

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registerDriver(makeStubDriver().driver, true);
    await engine.init();
    engine.registry.registerObject(stamped);
  });

  it('resolves on a NON-SQL datasource — the insert succeeds and stores a real instant', async () => {
    // Before the fix this threw `ValidationError: seen_at must be a valid
    // datetime (ISO-8601)`: the engine filled the field with the literal
    // string 'NOW()' and its own validator then rejected the insert. The
    // stub driver, like every non-SQL driver, has no `formatInput` safety net
    // to hide it behind.
    const row: any = await engine.insert('probe_now', {}, { context: { isSystem: true } } as any);
    expect(row.seen_at).not.toBe('NOW()');
    expect(row.seen_at).toMatch(ISO_INSTANT);
    expect(Number.isNaN(Date.parse(row.seen_at))).toBe(false);
  });

  it('never overwrites a caller-supplied value', async () => {
    const supplied = '2020-01-02T03:04:05.678Z';
    const row: any = await engine.insert(
      'probe_now', { title: 'A', seen_at: supplied }, { context: { isSystem: true } } as any,
    );
    expect(row.seen_at).toBe(supplied);
  });

  it('an explicit null is treated as "not supplied" and still resolves the token (#2706)', async () => {
    const row: any = await engine.insert(
      'probe_now', { title: 'B', seen_at: null }, { context: { isSystem: true } } as any,
    );
    expect(row.seen_at).toMatch(ISO_INSTANT);
  });

  it('a `readonly` field stores the instant, not the four characters `NOW()`', async () => {
    // The silent half of the bug, and the shape ~100 platform declarations use
    // (`created_at` / `updated_at` are `readonly`). `validateRecord` SKIPS
    // readonly fields, so nothing was rejected — the token text just landed in
    // the column, the #4560 failure mode exactly.
    // Deliberately the ONLY token-defaulted field on the object: with no
    // validated sibling to throw first, an unresolved token raises NOTHING and
    // the write "succeeds" — which is what makes this the silent face.
    engine.registry.registerObject({
      name: 'probe_now_ro',
      label: 'Probe RO',
      fields: {
        id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
        title: { name: 'title', label: 'Title', type: 'text' as const },
        created_at: {
          name: 'created_at', label: 'Created At', type: 'datetime' as const,
          defaultValue: DEFAULT_VALUE_TOKEN_NOW, readonly: true,
        },
      },
    } as any);
    const row: any = await engine.insert('probe_now_ro', {}, { context: { isSystem: true } } as any);
    expect(row.created_at).not.toBe('NOW()');
    expect(row.created_at).toMatch(ISO_INSTANT);
  });

  it('resolves ONCE per insert — every defaulted field on a record shares one instant', async () => {
    engine.registry.registerObject({
      ...stamped,
      name: 'probe_now_pair',
      fields: {
        ...stamped.fields,
        also_at: {
          name: 'also_at', label: 'Also At', type: 'datetime' as const,
          defaultValue: DEFAULT_VALUE_TOKEN_NOW,
        },
      },
    } as any);
    const row: any = await engine.insert('probe_now_pair', {}, { context: { isSystem: true } } as any);
    expect(row.seen_at).toMatch(ISO_INSTANT);
    // Same `nowSnapshot`, so the two cannot straddle a millisecond boundary.
    expect(row.also_at).toBe(row.seen_at);
  });

  it('one batch insert shares one instant across rows', async () => {
    const rows: any[] = await engine.insert(
      'probe_now', [{ title: 'A' }, { title: 'B' }], { context: { isSystem: true } } as any,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].seen_at).toMatch(ISO_INSTANT);
    expect(rows[1].seen_at).toBe(rows[0].seen_at);
  });

  it('matches the SPEC predicate, so the tolerant spellings the platform relies on resolve', async () => {
    // `isNowDefaultToken` is case-insensitive and whitespace tolerant — the
    // rule the SQL driver has always applied. The engine consumes that
    // predicate rather than re-deriving a stricter local one, or the two sides
    // would disagree about which declarations are tokens at all.
    engine.registry.registerObject({
      ...stamped,
      name: 'probe_now_lower',
      fields: { ...stamped.fields, seen_at: { ...stamped.fields.seen_at, defaultValue: ' now() ' } },
    } as any);
    const row: any = await engine.insert('probe_now_lower', {}, { context: { isSystem: true } } as any);
    expect(row.seen_at).toMatch(ISO_INSTANT);
  });

  it('resolves into the shape the DECLARED TYPE stores — date and time are not instants', async () => {
    // ADR-0053: a `Field.date` is a calendar day and a `Field.time` a wall
    // clock. `SqlDriver.nowColumnDefault` already emits exactly these two
    // shapes; stamping a full instant here would just move the cross-driver
    // drift instead of closing it (SQL collapses it in `formatInput`,
    // memory/mongodb would not).
    engine.registry.registerObject({
      ...stamped,
      name: 'probe_now_temporal',
      fields: {
        ...stamped.fields,
        on_day: {
          name: 'on_day', label: 'Day', type: 'date' as const,
          defaultValue: DEFAULT_VALUE_TOKEN_NOW,
        },
        at_time: {
          name: 'at_time', label: 'Time', type: 'time' as const,
          defaultValue: DEFAULT_VALUE_TOKEN_NOW,
        },
      },
    } as any);
    const row: any = await engine.insert('probe_now_temporal', {}, { context: { isSystem: true } } as any);
    expect(row.on_day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // `HH:MM:SS` or `HH:MM:SS.fff` — a zero-millisecond `.000` is trimmed so
    // the row stays byte-canonical against an equality filter.
    expect(row.at_time).toMatch(/^\d{2}:\d{2}:\d{2}(\.\d{3})?$/);
    expect(row.at_time).not.toMatch(/\.000$/);
    // All three are cut from the one snapshot: the day and the UTC wall clock
    // of the very same instant.
    expect(row.on_day).toBe(row.seen_at.slice(0, 10));
    const timeOfDay: string = row.seen_at.slice(11, 23);
    expect(row.at_time).toBe(timeOfDay.endsWith('.000') ? timeOfDay.slice(0, 8) : timeOfDay);
  });

  it('a NEAR-MISS spelling is a literal, not a token', async () => {
    engine.registry.registerObject({
      ...stamped,
      name: 'probe_now_typo',
      // `type: 'text'` so the literal is storable — the point is that the
      // engine did not treat `NOW` as the token, not what a datetime does
      // with it.
      fields: {
        ...stamped.fields,
        seen_at: { name: 'seen_at', label: 'Seen At', type: 'text' as const, defaultValue: 'NOW' },
      },
    } as any);
    const row: any = await engine.insert('probe_now_typo', {}, { context: { isSystem: true } } as any);
    expect(row.seen_at).toBe('NOW');
  });
});

describe('each new record gets its own copy of a field\'s default value', () => {
  /** A hook that edits what the record was given, in place, at every depth. */
  const editInPlace = (row: any) => {
    row.settings.theme.dark = true;
    row.settings.steps.push({ n: 2 });
    row.settings.steps[0].n = 9;
    row.marks.push('b');
    row.grid[0].push(2);
  };
  const DECLARED = {
    settings: { theme: { dark: false }, steps: [{ n: 1 }] },
    marks: ['a'],
    grid: [[1]],
  };
  const EDITED = {
    settings: { theme: { dark: true }, steps: [{ n: 9 }, { n: 2 }] },
    marks: ['a', 'b'],
    grid: [[1, 2]],
  };
  const options = [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }];
  const own = (row: any) => ({ settings: row.settings, marks: row.marks, grid: row.grid });

  async function boot(fields: Record<string, unknown> = {}) {
    const engine = new ObjectQL();
    engine.registerDriver(makeStubDriver().driver, true);
    await engine.init();
    engine.registry.registerObject({
      name: 'own_doc',
      label: 'Doc',
      fields: {
        id: { name: 'id', label: 'ID', type: 'text', primaryKey: true },
        title: { name: 'title', label: 'Title', type: 'text' },
        settings: { name: 'settings', label: 'Settings', type: 'json', defaultValue: structuredClone(DECLARED.settings) },
        marks: { name: 'marks', label: 'Marks', type: 'multiselect', options, defaultValue: [...DECLARED.marks] },
        grid: { name: 'grid', label: 'Grid', type: 'json', defaultValue: structuredClone(DECLARED.grid) },
        ...fields,
      },
    } as any);
    /** What each record held when its hooks began. */
    const given: any[] = [];
    const editTitles = new Set(['edit']);
    engine.registerHook('beforeInsert', (ctx: any) => {
      given.push(structuredClone(own(ctx.input.data)));
      if (editTitles.has(ctx.input.data.title)) editInPlace(ctx.input.data);
    }, { object: 'own_doc' });
    const declared = () => {
      const f = (engine.getSchema('own_doc') as any).fields;
      return { settings: f.settings.defaultValue, marks: f.marks.defaultValue, grid: f.grid.defaultValue };
    };
    return { engine, given, declared };
  }

  it('two creates in a row each start from the declared default, object and list alike', async () => {
    const { engine, given, declared } = await boot();
    const first = await engine.insert('own_doc', { title: 'edit' });
    const second = await engine.insert('own_doc', { title: 'plain' });
    expect(own(first)).toEqual(EDITED);
    expect(own(second)).toEqual(DECLARED);
    expect(given).toEqual([DECLARED, DECLARED]);
    expect(declared()).toEqual(DECLARED);
  });

  it('a hook\'s edit in place of a defaulted value is what its record stores', async () => {
    const { engine } = await boot();
    const { id } = await engine.insert('own_doc', { title: 'edit' }) as any;
    const stored = await engine.getDriverForObject('own_doc')!.findOne('own_doc', { where: { id } });
    expect(own(stored)).toEqual(EDITED);
  });

  it('the rows of one batch, and of the next batch, each start from the declared default', async () => {
    const { engine, given, declared } = await boot();
    const one = await engine.insert('own_doc', [{ title: 'edit' }, { title: 'plain' }]) as any[];
    const two = await engine.insert('own_doc', [{ title: 'plain' }, { title: 'edit' }]) as any[];
    expect(one.map(own)).toEqual([EDITED, DECLARED]);
    expect(two.map(own)).toEqual([DECLARED, EDITED]);
    expect(given).toEqual([DECLARED, DECLARED, DECLARED, DECLARED]);
    expect(declared()).toEqual(DECLARED);
  });

  it('a read-only field that takes its default again after the hooks starts from the declared one', async () => {
    const fixed = { name: 'fixed', label: 'Fixed', type: 'json', readonly: true, defaultValue: { list: [1] } };
    const { engine } = await boot({ fixed });
    const answers: any[] = [];
    engine.registerHook('afterInsert', (ctx: any) => { ctx.result.fixed.list.push(2); }, { object: 'own_doc' });
    for (const title of ['one', 'two']) {
      answers.push(await engine.insert('own_doc', { title, fixed: { list: ['sent'] } }, { context: { userId: 'u1' } } as any));
    }
    expect(answers.map((row) => row.fixed)).toEqual([{ list: [1, 2] }, { list: [1, 2] }]);
    expect((engine.getSchema('own_doc') as any).fields.fixed.defaultValue).toEqual({ list: [1] });
  });

  it('a read-only field the caller also sends stores the declared default, whatever a hook edits in place; a value the hook assigns is stored', async () => {
    const fixed = { name: 'fixed', label: 'Fixed', type: 'json', readonly: true, defaultValue: { list: [1] } };
    const { engine } = await boot({ fixed });
    engine.registerHook('beforeInsert', (ctx: any) => {
      if (ctx.input.data.title === 'assign') ctx.input.data.fixed = { list: ['assigned'] };
      else ctx.input.data.fixed.list.push(2);
    }, { object: 'own_doc' });
    const create = async (title: string) =>
      (await engine.insert('own_doc', { title, fixed: { list: ['sent'] } }, { context: { userId: 'u1' } } as any) as any).fixed;
    expect(await create('edited')).toEqual({ list: [1] });
    expect(await create('assign')).toEqual({ list: ['assigned'] });
  });

  it('a date, a map and a set in a default written in code are copied too', async () => {
    const kept = {
      name: 'kept', label: 'Kept', type: 'json',
      defaultValue: { at: new Date(0), byKey: new Map([['k', { n: 1 }]]), names: new Set(['a']) },
    };
    const { engine } = await boot({ kept });
    engine.registerHook('beforeInsert', (ctx: any) => {
      const value = ctx.input.data.kept;
      value.at.setTime(5);
      value.byKey.get('k').n = 2;
      value.names.add('b');
    }, { object: 'own_doc' });
    const row: any = await engine.insert('own_doc', { title: 'plain' });
    expect(row.kept).toEqual({ at: new Date(5), byKey: new Map([['k', { n: 2 }]]), names: new Set(['a', 'b']) });
    expect((engine.getSchema('own_doc') as any).fields.kept.defaultValue)
      .toEqual({ at: new Date(0), byKey: new Map([['k', { n: 1 }]]), names: new Set(['a']) });
  });

  it('a default written in code that holds a function or an instance of a class still creates, holding that very value', async () => {
    class Token { constructor(readonly hex: string) {} }
    const token = new Token('ab');
    const format = () => 'x';
    const kept = { name: 'kept', label: 'Kept', type: 'json', defaultValue: { token, format, list: [1] } };
    const { engine } = await boot({ kept });
    const row: any = await engine.insert('own_doc', { title: 'plain' });
    expect(row.kept).toEqual({ token, format, list: [1] });
    expect(row.kept.token).toBe(token);
    expect(row.kept.format).toBe(format);
  });
});
