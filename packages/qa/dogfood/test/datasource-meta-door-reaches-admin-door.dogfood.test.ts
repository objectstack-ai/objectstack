// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#21923] The metadata door and the datasource admin door agree on a runtime
// datasource — in the same boot and after a restart — over the real showcase
// composition.
//
// ## What was broken
//
// Measured on this composition before the fix:
//
//   - `PUT /api/v1/meta/datasource/<name>` saved a datasource (200), and in the
//     same boot `GET /api/v1/datasources` omitted it and the admin door's
//     `PATCH` answered "not found": the save wrote `sys_metadata`, never the
//     MetadataService slot the admin door lists, and opened no pool;
//   - after a restart the boot restore registered the row, and the admin read
//     served it as `origin: 'code'` — `origin ?? 'code'` read a body with no
//     `origin` as a code definition, and a body asserting `origin: 'code'` as
//     one too — so its `PATCH` was refused as "code-defined";
//   - the other direction: a datasource the admin door created was stored with
//     no `checksum`, so the metadata door's optimistic lock never matched it,
//     and its `PUT` and `DELETE` answered `409 METADATA_CONFLICT`.
//
// ## What each case pins (triage's pins)
//
//   - a datasource the metadata door creates, with no `origin`, is listed and
//     editable through the admin door in the same boot (with a live pool, as
//     an admin create has) and after a restart;
//   - a body asserting `origin: 'code'` stays runtime: the admin door's origin
//     comes from the host's code-datasource set, never from the record;
//   - a datasource the admin door creates is edited and removed through the
//     metadata door, and the removal leaves the admin door in the same boot;
//   - a code-defined datasource stays refused at the admin door.
//
// The verify harness composes the datasource-admin service but not its REST
// routes, so this file mounts `registerDatasourceAdminRoutes` the way
// `packages/cli/src/commands/serve.ts` does. The working directory is a
// temporary one because the showcase's external datasource and its fixture
// both name a cwd-relative SQLite file.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import showcaseStack, { onEnable } from '@objectstack/example-showcase';
import { registerDatasourceAdminRoutes } from '@objectstack/service-datasource';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensurePair } from './customization-pair.js';
import { DatasourceAdminServicePlugin } from '@objectstack/service-datasource';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { assertEngineFindOnePredicate, assertEngineUpdateDispatch, hashSpec } from '@objectstack/metadata-core';

/** [#38174] The writable package this file's new items are created in. */
const PAIR_PKG = 'com.example.showcase.custom';

/** The showcase's code-defined datasource. */
const EXTERNAL = 'showcase_external';
/** Created through the metadata door with no `origin` in the body. */
const META_NONE = 'dogfood_meta_none_21923';
/** Created through the metadata door with a body asserting `origin: 'code'`. */
const META_CODE = 'dogfood_meta_code_21923';
/** Created through the admin door, then edited and removed through the metadata door. */
const ADMIN_RT = 'dogfood_admin_rt_21923';

const SYS = { isSystem: true, positions: [], permissions: [] };

interface Answer {
  status: number;
  json: {
    success?: boolean;
    reset?: boolean;
    error?: string | { code?: string; message?: string };
    code?: string;
    item?: Record<string, unknown>;
    projectionApplied?: { success: boolean; error?: string };
    data?: { datasource?: Record<string, unknown>; datasources?: Array<Record<string, unknown>> };
  };
}

/** `{ status, code, message }` from either door's refusal envelope. */
const refusal = (a: Answer) => {
  const { error, code } = a.json;
  return typeof error === 'object' && error !== null
    ? { status: a.status, code: error.code, message: String(error.message ?? '') }
    : { status: a.status, code, message: String(error ?? '') };
};

/** The one sentence for every path the disk refuses. */
const UNUSABLE = 'the server cannot open or create the file this setting names';

