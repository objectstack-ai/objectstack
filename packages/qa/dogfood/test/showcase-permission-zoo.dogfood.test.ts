// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0090 permission-model zoo — runtime guard for the showcase's security
// metadata, in the spirit of `showcase_field_zoo` (#2005) and the semantic
// zoo: the showcase declares the FULL authoring surface (positions,
// CRUD/FLS/RLS sets, org-depth, VAMA, system permissions, everyone/guest
// capability, adminScope, a seeded sys_business_unit tree, BU-subtree
// sharing), and this test proves the SERVED runtime enforces it — not just
// stores it. Each block names the ADR-0090 decision it guards.
//
// @proof: showcase-permission-zoo

import { describe, it, expect, beforeAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { getSharedShowcase } from './shared-showcase.js';
import { catalogPermissionSet } from './catalog-permission-set.js';

const SYS = { isSystem: true } as const;

describe('showcase: ADR-0090 permission-model zoo', () => {
  let stack: VerifyStack;
  let ql: any;
  let adminTok: string;
  let ownerTok: string, plainTok: string, auditorTok: string, delegateTok: string;
  let ownerId: string, plainId: string, auditorId: string, delegateId: string, targetId: string;
  let noteId: string;

  const uid = async (email: string) =>
    (await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id;

  beforeAll(async () => {
    stack = await getSharedShowcase();
    adminTok = await stack.signIn();
    ownerTok = await stack.signUp('zoo-owner@verify.test');
    plainTok = await stack.signUp('zoo-plain@verify.test');
    auditorTok = await stack.signUp('zoo-auditor@verify.test');
    delegateTok = await stack.signUp('zoo-delegate@verify.test');
    await stack.signUp('zoo-target@verify.test');

    ql = await stack.kernel.getServiceAsync('objectql');
    ownerId = await uid('zoo-owner@verify.test');
    plainId = await uid('zoo-plain@verify.test');
    auditorId = await uid('zoo-auditor@verify.test');
    delegateId = await uid('zoo-delegate@verify.test');
    targetId = await uid('zoo-target@verify.test');

    // Grant the zoo sets directly (system plumbing — the delegated-admin and
    // anchor gates are exercised through REAL authed requests below).
    const grant = async (userId: string, setName: string) => {
      const ps = await catalogPermissionSet(ql, setName);
      expect(ps, `permission set ${setName} served by the security catalog`).toBeTruthy();
      await ql.insert(
        'sys_user_permission_set',
        { user_id: userId, permission_set: ps.name },
        { context: SYS },
      );
    };
    await grant(auditorId, 'showcase_auditor');
    await grant(delegateId, 'showcase_field_ops_delegate');

    // Membership: the assignment target sits INSIDE the delegate's subtree
    // (West Coast ⊂ Field Operations); the delegate too.
    await ql.insert('sys_business_unit_member', { business_unit_id: 'bu_west_coast', user_id: targetId }, { context: SYS });
    await ql.insert('sys_business_unit_member', { business_unit_id: 'bu_field_ops', user_id: delegateId }, { context: SYS });

    // A private record owned by zoo-owner — the probe for OWD/VAMA.
    const created = await stack.apiAs(ownerTok, 'POST', '/data/showcase_private_note', {
      title: 'Zoo probe note',
    });
    expect(created.status, 'owner creates a private note').toBeLessThan(300);
    const body: any = await created.json();
    noteId = body?.id ?? body?.record?.id;
    if (!noteId) {
      noteId = (await ql.findOne('showcase_private_note', { where: { title: 'Zoo probe note' }, context: SYS }))?.id;
    }
    expect(noteId, 'probe note id resolved').toBeTruthy();
  }, 120_000);

  // ── The app seed can plant the platform org tree ─────────────────────────
  it('seeds the sys_business_unit tree with explicit ids and parent links', async () => {
    const units = await ql.find('sys_business_unit', { where: {}, context: SYS });
    const byId = new Map((units ?? []).map((u: any) => [u.id, u]));
    expect(byId.get('bu_acme'), 'root unit seeded').toBeTruthy();
    expect((byId.get('bu_field_ops') as any)?.parent_business_unit_id).toBe('bu_acme');
    expect((byId.get('bu_west_coast') as any)?.parent_business_unit_id).toBe('bu_field_ops');
    expect((byId.get('bu_hq_finance') as any)?.parent_business_unit_id).toBe('bu_acme');
  });

  // ── ADR-0090 D12: adminScope lands on the stored set ─────────────────────
  it('serves the delegated-admin scope on the catalog definition (adminScope)', async () => {
    // [C3 stage 6b-2] No row is written for a declared set; the catalog
    // definition is what the delegated-admin gate reads.
    const def: any = await catalogPermissionSet(ql, 'showcase_field_ops_delegate');
    expect(def, 'delegate set served by the security catalog').toBeTruthy();
    const scope = def.adminScope ?? null;
    expect(scope?.businessUnit).toBe('Field Operations');
    expect(scope?.manageAssignments).toBe(true);
    // [#23488] The retired binding/authoring rights are absent from the
    // served definition — the showcase no longer writes them and nothing
    // materializes a default for a tombstone.
    expect(scope).not.toHaveProperty('manageBindings');
    expect(scope).not.toHaveProperty('authorEnvironmentSets');
    expect(scope?.assignablePermissionSets).toContain('showcase_contributor');
  });

  // ── OWD private baseline vs VAMA bypass ───────────────────────────────────
  it('a plain member cannot read someone else’s private note (OWD private, D1)', async () => {
    const r = await stack.apiAs(plainTok, 'GET', `/data/showcase_private_note/${noteId}`);
    expect(r.status, 'private baseline hides the row').not.toBe(200);
  });

  it('an auditor reads it via viewAllRecords (VAMA bypass)', async () => {
    const r = await stack.apiAs(auditorTok, 'GET', `/data/showcase_private_note/${noteId}`);
    expect(r.status, 'view-all bypasses the private baseline').toBe(200);
  });

  it('the auditor still cannot WRITE it (read-only compliance set)', async () => {
    const r = await stack.apiAs(auditorTok, 'PATCH', `/data/showcase_private_note/${noteId}`, {
      title: 'defaced',
    });
    expect(r.status, 'no write bit anywhere on the auditor set').not.toBe(200);
  });

  // ── ADR-0090 D6: the explain engine attributes the VAMA grant ────────────
  it('explain() reports the vama_bypass layer with the auditor set as contributor', async () => {
    const security: any = stack.kernel.getService('security');
    expect(security?.explain, 'security service exposes explain()').toBeTruthy();
    // [C8 stage 8b] Asked in the organization a `single` session carries: the
    // auditor's grant is an organization-less system insert, which now takes the
    // Default Organization (ADR-0131 D9), and explain resolves the principal in
    // the caller's organization, with none reading only the global arm.
    const tenancy = await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy');
    const decision = await security.explain(
      { object: 'showcase_private_note', operation: 'read', userId: auditorId },
      { isSystem: true, tenantId: (await tenancy.defaultOrgId()) ?? undefined },
    );
    expect(decision?.allowed).toBe(true);
    const vama = (decision?.layers ?? []).find((l: any) => l.layer === 'vama_bypass');
    expect(vama, 'vama_bypass layer present').toBeTruthy();
    const names = (vama?.contributors ?? []).map((c: any) => c.name);
    expect(names, 'the granting set is attributed').toContain('showcase_auditor');
  });

  // ── ADR-0090 D12: the delegated-admin gate, positive and negative ────────
  it('a delegate assigns an allowlisted position inside their subtree', async () => {
    // [ADR-0131 D3/D4] `showcase_contributor` binds the set of the same name on its own
    // definition (`permissionSets`), which the allowlist judges; no binding row.
    const assign = await stack.apiAs(delegateTok, 'POST', '/data/sys_user_position', {
      user_id: targetId,
      position: 'showcase_contributor',
      business_unit_id: 'bu_west_coast',
    });
    expect(assign.status, 'in-subtree, allowlisted assignment passes').toBeLessThan(300);
    const row = await ql.findOne('sys_user_position', {
      where: { user_id: targetId, position: 'showcase_contributor' },
      context: SYS,
    });
    expect(row, 'assignment persisted').toBeTruthy();
    expect(row.granted_by, 'granted_by audit stamp applied').toBeTruthy();
  });

  // [#26189] A refusal that describes the delegate's OWN scope answers
  // `403 DELEGATION_SCOPE_VIOLATION` with the gate's reason, so the console can
  // show it; any other refusal stays an opaque `PERMISSION_DENIED`. Pinned on
  // the REST door's envelope, because a `[Security] Access denied` message
  // would be re-flattened there.
  const refusalEnvelope = async (r: Response) => {
    const json: any = await r.json().catch(() => undefined);
    const err = json?.error;
    return {
      status: r.status,
      code: json?.code ?? err?.code,
      message: String((err && typeof err === 'object' ? err.message : err) ?? json?.message ?? ''),
    };
  };

  it('the same delegate is refused OUTSIDE their subtree (no lateral reach), on the scope-violation code', async () => {
    const r = await stack.apiAs(delegateTok, 'POST', '/data/sys_user_position', {
      user_id: targetId,
      position: 'showcase_contributor',
      business_unit_id: 'bu_hq_finance',
    });
    const a = await refusalEnvelope(r);
    expect([a.status, a.code], `HQ Finance is outside the Field Operations subtree: ${a.message}`)
      .toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
    expect(a.message).toMatch(/business unit 'bu_hq_finance' is outside the delegated subtree/);
  });

  it('the same delegate assigns only a user inside their subtree, on the scope-violation code', async () => {
    // plainId holds no business unit, then one outside Field Operations, then one inside it.
    const assign = () => stack.apiAs(delegateTok, 'POST', '/data/sys_user_position', {
      user_id: plainId,
      position: 'showcase_contributor',
      business_unit_id: 'bu_field_ops',
    });
    const refused = async (state: string) => {
      const a = await refusalEnvelope(await assign());
      expect([a.status, a.code], `${state}: ${a.message}`).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
      expect(a.message, state).toContain(`target user '${plainId}' is outside the delegated subtree`);
      expect(await ql.findOne('sys_user_position', {
        where: { user_id: plainId, position: 'showcase_contributor' }, context: SYS,
      }), `${state}: nothing is written`).toBeFalsy();
    };
    await refused('no business unit');
    await ql.insert('sys_business_unit_member', { business_unit_id: 'bu_hq_finance', user_id: plainId }, { context: SYS });
    await refused('a business unit outside the subtree');
    const inside: any = await ql.insert('sys_business_unit_member', { business_unit_id: 'bu_west_coast', user_id: plainId }, { context: SYS });
    const admitted = await assign();
    expect(admitted.status, await admitted.clone().text()).toBeLessThan(300);
    // Leave the plain member as the other cases expect it.
    const row = await ql.findOne('sys_user_position', { where: { user_id: plainId, position: 'showcase_contributor' }, context: SYS });
    await ql.delete('sys_user_position', { where: { id: row.id }, context: SYS });
    await ql.delete('sys_business_unit_member', { where: { id: inside.id }, context: SYS });
  });

  it('a position that carries no permission set is staffed by the administrator, never by the delegate', async () => {
    // showcase_finance only routes approvals: it carries no permission set.
    const position = 'showcase_finance';
    const row = { user_id: targetId, position, business_unit_id: 'bu_field_ops' };
    const report = await (await stack.apiAs(delegateTok, 'GET', '/security/my-delegable-scope')).json() as any;
    const offered: string[] = (report.data ?? report).assignablePositions;
    expect(offered).toContain('showcase_contributor');
    expect(offered).not.toContain(position);

    const assigned = await refusalEnvelope(await stack.apiAs(delegateTok, 'POST', '/data/sys_user_position', row));
    expect([assigned.status, assigned.code], assigned.message).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
    expect(assigned.message).toContain(`position '${position}' distributes no permission set`);

    const stored = () => ql.findOne('sys_user_position', { where: { user_id: targetId, position }, context: SYS });
    expect(await stored(), 'nothing is written').toBeFalsy();
    const byAdmin = await stack.apiAs(adminTok, 'POST', '/data/sys_user_position', row);
    expect(byAdmin.status, await byAdmin.clone().text()).toBeLessThan(300);
    const { id } = await stored();
    const removed = await refusalEnvelope(await stack.apiAs(delegateTok, 'DELETE', `/data/sys_user_position/${id}`));
    expect([removed.status, removed.code], removed.message).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
    expect(await stored(), 'the holder keeps it').toBeTruthy();
    expect((await stack.apiAs(adminTok, 'DELETE', `/data/sys_user_position/${id}`)).status).toBeLessThan(300);
  });

  it('the delegate cannot hand out a set OFF the allowlist (no self-escalation), on the scope-violation code', async () => {
    // showcase_auditor is not in assignablePermissionSets — direct grant refused.
    const r = await stack.apiAs(delegateTok, 'POST', '/data/sys_user_permission_set', {
      user_id: delegateId,
      permission_set: 'showcase_auditor',
    });
    const a = await refusalEnvelope(r);
    expect([a.status, a.code], `granting an un-allowlisted set (to ANYONE, incl. self) is refused: ${a.message}`)
      .toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
    expect(a.message).toMatch(/permission set 'showcase_auditor' is not in the scope's allowlist/);
  });

  it('CONTROL: the same delegate\'s refusal that is NOT about their scope stays an opaque PERMISSION_DENIED', async () => {
    // An unanchored assignment: no `business_unit_id` to judge against any scope.
    const r = await stack.apiAs(delegateTok, 'POST', '/data/sys_user_position', {
      user_id: targetId,
      position: 'showcase_contributor',
    });
    const a = await refusalEnvelope(r);
    expect([a.status, a.code], a.message).toEqual([403, 'PERMISSION_DENIED']);
  });

  // [C3 stage 8] The junction-write gates this file pinned here — a delegate
  // re-composing a position, a high-privilege set bound to the `everyone`
  // anchor, the guest-safe set bound to `guest` — judged rows of the retired
  // `sys_position_permission_set` object (ADR-0131 D3). A position's sets are
  // its definition's `permissionSets`, written through the metadata door.

  // ── FLS enforcement — object-qualified keys (permission-zoo audit) ───────
  // The contributor set masks the project budget figures read-only. The keys
  // were originally BARE (`budget`) — which the evaluator silently ignores
  // (it matches `<object>.<field>` prefixes), so the declared masking never
  // enforced. Qualified keys + the `security-fls-unqualified-key` lint close
  // that; this proves the served pipeline actually denies the write now.
  it('FLS: a contributor can edit a project but NOT its budget fields', async () => {
    const plain = await ql.findOne('sys_user', { where: { email: 'zoo-plain@verify.test' }, context: SYS });
    await ql.insert('sys_user_permission_set', { user_id: plain.id, permission_set: 'showcase_contributor' }, { context: SYS })
      .catch(() => { /* already granted by an earlier step — idempotent */ });

    const projects = await ql.find('showcase_project', { limit: 1, context: SYS });
    const projectId = projects?.[0]?.id;
    expect(projectId, 'seeded project available').toBeTruthy();
    const budgetBefore = projects[0].budget;

    // Editable field → allowed (allowEdit on showcase_project).
    const nameEdit = await stack.apiAs(plainTok, 'PATCH', `/data/showcase_project/${projectId}`, {
      name: 'Renamed by contributor (FLS probe)',
    });
    expect(nameEdit.status, 'ordinary field edit passes').toBeLessThan(300);
    // [#26571] fls-mask-and-strip acceptance[0]: the value oracle, not the status.
    const renamed = await ql.findOne('showcase_project', { where: { id: projectId }, context: SYS });
    expect(renamed.name, 'the editable field really changed').toBe('Renamed by contributor (FLS probe)');

    // Masked field → denied. A LARGE budget keeps the spent_within_budget
    // validation rule satisfied, so a rejection here can only be the FLS
    // write-deny — before the key qualification this returned 2xx (the bare
    // key was silently ignored).
    const budgetEdit = await stack.apiAs(plainTok, 'PATCH', `/data/showcase_project/${projectId}`, {
      budget: 999999999,
    });
    expect(budgetEdit.status, 'editable:false field write is denied').not.toBeLessThan(300);

    const after = await ql.findOne('showcase_project', { where: { id: projectId }, context: SYS });
    expect(after.budget, 'budget unchanged after the denied write').toBe(budgetBefore);
  });

  // [#26571] fls-mask-and-strip acceptance[2] — the other side of the same lock:
  // it keys on the caller's FLS, not on the field, so the admin's identical
  // budget write lands. Raised (spent <= budget stays true) and put back, so the
  // seeded row other shared files read is left as found.
  it('FLS: the admin\'s budget write on the same project succeeds and persists', async () => {
    const projects = await ql.find('showcase_project', { where: { budget: { $gt: 0 } }, limit: 1, context: SYS });
    const projectId = projects?.[0]?.id;
    const budgetBefore = Number(projects?.[0]?.budget);
    expect(projectId, 'a seeded project with a budget available').toBeTruthy();

    const raised = budgetBefore + 1000;
    const write = await stack.apiAs(adminTok, 'PATCH', `/data/showcase_project/${projectId}`, { budget: raised });
    expect(write.status, 'the entitled caller writes the FLS-locked field').toBeLessThan(300);
    const after = await ql.findOne('showcase_project', { where: { id: projectId }, context: SYS });
    expect(Number(after.budget), 'and the write persisted').toBe(raised);

    const restore = await stack.apiAs(adminTok, 'PATCH', `/data/showcase_project/${projectId}`, { budget: budgetBefore });
    expect(restore.status, 'the seeded budget is put back').toBeLessThan(300);
  });
});
