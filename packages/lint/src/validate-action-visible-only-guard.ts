// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An AI-exposed action whose only guard on a record's state is its button
 * condition (`action-visible-only-guard`).
 *
 * An action's `visible` and `disabled` conditions decide what the console
 * draws: the button is hidden, or greyed. Neither is read by any door that
 * runs the action — `run_action` over MCP and the REST action route dispatch
 * it whatever the condition answers, because both keys are display-only by
 * contract (`ActionSchema.visible`: "Client-side hiding is UX, not
 * authorization"). A record-state condition such as
 * `record.status == 'open'` therefore reads, to an author, like "this action
 * cannot run on a paid invoice", and an agent runs it there anyway.
 *
 * What does refuse a write on a record's state is the object's own rules: a
 * validation (a `state_machine` over the field, a `script` / `cross_field` /
 * `conditional` rule reading it, a `format` / `json_schema` rule on it) or a
 * hook. This rule asks, for each action the author exposed to AI
 * (`ai.exposed: true`), whether ANY field its `visible` / `disabled`
 * condition reads off the record is covered by one of those. When none is,
 * the condition is the action's only statement about record state, and the
 * author is told so.
 *
 * ## What counts, and what deliberately does not
 *
 * - A field is READ when the condition names `record.FIELD` (or
 *   `record['FIELD']`); a deeper path (`record.account.tier`) is charged to
 *   its first segment. A condition that names no record field (a user or
 *   feature check) is not about record state and is never reported.
 * - A validation COVERS the fields it names: `field`, `fields`, and every
 *   `record.FIELD` its `condition` / `when` reads, through a `conditional`
 *   rule's `then` / `otherwise`. An object extension's validations count for
 *   its target. A rule authored `active: false` covers nothing.
 * - A hook's body cannot be read statically, so ANY hook on the object (or
 *   on `*`) counts as a guard: a missed warning is the safe direction for an
 *   advisory, a false one teaches authors to ignore it.
 * - Only `ai.exposed` actions are judged. Every action is reachable on the
 *   REST action route too, but the AI door is the one an author opts into,
 *   and the one where nobody looks at the button first.
 *
 * A warning, never an error: the action's own body may refuse the call
 * itself, which this rule cannot read, and the semantics of `visible` stay
 * what they are. The remedy is the author's: a validation rule over the
 * field, when the action must be refused in that state.
 */

import { parseCelToAst } from '@objectstack/formula';

import { objectExtensionsByTarget, recordsOf } from './object-graph.js';

export const ACTION_VISIBLE_ONLY_GUARD = 'action-visible-only-guard';

