// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { requiredOneOf } from '../shared/refinement-projection';
import { CalendarDateValueSchema } from './field-value.zod';

/**
 * The two platform doors a sandboxed script body (a hook, action or job body)
 * reaches for records it may not write itself: mail goes through the mail
 * service, and a timeline entry goes through the activity door. A third one
 * tells people: a notification goes through the messaging service to the in-app
 * inbox. A body asks for each with its own capability token (`email.send`,
 * `activity.append`, `notification.send`, {@link HookBodyCapability}), and calls
 * it as `ctx.email.send(input)` / `ctx.activity.append(input)` /
 * `ctx.notification.send(input)`. A fourth door only reads: the working days of
 * a span, `ctx.workCalendar.workingDays(input)` (`calendar.read`).
 *
 * Each input below is what the BODY may say. What the platform says about the
 * message or the entry is stamped by the door and is not an input: the sender,
 * the user the mail is sent by, the organization it belongs to, the actor of a
 * notification or a timeline entry, the origin naming the body that wrote it, and the
 * organization whose calendar is read. A key outside
 * the shape is refused, never dropped, so a body that names one of those is
 * told at the call.
 *
 * A message cannot be taken back, so mail is sent from an action or a job
 * body, never from a hook body; mail on a record change goes through an
 * action, a job or a flow. A notification and a timeline entry are written with
 * the write that runs the body, and commit or roll back with it.
 */

/** The most recipients one `ctx.email.send` call may name, across `to`, `cc` and `bcc`. */
export const BODY_MAIL_RECIPIENT_LIMIT = 50;

/**
 * The most characters each of `to`, `cc` and `bcc` may take as the mail log
 * records it: every recipient as `"Name" <address>` (or the bare address),
 * joined by `", "`. The log's address columns hold this many.
 */
export const BODY_MAIL_ADDRESS_LIST_LIMIT = 4000;

/** The most characters an address may have, and a `replyTo` as recorded (`"Name" <address>`). */
export const BODY_MAIL_ADDRESS_LIMIT = 320;

/** The most characters `ctx.activity.append`'s `metadata` may take, written as JSON. */
export const BODY_ACTIVITY_METADATA_LIMIT = 8000;

/**
 * One recipient: a bare address, or a display name with an address. The same
 * two forms `SendEmailInput` takes (`@objectstack/spec/contracts`).
 */
const BodyMailAddressSchema = z.union([
  z.string().min(1).max(BODY_MAIL_ADDRESS_LIMIT),
  z
    .object({
      name: z.string().max(200).optional(),
      address: z.string().min(1).max(BODY_MAIL_ADDRESS_LIMIT),
    })
    .strict(),
]);

const BodyMailAddressesSchema = z.union([
  BodyMailAddressSchema,
  z.array(BodyMailAddressSchema).min(1).max(BODY_MAIL_RECIPIENT_LIMIT),
]);

/**
 * A record the body points at, by object name and record id. The door reads it
 * in the caller's scope before it acts, and refuses one the caller cannot read
 * with the answer it gives one that does not exist.
 */
export const BodyDoorRecordRefSchema = z
  .object({
    object: z.string().min(1).max(100).describe('Object name of the record'),
    id: z.string().min(1).max(100).describe('Record id'),
  })
  .strict()
  .describe('A record the door reads in the caller\'s scope before it acts');
export type BodyDoorRecordRef = z.input<typeof BodyDoorRecordRefSchema>;

/**
 * `ctx.email.send(input)` — a message an action or a job body hands to the
 * mail service. A hook body cannot send mail.
 *
 * The sender is the deployment's configured sender, and the door names the
 * calling user beside the organization in its display name; a reply goes to
 * `replyTo`. The message is recorded as sent by the calling user and under the
 * caller's organization. At least one of `text` or `html`.
 *
 * Two limits read across fields, which a JSON Schema cannot state exactly, so
 * the schema's description states them and the door holds them: at most
 * {@link BODY_MAIL_RECIPIENT_LIMIT} recipients across `to`, `cc` and `bcc`
 * together (each slot alone is held to that number here), and each of the
 * three at most {@link BODY_MAIL_ADDRESS_LIST_LIMIT} characters as the mail log
 * records it; a `replyTo` as recorded is at most
 * {@link BODY_MAIL_ADDRESS_LIMIT}.
 */
