// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32872] The publish gate's verdict on ONE authored expression, at the
 * sites the gate judges with passes of its own beyond the shared validator: a
 * validation rule's `condition`, a formula field's `expression` and (#33147) a
 * flow's condition.
 *
 * The MCP `validate_expression` tool promises "the verdict is the one the
 * publish gate gives that rule". It runs the shared validator
 * (`@objectstack/formula`'s `validateExpression`) itself, and before this
 * entry it ran nothing else, so it answered `ok: true` for rules the gate then
 * refused: the null-guard gate, a hop to a field the reference's target does
 * not declare, a hop into a stored-metadata table, a validation rule reading
 * `parent`, and (a warning) a read of an external object's unprovisioned
 * anchor. Each of those lives inside the gate's walk
 * ({@link runStackExpressionPasses}), closed over the stack's indexes.
 *
 * ⛔ Nothing here re-implements a pass. The entry builds the stack the gate
 * would judge, the subject object carrying the one rule or formula field the
 * caller describes, and runs the gate's OWN walk over it, as the object save
 * door does (`runtimeWriteType: 'object'`), with the one call the caller has
 * already made left out (`sharedValidatorRunByCaller`). What comes back is
 * every finding the gate locates on that rule or field and nothing else: a
 * pass added to the gate at either site is carried by construction, and
 * `authored-site-expression.test.ts` lists each one so its refusal through
 * this entry is pinned.
 *
 * [#33147] A flow condition is judged the way the runtime publish gate judges
 * a flow write (`runtimeWriteType: 'flow'`), the door an MCP or Studio write
 * of the flow meets: the probe is a one-flow stack whose start node carries
 * the trigger the caller names, and the condition sits on its one edge. That
 * door gives the null guard on a `record.` / `previous.` read and the
 * unprovisioned-anchor warning. It never judges a bare name's null guard or a
 * root the run does not bind: those are `os validate`'s whole-flow judgments,
 * over the flow's variables, node ids and entrances. So `[]` at a flow
 * condition is that door's verdict, and not `os validate`'s.
 *
 * [#33176] The door also warns on a bare read of a name a declared flow
 * variable shares with a field of the object (`warnShadowedFieldReads`): the
 * variable wins at run time. That reads the flow's declared `variables`, so
 * the probe declares the ones the caller hands it, as the flow declares them,
 * and the gate's own warning comes back. Handed none, the probe declares none
 * and that warning cannot fire, exactly as before this key.
 *
 * [#46630] The walk is one entry of the save's rule registry. The save runs
 * every other entry that declares the written type beside it, and some of
 * those judge the expression too: a choice field compared with an option's
 * label (`validation-condition-option-label`, `flow-condition-option-label`),
 * a date-equality start condition (`flow-time-relative-antipattern`). They
 * are asked here from the same registry, by the same selection the gate makes
 * (`runtimeAuthoringRulesFor`), over the same probe, never by name: a rule
 * added to either door is carried by construction. A finding is the
 * expression's own when the probe with a constant in its place does not have
 * it, the gate's own differential, so what a rule says about the probe itself
 * (its one-edge flow, an object it is not handed) never comes back. The limit
 * of that: the constant is `true`, so a rule that speaks about a constant
 * condition is not heard when the expression is `true` itself. No rule of
 * either door does today.
 */

import { analyzeRelationshipTraversals } from '@objectstack/formula';
import { stripInjectedSystemColumns } from '@objectstack/metadata-core';
import type { FlowTriggerKind } from '@objectstack/spec/automation';
import { referenceTargetOf } from '@objectstack/spec/data';

import type { AuthoringFinding, AuthoringRuleContext } from './authoring-rules.js';
import { recordsOf } from './object-graph.js';
import { runtimeAuthoringRulesFor } from './runtime-gate.js';
import { runStackExpressionPasses, type ExprIssue } from './validate-expressions.js';

type AnyRec = Record<string, unknown>;

/** The sites the gate judges with passes of its own, as `validate_expression` names them. */
export type AuthoredExpressionSite = 'validation' | 'formula' | 'flow_condition';

/**
 * [#33147] How the flow a condition sits on is started, as
 * `resolveFlowTriggerKind` reads it off the flow, or `none` for a flow with
 * no auto-launch trigger (a screen flow, a flow started by hand, an action or
 * a parent flow).
 */
export type AuthoredFlowTrigger = FlowTriggerKind | 'none';

/** What {@link judgeAuthoredSiteExpression} judges. */
export interface AuthoredSiteExpression {
  site: AuthoredExpressionSite;
  /** The object the rule or formula field is authored on. */
  objectName: string;
  /** The CEL source: the rule's `condition`, or the formula field's `expression`. */
  expression: string;
  /** site `validation` only: the rule's `severity` (the spec default is `error`). */
  severity?: 'error' | 'warning' | 'info';
  /**
   * [#33147] site `formula` only: the name of the field the expression is
   * authored on. A field the subject's definition declares keeps its
   * definition (its type above all) with this expression in place, so a
   * stored field (any type but `formula`) is judged as stored and a formula
   * is judged on the object's formula graph under its own name. A name the
   * definition does not declare is judged as a new `formula` field of that
   * name. Absent: a new formula field no authored formula can read.
   */
  field?: string;
  /** [#33147] site `flow_condition` only: how the flow is started. Default: `record_change`. */
  triggerKind?: AuthoredFlowTrigger;
  /**
   * [#33147] site `flow_condition` with `triggerKind` `time_relative` only:
   * the flow's `timeRelative.object`. Default: `objectName`.
   */
  sweepObject?: string;
  /**
   * [#33147] site `flow_condition` only: the flow's start condition, when the
   * judged condition is an edge or a `decision` branch after it. The gate
   * presumes what the start condition proves at every condition downstream,
   * so a guard written there holds here. Absent: the judged condition is the
   * start condition itself, or follows none. The walk answers both alike;
   * [#46630] the save's other rules do not, so both positions are judged and
   * every finding of either is given, a warning as well as a refusal. The save
   * tells the two apart in three cases: a label on a time-relative flow is
   * refused past the start condition only; one a bare read compares on a
   * record-change flow whose variable shares the field's name is refused at
   * the start condition only; and a date equality on a record-change flow is
   * warned about (`flow-time-relative-antipattern`) at the start condition
   * only. To ask about a condition of a flow that has no start condition, hand
   * `'true'`: it proves nothing downstream and no rule speaks of it, so the
   * answer is the save's.
   */
  startCondition?: string;
  /**
   * [#33176] site `flow_condition` only: the flow's declared `variables`, in
   * the shape `FlowSchema.variables` declares them (`FlowVariableSchema`: a
   * `name` and a `type` at least). The probe declares them, so the gate binds
   * a bare read of one to the variable and gives its shadowed-read warning
   * where one shares a name with a field of `objectName`. Absent: the probe
   * declares none, as before this key.
   */
  variables?: readonly AnyRec[];
  /**
   * The object definitions as the registry serves them: the subject's, and
   * those of the objects its references name that the expression reads
   * through ({@link authoredExpressionHopTargets}). A target left out is not
   * judged, as the gate does not judge a target outside the stack it reads.
   *
   * Served, a definition carries the system columns the registry injects as
   * declared fields; the gate judges the body as authored, so each is read
   * through `stripInjectedSystemColumns` (`@objectstack/metadata-core`, the
   * write path's own strip of exactly those) and the walk re-derives the
   * injected columns itself. Unstripped, the null-guard gate would judge
   * `created_at` as a declared nullable field and an external object's
   * anchors would read as columns its author vouches for.
   */
  objects: readonly AnyRec[];
}

/**
 * The name the judged rule carries. The gate's sentences that name a rule
 * (the null-guard and `parent` verdicts) name this one, since the tool is
 * handed the condition and not the rule it will sit on.
 */
export const AUTHORED_RULE_NAME = 'this rule';

/**
 * The name the judged formula field carries when the caller names no field.
 * No sentence of the formula site names it; it is spelled so that no authored
 * field can be it.
 */
export const AUTHORED_FORMULA_FIELD_NAME = '__validate_expression__';

/**
 * [#33147] The names the probe flow carries. The gate's flow sentences name
 * the slot they judge (`flow 'NAME' · edge 'ID' (start→end) condition`), so
 * they read as the condition being authored.
 */
export const AUTHORED_FLOW_NAME = 'this flow';
export const AUTHORED_CONDITION_ID = 'this condition';

/**
 * [#46630] The name the probe flow carries for the save's other rules: one
 * `FlowSchema` takes, so a rule that parses the flow first can judge it.
 */
const REGISTRY_FLOW_NAME = 'this_flow';

/** [#46630] The registry entry this module runs itself, without the shared validator the caller already ran. */
const EXPRESSION_WALK_ENTRY = 'validateStackExpressions';

/** [#46630] What stands in the judged slot for the control run: a CEL source that reads nothing. */
const CONTROL_EXPRESSION = 'true';

/** [#33147] Where the probe flow's one edge sits, as the gate's findings spell its key path. */
const AUTHORED_CONDITION_PATH = 'flows[0].edges[0].condition';

/**
 * [#33147] The start node's trigger for each kind, spelled as
 * `resolveFlowTriggerKind` reads it (`authored-site-expression.test.ts` reads
 * each one back), with the flow `type` it needs.
 */
function probeTrigger(
  triggerKind: AuthoredFlowTrigger,
  objectName: string,
  sweepObject: string | undefined,
): { type: string; config: AnyRec } {
  switch (triggerKind) {
    case 'record_change':
      return { type: 'autolaunched', config: { triggerType: 'record-after-update' } };
    case 'time_relative':
      return { type: 'autolaunched', config: { timeRelative: { object: sweepObject ?? objectName } } };
    case 'schedule':
      return { type: 'schedule', config: { schedule: '0 * * * *' } };
    case 'api':
      return { type: 'api', config: {} };
    case 'none':
      return { type: 'autolaunched', config: {} };
  }
}

/**
 * [#33147] The flow the gate judges for one flow condition: a start node
 * bound to `objectName` with the trigger the caller names (and its start
 * condition, when given), and one edge to an end node carrying the
 * condition; [#33176] it declares the flow's `variables` when the caller
 * hands them. Exported for the read-back pin; the entry is its one caller.
 */
export function authoredFlowProbe({
  objectName,
  expression,
  triggerKind = 'record_change',
  sweepObject,
  startCondition,
  variables,
}: Pick<
  AuthoredSiteExpression,
  'objectName' | 'expression' | 'triggerKind' | 'sweepObject' | 'startCondition' | 'variables'
>): AnyRec {
  const trigger = probeTrigger(triggerKind, objectName, sweepObject);
  return {
    name: AUTHORED_FLOW_NAME,
    label: AUTHORED_FLOW_NAME,
    type: trigger.type,
    ...(variables !== undefined ? { variables: [...variables] } : {}),
    nodes: [
      {
        id: 'start',
        type: 'start',
        label: 'start',
        config: {
          objectName,
          ...trigger.config,
          ...(startCondition !== undefined ? { condition: startCondition } : {}),
        },
      },
      { id: 'end', type: 'end', label: 'end' },
    ],
    edges: [{ id: AUTHORED_CONDITION_ID, source: 'start', target: 'end', condition: expression }],
  };
}

/**
 * The objects whose definitions {@link judgeAuthoredSiteExpression} needs
 * beyond the subject: the target of each reference field of `subject` that
 * `expression` reads through (`record.FIELD.MEMBER`), read with the analysis
 * and the target accessor the gate's hop passes use. Empty when the source
 * does not parse (the shared validator reports that) or reads no hop.
 */
export function authoredExpressionHopTargets(subject: AnyRec, expression: string): string[] {
  const traversals = analyzeRelationshipTraversals(expression, 'record')?.traversals;
  if (!traversals || traversals.size === 0) return [];
  const targets = new Set<string>();
  for (const field of recordsOf(subject.fields)) {
    if (typeof field.name !== 'string' || !traversals.has(field.name)) continue;
    const target = referenceTargetOf(field)?.trim();
    if (target) targets.add(target);
  }
  return [...targets].sort();
}

/**
 * [#46630] What the save's other rules for `writeType` say because of
 * `expression`: every registry entry the gate runs on that write but the walk
 * this module runs itself, over the stack `stackWith` builds around the
 * expression, less whatever the same rules say with a constant in its place.
 * Each finding keeps its rule id and its message, the remedy line after it.
 *
 * The host inputs a rule may read (`AuthoringRuleContext`) are not in hand
 * here; each such rule judges a node, a name or a stored neighbour, never
 * this expression, and stays silent or cancels against the control.
 */
function saveRuleFindings(
  writeType: 'object' | 'flow',
  expression: string,
  stackWith: (expression: string) => AnyRec,
): ExprIssue[] {
  const rules = runtimeAuthoringRulesFor(writeType).filter((rule) => rule.name !== EXPRESSION_WALK_ENTRY);
  const ctx: AuthoringRuleContext = { runtimeWriteType: writeType };
  const judge = (source: string): AuthoringFinding[] => {
    const stack = stackWith(source);
    return rules.flatMap((rule) => {
      // As at the gate, a rule that throws refuses nothing.
      try {
        return [...rule.run(stack, ctx)];
      } catch {
        return [];
      }
    });
  };
  const keyOf = (f: AuthoringFinding) => JSON.stringify([f.rule, f.severity, f.where, f.path, f.message]);
  const ofTheProbe = new Set(judge(CONTROL_EXPRESSION).map(keyOf));
  return judge(expression)
    .filter((f) => !ofTheProbe.has(keyOf(f)))
    .map((f) => ({
      where: f.where,
      path: f.path,
      message: `${f.message.replace(/\.$/, '')}. ${f.hint}`,
      source: expression,
      severity: f.severity === 'error' ? 'error' : 'warning',
      rule: f.rule,
    }));
}

/**
 * The gate's findings on the one rule, formula field or flow condition
 * described, beyond the shared validator's: each the gate's own pass, in the
 * gate's words, at the gate's severity, then [#46630] each finding of the
 * save's other rules, carrying its rule id. Empty when `objects` carries no
 * definition of `objectName`.
 */
export function judgeAuthoredSiteExpression({
  site,
  objectName,
  expression,
  severity,
  field,
  triggerKind,
  sweepObject,
  startCondition,
  variables,
  objects,
}: AuthoredSiteExpression): ExprIssue[] {
  const authored = objects.map((o) => stripInjectedSystemColumns(o));
  const served = authored.find((o) => o?.name === objectName);
  if (!served) return [];
  const others = authored.filter((o) => o !== served && o?.name !== objectName);
  const { validations: _servedRules, ...body } = served;
  const fieldName = field ?? AUTHORED_FORMULA_FIELD_NAME;
  const walk = (
    stack: AnyRec,
    runtimeWriteType: 'object' | 'flow',
    onSlot: (issue: ExprIssue) => boolean,
  ): ExprIssue[] => runStackExpressionPasses(stack, { runtimeWriteType, sharedValidatorRunByCaller: true }).filter(onSlot);

  if (site === 'flow_condition') {
    // [#33147] A flow write at the runtime publish gate: the flow is judged
    // against the objects beside it, the subject among them, whose own rules
    // are not what is judged here (left out, as at a validation site).
    const flowStack = (source: string, start: string | undefined, name = AUTHORED_FLOW_NAME): AnyRec => ({
      objects: [body, ...others],
      flows: [{
        ...authoredFlowProbe({ objectName, expression: source, triggerKind, sweepObject, startCondition: start, variables }),
        name,
      }],
    });
    const added = saveRuleFindings('flow', expression, (source) => flowStack(source, startCondition, REGISTRY_FLOW_NAME));
    if (startCondition === undefined) {
      // [#46630] …and as the start condition itself, the position the caller
      // did not rule out. A finding both positions give is one finding.
      const said = new Set(added.map((issue) => issue.message));
      added.push(
        ...saveRuleFindings('flow', expression, (source) => flowStack(CONTROL_EXPRESSION, source, REGISTRY_FLOW_NAME))
          .filter((issue) => !said.has(issue.message)),
      );
    }
    return [
      // Every finding of the walk on the probe's one edge carries that edge's key path.
      ...walk(flowStack(expression, startCondition), 'flow', (issue) => issue.path === AUTHORED_CONDITION_PATH),
      ...added,
    ];
  }

  // The subject carrying the one rule or formula field, and which of the
  // walk's findings are on that slot.
  let subjectWith: (source: string) => AnyRec;
  let onSlot: (issue: ExprIssue) => boolean;
  if (site === 'validation') {
    subjectWith = (source) => ({
      ...body,
      validations: [{
        name: AUTHORED_RULE_NAME,
        type: 'script',
        condition: source,
        message: AUTHORED_RULE_NAME,
        ...(severity ? { severity } : {}),
      }],
    });
    // Every finding of the validation-rule pass carries the judged slot's key path.
    onSlot = (issue) => issue.path?.startsWith('objects[0].validations[0].') === true;
  } else {
    subjectWith = (source) => ({ ...body, fields: withAuthoredFormulaField(body.fields, fieldName, source) });
    // The field-formula pass (and the formula-cycle pass after it) locate
    // their findings on the field's key.
    const formulaWhere = `object '${objectName}' · field '${fieldName}' expression`;
    onSlot = (issue) => issue.where === formulaWhere;
  }
  const objectStack = (source: string): AnyRec => ({ objects: [subjectWith(source), ...others] });
  return [
    ...walk(objectStack(expression), 'object', onSlot),
    ...saveRuleFindings('object', expression, objectStack),
  ];
}

/**
 * The served `fields`, in the shape they came in, with the judged field in
 * place: [#33147] a field the body declares under `name` keeps its definition
 * with `expression` written over it; any other name is added as a `formula`.
 */
function withAuthoredFormulaField(fields: unknown, name: string, expression: string): unknown {
  const added = { type: 'formula', label: name, expression };
  if (Array.isArray(fields)) {
    const at = fields.findIndex((f) => isRecord(f) && f.name === name);
    if (at < 0) return [...fields, { name, ...added }];
    return fields.map((f, i) => (i === at ? { ...(f as AnyRec), expression } : f));
  }
  const map = isRecord(fields) ? fields : {};
  const declared = Object.prototype.hasOwnProperty.call(map, name) && isRecord(map[name]) ? map[name] : undefined;
  return { ...map, [name]: declared ? { ...declared, expression } : added };
}

function isRecord(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
