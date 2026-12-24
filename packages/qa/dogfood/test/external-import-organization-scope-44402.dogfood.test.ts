// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44402] An import states whose rows the remote table holds, and the object
 * it saves reads that way for the members of two organizations.
 *
 * On a real `isolated` boot of the showcase over a database file, the platform
 * operator imports the remote `customers` table twice through the REST route:
 * once as shared by every organization, once walled by the remote column that
 * holds the organization id. Pinned here:
 *
 *  - a member of either organization reads every row of the shared object;
 *  - a member reads only their own organization's rows of the walled one;
 *  - a scope naming a column the table does not have is refused, and nothing
 *    is saved;
 *  - an import that states no scope is refused in words that name the key;
 *  - the deployment boots again on the same database. An external object that
 *    states no scope is what would stop it (ADR-0015 §10).
 */

import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { onEnable } from '@objectstack/example-showcase';
import { externalOrganizationScopeOf } from '@objectstack/core';
import { ExternalDatasourceServicePlugin, resolveSqliteDriver } from '@objectstack/service-datasource';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair } from './customization-pair.js';

const DATASOURCE = 'showcase_external';
const BASE = 'com.example.showcase';
/** The file `showcase_external` opens, relative to the working directory. */
const REMOTE_FILE = '.objectstack/data/showcase_external.db';
const SHARED = 'showcase_custom_scope_shared';
const WALLED = 'showcase_custom_scope_walled';
const READER_SET = 'scope_reader';
const SYS = { isSystem: true } as ExecutionContext;

interface Engine {
  registry: { getObject(name: string): unknown };
  findOne(object: string, query: unknown): Promise<{ id: string } | null>;
  insert(object: string, row: Record<string, unknown>, options: unknown): Promise<unknown>;
}

interface Member {
  token: string;
  organizationId: string;
}

async function boot(databaseFile: string): Promise<VerifyStack> {
  process.env.OS_TENANCY_POSTURE = 'isolated';
  // Provision the remote tables, exactly as `os dev` does at boot.
  await onEnable({ logger: { info() {}, warn() {} } } as never);
  return bootShowcase({
    multiTenant: 'posture-only' as const,
    databaseFile,
    extraPlugins: [new ExternalDatasourceServicePlugin()],
  });
}

const engineOf = (stack: VerifyStack) => stack.kernel.getServiceAsync<Engine>('objectql');

/** What the registered object states; `undefined` when none is registered. */
async function scopeOf(stack: VerifyStack, name: string) {
  const object = (await engineOf(stack)).registry.getObject(name);
  return object ? externalOrganizationScopeOf(object) : undefined;
}

/** A new user who owns a new organization and acts in it. */
async function memberOf(stack: VerifyStack, slug: string): Promise<Member> {
  const token = await stack.signUp(`${slug}@scope.test`, 'Scope-Member-Pass-123');
  const created = await stack.apiAs(token, 'POST', '/auth/organization/create', { name: slug, slug });
  expect(created.status, await created.clone().text()).toBe(200);
  const active = await stack.apiAs(token, 'POST', '/auth/organization/set-active', { organizationSlug: slug });
  expect(active.status, await active.clone().text()).toBe(200);
  return { token, organizationId: ((await created.json()) as { id: string }).id };
}

/** Write each row's organization into the remote table's `region` column, on a connection of its own. */
async function writeRemoteRegions(regions: Record<string, string>): Promise<void> {
  const { driver } = await resolveSqliteDriver({ filename: REMOTE_FILE });
  const remote = driver as unknown as {
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    update(object: string, id: string, row: Record<string, unknown>): Promise<unknown>;
  };
  await remote.connect();
  try {
    for (const [id, region] of Object.entries(regions)) await remote.update('customers', id, { region });
  } finally {
    await remote.disconnect();
  }
}

const previous = process.env.OS_TENANCY_POSTURE;

