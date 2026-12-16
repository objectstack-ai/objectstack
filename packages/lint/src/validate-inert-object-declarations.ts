// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An object declaration that passes the schema and then works against its
 * author at run time — a refusal at publish, with the fix named.
 *
 * {@link STATE_MACHINE_NO_INITIAL_STATES} — an active `state_machine`
 * validation with no `initialStates`, or an empty list, that either runs on
 * insert or lists the empty value `''` as a transition target. The engine
 * treats an absent or empty `initialStates` as "no entry contract"
 * (`checkStateMachine`), which costs the author in two places:
 *
 *  - on INSERT, `transitions` judge nothing, so a record can be CREATED
 *    already in any state (born `approved`), walking straight past the
 *    process the machine declares;
 *  - on UPDATE, the engine judges a state written onto an empty one against
 *    `initialStates`; with none to judge by, it refuses emptying a set state
 *    at all, so a `''` target the transitions list can never land. That holds
 *    whatever the rule's `events`, an update-only machine included.
 *
 * A rule with `active: false` is skipped, as the engine skips it. A machine
 * whose `events` leave out `insert` and whose transitions list no `''` is not
 * reported: the engine runs a rule only on the write contexts its `events`
 * list (`r.events ?? ['insert', 'update']`, `rule-validator.ts`), so such a
 * machine never meets either case.
 *
 * It reads the object's own body alone, so the runtime publish gate judges an
 * `object` write exactly as the CLI judges the stack.
 */

import { collectionEntries } from './collection-entries.js';
import { recordsOf } from './object-graph.js';

export const STATE_MACHINE_NO_INITIAL_STATES = 'state-machine-no-initial-states';

export interface InertObjectDeclarationFinding {
  severity: 'error';
  rule: string;
  where: string;
  path: string;
  message: string;
  hint: string;
}

/**
 * Whether the engine runs a rule on insert. An absent `events` takes the
 * schema default `['insert', 'update']`; an explicit list runs on exactly the
 * contexts it names, so `[]` and `['update']` never run on create.
 */
function runsOnInsert(events: unknown): boolean {
  if (events === undefined || events === null) return true;
  return Array.isArray(events) && events.includes('insert');
}

/** Whether any transition lists the empty value `''` as a target. */
function listsEmptyTarget(transitions: unknown): boolean {
  if (!transitions || typeof transitions !== 'object') return false;
  return Object.values(transitions).some((targets) => Array.isArray(targets) && targets.includes(''));
}

/** Flag an entry-unguarded state machine on every object. */
export function validateInertObjectDeclarations(stack: Record<string, unknown>): InertObjectDeclarationFinding[] {
  const findings: InertObjectDeclarationFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;
  for (const { rec: obj, path: objPath } of collectionEntries(stack.objects, 'objects')) {
    const objectName = typeof obj.name === 'string' ? obj.name : objPath;

    const validations = recordsOf(obj.validations);
    const validationList: readonly unknown[] = Array.isArray(obj.validations) ? obj.validations : [];
    for (const rule of validations) {
      if (rule.type !== 'state_machine' || rule.active === false) continue;
      // Absent and empty are the same to the engine: no entry contract.
      if (Array.isArray(rule.initialStates) && rule.initialStates.length > 0) continue;
      const onInsert = runsOnInsert(rule.events);
      const clearable = listsEmptyTarget(rule.transitions);
      if (!onInsert && !clearable) continue;
      const ruleName = typeof rule.name === 'string' ? rule.name : 'state_machine';
      const stateField = typeof rule.field === 'string' ? rule.field : 'its state field';
      const transitions = rule.transitions && typeof rule.transitions === 'object' ? Object.keys(rule.transitions) : [];
      const first = transitions[0];
      findings.push({
        severity: 'error',
        rule: STATE_MACHINE_NO_INITIAL_STATES,
        where: `object "${objectName}" validation "${ruleName}"`,
        path: `${objPath}.validations[${validationList.indexOf(rule)}]`,
        message:
          `State machine "${ruleName}" declares no \`initialStates\` (an empty list counts as none).` +
          (onInsert
            ? ` Its \`transitions\` govern updates only, so a record can be created with "${stateField}" already at any state and skip the process.`
            : '') +
          (clearable
            ? ` Its transitions list the empty value '' as a target, but without \`initialStates\` the server refuses emptying a set ` +
              `"${stateField}", so that transition can never land.`
            : ''),
        hint:
          `Add \`initialStates\` listing the states a record may be created in` +
          (clearable ? ' and set to again once emptied' : '') +
          `${first ? `, e.g. \`initialStates: ['${first}']\`` : ''}.`,
      });
    }
  }
  return findings;
}
