// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The platform baseline seam on a real stack: a platform service registers an
 * object, contributes a read-and-create set for it from its `kernel:ready`
 * handler, and the REAL `SecurityPlugin` hands that set to every member — and
 * to no one else.
 *
 *  - the REAL `SecurityPlugin` with the shipped permission sets and an app set
 *    that names nothing of the service's;
 *  - the REAL caller resolution (`resolveAuthzContext`, then
 *    `assembleExecutionContext`), so a member's `everyone` anchor and an
 *    external's lack of it are the resolver's answer;
 *  - the contributor registered AFTER the security plugin, so its set lands
 *    after the anchor's `kernel:ready` derivation and the anchor's definition
 *    names it only through the derivation owed at `kernel:bootstrapped`.
 *
 * What it pins: a member reads and creates the contributed object and nothing
 * more; the explainer names the set as the baseline that grants it; the
 * `everyone` definition names it; an external member and an agent principal
 * gain nothing; a contribution naming another package's object is refused on
 * the real registry; the window is closed once the kernel has bootstrapped;
 * a deployment declaring no member baseline hands the set to no one; and a
 * host's `platformBaselineOverrides` (#33132) keeps the set at read, so a
 * member's create is refused while the read still serves.
 * Each refusal rule on its own: `platform-baseline-sets.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectKernel, resolveAuthzContext, assembleExecutionContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import type { ISecurityService, PlatformBaselineSetContribution } from '@objectstack/spec/contracts';
import { mapDataError } from '@objectstack/types';
import { SecurityPlugin } from './security-plugin.js';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import type { PlatformBaselineOverrides } from './platform-baseline-sets.js';

/** The platform service's package id, and the object it registers. */
/** The members this suite drives, each one the plugin serves. */
type SecurityService = Required<Pick<ISecurityService, 'explain' | 'resolvePermissionSetsForContext' | 'contributePlatformBaselineSet'>>;

const SERVICE = 'com.example.service.notes';
const NOTE = 'pbs_note';
/** An object another package registers. */
const LEDGER = 'pbs_ledger';
const ORG = 'org_pbs';
const ALICE = 'usr_pbs_alice';
const EVE = 'usr_pbs_eve';
const SYS = { isSystem: true, tenantId: ORG } as const;

const SERVICE_SET = {
  name: 'pbs_notes_member',
  label: 'Notes (every member)',
  objects: { [NOTE]: { allowRead: true, allowCreate: true } },
};

/** The app's member set: its own object only. */
const APP_SET = PermissionSetSchema.parse({
  name: 'pbs_app_member',
  objects: { [LEDGER]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
});

type Ctx = Record<string, unknown>;
type Outcome = { joined: boolean } | { refused: string };
/** What the kernel's logger was handed during boot, by level: `[message, meta]` per call. */
type BootLogs = { info: unknown[][]; warn: unknown[][] };

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.pbs.driver',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

// Org-wide readable: this fixture's subject is the baseline sets, not row
// sharing.
const textObject = (name: string) => ({ name, label: name, sharingModel: 'public_read', fields: { name: { type: 'text', label: 'Name' } } });

/** The identity objects and the other package's object. */
function appPlugin(): Plugin {
  return {
    name: 'test.pbs.app',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.pbs.app',
        version: '1.0.0',
        type: 'plugin',
        name: 'Platform baseline app',
        objects: [SysUser, SysMember, SysOrganization, textObject(LEDGER)],
      });
    },
  };
}

/**
 * The platform service: registers its object, and contributes from its
 * `kernel:ready` handler — first a set naming the app's object, which the seam
 * refuses, then its own set.
 */
function servicePlugin(outcomes: Record<string, Outcome>): Plugin {
  return {
    name: SERVICE,
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: SERVICE,
        version: '1.0.0',
        type: 'plugin',
        name: 'Notes service',
        objects: [textObject(NOTE)],
      });
    },
    async start(ctx: PluginContext) {
      ctx.hook('kernel:ready', async () => {
        const security = ctx.getService<SecurityService>('security');
        const attempt = (set: unknown): Outcome => {
          try {
            return { joined: security.contributePlatformBaselineSet(SERVICE, set as PlatformBaselineSetContribution).joined };
          } catch (e) {
            return { refused: (e as Error).message };
          }
        };
        outcomes.others = attempt({ name: 'pbs_ledger_member', objects: { [LEDGER]: { allowRead: true } } });
        outcomes.own = attempt(SERVICE_SET);
      });
    },
  };
}

async function boot(
  fallbackPermissionSet: string | null,
  outcomes: Record<string, Outcome>,
  logs?: BootLogs,
  platformBaselineOverrides?: PlatformBaselineOverrides,
): Promise<ObjectKernel> {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  // Every plugin context logs through the kernel's one logger: the calls are
  // the record, whatever level the logger then prints at.
  const logger = (kernel as unknown as { logger: { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void } }).logger;
  if (logs) {
    vi.spyOn(logger, 'info').mockImplementation((...a: unknown[]) => void logs.info.push(a));
    vi.spyOn(logger, 'warn').mockImplementation((...a: unknown[]) => void logs.warn.push(a));
  }
  await kernel.use(sqliteDriverPlugin());
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(appPlugin());
  await kernel.use(
    new SecurityPlugin({ defaultPermissionSets: [...defaultPermissionSets, APP_SET], fallbackPermissionSet, platformBaselineOverrides }),
  );
  await kernel.use(servicePlugin(outcomes));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  return kernel;
}

/** The wire answer a refused engine call maps to, as the data door sends it. */
async function refusal(run: () => Promise<unknown>, object: string): Promise<{ status: number; code: string } | 'admitted'> {
  try {
    await run();
  } catch (e) {
    const wire = mapDataError(e, object);
    return { status: wire.status, code: String(wire.body.code) };
  }
  return 'admitted';
}

async function seedPeople(ql: ObjectQL): Promise<void> {
  await ql.insert('sys_organization', { id: ORG, name: 'Notes Co', slug: 'notes-co' }, { context: SYS } as never);
  for (const [userId, role] of [[ALICE, 'member'], [EVE, 'external']] as const) {
    await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@notes.test`, email_verified: true }, { context: SYS } as never);
    await ql.insert('sys_member', { user_id: userId, organization_id: ORG, role }, { context: SYS } as never);
  }
  await ql.insert(NOTE, { name: 'seeded note' }, { context: SYS } as never);
}

