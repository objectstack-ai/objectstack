// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/service-messaging
 *
 * Outbound notification dispatch (ADR-0012, M1 minimal slice). Ships the
 * `MessagingChannel` seam, the `MessagingService` registry + `emit()` fan-out,
 * and the always-on `inbox` channel. The baseline `notify` flow node
 * (service-automation) dispatches through `kernel.getService('messaging')`.
 *
 * Deferred to follow-up milestones: durable outbox / retry / cluster-lock /
 * dead-letter, the topic catalog + per-user preference matrix, renderers, and
 * the email / webhook / push / IM channels. The seam is shaped so those land
 * without breaking callers.
 */

// Plugin
export { MessagingServicePlugin, MESSAGING_HTTP_DOORS_SERVICE } from './messaging-service-plugin.js';
export type { MessagingServicePluginOptions, MessagingHttpDoors } from './messaging-service-plugin.js';

// Service + types
export { MessagingService, NOTIFICATION_EVENT_OBJECT } from './messaging-service.js';
export type {
    ChannelSuppression,
    DeliveryOutcome,
    EmitResult,
    EmitInput,
    Audience,
    AudienceSpec,
    MessagingServiceContext,
} from './messaging-service.js';

// Recipient resolution (ADR-0030 P1)
export {
    RecipientResolver,
    USER_OBJECT,
    MEMBER_OBJECT,
    TEAM_MEMBER_OBJECT,
    ORGANIZATION_MEMBERS_AUDIENCE,
} from './recipient-resolver.js';
export type {
    RecipientResolverOptions,
    RecipientResolverLogger,
    PositionsWithinCompany,
    QueueMemberSource,
    ResolveContext,
} from './recipient-resolver.js';

// Preference filter (ADR-0030 P2) + quiet-hours deferral (P3b)
export { PreferenceResolver, PREFERENCE_OBJECT, quietHoursDeferral } from './preference-resolver.js';
export type {
    PreferenceResolverOptions,
    PreferenceResolverLogger,
    PreferenceContext,
    PreferenceTarget,
    QuietHours,
    // The return types of `PreferenceResolver.effectiveFor` /
    // `MessagingService.effectivePreferencesFor` (#34728).
    EffectivePreferences,
    EffectiveTopic,
    EffectiveCell,
    EffectiveSource,
    EffectiveSetting,
} from './preference-resolver.js';

// Plugin-facing inbox writes scoped to the authenticated caller (ADR-0030 L5)
export { InboxCallerError, resolveInboxRecipient } from './inbox-caller.js';
export type { InboxCaller } from './inbox-caller.js';

// Channel seam
export { createInboxChannel, INBOX_OBJECT, RECEIPT_OBJECT } from './inbox-channel.js';
export type { InboxChannelOptions } from './inbox-channel.js';
export { createEmailChannel, USER_OBJECT as EMAIL_USER_OBJECT } from './email-channel.js';
export type { EmailChannelOptions, EmailSenderSurface } from './email-channel.js';
export { createSmsChannel } from './sms-channel.js';
// #13881 — the ONE per-recipient locale read point every channel resolves through.
export {
    RECIPIENT_LOCALE_FIELD,
    normalizeRecipientLocale,
    resolveRecipientLocale,
} from './recipient-locale.js';
export type { SmsChannelOptions, SmsSenderSurface } from './sms-channel.js';
export { createPushChannel } from './push-channel.js';
export type { PushChannelOptions, PushSenderSurface, PushDeviceSurface } from './push-channel.js';
// [#34730 step 2] Slack DM delivery: the channel, the per-person link store
// and its HTTP doors.
export { createSlackChannel, slackDmText, absoluteLink, deploymentOrigin } from './slack-channel.js';
export type { SlackChannelOptions } from './slack-channel.js';
export {
    SlackLinkStore,
    SlackLinkError,
    bindSlackLinkRemovalTriggers,
    unbindSlackLinkRemovalTriggers,
    CHANNEL_ACCOUNT_OBJECT,
    CHANNEL_USER_LINK_OBJECT,
    SLACK_CHANNEL_ID,
    SLACK_LINK_REMOVED_TOPIC,
} from './slack-links.js';
export type { SlackAccount, SlackLink, SlackClientSurface, SlackLinkStoreOptions, SlackTriggerEngine } from './slack-links.js';
export {
    registerSlackLinkRoutes,
    SLACK_LINK_ROUTE,
    SLACK_ACCOUNT_ROUTE,
    SLACK_LINKS_ROUTE,
    SLACK_ADMIN_CAPABILITY,
} from './slack-link-routes.js';
export type { SlackLinkRoutesDeps } from './slack-link-routes.js';
export { SLACK_SETUP_UI_BUNDLE, SLACK_SETUP_COMPONENT_REF } from './slack-setup-ui.js';

