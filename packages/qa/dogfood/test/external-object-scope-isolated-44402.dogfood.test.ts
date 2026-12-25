// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0015 §10] Under a walled tenancy posture an external object states its
 * organization scope, at every door that would let it land, on a real boot of
 * the showcase over a database file.
 *
 * The boot refuses, by name, an external object that states nothing. So a door
 * that accepted one answered success and left an environment that could not
 * start again. Pinned here under `isolated`, as the platform operator:
 *
 *  - the import, the active save and the publish of such an object are refused,
 *    the refusal names the three declarations, and nothing lands;
 *  - a draft of it is still saved, because a draft is allowed to be unfinished;
 *  - restoring a stored version that states nothing is refused;
 *  - [#44522] a package installed at runtime with such an object is refused, and
 *    nothing of it is registered; one whose object states its scope installs;
 *  - an object that states its scope lands at each door, whichever of the three
 *    it states;
 *  - and the deployment then boots again on the same database.
 *
 * CONTROL: under `single` no declaration is owed, and the same import, save and
 * publish land as before.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { onEnable } from '@objectstack/example-showcase';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { externalOrganizationScopeOf } from '@objectstack/core';
import { ExternalDatasourceServicePlugin } from '@objectstack/service-datasource';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair } from './customization-pair.js';

const DATASOURCE = 'showcase_external';
const BASE = 'com.example.showcase';
const RULE = 'external-object-organization-scope-undeclared';
const DECLARATIONS = ['`organization_id`', '`tenancy: { enabled: false }`', '`systemFields: { tenant: false }`'];
const PREFIX = 'showcase_custom_';

type Posture = 'isolated' | 'single';
type Answer = { status: number; json: any };

/** The install ledger, kept across a restart on the same database. */
const storageDir = mkdtempSync(join(tmpdir(), 'external-scope-ledger-'));
afterAll(() => rmSync(storageDir, { recursive: true, force: true }));

async function boot(databaseFile: string, posture: Posture): Promise<VerifyStack> {
  if (posture === 'single') delete process.env.OS_TENANCY_POSTURE;
  else process.env.OS_TENANCY_POSTURE = posture;
  // Provision the remote tables, exactly as `os dev` does at boot.
  await onEnable({ logger: { info() {}, warn() {} } } as never);
  return bootShowcase({
    ...(posture === 'single' ? {} : { multiTenant: 'posture-only' as const }),
    databaseFile,
    extraPlugins: [new ExternalDatasourceServicePlugin(), new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
  });
}

/** An external object over the remote `customers` table; `extra` is what it states. */
const externalObject = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  label: name,
  datasource: DATASOURCE,
  external: { remoteName: 'customers' },
  sharingModel: 'public_read',
  fields: { name: { type: 'text', label: 'Name' } },
  ...extra,
});

/** A package that carries one external object, as `POST /marketplace/install-local` receives it. */
const portPackage = (name: string, extra?: Record<string, unknown>) => ({
  id: 'com.example.port',
  name: 'Port',
  type: 'app',
  version: '1.0.0',
  namespace: 'port',
  objects: [externalObject(name, extra)],
});

