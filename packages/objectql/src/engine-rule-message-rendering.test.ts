// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37909, ruling P3, parameters 5–6] The engine's half of a rule message's
 * holes: what they may show on a write (`attachRuleMessageRendering`), asked
 * of the registered security service, and the tenant default currency they
 * format in. Driven through real `insert` / `update` / `validate` calls on a
 * real engine; the security service is a double in the engine's
 * security-service source slot, as `ObjectQLPlugin` fills it. The flow path of
 * an elevated write (`runAs: 'system'` → `innerRefusal`) is pinned end to end
 * in service-automation's `flow-rule-message-reader.integration.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from './index.js';

const OBJ = 'rm_order';
const SLOT = Symbol.for('objectstack.objectql.securityServiceSource');

const MESSAGE = 'Total {{ record.total_price | currency }} · note {{ record.note }} · code {{ record.code }} '
  + '· key {{ record.api_key }} · hash {{ record.hash }}';

type Rule = Record<string, unknown>;

const body = (message = MESSAGE, validations?: Rule[]) => ({
  name: OBJ,
  label: 'Order',
  fields: {
    total_price: { type: 'currency', label: 'Total' },
    note: { type: 'text', label: 'Note' },
    code: { type: 'text', label: 'Code', maskingRule: { strategy: 'partial', pattern: '****' } },
    api_key: { type: 'password', label: 'API key' },
    hash: { type: 'text', label: 'Hash', internal: true },
    status: { type: 'text', label: 'Status' },
  },
  validations: validations ?? [{
    type: 'script',
    name: 'too_low',
    message,
    condition: 'record.total_price < 100',
  }],
});

function makeDriver() {
  const rows = new Map<string, any>();
  return {
    name: 'com.objectstack.driver.memory.rm',
    version: '1.0.0',
    async connect() { /* noop */ },
    async disconnect() { /* noop */ },
    async initObjects() { /* noop */ },
    async find() { finds += 1; return [...rows.values()]; },
    async findOne(_o: string, options?: any) { return rows.get(String(options?.where?.id)) ?? null; },
    async count() { return rows.size; },
    async create(_o: string, data: any) { rows.set(String(data.id), data); return data; },
    async update(_o: string, id: any, data: any) { const next = { ...(rows.get(String(id)) ?? {}), ...data }; rows.set(String(id), next); return next; },
    async updateMany(_o: string, _q: any, data: any) { for (const [id, row] of rows) rows.set(id, { ...row, ...data }); return rows.size; },
    async delete() { return false; },
  } as any;
}

type Security = {
  getReadableFields?: (object: string, context?: unknown) => Promise<string[] | undefined>;
  getQueryableFields?: (object: string, context?: unknown) => Promise<string[] | undefined>;
};

let engine: ObjectQL;
let warns: string[] = [];
let finds = 0;

const ALL_FIELDS = ['total_price', 'note', 'code', 'api_key', 'hash', 'status'];
/** A service that lets the reader read every field, unmasked. */
const OPEN: Security = { getReadableFields: async () => ALL_FIELDS, getQueryableFields: async () => ALL_FIELDS };

async function boot(security?: Security | (() => never), message?: string, validations?: Rule[]) {
  warns = [];
  finds = 0;
  engine = new ObjectQL({
    logger: {
      debug() { /* noop */ }, info() { /* noop */ }, error() { /* noop */ },
      warn(m: string) { if (String(m).startsWith('[validation]')) warns.push(String(m)); },
    },
  } as any);
  engine.registerDriver(makeDriver(), true);
  await engine.init();
  engine.registry.registerObject(body(message, validations) as any, 'com.objectstack.test.rule-message');
  if (security !== undefined) {
    (engine as any)[SLOT] = typeof security === 'function' ? security : () => security;
  }
}

afterEach(async () => {
  try { await engine?.destroy(); } catch { /* noop */ }
});

const ROW = { id: 'o1', total_price: 42, note: 'rush', code: 'ABC-123', api_key: 'sk_live_1', hash: 'h4sh', status: 'open' };

