// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { randomUUID } from 'node:crypto';
import type { Plugin, PluginContext, RequestAuthService, TenancyPostureSource } from '@objectstack/core';
import { admittingSessionAsk, CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR, publicOriginService, readOrganizationTextLocale, resolveLocalizationContext, wakeAfterOpenUnitsCommit } from '@objectstack/core';
import { TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR } from '@objectstack/platform-objects';
import { installEgressGuard, type EgressGuard, type EgressPolicy } from '@objectstack/core/egress';
import {
    OWNERSHIP_QUEUE_SERVICE,
    POSITION_COMPANY_HOLDERS_SERVICE,
    type IDataEngine,
    type IHttpServer,
    type IPositionCompanyHoldersService,
} from '@objectstack/spec/contracts';
import { PREFERENCE_OPTIONS_ROUTE, registerPreferenceOptionsRoutes } from './preference-options-routes.js';
import { IN_APP_MESSAGE_ROUTE, IN_APP_MESSAGE_TOPIC_DESCRIPTOR, registerInAppMessageRoutes } from './in-app-message-routes.js';
import { MY_PREFERENCES_ROUTE, registerMyPreferencesRoutes } from './my-preferences-routes.js';
import { NOTIFICATION_TEMPLATE_PREVIEW_ROUTE, registerNotificationTemplatePreviewRoutes } from './notification-template-preview-routes.js';
import { resolveMessagingCaller, webHeadersOf, type MessagingCallerSources } from './messaging-request-caller.js';
import { flowTopicNameSources, readFlowTopicNames } from './flow-topic-names.js';
import type { NotifyStep, PreferenceOptionsEngine } from './preference-options.js';
import type { NotificationTopicI18n } from './notification-topic-registry.js';
import type { QueueMemberSource } from './recipient-resolver.js';
import { MessagingService } from './messaging-service.js';
import type { MessagingChannel } from './channel.js';
import { createInboxChannel } from './inbox-channel.js';
import { SqlNotificationOutbox } from './sql-outbox.js';
import { SqlHttpOutbox } from './sql-http-outbox.js';
import { DEFAULT_MAX_IDLE_INTERVAL_MS, NotificationDispatcher, type DispatchCluster } from './dispatcher.js';
import { HttpDispatcher } from './http-dispatcher.js';
import { createEmailChannel } from './email-channel.js';
import { senderAvatarServices } from './sender-avatar.js';
import { createSmsChannel } from './sms-channel.js';
import { createPushChannel } from './push-channel.js';
import { mountSlackChannel } from './slack-channel.js';
import {
    SLACK_LINK_REMOVED_TOPIC_DESCRIPTOR,
    SlackLinkStore,
    bindSlackLinkRemovalTriggers,
    unbindSlackLinkRemovalTriggers,
    type SlackClientSurface,
    type SlackTriggerEngine,
} from './slack-links.js';
import { SLACK_ACCOUNT_ROUTE, SLACK_LINK_ROUTE, registerSlackLinkRoutes } from './slack-link-routes.js';
import { SLACK_SETUP_UI_BUNDLE } from './slack-setup-ui.js';
import {
    NotificationTemplateStore,
    TEMPLATE_BUILTINS,
    TEMPLATE_DECLARED_FALLBACK_LOCALE,
    type NotificationTemplateStoreWiring,
} from './template-renderer.js';
import {
    bindTemplateHolePlacement,
    unbindTemplateHolePlacement,
    type PlacementHookEngine,
} from './notification-template-placement.js';
import {
    bindTemplateLocale,
    readTemplateLocale,
    unbindTemplateLocale,
    type TemplateLocaleHookEngine,
} from './notification-template-locale.js';
import { NotificationTextRenderer, type NotificationTextI18n } from './notification-text.js';
import { installInboxOrganizationReadGate, type InboxOrganizationReadGateEngine } from './inbox-organization-read-gate.js';
import { installInboxReaderLocale, type InboxReaderLocaleEngine } from './inbox-reader-locale.js';
import { convertWildcardPreferenceUsers } from './preference-user-conversion.js';
import { convertLegacyNoneDigestsOnce } from './preference-digest-conversion.js';
import {
    bindPreferenceDigestUnset,
    unbindPreferenceDigestUnset,
    type PreferenceDigestHookEngine,
} from './preference-digest-unset.js';
import {
    InboxMessage,
    NotificationReceipt,
    NotificationDelivery,
    NotificationPreference,
    NotificationTemplate,
    HttpDelivery,
    UserDevice,
    ChannelAccount,
    ChannelUserLink,
} from './objects/index.js';
// The L2 event this service writes on every `emit()`. It is OWNED by
// platform-objects (it is in `PLATFORM_OBJECTS_BY_PACKAGE`), and — like
// service-job with `SysJob` and service-queue with `SysJobQueue` — the service
// that owns the BEHAVIOUR is the one that contributes it to the manifest.
// It was parked in AuditPlugin until ADR-0030 landed; that migration is done
// (#4154), and AuditPlugin is an OPTIONAL pair in the CLI, so leaving it there
// meant this service's single ingress depended on another plugin being
// installed to register the table it writes.
import { SysNotification } from '@objectstack/platform-objects/audit';

/**
 * [#22984] Whether the engine's `ObjectQLPlugin` resolved `skipSchemaSync` (the
 * option, else `OS_SKIP_SCHEMA_SYNC=1`). `ObjectQLPlugin.init()` publishes that
 * value on the engine instance as an undeclared property, so it is probed here:
 * an engine nothing published it on (a test double, a foreign engine) reads as
 * not set. ⛔ Never a second read of the environment: the option and the env
 * var must not disagree between the engine's boot and this service's.
 */
function bootSchemaSyncSkipped(engine: IDataEngine): boolean {
    return (engine as unknown as { skipSchemaSync?: unknown }).skipSchemaSync === true;
}

/**
 * Whether the engine's boot schema sync already covered `objectName`, so
 * asking the driver again would only repeat its reads. `ObjectQLPlugin.init()`
 * publishes the answer on the engine instance beside `skipSchemaSync`
 * (`schemaSyncCovers`; `@objectstack/objectql`'s `schema-sync-coverage.ts`
 * says when it is yes), and it is probed the same way: an engine nothing
 * published it on covers nothing.
 */
function bootSchemaSyncCovered(engine: IDataEngine, objectName: string): boolean {
    const { schemaSyncCovers } = engine as unknown as { schemaSyncCovers?: (name: string) => unknown };
    return typeof schemaSyncCovers === 'function' && schemaSyncCovers(objectName) === true;
}

/**
 * What an operator loses while `objectName`'s storage is missing, for
 * {@link provisionFailureLine}. The four pipeline objects are written as a SIDE
 * EFFECT of other actions — `emit()` writes the event, then the delivery outbox
 * row, the inbox row and its receipt — and the callers that emit (an approval
 * step, an @mention) catch a failed emit and complete anyway. So the loss there
 * is invisible from the action that caused it.
 */
function lostWithoutStorage(objectName: string): string {
    switch (objectName) {
        case 'sys_notification':
        case 'sys_notification_delivery':
        case 'sys_inbox_message':
        case 'sys_notification_receipt':
            return (
                'Notifications are written as a side effect of other actions, so an approval step or an @mention ' +
                'keeps completing while the notification rows it needs here cannot land.'
            );
        default:
            return 'Every write to it fails until it exists.';
    }
}

