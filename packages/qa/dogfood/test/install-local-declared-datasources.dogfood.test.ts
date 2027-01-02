// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION — an install-local install connects the datasources the
// package declares and records them as code-defined, the way a boot of the
// package's artifact does (#28039).
//
// ## What was measured before the fix
//
// On `origin/main` `549203d0`, this file's install (a package declaring a
// managed sqlite datasource `qads_store` and an external one `qads_vault`
// whose `credentialsRef` names no secret, each with an object bound to it)
// answered `200` with `hotLoaded: true`, and then:
//
//   - `POST /data/qads_note` and `GET /data/qads_note` answered `404
//     OBJECT_NOT_FOUND` ("Object 'qads_note' is not registered"), and so did
//     `GET /data/qads_secret_row`: the install registered the objects and
//     nothing of their datasources, so no driver served them;
//   - the connection service held no verdict for either datasource, and the
//     host's code-datasource set held neither name.
//
// The boot path (`AppPlugin.start`) registers each declared datasource as
// code, records its name in the set and connects it through the connection
// service's `connectDeclared`; the install door did none of the three.
// Triage's ruling: the install connects and records through the same one
// helper, and where the credential cannot be resolved the datasource answers
// a named non-`ok` status, never a silent driver gap. ⛔ Where a code
// datasource's credential comes from is #27687's, and not decided here.
//
// ## What this file pins
//
//   1. the install answers each declared datasource's verdict: `qads_store`
//      connected, `qads_vault` a named failure whose reason names the
//      credential; both are registered in the metadata registry as code,
//      stamped with the package, and recorded in the code-datasource set;
//   2. a write and a read of the object bound to `qads_store` reach its
//      driver;
//   3. a read of the object bound to `qads_vault` answers `503
//      ERR_DATASOURCE_UNAVAILABLE` naming the datasource — not a 404;
//   4. the uninstall withdraws all of it, through its
//      `runtime.package-datasources` cleanup: no verdict, no metadata
//      registration, no name in the set;
//   5. a package declaring a datasource name another holder owns (the
//      boot's `showcase_external`, the host's `default`) is refused `409
//      RESOURCE_CONFLICT` before any write;
//   6. on a restart, the rehydrate connects the ledger's package again, as
//      code, and its bound object reads (`200`). The store is `:memory:`, so
//      the pin is that the read reaches a driver, not that a row survives.
//   7. [#48048] the uninstall is refused, with nothing withdrawn, while objects
//      of a package that stays are on the datasource; it passes once that
//      package is gone, and answers `503` while the stored datasources cannot
//      be read. `DELETE /packages/:id` refuses in the same way.
//
// Boots fixture stacks of its own (the install-local plugin mounted), so it
// stays out of `SHARED_SHOWCASE`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { bootShowcase } from './showcase-boot.js';

const ROUTE = '/marketplace/install-local';
const PACKAGE_ID = 'com.example.qads';
const STORE = 'qads_store';
const VAULT = 'qads_vault';
const NOTE = 'qads_note';
const SECRET_ROW = 'qads_secret_row';
const UNSET_REF = 'sys_secret:00000000-0000-0000-0000-000000000000';

/** A package declaring two datasources, each with an object bound to it. */
const INSTALL_BODY = {
  manifest: {
    id: PACKAGE_ID,
    namespace: 'qads',
    name: 'QA declared datasources',
    version: '1.0.0',
    type: 'app',
    datasources: [
      { name: STORE, label: 'QA store', driver: 'sqlite', config: { filename: ':memory:' } },
      {
        name: VAULT,
        label: 'QA vault',
        driver: 'postgres',
        schemaMode: 'external',
        config: { host: '127.0.0.1', port: 1, database: 'nowhere', user: 'nobody' },
        external: { credentialsRef: UNSET_REF, validation: { onMismatch: 'warn', checkOnBoot: false } },
      },
    ],
    objects: [
      { name: NOTE, label: 'QA note', datasource: STORE, fields: { title: { type: 'text', label: 'Title' } } },
      { name: SECRET_ROW, label: 'QA secret row', datasource: VAULT, external: {}, fields: { title: { type: 'text', label: 'Title' } } },
    ],
  },
};

/** A package whose one datasource takes a name `held` by someone else. */
function collidingBody(id: string, held: string) {
  return {
    manifest: {
      id,
      namespace: id.split('.').pop(),
      name: `QA collision ${held}`,
      version: '1.0.0',
      type: 'app',
      datasources: [{ name: held, label: 'Collides', driver: 'sqlite', config: { filename: ':memory:' } }],
    },
  };
}

type Answer = { status: number; body: any };
async function json(res: Response): Promise<Answer> {
  return { status: res.status, body: await res.json().catch(() => null) };
}

interface ConnectionView {
  getConnectionState(name: string): { status: string; reason?: string } | undefined;
}

