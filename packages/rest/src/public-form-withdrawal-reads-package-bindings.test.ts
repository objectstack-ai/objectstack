// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6 rules 6, 10 and 11, D7] Withdrawal reads in every package
 * binding.
 *
 * A package ships a public form as a `form` item. An administrator's
 * withdrawal of it may sit in a stored row of an old shape (a
 * `viewKind: 'form'` item, or a container's `formViews` entry), switched off
 * with its link kept, and bound to any package: the package's declared
 * override pair, the package itself, no package, or a package that depends on
 * it. Each binding is pinned on both public form doors
 * (`GET /api/v1/forms/:slug`, `POST /api/v1/forms/:slug/submit`), over a real
 * `ObjectQL` engine and SQL store, with the package registered through the
 * engine's `manifest` service: status, `code`, the record count, and the
 * stored row byte-equal after the reads. The controls pin what stays open.
 * The ablation is recorded on the PR.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import {
  ObjectStackProtocolImplementation,
  resetEnvWritableMetadataTypes,
} from '@objectstack/metadata-protocol';
import { hashSpec } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';

const BASE = 'com.example.pre19leads';
const PAIR = `${BASE}.custom`;
const DEPENDENT = 'com.default.acme-pre19leads';
const OBJECT = 'frw_lead';
const KEY = 'web_to_lead';
/** The name the package ships its public form under (`OBJECT.KEY`). */
const NAME = `${OBJECT}.${KEY}`;
const SLUG = 'contact-us-bindings';
const RANGE = '^18.6.0';

const sharing = (anonymous: boolean, enabled = true) => ({ enabled, allowAnonymous: anonymous, publicLink: `/forms/${SLUG}` });
const formBody = (anonymous: boolean, enabled = true) => ({
  type: 'simple',
  title: 'Contact us',
  data: { provider: 'object', object: OBJECT },
  sharing: sharing(anonymous, enabled),
  sections: [{ fields: [{ field: 'name' }, { field: 'email' }] }],
});

const LEAD = {
  name: OBJECT,
  label: 'Lead',
  fields: {
    name: { name: 'name', type: 'text' as const, label: 'Name' },
    email: { name: 'email', type: 'text' as const, label: 'Email' },
  },
};

/**
 * The package as a build before 19 ships it: the lead container holds a list,
 * an internal record form in its default slot, and the public web-to-lead
 * form under `formViews`, open.
 */
const pre19Body = () => ({
  id: BASE,
  name: 'pre19-leads',
  namespace: 'frw',
  version: '6.7.0',
  type: 'app',
  engines: { protocol: RANGE },
  objects: [LEAD],
  views: [{
    name: OBJECT,
    object: OBJECT,
    list: { type: 'grid', columns: [{ field: 'name' }, { field: 'email' }] },
    form: { type: 'simple', sections: [{ fields: [{ field: 'name' }] }] },
    formViews: { [KEY]: formBody(true) },
  }],
});

/**
 * That package's release artifact (ADR-0130 D4), registered through the
 * engine's `manifest` service: its artifact door replays the form move, so the
 * package serves the public form as a `form` item.
 */
const pre19Artifact = () => ({
  id: BASE, name: 'pre19-leads', version: '6.7.0', type: 'app', engines: { protocol: RANGE },
  packages: [{ manifest: pre19Body() }],
});

/**
 * The package as a 19 build ships it: the web-to-lead form a `form` item, and
 * the lead container a list.
 */
const native19Artifact = () => ({
  id: BASE, name: 'pre19-leads', version: '6.7.0', type: 'app', engines: { protocol: '^19.0.0' },
  packages: [{
    manifest: {
      ...pre19Body(),
      engines: { protocol: '^19.0.0' },
      views: [{ name: OBJECT, object: OBJECT, list: { type: 'grid', columns: [{ field: 'name' }, { field: 'email' }] } }],
      forms: [{
        name: NAME, object: OBJECT, type: 'simple', title: 'Contact us', sharing: sharing(true),
        sections: [{ fields: [{ field: 'name' }, { field: 'email' }] }],
      }],
    },
  }],
});

/** Each artifact the package arrives as. */
const ARTIFACTS = [
  { artifact: 'the replayed artifact of a build before 19', build: pre19Artifact },
  { artifact: 'the artifact of a 19 build', build: native19Artifact },
] as const;

/** Each switch a withdrawal sets, its link kept, and how the stored row spells it. */
const ARMS = [
  { arm: 'allowAnonymous: false', anonymous: false, enabled: true, mark: '\\"allowAnonymous\\":false' },
  { arm: 'enabled: false', anonymous: true, enabled: false, mark: '\\"enabled\\":false' },
] as const;
type Arm = (typeof ARMS)[number];

const overrides = { overrides: { package: BASE, basedOn: '6.7.0' } };
/** A stored old-shape item row: the form withdrawn by `arm`, its link kept. */
const oldShapeItem = (arm: Arm, extra: Record<string, unknown> = {}) => ({
  name: NAME, object: OBJECT, viewKind: 'form', label: 'Contact us',
  config: formBody(arm.anonymous, arm.enabled),
  ...extra,
});
/** A stored old-shape container row whose `formViews` entry of the key is withdrawn by `arm`. */
const oldShapeContainer = (arm: Arm, extra: Record<string, unknown> = {}) => ({
  name: OBJECT, object: OBJECT,
  formViews: { [KEY]: formBody(arm.anonymous, arm.enabled) },
  ...extra,
});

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
type ManifestService = { register(artifact: unknown, options?: { source?: 'code' | 'marketplace' }): Promise<void> };

const kernels: ObjectKernel[] = [];

/**
 * A deployment with the sys-metadata store, the package's artifact registered
 * through the engine's `manifest` service, and the stored rows `seed` writes as
 * they sit at rest. `seedFirst` writes them before the artifact registers (a
 * restart: the rows were there first); otherwise after it (the dependent
 * packages a row is bound to install against the registered package).
 */
async function boot(
  seed: (b: { seedRow: SeedRow; install: (id: string) => Promise<unknown> }) => Promise<void> = async () => {},
  { seedFirst = false, artifact = native19Artifact }: { seedFirst?: boolean; artifact?: () => unknown } = {},
) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
  kernels.push(kernel);
  await kernel.use(new ObjectQLPlugin(engine));
  await kernel.bootstrap();
  engine.registry.logLevel = 'silent';
  // The plugin's boot already registered the sys-metadata objects
  // (`com.objectstack.metadata-objects`); their tables are created here.
  await engine.syncSchemas();
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map());
  const manifest = kernel.getService<ManifestService>('manifest');

  /** A stored row as it exists at rest, written past every door. */
  const seedRow: SeedRow = async (type, name, packageId, item) => {
    const now = new Date().toISOString();
    await engine.insert('sys_metadata', {
      id: `seed_${type}_${name}_${packageId ?? 'unbound'}`, type, name,
      package_id: packageId, state: 'active', metadata: JSON.stringify(item), checksum: hashSpec(item, type),
      version: 1, created_at: now, updated_at: now,
    }, { context: { isSystem: true } });
  };
  const install = async (id: string) => protocol.installPackage({
    manifest: { id, name: id.split('.').join('-'), version: '0.1.0', type: 'app', namespace: id === PAIR ? 'frw_custom' : 'frw_acme', dependencies: { [BASE]: '^6' } },
  });

  if (seedFirst) await seed({ seedRow, install });
  await manifest.register(artifact());
  await engine.syncSchemas();
  if (!seedFirst) await seed({ seedRow, install });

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
  /** The forms of {@link NAME} the effective `form` list serves: `[package, open]` each. */
  const servedForms = async () => ((await protocol.getMetaItems({ type: 'form' })).items as any[])
    .filter((f) => f?.name === NAME)
    .map((f) => [f._packageId ?? null, f.sharing?.allowAnonymous ?? null]);
  /** Every stored row, as the store holds it. */
  const rows = async () => JSON.stringify(((await engine.find('sys_metadata', {}, { context: { isSystem: true } })) as any[])
    .map((r) => [r.type, r.name, r.package_id ?? null, r.state, typeof r.metadata === 'string' ? r.metadata : JSON.stringify(r.metadata), r.checksum])
    .sort((a, c) => JSON.stringify(a).localeCompare(JSON.stringify(c))));
  return { engine, protocol, get, post, records, servedForms, rows };
}

