// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #4716 — the OBJECT write door, at its narrowed, adjudicated scope.
 *
 * Object writes are the hottest metadata path in the product: Studio's field
 * editor reaches `saveMetaItem` on every publish, and for a tenant it is the
 * ONLY door (`os lint` cannot see a `sys_metadata` overlay row). #4463's P1
 * deliberately gated `flow` first; this file pins the P2 crossing — and,
 * just as deliberately, its FENCES.
 *
 * The 2026-08-18 adjudication on #4716 ruled the scope by TIER:
 *
 *  - the five GATING rules carrying the object-writes reason cross together
 *    (`validateFunctionalCompleteness`, `validateManagedApiMethods`,
 *    `lintAutonumberFormats`, `validateRuleCompilability`,
 *    `validateRuleSchemaFormats`). Their false-positive budget was EXEMPTED on
 *    a measured 0 refusals across 75 real object declarations from two
 *    authoring lineages — a lower bound, since every measured population is
 *    authored config-file metadata — with a post-launch replay of stored
 *    overlay rows as the standing audit;
 *  - the ADVISORY-tier object rules do NOT ride. They cannot refuse a
 *    write at all, and the measured ~8-advisories-per-object-write designer
 *    noise they would add is a UX decision with its own card, not a
 *    `runtimeTypes` edit. The fence is pinned below BY NAME so a later
 *    widening moves this line consciously rather than by drift. The
 *    adjudication fenced six; one, `lintUnscopedDeclaredIndexes`, left the
 *    advisory tier at protocol 18 (#5082 — bare `unique: true` on a declared
 *    index became an error) and is pinned on its own below: still off this
 *    door, because the door's own parse refuses the spelling first.
 *
 * The six refusal cases are the adjudication's own non-vacuity controls — the
 * six synthetic broken bodies the measurement round pushed through the gate
 * differential to prove the zero was a fact about the corpus and not about the
 * harness (issue #4716, comment 5328421898). They are permanent here so the
 * evidence the exemption rests on cannot rot silently.
 */
import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { describe, expect, it } from 'vitest';
import { AUTHORING_RULES } from './authoring-rules.js';
import { lintDuplicateFieldLabels } from './lint-duplicate-field-labels.js';
import { REFERENCE_INTEGRITY_RULES } from './reference-integrity-suite.js';
import {
  runRuntimeAuthoringRules,
  runtimeAuthoringRulesFor,
  runtimeGatedTypes,
  stackKeyForType,
} from './runtime-gate.js';

/** The five gating rules the adjudication crossed, in registry order. */
const CROSSED = [
  'validateFunctionalCompleteness',
  'validateManagedApiMethods',
  'lintAutonumberFormats',
  'validateRuleCompilability',
  'validateRuleSchemaFormats',
] as const;

/**
 * The advisory rules the adjudication fenced OUT, by name — five of its six.
 * The sixth, `lintUnscopedDeclaredIndexes`, became gating at protocol 18
 * (#5082) and has its own case below.
 */
const FENCED = [
  'validateRecordTitle',
  'validateSemanticRoles',
  'lintLivenessProperties',
  'lintUniqueDeclarations',
  'lintLegacyOrganizationComposites',
] as const;

/**
 * A stored sibling, clean under every object-gated rule, so the differential's
 * baseline contributes nothing and every asserted finding is unambiguously the
 * write's own. Same-name writes below exercise the replace-not-erase update
 * path (`buildRuntimeWriteSnapshots`), not an insert into an empty tenant.
 */
const STORED = [
  { name: 'leave_request', sharingModel: 'private', fields: { owner: { type: 'text' } } },
];

/**
 * A clean object body. `sharingModel` is authored on every fixture in this
 * file so `validateSecurityPosture` — at this door since #8310, not this
 * card's doing — contributes no `security-owd-unset` and each control stays
 * surgical about the one rule it exists to fire.
 */
const cleanObject = (over: Record<string, unknown> = {}) => ({
  name: 'leave_request',
  label: 'Leave Request',
  sharingModel: 'private',
  fields: { owner: { type: 'text' } },
  ...over,
});

/**
 * [#30095] A field map carrying each sort verdict: `owner` has no `sortable`
 * key, `priority` declares `sortable: true`, `body` declares `sortable: false`
 * and `score` is a virtual `formula`.
 */
const SORT_FIELDS = {
  owner: { type: 'text' },
  priority: { type: 'number', sortable: true },
  body: { type: 'textarea', sortable: false },
  score: { type: 'formula', expression: 'record.priority * 2' },
};

const gateObject = (item: unknown, context: object = { objects: STORED }) =>
  runRuntimeAuthoringRules({ type: 'object', item, context });

/** The one error the write ADDED, asserted with its full 422 envelope keys. */
const expectSingleRefusal = (item: unknown, rule: string) => {
  const result = gateObject(item);
  const errs = result.errors.map((f) => f.rule);
  const f = result.errors.find((e) => e.rule === rule);
  expect(f, `expected [${rule}] among added errors, got: ${JSON.stringify(errs)}`).toBeDefined();
  // The 422 envelope's four keys (#4463 D3): the caller turns `errors` into
  // `err.issues` verbatim, so a finding without them is a refusal an author
  // cannot act on.
  expect(f!.severity).toBe('error');
  expect((f!.path ?? '').length).toBeGreaterThan(0);
  expect((f!.where ?? '').length).toBeGreaterThan(0);
  expect((f!.message ?? '').length).toBeGreaterThan(10);
  return result;
};

describe('the object write door dispatches at the adjudicated scope (#4716)', () => {
  it('dispatches `object` writes to the five crossed rules plus the two already at the door', () => {
    expect(runtimeGatedTypes()).toContain('object');
    expect(stackKeyForType('object')).toBe('objects');
    // Exact, in registry order — "clean" and "nothing ran" must stay
    // distinguishable, and a rule silently joining or leaving this door is
    // precisely the drift this pin exists to catch.
    expect(runtimeAuthoringRulesFor('object').map((r) => r.name)).toEqual([
      // [#22019] The build's expression rule joins, for some of its passes: a
      // formula field's `expression` — the `validateExpression` verdict the
      // docs say backs metadata registration — and (#22032 passes 1 to 4) the
      // validation-rule predicates, the field-rule slots, option `visibleWhen`
      // and the object's own action predicates. Its passes over the stack's
      // other collections stay off this door inside the rule
      // (`StackExpressionOptions`); both halves are pinned in
      // `runtime-gate.object-formula-writes.test.ts`.
      'validateStackExpressions',
      'validateFunctionalCompleteness',
      'validateManagedApiMethods',
      // [#37397] Joins as its card asks: a Change Owner cascade that can never
      // run is refused at this door as `os validate` refuses it. The door
      // cases are in `runtime-gate.transfer-cascade-writes.test.ts`.
      'validateTransferCascades',
      // [#36083] A ruled join (L2 N4, filing gate 7627703965): an object write
      // that makes a field a stored dataset totals ungrouped `record`-mode
      // newly breaks that dataset's compile, so it is refused naming it. A
      // dataset already ungrouped before the write is cancelled by the stored
      // pass. Door cases in `validate-dataset-record-mode-measures.test.ts`.
      'validateDatasetRecordModeMeasures',
      'validateBalanceSplits', // #46940 — a balance grouped in a way its query is refused for
      'validatePresetComparands', // #8793 — at this door before #4716
      // [#15254] The reference-integrity suite, dispatched here so its
      // object-judging members run. The entry arrives; the suite's per-member
      // `runtimeTypes` decides who judges the snapshot, and every member that
      // does not name `object` keeps `['flow','view']` or the frozen `['flow']`
      // default. Before this, the only door a Studio tenant has ran no
      // reference-integrity rule at all on an object write.
      //
      // [#15495] The roster line is UNCHANGED by the two field-existence
      // crossings that card added — the entry was already here, and which
      // MEMBERS judge an object snapshot is the suite's own finer axis. That
      // axis is pinned by name in its own case below, so a member joining or
      // leaving the object door is caught by something even though this exact
      // list cannot move.
      'validateReferenceIntegrity',
      // [#29007] A ruled join (6574393684, letter B): `titleFormat` is refused
      // at the metadata save gate and by `os validate`. Its refusal and the
      // re-save of a stored row that carries it are in the cases below.
      'validateTitleFormatRetired',
      // A state machine with no entry guard, judged on the object's own body
      // (`validate-inert-object-declarations.ts`).
      'validateInertObjectDeclarations',
      'lintAutonumberFormats',
      // A ruled join: the card's acceptance names this door. R13 judges a
      // roll-up's aggregand against the child objects the snapshot carries
      // and its child object against the deployment's names; the door
      // controls are in the roll-up describe below.
      'lintSummaryRollups',
      // [#35143] The card names this door for the Data model family: a
      // `reference` on a type that reads none (error) and a count-named
      // relationship (warning), judged on the written object's own fields.
      'validateSummaryReadableColumns',
      'lintFieldReferenceShapes',
      // [#37435] An advisory join, the card's own: an option `color` the
      // option badge renders neutral (`field/option-color-renders-neutral`),
      // judged on the written object's own options. Not a fenced rule: it
      // fires on none of the platform's or the examples' option colours.
      'lintOptionColors',
      // Joins as the card's ruling names it (error at the author door): two
      // visible fields an object serves under one label. The door cases are
      // in the duplicate-label describe below.
      'lintDuplicateFieldLabels',
      'validateSecurityPosture', // #8310 — at this door before #4716
      // [#19370] `security-role-word` joins this door, and NOT silently —
      // which is the distinction this pin exists to draw. The maintainer
      // ruling (batch #203 item 3, letter B) moved the vocabulary freeze from
      // `CLI_ONLY` to `CLI_AND_RUNTIME` declaring the write type of all six
      // collections it judges, `object` among them, so an object whose name,
      // a field, an action or a field-group header carries the reserved word
      // `role` is refused at the write door and not only by `os lint`.
      // Written in here the same way #15254 wrote `validateReferenceIntegrity`
      // in: a ruled join is a line in this list, a drift is a red test.
      'validateSecurityRoleWord',
      // [#25234] Both join, as ruled joins. An object's `membershipKeys`
      // filter is an RLS clause, and an object write can drop a declared key
      // (or break a `defaultRowScope`) that a stored policy reads, so the RLS
      // rule judges object writes; the declarations rule refuses a key whose
      // two columns cannot resolve, at the only door that writes one.
      'validateRlsPredicateEnforceability',
      'validateMembershipKeyDeclarations',
      'validateRuleCompilability',
      // Joins with its card's acceptance ("refused at validate, build or
      // publish"): an object write carries its inline `actions[]`, the second
      // place an action body is published, so a body that does not compile
      // in the runtime's wrapper is refused here as at the `action` door. Its
      // door cases are in `validate-action-body-compiles.test.ts`.
      'validateActionBodyCompiles',
      // [#35143] The same reading, one question over: an inline action body that
      // writes through `ctx.api` with no `api.write` grant. Door cases in
      // `validate-action-body-capabilities.test.ts`.
      'validateActionBodyCapabilities',
      // An inline action body whose `ctx.api` `update` carries fields as options.
      // Door cases in `validate-body-update-options.test.ts`.
      'validateBodyUpdateOptions',
      // The same for `delete` with an argument that is no options bag. Door cases
      // in `validate-body-delete-options.test.ts`.
      'validateBodyDeleteOptions',
      // A write method no script can run (`upsert`, `updateMany`, …). Door cases
      // in `validate-body-unrunnable-writes.test.ts`.
      'validateBodyUnrunnableWrites',
      // Its sibling for a read that always throws. Door cases in
      // `validate-body-unrunnable-reads.test.ts`.
      'validateBodyUnrunnableReads',
      'validateRuleSchemaFormats',
      // [#39441] A validation rule's predicate comparing a choice field with an
      // option label: the object write carries the rules it judges. Door cases
      // in `validate-validation-rule-option-labels.test.ts`.
      'validateValidationRuleOptionLabels',
      // An inline action open to AI that deletes, or is marked `variant: 'danger'`,
      // without `ai.requiresConfirmation: true`: the object write carries the action it
      // judges, and the ruling asks for the advisory in the draft's verdict. It
      // speaks only of such an action. Door cases in
      // `validate-action-delete-confirmation.test.ts`.
      'validateActionDeleteConfirmation',
    ]);
  });

  it('the fenced advisory-tier object rules do NOT ride — the Q2 fence, by name', () => {
    const atDoor = new Set(runtimeAuthoringRulesFor('object').map((r) => r.name));
    for (const name of FENCED) {
      expect(atDoor.has(name), `${name} reached the object write door — the #4716 adjudication `
        + `fenced the advisory tier out (the measured ~8-advisories-per-write designer noise). `
        + `Crossing it is a UX/volume decision with its own card, not a runtimeTypes edit.`).toBe(false);
      const entry = AUTHORING_RULES.find((r) => r.name === name);
      expect(entry, `${name} left AUTHORING_RULES — re-point this fence or retire it`).toBeDefined();
      expect(entry!.tier, `${name} changed tier — this fence pins the ADVISORY rules; a severity `
        + `change needs its own PR and re-opens the crossing question for the rule`).toBe('advisory');
      // [#19542] The fence is about the OBJECT door, and until this card every
      // fenced rule happened to be off the runtime surface ENTIRELY, so "is
      // there a substantive `surfaceReason`?" was a faithful proxy for it.
      // `lintLivenessProperties` crossed for `email_template` / `mapping` and
      // broke the proxy without touching the thing it stood for — it owes no
      // `surfaceReason` once it is on the surface, and the registry's own
      // guard is what asks for one on a rule that is off it.
      //
      // So the fence now asks the NARROWER question, directly. ⚠️ Read that as
      // what it is, because an earlier draft of this comment called it «the
      // stronger arm» and that was false: `runtimeAuthoringRulesFor` IS
      // `surfaces ∋ 'runtime-publish' ∧ runtimeTypes ∋ 'object'`, so the
      // crossed arm is IMPLIED by the `atDoor.has(name) === false` assertion
      // above and adds no discriminating power of its own. Against the clause
      // it replaces it is strictly WEAKER: `surfaceReason ≥ 40`, with the
      // wiring guard behind it, meant a fenced advisory rule could not sit on
      // the runtime surface at all without prose; now one may cross to `view`,
      // `permission` or `page` with no second pin.
      //
      // That relaxation is deliberate and is faithful to #4716's remit, which
      // is the OBJECT door and nothing else — an object crossing is still
      // refused here, pinned by ablation. What is NOT claimed is that the new
      // arm guards anything the old one did beyond that door. A fenced rule
      // crossing to some other door is a decision for whoever makes it; this
      // fence no longer asks about it, and says so rather than implying it.
      if (entry!.surfaces.includes('runtime-publish')) {
        expect(entry!.runtimeTypes ?? [], `${name} is on the runtime surface AND declares `
          + `'object' — the #4716 adjudication fenced the advisory tier out of THIS door; `
          + `crossing it is a UX/volume decision with its own card`).not.toContain('object');
      } else {
        expect((entry!.surfaceReason ?? '').length, `${name} sits off the runtime surface with no `
          + `substantive reason`).toBeGreaterThanOrEqual(40);
      }
    }
    // And the five crossed rules really are gating tier — the exemption's
    // arithmetic (refusal risk lives only in `error`-capable rules) holds
    // only while this stays true.
    for (const name of CROSSED) {
      const entry = AUTHORING_RULES.find((r) => r.name === name)!;
      expect(entry.tier, `${name} is no longer gating — the #4716 exemption priced five gating `
        + `rules; a tier change moves it out of that ruling`).toBe('gating');
      expect(entry.runtimeTypes ?? []).toContain('object');
    }
  });

  it('`lintUnscopedDeclaredIndexes` left the fence as GATING (#5082) and still does not ride: the door parse refuses first', () => {
    // Protocol 18 refuses bare `unique: true` on a declared index (ADR-0120
    // D7), so the rule that reports it emits `error` and is gating — the
    // severity change the fence above says needs its own PR. It is still NOT
    // at the object door, for a reason that is not the advisory-volume one:
    // `saveMetaItem` parses the body against ObjectSchema before the
    // authoring gate runs, and `IndexSchema.unique` refuses the spelling there
    // with the same prescription, so a crossing could never fire.
    const entry = AUTHORING_RULES.find((r) => r.name === 'lintUnscopedDeclaredIndexes');
    expect(entry, 'lintUnscopedDeclaredIndexes left AUTHORING_RULES').toBeDefined();
    expect(entry!.tier).toBe('gating');
    expect(entry!.surfaces).not.toContain('runtime-publish');
    expect(entry!.surfaceReason ?? '').toMatch(/IndexSchema\.unique refuses bare `true`/);
    expect(runtimeAuthoringRulesFor('object').map((r) => r.name)).not.toContain('lintUnscopedDeclaredIndexes');
  });

  // ── [#15495] The MEMBER surface of the reference-integrity suite ──
  //
  // The roster case above pins which AUTHORING_RULES entries reach this door.
  // The suite is ONE of those entries, so that list cannot say which of its
  // members judge an object snapshot — and that is the axis this card moved.
  // Written out rather than derived, exactly as the `view` twin in
  // `runtime-gate.view-writes.test.ts` is, so a fourth crossing has to be
  // argued here instead of arriving by drift.

  it('pins the member surface: exactly the crossed members declare `object`', () => {
    const crossed = REFERENCE_INTEGRITY_RULES
      .filter((r) => (r.runtimeTypes ?? ['flow']).includes('object'))
      .map((r) => r.name);
    // In registry order. `validateObjectFieldRefs` is #15254's crossing (the
    // object's OWN field-name lists); the two above it are this card's, and
    // they are the same KIND — a field name written in metadata, resolved
    // against `stack.objects`, the one collection every per-write snapshot
    // carries, so neither opens a missing-collection false-positive channel.
    // Each was measured over the shipped object corpus before crossing (116
    // objects, 0 findings, precision 1.0); the comments on the members carry
    // the populations, and the four controls below are the non-vacuity half.
    // [#26847] `validateChartBindings` is the fourth, for an object's built-in
    // `listViews` charts: resolved against `stack.datasets`, a collection every
    // per-write snapshot carries. Measured over the shipped object corpus (no
    // object list view charts, 0 findings); its door pins live in
    // `validate-chart-bindings.test.ts`.
    // [#27069] `validateRelatedListRefs` is the door's copy of the verdict
    // `defineStack` gives a related-list name matching no inbound FK: resolved
    // against `stack.objects`, so no missing-collection channel. The keys are
    // new (0 shipped declarations, 0 findings); its controls are below.
    // [#30095] `validateSortableFields` is the sixth, the adjudication this pin
    // used to hold open: an object's built-in `listViews.*.sort`, resolved
    // against `stack.objects`. Measured over the shipped object corpus (127
    // objects, 102 list views, 113 sort keys, 0 findings); its controls are
    // below.
    // [#46730] `validateObjectReferences` judges the written object's own fields
    // alone at this door (`objectWrite`): does each target exist in the deployment.
    // Its pins live in `runtime-gate.package-closure.test.ts`.
    expect(crossed).toEqual([
      'validateObjectReferences',
      'validateSearchableFields',
      'validateSortableFields',
      'validateListViewFieldRefs',
      'validateObjectFieldRefs',
      'validateRelatedListRefs',
      'validateChartBindings',
      // [#32666] The seventh, and the first whose subjects are not on the
      // written object: the written package's live flows, carried on an object
      // write as judged subjects (`RuntimeStackContext.flows`). Measured over
      // the shipped corpus, 0 findings; its pins live in
      // `runtime-gate.object-readonly-flow-writes.test.ts`.
      'validateReadonlyFlowWrites',
      // [ADR-0162 D5] The eighth, the same kind as the seventh: the written
      // package's live flows as judged subjects, the opening conditions of an
      // approval on a field the object closes on. No shipped object declares
      // `closedStates`, so it reads nothing over the shipped corpus (0
      // findings); its pins live in `runtime-gate.approval-closed-states.test.ts`.
      'validateApprovalClosedStates',
      // [#41954] Its hook twin: the package's live hooks, whose `condition`
      // reads through a field this write makes a reference. Same subject pass.
      'validateHookConditionTraversals',
    ]);
    // Every crossed member still judges flow snapshots — the #4463 P1 surface
    // is not narrowed by the member axis existing.
    const offFlow = REFERENCE_INTEGRITY_RULES
      .filter((r) => !(r.runtimeTypes ?? ['flow']).includes('flow'))
      .map((r) => r.name);
    // [#41954] The one member off it judges the live hooks an object write
    // carries, a collection no flow snapshot holds; a stack's hooks are
    // `validateStackExpressions`' on every other run.
    expect(offFlow).toEqual(['validateHookConditionTraversals']);
  });

  it('REFUSES an object whose searchableFields names a field it does not have', () => {
    // The ADR-0061 canonical set, on the object itself. Before this card the
    // door read it with nothing: `searchable-field-unknown` existed and was
    // `error`, but only a CLI ran it, and a Studio tenant has no CLI.
    const result = expectSingleRefusal(
      cleanObject({ searchableFields: ['owner', 'gone_field'] }),
      'searchable-field-unknown',
    );
    const f = result.errors.find((e) => e.rule === 'searchable-field-unknown')!;
    // Name-keyed on the wire (#10064), and the author reads back what they typed.
    expect(f.path).toBe('objects.leave_request.searchableFields[1]');
    expect(f.message).toContain('gone_field');
  });

  it('REFUSES an object whose searchableFields names a credential field the engine never searches', () => {
    // The same rule's credential arm, at the publish door: the engine withholds
    // a `secret` / `password` column from every search (ADR-0100), so the
    // declaration is refused where a Studio tenant writes it.
    const result = expectSingleRefusal(
      cleanObject({
        fields: { owner: { type: 'text' }, api_key: { type: 'secret' } },
        searchableFields: ['owner', 'api_key'],
      }),
      'searchable-field-unsearchable',
    );
    const f = result.errors.find((e) => e.rule === 'searchable-field-unsearchable')!;
    expect(f.path).toBe('objects.leave_request.searchableFields[1]');
    expect(f.message).toContain("is a 'secret' field, a credential");
  });

  it('publishes an object whose searchableFields names a lookup, and returns the advisory', () => {
    // The runtime scans the entry (over the stored id), so the door says what
    // search does with it and refuses nothing.
    const result = gateObject(
      cleanObject({
        fields: { owner: { type: 'text' }, caller: { type: 'lookup', reference: 'leave_request' } },
        searchableFields: ['owner', 'caller'],
      }),
    );
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.advisories.filter((a) => a.rule === 'searchable-field-by-record-id').map((a) => a.path)).toEqual([
      'objects.leave_request.searchableFields[1]',
    ]);
  });

  it('REFUSES an object whose built-in list view names a column it does not have', () => {
    const result = expectSingleRefusal(
      cleanObject({ listViews: { all: { label: 'All', columns: ['owner', 'gone_column'] } } }),
      'list-view-field-unknown',
    );
    const f = result.errors.find((e) => e.rule === 'list-view-field-unknown')!;
    expect(f.path).toBe('objects.leave_request.listViews.all.columns[1]');
    expect(f.message).toContain('gone_column');
  });

  // [#30095] The sort axis of the same built-in list view. The list door
  // refuses each of these `400 INVALID_SORT` on the view's first fetch and
  // every fetch after it, so the object door refuses the declaration.
  it.each([
    ['a field that declares `sortable: false`', 'body', 'sort-field-unsortable', 'declares `sortable: false`'],
    ['a virtual `formula` field', 'score', 'sort-field-unsortable', "a virtual 'formula' field"],
    ['a name the object does not have', 'gone_field', 'sort-field-unknown', 'gone_field'],
  ])('REFUSES an object whose built-in list view sorts by %s', (_label, field, rule, said) => {
    const result = expectSingleRefusal(
      cleanObject({
        fields: SORT_FIELDS,
        listViews: { inbox: { label: 'Inbox', columns: ['owner'], sort: [{ field, order: 'asc' }] } },
      }),
      rule,
    );
    const sortErrors = result.errors.filter((e) => e.rule.startsWith('sort-field-'));
    expect(sortErrors.map((e) => e.path)).toEqual(['objects.leave_request.listViews.inbox.sort[0]']);
    expect(sortErrors[0]!.message).toContain(said);
  });

  it('CONTROL — the same list view sorting by a sortable field publishes, and the member ran', () => {
    for (const field of ['owner', 'priority']) {
      const result = gateObject(
        cleanObject({
          fields: SORT_FIELDS,
          listViews: { inbox: { label: 'Inbox', columns: ['owner'], sort: [{ field, order: 'asc' }] } },
        }),
      );
      expect(result.errors, `${field}: ${JSON.stringify(result.errors)}`).toEqual([]);
      expect(result.rulesRun).toContain('validateReferenceIntegrity');
    }
  });

  it('a clean object carrying BOTH declarations publishes — the refusal is about the reference', () => {
    // The other half of each control above: the same two keys, every name
    // resolving, and the door adds nothing. Without this, "refuses a dangling
    // name" and "refuses the key" are indistinguishable.
    const result = gateObject(
      cleanObject({
        fields: { owner: { type: 'text' }, subject: { type: 'text' } },
        searchableFields: ['owner', 'subject'],
        listViews: { all: { label: 'All', columns: ['owner', 'subject'] } },
      }),
    );
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    // The suite RAN — the zero is a clean verdict, not a dead gate.
    expect(result.rulesRun).toContain('validateReferenceIntegrity');
  });

  it('a `view` write still dispatches both members exactly as before — the crossing is additive', () => {
    // The control the #9313 surface owes this card: adding `object` to a
    // member's `runtimeTypes` must not disturb the type it already judged. A
    // flattened list overlay is the shape `PUT /api/v1/meta/view` carries.
    const overlay = {
      name: 'case_backlog',
      viewKind: 'list',
      data: { provider: 'object', object: 'leave_request' },
      columns: ['owner', 'gone_column'],
      searchableFields: ['owner', 'gone_field'],
    };
    const result = runRuntimeAuthoringRules({
      type: 'view',
      item: overlay,
      context: { objects: STORED },
    });
    const rules = result.errors.map((e) => e.rule);
    expect(rules, JSON.stringify(result.errors)).toContain('list-view-field-unknown');
    expect(rules, JSON.stringify(result.errors)).toContain('searchable-field-unknown');
  });

  // ── The six refusal controls — the exemption's non-vacuity evidence ──
  //
  // Each body is one a tenant could save through Studio/REST/MCP today:
  // Zod-green at the per-type parse, broken in a way only these rules judge.
  // Before #4716 every one of them published clean at this door.

  it('REFUSES a format rule whose regex does not compile (validateRuleCompilability)', () => {
    expectSingleRefusal(
      cleanObject({
        validations: [{ name: 'tax_format', type: 'format', field: 'owner', regex: '([' }],
      }),
      'validation-rule-regex-uncompilable',
    );
  });

  it('REFUSES a json_schema rule ajv cannot compile (validateRuleCompilability)', () => {
    // `required` must be an array; the runtime's `checkJsonSchema` would log
    // "uncompilable — skipped" and enforce NOTHING, forever (#4762).
    expectSingleRefusal(
      cleanObject({
        validations: [
          { name: 'payload_shape', type: 'json_schema', field: 'owner', schema: { required: 'name' } },
        ],
      }),
      'validation-rule-json-schema-uncompilable',
    );
  });

  it('REFUSES a json_schema rule naming an unregistered format (validateRuleSchemaFormats)', () => {
    // `emial` compiles under `strict: false` — ajv drops the keyword and the
    // rule enforces nothing for it (#5178). The record is ACCEPTED, which is
    // the silent direction; this is the door that makes it loud.
    expectSingleRefusal(
      cleanObject({
        validations: [
          {
            name: 'contact_shape',
            type: 'json_schema',
            field: 'owner',
            schema: { type: 'object', properties: { e: { type: 'string', format: 'emial' } } },
          },
        ],
      }),
      'validation-rule-json-schema-unknown-format',
    );
  });

  it('REFUSES a managed object advertising verbs its affordances close (validateManagedApiMethods)', () => {
    // The #7521 shape: `platform` bucket, `userActions` closing every write,
    // `enable.apiMethods` advertising `create`/`update` anyway. The registry
    // strips the verbs at boot behind a console.warn nobody reads.
    expectSingleRefusal(
      cleanObject({
        name: 'sys_environment_like',
        managedBy: 'platform',
        userActions: { create: false, edit: false, delete: false },
        enable: { apiEnabled: true, apiMethods: ['get', 'list', 'create', 'update'] },
      }),
      'object/managed-api-method-unaffordable',
    );
  });

  it('REFUSES an autonumber format referencing a field the object does not carry (lintAutonumberFormats)', () => {
    expectSingleRefusal(
      cleanObject({
        fields: {
          owner: { type: 'text' },
          task_no: { type: 'autonumber', autonumberFormat: '{plan_no}{000}' },
        },
      }),
      'autonumber-references-unknown-field',
    );
  });

  it('REFUSES a summary field declaring no summaryOperations (validateFunctionalCompleteness)', () => {
    // ADR-0078: Zod-valid and fully inert — the field reads 0 forever while
    // authoring reports success (cloud#687's failure, at the door it ships from).
    expectSingleRefusal(
      cleanObject({
        fields: { owner: { type: 'text' }, total: { type: 'summary' } },
      }),
      'field/summary-without-operations',
    );
  });

  it('REFUSES an object that declares a titleFormat (validateTitleFormatRetired)', () => {
    // [#29007] Ruling of record 6574393684, letter B: the stamped or explicit
    // `nameField` outranks the template, so a save that accepted it was a
    // silent no-op. The refusal carries the describe's prescription.
    const result = expectSingleRefusal(cleanObject({ titleFormat: '{owner} @ {owner}' }), 'title-format-retired');
    const f = result.errors.find((e) => e.rule === 'title-format-retired')!;
    expect(f.message).toContain('migrate to nameField');
    expect(result.errors.map((e) => e.rule)).toEqual(['title-format-retired']);
  });

  it('REFUSES the re-save of a stored object that already carries a titleFormat — "Re-saving a row is writing it"', () => {
    // [#29007] The stored row keeps parsing and reading; it is refused when it
    // is next saved. The differential charges a finding on the written item
    // to the write whatever the stored row held.
    const stored = [{ ...STORED[0], titleFormat: '{owner}' }];
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: cleanObject({ titleFormat: '{owner}' }),
      context: { objects: stored },
    });
    expect(result.errors.map((e) => e.rule)).toEqual(['title-format-retired']);
    // …and the same re-save without the key publishes (the control).
    const healed = runRuntimeAuthoringRules({ type: 'object', item: cleanObject(), context: { objects: stored } });
    expect(healed.errors, JSON.stringify(healed.errors)).toEqual([]);
  });

  // ── What must NOT change ─────────────────────────────────────────────

  it('publishes a clean object write with every rule having RUN', () => {
    const result = gateObject(cleanObject());
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.advisories, JSON.stringify(result.advisories)).toEqual([]);
    // "clean" and "nothing ran" must stay distinguishable.
    expect(result.rulesRun).toEqual([
      'validateStackExpressions', // [#22019] — see the roster pin above
      'validateFunctionalCompleteness',
      'validateManagedApiMethods',
      'validateTransferCascades', // [#37397] — see the roster pin above
      'validateDatasetRecordModeMeasures', // [#36083] — see the roster pin above
      'validateBalanceSplits', // #46940 — a balance grouped in a way its query is refused for
      'validatePresetComparands',
      'validateReferenceIntegrity', // [#15254]
      'validateTitleFormatRetired', // [#29007] — see the roster pin above
      'validateInertObjectDeclarations', // see the roster pin above
      'lintAutonumberFormats',
      'lintSummaryRollups', // see the roster pin above
      'validateSummaryReadableColumns',
      'lintFieldReferenceShapes', // [#35143] — see the roster pin above
      'lintOptionColors', // [#37435] — see the roster pin above
      'lintDuplicateFieldLabels', // see the roster pin above
      'validateSecurityPosture',
      'validateSecurityRoleWord', // [#19370] — see the roster pin above
      'validateRlsPredicateEnforceability', // [#25234] — see the roster pin above
      'validateMembershipKeyDeclarations', // [#25234]
      'validateRuleCompilability',
      'validateActionBodyCompiles', // see the roster pin above
      'validateActionBodyCapabilities', // [#35143] — see the roster pin above
      'validateBodyUpdateOptions', // see the roster pin above
      'validateBodyDeleteOptions', // see the roster pin above
      'validateBodyUnrunnableWrites', // see the roster pin above
      'validateBodyUnrunnableReads', // see the roster pin above
      'validateRuleSchemaFormats',
      'validateValidationRuleOptionLabels', // [#39441] — see the roster pin above
      'validateActionDeleteConfirmation', // see the roster pin above
    ]);
  });

  it('does not blame a clean write for a STORED sibling already in violation (#4463 D4)', () => {
    // A tenant's existing overlay rows may violate rules that did not exist
    // when they were written; the read path keeps serving them and the gate
    // blocks NEW writes only. The differential is what makes that structural:
    // the broken sibling's findings appear in both passes and cancel.
    const brokenStored = {
      name: 'legacy_task',
      sharingModel: 'private',
      fields: { task_no: { type: 'autonumber', autonumberFormat: '{gone_field}{000}' } },
      validations: [{ name: 'bad', type: 'format', field: 'task_no', regex: '([' }],
    };
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: cleanObject(),
      context: { objects: [...STORED, brokenStored] },
    });
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
  });

  it('warning-tier findings from the crossed rules ride the advisory channel, never block', () => {
    // `lintAutonumberFormats`' optional-field arm is `warning`: the referenced
    // field exists but is not required at create time. The write publishes;
    // the author is told on the response channel (#4717), not with a 422.
    const result = gateObject(
      cleanObject({
        fields: {
          owner: { type: 'text' },
          plan_no: { type: 'text' },
          task_no: { type: 'autonumber', autonumberFormat: '{plan_no}{000}' },
        },
      }),
    );
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    const advisory = result.advisories.find((a) => a.rule === 'autonumber-references-optional-field');
    expect(advisory, JSON.stringify(result.advisories)).toBeDefined();
    expect(advisory!.severity).toBe('warning');
  });
});

