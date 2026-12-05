// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The notification topics the platform's own features send, as each sending
 * feature registers them: the topic id, what an administrator reads as its
 * name, one sentence on when it fires, and the payload members a template for
 * it may use (ruling 7409753977 on #39412, option D: "each sending feature
 * registers its own topics with the messaging service in code").
 *
 * ## Who fills it
 *
 * The feature that sends the topic, at boot, beside its built-in templates
 * (`MessagingService.registerBuiltinTemplates` is the sibling seam and the
 * pattern: the sender feature-detects the member on the `messaging` service it
 * already resolves, and a messaging service without it is a composition that
 * cannot describe topics, never an error). Nothing is stored: the registry is
 * code, rebuilt on every boot, one per messaging service.
 *
 * ## Who reads it
 *
 * The preference options door (`preference-options.ts`): every registered
 * topic is offered with source `platform`, with its label, description and
 * variables rendered in the caller's language. The topics an environment's
 * flows send stay metadata (each `notify` step names its own), and are not
 * registered here.
 *
 * ## The text
 *
 * Each text is a catalog key with its English fallback, the shape a
 * notification's keyed params already take (`notification-text.ts`): the key
 * is an `II18nService` key the sender contributes through its own translation
 * bundle (ADR-0029 D8), and the fallback is what a reader is served when the
 * catalog has no entry in their language, or there is no `i18n` service. ⛔
 * There is no second catalog here.
 *
 * ## Refusals
 *
 * A malformed descriptor, or a topic already registered, is refused with a
 * `TypeError` and nothing from the call is kept: it is a sender bug, and a
 * silent last-one-wins would let two features disagree about what one topic
 * is called without anyone seeing it.
 */

import { resolveBundleLocale } from '@objectstack/spec/system';

/** One text of a descriptor: a catalog key, with the English text served when the key has no entry. */
export interface NotificationTopicText {
    /** An `II18nService` key, a face and an id (`messages.approvalApprovedTopicLabel`). Absent: the fallback alone. */
    readonly key?: string;
    /** The English text, served when the key cannot be rendered in the reader's language. */
    readonly fallback: string;
}

/** One payload member a template for the topic may use, as `{{ name }}` or `{{ payload.name }}`. */
export interface NotificationTopicVariable {
    /** The payload member's path, as a template hole names it (`record_name`, `request.id`). */
    readonly name: string;
    /** What the value is. */
    readonly description: NotificationTopicText;
}

/** A topic as its sending feature registers it. */
export interface NotificationTopicDescriptor {
    /** The topic id the feature emits under (`approval.approved`). */
    readonly topic: string;
    /** The name an administrator picks the topic by. */
    readonly label: NotificationTopicText;
    /** When the topic fires, in one sentence. */
    readonly description: NotificationTopicText;
    /**
     * The payload members the feature sends under this topic. Empty when it
     * sends none; absent when it has not declared them, which a reader tells
     * apart (the generic variables apply), so the rendering keeps it absent.
     */
    readonly variables?: readonly NotificationTopicVariable[];
}

/** A registered topic, rendered for one reader. */
export interface RenderedNotificationTopic {
    readonly topic: string;
    readonly label: string;
    readonly description: string;
    /** Absent exactly when the descriptor declares no `variables` member. */
    readonly variables?: ReadonlyArray<{ readonly name: string; readonly description: string }>;
}

/** The slice of `II18nService` a rendering asks: `t()`, and `getLocales()` to negotiate when offered. */
export interface NotificationTopicI18n {
    t(key: string, locale: string, params?: Record<string, unknown>): string;
    getLocales?(): string[];
}

/** A catalog key: a face and an id, dot-separated — the shape `notification-text.ts` refuses everything else by. */
const CATALOG_KEY_SHAPE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+$/;

/** A template hole's path: identifier segments, dot-separated. */
const VARIABLE_NAME_SHAPE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

const DESCRIPTOR_MEMBERS: ReadonlySet<string> = new Set(['topic', 'label', 'description', 'variables']);
const TEXT_MEMBERS: ReadonlySet<string> = new Set(['key', 'fallback']);
const VARIABLE_MEMBERS: ReadonlySet<string> = new Set(['name', 'description']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function unknownMember(value: Record<string, unknown>, allowed: ReadonlySet<string>): string | undefined {
    return Object.keys(value).find((k) => !allowed.has(k));
}

function textProblem(at: string, text: unknown): string | undefined {
    if (!isPlainObject(text)) return `${at} is not a { key, fallback } text`;
    const extra = unknownMember(text, TEXT_MEMBERS);
    if (extra !== undefined) return `${at} carries '${extra}', which is not one of key, fallback`;
    if (typeof text.fallback !== 'string' || !text.fallback.trim()) return `${at} has no fallback text`;
    if (text.key !== undefined && (typeof text.key !== 'string' || !CATALOG_KEY_SHAPE.test(text.key))) {
        return `${at} has key ${JSON.stringify(text.key)}, which is not a catalog key (a face and an id, e.g. 'messages.myTopicLabel')`;
    }
    return undefined;
}

function descriptorProblem(d: unknown): string | undefined {
    if (!isPlainObject(d)) return 'got a descriptor that is not an object';
    if (typeof d.topic !== 'string' || !d.topic.trim() || /\s/.test(d.topic)) {
        return `got a descriptor whose topic ${JSON.stringify(d.topic)} is not a topic id (a non-empty string with no whitespace)`;
    }
    if (d.topic === '*') return "got the topic '*', which is the preference wildcard, not a topic";
    const extra = unknownMember(d, DESCRIPTOR_MEMBERS);
    if (extra !== undefined) {
        return `got a descriptor for topic '${d.topic}' carrying '${extra}', which is not one of ${[...DESCRIPTOR_MEMBERS].join(', ')}`;
    }
    const label = textProblem(`the label of topic '${d.topic}'`, d.label);
    if (label) return `got ${label}`;
    const description = textProblem(`the description of topic '${d.topic}'`, d.description);
    if (description) return `got ${description}`;
    if (d.variables === undefined) return undefined;
    if (!Array.isArray(d.variables)) return `got variables for topic '${d.topic}' that are not an array`;
    const names = new Set<string>();
    for (const v of d.variables) {
        if (!isPlainObject(v)) return `got a variable of topic '${d.topic}' that is not an object`;
        const extraMember = unknownMember(v, VARIABLE_MEMBERS);
        if (extraMember !== undefined) {
            return `got a variable of topic '${d.topic}' carrying '${extraMember}', which is not one of name, description`;
        }
        if (typeof v.name !== 'string' || !VARIABLE_NAME_SHAPE.test(v.name)) {
            return `got a variable of topic '${d.topic}' named ${JSON.stringify(v.name)}, which is not a template hole path (e.g. 'record_name')`;
        }
        if (names.has(v.name)) return `got the variable '${v.name}' of topic '${d.topic}' twice`;
        names.add(v.name);
        const problem = textProblem(`the description of variable '${v.name}' of topic '${d.topic}'`, v.description);
        if (problem) return `got ${problem}`;
    }
    return undefined;
}

/**
 * The registered topics of one messaging service. Producers fill it through
 * `MessagingService.registerNotificationTopics`; the preference options door
 * reads it on every request, so a topic registered at any point of the boot is
 * offered from then on.
 */
export class NotificationTopicRegistry {
    private readonly topics = new Map<string, NotificationTopicDescriptor>();

    register(descriptors: readonly NotificationTopicDescriptor[]): void {
        if (!Array.isArray(descriptors)) {
            throw new TypeError('messaging: registerNotificationTopics() takes an array of topic descriptors');
        }
        const staged = new Map<string, NotificationTopicDescriptor>();
        for (const d of descriptors) {
            const problem = descriptorProblem(d);
            if (problem) throw new TypeError(`messaging: registerNotificationTopics() ${problem}`);
            if (this.topics.has(d.topic) || staged.has(d.topic)) {
                throw new TypeError(`messaging: registerNotificationTopics() the topic '${d.topic}' is already registered`);
            }
            staged.set(d.topic, freeze(d));
        }
        for (const [topic, d] of staged) this.topics.set(topic, d);
    }

    /** The registered topic ids, sorted. */
    ids(): string[] {
        return [...this.topics.keys()].sort();
    }

    /** The descriptor registered for `topic`, else `undefined`. */
    get(topic: string): NotificationTopicDescriptor | undefined {
        return this.topics.get(topic);
    }

    /**
     * Every registered topic with its texts in `locale` (negotiated against
     * the locales `i18n` holds), each text its fallback where the catalog has
     * no entry, `i18n` is absent, or no locale is asked.
     */
    render(i18n: NotificationTopicI18n | undefined, locale: string | undefined): RenderedNotificationTopic[] {
        const answerLocale = i18n && locale ? negotiatedLocale(i18n, locale) : undefined;
        const text = (t: NotificationTopicText): string =>
            (i18n && answerLocale && t.key ? lookup(i18n, t.key, answerLocale) : undefined) ?? t.fallback;
        return this.ids().map((id) => {
            const d = this.topics.get(id)!;
            return {
                topic: id,
                label: text(d.label),
                description: text(d.description),
                ...(d.variables !== undefined
                    ? { variables: d.variables.map((v) => ({ name: v.name, description: text(v.description) })) }
                    : {}),
            };
        });
    }
}

/** A deep copy the sender can no longer mutate under the registry. */
function freeze(d: NotificationTopicDescriptor): NotificationTopicDescriptor {
    const text = (t: NotificationTopicText): NotificationTopicText =>
        Object.freeze(t.key !== undefined ? { key: t.key, fallback: t.fallback } : { fallback: t.fallback });
    return Object.freeze({
        topic: d.topic,
        label: text(d.label),
        description: text(d.description),
        ...(d.variables !== undefined
            ? { variables: Object.freeze(d.variables.map((v) => Object.freeze({ name: v.name, description: text(v.description) }))) }
            : {}),
    });
}

/** `t()`'s answer, or `undefined` for a miss (`t()` echoes the key), an empty answer or a throw. */
function lookup(i18n: NotificationTopicI18n, key: string, locale: string): string | undefined {
    try {
        const text = i18n.t(key, locale);
        return typeof text === 'string' && text.trim().length > 0 && text !== key ? text : undefined;
    } catch {
        // A misbehaving i18n service costs the language, never the list.
        return undefined;
    }
}

/** The locale `i18n` can answer in for `requested`: `resolveBundleLocale`, the one negotiation rule. */
function negotiatedLocale(i18n: NotificationTopicI18n, requested: string): string {
    if (typeof i18n.getLocales !== 'function') return requested;
    let available: unknown;
    try {
        available = i18n.getLocales();
    } catch {
        return requested;
    }
    if (!Array.isArray(available) || available.length === 0) return requested;
    const offered: Record<string, true> = {};
    for (const code of available) {
        if (typeof code === 'string' && code.length > 0) offered[code] = true;
    }
    return resolveBundleLocale(offered, requested) ?? requested;
}
