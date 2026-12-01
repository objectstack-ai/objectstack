// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D8] The closed-state refusal's title on a real kernel, by what the
 * kernel registers under `security`. `ObjectQLPlugin` hands the engine the
 * service as a source (`SECURITY_SERVICE_SOURCE_SLOT`) and, beside it, a
 * probe that answers whether a `security` service is registered at all,
 * read without building one (`SECURITY_SERVICE_REGISTERED_SLOT`). Only the
 * refusal's title rule reads the probe.
 *
 *  - No `security` service registered: there is no field-level security, so
 *    the refusal names the title D8 gives. The rules on which field a title
 *    is read from still apply first: a title field the generic read does not
 *    return (internal, credential) or whose value is not display text
 *    (reference, a field `closedStates` names) gives the label form there too.
 *  - A `security` service registered and not resolvable (a factory that
 *    throws, or one the sync accessor does not build): the label form.
 *  - Every other reader of the source answers as it did: the `ReadableIds`
 *    resolution and the search's queryable-field read, before and after a
 *    refusal, and the probe builds no factory-registered service.
 *
 * Real `ObjectKernel`, `ObjectQLPlugin`, driver-sql on better-sqlite3
 * `:memory:`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const WRITER = { userId: 'usr_writer', tenantId: DEFAULT_ORGANIZATION_ID, positions: [], permissions: [] } as const;
const by = (context: unknown) => ({ context }) as never;

const STATUS_OPTIONS = [{ label: 'Draft', value: 'draft' }, { label: 'Settled', value: 'settled' }];
const TAG = 'dg_css_tag';
const SLIP = 'dg_css_slip';
const KINDS = [
  { key: 'plain', object: 'dg_css_plain', label: 'Memo', titleField: 'name', def: { type: 'text', label: 'Name' }, value: 'Northwind March' },
  { key: 'internal', object: 'dg_css_internal', label: 'Ledger', titleField: 'code', def: { type: 'text', label: 'Code', internal: true }, value: 'LEDGER-CODE-7' },
  { key: 'credential', object: 'dg_css_credential', label: 'Vault', titleField: 'passcode', def: { type: 'password', label: 'Passcode' }, value: 'PASSCODE-VALUE-7' },
  { key: 'reference', object: 'dg_css_reference', label: 'Tagged', titleField: 'tag', def: { type: 'lookup', label: 'Tag', reference: TAG }, value: 'tag1' },
  { key: 'state', object: 'dg_css_state', label: 'Stage', titleField: 'status', def: undefined, value: 'settled' },
] as const;
const PLAIN = KINDS[0];
const WITHHELD = KINDS.slice(1);

const en = BUILTIN_OPERATION_MESSAGES.en;
const fill = (template: string, params: Record<string, string> = {}) => template.replace(/\{\{(\w+)\}\}/g, (m, k: string) => params[k] ?? m);

interface Refusal { code?: unknown; status?: unknown; message?: unknown; userMessage?: unknown }

async function refusal(run: () => Promise<unknown>): Promise<Refusal> {
  try {
    await run();
  } catch (e) {
    return e as Refusal;
  }
  throw new Error('expected the write to be refused, and it landed');
}

function sentenceOf(err: Refusal): string {
  expect([err.code, err.status]).toEqual(['RECORD_LOCKED', 409]);
  expect(err.message).toBe(`RECORD_LOCKED: ${String(err.userMessage)}`);
  return String(err.userMessage);
}

/** A `security` service the sync accessor never builds: registered as a factory. */
function securityFactoryPlugin(factory: () => unknown): Plugin {
  return {
    name: 'dg-closed-state-security-factory',
    init: async (ctx: PluginContext) => {
      ctx.registerServiceFactory('security', factory);
    },
  } as Plugin;
}

let kernel: ObjectKernel | undefined;
let ql: ObjectQL;

afterEach(async () => {
  try { await kernel?.shutdown(); } catch { /* noop */ }
  kernel = undefined;
});

async function boot(extra: Plugin[] = []): Promise<void> {
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use(new ObjectQLPlugin());
  for (const plugin of extra) await kernel.use(plugin);
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  ql.registerDriver(driver, true);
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
  ql.registerApp({
    id: 'com.objectstack.dogfood.closed-state-refusal-security-source',
    name: 'Closed-state refusal security source',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [{ name: TAG, label: 'Tag', fields: { name: { type: 'text', label: 'Name' } } }, ...kindObjects, slip],
  } as never);
  await ql.syncSchemas();
  await installDefaultOrganization(ql as never);
  // Seeded through the driver: the rows are data at rest, whatever a write of each field type would do.
  const put = (object: string, row: Record<string, unknown>) =>
    ql.getDriverForObject(object)!.create(object, { organization_id: DEFAULT_ORGANIZATION_ID, ...row });
  await put(TAG, { id: 'tag1', name: 'Priority' });
  for (const k of KINDS) {
    const title = k.key === 'state' ? {} : { [k.titleField]: k.value };
    await put(k.object, { id: `${k.key}_closed`, status: 'settled', ...title });
    await put(k.object, { id: `${k.key}_root`, status: 'draft', ...(k.key === 'state' ? {} : title) });
    await put(SLIP, { id: `slip_${k.key}`, name: `Slip ${k.key}`, status: 'settled', [`${k.key}_ref`]: `${k.key}_root` });
  }
}

