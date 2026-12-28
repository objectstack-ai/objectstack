// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #19542 — the six write doors that dispatched NOTHING, under the ADR-0049
 * ruling 「declared ⇒ honoured; not honourable ⇒ retired」. FIVE are wired
 * here; `skill` stays outside the door BY DESIGN (ruling `5791822697` on
 * #19527) and has its own block, whose pins hold it absent rather than
 * describing it.
 *
 * ## The state this closes
 *
 * `DEFAULT_METADATA_TYPE_REGISTRY` declares `action`, `hook`, `report`,
 * `skill`, `email_template` and `mapping` with `allowRuntimeCreate: true` —
 * Studio, REST `/meta` and an MCP/AI author may all mint one at runtime.
 * Measured on `origin/main` before this card: no rule declared any of the six
 * in `runtimeTypes`, so the gate filtered them out before it ever consulted
 * `TYPE_TO_STACK_KEY` and a write of any of them built no snapshot and ran no
 * rule at all. `action` and `hook` already HAD their stack-key rows; the two
 * absences were consistent rather than contradictory, which is exactly why CI
 * was green and the declaration was hollow anyway.
 *
 * ## Why this file exists rather than a diff
 *
 * The ruling carried its own NOT MEASURED item forward unchanged — 「whether a
 * wired rule fires on a real write」 — and made acceptance behavioural: a
 * `surfaces` / `runtimeTypes` field that merely changed is not the deliverable.
 * So every WIRED type below has BOTH legs through the real door: a write the
 * rule must judge IS judged, and a good write of the same type passes. The
 * `seed: 'data'` note in `runtime-gate.ts` records what a file like this
 * refuses to let happen — a mapping onto a collection nothing reads keeps every
 * gate green and reports `rulesRun` while running on nothing.
 *
 * ## ⚠️ `skill` is the fourth of group A, and it is NOT wired — by design
 *
 * Its bridge resolves into two collections the door does not carry (and a
 * third limb, plugin-registered tools, no snapshot can carry), so on the
 * shipped corpus a GOOD skill write would not pass clean. An earlier revision
 * crossed it and pinned that false advisory green; the at-tier review called
 * pinning a measured falsehood the defect, and it was right. The reading was
 * then ruled (`5791822697` on #19527, letter B): cross-item reference
 * resolution belongs to the whole-stack rule, so `ai-skill-tool-unresolved` is
 * an `os validate` / `os lint` / `os build` verdict and this door never emits
 * it. Its block below holds both halves of the wiring ABSENT, pins that the
 * door gives no tool-reference verdict while the whole-stack rule still does,
 * and keeps the reason executable.
 *
 * ## ⚠️ Two of the five wired types are SILENT, on purpose, and that is pinned
 *
 * `email_template` and `mapping` bridge through `lintLivenessProperties`, which
 * is LEDGER-DRIVEN and `continue`s on an empty warn map. Both ledgers carry 0
 * warn keys and the ruling dispatched ⛔ no ledger-population work («the empty
 * warn maps stay empty until a real property needs a row — zero pull, the
 * wiring is the whole deliverable»). So for those two the honest reading is
 * "the rule is dispatched and judges nothing today", and the zero carries a LIT
 * CONTROL on the same instrument in the same process so it can never be
 * confused with a broken dispatch or an unreadable ledger. ⚠️ Their wiring is
 * proved by a TABLE PIN rather than a door reading — the size of that proof is
 * stated where those cases are, and it is why the string assertion in the
 * first block is load-bearing rather than decorative.
 *
 * [#25189] `email_template` is silent only for the liveness bridge now. Its
 * writes also cross `validateEmailTemplateHolePlacements`, whose own door test
 * (`validate-email-template-hole-placements.test.ts`) refuses a written
 * template through `runRuntimeAuthoringRules`, so a wrong stack key for that
 * type goes red there too. For `mapping` the table pin is still all there is.
 */
import { describe, expect, it } from 'vitest';

import { getMetadataTypeSchema } from '@objectstack/spec/kernel';

import { AUTHORING_COMMANDS, AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { lintLivenessProperties } from './lint-liveness-properties.js';
import { REFERENCE_INTEGRITY_RULES, validateReferenceIntegrity } from './reference-integrity-suite.js';
import {
  buildRuntimeWriteSnapshots,
  runRuntimeAuthoringRules,
  runtimeAuthoringRulesFor,
  runtimeGatedTypes,
  stackKeyForType,
  type RuntimeStackContext,
} from './runtime-gate.js';

/**
 * The types this card WIRES, in the ruling's own grouping order.
 *
 * Group A is THREE, not the ruling's four: `skill` stays outside the door by
 * design (ruling `5791822697` on #19527) and has its own describe block below,
 * whose pins hold it absent. ⛔ Adding it back here ships the false advisory
 * those pins record — and carrying `actions` / `tools` in
 * `RuntimeStackContext` would not make it true: that widening was ruled out,
 * and the plugin-registered limb stays invisible to any snapshot.
 */
const GROUP_A = ['action', 'hook', 'report'] as const;
const GROUP_C = ['email_template', 'mapping'] as const;

/**
 * The resolution universe every case is judged against — the two collections a
 * per-write snapshot actually carries, with the field types and dimension names
 * the cases below ask about.
 */
const OBJECTS = [
  {
    name: 'acme_invoice',
    label: 'Invoice',
    sharingModel: 'private',
    fields: {
      status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
      issued_on: { type: 'date', label: 'Issued' },
      total: { type: 'currency', label: 'Total' },
      done: { type: 'boolean', label: 'Done' },
    },
    // An OBJECT-level AI-exposed action. It rides in on `objects`, which is
    // the ONLY limb of `collectToolUniverse` a per-write snapshot supplies —
    // the half that made the `skill` crossing look safe until the stack-level
    // case was measured. See the `skill` block below.
    actions: [
      {
        name: 'acme_ping',
        label: 'Ping',
        type: 'script',
        target: 'ping',
        ai: { exposed: true, description: 'Ping the invoice.' },
      },
    ],
  },
];

const DATASETS = [
  {
    name: 'acme_invoice_metrics',
    label: 'Invoice Metrics',
    object: 'acme_invoice',
    dimensions: [{ name: 'status', label: 'Status', field: 'status', type: 'string' }],
    measures: [{ name: 'total_sum', label: 'Total', aggregate: 'sum', field: 'total' }],
  },
];

const CONTEXT = { objects: OBJECTS, datasets: DATASETS };

const ruleIds = (findings: readonly { rule: string }[]) => findings.map((f) => f.rule);
const dump = (r: { errors: readonly unknown[]; advisories: readonly unknown[] }) =>
  JSON.stringify({ errors: r.errors, advisories: r.advisories });

// ─────────────────────────────────────────────────────────────────────────────

describe('#19542 — the five wired doors are declared, mapped and reachable', () => {
  it.each([...GROUP_A, ...GROUP_C])('`%s` dispatches at least one rule and maps to a stack key', (type) => {
    // Three halves, because any one of them alone is the "looks wired,
    // enforces nothing" state: the type is gated, some rule runs for it, and
    // the gate can build a snapshot for it. Without the mapping the gate finds
    // the rules, builds no snapshot and returns clean.
    expect(runtimeGatedTypes()).toContain(type);
    expect(runtimeAuthoringRulesFor(type).length, `no rule declares '${type}'`).toBeGreaterThan(0);
    expect(stackKeyForType(type)).not.toBeNull();
  });

  it('each stack key is the collection the crossed rules actually read', () => {
    // The `seed: 'data'` failure, asked directly: a mapping is only worth
    // anything when it names the key the rule opens on.
    expect(stackKeyForType('action')).toBe('actions');
    expect(stackKeyForType('hook')).toBe('hooks');
    expect(stackKeyForType('report')).toBe('reports');
    // ⭐ These two are the WHOLE proof that group C's wiring is right — see the
    // note over that block. Their rules judge nothing at this door, so no
    // behavioural case can tell `'mappings'` from a `'mapping'` typo; ablating
    // either key reds exactly this assertion and nothing else.
    expect(stackKeyForType('email_template')).toBe('emailTemplates');
    expect(stackKeyForType('mapping')).toBe('mappings');
    // `skill` is held out — asserted absent in its own block, not here.
  });

  it('the written item really lands in that collection', () => {
    // Proven through the door rather than off the table: a finding pathed
    // `reports[0]…` can only come from a snapshot whose `reports` holds this
    // write.
    const result = runRuntimeAuthoringRules({
      type: 'report',
      item: { name: 'acme_report', label: 'R', dataset: 'no_such_dataset' },
      context: CONTEXT,
    });
    expect(result.errors.map((f) => f.path)).toContain('reports[0].dataset');
  });
});

// ─── Group A · `action` ──────────────────────────────────────────────────────

describe('#19542 — the `action` door (validateStackExpressions)', () => {
  const action = (over: Record<string, unknown> = {}) => ({
    name: 'acme_close',
    label: 'Close',
    objectName: 'acme_invoice',
    type: 'script',
    target: 'close',
    ...over,
  });

  it('⭐ LIT — an action whose `visible` CEL does not parse is REFUSED', () => {
    const result = runRuntimeAuthoringRules({
      type: 'action',
      item: action({ visible: 'record.status ==' }),
      context: CONTEXT,
    });

    expect(result.rulesRun).toContain('validateStackExpressions');
    expect(ruleIds(result.errors), dump(result)).toContain('expression-invalid');
    expect(result.errors[0]?.where).toContain("action 'acme_close'");
  });

  it('⭐ LIT — an action bound to an object, naming a field it has not got, is REFUSED', () => {
    // The field-resolution half, which only happens because the snapshot
    // carries `objects`. `objectName` is the canonical binding key; the `object`
    // spelling is an alias the strict schema renames one layer earlier, so it
    // never reaches this gate.
    const result = runRuntimeAuthoringRules({
      type: 'action',
      item: action({ visible: 'record.no_such_field == true' }),
      context: CONTEXT,
    });

    expect(ruleIds(result.errors), dump(result)).toContain('expression-invalid');
    expect(result.errors[0]?.message).toContain('no_such_field');
  });

  it('⭐ CONTROL — a good action publishes clean', () => {
    const result = runRuntimeAuthoringRules({
      type: 'action',
      item: action({ visible: "record.status == 'open'" }),
      context: CONTEXT,
    });

    expect(result.rulesRun).toContain('validateStackExpressions');
    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });

  it('⭐ CONTROL — the shipped corpus action stays publishable', () => {
    // `examples/app-crm` `crm_convert_lead`, verbatim, judged against its own
    // object. A refusal widening whose population was never measured is how a
    // door stops being usable.
    const result = runRuntimeAuthoringRules({
      type: 'action',
      item: {
        name: 'crm_convert_lead',
        label: 'Convert Lead',
        objectName: 'crm_lead',
        icon: 'ArrowRightCircle',
        locations: ['record'],
        type: 'flow',
        target: 'crm_convert_lead_wizard',
        refreshAfter: false,
        visible: { dialect: 'cel', source: 'has(record.status) && record.status != "converted"' },
        recordIdParam: 'recordId',
      },
      context: {
        objects: [
          {
            name: 'crm_lead',
            label: 'Lead',
            sharingModel: 'private',
            fields: { status: { type: 'select', label: 'Status' } },
          },
        ],
      },
    });

    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });
});

// ─── Group A · `hook` ────────────────────────────────────────────────────────

describe('#19542 — the `hook` door (validateStackExpressions)', () => {
  const hook = (over: Record<string, unknown> = {}) => ({
    name: 'acme_stamp',
    object: 'acme_invoice',
    events: ['beforeInsert'],
    ...over,
  });

  it('⭐ LIT — a hook whose `condition` names a field the object has not got is REFUSED', () => {
    const result = runRuntimeAuthoringRules({
      type: 'hook',
      item: hook({ condition: 'record.no_such_field == true' }),
      context: CONTEXT,
    });

    expect(result.rulesRun).toContain('validateStackExpressions');
    expect(ruleIds(result.errors), dump(result)).toContain('expression-invalid');
    expect(result.errors[0]?.message).toContain('no_such_field');
    expect(result.errors[0]?.where).toContain("hook 'acme_stamp'");
  });

  it('⭐ LIT — a hook whose `condition` does not parse is REFUSED', () => {
    const result = runRuntimeAuthoringRules({
      type: 'hook',
      item: hook({ condition: 'record.done ==' }),
      context: CONTEXT,
    });

    expect(ruleIds(result.errors), dump(result)).toContain('expression-invalid');
  });

  it('⭐ CONTROL — a good hook publishes clean', () => {
    const result = runRuntimeAuthoringRules({
      type: 'hook',
      item: hook({ condition: "record.status == 'open'" }),
      context: CONTEXT,
    });

    expect(result.rulesRun).toContain('validateStackExpressions');
    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });

  it('⭐ CONTROL — the shipped corpus hook stays publishable', () => {
    // `examples/app-showcase` `showcase_audit_task_completion`, verbatim.
    const result = runRuntimeAuthoringRules({
      type: 'hook',
      item: {
        name: 'showcase_audit_task_completion',
        object: 'showcase_task',
        events: ['afterUpdate'],
        condition: { dialect: 'cel', source: 'previous.done != true && record.done == true' },
      },
      context: {
        objects: [
          {
            name: 'showcase_task',
            label: 'Task',
            sharingModel: 'private',
            fields: { done: { type: 'boolean', label: 'Done' } },
          },
        ],
      },
    });

    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });
});

// ─── Group A · `report` ──────────────────────────────────────────────────────

describe('#19542 — the `report` door (three rules, one document)', () => {
  const report = (over: Record<string, unknown> = {}) => ({
    name: 'acme_report',
    label: 'Invoice Report',
    type: 'summary',
    dataset: 'acme_invoice_metrics',
    rows: ['status'],
    values: ['total_sum'],
    ...over,
  });

  it('⭐ LIT — a report binding a dataset that does not exist is REFUSED', () => {
    // `validateChartBindings`, the suite member crossed for `report`. It
    // resolves against `stack.datasets`, the collection the snapshot carries.
    const result = runRuntimeAuthoringRules({
      type: 'report',
      item: report({ dataset: 'no_such_dataset' }),
      context: CONTEXT,
    });

    expect(result.rulesRun).toContain('validateReferenceIntegrity');
    expect(ruleIds(result.errors), dump(result)).toContain('chart-dataset-unknown');
  });

  it('⭐ LIT — a report grouping by a dimension its dataset does not declare is REFUSED', () => {
    const result = runRuntimeAuthoringRules({
      type: 'report',
      item: report({ rows: ['no_such_dimension'] }),
      context: CONTEXT,
    });

    expect(ruleIds(result.errors), dump(result)).toContain('chart-dimension-unknown');
  });

  it('⭐ LIT — a report whose filter is a literal empty combinator is REFUSED', () => {
    // `validateEmptyCombinators`, crossed for `report` TOGETHER with
    // `validatePresetComparands` below (#7220: the two judge the same authored
    // filter literal on the same surface, so they cross or they do not).
    const result = runRuntimeAuthoringRules({
      type: 'report',
      item: report({ runtimeFilter: { $and: [] } }),
      context: CONTEXT,
    });

    expect(result.rulesRun).toContain('validateEmptyCombinators');
    expect(ruleIds(result.errors), dump(result)).toContain('filter-empty-combinator');
  });

  it('⭐ LIT — a report filtering by a dashboard date PRESET name is REFUSED', () => {
    const result = runRuntimeAuthoringRules({
      type: 'report',
      item: report({ runtimeFilter: { issued_on: { $gt: 'last_30_days' } } }),
      context: CONTEXT,
    });

    expect(result.rulesRun).toContain('validatePresetComparands');
    expect(ruleIds(result.errors), dump(result)).toContain('filter-preset-comparand');
  });

  it('⭐ CONTROL — a good report publishes clean', () => {
    const result = runRuntimeAuthoringRules({
      type: 'report',
      item: report({ runtimeFilter: { status: 'open' } }),
      context: CONTEXT,
    });

    expect(result.rulesRun).toEqual(
      expect.arrayContaining([
        'validatePresetComparands',
        'validateEmptyCombinators',
        'validateReferenceIntegrity',
      ]),
    );
    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });

  it('⭐ CONTROL — the shipped corpus report stays publishable', () => {
    // `examples/app-todo` `completed_tasks` with its own `task_metrics`
    // dataset, verbatim — a filter-carrying member of the measured population,
    // so this control is not vacuous for the two filter rules either.
    const result = runRuntimeAuthoringRules({
      type: 'report',
      item: {
        name: 'completed_tasks',
        label: 'Completed Tasks',
        description: 'All completed tasks with time tracking',
        type: 'summary',
        dataset: 'task_metrics',
        rows: ['category'],
        values: ['est_hours', 'actual_hours'],
        runtimeFilter: { status: 'completed' },
        drilldown: true,
      },
      context: {
        objects: [
          {
            name: 'todo_task',
            label: 'Task',
            sharingModel: 'private',
            fields: {
              status: { type: 'select', label: 'Status' },
              category: { type: 'text', label: 'Category' },
              estimated_hours: { type: 'number', label: 'Est' },
              actual_hours: { type: 'number', label: 'Actual' },
            },
          },
        ],
        datasets: [
          {
            name: 'task_metrics',
            label: 'Task Metrics',
            object: 'todo_task',
            dimensions: [
              { name: 'status', label: 'Status', field: 'status', type: 'string' },
              { name: 'category', label: 'Category', field: 'category', type: 'string' },
            ],
            measures: [
              { name: 'task_count', label: 'Tasks', aggregate: 'count' },
              { name: 'est_hours', label: 'Estimated Hours', aggregate: 'sum', field: 'estimated_hours' },
              { name: 'actual_hours', label: 'Actual Hours', aggregate: 'sum', field: 'actual_hours' },
            ],
          },
        ],
      },
    });

    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });
});

describe('#26548 — the `report` door judges a date range against the dataset it binds', () => {
  // The door's own snapshot shape, with a dataset that declares two date
  // dimensions (`examples/app-todo`'s task dataset has the same pair) and one
  // that declares none.
  const DATED = {
    objects: OBJECTS,
    datasets: [
      ...DATASETS,
      {
        name: 'acme_invoice_dated',
        label: 'Invoice Metrics (dated)',
        object: 'acme_invoice',
        dimensions: [
          { name: 'status', label: 'Status', field: 'status', type: 'string' },
          { name: 'issued_on', label: 'Issued', field: 'issued_on', type: 'date' },
          { name: 'paid_on', label: 'Paid', field: 'paid_on', type: 'date' },
        ],
        measures: [{ name: 'total_sum', label: 'Total', aggregate: 'sum', field: 'total' }],
      },
    ],
  };
  const report = (over: Record<string, unknown>) => ({
    name: 'acme_dated_report',
    label: 'Invoices by Period',
    type: 'summary',
    dataset: 'acme_invoice_dated',
    rows: ['status'],
    values: ['total_sum'],
    ...over,
  });

  it.each([
    ['a dimension the dataset does not declare', { dateRange: { dimension: 'due_on' } }, 'report-date-range-dimension-unknown'],
    ['a dimension that is not a date', { dateRange: { dimension: 'status' } }, 'report-date-range-dimension-not-date'],
    ['no dimension over two date dimensions', { dateRange: {} }, 'report-date-range-dimension-ambiguous'],
    ['no dimension over a dataset with none', { dataset: 'acme_invoice_metrics', dateRange: {} }, 'report-date-range-dimension-none'],
  ] as const)('⭐ LIT — %s is REFUSED', (_label, over, rule) => {
    const result = runRuntimeAuthoringRules({ type: 'report', item: report(over), context: DATED });
    expect(result.rulesRun).toContain('validateReferenceIntegrity');
    expect(ruleIds(result.errors), dump(result)).toEqual([rule]);
  });

  it('⭐ CONTROL — a date range naming one date dimension publishes clean', () => {
    const result = runRuntimeAuthoringRules({
      type: 'report',
      item: report({ dateRange: { dimension: 'issued_on', defaultRange: 'this_quarter' }, exportOptions: { formats: ['csv'] } }),
      context: DATED,
    });
    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });
});

describe('#46446 — the `report` door resolves `userFilters` dimensions against the bound dataset', () => {
  const report = (dimensions: string[]) => ({
    name: 'acme_reader_report',
    label: 'Invoices',
    type: 'summary',
    dataset: 'acme_invoice_reader',
    rows: ['status'],
    values: ['total_sum'],
    userFilters: { dimensions },
  });
  const CONTEXT = {
    objects: OBJECTS,
    datasets: [
      ...DATASETS,
      {
        name: 'acme_invoice_reader',
        label: 'Invoice Metrics',
        object: 'acme_invoice',
        dimensions: [
          { name: 'status', label: 'Status', field: 'status', type: 'string' },
          // `owner_id` is injected by the registry: a lookup the object never authored.
          { name: 'owner', label: 'Owner', field: 'owner_id', type: 'lookup' },
        ],
        measures: [{ name: 'total_sum', label: 'Total', aggregate: 'sum', field: 'total' }],
      },
    ],
  };

  it.each([
    ['a name the dataset does not declare', ['warehouse'], 'report-user-filter-dimension-unknown'],
    ['a dimension that points to no records', ['status'], 'report-user-filter-dimension-not-reference'],
  ] as const)('⭐ LIT — %s is REFUSED', (_label, dimensions, rule) => {
    const result = runRuntimeAuthoringRules({ type: 'report', item: report([...dimensions]), context: CONTEXT });
    expect(ruleIds(result.errors), dump(result)).toEqual([rule]);
  });

  it('⭐ CONTROL — a dimension over a lookup publishes clean', () => {
    const result = runRuntimeAuthoringRules({ type: 'report', item: report(['owner']), context: CONTEXT });
    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });
});

describe('#29900 — the `report` door resolves `runtimeFilter` keys as the dashboard twin does', () => {
  // The card's shape at the door's own snapshot: a summary report over a
  // dataset of `acme_invoice`, its dimension `state` named apart from the field
  // `status` it reads so that "a dimension key is accepted" is not the same
  // fact as "a field key is accepted".
  const FILTERED = {
    objects: OBJECTS,
    datasets: [
      ...DATASETS,
      {
        name: 'acme_invoice_states',
        label: 'Invoice States',
        object: 'acme_invoice',
        dimensions: [{ name: 'state', label: 'State', field: 'status', type: 'string' }],
        measures: [{ name: 'total_sum', label: 'Total', aggregate: 'sum', field: 'total' }],
      },
    ],
  };
  const report = (over: Record<string, unknown>) => ({
    name: 'acme_filtered_report',
    label: 'Open Invoices',
    type: 'summary',
    dataset: 'acme_invoice_states',
    rows: ['state'],
    values: ['total_sum'],
    ...over,
  });

  it('⭐ LIT — the card\'s repro: a key the object lacks is REFUSED at its path', () => {
    const result = runRuntimeAuthoringRules({
      type: 'report',
      item: report({ runtimeFilter: { no_such_field: 'x' } }),
      context: FILTERED,
    });
    expect(result.rulesRun).toContain('validateReferenceIntegrity');
    expect(ruleIds(result.errors), dump(result)).toEqual(['report-filter-field-unknown']);
    expect(result.errors[0].path).toBe('reports[0].runtimeFilter.no_such_field');
  });

  it('⭐ LIT — a joined block\'s own key, and a container key a block\'s object lacks', () => {
    const joined = {
      name: 'acme_joined_report',
      label: 'Joined',
      type: 'joined',
      runtimeFilter: { nope: 1 },
      blocks: [{ name: 'b1', type: 'summary', dataset: 'acme_invoice_states', rows: ['state'], values: ['total_sum'], runtimeFilter: { also_nope: 1 } }],
    };
    const result = runRuntimeAuthoringRules({ type: 'report', item: joined, context: FILTERED });
    expect(result.errors.map((f) => [f.rule, f.path]), dump(result)).toEqual([
      ['report-filter-field-unknown', 'reports[0].runtimeFilter.nope'],
      ['report-filter-field-unknown', 'reports[0].blocks[0].runtimeFilter.also_nope'],
    ]);
  });

  it('⭐ CONTROL — a field key, a dimension key, a system column and `$` operators publish clean', () => {
    const result = runRuntimeAuthoringRules({
      type: 'report',
      item: report({
        runtimeFilter: { $and: [{ status: 'open' }, { state: { $ne: 'void' } }, { created_at: { $gte: '{today}' } }] },
      }),
      context: FILTERED,
    });
    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });
});

// ─── Group A · `skill` — outside the door BY DESIGN, and these pins hold it ──

describe('#19527 — `skill` stays outside the door by design: tool references are a whole-stack verdict', () => {
  /**
   * Ruling `5791822697` on #19527 (letter B): 「cross-item reference resolution
   * belongs to the whole-stack rule」. `ai-skill-tool-unresolved` is a verdict
   * of `os validate` / `os lint` / `os build`, and the runtime publish door
   * NEVER emits it. Governing text: ADR-0109 Decision §3 — `skill.tools[]`
   * reference integrity is decided by `validate-ai-tool-references` over the
   * WHOLE stack, severity warning, because a runtime plugin outside the
   * registry stays statically invisible.
   *
   * History, so the pins below read right: #19542 crossed `skill` in an
   * earlier revision and the at-tier contract review returned FAIL on it — not
   * because the limitation was missed, but because PINNING A MEASURED
   * FALSEHOOD GREEN is itself the defect. #19542 then held the type out
   * 「on a measurement」 pending a reading; the ruling settles the reading, and
   * the hold-out is now a design boundary rather than a wait state.
   *
   * The reason, measured on the SHIPPED corpus rather than a synthetic:
   * `app-showcase` declares exactly one AI-exposed action and it exists at
   * STACK level only (`showcase_portfolio_snapshot`; todo's six are mirrored
   * under `objects[].actions`, so those resolve, and crm has none). A skill
   * naming `action_showcase_portfolio_snapshot` is advised
   * `ai-skill-tool-unresolved` on the door's snapshot while the same rule over
   * the whole stack answers `[]` — and the advisory would reach
   * `SaveMetaItemResponseSchema.advisories`, which Studio renders, carrying a
   * hint that prescribes exactly what the author had already done.
   *
   * Structurally: `collectToolUniverse` resolves into `stack.tools`, the
   * platform registry and `stack.actions`; the per-write snapshot carries
   * neither `tools` nor `actions`, and no snapshot can carry a tool a runtime
   * plugin registers. So at this door the rule has no truthful `unresolved`
   * verdict — only its clean answers are reliable. ⛔ The remedy is NOT a
   * wider snapshot: the ruling kept `RuntimeStackContext` / `CONTEXT_STACK_KEYS`
   * unchanged (item 3), because carrying two more collections costs a read on
   * every gated write and still leaves the plugin limb false.
   *
   * Why OUTSIDE the door rather than across it with an empty rule set: the
   * wiring guard's invariant (「every runtime-gated metadata type maps to a
   * stack key」, `authoring-rule-wiring.test.ts`) is over
   * `runtimeGatedTypes()`, which is DERIVED from rule declarations, and the
   * gate returns clean on an empty rule set before it consults the stack-key
   * table. A type with no rule to run is therefore not a gated type at all —
   * 「crossed with nothing to run」 has no spelling but a declared rule that
   * runs nothing (the ruling's ⛔ invented rule) or a stack-key row no rule
   * reads (the inert `seed: 'data'` shape). Both halves stay absent.
   */
  it('⭐ DARK — a `skill` write dispatches NOTHING, and has no stack key', () => {
    // Both absences together, because either alone is a half-state this whole
    // file exists to refuse: a `runtimeTypes` declaration with no mapping runs
    // on nothing, and a mapping with no declaration is inert. Outside the door
    // means BOTH are absent — which is exactly what the gate reads as "not
    // gated", and what the ruling's by-design boundary is spelled as.
    expect(runtimeAuthoringRulesFor('skill')).toEqual([]);
    expect(stackKeyForType('skill')).toBeNull();
    expect(runtimeGatedTypes()).not.toContain('skill');
  });

  it('⭐ DARK — `validateAiToolReferences` keeps the frozen `flow` default', () => {
    // Asked of the suite's own dispatch (`validateReferenceIntegrity` with a
    // `runtimeWriteType`), never a restatement of its member filter or its
    // default: the member runs for a `flow` write and does not run for a
    // `skill` write. Same stack both times, so the zero is the dispatch.
    const member = REFERENCE_INTEGRITY_RULES.find((r) => r.name === 'validateAiToolReferences');
    expect(member, 'the member left the suite — re-point this pin or retire it').toBeDefined();
    const stack = {
      objects: OBJECTS,
      skills: [{ name: 'probe_skill', label: 'Probe', description: 'Probe.', tools: ['no_such_tool_anywhere'] }],
    };
    const unresolvedFor = (runtimeWriteType: string) =>
      ruleIds(validateReferenceIntegrity(stack, { runtimeWriteType })).filter((r) => r === 'ai-skill-tool-unresolved');
    // Firing control: the default member surface reaches it.
    expect(unresolvedFor('flow')).toEqual(['ai-skill-tool-unresolved']);
    expect(
      unresolvedFor('skill'),
      'by design (ruling 5791822697): skill tool references are a whole-stack verdict — '
        + 'at the door this member advises `unresolved` about references that do resolve',
    ).toEqual([]);
  });

  it('⭐ the guard invariant holds with `skill` outside it', () => {
    // (c) The invariant the ruling made the arbiter, asked over the REAL
    // tables: every runtime-gated type maps to a stack key. `skill` satisfies
    // it by not being gated — no rule declares it — so it owes no row.
    const unmapped = runtimeGatedTypes().filter((t) => stackKeyForType(t) === null);
    expect(unmapped, `runtime-gated type(s) with no stack key: ${unmapped.join(', ')}`).toEqual([]);
    // And "not gated" is a real state of the gate, not a reading of the
    // tables: on an empty rule set it returns before it builds a snapshot, so
    // a stack-key row would change nothing a skill write sees.
    const result = runRuntimeAuthoringRules({
      type: 'skill',
      item: { name: 'probe_skill', label: 'Probe', description: 'Probe.', tools: [] },
      context: CONTEXT,
    });
    expect(result.rulesRun, dump(result)).toEqual([]);
  });

  /**
   * Three skills the door must not judge, one per limb of the tool universe
   * that decides the answer: a stack-level AI-exposed action (resolves over
   * the whole stack, invisible to the snapshot), a plugin-registered tool
   * (invisible to every static universe) and a name that exists nowhere.
   */
  const exposedAction = {
    name: 'showcase_portfolio_snapshot',
    label: 'Portfolio Snapshot',
    type: 'script',
    target: 'portfolioSnapshot',
    ai: { exposed: true, description: 'Summarise the portfolio.' },
  };
  const skillNaming = (tool: string) => ({
    name: 'showcase_portfolio_skill',
    label: 'Portfolio Skill',
    description: 'Answers portfolio questions.',
    tools: [tool],
  });
  const TOOLS = [
    ['a stack-level AI-exposed action', 'action_showcase_portfolio_snapshot'],
    ['a plugin-registered tool', 'acme_plugin_lookup'],
    ['a tool that exists nowhere', 'no_such_tool_anywhere'],
  ] as const;

  it.each(TOOLS)('(a) the door gives NO tool-reference verdict for a skill naming %s', (_label, tool) => {
    // Through the real door, with `actions` handed in as a host could: the
    // verdict is not "resolved", it is "not asked". Even the truly missing
    // tool gets nothing here — that finding is the whole-stack rule's (b).
    const result = runRuntimeAuthoringRules({
      type: 'skill',
      item: skillNaming(tool),
      context: { objects: OBJECTS, actions: [exposedAction] } as RuntimeStackContext,
    });
    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
    expect(result.rulesRun).toEqual([]);

    // Firing control, same process: the member the door does not dispatch
    // DOES fire on the door's snapshot shape for every one of these — so the
    // zeros above are the door not asking, never a rule that cannot see skills.
    const member = REFERENCE_INTEGRITY_RULES.find((r) => r.name === 'validateAiToolReferences')!;
    const doorShape = buildRuntimeWriteSnapshots({
      type: 'report', // any MAPPED type: what is wanted is the context half
      item: { name: 'probe_report', label: 'Probe', type: 'summary' },
      context: { objects: OBJECTS, actions: [exposedAction] } as RuntimeStackContext,
    })!.baseline;
    expect(ruleIds(member.run({ ...doorShape, skills: [skillNaming(tool)] }, {}))).toEqual([
      'ai-skill-tool-unresolved',
    ]);
  });

  it('(a) and no OTHER write can carry a skill into a door snapshot', () => {
    // "Never emitted by the door" for every write type, not only `skill`: the
    // member reads `stack.skills`, and a snapshot holds the context
    // collections plus the written type's own key. Neither is `skills`.
    const writtenKeys = runtimeGatedTypes().map((t) => stackKeyForType(t));
    expect(writtenKeys).not.toContain('skills');
    const contextKeys = Object.keys(
      buildRuntimeWriteSnapshots({ type: 'report', item: { name: 'probe_report', label: 'Probe' }, context: {} })!
        .baseline,
    );
    expect(contextKeys).not.toContain('skills');
  });

  it('(b) the whole-stack commands STILL report a genuinely unresolved tool — and only that one', () => {
    // The other half of the ruling: the verdict moved nowhere, it was never
    // the door's. Asked through the runner `os validate` / `os build` /
    // `os lint` share, over a whole stack that carries `actions`.
    const stack = {
      objects: OBJECTS,
      actions: [exposedAction],
      skills: [skillNaming('action_showcase_portfolio_snapshot'), {
        ...skillNaming('no_such_tool_anywhere'),
        name: 'showcase_ghost_skill',
      }],
    };
    for (const command of AUTHORING_COMMANDS) {
      const unresolved = runAuthoringRules(command, { normalized: stack })
        .filter((f) => f.rule === 'ai-skill-tool-unresolved');
      expect(
        unresolved.map((f) => ({ path: f.path, severity: f.severity })),
        `os ${command} must still report the tool that exists nowhere`,
      ).toEqual([{ path: 'skills[1].tools[0]', severity: 'warning' }]);
    }
  });

  it('⭐ LIT — the reason, reproduced: one skill, one rule, two universes', () => {
    // The measurement behind the ruling, kept executable rather than described,
    // so crossing the type cannot look harmless. Left leg: the universe the
    // door would hand the rule. Right leg: the same universe with `actions`
    // present, as a whole stack has it.
    const writtenSkill = skillNaming('action_showcase_portfolio_snapshot');
    const rule = REFERENCE_INTEGRITY_RULES.find((r) => r.name === 'validateAiToolReferences')!;

    // ⭐ The door's context shape is DERIVED, not restated. `actions` is handed
    // to the real builder alongside `objects`; the builder carries only the
    // collections `RuntimeStackContext` declares, so it DROPS `actions` and the
    // universe loses the `action_*` limb — which is the whole reading.
    //
    // ⛔ A hand-written `{ objects, skills }` here would pass for the wrong
    // reason: measured, adding `actions` to `RuntimeStackContext` leaves such a
    // pin green. Derived, this case goes RED on that change — the signal that
    // the snapshot bound the ruling kept (item 3) was widened, NOT that `skill`
    // may now cross: the plugin-registered limb stays invisible either way.
    const doorContext = buildRuntimeWriteSnapshots({
      type: 'report', // any MAPPED type: what is wanted is the context half
      item: { name: 'probe_report', label: 'Probe', type: 'summary' },
      context: { objects: OBJECTS, actions: [exposedAction] } as RuntimeStackContext,
    })!.baseline;
    expect(
      Object.keys(doorContext),
      'the door snapshot carries `actions` — ruling 5791822697 (item 3) keeps RuntimeStackContext '
        + 'unwidened, and `skill` stays outside the door either way',
    ).not.toContain('actions');

    const atDoorShape = rule.run({ ...doorContext, skills: [writtenSkill] }, {});
    expect(
      atDoorShape.map((f) => f.rule),
      'the snapshot shape yields the FALSE advisory — the reason the door never judges tool references',
    ).toContain('ai-skill-tool-unresolved');

    // What the whole stack sees: same skill, same rule, clean.
    const wholeStack = rule.run(
      { objects: OBJECTS, actions: [exposedAction], skills: [writtenSkill] },
      {},
    );
    expect(
      wholeStack,
      'lit control: given `stack.actions`, the reference resolves and the rule is silent',
    ).toEqual([]);
  });
});

// ─── Group C · `email_template` and `mapping` ────────────────────────────────

describe('#19542 — group C: wired, dispatched, and silent by ledger (email_template · mapping)', () => {
  /**
   * ⚠️ Read the size of this group's proof before trusting it.
   *
   * Because these two rules judge NOTHING at this door, no behavioural case
   * below can tell a RIGHT `TYPE_TO_STACK_KEY` key from a WRONG one: ablating
   * `mapping: 'mappings'` to `'mapping'` — the `seed: 'data'` shape exactly —
   * leaves every case in this block GREEN, and the same for
   * `email_template: 'emailTemplates'`. What catches either is ONE string
   * assertion, `each stack key is the collection the crossed rules actually
   * read` in the first block of this file.
   *
   * [#25189] For `email_template` that is no longer the whole proof: the hole
   * placement rule judges its writes at this door, and its own test file
   * reads the collection the key names. The paragraph below stands for
   * `mapping`.
   *
   * So for group C the wiring is held by a TABLE PIN, not a door reading. That
   * is acceptable under the ruling's fence (「the wiring is the whole
   * deliverable」, ⛔ no ledger population) — but it is the honest size of the
   * proof, and ⛔ that string assertion must not be deleted as redundant with
   * these cases, because for these two rows it is the only thing there is.
   */
  it.each(GROUP_C)('`%s` writes DO dispatch the ledger rule', (type) => {
    const item = type === 'email_template'
      ? { name: 'acme_welcome', label: 'Welcome', subject: 'Hi', bodyHtml: '<p>Hi</p>' }
      : { name: 'acme_feed', label: 'Feed', sourceFormat: 'csv', targetObject: 'acme_invoice' };
    const result = runRuntimeAuthoringRules({ type, item, context: CONTEXT });

    expect(
      result.rulesRun,
      `'${type}' must reach lintLivenessProperties — the wiring is the deliverable`,
    ).toContain('lintLivenessProperties');
  });

  it('`mapping` — and the rule judges NOTHING for an item that authors no warned key', () => {
    // ⚠️ The report's first reading for these two, pinned rather than
    // remembered. The ruling dispatched the wiring and ⛔ no ledger population,
    // so this silence is the ruled end state. The day a property earns an
    // `authorWarn` row the door lights up with no second edit — which is what
    // the dispatch pin above is for. [#20919] `mapping` had one such row,
    // `connectorSource`, until #21127 dropped it: the key is `live`, and a
    // warned `live` row made this rule throw (the case below pins the binding
    // judged silent at this door).
    const item = { name: 'acme_feed', label: 'Feed', sourceFormat: 'csv', targetObject: 'acme_invoice', mode: 'upsert' };
    const result = runRuntimeAuthoringRules({ type: 'mapping', item, context: CONTEXT });

    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });

  it('`email_template` — an item that authors no retired key draws nothing; one that does is the schema\'s to refuse (#22876)', () => {
    // `category` and `isSystem` went `dead` when ADR-0131 D6/D10 retired the
    // `sys_email_template` row projection, and #22876 retired both
    // (`retiredKey()` tombstones, ADR-0049 enforce-or-remove). Their ledger
    // rows stay `dead`, because a tombstone keeps the key in the walked shape,
    // so this rule still names a raw body that writes one — but the door's
    // schema refuses that body with the prescription before the write lands.
    // An item that authors neither draws nothing: every other key is `live`.
    const item = { name: 'acme_welcome', label: 'Welcome', subject: 'Hi', bodyHtml: '<p>Hi</p>' };
    const result = runRuntimeAuthoringRules({ type: 'email_template', item, context: CONTEXT });

    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);

    const door = getMetadataTypeSchema('email_template');
    expect(door, 'no schema bound for `email_template`').toBeDefined();
    const refused = door!.safeParse({ ...item, category: 'workflow' });
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.path).toEqual(['category']);
    expect(refused.error?.issues[0]?.message).toMatch(/^`email_template\.category` was removed in @objectstack\/spec 18/);
  });

  it('[#21127] a `mapping` write that DOES author `connectorSource` is judged silent — not thrown on', () => {
    // `connectorSource` is `live`: the connector sync executor reads every key,
    // so authoring it warns nothing. While its ledger row still carried
    // `authorWarn`, this write came back with an `authoring-rule-threw`
    // advisory — the liveness rule's ledger-integrity error, not a verdict
    // about the body. The binding is the card's; the target is this file's.
    const result = runRuntimeAuthoringRules({
      type: 'mapping',
      item: {
        name: 'acme_invoice_pull',
        label: 'Invoice pull',
        sourceFormat: 'json',
        targetObject: 'acme_invoice',
        mode: 'upsert',
        upsertKey: ['status'],
        fieldMapping: [{ source: 'state', target: 'status', transform: 'none' }],
        connectorSource: { connector: 'crm_api', action: 'request' },
      },
      // A pull's target is `synced`: `validateSourcedMapping` judges that (#32062).
      context: { ...CONTEXT, objects: CONTEXT.objects.map((o) => (o.name === 'acme_invoice' ? { ...o, managedBy: 'synced' } : o)) },
    });

    expect(result.rulesRun).toContain('lintLivenessProperties');
    expect(result.errors, dump(result)).toEqual([]);
    expect(result.advisories, dump(result)).toEqual([]);
  });

  it('⭐ LIT CONTROL — the same instrument, in this same process, DOES fire on a ledger that warns', () => {
    // Without this the two zeros above would be unreadable: a silent rule and
    // an unresolvable ledger directory look identical from the outside. This
    // asks `lintLivenessProperties` the one question whose answer is non-empty
    // today (`object.externalSharingModel` warns in tree — a `dead` tombstone
    // row since #23268), so the
    // zeros are attributable to the empty warn maps and to nothing else.
    const findings = lintLivenessProperties({
      objects: [{ name: 'acme_invoice', externalSharingModel: 'read' }],
    });

    expect(
      findings.map((f) => f.where + ' ' + f.message).join(' | '),
      'the ledger directory resolves and the rule produces findings here',
    ).toContain('externalSharingModel');
  });

  it('⭐ CONTROL — the shipped corpus email template and mapping stay publishable', () => {
    // `examples/app-showcase`, verbatim — the whole authored population of
    // both types across the example apps (1 each).
    const email = runRuntimeAuthoringRules({
      type: 'email_template',
      item: {
        name: 'showcase_task_done_email',
        label: 'Task Done Notification',
        locale: 'en-US',
        subject: 'Task done: {{title}}',
        bodyHtml: '<p>The task <strong>{{title}}</strong> was marked done.</p>',
        bodyText: 'The task {{title}} was marked done.',
        variables: [{ name: 'title', type: 'string', required: true, description: 'Task title' }],
        active: true,
      },
      context: CONTEXT,
    });
    // Publishable and silent: the showcase template stopped writing the two
    // keys #22876 retired (`category`, `isSystem`), so the one advisory it drew
    // while they were `dead` and accepted is gone.
    expect(email.errors, dump(email)).toEqual([]);
    expect(email.advisories, dump(email)).toEqual([]);

    const mapping = runRuntimeAuthoringRules({
      type: 'mapping',
      item: {
        name: 'showcase_inquiry_feed',
        label: 'Inquiry feed (marketing CSV)',
        sourceFormat: 'csv',
        targetObject: 'showcase_inquiry',
        fieldMapping: [
          { source: 'Full Name', target: 'name', transform: 'none' },
          { source: 'E-mail', target: 'email', transform: 'none' },
        ],
        mode: 'upsert',
        upsertKey: ['email'],
      },
      context: CONTEXT,
    });
    expect(mapping.errors, dump(mapping)).toEqual([]);
    expect(mapping.advisories, dump(mapping)).toEqual([]);
  });
});

// ─── The fences ──────────────────────────────────────────────────────────────

describe('#19542 — DARK: what the five crossings did NOT widen', () => {
  it('a `hook` write does NOT dispatch the reference-integrity suite, and an `action` write reaches ONE member', () => {
    // The fence's reason stands: the suite carries the four body-writes
    // members, which parse JS, and an action/hook write is exactly the snapshot
    // that WOULD carry an authored body for them to parse (tier 1 of
    // `runtime-lazy-deps.test.ts`: «typescript / sucrase load NEVER»).
    // [#35143] An `action` write now dispatches the suite for the binding of an
    // action to its object, and the per-member `runtimeTypes` is what keeps the
    // parsers out: exactly `validateObjectReferences` declares `action`, and
    // none of the body-writes members does. The lazy-deps file gates an action
    // write carrying a body and reads the require cache to prove it.
    expect(runtimeAuthoringRulesFor('hook').map((r) => r.name)).not.toContain('validateReferenceIntegrity');
    expect(runtimeAuthoringRulesFor('action').map((r) => r.name)).toContain('validateReferenceIntegrity');
    const membersFor = (type: string) =>
      REFERENCE_INTEGRITY_RULES.filter((m) => (m.runtimeTypes ?? ['flow']).includes(type)).map((m) => m.name);
    expect(membersFor('action')).toEqual(['validateObjectReferences']);
    expect(membersFor('hook')).toEqual([]);
  });

  it('a `report` write reaches exactly FOUR suite members, and a `skill` write none', () => {
    // The entry-level `runtimeTypes` says which WRITES dispatch the suite; the
    // per-member `runtimeTypes` says which MEMBERS judge that snapshot. Asked
    // against the real table so a member widened without this file noticing
    // fails here.
    const membersFor = (type: string) =>
      REFERENCE_INTEGRITY_RULES.filter((m) => (m.runtimeTypes ?? ['flow']).includes(type)).map((m) => m.name);

    expect(membersFor('report')).toEqual([
      'validateChartBindings',
      'validateReportDateRange',
      'validateReportUserFilters',
      'validateReportRuntimeFilters',
    ]);
    // Outside the door by design (ruling `5791822697`) — the entry does not
    // dispatch a skill write and no member claims one, so the two halves
    // agree. See the `skill` block above.
    expect(membersFor('skill')).toEqual([]);
  });

  it('the ledger rule reaches ONLY the two types group C names, plus the one read onto it since', () => {
    // `RUNTIME_OBJECT_ADVISORY_VOLUME` still holds for `object` — that reason
    // is about ~8 advisories per object write rendered in Studio, and this
    // crossing does not spend it.
    //
    // [#19568] `datasource` is the third member and did NOT arrive with this
    // card: it was outside the ruled ten and was read onto this rule on its
    // own measurement (same shape, same silence, same ⛔ zero-pull fence). Its
    // door cases live in `runtime-gate.datasource-writes.test.ts`; this list
    // stays the single place the rule's whole roster is asserted, so a fourth
    // crossing still has to come through here.
    const gated = runtimeGatedTypes().filter((t) =>
      runtimeAuthoringRulesFor(t).some((r) => r.name === 'lintLivenessProperties'));
    expect(gated.sort()).toEqual(['datasource', 'email_template', 'mapping']);
  });

  it('crossing these five widened no OTHER type s roster', () => {
    // The card is six metadata types, five of them wired. `translation` stood here as
    // the standing ungated control until its own group B reading crossed it (#38623);
    // the control is now `capability`, a runtime-creatable type no rule gates.
    expect(runtimeAuthoringRulesFor('capability')).toEqual([]);
    expect(runtimeAuthoringRulesFor('doc')).toEqual([]);
    expect(runtimeAuthoringRulesFor('external_catalog')).toEqual([]);
    // `tool` left this list when its own rule crossed (ADR-0109 M2 publish
    // half, ruled A′ on objectstack#40552): that rule and no other.
    expect(runtimeAuthoringRulesFor('tool').map((r) => r.name)).toEqual(['validateAiToolRecords']);
  });

  it('every crossed entry still answers the surface question as data', () => {
    // The #4409 / #4463 mechanism, re-asked on exactly the entries this card
    // edited: a rule on the runtime surface declares its types, and a rule off
    // it records why. Silence is what both issues fixed.
    const CROSSED = [
      'validateStackExpressions',
      'validatePresetComparands',
      'validateEmptyCombinators',
      'validateReferenceIntegrity',
      'lintLivenessProperties',
    ];
    for (const name of CROSSED) {
      const entry = AUTHORING_RULES.find((r) => r.name === name);
      expect(entry, `${name} left AUTHORING_RULES — re-point this pin or retire it`).toBeDefined();
      expect(entry!.surfaces).toContain('runtime-publish');
      expect((entry!.runtimeTypes ?? []).length, `${name} declares no runtime types`).toBeGreaterThan(0);
      expect(entry!.surfaceReason, `${name} is on the runtime surface, so it owes no surfaceReason`)
        .toBeUndefined();
    }
  });
});
