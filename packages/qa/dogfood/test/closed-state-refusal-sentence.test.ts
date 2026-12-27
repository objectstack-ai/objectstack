// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D8] The closed-state refusal's sentence, on a real engine and store.
 *
 * The lock refuses `409 RECORD_LOCKED`; what a person reads is the Operation
 * Message Catalog's sentence, carried as the refusal's `userMessage` and as its
 * `message` behind the code. This file pins which form each refusal takes and
 * what each may name, on `ObjectQL` over SQLite (`SqlDriver`, better-sqlite3
 * `:memory:`):
 *
 *  - a record's own write: the title the writer would be served, by the
 *    security service's answer in the engine's slot (here a stand-in that
 *    answers per writer; the real plugin is booted in
 *    `closed-state-refusal-wire.dogfood.test.ts`): readable and not masked
 *    gives the title, unreadable or masked gives the label form;
 *  - a predicate write: the label form;
 *  - a line write and a line's restore: the master's label alone;
 *  - a delete refused for what it would also remove: the record asked to be
 *    deleted and the object in the way, the title only for one record;
 *  - an object with no label: the forms that name no label; never its API name;
 *  - a refusal that could not judge the write keeps the developer's sentence
 *    as its `message`, and its `userMessage` is the catalog's opaque
 *    `record_closed_unjudged` in the caller's locale (#38518).
 *
 * Every person-facing string is checked for the absence of every API name,
 * record id and state value of the fixture.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const SYS = { isSystem: true, userId: 'usr_system' } as const;
const caller = (userId: string, locale?: string) =>
  ({ userId, tenantId: DEFAULT_ORGANIZATION_ID, positions: [], permissions: [], ...(locale ? { locale } : {}) }) as const;
/** May read every field. */
const WRITER = caller('usr_writer');
/** May not read the invoice's or the customer's title field. */
const UNREAD = caller('usr_unread');
/** Is served the invoice's title field masked: readable, not queryable. */
const MASKED = caller('usr_masked');

/** The slot `ObjectQLPlugin` fills with the registered `security` service's source. */
const SECURITY_SLOT = Symbol.for('objectstack.objectql.securityServiceSource');

const INVOICE = 'dg_csr_invoice';
const LINE = 'dg_csr_line';
const CUSTOMER = 'dg_csr_customer';
const PRODUCT = 'dg_csr_product';
const BARE = 'dg_csr_bare';

const STATUS_OPTIONS = [{ label: 'Draft', value: 'draft' }, { label: 'Settled', value: 'settled' }];

const OBJECTS = [
  { name: CUSTOMER, label: 'Customer', fields: { name: { type: 'text', label: 'Name' } } },
  { name: PRODUCT, label: 'Product', fields: { name: { type: 'text', label: 'Name' } } },
  {
    name: INVOICE,
    label: 'Invoice',
    fields: {
      name: { type: 'text', label: 'Number' },
      status: { type: 'select', label: 'Status', options: STATUS_OPTIONS },
      amount: { type: 'number', label: 'Amount' },
      customer: { type: 'lookup', label: 'Customer', reference: CUSTOMER, deleteBehavior: 'cascade' },
    },
    closedStates: { status: ['settled'] },
  },
  {
    name: LINE,
    label: 'Invoice line',
    fields: {
      name: { type: 'text', label: 'Description' },
      qty: { type: 'number', label: 'Quantity' },
      invoice: { type: 'master_detail', label: 'Invoice', reference: INVOICE, required: true },
      product: { type: 'lookup', label: 'Product', reference: PRODUCT, deleteBehavior: 'cascade' },
    },
  },
  {
    // No label: the sentence names no label, and never the API name.
    name: BARE,
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: STATUS_OPTIONS },
    },
    closedStates: { status: ['settled'] },
  },
];

/** Synthetic titles and ids. */
const T = { closed: 'Northwind March', open: 'Fabrikam April', customer: 'Contoso Holdings', bare: 'Litware Group' } as const;
const IDS = ['cu1', 'cu2', 'cu3', 'pr1', 'inv_closed', 'inv_open', 'inv_other', 'l_closed', 'l_open', 'bare_closed'];

