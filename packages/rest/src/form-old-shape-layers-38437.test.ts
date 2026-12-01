// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D5, #38437] The layered (`getMetaItemLayered`, `/layers`) and
 * per-package (`getMetaItemsPerPackage`) reads of a `form` name serve the
 * form a package still ships as an old shape, the way the by-name read and the
 * list already do: the `view` layers at the same address, projected
 * (`projectViewForms`). Before, a base that ships the form in its `views:`
 * answered `code: null` and an empty per-package layer, so nothing could read
 * an installed app's own document of its form.
 *
 * Every pin runs the REAL protocol over a real `ObjectQL` engine and a real
 * SQL store (the harness of `public-form-two-type-withdrawal.test.ts`): the
 * base ships through `registerApp`, the pair is installed through the package
 * door, and its rows are written through the draft save and the per-item
 * publish.
 *
 * The ablation each pin names was run by hand (remove the named arm, watch the
 * pin turn red, restore) and is recorded on the PR.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import {
  SysMetadataAuditObject,
  SysMetadataCommitObject,
  SysMetadataHistoryObject,
  SysMetadataObject,
  hashSpec,
} from '@objectstack/metadata-core';
import { RestServer } from './rest-server';

const BASE = 'com.example.forms38437';
const PAIR = `${BASE}.custom`;
const OBJECT = 'fol_inquiry';
const NAME = `${OBJECT}.contact`;
const SLUG = 'contact-38437';
const GATE = 'forms38437.read';

type Switch = 'open' | 'closed' | 'off';
const sharing = (state: Switch) => ({
  enabled: state !== 'off',
  allowAnonymous: state !== 'closed',
  publicLink: `/forms/${SLUG}`,
});
const body = (state: Switch, extra: Record<string, unknown> = {}) => ({
  type: 'simple',
  sections: [{ fields: ['name', 'email'] }],
  sharing: sharing(state),
  ...extra,
});
const overrides = { overrides: { package: BASE, basedOn: '1.0.0' } };

/** An authored `form` item at {@link NAME}. */
const formItem = (state: Switch, extra: Record<string, unknown> = {}) => ({
  name: NAME, object: OBJECT, label: 'Contact us', ...body(state), ...extra,
});
/** An old-shape `viewKind: 'form'` item at {@link NAME}: the pre-card Setup switch's row. */
const viewItem = (state: Switch, extra: Record<string, unknown> = {}) => ({
  name: NAME, object: OBJECT, viewKind: 'form', label: 'Contact us',
  config: { ...body(state), data: { provider: 'object', object: OBJECT } },
  ...extra,
});
/** An old-shape container whose `formViews.contact` expands to {@link NAME}: every first-party form until card ④. */
const container = (state: Switch, extra: Record<string, unknown> = {}) => ({
  object: OBJECT,
  formViews: { contact: { ...body(state, extra), data: { provider: 'object', object: OBJECT } } },
});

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

