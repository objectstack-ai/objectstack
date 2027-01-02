// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #22019 — the OBJECT write door runs the build's field-formula pass, and only
 * that pass.
 *
 * ## The state this closes
 *
 * `validateStackExpressions` is the build's expression rule. Its field-formula
 * pass calls `validateExpression('value', …)` on every `fields[].expression` —
 * the verdict `formulas.mdx` says backs both `os build` and metadata
 * registration. The entry declared `runtimeTypes: ['flow', 'action', 'hook']`,
 * so on an `object` write the gate never dispatched it: a formula calling an
 * unregistered function (`sqrt(record.amount)`) published clean and read
 * `null` on every row.
 *
 * ## The crossing, and its fence
 *
 * `object` joins `runtimeTypes`, and the gate's `runtimeWriteType` reaches the
 * rule (`runStackExpressionPasses`), which on an object write runs the
 * field-formula pass — and, since #22032's pass 1, the validation-rule pass
 * (its pins: `runtime-gate.object-validation-writes.test.ts`), since its
 * pass 2 the field-rule slots (`runtime-gate.object-field-rule-writes.test.ts`),
 * since its pass 3 the per-option `visibleWhen`
 * (`runtime-gate.object-option-visibility-writes.test.ts`), since its
 * pass 4 the object's own action predicates
 * (`runtime-gate.object-action-predicate-writes.test.ts`), and since #26646 a
 * field group's `visibleWhen`
 * (`runtime-gate.object-field-group-visibility-writes.test.ts`). Every pass over the
 * object's own body now judges here; the passes over the stack's OTHER
 * collections (flows, top-level actions, sharing rules, hooks) do not. Both
 * halves are pinned below with the build still flagging the same body, so a
 * fence re-added on any object-borne pass, or a pass over another collection
 * reaching this door, moves that line consciously rather than by drift.
 *
 * The protocol-level half — the same verdict through the real `saveMetaItem`
 * and `publishMetaItem`, and the door/build equality of the finding — is
 * the #22019 block of `packages/metadata-protocol/src/protocol.runtime-authoring-gate.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { EXPRESSION_INVALID, runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import { runStackExpressionPasses, validateStackExpressions } from './validate-expressions.js';
import { STORED_EXPRESSION_CROSS_RECORD_INPUT, STORED_EXPRESSION_VOLATILE_INPUT } from './stored-expression-inputs.js';

/** The card's object, with the formula under test. `sharingModel` keeps `security-owd-unset` quiet. */
const fxSqrt = (expression: string, over: Record<string, unknown> = {}) => ({
  name: 'fx_sqrt',
  label: 'Formula Probe',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'number', label: 'Amount' },
    score: { type: 'formula', label: 'Score', expression },
  },
  ...over,
});

const WHERE = "object 'fx_sqrt' · field 'score' expression";

const gateObject = (item: unknown) =>
  runRuntimeAuthoringRules({ type: 'object', item, context: { objects: [] } });

const expressionFindings = <T extends { rule: string }>(fs: readonly T[]): T[] =>
  fs.filter((f) => f.rule === EXPRESSION_INVALID);

const dump = (r: unknown) => JSON.stringify(r, null, 2);

/** A build finding's `path` as the door re-spells it: the top-level index by the object's name. */
const asAtDoor = <T extends { path: string }>(fs: readonly T[], objects: readonly unknown[]): T[] =>
  fs.map((f) => ({ ...f, path: f.path.replace(/^objects\[(\d+)\]/, (_, i) => `objects.${(objects[Number(i)] as { name: string }).name}`) }));

