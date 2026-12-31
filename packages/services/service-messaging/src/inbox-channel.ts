// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine, IObjectQLEngine } from '@objectstack/spec/contracts';
import { isUniqueViolationError } from '@objectstack/types';
import type {
    Delivery,
    ErrorClass,
    MessagingChannel,
    MessagingChannelContext,
    SendResult,
} from './channel.js';
import { templateCallerPackageOf, templateRefusalAfterCurrencyReadFault, type EmailSenderSurface } from './email-channel.js';
import { RECIPIENT_LOCALE_FIELD, USER_OBJECT, resolveDeliveryLocale, type DeploymentDefaultLocale } from './recipient-locale.js';
import { FAN_OUT_SYSTEM_CONTEXT } from './fan-out-system-context.js';
import { assertActorReferenceResolves } from './actor-reference.js';

/** The object the inbox channel writes rows to. */
export const INBOX_OBJECT = 'sys_inbox_message';

/**
 * [#32240] The `sys_inbox_message` column holding the catalog keys a row's
 * `title` / `body_md` were rendered from (`NotificationTextKeys`).
 */
export const INBOX_TEXT_KEYS_FIELD = 'keyed_text';

/** The receipt object the inbox channel writes a `delivered` row to (ADR-0030). */
export const RECEIPT_OBJECT = 'sys_notification_receipt';

/** The input `EmailSenderSurface.renderTemplate` declares — the inbox channel builds it by name. */
type TemplateRenderInput = Parameters<NonNullable<EmailSenderSurface['renderTemplate']>>[0];

/** The engine surface the channel writes through: every engine's reads and writes, plus its transaction where it offers one. */
type InboxEngine = IDataEngine & Partial<Pick<IObjectQLEngine, 'transaction'>>;

export interface InboxChannelOptions {
    /**
     * Resolve the runtime data engine. Returns `undefined` when no data layer
     * is registered (e.g. a minimal test stack) — the channel then warns and
     * reports a no-op success rather than throwing, matching the platform's
     * built-in CRUD-node degradation.
     */
    getData(): IDataEngine | undefined;
    /** Object name override (default {@link INBOX_OBJECT}). */
    objectName?: string;
    /** Receipt object name override (default {@link RECEIPT_OBJECT}). */
    receiptObject?: string;
    /** Clock injection for deterministic tests. Defaults to `new Date()`. */
    now?(): string;
    /**
     * Resolve the email service's render-only face (#9225) for the notify
     * `template` path — the inbox consumes `IEmailService.renderTemplate` the
     * way the email channel consumes `sendTemplate`: one resolver + renderer
     * (locale ladder, `{{var}}` holes, ADR-0053 filters) in plugin-email, two
     * channels. `undefined` (or a service without `renderTemplate`) fails a
     * template-path delivery LOUDLY on the delivery row — a notify node that
     * references a `sys_email_template` needs the subsystem that owns those
     * rows; silently writing topic-as-title would hide the wiring gap.
     * Non-template deliveries never consult this.
     */
    getEmail?(): EmailSenderSurface | undefined;
    /**
     * The DEPLOYMENT DEFAULT locale for `sys_email_template` resolution on
     * the template path — same lazily-probed source as
     * `EmailChannelOptions.getDefaultTemplateLocale` (#9205). Since #13881 it
     * is the second rung under the recipient's own `sys_user.locale`, composed
     * in `recipient-locale.ts` exactly as the email channel composes it.
     */
    getDefaultTemplateLocale?(organizationId?: string): DeploymentDefaultLocale;
    /**
     * The tenant default currency (ISO 4217, the `localization.currency`
     * setting) of the delivery's organization, read the way a currency field
     * reads it (`resolveLocalizationContext` in `@objectstack/core`). Handed to
     * the template render as its `currency`, the code a `{{ amount | currency }}`
     * hole with no argument formats in. `undefined` (no default set, or not
     * wired) leaves the render without one, so such a hole refuses the delivery
     * with `TEMPLATE_INVALID` instead of formatting in a guessed currency.
     * REJECTS when the read itself failed: the render then runs without one,
     * and a `TEMPLATE_INVALID` that a default would cure is graded retryable
     * (`templateRefusalAfterCurrencyReadFault` in `email-channel.ts`).
     */
    getTenantCurrency?(organizationId: string | undefined): Promise<string | undefined>;
    /** User identity object the recipient's locale is read from (default `sys_user`). */
    userObject?: string;
}

