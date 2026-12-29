// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { BUILTIN_MEMBERSHIP_ROLES } from '@objectstack/spec';
import { APPROVER_EXPRESSION_ROOTS, ApprovalNodeConfigSchema } from '@objectstack/spec/automation';
import {
  validateApprovalApprovers as validateApprovalApproversUnrecorded,
  APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER,
  APPROVAL_APPROVER_TYPE_DEPRECATED,
  APPROVAL_APPROVER_TYPE_UNKNOWN,
  APPROVAL_APPROVER_TYPE_UNSUPPORTED,
  APPROVAL_ESCALATION_REASSIGN_NO_TARGET,
  APPROVAL_ESCALATION_CALENDAR_WITHOUT_WORKING_TIME,
  APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY,
  APPROVAL_EXPRESSION_INVALID,
  APPROVAL_EXPRESSION_NO_EMPTY_POLICY,
  APPROVAL_DECISION_OUTPUTS_RESERVED,
  APPROVAL_APPROVER_CROSS_ORG_UNSUPPORTED,
  APPROVAL_EXCLUDE_FIELD_NOT_A_USER,
  APPROVAL_EXCLUDE_FIELD_UNKNOWN,
} from './validate-approval-approvers.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

// [#22161] Each finding of the two converted ids is one verdict sentence; the
// reasoning it used to carry is the id's `os explain` entry. Every call below
// records what it fired, and the last cases in this file hold each recorded
// verdict of those ids to one line of at most 200 characters — so the pin
// covers every firing variant this suite exercises, not a chosen few. Run the
// whole file: those cases read what the cases above fired.
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validateApprovalApprovers: typeof validateApprovalApproversUnrecorded = (...args) => {
  const findings = validateApprovalApproversUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

function stackWithApprovers(approvers: unknown[]): Record<string, unknown> {
  return {
    flows: [{
      name: 'expense_approval',
      nodes: [
        { id: 'start', type: 'start', config: {} },
        { id: 'step1', type: 'approval', config: { approvers } },
      ],
      edges: [],
    }],
  };
}

describe('validateApprovalApprovers', () => {
  it('is clean on an empty / flow-less stack', () => {
    expect(validateApprovalApprovers({})).toEqual([]);
    expect(validateApprovalApprovers({ flows: [] })).toEqual([]);
  });

  it('accepts the closed membership vocabulary (owner/admin/delegated_admin/member)', () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'org_membership_level', value: 'admin' },
      { type: 'org_membership_level', value: 'Owner' }, // case-insensitive
      { type: 'org_membership_level', value: 'member' },
      { type: 'org_membership_level', value: 'delegated_admin' },
    ]));
    expect(findings).toEqual([]);
  });

  it('[ADR-0108] flags `guest` — the tier list is derived, and never offered it', () => {
    // The hand-kept copy of this list carried `guest`, which the
    // `sys_member.role` select has never offered: an approver naming it
    // resolved to nobody, and the lint whose whole job is to catch that stayed
    // silent. Deriving the set from `@objectstack/spec` fixed it by
    // construction.
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'org_membership_level', value: 'guest' },
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER);
  });

  it("flags a position name authored as a membership tier (the ADR-0090 D3 hotcrm class)", () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'org_membership_level', value: 'sales_manager' },
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].where).toContain('expense_approval');
    expect(findings[0].path).toBe('flows[0].nodes[1].config.approvers[0].value');
    expect(findings[0].hint).toContain("type: 'position'");
  });

  // ── queue: re-admitted (ADR-0142 D6) ──────────────────────────────────────

  it('accepts a queue approver beside a person — the runtime expands it to the queue\'s members', () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'queue', value: 'support_tier1' },
      { type: 'user', value: 'u1' }, // a real route keeps the node off the empty-slate rule
    ]));
    expect(findings).toEqual([]);
    expect(findings.some((f) => f.rule === APPROVAL_APPROVER_TYPE_UNSUPPORTED)).toBe(false);
  });

  it('a queue-only node is reported may-resolve-empty, like a position-only one', () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'queue', value: 'support_tier1' },
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY);
    expect(findings[0].message).toContain('routes to a group (position/team/department/queue)');
  });

  it('admits `organization` on a queue approver — a queue is an organization\'s', () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'queue', value: 'group_finance', organization: '$root' },
      { type: 'user', value: 'u1' },
    ]));
    expect(findings).toEqual([]);
  });

  // ── the deprecated `role` spelling (ADR-0090 D3, #3133) ──────────────────

  it('flags the deprecated `role` spelling even when its value is a valid tier', () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'role', value: 'admin' },
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_APPROVER_TYPE_DEPRECATED);
    expect(findings[0].path).toBe('flows[0].nodes[1].config.approvers[0].type');
    expect(findings[0].hint).toContain("type: 'org_membership_level'");
  });

  // The two rules must not both fire: rewriting { type: 'role', value:
  // 'sales_manager' } as `org_membership_level` is WRONG advice — the value is
  // a position, so `position` is the fix and the deprecation is beside the
  // point. Exactly one finding, and it must be the value rule.
  it('prefers the value fix over the deprecation notice for a position name', () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'role', value: 'sales_manager' },
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER);
    expect(findings[0].hint).toContain("type: 'position'");
    expect(findings[0].hint).not.toContain('org_membership_level, value');
  });

  it('accepts the position approver type and the other RESOLVABLE spec types silently', () => {
    // `queue` is among them since ADR-0142 D6 re-admitted it (it drew
    // APPROVAL_APPROVER_TYPE_UNSUPPORTED while the runtime had no queue, #3508).
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'position', value: 'sales_manager' },
      { type: 'queue', value: 'support_tier1' },
      { type: 'user', value: 'u1' },
      { type: 'manager' },
      { type: 'department', value: 'bu_sales' },
      { type: 'field', value: 'owner_id' },
      { type: 'team', value: 't1' },
    ]));
    expect(findings).toEqual([]);
  });

  it('flags off-spec approver types, with a canonical fix for the business_unit dialect', () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'business_unit', value: 'bu_sales' },
      { type: 'group', value: 'g1' },
    ]));
    expect(findings).toHaveLength(2);
    expect(findings[0].rule).toBe(APPROVAL_APPROVER_TYPE_UNKNOWN);
    expect(findings[0].hint).toContain("type: 'department'");
    expect(findings[1].rule).toBe(APPROVAL_APPROVER_TYPE_UNKNOWN);
  });

  it("flags escalation.action 'reassign' with no escalateTo (silent notify degradation)", () => {
    const stack = stackWithApprovers([{ type: 'user', value: 'u1' }]);
    const node = (stack.flows as any)[0].nodes[1];
    node.config.escalation = { enabled: true, timeoutHours: 24, action: 'reassign' };
    const findings = validateApprovalApprovers(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_ESCALATION_REASSIGN_NO_TARGET);
    expect(findings[0].path).toBe('flows[0].nodes[1].config.escalation.escalateTo');
    expect(findings[0].hint).toContain('position');
  });

  it("refuses an escalation.calendar beside the wall clock: nothing reads it (ADR-0157 D9)", () => {
    const stack = stackWithApprovers([{ type: 'user', value: 'u1' }]);
    const node = (stack.flows as any)[0].nodes[1];
    for (const clock of [undefined, 'wall_clock']) {
      node.config.escalation = { enabled: true, timeoutHours: 4, action: 'notify', calendar: 'cn_standard', ...(clock ? { clock } : {}) };
      const findings = validateApprovalApprovers(stack);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        severity: 'error',
        rule: APPROVAL_ESCALATION_CALENDAR_WITHOUT_WORKING_TIME,
        path: 'flows[0].nodes[1].config.escalation.calendar',
      });
    }
  });

  it("accepts a calendar on 'working_time', and 'working_time' with no calendar: whether a calendar exists is never judged here", () => {
    const stack = stackWithApprovers([{ type: 'user', value: 'u1' }]);
    const node = (stack.flows as any)[0].nodes[1];
    node.config.escalation = { enabled: true, timeoutHours: 4, action: 'notify', clock: 'working_time', calendar: 'no_such_calendar' };
    expect(validateApprovalApprovers(stack)).toEqual([]);
    node.config.escalation = { enabled: true, timeoutHours: 4, action: 'notify', clock: 'working_time' };
    expect(validateApprovalApprovers(stack)).toEqual([]);
  });

  it('accepts reassign escalation with a target, and non-reassign actions without one', () => {
    const stack = stackWithApprovers([{ type: 'user', value: 'u1' }]);
    const node = (stack.flows as any)[0].nodes[1];
    node.config.escalation = { enabled: true, timeoutHours: 24, action: 'reassign', escalateTo: 'approvals_supervisor' };
    expect(validateApprovalApprovers(stack)).toEqual([]);
    node.config.escalation = { enabled: true, timeoutHours: 24, action: 'notify' };
    expect(validateApprovalApprovers(stack)).toEqual([]);
  });

  // ── empty-slate dead-end (#3424) ─────────────────────────────────────────

  it('flags a node routed only to a single group (unstaffed-position dead-end)', () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'position', value: 'exec' },
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY);
    expect(findings[0].severity).toBe('info');
    expect(findings[0].path).toBe('flows[0].nodes[1].config.approvers');
    expect(findings[0].message).toContain('locked'); // lockRecord defaults true
    expect(findings[0].hint).toContain("org_membership_level', value: 'owner'");
  });

  it('flags a node routed only to groups (all position/team/department)', () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'position', value: 'finance' },
      { type: 'team', value: 't1' },
      { type: 'department', value: 'bu_sales' },
    ]));
    expect(findings.filter(f => f.rule === APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY)).toHaveLength(1);
  });

  it('does NOT flag when a guaranteed-staffed or individual fallback is present', () => {
    // position + owner tier — the prescribed fallback.
    expect(validateApprovalApprovers(stackWithApprovers([
      { type: 'position', value: 'exec' },
      { type: 'org_membership_level', value: 'owner' },
    ]))).toEqual([]);
    // position + a specific user.
    expect(validateApprovalApprovers(stackWithApprovers([
      { type: 'position', value: 'exec' },
      { type: 'user', value: 'u1' },
    ]))).toEqual([]);
    // position + the submitter's manager.
    expect(validateApprovalApprovers(stackWithApprovers([
      { type: 'position', value: 'exec' },
      { type: 'manager' },
    ]))).toEqual([]);
  });

  it('drops the record-lock clause when lockRecord is false', () => {
    const stack = stackWithApprovers([{ type: 'position', value: 'exec' }]);
    (stack.flows as any)[0].nodes[1].config.lockRecord = false;
    const findings = validateApprovalApprovers(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY);
    expect(findings[0].message).not.toContain('locked');
  });

  it('only scans approval nodes and tolerates malformed shapes', () => {
    const findings = validateApprovalApprovers({
      flows: [{
        name: 'f',
        nodes: [
          { id: 'a', type: 'script', config: { approvers: [{ type: 'role', value: 'sales_manager' }] } },
          { id: 'b', type: 'approval' }, // no config
          { id: 'c', type: 'approval', config: { approvers: 'oops' } },
          null,
        ],
      }, null, 'garbage'],
    } as never);
    expect(findings).toEqual([]);
  });
});