describe('the object write door refuses a write that serves two visible fields under one label', () => {
  /** The staging pair: an author's `user` field labelled like the injected `owner_id` in zh-CN. */
  const withAssignee = (assignee: Record<string, unknown> = {}) =>
    cleanObject({ fields: { owner: { type: 'text' }, assignee: { type: 'user', label: '负责人', ...assignee } } });

  it('refuses the write that adds the clash', () => {
    const result = expectSingleRefusal(withAssignee(), 'field-label-duplicate');
    const f = result.errors.find((e) => e.rule === 'field-label-duplicate')!;
    expect(f.path).toBe('objects.leave_request.fields');
    expect(f.message).toContain("'assignee' and 'owner_id'");
  });

  it('publishes the same write with the field hidden or labelled apart (the controls)', () => {
    for (const item of [withAssignee({ hidden: true }), withAssignee({ label: '处理人' })]) {
      const result = gateObject(item);
      expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    }
  });

  it('does not charge a stored clash to a sibling write; a re-save of the object itself is judged on its body', () => {
    const stored = [withAssignee()];
    // Every gating rule at this door judges a re-save on the body it sends.
    const resave = gateObject(withAssignee({ description: 'edited' }), { objects: stored });
    expect(resave.errors.map((e) => e.rule)).toEqual(['field-label-duplicate']);
    const healed = gateObject(withAssignee({ label: '处理人' }), { objects: stored });
    expect(healed.errors, JSON.stringify(healed.errors)).toEqual([]);
    const sibling = gateObject(
      { name: 'leave_type', label: 'Leave Type', sharingModel: 'private', fields: { code: { type: 'text' } } },
      { objects: stored },
    );
    expect(sibling.errors, JSON.stringify(sibling.errors)).toEqual([]);
  });
});