let engine: ObjectQL;

/** A stand-in for the security service's two field answers, per writer. */
function fieldSecurity() {
  const asked: Array<{ object: string; userId: unknown }> = [];
  const titleFields = new Set([`${INVOICE}.name`, `${CUSTOMER}.name`]);
  const all = (object: string) => Object.keys((OBJECTS.find((o) => o.name === object)?.fields ?? {}) as object).concat('id');
  return {
    asked,
    svc: {
      async getReadableFields(object: string, context?: { userId?: unknown }) {
        asked.push({ object, userId: context?.userId });
        return all(object).filter((f) => !(context?.userId === UNREAD.userId && titleFields.has(`${object}.${f}`)));
      },
      async getQueryableFields(object: string, context?: { userId?: unknown }) {
        return all(object).filter((f) => !((context?.userId === UNREAD.userId || context?.userId === MASKED.userId) && titleFields.has(`${object}.${f}`)));
      },
    },
  };
}

async function boot(opts: { security?: unknown; recycleBin?: boolean; source?: () => unknown } = {}): Promise<void> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.dogfood.closed-state-refusal-sentence',
    name: 'Closed-state refusal sentence',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [...OBJECTS, ...(opts.recycleBin ? [SysRecycleBin] : [])],
  } as never);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  const put = (object: string, row: Record<string, unknown>) => engine.insert(object, row, { context: SYS } as never);
  await put(CUSTOMER, { id: 'cu1', name: T.customer });
  await put(CUSTOMER, { id: 'cu2', name: 'Adventure Works' });
  await put(CUSTOMER, { id: 'cu3', name: 'Tailspin' });
  await put(PRODUCT, { id: 'pr1', name: 'Widget' });
  await put(INVOICE, { id: 'inv_closed', name: T.closed, status: 'settled', amount: 10, customer: 'cu1' });
  await put(INVOICE, { id: 'inv_open', name: T.open, status: 'draft', amount: 10, customer: 'cu2' });
  await put(INVOICE, { id: 'inv_other', name: 'Other', status: 'settled', amount: 10, customer: 'cu3' });
  await put(LINE, { id: 'l_closed', name: 'Widgets', qty: 1, invoice: 'inv_closed', product: 'pr1' });
  await put(LINE, { id: 'l_open', name: 'Gadgets', qty: 1, invoice: 'inv_open' });
  await put(BARE, { id: 'bare_closed', name: T.bare, status: 'settled' });
  if (opts.security !== undefined) (engine as unknown as Record<symbol, unknown>)[SECURITY_SLOT] = () => opts.security;
  if (opts.source !== undefined) (engine as unknown as Record<symbol, unknown>)[SECURITY_SLOT] = opts.source;
}

afterEach(async () => {
  await engine?.destroy();
});

interface Refusal { code?: unknown; status?: unknown; reason?: unknown; message?: unknown; userMessage?: unknown; developerMessage?: unknown }

async function refusal(run: () => Promise<unknown>): Promise<Refusal> {
  try {
    await run();
  } catch (e) {
    return e as Refusal;
  }
  throw new Error('expected the write to be refused, and it landed');
}

const en = BUILTIN_OPERATION_MESSAGES.en;
const fill = (template: string, params: Record<string, string> = {}) => template.replace(/\{\{(\w+)\}\}/g, (m, k: string) => params[k] ?? m);
const FORBIDDEN = [INVOICE, LINE, CUSTOMER, PRODUCT, BARE, 'dg_csr', 'settled', 'closedStates', ...IDS];

/** The sentence a person reads, checked for the code and for every value it must not carry. */
function sentenceOf(err: Refusal): string {
  expect([err.code, err.status]).toEqual(['RECORD_LOCKED', 409]);
  expect(typeof err.userMessage).toBe('string');
  expect(err.message, 'message carries the same sentence behind the code').toBe(`RECORD_LOCKED: ${String(err.userMessage)}`);
  for (const value of FORBIDDEN) expect(String(err.userMessage), `carries ${value}`).not.toContain(value);
  // [#44310] The fixture closes on `settled`: the sentence does not call that "closed".
  expect(String(err.userMessage)).not.toMatch(/closed/i);
  return String(err.userMessage);
}

