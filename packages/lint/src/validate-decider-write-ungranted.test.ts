// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `flow-decider-write-ungranted`: a record write of an approval flow that the
 * person it runs as may not make. Over whole stacks (the three CLI commands),
 * and at the save door on a `flow` and on a `permission` write.
 */

import { describe, expect, it } from 'vitest';
import { REFERENCE_INTEGRITY_RULES } from './reference-integrity-suite.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { findingUserMessage } from './finding-user-text.js';
import { FLOW_DECIDER_WRITE_UNGRANTED, validateDeciderWriteUngranted } from './validate-decider-write-ungranted.js';

type AnyRec = Record<string, unknown>;

const REQUEST: AnyRec = {
  name: 'purchase_request',
  label: 'Purchase request',
  fields: {
    name: { type: 'text', label: 'Title' },
    amount: { type: 'currency', label: 'Amount' },
    status: { type: 'text', label: 'Status' },
  },
};
const LEDGER: AnyRec = { name: 'ledger_entry', label: 'Ledger entry', fields: { note: { type: 'text', label: 'Note' } } };

const set = (name: string, grant: AnyRec, over: AnyRec = {}): AnyRec => ({
  name, label: `${name} set`, objects: { purchase_request: grant }, ...over,
});
const READ = { allowRead: true };
const EDIT = { allowRead: true, allowEdit: true };
const OWN = { allowRead: true, allowCreate: true, allowEdit: true };
const position = (name: string, ...permissionSets: string[]): AnyRec => ({ name, label: `${name} position`, permissionSets });

const update = (id: string, fields: AnyRec = { status: id }, objectName = 'purchase_request'): AnyRec => ({
  id, type: 'update_record', label: `Set ${id}`, config: { objectName, filter: { id: 'x' }, fields },
});
const approval = (id: string, ...approvers: AnyRec[]): AnyRec => ({ id, type: 'approval', label: `${id} approval`, config: { approvers } });
const holders = (value: string): AnyRec => ({ type: 'position', value });

/** start → in_approval → manager → (over the limit) finance → approved; under it, straight to approved. */
function purchaseFlow(over: AnyRec = {}, finance: AnyRec[] = [holders('finance')]): AnyRec {
  return {
    name: 'purchase_approval',
    label: 'Purchase approval',
    type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'purchase_request', triggerType: 'record-after-create' } },
      update('in_approval'),
      approval('manager', holders('manager')),
      { id: 'big', type: 'decision', label: 'Over the limit?' },
      approval('finance', ...finance),
      update('approved'),
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      ['start', 'in_approval'], ['in_approval', 'manager'], ['manager', 'big'], ['big', 'finance'],
      ['big', 'approved'], ['finance', 'approved'], ['approved', 'end'],
    ].map(([source, target], i) => ({ id: `e${i}`, source, target })),
    ...over,
  };
}

/** A member who may create and edit, a manager who may edit, and finance who may only read. */
const purchasing = (over: AnyRec = {}): AnyRec => ({
  objects: [REQUEST, LEDGER],
  permissions: [set('member', OWN), set('managing', EDIT), set('finance_read', READ)],
  positions: [position('member', 'member'), position('manager', 'managing'), position('finance', 'finance_read')],
  flows: [purchaseFlow()],
  ...over,
});

const run = (stack: AnyRec) => validateDeciderWriteUngranted(stack);