export const BodyMailSendInputSchema = z
  .object({
    to: BodyMailAddressesSchema.describe('Recipient address, or a list of them'),
    cc: BodyMailAddressesSchema.optional().describe('Carbon-copy recipients'),
    bcc: BodyMailAddressesSchema.optional().describe('Blind carbon-copy recipients'),
    replyTo: BodyMailAddressSchema.optional().describe('Reply-To address; the sender itself is the configured one'),
    subject: z.string().min(1).max(998).describe('Subject line'),
    text: z.string().max(1_000_000).optional().describe('Plain-text body'),
    html: z.string().max(1_000_000).optional().describe('HTML body'),
    related: BodyDoorRecordRefSchema.optional().describe('The record the message is about'),
  })
  .strict()
  .refine(requiredOneOf(['text', 'html']), {
    message: 'A message needs a body: give `text`, `html`, or both.',
    path: ['text'],
  })
  .describe(
    'ctx.email.send input: a message an action or a job body hands to the mail service; a hook body cannot send mail. ' +
      `At most ${BODY_MAIL_RECIPIENT_LIMIT} recipients across to, cc and bcc together; ` +
      `each of to, cc and bcc at most ${BODY_MAIL_ADDRESS_LIST_LIMIT} characters as recorded ` +
      '("Name" <address>, joined by ", "); ' +
      `a replyTo at most ${BODY_MAIL_ADDRESS_LIMIT} characters as recorded.`,
  );
export type BodyMailSendInput = z.input<typeof BodyMailSendInputSchema>;

/**
 * `ctx.activity.append(input)` — one entry a body adds to a record's activity
 * timeline. The entry commits or rolls back with the write that runs the body.
 *
 * The door stamps the actor (the calling user), the organization, the time and
 * the origin (the package and the body that wrote it). `type` is the open
 * timeline vocabulary less the values only the platform records
 * (`SYS_ACTIVITY_PLATFORM_TYPES`); the record, and `source` when given, must be
 * readable by the caller. `metadata` is a plain object the timeline stores
 * beside the entry, at most {@link BODY_ACTIVITY_METADATA_LIMIT} characters as
 * JSON (a limit the door holds, stated in the description), and may not use the
 * keys the platform's own entries carry.
 */
export const BodyActivityAppendInputSchema = z
  .object({
    object: z.string().min(1).max(255).describe('Object name of the record the entry is about'),
    recordId: z.string().min(1).max(255).describe('Id of the record the entry is about'),
    type: z.string().min(1).max(100).describe('Activity kind, from the open vocabulary less the platform-only values'),
    summary: z.string().min(1).max(500).describe('One-line summary'),
    recordLabel: z.string().max(255).optional().describe('Display label of the record, as of the entry'),
    source: BodyDoorRecordRefSchema.optional().describe('The record the entry points at for its detail'),
    metadata: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(`Display hints stored beside the entry, at most ${BODY_ACTIVITY_METADATA_LIMIT} characters as JSON`),
  })
  .strict()
  .describe(
    'ctx.activity.append input: one entry a script body adds to a record timeline; it commits or rolls back with the write that runs the body. ' +
      `metadata is at most ${BODY_ACTIVITY_METADATA_LIMIT} characters as JSON.`,
  );
export type BodyActivityAppendInput = z.input<typeof BodyActivityAppendInputSchema>;

/** The most days one `ctx.workCalendar.workingDays` call may cover, both ends counted: five years. */
export const BODY_WORKING_DAYS_SPAN_LIMIT = 1827;

/**
 * `ctx.workCalendar.workingDays(input)` — the working days of a span, for a
 * body that plans many dates in one run.
 *
 * `from` and `through` are calendar days and both are in the span, which is at
 * most {@link BODY_WORKING_DAYS_SPAN_LIMIT} days (a limit across two fields,
 * which the door holds and the description states). `calendar` names a calendar
 * by its code; left out, empty or `null`, it is the organization's default.
 *
 * The organization is the call's, stamped by the platform, and the calendar is
 * read for the body, so a user who cannot open the calendar's own records is
 * still answered. The answer is days: working hours are not in it.
 */
export const BodyWorkingDaysInputSchema = z
  .object({
    from: CalendarDateValueSchema.describe('First day of the span, YYYY-MM-DD'),
    through: CalendarDateValueSchema.describe('Last day of the span, YYYY-MM-DD; it is in the span'),
    calendar: z
      .string()
      .max(255)
      .nullish()
      .describe("Code of the calendar; left out, empty or null, the organization's default calendar"),
  })
  .strict()
  .describe(
    'ctx.workCalendar.workingDays input: the span whose working days a script body reads, both ends included, ' +
      `at most ${BODY_WORKING_DAYS_SPAN_LIMIT} days.`,
  );
export type BodyWorkingDaysInput = z.input<typeof BodyWorkingDaysInputSchema>;