/**
 * The ONE line `provisionSystemTables` prints when an object's DDL throws — at
 * `error`, carrying both halves AGENTS.md "Degradation log levels" asks of a
 * durability degradation: ① the consequence, and that the deployment keeps
 * looking healthy; ② the fix. Both remedies are measured: this provisioning
 * runs on every boot that runs DDL, and `os migrate apply` creates all eight
 * of these tables (measured before `sys_user_device` joined them as the ninth).
 */
function provisionFailureLine(objectName: string): string {
    return (
        `[messaging] could not provision ${objectName} storage — its storage was NOT created. ` +
        `${lostWithoutStorage(objectName)} The boot still completes and the deployment keeps looking healthy. ` +
        "Fix: resolve the driver's refusal (in this record's meta), then restart, since this provisioning runs on " +
        'every boot, or run `os migrate apply`, which creates the missing storage (`os migrate plan` lists it as ' +
        `\`create_table:${objectName}\`). If the boot log also carries \`Schema sync FAILED for object ` +
        `'${objectName}'\`, that is the same refusal.`
    );
}

/**
 * [cloud#5490] The kernel service through which a host that owns the HTTP
 * socket for a kernel with no `http-server` of its own (a hosted environment
 * kernel) mounts this package's HTTP doors: `GET /api/v1/messaging/preference-options`,
 * the caller's own preferences, the in-app message door, the Slack link doors
 * and the notification template preview. The routes registered are the ones
 * {@link MessagingServicePlugin} mounts on its own kernel's HTTP server, bound
 * to the same kernel's services (auth, data engine, tenancy) and read per
 * request.
 */
export const MESSAGING_HTTP_DOORS_SERVICE = 'messaging-http-doors';

/** What {@link MESSAGING_HTTP_DOORS_SERVICE} carries. */
export interface MessagingHttpDoors {
    /** Register every messaging door on `http`, bound to the registering kernel. */
    mount(http: IHttpServer): void;
}

export interface MessagingServicePluginOptions {
    /**
     * Register the always-on `inbox` channel during init (default `true`).
     * Set `false` only for tests that want an empty registry.
     */
    registerInbox?: boolean;
    /**
     * Run the durable delivery outbox + dispatcher (ADR-0030 P1) when a data
     * engine is available (default `true`). When off (or no engine), `emit()`
     * fans out inline best-effort (P0 behavior).
     */
    reliableDelivery?: boolean;
    /** Outbox/dispatcher partition count (default 8). */
    partitionCount?: number;
    /** Dispatcher tick interval in ms while there is work (default 500). */
    dispatchIntervalMs?: number;
    /**
     * [#17610, #17623] Ceiling in ms for the idle backoff of BOTH dispatchers —
     * notification and outbound-HTTP — the way `dispatchIntervalMs` and
     * `partitionCount` already govern both (default 30000). Consecutive ticks
     * that claim nothing double the interval from `dispatchIntervalMs` up to
     * this; a tick that claims work snaps it back, and the write that makes work
     * wakes its dispatcher at once — `emit()` enqueueing deliveries,
     * `enqueueHttp()` enqueueing a callout, `redeliverHttp()` resetting one.
     * While idle it bounds how late a dispatcher notices a row enqueued by
     * another process; a deferred delivery coming due (retry, quiet hours,
     * digest window) and a crashed node's claim passing its timeout wake the
     * dispatcher at their due time instead (#29919). A value at or below
     * `dispatchIntervalMs` disables the backoff.
     */
    dispatchMaxIdleIntervalMs?: number;
    /**
     * [#29919] This kernel is the only process that writes its database's
     * delivery outboxes (a hosted tenant kernel: one kernel per tenant
     * database), so every row is enqueued here and wakes its dispatcher. Both
     * dispatchers then sleep straight from an idle tick to the next due row or
     * `dispatchMaxIdleIntervalMs`, instead of re-running the backoff's ramp
     * from `dispatchIntervalMs` after every boot and every burst (default
     * `false`). Leave it off when another process — a second node, a worker —
     * writes the same tables: the ramp is what notices its rows sooner.
     */
    dispatchSoleWriter?: boolean;
    /**
     * Topics that bypass the per-user preference matrix (ADR-0030 P2) — e.g.
     * security/system alerts users must not be able to mute. Exact match, or a
     * `prefix.` entry for a prefix match (default none).
     */
    mandatoryTopics?: readonly string[];
    /**
     * The outbound-request guard's policy for the HTTP outbox — every webhook
     * delivery and durable flow `http` callout connects through it. Omitted,
     * the open-core default applies: only public addresses, plus the targets
     * the operator lists in `OS_EGRESS_ALLOWED_TARGETS`; link-local and cloud
     * metadata addresses are never reachable. A multi-tenant host binds a
     * stricter policy here (it is asked per organization and source). A
     * malformed allowlist fails the boot.
     */
    egressPolicy?: EgressPolicy;
}

/**
 * MessagingServicePlugin — registers the `messaging` service (ADR-0012 /
 * ADR-0030).
 *
 * After bootstrap, `kernel.getService('messaging')` is a {@link MessagingService}
 * with the always-on `inbox` channel registered. The baseline `notify` flow
 * node dispatches through it; flows therefore stop being no-ops once this
 * plugin is installed. Other channels (email/webhook/push/IM) register
 * themselves on this same service.
 *
 * At `kernel:ready` (engine available) the plugin wires the reliable-delivery
 * path: a `SqlNotificationOutbox` over `sys_notification_delivery` plus a
 * `NotificationDispatcher` that drains it with retry/backoff/dead-letter.
 * `emit()` then enqueues durable deliveries instead of fanning out inline.
 *
 * @example
 * ```ts
 * const kernel = new ObjectKernel();
 * kernel.use(new AutomationServicePlugin()); // ships the `notify` node
 * kernel.use(new MessagingServicePlugin());  // backs it with delivery
 * await kernel.bootstrap();
 * ```
 */
/**
 * A resolve-on-use channel mount (#18050): ask the transport resolver on EVERY
 * lookup, build the channel object once, announce the bind once.
 *
 * The shape is the one `createLazyCounterStore` (plugin-auth) established for
 * the same hazard and AGENTS.md cites as the cure: nothing is resolved at
 * start, so plugin order decides nothing. Two properties are deliberate:
 *
 * - **The transport presence is re-read every call, never memoised.** That is
 *   the whole fix — memoising it would restore the one-shot verdict in a new
 *   place. A transport that appears later mounts the channel; one that goes
 *   away unmounts it again, which lands on the SAME refusal a composition
 *   without the transport has always produced.
 * - **The channel OBJECT is memoised**, so a mounted channel keeps its identity
 *   (and whatever it holds — template store handles, per-channel state) across
 *   lookups instead of being rebuilt per delivery row.
 */
function lazyChannelMount(opts: {
    resolveTransport: () => unknown;
    create: () => MessagingChannel;
    announce: string;
    logger: { info(msg: string): void };
}): () => MessagingChannel | undefined {
    let channel: MessagingChannel | undefined;
    return () => {
        if (!opts.resolveTransport()) return undefined;
        if (!channel) {
            channel = opts.create();
            opts.logger.info(opts.announce);
        }
        return channel;
    };
}