describe('isolated: an import states whose rows the remote table holds', () => {
  let stack: VerifyStack | undefined;
  let operator: string;
  let a: Member;
  let b: Member;
  const databaseFile = join(process.cwd(), 'external-import-scope.db');

  const importCustomers = async (name: string, organizationScope: unknown) => {
    const res = await stack!.apiAs(operator, 'POST', `/datasources/${DATASOURCE}/external/tables/customers/import`, {
      name,
      organizationScope,
    });
    return { status: res.status, json: (await res.json().catch(() => ({}))) as any };
  };
  const namesRead = async (member: Member, object: string): Promise<string[]> => {
    const res = await stack!.apiAs(member.token, 'GET', `/data/${object}`);
    const json = (await res.json()) as any;
    expect(res.status, JSON.stringify(json)).toBe(200);
    return ((json.data?.records ?? json.records ?? json.data) as { name: string }[]).map((row) => row.name).sort();
  };

  beforeAll(async () => {
    stack = await boot(databaseFile);
    operator = await stack.signIn();
    a = await memberOf(stack, 'scope-a');
    b = await memberOf(stack, 'scope-b');
    // One remote row for each organization; the third belongs to neither.
    await writeRemoteRegions({ c1: a.organizationId, c2: b.organizationId });
    await ensurePair(stack, operator, BASE);
  }, 180_000);
  afterAll(async () => {
    await stack?.stop?.();
    if (previous === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = previous;
  });

  it('both answers land, each as the scope it states', async () => {
    const shared = await importCustomers(SHARED, 'shared');
    expect(shared.status, JSON.stringify(shared.json)).toBe(201);
    const walled = await importCustomers(WALLED, { column: 'region' });
    expect(walled.status, JSON.stringify(walled.json)).toBe(201);
    expect(await scopeOf(stack!, SHARED)).toBe('shared');
    expect(await scopeOf(stack!, WALLED)).toBe('walled');
  });

  it('members read every row of the shared object, and only their organization\'s rows of the walled one', async () => {
    const pair = await ensurePair(stack!, operator, BASE);
    const readable = { allowRead: true, viewAllRecords: true };
    const set = await stack!.apiAs(operator, 'PUT', `/meta/permission/${READER_SET}?package=${pair}`, {
      name: READER_SET,
      label: READER_SET,
      objects: { [SHARED]: readable, [WALLED]: readable },
    });
    expect(set.status, await set.clone().text()).toBe(200);
    const engine = await engineOf(stack!);
    for (const [slug, member] of [['scope-a', a], ['scope-b', b]] as const) {
      const user = await engine.findOne('sys_user', { where: { email: `${slug}@scope.test` }, context: SYS });
      await engine.insert(
        'sys_user_permission_set',
        { user_id: user!.id, permission_set: READER_SET, organization_id: member.organizationId },
        { context: { ...SYS, tenantId: member.organizationId } },
      );
    }

    const everyone = ['Aurora Labs', 'Borealis GmbH', 'Cyan Pacific'];
    expect(await namesRead(a, SHARED)).toEqual(everyone);
    expect(await namesRead(b, SHARED)).toEqual(everyone);
    expect(await namesRead(a, WALLED)).toEqual(['Aurora Labs']);
    expect(await namesRead(b, WALLED)).toEqual(['Borealis GmbH']);
  });

  it('a column the remote table does not have is refused, and nothing is saved', async () => {
    const name = 'showcase_custom_scope_missing';
    const refused = await importCustomers(name, { column: 'tenant' });
    expect(refused.status, JSON.stringify(refused.json)).toBe(400);
    expect(refused.json?.error?.code).toBe('EXTERNAL_IMPORT_ERROR');
    expect(refused.json?.error?.message).toContain("names column 'tenant'");
    expect(await scopeOf(stack!, name)).toBeUndefined();
  });

  it('an import that states no scope is refused in words that name the key', async () => {
    const name = 'showcase_custom_scope_unstated';
    const refused = await importCustomers(name, undefined);
    expect(refused.status, JSON.stringify(refused.json)).toBe(400);
    expect(refused.json?.error?.message).toContain("`organizationScope: 'shared'`");
    expect(await scopeOf(stack!, name)).toBeUndefined();
  });

  it('the deployment boots again on the same database, with both objects', async () => {
    await stack?.stop?.();
    stack = undefined;
    stack = await boot(databaseFile);
    expect(await scopeOf(stack, SHARED)).toBe('shared');
    expect(await scopeOf(stack, WALLED)).toBe('walled');
  }, 180_000);
});
