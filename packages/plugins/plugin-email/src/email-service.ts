// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type {
  IEmailService,
  IEmailTransport,
  SendEmailInput,
  SendEmailResult,
  SendTemplateInput,
  RenderTemplateInput,
  RenderTemplateResult,
  RenderedTemplateVersion,
  NormalizedEmailMessage,
  EmailAddress,
  EmailDeliveryStatus,
  TransportSendResult,
  IQueueService,
  QueueBackoffPolicy,
} from '@objectstack/spec/contracts';
import { renderTemplate, renderPlainTextTemplate, requireVars, htmlToText, type RenderOptions } from './template-engine.js';
import { buildOptionLabelTable, type OptionLabelSources } from './option-label-table.js';
import {
  SYS_EMAIL_ATTACHMENT_LIMIT_BYTES,
  encodeAttachmentsForRow,
  encodeHeadersForRow,
  decodeAttachmentsFromRow,
  decodeAttachmentsFromRowAsync,
  decodeHeadersFromRow,
  storageKeysInColumn,
  type EncodedAttachments,
} from './sys-email-payload.js';
import { withRecoveredHeaders } from './internal-header-readback.js';
import { withDerivedTextPart } from './derived-text-part.js';
import { SENDER_HEADER_NAMES } from '@objectstack/core';
import {
  EMAIL_ATTACHMENT_RECLAIM_QUEUE,
  EMAIL_ATTACHMENT_RECLAIM_GRACE_MS,
  deleteAttachmentKeys,
  fetchAttachmentContent,
  offloadAttachmentsToStorage,
  type EmailAttachmentReclaimPayload,
  type EmailAttachmentStorage,
} from './attachment-storage.js';
import {
  IDENTITY_EMAIL_OBJECT,
  TENANT_EMAIL_OBJECT,
  type EmailLogObject,
} from './email-log-objects.js';
import { resolveBundleLocale } from '@objectstack/spec/system';

/**
 * Queue topic durable email delivery is published to and consumed from
 * (#5160). Exported so producer (`EmailService.send` in queue mode) and
 * consumer (`EmailServicePlugin`'s subscriber) name it once.
 */
export const EMAIL_SEND_QUEUE = 'email.send.async';

/**
 * Payload published to {@link EMAIL_SEND_QUEUE}.
 *
 * It carries the **id of an already-persisted `sys_email` row**, never the
 * message itself. That is the whole point of the shape: the worker delivers
 * THAT row and finalizes it in place, so N queue retries of one message stay
 * one row with a cumulative `attempt_count`. The pre-#5160 subscriber called
 * `send()` with the raw input, which inserted a fresh row per retry.
 */
export interface EmailSendQueuePayload {
  /** `sys_email.id` (or `sys_identity_email.id`) of the row to deliver. */
  rowId: string;
  /**
   * The log the row lives in. Written only for `sys_identity_email`; absent
   * reads as `sys_email`, which is also every job an 18.0 process published
   * (see `email-log-objects.ts`).
   */
  object?: EmailLogObject;
}

/**
 * Queue-delivery wiring handed to {@link EmailService} by
 * `EmailServicePlugin`. Present ⇒ `send()` enqueues instead of delivering
 * inline; absent ⇒ today's inline path, byte for byte.
 */
export interface EmailQueueDelivery {
  /**
   * Resolve the live queue service, or `undefined` when none can carry a
   * durable job. Resolved **per send**, never captured once: the queue
   * service is replaced during boot (`QueueServicePlugin` upgrades its
   * in-memory placeholder to the DB adapter on `kernel:ready`), and a
   * handle captured early would publish into the discarded one.
   */
  resolve(): IQueueService | undefined;
  /**
   * Total delivery attempts the QUEUE makes before the message goes to the
   * DLQ. In queue mode this is the ONLY retry budget: the per-row loop in
   * {@link EmailService.deliverPersistedRow} is pinned to a single attempt
   * per delivery, so the two layers cannot multiply (#5160).
   */
  maxAttempts: number;
  /** Backoff between queue attempts. */
  backoff: QueueBackoffPolicy;
}

/**
 * Per-call attempt accounting for {@link EmailService.deliverPersistedRow}.
 *
 * Both fields default to today's behaviour (`priorAttempts: 0`,
 * `maxAttempts: retries + 1`), so every existing caller is unaffected.
 */
export interface DeliverAttemptOptions {
  /**
   * Transport attempts to make in THIS call. The queue worker passes `1` —
   * it owns retrying, the row loop must not retry underneath it.
   */
  maxAttempts?: number;
  /**
   * Attempts already spent on this row by earlier calls, so `attempt_count`
   * accumulates across queue redeliveries instead of resetting to 1.
   */
  priorAttempts?: number;
  /**
   * Send the row from the configured sender ({@link EmailService.getDefaultFrom})
   * with no sender header of its own (`SENDER_HEADER_NAMES`, `@objectstack/core`),
   * whatever the row says. The outbox drain passes it for a row the service did
   * not write. With no configured sender the row lands at `failed`.
   */
  asConfiguredSender?: boolean;
}

/**
 * {@link DeliverAttemptOptions.asConfiguredSender}: the message sent from the
 * configured sender, with every sender header taken off. Throws when no sender
 * is configured, which lands the row at `failed`.
 */
function asConfiguredSender(message: NormalizedEmailMessage, configured: EmailAddress | undefined): NormalizedEmailMessage {
  if (configured == null) {
    throw new Error('no configured sender: a mail-log row the mail service did not write is sent only from the configured sender');
  }
  const out: NormalizedEmailMessage = { ...message, from: formatAddress(configured) };
  if (message.headers) {
    const kept = Object.fromEntries(
      Object.entries(message.headers).filter(([name]) => !SENDER_HEADER_NAMES.has(name.trim().toLowerCase())),
    );
    if (Object.keys(kept).length > 0) out.headers = kept;
    else delete out.headers;
  }
  return out;
}

/**
 * Reconstructing a `sys_email` row into a sendable message needs the
 * `storage` capability once a row's attachments live out of it (#5172),
 * and that is asynchronous — hence this async twin of {@link rowToNormalized}.
 *
 * `fetchContent` absent ⇒ a row that needs storage fails, loudly, exactly as
 * it does through the synchronous entry point. It is never optional in the
 * sense of "skip the attachment".
 */
export interface RowToNormalizedOptions {
  fetchContent?: (storageKey: string) => Promise<Buffer>;
}

/**
 * Internal persistence shim — typed loosely so the service can run
 * without an ObjectQL engine wired (e.g. unit tests, serverless).
 *
 * ## `insert` must return the row's own id (#5523)
 *
 * The id is **minted by the service**, written into `row.id`, and is already
 * load-bearing by the time `insert` is called: out-of-row attachment content
 * has been uploaded under `sys_email/attachments/<row.id>/…` *before* the
 * insert, so the row id is the only key that finds those bytes again.
 *
 * `insert` therefore **must** answer with that same id — `{ id: row.id }` (or
 * `row.id`). The return value is a **confirmation**, not an opportunity to
 * substitute an id of the implementation's own: returning a different one makes
 * `send()` throw, naming this contract and the id returned, before the message
 * is delivered.
 *
 * Why the contract is this way round, rather than the service adopting whatever
 * id came back: the `sys_email` `afterInsert` outbox drain hook decides whether
 * a freshly-inserted row is the service's to deliver by asking
 * {@link EmailService.isServiceManaged} about **the inserted row's own id**. An
 * implementation that re-keyed the row would hand the hook an id the service
 * had never reserved, the hook would read the row as an application-inserted
 * outbox entry, and the same message would go out twice — once from the hook,
 * once from `send()` — with two terminal updates racing on one row.
 *
 * A store that insists on assigning its own primary key is still supportable:
 * keep the service-minted id as the row's `id` and record the store's key in a
 * column of its own. What is not supportable is silently changing the identity
 * the rest of the pipeline has already committed to.
 */
export interface EmailPersistence {
  /**
   * Persist `row` and confirm it by returning **`row.id`** — see the contract
   * on {@link EmailPersistence}. Returning any other id throws.
   */
  insert(row: Record<string, any>, object?: EmailLogObject): Promise<{ id: string } | string>;
  /**
   * `object` names the log the row lives in: `sys_identity_email` for
   * identity mail, `sys_email` otherwise. An implementation written before
   * the sibling existed ignores it and keeps every row in its one store.
   */
  update?(id: string, patch: Record<string, any>, object?: EmailLogObject): Promise<void>;
  /**
   * [#8149] Recover the `internal: true` `headers_json` column for rows the
   * engine's generic read path handed back without it.
   *
   * Optional because it is only meaningful over a redacting engine: the
   * implementation returns `undefined` ("nothing was withheld — use the row's
   * own value") whenever the column is not flagged, and THROWS when it is
   * flagged but the engine cannot dereference it, so a message is never sent
   * missing headers it was authored with. See
   * {@link ../internal-header-readback} for why the probe is the schema flag
   * and never the absence of the key.
   */
  readHeadersJson?(rowIds: readonly string[], object?: EmailLogObject): Promise<Map<string, unknown> | undefined>;
}

/**
 * Enforce {@link EmailPersistence}'s `insert` contract: the confirmation must
 * name the row the service asked to have inserted.
 *
 * Scope is deliberate — this judges the **value** of the confirmation, not its
 * presence. A confirmation that names no id at all (`undefined`/`null`, only
 * reachable from an untyped JS implementation, since the declared return type
 * requires one) leaves nothing to disagree with and is treated as confirmed:
 * the drain hook reads the id off the **inserted row**, which is the minted one
 * either way, so no double-send is reachable that way. The defect this closes
 * is a *different* id, and that is what it rejects.
 *
 * @throws Error naming the contract, the id returned, and the id expected.
 */
function assertInsertConfirmedRowId(res: { id: string } | string | undefined, rowId: string): void {
  const returned = typeof res === 'string' ? res : res == null ? undefined : res.id;
  if (returned == null) return;
  const confirmed = String(returned);
  if (confirmed === rowId) return;
  throw new Error(
    'EmailService: EmailPersistence.insert must return the row\'s own id — it returned '
    + `'${confirmed}' for a row inserted as '${rowId}'. The return value is a CONFIRMATION only: the id is `
    + 'minted by the service before the insert (out-of-row attachment content is already stored under '
    + `'sys_email/attachments/${rowId}/…'), and re-keying the row makes the sys_email outbox drain hook read it `
    + 'as an application-inserted entry — delivering the same message a second time. Fix: return '
    + '`{ id: row.id }` (or `row.id`) from insert; if your store assigns its own primary key, keep the '
    + 'service id in the row\'s `id` column and record the store\'s key in a column of its own.',
  );
}

/**
 * Naive RFC-5322 validator — good enough to catch obvious typos.
 * Defers full validation to the transport / receiving MTA.
 */
// Linear-time email check. Domain labels exclude '.', so the quantifiers on
// either side of each '.' can't overlap — this avoids the polynomial
// backtracking (ReDoS) of the naive `[^\s@]+\.[^\s@]+` shape.
const EMAIL_REGEX = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

