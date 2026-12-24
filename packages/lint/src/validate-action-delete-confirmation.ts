// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An action that deletes and is open to AI without
 * `ai.requiresConfirmation: true` (`action-delete-unconfirmed`).
 *
 * The confirmation gate every action door asks reads that one key, and only
 * its literal `true` (`actionConfirmationRefusal`, `@objectstack/runtime`).
 * `confirmText` is console dialog copy and gates no AI call. `mode: 'delete'`
 * and `variant: 'danger'` make `list_actions` report
 * `requiresConfirmation: true`, which is advice to the client: `run_action` runs
 * the call all the same. So an author who wrote a delete button with a confirm
 * dialog, and opened it to agents, has a delete no person is asked about.
 *
 * ## What counts as open to AI
 *
 * The platform's own reading, both halves: the opt-in is the literal
 * `ai.exposed: true` (default `false`; `actionIsAiExposed`), and the action
 * must have something for the server to run
 * ({@link hasHeadlessInvocationPath}). A `url`, `modal` or `form` action, and
 * an `api` action on another origin, is never run for an agent.
 *
 * A tool record of the same stack that binds the action (`binding.type:
 * 'action'`, same `objectName` and `name`) opens it to AI too, and the record's
 * own `requiresConfirmation: true` confirms calls through that door. The finding
 * names the tool record when that is the route.
 *
 * ## What counts as deleting
 *
 * What the action's own declaration says, one of:
 *
 *   - a script body that calls `delete` or `deleteMany` on
 *     `ctx.api.object(…)`, read by the recogniser the capability rule uses
 *     ({@link bodyApiWriteCalls}), with its accepted remainders;
 *   - an `api` action with `method: 'DELETE'`;
 *   - `mode: 'delete'`, the author's own word for it, whatever the type.
 *
 * Not read, so a missed finding and never a false one: a `flow` action whose
 * flow deletes (the delete is the flow's, not the action's), a delete behind a
 * `POST` endpoint or a named handler with no `mode: 'delete'`, and an action
 * that cancels, voids or closes a record by changing a field. Whether a status
 * change can be taken back is the app's to know, not a fact of the metadata.
 *
 * ## Severity
 *
 * Never an error: an unconfirmed delete works, and may be meant. `warning`
 * when the key is absent. `info` when the author wrote
 * `requiresConfirmation: false`: `ActionAiSchema` defines that as the
 * assertion that the action is safe without a person, so the finding states
 * what it means and `--strict` does not fail on it.
 */

import { bodyApiWriteCalls } from './validate-action-body-capabilities.js';
import { hasHeadlessInvocationPath } from './validate-ai-tool-records.js';
import { recordsOf } from './object-graph.js';
import { subjectCollection } from './subject-reads.js';

export const ACTION_DELETE_UNCONFIRMED = 'action-delete-unconfirmed';

