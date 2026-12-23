// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0049 — references] The object action a `row-table` row action runs
 * (#41401), resolved against the object the entry names.
 *
 * A `row-table` page block draws `properties.rowActions[]` on each of its rows.
 * An entry of `type: 'object_action'` runs an action an object declares
 * (`{ object: 'crm_contact', action: 'send_invite', recordId: 'id' }`), and the
 * block takes that action's whole declaration (confirmation, inputs, result
 * dialog, permissions) from the object's metadata. An action the object does
 * not declare leaves the block nothing to run, so no row offers the entry, and
 * the page cannot say why: the server also leaves out of a served object an
 * action that reads a field this caller may not, so a missing one is no proof
 * of a wrong name there. Here it is, so this walk says it, under
 * {@link ACTION_NAME_UNDEFINED}, the id every other name-bound action reads.
 *
 * Resolution is `record:related_list`'s: the actions written on the object,
 * then every `stack.actions` entry bound to it by `objectName`. An action
 * another object or no object declares is a miss here even though the stack
 * defines it. An object this stack does not define is skipped: its actions
 * live in another package, and `os validate` cannot see them.
 *
 * ## Why this is not one more walk of `validateActionNameRefs`
 *
 * That rule reads `stack.actions`, which no per-write snapshot carries, so it
 * stays off the page save door (`reference-integrity-suite.ts`). This walk needs
 * only `stack.objects`, which every snapshot carries as SERVED: the registry
 * attaches each bound standalone action to its object, so a platform object's
 * actions are there to resolve against.
 *
 * ## `error` on a stack, `warning` at the save door
 *
 * On the CLI the stack is the whole package, so a miss is a certainty and
 * gates. At the door it is not one yet: a package publish, copy or import
 * writes a page while the standalone action it names may still be waiting in
 * the same batch, on no served object. Refusing there would roll a correct
 * package back. So a page write reports the miss on its answer and saves.
 */

import { recordsOf, suggestName } from './object-graph.js';
import { walkPageComponents } from './page-walk.js';
import {
  ACTION_NAME_UNDEFINED,
  actionOwners,
  atMostThree,
  indexObjectActions,
  type ActionNameRefFinding,
} from './validate-action-name-refs.js';

type AnyRec = Record<string, unknown>;

export interface RowTableActionRefOptions {
  /** The type of the per-write snapshot being judged; absent on a whole stack. */
  runtimeWriteType?: string;
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * Validate every object action a `row-table` row action names. Returns
 * findings (empty = clean).
 */
export function validateRowTableActionRefs(
  stack: AnyRec,
  options?: RowTableActionRefOptions,
): ActionNameRefFinding[] {
  const findings: ActionNameRefFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  const atDoor = options?.runtimeWriteType !== undefined;
  let objectActions: Map<string, Map<string, AnyRec>> | undefined;

  const pages = recordsOf(stack.pages);
  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi];
    if (!page || typeof page !== 'object') continue;
    const pageName = strName(page.name) ?? `#${pi}`;

    for (const { component, path } of walkPageComponents(page, `pages[${pi}]`)) {
      if (component.type !== 'row-table') continue;
      const rowActions = (component.properties as AnyRec | undefined)?.rowActions;
      if (!Array.isArray(rowActions)) continue;

      for (let ri = 0; ri < rowActions.length; ri++) {
        const entry = rowActions[ri] as AnyRec | null | undefined;
        if (!entry || typeof entry !== 'object' || entry.type !== 'object_action') continue;
        // A missing `object` or `action` is a shape question the block's own
        // schema answers.
        const object = strName(entry.object);
        const action = strName(entry.action);
        if (!object || !action) continue;

        objectActions ??= indexObjectActions(stack);
        const declared = objectActions.get(object);
        if (!declared || declared.has(action)) continue;

        // A snapshot holds only part of the deployment, so where else the
        // name is defined is said for a whole stack alone.
        const owners = atDoor ? [] : actionOwners(stack, action);
        const elsewhere = atDoor
          ? ''
          : owners.length > 0
            ? ` (defined only ${atMostThree(owners, ' and ')})`
            : ' (defined nowhere in this stack)';
        findings.push({
          severity: atDoor ? 'warning' : 'error',
          rule: ACTION_NAME_UNDEFINED,
          where: `page "${pageName}" · component "row-table"`,
          path: `${path}.properties.rowActions[${ri}].action`,
          message:
            `Row action runs action "${action}", not an action of object "${object}"${elsewhere}, ` +
            'so no row offers it.' +
            suggestName(action, [...declared.keys()].sort()),
          hint: `Define "${action}" on "${object}", name one of "${object}"'s own actions instead, or remove the row action`,
        });
      }
    }
  }

  return findings;
}