export class MessagingServicePlugin implements Plugin {
    name = 'com.objectstack.service.messaging';
    /**
     * Services init() registers on every path (ADR-0116, #4131) — lets the
     * kernel name this plugin when a consumer requires one before it inits.
     */
    providesServices = ['messaging', 'notification'];
    version = '1.0.0';
    type = 'standard' as const;
    dependencies = ['com.objectstack.engine.objectql'];

    private readonly options: Required<Omit<MessagingServicePluginOptions, 'egressPolicy'>>;
    private readonly egressPolicy?: EgressPolicy;
    /** The outbound-request guard the HTTP outbox sends through — installed at init, or the boot fails. */
    private egress?: EgressGuard;
    private dispatcher?: NotificationDispatcher;
    private httpDispatcher?: HttpDispatcher;
    /** The engine the template placement hooks are bound to — unbound on teardown. */
    private placementEngine?: PlacementHookEngine;
    /** The engine the template language hook is bound on (#47387) — unbound on teardown. */
    private templateLocaleEngine?: TemplateLocaleHookEngine;
    /** The engine the unset-digest hook is bound on (#35123; kept for databases that still carry the old column default). */
    private digestUnsetEngine?: PreferenceDigestHookEngine;
    /** The engine the Slack link removal triggers are bound to — unbound on teardown. */
    private slackTriggerEngine?: SlackTriggerEngine;

    constructor(options: MessagingServicePluginOptions = {}) {
        const { egressPolicy, ...rest } = options;
        this.egressPolicy = egressPolicy;
        this.options = {
            registerInbox: true,
            reliableDelivery: true,
            partitionCount: 8,
            dispatchIntervalMs: 500,
            dispatchMaxIdleIntervalMs: DEFAULT_MAX_IDLE_INTERVAL_MS,
            dispatchSoleWriter: false,
            mandatoryTopics: [],
            ...rest,
        };
    }