const by = (context: unknown) => ({ context }) as never;

describe('[ADR-0162 D8] the closed-state refusal names what the writer is served, and nothing else', () => {
  it('a record\'s own write: the title when no field-level security is registered (a read serves every field)', async () => {
    await boot();
    const update = await refusal(() => engine.update(INVOICE, { id: 'inv_closed', amount: 99 }, by(WRITER)));
    expect(sentenceOf(update)).toBe(fill(en.record_closed, { object: 'Invoice', title: T.closed }));
    const del = await refusal(() => engine.delete(INVOICE, { where: { id: 'inv_closed' }, context: WRITER } as never));
    expect(sentenceOf(del)).toBe(fill(en.record_closed, { object: 'Invoice', title: T.closed }));
  });

  it('the title only where the writer may be served the field: readable and unmasked yes, unreadable or masked no', async () => {
    const { svc, asked } = fieldSecurity();
    await boot({ security: svc });
    const served = await refusal(() => engine.update(INVOICE, { id: 'inv_closed', amount: 99 }, by(WRITER)));
    expect(sentenceOf(served)).toBe(fill(en.record_closed, { object: 'Invoice', title: T.closed }));
    for (const writer of [UNREAD, MASKED]) {
      const err = await refusal(() => engine.update(INVOICE, { id: 'inv_closed', amount: 99 }, by(writer)));
      const sentence = sentenceOf(err);
      expect(sentence, writer.userId).toBe(fill(en.record_closed_untitled, { object: 'Invoice' }));
      expect(sentence, writer.userId).not.toContain(T.closed);
    }
    // Asked as the writer, with the writer's own context.
    expect(asked.map((a) => a.userId)).toEqual([WRITER.userId, UNREAD.userId, MASKED.userId]);
  });

  it('a security service that cannot say what is masked names no title (fail closed)', async () => {
    await boot({ security: { getReadableFields: async () => ['id', 'name', 'status', 'amount', 'customer'] } });
    const err = await refusal(() => engine.update(INVOICE, { id: 'inv_closed', amount: 99 }, by(WRITER)));
    expect(sentenceOf(err)).toBe(fill(en.record_closed_untitled, { object: 'Invoice' }));
  });

  it('a security-service source that throws names no title; a source that answers null is no field-level security', async () => {
    await boot({ source: () => { throw new Error('security service not resolvable'); } });
    const thrown = await refusal(() => engine.update(INVOICE, { id: 'inv_closed', amount: 99 }, by(WRITER)));
    expect(sentenceOf(thrown)).toBe(fill(en.record_closed_untitled, { object: 'Invoice' }));
    await engine.destroy();
    await boot({ source: () => null });
    const none = await refusal(() => engine.update(INVOICE, { id: 'inv_closed', amount: 99 }, by(WRITER)));
    expect(sentenceOf(none)).toBe(fill(en.record_closed, { object: 'Invoice', title: T.closed }));
  });

  it('a predicate write names no one record: the label form', async () => {
    await boot();
    const err = await refusal(() => engine.update(INVOICE, { amount: 1 }, { where: { amount: 10 }, multi: true, context: WRITER } as never));
    expect(sentenceOf(err)).toBe(fill(en.record_closed_untitled, { object: 'Invoice' }));
  });

  it('a line write names the master by its label alone: update, delete, create and move', async () => {
    await boot();
    const master = fill(en.record_closed_untitled, { object: 'Invoice' });
    expect(sentenceOf(await refusal(() => engine.update(LINE, { id: 'l_closed', qty: 2 }, by(WRITER)))))
      .toBe(master);
    expect(sentenceOf(await refusal(() => engine.delete(LINE, { where: { id: 'l_closed' }, context: WRITER } as never))))
      .toBe(master);
    expect(sentenceOf(await refusal(() => engine.insert(LINE, { name: 'Extra', qty: 1, invoice: 'inv_closed' }, by(WRITER)))))
      .toBe(master);
    expect(sentenceOf(await refusal(() => engine.update(LINE, { id: 'l_open', invoice: 'inv_closed' }, by(WRITER)))))
      .toBe(master);
  });

  it('a delete refused for what it would also remove: the record asked, its title as served, and the object in the way', async () => {
    const { svc } = fieldSecurity();
    await boot({ security: svc });
    // The closed record itself would go.
    const writer = await refusal(() => engine.delete(CUSTOMER, { where: { id: 'cu1' }, context: WRITER } as never));
    expect(sentenceOf(writer)).toBe(fill(en.record_closed_delete_blocked, { object: 'Customer', title: T.customer, blockingObject: 'Invoice' }));
    expect(writer.reason).toBe('cascade_reaches_closed');
    // The title only for a caller served it.
    const unread = await refusal(() => engine.delete(CUSTOMER, { where: { id: 'cu1' }, context: UNREAD } as never));
    expect(sentenceOf(unread)).toBe(fill(en.record_closed_delete_blocked_untitled, { object: 'Customer', blockingObject: 'Invoice' }));
    // A line of the closed record would go while the record stays: the master is the object in the way.
    const line = await refusal(() => engine.delete(PRODUCT, { where: { id: 'pr1' }, context: WRITER } as never));
    expect(sentenceOf(line)).toBe(fill(en.record_closed_delete_blocked, { object: 'Product', title: 'Widget', blockingObject: 'Invoice' }));
  });

  it('a title read that fails on the refusal path is reported, and the refusal stands in the label form', async () => {
    await boot();
    const driver = engine.getDriverForObject(CUSTOMER) as unknown as { find: (...a: unknown[]) => Promise<unknown> };
    const find = driver.find.bind(driver);
    driver.find = async (object: unknown, query: any, ...rest: unknown[]) => {
      // Only the refusal's own title read: the record by id, its id and title column.
      if (object === CUSTOMER && Array.isArray(query?.fields) && query.fields.join() === 'id,name' && query?.limit === 1) {
        throw new Error('store unavailable');
      }
      return find(object, query, ...rest);
    };
    const warned: Array<[string, unknown]> = [];
    const logger = (engine as unknown as { logger: { warn: (m: string, meta?: unknown) => void } }).logger;
    const warn = logger.warn.bind(logger);
    logger.warn = (m: string, meta?: unknown) => { warned.push([m, meta]); warn(m, meta); };
    const err = await refusal(() => engine.delete(CUSTOMER, { where: { id: 'cu1' }, context: WRITER } as never));
    expect(sentenceOf(err)).toBe(fill(en.record_closed_delete_blocked_untitled, { object: 'Customer', blockingObject: 'Invoice' }));
    expect(warned.filter(([m]) => m.startsWith('[closed-state] the title of')), 'the failed read is reported').toHaveLength(1);
    expect((await engine.find(CUSTOMER, { where: { id: 'cu1' }, context: SYS } as never)).length, 'nothing was deleted').toBe(1);
  });

  it('a delete that names many records takes the label form', async () => {
    await boot();
    const err = await refusal(() => engine.delete(CUSTOMER, { where: { id: { $in: ['cu1', 'cu3'] } }, multi: true, context: WRITER } as never));
    expect(sentenceOf(err)).toBe(fill(en.record_closed_delete_blocked_untitled, { object: 'Customer', blockingObject: 'Invoice' }));
  });

  it('the cascade\'s title form reads the ids the delete named: a delete that names its rows by a predicate takes the label form, one row matched or many', async () => {
    await boot();
    const untitled = fill(en.record_closed_delete_blocked_untitled, { object: 'Customer', blockingObject: 'Invoice' });
    const byTitle = await refusal(() => engine.delete(CUSTOMER, { where: { name: T.customer }, multi: true, context: WRITER } as never));
    expect(sentenceOf(byTitle)).toBe(untitled);
    const oneOfIn = await refusal(() => engine.delete(CUSTOMER, { where: { id: { $in: ['cu1'] } }, multi: true, context: WRITER } as never));
    expect(sentenceOf(oneOfIn)).toBe(untitled);
  });

  it('an object with no label is never named by its API name', async () => {
    await boot();
    expect(sentenceOf(await refusal(() => engine.update(BARE, { id: 'bare_closed', name: 'x' }, by(WRITER)))))
      .toBe(fill(en.record_closed_unlabeled, { title: T.bare }));
    expect(sentenceOf(await refusal(() => engine.update(BARE, { name: 'x' }, { where: { name: T.bare }, multi: true, context: WRITER } as never))))
      .toBe(en.record_closed_opaque);
  });

  it('answers in the caller\'s language', async () => {
    await boot();
    const zh = await refusal(() => engine.update(INVOICE, { id: 'inv_closed', amount: 99 }, by(caller('usr_writer', 'zh-CN'))));
    expect(sentenceOf(zh)).toBe(fill(BUILTIN_OPERATION_MESSAGES['zh-CN'].record_closed, { object: 'Invoice', title: T.closed }));
    const es = await refusal(() => engine.update(LINE, { id: 'l_closed', qty: 2 }, by(caller('usr_writer', 'es'))));
    expect(sentenceOf(es)).toBe(fill(BUILTIN_OPERATION_MESSAGES['es-ES'].record_closed_untitled, { object: 'Invoice' }));
  });

  it('a line\'s restore under a live closed master names the master by its label alone', async () => {
    await boot({ recycleBin: true });
    await engine.delete(LINE, { where: { id: 'l_open' }, context: WRITER } as never);
    await engine.update(INVOICE, { id: 'inv_open', status: 'settled' }, by(WRITER));
    const bin = (await engine.find('sys_recycle_bin', { context: SYS } as never)) as Array<Record<string, unknown>>;
    const entry = bin.find((r) => r.object_name === LINE && r.record_id === 'l_open');
    expect(entry).toBeDefined();
    const err = await refusal(() => engine.restore(String(entry!.id), { context: WRITER } as never));
    expect(sentenceOf(err)).toBe(fill(en.record_closed_untitled, { object: 'Invoice' }));
  });

  it('the developer\'s sentence is kept on developerMessage; a refusal that could not judge keeps it as its message and carries the opaque sentence', async () => {
    await boot();
    const err = await refusal(() => engine.update(INVOICE, { id: 'inv_closed', amount: 99 }, by(WRITER)));
    sentenceOf(err);
    expect(String(err.developerMessage)).toContain(`'${INVOICE}'`);
    // A line write that names its master by something that is not one id cannot be judged.
    const cannot = await refusal(() => engine.insert(LINE, { name: 'x', qty: 1, invoice: { $in: ['inv_closed'] } }, by(WRITER)));
    expect([cannot.code, cannot.status, cannot.reason]).toEqual(['RECORD_LOCKED', 409, 'cannot_judge']);
    expect(cannot.userMessage).toBe(en.record_closed_unjudged);
    for (const value of FORBIDDEN) expect(String(cannot.userMessage), `carries ${value}`).not.toContain(value);
    expect(String(cannot.message)).toContain(LINE);
    // In the caller's locale.
    const zh = await refusal(() => engine.insert(LINE, { name: 'x', qty: 1, invoice: { $in: ['inv_closed'] } }, by(caller('usr_writer', 'zh-CN'))));
    expect(zh.reason).toBe('cannot_judge');
    expect(zh.userMessage).toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].record_closed_unjudged);
  });
});

