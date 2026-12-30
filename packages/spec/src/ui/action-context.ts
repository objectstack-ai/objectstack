// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx` of an action body: {@link ActionContext}.
 *
 * This describes the sandbox body. A `handler` that runs in process gets
 * `ActionHandlerContext` (`./action-params.zod`), which has other members.
 *
 * Type-only: nothing in this module exists at run time.
 */

import type { ActionSession } from './action-params.zod';
import type { AppRecord, BodyObjectName } from '../data/app-objects';
import type { BodyContext, BodyMailContext } from '../data/body-context';
import type { HookTextReader } from '../data/hook.zod';
import type { EvalUser } from '../identity/eval-user.zod';

/** The person who runs an action. */
export interface ActionUser extends EvalUser {
  /** The user's id (`sys_user.id`). */
  id: string;
  /** The same as `id`. */
  userId: string;
  /** The display name, or the id when there is none. */
  name: string;
  /** The same as `name`. */
  displayName: string;
  /** The names of the positions the user holds. */
  positions: string[];
  /** The names of the permission sets the user holds. */
  permissions: string[];
  /** The capabilities the user holds. */
  systemPermissions: string[];
}

/** The members every action body gets, with or without a record. */
export interface ActionBodyContext<P> extends BodyContext, BodyMailContext {
  /** The action's validated parameters. */
  input: P;
  /** The object the action was called on. */
  object: string;
  /**
   * Who runs the action. The REST and MCP doors always set it; an action
   * another one starts in process (`object(name).execute()`) has no user.
   */
  user: ActionUser;
  /** The caller's ids, as the session carries them. */
  session: ActionSession;
  /** One of the action's declared `texts`, in the organization's language, or the caller's for one with `locale: 'caller'`. */
  text: HookTextReader;
}

/** The members an action body has when it runs on one record. */
export interface ActionRecordContext<O extends string> {
  /** The id of the record the action runs on. */
  recordId: string;
  /**
   * The record as it was when the action started, read as the caller. A change
   * to it is not saved: write through `ctx.api`. It holds only `id` when
   * {@link recordLoadDenied} is set.
   */
  record: AppRecord<O>;
  /** `true` when the caller may not read the record; absent otherwise. */
  recordLoadDenied?: true;
}

/**
 * `ctx` of an action body.
 *
 * `O` is the object whose record the action runs on: `ctx.record` is that row
 * and `ctx.recordId` its id. Leave it out for an action that runs on no record.
 * `P` is the type of `ctx.input`, the action's parameters.
 *
 * ```ts
 * import type { ActionContext } from '@objectstack/spec/ui';
 *
 * export async function closeLead(ctx: ActionContext<'crm_lead', { reason: string }>) {
 *   await ctx.api.object('crm_lead').updateById(ctx.recordId, { status: 'closed', reason: ctx.input.reason });
 * }
 * ```
 */
export type ActionContext<
  O extends BodyObjectName | undefined = undefined,
  P = Record<string, unknown>,
> = ActionBodyContext<P> & ([O] extends [string] ? ActionRecordContext<O> : unknown);
