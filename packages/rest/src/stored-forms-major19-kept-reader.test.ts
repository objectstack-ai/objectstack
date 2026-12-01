// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D5, D6 rules 10 and 11, D7; card ⑤b #37112] What both public form
 * doors answer on a major-19 build for a stored row of the old shapes.
 *
 * Since @objectstack/spec 19 a `view` holds lists only: no door admits
 * `view.form`, `view.formViews` or `viewKind: 'form'`, and no read serves form
 * content from a `view` row. A deployment upgraded from 18 may still store
 * such rows. They are read, never refused and never rewritten by a read, and
 * these pins hold what `GET /api/v1/forms/:slug` and
 * `POST /api/v1/forms/:slug/submit` answer at the address of a package's open
 * `form` item while one stands:
 *
 *  - a stored old-shape body whose form is switched off (the link kept);
 *  - a stored old-shape row of the form's name whose form names no link;
 *  - a stored row of the form's name that carries no form at all (a list),
 *    in each binding ADR-0159 D5 bounds the reading to.
 *
 * Every row is seeded as the store holds it at rest (the save door refuses the
 * shapes; the last describe pins that refusal), and every pin reads status,
 * `code` and the record count on both doors. The harness is the one of
 * `stored-forms-switch-37112.test.ts`: the real protocol on a real `ObjectQL`
 * engine and SQL store.
 *
 * Ablations (each run, rebuilt and restored; recorded in the PR):
 *  - describe 1: `oldShapeFormWithdrawals` answers no withdrawal;
 *  - describe 2: `readEffectiveFormList` serves the package's source item
 *    under a stored `view` row that holds a form;
 *  - describe 3: the same read serves it under a stored `view` row that holds
 *    no form;
 *  - describe 4: the address clash judges the served `form` list alone.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import {
  ObjectStackProtocolImplementation,
  resetEnvWritableMetadataTypes,
} from '@objectstack/metadata-protocol';
import {
  SysMetadataAuditObject,
  SysMetadataCommitObject,
  SysMetadataHistoryObject,
  SysMetadataObject,
  hashSpec,
} from '@objectstack/metadata-core';
import { RestServer } from './rest-server';

const BASE = 'com.example.forms19';
const PAIR = `${BASE}.custom`;
const DEPENDENT = 'com.default.acme-forms19';
const OBJECT = 'fkr_inquiry';
const NAME = `${OBJECT}.contact`;
const SLUG = 'contact-19';

const overrides = { overrides: { package: BASE, basedOn: '1.0.0' } };
const sharing = (open: boolean) => ({ enabled: true, allowAnonymous: open, publicLink: `/forms/${SLUG}` });
const body = (open: boolean | null) => ({
  type: 'simple',
  sections: [{ fields: ['name', 'email'] }],
  ...(open === null ? {} : { sharing: sharing(open) }),
});
/** The major-19 shape: a `form` item, bound with `object`. */
const formItem = (open: boolean | null, extra: Record<string, unknown> = {}) => ({
  name: NAME, object: OBJECT, label: 'Contact us', ...body(open), ...extra,
});
/** A stored old-shape item row: `viewKind: 'form'`, the body under `config`. */
const oldShapeItem = (open: boolean | null, extra: Record<string, unknown> = {}) => ({
  name: NAME, object: OBJECT, viewKind: 'form', label: 'Contact us',
  config: { ...body(open), data: { provider: 'object', object: OBJECT } },
  ...extra,
});
/** A stored old-shape container row: the form under `formViews.contact`, served as {@link NAME}. */
const oldShapeContainer = (open: boolean | null) => ({
  name: OBJECT, object: OBJECT,
  formViews: { contact: { ...body(open), data: { provider: 'object', object: OBJECT } } },
});
const listConfig = { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } };
/** A stored list item of the form's name. */
const LIST = { name: NAME, object: OBJECT, viewKind: 'list', label: 'A list', config: listConfig };
/** A stored package-less container whose bare `list` expands to `OBJECT.CONTAINER`: a list at the form's name. */
const LIST_CONTAINER = { name: 'contact', object: OBJECT, list: listConfig };

