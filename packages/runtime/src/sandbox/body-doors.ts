// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The three platform doors through which a sandboxed script body writes: `ctx.email.send`
 * (capability `email.send`) hands a message to the mail service,
 * `ctx.activity.append` (capability `activity.append`) adds one entry to a
 * record's activity timeline, and `ctx.notification.send` (capability
 * `notification.send`) sends a notification to the in-app inbox of people of the
 * caller's organization. (The fourth, `ctx.workCalendar.workingDays`, only
 * reads: `body-work-calendar.ts`.) A body asks for each by its token; the sandbox
 * (`quickjs-runner.ts`) refuses a call whose token the body did not declare,
 * and calls the host seam built here for one that it did.
 *
 * What a body says is parsed against the door's spec schema
 * (`BodyMailSendInputSchema`, `BodyActivityAppendInputSchema`,
 * `BodyNotificationSendInputSchema`, `@objectstack/spec/data`); a key outside it is refused, never dropped. What
 * the platform says is stamped here from the HOST's view of the call, never
 * from the body's copy of `ctx.user` (a JSON copy the body can change):
 *
 *  - the calling user and organization ({@link BodyDoorCaller}), resolved by
 *    the body runner from the engine's context for the hook, the action door's
 *    caller envelope, or a job's declared organization;
 *  - the origin, `<package>/<kind>:<name>` of the body.
 *
 * Every record a body points at (the mail's `related` record, the timeline
 * entry's record and its `source`, a notification's `related` record and the
 * record of an `owner_of:` or `queue_of:` recipient) is read in the CALLER's scope before the
 * door acts, and one the caller cannot read is answered as one that does not
 * exist.
 *
 * Mail: the bounds both mail doors share (`boundCallerMail`,
 * `@objectstack/core`) stamp the sending user and the organization; the
 * sender is the configured address, with a display name naming the calling
 * user beside the organization; at most `BODY_MAIL_RECIPIENT_LIMIT` recipients
 * per message across `to`, `cc` and `bcc` (each slot by the schema, the sum
 * here), each slot and a `replyTo` within what the mail log's columns hold as
 * recorded; no send while the organization's mail log already records
 * {@link appMailHourlyLimit} messages in the last hour; no send at all
 * unless the mail log records it (`requireLogRow`). A message cannot be taken
 * back, so none is sent from a hook body, whose write may still roll back, nor
 * from an action or a job running inside a transaction. The hourly count is read
 * before the send and is not held across it, so callers racing the last free
 * slot can each pass it: the limit bounds a body's volume, not an exact count.
 *
 * Timeline: the entry is written by the activity feed's owner
 * (`appendAppActivity` on the `audit` service, `@objectstack/plugin-audit`),
 * which holds the ledger's own rules (no platform-only type or metadata key,
 * no excluded or append-only object) and writes the row as the platform. The
 * entry is written in the transaction of the write that runs the body, and
 * commits or rolls back with it.
 *
 * Notification: sent through the one notification ingress (`emit` on the
 * `messaging` service), which a flow's `notify` step calls too, so an audience
 * such as `position:NAME` names the same people in both. The door sends to the
 * inbox only; other channels are a later decision. A topic the deployment lists
 * as mandatory is refused. Who a recipient names is that service's answer, in
 * the caller's organization; the body gets counts, never the people. An address
 * or a phone number is no recipient. The notification and its deliveries,
 * queued or written to the inbox at once, are rows written in the transaction
 * of the write that runs the body, and commit or roll back with it.
 */

import {
  BODY_ACTIVITY_METADATA_LIMIT,
  BODY_MAIL_ADDRESS_LIMIT,
  BODY_MAIL_ADDRESS_LIST_LIMIT,
  BODY_MAIL_RECIPIENT_LIMIT,
  BodyActivityAppendInputSchema,
  BodyMailSendInputSchema,
  BodyNotificationSendInputSchema,
  type BodyActivityAppendInput,
  type BodyMailSendInput,
  type BodyNotificationSendInput,
  type BodyNotificationSendResult,
} from '@objectstack/spec/data';
import type { EmailAddress, IEmailService, SendEmailInput } from '@objectstack/spec/contracts';
import { APP_AUTOMATION_ELEVATION, APP_AUTOMATION_OWNER, askedByAWrite, boundCallerMail, mailAddressOf } from '@objectstack/core';