/**
 * The always-on `inbox` channel (ADR-0012 §4).
 *
 * Unlike email/webhook/push, inbox is direction-reversed: there is no outbound
 * call — we write a `sys_inbox_message` row in our own DB and the user's client
 * pulls it. So it needs no connector/transport. One delivery → one row keyed by
 * the recipient user id.
 *
 * Recipients arrive already resolved to user ids by the `RecipientResolver`
 * (ADR-0030 P1) — the email→id fallback that used to live here moved up to the
 * single resolution home, so the channel just keys the row by `recipient`.
 */
export function createInboxChannel(opts: InboxChannelOptions): MessagingChannel {
    const objectName = opts.objectName ?? INBOX_OBJECT;
    const receiptObject = opts.receiptObject ?? RECEIPT_OBJECT;
    const userObject = opts.userObject ?? USER_OBJECT;

    /**
     * #13881 — the recipient's own `sys_user.locale`, read only on the
     * template path (the inline path renders no localized row). A failed read
     * costs the language, never the delivery: warn once and fall to the
     * deployment default.
     */
    async function readRecipientLocale(
        ctx: MessagingChannelContext,
        data: IDataEngine,
        userId: string,
    ): Promise<unknown> {
        try {
            const user = await data.findOne(
                userObject,
                { where: { id: userId }, fields: [RECIPIENT_LOCALE_FIELD] },
                { context: FAN_OUT_SYSTEM_CONTEXT },
            );
            return user?.[RECIPIENT_LOCALE_FIELD];
        } catch (err) {
            ctx.logger.warn(
                `[inbox] locale lookup for '${userId}' failed (${(err as Error).message}); using the deployment default`,
            );
            return undefined;
        }
    }
    const now = opts.now ?? (() => new Date().toISOString());

    /**
     * Write the inbox message and its `delivered` receipt, and answer the
     * message's id: `undefined` when the message was already there.
     *
     * [#45146] A delivery can be attempted twice, by two servers when a send
     * outlasts its claim, so the receipt's unique key (`notification_id`,
     * `user_id`, `channel`) decides which attempt writes. Both rows go in one
     * transaction, the receipt FIRST: a refusal by that key means another
     * attempt has committed both, and nothing is written, so a receipt already
     * `read` or `dismissed` stays so. A second attempt that overlaps the first
     * waits on the key until the first commits or rolls back.
     *
     * The database's error code says which refusal it was
     * (`isUniqueViolationError`: SQLite, PostgreSQL and MySQL), and the receipt
     * has no other unique key than its generated id. It is read off the
     * receipt insert itself and never off the transaction, which rolls back
     * before anything else is written: PostgreSQL ends one at its first error.
     *
     * Any other refusal of the receipt never costs the message
     * ({@link messageThenReceipt}).
     */
    async function writeOnce(
        ctx: MessagingChannelContext,
        data: InboxEngine,
        message: Record<string, unknown>,
    ): Promise<string | undefined> {
        if (message.notification_id !== null && typeof data.transaction === 'function') {
            let receiptRefusal: unknown;
            try {
                return await data.transaction(async (context, info) => {
                    // No transaction of our own (a driver without them, or a
                    // caller's open one) cannot take the receipt back when the
                    // message fails, and a receipt alone loses the message.
                    if (info?.owned !== true) return messageThenReceipt(ctx, data, message, context);
                    try {
                        await insertReceipt(data, message, context);
                    } catch (err) {
                        receiptRefusal = err;
                        throw err;
                    }
                    return insertMessage(data, message, context);
                }, FAN_OUT_SYSTEM_CONTEXT);
            } catch (err) {
                if (receiptRefusal === undefined) throw err;
                if (isUniqueViolationError(receiptRefusal)) return undefined;
            }
        }
        return messageThenReceipt(ctx, data, message, FAN_OUT_SYSTEM_CONTEXT);
    }

    /**
     * The message, then its receipt as best effort: receipts are the read-state
     * spine but a failure here must never turn a delivered message into a
     * failed one, so it is logged and the message stands. No receipt when the
     * event id is absent (a synthetic/minimal stack with nothing to key on).
     */
    async function messageThenReceipt(
        ctx: MessagingChannelContext,
        data: IDataEngine,
        message: Record<string, unknown>,
        context: object,
    ): Promise<string | undefined> {
        const id = await insertMessage(data, message, context);
        if (message.notification_id === null) return id;
        try {
            await insertReceipt(data, message, context);
        } catch (err) {
            ctx.logger.warn(
                `[inbox] delivered receipt write failed for '${message.user_id}' (${(err as Error).message}); inbox row stands`,
            );
        }
        return id;
    }

    async function insertMessage(
        data: IDataEngine,
        message: Record<string, unknown>,
        context: object,
    ): Promise<string | undefined> {
        const created = await data.insert(objectName, message, { context });
        const id = Array.isArray(created) ? created[0]?.id : created?.id ?? created;
        return id != null ? String(id) : undefined;
    }

    async function insertReceipt(data: IDataEngine, message: Record<string, unknown>, context: object): Promise<void> {
        await data.insert(receiptObject, {
            notification_id: message.notification_id,
            delivery_id: null,
            user_id: message.user_id,
            channel: 'inbox',
            state: 'delivered',
            at: message.created_at,
            organization_id: message.organization_id,
            created_at: message.created_at,
        }, { context });
    }

    return {
        id: 'inbox',

        async send(ctx: MessagingChannelContext, delivery: Delivery): Promise<SendResult> {
            const data = opts.getData();
            const n = delivery.notification;

            if (!data) {
                ctx.logger.warn(
                    `[inbox] no data engine registered; inbox row for '${delivery.recipient}' not persisted`,
                );
                return { ok: true };
            }

            const userId = delivery.recipient;
            const at = now();

            // ── The localizable path (#9225): a `notify` node's `template`
            // reference, carried in the payload exactly as the email channel
            // reads it (#9205). Without a renderer the emit-time fallback has
            // already degraded title/body to topic/'' — honest but unlocalized
            // — so a template-path delivery renders here, per recipient,
            // through `IEmailService.renderTemplate`'s `(name, locale)` ladder:
            // `subject` becomes the row's title and `text` its markdown body.
            let title = n.title;
            let bodyMd = n.body;
            const payload = (n.payload ?? {}) as Record<string, unknown>;
            const templateName =
                typeof payload.template === 'string' && payload.template.trim()
                    ? payload.template.trim()
                    : undefined;
            if (templateName) {
                const email = opts.getEmail?.();
                if (!email || typeof email.renderTemplate !== 'function') {
                    // Declared ≠ deliverable — fail loudly on the delivery row
                    // rather than silently downgrading to unlocalized content
                    // (mirrors the email channel's sendTemplate refusal).
                    return {
                        ok: false,
                        error: `TEMPLATE_UNSUPPORTED: notify template '${templateName}' needs an email service with renderTemplate(); ${email ? "the registered 'email' service does not provide it" : "no 'email' service is registered"}`,
                    };
                }
                // Per-recipient locale (#13881): the recipient's own
                // `sys_user.locale`, else the deployment default — the same
                // chain the email channel resolves, so one notification cannot
                // arrive in two languages across channels. `payload.locale` is
                // no longer consulted.
                const templateLocale = await resolveDeliveryLocale(
                    await readRecipientLocale(ctx, data, userId),
                    () => opts.getDefaultTemplateLocale?.(n.organizationId),
                );
                const templateData = (payload.templateData ?? undefined) as Record<string, unknown> | undefined;
                let currency: string | undefined;
                let currencyReadFault: string | undefined;
                try {
                    currency = await opts.getTenantCurrency?.(n.organizationId);
                } catch (err) {
                    // The read failed and learned nothing: render without a
                    // currency, and grade a refusal below (#27257).
                    currencyReadFault = (err as Error)?.message ?? String(err);
                }
                const renderInput: TemplateRenderInput = {
                    template: templateName,
                    ...(templateData !== undefined ? { data: templateData } : {}),
                    ...(templateLocale ? { locale: templateLocale } : {}),
                };
                // A plain assignment, not a spread: TypeScript checks the key
                // against the declared input, so a rename on either side fails
                // to compile. No default currency sends no key (#27754).
                if (currency) renderInput.currency = currency;
                // [ADR-0150 D3, #31699] The package the template name resolves from.
                const callerPackageId = templateCallerPackageOf(payload);
                if (callerPackageId) renderInput.callerPackageId = callerPackageId;
                try {
                    const rendered = await email.renderTemplate(renderInput);
                    title = rendered.subject;
                    bodyMd = rendered.text;
                } catch (err) {
                    // renderTemplate's failure vocabulary (TEMPLATE_NOT_FOUND /
                    // TEMPLATE_INACTIVE / MISSING_VARIABLES / TEMPLATE_INVALID)
                    // arrives as a thrown Error — keep the code at the front of
                    // the row's error so classifyError() below can grade it
                    // permanent — unless the currency read failed first.
                    return {
                        ok: false,
                        error: await templateRefusalAfterCurrencyReadFault(
                            (err as Error)?.message ?? String(err),
                            currencyReadFault,
                            (probe) => email.renderTemplate!({
                                template: templateName,
                                ...(templateData !== undefined ? { data: templateData } : {}),
                                ...(templateLocale ? { locale: templateLocale } : {}),
                                ...(callerPackageId ? { callerPackageId } : {}),
                                currency: probe,
                            }),
                        ),
                    };
                }
            }

            const row: Record<string, unknown> = {
                user_id: userId,
                notification_id: n.notificationId ?? null,
                actor_id: n.actorId ?? null,
                topic: n.topic,
                title,
                body_md: bodyMd,
                severity: n.severity ?? 'info',
                action_url: n.actionUrl,
                organization_id: n.organizationId ?? null,
                created_at: at,
            };
            // [#32240] The keys `title` / `body_md` were rendered from, so a
            // reader in another language reads this row in theirs
            // (`inbox-reader-locale.ts`). Read off the unit the service or the
            // dispatcher set, never off `payload`. Not on the template path:
            // that text is the template's, not the keys'. Absent ⇒ the column
            // is left unwritten, the insert byte-identical to before.
            if (n.keyedText && !templateName) row[INBOX_TEXT_KEYS_FIELD] = n.keyedText;

            let inboxId: string | undefined;
            try {
                // Inside this `try` so an unknown actor answers the SendResult
                // the engine's own refusal did — see assertActorReferenceResolves.
                await assertActorReferenceResolves(data, objectName, row.actor_id);
                // Read-state lives in the receipt (ADR-0030), not on the inbox row.
                inboxId = await writeOnce(ctx, data, row);
            } catch (err) {
                return { ok: false, error: `inbox insert failed: ${(err as Error).message}` };
            }

            return { ok: true, externalId: inboxId };
        },

        classifyError(err: unknown): ErrorClass {
            // #9225 — a template-resolution failure is wrong METADATA, not a
            // transport hiccup (same grading as the email channel, #9205):
            // re-trying the identical delivery can never succeed until someone
            // edits the template/node, so grade it permanent instead of
            // burning the retry schedule. These are
            // `IEmailService.renderTemplate`'s own error codes plus this
            // channel's missing-capability refusal above. `TEMPLATE_INVALID`
            // is a template whose hole the mail grammar refuses: stored before
            // the authoring rule existed, it fails every attempt until it is
            // republished.
            const msg = typeof err === 'string' ? err : String((err as Error)?.message ?? err ?? '');
            if (/\b(TEMPLATE_NOT_FOUND|TEMPLATE_INACTIVE|MISSING_VARIABLES|TEMPLATE_INVALID|TEMPLATE_UNSUPPORTED)\b/.test(msg)) {
                return 'permanent';
            }
            // A failed local insert is almost always transient (lock/timeout).
            return 'retryable';
        },
    };
}