/**
 * [ADR-0162 D8] The title is named only from a field that holds display text
 * and that the writer's generic read returns. Each object below declares its
 * title field (`nameField`) as one that is not: a field the generic read
 * withholds (`internal`; a credential type), a reference field, and the field
 * the object's `closedStates` names. Each answers the label form on every path
 * that reads a title: the record's update, its delete, and a delete whose
 * cascade reaches a closed record (the root's title).
 */
describe('[ADR-0162 D8] the title comes only from a display-text field the generic read returns', () => {
  const TAG = 'dg_csr_tag';
  const SLIP = 'dg_csr_slip';
  const KINDS = [
    { key: 'internal', object: 'dg_csr_internal', label: 'Ledger', titleField: 'code', def: { type: 'text', label: 'Code', internal: true }, value: 'LEDGER-CODE-7' },
    { key: 'credential', object: 'dg_csr_credential', label: 'Vault', titleField: 'passcode', def: { type: 'password', label: 'Passcode' }, value: 'PASSCODE-VALUE-7' },
    { key: 'reference', object: 'dg_csr_reference', label: 'Tagged', titleField: 'tag', def: { type: 'lookup', label: 'Tag', reference: TAG }, value: 'tag1' },
    { key: 'state', object: 'dg_csr_state', label: 'Stage', titleField: 'status', def: undefined, value: 'settled' },
  ] as const;

  async function bootKinds(): Promise<void> {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    const kindObjects = KINDS.map((k) => ({
      name: k.object,
      label: k.label,
      nameField: k.titleField,
      fields: {
        status: { type: 'select', label: 'Status', options: STATUS_OPTIONS },
        note: { type: 'text', label: 'Note' },
        ...(k.def ? { [k.titleField]: k.def } : {}),
      },
      closedStates: { status: ['settled'] },
    }));
    const slip = {
      name: SLIP,
      label: 'Slip',
      fields: {
        name: { type: 'text', label: 'Name' },
        status: { type: 'select', label: 'Status', options: STATUS_OPTIONS },
        ...Object.fromEntries(KINDS.map((k) => [`${k.key}_ref`, { type: 'lookup', label: k.label, reference: k.object, deleteBehavior: 'cascade' }])),
      },
      closedStates: { status: ['settled'] },
    };
    engine.registerApp({
      id: 'com.objectstack.dogfood.closed-state-refusal-title-fields',
      name: 'Closed-state refusal title fields',
      version: '1.0.0',
      type: 'plugin',
      scope: 'system',
      objects: [{ name: TAG, label: 'Tag', fields: { name: { type: 'text', label: 'Name' } } }, ...kindObjects, slip],
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    // Seeded through the driver: the rows are data at rest, whatever a write of each field type would do.
    const put = (object: string, row: Record<string, unknown>) =>
      engine.getDriverForObject(object)!.create(object, { organization_id: DEFAULT_ORGANIZATION_ID, ...row });
    await put(TAG, { id: 'tag1', name: 'Priority' });
    for (const k of KINDS) {
      const title = k.key === 'state' ? {} : { [k.titleField]: k.value };
      await put(k.object, { id: `${k.key}_closed`, status: 'settled', ...title });
      await put(k.object, { id: `${k.key}_root`, status: 'draft', ...(k.key === 'state' ? {} : title) });
      await put(SLIP, { id: `slip_${k.key}`, name: `Slip ${k.key}`, status: 'settled', [`${k.key}_ref`]: `${k.key}_root` });
    }
  }

  const ALL_VALUES = KINDS.map((k) => k.value).filter((v) => v !== 'settled');

  it.each(KINDS.map((k) => [k.key, k] as const))('%s title field: the label form on update, delete and a cascade-delete root', async (_key, k) => {
    await bootKinds();
    const untitled = fill(en.record_closed_untitled, { object: k.label });
    const update = await refusal(() => engine.update(k.object, { id: `${k.key}_closed`, note: 'x' }, by(WRITER)));
    expect(sentenceOf(update), 'update').toBe(untitled);
    const del = await refusal(() => engine.delete(k.object, { where: { id: `${k.key}_closed` }, context: WRITER } as never));
    expect(sentenceOf(del), 'delete').toBe(untitled);
    const cascade = await refusal(() => engine.delete(k.object, { where: { id: `${k.key}_root` }, context: WRITER } as never));
    expect(sentenceOf(cascade), 'cascade-delete root').toBe(fill(en.record_closed_delete_blocked_untitled, { object: k.label, blockingObject: 'Slip' }));
    for (const err of [update, del, cascade]) {
      for (const value of [...ALL_VALUES, `${k.key}_closed`, `${k.key}_root`, 'Priority']) {
        expect(String(err.userMessage), value).not.toContain(value);
      }
    }
  });

  it('control: the same objects with a display-text title field name the title', async () => {
    await bootKinds();
    // The slip's own title field is `name`, display text the generic read returns.
    const err = await refusal(() => engine.update(SLIP, { id: 'slip_internal', name: 'renamed' }, by(WRITER)));
    expect(sentenceOf(err)).toBe(fill(en.record_closed, { object: 'Slip', title: 'Slip internal' }));
  });
});