// ── unset-manager dead-end (#16748) ──────────────────────────────────────
//
// The #3424 arm above reasons about `position`/`team`/`department` and was
// silent on `{ type: 'manager' }` — measured on the parent commit as
// `git grep -c "'manager'"` = 0 against `'position'` = 4 in the rule file, and
// confirmed behaviourally: a manager-only node returned `[]`.
//
// Every count here carries its controls, because an implementation that simply
// always fires satisfies the positive case on its own and is indistinguishable
// without them.

describe('unset-manager dead-end (#16748)', () => {
  const managerOnly = () => stackWithApprovers([{ type: 'manager' }]);

  /** A stack that demonstrably wires `sys_user.manager_id` in its own seeds. */
  const withSeededManagerChain = (stack: Record<string, unknown>) => {
    stack.data = [{
      object: 'sys_user',
      mode: 'upsert',
      externalId: 'name',
      records: [
        { name: 'ceo' },                          // top of the chain — no manager, correctly
        { name: 'ic', manager_id: 'ceo' },
      ],
    }];
    return stack;
  };

  it('FIRES on a node whose whole slate is { type: manager }, at info', () => {
    const findings = validateApprovalApprovers(managerOnly());
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY);
    // ⛔ Tier boundary: the same advisory tier as its `position` sibling. An
    // `error` here would red every stack that authors a manager rung today.
    expect(findings[0].severity).toBe('info');
    expect(findings[0].path).toBe('flows[0].nodes[1].config.approvers');
    expect(findings[0].message).toContain('locked'); // lockRecord defaults true
  });

  // [#22161] The graded remedy below was the `fix:` line's until it became one
  // line; it is `os explain approval-approvers-may-resolve-empty`'s now, so
  // these legs read the explanation, and the one-line `fix:` gets its own pins
  // right after them.
  const managerRemedy = (): string => explainRule(APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY)!.paragraphs.join('\n');

  it('names the REAL remedy — the admin operation, not the Console form', () => {
    const remedy = managerRemedy();
    // The prescription an operator can actually carry out. #16678 landed the
    // write surface, so the first thing the hint owes the reader is the
    // endpoint, its body and how to CLEAR the link.
    expect(remedy).toContain('/api/v1/auth/admin/set-user-manager');
    expect(remedy).toContain('{ userId, managerId }');
    expect(remedy).toContain('managerId set to null');
    // The in-product door onto the same endpoint (the `set_user_manager` action
    // on `sys_user`, label "Set Manager") — an admin reading this in a terminal
    // is looking for the button, not the HTTP call.
    expect(remedy).toContain('Set Manager');
    expect(remedy).toContain('SCIM');
    expect(remedy).toContain('import');
    expect(remedy).toContain('directory sync');

    // ⛔ The assertion that went stale the day the endpoint landed. It must be
    // gone from the string, not merely contradicted further down it: an author
    // who reads "no product write surface" stops looking for the endpoint.
    expect(remedy).not.toContain('no product write surface');

    // ⛔ And it still must not send them to a surface that cannot write it —
    // the column stays OUT of ADR-0092 Tier 1 and readonly on the form, so a
    // dedicated operation is not the same thing as an editable profile column.
    // The word "Console" appears only inside that denial, never as an
    // instruction.
    expect(remedy).toContain('never populated by editing the user in the Console');
    expect(remedy).not.toMatch(/[Ee]dit .{0,40}in the Console\b(?!.*NOT)/);
    // It still offers the escape that needs no operator action at all.
    expect(remedy).toContain("org_membership_level', value: 'owner'");
  });

  it('GRADES the routes — an exact diagnosis whose remedy cannot be carried out is worse than none', () => {
    // A remedy that names a route with no writer is the #17037 shape. The four
    // routes are measured against this tree, so the hint must SEPARATE the ones
    // that work here from the ones that need the deployment's own provisioning.
    const remedy = managerRemedy();

    // The route added by #16678, and the refusals that make it safe to point an
    // operator at: naming an endpoint without naming what it declines is the
    // same "prescription that cannot be carried out" defect one layer in.
    expect(remedy).toContain('their own manager');
    expect(remedy).toContain('close a cycle');
    expect(remedy).toContain('organization boundary');

    // The pre-existing route with a demonstrated writer: a system-context write
    // bypasses the managed-update whitelist (`isUserContextWrite` is
    // `userId && !isSystem`). Kept — the endpoint did not replace it.
    expect(remedy).toContain('written by a seed, or by any other system-context write');
    expect(remedy).toContain('bypasses the managed-update whitelist');

    // The bulk route also WORKS HERE, so it is graded beside the endpoint and
    // ⛔ never among the routes the deployment must supply: the admin import
    // admits a `manager_id` column whose cell is the manager's identity key and
    // links it in a second pass, once every row of the file exists, through the
    // endpoint's own derivation. The clause this replaces told the author the
    // import does not write the column — away from the one supported way to
    // link a whole file. It must be gone from the string, not merely
    // contradicted further down it.
    expect(remedy).toContain('/api/v1/auth/admin/import-users');
    expect(remedy).toContain('reads a manager_id column');
    expect(remedy).toContain('once every row in the file exists');
    expect(remedy).toContain("reported on that row's manager result");
    expect(remedy).not.toMatch(/does not write it/);
    // Placement is the grade: ahead of the clause that hands the remaining
    // routes to the deployment.
    const importAt = remedy.indexOf('/api/v1/auth/admin/import-users');
    const deploymentAt = remedy.indexOf('a provisioning path your own deployment supplies');
    expect(importAt).toBeGreaterThan(-1);
    expect(deploymentAt).toBeGreaterThan(importAt);

    // ⛔ The one that is NOT this repo's to offer must be marked as the
    // deployment's own, and the hint must say WHY rather than merely hedging.
    expect(remedy).toContain('a provisioning path your own deployment supplies');
    // SCIM is no longer among them: its `manager` attribute is projected onto
    // the column (plugin-auth `scim-manager-projection.ts`).
    expect(remedy).not.toContain('without projecting it');
    expect(remedy).toContain("Enterprise User 'manager' attribute, whose value is the manager's SCIM resource id");

    // ⛔ And they must not be deleted: a deployment running a real directory
    // sync may well populate the column, and the defect was presenting all
    // three as equally available, never naming them at all. They now also take
    // PRECEDENCE — the endpoint refuses an identity a SCIM directory holds, and
    // so does the import's `manager_id` column, which runs the same derivation —
    // so the hint must not read as "use the endpoint instead of your directory".
    expect(remedy).toContain('SCIM provisioning populates it too');
    expect(remedy).toContain('Where a SCIM directory holds an identity, the admin operation refuses it');
    expect(remedy).toContain("the import's manager_id column included");
    // ⛔ But only where a directory exists: the `idp_provisioned` mark alone
    // also covers a person who only signs in through SSO, whose manager the
    // endpoint sets (maintainer ruling record 6895645364). A remedy that sent
    // that admin to a directory they do not have cannot be carried out.
    expect(remedy).not.toContain("source 'idp_provisioned' the admin operation refuses");
    expect(remedy).toContain('only signs in through SSO');
  });

  it('the one-line `fix:` names the first route and the escape, and never the Console form', () => {
    const [finding] = validateApprovalApprovers(managerOnly());
    expect(finding.hint).toBe(
      "Set every submitter's sys_user.manager_id (Setup → Users → Set Manager, or the admin user import), or add " +
        "an approver that cannot resolve empty, e.g. { type: 'org_membership_level', value: 'owner' }",
    );
    expect(finding.hint).not.toContain('no product write surface');
    expect(finding.hint).not.toMatch(/[Ee]dit .{0,40}in the Console\b/);
  });

  it('does not claim a runtime fact it did not read', () => {
    const [finding] = validateApprovalApprovers(managerOnly());
    // [#22161] The verdict is CONDITIONAL — it says what happens where the
    // column is unset, never that it is — and the explanation states the limit.
    expect(finding.message).toContain('where sys_user.manager_id is unset');
    const text = explainRule(APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY)!.paragraphs.join('\n');
    expect(text).toContain('a static check cannot read that column');
    expect(text).toContain('does not assert the slate IS empty');
  });

  it("names the node-level escape — onEmptyApprovers: 'fallback' with fallbackApprovers", () => {
    const remedy = managerRemedy();
    expect(remedy).toContain("onEmptyApprovers: 'fallback'");
    expect(remedy).toContain('fallbackApprovers');
    // It is offered as a route that needs NO write to the column — the point
    // of naming it beside an endpoint the operator may not be able to reach.
    expect(remedy).toContain('needs no write to the column');
    // ⛔ And the pre-existing routes are not displaced by it.
    expect(remedy).toContain('/api/v1/auth/admin/set-user-manager');
    expect(remedy).toContain("org_membership_level', value: 'owner'");
  });

  // ⛔ The load-bearing negative: declaring the policy must NOT silence the
  // finding. This rule reads SHAPE, and a `fallbackApprovers` list can itself
  // resolve to nobody at runtime — which a static check cannot see either. A
  // silencer here would be a claim the rule is not allowed to make.
  it('KEEPS FIRING when the node declares the fallback policy — the rule reads shape', () => {
    const stack = managerOnly();
    const cfg = (stack.flows as any)[0].nodes[1].config;
    cfg.onEmptyApprovers = 'fallback';
    cfg.fallbackApprovers = [{ type: 'org_membership_level', value: 'owner' }];

    const findings = validateApprovalApprovers(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY);
    expect(findings[0].severity).toBe('info');

    // The one silencer stays the one silencer.
    expect(validateApprovalApprovers(withSeededManagerChain(stack))).toEqual([]);
  });

  // ── negative controls ──────────────────────────────────────────────────

  it('NEGATIVE: a populated manager chain in the stack emits nothing', () => {
    expect(validateApprovalApprovers(withSeededManagerChain(managerOnly()))).toEqual([]);
  });

  it('NEGATIVE: a stack authoring neither rung emits nothing', () => {
    expect(validateApprovalApprovers(stackWithApprovers([{ type: 'user', value: 'u1' }]))).toEqual([]);
    expect(validateApprovalApprovers({ flows: [] })).toEqual([]);
    expect(validateApprovalApprovers({})).toEqual([]);
  });

  it('NEGATIVE: a fallback that cannot resolve empty silences it', () => {
    expect(validateApprovalApprovers(stackWithApprovers([
      { type: 'manager' },
      { type: 'org_membership_level', value: 'owner' },
    ]))).toEqual([]);
    expect(validateApprovalApprovers(stackWithApprovers([
      { type: 'manager' },
      { type: 'user', value: 'u1' },
    ]))).toEqual([]);
  });

  // ── the suppressor's own controls ──────────────────────────────────────

  it('the seed suppressor discriminates: it reads sys_user.manager_id and only that', () => {
    // FIRING control — sys_user rows that carry no manager_id suppress nothing.
    const noChain = managerOnly();
    noChain.data = [{ object: 'sys_user', mode: 'upsert', records: [{ name: 'ic' }] }];
    expect(validateApprovalApprovers(noChain)).toHaveLength(1);

    // NONSENSE control — the same column on some OTHER object is not evidence
    // about `sys_user`, and an empty / malformed `data` is not evidence either.
    const wrongObject = managerOnly();
    wrongObject.data = [{ object: 'sys_team', mode: 'upsert', records: [{ name: 't', manager_id: 'ceo' }] }];
    expect(validateApprovalApprovers(wrongObject)).toHaveLength(1);

    const junk = managerOnly();
    junk.data = ['garbage', null, { object: 'sys_user' }, { object: 'sys_user', records: 'oops' }];
    expect(validateApprovalApprovers(junk)).toHaveLength(1);

    // And a blank string is not a populated chain.
    const blank = managerOnly();
    blank.data = [{ object: 'sys_user', records: [{ name: 'ic', manager_id: '   ' }] }];
    expect(validateApprovalApprovers(blank)).toHaveLength(1);
  });

  // ── regression controls: the `position` arm is untouched ───────────────

  it('REGRESSION: the position arm keeps its own verdict and its own message', () => {
    const positionOnly = validateApprovalApprovers(stackWithApprovers([
      { type: 'position', value: 'exec' },
    ]));
    expect(positionOnly).toHaveLength(1);
    expect(positionOnly[0].message).toContain('routes to a group (position/team/department/queue)');
    expect(positionOnly[0].message).not.toContain('manager_id');

    // The mixed slate this package has always pinned as silent stays silent —
    // this arm is scoped to slates that are ENTIRELY manager rungs.
    expect(validateApprovalApprovers(stackWithApprovers([
      { type: 'position', value: 'exec' },
      { type: 'manager' },
    ]))).toEqual([]);
  });

  it('the two arms are disjoint — no node ever draws both findings', () => {
    for (const approvers of [
      [{ type: 'manager' }],
      [{ type: 'manager' }, { type: 'manager', value: 'requested_by' }],
      [{ type: 'position', value: 'exec' }],
      [{ type: 'position', value: 'exec' }, { type: 'team', value: 't1' }],
      [{ type: 'position', value: 'exec' }, { type: 'manager' }],
    ]) {
      const hits = validateApprovalApprovers(stackWithApprovers(approvers))
        .filter((f) => f.rule === APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY);
      expect(hits.length).toBeLessThanOrEqual(1);
    }
  });

  it('a multi-rung manager ladder is one finding, not one per rung', () => {
    const findings = validateApprovalApprovers(stackWithApprovers([
      { type: 'manager' },
      { type: 'manager', value: 'requested_by' },
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY);
  });

  it('drops the record-lock clause when lockRecord is false', () => {
    const stack = managerOnly();
    (stack.flows as any)[0].nodes[1].config.lockRecord = false;
    const findings = validateApprovalApprovers(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].message).not.toContain('locked');
  });
});

