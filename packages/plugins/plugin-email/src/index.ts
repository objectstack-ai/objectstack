// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/plugin-email
 *
 * Outbound email delivery for ObjectStack. Registers an `IEmailService`
 * implementation backed by a pluggable `IEmailTransport` — SMTP via
 * nodemailer, Resend, Postmark — and persists each attempt to the
 * `sys_email` system object for audit / activity-stream display.
 *
 * The list above is exhaustive on purpose: it used to read "SendGrid, …",
 * which no transport here has ever implemented (#5094). SendGrid and Amazon
 * SES are delivered through `SmtpTransport` against their published SMTP
 * endpoints. `EMAIL_TRANSPORT_PROVIDERS` is the machine-readable form.
 */

export { EmailServicePlugin, resolveDurableQueue, resolveAttachmentStore } from './email-plugin.js';
export type { EmailServicePluginOptions } from './email-plugin.js';
// [#22301] What a served boot constructs `EmailServicePlugin` with, from the
// deployment's mail configuration — read by `@objectstack/core`'s
// `resolveCapabilityArgument` off this module, for `os serve` and for
// `@objectstack/verify`'s `bootStack` alike.
export {
  resolveEmailCapabilityArg,
  resolveDeploymentAppName,
  type EmailCapabilityArg,
} from './capability-arg.js';
export {
  LogTransport,
  normalizeMessage,
  formatAddress,
  EMAIL_SEND_QUEUE,
  DEFAULT_TEMPLATE_LOCALE,
} from './email-service.js';
export {
  createRegistryEmailTemplateLoader,
  type EmailTemplateRegistrySources,
} from './template-loader.js';
export type {
  EmailServiceOptions,
  TemplateLoader,
  TemplateLoadOptions,
  EmailTemplateRow,
  EmailPersistence,
  EmailQueueDelivery,
  EmailSendQueuePayload,
  DeliverAttemptOptions,
  RowToNormalizedOptions,
} from './email-service.js';
export {
  SYS_EMAIL_ATTACHMENT_LIMIT_BYTES,
  encodeAttachmentsForRow,
  decodeAttachmentsFromRow,
  decodeAttachmentsFromRowAsync,
  readAttachmentColumn,
  materializeAttachment,
  collectAttachmentParts,
  storageKeysInColumn,
  withContentReclaimed,
  encodeHeadersForRow,
  decodeHeadersFromRow,
  type PersistedEmailAttachment,
  type EncodedAttachments,
  type AttachmentSource,
  type AttachmentPart,
  type CollectedAttachments,
} from './sys-email-payload.js';
export {
  EMAIL_ATTACHMENT_KEY_PREFIX,
  EMAIL_ATTACHMENT_RECLAIM_QUEUE,
  EMAIL_ATTACHMENT_RECLAIM_GRACE_MS,
  attachmentStorageKey,
  offloadAttachmentsToStorage,
  deleteAttachmentKeys,
  fetchAttachmentContent,
  type EmailAttachmentStore,
  type EmailAttachmentStorage,
  type EmailAttachmentReclaimPayload,
  type AttachmentOffload,
} from './attachment-storage.js';
export {
  reclaimAttachmentContent,
  RECLAIM_OBJECT,
  TERMINAL_EMAIL_STATUSES,
  type AttachmentReclaimEngine,
  type AttachmentReclaimOutcome,
  type ReclaimAttachmentContentOptions,
} from './attachment-reclaim.js';
// [#25190] `renderTemplate` is not on this entry: it took a template body
// inline and rendered its html face with no save moment, so the hole-placement
// rule, judged where a template is authored or published, could not see it
// (ruling 6335348115 on #25082, F2 B3). A template is an `email_template`
// item, rendered by `services.email` (`sendTemplate` / `renderTemplate`).
export { requireVars, htmlToText } from './template-engine.js';
export {
  ResendTransport,
  PostmarkTransport,
  SmtpTransport,
  makeTransport,
  smtpOptionsFromMailSettings,
  EMAIL_TRANSPORT_PROVIDERS,
  API_KEY_EMAIL_PROVIDERS,
  RETIRED_EMAIL_PROVIDERS,
  isEmailTransportProvider,
  emailProviderRequiresApiKey,
  retiredProviderGuidance,
  unsupportedProviderFix,
  type ResendTransportOptions,
  type PostmarkTransportOptions,
  type SmtpTransportOptions,
  type SmtpConnectPolicy,
  type SmtpConnectRequest,
  type SmtpConnectCallback,
  type MakeTransportOptions,
  type EmailTransportProvider,
  type ApiKeyEmailProvider,
} from './transports/index.js';
// [ADR-0131 D7, Q2 A] The two mail logs: tenant `sys_email` and its
// deployment-level identity-mail sibling.
export {
  TENANT_EMAIL_OBJECT,
  IDENTITY_EMAIL_OBJECT,
  EMAIL_LOG_OBJECTS,
  isEmailLogObject,
  type EmailLogObject,
} from './email-log-objects.js';
export {
  sweepStrandedOutbox,
  OUTBOX_OBJECT,
  OUTBOX_SWEEP_MIN_AGE_MS,
  OUTBOX_SWEEP_LIMIT,
  type OutboxSweepResult,
  type OutboxSweepService,
  type SweepStrandedOutboxOptions,
} from './outbox-sweep.js';
// [#8149] The `internal: true` header readback seam.
export {
  readInternalHeadersJson,
  isHeadersColumnRedacted,
  withRecoveredHeaders,
  SYS_EMAIL_OBJECT,
  HEADERS_COLUMN,
  type InternalFieldResolvingEngine,
} from './internal-header-readback.js';
export {
  AUTH_PASSWORD_RESET_TEMPLATE,
  AUTH_PASSWORD_RESET_TEMPLATE_ZH_CN,
  AUTH_PASSWORD_RESET_TEMPLATE_JA_JP,
  AUTH_PASSWORD_RESET_TEMPLATE_ES_ES,
  AUTH_PASSWORD_RESET_TEMPLATES,
  AUTH_VERIFY_EMAIL_TEMPLATE,
  AUTH_VERIFY_EMAIL_TEMPLATE_ZH_CN,
  AUTH_VERIFY_EMAIL_TEMPLATE_JA_JP,
  AUTH_VERIFY_EMAIL_TEMPLATE_ES_ES,
  AUTH_VERIFY_EMAIL_TEMPLATES,
  AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE,
  AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE_ZH_CN,
  AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE_JA_JP,
  AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE_ES_ES,
  AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATES,
  AUTH_MAGIC_LINK_TEMPLATE,
  AUTH_MAGIC_LINK_TEMPLATE_ZH_CN,
  AUTH_MAGIC_LINK_TEMPLATE_JA_JP,
  AUTH_MAGIC_LINK_TEMPLATE_ES_ES,
  AUTH_MAGIC_LINK_TEMPLATES,
  AUTH_INVITATION_TEMPLATE,
  AUTH_INVITATION_TEMPLATE_ZH_CN,
  AUTH_INVITATION_TEMPLATE_JA_JP,
  AUTH_INVITATION_TEMPLATE_ES_ES,
  AUTH_INVITATION_TEMPLATES,
  AUTH_ACCOUNT_INVITATION_TEMPLATE,
  AUTH_ACCOUNT_INVITATION_TEMPLATE_ZH_CN,
  AUTH_ACCOUNT_INVITATION_TEMPLATE_JA_JP,
  AUTH_ACCOUNT_INVITATION_TEMPLATE_ES_ES,
  AUTH_ACCOUNT_INVITATION_TEMPLATES,
  AUTH_TWO_FACTOR_OTP_TEMPLATE,
  AUTH_TWO_FACTOR_OTP_TEMPLATE_ZH_CN,
  AUTH_TWO_FACTOR_OTP_TEMPLATE_JA_JP,
  AUTH_TWO_FACTOR_OTP_TEMPLATE_ES_ES,
  AUTH_TWO_FACTOR_OTP_TEMPLATES,
  AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE,
  AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE_ZH_CN,
  AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE_JA_JP,
  AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE_ES_ES,
  AUTH_EMAIL_CHANGE_NOTICE_TEMPLATES,
  BUILTIN_AUTH_TEMPLATES,
} from './templates/auth-templates.js';
