// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A roll-up names no column the platform never returns (#45489).
 *
 * The engine does not compute a `summary` field whose `summaryOperations`
 * names, in `relationshipField`, `field` or `filter`, a column no read returns
 * (`internal: true`, or a `secret` / `password` field): the total stays empty
 * and only the server log says so. This says it where the roll-up is written.
 *
 * ⛔ No model of the engine's rule. The verdict is the engine's own
 * (`ObjectQL#summaryReadRefusal`), an input the door that holds an engine
 * supplies as `AuthoringRuleContext.summaryReadRefusal`; without it nothing is
 * judged. The declarations it is asked about are the stack's, as the registry
 * serves them ({@link objectsAsServed}).
 *
 * ## Severity
 *
 * `error` on the CLI commands. `warning` on the runtime publish gate, where the
 * finding reaches an author only through the save of a CHILD object that makes
 * a column unreadable: the gate's differential charges it to that write, which
 * is a legitimate one and is stored. The save of the roll-up itself is refused
 * before it, by the save door (`summaryReadSaveRefusal`).
 *
 * ## Not judged
 *
 *  - A child object the stack does not carry: another package may hold it.
 *  - A column no object declares: another package's extension may add it.
 *  - A roll-up, or a column it names, that two packages define at one priority:
 *    which one is served is not decided in the stack.
 *  - A definition of a roll-up that an extension replaces: it is not served.
 */

import { objectExtensionsByTarget, objectsAsServed, recordsOf } from './object-graph.js';
import type { StoredObjectExtension } from './object-graph.js';
import type { AnyRec } from './page-walk.js';

export const ROLLUP_UNRETURNED_COLUMN = 'rollup/unreturned-column';

/**
 * The engine's answer to why it does not compute a roll-up, or `undefined` when
 * it does (`ObjectQL#summaryReadRefusal`), with `declared` in place of what its
 * registry holds. A refusal with no `field` is a roll-up that could not be
 * judged; one with a `field` and no `withheld` names a column nobody declares.
 */
export type SummaryReadJudge = (
  parent: string,
  field: string,
  operations: unknown,
  declared?: ReadonlyMap<string, unknown>,
) => {
  readonly key: 'relationshipField' | 'field' | 'filter';
  readonly object: string;
  readonly field?: string;
  readonly withheld?: boolean;
  readonly message: string;
} | undefined;

export interface SummaryReadableColumnFinding {
  severity: 'error' | 'warning';
  rule: string;
  where: string;
  path: string;
  message: string;
  hint: string;
}

/** The roll-up definition the registry serves for one field, and where it is written. */
interface ServedField { path: string; def: AnyRec }

export function validateSummaryReadableColumns(
  stack: AnyRec,
  options: {
    judge?: SummaryReadJudge;
    severity: 'error' | 'warning';
    stored?: readonly StoredObjectExtension[];
  },
): SummaryReadableColumnFinding[] {
  const { judge, severity, stored = [] } = options;
  if (!judge) return [];

  // By field, the last writer: the object's own, then its extensions in the
  // order the registry folds them. A target the stack does not carry counts
  // too: its roll-up is judged by the child, not by the parent.
  const servedFields = new Map<string, Map<string, ServedField>>();
  const put = (object: unknown, fields: unknown, path: string) => {
    if (typeof object !== 'string' || !object) return;
    const byName = servedFields.get(object) ?? new Map<string, ServedField>();
    servedFields.set(object, byName);
    for (const def of recordsOf(fields)) {
      if (typeof def.name === 'string' && def.name) byName.set(def.name, { path: `${path}.fields.${def.name}`, def });
    }
  };
  recordsOf(stack.objects).forEach((obj, i) => {
    put(obj.name, obj.fields, Array.isArray(stack.objects) ? `objects[${i}]` : `objects.${String(obj.name)}`);
  });
  for (const [target, extensions] of objectExtensionsByTarget(stack, stored)) {
    for (const ext of extensions) put(target, ext.fields, ext.path);
  }

  const { objects, tied } = objectsAsServed(stack, stored);
  // The engine's judgements read `fields` as the map the registry holds.
  const declared = new Map<string, unknown>(objects
    .filter((obj) => typeof obj.name === 'string')
    .map((obj) => [obj.name as string, {
      ...obj,
      fields: Object.fromEntries(recordsOf(obj.fields).map((f) => [String(f.name), f])),
    }]));

  const findings: SummaryReadableColumnFinding[] = [];
  for (const [parent, fields] of servedFields) {
    for (const [name, { path, def }] of fields) {
      const operations = def.summaryOperations as AnyRec | undefined;
      if (def.type !== 'summary' || !operations || tied.get(parent)?.has(name)) continue;
      if (typeof operations.object !== 'string' || !declared.has(operations.object)) continue;
      const refusal = judge(parent, name, operations, declared);
      if (!refusal) continue;
      if (refusal.field && (!refusal.withheld || tied.get(refusal.object)?.has(refusal.field))) continue;
      findings.push({
        severity,
        rule: ROLLUP_UNRETURNED_COLUMN,
        where: `object "${parent}" · field '${name}'`,
        path: `${path}.summaryOperations.${refusal.key}`,
        message: refusal.message,
        hint:
          `Correct summaryOperations.${refusal.key}, or remove the field. Until then a parent record keeps the ` +
          'value it holds and a new one gets none.',
      });
    }
  }
  return findings;
}
