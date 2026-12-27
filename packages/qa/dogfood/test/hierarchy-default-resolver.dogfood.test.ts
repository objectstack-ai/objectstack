// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0057 — whose hierarchy resolver answers on a booted deployment.
//
//  - with nothing beside the platform, its own: it is in the service registry
//    once the kernel is up, and a `unit` depth reads a co-member's record;
//  - a distribution that registers its own in a plugin's `start()` keeps it: the
//    boot does not fail on a second registration, the registry holds the
//    distribution's, and it is the one a read asks.

import { describe, it, expect, afterEach } from 'vitest';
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
afterEach(async () => { await stack?.stop?.(); stack = undefined; });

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

describe('whose hierarchy resolver answers (ADR-0057)', () => {
  it('the platform\'s own, on a deployment that adds none', async () => {
    const { titles } = await whatAnnReads();
    expect(titles).toEqual(['ann note', 'ben note']);
    expect(typeof stack!.kernel.getService<IHierarchyScopeResolver>(SERVICE)?.resolveOwnerIds).toBe('function');
  }, 300_000);

  it('a distribution\'s, registered in its plugin\'s start(): the boot passes, and it alone answers', async () => {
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
      async start(ctx: { registerService(name: string, service: unknown): void }) { ctx.registerService(SERVICE, theirs); },
    };
    const { titles } = await whatAnnReads({ ...(showcaseStack as object), plugins: [...((showcaseStack as any).plugins ?? []), distribution] });
    expect(stack!.kernel.getService(SERVICE)).toBe(theirs);
    expect(asked).toContain('unit');
    expect(titles).toEqual(['ann note', 'cy note']);
  }, 300_000);
});