describe('steps after an approval run as the approver', () => {
  it('names the step, the approval, the position and Run as, when finance may only read', () => {
    const findings = run(purchasing());
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: FLOW_DECIDER_WRITE_UNGRANTED,
      where: 'flow "purchase_approval" › node "Set approved"',
      path: 'flows[0].nodes[5]',
    });
    expect(findings[0]!.message).toContain('the approver of "finance approval" (position "finance")');
    expect(findings[0]!.hint).toContain("runAs: 'system'");
    const text = findingUserMessage(findings[0]!, ['en'])!;
    for (const name of ['Set approved', 'Purchase approval', 'finance approval', 'finance position', 'Purchase request', 'Run as']) {
      expect(text).toContain(name);
    }
  });

  it('says nothing when every approver may edit the object', () => {
    expect(run(purchasing({ positions: [position('member', 'member'), position('manager', 'managing'), position('finance', 'managing')] }))).toEqual([]);
  });

  it('says nothing when the flow runs as the system', () => {
    expect(run(purchasing({ flows: [purchaseFlow({ runAs: 'system' })] }))).toEqual([]);
  });

  it('reports each approver the write is refused for', () => {
    const findings = run(purchasing({ positions: [position('member', 'member'), position('manager', 'finance_read'), position('finance', 'finance_read')] }));
    expect(findings.map((f) => f.userTextParams.step).sort()).toEqual(['finance approval', 'manager approval']);
  });

  it('merges the sets of a position, and those of everyone, as the runtime does', () => {
    const both = purchasing({ positions: [position('manager', 'managing'), position('finance', 'finance_read', 'managing')] });
    expect(run(both)).toEqual([]);
    const everyone = purchasing({ positions: [position('manager', 'managing'), position('finance', 'finance_read'), position('everyone', 'managing')] });
    expect(run(everyone)).toEqual([]);
  });

  it('counts a wildcard grant, which an explicit row for the object overrides', () => {
    const wide = { name: 'wide', objects: { '*': { allowRead: true, allowEdit: true } } };
    const at = (row: AnyRec) => purchasing({
      permissions: [set('member', OWN), set('managing', EDIT), row],
      positions: [position('manager', 'managing'), position('finance', 'wide')],
    });
    expect(run(at(wide))).toEqual([]);
    expect(run(at({ ...wide, objects: { ...wide.objects, purchase_request: READ } }))).toHaveLength(1);
  });

  it('reports a field no set of the approver opens, and not one that a second set opens', () => {
    const closed = set('finance_edit', EDIT, { fields: { 'purchase_request.status': { readable: true, editable: false } } });
    const stack = (...sets: string[]) => purchasing({
      permissions: [set('member', OWN), set('managing', EDIT), closed, set('opens', READ, { fields: { 'purchase_request.status': { readable: true, editable: true } } })],
      positions: [position('manager', 'managing'), position('finance', ...sets)],
    });
    const [finding, ...rest] = run(stack('finance_edit'));
    expect(rest).toEqual([]);
    expect(finding!.message).toContain('edit field "status" of "purchase_request"');
    expect(finding!.userTextParams.field).toBe('Status');
    expect(run(stack('finance_edit', 'opens'))).toEqual([]);
  });

  it('judges a create of another object, and a write inside a region', () => {
    const inLoop = purchaseFlow();
    (inLoop.nodes as AnyRec[])[5] = {
      id: 'approved', type: 'loop', label: 'Each line',
      config: { collection: 'lines', body: { nodes: [{ id: 'post', type: 'create_record', label: 'Post', config: { objectName: 'ledger_entry', fields: { note: 'x' } } }], edges: [] } },
    };
    const findings = run(purchasing({ flows: [inLoop] }));
    expect(findings.map((f) => f.userTextParams.step).sort()).toEqual(['finance approval', 'manager approval']);
    expect(findings[0]!.hint).toContain('allowCreate');
    expect(findings[0]!.where).toContain('loop "Each line"');
  });
});

