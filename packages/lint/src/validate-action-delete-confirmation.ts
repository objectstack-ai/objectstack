// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An action that deletes, or that its author marks `variant: 'danger'`, open to
 * AI without `ai.requiresConfirmation: true` (`action-delete-unconfirmed`).
 *
 * The confirmation gate every action door asks reads that one key, and only
 * its literal `true` (`actionConfirmationRefusal`, `@objectstack/runtime`).
 * `confirmText` is console dialog copy and gates no AI call. `mode: 'delete'`
 * and `variant: 'danger'` make `list_actions` report
 * `requiresConfirmation: true`, which is advice to the client: `run_action` runs
 * the call all the same. So an author who wrote a delete or a red cancel button
 * with a confirm dialog, and opened it to agents, has a step no person is asked
 * about.
 *
 * ## What counts as open to AI
 *
 * The platform's own reading, both halves: the opt-in is the literal
 * `ai.exposed: true` (default `false`; `actionIsAiExposed`), and the action
 * must have something for the server to run
 * ({@link hasHeadlessInvocationPath}). A `url`, `modal` or `form` action, and
 * an `api` action on another origin, is never run for an agent.
 *
 * A tool record opens the action it binds too (ADR-0109 amendment A1): the
 * tool-record door runs that target with no `ai.exposed` of its own, and holds
 * the call for a person only when the action declares
 * `ai.requiresConfirmation: true` or the record its own
 * `requiresConfirmation: true`. So a record that binds such an action where
 * neither is declared is reported, at the record, unless the action declares
 * `ai.exposed` itself: then the action's own finding stands, and its fix covers
 * the record. Not reported, because the door runs none of them unconfirmed:
 *
 *   - a record in an app's pair on an action its base app does not expose (every
 *     call is confirmed, A9 G-b), a record on another package's action, and a
 *     platform package's record (both open nothing, A1 and G-g). A record is
 *     judged against its own package's actions alone, so the union pass of an
 *     artifact leaves a carried package's record to that package's pass
 *     ({@link recordsHeldByCarriedPackages});
 *   - a record on an action of a `sys_*` object, which runs for an agent on its
 *     own `ai.exposed` only, whoever's record binds it (A10).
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
 * ## What counts as dangerous
 *
 * `variant: 'danger'`, the author's own mark, and the second signal
 * `actionLooksDestructive` (`@objectstack/runtime`) reads beside
 * `mode: 'delete'`. It is how a cancel, a void or a close by status change comes
 * under the rule. An action that also deletes is one finding, worded as a delete.
 * `confirmText` alone is dialog copy, not a signal.
 *
 * Not read, so a missed finding and never a false one, unless the action carries
 * `variant: 'danger'`: a `flow` action whose flow deletes (the delete is the
 * flow's, not the action's), a delete behind a `POST` endpoint or a named handler
 * with no `mode: 'delete'`, and an action that cancels, voids or closes a record
 * by changing a field. Whether a status change can be taken back is the app's to
 * know: without the author's mark it is not a fact of the metadata, and an
 * action's name is never read as one.
 *
 * ## Severity
 *
 * Never an error: an unconfirmed call works, and may be meant. `warning`
 * when the key is absent. `info` when the author wrote
 * `requiresConfirmation: false`: `ActionAiSchema` defines that as the
 * assertion that the action is safe without a person, so the finding states
 * what it means and `--strict` does not fail on it.
 */

import { bodyApiWriteCalls } from './validate-action-body-capabilities.js';
import {
  actionsNamed,
  hasHeadlessInvocationPath,
  isPlatformPackageManifest,
  recordsHeldByCarriedPackages,
  targetsOf,
} from './validate-ai-tool-records.js';
import { recordsOf } from './object-graph.js';
import { subjectCollection } from './subject-reads.js';

export const ACTION_DELETE_UNCONFIRMED = 'action-delete-unconfirmed';