/** Who is calling, as the host resolved it for one body invocation. */
export interface BodyDoorCaller {
  /** The calling user, or `undefined` for a body with none (a scheduled job). */
  userId: string | undefined;
  /** The caller's active organization, or `undefined` when it has none. */
  organizationId: string | undefined;
  /** The execution context a record the body points at is read in: the caller's own. */
  readContext?: Record<string | symbol, unknown>;
  /**
   * Read one record in the caller's own scope, answering the row or nothing.
   * Where the host holds the caller's scope as an api rather than a context
   * (a hook: `body-runner.ts`), it reads through this, and `readContext` is
   * not read.
   */
  readRecord?: (object: string, id: string) => Promise<unknown>;
}

/** What the body runner hands {@link buildBodyDoors} for one invocation. */
export interface BodyDoorOptions {
  ql: any;
  /** Kernel service lookup, read at call time; `undefined` when the runner was built without one. */
  getService?: (name: string) => unknown;
  /** The package the body belongs to — the first part of the origin. */
  packageId: string;
  /** The package whose metadata wrote the body, which a `queue:NAME` recipient is read from (ADR-0150 D3); absent, the environment-wide read. */
  callerPackageId?: string;
  origin: { kind: 'hook' | 'action' | 'job'; name: string };
  caller: BodyDoorCaller;
  /**
   * The transaction the write that runs this body stands in, read at call
   * time: `kind` as `openTransactionKind` (`@objectstack/objectql`) answers it,
   * and, for `'separate'`, the `handle` a write beside it carries to join it.
   * Absent, `{ kind: 'none' }`.
   */
  openTransaction?: () => BodyDoorTransaction;
}

/** Where the write that runs a body stands with respect to a transaction. */
export interface BodyDoorTransaction {
  kind: 'none' | 'joined' | 'separate';
  /** The handle a write beside it carries to join it; given for `'separate'`. */
  handle?: unknown;
}

/** What a door that reads the database needs to know before it asks. */
export interface ReadingDoorPlace {
  /** Where the write that runs this body stands with respect to a transaction, read at call time. */
  openTransaction: () => BodyDoorTransaction;
  /** Does this body run in, or under, a hook that fires on a read of a platform table? */
  underPlatformRead: boolean;
}

/**
 * Refuse a door's read at the two places that could not wait for it, instead
 * of waiting until the body's time ends:
 *
 *  - beside a transaction the read cannot join: it would ask the driver for a
 *    second connection, which a SQLite database does not have while the
 *    transaction holds the one it has. (Inside `ctx.api.transaction` of the
 *    body itself the sandbox refuses the call, `quickjs-runner.ts`.)
 *  - in a hook that fires on a read of a platform table: a hook on `*` also
 *    fires on the door's own read, and would wait for itself.
 */
export function refuseWhereReadCannotBeAwaited(door: string, of: { reads: string; answer: string }, place: ReadingDoorPlace): void {
  if (place.openTransaction().kind === 'separate') {
    throw doorError(
      'RESOURCE_CONFLICT',
      `${door} cannot be called here: this body runs inside a transaction that ${of.reads}'s read cannot join. ` +
        `Read ${of.answer} before the transaction starts.`,
    );
  }
  if (place.underPlatformRead) {
    throw doorError(
      'RESOURCE_CONFLICT',
      `${door} cannot be called from a hook that fires on a read of a platform table: ` +
        `reading ${of.reads} is such a read, so the hook would wait for itself. Name the hook's own objects in \`object\`.`,
    );
  }
}