const codeNamesOf = (stack: VerifyStack): string[] =>
  (stack.kernel.getService('code-datasource-names') as { list(): string[] }).list();

describe('dogfood: an install-local install connects and records the package\'s declared datasources', () => {
  let stack: VerifyStack;
  let storageDir: string;
  let connection: ConnectionView;
  let metadata: { get(type: string, name: string): Promise<any> };

  let install: Answer;
  const states: Record<string, { status: string; reason?: string } | undefined> = {};
  const registered: Record<string, any> = {};
  let codeNames: string[];
  let listed: Record<string, any>;
  let write: Answer;
  let read: Answer;
  let readVault: Answer;
  let uninstall: Answer;
  const statesAfter: Record<string, unknown> = {};
  const registeredAfter: Record<string, unknown> = {};
  let codeNamesAfter: string[];
  const collisions: Record<string, Answer> = {};

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-install-local-ds-'));
    stack = await bootShowcase({
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    connection = stack.kernel.getService('datasource-connection') as ConnectionView;
    metadata = stack.kernel.getService('metadata') as typeof metadata;
    const token = await stack.signIn();

    // ── collisions, before anything of this package's is installed ─────────
    collisions.showcase_external = await json(await stack.apiAs(token, 'POST', ROUTE, collidingBody('com.example.qadsc', 'showcase_external')));
    collisions.default = await json(await stack.apiAs(token, 'POST', ROUTE, collidingBody('com.example.qadsd', 'default')));

    // ── install ────────────────────────────────────────────────────────────
    install = await json(await stack.apiAs(token, 'POST', ROUTE, INSTALL_BODY));
    for (const name of [STORE, VAULT]) {
      states[name] = connection.getConnectionState(name);
      registered[name] = await metadata.get('datasource', name);
    }
    codeNames = codeNamesOf(stack);
    const admin = stack.kernel.getService('datasource-admin') as { listDatasources(): Promise<Array<{ name: string }>> };
    listed = Object.fromEntries((await admin.listDatasources()).map((d) => [d.name, d]));
    write = await json(await stack.apiAs(token, 'POST', `/data/${NOTE}`, { title: 'hello' }));
    read = await json(await stack.apiAs(token, 'GET', `/data/${NOTE}`));
    readVault = await json(await stack.apiAs(token, 'GET', `/data/${SECRET_ROW}`));

    // ── uninstall ──────────────────────────────────────────────────────────
    uninstall = await json(await stack.apiAs(token, 'DELETE', `${ROUTE}/${PACKAGE_ID}`));
    for (const name of [STORE, VAULT]) {
      statesAfter[name] = connection.getConnectionState(name);
      registeredAfter[name] = await metadata.get('datasource', name);
    }
    codeNamesAfter = codeNamesOf(stack);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('the install answers each declared datasource\'s verdict', () => {
    expect(install.status, JSON.stringify(install.body)).toBe(200);
    expect(install.body?.data?.hotLoaded).toBe(true);
    const verdicts = Object.fromEntries(
      (install.body?.data?.datasources ?? []).map((v: { name: string; status: string }) => [v.name, v.status]),
    );
    expect(verdicts[STORE]).toBe('connected');
    // The connection service's own name for a datasource it could not connect.
    expect(['failed-credentials', 'failed-degraded']).toContain(verdicts[VAULT]);
  });

  it('both are registered as code, stamped with the package, and recorded in the code-datasource set', () => {
    for (const name of [STORE, VAULT]) {
      expect(registered[name]?.origin, name).toBe('code');
      expect(registered[name]?._packageId, name).toBe(PACKAGE_ID);
      expect(registered[name]?._packageVersion, name).toBe('1.0.0');
    }
    expect(codeNames).toEqual(expect.arrayContaining([STORE, VAULT]));
  });

  it('the admin list serves both as code-defined: the connected one ok, the other error naming the credential', () => {
    expect(listed[STORE]).toMatchObject({ origin: 'code', status: 'ok' });
    expect(listed[VAULT]).toMatchObject({ origin: 'code', status: 'error' });
    expect(listed[VAULT]?.statusReason).toContain(UNSET_REF);
  });

  it('a write and a read of the object bound to the connected datasource reach its driver', () => {
    expect(write.status, JSON.stringify(write.body)).toBe(201);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect((read.body?.records ?? []).map((r: { title?: string }) => r.title)).toEqual(['hello']);
  });

  it('the unresolved credential is a named non-ok verdict, and a bound read answers 503 naming the datasource', () => {
    expect(states[STORE]?.status).toBe('connected');
    expect(['failed-credentials', 'failed-degraded']).toContain(states[VAULT]?.status);
    expect(states[VAULT]?.reason).toContain(UNSET_REF);
    expect(readVault.status, JSON.stringify(readVault.body)).toBe(503);
    expect(readVault.body?.code).toBe('ERR_DATASOURCE_UNAVAILABLE');
    expect(readVault.body?.datasource).toBe(VAULT);
  });

  it('the uninstall withdraws the verdicts, the registrations and the names, as its own cleanup', () => {
    expect(uninstall.status, JSON.stringify(uninstall.body)).toBe(200);
    const cleanups: Array<{ name: string; success: boolean; removed: number }> = uninstall.body?.data?.cleanups ?? [];
    expect(cleanups.filter((o) => o.success !== true)).toEqual([]);
    expect(cleanups.find((o) => o.name === 'runtime.package-datasources')).toEqual({
      name: 'runtime.package-datasources',
      success: true,
      removed: 2,
    });
    expect(statesAfter).toEqual({ [STORE]: undefined, [VAULT]: undefined });
    expect(registeredAfter).toEqual({ [STORE]: undefined, [VAULT]: undefined });
    expect(codeNamesAfter).not.toContain(STORE);
    expect(codeNamesAfter).not.toContain(VAULT);
    // CONTROL: the boot's own datasource is untouched.
    expect(codeNamesAfter).toContain('showcase_external');
  });

  it('a package declaring a datasource name another holder owns is refused 409 before any write', () => {
    for (const held of ['showcase_external', 'default']) {
      const answer = collisions[held];
      expect(answer.status, `${held}: ${JSON.stringify(answer.body)}`).toBe(409);
      expect(answer.body?.error?.code).toBe('RESOURCE_CONFLICT');
      expect(answer.body?.error?.details).toEqual({ datasource: held });
    }
    // Nothing of the refused packages reached the set or the connection service.
    expect(codeNames.filter((n) => n !== STORE && n !== VAULT).sort()).toEqual(['default', 'showcase_external']);
  });
});

describe('dogfood: the install-local rehydrate connects a ledgered package\'s declared datasources', () => {
  let storageDir: string;
  let installAnswer: Answer;
  let rehydrated: { state?: { status: string }; registered?: any; codeNames: string[]; read: Answer };

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-install-local-ds-rehydrate-'));
    const first = await bootShowcase({
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    try {
      installAnswer = await json(await first.apiAs(await first.signIn(), 'POST', ROUTE, INSTALL_BODY));
    } finally {
      await first.stop();
    }

    const second = await bootShowcase({
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    try {
      const connection = second.kernel.getService('datasource-connection') as ConnectionView;
      const metadata = second.kernel.getService('metadata') as { get(type: string, name: string): Promise<any> };
      rehydrated = {
        state: connection.getConnectionState(STORE),
        registered: await metadata.get('datasource', STORE),
        codeNames: codeNamesOf(second),
        read: await json(await second.apiAs(await second.signIn(), 'GET', `/data/${NOTE}`)),
      };
    } finally {
      await second.stop();
    }
  }, 300_000);

  afterAll(() => {
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('after a restart the package\'s datasource is connected, registered as code and recorded, and its object reads', () => {
    expect(installAnswer.status, JSON.stringify(installAnswer.body)).toBe(200);
    expect(rehydrated.state?.status).toBe('connected');
    expect(rehydrated.registered?.origin).toBe('code');
    expect(rehydrated.registered?._packageId).toBe(PACKAGE_ID);
    expect(rehydrated.codeNames).toEqual(expect.arrayContaining([STORE, VAULT]));
    expect(rehydrated.read.status, JSON.stringify(rehydrated.read.body)).toBe(200);
  });
});

describe('dogfood: an install-local uninstall keeps a datasource that objects of another package are on (#48048)', () => {
  const USER_ID = 'com.example.qadsu';
  const USER_BODY = {
    manifest: {
      id: USER_ID,
      namespace: 'qadsu',
      name: 'QA datasource user',
      version: '1.0.0',
      type: 'app',
      defaultDatasource: STORE,
      objects: [
        { name: 'qadsu_note', label: 'By default', fields: { title: { type: 'text', label: 'Title' } } },
        { name: 'qadsu_named', label: 'By name', datasource: STORE, fields: { title: { type: 'text', label: 'Title' } } },
      ],
    },
  };
  let storageDir: string;
  let stack: VerifyStack;

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-install-local-ds-held-'));
    stack = await bootShowcase({
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('refuses the uninstall until the other package is gone, and the records stay where they are', async () => {
    const token = await stack.signIn();
    const call = async (method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown) => json(await stack.apiAs(token, method, path, body));
    expect((await call('POST', ROUTE, INSTALL_BODY)).status).toBe(200);
    expect((await call('POST', ROUTE, USER_BODY)).status).toBe(200);
    for (const object of ['qadsu_note', 'qadsu_named']) {
      expect((await call('POST', `/data/${object}`, { title: 'kept' })).status, object).toBe(201);
    }

    const refused = await call('DELETE', `${ROUTE}/${PACKAGE_ID}`);
    expect(refused).toMatchObject({
      status: 400,
      body: { success: false, error: { code: 'DATASOURCE_ADMIN_ERROR' } },
    });
    for (const name of [PACKAGE_ID, `'${STORE}'`, `'qadsu_note' of package '${USER_ID}'`, `'qadsu_named' of package '${USER_ID}'`]) {
      expect(refused.body.error.message).toContain(name);
    }
    expect(refused.body.error.message).not.toContain(NOTE);
    expect(codeNamesOf(stack)).toContain(STORE);
    for (const object of ['qadsu_note', 'qadsu_named']) {
      const { status, body } = await call('GET', `/data/${object}`);
      expect({ status, titles: (body?.records ?? []).map((r: { title?: string }) => r.title) }, object).toEqual({ status: 200, titles: ['kept'] });
    }

    expect((await call('DELETE', `${ROUTE}/${USER_ID}`)).status).toBe(200);

    // The stored datasources cannot be read: a retryable answer, and nothing is withdrawn.
    const data = stack.kernel.getService('data') as { find(object: string, query?: any, options?: any): Promise<unknown> };
    const find = data.find.bind(data);
    const outage = vi.spyOn(data, 'find').mockImplementation(async (object, query, options) => {
      if (object === 'sys_metadata' && query?.where?.type === 'datasource') throw Object.assign(new Error('connection lost'), { code: 'DATABASE_ERROR', status: 500 });
      return find(object, query, options);
    });
    try {
      expect(await call('DELETE', `${ROUTE}/${PACKAGE_ID}`)).toMatchObject({ status: 503, body: { success: false, error: { code: 'SERVICE_UNAVAILABLE' } } });
    } finally {
      outage.mockRestore();
    }
    expect(codeNamesOf(stack)).toContain(STORE);

    expect((await call('DELETE', `${ROUTE}/${PACKAGE_ID}`)).status).toBe(200);
    expect(codeNamesOf(stack)).not.toContain(STORE);
  }, 120_000);

  it('`DELETE /packages/:id` answers the same refusal for a package that stored its datasource (#48030)', async () => {
    const token = await stack.signIn();
    const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => json(await stack.apiAs(token, method, path, body));
    const ok = ({ status, body }: Answer) => expect(status, JSON.stringify(body)).toBeLessThan(300);
    const [brings, uses] = ['com.example.qadsbring', 'com.example.qadsuse'];
    for (const id of [brings, uses]) ok(await call('POST', '/packages', { manifest: { id, name: id, namespace: id.split('.')[2], version: '1.0.0', type: 'app' } }));
    ok(await call('PUT', `/meta/datasource/qadsbring_db?package=${brings}`, { name: 'qadsbring_db', label: 'Brought', driver: 'sqlite', schemaMode: 'managed', config: { filename: ':memory:' } }));
    ok(await call('PUT', `/meta/object/qadsuse_note?package=${uses}`, { name: 'qadsuse_note', label: 'Note', datasource: 'qadsbring_db', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } }));

    const refused = await call('DELETE', `/packages/${brings}`);
    expect(refused).toMatchObject({ status: 400, body: { success: false, error: { code: 'DATASOURCE_ADMIN_ERROR' } } });
    expect(refused.body.error.message).toContain(`The objects: 'qadsuse_note' of package '${uses}'.`);
    expect((await call('GET', '/data/qadsuse_note')).status).toBe(200);

    ok(await call('DELETE', `/packages/${uses}`));

    // [#48003] A package made here that follows its `defaultDatasource` names it on no object, and holds it as well.
    const follows = 'com.example.qadsfollow';
    ok(await call('POST', '/packages', { manifest: { id: follows, name: follows, namespace: 'qadsfollow', version: '1.0.0', type: 'app', defaultDatasource: 'qadsbring_db' } }));
    ok(await call('PUT', `/meta/object/qadsfollow_note?package=${follows}`, { name: 'qadsfollow_note', label: 'Note', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } }));
    expect((await call('POST', '/data/qadsfollow_note', { title: 'kept' })).status).toBe(201);
    const held = await call('DELETE', `/packages/${brings}`);
    expect(held).toMatchObject({ status: 400, body: { success: false, error: { code: 'DATASOURCE_ADMIN_ERROR' } } });
    expect(held.body.error.message).toContain(`It is the default datasource of package '${follows}'. The objects: 'qadsfollow_note' of package '${follows}'.`);
    expect((await call('GET', '/data/qadsfollow_note')).body?.records).toMatchObject([{ title: 'kept' }]);

    ok(await call('DELETE', `/packages/${follows}`));
    ok(await call('DELETE', `/packages/${brings}`));
  }, 120_000);
});
