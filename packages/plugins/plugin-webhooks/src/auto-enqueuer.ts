// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createHash } from 'node:crypto';
import type { IDataEngine, IRealtimeService, RealtimeEventPayload } from '@objectstack/spec/contracts';
import type { WebhookTriggerType } from '@objectstack/spec/automation';
import { HttpDelivery, type EnqueueHttpInput } from '@objectstack/service-messaging';
import { METADATA_ACTIVATION_TABLE, omitInternalFieldsFromWriteResponse } from '@objectstack/core';
import {
    WEBHOOK_SECRET_FIELD,
    WEBHOOK_SECRET_REFUSAL_CODE,
    WEBHOOK_SECRET_REFUSAL_STATUS,
    onCryptoProviderChange,
    readLegacySecret,
    resolveWebhookSecret,
    splitWebhookSecret,
} from './webhook-secret.js';
import {
    WEBHOOK_HEADERS_FIELD,
    readLegacyHeaders,
    resolveWebhookHeaders,
    splitWebhookHeaders,
} from './webhook-headers.js';
import {
    WebhookLegacyCleartextError,
    type LegacyDefinitionCredentialKey,
} from './webhook-legacy-cleartext.js';
import { undeliveredObjectReason } from './webhook-target-gate.js';
import { isPlatformObject, liveObjectSchema, platformRestriction } from './webhook-platform-objects.js';
import {
    declaredWebhookActivationPath,
    declaredWebhookAddressOfRefId,
    declaredWebhookRefId,
    type DeclaredWebhook,
    type DeclaredWebhookReader,
} from './declared-webhooks.js';
import {
    COMPANY_OBJECT,
    OwningCompanyNames,
    WEBHOOK_COMPANY_FIELD,
    eventOwningCompanyId,
} from './webhook-owning-company.js';
import { WEBHOOK_RECORD_READ_WAIT_MS, WebhookRecordRate, answeredWithin } from './webhook-record-rate.js';

/**
 * [#21913] The execution context the subscription cache refresh
 * ({@link AutoEnqueuer.refresh}) reads `sys_webhook` under: the explicit system
 * opt-in. It is the platform reading its own delivery configuration on a boot
 * and timer path that has no caller, so it may not rely on a missing principal
 * to pass the security middleware's principal-less hand-off, which ADR-0096 D5
 * closes.
 */
const SYSTEM_CTX = { isSystem: true } as const;

/** `sys_http_delivery.dedup_key`'s declared bound: the `(source, dedup_key)` unique index's key part (191). */
const DEDUP_KEY_MAX = (HttpDelivery.fields.dedup_key as { maxLength?: number }).maxLength ?? 191;

/** The prefix of a digested dedup key: never the start of a row id or of `declared:`, so it meets no plain key. */
export const WEBHOOK_DEDUP_DIGEST_PREFIX = 'sha256:';

/**
 * [#31699] A webhook delivery's `dedup_key`: `<subscription id>:<event id>`,
 * as it always was, while that fits the column; past the cap, a fixed-length
 * digest of exactly that string. A declared webhook's subscription id names its
 * package (`declared:PKG/NAME`), so a long name of a long package can pass the
 * index-bound cap that `declared:NAME` met; the digest keeps such a delivery
 * at-most-once (the same subscription and event give the same key on any node)
 * instead of failing the insert. A key that fits is never digested, so no key
 * that fitted before moves.
 */
export function webhookDedupKey(subscriptionId: string, eventId: string): string {
    const key = `${subscriptionId}:${eventId}`;
    return key.length <= DEDUP_KEY_MAX
        ? key
        : `${WEBHOOK_DEDUP_DIGEST_PREFIX}${createHash('sha256').update(key).digest('hex')}`;
}

/**
 * The authored trigger vocabulary, taken from the spec rather than restated
 * here — this file both validates authored triggers and maps events onto them,
 * so a locally-spelled union would be a second contract free to drift from the
 * one authors are validated against.
 */
type WebhookTrigger = WebhookTriggerType;

/**
 * Enqueue callback into the shared `service-messaging` HTTP outbox (ADR-0018 M3).
 * The plugin supplies one bound to `messaging.enqueueHttp(...)`; webhooks no
 * longer own a delivery outbox/dispatcher — they share the generic substrate.
 *
 * [#8069] It MUST be `MessagingService.enqueueHttp`, not `IHttpOutbox.enqueue`.
 * The enqueuer now emits two kinds of input through this one door — an ordinary
 * delivery, and a PARKED event whose subscription lost its credentials — and
 * only the messaging seam routes the second to `recordUndeliverable()`. Wired
 * to the raw outbox instead, the parked input is refused at the delivery door
 * (correctly — the alternative is a `pending` unsigned row) and the durable
 * record is lost; {@link AutoEnqueuer} reports that at `error` rather than
 * letting it pass as an ordinary enqueue failure.
 */
export type HttpEnqueueFn = (input: EnqueueHttpInput) => Promise<string>;

/**
 * Which encrypted credential a drop is about, and the words its report needs.
 *
 * Parameterised rather than duplicated because the two reports differ only in
 * the noun and the consequence clause — everything an `error` owes (the
 * consequence, concretely, and the fix) is identical, and a second hand-written
 * copy is how one of them drifts into being less actionable than the other.
 */
interface DropReason {
    /** Column the value lives in — travels in the ADR-0112 meta. */
    field: string;
    /** How the credential is named in prose. */
    noun: string;
    /** Indefinite form for "webhook X holds …". */
    article: string;
    /** What delivering anyway would mean — the harm being refused. */
    ratherThan: string;
}

const SIGNING_SECRET_CREDENTIAL: DropReason = {
    field: WEBHOOK_SECRET_FIELD,
    noun: 'signing secret',
    article: 'an encrypted signing secret',
    ratherThan: 'delivered unsigned',
};

const CUSTOM_HEADERS_CREDENTIAL: DropReason = {
    field: WEBHOOK_HEADERS_FIELD,
    noun: 'custom header map',
    article: 'encrypted custom headers',
    ratherThan: 'delivered without the headers it was authored with',
};

/**
 * The HTTP methods a webhook may no longer deliver with, upper-cased.
 *
 * `GET` left both authoring surfaces (the spec's `WebhookSchema.method` and the
 * `sys_webhook` `method` select — ADR-0049 enforce-or-remove): every delivery
 * sends the event envelope as its request body and a GET carries none, so no
 * GET webhook ever delivered. A row stored with `get` before the option left
 * still loads, and is PARKED here rather than dispatched.
 */
const RETIRED_WEBHOOK_METHODS: ReadonlySet<string> = new Set(['GET']);

/**
 * The ADR-0112 pair a retired-method park carries: the standard-catalog
 * member for "this row content is not acceptable", judged at delivery — the
 * pair `webhook-legacy-cleartext.ts` carries on its own delivery door. (The
 * save door refusing the same value is the engine's record validator, which
 * answers with its own code.) A standard-catalog code needs no ledger row.
 */
const RETIRED_METHOD_PARK_CODE = 'VALIDATION_ERROR';
const RETIRED_METHOD_PARK_STATUS = 400;

/**
 * [#8069 park path] The reason a subscription whose stored method is retired
 * is parked with, or `undefined` for a deliverable method. It names the method
 * and the fix, and says the method is left as stored: converting it would
 * start sending another method to an endpoint the administrator configured
 * for GET, so no conversion is made, here or anywhere.
 */
function retiredMethodParkReason(name: string, method: string): string | undefined {
    if (!RETIRED_WEBHOOK_METHODS.has(method)) return undefined;
    return (
        `[${RETIRED_METHOD_PARK_CODE}/${RETIRED_METHOD_PARK_STATUS}] webhook '${name}' is stored with HTTP method `
        + `${method}, which a webhook can no longer use: every delivery sends the event as its request body and a `
        + `${method} request carries none, so this event was NOT delivered — recorded here rather than sent. `
        + 'This row was never sent and cannot be redelivered. The stored method is left exactly as it is: it is '
        + 'never converted, because sending another method to an endpoint configured for '
        + `${method} would be a different request. Fix: edit the webhook and set its method to POST, PUT, PATCH `
        + 'or DELETE, whichever the endpoint accepts a body on; the subscription re-arms at the next periodic '
        + 'refresh, and later events are delivered normally.'
    );
}

/** The shortest time between two rows of {@link AutoEnqueuer.recordUnattributed} for one webhook and one object. */
const UNATTRIBUTED_ROW_EVERY_MS = 60 * 60_000;

/** The reason on the row of a bulk change that names no organization, for a webhook that belongs to one. */
function unattributedReason(webhook: string, object: string): string {
    return (
        `Not sent: a bulk change of '${object}' did not say which organization it belongs to, and webhook '${webhook}' `
        + "belongs to one. Such a change is not sent, because its records may be another organization's. This row cannot "
        + 'be redelivered. More changes of this kind within the hour are not listed. If the receiver has to stay in step '
        + `with '${object}', let it read the records again. The bulk changes of a scheduled flow are sent when the flow `
        + 'names its organization.'
    );
}

/**
 * Optional logger interface (subset of console / kernel logger).
 */
interface OptionalLogger {
    info?(msg: string, meta?: unknown): void;
    /**
     * The GUARANTEED fallback channel (#9754). `error` stays optional — hosts do
     * inject reduced sinks — so `warn` is where a durability report lands when
     * `error` is absent, and a fallback that may itself be missing is not a
     * fallback. Call sites keep the `logger?.warn?.(…)` spelling as the backstop
     * for hosts the TYPE cannot reach; `SweepLogger` in plugin-email's
     * `outbox-sweep.ts` carries the full reasoning and the measurement.
     */
    warn(msg: string, meta?: unknown): void;
    debug?(msg: string, meta?: unknown): void;
    error?(msg: string, err?: unknown, meta?: unknown): void;
}

/**
 * Per-row subscription cached in memory. Mirrors a subset of the
 * `sys_webhook` object — only what the auto-enqueuer needs to match an
 * event and build an `EnqueueInput`.
 */