/** The bare `addr-spec` half of an {@link EmailAddress}, trimmed. */
function addressPart(addr: EmailAddress): string {
  const obj = typeof addr === 'string' ? { address: addr } : (addr ?? { address: undefined });
  return String(obj.address ?? '').trim();
}

/**
 * The log a send is recorded in (ADR-0131 D7, ruling of record 6257510973,
 * letter Q2 A): identity mail — about a person, not an organization — in the
 * deployment-level `sys_identity_email`; everything else in `sys_email`.
 */
function emailLogObjectOf(input: Partial<SendEmailInput> | undefined): EmailLogObject {
  return input?.identityMail === true ? IDENTITY_EMAIL_OBJECT : TENANT_EMAIL_OBJECT;
}

/**
 * Identity mail has no organization: its log carries no organization column.
 * A caller naming both has one of them wrong, and dropping either silently
 * would write the row somewhere its caller did not mean — so the send is
 * refused, as every other malformed input is, and recorded as rejected.
 */
function assertIdentityMailCarriesNoOrganization(input: Partial<SendEmailInput> | undefined): void {
  if (input?.identityMail === true && input.organizationId) {
    throw new Error(
      'VALIDATION_FAILED: identityMail and organizationId cannot be sent together — identity mail is about '
      + `a person, not an organization, and its log (${IDENTITY_EMAIL_OBJECT}) has no organization column. `
      + 'Fix: drop organizationId for verification, password-reset, magic-link and other mail about a person, '
      + 'or drop identityMail for mail that belongs to the organization.',
    );
  }
}

/**
 * Would {@link formatAddress} accept this address — i.e. can a message ever
 * be sent with it?
 *
 * The predicate exists so a CONFIGURED sender can be judged where it is
 * configured (`EmailServicePlugin.init`, the `mail` settings apply) instead of
 * on the first send. `OS_EMAIL_FROM="ObjectOS Local <noreply@localhost>"` is
 * the measured shape: `EMAIL_REGEX` requires a dotted domain, so every send
 * threw `Invalid email address` deep inside `normalizeMessage` — and on the
 * sign-up path that throw landed in better-auth's `runInBackgroundOrAwait`,
 * which logs and swallows, so the account was created, the UI said "we sent
 * you a verification email", and nothing had been sent.
 *
 * It shares {@link EMAIL_REGEX} with `formatAddress` on purpose: a second
 * spelling of "valid enough to send" would let a boot pass a check the send
 * path then fails.
 */
export function isSendableAddress(addr: EmailAddress | undefined | null): boolean {
  if (addr == null) return false;
  return EMAIL_REGEX.test(addressPart(addr));
}

/**
 * Format an EmailAddress (string or {name,address}) into the canonical
 * `"Display" <addr>` form. Throws if address is malformed.
 */