/**
 * #33644 — the `object_extension` door judges the clash an extension adds to
 * the object it extends. The door hands the written entry and the target as
 * the registry SERVES it (the injected columns carried as declared fields, the
 * written package's own stored extension left out), which `served()` stands
 * in for; the differential charges the write only with a clash its entry
 * creates.
 */
describe('the object_extension door refuses an extension that adds a field under a label its target already shows', () => {
  const TARGET = {
    name: 'xl_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    fields: { subject: { type: 'text', label: 'Subject' }, status: { type: 'text', label: 'Status' } },
  };
  const served = (obj: Record<string, unknown> = TARGET) => applyInjectedSystemColumns(obj);
  const ext = (fields: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    extend: 'xl_ticket',
    fields,
    ...over,
  });
  const gateExtension = (item: unknown, objects: unknown[] = [served()], storedObjectExtensions?: unknown[]) =>
    runRuntimeAuthoringRules({
      type: 'object_extension',
      item,
      context: { objects },
      ...(storedObjectExtensions !== undefined ? { storedObjectExtensions: storedObjectExtensions as never } : {}),
    });
  const labelErrors = (result: ReturnType<typeof gateExtension>) =>
    result.errors.filter((e) => e.rule === 'field-label-duplicate');
  const atBuild = (stack: Record<string, unknown>) => lintDuplicateFieldLabels(stack).map((f) => f.message);

  it('the rule is on the object_extension door, and still on the object door', () => {
    expect(runtimeAuthoringRulesFor('object_extension').map((r) => r.name)).toContain('lintDuplicateFieldLabels');
    expect(runtimeAuthoringRulesFor('object').map((r) => r.name)).toContain('lintDuplicateFieldLabels');
  });

  it('⭐ LIT — an extension field labelled like the injected owner_id in zh-CN is REFUSED, naming the target, both fields and the label', () => {
    const item = ext({ assignee: { type: 'user', label: '负责人' } });
    const result = gateExtension(item);
    const errs = labelErrors(result);
    expect(errs, JSON.stringify(result.errors)).toHaveLength(1);
    expect(errs[0]!.severity).toBe('error');
    expect(errs[0]!.where).toBe('object "xl_ticket"');
    // Located on the target, keyed by name on the wire.
    expect(errs[0]!.path).toBe('objects.xl_ticket.fields');
    expect(errs[0]!.message).toContain("'assignee' and 'owner_id' under one label \"负责人\" when read in locale zh-CN");
    // Read back to the authored shape, the served owner_id is named as the
    // platform's column, as the build names it.
    expect(errs[0]!.message).toContain("'owner_id' is a column the platform adds");
    // The build's finding over the same entry, byte for byte.
    expect(atBuild({ objects: [TARGET], objectExtensions: [item] })).toEqual([errs[0]!.message]);
  });

  it('⭐ LIT — an extension field labelled like one of the target\'s own fields is REFUSED in the authored pass', () => {
    const errs = labelErrors(gateExtension(ext({ topic: { type: 'text', label: 'Subject' } })));
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toContain("object \"xl_ticket\" shows fields 'subject' and 'topic' under one label \"Subject\", so");
  });

  it('⭐ LIT — an extension whose own two fields share a label the target does not show is REFUSED, naming both fields', () => {
    const item = ext({ a__c: { type: 'number', label: 'Region' }, b__c: { type: 'text', label: 'Region' } });
    expect(TARGET.fields).not.toHaveProperty('region');
    const result = gateExtension(item);
    const errs = labelErrors(result);
    expect(errs, JSON.stringify(result.errors)).toHaveLength(1);
    expect(errs[0]!.path).toBe('objects.xl_ticket.fields');
    expect(errs[0]!.message).toContain("object \"xl_ticket\" shows fields 'a__c' and 'b__c' under one label \"Region\", so");
    expect(atBuild({ objects: [TARGET], objectExtensions: [item] })).toEqual([errs[0]!.message]);
    // The control: the same two fields under labels of their own publish.
    const own = gateExtension(ext({ a__c: { type: 'number', label: 'Region' }, b__c: { type: 'text', label: 'Region code' } }));
    expect(labelErrors(own), JSON.stringify(own.errors)).toEqual([]);
  });

  it('the door\'s hint offers no translation bundle for a clash only a locale shows (the door reads none); the build\'s still does', () => {
    const item = ext({ assignee: { type: 'user', label: '负责人' } });
    const errs = labelErrors(gateExtension(item));
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toContain('when read in locale zh-CN');
    expect(errs[0]!.hint).not.toContain('translation bundle');
    expect(errs[0]!.hint).toContain('Give each visible field its own label');
    const build = lintDuplicateFieldLabels({ objects: [TARGET], objectExtensions: [item] });
    expect(build).toHaveLength(1);
    expect(build[0]!.hint).toContain('(in the translation bundle too, for a locale only a translation clashes in)');
  });

  it('an unrelated extension write (a label of its own, or the clashing field hidden) is not charged (the controls)', () => {
    for (const item of [
      ext({ escalation_level: { type: 'number', label: 'Escalation Level' } }),
      ext({ assignee: { type: 'user', label: '处理人' } }),
      ext({ assignee: { type: 'user', label: '负责人', hidden: true } }),
    ]) {
      const result = gateExtension(item);
      expect(result.rulesRun).toContain('lintDuplicateFieldLabels');
      expect(labelErrors(result), JSON.stringify(result.errors)).toEqual([]);
    }
  });

  it('the target\'s own object save is not blamed for a clash an extension write was refused for', () => {
    const refused = gateExtension(ext({ assignee: { type: 'user', label: '负责人' } }));
    expect(labelErrors(refused)).toHaveLength(1);
    // Refused, the entry is not stored, so the target is served as before;
    // its own save is judged on the body it sends and is clean.
    const save = runRuntimeAuthoringRules({
      type: 'object',
      item: { ...TARGET, description: 'edited' },
      context: { objects: [served()] },
    });
    expect(save.rulesRun).toContain('lintDuplicateFieldLabels');
    expect(save.errors, JSON.stringify(save.errors)).toEqual([]);
  });

  it('a clash the target already carries is not charged to an extension write that does not create it (the differential)', () => {
    const clashing = {
      ...TARGET,
      fields: { ...TARGET.fields, phone: { type: 'phone', label: 'Phone' }, mobile: { type: 'phone', label: 'Phone' } },
    };
    // The control: the target's clash is real, the build reports it.
    expect(atBuild({ objects: [clashing] })).toHaveLength(1);
    const unrelated = gateExtension(ext({ escalation_level: { type: 'number', label: 'Escalation Level' } }), [served(clashing)]);
    expect(labelErrors(unrelated), JSON.stringify(unrelated.errors)).toEqual([]);
    // An entry that joins the clash changes it, and is charged.
    const joins = labelErrors(gateExtension(ext({ fax: { type: 'phone', label: 'Phone' } }), [served(clashing)]));
    expect(joins).toHaveLength(1);
    expect(joins[0]!.message).toContain("'fax', 'mobile' and 'phone' under one label \"Phone\"");
  });

  it('folds the entry among the target\'s other packages\' extensions by priority, as the build does', () => {
    // Another package's extension adds `region` at the default priority; the
    // served target carries it as a plain field.
    const other = { extend: 'xl_ticket', fields: { region: { type: 'text', label: 'Region' } } };
    const servedWithOther = served({ ...TARGET, fields: { ...TARGET.fields, region: other.fields.region } });
    const item = ext({ region: { type: 'text', label: 'Subject' } });
    // A tie at one priority leaves the field out at the build: which
    // definition wins is registration order.
    expect(
      atBuild({ objects: [TARGET], packages: [{ manifest: { objectExtensions: [other] } }, { manifest: { objectExtensions: [item] } }] }),
    ).toEqual([]);
    expect(labelErrors(gateExtension(item, [servedWithOther], [other]))).toEqual([]);
    // Without the other packages' priorities the door would judge the written
    // definition alone (the reading the stated extensions exist to correct).
    expect(labelErrors(gateExtension(item, [servedWithOther]))).toHaveLength(1);
    // A higher priority wins outright, at the build and at the door alike.
    const winning = ext({ region: { type: 'text', label: 'Subject' } }, { priority: 210 });
    expect(labelErrors(gateExtension(winning, [servedWithOther], [other]))).toHaveLength(1);
  });

  it('an entry that takes a member out of a clash the target already serves is not charged for what is left', () => {
    // The target serves `subject` and `topic` under `Subject`, and another
    // package's extension adds `region` under `Subject` too: one group of three.
    const clashing = { ...TARGET, fields: { ...TARGET.fields, topic: { type: 'text', label: 'Subject' } } };
    const other = { extend: 'xl_ticket', fields: { region: { type: 'text', label: 'Subject' } } };
    const servedClash = served({ ...clashing, fields: { ...clashing.fields, region: other.fields.region } });
    // The control: the three-member group is real, at the build.
    expect(atBuild({ objects: [clashing], objectExtensions: [other] })).toEqual([
      expect.stringContaining("'region', 'subject' and 'topic' under one label \"Subject\""),
    ]);
    for (const item of [
      ext({ region: { type: 'text', label: 'Region' } }, { priority: 210 }),
      ext({ region: { type: 'text', label: 'Subject', hidden: true } }, { priority: 210 }),
      // A tie at the deciding priority leaves `region` out of the comparison.
      ext({ region: { type: 'text', label: 'Region' } }),
    ]) {
      const result = gateExtension(item, [servedClash], [other]);
      expect(result.rulesRun).toContain('lintDuplicateFieldLabels');
      // `'subject' and 'topic'` is the target's own clash, smaller now.
      expect(labelErrors(result), JSON.stringify(result.errors)).toEqual([]);
    }
    // Taking `region` out and putting a new field in under the label is a
    // clash the entry creates, and is charged.
    const swaps = labelErrors(gateExtension(
      ext({ region: { type: 'text', label: 'Region' }, headline: { type: 'text', label: 'Subject' } }, { priority: 210 }),
      [servedClash],
      [other],
    ));
    expect(swaps).toHaveLength(1);
    expect(swaps[0]!.message).toContain("'headline', 'subject' and 'topic' under one label \"Subject\"");
  });

  it('a clashing extension already stored is not charged to the target\'s own object save; the build reports it on the target', () => {
    const stored = { extend: 'xl_ticket', fields: { assignee: { type: 'user', label: '负责人' } } };
    // Stored before the door judged extensions: the registry serves its field
    // on the target.
    const servedWithStored = served({ ...TARGET, fields: { ...TARGET.fields, assignee: stored.fields.assignee } });
    const save = runRuntimeAuthoringRules({
      type: 'object',
      item: { ...TARGET, description: 'edited' },
      context: { objects: [servedWithStored] },
    });
    expect(save.rulesRun).toContain('lintDuplicateFieldLabels');
    // The save is judged on the body it sends, which carries no extension field.
    expect(save.errors, JSON.stringify(save.errors)).toEqual([]);
    // At the build the stack's extension folds onto the declared target, and
    // the clash is reported there.
    const built = lintDuplicateFieldLabels({ objects: [TARGET], objectExtensions: [stored] });
    expect(built.map((f) => f.where)).toEqual(['object "xl_ticket"']);
  });

  // #44107 — the entry's `fieldPatches` are judged as the registry applies them.
  const patches = (fieldPatches: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ extend: 'xl_ticket', fieldPatches, ...over });

  it('⭐ LIT — a patch of a target field into a label the target already shows is REFUSED, as the build refuses it', () => {
    for (const item of [patches({ status: { label: 'Subject' } }), patches({ subject: { label: 'Status' } })]) {
      const errs = labelErrors(gateExtension(item));
      expect(errs).toHaveLength(1);
      expect(errs[0]!.path).toBe('objects.xl_ticket.fields');
      expect(errs[0]!.message).toContain("shows fields 'status' and 'subject' under one label");
      expect(atBuild({ objects: [TARGET], objectExtensions: [item] })).toEqual([errs[0]!.message]);
    }
  });

  it('⭐ LIT — a field added under a taken label whose holder the same entry patches away publishes', () => {
    const item = ext({ headline__c: { type: 'text', label: 'Subject' } }, { fieldPatches: { subject: { label: 'Vendor subject' } } });
    const result = gateExtension(item);
    expect(result.rulesRun).toContain('lintDuplicateFieldLabels');
    expect(labelErrors(result), JSON.stringify(result.errors)).toEqual([]);
    // The platform's own column patched away from a locale's label, likewise.
    const owner = ext({ assignee__c: { type: 'user', label: '负责人' } }, { fieldPatches: { owner_id: { label: 'Record owner' } } });
    expect(labelErrors(gateExtension(owner))).toEqual([]);
  });

  it('a patch is charged only with a clash it creates: not with one the target carries, nor with what is left of one it takes a member out of', () => {
    const clashing = {
      ...TARGET,
      fields: { ...TARGET.fields, a: { type: 'text', label: 'Phone' }, b: { type: 'text', label: 'Phone' }, c: { type: 'text', label: 'Phone' } },
    };
    expect(atBuild({ objects: [clashing] })).toHaveLength(1);
    for (const fieldPatches of [{ status: { label: 'State' } }, { a: { label: 'Phone A' } }, { b: { label: 'Phone' } }]) {
      const result = gateExtension(patches(fieldPatches), [served(clashing)]);
      expect(labelErrors(result), JSON.stringify(result.errors)).toEqual([]);
    }
    // Relabelling another field into the group is a clash the patch creates.
    const joins = labelErrors(gateExtension(patches({ status: { label: 'Phone' } }), [served(clashing)]));
    expect(joins).toHaveLength(1);
    expect(joins[0]!.message).toContain("'a', 'b', 'c' and 'status' under one label \"Phone\"");
  });

  it('another package\'s patch of the same label decides by priority, and a tie is not judged', () => {
    const servedAs = (label: string) => served({ ...TARGET, fields: { ...TARGET.fields, status: { type: 'text', label } } });
    const other = (priority: number) => patches({ status: { label: 'State' } }, { priority });
    const item = patches({ status: { label: 'Subject' } });
    expect(labelErrors(gateExtension(item, [servedAs('State')], [other(300)]))).toEqual([]);
    expect(labelErrors(gateExtension(item, [servedAs('State')], [other(200)]))).toEqual([]);
    expect(labelErrors(gateExtension(item, [servedAs('State')], [other(150)]))).toHaveLength(1);
    // A stored patch whose label the target does not serve decided nothing:
    // the tenant's own label won over it, and an unrelated write is judged
    // against that label, not the patch's.
    const beside = gateExtension(ext({ state__c: { type: 'text', label: 'State' } }), [servedAs('Tenant status')], [other(300)]);
    expect(labelErrors(beside), JSON.stringify(beside.errors)).toEqual([]);
    expect(labelErrors(gateExtension(ext({ state__c: { type: 'text', label: 'State' } }), [servedAs('State')], [other(300)]))).toHaveLength(1);
  });

  it('a clashing object beside the target is not charged to an extension write (the differential over an unextended object)', () => {
    const beside = served({
      name: 'xl_other',
      sharingModel: 'private',
      fields: { a: { type: 'text', label: 'Phone' }, b: { type: 'text', label: 'Phone' } },
    });
    const result = gateExtension(patches({ status: { label: 'State' } }), [beside, served()]);
    expect(result.rulesRun).toContain('lintDuplicateFieldLabels');
    expect(labelErrors(result), JSON.stringify(result.errors)).toEqual([]);
  });

  it('the reach limits, as they stand: each is silent, in the accepting direction', () => {
    const item = patches({ status: { label: 'Subject' } });
    const gateIn = (objects: unknown[], over: Record<string, unknown> = {}, written: unknown = item) =>
      labelErrors(runRuntimeAuthoringRules({ type: 'object_extension', item: written, context: { objects }, ...over } as never));
    // A target the deployment does not serve (an `extend` spelled as a short
    // name that the registry files under a legacy key included).
    expect(gateIn([])).toEqual([]);
    expect(gateIn([served({ ...TARGET, name: 'xl__ticket' })])).toEqual([]);
    // A target outside the written package's closure is narrowed out.
    const foreign = { ...served(), _packageId: 'com.acme.vendor' };
    expect(gateIn([foreign], { packageScope: { packageId: 'com.acme.mod', dependencies: [] } })).toEqual([]);
    expect(gateIn([foreign], { packageScope: { packageId: 'com.acme.mod', dependencies: ['com.acme.vendor'] } })).toHaveLength(1);
    // A write that names no package keeps its own stored entry folded into the
    // target, so republishing a clash reads as one the target already carried.
    const withOwnStored = served({ ...TARGET, fields: { ...TARGET.fields, status: { type: 'text', label: 'Subject' } } });
    expect(gateIn([withOwnStored])).toEqual([]);
  });

  it('the door compares no translation bundle: a clash only a bundle creates publishes there and is the build\'s to refuse', () => {
    const item = ext({ topic__c: { type: 'text', label: 'Topic' } });
    const translations = [{ de: { objects: { xl_ticket: { fields: { subject: { label: 'Thema' }, topic__c: { label: 'Thema' } } } } } }];
    expect(labelErrors(gateExtension(item))).toEqual([]);
    expect(atBuild({ objects: [TARGET], objectExtensions: [item], translations })).toHaveLength(1);
  });
});

