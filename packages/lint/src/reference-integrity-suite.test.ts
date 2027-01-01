// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validateReferenceIntegrity,
  REFERENCE_INTEGRITY_RULES,
} from './reference-integrity-suite.js';
import { validateObjectReferences } from './validate-object-references.js';
import { validateTranslationReferences } from './validate-translation-references.js';
import { validateObjectFieldRefs } from './validate-object-field-refs.js';
import { validateListViewFieldRefs } from './validate-list-view-field-refs.js';
import { validateDatasetReferences } from './validate-dataset-references.js';

describe('reference-integrity suite — membership', () => {
  // Deliberately a written-out list: adding a rule to the suite should be a
  // conscious edit in two places (the suite and this test), not something that
  // slips in unreviewed. The list is also the answer to "which rules run on
  // `validate` / `lint` / `compile`?".
  it('holds exactly the reference-resolution rules, in report order', () => {
    expect(REFERENCE_INTEGRITY_RULES.map((r) => r.name)).toEqual([
      'validateObjectReferences',
      'validateSearchableFields',
      'validateSortableFields',
      // [#14107] The rest of the same list view's field surface — every
      // field-naming position the two members above do not own. Placed beside
      // them because the three walk the identical rungs.
      'validateListViewFieldRefs',
      // [ADR-0159 D2] A `form` item's `object`, judged where a list view's is.
      'validateFormObjectBindings',
      // [#15254] The object-level half of the same sweep: the field-name lists
      // an object writes about its OWN fields. Placed beside the list-view
      // members because it completes the object's field surface — and because
      // Studio's app builder mints no `view` items, which is what left those
      // members with nothing to inspect on the click path.
      'validateObjectFieldRefs',
      // [#27069] The same object's related-list names, resolved against the
      // inbound relationships of its children: the door's copy of the verdict
      // `defineStack` gives on the CLI.
      'validateRelatedListRefs',
      // [#35901] Where an object extension's `place` will not land as written:
      // warnings on the same objects' tabs and groups.
      'validateExtensionPlacement',
      'validateActionNameRefs',
      // [#41401] The same rule id on a `row-table` row action, resolved against
      // the object it names. Its own member because it reads objects alone, so
      // it can also judge a page save.
      'validateRowTableActionRefs',
      // [#17319] The same action name, one question on: the name-ref member
      // above asks whether the selection bar's name resolves to an action; this
      // one asks whether the wiring it resolves through matches the dispatch
      // contract that action declares. Placed beside it so a dead name and a
      // live-but-mis-wired one report together.
      'validateActionDispatchContract',
      'validatePageFieldBindings',
      // [#44031] The object the same page's blocks name, which the member above
      // leaves alone when it does not resolve.
      'validatePageObjectBindings',
      // [#14073] The same page, one question out: the BINDING behind each
      // visualization `appearance.allowedVisualizations` whitelists, resolved
      // against the source object's fields or the view named by `sourceView`.
      // Placed beside the member that resolves the same page's field names.
      'validatePageVisualizationBindings',
      'validateChartBindings',
      // [#26548] The same report's `dateRange.dimension`, resolved against the
      // same dataset's date dimensions — placed beside the chart member that
      // resolves the rest of that report's bindings.
      'validateReportDateRange',
      'validateReportUserFilters',
      // [#29900] The same report's `runtimeFilter` keys, resolved on the same
      // dataset's object graph by the dashboard twin's judgement.
      'validateReportRuntimeFilters',
      // [#14105] The dataset's OWN references, one level below the two binding
      // rules above it — the conscious edit this written-out list exists to
      // force, placed so the family reports top-down.
      'validateDatasetReferences',
      // [#20150] An import mapping's targets, resolved against its object's
      // fields through the spec verdict the import door refuses with. Placed
      // after the dataset member: both resolve field names written on a
      // collection other than the object itself.
      'validateMappingTargetFields',
      // [#45166] The same mapping's `upsertKey`.
      'validateMappingUpsertKeys',
      'validateMappingConnectorSources',
      'validateNavAccess',
      // The access matrix's second join: an action that writes as the caller,
      // placed beside the member that joins the same matrix against navigation.
      'validateCallerWriteUngranted',
      // The approval flows the member above leaves out, judged step by step.
      'validateDeciderWriteUngranted',
      'validateNavTargetRefs',
      // [#17063] `validateViewPageRefs` sat HERE, beside the nav twin that asks
      // the identical question one surface over. It left with the `type: 'page'`
      // list-view mount it resolved — this written-out list is exactly where a
      // removal has to be argued, the same way an addition is.
      'validateNavObjectServability',
      'validateTranslationReferences',
      'validateTranslatableSections',
      'validateFlowTemplatePaths',
      'validateAiSurfaceAffinity',
      'validateAiToolReferences',
      'validateAiAgentAuthoring',
      'validateHookBodyWrites',
      'validateActionBodyWrites',
      'validateFlowNodeWrites',
      // A `get_record` node's `sort`, resolved against the object it reads:
      // placed beside the member that resolves the same node family's writes.
      'validateFlowReadSorts',
      // A record's id a step hands to the flow it calls, against the object
      // that flow names for the input.
      'validateFlowCalledInputs',
      // [ruling 6377731715] A notify email-field recipient, resolved against
      // the trigger object's declared fields — placed beside the member that
      // resolves the same flow's CRUD write maps against that object.
      'validateNotifyEmailFieldRecipients',
      'validateReadonlyFlowWrites',
      // [ADR-0162 D5, #37766] The approval opening conditions at authoring,
      // the same two writes and the same subject as the member above.
      'validateApprovalClosedStates',
      // [#45895] The outcome an approval step leaves to its flow, against the
      // steps that flow can go on to.
      'validateApprovalOutcomeNotice',
      // [#41954] A live hook's condition that reads through a field the object
      // write makes a reference: the hook half of the same reverse order.
      'validateHookConditionTraversals',
      // [#13653] The hook-side half of the readonly write judgement: a body's
      // `ctx.api` update to a declared-`readonly` field, placed beside the flow
      // twin that asks the identical question one surface over.
      'validateReadonlyHookWrites',
      // [#13770] The third write surface. Same question, and the one place the
      // family's answer differs: an action body is elevated, so only the
      // CONDITIONAL half of the readonly judgement survives there.
      'validateReadonlyActionWrites',
      'validateReactPageProps',
    ]);
  });

  it('wires the same function the package exports', () => {
    const byName = new Map(REFERENCE_INTEGRITY_RULES.map((r) => [r.name, r.run]));
    expect(byName.get('validateTranslationReferences')).toBe(validateTranslationReferences);
    // [#27827] `validateObjectReferences` is wired through an adapter that hands
    // it `ctx.packageScope`, the way `validateListViewFieldRefs` is, so the pin
    // is on what the member ANSWERS: the exported function's answer, with the
    // context's closure and without it. The stack carries a real miss, so the
    // two equalities cannot hold by both sides being empty.
    const member = byName.get('validateObjectReferences')!;
    const stack = { objects: [{ name: 'crm_lead', fields: {} }], datasets: [{ name: 'd', object: 'crm_ghost' }] };
    const scope = { packageId: 'com.acme.crm', dependencies: [] };
    expect(validateObjectReferences(stack)).toHaveLength(1);
    expect(member(stack)).toEqual(validateObjectReferences(stack));
    expect(member(stack, { runtimeWriteType: 'dataset', packageScope: scope })).toEqual(
      validateObjectReferences(stack, { packageScope: scope }),
    );
    expect(member(stack, { runtimeWriteType: 'dataset', packageScope: scope })).not.toEqual(member(stack));
  });
});