interface CachedSubscription {
    id: string;
    name: string;
    objectName: string | undefined; // empty = matches every app object
    triggers: Set<WebhookTrigger>;
    url: string;
    method?: string;
    headers?: Record<string, string>;
    secret?: string;
    timeoutMs?: number;
    /**
     * [#13546] The subscription's own organization — `sys_webhook` is
     * organization-scoped (#8554), so each row carries the tenant that authored
     * it. Stamped onto every delivery row this subscription produces
     * (`EnqueueHttpInput.organizationId`), which is what makes the
     * cross-organization wall on `redeliver()` (#10740) actually exclude other
     * tenants' rows: a row enqueued without it lands `organization_id = NULL`,
     * a row of no organization that no tenant-scoped read reaches (ADR-0131
     * D8 retired the driver's NULL arm). There is no
     * request context to read here — the enqueuer runs fire-and-forget off the
     * write path — so the subscription row is the one honest source. Absent
     * when the row itself carries no organization (a `single`-posture install):
     * the delivery then lands NULL, which is honest for a subscription that
     * belongs to no organization. Threaded, never fabricated (#11303's rule).
     *
     * [#13566] ALSO the subscription half of the organization MATCH — compared
     * against the organization the producer stamps on the event
     * (`DataEvent.organizationId`, #14970; `BulkDataEvent.organizationId`,
     * #15225 / #15813) before anything is enqueued. See
     * {@link AutoEnqueuer.admitsOrganization} for the matrix; the short form
     * is that a subscription with no organization ownership does not receive
     * an organization-walled event, and a subscription with one receives only
     * its own organization's.
     */
    organizationId?: string;
    /**
     * [ADR-0131 D2/D9] Set on every DECLARED webhook, under every posture. A
     * declared webhook is the application's, not one organization's, so it has
     * no `organizationId` of its own, and the org-less refusal below would make
     * it receive nothing on any posture where events carry an organization
     * (every one, since D9). Deployment-wide, it receives every organization's
     * events and each delivery row is stamped with the EVENT's organization,
     * so its delivery history is walled like any other organization-stamped
     * row. Under `single` that is what the 18.0 seeded copy did; under `group`
     * and `isolated` it is the epic's ruling A on the walled shape of a
     * declared webhook (record 6278609968 on #24580). Its one switch is the
     * deployment-level activation-ledger row, operator-gated under a wall.
     */
    deploymentWide?: boolean;
    /**
     * [#40712] The `sys_webhook` row this subscription was read from, set on
     * the row-refresh path only, and written to every delivery it produces
     * (`EnqueueHttpInput.webhookId` → `sys_http_delivery.webhook_id`, the
     * lookup the webhook's record page lists its deliveries through). Absent
     * on a declared webhook, which has no row: its `id` is the `declared:…`
     * slot, and its deliveries carry no link.
     */
    webhookId?: string;
    /**
     * [#44090] The one company this subscription is limited to
     * (`sys_webhook.record_company_id`): it matches a record of exactly that company
     * (`DataEvent.owningCompanyId`). Absent: every record. A bulk event names no
     * company, so a limited subscription never matches one. A declared webhook
     * has none, because a company's id differs per database.
     */
    companyId?: string;
    /**
     * [#8069] Set when a credential this subscription needs could not be
     * recovered, or [#34098] when the stored `sys_webhook` row carries the
     * retired HTTP method GET (`retiredMethodParkReason`); the text names which.
     * The subscription stays CACHED — that is the change — but every
     * event it matches is written to `sys_http_delivery` as a parked `dead` row
     * carrying this text, instead of being discarded with nothing to find.
     *
     * Before this, `attachCredentials` returning false removed the row from the
     * cache entirely, so matching events found no subscription and vanished:
     * fail-closed and correct, but leaving an operator with a log line (#8043)
     * and no durable trace. A parked subscription is still fail-closed —
     * {@link secret} and {@link headers} stay unset, so nothing can be sent —
     * it is merely no longer silent.
     */
    parkedReason?: string;
}

export interface AutoEnqueuerOptions {
    /**
     * Object name holding webhook subscriptions. Defaults to `sys_webhook`,
     * the platform-objects schema authored in apps.
     */
    subscriptionsObject?: string;

    /**
     * Periodic full-cache refresh interval (ms). Belt-and-braces in case
     * the subscription-change event is missed. Default 60s.
     */
    refreshIntervalMs?: number;

    /**
     * [ADR-0131 D2/D6] The declared webhooks (`defineStack({ webhooks })`),
     * read from the registry with their activation-ledger switch resolved.
     * Each one switched on is a subscription of its own, beside the
     * `sys_webhook` rows — see `declared-webhooks.ts` for how a row holding a
     * declared name is read. Absent: rows only.
     */
    declaredWebhooks?: DeclaredWebhookReader;

    logger?: OptionalLogger;
}

/**
 * Bridge between `IRealtimeService` (`data.record.*` events emitted by
 * the engine) and `IWebhookOutbox` (durable delivery rows the dispatcher
 * picks up).
 *
 * ## Why a separate class
 * Keeps `WebhookOutboxPlugin` lean: the plugin wires services, this
 * class owns the runtime fan-out logic + subscription cache.
 *
 * ## Hot path
 * Every `engine.insert/update/delete` fires a `data.record.*` event.
 * The handler:
 *   1. Looks up matching subscriptions in an in-memory `Map<object, sub[]>`
 *      — O(1) per event, no DB hit on the write path.
 *   2. [#13566] Compares each candidate's own organization with the one the
 *      producer stamped on the event — one equality per candidate, no
 *      lookup (see {@link admitsOrganization}). On a walled deployment this
 *      is what keeps organization A's record events out of organization B's
 *      webhook endpoints.
 *   3. Calls `outbox.enqueue()` fire-and-forget for each match. The
 *      enqueue itself is a single INSERT, which runs *after* the user's
 *      request has already returned.
 *      One webhook sends a bounded number of notices about one record: past it
 *      the notice is recorded with its reason and not sent
 *      (`webhook-record-rate.ts`).
 *
 * [#44090] A record of a company is sent with that company's name, read once and
 * then held in memory (`webhook-owning-company.ts`); an enqueue waits for that
 * read, the write does not.
 *
 * An event on `sys_http_delivery` or on the subscriptions object stops before
 * step 1: a delivery never triggers another delivery
 * (`webhook-target-gate.ts`, whose write gate refuses such a webhook at save).
 *
 * An event on a platform object reaches only the subscriptions that name that
 * object, without what the platform restricts of it; a subscription with no
 * object receives the events of app objects (`webhook-platform-objects.ts`).
 *
 * Cost on the write path: one synchronous Map lookup (~microseconds), one
 * schema lookup in memory, and one string comparison per candidate subscription.
 *
 * ## Cache freshness
 * The cache is rebuilt:
 *   1. Once on `start()`.
 *   2. On every `data.record.{created,updated,deleted}` event whose
 *      object is `sys_webhook` (self-healing — when a user toggles a
 *      webhook, the handler refreshes the cache before returning).
 *   3. Periodically (default 60s) as belt-and-braces.
 *
 * For multi-node clusters this is *eventually consistent* — node B may
 * not see node A's edit for up to one cycle. That's acceptable for
 * webhook configuration changes (humans don't expect millisecond
 * propagation) and matches Hasura's behaviour.
 *
 * ## Determinism
 * `eventId` is computed from `${object}:${recordId}:${type}:${timestamp}`
 * so the outbox dedup index catches duplicates that could arise from
 * upstream replay or buggy producers — and is stable across nodes.
 *
 * An aggregate `data.records.*` event (#4639) has no record to key on, so it
 * dedups on the producer's event uuid instead: two predicate sweeps in the
 * same millisecond are genuinely different events and must not collapse into
 * one delivery, which a timestamp-based key would do.
 */
export class AutoEnqueuer {
    private readonly subscriptions = new Map<string, CachedSubscription[]>();
    private readonly subscriptionsObject: string;
    private readonly refreshIntervalMs: number;
    /**
     * Optional, and deliberately NOT defaulted to `{}` (#10556).
     *
     * `OptionalLogger` guarantees a `warn` channel under #9754, so `{}` stopped being a
     * legal value of the type — which is the gate working: an empty object is a
     * sink that declares it can report and then discards everything. The repair
     * is to say what is TRUE — there may be no logger at all — rather than to
     * mint a sink that lies. Runtime behaviour is unchanged in both directions:
     * absent logger and `{}` both printed nothing before, and print nothing now.
     *
     * ⛔ What this deliberately does NOT decide: whether an absent host sink should
     * instead default to a `console`-backed one. That is the open design call the
     * #9754 ledger records against `plugin-security`'s `= {}` field, and it is a
     * maintainer decision — not something to settle here to make a checker green.
     */
    private readonly logger?: OptionalLogger;
    private subId: string | undefined;
    private subIdSelfHeal: string | undefined;
    private refreshTimer: ReturnType<typeof setInterval> | undefined;
    private running = false;
    /** When each webhook last got a row of {@link recordUnattributed}, per object. Monotonic; gone on a restart. */
    private readonly unattributedAt = new Map<string, Map<string, number>>();
    private refreshing: Promise<void> | undefined;
    /** The one read that follows the running one, see {@link refreshAfterChange}. */
    private refreshingNext: Promise<void> | undefined;
    /** [#8022] Detach for the engine's crypto-registration listener. */
    private unbindCryptoListener: (() => void) | undefined;
    /**
     * [#8022] Webhook ids currently dropped for an unresolvable credential —
     * the signing key (#7799) or, since #7986, the custom header map. ONE set
     * for both on purpose: a subscription is either armed or dropped, so a
     * per-credential ledger would let a row already silenced for its key report
     * loudly again for its headers on the very next refresh.
     * Held so the loud first report is said ONCE per outage (AGENTS.md
     * "Degradation log levels": *say it once, at the first degradation*) and
     * again if the same webhook breaks after recovering — not once per row per
     * refresh, forever.
     */
    private readonly droppedForSecret = new Set<string>();
    /**
     * [#13566] Webhook ids whose FIRST organization-dimension refusal has been
     * said out loud (see {@link admitsOrganization}). Same say-once shape as
     * {@link droppedForSecret}, for the same reason: a subscription that
     * cannot receive a class of events must be reported once, with the
     * remedy, and not once per event forever — an org-less `'*'` subscription
     * on a walled deployment would otherwise warn on every write of every
     * organization. Pruned on refresh to the rows still live, so a row that
     * is deleted and re-created reports again.
     */
    private readonly organizationRefusalReported = new Set<string>();
    /**
     * Webhook ids whose retired-method park has been said out loud
     * ({@link reportRetiredMethod}) — the #8022 say-once shape: once per
     * parked subscription, again after its method is fixed and it breaks
     * again. Pruned on refresh with the two ledgers above.
     */
    private readonly retiredMethodReported = new Set<string>();
    /**
     * Webhook ids already reported for an object whose events are never
     * delivered ({@link reportUndelivered}): said once per subscription, never
     * per event or per refresh. Pruned on refresh with the ledgers above.
     */
    private readonly undeliveredReported = new Set<string>();
    /** Platform objects already reported for a schema that cannot be read ({@link reportUnreadSchema}). */
    private readonly unreadSchemaReported = new Set<string>();
    /** [ADR-0131 D2/D6] The declared-webhook reader, when the host binds one. */
    private readonly declared?: DeclaredWebhookReader;
    /** Self-heal subscription on the activation ledger — bound only with {@link declared}. */
    private subIdLedger: string | undefined;
    /**
     * Declared names already reported as withheld behind a `sys_webhook` row
     * that holds the name (see {@link resolveDeclared}) — said once per name
     * per process, the #8022 say-once rule.
     */
    private readonly declarationWithheldReported = new Set<string>();
    /** [#44090] The company names the bodies carry, see {@link OwningCompanyNames}. */
    private readonly companyNames: OwningCompanyNames;
    /** How many notices one webhook sends about one record, see {@link WebhookRecordRate}. */
    private readonly recordRate: WebhookRecordRate;
    /** [#44090] The last enqueue that waits for a read, see {@link inOrder}. */
    private waiting: Promise<void> | undefined;
    /** The rows being written, which {@link stop} waits for. */
    private readonly writing = new Set<Promise<void>>();

    constructor(
        private readonly engine: IDataEngine,
        private readonly realtime: IRealtimeService,
        private readonly enqueue: HttpEnqueueFn,
        opts: AutoEnqueuerOptions = {},
    ) {
        this.subscriptionsObject = opts.subscriptionsObject ?? 'sys_webhook';
        this.refreshIntervalMs = opts.refreshIntervalMs ?? 60_000;
        this.logger = opts.logger;
        this.declared = opts.declaredWebhooks;
        this.companyNames = new OwningCompanyNames(engine, (message, meta) => this.logger?.warn?.(message, meta));
        this.recordRate = new WebhookRecordRate(engine, (message, meta) => this.logger?.warn?.(message, meta));
    }

