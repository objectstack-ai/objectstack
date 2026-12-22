// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42788] What the sign-up judge says about an object extension, against what
 * that extension does to a real sign-up: a real kernel, the real auth plugin,
 * a real SQLite file.
 *
 * Boot asks the judge nothing, so every boot here is the server without it.
 * That makes this file the ablation: each refused setting is registered as a
 * package would register it, the boot is clean, and people cannot be created.
 * Each admitted setting signs two people up. `os validate`, `os build` and the
 * install door pin that they ask the judge.
 *
 * Two people, because a constant in a unique key lets the first one through.
 *
 * It also holds {@link SIGN_UP_ROWS}, the judge's record of what the sign-in
 * library writes, against the rows a sign-up really writes: a library upgrade
 * that writes other columns fails here.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, resetCloudManagedForTesting } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { judgeExtensionSignUp, SIGN_UP_ROWS } from '@objectstack/metadata-protocol';
import { ObjectQLPlugin, validateInsertValues, type ObjectQL } from '@objectstack/objectql';
import * as identity from '@objectstack/platform-objects/identity';
import { AuthPlugin, type AuthManager } from '@objectstack/plugin-auth';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';

const APP = 'com.acme.people';
const AUTH_PLUGIN_ID = 'com.objectstack.plugin-auth';
const BASE = 'http://localhost:3000';
const ENV = [
  'OS_CLOUD_MANAGED', 'OS_AUTH_SSO_ONLY', 'OS_PLATFORM_OWNER_EMAIL', 'OS_TENANCY_POSTURE',
  'OS_MULTI_ORG_ENABLED', 'OS_SEED_ADMIN', 'OS_SCIM_ENABLED', 'OS_SSO_ENABLED',
];

interface Extension {
  extend: string;
  fields?: Record<string, unknown>;
  indexes?: unknown[];
}

const identityObject = (name: string): any =>
  Object.values(identity).find((o: any) => o?.name === name && o?.managedBy);

let dir = '';
let files = 0;
const saved: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const key of ENV) { saved[key] = process.env[key]; delete process.env[key]; }
  process.env.OS_PLATFORM_OWNER_EMAIL = 'owner@example.com';
  resetCloudManagedForTesting();
  dir = mkdtempSync(join(tmpdir(), 'os-extension-sign-up-'));
});

