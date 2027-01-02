// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine, IPositionCompanyHoldersService, MarkReadOptions } from '@objectstack/spec/contracts';
import { memberOrganizationsOf, memberOrganizationsWhere } from '@objectstack/core';
import { runInSavepoint } from '@objectstack/objectql';
import { isUniqueViolationError } from '@objectstack/types';
import type {
    ChannelAvailability,
    ChannelUnavailableReason,
    MessagingChannel,
    MessagingChannelContext,
    Notification,
} from './channel.js';
import { RecipientResolver, isOrganizationAudience, type PositionsWithinCompany, type QueueMemberSource } from './recipient-resolver.js';
import { PreferenceResolver, type EffectivePreferences, type PreferenceTarget } from './preference-resolver.js';
import type { EnqueueDeliveryInput, INotificationOutbox } from './outbox.js';
import type { NewDeliveryOutbox } from './sql-outbox.js';
import type {
    EnqueueHttpInput,
    HttpDelivery,
    HttpDeliveryStatus,
    IHttpOutbox,
    RedeliverGuard,
    RedeliverOptions,
} from './http-outbox.js';
import { INBOX_OBJECT, RECEIPT_OBJECT } from './inbox-channel.js';
import { type InboxCaller, resolveInboxRecipient } from './inbox-caller.js';
import { FAN_OUT_SYSTEM_CONTEXT } from './fan-out-system-context.js';
import { INBOX_SYSTEM_CONTEXT } from './inbox-system-context.js';
import { assertActorReferenceResolves } from './actor-reference.js';
import { USER_OBJECT } from './recipient-locale.js';
import { DeviceRegistry } from './device-registry.js';
import { BuiltinNotificationTemplates, type BuiltinNotificationTemplate } from './template-renderer.js';
import { assertBuiltinTemplatePlacements } from './notification-template-placement.js';
import { NotificationTopicRegistry, type NotificationTopicDescriptor } from './notification-topic-registry.js';
import type {
    RegisterDeviceRequest,
    RegisterDeviceResponse,
    UnregisterDeviceResponse,
} from '@objectstack/spec/api';
import type { UserDevice } from '@objectstack/spec/system';
import { SystemObjectName } from '@objectstack/spec/system';
import {
    assertNotificationTextKeys,
    type NotificationTextKeys,
    type NotificationTextRenderer,
} from './notification-text.js';

/** The L2 event object every `emit()` writes one row to (ADR-0030). */
export const NOTIFICATION_EVENT_OBJECT = 'sys_notification';

/** Receipt states that count as "read" for the inbox unread badge (ADR-0030). */
const READ_RECEIPT_STATES = new Set(['read', 'clicked', 'dismissed']);

/** The organization column an inbox row and a receipt are stamped with. */
const ORGANIZATION_COLUMN = 'organization_id';

/** A row's organization id, or `undefined` for an organization-less row. */
function organizationOf(row: Record<string, unknown> | null | undefined): string | undefined {
    const org = row?.[ORGANIZATION_COLUMN];
    return org != null && String(org) !== '' ? String(org) : undefined;
}

/**
 * [#32512] Which organizations named by a user's inbox rows no longer exist.
 *
 * An organization delete keeps every engine-owned row (`ObjectQL.outlivesOrganization`,
 * seat decisions 6305179819 and 6307135388), and `sys_inbox_message` is one, so
 * a deleted organization's messages stay stored until their 90-day TTL. They
 * are kept, never shown: the inbox list and its `unreadCount` ask this which
 * of the organizations they are about to serve still has its
 * `sys_organization` row, and serve no row of one that does not. Retention is
 * untouched, and nothing is deleted.
 *
 * Mark-read is deliberately NOT narrowed: it writes only the caller's own
 * receipt and shows nothing, and a client that lists the inbox through another
 * door (the Console bell reads `sys_inbox_message` through the data API) must
 * still be able to clear a row it shows.
 *
 * One memo per reader call: each organization is asked about at most once, in
 * one `id $in` read projecting `id` alone, and only when a row the call read
 * names it. An organization-less row (`organization_id` NULL: a platform
 * notification, a single-organization install's) is never in question.
 *
 * A failed read is not evidence that an organization is gone: the call then
 * serves what it read, exactly as before this existed, and says so once per
 * service (a composition that registers no `sys_organization` holds no
 * organization that could have been deleted).
 */
class DeletedOrganizations {
    private readonly deleted = new Map<string, boolean>();

    constructor(
        private readonly data: IDataEngine,
        private readonly onReadFault: (err: unknown) => void,
    ) {}

    /** Of the organizations `rows` name, the ones with no `sys_organization` row. */
    async among(rows: ReadonlyArray<Record<string, unknown> | null | undefined>): Promise<ReadonlySet<string>> {
        const named = new Set<string>();
        for (const row of rows) {
            const org = organizationOf(row);
            if (org !== undefined) named.add(org);
        }
        const unknown = [...named].filter((org) => !this.deleted.has(org));
        if (unknown.length > 0) {
            try {
                // A yes/no about organization rows, by id — see INBOX_SYSTEM_CONTEXT.
                const live = (await this.data.find(SystemObjectName.ORGANIZATION, {
                    where: { id: { $in: unknown } },
                    fields: ['id'],
                }, { context: INBOX_SYSTEM_CONTEXT })) as Array<Record<string, unknown>>;
                const found = new Set(live.map((r) => String(r?.id)));
                for (const org of unknown) this.deleted.set(org, !found.has(org));
            } catch (err) {
                this.onReadFault(err);
                for (const org of unknown) this.deleted.set(org, false);
            }
        }
        return new Set([...named].filter((org) => this.deleted.get(org) === true));
    }

    /** Does `row` name an organization this memo has found deleted? */
    names(row: Record<string, unknown> | null | undefined): boolean {
        const org = organizationOf(row);
        return org !== undefined && this.deleted.get(org) === true;
    }
}

/**
 * `where` narrowed to leave out rows of the `excluded` organizations. An
 * organization-less row stays in: the platform's `$nin` is NULL-safe (a value
 * that is not there is "not among this list", #5298, on SQL and in memory
 * alike). No exclusion ⇒ the very same `where`, so a reader that finds no
 * deleted organization asks the engine exactly what it asked before.
 */
function excludingOrganizations(
    where: Record<string, unknown>,
    excluded: ReadonlySet<string>,
): Record<string, unknown> {
    if (excluded.size === 0) return where;
    return { ...where, [ORGANIZATION_COLUMN]: { $nin: [...excluded] } };
}

/**
 * One row of the inbox list REST response — the `Notification` shape in the API
 * spec (`NotificationSchema`). `id` is the notification's event id
 * (`notification_id`), which keys its read-state receipt, falling back to the
 * inbox row id for synthetic/legacy rows that carry no event id.
 */
export interface InboxNotificationView {
    id: string;
    type: string;
    title: string;
    body: string;
    read: boolean;
    actionUrl?: string;
    createdAt: string;
}

/**
 * Audience selector for {@link EmitInput}. The `RecipientResolver` expands
 * each one to user ids: an explicit user id (or `user:ID`), an email address
 * (to the user who holds it), `role:NAME` and `org:members` (the emitting
 * organization's members — those with that role, and all of them; both read
 * {@link EmitInput.organizationId}, and `role:` alone falls back to the
 * organization stored on the notification's event row when it is absent), `position:NAME`
 * (the people who hold that position there now, as `role:` reads the organization), `team:ID`, `owner_of:OBJECT:ID` /
 * `{ ownerOf }` (the record's owner), `queue:NAME` (the members of that
 * ownership queue) and `queue_of:OBJECT:ID` (those of the queue the record
 * sits in).
 */
export type AudienceSpec =
    | string // user id | email | 'role:x' | 'org:members' | 'team:x' | 'position:x' | 'owner_of:obj:id' | 'queue:x' | 'queue_of:obj:id'
    | { ownerOf: { object: string; id: string } };

export type Audience = AudienceSpec | readonly AudienceSpec[];

/**
 * The single notification ingress (ADR-0030 §3). Every producer — the flow
 * `notify` node, collaboration `@mention`, record assignment, system alerts —
 * calls `emit()` with this shape. No producer writes a per-user inbox row
 * directly; the in-app inbox is a *materialization of delivery*.
 */
export interface EmitInput {
    /** Topic id, e.g. `task.assigned`, `collab.mention`. */
    readonly topic: string;
    /** Who should receive it. See {@link Audience}. */
    readonly audience: Audience;
    /** Template inputs carried to channels (title/body/url/actor/source/…). */
    readonly payload?: Record<string, unknown>;
    /**
     * [#24978] The text as CATALOG KEYS, rendered per recipient at delivery in
     * that recipient's language (`sys_user.locale`, else the deployment
     * default — #13881), through the `i18n` service's catalog. See
     * `notification-text.ts` for the contract.
     *
     * Beside the literal text, never in place of it: `payload.title` /
     * `payload.body` stay what a recipient reads whenever a key cannot be
     * rendered (no `i18n` service, no entry for the key, a member left
     * unkeyed). Absent, the notification is delivered exactly as before this
     * member existed, on every channel. A malformed value is refused by
     * `emit()` before anything is written.
     *
     * It is not a payload member: the delivery snapshot carries it under its
     * own reserved name, so a producer's free-form payload (a flow's `notify`
     * node) cannot reach it.
     */
    readonly keyedText?: NotificationTextKeys;
    /** Severity hint for rendering / filtering. */
    readonly severity?: 'info' | 'warning' | 'critical';
    /** Idempotency key within a topic window; a repeat `emit` is a no-op. */
    readonly dedupKey?: string;
    /** The record that triggered the event. */
    readonly source?: { object: string; id: string };
    /** User who caused the event (mentioner, assigner). */
    readonly actorId?: string;
    /**
     * Tenant stamp for sudo/background paths so RLS matches recipients. Also
     * the emitting organization the audience resolves in: `role:` scopes to
     * it (absent, to the organization stored on the event row, else nobody),
     * as `position:`, `queue:` and `queue_of:` do, and `org:members` names its members — nobody when this is absent. The
     * recipients' preferences are read in the same organization `role:`
     * resolves in.
     */
    readonly organizationId?: string;
    /**
     * The package whose metadata wrote the audience (a packaged flow's): a
     * `queue:NAME` in it is read from that package (ADR-0150 D3), its own
     * declared queue, else the one holder in its declared dependencies.
     * Absent, the name is read environment-wide, where one that two packages
     * declare names nobody.
     */
    readonly callerPackageId?: string;
    /**
     * Keep every `position:NAME` in the audience to the holders whose post
     * covers the company of the record the notification is about: `company` is
     * the one that record is marked with, `null` when it is marked with none.
     * Absent, every holder. See `ResolveContext.positionsWithinCompany`.
     */
    readonly positionsWithinCompany?: PositionsWithinCompany;
    /** Channels to fan out to. Defaults to `['inbox']` (always on). */
    readonly channels?: string[];
}

/** Per-delivery outcome record returned from {@link MessagingService.emit}. */
export interface DeliveryOutcome {
    readonly channel: string;
    readonly recipient: string;
    readonly ok: boolean;
    readonly externalId?: string;
    readonly error?: string;
}