    /**
     * Load the subscription cache and start listening for events.
     */
    async start(): Promise<void> {
        if (this.running) return;
        this.running = true;

        // [#8022] Bound BEFORE the first build, not after: on every host the
        // composition root wires the CryptoProvider after `runtime.start()`
        // returns, i.e. after the `kernel:ready` handler that runs this method
        // — so the registration we need to hear about can land at any point
        // from here on, including while the await below is still in flight.
        // Subscribing first makes that unmissable; subscribing after the
        // refresh would reintroduce the same race in miniature.
        this.unbindCryptoListener = onCryptoProviderChange(this.engine, () =>
            this.rearmAfterCryptoRegistered(),
        );

        await this.refresh();

        // [#41930] Each handler below runs once the unit of work open at the
        // publish commits, outside every unit, and never when that unit rolls
        // back: the engine's `runAfterOpenUnitsCommit` (`@objectstack/objectql`,
        // `unit-detach.ts`, #37705); at once when no unit is open or the engine
        // offers no such seam (an engine double). The engine publishes where the
        // write runs, so inside its unit when one is open: the one the write
        // door opens for a blocking `after*` hook that can abort (#22782, the
        // showcase's REST by-id update) or a caller's `transaction()`. The
        // in-process fan-out runs these handlers in that async context, so the
        // fire-and-forget outbox write (and the refresh read) took the unit's
        // handle ambiently (ADR-0034) and ran after the commit: "Transaction
        // query already complete", no `sys_http_delivery` row, the event LOST.
        // Nothing here is atomic with the write (the enqueue is never awaited),
        // so it belongs after the commit, which also keeps a rolled-back write
        // from being delivered. The knowledge record sync and the agent record
        // trigger defer through the same seam; the publish stays where the
        // write is, for subscribers that must run inside the unit. A throw at
        // the commit is swallowed unlogged by the unit's queue, so it is
        // reported here, as the realtime fan-out absorbed it before.
        const afterPublishingUnit = (event: RealtimeEventPayload, handle: () => void): void => {
            const run = () => {
                try {
                    handle();
                } catch (err) {
                    this.logger?.warn?.('[webhook-auto-enqueuer] handling a data event failed', {
                        type: event.type,
                        object: event.object,
                        err,
                    });
                }
            };
            const engine = this.engine as { runAfterOpenUnitsCommit?(body: () => void): void };
            if (typeof engine.runAfterOpenUnitsCommit === 'function') engine.runAfterOpenUnitsCommit(run);
            else run();
        };

        // Main subscription: every data event → match → enqueue.
        this.subId = await this.realtime.subscribe(
            'webhook-auto-enqueuer',
            (event) => afterPublishingUnit(event, () => this.handleEvent(event)),
        );

        // Self-healing: any change to sys_webhook refreshes the cache.
        this.subIdSelfHeal = await this.realtime.subscribe(
            'webhook-auto-enqueuer-self-heal',
            (event) => afterPublishingUnit(event, () => this.handleSelfHealEvent(event)),
            { object: this.subscriptionsObject },
        );

        // [ADR-0131 D6 regime C] A declared webhook is switched by an
        // activation-ledger row, not by a `sys_webhook` write — so a switch
        // refreshes the cache the way a row edit does, in the request that
        // wrote it rather than at the next periodic refresh.
        if (this.declared) {
            this.subIdLedger = await this.realtime.subscribe(
                'webhook-auto-enqueuer-activation',
                (event) => afterPublishingUnit(event, () => this.handleLedgerEvent(event)),
                { object: METADATA_ACTIVATION_TABLE },
            );
        }

        if (this.refreshIntervalMs > 0) {
            this.refreshTimer = setInterval(() => {
                this.refresh().catch((err) =>
                    this.logger?.warn?.('[webhook-auto-enqueuer] periodic refresh failed', err),
                );
            }, this.refreshIntervalMs);
            // Don't keep the process alive solely for this timer.
            this.refreshTimer.unref?.();
        }
    }

    async stop(): Promise<void> {
        if (!this.running) return;
        this.running = false;
        if (this.subId) await this.realtime.unsubscribe(this.subId);
        if (this.subIdSelfHeal) await this.realtime.unsubscribe(this.subIdSelfHeal);
        if (this.subIdLedger) await this.realtime.unsubscribe(this.subIdLedger);
        if (this.refreshTimer) clearInterval(this.refreshTimer);
        this.unbindCryptoListener?.();
        this.subId = undefined;
        this.subIdSelfHeal = undefined;
        this.subIdLedger = undefined;
        this.refreshTimer = undefined;
        this.unbindCryptoListener = undefined;
        await this.drain();
    }

    /** Let the notices of changes already made reach their rows, for as long as one may wait for its count. */
    private async drain(): Promise<void> {
        const rest = (async () => {
            while (this.waiting) await this.waiting;
            await Promise.all(this.writing);
        })();
        if (await answeredWithin(WEBHOOK_RECORD_READ_WAIT_MS, rest)) return;
        this.logger?.warn?.(
            '[webhook-auto-enqueuer] stopped while notices of changes already made still waited for the database; ' +
                'they may have no delivery row',
        );
    }

    /** Start one write and keep hold of it until it is done. `outcome` never rejects. */
    private write(outcome: Promise<void>): void {
        this.writing.add(outcome);
        void outcome.finally(() => this.writing.delete(outcome));
    }

    /**
     * [#8022] The engine just gained a CryptoProvider — rebuild the cache so
     * subscriptions dropped for an unresolvable signing key re-arm now, instead
     * of at the next periodic refresh up to {@link refreshIntervalMs} away.
     *
     * Through {@link refreshAfterChange}: the build most likely to be in flight
     * right now is the one from `start()`, the very build whose rows were read
     * while there was no provider.
     */
    private rearmAfterCryptoRegistered(): void {
        this.refreshAfterChange().catch((err) =>
            this.logger?.warn?.(
                '[webhook-auto-enqueuer] re-arm after CryptoProvider registration failed',
                err,
            ),
        );
    }

    /**
     * Read the subscriptions again because something they are built from has
     * just changed: a stored webhook, an activation switch, the CryptoProvider.
     *
     * {@link refresh} joins the read that is running, and that read may have
     * passed the change by: a webhook saved right after another one was then
     * missing until the next periodic refresh. So a change during a read is
     * followed by ONE more read once it is over, however many changes came in
     * meanwhile. A change during that second read asks for one of its own.
     */
    private refreshAfterChange(): Promise<void> {
        if (!this.refreshing) return this.refresh();
        return this.refreshingNext ??= this.refreshing
            // A read that failed must not stop the one that follows it.
            .catch(() => undefined)
            .then(() => {
                this.refreshingNext = undefined;
                return this.running ? this.refresh() : undefined;
            });
    }

    /**
     * Force-refresh the subscription cache from storage. Concurrent
     * callers share a single in-flight refresh. For a change just made, see
     * {@link refreshAfterChange}.
     */
    async refresh(): Promise<void> {
        if (this.refreshing) return this.refreshing;
        this.refreshing = this.doRefresh().finally(() => {
            this.refreshing = undefined;
        });
        return this.refreshing;
    }

    private async doRefresh(): Promise<void> {
        this.companyNames.forget();
        let rows: any[];
        try {
            rows = await this.engine.find(
                this.subscriptionsObject,
                { where: { active: true } },
                { context: SYSTEM_CTX },
            );
        } catch (err) {
            this.logger?.warn?.(
                `[webhook-auto-enqueuer] failed to load ${this.subscriptionsObject}`,
                err,
            );
            return;
        }

        // [ADR-0131 D2/D6] The declared webhooks no row withholds. A failed read
        // keeps the previous cache, exactly as a failed row read above does:
        // neither a double fire nor a silent loss.
        const declared = await this.resolveDeclared();
        if (!declared) return;

        const next = new Map<string, CachedSubscription[]>();
        const add = (sub: CachedSubscription) => {
            // Empty objectName == "any object" → indexed under '*'.
            const key = sub.objectName ?? '*';
            const arr = next.get(key) ?? [];
            arr.push(sub);
            next.set(key, arr);
        };
        for (const row of rows) {
            const sub = this.parseRow(row);
            if (!sub) continue;
            // [#40712] A stored row: its deliveries link back to it.
            sub.webhookId = sub.id;
            // Stored on an object whose events are never delivered (a row saved
            // before the write gate): it can match nothing, so it is reported
            // and left out, before a credential is resolved for it.
            if (this.undeliveredReason(sub.objectName)) {
                this.reportUndelivered(sub, sub.objectName!);
                continue;
            }
            this.forgetUndelivered(sub);
            // A row parked for its retired method (see `parseRow`) is never
            // sent, so neither credential is resolved for it: a parked row
            // carries no secret and no header map (the #8069 park rule), and a
            // decrypt for a subscription that cannot deliver buys nothing.
            if (sub.parkedReason) {
                this.reportRetiredMethod(sub);
                add(sub);
                continue;
            }
            this.retiredMethodReported.delete(sub.id);
            // [#7799, #7986] Neither credential is in the row we just read —
            // the signing key and the custom header map both live encrypted in
            // `sys_secret`, and this read path returns only a mask. Dereference
            // them here, on the 60s refresh, rather than per event: the cache
            // already holds the plaintext in memory (it always did), so this
            // changes where the values come FROM, not how long they are held. A
            // row whose credentials cannot be recovered is PARKED — cached with
            // `parkedReason` set and no credentials, so its events are recorded
            // as undeliverable instead of silently discarded (#8069). See
            // `attachCredentials`.
            await this.attachCredentials(sub, row);
            add(sub);
        }
        for (const sub of declared.subscriptions) {
            if (this.undeliveredReason(sub.objectName)) {
                this.reportUndelivered(sub, sub.objectName!);
                continue;
            }
            this.forgetUndelivered(sub);
            add(sub);
        }

        this.subscriptions.clear();
        for (const [k, v] of next) this.subscriptions.set(k, v);

        // [#8022] Forget rows this refresh no longer sees — deleted, or
        // deactivated. Otherwise the set grows for the life of the process, and
        // a webhook turned off while broken and later turned back on still
        // broken would have its first report suppressed as a repeat.
        if (
            this.unattributedAt.size > 0
            || this.droppedForSecret.size > 0
            || this.organizationRefusalReported.size > 0
            || this.retiredMethodReported.size > 0
            || this.undeliveredReported.size > 0
        ) {
            const live = new Set(rows.map((r) => String(r?.id)));
            for (const sub of declared.subscriptions) live.add(sub.id);
            for (const id of this.unattributedAt.keys()) {
                if (!live.has(id)) this.unattributedAt.delete(id);
            }
            for (const id of this.droppedForSecret) {
                if (!live.has(id)) this.droppedForSecret.delete(id);
            }
            // [#13566] Same pruning for the organization-refusal ledger.
            for (const id of this.organizationRefusalReported) {
                if (!live.has(id)) this.organizationRefusalReported.delete(id);
            }
            for (const id of this.retiredMethodReported) {
                if (!live.has(id)) this.retiredMethodReported.delete(id);
            }
            for (const id of this.undeliveredReported) {
                if (!live.has(id)) this.undeliveredReported.delete(id);
            }
        }

        this.logger?.debug?.('[webhook-auto-enqueuer] cache refreshed', {
            objects: this.subscriptions.size,
            rows: rows.length,
            declared: declared.subscriptions.length,
        });
    }

