// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The stack the pending approver's pins run on: a real ObjectQL over SQLite
// with the real `SecurityPlugin` and `SharingService`, and a stand-in for the
// approvals service.

import { vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import { SharingService, buildSharingMiddleware, type SharingServiceOptions } from '@objectstack/plugin-sharing';
import { SecurityPlugin } from '../security-plugin.js';
import { wireEngineSecuritySource } from '../engine-security-source.testkit.js';
import { installDefaultOrganization } from '../default-organization.testkit.js';

export const grantsOf = (entries: Array<[string, string[]]>) => new Map<string, readonly string[]>(entries);
export const textField = (name: string) => ({ name, type: 'text' });

const engines: ObjectQL[] = [];
/** Every engine {@link bootApprovals} opened; call it from `afterEach`. */
export async function closeEngines(): Promise<void> {
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
}

export interface ApprovalsFixture {
  permissions: any[];
  objects: any[];
  seed: (engine: ObjectQL) => Promise<void>;
  /** The set a user with none of their own gets. */
  fallbackPermissionSet: string;
  posture?: 'single' | 'isolated';
  /** Who `own_and_reports` and the unit scopes reach; nobody but the caller when absent. */
  hierarchyResolver?: SharingServiceOptions['hierarchyResolver'];
}

/**
 * A real ObjectQL over SQLite with the real `SecurityPlugin`, and an
 * `approvals` stand-in vouching for `vouched` (object → record id → request
 * ids) for the approver alone, as the service does for a person on the slate.
 */
export async function bootApprovals({ permissions, objects, seed, fallbackPermissionSet, posture = 'single', hierarchyResolver }: ApprovalsFixture) {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.pending-approver-read-admission',
    name: 'Pending approver read admission',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects,
  } as any);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as any);
  engines.push(engine);

  const vouched: Record<string, Map<string, readonly string[]>> = {};
  const approvals = {
    pendingApproverReadGrants: vi.fn(async (object: string, context: any) =>
      String(context?.userId) === 'u_approver' ? (vouched[object] ?? new Map()) : new Map()),
  };
  let security: any;
  let sharing: SharingService | undefined;
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    approvals,
    ...(posture === 'isolated' ? { 'org-scoping': { name: 'com.objectstack.org-scoping' }, tenancy: { posture } } : {}),
    // The real sharing service, which ORs the same vouched ids into its read
    // filter (#26180): the composition a real stack runs.
    get sharing() { return sharing; },
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? permissions.find((p: any) => p.name === name)
          : type === 'position' || type === 'capability' ? undefined
          : engine.getSchema(name)) ?? null,
      list: async (type: string) => (type === 'permission' ? permissions : []),
    },
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    hook: vi.fn(),
    registerService: (name: string, impl: any) => { if (name === 'security') security = impl; },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet });
  await plugin.init(ctx);
  await plugin.start(ctx);
  wireEngineSecuritySource(engine, () => plugin);
  sharing = new SharingService({ engine: engine as any, securityService: () => security, approvals: () => approvals, ...(hierarchyResolver ? { hierarchyResolver } : {}) });
  engine.registerMiddleware(buildSharingMiddleware(sharing, ctx.logger) as any, { object: '*' } as any);
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);
  await seed(engine);
  return { engine, plugin, security, sharing, approvals, vouched };
}

export type Harness = Awaited<ReturnType<typeof bootApprovals>>;

/** What a door answers for `run`: the status, the code of a refusal, the value otherwise. */
export async function outcome<T>(run: () => Promise<T>): Promise<{ status: number; code?: string; value?: T }> {
  try {
    return { status: 200, value: await run() };
  } catch (e) {
    const r = resolveThrownHttpError(e);
    return { status: r.status, code: r.code };
  }
}
