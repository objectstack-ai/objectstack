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
 * serves them: extensions folded in ({@link objectsAsServed}), those the top
 * level of a stack with `packages[]` declares itself included, last; and a
 * column its owner declares `internal`, `secret` or `password` stays so when an
 * extension declares it again (ADR-0146 D10, `registry-owner-field-protection.ts`
 * in `@objectstack/objectql`, of which only what hides a value is read here).
 *
 * ## Severity
 *
 * `error` on the CLI commands. `warning` on the runtime publish gate, where the
 * finding reaches an author only through the write of another object, or of an
 * extension, that makes a column unreadable: the gate's differential charges it
 * to that write, which is a legitimate one and is stored. The save of the roll-up itself is refused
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

import { isCredentialFieldType } from '@objectstack/spec/data';
import { objectExtensionsByTarget, objectsAsServed, packagesOf, recordsOf } from './object-graph.js';
import type { StoredObjectExtension } from './object-graph.js';
import type { AnyRec } from './page-walk.js';
import { topLevelExtensionsOf } from './top-level-context.js';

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

/**
 * `stack` with the extensions its top level declares itself as one more
 * carrier, the last, as the boot registers them; and where such an extension is
 * written, `undefined` for one this run holds as context only (a run over one
 * package: the run over the whole stack reports it).
 */
function withTopLevelCarrier(stack: AnyRec): { stack: AnyRec; written: (path: string) => string | undefined } {
  const own = stack.packages === undefined ? [] : topLevelExtensionsOf(stack);
  if (own.length === 0) return { stack, written: (path) => path };
  const packages = packagesOf(stack);
  const carrier = `packages[${packages.length}].manifest.objectExtensions[`;
  const listed = Array.isArray(stack.objectExtensions) ? stack.objectExtensions : [];
  return {
    stack: { ...stack, packages: [...packages, { manifest: { objectExtensions: own } }] },
    written: (path) => {
      if (!path.startsWith(carrier)) return path;
      const end = path.indexOf(']', carrier.length);
      const at = listed.indexOf(own[Number(path.slice(carrier.length, end))]);
      return at < 0 ? undefined : `objectExtensions[${at}]${path.slice(end + 1)}`;
    },
  };
}

/** `served`, with what hides the value of the owner's field it replaces kept. */
function withOwnersMark(owner: AnyRec | undefined, served: AnyRec): AnyRec {
  if (!owner || owner === served) return served;
  return {
    ...served,
    ...(owner.internal === true ? { internal: true } : {}),
    ...(isCredentialFieldType(owner.type) ? { type: owner.type } : {}),
  };
}

export function validateSummaryReadableColumns(
  authored: AnyRec,
  options: {
    judge?: SummaryReadJudge;
    severity: 'error' | 'warning';
    stored?: readonly StoredObjectExtension[];
  },
): SummaryReadableColumnFinding[] {
  const { judge, severity, stored = [] } = options;
  if (!judge) return [];
  const { stack, written } = withTopLevelCarrier(authored);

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
  const owners = recordsOf(stack.objects);
  const declared = new Map<string, unknown>();
  objects.forEach((obj, i) => {
    if (typeof obj.name !== 'string') return;
    const own = new Map(recordsOf(owners[i]!.fields).map((f) => [f.name, f]));
    declared.set(obj.name, {
      ...obj,
      fields: Object.fromEntries(recordsOf(obj.fields).map((f) => [String(f.name), withOwnersMark(own.get(f.name), f)])),
    });
  });

  const findings: SummaryReadableColumnFinding[] = [];
  for (const [parent, fields] of servedFields) {
    for (const [name, { path, def }] of fields) {
      const operations = def.summaryOperations as AnyRec | undefined;
      if (def.type !== 'summary' || !operations || tied.get(parent)?.has(name)) continue;
      if (typeof operations.object !== 'string' || !declared.has(operations.object)) continue;
      const refusal = judge(parent, name, operations, declared);
      if (!refusal) continue;
      if (refusal.field && (!refusal.withheld || tied.get(refusal.object)?.has(refusal.field))) continue;
      const at = written(path);
      if (at === undefined) continue;
      findings.push({
        severity,
        rule: ROLLUP_UNRETURNED_COLUMN,
        where: `object "${parent}" · field '${name}'`,
        path: `${at}.summaryOperations.${refusal.key}`,
        message: refusal.message,
        hint:
          `Correct summaryOperations.${refusal.key}, or remove the field. Until then a parent record keeps the ` +
          'value it holds and a new one gets none.',
      });
    }
  }
  return findings;
}