describe('[#21923] the metadata door and the admin door agree on a runtime datasource (showcase)', () => {
  let stack: VerifyStack;
  let token: string;
  let prevCwd: string;
  let dir: string;

  const routes = () => ({
    name: 'dogfood.datasource-admin-routes',
    version: '1.0.0',
    optionalDependencies: ['com.objectstack.server.hono'],
    init: async (ctx: { getService?: (name: string) => unknown }) => {
      const httpServer = ctx.getService?.('http.server') ?? ctx.getService?.('http-server');
      registerDatasourceAdminRoutes(httpServer as never, ctx as never, '/api/v1');
    },
  });
  const boot = async () => {
    stack = await bootShowcase({ databaseFile: join(dir, 'showcase.db'), extraPlugins: [
      routes(),
      new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(dir, 'installed-packages') }),
    ] });
    token = await stack.signIn();
    // [#38174] New items are created into a writable package (ADR-0070 D1): the showcase's `.custom` pair.
    await ensurePair(stack, token, 'com.example.showcase');
  };
  const restart = async () => {
    await stack.stop();
    await boot();
  };
  const call = async (method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, json: (await res.json().catch(() => ({}))) as Answer['json'] };
  };
  const storedRows = async (name: string) => {
    const ql = (await stack.kernel.getServiceAsync('objectql')) as {
      find(object: string, query: unknown): Promise<Array<Record<string, unknown>>>;
    };
    return ql.find('sys_metadata', { where: { type: 'datasource', name }, context: SYS });
  };
  const adminEntry = async (name: string) => {
    const listed = await call('GET', '/datasources');
    expect(listed.status, JSON.stringify(listed.json)).toBe(200);
    return listed.json.data?.datasources?.find((d) => d.name === name);
  };
  const connectVerdict = (name: string) => {
    const connection = stack.kernel.getService('datasource-connection') as {
      listConnectionStates(): Array<{ name: string; status: string }>;
    };
    return connection.listConnectionStates().find((s) => s.name === name)?.status;
  };
  /** The `origin` the stored row's own body asserts, if any. */
  const storedOrigin = async (name: string) => {
    const [row] = await storedRows(name);
    const raw = row?.metadata;
    return (typeof raw === 'string' ? JSON.parse(raw) : (raw as Record<string, unknown> | undefined))?.origin;
  };
  /** A sqlite datasource body, as an author writes it for the metadata door. */
  const sqliteBody = (name: string, label: string, extra: Record<string, unknown> = {}) => ({
    name, label, driver: 'sqlite', config: { filename: join(dir, `${name}.db`) }, ...extra,
  });
  /** The metadata door's served item, without its `_`-prefixed envelope keys. */
  const servedBody = async (name: string) => {
    const read = await call('GET', `/meta/datasource/${name}`);
    expect(read.status, JSON.stringify(read.json)).toBe(200);
    return Object.fromEntries(Object.entries(read.json.item ?? {}).filter(([k]) => !k.startsWith('_')));
  };

  beforeAll(async () => {
    prevCwd = process.cwd();
    dir = mkdtempSync(join(tmpdir(), 'dogfood-21923-'));
    process.chdir(dir);
    // Provision the remote tables, exactly as `os dev` does at boot.
    await onEnable({ logger: { info() {}, warn() {} } } as never);
    await boot();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    if (prevCwd) process.chdir(prevCwd);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('premise: the code datasource is served as code, and none of this file\'s names exists yet', async () => {
    expect(await adminEntry(EXTERNAL)).toMatchObject({ origin: 'code' });
    for (const name of [META_NONE, META_CODE, ADMIN_RT]) {
      expect(await adminEntry(name)).toBeUndefined();
      expect(await storedRows(name)).toEqual([]);
    }
  });

  it('a datasource the metadata door creates is listed and editable through the admin door in the same boot, with a live pool', async () => {
    const none = await call('PUT', `/meta/datasource/${META_NONE}?package=${PAIR_PKG}`, sqliteBody(META_NONE, 'Meta None 21923'));
    expect(none.status, JSON.stringify(none.json)).toBe(200);
    const code = await call('PUT', `/meta/datasource/${META_CODE}?package=${PAIR_PKG}`, sqliteBody(META_CODE, 'Meta Code 21923', { origin: 'code' }));
    expect(code.status, JSON.stringify(code.json)).toBe(200);
    expect(await storedRows(META_NONE)).toHaveLength(1);
    // The stored body really asserts `origin: 'code'` — the record's own claim.
    expect(await storedOrigin(META_CODE)).toBe('code');

    // Listed, as runtime — the body asserting `origin: 'code'` included.
    expect(await adminEntry(META_NONE)).toMatchObject({ origin: 'runtime', label: 'Meta None 21923' });
    expect(await adminEntry(META_CODE)).toMatchObject({ origin: 'runtime', label: 'Meta Code 21923' });

    // A live pool, as the admin door's create opens one.
    expect(connectVerdict(META_NONE)).toBe('connected');
    expect(connectVerdict(META_CODE)).toBe('connected');

    // Editable through the admin door.
    const patched = await call('PATCH', `/datasources/${META_NONE}`, { label: 'Meta None 21923 (admin edit)' });
    expect(patched.status, JSON.stringify(patched.json)).toBe(200);
    expect(await adminEntry(META_NONE)).toMatchObject({ origin: 'runtime', label: 'Meta None 21923 (admin edit)' });
  });

  it('a datasource the admin door creates is edited and removed through the metadata door, and the removal leaves the admin door', async () => {
    // [#39398, ADR-0070 D1] A create names the package it is saved in.
    const created = await call('POST', '/datasources', { ...sqliteBody(ADMIN_RT, 'Admin Runtime 21923'), package: PAIR_PKG });
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    expect(connectVerdict(ADMIN_RT)).toBe('connected');

    const put = await call('PUT', `/meta/datasource/${ADMIN_RT}`, { ...(await servedBody(ADMIN_RT)), label: 'Admin Runtime 21923 (meta edit)' });
    expect(put.status, JSON.stringify(put.json)).toBe(200);
    expect(await adminEntry(ADMIN_RT)).toMatchObject({ origin: 'runtime', label: 'Admin Runtime 21923 (meta edit)' });

    const del = await call('DELETE', `/meta/datasource/${ADMIN_RT}`);
    expect(del.status, JSON.stringify(del.json)).toBe(200);
    expect(await storedRows(ADMIN_RT)).toEqual([]);
    expect(await adminEntry(ADMIN_RT)).toBeUndefined();
    expect(connectVerdict(ADMIN_RT)).toBeUndefined();
  });

  it('after a restart, both metadata-door datasources are runtime, pooled and editable through the admin door', async () => {
    await restart();

    expect(await adminEntry(META_NONE)).toMatchObject({ origin: 'runtime', label: 'Meta None 21923 (admin edit)' });
    // Still the record's claim at this restart: `origin: 'code'`. Served runtime.
    expect(await storedOrigin(META_CODE)).toBe('code');
    expect(await adminEntry(META_CODE)).toMatchObject({ origin: 'runtime', label: 'Meta Code 21923' });
    for (const name of [META_NONE, META_CODE]) {
      expect(connectVerdict(name)).toBe('connected');
      const patched = await call('PATCH', `/datasources/${name}`, { label: `${name} (after restart)` });
      expect(patched.status, JSON.stringify(patched.json)).toBe(200);
      expect(await adminEntry(name)).toMatchObject({ origin: 'runtime', label: `${name} (after restart)` });
    }
    expect(await adminEntry(ADMIN_RT)).toBeUndefined();
  }, 180_000);

  it('the metadata door edits and removes an admin-edited datasource, and the admin door follows in the same boot', async () => {
    const put = await call('PUT', `/meta/datasource/${META_NONE}?package=${PAIR_PKG}`, { ...(await servedBody(META_NONE)), label: 'Meta None 21923 (meta edit)' });
    expect(put.status, JSON.stringify(put.json)).toBe(200);
    expect(await adminEntry(META_NONE)).toMatchObject({ origin: 'runtime', label: 'Meta None 21923 (meta edit)' });

    const del = await call('DELETE', `/meta/datasource/${META_CODE}`);
    expect(del.status, JSON.stringify(del.json)).toBe(200);
    expect(await storedRows(META_CODE)).toEqual([]);
    expect(await adminEntry(META_CODE)).toBeUndefined();
    expect(connectVerdict(META_CODE)).toBeUndefined();
  });

  it('a `file:` path in a SQLite `filename` is refused by both doors with one sentence, and nothing is stored', async () => {
    const name = 'dogfood_file_url_47269';
    const body = { name, label: 'File url', driver: 'sqlite', config: { filename: 'file:data/x.db' } };
    const post = refusal(await call('POST', '/datasources', { ...body, package: PAIR_PKG }));
    const answer = await call('PUT', `/meta/datasource/${name}?package=${PAIR_PKG}`, body);
    expect(refusal(answer), JSON.stringify(answer.json)).toEqual(post);
    expect({ status: post.status, code: post.code }).toEqual({ status: 400, code: 'DATASOURCE_ADMIN_ERROR' });
    expect(JSON.stringify(answer.json)).toContain('"path":"config.filename"');
    expect(await storedRows(name)).toEqual([]);
  });

  it('a SQLite path the disk refuses is refused by both doors with one sentence, and nothing is stored', async () => {
    const name = 'dogfood_disk_refuses_47785';
    writeFileSync(join(dir, 'plain-file'), '');
    const body = { name, label: 'Disk refuses', driver: 'sqlite', config: { filename: join(dir, 'plain-file', 'x.db') } };
    const post = refusal(await call('POST', '/datasources', { ...body, package: PAIR_PKG }));
    const answer = await call('PUT', `/meta/datasource/${name}?package=${PAIR_PKG}`, body);
    expect(refusal(answer), JSON.stringify(answer.json)).toEqual(post);
    expect({ status: post.status, code: post.code }).toEqual({ status: 400, code: 'DATASOURCE_ADMIN_ERROR' });
    expect(JSON.stringify(answer.json)).toContain(`"path":"config.filename","message":"${UNUSABLE}"`);
    expect(JSON.stringify(answer.json)).not.toMatch(/ENOTDIR|plain-file/);
    expect(await storedRows(name)).toEqual([]);
  });

  it('an editable package that holds such a datasource is not imported, and the answer names the setting and not the cause', async () => {
    const name = 'dskref_data';
    const answer = await call('POST', '/marketplace/install-local', {
      installMode: 'unmanaged',
      manifest: {
        id: 'com.dogfood.disk-refuses', version: '0.1.0', name: 'Disk refuses', type: 'app', namespace: 'dskref', installModes: ['unmanaged'],
        datasources: [{ name, label: 'Disk refuses', driver: 'sqlite', config: { filename: join(dir, 'plain-file', 'x.db') } }],
      },
    });
    const { status, code, message } = refusal(answer);
    expect({ status, code }, JSON.stringify(answer.json)).toEqual({ status: 400, code: 'DATASOURCE_ADMIN_ERROR' });
    expect(message).toContain(`datasource '${name}'`);
    expect(message?.split(`config.filename: ${UNUSABLE}`)).toHaveLength(2);
    expect(JSON.stringify(answer.json)).not.toMatch(/ENOTDIR|plain-file/);
    expect(await storedRows(name)).toEqual([]);
  });

  it('a code-defined datasource stays refused at the admin door', async () => {
    const patch = refusal(await call('PATCH', `/datasources/${EXTERNAL}`, { label: 'Admin edit 21923' }));
    expect({ status: patch.status, code: patch.code }).toEqual({ status: 400, code: 'DATASOURCE_ADMIN_ERROR' });
    expect(patch.message.startsWith(`Datasource '${EXTERNAL}' is code-defined and cannot be edited at runtime`), patch.message).toBe(true);
    expect(await adminEntry(EXTERNAL)).toMatchObject({ origin: 'code' });
  });
});