// ── #3447 P2: expression approvers / decision outputs ─────────────────────

describe('expression approvers (#3447 P2)', () => {
  const stackWithConfig = (config: Record<string, unknown>): Record<string, unknown> => ({
    flows: [{
      name: 'expense_approval',
      nodes: [
        { id: 'start', type: 'start', config: {} },
        { id: 'step1', type: 'approval', config },
      ],
      edges: [],
    }],
  });

  it('accepts the three legal roots (current/trigger/vars) with an explicit empty policy', () => {
    const findings = validateApprovalApprovers(stackWithConfig({
      approvers: [
        { type: 'expression', value: 'current.approvers_dynamic' },
        { type: 'expression', value: 'trigger.owner_id' },
        { type: 'expression', value: 'vars.approval_lead.next_reviewers', resolveAs: 'department' },
      ],
      onEmptyApprovers: 'fail',
    }));
    expect(findings).toEqual([]);
  });

  it('errors on a `record` root and prescribes current/trigger', () => {
    const findings = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: 'record.approvers_dynamic' }],
      onEmptyApprovers: 'admin_rescue',
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_EXPRESSION_INVALID);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toContain('record');
    expect(findings[0].hint).toContain('current.<field>');
    expect(findings[0].hint).toContain('trigger.<field>');
  });

  it('errors on a bare field reference with the closed-root hint', () => {
    const findings = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: 'approvers_dynamic' }],
      onEmptyApprovers: 'admin_rescue',
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_EXPRESSION_INVALID);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].hint).toContain('current.<field>');
  });

  it('errors on a non-parsing expression and an empty one', () => {
    const bad = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: 'current..' }],
      onEmptyApprovers: 'admin_rescue',
    }));
    expect(bad).toHaveLength(1);
    expect(bad[0].rule).toBe(APPROVAL_EXPRESSION_INVALID);
    expect(bad[0].message).toContain('does not parse');

    const empty = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: '' }],
      onEmptyApprovers: 'admin_rescue',
    }));
    expect(empty).toHaveLength(1);
    expect(empty[0].rule).toBe(APPROVAL_EXPRESSION_INVALID);
    expect(empty[0].message).toContain('empty expression');
  });

  it('flags resolveAs on a non-expression approver as dead config', () => {
    const findings = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'field', value: 'reviewer', resolveAs: 'department' }],
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_EXPRESSION_INVALID);
    expect(findings[0].severity).toBe('info');
    expect(findings[0].path).toContain('resolveAs');
  });

  it('nudges an expression node to declare onEmptyApprovers explicitly', () => {
    const findings = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: 'vars.picked' }],
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_EXPRESSION_NO_EMPTY_POLICY);
    expect(findings[0].severity).toBe('info');
    expect(findings[0].hint).toContain('admin_rescue');
  });

  // The nudge enumerates the vocabulary, so it goes stale the moment the
  // vocabulary widens. All four members, or an author picks from three.
  it('enumerates every empty-slate policy in the nudge, fallback included', () => {
    const [finding] = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: 'vars.picked' }],
    }));
    for (const member of ['admin_rescue', 'fail', 'auto_approve', 'fallback']) {
      expect(finding.hint, `nudge omits ${member}`).toContain(member);
    }
    expect(finding.hint).toContain('fallbackApprovers');
  });

  it("accepts 'fallback' as an explicit empty policy — no nudge", () => {
    const findings = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: 'vars.picked' }],
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'user', value: 'u_backstop' }],
    }));
    expect(findings).toEqual([]);
  });

  it('errors on reserved decisionOutputs keys', () => {
    const findings = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'user', value: 'u1' }],
      decisionOutputs: ['decision', 'next_reviewers'],
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_DECISION_OUTPUTS_RESERVED);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toContain('decision');
  });

  it('errors on reserved keys inside TYPED decisionOutputs declarations too', () => {
    const findings = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'user', value: 'u1' }],
      decisionOutputs: [{ key: 'decision', type: 'user' }, { key: 'ok' }],
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(APPROVAL_DECISION_OUTPUTS_RESERVED);
  });

  it('accepts declared non-reserved decisionOutputs', () => {
    expect(validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'user', value: 'u1' }],
      decisionOutputs: ['next_reviewers', 'note'],
    }))).toEqual([]);
  });
});

