// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45294] `flow-decider-write-ungranted` over positions an administrator
 * changed in Setup, and over an app of several packages, which is judged once
 * and as a whole.
 */

import { describe, expect, it } from 'vitest';
import { explainRule } from './rule-explanations.js';
import { FLOW_DECIDER_WRITE_UNGRANTED, validateDeciderWriteUngranted } from './validate-decider-write-ungranted.js';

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

describe('what the explanation says', () => {
  const said = explainRule(FLOW_DECIDER_WRITE_UNGRANTED)!.paragraphs.join(' ');
  it('states that Setup\'s changes are read, and that making one warns too', () => {
    expect(said).toContain('read with the changes made to it in Setup');
    expect(said).toContain('Making the change in Setup warns too, about the flows of every package that the change breaks');
    expect(said).not.toContain('is not read');
  });
});
