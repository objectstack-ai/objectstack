// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0117 D1: `ownership: 'business_unit'` is retired, and an app that was
// built and installed with it keeps working. A real boot from the built
// artifact, whose app holds two objects with the value:
//
//   - a private one, which the conversion leaves alone: it loads as stored, the
//     server names it at start, and no door saves the value again. One that
//     states no sharing model is private too;
//   - a public_read one, which is served as `'org'`, unless it declares an
//     `owner_id` field of its own: that one loads as stored too.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const PRIVATE = 'iuo_ledger';
const PUBLIC = 'iuo_stock';
/** States no `sharingModel`, which resolves to private. */
const UNSTATED = 'iuo_budget';
/** Not private, and declares an `owner_id` field of its own. */
const OWN_FIELD = 'iuo_car';
const OBJECTS = [PRIVATE, UNSTATED, PUBLIC, OWN_FIELD];
const SYS = { isSystem: true } as const;

const object = (name: string, sharingModel: string | undefined, ownership: string) => ({
  name, label: name, ...(sharingModel === undefined ? {} : { sharingModel }), ownership, fields: { name: { type: 'text', label: 'Name' } },
});

const withOwnerField = (body: ReturnType<typeof object>) => ({
  ...body, fields: { ...body.fields, owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' } },
});

/** What the author has today: the value is gone from the source. */
const source = defineStack({
  manifest: { id: 'com.dogfood.installed-unit-owned', namespace: 'iuo', version: '1.0.0', type: 'app', name: 'Installed unit-owned objects', engines: { protocol: '^19.0.0' } },
  objects: OBJECTS.map((name) => object(name, 'public_read', 'org')),
} as never) as unknown as Record<string, unknown>;

/** What 19.0.0 built and the environment has installed. */
const installed = { ...source, objects: [
  object(PRIVATE, 'private', 'business_unit'), object(UNSTATED, undefined, 'business_unit'), object(PUBLIC, 'public_read', 'business_unit'),
  withOwnerField(object(OWN_FIELD, 'public_read', 'business_unit')),
] };

const readSet = (objects: readonly string[]) => PermissionSetSchema.parse({
  name: 'iuo_reader', label: 'Reader', objects: Object.fromEntries(objects.map((o) => [o, { allowRead: true }])),
});
const security = (objects: readonly string[]) =>
  new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, readSet(objects)] });

/** One record the system made in each object, and what an administrator and a member who holds read are answered. */
async function readsOf(stack: VerifyStack, objects: readonly string[]) {
  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const organization = String((await ql.find('sys_organization', { limit: 1, context: SYS }))[0].id);
  for (const name of objects) await ql.insert(name, { name: 'by the system', organization_id: organization }, { context: SYS });
  const email = 'iuo.member@verify.test';
  const member = await stack.signUp(email, 'Member!Pass123', 'Member');
  const [person] = await ql.find('sys_user', { where: { email }, limit: 1, context: SYS });
  await ql.insert('sys_user_permission_set', { user_id: person.id, permission_set: 'iuo_reader', organization_id: organization }, { context: SYS });
  const seen: Record<string, unknown> = {};
  for (const [who, token] of [['administrator', await stack.signIn()], ['member', member]] as const) {
    for (const name of objects) {
      const res = await stack.apiAs(token, 'GET', `/data/${name}`);
      const body: any = await res.json();
      seen[`${name} · ${who}`] = [res.status, (body.records ?? body.data)?.map((row: any) => row.name)];
    }
  }
  return seen;
}
/** The answer of the release before, which `external-unowned-rows.dogfood.test.ts` pins for every kind of object without an owner. */
const asBefore = (objects: readonly string[]) =>
  Object.fromEntries(['administrator', 'member'].flatMap((who) => objects.map((name) => [`${name} · ${who}`, [200, ['by the system']]])));