async function refused(write: () => Promise<unknown>): Promise<string> {
  try {
    await write();
  } catch (e: any) {
    const fields: Array<{ message?: unknown }> = Array.isArray(e?.fields) ? e.fields : [];
    if (fields.length > 0) return fields.map((f) => String(f.message)).join(' | ');
    throw e;
  }
  throw new Error('expected the write to be refused');
}

const ctx = (over: Record<string, unknown> = {}) => ({ context: { locale: 'en-US', currency: 'USD', isSystem: true, ...over } } as any);

describe('a rule message shows what its reader may read, unmasked (#37909)', () => {
  it('⭐ LIT — the readable, unmasked fields show; masked, secret and internal fields render empty', async () => {
    await boot({
      getReadableFields: async () => ['total_price', 'note', 'code', 'api_key', 'hash', 'status'],
      getQueryableFields: async () => ['total_price', 'note', 'api_key', 'hash', 'status'],
    });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total $42.00 · note rush · code  · key  · hash ');
  });

  it('⭐ LIT — a field the caller cannot read renders empty', async () => {
    await boot({ getReadableFields: async () => ['total_price'], getQueryableFields: async () => ['total_price'] });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total $42.00 · note  · code  · key  · hash ');
  });

  it('⭐ LIT — a service with no `getQueryableFields` cannot say who sees a mask: a `maskingRule` field renders empty', async () => {
    await boot({ getReadableFields: async () => ['total_price', 'note', 'code'] });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total $42.00 · note rush · code  · key  · hash ');
  });

  it('⭐ LIT — a mask lifted for this caller (the field is queryable) shows the value', async () => {
    await boot({
      getReadableFields: async () => ['total_price', 'note', 'code'],
      getQueryableFields: async () => ['total_price', 'note', 'code'],
    });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total $42.00 · note rush · code ABC-123 · key  · hash ');
  });

  it('⭐ LIT — a service that cannot be asked, answers nothing, or throws: every hole empty, the write still refused, the cause logged once', async () => {
    const empty = 'Total  · note  · code  · key  · hash ';
    const cases: Array<[Security | (() => never), RegExp]> = [
      [{ getReadableFields: async () => undefined }, /getReadableFields\(\) answered no field list/],
      [{ getReadableFields: async () => { throw new Error('down'); } }, /getReadableFields\(\) threw \(down\)/],
      [{ getReadableFields: async () => ['total_price', 'note'], getQueryableFields: async () => { throw new Error('down'); } },
        /getQueryableFields\(\) threw \(down\)/],
      [(() => { throw new Error('no security service'); }) as () => never, /no security service is registered/],
      [{}, /has no getReadableFields\(\)/],
    ];
    for (const [security, cause] of cases) {
      await boot(security);
      expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx()))).toBe(empty);
      const lines = warns.filter((w) => w.includes('rule message holes render empty on this write'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(cause);
      await engine.destroy();
    }
  });

  it('⭐ LIT — with no security service registered, every hole renders empty (fail closed), and the log says why', async () => {
    await boot();
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total  · note  · code  · key  · hash ');
    expect(warns).toEqual(['[validation] rule message holes render empty on this write: no security service is registered.']);
  });

  it('⭐ LIT — a hole empty only for this reader is never reported', async () => {
    await boot({ getReadableFields: async () => ['total_price'], getQueryableFields: async () => ['total_price'] });
    await refused(() => engine.insert(OBJ, { ...ROW }, ctx()));
    expect(warns).toEqual([]);
  });

  it('⭐ LIT — a stored hole no reader could see filled is named with its rule, once per write', async () => {
    await boot(OPEN, 'Owner {{ record.owner }}, account {{ record.account.name }}, from {{ from }}, row {{ record }} · {{ record.note }}');
    expect(await refused(() => engine.insert(OBJ, [{ ...ROW, id: 'a' }, { ...ROW, id: 'b' }], ctx())))
      .toContain('Owner , account , from , row  · rush');
    expect(warns).toEqual([
      "[validation] the message of validation rule 'too_low' on object 'rm_order': the hole {{ record.owner }} names `owner`, which the object does not declare, so it renders empty for every reader. Rewrite it; `objectstack validate` names it.",
      "[validation] the message of validation rule 'too_low' on object 'rm_order': the hole {{ record.account.name }} reads through a field; a hole reads one of the object's own fields, one segment deep, so it renders empty for every reader. Rewrite it; `objectstack validate` names it.",
      "[validation] the message of validation rule 'too_low' on object 'rm_order': the hole {{ from }} reads `from`, which is not a root a rule message reads (`record`, `previous`), so it renders empty for every reader. Rewrite it; `objectstack validate` names it.",
      "[validation] the message of validation rule 'too_low' on object 'rm_order': the hole {{ record }} names the root `record` alone, not one of its fields, so it renders empty for every reader. Rewrite it; `objectstack validate` names it.",
    ]);
  });
});

