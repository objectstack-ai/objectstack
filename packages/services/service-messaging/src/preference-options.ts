// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The values an administrator can pick for a notification preference's
 * `topic` and `channel` (and a notification template's `topic`), as the
 * preference options door serves them (`preference-options-routes.ts`).
 *
 * [#30208 row 6, ruling E on #30527] The two fields stay free text, exactly as
 * ruled on #25346 (route A): `'*'` is stored as written, nothing new is
 * refused, and the channel seam stays open. What this adds is a LIST the
 * console offers beside the text box (the fields declare `widget:
 * 'notification-topic'` / `'notification-channel'`), so the common path picks
 * a value instead of typing a machine name from memory. A value that is not
 * in the list is still a legal value; the list is a suggestion, never a
 * closed set.
 *
 * ## Topics — three sources, `*` first
 *
 *  - **platform**: the topics the platform's own features send or template
 *    under, as each sending feature registers them with the messaging service
 *    (`notification-topic-registry.ts`, ruling 7409753977 on #39412), each
 *    served with its label, description and variables in the caller's
 *    language. The registry is the only platform source: a feature that sends
 *    a fixed topic registers it at its own seam, and there is no list here.
 *  - **flow**: the topic each `notify` step of this environment's flows names.
 *    A step that names none sends under `notify` (the step's own default), so
 *    `notify` is listed for it. A step inside a `loop`, `parallel` or
 *    `try_catch` region is a step of the flow like any other. The topic is
 *    served with the name of the email template its steps send
 *    (`flow-topic-names.ts`), and with no description: a template carries no
 *    text for the reader on when it is sent. A topic with no such name is
 *    listed by its key. Flows are the environment's metadata, not an
 *    organization's (ADR-0131 D6): every organization of the environment runs
 *    the same flows, so every organization is offered the same flow topics.
 *  - **stored**: the distinct `sys_notification.topic` values the CALLER'S
 *    organization holds, read with an explicit `organization_id` term — the
 *    term is the organization boundary, as it is on the template store's read.
 *    A caller with no organization is offered no stored topic: no event row is
 *    stored without one (ADR-0131 D1).
 *
 * A topic named by several sources is listed once, with each source.
 *
 * ## Channels — `*` first, then every known channel
 *
 * The channels {@link MessagingService.getKnownChannels} knows, in its order:
 * a mounted one answers `configured: true`, a known one whose transport is
 * absent (email with no email service, …) `configured: false`, which the
 * console draws as "not configured". A plugin's own channel id appears once
 * the plugin registers it.
 *
 * ## Template channels — exactly the channels a template is read for
 *
 * `templateChannels` lists the values a notification TEMPLATE's `channel` may
 * hold: {@link TEMPLATE_CHANNELS}, the one spelling the template object's
 * `channel_renders_template` rule is built from, in its order and with no `*`
 * (a template row naming `*` is refused). Each entry has the shape of a
 * `channels` entry, and says whether the deployment can send on that channel
 * right now from the same known-channel read; a template channel this
 * deployment does not know at all answers `configured: false`. The template's
 * `channel` field stays free text with its refusal (ruling E on #30527); this
 * list only tells the console which values that refusal accepts.
 */

import { collectFlowGraphs } from '@objectstack/spec/automation';
import { TEMPLATE_CHANNELS } from './objects/notification-template.object.js';
import type { RenderedNotificationTopic } from './notification-topic-registry.js';

/** The topic a `notify` step sends under when it names none (`notify-node.ts`). */
export const NOTIFY_STEP_DEFAULT_TOPIC = 'notify';

/** The wildcard both fields store for "all" (`preference-resolver.ts`). */
export const PREFERENCE_WILDCARD = '*';

/** Where a listed topic comes from. */
export type PreferenceTopicSource = 'platform' | 'flow' | 'stored';

export interface PreferenceTopicOption {
    /** The value the field stores. */
    value: string;
    /** `true` on the `'*'` entry alone. */
    wildcard: boolean;
    /** Every source that names this topic; empty on the wildcard. */
    sources: PreferenceTopicSource[];
    /**
     * The topic's name in the caller's language: the one its sending feature
     * registered, else the one its flow steps' templates give
     * (`flow-topic-names.ts`). Absent when it has neither.
     */
    label?: string;
    /** When the topic fires, as its sending feature registered it; absent on a topic no feature registered. */
    description?: string;
    /**
     * The payload members a template for the topic may use, as registered.
     * Absent on a topic no feature registered, and on a registered topic whose
     * sender has not declared its variables: there the generic ones apply.
     * `[]` means the sender declared that it sends none.
     */
    variables?: PreferenceTopicVariable[];
}

/** One payload member a template for a registered topic may use (`{{ name }}` / `{{ payload.name }}`). */
export interface PreferenceTopicVariable {
    name: string;
    description: string;
}

export interface PreferenceChannelOption {
    /** The value the field stores. */
    value: string;
    /** `true` on the `'*'` entry alone. */
    wildcard: boolean;
    /** Whether the deployment can send on this channel right now; `true` on the wildcard. */
    configured: boolean;
}

/** The door's success payload. */
export interface PreferenceOptions {
    topics: PreferenceTopicOption[];
    channels: PreferenceChannelOption[];
    /**
     * The values a notification template's `channel` accepts, read from
     * {@link TEMPLATE_CHANNELS}: never `*`, `wildcard: false` on each entry.
     */
    templateChannels: PreferenceChannelOption[];
}

/** The engine read the stored-topic source makes: one grouped `aggregate`. */
export interface PreferenceOptionsEngine {
    aggregate(objectName: string, query: Record<string, unknown>, options?: { context?: unknown }): Promise<unknown[]>;
}

/** What the read is composed over — each asked when a request arrives. */
export interface PreferenceOptionsSources {
    /** Every known channel and whether it is mounted (`MessagingService.getKnownChannels`). */
    knownChannels(): Array<{ id: string; configured: boolean }>;
    /** The data engine; `undefined` when none is registered (then no stored topic is read). */
    getData(): PreferenceOptionsEngine | undefined;
    /**
     * This environment's flow definitions, or `undefined` when the kernel
     * carries no metadata protocol to read them from. A read that fails
     * rejects, and the door answers that failure.
     */
    readFlows(): Promise<readonly unknown[] | undefined>;
    /**
     * The topics the platform's sending features registered
     * (`MessagingService.notificationTopics`), rendered in `locale`.
     */
    registeredTopics?(locale: string | undefined): readonly RenderedNotificationTopic[];
    /**
     * The names, in `locale`, of the topics these `notify` steps send
     * (`readFlowTopicNames`). Asked once per read, for the steps whose topic
     * no feature registered. A read that fails rejects, as `readFlows` does.
     */
    flowTopicNames?(steps: readonly NotifyStep[], locale: string | undefined): Promise<ReadonlyMap<string, string>>;
}

/** One `notify` step of the environment's flows. */
export interface NotifyStep {
    /** The topic it sends under: its own, or {@link NOTIFY_STEP_DEFAULT_TOPIC}. */
    topic: string;
    /** The email template it names, as the delivery reads it; absent on a step with an inline title. */
    template?: string;
    /** The name of the flow the step is in. */
    flow?: string;
    /** The package the flow is served under. */
    packageId?: string;
}

/** The event object whose stored topics are listed. */
export const NOTIFICATION_EVENT_OBJECT_NAME = 'sys_notification';

/**
 * [#30208 row 6] The context the stored-topic read runs under: the explicit
 * system opt-in. The caller of the door is any signed-in member, who holds no
 * read on the platform's event table; what leaves the read is the set of
 * distinct topic names of the caller's OWN organization (the `organization_id`
 * term is the boundary, never the context), no row, no count and no content.
 */
export const PREFERENCE_OPTIONS_SYSTEM_CONTEXT = { isSystem: true } as const;

/** Read the options for a caller acting in `organizationId`, the registered texts in `locale`. */
export async function readPreferenceOptions(
    sources: PreferenceOptionsSources,
    organizationId: string | undefined,
    locale?: string,
): Promise<PreferenceOptions> {
    const bySource = new Map<string, Set<PreferenceTopicSource>>();
    const add = (topic: string, source: PreferenceTopicSource): void => {
        if (topic === PREFERENCE_WILDCARD) return;
        let set = bySource.get(topic);
        if (!set) bySource.set(topic, (set = new Set()));
        set.add(source);
    };

    const registered = new Map<string, RenderedNotificationTopic>();
    for (const t of sources.registeredTopics?.(locale) ?? []) {
        if (t.topic === PREFERENCE_WILDCARD) continue;
        registered.set(t.topic, t);
        add(t.topic, 'platform');
    }
    const steps = notifySteps(await sources.readFlows());
    for (const step of steps) add(step.topic, 'flow');
    const flowNames = await sources.flowTopicNames?.(steps.filter((s) => !registered.has(s.topic)), locale);
    for (const topic of await storedTopics(sources.getData(), organizationId)) add(topic, 'stored');

    const order: PreferenceTopicSource[] = ['platform', 'flow', 'stored'];
    const topics: PreferenceTopicOption[] = [
        { value: PREFERENCE_WILDCARD, wildcard: true, sources: [] },
        ...[...bySource.keys()].sort().map((value): PreferenceTopicOption => {
            const r = registered.get(value);
            const flowName = flowNames?.get(value);
            return {
                value,
                wildcard: false,
                sources: order.filter((s) => bySource.get(value)!.has(s)),
                ...(r
                    ? {
                          label: r.label,
                          description: r.description,
                          ...(r.variables !== undefined
                              ? { variables: r.variables.map((v) => ({ name: v.name, description: v.description })) }
                              : {}),
                      }
                    : flowName !== undefined
                      ? { label: flowName }
                      : {}),
            };
        }),
    ];

    const known = sources.knownChannels().filter((c) => c.id !== PREFERENCE_WILDCARD);
    const channels: PreferenceChannelOption[] = [
        { value: PREFERENCE_WILDCARD, wildcard: true, configured: true },
        ...known.map((c) => ({ value: c.id, wildcard: false, configured: c.configured })),
    ];
    const configured = new Map(known.map((c) => [c.id, c.configured]));
    const templateChannels: PreferenceChannelOption[] = TEMPLATE_CHANNELS.map((value) => ({
        value,
        wildcard: false,
        configured: configured.get(value) ?? false,
    }));

    return { topics, channels, templateChannels };
}

/**
 * Every `notify` step of `flows`, one inside a structured region included. A
 * step sends under its own string `topic`, or {@link NOTIFY_STEP_DEFAULT_TOPIC}
 * when it names none. Its template is `config.template`, else the `template`
 * of its literal `payload`, trimmed: what the step hands the delivery
 * (`notify-node.ts`). Each flow is read as the protocol hands it: the
 * document, or an `{ item }` wrapper around it.
 */
export function notifySteps(flows: readonly unknown[] | undefined): NotifyStep[] {
    const steps: NotifyStep[] = [];
    for (const entry of flows ?? []) {
        const flow = (entry && typeof entry === 'object' && 'item' in entry ? (entry as { item: unknown }).item : entry) as
            | { name?: unknown; _packageId?: unknown; nodes?: unknown }
            | null
            | undefined;
        if (!Array.isArray(flow?.nodes)) continue;
        const flowName = textOf(flow.name);
        const packageId = textOf(flow._packageId);
        for (const node of collectFlowGraphs({ nodes: flow.nodes }).flatMap((graph) => graph.nodes)) {
            if (node.type !== 'notify') continue;
            const config = (node.config ?? {}) as { topic?: unknown; template?: unknown; payload?: unknown };
            const topic = config.topic ?? '';
            if (typeof topic !== 'string') continue;
            const template = textOf(config.template) ?? textOf((config.payload as { template?: unknown } | null | undefined)?.template);
            steps.push({
                topic: topic === '' ? NOTIFY_STEP_DEFAULT_TOPIC : topic,
                ...(template !== undefined ? { template } : {}),
                ...(flowName !== undefined ? { flow: flowName } : {}),
                ...(packageId !== undefined ? { packageId } : {}),
            });
        }
    }
    return steps;
}

/** A non-blank string, trimmed; `undefined` for anything else. */
function textOf(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** The distinct stored topics of one organization; none without an organization or an engine. */
async function storedTopics(data: PreferenceOptionsEngine | undefined, organizationId: string | undefined): Promise<string[]> {
    if (!data || !organizationId) return [];
    // ⛔ Never drop the `organization_id` term: the read runs under the system
    // opt-in, so the term IS the organization boundary.
    const rows = await data.aggregate(
        NOTIFICATION_EVENT_OBJECT_NAME,
        {
            where: { organization_id: organizationId },
            groupBy: ['topic'],
            aggregations: [{ function: 'count', field: 'id', alias: 'events' }],
        },
        { context: PREFERENCE_OPTIONS_SYSTEM_CONTEXT },
    );
    const topics: string[] = [];
    for (const row of rows ?? []) {
        const topic = (row as { topic?: unknown } | null)?.topic;
        if (typeof topic === 'string' && topic !== '') topics.push(topic);
    }
    return topics;
}