/**
 * #10064 — the WIRE spelling of a collection-resident finding's path.
 *
 * Maintainer ruling (issue #10064, 2026-08-20): key the top-level collection
 * entry by NAME (`objects.acme_invoice.sharingModel`), never by the gate's
 * private per-write snapshot index — `buildRuntimeWriteSnapshots` appends the
 * written item to an in-memory array the caller has never seen, so
 * `objects[417]` resolves against nothing a Studio / MCP / REST receiver
 * holds. Single-member write types keep their trivially-stable positional
 * form (`flows[0]…` — pinned in `runtime-gate.test.ts`), and nested positions
 * within one named item stay positional (they index the author's own
 * document).
 */
describe('collection-resident finding paths are name-keyed on the wire (#10064)', () => {
  /** Stored siblings so the written item does NOT land at snapshot index 0. */
  const SIBLINGS = [
    { name: 'sib_alpha', sharingModel: 'private', fields: { owner: { type: 'text' } } },
    { name: 'sib_beta', sharingModel: 'private', fields: { owner: { type: 'text' } } },
  ];

  it('an object refusal keys the written object by NAME even when siblings occupy the low indexes', () => {
    // `security-owd-unset` paths at the whole-object `sharingModel` slot. The
    // written item sits at snapshot index 2 (after two stored siblings) — the
    // pre-#10064 wire spelling was `objects[2].sharingModel`, an offset into
    // the gate's private snapshot.
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: { name: 'acme_invoice', label: 'Invoice', fields: {} },
      context: { objects: SIBLINGS },
    });
    const owd = result.errors.find((f) => f.rule === 'security-owd-unset');
    expect(owd, JSON.stringify(result.errors)).toBeDefined();
    expect(owd!.path).toBe('objects.acme_invoice.sharingModel');
  });

  it('EVERY added finding on the write is name-keyed, not only the first', () => {
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: { name: 'acme_invoice', label: 'Invoice', fields: {} },
      context: { objects: SIBLINGS },
    });
    for (const f of [...result.errors, ...result.advisories]) {
      expect(f.path, `${f.rule} leaked a snapshot index: ${f.path}`).not.toMatch(/^objects\[\d+\]/);
    }
  });

  it('a name that cannot splice into a dotted path keeps the positional spelling — fallback, never a hole', () => {
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: { name: 'bad name!', label: 'Broken', fields: {} },
      context: { objects: SIBLINGS },
    });
    const owd = result.errors.find((f) => f.rule === 'security-owd-unset');
    expect(owd, JSON.stringify(result.errors)).toBeDefined();
    expect(owd!.path).toBe('objects[2].sharingModel');
  });

  it('a permission write name-keys findings attributed to CONTEXT objects too', () => {
    // The pre-#8309 phantom shape re-used as a path probe: a permission write
    // judged with objects but no sibling permission sets attributes a
    // `security-master-detail-ungranted` advisory to the DETAIL OBJECT — a
    // context entry, not the written item. Its top-level index is equally a
    // snapshot offset, so it is equally name-keyed.
    const objects = [
      { name: 'shop_invoice', sharingModel: 'private', fields: { owner: { type: 'text' } } },
      {
        name: 'shop_invoice_line',
        sharingModel: 'private',
        fields: {
          invoice: { type: 'master_detail', reference: 'shop_invoice' },
        },
      },
    ];
    const result = runRuntimeAuthoringRules({
      type: 'permission',
      item: { name: 'shop_clerk', label: 'Clerk', objects: { shop_invoice: { read: true } } },
      context: { objects },
    });
    const phantom = [...result.errors, ...result.advisories]
      .find((f) => f.rule === 'security-master-detail-ungranted');
    expect(phantom, JSON.stringify([...result.errors, ...result.advisories])).toBeDefined();
    expect(phantom!.path).toMatch(/^objects\.shop_invoice_line(\.|$)/);
  });
});

