// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os verify --rls` behind an organization wall whose membership policy is
 * `invite-only`: a sign-up joins no organization there, so each persona enters
 * by the administrator's `organization/add-member`, and the run then proves
 * record scope inside the organization that owns the probe rows.
 *
 * One real boot, two readings of it: the platform as it is, then the same
 * stack with the by-id write's row scope taken out. The second must fail, or
 * the first says nothing.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The first load is paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/service-automation';

import { warmUpBoot } from './boot-warm-up.testkit.js';
import { bootStack, type VerifyStack } from './harness.js';
import {
  formatRlsReport,
  provisionRlsPositionPersona,
  provisionRlsProbePersona,
  rlsProbeSecurity,
  runRlsProofs,
  type RlsReport,
} from './rls.js';

await warmUpBoot();

const BOOT_TIMEOUT = 120_000;
const NOTE = 'rwm_note';
const POSITION = 'rwm_reader';
const POLICY_ENV = 'OS_AUTH_MEMBERSHIP_POLICY';
const SYS = { context: { isSystem: true } };

const app = {
  manifest: { id: 'com.example.rwm', namespace: 'rwm', version: '0.0.1', type: 'app', name: 'Walled membership fixture' },
  objects: [
    { name: NOTE, label: 'Note', sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title', required: true } } },
  ],
  positions: [{ name: POSITION, label: 'Reader', permissionSets: ['rwm_reader_set'] }],
  permissions: [
    {
      name: 'rwm_reader_set',
      label: 'Reader',
      objects: { [NOTE]: { allowRead: true, allowEdit: true } },
      rowLevelSecurity: [
        { name: 'rwm_own_notes', object: NOTE, operation: 'select', using: 'created_by == current_user.id', enabled: true },
      ],
    },
  ],
};

describe('os verify --rls behind an organization wall with invite-only membership', () => {
  const policyBefore = process.env[POLICY_ENV];
  let stack: VerifyStack;
  let organizationId: string;
  let signUpMemberships: unknown[];
  let personaMemberships: Array<Record<string, unknown>>;
  let sound: RlsReport;
  let broken: RlsReport;

  beforeAll(async () => {
    process.env[POLICY_ENV] = 'invite-only';
    stack = await bootStack(app, { multiTenant: 'posture-only', security: rlsProbeSecurity(app) });
    const ql = await stack.kernel.getServiceAsync<any>('objectql');

    // The stand-in wall bootstraps no organization: the admin makes one.
    const created = await stack.apiAs(await stack.signIn(), 'POST', '/auth/organization/create', { name: 'Rwm', slug: 'rwm' });
    expect(created.status, await created.clone().text()).toBeLessThan(300);
    organizationId = String((await ql.find('sys_organization', { where: { slug: 'rwm' } }, SYS))[0].id);
    const adminToken = await stack.signIn();

    // CONTROL: what a sign-up alone gets here.
    await stack.signUp('rwm-outsider@verify.test');
    const outsider = (await ql.find('sys_user', { where: { email: 'rwm-outsider@verify.test' } }, SYS))[0];
    signUpMemberships = await ql.find('sys_member', { where: { user_id: outsider.id } }, SYS);

    const base = await provisionRlsProbePersona(stack, app);
    const reader = await provisionRlsPositionPersona(stack, POSITION);
    personaMemberships = await ql.find('sys_member', { where: { user_id: { $in: [base.userId, reader.userId] } } }, SYS);

    const prove = () => runRlsProofs(stack, adminToken, base.token, app, {
      probe: { label: base.email, grantedObjects: base.grantedObjects },
      positionPersonas: [{ position: POSITION, token: reader.token, label: reader.email }],
    });
    sound = await prove();

    // The planted hole: an update of the object loses its caller, and every
    // row scope with it.
    const update = ql.update.bind(ql);
    ql.update = (object: string, data: unknown, options: any) =>
      update(object, data, object === NOTE ? { ...options, context: { isSystem: true } } : options);
    broken = await prove();
  }, BOOT_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
    if (policyBefore === undefined) delete process.env[POLICY_ENV];
    else process.env[POLICY_ENV] = policyBefore;
  });

  it('gives each persona one membership, in the admin\'s organization, where a sign-up alone gets none', () => {
    expect(stack.tenancy()).toMatchObject({ posture: 'isolated', degraded: false });
    expect(signUpMemberships).toEqual([]);
    expect(personaMemberships.map((m) => [m.organization_id, m.role])).toEqual([
      [organizationId, 'member'],
      [organizationId, 'member'],
    ]);
  });

  it('runs every persona and finds no hole', () => {
    const text = formatRlsReport(sound);
    expect(sound.positionCoverage.notRun, text).toEqual([]);
    expect(sound.results.map((r) => [r.object, r.status]), text).toEqual([[NOTE, 'rls-consistent']]);
    expect(sound.positionRuns[0].results.map((r) => [r.object, r.status]), text).toEqual([[NOTE, 'rls-consistent']]);
    expect(sound.totals.holes, text).toBe(0);
  });

  it('still reports a by-id write that skips the row scope, for both personas', () => {
    const text = formatRlsReport(broken);
    expect(broken.results.map((r) => r.status), text).toEqual(['rls-hole']);
    expect(broken.positionRuns[0].results.map((r) => r.status), text).toEqual(['rls-hole']);
    expect(broken.totals.holes, text).toBe(2);
  });
});
