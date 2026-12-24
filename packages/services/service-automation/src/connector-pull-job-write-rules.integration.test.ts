// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A scheduled job follows the same write rules as the app's other code, in its
 * `pull` run form too: what a pull run by a job writes is judged as app
 * automation, down to the engine.
 *
 * The job binder hands `IAutomationService.pullConnectorSource` the context a
 * job runs as (pinned in `@objectstack/runtime`,
 * `app-artifact-handlers.job-pull.test.ts`). From there it crosses this
 * package's pull, the import runner and the data door before the security
 * middleware reads it. Each case drives that whole way and reads the store.
 *
 * What a pull can meet:
 *
 *  - its own target is never one of the objects the rules name: a sourced
 *    mapping writes a `managedBy: 'synced'` object only (ADR-0153 D4), so a
 *    pull into any other is refused before the source is read;
 *  - a write its row sets off (an app's hook on the target) is judged as the
 *    job's: refused, and the pulled row with it. The import runner counts the
 *    row and the pull goes on, so the pull resolves with `errors`.
 *
 * The real stack: ObjectKernel, ObjectQLPlugin on better-sqlite3 `:memory:`,
 * the identity objects, the real SecurityPlugin, and the real `rest` connector
 * reading a local HTTP server. `connector-rest` is imported by relative path
 * for the reason `connector-pull.integration.test.ts` gives.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appAuthoredSystemContext, ObjectKernel, type PluginContext } from '@objectstack/core';
import { bindHooksToEngine, ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import type { IAutomationService } from '@objectstack/spec/contracts';
import { ConnectorRestPlugin } from '../../../connectors/connector-rest/src/index.js';
import { AutomationServicePlugin } from './plugin.js';

const SYS = { isSystem: true } as const;
const APP = 'com.example.pull_rules';

const text = (label: string) => ({ label, type: 'text' as const });
const mapping = (name: string, targetObject: string) => ({
  name,
  targetObject,
  fieldMapping: [{ source: 'id', target: 'external_id' }, { source: 'name', target: 'name' }],
  mode: 'upsert',
  upsertKey: ['external_id'],
  connectorSource: { connector: 'pull_rules_api', action: 'request', input: { method: 'GET', path: '/contacts' }, deletePolicy: 'ignore' },
});

describe("a job's pull follows the same write rules as the app's other code", () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let server: Server;
  let calls = 0;
  let org = '';

  beforeAll(async () => {
    server = createServer((_req, res) => {
      calls++;
      res.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify([{ id: 'c1', name: 'Ada' }, { id: 'c2', name: 'Grace' }]));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as AddressInfo;

    kernel = new ObjectKernel({ logger: { level: 'fatal' } });
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await kernel.use({
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
    });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use({
      name: 'test.app', type: 'standard', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<{ register(m: unknown): void }>('manifest').register({
          id: APP, name: 'Pull rules', version: '1.0.0', type: 'app', namespace: 'pull_rules',
          objects: [{
            name: 'pull_rules_contact', label: 'Contact', managedBy: 'synced', sharingModel: 'public_read_write',
            fields: { external_id: text('External id'), name: text('Name') },
          }],
          connectors: [{
            name: 'pull_rules_api', label: 'Contacts', type: 'api', provider: 'rest',
            providerConfig: { baseUrl: `http://127.0.0.1:${port}` },
          }],
          mappings: [mapping('pull_rules_contacts', 'pull_rules_contact'), mapping('pull_rules_members', 'sys_member')],
        });
      },
    });
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.use(new ConnectorRestPlugin());
    await kernel.use(createIdentityObjectsPlugin());
    await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets] }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();

    ql = kernel.getService<ObjectQL>('objectql');
    org = String((await ql.find('sys_organization', { context: SYS }))[0].id);
    await ql.insert('sys_user', { id: 'usr_pulled', name: 'Pulled', email: 'pulled@example.test' }, { context: SYS });
    // The app's own hook on the target: the first contact also asks for a membership.
    bindHooksToEngine(ql, [{
      name: 'pull_rules_membership', object: 'pull_rules_contact', events: ['afterInsert'],
      handler: async (hook: any) => {
        if (hook.result?.external_id !== 'c1') return;
        await hook.api.object('sys_member').insert({ id: 'mem_pulled', user_id: 'usr_pulled', organization_id: org, role: 'member' });
      },
    } as never], { packageId: APP });
  }, 60_000);

  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  });

  /** The pull as the job binder asks for it: the context a job runs as, for the app that declares it. */
  const pull = (name: string) => kernel.getService<IAutomationService>('automation').pullConnectorSource!({
    mapping: name,
    context: appAuthoredSystemContext('job', { tenantId: org }),
    callerPackageId: APP,
  });

  it("a governed write a pulled row sets off is refused as the job's, that row with it, and the pull goes on", async () => {
    const result = await pull('pull_rules_contacts');

    expect({ pulled: result.pulled, created: result.summary.created, errors: result.summary.errors })
      .toEqual({ pulled: 2, created: 1, errors: 1 });
    // The runner's own row results ride the summary beside the contract's counts.
    const refused = ((result.summary as unknown as { results: any[] }).results).filter((r) => !r.ok);
    expect(refused).toHaveLength(1);
    expect(refused[0].code).toBe('PERMISSION_DENIED');
    expect(String(refused[0].error)).toMatch(/'insert' on 'sys_member' from a job \(a job runs as system\) is refused/);

    expect(await ql.find('sys_member', { where: { id: 'mem_pulled' }, context: SYS })).toEqual([]);
    const contacts = await ql.find('pull_rules_contact', { context: SYS });
    expect(contacts.map((c: any) => c.external_id)).toEqual(['c2']);
  });

  it('a mapping that targets one of those objects is refused before the source is read', async () => {
    const before = calls;
    await expect(pull('pull_rules_members')).rejects.toMatchObject({ status: 400, reason: 'mapping_target_refused' });
    expect(calls).toBe(before);
  });
});