describe('#22019 — the object door dispatches the build\'s expression rule', () => {
  it('`validateStackExpressions` is on the object door', () => {
    expect(runtimeAuthoringRulesFor('object').map((r) => r.name)).toContain('validateStackExpressions');
  });

  it('⭐ LIT — a formula calling an unregistered function (`sqrt`) is REFUSED, located at the key the author edits', () => {
    const result = gateObject(fxSqrt('sqrt(record.amount)'));

    expect(result.rulesRun).toContain('validateStackExpressions');
    const errs = expressionFindings(result.errors);
    expect(errs, dump(result)).toHaveLength(1);
    expect(errs[0]).toMatchObject({ severity: 'error', where: WHERE, path: 'objects.fx_sqrt.fields.score.expression' });
    expect(errs[0]!.message).toContain('`sqrt` is not a callable name here');
  });

  it('⭐ LIT — a formula reading a field the object has not got is REFUSED (the same pass, its field-existence half)', () => {
    const result = gateObject(fxSqrt('floor(record.amont)'));

    const errs = expressionFindings(result.errors);
    expect(errs, dump(result)).toHaveLength(1);
    expect(errs[0]).toMatchObject({ where: WHERE });
    expect(errs[0]!.message).toContain('amont');
  });

  it('⭐ CONTROL — a registered call (`floor(record.amount)`) publishes clean', () => {
    const result = gateObject(fxSqrt('floor(record.amount)'));

    expect(result.rulesRun).toContain('validateStackExpressions');
    expect(expressionFindings(result.errors), dump(result)).toEqual([]);
    expect(expressionFindings(result.advisories), dump(result)).toEqual([]);
  });

  it('⭐ PARITY — the door finding IS the build finding for the same body', () => {
    const body = fxSqrt('sqrt(record.amount)');
    const atDoor = expressionFindings(gateObject(body).errors);
    const stack = { objects: [body] };
    const atBuild = expressionFindings(runAuthoringRules('build', { normalized: stack, parsed: stack }));

    expect(atBuild).toHaveLength(1);
    expect(atDoor).toEqual(asAtDoor(atBuild, stack.objects));
  });

  it.each([
    ['record.addr.?cty.orValue(null)', 'no part `cty`'],
    ['record.addr.?city', '`.orValue(null)`'],
  ])('#47728: a stored field that reads an address part wrong is refused at both doors: %s', (expression, says) => {
    const body = fxSqrt('', { fields: { name: { type: 'text', label: 'Name' }, addr: { type: 'address', label: 'Address' }, score: { type: 'text', label: 'Score', expression } } });
    const atDoor = expressionFindings(gateObject(body).errors);
    const atBuild = expressionFindings(runAuthoringRules('build', { normalized: { objects: [body] }, parsed: { objects: [body] } }));

    expect(atDoor).toHaveLength(1);
    expect(atDoor[0]!.message).toContain(says);
    expect(atDoor).toEqual(asAtDoor(atBuild, [body]));
  });

  it('a stored sibling\'s broken formula is not this write\'s to answer for (the differential)', () => {
    const sibling = { ...fxSqrt('sqrt(record.amount)'), name: 'fx_sibling' };
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: fxSqrt('floor(record.amount)'),
      context: { objects: [sibling] },
    });

    expect(expressionFindings(result.errors), dump(result)).toEqual([]);
  });
});

describe('#24410 — the object door refuses a formula hop to a field the target does not declare', () => {
  /** The lookup's target, delivered by ANOTHER package the written one depends on. */
  const book = {
    name: 'fx_book', label: 'Book', sharingModel: 'private', _packageId: 'com.example.library',
    fields: { title: { type: 'text', label: 'Title' } },
  };
  const loan = (expression: string) => ({
    name: 'fx_loan',
    label: 'Loan',
    sharingModel: 'private',
    fields: {
      book: { type: 'lookup', label: 'Book', reference: 'fx_book' },
      summary: { type: 'formula', label: 'Summary', expression },
    },
  });
  const gateLoan = (expression: string) => runRuntimeAuthoringRules({
    type: 'object',
    item: loan(expression),
    context: { objects: [book] },
    packageScope: { packageId: 'com.example.loans', dependencies: ['com.example.library'] },
  });
  const LOAN_WHERE = "object 'fx_loan' · field 'summary' expression";

  it('⭐ LIT — the read is REFUSED under EXPRESSION_INVALID, naming the field and the target from the other package', () => {
    const result = gateLoan('record.book.name');

    const errs = expressionFindings(result.errors);
    expect(errs, dump(result)).toHaveLength(1);
    expect(errs[0]).toMatchObject({ severity: 'error', where: LOAN_WHERE, path: 'objects.fx_loan.fields.summary.expression' });
    expect(errs[0]!.message).toContain('unknown field `name` on `fx_book`');
  });

  it('⭐ CONTROL — a read of a field the target declares publishes clean', () => {
    const result = gateLoan('record.book.title');

    expect(expressionFindings(result.errors), dump(result)).toEqual([]);
    expect(expressionFindings(result.advisories), dump(result)).toEqual([]);
  });
});