export interface ActionVisibleOnlyGuardFinding {
  /** Always `warning`: the action's own body may refuse, which no static read can see. */
  severity: 'warning';
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `action "mark_paid" on object "invoice"`. */
  where: string;
  /**
   * Config path of the condition, e.g. `objects[0].actions[1].visible`; the
   * action's own path (`objects[0].actions[1]`) when both of its conditions
   * read record fields.
   */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

type AnyRec = Record<string, unknown>;
type CelNode = { op: string; args?: unknown };

function isNode(v: unknown): v is CelNode {
  return !!v && typeof v === 'object' && typeof (v as CelNode).op === 'string';
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** The CEL source of a condition slot: the shorthand string or the envelope's `source`; a boolean has none. */
function conditionSource(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() !== '' ? v : undefined;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const source = (v as AnyRec).source;
    return typeof source === 'string' && source.trim() !== '' ? source : undefined;
  }
  return undefined;
}

/** Every child node of `node`, whatever its arg shape (member and call names are strings, not nodes). */
function childNodes(node: CelNode): CelNode[] {
  const args = node.args;
  if (isNode(args)) return [args];
  if (!Array.isArray(args)) return [];
  const out: CelNode[] = [];
  for (const a of args) {
    if (isNode(a)) out.push(a);
    else if (Array.isArray(a)) for (const b of a) if (isNode(b)) out.push(b);
  }
  return out;
}

/**
 * The record fields a CEL condition reads: the first segment after the bare
 * `record` root, by member (`record.f`, `record.?f`) or by string index
 * (`record['f']`). A source the canonical front end does not parse reads
 * nothing here; its syntax is another rule's finding.
 */
export function recordFieldsRead(value: unknown): Set<string> {
  const fields = new Set<string>();
  const source = conditionSource(value);
  if (!source) return fields;
  const ast = parseCelToAst(source) as unknown;
  const visit = (node: unknown): void => {
    if (!isNode(node)) return;
    if (Array.isArray(node.args) && node.args.length >= 2) {
      const [receiver, member] = node.args as [unknown, unknown];
      const rootedAtRecord = isNode(receiver) && receiver.op === 'id' && receiver.args === 'record';
      if (rootedAtRecord && (node.op === '.' || node.op === '.?') && typeof member === 'string') {
        fields.add(member);
      } else if (
        rootedAtRecord
        && (node.op === '[]' || node.op === '[?]')
        && isNode(member) && member.op === 'value' && typeof member.args === 'string'
      ) {
        fields.add(member.args);
      }
    }
    for (const child of childNodes(node)) visit(child);
  };
  visit(ast);
  return fields;
}

/** The fields one validation rule covers, through a `conditional` rule's branches. */
function coveredByRule(rule: AnyRec, into: Set<string>, depth = 0): void {
  if (depth > 10 || rule.active === false) return;
  const field = strName(rule.field);
  if (field) into.add(field);
  if (Array.isArray(rule.fields)) for (const f of rule.fields) if (strName(f)) into.add(f as string);
  for (const key of ['condition', 'when'] as const) for (const f of recordFieldsRead(rule[key])) into.add(f);
  for (const key of ['then', 'otherwise'] as const) {
    const branch = rule[key];
    if (branch && typeof branch === 'object' && !Array.isArray(branch)) coveredByRule(branch as AnyRec, into, depth + 1);
  }
}

/** Objects any hook of the stack is bound to; `*` stands for every object. */
function hookedObjects(stack: AnyRec): Set<string> {
  const out = new Set<string>();
  for (const hook of recordsOf(stack.hooks)) {
    const target = hook.object;
    for (const name of Array.isArray(target) ? target : [target]) {
      const n = strName(name);
      if (n) out.add(n.trim());
    }
  }
  return out;
}

/**
 * Flag each `ai.exposed` action whose `visible` / `disabled` condition reads
 * record fields none of which a validation or hook of its object covers.
 * Returns findings (empty = clean).
 */
export function validateActionVisibleOnlyGuard(stack: AnyRec): ActionVisibleOnlyGuardFinding[] {
  const findings: ActionVisibleOnlyGuardFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  const hooked = hookedObjects(stack);
  const extensions = objectExtensionsByTarget(stack);
  const objects = new Map<string, AnyRec>();
  for (const obj of recordsOf(stack.objects)) {
    const name = strName(obj.name);
    if (name && !objects.has(name)) objects.set(name, obj);
  }

  const coverage = new Map<string, Set<string>>();
  const coveredFields = (objectName: string): Set<string> => {
    let covered = coverage.get(objectName);
    if (covered) return covered;
    covered = new Set<string>();
    for (const rule of recordsOf(objects.get(objectName)?.validations)) coveredByRule(rule, covered);
    for (const ext of extensions.get(objectName) ?? []) for (const rule of ext.validations) coveredByRule(rule, covered);
    coverage.set(objectName, covered);
    return covered;
  };

  // `defineStack` merges a bound top-level action onto its object AND keeps it
  // top-level, so one declaration can be met twice.
  const seen = new Set<string>();
  const check = (action: AnyRec, path: string, owner?: string): void => {
    const name = strName(action.name);
    if (!name) return;
    const ai = action.ai;
    if (!ai || typeof ai !== 'object' || (ai as AnyRec).exposed !== true) return;
    const objectName = owner ?? strName(action.objectName);
    if (!objectName) return; // an object-less action reads no record
    const key = `${objectName}:${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (hooked.has(objectName) || hooked.has('*')) return;

    const read = new Map<string, Set<string>>();
    for (const slot of ['visible', 'disabled'] as const) {
      const fields = recordFieldsRead(action[slot]);
      if (fields.size > 0) read.set(slot, fields);
    }
    if (read.size === 0) return;
    const covered = coveredFields(objectName);
    const all = [...new Set([...read.values()].flatMap((s) => [...s]))];
    if (all.some((f) => covered.has(f))) return;

    const slots = [...read.keys()];
    const condition = slots.map((s) => `\`${s}\``).join(' and ');
    const fieldList = all.map((f) => `\`${f}\``).join(', ');
    findings.push({
      severity: 'warning',
      rule: ACTION_VISIBLE_ONLY_GUARD,
      where: `action "${name}" on object "${objectName}"`,
      path: slots.length === 1 ? `${path}.${slots[0]}` : path,
      message:
        `Action "${name}" is exposed to AI and its ${condition} condition reads the record's ${fieldList}, ` +
        `but no validation or hook on "${objectName}" covers ${all.length === 1 ? 'that field' : 'those fields'}: ` +
        'the condition hides or greys the button only, and agents and the API can still run the action on any record.',
      hint:
        `If the action must be refused in that state, add a validation rule on "${objectName}" over ${fieldList} ` +
        '(e.g. a `state_machine` or a `script` rule); if hiding the button is all you meant, nothing needs to change.',
    });
  };

  const top = recordsOf(stack.actions);
  for (let i = 0; i < top.length; i++) check(top[i], `actions[${i}]`);
  const objs = recordsOf(stack.objects);
  for (let oi = 0; oi < objs.length; oi++) {
    const own = recordsOf(objs[oi].actions);
    const owner = strName(objs[oi].name);
    for (let ai = 0; ai < own.length; ai++) check(own[ai], `objects[${oi}].actions[${ai}]`, owner);
  }
  return findings;
}
