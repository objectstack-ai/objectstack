// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An `afterFind` hook that runs on every read, on an object a single-valued
 * relation points at (`hook-after-find-relation-cap`).
 *
 * A filter by a field of a related object (`{ order: { status: 'open' } }` on
 * the lines of an order) is served inside one statement, with no limit on how
 * many related records match. Where an `afterFind` hook of the related object
 * would run on the read of the related ids, the engine reads the ids instead,
 * lets the hook run on them, and refuses the filter past 1,000 of them
 * (`INVALID_FILTER` / 400). A hook with no `condition` runs on every read, so
 * the filter works until the object has its 1,001st matching record. Tests with
 * a few records never meet it.
 *
 * ## What the engine reads, and this rule with it
 *
 * `relationSemiJoinServes` (`relation-semi-join.ts`) and
 * `after-find-hook-verdict.ts`, both in `@objectstack/objectql`, which this
 * package may not import:
 *
 *  - **The relation.** The four reference types (`referenceTargetOf`), when they
 *    hold one record. A multi-valued one reads the ids whatever hooks there are,
 *    so a hook on its target changes nothing. The columns the platform adds to an
 *    object (`owner_id`, `created_by`, …) are relations like the declared ones.
 *  - **The hook.** `afterFind` among its `events`, whatever its `async` or
 *    `onError`. `object: '*'`, alone or in a list, reaches every object. A hook has
 *    no `excludeObjects` and no switch of its own; only a package is switched off,
 *    in a running environment. One with neither a `handler` nor a `body` is never
 *    bound.
 *  - **The condition.** `declaredHookCondition`: absent, or an envelope with a
 *    blank `source`, is no gate. The literal `true` is a gate that always lets the
 *    hook run. Any other condition is asked at each read, and whether it holds on
 *    the read of the ids is not decided here.
 *
 * ## Where the hook is not the reason
 *
 * On a federated object (`external`) at either end, and between two objects that
 * declare different datasources, the ids are read whatever hooks there are. The
 * way out this rule names would not lift that limit, so nothing is reported.
 *
 * In two more cases the hook is not the reason either, and the rule warns all the
 * same: two objects that a `datasourceMapping` sends to different datasources, and
 * a hook on an object outside the stack (such as `sys_user`) when only objects on
 * another datasource point at it.
 *
 * Not seen, and so not reported: a relation of a package that is not in the
 * stack, and a hook a plugin registers in code. Nor does the stack say which
 * driver a deployment runs on: one that compiles no such filter (MongoDB)
 * refuses it for every number of records.
 *
 * Severity: `warning`. The hook runs, and the app may never have that many records.
 */

import { parseCelToAst } from '@objectstack/formula';
import { isMultiValueField } from '@objectstack/spec/data';

import { indexServedObjectGraph, objectExtensionsByTarget, recordsOf, type GraphField } from './object-graph.js';

export const HOOK_AFTER_FIND_RELATION_CAP = 'hook-after-find-relation-cap';

