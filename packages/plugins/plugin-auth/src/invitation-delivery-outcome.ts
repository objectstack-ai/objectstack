// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #27843 (ruling E on #27797) — `POST /organization/invite-member` says
 * whether its mail was delivered.
 *
 * ## The defect
 *
 * On a deployment with no live mail transport (the stock `log` transport, or
 * no email service at all) a successful invite answered exactly what a
 * delivered one answers: the invitation row. The console's `invite_user`
 * action then toasted "Invitation sent to …" while nothing left the server, and
 * the invitee never arrived. The server knew the difference and nothing carried
 * it to the client.
 *
 * ## What this does
 *
 * Every successful answer of the route — a new invitation and a resend
 * (`resend: true`) alike, the vendor answers both with the invitation row —
 * gains one top-level member beside the row's own columns:
 *
 * - `outcome: 'sent'` when mail is delivered on this deployment;
 * - `outcome: 'link_only'` when it is not, so the invitation exists and only
 *   its accept link (`sys_invitation.copy_invitation_link`) reaches the
 *   invitee.
 *
 * The console reads it through `ActionSchema.outcomeMessages` (the success
 * payload's top-level `outcome` names the copy), so the row keeps answering
 * `{{ result.email }}` exactly as before.
 *
 * ## The one rule that decides it
 *
 * `AuthManager.isEmailDeliveryLive()`, asked at call time: the wired email
 * service's own `isConfigured()` answer, the rule sign-up already uses.
 * ⛔ Not `hasEmailTransport()` / `isEmailServiceAvailable()`: they answer "a
 * service object is wired", which is true on every default boot, whose `log`
 * transport writes the mail to the console instead of sending it.
 *
 * It describes the transport, not the one send: a live transport whose send
 * then fails is still `sent` (the vendor's invitation callback swallows that
 * failure, and the row is already written; a queued send has no result yet
 * when the answer leaves). So the `sent` copy promises nothing about delivery,
 * and what the send did is shown on the invitation itself, below.
 *
 * ## What the send did: the invitation's `delivery_status`
 *
 * The invitation mail writes one `sys_email` row (`related_object:
 * 'sys_invitation'`, `related_id`: the invitation), inserted at `queued` and
 * moved to `sent` / `failed` / `logged` by the delivery, inline or by the
 * queue worker much later. {@link registerInvitationDeliveryStateMirror}
 * watches those writes and copies the row's state onto the invitation's
 * `delivery_status` (and its error onto `delivery_error`), so the record and
 * the Pending list read Failed whenever the send failed, whichever path
 * delivered it. The `sys_email` row stays the one record of the send; the
 * invitation carries a projection of the newest one, written by the system.
 *
 * A send refused before it writes any row (the template missing, a required
 * template variable missing) has no row to mirror: the invite callback's
 * catch hands that refusal to {@link projectRefusedInvitationSend}, which
 * writes `failed` and the refusal's reason through the same writer, unless a
 * row of this send or a newer one exists.
 *
 * Runs in the global `after` hook, where `ctx.context.returned` holds the
 * route's answer; a refusal there is an `APIError`, which this leaves alone.
 * The payload is completed in place, the shape `session-envelope-completion.ts`
 * uses, so every later reader of the answer sees the same object.
 */

import { INVITE_MEMBER_PATH } from './invite-role-not-found-code.js';

/** The closed set of delivery outcomes invite-member answers. */
export const INVITATION_DELIVERY_OUTCOMES = ['sent', 'link_only'] as const;

/** One member of {@link INVITATION_DELIVERY_OUTCOMES}. */
export type InvitationDeliveryOutcome = (typeof INVITATION_DELIVERY_OUTCOMES)[number];

/** The outcome for a transport that does (`true`) or does not deliver mail. */
export function invitationDeliveryOutcome(deliveryLive: boolean): InvitationDeliveryOutcome {
  return deliveryLive ? 'sent' : 'link_only';
}

/**
 * Stamp `outcome` on a successful invite-member answer. A no-op on every other
 * path, on a refusal, and on an answer that is not an object. Never throws: an
 * answer it cannot read is left exactly as the vendor wrote it.
 *
 * @param isEmailDeliveryLive the manager's deliverability reader, asked once,
 *   at call time.
 */
export async function stampInvitationDeliveryOutcome(
  ctx: any,
  isEmailDeliveryLive: () => boolean,
): Promise<void> {
  try {
    if (ctx?.path !== INVITE_MEMBER_PATH) return;
    const returned = ctx?.context?.returned;
    if (!returned || typeof returned !== 'object' || Array.isArray(returned)) return;
    try {
      const { isAPIError } = await import('better-auth/api');
      if (isAPIError(returned)) return;
    } catch {
      if (returned instanceof Error) return;
    }
    (returned as Record<string, unknown>).outcome = invitationDeliveryOutcome(isEmailDeliveryLive());
  } catch {
    /* leave the answer exactly as the vendor route wrote it */
  }
}

/** The object the invitation mail's `sys_email` row names in `related_object`. */
export const INVITATION_MAIL_RELATED_OBJECT = 'sys_invitation';

/** The mail log the invitation mail is recorded in (tenant mail). */
export const INVITATION_MAIL_LOG_OBJECT = 'sys_email';

/**
 * The closed set of `sys_invitation.delivery_status` values: the platform
 * object's option list declares the same four.
 */
export const INVITATION_DELIVERY_STATES = ['sending', 'sent', 'failed', 'not_sent'] as const;

/** One member of {@link INVITATION_DELIVERY_STATES}. */
export type InvitationDeliveryState = (typeof INVITATION_DELIVERY_STATES)[number];

/**
 * The invitation's delivery state for a `sys_email` row status, or `undefined`
 * for a value this mirror does not know (left as it was on the invitation).
 * `logged` is a log-only transport: it recorded the mail and sent nothing.
 */
export function invitationDeliveryState(emailStatus: unknown): InvitationDeliveryState | undefined {
  switch (emailStatus) {
    case 'queued': return 'sending';
    case 'sent': return 'sent';
    case 'failed': return 'failed';
    case 'logged': return 'not_sent';
    default: return undefined;
  }
}

interface MirrorEngine {
  registerHook(event: string, handler: (ctx: any) => Promise<void> | void, options?: Record<string, unknown>): void;
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
  findOne(object: string, query: Record<string, unknown>): Promise<unknown>;
  update(object: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

interface MirrorLogger {
  error(message: string, error?: Error, meta?: Record<string, unknown>): void;
}

const MIRROR_SYSTEM_CTX = { isSystem: true, roles: [], permissions: [] };

/** A row's column, or its camelCase spelling (a driver that answers either). */
const column = (row: Record<string, unknown> | undefined, snake: string, camel: string): unknown =>
  row?.[snake] ?? row?.[camel];

/**
 * Mirror the invitation mail's delivery state onto the invitation, on every
 * `afterInsert` / `afterUpdate` of a `sys_email` row whose `related_object` is
 * `sys_invitation`.
 *
 * - Only the NEWEST mail of an invitation speaks for it: a resend writes a new
 *   row, and a late failure of the earlier one (a queue retry) does not
 *   overwrite what the resend did.
 * - `delivery_error` carries the row's error while the state is `failed`, and
 *   is cleared otherwise, so a resend that succeeds leaves no stale reason.
 * - An invitation that no longer exists is skipped.
 * - Never throws: a mail log write must not fail because of its projection.
 *   A mirror write that does not land is logged at `error` (AGENTS.md,
 *   Degradation log levels): the invitation keeps reading its previous state
 *   while the mail log says otherwise.
 */
export function registerInvitationDeliveryStateMirror(
  engine: MirrorEngine,
  options: { packageId: string; logger?: MirrorLogger },
): void {
  const mirror = async (hookCtx: any): Promise<void> => {
    if (hookCtx?.object !== INVITATION_MAIL_LOG_OBJECT) return;
    const result = hookCtx.result;
    // A predicate update answers a count and names no row: the email service
    // writes its rows by id only, so there is nothing of ours to mirror.
    if (!result || typeof result !== 'object' || Array.isArray(result)) return;
    let row: Record<string, unknown> = { ...(hookCtx.previous ?? {}), ...result };
    const rowId = row.id;
    if (rowId === undefined || rowId === null) return;
    let invitationId = column(row, 'related_id', 'relatedId');
    let relatedObject = column(row, 'related_object', 'relatedObject');
    let status = row.status;
    if (relatedObject === undefined || invitationId === undefined || status === undefined) {
      // The update answered only part of the row: read it whole.
      const full = (await engine.findOne(INVITATION_MAIL_LOG_OBJECT, {
        where: { id: rowId },
        context: MIRROR_SYSTEM_CTX,
      })) as Record<string, unknown> | null;
      if (!full) return;
      row = { ...full, ...row };
      invitationId = column(row, 'related_id', 'relatedId');
      relatedObject = column(row, 'related_object', 'relatedObject');
      status = row.status;
    }
    if (relatedObject !== INVITATION_MAIL_RELATED_OBJECT) return;
    if (typeof invitationId !== 'string' || invitationId === '') return;
    const state = invitationDeliveryState(status);
    if (!state) return;

    const mails = (await engine.find(INVITATION_MAIL_LOG_OBJECT, {
      where: { related_object: INVITATION_MAIL_RELATED_OBJECT, related_id: invitationId },
      fields: ['id', 'created_at'],
      context: MIRROR_SYSTEM_CTX,
    })) as Array<Record<string, unknown>> | null;
    if (Array.isArray(mails) && isSupersededBy(row, mails)) return;

    await writeInvitationDeliveryState(engine, invitationId, state, column(row, 'error', 'error'));
  };

  const guarded = async (hookCtx: any): Promise<void> => {
    try {
      await mirror(hookCtx);
    } catch (err) {
      const message =
        '[auth] an invitation\'s email delivery state was NOT updated: its sys_email row moved, but '
        + 'the invitation keeps showing its previous delivery state, so a failed invitation email can '
        + 'still read as Sending or Sent and nothing else looks wrong. The mail log (sys_email) has the '
        + 'real outcome. Remedy: make sys_invitation writable for the system context (driver '
        + 'connectivity, schema sync of its delivery_status / delivery_error columns); the next write of '
        + 'that invitation\'s mail (a resend) sets it again.';
      if (options.logger) options.logger.error(message, err instanceof Error ? err : undefined, { object: INVITATION_MAIL_RELATED_OBJECT });
      else console.error(message, err);
    }
  };

  engine.registerHook('afterInsert', guarded, { object: INVITATION_MAIL_LOG_OBJECT, packageId: options.packageId });
  engine.registerHook('afterUpdate', guarded, { object: INVITATION_MAIL_LOG_OBJECT, packageId: options.packageId });
}

/**
 * The one writer of the projection: `delivery_status` (and `delivery_error`
 * while it reads `failed`, cleared otherwise) onto an invitation that still
 * exists, under the system context. Throws what the engine throws; each
 * caller decides how a write that did not land is reported.
 */
async function writeInvitationDeliveryState(
  engine: Pick<MirrorEngine, 'findOne' | 'update'>,
  invitationId: string,
  state: InvitationDeliveryState,
  error: unknown,
): Promise<void> {
  const invitation = await engine.findOne(INVITATION_MAIL_RELATED_OBJECT, {
    where: { id: invitationId },
    fields: ['id'],
    context: MIRROR_SYSTEM_CTX,
  });
  if (!invitation) return;
  await engine.update(
    INVITATION_MAIL_RELATED_OBJECT,
    {
      id: invitationId,
      delivery_status: state,
      delivery_error: state === 'failed' && typeof error === 'string' && error !== '' ? error : null,
    },
    { context: MIRROR_SYSTEM_CTX },
  );
}

/** The ids of the invitation's mails in the mail log, the mirror's own query. */
async function invitationMailIds(engine: Pick<MirrorEngine, 'find'>, invitationId: string): Promise<Set<string>> {
  const mails = (await engine.find(INVITATION_MAIL_LOG_OBJECT, {
    where: { related_object: INVITATION_MAIL_RELATED_OBJECT, related_id: invitationId },
    fields: ['id'],
    context: MIRROR_SYSTEM_CTX,
  })) as Array<Record<string, unknown>> | null;
  return new Set((Array.isArray(mails) ? mails : []).map((m) => String(m.id)));
}

/** The engine members a send refusal is projected through. */
export type RefusalEngine = Pick<MirrorEngine, 'find' | 'findOne' | 'update'>;

/**
 * Read, before the invitation mail is sent, which mails the invitation already
 * has, so a refusal can tell afterwards whether the send wrote a row of its
 * own. `undefined` when there is no engine or the read failed: the refusal is
 * then judged on whether the invitation has any mail at all.
 * Never throws.
 */
export async function snapshotInvitationMails(
  engine: RefusalEngine | undefined,
  invitationId: string,
): Promise<ReadonlySet<string> | undefined> {
  if (!engine || !invitationId) return undefined;
  try {
    return await invitationMailIds(engine, invitationId);
  } catch {
    return undefined;
  }
}

/**
 * A send of the invitation mail that threw. Most throws leave a `sys_email`
 * row: plugin-email writes one before the transport is called, and one at
 * `failed` for a message it refuses while normalizing; the mirror above
 * projects those, so they are left alone here. The template's own refusals
 * (`TEMPLATE_NOT_FOUND`, `TEMPLATE_INACTIVE`, `MISSING_VARIABLES`, a template
 * that does not render) come before any row, and before this the invitation
 * read empty forever while the toast pointed at its delivery status.
 *
 * So: when the mail log holds no row this send wrote (no id beyond
 * `mailsBefore`), the invitation reads `failed`, and `delivery_error` carries
 * the refusal's own message (`TEMPLATE_NOT_FOUND: auth.invitation …`), cut to
 * the length plugin-email keeps of a refusal. A row this send wrote, or a newer
 * send's, always wins: it is never written over.
 *
 * Never throws: the invitation row is already persisted, and the request
 * answers as it did. A projection that does not land is logged at `error`
 * (AGENTS.md, Degradation log levels): the invitation keeps reading its
 * previous state while the send failed.
 */
export async function projectRefusedInvitationSend(
  engine: RefusalEngine | undefined,
  options: {
    invitationId: string;
    mailsBefore: ReadonlySet<string> | undefined;
    error: unknown;
    logger?: MirrorLogger;
  },
): Promise<void> {
  const { invitationId, mailsBefore } = options;
  if (!engine || !invitationId) return;
  try {
    const mailsNow = await invitationMailIds(engine, invitationId);
    const wroteRow = mailsBefore ? [...mailsNow].some((id) => !mailsBefore.has(id)) : mailsNow.size > 0;
    if (wroteRow) return;
    const raw = options.error;
    const reason = String((raw as { message?: unknown } | null)?.message ?? raw ?? 'refused').slice(0, 900);
    await writeInvitationDeliveryState(engine, invitationId, 'failed', reason);
  } catch (err) {
    const message =
      '[auth] an invitation email that was refused before it was sent was NOT recorded on the invitation: '
      + 'the invitation keeps showing its previous delivery state (or none), so the failed invitation '
      + 'email reads as Sending, Sent or empty and nothing else looks wrong, and the mail log (sys_email) '
      + 'has no row for it. Remedy: make sys_invitation writable for the system context (driver '
      + 'connectivity, schema sync of its delivery_status / delivery_error columns), fix the refusal '
      + 'logged just before this line (the invitation template or its variables), and resend the invitation.';
    if (options.logger) options.logger.error(message, err instanceof Error ? err : undefined, { object: INVITATION_MAIL_RELATED_OBJECT, invitationId });
    else console.error(message, err);
  }
}

/**
 * Whether another mail of the same invitation was written after `row`, so
 * `row` no longer speaks for the invitation. Ordered by `created_at`; a row
 * without one is never superseded (it is the only evidence there is).
 */
function isSupersededBy(row: Record<string, unknown>, mails: Array<Record<string, unknown>>): boolean {
  const at = (value: unknown): number => {
    const t = value instanceof Date ? value.getTime() : typeof value === 'string' || typeof value === 'number' ? new Date(value).getTime() : NaN;
    return Number.isFinite(t) ? t : NaN;
  };
  const self = mails.find((m) => m.id === row.id);
  const mine = at(self?.created_at ?? row.created_at);
  if (Number.isNaN(mine)) return false;
  return mails.some((m) => m.id !== row.id && at(m.created_at) > mine);
}