/** Update, by-id delete and cascade-delete root of one kind, as the writer. */
async function refusalsOf(k: (typeof KINDS)[number]): Promise<{ update: string; del: string; cascade: string }> {
  const update = sentenceOf(await refusal(() => ql.update(k.object, { id: `${k.key}_closed`, note: 'x' }, by(WRITER))));
  const del = sentenceOf(await refusal(() => ql.delete(k.object, { where: { id: `${k.key}_closed` }, context: WRITER } as never)));
  const cascade = sentenceOf(await refusal(() => ql.delete(k.object, { where: { id: `${k.key}_root` }, context: WRITER } as never)));
  return { update, del, cascade };
}

const untitledOf = (k: (typeof KINDS)[number]) => ({
  update: fill(en.record_closed_untitled, { object: k.label }),
  del: fill(en.record_closed_untitled, { object: k.label }),
  cascade: fill(en.record_closed_delete_blocked_untitled, { object: k.label, blockingObject: 'Slip' }),
});

/** What the engine's other readers of the security source answer now. */
async function otherReaders(): Promise<{ readableIds: unknown; searchQueryable: unknown }> {
  const engine = ql as unknown as {
    resolveReadableIdsSecurity(): { kind: string; why?: string };
    resolveSearchQueryableFields(object: string, context: unknown): Promise<unknown>;
  };
  const resolution = engine.resolveReadableIdsSecurity();
  return {
    readableIds: { kind: resolution.kind, threw: typeof resolution.why === 'string' && resolution.why.startsWith('resolving the "security" service threw') },
    searchQueryable: await engine.resolveSearchQueryableFields(PLAIN.object, WRITER),
  };
}

const SOURCE_THREW = { readableIds: { kind: 'unusable', threw: true }, searchQueryable: undefined };

describe('[ADR-0162 D8] the closed-state refusal\'s title, by what the kernel registers under `security`', () => {
  it('no `security` service registered: the refusal names the title, on update, delete and a cascade-delete root', async () => {
    await boot();
    const { update, del, cascade } = await refusalsOf(PLAIN);
    expect(update).toBe(fill(en.record_closed, { object: PLAIN.label, title: PLAIN.value }));
    expect(del).toBe(fill(en.record_closed, { object: PLAIN.label, title: PLAIN.value }));
    expect(cascade).toBe(fill(en.record_closed_delete_blocked, { object: PLAIN.label, title: PLAIN.value, blockingObject: 'Slip' }));
  });

  it.each(WITHHELD.map((k) => [k.key, k] as const))(
    'no `security` service registered, %s title field: the label form, the field rules applying first',
    async (_key, k) => {
      await boot();
      expect(await refusalsOf(k)).toEqual(untitledOf(k));
    },
  );

  it('a `security` service registered as a factory that throws: the label form', async () => {
    await boot([securityFactoryPlugin(() => { throw new Error('the security service cannot be built on this host'); })]);
    expect(await refusalsOf(PLAIN)).toEqual(untitledOf(PLAIN));
  });

  it('a `security` service registered as a factory the sync accessor does not build: the label form, and the refusal builds nothing', async () => {
    let built = 0;
    const svc = {
      getReadFilter: async () => null,
      canReadObject: async () => true,
      getReadableFields: async () => ['id', 'name', 'status', 'note'],
      getQueryableFields: async () => ['id', 'name', 'status', 'note'],
    };
    await boot([securityFactoryPlugin(() => { built += 1; return svc; })]);
    const before = { built, readers: await otherReaders() };
    expect(await refusalsOf(PLAIN)).toEqual(untitledOf(PLAIN));
    expect({ built, readers: await otherReaders() }).toEqual(before);
  });

  it('the other readers of the security source answer as before: no service registered, and one registered that throws', async () => {
    await boot();
    expect(await otherReaders(), 'no service, before a refusal').toEqual(SOURCE_THREW);
    await refusalsOf(PLAIN);
    expect(await otherReaders(), 'no service, after a refusal').toEqual(SOURCE_THREW);
    await kernel!.shutdown();
    kernel = undefined;

    await boot([securityFactoryPlugin(() => { throw new Error('the security service cannot be built on this host'); })]);
    expect(await otherReaders(), 'a throwing factory, before a refusal').toEqual(SOURCE_THREW);
    await refusalsOf(PLAIN);
    expect(await otherReaders(), 'a throwing factory, after a refusal').toEqual(SOURCE_THREW);
  });

  it('a source that throws with no probe beside it names no title', async () => {
    await boot();
    delete (ql as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.objectql.securityServiceRegistered')];
    expect(await refusalsOf(PLAIN)).toEqual(untitledOf(PLAIN));
  });
});