describe('an approver the metadata does not resolve', () => {
  const user = [{ type: 'user', value: 'u1' }];

  it('is reported only when no set that reads the object allows the write', () => {
    expect(run(purchasing({ flows: [purchaseFlow({}, user)] }))).toEqual([]);
    const findings = run(purchasing({
      permissions: [set('member', { allowRead: true, allowCreate: true }), set('finance_read', READ)],
      positions: [],
      flows: [purchaseFlow({}, user)],
    })).filter((f) => f.userTextParams.actor === 'approver-anyone');
    expect(findings).toHaveLength(1);
    expect(findings[0]!.userTextParams).toMatchObject({ step: 'finance approval', person: '' });
  });

  it('reads a position that names no set, or is not in the stack, the same way', () => {
    const readers = { permissions: [set('member', { allowRead: true, allowCreate: true }), set('finance_read', READ)] };
    for (const finance of [[position('finance')], []]) {
      expect(run(purchasing({ positions: [position('manager', 'managing'), ...finance] }))).toEqual([]);
      const findings = run(purchasing({ ...readers, positions: [position('member', 'member'), ...finance] }));
      expect(findings.filter((f) => f.userTextParams.step === 'finance approval').map((f) => f.userTextParams.actor)).toEqual(['approver-position']);
    }
  });

  it('is silent for a position that names a set this stack does not hold, which could grant anything', () => {
    const permissions = [set('member', { allowRead: true, allowCreate: true }), set('finance_read', READ)];
    const flows = [{ ...purchaseFlow(), nodes: (purchaseFlow().nodes as AnyRec[]).filter((n) => n.id !== 'in_approval'),
      edges: [['start', 'finance'], ['finance', 'approved'], ['approved', 'end']].map(([source, target], i) => ({ id: `e${i}`, source, target })) }];
    const positions = [position('member', 'member'), position('finance', 'finance_read', 'elsewhere')];
    expect(run(purchasing({ permissions, positions, flows }))).toEqual([]);
    expect(run(purchasing({ permissions, positions: [position('member', 'member'), position('finance', 'finance_read')], flows }))).toHaveLength(1);
    // Nor is anybody judged when what everybody holds is not all here.
    expect(run(purchasing({ permissions, flows, positions: [position('finance', 'finance_read'), position('everyone', 'elsewhere')] }))).toEqual([]);
  });

  it('does not count the platform\'s own administrator and assistant sets', () => {
    const everything = { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } };
    const stack = purchasing({
      permissions: [
        set('finance_read', READ),
        ...['admin_full_access', 'organization_admin', 'organization_admin_no_bypass', 'mcp_agent_data_write'].map((name) => ({ name, objects: everything })),
      ],
      positions: [],
      flows: [purchaseFlow({}, user)],
    });
    expect(run(stack).map((f) => f.userTextParams.step).sort()).toEqual(['finance approval', 'manager approval']);
  });

  it('is not judged when they administer the organization or the platform', () => {
    for (const type of ['org_membership_level', 'role', 'platform_admin']) {
      const only = purchaseFlow({}, [{ type, value: 'owner' }]);
      const stack = purchasing({ permissions: [set('finance_read', READ), set('managing', EDIT)], flows: [only] });
      expect(run(stack), type).toEqual([]);
    }
  });
});

describe('steps before the first approval run as the person who starts the flow', () => {
  const lockedStatus = { fields: { 'purchase_request.status': { readable: true, editable: false } } };
  const locked = (over: AnyRec = {}) => purchasing({
    permissions: [set('member', OWN, lockedStatus), set('managing', EDIT)],
    positions: [position('member', 'member'), position('manager', 'managing'), position('finance', 'managing')],
    ...over,
  });

  it('names the position whose sets start the flow and may not edit the field', () => {
    const findings = run(locked());
    expect(findings).toHaveLength(1);
    expect(findings[0]!.userTextParams).toMatchObject({ node: 'Set in_approval', actor: 'submitter-position', person: 'member position', field: 'Status' });
  });

  it('names the set itself when no position gives it', () => {
    const findings = run(locked({ positions: [position('manager', 'managing'), position('finance', 'managing')] }));
    expect(findings.map((f) => f.userTextParams.actor)).toEqual(['submitter-set']);
    expect(findings[0]!.userTextParams.person).toBe('member set');
  });

  it('does not judge a set on its own when a position it cannot read whole gives it', () => {
    const positions = [position('member', 'member', 'elsewhere'), position('manager', 'managing'), position('finance', 'managing')];
    expect(run(locked({ positions }))).toEqual([]);
  });

  it('judges an update-started flow for the people who may edit, and not for the readers', () => {
    const flow = purchaseFlow();
    ((flow.nodes as AnyRec[])[0]!.config as AnyRec).triggerType = 'record-after-update';
    const stack = locked({ permissions: [set('member', EDIT, lockedStatus), set('managing', EDIT), set('reads', READ)], flows: [flow] });
    expect(run(stack).map((f) => f.userTextParams.person)).toEqual(['member position']);
  });

  it('does not judge them on a flow no record change starts, whose approver is offered no elevation', () => {
    const flow = purchaseFlow();
    (flow.nodes as AnyRec[])[0]!.config = {};
    expect(run(locked({ flows: [flow] }))).toEqual([]);
    const findings = run(purchasing({ flows: [flow] }));
    expect(findings).toHaveLength(1);
    expect(findings[0]!.hint).not.toContain('runAs');
    expect(findings[0]!.userTextParams.remedy).toBe('grant');
  });

  it('does not judge the steps after a sent-back request, up to the next approval', () => {
    const flow = purchaseFlow();
    (flow.nodes as AnyRec[]).push({ id: 'back', type: 'approval_revise', label: 'Send back' }, update('resent'));
    (flow.edges as AnyRec[]).push(
      { id: 'r1', source: 'manager', target: 'back', label: 'revise' },
      { id: 'r2', source: 'back', target: 'resent' },
      { id: 'r3', source: 'resent', target: 'manager', type: 'back' },
    );
    expect(run(locked({ flows: [flow] })).map((f) => f.userTextParams.node)).toEqual(['Set in_approval']);
  });
});