async function boot(ships: { forms?: unknown[]; views?: unknown[] }) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    engine.registry.registerObject(o as any, 'test-package');
  }
  engine.registerApp({
    id: BASE,
    name: 'forms38437',
    version: '1.0.0',
    namespace: 'fol',
    objects: [INQUIRY],
    ...(ships.forms ? { forms: ships.forms } : {}),
    ...(ships.views ? { views: ships.views } : {}),
  } as any);
  await engine.syncSchemas();
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map());
  const rest = new RestServer(mockServer() as any, protocol, { api: { requireAuth: false } } as any);
  rest.registerRoutes();
  const route = (method: string, path: string) => {
    const found = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
    expect(found, `${method} ${path} is registered`).toBeDefined();
    return found!;
  };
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
    manifest: { id, name: id.split('.').join('-'), version: '0.1.0', type: 'app', namespace: 'fol_custom', dependencies: { [BASE]: '^1' } },
  });
  /**
   * A stored row as it exists at rest, written past every door: the shape a
   * deployment upgraded from 18 may still store, which no save door admits
   * on major 19 (ADR-0159 D7).
   */
  const seedRow = async (type: string, packageId: string, item: Record<string, unknown>) => {
    const now = new Date().toISOString();
    await engine.insert('sys_metadata', {
      id: `seed_${type}_${NAME}_${packageId}`, type, name: NAME,
      package_id: packageId, state: 'active', metadata: JSON.stringify(item), checksum: hashSpec(item, type),
      version: 1, created_at: now, updated_at: now,
    }, { context: { isSystem: true } });
  };
  const saveInto = async (type: 'view' | 'form', packageId: string, item: Record<string, unknown>) => {
    await protocol.saveMetaItem({ type, name: NAME, item, mode: 'draft', packageId });
    await protocol.publishMetaItem({ type, name: NAME, packageId });
  };
  /** `GET /api/v1/meta/:type/:name/layers?package=` as a caller holding `systemPermissions`. */
  const layers = async (type: string, packageId: string, systemPermissions: string[]): Promise<Answer> => {
    (rest as any).resolveExecCtx = async () => ({ userId: 'u_reader', systemPermissions });
    const layered = route('GET', '/api/v1/meta/:type/:name/layers');
    const res = makeRes();
    await layered.handler({
      method: 'GET', path: `/api/v1/meta/${type}/${NAME}/layers`, params: { type, name: NAME }, query: { package: packageId }, body: {}, headers: {},
    } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const layered = (packageId?: string) => protocol.getMetaItemLayered({ type: 'form', name: NAME, ...(packageId ? { packageId } : {}) });
  const perPackage = async (packageId: string) => ((await protocol.getMetaItemsPerPackage({ type: 'form', packageId })).items as any[])
    .filter((item) => item?.name === NAME);
  return { protocol, get, post, records, install, seedRow, saveInto, layers, layered, perPackage };
}

type Booted = Awaited<ReturnType<typeof boot>>;
const answered = (a: Answer) => [a.status, a.body?.code];

/** The layer as the pins judge it: the form it is, under whose package, and how it was read. */
const form = (layer: any) => (layer == null ? layer : {
  name: layer.name,
  object: layer.object,
  sharing: layer.sharing,
  packageId: layer._packageId,
  projected: layer._formDefinedIn === 'view',
});
const projected = (state: Switch, packageId = BASE) => ({ name: NAME, object: OBJECT, sharing: sharing(state), packageId, projected: true });

async function closedOnBothDoors(b: Booted) {
  const before = await b.records();
  expect(answered(await b.get())).toEqual([404, 'FORM_NOT_FOUND']);
  expect(answered(await b.post())).toEqual([404, 'FORM_NOT_FOUND']);
  expect(await b.records()).toBe(before);
}

async function openOnBothDoors(b: Booted) {
  const served = await b.get();
  expect(served.status, JSON.stringify(served.body)).toBe(200);
  expect(answered(await b.post())).not.toEqual([404, 'FORM_NOT_FOUND']);
}

describe('#38437 the form layered and per-package reads serve an old-shape base', () => {
  beforeAll(() => { delete process.env.OS_METADATA_WRITABLE; });
  beforeEach(() => { ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes(); });

  // Ablation: the `form` arm of `getMetaItemLayered` removed → `code` and
  // `effective` read `null`; the `form` arm of `getMetaItemsPerPackage`
  // removed → the per-package layer reads `[]`.
  it('pin 1: an old-shape base, no pair, reads as its projected form; on 19 its doors serve no form (ADR-0159 D7)', async () => {
    const b = await boot({ views: [container('open')] });
    for (const at of [BASE, undefined]) {
      const L = await b.layered(at);
      expect(form(L.code)).toEqual(projected('open'));
      expect(form(L.effective)).toEqual(projected('open'));
      expect(L.overlay).toBeNull();
    }
    expect((await b.perPackage(BASE)).map(form)).toEqual([projected('open')]);
    // [ADR-0159 D7] The projection serves no content on 19: no door serves an
    // old-shape base's form.
    await closedOnBothDoors(b);
  });

  // Ablation: the arm removed → `code` reads `null` at both addresses.
  it('pin 2: a form override in the pair: code is the base\'s projected document, effective and overlay the override', async () => {
    const b = await boot({ views: [container('open')] });
    await b.install(PAIR);
    await b.saveInto('form', PAIR, formItem('closed', overrides));
    for (const at of [PAIR, BASE]) {
      const L = await b.layered(at);
      expect(form(L.code), at).toEqual(projected('open'));
      expect(form(L.overlay)?.sharing, at).toEqual(sharing('closed'));
      expect(form(L.overlay)?.projected, at).toBe(false);
      expect(form(L.effective)?.sharing, at).toEqual(sharing('closed'));
      expect(form(L.effective)?.projected, at).toBe(false);
    }
    // The pair holds the override, not a projection of the base.
    expect((await b.perPackage(PAIR)).map((item) => form(item).projected)).toEqual([false]);
    await closedOnBothDoors(b);
  });

  // Ablation: the arm's `effective` half removed → `effective` reads `null`.
  it('pin 3: a pre-card view override in the pair, no form row: effective is the override\'s projection', async () => {
    const b = await boot({ views: [container('open')] });
    await b.install(PAIR);
    // The pre-card override is a stored old-shape row: the `view` door refuses the shape on 19.
    await b.seedRow('view', PAIR, viewItem('closed', overrides));
    const L = await b.layered(BASE);
    expect(form(L.code)).toEqual(projected('open'));
    expect(L.overlay).toBeNull();
    expect(form(L.effective)?.sharing).toEqual(sharing('closed'));
    expect(form(L.effective)?.projected).toBe(true);
    await closedOnBothDoors(b);
  });

  // Ablation: the arm removed → `code` reads `null` and the per-package
  // layer `[]`: the shipped-off judgement would see no base.
  it('pin 4: a base that ships the form switched off reads as switched off through both reads', async () => {
    const b = await boot({ views: [container('off')] });
    const L = await b.layered(BASE);
    expect(form(L.code)).toEqual(projected('off'));
    expect(form(L.code).sharing.enabled).toBe(false);
    expect(form(L.effective)).toEqual(projected('off'));
    expect((await b.perPackage(BASE)).map(form)).toEqual([projected('off')]);
    await closedOnBothDoors(b);
  });

  // Control: no `view` layer is read for an authored item, and the answer is
  // the generic one (no projection added beside it).
  it('pin 5: an authored form item reads as before', async () => {
    const b = await boot({ forms: [formItem('open')] });
    const L = await b.layered(BASE);
    expect(form(L.code)).toEqual({ ...projected('open'), projected: false });
    expect(form(L.effective)).toEqual({ ...projected('open'), projected: false });
    expect(L.overlay).toBeNull();
    expect((await b.perPackage(BASE)).map(form)).toEqual([{ ...projected('open'), projected: false }]);
    await openOnBothDoors(b);
  });

  // The doors read the per-package `form` layer for withdrawals only, so the
  // projection it now carries can only narrow. Each fixture of pins 1–4
  // answers as it did before the arm (measured with the arm removed: the same
  // status, `code` and record count) — held by the door assertions of pins
  // 1–4, and here for an open base whose pair holds an open override.
  it('pin 6: both doors answer as before over an open override of an open old-shape base', async () => {
    const b = await boot({ views: [container('open')] });
    await b.install(PAIR);
    await b.saveInto('form', PAIR, formItem('open', overrides));
    await openOnBothDoors(b);
  });

  // [card ② item 2] A caller refused the base's `view` code is refused its
  // projected `form` code: the projection carries the form's audience gate.
  // Ablation: the arm removed → the `form` read answers absent (`404`) for
  // every caller, so it no longer reads the gate at all.
  it('pin 7: the read gate refuses the projected form code to a caller refused the view code', async () => {
    const b = await boot({ views: [container('open', { requiredPermissions: [GATE] })] });
    const refusedView = await b.layers('view', BASE, []);
    const refusedForm = await b.layers('form', BASE, []);
    expect(refusedView.status, JSON.stringify(refusedView.body)).toBe(403);
    expect(refusedView.body?.error?.code).toBe('PERMISSION_DENIED');
    expect([refusedForm.status, refusedForm.body]).toEqual([refusedView.status, refusedView.body]);
    const servedView = await b.layers('view', BASE, [GATE]);
    const servedForm = await b.layers('form', BASE, [GATE]);
    expect(servedView.status, JSON.stringify(servedView.body)).toBe(200);
    expect(servedForm.status, JSON.stringify(servedForm.body)).toBe(200);
    expect(form(servedForm.body?.data?.code ?? servedForm.body?.code)).toEqual(projected('open'));
  });
});