/** The host seams installed on the body's `ctx`. */
export interface BodyDoors {
  email: { send(input: unknown): Promise<{ id: string; status: string }> };
  activity: { append(input: unknown): Promise<{ id: string }> };
  notification: { send(input: unknown): Promise<BodyNotificationSendResult> };
}

/** Default for {@link appMailHourlyLimit}. */
export const DEFAULT_APP_MAIL_HOURLY_LIMIT = 200;

/**
 * The most messages an organization's mail log may record in one hour before
 * `ctx.email.send` refuses another: `OS_EMAIL_APP_SEND_HOURLY_LIMIT`, else
 * {@link DEFAULT_APP_MAIL_HOURLY_LIMIT}. Counted on the mail log, so every
 * node of a cluster sees the same count.
 */
export function appMailHourlyLimit(env: Record<string, string | undefined> = process.env): number {
  const raw = env.OS_EMAIL_APP_SEND_HOURLY_LIMIT;
  if (raw === undefined || raw.trim() === '') return DEFAULT_APP_MAIL_HOURLY_LIMIT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(
      `OS_EMAIL_APP_SEND_HOURLY_LIMIT must be a whole number of messages, 0 or more; it is '${raw}'.`,
    );
  }
  return n;
}

type DoorCode =
  | 'VALIDATION_ERROR'
  | 'RECORD_NOT_FOUND'
  | 'RATE_LIMIT_EXCEEDED'
  | 'NOT_IMPLEMENTED'
  | 'PERMISSION_DENIED'
  | 'RESOURCE_CONFLICT';
const STATUS: Record<DoorCode, number> = {
  VALIDATION_ERROR: 400,
  PERMISSION_DENIED: 403,
  RECORD_NOT_FOUND: 404,
  RESOURCE_CONFLICT: 409,
  RATE_LIMIT_EXCEEDED: 429,
  NOT_IMPLEMENTED: 501,
};

/** A door's own refusal. */
export function doorError(code: DoorCode, message: string): Error {
  return Object.assign(new Error(message), { code, status: STATUS[code], statusCode: STATUS[code] });
}

/** Parse a body's input, or throw the door's `VALIDATION_ERROR` naming each problem. */
export function parseInput<T>(
  schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } } },
  input: unknown,
  door: string,
): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const lines = parsed.error.issues
    .slice(0, 5)
    .map((i) => `${i.path.length > 0 ? i.path.map(String).join('.') + ': ' : ''}${i.message}`);
  throw doorError('VALIDATION_ERROR', `${door} was called with input it does not take: ${lines.join('; ')}`);
}

/** The number of addresses one recipient slot names. */
function recipientCount(value: unknown): number {
  if (value === undefined) return 0;
  return Array.isArray(value) ? value.length : 1;
}

/**
 * The characters one address takes as the mail log records it: the bare
 * address, or `"Name" <address>` with each `"` in the name escaped. Read the
 * way {@link BodyMailSendInputSchema}'s description states the limits, with
 * every display name counted as quoted.
 */