describe('#22019 / #22032 — every pass over the object\'s body judges on this door, and no pass over another collection', () => {
  /**
   * One body carrying a fault in EVERY pass over the object's own body — the
   * validation-rule pass (#22032 pass 1), a field-rule slot (`requiredWhen`,
   * pass 2), an option's `visibleWhen` (pass 3), an object action's
   * `visible` and `disabled` (pass 4) and a field group's `visibleWhen`
   * (#26646) — beside a CLEAN formula. Since pass 4 no
   * object-borne site is fenced: the build and the object door flag the same
   * sites in the same order. Each fault is one the build refuses at `error`,
   * so a fence put back on any of these passes drops its site from the door's
   * list and turns the pins below red.
   */
  const withEverySite = () => fxSqrt('floor(record.amount)', {
    validations: [
      { name: 'amount_root', type: 'script', condition: 'sqrt(record.amount) > 1', message: 'x', severity: 'error' },
    ],
    fields: {
      name: { type: 'text', label: 'Name', requiredWhen: 'amount > 1' },
      amount: { type: 'number', label: 'Amount' },
      score: { type: 'formula', label: 'Score', expression: 'floor(record.amount)' },
      tier: {
        type: 'select',
        label: 'Tier',
        options: [{ label: 'Gold', value: 'gold', visibleWhen: 'amount > 1' }],
      },
    },
    fieldGroups: [{ key: 'g1', label: 'G1', visibleWhen: 'amount > 1' }],
    actions: [
      { name: 'fx_close', label: 'Close', type: 'script', target: 'close', visible: 'record.status ==', disabled: 'amount > 1' },
    ],
  });
  /** Every object-borne site of the body (passes 1–4 and #26646), by the build's `where`, in the build's order. */
  const LIFTED_SITES = [
    "object 'fx_sqrt' · validation 'amount_root'",
    "object 'fx_sqrt' · field 'name' requiredWhen",
    "object 'fx_sqrt' · field 'tier' option 'gold' visibleWhen",
    "object 'fx_sqrt' · field group 'g1' visibleWhen",
    "object 'fx_sqrt' · action 'fx_close' visible",
    "object 'fx_sqrt' · action 'fx_close' disabled",
  ];
  /**
   * A fault in each pass over ANOTHER collection of the stack — a top-level
   * action, a flow, a sharing rule, a hook — each bound to the same object. The
   * build flags each; an object write never judges them (they are not the
   * object's body, and each is judged at its own type's door).
   */
  const otherCollections = {
    actions: [{ name: 'fx_top', label: 'Top', type: 'script', target: 't', objectName: 'fx_sqrt', visible: 'record.status ==' }],
    flows: [{
      name: 'fx_flow',
      label: 'Flow',
      type: 'autolaunched',
      nodes: [{ id: 'start', type: 'start', config: { objectName: 'fx_sqrt' } }, { id: 'end', type: 'end' }],
      edges: [{ id: 'e1', source: 'start', target: 'end', condition: 'record.status ==' }],
    }],
    sharingRules: [{ name: 'fx_share', object: 'fx_sqrt', type: 'criteria', condition: 'amount > 1' }],
    hooks: [{ name: 'fx_hook', object: 'fx_sqrt', events: ['beforeInsert'], condition: 'amount > 1' }],
  };
  const OTHER_SITES = [
    "flow 'fx_flow' · edge 'e1' (start→end) condition",
    "stack · action 'fx_top' visible",
    "sharingRule 'fx_share' (fx_sqrt) condition",
    "hook 'fx_hook' (fx_sqrt) condition",
  ];

  it('the build (no `runtimeWriteType`) flags each object-borne site, and nothing at the clean formula', () => {
    const wheres = validateStackExpressions({ objects: [withEverySite()] })
      .filter((i) => (i.severity ?? 'error') === 'error')
      .map((i) => i.where);

    expect(wheres, dump(wheres)).toEqual(LIFTED_SITES);
    expect(wheres.some((w) => w === WHERE), 'the clean formula must not be flagged').toBe(false);
  });

  it('the object door flags every object-borne site — no pass over the object\'s body is fenced', () => {
    const result = gateObject(withEverySite());

    expect(result.rulesRun).toContain('validateStackExpressions');
    // [#22032 passes 1–4, #26646] Every lifted pass's finding, in the build's order, and nothing else.
    expect(expressionFindings(result.errors).map((f) => f.where), dump(result)).toEqual(LIFTED_SITES);
    expect(expressionFindings(result.advisories), dump(result)).toEqual([]);
  });

  it('the narrowing is the rule\'s, keyed on the write type — an object write never runs a pass over another collection', () => {
    const stack = { objects: [withEverySite()], ...otherCollections };
    const all = validateStackExpressions(stack);
    // Non-vacuous: the build flags every site, the other collections' included,
    // in its own walk order (flows, the object's body, actions, sharing rules, hooks).
    expect(all.map((i) => i.where), dump(all)).toEqual([
      OTHER_SITES[0],
      ...LIFTED_SITES.slice(0, 4),
      OTHER_SITES[1],
      ...LIFTED_SITES.slice(4),
      OTHER_SITES[2],
      OTHER_SITES[3],
    ]);
    // A flow write still runs every pass it ran: the option narrows ONLY on `object`.
    expect(runStackExpressionPasses(stack, { runtimeWriteType: 'flow' })).toEqual(all);
    // The object pass set is the build's own findings on the object's body —
    // a strict subset, in the build's order, none from another collection.
    const onObjectWrite = runStackExpressionPasses(stack, { runtimeWriteType: 'object' });
    expect(onObjectWrite.map((i) => i.where)).toEqual(LIFTED_SITES);
    expect(onObjectWrite).toEqual(all.filter((i) => LIFTED_SITES.includes(i.where)));
  });
});