const INQUIRY = {
  name: OBJECT,
  label: 'Inquiry',
  fields: {
    name: { name: 'name', type: 'text' as const, label: 'Name' },
    email: { name: 'email', type: 'text' as const, label: 'Email' },
  },
};

function mockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeRes() {
  const res: any = {
    header: () => res,
    setHeader: () => res,
    send: (b: unknown) => { res._json = b; return res; },
    write: () => true,
    end: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (b: unknown) => { res._json = b; return res; },
  };
  return res;
}

interface Answer { status: number; body: any }

const engines: ObjectQL[] = [];

/** A deployment whose read-only package {@link BASE} ships the form OPEN, as a `form` item. */
async function boot(ships: { forms?: unknown[] } = { forms: [formItem(true)] }) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    engine.registry.registerObject(o as any, 'test-package');
  }
  engine.registerApp({
    id: BASE, name: 'forms19', version: '1.0.0', namespace: 'fkr', objects: [INQUIRY],
    ...(ships.forms ? { forms: ships.forms } : {}),
  } as any);
  await engine.syncSchemas();
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map());
  const rest = new RestServer(mockServer() as any, protocol, { api: { requireAuth: false } } as any);
  rest.registerRoutes();
  const route = (method: string, path: string) => rest.getRoutes().find((r: any) => r.method === method && r.path === path)!;
  const resolve = route('GET', '/api/v1/forms/:slug');
  const submit = route('POST', '/api/v1/forms/:slug/submit');
  const get = async (): Promise<Answer> => {
    const res = makeRes();
    await resolve.handler({ params: { slug: SLUG }, query: {}, headers: {} } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const post = async (): Promise<Answer> => {
    const res = makeRes();
    await submit.handler({ params: { slug: SLUG }, body: { name: 'Ada', email: 'ada@example.test' }, headers: {} } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const records = async () => ((await engine.find(OBJECT, {}, { context: { isSystem: true } })) as unknown[]).length;
  const install = async (id: string) => protocol.installPackage({
    manifest: { id, name: id.split('.').join('-'), version: '0.1.0', type: 'app', namespace: id === PAIR ? 'fkr_custom' : 'fkr_acme', dependencies: { [BASE]: '^1' } },
  });
  /** A stored row as it exists at rest, written past every door. */
  const seedRow = async (type: string, name: string, packageId: string | null, item: Record<string, unknown>) => {
    const now = new Date().toISOString();
    await engine.insert('sys_metadata', {
      id: `seed_${type}_${name}_${packageId ?? 'unbound'}`, type, name,
      package_id: packageId, state: 'active', metadata: JSON.stringify(item), checksum: hashSpec(item, type),
      version: 1, created_at: now, updated_at: now,
    }, { context: { isSystem: true } });
  };
  /** The forms of {@link NAME} the effective `form` list serves: `[package, open]` each. */
  const servedForms = async () => ((await protocol.getMetaItems({ type: 'form' })).items as any[])
    .filter((f) => f?.name === NAME)
    .map((f) => [f._packageId ?? null, f.sharing?.allowAnonymous ?? null]);
  /** Every stored row, as the store holds it. */
  const rows = async () => JSON.stringify(((await engine.find('sys_metadata', {}, { context: { isSystem: true } })) as any[])
    .map((r) => [r.type, r.name, r.package_id ?? null, r.state, typeof r.metadata === 'string' ? r.metadata : JSON.stringify(r.metadata), r.checksum])
    .sort((a, c) => JSON.stringify(a).localeCompare(JSON.stringify(c))));
  return { engine, protocol, get, post, records, install, seedRow, servedForms, rows };
}

type Booted = Awaited<ReturnType<typeof boot>>;

/** Both doors' answers — status and `code` — and the record count the pair left behind. */
async function doors(b: Booted) {
  const before = await b.records();
  const get = await b.get();
  const post = await b.post();
  const wrote = (await b.records()) - before;
  return { get: [get.status, get.body?.code ?? null], post: [post.status, post.body?.code ?? null], wrote };
}

const CLOSED = { get: [404, 'FORM_NOT_FOUND'], post: [404, 'FORM_NOT_FOUND'], wrote: 0 };
/**
 * The package's form as it answers with no stored row over it: served, and the
 * submit reaches the object's own rules. This harness composes no tenancy
 * service, so the insert is refused for its `organization_id`; a closed
 * address answers 404 before any of that is read.
 */
const OPEN = { get: [200, null], post: [400, 'VALIDATION_FAILED'], wrote: 0 };

/** The binding a stored row is seeded in, and the package it needs installed first. */
const BINDINGS = [
  { binding: 'the package\'s declared override', packageId: PAIR, extra: overrides },
  { binding: 'the read-only package itself', packageId: BASE, extra: {} },
  { binding: 'no package', packageId: null, extra: {} },
] as const;

describe('#37112 a stored old-shape row on a major-19 build, at a package\'s open `form` item', () => {
  const savedWritable = process.env.OS_METADATA_WRITABLE;
  beforeAll(() => { delete process.env.OS_METADATA_WRITABLE; });
  beforeEach(() => {
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
  });
  afterAll(async () => {
    if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
    else process.env.OS_METADATA_WRITABLE = savedWritable;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
    for (const engine of engines) await engine.destroy().catch(() => {});
  });

  it('the premise: with no stored row over it, the package\'s `form` item is served and its submit reaches the object', async () => {
    const b = await boot();
    expect(await b.servedForms()).toEqual([[BASE, true]]);
    expect(await doors(b)).toEqual(OPEN);
  });

  describe('a stored old-shape body that switches the form off answers 404 at its link', () => {
    it('an item row of the name in a dependent package: the `form` list still serves the package\'s open item, and both doors answer 404', async () => {
      const b = await boot();
      await b.install(DEPENDENT);
      await b.seedRow('view', NAME, DEPENDENT, oldShapeItem(false));
      const stored = await b.rows();
      // The effective `form` list serves the package's open item alone: the
      // stored body is the only thing that closes the address.
      expect(await b.servedForms()).toEqual([[BASE, true]]);
      expect(await doors(b)).toEqual(CLOSED);
      // A read rewrites nothing.
      expect(await b.rows()).toBe(stored);
    });

    it('an item row beside an open stored `form` row of the name, both in the package\'s declared override: the `form` row is served, and both doors answer 404', async () => {
      const b = await boot();
      await b.install(PAIR);
      await b.seedRow('form', NAME, PAIR, formItem(true, overrides));
      expect(await doors(b)).toEqual(OPEN);
      await b.seedRow('view', NAME, PAIR, oldShapeItem(false, overrides));
      const stored = await b.rows();
      // The stored `form` row is the served row of the address, open: the
      // stored old-shape body is the only thing that closes it.
      expect((await b.servedForms()).map(([, open]) => open)).toEqual([true]);
      expect(await doors(b)).toEqual(CLOSED);
      expect(await b.rows()).toBe(stored);
    });

    it('an item row beside an open stored `form` row of the name, both in no package: the `form` row is served, and both doors answer 404', async () => {
      const b = await boot({});
      await b.seedRow('form', NAME, null, formItem(true));
      expect(await doors(b)).toEqual(OPEN);
      await b.seedRow('view', NAME, null, oldShapeItem(false));
      expect(await b.servedForms()).toEqual([[null, true]]);
      expect(await doors(b)).toEqual(CLOSED);
    });

    it('a container row bound to the package whose `formViews` entry of the name is switched off: both doors answer 404', async () => {
      const b = await boot();
      expect(await doors(b)).toEqual(OPEN);
      await b.seedRow('view', OBJECT, BASE, oldShapeContainer(false));
      const stored = await b.rows();
      expect(await doors(b)).toEqual(CLOSED);
      expect(await b.rows()).toBe(stored);
    });

    it.each(BINDINGS)('an item row of the name in $binding: both doors answer 404', async ({ packageId, extra }) => {
      const b = await boot();
      if (packageId === PAIR) await b.install(PAIR);
      await b.seedRow('view', NAME, packageId, oldShapeItem(false, extra));
      expect(await doors(b)).toEqual(CLOSED);
    });
  });

  describe('a stored old-shape row of the name whose form names no link answers 404 at the package\'s link', () => {
    it.each(BINDINGS)('in $binding: nothing of the name is served, and both doors answer 404', async ({ packageId, extra }) => {
      const b = await boot();
      if (packageId === PAIR) await b.install(PAIR);
      expect(await doors(b)).toEqual(OPEN);
      await b.seedRow('view', NAME, packageId, oldShapeItem(null, extra));
      const stored = await b.rows();
      expect(await b.servedForms()).toEqual([]);
      expect(await doors(b)).toEqual(CLOSED);
      expect(await b.rows()).toBe(stored);
    });
  });

  describe('a stored row of the name that carries no form answers 404 at the package\'s link', () => {
    it.each(BINDINGS)('a list item in $binding: nothing of the name is served, and both doors answer 404', async ({ packageId, extra }) => {
      const b = await boot();
      if (packageId === PAIR) await b.install(PAIR);
      expect(await doors(b)).toEqual(OPEN);
      await b.seedRow('view', NAME, packageId, { ...LIST, ...extra });
      expect(await b.servedForms()).toEqual([]);
      expect(await doors(b)).toEqual(CLOSED);
    });

    it('a package-less container whose expansion writes a list at the name: both doors answer 404', async () => {
      const b = await boot();
      expect(await doors(b)).toEqual(OPEN);
      await b.seedRow('view', LIST_CONTAINER.name, null, LIST_CONTAINER);
      expect(await b.servedForms()).toEqual([]);
      expect(await doors(b)).toEqual(CLOSED);
    });
  });

  describe('a stored old-shape form still holds the public address its link names (ruled question 3 = A)', () => {
    const OTHER = `${OBJECT}.other`;
    /** A `form` of another name, saved open on {@link SLUG}: the refusal, or `undefined` once saved. */
    const saveOther = (b: Booted) => b.protocol
      .saveMetaItem({ type: 'form', name: OTHER, packageId: DEPENDENT, mode: 'draft', item: { ...formItem(true), name: OTHER } })
      .then(() => undefined, (e: any) => e);

    it.each([
      { row: 'an item row in no package that switches the form off', name: NAME, packageId: null, item: oldShapeItem(false) },
      { row: 'a container row bound to the package whose `formViews` entry is switched off', name: OBJECT, packageId: BASE, item: oldShapeContainer(false) },
    ])('$row: a `form` of another name left open on that address is refused 409 FORM_ADDRESS_TAKEN, and nothing is written', async ({ name, packageId, item }) => {
      const b = await boot({});
      await b.install(DEPENDENT);
      await b.seedRow('view', name, packageId, item);
      const stored = await b.rows();
      // No read serves the stored form, and it still holds its address.
      expect(await b.servedForms()).toEqual([]);
      const err = await saveOther(b);
      expect([err?.code, err?.status]).toEqual(['FORM_ADDRESS_TAKEN', 409]);
      expect(err?.holder).toEqual({ name: NAME, packageId });
      expect(await b.rows()).toBe(stored);
      expect(await doors(b)).toEqual(CLOSED);
    });

    it('CONTROL: with no stored row on the address, the same save is admitted', async () => {
      const b = await boot({});
      await b.install(DEPENDENT);
      expect(await saveOther(b)).toBeUndefined();
    });
  });

  describe('the served `view` reads hold lists only, and the stored row stays as stored', () => {
    it('a stored old-shape item row is in no `view` list and answers no item by name; a stored list of another name is served by both', async () => {
      const OTHER = `${OBJECT}.all`;
      const b = await boot();
      await b.seedRow('view', NAME, null, oldShapeItem(false));
      await b.seedRow('view', OTHER, null, { ...LIST, name: OTHER });
      const stored = await b.rows();
      const listed = ((await b.protocol.getMetaItems({ type: 'view' })).items as any[]).map((v) => v?.name);
      expect(listed).toContain(OTHER);
      expect(listed).not.toContain(NAME);
      expect((await b.protocol.getMetaItem({ type: 'view', name: OTHER })).item?.name).toBe(OTHER);
      expect((await b.protocol.getMetaItem({ type: 'view', name: NAME })).item).toBeUndefined();
      // …and the row is still there, byte-equal, and still closes the form.
      expect(await b.rows()).toBe(stored);
      expect(await doors(b)).toEqual(CLOSED);
    });

    it('a save-back of an old-shape container is refused, so no stored state is lost: the by-name `view` read serves the stored container whole, the same body saved back through the `view` door answers 422, and the row and both doors stay as they were', async () => {
      const b = await boot();
      expect(await doors(b)).toEqual(OPEN);
      await b.seedRow('view', OBJECT, BASE, oldShapeContainer(false));
      const stored = await b.rows();
      expect(await doors(b)).toEqual(CLOSED);
      // The console's read-merge-write: the served body, its read envelope dropped.
      const served = (await b.protocol.getMetaItem({ type: 'view', name: OBJECT })).item;
      expect(served?.formViews?.contact?.sharing).toEqual(sharing(false));
      const { _packageId, _provenance, _diagnostics, ...body } = served;
      const err: any = await b.protocol.saveMetaItem({ type: 'view', name: OBJECT, item: body }).then(() => undefined, (e: unknown) => e);
      expect([err?.code, err?.status]).toEqual(['INVALID_METADATA', 422]);
      expect(((err?.issues ?? []) as any[]).map((i) => (Array.isArray(i.path) ? i.path.join('.') : String(i.path ?? '')))).toContain('formViews');
      expect(await b.rows()).toBe(stored);
      expect(await doors(b)).toEqual(CLOSED);
    });
  });
});

describe('#37112 the save door refuses the three old shapes with their prescription', () => {
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });

  const refusal = async (item: Record<string, unknown>, name: string) => {
    const b = await boot();
    await b.install(DEPENDENT);
    const stored = await b.rows();
    const err: any = await b.protocol.saveMetaItem({ type: 'view', name, item, mode: 'draft', packageId: DEPENDENT }).then(
      () => undefined,
      (e: unknown) => e,
    );
    return {
      code: err?.code,
      status: err?.status,
      paths: ((err?.issues ?? []) as any[]).map((i) => (Array.isArray(i.path) ? i.path.join('.') : String(i.path ?? ''))),
      messages: ((err?.issues ?? []) as any[]).map((i) => String(i.message)),
      wrote: (await b.rows()) !== stored,
    };
  };

  it('`view.form`: 422 INVALID_METADATA located at `form`, and no row is written', async () => {
    const r = await refusal({ name: OBJECT, object: OBJECT, list: listConfig, form: { ...body(true), data: { provider: 'object', object: OBJECT } } }, OBJECT);
    expect([r.code, r.status, r.wrote]).toEqual(['INVALID_METADATA', 422, false]);
    expect(r.paths).toContain('form');
    expect(r.messages.find((m) => m.startsWith('`view.form` was removed in @objectstack/spec 19.0.0'))).toBeDefined();
  });

  it('`view.formViews`: 422 INVALID_METADATA located at `formViews`, and no row is written', async () => {
    const r = await refusal({ ...oldShapeContainer(true), list: listConfig }, OBJECT);
    expect([r.code, r.status, r.wrote]).toEqual(['INVALID_METADATA', 422, false]);
    expect(r.paths).toContain('formViews');
    expect(r.messages.find((m) => m.startsWith('`view.formViews` was removed in @objectstack/spec 19.0.0'))).toBeDefined();
  });

  it('`viewKind: \'form\'`: 422 INVALID_METADATA located at `viewKind`, and no row is written', async () => {
    const r = await refusal(oldShapeItem(true), NAME);
    expect([r.code, r.status, r.wrote]).toEqual(['INVALID_METADATA', 422, false]);
    expect(r.paths).toContain('viewKind');
    expect(r.messages.find((m) => m.startsWith("`view.viewKind: 'form'` was removed in @objectstack/spec 19.0.0"))).toBeDefined();
  });
});
