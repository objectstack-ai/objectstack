// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24978] A notification's text as CATALOG KEYS, rendered per recipient at
 * delivery, in that recipient's language.
 *
 * ## What was wrong
 *
 * `emit()` accepted the text a recipient reads only as two literal strings,
 * `payload.title` and `payload.body`, built by the producer at emit. A
 * notification reaches several people, and the producer holds no recipient
 * when it builds them, so every recipient read the producer's language: the
 * approvals plugin's `approval.requested`, reminders, SLA notices, decision
 * outcomes and out-of-office notices reached a zh-CN, ja-JP or es-ES approver
 * as English sentences.
 *
 * ## The contract
 *
 * {@link NotificationTextKeys} rides beside the literal text, never in place of
 * it (`EmitInput.keyedText`):
 *
 *  - `titleKey` / `bodyKey` are `II18nService` keys — a face and an id, e.g.
 *    `messages.approvalRequestedTitle` — whose entries a producer contributes
 *    through its own translation bundle (ADR-0029 D8, `i18n.loadTranslations`),
 *    the catalog every server-rendered string in this platform already uses.
 *    ⛔ There is no second catalog here.
 *  - `params` fills the entries' `{{name}}` holes. A value is used as given,
 *    or, spelled `{ key, fallback }`, is itself the recipient-language text of
 *    the catalog entry `key`, else `fallback`; or, spelled
 *    `{ object, fallback }`, is the label of the object whose API name is
 *    `object`, in the recipient's language, else `fallback`; or [#42617]
 *    spelled `{ permissionSet, fallback }`, `{ position, fallback }` or
 *    `{ object, field, fallback }`, is the label of that permission set,
 *    position or field, in the recipient's language, else `fallback`; or
 *    [#42617] spelled `{ key, params, fallback }`, is the catalog sentence
 *    `key` rendered in the recipient's language with its own params, else
 *    `fallback` ({@link NotificationSentenceParam}); or [#36853],
 *    spelled `{ list, separator }`, is a list of catalog sentences, each with
 *    its own params, every item rendered in the recipient's language (else
 *    its `fallback`) and the items joined by the separator entry, so a list
 *    of any length reads in one language ({@link NotificationListParam}).
 *  - [#35384] An object's label is METADATA, not a catalog sentence, so the
 *    `{ object }` param is resolved as `GET /meta/object/:name` serves it:
 *    by `translateObject` (`@objectstack/spec/system`) over the object's
 *    served definition and its packaged base, with the metadata route's
 *    `ResolveOptions` (the recipient's negotiated locale, the DECLARED
 *    fallback chain, and the authored language — the declared `sourceLocale`
 *    else `defaultLocale`). So a recipient in a deployment's `sourceLocale`
 *    reads the authored label, never the `defaultLocale` row `t()` falls back
 *    to, and a renamed packaged object reads its rename. A `{ key }` param
 *    still resolves through `t()`: rows stored before the typed param existed
 *    render exactly as they did.
 *  - [#42617] A permission set's, a position's and a field's label are
 *    METADATA too, resolved the same way, never by `t()`: a set by
 *    `translatePermissionSet` (`permissions.<name>.label`, as
 *    `GET /meta/permission` serves it), a position by `translatePosition`
 *    (`positions.<name>.label`, as `GET /meta/position` serves it), each over
 *    the label the producer read where it read the item (the param's
 *    `fallback`, so this service reads no security catalog); a field by
 *    `translateObject` over the object's served field and its packaged base,
 *    as `GET /meta/object/:name` serves the field. Same resolve options as the
 *    object's, so a reader in the declared `sourceLocale` reads the authored
 *    label.
 *  - The literal `payload.title` / `payload.body` stay the text delivered
 *    whenever a key cannot be rendered: no `i18n` service, a key with no entry
 *    in the recipient's locale or in the catalog's own fallback locale, a
 *    member the producer left unkeyed. A producer that passes no keys is
 *    delivered exactly what it was delivered before this existed, on every
 *    channel.
 *
 * ## Where it renders
 *
 * At delivery, per recipient, ahead of the channel: the inline fan-out renders
 * before each `send()`, and the dispatcher renders each claimed row (and each
 * row of a digest group, with that digest's heading) before it builds the
 * channel's `Notification`. So
 * every channel — inbox, email, SMS, and any channel a third party mounts —
 * receives the rendered `title` / `body` it already reads, and no channel had
 * to learn the contract.
 *
 * The recipient's language is the ruled chain (#13881), resolved through
 * {@link resolveDeliveryLocale}: the recipient's own `sys_user.locale`, else
 * the deployment default. It is negotiated against the locales the `i18n`
 * service holds with `resolveBundleLocale` (`@objectstack/spec/system`), the
 * one negotiation rule, so a bare `zh` reaches a `zh-CN` pack.
 *
 * ## Cost
 *
 * One `sys_user` read per keyed delivery (one per digest group), and none at
 * all for a delivery that carries no keys or a deployment with no `i18n`
 * service. A digest of two or more items always carries a key — its heading,
 * which this service keys from its own bundle (#25015, `digest-render.ts`) —
 * so each such group costs its one read. The email and SMS channels read the same row again for the address;
 * the two reads resolve one chain, so they cannot disagree on a language.
 */

import type { IDataEngine } from '@objectstack/spec/contracts';
import {
    itemOwnerPackageId,
    itemTranslateOptions,
    registeredItemOwnerPackageId,
    resolveBundleLocale,
    translateObject,
    translatePermissionSet,
    translatePosition,
    type ObjectLike,
    type ResolveOptions,
    type SecurityCatalogItemLike,
    type TranslationBundle,
} from '@objectstack/spec/system';
import { RECIPIENT_LOCALE_FIELD, USER_OBJECT, resolveDeliveryLocale, type DeploymentDefaultLocale } from './recipient-locale.js';
import { FAN_OUT_SYSTEM_CONTEXT } from './fan-out-system-context.js';
import { DEFAULT_LOCALE } from './template-renderer.js';

/**
 * One `{{name}}` value of {@link NotificationTextKeys.params}: the text itself;
 * a catalog key rendered in the recipient's language with `fallback` as the
 * text when the key has no entry; or [#35384] an object's label, by the
 * object's name, resolved as the metadata route serves it with `fallback` as
 * the text when nothing resolves ({@link NotificationObjectLabelParam}).
 */
export type NotificationTextParam = NotificationScalarParam | NotificationListParam;

/**
 * [#36853] A value that fills one hole by itself: the text, a catalog key with
 * its `fallback`, or an object's label ({@link NotificationObjectLabelParam});
 * or [#42617] a catalog sentence with its own params
 * ({@link NotificationSentenceParam}). A {@link NotificationListItem}'s own
 * params take these, never a list.
 */
export type NotificationScalarParam =
    | string
    | { readonly key: string; readonly fallback: string }
    | NotificationObjectLabelParam
    | NotificationPermissionSetLabelParam
    | NotificationPositionLabelParam
    | NotificationFieldLabelParam
    | NotificationSentenceParam;

/**
 * [#42617] A `{{name}}` value that is a catalog sentence with holes of its
 * own, rendered in the recipient's language: the entry `key` filled with
 * `params`, else `fallback`. An access notice's cell (`{{object}} ×
 * {{operation}}`) is one: the object by its label param, the operation by a
 * catalog word, composed per recipient inside the line that quotes the cell.
 *
 * One level deep: a sentence's params are the scalar params that fill a hole
 * by themselves, never a sentence nor a list. It is taken as a top-level
 * param and as a {@link NotificationListItem}'s param.
 */
export interface NotificationSentenceParam {
    /** The sentence's catalog key, e.g. `messages.securityAccessCellObject`. */
    readonly key: string;
    /** Values for the sentence's own `{{name}}` holes. */
    readonly params: Readonly<Record<string, Exclude<NotificationScalarParam, NotificationSentenceParam>>>;
    /** The sentence's text when its entry has no row in the recipient's locale. */
    readonly fallback: string;
}

/**
 * [#36853] A `{{name}}` value that is a list read in the recipient's language:
 * each item its catalog sentence rendered with its own params (else the
 * item's `fallback`), joined by the `separator` entry (else its `fallback`).
 *
 * A `{ key }` param renders a hole-free entry, so a list whose items are
 * sentences with holes of their own (an approval slate's `{{type}} '{{value}}'`)
 * could ride only as literal text, in the producer's language, or as one
 * catalog sentence per list length. This renders a list of any length.
 */
export interface NotificationListParam {
    readonly list: readonly NotificationListItem[];
    /** The joining text as a catalog entry (`messages.mySeparator`), with the text it falls back to. */
    readonly separator: { readonly key: string; readonly fallback: string };
}

/** [#36853] One item of a {@link NotificationListParam}. */
export interface NotificationListItem {
    /** The item's catalog sentence, e.g. `messages.approvalNoApproverSlot`. */
    readonly key: string;
    /** Values for the item sentence's own `{{name}}` holes. */
    readonly params?: Readonly<Record<string, NotificationScalarParam>>;
    /** The item's text when its sentence has no entry. */
    readonly fallback: string;
}

/**
 * [#35384] A `{{name}}` value that is the label of the object whose API name
 * `object` holds (`crm_deal`), in the recipient's language, as
 * `GET /meta/object/:name` serves it: `translateObject` over the object's
 * served definition and packaged base, with the metadata route's resolve
 * options. `fallback` is the text when nothing resolves (no `i18n` service
 * that can hand its translations over, no data engine that knows the object).
 */
export interface NotificationObjectLabelParam {
    /** The object's API name (`ObjectSchema.name`), never its label: the param names the object, the render picks its label. */
    readonly object: string;
    readonly fallback: string;
}

/**
 * [#42617] A `{{name}}` value that is the label of the permission set whose
 * name `permissionSet` holds (`sales_manager`), in the recipient's language, as
 * `GET /meta/permission` serves it: `translatePermissionSet` over
 * `{ name, label: fallback }` with the metadata route's resolve options, so
 * the bundle's `permissions.<name>.label` row in the recipient's locale (or the
 * declared fallback chain) answers, and the authored label otherwise.
 */
export interface NotificationPermissionSetLabelParam {
    /** The permission set's name, never its label: the param names the set, the render picks its label. */
    readonly permissionSet: string;
    /** The set's authored label as the producer read it: what the translation overlays, and the text when nothing resolves. */
    readonly fallback: string;
}

/**
 * [#42617] A `{{name}}` value that is the label of the position whose name
 * `position` holds, in the recipient's language, as `GET /meta/position`
 * serves it: `translatePosition` over `{ name, label: fallback }`, with the
 * same resolve options as {@link NotificationPermissionSetLabelParam}.
 */
export interface NotificationPositionLabelParam {
    /** The position's name, never its label. */
    readonly position: string;
    /** The position's authored label as the producer read it: what the translation overlays, and the text when nothing resolves. */
    readonly fallback: string;
}

/**
 * [#42617] A `{{name}}` value that is the label of field `field` of the object
 * whose API name `object` holds, in the recipient's language, as
 * `GET /meta/object/:name` serves the field: `translateObject` over the
 * object's served field and its packaged base, with the metadata route's
 * resolve options. `fallback` is the text when nothing resolves.
 */
export interface NotificationFieldLabelParam {
    /** The object's API name (`crm_deal`). */
    readonly object: string;
    /** The field's API name on that object (`amount`), never its label. */
    readonly field: string;
    readonly fallback: string;
}

/**
 * A notification's text as catalog keys (`EmitInput.keyedText`). At least one
 * of `titleKey` / `bodyKey`; a member left out is delivered as the literal.
 */
export interface NotificationTextKeys {
    /** `II18nService` key of the headline, e.g. `messages.approvalRequestedTitle`. */
    readonly titleKey?: string;
    /** `II18nService` key of the body, e.g. `messages.approvalRequestedBody`. */
    readonly bodyKey?: string;
    /** Values for the `{{name}}` holes of both entries. */
    readonly params?: Readonly<Record<string, NotificationTextParam>>;
}

/** A notification's rendered text — what a channel reads as `title` / `body`. */
export interface RenderedNotificationText {
    readonly title: string;
    readonly body: string;
}

/**
 * The slice of `II18nService` the render asks: `t()`, `getLocales()` to
 * negotiate when offered, and [#35384] the members an object label is resolved
 * by, as the metadata route reads them: `getTranslations()` per locale, and the
 * declared `getFallbackLocale()` / `getSourceLocale()` / `getDefaultLocale()`.
 */
export interface NotificationTextI18n {
    t(key: string, locale: string, params?: Record<string, unknown>): string;
    getLocales?(): string[];
    getTranslations?(locale: string): Record<string, unknown>;
    getFallbackLocale?(): string | undefined;
    getSourceLocale?(): string | undefined;
    getDefaultLocale?(): string;
    /** [#43800] Whether the package an item belongs to declared its language. */
    getPackageSourceLocale?(packageId: string): string | undefined;
}

/**
 * A catalog key: a face and an id, dot-separated (`messages.approvalRequestedTitle`,
 * `objects.crm_deal.label`). One segment alone never names an entry, because
 * `t()` walks the key from the root of a translation bundle and every bundle
 * entry lives under a face; refusing it at emit turns a key that could never
 * render into a loud error instead of a literal delivered forever.
 */
const CATALOG_KEY_SHAPE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+$/;

/** A `{{name}}` hole name, the one both `II18nService` implementations interpolate. */
const PARAM_NAME_SHAPE = /^\w+$/;

const TEXT_MEMBERS: ReadonlySet<string> = new Set(['titleKey', 'bodyKey', 'params']);
const KEYED_PARAM_MEMBERS: ReadonlySet<string> = new Set(['key', 'fallback']);
const OBJECT_LABEL_PARAM_MEMBERS: ReadonlySet<string> = new Set(['object', 'fallback']);
const PERMISSION_SET_LABEL_PARAM_MEMBERS: ReadonlySet<string> = new Set(['permissionSet', 'fallback']);
const POSITION_LABEL_PARAM_MEMBERS: ReadonlySet<string> = new Set(['position', 'fallback']);
const FIELD_LABEL_PARAM_MEMBERS: ReadonlySet<string> = new Set(['object', 'field', 'fallback']);
const LIST_PARAM_MEMBERS: ReadonlySet<string> = new Set(['list', 'separator']);
const LIST_ITEM_MEMBERS: ReadonlySet<string> = new Set(['key', 'params', 'fallback']);
const SENTENCE_PARAM_MEMBERS: ReadonlySet<string> = new Set(['key', 'params', 'fallback']);

/**
 * [#36853] The most items one list param holds. A list is rendered item by
 * item at every delivery and every inbox read, so it is bounded; an approval
 * slate is a handful of slots.
 */
export const NOTIFICATION_LIST_PARAM_MAX_ITEMS = 100;

/**
 * An object's API name: one segment of {@link CATALOG_KEY_SHAPE}, so every
 * object a `{ key: 'objects.<object>.label' }` param could name, the typed
 * param names too.
 */
const OBJECT_NAME_SHAPE = /^[A-Za-z0-9_-]+$/;

/**
 * [#42617] A permission set's, a position's or a field's name: the same one
 * segment, so every set or position a `{ key: 'permissions.<set>.label' }`
 * param could name, the typed param names too.
 */
const METADATA_NAME_SHAPE = OBJECT_NAME_SHAPE;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The first thing wrong with `value` as {@link NotificationTextKeys}, or `undefined`. */
function problemOf(value: unknown): string | undefined {
    if (!isPlainObject(value)) return 'must be an object';
    for (const member of Object.keys(value)) {
        if (!TEXT_MEMBERS.has(member)) {
            return `has an undeclared member '${member}' (declared: titleKey, bodyKey, params)`;
        }
    }
    for (const member of ['titleKey', 'bodyKey'] as const) {
        const key = value[member];
        if (key !== undefined && (typeof key !== 'string' || !CATALOG_KEY_SHAPE.test(key))) {
            return `.${member} must be a catalog key, a face and an id such as 'messages.myTitle' (got ${JSON.stringify(key)})`;
        }
    }
    if (value.titleKey === undefined && value.bodyKey === undefined) {
        return 'names neither titleKey nor bodyKey';
    }
    const params = value.params;
    if (params === undefined) return undefined;
    if (!isPlainObject(params)) return '.params must be an object';
    for (const [name, param] of Object.entries(params)) {
        if (!PARAM_NAME_SHAPE.test(name)) return `.params has a name '${name}' no {{hole}} can spell`;
        const problem = isPlainObject(param) && 'list' in param
            ? listParamProblem(`.params.${name}`, param)
            : scalarParamProblem(`.params.${name}`, param);
        if (problem !== undefined) return problem;
    }
    return undefined;
}

/** The first thing wrong with `param` as a {@link NotificationScalarParam} at `at`, or `undefined`. */
function scalarParamProblem(at: string, param: unknown): string | undefined {
    // [#42617] A sentence with params of its own: the one shape carrying `params`.
    if (isPlainObject(param) && 'params' in param) return sentenceParamProblem(at, param);
    return leafParamProblem(at, param);
}

/**
 * [#42617] The first thing wrong with `param` as a
 * {@link NotificationSentenceParam} at `at`, or `undefined`. One level deep:
 * each of its params is a scalar that fills a hole by itself.
 */
function sentenceParamProblem(at: string, param: Record<string, unknown>): string | undefined {
    for (const member of Object.keys(param)) {
        if (!SENTENCE_PARAM_MEMBERS.has(member)) return `${at} has an undeclared member '${member}' (declared: key, params, fallback)`;
    }
    if (typeof param.key !== 'string' || !CATALOG_KEY_SHAPE.test(param.key)) {
        return `${at}.key must be a catalog key such as 'messages.mySentence' (got ${JSON.stringify(param.key)})`;
    }
    if (typeof param.fallback !== 'string') return `${at}.fallback must be a string`;
    if (!isPlainObject(param.params)) return `${at}.params must be an object`;
    for (const [name, value] of Object.entries(param.params)) {
        if (!PARAM_NAME_SHAPE.test(name)) return `${at}.params has a name '${name}' no {{hole}} can spell`;
        if (isPlainObject(value) && 'list' in value) return `${at}.params.${name}: a sentence param's param cannot be a list`;
        if (isPlainObject(value) && 'params' in value) {
            return `${at}.params.${name}: a sentence param's param cannot be a sentence (one level deep)`;
        }
        const problem = leafParamProblem(`${at}.params.${name}`, value);
        if (problem !== undefined) return problem;
    }
    return undefined;
}

/** The first thing wrong with `param` as a scalar that fills a hole by itself (no sentence, no list), or `undefined`. */
function leafParamProblem(at: string, param: unknown): string | undefined {
    if (typeof param === 'string') return undefined;
    if (!isPlainObject(param)) {
        return `${at} must be a string, { key, fallback }, { key, params, fallback }, { object, fallback }, ` +
            '{ permissionSet, fallback }, { position, fallback }, { object, field, fallback } or { list, separator }';
    }
    // [#42617] A set's, a position's or a field's label, each a closed shape.
    if ('permissionSet' in param) {
        return namedLabelParamProblem(at, param, 'permissionSet', PERMISSION_SET_LABEL_PARAM_MEMBERS, "a permission set's name such as 'sales_manager'");
    }
    if ('position' in param) {
        return namedLabelParamProblem(at, param, 'position', POSITION_LABEL_PARAM_MEMBERS, "a position's name such as 'regional_manager'");
    }
    if ('field' in param) {
        const problem = namedLabelParamProblem(at, param, 'field', FIELD_LABEL_PARAM_MEMBERS, "a field's API name such as 'amount'");
        if (problem !== undefined) return problem;
        if (typeof param.object !== 'string' || !OBJECT_NAME_SHAPE.test(param.object)) {
            return `${at}.object must be an object's API name such as 'crm_deal' (got ${JSON.stringify(param.object)})`;
        }
        return undefined;
    }
    if ('object' in param) {
        for (const member of Object.keys(param)) {
            if (!OBJECT_LABEL_PARAM_MEMBERS.has(member)) {
                return `${at} has an undeclared member '${member}' (declared: object, fallback)`;
            }
        }
        if (typeof param.object !== 'string' || !OBJECT_NAME_SHAPE.test(param.object)) {
            return `${at}.object must be an object's API name such as 'crm_deal' (got ${JSON.stringify(param.object)})`;
        }
        if (typeof param.fallback !== 'string') return `${at}.fallback must be a string`;
        return undefined;
    }
    return keyedParamProblem(at, param);
}

/** [#42617] The first thing wrong with `param` as a typed label param naming its item by `member`, or `undefined`. */
function namedLabelParamProblem(
    at: string,
    param: Record<string, unknown>,
    member: 'permissionSet' | 'position' | 'field',
    members: ReadonlySet<string>,
    expected: string,
): string | undefined {
    for (const name of Object.keys(param)) {
        if (!members.has(name)) return `${at} has an undeclared member '${name}' (declared: ${[...members].join(', ')})`;
    }
    const value = param[member];
    if (typeof value !== 'string' || !METADATA_NAME_SHAPE.test(value)) {
        return `${at}.${member} must be ${expected} (got ${JSON.stringify(value)})`;
    }
    if (typeof param.fallback !== 'string') return `${at}.fallback must be a string`;
    return undefined;
}

/** The first thing wrong with `param` as `{ key, fallback }` at `at`, or `undefined`. */
function keyedParamProblem(at: string, param: Record<string, unknown>): string | undefined {
    for (const member of Object.keys(param)) {
        if (!KEYED_PARAM_MEMBERS.has(member)) return `${at} has an undeclared member '${member}' (declared: key, fallback)`;
    }
    if (typeof param.key !== 'string' || !CATALOG_KEY_SHAPE.test(param.key)) {
        return `${at}.key must be a catalog key such as 'objects.my_object.label' (got ${JSON.stringify(param.key)})`;
    }
    if (typeof param.fallback !== 'string') return `${at}.fallback must be a string`;
    return undefined;
}

/** [#36853] The first thing wrong with `param` as a {@link NotificationListParam} at `at`, or `undefined`. */
function listParamProblem(at: string, param: Record<string, unknown>): string | undefined {
    for (const member of Object.keys(param)) {
        if (!LIST_PARAM_MEMBERS.has(member)) return `${at} has an undeclared member '${member}' (declared: list, separator)`;
    }
    const list = param.list;
    if (!Array.isArray(list) || list.length === 0) return `${at}.list must be a non-empty array`;
    if (list.length > NOTIFICATION_LIST_PARAM_MAX_ITEMS) {
        return `${at}.list holds ${list.length} items (at most ${NOTIFICATION_LIST_PARAM_MAX_ITEMS})`;
    }
    if (!isPlainObject(param.separator)) return `${at}.separator must be { key, fallback }`;
    const separator = keyedParamProblem(`${at}.separator`, param.separator);
    if (separator !== undefined) return separator;
    for (const [i, item] of list.entries()) {
        const itemAt = `${at}.list[${i}]`;
        if (!isPlainObject(item)) return `${itemAt} must be { key, params?, fallback }`;
        for (const member of Object.keys(item)) {
            if (!LIST_ITEM_MEMBERS.has(member)) return `${itemAt} has an undeclared member '${member}' (declared: key, params, fallback)`;
        }
        if (typeof item.key !== 'string' || !CATALOG_KEY_SHAPE.test(item.key)) {
            return `${itemAt}.key must be a catalog key such as 'messages.mySentence' (got ${JSON.stringify(item.key)})`;
        }
        if (typeof item.fallback !== 'string') return `${itemAt}.fallback must be a string`;
        if (item.params === undefined) continue;
        if (!isPlainObject(item.params)) return `${itemAt}.params must be an object`;
        for (const [name, value] of Object.entries(item.params)) {
            if (!PARAM_NAME_SHAPE.test(name)) return `${itemAt}.params has a name '${name}' no {{hole}} can spell`;
            if (isPlainObject(value) && 'list' in value) return `${itemAt}.params.${name}: a list item's param cannot be a list`;
            const problem = scalarParamProblem(`${itemAt}.params.${name}`, value);
            if (problem !== undefined) return problem;
        }
    }
    return undefined;
}

/**
 * Refuse a malformed {@link NotificationTextKeys} — `emit()` calls this before
 * it writes anything. The shape is closed: an undeclared member (a `title`
 * spelled for `titleKey`) is refused rather than ignored, so a producer that
 * meant to key its text cannot ship one that silently never renders.
 */
export function assertNotificationTextKeys(value: unknown): asserts value is NotificationTextKeys {
    const problem = problemOf(value);
    if (problem !== undefined) {
        throw new TypeError(`messaging: emit() keyedText ${problem}`);
    }
}

/**
 * The keys a stored delivery row carries, or `undefined` when it carries none
 * (or none that `emit()` could have written — the row is then delivered as its
 * literal text, which is what it held all along).
 */
export function readNotificationTextKeys(value: unknown): NotificationTextKeys | undefined {
    if (value === undefined || problemOf(value) !== undefined) return undefined;
    return value as NotificationTextKeys;
}

export interface NotificationTextRendererOptions {
    /** Resolve the data engine — the recipient's `sys_user.locale` is read from it. */
    getData(): IDataEngine | undefined;
    /** Resolve the `i18n` service, probed at render time. `undefined` ⇒ the literal text. */
    getI18n(): NotificationTextI18n | undefined;
    /** The DEPLOYMENT DEFAULT locale of the notification's organization — the second rung of the recipient chain (#13881). */
    getDefaultLocale?(organizationId?: string): DeploymentDefaultLocale;
    /** User identity object the recipient's locale is read from (default `sys_user`). */
    userObject?: string;
    logger?: { warn(...args: unknown[]): void };
}

/** One notification to render for a recipient: its keys (absent ⇒ literal) and its literal text. */
export interface NotificationTextItem {
    readonly keys?: NotificationTextKeys;
    readonly literal: RenderedNotificationText;
}

/**
 * Renders {@link NotificationTextKeys} for one recipient. One instance per
 * messaging composition: the plugin hands the same one to the service (inline
 * fan-out) and to the dispatcher (durable path), so both paths answer one
 * recipient one way.
 */
export class NotificationTextRenderer {
    private readonly userObject: string;
    /** `key|locale` pairs whose miss has been said — said once, the lookup is not cached. */
    private readonly announcedMisses = new Set<string>();

    constructor(private readonly opts: NotificationTextRendererOptions) {
        this.userObject = opts.userObject ?? USER_OBJECT;
    }

    /**
     * The recipient's language: their own `sys_user.locale`, else the
     * deployment default, through the one chain (`resolveDeliveryLocale`).
     * A failed read costs the language, never the delivery.
     */
    async recipientLocale(recipient: string, organizationId?: string): Promise<string | undefined> {
        const data = this.opts.getData();
        let own: unknown;
        if (data) {
            try {
                // The explicit system opt-in — see FAN_OUT_SYSTEM_CONTEXT: the
                // recipient's language, read to render a delivery to them.
                const user = await data.findOne(
                    this.userObject,
                    { where: { id: recipient }, fields: [RECIPIENT_LOCALE_FIELD] },
                    { context: FAN_OUT_SYSTEM_CONTEXT },
                );
                own = (user as Record<string, unknown> | null | undefined)?.[RECIPIENT_LOCALE_FIELD];
            } catch (err) {
                this.opts.logger?.warn(
                    `[messaging] locale lookup for '${recipient}' failed (${(err as Error)?.message ?? String(err)}); ` +
                    'rendering its notification text in the deployment default',
                );
            }
        }
        return resolveDeliveryLocale(own, () => this.opts.getDefaultLocale?.(organizationId));
    }

    /**
     * Render every item for ONE recipient: one locale read for the lot, and
     * none when no item carries keys or no `i18n` service is registered.
     * `organizationId` is the notification's: whose default language answers
     * for a recipient with none of their own.
     */
    async renderAllFor(
        recipient: string,
        items: readonly NotificationTextItem[],
        organizationId?: string,
    ): Promise<RenderedNotificationText[]> {
        if (!items.some((item) => item.keys)) return items.map((item) => item.literal);
        const i18n = this.i18n();
        if (!i18n) return items.map((item) => item.literal);
        const locale = await this.recipientLocale(recipient, organizationId);
        return items.map((item) => (item.keys ? this.renderWith(i18n, item.keys, item.literal, locale) : item.literal));
    }

    /** Render one notification's text for `recipient`. */
    async renderFor(
        recipient: string,
        keys: NotificationTextKeys,
        literal: RenderedNotificationText,
        organizationId?: string,
    ): Promise<RenderedNotificationText> {
        const [rendered] = await this.renderAllFor(recipient, [{ keys, literal }], organizationId);
        return rendered;
    }

    /** Render `keys` in `locale` (`undefined` ⇒ {@link DEFAULT_LOCALE}), falling back to `literal` per member. */
    render(
        keys: NotificationTextKeys,
        literal: RenderedNotificationText,
        locale: string | undefined,
    ): RenderedNotificationText {
        const i18n = this.i18n();
        return i18n ? this.renderWith(i18n, keys, literal, locale) : literal;
    }

    /**
     * [#32240] Render a STORED notification's `keys` for a READER whose
     * request locale is `locale` — the inbox read (`inbox-reader-locale.ts`).
     * The same render as delivery, member by member over `literal` (the text
     * stored at delivery), with one difference: a key the catalog cannot
     * answer is not announced, because nothing was delivered — the stored
     * text is simply served. `undefined` when no `i18n` service is
     * registered, so the caller leaves the row as stored.
     */
    renderForReader(
        keys: NotificationTextKeys,
        literal: RenderedNotificationText,
        locale: string,
    ): RenderedNotificationText | undefined {
        const i18n = this.i18n();
        return i18n ? this.renderWith(i18n, keys, literal, locale, false) : undefined;
    }

    private i18n(): NotificationTextI18n | undefined {
        try {
            const service = this.opts.getI18n();
            return service && typeof service.t === 'function' ? service : undefined;
        } catch {
            return undefined;
        }
    }

    private renderWith(
        i18n: NotificationTextI18n,
        keys: NotificationTextKeys,
        literal: RenderedNotificationText,
        requested: string | undefined,
        announceMisses = true,
    ): RenderedNotificationText {
        const locale = negotiatedLocale(i18n, requested ?? DEFAULT_LOCALE);
        const params: Record<string, string> = {};
        // [#35384] Built on the first object label this render asks, once.
        let translation: { value: MetaLabelTranslation | undefined } | undefined;
        const meta = (): MetaLabelTranslation | undefined =>
            (translation ??= { value: metaLabelTranslation(i18n, locale) }).value;
        const scalar = (param: NotificationScalarParam): string => {
            if (typeof param === 'string') return param;
            // [#42617] A sentence with its own params, each a scalar that fills a hole by itself.
            if ('params' in param) {
                const own: Record<string, string> = {};
                for (const [hole, value] of Object.entries(param.params)) own[hole] = scalar(value);
                return lookup(i18n, param.key, locale, own) ?? param.fallback;
            }
            // [#42617] A set's, a position's, a field's label: metadata, never `t()`.
            if ('permissionSet' in param) return this.securityCatalogLabel(meta(), 'permission', param.permissionSet, param.fallback) ?? param.fallback;
            if ('position' in param) return this.securityCatalogLabel(meta(), 'position', param.position, param.fallback) ?? param.fallback;
            if ('field' in param) return this.fieldLabel(meta(), param.object, param.field) ?? param.fallback;
            if ('object' in param) return this.objectLabel(meta(), param.object) ?? param.fallback;
            return lookup(i18n, param.key, locale) ?? param.fallback;
        };
        for (const [name, param] of Object.entries(keys.params ?? {})) {
            if (typeof param === 'object' && 'list' in param) {
                // [#36853] Each item its own sentence in the recipient's
                // language, with its own params, joined by the separator entry.
                const items = param.list.map((item) => {
                    const itemParams: Record<string, string> = {};
                    for (const [hole, value] of Object.entries(item.params ?? {})) itemParams[hole] = scalar(value);
                    return lookup(i18n, item.key, locale, itemParams) ?? item.fallback;
                });
                params[name] = items.join(lookupSeparator(i18n, param.separator.key, locale) ?? param.separator.fallback);
            } else {
                params[name] = scalar(param);
            }
        }
        const entry = (key: string): string | undefined => announceMisses
            ? this.entry(i18n, key, locale, params)
            : lookup(i18n, key, locale, params);
        return {
            title: keys.titleKey ? (entry(keys.titleKey) ?? literal.title) : literal.title,
            body: keys.bodyKey ? (entry(keys.bodyKey) ?? literal.body) : literal.body,
        };
    }

    /**
     * [#35384] The label of `objectName` as `GET /meta/object/:name` serves it
     * in the options' locale: `translateObject` over the object's served
     * definition (`getSchema`, its `label` a code extension's rename included)
     * with its packaged base (`registry.getPackagedObjectBase`, ADR-0029
     * D9.2a), the two reads the metadata route's own accessors make, off the
     * data engine this renderer already reads recipients from. `undefined`
     * when nothing resolves: no translation to resolve with, no engine that
     * knows the object, or a throw (a misbehaving service costs the language,
     * never the delivery).
     */
    private objectLabel(translation: MetaLabelTranslation | undefined, objectName: string): string | undefined {
        if (!translation) return undefined;
        try {
            const data = this.opts.getData() as unknown as ObjectLabelSource | undefined;
            const def = servedObjectDef(data, objectName);
            const served = labelText(def?.label);
            const doc: ObjectLike = { name: objectName, ...(served !== undefined ? { label: served } : {}) };
            const packagedBase = packagedBaseOf(data, objectName);
            return labelText(translateObject(doc, translation.bundle, {
                ...translation.optionsFor(itemOwnerPackageId(packagedBase, def)),
                ...(packagedBase !== undefined ? { packagedBase } : {}),
            }).label);
        } catch {
            return undefined;
        }
    }

    /**
     * [#42617] The label of field `fieldName` of `objectName` as
     * `GET /meta/object/:name` serves the field in the options' locale:
     * `translateObject` over the object's served field (its `label`, a
     * code extension's rename included) with the object's packaged base, the
     * same reads {@link objectLabel} makes. `undefined` when nothing resolves.
     */
    private fieldLabel(translation: MetaLabelTranslation | undefined, objectName: string, fieldName: string): string | undefined {
        if (!translation) return undefined;
        try {
            const data = this.opts.getData() as unknown as ObjectLabelSource | undefined;
            const def = servedObjectDef(data, objectName);
            const served = labelText(servedFieldDef(def, fieldName)?.label);
            const doc: ObjectLike = { name: objectName, fields: { [fieldName]: served !== undefined ? { label: served } : {} } };
            const packagedBase = packagedBaseOf(data, objectName);
            const translated = translateObject(doc, translation.bundle, {
                ...translation.optionsFor(itemOwnerPackageId(packagedBase, def)),
                ...(packagedBase !== undefined ? { packagedBase } : {}),
            }).fields as Record<string, { label?: unknown }> | undefined;
            return labelText(translated?.[fieldName]?.label);
        } catch {
            return undefined;
        }
    }

    /** {@link securityCatalogLabel}, by the package that ships the item. */
    private securityCatalogLabel(
        translation: MetaLabelTranslation | undefined,
        type: 'permission' | 'position',
        name: string,
        authored: string,
    ): string | undefined {
        let registry: unknown;
        try {
            registry = (this.opts.getData() as unknown as ObjectLabelSource | undefined)?.registry;
        } catch {
            // No engine to ask who ships it: read as a package that declares no language.
        }
        return securityCatalogLabel(translation, type, name, authored, registeredItemOwnerPackageId(registry, type, name));
    }

    /** A title/body entry, or `undefined` (said once per key and locale) when the catalog holds none. */
    private entry(
        i18n: NotificationTextI18n,
        key: string,
        locale: string,
        params: Record<string, string>,
    ): string | undefined {
        const text = lookup(i18n, key, locale, params);
        if (text === undefined) {
            const said = `${key}|${locale}`;
            if (!this.announcedMisses.has(said)) {
                this.announcedMisses.add(said);
                this.opts.logger?.warn(
                    `[messaging] notification text key '${key}' has no catalog entry for '${locale}' ` +
                    "(nor in the catalog's fallback locale); the emitter's literal text was delivered",
                );
            }
        }
        return text;
    }
}

/** What an object label is translated with: the bundle and the metadata route's `ResolveOptions`. */
interface MetaLabelTranslation {
    readonly bundle: TranslationBundle | undefined;
    /** [#43800] The options for one item, by the package that owns it. */
    readonly optionsFor: (ownerPackageId: string | undefined) => ResolveOptions;
}

/**
 * [#35384] What the metadata route (`GET /meta/object/:name`) translates an
 * object with, for a recipient in `locale`: the bundle, every locale `i18n`
 * holds keyed by locale (`translationBundleOf` in rest), and the
 * `ResolveOptions` that route builds, by the package that owns the item
 * (`itemTranslateOptions`, #43800). The locale is the negotiated one, as
 * objectql's refusal labels and the approvals reader hand it.
 *
 * `undefined` for a service that cannot hand its translations over (no
 * `getLocales` / `getTranslations`) or that throws: the param's fallback
 * stands.
 */
function metaLabelTranslation(i18n: NotificationTextI18n, locale: string): MetaLabelTranslation | undefined {
    if (typeof i18n.getLocales !== 'function' || typeof i18n.getTranslations !== 'function') return undefined;
    try {
        const bundle: Record<string, unknown> = {};
        for (const code of i18n.getLocales()) {
            const data = i18n.getTranslations(code);
            if (data && typeof data === 'object') bundle[code] = data;
        }
        return {
            bundle: Object.keys(bundle).length > 0 ? (bundle as TranslationBundle) : undefined,
            optionsFor: (owner) => itemTranslateOptions(i18n, locale, owner),
        };
    } catch {
        return undefined;
    }
}

/**
 * [#35384] Where an object's label is served from: the data engine's
 * `getSchema(name)` (the served definition) and `registry.getPackagedObjectBase(name)`
 * (the packaged declaration). Each member is feature-detected.
 */
interface ObjectLabelSource {
    getSchema?(objectName: string): unknown;
    registry?: unknown;
}

/** The object's served definition, `undefined` when the source cannot answer. */
function servedObjectDef(source: ObjectLabelSource | undefined, objectName: string): Record<string, unknown> | undefined {
    if (!source || typeof source.getSchema !== 'function') return undefined;
    try {
        const def = source.getSchema(objectName);
        return def && typeof def === 'object' ? (def as Record<string, unknown>) : undefined;
    } catch {
        return undefined;
    }
}

/** [#42617] Field `fieldName` of a served object definition, whether its `fields` is a map or a list. */
function servedFieldDef(def: Record<string, unknown> | undefined, fieldName: string): Record<string, unknown> | undefined {
    const fields = def?.fields;
    const field = Array.isArray(fields)
        ? fields.find((f) => (f as { name?: unknown } | null)?.name === fieldName)
        : fields && typeof fields === 'object' ? (fields as Record<string, unknown>)[fieldName] : undefined;
    return field && typeof field === 'object' ? (field as Record<string, unknown>) : undefined;
}

/**
 * [#42617] The label of a permission set or a position as `GET /meta/permission`
 * / `GET /meta/position` serves it in the options' locale: the spec's
 * translator of its type over `{ name, label: authored }`. `undefined` when
 * there is no translation to resolve with, or a throw.
 */
function securityCatalogLabel(
    translation: MetaLabelTranslation | undefined,
    type: 'permission' | 'position',
    name: string,
    authored: string,
    owner: string | undefined,
): string | undefined {
    if (!translation) return undefined;
    try {
        const doc: SecurityCatalogItemLike = { name, label: authored };
        const translate = type === 'permission' ? translatePermissionSet : translatePosition;
        return labelText(translate(doc, translation.bundle, translation.optionsFor(owner)).label);
    } catch {
        return undefined;
    }
}

/** The object's packaged base, `undefined` when none is known (the translator then answers from the catalog). */
function packagedBaseOf(source: ObjectLabelSource | undefined, objectName: string): unknown {
    const registry = source?.registry as { getPackagedObjectBase?: (name: string) => unknown } | undefined;
    if (!registry || typeof registry.getPackagedObjectBase !== 'function') return undefined;
    try {
        const base = registry.getPackagedObjectBase(objectName);
        return base && typeof base === 'object' ? base : undefined;
    } catch {
        return undefined;
    }
}

/** A non-blank label, or `undefined`. */
function labelText(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

/** `t()`'s answer, or `undefined` for a miss (`t()` echoes the key), an empty answer or a throw. */
function lookup(
    i18n: NotificationTextI18n,
    key: string,
    locale: string,
    params?: Record<string, string>,
): string | undefined {
    try {
        const text = params && Object.keys(params).length > 0 ? i18n.t(key, locale, params) : i18n.t(key, locale);
        return typeof text === 'string' && text.trim().length > 0 && text !== key ? text : undefined;
    } catch {
        // A misbehaving i18n service costs the language, never the delivery.
        return undefined;
    }
}

/**
 * [#36853] A list param's joining text, or `undefined` for a miss. Unlike
 * {@link lookup} it keeps an answer that is only whitespace or punctuation
 * (`', '`, `'、'`): a separator is not a sentence. An empty answer and the
 * echoed key are still misses.
 */
function lookupSeparator(i18n: NotificationTextI18n, key: string, locale: string): string | undefined {
    try {
        const text = i18n.t(key, locale);
        return typeof text === 'string' && text.length > 0 && text !== key ? text : undefined;
    } catch {
        return undefined;
    }
}

/**
 * The locale `i18n` can ANSWER in, for the locale the recipient holds:
 * `resolveBundleLocale` over what `getLocales()` reports. The requested tag
 * passes through untouched when there is nothing to negotiate against.
 */
function negotiatedLocale(i18n: NotificationTextI18n, requested: string): string {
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