describe('what everybody holds', () => {
  const lockedStatus = { fields: { 'purchase_request.status': { readable: true, editable: false } } };
  const openStatus = { fields: { 'purchase_request.status': { readable: true, editable: true } } };
  /** The two spellings: the app's default set (the CLI's stack), and the platform's position (the save door). */
  const asDefault = (row: AnyRec, ...positions: AnyRec[]) => ({ row: { ...row, isDefault: true }, positions });
  const asPosition = (row: AnyRec, ...positions: AnyRec[]) => ({ row, positions: [...positions, position('everyone', String(row.name))] });

  it.each([['an isDefault set', asDefault], ['the everyone position', asPosition]] as const)(
    'counts for an approver, by position or not: %s', (_name, given) => {
      const { row, positions } = given(set('all_staff', OWN), position('manager', 'finance_read'), position('finance', 'finance_read'));
      const stack = { permissions: [row, set('finance_read', READ)], positions };
      expect(run(purchasing(stack))).toEqual([]);
      expect(run(purchasing({ ...stack, flows: [purchaseFlow({}, [{ type: 'user', value: 'u1' }])] }))).toEqual([]);
    });

  it.each([['an isDefault set', asDefault], ['the everyone position', asPosition]] as const)(
    'names everybody as the starter, once, though a position opens the field: %s', (_name, given) => {
      const { row, positions } = given(set('all_staff', OWN, lockedStatus), position('manager', 'managing'), position('finance', 'managing'), position('clerk', 'reads'));
      const findings = run(purchasing({ permissions: [row, set('managing', EDIT, openStatus), set('reads', READ)], positions }));
      expect(findings.map((f) => [f.userTextParams.node, f.userTextParams.actor, f.userTextParams.field])).toEqual([
        ['Set in_approval', 'submitter-position', 'Status'],
      ]);
      expect(findings[0]!.message).toContain('position "everyone"');
    });

  it('counts the first isDefault set alone, the one the server gives every member', () => {
    const permissions = [set('all_staff', { allowRead: true, allowCreate: true }, { isDefault: true }), set('second', EDIT, { isDefault: true }), set('managing', EDIT)];
    const findings = run(purchasing({ permissions, positions: [position('manager', 'managing'), position('finance', 'managing')] }));
    expect(findings.map((f) => f.userTextParams.person)).toEqual(['everyone']);
  });

  it('an isDefault set is not everybody\'s when the everyone position is there and does not name it', () => {
    const findings = run(purchasing({
      permissions: [set('offered', EDIT, { isDefault: true }), set('member', OWN), set('managing', EDIT), set('finance_read', READ)],
      positions: [position('member', 'member'), position('manager', 'managing'), position('finance', 'finance_read'), position('everyone')],
    }));
    expect(findings.map((f) => f.userTextParams.person)).toEqual(['finance position']);
  });
});

describe('what is left alone', () => {
  it.each<[string, AnyRec]>([
    ['a stack with no permission set', { permissions: [] }],
    ['a flow with no approval', { flows: [{ ...purchaseFlow(), nodes: (purchaseFlow().nodes as AnyRec[]).filter((n) => n.type !== 'approval') }] }],
    ['an object this stack does not hold', { objects: [LEDGER] }],
  ])('%s', (_label, over) => {
    expect(run(purchasing(over))).toEqual([]);
  });

  it('a templated object and a platform object', () => {
    for (const objectName of ['{target}', 'sys_user']) {
      const flow = purchaseFlow();
      (flow.nodes as AnyRec[])[5] = update('approved', { status: 'x' }, objectName);
      expect(run(purchasing({ flows: [flow] })), objectName).toEqual([]);
    }
  });
});