/**
 * #27069 — the object door refuses a related-list name that matches no inbound
 * relationship, the verdict `defineStack` gives on the CLI. The door runs no
 * `defineStack`, so before `validateRelatedListRefs` it stored the entry and
 * the record page placed nothing for it.
 *
 * The children are CONTEXT objects (the registry and stored rows the door
 * hands over), never the write: a parent names its children, and the children
 * are already there. Every refusal's control differs from it by the FK alone.
 */
describe('the object door judges related-list names against the live universe (#27069)', () => {
  const childWith = (fields: Record<string, unknown>) => ({
    name: 'leave_task',
    sharingModel: 'private',
    fields: { title: { type: 'text' }, ...fields },
  });
  const withFk = childWith({ request_id: { type: 'lookup', reference: 'leave_request' } });
  // #41413: a group places any lookup list; only `relatedList: false` derives none.
  const withHiddenFk = childWith({ request_id: { type: 'lookup', reference: 'leave_request', relatedList: false } });
  const withoutFk = childWith({});
  const gateWith = (item: unknown, child: unknown) =>
    runRuntimeAuthoringRules({ type: 'object', item, context: { objects: [...STORED, child] } });

  it('REFUSES a relatedLists entry naming a stored child with no FK to the object, with the full envelope', () => {
    const result = gateWith(cleanObject({ relatedLists: ['leave_task'] }), withoutFk);
    const f = result.errors.find((e) => e.rule === 'related-list-ref-unknown');
    expect(f, JSON.stringify(result.errors)).toBeDefined();
    expect(f!.severity).toBe('error');
    expect(f!.path).toBe('objects.leave_request.relatedLists[0]');
    expect(f!.where).toBe('object "leave_request" › relatedLists');
    expect(f!.message).toContain("Object 'leave_request' relatedLists[0] 'leave_task' matches no inbound relationship");
    expect(f!.message).toContain('it has none');
    expect(result.errors).toHaveLength(1);
  });

  it('publishes the same write once the stored child carries the FK — the refusal is about the relationship', () => {
    const result = gateWith(cleanObject({ relatedLists: ['leave_task', 'leave_task.request_id'] }), withFk);
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.rulesRun).toContain('validateReferenceIntegrity');
  });

  it('REFUSES a field group relatedList the same way, and publishes its control', () => {
    const groups = [{ key: 'lines', label: 'Lines', relatedList: 'leave_task' }];
    const refused = gateWith(cleanObject({ fieldGroups: groups }), withoutFk);
    expect(refused.errors.map((e) => [e.rule, e.path])).toEqual([
      ['related-list-ref-unknown', 'objects.leave_request.fieldGroups[0].relatedList'],
    ]);
    expect(gateWith(cleanObject({ fieldGroups: groups }), withFk).errors).toEqual([]);
  });

  // [#27478, #41413] A group places any lookup list: the same group naming the
  // stored child through a FK that suppresses its list (`relatedList: false`)
  // is refused; its control differs by that key alone.
  it('REFUSES a field group naming a suppressed list, and publishes it once the FK derives one', () => {
    const groups = [{ key: 'lines', label: 'Lines', relatedList: 'leave_task' }];
    const refused = gateWith(cleanObject({ fieldGroups: groups }), withHiddenFk);
    expect(refused.errors.map((e) => [e.rule, e.path])).toEqual([
      ['related-list-group-not-body', 'objects.leave_request.fieldGroups[0].relatedList'],
    ]);
    expect(refused.errors[0].message).toContain("'leave_task.request_id' declares relatedList: false");
    expect(gateWith(cleanObject({ fieldGroups: groups }), withFk).errors).toEqual([]);
  });

  // [#27478] The other half of the same verdict: a write of the CHILD that
  // suppresses a list a stored group places is refused too (the finding is new
  // on the stored parent). Rewriting the child while it keeps its list
  // publishes.
  it('REFUSES a child write that suppresses a placed list; keeping the list publishes', () => {
    const parent = cleanObject({ fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'leave_task' }] });
    const gateChild = (child: unknown) =>
      runRuntimeAuthoringRules({ type: 'object', item: child, context: { objects: [parent, withFk] } });
    const refused = gateChild(withHiddenFk);
    expect(refused.errors.map((e) => [e.rule, e.path])).toEqual([
      ['related-list-group-not-body', 'objects.leave_request.fieldGroups[0].relatedList'],
    ]);
    expect(gateChild(childWith({ request_id: { type: 'lookup', reference: 'leave_request' }, note: { type: 'text' } })).errors)
      .toEqual([]);
  });

  it('REFUSES a child that exists nowhere: with no closure in force the context is the whole collection', () => {
    const result = gateWith(cleanObject({ relatedLists: ['leave_ghost'] }), withFk);
    expect(result.errors.map((e) => e.rule)).toEqual(['related-list-ref-unknown']);
    expect(result.errors[0].message).toContain("the inbound relationships are 'leave_task'");
  });

  /**
   * [#42467] The `related-list-ref-unknown` sentence spells the parent's
   * inbound relationships, so an object save that adds a lookup to a parent
   * respells the parent's stored dangling name. That condition is the stored
   * parent's, and the gate keys this rule's finding without the spelled list.
   */
  describe("a stored parent's dangling related-list name is not charged to an object save that adds a lookup to it", () => {
    const project = { name: 'pm_project', sharingModel: 'private', fields: { title: { type: 'text' } }, relatedLists: ['ghost_list'] };
    const lookupToProject = childWith({ project_id: { type: 'lookup', reference: 'pm_project' } });

    it('⭐ an update of the child adding the lookup saves clean, and so does a create', () => {
      const update = runRuntimeAuthoringRules({ type: 'object', item: lookupToProject, context: { objects: [...STORED, project, withoutFk] } });
      expect(update.errors, JSON.stringify(update.errors)).toEqual([]);
      expect(update.rulesRun).toContain('validateReferenceIntegrity');
      const create = runRuntimeAuthoringRules({ type: 'object', item: lookupToProject, context: { objects: [...STORED, project] } });
      expect(create.errors, JSON.stringify(create.errors)).toEqual([]);
    });

    it("still REFUSES a child save that makes a parent's entry newly dangling (control)", () => {
      // Under a package closure the baseline leaves the absent child unjudged,
      // so the parent's entry resolves before the write and dangles after it.
      const parent = cleanObject({ relatedLists: ['leave_task'] });
      const scope = { packageId: 'com.acme.leave', dependencies: [] };
      const gateChild = (child: unknown) =>
        runRuntimeAuthoringRules({ type: 'object', item: child, context: { objects: [parent, withFk, project] }, packageScope: scope });
      expect(gateChild(childWith({ request_id: { type: 'lookup', reference: 'leave_request' }, note: { type: 'text' } })).errors)
        .toEqual([]);
      const refused = gateChild(withoutFk);
      expect(refused.errors.map((e) => [e.rule, e.path])).toEqual([
        ['related-list-ref-unknown', 'objects.leave_request.relatedLists[0]'],
      ]);
    });
  });

  /**
   * [#42969] The `related-list-group-not-body` sentence spells the FKs of the
   * child the group names, so a save of that child respells the parent's stored
   * finding. The group was refused before the save and is refused after it, and
   * the gate keys the finding without the spelled FKs.
   */
  describe("a stored parent's group naming a hidden list is not charged to a save of the child it names", () => {
    const hidden = { type: 'lookup', reference: 'leave_request', relatedList: false };
    const placeable = { type: 'lookup', reference: 'leave_request' };
    const parent = cleanObject({ fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'leave_task' }] });
    const saveChild = (stored: Record<string, unknown>, written: Record<string, unknown>) =>
      runRuntimeAuthoringRules({ type: 'object', item: childWith(written), context: { objects: [parent, childWith(stored)] } });

    it.each([
      ['adds a lookup to the parent', { request_id: hidden }, { request_id: hidden, backup_id: placeable }],
      ['adds a second lookup whose list is hidden', { request_id: hidden }, { request_id: hidden, backup_id: hidden }],
      ['shows one of two hidden lists again', { request_id: hidden, backup_id: hidden }, { request_id: hidden, backup_id: placeable }],
    ])('⭐ a save that %s saves clean', (_what, stored, written) => {
      const result = saveChild(stored, written);
      expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
      expect(result.rulesRun).toContain('validateReferenceIntegrity');
    });

    it('still REFUSES a save that adds a hidden lookup to a group that could be placed before it (control)', () => {
      const result = saveChild({ request_id: placeable }, { request_id: placeable, backup_id: hidden });
      expect(result.errors.map((e) => [e.rule, e.path])).toEqual([
        ['related-list-group-not-body', 'objects.leave_request.fieldGroups[0].relatedList'],
      ]);
      // The sentence shown is the whole one, spelled FKs included.
      expect(result.errors[0]!.message).toContain("'leave_task.backup_id' declares relatedList: false");
      expect(result.errors[0]!.message).toContain("name only a placeable list as object.field ('leave_task.request_id')");
    });
  });

  it('leaves a child outside a package closure unjudged — a downstream package that points in is outside it', () => {
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: cleanObject({ relatedLists: ['leave_ghost'] }),
      context: { objects: [...STORED, withFk] },
      packageScope: { packageId: 'com.acme.leave', dependencies: [] },
    });
    expect(result.errors.filter((e) => e.rule === 'related-list-ref-unknown')).toEqual([]);
  });
});