describe('reference-integrity suite — every member actually runs', () => {
  /**
   * One live instance per rule, so a member that silently stops being invoked
   * (or is dropped from the list) fails here instead of quietly narrowing what
   * the CLI checks. A suite that returns nothing is indistinguishable from a
   * clean stack — which is exactly how the dead quick-actions check in #3684
   * survived its own tests.
   */
  const stack = {
    objects: [
      {
        name: 'crm_lead',
        fields: {
          name: { type: 'text', label: 'Name' },
          locked: { type: 'boolean', label: 'Locked', readonly: true },
          // validateReadonlyActionWrites (#13770): a CONDITIONAL lock, which is
          // the one readonly shape an ACTION body cannot write — an action runs
          // elevated, and `isSystem` exempts the static strip but never the
          // conditional one. A separate field from `locked` on purpose: the two
          // rules must be able to go silent independently.
          frozen_note: { type: 'text', label: 'Frozen note', readonlyWhen: "record.locked == true" },
          // validateSortableFields (#9257): a virtual field, so it is a REAL
          // field name (existence passes) with no stored column behind it.
          days_open: { type: 'formula', label: 'Days Open' },
        },
        // validateSearchableFields: `budget` is not a field on crm_lead, so the
        // ADR-0061 declaration is stale — the engine drops it and searches a
        // narrower set than the object declares.
        searchableFields: ['name', 'budget'],
        // validateSortableFields (#9257): the built-in list view's declared
        // ordering names that formula field. Nothing else in this stack can
        // produce the finding, and the failure it stands for is the view's
        // FIRST fetch answering 400 INVALID_SORT (#6994 / #7095) — so this
        // member going silent is a whole view that never loads.
        listViews: {
          aging: { type: 'grid', sort: [{ field: 'days_open', order: 'desc' }] },
        },
        permissions: {},
      },
      // validateNavObjectServability (#7912): an object the app puts in its
      // navigation while its own `enable` block refuses every API operation.
      // A SEPARATE object from `crm_lead` on purpose — putting the dead
      // `enable` on the object every other member reads would let this one go
      // silent behind their findings, and would change what `nav_leads` means
      // to `validateNavAccess`.
      {
        name: 'crm_secret_token',
        fields: { name: { type: 'text', label: 'Name' } },
        enable: { apiEnabled: false, apiMethods: [] },
        permissions: {},
      },
    ],
    actions: [
      // validateObjectReferences: a param pointing at an object nothing declares.
      { name: 'assign', label: 'Assign', params: [{ name: 'owner', reference: 'user' }] },
      // validateActionBodyWrites, both of its rule ids from one body:
      //   - the L2 body writes a field crm_lead does not declare — on SQL that
      //     fails the whole call at the driver, on a schemaless driver it
      //     persists a stray key (#4271);
      //   - and it assigns ctx.record, a snapshot the runtime never writes
      //     back, without ever passing it anywhere (#4345).
      {
        name: 'score_now',
        label: 'Score Now',
        objectName: 'crm_lead',
        body: {
          language: 'js',
          source:
            "ctx.record.name = 'scored'; await ctx.api.object('crm_lead').update({ lead_score: 100 });",
        },
      },
      // validateReadonlyActionWrites (#13770): `frozen_note` EXISTS on crm_lead
      // and is `readonlyWhen`, so this is not an existence question — on a
      // record whose predicate is TRUE the engine drops the key from the UPDATE
      // payload and the action still returns success. A SEPARATE action from
      // `score_now` on purpose, mirroring the hook split above: one body
      // carrying both defects would let either rule go silent behind the
      // other's finding.
      {
        name: 'freeze_now',
        label: 'Freeze Now',
        objectName: 'crm_lead',
        body: {
          language: 'js',
          source: "await ctx.api.object('crm_lead').update({ id: ctx.recordId, frozen_note: 'x' });",
        },
      },
    ],
    views: [
      {
        list: {
          type: 'grid',
          name: 'all_leads',
          data: { provider: 'object', object: 'crm_lead' },
          // validateActionNameRefs: no such action.
          rowActions: ['mass_update'],
        },
      },
    ],
    // validateTranslatableSections (#5417): a form section authored with a
    // `label` and no `name`. `_sections` is keyed by name, so this heading
    // has no key any bundle can carry — and crm_lead IS translated below,
    // which is what opens the rule's opt-in gate. [ADR-0159 D9] The form is a
    // `forms[]` item from protocol 19.
    forms: [
      {
        name: 'crm_lead.intake',
        object: 'crm_lead',
        type: 'simple',
        sections: [{ label: 'Qualification', columns: 2, fields: ['name'] }],
      },
    ],
    pages: [
      {
        name: 'lead_detail',
        object: 'crm_lead',
        regions: [
          {
            components: [
              // validatePageFieldBindings: `budget` is not a field on crm_lead.
              { type: 'record:highlights', properties: { fields: [{ name: 'budget' }] } },
              // validatePageObjectBindings: no object of that name anywhere.
              { type: 'object-grid', properties: { objectName: 'crm_leed' } },
            ],
          },
        ],
      },
      // validateReactPageProps: the same component family one surface over,
      // authored as JSX. `<ObjectForm>` with no `objectName` binds nothing, so
      // this GATES — and it gated on `os validate` alone until this member
      // joined the suite. A separate page from `lead_detail` on purpose: the
      // metadata walk above must stay the only source of `page-field-unknown`
      // here, or this member could go silent behind it.
      {
        name: 'lead_console',
        kind: 'react',
        source: 'function Page(){ return <ObjectForm mode="edit" />; }',
      },
    ],
    datasets: [
      {
        name: 'lead_metrics',
        object: 'crm_lead',
        // validateDatasetReferences (#14105): `budget` is not a field on
        // crm_lead, so the dimension groups by a column that does not exist —
        // the chart renders successfully and empty. The dimension NAME stays
        // `source` because validateChartBindings resolves the report's
        // `xAxis: 'source'` against it; the two members must be able to go
        // silent independently.
        dimensions: [{ name: 'source', field: 'budget' }],
        measures: [{ name: 'count_leads', aggregate: 'count' }],
      },
    ],
    // validateMappingTargetFields (#20150): `budget` is not a field on
    // crm_lead, so the import door refuses this mapping before any row, on the
    // dry run and the commit alike. Its own collection, so no other member
    // can go silent behind it.
    // validateMappingUpsertKeys (#45166): `reference_no` is no field either.
    mappings: [
      { name: 'lead_import', targetObject: 'crm_lead', fieldMapping: [{ source: 'Budget', target: 'budget' }], mode: 'upsert', upsertKey: ['reference_no'] },
    ],
    reports: [
      {
        name: 'leads_by_source',
        dataset: 'lead_metrics',
        values: ['count_leads'],
        // validateChartBindings: a raw field where a declared measure is required.
        chart: { type: 'bar', xAxis: 'source', yAxis: 'lead_score' },
      },
    ],
    apps: [
      {
        name: 'crm_app',
        // validateAiAgentAuthoring: a `defaultAgent` pin outside the platform
        // roster (#6041). Its declaration limb left the suite for its own
        // gating entry (ADR-0164 point 1, `validateAgentDeclarations`).
        defaultAgent: 'helper',
        navigation: [
          { id: 'nav_leads', type: 'object', objectName: 'crm_lead' },
          // validateNavObjectServability: the destination answers 404
          // `OBJECT_API_DISABLED` for every persona, so the row is dead however
          // it is permissioned.
          { id: 'nav_tokens', type: 'object', objectName: 'crm_secret_token' },
        ],
      },
    ],
    // validateNavAccess: a declared permission set that grants nothing on the
    // nav-exposed object.
    permissions: [{ name: 'sales_user', label: 'Sales User', objects: {} }],
    translations: [
      // validateTranslationReferences: a field the object does not declare.
      { en: { objects: { crm_lead: { label: 'Lead', fields: { assigned_to: { label: 'Owner' } } } } } },
    ],
    // validateAiSurfaceAffinity: an 'ask' agent binding a 'build' skill — the
    // runtime throws on this at chat time (ADR-0064 §3).
    agents: [{ name: 'helper', surface: 'ask', skills: ['metadata_authoring'] }],
    // validateAiToolReferences: a tool name nothing declares, registers, or
    // materialises (the HotCRM fictional-tool class).
    skills: [{ name: 'metadata_authoring', surface: 'build', tools: ['forecast_revenue'] }],
    hooks: [
      // validateHookBodyWrites: the L2 body writes a field crm_lead does not
      // declare — runs clean in the sandbox, then fails the whole write at a
      // SQL driver / persists a stray key on a schemaless one (#4271).
      {
        name: 'score_lead',
        object: 'crm_lead',
        events: ['beforeInsert'],
        body: { language: 'js', source: "ctx.input.lead_score = 100;" },
      },
      // validateReadonlyHookWrites (#13653): `locked` EXISTS on crm_lead and is
      // static-`readonly`, so this is not an existence question — the engine
      // strips the key from the ctx.api UPDATE payload on every non-system
      // trigger and the call still returns success. A separate hook from
      // `score_lead` on purpose, mirroring the `stamp`/`lock` flow-node split
      // below: one body carrying both defects would let either rule go silent
      // behind the other's finding.
      {
        name: 'lock_lead',
        object: 'crm_lead',
        events: ['afterUpdate'],
        body: {
          language: 'js',
          source: "await ctx.api.object('crm_lead').update({ id: ctx.recordId, locked: true });",
        },
      },
    ],
    flows: [
      {
        name: 'lead_followup',
        type: 'record_change',
        // validateReadonlyFlowWrites: a runAs:'user' update_record writing a
        // static-`readonly` field. The engine strips it and the step still
        // reports success (#2948/#3425) — a certainty, so it GATES. Walks the
        // same `config.fields` map validateFlowNodeWrites does, which is why
        // the two must not diverge across commands again.
        runAs: 'user',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-create' } },
          // validateFlowTemplatePaths: `budget` is not a field on crm_lead, so
          // the text slot's hole renders a blank on every run — advisory. (A
          // CRUD filter operand is a value slot since #19939, which this rule
          // no longer scans: its `{…}` token is the value-slot judge's refusal.)
          {
            id: 'notice',
            type: 'notify',
            config: { title: 'Budget: {{ record.budget }}', message: 'x' },
          },
          // validateFlowNodeWrites: the node's structural write map names a
          // field crm_lead does not declare — the third surface in the #4271
          // family, and the only one whose finding is a certainty rather than
          // an extraction (so it gates).
          {
            id: 'stamp',
            type: 'update_record',
            config: { objectName: 'crm_lead', fields: { lead_score: 100 } },
          },
          // validateReadonlyFlowWrites: the OTHER question about that same
          // `config.fields` map — `locked` exists but is static-`readonly`, so
          // under this flow's `runAs:'user'` the engine strips it and the step
          // still reports success (#2948/#3425). A separate node from `stamp`
          // on purpose: one node carrying both defects would let either rule
          // go silent behind the other's finding.
          {
            id: 'lock',
            type: 'update_record',
            config: { objectName: 'crm_lead', fields: { locked: true } },
          },
          // validateFlowReadSorts: a read ordered by a field crm_lead does not
          // declare, which the engine refuses, so the step would fail: it gates.
          {
            id: 'newest',
            type: 'get_record',
            config: { objectName: 'crm_lead', sort: [{ field: 'opened_on', order: 'desc' }] },
          },
          // validateNotifyEmailFieldRecipients: an email-field recipient naming
          // a field crm_lead does not declare — no address to send to, so it
          // gates.
          {
            id: 'tell_lead',
            type: 'notify',
            config: { title: 'Thanks', channels: 'email', recipients: { emailField: 'contact_email' } },
          },
        ],
      },
    ],
  };

  it('reports at least one finding from every member', () => {
    const findings = validateReferenceIntegrity(stack);
    const rules = new Set(findings.map((f) => f.rule));

    expect(rules).toContain('object-reference-unknown');
    expect(rules).toContain('searchable-field-unknown');
    expect(rules).toContain('sort-field-unsortable');
    expect(rules).toContain('action-name-undefined');
    expect(rules).toContain('page-field-unknown');
    expect(rules).toContain('page-object-unknown');
    expect(rules).toContain('chart-measure-unknown');
    expect(rules).toContain('dataset-field-unknown');
    expect(rules).toContain('mapping-target-field-unknown');
    expect(rules).toContain('mapping-upsert-key-unmatchable');
    expect(rules).toContain('nav-object-ungranted');
    expect(rules).toContain('nav-object-unservable');
    expect(rules).toContain('translation-target-unknown');
    expect(rules).toContain('translation-section-name-missing');
    expect(rules).toContain('flow-template-unknown-field');
    expect(rules).toContain('ai-skill-surface-mismatch');
    expect(rules).toContain('ai-skill-tool-unresolved');
    expect(rules).toContain('default-agent-outside-roster');
    expect(rules).toContain('hook-body-write-unknown-field');
    expect(rules).toContain('action-body-write-unknown-field');
    // Members that emit a rule id beyond their resolution one — see the suite's
    // comments on why these ride along instead of becoming their own entries.
    expect(rules).toContain('action-record-write-discarded');
    expect(rules).toContain('flow-node-write-unknown-field');
    expect(rules).toContain('flow-read-sort-field-unknown');
    expect(rules).toContain('notify-email-field-unknown');
    expect(rules).toContain('flow-update-readonly-field');
    expect(rules).toContain('hook-api-update-readonly-field');
    expect(rules).toContain('action-api-update-readonly-when-field');
    expect(rules).toContain('react-prop-missing-required');
  });

  it('carries a gating react-page-prop finding through the suite (#4340)', () => {
    const findings = validateReferenceIntegrity(stack);
    const react = findings.find((f) => f.rule === 'react-prop-missing-required');
    // Must reach the CLI as an ERROR: `os lint` and `os compile` saw NOTHING
    // from this rule until it joined the suite, so a react page binding nothing
    // sailed through the build the way a readonly flow write did (#4394).
    expect(react?.severity).toBe('error');
  });

  it('carries a gating sort-field finding through the suite (#9257)', () => {
    const findings = validateReferenceIntegrity(stack);
    const sort = findings.find((f) => f.rule === 'sort-field-unsortable');
    // Must reach the CLI as an ERROR on all three commands. A warning here
    // would trade a loud authoring refusal for a `400 INVALID_SORT` the author
    // cannot trace back to the declaration that caused it — which is the whole
    // state this rule was added to end.
    expect(sort?.severity).toBe('error');
    expect(sort?.path).toBe('objects[0].listViews.aging.sort[0]');
  });

  it('carries the flow-template finding through the suite at its own severity', () => {
    const findings = validateReferenceIntegrity(stack);
    const flow = findings.find((f) => f.rule === 'flow-template-unknown-field');
    // A blank in a rendered text slot: advisory. (Its filter-position ERROR
    // went with the dialect that read a token there, #19939.)
    expect(flow?.severity).toBe('warning');
    expect(flow?.message).toContain("'{{ record.budget }}'");
  });

  it('concatenates in list order and carries the common finding shape', () => {
    const findings = validateReferenceIntegrity(stack);
    expect(findings.length).toBeGreaterThan(0);
    for (const f of findings) {
      expect(['error', 'warning']).toContain(f.severity);
      expect(typeof f.rule).toBe('string');
      expect(typeof f.where).toBe('string');
      expect(typeof f.path).toBe('string');
      expect(typeof f.message).toBe('string');
      expect(typeof f.hint).toBe('string');
    }
    // Object references run first, react page props last.
    expect(findings[0].rule).toBe('object-reference-unknown');
    expect(findings[findings.length - 1].rule).toBe('react-prop-missing-required');
  });

  it('returns nothing for an empty stack', () => {
    expect(validateReferenceIntegrity({})).toEqual([]);
  });
});