describe('#32529 / #32554 — the object door judges a stored expression\'s inputs as the build does', () => {
  /** The related record, delivered by the stored universe the door reads. */
  const employee = {
    name: 'fx_employee', label: 'Employee', sharingModel: 'private',
    fields: { daily_hours: { type: 'number', label: 'Daily Hours' } },
  };
  /** The written object, with one stored computed field `hours` (a `number`, not a `formula`). */
  const leave = (expression: string, type = 'number') => ({
    name: 'fx_leave',
    label: 'Leave',
    sharingModel: 'private',
    fields: {
      employee: { type: 'lookup', label: 'Employee', reference: 'fx_employee' },
      days: { type: 'number', label: 'Days' },
      hours: { type, label: 'Hours', expression },
    },
  });
  const LEAVE_WHERE = "object 'fx_leave' · field 'hours' expression";
  const gateLeave = (expression: string, type?: string) =>
    runRuntimeAuthoringRules({ type: 'object', item: leave(expression, type), context: { objects: [employee] } });
  const ofRule = <T extends { rule: string }>(rule: string, fs: readonly T[]): T[] => fs.filter((f) => f.rule === rule);

  it('⭐ LIT — a stored expression reading another record is an ADVISORY at the door, under its own rule id, never a 422', () => {
    const result = gateLeave('record.days * record.employee.daily_hours');

    const advised = ofRule(STORED_EXPRESSION_CROSS_RECORD_INPUT, result.advisories);
    expect(advised, dump(result)).toHaveLength(1);
    expect(advised[0]).toMatchObject({ severity: 'warning', where: LEAVE_WHERE, path: 'objects.fx_leave.fields.hours.expression' });
    expect(result.errors, dump(result)).toEqual([]);
  });

  it('⭐ LIT — a hop through the injected `owner_id` is advised too, on an object that does not declare it', () => {
    const result = gateLeave("record.?owner_id.?name.orValue('')", 'text');

    expect(ofRule(STORED_EXPRESSION_CROSS_RECORD_INPUT, result.advisories), dump(result)).toHaveLength(1);
    expect(result.errors, dump(result)).toEqual([]);
  });

  it('⭐ LIT — a re-save of an object STORED with the hop still saves: the advisory is repeated, nothing is refused', () => {
    const stored = leave('record.days * record.employee.daily_hours');
    const result = runRuntimeAuthoringRules({ type: 'object', item: stored, context: { objects: [employee, stored] } });

    expect(ofRule(STORED_EXPRESSION_CROSS_RECORD_INPUT, result.advisories), dump(result)).toHaveLength(1);
    expect(result.errors, dump(result)).toEqual([]);
  });

  it('⭐ LIT — a stored expression reading the clock is an ADVISORY at the door, never a refusal', () => {
    const result = gateLeave('today()', 'date');

    expect(ofRule(STORED_EXPRESSION_VOLATILE_INPUT, result.advisories), dump(result)).toHaveLength(1);
    expect(result.errors, dump(result)).toEqual([]);
  });

  it('⭐ CONTROL — a same-row stored expression, and a `formula` reading the hop, publish clean', () => {
    for (const result of [gateLeave('record.days * 8'), gateLeave('record.days * record.employee.daily_hours', 'formula')]) {
      expect(result.errors, dump(result)).toEqual([]);
      expect(result.advisories, dump(result)).toEqual([]);
    }
  });

  it('⭐ PARITY — the door finding IS the build finding for the same body', () => {
    const body = leave('record.days * record.employee.daily_hours');
    const atDoor = ofRule(STORED_EXPRESSION_CROSS_RECORD_INPUT, gateLeave('record.days * record.employee.daily_hours').advisories);
    const stack = { objects: [employee, body] };
    const atBuild = ofRule(STORED_EXPRESSION_CROSS_RECORD_INPUT, runAuthoringRules('build', { normalized: stack, parsed: stack }));

    expect(atBuild).toHaveLength(1);
    expect(atDoor).toEqual(asAtDoor(atBuild, stack.objects));
  });
});

