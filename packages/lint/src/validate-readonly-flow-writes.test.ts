// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validateReadonlyFlowWrites as validateReadonlyFlowWritesUnrecorded,
  FLOW_UPDATE_READONLY_FIELD,
  FLOW_UPDATE_READONLY_WHEN_FIELD,
  FLOW_UPDATE_SUMMARY_FIELD,
} from './validate-readonly-flow-writes.js';
import { explainRule } from './rule-explanations.js';
import { ObjectSchema } from '@objectstack/spec/data';

// [#22161] Each finding of the rule ids this file's rule shortened is one
// verdict sentence; the reasoning it used to carry is the id's `os explain`
// entry. Every call below records what it fired, and the last case in this
// file holds each recorded verdict of those ids to one line of at most 200
// characters — so the pin covers every firing variant this suite exercises,
// not a chosen few. Run the whole file: that case reads what the cases above
// fired.
const SHORTENED_RULE_IDS: readonly string[] = [FLOW_UPDATE_READONLY_FIELD, FLOW_UPDATE_READONLY_WHEN_FIELD];
const firedShortened: Array<{ rule: string; message: string; hint: string }> = [];
const validateReadonlyFlowWrites: typeof validateReadonlyFlowWritesUnrecorded = (...args) => {
  const findings = validateReadonlyFlowWritesUnrecorded(...args);
  for (const f of findings) if (SHORTENED_RULE_IDS.includes(f.rule)) firedShortened.push(f);
  return findings;
};

/** The `os explain` text of `rule`, one string. */
const explanationOf = (rule: string): string => explainRule(rule)?.paragraphs.join('\n') ?? '';

// Target object: a static-readonly field, a conditional readonlyWhen field, and
// a plain writable field. Map-shaped `fields` (the common authoring form).
const opportunityObject = {
  name: 'crm_opportunity',
  label: 'Opportunity',
  fields: {
    approval_status: { type: 'text', readonly: true },
    amount: { type: 'currency', readonlyWhen: "record.stage == 'closed_won'" },
    notes: { type: 'text' },
  },
};

/** A flow with a single `update_record` node (nodes[1]) writing `fields`. */
function flowWith(
  fields: unknown,
  flowOverrides: Record<string, unknown> = {},
  nodeConfigOverrides: Record<string, unknown> = {},
) {
  return {
    name: 'stamp_approval',
    type: 'record_change',
    nodes: [
      { id: 'start', type: 'start', config: {} },
      {
        id: 'stamp',
        type: 'update_record',
        label: 'Stamp approval',
        config: { objectName: 'crm_opportunity', filter: { id: { dialect: 'cel', source: 'recordId' } }, fields, ...nodeConfigOverrides },
      },
      { id: 'end', type: 'end' },
    ],
    edges: [],
    ...flowOverrides,
  };
}