    async init(ctx: PluginContext): Promise<void> {
        // The outbound-request guard, installed before anything can send: a
        // malformed `OS_EGRESS_ALLOWED_TARGETS`, or a runtime in which the
        // guard cannot prove it judges every connection, fails the boot here,
        // and there is no unguarded fallback for the HTTP outbox to take.
        this.egress = await installEgressGuard({ policy: this.egressPolicy, logger: ctx.logger });

        // Shared lazy data-engine resolver — used to persist the L2
        // `sys_notification` event in `emit()`, by the inbox channel to
        // materialize rows, and (at kernel:ready) to back the outbox. Resolved
        // lazily so it works regardless of plugin init order.
        const getData = (): IDataEngine | undefined => {
            try {
                return ctx.getService<IDataEngine>('data') ?? ctx.getService<IDataEngine>('objectql');
            } catch {
                return undefined;
            }
        };

        // Lazy `email` service resolver — shared by the email channel (send +
        // sendTemplate) and the inbox channel's render-only template path
        // (#9225): one resolver in plugin-email, two channels. Probed at
        // delivery time (never captured at boot) so plugin init order and
        // live service replacement don't matter.
        const getEmail = () => {
            try {
                return ctx.getService<import('./email-channel.js').EmailSenderSurface>('email');
            } catch {
                return undefined;
            }
        };
        // #9205 / #13881 — the DEPLOYMENT DEFAULT locale: the second rung of
        // the per-recipient chain (`recipient-locale.ts`: the recipient's own
        // `sys_user.locale`, else this). [#47335] Setup → Company
        // Settings → Language & Region → Default language when somebody set it, else the app's declared
        // `i18n.defaultLocale`: `readOrganizationTextLocale`, the platform's
        // one reader of that ladder. The i18n service alone knows only the
        // app's declaration, so asking it first left the setting without
        // effect. Read at delivery time, never captured at boot, so a changed
        // setting answers the next delivery. No request exists at async
        // delivery time, so `Accept-Language` is not a rung.
        //
        // A settings read that FAILED must not cost the delivery: it is said,
        // and the app's declared default answers. Nothing named at all leaves
        // the locale unset, which lands the documented en-US default.
        const getDefaultTemplateLocale = async (organizationId?: string): Promise<string | undefined> => {
            try {
                return await readOrganizationTextLocale((name) => ctx.getService(name), organizationId);
            } catch (err) {
                ctx.logger.warn(
                    `[messaging] the default language setting could not be read (${(err as Error)?.message ?? String(err)}); ` +
                    "using the app's declared default for recipients with no language of their own",
                );
                return readOrganizationTextLocale(
                    (name) => (name === 'settings' ? undefined : ctx.getService(name)),
                    organizationId,
                );
            }
        };

        // The organization's default currency (`localization.currency`), the
        // code a template's `{{ amount | currency }}` hole with no argument
        // formats in. Read through `resolveLocalizationContext`, the reader a
        // request resolves `ExecutionContext.currency` with, so a mail and the
        // record's currency field show the same currency. Probed at delivery
        // time like the locale above. A read that found no default answers
        // `undefined`, and the render then refuses such a hole by name rather
        // than guess one. [#27257] A read that FAILED rejects instead: it
        // learned nothing, so the channel renders without a currency and, if
        // the render refuses for want of one, grades the delivery retryable.
        const getTenantCurrency = async (organizationId: string | undefined): Promise<string | undefined> => {
            let settings: unknown;
            try { settings = ctx.getService('settings'); } catch { settings = undefined; }
            const localization = await resolveLocalizationContext({ ql: getData(), settings, organizationId });
            if (localization.readFailed) {
                const of = organizationId ? ` of organization '${organizationId}'` : '';
                throw new Error(`the localization settings${of} could not be read`);
            }
            return localization.currency;
        };

        // [#24978] The `i18n` service whose catalog a keyed notification text
        // is rendered from — probed at delivery time, never captured at boot,
        // for the reasons `getDefaultTemplateLocale` above is.
        const getI18n = (): NotificationTextI18n | undefined => {
            try {
                return ctx.getService<NotificationTextI18n>('i18n');
            } catch {
                return undefined;
            }
        };
        // ONE renderer for both delivery paths: the service's inline fan-out
        // and (below) the dispatcher, so a recipient's keyed text is rendered
        // the same way whichever path delivers it.
        const textRenderer = new NotificationTextRenderer({
            getData,
            getI18n,
            getDefaultLocale: getDefaultTemplateLocale,
            logger: ctx.logger,
        });

        const service = new MessagingService({
            logger: ctx.logger,
            getData,
            // [ADR-0142] Resolved on every use, never captured: plugin-sharing
            // registers the service and may start after this plugin. Absent, a
            // `queue:` audience reaches nobody and the warning says why.
            getOwnershipQueues: () => {
                try {
                    return ctx.getService<QueueMemberSource>(OWNERSHIP_QUEUE_SERVICE);
                } catch {
                    return undefined;
                }
            },
            // Resolved on every use for the same reason, from the same plugin.
            getPositionCompanyHolders: () => {
                try {
                    return ctx.getService<IPositionCompanyHoldersService>(POSITION_COMPANY_HOLDERS_SERVICE);
                } catch {
                    return undefined;
                }
            },
            mandatoryTopics: this.options.mandatoryTopics,
            textRenderer,
        });

        if (this.options.registerInbox) {
            service.registerChannel(createInboxChannel({ getData, getEmail, getDefaultTemplateLocale, getTenantCurrency }));
        }

        ctx.registerService('messaging', service);
        // [ruling 7409753977 on #39412] The topics this package sends, core's
        // Change Owner notice and platform-objects' task assignee notice
        // (neither package can reach this one), described for the preference
        // options door (`notification-topic-registry.ts`).
        service.registerNotificationTopics([
            SLACK_LINK_REMOVED_TOPIC_DESCRIPTOR,
            IN_APP_MESSAGE_TOPIC_DESCRIPTOR,
            CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR,
            TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR,
        ]);

        // [#34730 step 2] The Slack link store: the organization's install
        // (`sys_channel_account`) and each person's link to their own Slack
        // user (`sys_channel_user_link`). Slack is reached through
        // connector-slack's `slack` client service, probed per call like
        // `email` above, so a composition without ConnectorSlackPlugin has no
        // Slack channel and its link doors answer 503.
        const getSlack = (): SlackClientSurface | undefined => {
            try {
                return ctx.getService<SlackClientSurface>('slack');
            } catch {
                return undefined;
            }
        };
        const slackLinks = new SlackLinkStore({
            getData,
            getSlack,
            notify: (input) => service.emit(input),
            logger: ctx.logger,
        });

        // ADR-0030: the messaging service also backs the `notification` core
        // service slot — it owns the in-app inbox + receipts, so it answers the
        // `/api/v1/notifications` REST surface (list / mark-read / mark-all-read)
        // via its inbox read API. Registering it here makes the dispatcher
        // resolve + advertise those routes (`hasNotification`). The legacy
        // INotificationService `send()` abstraction is unused; nothing consumes
        // the slot expecting it.
        ctx.registerService('notification', service);

        // Register the messaging objects so their rows can be written. The
        // preference and template objects are Studio-configurable, so
        // contribute them to the Setup app's Configuration slot (ADR-0029 D7)
        // — they appear in nav only when this plugin is installed. ADR-0030's
        // `sys_notification_subscription` is retired (ADR-0087 semantic entry
        // `sys-notification-subscription-retired`): no reader ever expanded a
        // subscription into recipients, so it is neither registered nor
        // offered in nav; an existing database keeps the table untouched.
        ctx.getService<{ register(m: unknown): void }>('manifest').register({
            id: 'com.objectstack.service.messaging',
            name: 'Messaging Service',
            version: '1.0.0',
            type: 'plugin',
            scope: 'system',
            objects: [
                SysNotification,
                InboxMessage,
                NotificationReceipt,
                NotificationDelivery,
                NotificationPreference,
                NotificationTemplate,
                HttpDelivery,
                // The push device registry (ADR-0012 §6): the
                // `notification` slot's device members write it.
                UserDevice,
                // The Slack install and the per-person links (#34730 step 2):
                // the Slack link doors write them through the link store.
                ChannelAccount,
                ChannelUserLink,
            ],
            // [#39058, epic #39050 row 8] Both entries sit in Notifications,
            // named directly: the retired `group_configuration` id reaches
            // Company Settings through `renamedFrom`, and the epic's table puts
            // them here, so the two are split around platform-objects' entries:
            // Notification Templates first (100), then Email Channel and SMS
            // Channel (200), Notification Preferences (300).
            // Both groups are ungated, so who sees them does not change.
            navigationContributions: [
                {
                    app: 'setup',
                    group: 'group_notifications',
                    priority: 100,
                    items: [
                        { id: 'nav_notification_templates', type: 'object', label: 'Notification Templates', objectName: 'sys_notification_template', icon: 'file-text', requiresObject: 'sys_notification_template' },
                    ],
                },
                {
                    app: 'setup',
                    group: 'group_notifications',
                    priority: 300,
                    items: [
                        { id: 'nav_notification_preferences', type: 'object', label: 'Notification Preferences', objectName: 'sys_notification_preference', icon: 'bell-ring', requiresObject: 'sys_notification_preference' },
                    ],
                },
            ],
        });

        // [#25082] A sys_notification_template save whose html / mjml body
        // places a hole the renderer cannot encode for where it lands is
        // refused (`400 VALIDATION_FAILED` at `body`), judged over the merged
        // record — engine hooks, bound here because the engine is a declared
        // dependency, so its absence now is a fact rather than an early read.
        // See notification-template-placement.ts.
        let engine: PlacementHookEngine | undefined;
        try {
            engine = ctx.getService<PlacementHookEngine>('objectql');
        } catch {
            engine = undefined;
        }
        if (bindTemplateHolePlacement(engine)) {
            this.placementEngine = engine;
        } else {
            ctx.logger.warn(
                '[messaging] no ObjectQL engine with a hook registry — a sys_notification_template save is NOT judged '
                + 'for where its body places a hole',
            );
        }
        // [#47387] A template saved without a language is stored in the
        // organization's. See notification-template-locale.ts.
        if (bindTemplateLocale(engine, (organizationId) => readTemplateLocale((name) => ctx.getService(name), organizationId))) {
            this.templateLocaleEngine = engine;
        } else {
            ctx.logger.warn(
                '[messaging] no ObjectQL engine with a hook registry: a sys_notification_template saved without a '
                + "language is refused as incomplete instead of taking the organization's",
            );
        }
        // [ruling 7073270426 on #35123] An insert that leaves
        // `sys_notification_preference.digest` unset stores it EMPTY ("not
        // set") even where the column still carries the old physical DEFAULT
        // 'none', which would read as the person's explicit "no digest".
        // ⛔ Still needed: an ordinary production boot only warns about that
        // stale default and leaves it in place. preference-digest-unset.ts
        // says when this can go.
        if (bindPreferenceDigestUnset(engine)) {
            this.digestUnsetEngine = engine;
        } else {
            ctx.logger.warn(
                '[messaging] no ObjectQL engine with a hook registry: on a database created by an earlier release, a '
                + "notification preference created without a digest stores 'none', which reads as the person's own "
                + "choice of no digest instead of following the organization's default",
            );
        }

        // [ruling 7024100939, rider 3] A person's Slack links go when they
        // leave the organization or are banned (their deletion cascades by
        // the object's own declaration). See slack-links.ts.
        if (bindSlackLinkRemovalTriggers(engine as SlackTriggerEngine | undefined, slackLinks, ctx.logger)) {
            this.slackTriggerEngine = engine as SlackTriggerEngine;
        } else {
            ctx.logger.warn(
                '[messaging] no ObjectQL engine with a hook registry — a person who leaves an organization or is banned '
                + 'keeps their Slack link there until an administrator removes it',
            );
        }

        // [ADR-0093 D8.1] A notice of an organization is served to a current
        // member of it, at the data door as at the inbox door. See
        // inbox-organization-read-gate.ts.
        if (this.options.registerInbox && !installInboxOrganizationReadGate(engine as InboxOrganizationReadGateEngine | undefined)) {
            ctx.logger.warn(
                '[messaging] no ObjectQL engine with a middleware registry: a read of inbox rows at the data door is not '
                + "narrowed to the organizations the reader is a member of; the inbox routes' reads are",
            );
        }

        // [#32240] A keyed inbox row reads in the READER's request language:
        // the same renderer delivery uses, re-rendering the row's stored keys
        // on a read that carries a locale. See inbox-reader-locale.ts.
        if (this.options.registerInbox && !installInboxReaderLocale(engine as InboxReaderLocaleEngine | undefined, textRenderer)) {
            ctx.logger.warn(
                '[messaging] no ObjectQL engine with a middleware registry — inbox rows are served in the language '
                + 'they were delivered in, not the reader\'s',
            );
        }

        // ADR-0029 D8 — contribute this service's object translations to the
        // i18n service on kernel:ready (the i18n plugin may register after
        // this one).
        if (typeof ctx.hook === 'function') {
            ctx.hook('kernel:ready', async () => {
                try {
                    const i18n = ctx.getService<any>('i18n');
                    if (i18n && typeof i18n.loadTranslations === 'function') {
                        const { MessagingTranslations } = await import('./translations/index.js');
                        for (const [locale, data] of Object.entries(MessagingTranslations)) {
                            i18n.loadTranslations(locale, data as Record<string, unknown>);
                        }
                    }
                } catch { /* i18n optional */ }
            });
        }

        // Provision the physical tables for this service's system objects
        // up-front, once the engine is ready. The inbox channel materializes
        // sys_inbox_message + sys_notification_receipt rows on first delivery,
        // so the tables are otherwise lazy-created on first WRITE — a freshly
        // provisioned env that READS the inbox / notifications before any
        // message has been delivered hits "no such table", logged as a
        // `Find operation failed` ERROR on every page load. Runs independently
        // of `reliableDelivery` (the inbox tables are needed either way) and is
        // idempotent. See {@link provisionSystemTables}.
        if (typeof ctx.hook === 'function') {
            ctx.hook('kernel:ready', async () => {
                const engine = getData();
                if (engine) await this.provisionSystemTables(engine, ctx);
            });
        }

        // [ADR-0118 D1] `sys_notification_preference.user_id` is a `sys_user`
        // reference whose EMPTY value is the admin-global default; a row stored
        // as the text column's `'*'` sentinel matches no recipient any more.
        // Rewrite those rows to the empty reference on every boot, after the
        // table provisioning above (hooks run in registration order), so no
        // admin default silently stops applying across the upgrade and the
        // resolver carries no `'*'` tolerance. Idempotent and never throws; see
        // {@link convertWildcardPreferenceUsers}.
        // [ruling 7073270426 on #35123] `digest` lost its `defaultValue:
        // 'none'`: a stored `none` is now a person's explicit choice, and the
        // legacy `none` nobody chose becomes empty — ONCE per deployment,
        // recorded in `sys_migration`, never on every boot (that would erase
        // the choices made since). See preference-digest-conversion.ts.
        //
        // [#46223] The two rewrite different columns, and neither needs the
        // other's answer, so the boot waits for both at once.
        if (typeof ctx.hook === 'function') {
            ctx.hook('kernel:ready', async () => {
                await Promise.all([
                    convertWildcardPreferenceUsers(getData(), ctx.logger),
                    convertLegacyNoneDigestsOnce(getData(), ctx.logger),
                ]);
            });
        }

        // Email channel (ADR-0030 P3) + SMS channel (#2780): mounted through a
        // LAZY PROVIDER, so the mount TRACKS the transport service instead of
        // recording a verdict about it (#18050).
        //
        // Both used to read the service registry once, inside this hook, and
        // register the channel only `if (getEmail())`. The comment on that
        // guard — "the dispatcher looks channels up dynamically, so registering
        // after it is fine" — was true of the dispatcher and contradicted by
        // the guard beneath it: the `if` ran EXACTLY ONCE, at `kernel:ready`,
        // and nothing revisited it. A transport registered a moment later (a
        // plugin ordered after this one registering from its own `kernel:ready`
        // handler, `kernel:bootstrapped`, `kernel:listening`, or any runtime
        // mount) never got its channel, and every `notify(channels:['email'])`
        // was refused as "not registered" for the life of the process — the
        // three-part "Startup registry reads" shape AGENTS.md names, cured here
        // by its first cure: resolve where it is USED, not where you start.
        //
        // ⛔ What this does NOT change: while the transport is absent the
        // provider answers nothing, so the channel is not mounted and fan-out
        // refuses it exactly as before — no delivery row, and no
        // `sys_notification.suppressed_channels` entry, because an absent mount
        // is a COMPOSITION fact and that column answers "why can this TENANT
        // not send" (#18041's boundary, pinned in unregistered-channel.test.ts).
        // Whether a MOUNTED channel can send is the separate question
        // `isAvailable` answers.
        if (typeof ctx.hook === 'function') {
            // [#28919] The store's ladder reads the stack's declared fallback
            // locale (`i18n.fallbackLocale`, else `defaultLocale`) before
            // `DEFAULT_LOCALE`, as the email template ladder does since
            // #28880. Probed at each resolve like `getDefaultTemplateLocale`:
            // both hops may be missing, and either leaves the rung out.
            const getDeclaredFallbackLocale = (): string | undefined => {
                try {
                    const i18n = ctx.getService<{ getFallbackLocale?: () => string | undefined }>('i18n');
                    return typeof i18n?.getFallbackLocale === 'function' ? i18n.getFallbackLocale() : undefined;
                } catch {
                    return undefined;
                }
            };
            const templateStoreWiring: NotificationTemplateStoreWiring = {
                getData,
                [TEMPLATE_DECLARED_FALLBACK_LOCALE]: getDeclaredFallbackLocale,
                // [#30509] The code-declared tier producers fill through
                // `messaging.registerBuiltinTemplates`, read beneath the rows.
                [TEMPLATE_BUILTINS]: service.builtinTemplates,
            };
            const templateStore = new NotificationTemplateStore(templateStoreWiring);
            ctx.hook('kernel:ready', async () => {
                service.registerChannelProvider('email', lazyChannelMount({
                    resolveTransport: getEmail,
                    create: () => createEmailChannel({
                        getEmail, getData, store: templateStore, getDefaultTemplateLocale, getTenantCurrency,
                        // [ruling 7473784420] The sender's picture: the storage it is read from and the outside-recipient setting.
                        ...senderAvatarServices(<T,>(name: string) => ctx.getService<T>(name)),
                    }),
                    announce: '[messaging] email channel registered (renders sys_notification_template; notify `template` refs resolve sys_email_template by (name, locale) — resolved per recipient: sys_user.locale, else the deployment default)',
                    logger: ctx.logger,
                }));
            });

            // SMS channel (#2780): same pattern as email — mounted while an
            // `sms` service (service-sms) is resolvable, unmounted while it is
            // not, decided per lookup rather than once.
            const getSms = () => {
                try {
                    return ctx.getService<import('./sms-channel.js').SmsSenderSurface>('sms');
                } catch {
                    return undefined;
                }
            };
            ctx.hook('kernel:ready', async () => {
                service.registerChannelProvider('sms', lazyChannelMount({
                    resolveTransport: getSms,
                    create: () => createSmsChannel({ getSms, getData, store: templateStore, getDefaultTemplateLocale }),
                    announce: '[messaging] sms channel registered (renders sys_notification_template — resolved per recipient: sys_user.locale, else the deployment default)',
                    logger: ctx.logger,
                }));
            });

            // Push channel (#29041): same pattern — mounted while a `push`
            // service (`@objectstack/service-push`) is resolvable. The devices
            // it addresses are this service's own registry (`sys_user_device`).
            const getPush = () => {
                try {
                    return ctx.getService<import('./push-channel.js').PushSenderSurface>('push');
                } catch {
                    return undefined;
                }
            };
            ctx.hook('kernel:ready', async () => {
                service.registerChannelProvider('push', lazyChannelMount({
                    resolveTransport: getPush,
                    create: () => createPushChannel({ getPush, devices: service, getData, getDefaultTemplateLocale }),
                    announce: '[messaging] push channel registered (delivers to the recipient\'s enabled sys_user_device rows through the push service)',
                    logger: ctx.logger,
                }));
            });

            // Slack channel (#34730 step 2): registered only on a composition
            // whose connector-slack `slack` client service resolves at
            // `kernel:ready` (ConnectorSlackPlugin registers it at init), then
            // mounted per lookup like the others. Without it the channel is
            // not known at all, so the `/automation` save doors and the
            // preference doors (`getKnownChannels`) answer as they do with no
            // Slack in the composition. It sends a DM to a recipient's
            // confirmed link with their organization's own install token
            // (sys_channel_account). [#34730 step 3] Setup's Slack entry
            // (`slack-setup-ui.ts`) is registered on the same condition, so a
            // composition without connector-slack lists no Slack page.
            // [#36301] The DM's link is a Console page, so it goes under the
            // Console's mount, read from the auth service's composer
            // (`getConsoleUrl`, which reads `AuthConfig.uiBasePath`) at send
            // time, the one source the approval e-mail reads; without an auth
            // service the link carries no mount.
            const getConsoleUrl = (path: string): string | undefined => {
                let auth: { getConsoleUrl?: (path: string) => string } | undefined;
                try {
                    auth = ctx.getService<{ getConsoleUrl?: (path: string) => string }>('auth');
                } catch {
                    return undefined;
                }
                return typeof auth?.getConsoleUrl === 'function' ? auth.getConsoleUrl(path) : undefined;
            };
            // [ADR-0043, URL clause as amended 2026-12-11] The origin that
            // link is made absolute under is the deployment's ONE public
            // origin (`publicOriginService`, `@objectstack/core`): what a host
            // or plugin registered there (plugin-approvals' `publicBaseUrl`
            // option is one registrant), else the environment's address. Read
            // per delivery, never here: a registrant's `init()` may run after
            // this one. So the DM and the approval e-mail name the same
            // address, whichever of the two the host configured.
            const getPublicOrigin = (): string | undefined => publicOriginService(ctx).resolve().origin;
            ctx.hook('kernel:ready', async () => {
                if (!getSlack()) return;
                service.registerChannelProvider('slack', lazyChannelMount({
                    resolveTransport: getSlack,
                    create: () => mountSlackChannel({ store: slackLinks, getConsoleUrl, getPublicOrigin }),
                    announce: '[messaging] slack channel registered (a DM to the recipient\'s confirmed sys_channel_user_link, with their organization\'s sys_channel_account token)',
                    logger: ctx.logger,
                }));
                try {
                    ctx.getService<{ register(m: unknown): void }>('manifest').register(SLACK_SETUP_UI_BUNDLE);
                } catch {
                    /* no manifest service: no console to carry the entry */
                }
            });
        }

        // [#30208 row 6, ruling E on #30527] The preference options door
        // (`preference-options-routes.ts`): the topics and channels a
        // preference or template can name, for the console's pick-or-type
        // inputs. [#32445] And the in-app message door
        // (`in-app-message-routes.ts`): an organization administrator's
        // message to members of their organization, the server half of the
        // Setup action "Send in-app message". Both mounted at `kernel:ready`,
        // when the HTTP server is registered; everything they read is read
        // per request.
        if (typeof ctx.hook === 'function') {
            ctx.hook('kernel:ready', async () => this.mountHttpDoors(ctx, service, getData, slackLinks));
        }
        // [cloud#5490] The same doors, for a host that owns the socket on this
        // kernel's behalf: a hosted environment kernel registers no
        // `http-server` (the host worker owns it), so the mount above finds
        // none and the doors would be served nowhere. The host mounts them,
        // bound to THIS kernel's services, through this service.
        const doors: MessagingHttpDoors = {
            mount: (http) => this.mountHttpDoorsOn(http, ctx, service, getData, slackLinks),
        };
        ctx.registerService(MESSAGING_HTTP_DOORS_SERVICE, doors);

        // Reliable delivery (P1): wire the outbox + dispatcher once the engine
        // is resolvable. Until then `emit()` runs inline best-effort.
        if (this.options.reliableDelivery && typeof ctx.hook === 'function') {
            ctx.hook('kernel:ready', async () => {
                const engine = getData();
                if (!engine) {
                    ctx.logger.warn('[messaging] no data engine at kernel:ready — reliable delivery disabled (inline fan-out)');
                    return;
                }
                const outbox = new SqlNotificationOutbox(engine, { partitionCount: this.options.partitionCount });
                // [#17610] Resolved at call time: the dispatcher is constructed
                // below, and after destroy() the hook is a no-op.
                // [#37705] At the commit of the unit the enqueue wrote in, so the tick can see the row.
                service.setOutbox(outbox, { onEnqueued: () => wakeAfterOpenUnitsCommit(engine, () => this.dispatcher?.wake()) });

                let cluster: DispatchCluster | undefined;
                try {
                    cluster = ctx.getService<DispatchCluster>('cluster');
                } catch {
                    cluster = undefined; // single-node fallback in the dispatcher
                }

                this.dispatcher = new NotificationDispatcher({
                    nodeId: `notify-${process.pid}-${randomUUID().slice(0, 8)}`,
                    outbox,
                    channels: service,
                    channelContext: { logger: ctx.logger },
                    cluster,
                    partitionCount: this.options.partitionCount,
                    intervalMs: this.options.dispatchIntervalMs,
                    maxIdleIntervalMs: this.options.dispatchMaxIdleIntervalMs,
                    soleWriter: this.options.dispatchSoleWriter,
                    logger: ctx.logger,
                    textRenderer,
                    recipients: service.resolver,
                });
                this.dispatcher.start();
                ctx.logger.info(
                    `[messaging] reliable delivery on (outbox + dispatcher, ${this.options.partitionCount} partitions${cluster ? ', clustered' : ', single-node'}, idle backoff up to ${Math.max(this.options.dispatchIntervalMs, this.options.dispatchMaxIdleIntervalMs)}ms)`,
                );

                // ADR-0018 M3: generic outbound-HTTP outbox + dispatcher. Backs
                // the Flow `http` node (and, going forward, webhook fan-out) with
                // the same retry / dead-letter substrate as notifications.
                const httpOutbox = new SqlHttpOutbox(engine, { partitionCount: this.options.partitionCount });
                // [#17623] The same seam as `setOutbox` above, resolved at call
                // time for the same reasons.
                service.setHttpOutbox(httpOutbox, { onEnqueued: () => wakeAfterOpenUnitsCommit(engine, () => this.httpDispatcher?.wake()) });
                this.httpDispatcher = new HttpDispatcher({
                    nodeId: `http-${process.pid}-${randomUUID().slice(0, 8)}`,
                    outbox: httpOutbox,
                    cluster,
                    partitionCount: this.options.partitionCount,
                    intervalMs: this.options.dispatchIntervalMs,
                    maxIdleIntervalMs: this.options.dispatchMaxIdleIntervalMs,
                    soleWriter: this.options.dispatchSoleWriter,
                    logger: ctx.logger,
                    egress: this.egress,
                });
                this.httpDispatcher.start();
                ctx.logger.info(
                    `[messaging] HTTP delivery on (sys_http_delivery outbox + dispatcher, ${this.options.partitionCount} partitions, idle backoff up to ${Math.max(this.options.dispatchIntervalMs, this.options.dispatchMaxIdleIntervalMs)}ms)`,
                );
            });
        }

        // Retention is owned by the platform LifecycleService (ADR-0057): the
        // pipeline objects (sys_notification / delivery / receipt / inbox)
        // declare one 90d `lifecycle` window and the Reaper enforces it — the
        // plugin-local NotificationRetention sweeper this used to wire is
        // retired (ADR-0057 §6: lifecycle is a platform primitive, owned once).
        // Override windows per environment/tenant via the `lifecycle`
        // settings namespace (`retention_overrides`).

        ctx.logger.info(
            `[messaging] service registered with channels: ${service.getRegisteredChannels().join(', ') || '(none)'}`,
        );
    }