describe('cross-organization targeting (ADR-0105 D9)', () => {
  it('is clean when `organization` sits on an org-scoped approver type', () => {
    // The whole point of D9: a group CFO resolved against the group directory.
    const findings = validateApprovalApprovers(
      stackWithApprovers([{ type: 'position', value: 'cfo', organization: '$root' }]),
    );
    expect(findings.filter(f => f.rule === APPROVAL_APPROVER_CROSS_ORG_UNSUPPORTED)).toEqual([]);
  });

  it('errors when `organization` sits on a type with no organization directory', () => {
    // `user` names a person outright — the declaration cannot narrow anything,
    // and the runtime refuses it. Catch it at author time instead.
    const findings = validateApprovalApprovers(
      stackWithApprovers([{ type: 'user', value: 'u1', organization: '$root' }]),
    );
    const f = findings.find(x => x.rule === APPROVAL_APPROVER_CROSS_ORG_UNSUPPORTED);
    expect(f?.severity).toBe('error');
    expect(f?.path).toBe('flows[0].nodes[1].config.approvers[0].organization');
    expect(f?.hint).toMatch(/position.*org_membership_level.*department.*expression/);
  });

  it('errors for `team` too — team membership carries no organization', () => {
    const findings = validateApprovalApprovers(
      stackWithApprovers([{ type: 'team', value: 't1', organization: 'acme-ssc' }]),
    );
    expect(findings.some(f => f.rule === APPROVAL_APPROVER_CROSS_ORG_UNSUPPORTED)).toBe(true);
  });

  it('stays silent when no organization is declared — the default path', () => {
    const findings = validateApprovalApprovers(
      stackWithApprovers([{ type: 'user', value: 'u1' }]),
    );
    expect(findings.filter(f => f.rule === APPROVAL_APPROVER_CROSS_ORG_UNSUPPORTED)).toEqual([]);
  });
});