describe('validateReadonlyFlowWrites', () => {
  // ── static readonly → ERROR ──────────────────────────────────────────
  it('errors when a runAs:user update_record writes a static-readonly field', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ approval_status: 'approved' }, { runAs: 'user' })],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
    expect(findings[0].path).toBe('flows[0].nodes[1].config.fields.approval_status');
    expect(findings[0].message).toContain('approval_status');
    expect(findings[0].message).toContain('crm_opportunity');
    expect(findings[0].message).toContain("which a runAs:'user' UPDATE silently strips");
    expect(findings[0].where).toBe('flow "stamp_approval" › node "Stamp approval"');
  });

  it('errors when runAs is unauthored (defaults to user)', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ approval_status: 'approved' })], // no runAs
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
  });

  it('resolves the target object via the `object` alias', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ approval_status: 'approved' }, { runAs: 'user' }, { objectName: undefined, object: 'crm_opportunity' })],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
  });

  it('flags each readonly field written in one node', () => {
    const twoReadonly = {
      name: 'crm_case',
      fields: {
        is_sla_violated: { type: 'boolean', readonly: true },
        closed_at: { type: 'datetime', readonly: true },
        subject: { type: 'text' },
      },
    };
    const flow = {
      name: 'close_case',
      type: 'record_change',
      runAs: 'user',
      nodes: [
        { id: 'start', type: 'start', config: {} },
        {
          id: 'u',
          type: 'update_record',
          label: 'Close',
          config: { objectName: 'crm_case', fields: { is_sla_violated: true, closed_at: '{now}', subject: 'x' } },
        },
      ],
      edges: [],
    };
    const findings = validateReadonlyFlowWrites({ objects: [twoReadonly], flows: [flow] });
    expect(findings).toHaveLength(2);
    expect(findings.every((f) => f.severity === 'error')).toBe(true);
    expect(findings.map((f) => f.path)).toEqual([
      'flows[0].nodes[1].config.fields.is_sla_violated',
      'flows[0].nodes[1].config.fields.closed_at',
    ]);
  });

  it('handles array-shaped object.fields', () => {
    const arrObject = {
      name: 'crm_lead',
      fields: [
        { name: 'converted_account', type: 'lookup', readonly: true },
        { name: 'company', type: 'text' },
      ],
    };
    const flow = {
      name: 'convert',
      type: 'record_change',
      runAs: 'user',
      nodes: [
        { id: 'start', type: 'start', config: {} },
        { id: 'u', type: 'update_record', label: 'Convert', config: { objectName: 'crm_lead', fields: { converted_account: '{acct}' } } },
      ],
      edges: [],
    };
    const findings = validateReadonlyFlowWrites({ objects: [arrObject], flows: [flow] });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
  });

  // ── readonlyWhen → WARNING ───────────────────────────────────────────
  it('warns (not errors) when writing a readonlyWhen field', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ amount: 5000 }, { runAs: 'user' })],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(FLOW_UPDATE_READONLY_WHEN_FIELD);
    expect(findings[0].message).toContain('where its predicate is TRUE');
    // [#22161] The bulk-update reach is `os explain flow-update-readonly-when-field`.
    expect(explanationOf(FLOW_UPDATE_READONLY_WHEN_FIELD)).toContain(
      'a bulk update strips it from every matched row once any one of them is locked',
    );
  });

  // The hint is the WHOLE product of an advisory rule - the finding blocks
  // nothing, so the sentence is all the author acts on. This one used to read
  // "run the flow runAs:'system'", which is advice to widen a write's
  // privileges for NO behaviour change: the conditional strip has no `isSystem`
  // guard at all, so the elevated run drops the field on a locked record
  // exactly as the user run does.
  it('does NOT offer elevation as the remedy — runAs:system does not waive the conditional lock', () => {
    const [finding] = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ amount: 5000 }, { runAs: 'user' })],
    });

    // The refusal, and the reason that makes it checkable rather than a slogan.
    // Pinned against "LOCK 2 - isSystem does NOT exempt a caller-supplied value"
    // in `engine-readonly-when-derived-writes.test.ts`, and the strict-mode
    // sibling's "covers readonlyWhen too - the arm a trusted (isSystem) caller
    // can still hit".
    // [#22161] The `fix:` line refuses elevation in one clause; the slogan and
    // its reasons are the explanation's, one command away.
    const why = explanationOf(FLOW_UPDATE_READONLY_WHEN_FIELD);
    expect(why).toContain('elevation is no workaround');
    expect(finding.hint).toContain('NOT waived by a system context');
    expect(finding.hint).not.toMatch(/run the flow runAs:'system'/);

    // The two remedies that DO work, both named — the same pair the action and
    // hook siblings offer. (2) is #9107: the strip judges the CALLER's entry
    // payload, so a hook-derived value lands even on a locked record ("THE
    // REPORT: a hook-derived value on a TRUE readonlyWhen field now LANDS").
    expect(finding.hint).toContain('readonlyWhen predicate is FALSE');
    expect(finding.hint).toContain('beforeUpdate hook');
    expect(why).toContain('does land, even on a locked record');

    // The static-`readonly` sibling hint keeps recommending runAs:'system',
    // because for THAT strip elevation really is the intended channel. The two
    // disagree for a reason; pinned here so a future sweep cannot flatten them.
    const staticFinding = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ approval_status: 'approved' }, { runAs: 'user' })],
    })[0];
    expect(staticFinding.rule).toBe(FLOW_UPDATE_READONLY_FIELD);
    expect(staticFinding.hint).toContain("runAs:'system'");
  });

  it('separates readonly (error) + readonlyWhen (warning) + plain (clean) in one node', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ approval_status: 'approved', amount: 1, notes: 'hi' }, { runAs: 'user' })],
    });
    expect(findings).toHaveLength(2);
    expect(findings.find((f) => f.severity === 'error')?.path).toBe('flows[0].nodes[1].config.fields.approval_status');
    expect(findings.find((f) => f.severity === 'warning')?.path).toBe('flows[0].nodes[1].config.fields.amount');
  });

  // ── clean: runAs:system is the intended maintenance channel ───────────
  // …for the STATIC strip, and only for it. The engine skips
  // `stripReadonlyFields` under `if (!opCtx.context?.isSystem)`, so an elevated
  // flow maintaining a `readonly:true` column is the intended channel and stays
  // silent. Paired with the `readonlyWhen` case below, which is the OTHER half
  // of the same run identity — the two must not move together (#14201).
  it('does NOT flag a runAs:system flow writing a STATIC readonly field (elevated writer bypasses that strip)', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ approval_status: 'approved' }, { runAs: 'system' })],
    });
    expect(findings).toEqual([]);
  });

  // ── runAs:system + readonlyWhen → still a WARNING (#14201) ────────────
  // `stripReadonlyWhenFields` is called on the update path with NO `isSystem`
  // guard at all (engine.ts, the #9107 note: "`isSystem` is still NOT an
  // exemption here, unlike the static strip below"), pinned from both sides as
  // "LOCK 2 — isSystem does NOT exempt a caller-supplied value"
  // (`engine-readonly-when-derived-writes.test.ts`) and "covers readonlyWhen
  // too — the arm a trusted (isSystem) caller can still hit"
  // (`engine-readonly-strict-writes.test.ts`). So the elevated flow's write
  // vanishes on a locked record exactly as a user run's does, and the rule that
  // exists to surface that silent no-op has to say so on the very flow class
  // its own hint tells the author elevation cannot save.
  it('warns when a runAs:system flow writes a readonlyWhen field (elevation does NOT waive the conditional strip)', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ amount: 5000 }, { runAs: 'system' })],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(FLOW_UPDATE_READONLY_WHEN_FIELD);
    expect(findings[0].path).toBe('flows[0].nodes[1].config.fields.amount');
    // The message states the run identity it was judged under, so a reader of
    // the finding cannot mistake it for the user-run case.
    expect(findings[0].message).toContain("runAs:'system'");
    expect(findings[0].message).toContain('where its predicate is TRUE');
    expect(findings[0].hint).toContain('NOT waived by a system context');
  });

  it('reports ONLY the conditional half for a runAs:system node writing both kinds in one payload', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ approval_status: 'approved', amount: 5000, notes: 'hi' }, { runAs: 'system' })],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].path).toBe('flows[0].nodes[1].config.fields.amount');
    expect(findings.some((f) => f.rule === FLOW_UPDATE_READONLY_FIELD)).toBe(false);
  });

  // A field declaring BOTH flags: under `runAs:'system'` the static strip is
  // skipped and the conditional one is not, so the truthful finding is the
  // warning — not silence (the old flow-level skip) and not the error (which
  // would state something false about an elevated write).
  it('falls through to the conditional branch for a field declaring readonly AND readonlyWhen under runAs:system', () => {
    const bothFlags = {
      name: 'crm_opportunity',
      fields: {
        approval_status: { type: 'text', readonly: true, readonlyWhen: "record.stage == 'closed_won'" },
      },
    };
    const systemFindings = validateReadonlyFlowWrites({
      objects: [bothFlags],
      flows: [flowWith({ approval_status: 'approved' }, { runAs: 'system' })],
    });
    expect(systemFindings).toHaveLength(1);
    expect(systemFindings[0].severity).toBe('warning');
    expect(systemFindings[0].rule).toBe(FLOW_UPDATE_READONLY_WHEN_FIELD);

    // Unchanged for a user run: the static strip applies there, and the certain
    // no-op outranks the conditional one.
    const userFindings = validateReadonlyFlowWrites({
      objects: [bothFlags],
      flows: [flowWith({ approval_status: 'approved' }, { runAs: 'user' })],
    });
    expect(userFindings).toHaveLength(1);
    expect(userFindings[0].severity).toBe('error');
    expect(userFindings[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
  });

  // Nesting is orthogonal to run identity: the walk reaches an elevated flow's
  // nested regions on the conditional branch too.
  it('reaches a readonlyWhen write nested in a loop body under runAs:system', () => {
    const flow = {
      name: 'sweep_system',
      runAs: 'system',
      nodes: [
        {
          id: 'each',
          type: 'loop',
          label: 'Each',
          config: {
            collection: { dialect: 'cel', source: 'items' },
            body: {
              nodes: [
                { id: 'u', type: 'update_record', label: 'U', config: { objectName: 'crm_opportunity', fields: { amount: 1 } } },
              ],
              edges: [],
            },
          },
        },
      ],
      edges: [],
    };
    const findings = validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [flow] });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].path).toBe('flows[0].nodes[0].config.body.nodes[0].config.fields.amount');
  });

  // create_record under elevation is clean on BOTH branches, for two different
  // reasons: the static strip is skipped by `runAs:'system'` (elevation, not
  // INSERT — see the block below), and a `readonlyWhen` predicate has no prior
  // record to evaluate on an insert.
  it('does NOT flag create_record writing a readonlyWhen field under runAs:system', () => {
    const flow = {
      name: 'seed_opp_system',
      type: 'record_change',
      runAs: 'system',
      nodes: [
        { id: 'start', type: 'start', config: {} },
        { id: 'c', type: 'create_record', label: 'Create', config: { objectName: 'crm_opportunity', fields: { amount: 10 } } },
      ],
      edges: [],
    };
    expect(validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [flow] })).toEqual([]);
  });

  // ── create_record: the STATIC shape is the same certain no-op (#15394) ──
  //
  // This block used to be a GREEN control justified by "create_record is
  // engine-exempt from the readonly strip", then (after #14147) a GREEN control
  // that named itself a scan gap. The maintainer ruling of 2026-09-03 (option C)
  // put `stripReadonlyFields` inside `engine.insert` for a non-system caller,
  // and a `create_record` node without `runAs:'system'` is exactly that caller:
  // the row lands WITHOUT the column and the step reports success (measured end
  // to end in service-automation's `create-record-readonly-drop.test.ts`). So
  // the case FLIPS to red here, at the severity the static shape carries on
  // `update_record` — and its conditional-shape twins below stay green, because
  // the engine still runs no `readonlyWhen` strip on INSERT.
  describe('create_record', () => {
    const createFlow = (fields: Record<string, unknown>, flowOverrides: Record<string, unknown> = {}, config: Record<string, unknown> = {}) => ({
      name: 'seed_opp',
      type: 'record_change',
      nodes: [
        { id: 'start', type: 'start', config: {} },
        { id: 'c', type: 'create_record', label: 'Create', config: { objectName: 'crm_opportunity', fields, ...config } },
      ],
      edges: [],
      ...flowOverrides,
    });

    it('errors when a runAs:user create_record writes a static-readonly field — flipped from the #15394 GREEN control', () => {
      const findings = validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [createFlow({ approval_status: 'approved' }, { runAs: 'user' })] });
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
      expect(findings[0].path).toBe('flows[0].nodes[1].config.fields.approval_status');
      expect(findings[0].where).toBe('flow "seed_opp" › node "Create"');
      // The message states the verb it was judged on and what actually happens
      // — the row is created without the column — not the update sentence.
      expect(findings[0].message).toContain('INSERT');
      expect(findings[0].message).toContain('created WITHOUT this column');
      // No tracker id in the string an author reads (`check:doc-authoring`);
      // the ruling's id lives in the rule's comment.
      expect(findings[0].message).not.toMatch(/#\d{4,}/);
      expect(findings[0].message).not.toContain('UPDATE');
      // The remedy names the create verb, the system channel and the own-object
      // beforeInsert stamp.
      expect(findings[0].hint).toContain("runAs:'system'");
      expect(findings[0].hint).toContain('create_record');
      expect(findings[0].hint).toContain('beforeInsert');
    });

    it('errors when runAs is unauthored (defaults to user) — same as update_record', () => {
      const findings = validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [createFlow({ approval_status: 'approved' })] });
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
    });

    it('resolves the create target via the `object` alias, exactly like update_record', () => {
      const findings = validateReadonlyFlowWrites({
        objects: [opportunityObject],
        flows: [createFlow({ approval_status: 'approved' }, { runAs: 'user' }, { objectName: undefined, object: 'crm_opportunity' })],
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
    });

    // The elevation exemption gates the static branch on create exactly as on
    // update: a `runAs:'system'` create legitimately SEEDS a readonly column
    // (the runtime measurement's second case: "seeding a readonly column at
    // create time is a SYSTEM act").
    it('does NOT flag a runAs:system create_record writing a static-readonly field (the intended seeding channel)', () => {
      expect(validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [createFlow({ approval_status: 'approved' }, { runAs: 'system' })] })).toEqual([]);
    });

    // ⛔ No conditional finding on a create: the engine runs no `readonlyWhen`
    // strip on INSERT ("INSERT stays exempt", engine.ts), so a warning here
    // would state something false about a write that lands. The control is the
    // same payload on an update_record, which does draw the warning.
    it('does NOT warn on a runAs:user create_record writing a readonlyWhen field — INSERT stays exempt from the conditional strip', () => {
      expect(validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [createFlow({ amount: 10 }, { runAs: 'user' })] })).toEqual([]);
      const control = validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [flowWith({ amount: 10 }, { runAs: 'user' })] });
      expect(control).toHaveLength(1);
      expect(control[0].rule).toBe(FLOW_UPDATE_READONLY_WHEN_FIELD);
    });

    it('separates readonly (error) + readonlyWhen (silent) + plain (clean) in one create_record', () => {
      const findings = validateReadonlyFlowWrites({
        objects: [opportunityObject],
        flows: [createFlow({ approval_status: 'approved', amount: 10, notes: 'hi' }, { runAs: 'user' })],
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
      expect(findings[0].path).toBe('flows[0].nodes[1].config.fields.approval_status');
    });

    // Where create and update DIFFER under elevation: a field declaring BOTH
    // flags falls through to the conditional warning on an elevated update
    // (the strip that is not waived), but is clean on an elevated create — no
    // static strip (elevation) and no conditional strip (INSERT) apply.
    it('is clean for a field declaring readonly AND readonlyWhen under runAs:system — unlike the same update_record', () => {
      const bothFlags = {
        name: 'crm_opportunity',
        fields: { approval_status: { type: 'text', readonly: true, readonlyWhen: "record.stage == 'closed_won'" } },
      };
      expect(validateReadonlyFlowWrites({ objects: [bothFlags], flows: [createFlow({ approval_status: 'approved' }, { runAs: 'system' })] })).toEqual([]);
      const updateControl = validateReadonlyFlowWrites({ objects: [bothFlags], flows: [flowWith({ approval_status: 'approved' }, { runAs: 'system' })] });
      expect(updateControl).toHaveLength(1);
      expect(updateControl[0].rule).toBe(FLOW_UPDATE_READONLY_WHEN_FIELD);
      // ...and under a user run the static error outranks, on both verbs.
      const userCreate = validateReadonlyFlowWrites({ objects: [bothFlags], flows: [createFlow({ approval_status: 'approved' }, { runAs: 'user' })] });
      expect(userCreate).toHaveLength(1);
      expect(userCreate[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
    });

    it('reaches a create_record nested in a loop body', () => {
      const flow = {
        name: 'fan_out',
        runAs: 'user',
        nodes: [
          {
            id: 'each',
            type: 'loop',
            label: 'Each',
            config: {
              collection: { dialect: 'cel', source: 'items' },
              body: {
                nodes: [
                  { id: 'c', type: 'create_record', label: 'C', config: { objectName: 'crm_opportunity', fields: { approval_status: 'approved' } } },
                ],
                edges: [],
              },
            },
          },
        ],
        edges: [],
      };
      const findings = validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [flow] });
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].path).toBe('flows[0].nodes[0].config.body.nodes[0].config.fields.approval_status');
      expect(findings[0].where).toBe('flow "fan_out" › loop "Each" › body › node "C"');
    });

    // The engine's create-side strip does not judge a PLATFORM-INTERNAL object
    // at all (`staticReadonlyInsertSubject`: a `sys_` name, or one of the four
    // `managedBy` buckets whose own 403 write guard governs it), so a create
    // finding there would describe a strip that never runs. The UPDATE path
    // applies no such exclusion, which the update controls pin.
    it.each([
      ['a sys_ object', { name: 'sys_audit_entry', fields: { verdict: { type: 'text', readonly: true } } }],
      ['an engine-owned object', { name: 'audit_entry', managedBy: 'engine-owned', fields: { verdict: { type: 'text', readonly: true } } }],
      ['an append-only object', { name: 'audit_trail', managedBy: 'append-only', fields: { verdict: { type: 'text', readonly: true } } }],
      // [ADR-0153 D4] a pulled copy — the engine write guard refuses a member's write on it.
      ['a synced object', { name: 'erp_order_copy', managedBy: 'synced', fields: { verdict: { type: 'text', readonly: true } } }],
      ['a better-auth object', { name: 'identity_row', managedBy: 'better-auth', fields: { verdict: { type: 'text', readonly: true } } }],
    ])('does NOT flag a create_record into %s — outside the create-side strip; the same update_record is still flagged', (_label, platformObject) => {
      const create = {
        name: 'seed_audit',
        runAs: 'user',
        nodes: [{ id: 'c', type: 'create_record', label: 'C', config: { objectName: platformObject.name, fields: { verdict: 'ok' } } }],
        edges: [],
      };
      expect(validateReadonlyFlowWrites({ objects: [platformObject], flows: [create] })).toEqual([]);
      const update = {
        ...create,
        nodes: [{ id: 'u', type: 'update_record', label: 'U', config: { objectName: platformObject.name, filter: { id: { dialect: 'cel', source: 'id' } }, fields: { verdict: 'ok' } } }],
      };
      const control = validateReadonlyFlowWrites({ objects: [platformObject], flows: [update] });
      expect(control).toHaveLength(1);
      expect(control[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
    });

    // [#15719] …and the other half of the same narrowing: an app-authored
    // object in a USER-WRITABLE bucket IS judged on create now, so suppressing
    // the finding would hide a strip that really happens.
    it.each([
      ['platform', 'deal_platform'],
      ['config', 'deal_config'],
      ['system-data', 'deal_system_data'],
    ])('DOES flag a create_record into a `managedBy: %s` object — the strip reaches it', (bucket, objectName) => {
      const userWritable = { name: objectName, managedBy: bucket, fields: { verdict: { type: 'text', readonly: true } } };
      const create = {
        name: 'seed_deal',
        runAs: 'user',
        nodes: [{ id: 'c', type: 'create_record', label: 'C', config: { objectName, fields: { verdict: 'ok' } } }],
        edges: [],
      };
      const findings = validateReadonlyFlowWrites({ objects: [userWritable], flows: [create] });
      expect(findings).toHaveLength(1);
      expect(findings[0].rule).toBe(FLOW_UPDATE_READONLY_FIELD);
      expect(findings[0].path).toBe('flows[0].nodes[0].config.fields.verdict');
    });

    // [ADR-0153 D4] This mirror of objectql's `PLATFORM_INTERNAL_MANAGED_BUCKETS`
    // is pinned against the spec enum: every bucket the enum declares lands on
    // exactly one side, so a new bucket fails here until it is classified.
    it('classifies EVERY `managedBy` value the spec enum declares — a new bucket fails here', () => {
      const PLATFORM_INTERNAL = ['engine-owned', 'append-only', 'synced', 'better-auth'];
      const USER_WRITABLE = ['platform', 'config', 'system-data'];
      const enumDef = (ObjectSchema.shape.managedBy as any)?.def?.innerType
        ?? (ObjectSchema.shape.managedBy as any)?._def?.innerType;
      const declared: string[] = [...(enumDef?.options ?? [])];
      expect(declared.length, 'the enum must be readable').toBeGreaterThan(0);
      expect([...declared].sort()).toEqual([...PLATFORM_INTERNAL, ...USER_WRITABLE].sort());
      for (const bucket of declared) {
        const objectName = `deal_${bucket.replace(/-/g, '_')}`;
        const obj = { name: objectName, managedBy: bucket, fields: { verdict: { type: 'text', readonly: true } } };
        const create = {
          name: 'seed_deal',
          runAs: 'user',
          nodes: [{ id: 'c', type: 'create_record', label: 'C', config: { objectName, fields: { verdict: 'ok' } } }],
          edges: [],
        };
        const findings = validateReadonlyFlowWrites({ objects: [obj], flows: [create] });
        expect(findings.length, bucket).toBe(PLATFORM_INTERNAL.includes(bucket) ? 0 : 1);
      }
    });

    it('skips a templated objectName and a non-literal fields map on create, as on update', () => {
      expect(validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [createFlow({ approval_status: 'x' }, { runAs: 'user' }, { objectName: '{target}' })] })).toEqual([]);
      expect(validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [createFlow('{payload}' as unknown as Record<string, unknown>, { runAs: 'user' })] })).toEqual([]);
    });
  });

  // ── clean: plain writable field ──────────────────────────────────────
  it('does NOT flag writes to a plain writable field', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ notes: 'updated' }, { runAs: 'user' })],
    });
    expect(findings).toEqual([]);
  });

  // ── clean: not statically knowable ───────────────────────────────────
  it('skips a templated objectName (dynamic target)', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ approval_status: 'approved' }, { runAs: 'user' }, { objectName: '{targetObject}' })],
    });
    expect(findings).toEqual([]);
  });

  it('skips a non-literal fields map (dynamic write payload)', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith('{allFields}', { runAs: 'user' })],
    });
    expect(findings).toEqual([]);
  });

  it('skips an object not defined in this stack (another package)', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [], // crm_opportunity not present
      flows: [flowWith({ approval_status: 'approved' }, { runAs: 'user' })],
    });
    expect(findings).toEqual([]);
  });

  // Unknown fields belong to `flow-node-write-unknown-field`
  // (validate-flow-node-writes.ts). Pinned here so the two rules cannot start
  // double-reporting the same key.
  it('does NOT flag an unknown field (the flow-node write rule owns that)', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [flowWith({ nonexistent_field: 'x' }, { runAs: 'user' })],
    });
    expect(findings).toEqual([]);
  });

  // ── shape robustness ─────────────────────────────────────────────────
  it('returns [] for a stack with no flows', () => {
    expect(validateReadonlyFlowWrites({ objects: [opportunityObject] })).toEqual([]);
    expect(validateReadonlyFlowWrites({})).toEqual([]);
  });

  it('falls back to node id then index for the location label', () => {
    const flow = {
      name: 'f',
      runAs: 'user',
      nodes: [{ id: 'my_node', type: 'update_record', config: { objectName: 'crm_opportunity', fields: { approval_status: 'x' } } }],
      edges: [],
    };
    const findings = validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [flow] });
    expect(findings[0].where).toBe('flow "f" › node "my_node"');
    expect(findings[0].path).toBe('flows[0].nodes[0].config.fields.approval_status');
  });

  // ── nested regions (#4380) ───────────────────────────────────────────
  // A readonly write inside a `catch` branch is the same certain no-op as one
  // at the top level, and this rule gates on it.
  it('reaches an update_record nested in a try_catch catch branch', () => {
    const flow = {
      name: 'sync',
      runAs: 'user',
      nodes: [
        { id: 'start', type: 'start', config: {} },
        {
          id: 'guard',
          type: 'try_catch',
          label: 'Guard',
          config: {
            try: { nodes: [], edges: [] },
            catch: {
              nodes: [
                {
                  id: 'flag',
                  type: 'update_record',
                  label: 'Flag',
                  config: { objectName: 'crm_opportunity', fields: { approval_status: 'x' } },
                },
              ],
              edges: [],
            },
          },
        },
      ],
      edges: [],
    };
    const findings = validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [flow] });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('flows[0].nodes[1].config.catch.nodes[0].config.fields.approval_status');
    expect(findings[0].where).toBe('flow "sync" › try_catch "Guard" › catch › node "Flag"');
  });

  it('reaches an update_record nested in a loop body', () => {
    const flow = {
      name: 'sweep',
      runAs: 'user',
      nodes: [
        {
          id: 'each',
          type: 'loop',
          label: 'Each',
          config: {
            collection: { dialect: 'cel', source: 'items' },
            body: {
              nodes: [
                { id: 'u', type: 'update_record', label: 'U', config: { objectName: 'crm_opportunity', fields: { amount: 1 } } },
              ],
              edges: [],
            },
          },
        },
      ],
      edges: [],
    };
    const findings = validateReadonlyFlowWrites({ objects: [opportunityObject], flows: [flow] });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning'); // readonlyWhen field
    expect(findings[0].path).toBe('flows[0].nodes[0].config.body.nodes[0].config.fields.amount');
  });
});