    /**
     * [ADR-0131 D2/D6] The declared webhooks switched on, as subscriptions.
     * `undefined` when a read failed, so the caller keeps the cache it has.
     *
     * A `sys_webhook` row holding a declared name — any row, active or not,
     * whatever its provenance — answers as itself and the declaration is
     * withheld, said once per name (regime C; `declared-webhooks.ts`). That is
     * what keeps a declared webhook from firing twice beside a row of its name,
     * and a row's `active: false` in force. A row names no package, so it is
     * matched by name, the safe direction (#31699): every slot of the name is
     * withheld, whichever package declares it, and none fires beside the row.
     */
    private async resolveDeclared(): Promise<
        { subscriptions: CachedSubscription[] } | undefined
    > {
        const empty = { subscriptions: [] };
        if (!this.declared) return empty;
        let declared: DeclaredWebhook[];
        try {
            declared = await this.declared.list();
        } catch (err) {
            this.logger?.warn?.('[webhook-auto-enqueuer] failed to read the declared webhooks', err);
            return undefined;
        }
        if (declared.length === 0) return empty;

        let holders: any[];
        try {
            holders = await this.engine.find(
                this.subscriptionsObject,
                {
                    where: { name: { $in: declared.map((d) => d.webhook.name) } },
                    fields: ['id', 'name'],
                },
                { context: SYSTEM_CTX },
            );
        } catch (err) {
            this.logger?.warn?.(
                `[webhook-auto-enqueuer] failed to read the ${this.subscriptionsObject} rows holding declared names`,
                err,
            );
            return undefined;
        }

        const heldByRow = new Set<string>();
        for (const row of Array.isArray(holders) ? holders : []) heldByRow.add(String(row.name));

        const subscriptions: CachedSubscription[] = [];
        for (const d of declared) {
            const name = d.webhook.name;
            if (heldByRow.has(name)) {
                this.reportDeclarationWithheld(
                    name,
                    declared.filter((s) => s.webhook.name === name).map((s) => declaredWebhookActivationPath(name, s.packageId)),
                );
                continue;
            }
            // `active` is the declared `isActive`, or the activation ledger's switch over it.
            if (!d.active) continue;
            const sub = this.projectDeclared(d);
            if (!sub) continue;
            // Deployment-wide under every posture (`CachedSubscription.deploymentWide`).
            sub.deploymentWide = true;
            subscriptions.push(sub);
        }
        return { subscriptions };
    }

    /**
     * One declared webhook as a cached subscription. The shape goes through
     * {@link parseRow} — the same trigger drift-guard and the same
     * `webhook/without-triggers` refusal as a row — and both credentials come
     * from the declaration itself: they are code, held in memory like the
     * plaintext a row's refresh decrypts, and never written anywhere.
     */
    private projectDeclared(d: DeclaredWebhook): CachedSubscription | null {
        const wh = d.webhook;
        const sub = this.parseRow({
            // [ADR-0150 D5, #31699] One subscription per slot: `declared:PKG/NAME`
            // for a package's declaration, `declared:NAME` for the environment's.
            id: declaredWebhookRefId(wh.name, d.packageId),
            name: wh.name,
            object_name: wh.object ?? null,
            triggers: wh.triggers ?? [],
            url: wh.url,
            method: wh.method,
            definition_json: JSON.stringify({ timeoutMs: wh.timeoutMs }),
        });
        if (!sub) return null;
        // `WebhookSchema` refuses a retired method, so a declaration parsed by
        // `DeclaredWebhookSource` cannot carry one; a reader that hands one in
        // anyway is parked by `parseRow` like a row, with no credentials.
        if (sub.parkedReason) {
            this.reportRetiredMethod(sub);
            return sub;
        }
        const { secret } = splitWebhookSecret(wh as Record<string, unknown>);
        const { headers } = splitWebhookHeaders(wh as Record<string, unknown>);
        if (secret) sub.secret = secret;
        if (headers) sub.headers = headers;
        return sub;
    }

    /**
     * A declared webhook withheld because a `sys_webhook` row holds its name —
     * a row that held the name before a package declared it, seeded or
     * authored (no write may take a declared name). The row answers; the declaration
     * does not also fire beside it. Said once per name per process at `warn` —
     * the row is in force and dispatching (or switched off on purpose), so
     * nothing claimed is being lost.
     */
    private reportDeclarationWithheld(name: string, switches: readonly string[]): void {
        if (this.declarationWithheldReported.has(name)) return;
        this.declarationWithheldReported.add(name);
        this.logger?.warn?.(
            `[webhook-auto-enqueuer] declared webhook '${name}' is not dispatched: a ${this.subscriptionsObject} row ` +
                'of the same name answers for it (a row that held the name before a package declared it). The row ' +
                'stays in force as it is. To return to the ' +
                'declaration, delete the row; to change the declared webhook, author a copy under a new name and ' +
                (switches.length > 1
                    ? `switch the declared ones off (${switches.map((path) => `POST ${path}`).join(', ')}, each with `
                    : `switch the declared one off (POST ${switches[0] ?? declaredWebhookActivationPath(name)} with `) +
                '{ "enabled": false }).',
            { webhook: name },
        );
    }

    /**
     * [#7799, #7986] Resolve BOTH encrypted credentials for one cached
     * subscription. Returns `false` when the subscription must be dropped from
     * the cache.
     *
     * The two halves are deliberately resolved on the SAME build rather than on
     * separate schedules. #8022's re-arm rebuilds the whole cache when a
     * CryptoProvider registers; a header map recovered on any other cadence
     * would let the enqueuer re-arm into a delivery that is correctly signed and
     * silently missing its `Authorization`, which is the failure mode of both
     * cards at once.
     *
     * The drop ledger is cleared only when BOTH succeed — otherwise a row whose
     * secret resolves and whose headers do not would clear its own "already
     * reported" mark on every refresh and shout the same `error` every 60s,
     * which is precisely the unreadable-error-channel failure #8022's say-once
     * rule exists to prevent.
     *
     * Cost: up to two point reads + two decrypts per credential-bearing row per
     * refresh (default 60s), off the write path entirely. Deliberately NOT
     * memoised across refreshes — the only cheap cache key would be
     * `updated_at`, which nothing guarantees is stamped when a credential is
     * rotated, and a stale key signs every delivery with a signature the
     * receiver rejects.
     */
    private async attachCredentials(sub: CachedSubscription, row: any): Promise<boolean> {
        if (!(await this.attachSecret(sub, row))) return false;
        if (!(await this.attachHeaders(sub, row))) return false;
        // Recovered — a later break is a new outage and gets said loudly again
        // rather than being swallowed as a repeat.
        this.droppedForSecret.delete(sub.id);
        return true;
    }

    /**
     * [#8069] Mark a subscription parked and strip anything sendable off it.
     *
     * Called from the two `attachX` failure paths, which each already reported
     * the drop at `error` (say-once, #8022). The credentials are cleared rather
     * than merely "not set": `attachSecret` can succeed and `attachHeaders`
     * fail, and a parked row must not carry the header map — that map is the
     * ordinary place an `Authorization: Bearer …` goes (#7986), and copying it
     * onto a row that will sit in `sys_http_delivery` for the full 30d
     * retention window without ever being sent is a credential copy bought for
     * nothing.
     */
    /**
     * [#8069] Report a failed outbox write off the hot path, at the level the
     * loss actually deserves.
     *
     * AGENTS.md decides that with one question — *does the system still look
     * normal from the outside while something it claims is persisted has not
     * landed?* The answer is yes on BOTH branches, so both report at `error`.
     *
     * [#24835] The ordinary branch used to log a bare `warn` ("enqueue
     * failed"), on the reading that the subscription is otherwise healthy. That
     * reading is the problem: the record write that produced the event already
     * answered 200, the webhook still reads active, and the `sys_http_delivery`
     * row — the outbox's whole durability claim — was never written, so the
     * event is never sent, retried or redeliverable, and nothing else looks
     * wrong. Measured on PostgreSQL, where every update delivery was lost this
     * way behind one WARN per event. It is said ONCE per webhook
     * ({@link writeFailing}), with the consequence and the fix, and re-armed by
     * the next recorded delivery for that webhook; each further lost event is
     * kept at `debug` with its `eventId`.
     *
     * For a PARKED subscription (an unresolvable credential, or [#34098] a
     * stored row on the retired method GET) it is worse still: the durable record is the
     * only trace this event ever existed, so losing the write puts us back
     * exactly where #8069 started, silently.
     *
     * The realistic cause of the parked branch is a host that wired
     * {@link HttpEnqueueFn} straight to `IHttpOutbox.enqueue` instead of
     * `MessagingService.enqueueHttp`: only the messaging seam routes a parked
     * input to `recordUndeliverable()`, and the raw delivery door refuses the
     * discriminator rather than minting a `pending` unsigned row from it. The
     * message names that, because it is not guessable from "enqueue failed".
     */
    private reportWriteFailure(
        sub: CachedSubscription,
        eventId: string,
        err: unknown,
        verb: string,
    ): void {
        const meta = { webhook: sub.name, eventId, err: (err as Error)?.message ?? err };
        if (!sub.parkedReason) {
            if (this.writeFailing.has(sub.id)) {
                this.logger?.debug?.(
                    `[webhook-auto-enqueuer] webhook '${sub.name}': ${verb} failed again — this event `
                        + 'is lost too (reported at error on the first failure)',
                    meta,
                );
                return;
            }
            this.writeFailing.add(sub.id);
            const lost =
                `[webhook-auto-enqueuer] webhook '${sub.name}': a delivery could not be recorded in `
                + 'sys_http_delivery, so this event is LOST — it will never be sent, retried or '
                + 'redelivered, and there is no row for an operator to find. The record write that '
                + 'produced it already succeeded and the webhook still reads active, so nothing else '
                + 'looks wrong. Fix: the cause in this record\'s meta says why the outbox write was '
                + 'refused — make that write succeed (the datasource holding sys_http_delivery '
                + 'reachable and its schema synced; a payload the outbox cannot store comes from the '
                + 'event\'s producer, upstream of this webhook). Said once until a delivery for this '
                + 'webhook is recorded again; each further lost event is logged at debug with its eventId.';
            if (typeof this.logger?.error === 'function') {
                this.logger?.error(lost, err, meta);
            } else {
                this.logger?.warn?.(lost, meta);
            }
            return;
        }
        const message =
            `[webhook-auto-enqueuer] could not record the undeliverable event for webhook `
            + `'${sub.name}' — the subscription is parked (${sub.parkedReason}), and this `
            + `event is now DISCARDED WITH NO TRACE in sys_http_delivery — the very loss a parked `
            + `subscription's dead row exists to prevent. Most likely cause: the enqueue callback was `
            + `wired directly to `
            + `IHttpOutbox.enqueue instead of MessagingService.enqueueHttp — only the messaging seam `
            + `routes a parked event to recordUndeliverable(), and the delivery door refuses it `
            + `rather than minting a pending row that would be sent UNSIGNED.`;
        if (typeof this.logger?.error === 'function') {
            this.logger?.error(message, err, meta);
        } else {
            this.logger?.warn?.(message, meta);
        }
    }

    /**
     * [#24835] Webhook ids whose outbox write has failed and not yet succeeded
     * again — the say-once ledger for {@link reportWriteFailure}'s ordinary
     * branch, the enqueue twin of {@link droppedForSecret}: the loud first
     * report is said once per outage, and said again if the same webhook breaks
     * after a delivery for it was recorded.
     */
    private readonly writeFailing = new Set<string>();

    /** [#24835] A delivery for `sub` was recorded — a later failure is a new outage. */
    private recordedWrite(sub: CachedSubscription): void {
        this.writeFailing.delete(sub.id);
    }

    private park(sub: CachedSubscription, err: unknown, credential: DropReason): void {
        sub.secret = undefined;
        sub.headers = undefined;
        sub.parkedReason =
            `[${WEBHOOK_SECRET_REFUSAL_CODE}/${WEBHOOK_SECRET_REFUSAL_STATUS}] webhook '${sub.name}' `
            + `holds ${credential.article} that could not be decrypted, so this event was NOT `
            + `delivered — recording it here rather than ${credential.ratherThan}, and rather than `
            + `discarding it without a trace. This row was never sent and cannot be redelivered: `
            + `it carries no HMAC signature, `
            + `because the ${credential.noun} that would have produced one is exactly what is missing. `
            + `Fix: register a CryptoProvider (engine.setCryptoProvider — LocalCryptoProvider in dev, `
            + `KMS/Vault in production) with the same key the ${credential.noun} was written under, and `
            + `make sure the sys_secret row is reachable; the subscription re-arms on registration `
            + `and at the next periodic refresh, and later events are delivered normally. `
            + `Cause: ${(err as Error)?.message ?? String(err)}`;
    }

