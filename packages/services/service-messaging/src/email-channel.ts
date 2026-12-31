// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine } from '@objectstack/spec/contracts';
import type {
    ChannelAvailability,
    ChannelAvailabilityQuery,
    ChannelUnavailableReason,
    Delivery,
    ErrorClass,
    MessagingChannel,
    MessagingChannelContext,
    SendResult,
} from './channel.js';
import {
    NotificationTemplateStore,
    renderNotification,
    DEFAULT_LOCALE,
} from './template-renderer.js';
import { RECIPIENT_LOCALE_FIELD, USER_OBJECT, resolveDeliveryLocale, type DeploymentDefaultLocale } from './recipient-locale.js';
import { FAN_OUT_SYSTEM_CONTEXT } from './fan-out-system-context.js';
import {
    resolveSenderAvatar,
    templatePlacesSenderAvatar,
    type AvatarStorageSurface,
} from './sender-avatar.js';
import { SENDER_AVATAR_HOLE } from './platform-inline-image-holes.js';

/** The user identity object a recipient id is resolved to an address against (re-exported from the locale seam, #13881). */
export { USER_OBJECT };

/**
 * Structural view of the email service (`@objectstack/plugin-email`'s
 * `EmailService`), declared locally so service-messaging takes no runtime
 * dependency on it — the channel resolves whatever is registered under the
 * `email` service and sends through this shape (mirrors the `notify` node's
 * `MessagingServiceSurface` pattern).
 */
export interface EmailSenderSurface {
    send(input: {
        to: string | string[];
        subject: string;
        html?: string;
        text?: string;
        /**
         * Structural mirror of `SendEmailInput.organizationId` (commit b706af987) —
         * the tenant stamp for `sys_email.organization_id`, threaded from
         * `delivery.notification.organizationId` when the delivery holds
         * one. Optional: an org-less delivery sends without it.
         */
        organizationId?: string;
        /**
         * Structural mirror of `SendEmailInput.attachments` (`EmailAttachment`):
         * the channel sends at most one, the sender's picture as an inline
         * part (`cid`) its html references (`sender-avatar.ts`).
         */
        attachments?: Array<{ filename: string; content: string | Buffer; contentType?: string; cid?: string }>;
    }): Promise<{ id?: string } | unknown>;
    /**
     * Structural mirror of `IEmailService.isConfigured` — whether mail sent
     * through the service is actually delivered, answered by the package that
     * owns the transport. plugin-email answers `false` while its live
     * transport is the LogTransport (no `mail` settings saved: every send
     * resolves and writes `sys_email`, and no mail leaves the process), and
     * reads the live transport on every call, so the answer follows a
     * transport the `mail` settings swap in without a restart.
     *
     * OPTIONAL, as on the contract. An implementation without it is UNKNOWN,
     * and this channel keeps treating it as it always has (available): only an
     * explicit `false` is evidence that nothing would be delivered
     * ({@link emailTransportRefusal}).
     */
    isConfigured?(): boolean;
    /**
     * Structural mirror of `IEmailService.sendTemplate` (#9205) — resolves a
     * `sys_email_template` bundle by `(template, locale)` with the documented
     * en-US fallback ladder, renders it against `data`, and delivers. OPTIONAL
     * because this is a structural view of a service resolved at runtime: an
     * older or third-party email implementation may not provide it, and a
     * delivery that needs it then fails LOUDLY on the delivery row rather than
     * degrading to unlocalized content (declared = enforced, ADR-0049).
     */
    sendTemplate?(input: {
        template: string;
        to: string | string[];
        data?: Record<string, unknown>;
        locale?: string;
        /** Same tenant stamp as on `send` (commit b706af987) — forwarded by the email service into the send it performs. */
        organizationId?: string;
        /**
         * Structural mirror of `RenderTemplateInput.currency` — the ISO 4217
         * code a `{{ amount | currency }}` hole with no argument formats in
         * (the organization's `localization.currency`, #26939). Absent when
         * the delivery has no tenant default; the renderer then refuses such
         * a hole with `TEMPLATE_INVALID` rather than guessing a currency.
         */
        currency?: string;
        /**
         * Structural mirror of `SendTemplateInput.callerPackageId` — the
         * package the template name resolves from (ADR-0150 D3): the package
         * whose own flow body sent the notification. Absent, the name keeps
         * its bare-name meaning.
         */
        callerPackageId?: string;
    }): Promise<{ id?: string; status?: string; error?: string } | unknown>;
    /**
     * Structural mirror of `IEmailService.renderTemplate` (#9225) — resolves a
     * `sys_email_template` bundle by `(template, locale)` with the same
     * documented en-US ladder as `sendTemplate` and returns the rendered
     * content WITHOUT sending. OPTIONAL for the same reason `sendTemplate` is:
     * an older or third-party email implementation may not provide it, and a
     * consumer that needs it (the inbox channel's template path) then fails
     * LOUDLY on the delivery row rather than degrading silently
     * (declared = enforced, ADR-0049).
     */
    renderTemplate?(input: {
        template: string;
        data?: Record<string, unknown>;
        locale?: string;
        /** Same default currency as on `sendTemplate` (#26939). */
        currency?: string;
        /** Same caller package as on `sendTemplate` (ADR-0150 D3). */
        callerPackageId?: string;
    }): Promise<{ subject: string; html: string; text: string }>;
}