describe('#33072 — the object_extension door judges an extension field\'s formula as the build does', () => {
  /** The extended object, as the door's live universe carries it. */
  const target = {
    name: 'fx_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    fields: {
      employee: { type: 'lookup', label: 'Employee', reference: 'fx_staff' },
      amount: { type: 'number', label: 'Amount' },
    },
  };
  const staff = {
    name: 'fx_staff', label: 'Staff', sharingModel: 'private',
    fields: { daily_hours: { type: 'number', label: 'Daily Hours' } },
  };
  /** One extension of `fx_ticket` adding the given fields. */
  const extension = (fields: Record<string, unknown>) => ({ extend: 'fx_ticket', fields });
  const scoreOf = (expression: string) => extension({ score: { type: 'formula', label: 'Score', expression } });
  const EXT_WHERE = (field: string) => `object 'fx_ticket' · objectExtensions[0] · field '${field}' expression`;
  const gateExtension = (item: unknown, objects: unknown[] = [target, staff]) =>
    runRuntimeAuthoringRules({ type: 'object_extension', item, context: { objects } });
  const ofRule = <T extends { rule: string }>(rule: string, fs: readonly T[]): T[] => fs.filter((f) => f.rule === rule);

  it('`validateStackExpressions` is on the object_extension door, beside the vocabulary freeze', () => {
    // [#33217] And the two validation-rule artifact checks (regex, JSON schema).
    expect(runtimeAuthoringRulesFor('object_extension').map((r) => r.name))
      .toEqual(['validateStackExpressions', 'validateTransferCascades', 'validateDatasetRecordModeMeasures', 'validateReferenceIntegrity', 'validateSummaryReadableColumns', 'lintFieldReferenceShapes', 'lintOptionColors', 'lintDuplicateFieldLabels', 'validateSecurityRoleWord', 'validateRuleCompilability', 'validateRuleSchemaFormats', 'validateValidationRuleOptionLabels']);
  });

  it('⭐ LIT — an extension formula calling an unregistered function (`sqrt`) is REFUSED, at the entry the build names', () => {
    const result = gateExtension(scoreOf('sqrt(record.amount)'));

    expect(result.rulesRun).toContain('validateStackExpressions');
    const errs = expressionFindings(result.errors);
    expect(errs, dump(result)).toHaveLength(1);
    expect(errs[0]).toMatchObject({ severity: 'error', where: EXT_WHERE('score'), path: EXT_WHERE('score') });
  });

  it('⭐ LIT — an extension formula reading a field the extended object does not serve is REFUSED', () => {
    const result = gateExtension(scoreOf('record.amont * 2'));

    const errs = expressionFindings(result.errors);
    expect(errs, dump(result)).toHaveLength(1);
    expect(errs[0]!.where).toBe(EXT_WHERE('score'));
    expect(errs[0]!.message).toContain('amont');
  });

  it('⭐ LIT — a stored extension field reading another record is an ADVISORY, never a 422', () => {
    const result = gateExtension(extension({
      hours: { type: 'number', label: 'Hours', expression: 'record.amount * record.employee.daily_hours' },
    }));

    const advised = ofRule(STORED_EXPRESSION_CROSS_RECORD_INPUT, result.advisories);
    expect(advised, dump(result)).toHaveLength(1);
    expect(advised[0]).toMatchObject({ severity: 'warning', where: EXT_WHERE('hours') });
    expect(result.errors, dump(result)).toEqual([]);
  });

  it('⭐ PARITY — on one shared input, the door finding IS the build finding', () => {
    for (const item of [
      scoreOf('sqrt(record.amount)'),
      extension({ hours: { type: 'number', label: 'Hours', expression: 'record.amount * record.employee.daily_hours' } }),
    ]) {
      const atDoor = gateExtension(item);
      const stack = { objects: [target, staff], objectExtensions: [item] };
      const atBuild = runAuthoringRules('build', { normalized: stack, parsed: stack })
        .filter((f) => f.where.includes('objectExtensions'));

      expect(atBuild.length, dump(atBuild)).toBe(1);
      expect([...atDoor.errors, ...atDoor.advisories]).toEqual(atBuild);
    }
  });

  it('⭐ CONTROL — a valid extension formula, and one reading a field the same extension adds, publish clean', () => {
    for (const item of [
      scoreOf('floor(record.amount)'),
      extension({
        bonus: { type: 'number', label: 'Bonus' },
        total: { type: 'formula', label: 'Total', expression: 'record.amount + record.bonus' },
      }),
    ]) {
      const result = gateExtension(item);
      expect(result.errors, dump(result)).toEqual([]);
      expect(result.advisories, dump(result)).toEqual([]);
      expect(result.rulesRun).toEqual(['validateStackExpressions', 'validateTransferCascades', 'validateDatasetRecordModeMeasures', 'validateReferenceIntegrity', 'validateSummaryReadableColumns', 'lintFieldReferenceShapes', 'lintOptionColors', 'lintDuplicateFieldLabels', 'validateSecurityRoleWord', 'validateRuleCompilability', 'validateRuleSchemaFormats', 'validateValidationRuleOptionLabels']);
    }
  });

  it('an extension of an object the door does not carry is judged on what does not depend on its fields', () => {
    expect(expressionFindings(gateExtension(scoreOf('sqrt(record.amount)'), []).errors)).toHaveLength(1);
    const read = gateExtension(scoreOf('record.amount * 2'), []);
    expect(read.errors, dump(read)).toEqual([]);
  });

  it('a stored object\'s own broken formula is not the extension write\'s to answer for (the differential)', () => {
    const broken = { ...target, fields: { ...target.fields, bad: { type: 'formula', label: 'Bad', expression: 'sqrt(record.amount)' } } };
    const result = gateExtension(scoreOf('floor(record.amount)'), [broken, staff]);

    expect(result.errors, dump(result)).toEqual([]);
  });

  it('on an extension write only the extension walk judges: no pass over the objects the door carries', () => {
    const broken = { ...target, fields: { ...target.fields, bad: { type: 'formula', label: 'Bad', expression: 'sqrt(record.amount)' } } };
    const stack = { objects: [broken, staff], objectExtensions: [scoreOf('floor(record.amount)')] };
    // The build judges the declared formula…
    expect(validateStackExpressions(stack).map((i) => i.where)).toEqual(["object 'fx_ticket' · field 'bad' expression"]);
    // …the extension door's pass reads only the written entry.
    expect(runStackExpressionPasses(stack, { runtimeWriteType: 'object_extension' })).toEqual([]);
  });

  it('CONTROL — the object save door is unchanged: it judges the object\'s own formula and no extension field', () => {
    const result = gateObject(fxSqrt('sqrt(record.amount)'));
    expect(expressionFindings(result.errors).map((f) => f.where)).toEqual([WHERE]);
    expect(runtimeAuthoringRulesFor('object').map((r) => r.name)).toContain('validateStackExpressions');
  });
});