afterAll(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const judge = (extensions: readonly unknown[], packageId = APP, hooks?: unknown) => judgeExtensionSignUp({
  packageId,
  objectExtensions: extensions,
  hooks,
  ownerOf: (name) => {
    const definition = identityObject(name);
    return definition && { packageId: AUTH_PLUGIN_ID, definition };
  },
  checkValues: validateInsertValues,
});

/** A pending invitation for `email`: past the first account, only an invited person may sign up. */
async function invite(ql: ObjectQL, email: string): Promise<string> {
  const id = `inv_${email.split('@')[0]}`;
  await ql.insert('sys_invitation', {
    id, email, status: 'pending', organization_id: 'org_invites', role: 'member', inviter_id: 'usr_invites',
    expires_at: new Date(Date.now() + 3_600_000),
  }, { context: { isSystem: true } });
  return id;
}

/** Boots a server that carries `extensions`, signs two people up, and answers what happened. */
async function signUpTwo(extensions: readonly Extension[], fill?: (row: Record<string, unknown>) => void) {
  const driver = new SqlDriver({
    client: 'better-sqlite3', connection: { filename: join(dir, `${files++}.db`) }, useNullAsDefault: true,
  });
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use({
    name: 'test.host', type: 'standard', version: '1.0.0',
    async init(ctx: any) {
      ctx.registerService('driver.default', driver);
    },
  } as never);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AuthPlugin({
    secret: 'test-secret-at-least-32-chars-long-42788', baseUrl: BASE, plugins: { admin: true, organization: true },
  } as never));
  await kernel.use(new SecurityPlugin());
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.use({
    name: 'test.people', type: 'standard', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: any) {
      ctx.getService('manifest').register({
        id: APP, namespace: 'acme', version: '1.0.0', type: 'plugin', name: 'People', objectExtensions: extensions,
      });
      if (fill) ctx.getService('objectql').registerHook('beforeInsert', async (h: any) => fill(h.input.data), { object: 'sys_user' });
    },
  } as never);
  await kernel.bootstrap();
  try {
    const ql = kernel.getService<ObjectQL>('objectql');
    const auth = kernel.getService<AuthManager>('auth');
    const rows: Record<string, Array<Record<string, unknown>>> = {};
    for (const object of Object.keys(SIGN_UP_ROWS)) {
      rows[object] = [];
      ql.registerHook('afterInsert', async (h: any) => { rows[object]!.push({ ...h.input.data }); }, { object });
    }
    const statuses: number[] = [];
    for (const who of ['owner', 'second']) {
      const email = `${who}@example.com`;
      const res = await auth.handleRequest(new Request(`${BASE}/api/v1/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE },
        body: JSON.stringify({
          email, password: 'S3cure!Passw0rd-42788', name: who, invitationId: await invite(ql, email),
        }),
      }));
      statuses.push(res.status);
    }
    const shipped = ql.registry.getObjectContributors('sys_sso_provider').filter((c: any) => c.ownership === 'extend');
    return { statuses, rows, shipped };
  } finally {
    await kernel.shutdown();
    await driver.getKnex().destroy();
  }
}

const cel = (source: string) => ({ dialect: 'cel', source });
const user = (field: Record<string, unknown>, rest: Partial<Extension> = {}): Extension[] =>
  [{ extend: 'sys_user', fields: { acme_code: { type: 'text', label: 'Code', ...field } }, ...rest }];
const index = (fields: string[], unique = 'global') => ({ indexes: [{ name: 'acme_ix', fields, unique }] });

describe('a setting the judge refuses boots clean and stops sign-ups (#42788)', () => {
  it.each<[string, string, Extension[], number[]]>([
    ['required, no default', 'required', user({ required: true }), [400, 400]],
    ['required, default current_user', 'required',
      user({ type: 'lookup', reference: 'sys_user', required: true, defaultValue: 'current_user' }), [400, 400]],
    ['required, empty-string default', 'required', user({ required: true, defaultValue: '' }), [400, 400]],
    ['requiredWhen true for a new person', 'required-when', user({ requiredWhen: cel("record.role == 'user'") }), [400, 400]],
    ['a default below its own min', 'default-refused', user({ type: 'number', min: 5, defaultValue: 1 }), [400, 400]],
    ['storage.notNull, no default', 'not-null', user({ storage: { notNull: true } }), [400, 400]],
    ['unique, constant default', 'unique', user({ unique: true, defaultValue: 'x' }), [200, 422]],
    ['a unique index over a constant default', 'unique', user({ defaultValue: 'x' }, index(['acme_code'])), [200, 422]],
    ['the same, per organization', 'unique', user({ defaultValue: 'x' }, index(['acme_code'], 'organization')), [200, 422]],
    ['a unique index over the platform\'s role', 'unique', [{ extend: 'sys_user', ...index(['role']) }], [200, 422]],
    ['a unique index over the platform\'s email_verified', 'unique', [{ extend: 'sys_user', ...index(['email_verified']) }], [200, 422]],
    ['the platform\'s name, declared again shorter', 'redeclared-owner-field',
      [{ extend: 'sys_user', fields: { name: { type: 'text', label: 'Name', required: true, maxLength: 3 } } }], [400, 400]],
    ['required on sys_session', 'required',
      [{ extend: 'sys_session', fields: { acme_code: { type: 'text', label: 'Code', required: true } } }], [400, 400]],
    ['required on sys_account', 'required',
      [{ extend: 'sys_account', fields: { acme_code: { type: 'text', label: 'Code', required: true } } }], [400, 400]],
  ])('%s', async (_what, rule, extensions, statuses) => {
    expect(judge(extensions).refusals.map((r) => r.rule)).toEqual([rule]);
    expect((await signUpTwo(extensions)).statuses).toEqual(statuses);
  }, 30_000);

  it('required on sys_member: sign-up answers 200 and nobody becomes a member', async () => {
    const extensions = [{ extend: 'sys_member', fields: { acme_code: { type: 'text', label: 'Code', required: true } } }];
    expect(judge(extensions).refusals.map((r) => r.rule)).toEqual(['required']);
    const { statuses, rows } = await signUpTwo(extensions);
    expect(statuses).toEqual([200, 200]);
    expect(rows.sys_member).toEqual([]);
  }, 30_000);
});

describe('a setting the judge admits signs people up (#42788)', () => {
  it('every working neighbour, on one extension', async () => {
    const extensions: Extension[] = [{
      extend: 'sys_user',
      fields: {
        acme_literal: { type: 'text', label: 'Literal', required: true, defaultValue: 'x' },
        acme_option: { type: 'select', label: 'Option', required: true, options: [{ value: 'a', label: 'A', default: true }] },
        acme_now: { type: 'datetime', label: 'Now', required: true, defaultValue: 'NOW()' },
        acme_today: { type: 'date', label: 'Today', required: true, defaultValue: cel('today()') },
        acme_readonly: { type: 'text', label: 'Readonly', required: true, readonly: true },
        acme_number: { type: 'autonumber', label: 'Number', required: true },
        acme_hidden: { type: 'text', label: 'Hidden', required: true, visibleWhen: cel('record.banned == true') },
        acme_when_false: { type: 'text', label: 'When banned', requiredWhen: cel('record.banned == true') },
        acme_when_phone: { type: 'text', label: 'When phone', requiredWhen: cel('record.phone_number != null') },
        acme_when_default: { type: 'text', label: 'When default', requiredWhen: cel('true'), defaultValue: 'x' },
        acme_not_null: { type: 'text', label: 'Not null', storage: { notNull: true }, defaultValue: 'x' },
        acme_unique: { type: 'text', label: 'Unique', unique: true },
      },
      indexes: [
        { name: 'acme_plain_ix', fields: ['acme_literal'] },
        { name: 'acme_pair_ix', fields: ['acme_literal', 'email'], unique: 'global' },
        { name: 'acme_empty_ix', fields: ['acme_unique', 'role'], unique: 'global' },
      ],
    }];
    expect(judge(extensions)).toEqual({ refusals: [], warnings: [] });
    expect((await signUpTwo(extensions)).statuses).toEqual([200, 200]);
  }, 30_000);

  it.each<[string, string, Extension[]]>([
    ['required', 'required', user({ required: true })],
    ['requiredWhen', 'required-when', user({ requiredWhen: cel('true') })],
    ['storage.notNull', 'not-null', user({ storage: { notNull: true } })],
    ['required, empty-string default', 'required', user({ required: true, defaultValue: '' })],
  ])('%s with no value, filled by the package\'s own beforeInsert hook: a warning', async (_what, rule, extensions) => {
    const verdict = judge(extensions, APP, [{ name: 'fill', object: 'sys_user', events: ['beforeInsert'] }]);
    expect(verdict.refusals).toEqual([]);
    expect(verdict.warnings.map((w) => w.rule)).toEqual([rule]);
    expect((await signUpTwo(extensions, (row) => { row.acme_code = 'x'; })).statuses).toEqual([200, 200]);
  }, 30_000);

  // The declared hook above is a warning. One that code registers is on no
  // declaration, so the same field is refused, and this is the author's way out.
  it('a default, and a hook registered in code that overwrites it: the hook\'s value is what the row holds', async () => {
    expect(judge(user({ required: true })).refusals.map((r) => r.rule)).toEqual(['required']);
    const extensions = user({ required: true, defaultValue: 'unset' });
    expect(judge(extensions)).toEqual({ refusals: [], warnings: [] });
    const { statuses, rows } = await signUpTwo(extensions, (row) => { row.acme_code = `code of ${row.name}`; });
    expect(statuses).toEqual([200, 200]);
    expect(rows.sys_user!.map((row) => row.acme_code)).toEqual(['code of owner', 'code of second']);
  }, 30_000);

  it('the platform\'s own extension of sys_sso_provider', async () => {
    const { shipped } = await signUpTwo([]);
    expect(shipped.map((c: any) => c.packageId)).toEqual([AUTH_PLUGIN_ID]);
    const extensions = shipped.map((c: any) => ({ ...c.definition, extend: 'sys_sso_provider' }));
    expect(judge(extensions, AUTH_PLUGIN_ID)).toEqual({ refusals: [], warnings: [] });
  }, 30_000);
});

describe('SIGN_UP_ROWS is what a sign-up writes (#42788)', () => {
  it('names every column the library fills and the owner does not default, and holds the constants', async () => {
    const { statuses, rows } = await signUpTwo([]);
    expect(statuses).toEqual([200, 200]);
    for (const [object, recorded] of Object.entries(SIGN_UP_ROWS)) {
      const written = rows[object]!;
      expect(written.length, `${object}: no row written`).toBeGreaterThan(0);
      const fields = identityObject(object).fields as Record<string, { defaultValue?: unknown }>;
      const filled = new Set(written.flatMap((row) => Object.keys(row).filter((k) => row[k] !== null && row[k] !== undefined)));
      const undefaulted = [...filled].filter((k) => k in fields && fields[k]!.defaultValue === undefined);
      expect(undefaulted.filter((k) => !(k in recorded)), `${object}: written by the library, missing from SIGN_UP_ROWS`).toEqual([]);
      expect(Object.keys(recorded).filter((k) => !filled.has(k)), `${object}: in SIGN_UP_ROWS, not written`).toEqual([]);
      for (const [column, { value, constant }] of Object.entries(recorded)) {
        const seen = new Set(written.map((row) => row[column]).filter((v) => v !== null && v !== undefined));
        if (!constant) continue;
        expect(seen.size, `${object}.${column} is recorded as the same on every row`).toBe(1);
        // An organization id is minted per installation: constant, with no value to compare.
        if (!column.endsWith('organization_id')) expect([...seen][0], `${object}.${column}`).toEqual(value);
      }
    }
  }, 30_000);
});