    /**
     * [#7799] Resolve `sub.secret`. Returns `false` when the subscription must
     * be dropped.
     *
     * Three sources, in order:
     *  1. `sys_webhook.signing_secret` — the encrypted column. The read path
     *     returns a mask, so presence is decidable here but the value is not;
     *     `resolveWebhookSecret` dereferences it server-side.
     *  2. `definition_json.secret` — a row not yet swept by
     *     `migrateLegacyWebhookSecrets` (or hand-edited back in). No longer
     *     honoured: the subscription is PARKED with a dated refusal
     *     ({@link refuseLegacyCleartext}). It used to sign from the cleartext
     *     with a warning, which kept the exposure alive indefinitely.
     *  3. Neither — an unsigned webhook, which is a legitimate authored choice
     *     (`secret` is optional on the envelope).
     *
     * A stored-but-unresolvable key DROPS the subscription instead of
     * delivering unsigned. The signature is the receiver's only proof of
     * origin (#7722, #7799): a webhook that stops arriving is visible and gets
     * investigated, while one that keeps arriving unsigned is invisible and
     * teaches the receiver to accept unauthenticated traffic.
     *
     * [#8542] Case 3 means what it says only because the seam was fixed to say
     * it. `resolveWebhookSecret` used to answer `undefined` for BOTH "no key is
     * stored" and "a key is stored and did not come back", so this method read
     * the second as the third and armed the subscription — the invariant above
     * failing OPEN, silently, on the producer path. Nothing here changed: the
     * seam now raises for that case, so it lands in the `catch` below exactly
     * the way a throwing resolver already did, and the drop, the say-once
     * `error` and the #8069 park all apply to it unchanged.
     */
    private async attachSecret(sub: CachedSubscription, row: any): Promise<boolean> {
        try {
            const stored = await resolveWebhookSecret(this.engine, row, this.subscriptionsObject);
            if (stored) {
                sub.secret = stored;
                return true;
            }
        } catch (err) {
            this.reportDrop(sub, err, SIGNING_SECRET_CREDENTIAL);
            this.park(sub, err, SIGNING_SECRET_CREDENTIAL);
            return false;
        }

        // A key that exists ONLY as legacy cleartext in the blob is refused,
        // not honoured — see `webhook-legacy-cleartext.ts`.
        if (readLegacySecret(row?.definition_json)) {
            this.refuseLegacyCleartext(sub, 'secret');
            return false;
        }
        return true;
    }

    /**
     * [#7986] Resolve `sub.headers` from the encrypted column, with the same
     * three-source shape as {@link attachSecret} and for the same reasons.
     *
     * A stored-but-unresolvable header map DROPS the subscription rather than
     * delivering without it. That is the identical trade #7799 made for the
     * signature, and it needs restating because the intuition runs the other
     * way: a missing `Authorization` looks self-announcing, since the receiver
     * answers 401 and the attempt lands in `sys_http_delivery` for anyone to
     * find. But that is only the AUTHENTICATED case. Against an endpoint that
     * does not require the header — a routing `X-Tenant-Id`, an
     * `X-Environment: staging` — the delivery SUCCEEDS while quietly deviating
     * from the configuration the author wrote, and nothing anywhere records
     * that it went out incomplete. A subscription that stops is visible; a
     * delivery that arrives subtly wrong is not.
     *
     * [#8558] And that is what this method used to do, for the same reason its
     * signing sibling did (#8542): `resolveWebhookHeaders` answered `undefined`
     * for BOTH "no headers are stored" and "a map is stored and did not come
     * back as one", so this method read the second as the first and armed the
     * subscription — the paragraph above failing OPEN. Measured, the delivery
     * then went out SUCCESSFULLY and correctly SIGNED with the whole authored
     * map missing, which is the worst available combination: the signature
     * tells the receiver the request is genuinely ours. Nothing here changed:
     * the seam now raises, so it lands in the `catch` below exactly the way a
     * throwing resolver already did, and the drop, the say-once `error` and the
     * #8069 park all apply to it unchanged.
     */
    private async attachHeaders(sub: CachedSubscription, row: any): Promise<boolean> {
        try {
            const stored = await resolveWebhookHeaders(this.engine, row, this.subscriptionsObject);
            if (stored) {
                sub.headers = stored;
                return true;
            }
        } catch (err) {
            this.reportDrop(sub, err, CUSTOM_HEADERS_CREDENTIAL);
            this.park(sub, err, CUSTOM_HEADERS_CREDENTIAL);
            return false;
        }

        // Same refusal as the signing secret's, in the same stroke: refusing
        // one passenger while honouring the other would leave half the retired
        // location alive.
        if (readLegacyHeaders(row?.definition_json)) {
            this.refuseLegacyCleartext(sub, 'headers');
            return false;
        }
        return true;
    }

    /**
     * Refuse a credential whose ONLY copy is the retired cleartext key in
     * `definition_json` — PARK the subscription, the same fail-closed shape as
     * an unrecoverable encrypted credential: nothing is sent, and every matching
     * event is recorded as a dead `sys_http_delivery` row carrying the refusal.
     *
     * This replaced warn-and-accept. The warning said the right thing and
     * changed nothing: the delivery still went out with a credential that
     * `GET /api/v1/data/sys_webhook` hands to every persona that can read the
     * object, and a warning nobody acts on is declared-but-not-enforced.
     *
     * Why `error`, said once: after the refusal `sys_webhook` still reads
     * `active: true` while every matching record change goes undelivered — the
     * AGENTS.md "Degradation log levels" question answers yes. The say-once
     * ledger is the one {@link reportDrop} uses, on purpose: a subscription is
     * either armed or parked, whichever credential parked it.
     */
    private refuseLegacyCleartext(sub: CachedSubscription, key: LegacyDefinitionCredentialKey): void {
        const refusal = new WebhookLegacyCleartextError('delivery', [key], {
            object: this.subscriptionsObject,
            webhook: sub.name,
        });
        const meta = {
            id: sub.id,
            webhook: sub.name,
            field: refusal.field,
            keys: refusal.keys,
            code: refusal.code,
            status: refusal.status,
        };
        if (this.droppedForSecret.has(sub.id)) {
            this.logger?.debug?.(
                `[webhook-auto-enqueuer] webhook '${sub.name}' is still parked: its ${key} exists only as `
                    + 'retired cleartext in definition_json',
                meta,
            );
        } else {
            this.droppedForSecret.add(sub.id);
            const message = `[webhook-auto-enqueuer] ${refusal.message}`;
            if (typeof this.logger?.error === 'function') {
                this.logger?.error(message, refusal, meta);
            } else {
                this.logger?.warn?.(message, meta);
            }
        }
        sub.secret = undefined;
        sub.headers = undefined;
        sub.parkedReason = `[${refusal.code}/${refusal.status}] ${refusal.message}`;
    }

    /**
     * [#8022] Report a subscription dropped for an unresolvable signing key.
     *
     * ## Why `error`, and why only the first time
     * AGENTS.md decides the level with one question: *after the degradation,
     * does the system still look normal from the outside while something the
     * system claims is happening is not?* Here the answer is yes, and it is the
     * whole defect — `GET /api/v1/data/sys_webhook` keeps reading
     * `active: true`, Setup keeps showing the webhook armed, and every matching
     * record change is discarded with no delivery and no `sys_http_delivery`
     * row to find afterwards. That is a durability degradation wearing a
     * functional degradation's clothes, so it owes the two things an `error`
     * owes: the consequence, concretely, and the fix.
     *
     * Said ONCE per outage per webhook, per the same section. The cache is
     * rebuilt every {@link refreshIntervalMs}; an unfixed misconfiguration would
     * otherwise print this line every 60s forever, which is how an `error`
     * channel becomes unreadable — the failure mode that made the founding
     * incident's `warn` invisible. Repeats drop to `debug`; a recovery clears
     * the id, so a re-break is loud again.
     *
     * ADR-0112: `code` + `status` travel in the meta so a consumer branches on
     * the pair, not on message text. Same pair the seeder's refusal carries for
     * the same underlying cause.
     */
    private reportDrop(
        sub: CachedSubscription,
        err: unknown,
        credential: DropReason = SIGNING_SECRET_CREDENTIAL,
    ): void {
        const meta = {
            id: sub.id,
            webhook: sub.name,
            field: credential.field,
            code: WEBHOOK_SECRET_REFUSAL_CODE,
            status: WEBHOOK_SECRET_REFUSAL_STATUS,
            err: (err as Error)?.message ?? err,
        };
        if (this.droppedForSecret.has(sub.id)) {
            this.logger?.debug?.(
                `[webhook-auto-enqueuer] webhook '${sub.name}' is still dropped for an unresolvable ` +
                    `${credential.noun}`,
                meta,
            );
            return;
        }
        this.droppedForSecret.add(sub.id);
        // [#8069] The consequence clause used to end "…with NO delivery and NO
        // sys_http_delivery row". The second half is no longer true — that is
        // precisely what this card changed — and an `error` that misdescribes
        // the consequence sends an operator looking in the wrong place, which
        // is worse than the old accurate-but-bleaker line. It now names where
        // the evidence IS.
        const message =
            `[webhook-auto-enqueuer] webhook '${sub.name}' holds ${credential.article} that ` +
            `could not be decrypted — the subscription is PARKED rather than ${credential.ratherThan}, ` +
            `so every matching record change is discarded with NO delivery, ` +
            'while the row keeps reading active:true in Setup. Each discarded event IS recorded in ' +
            'sys_http_delivery as a dead row with 0 attempts carrying this cause — look there ' +
            'for the backlog; those rows can never be sent or redelivered, because a parked row has no ' +
            'HMAC signature. Fix: register a ' +
            'CryptoProvider (engine.setCryptoProvider — LocalCryptoProvider in dev, KMS/Vault in ' +
            `production) with the same key the ${credential.noun} was written under, and make sure the ` +
            'sys_secret row is reachable; the subscription re-arms on registration and at the ' +
            'next periodic refresh.';
        // The logger surface is a subset of console/kernel logger — `error` is
        // optional on it, so fall back rather than silently losing the report
        // on a logger that only implements `warn`.
        if (typeof this.logger?.error === 'function') {
            this.logger?.error(message, err, meta);
        } else {
            this.logger?.warn?.(message, meta);
        }
    }

    /**
     * Report a subscription parked for its retired method, once
     * ({@link retiredMethodReported}). `error` by the AGENTS.md question: the
     * webhook keeps reading `active: true` in Setup while no matching event
     * is delivered. The consequence and the fix are the park reason itself,
     * which each dead row carries too.
     */
    private reportRetiredMethod(sub: CachedSubscription): void {
        if (this.retiredMethodReported.has(sub.id)) return;
        this.retiredMethodReported.add(sub.id);
        const message =
            `[webhook-auto-enqueuer] webhook '${sub.name}' is PARKED: ${sub.parkedReason} Until then every matching `
            + 'record change is recorded in sys_http_delivery as a dead row with 0 attempts carrying this reason, '
            + 'while the row keeps reading active:true in Setup.';
        const meta = {
            id: sub.id,
            webhook: sub.name,
            method: sub.method,
            code: RETIRED_METHOD_PARK_CODE,
            status: RETIRED_METHOD_PARK_STATUS,
        };
        if (typeof this.logger?.error === 'function') {
            this.logger?.error(message, undefined, meta);
        } else {
            this.logger?.warn?.(message, meta);
        }
    }

    /**
     * The subscriptions an event on `objectName` may go to: the ones naming the
     * object and, for an app object, the ones without an object. Each of the
     * latter that a platform object's event passes by is told so once.
     */
    private subscribersOf(objectName: string): CachedSubscription[] {
        const named = this.subscriptions.get(objectName) ?? [];
        const anyObject = this.subscriptions.get('*') ?? [];
        if (anyObject.length === 0) return named;
        if (!isPlatformObject(this.engine, objectName)) return [...named, ...anyObject];
        for (const sub of anyObject) this.reportUndelivered(sub, objectName);
        return named;
    }