// #4380 — an approval inside a loop body or a try/catch branch is still an
// approval. Before the shared flow walk, every rule here stopped at the top
// level and a nested node was checked by nothing.
describe('nested regions', () => {
  const nestedApproval = (containerType: string, config: Record<string, unknown>) => ({
    flows: [
      {
        name: 'expense_approval',
        nodes: [
          { id: 'start', type: 'start', config: {} },
          { id: 'guard', type: containerType, label: 'Guard', config },
        ],
        edges: [],
      },
    ],
  });
  const badApproval = {
    id: 'step1',
    type: 'approval',
    label: 'Approve',
    config: { approvers: [{ type: 'bogus_type', value: 'x' }] },
  };

  it('checks an approval nested in a loop body', () => {
    const findings = validateApprovalApprovers(
      nestedApproval('loop', { collection: { dialect: 'cel', source: 'items' }, body: { nodes: [badApproval], edges: [] } }),
    );
    expect(findings.some((f) => f.rule === APPROVAL_APPROVER_TYPE_UNKNOWN)).toBe(true);
    expect(findings.find((f) => f.rule === APPROVAL_APPROVER_TYPE_UNKNOWN)?.path).toBe(
      'flows[0].nodes[1].config.body.nodes[0].config.approvers[0].type',
    );
  });

  it('checks an approval nested in a try_catch branch', () => {
    const findings = validateApprovalApprovers(
      nestedApproval('try_catch', { try: { nodes: [badApproval], edges: [] } }),
    );
    expect(findings.some((f) => f.rule === APPROVAL_APPROVER_TYPE_UNKNOWN)).toBe(true);
  });
});