    /**
     * Mount the package's HTTP doors on the kernel's HTTP server:
     * `GET /api/v1/messaging/preference-options`, the caller's own
     * preferences, `POST /api/v1/messaging/in-app-messages` and the Slack
     * link doors. A kernel with no HTTP server says so once and mounts none:
     * the preference fields stay plain text boxes, the Setup action "Send
     * in-app message" has nothing to call, nobody can connect Slack, and the
     * in-process service is unchanged.
     */
    private mountHttpDoors(
        ctx: PluginContext,
        service: MessagingService,
        getData: () => IDataEngine | undefined,
        slackLinks: SlackLinkStore,
    ): void {
        const optional = <T>(name: string): T | undefined => {
            try {
                return ctx.getService<T>(name) ?? undefined;
            } catch {
                return undefined;
            }
        };
        const http = optional<IHttpServer>('http-server');
        if (!http) {
            ctx.logger.warn(
                `[messaging] no HTTP server is registered on this kernel; unless the host mounts them through the ` +
                    `'${MESSAGING_HTTP_DOORS_SERVICE}' service, neither the preference options list (GET ${PREFERENCE_OPTIONS_ROUTE}), ` +
                    `the caller's own preferences (GET ${MY_PREFERENCES_ROUTE}), the in-app message door (POST ${IN_APP_MESSAGE_ROUTE}), ` +
                    `the Slack link doors (${SLACK_LINK_ROUTE}, ${SLACK_ACCOUNT_ROUTE}) nor the notification template preview ` +
                    `(POST ${NOTIFICATION_TEMPLATE_PREVIEW_ROUTE}) is mounted: the console draws notification ` +
                    'topic and channel as plain text boxes, the Account page Notification Settings has nothing to read, the Setup ' +
                    'action "Send in-app message" has nothing to call, nobody can install Slack or connect to it, and no ' +
                    'notification template can be previewed.',
            );
            return;
        }
        this.mountHttpDoorsOn(http, ctx, service, getData, slackLinks);
    }