// [#24978] Keyed notification text — `EmitInput.keyedText`, rendered per
// recipient at delivery from the `i18n` service's catalog.
export {
    NotificationTextRenderer,
    assertNotificationTextKeys,
    NOTIFICATION_LIST_PARAM_MAX_ITEMS,
} from './notification-text.js';
export type {
    NotificationTextKeys,
    NotificationTextParam,
    NotificationObjectLabelParam,
    NotificationPermissionSetLabelParam,
    NotificationPositionLabelParam,
    NotificationFieldLabelParam,
    NotificationSentenceParam,
    NotificationScalarParam,
    NotificationListParam,
    NotificationListItem,
    NotificationTextI18n,
    NotificationTextItem,
    NotificationTextRendererOptions,
    RenderedNotificationText,
} from './notification-text.js';

// Templates + renderer (ADR-0030 P3)
//
// [#25190] `renderNotification` is not on this entry: it took a template body
// inline and rendered its html face with no save moment, so the hole-placement
// rule the template object's save hooks run could not see it (ruling
// 6335348115 on #25082, F2 B3). A notification template is a
// `sys_notification_template` row, judged when it is saved and rendered by the
// channels that deliver it. `interpolate` stays: it renders a plain-text face,
// which that rule judges at no door.
export {
    NotificationTemplateStore,
    interpolate,
    TEMPLATE_OBJECT,
    DEFAULT_LOCALE,
} from './template-renderer.js';
export type {
    BuiltinNotificationTemplate,
    NotificationTemplateRow,
    RenderedNotification,
    RenderInput,
    NotificationTemplateStoreOptions,
} from './template-renderer.js';
// The descriptor a sending feature hands `MessagingService.registerNotificationTopics`.
export type {
    NotificationTopicDescriptor,
    NotificationTopicText,
    NotificationTopicVariable,
} from './notification-topic-registry.js';
export type {
    MessagingChannel,
    MessagingChannelContext,
    Notification,
    Delivery,
    SendResult,
    ErrorClass,
    // [#17732] The optional per-tenant availability query and its closed
    // reason vocabulary — fan-out writes no delivery row for a channel that
    // answers unavailable.
    ChannelAvailability,
    ChannelAvailabilityQuery,
    ChannelUnavailableReason,
    // [#34730 step 2] The optional per-recipient reach query: a recipient a
    // channel cannot reach is skipped before any delivery row.
    RecipientReachQuery,
    // [#41627] The optional self-declared kind: `'chat'` lists the channel in
    // `MessagingService.getChatChannels()`.
    MessagingChannelKind,
} from './channel.js';
export { CHANNEL_UNAVAILABLE_REASONS } from './channel.js';