/**
 * What `ctx.workCalendar.workingDays(input)` answers.
 *
 * A span that leaves the maintained one is refused
 * (`ERR_WORK_CALENDAR_NOT_MAINTAINED`, ADR-0157 D8), and the error a body
 * catches carries the same `maintained_from` and `maintained_through`, so the
 * body can ask again for the part that is maintained.
 */
export interface BodyWorkingDays {
  /** Code of the calendar that answered. */
  code: string;
  /** The first and the last day the calendar is maintained for, `YYYY-MM-DD`. */
  maintained_from: string;
  maintained_through: string;
  /** The working days of the span in order, `YYYY-MM-DD`: no holiday, and every make-up working day. */
  days: string[];
}

/** The most recipients (people and audience selectors) one `ctx.notification.send` call may name. */
export const BODY_NOTIFICATION_RECIPIENT_LIMIT = 100;

/** One recipient of a notification: a user id, or an audience selector. */
const BodyNotificationRecipientSchema = z.string().trim().min(1).max(400);

/** What a call that names `channels` is told; any other unknown key keeps the ordinary refusal. */
function refuseNotificationChannels(issue: { code?: string; keys?: unknown }): string | undefined {
  if (issue.code !== 'unrecognized_keys' || !Array.isArray(issue.keys) || !issue.keys.includes('channels')) return undefined;
  const keys = issue.keys.map((key) => `"${String(key)}"`).join(', ');
  return `Unrecognized key${issue.keys.length > 1 ? 's' : ''}: ${keys}. The door sends to the inbox only; other channels are a later decision.`;
}

/**
 * `ctx.notification.send(input)` — one notification a body sends through the
 * messaging service to the in-app inbox, to the audience a flow's `notify` step has: a user id,
 * `position:NAME` (the people who hold that position now), `role:NAME`,
 * `team:ID`, `org:members`, `owner_of:OBJECT:ID`, `queue:NAME` or
 * `queue_of:OBJECT:ID`. The platform decides who each selector names: in the
 * caller's organization only, by current membership, and for a position by the
 * validity window of each assignment and by bans. An address or a phone number
 * is no recipient here: `ctx.email.send` sends to an address.
 *
 * The door sends to the inbox only; other channels are a later decision. An
 * input with a `channels` key is refused and told so, and so is a `topic` the
 * deployment lists as mandatory.
 *
 * The door stamps the actor (the calling user) and the organization. `related`
 * is the record a click on the notification opens, and must be one the caller
 * can read, as must the record of an `owner_of:` or `queue_of:` recipient.
 *
 * It answers how many deliveries were made or queued, never whom they reach. A
 * recipient that names nobody (a position nobody holds) is no error: a body
 * that must know reads `delivered + enqueued`.
 */
export const BodyNotificationSendInputSchema = z
  .object({
    recipients: z
      .union([
        BodyNotificationRecipientSchema,
        z.array(BodyNotificationRecipientSchema).min(1).max(BODY_NOTIFICATION_RECIPIENT_LIMIT),
      ])
      .describe(
        'Who is told: a user id or an audience selector (position:NAME, role:NAME, team:ID, org:members, ' +
          'owner_of:OBJECT:ID, queue:NAME, queue_of:OBJECT:ID), or a list of them',
      ),
    title: z.string().min(1).max(255).describe('Title of the notification'),
    message: z.string().max(10_000).optional().describe('Text of the notification'),
    topic: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe(
        'Topic that preferences and templates pick the notification by; `notify` when absent. ' +
          'One the deployment lists as mandatory is refused',
      ),
    severity: z.enum(['info', 'warning', 'critical']).optional().describe('How urgent it is; `info` when absent'),
    related: BodyDoorRecordRefSchema.optional().describe('The record the notification is about, opened by a click on it'),
    actionUrl: z
      .string()
      .max(2000)
      .regex(/^(?:\/(?!\/)|https?:\/\/)/, 'A path that starts with `/`, or an http(s) address.')
      .optional()
      .describe('Where a click leads instead of the related record: a path that starts with /, or an http(s) address'),
  }, { error: refuseNotificationChannels })
  .strict()
  .describe(
    'ctx.notification.send input: one notification a script body sends to the in-app inbox of people of its organization; ' +
      'it commits or rolls back with the write that runs the body.',
  );
export type BodyNotificationSendInput = z.input<typeof BodyNotificationSendInputSchema>;

/** What `ctx.notification.send` answers: counts, never the people reached. */
export interface BodyNotificationSendResult {
  /** Id of the notification. */
  id: string;
  /** Deliveries a channel has accepted already. */
  delivered: number;
  /** Deliveries accepted for sending and not sent yet. */
  enqueued: number;
  /** Deliveries that failed. */
  failed: number;
}