/** Aggregate result of fanning one notification out to its channels. */
export interface EmitResult {
    /** Id of the L2 `sys_notification` event written (or matched, on dedup). */
    readonly notificationId: string;
    /** True when `dedupKey` matched an existing event and fan-out was skipped. */
    readonly deduped: boolean;
    readonly deliveries: DeliveryOutcome[];
    /**
     * Deliveries a channel ACCEPTED — a terminal, observed outcome.
     *
     * Only the inline (P0) fan-out can produce a non-zero count here, because
     * only it has a channel's answer by the time `emit()` returns. The
     * outbox-backed (P1) path reports its accepted rows as {@link enqueued}
     * instead: it has handed the work to the dispatcher and genuinely does not
     * yet know whether it will land.
     *
     * This field used to carry the enqueued count too (#7747), which read as
     * "1 delivered" to every caller while the row was still pending — and
     * stayed 1 after the dispatcher dead-lettered it. A caller that reports
     * `delivered` to an operator was therefore contradicting
     * `sys_notification_delivery`; keeping the two counts apart is what makes
     * "delivered" mean delivered.
     */
    readonly delivered: number;
    /**
     * Deliveries durably accepted into the outbox but NOT yet attempted — the
     * P1 path's success count. Their real outcome (`success` / `failed` /
     * `dead` / `suppressed`) lands on the `sys_notification_delivery` row
     * afterwards, which is the record that owns that truth.
     *
     * Non-zero means "this much is in flight, ask the delivery record how it
     * went" — never "this much arrived".
     */
    readonly enqueued: number;
    readonly failed: number;
    /**
     * Channels this emit deliberately did NOT fan out to, because the channel
     * answered `{ available: false }` for the tenant (ruling on #17732).
     *
     * Empty on every path where nothing was suppressed — including an emit
     * whose channels do not implement the availability member at all, which is
     * the common case and stays byte-identical to the pre-#17732 behaviour.
     *
     * It is here because the alternative is a result that LIES: a two-channel
     * emit that enqueued one row would otherwise report `enqueued: 1` with
     * nothing saying the second channel was dropped, which is indistinguishable
     * from a fan-out bug. The durable record of the same fact is
     * `sys_notification.suppressed_channels`.
     */
    readonly suppressed: readonly ChannelSuppression[];
}

/** One channel a fan-out skipped, with the channel's own reason. */
export interface ChannelSuppression {
    /** The channel id that was not fanned out to (e.g. `email`). */
    readonly channel: string;
    /** Why — the closed vocabulary in `CHANNEL_UNAVAILABLE_REASONS`. */
    readonly reason: ChannelUnavailableReason;
}

/** Context the service needs: a logger, plus data access for the L2 event. */
export interface MessagingServiceContext extends MessagingChannelContext {
    /**
     * Resolve the runtime data engine used to persist the L2 event. Returns
     * `undefined` on a minimal/test stack with no data layer — `emit()` then
     * uses a synthetic id and warns rather than throwing, matching the
     * platform's CRUD-node degradation.
     */
    getData?(): IDataEngine | undefined;
    /** Clock injection for deterministic tests. Defaults to `new Date()`. */
    now?(): string;
    /** Override the recipient resolver (tests). Defaults to a data-backed one. */
    recipientResolver?: RecipientResolver;
    /** The `ownership-queue` service the default recipient resolver expands `queue:` / `queue_of:` through, asked per use. */
    getOwnershipQueues?(): QueueMemberSource | undefined;
    /** The `position-company-holders` service the default recipient resolver keeps a position within a company through, asked per use. */
    getPositionCompanyHolders?(): IPositionCompanyHoldersService | undefined;
    /** Override the preference resolver (tests). Defaults to a data-backed one. */
    preferenceResolver?: PreferenceResolver;
    /**
     * Topics that bypass the per-user preference matrix (ADR-0030 P2) — e.g.
     * security/system alerts users must not be able to mute. Exact match, or a
     * `prefix.` entry for prefix match.
     */
    mandatoryTopics?: readonly string[];
    /**
     * Durable delivery outbox (ADR-0030 P1). When present, `emit()` enqueues a
     * `pending` delivery row per `(recipient × channel)` and the
     * `NotificationDispatcher` performs the send + retries. When absent, `emit()`
     * fans out inline (best-effort, no retry) — the P0 behavior.
     */
    outbox?: INotificationOutbox;
    /**
     * [#24978] Renders {@link EmitInput.keyedText} per recipient on the inline
     * fan-out. The plugin hands the dispatcher the same instance, so both paths
     * answer one recipient one way. Absent, keyed text is delivered as its
     * literal (said once).
     */
    textRenderer?: NotificationTextRenderer;
}

/**
 * MessagingService — the notification dispatcher (ADR-0012 / ADR-0030).
 *
 * Holds the `MessagingChannel` registry and implements the single ingress
 * `emit(EmitInput)`:
 *   1. write the L2 `sys_notification` event (idempotent on `dedupKey`);
 *   2. resolve the audience to recipient ids (inline in P0; `RecipientResolver`
 *      owns role/team/queue/owner_of expansion in P1);
 *   3. fan `(channel × recipient)` deliveries and call each channel's `send()`,
 *      which materializes the artifact (inbox row + receipt, email, …).
 *
 * Deliberately *not* in this phase (ADR-0030 P1+): the durable outbox, retry
 * schedule, cluster-lock, dead-letter, the per-user preference matrix,
 * renderers/templates, and digest middleware. `emit()` is best-effort fan-out;
 * failures are reported in the result. The seams are shaped so those land
 * without breaking callers.
 */
/**
 * A channel mount that is answered AT LOOKUP TIME rather than at registration
 * time (#18050) — `undefined` means "not mounted right now", asked again on
 * the next lookup.
 *
 * Deliberately NOT exported: it is the shape
 * {@link MessagingService.registerChannelProvider} takes, and a caller writes
 * the arrow function inline.
 */
type ChannelProvider = () => MessagingChannel | undefined;

export class MessagingService {
    private readonly channels = new Map<string, MessagingChannel>();
    /** [#18050] Channels resolved on every lookup — see {@link MessagingService.registerChannelProvider}. */
    private readonly channelProviders = new Map<string, ChannelProvider>();
    /** [#18050] Provider ids whose throw has already been announced — the log is said once, the PROBE is not. */
    private readonly providerThrewAnnounced = new Set<string>();
    /** [#32512] Whether a failed organization-existence read has been said — once per service, see {@link DeletedOrganizations}. */
    private organizationReadFaultAnnounced = false;
    private readonly now: () => string;
    /** Who an emit reaches, and whether a queued delivery still may be sent (the dispatcher's question). */
    readonly resolver: RecipientResolver;
    private readonly preferences: PreferenceResolver;
    private outbox?: INotificationOutbox;
    /** [#17610] Fired after an `emit()` enqueues deliveries — see {@link setOutbox}. */
    private onDeliveriesEnqueued?: () => void;
    private httpOutbox?: IHttpOutbox;
    /** [#17623] Fired after a write leaves an HTTP delivery `pending` — see {@link setHttpOutbox}. */
    private onHttpDeliveryEnqueued?: () => void;
    /** [#8069] Producer vetoes over redelivery, keyed by `HttpDelivery.source`. */
    private readonly redeliverGuards = new Map<string, RedeliverGuard>();
    /** [#24978] Whether keyed text met a composition with no renderer — said once. */
    private keyedTextWithoutRendererAnnounced = false;
    /** The push device registry behind the four device members. */
    private readonly devices: DeviceRegistry;
    /**
     * [#30509] The code-declared template tier — see
     * {@link MessagingService.registerBuiltinTemplates}. The composition hands
     * it to the channels' template store, which reads it beneath the
     * organization's own `sys_notification_template` rows.
     */
    readonly builtinTemplates = new BuiltinNotificationTemplates();
    /**
     * The topics the platform's sending features registered — see
     * {@link MessagingService.registerNotificationTopics}. The preference
     * options door reads it on every request.
     */
    readonly notificationTopics = new NotificationTopicRegistry();

    constructor(private readonly ctx: MessagingServiceContext) {
        this.now = ctx.now ?? (() => new Date().toISOString());
        this.resolver =
            ctx.recipientResolver ??
            new RecipientResolver({
                getData: () => ctx.getData?.(),
                getOwnershipQueues: () => ctx.getOwnershipQueues?.(),
                getPositionCompanyHolders: () => ctx.getPositionCompanyHolders?.(),
                logger: ctx.logger,
            });
        this.preferences =
            ctx.preferenceResolver ??
            new PreferenceResolver({
                getData: () => ctx.getData?.(),
                logger: ctx.logger,
                mandatoryTopics: ctx.mandatoryTopics,
            });
        this.outbox = ctx.outbox;
        this.devices = new DeviceRegistry({ getData: () => ctx.getData?.(), now: this.now });
    }

    /**
     * [#30509] Declare notification templates in code: `(topic, channel,
     * locale)` templates the channels render beneath the recipient
     * organization's own `sys_notification_template` row at each locale rung,
     * and above the generic title/body fallback. Nothing is written to the
     * database (ADR-0131 §1.4: a row exists only when an organization authored
     * it), so an organization that authors a row overrides the declaration
     * without anything to migrate.
     *
     * A malformed template, or a `(topic, channel, locale)` already declared,
     * is refused with a `TypeError` and nothing from the call is kept.
     *
     * Holes are the renderer's (`renderNotification`): `{{ title }}` and
     * `{{ body }}` are the notification's text as the recipient reads it
     * (keyed text rendered in their language, #24978), and a payload member is
     * `{{ name }}` or `{{ payload.name }}`.
     */
    registerBuiltinTemplates(templates: readonly BuiltinNotificationTemplate[]): void {
        // The save-time placement judge, applied to code-declared rows too.
        assertBuiltinTemplatePlacements(templates);
        this.builtinTemplates.register(templates);
    }

    /**
     * Register the notification topics a feature sends: each topic's id, the
     * label an administrator picks it by, one sentence on when it fires, and
     * the payload members a template for it may use
     * (`notification-topic-registry.ts`). Every text is a catalog key with its
     * English fallback, rendered in the reader's language by the preference
     * options door. Nothing is stored.
     *
     * A sender calls it at boot, beside {@link registerBuiltinTemplates}, and
     * feature-detects it the same way. A malformed descriptor, or a topic
     * already registered, is refused with a `TypeError` and nothing from the
     * call is kept.
     */
    registerNotificationTopics(descriptors: readonly NotificationTopicDescriptor[]): void {
        this.notificationTopics.register(descriptors);
    }

    /* ------------------------------------------------------------------ */
    /*  Push devices — `INotificationService`'s device members (ADR-0012  */
    /*  §6), over `sys_user_device`. See `./device-registry.ts`.          */
    /* ------------------------------------------------------------------ */

    /**
     * Register or refresh a push device for this user (the REST door's
     * method: `POST /api/v1/notifications/devices`, whose `userId` is the
     * session's). Semantics: `INotificationService.registerDevice`.
     */
    registerDevice(userId: string, request: RegisterDeviceRequest): Promise<RegisterDeviceResponse> {
        return this.devices.register(userId, request);
    }

    /**
     * Unregister one of this user's devices; a device id this user does not
     * hold throws `NOT_FOUND` (404). Semantics:
     * `INotificationService.unregisterDevice`.
     */
    unregisterDevice(userId: string, deviceId: string): Promise<UnregisterDeviceResponse> {
        return this.devices.unregister(userId, deviceId);
    }

    /** This user's devices, newest first. Semantics: `INotificationService.listDevices`. */
    listDevices(userId: string): Promise<UserDevice[]> {
        return this.devices.list(userId);
    }

    /**
     * Retire a token the vendor reported dead: the row is kept, disabled, with
     * the time. Called by the push channel. Semantics:
     * `INotificationService.invalidateDeviceToken`.
     */
    invalidateDeviceToken(token: string): Promise<void> {
        return this.devices.invalidate(token);
    }

    /**
     * Attach the durable delivery outbox after construction. The plugin wires
     * this once the data engine is resolvable (kernel:ready), switching `emit()`
     * from inline fan-out to the reliable enqueue → dispatcher path.
     *
     * [#17610] `onEnqueued` fires once per `emit()` that enqueued at least one
     * delivery. The plugin points it at `NotificationDispatcher.wake()`: the
     * dispatcher backs its tick interval off while the outbox is idle, and rows
     * this process just wrote should go out on the next tick, not the next
     * backed-off one. It belongs to the outbox it was attached with — attaching
     * another outbox replaces (or clears) it.
     */
    setOutbox(outbox: INotificationOutbox, options: { onEnqueued?: () => void } = {}): void {
        this.outbox = outbox;
        this.onDeliveriesEnqueued = options.onEnqueued;
    }

    /**
     * Whether the deployment lists `topic` in its `mandatoryTopics`, by the
     * match `emit` filters with (exact, or an entry that ends in `.` as a
     * prefix). Asked by the runtime's `ctx.notification.send`, which refuses
     * such a topic.
     */
    isMandatoryTopic(topic: string): boolean {
        return this.preferences.isMandatory(topic);
    }