/** Runs `boot` and collects the server's own log, as an operator reads it. */
async function listening<T>(said: string[], boot: () => Promise<T>): Promise<T> {
  const spies = [
    ...(['log', 'warn', 'error', 'info'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation((...args) => { said.push(args.map(String).join(' ')); })),
    ...([process.stdout, process.stderr] as const).map((stream) =>
      vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown) => { said.push(String(chunk)); return true; }) as never)),
  ];
  try {
    return await boot();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

const RULE = 'security-private-no-readable-owner';
const REFUSAL = "ownership: 'business_unit'` was removed";

describe("an installed app whose objects still say ownership 'business_unit'", () => {
  let stack: VerifyStack;
  let ql: any;
  let hostRoot: string;
  const said: string[] = [];

  beforeAll(async () => {
    hostRoot = mkdtempSync(join(tmpdir(), 'installed-unit-owned-'));
    mkdirSync(join(hostRoot, 'dist'));
    writeFileSync(join(hostRoot, 'dist', 'objectstack.json'), JSON.stringify(installed));
    stack = await listening(said, () => bootStack(source as never, { hostRoot, artifact: 'dist/objectstack.json', security: security(OBJECTS) }));
    ql = await stack.kernel.getServiceAsync('objectql');
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    if (hostRoot) rmSync(hostRoot, { recursive: true, force: true });
  });

  it('loads the whole app: the objects a person has to decide as stored, the other one as org-owned, and no owner column added', () => {
    expect(ql.getSchema(PRIVATE)).toMatchObject({ sharingModel: 'private', ownership: 'business_unit' });
    expect(ql.getSchema(UNSTATED)).toMatchObject({ ownership: 'business_unit' });
    expect(ql.getSchema(PUBLIC)).toMatchObject({ sharingModel: 'public_read', ownership: 'org' });
    expect(ql.getSchema(OWN_FIELD)).toMatchObject({ sharingModel: 'public_read', ownership: 'business_unit' });
    for (const name of [PRIVATE, UNSTATED, PUBLIC]) expect(Object.keys(ql.getSchema(name).fields)).not.toContain('owner_id');
  });

  it('names the private objects at start, and only those', () => {
    const lines = said.filter((line) => line.includes(RULE));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`'${UNSTATED}', '${PRIVATE}'`);
    expect(lines[0]).not.toContain(PUBLIC);
    expect(lines[0]).not.toContain(OWN_FIELD);
  });

  it('answers a read as before the upgrade, for an administrator and for a member who holds read', async () => {
    expect(await readsOf(stack, OBJECTS)).toEqual(asBefore(OBJECTS));
  });

  it('is not saved again with the value, whichever door and sharing model', async () => {
    const admin = await stack.signIn();
    for (const [sharingModel, query] of [['private', ''], ['public_read', ''], ['private', '?mode=draft']] as const) {
      const res = await stack.apiAs(admin, 'PUT', `/meta/object/iuo_new${query}`, object('iuo_new', sharingModel, 'business_unit') as never);
      const body: any = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(JSON.stringify(body)).toContain(REFUSAL);
    }
  });
});

