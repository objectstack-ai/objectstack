// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47162] Application code stores no value of its own in a roll-up of a
 * stored record. Ruled by the maintainer on 2026-12-30, 「应用代码都不能改」
 * (ruling record 8225076449).
 *
 * A roll-up (`summary`) is the engine's sum over the child records. A person's
 * update never stores one: the static read-only strip takes it. That strip does
 * not run on a system context, and an app's hook, flow, action and job write
 * with one. This is the same strip for them, for this one field type.
 *
 * ## Who is application code
 *
 * A system context that carries a flow run (`flowRunId`) or the mark of
 * app-authored code (`app-automation-elevation.ts`, `@objectstack/core`): a
 * hook with `runAs: 'system'`, one that inherits the system context of the
 * write it runs for, `ctx.api.sudo()`, an action body or handler, a job. The
 * same reading as `elevationSource` in plugin-security.
 *
 * ## What stays
 *
 * - The engine's recompute. It runs under a spread of the context of the write
 *   that caused it, so it can carry a run or a mark; it is told by the option it
 *   is written with ({@link SUMMARY_RECOMPUTE_WRITE}). A repository takes
 *   application code's options by name (`engine-object-repository.ts`).
 * - The two backfills (`summary-backfill.ts`, `summary-enable-refresh.ts`) and
 *   platform code: they write with a system context of their own, with neither.
 *   In-process code that is handed the engine itself, or that passes a context
 *   object it wrote itself (`{ isSystem: true }`), counts as platform code.
 * - A historical import that platform code runs, for the same reason. What a hook
 *   writes under it carries the hook's mark, so `preserveAudit` is not read here:
 *   the hook inherits it.
 * - A create. The value a `beforeInsert` hook or a system create sends is stored.
 */

import { appAutomationElevationOf, type AppAutomationElevation } from '@objectstack/core';
import { SUMMARY_RECOMPUTE_WRITE } from './engine-summaries-and-expansion.js';

/** How the log line names each kind of application code. */
const WRITER: Readonly<Record<AppAutomationElevation | 'flow', string>> = {
  flow: 'a flow',
  hook: 'a hook',
  action: 'an action',
  job: 'a job',
};

/** What an update by application code loses: the payload without its roll-ups, and who sent them. */
export interface AppCodeRollUps {
  readonly writer: AppAutomationElevation | 'flow';
  readonly fields: readonly string[];
  readonly payload: Record<string, unknown>;
}

/**
 * The roll-ups `payload` carries, where application code sent it with a system
 * context; `undefined` where there is nothing to take. Reads nothing stored.
 */
export function takeAppCodeRollUps(
  rollUps: readonly string[],
  payload: unknown,
  context: { isSystem?: unknown; flowRunId?: unknown } | null | undefined,
  options: unknown,
): AppCodeRollUps | undefined {
  if (rollUps.length === 0 || !context?.isSystem || !payload || typeof payload !== 'object') return undefined;
  const writer = context.flowRunId ? 'flow' : appAutomationElevationOf(context);
  if (!writer) return undefined;
  if ((options as Record<symbol, unknown> | null | undefined)?.[SUMMARY_RECOMPUTE_WRITE] === true) return undefined;
  const fields = rollUps.filter((name) => Object.prototype.hasOwnProperty.call(payload, name));
  if (fields.length === 0) return undefined;
  const kept = { ...(payload as Record<string, unknown>) };
  for (const name of fields) delete kept[name];
  return { writer, fields, payload: kept };
}

/** The log line for one roll-up taken from application code. `strict`: the write asked to be refused instead. */
export function appCodeRollUpWarning(field: string, object: string, writer: AppCodeRollUps['writer'], strict: boolean): string {
  return (
    `Field '${field}' on '${object}' is a roll-up the engine computes from the child records, and application code ` +
    `does not write one on an update: the value ${WRITER[writer]} sent was DROPPED and the update is ` +
    (strict
      ? `being REFUSED ENTIRELY, because this write passed options.strictReadonlyWrites: NOTHING is written, and the ` +
        `call throws ERR_READONLY_FIELD_REJECTED.`
      : `being COMMITTED WITHOUT IT. The call returns success while this column keeps its stored total.`) +
    ` No system context changes that, runAs: 'system' and sudo() included. For another number, declare a field of its ` +
    `own with an 'expression' that reads the roll-up.`
  );
}

/** What the refusal of a strict update adds where it names a roll-up: the way to another number. */
export function rollUpRefusalSentence(fields: readonly string[]): string {
  return (
    ` ${fields.map((name) => `'${name}'`).join(', ')}: a roll-up the engine computes from the child records. ` +
    `Application code (a hook, a flow, an action, a job) does not write one on an update, with a system context or ` +
    `without; for another number, declare a field of its own with an 'expression' that reads the roll-up.`
  );
}