describe('an elevated write made for a person shows what THAT person may read (#37909, L2 M1)', () => {
  /** A service that answers the system every field, and the rep two, with `note` masked for them. */
  function personal(asked: unknown[]): Security {
    const answer = (masked: boolean) => async (_o: string, c?: any) => {
      asked.push(c);
      if (c?.isSystem) return ALL_FIELDS;
      if (c?.userId === 'u_rep' && Array.isArray(c?.permissions) && c.permissions.includes('rep')) {
        return masked ? ['total_price', 'note'] : ['total_price'];
      }
      return [];
    };
    return { getReadableFields: answer(true), getQueryableFields: answer(false) };
  }

  it('⭐ LIT — `{ ...caller, isSystem: true }` (an action body): asked for the caller with their own sets, never as the system', async () => {
    const asked: any[] = [];
    await boot(personal(asked));
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx({ userId: 'u_rep', permissions: ['rep'], positions: [] }))))
      .toBe('Total $42.00 · note  · code  · key  · hash ');
    expect(asked.length).toBeGreaterThan(0);
    for (const c of asked) {
      expect(c.isSystem).toBe(false);
      expect(c.userId).toBe('u_rep');
      expect(c.permissions).toEqual(['rep']);
    }
  });

  it('⭐ LIT — `{ isSystem: true, userId }` with no sets (a system flow, the approvals mirror) whose grants cannot be read: every hole empty, the cause logged', async () => {
    const asked: any[] = [];
    await boot(personal(asked));
    // A bare engine registers no permission store: the person's grants are unreadable.
    const message = await refused(() => engine.insert(OBJ, { ...ROW }, ctx({ userId: 'u_rep' })));
    expect(message).toBe('Total  · note  · code  · key  · hash ');
    // Never asked as the system; not asked at all, since the reader is unknown.
    expect(asked).toEqual([]);
    expect(warns).toHaveLength(1);
    expect(warns[0]).toMatch(/^\[validation\] rule message holes render empty on this write: the grants of the person this elevated write was made for could not be read \(.*`sys_member`/);
  });

  it('⭐ LIT — [ruling 6271152775] `{ isSystem: true, userId, positions: [], permissions: [] }`: the carried empty sets are kept verbatim, never resolved', async () => {
    // One convention with the `runAs:'user'` hook seed: carried = verbatim even
    // when empty, absent = resolve (the case above). So a producer that names
    // a person for attribution carries no arrays; an empty carried set may be
    // a ceiling (an OAuth-delegated agent's scope) that resolving would re-broaden.
    const asked: any[] = [];
    await boot(personal(asked));
    const message = await refused(() => engine.insert(OBJ, { ...ROW }, ctx({ userId: 'u_rep', positions: [], permissions: [] })));
    // `personal` answers a reader holding no `rep` set nothing readable.
    expect(message).toBe('Total  · note  · code  · key  · hash ');
    expect(asked.length).toBeGreaterThan(0);
    for (const c of asked) {
      expect(c.isSystem).toBe(false);
      expect(c.userId).toBe('u_rep');
      expect(c.permissions).toEqual([]);
      expect(c.positions).toEqual([]);
    }
    // No grant read was attempted (the bare engine's unreadable store would have logged one).
    expect(warns).toEqual([]);
  });

  it('⭐ LIT — CONTROL: a user-less system write keeps the system\'s answer', async () => {
    const asked: any[] = [];
    await boot(personal(asked));
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total $42.00 · note rush · code ABC-123 · key  · hash ');
    expect(asked.every((c) => c?.isSystem === true)).toBe(true);
  });

  it('⭐ LIT — CONTROL: the same person\'s own (unelevated) write reads the same answer', async () => {
    await boot(personal([]));
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx({ isSystem: false, userId: 'u_rep', permissions: ['rep'] }))))
      .toBe('Total $42.00 · note  · code  · key  · hash ');
  });
});