    /**
     * Attach the generic outbound-HTTP delivery outbox (ADR-0018 M3). Wired by
     * the plugin at `kernel:ready` once the data engine is resolvable. Once set,
     * {@link enqueueHttp} persists durable rows the {@link HttpDispatcher}
     * drains with retry / dead-letter; the Flow `http` node enqueues through it.
     *
     * [#17623] `onEnqueued` fires after every write through this service that
     * leaves a row `pending` for the dispatcher: an {@link enqueueHttp} that
     * enqueues a delivery — not one that parks an undeliverable record, which is
     * `dead` on arrival — and a {@link redeliverHttp} that resets one. The plugin
     * points it at `HttpDispatcher.wake()`: the dispatcher backs its tick
     * interval off while the outbox is idle, and a row this process just wrote
     * should go out on the next tick, not the next backed-off one. It belongs to
     * the outbox it was attached with — attaching another outbox replaces (or
     * clears) it.
     */
    setHttpOutbox(outbox: IHttpOutbox, options: { onEnqueued?: () => void } = {}): void {
        this.httpOutbox = outbox;
        this.onHttpDeliveryEnqueued = options.onEnqueued;
    }

    /**
     * Whether durable HTTP delivery is available. Callers (e.g. the `http` node)
     * fall back to a direct, non-durable send when this is `false`.
     */
    isHttpDeliveryReady(): boolean {
        return this.httpOutbox !== undefined;
    }

    /**
     * Enqueue a durable outbound-HTTP delivery (ADR-0018 M3). Returns the row id.
     * Throws if no HTTP outbox is wired — guard with {@link isHttpDeliveryReady}.
     *
     * [#8069] This is the ONE function a producer plugin is handed, so it is
     * also where the two kinds of write part company. An input carrying
     * {@link EnqueueHttpInput.undeliverableReason} is not a delivery — the
     * producer could not obtain the credentials it needed — and is routed to
     * `recordUndeliverable()`, which parks it `dead` with the reason on the row.
     * It never reaches `enqueue()`, which refuses the discriminator outright.
     */
    async enqueueHttp(input: EnqueueHttpInput): Promise<string> {
        if (!this.httpOutbox) {
            throw new Error('messaging: HTTP delivery outbox not configured (no data engine / reliableDelivery off)');
        }
        const { undeliverableReason, signingSecret, ...rest } = input;
        if (undeliverableReason !== undefined) {
            return this.httpOutbox.recordUndeliverable({ ...rest, reason: undeliverableReason });
        }
        const id = await this.httpOutbox.enqueue(input);
        // [#17623] Wake the dispatcher — see `setHttpOutbox`.
        this.onHttpDeliveryEnqueued?.();
        return id;
    }

    /**
     * [#8069] Register a producer's veto over redelivery of ITS rows, keyed by
     * `HttpDelivery.source` (`'webhook'`, `'flow'`, …).
     *
     * The outbox cannot answer "is the signing configuration for this row still
     * available?" — `sys_webhook` and its encrypted secret are the webhook
     * plugin's, and this package deliberately knows nothing about them. This is
     * how that knowledge reaches `redeliver()` without inverting the dependency.
     *
     * Registering here rather than in the `POST /api/v1/webhooks/redeliver`
     * route is deliberate: the route is one door, and the failure this guards
     * against is precisely a delivery going out through a door nobody audited.
     * Every caller of {@link redeliverHttp} is covered.
     */
    registerRedeliverGuard(source: string, guard: RedeliverGuard): void {
        if (this.redeliverGuards.has(source)) {
            this.ctx.logger.warn(
                `[messaging] redeliver guard for source '${source}' already registered; replacing`,
            );
        }
        this.redeliverGuards.set(source, guard);
    }

    /**
     * Reset a terminal HTTP delivery row back to `pending` so the dispatcher
     * re-sends it (ADR-0018 M3). Backs the webhook redeliver admin endpoint.
     * Throws if no HTTP outbox is wired, or `HttpRedeliverError` for a missing /
     * non-terminal row.
     *
     * [#8069] Also throws `HttpRedeliverError` for a row that was never sent
     * (a parked drop record — sending it would be a FIRST delivery, unsigned),
     * and for a row whose producer's {@link registerRedeliverGuard} verdict
     * refuses. Both refusals happen before anything is written.
     *
     * [#10740] `options.tenantId` is the REQUESTING caller's organization, and
     * it is the whole reason this method takes a second argument: the door in
     * front of it (`POST /api/v1/webhooks/redeliver`) admits any caller with
     * edit (`update`) access to `sys_webhook`, as decided by
     * `packages/plugins/plugin-webhooks/src/redeliver-entitlement.ts` — a caller
     * in any organization — and `sys_http_delivery` is tenant-scoped. The
     * outbox applies it to the rows it reads and the row it writes, so a
     * caller can only replay deliveries in its own organization; a row
     * elsewhere is `RESOURCE_NOT_FOUND`. ⛔ There is no tenant-audit bypass
     * anywhere on this path and there must not be — see `RedeliverOptions`.
     * [#21908] The outbox's write states `bypassTenantAudit: false` outright,
     * so the explicit system opt-in it now carries cannot fill one in either.
     */
    async redeliverHttp(id: string, options: RedeliverOptions): Promise<HttpDelivery> {
        if (!this.httpOutbox) {
            throw new Error('messaging: HTTP delivery outbox not configured');
        }
        const row = await this.httpOutbox.redeliver(id, {
            tenantId: options.tenantId,
            guard: (row) => this.redeliverGuards.get(row.source)?.(row),
        });
        // [#17623] The row is `pending` again: wake the dispatcher — see `setHttpOutbox`.
        this.onHttpDeliveryEnqueued?.();
        return row;
    }

    /** List HTTP delivery rows (admin/tests). Empty when no outbox is wired. */
    async listHttp(filter?: { status?: HttpDeliveryStatus; source?: string }): Promise<HttpDelivery[]> {
        if (!this.httpOutbox) return [];
        return this.httpOutbox.list(filter);
    }

    /**
     * Register a channel implementation. A duplicate id warns and replaces —
     * including a lazy provider previously registered under the same id.
     *
     * The mount is IMMEDIATE and unconditional: the object handed in is what
     * every later lookup gets. When the mount depends on something that may not
     * exist yet — a transport service another plugin registers later in the
     * same boot — use {@link MessagingService.registerChannelProvider}, which
     * is asked again on every lookup instead.
     *
     * Register by the time the kernel's `kernel:ready` has settled (from
     * `init()`, `start()` or a `kernel:ready` handler): the automation save
     * doors (`/automation`, `@objectstack/runtime`) refuse a `notify` node
     * naming a channel id this service does not know at that point.
     */
    registerChannel(channel: MessagingChannel): void {
        if (this.channels.has(channel.id) || this.channelProviders.has(channel.id)) {
            this.ctx.logger.warn(`[messaging] channel '${channel.id}' already registered; replacing`);
        }
        this.channelProviders.delete(channel.id);
        this.channels.set(channel.id, channel);
        this.ctx.logger.info(`[messaging] channel registered: ${channel.id}`);
    }

    /**
     * Register a channel whose implementation is RESOLVED ON EVERY LOOKUP
     * (#18050) — `resolve()` answers the channel, or `undefined` for "not
     * mounted right now".
     *
     * ## Why a mount can't be decided once, at boot
     *
     * A composition fills its service registry incrementally, and `kernel:ready`
     * is not the end of it: a plugin ordered after this one registers services
     * from its OWN `kernel:ready` handler, and `kernel:bootstrapped` /
     * `kernel:listening` run later still. A mount decided by reading that
     * registry once — `if (getEmail()) registerChannel(…)` — turns "not there
     * yet" into a permanent verdict nothing revisits: the transport arrives a
     * moment later and every `notify` on that channel is refused as "not
     * registered" for the life of the process. That is the three-part shape
     * AGENTS.md's "Startup registry reads" section names (a read of a filling
     * registry, a terminal conclusion from absence, and the conclusion
     * recorded), and its first cure — resolve where it is USED, not where you
     * start — is this method.
     *
     * ## What it deliberately does NOT change
     *
     * A channel that answers `undefined` is not mounted, so both fan-out paths
     * refuse it exactly as they refuse a name nobody ever registered, and
     * nothing is written to `sys_notification.suppressed_channels`: an absent
     * mount stays a COMPOSITION fact (#18050 / #18041's boundary). Whether a
     * MOUNTED channel can send for a given tenant is the separate question
     * {@link MessagingChannel.isAvailable} answers.
     *
     * ⛔ No cache, for the reason the availability probe carries none: the
     * answer is read from in-memory composition state, so caching it would
     * serve the stale verdict this method exists to abolish. Provider authors
     * keep the probe cheap (a service-registry closure call) and memoise the
     * CHANNEL OBJECT, never the presence of the transport.
     *
     * The provider itself (the channel ID) is registered by the time the
     * kernel's `kernel:ready` has settled; only its transport may arrive later.
     * The automation save doors (`/automation`, `@objectstack/runtime`) read
     * {@link getKnownChannels} and refuse a `notify` node naming an id it does
     * not list, so a provider registered later is refused there until it is.
     */
    registerChannelProvider(id: string, resolve: ChannelProvider): void {
        if (this.channels.has(id) || this.channelProviders.has(id)) {
            this.ctx.logger.warn(`[messaging] channel '${id}' already registered; replacing`);
        }
        this.channels.delete(id);
        this.channelProviders.set(id, resolve);
        this.ctx.logger.info(`[messaging] channel provider registered: ${id} (resolved per lookup)`);
    }

    /** Remove a channel. No-op when absent. */
    unregisterChannel(id: string): void {
        this.channels.delete(id);
        this.channelProviders.delete(id);
        this.providerThrewAnnounced.delete(id);
    }

    /**
     * Look up a channel by id, asking a lazy provider when one is registered
     * (#18050). A provider that throws is "not mounted right now" — said once
     * per id, then asked again on the next lookup like any other absence.
     */
    getChannel(id: string): MessagingChannel | undefined {
        const direct = this.channels.get(id);
        if (direct) return direct;
        const provider = this.channelProviders.get(id);
        if (!provider) return undefined;
        try {
            return provider() ?? undefined;
        } catch (err) {
            if (!this.providerThrewAnnounced.has(id)) {
                this.providerThrewAnnounced.add(id);
                this.ctx.logger.warn(
                    `[messaging] channel provider '${id}' threw ` +
                    `(${(err as Error)?.message ?? String(err)}); treating '${id}' as not mounted`,
                );
            }
            return undefined;
        }
    }

    /** The channel ids that resolve RIGHT NOW — a provider that answers nothing is not listed. */
    getRegisteredChannels(): string[] {
        const ids = new Set(this.channels.keys());
        for (const id of this.channelProviders.keys()) {
            if (this.getChannel(id)) ids.add(id);
        }
        return [...ids];
    }

    /**
     * [#41627] The ids of the channels mounted RIGHT NOW that declare
     * themselves chat channels ({@link MessagingChannel.kind} `'chat'`), in
     * {@link getRegisteredChannels}'s order. Read per call like it: a lazy
     * provider that answers nothing is not listed, so a chat channel whose
     * transport is absent is never asked for (and no "not registered" refusal
     * is logged per emit). Empty when no chat channel is mounted.
     *
     * The reader that sends to every chat channel without naming a vendor:
     * the approval notifier asks for these on `approval.requested`.
     */
    getChatChannels(): string[] {
        return this.getRegisteredChannels().filter((id) => this.getChannel(id)?.kind === 'chat');
    }

    /**
     * Every channel id this service knows, and whether it is mounted right now:
     * the channels registered directly, then each lazy provider (#18050), read
     * per call like {@link getRegisteredChannels}. A provider whose transport is
     * absent (email with no email service, push with no push service) is known
     * and answers `configured: false`, so a list built from this can offer the
     * id while saying the deployment cannot send on it yet. Read by the
     * preference options door (`preference-options-routes.ts`).
     */
    getKnownChannels(): Array<{ id: string; configured: boolean }> {
        const known: Array<{ id: string; configured: boolean }> = [];
        for (const id of this.channels.keys()) known.push({ id, configured: true });
        for (const id of this.channelProviders.keys()) {
            if (this.channels.has(id)) continue;
            known.push({ id, configured: this.getChannel(id) !== undefined });
        }
        return known;
    }