describe('#33154 — an extension\'s validation rules are judged at the build and the object_extension door by the object\'s own rule pass', () => {
  /** The extended object, as the door's live universe carries it. */
  const target = {
    name: 'fx_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    fields: {
      employee: { type: 'lookup', label: 'Employee', reference: 'fx_staff' },
      amount: { type: 'number', label: 'Amount' },
    },
  };
  const staff = {
    name: 'fx_staff', label: 'Staff', sharingModel: 'private',
    fields: { daily_hours: { type: 'number', label: 'Daily Hours', required: true } },
  };
  const script = (name: string, condition: string) => ({ name, type: 'script', condition, message: 'Refused.' });
  /** One extension of `fx_ticket` adding the given rules (and fields). */
  const extension = (validations: unknown[], fields: Record<string, unknown> = {}) => ({ extend: 'fx_ticket', fields, validations });
  const RULE_WHERE = (rule: string) => `object 'fx_ticket' · objectExtensions[0] · validation '${rule}'`;
  const gateExtension = (item: unknown, objects: unknown[] = [target, staff]) =>
    runRuntimeAuthoringRules({ type: 'object_extension', item, context: { objects } });
  const buildFindings = (stack: Record<string, unknown>) =>
    runAuthoringRules('build', { normalized: stack, parsed: stack }).filter((f) => f.where.includes('objectExtensions'));

  it('⭐ LIT — a rule reading a field the extended object does not serve is REFUSED, at the entry, with the slot\'s key path', () => {
    const result = gateExtension(extension([script('amount_positive', 'record.amont < 0')]));

    const errs = expressionFindings(result.errors);
    expect(errs, dump(result)).toHaveLength(1);
    expect(errs[0]).toMatchObject({
      severity: 'error',
      where: RULE_WHERE('amount_positive'),
      path: 'objectExtensions[0].validations[0].condition',
    });
    expect(errs[0]!.message).toContain('amont');
  });

  it('⭐ LIT — a rule calling an unregistered function (`sqrt`) is REFUSED, and a nested `then` branch is judged too', () => {
    const result = gateExtension(extension([
      script('first_ok', 'record.amount != null && record.amount < 0'),
      {
        name: 'big_ticket', type: 'conditional', message: 'Refused.',
        when: 'record.amount != null && record.amount > 100',
        then: script('root_check', 'record.amount != null && sqrt(record.amount) > 10'),
      },
    ]));

    const errs = expressionFindings(result.errors);
    expect(errs.map((f) => [f.where, f.path]), dump(result)).toEqual([
      [`object 'fx_ticket' · objectExtensions[0] · validation rule 'big_ticket' then → 'root_check'`, 'objectExtensions[0].validations[1].then.condition'],
    ]);
  });

  it('⭐ PARITY — on one shared input set, the door\'s findings deep-equal the build\'s', () => {
    for (const item of [
      extension([script('typo', 'record.amont < 0')]),
      extension([script('fn', 'sqrt(record.amount) > 1')]),
      extension([script('bare', 'amount < 0')]),
    ]) {
      const atDoor = gateExtension(item);
      const atBuild = buildFindings({ objects: [target, staff], objectExtensions: [item] });

      expect(atBuild.length, dump(atBuild)).toBeGreaterThan(0);
      expect([...atDoor.errors, ...atDoor.advisories]).toEqual(atBuild);
    }
  });

  it('⭐ PARITY — the door reads the objects as served, injected system columns and all: an unguarded ordering over `created_at` is accepted there as at the build, one over a declared nullable field is refused at both', () => {
    // As the registry serves them: `created_at`, `owner_id`, … declared.
    const served = [applyInjectedSystemColumns(target), applyInjectedSystemColumns(staff)];
    expect(Object.keys(served[0]!.fields)).toContain('created_at');
    for (const [condition, refused] of [
      ["record.created_at > timestamp('2020-01-01T00:00:00Z')", false],
      ['record.amount > 0', true],
    ] as const) {
      const item = extension([script('since', condition)]);
      const atDoor = gateExtension(item, served);
      const atBuild = buildFindings({ objects: [target, staff], objectExtensions: [item] });

      expect([...atDoor.errors, ...atDoor.advisories], condition).toEqual(atBuild);
      expect(atBuild.length > 0, `${condition}: ${dump(atBuild)}`).toBe(refused);
    }
  });

  it('⭐ CONTROL — a valid rule, a rule reading a field the same extension adds, and a one-hop read publish clean', () => {
    for (const item of [
      extension([script('ok', 'record.amount != null && record.amount < 0')]),
      extension([script('bonus_ok', 'record.bonus != null && record.amount != null && record.bonus > record.amount')], { bonus: { type: 'number', label: 'Bonus' } }),
      // The one-hop read the rule pass serves, in the shape its traversal
      // check prescribes: gated on the reference being set.
      extension([{
        name: 'hop_ok', type: 'conditional', message: 'Refused.',
        when: 'record.employee != null',
        then: script('long_day', 'record.employee.daily_hours > 12'),
      }]),
    ]) {
      const result = gateExtension(item);
      expect(result.errors, dump(result)).toEqual([]);
      expect(result.advisories, dump(result)).toEqual([]);
      expect(buildFindings({ objects: [target, staff], objectExtensions: [item] }), dump(item)).toEqual([]);
    }
  });

  it('a rule reading a field a SIBLING package\'s extension adds resolves at the build; a misspelling of it is refused', () => {
    const sibling = { extend: 'fx_ticket', fields: { bonus: { type: 'number', label: 'Bonus' } } };
    // An artifact: its top level repeats its bodies' objects, and the fold
    // reads each body's extensions.
    const stackWith = (item: unknown) => ({
      objects: [target, staff],
      packages: [
        { manifest: { objects: [target, staff] } },
        { manifest: { objectExtensions: [sibling] } },
        { manifest: { objectExtensions: [item] } },
      ],
    });

    expect(buildFindings(stackWith(extension([script('sib', 'record.bonus != null && record.bonus > 0')])))).toEqual([]);
    const typo = buildFindings(stackWith(extension([script('sib', 'record.bonsu != null && record.bonsu > 0')])));
    expect(typo.map((f) => [f.rule, f.where]), dump(typo)).toEqual([
      [EXPRESSION_INVALID, "object 'fx_ticket' · packages[2].manifest.objectExtensions[0] · validation 'sib'"],
    ]);
  });

  it('an extension of an object the door does not carry is judged on what does not depend on its fields', () => {
    expect(expressionFindings(gateExtension(extension([script('fn', 'sqrt(record.amount) > 1')]), []).errors)).toHaveLength(1);
    const read = gateExtension(extension([script('read', 'record.amount != null && record.amount < 0')]), []);
    expect(read.errors, dump(read)).toEqual([]);
  });

  it('on an extension write only the extension walk judges: the target\'s own broken rule is not this write\'s to answer for', () => {
    const broken = { ...target, validations: [script('own_typo', 'record.amont < 0')] };
    const stack = { objects: [broken, staff], objectExtensions: [extension([script('ok', 'record.amount != null && record.amount < 0')])] };
    // The build judges the object's own rule…
    expect(validateStackExpressions(stack).map((i) => i.where)).toEqual(["object 'fx_ticket' · validation 'own_typo'"]);
    // …the extension door's pass reads only the written entry.
    expect(runStackExpressionPasses(stack, { runtimeWriteType: 'object_extension' })).toEqual([]);
  });

  it('CONTROL — the object save door still judges the object\'s own rule at its own location, and no extension rule', () => {
    const own = { ...target, validations: [script('own_typo', 'record.amont < 0')] };
    const result = gateObject(own);
    expect(expressionFindings(result.errors).map((f) => f.where)).toEqual(["object 'fx_ticket' · validation 'own_typo'"]);
  });
});