describe('[#22161] one-line verdicts — approval-approvers-may-resolve-empty, approval-approver-not-membership-tier', () => {
  const CONVERTED = [APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY, APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER];

  it('every verdict the cases above fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => CONVERTED.includes(f.rule));
    // The coverage control first: both ids fired, and both arms of the
    // empty-slate id with and without the lock clause, so the shape assertion
    // below cannot pass over an empty or partial record.
    expect([...new Set(converted.map((f) => f.rule))].sort()).toEqual([...CONVERTED].sort());
    const emptySlate = converted.filter((f) => f.rule === APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY);
    expect(emptySlate.some((f) => f.message.includes('routes to a group'))).toBe(true);
    expect(emptySlate.some((f) => f.message.includes("{ type: 'manager' }"))).toBe(true);
    expect(emptySlate.some((f) => f.message.includes('locked'))).toBe(true);
    expect(emptySlate.some((f) => !f.message.includes('locked'))).toBe(true);
    for (const f of converted) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  it('the two empty-slate arms read as one sentence each, sharing the lock clause', () => {
    const [group] = validateApprovalApprovers(stackWithApprovers([{ type: 'position', value: 'exec' }]));
    expect(group.message).toBe(
      'every approver on this node routes to a group (position/team/department/queue), so if none is ' +
        "staffed the request opens on the organization's administrators, and (lockRecord) the record " +
        'stays locked',
    );
    const [manager] = validateApprovalApprovers(stackWithApprovers([{ type: 'manager' }]));
    expect(manager.message).toBe(
      "every approver on this node is { type: 'manager' }, so where sys_user.manager_id is unset the " +
        "request opens on the organization's administrators, and (lockRecord) the record stays locked",
    );
  });

  it('the membership-tier verdict names the tiers from the spec, so it cannot contradict them', () => {
    const [finding] = validateApprovalApprovers(
      stackWithApprovers([{ type: 'org_membership_level', value: 'sales_manager' }]),
    );
    expect(finding.message).toBe(
      "approver { type: 'org_membership_level', value: 'sales_manager' } names no membership tier " +
        `(${BUILTIN_MEMBERSHIP_ROLES.join('/')}), so it matches nobody; onEmptyApprovers decides an empty slate`,
    );
  });

  it('the membership-tier verdict names no empty-slate outcome, so no onEmptyApprovers policy makes it false', () => {
    // The slot is the verdict's subject; the request's fate is the node's
    // policy, whose default the verdict must not restate.
    for (const onEmptyApprovers of [undefined, 'admin_rescue', 'fail', 'auto_approve']) {
      const [finding] = validateApprovalApprovers({
        flows: [{
          name: 'expense_approval',
          nodes: [{
            id: 'step1',
            type: 'approval',
            config: { approvers: [{ type: 'org_membership_level', value: 'sales_manager' }], onEmptyApprovers },
          }],
          edges: [],
        }],
      });
      expect(finding.rule, String(onEmptyApprovers)).toBe(APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER);
      expect(finding.message, String(onEmptyApprovers)).not.toMatch(/stall|administrators|auto-approv|fails/);
    }
  });

  it('`os explain` carries what the verdicts no longer say', () => {
    const facts: Record<string, string[]> = {
      [APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY]: [
        '`pending_approvers`',
        "the organization's administrators",
        '`sys_user.manager_id`',
        'a seed row of `sys_user`',
        "`onEmptyApprovers: 'fallback'` does not silence it",
        'The runtime publish gate carries no seeds',
      ],
      [APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER]: [
        '`sys_member.role`',
        'ADR-0108',
        '`BUILTIN_MEMBERSHIP_ROLES`',
        'ADR-0090 D3',
        '`sys_user_position`',
        '`approval-approver-type-deprecated`',
      ],
    };
    for (const [rule, list] of Object.entries(facts)) {
      const entry = explainRule(rule);
      expect(entry, `no \`os explain ${rule}\` entry`).toBeDefined();
      const text = entry!.paragraphs.join('\n');
      for (const fact of list) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
    }
  });
});

// [#22161] Slice 11: the `fix:` line. Both empty-slate arms name their remedy
// in one line; the graded routes and the admin-override recovery are the
// explanation's. (The other `approval-*` hints over 200 are a later slice's.)
describe('[#22161] one-line fixes — approval-approvers-may-resolve-empty', () => {
  it('every `fix:` line of the id the cases above fired is one line of at most 200 characters', () => {
    const emptySlate = fired.filter((f) => f.rule === APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY);
    // Coverage control: both arms fired, so the bound cannot pass over one.
    expect(emptySlate.some((f) => f.message.includes('routes to a group'))).toBe(true);
    expect(emptySlate.some((f) => f.message.includes("{ type: 'manager' }"))).toBe(true);
    for (const f of emptySlate) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('the group arm names its three routes in one line', () => {
    const [group] = validateApprovalApprovers(stackWithApprovers([{ type: 'position', value: 'exec' }]));
    expect(group.hint).toBe(
      "Staff at least one target, add an approver that cannot resolve empty (e.g. { type: 'org_membership_level', " +
        "value: 'owner' }), or name who decides in fallbackApprovers with onEmptyApprovers: 'fallback'",
    );
  });

  it('`os explain` carries what the `fix:` lines no longer say', () => {
    const text = explainRule(APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY)!.paragraphs.join('\n');
    for (const fact of [
      'make sure at least one target is always staffed',
      // #22824: a slate that names no one opens on the organization's
      // administrators; `fallback` names who decides instead.
      "a slate that still names no one opens on the organization's administrators",
      'names who decides instead',
      "instead of on the organization's administrators, which needs no write to the column at all",
      '/api/v1/auth/admin/set-user-manager',
      '/api/v1/auth/admin/import-users',
      'needs no write to the column at all',
    ]) expect(text, `explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 11, after #22824 landed beside it: no sentence the rule prints
// or explains may still describe the empty-slate outcome #22824 retired (the
// request waiting on a slate nobody can act on, decided only by an override
// for an organization that HAS administrators).
describe('[#22161] one-line fixes — approval-approvers-may-resolve-empty, against #22824', () => {
  it('neither fix line nor the explanation describes the retired empty-slate outcome', () => {
    const [group] = validateApprovalApprovers(stackWithApprovers([{ type: 'position', value: 'exec' }]));
    const [manager] = validateApprovalApprovers(stackWithApprovers([{ type: 'manager' }]));
    const text = explainRule(APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY)!.paragraphs.join('\n');
    for (const printed of [group.hint, manager.hint, text]) {
      expect(printed).not.toMatch(/waits forever|recoverable only|nobody can act on|no in-product recovery/);
    }
    // The override survives only as the no-administrator case.
    expect(text).toContain("only an organization with no administrator leaves the request on an empty");
  });
});

// [#22161] Slice 16: the `fix:` lines of the other three `approval-*` ids. Each
// names its remedy in one line; what each root holds, why `record` is unbound,
// what each empty-slate policy does and why a business role is a position are
// the explanations'. The bound reads every finding the cases above fired.
describe('[#22161] one-line fixes — the expression and membership-tier ids', () => {
  const SLICE_16 = [
    APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER,
    APPROVAL_EXPRESSION_INVALID,
    APPROVAL_EXPRESSION_NO_EMPTY_POLICY,
  ];
  const stackWithConfig = (config: Record<string, unknown>): Record<string, unknown> => ({
    flows: [{
      name: 'expense_approval',
      nodes: [
        { id: 'start', type: 'start', config: {} },
        { id: 'step1', type: 'approval', config },
      ],
      edges: [],
    }],
  });

  it('every `fix:` line of the three ids the cases above fired is one line of at most 200 characters', () => {
    // A long position name, so the bound is not read on short names alone.
    validateApprovalApprovers(stackWithApprovers([
      { type: 'org_membership_level', value: 'regional_vice_president_of_enterprise_sales' },
    ]));
    const converted = fired.filter((f) => SLICE_16.includes(f.rule));
    // Coverage control: every arm of the three ids fired.
    expect(converted.some((f) => f.rule === APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER)).toBe(true);
    expect(converted.some((f) => f.rule === APPROVAL_EXPRESSION_NO_EMPTY_POLICY)).toBe(true);
    const invalid = converted.filter((f) => f.rule === APPROVAL_EXPRESSION_INVALID);
    for (const arm of ['empty expression', 'does not parse', 'references `record`', 'references `approvers_dynamic`', 'resolveAs has no effect']) {
      expect(invalid.some((f) => f.message.includes(arm)), arm).toBe(true);
    }
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('each arm reads as one remedy', () => {
    const [tier] = validateApprovalApprovers(stackWithApprovers([{ type: 'org_membership_level', value: 'sales_manager' }]));
    expect(tier.hint).toBe(
      "If it is an org position, author { type: 'position', value: 'sales_manager' }; keep " +
        "'org_membership_level' for the tiers the verdict lists",
    );
    const [empty] = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: '' }],
      onEmptyApprovers: 'fail',
    }));
    expect(empty.hint).toBe('Write a CEL expression over current.*, trigger.* or vars.*, e.g. current.approvers_dynamic');
    const [record] = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: 'record.owner_id' }],
      onEmptyApprovers: 'fail',
    }));
    expect(record.hint).toBe(
      'Write current.<field> for the live value at node entry or trigger.<field> for the submit-time ' +
        'snapshot; vars.previous carries the pre-update row',
    );
    const [nudge] = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: 'vars.picked' }],
    }));
    expect(nudge.hint).toBe(
      "Declare onEmptyApprovers on the node: 'admin_rescue', 'fail', 'auto_approve', or 'fallback' " +
        'with a fallbackApprovers list',
    );
  });

  it("the nudge's policies and the explanation's are the spec's `onEmptyApprovers` enum", () => {
    // The explanation module imports nothing, so it spells the list out; this
    // holds both it and the fix line to the schema.
    const policies = (
      ApprovalNodeConfigSchema.shape.onEmptyApprovers.unwrap() as unknown as { options: readonly string[] }
    ).options;
    expect([...policies].sort()).toEqual(['admin_rescue', 'auto_approve', 'fail', 'fallback']);
    const [nudge] = validateApprovalApprovers(stackWithConfig({
      approvers: [{ type: 'expression', value: 'vars.picked' }],
    }));
    const text = explainRule(APPROVAL_EXPRESSION_NO_EMPTY_POLICY)!.paragraphs.join('\n');
    for (const policy of policies) {
      expect(nudge.hint, policy).toContain(`'${policy}'`);
      expect(text, policy).toContain(`\`${policy}\``);
    }
  });

  it("the explanation's expression roots are the spec's `APPROVER_EXPRESSION_ROOTS`", () => {
    const text = explainRule(APPROVAL_EXPRESSION_INVALID)!.paragraphs.join('\n');
    expect(APPROVER_EXPRESSION_ROOTS.length).toBe(3);
    for (const root of APPROVER_EXPRESSION_ROOTS) expect(text, root).toContain(`\`${root}.*\``);
  });

  it('`os explain` carries what the three `fix:` lines no longer say', () => {
    const facts: Record<string, string[]> = {
      [APPROVAL_EXPRESSION_INVALID]: [
        "record's live state at node entry",
        'the submit-time snapshot',
        'no `{…}` template braces',
        'record at event time',
        '`vars.previous` carries the pre-update row',
        'fails the node at entry',
        '`resolveAs` means something only on an `expression` approver',
      ],
      [APPROVAL_EXPRESSION_NO_EMPTY_POLICY]: [
        "the organization's administrators",
        'its fault edge',
        '`output.autoApproved = true`',
        '`fallbackApprovers`',
        'degrades to `admin_rescue`',
      ],
      [APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER]: [
        'A business role is always a position',
        '`sys_user_position`',
        'ADR-0108',
      ],
    };
    for (const [rule, list] of Object.entries(facts)) {
      const entry = explainRule(rule);
      expect(entry, `no \`os explain ${rule}\` entry`).toBeDefined();
      const text = entry!.paragraphs.join('\n');
      for (const fact of list) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
    }
  });
});

// #35143: a lookup detail table the approval lock does not cover.

const DETAIL_EDITABLE_WHILE_PENDING = 'approval-detail-editable-while-pending';
const ruleIdsOf = (findings: readonly { rule: string }[]) => findings.map((f) => f.rule);

describe('approval-detail-editable-while-pending', () => {
  const EXPENSE = (fieldGroups?: Record<string, any>[]): Record<string, any> => ({
    name: 'expense',
    label: 'Expense',
    fields: { name: { type: 'text', label: 'Name' } },
    ...(fieldGroups ? { fieldGroups } : {}),
  });
  const LINE = (fk: Record<string, any>): Record<string, any> => ({
    name: 'expense_line',
    label: 'Expense line',
    fields: { name: { type: 'text', label: 'Name' }, expense: { label: 'Expense', reference: 'expense', ...fk } },
  });
  const approvalFlow = (config: Record<string, any> = {}): Record<string, any> => ({
    name: 'expense_approval',
    label: 'Expense approval',
    type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'expense' } },
      {
        id: 'approve',
        type: 'approval',
        label: 'Approve',
        config: { approvers: [{ type: 'user', value: 'u1' }], ...config },
      },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'approve' }],
  });
  const stack = (objects: Record<string, any>[], config: Record<string, any> = {}): Record<string, any> => ({ objects, flows: [approvalFlow(config)] });

  it('warns when a lookup child is a body table of the record under a locking approval', () => {
    // #41413: a lookup child is a body table where a field group of the parent places it.
    const primary = validateApprovalApprovers(stack([EXPENSE([{ key: 'lines', label: 'Lines', relatedList: 'expense_line' }]), LINE({ type: 'lookup' })]));
    const hit = primary.filter((f) => f.rule === DETAIL_EDITABLE_WHILE_PENDING);
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatchObject({ severity: 'warning', path: 'flows[0].nodes[1].config.lockRecord' });
    expect(hit[0].message).toContain('expense_line.expense');
    expect(hit[0].hint).toContain('master_detail');
  });

  it('is silent for a master_detail child (the lock covers it), a lookup that is no body table, and lockRecord: false', () => {
    const md = validateApprovalApprovers(
      stack([EXPENSE([{ key: 'lines', label: 'Lines', relatedList: 'expense_line' }]), LINE({ type: 'master_detail', required: true })]),
    );
    expect(ruleIdsOf(md)).not.toContain(DETAIL_EDITABLE_WHILE_PENDING);
    const plain = validateApprovalApprovers(stack([EXPENSE(), LINE({ type: 'lookup' })]));
    expect(ruleIdsOf(plain)).not.toContain(DETAIL_EDITABLE_WHILE_PENDING);
    const optedOut = validateApprovalApprovers(
      stack([EXPENSE([{ key: 'lines', label: 'Lines', relatedList: 'expense_line' }]), LINE({ type: 'lookup' })], { lockRecord: false }),
    );
    expect(ruleIdsOf(optedOut)).not.toContain(DETAIL_EDITABLE_WHILE_PENDING);
  });

  it('rides the runtime publish gate on the flow write as an advisory, never a refusal', () => {
    const verdict = runRuntimeAuthoringRules({
      type: 'flow',
      item: approvalFlow(),
      context: { objects: [EXPENSE([{ key: 'lines', label: 'Lines', relatedList: 'expense_line' }]), LINE({ type: 'lookup' })] },
    });
    expect(ruleIdsOf(verdict.errors)).not.toContain(DETAIL_EDITABLE_WHILE_PENDING);
    expect(ruleIdsOf(verdict.advisories)).toContain(DETAIL_EDITABLE_WHILE_PENDING);
  });
});