describe('at the save door', () => {
  const ours = <F extends { rule: string }>(fs: readonly F[]): F[] => fs.filter((f) => f.rule === FLOW_DECIDER_WRITE_UNGRANTED);
  const stack = purchasing();
  const context = { objects: stack.objects as AnyRec[], permissions: stack.permissions as AnyRec[] };
  const servedPositions = stack.positions as AnyRec[];

  it('advises on a flow write and never refuses it', () => {
    const result = runRuntimeAuthoringRules({ type: 'flow', item: purchaseFlow(), context, servedPositions });
    expect(ours(result.errors)).toEqual([]);
    expect(ours(result.advisories).map((f) => f.path)).toEqual(['flows[0].nodes[5]']);
  });

  it('reads a position as unresolved when the host states none', () => {
    const result = runRuntimeAuthoringRules({ type: 'flow', item: purchaseFlow(), context });
    expect(ours(result.advisories)).toEqual([]);
  });

  it('advises on the permission-set write that closes a field a live flow sets, by the flow\'s name', () => {
    const live = { ...context, flows: [purchaseFlow({}, [holders('manager')])] };
    const item = set('member', OWN, { fields: { 'purchase_request.status': { readable: true, editable: false } } });
    const result = runRuntimeAuthoringRules({ type: 'permission', item, context: live, servedPositions });
    expect(ours(result.errors)).toEqual([]);
    expect(ours(result.advisories).map((f) => f.path)).toEqual(['flows.purchase_approval.nodes[1]']);
  });

  it('advises on the permission-set write that takes edit away from an approver', () => {
    const editing = [set('member', OWN), set('managing', EDIT), set('finance_read', EDIT)];
    const result = runRuntimeAuthoringRules({
      type: 'permission', item: set('finance_read', READ), servedPositions,
      context: { ...context, permissions: editing, flows: [purchaseFlow()] },
    });
    expect(ours(result.advisories).map((f) => f.userTextParams?.person)).toEqual(['finance position']);
  });

  it('advises on it when no other set allows the write either, for a position and for a manager', () => {
    const asking = set('member', { allowRead: true, allowCreate: true });
    const steps = [['start', 'finance'], ['finance', 'approved'], ['approved', 'end']].map(([source, target], i) => ({ id: `e${i}`, source, target }));
    for (const [approver, actor] of [[holders('finance'), 'approver-position'], [{ type: 'manager' }, 'approver-anyone']] as const) {
      const flow = purchaseFlow({ edges: steps }, [approver]);
      const write = (item: AnyRec, live: AnyRec) => ours(runRuntimeAuthoringRules({
        type: 'permission', item, servedPositions: [position('member', 'member'), position('finance', 'finance')],
        context: { ...context, permissions: [asking, live], flows: [flow] },
      }).advisories).map((f) => f.userTextParams?.actor);
      expect(write(set('finance', READ), set('finance', EDIT)), actor).toEqual([actor]);
      expect(write(set('finance', READ, { label: 'Renamed' }), set('finance', READ)), actor).toEqual([]);
      expect(write(set('finance', EDIT), set('finance', READ)), actor).toEqual([]);
    }
  });

  it('does not charge a permission-set write with what already stood, nor another set\'s write', () => {
    const live = { ...context, flows: [purchaseFlow()] };
    for (const item of [set('finance_read', READ, { label: 'Renamed' }), set('managing', EDIT, { label: 'Renamed' }), set('fresh', READ)]) {
      const result = runRuntimeAuthoringRules({ type: 'permission', item, context: live, servedPositions });
      expect(ours([...result.errors, ...result.advisories]), String(item.name)).toEqual([]);
    }
  });
});

describe('wiring', () => {
  it('is a suite member on flow and permission writes, with its explanation', () => {
    expect(REFERENCE_INTEGRITY_RULES.find((r) => r.name === 'validateDeciderWriteUngranted'))
      .toMatchObject({ runtimeTypes: ['flow', 'permission'], subjects: ['flows'] });
    expect(explainRule(FLOW_DECIDER_WRITE_UNGRANTED)?.paragraphs.join(' ')).toContain('Run as in Studio');
  });
});
