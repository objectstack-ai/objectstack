// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What `ctx` holds inside a hook, action or job body: the members every body
 * gets ({@link BodyContext}) and the hook's own ({@link HookBodyContext}).
 *
 * These describe the sandbox, not the in-process handler. The test
 * `packages/runtime/src/sandbox/body-context-types.test.ts` runs one body of
 * each kind through the real runner and compares the members both ways.
 *
 * Type-only: nothing in this module exists at run time.
 */

import type { AppLinkName, AppRecord, AppRecordWrite, BodyApi } from './app-objects';
import type { BodyActivityAppendInput, BodyMailSendInput } from './hook-body-doors.zod';
import type { HookContext, HookDispatch, HookEventType, HookNoticeSetter, HookTextReader } from './hook.zod';

/** `ctx.log`: one line in the server log, with structured data beside it. */
export interface BodyLog {
  debug(message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

/** The members every body gets, whatever starts it. */
export interface BodyContext {
  /** Data access, bounded by the capabilities the body declares. */
  api: BodyApi;
  log: BodyLog;
  crypto: { randomUUID(): string };
  /** The IANA time zone the organization works in, for example `Asia/Singapore`. */
  timezone: string;
  /** Add one entry to a record's activity timeline. Needs the `activity.append` capability. */
  activity: { append(input: BodyActivityAppendInput): Promise<{ id: string }> };
}

/** The members an action or a job body has beyond {@link BodyContext}. A hook body cannot send mail. */
export interface BodyMailContext {
  /** Hand one message to the mail service. Needs the `email.send` capability. */
  email: { send(input: BodyMailSendInput): Promise<{ id: string; status: string }> };
}

/** The events a hook context covers when none is named: every write. */
export type HookWriteEventType = Exclude<HookEventType, 'beforeFind' | 'afterFind'>;

/** The declared parse input of a hook's in-process context: `HookContext` with no parameter. */
type InProcess = HookContext;

type HookBodyResult<O extends string, E> = [E] extends ['afterInsert' | 'afterUpdate']
  ? AppRecord<O>
  : [E] extends ['afterFind']
    ? AppRecord<O>[]
    : [E] extends ['afterDelete']
      ? boolean | number
      : AppRecord<O> | null | undefined;

/**
 * `ctx` of a hook body on object `O`, for the events `E`. Written as
 * `HookContext` with an object name.
 */
export interface HookBodyContext<O extends string, E extends HookEventType = HookWriteEventType>
  extends BodyContext,
    Pick<InProcess, 'user' | 'session' | 'provenance' | 'referentialFieldClear' | 'referentialCascadeDelete'> {
  /** The object the event fired on. */
  object: O;
  event: E;
  /**
   * The record being written, as the engine is about to store it. Assign to a
   * field to change it. A computed field may be read here and not assigned.
   * It has no `id`: on an update the record's id is `previous.id`. `options` is what the caller asked for: `multi`, and the `where` of a
   * predicate write.
   */
  input: Omit<AppRecordWrite<O>, 'id'> &
    Readonly<Partial<Omit<AppRecord<O>, keyof AppRecordWrite<O>>>> & {
      readonly options?: { readonly multi?: unknown; readonly where?: unknown };
    };
  /**
   * The record as it was before the write; `null` on insert. A hook on
   * the update and delete events alone always has it.
   */
  previous: [E] extends ['beforeUpdate' | 'afterUpdate' | 'beforeDelete' | 'afterDelete'] ? AppRecord<O> : AppRecord<O> | null | undefined;
  /**
   * What the operation answers, on the after events: the stored row; the rows,
   * for `afterFind`. On a delete it is the delete's own answer and not a row:
   * read {@link previous} there. Always set for a hook on the after events of
   * insert and update alone.
   */
  result: HookBodyResult<O, E>;
  /** Which row of a predicate write this run is for. */
  dispatch?: Readonly<Pick<HookDispatch, 'mode' | 'index'>>;
  /** This record's title, or the title of the record reference field `field` points at; `null` when there is none. */
  title(field?: AppLinkName<O>): Promise<string | null>;
  /** One of the hook's declared `texts`, in the organization's language. */
  text: HookTextReader;
  /** Tell the person who saves what the save did. Insert and update events only. */
  notice?: HookNoticeSetter;
}