export interface ActionDeleteConfirmationFinding {
  /** `info` when the author declared `requiresConfirmation: false`, else `warning`. */
  severity: 'warning' | 'info';
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `action "delete_line" on object "invoice"` or `tool "remove_line" · binding`. */
  where: string;
  /** Config path of the action's AI block, e.g. `objects[0].actions[1].ai`, or of the record's binding, `tools[0].binding`. */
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
 * Why a person should be asked before the action runs, as the predicate of "the
 * action …": it deletes, or else its author marks it dangerous. A delete comes
 * first, so an action that is both keeps the wording that says what it does.
 */
function asksForConfirmationBecause(action: AnyRec): string | undefined {
  const how = deletesBy(action);
  if (how) return `deletes (${how})`;
  return action.variant === 'danger' ? "is marked dangerous by its author (`variant: 'danger'`)" : undefined;
}

/**
 * Flag each action that deletes or is marked dangerous, and is open to AI, by its
 * own `ai.exposed` or through a tool record that binds it, where nothing declares
 * a confirmation.
 * Pure `(stack) => Finding[]`. The runtime `action` and `object` doors run it
 * as the CLI does; a write there carries no `tools`, so a binding is judged by
 * the CLI commands alone. Returns findings (empty = clean).
 */
export function validateActionDeleteConfirmation(stack: AnyRec): ActionDeleteConfirmationFinding[] {
  const findings: ActionDeleteConfirmationFinding[] = [];
  if (!isRec(stack)) return findings;

  // `defineStack` merges a bound top-level action onto its object AND keeps it
  // top-level, so one declaration can be met twice; the authored one is first.
  const reported = new Set<string>();
  const check = (action: AnyRec, path: string, index: number, owner?: string): void => {
    const ai = action.ai;
    if (!isRec(ai) || ai.exposed !== true || ai.requiresConfirmation === true) return;
    if (!hasHeadlessInvocationPath(action)) return;
    const because = asksForConfirmationBecause(action);
    if (!because) return;

    const name = strName(action.name) ?? `#${index}`;
    const objectName = owner ?? strName(action.objectName);
    const key = `${objectName ?? ''}:${name}`;
    if (reported.has(key)) return;
    reported.add(key);

    const declaredSafe = ai.requiresConfirmation === false;
    findings.push({
      severity: declaredSafe ? 'info' : 'warning',
      rule: ACTION_DELETE_UNCONFIRMED,
      where: `action "${name}"${objectName ? ` on object "${objectName}"` : ''}`,
      path: `${path}.ai${declaredSafe ? '.requiresConfirmation' : ''}`,
      message:
        `Action "${name}" is open to AI and ${because}, and ` +
        (declaredSafe
          ? 'declares `ai.requiresConfirmation: false`'
          : 'does not declare `ai.requiresConfirmation: true`') +
        ': `run_action` runs it for an agent without holding the call for a person to confirm.',
      hint: declaredSafe
        ? 'If a person should confirm it, write `requiresConfirmation: true` in the action\'s `ai` block; ' +
          'if it is safe without one, nothing needs to change.'
        : 'Add `requiresConfirmation: true` to the action\'s `ai` block; `confirmText` asks in the console only.',
    });
  };

  recordsOf(subjectCollection(stack, 'actions')).forEach((action, i) => check(action, `actions[${i}]`, i));
  recordsOf(subjectCollection(stack, 'objects')).forEach((obj, oi) => {
    const owner = strName(obj.name);
    recordsOf(obj.actions).forEach((action, i) => check(action, `objects[${oi}].actions[${i}]`, i, owner));
  });
  return [...findings, ...boundActions(stack)];
}

/** An action on a system table: no tool record opens one (`systemObjectActionExposureError`, `@objectstack/runtime`). */
const isOnSystemObject = (objectName: string | undefined): boolean => /^sys_/i.test(objectName ?? '');

/**
 * The tool-record half: each record of the stack's own package that binds a
 * deleting or dangerous action nothing confirms. The record is the subject, so
 * `tools` is read as a walked collection and the actions are resolved only once a
 * record needs them: `os lint --item` still judges a lone action by the half above.
 */
function boundActions(stack: AnyRec): ActionDeleteConfirmationFinding[] {
  const findings: ActionDeleteConfirmationFinding[] = [];
  const candidates = recordsOf(subjectCollection(stack, 'tools')).flatMap((tool, index) => {
    const binding = tool.binding;
    if (!isRec(binding) || binding.type !== 'action') return [];
    // The platform's own records stand outside the authored-record rules (A4).
    if (tool.requiresConfirmation === true || tool._provenance === 'platform') return [];
    const name = strName(binding.name);
    return name ? [{ tool, index, name, objectName: strName(binding.objectName) }] : [];
  });
  if (candidates.length === 0 || isPlatformPackageManifest(stack.manifest)) return findings;

  const heldElsewhere = recordsHeldByCarriedPackages(stack);
  const own = targetsOf(stack);
  for (const { tool, index, name, objectName } of candidates) {
    const toolName = strName(tool.name) ?? `#${index}`;
    if (heldElsewhere?.has(toolName)) continue;
    // A bound top-level action is met twice (see `reported` above): the first is the authored one.
    const target = actionsNamed(own, name, objectName)[0];
    if (!target || isOnSystemObject(target.objectName)) continue;
    const { action } = target;
    const ai = isRec(action.ai) ? action.ai : {};
    if (ai.exposed === true || ai.requiresConfirmation === true || !hasHeadlessInvocationPath(action)) continue;
    const because = asksForConfirmationBecause(action);
    if (!because) continue;

    const declaredSafe = ai.requiresConfirmation === false;
    findings.push({
      severity: declaredSafe ? 'info' : 'warning',
      rule: ACTION_DELETE_UNCONFIRMED,
      where: `tool "${toolName}" · binding`,
      path: `tools[${index}].binding`,
      message:
        `Tool record "${toolName}" opens action "${name}"${objectName ? ` on object "${objectName}"` : ''} to AI, ` +
        `and the action ${because}. ` +
        (declaredSafe
          ? 'The action declares `ai.requiresConfirmation: false`, and the record does not declare `requiresConfirmation: true`'
          : 'Neither the record declares `requiresConfirmation: true` nor the action `ai.requiresConfirmation: true`') +
        ': the tool-record door runs the call without holding it for a person to confirm.',
      hint: declaredSafe
        ? 'If a person should confirm it, write `requiresConfirmation: true` on the tool record; ' +
          'if it is safe without one, nothing needs to change.'
        : 'Add `requiresConfirmation: true` to the tool record, or to the action\'s `ai` block, where it covers ' +
          'every route an agent has to the action; `confirmText` asks in the console only.',
    });
  }
  return findings;
}