    /** Why events on `objectName` are never delivered, or `undefined` for an object that can be subscribed to. */
    private undeliveredReason(objectName: string | undefined): string | undefined {
        return undeliveredObjectReason(objectName)
            ?? (objectName === this.subscriptionsObject ? 'it holds the webhooks themselves' : undefined);
    }

    /**
     * Say, once per subscription ({@link undeliveredReported}), that events on
     * `objectName` are not delivered to it. A subscription NAMING the object
     * is in force and is never sent a record change, so it is a `warn` with the
     * fix: the object field for a stored row, the declaration in code or its
     * activation switch for a declared webhook. One without an object sends app
     * records only, as documented, so it is an `info`; it is never told of an
     * object no webhook can name.
     */
    private reportUndelivered(sub: CachedSubscription, objectName: string): void {
        if (this.undeliveredReported.has(sub.id)) return;
        this.undeliveredReported.add(sub.id);
        const meta = { id: sub.id, webhook: sub.name, object: objectName };
        const reason = this.undeliveredReason(objectName);
        if (sub.objectName === objectName) {
            const address = declaredWebhookAddressOfRefId(sub.id);
            this.logger?.warn?.(
                address
                    ? `[webhook-auto-enqueuer] declared webhook '${sub.name}' is on '${objectName}' and never sends a `
                        + `record change: ${reason}. Change \`object\` in its declaration to another object, or remove `
                        + 'the declaration; to switch it off without a code change, POST '
                        + `${declaredWebhookActivationPath(address.name, address.packageId)} with { "enabled": false }. `
                        + 'Said once per webhook.'
                    : `[webhook-auto-enqueuer] webhook '${sub.name}' is on '${objectName}' and never sends a record `
                        + `change: ${reason}. Put it on another object, or delete it. Said once per webhook.`,
                meta,
            );
            return;
        }
        this.logger?.info?.(
            `[webhook-auto-enqueuer] webhook '${sub.name}' names no object, so it sends the changes of app objects `
                + `only: a change on the platform object '${objectName}' is not sent. A platform object's changes are `
                + 'sent only by a webhook that names it. Said once per webhook.',
            meta,
        );
    }

    /** Say once per object that its schema cannot be read, so its webhooks send no record. */
    private reportUnreadSchema(objectName: string): void {
        if (this.unreadSchemaReported.has(objectName)) return;
        this.unreadSchemaReported.add(objectName);
        this.logger?.warn?.(
            `[webhook-auto-enqueuer] the definition of the platform object '${objectName}' could not be read, so what `
                + 'the platform restricts of it is not known: a webhook on it sends that a record changed, and not the '
                + 'record. Load the package that defines the object, or take the object off the webhook. Said once per '
                + 'object.',
            { object: objectName },
        );
    }

    /**
     * A subscription read on an object it can deliver for: one moved off an
     * undelivered object is reported again if it is moved back. A subscription
     * on any object keeps its mark, since the same row would earn it again.
     */
    private forgetUndelivered(sub: CachedSubscription): void {
        if (sub.objectName !== undefined && sub.objectName !== '*') this.undeliveredReported.delete(sub.id);
    }

    private parseRow(row: any): CachedSubscription | null {
        if (!row?.id || !row?.url) return null;
        // `triggers` is now authored as a multi-select (stored as an array), but
        // legacy rows stored a comma-separated string (and some drivers hand a
        // JSON-encoded array back as a string). Accept all three shapes so a
        // schema change never silently drops a subscription's events.
        const rawTriggers = row.triggers;
        let triggerList: string[];
        if (Array.isArray(rawTriggers)) {
            triggerList = rawTriggers.map((t) => String(t));
        } else {
            const s = String(rawTriggers ?? '').trim();
            if (s.startsWith('[')) {
                try {
                    const parsed = JSON.parse(s);
                    triggerList = Array.isArray(parsed) ? parsed.map((t) => String(t)) : [s];
                } catch {
                    triggerList = s.split(',');
                }
            } else {
                triggerList = s.split(',');
            }
        }
        const normalized = triggerList.map((t) => t.trim().toLowerCase()).filter(Boolean);
        // [#3196] Drop (and warn about) any trigger the enqueuer can't map to an
        // emitted record event — e.g. a legacy `sys_webhook` row authored with
        // the now-removed `undelete`/`api` values, which would otherwise sit in
        // the cache matching nothing. A loud drift-guard so a dead trigger can't
        // silently no-op again.
        const unknown = normalized.filter((t) => !DISPATCHABLE_WEBHOOK_TRIGGERS.has(t));
        if (unknown.length > 0) {
            this.logger?.warn?.(
                `[webhook-auto-enqueuer] webhook '${(row.name as string) ?? row.id}' declares trigger(s) the engine never emits: ` +
                    `${unknown.join(', ')} — ignored. Dispatchable triggers: ` +
                    `${[...DISPATCHABLE_WEBHOOK_TRIGGERS].join(', ')}.`,
                { id: row.id, unknown },
            );
        }
        const triggers = new Set(
            normalized.filter((t) => DISPATCHABLE_WEBHOOK_TRIGGERS.has(t)) as WebhookTrigger[],
        );
        if (triggers.size === 0) {
            // [ADR-0078 Phase 4] No dispatchable triggers — the webhook can
            // never fire on ANY path, so say so instead of skipping silently.
            // This comment used to read "(or a manual-only webhook with
            // none)", but that mode does not exist: the `api` trigger was
            // REMOVED (#3196, `webhook.zod.ts`) precisely because there is no
            // manual fire path — the only webhook HTTP surface re-queues
            // already-failed deliveries. So a zero-trigger row is not an off
            // switch (that is `active`), it is a dead subscription that looks
            // armed in Setup. Same rule id as the author-time gate
            // (`webhook/without-triggers`) so the boot log greps into the
            // same docs. Only active rows reach parseRow, so a deliberately
            // disabled webhook stays warning-free.
            this.logger?.warn?.(
                `[webhook-auto-enqueuer] webhook '${(row.name as string) ?? row.id}' has no dispatchable ` +
                    `triggers — it will NEVER fire (rule webhook/without-triggers): there is no manual fire ` +
                    `path (the 'api' trigger was removed because nothing could fire it), so this row is dead while ` +
                    `looking armed in Setup. Declare ` +
                    `one of: ${[...DISPATCHABLE_WEBHOOK_TRIGGERS].join(', ')}, or set it inactive if it ` +
                    `should be off.`,
                { id: row.id },
            );
            return null;
        }

        // The "definition_json" field carries advanced config (timeout);
        // attempt a best-effort parse. Fall back to top-level fields where
        // present. It no longer carries either credential — the signing secret
        // (#7799) and the custom headers (#7986) are both sourced from their
        // encrypted columns by `attachCredentials`.
        let defn: Record<string, any> = {};
        if (typeof row.definition_json === 'string' && row.definition_json.length > 0) {
            try {
                defn = JSON.parse(row.definition_json) ?? {};
            } catch {
                defn = {};
            }
        }

        const name = (row.name as string) ?? row.id;
        // Method is authored via a select whose option values are lowercased
        // (post/put/…); upper-case here so delivery uses a canonical HTTP
        // method regardless of whether the row was authored before or after
        // the select change (legacy rows stored 'POST').
        const method = String(row.method ?? defn.method ?? 'POST').toUpperCase();
        // A method no webhook can deliver with (`GET`, stored before the select
        // and the spec dropped it) PARKS the subscription: it stays cached, and
        // each event it matches is written as a terminal `dead` row carrying
        // this reason instead of being enqueued (#8069's path). The method
        // itself is carried through unchanged — parking never rewrites it.
        const parkedReason = retiredMethodParkReason(name, method);
        return {
            id: row.id as string,
            name,
            objectName: row.object_name ? String(row.object_name) : undefined,
            triggers,
            url: String(row.url),
            method,
            ...(parkedReason ? { parkedReason } : {}),
            // `headers` and `secret` are both filled by attachCredentials()
            // from their encrypted columns, NOT read off the row — see #7799
            // (secret) and #7986 (headers).
            timeoutMs: defn.timeoutMs,
            // [#13546] The tenant column the kernel provisions on sys_webhook.
            // This cache read is a dispatcher-side unscoped find, so the column
            // comes back for every organization's rows.
            organizationId: row.organization_id ? String(row.organization_id) : undefined,
            ...(row[WEBHOOK_COMPANY_FIELD] ? { companyId: String(row[WEBHOOK_COMPANY_FIELD]) } : {}),
        };
    }

