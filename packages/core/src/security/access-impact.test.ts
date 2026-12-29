// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168, epic phase 2] The pure halves of `access-impact.ts`: a proposed
 * `position_extension` read through the one position function, and the
 * explain provenance read off a set's per-cell sources; and what a change
 * takes (`remaining`, `counts.unchangedStillAllowed` / `counts.changedStillAllowed`)
 * over a fake engine.
 * The rest of the per-person computation is pinned over HTTP on a real engine
 * (`packages/runtime/src/access-impact-door.http.pin.test.ts`).
 */

import { describe, it, expect } from 'vitest';
import {
  computeAccessImpact,
  deniedByAdjustment,
  fieldAdjustment,
  fieldsClosedByUnreadableAdjustment,
  objectCellAdjustment,
  proposedPositionGrantedSets,
  type ExplainAdjustmentProvenance,
} from './access-impact.js';
import { positionGrantedSets } from './position-granted-sets.js';
import type { SecurityCatalogEntry, SecurityCatalogReader } from './security-catalog.js';
import { makeRecordingQl } from './__tests__/resolve-authz-context.batch-equivalence.testkit.js';
import { bindStaticSecurityCatalog, createStaticSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const POSITION: SecurityCatalogEntry = {
  type: 'position', name: 'finance_approver', source: 'registry', packageId: 'com.acme.crm',
  definition: { name: 'finance_approver', permissionSets: ['sales_user', 'approver'], _packageId: 'com.acme.crm' },
};
const OTHER: SecurityCatalogEntry = {
  type: 'position', name: 'sales_manager', source: 'registry', packageId: 'com.acme.crm',
  definition: { name: 'sales_manager', permissionSets: ['sales_user'], _packageId: 'com.acme.crm' },
};

function catalog(): SecurityCatalogReader {
  return {
    resolve: async (type, name) => (type === 'position' ? [POSITION, OTHER].find((p) => p.name === name) : undefined),
    list: async (type) => (type === 'position' ? [POSITION, OTHER] : []),
    positionAdjustment: () => ({ status: 'none', skipped: [] }),
  };
}

describe('proposedPositionGrantedSets: the proposal through the one position function', () => {
  it('answers the proposed list for the position and leaves every other position as stored', async () => {
    const reader = catalog();
    const after = await proposedPositionGrantedSets(reader, POSITION, {
      packageId: 'com.acme.crm.custom', removeSets: ['sales_user'], addSets: [{ name: 'auditor' }],
    });
    expect(after.sets.map((s) => [s.name, s.origin])).toEqual([['approver', 'app'], ['auditor', 'added']]);
    expect(after.removed).toEqual(['sales_user']);
    // The stored state is untouched: the catalog's own answer for both positions.
    expect((await positionGrantedSets(reader, POSITION)).sets.map((s) => s.name)).toEqual(['sales_user', 'approver']);
    expect((await positionGrantedSets(reader, OTHER)).sets.map((s) => s.name)).toEqual(['sales_user']);
  });
});

describe('explain provenance off the per-cell sources', () => {
  const provenance: ExplainAdjustmentProvenance = {
    cells: new Map([
      ['sales_user', [
        { kind: 'object', target: 'account', cell: 'allowExport', value: false, source: 'adjusted', appValue: true },
        { kind: 'object', target: 'account', cell: 'allowRead', value: true, source: 'app' },
        { kind: 'object', target: 'lead', cell: 'allowRead', value: true, source: 'added' },
        { kind: 'field', target: 'project.budget', cell: 'readable', value: false, source: 'adjusted', appValue: true },
      ]],
    ]),
    addedBy: new Map([['auditor', 'finance_approver']]),
    removed: [],
    unreadable: new Map([['ops', { packageId: 'com.example.crm.custom', fields: ['project.budget', 'project_task.cost'] }]]),
  };

  it('a deciding cell the organization changed is cell_adjusted, with the app\'s value', () => {
    expect(objectCellAdjustment(provenance, 'sales_user', 'account', 'export'))
      .toEqual({ kind: 'cell_adjusted', permissionSet: 'sales_user', cell: 'allowExport', appValue: true });
    expect(deniedByAdjustment(provenance, ['sales_user'], 'account', 'export')).toHaveLength(1);
  });

  it('the app\'s own cell carries nothing; an added entry is row_added; an added set names its position', () => {
    expect(objectCellAdjustment(provenance, 'sales_user', 'account', 'read')).toBeUndefined();
    expect(deniedByAdjustment(provenance, ['sales_user'], 'account', 'read')).toEqual([]);
    expect(objectCellAdjustment(provenance, 'sales_user', 'lead', 'read')).toEqual({ kind: 'row_added', permissionSet: 'sales_user', cell: 'allowRead' });
    expect(objectCellAdjustment(provenance, 'auditor', 'account', 'read'))
      .toEqual({ kind: 'set_added_to_position', permissionSet: 'auditor', position: 'finance_approver' });
  });

  it('a field entry the organization changed is named on the field verdict', () => {
    expect(fieldAdjustment(provenance, ['sales_user'], 'project', 'budget'))
      .toEqual({ kind: 'cell_adjusted', permissionSet: 'sales_user', cell: 'readable', appValue: true });
    expect(fieldAdjustment(provenance, ['sales_user'], 'project', 'name')).toBeUndefined();
  });

  it('a held set whose adjustment cannot be read is named with the object\'s fields it keeps closed', () => {
    expect(fieldsClosedByUnreadableAdjustment(provenance, ['sales_user', 'ops'], 'project'))
      .toEqual([{ set: 'ops', packageId: 'com.example.crm.custom', fields: ['budget'] }]);
    expect(fieldsClosedByUnreadableAdjustment(provenance, ['ops'], 'account')).toEqual([]);
    expect(fieldsClosedByUnreadableAdjustment(provenance, ['sales_user'], 'project')).toEqual([]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// What the change TAKES: remaining[] and the two keeper counts
// ───────────────────────────────────────────────────────────────────────────

/**
 * The keeper counts are declared as the unchanged and the changed holders who
 * keep something the change takes from the changed source, through another
 * source. A permission-set edit takes only the cells whose value it changes
 * from granting to not granting — not every cell the edited set names — and a
 * position that only gains a set takes nothing. A holder whose other set
 * overlaps the edited set in a cell the edit leaves alone keeps nothing the
 * change takes, so `remaining` names nothing for them and they are not counted.
 */
describe('computeAccessImpact: remaining and the count name only what the change takes', () => {
  const ORG = 'org_impact';
  const MEMBER = {
    name: 'pin_member',
    objects: { pin_project: { allowRead: true, allowEdit: true } },
    fields: { 'pin_project.budget': { readable: true, editable: false } },
  };
  const definitions = {
    permissions: [
      MEMBER,
      // Overlaps the edited set only in the cells the edit leaves alone.
      { name: 'pin_reader', objects: { pin_project: { allowRead: true, allowEdit: true } } },
      // Overlaps the edited set in the cell the edit takes.
      { name: 'pin_finance', fields: { 'pin_project.budget': { readable: true, editable: false } } },
      { name: 'pin_auditor', objects: { pin_project: { allowRead: true } } },
    ],
    positions: [
      { name: 'pin_member_role', permissionSets: ['pin_member'] },
      { name: 'pin_audit_role', permissionSets: [] },
    ],
  };
  const people: Array<{ id: string; positions: string[]; direct: string[] }> = [
    // Lose the budget read; nothing else gives it.
    { id: 'u_plain_1', positions: ['pin_member_role'], direct: [] },
    { id: 'u_plain_2', positions: ['pin_member_role'], direct: [] },
    // Lose the budget read; their other set gives only cells the edit does not change.
    { id: 'u_reader_1', positions: ['pin_member_role'], direct: ['pin_reader'] },
    { id: 'u_reader_2', positions: ['pin_member_role'], direct: ['pin_reader'] },
    // Keep the budget read through their own set: unchanged.
    { id: 'u_finance', positions: ['pin_member_role'], direct: ['pin_finance'] },
    // Gains the auditor set through a position; already reads projects through their own set.
    { id: 'u_audit', positions: ['pin_audit_role'], direct: ['pin_reader'] },
  ];

  function engine() {
    const byName = new Map(definitions.permissions.map((d) => [d.name, d] as const));
    const ql = bindStaticSecurityCatalog(makeRecordingQl({
      sys_user: people.map((p) => ({ id: p.id, name: p.id, email: `${p.id}@example.com` })),
      sys_member: people.map((p) => ({ id: `m_${p.id}`, user_id: p.id, organization_id: ORG, role: 'member' })),
      sys_user_position: people.flatMap((p) => p.positions.map((position) => ({ id: `up_${p.id}_${position}`, user_id: p.id, position, organization_id: ORG }))),
      sys_position: [],
      sys_position_permission_set: [],
      sys_user_permission_set: people.flatMap((p) => p.direct.map((set) => ({ id: `ups_${p.id}_${set}`, user_id: p.id, permission_set: set, organization_id: ORG }))),
      sys_permission_set: [],
      sys_metadata_activation: [],
    }), definitions);
    const resolveSets = async (ctx: Record<string, any>) =>
      (ctx.permissions as string[]).map((n) => byName.get(n)).filter((d) => d !== undefined);
    return { ql, resolveSets };
  }

  it('a set edit: holders whose other set overlaps only the cells the edit leaves alone keep nothing it takes', async () => {
    const { ql, resolveSets } = engine();
    const after = { ...MEMBER, fields: { 'pin_project.budget': { readable: false, editable: false } } };
    const answer = await computeAccessImpact({
      ql, tenantId: ORG, resolveSets, limit: 50, offset: 0,
      plan: { kind: 'permission_set', name: 'pin_member', packageId: null, before: MEMBER, after },
    });
    expect(answer.total).toBe(4);
    expect(answer.counts).toEqual({ holders: 5, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 0 });
    const person = (id: string) => answer.people.find((p) => p.userId === id)!;
    for (const id of ['u_reader_1', 'u_reader_2', 'u_plain_1']) {
      expect(person(id).changed).toBe(true);
      expect(person(id).lost.fields).toEqual([{ field: 'pin_project.budget', cells: ['readable'] }]);
      expect(person(id).remaining).toEqual([]);
    }
    expect(person('u_finance').changed).toBe(false);
    expect(person('u_finance').remaining).toEqual([{
      permissionSet: 'pin_finance', source: { kind: 'direct' },
      objects: [], fields: [{ field: 'pin_project.budget', cells: ['readable'] }], apps: [], systemPermissions: [],
    }]);
  });

  it('a position that only gains a set takes nothing: no remaining, no count', async () => {
    const { ql, resolveSets } = engine();
    const reader = createStaticSecurityCatalog(definitions);
    const position = (await reader.resolve('position', 'pin_audit_role'))!;
    const answer = await computeAccessImpact({
      ql, tenantId: ORG, resolveSets, limit: 50, offset: 0,
      plan: {
        kind: 'position_extension', position,
        before: await positionGrantedSets(reader, position),
        after: await proposedPositionGrantedSets(reader, position, { packageId: 'com.acme.custom', addSets: [{ name: 'pin_auditor' }] }),
      },
    });
    expect(answer.counts).toEqual({ holders: 1, unchanged: 1, unchangedStillAllowed: 0, changedStillAllowed: 0 });
    expect(answer.people[0]).toMatchObject({ userId: 'u_audit', changed: false, remaining: [] });
  });
});

/**
 * A field edit takes cells, not the field: an edit that closes only `editable`
 * takes nothing from a holder whose other set gives only `readable` of that
 * field. That holder loses the edit and keeps the read, but the read was never
 * taken, so `remaining` names nothing for them and no keeper count holds them.
 * A holder whose other set gives `editable` keeps the taken cell, and only it.
 */
describe('computeAccessImpact: a field edit takes cells, not the field', () => {
  const ORG = 'org_cells';
  // The object grant the field cells sit under: a field cell is reached only through its object's verb.
  const EDITOR = {
    name: 'cell_editor',
    objects: { cell_project: { allowRead: true, allowEdit: true } },
    fields: { 'cell_project.budget': { readable: true, editable: true } },
  };
  const definitions = {
    permissions: [
      EDITOR,
      { name: 'cell_reader', fields: { 'cell_project.budget': { readable: true, editable: false } } },
      { name: 'cell_writer', fields: { 'cell_project.budget': { readable: true, editable: true } } },
    ],
    positions: [{ name: 'cell_role', permissionSets: ['cell_editor'] }],
  };
  const people = [
    { id: 'u_reads_elsewhere', direct: ['cell_reader'] },
    { id: 'u_writes_elsewhere', direct: ['cell_writer'] },
  ];

  it('closing only editable: a holder whose other set gives only readable keeps nothing the edit takes', async () => {
    const byName = new Map(definitions.permissions.map((d) => [d.name, d] as const));
    const ql = bindStaticSecurityCatalog(makeRecordingQl({
      sys_user: people.map((p) => ({ id: p.id, name: p.id, email: `${p.id}@example.com` })),
      sys_member: people.map((p) => ({ id: `m_${p.id}`, user_id: p.id, organization_id: ORG, role: 'member' })),
      sys_user_position: people.map((p) => ({ id: `up_${p.id}`, user_id: p.id, position: 'cell_role', organization_id: ORG })),
      sys_position: [],
      sys_position_permission_set: [],
      sys_user_permission_set: people.flatMap((p) => p.direct.map((set) => ({ id: `ups_${p.id}_${set}`, user_id: p.id, permission_set: set, organization_id: ORG }))),
      sys_permission_set: [],
      sys_metadata_activation: [],
    }), definitions);
    const resolveSets = async (ctx: Record<string, any>) =>
      (ctx.permissions as string[]).map((n) => byName.get(n)).filter((d) => d !== undefined);
    const after = { ...EDITOR, fields: { 'cell_project.budget': { readable: true, editable: false } } };
    const answer = await computeAccessImpact({
      ql, tenantId: ORG, resolveSets, limit: 50, offset: 0,
      plan: { kind: 'permission_set', name: 'cell_editor', packageId: null, before: EDITOR, after },
    });
    const person = (id: string) => answer.people.find((p) => p.userId === id)!;
    expect(person('u_reads_elsewhere')).toMatchObject({
      changed: true, lost: { fields: [{ field: 'cell_project.budget', cells: ['editable'] }] }, remaining: [],
    });
    expect(person('u_writes_elsewhere')).toMatchObject({
      changed: false,
      remaining: [{
        permissionSet: 'cell_writer', source: { kind: 'direct' },
        objects: [], fields: [{ field: 'cell_project.budget', cells: ['editable'] }], apps: [], systemPermissions: [],
      }],
    });
    expect(answer.counts).toEqual({ holders: 2, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 0 });
  });
});

/**
 * A default-visibility change takes something only when the new baseline is
 * narrower than the old one. A View All holder keeps reading every row either
 * way, so a narrowing to private lists them under `remaining` (the bypass still
 * gives what the change takes). A narrowing to public_read takes only write,
 * which View All never gives, so it lists only Modify All holders and reports the
 * View All-only holder as losing that write. A widening or an unchanged value
 * takes nothing and lists no one.
 */
describe('computeAccessImpact: a sharing-model change takes something only when it narrows', () => {
  const ORG = 'org_sharing';
  const definitions = {
    permissions: [
      // The baseline holders edit the object: a record baseline reaches write only through
      // `allowEdit`, and these pins are about the baseline crossing public.
      { name: 'sm_reader', objects: { sm_project: { allowRead: true, allowEdit: true } } },
      { name: 'sm_view_all', objects: { sm_project: { allowRead: true, allowEdit: true, viewAllRecords: true } } },
      { name: 'sm_modify_all', objects: { sm_project: { allowRead: true, allowEdit: true, modifyAllRecords: true } } },
      // No object edit: a public baseline gives these holders read at most.
      { name: 'sm_read_only', objects: { sm_project: { allowRead: true } } },
      { name: 'sm_view_all_read_only', objects: { sm_project: { allowRead: true, viewAllRecords: true } } },
    ],
    positions: [],
  };
  const baseline = [
    { id: 'u_reader', direct: ['sm_reader'] },
    { id: 'u_view_all', direct: ['sm_view_all'] },
  ];

  async function judge(from: string, to: string, people: Array<{ id: string; direct: string[]; role?: string }> = baseline, units: object = {}, nowMs?: number, object: object = {}) {
    const byName = new Map(definitions.permissions.map((d) => [d.name, d] as const));
    const ql = bindStaticSecurityCatalog(makeRecordingQl({
      sys_user: people.map((p) => ({ id: p.id, name: p.id, email: `${p.id}@example.com` })),
      sys_member: people.map((p) => ({ id: `m_${p.id}`, user_id: p.id, organization_id: ORG, role: p.role ?? 'member' })),
      sys_user_position: [],
      sys_position: [],
      sys_position_permission_set: [],
      sys_user_permission_set: people.flatMap((p) => p.direct.map((set) => ({ id: `ups_${p.id}_${set}`, user_id: p.id, permission_set: set, organization_id: ORG }))),
      sys_permission_set: [],
      sys_metadata_activation: [],
      ...units,
    }), definitions) as any;
    const schema = { name: 'sm_project', fields: {}, ...object };
    const registry = { ...(ql.registry ?? {}), getObject: (name: string) => (name === schema.name ? schema : undefined) };
    const resolveSets = async (ctx: Record<string, any>) =>
      (ctx.permissions as string[]).map((n) => byName.get(n)).filter((d) => d !== undefined);
    return computeAccessImpact({
      ql: Object.assign(ql, { registry }), tenantId: ORG, resolveSets, limit: 50, offset: 0,
      plan: { kind: 'sharing_model', object: 'sm_project', from, to },
      ...(nowMs === undefined ? {} : { nowMs }),
    });
  }

  it('a narrowing lists the View All holder as keeping what it takes', async () => {
    const answer = await judge('public_read', 'private');
    const person = (id: string) => answer.people.find((p) => p.userId === id)!;
    expect(person('u_reader')).toMatchObject({ changed: true, remaining: [] });
    expect(person('u_view_all')).toMatchObject({
      changed: false,
      remaining: [{ permissionSet: 'sm_view_all', source: { kind: 'direct' }, objects: [{ object: 'sm_project', cells: ['viewAllRecords'] }] }],
    });
    expect(answer.counts).toEqual({ holders: 2, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 0 });
  });

  // public_read_write (or controlled_by_parent) to public_read takes write on rows the person does
  // not own and leaves read: View All gives no write, so the View All-only holder loses that write
  // and only Modify All keeps what is taken.
  for (const from of ['public_read_write', 'controlled_by_parent']) {
    it(`a write-only narrowing (${from} to public_read) takes write from the View All holder and lists only the Modify All holder`, async () => {
      const answer = await judge(from, 'public_read', [...baseline, { id: 'u_modify_all', direct: ['sm_modify_all'] }]);
      const person = (id: string) => answer.people.find((p) => p.userId === id)!;
      expect(person('u_view_all')).toMatchObject({
        changed: true,
        lost: { records: [{ object: 'sm_project', from: 'public', to: 'read' }] },
        gained: { records: [] },
        remaining: [],
      });
      expect(person('u_modify_all')).toMatchObject({
        changed: false,
        lost: { records: [] },
        remaining: [{ permissionSet: 'sm_modify_all', source: { kind: 'direct' }, objects: [{ object: 'sm_project', cells: ['modifyAllRecords'] }] }],
      });
      expect(answer.total).toBe(2);
      expect(answer.counts).toEqual({ holders: 3, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 0 });
    });
  }

  // The person meets the baseline their bypass raises: View All never falls below read and Modify
  // All is always public, so a change crossing public moves a View All holder's write either way.
  it('a narrowing from public_read_write to private takes only write from the View All holder', async () => {
    const answer = await judge('public_read_write', 'private', [...baseline, { id: 'u_modify_all', direct: ['sm_modify_all'] }]);
    const person = (id: string) => answer.people.find((p) => p.userId === id)!;
    expect(person('u_reader')).toMatchObject({ changed: true, lost: { records: [{ object: 'sm_project', from: 'public', to: 'private' }] } });
    expect(person('u_view_all')).toMatchObject({ changed: true, lost: { records: [{ object: 'sm_project', from: 'public', to: 'read' }] }, remaining: [] });
    expect(person('u_modify_all')).toMatchObject({ changed: false, lost: { records: [] } });
    expect(answer.total).toBe(2);
  });

  it('a widening from public_read to public_read_write gives write to the View All holder, not to Modify All', async () => {
    const answer = await judge('public_read', 'public_read_write', [...baseline, { id: 'u_modify_all', direct: ['sm_modify_all'] }]);
    const person = (id: string) => answer.people.find((p) => p.userId === id)!;
    expect(person('u_view_all')).toMatchObject({ changed: true, gained: { records: [{ object: 'sm_project', from: 'read', to: 'public' }] }, lost: { records: [] } });
    expect(person('u_modify_all')).toMatchObject({ changed: false, gained: { records: [] } });
    expect(answer.total).toBe(2);
  });

  // #42604: a default visibility gives record reach only within the object's own verbs. A holder
  // without `allowEdit` meets a public baseline as read, so a change crossing public moves no
  // write for them, either way.
  const readOnly = [
    { id: 'u_read_only', direct: ['sm_read_only'] },
    { id: 'u_view_all_read_only', direct: ['sm_view_all_read_only'] },
    { id: 'u_editor', direct: ['sm_reader'] },
  ];

  it('a widening from private to public_read_write gives a holder without object edit read, not write', async () => {
    const answer = await judge('private', 'public_read_write', readOnly);
    const person = (id: string) => answer.people.find((p) => p.userId === id)!;
    expect(person('u_read_only')).toMatchObject({ changed: true, gained: { records: [{ object: 'sm_project', from: 'private', to: 'read' }] } });
    expect(person('u_view_all_read_only')).toMatchObject({ changed: false, gained: { records: [] }, lost: { records: [] } });
    expect(person('u_editor')).toMatchObject({ changed: true, gained: { records: [{ object: 'sm_project', from: 'private', to: 'public' }] } });
    expect(answer.total).toBe(2);
  });

  it('a widening from public_read to public_read_write leaves holders without object edit unchanged', async () => {
    const answer = await judge('public_read', 'public_read_write', readOnly);
    const person = (id: string) => answer.people.find((p) => p.userId === id)!;
    expect(person('u_read_only')).toMatchObject({ changed: false, gained: { records: [] } });
    expect(person('u_view_all_read_only')).toMatchObject({ changed: false, gained: { records: [] } });
    expect(person('u_editor')).toMatchObject({ changed: true, gained: { records: [{ object: 'sm_project', from: 'read', to: 'public' }] } });
    expect(answer.total).toBe(1);
    expect(answer.counts).toEqual({ holders: 3, unchanged: 2, unchangedStillAllowed: 0, changedStillAllowed: 0 });
  });

  it('a write-only narrowing (public_read_write to public_read) takes nothing from holders without object edit', async () => {
    const answer = await judge('public_read_write', 'public_read', readOnly);
    const person = (id: string) => answer.people.find((p) => p.userId === id)!;
    expect(person('u_read_only')).toMatchObject({ changed: false, lost: { records: [] }, remaining: [] });
    expect(person('u_view_all_read_only')).toMatchObject({ changed: false, lost: { records: [] }, remaining: [] });
    expect(person('u_editor')).toMatchObject({ changed: true, lost: { records: [{ object: 'sm_project', from: 'public', to: 'read' }] } });
    expect(answer.total).toBe(1);
    expect(answer.counts).toEqual({ holders: 3, unchanged: 2, unchangedStillAllowed: 0, changedStillAllowed: 0 });
  });

  it('a narrowing from public_read_write to private takes read from a holder without object edit, and View All keeps it', async () => {
    const answer = await judge('public_read_write', 'private', readOnly);
    const person = (id: string) => answer.people.find((p) => p.userId === id)!;
    expect(person('u_read_only')).toMatchObject({ changed: true, lost: { records: [{ object: 'sm_project', from: 'read', to: 'private' }] } });
    expect(person('u_view_all_read_only')).toMatchObject({
      changed: false,
      lost: { records: [] },
      remaining: [{ permissionSet: 'sm_view_all_read_only', source: { kind: 'direct' }, objects: [{ object: 'sm_project', cells: ['viewAllRecords'] }] }],
    });
    expect(person('u_editor')).toMatchObject({ changed: true, lost: { records: [{ object: 'sm_project', from: 'public', to: 'private' }] } });
    expect(answer.counts).toEqual({ holders: 3, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 0 });
  });

  it('a widening takes nothing: no remaining, no keeper count', async () => {
    const answer = await judge('private', 'public_read');
    for (const person of answer.people) expect(person.remaining).toEqual([]);
    expect(answer.counts).toEqual({ holders: 2, unchanged: 1, unchangedStillAllowed: 0, changedStillAllowed: 0 });
  });

  it('an unchanged value takes nothing: no remaining, no keeper count', async () => {
    const answer = await judge('public_read', 'public_read');
    for (const person of answer.people) expect(person.remaining).toEqual([]);
    expect(answer.counts).toEqual({ holders: 2, unchanged: 2, unchangedStillAllowed: 0, changedStillAllowed: 0 });
  });

  // ── own company ───────────────────────────────────────────────────────────
  // East and West are companies of one group. Two of these people hold the very same sets, so only
  // their units tell them apart.
  const unit = (id: string, kind: string, parent: string | null) => ({ id, name: id, kind, parent_business_unit_id: parent, active: true, organization_id: ORG });
  const joins = (user: string, at: string) => ({ id: `bm_${user}`, user_id: user, business_unit_id: at, organization_id: ORG });
  const EAST_ONLY = [unit('grp', 'division', null), unit('east', 'company', 'grp'), unit('west', 'division', 'grp')];
  const TWO = [unit('grp', 'division', null), unit('east', 'company', 'grp'), unit('west', 'company', 'grp')];
  const people = [
    { id: 'u_east', direct: ['sm_reader'] },
    { id: 'u_no_unit', direct: ['sm_reader'] },
    { id: 'u_read_only', direct: ['sm_read_only'] },
    { id: 'u_view_all', direct: ['sm_view_all'] },
    { id: 'u_modify_all', direct: ['sm_modify_all'] },
  ];
  const members = ['u_east', 'u_read_only', 'u_view_all', 'u_modify_all'].map((user) => joins(user, 'east'));
  /** Per person: `from>to`, marked `-` where it stands under lost and `+` under gained. */
  async function moves(from: string, to: string, units: object[] = TWO, object: object = {}) {
    const answer = await judge(from, to, people, { sys_business_unit: units, sys_business_unit_member: members }, undefined, object);
    return {
      answer,
      moved: Object.fromEntries(answer.people.filter((p) => p.changed).map((p) => {
        const [line] = [...p.lost.records, ...p.gained.records];
        return [p.userId, `${p.lost.records.length ? '-' : ''}${p.gained.records.length ? '+' : ''} ${line!.from}>${line!.to}`];
      })),
    };
  }

  it('own company gives a person what their units reach, and one in no unit nothing', async () => {
    expect((await moves('private', 'company_read')).moved).toEqual({ u_east: '+ private>company_read', u_read_only: '+ private>company_read' });
    expect((await moves('private', 'company_read_write')).moved).toEqual({
      u_east: '+ private>company_read_write', u_read_only: '+ private>company_read', u_view_all: '+ read>read_company_write',
    });
    expect((await moves('public_read', 'public_read_company_write')).moved).toEqual({
      u_east: '+ read>read_company_write', u_view_all: '+ read>read_company_write',
    });
    expect((await moves('public_read_write', 'public_read_company_write')).moved).toEqual({
      u_east: '- public>read_company_write', u_no_unit: '- public>read', u_view_all: '- public>read_company_write',
    });
  });

  it('a change that takes on one side and gives on the other stands under both', async () => {
    const { moved } = await moves('public_read', 'company_read_write');
    expect(moved).toEqual({
      u_east: '-+ read>company_read_write', u_no_unit: '- read>private', u_read_only: '- read>company_read', u_view_all: '+ read>read_company_write',
    });
  });

  it('a narrowing from own company lists what keeps it, and takes nothing from a person it gave nothing', async () => {
    const { answer, moved } = await moves('company_read', 'private');
    expect(moved).toEqual({ u_east: '- company_read>private', u_read_only: '- company_read>private' });
    const remaining = (id: string) => answer.people.find((p) => p.userId === id)!.remaining.flatMap((r) => r.objects.flatMap((o) => o.cells));
    expect(remaining('u_view_all')).toEqual(['viewAllRecords']);
    expect(remaining('u_modify_all')).toContain('modifyAllRecords');
    expect(remaining('u_no_unit')).toEqual([]);
  });

  it('with fewer than two companies own company is everyone, also for a person in no unit', async () => {
    expect((await moves('company_read', 'public_read', EAST_ONLY)).moved).toEqual({});
    expect((await moves('company_read_write', 'public_read_write', [])).moved).toEqual({});
    expect((await moves('private', 'company_read_write', EAST_ONLY)).moved).toMatchObject({ u_east: '+ private>public', u_no_unit: '+ private>public' });
  });

  it('where the records name no company, an own-company value in force counts as what is left of it, with two companies and with one', async () => {
    const none = { ownership: 'none', fields: { owner_id: { type: 'lookup', reference: 'sys_user' } } };
    for (const units of [TWO, EAST_ONLY]) {
      for (const value of ['company_read', 'company_read_write']) {
        // Clearing it takes nothing from anybody, and opening it gives what `private` to `public_read` gives.
        expect((await moves(value, 'private', units, none)).moved, value).toEqual({});
        expect((await moves(value, 'public_read', units, none)).moved, value).toEqual((await moves('private', 'public_read', units, none)).moved);
      }
      expect((await moves('public_read_company_write', 'public_read', units, none)).moved).toEqual({});
      expect((await moves('public_read_company_write', 'private', units, none)).moved).toEqual((await moves('public_read', 'private', units, none)).moved);
    }
    expect((await moves('private', 'public_read', TWO, none)).moved).toMatchObject({ u_east: '+ private>read' });
  });

  it('a membership counts within its dates, by the clock the change is judged at', async () => {
    const changedAt = async (at: string) => (await judge('private', 'company_read', [{ id: 'u_east', direct: ['sm_reader'] }], {
      sys_business_unit: TWO,
      sys_business_unit_member: [{ ...joins('u_east', 'east'), effective_from: '2020-03-01T00:00:00.000Z', effective_to: '2020-09-01T00:00:00.000Z' }],
    }, Date.parse(at))).people[0]!.changed;
    expect(await changedAt('2020-02-01T00:00:00.000Z')).toBe(false);
    expect(await changedAt('2020-06-01T00:00:00.000Z')).toBe(true);
    expect(await changedAt('2020-10-01T00:00:00.000Z')).toBe(false);
  });

  it('an external member meets the owner only, whatever the value', async () => {
    const answer = await judge('private', 'company_read_write', [{ id: 'u_east', direct: ['sm_reader'], role: 'external' }], {
      sys_business_unit: TWO, sys_business_unit_member: members,
    });
    expect(answer.people).toMatchObject([{ userId: 'u_east', changed: false }]);
  });

  it('⛔ units that cannot be read are no answer, and a change between other values reads none', async () => {
    const broken = { sys_business_unit: { filter: () => { throw new Error('down'); } } };
    await expect(judge('private', 'company_read', people, broken)).rejects.toThrow();
    expect((await judge('private', 'public_read', people, broken)).total).toBeGreaterThan(0);
  });
});

/**
 * A field cell is reached only through its object's verb (`allowRead` for
 * `readable`, `allowEdit` for `editable`). So a change that takes the object's
 * edit and lifts a restriction on one of its fields opens no field edit: the
 * person can no longer edit the object at all. A person who keeps the object's
 * edit through another set does gain the field. And a change that closes the
 * object's read and hides a field reports the object line only.
 */
describe('computeAccessImpact: a field cell counts only under its object\'s verb', () => {
  const ORG = 'org_gate';
  // Grants project edit and keeps the budget fields read-only.
  const CONTRIBUTOR = {
    name: 'gate_contributor',
    objects: { gate_project: { allowRead: true, allowEdit: true } },
    fields: {
      'gate_project.budget': { readable: true, editable: false },
      'gate_project.spent': { readable: true, editable: false },
    },
  };
  const READER = { name: 'gate_member_default', objects: { gate_project: { allowRead: true } } };
  const EDITOR = { name: 'gate_editor', objects: { gate_project: { allowRead: true, allowEdit: true } } };
  const definitions = {
    permissions: [CONTRIBUTOR, READER, EDITOR],
    positions: [{ name: 'gate_contributor_role', permissionSets: ['gate_contributor'] }],
  };
  const people = [
    // After the removal only the read-only set names the project.
    { id: 'u_reads_only', direct: ['gate_member_default'] },
    // Keeps project edit through another set.
    { id: 'u_edits_elsewhere', direct: ['gate_member_default', 'gate_editor'] },
    // Reaches the project only through the contributor set.
    { id: 'u_contributor_only', direct: [] },
  ];

  function engine() {
    const byName = new Map(definitions.permissions.map((d) => [d.name, d] as const));
    const ql = bindStaticSecurityCatalog(makeRecordingQl({
      sys_user: people.map((p) => ({ id: p.id, name: p.id, email: `${p.id}@example.com` })),
      sys_member: people.map((p) => ({ id: `m_${p.id}`, user_id: p.id, organization_id: ORG, role: 'member' })),
      sys_user_position: people.map((p) => ({ id: `up_${p.id}`, user_id: p.id, position: 'gate_contributor_role', organization_id: ORG })),
      sys_position: [],
      sys_position_permission_set: [],
      sys_user_permission_set: people.flatMap((p) => p.direct.map((set) => ({ id: `ups_${p.id}_${set}`, user_id: p.id, permission_set: set, organization_id: ORG }))),
      sys_permission_set: [],
      sys_metadata_activation: [],
    }), definitions);
    const resolveSets = async (ctx: Record<string, any>) =>
      (ctx.permissions as string[]).map((n) => byName.get(n)).filter((d) => d !== undefined);
    return { ql, resolveSets };
  }

  it('removing the set that gives object edit and restricts its fields: no field edit is gained without the object edit', async () => {
    const { ql, resolveSets } = engine();
    const reader = createStaticSecurityCatalog(definitions);
    const position = (await reader.resolve('position', 'gate_contributor_role'))!;
    const answer = await computeAccessImpact({
      ql, tenantId: ORG, resolveSets, limit: 50, offset: 0,
      plan: {
        kind: 'position_extension', position,
        before: await positionGrantedSets(reader, position),
        after: await proposedPositionGrantedSets(reader, position, { packageId: 'com.acme.custom', removeSets: ['gate_contributor'] }),
      },
    });
    const person = (id: string) => answer.people.find((p) => p.userId === id)!;
    expect(person('u_reads_only')).toMatchObject({
      changed: true,
      lost: { objects: [{ object: 'gate_project', cells: ['allowEdit'] }], fields: [] },
      gained: { objects: [], fields: [] },
    });
    expect(person('u_contributor_only')).toMatchObject({
      lost: { objects: [{ object: 'gate_project', cells: ['allowEdit', 'allowRead'] }], fields: [] },
      gained: { objects: [], fields: [] },
    });
    // The control: the object edit stays, so lifting the restriction is a real gain.
    expect(person('u_edits_elsewhere')).toMatchObject({
      changed: true,
      lost: { objects: [], fields: [] },
      gained: {
        objects: [],
        fields: [
          { field: 'gate_project.budget', cells: ['editable'] },
          { field: 'gate_project.spent', cells: ['editable'] },
        ],
      },
    });
  });

  it('closing the object read and hiding a field reports the object line only', async () => {
    const { ql, resolveSets } = engine();
    const after = {
      ...CONTRIBUTOR,
      objects: { gate_project: { allowRead: false, allowEdit: false } },
      fields: { ...CONTRIBUTOR.fields, 'gate_project.budget': { readable: false, editable: false } },
    };
    const answer = await computeAccessImpact({
      ql, tenantId: ORG, resolveSets, limit: 50, offset: 0,
      plan: { kind: 'permission_set', name: 'gate_contributor', packageId: null, before: CONTRIBUTOR, after },
    });
    const person = answer.people.find((p) => p.userId === 'u_contributor_only')!;
    expect(person.lost).toMatchObject({ objects: [{ object: 'gate_project', cells: ['allowEdit', 'allowRead'] }], fields: [] });
    expect(person.gained).toMatchObject({ objects: [], fields: [] });
  });
});

/**
 * Row-level rules narrow what the grants opened, and an object no rule reaches
 * is not narrowed at all. So the first read rule to reach a person limits an
 * object they read whole until then, although the set that carries it only adds
 * grants. Once one applies, rules are alternatives: one more can only show more,
 * and one that goes away can hide what only it matched. The answer says so per
 * person and as one notice per object, and never counts records: it evaluates
 * no rule.
 */
describe('computeAccessImpact: a change to the row-level rules on an object', () => {
  const ORG = 'org_rules';
  const TASK = { allowRead: true };
  const rule = (over: Record<string, unknown> = {}) => ({
    name: 'own_rows', object: 'rr_task', operation: 'select', using: 'assignee == current_user.email', ...over,
  });
  const SETS: Record<string, Record<string, unknown>> = {
    rr_reader: { objects: { rr_task: TASK, rr_note: TASK } },
    rr_ruled_reader: { objects: { rr_task: TASK }, rowLevelSecurity: [rule({ name: 'team_rows', using: "team == 'a'" })] },
    rr_view_all: { objects: { rr_task: { allowRead: true, viewAllRecords: true }, rr_private: { allowRead: true, viewAllRecords: true } } },
    rr_contributor: { objects: { rr_task: TASK }, rowLevelSecurity: [rule()] },
    rr_rule_only: { rowLevelSecurity: [rule()] },
    rr_all_ops: { rowLevelSecurity: [rule({ operation: 'all' })] },
    rr_every_object: { rowLevelSecurity: [rule({ object: '*' })] },
    rr_private_rule: { objects: { rr_private: TASK }, rowLevelSecurity: [rule({ object: 'rr_private' })] },
    rr_scoped_rule: { objects: { rr_scoped: TASK }, rowLevelSecurity: [rule({ object: 'rr_scoped' })] },
    rr_scoped_check: { rowLevelSecurity: [rule({ object: 'rr_scoped', operation: 'all', using: undefined, check: 'owner == current_user.id' })] },
    rr_scoped_reader: { objects: { rr_scoped: TASK } },
    // None of these limits what is read.
    rr_disabled: { rowLevelSecurity: [rule({ enabled: false })] },
    rr_write_only: { rowLevelSecurity: [rule({ operation: 'update' })] },
    rr_check_only: { rowLevelSecurity: [rule({ operation: 'all', using: undefined, check: 'assignee == current_user.email' })] },
    rr_other_position: { rowLevelSecurity: [rule({ positions: ['someone_else'] })] },
    rr_own_position: { rowLevelSecurity: [rule({ positions: ['rr_role'] })] },
  };
  const SCHEMAS: Record<string, unknown>[] = [
    { name: 'rr_task' }, { name: 'rr_note' },
    { name: 'rr_private', access: { default: 'private' } },
    { name: 'rr_scoped', defaultRowScope: { name: 'default_scope', operation: 'select', using: 'owner == current_user.id' } },
  ];

  /** The answer to adding and removing sets on `rr_role`, for people who each hold `direct` sets too. */
  async function judge(input: { sets?: string[]; add?: string[]; remove?: string[]; people: Record<string, string[]> }) {
    const permissions = Object.entries(SETS).map(([name, body]) => ({ name, ...body }));
    const definitions = { permissions, positions: [{ name: 'rr_role', permissionSets: input.sets ?? [] }] };
    const ids = Object.keys(input.people);
    const ql = bindStaticSecurityCatalog(makeRecordingQl({
      sys_user: ids.map((id) => ({ id, name: id, email: `${id}@example.com` })),
      sys_member: ids.map((id) => ({ id: `m_${id}`, user_id: id, organization_id: ORG, role: 'member' })),
      sys_user_position: ids.map((id) => ({ id: `up_${id}`, user_id: id, position: 'rr_role', organization_id: ORG })),
      sys_position: [],
      sys_position_permission_set: [],
      sys_user_permission_set: ids.flatMap((id) => input.people[id].map((set) => ({ id: `ups_${id}_${set}`, user_id: id, permission_set: set, organization_id: ORG }))),
      sys_permission_set: [],
      sys_metadata_activation: [],
    }), definitions) as any;
    const registry = { ...(ql.registry ?? {}), getAllObjects: () => SCHEMAS, getObject: (name: string) => SCHEMAS.find((s) => s.name === name) };
    const byName = new Map(permissions.map((d) => [d.name, d] as const));
    const reader = createStaticSecurityCatalog(definitions as any);
    const position = (await reader.resolve('position', 'rr_role'))!;
    return computeAccessImpact({
      ql: Object.assign(ql, { registry }), tenantId: ORG, limit: 50, offset: 0,
      resolveSets: async (ctx: Record<string, any>) => (ctx.permissions as string[]).map((n) => byName.get(n)).filter((d) => d !== undefined),
      plan: {
        kind: 'position_extension', position,
        before: await positionGrantedSets(reader, position),
        after: await proposedPositionGrantedSets(reader, position, {
          packageId: 'com.acme.custom', addSets: (input.add ?? []).map((name) => ({ name })), removeSets: input.remove ?? [],
        }),
      },
    });
  }
  type Answer = Awaited<ReturnType<typeof judge>>;
  const ruleNotices = (answer: Answer) => answer.notices.filter((n) => n.code.startsWith('record_rule'));
  const person = (answer: Answer, id: string) => answer.people.find((p) => p.userId === id)!;

  it('narrowed: a person who reads the object with no rule may see fewer records, and counts as changed', async () => {
    const answer = await judge({ add: ['rr_contributor'], people: { u_whole: ['rr_reader'], u_ruled: ['rr_ruled_reader'], u_nothing: [] } });
    expect(ruleNotices(answer)).toEqual([
      { code: 'record_rule_limits_records', params: { object: 'rr_task', permissionSets: ['rr_contributor'], people: 1 } },
    ]);
    // The set gives this person nothing they did not hold: the rule is the whole change.
    expect(person(answer, 'u_whole')).toMatchObject({
      changed: true,
      lost: { objects: [], recordRules: [{ object: 'rr_task', permissionSets: ['rr_contributor'] }] },
      gained: { objects: [] },
    });
    // A second rule is an alternative to the one already held: it takes nothing, and may show more.
    expect(person(answer, 'u_ruled')).toMatchObject({
      changed: true, gained: { objects: [], recordRules: [{ object: 'rr_task', permissionSets: ['rr_contributor'] }] },
    });
    expect(person(answer, 'u_ruled').lost).not.toHaveProperty('recordRules');
    // The read itself is new here: the object line says it, and nothing was seen before to lose.
    expect(person(answer, 'u_nothing').gained.objects).toEqual([{ object: 'rr_task', cells: ['allowRead'] }]);
    expect(person(answer, 'u_nothing').lost).not.toHaveProperty('recordRules');
    expect(answer).toMatchObject({ total: 3, counts: { holders: 3, unchanged: 0 } });
  });

  it('the reverse: the only rule lifted shows more; one of two taken away may hide what only it matched', async () => {
    const answer = await judge({
      sets: ['rr_rule_only'], remove: ['rr_rule_only'], people: { u_whole: ['rr_reader'], u_ruled: ['rr_ruled_reader'] },
    });
    expect(ruleNotices(answer)).toEqual([
      { code: 'record_rule_lifted', params: { object: 'rr_task', permissionSets: ['rr_rule_only'], people: 1 } },
      { code: 'record_rules_changed', params: { object: 'rr_task', permissionSets: ['rr_rule_only'], people: 1 } },
    ]);
    expect(person(answer, 'u_whole')).toMatchObject({
      changed: true, gained: { recordRules: [{ object: 'rr_task', permissionSets: ['rr_rule_only'] }] },
    });
    expect(person(answer, 'u_ruled')).toMatchObject({
      changed: true, lost: { recordRules: [{ object: 'rr_task', permissionSets: ['rr_rule_only'] }] },
    });
    expect(person(answer, 'u_ruled').gained).not.toHaveProperty('recordRules');
  });

  it('one rule in place of another may hide some records and show others', async () => {
    const answer = await judge({ sets: ['rr_ruled_reader'], remove: ['rr_ruled_reader'], add: ['rr_contributor'], people: { u_swapped: [] } });
    expect(ruleNotices(answer)).toEqual([
      { code: 'record_rules_changed', params: { object: 'rr_task', permissionSets: ['rr_ruled_reader'], people: 1 } },
    ]);
    expect(person(answer, 'u_swapped')).toMatchObject({
      lost: { recordRules: [{ object: 'rr_task', permissionSets: ['rr_ruled_reader'] }] },
      gained: { recordRules: [{ object: 'rr_task', permissionSets: ['rr_contributor'] }] },
    });
  });

  it('the same predicate carried by another set is no change', async () => {
    for (const change of [{ add: ['rr_contributor'] }, { sets: ['rr_contributor'], remove: ['rr_contributor'] }]) {
      const answer = await judge({ ...change, people: { u_same: ['rr_reader', 'rr_rule_only'] } });
      expect(ruleNotices(answer)).toEqual([]);
      expect(person(answer, 'u_same').changed).toBe(false);
    }
  });

  it('taking the read away with the rule is the object line\'s loss, not a lifted rule', async () => {
    const answer = await judge({ sets: ['rr_contributor'], remove: ['rr_contributor'], people: { u_plain: [] } });
    expect(ruleNotices(answer)).toEqual([]);
    expect(person(answer, 'u_plain').lost.objects).toEqual([{ object: 'rr_task', cells: ['allowRead'] }]);
  });

  it.each([
    ['a rule for every operation', 'rr_all_ops', ['rr_task']],
    ['a rule for a position the person holds', 'rr_own_position', ['rr_task']],
    ['a rule written for every object', 'rr_every_object', ['*']],
    ['a rule switched off', 'rr_disabled', []],
    ['a rule for writes', 'rr_write_only', []],
    ['a rule that only checks what is written', 'rr_check_only', []],
    ['a rule for a position the person does not hold', 'rr_other_position', []],
  ])('%s', async (_what, set, objects) => {
    const answer = await judge({ add: [set], people: { u_whole: ['rr_reader'] } });
    expect(ruleNotices(answer).map((n) => n.params.object)).toEqual(objects);
    expect(answer.total).toBe(objects.length === 0 ? 0 : 1);
  });

  it('View All reads past the rules of a private object, and of no other', async () => {
    const answer = await judge({ add: ['rr_contributor', 'rr_private_rule'], people: { u_view_all: ['rr_view_all'] } });
    expect(ruleNotices(answer).map((n) => n.params.object)).toEqual(['rr_task']);
  });

  /** What a change says about an object that declares a default row scope, which applies while the held sets are silent. */
  const scoped = async (input: { sets?: string[]; add?: string[]; remove?: string[] }) => {
    const answer = await judge({ ...input, people: { u_scoped: ['rr_scoped_reader'] } });
    const { lost, gained } = person(answer, 'u_scoped');
    return { notices: ruleNotices(answer).map((n) => [n.code, n.params.permissionSets]), lost: lost.recordRules, gained: gained.recordRules };
  };
  const by = (set: string) => [{ object: 'rr_scoped', permissionSets: [set] }];

  it('a rule replaces the object\'s default row scope, and gives way to it', async () => {
    const swapped = { notices: [['record_rules_changed', ['rr_scoped_rule']]], lost: by('rr_scoped_rule'), gained: by('rr_scoped_rule') };
    expect(await scoped({ add: ['rr_scoped_rule'] })).toEqual(swapped);
    expect(await scoped({ sets: ['rr_scoped_rule'], remove: ['rr_scoped_rule'] })).toEqual(swapped);
  });

  it('a rule that only checks writes silences the default row scope, and taking it off brings the scope back', async () => {
    expect(await scoped({ add: ['rr_scoped_check'] })).toEqual({ notices: [], lost: undefined, gained: by('rr_scoped_check') });
    expect(await scoped({ sets: ['rr_scoped_check'], remove: ['rr_scoped_check'] }))
      .toEqual({ notices: [['record_rules_changed', ['rr_scoped_check']]], lost: by('rr_scoped_check'), gained: undefined });
  });
});

/**
 * The object's own `requiredPermissions` (ADR-0066 D3) are asked of each
 * person: a verb they refuse is not reported as given by the edited grant.
 */
describe('computeAccessImpact: a capability the object requires', () => {
  const ORG = 'org_required_caps';
  const CAP = 'manage_platform_settings';
  const SCHEMAS: Record<string, any> = {
    sys_sso_provider: { name: 'sys_sso_provider', requiredPermissions: [CAP] },
    qa_purgeable: { name: 'qa_purgeable', requiredPermissions: { delete: [CAP] } },
    qa_open: { name: 'qa_open' },
    qa_order: { name: 'qa_order' },
    qa_line: { name: 'qa_line', sharingModel: 'controlled_by_parent', fields: { order: { type: 'master_detail', required: true, reference: 'qa_order' } } },
    // A name like any other: no word stands for "no master".
    none: { name: 'none' },
    qa_none_line: { name: 'qa_none_line', sharingModel: 'controlled_by_parent', fields: { master: { type: 'master_detail', required: true, reference: 'none' } } },
    qa_note: { name: 'qa_note' },
    qa_reply: { name: 'qa_reply', access: { default: 'private' }, sharingModel: 'controlled_by_parent', fields: { note: { type: 'master_detail', required: true, reference: 'qa_note' } } },
    qa_part: { name: 'qa_part', sharingModel: 'controlled_by_parent', fields: { line: { type: 'master_detail', required: true, reference: 'qa_line' } } },
  };
  const SUPER = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true };
  const MEMBER = { name: 'caps_member', objects: { qa_open: { allowRead: true } } };
  const ADMIN = { name: 'caps_admin', objects: { '*': SUPER }, systemPermissions: [CAP] };
  // Modify All stated on the object itself, and nothing beside it.
  const OWNER = { name: 'caps_owner', objects: { qa_purgeable: { modifyAllRecords: true } }, systemPermissions: [CAP] };
  const DELETES = { name: 'caps_deletes', objects: { qa_order: { allowRead: true, allowDelete: true } } };
  const DELETES_BOTH = { name: 'caps_deletes_both', objects: { qa_order: { allowRead: true, allowDelete: true, allowDeleteOwn: true } } };
  const OWN_ONLY = { name: 'caps_own_only', objects: { qa_order: { allowRead: true, allowDeleteOwn: true } } };
  const definitions = { permissions: [MEMBER, ADMIN, OWNER, DELETES, DELETES_BOTH, OWN_ONLY], positions: [] };

  async function impact(set: Record<string, any>, after: Record<string, any>) {
    // The set as the edit finds it, which may differ from the declared one of its name.
    const permissions: Record<string, any>[] = definitions.permissions.map((d) => (d.name === set.name ? set : d));
    const byName = new Map(permissions.map((d) => [d.name, d] as const));
    const recording = makeRecordingQl({
      sys_user: [{ id: 'u_caps', name: 'u_caps', email: 'u_caps@example.com' }],
      sys_member: [{ id: 'm_caps', user_id: 'u_caps', organization_id: ORG, role: 'member' }],
      sys_user_position: [],
      sys_position: [],
      sys_position_permission_set: [],
      sys_user_permission_set: [{ id: 'ups_caps', user_id: 'u_caps', permission_set: set.name, organization_id: ORG }],
      sys_permission_set: [],
      sys_metadata_activation: [],
    });
    const ql: any = bindStaticSecurityCatalog(recording, { ...definitions, permissions });
    ql.registry = { ...ql.registry, getAllObjects: () => Object.values(SCHEMAS), getObject: (name: string) => SCHEMAS[name] };
    const answer = await computeAccessImpact({
      ql, tenantId: ORG, limit: 50, offset: 0,
      resolveSets: async (ctx: Record<string, any>) => (ctx.permissions as string[]).map((n) => byName.get(n)).filter((d) => d !== undefined),
      plan: { kind: 'permission_set', name: set.name, packageId: null, before: set, after },
    });
    return answer.people.find((p) => p.userId === 'u_caps')!;
  }

  it('a read grant on an object whose capability the person lacks gives them nothing', async () => {
    const grant = { ...MEMBER, objects: { ...MEMBER.objects, sys_sso_provider: { allowRead: true } } };
    expect(await impact(MEMBER, grant)).toMatchObject({ changed: false, gained: { objects: [] }, lost: { objects: [] } });
    // CONTROL: the same edit with the capability gives the read.
    expect(await impact(MEMBER, { ...grant, systemPermissions: [CAP] })).toMatchObject({
      changed: true, gained: { objects: [{ object: 'sys_sso_provider', cells: ['allowRead'] }], systemPermissions: [CAP] },
    });
  });

  it('taking the capability from a Modify All holder names the objects it gated, and no other', async () => {
    const person = await impact(ADMIN, { ...ADMIN, systemPermissions: [] });
    expect(person.lost.systemPermissions).toEqual([CAP]);
    const lost = Object.fromEntries(person.lost.objects.map((o) => [o.object, o.cells]));
    expect(Object.keys(lost).sort()).toEqual(['qa_purgeable', 'sys_sso_provider']);
    expect(lost.sys_sso_provider).toEqual(expect.arrayContaining(['allowRead', 'allowCreate', 'allowEdit', 'allowDelete']));
    // [ADR-0148 D2] Deleting every record holds deleting one's own.
    expect(lost.qa_purgeable).toEqual(['allowDelete', 'allowDeleteOwn']);
    expect(person.gained.objects).toEqual([]);
  });

  it('Modify All lowered to the cells it still gives is no gain, and raised back is no loss', async () => {
    const without = { ...OWNER, systemPermissions: [] };
    const taken = await impact(OWNER, without);
    expect(taken.lost.objects).toEqual([{ object: 'qa_purgeable', cells: ['modifyAllRecords'] }]);
    expect(taken.gained.objects).toEqual([]);
    definitions.permissions[2] = without as typeof OWNER;
    try {
      const given = await impact(without, OWNER);
      expect(given.gained.objects).toEqual([{ object: 'qa_purgeable', cells: ['modifyAllRecords'] }]);
      expect(given.lost.objects).toEqual([]);
    } finally {
      definitions.permissions[2] = OWNER;
    }
  });

  // [ADR-0148 D2] Beside `allowDelete` the key still gives the person their own record's lines.
  const EVERY = [{ object: 'qa_order', cells: ['allowDelete'] }];
  const OWN = [{ object: 'qa_order', cells: ['allowDeleteOwn'] }];
  const change = async (before: Record<string, any>, after: Record<string, any>) => {
    const { changed, gained, lost } = await impact(before, { ...before, objects: after });
    return { changed, gained: gained.objects, lost: lost.objects };
  };

  it('the own-record delete added to a person who deletes every record is a gain, and taken from them a loss', async () => {
    expect(await change(DELETES, DELETES_BOTH.objects)).toEqual({ changed: true, gained: OWN, lost: [] });
    expect(await change(DELETES_BOTH, DELETES.objects)).toEqual({ changed: true, gained: [], lost: OWN });
  });

  it('it is listed too where the delete of every record comes or goes with it', async () => {
    expect(await change(OWN_ONLY, DELETES.objects)).toEqual({ changed: true, gained: EVERY, lost: OWN });
    expect(await change(DELETES, OWN_ONLY.objects)).toEqual({ changed: true, gained: OWN, lost: EVERY });
    // CONTROL: kept beside the delete of every record, it is no change.
    expect(await change(OWN_ONLY, DELETES_BOTH.objects)).toEqual({ changed: true, gained: EVERY, lost: [] });
  });

  it('it changes nothing for a person whose own grants delete every line, at every level', async () => {
    const lines = { qa_line: { allowRead: true, allowDelete: true }, qa_part: { allowRead: true, allowDelete: true } };
    const beside = (...objects: Record<string, any>[]) => ({ ...DELETES, objects: Object.assign({}, DELETES.objects, ...objects) });
    const nothing = { changed: false, gained: [], lost: [] };
    expect(await change(beside(lines), { ...lines, ...DELETES_BOTH.objects })).toEqual(nothing);
    const { qa_part: _part, ...level } = lines;
    expect(await change(beside(level), { ...level, ...DELETES_BOTH.objects }), 'a line of a line is one').toEqual({ changed: true, gained: OWN, lost: [] });
    const none = (own: object) => ({ none: { allowRead: true, allowDelete: true, ...own } });
    expect((await change(beside(none({})), { ...DELETES.objects, ...none({ allowDeleteOwn: true }) })).gained).toEqual([{ object: 'none', cells: ['allowDeleteOwn'] }]);
    // An object without details has no line to give.
    const open = (own: object) => ({ qa_open: { allowRead: true, allowDelete: true, ...own } });
    expect(await change(beside(open({})), { ...DELETES.objects, ...open({ allowDeleteOwn: true }) })).toEqual(nothing);
  });

  it('a private line is deleted by no plain wildcard, and by a super-user one', async () => {
    const plain = { allowRead: true, allowDelete: true };
    const own = (wild: object, note: object = wild) => ({ '*': wild, qa_note: { ...note, allowDeleteOwn: true } });
    const OWN_NOTE = [{ object: 'qa_note', cells: ['allowDeleteOwn'] }];
    expect(await change({ ...DELETES, objects: { '*': plain, qa_note: plain } }, own(plain))).toEqual({ changed: true, gained: OWN_NOTE, lost: [] });
    expect(await change({ ...DELETES, objects: own(plain) }, { '*': plain, qa_note: plain })).toEqual({ changed: true, gained: [], lost: OWN_NOTE });
    expect(await change({ ...DELETES, objects: { '*': SUPER, qa_note: SUPER } }, own(SUPER))).toEqual({ changed: false, gained: [], lost: [] });
  });

  it('nor for Modify All on every object, unless the set\'s own entry for a line withholds it', async () => {
    const admin = (own: object, more: object = {}) => ({ '*': SUPER, qa_order: { ...SUPER, ...own }, ...more });
    const line = { qa_line: { allowRead: true } };
    expect(await change({ ...ADMIN, objects: admin({}) }, admin({ allowDeleteOwn: true }))).toEqual({ changed: false, gained: [], lost: [] });
    expect((await change({ ...ADMIN, objects: admin({}, line) }, admin({ allowDeleteOwn: true }, line))).gained).toEqual(OWN);
    expect((await change({ ...ADMIN, objects: admin({ allowDeleteOwn: true }, line) }, admin({}, line))).lost).toEqual(OWN);
  });
});