type SeedRow = (type: string, name: string, packageId: string | null, item: Record<string, unknown>) => Promise<void>;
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
 * service, so the insert is refused for its `organization_id` (as in the kept
 * reader's own pins); a closed address answers 404 before any of that is read.
 */
const OPEN = { get: [200, null], post: [400, 'VALIDATION_FAILED'], wrote: 0 };

/** Each place a deployment could hold the withdrawal, and the package it needs installed first. */
const WITHDRAWALS = [
  { row: 'an item row in the package\'s declared override', type: 'view', name: NAME, packageId: PAIR, install: PAIR, item: (arm: Arm) => oldShapeItem(arm, overrides) },
  { row: 'an item row bound to the package itself', type: 'view', name: NAME, packageId: BASE, install: null, item: (arm: Arm) => oldShapeItem(arm) },
  { row: 'an item row in no package', type: 'view', name: NAME, packageId: null, install: null, item: (arm: Arm) => oldShapeItem(arm) },
  { row: 'an item row in a dependent package', type: 'view', name: NAME, packageId: DEPENDENT, install: DEPENDENT, item: (arm: Arm) => oldShapeItem(arm) },
  { row: 'a container row bound to the package itself', type: 'view', name: OBJECT, packageId: BASE, install: null, item: (arm: Arm) => oldShapeContainer(arm) },
  { row: 'a container row in the package\'s declared override', type: 'view', name: OBJECT, packageId: PAIR, install: PAIR, item: (arm: Arm) => oldShapeContainer(arm, overrides) },
  { row: 'a container row in the package\'s pair, no override block', type: 'view', name: OBJECT, packageId: PAIR, install: PAIR, item: (arm: Arm) => oldShapeContainer(arm) },
  { row: 'a container row in no package', type: 'view', name: OBJECT, packageId: null, install: null, item: (arm: Arm) => oldShapeContainer(arm) },
  { row: 'a container row in a dependent package', type: 'view', name: OBJECT, packageId: DEPENDENT, install: DEPENDENT, item: (arm: Arm) => oldShapeContainer(arm) },
] as const;

/** Each placement under each arm. */
const CELLS = WITHDRAWALS.flatMap((w) => ARMS.map((a) => ({ ...w, arm: a.arm, mark: a.mark, item: () => w.item(a) })));

describe('[ADR-0159 D6 rule 10, D7] withdrawal reads in every package binding', () => {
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
    while (kernels.length) {
      const kernel = kernels.pop()!;
      if (kernel.getState() === 'running') await kernel.shutdown().catch(() => {});
    }
  });

  describe.each(ARTIFACTS)('the package as $artifact', ({ build }) => {
    it('CONTROL: with no stored withdrawal, the form is served at its link and its submit reaches the object', async () => {
      const b = await boot(async () => {}, { artifact: build });
      expect(await b.servedForms()).toEqual([[BASE, true]]);
      expect(await doors(b)).toEqual(OPEN);
    });

    describe('a stored old-shape withdrawal answers 404 on both doors, whatever its binding', () => {
      it.each(CELLS)('$row, withdrawn by `$arm`: both doors answer 404, nothing is written, and the stored row is unchanged', async ({ type, name, packageId, install, item, mark }) => {
        const b = await boot(async ({ seedRow, install: installPkg }) => {
          if (install) await installPkg(install);
          await seedRow(type, name, packageId, item());
        }, { artifact: build });
        const stored = await b.rows();
        expect(await doors(b)).toEqual(CLOSED);
        expect(await b.rows()).toBe(stored);
        expect(stored).toContain(mark);
      });

      it.each(CELLS.filter((w) => w.install === null))('$row, withdrawn by `$arm`, stored before the package registers: both doors answer 404, and the stored row is unchanged', async ({ type, name, packageId, item }) => {
        const b = await boot(async ({ seedRow }) => seedRow(type, name, packageId, item()), { seedFirst: true, artifact: build });
        const stored = await b.rows();
        expect(await doors(b)).toEqual(CLOSED);
        expect(await b.rows()).toBe(stored);
      });
    });

    describe('CONTROL: what stays open', () => {
      it.each([PAIR, DEPENDENT])('a container row in %s whose entry keeps the form open: the form is served', async (packageId) => {
        const b = await boot(async ({ seedRow, install }) => {
          await install(packageId);
          await seedRow('view', OBJECT, packageId, { name: OBJECT, object: OBJECT, formViews: { [KEY]: formBody(true) } });
        }, { artifact: build });
        expect(await doors(b)).toEqual(OPEN);
      });

      it.each([PAIR, DEPENDENT])('a container row in %s that withdraws an entry under another key: the form is served', async (packageId) => {
        const b = await boot(async ({ seedRow, install }) => {
          await install(packageId);
          await seedRow('view', OBJECT, packageId, { name: OBJECT, object: OBJECT, formViews: { other_key: formBody(false) } });
        }, { artifact: build });
        expect(await doors(b)).toEqual(OPEN);
      });

      it.each([PAIR, DEPENDENT])('a withdrawn container row in %s is not served by the `view` or `form` lists', async (packageId) => {
        const b = await boot(async ({ seedRow, install }) => {
          await install(packageId);
          await seedRow('view', OBJECT, packageId, oldShapeContainer(ARMS[0]));
        }, { artifact: build });
        const views = ((await b.protocol.getMetaItems({ type: 'view' })).items as any[]).map((v) => v?.name).sort();
        expect(views).toEqual([`${OBJECT}.default`]);
        expect(await b.servedForms()).toEqual([[BASE, true]]);
      });
    });
  });
});
