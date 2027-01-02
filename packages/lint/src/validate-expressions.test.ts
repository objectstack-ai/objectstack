import { readFileSync } from 'node:fs';

import { describe, it, expect } from 'vitest';
// #6713 — the residual-root table below is generated from the REAL baseline, not
// a copy of it: "a future `SCOPE_ROOTS` member is covered for free" is the whole
// argument for the allowlist, and a hand-copied list would go green on exactly
// the root the rule never saw.
import { SCOPE_ROOTS, buildScope, ExpressionEngine, validateExpression } from '@objectstack/formula';
import { EVALUATED_EXPRESSION_SOURCE_REQUIRED, ExpressionInputSchema, ObjectStackSchema } from '@objectstack/spec';
import { FieldSchema, InlineGridColumnSchema, ObjectFieldGroupSchema, ObjectSchema, SelectOptionSchema } from '@objectstack/spec/data';
import { EvalUserSchema } from '@objectstack/spec/identity';
import { SharingRuleSchema } from '@objectstack/spec/security';
import { AppLandingEntrySchema, AppSchema, BulkActionDefSchema } from '@objectstack/spec/ui';
// [#15137] The published refusal sentence a `value`-slot finding must lead
// with — asserted from the spec's own export, never re-spelled in a test.
import {
  ASSIGNMENT_VALUE_ENVELOPE_REFUSAL,
  PREDICATE_SLOT_STRING_REFUSAL,
  STRUCTURAL_CONDITION_SHAPE_REFUSAL,
  TEXT_SLOT_TEMPLATE_REFUSAL,
  TimeRelativeTriggerSchema,
  VALUE_SLOT_TEMPLATE_REFUSAL,
  flowNodeConfigRefusals,
  predicateSlotRefusal,
} from '@objectstack/spec/automation';

import {
  validateStackExpressions,
  runStackExpressionPasses,
  fieldRuleRootIssue,
  FIELD_RULE_BOUND_ROOTS,
  FIELD_RULE_NOWHERE_BOUND_ROOTS,
  FIELD_RULE_JUDGED_ROOTS,
} from './validate-expressions.js';
import type { ExprIssue } from './validate-expressions.js';
// [#34662] The rule id a flow condition's finding is reported under (bottom of this file).
import { EXPRESSION_INVALID, runAuthoringRules } from './authoring-rules.js';
// [#8405] Cross-site pin only — see the describe block at the bottom of this
// file. Not otherwise used here; validate-semantic-roles.test.ts owns the
// rest of this rule's coverage.
import { validateSemanticRoles, SEMANTIC_ROLE_FIELD_UNPROVISIONED } from './validate-semantic-roles.js';

describe('validateStackExpressions (ADR-0032 build-time)', () => {
  // [#29026] `rating` is required: a record-triggered flow comparing an
  // optional field with no `!= null` in front is refused by the null-guard
  // gate, and this suite's flows compare `rating` to pin other verdicts.
  const objects = [
    { name: 'crm_lead', fields: { rating: { type: 'number', required: true }, status: { type: 'text' } } },
  ];

  it('passes a clean stack', () => {
    const issues = validateStackExpressions({
      objects,
      flows: [{
        name: 'lead_flow',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-update' } },
          { id: 'check', type: 'decision', config: { condition: 'record.rating >= 4' } },
        ],
        edges: [{ id: 'e1', source: 'check', target: 'end', condition: 'record.rating < 4' }],
      }],
    });
    expect(issues).toHaveLength(0);
  });

  it('flags a brace-in-CEL condition with location + corrective message', () => {
    const issues = validateStackExpressions({
      objects,
      flows: [{
        name: 'lead_flow',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'crm_lead' } },
          { id: 'check', type: 'decision', config: { condition: '{record.rating} >= 4' } },
        ],
        edges: [],
      }],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].where).toContain("flow 'lead_flow'");
    expect(issues[0].where).toContain("node 'check'");
    expect(issues[0].message).toMatch(/map literal|bare reference/);
    expect(issues[0].source).toBe('{record.rating} >= 4');
  });

  it('flags an unknown record field against the resolved schema (did-you-mean)', () => {
    const issues = validateStackExpressions({
      objects,
      flows: [{
        name: 'lead_flow',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-update' } },
          { id: 'check', type: 'decision', config: { condition: 'record.raitng >= 4' } },
        ],
        edges: [],
      }],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/unknown field `raitng`/);
    expect(issues[0].message).toMatch(/did you mean `rating`/);
  });

  it('validates object validation-rule predicates too', () => {
    const issues = validateStackExpressions({
      objects: [
        { name: 'crm_lead', fields: { rating: {} }, validations: [{ name: 'r1', condition: '{record.rating} > 0' }] },
      ],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].where).toContain("validation 'r1'");
  });

  // #1870 — a `script` node that names no callable is a silent no-op.
  it('flags a script node that declares no function (#1870)', () => {
    const issues = validateStackExpressions({
      flows: [{
        name: 'helpdesk_flow',
        nodes: [
          { id: 'start', type: 'start', config: {} },
          { id: 'triage', type: 'script', config: {} },
        ],
        edges: [],
      }],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].where).toContain("node 'triage' (script) callable");
    expect(issues[0].message).toMatch(/declares no .*function/);
  });

  it('accepts a script node that names a function (#1870)', () => {
    const issues = validateStackExpressions({
      flows: [{
        name: 'helpdesk_flow',
        nodes: [
          { id: 'start', type: 'start', config: {} },
          { id: 'triage', type: 'script', config: { function: 'helpdesk.aiTriageStub' } },
        ],
        edges: [],
      }],
    });
    expect(issues).toHaveLength(0);
  });

  // #1870 DX — `functionName` is an accepted alias for `function`.
  it('accepts a script node that names a callable via the functionName alias', () => {
    const issues = validateStackExpressions({
      flows: [{
        name: 'helpdesk_flow',
        nodes: [
          { id: 'start', type: 'start', config: {} },
          { id: 'triage', type: 'script', config: { functionName: 'helpdesk.aiTriageStub' } },
        ],
        edges: [],
      }],
    });
    expect(issues).toHaveLength(0);
  });

  // #4343 — the retired dispatch keys. Naming them beats the generic "no
  // callable": they are what the author actually wrote, and each branch has a
  // different replacement.
  //
  // [#25767] Their tombstones were ≤16.x retirement kits and aged out of the
  // script config contract, so the contract now refuses each key as unknown —
  // one issue per key, naming the protocol upgrade guide — and the dispatch
  // prescription below rides beside those refusals, not instead of them.
  const REFUSED_RE = /Unrecognized key\(s\) on this script node config/;
  const split = (issues: ReturnType<typeof validateStackExpressions>) => ({
    refused: issues.filter((i) => REFUSED_RE.test(i.message)),
    rest: issues.filter((i) => !REFUSED_RE.test(i.message)),
  });

  it('flags a retired dispatch key and prescribes the replacement mechanism', () => {
    const issues = validateStackExpressions({
      flows: [{
        name: 'helpdesk_flow',
        nodes: [
          { id: 'start', type: 'start', config: {} },
          { id: 'mail', type: 'script', config: { actionType: 'email', template: 't', recipients: ['a'] } },
        ],
        edges: [],
      }],
    });
    const { refused, rest } = split(issues);
    expect(refused).toHaveLength(3);
    for (const r of refused) expect(r.message).toContain('https://objectstack.ai/docs/protocol-upgrade');
    expect(rest).toHaveLength(1);
    expect(rest[0].message).toMatch(/made `script` a call to a registered function\./);
    expect(rest[0].message).toMatch(/config\.actionType/);
    expect(rest[0].message).toMatch(/config\.template/);
    expect(rest[0].message).toMatch(/`notify` node/);
    expect(rest[0].message).not.toMatch(/os migrate meta --from 16/);
    // #7030 — house sentence (#6856 route D): names the TOOL's behaviour, never
    // the retired key's fate. This branch can DELETE the key outright
    // (`template`/`recipients`/`variables`/`script`), so "rewrite it" read two
    // ways ("it" = the key vs. "it" = your sources); #9529 then withdrew the
    // automatic-rewrite claim outright, and #9591 names `--write`, which writes
    // only the edits it can prove — never the unqualified claim. Pinned here AND class-wide in
    // `retired-key-migrate-sentence.test.ts` (widened to `packages/lint/src`).
    expect(rest[0].message).toMatch(
      /This edit left `os migrate meta` with the protocol-16\.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https:\/\/objectstack\.ai\/docs\/protocol-upgrade\.$/,
    );
    expect(rest[0].message).not.toMatch(/rewrite it automatically/);
    expect(rest[0].message).not.toMatch(/rewrite existing sources automatically/);
  });

  it('tells a shorthand actionType exactly where its name belongs', () => {
    const issues = validateStackExpressions({
      flows: [{
        name: 'helpdesk_flow',
        nodes: [
          { id: 'start', type: 'start', config: {} },
          { id: 'triage', type: 'script', config: { actionType: 'helpdesk.aiTriageStub' } },
        ],
        edges: [],
      }],
    });
    const { refused, rest } = split(issues);
    expect(refused).toHaveLength(1);
    expect(rest).toHaveLength(1);
    expect(rest[0].message).toMatch(/function: 'helpdesk\.aiTriageStub'/);
  });

  it('flags an inline script body — the runtime never executed it', () => {
    const issues = validateStackExpressions({
      flows: [{
        name: 'helpdesk_flow',
        nodes: [
          { id: 'start', type: 'start', config: {} },
          { id: 'inline', type: 'script', config: { script: 'variables.x = 1;' } },
        ],
        edges: [],
      }],
    });
    const { refused, rest } = split(issues);
    expect(refused).toHaveLength(1);
    expect(rest).toHaveLength(1);
    expect(rest[0].message).toMatch(/config\.script/);
  });

  // #1928 — bare field references are silently null in `record`-scoped sites
  // (field formulas + validation predicates) but correct in flattened flow
  // conditions. The validator wires the scope per site.
  describe('bare-reference detection by site scope (#1928)', () => {
    it('flags a bare reference in a field formula', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_opportunity',
          fields: {
            amount: { type: 'currency' },
            probability: { type: 'percent' },
            expected_revenue: { type: 'formula', name: 'expected_revenue', expression: 'amount * probability / 100' },
          },
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].where).toContain("field 'expected_revenue' expression");
      expect(issues[0].message).toMatch(/bare reference `(amount|probability)`/);
    });

    it('flags a bare reference in a validation predicate', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_lead',
          fields: { lead_score: { type: 'number' } },
          validations: [{ name: 'lead_score_range', condition: 'lead_score != null && lead_score > 100' }],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].where).toContain("validation 'lead_score_range'");
      expect(issues[0].message).toMatch(/bare reference `lead_score`/);
    });

    it('accepts the record-qualified forms', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_opportunity',
          fields: {
            amount: { type: 'currency' },
            probability: { type: 'percent' },
            expected_revenue: { type: 'formula', name: 'expected_revenue', expression: 'record.amount * record.probability / 100' },
          },
          validations: [{ name: 'amt', condition: 'record.amount != null && record.amount >= 0' }],
        }],
      });
      expect(issues).toHaveLength(0);
    });

    // #3306 — a formula field doing date arithmetic type-checks clean (dyn operands)
    // but nulls at runtime. The stack gate must turn it RED with a corrective
    // message — this is the exact shape that shipped in the `hr` template.
    it('flags a formula field that does date arithmetic (the shipped time_off.days bug)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'hr_time_off_request',
          fields: {
            start_date: { type: 'date' },
            end_date: { type: 'date' },
            days: {
              type: 'formula', name: 'days',
              expression: 'record.start_date != null && record.end_date != null ? (record.end_date - record.start_date) + 1 : null',
            },
          },
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('error');
      expect(issues[0].where).toContain("field 'days' expression");
      expect(issues[0].message).toMatch(/date arithmetic/i);
      expect(issues[0].message).toMatch(/daysBetween/);
    });

    // #28944 — the bare subtraction, and a timestamp minus a date field: the
    // runtime holds a date field as its text, so the first reads null and the
    // second a Duration (`{}`). Both are refused by the stack gate, located at
    // the formula's expression; the daysBetween form beside them stays clean.
    it('flags bare date subtraction and a timestamp minus a date field in a formula field', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'qa_doctor_time_off',
          fields: {
            start_date: { type: 'date' },
            end_date: { type: 'date' },
            qa_span_bare: { type: 'formula', name: 'qa_span_bare', expression: 'record.end_date - record.start_date' },
            qa_span_daysbetween: {
              type: 'formula', name: 'qa_span_daysbetween', expression: 'daysBetween(record.start_date, record.end_date)',
            },
            qa_since_today: { type: 'formula', name: 'qa_since_today', expression: 'today() - record.start_date' },
          },
        }],
      });
      expect(issues.map((i) => [i.where, i.severity])).toEqual([
        ["object 'qa_doctor_time_off' · field 'qa_span_bare' expression", 'error'],
        ["object 'qa_doctor_time_off' · field 'qa_since_today' expression", 'error'],
      ]);
      expect(issues[0].message).toMatch(/evaluates to null/);
      expect(issues[1].message).toMatch(/reads `\{\}`/);
      for (const issue of issues) expect(issue.message).toMatch(/daysBetween\(a, b\)/);
    });

    it('accepts the daysBetween rewrite of that formula', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'hr_time_off_request',
          fields: {
            start_date: { type: 'date' },
            end_date: { type: 'date' },
            days: {
              type: 'formula', name: 'days',
              expression: 'record.start_date != null && record.end_date != null ? daysBetween(record.start_date, record.end_date) + 1 : null',
            },
          },
        }],
      });
      expect(issues).toHaveLength(0);
    });

    // #34363 — `timestamp()`'s string overload over a date-only field checks
    // clean on the `YYYY-MM-DD` text and faults on it at run time: refused,
    // with the whole-day shift named. A date-time field's ISO instant, and the
    // taught `isoDate(addDays(…))` shape, stay clean.
    it('flags timestamp() over a date-only field, and names the addDays shift', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'library_loan',
          fields: {
            borrow_date: { type: 'date' },
            picked_up_at: { type: 'datetime' },
            due_measured: {
              type: 'formula', name: 'due_measured',
              expression: "isoDate(timestamp(record.borrow_date) + duration('168h'))",
            },
            due_taught: { type: 'formula', name: 'due_taught', expression: 'isoDate(addDays(record.borrow_date, 7))' },
            due_from_instant: {
              type: 'formula', name: 'due_from_instant',
              expression: "isoDate(timestamp(record.picked_up_at) + duration('168h'))",
            },
          },
        }],
        flows: [{
          name: 'loan_overdue',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'library_loan', condition: 'timestamp(borrow_date) < now()' } },
            { id: 'end', type: 'end' },
          ],
          edges: [{ id: 'e1', source: 'start', target: 'end' }],
        }],
      });
      expect(issues.map((i) => [i.where, i.severity])).toEqual([
        ["flow 'loan_overdue' · node 'start' (start) condition", 'error'],
        ["object 'library_loan' · field 'due_measured' expression", 'error'],
      ]);
      expect(issues[0].message).toContain('`isoDate(addDays(borrow_date, N))`');
      expect(issues[1].message).toMatch(/^`timestamp\(record\.borrow_date\)` — /);
      expect(issues[1].message).toContain('`isoDate(addDays(record.borrow_date, N))`');
    });

    it('does NOT flag bare references in a flow condition (flattened scope)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { stage: { type: 'select' }, amount: { type: 'currency' } } }],
        flows: [{
          name: 'high_value_deal',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', condition: 'amount > 100000 && previous.amount <= 100000' } },
          ],
          edges: [{ id: 'e1', source: 'start', target: 'end', condition: 'stage != "closed_won"' }],
        }],
      });
      expect(issues).toHaveLength(0);
    });

    // #1928 tier 3 — a likely field typo in a flow condition is a non-blocking
    // warning WHERE THE DOOR CANNOT TELL whether a flow variable answers to the
    // name: here a `script` node's registered function gets the live variable
    // map and may bind any name (#22565 stands down on such a flow).
    it('warns (severity=warning) on a likely field typo in a flow condition', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { stage: { type: 'select' }, amount: { type: 'currency' } } }],
        flows: [{
          name: 'opp_won',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', condition: 'stagee == "closed_won"' } },
            { id: 'enrich', type: 'script', config: { function: 'enrich_opportunity' } },
          ],
          edges: [],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('warning');
      expect(issues[0].message).toMatch(/did you mean `stage`/);
    });

    // [#22565] RE-JUDGED: on a flow whose every binding the door can read, the
    // same typo binds nothing at all, so the run fails `Unknown variable:
    // stagee`. One finding, at `error`, still naming the field it is near — the
    // near-miss warning is withdrawn, not doubled.
    it('refuses (severity=error) the same typo on a flow whose bindings are all in hand, with the did-you-mean', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { stage: { type: 'select' }, amount: { type: 'currency' } } }],
        flows: [{
          name: 'opp_won',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', condition: 'stagee == "closed_won"' } },
          ],
          edges: [],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('error');
      expect(issues[0].message).toMatch(/^`stagee` is not bound in this flow's expression scope/);
      expect(issues[0].message).toMatch(/did you mean `stage`/);
    });

    it('does not warn when the bare ref is far from any field (a flow variable)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { stage: { type: 'select' } } }],
        flows: [{
          name: 'renewal',
          // [#22565] Declared: the run binds a flow variable only when the flow
          // says so, and an undeclared `expiring_deals` faults it.
          variables: [{ name: 'expiring_deals', type: 'list' }],
          nodes: [{ id: 'start', type: 'start', config: { objectName: 'crm_opportunity' } }],
          edges: [{ id: 'e1', source: 'start', target: 'end', condition: 'expiring_deals.length > 0' }],
        }],
      });
      expect(issues).toHaveLength(0);
    });

    it('tags record-scoped bare-ref issues as errors', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_lead',
          fields: { lead_score: { type: 'number' } },
          validations: [{ name: 'r', condition: 'lead_score > 100' }],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('error');
    });
  });

  /**
   * ── #14089 — the flattened-scope SHADOWING warning ────────────────────────
   *
   * Maintainer ruling 2026-09-01 (director batch #23), option C: warn ONLY when
   * a bare name is BOTH a declared flow variable AND a field on the bound
   * object. Both halves are authored metadata, so the criterion is closed. The
   * two negative controls below are the ruling's other two branches, and they
   * are load-bearing rather than decorative: a bare name that is only a field is
   * the form `@objectstack/formula`'s published contract calls correct and both
   * example apps ship, and a bare name that is only a variable is an ordinary
   * flow-variable read. Either one warning here would be the trust-killer
   * ADR-0072 D1 names — which is why options A and B were excluded.
   */
  describe('flattened-scope shadowing (#14089)', () => {
    const shadowFields = { status: { type: 'select' }, amount: { type: 'currency' } };

    it('warns when a bare name is BOTH a declared flow variable and a field', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'record_change',
          variables: [{ name: 'status', type: 'text' }],
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'duly_assignment', condition: 'status == "dispatched"' } },
          ],
          edges: [],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('warning');
      expect(issues[0].where).toContain("node 'start'");
      expect(issues[0].message).toMatch(/BOTH a declared flow variable and a field on `duly_assignment`/);
      // The prescription names both repairs, because either may be the intent.
      expect(issues[0].message).toMatch(/Write `record\.status`/);
      expect(issues[0].message).toMatch(/rename the variable/);
    });

    it('warns on the same shape on an EDGE condition', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'record_change',
          variables: [{ name: 'amount', type: 'number' }],
          nodes: [{ id: 'start', type: 'start', config: { objectName: 'duly_assignment' } }],
          edges: [{ id: 'e1', source: 'start', target: 'end', condition: 'amount > 100000' }],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('warning');
      expect(issues[0].where).toContain("edge 'e1'");
      expect(issues[0].message).toMatch(/bare reference `amount`/);
    });

    // NEGATIVE CONTROL 1 — the shipped, canon-taught form. Option A would have
    // turned this into a build error and option B into a warning; both excluded.
    it('stays silent when the bare name is a FIELD ONLY (no such variable)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'record_change',
          variables: [{ name: 'retry_count', type: 'number' }],
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'duly_assignment', condition: 'status == "dispatched"' } },
          ],
          edges: [],
        }],
      });
      expect(issues).toHaveLength(0);
    });

    // NEGATIVE CONTROL 2 — an ordinary flow-variable read.
    it('stays silent when the bare name is a VARIABLE ONLY (no such field)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'record_change',
          variables: [{ name: 'batch_size', type: 'number' }],
          nodes: [{ id: 'start', type: 'start', config: { objectName: 'duly_assignment' } }],
          edges: [{ id: 'e1', source: 'start', target: 'end', condition: 'batch_size > 0' }],
        }],
      });
      expect(issues).toHaveLength(0);
    });

    // The dotted spelling is never the shadowed one — `record.status` reads the
    // field whatever the variable map holds, so it must stay clean even here.
    it('stays silent on the dotted spelling, which is what the warning prescribes', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'record_change',
          variables: [{ name: 'status', type: 'text' }],
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'duly_assignment', triggerType: 'record-after-update', condition: 'record.status == "dispatched"' } },
          ],
          edges: [],
        }],
      });
      expect(issues).toHaveLength(0);
    });

    /**
     * ROW 7 SHAPE 3 — an `assignment` node with NO `assignments` wrapper: the
     * top-level `config` keys ARE the variable names (`logic-nodes.ts`'s `else`
     * branch, and the shape `engine.test.ts` pins live). A collector that only
     * looks for `assignments` collects zero names from this node and the warning
     * never fires.
     */
    it('collects assignment targets written with NO `assignments` wrapper (row 7 shape 3)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
            { id: 'set', type: 'assignment', config: { status: 'approved' } },
          ],
          edges: [{ id: 'e1', source: 'set', target: 'end', condition: 'status == "approved"' }],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('warning');
      expect(issues[0].message).toMatch(/bare reference `status`/);
    });

    it('collects assignment targets from the wrapper OBJECT and ARRAY shapes too (row 7 shapes 1-2)', () => {
      const objectShape = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'wrapper_object',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
            { id: 'set', type: 'assignment', config: { assignments: { status: 'approved' } } },
          ],
          edges: [{ id: 'e1', source: 'set', target: 'end', condition: 'status == "approved"' }],
        }],
      });
      expect(objectShape).toHaveLength(1);
      expect(objectShape[0].message).toMatch(/bare reference `status`/);

      const arrayShape = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'wrapper_array',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
            { id: 'set', type: 'assignment', config: { assignments: [{ variable: 'status', value: 'approved' }] } },
          ],
          edges: [{ id: 'e1', source: 'set', target: 'end', condition: 'status == "approved"' }],
        }],
      });
      expect(arrayShape).toHaveLength(1);
      expect(arrayShape[0].message).toMatch(/bare reference `status`/);
    });

    // The row-7 gate is on the node TYPE, and it has to be: shape 3 reads every
    // top-level config key, so an ungated collector would donate `objectName`,
    // `url`, `condition` … from every other node and manufacture warnings.
    it('does NOT read a non-assignment node\'s config keys as variable names', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: { status: { type: 'select' }, url: { type: 'text' } } }],
        flows: [{
          name: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
            { id: 'fetch', type: 'http', config: { url: 'https://example.test' } },
          ],
          edges: [{ id: 'e1', source: 'fetch', target: 'end', condition: 'url != ""' }],
        }],
      });
      expect(issues).toHaveLength(0);
    });

    /**
     * ROW 8 — a node id is a bare CEL root at runtime. The engine writes a
     * node's outputs under a variable key spelled "node id, dot, output key",
     * and `evaluateCondition` expands that dotted key into a nested object AT
     * the node id — overwriting the scalar the record flattening put there. So a
     * node id colliding with a field name shadows harder than a plain variable.
     */
    it('treats a NODE ID as a bare root (row 8)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
            { id: 'status', type: 'query_records', config: { objectName: 'duly_assignment' } },
          ],
          edges: [{ id: 'e1', source: 'status', target: 'end', condition: 'status == "dispatched"' }],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('warning');
      expect(issues[0].message).toMatch(/bare reference `status`/);
    });

    // Variables are FLOW-scoped, not graph-scoped: `seedRunVariables` builds one
    // map per run, so a name declared inside a `loop` body is in scope for a
    // condition on the top-level graph. This is the case that forces collection
    // to complete before any condition is judged.
    it('sees a variable declared inside a region from a top-level condition', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
            {
              id: 'sweep',
              type: 'loop',
              config: {
                collection: ['a', 'b'],
                iteratorVariable: 'status',
                body: { nodes: [{ id: 'inner', type: 'assignment', config: { assignments: {} } }], edges: [] },
              },
            },
          ],
          edges: [{ id: 'e1', source: 'start', target: 'sweep', condition: 'status == "dispatched"' }],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('warning');
      expect(issues[0].message).toMatch(/bare reference `status`/);
    });

    // The diagnostic never fails a build (ruling 1.5), so a stack carrying only
    // this finding still lints clean at `error` severity.
    it('is advisory only — never an error', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'duly_assignment', fields: shadowFields }],
        flows: [{
          name: 'record_change',
          variables: [{ name: 'status', type: 'text' }],
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'duly_assignment', condition: 'status == "dispatched"' } },
          ],
          edges: [],
        }],
      });
      expect(issues.filter((i) => i.severity !== 'warning')).toEqual([]);
    });

    /**
     * ── #14288 — the same warning on the #4027 descriptor-declared slots ─────
     *
     * The warning is about the SCOPE, not the key it was authored under, and
     * the engine measurement says both `predicate` slots on the ledger share
     * the run's ONE flattened variable map:
     *
     *  • `decision.conditions[].expression` — the decision executor
     *    (`builtin/logic-nodes.ts`) evaluates against the very `variables`
     *    parameter the engine hands every node executor, which is the same Map
     *    object `seedRunVariables` built and a node `condition` is judged
     *    against. Nothing on the path clones or narrows it.
     *  • `screen.fields[].visibleWhen` — `refuseInvalidScreenInput` evaluates
     *    against `run.variables` (the persisted snapshot of that same seeded
     *    map) with the submitted bag overlaid. A SUPERSET, so the shadow still
     *    reaches it; the overlay is the screen's own collected values and can
     *    never hand back the bound-object field the variable displaced.
     *
     * `loop.collection` / `map.collection` are `flow-template`, not
     * `predicate`, and the slot loop skips them before this pass — so they are
     * deliberately absent here.
     */
    describe('reaches the descriptor-declared predicate slots (#14288)', () => {
      // ── slot kind 1: screen field visibleWhen ──
      it('warns on a screen field `visibleWhen` reading a shadowed bare name', () => {
        const issues = validateStackExpressions({
          objects: [{ name: 'duly_assignment', fields: shadowFields }],
          flows: [{
            name: 'record_change',
            variables: [{ name: 'status', type: 'text' }],
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
              {
                id: 'ask',
                type: 'screen',
                config: { fields: [{ name: 'note', type: 'text', visibleWhen: 'status == "dispatched"' }] },
              },
            ],
            edges: [],
          }],
        });
        expect(issues).toHaveLength(1);
        expect(issues[0].severity).toBe('warning');
        expect(issues[0].where).toContain("node 'ask'");
        // The located slot, indexed into the repeater — same label the #4027
        // dialect check reports, so both findings point at one place.
        expect(issues[0].where).toContain('screen field visibleWhen');
        expect(issues[0].where).toContain('config.fields[0].visibleWhen');
        expect(issues[0].message).toMatch(/BOTH a declared flow variable and a field on `duly_assignment`/);
      });

      // NEGATIVE CONTROL — a screen predicate reading a name that is only a
      // FIELD. This is the canon-taught form; warning here would be exactly the
      // over-reach options A and B were excluded for.
      it('stays silent on a screen `visibleWhen` whose bare name is a FIELD ONLY', () => {
        const issues = validateStackExpressions({
          objects: [{ name: 'duly_assignment', fields: shadowFields }],
          flows: [{
            name: 'record_change',
            variables: [{ name: 'retry_count', type: 'number' }],
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
              {
                id: 'ask',
                type: 'screen',
                config: { fields: [{ name: 'note', type: 'text', visibleWhen: 'status == "dispatched"' }] },
              },
            ],
            edges: [],
          }],
        });
        expect(issues).toHaveLength(0);
      });

      // ── slot kind 2: decision branch expression ──
      it('warns on a decision branch expression reading a shadowed bare name', () => {
        const issues = validateStackExpressions({
          objects: [{ name: 'duly_assignment', fields: shadowFields }],
          flows: [{
            name: 'record_change',
            variables: [{ name: 'amount', type: 'number' }],
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
              {
                id: 'check',
                type: 'decision',
                config: { conditions: [{ label: 'Large', expression: 'amount > 100000' }] },
              },
            ],
            edges: [],
          }],
        });
        expect(issues).toHaveLength(1);
        expect(issues[0].severity).toBe('warning');
        expect(issues[0].where).toContain("node 'check'");
        expect(issues[0].where).toContain('decision branch expression');
        expect(issues[0].where).toContain('config.conditions[0].expression');
        expect(issues[0].message).toMatch(/bare reference `amount`/);
      });

      // NEGATIVE CONTROL — an ordinary flow-variable read on the same slot.
      it('stays silent on a decision expression whose bare name is a VARIABLE ONLY', () => {
        const issues = validateStackExpressions({
          objects: [{ name: 'duly_assignment', fields: shadowFields }],
          flows: [{
            name: 'record_change',
            variables: [{ name: 'batch_size', type: 'number' }],
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
              {
                id: 'check',
                type: 'decision',
                config: { conditions: [{ label: 'Large', expression: 'batch_size > 0' }] },
              },
            ],
            edges: [],
          }],
        });
        expect(issues).toHaveLength(0);
      });

      // Option C's severity floor holds on the new call site too: the slots
      // gain a warning and nothing else. A `toHaveLength(1)` above would still
      // pass if that one issue were an error, so this asserts it separately.
      it('is advisory only on the descriptor slots — never an error', () => {
        const issues = validateStackExpressions({
          objects: [{ name: 'duly_assignment', fields: shadowFields }],
          flows: [{
            name: 'record_change',
            variables: [{ name: 'status', type: 'text' }, { name: 'amount', type: 'number' }],
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'duly_assignment' } },
              {
                id: 'ask',
                type: 'screen',
                config: { fields: [{ name: 'note', type: 'text', visibleWhen: 'status == "dispatched"' }] },
              },
              {
                id: 'check',
                type: 'decision',
                config: { conditions: [{ label: 'Large', expression: 'amount > 100000' }] },
              },
            ],
            edges: [],
          }],
        });
        expect(issues).toHaveLength(2);
        expect(issues.filter((i) => i.severity !== 'warning')).toEqual([]);
      });
    });
  });

  // #1928 tier 4 — a text/boolean field used with an arithmetic/ordering
  // operator against a number is a silent-null bug; the lint surfaces it as a
  // non-blocking warning, threading each object's field types into the checker.
  describe('type-soundness warnings (#1928 tier 4)', () => {
    it('warns on a formula that does arithmetic on a text field', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_lead',
          fields: {
            company: { type: 'text' },
            score: { type: 'formula', expression: 'record.company * 2' },
          },
        }],
      });
      const w = issues.filter(i => i.severity === 'warning');
      expect(w).toHaveLength(1);
      expect(w[0].where).toMatch(/expression/);
      expect(w[0].message).toMatch(/type mismatch/i);
      expect(w[0].message).toMatch(/record\.company/);
    });

    it('does not flag number arithmetic or date comparison (runtime-sound)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_opportunity',
          fields: {
            amount: { type: 'currency' },
            probability: { type: 'percent' },
            close_date: { type: 'date' },
            expected: { type: 'formula', expression: 'record.amount * record.probability / 100' },
          },
          // The `!= null` guard is load-bearing since #4763: `close_date` is a
          // declared NULLABLE field, and an un-guarded `>=` over it faults at
          // runtime (`null >= timestamp` has no overload) — the null-guard gate
          // rejects that shape at authoring now. Soundness (this block's
          // subject) and null-guarding are separate verdicts; the predicate has
          // to satisfy both to produce zero issues.
          validations: [{ name: 'future', condition: 'record.close_date != null && record.close_date >= today()' }],
        }],
      });
      expect(issues).toHaveLength(0);
    });

    // [#29904] A validation rule fails closed: a predicate that cannot be
    // evaluated refuses the write. So a text field ordered against a number
    // there is an ERROR — every write whose value is not numeric text would be
    // refused — where a formula's fault reads null and keeps the warning. The
    // field is `required` so the nullable-comparison verdict stays out of it.
    const typeMismatches = (issues: ReturnType<typeof validateStackExpressions>) =>
      issues.filter(i => /^type mismatch/.test(i.message));

    it('refuses a validation predicate ordering a required text field against a number (#29904)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_lead',
          fields: { title: { type: 'text', required: true } },
          validations: [{ name: 'r', condition: 'record.title > 5' }],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ severity: 'error', path: 'objects[0].validations[0].condition' });
      expect(issues[0].message).toMatch(/^type mismatch `string > int` — `record\.title` holds text/);
      expect(issues[0].message).toMatch(/the write \(or the operation a hook guards\) is refused/);
      expect(issues[0].message).toMatch(/`size\(record\.title\)`/);
      expect(issues[0].message).not.toMatch(/evaluates to null/);
    });

    it('keeps the warning for the same comparison in a formula field, where the fault reads null (#29904)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_lead',
          fields: {
            title: { type: 'text', required: true },
            big: { type: 'formula', expression: 'record.title > 5' },
          },
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('warning');
      expect(issues[0].message).toMatch(/silently evaluates to null/);
    });

    it('refuses the type mismatch at every other fail-closed site (#29904)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_lead',
          fields: {
            title: { type: 'text', required: true },
            active: { type: 'boolean', required: true },
            due: { type: 'text', requiredWhen: 'record.title > 5', readonlyWhen: 'record.active > 0' },
            tier: {
              type: 'select',
              options: [{ value: 'gold', label: 'Gold', visibleWhen: 'record.title >= 10' }],
            },
          },
          validations: [
            { name: 'w', type: 'script', condition: 'record.title == "x"', when: 'record.title < 3', message: 'm' },
            {
              name: 'c',
              type: 'conditional',
              when: 'record.title == "y"',
              then: { name: 'c_then', type: 'script', condition: 'record.title * 2 > 1', message: 'm' },
              message: 'm',
            },
          ],
        }],
        hooks: [{ name: 'h', object: 'crm_lead', events: ['beforeInsert'], condition: 'record.title > 1' }],
      });
      const found = typeMismatches(issues);
      expect(found.map(i => [i.where, i.severity])).toEqual([
        ["object 'crm_lead' · validation 'w' when", 'error'],
        ["object 'crm_lead' · validation rule 'c' then → 'c_then'", 'error'],
        ["object 'crm_lead' · field 'due' requiredWhen", 'error'],
        ["object 'crm_lead' · field 'due' readonlyWhen", 'error'],
        ["object 'crm_lead' · field 'tier' option 'gold' visibleWhen", 'error'],
        ["hook 'h' (crm_lead) condition", 'error'],
      ]);
      expect(found.find(i => /readonlyWhen/.test(i.where))!.message).toMatch(/holds a boolean/);
    });

    it('keeps the warning where a fault does not refuse a write: field visibleWhen, action visible (#29904)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_lead',
          fields: { title: { type: 'text', required: true, visibleWhen: 'record.title > 5' } },
          actions: [{ name: 'a', label: 'A', type: 'script', target: 'noop', visible: 'record.title > 5' }],
        }],
      });
      const found = typeMismatches(issues);
      expect(found.length).toBeGreaterThan(0);
      for (const i of found) expect(i.severity).toBe('warning');
    });

    it('leaves the nullable-comparison verdict as it was beside the type mismatch (#29904)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_lead',
          fields: { qty: { type: 'number' } },
          validations: [{ name: 'big', condition: 'record.qty > 1000' }],
        }],
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('error');
      expect(issues[0].message).toMatch(/declares as nullable/);
      expect(typeMismatches(issues)).toEqual([]);
    });

    // [#29926] A record-triggered flow's start and edge conditions: the engine
    // throws on the fault, so the RUN fails there while the write that fired
    // it lands. The null-guard twin refuses there with that outcome
    // (`run-fails`, #29026); the type mismatch now does the same, worded so.
    it('refuses a type mismatch in a record-triggered flow condition with the run-fails wording (#29926)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { title: { type: 'text', required: true } } }],
        flows: [{
          name: 'opp_flow',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', triggerType: 'record-after-update', condition: 'title * 2 > 10' } },
            { id: 'end', type: 'end' },
          ],
          edges: [{ id: 'e1', source: 'start', target: 'end', condition: 'title > 5' }],
        }],
      });
      const found = typeMismatches(issues);
      expect(found.map(i => [i.where, i.severity, i.path])).toEqual([
        ["flow 'opp_flow' · node 'start' (start) condition", 'error', 'flows[0].nodes[0].config.condition'],
        ["flow 'opp_flow' · edge 'e1' (start→end) condition", 'error', 'flows[0].edges[0].condition'],
      ]);
      for (const i of found) {
        expect(i.message).toContain('fails the run: the flow stops at this condition, the write that fired it still lands');
        expect(i.message).not.toMatch(/evaluates to null|is refused/);
      }
      expect(found[0].message).toMatch(/`size\(title\)`/);
    });

    it('keeps the warning on a flow that is not record-triggered, worded for the run it fails (#29926, #29959)', () => {
      // No `triggerType` (the shape the pre-existing flattened-flow pin uses),
      // a `schedule` start and an `api` flow: none is `record_change`, so the
      // ledger declares no outcome there and the verdict stays the warning.
      // [#29959] Its text is the run's: `evaluateCondition` throws on a fault
      // on every flow, so "silently evaluates to null" was false here too. The
      // `record.<field>` read and the `decision` branch get the same verdict.
      for (const [name, startConfig, flowType] of [
        ['plain_flow', {}, 'autolaunched'],
        ['sched_flow', { schedule: '0 * * * *' }, 'autolaunched'],
        ['api_flow', {}, 'api'],
      ] as const) {
        const issues = validateStackExpressions({
          objects: [{ name: 'crm_opportunity', fields: { title: { type: 'text', required: true } } }],
          flows: [{
            name,
            type: flowType,
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', condition: 'title * 2 > 10', ...startConfig } },
              { id: 'route', type: 'decision', config: { conditions: [{ label: 'Long', expression: 'title > 5' }] } },
              { id: 'end', type: 'end' },
            ],
            edges: [
              { id: 'e1', source: 'start', target: 'route', condition: 'record.title > 5' },
              { id: 'e2', source: 'route', target: 'end', label: 'Long' },
            ],
          }],
        });
        const found = typeMismatches(issues);
        expect(found.map(i => [i.where, i.severity]), name).toEqual([
          [`flow '${name}' · node 'start' (start) condition`, 'warning'],
          [`flow '${name}' · node 'route' (decision) decision branch expression at config.conditions[0].expression`, 'warning'],
          [`flow '${name}' · edge 'e1' (start→route) condition`, 'warning'],
        ]);
        for (const i of found) {
          expect(i.message, `${name} ${i.where}`).toContain('a flow condition that faults when it is evaluated fails the run');
          expect(i.message, `${name} ${i.where}`).not.toMatch(/evaluates to null|still lands/);
        }
        expect(found[2]!.message).toContain('`record.title` holds text');
      }
    });

    // [#29959] The two sites #29926 left without the run-fails verdict on a
    // record-triggered flow: a `record.<field>` read (the same trigger record
    // as the bare name) and a `decision` branch (evaluated like an edge).
    it('refuses a type mismatch in a record.x read and a decision branch of a record-triggered flow (#29959)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { title: { type: 'text', required: true }, won: { type: 'boolean' } } }],
        flows: [{
          name: 'rt_flow',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', triggerType: 'record-after-update', condition: 'record.title > 5' } },
            { id: 'route', type: 'decision', config: { conditions: [{ label: 'Long', expression: 'title * 2 > 10' }, { label: 'Won', expression: 'record.won > 0' }] } },
            { id: 'end', type: 'end' },
          ],
          edges: [
            { id: 'e1', source: 'start', target: 'route', condition: 'previous.title > 5' },
            { id: 'e2', source: 'route', target: 'end', label: 'Long' },
            { id: 'e3', source: 'route', target: 'end', label: 'Won' },
          ],
        }],
      });
      const found = typeMismatches(issues);
      expect(found.map(i => [i.where, i.severity, i.path])).toEqual([
        ["flow 'rt_flow' · node 'start' (start) condition", 'error', 'flows[0].nodes[0].config.condition'],
        ["flow 'rt_flow' · node 'route' (decision) decision branch expression at config.conditions[0].expression", 'error', 'flows[0].nodes[1].config.conditions[0].expression'],
        ["flow 'rt_flow' · node 'route' (decision) decision branch expression at config.conditions[1].expression", 'error', 'flows[0].nodes[1].config.conditions[1].expression'],
        ["flow 'rt_flow' · edge 'e1' (start→route) condition", 'error', 'flows[0].edges[0].condition'],
      ]);
      for (const i of found) {
        expect(i.message, i.where).toContain('fails the run: the flow stops at this condition, the write that fired it still lands');
        expect(i.message, i.where).not.toMatch(/evaluates to null|is refused/);
      }
      expect(found.map(i => /`([\w.]+)` holds/.exec(i.message)?.[1])).toEqual(['record.title', 'title', 'record.won', 'previous.title']);
    });

    it('leaves a well-typed record.x read and decision branch of a record-triggered flow clean (#29959)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { title: { type: 'text', required: true }, amount: { type: 'number', required: true }, won: { type: 'boolean' } } }],
        flows: [{
          name: 'rt_flow',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', triggerType: 'record-after-update', condition: 'size(record.title) > 5' } },
            { id: 'route', type: 'decision', config: { conditions: [{ label: 'Big', expression: 'record.amount > 10' }, { label: 'Won', expression: 'won == true' }] } },
            { id: 'end', type: 'end' },
          ],
          edges: [
            { id: 'e1', source: 'start', target: 'route', condition: "record.title != 'x'" },
            { id: 'e2', source: 'route', target: 'end', label: 'Big' },
            { id: 'e3', source: 'route', target: 'end', label: 'Won' },
          ],
        }],
      });
      expect(typeMismatches(issues)).toEqual([]);
      expect(issues.filter(i => i.severity === 'error')).toEqual([]);
    });

    // [#29959] `time-relative-trigger.ts` launches each run with the swept row
    // as `{ record: row }` — a stored row of the swept object, flattened like a
    // record-change trigger's — so a sweep of the object the conditions are
    // typed against gets the run-fails verdict, bare name included. A sweep of
    // another object binds a row of THAT object: the warning stays.
    // [#30026] A start naming no `objectName` is typed against the swept
    // object (`timeRelative.object`, which the schema requires): its record IS
    // that row, so `tr_sweep_only` is refused like `tr_same`. Before, it got no
    // type verdict at all.
    it('refuses a type mismatch on a time-relative sweep of the typed object, and warns on a sweep of another (#29959, #30026)', () => {
      const flowOf = (name: string, startObject: string | undefined, sweepObject: string) => ({
        name,
        nodes: [
          {
            id: 'start', type: 'start',
            config: {
              ...(startObject ? { objectName: startObject } : {}), condition: 'title > 5', schedule: '0 * * * *',
              timeRelative: { object: sweepObject, dateField: 'close_date', offsetDays: 3 },
            },
          },
          { id: 'route', type: 'decision', config: { conditions: [{ label: 'Long', expression: 'record.title > 5' }] } },
          { id: 'end', type: 'end' },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'route', condition: 'title * 2 > 10' },
          { id: 'e2', source: 'route', target: 'end', label: 'Long' },
        ],
      });
      const objects = [
        { name: 'crm_opportunity', fields: { title: { type: 'text', required: true }, close_date: { type: 'date' } } },
        { name: 'crm_task', fields: { close_date: { type: 'date' } } },
      ];
      for (const [name, startObject, sweepObject, severity] of [
        ['tr_sweep_only', undefined, 'crm_opportunity', 'error'],
        ['tr_same', 'crm_opportunity', 'crm_opportunity', 'error'],
        ['tr_other', 'crm_opportunity', 'crm_task', 'warning'],
      ] as const) {
        const found = typeMismatches(validateStackExpressions({ objects, flows: [flowOf(name, startObject, sweepObject)] }));
        expect(found.map(i => [i.where, i.severity]), name).toEqual([
          [`flow '${name}' · node 'start' (start) condition`, severity],
          [`flow '${name}' · node 'route' (decision) decision branch expression at config.conditions[0].expression`, severity],
          [`flow '${name}' · edge 'e1' (start→route) condition`, severity],
        ]);
        for (const i of found) {
          // [#30250] No write fires a sweep's run: its sentence names none.
          expect(i.message, `${name} ${i.where}`).toContain(
            severity === 'error'
              ? 'the time-relative sweep starts one run per row it finds, the run for this row stops at this condition'
              : 'so this is a warning, not a refusal',
          );
          expect(i.message, `${name} ${i.where}`).not.toMatch(/still lands|write that fired/);
        }
      }
    });

    // [#30250] A time-relative sweep's run is fired by no write. The type
    // verdict's run-fails sentence says the run for that row fails and nothing
    // else happens; the nullable-comparison twin is not served on a sweep at
    // all (it runs on record-triggered flows only). Control: the same flow
    // record-triggered keeps the sentence about the write that fired it.
    it('names no firing write on a time-relative sweep, and keeps it on a record-triggered flow (#30250)', () => {
      const objects = [{
        name: 'crm_opportunity',
        fields: { title: { type: 'text', required: true }, budget: { type: 'number' }, close_date: { type: 'date' } },
      }];
      const flowOf = (name: string, startConfig: Record<string, unknown>) => ({
        name,
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', condition: 'title > 5', ...startConfig } },
          { id: 'end', type: 'end' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end', condition: 'budget > 100' }],
      });
      const sweep = validateStackExpressions({
        objects,
        flows: [flowOf('tr_sweep', {
          schedule: '0 * * * *', timeRelative: { object: 'crm_opportunity', dateField: 'close_date', offsetDays: 3 },
        })],
      });
      const sweepType = typeMismatches(sweep);
      expect(sweepType.map(i => i.severity)).toEqual(['error']);
      expect(sweepType[0]!.message).toContain('and nothing else happens (the sweep logs the failure and goes on to the next row)');
      for (const i of sweep) expect(i.message, i.where).not.toMatch(/still lands|write that fired/);
      const recordTriggered = validateStackExpressions({
        objects, flows: [flowOf('rt', { triggerType: 'record-after-update' })],
      });
      const rtType = typeMismatches(recordTriggered);
      expect(rtType.map(i => i.severity)).toEqual(['error']);
      expect(rtType[0]!.message).toContain('the write that fired it still lands');
      // The null-guard twin on the record-triggered edge: its sentence too.
      expect(recordTriggered.filter(i => /budget/.test(i.message) && /still lands/.test(i.message)).map(i => i.where))
        .toEqual(["flow 'rt' · edge 'e1' (start→end) condition"]);
    });

    // [#30026] Where the sweep is of another object, the author is told why the
    // verdict is only a warning: once, at the start node's `objectName`, and
    // only on a flow that was served a warning it explains.
    it('says why a time-relative sweep of another object only warns, once, where a warning was served (#30026)', () => {
      const objects = [
        { name: 'crm_opportunity', fields: { title: { type: 'text', required: true }, close_date: { type: 'date' } } },
        { name: 'crm_task', fields: { close_date: { type: 'date' } } },
      ];
      const flowOf = (name: string, startObject: string | undefined, sweepObject: string, condition: string) => ({
        name,
        nodes: [
          {
            id: 'start', type: 'start',
            config: {
              ...(startObject ? { objectName: startObject } : {}), condition, schedule: '0 * * * *',
              timeRelative: { object: sweepObject, dateField: 'close_date', offsetDays: 3 },
            },
          },
          { id: 'end', type: 'end' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end', condition }],
      });
      const notes = (issues: ReturnType<typeof validateStackExpressions>) =>
        issues.filter(i => i.where.endsWith('(start) config.objectName'));
      const other = validateStackExpressions({ objects, flows: [flowOf('tr_other', 'crm_opportunity', 'crm_task', 'title > 5')] });
      expect(notes(other).map(i => [i.where, i.severity, i.path, i.source])).toEqual([
        ["flow 'tr_other' · node 'start' (start) config.objectName", 'warning', 'flows[0].nodes[0].config.objectName', 'crm_opportunity'],
      ]);
      expect(notes(other)[0]!.message).toContain("each run's record is a row of 'crm_task'");
      expect(notes(other)[0]!.message).toContain("Set config.objectName to 'crm_task', or remove it");
      // [#30283] The note names the readiness rule that refuses the start itself.
      expect(notes(other)[0]!.message).toContain('as flow-time-relative-object-mismatch asks of this start');
      // No warning to explain, or no other object: no note.
      for (const [name, startObject, sweepObject, condition] of [
        ['tr_other_clean', 'crm_opportunity', 'crm_task', 'size(title) > 5'],
        ['tr_same', 'crm_opportunity', 'crm_opportunity', 'title > 5'],
        ['tr_sweep_only', undefined, 'crm_opportunity', 'title > 5'],
      ] as const) {
        expect(notes(validateStackExpressions({ objects, flows: [flowOf(name, startObject, sweepObject, condition)] })), name).toEqual([]);
      }
      // A date verdict is an error whatever the outcome: the sweep softens
      // nothing there, so there is nothing to explain.
      const dateOnly = validateStackExpressions({ objects, flows: [flowOf('tr_other_date', 'crm_opportunity', 'crm_task', 'close_date + 1 > 3')] });
      expect(dateOnly.filter(i => /^date arithmetic/.test(i.message)).map(i => i.severity)).toEqual(['error', 'error']);
      expect(notes(dateOnly)).toEqual([]);
    });

    // [#30026] Typed against the swept object, a sweep-only flow gets every
    // verdict a sweep of the start object gets, not only the type check: a
    // `record.FIELD` read of a field the swept object does not declare, and
    // date arithmetic. Before, it got none of them.
    it('refuses an unknown record.FIELD read and date arithmetic on a time-relative flow typed only by its swept object (#30026)', () => {
      const objects = [{ name: 'crm_opportunity', fields: { title: { type: 'text', required: true }, close_date: { type: 'date' } } }];
      const sweepOnly = (condition: string) => ({
        name: 'tr_sweep_only',
        nodes: [
          {
            id: 'start', type: 'start',
            config: { condition, schedule: '0 * * * *', timeRelative: { object: 'crm_opportunity', dateField: 'close_date', offsetDays: 3 } },
          },
          { id: 'end', type: 'end' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
      });
      const unknown = validateStackExpressions({ objects, flows: [sweepOnly('record.nope > 1')] });
      expect(unknown.map(i => i.severity)).toEqual(['error']);
      expect(unknown[0]!.message).toMatch(/^unknown field `nope` on `crm_opportunity`/);
      const date = validateStackExpressions({ objects, flows: [sweepOnly('close_date + 1 > 3')] });
      expect(date.map(i => i.severity)).toEqual(['error']);
      expect(date[0]!.message).toMatch(/^date arithmetic/);
      expect(date[0]!.message).toContain(': this faults at runtime, and a flow condition');
      // Two date fields, which the runtime holds as their text: the
      // `date-text-arithmetic` verdict, run-fails worded, refused too.
      const dateText = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { close_date: { type: 'date' }, open_date: { type: 'date' } } }],
        flows: [sweepOnly('close_date - open_date > duration("1h")')],
      });
      expect(dateText.map(i => i.severity)).toEqual(['error']);
      expect(dateText[0]!.message).toMatch(/^date arithmetic `DateText - DateText`/);
      expect(dateText[0]!.message).toContain(': this faults at runtime, and a flow condition');
    });

    // [#30026] Typed against the swept object, a well-typed sweep-only flow
    // stays clean: its fields resolve, so nothing is refused that runs.
    it('leaves a well-typed time-relative flow typed only by its swept object clean (#30026)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { title: { type: 'text', required: true }, amount: { type: 'number', required: true }, close_date: { type: 'date' } } }],
        flows: [{
          name: 'tr_sweep_only',
          nodes: [
            {
              id: 'start', type: 'start',
              config: {
                condition: 'size(title) > 5 && record.amount > 10', schedule: '0 * * * *',
                timeRelative: { object: 'crm_opportunity', dateField: 'close_date', offsetDays: 3 },
              },
            },
            { id: 'route', type: 'decision', config: { conditions: [{ label: 'Big', expression: 'amount > 10' }] } },
            { id: 'end', type: 'end' },
          ],
          edges: [
            { id: 'e1', source: 'start', target: 'route', condition: "record.title != 'x'" },
            { id: 'e2', source: 'route', target: 'end', label: 'Big' },
          ],
        }],
      });
      expect(issues).toEqual([]);
    });

    // [#30016] The date verdicts were left saying a flow condition "silently
    // evaluates to null"; `evaluateCondition` throws on a fault on every flow.
    // Where the ledger proves the run holds the field (`run-fails`) the fault
    // fails the run; on any other flow it does wherever the name holds the
    // date (an API body may hand a number). An error at every site, as before.
    it('says a date-arithmetic fault in a flow condition fails the run, at start, edge and decision (#30016)', () => {
      const objects = [{ name: 'crm_opportunity', fields: { close_date: { type: 'date' }, open_date: { type: 'date' } } }];
      const dateVerdicts = (issues: ReturnType<typeof validateStackExpressions>) =>
        issues.filter(i => /^date arithmetic/.test(i.message));
      for (const [name, startConfig, flowType, proven] of [
        ['rt_flow', { triggerType: 'record-after-update' }, undefined, true],
        ['sched_flow', { schedule: '0 * * * *' }, undefined, false],
        ['api_flow', {}, 'api', false],
      ] as const) {
        const issues = validateStackExpressions({
          objects,
          flows: [{
            name,
            ...(flowType ? { type: flowType } : {}),
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', condition: 'close_date + 1 > 3', ...startConfig } },
              { id: 'route', type: 'decision', config: { conditions: [{ label: 'Late', expression: 'close_date - open_date > duration("1h")' }] } },
              { id: 'end', type: 'end' },
            ],
            edges: [
              { id: 'e1', source: 'start', target: 'route', condition: 'close_date + 7 > 3' },
              { id: 'e2', source: 'route', target: 'end', label: 'Late' },
            ],
          }],
        });
        const found = dateVerdicts(issues);
        expect(found.map(i => [i.where, i.severity]), name).toEqual([
          [`flow '${name}' · node 'start' (start) condition`, 'error'],
          [`flow '${name}' · node 'route' (decision) decision branch expression at config.conditions[0].expression`, 'error'],
          [`flow '${name}' · edge 'e1' (start→route) condition`, 'error'],
        ]);
        for (const i of found) {
          expect(i.message, `${name} ${i.where}`).toContain('a flow condition that cannot be evaluated fails the run');
          expect(i.message, `${name} ${i.where}`).toMatch(
            proven ? /: this faults at runtime, and a flow condition/ : /: this faults wherever `close_date` holds (the date|that text) when the condition runs/,
          );
          expect(i.message, `${name} ${i.where}`).not.toMatch(/evaluates to null/);
        }
      }
    });

    // [#30250] An `error` validation rule fails closed: its date arithmetic
    // refuses the write, so it says so. Control: a formula field's date
    // arithmetic reads null, and keeps the null sentence.
    it('says a fail-closed validation rule\'s date arithmetic refuses the write; a formula keeps the null sentence (#30250)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_opportunity',
          fields: {
            close_date: { type: 'date' },
            end_date: { type: 'date' },
            next_day: { type: 'formula', expression: 'record.close_date + 1' },
          },
          validations: [
            { name: 'late', condition: 'record.close_date + 1 > 3' },
            { name: 'long', condition: 'record.end_date - record.close_date > duration("24h")' },
          ],
        }],
      });
      const found = issues.filter(i => /^date arithmetic/.test(i.message));
      expect(found.map(i => i.severity)).toEqual(['error', 'error', 'error']);
      const rules = found.filter(i => /validation/.test(i.where));
      expect(rules).toHaveLength(2);
      for (const i of rules) {
        expect(i.message, i.where).toContain('fails closed: the write (or the operation a hook guards) is refused, not skipped');
        expect(i.message, i.where).not.toMatch(/evaluates to null/);
      }
      const formula = found.filter(i => !/validation/.test(i.where));
      expect(formula).toHaveLength(1);
      expect(formula[0]!.message).toContain('a formula field silently evaluates to null, and a display condition');
    });

    // [#30494] An advisory (`warning` / `info`) validation rule fails open: a
    // fault skips the rule and the write proceeds, so its date arithmetic says
    // so, still an error. Control: a formula field keeps the null sentence.
    it('says an advisory validation rule\'s date arithmetic skips the rule; a formula keeps the null sentence (#30494)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_opportunity',
          fields: {
            close_date: { type: 'date' },
            end_date: { type: 'date' },
            next_day: { type: 'formula', expression: 'record.close_date + 1' },
          },
          validations: [
            { name: 'late', condition: 'record.close_date + 1 > 3', severity: 'warning' },
            { name: 'long', condition: 'record.end_date - record.close_date > duration("24h")', severity: 'info' },
          ],
        }],
      });
      const found = issues.filter(i => /^date arithmetic/.test(i.message));
      expect(found.map(i => i.severity)).toEqual(['error', 'error', 'error']);
      const rules = found.filter(i => /validation/.test(i.where));
      expect(rules).toHaveLength(2);
      for (const i of rules) {
        expect(i.message, i.where).toContain(
          'the rule is advisory, so a rule that cannot be evaluated is skipped, not refused: the write proceeds',
        );
        expect(i.message, i.where).not.toMatch(/evaluates to null|is refused, not skipped/);
      }
      const formula = found.filter(i => !/validation/.test(i.where));
      expect(formula).toHaveLength(1);
      expect(formula[0]!.message).toContain('a formula field silently evaluates to null, and a display condition');
    });

    // [#29959] `seedRunVariables` seeds the flow's declared variables before it
    // flattens the record, and the flattening skips a name already bound: a
    // bare `title` here reads the NUMBER variable and `title > 5` runs. Only
    // the shadowing warning may name it; `record.title` still reads the field.
    it('does not type a bare name a declared flow variable holds as the field it shadows (#29959)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { title: { type: 'text', required: true } } }],
        flows: [{
          name: 'rt_vars',
          variables: [{ name: 'title', type: 'number', defaultValue: 3 }],
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', triggerType: 'record-after-update', condition: 'title > 5' } },
            { id: 'route', type: 'decision', config: { conditions: [{ label: 'Big', expression: 'title > 5' }, { label: 'Long', expression: 'record.title > 5' }] } },
            { id: 'end', type: 'end' },
          ],
          edges: [
            { id: 'e1', source: 'start', target: 'route', condition: 'title > 5' },
            { id: 'e2', source: 'route', target: 'end', label: 'Big' },
            { id: 'e3', source: 'route', target: 'end', label: 'Long' },
          ],
        }],
      });
      const found = typeMismatches(issues);
      expect(found.map(i => [i.where, i.severity])).toEqual([
        ["flow 'rt_vars' · node 'route' (decision) decision branch expression at config.conditions[1].expression", 'error'],
      ]);
      expect(found[0]!.message).toContain('`record.title` holds text');
      // The shadowing itself is still said, at the start and edge sites that read it.
      const shadowSites = issues.filter(i => /declared flow variable/i.test(i.message) || /shadow/i.test(i.message)).map(i => i.where);
      expect(shadowSites).toEqual(expect.arrayContaining([
        "flow 'rt_vars' · node 'start' (start) condition",
        "flow 'rt_vars' · edge 'e1' (start→route) condition",
      ]));
      expect(issues.filter(i => i.severity === 'error').map(i => i.where)).toEqual([
        "flow 'rt_vars' · node 'route' (decision) decision branch expression at config.conditions[1].expression",
      ]);
    });

    // [#30025] A screen's resume lands its collected values under their plain
    // names (`applyResumeSignal`), over the flattened field: a bare `title`
    // downstream reads the NUMBER the screen collected, and `title > 5` runs.
    // Where a node can bind a name no reader sees (`script` here, a screen with
    // no input contract), a bare name is not proven to be the field: the verdict
    // is the run-may-fail warning. `record.title` is the field either way.
    describe('a bare name a screen or an open binder can hold (#30025)', () => {
      const rtFlow = (name: string, mid: Record<string, unknown>): Record<string, unknown> => ({
        name,
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', triggerType: 'record-after-update' } },
          mid,
          { id: 'route', type: 'decision', config: { conditions: [{ label: 'Big', expression: 'title > 5' }, { label: 'Long', expression: 'record.title > 5' }] } },
          { id: 'end', type: 'end' },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'mid' },
          { id: 'e2', source: 'mid', target: 'route', condition: 'title > 5' },
          { id: 'e3', source: 'route', target: 'end', label: 'Big' },
          { id: 'e4', source: 'route', target: 'end', label: 'Long' },
        ],
      });
      const objects = [{ name: 'crm_opportunity', fields: { title: { type: 'text', required: true } } }];
      const longBranch = (flow: string): string =>
        `flow '${flow}' · node 'route' (decision) decision branch expression at config.conditions[1].expression`;

      it('does not type a bare name a screen field holds as the field it shadows', () => {
        const issues = validateStackExpressions({
          objects,
          flows: [rtFlow('rt_screen', { id: 'mid', type: 'screen', config: { fields: [{ name: 'title', type: 'number', label: 'Title' }] } })],
        });
        const found = typeMismatches(issues);
        expect(found.map(i => [i.where, i.severity])).toEqual([[longBranch('rt_screen'), 'error']]);
        expect(found[0]!.message).toContain('`record.title` holds text');
      });

      it('warns, does not refuse, a bare-name mismatch after a node that can bind any name', () => {
        for (const [flow, mid] of [
          ['rt_script', { id: 'mid', type: 'script', config: { function: 'calc' } }],
          ['rt_formscreen', { id: 'mid', type: 'screen', config: { kind: 'object-form', objectName: 'crm_opportunity' } }],
        ] as const) {
          const issues = validateStackExpressions({ objects, flows: [rtFlow(flow, mid)] });
          const found = typeMismatches(issues);
          expect(found.map(i => [i.where, i.severity]), flow).toEqual([
            [`flow '${flow}' · node 'route' (decision) decision branch expression at config.conditions[0].expression`, 'warning'],
            [longBranch(flow), 'error'],
            [`flow '${flow}' · edge 'e2' (mid→route) condition`, 'warning'],
          ]);
          for (const i of found.filter(f => f.severity === 'warning')) {
            expect(i.message, `${flow} ${i.where}`).toContain('which this check cannot prove here, so this is a warning, not a refusal');
          }
        }
      });

      it('leaves the null-guard twin silent on a bare name a screen field holds', () => {
        const flow = (name: string, fields: unknown[]) => ({
          name,
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', triggerType: 'record-after-update' } },
            { id: 'mid', type: 'screen', config: { fields } },
            { id: 'end', type: 'end' },
          ],
          edges: [{ id: 'e1', source: 'start', target: 'mid' }, { id: 'e2', source: 'mid', target: 'end', condition: 'budget > 100' }],
        });
        const nullable = (issues: ReturnType<typeof validateStackExpressions>) =>
          issues.filter(i => /declares as nullable/.test(i.message)).map(i => [i.where, i.severity]);
        const budgetObjects = [{ name: 'crm_opportunity', fields: { budget: { type: 'number' } } }];
        expect(nullable(validateStackExpressions({
          objects: budgetObjects, flows: [flow('ng_screen', [{ name: 'budget', type: 'number', label: 'Budget' }])],
        }))).toEqual([]);
        // Control: a screen collecting another name leaves `budget` the field, refused.
        expect(nullable(validateStackExpressions({
          objects: budgetObjects, flows: [flow('ng_other', [{ name: 'note', type: 'text', label: 'Note' }])],
        }))).toEqual([["flow 'ng_other' · edge 'e2' (mid→end) condition", 'error']]);
      });
    });

    it('keeps the warning on an inert node condition of a record-triggered flow (#29926)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { title: { type: 'text', required: true } } }],
        flows: [{
          name: 'rt_flow',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_opportunity', triggerType: 'record-after-update' } },
            { id: 'mid', type: 'assignment', config: { condition: 'title > 5' } },
            { id: 'end', type: 'end' },
          ],
          edges: [{ id: 'e1', source: 'start', target: 'mid' }, { id: 'e2', source: 'mid', target: 'end' }],
        }],
      });
      const found = typeMismatches(issues);
      expect(found.map(i => [i.where, i.severity])).toEqual([
        ["flow 'rt_flow' · node 'mid' (assignment) condition", 'warning'],
      ]);
    });

    // [#29926] An advisory rule (`severity: 'warning' | 'info'`) that cannot be
    // evaluated is logged and skipped — the write proceeds (#24782). The
    // nullable twin refuses it at publish; so does the type mismatch, and
    // both now say what really happens instead of "the write is refused".
    it('refuses a type mismatch in an advisory validation rule without claiming the write is refused (#29926)', () => {
      for (const severity of ['warning', 'info'] as const) {
        const issues = validateStackExpressions({
          objects: [{
            name: 'crm_lead',
            fields: { title: { type: 'text', required: true } },
            validations: [
              { name: 'adv', severity, condition: 'record.title > 5' },
              {
                name: 'c',
                severity,
                type: 'conditional',
                when: 'record.title == "y"',
                then: { name: 'c_then', type: 'script', condition: 'record.title * 2 > 1', message: 'm' },
                message: 'm',
              },
            ],
          }],
        });
        const found = typeMismatches(issues);
        expect(found.map(i => [i.where, i.severity]), severity).toEqual([
          ["object 'crm_lead' · validation 'adv'", 'error'],
          ["object 'crm_lead' · validation rule 'c' then → 'c_then'", 'error'],
        ]);
        for (const i of found) {
          expect(i.message).toContain('the rule is advisory, so a rule that cannot be evaluated is skipped, not refused');
          expect(i.message).not.toMatch(/is refused|evaluates to null/);
        }
      }
    });

    it('gives the nullable twin the same outcome on one advisory rule, and keeps fail-closed on an error rule (#29926)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_lead',
          fields: { qty: { type: 'number' }, title: { type: 'text', required: true } },
          validations: [
            { name: 'adv', severity: 'warning', condition: 'record.qty > 1000 && record.title > 5' },
            { name: 'hard', condition: 'record.qty > 1000 && record.title > 5' },
          ],
        }],
      });
      const adv = issues.filter(i => i.path === 'objects[0].validations[0].condition');
      const hard = issues.filter(i => i.path === 'objects[0].validations[1].condition');
      expect(adv.map(i => i.severity)).toEqual(['error', 'error']);
      expect(hard.map(i => i.severity)).toEqual(['error', 'error']);
      // Neither verdict on the advisory rule claims a refused write …
      for (const i of adv) {
        expect(i.message).toMatch(/advisory/);
        expect(i.message).not.toMatch(/rejected|is refused/);
      }
      // … and on the `error` rule both do.
      expect(hard.find(i => /declares as nullable/.test(i.message))!.message).toMatch(/write is rejected fail-closed/);
      expect(typeMismatches(hard)[0].message).toMatch(/the write \(or the operation a hook guards\) is refused/);
    });

    it('warns on a flattened flow condition doing arithmetic on a bare text field', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { title: { type: 'text' }, amount: { type: 'currency' } } }],
        flows: [{
          name: 'opp_flow',
          nodes: [{ id: 'start', type: 'start', config: { objectName: 'crm_opportunity', condition: 'title * 2 > 10' } }],
          edges: [],
        }],
      });
      const w = issues.filter(i => i.severity === 'warning');
      expect(w).toHaveLength(1);
      expect(w[0].message).toMatch(/type mismatch/i);
      expect(w[0].message).toMatch(/`title`/);
    });

    it('does not flag a numeric flow condition or a flow variable', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_opportunity', fields: { amount: { type: 'currency' } } }],
        flows: [{
          name: 'opp_flow',
          // [#22565] Declared — see the `expiring_deals` fixture above.
          variables: [{ name: 'expiring_count', type: 'number' }],
          nodes: [{ id: 'start', type: 'start', config: { objectName: 'crm_opportunity' } }],
          edges: [{ id: 'e1', source: 'start', target: 'end', condition: 'amount / 100 > 5 && expiring_count * 2 > 3' }],
        }],
      });
      expect(issues).toHaveLength(0);
    });
  });

  describe('action visible/disabled predicates (record-scoped) — #2183 class', () => {
    it('flags a bare-field `visible` on a stack action (the trap that hid Mark Done)', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'showcase_task', fields: { done: { type: 'boolean' }, status: { type: 'select' } } }],
        actions: [{ name: 'mark_done', objectName: 'showcase_task', type: 'script', locations: ['record_page'], visible: '!done' }],
      });
      const v = issues.filter(i => i.where.includes("action 'mark_done' visible"));
      expect(v).toHaveLength(1);
      expect(v[0].severity).toBe('error');
      expect(v[0].message).toMatch(/bare reference `done`/);
    });

    it('accepts the record-qualified form', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'showcase_task', fields: { done: { type: 'boolean' } } }],
        actions: [{ name: 'mark_done', objectName: 'showcase_task', type: 'script', visible: '!record.done' }],
      });
      expect(issues).toHaveLength(0);
    });

    it('accepts ambient globals (ctx / features / user) used by platform actions', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'sys_user', fields: { id: { type: 'text' }, email_verified: { type: 'boolean' } } }],
        actions: [{ name: 'verify_email', objectName: 'sys_user', visible: 'record.id == ctx.user.id && record.email_verified == false && features.x != true' }],
      });
      expect(issues).toHaveLength(0);
    });

    it('flags a bare-field `disabled` predicate but ignores a boolean `disabled`', () => {
      const bad = validateStackExpressions({
        objects: [{ name: 'crm_lead', fields: { status: { type: 'select' } } }],
        actions: [{ name: 'park', objectName: 'crm_lead', disabled: 'status == "converted"' }],
      });
      expect(bad.filter(i => i.where.includes("action 'park' disabled"))).toHaveLength(1);

      const ok = validateStackExpressions({
        objects: [{ name: 'crm_lead', fields: { status: { type: 'select' } } }],
        actions: [{ name: 'park', objectName: 'crm_lead', disabled: true }],
      });
      expect(ok).toHaveLength(0);
    });

    it('flags a bare-field `pressed` predicate and accepts the record-qualified form (#27946)', () => {
      // Same record scope and fault as `visible`: a bare `vote` throws at key
      // resolution, so the button would never be drawn pressed.
      const bad = validateStackExpressions({
        objects: [{ name: 'kb_article', fields: { my_vote: { type: 'text' } } }],
        actions: [{ name: 'mark_helpful', objectName: 'kb_article', type: 'script', target: 'fn', pressed: 'my_vote == "helpful"' }],
      });
      const pressedIssues = bad.filter(i => i.where.includes("action 'mark_helpful' pressed"));
      expect(pressedIssues).toHaveLength(1);
      expect(pressedIssues[0].severity).toBe('error');
      expect(pressedIssues[0].message).toMatch(/bare reference `my_vote`/);

      const ok = validateStackExpressions({
        objects: [{ name: 'kb_article', fields: { my_vote: { type: 'text' } } }],
        actions: [{ name: 'mark_helpful', objectName: 'kb_article', type: 'script', target: 'fn', pressed: 'record.my_vote == "helpful"' }],
      });
      expect(ok).toHaveLength(0);
    });

    it('flags a bare-field notice `visible` and accepts the record-qualified and features forms (#39182)', () => {
      // A notice's condition reads the action's own scope: a bare `status`
      // throws at key resolution, so the notice would never be drawn.
      const host = { name: 'invite', objectName: 'crm_lead', type: 'api', target: '/x', params: [{ name: 'email', type: 'email' }] };
      const bad = validateStackExpressions({
        objects: [{ name: 'crm_lead', fields: { status: { type: 'text' } } }],
        actions: [{ ...host, notices: { closed_lead: { body: 'Closed.', visible: 'status == "closed"' } } }],
      });
      const noticeIssues = bad.filter(i => i.where.includes("action 'invite' notice 'closed_lead' visible"));
      expect(noticeIssues).toHaveLength(1);
      expect(noticeIssues[0].severity).toBe('error');
      expect(noticeIssues[0].message).toMatch(/bare reference `status`/);

      const ok = validateStackExpressions({
        objects: [{ name: 'crm_lead', fields: { status: { type: 'text' } } }],
        actions: [{
          ...host,
          notices: {
            closed_lead: { body: 'Closed.', visible: 'record.status == "closed"' },
            mail_not_delivered: { body: 'No mail.', visible: 'features.emailDelivery != true' },
            always: { body: 'Always.' },
          },
        }],
      });
      expect(ok).toHaveLength(0);
    });

    it('judges an app landing predicate with the data-independent verdicts and no record scope (#28022)', () => {
      const nav = [{ id: 'nav_leads', type: 'object', label: 'Leads', objectName: 'lead' }];
      // `===` is not CEL: the predicate can never evaluate, so the landing could never match.
      const bad = validateStackExpressions({
        apps: [{ name: 'crm', label: 'CRM', navigation: nav, landing: [{ item: 'nav_leads', visible: "current_user.positions === 'x'" }] }],
      });
      const landingIssues = bad.filter(i => i.where === "app 'crm' · landing[0] ('nav_leads') visible");
      expect(landingIssues).toHaveLength(1);
      expect(landingIssues[0].severity).toBe('error');

      // A healthy reader predicate is clean, and the slot binds no record, so a
      // bare identifier is not told to become `record.<x>`.
      const ok = validateStackExpressions({
        apps: [{ name: 'crm', label: 'CRM', navigation: nav, landing: [{ item: 'nav_leads', visible: "'sales_rep' in current_user.positions && features.crm != false" }] }],
      });
      expect(ok).toHaveLength(0);
    });

    it('never reads `disabledReason` as a predicate — it is display copy (#26619)', () => {
      // The same bare-field source that is an error on `disabled` above is a
      // plain sentence on `disabledReason`: nothing is checked, nothing flagged.
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_lead', fields: { status: { type: 'select' } } }],
        actions: [{
          name: 'park',
          objectName: 'crm_lead',
          disabled: 'record.status == "converted"',
          disabledReason: 'status == "converted"',
        }],
      });
      expect(issues).toHaveLength(0);
    });

    it('validates an action attached to an object (record scope = parent object)', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'showcase_task',
          fields: { done: { type: 'boolean' } },
          actions: [{ name: 'mark_done', type: 'script', visible: '!done' }],
        }],
      });
      expect(issues.filter(i => i.where.includes("action 'mark_done' visible"))).toHaveLength(1);
    });
  });

  describe('record-scoped coverage extensions (field rules / sharing / hooks / nested when)', () => {
    it('flags a bare-field `readonlyWhen`/`requiredWhen` on a field', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'showcase_task',
          fields: {
            done: { type: 'boolean', readonlyWhen: 'done == true' },
            title: { type: 'text', requiredWhen: 'status == "x"' },
          },
        }],
      });
      expect(issues.some(i => i.where.includes('readonlyWhen') && /bare reference `done`/.test(i.message))).toBe(true);
      expect(issues.some(i => i.where.includes('requiredWhen') && /bare reference `status`/.test(i.message))).toBe(true);
    });

    // [#36806] The console hand lock has no server judge (ADR-0137 D2): the
    // console locks the field on a fault, so this pass is the only place an
    // author hears about one. Judged as `readonlyWhen` is at the field site.
    describe('`uiReadonlyWhen` is checked as `readonlyWhen` is (#36806)', () => {
      const lint = (uiReadonlyWhen: string) =>
        validateStackExpressions({
          objects: [{
            name: 'hlk_order',
            fields: {
              status: { type: 'select', options: [{ value: 'draft', label: 'Draft' }], uiReadonlyWhen },
            },
          }],
        }).filter(i => i.where === "object 'hlk_order' · field 'status' uiReadonlyWhen");

      it('accepts a predicate over the record\'s own columns', () => {
        expect(lint("record.status != 'draft'")).toEqual([]);
      });

      it('refuses a bare field reference', () => {
        const found = lint("status != 'draft'");
        expect(found.map(i => i.severity)).toContain('error');
        expect(found.some(i => /bare reference `status`/.test(i.message))).toBe(true);
      });

      it('refuses a predicate that does not parse', () => {
        expect(lint('record.(').some(i => i.severity === 'error')).toBe(true);
      });

      it('refuses a field the object does not declare', () => {
        expect(lint("record.stage == 'won'").some(i => i.severity === 'error' && /stage/.test(i.message))).toBe(true);
      });

      it('refuses a root the field level does not bind, naming the console\'s locked outcome', () => {
        const found = lint("current_user.id == 'u1'");
        expect(found.map(i => i.severity)).toEqual(['error']);
        expect(found[0]!.message).toMatch(/`uiReadonlyWhen` reads `current_user`/);
        expect(found[0]!.message).toMatch(/resolves a hand lock it cannot evaluate to LOCKED/);
      });
    });

    // [#37402] The object level of the same lock — the whole-record hand lock
    // — has no server judge either, so it is checked as the field slot is.
    describe('the object-level `uiReadonlyWhen` is checked as the field slot is (#37402)', () => {
      const lint = (uiReadonlyWhen: string) =>
        validateStackExpressions({
          objects: [{
            name: 'hlk_locked_order',
            uiReadonlyWhen,
            fields: {
              status: { type: 'select', options: [{ value: 'draft', label: 'Draft' }, { value: 'confirmed', label: 'Confirmed' }] },
              notes: { type: 'text', uiReadonlyWhen: 'false' },
            },
          }],
        }).filter(i => i.where === "object 'hlk_locked_order' uiReadonlyWhen");

      it('accepts a predicate over the record\'s own columns', () => {
        expect(lint("record.status in ['confirmed', 'done']")).toEqual([]);
      });

      it('refuses a bare field reference', () => {
        const found = lint("status == 'confirmed'");
        expect(found.map(i => i.severity)).toContain('error');
        expect(found.some(i => /bare reference `status`/.test(i.message))).toBe(true);
      });

      it('refuses a predicate that does not parse', () => {
        expect(lint('record.(').some(i => i.severity === 'error')).toBe(true);
      });

      it('refuses a field the object does not declare', () => {
        expect(lint("record.stage == 'won'").some(i => i.severity === 'error' && /stage/.test(i.message))).toBe(true);
      });

      it('refuses a root the field level does not bind, naming the console\'s locked outcome', () => {
        const found = lint("current_user.id == 'u1'");
        expect(found.map(i => i.severity)).toEqual(['error']);
        expect(found[0]!.message).toMatch(/resolves a hand lock it cannot evaluate to LOCKED/);
      });
    });

    // `qty` carries `required` + `defaultValue` so it can never be null. That
    // is not decoration: it mirrors the real `showcase_invoice_line.quantity`,
    // and without it `record.qty >= 100` is a genuine #4811 finding — `>=` on a
    // nullable declared field, which faults at runtime and makes the
    // `requiredWhen` silently unenforced. This case is about bare-vs-qualified
    // references (#1928) and the `parent` namespace, so the fixture is pinned
    // to the non-null shape rather than the gate being loosened around it.
    it('accepts record-qualified field rules and the master-detail `parent` namespace', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'inv_line',
          fields: {
            // #4889 — `parent` is bound from THIS relationship at write time, so
            // the fixture declares it: a detail object without one has no header
            // for the server to read (see the gate's own cases below).
            inv: { type: 'master_detail', reference: 'inv' },
            qty: { type: 'number', required: true, defaultValue: 1, readonlyWhen: "parent.status == 'paid'" },
            note: { type: 'text', requiredWhen: 'record.qty >= 100' },
          },
        }],
      });
      expect(issues).toHaveLength(0);
    });

    // #4889 — `parent`-scoped `readonlyWhen` is enforced by the SERVER binding
    // the object's master-detail header. No single master ⇒ no binding ⇒ the
    // write path holds the field locked forever. The metadata says so at build
    // time, so the build says so.
    describe('parent-scoped `readonlyWhen` needs a resolvable master (#4889)', () => {
      const parentScopeIssues = (obj: Record<string, unknown>) =>
        validateStackExpressions({ objects: [obj] }).filter((i) => /reads `parent`/.test(i.message));

      it('rejects it on an object that declares NO master_detail relationship', () => {
        const issues = parentScopeIssues({
          name: 'orphan_line',
          fields: {
            inv: { type: 'lookup', reference: 'inv' }, // a lookup is not a master
            qty: { type: 'number', readonlyWhen: "parent.status == 'paid'" },
          },
        });
        expect(issues).toHaveLength(1);
        expect(issues[0]!.severity).toBe('error');
        expect(issues[0]!.message).toMatch(/declares no `master_detail` relationships/);
      });

      it('rejects it when TWO masters leave "the parent" unstated', () => {
        const issues = parentScopeIssues({
          name: 'junction',
          fields: {
            left: { type: 'master_detail', reference: 'a' },
            right: { type: 'master_detail', reference: 'b' },
            qty: { type: 'number', readonlyWhen: "parent.status == 'paid'" },
          },
        });
        expect(issues).toHaveLength(1);
        expect(issues[0]!.message).toMatch(/declares 2 `master_detail` relationships/);
      });

      it('does not fire on a field literally named `parent_id`, or a `parent` string literal', () => {
        expect(parentScopeIssues({
          name: 'node',
          fields: {
            parent_id: { type: 'text' },
            kind: { type: 'text' },
            a: { type: 'text', readonlyWhen: "record.parent_id != ''" },
            b: { type: 'text', readonlyWhen: "record.kind == 'parent'" },
          },
        })).toHaveLength(0);
      });

      // #4977 — this pin used to read "scoped to `readonlyWhen`, `requiredWhen`
      // verdicts unchanged" over a fixture declaring BOTH. It pinned exactly the
      // limb that issue removes, so it is replaced rather than re-spelled: the
      // `requiredWhen` half moved to its own cases below, and what survives here
      // is the genuinely-unchanged slot, `visibleWhen`, on a fixture that
      // declares only that.
      it('is still scoped OUT of `visibleWhen` — that verdict is unchanged', () => {
        expect(parentScopeIssues({
          name: 'orphan_line',
          fields: {
            qty: { type: 'number', visibleWhen: "parent.status == 'paid'" },
          },
        })).toHaveLength(0);
      });
    });

    // #4977 — the same gate, extended to the slot the same issue gave a server
    // `parent` binding. `requiredWhen` REFUSES the write at runtime when the
    // predicate cannot be evaluated (ADR-0137 D2; it was fail-OPEN until then),
    // so this build gate is what stops an unbindable declaration from shipping
    // and refusing writes in production — which is why the message must name
    // that consequence and not `readonlyWhen`'s LOCKED one.
    describe('parent-scoped `requiredWhen` needs a resolvable master (#4977)', () => {
      const parentScopeIssues = (obj: Record<string, unknown>) =>
        validateStackExpressions({ objects: [obj] }).filter((i) => /reads `parent`/.test(i.message));

      it('rejects it on an object that declares NO master_detail relationship', () => {
        const issues = parentScopeIssues({
          name: 'orphan_line',
          fields: {
            inv: { type: 'lookup', reference: 'inv' }, // a lookup is not a master
            description: { type: 'text', requiredWhen: "parent.status == 'sent'" },
          },
        });
        expect(issues).toHaveLength(1);
        expect(issues[0]!.severity).toBe('error');
        expect(issues[0]!.where).toMatch(/field 'description' requiredWhen/);
        expect(issues[0]!.message).toMatch(/declares no `master_detail` relationships/);
        // The CONSEQUENCE clause is what separates this from its `readonlyWhen`
        // twin: that one LOCKS the field, this one REFUSES the write.
        expect(issues[0]!.message).toMatch(/writes would be refused/);
        expect(issues[0]!.message).not.toMatch(/never be enforced/);
        expect(issues[0]!.message).not.toMatch(/locked on every write/);
      });

      it('rejects it when TWO masters leave "the parent" unstated', () => {
        const issues = parentScopeIssues({
          name: 'junction',
          fields: {
            left: { type: 'master_detail', reference: 'a' },
            right: { type: 'master_detail', reference: 'b' },
            description: { type: 'text', requiredWhen: "parent.status == 'sent'" },
          },
        });
        expect(issues).toHaveLength(1);
        expect(issues[0]!.message).toMatch(/declares 2 `master_detail` relationships/);
      });

      it('ACCEPTS it on a real detail object — the showcase shape must stay lintable', () => {
        expect(parentScopeIssues({
          name: 'showcase_invoice_line',
          fields: {
            invoice: { type: 'master_detail', reference: 'showcase_invoice' },
            description: { type: 'text', requiredWhen: "parent.status == 'sent'" },
          },
        })).toHaveLength(0);
      });

      it('does not fire on a field named `parent_id` or a `parent` string literal', () => {
        expect(parentScopeIssues({
          name: 'node',
          fields: {
            parent_id: { type: 'text' },
            kind: { type: 'text' },
            a: { type: 'text', requiredWhen: "record.parent_id != ''" },
            b: { type: 'text', requiredWhen: "record.kind == 'parent'" },
          },
        })).toHaveLength(0);
      });

      it('reports BOTH slots when one field declares two unbindable predicates', () => {
        const issues = parentScopeIssues({
          name: 'orphan_line',
          fields: {
            qty: {
              type: 'number',
              readonlyWhen: "parent.status == 'paid'",
              requiredWhen: "parent.status == 'sent'",
            },
          },
        });
        expect(issues).toHaveLength(2);
        expect(issues.map((i) => i.where.replace(/.* field 'qty' /, '')).sort())
          .toEqual(['readonlyWhen', 'requiredWhen']);
      });
    });

    /**
     * ── `current_user` is a per-SURFACE verdict, not a missing root (#6290) ───
     *
     * `@objectstack/formula`'s `SCOPE_ROOTS` now declares `current_user`
     * (ADR-0068 D1's canonical spelling, which `buildScope` really mounts and
     * which `introspectScope` already advertised). That deliberately removes
     * the field-level rejection's OLD cause — an omission in a global baseline,
     * doing a per-surface job by accident, and prescribing
     * "Write `record.current_user`" while it did so: a shape that binds on no
     * layer, so an author who obeyed the message ended up worse off.
     *
     * The verdict itself is not removed. It moves to the surface that owns it,
     * with the prescriptions that exist — and the two surfaces now disagree on
     * purpose, because their evaluators disagree (#6146):
     *
     *   field level  → `evalFieldPredicate`: `record` + `previous` + `parent`.
     *                  `current_user` unbound ⇒ fault ⇒ fail-OPEN ⇒ rejected here.
     *   option level → `resolveCascadingOptions` against the host predicate
     *                  scope, which binds `current_user` ⇒ accepted.
     */
    describe('`current_user` at field level vs option level (#6290)', () => {
      const gated = "'admin' in current_user.positions";

      it('still REJECTS a field-level `visibleWhen` that reads `current_user`', () => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: { amount: { type: 'number', visibleWhen: gated } },
          }],
        });
        const hit = issues.filter((i) => i.where.includes("field 'amount' visibleWhen"));
        expect(hit).toHaveLength(1);
        expect(hit[0]!.severity).toBe('error');
      });

      /**
       * The prescription is the half this issue was filed for. Asserted as a
       * NEGATIVE plus three positives, because "the message changed" is not the
       * property that matters — "the message names a shape that actually binds"
       * is. `record.current_user` is the shape that binds nowhere.
       */
      it('prescribes surfaces that exist — and never `record.current_user`', () => {
        const [issue] = validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: { amount: { type: 'number', visibleWhen: gated } },
          }],
        }).filter((i) => i.where.includes('visibleWhen'));
        expect(issue!.message).not.toContain('record.current_user');
        // 1. what actually goes wrong, in the direction it goes wrong
        expect(issue!.message).toMatch(/falls back to VISIBLE/);
        // 2. the surface whose `current_user` gate the SERVER enforces — the
        //    rule validator evaluates a per-option `visibleWhen` on every
        //    write. It stopped being the ONLY `*When` surface that binds the
        //    root when objectui#6010 bound a form view's field predicate
        //    (client-side only), so the prescription is grounded on
        //    enforcement rather than on exclusivity.
        expect(issue!.message).toMatch(/option's own `visibleWhen`/);
        expect(issue!.message).toMatch(/rule validator/);
        // …and the retired exclusivity claim does not come back.
        expect(issue!.message).not.toMatch(/the one `\*When` surface/);
        // 3. the surface that hides a whole field by role — FLS on a permission
        //    set (`PermissionSetSchema.fields`, `permission.zod.ts:455`)
        expect(issue!.message).toMatch(/readable: false/);
      });

      it('rejects it on `readonlyWhen` / `requiredWhen` too — same evaluator, same unbound root', () => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: {
              amount: { type: 'number', readonlyWhen: gated },
              note: { type: 'text', requiredWhen: gated },
            },
          }],
        });
        expect(issues.filter((i) => /current_user/.test(i.message)).map((i) => i.where.replace(/.*· /, '')).sort())
          .toEqual(["field 'amount' readonlyWhen", "field 'note' requiredWhen"]);
      });

      /**
       * The pin for the legal usage. Shape copied from
       * `examples/app-showcase/src/data/objects/cascading-select.object.ts:85`,
       * the role-gated option that has been shipping since ADR-0068 and had
       * never met this rule — because until #6290 nothing walked options at all.
       */
      it('ACCEPTS the showcase role-gated OPTION — per-option binds `current_user`', () => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'showcase_cascading_select',
            fields: {
              tier: {
                type: 'select',
                options: [
                  { label: 'Standard', value: 'standard', default: true },
                  { label: 'Restricted (admin only)', value: 'restricted', visibleWhen: gated },
                ],
              },
            },
          }],
        });
        expect(issues).toHaveLength(0);
      });

      it('accepts the cascading (record-scoped) options from the same showcase field', () => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'showcase_cascading_select',
            fields: {
              country: { type: 'select', options: [{ label: 'China', value: 'cn' }] },
              province: {
                type: 'select',
                dependsOn: ['country'],
                options: [
                  { label: 'Zhejiang', value: 'zj', visibleWhen: "record.country == 'cn'" },
                  { label: 'California', value: 'ca', visibleWhen: "record.country == 'us'" },
                ],
              },
            },
          }],
        });
        expect(issues).toHaveLength(0);
      });
    });

    /**
     * ── The ADR-0068 aliases get the SAME field-level verdict (#6585) ────────
     *
     * D1 makes `user` and `ctx.user` aliases of `current_user` — `buildScope`
     * hangs one `EvalUser` reference on all three spellings — so the semantic
     * error above is the same error under any of them. #6584's first cut
     * matched only the canonical spelling: `'admin' in user.positions` and
     * `'admin' in ctx.user.positions` sailed through in silence (both roots
     * have always been in `SCOPE_ROOTS`, so the bare-ref check never fired
     * either), and which spelling the author picked decided whether they got a
     * diagnostic. These tests close that fork and pin its edges.
     *
     * `ctx` is pinned WHOLE-ROOT deliberately: at field level `buildScope`
     * never creates `ctx` at all (it exists only when the evaluation carries a
     * user, which no field-level site passes), so `ctx.locale` faults exactly
     * like `ctx.user.id`. The other side of that decision is pinned too —
     * `ctx.user` on an ACTION `visible` (ActionEngine's surface, where `ctx`
     * genuinely binds — the platform's own `sys_user` actions ship it) must
     * stay accepted.
     */
    describe('`user` / `ctx.user` aliases at field level (#6585)', () => {
      // #22227: a deadline's `settledWhen` is the fourth field-rule slot and
      // binds the same roots, so the alias verdict covers it too.
      const slots = ['visibleWhen', 'readonlyWhen', 'requiredWhen', 'settledWhen'] as const;

      it.each(slots)('rejects `user` on %s — same object as `current_user`, same unbound surface', (slot) => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: { amount: { type: 'number', [slot]: "'admin' in user.positions" } },
          }],
        });
        const hit = issues.filter((i) => i.where === `object 'showcase_deal' · field 'amount' ${slot}`);
        expect(hit).toHaveLength(1);
        expect(hit[0]!.severity).toBe('error');
        // The message names the spelling the author WROTE — a diagnostic that
        // talks about `current_user` to an author who typed `user` sends them
        // hunting for text that is not in their file.
        expect(hit[0]!.message).toMatch(/`\w+` reads `user`/);
      });

      it.each(slots)('rejects `ctx.user` on %s', (slot) => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: { amount: { type: 'number', [slot]: "'admin' in ctx.user.positions" } },
          }],
        });
        const hit = issues.filter((i) => i.where === `object 'showcase_deal' · field 'amount' ${slot}`);
        expect(hit).toHaveLength(1);
        expect(hit[0]!.severity).toBe('error');
        expect(hit[0]!.message).toMatch(/`\w+` reads `ctx`/);
      });

      /**
       * The whole-root half of the `ctx` decision: a `ctx` read that never
       * touches `.user` is just as unbound at field level — `buildScope` only
       * creates the root when a user is carried, and no field-level site
       * carries one — so it must not slip through a `.user`-form-only match.
       */
      it('rejects a bare-`ctx` NON-user read too — the root itself is unbound at field level', () => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: { amount: { type: 'number', visibleWhen: "ctx.locale == 'en'" } },
          }],
        });
        const hit = issues.filter((i) => i.where.includes("field 'amount' visibleWhen"));
        expect(hit).toHaveLength(1);
        expect(hit[0]!.message).toMatch(/`visibleWhen` reads `ctx`/);
      });

      it.each(["'admin' in user.positions", "'admin' in ctx.user.positions"])(
        'gives %s the SAME prescriptions as the canonical spelling — no per-spelling fork',
        (predicate) => {
          const [issue] = validateStackExpressions({
            objects: [{
              name: 'showcase_deal',
              fields: { amount: { type: 'number', visibleWhen: predicate } },
            }],
          }).filter((i) => i.where.includes('visibleWhen'));
          // Same three prescriptions the #6290 message test pins for
          // `current_user`, plus the same direction-of-failure sentence.
          expect(issue!.message).toMatch(/falls back to VISIBLE/);
          expect(issue!.message).toMatch(/option's own `visibleWhen`/);
          expect(issue!.message).toMatch(/readable: false/);
          expect(issue!.message).not.toContain('record.current_user');
        },
      );

      /**
       * The whole-root widening makes root-vs-MEMBER discrimination newly
       * load-bearing: `record.user_id` and `record.ctx_key` name the very
       * strings this rule now rejects, but as MEMBERS of `record` — and
       * `collectCelRootIdentifiers` drops member names by design. A rule that
       * confused the two would reject the single most ordinary predicate an
       * author writes (an owner check), which is the failure mode that would
       * make this widening worse than the hole it closes.
       */
      it('does NOT trip on a `record` MEMBER merely spelled like one of the roots', () => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: {
              user_id: { type: 'text' },
              ctx_key: { type: 'text' },
              amount: {
                type: 'number',
                visibleWhen: "record.user_id != '' && record.ctx_key == 'x'",
              },
            },
          }],
        });
        expect(issues).toHaveLength(0);
      });

      /**
       * The widening is FIELD-level only. Option-level `visibleWhen` resolves
       * against the host predicate scope, where `buildScope` mounts the SAME
       * user object under every ADR-0068 spelling — so an option predicate is
       * legal under the aliases exactly as it is under `current_user`.
       */
      it('still ACCEPTS an option-level `visibleWhen` spelling the `user` alias', () => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'showcase_cascading_select',
            fields: {
              tier: {
                type: 'select',
                options: [
                  { label: 'Standard', value: 'standard', default: true },
                  { label: 'Restricted', value: 'restricted', visibleWhen: "'admin' in user.positions" },
                ],
              },
            },
          }],
        });
        expect(issues).toHaveLength(0);
      });

      /**
       * The blast-radius pin the #6585 measurement was for: `ctx` IS
       * ActionEngine's predicate root, and the platform's own metadata ships
       * `ctx.user` action predicates (`sys-user.object.ts` "visible:
       * record.id == ctx.user.id", `sys-invitation.object.ts`). The field-level
       * rejection must not leak onto the action surface.
       */
      it('still ACCEPTS `ctx.user` on an action `visible` — ActionEngine binds `ctx`', () => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'sys_user',
            fields: { email: { type: 'text' } },
            actions: [{
              // The exact shape `packages/platform-objects/src/identity/
              // sys-user.object.ts:291` ships (`id` is a registry-injected
              // column, so the field-existence pass resolves it too).
              name: 'change_password',
              type: 'script',
              visible: 'record.id == ctx.user.id',
            }],
          }],
        });
        expect(issues).toHaveLength(0);
      });
    });

    /**
     * ── Denylist → ALLOWLIST, and the residual roots it uncovers (#6713) ─────
     *
     * #6584 matched one root, #6585 three. The truth is a three-item WHITELIST
     * — `record` / `previous` / `parent` — pinned by three independent anchors
     * (server `rule-validator.ts` binds, objectui's five field-level call sites,
     * objectui's authoring `FIELD_RULE_ROOTS`). Everything else in `SCOPE_ROOTS`
     * was equally unbound, equally faulting, and equally SILENT: a declared root
     * resolves in the strict env, so the bare-reference check never fired on it
     * either, and the denylist did not know it.
     *
     * These tests are written against the IMPORTED vocabulary, not a copy of
     * it, because "a future root is covered for free" is the whole argument for
     * the allowlist and a hand-copied list in the test would assert the opposite
     * of what it claims — it would go green on a root the rule never saw. Since
     * #13935 the imported thing is `FIELD_RULE_JUDGED_ROOTS` rather than
     * `SCOPE_ROOTS`: the judged vocabulary is the WIDER "this rule has a
     * measured verdict for it" set, and generating from the baseline would have
     * left exactly the nowhere-bound roots #13935 added out of the table.
     */
    describe('field-level `*When` roots are an ALLOWLIST over the judged vocabulary (#6713/#13935)', () => {
      /** The three the surface really binds. Everything else must be rejected. */
      const BOUND = ['record', 'previous', 'parent'] as const;
      const RESIDUAL = FIELD_RULE_JUDGED_ROOTS.filter((r) => !(BOUND as readonly string[]).includes(r));

      const fieldIssues = (predicate: string, slot = 'visibleWhen') =>
        validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: {
              amount: { type: 'number' },
              // Declared so the field-existence pass has no verdict of its own
              // on the comprehension-macro case below.
              tags: { type: 'text' },
              gate: { type: 'text', [slot]: predicate },
            },
          }],
        }).filter((i) => i.where === `object 'showcase_deal' · field 'gate' ${slot}`);

      it('the residual set is non-empty and much larger than the denylist it replaces', () => {
        // Guards the table below from going vacuous: if `SCOPE_ROOTS` ever
        // shrank to the three bound roots there would be nothing to reject and
        // every `it.each` case would silently disappear.
        expect(RESIDUAL.length).toBeGreaterThan(20);
        // The three the old denylist held — a small minority of what is unbound.
        expect(RESIDUAL).toEqual(expect.arrayContaining(['current_user', 'user', 'ctx']));
      });

      it.each(RESIDUAL)('rejects `%s` on a field-level `visibleWhen` — unbound at this surface', (root) => {
        const hit = fieldIssues(`${root}.some_key == 'x'`);
        expect(hit).toHaveLength(1);
        expect(hit[0]!.severity).toBe('error');
        expect(hit[0]!.message).toContain(`\`visibleWhen\` reads \`${root}\``);
      });

      it.each(BOUND)('ACCEPTS `%s` — the three roots the evaluators really bind', (root) => {
        // `visibleWhen` on purpose: `parent` on `readonlyWhen`/`requiredWhen`
        // meets the separate #4889/#4977 master-detail gate, which is a
        // different rule with a different verdict and would confuse this pin.
        expect(fieldIssues(`${root}.amount > 0`)).toHaveLength(0);
      });

      /**
       * The two named cases #6713 called out as credible author typos rather
       * than theoretical members of the residual set.
       */
      it('rejects `os.user.id` — ADR-0068 D1\'s FOURTH user spelling, the one #6585 left', () => {
        const hit = fieldIssues("os.user.id == '1'");
        expect(hit).toHaveLength(1);
        expect(hit[0]!.message).toContain('`visibleWhen` reads `os`');
      });

      it('rejects `data` — the LEGAL root of this same key on a METADATA form', () => {
        const hit = fieldIssues("data.type == 'select'");
        expect(hit).toHaveLength(1);
        expect(hit[0]!.message).toContain('`visibleWhen` reads `data`');
      });

      /**
       * ── The NOWHERE-BOUND roots (#13935, re-founded on batch #67) ─────────
       *
       * `SCOPE_ROOTS` answers "is this declared platform-wide"; this rule needs
       * "does this rule have a measured verdict for this root". They agreed for
       * 27 roots and disagreed for `app`. Falling outside the membership test
       * sent `app` to the bare-reference check, which prescribed `record.app` —
       * and following THAT earns `unknown field \`app\``. The defect is WHICH
       * diagnostic fires, so every assertion here names the specific diagnostic
       * rather than counting that "something fired".
       *
       * ⭐ Decision batch #67 (2026-09-07) moved the GROUNDS and left the
       * verdict standing. #13935 justified the membership by saying objectui's
       * app-shell bound `app` at the renderer; the batch ruled the engine's
       * declared scope to be the contract, ObjectUI aligned to it, and `app` is
       * now bound at NO site. So the word "ambient" is false and the membership
       * is not: emptying the constant hands the author `Write \`record.app\``
       * again — the exact two-step wrong correction #13935 exists to remove, on
       * the exact root. The constant keeps the root under a name that says what
       * is now true, and the tier's message was re-founded to match.
       */
      describe('nowhere-bound roots — judged here, bound at no site (#13935, batch #67)', () => {
        /**
         * The ruling, pinned as a boundary test rather than restated in prose:
         * the fix widens the vocabulary THIS package assembles and leaves
         * `@objectstack/formula`'s published accept baseline alone. A future
         * edit that "simplifies" this by adding `app` to `SCOPE_ROOTS` widens a
         * published accept set — every surface judging bare identifiers stops
         * faulting it — and goes red right here.
         *
         * The membership itself is pinned NON-empty for the second half of the
         * ruling: an edit that empties the constant "because nothing is ambient
         * any more" reads as obvious and is the regression, so it goes red here
         * rather than only in the message assertions below.
         */
        it('does NOT widen `SCOPE_ROOTS` — the judged set is a strict superset assembled locally', () => {
          expect([...FIELD_RULE_NOWHERE_BOUND_ROOTS]).toEqual(['app']);
          // The baseline is untouched: `app` is still not declared platform-wide.
          expect(SCOPE_ROOTS).not.toContain('app');
          // …and the judged vocabulary contains all of it, plus the local set.
          expect(FIELD_RULE_JUDGED_ROOTS).toEqual([...SCOPE_ROOTS, ...FIELD_RULE_NOWHERE_BOUND_ROOTS]);
          expect(FIELD_RULE_JUDGED_ROOTS.length).toBe(SCOPE_ROOTS.length + 1);
        });

        it('gives `app` the SCOPE diagnostic — not the bare-reference prescription', () => {
          const hit = fieldIssues("app.locale == 'en'");
          // One verdict, not two: the bare-reference check no longer also fires.
          // ⛔ Do not soften this to `toBeGreaterThan(0)` — the length IS the
          // pin that catches the suppression silently missing.
          expect(hit).toHaveLength(1);
          expect(hit[0]!.severity).toBe('error');
          expect(hit[0]!.message).toContain('`visibleWhen` reads `app`');
          expect(hit[0]!.message).toContain('binds only `record`');
          // The wording the card was filed about, in both halves: the generic
          // diagnostic's identity, and the prescription that is actively false.
          expect(hit[0]!.message).not.toContain('bare reference');
          expect(hit[0]!.message).not.toContain('Write `record.app`');
        });

        it('tells `app` the truth about where it binds — nowhere, on any surface', () => {
          const hit = fieldIssues("app.locale == 'en'");
          expect(hit[0]!.message).toContain('no evaluation site binds it');
          expect(hit[0]!.message).toContain('there is no surface to move it to');
          expect(hit[0]!.message).toContain('⛔ Do NOT write `record.app`');
          // ⛔ NOT the general tier's claim, which is false for this root in
          // both of its clauses.
          expect(hit[0]!.message).not.toContain('is declared platform-wide');
          // ⛔ And NOT the pre-batch-#67 claim. The renderer was aligned to the
          // engine's declared scope and no longer binds this root, so pointing
          // an author at it is the same class of error the tier exists to stop:
          // a destination that does not bind what they wrote.
          //
          // These three name text nothing in this file produces any more, and
          // that is deliberate — unlike the `current_user` discriminator below,
          // their job is not to tell two live tiers apart but to keep a ruled-
          // away claim from being restored, so "cannot fire today" is the
          // success condition rather than a phantom check.
          expect(hit[0]!.message).not.toContain('AMBIENT root');
          expect(hit[0]!.message).not.toContain('mounted only by the renderer');
          expect(hit[0]!.message).not.toContain('IS bound');
        });

        /**
         * ⛔ THE ACCEPTANCE BAR, pinned on BOTH spellings an author can write.
         *
         * The whole point of keeping the root in the vocabulary is that no path
         * ends at the record-qualified rewrite. `app` alone and `app.theme`
         * take different routes through `collectCelRootIdentifiers` (a bare
         * identifier vs a member access) and both must land on this tier, so
         * both are asserted rather than one standing in for the other.
         *
         * The forbidden string is assembled with `+` for #5017's receiver scan,
         * exactly as the rule assembles it: written whole, it reads as a member
         * access off a `record` receiver.
         */
        it.each([
          ['bare', 'app'],
          ['bare, compared', "app == 'x'"],
          ['dotted', "app.theme == 'dark'"],
          ['dotted, another member', "app.locale == 'en'"],
        ])('never prescribes the record rewrite for a %s `app` predicate', (_shape, predicate) => {
          const hit = fieldIssues(predicate);
          expect(hit).toHaveLength(1);
          expect(hit[0]!.severity).toBe('error');
          expect(hit[0]!.message).not.toContain('Write `' + 'record.app`');
          expect(hit[0]!.message).not.toContain('bare reference');
          // …and it is the good tier that fired, not silence.
          expect(hit[0]!.message).toContain('no evaluation site binds it');
        });

        /**
         * Why `record.app` had to be refused IN the message rather than merely
         * left out: it is exactly what the pre-#13935 diagnostic told this
         * author to write, and it does not work.
         */
        it('pins that the OLD prescription was false — `record.app` earns `unknown field`', () => {
          const hit = fieldIssues('record.app == 1');
          expect(hit).toHaveLength(1);
          expect(hit[0]!.message).toContain('unknown field `app`');
        });

        /**
         * The discriminator. `current_user` is the positive control that passed
         * before #13935 and must keep passing UNCHANGED — same tier, same
         * prescription. A repair that gave every rejected root the nowhere-bound
         * wording would satisfy the `app` assertions above and be wrong.
         *
         * ⚠️ The negative assertion tracks the CURRENT tier marker, not the one
         * the tier used to carry: asserting the absence of a string this file no
         * longer produces anywhere is a phantom check that passes forever.
         */
        it('leaves the `current_user` control on the USER tier, not the nowhere-bound one', () => {
          const hit = fieldIssues("current_user.id == 'U1'");
          expect(hit).toHaveLength(1);
          expect(hit[0]!.message).toContain('`visibleWhen` reads `current_user`');
          expect(hit[0]!.message).toContain('move the predicate to the option\'s own');
          expect(hit[0]!.message).not.toContain('no evaluation site binds it');
        });

        /**
         * Tie-break no-regression. `SCOPE_ROOTS` is spliced in FIRST, so a
         * predicate reading both a baseline root and a nowhere-bound one reports
         * the baseline root — the same root, and the same message, it reported
         * before #13935 widened the vocabulary.
         *
         * The LENGTH is the second half of this pin and it is the half that
         * moved: before #13935 this predicate earned two issues — the `ctx`
         * verdict plus a bare reference to `app` prescribing `record.app`, the
         * exact false advice #13935 removes. The rule emits one verdict per
         * slot, so `app` waits its turn rather than being told something untrue.
         */
        it('keeps the pre-#13935 tie-break — a baseline root still wins over a nowhere-bound one', () => {
          const hit = fieldIssues("ctx.locale == 'en' && app.locale == 'en'");
          expect(hit).toHaveLength(1);
          expect(hit[0]!.message).toContain('`visibleWhen` reads `ctx`');
          expect(hit[0]!.message).not.toContain('Write `record.app`');
        });

        /**
         * …and the second root is not LOST, only deferred: fixing `ctx` earns
         * `app` its own correct verdict on the next run. Without this the pin
         * above would be satisfied by a repair that simply dropped the root.
         */
        it('reports the nowhere-bound root on the next pass, once the baseline root is fixed', () => {
          const hit = fieldIssues("record.amount > 0 && app.locale == 'en'");
          expect(hit).toHaveLength(1);
          expect(hit[0]!.message).toContain('`visibleWhen` reads `app`');
        });

        /**
         * Root-vs-MEMBER, at judged-vocabulary width: `record.app_id` is an
         * ordinary field name that merely starts like the judged root.
         */
        it('does NOT trip on a `record` member merely spelled like a judged root', () => {
          const issues = validateStackExpressions({
            objects: [{
              name: 'showcase_deal',
              fields: {
                app_id: { type: 'text' },
                gate: { type: 'text', visibleWhen: "record.app_id != ''" },
              },
            }],
          }).filter((i) => i.where.includes("field 'gate' visibleWhen"));
          expect(issues).toHaveLength(0);
        });

        /**
         * BLAST RADIUS. The suppression is gated on a field-rule verdict, so it
         * reaches the field level and nothing else. A per-OPTION `visibleWhen`
         * is deliberately NOT passed through this rule (options resolve against
         * the host's predicate scope — see the #6290 note in the field walk),
         * so `app` there still meets the bare-reference check exactly as it did
         * before this card. Pinned because "suppress the bare-reference verdict"
         * is the half of this repair that could quietly go wide.
         */
        it('does not reach the per-OPTION surface — `app` there keeps the bare-reference verdict', () => {
          const hit = validateStackExpressions({
            objects: [{
              name: 'showcase_deal',
              fields: {
                gate: {
                  type: 'select',
                  options: [{ value: 'a', visibleWhen: "app.locale == 'en'" }],
                },
              },
            }],
          }).filter((i) => i.where.includes('option'));
          expect(hit).toHaveLength(1);
          expect(hit[0]!.message).toContain('bare reference `app`');
        });

        /**
         * …and a bare FIELD reference on a field-rule slot is untouched: no
         * judged root is read, so no verdict fires and nothing is suppressed.
         * Guards the gate itself — a suppression keyed on the wrong condition
         * would swallow this and leave the author with silence.
         */
        it('leaves a plain bare field reference on a field-rule slot alone', () => {
          const hit = fieldIssues("nope == 1");
          expect(hit).toHaveLength(1);
          expect(hit[0]!.message).toContain('bare reference `nope`');
        });
      });

      /**
       * The partition, both halves. The rule judges `SCOPE_ROOTS` membership,
       * NOT strict-env declaredness — and that is a measured distinction, not a
       * style choice: the strict env also declares CEL's TYPE names, so
       * `type(record.x) == string` reports `string` as a root that resolves.
       * A declaredness oracle would reject that legitimate predicate.
       */
      it('leaves a BARE field reference to the bare-reference check — one issue, not two', () => {
        const hit = validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: { status: { type: 'text' }, gate: { type: 'text', visibleWhen: "status == 'x'" } },
          }],
        }).filter((i) => i.where.includes("field 'gate' visibleWhen"));
        expect(hit).toHaveLength(1);
        expect(hit[0]!.message).toMatch(/bare reference `status`/);
        // …and NOT the allowlist rule's wording, which prescribes the wrong fix
        // for a bare field.
        expect(hit[0]!.message).not.toContain('binds only `record`');
      });

      it('does NOT reject a CEL TYPE name used as a value — `type(record.x) == string`', () => {
        // `collectCelRootIdentifiers` reports `string` as a top-level id and the
        // strict env declares it, so a declaredness-based rule WOULD reject this
        // legal predicate. SCOPE_ROOTS membership is what separates the two.
        expect(fieldIssues('type(record.amount) == string')).toHaveLength(0);
      });

      it('does NOT reject a comprehension-macro variable', () => {
        expect(fieldIssues("record.tags.all(t, t != '')")).toHaveLength(0);
      });

      /**
       * Root-vs-MEMBER discrimination, re-pinned at allowlist width. #6585
       * pinned `record.user_id` / `record.ctx_key`; the allowlist rejects ~20
       * more names, so the number of ordinary field names that LOOK like a
       * rejected root grows with it. Confusing the two would reject the most
       * ordinary predicates an author writes.
       */
      it('does NOT trip on `record` MEMBERS merely spelled like residual roots', () => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: {
              data_source: { type: 'text' },
              os_version: { type: 'text' },
              vars_count: { type: 'number' },
              trigger_key: { type: 'text' },
              gate: {
                type: 'text',
                visibleWhen:
                  "record.data_source != '' && record.os_version != '' && " +
                  "record.vars_count > 0 && record.trigger_key == 'x'",
              },
            },
          }],
        });
        expect(issues).toHaveLength(0);
      });

      it('reports ONE root per slot, preferring the canonical user spelling', () => {
        // Two rejected roots in one predicate. The tie-break is documented
        // (user roots first, canonical first) so the message is stable rather
        // than dependent on AST walk order.
        const hit = fieldIssues("data.type == 'select' && 'admin' in current_user.positions");
        expect(hit).toHaveLength(1);
        expect(hit[0]!.message).toContain('reads `current_user`');
      });
    });

    /**
     * ── The prescription tiers by ROOT (#6713 axis 2) ────────────────────────
     *
     * The pre-#6713 prescriptions are user-oriented because the pre-#6713
     * denylist held only user roots. Answering `data.type == 'select'` with
     * "move it to the option's `visibleWhen`" answers a question nobody asked.
     */
    describe('prescription tiers by root (#6713)', () => {
      const messageFor = (predicate: string, slot = 'visibleWhen') =>
        validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: { amount: { type: 'number' }, gate: { type: 'text', [slot]: predicate } },
          }],
        }).filter((i) => i.where === `object 'showcase_deal' · field 'gate' ${slot}`)[0]!.message;

      it.each(['current_user', 'user', 'ctx', 'os'])(
        'user root `%s` keeps the two USER prescriptions plus the `record` rewrite',
        (root) => {
          const m = messageFor(`'admin' in ${root}.positions`);
          expect(m).toMatch(/option's own `visibleWhen`/);
          expect(m).toMatch(/readable: false/);
          expect(m).toMatch(/rewrite the predicate against `record`/);
        },
      );

      it('`data` gets the metadata-form explanation — and NOT the user prescriptions', () => {
        const m = messageFor("data.type == 'select'");
        expect(m).toMatch(/METADATA form/);
        expect(m).toMatch(/`record\.<field>`/);
        // The half this tier exists for: the user-oriented advice is absent,
        // because it answers a question this author did not ask.
        expect(m).not.toMatch(/option's own `visibleWhen`/);
        expect(m).not.toMatch(/readable: false/);
      });

      it.each(['vars', 'trigger', 'context', 'input'])(
        'general root `%s` gets the rewrite prescription, not the user one',
        (root) => {
          const m = messageFor(`${root}.step_one == 'done'`);
          expect(m).toMatch(/bound at OTHER evaluation sites/);
          expect(m).toMatch(/Rewrite the predicate against `record`/);
          expect(m).not.toMatch(/readable: false/);
          expect(m).not.toMatch(/METADATA form/);
        },
      );
    });

    /**
     * ── The causal sentence tiers by SLOT (#6716) ────────────────────────────
     *
     * One sentence used to serve all three slots: "the predicate faults and
     * falls back to VISIBLE, leaving the field the test was meant to hide
     * showing for everyone". It is precise for exactly one of them. All three
     * cells re-measured for this change, at BOTH ends of each slot:
     *
     *   visibleWhen  client `fallback: true` ⇒ VISIBLE; server never evaluates
     *                a FIELD-level `visibleWhen` at all (`hasFieldRules` gates
     *                on `requiredWhen || readonlyWhen || option visibility`).
     *                ⇒ the old sentence was RIGHT here — and RE-MEASURED since,
     *                because the renderer half moved. `plugin-form`'s
     *                `sectionFields.ts` copies an object field's ADR-0036 rules
     *                onto the runtime form field and the SDUI renderer resolves
     *                them with `predicateScope` BOUND (objectui#6010), so under
     *                a scope-publishing host the predicate does not fault at
     *                all: it resolves, the control is hidden in that one form,
     *                and the server still returns the value to every other
     *                reader — a silent enforcement gap. The fault-open leg
     *                survives wherever no host publishes a scope (`/f/:slug`,
     *                every non-form reader), which is why BOTH halves are
     *                pinned below rather than one replacing the other. The
     *                verdict is untouched: `FIELD_RULE_BOUND_ROOTS` still
     *                rejects the root, and more justifiably than before.
     *   readonlyWhen server `isReadonlyWhenLocked` ⇒ LOCKED (#4889's carve-out,
     *                whose trigger IS the unbound-root case) and
     *                `stripReadonlyWhenFields` deletes the value from the
     *                payload; client `fallback: false` ⇒ editable. The two ends
     *                fault in OPPOSITE directions and the "server enforces,
     *                client is courtesy" rule (ADR-0124 D1) gives it to the
     *                server. ⇒ the old sentence was BACKWARDS here.
     *   requiredWhen server logs the unbound root and `continue`s (#4977 did not
     *                copy the carve-out); client `fallback: false`. Both ends
     *                fail open and neither is about visibility. ⇒ the old
     *                sentence named the wrong PROPERTY here.
     *
     * Honest note on the reverse direction: reverting the per-slot map cannot
     * turn the `visibleWhen` assertions red, because the shared sentence WAS the
     * `visibleWhen` one. The load-bearing pins are therefore the two negative
     * assertions on `readonlyWhen` / `requiredWhen` — those are what a revert
     * fails.
     */
    describe('per-slot causal sentence (#6716)', () => {
      const messageFor = (slot: string) =>
        validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: { gate: { type: 'text', [slot]: "'admin' in current_user.positions" } },
          }],
        }).filter((i) => i.where === `object 'showcase_deal' · field 'gate' ${slot}`)[0]!.message;

      it('`visibleWhen` — fail-OPEN to visible where no host publishes a scope', () => {
        const m = messageFor('visibleWhen');
        expect(m).toMatch(/falls back to VISIBLE/);
        expect(m).toMatch(/showing for everyone/);
      });

      /**
       * The half the re-measurement ADDED, pinned on its own so a revert of the
       * new clause cannot hide behind the surviving fault-open sentence — which
       * is exactly the blind spot the block comment above owns up to for the
       * original per-slot split.
       */
      it('`visibleWhen` — names the SILENT enforcement gap, the outcome under a bound scope', () => {
        const m = messageFor('visibleWhen');
        // it RESOLVES rather than faulting, and the mechanism is named
        expect(m).toMatch(/RESOLVES/);
        // Spelled without the `.ts` extension on purpose — see the note at the
        // cell: a `<name>.ts` inside a message string registers `<name>` as a
        // read receiver in #5017's scan, and it went red on the first run.
        expect(m).toMatch(/`sectionFields` copies this object rule/);
        expect(m).not.toMatch(/sectionFields\.ts/);
        expect(m).toMatch(/the `current_user` binding ADR-0089 D1 gives every runtime record surface/);
        // …and the consequence is stated as the gap, not as a fail-open
        expect(m).toMatch(/SILENT enforcement gap/);
        expect(m).toMatch(/every other reader still returns it/);
        expect(m).toMatch(/WORSE of the two/);
      });

      it('the verdict is unchanged — the field level still binds only record/previous/parent', () => {
        // ⛔ The re-measured causal clause is not a relaxation. Pinned here
        // beside the new wording so the two can never drift apart silently.
        expect([...FIELD_RULE_BOUND_ROOTS]).toEqual(['record', 'previous', 'parent']);
        expect(messageFor('visibleWhen')).toMatch(
          /a field-level conditional rule binds only `record`/,
        );
      });

      it('`readonlyWhen` — says LOCKED, and never says the field stays visible', () => {
        const m = messageFor('readonlyWhen');
        expect(m).toMatch(/LOCKED/);
        expect(m).toMatch(/will not waive a declared lock it could not evaluate/);
        // The defect this card was filed for. The server treats the field as
        // locked and drops the write; telling the author it is "showing for
        // everyone" inverts both the urgency and the troubleshooting direction.
        expect(m).not.toMatch(/falls back to VISIBLE/);
        expect(m).not.toMatch(/showing for everyone/);
      });

      it('`readonlyWhen` — names the client/server disagreement, not just the server verdict', () => {
        // Server enforces, client is courtesy (ADR-0124 D1): the form renders
        // the field editable
        // (`fallback: false`)
        // while the server locks it. An author who only reads "LOCKED" cannot
        // reconcile that with the editable input in front of them.
        const m = messageFor('readonlyWhen');
        expect(m).toMatch(/OPPOSITE directions/);
        expect(m).toMatch(/editable/);
      });

      it('`requiredWhen` — says the server refuses the write, not anything about visibility', () => {
        const m = messageFor('requiredWhen');
        expect(m).toMatch(/server REFUSES a write/);
        expect(m).not.toMatch(/never enforced/);
        expect(m).not.toMatch(/saves with the field empty/);
        expect(m).not.toMatch(/VISIBLE/);
        expect(m).not.toMatch(/showing for everyone/);
      });

      it('no two slots share a causal sentence', () => {
        const clause = (slot: string) => messageFor(slot).split(' is unbound here, so ')[1]!;
        const clauses = ['visibleWhen', 'readonlyWhen', 'requiredWhen'].map(clause);
        expect(new Set(clauses).size).toBe(3);
      });

      /**
       * The per-slot axis is orthogonal to the per-root axis: a `data` typo on
       * `readonlyWhen` needs the metadata-form prescription AND the locked-field
       * consequence. A message-per-combination design would have dropped one.
       */
      it('the two axes compose — `data` on `readonlyWhen` carries both halves', () => {
        const m = validateStackExpressions({
          objects: [{
            name: 'showcase_deal',
            fields: { gate: { type: 'text', readonlyWhen: "data.type == 'select'" } },
          }],
        }).filter((i) => i.where.includes("field 'gate' readonlyWhen"))[0]!.message;
        expect(m).toMatch(/LOCKED/);            // slot axis
        expect(m).toMatch(/METADATA form/);      // root axis
      });
    });

    /**
     * ── The option-level traversal itself (#6290 half 3) ────────────────────
     *
     * Accepting `current_user` at the option level cannot be the only evidence
     * the walk runs — an absent walk accepts everything. These are the findings
     * the walk PRODUCES; delete the loop and every one of them disappears.
     */
    describe('per-option `visibleWhen` is walked at all (#6290)', () => {
      const optionIssues = (visibleWhen: unknown) => validateStackExpressions({
        objects: [{
          name: 'shop_item',
          fields: {
            country: { type: 'text' },
            tier: {
              type: 'select',
              options: [{ label: 'Restricted', value: 'restricted', visibleWhen }],
            },
          },
        }],
      });

      it('flags a BARE field reference in an option predicate', () => {
        const issues = optionIssues("country == 'cn'");
        expect(issues).toHaveLength(1);
        expect(issues[0]!.where).toBe("object 'shop_item' · field 'tier' option 'restricted' visibleWhen");
        expect(issues[0]!.message).toMatch(/bare reference `country`/);
      });

      it('flags a reference to a field the object does not declare', () => {
        const issues = optionIssues("record.no_such_field == 'cn'");
        expect(issues).toHaveLength(1);
        expect(issues[0]!.message).toMatch(/no_such_field/);
      });

      it('flags a syntactically broken option predicate', () => {
        const issues = optionIssues("record.country == 'cn'  &&&");
        expect(issues).toHaveLength(1);
        expect(issues[0]!.severity).toBe('error');
      });

      it('flags a template-dialect option predicate (wrong dialect for a bare-CEL slot)', () => {
        const issues = optionIssues('{{ record.country }}');
        expect(issues).toHaveLength(1);
      });

      /**
       * The finding is located by the option's `value`, not by its index, so an
       * author with eight options is told WHICH one to edit. The index fallback
       * exists for a valueless option (which the schema rejects, but the rule
       * runs on pre-parse stacks too and must not report `option 'undefined'`).
       */
      it('locates each finding by the offending option, one finding per option', () => {
        const issues = validateStackExpressions({
          objects: [{
            name: 'shop_item',
            fields: {
              tier: {
                type: 'select',
                options: [
                  { label: 'Ok', value: 'ok', visibleWhen: "record.kind == 'a'" },
                  { label: 'Bad', value: 'bad', visibleWhen: "kind == 'a'" },
                  { label: 'Worse', value: 'worse', visibleWhen: "other == 'b'" },
                ],
              },
              kind: { type: 'text' },
            },
          }],
        });
        expect(issues.map((i) => i.where.replace(/.*· field 'tier' /, ''))).toEqual([
          "option 'bad' visibleWhen",
          "option 'worse' visibleWhen",
        ]);
      });

      it('is silent on options that carry no predicate at all', () => {
        expect(validateStackExpressions({
          objects: [{
            name: 'shop_item',
            fields: {
              tier: { type: 'select', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b', default: true }] },
            },
          }],
        })).toHaveLength(0);
      });
    });

    /**
     * ── The option's root verdict (#22157) ──────────────────────────────────
     *
     * The server's option check (`evaluateOptionVisibility`) binds `record`,
     * `previous` and the acting user, and nothing else. A predicate reading any
     * other root faults on every write that picks the option, which the server
     * then refuses (ADR-0137 D2), so the build refuses it first. The measured
     * body is `parent` on a detail with exactly one `master_detail`: the object
     * shape on which the field-rule slots one level up DO bind `parent`, so it
     * is the shape an author copies from.
     */
    describe('a per-option `visibleWhen` root the option check does not bind is refused (#22157)', () => {
      const detail = (visibleWhen: unknown, readonlyWhen?: unknown) => ({
        objects: [
          { name: 'fx_header', fields: { status: { type: 'text' } } },
          {
            name: 'fx_line',
            fields: {
              hdr: { type: 'master_detail', reference: 'fx_header' },
              x: { type: 'text', ...(readonlyWhen === undefined ? {} : { readonlyWhen }) },
              parent_code: { type: 'text' },
              tier: {
                type: 'select',
                options: [{ label: 'Standard', value: 'standard' }, { label: 'Gold', value: 'gold', visibleWhen }],
              },
            },
          },
        ],
      });
      const WHERE = "object 'fx_line' · field 'tier' option 'gold' visibleWhen";
      const PARENT = "parent.status == 'closed'";
      /** What `evaluateOptionVisibility` binds, read off its call (`rule-validator.ts`). */
      const BOUND = ['record', 'previous', 'current_user', 'user', 'ctx', 'os'];

      it('⭐ refuses `parent` at error, located at the option, naming the option, the field and the root', () => {
        const issues = validateStackExpressions(detail(PARENT));
        expect(issues, JSON.stringify(issues, null, 2)).toHaveLength(1);
        expect(issues[0]).toMatchObject({ where: WHERE, severity: 'error', source: PARENT });
        expect(issues[0]!.message).toContain("option 'gold' on field 'tier' reads `parent`");
      });

      it('⭐ CONTRAST — the same `parent` read on the field\'s own `readonlyWhen` passes: that slot binds it', () => {
        expect(validateStackExpressions(detail("record.x == 'a'", PARENT))).toEqual([]);
      });

      it('⭐ CONTROL — `record`, `previous` and the acting user under every ADR-0068 spelling pass', () => {
        for (const body of [
          "record.x == 'a'",
          "previous.x == 'a'",
          "'org_admin' in current_user.positions",
          "'org_admin' in user.positions",
          "ctx.user.id != ''",
          "os.user.id != ''",
          "current_user.can('fx_line', 'edit')",
          // A `record` member merely spelled like the refused root.
          "record.parent_code == 'a'",
        ]) {
          expect(validateStackExpressions(detail(body)), body).toEqual([]);
        }
      });

      /**
       * An ALLOWLIST read against the real `SCOPE_ROOTS`, never a copy of it:
       * every platform-wide root outside what the option check binds is
       * refused, one finding each, so a root added to the baseline later is
       * covered the day it lands.
       */
      it('refuses every `SCOPE_ROOTS` member the option check does not bind, one finding each', () => {
        const unbound = (SCOPE_ROOTS as readonly string[]).filter((r) => !BOUND.includes(r));
        expect(unbound).toContain('parent');
        for (const root of unbound) {
          const issues = validateStackExpressions(detail(`${root}.k == 'a'`));
          expect(issues, root).toHaveLength(1);
          expect(issues[0]!.where, root).toBe(WHERE);
          expect(issues[0]!.message, root).toContain(`reads \`${root}\``);
        }
      });

      it('gives one finding when the predicate reads two unbound roots', () => {
        expect(validateStackExpressions(detail(`${PARENT} && input.k == 1`))).toHaveLength(1);
      });
    });

    /**
     * ── The members of `ctx` / `os` the option check never fills (#22274) ───
     *
     * `ctx` and `os` pass the root verdict above, but the option check fills
     * each with its `user` member only: `evaluateOptionVisibility` hands the
     * evaluator `{ record, previous, user, permissions }`, and `buildScope`
     * mounts `os.org` / `os.env` only from an `org` / `env` in that context.
     * Measured through the built `evaluateValidationRules` with an
     * authenticated caller, `os.org.id`, `os.env` and `ctx.locale` each fault
     * (`No such key`) and the write is refused (ADR-0137 D2), so the build
     * refuses them first.
     */
    describe('a per-option `visibleWhen` member of `ctx` / `os` the option check does not bind is refused (#22274)', () => {
      const detail = (visibleWhen: unknown, extra: Record<string, unknown> = {}) => ({
        objects: [
          {
            name: 'fx_line',
            fields: {
              x: { type: 'text' },
              locale: { type: 'text' },
              tier: {
                type: 'select',
                options: [{ label: 'Standard', value: 'standard' }, { label: 'Gold', value: 'gold', visibleWhen }],
              },
              ...extra,
            },
          },
        ],
      });
      const WHERE = "object 'fx_line' · field 'tier' option 'gold' visibleWhen";
      /**
       * The context the option check hands the evaluator, mirrored from its one
       * call (`evaluateOptionVisibility` in ObjectQL's `rule-validator.ts`): the
       * merged record, `previous`, the acting user as the engine builds it (with
       * the caller's organization id) and the permission map. Nothing else.
       */
      const OPTION_CHECK_CONTEXT = {
        record: { x: 'a' },
        previous: { x: 'a' },
        user: { id: 'u1', positions: ['member'], organizationId: 'org_1' },
        permissions: {},
      };

      it.each([
        ["os.org.id != ''", '`os.org`'],
        ["os.env == 'prod'", '`os.env`'],
        ["ctx.locale == 'en'", '`ctx.locale`'],
      ])('⭐ refuses %s at error, located at the option, naming the member and what is bound', (body, path) => {
        const issues = validateStackExpressions(detail(body));
        expect(issues, JSON.stringify(issues, null, 2)).toHaveLength(1);
        expect(issues[0]).toMatchObject({ where: WHERE, severity: 'error', source: body });
        expect(issues[0]!.message).toContain(`option 'gold' on field 'tier' reads ${path}`);
        expect(issues[0]!.message).toContain('the `user` member and nothing else');
      });

      it('⭐ the `os.org` refusal names the bound replacement, and that replacement passes and evaluates', () => {
        expect(validateStackExpressions(detail("os.org.id != ''"))[0]!.message).toContain('`current_user.organizationId`');
        const body = "current_user.organizationId == 'org_1'";
        expect(validateStackExpressions(detail(body))).toEqual([]);
        expect(ExpressionEngine.evaluate({ dialect: 'cel', source: body }, OPTION_CHECK_CONTEXT)).toEqual({ ok: true, value: true });
      });

      it('⭐ CONTROL — the acting user under every ADR-0068 spelling, `record`, `previous` and `can` pass', () => {
        for (const body of [
          "current_user.id != ''",
          "os.user.id != ''",
          "'org_admin' in ctx.user.positions",
          "user.id != ''",
          "record.x == 'a'",
          "previous.x == 'a'",
          "current_user.can('fx_line', 'edit')",
          // A `record` member merely spelled like a refused one.
          "record.locale == 'en'",
        ]) {
          expect(validateStackExpressions(detail(body)), body).toEqual([]);
        }
      });

      it('⭐ POSITIVE CONTROL — the same `os.org.id` on a `formula` field, which binds `os.org`, is not refused', () => {
        const atFormula = detail("record.x == 'a'", { in_org: { type: 'formula', expression: "os.org.id != ''" } });
        expect(validateStackExpressions(atFormula)).toEqual([]);
      });

      it('judges every member spelling as one read: optional, indexed and `has()`', () => {
        for (const body of ['has(os.org)', 'os.?org.orValue({}) == {}', "os['org'].id != ''", "has(ctx.locale)"]) {
          const issues = validateStackExpressions(detail(body));
          expect(issues, body).toHaveLength(1);
          expect(issues[0]!.where, body).toBe(WHERE);
        }
      });

      it('one finding per option: an unbound root before a member, then members in `SCOPE_ROOTS` order', () => {
        const withRoot = validateStackExpressions(detail("ctx.locale == 'en' && input.k == 1"));
        expect(withRoot).toHaveLength(1);
        expect(withRoot[0]!.message).toContain('reads `input`');
        const twoMembers = validateStackExpressions(detail("ctx.locale == 'en' && os.env == 'prod'"));
        expect(twoMembers).toHaveLength(1);
        expect(twoMembers[0]!.message).toContain('reads `os.env`');
      });

      /**
       * The allowlist is derived from the code, both ways. The real
       * `buildScope` and evaluator, given the option check's context: every
       * member they mount under `ctx` / `os` is accepted and evaluates, and
       * every member they mount there only when ALSO given an organization and
       * an environment is refused and faults. A member `buildScope` starts
       * mounting from the option check's context, or one the verdict accepts
       * that it no longer mounts, turns this red.
       */
      it('the accepted members are exactly the ones `buildScope` mounts for the option check', () => {
        const optionScope = buildScope(OPTION_CHECK_CONTEXT);
        const fullScope = buildScope({ ...OPTION_CHECK_CONTEXT, org: { id: 'org_1' }, env: 'prod' });
        const accepted: string[] = [];
        const refused: string[] = [];
        for (const root of ['ctx', 'os']) {
          const mounted = Object.keys(optionScope[root] as Record<string, unknown>);
          for (const member of Object.keys(fullScope[root] as Record<string, unknown>)) {
            const body = `${root}.${member} != null`;
            const issues = validateStackExpressions(detail(body));
            const evaluated = ExpressionEngine.evaluate({ dialect: 'cel', source: body }, OPTION_CHECK_CONTEXT);
            if (mounted.includes(member)) {
              expect(issues, body).toEqual([]);
              expect(evaluated.ok, body).toBe(true);
              accepted.push(body);
            } else {
              expect(issues, body).toHaveLength(1);
              expect(evaluated.ok, body).toBe(false);
              refused.push(body);
            }
          }
        }
        expect({ accepted, refused }).toEqual({
          accepted: ['ctx.user != null', 'os.user != null'],
          refused: ['os.org != null', 'os.env != null'],
        });
      });
    });

    /**
     * ── The acting user's own members (#22394) — the family's closing card ───
     *
     * The option check binds the acting user under four spellings
     * (`current_user`, `user`, `ctx.user`, `os.user`), one `EvalUser` object.
     * Its members are held to what is BOTH declared by `EvalUserSchema`
     * (`@objectstack/spec`) AND bound by the option check: ObjectQL builds the
     * acting user from the caller's id, positions and organization id, and
     * `buildScope` normalises it (deriving `isPlatformAdmin`). `roles` —
     * renamed `positions` by ADR-0090 D3 — is declared nowhere; `name` and
     * `email` are declared but never set there. Measured through the built
     * `evaluateValidationRules` with an authenticated caller before this
     * verdict existed, each faulted (`No such key`) and the value was admitted,
     * with 0 findings at the build; so the build refuses them.
     */
    describe('a per-option `visibleWhen` member of the acting user the option check does not bind is refused (#22394)', () => {
      const detail = (visibleWhen: unknown) => ({
        objects: [
          {
            name: 'fx_line',
            fields: {
              x: { type: 'text' },
              // A `record` field spelled like a refused member of the acting user.
              roles: { type: 'text' },
              tier: {
                type: 'select',
                options: [{ label: 'Standard', value: 'standard' }, { label: 'Gold', value: 'gold', visibleWhen }],
              },
            },
          },
        ],
      });
      const WHERE = "object 'fx_line' · field 'tier' option 'gold' visibleWhen";
      /**
       * The context the option check hands the evaluator, mirrored from its one
       * call (`evaluateOptionVisibility` in ObjectQL's `rule-validator.ts`): the
       * merged record, `previous`, the acting user exactly as ObjectQL's
       * `buildEvalUser` builds it (`{ id, positions, organizationId }`) and the
       * permission map. Nothing else.
       */
      const OPTION_CHECK_CONTEXT = {
        record: { x: 'a', roles: 'r' },
        previous: { x: 'a', roles: 'r' },
        user: { id: 'u1', positions: ['member'], organizationId: 'org_1' },
        permissions: {},
      };
      const cel = (source: string) => ({ dialect: 'cel' as const, source });
      /** The four spellings of the acting user (ADR-0068 D1). */
      const USER_RECEIVERS = ['current_user', 'user', 'ctx.user', 'os.user'];
      /** What the acting user carries at the option check — the members the refusal names as bound. */
      const BOUND = ['id', 'positions', 'isPlatformAdmin', 'organizationId'];

      it.each([
        ["'admin' in current_user.roles", '`current_user.roles`'],
        ["ctx.user.roles == ['a']", '`ctx.user.roles`'],
        ["'admin' in user.roles", '`user.roles`'],
        ["'admin' in os.user.roles", '`os.user.roles`'],
        ["current_user.role == 'admin'", '`current_user.role`'],
        ["current_user.email == 'a@b.c'", '`current_user.email`'],
        ["ctx.user.name != ''", '`ctx.user.name`'],
      ])('⭐ refuses %s at error, located at the option, naming the member and the members that are bound', (body, path) => {
        const issues = validateStackExpressions(detail(body));
        expect(issues, JSON.stringify(issues, null, 2)).toHaveLength(1);
        expect(issues[0]).toMatchObject({ where: WHERE, severity: 'error', source: body });
        expect(issues[0]!.message).toContain(`option 'gold' on field 'tier' reads ${path}`);
        for (const m of BOUND) expect(issues[0]!.message, m).toContain('`' + m + '`');
        // …and the server's option check really cannot evaluate it.
        expect(ExpressionEngine.evaluate(cel(body), OPTION_CHECK_CONTEXT).ok, body).toBe(false);
      });

      it('⭐ the `roles` refusal names `positions` in the spelling the author wrote, and that replacement passes and evaluates', () => {
        for (const receiver of USER_RECEIVERS) {
          const body = `'member' in ${receiver}.roles`;
          expect(validateStackExpressions(detail(body))[0]!.message, body).toContain('`' + receiver + '.positions`');
          const fixed = `'member' in ${receiver}.positions`;
          expect(validateStackExpressions(detail(fixed)), fixed).toEqual([]);
          expect(ExpressionEngine.evaluate(cel(fixed), OPTION_CHECK_CONTEXT), fixed).toEqual({ ok: true, value: true });
        }
      });

      it('⭐ CONTROL — every bound member under every spelling, a grant check, and a `record` field named like a refused member pass', () => {
        for (const receiver of USER_RECEIVERS) {
          for (const body of [
            `${receiver}.id != ''`,
            `'member' in ${receiver}.positions`,
            `${receiver}.isPlatformAdmin == false`,
            `${receiver}.organizationId == 'org_1'`,
            `${receiver}.can('fx_line', 'edit') || true`,
          ]) {
            expect(validateStackExpressions(detail(body)), body).toEqual([]);
            expect(ExpressionEngine.evaluate(cel(body), OPTION_CHECK_CONTEXT), body).toEqual({ ok: true, value: true });
          }
        }
        expect(validateStackExpressions(detail("record.roles == 'r' && previous.roles == 'r'"))).toEqual([]);
      });

      it('⭐ POSITIVE CONTROL — the same `current_user.email` read in an object action predicate, a surface the refusal does not judge, is not refused', () => {
        const stack = detail("record.x == 'a'");
        (stack.objects[0] as Record<string, unknown>).actions = [
          { name: 'mark', label: 'Mark', type: 'script', visible: "current_user.email == 'a@b.c'" },
        ];
        expect(validateStackExpressions(stack)).toEqual([]);
      });

      it('judges every member spelling as one read: optional, indexed and `has()`', () => {
        for (const body of [
          'has(current_user.roles)',
          'current_user.?roles.orValue([]) == []',
          "current_user['roles'] == []",
          "ctx.user['roles'] == []",
          "ctx['user'].roles == []",
          'has(os.user.email)',
        ]) {
          const issues = validateStackExpressions(detail(body));
          expect(issues, body).toHaveLength(1);
          expect(issues[0]!.where, body).toBe(WHERE);
        }
      });

      it('one finding per option: an unbound root, then a namespace member, then members in `SCOPE_ROOTS` and name order', () => {
        const withRoot = validateStackExpressions(detail("'a' in current_user.roles && input.k == 1"));
        expect(withRoot).toHaveLength(1);
        expect(withRoot[0]!.message).toContain('reads `input`');
        const namespaceFirst = validateStackExpressions(detail("ctx.locale == 'en' && ctx.user.roles == []"));
        expect(namespaceFirst).toHaveLength(1);
        expect(namespaceFirst[0]!.message).toContain('reads `ctx.locale`');
        // `os` precedes `current_user` in `SCOPE_ROOTS`.
        const byRoot = validateStackExpressions(detail("'a' in current_user.roles && os.user.email == ''"));
        expect(byRoot).toHaveLength(1);
        expect(byRoot[0]!.message).toContain('reads `os.user.email`');
        const byName = validateStackExpressions(detail("current_user.roles == [] && current_user.email == ''"));
        expect(byName).toHaveLength(1);
        expect(byName[0]!.message).toContain('reads `current_user.email`');
      });

      /**
       * ⭐ THE ENUMERATION PIN — this card closes the #22157 → #22274 family.
       *
       * Every receiver the option check binds, read off the REAL `buildScope`
       * given the option check's context, with the source its members are
       * judged against:
       *
       *   receiver                          member source
       *   record, previous                  the object's declared fields (`unknown field`)
       *   ctx, os                           `buildScope`: the `user` member only (#22274)
       *   current_user, user,               `EvalUserSchema`, as far as the option
       *   ctx.user, os.user                 check binds it (#22394)
       *
       * `permissions` mounts no receiver: it answers `can()` through the
       * environment. Red when `buildScope` mounts a receiver for the option
       * check that has no row here; when any receiver's undeclared member
       * passes the build or evaluates; when the acting user carries a member
       * `EvalUserSchema` does not declare; or when a declared member's verdict
       * disagrees with whether the option check binds it.
       */
      it('every receiver the option check binds judges its members against a declared source', () => {
        const SOURCES: Record<string, 'object fields' | 'buildScope namespace' | 'EvalUserSchema'> = {
          record: 'object fields',
          previous: 'object fields',
          ctx: 'buildScope namespace',
          os: 'buildScope namespace',
          current_user: 'EvalUserSchema',
          user: 'EvalUserSchema',
          'ctx.user': 'EvalUserSchema',
          'os.user': 'EvalUserSchema',
        };
        const optionScope = buildScope(OPTION_CHECK_CONTEXT);
        const receivers = new Map<string, Record<string, unknown>>();
        const walk = (prefix: string, value: Record<string, unknown>): void => {
          for (const [key, child] of Object.entries(value)) {
            if (child === null || typeof child !== 'object' || Array.isArray(child)) continue;
            const path = prefix ? `${prefix}.${key}` : key;
            receivers.set(path, child as Record<string, unknown>);
            walk(path, child as Record<string, unknown>);
          }
        };
        walk('', optionScope);
        expect([...receivers.keys()].sort()).toEqual(Object.keys(SOURCES).sort());

        const declaredUser = Object.keys(EvalUserSchema.shape);
        const accepted: string[] = [];
        for (const [path, value] of receivers) {
          const probe = `${path}.zz_undeclared != null`;
          expect(validateStackExpressions(detail(probe)), probe).toHaveLength(1);
          expect(ExpressionEngine.evaluate(cel(probe), OPTION_CHECK_CONTEXT).ok, probe).toBe(false);
          const mounted = Object.keys(value);
          if (SOURCES[path] !== 'EvalUserSchema') {
            for (const m of mounted) expect(validateStackExpressions(detail(`${path}.${m} != null`)), `${path}.${m}`).toEqual([]);
            continue;
          }
          // No member is mounted on the acting user without a declaration.
          expect(mounted.filter((m) => !declaredUser.includes(m)), path).toEqual([]);
          for (const m of declaredUser) {
            const body = `${path}.${m} != null`;
            const issues = validateStackExpressions(detail(body));
            const evaluated = ExpressionEngine.evaluate(cel(body), OPTION_CHECK_CONTEXT);
            if (mounted.includes(m)) {
              expect(issues, body).toEqual([]);
              expect(evaluated.ok, body).toBe(true);
              accepted.push(body);
            } else {
              expect(issues, body).toHaveLength(1);
              expect(evaluated.ok, body).toBe(false);
            }
          }
        }
        // The readings, pinned: what the acting user is declared to carry, and
        // what it carries at the option check.
        expect(declaredUser).toEqual(['id', 'name', 'email', 'positions', 'isPlatformAdmin', 'organizationId']);
        expect(accepted.filter((b) => b.startsWith('current_user.'))).toEqual(BOUND.map((m) => `current_user.${m} != null`));
      });
    });

    it('flags a bare-field sharing-rule condition', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_account', fields: { region: { type: 'text' } } }],
        sharingRules: [{ name: 'sales_region', object: 'crm_account', condition: 'region == "EMEA"' }],
      });
      expect(issues.some(i => i.where.includes("sharingRule 'sales_region'") && /bare reference `region`/.test(i.message))).toBe(true);
    });

    it('flags a bare-field hook condition', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_lead', fields: { status: { type: 'select' } } }],
        hooks: [{ name: 'on_close', object: 'crm_lead', condition: 'status == "closed"' }],
      });
      expect(issues.some(i => i.where.includes("hook 'on_close'") && /bare reference `status`/.test(i.message))).toBe(true);
    });

    // Issue #3583 — an array-valued `object` previously dropped to `undefined`,
    // so a multi-target hook got NO field-awareness at all: a condition
    // filtering on a field that exists on neither target passed clean.
    it('flags an unknown field in a multi-target hook condition', () => {
      const issues = validateStackExpressions({
        objects: [
          { name: 'crm_lead', fields: { status: { type: 'select' } } },
          { name: 'crm_account', fields: { status: { type: 'select' } } },
        ],
        hooks: [
          { name: 'on_campaign', object: ['crm_lead', 'crm_account'], condition: 'record.campaign == "spring"' },
        ],
      });
      const hookIssues = issues.filter(i => i.where.includes("hook 'on_campaign'"));
      expect(hookIssues.length).toBeGreaterThan(0);
      expect(hookIssues.some(i => /campaign/.test(i.message))).toBe(true);
      // Both targets are named, so the author knows where it breaks.
      expect(hookIssues.some(i => i.where.includes('crm_lead'))).toBe(true);
      expect(hookIssues.some(i => i.where.includes('crm_account'))).toBe(true);
    });

    it('accepts a multi-target hook condition on a field both targets share', () => {
      const issues = validateStackExpressions({
        objects: [
          { name: 'crm_lead', fields: { status: { type: 'select' } } },
          { name: 'crm_account', fields: { status: { type: 'select' } } },
        ],
        hooks: [
          { name: 'ok', object: ['crm_lead', 'crm_account'], condition: 'record.status == "closed"' },
        ],
      });
      expect(issues.filter(i => i.where.includes("hook 'ok'"))).toEqual([]);
    });

    it('does not repeat one object-independent error per hook target', () => {
      const issues = validateStackExpressions({
        objects: [
          { name: 'crm_lead', fields: { status: { type: 'select' } } },
          { name: 'crm_account', fields: { status: { type: 'select' } } },
        ],
        hooks: [
          { name: 'broken', object: ['crm_lead', 'crm_account'], condition: '{record.status} == "x"' },
        ],
      });
      const messages = issues.filter(i => i.where.includes("hook 'broken'")).map(i => i.message);
      expect(messages.length).toBe(new Set(messages).size);
    });

    it('still checks a wildcard hook target for syntax', () => {
      const issues = validateStackExpressions({
        objects: [{ name: 'crm_lead', fields: { status: { type: 'select' } } }],
        hooks: [{ name: 'star', object: '*', condition: '{record.status} == "x"' }],
      });
      expect(issues.some(i => i.where.includes("hook 'star'"))).toBe(true);
    });

    it('flags a bare-field nested `when` on a conditional validation rule', () => {
      const issues = validateStackExpressions({
        objects: [{
          name: 'crm_account',
          fields: { tier: { type: 'select' } },
          validations: [{ name: 'cond', type: 'conditional', when: 'tier == "gold"', then: { type: 'required' } }],
        }],
      });
      expect(issues.some(i => i.where.includes('when') && /bare reference `tier`/.test(i.message))).toBe(true);
    });
  });

  // The ADR-0062 D7 `field.columnName`-on-external-objects lint was removed with
  // `field.columnName` itself (#2377): external column mapping is `external.columnMap`.

  /**
   * Descriptor-declared expression slots (#4027). Before this, the flow walk
   * hardcoded `config.condition` and assumed every other node string was a
   * template, so `screen.fields[].visibleWhen` — declared bare CEL since #3304 —
   * was validated by nobody and #3528 shipped the wrong dialect through
   * `objectstack validate` in silence.
   */
  describe('descriptor-declared expression slots (#4027)', () => {
    const screenFlow = (fields: unknown[]) => ({
      objects,
      flows: [{
        name: 'lead_conversion',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'crm_lead' } },
          { id: 'screen_1', type: 'screen', config: { fields } },
        ],
        edges: [],
      }],
    });

    it('flags a `{var}` template dialect in a screen field visibleWhen', () => {
      // The exact predicate HotCRM shipped (#3528).
      const issues = validateStackExpressions(screenFlow([
        { name: 'createOpportunity', type: 'boolean', required: true },
        { name: 'opportunityName', type: 'text', required: true, visibleWhen: '{createOpportunity} == true' },
      ]));
      const found = issues.filter(i => i.where.includes('visibleWhen'));
      expect(found).toHaveLength(1);
      expect(found[0].severity).toBe('error');
      expect(found[0].where).toContain("flow 'lead_conversion'");
      expect(found[0].where).toContain("node 'screen_1'");
      // Indexed into the repeater, so the author knows WHICH field.
      expect(found[0].where).toContain('config.fields[1].visibleWhen');
      expect(found[0].source).toBe('{createOpportunity} == true');
    });

    it('passes the corrected bare-CEL predicate', () => {
      const issues = validateStackExpressions(screenFlow([
        { name: 'createOpportunity', type: 'boolean', required: true, defaultValue: false },
        { name: 'opportunityName', type: 'text', required: true, visibleWhen: 'createOpportunity == true' },
      ]));
      expect(issues.filter(i => i.where.includes('visibleWhen'))).toHaveLength(0);
    });

    it('does not report the screen field names as unknown object fields', () => {
      // A screen's `visibleWhen` binds the screen's OWN collected values, not the
      // trigger record's fields — so no schema hint is passed. Were one passed,
      // `createOpportunity` would be flagged as an unknown `crm_lead` field and
      // every correct predicate would carry a spurious finding.
      const issues = validateStackExpressions(screenFlow([
        { name: 'createOpportunity', type: 'boolean' },
        { name: 'opportunityName', visibleWhen: 'createOpportunity == true' },
      ]));
      expect(issues).toHaveLength(0);
    });

    /**
     * #4439 — `decision.conditions[].expression` reaches the ledger through the
     * SCHEMALESS channel (`decision` publishes no descriptor `configSchema`, so
     * the marker rides `.meta({ xExpression })` on the Zod contract). Until then
     * the ratchet could only see descriptor-declared slots, so this predicate —
     * documented bare CEL, evaluated as bare CEL since #4414 — was checked by
     * nobody and a `{…}` spelling passed `objectstack validate`.
     */
    const decisionFlow = (expression: string) => ({
      objects,
      flows: [{
        name: 'convert_lead',
        // [#22565] The variable the branch reads, declared — app-crm binds it
        // with a node; a flow that binds nothing named `lead_record` faults
        // `Unknown variable: lead_record` on the branch, and is refused for it.
        variables: [{ name: 'lead_record', type: 'object' }],
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'crm_lead' } },
          { id: 'check', type: 'decision', config: { conditions: [{ label: 'Yes', expression }] } },
        ],
        edges: [],
      }],
    });

    it('flags a `{var}` template dialect in a decision branch expression (#4439)', () => {
      // The exact predicate app-crm shipped (#4414).
      const issues = validateStackExpressions(decisionFlow("{lead_record.status} == 'converted'"));
      const found = issues.filter(i => i.where.includes('conditions[0].expression'));
      expect(found).toHaveLength(1);
      expect(found[0].severity).toBe('error');
      expect(found[0].where).toContain("flow 'convert_lead'");
      expect(found[0].where).toContain("node 'check'");
      expect(found[0].where).toContain('decision branch expression');
      expect(found[0].source).toBe("{lead_record.status} == 'converted'");
    });

    it('passes the corrected bare-CEL decision predicate (#4439)', () => {
      const issues = validateStackExpressions(decisionFlow("lead_record.status == 'converted'"));
      expect(issues.filter(i => i.where.includes('conditions'))).toHaveLength(0);
    });

    /**
     * [#15572] The same slot, authored as a CEL **envelope** rather than as the
     * bare CEL text it is declared to hold (`DecisionConditionSchema.expression`
     * is `z.string()`). Before this, `objectstack validate` reported nothing:
     * the ledger's `predicate` arm emitted strings only, skipping the envelope
     * as "a type violation for the schema pass to report" — and `decision`
     * publishes no descriptor `configSchema`, so no schema pass ever ran.
     *
     * ⚠️ Read the RED CONTROL below before trusting any zero here. The reading
     * this card was filed on used a second envelope as its control — a control
     * that could itself have been the answer, which makes it no control at all
     * — so this test drives a form that DOES report (the brace-trap string, on
     * this very slot, through this very call) in the same run as the forms
     * under test. Without it, a harness that reached the slot and a harness
     * that reached nothing would read identically.
     */
    describe('a predicate slot authored as an expression envelope (#15572)', () => {
      const atSlot = (expression: unknown) =>
        validateStackExpressions(decisionFlow(expression as string))
          .filter(i => i.where.includes('conditions[0].expression'));

      it('RED CONTROL — the brace-trap string on this slot still reports', () => {
        // Not an envelope, so it cannot be "the answer" to what is being
        // measured; it proves only that this call reaches this slot and can
        // emit. If this ever goes to zero, every zero below is void.
        const control = atSlot("{lead_record.status} == 'converted'");
        expect(control).toHaveLength(1);
        expect(control[0].severity).toBe('error');
        expect(control[0].message).toContain('template brace');
      });

      it('reports a `{ dialect, source }` envelope, whatever the source says', () => {
        for (const envelope of [
          { dialect: 'cel', source: '   ' },            // the silent-`false` shape
          { dialect: 'cel', source: 'rows.map(r,' },    // the throwing shape
          { dialect: 'cel', ast: { kind: 'const' } },   // no `source` at all
        ]) {
          const found = atSlot(envelope);
          expect(found).toHaveLength(1);
          expect(found[0].severity).toBe('error');
          expect(found[0].message.startsWith(PREDICATE_SLOT_STRING_REFUSAL)).toBe(true);
          expect(found[0].where).toContain('decision branch expression');
        }
      });

      it('attributes the finding to the envelope’s own source when it has one', () => {
        expect(atSlot({ dialect: 'cel', source: 'rows.map(r,' })[0].source).toBe('rows.map(r,');
        expect(atSlot({ dialect: 'cel', ast: { kind: 'const' } })[0].source).toBe('');
      });

      it('reports every other non-string on the same rule, naming what it found', () => {
        expect(atSlot(42)[0].message).toContain('Found a number');
        expect(atSlot(['a > 1'])[0].message).toContain('Found an array');
      });

      it('leaves non-blank string predicates alone — and refuses the whitespace-only one (#17493)', () => {
        // RE-JUDGED IN PLACE (#17493, ruling A 5651023407), not deleted. This
        // pinned `atSlot('   ')` at ZERO findings: "The card states this
        // boundary explicitly so nobody 'fixes' it: a whitespace-only STRING
        // is 'not authored' on both sides and stays so." Both sides do still
        // agree; the ruling is that the agreement is no defence when the
        // author's rule is silently dropped, so the blank is refused here — on
        // the same rule and sentence as the envelope above.
        const blank = atSlot('   ');
        expect(blank).toHaveLength(1);
        expect(blank[0].severity).toBe('error');
        expect(blank[0].message.startsWith(PREDICATE_SLOT_STRING_REFUSAL)).toBe(true);
        expect(atSlot("lead_record.status == 'converted'")).toHaveLength(0);
      });
    });

    it('leaves a correct single-brace loop collection alone', () => {
      // `loop.collection` is the single-brace `{var}` flow-interpolation dialect,
      // where braces are CORRECT. It is recorded in the ledger as `flow-template`
      // and deliberately not validated — checking it as a CEL predicate (or as an
      // ADR-0032 §3 double-brace template) would fail every valid flow.
      const issues = validateStackExpressions({
        objects,
        flows: [{
          name: 'loop_flow',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_lead' } },
            { id: 'loop_1', type: 'loop', config: { collection: { dialect: 'cel', source: 'tasks' }, iteratorVariable: 'task' } },
          ],
          edges: [],
        }],
      });
      expect(issues).toHaveLength(0);
    });

    /**
     * #4347 — the walk used to stop at a container, so a predicate written in
     * the wrong dialect inside a `loop` body passed `objectstack validate` and
     * shipped, while the identical predicate one level out was a build error.
     */
    describe('structured regions', () => {
      const flowWith = (container: Record<string, unknown>) => ({
        objects,
        flows: [{
          name: 'sweep',
          nodes: [{ id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-update' } }, container],
          edges: [],
        }],
      });
      const badRegion = () => ({
        nodes: [
          { id: 'gate', type: 'decision', config: { condition: '{record.rating} >= 4' } },
          { id: 'act', type: 'update_record', config: { objectName: 'crm_lead' } },
        ],
        edges: [{ id: 'b1', source: 'gate', target: 'act', condition: '{record.status} == "open"' }],
      });

      it('flags a brace-in-CEL predicate inside a loop body, naming the region', () => {
        const issues = validateStackExpressions(flowWith({
          id: 'loop_1', type: 'loop', config: { collection: ['a', 'b'], body: badRegion() },
        }));
        // Both the body node's `config.condition` and the body edge's condition.
        expect(issues).toHaveLength(2);
        for (const issue of issues) expect(issue.where).toContain("loop 'loop_1' body");
        expect(issues.map(i => i.source)).toEqual(['{record.rating} >= 4', '{record.status} == "open"']);
      });

      it('flags them in parallel branches and try_catch regions too', () => {
        expect(validateStackExpressions(flowWith({
          id: 'par', type: 'parallel', config: { branches: [badRegion(), badRegion()] },
        }))).toHaveLength(4);

        const tc = validateStackExpressions(flowWith({
          id: 'tc', type: 'try_catch', config: { try: badRegion(), catch: badRegion() },
        }));
        expect(tc).toHaveLength(4);
        expect(tc.filter(i => i.where.includes("try_catch 'tc' catch"))).toHaveLength(2);
      });

      it('reaches a container nested inside another region', () => {
        const issues = validateStackExpressions(flowWith({
          id: 'outer', type: 'loop',
          config: {
            collection: ['a', 'b'],
            body: {
              nodes: [{ id: 'inner', type: 'loop', config: { collection: ['x'], body: badRegion() } }],
              edges: [],
            },
          },
        }));
        expect(issues).toHaveLength(2);
        for (const issue of issues) expect(issue.where).toContain("loop 'outer' body → loop 'inner' body");
      });

      it('leaves a correct region alone', () => {
        expect(validateStackExpressions(flowWith({
          id: 'loop_1', type: 'loop',
          config: {
            collection: ['a', 'b'],
            body: {
              nodes: [
                { id: 'gate', type: 'decision', config: { condition: 'record.rating >= 4' } },
                { id: 'act', type: 'update_record', config: { objectName: 'crm_lead' } },
              ],
              edges: [{ id: 'b1', source: 'gate', target: 'act', condition: 'record.status == "open"' }],
            },
          },
        }))).toHaveLength(0);
      });
    });

    it('tolerates a screen with no fields, a non-array fields, and no config', () => {
      expect(validateStackExpressions(screenFlow([]))).toHaveLength(0);
      // The expression walk tolerates the non-array `fields`; the one finding is
      // the screen contract's own refusal of that value, from the flow's one
      // config judge.
      expect(validateStackExpressions({
        objects,
        flows: [{
          name: 'f',
          nodes: [{ id: 's', type: 'screen', config: { fields: 'nope' } }, { id: 's2', type: 'screen' }],
          edges: [],
        }],
      }).map((issue) => issue.where)).toEqual(["flow 'f' · node 's' (screen) config.fields"]);
    });
  });
});

// ───────────────────────────────────────────────────────────────────────
// #4763 — `has(x)` reads as a null guard and is not one.
//
// Scope note (constraint of the issue, pinned here so it stays a decision):
// this gate walks the AUTHORED METADATA the stack carries — object validation
// rules and lifecycle-hook conditions. It never reads source files, so the
// deliberately-bad fixtures in `packages/objectql/src/validation/rule-*.test.ts`
// (which pin the runtime's fail-closed behaviour and MUST keep the bad shape)
// are structurally out of its reach.
// ───────────────────────────────────────────────────────────────────────
describe('null-guard gate (#4763)', () => {
  // Mirrors `showcase_project`: dates and money are declared but nullable;
  // `status` carries a default option and `name` is required, so neither can
  // be null and neither may ever be flagged.
  const project = {
    name: 'showcase_project',
    fields: {
      name: { type: 'text', required: true },
      status: { type: 'select', options: [{ value: 'planned', default: true }, { value: 'active' }] },
      start_date: { type: 'date' },
      end_date: { type: 'date' },
      budget: { type: 'currency' },
      spent: { type: 'currency', defaultValue: 0 },
    },
  };
  const withRule = (rule: Record<string, unknown>) =>
    validateStackExpressions({ objects: [{ ...project, validations: [rule] }] });

  it('REJECTS the `has(a) && has(b) && a < b` shape over nullable declared fields', () => {
    const issues = withRule({
      type: 'script',
      name: 'end_after_start',
      condition: 'has(record.start_date) && has(record.end_date) && record.end_date < record.start_date',
    });
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => (i.severity ?? 'error') === 'error')).toBe(true);
    const joined = issues.map((i) => i.message).join('\n');
    // names the rule …
    expect(joined).toContain("validation rule 'end_after_start'");
    // … the operand …
    expect(joined).toContain('record.end_date');
    expect(joined).toContain('record.start_date');
    // … and the fix, in the runtime's own words.
    expect(joined).toContain("Guard it with '!= null'");
    expect(joined).toContain('has(x)');
    expect(issues[0].where).toContain("object 'showcase_project'");
  });

  it('ACCEPTS the `!= null` form (the fix #4761 landed in the examples)', () => {
    expect(
      withRule({
        type: 'script',
        name: 'end_after_start',
        condition:
          'record.start_date != null && record.end_date != null && record.end_date < record.start_date',
      }),
    ).toHaveLength(0);
  });

  it('ACCEPTS a guarded arithmetic predicate (showcase `spent_within_budget`)', () => {
    expect(
      withRule({
        type: 'script',
        name: 'spent_within_budget',
        condition: 'record.budget != null && record.spent != null && record.spent > record.budget * 1.2',
      }),
    ).toHaveLength(0);
  });

  it('never flags a required field or one with a default (`spent`, `status`, `name`)', () => {
    expect(
      withRule({ type: 'script', name: 'spend_positive', condition: 'record.spent > 0' }),
    ).toHaveLength(0);
  });

  it('reaches the predicates nested in a `conditional` rule’s then/otherwise', () => {
    const issues = withRule({
      type: 'conditional',
      name: 'budget_sanity',
      when: "record.status == 'active'",
      then: { type: 'script', name: 'over_budget', condition: 'has(record.budget) && record.budget > 1' },
    });
    expect(issues.length).toBe(1);
    expect(issues[0].message).toContain('record.budget');
    expect(issues[0].where).toContain("'budget_sanity' then → 'over_budget'");
  });

  // Negative-case pin: the real `showcase_account` rule pair. Both use `has()`
  // — legitimately, to tell "key absent from the PATCH" apart from "explicit
  // null" — and both compare with EQUALITY only. They must stay legal; a rule
  // that flags them is too broad.
  it('leaves `showcase_account.churn_reason_consistency` alone (legitimate `has()`)', () => {
    const issues = validateStackExpressions({
      objects: [{
        name: 'showcase_account',
        fields: { status: { type: 'select', options: [{ value: 'churned' }] }, churn_reason: { type: 'text' } },
        validations: [{
          type: 'conditional',
          name: 'churn_reason_consistency',
          when: "record.status == 'churned'",
          then: {
            type: 'script',
            name: 'churn_reason_present',
            condition: "!has(record.churn_reason) || record.churn_reason == null || record.churn_reason == ''",
          },
          otherwise: {
            type: 'script',
            name: 'churn_reason_absent',
            condition: "has(record.churn_reason) && record.churn_reason != null && record.churn_reason != ''",
          },
        }],
      }],
    });
    expect(issues).toHaveLength(0);
  });

  describe('hook conditions — the third instance the issue named', () => {
    const hookStack = (condition: string) => ({
      objects: [project],
      hooks: [{ name: 'project_budget_alert', object: 'showcase_project', condition }],
    });

    // Regression pin. `examples/app-showcase/src/data/hooks/index.ts` carried
    // `has(record.spent) && has(record.budget) && record.spent > record.budget`
    // until #4770/#4786 corrected it. This asserts the bad shape cannot come
    // back: it is red today, and would have been red before that fix.
    it('REJECTS the pre-#4786 showcase hook shape', () => {
      const issues = validateStackExpressions(
        hookStack('has(record.spent) && has(record.budget) && record.spent > record.budget'),
      );
      expect(issues.length).toBeGreaterThan(0);
      expect(issues[0].where).toContain("hook 'project_budget_alert'");
      expect(issues.map((i) => i.message).join('\n')).toContain('record.budget');
    });

    it('ACCEPTS the corrected shape now on `main`', () => {
      expect(
        validateStackExpressions(
          hookStack('record.spent != null && record.budget != null && record.spent > record.budget'),
        ),
      ).toHaveLength(0);
    });

    it('applies per target for a multi-object hook', () => {
      const issues = validateStackExpressions({
        objects: [project, { name: 'other_obj', fields: { budget: { type: 'currency', required: true } } }],
        hooks: [{ name: 'multi', object: ['showcase_project', 'other_obj'], condition: 'record.budget > 1' }],
      });
      // Only the object that declares `budget` nullable is flagged.
      expect(issues).toHaveLength(1);
      expect(issues[0].where).toContain('showcase_project');
    });
  });

  // #4811 — the one surface the coverage review found to MEET the gate's
  // totality criterion: `evaluateValidationRules` evaluates a field's
  // `requiredWhen` against the same `materializeDeclaredFields`-merged record
  // the object's validation rules see. It WAS the quietest failure of the
  // three covered surfaces — a faulting `requiredWhen` was fail-OPEN (logged
  // and skipped) — until ADR-0137 D2 made it refuse the write like the rest.
  describe('field `requiredWhen` — covered since #4811', () => {
    const withField = (requiredWhen: string) =>
      validateStackExpressions({
        objects: [{ ...project, fields: { ...project.fields, note: { type: 'text', requiredWhen } } }],
      });

    it('REJECTS the `has(a) && has(b) && a < b` shape on a requiredWhen predicate', () => {
      const issues = withField(
        'has(record.start_date) && has(record.end_date) && record.end_date < record.start_date',
      );
      expect(issues.length).toBeGreaterThan(0);
      expect(issues.every((i) => (i.severity ?? 'error') === 'error')).toBe(true);
      const joined = issues.map((i) => i.message).join('\n');
      // names the slot …
      expect(joined).toContain("field 'note' requiredWhen");
      // … the operands …
      expect(joined).toContain('record.end_date');
      expect(joined).toContain('record.start_date');
      // … and the fix, in the runtime's own words (identical to every other
      // surface this gate covers — one voice, #4763).
      expect(joined).toContain("Guard it with '!= null'");
      expect(joined).toContain('has(x)');
      expect(issues[0].where).toContain("object 'showcase_project' · field 'note' requiredWhen");
    });

    it('names `has()` explicitly as a non-guard when that is all the author wrote', () => {
      const issues = withField('has(record.budget) && record.budget > 100');
      expect(issues).toHaveLength(1);
      expect(issues[0].message).toContain('`has(record.budget)` does not guard it');
    });

    // The consequence clause is per-surface, and getting it wrong sends the
    // author to the wrong place. Since ADR-0137 D2 a faulting `requiredWhen`
    // REFUSES the write — `rule-validator` no longer logs and skips — so it
    // takes the validation rules' "the write is rejected fail-closed" wording
    // and must NOT keep promising that the write goes through.
    it('reports the fail-CLOSED consequence — a faulting requiredWhen refuses the write (ADR-0137 D2)', () => {
      const [issue] = withField('has(record.budget) && record.budget > 100');
      expect(issue.message).toContain('rejected fail-closed');
      expect(issue.message).not.toContain('SKIPPED fail-open');
      expect(issue.message).not.toContain('the field is never actually required');
    });

    it('leaves the fail-closed wording on the surfaces that really fail closed', () => {
      const [issue] = validateStackExpressions({
        objects: [{ ...project, validations: [{ type: 'script', name: 'r', condition: 'record.budget > 1' }] }],
      });
      expect(issue.message).toContain('rejected fail-closed');
      expect(issue.message).not.toContain('SKIPPED fail-open');
    });

    it('ACCEPTS the `!= null` form', () => {
      expect(
        withField('record.start_date != null && record.end_date != null && record.end_date < record.start_date'),
      ).toHaveLength(0);
    });

    it('never flags a required field or one carrying a default', () => {
      expect(withField('record.spent > 0')).toHaveLength(0);
    });

    // `has()` over a key the object does not declare is the macro's LEGITIMATE
    // use ("was this key in the PATCH?") and must never draw a null-guard
    // verdict — a false positive here is worse than a miss. Asserted on the
    // null-guard verdict specifically: the independent #1928 field-existence
    // pass has its own (pre-existing, correct) opinion about an undeclared
    // name on a record-scoped slot, and that is not what this pins.
    it('leaves `has()` on an UNDECLARED key alone — its legitimate use', () => {
      const nullGuardIssues = withField('has(record.some_transient_key)')
        .filter((i) => i.message.includes("Guard it with '!= null'"));
      expect(nullGuardIssues).toHaveLength(0);
    });

    // Live-metadata pin: `showcase_invoice_line.description` really does carry
    // `requiredWhen: record.quantity >= 100`, and `quantity` is `required: true`
    // WITH `defaultValue: 1`, so it can never be null. This predicate must stay
    // green — flagging it would be the false positive that is worse than a miss.
    it('leaves the real `showcase_invoice_line` requiredWhen alone', () => {
      expect(
        validateStackExpressions({
          objects: [{
            name: 'showcase_invoice_line',
            fields: {
              quantity: { type: 'number', required: true, defaultValue: 1 },
              description: { type: 'text', requiredWhen: 'record.quantity >= 100' },
            },
          }],
        }),
      ).toHaveLength(0);
    });
  });

  describe('surfaces deliberately NOT covered', () => {
    it('leaves sharing-rule conditions alone (compiled to a SQL filter, never faults)', () => {
      expect(
        validateStackExpressions({
          objects: [project],
          sharingRules: [{
            name: 'big_budget',
            object: 'showcase_project',
            condition: "record.status == 'active' && record.budget > 100000",
          }],
        }),
      ).toHaveLength(0);
    });

    // RE-JUDGED IN PLACE (#29026). This pinned `toHaveLength(0)` while the
    // record-change trigger seeded the flow's record sparse; since #4953 it
    // materializes every declared field, so a record-triggered flow's edge is
    // covered and `validate-expressions.flow-null-guards.test.ts` pins the
    // wiring. What stays out is pinned here: a non-start node's
    // `config.condition` (inert — nothing evaluates it), and a flow with no
    // record trigger, whose record nothing makes total.
    it('judges a record-triggered flow edge, and leaves an inert node condition and an untriggered flow alone', () => {
      const flow = (triggerType?: string) => ({
        name: 'escalate',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'showcase_project', ...(triggerType ? { triggerType } : {}) } },
          { id: 'd', type: 'decision', config: { condition: 'record.budget > 100000' } },
        ],
        edges: [{ id: 'e1', source: 'd', target: 'end', condition: 'record.spent > record.budget' }],
      });
      const triggered = validateStackExpressions({ objects: [project], flows: [flow('record-after-update')] });
      expect(triggered.map((i) => i.where)).toEqual([expect.stringContaining("edge 'e1'")]);
      expect(triggered[0]!.message).toContain('`record.budget`');
      // (With no trigger the run binds no `record` at all, which the flow CEL
      // root judge reports; that is its verdict, not this gate's.)
      expect(
        validateStackExpressions({ objects: [project], flows: [flow()] })
          .filter((i) => i.message.includes('declares as nullable')),
      ).toHaveLength(0);
    });

    // Action predicates reach real CEL and fail closed, so the trap bites here
    // too — but the record bound is whatever the client fetched (a list row
    // carries only the view's projected columns) and nothing materializes it,
    // so `!= null` would be the wrong prescription. Excluded until that binding
    // is made total; see the ledger in `validate-null-guards.ts`.
    it('leaves action `visible` / `disabled` alone (client record is not total)', () => {
      expect(
        validateStackExpressions({
          objects: [{
            ...project,
            actions: [{
              name: 'escalate',
              visible: 'has(record.budget) && has(record.spent) && record.spent > record.budget',
              disabled: 'record.budget < 1000',
            }],
          }],
        }),
      ).toHaveLength(0);
    });

    // Same field as the covered `requiredWhen`, opposite verdict — the split is
    // the point. `readonlyWhen` is evaluated by `stripReadonlyWhenFields`, which
    // merges `{ ...previous, ...data }` and never materializes.
    it('leaves field `readonlyWhen` alone (strip path merges without materializing)', () => {
      expect(
        validateStackExpressions({
          objects: [{
            ...project,
            fields: { ...project.fields, note: { type: 'text', readonlyWhen: 'record.budget > 100' } },
          }],
        }),
      ).toHaveLength(0);
    });

    it('leaves field `expression` alone for the NULL-GUARD verdict (blessed `guard ? value : null`, #3306)', () => {
      // Load-bearing since #5026: this pass now genuinely RUNS on `expression`
      // (it read the rejected `formula` spelling before, so the fixture was
      // silent for the wrong reason). Zero issues here therefore means the
      // null-guard gate really is excluded from this surface, not that the
      // surface is unreachable. `budget` / `spent` are both nullable and `-` is
      // applied to them unguarded — exactly the shape the gate rejects on
      // `requiredWhen`.
      expect(
        validateStackExpressions({
          objects: [{
            ...project,
            fields: {
              ...project.fields,
              remaining: { type: 'formula', expression: 'record.budget - record.spent' },
            },
          }],
        }),
      ).toHaveLength(0);
    });
  });
});

/**
 * ── The structural meta-guard (#4992 pattern, #5009/#5018 shape) — #5017 ─────
 *
 * This rule is registered `input: 'parsed'` (`authoring-rules.ts`), so on the
 * compile path it sees `ObjectStackSchema`'s output. #5017 found five `??`
 * alias chains here reaching for keys the spec does not declare. Four were the
 * familiar inert kind. The fifth was not:
 *
 *     rule.expression ?? rule.predicate ?? rule.condition ?? rule.formula
 *
 * — the canonical `condition` in THIRD position, behind two names
 * `validation.zod.ts` rejects. See the reverse-verification block below for
 * the behaviour that cost.
 *
 * Two guards pin the property that made all five removable:
 *
 * 1. **Declared-key guard** — every key read off a stack, object, field,
 *    validation rule, sharing rule, action, hook, flow, node or edge must
 *    appear in that surface's own Zod `.shape`. Scanning the SOURCE rather than
 *    the behaviour is deliberate: an unreachable branch has no behaviour to
 *    assert on, which is exactly the problem.
 *
 * 2. **Reachability guard** — every changed read must be reached by a fixture
 *    that passes `ObjectStackSchema.safeParse` outright.
 *
 * **Scope, stated rather than implied.** The declared-key guard covers every
 * receiver in the file except the flow-node CONFIG (`cfg` / `startCfg`), which
 * is excused for a reason that is itself a schema fact — see
 * `NOT_A_SINGLE_SHAPE` below. The reachability guard is scoped to the reads
 * #5017 changed plus the surfaces they sit on; this rule is 660 lines with
 * `issues.push` sites that carry no rule id or path template (its finding shape
 * predates `{ rule, path, hint }`), so the #5018-style push-site scan does not
 * transfer, and a full push-site inventory belongs to #5017's own suggestion 3
 * — one shared guard across every `input: 'parsed'` rule.
 */
const RULE_SOURCE = readFileSync(new URL('./validate-expressions.ts', import.meta.url), 'utf8');

/** The rule's CODE — comments stripped, since the guards scan reads, not prose. */
const RULE_CODE = RULE_SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

function keysReadOff(receiver: string): string[] {
  const re = new RegExp(`\\b${receiver}\\??\\.([A-Za-z_$][\\w$]*)`, 'g');
  return [...new Set([...RULE_CODE.matchAll(re)].map((m) => m[1]))].sort();
}

/**
 * Declared keys of a schema, unwrapping optional / array / record / lazy /
 * union layers. A union answers the UNION of its members' keys: a validation
 * rule is exactly one of six variants, and a key any variant declares is one
 * some author may legitimately write.
 *
 * `lazySchema` proxies a FUNCTION target, so the `typeof` guard admits both —
 * miss that and every lazily-built schema answers "declares nothing", which
 * would silently make this guard vacuous.
 */
function shapeKeysOf(schema: unknown, depth = 0): string[] {
  const s = schema as { shape?: Record<string, unknown>; _def?: Record<string, unknown>; unwrap?: () => unknown };
  if (!s || (typeof s !== 'object' && typeof s !== 'function') || depth > 12) return [];
  if (s.shape) return Object.keys(s.shape);
  const d = (s._def ?? {}) as Record<string, unknown>;
  if (d.type === 'union' && Array.isArray(d.options)) {
    return [...new Set((d.options as unknown[]).flatMap((o) => shapeKeysOf(o, depth + 1)))];
  }
  const getter = d.getter as (() => unknown) | undefined;
  for (const next of [d.innerType, d.element, d.valueType, getter?.(), d.in, d.out]) {
    const r = shapeKeysOf(next, depth + 1);
    if (r.length) return r;
  }
  if (typeof s.unwrap === 'function') return shapeKeysOf(s.unwrap(), depth + 1);
  return [];
}

const flowShape = () => {
  const s = ObjectStackSchema.shape.flows as unknown as { _def?: Record<string, unknown> };
  // flows: optional(array(lazy(object))) — walk to the element's own shape.
  let cur: unknown = s;
  for (let i = 0; i < 12; i++) {
    const c = cur as { shape?: Record<string, unknown>; _def?: Record<string, unknown> };
    if (c?.shape) return c.shape;
    const d = (c?._def ?? {}) as Record<string, unknown>;
    cur = d.innerType ?? d.element ?? (d.getter as (() => unknown) | undefined)?.();
  }
  return {} as Record<string, unknown>;
};

/**
 * The one receiver this table does not cover, and why it is a schema fact
 * rather than an exemption of convenience.
 *
 * A flow node's `config` has no single `.shape`: it is discriminated on the
 * node's `type`, and the expression slots inside it are resolved through the
 * descriptor registry (`resolveFlowNodeExpressions`, #4027) rather than read by
 * name. The named reads that do remain — `cfg.function` / `cfg.functionName`
 * and the retired `actionType` / `template` / `recipients` / `variables` /
 * `script` — are NOT the #5017 defect: `functionName` is a key
 * `schemaless-node-config.zod.ts` DECLARES and the ADR-0087 D2 conversion
 * `flow-node-script-config-aliases` (#3796) rewrites at load, and the retired
 * five are deliberately detected on the pre-parse tier so `os lint` can hand
 * the author a named replacement instead of a bare "unrecognized key" (#4343).
 * Reading a key to REJECT it is the opposite of reading a key to honour it.
 */
// [#24798] `viewEntry` — one `views[]` entry as the bulk `confirmText` pass
// walks it — is a union too: a `defineView` container (`list` / `listViews`),
// a flattened list overlay (`viewKind: 'list'`, the list view's own keys at
// the top level) or a ViewItem record (`config`). Its reads are recognisers
// for those three shapes, mirrored from `validate-list-view-field-refs.ts`, and
// the bulk defs they reach are read off the tabled `bulkDef` receiver.
const NOT_A_SINGLE_SHAPE = ['cfg', 'startCfg', 'viewEntry'];

const READ_SURFACES: Array<{ receiver: string; expected: string[]; declaredBy: string; keys: () => string[] }> = [
  {
    receiver: 'stack',
    // `views` joined with #24798: the bulk `confirmText` pass walks the views'
    // list containers.
    // `apps` joined with #28022: the landing predicates.
    expected: ['actions', 'apps', 'flows', 'hooks', 'objects', 'sharingRules', 'views'],
    declaredBy: 'ObjectStackSchema',
    keys: () => Object.keys(ObjectStackSchema.shape),
  },
  {
    receiver: 'appDef',
    expected: ['landing', 'name'],
    declaredBy: 'AppSchema',
    keys: () => Object.keys(AppSchema.shape),
  },
  {
    receiver: 'landingEntry',
    expected: ['item', 'visible'],
    declaredBy: 'AppLandingEntrySchema',
    keys: () => Object.keys(AppLandingEntrySchema.shape),
  },
  {
    // [#29959] A start node's `config.timeRelative` sweep descriptor: its
    // `object` decides whether the sweep binds a row of the object the flow's
    // conditions are typed against (the fault-outcome ledger's time-relative row).
    receiver: 'sweep',
    expected: ['object'],
    declaredBy: 'TimeRelativeTriggerSchema',
    keys: () => shapeKeysOf(TimeRelativeTriggerSchema),
  },
  {
    receiver: 'obj',
    // `validationRules` is absent — one of the five #5017 removed.
    // `attachedOnRead` joined with #22386 (#22211 ruling A): the declared read
    // attachments, whose block names join the field index.
    // `listViews` joined with #24798: an object's own list views carry bulk
    // defs whose `confirmText` is judged.
    // `fieldGroups` joined with #26646: each group's section predicate.
    // `uiReadonlyWhen` joined with #37402: the whole-record hand lock's predicate.
    // `label` names the object in a finding's user-facing sentence, never a verdict.
    expected: ['actions', 'attachedOnRead', 'fieldGroups', 'fields', 'label', 'listViews', 'name', 'uiReadonlyWhen', 'validations'],
    declaredBy: 'ObjectSchema',
    keys: () => Object.keys(ObjectSchema.shape),
  },
  {
    receiver: 'def',
    // `referenceTo` is absent — likewise.
    // [#29026] `summaryOperations` joined: a `count` / `sum` roll-up is
    // always valued for the null-guard gate, and its function is read below.
    // [#36167] `multiple` joined: with `type`, it says whether the field's
    // value is a list (`isMultiValueField`), handed to the validator as
    // `ExprSchemaHint.multiValueFields`.
    // `referenceNameVisible` joined: the advisory for a reference into a
    // table whose name its own read alone serves reads the key where it is
    // declared (`ownReadNameVisibleReferencesOf`).
    expected: ['defaultValue', 'multiple', 'options', 'reference', 'referenceNameVisible', 'required', 'summaryOperations', 'type'],
    declaredBy: 'FieldSchema',
    keys: () => Object.keys(FieldSchema.shape),
  },
  {
    // [#29026] The roll-up's aggregate function — the null-guard gate's
    // nullability judgment reads it and nothing else here.
    receiver: 'summaryOperations',
    expected: ['function'],
    declaredBy: 'FieldSchema.summaryOperations',
    keys: () => shapeKeysOf(FieldSchema.shape.summaryOperations),
  },
  {
    // [#24798] One `bulkActionDefs[]` entry: its `confirmText` template slot,
    // and its `name` for the location (its params are read by the spec's
    // `bulkConfirmTemplateRoots`, not by name here).
    receiver: 'bulkDef',
    expected: ['confirmText', 'name'],
    declaredBy: 'BulkActionDefSchema',
    keys: () => shapeKeysOf(BulkActionDefSchema),
  },
  {
    receiver: 'rule',
    // `expression` / `predicate` / `formula` are absent — the chain that put
    // the canonical `condition` in third place (#5017). [#29926] `severity`
    // picks the rule's fault outcome (an advisory rule is skipped, not refused).
    expected: ['condition', 'name', 'severity', 'when'],
    declaredBy: 'the ObjectSchema.validations[] union',
    keys: () => shapeKeysOf(ObjectSchema.shape.validations),
  },
  {
    receiver: 'sharingRule',
    // `criteria` / `predicate` are absent — likewise.
    expected: ['condition', 'name', 'object'],
    declaredBy: 'SharingRuleSchema',
    keys: () => Object.keys(SharingRuleSchema.shape),
  },
  {
    receiver: 'action',
    // `object` is absent — the action schema's canonical key is `objectName`.
    // `disabledReason` is absent by contract (#26619): display copy beside
    // `disabled`, never read as a condition. `notices` is read for each
    // notice's `visible` (#39182).
    expected: ['disabled', 'name', 'notices', 'objectName', 'pressed', 'visible'],
    declaredBy: 'ObjectStackSchema.actions[]',
    keys: () => shapeKeysOf(ObjectStackSchema.shape.actions),
  },
  {
    receiver: 'hook',
    // [#33246] `events` picks whether the null-guard gate may leave out an
    // ordering, a `+` or a `-` over a platform-stamped timestamp, and [#34194] `priority`
    // whether a `beforeInsert` hook runs before the stamp (below 10).
    expected: ['condition', 'events', 'name', 'object', 'priority'],
    declaredBy: 'ObjectStackSchema.hooks[]',
    keys: () => shapeKeysOf(ObjectStackSchema.shape.hooks),
  },
  {
    // [#16910] `edges` joined `nodes` here when the flow's EDGE list stopped
    // being read out of the `{ ...flow }` spread and became a literal
    // `flow.edges` read through `recordsOf`. Adding it is the deliberate visit
    // this table exists to force, and the read is literal for exactly the
    // reason the `f.options` note below gives: the spread handed the raw array
    // to `collectFlowGraphs` while hiding the surface from this scan, which is
    // how a `null` edge member reached the edge walk and threw.
    receiver: 'flow',
    expected: ['edges', 'name', 'nodes'],
    declaredBy: 'ObjectStackSchema.flows[]',
    keys: () => shapeKeysOf(ObjectStackSchema.shape.flows),
  },
  { receiver: 'node', expected: ['config', 'id', 'type'], declaredBy: 'flows[].nodes[]', keys: () => shapeKeysOf(flowShape().nodes) },
  // [#30026] `id`: the time-relative note names the start node it sits on.
  { receiver: 'startNode', expected: ['config', 'id'], declaredBy: 'flows[].nodes[]', keys: () => shapeKeysOf(flowShape().nodes) },
  {
    receiver: 'edge',
    expected: ['condition', 'id', 'source', 'target'],
    declaredBy: 'flows[].edges[]',
    keys: () => shapeKeysOf(flowShape().edges),
  },
  {
    receiver: 'rec',
    expected: ['dialect', 'source'],
    declaredBy: 'ExpressionInputSchema',
    keys: () => shapeKeysOf(ExpressionInputSchema),
  },
  {
    // [#6290] Per-option `visibleWhen` — the option surface had no traversal at
    // all until then, so it enters the guard with its first two reads. `value`
    // only locates the finding; `visibleWhen` is the predicate being checked.
    receiver: 'opt',
    expected: ['value', 'visibleWhen'],
    declaredBy: 'SelectOptionSchema',
    keys: () => Object.keys(SelectOptionSchema.shape),
  },
  {
    // [#26646] One `fieldGroups[]` entry: its section predicate, and its
    // `key` for the location.
    receiver: 'fieldGroup',
    // [#46538] `formColumns`: each line grid column's own predicate; [#47896]
    // `relatedList`: the child object whose fields its cell rules read.
    expected: ['formColumns', 'key', 'relatedList', 'visibleWhen'],
    declaredBy: 'ObjectFieldGroupSchema',
    keys: () => shapeKeysOf(ObjectFieldGroupSchema),
  },
  {
    // [#46538] One `formColumns[]` entry: whether the column is in the grid,
    // its `name` for the location, and [#46579] its two cell rules.
    receiver: 'gridColumn',
    expected: ['name', 'readonlyWhen', 'requiredWhen', 'visibleWhen'],
    declaredBy: 'InlineGridColumnSchema',
    keys: () => shapeKeysOf(InlineGridColumnSchema),
  },
  {
    // [#22228] A field's cell formatting rule — the list view's own rule
    // element, mounted on `FieldSchema.conditionalFormatting`. `condition` is
    // the predicate being checked; `style` is never read here.
    receiver: 'cellRule',
    expected: ['condition'],
    declaredBy: 'FieldSchema.conditionalFormatting[]',
    keys: () => shapeKeysOf(FieldSchema.shape.conditionalFormatting),
  },
  {
    // [#34905] A `required` field with its own `visibleWhen` that also sets
    // `storage.notNull` draws a warning naming that key: the column refuses the
    // null the write contract now admits on a record the predicate hides.
    receiver: 'storage',
    expected: ['notNull'],
    declaredBy: 'FieldSchema.storage',
    keys: () => shapeKeysOf(FieldSchema.shape.storage),
  },
];

/**
 * Undeclared reads still tracked rather than fixed. **Empty since #5026** —
 * every key this rule reads is one `@objectstack/spec` declares.
 *
 * The last entry was `f.formula`: `FieldSchema` declares the computed slot as
 * `expression` and rejects `formula` by name ("Did you mean `formula` →
 * `expression`?"), so the field-formula pass had never run against a stack that
 * parses. #5026 converged it onto `expression`, which ACTIVATED the check
 * rather than deleting a dead branch — hence its own PR, with a sweep of every
 * real stack in the repo attached (8 field `expression` slots across
 * `app-showcase` / `app-crm` / `app-todo`; zero new findings).
 *
 * This list must shrink, never grow. It is at zero: any entry at all now means
 * someone treated it as a place to park an exception rather than a debt to pay
 * down, and the `expected: []` assertions below make that a deliberate act.
 */
const TRACKED_UNDECLARED_READS: Array<{ receiver: string; key: string; issue: number }> = [];

describe('validateStackExpressions — reads only keys the spec declares (meta-test, #5017)', () => {
  it.each(READ_SURFACES)('every key read off `$receiver` is declared by $declaredBy', (surface) => {
    const read = keysReadOff(surface.receiver);
    // Exact match, so ADDING a read (or renaming a loop variable, which would
    // silently disarm the scan) forces a deliberate visit to this table.
    expect(read).toEqual(surface.expected);
    const declared = surface.keys();
    expect(declared.length, `${surface.declaredBy} resolved to no keys — the guard would be vacuous`).toBeGreaterThan(0);
    expect(read.filter((k) => !declared.includes(k))).toEqual([]);
  });

  it('the field receiver reads only declared keys — the tracked debt is now empty (#5026)', () => {
    const read = keysReadOff('f');
    // `options` joined in #6290 — the per-option `visibleWhen` traversal. It is
    // a LITERAL `f.options` read on purpose, for the same reason the two
    // `*When` slots below are literal: an `(f as AnyRec).options` cast would
    // have hidden the new surface from this very scan.
    // `conditionalFormatting` joined in #22228 — the cell formatting rules,
    // read literally for the same reason.
    // `required`, `storage` and `visibleWhen` joined in #34905 — a `required`
    // field's own `visibleWhen` now decides whether the field is required on a
    // write (ADR-0113 D1, amended), so its reads are checked here, and a
    // `storage.notNull` beside the pair is warned.
    expect(read).toEqual([
      'conditionalFormatting', 'expression', 'name', 'options', 'readonlyWhen', 'required', 'requiredWhen', 'storage', 'visibleWhen',
    ]);
    const declared = Object.keys(FieldSchema.shape);
    const tracked = TRACKED_UNDECLARED_READS.filter((t) => t.receiver === 'f').map((t) => t.key);
    expect(tracked).toEqual([]);
    expect(read.filter((k) => !declared.includes(k) && !tracked.includes(k))).toEqual([]);
    // The canonical key is the declared one, and the spelling this read used to
    // carry is genuinely absent — so a revert to `f.formula` fails here, loudly,
    // rather than quietly re-inerting the pass.
    expect(declared).toContain('expression');
    expect(declared).not.toContain('formula');
  });

  it('nothing is tracked as an undeclared read any more — the list shrinks, never grows', () => {
    expect(TRACKED_UNDECLARED_READS).toEqual([]);
  });

  it('the computed key lists are spelled from the declaring schema', () => {
    // `rule[branch]` and `(f as AnyRec)[key]` are COMPUTED reads the scan above
    // cannot see; the word lists they index with are checked here instead.
    const branches = /for \(const branch of \[([^\]]*)\] as const\)/.exec(RULE_CODE);
    expect(branches, 'the nested-rule branch loop moved — update this guard').not.toBeNull();
    const branchKeys = [...branches![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(branchKeys).toEqual(['then', 'otherwise']);
    expect(branchKeys.filter((k) => !shapeKeysOf(ObjectSchema.shape.validations).includes(k))).toEqual([]);

    const fieldKeys = /for \(const key of \[([^\]]*)\] as const\)/.exec(RULE_CODE);
    expect(fieldKeys, 'the field-predicate loop moved — update this guard').not.toBeNull();
    const slots = [...fieldKeys![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    // [#25767] `conditionalRequired` left the list with its tombstone: the
    // schema no longer declares it, so the walk no longer reads it.
    // [#36806] `uiReadonlyWhen`, the console hand lock, joined as the fifth.
    expect(slots).toEqual(['requiredWhen', 'readonlyWhen', 'visibleWhen', 'settledWhen', 'uiReadonlyWhen']);
    expect(slots.filter((k) => !Object.keys(FieldSchema.shape).includes(k))).toEqual([]);
  });

  it('covers every receiver in the source that is not explicitly excused', () => {
    const receivers = [...new Set([...RULE_CODE.matchAll(/\b([a-z][\w$]*)\??\.[A-Za-z_$]/g)].map((m) => m[1]))];
    const tabled = new Set([...READ_SURFACES.map((s) => s.receiver), ...NOT_A_SINGLE_SHAPE, 'f']);
    // Locals whose "keys" are JS methods / this file's own plumbing.
    const PLUMBING = new Set([
      'issues', 'idx', 'out', 'kept', 'seen', 'seenActions', 'nullable', 'nullableFields', 'nullableIndex',
      'fieldIndex', 'fieldTypeIndex', 'fields', 'nodes', 'options', 'targets', 'retired', 'ref', 'roots',
      'res', 'graph', 'found', 'e', 'w', 'p', 'n', 'issue', 'guards', 'config',
      // [#8116] The unprovisioned-anchor pass: CEL AST walk locals (`celNode` /
      // `celRecv` / `pending` — named to stay clear of the `node` metadata
      // receiver above) and the provenance index (`unprovisionedIndex` /
      // `anchors`), whose keys are Map/Set methods, never metadata keys.
      'pending', 'celNode', 'celRecv', 'anchors', 'unprovisionedIndex',
      // [#28659] The object's `[name, def]` field pairs and the set of their
      // names, read to collect the fields `label()` can answer on. Their keys
      // are Array / Set methods (`filter`, `map`, `has`), never metadata keys;
      // the metadata reads, `options` and `picklist`, go through
      // `declaresOptionsOnceServed`.
      'fieldList', 'declaredNames',
      // [#36167] object name → its list-valued field names; its keys are Map
      // methods (`get`), never metadata keys.
      'multiValueFieldIndex',
      // [#33494] The names the door's stored extensions add (a Set of field
      // names), read to keep the target's served copy from filling a tied
      // name back in. Its keys are Set methods (`add`, `has`), never metadata keys.
      'storedNames',
      // [#13935] The field-rule verdict, split into a compute half and a push
      // half so the walk can tell `check` a verdict was issued. `verdict`'s
      // keys are this helper's own `{ root, message, source }`, never metadata
      // keys; `diagnostic` is a formula error STRING and its one "key" is
      // `String.prototype.startsWith`. Both are named to stay clear of the
      // `message` / `source` metadata receivers — a local called `message`
      // here would have been excused into masking a genuine
      // `validations[].message` read.
      'verdict', 'diagnostic',
      // [#15137] The Zod `safeParse` result for a `value`-slot envelope. Its
      // keys are `success` / `error`, SafeParseResult's own — never metadata
      // keys; the metadata keys it judges are `AssignmentValueSchema`'s, read
      // by the schema and not by name here.
      'shape',
      // [#15572] The spec's shared refusal for a non-string in a predicate
      // slot. Its keys are that helper's own `{ message, source }` — never
      // metadata keys — and it is named to stay clear of the `message` /
      // `source` receivers for the reason the entry above it records: a local
      // called `message` here would be excused into masking a genuine read.
      'shapeRefusal',
      // [#17495] The blank-source half of the same structural refusal, and the
      // same argument one line up: its keys are that helper's own
      // `{ message, source }`, never metadata keys, and it is named to stay
      // clear of the `message` / `source` receivers. The `safeParse` result it
      // reads reuses the already-excused `verdict` name above — its keys there
      // are `success` / `error`, SafeParseResult's own, so that excuse covers
      // both locals for one reason and masks no metadata read either.
      'blankRefusal',
      // [#20316] The spec's node-config judge, one refusal at a time. Its keys
      // are that helper's own `{ code, params, message, source, path }` —
      // never metadata keys — and it is named to stay clear of the `message` /
      // `source` receivers for the reason the two entries above record.
      'configRefusal',
      // [#14089] NOT a receiver at all — the tail of the `'./flow-variable-scope.js'`
      // import specifier, which this scan cannot tell from `scope.j…`. The two
      // entries above it in this set (`fields`, `guards`) are the same artefact
      // of `'./system-fields.js'` / `'./validate-null-guards.js'`. Nothing in
      // this file is a local named `scope`; `graph.scope` is a KEY read off the
      // tabled `graph` receiver, so the metadata guard loses no coverage here.
      'scope',
      // [#24814] NOT a receiver either — the tail of the
      // `'./validate-action-copy-templates.js'` import specifier, the same
      // artefact as `scope` above. The action copy pass reads its metadata in
      // that module, not here.
      'templates',
      // [#35356] NOT a receiver either — the tail of the
      // `'./validate-working-day-sites.js'` import specifier, the same artefact
      // as `templates` above. That pass reads its metadata in that module.
      'sites',
      // [#33529] NOT a receiver either — the tail of the
      // `'./validate-hook-read-event-reads.js'` import specifier, the same
      // artefact as `templates` above. That pass reads its metadata in that module.
      'reads',
      // [#47671] `./action-param-conditions.js`, an import path.
      'conditions',
      // [#19939] The spec's value-slot template judge, one refusal at a time.
      // Its keys are that helper's own `{ path, label, message, source }` —
      // never metadata keys — and it is named to stay clear of the `message` /
      // `source` receivers for the reason the entries above record. (The
      // `grammar` excuse #19938 added here left with the import it excused:
      // this file no longer imports `'./flow-template-grammar.js'`.)
      'templateRefusal',
      // [#22110] The spec's text-slot locator, one slot at a time. Its keys are
      // that helper's own `{ path, label, source }` — never metadata keys: the
      // metadata keys it reads (`title`, `message`, `description`) are named in
      // the spec's `FLOW_NODE_TEXT_SLOTS`, not by name here.
      'slot',
      // [#22394] The acting user's member allowlist, derived in this file from
      // `EvalUserSchema` and `buildScope`, and the message helpers around it.
      // Every one is a `string[]` of member NAMES whose keys are Array methods,
      // never metadata keys — each named so no metadata receiver hides behind it.
      'declaredUserMembers', 'boundUserMembers', 'listedNames', 'tickedNames', 'membersRead',
      // [#22386] The per-object read-attachment index (block name → leaf keys).
      // Its one "key" is `Map.prototype.get`; the metadata key it is built
      // from is read off the tabled `obj` receiver (`obj.attachedOnRead`).
      'attachedOnReadIndex',
      // [#22565] The flow CEL root judge's findings for one site, one unbound
      // root at a time. Their keys are that module's own `{ root, members }` and
      // the array's own methods — never metadata keys.
      'unbound', 'unboundRoot',
      // [#22565] The flow name → entrance index the root judge reads. Its one
      // "key" is `Map.prototype.get`; the metadata keys it is built from are read
      // in `flow-cel-root-scope.ts`, not here.
      'flowEntrances',
      // [#24316] The stored-metadata-body hop refusal: the per-object index of
      // references into the family (object name → field → target), one
      // object's entry of it, and the formula package's traversal analysis
      // (field → related columns). Their keys are Map / Set methods, never
      // metadata keys; the metadata keys the index is built from (`type`,
      // `reference`) are read off the tabled `def` receiver.
      'storedMetadataBodyReferenceIndex', 'familyRefs', 'traversals',
      // [#24468] The undeclared-hop refusal's whole traversal analysis, read for
      // its `traversals` and `multiHopFields` — the formula package's own
      // result keys, never metadata keys.
      'analysis',
      // [#27828] A node's `where` → judged key path index, filled by the
      // node walk's own sites. Its keys are `Map.prototype.set` / `get`, never
      // metadata keys; the config it describes is read off the tabled `cfg`.
      'nodeSlotKeys',
      // [#29026] The flow null-guard wiring: the flow CEL root judge's own
      // result (`provable`), the flow's declared-name set and the gate's
      // bare-name set. Their keys are that module's result key and Set
      // methods, never metadata keys.
      'rootScope', 'declaredVariables', 'nullGuardBare',
      // [#33246] The door's platform-stamped column index (object name → the
      // stamped columns it serves) and one object's set of it. Their keys are
      // Map / Set methods, never metadata keys; the metadata keys the index is
      // built from are read off the tabled `obj` / `def` receivers.
      'platformStampedIndex', 'stamped',
      // [#33246] A hook's `events` value, handed whole to the stamped-row
      // check; its keys are Array methods. The metadata read is `hook.events`,
      // on the tabled `hook` receiver.
      'hookEvents',
      // [#33435] The flow and hook sites' null-guard index (the declared one
      // joined with the injected columns the object as read does not carry),
      // the pre-stamp index, and the join's own Maps and Sets. Their keys are
      // Map / Set methods, never metadata keys; the injected columns are read
      // off the spec's `injectedSystemColumnDefs` over the tabled `obj`.
      'flowHookNullableIndex', 'preStampIndex', 'preStampProvisionedIndex', 'carriedFieldNames', 'joinedNullable', 'joinedFields',
      // [#34195] The injected reference columns an object as read does not
      // carry, and [#41977] all of those columns (Sets: their keys are Set
      // methods).
      'injectedReferences', 'notCarried',
      // [#29926] The fault-outcome ledger's own site descriptor (`kind`,
      // `severity`, `triggerKind`, `sweepsTypedObject`), built at each call site from the
      // tabled receivers (`rule.severity`) — never read off metadata itself.
      'site',
      // [#29959] A `decision` branch's flow-condition hint (`objectName`,
      // `faultOutcome`, `flowBare`), built at the call site from the
      // walk's own `objectName`, the ledger's answer and the flow's bound
      // names — never read off metadata itself.
      'flowCondition',
      // [#30025] One flow's bare-name facts (`variables`, `unproven`), built
      // from the flow's collected names and the root judge's `provable`, and
      // its screen-field name set (Set methods) — never read off metadata.
      'flowBare', 'screenFields',
      // [#30692] A field group predicate's CEL text and the gate suffix a
      // `requiresFeature` lowering appends (`withoutLoweredFeatureGate`).
      // Their keys are String methods, never metadata keys; the predicate is
      // read off the tabled `fieldGroup` receiver.
      'loweredSource', 'loweredTail',
      // [#32529] The stored-expression input member: its module path
      // (`./stored-expression-inputs.js`), this object's field-by-name index
      // (a Map, whose one "key" is `Map.prototype.get`) and the member's own
      // finding (`{ rule, message, severity }`) — never metadata keys; the
      // field it judges is handed over whole from the tabled `f` receiver.
      // The served body the hop's field index is read from is indexed by
      // position (`typedObjects[objectPosition]`), so it is no receiver here.
      'inputs', 'fieldDefs', 'finding',
      // [#36237] The hop list-equality refusal: the object's own list-valued
      // field names, one hop target's, and the reference → leaves map handed
      // to the formula package. Their keys are Array / Map methods, never
      // metadata keys; the reference is read off the tabled `def` receiver.
      'ownLists', 'leaves', 'listLeaves',
      // [#39598 N1] The inert-node date grade: the messages of the shared
      // validator's date-family findings (a Set, whose one "key" is
      // `Set.prototype.has`), never metadata keys; the condition is read off
      // the tabled `cfg` receiver.
      'dateVerdicts',
      // [#41996] The operands the null guard reported on one predicate (an
      // Array) and on each hook's condition by position (a Map of Sets).
      // Their keys are Array / Map methods, never metadata keys.
      'reported', 'hookNullGuarded',
      // [#44269] The operands an enclosing `conditional` proves set; its key is
      // a Set method (`has`), never a metadata key.
      'enclosingProofs',
      // [#44585] The same keys, tested on the optional read: message wording only.
      'optionalTests',
      // The user-facing sentence's names: `refusal` is the shared validator's
      // finding (`code`, `params`), `labels` / `objectLabels` are a Map read
      // with `get` / `set`, `declared` is the Set of an object's field names,
      // and `text` is the tail of the `finding-user-text.js` module specifier.
      // None is authored metadata; the label itself is read off the tabled `obj`.
      'refusal', 'labels', 'objectLabels', 'declared', 'text',
    ]);
    expect(receivers.filter((r) => !tabled.has(r) && !PLUMBING.has(r))).toEqual([]);
  });
});

/**
 * ── The alias spellings this rule deliberately does NOT read (#5017) ─────────
 */
const MANIFEST = { id: 'com.example.expr-probe', name: 'expr_probe', version: '1.0.0', type: 'app' } as const;

/** A fixture is only a fixture if the spec accepts it. */
function specValid(stack: Record<string, unknown>): Record<string, unknown> {
  const result = ObjectStackSchema.safeParse({ manifest: MANIFEST, ...stack });
  if (!result.success) {
    throw new Error(
      `fixture is not spec-valid (#5017): ` +
        result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
    );
  }
  return result.data as unknown as Record<string, unknown>;
}

/**
 * The alias spellings, the canonical key each is rejected in favour of, and
 * what this rule says about a stack that uses one AFTER #5017.
 *
 * `lintAfter` is spelled per case rather than assumed uniform, because it is
 * not uniform, and the difference is the honest part. Six of the seven fall
 * silent — the read they fed is gone, so the author's only diagnostic comes
 * from the schema, by name. The seventh (`actions[].object`) keeps a
 * diagnostic: dropping the alias costs the rule the action's OBJECT, not the
 * predicate, so the object-INDEPENDENT half of the check (bare-reference scope)
 * still fires while the field-existence half no longer can.
 */
const REJECTED_ALIASES: Array<{ label: string; stack: Record<string, unknown>; refusal: RegExp; lintAfter: RegExp | null }> = [
  {
    label: 'objects[].validationRules → validations',
    stack: {
      objects: [{ name: 'crm_lead', label: 'Lead', sharingModel: 'private', fields: { lead_score: { type: 'number', label: 'S' } },
        validationRules: [{ type: 'script', name: 'r', message: 'm', condition: 'lead_score > 100' }] }],
    },
    refusal: /Unrecognized key\(s\) on this object: `validationRules`.*Did you mean `validationRules` → `validations`/s,
    lintAfter: null,
  },
  {
    label: 'validations[].expression → condition',
    stack: {
      objects: [{ name: 'crm_lead', label: 'Lead', sharingModel: 'private', fields: { lead_score: { type: 'number', label: 'S' } },
        validations: [{ type: 'script', name: 'r', message: 'm', expression: 'lead_score > 100' }] }],
    },
    refusal: /Did you mean `expression` → `condition`/,
    lintAfter: null,
  },
  {
    label: 'validations[].predicate → condition',
    stack: {
      objects: [{ name: 'crm_lead', label: 'Lead', sharingModel: 'private', fields: { lead_score: { type: 'number', label: 'S' } },
        validations: [{ type: 'script', name: 'r', message: 'm', predicate: 'lead_score > 100' }] }],
    },
    refusal: /Did you mean `predicate` → `condition`/,
    lintAfter: null,
  },
  {
    label: 'validations[].formula → condition',
    stack: {
      objects: [{ name: 'crm_lead', label: 'Lead', sharingModel: 'private', fields: { lead_score: { type: 'number', label: 'S' } },
        validations: [{ type: 'script', name: 'r', message: 'm', formula: 'lead_score > 100' }] }],
    },
    refusal: /Did you mean `formula` → `condition`/,
    lintAfter: null,
  },
  {
    label: 'sharingRules[].criteria → condition',
    stack: {
      sharingRules: [{ name: 'sr', type: 'criteria', object: 'crm_lead', sharedWith: { type: 'team', value: 't' }, criteria: 'lead_score > 1' }],
    },
    refusal: /Unrecognized key\(s\) on this sharing rule: `criteria`.*Did you mean `criteria` → `condition`/s,
    lintAfter: null,
  },
  {
    label: 'fields[].referenceTo → reference',
    stack: {
      objects: [{ name: 'child', label: 'C', sharingModel: 'controlled_by_parent',
        fields: { p: { type: 'master_detail', label: 'P', referenceTo: 'invoice' } } }],
    },
    refusal: /Unrecognized key\(s\) on this field: `referenceTo`.*Did you mean `referenceTo` → `reference`/s,
    lintAfter: null,
  },
  {
    // #5026. The newest member of this table, and the one that reads
    // differently from the rest: the other spellings were rejected AND unread,
    // while this one was rejected and READ — the only key the rule honoured.
    // Converging the read onto `expression` moved it here, where it belongs.
    label: 'objects[].fields[].formula → expression',
    stack: {
      objects: [{ name: 'crm_opportunity', label: 'Opp', sharingModel: 'private',
        fields: {
          amount: { type: 'currency', label: 'Amount' },
          // A defect the rule WOULD name if it still read this key: bare refs.
          expected_revenue: { type: 'formula', label: 'Expected', formula: 'amount * 2' },
        } }],
    },
    refusal: /Unrecognized key\(s\) on this field: `formula`.*Did you mean `formula` → `expression`/s,
    // Silent: the rule reads `expression` now, so an author who spells `formula`
    // hears it from the schema, by name, once — not twice in two vocabularies.
    lintAfter: null,
  },
  {
    label: 'actions[].object → objectName',
    stack: {
      actions: [{ name: 'mark_done', label: 'Mark', object: 'crm_lead', type: 'script', target: 'fn', visible: 'lead_score > 1' }],
    },
    refusal: /Unrecognized key\(s\) on this action: `object`.*Did you mean `object` → `objectName`/s,
    // Object-INDEPENDENT half survives; the field-existence half cannot.
    lintAfter: /bare reference `lead_score`/,
  },
];

describe('validateStackExpressions — undeclared keys are the schema’s job, not this rule’s (#5017)', () => {
  it.each(REJECTED_ALIASES)('$label: the schema refuses it BY NAME, so no consumer needs a fallback', ({ stack, refusal }) => {
    const result = ObjectStackSchema.safeParse({ manifest: MANIFEST, ...stack });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.message).join(' ')).toMatch(refusal);
  });

  it.each(REJECTED_ALIASES)('$label: the lint defers to the schema', ({ stack, lintAfter }) => {
    // Reverse verification, canonical-first direction (#5018's lesson): before
    // #5017 each of these produced a lint diagnostic keyed on the ALIAS, for a
    // stack `os validate` refuses by name. Alias tolerance belongs at the
    // producer's refusal, not in a consumer (Prime Directive #12).
    const issues = validateStackExpressions(stack);
    if (lintAfter === null) {
      expect(issues).toEqual([]);
    } else {
      expect(issues.map((i) => i.message).join(' ')).toMatch(lintAfter);
    }
  });
});

/**
 * ── Where removing an alias limb ADDS a diagnostic rather than removing one ──
 *
 * #5018's reverse verification ran one way: canonical-first chains over-reached
 * on illegal spellings, and the fix handed those back to the schema. One of
 * #5017's chains feeds a COUNT rather than a predicate, so removing the alias
 * limb moves the count and can make a downstream gate fire that did not before.
 * Pinned here rather than left to be discovered, and it only ever applies to a
 * stack `os validate` already refuses by name.
 */
describe('validateStackExpressions — the alias limb that fed a count, not a predicate (#5017)', () => {
  const withRefKey = (key: string) => ({
    objects: [{
      name: 'line_item',
      fields: {
        invoice_ref: { type: 'master_detail', [key]: 'invoice' },
        locked: { type: 'text', readonlyWhen: 'parent.posted == true' },
      },
    }],
  });

  it('`reference`: one master ⇒ `parent` binds ⇒ silent, exactly as before', () => {
    expect(validateStackExpressions(withRefKey('reference'))).toEqual([]);
  });

  it('`referenceTo`: the master is no longer counted, so the parent-scope gate now fires', () => {
    // BEFORE #5017 the alias limb counted this field, the object looked like it
    // had exactly one master, and the gate stayed silent. Now the count is 0
    // and the author is told `parent` cannot bind. On a stack that PARSES the
    // two agree — a parsing stack cannot spell `referenceTo` at all (see the
    // rejected-alias block above) — so the difference exists only on the
    // pre-parse tier, where the stack is already refused by name for this very
    // key. An added diagnostic on an invalid stack, not a new verdict on a
    // valid one: acceptable, and pinned so it stays a decision rather than a
    // surprise.
    const issues = validateStackExpressions(withRefKey('referenceTo'));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/declares no `master_detail` relationship/);
  });
});

/**
 * ── Reverse verification for the one chain whose behaviour really changed ────
 *
 *     rule.expression ?? rule.predicate ?? rule.condition ?? rule.formula
 *
 * The other four chains put the canonical key FIRST, so their alias limbs were
 * simply unreachable. This one put it THIRD. For a rule carrying both spellings
 * the alias SHORT-CIRCUITED the canonical key away: the lint validated the
 * predicate the schema rejects and never looked at the one the author declared.
 * Producer and consumer gave two different accounts of the same metadata.
 *
 * The old chain is reconstructed here rather than described, so the difference
 * is demonstrated rather than asserted.
 */
const OLD_CHAIN = (rule: Record<string, unknown>): unknown =>
  rule.expression ?? rule.predicate ?? rule.condition ?? rule.formula;

describe('validateStackExpressions — the alias short-circuit that #5017 removed', () => {
  const ruleWithBoth = {
    type: 'script', name: 'r', message: 'm',
    condition: 'record.no_such_field > 0',   // the CANONICAL predicate — and it is broken
    expression: 'record.lead_score > 0',     // a REJECTED alias — and it is clean
  };
  const stackWithBoth = {
    objects: [{ name: 'crm_lead', fields: { lead_score: { type: 'number' } }, validations: [ruleWithBoth] }],
  };

  it('the old chain picked the rejected alias over the declared key', () => {
    expect(OLD_CHAIN(ruleWithBoth)).toBe('record.lead_score > 0');
    expect(OLD_CHAIN(ruleWithBoth)).not.toBe(ruleWithBoth.condition);
  });

  it('so the broken CANONICAL predicate went unreported — the rule read the alias instead', () => {
    // What the rule used to say about this stack: nothing about
    // `no_such_field`. Its verdict was entirely about the alias's source.
    const oldVerdict = validateStackExpressions({
      objects: [{ name: 'crm_lead', fields: { lead_score: { type: 'number' } },
        validations: [{ ...ruleWithBoth, condition: OLD_CHAIN(ruleWithBoth) }] }],
    });
    expect(oldVerdict.map((i) => i.message).join(' ')).not.toMatch(/no_such_field/);
  });

  it('now it reads the declared key, and the real defect surfaces', () => {
    const issues = validateStackExpressions(stackWithBoth);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/unknown field `no_such_field`/);
  });

  it('and either way the stack does not parse — the alias is refused by name', () => {
    const result = ObjectStackSchema.safeParse({
      manifest: MANIFEST,
      objects: [{ name: 'crm_lead', label: 'Lead', sharingModel: 'private',
        fields: { lead_score: { type: 'number', label: 'S' } }, validations: [ruleWithBoth] }],
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.message).join(' ')).toMatch(/Did you mean `expression` → `condition`/);
  });

  it('on every stack that DOES parse the verdict is unchanged: the alias limbs were dead', () => {
    // The same defect, spelled the only way the spec accepts.
    const issues = validateStackExpressions(
      specValid({
        objects: [{ name: 'crm_lead', label: 'Lead', sharingModel: 'private',
          fields: { lead_score: { type: 'number', label: 'S' } },
          validations: [{ type: 'script', name: 'r', message: 'm', condition: 'record.no_such_field > 0' }] }],
      }),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/unknown field `no_such_field`/);
  });
});

/**
 * ── Reachability: every changed read fires from a stack that parses ──────────
 *
 * Removing a fallback is only safe if the canonical limb is genuinely live.
 * Each fixture below goes through `specValid` (a real `ObjectStackSchema.parse`)
 * and must still produce the finding the changed read feeds.
 */
describe('validateStackExpressions — every changed read is reachable from a spec-valid stack (meta-test, #5017)', () => {
  const LEAD = { name: 'crm_lead', label: 'Lead', sharingModel: 'private', fields: { lead_score: { type: 'number', label: 'S' } } };

  it('objects[].validations[].condition — the canonical predicate is read', () => {
    const issues = validateStackExpressions(
      specValid({ objects: [{ ...LEAD, validations: [{ type: 'script', name: 'r', message: 'm', condition: 'record.nope > 0' }] }] }),
    );
    expect(issues.map((i) => i.message).join(' ')).toMatch(/unknown field `nope`/);
    expect(issues[0].where).toContain("validation 'r'");
  });

  it('nested conditional `then` still reaches the null-guard gate through `condition`', () => {
    const issues = validateStackExpressions(
      specValid({
        objects: [{
          ...LEAD,
          validations: [{
            type: 'conditional', name: 'c', message: 'm', when: 'has(record.lead_score)',
            then: { type: 'script', name: 'inner', message: 'm2', condition: 'record.lead_score > 0' },
          }],
        }],
      }),
    );
    // `lead_score` is nullable (no `required`, no default) and `>` is applied to
    // it inside the nested rule, under a `when` that proves nothing (#44269) — the #4763 verdict, reached via `rule.condition`.
    expect(issues.map((i) => i.message).join(' ')).toMatch(/compares a value that is null/);
  });

  it('sharingRules[].condition — the canonical predicate is read', () => {
    const issues = validateStackExpressions(
      specValid({
        objects: [LEAD],
        sharingRules: [{ name: 'sr', type: 'criteria', object: 'crm_lead', sharedWith: { type: 'team', value: 't' }, condition: 'nope > 0' }],
      }),
    );
    expect(issues.map((i) => i.message).join(' ')).toMatch(/bare reference `nope`/);
    expect(issues[0].where).toContain("sharingRule 'sr'");
  });

  it('actions[].objectName — the canonical key still binds the action to its object', () => {
    const issues = validateStackExpressions(
      specValid({
        objects: [LEAD],
        actions: [{ name: 'mark_done', label: 'Mark', objectName: 'crm_lead', type: 'script', target: 'fn', visible: 'record.nope' }],
      }),
    );
    // The object binding is what makes `nope` reportable as an unknown FIELD
    // rather than merely unparsed — i.e. `objectName` really was read.
    expect(issues.map((i) => i.message).join(' ')).toMatch(/unknown field `nope`/);
  });

  it('fields[].reference — the master-detail count still sees the parent', () => {
    // Exactly one master ⇒ `parent` binds ⇒ NO finding. That verdict depends on
    // `masterDetailCount` reading `reference`; if the read were broken the count
    // would be 0 and this would fire.
    //
    // [#23100] The sharing model is incidental to the count, so the fixtures
    // declare `private`: `controlled_by_parent` is spec-valid only with exactly
    // one REQUIRED master_detail (ADR-0055 §1, enforced at parse), which the
    // two-master half below can never satisfy.
    expect(
      validateStackExpressions(
        specValid({
          objects: [{
            name: 'line_item', label: 'Line', sharingModel: 'private',
            fields: {
              invoice_ref: { type: 'master_detail', label: 'Invoice', reference: 'invoice' },
              locked: { type: 'text', label: 'Locked', readonlyWhen: 'parent.posted == true' },
            },
          }],
        }),
      ),
    ).toEqual([]);

    // Two masters ⇒ no single `parent` ⇒ the gate fires. Same read, other side.
    const issues = validateStackExpressions(
      specValid({
        objects: [{
          name: 'line_item', label: 'Line', sharingModel: 'private',
          fields: {
            invoice_ref: { type: 'master_detail', label: 'Invoice', reference: 'invoice' },
            order_ref: { type: 'master_detail', label: 'Order', reference: 'sales_order' },
            locked: { type: 'text', label: 'Locked', readonlyWhen: 'parent.posted == true' },
          },
        }],
      }),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/declares 2 `master_detail` relationships/);
  });

  it('fields[].expression — the field-formula pass fires from a stack that PARSES (#5026)', () => {
    // The whole point of #5026. Before it, no spec-valid stack could reach this
    // branch at all: it was keyed on `formula`, which the schema refuses. This
    // fixture goes through a real `ObjectStackSchema.parse` and still produces
    // the finding — the first time that sentence has been true.
    const issues = validateStackExpressions(
      specValid({
        objects: [{
          name: 'crm_opportunity', label: 'Opp', sharingModel: 'private',
          fields: {
            amount: { type: 'currency', label: 'Amount' },
            probability: { type: 'percent', label: 'Probability' },
            expected_revenue: { type: 'formula', label: 'Expected', expression: 'amount * probability / 100' },
          },
        }],
      }),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('error');
    expect(issues[0].where).toBe("object 'crm_opportunity' · field 'expected_revenue' expression");
    expect(issues[0].message).toMatch(/bare reference `(amount|probability)`/);
  });
});

/**
 * ── Reverse verification for the ACTIVATION itself (#5026) ───────────────────
 *
 * #5017's five removals were behaviour-neutral on every parsing stack, so their
 * reverse verification only had to show the alias limbs were dead. This one is
 * the opposite shape: converging `f.formula` → `f.expression` turned a branch
 * that had NEVER run into one that runs on every compile. So the verification
 * owes four things, not one:
 *
 *   1. a broken `expression` on a spec-valid stack is now RED, and named;
 *   2. a correct one is GREEN (the gate is not simply on);
 *   3. the `formula:` spelling is handled by the SCHEMA, by name — this rule
 *      says nothing about it, so the author hears one diagnostic, not two;
 *   4. mutating the read back to `f.formula` is caught by the declared-key
 *      meta-guard above — i.e. this cannot silently re-inert.
 *
 * Point 4 is asserted against the same source scan the guard uses rather than
 * described, because "a guard that would have caught it" is exactly the claim
 * that is worth nothing unless executed.
 */
describe('validateStackExpressions — the field-formula check now actually runs (#5026)', () => {
  const OPP = (expression: string) => ({
    objects: [{
      name: 'crm_opportunity', label: 'Opp', sharingModel: 'private',
      fields: {
        amount: { type: 'currency', label: 'Amount' },
        probability: { type: 'percent', label: 'Probability' },
        expected_revenue: { type: 'formula', label: 'Expected', expression },
      },
    }],
  });

  it('1 — a broken `expression` is RED on a stack the spec accepts', () => {
    const issues = validateStackExpressions(specValid(OPP('record.no_such_field * 2')));
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('error');
    expect(issues[0].message).toMatch(/unknown field `no_such_field`/);
    expect(issues[0].where).toContain("field 'expected_revenue' expression");
  });

  it('1b — and a syntactically broken one is RED too', () => {
    const issues = validateStackExpressions(specValid(OPP('record.amount *')));
    expect(issues.length).toBeGreaterThanOrEqual(1);
    expect(issues[0].severity).toBe('error');
    expect(issues[0].where).toContain("field 'expected_revenue' expression");
  });

  it('2 — a correct `expression` is GREEN (the gate discriminates, it is not just on)', () => {
    // The shape every real app in this repo actually ships — verified against
    // all 8 field `expression` slots in `examples/app-{showcase,crm,todo}` when
    // the check was activated, all of which stayed green.
    expect(validateStackExpressions(specValid(OPP('record.amount * record.probability / 100')))).toEqual([]);
  });

  it('3 — the `formula:` spelling is the SCHEMA’s to refuse; this rule stays silent', () => {
    const badSpelling = {
      objects: [{
        name: 'crm_opportunity', label: 'Opp', sharingModel: 'private',
        fields: {
          amount: { type: 'currency', label: 'Amount' },
          expected_revenue: { type: 'formula', label: 'Expected', formula: 'amount * 2' },
        },
      }],
    };
    const parsed = ObjectStackSchema.safeParse({ manifest: MANIFEST, ...badSpelling });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues.map((i) => i.message).join(' ')).toMatch(/Did you mean `formula` → `expression`/);
    // And the lint adds nothing of its own — no second vocabulary for one key.
    expect(validateStackExpressions(badSpelling)).toEqual([]);
  });

  it('4 — mutating the read back to `f.formula` is caught by the declared-key guard', () => {
    // The mutation, applied to the real source the guard scans.
    const mutated = RULE_CODE.replace(/\bf\.expression\b/g, 'f.formula');
    expect(mutated, 'the read moved — this mutation no longer reproduces #5026').not.toBe(RULE_CODE);

    const readAfterMutation = [
      ...new Set([...mutated.matchAll(/\bf\??\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1])),
    ].sort();
    const declared = Object.keys(FieldSchema.shape);
    const undeclared = readAfterMutation.filter(
      (k) => !declared.includes(k) && !TRACKED_UNDECLARED_READS.some((t) => t.receiver === 'f' && t.key === k),
    );
    // The guard's own assertion, run against the mutant: it fails, naming the key.
    expect(undeclared).toEqual(['formula']);
    // …and the un-mutated source passes the identical assertion.
    expect(keysReadOff('f').filter((k) => !declared.includes(k))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// [#5378] Registry-injected system columns resolve like any other field.
//
// The defect this pins: `buildFieldIndex` read the AUTHORED `fields` map only,
// so every column the registry injects was invisible and any predicate touching
// one was hard-rejected — the platform's linter denying the platform's own
// contract. Apps could only escape by re-declaring system columns (hotcrm#548
// added `owner_id` to all 12 business objects for exactly this).
//
// The counter-examples matter as much as the fix: injection is CONDITIONAL, so
// the pass must keep rejecting an injected column on an object the registry does
// NOT inject it on. The conditions come from the spec derivation the registry
// itself consumes (`resolveInjectedSystemColumns`), never a list copied here.
// ---------------------------------------------------------------------------
describe('validateStackExpressions — injected system columns (#5378)', () => {
  /** Injection-only: declares NO system column of its own. */
  const injectionOnly = (extra: Record<string, unknown> = {}) => ({
    name: 'crm_contact',
    fields: { name: { type: 'text' }, email: { type: 'email' } },
    ...extra,
  });

  const withCondition = (object: Record<string, unknown>, condition: string) =>
    validateStackExpressions({
      objects: [object],
      objectValidations: undefined,
      flows: [{
        name: 'contact_welcome',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'crm_contact', triggerType: 'record-after-update', condition } },
        ],
        edges: [],
      }],
    });

  // The issue's acceptance criterion #1, verbatim.
  it('accepts has(record.owner_id) on an object that does not declare owner_id', () => {
    expect(withCondition(injectionOnly(), 'has(record.owner_id)')).toHaveLength(0);
  });

  it.each([
    'has(record.created_at)',
    'has(record.created_by)',
    'has(record.updated_at)',
    'has(record.updated_by)',
    'has(record.organization_id)',
    'has(record.owning_company_id)',
    // Driver-provisioned primary key — the same class, and the commonest of all.
    'has(record.id)',
  ])('accepts %s on an injection-only object', (condition) => {
    expect(withCondition(injectionOnly(), condition)).toHaveLength(0);
  });

  // ── Counter-examples: the pass must NOT become a blanket allowance ──

  it("still rejects record.owner_id on ownership: 'none' (no owner column is injected)", () => {
    const issues = withCondition(injectionOnly({ ownership: 'none' }), 'has(record.owner_id)');
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/unknown field `owner_id`/);
  });

  it("still rejects record.owner_id on ownership: 'org'", () => {
    const issues = withCondition(injectionOnly({ ownership: 'org' }), 'has(record.owner_id)');
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/unknown field `owner_id`/);
  });

  it('still rejects record.organization_id when the object opts out of tenancy', () => {
    const issues = withCondition(
      injectionOnly({ tenancy: { enabled: false } }),
      'has(record.organization_id)',
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/unknown field `organization_id`/);
  });

  it('still rejects an audit column when the object opts out of audit fields', () => {
    const issues = withCondition(
      injectionOnly({ systemFields: { audit: false } }),
      'has(record.created_at)',
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/unknown field `created_at`/);
  });

  it('still rejects a genuinely unknown field on an injection-only object', () => {
    const issues = withCondition(injectionOnly(), 'has(record.no_such_field)');
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/unknown field `no_such_field`/);
  });

  // The resolved names join the "did you mean?" candidates, so a typo'd system
  // column now gets the same help an authored field always got.
  it('suggests an injected column for a near-miss spelling', () => {
    const issues = withCondition(injectionOnly(), 'has(record.ownerid)');
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/unknown field `ownerid`/);
    expect(issues[0].message).toMatch(/did you mean `owner_id`/);
  });

  // A DECLARED system column keeps working — re-declaration stays legal, which
  // is why an existing app that took the hotcrm#548 workaround sees no change.
  it('accepts a declared owner_id exactly as before (re-declaration stays legal)', () => {
    const declared = {
      name: 'crm_contact',
      fields: {
        name: { type: 'text' },
        owner_id: { type: 'lookup', reference: 'sys_user', system: true },
      },
    };
    expect(withCondition(declared, 'has(record.owner_id)')).toHaveLength(0);
  });

  // Reverse verification, in the direction that is actually available here: the
  // injected half is what carries the verdict, so removing it must turn the
  // acceptance criterion RED while leaving the counter-examples untouched. Pinned
  // by construction — an empty injected set is exactly pre-#5378 behaviour.
  it('the injected half is load-bearing: an object whose plan injects nothing rejects every system column', () => {
    // `systemFields: false` is the platform's own "inject nothing" switch, so it
    // reproduces the old blindness on purpose — minus `id`, which is the
    // driver's and survives the opt-out.
    const optedOut = injectionOnly({ systemFields: false });
    for (const condition of ['has(record.owner_id)', 'has(record.created_at)', 'has(record.organization_id)']) {
      const issues = withCondition(optedOut, condition);
      expect(issues, condition).toHaveLength(1);
      expect(issues[0].message).toMatch(/unknown field/);
    }
    expect(withCondition(optedOut, 'has(record.id)')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// [#8116] Unprovisioned injected anchors on external objects WARN.
//
// The gap this pins: #5378 made injected anchors resolve (existence), so a
// predicate over `record.owner_id` on an ADR-0015 `external` object linted
// clean — while the platform registers that anchor WITHOUT provisioning
// storage (#7865), and the query silently degrades at runtime (on SQLite:
// constant-false, HTTP 200, zero rows, no error). The provenance derivation
// moved into `@objectstack/spec/data` precisely so this package could ask it
// (maintainer ruling on #8116, option 1); these tests pin the author-time
// warning built on it.
// ---------------------------------------------------------------------------
describe('validateStackExpressions — unprovisioned injected anchors (#8116)', () => {
  const externalObject = (extra: Record<string, unknown> = {}) => ({
    name: 'ext_customer',
    external: { remoteName: 'customers' },
    fields: { email: { type: 'email' }, region: { type: 'text' } },
    ...extra,
  });

  const withValidation = (object: Record<string, unknown>, condition: string) =>
    validateStackExpressions({
      objects: [{ ...object, validations: [{ name: 'r1', type: 'script', condition }] }],
    });

  const warningsOf = (issues: readonly ExprIssue[]): ExprIssue[] =>
    issues.filter((i) => i.severity === 'warning');

  it('warns on record.<anchor> in a validation rule on an external object', () => {
    const issues = withValidation(externalObject(), 'record.owner_id != null');
    const warnings = warningsOf(issues);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('record.owner_id');
    expect(warnings[0].message).toContain('NO storage');
    expect(warnings[0].message).toContain('external');
    expect(warnings[0].message).toContain('constant-false');
    // Advisory, never build-breaking: the runtime degradation is non-fatal and
    // the security-critical member of the class is fenced at runtime
    // (#7859/#7858) — see the helper's doc for the #7219 criterion.
    expect(issues.filter((i) => i.severity === 'error')).toHaveLength(0);
  });

  it('catches the has() guard form too — record.<anchor> inside a call argument', () => {
    const warnings = warningsOf(withValidation(externalObject(), 'has(record.organization_id)'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('organization_id');
  });

  it('warns in a flow condition (flattened scope) — the root is explicit, so no bare-identifier guessing', () => {
    const issues = validateStackExpressions({
      objects: [externalObject()],
      flows: [{
        name: 'ext_flow',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'ext_customer', condition: 'record.owner_id != null' } },
        ],
        edges: [],
      }],
    });
    expect(warningsOf(issues)).toHaveLength(1);
  });

  it('never judges a bare identifier — a flow variable named like an anchor stays silent', () => {
    const issues = validateStackExpressions({
      objects: [externalObject()],
      flows: [{
        name: 'ext_flow',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'ext_customer', condition: 'owner_id != null' } },
        ],
        edges: [],
      }],
    });
    expect(warningsOf(issues)).toHaveLength(0);
  });

  it('is silent on the local twin — provenance, not existence, carries the verdict', () => {
    const local = { name: 'ext_customer', fields: { email: { type: 'email' } } };
    expect(warningsOf(withValidation(local, 'record.owner_id != null'))).toHaveLength(0);
  });

  it("is silent on an author-DECLARED column of the same name (#7859's security direction)", () => {
    const declaredReal = externalObject({
      fields: {
        email: { type: 'email' },
        organization_id: { type: 'text', label: 'Remote Org Key' },
      },
    });
    expect(warningsOf(withValidation(declaredReal, 'record.organization_id != null'))).toHaveLength(0);
  });

  it('is silent for an anchor the injection plan withholds — the existence pass owns that (as an error)', () => {
    // `ownership: 'none'` ⇒ no owner_id anywhere ⇒ the reference is an unknown
    // field (error), not an unprovisioned anchor (warning). One defect, one
    // finding, the right one.
    const issues = withValidation(externalObject({ ownership: 'none' }), 'record.owner_id != null');
    expect(warningsOf(issues)).toHaveLength(0);
    expect(issues.filter((i) => i.severity === 'error')).toHaveLength(1);
  });

  it('rides the field-level slots and formulas too', () => {
    const issues = validateStackExpressions({
      objects: [externalObject({
        fields: {
          email: { type: 'email' },
          vip: { type: 'boolean', readonlyWhen: 'record.owner_id == null' },
          owner_label: { type: 'text', expression: "record.owner_id + ''" },
        },
      })],
    });
    const warnings = warningsOf(issues).filter(
      (i) => i.message.includes('owner_id') && i.message.includes('NO storage'),
    );
    expect(warnings).toHaveLength(2);
    expect(warnings.some((i) => i.where.includes('readonlyWhen'))).toBe(true);
    expect(warnings.some((i) => i.where.includes('expression'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// [#8405] Cross-site behavioural pin.
//
// #8405 set out to converge this file's `warnUnprovisionedAnchors` and
// `validate-semantic-roles.ts`'s `unprovisionedPointer` onto the shared
// `unprovisionedAnchorCause`/`unprovisionedAnchorHint` builders in
// `system-fields.ts` (#8340). Diffing the emitted text byte-for-byte first
// (the card's own acceptance bar) found BOTH sites had already drifted from
// the shared builders — and from each other — despite the issue's premise
// that "the three copies currently agree": this file says `'<field>', an
// injected system column…`, `validate-semantic-roles.ts` says `"<field>", an
// injected system column…` (double quotes, lower-case "no", a differently
// worded/ordered reason clause, and a different hint ending entirely). Wiring
// either site to call the shared builders as-is would therefore have changed
// its emitted diagnostic text — exactly what the card's ruling says to stop
// and report instead of shipping. See the #8405 dev report for the full
// character-level diff.
//
// What survives regardless of how that wording question is resolved: the two
// sites must keep reporting the SAME finding — same object, same column, same
// reason — even while their exact phrasing differs. This pins that content
// invariant so a future edit to either site's message can drift in wording
// freely but not silently drop the object name, the field name, or the
// ADR-0015 citation that makes the finding actionable.
// ---------------------------------------------------------------------------
describe('cross-site unprovisioned-anchor convergence (#8405)', () => {
  const objectName = 'ext_deal';
  const field = 'organization_id';
  const remoteObject = {
    name: objectName,
    external: { remoteName: 'deals' },
    fields: { email: { type: 'email' } },
  };

  it('validate-expressions and validate-semantic-roles name the same object, column and reason', () => {
    const exprIssues = validateStackExpressions({
      objects: [{
        ...remoteObject,
        validations: [{ name: 'r1', type: 'script', condition: `record.${field} != null` }],
      }],
    });
    const exprWarning = exprIssues.find((i) => i.severity === 'warning');
    expect(exprWarning).toBeDefined();

    const roleFindings = validateSemanticRoles({
      objects: [{ ...remoteObject, highlightFields: [field] }],
    });
    const roleFinding = roleFindings.find((f) => f.rule === SEMANTIC_ROLE_FIELD_UNPROVISIONED);
    expect(roleFinding).toBeDefined();

    // `where` carries the object name on both sites (the message bodies don't
    // agree on whether to repeat it — see the comment above), so check the
    // union of `where` + `message`, the actual surface an author reads.
    const exprText = `${exprWarning!.where} ${exprWarning!.message}`;
    const roleText = `${roleFinding!.where} ${roleFinding!.message}`;
    for (const text of [exprText, roleText]) {
      expect(text).toContain(objectName);
      expect(text).toContain(field);
      expect(text).toContain('ADR-0015');
      expect(text.toLowerCase()).toContain('storage');
    }
  });
});


/**
 * ── `assignment` value envelopes (#15137) ───────────────────────────────────
 *
 * The `objectstack validate` half of the executor card: the ledger's `value`
 * role (`assignment.assignments.*`, #14149) reaches this pass as a LOCATED
 * finding at `error` severity, matching what `registerFlow` throws on. Build
 * and run time must agree about which flows are acceptable — a build that
 * passes what registration refuses is the worst of both.
 *
 * The refusal notion is not re-derived here: `checkDeclaredValue` composes the
 * same two published primitives the engine does, in the same order.
 */
describe('assignment value envelope — located findings (#15137)', () => {
  const assignmentFlow = (assignments: unknown) => ({
    flows: [{
      name: 'nightly_digest',
      nodes: [
        { id: 'start', type: 'start', config: { objectName: 'crm_lead' } },
        { id: 'set_1', type: 'assignment', config: { assignments } },
      ],
      edges: [],
    }],
  });
  const valueIssues = (assignments: unknown) =>
    validateStackExpressions(assignmentFlow(assignments)).filter((i) => i.where.includes('assignment value'));

  it.each([
    ['no `source` — the shape only the spec schema catches', { dialect: 'cel' }],
    ['an empty `source`', { dialect: 'cel', source: '' }],
    // #15430 — an `ast`-only envelope is a valid `ExpressionSchema` that no
    // engine evaluates; the spec's evaluated-slot rule refuses it at `source`.
    ['an `ast`-only envelope — no `source` the engine can evaluate', { dialect: 'cel', ast: { kind: 'const' } }],
    ['a non-`cel` dialect', { dialect: 'template', source: 'Hello {name}' }],
    ['CEL that does not parse', { dialect: 'cel', source: 'rows.map(r,' }],
    ['an unknown function', { dialect: 'cel', source: 'nosuchfn(rows)' }],
  ] as const)('reports %s, located at the author\'s own variable name', (_label, envelope) => {
    const issues = valueIssues({ digest: envelope });
    expect(issues).toHaveLength(1);
    expect(issues[0]!.severity).toBe('error');
    expect(issues[0]!.where).toContain("flow 'nightly_digest'");
    expect(issues[0]!.where).toContain("node 'set_1'");
    // The `*` wildcard resolves to the variable the author named, so the
    // finding points at the assignment, not at "somewhere in this node".
    expect(issues[0]!.where).toContain('config.assignments.digest');
    expect(issues[0]!.message).toContain(ASSIGNMENT_VALUE_ENVELOPE_REFUSAL);
  });

  it('passes a well-formed envelope, and every shape that is not an envelope', () => {
    expect(valueIssues({
      digest: { dialect: 'cel', source: 'joinNonEmpty(rows.map(r, r.subject), "\\n")' },
      // A literal — the `{…}` template dialect is retired from value slots
      // (#19939), so text with holes is pinned by its own refusal suite.
      greeting: 'Hello',
      count: 3,
      flags: { enabled: true },
      // Envelope-SHAPED only by a non-string dialect — data, not an expression.
      decoy: { dialect: 7, source: 'x' },
    })).toHaveLength(0);
  });

  it('reports a whitespace-only `source` — the seam is now visible through the shape pass (#15430)', () => {
    // FLIPPED. This used to pin the seam this pass could NOT see: `'   '`
    // passed `ExpressionSchema.source`'s `min(1)`, `validateExpression` trimmed
    // it to empty and answered `ok: true` ("not authored"), and only the run
    // faulted. The file said the fix belonged in the shape rule, not in a trim
    // rule invented here — and it landed there: `AssignmentExpressionValueSchema`
    // now composes the spec's `EvaluatedExpressionSchema`, so the object-level
    // shape pass this arm already runs (`AssignmentValueSchema.safeParse`)
    // refuses it, located at the author's variable, led by the published
    // sentence and carrying the evaluated-slot rule's own — measured here, not
    // assumed: nothing in this pass changed, the refusal arrives through the
    // spec dependency.
    const issues = valueIssues({ digest: { dialect: 'cel', source: '   ' } });
    expect(issues).toHaveLength(1);
    expect(issues[0]!.severity).toBe('error');
    expect(issues[0]!.where).toContain('config.assignments.digest');
    expect(issues[0]!.message.startsWith(ASSIGNMENT_VALUE_ENVELOPE_REFUSAL)).toBe(true);
    expect(issues[0]!.message).toContain('`source`: ' + EVALUATED_EXPRESSION_SOURCE_REQUIRED);
  });

  it('says nothing about the legacy array form — it is not a declared slot', () => {
    // The seat's ask-3 disposition, from the lint side: refusing the array form
    // would fail builds that pass today, and that refusal is a ruling rather
    // than a lane's call. The ledger's `*` walk returns early on an array, so
    // there is no wiring to leave out.
    expect(valueIssues([{ variable: 'digest', value: { dialect: 'cel' } }])).toHaveLength(0);
  });

  it('a value envelope is not shadow-checked — that diagnostic is about field reads', () => {
    // `warnShadowedFieldReads` stays on `predicate` slots: a value envelope is
    // evaluated in the flow-variable scope by design, so there is no field
    // reading for a variable to displace.
    const issues = validateStackExpressions({
      objects: [{ name: 'crm_lead', fields: { status: { type: 'text' } } }],
      flows: [{
        name: 'nightly_digest',
        variables: [{ name: 'status', type: 'text' }],
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'crm_lead' } },
          { id: 'set_1', type: 'assignment', config: { assignments: { digest: { dialect: 'cel', source: 'status' } } } },
        ],
        edges: [],
      }],
    });
    expect(issues.filter((i) => i.where.includes('assignment value'))).toHaveLength(0);
  });
});

/**
 * [#15662] The STRUCTURAL condition arm at author time — `objectstack
 * validate`'s half of the refusal `registerFlow` throws.
 *
 * The gap: `evaluateCondition` reads its source as
 * `typeof expression === 'string' ? expression : (expression?.source ?? '')`,
 * so a value that is neither a string nor envelope-shaped lands in the
 * empty-source arm and returns a silent `false`. Measured on `main`: `42`,
 * `true` and `['a']` at a node's `config.condition` registered clean and ran
 * `success: true` with nothing reported anywhere — on the same key the start
 * node's TRIGGER GATE is read from.
 *
 * ⚠️ The rule is deliberately NOT `PREDICATE_SLOT_STRING_REFUSAL`. That arm's
 * slots are declared `z.string()`; these are not. `FlowEdgeSchema.condition` is
 * `ExpressionInputSchema`, so an envelope is a first-class authored spelling
 * here, and a node's open `z.record` config passes one through verbatim. The
 * controls below are those two shapes staying green.
 */
describe('structural condition shape (#15662)', () => {
  // [#29026] `rating` is required so the record-triggered null-guard gate
  // stays out of the shape verdicts this suite pins (its controls compare it).
  const objects = [
    { name: 'crm_lead', fields: { rating: { type: 'number', required: true }, status: { type: 'text' } } },
  ];

  const flowWith = (opts: { startCondition?: unknown; decisionCondition?: unknown; edgeCondition?: unknown }) => ({
    objects,
    flows: [{
      name: 'gate_flow',
      nodes: [
        {
          id: 'start', type: 'start',
          config: {
            objectName: 'crm_lead', triggerType: 'record-after-update',
            ...('startCondition' in opts ? { condition: opts.startCondition } : {}),
          },
        },
        {
          id: 'branch', type: 'decision',
          config: { ...('decisionCondition' in opts ? { condition: opts.decisionCondition } : {}) },
        },
      ],
      edges: [{
        id: 'e1', source: 'start', target: 'branch',
        ...('edgeCondition' in opts ? { condition: opts.edgeCondition } : {}),
      }],
    }],
  });

  const condIssues = (opts: Parameters<typeof flowWith>[0], site: string) =>
    validateStackExpressions(flowWith(opts)).filter((i) => i.where.includes(site));

  it('RED CONTROL — the brace-trap string on this very arm still reports', () => {
    // Not a shape violation, so it cannot be "the answer" to what is measured
    // below; it proves this call reaches this slot and can emit. If it ever
    // goes to zero, every zero in this block is void.
    const control = condIssues({ decisionCondition: '{record.rating} >= 4' }, "node 'branch'");
    expect(control).toHaveLength(1);
    expect(control[0].severity).toBe('error');
    expect(control[0].message).toContain('template brace');
  });

  it('reports every measured silent value on a node condition, naming what it found', () => {
    for (const [value, found] of [[42, 'Found a number'], [true, 'Found a boolean'], [['a'], 'Found an array']] as const) {
      const issues = condIssues({ decisionCondition: value }, "node 'branch'");
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe('error');
      expect(issues[0].message.startsWith(STRUCTURAL_CONDITION_SHAPE_REFUSAL)).toBe(true);
      expect(issues[0].message).toContain(found);
      expect(issues[0].where).toContain("flow 'gate_flow'");
    }
  });

  it('reports the same on the START node trigger gate', () => {
    const issues = condIssues({ startCondition: 42 }, "node 'start'");
    expect(issues).toHaveLength(1);
    expect(issues[0].message.startsWith(STRUCTURAL_CONDITION_SHAPE_REFUSAL)).toBe(true);
  });

  it('reports the same on an edge condition', () => {
    const issues = condIssues({ edgeCondition: ['a'] }, "edge 'e1'");
    expect(issues).toHaveLength(1);
    expect(issues[0].message.startsWith(STRUCTURAL_CONDITION_SHAPE_REFUSAL)).toBe(true);
  });

  it('refuses an object that is neither text nor an expression', () => {
    const issues = condIssues({ decisionCondition: { source: 1 } }, "node 'branch'");
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('Found an object carrying no string `source`');
    // A non-string `source` is what is being refused, so it is never the
    // attribution.
    expect(issues[0].source).toBe('');
  });

  it('refuses an `ast`-only envelope on a node condition and on an edge — the #15792 admission, revisited by #15807', () => {
    // Measured on #15430: the evaluator reads `source` and never `ast`, so this
    // envelope answered a silent `false`. On an edge the spec schema refuses it
    // one tier earlier under `os validate` (`ObjectStackDefinitionSchema`); on
    // this raw-input path, and on `config.condition` everywhere, the structural
    // refusal is the gate.
    const astOnly = { dialect: 'cel', ast: { kind: 'const', value: true } };
    for (const [opts, site] of [
      [{ decisionCondition: astOnly }, "node 'branch'"],
      [{ startCondition: astOnly }, "node 'start'"],
      [{ edgeCondition: astOnly }, "edge 'e1'"],
    ] as const) {
      const issues = condIssues(opts, site);
      expect(issues, site).toHaveLength(1);
      expect(issues[0].severity).toBe('error');
      expect(issues[0].message.startsWith(STRUCTURAL_CONDITION_SHAPE_REFUSAL)).toBe(true);
      expect(issues[0].message).toContain('Found an object carrying an `ast` but no string `source`');
    }
    // CONTROL — an `ast` beside a string `source` is the envelope the engine runs.
    expect(condIssues({ edgeCondition: { dialect: 'cel', source: 'record.rating >= 4', ast: { kind: 'const' } } }, "edge 'e1'")).toHaveLength(0);
  });

  it('refuses ONCE — the value-reading passes do not re-report it as an empty condition', () => {
    expect(condIssues({ decisionCondition: 42 }, 'condition')).toHaveLength(1);
  });

  describe('CONTROLS — the shapes that must stay accepted', () => {
    it('an expression ENVELOPE on a node condition is legitimate here', () => {
      expect(condIssues({ decisionCondition: { dialect: 'cel', source: 'record.rating >= 4' } }, "node 'branch'"))
        .toHaveLength(0);
      // No dialect — `evaluateCondition` reads it as CEL, so does this.
      expect(condIssues({ decisionCondition: { source: 'record.rating >= 4' } }, "node 'branch'"))
        .toHaveLength(0);
    });

    it('an envelope on an EDGE is legitimate — every parsed edge condition is one', () => {
      expect(condIssues({ edgeCondition: { dialect: 'cel', source: 'record.rating >= 4' } }, "edge 'e1'"))
        .toHaveLength(0);
      expect(condIssues({ edgeCondition: 'record.rating >= 4' }, "edge 'e1'")).toHaveLength(0);
    });

    it('a whitespace-only STRING is refused now (#17495) — the ruling MOVED, it was not deleted', () => {
      // FLIPPED from "a whitespace-only STRING is untouched — ruled correct,
      // not a defect". The pin was deliberate and it is kept in place, flipped,
      // rather than removed: #15662 ruled the blank string correct on the
      // ground that author time and run time AGREED about it — both admitted
      // it. #15807 removed that ground at the edge door
      // (`FlowEdgeSchema.condition` refuses a blank source at
      // `FlowSchema.parse`), #17322 rebound the node door to the same rule at
      // `registerFlow`, and #17495 is this pass catching up: a value the
      // runtime refuses must not pass `objectstack validate`.
      //
      // It is NOT #15662's shape refusal that answers — a string is still a
      // well-shaped condition — so this also pins that the two refusals stayed
      // distinct, exactly as the registration-side pin does.
      const node = condIssues({ decisionCondition: '   ' }, "node 'branch'");
      expect(node).toHaveLength(1);
      expect(node[0].severity).toBe('error');
      expect(node[0].message).toBe(EVALUATED_EXPRESSION_SOURCE_REQUIRED);
      expect(node[0].message.startsWith(STRUCTURAL_CONDITION_SHAPE_REFUSAL)).toBe(false);
      expect(condIssues({ edgeCondition: '   ' }, "edge 'e1'")).toHaveLength(1);
      // The EVALUATOR half of #15662's ruling is untouched and out of scope
      // here: a stored blank condition still answers `false`. What changed is
      // that it can no longer be authored past this pass.
    });

    it('a clean bare-CEL condition still passes', () => {
      expect(condIssues({ decisionCondition: 'record.rating >= 4' }, "node 'branch'")).toHaveLength(0);
    });
  });
});

/**
 * [#17495] The blank structural condition — `objectstack validate`'s half of
 * the refusal #17322 landed in `registerFlow`.
 *
 * The gap this closes, measured on `main` at `d46deba195` with the runtime half
 * already in: `validateStackExpressions` returned **0** for `condition: '   '`
 * carried at BOTH structural slots (a start node's trigger gate and a decision
 * node's predicate), and **0** for `''` — while `registerFlow` threw on the
 * same value. An author ran validate, got a clean bill, deployed, and the flow
 * never registered: each of the three boot paths in
 * `service-automation/src/plugin.ts` wraps `registerFlow` in `try`/`catch`,
 * logs one `warn` naming the flow, and continues. On a `start` node that key is
 * the TRIGGER GATE, so the whole flow is armed by nothing.
 *
 * ⚠️ The rule is IMPORTED, never restated: `EvaluatedExpressionInputSchema` is
 * the edge door's own schema (`FlowEdgeSchema.condition` composes it since
 * #15807) and the one `registerFlow` asks, so the sentence below comes from the
 * spec's published constant and the two doors cannot drift apart. A second
 * hand-written notion of "blank" is precisely what the #15662 campaign built
 * one shared refusal to prevent.
 */
describe('blank structural condition (#17495)', () => {
  // [#29026] `rating` is required so the record-triggered null-guard gate
  // stays out of the shape verdicts this suite pins (its controls compare it).
  const objects = [
    { name: 'crm_lead', fields: { rating: { type: 'number', required: true }, status: { type: 'text' } } },
  ];

  const flowWith = (opts: { startCondition?: unknown; decisionCondition?: unknown; edgeCondition?: unknown }) => ({
    objects,
    flows: [{
      name: 'gate_flow',
      nodes: [
        {
          id: 'start', type: 'start',
          config: {
            objectName: 'crm_lead', triggerType: 'record-after-update',
            ...('startCondition' in opts ? { condition: opts.startCondition } : {}),
          },
        },
        {
          id: 'branch', type: 'decision',
          config: { ...('decisionCondition' in opts ? { condition: opts.decisionCondition } : {}) },
        },
      ],
      edges: [{
        id: 'e1', source: 'start', target: 'branch',
        ...('edgeCondition' in opts ? { condition: opts.edgeCondition } : {}),
      }],
    }],
  });

  /** Both structural NODE slots at once — the two the gap was measured over. */
  const bothSlots = (condition: unknown) =>
    validateStackExpressions(flowWith({ startCondition: condition, decisionCondition: condition }));

  /**
   * ⭐ The control trio, without which every zero below is void. Each drives
   * the SAME probe over the SAME two slots with a value that is not blank, and
   * each is answered by a DIFFERENT pass — so between them they prove the probe
   * reaches the start node's trigger gate and the decision node's predicate,
   * and that a clean condition is still clean.
   */
  describe('CONTROLS — the probe reaches both slots and still discriminates', () => {
    it('RED CONTROL — the brace trap reports 2, one per slot (the CEL pass)', () => {
      const control = bothSlots('{record.rating} >= 4');
      expect(control).toHaveLength(2);
      expect(control.map((i) => i.where.includes("node 'start'"))).toContain(true);
      expect(control.map((i) => i.where.includes("node 'branch'"))).toContain(true);
      for (const issue of control) expect(issue.message).toContain('template brace');
    });

    it('RED CONTROL — an `ast`-only envelope reports 2, one per slot (the SHAPE pass)', () => {
      const control = bothSlots({ dialect: 'cel', ast: { kind: 'const', value: true } });
      expect(control).toHaveLength(2);
      for (const issue of control) {
        expect(issue.message.startsWith(STRUCTURAL_CONDITION_SHAPE_REFUSAL)).toBe(true);
      }
    });

    it('GREEN CONTROL — valid CEL on both slots reports 0', () => {
      expect(bothSlots('record.rating >= 4')).toHaveLength(0);
    });
  });

  it('refuses a blank condition on the START trigger gate and on the DECISION predicate', () => {
    for (const blank of ['   ', '']) {
      const issues = bothSlots(blank);
      expect(issues, JSON.stringify(blank)).toHaveLength(2);
      expect(issues.map((i) => i.where)).toEqual([
        "flow 'gate_flow' · node 'start' (start) condition",
        "flow 'gate_flow' · node 'branch' (decision) condition",
      ]);
      for (const issue of issues) expect(issue.severity).toBe('error');
    }
  });

  it('refuses every spelling of blank on the same rule — tabs and newlines included', () => {
    for (const blank of ['\t', '\n', ' \t\n ']) {
      expect(bothSlots(blank), JSON.stringify(blank)).toHaveLength(2);
    }
  });

  it('refuses a blank `source` INSIDE an envelope too — one seam, two keys, one rule', () => {
    expect(bothSlots({ dialect: 'cel', source: '   ' })).toHaveLength(2);
    // No dialect is still CEL at this slot (#4336), and still blank.
    expect(bothSlots({ source: '' })).toHaveLength(2);
  });

  it('answers the EDGE door\'s own sentence, not a second one — the two doors do not drift', () => {
    const [issue] = bothSlots('   ');
    // The published constant, asserted from the spec's export rather than
    // re-spelled here: this pass, `FlowSchema.parse` and `registerFlow` all say
    // it because all three ask `EvaluatedExpressionInputSchema`.
    expect(issue.message).toBe(EVALUATED_EXPRESSION_SOURCE_REQUIRED);
    // The author's own text is the attribution, blank though it is.
    expect(issue.source).toBe('   ');
  });

  it('refuses ONCE — the value-reading passes do not re-report it as an empty condition', () => {
    expect(bothSlots('   ')).toHaveLength(2);
  });

  it('refuses it on an EDGE condition too — the third structural slot', () => {
    // The edge door refuses this at `FlowSchema.parse` since #15807; on the raw
    // input path `validateStackExpressions` walks, this pass is the gate.
    const issues = validateStackExpressions(flowWith({ edgeCondition: '   ' }));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toBe(EVALUATED_EXPRESSION_SOURCE_REQUIRED);
  });

  it('an ABSENT condition is still not a malformed one', () => {
    expect(validateStackExpressions(flowWith({}))).toHaveLength(0);
    expect(bothSlots(undefined)).toHaveLength(0);
    expect(bothSlots(null)).toHaveLength(0);
  });

  it('a non-blank condition still earns its pre-existing verdict, never the blank one', () => {
    // A shape violation is still the SHAPE refusal: the blank gate runs after
    // it and must not swallow it.
    const shaped = bothSlots(42);
    expect(shaped).toHaveLength(2);
    for (const issue of shaped) {
      expect(issue.message.startsWith(STRUCTURAL_CONDITION_SHAPE_REFUSAL)).toBe(true);
    }
    // And a source that only LOOKS empty to a trimming reader is fine.
    expect(bothSlots(' record.rating >= 4 ')).toHaveLength(0);
  });
});

describe("validateStackExpressions — a non-record entry in an object's `fields:` list (#15742)", () => {
  // `buildFieldIndex` used to cast each member inline
  // (`fields.map(f => (f as AnyRec).name)`), so an empty YAML list item —
  // which deserialises to `null` — threw `Cannot read properties of null`
  // out of the whole rule. It reads the list through `recordsOf` now, which
  // is the one place that decision is made: an array member that is not a
  // record carries no author-written name, so it is dropped WHOLE and in
  // silence, the same disposition the file's two sibling field readers
  // (`buildFieldTypeIndex`, `fieldEntries`) already had. The sweep in
  // `non-record-object-entry.test.ts` pins the absence of the throw across
  // every rule; these two arms pin what this rule does INSTEAD, which a
  // crash-only sweep cannot say.
  const stackWith = (fields: unknown[], condition: string): Record<string, unknown> => ({
    objects: [{ name: 'crm_account', fields }],
    flows: [{
      name: 'account_flow',
      nodes: [
        { id: 'start', type: 'start', config: { objectName: 'crm_account', triggerType: 'record-after-update' } },
        { id: 'check', type: 'decision', config: { condition } },
      ],
      edges: [],
    }],
  });

  it('is dropped in silence rather than thrown on, and invents no finding', () => {
    expect(validateStackExpressions(stackWith([null, { name: 'amount', type: 'number' }], 'record.amount > 0'))).toHaveLength(0);
    expect(validateStackExpressions(stackWith([undefined, { name: 'amount', type: 'number' }], 'record.amount > 0'))).toHaveLength(0);
  });

  it('still indexes the readable siblings — the junk member does not blank the index', () => {
    // The failure mode a bare `try/catch` repair would have produced: no
    // crash, and no field knowledge either, so every unknown-field finding
    // on the object silently stops being reported.
    const issues = validateStackExpressions(stackWith([null, { name: 'amount', type: 'number' }], 'record.amont > 0'));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('amount');
  });
});

/**
 * [#18550] `masterDetailCount` must refuse a `reference` carrier it cannot
 * read, rather than counting the relationship as undeclared.
 *
 * One of the measured residue sites of ruling letter E item 2 on #18095. The
 * count was `typeof ref === 'string' && ref.trim() !== ''`, which gives an
 * UNREADABLE carrier the same answer as an ABSENT one — so an object whose
 * master IS declared counted zero masters, and the `parent`-scope gate above
 * reported "declares no `master_detail` relationships" about metadata that
 * declares one. A finding about the wrong thing: the relationship is not
 * missing, its target is unreadable, and the two want different fixes.
 *
 * Absence keeps its answer: `undefined`, `null`, `''` and a whitespace-only
 * carrier all still count as no master, because none of them names an object.
 */
describe('masterDetailCount — an unreadable `reference` carrier is refused (#18550)', () => {
  const lintObject = (obj: Record<string, unknown>) => () => validateStackExpressions({ objects: [obj] });
  const detailOn = (carrier: Record<string, unknown>) => ({
    name: 'inv_line',
    fields: {
      inv: { type: 'master_detail', ...carrier },
      qty: { type: 'number', readonlyWhen: "parent.status == 'paid'" },
    },
  });

  it('control: a READABLE carrier counts as a master, so the `parent` gate stays silent', () => {
    // Without this, every refusal below could pass on a gate that had stopped
    // resolving masters at all.
    expect(lintObject(detailOn({ reference: 'inv' }))()).toHaveLength(0);
  });

  it('an OBJECT-valued carrier REFUSES — ⛔ not a "declares no master_detail" finding', () => {
    const run = lintObject(detailOn({ reference: { object: 'inv' } }));
    expect(run).toThrow(TypeError);
    expect(run).toThrow(/validate-expressions masterDetailCount/);
    expect(run).toThrow(/`reference` is an object/);
    expect(run).toThrow(/FieldSchema declares it as an optional STRING/);
  });

  it('an ARRAY-valued carrier refuses too, naming the shape it found', () => {
    expect(lintObject(detailOn({ reference: ['inv', 'inv2'] }))).toThrow(/`reference` is an array \(length 2\)/);
  });

  // ── ABSENCE: still counted as no master, still reported as the `parent`-gate
  //    finding, ⛔ never thrown on. These are the cases a mechanical
  //    throw-on-falsy sweep would break.
  it.each([
    ['undefined (the key omitted)', {}],
    ['null (`StrictField` declares it nullable)', { reference: null }],
    ["'' (names no object)", { reference: '' }],
    ['whitespace only (names no object either)', { reference: '   ' }],
  ])('absence stays a FINDING, not a throw: %s', (_label, carrier) => {
    const issues = lintObject(detailOn(carrier))();
    const parentScope = issues.filter((i) => /reads `parent`/.test(i.message));
    expect(parentScope).toHaveLength(1);
    expect(parentScope[0]!.message).toMatch(/declares no `master_detail` relationships/);
  });
});

/**
 * [#17493] (ruling A, 5651023407) — a blank string in a ledger `predicate`
 * slot, at the THIRD door: `objectstack validate`'s expression pass.
 *
 * `decision`'s `config.conditions[].expression` and `screen`'s
 * `config.fields[].visibleWhen` reported NOTHING for `''` / `'   '`: the
 * resolver skipped the blank as "not authored", so `validateStackExpressions`
 * never saw it, and a branch carrying it was never taken at run time. The
 * refusal is `predicateSlotRefusal`'s — the spec's one notion, shared with
 * `FlowSchema.parse` and `registerFlow` — so the finding leads with the same
 * published sentence the other two doors answer with.
 *
 * ⚠️ Through the CLI, `objectstack validate` meets these values first at its
 * schema step (`FlowSchema.parse` refuses them there). This pass is what
 * answers for a stack handed to `validateStackExpressions` directly, and it is
 * what these pins drive.
 */
describe('a blank string in a ledger predicate slot (#17493)', () => {
  const flowStack = (...middle: Record<string, unknown>[]) => ({
    flows: [{
      name: 'blank_flow',
      // [#22565] The variable the non-blank controls read, declared: an
      // `amount` the flow does not bind is refused as an unbound root.
      variables: [{ name: 'amount', type: 'number' }],
      nodes: [{ id: 'start', type: 'start' }, ...middle],
      edges: [],
    }],
  });
  const decision = (expression: unknown) =>
    ({ id: 'check', type: 'decision', config: { conditions: [{ label: 'Yes', expression }] } });
  const screen = (visibleWhen: unknown) =>
    ({ id: 'form', type: 'screen', config: { fields: [{ name: 'amount', type: 'number', visibleWhen }] } });
  const errorsOf = (stack: unknown) =>
    validateStackExpressions(stack as never).filter((i) => (i.severity ?? 'error') === 'error');

  describe.each(['', '   ', '\t\n '])('the blank %j', (blank) => {
    it('decision branch `config.conditions[].expression` — one error, located at node and branch', () => {
      const found = errorsOf(flowStack(decision(blank)));
      expect(found).toHaveLength(1);
      expect(found[0].severity).toBe('error');
      expect(found[0].where).toBe("flow 'blank_flow' · node 'check' (decision) decision branch expression at config.conditions[0].expression");
      expect(found[0].message.startsWith(PREDICATE_SLOT_STRING_REFUSAL)).toBe(true);
      expect(found[0].source).toBe(blank);
    });

    it('screen field `config.fields[].visibleWhen` — one error, located at node and field', () => {
      const found = errorsOf(flowStack(screen(blank)));
      expect(found).toHaveLength(1);
      expect(found[0].severity).toBe('error');
      expect(found[0].where).toBe("flow 'blank_flow' · node 'form' (screen) screen field visibleWhen at config.fields[0].visibleWhen");
      expect(found[0].message.startsWith(PREDICATE_SLOT_STRING_REFUSAL)).toBe(true);
    });
  });

  it('reaches a `decision` inside an ADR-0031 region body', () => {
    const found = errorsOf(flowStack({
      id: 'sweep', type: 'loop',
      config: { collection: ['a', 'b'], iteratorVariable: 'item', body: { nodes: [decision('   ')], edges: [] } },
    }));
    expect(found).toHaveLength(1);
    expect(found[0].where).toContain("loop 'sweep' body");
    expect(found[0].where).toContain('config.conditions[0].expression');
    expect(found[0].message.startsWith(PREDICATE_SLOT_STRING_REFUSAL)).toBe(true);
  });

  describe('CONTROLS — what this must NOT move', () => {
    it('RED CONTROL — the brace trap on the same slot still earns its own verdict, not the blank one', () => {
      const found = errorsOf(flowStack(decision('{amount} > 1')));
      expect(found).toHaveLength(1);
      expect(found[0].message.startsWith(PREDICATE_SLOT_STRING_REFUSAL)).toBe(false);
    });

    it('a non-blank predicate and an absent one report nothing', () => {
      expect(errorsOf(flowStack(decision('amount > 1')))).toHaveLength(0);
      expect(errorsOf(flowStack(screen('amount > 0')))).toHaveLength(0);
      expect(errorsOf(flowStack(screen(undefined)))).toHaveLength(0);
    });

    it('the structural `config.condition` keeps its own rule and sentence', () => {
      const found = errorsOf(flowStack({ id: 'gate', type: 'decision', config: { condition: '   ' } }));
      expect(found).toHaveLength(1);
      expect(found[0].message).toContain(EVALUATED_EXPRESSION_SOURCE_REQUIRED);
      expect(found[0].message.startsWith(PREDICATE_SLOT_STRING_REFUSAL)).toBe(false);
    });

    it("a `flow-template` slot's blank is untouched", () => {
      expect(errorsOf(flowStack({ id: 'sweep', type: 'loop', config: { collection: '   ' } }))).toHaveLength(0);
    });
  });
});

/**
 * [#19961] A `decision` branch with no `expression`, at the THIRD door:
 * `objectstack validate`'s expression pass.
 *
 * `DecisionConditionSchema` declares `expression` `z.string()`, not optional,
 * but `conditions: [{ label: 'y' }]` reported NOTHING here: the resolver skipped
 * the absent value as "not authored", and `checkDeclaredPredicate` returned
 * early on `null` / absent besides. The run then failed at the branch. The
 * ledger now marks the slot `required`, the resolver emits the absent value
 * there, and this pass refuses it through `predicateSlotRefusal` — the same
 * call, the same message, as `FlowSchema.parse` and `registerFlow`.
 *
 * The table is the one those two doors run (in `spec` and `service-automation`):
 * nothing, a blank string, a real predicate — asserted by `where`, severity and
 * the full message, read off the spec's own function.
 *
 * ⚠️ Through the CLI, `objectstack validate` meets the absent value first at
 * its schema step (`FlowSchema.parse` refuses it there, with the same message).
 * This pass is what answers for a stack handed to `validateStackExpressions`
 * directly, and it is what these pins drive.
 */
describe('a decision branch with no `expression` (#19961)', () => {
  const flowStack = (...branches: Record<string, unknown>[]) => ({
    flows: [{
      name: 'absent_flow',
      // [#22565] The variable the valid branch reads, declared — see the
      // #17493 fixture above.
      variables: [{ name: 'amount', type: 'number' }],
      nodes: [{ id: 'start', type: 'start' }, { id: 'check', type: 'decision', config: { conditions: branches } }],
      edges: [],
    }],
  });
  const errorsOf = (stack: unknown) =>
    validateStackExpressions(stack as never).filter((i) => (i.severity ?? 'error') === 'error');
  const WHERE_0 = "flow 'absent_flow' · node 'check' (decision) decision branch expression at config.conditions[0].expression";

  it.each([
    { name: 'no `expression` key — the #19961 shape', branch: { label: 'y' }, refused: true, refusedWith: undefined },
    { name: '`expression: null`', branch: { label: 'y', expression: null }, refused: true, refusedWith: null },
    { name: 'the predicate under the edge\'s spelling `condition`', branch: { label: 'y', condition: 'true' }, refused: true, refusedWith: undefined },
    { name: 'a blank string — the #17493 control', branch: { label: 'y', expression: '   ' }, refused: true, refusedWith: '   ' },
    { name: 'a real predicate — the accept control', branch: { label: 'y', expression: 'true' }, refused: false, refusedWith: undefined },
  ] as Array<{ name: string; branch: Record<string, unknown>; refused: boolean; refusedWith: unknown }>)('$name', ({ branch, refused, refusedWith }) => {
    const found = errorsOf(flowStack(branch));
    if (!refused) {
      expect(found).toHaveLength(0);
      return;
    }
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe('error');
    expect(found[0].where).toBe(WHERE_0);
    expect(found[0].message).toBe(predicateSlotRefusal(refusedWith)!.message);
    expect(found[0].message.startsWith(PREDICATE_SLOT_STRING_REFUSAL)).toBe(true);
  });

  it('names WHICH branch: an absent second branch is located at index 1, the valid first one is not', () => {
    const found = errorsOf(flowStack({ label: 'a', expression: 'amount > 1' }, { label: 'b' }));
    expect(found.map((i) => i.where)).toEqual([
      "flow 'absent_flow' · node 'check' (decision) decision branch expression at config.conditions[1].expression",
    ]);
    expect(found[0].source).toBe('');
  });

  it('CONTROL — a decision with no branch, and a screen field with no `visibleWhen`, report nothing', () => {
    expect(errorsOf({ flows: [{ name: 'f', nodes: [{ id: 'check', type: 'decision', config: {} }], edges: [] }] })).toHaveLength(0);
    expect(errorsOf(flowStack())).toHaveLength(0);
    expect(errorsOf({
      flows: [{ name: 'f', nodes: [{ id: 'form', type: 'screen', config: { fields: [{ name: 'amount', type: 'number' }] } }], edges: [] }],
    })).toHaveLength(0);
  });
});

/**
 * [#20316] What a node's executor needs its `config` to carry, at the THIRD
 * door: `objectstack validate`'s expression pass.
 *
 * A key the node's executor contract requires, left out, and a `decision`
 * branch list the executor cannot read, reported NOTHING here — the flow then
 * registered and every run that reached the node failed there, or (a branch
 * with no `label`) ran green down every out-edge. This pass now refuses them
 * through `flowNodeConfigRefusals` — the same call, the same message, as
 * `FlowSchema.parse` and `registerFlow`.
 *
 * ⚠️ Through the CLI, `objectstack validate` meets these shapes first at its
 * schema step (`FlowSchema.parse` refuses them there, with the same message).
 * This pass answers for a stack handed to `validateStackExpressions` directly,
 * and it is what these pins drive.
 */
/**
 * [#19939, stage S3] A `loop`'s (with a `body`) and a `map`'s `collection` is a
 * value slot: a CEL value envelope or an inline array. `objectstack validate`
 * refuses a `{token}` there (the value-slot judge, naming the envelope and the
 * list it must evaluate to) and a variable's bare name (the contract, naming
 * the same envelope), and reads an envelope's roots like any value slot's. A
 * body-less `loop` is the legacy flat-graph form, judged nowhere.
 */
describe('the loop and map collection is a value slot (#19939)', () => {
  const BODY = { nodes: [{ id: 'b', type: 'assignment' }], edges: [] };
  const stackWith = (node: Record<string, unknown>, variables: unknown[] = [{ name: 'rows', type: 'list' }]) => ({
    flows: [{ name: 'f', variables, nodes: [{ id: 'start', type: 'start' }, { id: 'n', ...node }], edges: [] }],
  });
  const errorsOf = (stack: unknown) =>
    validateStackExpressions(stack as never).filter((i) => (i.severity ?? 'error') === 'error');
  const POSITIONS = [
    ['loop', { body: BODY }],
    ['map', { flowName: 'child_flow' }],
  ] as const;

  it.each(POSITIONS)('%s: a `{token}` is refused, naming the envelope and the list it must evaluate to', (type, base) => {
    const found = errorsOf(stackWith({ type, config: { ...base, collection: '{rows}' } }));
    expect(found.map((i) => i.where)).toEqual([`flow 'f' · node 'n' (${type}) ${type} collection at config.collection`]);
    expect(found[0]!.message.startsWith(VALUE_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(found[0]!.message).toContain("Write `{rows}` as { dialect: 'cel', source: 'rows' }.");
    expect(found[0]!.message).toContain('`has(vars.rows) ? vars.rows : []`');
  });

  it.each(POSITIONS)('%s: a bare variable name is refused in the contract\'s words, naming that variable in an envelope', (type, base) => {
    const found = errorsOf(stackWith({ type, config: { ...base, collection: 'rows' } }));
    expect(found.map((i) => i.where)).toEqual([`flow 'f' · node 'n' (${type}) config.collection`]);
    expect(found[0]!.message).toContain("A variable's bare name, `rows`, is not one");
    expect(found[0]!.message).toContain("`{ dialect: 'cel', source: 'rows' }`");
  });

  it.each(POSITIONS)('%s: an envelope naming a declared variable, and an inline array, are clean', (type, base) => {
    expect(errorsOf(stackWith({ type, config: { ...base, collection: { dialect: 'cel', source: 'rows' } } }))).toEqual([]);
    expect(errorsOf(stackWith({ type, config: { ...base, collection: ['{rows}', 'b'] } }))).toEqual([]);
  });

  it('loop: an envelope reading a root the flow never binds is refused — the run would fault on it', () => {
    const found = errorsOf(stackWith({ type: 'loop', config: { body: BODY, collection: { dialect: 'cel', source: 'rows' } } }, []));
    expect(found.map((i) => [i.where, i.source])).toEqual([["flow 'f' · node 'n' (loop) loop collection at config.collection", 'rows']]);
    expect(found[0]!.message).toContain('`rows` is not bound in this flow\'s expression scope');
  });

  it('a body-less loop — the legacy flat-graph form — is judged nowhere: a bare name is its spelling', () => {
    expect(errorsOf(stackWith({ type: 'loop', config: { collection: 'rows' } }))).toEqual([]);
    expect(errorsOf(stackWith({ type: 'loop', config: { collection: '{rows}' } }))).toEqual([]);
  });
});

/**
 * [#19939, stage S4] A notify node's `sourceObject`, `actorId` and `payload`
 * are literals the executor reads as written: no flow computed one, so no
 * value slot is built there. `objectstack validate` refuses a `{…}` token in
 * one, and an envelope, in the contract's words (the literal's remedy, write
 * the value) — the same refusal `FlowSchema.parse`, `registerFlow` and the
 * executor's parse give, since the contract marks it read as written.
 */
describe('the notify literals are refused with the literal remedy (#19939)', () => {
  const stackWith = (config: Record<string, unknown>) => ({
    flows: [{ name: 'f', nodes: [{ id: 'start', type: 'start' }, { id: 'n', type: 'notify', config: { recipients: 'u1', title: 'T', ...config } }], edges: [] }],
  });
  const errorsOf = (stack: unknown) =>
    validateStackExpressions(stack as never).filter((i) => (i.severity ?? 'error') === 'error');
  const LITERALS = [
    ['sourceObject', (v: unknown) => ({ sourceObject: v }), 'sourceObject'],
    ['actorId', (v: unknown) => ({ actorId: v }), 'actorId'],
    ['payload', (v: unknown) => ({ payload: { who: v } }), 'payload.who'],
  ] as const;

  it.each(LITERALS)('%s: a `{…}` token is refused at the key, with the literal remedy', (_label, configOf, at) => {
    const found = errorsOf(stackWith(configOf('{record.owner}')));
    expect(found.map((i) => i.where)).toEqual([`flow 'f' · node 'n' (notify) config.${at}`]);
    expect(found[0]!.message).toContain(`refused at \`${at}\` by the notify contract:`);
    expect(found[0]!.message).toContain('a literal the executor reads as written: a single-brace token is not resolved here; write the value.');
    expect(found[0]!.message).not.toContain(VALUE_SLOT_TEMPLATE_REFUSAL);
  });

  it.each(LITERALS)('%s: an envelope is refused — nothing evaluates it there; a literal is clean', (_label, configOf, at) => {
    const found = errorsOf(stackWith(configOf({ dialect: 'cel', source: "'u' + '1'" })));
    expect(found.map((i) => i.where)).toEqual([`flow 'f' · node 'n' (notify) config.${at}`]);
    expect(found[0]!.message).toContain('a CEL value envelope is not evaluated here; write the value.');
    expect(errorsOf(stackWith(configOf('crm_case')))).toEqual([]);
  });
});

/**
 * [#19939, stage S5] An `http` node reads each key by what it is: `url` and
 * each `headers` value are text slots, `body` a value slot, and `method`,
 * `durable`, `timeoutMs` and `signingSecret` literals read as written.
 * `objectstack validate` refuses a `{…}` token at each with the spelling that
 * replaces it — except `signingSecret`, whose credential store may hold the
 * secret the run signs with, so its refusal is the executor's parse.
 */
/**
 * [#19939, stage S6] Each operand of a CRUD node's `filter` is a value slot
 * (Fork R17 → A): a CEL value envelope evaluated before the query, a query
 * placeholder the query engine resolves, or a literal. `objectstack validate`
 * refuses a flow `{…}` token at every operand position with its envelope, and
 * judges an envelope operand as CEL; a placeholder passes untouched.
 */
describe('the CRUD filter operands are value slots; the query placeholders stay (#19939, S6)', () => {
  const stackWith = (type: string, filter: unknown) => ({
    flows: [{
      name: 'f',
      variables: [{ name: 'owner_id', type: 'text', isInput: true }],
      nodes: [
        { id: 'start', type: 'start' },
        { id: 'n', type, config: { objectName: 'deal', filter, ...(type === 'update_record' ? { fields: { stage: 'x' } } : {}) } },
      ],
      edges: [],
    }],
  });
  const errorsOf = (stack: unknown) =>
    validateStackExpressions(stack as never).filter((i) => (i.severity ?? 'error') === 'error');
  const TYPES = ['get_record', 'update_record', 'delete_record'] as const;

  it.each(TYPES.flatMap((type) => [
    [type, 'a field\'s value', { owner: '{owner_id}' }, 'config.filter.owner'],
    [type, 'an operator\'s comparand', { amount: { $gte: '{owner_id}' } }, 'config.filter.amount.$gte'],
    [type, 'an `$in` element', { id: { $in: ['d1', '{owner_id}'] } }, 'config.filter.id.$in[1]'],
    [type, 'a `$or` member', { $or: [{ owner: '{owner_id}' }] }, 'config.filter.$or[0].owner'],
  ] as const))('%s — %s: a flow token is refused at `error`, at the operand, with its envelope', (type, _what, filter, at) => {
    const found = errorsOf(stackWith(type, filter));
    expect(found).toHaveLength(1);
    expect(found[0]!.where).toContain(`${type} filter operand at ${at}`);
    expect(found[0]!.message.startsWith(VALUE_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(found[0]!.message).toContain("{ dialect: 'cel', source: 'owner_id' }: an operand envelope is evaluated before the query.");
  });

  it.each(TYPES)('%s: an envelope operand, a literal and a query placeholder are clean', (type) => {
    const CEL = (source: string) => ({ dialect: 'cel', source });
    expect(errorsOf(stackWith(type, {
      owner: CEL('owner_id'), amount: { $gt: 3 }, id: { $in: [CEL('owner_id'), 'd2'] },
      creator: '{current_user_id}', due: { $lt: '{today}', $gte: '{30_days_ago}' }, status: 'open',
    }))).toEqual([]);
  });

  it.each(TYPES)('%s: an envelope operand is judged as CEL — an unbound root and a malformed envelope are refused', (type) => {
    const unbound = errorsOf(stackWith(type, { owner: { dialect: 'cel', source: 'nobody.id' } }));
    expect(unbound.map((i) => i.where)).toEqual([expect.stringContaining(`${type} filter operand at config.filter.owner`)]);
    const malformed = errorsOf(stackWith(type, { owner: { $eq: { dialect: 'cel', source: '   ' } } }));
    expect(malformed).toHaveLength(1);
    expect(malformed[0]!.where).toContain('config.filter.owner.$eq');
  });
});

describe('the http text slots, body and literals are refused with their remedies (#19939)', () => {
  const stackWith = (config: Record<string, unknown>) => ({
    flows: [{ name: 'f', nodes: [{ id: 'start', type: 'start' }, { id: 'n', type: 'http', config: { url: 'https://x.test/hook', ...config } }], edges: [] }],
  });
  const errorsOf = (stack: unknown) =>
    validateStackExpressions(stack as never).filter((i) => (i.severity ?? 'error') === 'error');

  it.each([
    ['url', { url: 'https://x.test/{id}' }, 'http url at config.url', '`https://x.test/{{ id }}`'],
    ['a headers value', { headers: { 'X-Ref': 'r-{id}' } }, 'http header at config.headers.X-Ref', '`r-{{ id }}`'],
  ] as const)('%s: a single-brace token is refused at `error` with its hole spelling', (_label, config, where, spelling) => {
    const found = errorsOf(stackWith(config));
    expect(found).toHaveLength(1);
    expect(found[0]!.where).toContain(where);
    expect(found[0]!.message.startsWith(TEXT_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(found[0]!.message).toContain(spelling);
  });

  it('body: a token is refused at `error`, located inside the literal, naming the whole-value envelope', () => {
    const found = errorsOf(stackWith({ body: { id: '{id}' } }));
    expect(found).toHaveLength(1);
    expect(found[0]!.where).toContain('http body at config.body.id');
    expect(found[0]!.message.startsWith(VALUE_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    // CONTROL: the envelope that builds the whole body is clean.
    expect(errorsOf(stackWith({ body: { dialect: 'cel', source: "{'id': 'x' + '1'}" } }))).toEqual([]);
  });

  it.each([
    ['method', { method: '{verb}' }],
    ['durable', { durable: '{flag}' }],
    ['timeoutMs', { timeoutMs: '{t}' }],
    ['headers', { headers: '{all}' }],
  ] as const)('%s (read as written): a `{…}` token is refused at the key in the contract\'s words', (key, config) => {
    const found = errorsOf(stackWith(config));
    expect(found.map((i) => i.where)).toEqual([`flow 'f' · node 'n' (http) config.${key}`]);
    expect(found[0]!.message).toContain(`refused at \`${key}\` by the http contract:`);
    expect(found[0]!.message).toMatch(/ as written[:,]/);
    expect(found[0]!.message).not.toContain(VALUE_SLOT_TEMPLATE_REFUSAL);
  });

  it('signingSecret is left to the run; the literals as written are clean', () => {
    expect(errorsOf(stackWith({ signingSecret: '{k}' }))).toEqual([]);
    expect(errorsOf(stackWith({ method: 'POST', durable: true, timeoutMs: 5000, signingSecret: 's', headers: { 'X-Kind': 'probe' } }))).toEqual([]);
  });
});

describe('a flow\'s own text slots — `successMessage` / `errorMessage` (#28054)', () => {
  const stackWith = (messages: Record<string, unknown>, endMessage?: string) => ({
    flows: [{
      name: 'enrol',
      ...messages,
      nodes: [
        { id: 'start', type: 'start' },
        ...(endMessage !== undefined ? [{ id: 'finish', type: 'end', config: { outcome: 'refused', message: endMessage } }] : []),
      ],
      edges: [],
    }],
  });
  const errorsOf = (stack: unknown) =>
    validateStackExpressions(stack as never).filter((i) => (i.severity ?? 'error') === 'error');

  it.each(['successMessage', 'errorMessage'] as const)('%s: a single-brace token is refused at `error`, as in a node text slot', (key) => {
    const text = '{enrolledCount} contacts enrolled';
    const found = errorsOf(stackWith({ [key]: text }));
    expect(found).toHaveLength(1);
    expect(found[0]!.where).toBe(`flow 'enrol' ${key}`);
    expect(found[0]!.path).toBe(`flows[0].${key}`);
    expect(found[0]!.message.startsWith(TEXT_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(found[0]!.message).toContain('`{{ enrolledCount }} contacts enrolled`');
    // The node text slot carrying the same text is refused with the same words.
    const node = errorsOf(stackWith({}, text));
    expect(node).toHaveLength(1);
    expect(node[0]!.message).toBe(found[0]!.message);
  });

  it('a hole that does not compile is refused with the compile step\'s words, as in a node text slot', () => {
    const text = 'Enrolled {{ enrolledCount + 1 }} contacts';
    const found = errorsOf(stackWith({ successMessage: text }));
    const node = errorsOf(stackWith({}, text));
    expect(found).toHaveLength(1);
    expect(node).toHaveLength(1);
    expect(found[0]!.message).toBe(node[0]!.message);
  });

  it('a well-formed template and a plain sentence are clean', () => {
    expect(errorsOf(stackWith({ successMessage: '{{ enrolledCount }} contacts enrolled', errorMessage: 'Enrolment failed.' }))).toEqual([]);
  });
});

describe('node config an executor requires (#20316)', () => {
  const stackWith = (node: Record<string, unknown>) => ({
    flows: [{ name: 'config_flow', nodes: [{ id: 'start', type: 'start' }, { id: 'n', ...node }], edges: [] }],
  });
  const errorsOf = (stack: unknown) =>
    validateStackExpressions(stack as never).filter((i) => (i.severity ?? 'error') === 'error');

  it.each([
    { type: 'loop', whole: { collection: ['a', 'b'], body: { nodes: [{ id: 'b', type: 'assignment' }], edges: [] } }, key: 'collection' },
    { type: 'map', whole: { collection: ['a', 'b'], flowName: 'child_flow' }, key: 'collection' },
    { type: 'get_record', whole: { objectName: 'account' }, key: 'objectName' },
    { type: 'http', whole: { url: 'https://example.com/hook' }, key: 'url' },
    { type: 'subflow', whole: { flowName: 'child_flow' }, key: 'flowName' },
  ] as Array<{ type: string; whole: Record<string, unknown>; key: string }>)('$type without `$key` is refused; with it, nothing is', ({ type, whole, key }) => {
    expect(errorsOf(stackWith({ type, config: whole }))).toHaveLength(0);
    const authored = { ...whole };
    delete authored[key];
    const found = errorsOf(stackWith({ type, config: authored }));
    expect(found.map((i) => [i.where, i.message, i.source])).toEqual([
      [`flow 'config_flow' · node 'n' (${type}) config.${key}`, flowNodeConfigRefusals(type, authored)[0].message, ''],
    ]);
  });

  it('a decision branch with no `label` is refused at the label; its labelled twin is not', () => {
    const found = errorsOf(stackWith({ type: 'decision', config: { conditions: [{ expression: 'true' }] } }));
    expect(found.map((i) => [i.where, i.message])).toEqual([[
      "flow 'config_flow' · node 'n' (decision) config.conditions[0].label",
      flowNodeConfigRefusals('decision', { conditions: [{ expression: 'true' }] })[0].message,
    ]]);
    expect(errorsOf(stackWith({ type: 'decision', config: { conditions: [{ label: 'y', expression: 'true' }] } }))).toHaveLength(0);
  });

  it('a decision branch that is a bare string is refused once, as a branch', () => {
    const found = errorsOf(stackWith({ type: 'decision', config: { conditions: ['true'] } }));
    expect(found.map((i) => i.where)).toEqual(["flow 'config_flow' · node 'n' (decision) config.conditions[0]"]);
  });

  it('a `script` with no `function` is ONE finding, the callable check\'s — it reads the pre-conversion spellings this pass may be handed', () => {
    const found = errorsOf(stackWith({ type: 'script', config: {} }));
    expect(found.map((i) => i.where)).toEqual(["flow 'config_flow' · node 'n' (script) callable"]);
    expect(errorsOf(stackWith({ type: 'script', config: { functionName: 'recalc_totals' } }))).toHaveLength(0);
  });

  it('a `script` key its contract does not declare is still refused — only the `functionName` alias is the callable check\'s', () => {
    const config = { function: 'recalc_totals', bogusKey: 1 };
    expect(errorsOf(stackWith({ type: 'script', config })).map((i) => [i.where, i.message, i.source])).toEqual([
      ["flow 'config_flow' · node 'n' (script) config.bogusKey", flowNodeConfigRefusals('script', config)[0].message, ''],
    ]);
    // On a raw alias source the judge names `functionName` and `bogusKey`; the
    // pass hands the first to the callable check and keeps the second.
    const aliased = { functionName: 'recalc_totals', bogusKey: 1 };
    expect(flowNodeConfigRefusals('script', aliased).map((r) => r.path).sort()).toEqual(['bogusKey', 'functionName']);
    expect(errorsOf(stackWith({ type: 'script', config: aliased })).map((i) => i.where)).toEqual([
      "flow 'config_flow' · node 'n' (script) config.bogusKey",
    ]);
  });
});

/**
 * [#20078] A field-level predicate that reads THROUGH a reference field is
 * refused at authoring, with the repair that is true for the root it reads.
 *
 * The field level is never hydrated (ObjectQL `rule-validator.ts`), so a
 * reference there holds the related record's bare id and every read through it
 * faults: since ADR-0137 D2 the two field-rule slots then REFUSE the write,
 * and since #22402 so does an option's `visibleWhen` on the write path.
 * `packages/objectql/src/engine-field-predicate-fault.test.ts` pins that
 * runtime half end to end; this block pins the authoring half.
 *
 * Every fixture goes through `specValid` — the rule is `input: 'parsed'`, and
 * this is a verdict on a predicate's VALUE, so the stack it is asked about
 * must be one the schema accepts outright, not merely one without an
 * `unrecognized_keys` issue.
 */
describe('field-level predicates refuse a read THROUGH a reference (#20078)', () => {
  const account = {
    name: 'trav_account',
    label: 'Account',
    fields: {
      name: { type: 'text', label: 'Name' },
      tier: { type: 'text', label: 'Tier' },
      region: { type: 'lookup', label: 'Region', reference: 'trav_region' },
    },
  };
  const region = { name: 'trav_region', label: 'Region', fields: { code: { type: 'text', label: 'Code' } } };
  const order = (fields: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    name: 'trav_order',
    label: 'Order',
    fields: {
      account: { type: 'lookup', label: 'Account', reference: 'trav_account' },
      owner: { type: 'user', label: 'Owner' },
      status: { type: 'text', label: 'Status' },
      ship_to: { type: 'address', label: 'Ship to' },
      ...fields,
    },
    ...extra,
  });
  const errorsOf = (...objects: Array<Record<string, unknown>>) =>
    validateStackExpressions(specValid({ objects: [account, region, ...objects] }))
      .filter((i) => (i.severity ?? 'error') === 'error');

  const premium = (visibleWhen: string) => ({
    type: 'select',
    label: 'Plan',
    options: [{ value: 'basic', label: 'Basic' }, { value: 'premium', label: 'Premium', visibleWhen }],
  });

  describe.each([
    {
      slot: 'requiredWhen',
      fields: { po_number: { type: 'text', label: 'PO', requiredWhen: "record.account.tier == 'enterprise'" } },
      where: "object 'trav_order' · field 'po_number' requiredWhen",
      consequence: 'REFUSES every write',
    },
    {
      slot: 'readonlyWhen',
      fields: { discount: { type: 'number', label: 'Discount', readonlyWhen: "record.account.tier == 'gold'" } },
      where: "object 'trav_order' · field 'discount' readonlyWhen",
      consequence: 'REFUSES every update',
    },
    {
      slot: 'option visibleWhen',
      fields: { plan: premium("record.account.tier == 'enterprise'") },
      where: "object 'trav_order' · field 'plan' option 'premium' visibleWhen",
      consequence: 'The server REFUSES every write by an acting user that picks this option',
    },
  ])('$slot reading `record.account.tier`', ({ slot, fields, where, consequence }) => {
    it('is ONE error, located at the slot, naming the slot, the reference and the related field', () => {
      const found = errorsOf(order(fields));
      expect(found).toHaveLength(1);
      expect(found[0].where).toBe(where);
      expect(found[0].message.startsWith(`\`${slot}\` reads \`tier\` through \`record.account\`, a \`lookup\` field`))
        .toBe(true);
    });

    it("carries this slot's consequence and the `validations[]` `script` prescription", () => {
      const [issue] = errorsOf(order(fields));
      expect(issue.message).toContain(consequence);
      // Every server slot now refuses a faulting predicate (ADR-0137 D2): no
      // slot's consequence may still describe an admission.
      expect(issue.message).not.toMatch(/fail-OPEN|is admitted|never enforced/);
      expect(issue.message).toContain('Express the check as a `validations[]` `script` rule');
    });
  });

  it('names every related field read through the same reference, and one error per reference', () => {
    const found = errorsOf(order({
      po_number: { type: 'text', label: 'PO', requiredWhen: "record.account.tier == 'x' && record.account.name != '' && record.owner.email != ''" },
    }));
    expect(found.map((i) => i.message.slice(0, i.message.indexOf(', a `')))).toEqual([
      '`requiredWhen` reads `name`, `tier` through `record.account`',
      // `user` is a reference type too — its target is fixed by the type.
      '`requiredWhen` reads `email` through `record.owner`',
    ]);
  });

  it('refuses the null-safe spellings too — they read through the reference all the same', () => {
    for (const source of ["has(record.account.tier)", "record.account['tier'] == 'x'"]) {
      const found = errorsOf(order({ po_number: { type: 'text', label: 'PO', requiredWhen: source } }));
      expect(found, source).toHaveLength(1);
      expect(found[0].message, source).toContain('through `record.account`');
    }
  });

  it('`previous` — refused, and NOT sent to a `validations[]` rule, which does not hydrate it either', () => {
    const found = errorsOf(order({
      discount: { type: 'number', label: 'Discount', readonlyWhen: "previous.account.tier == 'gold'" },
    }));
    expect(found).toHaveLength(1);
    expect(found[0].message.startsWith('`readonlyWhen` reads `tier` through `previous.account`')).toBe(true);
    expect(found[0].message).not.toContain('Express the check as a `validations[]`');
    expect(found[0].message).toContain('read a column this object declares');
  });

  describe('`parent` — judged against the MASTER object, and repaired on the master', () => {
    const line = (predicate: string) => ({
      name: 'trav_order_line',
      label: 'Order Line',
      fields: {
        trav_order: { type: 'master_detail', label: 'Order', reference: 'trav_order' },
        qty: { type: 'number', label: 'Qty', required: true, defaultValue: 1, requiredWhen: predicate },
      },
    });

    it('a read through a reference the master declares is refused, naming the master', () => {
      const found = errorsOf(order({}), line("parent.account.tier == 'gold'"));
      expect(found).toHaveLength(1);
      expect(found[0].where).toBe("object 'trav_order_line' · field 'qty' requiredWhen");
      expect(found[0].message.startsWith('`requiredWhen` reads `tier` through `parent.account`')).toBe(true);
      expect(found[0].message).toContain("Read a column 'trav_order' declares");
      expect(found[0].message).not.toContain('Express the check as a `validations[]`');
    });

    it("CONTROL — the master's own column is not a traversal", () => {
      expect(errorsOf(order({}), line("parent.status == 'closed'"))).toHaveLength(0);
    });
  });

  describe('CONTROLS — what this must NOT refuse', () => {
    it.each([
      ['an own column', "record.status == 'submitted'"],
      ['the reference compared as a value (its id)', "record.account == 'acc_1'"],
      ['the reference tested for empty', 'record.account != null'],
      ['an object-valued field that is not a reference', "record.ship_to.city == 'Paris'"],
      ['`previous` reading an own column', "previous.status == 'draft'"],
    ])('%s — `%s` on requiredWhen, readonlyWhen and an option', (_label, source) => {
      expect(errorsOf(order({
        po_number: { type: 'text', label: 'PO', requiredWhen: source },
        discount: { type: 'number', label: 'Discount', readonlyWhen: source },
        plan: premium(source),
      }))).toHaveLength(0);
    });

    it('`current_user` in an option — the grant check and the position test are not record traversals', () => {
      expect(errorsOf(order({
        plan: premium("current_user.can('trav_order', 'edit') && 'admin' in current_user.positions"),
      }))).toHaveLength(0);
    });

    it('the SAME traversal inside a `validations[]` `script` rule passes — that seam hydrates one hop', () => {
      // `account` required: an optional one is refused for the hop itself (#41833).
      expect(errorsOf(order(
        { po_number: { type: 'text', label: 'PO' }, account: { type: 'lookup', label: 'Account', reference: 'trav_account', required: true } },
        {
          validations: [{
            name: 'enterprise_needs_po',
            type: 'script',
            message: 'Enterprise orders need a PO number',
            condition: "record.account.tier == 'enterprise' && record.po_number == ''",
          }],
        },
      ))).toHaveLength(0);
    });
  });
});

/**
 * [#22227] `settledWhen` — a `date` / `datetime` deadline's settle predicate
 * (objectui#11815 ruling D) — joins the field-rule family on the `visibleWhen`
 * side, and this authoring gate judges it exactly as it judges `visibleWhen`:
 * the `record`-scoped check (it parses, it reads `record.<field>`, the field
 * exists) plus the root verdict, over `record` alone (#41514). The spec half —
 * the type set, and `settledWhen` without `dueLike: true` — is pinned in the
 * spec's `field-due-like.test.ts`.
 *
 * The SCOPE NAMES are pinned as measured, not invented: the console binds the
 * row on screen as `record`, and neither `previous` nor `parent`, which the
 * family's other slots bind (#41514); `today()` is a stdlib FUNCTION available in every CEL env, not a
 * scope name; and `value` is no root at all at this surface, so it reads as a
 * bare field reference.
 */
describe('[#22227] settledWhen — the deadline settle predicate in the field-rule family', () => {
  const WHERE = "object 'showcase_task' · field 'due_date' settledWhen";
  const stackWith = (settledWhen: unknown) => ({
    objects: [{
      name: 'showcase_task',
      fields: {
        status: { type: 'select', options: [{ label: 'Done', value: 'done' }] },
        done: { type: 'boolean' },
        due_date: { type: 'date', dueLike: true, settledWhen },
      },
    }],
  });
  const at = (issues: ExprIssue[]) => issues.filter((i) => i.where === WHERE);
  const errorsAt = (issues: ExprIssue[]) => at(issues).filter((i) => (i.severity ?? 'error') === 'error');

  it('control: a record-scoped predicate over a declared field earns no finding', () => {
    expect(at(validateStackExpressions(stackWith("record.status == 'done'")))).toEqual([]);
    expect(at(validateStackExpressions(stackWith('record.done == true')))).toEqual([]);
  });

  it('refuses a settledWhen that does not parse', () => {
    const errors = errorsAt(validateStackExpressions(stackWith("record.status == 'done' &&")));
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]!.source).toBe("record.status == 'done' &&");
  });

  it('refuses a bare field reference — the slot is `record`-scoped, like its siblings', () => {
    const errors = errorsAt(validateStackExpressions(stackWith("status == 'done'")));
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toMatch(/`status`/);
  });

  it('refuses a read of a field the object does not declare', () => {
    const errors = errorsAt(validateStackExpressions(stackWith("record.state == 'done'")));
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toMatch(/`state`/);
  });

  describe('the scope names the gate gives the family — pinned as measured', () => {
    it.each([
      ['parent', "parent.status == 'done'", /keep a copy of it in a field of this object/],
      ['parent', 'has(parent.status)', /keep a copy of it in a field of this object/],
      ['parent', "record.status == 'done' || parent.status == 'done'", /Where the rest of the condition settles it by itself, drop only that part/],
      ['parent', "parent.status == 'done' || record.status == 'done'", /Where the rest of the condition settles it by itself, drop only that part/],
      ['parent', "record.done ? true : parent.status == 'done'", /Where the rest of the condition settles it by itself, drop only that part/],
      ['previous', "previous.status == 'done'", /read the row in its place, as `record\.<field>`/],
      ['previous', 'previous == null', /read the row in its place, as `record\.<field>`/],
    ])('[#41514] refuses `%s`, which no screen binds here: %s', (root, source, fix) => {
      const errors = errorsAt(validateStackExpressions(stackWith(source)));
      expect(errors).toHaveLength(1);
      expect(errors[0]!.source).toBe(source);
      expect(errors[0]!.message.startsWith(`\`settledWhen\` reads \`${root}\`, but a deadline's settle condition binds only \`record\``)).toBe(true);
      expect(errors[0]!.message).toMatch(fix);
    });

    it('[#41514] the family\'s other slots keep both roots, on the same field', () => {
      expect([...FIELD_RULE_BOUND_ROOTS]).toEqual(['record', 'previous', 'parent']);
      for (const slot of ['visibleWhen', 'readonlyWhen', 'requiredWhen', 'uiReadonlyWhen']) {
        for (const root of ['parent', 'previous']) {
          expect(fieldRuleRootIssue(slot, `${root}.status == 'done'`), `${slot} ${root}`).toBeNull();
        }
      }
    });

    it('[#41514] no message for this slot offers `previous` or `parent`', () => {
      for (const root of ['current_user', 'input', 'app']) {
        expect(fieldRuleRootIssue('settledWhen', `${root}.x == 'done'`)!.message, root).not.toMatch(/`previous`|`parent`/);
        expect(fieldRuleRootIssue('visibleWhen', `${root}.x == 'done'`)!.message, root).toMatch(/plus `previous`, and `parent`/);
      }
    });

    it('[#41514] refuses it on a field an object extension adds', () => {
      const issues = validateStackExpressions({
        ...stackWith("record.status == 'done'"),
        objectExtensions: [{ extend: 'showcase_task', fields: { remind: { type: 'date', dueLike: true, settledWhen: "parent.status == 'done'" } } }],
      });
      expect(issues.map((i) => i.message.slice(0, 29))).toEqual(['`settledWhen` reads `parent`,']);
    });

    it('refuses `current_user` with the family\'s root verdict, naming this slot', () => {
      const errors = errorsAt(validateStackExpressions(stackWith("'admin' in current_user.positions")));
      expect(errors).toHaveLength(1);
      expect(errors[0]!.message).toMatch(/^`settledWhen` reads `current_user`/);
    });

    it('`today()` is a stdlib function, not a scope name — it applies', () => {
      const errors = errorsAt(validateStackExpressions(stackWith('record.done == true || today() > timestamp("2020-01-01T00:00:00Z")')));
      expect(errors).toEqual([]);
    });

    it('`value` is no scope name here — it reads as a bare field reference and is refused', () => {
      const errors = errorsAt(validateStackExpressions(stackWith('value == true')));
      expect(errors).toHaveLength(1);
      expect(errors[0]!.message).toMatch(/`value`/);
    });
  });

  it('the object save door judges the slot too — the same pass, at the same position', () => {
    const errors = errorsAt(runStackExpressionPasses(stackWith("status == 'done'"), { runtimeWriteType: 'object' }));
    expect(errors).toHaveLength(1);
  });

  it('the server-side gates stay off it, as for `visibleWhen`: no `parent` gate on an object with no master', () => {
    // The root verdict refuses `parent` itself; the `parent` GATE (an
    // object without exactly one master_detail) belongs to the two write-path
    // slots only, and this slot has no write path.
    const issues = at(validateStackExpressions(stackWith("parent.status == 'paid'")));
    expect(issues.filter((i) => /master_detail/.test(i.message))).toEqual([]);
  });
});

// [#34451] A flow VALUE envelope (`update_record` / `create_record` `fields.*`,
// `assignment` values) is typed with the object the run binds as `record`, for
// the date-text verdict family alone: `timestamp(record.<date field>)` checks
// clean as CEL and faults on the `YYYY-MM-DD` text on every run. The engine's
// `registerFlow` refuses the same set (service-automation's
// `assignment-value-envelope.test.ts`).
describe('validateStackExpressions — flow value envelopes take the date-text family (#34451)', () => {
  const LOAN = {
    name: 'library_loan',
    fields: {
      borrow_date: { type: 'date' },
      due_date: { type: 'date' },
      picked_up_at: { type: 'datetime' },
      title: { type: 'text' },
    },
  };
  const MEASURED = "isoDate(timestamp(record.borrow_date) + duration('168h'))";
  type Slot = 'update_record' | 'create_record' | 'assignment';
  const envelope = (source: string) => ({ dialect: 'cel', source });
  const nodeFor = (slot: Slot, source: string) =>
    slot === 'assignment'
      ? { id: 'n1', type: 'assignment', config: { assignments: { due: envelope(source) } } }
      : {
        id: 'n1', type: slot,
        config: {
          objectName: 'library_loan',
          ...(slot === 'update_record' ? { filter: { id: envelope('record.id') } } : {}),
          fields: { due_date: envelope(source) },
        },
      };
  const stackWith = (slot: Slot, source: string, start: Record<string, unknown> = {
    objectName: 'library_loan', triggerType: 'record-after-update',
  }) => ({
    objects: [LOAN],
    flows: [{
      name: 'loan_due',
      nodes: [{ id: 'start', type: 'start', config: start }, nodeFor(slot, source), { id: 'end', type: 'end' }],
      edges: [{ id: 'e1', source: 'start', target: 'n1' }, { id: 'e2', source: 'n1', target: 'end' }],
    }],
  });
  const SLOT_KEY: Record<Slot, string> = {
    update_record: 'config.fields.due_date',
    create_record: 'config.fields.due_date',
    assignment: 'config.assignments.due',
  };

  it.each(['update_record', 'create_record', 'assignment'] as const)(
    'refuses timestamp() over a date field in %s, alone or inside + duration(), naming the addDays shift',
    (slot) => {
      for (const source of [MEASURED, 'timestamp(record.borrow_date)']) {
        const issues = validateStackExpressions(stackWith(slot, source));
        expect(issues.map((i) => [i.severity, i.path]), source).toEqual([['error', `flows[0].nodes[1].${SLOT_KEY[slot]}`]]);
        expect(issues[0].message).toContain('`timestamp(record.borrow_date)`');
        expect(issues[0].message).toContain('`isoDate(addDays(record.borrow_date, N))`');
      }
    },
  );

  it('types a time-relative flow\'s envelope with the swept object', () => {
    const issues = validateStackExpressions(stackWith('update_record', MEASURED, {
      schedule: '0 * * * *', timeRelative: { object: 'library_loan', dateField: 'due_date', offsetDays: 1 },
    }));
    expect(issues.filter((i) => /isoDate\(addDays\(record\.borrow_date, N\)\)/.test(i.message))).toHaveLength(1);
  });

  it('a sweep\'s refusal names the rewrite under its own entrance (ruling 7023700548)', () => {
    const issues = validateStackExpressions(stackWith('update_record', MEASURED, {
      schedule: '0 * * * *', timeRelative: { object: 'library_loan', dateField: 'due_date', offsetDays: 1 },
    }));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('This flow has its own record trigger or time-relative sweep, which hands it a row');
  });

  it('CONTROL: a datetime field in the same envelope, and the taught shift, stay clean', () => {
    for (const source of ["isoDate(timestamp(record.picked_up_at) + duration('168h'))", 'isoDate(addDays(record.borrow_date, 7))']) {
      expect(validateStackExpressions(stackWith('update_record', source)), source).toEqual([]);
    }
  });

  it('CONTROL: only the date-text family reaches the envelope — a text field in arithmetic stays silent here', () => {
    // A flow condition over the same object gets the type-mismatch verdict; the envelope does not.
    expect(validateStackExpressions(stackWith('update_record', 'record.title * 2'))).toEqual([]);
    expect(validateStackExpressions(stackWith('update_record', 'record.due_date + 1'))).toEqual([]);
  });

  // The stand-downs: the typing holds only where the run's `record` IS a row
  // of the typed object — a record-triggered flow or a sweep of it — and the
  // flow binds no `record` of its own. Each CONTROL carries the refused source.
  const REFUSED = 'timestamp(record.borrow_date)';

  it('CONTROL: an inbound hook (api) start is not typed — zero findings', () => {
    for (const slot of ['update_record', 'create_record', 'assignment'] as const) {
      expect(validateStackExpressions(stackWith(slot, REFUSED, { objectName: 'library_loan', triggerType: 'api', secretRef: 'LOAN_HOOK_SECRET' })), slot).toEqual([]);
    }
  });

  // No entrance of these hands the run a record, so the existing unbound-root
  // refusal (#22565) already names every `record.` read in them — the bare
  // `record.borrow_date` read included. The CONTROL is that `timestamp()` over
  // it adds nothing: the findings are the bare read's, one for one.
  it.each([
    ['a start with no trigger (started by hand)', { objectName: 'library_loan' }],
    ['a schedule', { objectName: 'library_loan', schedule: '0 * * * *' }],
  ])('CONTROL: %s is not typed — no finding beyond the bare read\'s', (_label, start) => {
    for (const slot of ['update_record', 'create_record', 'assignment'] as const) {
      const shape = (source: string) => validateStackExpressions(stackWith(slot, source, start))
        .map((i) => [i.severity, i.path, i.message.replace(/record\.borrow_date|borrow_date/g, 'X')]);
      const refused = shape(REFUSED);
      expect(refused, slot).toEqual(shape('record.borrow_date'));
      expect(refused.some(([, , m]) => /addDays/.test(String(m))), slot).toBe(false);
    }
  });

  it('CONTROL: a child flow a parent starts through `subflow` is not typed — zero findings', () => {
    const stack = stackWith('update_record', REFUSED, { objectName: 'library_loan' });
    stack.flows[0] = { ...stack.flows[0], name: 'loan_due_child' };
    stack.flows.push({
      name: 'loan_due_parent',
      nodes: [
        { id: 'start', type: 'start', config: { objectName: 'library_loan', triggerType: 'record-after-update' } },
        { id: 'call', type: 'subflow', config: { flowName: 'loan_due_child' } } as never,
        { id: 'end', type: 'end' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'end' }],
    });
    expect(validateStackExpressions(stack)).toEqual([]);
  });

  // [ruling 7023700548] A flow with its OWN record trigger stays refused when a
  // parent also starts it (its trigger hands it the typed row on every run it
  // starts), and the refusal names the rewrite; the same flow with no trigger
  // of its own is not typed. The parent is record-triggered on another object
  // whose `borrow_date` is a datetime.
  it.each([
    ['subflow', { flowName: 'loan_due_child' }],
    ['map', { flowName: 'loan_due_child', collection: envelope('[record]'), itemObject: 'event' }],
  ])('a record-triggered child a parent also starts through `%s` stays refused, naming the rewrite', (type, config) => {
    const childWith = (start: Record<string, unknown>) => {
      const stack = stackWith('update_record', REFUSED, start);
      stack.objects.push({ name: 'event', fields: { borrow_date: { type: 'datetime' } } } as never);
      stack.flows[0] = { ...stack.flows[0], name: 'loan_due_child' };
      stack.flows.push({
        name: 'event_parent',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'event', triggerType: 'record-after-update' } },
          { id: 'call', type, config } as never,
          { id: 'end', type: 'end' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'end' }],
      });
      return validateStackExpressions(stack);
    };
    const issues = childWith({ objectName: 'library_loan', triggerType: 'record-after-update' });
    expect(issues.map((i) => [i.severity, i.path])).toEqual([['error', 'flows[0].nodes[1].config.fields.due_date']]);
    expect(issues[0].message).toContain('`isoDate(addDays(record.borrow_date, N))`');
    expect(issues[0].message).toContain('move them into a child flow with no trigger of its own');
    // CONTROL: the same child with no trigger of its own is not typed.
    expect(childWith({ objectName: 'library_loan' }).filter((i) => /addDays|no trigger of its own/.test(i.message))).toEqual([]);
  });

  it('CONTROL: a record-triggered flow that declares a `record` variable is not typed — zero findings', () => {
    for (const slot of ['update_record', 'create_record', 'assignment'] as const) {
      const stack = stackWith(slot, REFUSED);
      stack.flows[0] = { ...stack.flows[0], variables: [{ name: 'record', type: 'object' }] } as never;
      expect(validateStackExpressions(stack), slot).toEqual([]);
    }
  });

  // A binder node placed between the start and the slot node.
  const withBinder = (stack: ReturnType<typeof stackWith>, binder: Record<string, unknown>) => {
    const flow = stack.flows[0];
    stack.flows[0] = {
      ...flow,
      nodes: [flow.nodes[0], binder as never, ...flow.nodes.slice(1)],
      edges: [
        { id: 'e0', source: 'start', target: String(binder.id) },
        { id: 'e1', source: String(binder.id), target: 'n1' },
        flow.edges[1],
      ],
    };
    return stack;
  };
  const region = () => ({ nodes: [{ id: 'inner', type: 'assignment', config: { assignments: { note: envelope('1') } } }], edges: [] });
  // Every row of the binder check other than shape 1 of `assignment`, each binding `record`.
  // The legacy assignment shapes evaluate nothing, so they bind a literal.
  const RECORD_BINDERS: ReadonlyArray<[string, Record<string, unknown>]> = [
    ['a get_record outputVariable', { id: 'fetch', type: 'get_record', config: { objectName: 'library_loan', limit: 1, outputVariable: 'record' } }],
    ['a loop iteratorVariable', { id: 'each', type: 'loop', config: { collection: envelope('[1]'), iteratorVariable: 'record', body: region() } }],
    ['a loop indexVariable', { id: 'each', type: 'loop', config: { collection: envelope('[1]'), iteratorVariable: 'row', indexVariable: 'record', body: region() } }],
    ['a try_catch errorVariable', { id: 'guard', type: 'try_catch', config: { errorVariable: 'record', try: region(), catch: { nodes: [{ id: 'inner2', type: 'assignment', config: { assignments: { note: envelope('2') } } }], edges: [] } } }],
    ['a node id', { id: 'record', type: 'assignment', config: { assignments: { note: envelope('1') } } }],
    ['an assignment, shape 2 (array entries)', { id: 'rebind', type: 'assignment', config: { assignments: [{ variable: 'record', value: 'rebound' }] } }],
    ['an assignment, shape 3 (no wrapper)', { id: 'rebind', type: 'assignment', config: { record: 'rebound' } }],
  ];

  it.each(RECORD_BINDERS)('CONTROL: a record-triggered flow binding `record` through %s is not typed — zero findings', (_label, binder) => {
    expect(validateStackExpressions(withBinder(stackWith('update_record', REFUSED), binder))).toEqual([]);
  });

  // `previous`: the envelope reads it too, and a node rebinds it the same way.
  // A DECLARED `previous` does not: `seedRunVariables` sets it over the
  // declaration, so the declared row stays typed.
  const PREVIOUS_REFUSED = 'timestamp(previous.borrow_date)';
  it('reads through `previous` are refused on a record-triggered flow', () => {
    const issues = validateStackExpressions(stackWith('update_record', PREVIOUS_REFUSED));
    expect(issues.map((i) => [i.severity, i.path])).toEqual([['error', 'flows[0].nodes[1].config.fields.due_date']]);
  });

  it.each([
    ['a get_record outputVariable', { id: 'fetch', type: 'get_record', config: { objectName: 'library_loan', limit: 1, outputVariable: 'previous' } }],
    ['an assignment that builds it', { id: 'rebind', type: 'assignment', config: { assignments: { previous: envelope('{"borrow_date": "2026-01-01T00:00:00Z"}') } } }],
  ])('CONTROL: a record-triggered flow binding `previous` through %s is not typed — zero findings', (_label, binder) => {
    expect(validateStackExpressions(withBinder(stackWith('update_record', PREVIOUS_REFUSED), binder))).toEqual([]);
  });

  it('a DECLARED `previous` variable does not stand the typing down — the seed sets `previous` over it', () => {
    const stack = stackWith('update_record', PREVIOUS_REFUSED);
    stack.flows[0] = { ...stack.flows[0], variables: [{ name: 'previous', type: 'object' }] } as never;
    expect(validateStackExpressions(stack).map((i) => i.path)).toEqual(['flows[0].nodes[1].config.fields.due_date']);
  });

  it('refuses a date field subtracted from another in an envelope (date-text-arithmetic)', () => {
    const issues = validateStackExpressions(stackWith('update_record', 'record.due_date - record.borrow_date'));
    expect(issues.map((i) => [i.severity, i.path])).toEqual([['error', 'flows[0].nodes[1].config.fields.due_date']]);
  });

  it('CONTROL: a sweep whose start names another object than the swept one is not typed — zero findings', () => {
    const stack = stackWith('update_record', REFUSED, {
      objectName: 'archive_loan', schedule: '0 * * * *', timeRelative: { object: 'library_loan', dateField: 'due_date', offsetDays: 1 },
    });
    stack.objects.push({ ...LOAN, name: 'archive_loan' });
    expect(validateStackExpressions(stack)).toEqual([]);
  });

  it('CONTROL: a record-triggered flow whose assignment assigns `record` is not typed — zero findings', () => {
    for (const slot of ['update_record', 'create_record', 'assignment'] as const) {
      const stack = stackWith(slot, REFUSED);
      const flow = stack.flows[0];
      stack.flows[0] = {
        ...flow,
        nodes: [
          flow.nodes[0],
          { id: 'rebind', type: 'assignment', config: { assignments: { record: envelope('{"borrow_date": "2026-01-01"}') } } } as never,
          ...flow.nodes.slice(1),
        ],
        edges: [
          { id: 'e0', source: 'start', target: 'rebind' },
          { id: 'e1', source: 'rebind', target: 'n1' },
          flow.edges[1],
        ],
      };
      expect(validateStackExpressions(stack), slot).toEqual([]);
    }
  });
});

// [#39107] The write door of a flow value envelope (ruling 7340768551, option
// B): a macro over a date read (`[record.due_date].exists(d, …)`) no longer
// stands the date-text check down, so a value that faults on every row where
// the macro answers true is refused here — `objectstack validate` and the
// runtime publish gate both run this pass. `registerFlow` loads a flow stored
// with one and logs it (service-automation's `flow-registration-checks.test.ts`).
describe('validateStackExpressions — a macro over a date read no longer hides a date-text fault in a flow value envelope (#39107)', () => {
  const LOAN = {
    name: 'library_loan',
    fields: {
      title: { type: 'text' },
      borrow_date: { type: 'date' },
      due_date: { type: 'date' },
      picked_up_at: { type: 'datetime' },
    },
  };
  const FIELD_TYPES = { title: 'text', borrow_date: 'date', due_date: 'date', picked_up_at: 'datetime' };
  const stackWith = (source: string) => ({
    objects: [LOAN],
    flows: [{
      name: 'loan_due',
      nodes: [
        { id: 'start', type: 'start', config: { objectName: 'library_loan', triggerType: 'record-after-update' } },
        { id: 'n1', type: 'assignment', config: { assignments: { due: { dialect: 'cel', source } } } },
        { id: 'end', type: 'end' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'n1' }, { id: 'e2', source: 'n1', target: 'end' }],
    }],
  });
  /** The formula judge's answer at this door, for the code the finding is served under. */
  const atWriteDoor = (source: string) => validateExpression(
    'value', { dialect: 'cel', source }, { fieldTypes: FIELD_TYPES, flowValueEnvelope: true, flowValueEnvelopeWriteDoor: true },
  );

  it.each([
    ["[record.due_date].exists(d, d > '2026-01-01') ? isoDate(record.picked_up_at) : 'x'", 'date-text-call-value-run-may-fail'],
    ["[record.due_date].exists(d, d > '2026-01-01') && record.due_date - record.borrow_date > duration('1h')", 'date-text-arithmetic-value-run-may-fail'],
  ])('refuses %s, under the expression rule id, as %s', (source, code) => {
    const judged = atWriteDoor(source);
    expect(judged.errors.map((e) => e.code)).toEqual([code]);
    const issues = validateStackExpressions(stackWith(source));
    expect(issues.map((i) => [i.severity, i.path])).toEqual([['error', 'flows[0].nodes[1].config.assignments.due']]);
    expect(issues[0].message).toContain(`${ASSIGNMENT_VALUE_ENVELOPE_REFUSAL} ${judged.errors[0].message}`);
    const stack = stackWith(source);
    const findings = runAuthoringRules('build', { normalized: stack, parsed: stack } as never)
      .filter((f) => f.message.includes(judged.errors[0].message));
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[EXPRESSION_INVALID, 'error']]);
  });

  it('CONTROL: the macro alone, and the value with the taught date() parse, stay clean at this door', () => {
    for (const source of [
      "[record.due_date].exists(d, d > '2026-01-01') ? 'late' : 'x'",
      "[record.due_date].exists(d, d > '2026-01-01') ? isoDate(date(record.picked_up_at)) : 'x'",
    ]) {
      expect(validateStackExpressions(stackWith(source)), source).toEqual([]);
    }
  });
});

// [#34662] A flow CONDITION (start, edge, `decision` branch) reads the run's
// row through `record.<field>` / `previous.<field>` as well as through the
// flattened bare name, and the date-text family judged only the bare name:
// `timestamp(record.borrow_date) < now()` got zero findings and fails every
// run on the `YYYY-MM-DD` text, while `timestamp(borrow_date) < now()` was
// refused. The root read now takes the same finding, under the same rule.
describe('validateStackExpressions — a flow condition\'s record. / previous. read takes the date-text family (#34662)', () => {
  const LOAN = {
    name: 'library_loan',
    fields: { borrow_date: { type: 'date' }, picked_up_at: { type: 'datetime' } },
  };
  type Site = 'start' | 'edge' | 'decision';
  const stackWith = (site: Site, condition: string) => ({
    objects: [LOAN],
    flows: [{
      name: 'loan_overdue',
      nodes: [
        {
          id: 'start', type: 'start',
          config: { objectName: 'library_loan', triggerType: 'record-after-update', ...(site === 'start' ? { condition } : {}) },
        },
        ...(site === 'decision'
          ? [{ id: 'gate', type: 'decision', config: { conditions: [{ label: 'Overdue', expression: condition }] } }]
          : []),
        { id: 'end', type: 'end' },
      ],
      edges: site === 'decision'
        ? [{ id: 'e1', source: 'start', target: 'gate' }, { id: 'e2', source: 'gate', target: 'end' }]
        : [{ id: 'e1', source: 'start', target: 'end', ...(site === 'edge' ? { condition } : {}) }],
    }],
  });
  const dateTextOf = (issues: ExprIssue[]) => issues.filter((i) => /is a date field, and the runtime holds/.test(i.message));

  it.each(['start', 'edge', 'decision'] as const)(
    'refuses timestamp() over a date field through record. and previous. in a %s condition, as its bare name is',
    (site) => {
      const bare = dateTextOf(validateStackExpressions(stackWith(site, 'timestamp(borrow_date) < now()')));
      expect(bare.map((i) => i.severity)).toEqual(['error']);
      for (const root of ['record', 'previous']) {
        const source = `timestamp(${root}.borrow_date) < now()`;
        const issues = validateStackExpressions(stackWith(site, source));
        expect(issues.map((i) => [i.severity, i.path ?? i.where]), source).toEqual([['error', bare[0].path ?? bare[0].where]]);
        expect(issues[0].message).toContain(`\`timestamp(${root}.borrow_date)\` — \`${root}.borrow_date\` is a date field`);
        expect(issues[0].message).toContain(`\`isoDate(addDays(${root}.borrow_date, N))\``);
      }
    },
  );

  it('reports it under the expression rule id, as the bare name is', () => {
    for (const source of ['timestamp(borrow_date) < now()', 'timestamp(record.borrow_date) < now()', 'timestamp(previous.borrow_date) < now()']) {
      const stack = stackWith('start', source);
      // The minimal fixture draws other rules' findings (region shape, sharing); this one's is the date text's.
      const findings = runAuthoringRules('build', { normalized: stack, parsed: stack } as never)
        .filter((f) => /is a date field, and the runtime holds/.test(f.message));
      expect(findings.map((f) => [f.rule, f.severity]), source).toEqual([[EXPRESSION_INVALID, 'error']]);
    }
  });

  it('takes the run-may-fail sentence where the run is not proven to hold the row, as the bare name does', () => {
    // No trigger: the start names the object but no entrance binds its row, so no outcome is declared.
    const untriggered = (condition: string) => {
      const stack = stackWith('start', condition);
      const start = stack.flows[0].nodes[0] as { config: Record<string, unknown> };
      delete start.config.triggerType;
      return stack;
    };
    for (const read of ['borrow_date', 'record.borrow_date', 'previous.borrow_date']) {
      const issues = dateTextOf(validateStackExpressions(untriggered(`timestamp(${read}) < now()`)));
      expect(issues.map((i) => i.severity), read).toEqual(['error']);
      expect(issues[0].message, read).toContain(`this faults wherever \`${read}\` holds that text when the condition runs`);
    }
  });

  it('CONTROL: a datetime field under timestamp() stays clean through either root', () => {
    for (const site of ['start', 'edge', 'decision'] as const) {
      for (const root of ['record', 'previous']) {
        const source = `timestamp(${root}.picked_up_at) < now()`;
        expect(validateStackExpressions(stackWith(site, source)), `${site}: ${source}`).toEqual([]);
      }
    }
  });
});

// [#34946] A flow CONDITION reads the run's row through `record.<field>` /
// `previous.<field>` as well as through the flattened bare name, and the
// date-arithmetic verdict judged only the bare name: `record.due_date + 1 > 5`
// got zero findings and fails every run on the `YYYY-MM-DD` text, while
// `due_date + 1 > 5` was refused. The root read now takes the same finding,
// at the same path and severity, under the same rule.
describe('validateStackExpressions — a flow condition\'s record. / previous. read takes the date-arithmetic verdict (#34946)', () => {
  const LOAN = {
    name: 'library_loan',
    fields: { due_date: { type: 'date', required: true }, picked_up_at: { type: 'datetime', required: true } },
  };
  type Site = 'start' | 'edge' | 'decision';
  const stackWith = (site: Site, condition: string) => ({
    objects: [LOAN],
    flows: [{
      name: 'loan_due',
      nodes: [
        {
          id: 'start', type: 'start',
          config: { objectName: 'library_loan', triggerType: 'record-after-update', ...(site === 'start' ? { condition } : {}) },
        },
        ...(site === 'decision'
          ? [{ id: 'gate', type: 'decision', config: { conditions: [{ label: 'Due', expression: condition }] } }]
          : []),
        { id: 'end', type: 'end' },
      ],
      edges: site === 'decision'
        ? [{ id: 'e1', source: 'start', target: 'gate' }, { id: 'e2', source: 'gate', target: 'end' }]
        : [{ id: 'e1', source: 'start', target: 'end', ...(site === 'edge' ? { condition } : {}) }],
    }],
  });
  const at = (issues: ExprIssue[]) => issues.map((i) => [i.severity, i.path ?? i.where]);

  it.each(['start', 'edge', 'decision'] as const)(
    'refuses date arithmetic on a date field through record. and previous. in a %s condition, as its bare name is',
    (site) => {
      const bare = validateStackExpressions(stackWith(site, 'due_date + 1 > 5'));
      expect(at(bare)).toHaveLength(1);
      expect(bare[0].severity).toBe('error');
      expect(bare[0].message.startsWith('date arithmetic `google.protobuf.Timestamp + int` — `due_date` is a date')).toBe(true);
      for (const root of ['record', 'previous']) {
        const source = `${root}.due_date + 1 > 5`;
        const issues = validateStackExpressions(stackWith(site, source));
        expect(at(issues), source).toEqual(at(bare));
        expect(issues[0].message, source).toBe(bare[0].message.replace('`due_date`', `\`${root}.due_date\``));
      }
    },
  );

  it('reports it under the expression rule id, as the bare name is', () => {
    for (const source of ['due_date + 1 > 5', 'record.due_date + 1 > 5', 'previous.due_date + 1 > 5']) {
      const stack = stackWith('start', source);
      // The minimal fixture draws other rules' findings (region shape, sharing); this one's is the date arithmetic's.
      const findings = runAuthoringRules('build', { normalized: stack, parsed: stack } as never)
        .filter((f) => /^date arithmetic/.test(f.message));
      expect(findings.map((f) => [f.rule, f.severity]), source).toEqual([[EXPRESSION_INVALID, 'error']]);
    }
  });

  it('CONTROL: a datetime field\'s root reads take exactly the bare name\'s finding', () => {
    for (const site of ['start', 'edge', 'decision'] as const) {
      const bare = validateStackExpressions(stackWith(site, 'picked_up_at + 1 > 5'));
      for (const root of ['record', 'previous']) {
        const source = `${root}.picked_up_at + 1 > 5`;
        const issues = validateStackExpressions(stackWith(site, source));
        expect(at(issues), `${site}: ${source}`).toEqual(at(bare));
        expect(issues.map((i) => i.message), `${site}: ${source}`)
          .toEqual(bare.map((i) => i.message.replace('`picked_up_at`', `\`${root}.picked_up_at\``)));
      }
    }
  });

  it('CONTROL: an ordering against today() stays clean, and timestamp() over the date keeps its one date-text finding', () => {
    for (const site of ['start', 'edge', 'decision'] as const) {
      for (const root of ['record', 'previous']) {
        expect(validateStackExpressions(stackWith(site, `${root}.due_date < today()`)), `${site}: ${root}`).toEqual([]);
        const dateText = validateStackExpressions(stackWith(site, `timestamp(${root}.due_date) < now()`));
        expect(dateText.map((i) => i.severity), `${site}: ${root}`).toEqual(['error']);
        expect(dateText[0].message).toContain(`\`timestamp(${root}.due_date)\` — \`${root}.due_date\` is a date field`);
      }
    }
  });
});

// [#36377] A flow CONDITION that orders the BARE date name against a text
// literal before it does arithmetic on the field's `record.` / `previous.`
// read got zero findings, while its all-bare and all-root spellings were
// refused, and it fails every run on the `YYYY-MM-DD` text. It now takes the
// all-root spelling's finding, at the same path and severity.
describe('validateStackExpressions — a bare date ordering before date arithmetic on a record. / previous. read is refused (#36377)', () => {
  const LOAN = {
    name: 'library_loan',
    fields: { due_date: { type: 'date', required: true }, picked_up_at: { type: 'datetime', required: true } },
  };
  type Site = 'start' | 'edge' | 'decision';
  const stackWith = (site: Site, condition: string) => ({
    objects: [LOAN],
    flows: [{
      name: 'loan_due',
      nodes: [
        {
          id: 'start', type: 'start',
          config: { objectName: 'library_loan', triggerType: 'record-after-update', ...(site === 'start' ? { condition } : {}) },
        },
        ...(site === 'decision'
          ? [{ id: 'gate', type: 'decision', config: { conditions: [{ label: 'Due', expression: condition }] } }]
          : []),
        { id: 'end', type: 'end' },
      ],
      edges: site === 'decision'
        ? [{ id: 'e1', source: 'start', target: 'gate' }, { id: 'e2', source: 'gate', target: 'end' }]
        : [{ id: 'e1', source: 'start', target: 'end', ...(site === 'edge' ? { condition } : {}) }],
    }],
  });
  const shape = (issues: ExprIssue[]) => issues.map((i) => [i.severity, i.path ?? i.where, i.message]);

  it.each(['start', 'edge', 'decision'] as const)(
    'refuses the mixed spelling in a %s condition with the all-root spelling\'s finding',
    (site) => {
      for (const [root, field, op] of [
        ['record', 'due_date', '+ 1'], ['previous', 'due_date', '- 7'], ['record', 'picked_up_at', '+ 1'],
      ] as const) {
        const allRoot = validateStackExpressions(stackWith(site, `${root}.${field} > "2026-01-01" && ${root}.${field} ${op} > 5`));
        expect(allRoot.map((i) => i.severity), `${site}: ${root}.${field}`).toEqual(['error']);
        const mixed = `${field} > "2026-01-01" && ${root}.${field} ${op} > 5`;
        expect(shape(validateStackExpressions(stackWith(site, mixed))), `${site}: ${mixed}`).toEqual(shape(allRoot));
      }
    },
  );

  it('CONTROL: the same bare ordering before an ordering of the root read against today() stays clean', () => {
    for (const site of ['start', 'edge', 'decision'] as const) {
      expect(validateStackExpressions(stackWith(site, 'due_date > "2026-01-01" && record.due_date < today()')), site).toEqual([]);
    }
  });
});

// [#38135] A flow CONDITION that compares a date field with `addDays(today(), N)`
// (or `addMonths`, `date(…)`, `timestamp(…)`) has always been clean here, and the
// runtime now evaluates it the way it evaluates the `today()` comparison, so it
// stays clean: this door is unchanged by that fix, at all three sites.
describe('validateStackExpressions — a date field compared with a Timestamp-returning call stays clean (#38135)', () => {
  const LOAN = { name: 'library_loan', fields: { due_date: { type: 'date', required: true } } };
  const stackWith = (site: 'start' | 'edge' | 'decision', condition: string) => ({
    objects: [LOAN],
    flows: [{
      name: 'loan_due',
      nodes: [
        {
          id: 'start', type: 'start',
          config: { objectName: 'library_loan', triggerType: 'record-after-update', ...(site === 'start' ? { condition } : {}) },
        },
        ...(site === 'decision'
          ? [{ id: 'gate', type: 'decision', config: { conditions: [{ label: 'Due', expression: condition }] } }]
          : []),
        { id: 'end', type: 'end' },
      ],
      edges: site === 'decision'
        ? [{ id: 'e1', source: 'start', target: 'gate' }, { id: 'e2', source: 'gate', target: 'end' }]
        : [{ id: 'e1', source: 'start', target: 'end', ...(site === 'edge' ? { condition } : {}) }],
    }],
  });

  it.each(['start', 'edge', 'decision'] as const)('accepts the spellings in a %s condition with no finding', (site) => {
    for (const condition of [
      'record.due_date < addDays(today(), 30)',
      'due_date > "2026-01-01" && addDays(today(), 30) > record.due_date',
      'record.due_date == addDays(today(), 1)',
      'record.due_date >= addMonths(today(), 1)',
      'record.due_date == date("2026-06-21")',
      'record.due_date < today()',
    ]) {
      expect(validateStackExpressions(stackWith(site, condition)), `${site}: ${condition}`).toEqual([]);
    }
  });
});

/**
 * [ADR-0113 D1, as amended] A `required` field's own `visibleWhen` decides its
 * requirement on the write, and a predicate the server cannot evaluate counts
 * as SHOWN — the field keeps the unconditional `required` it had before. Two
 * shapes the author can see at build time leave the field required where the
 * form hides it, so both are WARNINGS (never refusals): a read through a
 * reference field, and `storage.notNull` beside the pair. The roots the server
 * cannot bind are already refused for every field `visibleWhen`
 * (`FIELD_RULE_BOUND_ROOTS`), so no second warning is drawn for them.
 * `packages/objectql/src/engine-required-when-shown.test.ts` pins the runtime.
 */
describe('a `required` field\'s `visibleWhen` the server cannot use to lift the requirement (ADR-0113 D1)', () => {
  const account = {
    name: 'rws_account',
    label: 'Account',
    fields: { name: { type: 'text', label: 'Name' }, tier: { type: 'text', label: 'Tier' } },
  };
  const order = (fields: Record<string, unknown>) => ({
    name: 'rws_order',
    label: 'Order',
    fields: {
      account: { type: 'lookup', label: 'Account', reference: 'rws_account' },
      status: { type: 'text', label: 'Status' },
      ...fields,
    },
  });
  const run = (...objects: Array<Record<string, unknown>>) =>
    validateStackExpressions(specValid({ objects: [account, ...objects] }));
  const at = (issues: ReturnType<typeof run>, where: string) => issues.filter((i) => i.where === where);
  const WHERE = "object 'rws_order' · field 'po_number' visibleWhen";

  it('warns on a read through a reference, naming the counts-as-shown consequence', () => {
    const issues = at(run(order({
      po_number: { type: 'text', label: 'PO', required: true, visibleWhen: "record.account.tier == 'enterprise'" },
    })), WHERE);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('warning');
    expect(issues[0].message.startsWith('`visibleWhen` reads `tier` through `record.account`, a `lookup` field')).toBe(true);
    expect(issues[0].message).toContain('counts as SHOWN (ADR-0113 D1)');
  });

  it('draws nothing for the same read on a field that is not required — display only', () => {
    expect(at(run(order({
      po_number: { type: 'text', label: 'PO', visibleWhen: "record.account.tier == 'enterprise'" },
    })), WHERE)).toEqual([]);
  });

  it('draws nothing for a required field whose predicate reads its own columns', () => {
    expect(at(run(order({
      po_number: { type: 'text', label: 'PO', required: true, visibleWhen: "record.status == 'sent'" },
    })), WHERE)).toEqual([]);
  });

  it('warns on `storage.notNull` beside `required` + `visibleWhen` — and the parse still accepts it', () => {
    const issues = at(run(order({
      po_number: { type: 'text', label: 'PO', required: true, storage: { notNull: true }, visibleWhen: "record.status == 'sent'" },
    })), WHERE);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('warning');
    expect(issues[0].message).toContain('`storage.notNull: true`');
  });

  // A formula the predicate reads draws a warning only when the form cannot
  // compute it (ADR-0113 D1, as amended): one the form computes is judged on the
  // same value the server judges, and nothing is warned. A formula the write path
  // cannot compute either (a hop, `label()`, `can`, at any depth) keeps the field
  // required on every write; one only the form cannot (`os`) the server computes.
  it('draws nothing when the predicate reads a formula the form computes: the form and the server agree', () => {
    expect(at(run(order({
      amount: { type: 'number', label: 'Amount' },
      risk: { type: 'formula', label: 'Risk', expression: "record.amount > 100 ? 'high' : 'low'", returnType: 'text' },
      po_number: { type: 'text', label: 'PO', required: true, visibleWhen: "record.risk == 'high'" },
    })), WHERE)).toEqual([]);
  });

  it('draws nothing for a formula over the acting user: both sides compute it for a signed-in writer', () => {
    expect(at(run(order({
      mine: { type: 'formula', label: 'Mine', expression: "current_user.id == 'u1'", returnType: 'boolean' },
      po_number: { type: 'text', label: 'PO', required: true, visibleWhen: 'record.mine' },
    })), WHERE)).toEqual([]);
  });

  it('warns when a formula it reads reads through a reference, at any depth, and names the chain', () => {
    const issues = at(run(order({
      tier_name: { type: 'formula', label: 'Tier', expression: 'record.account.tier', returnType: 'text' },
      risk: { type: 'formula', label: 'Risk', expression: "record.tier_name == 'gold' ? 'high' : 'low'", returnType: 'text' },
      po_number: { type: 'text', label: 'PO', required: true, visibleWhen: "record.risk == 'high'" },
    })), WHERE);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('warning');
    expect(issues[0].message.startsWith(
      "Field 'po_number' is `required`, and its `visibleWhen` reads a formula field the form cannot compute",
    )).toBe(true);
    expect(issues[0].message).toContain("'risk' reads the formula 'tier_name', which reads through 'account'");
    expect(issues[0].message).toContain('counts the field as SHOWN on every write');
    // The form's half holds for a form that holds a formula plan; a check without one can still part.
    expect(issues[0].message).toContain('A form that computes the object\'s formulas shows the field and keeps it required');
    expect(issues[0].message).toContain('a check that holds no formula plan');
    // Never the retired plain-arm sentence, which contradicted the arm it now rides with.
    expect(issues[0].message).not.toContain('The form computes the same formula');
  });

  it('…when a formula it reads calls label()', () => {
    const issues = at(run(order({
      stage: { type: 'select', label: 'Stage', options: [{ value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }] },
      stage_label: { type: 'formula', label: 'Stage label', expression: 'label(record.stage)', returnType: 'text' },
      po_number: { type: 'text', label: 'PO', required: true, visibleWhen: "record.stage_label == 'Won'" },
    })), WHERE);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain("'stage_label' calls label()");
  });

  it('…when a formula it reads calls current_user.can(), naming the write that computes it', () => {
    const issues = at(run(order({
      can_edit: { type: 'formula', label: 'Can edit', expression: "current_user.can('rws_account', 'edit')", returnType: 'boolean' },
      po_number: { type: 'text', label: 'PO', required: true, visibleWhen: 'record.can_edit' },
    })), WHERE);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain("'can_edit' calls current_user.can()");
    expect(issues[0].message).toContain('a write that picks a permission-gated option');
  });

  it('…when a formula it reads reads `os`: the server computes it and can waive what the form demands', () => {
    const issues = at(run(order({
      org_flag: { type: 'formula', label: 'Org', expression: "os.org.id == 'acme' ? 'y' : 'n'", returnType: 'text' },
      flagged: { type: 'formula', label: 'Flagged', expression: "record.org_flag == 'y'", returnType: 'boolean' },
      po_number: { type: 'text', label: 'PO', required: true, visibleWhen: 'record.flagged' },
    })), WHERE);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain("'flagged' reads the formula 'org_flag', which reads `os`, which the server computes");
    expect(issues[0].message).toContain('can waive the field on a record where the form still demands it');
    expect(issues[0].message).not.toContain('counts the field as SHOWN');
  });

  it('names only the formulas the form cannot compute when the predicate reads several', () => {
    const issues = at(run(order({
      amount: { type: 'number', label: 'Amount' },
      risk: { type: 'formula', label: 'Risk', expression: "record.amount > 100 ? 'high' : 'low'", returnType: 'text' },
      tier_name: { type: 'formula', label: 'Tier', expression: 'record.account.tier', returnType: 'text' },
      po_number: { type: 'text', label: 'PO', required: true, visibleWhen: "record.risk == 'high' && record.tier_name == 'gold'" },
    })), WHERE);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain("'tier_name' reads through 'account'");
    expect(issues[0].message).not.toContain("'risk'");
  });

  it('…and never says the server can waive a field a write-path mark keeps required', () => {
    const issues = at(run(order({
      tier_name: { type: 'formula', label: 'Tier', expression: 'record.account.tier', returnType: 'text' },
      org_flag: { type: 'formula', label: 'Org', expression: "os.org.id == 'acme'", returnType: 'boolean' },
      po_number: { type: 'text', label: 'PO', required: true, visibleWhen: "record.tier_name == 'gold' || record.org_flag" },
    })), WHERE);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('counts the field as SHOWN on every write');
    expect(issues[0].message).toContain("'org_flag' reads `os`: the form cannot compute that either");
    expect(issues[0].message).not.toContain('can waive the field');
  });

  it('draws no formula warning on a field that is not required', () => {
    expect(at(run(order({
      amount: { type: 'number', label: 'Amount' },
      risk: { type: 'formula', label: 'Risk', expression: "record.amount > 100 ? 'high' : 'low'", returnType: 'text' },
      po_number: { type: 'text', label: 'PO', visibleWhen: "record.risk == 'high'" },
    })), WHERE)).toEqual([]);
  });
});

/**
 * [#46194] An operator on an optional read (`record.?a > 1`) is refused at
 * every condition and formula site; the refusal names the plain read behind its
 * guard and a default, never only the engine's overload text. The two flow
 * sites are in `validate-expressions.flow-null-guards.test.ts`.
 */
describe('an operator on an optional read names both ways out at every site (#46194)', () => {
  const stackWith = (over: { object?: Record<string, unknown>; fields?: Record<string, unknown>; stack?: Record<string, unknown> }) => ({
    objects: [{
      name: 'qa_order',
      fields: { a: { type: 'number' }, b: { type: 'json' }, r: { type: 'lookup', reference: 'qa_order', required: true }, n: { type: 'text', required: true }, ...over.fields },
      ...over.object,
    }],
    ...over.stack,
  });
  const SITES: Array<[string, (source: string) => Record<string, unknown>]> = [
    ['a validation rule', (condition) => stackWith({ object: { validations: [{ type: 'script', name: 'r', message: 'm', severity: 'error', condition }] } })],
    ['a hook', (condition) => stackWith({ stack: { hooks: [{ name: 'h', object: 'qa_order', events: ['afterUpdate'], condition, handler: () => undefined }] } })],
    ['a field `visibleWhen`', (visibleWhen) => stackWith({ fields: { t: { type: 'text', visibleWhen } } })],
    ['a field `requiredWhen`', (requiredWhen) => stackWith({ fields: { t: { type: 'text', requiredWhen } } })],
    ['a formula field', (expression) => stackWith({ fields: { t: { type: 'formula', returnType: 'boolean', expression } } })],
    ['an action `visible`', (visible) => stackWith({ stack: { actions: [{ name: 'go', label: 'Go', type: 'script', objectName: 'qa_order', target: 'x', visible }] } })],
  ];
  const errorsOf = (stack: Record<string, unknown>) =>
    validateStackExpressions(stack).filter((i) => i.severity === 'error').map((i) => i.message);

  it.each(SITES)('%s', (site, at) => {
    for (const source of ['record.?a > 1', '1 < record.?a', 'has(record.a) && record.a != null && record.?a > 1']) {
      const messages = errorsOf(at(source));
      expect(messages.length, source).toBeGreaterThan(0);
      for (const message of messages) {
        expect(message, source).toContain(site === 'a formula field' && message.startsWith('invalid CEL')
          ? '`has(record.a) && record.a != null ? (…) : <default>`' : '`has(record.a) && record.a != null && (…)`');
        expect(message, source).toMatch(/`coalesce\(record\.(\?a\.orValue\(null\)|a), <default>\)`/);
        expect(message, source).not.toContain("Guard it with '!= null'");
      }
    }
    const nested = errorsOf(at('record.?b.?c > 1'));
    expect(nested.length).toBeGreaterThan(0);
    expect(nested[0]).toContain('`has(record.b) && has(record.b.c) && record.b.c != null ');
    expect(nested[0]).toContain('`coalesce(record.?b.?c.orValue(null), <default>)`');
    // [#46878] The default leaves a stored null, so a site with the null guard refuses it.
    const nullGuarded = ['a validation rule', 'a hook', 'a field `requiredWhen`'].includes(site);
    expect(errorsOf(at('record.?a.orValue(0) > 1')).length).toBe(nullGuarded ? 1 : 0);
    // CONTROL: the ways out are clean where they are prescribed.
    for (const source of ['coalesce(record.a, 0) > 1', 'coalesce(record.?a.orValue(null), 0) > 1', 'has(record.a) && record.a != null && (record.a > 1)', 'coalesce(record.?b.?c.orValue(null), 0) > 1', 'has(record.b) && has(record.b.c) && record.b.c != null && (record.b.c > 1)']) {
      expect(errorsOf(at(source)), source).toEqual([]);
    }
  });

  it('a formula that returns a number is told a ternary, and what it is told is clean', () => {
    const at = (expression: string) => stackWith({ fields: { t: { type: 'formula', returnType: 'number', expression } } });
    const messages = errorsOf(at('record.?a * 2'));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('`has(record.a) && record.a != null ? (…) : <default>`');
    for (const source of ['has(record.a) && record.a != null ? (record.a * 2) : 0', 'coalesce(record.?a.orValue(null), 0) * 2']) {
      expect(errorsOf(at(source)), source).toEqual([]);
    }
  });

  it('a read through a required reference is told what a validation rule and a formula accept', () => {
    const rule = SITES[0]![1];
    const formula = SITES[4]![1];
    expect(errorsOf(rule('record.?r.n == 1'))[0]).toContain('`record.r.n != null && (…)`');
    expect(errorsOf(rule("record.r.n != null && (record.r.n == 'x')"))).toEqual([]);
    expect(errorsOf(formula('record.?r.n == 1'))[0]).toContain('`record.r.n != null ? (…) : <default>`');
    expect(errorsOf(formula("record.r.n != null ? (record.r.n == 'x') : false"))).toEqual([]);
    for (const at of [rule, formula]) expect(errorsOf(at("coalesce(record.?r.n.orValue(null), '') == 'x'"))).toEqual([]);
  });

  it('a sharing rule names the plain read alone: its condition compiles to a query filter', () => {
    const at = (condition: string) => stackWith({ stack: { sharingRules: [{ name: 's', object: 'qa_order', type: 'criteria', condition }] } });
    const messages = errorsOf(at('record.?a > 1'));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('`record.a != null && (…)`');
    expect(messages[0]).not.toContain('orValue');
    expect(errorsOf(at('record.a != null && (record.a > 1)'))).toEqual([]);
    // A nested read does not become a filter in either spelling, so neither is named.
    expect(errorsOf(at('record.?b.?c > 1'))[0]).toContain('it does not compile with the plain read either');
  });
});