    /**
     * [rulings 6968686390 and 6969143776] One person's effective notification
     * preferences, decided by the SAME resolver `emit` filters with (its
     * `mandatoryTopics` included). Read by the caller-scoped door
     * `GET /api/v1/messaging/me/preferences` (`my-preferences-routes.ts`); see
     * `PreferenceResolver.effectiveFor` for what is read and what leaves.
     */
    effectivePreferencesFor(
        userId: string,
        organizationId: string | undefined,
        topics: readonly string[],
        channels: readonly string[],
    ): Promise<EffectivePreferences> {
        return this.preferences.effectiveFor(userId, organizationId, topics, channels);
    }

    /* ------------------------------------------------------------------ */
    /*  Inbox read API (ADR-0030) — backs /api/v1/notifications            */
    /*                                                                     */
    /*  The REST notification surface reads the L5 `sys_inbox_message`      */
    /*  materialization joined with the `sys_notification_receipt`         */
    /*  read-state spine — NOT the re-modeled `sys_notification` L2 event   */
    /*  (which carries no recipient/read columns). Mark-read upserts the    */
    /*  receipt, keyed `(notification_id, user_id, channel:'inbox')`.       */
    /* ------------------------------------------------------------------ */

    /**
     * List the signed-in user's in-app inbox, joined with read-state.
     *
     * A message is unread until its event has a `read`/`clicked`/`dismissed`
     * receipt; the `read` filter (when given) is applied in-memory after the
     * join.
     *
     * Two different bounds, deliberately (commit 17d095413):
     *
     *   * `notifications[]` is the fetched WINDOW — `limit` rows, defaulting to
     *     50 and hard-capped at 200, newest first. Unchanged: the Console
     *     bell's poll and every other caller page through this list.
     *   * `unreadCount` is the **total** unread across the user's whole
     *     matching inbox, which is what `ListNotificationsResponseSchema`
     *     publishes into the API reference ("Total number of unread
     *     notifications"). Counting it over `rows` — the window — made the
     *     badge saturate at the window size forever: a user with 60 unread was
     *     told 50, and `?limit=10` told them 10. The declaration was right and
     *     the implementation was wrong (maintainer ruling Option A, commit 17d095413).
     *
     * The `read` filter never moves `unreadCount`: asking for the read half of
     * the inbox does not mean the badge is zero. A `type` filter does — the
     * count answers the query that was asked, as it always has.
     *
     * **This is the REST door's method** — `INotificationService.listInbox?`,
     * called by `runtime/src/domains/notifications.ts`, which binds `userId`
     * to `context.executionContext.userId` after answering 401 for a request
     * that has none. The target user is a declared parameter here *because*
     * that door has already authenticated it.
     *
     * An IN-PROCESS caller has no such door in front of it, and for that
     * caller the parameter is simply a free string — the "any plugin can read
     * any user's inbox" shape (closed by commit 3b5f0360c), the read-side sibling of the one
     * {@link markReadAsCaller} closed for writes. Plugins use
     * {@link listInboxAsCaller}, which derives the recipient from the
     * caller's execution context and has no target-user parameter to get
     * wrong. This signature stays as it is: it is the published
     * `INotificationService` contract, and the REST door needs exactly it.
     *
     * [#32512] A row whose organization no longer exists is kept (the inbox
     * is engine-owned, so an organization delete leaves its rows to their TTL)
     * and never served: not listed and not counted in `unreadCount`. See
     * {@link DeletedOrganizations}.
     *
     * [ADR-0093 D8.1] `opts.organizations` is the caller's current
     * memberships, filled by the door that authenticated them: who reads a
     * notice of an organization is a member of it. A notice that names one of
     * them, or no organization at all, is listed and counted; it narrows the
     * read itself, so the window stays a full page. Omitted, nothing is
     * narrowed by organization.
     *
     * Returns the REST contract shape: `{ notifications, unreadCount }`.
     */
    async listInbox(
        userId: string,
        opts: { read?: boolean; type?: string; limit?: number; organizations?: readonly string[] } = {},
    ): Promise<{ notifications: InboxNotificationView[]; unreadCount: number }> {
        const data = this.ctx.getData?.();
        if (!data || !userId) return { notifications: [], unreadCount: 0 };

        const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
        const userWhere: Record<string, unknown> = { user_id: userId, ...memberOrganizationsWhere(opts.organizations) };
        if (opts.type) userWhere.topic = opts.type;

        // [#32512] A deleted organization's rows are kept (engine-owned) but
        // never served. The window is read, the organizations it names are
        // checked, and while it holds a row of a deleted one the window is
        // read again without that organization, so a full page stays a full
        // page of rows the user may see. Each pass excludes at least one more
        // organization, so this ends; an inbox naming no deleted organization
        // costs one window read and one `sys_organization` read, as before
        // plus that one.
        const deleted = this.deletedOrganizations(data);
        const excluded = new Set<string>();
        const readWindow = (where: Record<string, unknown>) =>
            // The explicit system opt-in, scoped by `where.user_id` — see INBOX_SYSTEM_CONTEXT.
            data.find(
                INBOX_OBJECT,
                { where, orderBy: [{ field: 'created_at', order: 'desc' }], limit },
                { context: INBOX_SYSTEM_CONTEXT },
            ) as Promise<Array<Record<string, unknown>>>;
        let where = userWhere;
        const [firstWindow, stateByNotif] = await Promise.all([
            readWindow(where),
            this.readReceiptStates(data, userId),
        ]);
        let fetched = firstWindow;
        for (;;) {
            const fresh = [...(await deleted.among(fetched))].filter((org) => !excluded.has(org));
            if (fresh.length === 0) break;
            for (const org of fresh) excluded.add(org);
            where = excludingOrganizations(userWhere, excluded);
            fetched = await readWindow(where);
        }
        const rows = fetched.filter((m) => !deleted.names(m));

        let windowUnread = 0;
        const all: InboxNotificationView[] = rows.map((m) => {
            const nid = m?.notification_id != null ? String(m.notification_id) : null;
            const state = nid ? stateByNotif.get(nid) : undefined;
            const read = state ? READ_RECEIPT_STATES.has(state) : false;
            if (!read) windowUnread += 1;
            return {
                id: nid ?? String(m.id),
                type: (m.topic as string) ?? 'notification',
                title: (m.title as string) ?? '',
                body: (m.body_md as string) ?? '',
                read,
                actionUrl: (m.action_url as string) ?? undefined,
                createdAt: (m.created_at as string) ?? this.now(),
            };
        });

        // A window that came back SHORT is the whole matching set — nothing was
        // truncated, so the window count already IS the total and the second
        // read would be a duplicate of the first. Only a saturated window
        // (`rows.length === limit`) can be hiding rows, and that is exactly the
        // case commit 17d095413 fixed. So the common inbox — fewer messages than the
        // page size — costs precisely what it cost before this change.
        const unreadCount = fetched.length < limit
            ? windowUnread
            : await this.countUnreadTotal(data, where, stateByNotif, deleted);

        const notifications = opts.read === undefined ? all : all.filter((n) => n.read === opts.read);
        return { notifications, unreadCount };
    }

    /**
     * List **the calling user's own inbox** — the plugin-facing counterpart to
     * {@link listInbox}, on the same authenticated-caller axis as
     * {@link markReadAsCaller} / {@link markAllReadAsCaller} (commit 3b5f0360c; the
     * write door is #10753).
     *
     * Takes no target user at all: the recipient is derived from the caller's
     * execution context, so "read someone else's inbox" has no spelling on
     * this surface — it is unrepresentable rather than merely discouraged.
     * See `inbox-caller.ts` for the full rationale, including why
     * `attributedUserId` / `actor` / `isSystem` are refused rather than
     * accepted as fallbacks.
     *
     * Refuses (`InboxCallerError`, 401 `UNAUTHENTICATED`) when the context
     * names no authenticated user. **The refusal is evaluated FIRST**, before
     * {@link listInbox}'s no-data-engine / no-user short-circuit: that answers
     * a well-formed empty `{ notifications: [], unreadCount: 0 }` envelope,
     * and letting an unauthenticated call reach it would hand back an "empty
     * inbox" that reads as an answer for a read that was never authorized —
     * the read-side analog of the silent success the write door replaced.
     *
     * @param caller The caller's execution context. The recipient is read
     *               from its `userId` and from nothing else.
     * @param opts   Same window/filter options as {@link listInbox}, forwarded
     *               unchanged. The organizations served are the caller's own
     *               memberships, read off the same context as the recipient.
     */
    async listInboxAsCaller(
        caller: InboxCaller | undefined,
        opts: { read?: boolean; type?: string; limit?: number } = {},
    ): Promise<{ notifications: InboxNotificationView[]; unreadCount: number }> {
        const recipient = resolveInboxRecipient(caller, 'listInboxAsCaller', 'listInbox(userId, opts)');
        const organizations = memberOrganizationsOf(caller);
        return this.listInbox(recipient, { ...opts, ...(organizations !== undefined ? { organizations } : {}) });
    }

    /**
     * Total unread across the user's whole matching inbox — the reverse join
     * `unreadCount` is declared to answer (commit 17d095413).
     *
     * Read-state lives on `sys_notification_receipt`, not on the inbox row
     * (ADR-0030), so no single `count()` answers this: the predicate spans two
     * objects. The receipt side is already fully in memory — `listInbox` reads
     * every one of the user's inbox receipts, unbounded, to build the join —
     * so all that is missing is the message side, and it is read as a
     * PROJECTION of one column with no `orderBy` and no `limit`. That keeps
     * this the same order of work as the receipt scan the method already
     * performs unconditionally, one column wide, and it stays exact under a
     * `type` filter and for rows carrying no `notification_id` (never
     * receipted, therefore always unread) — neither of which a
     * `count(messages) - count(read receipts)` subtraction survives.
     *
     * NOT best-effort, unlike the receipt read above. That one degrades because
     * receipts are a DIFFERENT object which a minimal stack may not have
     * registered at all; this one re-reads the very object whose `find` just
     * succeeded with the very same `where`. There is no state in which it fails
     * and the caller still holds a trustworthy list — and swallowing it would
     * silently restore the window-sized lie this method exists to stop telling.
     */
    private async countUnreadTotal(
        data: IDataEngine,
        where: Record<string, unknown>,
        stateByNotif: ReadonlyMap<string, string>,
        deleted: DeletedOrganizations,
    ): Promise<number> {
        // `where` is listInbox's own, so it carries `user_id` — see INBOX_SYSTEM_CONTEXT.
        const ids = (await data.find(INBOX_OBJECT, {
            where,
            fields: ['notification_id', ORGANIZATION_COLUMN],
        }, { context: INBOX_SYSTEM_CONTEXT })) as Array<Record<string, unknown>>;

        // [#32512] The badge counts only rows the list may serve: a deleted
        // organization outside the window is found here, by the same memo.
        await deleted.among(ids);
        let unread = 0;
        for (const row of ids) {
            if (deleted.names(row)) continue;
            const nid = row?.notification_id != null ? String(row.notification_id) : null;
            const state = nid ? stateByNotif.get(nid) : undefined;
            if (!state || !READ_RECEIPT_STATES.has(state)) unread += 1;
        }
        return unread;
    }

    /**
     * The user's inbox read-state spine: `notification_id` → most-advanced
     * receipt state, where `read`/`clicked`/`dismissed` wins over a plain
     * `delivered` one (ADR-0030 keeps read-state on `sys_notification_receipt`,
     * not on the inbox row).
     *
     * Best-effort by design: receipts are a DIFFERENT object which a minimal
     * stack may not have registered at all, so an unavailable spine degrades to
     * "nothing is known to be read" rather than failing the caller. Both
     * callers survive that direction — `listInbox` lists everything as unread,
     * and `markAllRead` sweeps everything (re-marking a read message is
     * idempotent; skipping an unread one is #6436).
     */
    private async readReceiptStates(data: IDataEngine, userId: string): Promise<Map<string, string>> {
        const receipts = await (data.find(RECEIPT_OBJECT, {
            where: { user_id: userId, channel: 'inbox' },
        }, { context: INBOX_SYSTEM_CONTEXT }) as Promise<Array<Record<string, unknown>>>).catch(() => [] as Array<Record<string, unknown>>);

        const stateByNotif = new Map<string, string>();
        for (const r of receipts) {
            const nid = r?.notification_id != null ? String(r.notification_id) : '';
            if (!nid) continue;
            const state = String(r.state ?? 'delivered');
            const prev = stateByNotif.get(nid);
            if (!prev || (!READ_RECEIPT_STATES.has(prev) && READ_RECEIPT_STATES.has(state))) {
                stateByNotif.set(nid, state);
            }
        }
        return stateByNotif;
    }