describe('#33216 — the one-hop leaf through a lookup an extension adds is judged as one through a declared lookup', () => {
  /** The extended object, as the door's live universe carries it: one declared lookup. */
  const target = {
    name: 'fx_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    fields: {
      employee: { type: 'lookup', label: 'Employee', reference: 'fx_staff' },
      amount: { type: 'number', label: 'Amount' },
    },
  };
  const staff = {
    name: 'fx_staff', label: 'Staff', sharingModel: 'private',
    fields: { daily_hours: { type: 'number', label: 'Daily Hours', required: true } },
  };
  /** The lookup the extension adds, to the same target as the declared one. */
  const MANAGER = { manager__c: { type: 'lookup', label: 'Manager', reference: 'fx_staff' } };
  /** A rule reading `record.REF.LEAF`, gated on the reference as the traversal check prescribes. */
  const hopRule = (ref: string, leaf: string) => ({
    name: 'long_day', type: 'conditional', message: 'Refused.',
    when: `record.${ref} != null`,
    then: { name: 'hours', type: 'script', condition: `record.${ref}.${leaf} > 12`, message: 'Refused.' },
  });
  const ruleExtension = (ref: string, leaf: string) =>
    ({ extend: 'fx_ticket', fields: { ...MANAGER }, validations: [hopRule(ref, leaf)] });
  const formulaExtension = (ref: string, leaf: string) => ({
    extend: 'fx_ticket',
    fields: { ...MANAGER, hours__c: { type: 'formula', label: 'Hours', expression: `record.${ref}.${leaf}` } },
  });
  const RULE_WHERE = "object 'fx_ticket' · objectExtensions[0] · validation rule 'long_day' then → 'hours'";
  const FORMULA_WHERE = "object 'fx_ticket' · objectExtensions[0] · field 'hours__c' expression";
  const gateExtension = (item: unknown, objects: unknown[] = [target, staff]) =>
    runRuntimeAuthoringRules({ type: 'object_extension', item, context: { objects } });
  const buildFindings = (stack: Record<string, unknown>) =>
    runAuthoringRules('build', { normalized: stack, parsed: stack }).filter((f) => f.where.includes('objectExtensions'));
  /** The verdict with the reference's name taken out, so a declared and an added lookup compare. */
  const anonymous = (message: string, ref: string) => message.split(ref).join('REF');

  it('⭐ LIT — a RULE reading a misspelt leaf through the added lookup is REFUSED at the door and the build, with the declared-lookup verdict', () => {
    const item = ruleExtension('manager__c', 'daly_hours');
    const atDoor = gateExtension(item);
    const errs = expressionFindings(atDoor.errors);
    expect(errs, dump(atDoor)).toHaveLength(1);
    expect(errs[0]).toMatchObject({
      severity: 'error',
      where: RULE_WHERE,
      path: 'objectExtensions[0].validations[0].then.condition',
    });
    expect(errs[0]!.message).toContain('daly_hours');
    expect(errs[0]!.message).toContain('fx_staff');

    // The build gives the same finding, byte for byte.
    expect(buildFindings({ objects: [target, staff], objectExtensions: [item] })).toEqual([...atDoor.errors, ...atDoor.advisories]);

    // The same misspelling through the lookup the target DECLARES gets the same verdict.
    const declared = expressionFindings(gateExtension(ruleExtension('employee', 'daly_hours')).errors);
    expect(declared, dump(declared)).toHaveLength(1);
    expect(anonymous(errs[0]!.message, 'manager__c')).toBe(anonymous(declared[0]!.message, 'employee'));
  });

  it('⭐ LIT — a FORMULA an extension adds reading a misspelt leaf through the added lookup is REFUSED at the door and the build', () => {
    const item = formulaExtension('manager__c', 'daly_hours');
    const atDoor = gateExtension(item);
    const errs = expressionFindings(atDoor.errors);
    expect(errs, dump(atDoor)).toHaveLength(1);
    expect(errs[0]).toMatchObject({ severity: 'error', where: FORMULA_WHERE });
    expect(errs[0]!.message).toContain('daly_hours');
    expect(buildFindings({ objects: [target, staff], objectExtensions: [item] })).toEqual([...atDoor.errors, ...atDoor.advisories]);

    const declared = expressionFindings(gateExtension(formulaExtension('employee', 'daly_hours')).errors);
    expect(declared, dump(declared)).toHaveLength(1);
    expect(anonymous(errs[0]!.message, 'manager__c')).toBe(anonymous(declared[0]!.message, 'employee'));
  });

  it('⭐ LIT — the object\'s OWN formula reading through a lookup a package\'s extension adds is refused at the build, at the object', () => {
    const own = { ...target, fields: { ...target.fields, hours: { type: 'formula', label: 'Hours', expression: 'record.manager__c.daly_hours' } } };
    const stack = { objects: [own, staff], objectExtensions: [{ extend: 'fx_ticket', fields: { ...MANAGER } }] };
    const found = validateStackExpressions(stack).filter((i) => i.severity === 'error');
    expect(found.map((i) => i.where), dump(found)).toEqual(["object 'fx_ticket' · field 'hours' expression"]);
    expect(found[0]!.message).toContain('daly_hours');

    // CONTROL — the leaf the target declares.
    const ok = { ...own, fields: { ...own.fields, hours: { type: 'formula', label: 'Hours', expression: 'record.manager__c.daily_hours' } } };
    expect(validateStackExpressions({ ...stack, objects: [ok, staff] }).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('⭐ LIT — a hop through an added lookup into a stored-metadata-body table is refused as through a declared one', () => {
    const item = {
      extend: 'fx_ticket',
      fields: {
        meta__c: { type: 'lookup', label: 'Meta', reference: 'sys_metadata' },
        body__c: { type: 'formula', label: 'Body', expression: 'record.meta__c.metadata' },
      },
    };
    const found = buildFindings({ objects: [target, staff], objectExtensions: [item] });
    expect(found.map((f) => f.where), dump(found)).toEqual(["object 'fx_ticket' · objectExtensions[0] · field 'body__c' expression"]);
    expect(found[0]!.message).toContain('sys_metadata');
  });

  it('⭐ CONTROL — the correct leaf through the added lookup is accepted at the door and the build, rule and formula alike', () => {
    for (const item of [ruleExtension('manager__c', 'daily_hours'), formulaExtension('manager__c', 'daily_hours')]) {
      const result = gateExtension(item);
      expect(expressionFindings(result.errors), dump(result)).toEqual([]);
      expect(buildFindings({ objects: [target, staff], objectExtensions: [item] }).filter((f) => f.severity === 'error'), dump(item)).toEqual([]);
    }
  });

  it('a lookup two packages add at the same priority is left unjudged: which definition is served is registration order', () => {
    const twin = { extend: 'fx_ticket', fields: { ...MANAGER } };
    const stack = {
      objects: [target, staff],
      packages: [
        { manifest: { objects: [target, staff] } },
        { manifest: { objectExtensions: [twin] } },
        { manifest: { objectExtensions: [ruleExtension('manager__c', 'daly_hours')] } },
      ],
    };
    expect(buildFindings(stack).filter((f) => f.message.includes('daly_hours')), dump(buildFindings(stack))).toEqual([]);
  });

  it('CONTROL — the object\'s own hop through a declared lookup is unchanged, at the object save door and the build', () => {
    const own = { ...target, validations: [hopRule('employee', 'daly_hours')] };
    const atDoor = expressionFindings(runRuntimeAuthoringRules({ type: 'object', item: own, context: { objects: [staff] } }).errors);
    expect(atDoor.map((f) => f.where), dump(atDoor)).toEqual(["object 'fx_ticket' · validation rule 'long_day' then → 'hours'"]);
    expect(validateStackExpressions({ objects: [own, staff] }).filter((i) => i.severity === 'error').map((i) => i.where))
      .toEqual(["object 'fx_ticket' · validation rule 'long_day' then → 'hours'"]);
  });
});