export interface AfterFindRelationCapFinding {
  severity: 'warning';
  rule: string;
  /** Human-readable location, e.g. `hook "order_margin"`. */
  where: string;
  /** Config path, e.g. `hooks[0].condition`. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

/** The engine's cap on related ids: `RELATION_FILTER_ID_CAP` in `@objectstack/objectql`. */
const CAP = 1000;

/** How many of a hook's objects a message names. */
const NAMED = 3;

/** The datasource an object declares for itself, `undefined` for the default one. */
const datasourceOf = (object: AnyRec | undefined): unknown => {
  const declared = object?.datasource;
  return declared === undefined || declared === 'default' ? undefined : declared;
};
const isFederated = (object: AnyRec | undefined): boolean => object?.external != null;

/** Every object a single-valued relation points at, with the first such relation as `object.field`: declared fields before the platform's columns. */
function relationsByTarget(stack: AnyRec): Map<string, string> {
  const objects = new Map(recordsOf(stack.objects).map((object) => [object.name as string, object]));
  const declared = new Map<string, string>();
  const provisioned = new Map<string, string>();
  const read = (into: Map<string, string>, source: string, fields: Iterable<readonly [string, GraphField]>): void => {
    for (const [field, { type, reference, multiple }] of fields) {
      if (type === undefined || reference === undefined || into.has(reference)) continue;
      if (isMultiValueField({ type, multiple })) continue;
      const [from, to] = [objects.get(source), objects.get(reference)];
      if (isFederated(from) || isFederated(to)) continue;
      if (from && to && datasourceOf(from) !== datasourceOf(to)) continue;
      into.set(reference, `${source}.${field}`);
    }
  };
  // A field two packages write at one priority is left out: which one is served is not in the stack.
  for (const [name, object] of indexServedObjectGraph(stack, { tied: 'drop' })) {
    if (!object) continue;
    read(declared, name, object.fields);
    read(provisioned, name, object.injected);
  }
  // A field an extension adds to an object of another package, which the graph does not hold.
  for (const [name, extensions] of objectExtensionsByTarget(stack)) {
    if (objects.has(name)) continue;
    const added = indexServedObjectGraph({ objects: [{ name, fields: extensions.flatMap(({ fields }) => fields) }] }).get(name);
    if (added) read(declared, name, added.fields);
  }
  return new Map([...declared, ...[...provisioned].filter(([target]) => !declared.has(target))]);
}

/** Does the hook run on every read: no gate, or one that is the literal `true`? */
function runsOnEveryRead(condition: unknown): boolean {
  const envelope = (typeof condition === 'string' ? { source: condition } : condition ?? {}) as { dialect?: unknown; source?: unknown };
  if (typeof envelope.source !== 'string' || !envelope.source.trim()) return true;
  if (envelope.dialect !== undefined && envelope.dialect !== 'cel') return false;
  const ast = parseCelToAst(envelope.source);
  return ast?.op === 'value' && ast.args === true;
}

/** Every `afterFind` hook that runs on every read of an object a single-valued relation points at (see the header). */
export function validateAfterFindRelationCap(stack: Record<string, unknown>): AfterFindRelationCapFinding[] {
  const findings: AfterFindRelationCapFinding[] = [];
  let relations: Map<string, string> | undefined;
  recordsOf(stack?.hooks).forEach((hook, index) => {
    if (!Array.isArray(hook.events) || !hook.events.includes('afterFind')) return;
    if (hook.handler == null && hook.body == null) return;
    if (!runsOnEveryRead(hook.condition)) return;
    relations ??= relationsByTarget(stack);
    const objects = Array.isArray(hook.object) ? hook.object : [hook.object];
    const reached = [...relations].filter(([target]) => objects.includes('*') || objects.includes(target));
    if (reached.length === 0) return;

    const [[target, relation]] = reached as [[string, string]];
    const others = reached.slice(1, NAMED).map(([name]) => `\`${name}\``);
    const more = reached.length - 1 - others.length;
    const also = others.length === 0 ? ''
      : ` The same holds for ${others.join(', ')}${more > 0 ? ` and ${more} more` : ''}.`;
    const gate = hook.condition == null ? 'has no `condition`' : 'has a `condition` that holds on every read';
    findings.push({
      severity: 'warning',
      rule: HOOK_AFTER_FIND_RELATION_CAP,
      where: `hook "${typeof hook.name === 'string' && hook.name ? hook.name : `#${index}`}"`,
      path: hook.condition == null ? `hooks[${index}]` : `hooks[${index}].condition`,
      message:
        `the hook runs on \`afterFind\` of \`${target}\` and ${gate}, and \`${relation}\` points at \`${target}\`: a list ` +
        `or a report filtered by a field of \`${target}\` through that relation is refused with \`INVALID_FILTER\` as ` +
        `soon as more than ${CAP.toLocaleString('en-US')} \`${target}\` records match.${also}`,
      hint:
        'If the hook only fills in a value, let it run only where that value is asked for: condition: ' +
        'P`!has(record.ast.fields) || \'FIELD\' in record.ast.fields`, with the name of the field for FIELD. ' +
        'Give no such condition to a hook that hides records or values: it has to run on every read. ' +
        'The other way out is to keep the value on an object of its own that no field points at.',
    });
  });
  return findings;
}