    /**
     * Register the package's HTTP doors on `http`, every one of them reading
     * this kernel's services per request: the kernel's own HTTP server
     * ({@link mountHttpDoors}), or the route table of a host that owns the
     * socket for this kernel ({@link MESSAGING_HTTP_DOORS_SERVICE}).
     */
    private mountHttpDoorsOn(
        http: IHttpServer,
        ctx: PluginContext,
        service: MessagingService,
        getData: () => IDataEngine | undefined,
        slackLinks: SlackLinkStore,
    ): void {
        const optional = <T>(name: string): T | undefined => {
            try {
                return ctx.getService<T>(name) ?? undefined;
            } catch {
                return undefined;
            }
        };
        const kernel = ctx.getKernel?.() as
            | { getServiceAsync?: <T>(name: string) => Promise<T> }
            | undefined;
        const callerSources: MessagingCallerSources = {
            getEngine: () => optional<unknown>('objectql'),
            getAuth: () => optional<RequestAuthService>('auth'),
            tenancy: kernel && typeof kernel.getServiceAsync === 'function'
                ? () => kernel.getServiceAsync!<TenancyPostureSource>('tenancy')
                : undefined,
            // The door that resolves the caller's language (preference
            // options) reads the organization's localization through it.
            getSettings: () => optional<unknown>('settings'),
        };
        const optionSources = {
            knownChannels: () => service.getKnownChannels(),
            getData: () => getData() as unknown as PreferenceOptionsEngine | undefined,
            readFlows: async () => {
                const protocol = optional<{ getMetaItems?(q: { type: string }): Promise<unknown> }>('protocol');
                if (!protocol || typeof protocol.getMetaItems !== 'function') return undefined;
                const raw = await protocol.getMetaItems({ type: 'flow' });
                return Array.isArray(raw) ? raw : ((raw as { items?: unknown[] } | null)?.items ?? []);
            },
            registeredTopics: (locale: string | undefined) =>
                service.notificationTopics.render(optional<NotificationTopicI18n>('i18n'), locale),
            flowTopicNames: (steps: readonly NotifyStep[], locale: string | undefined) =>
                readFlowTopicNames(flowTopicNameSources(optional), steps, locale),
        };
        registerPreferenceOptionsRoutes(http, { ...callerSources, ...optionSources });
        ctx.logger.info(`[messaging] preference options list mounted at GET ${PREFERENCE_OPTIONS_ROUTE}`);
        // [rulings 6968686390 and 6969143776] The caller's own effective
        // preferences, decided by the same resolver `emit` filters with.
        registerMyPreferencesRoutes(http, {
            ...callerSources,
            ...optionSources,
            effectivePreferences: (userId, organizationId, topics, channels) =>
                service.effectivePreferencesFor(userId, organizationId, topics, channels),
        });
        ctx.logger.info(`[messaging] caller's own preferences mounted at GET ${MY_PREFERENCES_ROUTE}`);
        registerInAppMessageRoutes(http, {
            resolveCaller: (req) => resolveMessagingCaller(req, callerSources),
            getMessaging: () => service,
            getData,
        });
        ctx.logger.info(`[messaging] in-app message door mounted at POST ${IN_APP_MESSAGE_ROUTE}`);
        registerSlackLinkRoutes(http, {
            resolveCaller: (req, onAdmission) => resolveMessagingCaller(req, callerSources, 'withhold', onAdmission),
            sessionHolds: (req, userId) =>
                admittingSessionAsk({ authService: callerSources.getAuth(), headers: webHeadersOf(req), userId }),
            getStore: () => slackLinks,
        });
        ctx.logger.info(`[messaging] Slack link doors mounted at ${SLACK_LINK_ROUTE} and ${SLACK_ACCOUNT_ROUTE}`);
        // [ruling 7405856818 on #39412, item 2 = B] A saved notification
        // template rendered against the caller's sample values, the row read
        // as the caller; nothing is delivered.
        registerNotificationTemplatePreviewRoutes(http, {
            resolveCaller: (req) => resolveMessagingCaller(req, callerSources),
            getData,
        });
        ctx.logger.info(`[messaging] notification template preview mounted at POST ${NOTIFICATION_TEMPLATE_PREVIEW_ROUTE}`);
    }