describe("objects created in the environment and stored with ownership 'business_unit'", () => {
  const STORED = ['env_ledger', 'env_stock'] as const;
  const PACKAGE = 'app.unit-owned-env';
  let stack: VerifyStack;
  let ql: any;
  let dir: string;
  const said: string[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'stored-unit-owned-'));
    const databaseFile = join(dir, 'app.db');
    const before = await bootStack(source as never, { databaseFile });
    const admin = await before.signIn();
    const store: any = await before.kernel.getServiceAsync('objectql');
    const created = await before.apiAs(admin, 'POST', '/packages', { id: PACKAGE, name: 'Env', namespace: 'env', version: '1.0.0', type: 'app' });
    expect(created.status, await created.text()).toBe(201);
    for (const name of STORED) {
      const res = await before.apiAs(admin, 'PUT', `/meta/object/${name}?package=${PACKAGE}`, object(name, 'public_read', 'org') as never);
      expect(res.status, await res.text()).toBe(200);
      // The body as 19.0.0 stored it: this release's doors no longer write it.
      const [row] = await store.find('sys_metadata', { where: { type: 'object', name, state: 'active' }, limit: 1, context: SYS });
      const metadata = JSON.stringify(object(name, name === STORED[0] ? 'private' : 'public_read', 'business_unit'));
      await store.update('sys_metadata', { id: row.id, metadata }, { context: SYS });
    }
    await before.stop();

    stack = await listening(said, () => bootStack(source as never, { databaseFile, security: security(STORED) }));
    ql = await stack.kernel.getServiceAsync('objectql');
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('load after a restart, and the server names the private one', () => {
    expect(ql.getSchema(STORED[0])).toMatchObject({ sharingModel: 'private', ownership: 'business_unit' });
    expect(ql.getSchema(STORED[1])).toMatchObject({ sharingModel: 'public_read', ownership: 'org' });
    const lines = said.filter((line) => line.includes(RULE));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`'${STORED[0]}'`);
    expect(lines[0]).not.toContain(STORED[1]);
  });

  it('answer a read as before the upgrade, for an administrator and for a member who holds read', async () => {
    expect(await readsOf(stack, STORED)).toEqual(asBefore(STORED));
  });

  it('are not saved again until the ownership changes', async () => {
    const admin = await stack.signIn();
    const save = (body: object) => stack.apiAs(admin, 'PUT', `/meta/object/${STORED[0]}?package=${PACKAGE}`, body as never);
    const refused = await save(object(STORED[0], 'private', 'business_unit'));
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain(REFUSAL);
    expect((await save(object(STORED[0], 'private', 'org'))).status).toBe(422);
    const saved = await save(object(STORED[0], 'private', 'user'));
    expect(saved.status, await saved.text()).toBe(200);
  });

  it('drafts stored with the value: the private one is not published, the other one is published as org-owned', async () => {
    const admin = await stack.signIn();
    const DRAFTS = [['env_draft_ledger', 'private'], ['env_draft_stock', 'public_read']] as const;
    for (const [name, sharingModel] of DRAFTS) {
      const draft = await stack.apiAs(admin, 'PUT', `/meta/object/${name}?package=${PACKAGE}&mode=draft`, object(name, sharingModel, 'user') as never);
      expect(draft.status, await draft.text()).toBe(200);
      const [row] = await ql.find('sys_metadata', { where: { type: 'object', name, state: 'draft' }, limit: 1, context: SYS });
      await ql.update('sys_metadata', { id: row.id, metadata: JSON.stringify(object(name, sharingModel, 'business_unit')) }, { context: SYS });
    }
    const publish = async () => (await (await stack.apiAs(admin, 'POST', `/packages/${PACKAGE}/publish-drafts`, {})).json() as any).data;

    const refused = await publish();
    expect(refused).toMatchObject({ outcome: 'refused', publishedCount: 0, failed: [
      { name: 'env_draft_ledger', code: 'INVALID_METADATA' },
      // One package publishes as a whole.
      { name: 'env_draft_stock', code: 'BATCH_ABORTED' },
    ] });
    expect(refused.failed[0].error).toContain(REFUSAL);
    expect(ql.getSchema('env_draft_ledger')).toBeUndefined();

    const dropped = await stack.apiAs(admin, 'DELETE', `/meta/object/env_draft_ledger?package=${PACKAGE}&state=draft`);
    expect(dropped.status, await dropped.text()).toBe(200);
    expect(await publish()).toMatchObject({ outcome: 'published', published: [{ name: 'env_draft_stock' }], failed: [] });
    const served = await stack.apiAs(admin, 'GET', '/meta/object/env_draft_stock');
    expect(await served.text()).toContain('"ownership":"org"');
  });
});

describe("the customer's customization package makes an installed object private that kept the value", () => {
  let stack: VerifyStack;
  let ql: any;
  let dir: string;
  const said: string[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'customized-unit-owned-'));
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'dist', 'objectstack.json'), JSON.stringify(installed));
    const options = { hostRoot: dir, artifact: 'dist/objectstack.json', databaseFile: join(dir, 'app.db') };
    const before = await bootStack(source as never, options);
    const admin = await before.signIn();
    // Setup → Access overview: the customer's choice, stored in the `.custom` package.
    const made = await before.apiAs(admin, 'PUT', `/security/object-default-visibility/${OWN_FIELD}`, { sharingModel: 'private' });
    expect(made.status).toBe(200);
    expect(await made.json()).toMatchObject({ data: { effective: 'private', package: 'com.dogfood.installed-unit-owned.custom' } });
    await before.stop();

    stack = await listening(said, () => bootStack(source as never, options));
    ql = await stack.kernel.getServiceAsync('objectql');
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('the served object is private with the value, and the server names it at start', () => {
    expect(ql.getSchema(OWN_FIELD)).toMatchObject({ sharingModel: 'private', ownership: 'business_unit' });
    const lines = said.filter((line) => line.includes(RULE));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`'${OWN_FIELD}'`);
  });

  it('the body as it is served is refused at save', async () => {
    const admin = await stack.signIn();
    const res = await stack.apiAs(admin, 'GET', `/meta/object/${OWN_FIELD}`);
    const answer: any = await res.json();
    const served = answer.data?.item ?? answer.item ?? answer.data;
    expect(served).toMatchObject({ sharingModel: 'private', ownership: 'business_unit' });
    // Under another name: the installed object's own name is sealed for every body.
    const refused = await stack.apiAs(admin, 'PUT', '/meta/object/iuo_new', { ...served, name: 'iuo_new' });
    const body: any = await refused.json();
    expect(refused.status, JSON.stringify(body)).toBe(422);
    expect(JSON.stringify(body)).toContain(REFUSAL);
  });
});
