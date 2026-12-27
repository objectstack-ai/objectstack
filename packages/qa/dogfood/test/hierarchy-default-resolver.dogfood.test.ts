// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0057 — whose hierarchy resolver answers on a booted deployment.
//
//  - with nothing beside the platform, its own: it is in the service registry
//    once the kernel is up, and a `unit` depth reads a co-member's record;
//  - a distribution that registers its own in a plugin's `start()` keeps it: the
//    boot does not fail on a second registration, the registry holds the
//    distribution's, and it is the one a read asks;
//  - the same for one that registers a factory;
//  - with `OS_SECURITY_STRICT_TENANT_GATE=1`, a unit depth on a private object
//    of an outside database without `organization_id` refuses the boot.

import { describe, it, expect, afterEach, vi } from 'vitest';
import showcaseStack from '@objectstack/example-showcase';
import type { HierarchyScopeContext, IHierarchyScopeResolver } from '@objectstack/spec/contracts';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const NOTE = '/data/showcase_private_note';
const SERVICE = 'hierarchy-scope-resolver';
const SYS = { context: { isSystem: true } };

const UNIT_READER = PermissionSetSchema.parse({
  name: 'default_resolver_unit_reader', label: 'Unit reader', isDefault: true,
  objects: { showcase_private_note: { allowRead: true, allowCreate: true, readScope: 'unit' } },
});

let stack: VerifyStack | undefined;
afterEach(async () => { vi.unstubAllEnvs(); await stack?.stop?.(); stack = undefined; });

/** Ann and Ben in one unit, Cy in another; each owns one note. Answers what Ann reads. */
async function whatAnnReads(config: unknown = showcaseStack): Promise<{ titles: string[]; ids: Record<string, string> }> {
  stack = await bootShowcase({
    security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, UNIT_READER] }),
  }, config);
  await stack.signIn();
  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const org = await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId();
  if (!org) throw new Error('fixture: the showcase boot has no Default Organization to own the business units');
  await ql.insert('sys_business_unit', { id: 'dr_one', name: 'One', kind: 'department', organization_id: org, active: true }, SYS);
  await ql.insert('sys_business_unit', { id: 'dr_two', name: 'Two', kind: 'department', organization_id: org, active: true }, SYS);
  const ids: Record<string, string> = {};
  let ann = '';
  for (const [who, unit] of [['ann', 'dr_one'], ['ben', 'dr_one'], ['cy', 'dr_two']] as const) {
    const token = await stack.signUp(`dr-${who}@verify.test`);
    if (who === 'ann') ann = token;
    ids[who] = String((await ql.findOne('sys_user', { where: { email: `dr-${who}@verify.test` }, ...SYS }))?.id);
    await ql.insert('sys_business_unit_member', { id: `dr_m_${who}`, business_unit_id: unit, user_id: ids[who] }, SYS);
    const created = await stack.apiAs(token, 'POST', NOTE, { title: `${who} note` });
    expect(created.status, `${who} creates a note`).toBeLessThan(300);
  }
  // Cy's id is known only now; a distribution's stand-in reads it from here.
  known.cy = ids.cy!;
  const res = await stack.apiAs(ann, 'GET', NOTE);
  expect(res.status).toBe(200);
  const body: any = await res.json();
  return { titles: (body.records ?? body.data ?? []).map((row: any) => row.title).filter((title: string) => / note$/.test(title)).sort(), ids };
}

const known: { cy?: string } = {};

interface Registrar {
  registerService(name: string, service: unknown): void;
  registerServiceFactory(name: string, factory: () => Promise<unknown>): void;
}

describe('whose hierarchy resolver answers (ADR-0057)', () => {
  it('the platform\'s own, on a deployment that adds none', async () => {
    const { titles } = await whatAnnReads();
    expect(titles).toEqual(['ann note', 'ben note']);
    expect(typeof stack!.kernel.getService<IHierarchyScopeResolver>(SERVICE)?.resolveOwnerIds).toBe('function');
  }, 300_000);

  it.each([
    ['registered in its plugin\'s start()', (ctx: Registrar, theirs: IHierarchyScopeResolver) => ctx.registerService(SERVICE, theirs)],
    ['registered as a factory', (ctx: Registrar, theirs: IHierarchyScopeResolver) => ctx.registerServiceFactory(SERVICE, async () => theirs)],
  ])('a distribution\'s, %s: the boot passes, and it alone answers', async (_how, register) => {
    const asked: string[] = [];
    const theirs: IHierarchyScopeResolver = {
      // Not what the platform's own answers: the person in the OTHER unit.
      async resolveOwnerIds(ctx: HierarchyScopeContext, scope) {
        asked.push(scope);
        return known.cy ? [ctx.userId, known.cy] : [ctx.userId];
      },
    };
    const distribution = {
      name: 'com.example.distribution-resolver', version: '1.0.0', type: 'standard' as const,
      async init() {},
      async start(ctx: Registrar) { register(ctx, theirs); },
    };
    const { titles } = await whatAnnReads({ ...(showcaseStack as object), plugins: [...((showcaseStack as any).plugins ?? []), distribution] });
    expect(stack!.kernel.getService(SERVICE)).toBe(theirs);
    expect(asked).toContain('unit');
    expect(titles).toEqual(['ann note', 'cy note']);
  }, 300_000);
});

describe('a unit depth on a private object without organization_id (OS_SECURITY_STRICT_TENANT_GATE=1)', () => {
  const OUTSIDE = 'gate_outside_customer';
  /** The showcase, with a plugin that registers one more object of its outside database. */
  const withObject = (sharingModel: string) => {
    const plugin = {
      name: 'com.example.outside-object', version: '1.0.0', type: 'standard' as const,
      async init() {},
      async start(ctx: { getService(name: string): any }) {
        ctx.getService('objectql').registry.registerObject({
          name: OUTSIDE, label: 'Outside customer', sharingModel, datasource: 'showcase_external',
          external: { remoteName: 'customers' }, tenancy: { enabled: false }, fields: { name: { type: 'text', label: 'Name' } },
        });
      },
    };
    return { ...(showcaseStack as object), plugins: [...((showcaseStack as any).plugins ?? []), plugin] };
  };
  const reader = PermissionSetSchema.parse({
    name: 'gate_outside_reader', label: 'Outside reader', isDefault: true, objects: { [OUTSIDE]: { allowRead: true, readScope: 'unit' } },
  });
  const boot = (sharingModel: string) => bootShowcase(
    { security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, reader] }) }, withObject(sharingModel),
  );

  it('the server does not start, and the error names the set and the object', async () => {
    vi.stubEnv('OS_SECURITY_STRICT_TENANT_GATE', '1');
    await expect((async () => { stack = await boot('private'); })()).rejects
      .toThrow(`permission set "gate_outside_reader" grants readScope 'unit' on private object "${OUTSIDE}"`);
  }, 300_000);

  it('CONTROL: the same boot with the object open to everyone starts', async () => {
    vi.stubEnv('OS_SECURITY_STRICT_TENANT_GATE', '1');
    stack = await boot('public_read');
    expect(typeof stack.kernel.getService<IHierarchyScopeResolver>(SERVICE)?.resolveOwnerIds).toBe('function');
  }, 300_000);
});