// [#32666] `runAs:'system'` is the remedy for a flow automation runs, but a
// button or action cannot start an elevated autolaunched flow for a user: the
// start-admission rule answers 403 (`packages/runtime/src/flow-start-admission.ts`).
// So on an autolaunched flow, the type a record action button names, the fix
// line names the elevated flow a button can start. Only that clause is pinned;
// the wording around it is the fix line's own. Declared before the #22161
// one-line pins below, which read what these cases fire.
describe('[#32666] the fix line names what a button can start elevated', () => {
  const BUTTON_ENTRY_CLAUSE = "a 'screen' or 'api' flow";
  const findingFor = (flowType: string, nodeType: 'update_record' | 'create_record') => {
    const findings = validateReadonlyFlowWrites({
      objects: [opportunityObject],
      flows: [{
        name: 'submit_for_approval',
        type: flowType,
        nodes: [
          { id: 'start', type: 'start', config: {} },
          { id: 'w', type: nodeType, label: 'Write', config: { objectName: 'crm_opportunity', fields: { approval_status: 'pending' } } },
        ],
        edges: [],
      }],
    });
    expect(findings.map((f) => f.rule)).toEqual([FLOW_UPDATE_READONLY_FIELD]);
    return findings[0];
  };

  it.each(['update_record', 'create_record'] as const)('an autolaunched %s names a screen or api flow and the subflow route beside runAs:\'system\'', (nodeType) => {
    const { hint } = findingFor('autolaunched', nodeType);
    expect(hint).toContain(BUTTON_ENTRY_CLAUSE);
    expect(hint).toContain('subflow node');
    expect(hint).toContain("runAs:'system'");
    expect(hint).toContain(nodeType);
  });

  it('an autolaunched create_record leads with the beforeInsert stamp, which a button-started run keeps', () => {
    expect(findingFor('autolaunched', 'create_record').hint).toMatch(/^Stamp 'approval_status' in a beforeInsert hook/);
  });

  it.each(['record_change', 'schedule', 'screen', 'api'])('a %s flow keeps the plain runAs:\'system\' remedy', (flowType) => {
    // A record_change / schedule flow starts on its own trigger, where
    // elevation is admitted; a screen / api flow is itself an entry a button
    // can start elevated. Neither needs the clause.
    for (const nodeType of ['update_record', 'create_record'] as const) {
      const { hint } = findingFor(flowType, nodeType);
      expect(hint, `${flowType} ${nodeType}`).toMatch(/^Declare the flow runAs:'system'/);
      expect(hint, `${flowType} ${nodeType}`).not.toContain(BUTTON_ENTRY_CLAUSE);
      expect(hint, `${flowType} ${nodeType}`).not.toContain('subflow node');
    }
  });

  it('`os explain flow-update-readonly-field` states the limit and both elevated routes a button can reach', () => {
    const text = explanationOf(FLOW_UPDATE_READONLY_FIELD);
    expect(text).toContain('PERMISSION_DENIED');
    expect(text).toContain('a `screen` or `api` flow');
    expect(text).toContain('`subflow` node calls the elevated flow');
  });
});

