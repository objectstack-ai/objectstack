// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A check judges the row that is written. An import write is judged on the
// same row the driver stores and on the same row a plain create is judged on.
// Measured at the real HTTP data door of the showcase on two gated write
// tables, synchronously and through the async import job.
//
// Part A, behind a real organization wall with an active member:
//   - a gated write whose gated value is carried out of band (not one of the
//     row's own columns) is refused on the row that would be written, not
//     approved on a value the stored row drops; nothing lands;
//   - the async import job answers the same and stores nothing;
//   - where no check precedes the field-shape judge, that judge names the
//     out-of-band entry as an unknown field, exactly as a plain create does;
//   - controls: an honest import of the same intent, every value a real own
//     column, lands when in scope and is refused by the check's own verdict
//     when out of scope;
//   - a second gated table answers the same and nothing lands.
//
// Part B: a second write path. A write whose gated values are carried out of
// band is refused on the row that would be written; nothing lands. Control: the
// same values as real own columns land a complete, audited write.
//
// The engine and import-door seams are pinned as units in
// `packages/objectql/src/write-payload-own-keys.test.ts` and
// `packages/core/src/utils/import-own-columns.test.ts`.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair } from './customization-pair.js';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { PermissionSetSchema } from '@objectstack/spec/security';

const SYS = { isSystem: true } as const;
const DAY = 24 * 60 * 60 * 1000;

interface Answer { status: number; body: any }
const rowResult = (a: Answer): any => a.body?.results?.[0];
const named = (r: any): { code: unknown; field: unknown } => ({ code: r?.code, field: r?.field });