    /**
     * Mark specific notifications read by upserting their inbox receipts to
     * `read`. Updates the existing `delivered` receipt in place (keyed
     * `(notification_id, user_id, channel:'inbox')`); inserts one only when
     * absent AND the notification was delivered to that user — see
     * {@link upsertReadReceipt}. An id that was never delivered to the user
     * writes nothing and is not counted. `ids` are notification (event) ids.
     * Returns the REST contract shape (`MarkNotificationsReadResponseSchema`):
     * `{ success, readCount }`.
     *
     * **This is the REST door's method** — `INotificationService.markRead?`,
     * called by `runtime/src/domains/notifications.ts`, which binds `userId`
     * to `context.executionContext.userId` after answering 401 for a request
     * that has none. The target user is a declared parameter here *because*
     * that door has already authenticated it.
     *
     * An IN-PROCESS caller has no such door in front of it, and for that caller
     * the parameter is simply a free string — the "any plugin can mark any
     * user's messages read" shape. Plugins use {@link markReadAsCaller}, which
     * derives the recipient from the caller's execution context and has no
     * target-user parameter to get wrong. This signature stays as it is: it is
     * the published `INotificationService` contract, and the REST door needs
     * exactly it.
     *
     * `opts.organizations` bounds it as it bounds {@link listInbox}: a notice
     * of an organization the caller is no member of is, to this call, one they
     * were never sent.
     */
    async markRead(
        userId: string,
        ids: readonly string[],
        opts: MarkReadOptions = {},
    ): Promise<{ success: boolean; readCount: number }> {
        const data = this.ctx.getData?.();
        if (!data || !userId || !ids?.length) return { success: true, readCount: 0 };
        const at = this.now();
        let readCount = 0;
        for (const id of ids) {
            const nid = String(id ?? '');
            if (!nid) continue;
            try {
                readCount += await this.upsertReadReceipt(data, userId, nid, at, opts);
            } catch (err) {
                this.ctx.logger.warn(`[messaging] markRead failed for '${nid}': ${(err as Error).message}`);
            }
        }
        return { success: true, readCount };
    }

    /**
     * Mark every currently-unread inbox message for the user as read — the
     * whole inbox, not a page of it (#6436). Returns `{ success, readCount }`
     * (`MarkAllNotificationsReadResponseSchema`), where `readCount` is the
     * number of DISTINCT notifications this call flipped to `read`: the
     * unread set it found, minus any whose receipt write failed (those are
     * logged by `markRead` and left for the next sweep, which is idempotent).
     *
     * It used to sweep `listInbox(userId, { read: false, limit: 200 })` — one
     * page of the LIST, and 200 is that list's hard cap — so the route
     * documented as "mark **every** currently-unread inbox message as read"
     * cleared at most 200 receipts per call. Two ways that showed:
     *
     *   * 350 unread → `{ readCount: 200 }`, 150 still unread. Invisible while
     *     `unreadCount` was itself window-scoped; since commit 17d095413 made the badge a
     *     true total, one response pair states the contradiction on its own.
     *   * Worse, and the reason a paging loop is not the fix: that window is
     *     `created_at desc` over ALL rows, with the `read` filter applied in
     *     memory AFTER the truncation. An inbox whose newest 200 are already
     *     read handed the sweep an EMPTY list and marked NOTHING, however much
     *     older unread sat behind it — and "loop until the page comes back
     *     empty" exits on exactly that empty first page.
     *
     * So the sweep reads the unread SET instead of a page of the list, in a
     * FIXED two reads whatever the inbox size: the same one-column, unwindowed
     * projection of `sys_inbox_message` that commit 17d095413's `countUnreadTotal` already
     * issues to answer the badge, joined against the receipt spine that
     * `listInbox` already reads unbounded. No loop, no page count to bound, and
     * nothing asked of the data layer that the bell's poll does not ask on
     * every saturated page. What remains linear is the WRITE — one receipt per
     * unread notification, which is the receipt model itself (ADR-0030), and
     * the only thing that could collapse it is a predicate-shaped bulk write
     * (route B), which would have to redesign `markRead`'s check-then-act
     * upsert and its "no receipt row yet" insert face. Deliberately not done
     * here.
     *
     * No cap: a numeric safety valve is route C wearing a larger number — above
     * it, "all" would be a lie again, which is the reading the maintainer ruled
     * against (commit 17d095413: make the declaration true rather than document the
     * shortfall). What bounds a pathological inbox instead is that the work is
     * idempotent and resumable — a failed receipt write is logged, skipped, and
     * picked up by the next sweep.
     *
     * `opts.organizations` bounds the sweep as it bounds {@link listInbox}.
     */
    async markAllRead(userId: string, opts: MarkReadOptions = {}): Promise<{ success: boolean; readCount: number }> {
        const data = this.ctx.getData?.();
        if (!data || !userId) return { success: true, readCount: 0 };
        return this.markRead(userId, await this.unreadNotificationIds(data, userId, opts), opts);
    }

    /* ------------------------------------------------------------------ */
    /*  Plugin-facing inbox writes — scoped to the AUTHENTICATED caller     */
    /*                                                                     */
    /*  The pair above is the REST door's contract surface                 */
    /*  (`INotificationService.markRead?/markAllRead?`), whose `userId` is  */
    /*  filled by the runtime from an already-authenticated session. The    */
    /*  pair below is the door for IN-PROCESS callers, and it takes no      */
    /*  target user at all: the recipient is derived from the caller's      */
    /*  execution context, so acting on someone else's inbox has no         */
    /*  spelling here. See `inbox-caller.ts` for the full rationale,        */
    /*  including why `attributedUserId` / `actor` / `isSystem` are refused */
    /*  rather than accepted as fallbacks.                                 */
    /* ------------------------------------------------------------------ */

    /**
     * Mark notifications read **in the calling user's own inbox** — the
     * plugin-facing counterpart to {@link markRead}.
     *
     * This is what a plugin closing out a notification it pushed should call:
     * `emit()` returns the `notificationId`, the business record keeps it, and
     * the hook that completes the work hands that id back here together with
     * the context it is running under. The approval case the surface was asked
     * for is exactly this shape — the approver who clears the request IS the
     * recipient whose badge is stuck, so the authenticated caller and the
     * receipt's owner are the same principal.
     *
     * Refuses (`InboxCallerError`, 401 `UNAUTHENTICATED`) when the context
     * names no authenticated user. **The refusal is evaluated FIRST**, before
     * the empty-`ids` and no-data-engine short-circuits {@link markRead}
     * applies: those return a `{ success: true, readCount: 0 }` envelope, and
     * letting an unauthenticated call reach one would report success for a
     * write that was never authorized to happen — the silent-success shape
     * this door exists to replace.
     *
     * @param caller The caller's execution context. The recipient is read from
     *               its `userId` and from nothing else.
     * @param ids    Notification (event) ids, as returned by `emit()`.
     */
    async markReadAsCaller(
        caller: InboxCaller | undefined,
        ids: readonly string[],
    ): Promise<{ success: boolean; readCount: number }> {
        return this.markRead(resolveInboxRecipient(caller, 'markReadAsCaller'), ids, { organizations: memberOrganizationsOf(caller) });
    }

    /**
     * Mark the calling user's WHOLE inbox read — the plugin-facing counterpart
     * to {@link markAllRead}, on the same authenticated-caller axis as
     * {@link markReadAsCaller} (and with the same refusal, evaluated first).
     *
     * Deliberately still the caller's own inbox and not a sweep primitive: a
     * background job that must clear someone else's inbox is naming a target
     * user, which is {@link markAllRead}'s declared contract, not this one's.
     */
    async markAllReadAsCaller(
        caller: InboxCaller | undefined,
    ): Promise<{ success: boolean; readCount: number }> {
        return this.markAllRead(resolveInboxRecipient(caller, 'markAllReadAsCaller'), { organizations: memberOrganizationsOf(caller) });
    }

    /**
     * Every notification id in the user's inbox that has no `read`-class
     * receipt yet — the set `markAllRead` must flip, deduplicated so a
     * notification materialized by several inbox rows is counted (and upserted)
     * once, since its receipt is keyed `(notification_id, user_id, channel)`.
     *
     * The inbox read is NOT best-effort, matching `countUnreadTotal`: it is the
     * primary read, and a failure means we do not know what to mark — far
     * better to surface it than to report a confident `readCount` over a set we
     * could not see. The receipt read degrades (see `readReceiptStates`).
     *
     * Rows carrying no `notification_id` are skipped: read-state is keyed by
     * the event id, and the inbox channel writes no receipt for a row without
     * one, so there is nothing addressable to write. The previous sweep fed
     * `markRead` the inbox ROW id for those (`listInbox` views them as
     * `nid ?? String(m.id)`), inserting a receipt the join never reads back —
     * it could not make the row read and still counted itself into
     * `readCount`. They keep reporting as unread, which is the true state.
     * Whether such a row should be readable at all is a gap in the receipt KEY,
     * not in this sweep: filed as #6448 (dormant — the single `emit()` ingress
     * always carries an event id, so only data written around it can be null).
     */
    private async unreadNotificationIds(data: IDataEngine, userId: string, opts: MarkReadOptions): Promise<string[]> {
        const [rows, stateByNotif] = await Promise.all([
            data.find(INBOX_OBJECT, {
                where: { user_id: userId, ...memberOrganizationsWhere(opts.organizations) },
                fields: ['notification_id'],
            }, { context: INBOX_SYSTEM_CONTEXT }) as Promise<Array<Record<string, unknown>>>,
            this.readReceiptStates(data, userId),
        ]);

        const ids: string[] = [];
        const seen = new Set<string>();
        for (const row of rows) {
            const nid = row?.notification_id != null ? String(row.notification_id) : '';
            if (!nid || seen.has(nid)) continue;
            const state = stateByNotif.get(nid);
            if (state && READ_RECEIPT_STATES.has(state)) continue;
            seen.add(nid);
            ids.push(nid);
        }
        return ids;
    }