// [#41714] The parent's field groups as the registry SERVES them (`servedFieldGroupsByObject`).
describe('approval-detail-editable-while-pending — the parent\'s served field groups (#41714)', () => {
  const PLACING_GROUP = { key: 'lines', label: 'Lines', relatedList: 'expense_line' };
  const EXPENSE = { name: 'expense', label: 'Expense', fields: { name: { type: 'text', label: 'Name' } }, fieldGroups: [{ key: 'main', label: 'Main' }] };
  const LINE = {
    name: 'expense_line',
    label: 'Expense line',
    fields: { name: { type: 'text', label: 'Name' }, expense: { type: 'lookup', label: 'Expense', reference: 'expense' } },
  };
  const flows = [{
    name: 'expense_approval',
    label: 'Expense approval',
    type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'expense' } },
      { id: 'approve', type: 'approval', label: 'Approve', config: { approvers: [{ type: 'user', value: 'u1' }] } },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'approve' }],
  }];

  it('⭐ warns when an extension of the parent places the lookup child as a body table', () => {
    const objectExtensions = [{ extend: 'expense', place: [{ group: PLACING_GROUP }] }];
    expect(ruleIdsOf(validateApprovalApprovers({ objects: [EXPENSE, LINE], flows, objectExtensions }))).toContain(DETAIL_EDITABLE_WHILE_PENDING);
    // Control: without the extension no group places it.
    expect(ruleIdsOf(validateApprovalApprovers({ objects: [EXPENSE, LINE], flows }))).not.toContain(DETAIL_EDITABLE_WHILE_PENDING);
  });

  it('⭐ a `.custom` arrangement that leaves the placing group out takes the body table away', () => {
    const placing = { ...EXPENSE, fieldGroups: [PLACING_GROUP] };
    const objectExtensions = [{ extend: 'expense', fieldGroups: [{ key: 'main', label: 'Main' }] }];
    expect(ruleIdsOf(validateApprovalApprovers({ objects: [placing, LINE], flows, objectExtensions }))).not.toContain(DETAIL_EDITABLE_WHILE_PENDING);
    expect(ruleIdsOf(validateApprovalApprovers({ objects: [placing, LINE], flows }))).toContain(DETAIL_EDITABLE_WHILE_PENDING);
  });
});