describe('a roll-up the engine would refuse at every recompute is refused at the object door', () => {
  // A published `sum` over a text child field made every write of the child
  // answer 500 although each write landed: the recompute's aggregate is
  // refused after the commit. These are the door's own controls — the
  // per-write snapshot and the differential, not the rule called directly.
  const child = (memoType = 'text') => ({
    name: 'qsf_child',
    sharingModel: 'controlled_by_parent',
    fields: {
      name: { type: 'text' },
      memo: { type: memoType },
      amount: { type: 'number' },
      parent: { type: 'master_detail', reference: 'qsf_parent', required: true, deleteBehavior: 'cascade' },
    },
  });
  const parent = (summary: Record<string, unknown>) => ({
    name: 'qsf_parent',
    label: 'Parent',
    sharingModel: 'private',
    fields: {
      name: { type: 'text' },
      child_sum: { type: 'summary', summaryOperations: { object: 'qsf_child', function: 'sum', field: 'amount' } },
      probe_sf: { type: 'summary', summaryOperations: summary },
    },
  });
  const rollupErrors = (item: unknown, objects: unknown[], packageScope?: { packageId: string; dependencies: string[] }) =>
    runRuntimeAuthoringRules({
      type: 'object',
      item,
      context: { objects },
      ...(packageScope ? { packageScope } : {}),
    }).errors.filter((f) => f.rule.startsWith('rollup/'));

  it('refuses sum and avg over a text child field, keyed by the parent\'s name', () => {
    for (const fn of ['sum', 'avg']) {
      const errs = rollupErrors(parent({ object: 'qsf_child', function: fn, field: 'memo' }), [child()]);
      expect(errs.map((f) => [f.rule, f.path]), fn).toEqual([
        ['rollup/non-numeric-aggregand', 'objects.qsf_parent.fields.probe_sf.summaryOperations.field'],
      ]);
      expect(errs[0]!.message, fn).toContain(`${fn}(qsf_child.memo), a text field`);
      expect(errs[0]!.hint, fn).toContain("or use function: 'count'");
    }
  });

  it('admits sum over a number child field (the control)', () => {
    expect(rollupErrors(parent({ object: 'qsf_child', function: 'sum', field: 'amount' }), [child()])).toEqual([]);
  });

  it('admits a parent whose child object does not exist yet — an unmanaged install writes the parent first', () => {
    // [#28661] Measured on `install-local-unmanaged-mode.dogfood.test.ts`: the
    // install saves `crm_opportunity` (a roll-up over
    // `crm_opportunity_line_item`) before that child exists.
    const body = parent({ object: 'qsf_nope', function: 'sum', field: 'amount' });
    for (const scope of [undefined, { packageId: 'pkg.qsf', dependencies: [] }]) {
      expect(rollupErrors(body, [child()], scope), JSON.stringify(scope)).toEqual([]);
    }
  });

  it('admits a child outside the package closure — it exists, a downstream package declares it', () => {
    const downstream = { ...child('number'), _packageId: 'pkg.downstream' };
    const body = { ...parent({ object: 'qsf_child', function: 'sum', field: 'memo' }), _packageId: 'pkg.qsf' };
    expect(rollupErrors(body, [downstream], { packageId: 'pkg.qsf', dependencies: [] })).toEqual([]);
  });

  it('refuses the CHILD write that turns a stored parent\'s summed field into text', () => {
    const storedParent = parent({ object: 'qsf_child', function: 'sum', field: 'memo' });
    const errs = rollupErrors(child('text'), [storedParent, child('number')]);
    expect(errs.map((f) => [f.rule, f.path])).toEqual([
      ['rollup/non-numeric-aggregand', 'objects.qsf_parent.fields.probe_sf.summaryOperations.field'],
    ]);
    // …and a child write that leaves it numeric is not charged with anything.
    expect(rollupErrors(child('number'), [storedParent, child('number')])).toEqual([]);
  });

  it('does not charge a write for a STORED parent already in violation', () => {
    const brokenStored = parent({ object: 'qsf_child', function: 'sum', field: 'memo' });
    expect(rollupErrors(cleanObject(), [brokenStored, child()])).toEqual([]);
  });
});