async function contextOf(ql: ObjectQL, userId: string): Promise<Ctx> {
  const authz = await resolveAuthzContext({
    ql,
    headers: {},
    getSession: async () => ({ user: { id: userId }, session: { id: `ses_${userId}`, userId, activeOrganizationId: ORG } }),
  } as never);
  return assembleExecutionContext({
    authz,
    oauth: undefined,
    localization: undefined,
    requestLocale: undefined,
    accessToken: undefined,
  } as never) as unknown as Ctx;
}

describe('a platform service’s baseline set reaches every member, and no one else', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let security: SecurityService;
  const outcomes: Record<string, Outcome> = {};
  const logs: BootLogs = { info: [], warn: [] };
  const as: Record<string, Ctx> = {};

  beforeAll(async () => {
    kernel = await boot(APP_SET.name, outcomes, logs);
    ql = kernel.getService<ObjectQL>('objectql');
    security = kernel.getService<SecurityService>('security');
    await seedPeople(ql);
    as.alice = await contextOf(ql, ALICE);
    as.eve = await contextOf(ql, EVE);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('the fixture is armed: the service’s own set joined, and the resolver gives a member the everyone anchor and an external none', () => {
    expect(outcomes.own).toEqual({ joined: true });
    expect(as.alice.positions).toEqual(expect.arrayContaining(['org_member', 'everyone']));
    expect(as.eve.positions).toContain('org_external');
    expect(as.eve.positions).not.toContain('everyone');
  });

  it('a member reads and creates the service’s object, and edits and deletes nothing of it', async () => {
    const rows = (await ql.find(NOTE, { context: as.alice } as never)) as Array<Record<string, unknown>>;
    expect(rows.map((r) => r.name)).toContain('seeded note');
    const created = (await ql.insert(NOTE, { name: 'alice wrote this' }, { context: as.alice } as never)) as { id: string };
    expect(created.id).toBeTruthy();
    expect(await refusal(() => ql.update(NOTE, { name: 'renamed' }, { where: { id: created.id }, context: as.alice } as never), NOTE))
      .toMatchObject({ status: 403 });
    expect(await refusal(() => ql.delete(NOTE, { where: { id: created.id }, context: as.alice } as never), NOTE))
      .toMatchObject({ status: 403 });
  });

  it('the explainer names the service’s set as the baseline that grants it', async () => {
    const decision = await security.explain({ object: NOTE, operation: 'create' }, as.alice);
    expect(decision.allowed).toBe(true);
    expect(decision.principal.permissionSets).toContain(SERVICE_SET.name);
    const contributors = decision.layers.flatMap((l: any) => l.contributors ?? []);
    expect(contributors).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'permission_set', name: SERVICE_SET.name, via: 'additive baseline (ADR-0090 D5)' })]),
    );
  });

  it('the everyone anchor’s definition names it, though it landed after the kernel:ready derivation', () => {
    const everyone = (ql as any).registry.getItem('position', 'everyone');
    expect(everyone?.permissionSets).toEqual([APP_SET.name, 'member_default', SERVICE_SET.name]);
  });

  it('the set is held in the catalog by the service’s own package', () => {
    const item = (ql as any).registry.getItem('permission', SERVICE_SET.name);
    expect(item?._packageId).toBe(SERVICE);
  });

  it('an external member gains nothing: the read and the create are both refused', async () => {
    expect(await refusal(() => ql.find(NOTE, { context: as.eve } as never), NOTE)).toMatchObject({ status: 403 });
    expect(await refusal(() => ql.insert(NOTE, { name: 'eve' }, { context: as.eve } as never), NOTE)).toMatchObject({ status: 403 });
    const decision = await security.explain({ object: NOTE, operation: 'read' }, as.eve);
    expect(decision.allowed).toBe(false);
    expect(decision.principal.permissionSets).not.toContain(SERVICE_SET.name);
  });

  it('an agent principal gains nothing: it resolves no human baseline', async () => {
    const agent = { userId: ALICE, tenantId: ORG, positions: [], permissions: [], principalKind: 'agent' as const };
    const sets = await security.resolvePermissionSetsForContext(agent);
    expect(sets.map((s: { name: string }) => s.name)).not.toContain(SERVICE_SET.name);
    expect(await refusal(() => ql.find(NOTE, { context: agent } as never), NOTE)).toMatchObject({ status: 403 });
  });

  it('a set naming another package’s object is refused on the real registry, and grants nothing', async () => {
    expect(outcomes.others).toEqual({ refused: expect.stringContaining(`'${LEDGER}' is registered by 'test.pbs.app', not by '${SERVICE}'`) });
    expect((ql as any).registry.getItem('permission', 'pbs_ledger_member')).toBeUndefined();
  });

  it('every admission is logged: the set, its contributor, what it grants and that it joined the baseline', () => {
    const admitted = logs.info.filter(([m]) => String(m).startsWith(`[security] platform baseline set '${SERVICE_SET.name}'`));
    expect(admitted).toEqual([
      [
        `[security] platform baseline set '${SERVICE_SET.name}' from '${SERVICE}': ${NOTE} (read, create) — ` +
          'joined the member baseline every signed-in member holds through the everyone anchor.',
        { contributor: SERVICE, set: SERVICE_SET.name, joined: true },
      ],
    ]);
  });

  it('every refusal is logged at warn, naming the contributor and the reason', () => {
    const refused = logs.warn.filter(([m]) => String(m).includes(`platform baseline set from '${SERVICE}' refused`));
    expect(refused).toHaveLength(1);
    expect(refused[0][0]).toContain(`'${LEDGER}' is registered by 'test.pbs.app', not by '${SERVICE}'`);
    expect(refused[0][1]).toEqual({ contributor: SERVICE });
  });

  it('the boot window is closed once the kernel has bootstrapped', () => {
    expect(() => security.contributePlatformBaselineSet(SERVICE, SERVICE_SET)).toThrow(/boot window is closed/);
  });
});