/** The doors of one booted stack, as the platform operator. */
async function doorsOf(stack: VerifyStack) {
  const token = await stack.signIn();
  const pair = await ensurePair(stack, token, BASE);
  const engine = await stack.kernel.getServiceAsync<{ registry: { getObject(name: string): unknown } }>('objectql');
  const call = async (method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const item = (name: string, rest = '', query = '') => `/meta/object/${name}${rest}?package=${pair}${query}`;
  return {
    importTable: (name: string, opts: Record<string, unknown> = {}) =>
      call('POST', `/datasources/${DATASOURCE}/external/tables/customers/import`, { name, ...opts }),
    save: (body: { name: string }) => call('PUT', item(body.name), body),
    saveDraft: (body: { name: string }) => call('PUT', item(body.name, '', '&mode=draft'), body),
    publish: (name: string) => call('POST', item(name, '/publish'), {}),
    remove: (name: string) => call('DELETE', item(name)),
    installPackage: (manifest: Record<string, unknown>) => call('POST', '/marketplace/install-local', { manifest }),
    rollback: (name: string, toVersion: number) => call('POST', `/meta/object/${name}/rollback`, { toVersion }),
    /** What the registered object states; `undefined` when none is registered. */
    scope: (name: string) => {
      const object = engine.registry.getObject(name);
      return object ? externalOrganizationScopeOf(object) : undefined;
    },
  };
}

/** The gate's 422, with this rule's finding naming the three declarations. */
function expectRefused(answer: Answer): void {
  expect(answer.status, JSON.stringify(answer.json)).toBe(422);
  expect(answer.json?.code).toBe('INVALID_METADATA');
  const issues: any[] = answer.json?.issues ?? [];
  expect(issues.map((issue) => issue.rule)).toEqual([RULE]);
  for (const declaration of DECLARATIONS) expect(issues[0].hint).toContain(declaration);
}

const previous = process.env.OS_TENANCY_POSTURE;
const restorePosture = () => {
  if (previous === undefined) delete process.env.OS_TENANCY_POSTURE;
  else process.env.OS_TENANCY_POSTURE = previous;
};

describe('isolated: an external object that states no organization scope lands at no door', () => {
  let stack: VerifyStack | undefined;
  let doors: Awaited<ReturnType<typeof doorsOf>>;
  const databaseFile = join(process.cwd(), 'external-scope-isolated.db');

  beforeAll(async () => {
    stack = await boot(databaseFile, 'isolated');
    doors = await doorsOf(stack);
  }, 180_000);
  afterAll(async () => {
    await stack?.stop?.();
    restorePosture();
  });

  it('the import is refused in words that name the three declarations, and no object lands', async () => {
    const name = `${PREFIX}import_none`;
    const refused = await doors.importTable(name);
    expect(refused.status, JSON.stringify(refused.json)).toBe(400);
    expect(refused.json?.error?.code).toBe('EXTERNAL_IMPORT_ERROR');
    for (const declaration of DECLARATIONS) expect(refused.json?.error?.message).toContain(declaration);
    expect(doors.scope(name)).toBeUndefined();
  });

  it('the active save is refused, and no object lands', async () => {
    const name = `${PREFIX}save_none`;
    expectRefused(await doors.save(externalObject(name)));
    expect(doors.scope(name)).toBeUndefined();
  });

  it('a draft is saved, its publish is refused, and the corrected draft publishes', async () => {
    const name = `${PREFIX}draft`;
    const draft = await doors.saveDraft(externalObject(name));
    expect(draft.status, JSON.stringify(draft.json)).toBe(200);
    expectRefused(await doors.publish(name));
    expect(doors.scope(name)).toBeUndefined();

    const corrected = await doors.saveDraft(externalObject(name, { tenancy: { enabled: false } }));
    expect(corrected.status, JSON.stringify(corrected.json)).toBe(200);
    const published = await doors.publish(name);
    expect(published.status, JSON.stringify(published.json)).toBe(200);
    expect(doors.scope(name)).toBe('shared');
  });

  it('an edit that takes the declaration away is refused, and the object keeps its own', async () => {
    const name = `${PREFIX}edited`;
    const saved = await doors.save(externalObject(name, { tenancy: { enabled: false } }));
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expectRefused(await doors.save(externalObject(name)));
    expect(doors.scope(name)).toBe('shared');
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['shared_tenancy', { tenancy: { enabled: false } }, 'shared'],
    ['shared_system_fields', { systemFields: { tenant: false } }, 'shared'],
    ['walled', {
      external: { remoteName: 'customers', columnMap: { region: 'organization_id' } },
      fields: { name: { type: 'text', label: 'Name' }, organization_id: { type: 'text', label: 'Organization' } },
    }, 'walled'],
  ])('a save that states its scope lands: %s', async (suffix, extra, scope) => {
    const name = `${PREFIX}${suffix}`;
    const saved = await doors.save(externalObject(name, extra));
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(doors.scope(name)).toBe(scope);
  });

  it('an import that names the remote organization column lands, walled by it', async () => {
    const name = `${PREFIX}import_walled`;
    const imported = await doors.importTable(name, { rename: { region: 'organization_id' } });
    expect(imported.status, JSON.stringify(imported.json)).toBe(201);
    expect(doors.scope(name)).toBe('walled');
  });

  it('a package whose object states nothing is refused at the install, and the corrected package installs', async () => {
    const refused = await doors.installPackage(portPackage('port_berth'));
    expect(refused.status, JSON.stringify(refused.json)).toBe(422);
    expect(refused.json?.error?.code).toBe('VALIDATION_ERROR');
    expect(refused.json.error.details.refusals.map((row: any) => [row.rule, row.object])).toEqual([[RULE, 'port_berth']]);
    for (const declaration of DECLARATIONS) expect(refused.json.error.message).toContain(declaration);
    expect(doors.scope('port_berth')).toBeUndefined();

    const installed = await doors.installPackage(portPackage('port_berth', { tenancy: { enabled: false } }));
    expect(installed.status, JSON.stringify(installed.json)).toBe(200);
    expect(doors.scope('port_berth')).toBe('shared');
  });

  it('the deployment boots again on the same database, with what landed', async () => {
    await stack?.stop?.();
    stack = undefined;
    stack = await boot(databaseFile, 'isolated');
    doors = await doorsOf(stack);
    expect(doors.scope(`${PREFIX}import_walled`)).toBe('walled');
    expect(doors.scope(`${PREFIX}draft`)).toBe('shared');
    expect(doors.scope('port_berth')).toBe('shared');
    expect(doors.scope(`${PREFIX}save_none`)).toBeUndefined();
  }, 180_000);
});

describe('a database written under `single`, then run under `isolated`', () => {
  let stack: VerifyStack | undefined;
  let doors: Awaited<ReturnType<typeof doorsOf>>;
  const databaseFile = join(process.cwd(), 'external-scope-single.db');
  const RESTORED = `${PREFIX}save_none`;

  beforeAll(async () => {
    stack = await boot(databaseFile, 'single');
    doors = await doorsOf(stack);
  }, 180_000);
  afterAll(async () => {
    await stack?.stop?.();
    restorePosture();
  });

  it('control: under `single` the import, the save and the publish of an object that states nothing land as before', async () => {
    const imported = await doors.importTable(`${PREFIX}import_none`);
    expect(imported.status, JSON.stringify(imported.json)).toBe(201);
    const saved = await doors.save(externalObject(RESTORED));
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect((await doors.saveDraft(externalObject(`${PREFIX}draft`))).status).toBe(200);
    const published = await doors.publish(`${PREFIX}draft`);
    expect(published.status, JSON.stringify(published.json)).toBe(200);
  });

  it('under `isolated`, restoring a version that states nothing is refused, and the live one stays', async () => {
    // What the wall owes before the posture changes: each live object states its
    // scope, or is gone. The first version of RESTORED stays in its history.
    const declared = await doors.save(externalObject(RESTORED, { tenancy: { enabled: false } }));
    expect(declared.status, JSON.stringify(declared.json)).toBe(200);
    for (const name of [`${PREFIX}import_none`, `${PREFIX}draft`]) {
      const removed = await doors.remove(name);
      expect(removed.status, JSON.stringify(removed.json)).toBe(200);
    }
    await stack?.stop?.();
    stack = undefined;
    stack = await boot(databaseFile, 'isolated');
    doors = await doorsOf(stack);

    expectRefused(await doors.rollback(RESTORED, 1));
    expect(doors.scope(RESTORED)).toBe('shared');
    // The control for the refusal: the version that states its scope restores.
    const restored = await doors.rollback(RESTORED, 2);
    expect(restored.status, JSON.stringify(restored.json)).toBe(200);
  }, 180_000);
});
