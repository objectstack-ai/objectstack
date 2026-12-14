// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataValidationResult } from '../kernel/metadata-plugin.zod.js';

/**
 * IEmailService — Outbound Email Service Contract
 *
 * Sends transactional or marketing email through a pluggable transport
 * (SMTP, SendGrid, Resend, SES, etc.). Concrete implementations live in
 * `@objectstack/plugin-email`; integrations (nodemailer, third-party
 * SDKs) plug in as an `IEmailTransport`.
 *
 * Registered as runtime service slot 'email' by `@objectstack/plugin-email`
 * (`ctx.registerService('email', ...)`). Not a `CoreServiceName` member
 * itself — email delivery is subsumed under the 'notification' core service.
 *
 * Follows Dependency Inversion Principle - plugins depend on this
 * interface, not on concrete email service implementations.
 */

/**
 * A single recipient address. Either a bare address (`alice@example.com`)
 * or a display-name + address pair (`"Alice" <alice@example.com>`).
 */
export type EmailAddress =
  | string
  | { name?: string; address: string };

/**
 * Inline attachment supplied with a send.
 *
 * - `content` may be a UTF-8 string or a Buffer for binary payloads.
 * - `contentType` defaults to `application/octet-stream` when omitted.
 */
export interface EmailAttachment {
  filename: string;
  content: string | Buffer;
  contentType?: string;
  /** Optional Content-ID for inline HTML referencing (`cid:<id>`). */
  cid?: string;
}

/**
 * Input for IEmailService.send().
 */
export interface SendEmailInput {
  /** Envelope recipients. */
  to: EmailAddress | EmailAddress[];
  /** Envelope sender. When omitted, the service's configured default-from is used. */
  from?: EmailAddress;
  /** Carbon-copy recipients. */
  cc?: EmailAddress | EmailAddress[];
  /** Blind-carbon-copy recipients. */
  bcc?: EmailAddress | EmailAddress[];
  /** Address used for Reply-To header. */
  replyTo?: EmailAddress;
  /** Subject line. */
  subject: string;
  /** Plain-text body (recommended for accessibility / spam scoring). */
  text?: string;
  /** HTML body. At least one of `text` or `html` must be supplied. */
  html?: string;
  /** Inline / attached files. */
  attachments?: EmailAttachment[];
  /** Extra headers to merge onto the outgoing message. */
  headers?: Record<string, string>;
  /** Optional related record for activity-stream linkage. */
  relatedObject?: string;
  relatedId?: string;
  /** User id for `sent_by` audit linkage. */
  sentBy?: string;
  /**
   * Organization (tenant) id stamped verbatim onto the persisted
   * `sys_email.organization_id` (commit b706af987, Decision 2 of #11303).
   *
   * Pass-through only: the email service's writer runs under a constant
   * system context and MUST NOT resolve or fabricate an organization — a
   * wrong `organization_id` is silently authoritative to every report,
   * export and cleanup script that filters by organization, which is worse
   * than a null. Producers that already hold one (e.g. the messaging email
   * channel's `delivery.notification.organizationId`) thread it here; omit
   * it when the caller genuinely has none — absent stays legal, and the
   * engine then stamps the one organization it can derive for the row or
   * refuses the insert where it can derive none (ADR-0131 D9); the row stays
   * unstamped only in a composition that registers no organization object.
   * Mail about a person rather than an organization
   * (auth verification, password reset) is {@link identityMail} instead. Forward-stamping only; pre-existing org-less rows are not
   * backfilled.
   */
  organizationId?: string;
  /**
   * Identity mail: a message about a PERSON rather than an organization —
   * verification, password reset, magic link, email-change notice, an
   * account invitation to someone who belongs to no organization yet.
   *
   * `true` routes the persisted row to `sys_identity_email`, the
   * deployment-level sibling of `sys_email` with the same row shape and no
   * organization column (ADR-0131 D7, ruling of record 6257510973, letter
   * Q2 A), delivered by the same outbox, status and attachment pipeline.
   * Absent or `false` keeps the row in `sys_email`, the tenant mail log.
   *
   * Identity mail has no organization to carry, so `organizationId` alongside
   * `identityMail: true` is refused as a validation failure — never one of the
   * two silently dropped.
   */
  identityMail?: boolean;
  /**
   * The message is sent only if the mail log records it. `true`: when the
   * log row cannot be written (no persistence, or the insert fails), the send
   * is refused with `SERVICE_UNAVAILABLE` and nothing is delivered. Absent or
   * `false` keeps the default, where a message whose row could not be written
   * is still delivered, with a warning. A script body's `ctx.email.send` sets
   * it.
   */
  requireLogRow?: boolean;
}