    /**
     * Provision the physical tables for this service's system objects up-front.
     *
     * These objects are lazy-created on first WRITE (the SQL driver issues DDL
     * when the first row is inserted), so an env that READS them first — the
     * Console bell / inbox queries sys_inbox_message + sys_notification_receipt
     * before any notification has been delivered — hits "no such table", which
     * the engine logs as a `Find operation failed` ERROR on every page load.
     * Creating the tables at kernel:ready makes a new env consistent from the
     * start. Idempotent (the driver only creates a table when absent), so it is
     * safe on every boot; per-object failures are isolated.
     *
     * An object the engine's own boot sync covered in this boot
     * (`bootSchemaSyncCovered`) is not synced again: the repeat changes nothing
     * and, on a remote driver, costs three sequential round trips per object.
     * What is left is what that sync missed: an object registered or extended
     * after it, one a later datasource took over, and one whose DDL was
     * refused, which is tried once more and reported if it is refused again.
     *
     * [#22985] A failed provision is reported at `error`, once per object
     * ({@link provisionFailureLine}): the boot completes and the deployment
     * looks healthy while the table does not exist, and the pipeline tables
     * are written as a side effect of actions that complete without them. That
     * is the durability class AGENTS.md "Degradation log levels" sends to
     * `error`; `check:durability-log-level` holds it there.
     *
     * [#22984] It is boot-time DDL, so it honours `skipSchemaSync` /
     * `OS_SKIP_SCHEMA_SYNC=1` the way the engine's own boot sync does: a
     * deployment that declared its DDL managed out-of-band ("Use after running
     * migrations manually") gets no table created behind its back. The value is
     * the one `ObjectQLPlugin` resolved (`bootSchemaSyncSkipped`); when it
     * is set this returns before any DDL or existence probe (the flag protects a
     * cold-start budget) and says once, at `info`, what it did not provision and
     * why. Not `warn`: nothing is degraded, because the operator declared this.
     * `os migrate apply`, the documented path, was measured to create all eight
     * tables (before `sys_user_device` joined them as the ninth, and the two
     * Slack link objects as the tenth and eleventh). `syncObjectSchema` itself stays ungated, because it is also how a
     * runtime publish gives a new object its table.
     */
    private async provisionSystemTables(engine: IDataEngine, ctx: PluginContext): Promise<void> {
        const objects = [
            // The L2 event is provisioned with the rest of the pipeline it
            // heads. Its table was previously created lazily by the SQL driver
            // on the first `emit()` — which works only where the object is
            // REGISTERED, and until #4154 that registration came from the
            // optional AuditPlugin rather than from this service.
            SysNotification,
            InboxMessage,
            NotificationReceipt,
            NotificationDelivery,
            NotificationPreference,
            NotificationTemplate,
            HttpDelivery,
            UserDevice,
            ChannelAccount,
            ChannelUserLink,
        ];
        // [#22984] FIRST: see the docblock. One line, naming every skipped object.
        if (bootSchemaSyncSkipped(engine)) {
            ctx.logger.info(
                `[messaging] ${objects.map((obj) => (obj as { name: string }).name).join(', ')} NOT provisioned at boot — ` +
                    "the boot's schema sync is skipped (`skipSchemaSync` / OS_SKIP_SCHEMA_SYNC=1), declaring this " +
                    "deployment's DDL managed out-of-band, so this service issues none either. `os migrate apply` creates " +
                    'any that are missing (`os migrate plan` lists them as `create_table`).',
            );
            return;
        }
        // [#12482] `syncObjectSchema?` is declared on the IDataEngine contract
        // (optional — only engines owning drivers and DDL answer); the
        // pre-#12482 `as unknown as` structural recovery is gone. The runtime
        // probe stays: engines without on-demand DDL skip provisioning.
        const sync = engine.syncObjectSchema;
        if (typeof sync !== 'function') return;
        for (const obj of objects) {
            const name = (obj as { name: string }).name;
            try {
                if (!bootSchemaSyncCovered(engine, name)) await sync.call(engine, name);
            } catch (err) {
                // A DURABILITY degradation, so `error` (AGENTS.md "Degradation
                // log levels"): the boot completes and the deployment looks
                // healthy while this table does not exist. Once per object per
                // boot, never per write; the boot is deliberately NOT failed.
                // The driver's refusal goes in meta, not in the message: a
                // multi-line driver error would split the record, and only its
                // first fragment would carry the level.
                ctx.logger.error(provisionFailureLine(name), undefined, {
                    object: name,
                    error: (err as Error)?.message ?? String(err),
                });
            }
        }
    }