function recordedAddressLength(value: unknown): number {
  if (typeof value === 'string') return value.trim().length;
  const { name, address } = value as { name?: string; address: string };
  const shown = name?.trim() ?? '';
  const bare = address.trim().length;
  return shown.length === 0 ? bare : shown.length + (shown.match(/"/g)?.length ?? 0) + 5 + bare;
}

/** The characters one recipient slot takes as recorded: its addresses joined by `", "`. */
function recordedSlotLength(value: unknown): number {
  if (value === undefined) return 0;
  const list = Array.isArray(value) ? value : [value];
  return list.reduce((sum: number, a) => sum + recordedAddressLength(a), 0) + 2 * Math.max(0, list.length - 1);
}

/** Refuse a message whose slots, as recorded, exceed what the mail log's columns hold. */
function refuseOverRecordedLimits(message: BodyMailSendInput): void {
  const recipients = recipientCount(message.to) + recipientCount(message.cc) + recipientCount(message.bcc);
  if (recipients > BODY_MAIL_RECIPIENT_LIMIT) {
    throw doorError(
      'VALIDATION_ERROR',
      `ctx.email.send: a message may name at most ${BODY_MAIL_RECIPIENT_LIMIT} recipients across \`to\`, \`cc\` and \`bcc\`; this one names ${recipients}. Send it in smaller messages.`,
    );
  }
  for (const slot of ['to', 'cc', 'bcc'] as const) {
    const length = recordedSlotLength(message[slot]);
    if (length > BODY_MAIL_ADDRESS_LIST_LIMIT) {
      throw doorError(
        'VALIDATION_ERROR',
        `ctx.email.send: \`${slot}\` takes ${length} characters as the mail log records it ("Name" <address>, joined by ", "), ` +
          `over the ${BODY_MAIL_ADDRESS_LIST_LIMIT} it holds. Send it in smaller messages.`,
      );
    }
  }
  if (message.replyTo !== undefined) {
    const length = recordedAddressLength(message.replyTo);
    if (length > BODY_MAIL_ADDRESS_LIMIT) {
      throw doorError(
        'VALIDATION_ERROR',
        `ctx.email.send: \`replyTo\` takes ${length} characters as the mail log records it ("Name" <address>), over the ${BODY_MAIL_ADDRESS_LIMIT} it holds.`,
      );
    }
  }
}

/**
 * The caller's read scope: the context with the body's elevation, and whose
 * body it is, taken off.
 * An action body's engine context is the caller's envelope elevated
 * (`buildActionExecutionContext`); this hands back the envelope. No context is
 * a scope with no principal.
 */
export function callerScopeOf(context: Record<string | symbol, unknown> | undefined): Record<string | symbol, unknown> {
  if (!context || typeof context !== 'object') return {};
  const out: Record<string | symbol, unknown> = { ...context };
  if (out[APP_AUTOMATION_ELEVATION] !== undefined) {
    delete out[APP_AUTOMATION_ELEVATION];
    delete out.isSystem;
  }
  delete out[APP_AUTOMATION_OWNER];
  return out;
}

/**
 * Answer whether `object`/`id` is a record the caller can read, asked on the
 * behalf of what the door then writes (`askedByAWrite`). Never throws.
 */
async function readableByCaller(ql: any, object: string, id: string, caller: BodyDoorCaller): Promise<boolean> {
  const { readRecord } = caller;
  try {
    let row: any;
    if (readRecord) row = await askedByAWrite(() => readRecord(object, id));
    else if (caller.readContext && ql && typeof ql.findOne === 'function') {
      row = await askedByAWrite(async () => ql.findOne(object, { where: { id }, fields: ['id'] }, { context: caller.readContext }));
    } else return false;
    return row != null && String(row.id) === id;
  } catch {
    return false;
  }
}

async function requireReadable(ql: any, ref: { object: string; id: string }, caller: BodyDoorCaller, door: string): Promise<void> {
  if (await readableByCaller(ql, ref.object, ref.id, caller)) return;
  throw doorError(
    'RECORD_NOT_FOUND',
    `${door}: no '${ref.object}' record '${ref.id}' that this caller can read. The door acts only on a record the caller can read.`,
  );
}

/** A kernel service by name, or `undefined` when the host has none. */
export function kernelService<T>(getService: BodyDoorOptions['getService'], name: string): T | undefined {
  if (!getService) return undefined;
  try {
    return (getService(name) as T) ?? undefined;
  } catch {
    return undefined;
  }
}

/** A display-name fragment safe for a header: one line, no quotes or angle brackets. */
function displayText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\r\n"<>]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > 0 ? text.slice(0, 120) : undefined;
}

async function nameOf(ql: any, object: string, id: string | undefined): Promise<string | undefined> {
  if (!id || !ql || typeof ql.findOne !== 'function') return undefined;
  try {
    const row = await ql.findOne(object, { where: { id }, fields: ['id', 'name'] }, { context: { isSystem: true } });
    return displayText(row?.name);
  } catch {
    return undefined;
  }
}

/**
 * The sender of a body's message: the configured address, with a display name
 * naming the calling user beside the organization (「Ann Lee via Acme」).
 * `undefined` when the deployment reports no configured sender, which the
 * mail service then answers as it answers any send without one.
 */
async function senderFor(ql: any, email: IEmailService, caller: BodyDoorCaller): Promise<EmailAddress | undefined> {
  const configured = typeof email.getDefaultFrom === 'function' ? email.getDefaultFrom() : undefined;
  const address = mailAddressOf(configured);
  if (!address) return undefined;
  const configuredName = typeof configured === 'object' && configured ? displayText(configured.name) : undefined;
  const [userName, orgName] = await Promise.all([
    nameOf(ql, 'sys_user', caller.userId),
    nameOf(ql, 'sys_organization', caller.organizationId),
  ]);
  const base = orgName ?? configuredName;
  const name = fitSenderName(userName ? (base ? `${userName} via ${base}` : userName) : configuredName, address);
  return name ? { name, address } : { address };
}

/**
 * A sender display name cut so `"Name" <address>` fits the mail log's sender
 * column ({@link BODY_MAIL_ADDRESS_LIMIT}); none when the address leaves no room.
 */
function fitSenderName(name: string | undefined, address: string): string | undefined {
  if (!name) return undefined;
  const room = BODY_MAIL_ADDRESS_LIMIT - address.length - 5;
  if (room < 1) return undefined;
  const cut = name.slice(0, room).trim();
  return cut.length > 0 ? cut : undefined;
}

/**
 * Refuse a send while the mail log already records the hourly limit: the
 * caller's organization's messages, or, for a caller with no organization,
 * the whole log's. Read before the send, not held across it (see the module
 * docblock).
 */
async function refuseOverHourlyLimit(ql: any, caller: BodyDoorCaller): Promise<void> {
  const limit = appMailHourlyLimit();
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const where: Record<string, unknown> = {
    created_at: { $gte: since },
    ...(caller.organizationId ? { organization_id: caller.organizationId } : {}),
  };
  if (!ql || typeof ql.count !== 'function') {
    throw doorError('NOT_IMPLEMENTED', 'ctx.email.send: the mail log cannot be counted here, so the hourly limit cannot be held.');
  }
  const sent = await ql.count('sys_email', { where }, { context: { isSystem: true } });
  if (typeof sent === 'number' && sent >= limit) {
    const counted = caller.organizationId
      ? "this organization's mail log records"
      : 'with no organization to count by, the whole mail log records';
    throw doorError(
      'RATE_LIMIT_EXCEEDED',
      `ctx.email.send: ${counted} ${sent} messages in the last hour, at the limit of ${limit}. ` +
        'Try again later; an operator raises the limit with OS_EMAIL_APP_SEND_HOURLY_LIMIT.',
    );
  }
}

/** The one channel the door sends on: a row of the organization's own, written like any other. */
const INBOX_CHANNEL = 'inbox';
/** The topic a flow's `notify` step sends under when it names none. */
const DEFAULT_NOTIFICATION_TOPIC = 'notify';

/** What the door reads off the `messaging` service (`MessagingService`, `@objectstack/service-messaging`), looked up structurally. */
interface NotificationIngress {
  emit(input: Record<string, unknown>): Promise<{ notificationId?: unknown; delivered?: unknown; enqueued?: unknown; failed?: unknown }>;
  /** Whether the deployment lists `topic` in its `mandatoryTopics`. */
  isMandatoryTopic(topic: string): boolean;
}

/** Whether `recipient` is an address or a phone number, whichever user it may belong to. */
function readsAsContact(recipient: string): boolean {
  const at = recipient.indexOf('@');
  if (at > 0 && at < recipient.length - 1 && !/\s/.test(recipient)) return true;
  return /^\+?[0-9]{6,15}$/.test(recipient.replace(/[\s\-().]/g, ''));
}

/** Refuse a recipient that is an address or a number, and a record selector whose record the caller cannot read. */
async function checkRecipients(ql: any, recipients: readonly string[], caller: BodyDoorCaller): Promise<void> {
  const door = 'ctx.notification.send';
  for (const recipient of recipients) {
    const selector = /^(role|position|team|org|owner_of|queue|queue_of):/.exec(recipient)?.[1];
    if (!selector) {
      if (readsAsContact(recipient.startsWith('user:') ? recipient.slice('user:'.length) : recipient)) {
        throw doorError(
          'VALIDATION_ERROR',
          `${door}: '${recipient}' is an address or a phone number. Name a user id or an audience such as position:NAME, ` +
            'or send to an address with ctx.email.send.',
        );
      }
      continue;
    }
    if (selector !== 'owner_of' && selector !== 'queue_of') continue;
    // Split as the messaging service splits it: the id may itself contain ':'.
    const rest = recipient.slice(selector.length + 1);
    const sep = rest.indexOf(':');
    if (sep < 1 || sep === rest.length - 1) {
      throw doorError('VALIDATION_ERROR', `${door}: '${recipient}' names no record; write ${selector}:OBJECT:ID.`);
    }
    await requireReadable(ql, { object: rest.slice(0, sep), id: rest.slice(sep + 1) }, caller, door);
  }
}

/** Build the three writing door seams for one body invocation. */
export function buildBodyDoors(opts: BodyDoorOptions): BodyDoors {
  const { ql, getService, caller } = opts;
  const origin = `${opts.packageId}/${opts.origin.kind}:${opts.origin.name}`;
  const transaction = (): BodyDoorTransaction => opts.openTransaction?.() ?? { kind: 'none' };

  return {
    email: {
      async send(input: unknown) {
        // A message cannot be taken back, so it is never sent from a hook
        // body, whose write may still roll back, and never from an action or
        // a job running inside a transaction.
        if (opts.origin.kind === 'hook') {
          throw doorError(
            'PERMISSION_DENIED',
            'ctx.email.send cannot be called from a hook body: a message cannot be taken back if the write ' +
              'that runs the hook rolls back. Send mail on a record change from an action, a job or a flow.',
          );
        }
        if (transaction().kind !== 'none') {
          throw doorError(
            'RESOURCE_CONFLICT',
            `ctx.email.send cannot be called while this ${opts.origin.kind} runs inside a transaction: ` +
              'a message cannot be taken back if that transaction rolls back.',
          );
        }
        const message = parseInput<BodyMailSendInput>(BodyMailSendInputSchema as any, input, 'ctx.email.send');
        refuseOverRecordedLimits(message);
        const email = kernelService<IEmailService>(getService, 'email');
        if (!email || typeof email.send !== 'function') {
          throw doorError('NOT_IMPLEMENTED', 'ctx.email.send: this deployment has no mail service.');
        }
        if (message.related) await requireReadable(ql, message.related, caller, 'ctx.email.send');
        await refuseOverHourlyLimit(ql, caller);

        const { related, ...rest } = message;
        const bounded = boundCallerMail(rest as Record<string, unknown>, caller, email);
        if (!bounded.ok) throw doorError('PERMISSION_DENIED', `ctx.email.send: ${bounded.reason}`);
        const from = await senderFor(ql, email, caller);
        const sendInput = {
          ...bounded.input,
          ...(related ? { relatedObject: related.object, relatedId: related.id } : {}),
          ...(from ? { from } : {}),
          requireLogRow: true,
        } as SendEmailInput;
        const result = await email.send(sendInput);
        return { id: String(result?.id ?? ''), status: String(result?.status ?? '') };
      },
    },
    activity: {
      async append(input: unknown) {
        const entry = parseInput<BodyActivityAppendInput>(
          BodyActivityAppendInputSchema as any,
          input,
          'ctx.activity.append',
        );
        if (entry.metadata !== undefined) {
          const size = JSON.stringify(entry.metadata)?.length ?? 0;
          if (size > BODY_ACTIVITY_METADATA_LIMIT) {
            throw doorError(
              'VALIDATION_ERROR',
              `ctx.activity.append: \`metadata\` takes ${size} characters as JSON, over the ${BODY_ACTIVITY_METADATA_LIMIT} an entry holds.`,
            );
          }
        }
        const audit = kernelService<{
          appendAppActivity?: (e: unknown, s: unknown, o?: { transaction?: unknown }) => Promise<{ id: string }>;
        }>(getService, 'audit');
        if (!audit || typeof audit.appendAppActivity !== 'function') {
          throw doorError('NOT_IMPLEMENTED', 'ctx.activity.append: this deployment has no activity feed.');
        }
        await requireReadable(ql, { object: entry.object, id: entry.recordId }, caller, 'ctx.activity.append');
        if (entry.source) await requireReadable(ql, entry.source, caller, 'ctx.activity.append');
        // The entry is written in the transaction of the write that runs the
        // body, and commits or rolls back with it: the engine's ambient one
        // joins by itself, and a handle the write carries is passed through.
        const tx = transaction();
        const stamp = { actorId: caller.userId, organizationId: caller.organizationId, origin };
        return tx.kind === 'separate' && tx.handle != null
          ? audit.appendAppActivity(entry, stamp, { transaction: tx.handle })
          : audit.appendAppActivity(entry, stamp);
      },
    },
    notification: {
      async send(input: unknown) {
        const notice = parseInput<BodyNotificationSendInput>(
          BodyNotificationSendInputSchema as any,
          input,
          'ctx.notification.send',
        );
        const messaging = kernelService<NotificationIngress>(getService, 'messaging');
        if (!messaging || typeof messaging.emit !== 'function' || typeof messaging.isMandatoryTopic !== 'function') {
          throw doorError('NOT_IMPLEMENTED', 'ctx.notification.send: this deployment has no messaging service.');
        }
        const topic = notice.topic ?? DEFAULT_NOTIFICATION_TOPIC;
        if (messaging.isMandatoryTopic(topic)) {
          throw doorError(
            'VALIDATION_ERROR',
            `ctx.notification.send: '${topic}' is a mandatory topic of this deployment, and a script body cannot send under one. ` +
              'Name another topic.',
          );
        }
        const tx = transaction();
        // The messaging service takes no handle, so what it writes joins the
        // engine's ambient transaction and no other. A write reaches a body
        // with another one only under a handle host code opened itself.
        if (tx.kind === 'separate') {
          throw doorError(
            'RESOURCE_CONFLICT',
            `ctx.notification.send cannot be called here: this ${opts.origin.kind} runs in a transaction that host code opened ` +
              'outside the engine, and a notification sent from it would not be taken back if it rolls back.',
          );
        }
        const recipients = typeof notice.recipients === 'string' ? [notice.recipients] : notice.recipients;
        await checkRecipients(ql, recipients, caller);
        if (notice.related) await requireReadable(ql, notice.related, caller, 'ctx.notification.send');

        // Written in the engine's open transaction when the write that runs the
        // body stands in one, and then commits or rolls back with it.
        const result = await messaging.emit({
          topic,
          audience: recipients,
          payload: {
            title: notice.title,
            ...(notice.message !== undefined ? { body: notice.message } : {}),
            ...(notice.actionUrl !== undefined ? { url: notice.actionUrl } : {}),
          },
          ...(notice.severity ? { severity: notice.severity } : {}),
          channels: [INBOX_CHANNEL],
          ...(notice.related ? { source: notice.related } : {}),
          ...(caller.userId ? { actorId: caller.userId } : {}),
          ...(caller.organizationId ? { organizationId: caller.organizationId } : {}),
          ...(opts.callerPackageId ? { callerPackageId: opts.callerPackageId } : {}),
        });
        return {
          id: String(result?.notificationId ?? ''),
          delivered: Number(result?.delivered) || 0,
          enqueued: Number(result?.enqueued) || 0,
          failed: Number(result?.failed) || 0,
        };
      },
    },
  };
}