/**
 * Normalized message handed to an IEmailTransport. Service performs
 * input validation + default-from application before invoking transport.
 */
export interface NormalizedEmailMessage {
  to: string[];
  from: string;
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  subject: string;
  text?: string;
  html?: string;
  attachments?: EmailAttachment[];
  headers?: Record<string, string>;
}

/**
 * Transport-level result. Plugins typically convert this into the
 * service-level SendEmailResult by enriching with logId / status.
 */
export interface TransportSendResult {
  messageId: string;
  /** Optional raw response from the underlying provider. */
  response?: string;
  /**
   * What the transport did with the message, when that was not a delivery.
   *
   * `'logged'`: the transport only recorded the message (a log-only /
   * dry-run transport such as plugin-email's `LogTransport`) and nothing left
   * the process. The service then finalizes the mail log row as `logged`
   * instead of `sent`, so the log never reads as delivered. Absent: the
   * transport handed the message to a real mail system, and the row reads
   * `sent`. Free-form `response` text is never read for this.
   *
   * It is a per-send answer only. `IEmailService.isConfigured()` is a separate
   * service-level question ("will mail sent through this service be
   * delivered?"), and plugin-email answers it by the transport's class: only
   * its own `LogTransport` reads as not configured. A host-supplied transport
   * that answers `outcome: 'logged'` has its rows recorded `logged`, but the
   * service still reports `isConfigured() === true` for it, so the readers of
   * that flag (the messaging email channel's mount gate, the invitation
   * `link_only` answer, the sign-up refusals) treat it as delivering.
   */
  outcome?: 'logged';
}

/**
 * Pluggable email transport. Plugin-email ships a `LogTransport` for
 * development; production deployments inject a concrete transport
 * (e.g. nodemailer / SendGrid SDK / Resend) implementing this shape.
 *
 * Transports MUST NOT mutate the message. They MAY enrich response
 * metadata (deliverability ids, provider response strings).
 */
export interface IEmailTransport {
  send(message: NormalizedEmailMessage): Promise<TransportSendResult>;
}

/**
 * Lifecycle status surfaced to callers, and stored as `sys_email.status` /
 * `sys_identity_email.status`.
 *
 * - `queued` — accepted, no delivery attempt finished yet.
 * - `sent` — a transport handed the message to a real mail system.
 * - `logged` — terminal, NOT a delivery: the active transport only recorded
 *   the message (`TransportSendResult.outcome: 'logged'`) and no mail left the
 *   process. It is neither a failure to retry nor a send to count as sent.
 * - `failed` — every attempt failed, or the message was refused; `error` says why.
 */
export type EmailDeliveryStatus = 'queued' | 'sent' | 'logged' | 'failed';

/**
 * Outcome of IEmailService.send().
 */
export interface SendEmailResult {
  /** Always set; matches sys_email.id when persistence is enabled. */
  id: string;
  status: EmailDeliveryStatus;
  /** Set when status is `'sent'` or `'logged'` (a log-only transport's synthetic id). */
  messageId?: string;
  /** Set when status='failed'. */
  error?: string;
}

/**
 * Input for IEmailService.sendTemplate(). Resolves a named `email_template`
 * from the metadata registry — the environment's item over each code
 * package's declaration, the built-in auth templates included — renders it
 * against `data`, and forwards through the same transport pipeline as
 * `send()`.
 */