    /**
     * Upsert a `read` receipt for one notification; returns 1 when it
     * persisted, 0 when the notification was never delivered to the user.
     *
     * [#22026] A read receipt belongs to a RECIPIENT (ADR-0030 keys it by
     * recipient). A notification counts as delivered to this user when either
     * half holds, both read under INBOX_SYSTEM_CONTEXT and keyed on `user_id`:
     *
     *  - a receipt keyed `(notification_id, user_id, channel:'inbox')` exists —
     *    the inbox channel's `delivered` receipt, or one already flipped. That
     *    is `flipToRead`'s own read: the receipt key IS the delivered-receipt
     *    key, so when it finds nothing there is no delivered receipt to find;
     *  - an inbox message for this user names the notification. It must
     *    suffice on its own, because the `delivered` receipt is best-effort
     *    (`writeDeliveredReceipt` logs and moves on, and the inbox row stands).
     *
     * Neither half ⇒ nothing is written, nothing is counted, and the event's
     * organization is never read: an id the user was never sent cannot become
     * a receipt of theirs, nor stamp one with that notification's organization.
     */
    private async upsertReadReceipt(
        data: IDataEngine,
        userId: string,
        notificationId: string,
        at: string,
        opts: MarkReadOptions,
    ): Promise<number> {
        const where = {
            notification_id: notificationId, user_id: userId, channel: 'inbox', ...memberOrganizationsWhere(opts.organizations),
        };
        const flipToRead = async (): Promise<boolean> => {
            // Under INBOX_SYSTEM_CONTEXT: the read is keyed on `user_id`, and the
            // update addresses only the id that read returned.
            const existing = await data.findOne(RECEIPT_OBJECT, { where, fields: ['id'] }, { context: INBOX_SYSTEM_CONTEXT });
            if (!existing?.id) return false;
            await data.update(
                RECEIPT_OBJECT,
                { state: 'read', at },
                { where: { id: existing.id }, context: INBOX_SYSTEM_CONTEXT } as never,
            );
            return true;
        };

        if (await flipToRead()) return 1;

        // No receipt keyed on this user, so no `delivered` one either: the
        // inbox message is the only delivery evidence left. Without it the id
        // was never delivered to this user — write nothing, count nothing.
        if (!(await this.inboxMessageNames(data, userId, notificationId, opts))) return 0;

        // Delivered, and no receipt yet — insert one. findOne→insert is
        // check-then-act, so a concurrent mark-read (or the best-effort `delivered` write still in
        // flight) can win the (notification_id, user_id, channel) unique index
        // between our read and write. Treat that collision as "someone else
        // created it" and flip the now-present row to `read` instead of failing.
        // [#11303] The organization this receipt belongs to, THREADED from the
        // notification the receipt is ABOUT.
        //
        // Maintainer ruling, 2026-08-24, verbatim: 「11303
        // sys_inbox_message/sys_notification/sys_email 应该写 organization_id。」
        //
        // The inbox channel's `delivered` receipt already stamps the
        // organization it was handed at fan-out. This is the OTHER
        // `sys_notification_receipt` producer — the `read` receipt, inserted
        // when a user reads a notification whose delivered-receipt never landed
        // — and it named no organization at all, so it wrote a NULL however
        // well the emit path upstream was threaded. One table, two producers.
        //
        // The subject record's own organization is the platform's standing
        // answer for a platform row (#8287), and here it is also the only
        // honest one: `markRead(userId, ids)` carries no tenant of its own, and
        // ⛔ inventing one — the reader's active organization, their first
        // membership — would let a receipt claim an organization its own
        // notification does not have. A null is visibly missing; a wrong value
        // is silently authoritative.
        const organizationId = await this.notificationOrganization(data, notificationId);

        try {
            await data.insert(RECEIPT_OBJECT, {
                notification_id: notificationId,
                delivery_id: null,
                user_id: userId,
                channel: 'inbox',
                state: 'read',
                at,
                organization_id: organizationId,
                created_at: at,
            }, { context: INBOX_SYSTEM_CONTEXT });
            return 1;
        } catch (err) {
            if (isUniqueViolationError(err) && (await flipToRead())) return 1;
            throw err;
        }
    }

    /**
     * [#22026] Does this user's inbox hold a message for `notificationId`? The
     * inbox half of {@link upsertReadReceipt}'s delivery check.
     *
     * Keyed on `user_id` under INBOX_SYSTEM_CONTEXT, projecting `id` alone: the
     * answer is a yes/no about the caller's own rows. NOT best-effort — a read
     * that throws propagates to `markRead`, which logs it and leaves the id
     * uncounted with no row written, the direction a check must fail in.
     */
    private async inboxMessageNames(
        data: IDataEngine,
        userId: string,
        notificationId: string,
        opts: MarkReadOptions,
    ): Promise<boolean> {
        const message = await data.findOne(INBOX_OBJECT, {
            where: { user_id: userId, notification_id: notificationId, ...memberOrganizationsWhere(opts.organizations) },
            fields: ['id'],
        }, { context: INBOX_SYSTEM_CONTEXT });
        return message != null;
    }

    /**
     * [#32512] A fresh {@link DeletedOrganizations} memo for one reader call,
     * whose failed read is said once per service.
     */
    private deletedOrganizations(data: IDataEngine): DeletedOrganizations {
        return new DeletedOrganizations(data, (err) => {
            if (this.organizationReadFaultAnnounced) return;
            this.organizationReadFaultAnnounced = true;
            this.ctx.logger.warn(
                `[messaging] could not read whether the organizations of an inbox still exist ` +
                `(${(err as Error)?.message ?? String(err)}); inbox rows are served as stored, ` +
                `a deleted organization's included (said once)`,
            );
        });
    }

    /**
     * [#11303] The organization of the `sys_notification` a receipt is about,
     * or `null`.
     *
     * Best-effort in one direction only: a read that fails or finds nothing
     * yields `null`, which is the same value the row carried before this
     * existed — so a degraded read can never turn into a WRONG organization,
     * only into the missing one it already was. That asymmetry is the point:
     * the failure mode this closes is silence, and the failure mode it must not
     * open is confident invention.
     */
    private async notificationOrganization(
        data: IDataEngine,
        notificationId: string,
    ): Promise<string | null> {
        try {
            // One event row, two columns, used only as the stamp on the
            // caller's own receipt — see INBOX_SYSTEM_CONTEXT.
            const row = await data.findOne(NOTIFICATION_EVENT_OBJECT, {
                where: { id: notificationId },
                fields: ['id', 'organization_id'],
            }, { context: INBOX_SYSTEM_CONTEXT });
            const org = (row as Record<string, unknown> | undefined)?.organization_id;
            return org != null && String(org) !== '' ? String(org) : null;
        } catch (err) {
            this.ctx.logger.warn(
                `[messaging] could not read the organization of notification '${notificationId}' ` +
                `(${(err as Error).message}); its read receipt is written with organization_id = NULL ` +
                `rather than a guessed organization`,
            );
            return null;
        }
    }

    /**
     * The single notification ingress. Writes the L2 event, resolves the
     * audience, and fans the result out to its channels. An unregistered
     * channel, or a channel that throws, is reported as a failed delivery — it
     * never aborts the rest of the fan-out, and on the durable path it costs no
     * `sys_notification_delivery` row either (#18050). A `dedupKey` that matches
     * an existing event short-circuits: the event id is returned and no new
     * deliveries are produced.
     *
     * A channel that answers `isAvailable: { available: false }` for the tenant
     * is dropped BEFORE anything is written for it (ruling on #17732): no
     * `sys_notification_delivery` row, no `send()` call, and the suppression
     * plus its reason recorded on the `sys_notification` event row instead.
     * Every other channel — including every channel that does not implement the
     * member — fans out exactly as before.
     */
    async emit(input: EmitInput): Promise<EmitResult> {
        // [#24978] A malformed keyed text is a producer bug: refused before
        // anything is written, never delivered as a literal that silently
        // never renders.
        if (input.keyedText !== undefined) assertNotificationTextKeys(input.keyedText);

        const data = this.ctx.getData?.();

        // 1) Idempotency — a prior event with the same dedup_key is a no-op.
        if (input.dedupKey && data) {
            const existing = await this.findEventByDedupKey(data, input.dedupKey);
            if (existing) {
                this.ctx.logger.info(
                    `[messaging] emit: dedupKey '${input.dedupKey}' already emitted (${existing}); skipping`,
                );
                return { notificationId: existing, deduped: true, deliveries: [], delivered: 0, enqueued: 0, failed: 0, suppressed: [] };
            }
        }

        // 1b) Channel availability (ruling on #17732 item 2). Asked ONCE PER
        //     CHANNEL — the answer is a property of (tenant × channel), not of a
        //     recipient — and asked HERE, before the event write, so the
        //     suppression lands in the SAME insert that creates the event row.
        //     That is what keeps the whole feature at zero extra writes: no
        //     follow-up `update` on `sys_notification`, and one fewer delivery
        //     row for every channel that could only have dead-lettered.
        const requestedChannels = input.channels?.length ? input.channels : ['inbox'];
        const { available: channels, suppressed } = await this.resolveChannelAvailability(
            requestedChannels,
            input.organizationId,
        );

        // 2) Write the L2 event (or synthesize an id when there is no data layer).
        //    The check at (1) is a fast-path. Where the driver materializes the
        //    UNIQUE(dedup_key) index, it is the real guard: a concurrent emit
        //    that raced past (1) and inserted first makes our insert hit the
        //    unique violation — we catch it and converge to the winner's event
        //    (treated as a dedup hit), so a record-change storm can't produce
        //    duplicate notifications. Mirrors the delivery outbox's enqueue
        //    convergence. (Drivers that don't enforce the index fall back to the
        //    best-effort fast-path — the catch is then simply never taken.)
        let notificationId: string;
        // [#23284] The organization every row BELOW the event carries: the one
        // the producer threaded, else the one the engine stamped on the event
        // row itself. A producer that could attribute the notification to no
        // organization leaves the owner to the engine's system-write rule
        // (ADR-0131 D9, which now reaches `sys_notification`): the sole
        // organization under `single`, a refusal where none is derivable. The
        // delivery, inbox row and receipt then follow their notification, so the
        // family cannot split into an owned event over org-less children — which
        // the inline fan-out produced, because it stamped only what the producer
        // passed. ⛔ Never a guess: the value is read off the stored event row,
        // and a write that stamped nothing leaves it absent, as before.
        let owned: EmitInput = input;
        try {
            const event = await this.writeEvent(data, input, suppressed);
            notificationId = event.id;
            if (input.organizationId === undefined && event.organizationId !== undefined) {
                owned = { ...input, organizationId: event.organizationId };
            }
        } catch (err) {
            if (input.dedupKey && data) {
                const winner = await this.findEventByDedupKey(data, input.dedupKey);
                if (winner) {
                    this.ctx.logger.info(
                        `[messaging] emit: dedupKey '${input.dedupKey}' raced; converged to ${winner}`,
                    );
                    return { notificationId: winner, deduped: true, deliveries: [], delivered: 0, enqueued: 0, failed: 0, suppressed: [] };
                }
            }
            throw err;
        }

        // 3) Resolve the audience to recipient user ids (RecipientResolver owns
        //    role:/position:/org:members/team:/owner_of:/queue:/queue_of:/email→id
        //    expansion). `role:`
        //    resolves in the emitting organization, the same `owned`
        //    organization every row below the event carries: the producer's,
        //    else the one stored on the event row (step 2); with neither it
        //    names nobody. Every other spec but the `org:` namespace resolves
        //    in the same organization — a `team:` team and an `owner_of:`
        //    record are read in it — and every recipient the audience resolves
        //    to, whatever spec produced it, is a member of it: an in-app
        //    message reaches members of its own organization only.
        //    `org:members` resolves with the producer's organization alone —
        //    it names nobody when the producer names none.
        const recipients = await this.resolveAudience(
            input.audience, input.organizationId, owned.organizationId, input.callerPackageId, input.positionsWithinCompany,
        );
        if (recipients.length === 0) {
            this.ctx.logger.warn(`[messaging] emit: topic '${input.topic}' resolved to 0 recipients`);
            return { notificationId, deduped: false, deliveries: [], delivered: 0, enqueued: 0, failed: 0, suppressed };
        }

        // 3a) Every requested channel is unavailable for this tenant. The event
        //     is already written and carries the reasons — there is simply
        //     nothing to enqueue. Said once, at `info`: the loss is FUNCTIONAL
        //     and fully visible on the event row, not silent data loss.
        if (channels.length === 0) {
            this.ctx.logger.info(
                `[messaging] emit: topic '${input.topic}' has no available channel ` +
                `(${suppressed.map((s) => `${s.channel}: ${s.reason}`).join(', ')}); no delivery rows written`,
            );
            return { notificationId, deduped: false, deliveries: [], delivered: 0, enqueued: 0, failed: 0, suppressed };
        }

        // 3b) Preference filter (ADR-0030 P2): drop the (recipient × channel)
        //     pairs the user muted. Mandatory topics bypass; fail-open on error.
        //     Read in the emitting organization, the same `owned` one `role:`
        //     resolves in at step 3: preference rows are per organization, and
        //     a read with no organization term runs unscoped under the system
        //     opt-in, so another organization's row could decide this one's
        //     delivery. With no organization from the producer or the event
        //     row the read stays unscoped, as before.
        const payload = input.payload ?? {};
        let targets = await this.preferences.filter(recipients, channels, {
            topic: input.topic,
            organizationId: owned.organizationId,
            severity: input.severity,
        });
        if (targets.length === 0) {
            this.ctx.logger.info(`[messaging] emit: topic '${input.topic}' suppressed for all recipients by preference`);
            return { notificationId, deduped: false, deliveries: [], delivered: 0, enqueued: 0, failed: 0, suppressed };
        }

        // 3c) Per-recipient reach (ADR-0013 addendum, step 2): a channel that
        //     addresses only some people (Slack: a confirmed link) skips the
        //     rest here, before a row exists — never a dead-lettered delivery.
        const reached = await this.dropUnreachable(targets, owned.organizationId);
        if (reached.length === 0) {
            this.ctx.logger.info(`[messaging] emit: topic '${input.topic}' reaches no recipient on its remaining channels`);
            return { notificationId, deduped: false, deliveries: [], delivered: 0, enqueued: 0, failed: 0, suppressed };
        }
        targets = reached;

        // 4) Either enqueue durable deliveries (P1 outbox) or fan out inline (P0).
        if (this.outbox) {
            const deliveries = await this.enqueueDeliveries(this.outbox, notificationId, targets, owned, payload);
            // An accepted row here is ENQUEUED, not delivered — the dispatcher
            // decides that later and records it on `sys_notification_delivery`.
            // Reporting it as `delivered` is what let a run summary claim a
            // delivery the delivery record went on to mark `dead` (#7747), so
            // the two counts stay apart: `delivered` is 0 on this path by
            // construction, and there is no moment at which it becomes non-zero
            // retroactively. `failed` keeps its meaning — an enqueue that threw
            // never reached the outbox at all.
            const enqueued = deliveries.filter((d) => d.ok).length;
            // [#17610] Wake the dispatcher — see `setOutbox`.
            if (enqueued > 0) this.onDeliveriesEnqueued?.();
            return {
                notificationId, deduped: false, deliveries,
                delivered: 0, enqueued, failed: deliveries.length - enqueued,
                suppressed,
            };
        }

        const notification: Notification = {
            notificationId,
            organizationId: owned.organizationId,
            topic: input.topic,
            title: str(payload.title) ?? input.topic,
            body: str(payload.body) ?? '',
            severity: input.severity ?? 'info',
            recipients,
            // The channels that SURVIVED the availability consult — a channel
            // that answered unavailable is not advertised to the ones that did.
            // Absent stays absent: a producer that named no channels still gets
            // `undefined` here, exactly as before.
            channels: input.channels ? channels : undefined,
            actionUrl: actionUrlFor(input, payload),
            // Who caused it, projected onto the per-recipient unit so a channel
            // can materialize it without reading `sys_notification` back.
            actorId: input.actorId,
            payload: input.payload,
        };

        // Inline (P0): every channel has already answered, so `delivered` is a
        // real terminal count and nothing is left in flight.
        const { deliveries, delivered, failed } = await this.fanOut(notification, targets, input.keyedText);
        return { notificationId, deduped: false, deliveries, delivered, enqueued: 0, failed, suppressed };
    }