// [#39398, ruling record 7416154891 (F1 A, F2 A)] The admin door's credential
// migration and edits over the REAL kernel save (`ObjectStackProtocolImplementation`),
// read at the STORED ROW and again after a restart. The showcase composition
// wires no secret binder, so these cases compose the door in-process: the real
// save over one `sys_metadata` table, the admin plugin with a readable binder.
describe('[#39398, ruling 7416154891] the admin door over the real kernel save: the row at rest', () => {
  type Row = Record<string, unknown>;
  const keyOf = (r: Row) => `${r.type}|${r.name}|${r.state ?? 'active'}|${r.package_id ?? ''}`;
  const matches = (r: Row, where: Row = {}) => Object.entries(where).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`stub engine: no '${k}' combinator`);
    return v === undefined || (v !== null && typeof v === 'object' && Array.isArray((v as { $in?: unknown }).$in)
      ? (v as { $in: unknown[] }).$in.includes(r[k])
      : r[k] === v);
  });

  /** One `sys_metadata` table both the save and the door read, kept across restarts. */
  function table() {
    const rows = new Map<string, Row>();
    const drivers = new Map<string, unknown>();
    let nextId = 0;
    const findRow = (where: Row) => [...rows.entries()].find(([, r]) => matches(r, where));
    const engine: any = {
      async findOne(object: string, opts: { where: Row }) {
        assertEngineFindOnePredicate(object, opts);
        return object === 'sys_metadata' ? (findRow(opts.where)?.[1] ?? null) : null;
      },
      async find(object: string, opts: { where?: Row; limit?: number }) {
        if (object !== 'sys_metadata') return [];
        const hits = [...rows.values()].filter((r) => matches(r, opts?.where));
        return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
      },
      async insert(object: string, data: Row) {
        if (object !== 'sys_metadata') return { id: 'side_table' };
        const row = { id: `r_${++nextId}`, ...data };
        rows.set(keyOf(row), row);
        return { id: row.id };
      },
      async update(object: string, data: Row, opts: { where: Row }) {
        assertEngineUpdateDispatch(data, opts);
        if (object !== 'sys_metadata') return { id: null };
        const found = findRow(opts.where);
        if (!found) return { id: null };
        const merged = { ...found[1], ...data };
        rows.delete(found[0]);
        rows.set(keyOf(merged), merged);
        return { id: found[1].id };
      },
      async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>): Promise<T> {
        return cb(undefined, { owned: true });
      },
      async syncObjectSchema() { /* no DDL */ },
      registerDriver: (driver: { name: string }) => void drivers.set(driver.name, driver),
      unregisterDriver: (name: string) => drivers.delete(name),
      getDriverByName: (name: string) => drivers.get(name),
      registerDatasourceDef() {},
      markDatasourceUnavailable() {},
      clearDatasourceUnavailable() {},
      registry: {
        listItems: () => [],
        isPackageDisabled: () => false,
        getItem: () => undefined,
        registerItem: () => {},
        registerObject: () => {},
        getPackage: () => undefined,
      },
    };
    return { rows, engine };
  }

  /** A binder whose sealed values outlive a restart, so a second run can read the reference back. */
  function binder() {
    const live = new Map<string, string>();
    let seq = 0;
    return {
      live,
      bind: async (input: { value: string }, hint: { name: string }) => {
        const ref = `sys_secret:${hint.name}_${++seq}`;
        live.set(ref, input.value);
        return ref;
      },
      unbind: async (ref: string) => void live.delete(ref),
      resolve: async (ref: string) => live.get(ref),
    };
  }

  /** A factory that builds an inert driver for every datasource, so a boot's pools open. */
  const factory = {
    supports: () => true,
    create: async (spec: { name: string }) => ({ driver: { name: spec.name } as never, connect: async () => {}, disconnect: async () => {} }),
  };

  interface AdminDoor {
    migrateCredential(name: string): Promise<Record<string, unknown>>;
    updateDatasource(name: string, patch: Row, secret?: { value: string }): Promise<Record<string, unknown>>;
    getDatasource(name: string): Promise<Record<string, unknown> | undefined>;
  }

  /** One boot (and a restart is another): the real save and the admin plugin over `store`. */
  async function boot(store: ReturnType<typeof table>, secrets: ReturnType<typeof binder>) {
    const registry = new Map<string, unknown>();
    const metadata = {
      get: async (_t: string, n: string) => registry.get(n),
      list: async () => [...registry.values()],
      register: async (_t: string, n: string, d: unknown) => void registry.set(n, d),
      unregister: async (_t: string, n: string) => void registry.delete(n),
    };
    const services: Record<string, unknown> = {
      metadata,
      data: store.engine,
      protocol: new ObjectStackProtocolImplementation(store.engine),
    };
    const ctx: any = {
      getService: (name: string) => {
        if (name in services) return services[name];
        throw new Error(`no service ${name}`);
      },
      registerService: (name: string, svc: unknown) => void (services[name] = svc),
      trigger: async () => {},
      logger: { warn() {}, info() {}, error() {}, debug() {} },
    };
    const plugin = new DatasourceAdminServicePlugin({ driverFactory: factory as never, secrets });
    await plugin.init(ctx);
    await plugin.start(ctx);
    return { door: services['datasource-admin'] as AdminDoor, registry };
  }

  /** A row stored before inline credentials were refused: cleartext under the slot and under a former alias. */
  const legacy = (name: string, extra: Row = {}) => ({
    name, label: name, origin: 'runtime', driver: 'postgres',
    config: { host: 'db.internal', database: name, username: 'app', password: 'hunter2', passwd: 'alias-secret', ...extra },
  });
  function seed(store: ReturnType<typeof table>, body: Row) {
    const row = { id: `seed_${body.name}`, type: 'datasource', name: body.name, organization_id: null, package_id: null, state: 'active', version: 1, metadata: JSON.stringify(body), checksum: hashSpec(body) };
    store.rows.set(keyOf(row), row);
  }
  const atRest = (store: ReturnType<typeof table>, name: string) => {
    const row = [...store.rows.values()].find((r) => r.type === 'datasource' && r.name === name && r.state === 'active');
    return { text: String(row?.metadata), body: JSON.parse(String(row?.metadata)) };
  };

  it('a credential migration leaves the reference and no inline password at rest; a restart serves the clean row; a second run answers already-bound', async () => {
    const store = table();
    const secrets = binder();
    const { passwd: _alias, ...config } = legacy('legacy_ds').config;
    seed(store, { ...legacy('legacy_ds'), config });
    const first = await boot(store, secrets);

    const result = await first.door.migrateCredential('legacy_ds');

    expect(result).toMatchObject({ status: 'migrated', migratedKey: 'password', reusedExistingSecret: false });
    const row = atRest(store, 'legacy_ds');
    expect(row.text).not.toContain('hunter2');
    expect(row.body.config).toEqual({ host: 'db.internal', database: 'legacy_ds', username: 'app' });
    expect(secrets.live.get(row.body.external.credentialsRef)).toBe('hunter2');

    const second = await boot(store, secrets);
    expect(await second.door.getDatasource('legacy_ds')).toMatchObject({ hasSecret: true, redactedConfigKeys: [] });
    expect((second.registry.get('legacy_ds') as { config: Row }).config).not.toHaveProperty('password');
    expect(await second.door.migrateCredential('legacy_ds')).toMatchObject({ status: 'already-bound' });
    expect(atRest(store, 'legacy_ds').text).toBe(row.text);
  });

  it('a migration of a row that also holds a former alias: the alias is carried forward at rest and reported remaining', async () => {
    const store = table();
    seed(store, legacy('alias_ds'));
    const { door } = await boot(store, binder());

    expect(await door.migrateCredential('alias_ds')).toMatchObject({ status: 'migrated', migratedKey: 'password', remaining: ['passwd'] });
    const row = atRest(store, 'alias_ds');
    expect(row.body.config).toEqual({ host: 'db.internal', database: 'alias_ds', username: 'app', passwd: 'alias-secret' });
    expect(row.text).not.toContain('hunter2');
  });

  it('a label edit of a row holding a reference and an inline copy drops the copy at rest and names it on its answer', async () => {
    const store = table();
    const secrets = binder();
    const ref = await secrets.bind({ value: 'bound-secret' }, { name: 'edited_ds' });
    seed(store, { ...legacy('edited_ds'), external: { credentialsRef: ref } });
    const { door, registry } = await boot(store, secrets);

    const summary = await door.updateDatasource('edited_ds', { label: 'Edited' });

    expect(summary).toMatchObject({ label: 'Edited', droppedWithheldKeys: ['config.password'] });
    const row = atRest(store, 'edited_ds');
    expect(row.text).not.toContain('hunter2');
    expect(row.body.config).toHaveProperty('passwd', 'alias-secret');
    expect(row.body.external).toEqual({ credentialsRef: ref });
    expect((registry.get('edited_ds') as { config: Row }).config).not.toHaveProperty('password');
  });

  it('control: a label edit on a row with no reference keeps the inline credential at rest and names no drop', async () => {
    const store = table();
    seed(store, legacy('kept_ds'));
    const { door } = await boot(store, binder());

    const summary = await door.updateDatasource('kept_ds', { label: 'Kept' });

    expect(summary).not.toHaveProperty('droppedWithheldKeys');
    expect(atRest(store, 'kept_ds').body).toMatchObject({ label: 'Kept', config: { password: 'hunter2', passwd: 'alias-secret' } });
  });

  it('(F2) `active: false` on a row whose config holds a key the schema refuses is refused; sent with the config corrected, it saves', async () => {
    const store = table();
    seed(store, legacy('residue_ds', { legacyOption: 'x' }));
    const { door } = await boot(store, binder());

    const refused = await door.updateDatasource('residue_ds', { active: false }).then(() => undefined, (err: unknown) => err as { code?: string; message?: string });
    expect(refused?.code, refused?.message).toBe('INVALID_METADATA');
    expect(String(refused?.message)).toContain('legacyOption');
    expect(atRest(store, 'residue_ds').body.active).toBeUndefined();

    const corrected = { host: 'db.internal', database: 'residue_ds', username: 'app' };
    await door.updateDatasource('residue_ds', { active: false, config: corrected });

    const row = atRest(store, 'residue_ds').body;
    expect(row.active).toBe(false);
    expect(row.config).toEqual({ ...corrected, password: 'hunter2', passwd: 'alias-secret' });
  });
});