export function formatAddress(addr: EmailAddress): string {
  const obj = typeof addr === 'string' ? { address: addr } : addr;
  const address = addressPart(addr);
  if (!EMAIL_REGEX.test(address)) {
    throw new Error(`Invalid email address: ${address || '(empty)'}`);
  }
  const name = obj.name?.trim();
  if (!name) return address;
  // Quote display name if it contains characters that need quoting
  const needsQuote = /[",()<>@:;.\\\[\]]/.test(name);
  const quoted = needsQuote ? `"${name.replace(/"/g, '\\"')}"` : name;
  return `${quoted} <${address}>`;
}

/**
 * The message fields whose addresses the CALLER supplies — every one of them
 * is the caller's to correct, so a malformed address in any of them is the
 * caller's `VALIDATION_FAILED`, never a server fault.
 */
type CallerAddressField = 'to' | 'cc' | 'bcc' | 'replyTo';

/**
 * {@link formatAddress} for an address the CALLER supplied: the same
 * acceptance ({@link isSendableAddress}, one spelling of "valid enough to
 * send"), refused as `VALIDATION_FAILED: invalid recipient address …` naming
 * the field, so the REST send door answers 400 — the caller can fix it —
 * instead of 500 `EMAIL_SEND_FAILED`.
 *
 * The SENDER deliberately stays on {@link formatAddress}'s plain
 * `Invalid email address` throw: `from` is the deployment's configured sender
 * (`OS_EMAIL_FROM`, the `mail` settings, or a caller `from` the REST door has
 * already bound to that same configured value), so an unsendable one is a
 * server-side fault that a 400 would wrongly pin on the caller.
 */
function formatCallerAddress(addr: EmailAddress, field: CallerAddressField): string {
  const what = field === 'replyTo' ? 'reply-to address' : 'recipient address';
  if (!isSendableAddress(addr)) {
    const shown = addr == null ? '' : addressPart(addr);
    throw new Error(`VALIDATION_FAILED: invalid ${what} in \`${field}\`: ${shown || '(empty)'}`);
  }
  // A JSON body can carry any value as the display name; a non-string one
  // would otherwise fail inside `formatAddress` as a TypeError — a 500 for
  // input the caller wrote.
  const name: unknown = typeof addr === 'object' ? addr.name : undefined;
  if (name !== undefined && name !== null && typeof name !== 'string') {
    throw new Error(
      `VALIDATION_FAILED: invalid ${what} in \`${field}\`: the display name of ${addressPart(addr)} must be a string`,
    );
  }
  return formatAddress(addr);
}

function listToArray(
  v: EmailAddress | EmailAddress[] | undefined,
  field: Exclude<CallerAddressField, 'replyTo'>,
): string[] | undefined {
  if (v === undefined) return undefined;
  const arr = Array.isArray(v) ? v : [v];
  return arr.map((addr) => formatCallerAddress(addr, field));
}

/** The message's text fields — each a string in `SendEmailInput`. */
type MessageTextField = 'subject' | 'text' | 'html';

/** How a refusal names a value's JSON kind ("a number", "an array", …). */
function kindOf(value: unknown): string {
  if (Array.isArray(value)) return 'an array';
  const kind = typeof value;
  return /^[aeiou]/.test(kind) ? `an ${kind}` : `a ${kind}`;
}

/**
 * Refuse a text field that is present but not a string — the type
 * `SendEmailInput` already declares for it, judged where a JSON body can
 * carry any value.
 *
 * Without this, nothing typed these fields: `subject` was coerced with
 * `String()`, so an object sent a mail reading `Subject: [object Object]`, and
 * a non-string `text` / `html` passed the truthiness presence check and threw
 * inside the transport's stream, which `send` records as a delivery failure —
 * a `200 status: failed` for input the caller wrote. Refused here instead, as
 * `VALIDATION_FAILED` naming the field, before any `sys_email` delivery row or
 * transport call: the same refusal path, and so the same REST `400` and the
 * same `failed` rejection row ({@link EmailService.recordRejectedMessage}), as
 * a malformed recipient.
 *
 * `undefined` and `null` are absence, not a wrong type: whether an absent
 * field is acceptable stays the presence checks' question, exactly as before
 * (no subject is still "subject is required"; a `null` `text` beside a string
 * `html` still sends).
 */
function assertTextField(value: unknown, field: MessageTextField): void {
  if (value === undefined || value === null || typeof value === 'string') return;
  throw new Error(`VALIDATION_FAILED: \`${field}\` must be a string, not ${kindOf(value)}`);
}

/** A JSON-shaped object: an `Object` or a null-prototype object. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** How an attachment refusal names a value's kind; never the value itself. */
function attachmentKindOf(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (ArrayBuffer.isView(value)) return 'a typed array';
  if (value instanceof ArrayBuffer) return 'an ArrayBuffer';
  if (typeof (value as { pipe?: unknown }).pipe === 'function') return 'a stream';
  if (typeof value === 'object' && !Array.isArray(value) && !isPlainObject(value)) return 'a class instance';
  return kindOf(value);
}

/**
 * An attachment's content is a string or a Buffer — the whole of
 * `EmailAttachment.content`, judged where an in-process caller or a JSON body
 * can carry any value.
 *
 * `attachments`, when present and not `null`, is an array of plain objects,
 * and each one's `content` is a `string` or a `Buffer` (`Buffer.isBuffer`).
 * Anything else — a missing or `null` `content`, an object, a typed array
 * other than a `Buffer`, a stream, a non-array `attachments`, a `null`
 * element — is the caller's `VALIDATION_FAILED`, naming the position and the
 * kind and never the value, refused before any `sys_email` delivery row or
 * transport call (the same refusal path as {@link assertTextField}).
 */
function assertAttachments(value: unknown): void {
  if (value === undefined || value === null) return;
  if (!Array.isArray(value)) {
    throw new Error(`VALIDATION_FAILED: \`attachments\` must be an array, not ${attachmentKindOf(value)}`);
  }
  for (let i = 0; i < value.length; i++) {
    const attachment: unknown = value[i];
    if (!isPlainObject(attachment)) {
      throw new Error(
        `VALIDATION_FAILED: \`attachments[${i}]\` must be a plain object, not ${attachmentKindOf(attachment)}`,
      );
    }
    const content = attachment.content;
    if (typeof content === 'string' || Buffer.isBuffer(content)) continue;
    throw new Error(
      `VALIDATION_FAILED: \`attachments[${i}].content\` must be a string or a Buffer, not ${attachmentKindOf(content)}`,
    );
  }
}

/**
 * Validate input + apply default-from + canonicalize recipients.
 * Throws Error('VALIDATION_FAILED: REASON') for malformed payloads — a
 * non-string `subject` / `text` / `html` ({@link assertTextField}), an
 * attachment whose content is not a string or a Buffer
 * ({@link assertAttachments}) and a malformed caller-supplied address
 * (`to` / `cc` / `bcc` / `replyTo`) included. An unsendable `from` is the one malformed address that is NOT a
 * `VALIDATION_FAILED`: see {@link formatCallerAddress}.
 */
export function normalizeMessage(
  input: SendEmailInput,
  defaultFrom?: EmailAddress,
): NormalizedEmailMessage {
  if (!input || typeof input !== 'object') {
    throw new Error('VALIDATION_FAILED: input must be an object');
  }
  assertTextField(input.subject, 'subject');
  assertTextField(input.text, 'text');
  assertTextField(input.html, 'html');
  assertAttachments(input.attachments);
  const subject = String(input.subject ?? '').trim();
  if (!subject) throw new Error('VALIDATION_FAILED: subject is required');
  if (!input.text && !input.html) {
    throw new Error('VALIDATION_FAILED: at least one of text or html is required');
  }
  const toArr = listToArray(input.to, 'to');
  if (!toArr || toArr.length === 0) {
    throw new Error('VALIDATION_FAILED: at least one recipient (to) is required');
  }
  const fromCandidate = input.from ?? defaultFrom;
  if (!fromCandidate) {
    throw new Error('VALIDATION_FAILED: from address required (set options.defaultFrom or pass input.from)');
  }
  const from = formatAddress(fromCandidate);

  const msg: NormalizedEmailMessage = {
    to: toArr,
    from,
    subject,
    ...(input.text !== undefined ? { text: input.text } : {}),
    ...(input.html !== undefined ? { html: input.html } : {}),
  };
  const cc = listToArray(input.cc, 'cc');
  if (cc && cc.length > 0) msg.cc = cc;
  const bcc = listToArray(input.bcc, 'bcc');
  if (bcc && bcc.length > 0) msg.bcc = bcc;
  if (input.replyTo) msg.replyTo = formatCallerAddress(input.replyTo, 'replyTo');
  if (input.attachments && input.attachments.length > 0) msg.attachments = input.attachments;
  if (input.headers && Object.keys(input.headers).length > 0) msg.headers = input.headers;
  // An html-only message gets its text part here, before the row is written,
  // so a row-based re-delivery sends the same text (ruling 7480619614).
  return withDerivedTextPart(msg);
}

/**
 * What a `sys_email` envelope column says when the rejected input carried
 * nothing usable for it. Non-empty on purpose: `from_address`, `to_addresses`
 * and `subject` are `required: true` on the object, so an empty string would
 * make the rejection record itself unwritable — and "the caller supplied no
 * recipient" is exactly the fact the row exists to preserve.
 */
const UNSTATED_COLUMN = '(none)';

/**
 * Render an address for the REJECTION record — never for delivery.
 *
 * Deliberately not {@link formatAddress}: the message is here precisely
 * because canonicalization threw, so the row records what the caller actually
 * passed, verbatim, rather than throwing a second time while trying to
 * describe the first throw.
 *
 * It judges nothing — {@link formatCallerAddress} is the one place a caller's
 * address shape is refused — so it reads every part as `unknown` (#29891): a
 * JSON body can carry a number, object, array or `null` as a display name,
 * and calling `.trim()` on one turned the caller's 400 into a 500. A
 * non-string name is left out of the row; the `error` column already names it.
 */
function rawAddressText(v: EmailAddress | EmailAddress[] | undefined): string {
  if (v == null) return '';
  const one = (a: EmailAddress): string => {
    if (a == null) return '';
    if (typeof a === 'string') return a.trim();
    if (typeof a !== 'object') return '';
    const address = String(a.address ?? '').trim();
    const rawName: unknown = a.name;
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    return name ? `${name} <${address}>` : address;
  };
  return (Array.isArray(v) ? v : [v]).map(one).filter(Boolean).join(', ');
}

/** Split a persisted comma-separated address column back into a list. */
function splitAddresses(v: unknown): string[] {
  if (v == null) return [];
  return String(v)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Reconstruct a NormalizedEmailMessage from a persisted `sys_email` row
 * (the outbox-drain path). Addresses are already canonicalized at insert
 * time, so this re-splits the stored columns rather than re-validating.
 * Throws when the row lacks the minimum fields needed to send.
 */
export function rowToNormalized(row: Record<string, any>): NormalizedEmailMessage {
  const msg = rowEnvelope(row);
  // Headers and attachments (#5177). Both decoders return `undefined` for a
  // row that simply has no such column — every row written before #5177 — and
  // THROW for a column that is present but does not describe what it claims
  // to. Throwing here is the point: the caller (`deliverPersistedRow`) turns
  // it into a `failed` row carrying the reason, which is strictly better than
  // handing the transport a message with an attachment quietly missing.
  //
  // A row whose attachments live in storage (#5172) also throws here: this
  // entry point cannot fetch, and "cannot fetch" must never quietly become
  // "send it without". Use {@link rowToNormalizedAsync} where a fetch is
  // possible.
  const attachments = decodeAttachmentsFromRow(row.attachments_json);
  if (attachments) msg.attachments = attachments;
  return msg;
}

/**
 * {@link rowToNormalized}, able to fetch out-of-row attachment content
 * (#5172).
 *
 * The two share ONE validator (`readAttachmentColumn`) and one verifier
 * (`materializeAttachment`), so a storage-backed attachment is checked against
 * `size` and `hash` exactly as an in-row one is — a backend that returns a
 * truncated object is as unacceptable as a truncated column.
 */
export async function rowToNormalizedAsync(
  row: Record<string, any>,
  opts?: RowToNormalizedOptions,
): Promise<NormalizedEmailMessage> {
  const msg = rowEnvelope(row);
  const attachments = await decodeAttachmentsFromRowAsync(row.attachments_json, opts?.fetchContent);
  if (attachments) msg.attachments = attachments;
  return msg;
}

/** Everything a row says about a message except its attachments. */
function rowEnvelope(row: Record<string, any>): NormalizedEmailMessage {
  const to = splitAddresses(row.to_addresses);
  if (to.length === 0) throw new Error('VALIDATION_FAILED: row has no to_addresses');
  const from = String(row.from_address ?? '').trim();
  if (!from) throw new Error('VALIDATION_FAILED: row has no from_address');
  const subject = String(row.subject ?? '').trim();
  if (!subject) throw new Error('VALIDATION_FAILED: row has no subject');
  const text = row.body_text;
  const html = row.body_html;
  if ((text == null || text === '') && (html == null || html === '')) {
    throw new Error('VALIDATION_FAILED: row has neither body_text nor body_html');
  }
  const msg: NormalizedEmailMessage = {
    to,
    from,
    subject,
    ...(text != null && text !== '' ? { text: String(text) } : {}),
    ...(html != null && html !== '' ? { html: String(html) } : {}),
  };
  const cc = splitAddresses(row.cc_addresses);
  if (cc.length > 0) msg.cc = cc;
  const bcc = splitAddresses(row.bcc_addresses);
  if (bcc.length > 0) msg.bcc = bcc;
  if (row.reply_to) msg.replyTo = String(row.reply_to);
  const headers = decodeHeadersFromRow(row.headers_json);
  if (headers) msg.headers = headers;
  return msg;
}

/**
 * Development transport — never actually sends. Logs to the provided
 * logger and returns a synthetic Message-ID. Useful for local dev,
 * tests, and "dry run" environments.
 *
 * It answers `outcome: 'logged'`, the typed statement that nothing was
 * delivered, so the service records the row as `logged` rather than `sent`.
 */
export class LogTransport implements IEmailTransport {
  private counter = 0;
  constructor(private readonly logger?: { info: (msg: string, meta?: any) => void }) {}
  async send(message: NormalizedEmailMessage): Promise<TransportSendResult> {
    const messageId = `<dev-${Date.now()}-${++this.counter}@objectstack.local>`;
    this.logger?.info('[LogTransport] would send email', {
      messageId,
      to: message.to,
      from: message.from,
      subject: message.subject,
      hasText: !!message.text,
      hasHtml: !!message.html,
      attachments: message.attachments?.length ?? 0,
    });
    return { messageId, response: 'logged', outcome: 'logged' };
  }
}

/**
 * Generate a UUID-like id without pulling crypto in test contexts.
 * Uses crypto.randomUUID when available, falls back to a v4-shaped
 * random string. NOT cryptographically secure when the fallback is
 * used; the only consumer is local row identifiers, never tokens.
 */
function newId(): string {
  try {
    const g = (globalThis as any).crypto;
    if (g?.randomUUID) return g.randomUUID();
  } catch { /* fall through */ }
  const hex = (n: number) => Math.floor(Math.random() * 16 ** n).toString(16).padStart(n, '0');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

/**
 * The locale a template resolves to when the caller names none.
 *
 * Declared, not inferred: `SendTemplateInput.locale` (spec contract),
 * `EmailTemplateDefinitionSchema.locale` and the `sys_email_template` object
 * doc all say the service falls back to `en-US`. #7731 is what happened while
 * one seam of the chain answered "whichever row the driver yields first"
 * instead — a no-locale send rendered zh-CN out of an en-US + zh-CN bundle.
 */
export const DEFAULT_TEMPLATE_LOCALE = 'en-US';

/**
 * Template loader. EmailServicePlugin injects the registry loader
 * (`createRegistryEmailTemplateLoader`) on `kernel:ready`. Returns the
 * template `(name, locale)` resolves to under the exact rule below — there is
 * no "best match" and no language-subtag folding — or `null` when none exists.
 * An inactive template is returned; the service refuses it (`TEMPLATE_INACTIVE`).
 *
 * `locale` set → an EXACT match for that locale, or `null`; the en-US fallback
 * lives in {@link EmailService.sendTemplate}'s ladder rather than in the
 * loader, so a replacement loader cannot relocate the documented default.
 * `locale` undefined → the loader's own deterministic best answer for the name
 * (see `createRegistryEmailTemplateLoader`), which `sendTemplate` consults only
 * as a last resort, when the bundle carries no en-US member at all.
 *
 * `options.callerPackageId` is the package the send is made from
 * (`SendTemplateInput.callerPackageId`): the registry loader resolves the
 * name from it (ADR-0150 D3). Absent, the name keeps its bare-name meaning. A
 * replacement loader that keys on `(name, locale)` alone may ignore it.
 */
export interface TemplateLoader {
  load(name: string, locale: string | undefined, options?: TemplateLoadOptions): Promise<EmailTemplateRow | null>;
}

/** What a {@link TemplateLoader} read is asked beside `(name, locale)`. */
export interface TemplateLoadOptions {
  /** The package the send is made from; absent or `null`, a caller with no package (ADR-0150 D3). */
  callerPackageId?: string | null;
  /**
   * [#39566] Read each locale member's PENDING DRAFT where one exists
   * (`RenderTemplateInput.previewDrafts`). Passed by `renderTemplate` alone,
   * never by `sendTemplate`: a send reads the published template only. The
   * row answered from a draft carries `draft: true`. A loader that cannot read
   * drafts answers the published row, unmarked.
   */
  previewDrafts?: boolean;
}

/**
 * [#28880] The built-in registry loader's own capability, kept off
 * {@link TemplateLoader} and out of the package's exports: under this key it
 * answers the locale tags a template name's bundle carries, sorted ascending.
 * With it, {@link EmailService}'s ladder folds a named locale against that
 * list (`resolveBundleLocale`) before loading the resolved tag exactly, and
 * the stack's declared fallback joins the ladder. A loader without it — any
 * replacement loader — answers the exact ladder it always did.
 */
export const TEMPLATE_BUNDLE_LOCALES = Symbol('@objectstack/plugin-email:template-bundle-locales');

/** What the built-in loader answers under {@link TEMPLATE_BUNDLE_LOCALES}. */
export type TemplateBundleLocales = (name: string, options?: TemplateLoadOptions) => Promise<string[]>;

/**
 * [#39566] The built-in registry loader's second private capability, kept off
 * {@link TemplateLoader} like {@link TEMPLATE_BUNDLE_LOCALES}: under this key it
 * answers the publish verdict of the pending draft of `(name, locale)` that a
 * `previewDrafts` load read — the metadata draft read's `_diagnostics`. Asked
 * only for a row marked `draft`, after it rendered.
 */
export const TEMPLATE_DRAFT_VERDICT = Symbol('@objectstack/plugin-email:template-draft-verdict');

/** What the built-in loader answers under {@link TEMPLATE_DRAFT_VERDICT}. */
export type TemplateDraftVerdict = (
  name: string,
  locale: string,
  options?: TemplateLoadOptions,
) => Promise<RenderedTemplateVersion['publishVerdict']>;

/**
 * What the loader answers: the render input of one resolved `email_template`
 * definition, spelled as the `sys_email_template` columns were — the shape
 * the renderer has always read. No row backs it any more; the registry
 * loader projects the definition into it.
 */
export interface EmailTemplateRow {
  name: string;
  locale: string;
  subject: string;
  body_html: string;
  body_text?: string | null;
  from_name?: string | null;
  from_address?: string | null;
  reply_to?: string | null;
  active?: boolean;
  variables_json?: string | null;
  /**
   * [#39566] `true` when the row is the member's pending draft, read only under
   * {@link TemplateLoadOptions.previewDrafts}; absent for a published row.
   */
  draft?: boolean;
}

export interface EmailServiceOptions {
  transport: IEmailTransport;
  defaultFrom?: EmailAddress;
  /** Persist each attempt to sys_email. Omit to disable persistence. */
  persistence?: EmailPersistence;
  /** Resolve named templates for sendTemplate(). Omit to disable templates. */
  templateLoader?: TemplateLoader;
  /** Retry attempts on transport throw. Default 0 (no retry). */
  retries?: number;
  /** Logger for diagnostic output. */
  logger?: { info: (msg: string, meta?: any) => void; warn: (msg: string, meta?: any) => void; error?: (msg: string, meta?: any) => void };
  /** Default render context merged into every sendTemplate call (e.g. `{ appName }`). */
  defaultTemplateContext?: Record<string, unknown>;
  /**
   * Durable delivery through the `queue` service (#5160). Set ⇒ `send()`
   * persists the `sys_email` row, publishes {@link EMAIL_SEND_QUEUE}
   * referencing it, and returns `status: 'queued'` immediately. Unset ⇒
   * inline delivery (the default, unchanged).
   */
  queueDelivery?: EmailQueueDelivery;
  /**
   * Out-of-row attachment content through the `storage` capability
   * (#5172). Set ⇒ a message whose attachments exceed
   * {@link SYS_EMAIL_ATTACHMENT_LIMIT_BYTES} can still be queued, with its
   * content in storage and a reference on the row. Unset (or unresolvable) ⇒
   * such a message keeps falling back to inline delivery, whole, and the
   * fallback says why.
   *
   * Only ever consulted in queue mode: out-of-row content exists to make
   * DURABLE delivery possible, and inline delivery already has the message in
   * memory.
   */
  attachmentStorage?: EmailAttachmentStorage;
}

/**
 * Concrete IEmailService implementation.
 *
 * Inline flow (the default):
 *   1. Validate + normalize input (throws on bad input).
 *   2. Persist queued row to sys_email (best-effort; failures logged).
 *   3. Call transport.send(); on success, update row to sent +
 *      timestamp + messageId. On failure, mark failed + error.
 *   4. Return SendEmailResult with the persisted row id (or a fresh
 *      id when persistence is disabled).
 *
 * Queue flow (`options.queueDelivery` wired, #5160) — steps 1-2 identical,
 * then publish {@link EMAIL_SEND_QUEUE} referencing the row and return
 * `status: 'queued'`. A worker later calls {@link deliverPersistedRow} on
 * that same row, so step 3 happens out of process and survives a restart.
 *
 * **Retries live in exactly one layer.** Inline, `options.retries` drives the
 * loop in `deliverNormalized`. Queued, the SAME number becomes the queue's
 * `maxAttempts` (`retries + 1` total attempts) and the row loop is pinned to
 * one attempt per delivery. Flipping the mode changes WHERE a retry happens
 * — durable and backed off, instead of in-process and capped at 2s — never
 * HOW MANY happen, and the two layers can never multiply into 5x5.
 */
export class EmailService implements IEmailService {
  /**
   * Row ids the service is itself delivering (via `send()`). The
   * EmailServicePlugin's sys_email afterInsert drain hook consults this
   * set and skips these rows, so a service-originated `queued` insert is
   * delivered exactly once (by `send()`) — never double-sent by the hook.
   * App-originated raw inserts are absent here, so the hook handles them.
   */
  private readonly managedRowIds = new Set<string>();

  /** [#28880] The stack's declared fallback locale, read at each resolve. Unset ⇒ none declared. */
  private templateFallbackLocale?: () => string | undefined;

  /**
   * Where an `option` hole's labels come from (the served objects and the
   * i18n service), read at each render. Unset, or answering `undefined`, ⇒ no
   * label table is built, and a template with an `option` hole is refused
   * `TEMPLATE_INVALID` by the renderer.
   */
  private optionLabelSources?: () => OptionLabelSources | undefined;

  /**
   * Set once queue delivery has been reported as unavailable, so the
   * degradation is stated at the FIRST send and not on every one
   * (AGENTS.md — "say it once, at the first degradation").
   */
  private queueDegradationReported = false;

  /**
   * Set once an attachment OFFLOAD failure has been reported, so a flapping
   * storage backend states the degradation at its first message instead of on
   * every one. Re-armed by {@link setQueueDelivery} /
   * {@link setAttachmentStorage}, i.e. whenever the operator changes the
   * configuration this verdict was about.
   */
  private attachmentStorageDegradationReported = false;

  constructor(public options: EmailServiceOptions) {
    if (!options.transport) throw new Error('EmailService: transport is required');
  }

  /** True when this row id is currently being delivered by `send()`. */
  isServiceManaged(id: string): boolean {
    return this.managedRowIds.has(id);
  }

  /** Wire (or replace) the template loader after construction. */
  setTemplateLoader(loader: TemplateLoader): void {
    this.options.templateLoader = loader;
  }

  /**
   * [#28880] Wire the stack's declared fallback locale (`i18n.fallbackLocale`,
   * else `defaultLocale`, as the i18n service's `getFallbackLocale` answers
   * it). Read at each resolve, so a later-registered i18n service is seen.
   */
  setTemplateFallbackLocale(read: () => string | undefined): void {
    this.templateFallbackLocale = read;
  }

  /**
   * Wire where a template's `{{ stage | option:opportunity.stage }}` holes
   * read their option labels: the served object by name and the i18n
   * service. Read at each render, so services registered after this one are
   * seen.
   */
  setOptionLabelSources(read: () => OptionLabelSources | undefined): void {
    this.optionLabelSources = read;
  }

  private declaredFallbackLocale(): string | undefined {
    try {
      const declared = this.templateFallbackLocale?.();
      return typeof declared === 'string' && declared.trim() ? declared.trim() : undefined;
    } catch {
      return undefined;
    }
  }

  /** Wire (or replace) persistence after construction. */
  setPersistence(persistence: EmailPersistence | undefined): void {
    this.options.persistence = persistence;
  }

  /**
   * Hot-swap the underlying transport. Used by EmailServicePlugin when
   * the `mail` settings namespace changes (e.g. SMTP host updated in
   * the admin UI) so subsequent `send()` calls go through the new
   * transport without restarting the process.
   */
  setTransport(transport: IEmailTransport): void {
    this.options.transport = transport;
  }

  /**
   * `IEmailService.isConfigured` — whether mail sent through this service is
   * delivered. `false` while the active transport is the {@link LogTransport}
   * (it only logs, in every environment), `true` for any other transport.
   * Read from the live transport on every call, so it follows
   * {@link setTransport} hot swaps from the `mail` settings namespace.
   */
  isConfigured(): boolean {
    return !(this.options.transport instanceof LogTransport);
  }

  /**
   * `IEmailService.getDefaultFrom` — the sender {@link send} applies when the
   * input names none, read live so it follows {@link setDefaultFrom} from the
   * `mail` settings namespace.
   */
  getDefaultFrom(): EmailAddress | undefined {
    return this.options.defaultFrom;
  }

  /** Replace the default `from` address used when callers omit `input.from`. */
  setDefaultFrom(from: EmailAddress | undefined): void {
    this.options.defaultFrom = from;
  }

  /**
   * Turn durable queue delivery on (pass the wiring) or off (pass
   * `undefined`) on a running service — the `mail` settings toggle path.
   * Re-arms the one-shot degradation report so a re-enable is allowed to
   * speak again.
   */
  setQueueDelivery(queueDelivery: EmailQueueDelivery | undefined): void {
    this.options.queueDelivery = queueDelivery;
    this.queueDegradationReported = false;
    this.attachmentStorageDegradationReported = false;
  }

  /**
   * Wire (or unwire) out-of-row attachment storage on a running service
   * (#5172). Re-arms the one-shot degradation report, so mounting storage
   * after a complaint is allowed to complain again if it still cannot work.
   */
  setAttachmentStorage(attachmentStorage: EmailAttachmentStorage | undefined): void {
    this.options.attachmentStorage = attachmentStorage;
    this.attachmentStorageDegradationReported = false;
  }

  /**
   * Send through the configured delivery mode: durable queue when
   * {@link EmailServiceOptions.queueDelivery} is wired AND usable,
   * inline otherwise.
   */
  async send(input: SendEmailInput): Promise<SendEmailResult> {
    return this.sendInternal(input, true);
  }

  /**
   * Send **synchronously through the transport**, never the queue.
   *
   * Two callers need this regardless of the configured mode:
   *  - `mail/test` — the "Send test email" button must answer with the SMTP
   *    server's own words ("535 authentication failed"), and "queued" is
   *    exactly the kind of non-answer #5087 removed from that button;
   *  - the `email.send.async` subscriber's legacy arm, where the payload is a
   *    raw `SendEmailInput` — routing that back through `send()` in queue
   *    mode would re-publish the message it is currently consuming.
   */
  async sendInline(input: SendEmailInput): Promise<SendEmailResult> {
    return this.sendInternal(input, false);
  }

  /**
   * `delivered`, when given, holds the faces the recipient receives in place
   * of the stored row's (`SendTemplateInput.deliverOnlyData`): the row is written
   * from `input`, the transport is handed `delivered`, and the send is inline,
   * because the queue delivers from the row.
   */
  private async sendInternal(
    input: SendEmailInput,
    allowQueue: boolean,
    delivered?: RenderTemplateResult,
  ): Promise<SendEmailResult> {
    if (delivered) allowQueue = false;
    let normalized: NormalizedEmailMessage;
    try {
      assertIdentityMailCarriesNoOrganization(input);
      normalized = normalizeMessage(input, this.options.defaultFrom);
    } catch (err: any) {
      // Validation failures must surface to the caller — AND leave a record.
      //
      // This is the ONE window in which a send could fail without producing a
      // `sys_email` row at all: everything below persists first and finalizes
      // the same row, so a transport failure is already an audit row at
      // `status:'failed'`. A message rejected HERE used to vanish, and the
      // caller's own error handling is not a substitute — better-auth runs
      // `sendVerificationEmail` through `runInBackgroundOrAwait`, which logs
      // the throw and swallows it, so the only durable evidence a deployment
      // has that its verification mail never left is the row written here.
      await this.recordRejectedMessage(input, err);
      throw err;
    }

    // Encode the attachments ONCE (#5177). The same verdict answers both
    // questions that follow — "may this message be queued?" and "what goes in
    // `attachments_json`?" — so the row can never disagree with the routing
    // decision (e.g. an over-limit message queued against a column that was
    // never written).
    //
    // Skipped entirely without persistence: there is no row to write the
    // column to and no queue job that could reference one (queue delivery
    // reports that as its own degradation, below), so base64-ing a large
    // attachment for nobody is pure cost on the path that opted out of
    // persistence.
    let encodedAttachments: EncodedAttachments = this.options.persistence
      ? encodeAttachmentsForRow(normalized.attachments)
      : { kind: 'none' };
    // A second check of the rule `normalizeMessage` already enforces: an
    // attachment's content is a string or a Buffer. Unreachable from `send`
    // while that refusal stands; if the two ever disagree, the send stops
    // here — before any row, queue job or transport call — and never falls
    // back to delivering the message inline.
    if (encodedAttachments.kind === 'unsupported') {
      throw new Error(
        'EmailService: an attachment passed validation with content that is not a string or a Buffer — '
        + 'normalizeMessage and the sys_email attachment encoder disagree about EmailAttachment.content. '
        + 'The message was not sent.',
      );
    }

    // The row id is minted BEFORE the offload because the storage key embeds
    // it (`sys_email/attachments/<rowId>/…`) and the content must be in place
    // before the row that references it is inserted. The other order — insert,
    // then upload, then patch the row — would make a `queued` row observable
    // while it under-describes its own message, which the boot sweep would
    // then deliver stripped.
    const id = newId();
    // The log this message is recorded in, decided once: every write and
    // every job below names the same object (ADR-0131 D7, Q2 A).
    const object = emailLogObjectOf(input);

    // ── OUT-OF-ROW ATTACHMENT CONTENT (#5172) ──────────────────────────────
    // Over the in-row budget, in queue mode, with the storage capability
    // mounted: the content goes to storage and the row carries a reference, so
    // this message gets the same durability as every other. Anything missing
    // here leaves `over-limit` standing — inline delivery, whole, with the
    // reason attached to the one line the operator sees.
    if (allowQueue && encodedAttachments.kind === 'over-limit') {
      encodedAttachments = await this.offloadAttachments(id, normalized, encodedAttachments);
    }

    // `undefined` ⇒ every statement below is the pre-#5160 inline path.
    const queue = allowQueue ? this.resolveQueueForSend(encodedAttachments) : undefined;
    const headersJson = encodeHeadersForRow(normalized.headers);
    const baseRow: Record<string, any> = {
      id,
      from_address: normalized.from,
      to_addresses: normalized.to.join(', '),
      ...(normalized.cc?.length ? { cc_addresses: normalized.cc.join(', ') } : {}),
      ...(normalized.bcc?.length ? { bcc_addresses: normalized.bcc.join(', ') } : {}),
      ...(normalized.replyTo ? { reply_to: normalized.replyTo } : {}),
      subject: normalized.subject,
      ...(normalized.text !== undefined ? { body_text: normalized.text } : {}),
      ...(normalized.html !== undefined ? { body_html: normalized.html } : {}),
      // Written in BOTH delivery modes, not only the queued one. Two reasons:
      // the row is the audit record of what was actually sent, and the boot
      // sweep (#5161) re-delivers stranded rows in inline mode too — a row
      // that survived a crash without its headers/attachments would be
      // re-sent stripped, which is the exact loss these columns exist to
      // prevent. Over-limit attachments store NOTHING (see the verdict
      // above), so the row stays bounded.
      ...(headersJson !== undefined ? { headers_json: headersJson } : {}),
      ...(encodedAttachments.kind === 'inline' || encodedAttachments.kind === 'storage'
        ? { attachments_json: encodedAttachments.json }
        : {}),
      ...(input.relatedObject ? { related_object: input.relatedObject } : {}),
      ...(input.relatedId ? { related_id: input.relatedId } : {}),
      ...(input.sentBy ? { sent_by: input.sentBy } : {}),
      // Commit b706af987 — pass-through ONLY. This writer runs under a constant system
      // context, so the input's organization is the one fact it may stamp:
      // no resolution, no default, no fabrication (a wrong organization_id is
      // worse than a null). Absent ⇒ the column stays unwritten. Identity mail
      // never reaches here with one (refused above): its log has no column.
      ...(input.organizationId ? { organization_id: input.organizationId } : {}),
      status: 'queued',
      attempt_count: 0,
    };

    // Reserve the row id BEFORE persistence.insert so the drain hook
    // (which fires synchronously inside that insert) sees it as managed
    // and skips it — `send()` owns this row's delivery.
    //
    // ONE id, reserved once and released once. `EmailPersistence.insert` is
    // contractually required to confirm the id it was handed (#5523), so there
    // is no second identity for this row to reserve: the drain hook, the boot
    // outbox sweep, the attachment storage keys and the queued job all name
    // `id`. An implementation that returns something else is rejected below,
    // before delivery — the service does not adopt the substitute.
    this.managedRowIds.add(id);
    try {
      // Did the row land? That is the only thing the insert's answer tells us
      // (the id is already known), so it is a boolean and not an id.
      let rowPersisted = false;
      if (this.options.persistence) {
        let res: { id: string } | string | undefined;
        let insertThrew = false;
        try {
          res = await this.options.persistence.insert(baseRow, object);
        } catch (err: any) {
          insertThrew = true;
          this.options.logger?.warn(`EmailService: ${object} persist failed (non-fatal)`, { error: err?.message });
        }
        if (!insertThrew) {
          // Deliberately OUTSIDE the catch above. An insert that *fails* is an
          // operational condition the service is built to ride out (the mail
          // still goes, inline, with a warning). An insert that succeeds while
          // renaming the row is a WIRING defect: tolerate it and the drain hook
          // double-sends this very message. So it escapes the non-fatal path,
          // and it is raised here — before any delivery below — rather than
          // after the second copy has already gone out.
          assertInsertConfirmedRowId(res, id);
          rowPersisted = true;
        }
      }
      const storageKeys = encodedAttachments.kind === 'storage' ? encodedAttachments.keys : [];
      if (!rowPersisted && storageKeys.length > 0) {
        // Content was uploaded for a row that does not exist. No row will ever
        // reference these bytes, so nothing will ever reclaim them either —
        // delete them here rather than create the one orphan class this design
        // is built to make impossible.
        await this.discardOrphanedAttachmentContent(storageKeys, 'the sys_email row could not be persisted');
      }
      if (!rowPersisted && input.requireLogRow === true) {
        // The caller sends only what the mail log records (`SendEmailInput.requireLogRow`):
        // refused before any delivery, so nothing goes out unrecorded.
        throw Object.assign(
          new Error(
            `SERVICE_UNAVAILABLE: the message was not sent, because the mail log (${object}) could not record it. Try again later.`,
          ),
          { code: 'SERVICE_UNAVAILABLE', status: 503, statusCode: 503 },
        );
      }
      if (queue) {
        // Queue mode delivers the ROW, so a row that never landed leaves the
        // job with nothing to reference. Deliver inline instead of publishing
        // a job that can only fail — the insert failure was already reported
        // above, and dropping the message would be the worse answer.
        if (!rowPersisted) {
          this.reportQueueDegradation(
            'the sys_email row could not be persisted, so a queued job would have nothing to deliver',
          );
        } else if (await this.publishRow(queue, id, object)) {
          // The row is in the database at `queued` and the job is in the
          // queue's own store: a process death here loses neither.
          return { id, status: 'queued' };
        }
      }
      // Inline delivery of a message whose content IS in storage (the publish
      // failed, or queue mode is off for this send): the in-memory message is
      // still whole, so the mail goes out — and the content still has to be
      // reclaimed afterwards, which is why the keys travel with the delivery.
      const outgoing: NormalizedEmailMessage = delivered
        ? { ...normalized, subject: delivered.subject, html: delivered.html, text: delivered.text }
        : normalized;
      return await this.deliverNormalized(id, outgoing, undefined, storageKeys, object);
    } finally {
      // Release EXACTLY what was reserved above — the one id, and only here.
      // Here and not earlier: the reservation has to outlive the whole body,
      // because in inline mode the delivery (and the `sent`/`failed` update of
      // this very row) happens inside the try, and a sweep that ran mid-flight
      // must still see the row as `send()`'s. Once this returns, ownership is
      // over in both modes: inline delivery is finished, and a queued row is
      // the worker's — with the row committed at `queued`, re-checkable, which
      // is what makes the boot sweep a backstop rather than a double-send.
      this.managedRowIds.delete(id);
    }
  }

  /**
   * Write the `sys_email` record for a message REJECTED before delivery —
   * a `normalizeMessage` throw (bad/absent `from`, no recipient, no subject,
   * no body, a non-string `subject` / `text` / `html`).
   *
   * ## Why a row for something that was never sent
   * `sys_email` is documented as the log of "every email the platform has
   * tried to deliver", and until this existed the one class it did NOT record
   * was the class nobody can otherwise see: the caller's error handling may be
   * a `catch` that logs (better-auth's background-task runner is exactly
   * that), so the attempt left no trace an operator could query. `status` and
   * `error` say what happened; the envelope columns say which message it was.
   *
   * ## Why the row is safe to insert
   * It lands at `status:'failed'`, and BOTH re-delivery paths gate on
   * `status === 'queued'` — the `afterInsert` outbox drain hook and the boot
   * `sweepStrandedOutbox`. So a rejection record can never be picked up and
   * "re-delivered": the message was never acceptable in the first place.
   *
   * ## Why it never throws
   * It runs on a path that is already failing and whose error belongs to the
   * caller. A persistence failure here is reported at `warn` and swallowed —
   * the same non-fatal treatment the happy path gives a failed insert — so
   * this can never replace the caller's real error with a storage one.
   */
  private async recordRejectedMessage(input: SendEmailInput, err: unknown): Promise<void> {
    const persistence = this.options.persistence;
    if (!persistence) return;
    const reason = String((err as any)?.message ?? err ?? 'rejected').slice(0, 900);
    const raw = (input ?? {}) as Partial<SendEmailInput>;
    // Recorded in the log the message was meant for. Identity mail's log has
    // no organization column, so a refused `organizationId` beside
    // `identityMail` (one of the rejections recorded here) is not written.
    const object = emailLogObjectOf(raw);
    const row: Record<string, any> = {
      id: newId(),
      from_address: rawAddressText(raw.from ?? this.options.defaultFrom) || UNSTATED_COLUMN,
      to_addresses: rawAddressText(raw.to) || UNSTATED_COLUMN,
      ...(rawAddressText(raw.cc) ? { cc_addresses: rawAddressText(raw.cc) } : {}),
      ...(rawAddressText(raw.bcc) ? { bcc_addresses: rawAddressText(raw.bcc) } : {}),
      ...(rawAddressText(raw.replyTo) ? { reply_to: rawAddressText(raw.replyTo) } : {}),
      // Only a string is recorded, as for the body columns below: a
      // non-string subject is one of the refusals recorded here, and
      // `String()` on it either invents `[object Object]` or THROWS (an object
      // whose own `toString` is not callable), which would replace the
      // caller's `VALIDATION_FAILED` with a TypeError — a 500, and no row.
      subject: (typeof raw.subject === 'string' ? raw.subject.trim() : '') || UNSTATED_COLUMN,
      ...(typeof raw.text === 'string' ? { body_text: raw.text } : {}),
      ...(typeof raw.html === 'string' ? { body_html: raw.html } : {}),
      ...(raw.relatedObject ? { related_object: raw.relatedObject } : {}),
      ...(raw.relatedId ? { related_id: raw.relatedId } : {}),
      ...(raw.sentBy ? { sent_by: raw.sentBy } : {}),
      ...(raw.organizationId && object === TENANT_EMAIL_OBJECT ? { organization_id: raw.organizationId } : {}),
      status: 'failed',
      // Prefixed so the column distinguishes the two ways a send fails: this
      // message never reached a transport, so reading it as "the SMTP host
      // rejected us" would send an operator to the wrong system.
      error: `rejected before delivery: ${reason}`,
      attempt_count: 0,
    };
    try {
      await persistence.insert(row, object);
    } catch (persistErr: any) {
      this.options.logger?.warn(
        `EmailService: ${object} rejection record could not be persisted (non-fatal)`,
        { error: persistErr?.message, rejection: reason },
      );
    }
  }

  /**
   * Resolve the queue to publish THIS message to, or `undefined` to deliver
   * it inline.
   *
   * Returning `undefined` is never silent when queue delivery was asked for,
   * but the level distinguishes two different things:
   *
   *  - the wiring is **broken** (no queue service, no persistence) — the
   *    durability the operator switched on is not in force while everything
   *    still looks normal, so that is reported at `error`, once, with the fix;
   *  - this one message is **outside what a row can carry** (attachments over
   *    the budget) — nothing regressed, the outcome is exactly the pre-#5160
   *    inline path, so it is stated at `info`.
   *
   * Mail keeps flowing either way — what degrades is persistence of the
   * retry, not delivery, so a missing queue must not become a missing email.
   */
  private resolveQueueForSend(encodedAttachments: EncodedAttachments): IQueueService | undefined {
    const wiring = this.options.queueDelivery;
    if (!wiring) return undefined;

    // Custom headers are NO LONGER a reason to refuse the queue (#5177):
    // `headers_json` carries them and `rowToNormalized` rebuilds them.
    //
    // Attachments are queueable too, up to the row budget. Past it, the row
    // deliberately carries nothing, so a queued job could only deliver the
    // message stripped — silent data loss dressed as durability. Fall back to
    // inline delivery, where the in-memory message is still whole. This is
    // not a failure and does not degrade anything that was previously
    // working: the outcome is exactly today's behaviour, which is why it is
    // stated at `info` and not `error`.
    if (encodedAttachments.kind === 'over-limit') {
      this.options.logger?.info(
        `EmailService: queue delivery skipped for one message — its attachments total `
        + `${encodedAttachments.totalBytes} bytes, over the ${SYS_EMAIL_ATTACHMENT_LIMIT_BYTES}-byte limit a `
        + 'sys_email row carries, so the message was delivered inline (in-process retries only) rather than '
        + 'queued without them. Content that large is queueable through the storage capability, which holds '
        + 'it outside the row while the row keeps a reference and the attachment\'s audit metadata, '
        + `but ${encodedAttachments.storageDetail ?? 'that path was not attempted for this message'}. `
        + 'Fix: mount the storage capability (@objectstack/service-storage) so large attachments are '
        + 'stored out of the row and the message can be delivered durably.',
      );
      return undefined;
    }
    // No `unsupported` arm: `sendInternal` stops such a message before it
    // asks (the second check after `encodeAttachmentsForRow`).

    if (!this.options.persistence) {
      this.reportQueueDegradation(
        'sys_email persistence is disabled, so there is no row for a queued job to reference',
      );
      return undefined;
    }
    const queue = wiring.resolve();
    if (!queue) {
      this.reportQueueDegradation('no durable queue service is available');
      return undefined;
    }
    return queue;
  }

  /**
   * Try to move an over-budget message's attachment content out of the row and
   * into the `storage` capability (#5172).
   *
   * Returns a `storage` verdict on success, and the ORIGINAL `over-limit`
   * verdict — annotated with why — on every failure. That asymmetry is the
   * maintainer's ruling made mechanical: a message the platform cannot store
   * out of row is delivered **inline, whole, loudly**, never queued against a
   * row that does not carry it.
   */
  private async offloadAttachments(
    rowId: string,
    normalized: NormalizedEmailMessage,
    overLimit: Extract<EncodedAttachments, { kind: 'over-limit' }>,
  ): Promise<EncodedAttachments> {
    // Storage-backed content only pays for itself when there is a row to
    // reference it AND a durable queue to deliver that row. Without either,
    // uploading would buy nothing and still cost an upload: the message is
    // about to be delivered inline from memory, and the two degradations that
    // led here are already reported by `resolveQueueForSend`.
    if (!this.options.persistence || !this.options.queueDelivery) return overLimit;
    if (!this.options.queueDelivery.resolve()) return overLimit;

    const storage = this.options.attachmentStorage?.resolve();
    if (!storage) {
      return {
        ...overLimit,
        storageDetail: 'no storage capability is mounted, so there is nowhere to put the content',
      };
    }

    const offloaded = await offloadAttachmentsToStorage(normalized.attachments, rowId, storage);
    if (offloaded.kind === 'storage') {
      return {
        kind: 'storage',
        json: offloaded.json,
        keys: offloaded.keys,
        totalBytes: offloaded.totalBytes,
      };
    }

    // Storage IS mounted and it did not work. Unlike "not configured", this is
    // a fault: the durability the operator paid for is not in force while
    // everything else looks normal, so it is stated at `error`, once.
    this.reportAttachmentStorageDegradation(offloaded.detail);
    return { ...overLimit, storageDetail: offloaded.detail };
  }

  /**
   * Delete attachment content that no row will ever reference.
   *
   * Reported at `error` when it cannot be deleted: bytes that were meant to be
   * temporary have silently become permanent, in a bucket somebody pays for,
   * with nothing left pointing at them.
   */
  private async discardOrphanedAttachmentContent(keys: string[], because: string): Promise<void> {
    const storage = this.options.attachmentStorage?.resolve();
    if (!storage) return;
    const { failed } = await deleteAttachmentKeys(storage, keys);
    if (failed.length === 0) return;
    this.options.logger?.error?.(
      `EmailService: ${failed.length} attachment storage object(s) were uploaded but ${because}, and they could `
      + 'not be deleted again: '
      + failed.map((f) => `'${f.key}' (${f.error})`).join('; ')
      + '. Nothing references those bytes and nothing will ever reclaim them. Fix: delete them by hand under '
      + 'the sys_email/attachments/ prefix, and check why the storage backend is refusing deletes.',
    );
  }

  /** State an attachment-offload degradation once, at `error`. See {@link reportQueueDegradation}. */
  private reportAttachmentStorageDegradation(detail: string): void {
    if (this.attachmentStorageDegradationReported) return;
    this.attachmentStorageDegradationReported = true;
    this.options.logger?.error?.(
      `EmailService: a message's attachments could not be stored out of row — ${detail}. The message was `
      + 'still SENT, inline and whole, but it did not get durable queue delivery: a failure would be retried '
      + 'only in this process and lost if it dies. Fix: check the storage capability '
      + '(@objectstack/service-storage — credentials, bucket, disk), or accept inline delivery for messages '
      + `with attachments over ${SYS_EMAIL_ATTACHMENT_LIMIT_BYTES} bytes.`,
    );
  }

  /**
   * Publish the job that owns this row's delivery. Returns false when the
   * publish failed, in which case the caller delivers inline — the row is
   * already committed at `queued`, and leaving it for nobody to pick up is
   * the durability gap this feature exists to close.
   */
  private async publishRow(queue: IQueueService, rowId: string, object: EmailLogObject): Promise<boolean> {
    const wiring = this.options.queueDelivery;
    if (!wiring) return false;
    // `object` rides only for the sibling: a `sys_email` job keeps the exact
    // payload 18.0 published, which is also how an 18.0 job is read.
    const payload: EmailSendQueuePayload = object === TENANT_EMAIL_OBJECT ? { rowId } : { rowId, object };
    try {
      await queue.publish<EmailSendQueuePayload>(EMAIL_SEND_QUEUE, payload, {
        maxAttempts: wiring.maxAttempts,
        // `maxAttempts` is the canonical field; `retries` is its legacy
        // spelling and is the ONLY one `MemoryQueueAdapter` reads. Both are
        // declared on QueuePublishOptions, so filling both consistently is
        // completing the contract, not tolerating a dialect — publishing one
        // budget that some adapters silently read as 1 would be the lie.
        retries: Math.max(0, wiring.maxAttempts - 1),
        backoff: wiring.backoff,
        // One row, one job: a re-publish for the same row (a retried caller,
        // a redelivered upstream event) collapses onto the existing message
        // instead of racing a second worker onto the same row.
        idempotencyKey: `${object}:${rowId}`,
        metadata: { object, rowId },
      });
      return true;
    } catch (err: any) {
      this.reportQueueDegradation(
        `publishing to '${EMAIL_SEND_QUEUE}' failed (${String(err?.message ?? err)})`,
      );
      return false;
    }
  }

  /**
   * Hand an ALREADY-PERSISTED `sys_email` row to the durable queue — the boot
   * sweep's producer entry point (#5161). Returns `false` when queue delivery
   * is not in force (or the publish failed), which is the caller's signal to
   * deliver the row inline instead.
   *
   * Deliberately routed through the same {@link publishRow} as `send()`: ONE
   * producer of {@link EmailSendQueuePayload}, one set of publish options, one
   * `sys_email:<id>` idempotency key. A second publisher spelling the payload
   * its own way is exactly how the two halves of a queue drift apart — and the
   * shared key is what makes sweeping a row that still has a pending job
   * collapse onto that job instead of racing a second worker onto the row.
   */
  async enqueuePersistedRow(rowId: string, object: EmailLogObject = TENANT_EMAIL_OBJECT): Promise<boolean> {
    if (!rowId) return false;
    const queue = this.options.queueDelivery?.resolve();
    if (!queue) return false;
    return this.publishRow(queue, rowId, object);
  }

  /**
   * State a queue-delivery degradation once, at `error`.
   *
   * `error` and not `warn`: from the outside everything still looks normal —
   * `send()` returns, the row is written, the mail goes out — while the
   * durable-retry guarantee the operator switched on is not in force. That is
   * the durability class AGENTS.md pins at `error`, and the line owes both the
   * consequence and the fix.
   */
  private reportQueueDegradation(reason: string): void {
    if (this.queueDegradationReported) return;
    this.queueDegradationReported = true;
    this.options.logger?.error?.(
      `EmailService: queue delivery is enabled but ${reason} — mail is still being SENT, inline, but a send `
      + 'that fails is retried only in this process and is lost if it dies (no sys_job_queue job, no DLQ). '
      + 'Fix: mount the queue capability with a durable adapter (@objectstack/service-queue with an ObjectQL '
      + 'engine, so it upgrades to the sys_job_queue-backed DbQueueAdapter), or turn '
      + 'Setup → Notifications → Email Channel → "Durable queue delivery" off to make inline delivery '
      + 'the declared intent.',
    );
  }

  /**
   * Deliver a normalized message through the transport (with retry) and
   * finalize the persisted `sys_email` row (`sent` + message_id + sent_at,
   * `logged` + message_id when the transport says it only recorded the
   * message, or `failed` + error). Shared by `send()` and
   * `deliverPersistedRow()`.
   */
  private async deliverNormalized(
    rowId: string,
    normalized: NormalizedEmailMessage,
    opts?: DeliverAttemptOptions,
    reclaimKeys?: string[],
    object: EmailLogObject = TENANT_EMAIL_OBJECT,
  ): Promise<SendEmailResult> {
    // Defaults reproduce the pre-#5160 loop exactly.
    const maxAttempts = Math.max(1, opts?.maxAttempts ?? (this.options.retries ?? 0) + 1);
    const priorAttempts = Math.max(0, opts?.priorAttempts ?? 0);
    let lastError: any;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const result = await this.options.transport.send(normalized);
        const messageId = result.messageId;
        // The transport's own typed word decides, never its free-form
        // `response` text: a log-only transport delivered nothing, so the row
        // must not read `sent`. `logged` keeps the message id (the log line's
        // correlation key, and what every re-delivery guard reads as "done")
        // and leaves `sent_at` unset — nothing was sent.
        const status: EmailDeliveryStatus = result.outcome === 'logged' ? 'logged' : 'sent';
        await this.updateRow(rowId, {
          status,
          message_id: messageId,
          ...(status === 'sent' ? { sent_at: new Date().toISOString() } : {}),
          attempt_count: priorAttempts + attempt,
        }, object);
        await this.scheduleAttachmentReclaim(rowId, reclaimKeys, object);
        return { id: rowId, status, messageId };
      } catch (err: any) {
        lastError = err;
        if (attempt < maxAttempts) {
          // simple exponential backoff
          await new Promise(r => setTimeout(r, Math.min(2000, 100 * 2 ** (attempt - 1))));
        }
      }
    }
    const errMessage = String(lastError?.message ?? lastError ?? 'send failed').slice(0, 1000);
    await this.updateRow(rowId, {
      status: 'failed',
      error: errMessage,
      attempt_count: priorAttempts + maxAttempts,
    }, object);
    await this.scheduleAttachmentReclaim(rowId, reclaimKeys, object);
    return { id: rowId, status: 'failed', error: errMessage };
  }

  /**
   * Schedule reclamation of this row's out-of-row attachment content, one
   * grace window from now (#5172).
   *
   * Published on EVERY terminal transition, `sent` and `failed` alike, with a
   * per-row idempotency key so the retries of one message collapse onto the
   * first job rather than each arming their own. `failed` is included because
   * `failed` is not the end of anything by itself — the queue re-delivers such
   * a row — and the job re-reads the row before it deletes, so an early
   * schedule can only ever be re-armed, never act early.
   *
   * The keys ride in the PAYLOAD. That is what makes a later row deletion
   * (retention, purge) reclaim the content instead of orphaning it — see
   * `attachment-reclaim.ts`.
   */
  private async scheduleAttachmentReclaim(
    rowId: string,
    keys: string[] | undefined,
    object: EmailLogObject,
  ): Promise<void> {
    if (!keys || keys.length === 0) return;
    const queue = this.options.queueDelivery?.resolve();
    if (!queue) {
      this.options.logger?.error?.(
        `EmailService: ${keys.length} attachment storage object(s) for ${object} row '${rowId}' cannot be `
        + 'scheduled for reclamation — no durable queue service is available now, although one was when the '
        + 'content was stored. Those bytes will stay in the storage backend until they are deleted by '
        + 'hand. Fix: keep @objectstack/service-queue (over an ObjectQL engine) mounted for the life of the '
        + 'process, then delete leftovers under the sys_email/attachments/ prefix.',
      );
      return;
    }
    try {
      await queue.publish<EmailAttachmentReclaimPayload>(
        EMAIL_ATTACHMENT_RECLAIM_QUEUE,
        // `object` rides only for the sibling, as on the delivery job: the
        // reclaimer re-reads the row, and reading the wrong log would find
        // no row and delete content a queued row still needs.
        object === TENANT_EMAIL_OBJECT ? { rowId, keys } : { rowId, keys, object },
        {
          delay: EMAIL_ATTACHMENT_RECLAIM_GRACE_MS,
          // One row, one reclaim job: every retry of a message finalizes the
          // row again, and each of those would otherwise arm its own copy.
          idempotencyKey: `${object}_attachments:${rowId}`,
          // A reclaim that cannot run is a byte leak, not a lost message, so
          // it gets a real budget and then the DLQ, where it is visible.
          maxAttempts: 5,
          retries: 4,
          backoff: { type: 'exponential', delayMs: 60_000, maxDelayMs: 60 * 60_000 },
          metadata: { object, rowId },
        },
      );
    } catch (err: any) {
      this.options.logger?.error?.(
        `EmailService: could not publish the attachment-reclaim job for ${object} row '${rowId}' `
        + `(${String(err?.message ?? err)}). Its ${keys.length} storage object(s) will stay in the backend `
        + 'until deleted by hand. Fix: check the durable queue service, then delete leftovers under the '
        + 'sys_email/attachments/ prefix.',
      );
    }
  }

  /**
   * Deliver an ALREADY-PERSISTED `sys_email` row (the outbox-drain path).
   *
   * An app (e.g. a sandboxed action that can only `api.write`, never reach
   * the email service) inserts a `sys_email` row as `status:'queued'`; the
   * plugin's afterInsert hook calls this to actually transmit it. Unlike
   * `send()`, this does NOT insert a new row — it reconstructs the message
   * from the row columns and finalizes that same row in place.
   *
   * Also the queue worker's entry point (#5160): it passes
   * `{ maxAttempts: 1, priorAttempts }` so the queue owns retrying and
   * `attempt_count` accumulates on the one row across redeliveries.
   */
  async deliverPersistedRow(
    row: Record<string, any>,
    opts?: DeliverAttemptOptions,
    object: EmailLogObject = TENANT_EMAIL_OBJECT,
  ): Promise<SendEmailResult> {
    const rowId = String(row?.id ?? '');
    if (!rowId) throw new Error('deliverPersistedRow: row.id is required');

    // [#8149] `headers_json` is `internal: true`, so EVERY path that reaches
    // here by re-reading the row (the drain hook, the queue subscriber, the
    // boot outbox sweep) was handed the row WITHOUT its custom headers —
    // `SYSTEM_CTX` does not reopen the omission (#7728 has no system
    // carve-out). Recover them through the engine's privileged accessor
    // before the row becomes a message, so the durable paths send exactly
    // what was authored.
    //
    // Deliberately OUTSIDE the try/catch below: a recovery failure is a
    // composition error (a redacting engine with no accessor), not a bad
    // message, so it must NOT land the row at `failed` — it propagates, the
    // row stays `queued`, and a healthy process (the queue's retry, the next
    // boot's sweep) delivers it intact. Marking it `failed` here would burn
    // the one durable record of a message that is still perfectly
    // deliverable. Inert when nothing redacts: no accessor call at all.
    const recoveredHeaders = await this.options.persistence?.readHeadersJson?.([rowId], object);
    const source = withRecoveredHeaders(row, recoveredHeaders);

    // Keys read from the ROW, so a row delivered by the queue worker (which
    // never saw the send) still schedules its own content's reclamation.
    const reclaimKeys = storageKeysInColumn(source.attachments_json);
    let normalized: NormalizedEmailMessage;
    try {
      // Async because a row's attachments may live in the storage
      // capability (#5172). A fetch that fails — outage, deleted object, no
      // capability mounted at all — throws and lands the row at `failed` with
      // the reason, which is the whole point: an unfetchable attachment must
      // never become a message delivered without it.
      normalized = await rowToNormalizedAsync(source, { fetchContent: this.attachmentFetcher() });
      if (opts?.asConfiguredSender) normalized = asConfiguredSender(normalized, this.getDefaultFrom());
    } catch (err: any) {
      const errMessage = String(err?.message ?? err ?? 'invalid row').slice(0, 1000);
      await this.updateRow(rowId, {
        status: 'failed',
        error: errMessage,
        attempt_count: Math.max(0, opts?.priorAttempts ?? 0),
      }, object);
      return { id: rowId, status: 'failed', error: errMessage };
    }
    return this.deliverNormalized(rowId, normalized, opts, reclaimKeys, object);
  }

  /**
   * A fetcher for out-of-row attachment content, or `undefined` when no
   * storage capability is mounted.
   *
   * `undefined` is NOT a permission to skip the attachment: the decoder turns
   * it into a refusal naming the key it could not read.
   */
  private attachmentFetcher(): ((storageKey: string) => Promise<Buffer>) | undefined {
    const storage = this.options.attachmentStorage?.resolve();
    if (!storage) return undefined;
    return (storageKey: string) => fetchAttachmentContent(storage, storageKey);
  }

  private async updateRow(id: string, patch: Record<string, any>, object: EmailLogObject): Promise<void> {
    if (!this.options.persistence?.update) return;
    try {
      await this.options.persistence.update(id, patch, object);
    } catch (err: any) {
      this.options.logger?.warn(`EmailService: ${object} update failed (non-fatal)`, { id, error: err?.message });
    }
  }

  /**
   * Resolve `(template, locale)` and render subject/html/text — the ONE
   * resolver + renderer behind both {@link sendTemplate} (which delivers the
   * result) and {@link renderTemplate} (which only returns it, #9225). The
   * resolved row rides along so `sendTemplate` can keep reading its envelope
   * columns (`from_address`/`from_name`/`reply_to`).
   */
  private async resolveAndRenderTemplate(
    input: RenderTemplateInput,
    readsDrafts = false,
  ): Promise<{ row: EmailTemplateRow; rendered: RenderTemplateResult }> {
    if (!input?.template) {
      throw new Error('VALIDATION_FAILED: template name is required');
    }
    const loader = this.options.templateLoader;
    if (!loader) {
      throw new Error('TEMPLATE_NOT_FOUND: no templateLoader configured on EmailService');
    }
    // Locale ladder (#7731). The old first rung passed `undefined` to the
    // loader whenever the caller named no locale, which is not a request for
    // en-US — it is a request for *any* row, and that is exactly what came
    // back (zh-CN, out of an en-US + zh-CN bundle, on two fresh boots). No
    // locale means the DOCUMENTED default, so ask for it by name.
    const preferred = input.locale && String(input.locale).trim();
    const wanted = preferred || DEFAULT_TEMPLATE_LOCALE;
    // [#28880] A named locale, over the built-in loader, is folded against the
    // bundle's own tags by the platform's one BCP-47 ladder (exact →
    // case-insensitive → platform locale table language → base language →
    // variant expansion, the first match in ascending tag order), then the
    // stack's declared fallback is folded
    // the same way, before the `en-US` rung below. Each rung loads the tag it
    // resolved to, exactly. A no-locale call keeps its ladder: en-US, then the
    // loader's own answer.
    const bundleLocales = (loader as { [TEMPLATE_BUNDLE_LOCALES]?: TemplateBundleLocales })[TEMPLATE_BUNDLE_LOCALES];
    // [ADR-0150 D3, #31699] The package the send is made from: the name
    // resolves from it, on every rung. Absent, the bare-name meaning.
    // [#39566] …and the draft switch, from `readsDrafts` alone — never read off
    // `input`, which `sendTemplate` hands over whole: a send whose input object
    // carries a stray `previewDrafts` still reads the published template.
    const callerOptions: TemplateLoadOptions | undefined = typeof input.callerPackageId === 'string' && input.callerPackageId !== ''
      ? { callerPackageId: input.callerPackageId }
      : undefined;
    const loadOptions: TemplateLoadOptions | undefined = readsDrafts ? { ...callerOptions, previewDrafts: true } : callerOptions;
    const locales = preferred && typeof bundleLocales === 'function'
      ? await bundleLocales.call(loader, input.template, loadOptions)
      : undefined;
    const tried = new Set<string>();
    let row: EmailTemplateRow | null = null;
    if (locales) {
      const bundle: Record<string, true> = Object.fromEntries(locales.map((tag) => [tag, true] as const));
      for (const requested of [wanted, this.declaredFallbackLocale()]) {
        const tag = requested === undefined ? undefined : resolveBundleLocale(bundle, requested);
        if (tag === undefined || tried.has(tag)) continue;
        tried.add(tag);
        row = await loader.load(input.template, tag, loadOptions);
        if (row) break;
      }
    } else {
      tried.add(wanted);
      row = await loader.load(input.template, wanted, loadOptions);
    }
    if (!row && !tried.has(DEFAULT_TEMPLATE_LOCALE)) {
      row = await loader.load(input.template, DEFAULT_TEMPLATE_LOCALE, loadOptions);
    }
    if (!row && !preferred) {
      // A bundle with no en-US row at all. A caller that never named a locale
      // did get *some* row here before (a zh-CN-only tenant is the realistic
      // case) and hard-failing it now would swap one bug for an outage — so
      // fall through to the loader's own no-locale answer, which is
      // deterministic by contract rather than driver row order.
      row = await loader.load(input.template, undefined, loadOptions);
    }
    if (!row) {
      throw new Error(`TEMPLATE_NOT_FOUND: ${input.template} (locale=${wanted})`);
    }
    if (row.active === false) {
      throw new Error(`TEMPLATE_INACTIVE: ${input.template}`);
    }

    // Validate required variables (declared in variables_json).
    const data: Record<string, any> = {
      ...(this.options.defaultTemplateContext || {}),
      ...(input.data || {}),
    };
    if (row.variables_json) {
      try {
        const decl: Array<{ name: string; required?: boolean }> = JSON.parse(String(row.variables_json));
        const required = decl.filter((v) => v?.required).map((v) => v.name);
        if (required.length) requireVars(data, required);
      } catch (err: any) {
        if (String(err?.message).startsWith('MISSING_VARIABLES')) throw err;
        this.options.logger?.warn('EmailService: variables_json parse failed (ignored)', { template: input.template });
      }
    }

    // Render holes with the RESOLVED ROW's locale + reference timezone so
    // `{{ ts | datetime }}` shows the right wall-clock (ADR-0053 Phase 2).
    //
    // The row is the single locale authority (#7801). Leaving this unset when
    // the caller named no locale handed the format filters to `formatValue`'s
    // own `?? 'en-US'` default, so a no-locale send landing on a non-en-US row
    // — a bundle with no en-US row at all, the ladder's last rung above — put
    // en-US dates and numbers inside zh-CN body text. One artefact, one locale.
    // (The card reported the mirror image, "filters follow the RUNTIME locale";
    // they never did — `formatValue` hard-defaults to en-US — which is why the
    // split was invisible whenever the row itself happened to be en-US.)
    //
    // An explicit `input.locale` still WINS: the row is the authority only when
    // the caller named nobody, so `locale: 'fr-FR'` falling back to the en-US
    // row still formats fr-FR. `preferred`, not `input.locale`, because it is
    // the trimmed spelling the ladder actually resolved on — a padded
    // `' zh-CN '` must not reach `Intl`, which throws a RangeError on it and
    // took the whole send down.
    const locale = preferred || row.locale;
    const renderOpts: RenderOptions = {
      ...(locale ? { locale } : {}),
      ...(input.timezone ? { timeZone: input.timezone } : {}),
      // The tenant default a `{{ amount | currency }}` hole formats in. The
      // caller supplies it; absent, such a hole refuses below, never USD.
      ...(input.currency ? { currency: input.currency } : {}),
    };
    // An `option` hole prints a select value as its option's label in the
    // RECIPIENT's language (ruling F on the option-label card): the table is
    // built here, once for the three faces, from the served objects in the
    // send's own locale — `preferred`, the recipient's, never the row's
    // fallback and never an execution context's, so a scheduled flow running
    // as the system still mails each recipient in their language. No locale ⇒
    // the declared labels. An object, field or option list the table cannot be
    // built from refuses the whole send `TEMPLATE_INVALID`, before any face is
    // rendered; with no sources wired the renderer refuses the hole instead.
    let optionLabels: ReturnType<typeof buildOptionLabelTable>;
    try {
      const sources = this.optionLabelSources?.();
      optionLabels = sources
        ? buildOptionLabelTable([row.subject, row.body_html, row.body_text], preferred || undefined, sources)
        : undefined;
    } catch (err: any) {
      const message = String(err?.message ?? err);
      if (!message.startsWith('TEMPLATE_INVALID: ')) throw err;
      throw new Error(
        `TEMPLATE_INVALID: email template ${input.template} (locale=${row.locale}): `
        + message.slice('TEMPLATE_INVALID: '.length),
      );
    }
    if (optionLabels) renderOpts.optionLabels = optionLabels;
    // Each face is rendered in ITS OWN encoding. Only `body_html` is markup,
    // so only it HTML-escapes its `{{x}}` holes. The subject (a mail header,
    // an inbox title) and `body_text` (the plain-text part, an inbox body) are
    // plain text: escaping there put `&amp;` into every link carrying a
    // query string — a plain-text reader, or anyone copying the link, got a
    // parameter named `amp;callbackURL` and lost the post-verification
    // redirect. The derived fallback was already right: `htmlToText` decodes
    // the entities the HTML render introduced.
    //
    // A hole the shared grammar refuses, and a `currency:@path` hole whose
    // path holds no ISO 4217 code in this send's data, throw
    // `TEMPLATE_INVALID` from the renderer: this names the template and its
    // locale in front of the hole, and the send or render fails rather than
    // deliver a wrong value.
    let subject: string;
    let html: string;
    let text: string;
    try {
      subject = renderPlainTextTemplate(row.subject, data, renderOpts);
      html = renderTemplate(row.body_html, data, renderOpts);
      text = row.body_text
        ? renderPlainTextTemplate(row.body_text, data, renderOpts)
        : htmlToText(html);
    } catch (err: any) {
      const message = String(err?.message ?? err);
      if (!message.startsWith('TEMPLATE_INVALID: ')) throw err;
      throw new Error(
        `TEMPLATE_INVALID: email template ${input.template} (locale=${row.locale}): `
        + message.slice('TEMPLATE_INVALID: '.length),
      );
    }

    return { row, rendered: { subject, html, text } };
  }

  /**
   * Render a named `email_template` WITHOUT sending —
   * `IEmailService.renderTemplate` (#9225). Strictly render-only: the shared
   * resolver above never touches the transport, the queue, persistence or
   * the outbox; it only resolves `(name, locale)` per the documented ladder,
   * validates required variables, and renders the `{{var}}` holes (ADR-0053
   * format filters included).
   */
  async renderTemplate(input: RenderTemplateInput): Promise<RenderTemplateResult> {
    // [#39566, ruling 7407899642] The draft switch is this method's alone; the
    // answer names the version and locale it rendered, and a draft's publish
    // verdict, read after the render so a refused render reads nothing more.
    const readsDrafts = input?.previewDrafts === true;
    const { row, rendered } = await this.resolveAndRenderTemplate(input, readsDrafts);
    const resolved: RenderedTemplateVersion = { version: row.draft === true ? 'draft' : 'published', locale: row.locale };
    if (resolved.version === 'draft') {
      const verdictOf = (this.options.templateLoader as { [TEMPLATE_DRAFT_VERDICT]?: TemplateDraftVerdict } | undefined)?.[TEMPLATE_DRAFT_VERDICT];
      const options: TemplateLoadOptions = typeof input.callerPackageId === 'string' && input.callerPackageId !== ''
        ? { callerPackageId: input.callerPackageId, previewDrafts: true }
        : { previewDrafts: true };
      const verdict = typeof verdictOf === 'function' ? await verdictOf(input.template, row.locale, options) : undefined;
      if (verdict) resolved.publishVerdict = verdict;
    }
    return { ...rendered, resolved };
  }

  /**
   * Render a named `email_template` and deliver via
   * send(). Looks up `(name, locale)` then falls back to
   * `(name, {@link DEFAULT_TEMPLATE_LOCALE})` — the shared
   * {@link resolveAndRenderTemplate} ladder.
   */
  async sendTemplate(input: SendTemplateInput): Promise<SendEmailResult> {
    const { row, rendered } = await this.resolveAndRenderTemplate(input);
    const { subject, html, text } = rendered;
    // Deliver-only values reach the recipient and never the stored row: the
    // row is written from the faces rendered above, from `data` alone, and the
    // transport gets the faces rendered from `data` overlaid with them.
    const deliverOnlyData = input.deliverOnlyData;
    const delivered = deliverOnlyData && Object.keys(deliverOnlyData).length > 0
      ? (await this.resolveAndRenderTemplate({ ...input, data: { ...(input.data || {}), ...deliverOnlyData } })).rendered
      : undefined;

    const from: EmailAddress | undefined = input.from
      ?? (row.from_address
        ? { address: row.from_address, ...(row.from_name ? { name: row.from_name } : {}) }
        : undefined);

    const sendInput: SendEmailInput = {
      to: input.to,
      subject,
      html,
      text,
      ...(from ? { from } : {}),
      ...(input.cc ? { cc: input.cc } : {}),
      ...(input.bcc ? { bcc: input.bcc } : {}),
      ...(input.replyTo ?? row.reply_to
        ? { replyTo: input.replyTo ?? (row.reply_to as string) }
        : {}),
      ...(input.attachments ? { attachments: input.attachments } : {}),
      ...(input.headers ? { headers: input.headers } : {}),
      ...(input.relatedObject ? { relatedObject: input.relatedObject } : {}),
      ...(input.relatedId ? { relatedId: input.relatedId } : {}),
      ...(input.sentBy ? { sentBy: input.sentBy } : {}),
      // Commit b706af987 — sendTemplate is itself a producer of send(): forward the
      // caller's organization so the sys_email row it persists is stamped.
      ...(input.organizationId ? { organizationId: input.organizationId } : {}),
      // [ADR-0131 D7, Q2 A] …and its identity-mail routing, so the row lands in
      // `sys_identity_email`. `send()` refuses the two together.
      ...(input.identityMail ? { identityMail: true } : {}),
    };
    return delivered ? this.sendInternal(sendInput, false, delivered) : this.send(sendInput);
  }
}