    /**
     * Expand an audience: every spec but the `org:` namespace with
     * `emittingOrganization` (the organization that owns the notification,
     * step 3 of {@link emit}), the `org:` namespace with
     * `producerOrganization`. When the two agree — the producer named its
     * organization, or the event row stored none — this is the single
     * resolver call it always was.
     *
     * They differ only when the producer named none and the event row stored
     * one, so `org:members` names nobody there (warned once per `org:` spec,
     * each resolved alone) and the rest is ONE resolver call: one membership
     * filter for the whole list, in audience order.
     */
    private async resolveAudience(
        audience: Audience,
        producerOrganization: string | undefined,
        emittingOrganization: string | undefined,
        callerPackageId: string | undefined,
        positionsWithinCompany: PositionsWithinCompany | undefined,
    ): Promise<string[]> {
        const from = {
            ...(callerPackageId ? { callerPackageId } : {}),
            ...(positionsWithinCompany ? { positionsWithinCompany } : {}),
        };
        if (emittingOrganization === producerOrganization) {
            return this.resolver.resolve(audience, { organizationId: producerOrganization, ...from });
        }
        const specs = Array.isArray(audience) ? audience : [audience as AudienceSpec];
        const out: string[] = [];
        for (const spec of specs.filter((s) => isOrganizationAudience(s))) {
            // A one-entry list, never the bare spec: the resolver reads a list
            // entry by entry, so an entry here is read exactly as the
            // single-call branch above reads it.
            out.push(...await this.resolver.resolve([spec], { organizationId: producerOrganization }));
        }
        out.push(...await this.resolver.resolve(
            specs.filter((s) => !isOrganizationAudience(s)),
            { organizationId: emittingOrganization, ...from },
        ));
        return [...new Set(out)];
    }

    /**
     * Split the requested channels into the ones that can actually send for
     * this tenant and the ones that answered they cannot (ruling on #17732).
     *
     * Three deliberate properties:
     *
     * 1. **A channel with no `isAvailable` is AVAILABLE.** The member is
     *    optional precisely so every channel implementation that predates it —
     *    ours and anyone else's — keeps working unchanged. Inverting this
     *    default would mute every channel that has not been updated, which is a
     *    far worse failure than the workless rows this exists to stop.
     *    `channel-availability.test.ts` pins it from both sides.
     * 2. **An UNREGISTERED channel is not answered here.** It has no
     *    implementation to ask, so this consult cannot reach it and its absence
     *    is ⛔ NOT a suppression: `suppressed_channels` answers "why can this
     *    TENANT not send", and an unregistered channel is a composition fact.
     *    Both fan-out paths refuse it instead, reporting one failed
     *    {@link DeliveryOutcome} per `(recipient × channel)` and writing no
     *    delivery row at all — inline in {@link MessagingService.fanOut}, on the
     *    durable path in {@link MessagingService.enqueueDeliveries} (#18050).
     * 3. **A throw is AVAILABLE.** Fail-open, matching the preference filter one
     *    step down: a broken probe must degrade into today's behaviour, never
     *    into a silent notification outage. Logged at `warn` — the degradation
     *    is functional and self-announcing (the delivery still happens), not a
     *    durability loss.
     *
     * Called once per channel per emit. ⛔ No cache: the probe is answered from
     * in-memory composition state, and a tick-scoped cache here would serve a
     * stale answer straight through a live settings change.
     */
    private async resolveChannelAvailability(
        requested: readonly string[],
        organizationId: string | undefined,
    ): Promise<{ available: string[]; suppressed: ChannelSuppression[] }> {
        const available: string[] = [];
        const suppressed: ChannelSuppression[] = [];
        for (const id of requested) {
            const channel = this.getChannel(id);
            if (!channel?.isAvailable) {
                available.push(id);
                continue;
            }
            let answer: ChannelAvailability;
            try {
                answer = await channel.isAvailable(this.ctx, { organizationId });
            } catch (err) {
                this.ctx.logger.warn(
                    `[messaging] channel '${id}' availability probe threw (${(err as Error)?.message ?? String(err)}); ` +
                    `treating it as available and fanning out as before`,
                );
                available.push(id);
                continue;
            }
            if (answer.available) available.push(id);
            else suppressed.push({ channel: id, reason: answer.reason });
        }
        return { available, suppressed };
    }

    /**
     * Drop each `(recipient × channel)` pair whose channel answers, through
     * {@link MessagingChannel.reachableRecipients}, that it cannot address that
     * recipient, and every target left with no channel. Asked once per
     * channel per emit, with every recipient still on it. A probe that throws
     * keeps every recipient (fail-open, said at `warn`): the channel's own
     * `send()` answers an unaddressable recipient then.
     */
    private async dropUnreachable(targets: PreferenceTarget[], organizationId: string | undefined): Promise<PreferenceTarget[]> {
        const asked = new Map<string, Set<string>>();
        for (const { recipient, channels } of targets) {
            for (const id of channels) {
                if (!this.getChannel(id)?.reachableRecipients) continue;
                let set = asked.get(id);
                if (!set) asked.set(id, (set = new Set()));
                set.add(recipient);
            }
        }
        const unreachable = new Map<string, Set<string>>();
        for (const [id, recipients] of asked) {
            const channel = this.getChannel(id);
            let reachable: ReadonlySet<string>;
            try {
                reachable = await channel!.reachableRecipients!(this.ctx, { organizationId, recipients: [...recipients] });
            } catch (err) {
                this.ctx.logger.warn(
                    `[messaging] channel '${id}' recipient probe threw (${(err as Error)?.message ?? String(err)}); ` +
                    'fanning out to every recipient as before',
                );
                continue;
            }
            const out = [...recipients].filter((r) => !reachable.has(r));
            if (out.length > 0) unreachable.set(id, new Set(out));
        }
        if (unreachable.size === 0) return targets;
        return targets
            .map((t) => ({ ...t, channels: t.channels.filter((c) => !unreachable.get(c)?.has(t.recipient)) }))
            .filter((t) => t.channels.length > 0);
    }

    /**
     * Enqueue one `pending` delivery row per `(channel × recipient)`. The
     * dispatcher does the actual send + retry; here `ok` means "accepted for
     * delivery" (enqueued), not yet delivered — progress is observable on the
     * `sys_notification_delivery` row.
     *
     * ## An UNREGISTERED channel is refused here, not enqueued (#18050)
     *
     * A channel nobody registered has no transport to reach, so a row written
     * for it is a row the dispatcher can only dead-letter on attempt ONE —
     * `processRow` / `processDigestGroup` both ack `dead: true` the moment
     * `getChannel()` answers nothing. Writing it costs an insert, a claim, an
     * update and a retained terminal row per recipient, to record a fact known
     * before the first write.
     *
     * The refusal is reported as the SAME failed {@link DeliveryOutcome} the
     * inline path already produces for this case, so "nothing was sent and here
     * is why" has one shape on both paths and the caller's `failed` count keeps
     * its meaning.
     *
     * ⛔ NOT folded into `sys_notification.suppressed_channels`. That vocabulary
     * answers "why can this TENANT not send on this channel" — a per-tenant
     * configuration fact an operator filters and reports on. An unregistered
     * channel is a COMPOSITION fact: identical for every tenant in the process,
     * and fixed by mounting the channel, not by configuring the tenant.
     * Recording it there would make a per-tenant report assert a
     * deployment-wide misconfiguration.
     */
    private async enqueueDeliveries(
        outbox: INotificationOutbox,
        notificationId: string,
        targets: PreferenceTarget[],
        input: EmitInput,
        payload: Record<string, unknown>,
    ): Promise<DeliveryOutcome[]> {
        // Snapshot the rendered content onto each delivery so a later event edit
        // can't rewrite an in-flight send.
        //
        // [#24978] `keyedText` is a name this snapshot RESERVES, the way it
        // already owns `title` / `body` / `severity` / `actionUrl` / `actorId`:
        // it carries `EmitInput.keyedText` and nothing else, so a producer's
        // free-form payload member of that name is dropped here and can never
        // be rendered as keys. Present only when the emit keyed its text — the
        // literal-only snapshot is byte-for-byte what it was before.
        const { keyedText: _reserved, ...producerPayload } = payload;
        const deliveryPayload = {
            ...producerPayload,
            ...(input.keyedText ? { keyedText: input.keyedText } : {}),
            title: str(payload.title) ?? input.topic,
            body: str(payload.body) ?? '',
            severity: input.severity ?? 'info',
            actionUrl: actionUrlFor(input, payload),
            // Snapshot the actor too: the dispatcher reads it back in
            // `processRow` rather than re-reading `sys_notification`, which
            // would cost a read per delivery and break the snapshot rule above.
            actorId: input.actorId,
        };
        const deliveries: DeliveryOutcome[] = [];
        // [#18050] Counted, not logged in place: an emit to a 500-recipient
        // audience would otherwise print 500 identical lines for one missing
        // channel. Said ONCE per channel below, with the volume it refused —
        // which is the number an operator needs to size the misconfiguration.
        const refused = new Map<string, number>();
        // [#18050] One mount answer per CHANNEL per emit, not one per
        // `(recipient × channel)` pair: a lazy provider (see
        // {@link MessagingService.registerChannelProvider}) is a closure call,
        // and asking it 500 times for one audience would also let one emit
        // report a channel as both refused and enqueued — which is exactly the
        // ambiguity the once-per-channel refusal count below exists to remove.
        const mounted = new Map<string, boolean>();
        // [#25194] Which recipients are a user's id, read once per emit: the
        // row's `recipient_user_id`, which titles it by the person.
        const users = await this.userRecipients(targets.map((t) => t.recipient));
        // [#46524] `emit` wrote this event a moment ago under an id of its own (a
        // dedup hit returned before here), so no delivery of it is stored yet:
        // the first one to each `(recipient, channel)` needs no look before its
        // insert. A repeated pair is looked up as always, because not every
        // driver enforces the unique index behind it.
        const written = new Set<string>();
        const enqueue = (delivery: EnqueueDeliveryInput): Promise<string> => {
            const pair = JSON.stringify([delivery.recipientId, delivery.channel]);
            const first = !written.has(pair);
            written.add(pair);
            const direct = outbox as INotificationOutbox & Partial<NewDeliveryOutbox>;
            return first && direct.enqueueNew ? direct.enqueueNew(delivery) : outbox.enqueue(delivery);
        };
        const isMounted = (id: string): boolean => {
            let answer = mounted.get(id);
            if (answer === undefined) {
                answer = this.getChannel(id) !== undefined;
                mounted.set(id, answer);
            }
            return answer;
        };
        for (const { recipient, channels, notBefore, digest } of targets) {
            for (const channel of channels) {
                if (!isMounted(channel)) {
                    refused.set(channel, (refused.get(channel) ?? 0) + 1);
                    deliveries.push({
                        channel,
                        recipient,
                        ok: false,
                        error: `channel '${channel}' not registered`,
                    });
                    continue;
                }
                try {
                    const id = await enqueue({
                        notificationId,
                        recipientId: recipient,
                        recipientUserId: users.has(recipient) ? recipient : undefined,
                        channel,
                        topic: input.topic,
                        payload: deliveryPayload,
                        organizationId: input.organizationId,
                        // Quiet-hours / digest deferral (P3b): the dispatcher won't
                        // claim this row until `notBefore`. Absent ⇒ immediate.
                        notBefore,
                        // P3b-2: tag batched deliveries so the dispatcher collapses
                        // a `(recipient, channel, window)` group into one message.
                        digestKey: digest ? `${recipient}|${channel}|${digest.window}` : undefined,
                    });
                    deliveries.push({ channel, recipient, ok: true, externalId: id });
                } catch (err) {
                    deliveries.push({ channel, recipient, ok: false, error: (err as Error)?.message ?? String(err) });
                }
            }
        }
        for (const [channel, count] of refused) {
            this.ctx.logger.warn(
                `[messaging] emit: channel '${channel}' is not registered; refused ${count} ` +
                `delivery row(s) the dispatcher could only dead-letter. Register the channel ` +
                `(or drop it from this notify's channel list) — nothing was sent on it.`,
            );
        }
        return deliveries;
    }