export interface SendTemplateInput {
  /**
   * Template identifier (the `email_template` item's `name`), e.g.
   * `'auth.password_reset'`. The name is matched exactly; only the locale
   * member is resolved, by the ladder documented on `locale` below. Every
   * rung of it loads one row at one tag exactly, so `en` and `en-US` stay two
   * distinct rows of the bundle: folding chooses which row is read, it never
   * merges two.
   */
  template: string;
  /** Envelope recipients. */
  to: EmailAddress | EmailAddress[];
  /** Render context — placeholders in subject/body are resolved against this object. */
  data?: Record<string, unknown>;
  /**
   * Deliver-only render values: delivered with the message and never written
   * to the stored mail row.
   *
   * The message the recipient receives renders `data` overlaid with these
   * values. The stored row (`sys_email` / `sys_identity_email`) records the
   * message rendered from `data` alone, so a hole present in both reads the
   * `data` value in the row, and the row gives no sign that deliver-only
   * values were overlaid. Required template variables are checked against
   * `data` alone, so a deliver-only value never satisfies one. A send carrying
   * any deliver-only value is delivered inline, never through the durable
   * queue, so its sender gives up queued delivery where a queue is mounted:
   * the queue delivers from the stored row, which does not hold them. A
   * message re-delivered from its stored row carries the row's faces.
   *
   * Only this server-side template send declares it; the caller-facing mail
   * doors (`POST /email/send`, a script body's `ctx.email.send`) take a
   * {@link SendEmailInput}, which has no such member.
   */
  deliverOnlyData?: Record<string, unknown>;
  /**
   * Preferred BCP-47 locale (e.g. user's locale).
   *
   * Resolution is deterministic, never "whichever row the store yields first"
   * (#7731). A call that NAMES a locale, over the built-in registry template
   * loader (the one `EmailServicePlugin` wires), walks (#28880):
   *
   *  1. this locale, folded against the locale tags the template's bundle
   *     carries by `resolveBundleLocale` (`@objectstack/spec/system`, the
   *     BCP-47 fold plugin-email imports rather than copying): exact, then
   *     case-insensitive (`zh-cn` → `zh-CN`), then the same platform locale
   *     table language (`zh-TW` → a `zh-Hant` row, `zh` → a `zh-CN` row, in
   *     any tag order), then base language (`en-GB` → `en`), then variant
   *     expansion (`zh-TW` → `zh-CN` when the bundle has no Traditional
   *     row), the first match in ascending tag order;
   *  2. the stack's declared fallback locale, as
   *     `II18nService.getFallbackLocale()` answers it (`i18n.fallbackLocale`,
   *     else `defaultLocale`), folded the same way. A host whose i18n service
   *     declares none, or that has no i18n service, skips this rung;
   *  3. `'en-US'`, exactly;
   *  4. none of them lands on a row: `TEMPLATE_NOT_FOUND`, which is permanent.
   *
   * A rung that resolves to a tag already tried is skipped. A replacement
   * `TemplateLoader` keeps the exact ladder: this locale matched exactly, then
   * `'en-US'`, then `TEMPLATE_NOT_FOUND`, with no fold and no declared
   * fallback.
   *
   * A call that omits `locale` keeps its own ladder. The service's part of it
   * holds over any loader: no fold, no declared fallback, and `'en-US'` first,
   * exactly, so "no locale" means the default rather than an arbitrary member.
   * When that misses, the service asks the loader for its own no-locale
   * answer. The built-in registry loader answers the bundle's `en-US` member,
   * else its lowest locale tag, so a single-locale bundle keeps rendering and
   * does so identically on every boot; a replacement `TemplateLoader` gives
   * its own deterministic best answer for the name.
   */
  locale?: string;
  /**
   * Reference timezone (IANA name, e.g. `America/New_York`) for rendering
   * `datetime` holes — `{{ ts | datetime }}` (ADR-0053 Phase 2). The caller
   * supplies the recipient's / tenant's zone (typically from the resolved
   * `ExecutionContext.timezone`). Unset → the runtime zone (pre-Phase-2
   * behavior). Calendar-day `date` holes are unaffected (tz-naive).
   */
  timezone?: string;
  /**
   * The tenant default currency (ISO 4217, e.g. `CNY`) a `currency` hole with
   * no argument formats in — `{{ amount | currency }}`. The caller supplies the
   * organization's `localization.currency` setting, read the way a currency
   * field reads it (typically the resolved `ExecutionContext.currency`). Unset
   * → such a hole refuses the send with `TEMPLATE_INVALID` and nothing is
   * sent: the amount is never formatted in a currency nobody chose. A hole
   * that names its code (`currency:EUR`) does not read this.
   */
  currency?: string;
  // `org` ("Tenant id for org-overlay resolution (when supported)") was REMOVED
  // 2026-08-25 (#11832, ADR-0049 enforce-or-remove). No implementation ever read
  // it — template resolution keys on `(name, locale)` only — so the key was
  // silently inert from the day it was declared; the "(when supported)" hedge
  // was the declaration admitting it. `organizationId` below is NOT a
  // replacement: it is the delivery row's tenant stamp (pass-through to
  // `sys_email.organization_id`, commit b706af987) and does not opt into any overlay
  // resolution. If org-overlay template rows ever become a measured business
  // need, that is a new capability with its own ruling — not this key revived.
  /** Envelope sender override (otherwise template.fromOverride → service default). */
  from?: EmailAddress;
  /** Carbon-copy recipients. */
  cc?: EmailAddress | EmailAddress[];
  /** Blind-carbon-copy recipients. */
  bcc?: EmailAddress | EmailAddress[];
  /** Reply-To header override (otherwise template.replyTo). */
  replyTo?: EmailAddress;
  /** Inline / attached files. */
  attachments?: EmailAttachment[];
  /** Extra headers to merge onto the outgoing message. */
  headers?: Record<string, string>;
  /** Optional related record for activity-stream linkage. */
  relatedObject?: string;
  relatedId?: string;
  /** User id for `sent_by` audit linkage. */
  sentBy?: string;
  /**
   * Organization (tenant) id forwarded into the {@link SendEmailInput} this
   * template send performs, and stamped from there onto
   * `sys_email.organization_id` (commit b706af987). Same contract as
   * {@link SendEmailInput.organizationId}: pass-through only, optional,
   * absent stays legal. Distinct from the retired `org` member (removed
   * 2026-08-25, #11832), which declared template org-overlay *resolution*
   * and was never read — this member stamps the delivery row's tenant and
   * opts into no overlay resolution.
   */
  organizationId?: string;
  /**
   * Identity mail, forwarded into the {@link SendEmailInput} this template
   * send performs. Same contract as {@link SendEmailInput.identityMail}: the
   * row goes to `sys_identity_email`, and `organizationId` beside it is refused.
   */
  identityMail?: boolean;
  /**
   * The package the send is made from, which the template name resolves from
   * (ADR-0150 D3): that package's own template, else the one holder in its
   * declared dependency closure, else a refusal naming every candidate. A
   * flow's `notify` node passes the package whose own flow body is armed; an
   * environment-authored flow passes none.
   *
   * Omitted (or `null`), the send names no package and keeps the bare-name
   * meaning: the environment's own template, else the one package holder,
   * else a `409 RESOURCE_CONFLICT` refusal naming every holder. The auth mails
   * the platform sends by name resolve environment-wide whatever is passed.
   */
  callerPackageId?: string | null;
}