describe('[#22161] one-line verdicts — the rule ids this file shortened', () => {
  it('every verdict the cases above fired for those ids is one line of at most 200 characters', () => {
    // The coverage control first: each shortened id fired at least once, so
    // the shape assertion below cannot pass over an empty record.
    expect([...new Set(firedShortened.map((f) => f.rule))].sort()).toEqual([...SHORTENED_RULE_IDS].sort());
    for (const f of firedShortened) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  // What each verdict stopped saying, which `os explain RULE_ID` now prints.
  const MOVED: Record<string, readonly string[]> = {
    [FLOW_UPDATE_READONLY_FIELD]: ['still reports success', 'defaultValue', 'run-time warning naming the dropped field', 'bypasses the static strip'],
    [FLOW_UPDATE_READONLY_WHEN_FIELD]: ['bulk update', 'NOT waived by a system context', 'beforeUpdate', 'INSERT is never judged'],
  };

  it('covers exactly the shortened ids', () => {
    expect(Object.keys(MOVED).sort()).toEqual([...SHORTENED_RULE_IDS].sort());
  });

  it.each([...SHORTENED_RULE_IDS])('`os explain %s` carries what its verdict no longer says', (rule) => {
    const explanation = explainRule(rule);
    expect(explanation, `no \`os explain ${rule}\` entry`).toBeDefined();
    const text = explanation!.paragraphs.join('\n');
    for (const fact of MOVED[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 13: the `fix:` line. The static id names its routes in one
// line per verb (runAs:'system', the create-time beforeInsert stamp, removing
// the field); the readonlyWhen id names its two routes and the refusal of
// elevation. Why each route works, the drop-the-field alternative and that the
// warning never blocks a build are the ids' explanations.
describe('[#22161] one-line fixes — the rule ids this file shortened', () => {
  it('every `fix:` line the cases above fired for those ids is one line of at most 200 characters', () => {
    const converted = firedShortened;
    // Coverage control: both ids fired, and the static id on both verbs.
    expect([...new Set(converted.map((f) => f.rule))].sort()).toEqual([...SHORTENED_RULE_IDS].sort());
    for (const verb of ['create_record', 'update_record']) {
      expect(converted.some((f) => f.rule === FLOW_UPDATE_READONLY_FIELD && f.hint.includes(verb)), verb).toBe(true);
    }
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  const MOVED_FROM_FIX: Record<string, readonly string[]> = {
    [FLOW_UPDATE_READONLY_FIELD]: [
      'governs the end-user and API surface, not trusted system writers',
      'Seeding a readonly column at create time is a SYSTEM act',
      "hook-assigned key is the hook's write, not a caller-supplied one, and survives the strip",
    ],
    [FLOW_UPDATE_READONLY_WHEN_FIELD]: [
      'elevation is no workaround',
      'does land, even on a locked record',
      'remove the field from the `update_record` node',
      'The warning never blocks a build',
    ],
  };

  it.each([...SHORTENED_RULE_IDS])('`os explain %s` carries what its `fix:` line no longer says', (rule) => {
    const text = explanationOf(rule);
    for (const fact of MOVED_FROM_FIX[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#35114] The implicit roll-up lock: the engine reads every `summary` field as
// `readonly: true` on create and on update, declared or not, so a non-system
// flow write of one is dropped. Reported at its own id as a WARNING (area
// ruling, claim amendment 7035408057, option B), never as the static id's
// ERROR, so a build that passed before keeps passing.
describe('validateReadonlyFlowWrites · a roll-up summary field without readonly: true', () => {
  const accountObject = {
    name: 'crm_account',
    label: 'Account',
    fields: {
      name: { type: 'text' },
      // The card's shape: a roll-up with no `readonly`.
      order_total: { type: 'summary', summaryOperations: { object: 'crm_order', field: 'amount', function: 'sum' } },
      // A roll-up its author did declare read-only: the static branch's.
      order_count: { type: 'summary', readonly: true, summaryOperations: { object: 'crm_order', function: 'count' } },
      credit_status: { type: 'text', readonly: true },
    },
  };

  /** A flow with one `nodeType` node writing `fields` on the account. */
  const flowWriting = (nodeType: 'create_record' | 'update_record', fields: Record<string, unknown>, runAs?: string) => ({
    name: 'sync_account',
    type: 'record_change',
    ...(runAs ? { runAs } : {}),
    nodes: [
      { id: 'start', type: 'start', config: {} },
      {
        id: 'w',
        type: nodeType,
        label: 'Write account',
        config: {
          objectName: 'crm_account',
          ...(nodeType === 'update_record' ? { filter: { id: { dialect: 'cel', source: 'recordId' } } } : {}),
          fields,
        },
      },
    ],
    edges: [],
  });

  it.each(['create_record', 'update_record'] as const)('a %s writing the roll-up under a user run: one warning, at its own id', (nodeType) => {
    const findings = validateReadonlyFlowWrites({
      objects: [accountObject],
      flows: [flowWriting(nodeType, { name: 'Acme', order_total: 100 })],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: FLOW_UPDATE_SUMMARY_FIELD,
      path: 'flows[0].nodes[1].config.fields.order_total',
      where: 'flow "sync_account" › node "Write account"',
    });
    expect(findings[0].message).toContain("roll-up summary field 'order_total' of object 'crm_account'");
    expect(findings[0].message).toContain('on create and update alike');
    expect(findings[0].message).not.toContain('\n');
    expect(findings[0].message.length).toBeLessThanOrEqual(200);
    expect(findings[0].hint).toContain(nodeType);
    expect(findings[0].hint.length).toBeLessThanOrEqual(200);
  });

  it('control: a declared readonly field, roll-up or not, is still the static id at error', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [accountObject],
      flows: [flowWriting('update_record', { order_count: 3, credit_status: 'hold' }, 'user')],
    });
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [FLOW_UPDATE_READONLY_FIELD, 'error', 'flows[0].nodes[1].config.fields.order_count'],
      [FLOW_UPDATE_READONLY_FIELD, 'error', 'flows[0].nodes[1].config.fields.credit_status'],
    ]);
  });

  it('control: a write to a field that is not a roll-up draws nothing', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [accountObject],
      flows: [flowWriting('update_record', { name: 'Acme' }), flowWriting('create_record', { name: 'Acme' })],
    });
    expect(findings).toEqual([]);
  });

  it('[#47162] a runAs:system update writing a roll-up, declared readonly or not: one warning each, naming the elevation', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [accountObject],
      flows: [flowWriting('update_record', { order_total: 100, order_count: 3, credit_status: 'hold' }, 'system')],
    });
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [FLOW_UPDATE_SUMMARY_FIELD, 'warning', 'flows[0].nodes[1].config.fields.order_total'],
      [FLOW_UPDATE_SUMMARY_FIELD, 'warning', 'flows[0].nodes[1].config.fields.order_count'],
    ]);
    for (const f of findings) {
      expect(f.message).toContain("runAs:'system' included");
      expect(f.message.length).toBeLessThanOrEqual(200);
      // Elevation is no remedy here.
      expect(f.hint).not.toContain('runAs');
    }
  });

  it('[#47162] the fix for a declared-readonly roll-up an update writes is not elevation either', () => {
    const [finding] = validateReadonlyFlowWrites({ objects: [accountObject], flows: [flowWriting('update_record', { order_count: 3 })] });
    expect(finding).toMatchObject({ rule: FLOW_UPDATE_READONLY_FIELD, severity: 'error' });
    expect(finding.hint).not.toContain('runAs');
  });

  it('control: a runAs:system create_record writing the roll-up draws nothing, since the value is stored', () => {
    const findings = validateReadonlyFlowWrites({
      objects: [accountObject],
      flows: [flowWriting('create_record', { order_total: 100 }, 'system')],
    });
    expect(findings).toEqual([]);
  });

  it('`os explain flow-update-summary-field` says the engine drops it on both verbs and that it never blocks a build', () => {
    const text = explanationOf(FLOW_UPDATE_SUMMARY_FIELD);
    expect(text).toContain('on create and on update');
    expect(text).toContain('never blocks a build');
  });
});