// ─────────────────────────────────────────────────────────────────────────────
// Part A — a gated write table behind the wall.
// ─────────────────────────────────────────────────────────────────────────────
describe('an import onto a gated write table is judged on the row it writes, behind the organization wall', () => {
  let stack: VerifyStack;
  let ql: any;
  let orgId = '';
  let ownerId = '';
  let delegateId = '';
  let scopeUnit = '';
  let outsideUnit = '';
  const tok: Record<'owner' | 'delegate', string> = { owner: '', delegate: '' };
  const DELEGATE_SET = 'showcase_field_ops_delegate';

  const call = async (token: string, method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.api(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    let parsed: any; try { parsed = await res.json(); } catch { parsed = undefined; }
    return { status: res.status, body: parsed };
  };
  const inOrg = (o: string) => ({ context: { ...SYS, tenantId: o } });
  const userId = async (email: string): Promise<string> =>
    String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id ?? '');
  const unit = async (o: string, name: string, code: string): Promise<string> => {
    const made = await ql.insert('sys_business_unit', { name, code, organization_id: o }, inOrg(o));
    return String(made?.id ?? made?.record?.id);
  };
  const positionsOf = async (user: string): Promise<any[]> =>
    (await ql.find('sys_user_position', { where: { user_id: user }, context: SYS })) ?? [];
  const grantsOf = async (user: string): Promise<any[]> =>
    (await ql.find('sys_user_permission_set', { where: { user_id: user }, context: SYS })) ?? [];

  // Drive the async job to a terminal state, OR return the submit refusal: a
  // write a check refuses on the written row is refused at the submit door
  // before any job is enqueued.
  const runJob = async (token: string, object: string, rows: unknown[]): Promise<Answer> => {
    const created = await call(token, 'POST', `/data/${object}/import/jobs`, { format: 'json', rows });
    if (![200, 201].includes(created.status)) return created;
    const jobId = created.body.jobId;
    let prog: Answer; let tries = 0;
    do {
      await new Promise((r) => setTimeout(r, 200));
      prog = await call(token, 'GET', `/data/import/jobs/${jobId}`);
      tries++;
    } while (['pending', 'running'].includes(prog.body?.status) && tries < 60);
    return call(token, 'GET', `/data/import/jobs/${jobId}/results`);
  };

  // A write whose gated value is carried out of band (not one of the row's own
  // columns). The value is one a check that read it would admit — while the
  // stored row does not carry it.
  const anchorOutOfBand = (user: string, anchor: string) =>
    JSON.parse(`{"user_id":"${user}","position":"showcase_contributor","__proto__":{"business_unit_id":"${anchor}"}}`);

  beforeAll(async () => {
    stack = await bootShowcase({ multiTenant: 'posture-only' });
    ql = await stack.kernel.getServiceAsync('objectql');

    tok.owner = await stack.signUp('icj-owner@verify.test');
    const created = await stack.apiAs(tok.owner, 'POST', '/auth/organization/create', { name: 'Judge Written Row', slug: 'icj-a' });
    orgId = String(((await created.json()) as any).id);
    await stack.apiAs(tok.owner, 'POST', '/auth/organization/set-active', { organizationId: orgId });
    ownerId = await userId('icj-owner@verify.test');

    tok.delegate = await stack.signUp('icj-delegate@verify.test');
    delegateId = await userId('icj-delegate@verify.test');
    await ql.insert('sys_member', { user_id: delegateId, organization_id: orgId, role: 'member' }, inOrg(orgId));
    const active = await stack.apiAs(tok.delegate, 'POST', '/auth/organization/set-active', { organizationId: orgId });
    expect(active.status, `delegate set-active: ${await active.clone().text()}`).toBe(200);
    await ql.insert('sys_user_permission_set', { user_id: delegateId, permission_set: DELEGATE_SET, organization_id: orgId }, inOrg(orgId));

    scopeUnit = await unit(orgId, 'Field Operations', 'ICJ-FOPS');
    outsideUnit = await unit(orgId, 'Judge Written Outside', 'ICJ-OUT');
    // The owner sits inside the delegate's subtree, so an honest in-scope write
    // of the owner is admitted — the control's honest "yes".
    await ql.insert('sys_business_unit_member', { business_unit_id: scopeUnit, user_id: ownerId, organization_id: orgId }, inOrg(orgId));
  }, 300_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('guard the guard: a real isolated wall, a non-admin active member holding the extra permission set', async () => {
    const tenancy = await stack.kernel.getServiceAsync<{ posture: string; isolationActive: boolean; degraded: boolean }>('tenancy');
    expect([tenancy.posture, tenancy.isolationActive, tenancy.degraded]).toEqual(['isolated', true, false]);
    const session = (await (await stack.apiAs(tok.delegate, 'GET', '/auth/get-session')).json()) as any;
    expect(session.user?.isPlatformAdmin).not.toBe(true);
    expect(session.session?.activeOrganizationId).toBe(orgId);
    const held = await grantsOf(delegateId);
    expect(held.some((g) => g.permission_set === DELEGATE_SET && g.organization_id === orgId)).toBe(true);
  });

  it('a gated write whose gated value is not an own column is refused on the row that would be written, and nothing lands', async () => {
    const before = await positionsOf(ownerId);

    const plain = await call(tok.delegate, 'POST', '/data/sys_user_position', anchorOutOfBand(ownerId, scopeUnit));
    expect(plain.status, `plain create refused on the written row: ${JSON.stringify(plain.body)}`).toBe(403);
    expect(String((plain.body as any)?.error)).toContain('anchor');

    const imp = await call(tok.delegate, 'POST', '/data/sys_user_position/import', { format: 'json', rows: [anchorOutOfBand(ownerId, scopeUnit)] });
    const row = rowResult(imp);
    expect(row?.ok, `import refuses the out-of-band value: ${JSON.stringify(imp.body)}`).toBe(false);
    expect(named(row), 'the import refuses with the SAME verdict as a plain create').toEqual(named(plain.body));

    const after = await positionsOf(ownerId);
    expect(after.length, 'no row landed from the import').toBe(before.length);
    expect(after.some((r) => r.position === 'showcase_contributor' && !r.business_unit_id), 'no row with a missing gated value landed').toBe(false);
  });

  it('the async import job answers the same and stores nothing', async () => {
    const before = await positionsOf(ownerId);
    const res = await runJob(tok.delegate, 'sys_user_position', [anchorOutOfBand(ownerId, scopeUnit)]);
    // Either the submit door refuses the write (no job enqueued), or
    // the job runs and creates nothing — never a landed row with a missing value.
    const createdNothing = res.status >= 400 || res.body?.created === 0;
    expect(createdNothing, `the job stores nothing: ${res.status} ${JSON.stringify(res.body)}`).toBe(true);
    const after = await positionsOf(ownerId);
    expect(after.length, 'no row landed from the job').toBe(before.length);
    expect(after.some((r) => r.position === 'showcase_contributor' && !r.business_unit_id), 'no row with a missing gated value landed from the job').toBe(false);
  });

  it('where no check precedes the field-shape judge, it names the out-of-band entry as an unknown field, exactly as a plain create does, and nothing lands', async () => {
    const before = await positionsOf(ownerId);
    const plain = await call(tok.owner, 'POST', '/data/sys_user_position', anchorOutOfBand(ownerId, outsideUnit));
    expect(plain.status, `plain create names the field: ${JSON.stringify(plain.body)}`).toBe(400);
    expect(named(plain.body)).toEqual({ code: 'INVALID_FIELD', field: '__proto__' });

    const imp = await call(tok.owner, 'POST', '/data/sys_user_position/import', { format: 'json', rows: [anchorOutOfBand(ownerId, outsideUnit)] });
    const row = rowResult(imp);
    expect(row?.ok, `import names the field: ${JSON.stringify(imp.body)}`).toBe(false);
    expect(named(row)).toEqual(named(plain.body));
    expect(String(row?.error), 'the row result names the unknown field, not silence').toContain("Unknown field '__proto__'");

    const after = await positionsOf(ownerId);
    expect(after.length, 'nothing landed').toBe(before.length);
  });

  it('a second gated table: a write whose gated value is not an own column is refused on the written row, and nothing lands', async () => {
    const grantOutOfBand = () =>
      JSON.parse(`{"user_id":"${delegateId}","permission_set":"showcase_contributor","__proto__":{"organization_id":"${orgId}"}}`);
    const before = await grantsOf(delegateId);

    const plain = await call(tok.delegate, 'POST', '/data/sys_user_permission_set', grantOutOfBand());
    expect(plain.status, `plain create refused: ${JSON.stringify(plain.body)}`).toBeGreaterThanOrEqual(400);

    const imp = await call(tok.delegate, 'POST', '/data/sys_user_permission_set/import', { format: 'json', rows: [grantOutOfBand()] });
    const row = rowResult(imp);
    expect(row?.ok, `import refuses the grant: ${JSON.stringify(imp.body)}`).toBe(false);
    expect(named(row)).toEqual(named(plain.body));

    const after = await grantsOf(delegateId);
    expect(after.length, 'no row landed').toBe(before.length);
    expect(after.some((g) => g.permission_set === 'showcase_contributor')).toBe(false);
  });

  it('control: an honest import, every value a real own column, lands in scope and is refused out of scope', async () => {
    const inScope = await call(tok.delegate, 'POST', '/data/sys_user_position/import',
      { format: 'json', rows: [{ user_id: ownerId, position: 'showcase_contributor', business_unit_id: scopeUnit }] });
    expect(inScope.body?.created, `honest in-scope import lands: ${JSON.stringify(inScope.body)}`).toBe(1);
    const landed = await positionsOf(ownerId);
    expect(landed.some((r) => r.business_unit_id === scopeUnit), 'the honest row carries its own anchor').toBe(true);

    const outOfScope = await call(tok.delegate, 'POST', '/data/sys_user_position/import',
      { format: 'json', rows: [{ user_id: delegateId, position: 'showcase_contributor', business_unit_id: outsideUnit }] });
    expect(rowResult(outOfScope)?.ok, `the check refuses the honest out-of-scope row: ${JSON.stringify(outOfScope.body)}`).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Part B — a second gated write path.
// A holder whose write only a per-row check can approve.
// ─────────────────────────────────────────────────────────────────────────────
const delegMember = PermissionSetSchema.parse({
  name: 'icj_deleg_member',
  label: 'ICJ Delegation Member',
  objects: { sys_user_position: { allowRead: true, allowCreate: true } },
});

describe('a second gated write path, by import, is judged on the row it writes', () => {
  let stack: VerifyStack;
  let ql: any;
  let delegatorToken = '';
  let delegatorId = '';
  let delegateId = '';
  let orgId = '';
  const validUntil = new Date(Date.now() + 10 * DAY).toISOString();

  const call = async (token: string, method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.api(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    let parsed: any; try { parsed = await res.json(); } catch { parsed = undefined; }
    return { status: res.status, body: parsed };
  };
  const idOf = async (email: string): Promise<string> =>
    String((await ql.findOne('sys_user', { where: { email }, context: { isSystem: true } }))?.id ?? '');
  const heldByDelegate = async (): Promise<any[]> =>
    (await ql.find('sys_user_position', { where: { user_id: delegateId, position: 'icj_approver' }, context: { isSystem: true } })) ?? [];

  // A write whose gated values are carried out of band: values a check that
  // read them would admit, while the stored row carries none of them.
  const termsOutOfBand = () =>
    JSON.parse(`{"user_id":"${delegateId}","position":"icj_approver","__proto__":{"delegated_from":"${delegatorId}","valid_until":"${validUntil}","reason":"out of band"}}`);

  beforeAll(async () => {
    stack = await bootShowcase({
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, delegMember],
        fallbackPermissionSet: 'icj_deleg_member',
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    const adminToken = await stack.signIn();
    const pkg = await ensurePair(stack, adminToken, 'com.example.showcase');
    delegatorToken = await stack.signUp('icj-boss@verify.test');
    await stack.signUp('icj-standin@verify.test');
    delegatorId = await idOf('icj-boss@verify.test');
    delegateId = await idOf('icj-standin@verify.test');
    const org = await ql.findOne('sys_organization', { where: { slug: 'default' }, context: { isSystem: true } });
    orgId = String(org.id);
    const saved = await stack.apiAs(adminToken, 'PUT', `/meta/position/icj_approver?package=${pkg}`, { name: 'icj_approver', label: 'ICJ Approver', delegatable: true });
    expect(saved.status, await saved.clone().text().catch(() => '')).toBe(200);
    // The delegator directly holds the delegatable position.
    await ql.insert('sys_user_position', { id: 'icj_hold', user_id: delegatorId, position: 'icj_approver', organization_id: orgId }, { context: { isSystem: true } });
  }, 120_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('a write whose gated values are not own columns is refused on the row that would be written, and nothing lands', async () => {
    const before = await heldByDelegate();

    const plain = await call(delegatorToken, 'POST', '/data/sys_user_position', termsOutOfBand());
    expect(plain.status, `plain create refused on the written row: ${JSON.stringify(plain.body)}`).toBeGreaterThanOrEqual(400);

    const imp = await call(delegatorToken, 'POST', '/data/sys_user_position/import', { format: 'json', rows: [termsOutOfBand()] });
    const row = rowResult(imp);
    expect(row?.ok, `import refuses the out-of-band terms: ${JSON.stringify(imp.body)}`).toBe(false);
    expect(named(row), 'the import refuses with the SAME verdict as a plain create').toEqual(named(plain.body));

    const after = await heldByDelegate();
    expect(after.length, 'no row landed from the import').toBe(before.length);
    expect(after.some((r) => !r.delegated_from || !r.valid_until), 'no row with missing gated values landed').toBe(false);
  });

  it('control: the same values as real own columns land a complete, audited write', async () => {
    const r = await call(delegatorToken, 'POST', '/data/sys_user_position/import', {
      format: 'json',
      rows: [{ user_id: delegateId, position: 'icj_approver', delegated_from: delegatorId, valid_until: validUntil, reason: 'covering approvals' }],
    });
    expect(r.body?.created, `honest delegation import lands: ${JSON.stringify(r.body)}`).toBe(1);
    const held = await heldByDelegate();
    const landed = held.find((x) => x.delegated_from === delegatorId);
    expect(landed, 'the audited write landed').toBeTruthy();
    expect(landed.valid_until, 'the time box is stored').toBeTruthy();
    expect(landed.granted_by, 'the writer is stamped').toBe(delegatorId);
  });
});