/**
 * Input for IEmailService.renderTemplate() — the render-only subset of
 * {@link SendTemplateInput}: everything template resolution + rendering
 * needs, nothing the delivery pipeline reads.
 */
export interface RenderTemplateInput {
  /**
   * Template identifier (the `email_template` item's `name`), e.g.
   * `'auth.password_reset'`.
   */
  template: string;
  /** Render context — placeholders in subject/body are resolved against this object. */
  data?: Record<string, unknown>;
  /**
   * The tenant default currency for a `currency` hole with no argument. Same
   * semantics as {@link SendTemplateInput.currency}: unset, such a hole
   * refuses the render with `TEMPLATE_INVALID`.
   */
  currency?: string;
  /**
   * Preferred BCP-47 locale. Resolution is the SAME ladder as
   * {@link SendTemplateInput.locale}, both the named-locale and the no-locale
   * one.
   */
  locale?: string;
  /**
   * Reference timezone (IANA name) for rendering `datetime` holes —
   * `{{ ts | datetime }}` (ADR-0053 Phase 2). Same semantics as
   * {@link SendTemplateInput.timezone}.
   */
  timezone?: string;
  /**
   * The package the render is made from. Same semantics as
   * {@link SendTemplateInput.callerPackageId}.
   */
  callerPackageId?: string | null;
  /**
   * Read the template's PENDING DRAFT where one exists (the draft-read switch
   * the metadata reads and the dataset query already carry under this name,
   * ADR-0037): each locale member that has an unpublished draft is rendered
   * from that draft, every other member from its published version, and a
   * name that exists only as a draft resolves. The locale ladder, the
   * required-variable check and the renderer are the ones `sendTemplate` uses.
   * Absent or `false`: the published template only, as before.
   *
   * Render-only by contract: {@link SendTemplateInput} declares no such member
   * and `sendTemplate` never reads a draft, whatever its input object carries.
   * A consumer that delivers what a render returns (a notification, an inbox
   * row, a mail built from the rendering) never sets it: a pending draft is
   * shown to the person reviewing it, never sent to anyone. A door that sets
   * it from a caller's request asks the draft-read admission first (the REST
   * preview door asks `mayReadPendingDrafts`), and answers a caller it does
   * not admit the published rendering, never a refusal.
   */
  previewDrafts?: boolean;
}

