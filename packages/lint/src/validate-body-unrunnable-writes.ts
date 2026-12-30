// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An L2 action or hook body that calls a write method no script can run on a
 * `ctx.api.object(…)` handle: `upsert`, `updateMany`, `deleteMany` or
 * `deleteById` (`body-unrunnable-write`).
 *
 * The sandbox installs the first three names, but a body's handle forwards by
 * name to the engine's `ObjectRepository` (`packages/objectql/src/engine.ts`),
 * which has none of them, so the runner refuses the call. `deleteById` is a
 * method of that repository the sandbox does not install, so in a body the call
 * is `TypeError: not a function`. Until this rule every authoring door accepted
 * such a body, the draft door's `publishable: true` included. The third sibling
 * of `body-update-fields-as-options` and `body-delete-options-invalid`: those
 * judge the arguments of a method that runs, this one the method.
 *
 * ## Severity: a call is reported when it can never run
 *
 * `error`, because the name alone decides it: whatever the arguments, a
 * reported call throws and writes nothing. A body is reported once for each of
 * the four names it calls.
 *
 * An inline hook `handler` is judged as the body the CLI lowers it to, so one
 * that calls `deleteById` is reported although the call deletes where the
 * handler runs in process, as under `os serve` on a config that was not built.
 *
 * ## What is not judged
 *
 * A call the reading below does not find, `upsert?.(…)` and `tx.object(…)` on
 * the parameter of a `ctx.api.transaction` callback included: a missed finding,
 * which the runner still refuses. `deleteById?.(…)` runs, and does nothing. An
 * inline `handler` the build cannot lower to a body has no body to judge and
 * runs in process, where `deleteById` exists.
 *
 * ## How the source is read
 *
 * By `validate-action-body-capabilities.ts`, asked through
 * {@link bodyApiWriteCalls} for these names: `ctx.api` itself, a local bound
 * once to it, a handle bound once to `.object(…)`, with comments, strings,
 * template literals and regular expressions blanked. So this rule, its two siblings and the capability
 * rule cannot disagree about a receiver, and its accepted remainders are this
 * rule's too. Read, never parsed or run: this rule gates the runtime `action`,
 * `object` and `hook` doors, where the source parsers may never load.
 *
 * Every reported name, and each form a hint gives instead, is run through the
 * real sandbox and engine in `packages/runtime/src/sandbox/
 * body-unrunnable-writes.integration.test.ts`, and judged by this rule in the
 * same case.
 */

import { bodyApiWriteCalls } from './validate-action-body-capabilities.js';
import { actionAndHookBodies, type BodySite } from './validate-body-update-options.js';

export const BODY_UNRUNNABLE_WRITE = 'body-unrunnable-write';

export interface BodyUnrunnableWriteFinding {
  severity: 'error';
  rule: string;
  /** Human-readable location, e.g. `action "sync_account" › body`. */
  where: string;
  /** Config path, e.g. `actions[0].body.source`. */
  path: string;
  message: string;
  hint: string;
}

/** The write methods no body can run, each with the call that does its work. */
const FORMS: ReadonlyMap<string, string> = new Map([
  [
    'upsert',
    'Read the record with findOne({ where: { … } }) (this needs the api.read capability), then call update({ id, … }) when ' +
      'there is one or insert({ … }) when there is none. Declare the field you match on `unique: true`, so that two runs ' +
      'at once cannot insert it twice.',
  ],
  ['updateMany', 'Write update({ … }, { where, multi: true }). It updates every record the filter matches.'],
  ['deleteMany', 'Write delete({ where, multi: true }). It deletes every record the filter matches.'],
  ['deleteById', 'Write delete({ where: { id } }).'],
]);

/** The names {@link FORMS} answers for. */
export const UNRUNNABLE_WRITE_METHODS: readonly string[] = [...FORMS.keys()];

function findingsFor({ source, kind, name, path }: BodySite): BodyUnrunnableWriteFinding[] {
  return bodyApiWriteCalls(source, UNRUNNABLE_WRITE_METHODS).map((method) => ({
    severity: 'error',
    rule: BODY_UNRUNNABLE_WRITE,
    where: `${kind} "${name}" › body`,
    path,
    message:
      `body calls ctx.api.object(…).${method}(…), but a script cannot run ${method}, so the call throws every time the ` +
      `${kind} reaches it, and does nothing.`,
    hint: FORMS.get(method) ?? '',
  }));
}

/** Every L2 action body and every L2 hook body with a `ctx.api` write no script can run (see the header). */
export function validateBodyUnrunnableWrites(stack: Record<string, unknown>): BodyUnrunnableWriteFinding[] {
  return actionAndHookBodies(stack).flatMap(findingsFor);
}