describe('the currency and the paths (#37909)', () => {
  it('⭐ LIT — `| currency` formats in the write\'s tenant default currency, in the refusal\'s locale', async () => {
    await boot(OPEN);
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx({ currency: 'EUR', locale: 'de-DE' }))))
      .toMatch(/^Total 42,00\s€ · note rush/u);
  });

  it('⭐ LIT — an update fills `previous` with the stored row', async () => {
    await boot(OPEN, 'Total was {{ previous.total_price }}, now {{ record.total_price }} ({{ record.status }}).');
    await engine.insert(OBJ, { ...ROW, total_price: 500 }, ctx());
    expect(await refused(() => engine.update(OBJ, { total_price: 10 }, { where: { id: 'o1' }, ...ctx() } as any)))
      .toBe('Total was 500, now 10 (open).');
  });

  it('⭐ LIT — a dry run (`validate`) refuses with the same filled sentence', async () => {
    await boot(OPEN, 'Total {{ record.total_price | currency }} is too low.');
    const result: any = await engine.validate(OBJ, { ...ROW }, ctx());
    const messages = JSON.stringify(result);
    expect(messages).toContain('Total $42.00 is too low.');
  });
});

describe('a predicate (multi-row) update fills the holes from each matched row (#38788)', () => {
  // A `format` rule needs no stored row to judge, so nothing but the message
  // asks for one: the object below has no rule that reads the prior state.
  const FORMAT_ONLY: Rule[] = [{
    type: 'format',
    name: 'code_shape',
    field: 'note',
    regex: '^[a-z]+$',
    message: 'Note {{ record.note }} on {{ record.status }} was {{ previous.note }}.',
  }];
  const PLAIN: Rule[] = [{ ...FORMAT_ONLY[0], message: 'Note must be lower case letters.' }];
  const where = { where: { status: 'open' }, multi: true };

  it('⭐ LIT — CONTROL: a by-id update fills `record` over an unwritten field and `previous` from the stored row', async () => {
    await boot(OPEN, undefined, FORMAT_ONLY);
    await engine.insert(OBJ, { ...ROW }, ctx());
    expect(await refused(() => engine.update(OBJ, { note: 'Bad1' }, { where: { id: 'o1' }, ...ctx() } as any)))
      .toBe('Note Bad1 on open was rush.');
  });

  it('⭐ LIT — a predicate update fills the same holes from the matched row, and names it', async () => {
    await boot(OPEN, undefined, FORMAT_ONLY);
    await engine.insert(OBJ, { ...ROW }, ctx());
    expect(await refused(() => engine.update(OBJ, { note: 'Bad1' }, { ...where, ...ctx() } as any)))
      .toBe('Note Bad1 on open was rush. (record o1)');
  });

  it('⭐ LIT — a predicate update that matches no row is still refused, its stored-row holes empty', async () => {
    await boot(OPEN, undefined, FORMAT_ONLY);
    expect(await refused(() => engine.update(OBJ, { note: 'Bad1' }, { ...where, ...ctx() } as any)))
      .toBe('Note Bad1 on  was .');
  });

  it('⭐ LIT — CONTROL: a message with no hole reads no stored row on a predicate update', async () => {
    await boot(OPEN, undefined, PLAIN);
    await engine.insert(OBJ, { ...ROW }, ctx());
    const before = finds;
    expect(await refused(() => engine.update(OBJ, { note: 'Bad1' }, { ...where, ...ctx() } as any)))
      .toBe('Note must be lower case letters.');
    expect(finds).toBe(before);
  });
});