/**
 * Which stored version of the template a render read
 * ({@link RenderTemplateResult.resolved}).
 */
export interface RenderedTemplateVersion {
  /**
   * `draft` — the locale member's pending draft (only when the call set
   * {@link RenderTemplateInput.previewDrafts}); `published` — the version the
   * next send uses.
   */
  version: 'published' | 'draft';
  /** The locale member the ladder landed on — the one rendered. */
  locale: string;
  /**
   * For a `draft` only: the verdict the publish of the draft rendered would
   * give — the `_diagnostics` the metadata by-name read's draft-preview arm
   * serves for that member, which resolves the stored row by the same
   * served-row order as the list the render read, so every stored shape the
   * render can show is judged (the package's own row, the package-less row,
   * a declared override in the package's paired customization package, an
   * edit stored against a package of the same App that shipped the item
   * before it moved), each at the row's own binding — so a preview shows
   * what a publish would refuse before anyone publishes it.
   */
  publishVerdict?: MetadataValidationResult;
}

/**
 * Outcome of IEmailService.renderTemplate() — the rendered content of the
 * resolved `email_template`, mirroring what the template itself carries:
 * a subject, an HTML body, and a plain-text body (the template's `bodyText`
 * when present, otherwise derived from the rendered HTML). Consumers pick
 * the face they need — an email composer uses `html`/`text`, an in-app
 * inbox row uses `subject`/`text`.
 */
export interface RenderTemplateResult {
  /** Rendered subject line. */
  subject: string;
  /** Rendered HTML body (the template's `bodyHtml`). */
  html: string;
  /**
   * Rendered plain-text body — the template's `bodyText` when declared,
   * otherwise derived from the rendered HTML.
   */
  text: string;
  /**
   * Which version of the template was rendered, and in which locale. Optional
   * so existing implementations stay valid; an implementation that honours
   * {@link RenderTemplateInput.previewDrafts} sets it on every render, since
   * a preview that cannot say which version it shows is not answered.
   */
  resolved?: RenderedTemplateVersion;
}

/**
 * Email service contract.
 */
export interface IEmailService {
  /**
   * Send (or attempt to send) an email through the configured transport.
   * Implementations SHOULD persist a sys_email row when an ObjectQL
   * engine is wired, but MUST NOT throw if persistence fails — delivery
   * outcome takes precedence.
   */
  send(input: SendEmailInput): Promise<SendEmailResult>;

  /**
   * Resolve a named `email_template` from the metadata registry, render its
   * subject/body against `input.data`, then deliver via `send()`.
   *
   * Locale resolution is the ladder on {@link SendTemplateInput.locale}.
   *
   * Errors:
   * - `TEMPLATE_NOT_FOUND` — no rung of the locale ladder lands on a row of
   *   the name's bundle; for a call that named no locale, the name carries no
   *   members at all.
   * - `TEMPLATE_INACTIVE`  — the template exists but `active=false`.
   * - `MISSING_VARIABLES`  — declared `required` variables absent from `data`.
   * - `TEMPLATE_INVALID`   — the stored template has a hole the authoring rules
   *   refuse (rule `email-template-hole-grammar`: text after the `|` that is
   *   not a formatter name, a second formatter, a formatter the whitelist
   *   does not name, or a `currency` argument that is
   *   neither a literal ISO 4217 code nor a marked `@path`). It is refused
   *   at render, as `TEMPLATE_INVALID: email template <name> (locale=<l>):
   *   <hole and rule>`, so nothing is delivered. Permanent: retrying cannot
   *   succeed until the template is re-published without that hole. The same
   *   code refuses a `currency` hole with no argument when the call carries no
   *   tenant default currency ({@link SendTemplateInput.currency}); that one
   *   clears once the organization sets its default currency, or the hole
   *   names its code.
   */
  sendTemplate(input: SendTemplateInput): Promise<SendEmailResult>;

