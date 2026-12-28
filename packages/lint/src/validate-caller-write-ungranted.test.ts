// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validateCallerWriteUngranted as validateUnrecorded,
  ACTION_CALLER_WRITE_UNGRANTED,
} from './validate-caller-write-ungranted.js';
import { REFERENCE_INTEGRITY_RULES, validateReferenceIntegrity } from './reference-integrity-suite.js';
import { explainRule } from './rule-explanations.js';
import * as barrel from './index.js';

// Every direct call records what it fired; the last cases hold each fired
// verdict and fix to one line of at most 200 characters. Run the whole file.
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validate: typeof validateUnrecorded = (...args) => {
  const findings = validateUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

const deal = { name: 'crm_deal', fields: { stage: { type: 'text' } } };
const task = { name: 'crm_task', fields: { subject: { type: 'text' } } };

/** A deal with one declarative update action, plus the given sets. */
const updateStack = (permissions: unknown[], action: Record<string, unknown> = {}) => ({
  objects: [
    {
      ...deal,
      actions: [{ name: 'mark_won', label: 'Mark won', operation: 'update', patch: { stage: 'won' }, ...action }],
    },
  ],
  permissions,
});

const readOnly = { name: 'sales_rep', label: 'Sales Rep', objects: { crm_deal: { allowRead: true } } };

/** A flow action on the deal, naming flow `flow`. */
const flowStack = (flow: Record<string, unknown>, permissions: unknown[], action: Record<string, unknown> = {}) => ({
  objects: [{ ...deal, actions: [{ name: 'close_out', label: 'Close out', type: 'flow', target: 'close_out_flow', ...action }] }, task],
  flows: [{ name: 'close_out_flow', label: 'Close out', type: 'screen', nodes: [], edges: [], ...flow }],
  permissions,
});

const node = (id: string, type: string, config: Record<string, unknown>) => ({ id, type, label: id, config });

describe('validateCallerWriteUngranted · a delete the invoker is granted on their own records only', () => {
  const deleting = (task: Record<string, boolean>, wild: Record<string, boolean> = {}) => validate(flowStack(
    { nodes: [node('rm', 'delete_record', { objectName: 'crm_task', filter: { id: '{x}' } })] },
    [{ name: 'sales_rep', label: 'Sales Rep', objects: { crm_deal: { allowRead: true }, crm_task: task, ...(wild.allowRead ? { '*': wild } : {}) } }],
  ));

  it('is still reported, and the message says for whose records', () => {
    const [finding, ...rest] = deleting({ allowRead: true, allowDeleteOwn: true });
    expect(rest).toEqual([]);
    expect(finding.message).toContain('`allowDeleteOwn`');
    expect(finding.message).not.toContain('its invokers are refused');
    expect(deleting({ allowRead: true })[0].message).toContain('so its invokers are refused');
    expect(deleting({ allowRead: true, allowDelete: true })).toEqual([]);
  });
});

describe('validateCallerWriteUngranted · the declarative update', () => {
  it("warns on an `operation: 'update'` action whose object's only set lacks allowEdit", () => {
    const findings = validate(updateStack([readOnly]));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(ACTION_CALLER_WRITE_UNGRANTED);
    expect(findings[0].path).toBe('objects[0].actions[0].operation');
    expect(findings[0].where).toBe('action "mark_won" on "crm_deal"');
    expect(findings[0].message).toContain('"crm_deal"');
    expect(findings[0].hint).toContain('`allowEdit: true`');
    expect(findings[0].hint).toContain('that reads "crm_deal"');
  });

  it('is quiet when a set grants the verb, through allowEdit or modifyAllRecords', () => {
    for (const grant of [{ allowRead: true, allowEdit: true }, { modifyAllRecords: true }]) {
      expect(validate(updateStack([readOnly, { name: 'p', objects: { crm_deal: grant } }])), JSON.stringify(grant)).toEqual([]);
    }
  });

  it('a script action is elevated and never judged, whatever the sets withhold', () => {
    const stack = {
      objects: [{ ...deal, actions: [{ name: 'win', type: 'script', body: { language: 'js', source: 'await ctx.api.update()' } }] }],
      permissions: [readOnly],
    };
    expect(validate(stack)).toEqual([]);
  });

  it('a stack that declares no permission sets is not judged', () => {
    expect(validate(updateStack([]))).toEqual([]);
  });

  it('a wildcard row counts where the set has no row for the object; an explicit row decides over it', () => {
    expect(validate(updateStack([{ name: 'admin', objects: { '*': { allowRead: true, allowEdit: true } } }]))).toEqual([]);
    const explicit = validate(updateStack([
      { name: 'p', objects: { '*': { allowRead: true, allowEdit: true }, crm_deal: { allowRead: true } } },
    ]));
    expect(explicit.map((f) => f.rule)).toEqual([ACTION_CALLER_WRITE_UNGRANTED]);
  });

  it('a top-level action merged onto its object is reported once, at the authored location', () => {
    const action = { name: 'mark_won', objectName: 'crm_deal', operation: 'update', patch: { stage: 'won' } };
    const findings = validate({
      actions: [action],
      objects: [{ ...deal, actions: [action] }],
      permissions: [readOnly],
    });
    expect(findings.map((f) => f.path)).toEqual(['actions[0].operation']);
  });

  it('a platform-provided object and an object the stack does not define are not judged', () => {
    for (const objectName of ['sys_user', 'crm_elsewhere']) {
      const stack = {
        actions: [{ name: 'touch', objectName, operation: 'update', patch: { a: 1 } }],
        objects: [deal],
        permissions: [{ name: 'p', objects: { [objectName]: { allowRead: true }, crm_deal: { allowRead: true } } }],
      };
      expect(validate(stack), objectName).toEqual([]);
    }
  });
});

describe('validateCallerWriteUngranted · who can invoke', () => {
  const capSet = { name: 'deal_desk', objects: { crm_deal: { allowRead: true } }, systemPermissions: ['close_deals'] };
  const editSet = { name: 'editor', objects: { crm_deal: { allowRead: true, allowEdit: true } } };

  it('with requiredPermissions, only the sets holding every capability count, and the fix names them', () => {
    const findings = validate(updateStack([capSet, editSet], { requiredPermissions: ['close_deals'] }));
    expect(findings).toHaveLength(1);
    expect(findings[0].hint).toContain('that holds close_deals');
  });

  it('is quiet when a set holding the capability grants the verb', () => {
    const both = { ...capSet, objects: { crm_deal: { allowRead: true, allowEdit: true } } };
    expect(validate(updateStack([both], { requiredPermissions: ['close_deals'] }))).toEqual([]);
  });

  it('a set holding only some of the capabilities is not an invoker', () => {
    const partial = { ...editSet, systemPermissions: ['close_deals'] };
    const findings = validate(updateStack([capSet, partial], { requiredPermissions: ['close_deals', 'approve'] }));
    // Nobody holds both: nobody can invoke it, which is not this rule's defect.
    expect(findings).toEqual([]);
    const full = { ...capSet, systemPermissions: ['close_deals', 'approve'] };
    expect(validate(updateStack([full, partial], { requiredPermissions: ['close_deals', 'approve'] }))).toHaveLength(1);
  });

  it('without requiredPermissions, only the sets that read the object invoke it', () => {
    // A set that reads nothing on the deal cannot invoke the action; a set
    // that grants edit is enough on its own (edit folds read).
    expect(validate(updateStack([{ name: 'other', objects: { crm_task: { allowRead: true, allowEdit: true } } }, readOnly]))).toHaveLength(1);
    expect(validate(updateStack([{ name: 'other', objects: { crm_task: { allowRead: true } } }]))).toEqual([]);
  });
});

describe('validateCallerWriteUngranted · flow actions', () => {
  const dealReader = { name: 'sales_rep', objects: { crm_deal: { allowRead: true }, crm_task: { allowRead: true } } };

  it('warns per verb a runAs-user flow performs on an object no invoker grants it on', () => {
    const flow = {
      nodes: [
        node('upd', 'update_record', { objectName: 'crm_deal', filter: { id: '{recordId}' }, fields: { stage: 'closed' } }),
        node('mk', 'create_record', { objectName: 'crm_task', fields: { subject: 'Follow up' } }),
        node('rm', 'delete_record', { objectName: 'crm_task', filter: { id: '{x}' } }),
      ],
    };
    const findings = validate(flowStack(flow, [dealReader]));
    expect(findings.map((f) => f.where)).toEqual([
      'action "close_out" on "crm_deal" › flow "close_out_flow" node "upd"',
      'action "close_out" on "crm_deal" › flow "close_out_flow" node "mk"',
      'action "close_out" on "crm_deal" › flow "close_out_flow" node "rm"',
    ]);
    expect(findings.map((f) => f.path)).toEqual(Array(3).fill('objects[0].actions[0].target'));
    expect(findings.map((f) => f.hint.match(/`(\w+): true`/)?.[1])).toEqual(['allowEdit', 'allowCreate', 'allowDelete']);
  });

  it('the default runAs is user', () => {
    const flow = { nodes: [node('upd', 'update_record', { objectName: 'crm_deal', fields: { stage: 'x' } })] };
    expect(validate(flowStack(flow, [dealReader]))).toHaveLength(1);
    expect(validate(flowStack({ ...flow, runAs: 'user' }, [dealReader]))).toHaveLength(1);
  });

  it("a flow declared runAs: 'system' is elevated and never judged", () => {
    const flow = { runAs: 'system', nodes: [node('upd', 'update_record', { objectName: 'crm_deal', fields: { stage: 'x' } })] };
    expect(validate(flowStack(flow, [dealReader]))).toEqual([]);
  });

  it('a write node nested in a region is judged', () => {
    const flow = {
      nodes: [node('guard', 'try_catch', {
        try: { nodes: [node('upd', 'update_record', { objectName: 'crm_deal', fields: { stage: 'x' } })], edges: [] },
        catch: { nodes: [], edges: [] },
      })],
    };
    expect(validate(flowStack(flow, [dealReader]))).toHaveLength(1);
  });

  it('a flow that carries an approval node is not judged: its later nodes run as the decider', () => {
    const flow = {
      nodes: [
        node('ask', 'approval', { approvers: [{ type: 'user', value: 'u1' }] }),
        node('upd', 'update_record', { objectName: 'crm_deal', fields: { stage: 'x' } }),
      ],
    };
    expect(validate(flowStack(flow, [dealReader]))).toEqual([]);
  });

  it('a templated node object and a flow this stack does not declare are not judged', () => {
    const templated = { nodes: [node('upd', 'update_record', { objectName: '{target}', fields: { a: 1 } })] };
    expect(validate(flowStack(templated, [dealReader]))).toEqual([]);
    const flow = { nodes: [node('upd', 'update_record', { objectName: 'crm_deal', fields: { a: 1 } })] };
    expect(validate(flowStack(flow, [dealReader], { target: 'elsewhere_flow' }))).toEqual([]);
  });

  it("the flow's own requiredPermissions narrow the invokers too", () => {
    const flow = {
      requiredPermissions: ['run_close_out'],
      nodes: [node('upd', 'update_record', { objectName: 'crm_deal', fields: { stage: 'x' } })],
    };
    const editor = { name: 'editor', objects: { crm_deal: { allowRead: true, allowEdit: true } } };
    const runner = { name: 'runner', objects: { crm_deal: { allowRead: true } }, systemPermissions: ['run_close_out'] };
    const findings = validate(flowStack(flow, [editor, runner]));
    expect(findings).toHaveLength(1);
    expect(findings[0].hint).toContain('that holds run_close_out');
  });

  it('is quiet when an invoking set grants every verb the flow performs', () => {
    const flow = { nodes: [node('upd', 'update_record', { objectName: 'crm_deal', fields: { stage: 'x' } })] };
    const editor = { name: 'editor', objects: { crm_deal: { allowRead: true, allowEdit: true } } };
    expect(validate(flowStack(flow, [editor]))).toEqual([]);
  });
});

describe('validateCallerWriteUngranted · wiring', () => {
  it('runs as a member of the reference-integrity suite, the function the barrel exports', () => {
    const member = REFERENCE_INTEGRITY_RULES.find((r) => r.name === 'validateCallerWriteUngranted');
    expect(member?.run).toBe(barrel.validateCallerWriteUngranted);
    expect(barrel.ACTION_CALLER_WRITE_UNGRANTED).toBe(ACTION_CALLER_WRITE_UNGRANTED);
    const rules = validateReferenceIntegrity(updateStack([readOnly])).map((f) => f.rule);
    expect(rules).toContain(ACTION_CALLER_WRITE_UNGRANTED);
  });

  it('contributes nothing on a flow write at the runtime gate: no per-write snapshot carries actions', () => {
    const findings = validateReferenceIntegrity(
      { flows: [{ name: 'f', nodes: [], edges: [] }], objects: [deal], permissions: [readOnly] },
      { runtimeWriteType: 'flow' },
    );
    expect(findings.map((f) => f.rule)).not.toContain(ACTION_CALLER_WRITE_UNGRANTED);
  });

  it('has an explanation naming the verb bits the rule reads', () => {
    const text = explainRule(ACTION_CALLER_WRITE_UNGRANTED)!.paragraphs.join('\n');
    for (const bit of ['allowCreate', 'allowEdit', 'allowDelete', 'modifyAllRecords', 'requiredPermissions', 'systemPermissions']) {
      expect(text, bit).toContain(`\`${bit}\``);
    }
  });

  it('every verdict and fix the cases in this file fired is one line of at most 200 characters', () => {
    const own = fired.filter((f) => f.rule === ACTION_CALLER_WRITE_UNGRANTED);
    expect(own.length).toBeGreaterThan(0);
    for (const f of own) {
      for (const line of [f.message, f.hint]) {
        expect(line).not.toContain('\n');
        expect(line.length, line).toBeLessThanOrEqual(200);
      }
    }
  });
});
