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
import type { BatchHookAbsentMember } from './hook-refusal-codes';
import type { BodyActivityAppendInput, BodyMailSendInput, BodyNotificationSendInput, BodyNotificationSendResult, BodyWorkingDays, BodyWorkingDaysInput } from './hook-body-doors.zod';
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
  /**
   * The organization's default currency, an ISO 4217 code such as `EUR`. `undefined` when nobody set one,
   * and for a short time after the settings could not be read; a body cannot tell the two apart.
   */
  currency?: string;
  /** Add one entry to a record's activity timeline. Needs the `activity.append` capability. */
  activity: { append(input: BodyActivityAppendInput): Promise<{ id: string }> };
  /** Read the working days of a span on the organization's working calendar. Needs the `calendar.read` capability. */
  workCalendar: { workingDays(input: BodyWorkingDaysInput): Promise<BodyWorkingDays> };
  /** Send one notification to the in-app inbox of people of the organization, for example to `position:NAME`. Needs the `notification.send` capability. */
  notification: { send(input: BodyNotificationSendInput): Promise<BodyNotificationSendResult> };
  /**
   * Read the settings this package declares in `manifest.settings`, as the organization set them: one value for
   * each declared key. Name the keys as the type argument, `read<{ auto_close: boolean }>()`, to have each value
   * typed; nothing checks those names against the declaration. Needs the `settings.read` capability.
   */
  settings: { read<T extends Record<string, boolean | number> = Record<string, boolean | number>>(): Promise<T> };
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

/** What each event of `E` finds in `ctx.result`; a `before` event finds nothing. */
type HookBodyResult<O extends string, E> = E extends 'afterInsert' | 'afterUpdate' | 'afterRestore'
  ? AppRecord<O>
  : E extends 'afterFind'
    ? AppRecord<O>[] | AppRecord<O> | null
    : E extends 'afterDelete'
      ? boolean | number | undefined
      : undefined;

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
   * It has no `id`: on an update the record's id is `previous.id`, on
   * `afterRestore` it is `result.id`, and a `beforeRestore` body cannot read it.
   * `options` is what the caller asked for: `multi`, and the `where` of a
   * predicate write.
   * On `beforeRestore` the record comes back as it was deleted: read it and
   * refuse, do not assign. A changed field refuses the restore.
   */
  input: Omit<AppRecordWrite<O>, 'id'> &
    Readonly<Partial<Omit<AppRecord<O>, keyof AppRecordWrite<O>>>> & {
      readonly options?: { readonly multi?: unknown; readonly where?: unknown };
    };
  /**
   * The record as it was before the write; `null` on insert and on restore. A hook on
   * the update and delete events alone always has it.
   */
  previous: [E] extends ['beforeUpdate' | 'afterUpdate' | 'beforeDelete' | 'afterDelete'] ? AppRecord<O> : AppRecord<O> | null | undefined;
  /**
   * What the operation answers, by the event the hook names: the stored row
   * after an insert, an update or a restore; after a find the rows, or the one row or
   * `null` of a `findOne`; after a delete the delete's own answer, and nothing
   * for a row of a predicate delete. Read {@link previous} for the deleted row.
   * With no event named it can be any answer of a write.
   */
  result: HookBodyResult<O, E>;
  /** Which row of a predicate write this run is for. */
  dispatch?: Readonly<Pick<HookDispatch, 'mode' | 'index'>>;
  /** This record's title, or the title of the record reference field `field` points at; `null` when there is none. */
  title(field?: AppLinkName<O>): Promise<string | null>;
  /** One of the hook's declared `texts`, in the organization's language, or the caller's for one with `locale: 'caller'`. */
  text: HookTextReader;
  /** Tell the person who saves what the save did. Insert and update events only; absent on a restore. */
  notice?: HookNoticeSetter;
}

/** The events a hook with `batch: true` runs on. */
export type BatchHookEventType = 'beforeInsert' | 'afterInsert';

/** One record of a {@link BatchHookContext}. */
export interface BatchHookRecord<O extends string, E extends BatchHookEventType = BatchHookEventType> {
  /** Its place in the insert, from 0. A record the hook's `condition` rejected leaves a gap. */
  readonly index: number;
  /** The record being written, as `ctx.input` of a hook without `batch`. Read-only on `afterInsert`. */
  readonly input: [E] extends ['afterInsert'] ? Readonly<HookBodyContext<O, E>['input']> : HookBodyContext<O, E>['input'];
  /** The stored record, read-only. On `afterInsert` only. */
  readonly result: E extends 'afterInsert' ? Readonly<AppRecord<O>> : undefined;
  /** This record's title, or the title of the record reference field `field` points at; `null` when there is none. */
  title(field?: AppLinkName<O>): Promise<string | null>;
  /** Tell the person who saves what the save did with this record. */
  notice: HookNoticeSetter;
}

/**
 * `ctx` of a hook with `batch: true` on object `O`: every record of one insert
 * at once, in order. What is about one record (`input`, `result`, `title`,
 * `notice`) is on the record, not on `ctx`.
 *
 * ```ts
 * import type { BatchHookContext } from '@objectstack/spec/data';
 *
 * export async function priceLines(ctx: BatchHookContext<'quote_line', 'beforeInsert'>) {
 *   const ids = [...new Set(ctx.records.map((record) => record.input.product))];
 *   const products = await ctx.api.object('product').find({ where: { id: { $in: ids } } });
 *   for (const record of ctx.records) {
 *     record.input.unit_price ??= products.find((product) => product.id === record.input.product)?.list_price;
 *   }
 * }
 * ```
 */
export interface BatchHookContext<O extends string, E extends BatchHookEventType = BatchHookEventType>
  extends Omit<HookBodyContext<O, E>, BatchHookAbsentMember | 'referentialFieldClear' | 'referentialCascadeDelete'> {
  readonly records: ReadonlyArray<BatchHookRecord<O, E>>;
}