describe('a deployment that declares no member baseline (fallbackPermissionSet: null)', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  const outcomes: Record<string, Outcome> = {};
  const logs: BootLogs = { info: [], warn: [] };

  beforeAll(async () => {
    kernel = await boot(null, outcomes, logs);
    ql = kernel.getService<ObjectQL>('objectql');
    await seedPeople(ql);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('hands the set to no one: it is admitted, joins nothing, and a member is refused', async () => {
    expect(outcomes.own).toEqual({ joined: false });
    const alice = await contextOf(ql, ALICE);
    expect(await refusal(() => ql.find(NOTE, { context: alice } as never), NOTE)).toMatchObject({ status: 403 });
    expect(kernel.getService<string[]>('security.baselinePermissionSets')).toEqual([]);
  });

  it('and the admission is logged as reaching no one', () => {
    const admitted = logs.info.filter(([m]) => String(m).startsWith(`[security] platform baseline set '${SERVICE_SET.name}'`));
    expect(admitted).toHaveLength(1);
    expect(admitted[0][0]).toContain('registered, and handed to no one: this deployment declares no member baseline');
    expect(admitted[0][1]).toEqual({ contributor: SERVICE, set: SERVICE_SET.name, joined: false });
  });
});

describe('#33132 — a host keeps a contributed set at read through platformBaselineOverrides', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let security: SecurityService;
  const outcomes: Record<string, Outcome> = {};
  const logs: BootLogs = { info: [], warn: [] };
  let alice: Ctx;

  beforeAll(async () => {
    kernel = await boot(APP_SET.name, outcomes, logs, {
      [SERVICE_SET.name]: { [NOTE]: 'read' },
      // Names a set no service contributes: it withholds nothing and is said.
      pbs_renamed_member: { [NOTE]: 'decline' },
    });
    ql = kernel.getService<ObjectQL>('objectql');
    security = kernel.getService<SecurityService>('security');
    await seedPeople(ql);
    alice = await contextOf(ql, ALICE);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('the set still joins the baseline, and a member still reads the object', async () => {
    expect(outcomes.own).toEqual({ joined: true });
    const rows = (await ql.find(NOTE, { context: alice } as never)) as Array<Record<string, unknown>>;
    expect(rows.map((r) => r.name)).toContain('seeded note');
  });

  it('a member\'s create is refused 403, and the explainer says the create is not allowed', async () => {
    expect(await refusal(() => ql.insert(NOTE, { name: 'alice wrote this' }, { context: alice } as never), NOTE))
      .toMatchObject({ status: 403 });
    const decision = await security.explain({ object: NOTE, operation: 'create' }, alice);
    expect(decision.allowed).toBe(false);
  });

  it('the catalog holds the narrowed body: read on, create off', () => {
    const item = (ql as any).registry.getItem('permission', SERVICE_SET.name);
    expect(item?.objects?.[NOTE]).toMatchObject({ allowRead: true, allowCreate: false });
  });

  it('the admission line says what the host narrowed', () => {
    const admitted = logs.info.filter(([m]) => String(m).startsWith(`[security] platform baseline set '${SERVICE_SET.name}'`));
    expect(admitted).toHaveLength(1);
    expect(admitted[0][0]).toBe(
      `[security] platform baseline set '${SERVICE_SET.name}' from '${SERVICE}': ${NOTE} (read) — ` +
        'joined the member baseline every signed-in member holds through the everyone anchor.' +
        ` The host's platformBaselineOverrides narrowed it: ${NOTE}: kept at read.`,
    );
    expect(admitted[0][1]).toEqual({ contributor: SERVICE, set: SERVICE_SET.name, joined: true, overridden: [`${NOTE}: kept at read`] });
  });

  it('an override no contribution matched is warned once the kernel has bootstrapped', () => {
    const unmatched = logs.warn.filter(([m]) => String(m).includes('[security] platformBaselineOverrides names'));
    expect(unmatched).toHaveLength(1);
    expect(unmatched[0][0]).toContain(`'pbs_renamed_member.${NOTE}'`);
    expect(unmatched[0][0]).toContain('withheld nothing');
    expect(unmatched[0][1]).toEqual({ override: `pbs_renamed_member.${NOTE}` });
  });
});