    /**
     * [#25194] The recipients that are a `sys_user` id, in ONE read per emit.
     *
     * A resolved recipient is a user id or an address kept verbatim (an email
     * no user holds, a phone number), and only the store can tell which: a
     * bare spec passes through `RecipientResolver` unchecked. The answer stamps
     * the delivery row's `recipient_user_id`, which the outbox writes past the
     * engine's reference check (system context), so it is stamped only for an
     * id this read found.
     *
     * The read is display-only: the row's title falls back to `recipient_id`
     * without it, and no delivery is routed by it. So a failed read is a
     * `warn` and an empty answer, never a failed emit.
     */
    private async userRecipients(recipients: readonly string[]): Promise<ReadonlySet<string>> {
        const data = this.ctx.getData?.();
        const ids = [...new Set(recipients)];
        if (!data || ids.length === 0) return new Set();
        try {
            // The explicit system opt-in — see FAN_OUT_SYSTEM_CONTEXT: a
            // directory read on the recipients' behalf whose only use is the id.
            const rows = await data.find(
                USER_OBJECT,
                { where: { id: { $in: ids } }, fields: ['id'], limit: ids.length },
                { context: FAN_OUT_SYSTEM_CONTEXT },
            );
            return new Set((rows ?? []).map((r: any) => String(r?.id ?? '')).filter(Boolean));
        } catch (err) {
            this.ctx.logger.warn(
                `[messaging] emit: the '${USER_OBJECT}' read for ${ids.length} recipient(s) failed ` +
                `(${(err as Error)?.message ?? String(err)}); their delivery rows name no recipient user ` +
                `and are titled by the raw recipient`,
            );
            return new Set();
        }
    }

    /** Find an existing event id by its dedup key, tolerating lookup failure. */
    private async findEventByDedupKey(data: IDataEngine, dedupKey: string): Promise<string | undefined> {
        try {
            // The explicit system opt-in — see FAN_OUT_SYSTEM_CONTEXT. The id it
            // finds is the one `emit()` answers for a key the emitter named.
            const row = await data.findOne(NOTIFICATION_EVENT_OBJECT, {
                where: { dedup_key: dedupKey },
                fields: ['id'],
            }, { context: FAN_OUT_SYSTEM_CONTEXT });
            const id = row?.id;
            return id != null && String(id).length > 0 ? String(id) : undefined;
        } catch (err) {
            this.ctx.logger.warn(`[messaging] dedup lookup failed (${(err as Error).message}); proceeding`);
            return undefined;
        }
    }

    /**
     * Persist the L2 event and return its id, with the organization the stored
     * row carries (#23284) — the producer's, or the one the engine stamped on a
     * system write that carried none. With no data layer (minimal/test stacks)
     * we warn and synthesize an id so fan-out can still be exercised.
     */
    private async writeEvent(
        data: IDataEngine | undefined,
        input: EmitInput,
        suppressed: readonly ChannelSuppression[],
    ): Promise<{ id: string; organizationId?: string }> {
        if (!data) {
            this.ctx.logger.warn('[messaging] no data engine registered; event not persisted');
            return { id: `evt_${Math.random().toString(36).slice(2)}` };
        }
        const row: Record<string, unknown> = {
            topic: input.topic,
            payload: input.payload ?? null,
            severity: input.severity ?? 'info',
            dedup_key: input.dedupKey ?? null,
            // Normalize empty strings to null so the (source_object, source_id)
            // index keys on real ids, never '' (producers may pass a bare object
            // with no id — e.g. a comment thread_id with no record part).
            source_object: str(input.source?.object) ?? null,
            source_id: str(input.source?.id) ?? null,
            actor_id: input.actorId ?? null,
            organization_id: input.organizationId ?? null,
            created_at: this.now(),
        };
        // [#17732] The channels fan-out will not even attempt, and why —
        // present ONLY when there is something to say.
        //
        // ⛔ Not `suppressed_channels: … ?? null` alongside the keys above. An
        // insert names its columns, and naming a NEW one on EVERY emit makes
        // every emit depend on every `sys_notification` schema in the world
        // already carrying it: a stack whose object predates this column gets
        // `INVALID_FIELD: Unknown field 'suppressed_channels'` and loses the
        // whole notification — to record that nothing was suppressed. Written
        // this way the common path's column set is byte-for-byte what it was
        // before this change, and the column appears exactly when it carries
        // information. The pin is in `channel-availability.test.ts`.
        if (suppressed.length > 0) {
            row.suppressed_channels = suppressed.map((s) => ({ ...s }));
        }
        // The explicit system opt-in — see FAN_OUT_SYSTEM_CONTEXT. Under it the
        // engine no longer checks that `actor_id` names a user, so the producer
        // keeps that refusal (see assertActorReferenceResolves).
        await assertActorReferenceResolves(data, NOTIFICATION_EVENT_OBJECT, row.actor_id);
        const insert = () => data.insert(NOTIFICATION_EVENT_OBJECT, row, { context: FAN_OUT_SYSTEM_CONTEXT });
        // `emit()` goes on when the unique key refuses this row, and a caller's
        // open transaction must be able to: PostgreSQL ends a transaction on a
        // refused statement, and the caller's own rows with it. Hence the
        // savepoint, around this one insert and nothing of the fan-out.
        // Without a key nothing is raced for.
        const created = input.dedupKey ? await runInSavepoint(data, insert) : await insert();
        const id = Array.isArray(created) ? created[0]?.id : created?.id ?? created;
        const stored: unknown = Array.isArray(created) ? created[0] : created;
        const organizationId = stored !== null && typeof stored === 'object'
            ? str((stored as Record<string, unknown>).organization_id)
            : undefined;
        return {
            id: id != null ? String(id) : `evt_${Math.random().toString(36).slice(2)}`,
            ...(organizationId !== undefined ? { organizationId } : {}),
        };
    }

    /**
     * Fan a notification out to each recipient's accepted channels. Each
     * `(recipient, channel)` pair becomes one `send()` call. An unregistered
     * channel, or a channel that throws, is reported as a failed delivery — it
     * never aborts the rest of the fan-out.
     */
    private async fanOut(
        notification: Notification,
        targets: PreferenceTarget[],
        keyedText?: NotificationTextKeys,
    ): Promise<{ deliveries: DeliveryOutcome[]; delivered: number; failed: number }> {
        const deliveries: DeliveryOutcome[] = [];

        for (const { recipient, channels } of targets) {
            // [#24978] The recipient's own text, rendered once for all of their
            // channels — so one notification cannot reach one person in two
            // languages. A literal-only emit hands every channel the very
            // object it always did.
            const unit = keyedText
                ? await this.renderedFor(notification, recipient, keyedText)
                : notification;
            for (const channelId of channels) {
                const channel = this.getChannel(channelId);
                if (!channel) {
                    deliveries.push({
                        channel: channelId,
                        recipient,
                        ok: false,
                        error: `channel '${channelId}' not registered`,
                    });
                    this.ctx.logger.warn(`[messaging] emit: channel '${channelId}' not registered`);
                    continue;
                }
                try {
                    const result = await channel.send(this.ctx, { notification: unit, channel: channelId, recipient });
                    deliveries.push({
                        channel: channelId,
                        recipient,
                        ok: result.ok,
                        externalId: result.externalId,
                        error: result.error,
                    });
                } catch (err) {
                    deliveries.push({
                        channel: channelId,
                        recipient,
                        ok: false,
                        error: (err as Error)?.message ?? String(err),
                    });
                }
            }
        }

        const delivered = deliveries.filter((d) => d.ok).length;
        return { deliveries, delivered, failed: deliveries.length - delivered };
    }

    /**
     * [#24978] `notification` with its title and body rendered from `keys` in
     * `recipient`'s language, each member falling back to the literal, and
     * `keys` on it as `keyedText` (#32240). With no renderer composed, the
     * literal text — said once, because a producer that keyed its text is
     * then reaching every recipient in the language it emitted in.
     */
    private async renderedFor(
        notification: Notification,
        recipient: string,
        keys: NotificationTextKeys,
    ): Promise<Notification> {
        const renderer = this.ctx.textRenderer;
        if (!renderer) {
            if (!this.keyedTextWithoutRendererAnnounced) {
                this.keyedTextWithoutRendererAnnounced = true;
                this.ctx.logger.warn(
                    '[messaging] emit: keyed notification text arrived at a messaging service composed without a ' +
                    'text renderer; recipients get the literal title/body. Compose MessagingServiceContext.textRenderer ' +
                    '(MessagingServicePlugin does) to render it in each recipient\'s language.',
                );
            }
            // [#32240] The keys ride on even unrendered: a channel that stores
            // the text keeps them, so a reader can still read it in their language.
            return { ...notification, keyedText: keys };
        }
        const text = await renderer.renderFor(
            recipient,
            keys,
            { title: notification.title, body: notification.body },
            notification.organizationId,
        );
        // [#32240] The keys the text was rendered from travel with it — the
        // inline path's only carrier, since `payload` is the producer's own.
        return { ...notification, title: text.title, body: text.body, keyedText: keys };
    }
}

/** Coerce a payload value to a non-empty string, else `undefined`. */
function str(v: unknown): string | undefined {
    if (v == null) return undefined;
    const s = String(v);
    return s.length > 0 ? s : undefined;
}

/**
 * The deep-link the in-app materialization should carry. An explicit
 * `payload.url`/`payload.actionUrl` wins; otherwise, when the emit names a
 * `source` record, synthesize an app-relative `/{object}/{id}` link so the
 * materialization is self-sufficient for navigation (the bell no longer has the
 * L2 event's `source_object/source_id` to fall back on — ADR-0030 L5). Returns
 * `undefined` when there is nothing to link to.
 */
function actionUrlFor(input: EmitInput, payload: Record<string, unknown>): string | undefined {
    const explicit = str(payload.url) ?? str(payload.actionUrl);
    if (explicit) return explicit;
    const obj = str(input.source?.object);
    const id = str(input.source?.id);
    return obj && id ? `/${obj}/${id}` : undefined;
}