describe('reference-integrity — a non-record entry in `stack.objects` (#15494)', () => {
  /**
   * One case per rule that resolves through the shared `indexObjectGraph`
   * seam. Enumerated from the source rather than written from memory —
   * `git grep -l indexObjectGraph packages/lint/src` names four rules:
   * `validateObjectFieldRefs`, `validateListViewFieldRefs`,
   * `validateDatasetReferences` and `validateWidgetBindings`. The first three
   * are the suite members and are the table below.
   *
   * ⛔ `validateWidgetBindings` is deliberately ABSENT, and not because it is
   * fixed. It is not a suite member (it runs on `os doctor` via
   * `AUTHORING_RULES`), and it carries a SECOND, independent null dereference
   * of its own — `validate-widget-bindings.ts:465`, in the aggregate-coherence
   * pass that runs BEFORE it ever reaches this seam — so the seam guard cannot
   * reach it. Measured after this change:
   *   THROW validateWidgetBindings { objects: [null] }
   *     TypeError: Cannot read properties of null (reading 'name')
   *       at validateWidgetBindings (src/validate-widget-bindings.ts:465:18)
   * That file is held by another in-flight change, so the repair is filed as
   * #15552 rather than ridden here — together with the wider inventory the same
   * measurement turned up: 13 of 42 `AUTHORING_RULES` entries throw on this
   * input through five more unguarded readers of `stack.objects`, three of them
   * inside this very suite (`validate-object-references.ts`,
   * `indexObjectSearchTargets`, `indexObjectFields`). So the suite ENTRY POINT
   * still throws on `{ objects: [null] }` after this change; what this file
   * pins is the seam, per member, and no more than that.
   *
   * Each case asserts BOTH halves: the junk entry is not a crash, and the
   * valid object beside it is still judged — a guard that returned early would
   * satisfy the first half while silently deleting the rule.
   */
  const validObject = {
    name: 'crm_lead',
    fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'currency', label: 'Amount' } },
    // `nope` exists nowhere on the object — one dangling name per position, so
    // each member below has something of its own to report.
    highlightFields: ['name', 'nope'],
    listViews: { all: { type: 'grid', columns: ['name', 'nope'] } },
  };
  // `validateDatasetReferences` returns before the seam when a stack declares
  // no datasets, so the table's stack carries one — without it that member's
  // case would pass without ever reaching the code under test.
  const datasets = [
    { name: 'lead_ds', object: 'crm_lead', dimensions: [{ field: 'nope' }], measures: [] },
  ];

  const members: ReadonlyArray<[string, (s: Record<string, unknown>) => Array<{ rule: string; path: string }>, string, string]> = [
    ['validateObjectFieldRefs', validateObjectFieldRefs, 'object-field-ref-unknown', 'objects[1].highlightFields[1]'],
    ['validateListViewFieldRefs', validateListViewFieldRefs, 'list-view-field-unknown', 'objects[1].listViews.all.columns[1]'],
    ['validateDatasetReferences', validateDatasetReferences, 'dataset-field-unknown', 'datasets[0].dimensions[0].field'],
  ];

  for (const [name, run, rule, path] of members) {
    it(`${name}: a lone junk entry is skipped, not thrown`, () => {
      expect(() => run({ objects: [null], datasets })).not.toThrow();
      expect(() => run({ objects: [undefined, 'junk', 7], datasets })).not.toThrow();
    });

    it(`${name}: the valid object beside a junk entry is still judged`, () => {
      const findings = run({ objects: [null, validObject], datasets });
      const hit = findings.find((f) => f.rule === rule);
      expect(hit, `${name} kept judging past the junk entry`).toBeDefined();
      // The path still counts the junk entry: the guard drops it from the
      // GRAPH, while each member's own loop keeps walking the raw array, so
      // reported positions stay stable against the author's file.
      expect(hit!.path).toBe(path);
    });
  }
});
