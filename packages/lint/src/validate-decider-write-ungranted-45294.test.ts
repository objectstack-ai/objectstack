// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45294] `flow-decider-write-ungranted` over positions an administrator
 * changed in Setup, and over an app of several packages, which is judged once
 * and as a whole.
 */

import { describe, expect, it } from 'vitest';
import { explainRule } from './rule-explanations.js';
import { addedDeciderWriteFindings, FLOW_DECIDER_WRITE_UNGRANTED, validateDeciderWriteUngranted } from './validate-decider-write-ungranted.js';

type AnyRec = Record<string, unknown>;

const REQUEST: AnyRec = {
  name: 'purchase_request', label: 'Purchase request', fields: { status: { type: 'text', label: 'Status' } },
};
const READ = { allowRead: true };
const EDIT = { allowRead: true, allowEdit: true };
const set = (name: string, grant: AnyRec, over: AnyRec = {}): AnyRec => ({ name, label: name, objects: { purchase_request: grant }, ...over });
const position = (name: string, permissionSets: string[], over: AnyRec = {}): AnyRec => ({ name, label: name, permissionSets, ...over });

/** start → finance approval → Set approved. Nobody starts it from a record, so only the approver is judged. */
const approvalFlow = (name = 'purchase_approval', approver: AnyRec = { type: 'position', value: 'finance' }): AnyRec => ({
  name, label: name, type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: {} },
    { id: 'ask', type: 'approval', label: 'Ask', config: { approvers: [approver] } },
    { id: 'done', type: 'update_record', label: 'Done', config: { objectName: 'purchase_request', fields: { status: 'approved' } } },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'done' }],
});

const run = (stack: AnyRec) => validateDeciderWriteUngranted(stack);
const at = (stack: AnyRec) => run(stack).map((f) => f.path);

describe('a position changed in Setup', () => {
  const stack = (finance: AnyRec): AnyRec => ({
    objects: [REQUEST], flows: [approvalFlow()], permissions: [set('member', READ), set('editing', EDIT)],
    positions: [position('everyone', ['member']), finance],
  });

  it('is reported when Setup took its only set away, although another set allows the write', () => {
    for (const status of ['adjusted', 'unreadable']) {
      const findings = run(stack(position('finance', [], { _adjustment: { status } })));
      expect(findings.map((f) => f.path), status).toEqual(['flows[0].nodes[2]']);
      expect(findings[0]!.userTextParams.person, status).toBe('finance');
    }
  });

  it('still says nothing about its holders when its author named no set', () => {
    expect(at(stack(position('finance', [])))).toEqual([]);
  });
});

describe('an app of several packages is judged once, as a whole', () => {
  const core: AnyRec = {
    id: 'com.example.core', objects: [REQUEST],
    permissions: [set('core_member', EDIT, { isDefault: true })], positions: [position('finance', ['core_read'])],
  };
  core.permissions = [...core.permissions as AnyRec[], set('core_read', READ)];
  const buying: AnyRec = {
    id: 'com.example.buying', flows: [approvalFlow()], permissions: [set('buying_member', READ, { isDefault: true })],
  };
  const packages = [{ manifest: core }, { manifest: buying }];
  const whole = (over: AnyRec = {}): AnyRec => ({
    manifest: { id: 'com.example.buying' }, packages, objects: core.objects, flows: buying.flows, positions: core.positions,
    permissions: [...core.permissions as AnyRec[], ...buying.permissions as AnyRec[]], ...over,
  });
  /** One package's run, as the CLI builds it. */
  const alone = (body: AnyRec): AnyRec => ({ ...body, manifest: body, packages });
  const first = (permissions: AnyRec[]): AnyRec[] => [...permissions].reverse();

  it('by the first default set of the app, not by the default set of the flow\'s package', () => {
    // The app's first default set lets everybody edit.
    expect(at(whole())).toEqual([]);
    // With the other default set first, the approver reads only.
    expect(at(whole({ permissions: first(whole().permissions as AnyRec[]) }))).toEqual(['flows[0].nodes[2]']);
  });

  it('and one package\'s run reports nothing', () => {
    expect(at(alone(buying))).toEqual([]);
    expect(at(alone({ ...buying, objects: [REQUEST], positions: core.positions }))).toEqual([]);
  });

  it('reads what only a package body holds, and a copy at the top level once', () => {
    const readOnly = set('core_member', READ, { isDefault: true });
    const strict = [{ manifest: { ...core, permissions: [readOnly, set('core_read', READ)] } }, { manifest: buying }];
    // A top level with a flow of its own, and no copy of what the bodies hold.
    const own = whole({ packages: strict, objects: [], positions: [], permissions: [], flows: [approvalFlow('own_approval')] });
    expect(at(own)).toEqual(['flows[0].nodes[2]', 'packages[1].manifest.flows[0].nodes[2]']);
    // A top level with a copy of everything.
    const copy = JSON.parse(JSON.stringify(whole({ packages: strict, permissions: [readOnly, set('core_read', READ), set('buying_member', READ)] }))) as AnyRec;
    expect(at(copy)).toEqual(['flows[0].nodes[2]']);
  });
});