    /**
     * Handler for the firehose subscription.
     *
     * NOTE: we intentionally `void` the inner enqueue() so the realtime
     * publisher (and therefore the user's request) is never blocked on
     * webhook persistence.
     */
    private handleEvent(event: RealtimeEventPayload): void {
        if (!event.object) return;
        // [#44090] A company may have been renamed, by one record or in bulk.
        if (event.object === COMPANY_OBJECT) this.companyNames.forget();
        // A delivery never triggers another delivery, and a change to the
        // subscriptions is the self-heal handler's: whatever is subscribed, an
        // event on either object is matched against nothing, bulk events included.
        if (this.undeliveredReason(event.object)) {
            return;
        }

        // [#4639] A predicate write publishes the aggregate `data.records.*`
        // instead, which has no record to describe — separate path, separate
        // trigger, separate delivery shape.
        if (event.type?.startsWith('data.records.')) {
            this.handleBulkEvent(event);
            return;
        }
        if (!event.type?.startsWith('data.record.')) return;

        const action = event.type.slice('data.record.'.length) as
            | 'created' | 'updated' | 'deleted' | string;
        const trigger = mapActionToTrigger(action);
        if (!trigger) return;

        const subs = this.subscribersOf(event.object);
        if (subs.length === 0) return;

        // [#4626] The envelope's `payload` IS the spec's `DataEvent`
        // (`@objectstack/spec/api`): `recordId` is a REQUIRED top-level string
        // the ObjectQL engine validates before publishing. Read it directly.
        // The old `recordId ?? id ?? after?.id ?? before?.id ?? 'unknown'`
        // chain was consumer-side tolerance for a producer that never filled
        // the contract (AGENTS.md PD #12) — and its `'unknown'` fallback
        // silently turned an unnameable record into a delivered webhook. An
        // off-contract event is now DROPPED loudly: the producer is broken and
        // gets fixed there.
        const payload = event.payload ?? {};
        const recordId = (payload as { recordId?: unknown }).recordId;
        if (typeof recordId !== 'string' || recordId === '') {
            this.logger?.warn?.(
                '[webhook-auto-enqueuer] dropping off-contract data event: payload is not a DataEvent ' +
                    '(no top-level string `recordId`) — fix the producer',
                { type: event.type, object: event.object },
            );
            return;
        }

        // [#13566] The organization term rides beside `recordId` on the same
        // payload (`DataEvent.organizationId`, stamped by the engine from the
        // RECORD's own tenant column, #14970). Read once per event here,
        // compared per candidate subscription below — never resolved.
        const organization = readEventOrganizationId(payload as Record<string, unknown>);
        if (!organization) {
            this.logger?.warn?.(
                '[webhook-auto-enqueuer] dropping off-contract data event: `organizationId` is present but ' +
                    'not a non-empty string (DataEventSchema refuses that at the publish site) — fix the ' +
                    'producer; never coerced and never read as "no organization"',
                { type: event.type, object: event.object },
            );
            return;
        }

        // Deterministic eventId — same input on any node → same id.
        // Includes timestamp so two distinct updates to the same record
        // don't accidentally dedup.
        const eventId = `${event.object}:${recordId}:${action}:${event.timestamp}`;

        // The outbound body — stored on the delivery row and sent off-box — with
        // the record bodies projected once, for every subscription below.
        const outboundBody = this.projectRecordBodies(event.object, payload as Record<string, unknown>);

        const companyId = eventOwningCompanyId(payload as Record<string, unknown>);

        for (const sub of subs) {
            if (!sub.triggers.has(trigger)) continue;
            // [#13566] The organization dimension of the match. Decided BEFORE
            // the parked branch below on purpose: a parked subscription records
            // the payload on a dead `sys_http_delivery` row (#8069), and another
            // organization's record must not land there either.
            if (!this.admitsOrganization(sub, organization.organizationId, event)) continue;
            // [#44090] Another company's record is no match, like another object's.
            if (sub.companyId !== undefined && sub.companyId !== companyId) continue;

            // Fire-and-forget — never await on the hot path. Map the webhook
            // delivery onto the generic HTTP-outbox shape (ADR-0018 M3):
            //  - source 'webhook' + dedupKey '<webhookId>:<eventId>' preserves
            //    the old (event_id, webhook_id) at-most-once enqueue;
            //  - refId = webhookId keeps per-webhook partition affinity / ordering;
            //  - label = event type → X-Objectstack-Event header.
            // [#3946] Envelope keys are written LAST so the event payload
            // cannot rewrite them. Behaviour-neutral for the engine's own
            // publishers — since #4626 a `data.record.*` payload is a
            // `DataEvent` (`id`, `type`, `object`, `recordId`, `changes?`,
            // `after?`, `userId?`, `timestamp`), whose `object` /
            // `recordId` / `timestamp` carry the SAME values written here
            // and whose record fields stay nested under `after`. It is the
            // shape that was wrong: a publisher that flattened record
            // fields into the payload would have silently rewritten the
            // `object` / `action` / `timestamp` a subscriber receives.
            const body: Record<string, unknown> = {
                ...outboundBody,
                object: event.object,
                recordId,
                action,
                timestamp: event.timestamp,
            };
            const input: EnqueueHttpInput = {
                source: 'webhook',
                refId: sub.id,
                // [#40712] The stored webhook's lookup; absent for a declared one.
                webhookId: sub.webhookId,
                dedupKey: webhookDedupKey(sub.id, eventId),
                label: event.type,
                url: sub.url,
                method: sub.method,
                headers: sub.headers,
                signingSecret: sub.secret,
                // [#8069] Set only for a PARKED subscription, and then this is
                // not an enqueue at all: the messaging seam routes it to
                // `recordUndeliverable()`, which writes a terminal `dead` row
                // with this reason and no signature. Undefined for every healthy
                // subscription, so the delivery path is byte-identical to before.
                undeliverableReason: sub.parkedReason,
                timeoutMs: sub.timeoutMs,
                // [#13546] The delivery row belongs to the SUBSCRIPTION's
                // organization — the one honest tenant in scope on this
                // fire-and-forget path (no request context exists here).
                // Absent for an org-less subscription; the row then lands
                // NULL, a row of no organization. A deployment-wide declared
                // webhook takes the event's organization instead.
                organizationId: sub.deploymentWide ? organization.organizationId : sub.organizationId,
                payload: body,
            };
            // [#44090] The company's id is in the event (`owningCompanyId`); its
            // name is added here. Asked for only where a webhook takes a record
            // of a company, so no other record costs a read for it.
            const name = companyId === undefined
                ? undefined
                : this.companyNames.nameOf(companyId, organization.organizationId);
            // How many of these it has sent already is asked of the stored rows.
            // A parked subscription sends nothing, so it is not asked.
            const refusal = sub.parkedReason === undefined
                ? this.recordRate.refusal({
                    webhook: sub.name,
                    recordId,
                    refId: sub.id,
                    organizationId: input.organizationId,
                    kind: `${sub.id}:${event.object}:${recordId}:${action}:`,
                    timestamp: event.timestamp,
                    dedupKey: input.dedupKey,
                })
                : sub.parkedReason;
            this.inOrder(Promise.all([name, refusal]), ([owningCompanyName, undeliverableReason]) => {
                if (owningCompanyName !== undefined) body.owningCompanyName = owningCompanyName;
                this.write(this.enqueue({ ...input, undeliverableReason }).then(
                    () => this.recordedWrite(sub),
                    (err) => this.reportWriteFailure(sub, eventId, err, 'enqueue'),
                ));
            });
        }
    }

    /**
     * [#44090] Hand over an enqueue once what it reads first has answered: the
     * company's name, and how many notices the webhook already sent about the
     * record. The reads run beside each other and the enqueues wait for their
     * turn, so two changes are enqueued in the order they were published, and a
     * bulk change, which reads nothing, does not overtake the records before
     * it. The write never waits.
     *
     * One chain for the whole enqueuer: while one read is out, the enqueues of
     * every organization behind it wait, for at most
     * {@link WEBHOOK_RECORD_READ_WAIT_MS} where that read is the count.
     */
    private inOrder<T>(ready: T | Promise<T>, enqueue: (value: T) => void): void {
        if (!(ready instanceof Promise) && !this.waiting) {
            enqueue(ready);
            return;
        }
        const before = this.waiting;
        const waiting: Promise<void> = (async () => {
            await before;
            enqueue(await ready);
        })().catch((err) => {
            this.logger?.warn?.('[webhook-auto-enqueuer] handling a data event failed', { err });
        }).finally(() => {
            if (this.waiting === waiting) this.waiting = undefined;
        });
        this.waiting = waiting;
    }

    /**
     * The event payload with its record bodies (`after`, `changes`) projected
     * through the generic-data-path non-exposure rules — credential-class
     * fields MASKED, `internal: true` fields OMITTED — by the one helper every
     * external write response goes through
     * (`omitInternalFieldsFromWriteResponse`, `@objectstack/core`), and without
     * what the platform restricts on its own objects ({@link platformRestriction}).
     * A platform object restricted as a whole is sent with no record body at
     * all, as a delete is.
     *
     * The engine already applies the non-exposure rules where it publishes the
     * event, and they are applied again here. The platform's restriction is
     * applied here only: this is the one place the body leaves the box and is
     * stored (`sys_http_delivery.payload_json`, readable by administrators who
     * may sit below the write boundary). Idempotent over an already-projected
     * body. Pure: fresh copies, never the event the realtime bus shares with
     * every other subscriber. An app object with no schema (an engine without
     * `getSchema`, an unregistered object) is projected by nothing.
     */
    private projectRecordBodies(object: string, payload: Record<string, unknown>): Record<string, unknown> {
        const schema = liveObjectSchema(this.engine, object);
        const restriction = platformRestriction(this.engine, object);
        if (restriction.whole && restriction.because === 'no-schema') this.reportUnreadSchema(object);
        const out: Record<string, unknown> = { ...payload };
        for (const key of ['before', 'previous', 'after', 'changes'] as const) {
            if (restriction.whole) {
                delete out[key];
                continue;
            }
            const body = out[key];
            if (!body || typeof body !== 'object' || Array.isArray(body)) continue;
            const copy = { ...(body as Record<string, unknown>) };
            omitInternalFieldsFromWriteResponse(schema, copy);
            for (const column of restriction.columns) delete copy[column];
            out[key] = copy;
        }
        return out;
    }

    /**
     * Handler for aggregate `data.records.*` events — a predicate write
     * (`multi: true`) that the driver reports only as an affected-row count
     * (#4639).
     *
     * Deliberately NOT folded into {@link handleEvent}'s per-record path. The
     * delivered body has no `recordId` and no record fields, so a subscriber
     * to `update` that started receiving these would get a payload missing
     * everything it reads — which is how the pre-#4626 `recordId: ''`
     * fabrication broke consumers, just arriving from the other side. A
     * webhook opts in with `bulk_update` / `bulk_delete`.
     */
    private handleBulkEvent(event: RealtimeEventPayload): void {
        const action = event.type.slice('data.records.'.length);
        const trigger = mapBulkActionToTrigger(action);
        if (!trigger) return;

        const subs = this.subscribersOf(event.object!);
        if (subs.length === 0) return;

        // Same contract discipline as the per-record path: the payload IS the
        // spec's `BulkDataEvent`, whose `matched` the engine validates before
        // publishing. An off-contract event is dropped loudly rather than
        // delivered with a guessed count — `matched` is the entire substance
        // of a bulk delivery, so a wrong one is worse than none.
        const payload = event.payload ?? {};
        const matched = (payload as { matched?: unknown }).matched;
        if (typeof matched !== 'number' || !Number.isInteger(matched) || matched < 0) {
            this.logger?.warn?.(
                '[webhook-auto-enqueuer] dropping off-contract bulk data event: payload is not a ' +
                    'BulkDataEvent (no top-level non-negative integer `matched`) — fix the producer',
                { type: event.type, object: event.object },
            );
            return;
        }

        // A predicate write has no natural key to build a deterministic id
        // from — `${object}:${action}:${timestamp}` would collide between two
        // sweeps landing in the same millisecond, and silently drop the
        // second. The producer's own event uuid is generated once and travels
        // with the event, so it dedups redelivery of the SAME event without
        // ever conflating two distinct ones.
        const eventUuid = (payload as { id?: unknown }).id;
        if (typeof eventUuid !== 'string' || eventUuid === '') {
            this.logger?.warn?.(
                '[webhook-auto-enqueuer] dropping off-contract bulk data event: payload has no ' +
                    'top-level string `id` to dedup on — fix the producer',
                { type: event.type, object: event.object },
            );
            return;
        }
        const eventId = `${event.object}:${event.type}:${eventUuid}`;

        // [#13566] `BulkDataEvent.organizationId` — the ONE organization the
        // tenant wall named for the whole batch, or absent when the producer
        // could not assert one (#15225 / #15813). Same reader as the
        // per-record path; the two paths diverge only in what ABSENT means,
        // which {@link admitsOrganization} spells out — on this path absent
        // is a routine, expected value, and it is handled fail-closed.
        const organization = readEventOrganizationId(payload as Record<string, unknown>);
        if (!organization) {
            this.logger?.warn?.(
                '[webhook-auto-enqueuer] dropping off-contract bulk data event: `organizationId` is present ' +
                    'but not a non-empty string (BulkDataEventSchema refuses that at the publish site) — fix ' +
                    'the producer; never coerced and never read as "not asserted"',
                { type: event.type, object: event.object },
            );
            return;
        }

        for (const sub of subs) {
            if (!sub.triggers.has(trigger)) continue;
            // [#13566] See the per-record path — decided before the parked
            // branch for the same reason.
            if (!this.admitsOrganization(sub, organization.organizationId, event)) {
                if (organization.organizationId === undefined) this.recordUnattributed(sub, event, action, eventId);
                continue;
            }
            // [#44090] A bulk event names no company (`CachedSubscription.companyId`).
            if (sub.companyId !== undefined) continue;

            const input: EnqueueHttpInput = {
                source: 'webhook',
                refId: sub.id,
                // [#40712] The stored webhook's lookup; absent for a declared one.
                webhookId: sub.webhookId,
                dedupKey: webhookDedupKey(sub.id, eventId),
                label: event.type,
                url: sub.url,
                method: sub.method,
                headers: sub.headers,
                signingSecret: sub.secret,
                // [#8069] See the per-record path — parked subscriptions record
                // an undeliverable row instead of enqueuing a delivery.
                undeliverableReason: sub.parkedReason,
                timeoutMs: sub.timeoutMs,
                // [#13546] See the per-record path — the subscription's own
                // organization, absent for an org-less subscription.
                organizationId: sub.deploymentWide ? organization.organizationId : sub.organizationId,
                // [#3946] Envelope keys last so the payload cannot rewrite them.
                payload: {
                    ...payload,
                    object: event.object,
                    matched,
                    action,
                    timestamp: event.timestamp,
                },
            };
            // A bulk event names no company; it only keeps its place, see `inOrder`.
            this.inOrder(undefined, () => {
                this.write(this.enqueue(input).then(
                    () => this.recordedWrite(sub),
                    (err) => this.reportWriteFailure(sub, eventId, err, 'bulk enqueue'),
                ));
            });
        }
    }