/** The input `EmailSenderSurface.sendTemplate` declares — the email channel builds it by name. */
type TemplateSendInput = Parameters<NonNullable<EmailSenderSurface['sendTemplate']>>[0];

/**
 * [ADR-0150 D3, #31699] The package a delivery's template name resolves from:
 * `payload.templateCallerPackageId`, which a flow's `notify` node writes beside
 * `template` when the flow body it ran is a package's own. Absent (an
 * environment-authored flow, a producer that names none, a delivery row
 * snapshotted before the key existed), the send names no package and the name
 * keeps its bare-name meaning.
 */
export function templateCallerPackageOf(payload: Record<string, unknown>): string | undefined {
    const value = payload.templateCallerPackageId;
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

export interface EmailChannelOptions {
    /**
     * Resolve the email service; `undefined` ⇒ there is no transport, which
     * {@link MessagingChannel.isAvailable} reports as
     * `transport_not_configured` and {@link MessagingChannel.send} REFUSES with
     * the same reason (commit 879b51270). ⛔ Not a no-op success: a delivery nothing was
     * sent for is never reported as delivered. A resolved service whose
     * `isConfigured()` answers `false` (only the log transport is live) is
     * answered the same way (#30510).
     */
    getEmail(): EmailSenderSurface | undefined;
    /** Resolve the data engine (recipient address lookup). */
    getData(): IDataEngine | undefined;
    /** Template store for `(topic, 'email', locale)` rendering. */
    store: NotificationTemplateStore;
    /** User identity object override (default {@link USER_OBJECT}). */
    userObject?: string;
    /** Locale used when the delivery carries none (default {@link DEFAULT_LOCALE}). */
    defaultLocale?: string;
    /**
     * The DEPLOYMENT DEFAULT locale of the delivery's organization
     * (`recipient-locale.ts`, rung 2), probed lazily at delivery time so it
     * tracks live settings changes and a late-registered service.
     *
     * Since #13881 (maintainer ruling 2026-09-01) this is the SECOND rung of
     * the recipient-locale chain, not the whole of it: the first is the
     * recipient's own `sys_user.locale`, read off the same row the address
     * comes from, and the two are composed in ONE place —
     * `recipient-locale.ts` (`resolveDeliveryLocale`). The 2026-08-13
     * deferral that made this the whole answer lifted when hotcrm measured
     * the pull. Request-scoped locale (`Accept-Language`) still does not
     * exist at async delivery time and is not a rung.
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
     * ({@link templateRefusalAfterCurrencyReadFault}).
     */
    getTenantCurrency?(organizationId: string | undefined): Promise<string | undefined>;
    /**
     * The `storage` service the sender's picture is read from
     * (`sender-avatar.ts`). Absent, or answering `undefined`: no picture is
     * attached and a `{{ sender_avatar }}` hole renders empty.
     */
    getStorage?(): AvatarStorageSurface | undefined;
    /**
     * Whether the `mail` setting `sender_avatar_outside_recipients` is on:
     * recipients outside the notification's organization see the sender's
     * picture only then. Absent or rejecting: off (the default).
     */
    showSenderAvatarToOutsideRecipients?(): Promise<boolean>;
}

/**
 * The ISO 4217 code for "no currency" (`XXX`, formatted `¤1,234.50`): the
 * stand-in default {@link templateRefusalAfterCurrencyReadFault} renders with
 * to ask whether a default would cure a refusal. Never sent: the probe only
 * renders.
 */
const NO_CURRENCY_PROBE = 'XXX';

/**
 * [#27257] The row error of a templated delivery whose render failed. A read
 * that FAILED is not a read that found no default: when `getTenantCurrency`
 * rejected and the render then answered `TEMPLATE_INVALID`, the template is
 * rendered once more WITHOUT sending (`renderWithDefault`), with
 * {@link NO_CURRENCY_PROBE} as the default.
 *
 * - The probe renders: the only refusal was the missing default, which the
 *   read would have supplied. The error is rewritten WITHOUT a `TEMPLATE_*`
 *   code, so `classifyError` grades it retryable.
 * - The probe still answers `TEMPLATE_INVALID`: a default cannot cure the
 *   template (a hole the grammar refuses, an `@path` value that is not a
 *   code). That refusal is returned as it stands, graded permanent.
 * - No probe (an email service without `renderTemplate`) or a probe failing
 *   any other way: the cause cannot be told apart, and the read fault is
 *   transient, so it is rewritten and retried.
 *
 * Any other failure, and every refusal after a read that succeeded, is
 * returned unchanged. Shared by the email and inbox channels.
 */
export async function templateRefusalAfterCurrencyReadFault(
    message: string,
    currencyReadFault: string | undefined,
    renderWithDefault: ((currency: string) => Promise<unknown>) | undefined,
): Promise<string> {
    if (currencyReadFault === undefined || !/\bTEMPLATE_INVALID\b/.test(message)) return message;
    if (renderWithDefault) {
        try {
            await renderWithDefault(NO_CURRENCY_PROBE);
        } catch (err) {
            const standing = (err as Error)?.message ?? String(err);
            if (/\bTEMPLATE_INVALID\b/.test(standing)) return standing;
        }
    }
    return `the template was not rendered: the organization's default currency could not be read (${currencyReadFault}); the delivery is retried until that read succeeds`;
}

/**
 * The ONE token both members of this channel use for "there is no transport"
 * (commit 879b51270) — the reason `isAvailable()` already returns, reused verbatim so the
 * refusal `send()` writes onto the delivery row and the suppression fan-out
 * records on `sys_notification.suppressed_channels` name the same condition.
 *
 * ⛔ Deliberately NOT a new error code. The vocabulary is the closed
 * `CHANNEL_UNAVAILABLE_REASONS` set in `channel.ts`, and the annotation is what
 * holds this constant inside it: a token nobody declared would not compile
 * here, so the two spellings cannot drift apart silently.
 *
 * It leads the error string because `classifyError` below reads the row's error
 * text, and the same convention already applies to `sendTemplate`'s codes.
 */
const TRANSPORT_NOT_CONFIGURED: ChannelUnavailableReason = 'transport_not_configured';

/**
 * [#30510, cloud#2549 ruling B item ③] Why a resolved email service cannot
 * deliver, or `undefined` when nothing says it cannot.
 *
 * A registered `email` service is not a transport. plugin-email registers one
 * on every boot, and with no `mail` settings saved it holds the LogTransport:
 * a send resolves, writes `sys_email`, and no mail leaves the process. Before
 * this, the channel read "a service is registered" as "available", so every
 * e-mail notification on such a deployment dispatched to `success` while
 * nobody was mailed.
 *
 * Asked of the service, ⛔ never of the options it was built from: the answer
 * must follow a transport the `mail` settings swap in after boot, and only the
 * service sees its live transport. Read on every call, never cached.
 *
 * Only an explicit `false` refuses. `isConfigured` is optional on the
 * contract, and an implementation without it is unknown, not a log transport:
 * reading its absence as "no transport" would mute every host-supplied email
 * service that predates the member, which is not what the ruling decided.
 */
function emailTransportRefusal(email: EmailSenderSurface): string | undefined {
    if (typeof email.isConfigured !== 'function') return undefined;
    return email.isConfigured() === false
        ? "the 'email' service has no delivering transport (only the log transport is active; configure the mail settings)"
        : undefined;
}

const EMAIL_SHAPE = (s: string): boolean => {
    // Linear, non-backtracking "looks like an email" — same shape as the
    // recipient resolver's check (avoids the ReDoS-prone regex).
    if (!s || /\s/.test(s)) return false;
    const at = s.indexOf('@');
    if (at <= 0 || at !== s.lastIndexOf('@') || at === s.length - 1) return false;
    const dot = s.slice(at + 1).indexOf('.');
    return dot > 0 && dot < s.length - at - 2;
};

/**
 * The `email` channel (ADR-0030 P3) — delivers a notification by email.
 *
 * It adds only the messaging semantics on top of the existing email transport
 * (ADR-0022 "channel delegates transport to a sub-system"): resolve the
 * recipient's address, render `(topic, 'email', locale)` from
 * `sys_notification_template` (fallback to `payload.title`/`body`), and hand the
 * subject/body to the `email` service. Retry/backoff/dead-letter come for free
 * from the P1 outbox dispatcher.
 *
 * A delivery whose payload carries a `template` reference (a `notify` node's
 * localizable path, #9205) takes precedence over both: it routes through
 * `IEmailService.sendTemplate({ template, locale, data })`, which resolves the
 * `sys_email_template` bundle by `(name, recipient locale)`.
 *
 * The recipient locale is resolved HERE, per recipient, after fan-out
 * (#13881, maintainer ruling 2026-09-01): the recipient's own
 * `sys_user.locale` — read off the same row the address comes from — else the
 * deployment default from {@link EmailChannelOptions.getDefaultTemplateLocale};
 * absent/empty/malformed always falls back and never dead-letters. Both arms
 * of this channel (the `sendTemplate` path and the `sys_notification_template`
 * path) use that one resolution. A producer-set `payload.locale` — the
 * pre-ruling single value for the whole notification — is no longer consulted.
 *
 * Failure is always REPORTED, never absorbed (commit 879b51270): no email service ⇒ a
 * refusal carrying the declared `transport_not_configured` reason, graded
 * `permanent` so the row dead-letters on attempt one; a recipient with no
 * resolvable address ⇒ a reported failure. Either way the delivery row shows
 * why — ⛔ nothing this channel did not send is recorded as delivered.
 */
export function createEmailChannel(opts: EmailChannelOptions): MessagingChannel {
    const userObject = opts.userObject ?? USER_OBJECT;
    const defaultLocale = opts.defaultLocale ?? DEFAULT_LOCALE;

    /**
     * The recipient, resolved ONCE per delivery: the address to send to and
     * the locale to render in (#13881 — one `sys_user` read yields both, so
     * the per-recipient locale costs no second query).
     */
    interface ResolvedRecipient {
        address: string;
        /** Already composed with the deployment default; `undefined` ⇒ the ladders' documented floor. */
        locale: string | undefined;
    }

    async function resolveRecipient(
        ctx: MessagingChannelContext,
        data: IDataEngine | undefined,
        recipient: string,
        organizationId: string | undefined,
    ): Promise<ResolvedRecipient | undefined> {
        const deploymentLocale = () => opts.getDefaultTemplateLocale?.(organizationId);
        if (EMAIL_SHAPE(recipient)) {
            // A literal address has no `sys_user` row to read a locale from —
            // for it the deployment default is the whole chain.
            return { address: recipient, locale: await resolveDeliveryLocale(undefined, deploymentLocale) };
        }
        if (!data) return undefined;
        let user: Record<string, unknown> | null | undefined;
        // Set only when the row was read WITH the locale projection: after a
        // retry the column was never asked for, so whatever the row carries
        // under that key is not a read — rung 2 applies.
        let localeRead = false;
        try {
            // The explicit system opt-in — see FAN_OUT_SYSTEM_CONTEXT: the
            // recipient's address and locale, read for the delivery only.
            user = await data.findOne(userObject, {
                where: { id: recipient },
                fields: ['email', RECIPIENT_LOCALE_FIELD],
            }, { context: FAN_OUT_SYSTEM_CONTEXT });
            localeRead = true;
        } catch (err) {
            // Ruling item 3: NO path may dead-letter because of the locale
            // read. A `userObject` override that lacks the column must still
            // deliver — retry the address alone and fall to the deployment
            // default. Said once per delivery, at `warn`, because the loss is
            // functional (a language), not durability.
            ctx.logger.warn(
                `[email] recipient lookup for '${recipient}' with '${RECIPIENT_LOCALE_FIELD}' failed (${(err as Error).message}); retrying address-only`,
            );
            try {
                user = await data.findOne(
                    userObject,
                    { where: { id: recipient }, fields: ['email'] },
                    { context: FAN_OUT_SYSTEM_CONTEXT },
                );
            } catch (retryErr) {
                ctx.logger.warn(`[email] address lookup for '${recipient}' failed (${(retryErr as Error).message})`);
                return undefined;
            }
        }
        const email = user?.email;
        if (!(typeof email === 'string' && EMAIL_SHAPE(email))) return undefined;
        return {
            address: email,
            locale: await resolveDeliveryLocale(localeRead ? user?.[RECIPIENT_LOCALE_FIELD] : undefined, deploymentLocale),
        };
    }

    return {
        id: 'email',

        /**
         * Can this tenant send mail at all? (ruling on #17732 item 3.)
         *
         * Answered from the composition's transport configuration — the `email`
         * service this channel was handed — and from nothing else. No delivery
         * I/O, no recipient lookup, no settings read: a service-registry
         * closure call, which is why fan-out consults it inline and holds no
         * cache.
         *
         * ## The cost measurement the ruling asked for
         *
         * Mail configuration in this tree is the `mail` settings namespace, and
         * that manifest declares `scope: 'global'`
         * (`packages/services/service-settings/src/manifests/mail.manifest.ts`):
         * one deployment-wide provider/transport, materialised ONCE into a
         * single in-memory `IEmailTransport` on the `EmailService` and
         * hot-swapped by the settings change bus (`EmailServicePlugin`'s
         * `applySettings` → `setTransport`). So there is no per-tenant
         * transport row to read, and the answer costs no round trip at all.
         *
         * ⇒ NO CACHE, for two independent reasons: it would save nothing, and
         * it would be WRONG — a tick-scoped memo would keep answering
         * "unavailable" straight through the settings save that fixed it.
         *
         * The query still takes the tenant context, because the seam outlives
         * this measurement: the day mail configuration becomes tenant-scoped,
         * the answer changes here and no published interface has to move again.
         */
        isAvailable(_ctx: MessagingChannelContext, _query: ChannelAvailabilityQuery): ChannelAvailability {
            // A pure probe: no logging, no I/O, no side effects. The suppression
            // it causes is announced ONCE per emit by the service and recorded
            // durably on `sys_notification.suppressed_channels` — a line per
            // emit here would be the noisy half of an answer already written down.
            //
            // [#30510] A registered service whose live transport only logs is
            // the same condition as no service: nothing would be delivered.
            const email = opts.getEmail();
            return email && emailTransportRefusal(email) === undefined
                ? { available: true }
                : { available: false, reason: TRANSPORT_NOT_CONFIGURED };
        },

        async send(ctx: MessagingChannelContext, delivery: Delivery): Promise<SendResult> {
            const email = opts.getEmail();
            if (!email) {
                // [commit 879b51270] The SAME condition `isAvailable()` answers above, so
                // it gets the same answer — a refusal naming
                // `transport_not_configured`, ⛔ never `{ ok: true }`.
                //
                // This used to return success ("capability not installed —
                // no-op"), which recorded a delivery nobody performed: the row
                // reached `status: 'success'`, nothing went red, and a
                // deployment with no mail transport reported every notification
                // as delivered. The channel already KNEW it was unavailable.
                //
                // ⛔ Not a suppression either. A suppression is fan-out's
                // pre-write answer, recorded on
                // `sys_notification.suppressed_channels`; by the time `send()`
                // runs the delivery row exists and `SendResult` has no
                // suppression arm. Where both answers are decidable at once —
                // the plugin composition, whose `lazyChannelMount` gates the
                // mount on this very resolver — an absent transport is already
                // a REFUSAL (#18041/#18050), so refusing here is what makes the
                // two compositions answer one condition the same way.
                ctx.logger.warn(
                    `[email] no email service registered; '${delivery.recipient}' was NOT emailed`,
                );
                return {
                    ok: false,
                    error: `${TRANSPORT_NOT_CONFIGURED}: no 'email' service is registered; nothing was sent to '${delivery.recipient}'`,
                };
            }
            // [#30510] The same answer for a service whose live transport only
            // logs, which `isAvailable()` above gives too. This is the residue
            // fan-out's suppression cannot cover: a row written while a real
            // transport was live and dispatched after the settings dropped back
            // to the log transport. ⛔ Never handed to the service: its
            // LogTransport would "send" it, write `sys_email`, and the row
            // would read `success` with nobody mailed.
            const refusal = emailTransportRefusal(email);
            if (refusal !== undefined) {
                ctx.logger.warn(`[email] ${refusal}; '${delivery.recipient}' was NOT emailed`);
                return {
                    ok: false,
                    error: `${TRANSPORT_NOT_CONFIGURED}: ${refusal}; nothing was sent to '${delivery.recipient}'`,
                };
            }

            const n = delivery.notification;
            const resolved = await resolveRecipient(ctx, opts.getData(), delivery.recipient, n.organizationId);
            if (!resolved) {
                return { ok: false, error: `no email address for recipient '${delivery.recipient}'` };
            }
            const { address, locale: recipientLocale } = resolved;

            const payload = (n.payload ?? {}) as Record<string, unknown>;

            // ── The localizable path (#9205): a `notify` node's `template`
            // reference, carried in the payload (snapshotted onto the delivery
            // row by the outbox, so it survives the durable path). Resolution
            // happens HERE, per recipient, because this is the first moment a
            // single recipient exists: `sendTemplate` picks the
            // `(name, recipient locale)` row with its documented en-US ladder
            // and renders `templateData` into the `{{var}}` holes. The
            // recipient locale is the one resolved above (#13881): the
            // recipient's own `sys_user.locale`, else the deployment default.
            const templateName =
                typeof payload.template === 'string' && payload.template.trim()
                    ? payload.template.trim()
                    : undefined;
            if (templateName) {
                if (typeof email.sendTemplate !== 'function') {
                    // Declared ≠ deliverable — fail loudly on the delivery row
                    // rather than silently downgrading to unlocalized content.
                    return {
                        ok: false,
                        error: `TEMPLATE_UNSUPPORTED: notify template '${templateName}' needs an email service with sendTemplate(); the registered 'email' service does not provide it`,
                    };
                }
                const templateLocale = recipientLocale;
                const data = (payload.templateData ?? undefined) as Record<string, unknown> | undefined;
                let currency: string | undefined;
                let currencyReadFault: string | undefined;
                try {
                    currency = await opts.getTenantCurrency?.(n.organizationId);
                } catch (err) {
                    // The read failed and learned nothing: render without a
                    // currency, and grade a refusal below (#27257).
                    currencyReadFault = (err as Error)?.message ?? String(err);
                }
                const sendInput: TemplateSendInput = {
                    template: templateName,
                    to: address,
                    ...(data !== undefined ? { data } : {}),
                    ...(templateLocale ? { locale: templateLocale } : {}),
                    // Commit b706af987 — this channel HOLDS the organization (the
                    // tenant stamp the outbox snapshots per delivery), so
                    // it threads it for the sys_email.organization_id
                    // stamp. Absent stays absent — never fabricated.
                    ...(n.organizationId ? { organizationId: n.organizationId } : {}),
                };
                // A plain assignment, not a spread: TypeScript checks the key
                // against the declared input, so a rename on either side fails
                // to compile. No default currency sends no key (#27754).
                if (currency) sendInput.currency = currency;
                // [ADR-0150 D3, #31699] The package the template name resolves
                // from, as the node that emitted it recorded it.
                const callerPackageId = templateCallerPackageOf(payload);
                if (callerPackageId) sendInput.callerPackageId = callerPackageId;
                try {
                    const result = (await email.sendTemplate(sendInput)) as
                        | { id?: unknown; status?: unknown; error?: unknown }
                        | undefined;
                    // `IEmailService.send` reports transport failure as
                    // `status: 'failed'` rather than throwing — surface it.
                    if (result && result.status === 'failed') {
                        return { ok: false, error: String(result.error ?? 'email send failed') };
                    }
                    const id = result?.id;
                    return { ok: true, externalId: id != null ? String(id) : undefined };
                } catch (err) {
                    // sendTemplate's own failure vocabulary (TEMPLATE_NOT_FOUND /
                    // TEMPLATE_INACTIVE / MISSING_VARIABLES / TEMPLATE_INVALID)
                    // arrives as a thrown Error — keep the code at the front of
                    // the row's error so classifyError() below can grade it
                    // permanent — unless the currency read failed first.
                    const renderTemplate = email.renderTemplate?.bind(email);
                    return {
                        ok: false,
                        error: await templateRefusalAfterCurrencyReadFault(
                            (err as Error)?.message ?? String(err),
                            currencyReadFault,
                            renderTemplate && ((probe) => renderTemplate({
                                template: templateName,
                                ...(data !== undefined ? { data } : {}),
                                ...(templateLocale ? { locale: templateLocale } : {}),
                                ...(callerPackageId ? { callerPackageId } : {}),
                                currency: probe,
                            })),
                        ),
                    };
                }
            }

            // Same per-recipient resolution on the `sys_notification_template`
            // arm (#13881); the store walks its own ladder (`zh-CN` → `zh` →
            // the declared fallback and its primary subtag → DEFAULT_LOCALE)
            // underneath, so a tag with no row still renders.
            const locale = recipientLocale ?? defaultLocale;
            // The row is the recipient organization's: the delivery's own
            // organization keys the read (see NotificationTemplateStore).
            const template = await opts.store.load(n.topic ?? '', 'email', locale, n.organizationId);
            // [ruling 7473784420, Q1 A] The sender's picture, read only for a
            // template whose html face places the hole where the judge accepts
            // it; absent, the hole renders empty.
            const avatar = templatePlacesSenderAvatar(template)
                ? await resolveSenderAvatar(ctx, {
                    getData: opts.getData,
                    getStorage: opts.getStorage,
                    showToOutsideRecipients: opts.showSenderAvatarToOutsideRecipients,
                    userObject,
                }, {
                    actorId: n.actorId,
                    recipient: delivery.recipient,
                    recipientIsAddress: EMAIL_SHAPE(delivery.recipient),
                    organizationId: n.organizationId,
                })
                : undefined;
            const rendered = renderNotification(template, {
                topic: n.topic ?? '',
                payload,
                title: n.title,
                body: n.body,
            }, avatar ? { [SENDER_AVATAR_HOLE]: avatar.markup } : undefined);

            try {
                const result: any = await email.send({
                    to: address,
                    subject: rendered.subject,
                    ...(rendered.html !== undefined ? { html: rendered.html } : {}),
                    ...(rendered.text !== undefined ? { text: rendered.text } : {}),
                    // The inline part rides with the html that references it: an
                    // avatar is resolved only for a template whose html face places it.
                    ...(avatar ? { attachments: [avatar.attachment] } : {}),
                    // Commit b706af987 — same threading as the template arm above.
                    ...(n.organizationId ? { organizationId: n.organizationId } : {}),
                });
                const id = result?.id;
                return { ok: true, externalId: id != null ? String(id) : undefined };
            } catch (err) {
                return { ok: false, error: `email send failed: ${(err as Error).message}` };
            }
        },

        classifyError(err: unknown): ErrorClass {
            // #9205 — a template-resolution failure is wrong METADATA, not a
            // transport hiccup: re-trying the identical delivery can never
            // succeed until someone edits the template/node, so grade it
            // permanent (→ dead immediately, with the code on the delivery
            // row) instead of burning the whole retry schedule first. These
            // are `IEmailService.sendTemplate`'s own error codes plus this
            // channel's missing-capability refusal above. `TEMPLATE_INVALID`
            // is a template whose hole the mail grammar refuses (a second
            // formatter, a currency argument that is not a literal ISO 4217
            // code): stored before the authoring rule existed, it fails every
            // attempt until it is republished.
            //
            // [commit 879b51270] `transport_not_configured` joins them, and the grade is
            // driven rather than assumed: in the shipping composition the same
            // condition already terminates a claimed row at once — the mount
            // gate unmounts the channel and the dispatcher acks
            // `dead: true, attempts: 1` without consulting this method at all.
            // Grading the refusal `retryable` would make the two compositions
            // answer one condition differently, burning the whole ladder
            // against a transport that no attempt can install.
            const msg = typeof err === 'string' ? err : String((err as Error)?.message ?? err ?? '');
            if (/\b(TEMPLATE_NOT_FOUND|TEMPLATE_INACTIVE|MISSING_VARIABLES|TEMPLATE_INVALID|TEMPLATE_UNSUPPORTED)\b/.test(msg)) {
                return 'permanent';
            }
            if (msg.startsWith(`${TRANSPORT_NOT_CONFIGURED}:`)) return 'permanent';
            return 'retryable';
        },
    };
}