describe('what a change of the rights adds', () => {
  /** Whoever creates a request starts the flow, and it writes before the first approval. */
  const started: AnyRec = {
    name: 'purchase_approval', label: 'Purchase approval', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'purchase_request', triggerType: 'record-after-create' } },
      { id: 'mark', type: 'update_record', label: 'Mark', config: { objectName: 'purchase_request', fields: { status: 'pending' } } },
      { id: 'ask', type: 'approval', label: 'Ask', config: { approvers: [{ type: 'position', value: 'chief' }] } },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'mark' }, { id: 'e2', source: 'mark', target: 'ask' }],
  };
  const CREATE = { allowRead: true, allowCreate: true };
  const rights = (member: AnyRec, buying: AnyRec, over: AnyRec = {}): AnyRec => ({
    objects: [REQUEST], flows: [started], permissions: [set('member_set', member), set('buying_set', buying), set('spare_set', EDIT)],
    positions: [position('everyone', ['member_set']), position('buyers', ['buying_set']), position('chief', ['spare_set'])], ...over,
  });
  const added = (before: AnyRec, after: AnyRec) => addedDeciderWriteFindings(before, after).map((f) => f.userTextParams.person);

  it('is nothing at a step everybody was refused at, when a position is named for it afterwards', () => {
    const before = rights(CREATE, CREATE);
    const after = rights(READ, CREATE);
    // The premise: the rule names another person, so the two sentences differ.
    expect(run(before).map((f) => f.userTextParams.person)).toEqual(['everyone']);
    expect(run(after).map((f) => f.userTextParams.person)).toEqual(['buyers']);
    expect(added(before, after)).toEqual([]);
  });

  it('is the step that is refused for one more position, also while everybody stays named', () => {
    // The buyers could edit, and may not any more.
    expect(added(rights(READ, { ...CREATE, allowEdit: true }), rights(READ, CREATE))).toEqual(['buyers']);
    expect(added(rights(CREATE, EDIT), rights(CREATE, READ))).toEqual(['everyone']);
    // The buyers may start the flow, and could not before.
    expect(added(rights(READ, READ), rights(READ, CREATE))).toEqual(['buyers']);
    // Everybody may start it now, not the buyers alone.
    expect(added(rights(READ, CREATE), rights(CREATE, CREATE))).toEqual(['everyone']);
  });

  it('is nothing for a permission set named `everyone`, when another set is new at its step', () => {
    // No position gives either set, so each is named for whoever holds it.
    const holding = (spare: AnyRec): AnyRec => rights(READ, READ, {
      permissions: [set('member_set', READ), set('everyone', CREATE), set('spare_set', spare)],
      positions: [position('everyone', ['member_set']), position('buyers', ['member_set'])],
    });
    const before = holding(READ);
    expect(run(before).map((f) => [f.userTextParams.actor, f.userTextParams.person])).toEqual([['submitter-set', 'everyone']]);
    expect(added(before, holding(CREATE))).toEqual(['spare_set']);
  });

  it('is nothing at a step refused as before, when only a field was closed there', () => {
    const closed = rights(READ, { ...CREATE, allowEdit: true });
    (closed.permissions as AnyRec[])[1]!.fields = { 'purchase_request.status': { readable: true, editable: false } };
    expect(run(closed)).toHaveLength(1);
    expect(added(closed, rights(READ, CREATE))).toEqual([]);
    expect(added(rights(READ, { ...CREATE, allowEdit: true }), closed)).toEqual(['buyers']);
  });

  it('is nothing for a set that a position no longer gives', () => {
    const giving = (sets: string[]): AnyRec => rights(READ, CREATE, {
      positions: [position('everyone', ['member_set']), position('buyers', sets), position('chief', ['spare_set'])],
    });
    expect(run(giving(['buying_set', 'spare_set']))).toEqual([]);
    expect(run(giving(['spare_set'])).map((f) => f.userTextParams.actor)).toEqual(['submitter-set']);
    expect(added(giving(['buying_set', 'spare_set']), giving(['spare_set']))).toEqual([]);
  });
});

describe('what the explanation says', () => {
  const said = explainRule(FLOW_DECIDER_WRITE_UNGRANTED)!.paragraphs.join(' ');
  it('states that Setup\'s changes are read, and that making one warns too', () => {
    expect(said).toContain('read with the changes made to it in Setup');
    expect(said).toContain('Making the change in Setup warns too, about the flows of every package that the change breaks');
    expect(said).not.toContain('is not read');
  });
});

describe('two packages hold a set of one name', () => {
  const started = (): AnyRec => {
    const flow = approvalFlow();
    (flow.nodes as AnyRec[])[0]!.config = { objectName: 'purchase_request', triggerType: 'record-after-update' };
    (flow.nodes as AnyRec[])[1]!.type = 'update_record';
    (flow.nodes as AnyRec[])[1]!.config = { objectName: 'purchase_request', fields: { status: 'sent' } };
    (flow.nodes as AnyRec[]).push({ id: 'late', type: 'approval', label: 'Late', config: { approvers: [] } });
    return flow;
  };
  const closed = (owner: string, editable = false): AnyRec =>
    set('clerk', EDIT, { _packageId: owner, fields: { 'purchase_request.status': { readable: true, editable } } });
  const stack = (...permissions: AnyRec[]): AnyRec => ({ objects: [REQUEST], flows: [started()], permissions, positions: [] });

  it('says once that the holders of a set of the name may not write, and again when a second one may not', () => {
    const both = stack(closed('com.example.a'), closed('com.example.b'));
    expect(at(both)).toEqual(['flows[0].nodes[1]', 'flows[0].nodes[2]']);
    const before = stack(closed('com.example.a'), closed('com.example.b', true));
    expect(at(before)).toEqual(['flows[0].nodes[1]', 'flows[0].nodes[2]']);
    expect(addedDeciderWriteFindings(before, both).map((f) => f.path)).toEqual(['flows[0].nodes[1]', 'flows[0].nodes[2]']);
    expect(addedDeciderWriteFindings(both, before)).toEqual([]);
  });
});