/**
 * [#42394] The `object_extension` door judges an extension's placing groups
 * (`fieldGroups`, `place[].group`, the `.custom` arrangement Studio's layout
 * editor writes) with the extended object as parent, as `os validate` does:
 * the group's `relatedList` name (`related-list-ref-unknown`) and the child
 * fields it shows (`related-list-column-unknown`). Before, this door ran no
 * reference-integrity member, and such a group saved and drew nothing.
 */
describe('the object_extension door judges an extension placing group as the object door does', () => {
  const child = (fields: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    name: 'leave_task',
    sharingModel: 'private',
    fields: { title: { type: 'text' }, ...fields },
    ...over,
  });
  const withFk = child({
    request_id: { type: 'lookup', reference: 'leave_request' },
    days: { type: 'number' },
  });
  const withoutFk = child({ days: { type: 'number' } });
  const group = (over: Record<string, unknown> = {}) => ({
    key: 'tasks', label: 'Tasks', relatedList: 'leave_task', tableColumns: ['title', 'days'], amountField: 'days', ...over,
  });
  const ext = (over: Record<string, unknown>) => ({ extend: 'leave_request', ...over });
  const gateExtension = (item: unknown, objects: unknown[], packageScope?: { packageId: string; dependencies: string[] }) =>
    runRuntimeAuthoringRules({
      type: 'object_extension',
      item,
      context: { objects },
      ...(packageScope !== undefined ? { packageScope } : {}),
    });
  const refusals = (result: ReturnType<typeof gateExtension>) =>
    result.errors
      .filter((e) => e.rule === 'related-list-ref-unknown' || e.rule === 'related-list-column-unknown')
      .map((e) => [e.rule, e.path]);

  it('the reference-integrity suite is on the object_extension door', () => {
    expect(runtimeAuthoringRulesFor('object_extension').map((r) => r.name)).toContain('validateReferenceIntegrity');
  });

  it('⭐ LIT — REFUSES a fieldGroups entry naming a child with no FK, and one showing fields the child has not', () => {
    const noFk = gateExtension(ext({ fieldGroups: [group()] }), [...STORED, withoutFk]);
    expect(noFk.errors.map((e) => [e.rule, e.path])).toEqual([
      ['related-list-ref-unknown', 'objectExtensions[0].fieldGroups[0].relatedList'],
    ]);
    const f = noFk.errors[0]!;
    expect(f.severity).toBe('error');
    expect(f.where).toBe('object extension of "leave_request" › fieldGroups');
    expect(f.message).toContain("'leave_task' matches no inbound relationship of 'leave_request'");

    const badColumns = gateExtension(ext({ fieldGroups: [group({ tableColumns: ['nope'], amountField: 'gone' })] }), [...STORED, withFk]);
    expect(refusals(badColumns)).toEqual([
      ['related-list-column-unknown', 'objectExtensions[0].fieldGroups[0].tableColumns[0]'],
      ['related-list-column-unknown', 'objectExtensions[0].fieldGroups[0].amountField'],
    ]);
    expect(badColumns.errors.every((e) => e.severity === 'error')).toBe(true);
  });

  it('⭐ LIT — REFUSES a place[].group naming a child with no FK', () => {
    const result = gateExtension(ext({ place: [{ group: group() }] }), [...STORED, withoutFk]);
    expect(refusals(result)).toEqual([
      ['related-list-ref-unknown', 'objectExtensions[0].place[0].group.relatedList'],
    ]);
  });

  it('publishes the same groups once the child carries the FK and the fields (control)', () => {
    const result = gateExtension(ext({ fieldGroups: [group()], place: [{ group: group({ key: 'more' }) }] }), [...STORED, withFk]);
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.rulesRun).toContain('validateReferenceIntegrity');
  });

  it('judges the same under a package scope whose closure holds the child, and leaves a child outside it unjudged', () => {
    const scope = { packageId: 'com.acme.leave.custom', dependencies: ['com.acme.leave'] };
    const inClosure = child({ days: { type: 'number' } }, { _packageId: 'com.acme.leave' });
    expect(refusals(gateExtension(ext({ fieldGroups: [group()] }), [...STORED, inClosure], scope))).toEqual([
      ['related-list-ref-unknown', 'objectExtensions[0].fieldGroups[0].relatedList'],
    ]);
    // A downstream package's child is outside the closure: the door sees no fields for it.
    const outside = child({ days: { type: 'number' } }, { _packageId: 'com.other' });
    expect(refusals(gateExtension(ext({ fieldGroups: [group()] }), [...STORED, outside], scope))).toEqual([]);
  });

  /**
   * The `related-list-ref-unknown` sentence spells the parent's inbound
   * relationships, and the candidate folds the written extension's fields onto
   * its target while the baseline does not. So a lookup (or a record pointer,
   * an inbound relationship of every object) the extension adds changes the
   * sentence of a stored object's dangling related-list name: that condition is
   * the stored object's, already in the baseline, and never this write's.
   */
  describe("a stored object's dangling related-list name is not charged to an extension that adds an inbound relationship", () => {
    const project = { name: 'pm_project', sharingModel: 'private', fields: { title: { type: 'text' } }, relatedLists: ['ghost_list'] };
    const fkTo = (reference: string) => ({ fields: { project_id: { type: 'lookup', reference } } });
    const pointer = {
      fields: {
        related_object: { type: 'text' },
        related_id: { type: 'text', referenceVia: 'related_object' },
      },
    };

    it('⭐ an extension carrying a lookup to that object saves clean, and so does its label-only edit', () => {
      const objects = [...STORED, withFk, project];
      const withLookup = gateExtension(ext({ label: 'Leave', ...fkTo('pm_project') }), objects);
      expect(withLookup.errors, JSON.stringify(withLookup.errors)).toEqual([]);
      expect(withLookup.rulesRun).toContain('validateReferenceIntegrity');
      const relabelled = gateExtension(ext({ label: 'Leave request', ...fkTo('pm_project') }), objects);
      expect(relabelled.errors, JSON.stringify(relabelled.errors)).toEqual([]);
    });

    it('an extension carrying a record pointer saves clean too', () => {
      const result = gateExtension({ extend: 'leave_task', ...pointer }, [...STORED, withFk, project]);
      expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    });

    it("still REFUSES the same extension's own bad placing group (control)", () => {
      const result = gateExtension(ext({ ...fkTo('pm_project'), fieldGroups: [group()] }), [...STORED, withoutFk, project]);
      expect(refusals(result)).toEqual([
        ['related-list-ref-unknown', 'objectExtensions[0].fieldGroups[0].relatedList'],
      ]);
    });

    it("still REFUSES a finding the extension creates on another object's entry (control)", () => {
      // `leave_request` places `leave_task` through its FK; the extension turns that FK into text.
      const parent = { ...STORED[0]!, relatedLists: ['leave_task'] };
      const objects = [parent, withFk, project];
      expect(gateExtension({ extend: 'leave_task', label: 'Task' }, objects).errors).toEqual([]);
      const result = gateExtension({ extend: 'leave_task', fields: { request_id: { type: 'text' } } }, objects);
      expect(refusals(result)).toEqual([['related-list-ref-unknown', 'objects.leave_request.relatedLists[0]']]);
    });
  });
});