  /**
   * Resolve a named `email_template` from the metadata registry and render its
   * subject/body against `input.data` — WITHOUT sending anything. Strictly
   * render-only: no delivery, no queueing, no `sys_email` row. One resolver,
   * many channels (#9225): the same locale ladder + `{{var}}` renderer
   * (ADR-0053 format filters included) that `sendTemplate` delivers through,
   * exposed so non-email consumers (e.g. the messaging inbox channel) render
   * localized template content instead of duplicating the resolver.
   *
   * Locale resolution is the ladder on {@link SendTemplateInput.locale}.
   * With {@link RenderTemplateInput.previewDrafts} a locale member's pending
   * draft — the one the metadata draft overlay serves in that member's slot,
   * whichever stored shape it is ({@link RenderedTemplateVersion.publishVerdict}
   * names them) — is rendered in place of the version a send would use
   * (a preview of what a publish would make real);
   * {@link RenderTemplateResult.resolved} says which version and locale were
   * rendered.
   *
   * Errors (same vocabulary as `sendTemplate`, since resolution is shared):
   * - `TEMPLATE_NOT_FOUND` — no rung of the locale ladder lands on a row of
   *   the name's bundle; for a call that named no locale, the name carries no
   *   members at all.
   * - `TEMPLATE_INACTIVE`  — the template exists but `active=false`.
   * - `MISSING_VARIABLES`  — declared `required` variables absent from `data`.
   * - `TEMPLATE_INVALID`   — the stored template has a hole the authoring rules
   *   refuse (rule `email-template-hole-grammar`: text after the `|` that is
   *   not a formatter name, a second formatter, a formatter the whitelist
   *   does not name, or a `currency` argument that is
   *   neither a literal ISO 4217 code nor a marked `@path`). It is refused
   *   at render, as `TEMPLATE_INVALID: email template <name> (locale=<l>):
   *   <hole and rule>`, so nothing is rendered. Permanent: retrying cannot
   *   succeed until the template is re-published without that hole. The same
   *   code refuses a `currency` hole with no argument when the call carries no
   *   tenant default currency ({@link RenderTemplateInput.currency}).
   *
   * With {@link RenderTemplateInput.previewDrafts} only, after a draft
   * rendered: the metadata read of its publish verdict can fail (a store
   * failure, say), and its error propagates unchanged: nothing is answered.
   * A draft published or discarded between the render and that read raises
   * nothing: the read then serves the published item, and the answer carries
   * no `publishVerdict`.
   */
  renderTemplate(input: RenderTemplateInput): Promise<RenderTemplateResult>;

  /**
   * Whether mail sent through this service is actually delivered — the
   * deliverability fact, answered by the one package that owns the transport.
   * Same name and shape as `ISmsService.isConfigured()` (`./sms-service`).
   *
   * - `true` — the active transport hands messages to a real delivery
   *   provider (SMTP, an API provider, an injected transport). It says the
   *   transport is live, not that any one send will succeed: a send can still
   *   resolve `status: 'failed'`.
   * - `false` — no delivery transport is active: `send()` / `sendTemplate()`
   *   still resolve and still record their audit row, but no mail leaves the
   *   process. A `log` transport (plugin-email's development default) is
   *   NEVER delivering, in any environment — it always answers `false`.
   *
   * The answer is read at call time and follows runtime transport swaps (for
   * example a transport rebuilt from the `mail` settings namespace), so
   * consumers call it when they decide, never cache it at boot.
   *
   * Optional so existing implementations stay valid. A consumer MUST treat an
   * absent member as UNKNOWN, never as `true`: a flow whose success depends on
   * mail reaching someone (a sign-up answered as a success on the promise of a
   * mail, a verification or reset link) reads absent the same as `false` and
   * keeps its explicit refusal — reading "a service is wired" as delivery
   * reopens the #15587 black hole (a fake success with no mail).
   */
  isConfigured?(): boolean;

  /**
   * The deployment's configured sender — the `from` {@link send} applies when
   * the input names none (`defaultFrom` on the constructor channel, or
   * Setup → Notifications → Email Channel → From email on the settings
   * channel). Read at call time, so it follows a sender changed in the `mail`
   * settings namespace;
   * `undefined` when no sender is configured.
   *
   * Read by the REST send door (`POST {base}/email/send`), which bounds an
   * HTTP caller's `from` to this address. Server-internal senders (flows,
   * notifications, auth mail) call {@link send} directly and are not bounded
   * by it.
   *
   * Optional so existing implementations stay valid. A consumer MUST treat an
   * absent member as UNKNOWN: a bound that cannot read the configured sender
   * refuses a caller-chosen `from` rather than admitting it.
   */
  getDefaultFrom?(): EmailAddress | undefined;
}