export interface ActionDeleteConfirmationFinding {
  /** `info` when the author declared `requiresConfirmation: false`, else `warning`. */
  severity: 'warning' | 'info';
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `action "delete_line" on object "invoice"`. */
  where: string;
  /** Config path of the action's AI block, or of the tool record that binds it. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** The write leaves that remove records, a subset of the recogniser's `SANDBOX_API_WRITE_METHODS`. */
const DELETE_LEAVES: ReadonlySet<string> = new Set(['delete', 'deleteMany']);

/** Whether `tool` binds the action named `name` on `objectName` (`binding.type: 'action'`). */
function bindsAction(tool: AnyRec, name: string | undefined, objectName: string | undefined): boolean {
  if (name === undefined) return false;
  const binding = isRec(tool.binding) ? tool.binding : undefined;
  if (!binding || binding.type !== 'action' || strName(binding.name) !== name) return false;
  const boundObject = strName(binding.objectName);
  if (boundObject === undefined) return objectName === undefined || objectName === 'global' || objectName === '*';
  return (objectName ?? 'global') === boundObject;
}

/** What in the action's own declaration deletes, as the predicate of "the action …"; `undefined` when nothing does. */
function deletesBy(action: AnyRec): string | undefined {
  const type = strName(action.type) ?? 'script';
  const body = action.body;
  if (type === 'script' && isRec(body) && body.language === 'js' && typeof body.source === 'string') {
    const leaves = bodyApiWriteCalls(body.source).filter((leaf) => DELETE_LEAVES.has(leaf));
    if (leaves.length > 0) {
      return `its body calls ${leaves.map((leaf) => `\`ctx.api.object(…).${leaf}(…)\``).join(' and ')}`;
    }
  }
  if (type === 'api' && action.method === 'DELETE') return "it sends a request with `method: 'DELETE'`";
  if (action.mode === 'delete') return "it declares `mode: 'delete'`";
  return undefined;
}

/**
 * Flag each action that deletes and is open to AI without
 * `ai.requiresConfirmation: true`. Open to AI by `ai.exposed: true` or by a
 * tool record of the stack that binds the action and does not declare
 * `requiresConfirmation: true`. Pure `(stack) => Finding[]`; reads the actions
 * and the tool records' action bindings, so the runtime `action` and `object`
 * doors run it as the CLI does. Returns findings (empty = clean).
 */
export function validateActionDeleteConfirmation(stack: AnyRec): ActionDeleteConfirmationFinding[] {
  const findings: ActionDeleteConfirmationFinding[] = [];
  if (!isRec(stack)) return findings;

  const tools = recordsOf(stack.tools).map((tool, i) => ({
    tool,
    name: strName(tool.name) ?? `#${i}`,
    path: `tools[${i}]`,
  }));

  // `defineStack` merges a bound top-level action onto its object AND keeps it
  // top-level, so one declaration can be met twice; the authored one is first.
  const reported = new Set<string>();
  const check = (action: AnyRec, path: string, index: number, owner?: string): void => {
    const ai = isRec(action.ai) ? action.ai : undefined;
    if (ai?.requiresConfirmation === true) return;
    const exposed = ai?.exposed === true;

    const declaredName = strName(action.name);
    const name = declaredName ?? `#${index}`;
    const objectName = owner ?? strName(action.objectName);
    const boundBy = tools.filter(({ tool }) => tool.requiresConfirmation !== true && bindsAction(tool, declaredName, objectName));
    if (!exposed && boundBy.length === 0) return;
    if (!hasHeadlessInvocationPath(action)) return;
    const how = deletesBy(action);
    if (!how) return;

    const key = `${objectName ?? ''}:${name}`;
    if (reported.has(key)) return;
    reported.add(key);

    const declaredSafe = ai?.requiresConfirmation === false;
    const where = `action "${name}"${objectName ? ` on object "${objectName}"` : ''}`;
    const hint = declaredSafe
      ? 'If a person should confirm it, write `requiresConfirmation: true` in the action\'s `ai` block; ' +
        'if it is safe without one, nothing needs to change.'
      : 'Add `requiresConfirmation: true` to the action\'s `ai` block; `confirmText` asks in the console only.';

    if (!exposed) {
      const tool = boundBy[0]!;
      const recordWord = boundBy.length === 1 ? 'tool record' : 'tool records';
      const against = boundBy.length === 1 ? `tool record "${tool.name}"` : `${recordWord} ${boundBy.map((t) => `"${t.name}"`).join(', ')}`;
      const recordRef = boundBy.length === 1 ? 'the tool record' : 'the tool records';
      const recordVerb = boundBy.length === 1 ? 'declares' : 'declare';
      findings.push({
        severity: declaredSafe ? 'info' : 'warning',
        rule: ACTION_DELETE_UNCONFIRMED,
        where,
        path: tool.path,
        message:
          `Action "${name}" is open to AI through ${against} and deletes (${how}), and ` +
          (declaredSafe
            ? 'declares `ai.requiresConfirmation: false`'
            : `neither the action nor ${recordRef} ${recordVerb} \`requiresConfirmation: true\``) +
          ': the tool-record door runs it for an agent without holding the call for a person to confirm.',
        hint: declaredSafe
          ? 'If a person should confirm it, write `requiresConfirmation: true` on the tool record or in the action\'s `ai` block; ' +
            'if it is safe without one, nothing needs to change.'
          : 'Add `requiresConfirmation: true` to the tool record or to the action\'s `ai` block; ' +
            '`confirmText` asks in the console only.',
      });
      return;
    }

    const alsoBound = boundBy.length > 0
      ? ` (also bound by ${boundBy.length === 1 ? 'tool record' : 'tool records'} ${boundBy.map((t) => `"${t.name}"`).join(', ')})`
      : '';
    findings.push({
      severity: declaredSafe ? 'info' : 'warning',
      rule: ACTION_DELETE_UNCONFIRMED,
      where,
      path: `${path}.ai${declaredSafe ? '.requiresConfirmation' : ''}`,
      message:
        `Action "${name}" is open to AI${alsoBound} and deletes (${how}), and ` +
        (declaredSafe
          ? 'declares `ai.requiresConfirmation: false`'
          : 'does not declare `ai.requiresConfirmation: true`') +
        ': `run_action` runs it for an agent without holding the call for a person to confirm.',
      hint,
    });
  };

  recordsOf(subjectCollection(stack, 'actions')).forEach((action, i) => check(action, `actions[${i}]`, i));
  recordsOf(subjectCollection(stack, 'objects')).forEach((obj, oi) => {
    const owner = strName(obj.name);
    recordsOf(obj.actions).forEach((action, i) => check(action, `objects[${oi}].actions[${i}]`, i, owner));
  });
  return findings;
}
