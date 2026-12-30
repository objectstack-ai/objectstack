// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An L2 action or hook body that calls a write no script can run
 * (`body-unrunnable-write`): `upsert`, `updateMany`, `deleteMany` or
 * `deleteById` on a `ctx.api.object(…)` handle, or any write on `ctx.api`
 * itself, the `.object(…)` step left out.
 *
 * The sandbox installs the first three names, but a body's handle forwards by
 * name to the engine's `ObjectRepository` (`packages/objectql/src/engine.ts`),
 * which has none of them, so the runner refuses the call. `deleteById` is a
 * method of that repository the sandbox does not install, so in a body the call
 * is `TypeError: not a function`. So is every write on `ctx.api` itself: the
 * sandbox puts `object` and `transaction` there, and in process it also has
 * `sudo` and `withRunAs`, but a write in neither. (An
 * `insert` there is reported by `body-unrunnable-read`, with the reads: one
 * finding for one mistake.) Until this rule every authoring door accepted
 * such a body, the draft door's `publishable: true` included. The third sibling
 * of `body-update-fields-as-options` and `body-delete-options-invalid`: those
 * judge the arguments of a method that runs, this one the method.
 *
 * ## Severity: a call is reported when it can never run
 *
 * `error`, because the name alone decides it: whatever the arguments, a
 * reported call throws and writes nothing. A body is reported once for each
 * name it calls on each of the two.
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
 * A write on `ctx.api` itself is not judged where its sibling would not judge a
 * read there: in a body that may put a method of its own on `ctx.api`, or that
 * also binds the name as a parameter or a function
 * ({@link callsInAnUntouchedContext}). `ctx.api.sudo()` and `withRunAs` are no
 * `ctx.api`, so nothing is read through them.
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

import { SANDBOX_API_WRITE_METHODS, bodyApiWriteCalls } from './validate-action-body-capabilities.js';
import { UNRUNNABLE_API_CALLS, callsInAnUntouchedContext, notOnApi } from './validate-body-unrunnable-reads.js';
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

/** What each write a handle has takes, for a hint that puts it on one. */
const ON_A_HANDLE: ReadonlyMap<string, string> = new Map([
  ['update', 'update({ id, … }) for one record, or update({ … }, { where, multi: true }) for every record a filter matches'],
  ['updateById', 'updateById(id, { … })'],
  ['updateEach', 'updateEach([{ where: { id }, data: { … } }])'],
  ['delete', 'delete({ where: { id } }) for one record, or delete({ where, multi: true }) for every record a filter matches'],
]);

/** Every write a script calls on `ctx.api` itself but `insert`, which `body-unrunnable-read` reports. */
export const UNRUNNABLE_API_WRITES: readonly string[] = [...new Set([...SANDBOX_API_WRITE_METHODS, ...UNRUNNABLE_WRITE_METHODS])].filter(
  (method) => !UNRUNNABLE_API_CALLS.includes(method),
);

/** What to write for `ctx.api.METHOD(…)`. A method no handle has either needs its other form as well. */
function apiHint(method: string): string {
  const own = ON_A_HANDLE.get(method);
  return own
    ? `Write ctx.api.object('NAME').${own}, with the object's name in place of NAME.`
    : `Every write is a method of ctx.api.object('NAME'), with the object's name in place of NAME. ${FORMS.get(method) ?? ''}`;
}

function findingsFor({ source, kind, name, path }: BodySite): BodyUnrunnableWriteFinding[] {
  const onApi = callsInAnUntouchedContext(source, UNRUNNABLE_WRITE_METHODS, UNRUNNABLE_API_WRITES).onApi.map(({ leaf }) => leaf);
  const refused = [
    ...[...new Set(onApi)].map((method) => ({ ...notOnApi(method), hint: apiHint(method) })),
    ...bodyApiWriteCalls(source, UNRUNNABLE_WRITE_METHODS).map((method) => ({
      call: `ctx.api.object(…).${method}(…)`,
      why: `a script cannot run ${method}`,
      hint: FORMS.get(method) ?? '',
    })),
  ];
  return refused.map(({ call, why, hint }) => ({
    severity: 'error',
    rule: BODY_UNRUNNABLE_WRITE,
    where: `${kind} "${name}" › body`,
    path,
    message: `body calls ${call}, but ${why}, so the call throws every time the ${kind} reaches it, and does nothing.`,
    hint,
  }));
}

/** Every L2 action body and every L2 hook body with a `ctx.api` write no script can run (see the header). */
export function validateBodyUnrunnableWrites(stack: Record<string, unknown>): BodyUnrunnableWriteFinding[] {
  return actionAndHookBodies(stack).flatMap(findingsFor);
}