// [#46497] The fields that name whom a step keeps from approving.
describe('excludeUsersInFields names user fields of the record', () => {
  const ORDER: Record<string, any> = {
    name: 'change_order',
    label: 'Change order',
    fields: {
      title: { type: 'text', label: 'Title' },
      engineer: { type: 'user', label: 'Engineer' },
      reviewers: { type: 'user', label: 'Reviewers', multiple: true },
      checked_by: { type: 'lookup', label: 'Checked by', reference: 'sys_user' },
      project: { type: 'lookup', label: 'Project', reference: 'project' },
    },
  };
  const flow = (excludeUsersInFields: unknown, objectName = 'change_order'): Record<string, any> => ({
    name: 'change_order_approval',
    label: 'Change order approval',
    type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName } },
      { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'u1' }], excludeUsersInFields } },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'review' }],
  });
  const judge = (fields: unknown, extra: Record<string, any> = {}, object = ORDER, name?: string) =>
    validateApprovalApprovers({ objects: [object], flows: [flow(fields, name)], ...extra })
      .map(({ severity, rule, path }) => [severity, rule, path]);
  const at = (i: number) => `flows[0].nodes[1].config.excludeUsersInFields[${i}]`;

  it('is silent on user fields: declared, several, a lookup to users, and the platform\'s own', () => {
    expect(judge(['engineer', 'reviewers', 'checked_by', 'created_by'])).toEqual([]);
    expect(judge(undefined)).toEqual([]);
  });

  it('refuses a field the object does not have, a path into another record included, and offers the nearest', () => {
    expect(judge(['engineer', 'enginer', 'project.owner'])).toEqual([
      ['error', APPROVAL_EXCLUDE_FIELD_UNKNOWN, at(1)],
      ['error', APPROVAL_EXCLUDE_FIELD_UNKNOWN, at(2)],
    ]);
    const [finding] = validateApprovalApprovers({ objects: [ORDER], flows: [flow(['enginer'])] });
    expect(finding!.message).toContain('Did you mean "engineer"?');
  });

  it('refuses the creator of an external object, which the platform registers and does not store', () => {
    expect(judge(['created_by'], {}, { ...ORDER, external: { remoteName: 'change_orders' } }))
      .toEqual([['error', APPROVAL_EXCLUDE_FIELD_UNKNOWN, at(0)]]);
  });

  it('warns about a field that does not hold users', () => {
    expect(judge(['title', 'project'])).toEqual([
      ['warning', APPROVAL_EXCLUDE_FIELD_NOT_A_USER, at(0)],
      ['warning', APPROVAL_EXCLUDE_FIELD_NOT_A_USER, at(1)],
    ]);
  });

  it('knows a field an extension of the object adds', () => {
    const objectExtensions = [{ extend: 'change_order', fields: { signed_by: { type: 'user', label: 'Signed by' } } }];
    expect(judge(['signed_by'], { objectExtensions })).toEqual([]);
    expect(judge(['signed_by'])).toEqual([['error', APPROVAL_EXCLUDE_FIELD_UNKNOWN, at(0)]]);
  });

  it('does not judge an object the stack does not hold', () => {
    expect(judge(['anything'], {}, ORDER, 'crm_quote')).toEqual([]);
  });

  it('refuses at the save door, and lets the warning through', () => {
    const verdict = (fields: string[]) => runRuntimeAuthoringRules({ type: 'flow', item: flow(fields), context: { objects: [ORDER] } });
    expect(ruleIdsOf(verdict(['enginer']).errors)).toContain(APPROVAL_EXCLUDE_FIELD_UNKNOWN);
    expect(ruleIdsOf(verdict(['title']).errors)).not.toContain(APPROVAL_EXCLUDE_FIELD_NOT_A_USER);
    expect(ruleIdsOf(verdict(['title']).advisories)).toContain(APPROVAL_EXCLUDE_FIELD_NOT_A_USER);
  });
});