    /**
     * The kernel's teardown hook (`Plugin.destroy`, core `types.ts`) — the ONLY
     * teardown entry point `ObjectKernel.performShutdown()` and
     * `LiteKernel.destroy()` invoke.
     *
     * [#9371] IT USED TO BE `stop()`, WHICH NOTHING CALLED. The method below
     * carried the docblock "Stop the dispatcher loop … on shutdown" and was
     * correct in every respect except its NAME: `Plugin` declares `destroy?()`
     * and no `stop()`, so the kernel walked past this plugin at shutdown and
     * both `setInterval` dispatchers went on ticking after `await
     * kernel.shutdown()` resolved. `start()` `unref()`s the timers, so a
     * long-lived process still EXITS — which is exactly why this stayed
     * invisible in production and surfaced somewhere else entirely.
     *
     * WHERE IT SURFACED. Under vitest the worker process is very much alive
     * during teardown, so a tick fires after the test file is over, reads
     * `sys_notification_delivery` / `sys_http_delivery` through a driver the
     * suite already disconnected, and `SqlDriver`'s console fallback warns.
     * `console.*` inside a worker is an RPC to the main process
     * (`onUserConsoleLog`); one created after `rpcDone()` has taken its
     * snapshot is rejected by vitest's `$rejectPendingCalls` as
     * `EnvironmentTeardownError: [vitest-worker]: Closing rpc while
     * "onUserConsoleLog" was pending`. Nobody awaits that promise, so it lands
     * as an UNHANDLED REJECTION and fails the run — with every test passing.
     * That is #9371: `examples/app-showcase` green at 334/334 and 337/337, exit
     * 1, a merge-queue eviction each time. The window is the duration of
     * `rpcDone()`, which is why it only ever fired on a loaded queue runner and
     * never on the PR-side run of the identical diff.
     *
     * So this is a teardown-contract fix, not a test fix: a plugin that owns
     * timers must release them on the hook the kernel actually calls.
     */
    async destroy(): Promise<void> {
        unbindTemplateHolePlacement(this.placementEngine);
        this.placementEngine = undefined;
        unbindTemplateLocale(this.templateLocaleEngine);
        this.templateLocaleEngine = undefined;
        unbindPreferenceDigestUnset(this.digestUnsetEngine);
        this.digestUnsetEngine = undefined;
        unbindSlackLinkRemovalTriggers(this.slackTriggerEngine);
        this.slackTriggerEngine = undefined;
        await this.dispatcher?.stop();
        this.dispatcher = undefined;
        await this.httpDispatcher?.stop();
        this.httpDispatcher = undefined;
    }

    /**
     * Retained alias for {@link destroy}. Kept because it is public API of an
     * exported class and removing it would break any embedder that learned to
     * call it precisely BECAUSE the kernel never did. Callers should prefer
     * kernel shutdown; direct callers keep working.
     */
    async stop(): Promise<void> {
        await this.destroy();
    }
}