/**
 * [#42462] The `object_extension` door refuses an extension placing group
 * (`fieldGroups[]`, `place[].group`) that names what it cannot place, with
 * the extended object as parent, as the object door refuses the object's own
 * group: an FK whose list is suppressed (`relatedList: false`), or record
 * pointers only. Before, the door judged the group's name and columns and
 * stored such a group, which drew nothing.
 *
 * A stored group is charged only to a write that creates it. The door has no
 * stored self for an extension write (the host folds the target without the
 * written package's extension, and other packages' extensions carry their
 * fields only), so an extension's own group is judged on its own save alone;
 * an object's stored group is cancelled on an extension save that respells
 * it (`extensionWrite`).
 */
describe('the object_extension door refuses an extension placing group naming what it cannot place', () => {
  const child = (fields: Record<string, unknown>) => ({
    name: 'leave_task',
    sharingModel: 'private',
    fields: { title: { type: 'text' }, ...fields },
  });
  const hiddenFk = child({ request_id: { type: 'lookup', reference: 'leave_request', relatedList: false } });
  const placeableFk = child({ request_id: { type: 'lookup', reference: 'leave_request' } });
  const memo = {
    name: 'leave_memo',
    sharingModel: 'private',
    fields: { object_name: { type: 'text' }, record_id: { type: 'text', referenceVia: 'object_name' } },
  };
  const group = (relatedList: string) => ({ key: 'tasks', label: 'Tasks', relatedList });
  const gateExtension = (item: unknown, objects: unknown[]) =>
    runRuntimeAuthoringRules({ type: 'object_extension', item, context: { objects } });
  const notBody = (result: ReturnType<typeof gateExtension>) =>
    result.errors.filter((e) => e.rule === 'related-list-group-not-body').map((e) => e.path);

  it('⭐ LIT — REFUSES fieldGroups[i] and place[k].group naming an FK that declares relatedList: false', () => {
    const result = gateExtension(
      { extend: 'leave_request', fieldGroups: [group('leave_task')], place: [{ group: group('leave_task.request_id') }] },
      [...STORED, hiddenFk],
    );
    expect(result.errors.map((e) => [e.rule, e.path])).toEqual([
      ['related-list-group-not-body', 'objectExtensions[0].fieldGroups[0].relatedList'],
      ['related-list-group-not-body', 'objectExtensions[0].place[0].group.relatedList'],
    ]);
    const f = result.errors[0]!;
    expect(f.severity).toBe('error');
    expect(f.where).toBe('object extension of "leave_request" › fieldGroups');
    expect(f.message).toBe(
      "Object extension of 'leave_request' fieldGroups[0].relatedList 'leave_task' names a related list that does not exist: " +
        "'leave_task.request_id' declares relatedList: false, which derives no related list, so the record page draws " +
        "nothing at the group. Remove relatedList: false from that FK, or remove the group's relatedList.",
    );
  });

  it('⭐ LIT — REFUSES a group naming record pointers only', () => {
    const result = gateExtension({ extend: 'leave_request', place: [{ group: group('leave_memo') }] }, [...STORED, memo]);
    expect(notBody(result)).toEqual(['objectExtensions[0].place[0].group.relatedList']);
    expect(result.errors[0]!.message).toContain("names a record pointer list ('leave_memo.record_id'), which is never a body table");
  });

  it('publishes the same groups once the FK derives its list (control)', () => {
    const result = gateExtension(
      { extend: 'leave_request', fieldGroups: [group('leave_task')], place: [{ group: group('leave_task.request_id') }] },
      [...STORED, placeableFk],
    );
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.rulesRun).toContain('validateReferenceIntegrity');
  });

  it("the object door's verdict on the object's own group is unchanged, sentence and all (control)", () => {
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: cleanObject({ fieldGroups: [group('leave_task')] }),
      context: { objects: [...STORED, hiddenFk] },
    });
    expect(result.errors.map((e) => [e.rule, e.path, e.message])).toEqual([[
      'related-list-group-not-body',
      'objects.leave_request.fieldGroups[0].relatedList',
      "Object 'leave_request' fieldGroups[0].relatedList 'leave_task' names a related list that does not exist: " +
        "'leave_task.request_id' declares relatedList: false, which derives no related list, so the record page draws " +
        "nothing at the group. Remove relatedList: false from that FK, or remove the group's relatedList.",
    ]]);
  });

  describe('a stored non-body group is not charged to an unrelated save', () => {
    // The parent already stores a group placing `leave_task`, whose FK suppresses its list.
    const parent = { ...STORED[0]!, fieldGroups: [group('leave_task')] };

    it("⭐ an extension of the child adding a placeable FK respells the parent's stored finding, and saves clean", () => {
      const ext = { extend: 'leave_task', fields: { approver_req: { type: 'lookup', reference: 'leave_request' } } };
      const result = gateExtension(ext, [parent, hiddenFk]);
      expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
      expect(result.rulesRun).toContain('validateReferenceIntegrity');
    });

    it('a label-only extension of the parent saves clean', () => {
      const result = gateExtension({ extend: 'leave_request', label: 'Leave' }, [parent, hiddenFk]);
      expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    });

    it('a label-only save of the child the stored group names saves clean', () => {
      const result = runRuntimeAuthoringRules({
        type: 'object',
        item: { ...hiddenFk, label: 'Task' },
        context: { objects: [parent, hiddenFk] },
      });
      expect(result.errors.filter((e) => e.rule.startsWith('related-list-'))).toEqual([]);
    });

    it("still REFUSES an extension that hides the FK the parent's group places (control)", () => {
      const ext = { extend: 'leave_task', fields: { request_id: { type: 'lookup', reference: 'leave_request', relatedList: false } } };
      const result = gateExtension(ext, [parent, placeableFk]);
      expect(notBody(result)).toEqual(['objects.leave_request.fieldGroups[0].relatedList']);
    });
  });
});