// Reliable delivery — outbox + dispatcher (ADR-0030 P1)
export type {
    INotificationOutbox,
    NotificationDeliveryRecord,
    // [commit d9cf78eaa] What claim()/claimDigest() hand out and ack() takes back — the
    // record carrying the claim credential the compare-and-set binds.
    ClaimedDeliveryRecord,
    DeliveryStatus,
    DeliveryPayload,
    EnqueueDeliveryInput,
    ClaimOptions,
    // [#17610] The dispatcher's once-per-tick visibility-timeout recovery.
    ReapOptions,
    // [#28383] The dispatcher's one-read "is anything due?" probe.
    DueWorkOptions,
    NextDueOptions,
    AckResult,
} from './outbox.js';
// [commit 1a47a5368] `ack()`'s status precondition refuses with this, so a caller that
// wants to distinguish "I lost the claim" from a transport fault can catch it.
export { NotificationAckError } from './outbox.js';
export { SqlNotificationOutbox, DELIVERY_OBJECT } from './sql-outbox.js';
export type { SqlNotificationOutboxOptions } from './sql-outbox.js';
export { MemoryNotificationOutbox } from './memory-outbox.js';
export { hashPartition, nextRetryDelayMs, classifyDeliveryAttempt } from './backoff.js';
export { NotificationDispatcher } from './dispatcher.js';
export type {
    NotificationDispatcherOptions,
    ChannelRegistry,
    DispatchCluster,
    DispatchLockHandle,
} from './dispatcher.js';
// NotificationRetention was retired (ADR-0057): the pipeline objects declare
// `lifecycle` windows and the platform LifecycleService is the one sweeper.

// Generic outbound-HTTP delivery outbox (ADR-0018 M3) — the raw-callout
// counterpart to the notification outbox, shared by the Flow `http` node and
// webhook fan-out.
export type {
    IHttpOutbox,
    HttpDelivery as HttpDeliveryRecord,
    HttpDeliveryStatus,
    EnqueueHttpInput,
    HttpClaimOptions,
    // [#17623] The dispatcher's once-per-tick visibility-timeout recovery.
    HttpReapOptions,
    // [#28383] The dispatcher's one-read "is anything due?" probe.
    HttpDueWorkOptions,
    HttpNextDueOptions,
    HttpAckResult,
    HttpAckSuccess,
    HttpAckFailure,
    // [#17634] The (claimedBy, claimedAt) pair `claim()` stamps and `ack()`
    // takes back — the credential its compare-and-set binds.
    HttpClaimCredential,
    UndeliverableHttpInput,
    RedeliverGuard,
    RedeliverOptions,
} from './http-outbox.js';
export {
    HttpRedeliverError,
    // [#17634] `ack()` refuses a claim it no longer holds with this.
    HttpAckError,
    assertHttpRedeliverable,
    assertRedeliverAllowed,
    assertEnqueueDeliverable,
} from './http-outbox.js';
export { SqlHttpOutbox, type SqlHttpOutboxOptions } from './sql-http-outbox.js';
export { MemoryHttpOutbox } from './memory-http-outbox.js';
export { HttpDispatcher } from './http-dispatcher.js';
export type { HttpDispatcherOptions, HttpDispatcherLogger } from './http-dispatcher.js';
export {
    sendOnce as sendHttpOnce,
    classifyAttempt as classifyHttpAttempt,
    nextHttpRetryDelayMs,
    newDeliveryId as newHttpDeliveryId,
    DEFAULT_HTTP_TIMEOUT_MS,
    // The signing pair (#7722) — exported so a receiver-side verifier (or a
    // test) recomputes the HMAC over exactly the bytes the sender signed. The
    // signer and the header are `@objectstack/core`'s own bindings
    // (`signHttpBody` / `HTTP_SIGNATURE_HEADER`), re-exported under the same
    // names: one scheme for the outbox and the flow `http` node's inline arm.
    deliveryBody as httpDeliveryBody,
    signBody as signHttpBody,
    SIGNATURE_HEADER as HTTP_SIGNATURE_HEADER,
    type FetchImpl,
    type HttpAttemptOutcome,
} from './http-sender.js';

// Objects (metadata definitions)
export {
    InboxMessage,
    NotificationReceipt,
    NotificationDelivery,
    NotificationPreference,
    NotificationTemplate,
    HttpDelivery,
    SYS_HTTP_DELIVERY,
    UserDevice,
    ChannelAccount,
    ChannelUserLink,
} from './objects/index.js';

// Push device registry (ADR-0012 §6) — `INotificationService`'s device members.
export { USER_DEVICE_OBJECT } from './device-registry.js';