    /**
     * A bulk change that names no organization is not sent to an organization's
     * webhook. Leave a `dead` row in that webhook's organization, so that its
     * administrator can see that something was held back.
     *
     * The change may be another organization's, so the row says only that one
     * took place: the object, the action and the time. ⛔ Never how many records,
     * never who, no other key of the event. And at most one row in
     * {@link UNATTRIBUTED_ROW_EVERY_MS} for one webhook and one object: a row for
     * each change would show the rhythm of that work, and a sweep that runs
     * every minute would bury the failures an administrator has to act on.
     *
     * A webhook of one company takes no bulk change at all, so it gets no row.
     */
    private recordUnattributed(sub: CachedSubscription, event: RealtimeEventPayload, action: string, eventId: string): void {
        if (sub.companyId !== undefined) return;
        const object = event.object!;
        const recorded: Map<string, number> = this.unattributedAt.get(sub.id) ?? new Map();
        const now = performance.now();
        const last = recorded.get(object);
        if (last !== undefined && now - last < UNATTRIBUTED_ROW_EVERY_MS) return;
        recorded.set(object, now);
        this.unattributedAt.set(sub.id, recorded);

        const input: EnqueueHttpInput = {
            source: 'webhook',
            refId: sub.id,
            webhookId: sub.webhookId,
            dedupKey: webhookDedupKey(sub.id, eventId),
            label: event.type,
            url: sub.url,
            method: sub.method,
            // Never sent, so it carries neither credential, as a parked row does.
            undeliverableReason: unattributedReason(sub.name, object),
            organizationId: sub.organizationId,
            payload: { object, action, timestamp: event.timestamp },
        };
        this.inOrder(undefined, () => {
            this.write(this.enqueue(input).then(
                () => this.recordedWrite(sub),
                (err) => {
                    // No row was left, so the next change may leave one.
                    if (recorded.get(object) === now) recorded.delete(object);
                    this.reportWriteFailure(sub, eventId, err, 'recording a bulk change that was not sent');
                },
            ));
        });
    }

    /**
     * [#13566] The organization dimension of the match — ONE comparison
     * between the subscription's own organization (cached off its
     * `sys_webhook` row, #13546) and the organization the producer stamped on
     * the event (#14970 per record; #15225 / #15813 per batch). ⛔ No lookup:
     * the enqueuer exists to keep this path O(1), and both halves are already
     * in hand — the filter is a comparison, never a resolution.
     *
     * The cells, and why each falls where it does:
     *
     *  | subscription | event  | verdict                                        |
     *  |--------------|--------|------------------------------------------------|
     *  | org A        | org A  | deliver                                        |
     *  | org A        | org B  | not a match — the routine outcome of the new   |
     *  |              |        | term, silent like an object-name mismatch      |
     *  | org A        | absent | REFUSE (fail-closed), said once per sub; a     |
     *  |              |        | bulk one leaves a row ({@link recordUnattributed}) |
     *  | none         | org A  | REFUSE, said once per sub — the ruling's case  |
     *  | none         | absent | deliver — no wall on either side               |
     *
     * **`none` × `org A` — the ruling.** A `sys_webhook` row with no
     * organization on a walled deployment (a package-declared row bootstrapped
     * under `isSystem`, a row authored before the column was provisioned)
     * would otherwise receive EVERY organization's records at its URL, signed
     * with its secret — the leak this card is. Maintainer's ruling
     * (2026-09-07), verbatim: *a subscription with no organisation ownership
     * does not fan out — loud refusal, never a silent cross-organisation
     * delivery.* ADR-0131 D1 is why there is no third reading — NULL is not a
     * state, so "no organization" is never "every organization".
     *
     * **`org A` × `absent` — fail-closed, on BOTH paths.** The two event
     * families spell absence with the same key and mean different things by
     * it (`packages/spec/src/api/events.zod.ts`, both members' docs). On a
     * `DataEvent` it is "this record belongs to no organization" — an
     * environment-wide row, an object outside the wall, or (the per-record
     * producer's own docblock, `eventOrganizationId` in
     * `packages/objectql/src/engine.ts`) no row in hand at the publish site,
     * published absent rather than substituting the caller's organization.
     * On a `BulkDataEvent` it is "the producer did not assert one
     * organization for this batch" — a system or cross-membership predicate
     * write — and the contract says outright that a tenant-scoped consumer
     * must not deliver it inside an organization wall. Neither reading names
     * organization A, so a subscription that belongs to A delivers on
     * neither. ⛔ Absent is never "no tenancy concern": delivering on it
     * would turn each of those cases into a cross-organization delivery. The
     * cost is an environment-wide record not reaching an organization's
     * webhook — accepted, and said once so the subscription is not dead while
     * looking armed.
     *
     * **`none` × `absent` — deliver.** An environment-wide subscription taking
     * an environment-wide event: no organization is named anywhere, so there is
     * no wall to cross. ⚠ It is NOT every event on a `single` install: since
     * ADR-0131 D9 every record there is stamped with the Default Organization,
     * so a `single` event names that organization like a walled one does.
     *
     * **A deployment-wide declared webhook — deliver, whatever the event names.**
     * Checked first ({@link CachedSubscription.deploymentWide}): a declared
     * webhook belongs to the deployment on every posture (ruling A, record
     * 6278609968 on #24580), so every organization's event is its own. Without
     * it the `none` × `org A` row above would refuse every event it matches.
     *
     * Both refusals are said ONCE per subscription (the #8022 say-once rule,
     * ledger {@link organizationRefusalReported}): the first refused event is
     * a `warn` naming the consequence and the remedy, later ones are
     * debug-level. Without that a refused subscription reads active:true in
     * Setup with nothing ever arriving — the "dead while looking armed" shape
     * ADR-0078 refuses.
     */
    private admitsOrganization(
        sub: CachedSubscription,
        eventOrganizationId: string | undefined,
        event: RealtimeEventPayload,
    ): boolean {
        // [ADR-0131 D2/D9, ruling A] A declared webhook belongs to the
        // deployment on every posture, so every organization's event is its own.
        if (sub.deploymentWide) return true;
        // org A × org A, and none × absent.
        if (sub.organizationId === eventOrganizationId) return true;
        // org A × org B — another organization's subscription is simply not a
        // candidate for this event. Not logged: it is the match term working,
        // once per event per foreign subscription.
        if (sub.organizationId !== undefined && eventOrganizationId !== undefined) return false;

        // Exactly one side names an organization — refuse, and say so once.
        const orgless = sub.organizationId === undefined;
        const meta = {
            id: sub.id,
            webhook: sub.name,
            type: event.type,
            object: event.object,
            subscriptionOrganizationId: sub.organizationId,
            eventNamesOrganization: eventOrganizationId !== undefined,
        };
        if (this.organizationRefusalReported.has(sub.id)) {
            this.logger?.debug?.(
                `[webhook-auto-enqueuer] webhook '${sub.name}' still refused on the organization ` +
                    'dimension',
                meta,
            );
            return false;
        }
        this.organizationRefusalReported.add(sub.id);
        const message = orgless
            ? `[webhook-auto-enqueuer] webhook '${sub.name}' belongs to NO organization, but this ` +
              `${event.type} event on '${event.object}' is organization-walled (the producer stamped ` +
              'organizationId) — refusing to fan out: a subscription with no organization ' +
              "ownership does not receive an organization's records. It will receive NO " +
              'organization-walled event while reading active:true in Setup; author the webhook ' +
              'inside the organization that should receive these events. Said once per subscription.'
            : `[webhook-auto-enqueuer] webhook '${sub.name}' belongs to organization ` +
              `'${sub.organizationId}', but this ${event.type} event on '${event.object}' names no ` +
              'organization — refusing to deliver it inside an organization wall: on the ' +
              'per-record path an absent organizationId is an environment-wide row or an object outside ' +
              'the wall; on the bulk path it is a batch the producer could not attribute to one ' +
              'organization (a system or cross-membership predicate write). A tenant-scoped ' +
              "subscription receives only events attributable to its own organization. Said once per " +
              'subscription.' +
              (event.type.startsWith('data.records.') && sub.companyId === undefined
                  ? ' A dead row in sys_http_delivery, at most one an hour for each object, records that such a batch was not sent.'
                  : '');
        this.logger?.warn?.(message, meta);
        return false;
    }

    private handleSelfHealEvent(event: RealtimeEventPayload): void {
        if (event.object !== this.subscriptionsObject) return;
        // [#4639] A predicate write over `sys_webhook` (deactivate every
        // webhook on an object, say) changes the subscription set exactly like
        // a per-record edit does, so it must refresh the cache too — matching
        // only `data.record.` would leave the enqueuer dispatching from rows
        // the admin just turned off.
        if (!event.type?.startsWith('data.record.') && !event.type?.startsWith('data.records.')) return;
        this.refreshAfterChange().catch((err) =>
            this.logger?.warn?.('[webhook-auto-enqueuer] self-heal refresh failed', err),
        );
    }

    private handleLedgerEvent(event: RealtimeEventPayload): void {
        if (event.object !== METADATA_ACTIVATION_TABLE) return;
        if (!event.type?.startsWith('data.record.') && !event.type?.startsWith('data.records.')) return;
        this.refreshAfterChange().catch((err) =>
            this.logger?.warn?.('[webhook-auto-enqueuer] activation refresh failed', err),
        );
    }

    /** Test / admin accessor. */
    snapshot(): ReadonlyMap<string, ReadonlyArray<CachedSubscription>> {
        return this.subscriptions;
    }
}

function mapActionToTrigger(
    action: string,
): 'create' | 'update' | 'delete' | null {
    switch (action) {
        case 'created':
            return 'create';
        case 'updated':
            return 'update';
        case 'deleted':
            return 'delete';
        default:
            return null;
    }
}

/** [#4639] `data.records.{action}` → its opt-in bulk trigger. */
/**
 * [#13566] The event's organization term, read off the payload the way the
 * spec publishes it — `DataEvent.organizationId` / `BulkDataEvent.organizationId`
 * (`@objectstack/spec/api`), `z.string().min(1).optional()` on both.
 *
 * Three answers, kept apart on purpose:
 *  - `{ organizationId: '<id>' }` — present: the producer named the
 *    organization (the RECORD's on the per-record path; the ONE organization
 *    the tenant wall named for the batch on the bulk path);
 *  - `{ organizationId: undefined }` — absent: the key is not on the payload
 *    (or carries `undefined`, which is what the schema's `.optional()` admits
 *    and what any JSON hop turns into no key at all) — the schema's one
 *    spelling for "no organization named";
 *  - `undefined` — OFF-CONTRACT: the key is present but is not a non-empty
 *    string (`''`, `null`, a number). The schema refuses every one of those
 *    at the publish site, so its arrival here means a producer that did not
 *    validate; the caller drops the whole event loudly, exactly like a
 *    missing `recordId` (#4626) — ⛔ never coerced, never read as absent.
 */
function readEventOrganizationId(
    payload: Record<string, unknown>,
): { organizationId: string | undefined } | undefined {
    const value = payload.organizationId;
    if (value === undefined) return { organizationId: undefined };
    if (typeof value !== 'string' || value === '') return undefined;
    return { organizationId: value };
}

function mapBulkActionToTrigger(action: string): 'bulk_update' | 'bulk_delete' | null {
    switch (action) {
        case 'updated':
            return 'bulk_update';
        case 'deleted':
            return 'bulk_delete';
        default:
            return null;
    }
}

/** The trigger values the enqueuer can actually map from an emitted record event. */
const DISPATCHABLE_WEBHOOK_TRIGGERS: ReadonlySet<string> = new Set([
    'create',
    'update',
    'delete',
    'bulk_update',
    'bulk_delete',
]);
