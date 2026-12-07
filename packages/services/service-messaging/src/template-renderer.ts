// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine } from '@objectstack/spec/contracts';
import { FAN_OUT_SYSTEM_CONTEXT } from './fan-out-system-context.js';
import { normalizeRecipientLocale } from './recipient-locale.js';
import { isPlatformInlineImageHole, type PlatformInlineImages } from './platform-inline-image-holes.js';

/** The object notification templates live in. */
export const TEMPLATE_OBJECT = 'sys_notification_template';

/** Default locale used when a delivery carries none. */
export const DEFAULT_LOCALE = 'en';

/** A loaded template row (the columns the renderer reads). */
export interface NotificationTemplateRow {
    subject?: string | null;
    body?: string | null;
    format?: 'markdown' | 'html' | 'text' | 'mjml' | null;
}

/**
 * The columns {@link renderNotification} reads off a row: the store's send-time
 * read and the preview door (`notification-template-preview-routes.ts`) both
 * ask for exactly these, so a preview renders the same text a send does.
 */
export const TEMPLATE_RENDER_FIELDS = ['subject', 'body', 'format'] as const;

/** The rendered artifact a channel turns into its transport payload. */
export interface RenderedNotification {
    subject: string;
    /** Set when the template/format is HTML-ish (html/mjml). */
    html?: string;
    /** Set otherwise (markdown/text, or the no-template fallback). */
    text?: string;
}

/**
 * Render context: the event payload plus a few top-level conveniences so a
 * template can write `{{ title }}` as well as `{{ payload.title }}`.
 */
export interface RenderInput {
    topic: string;
    payload: Record<string, unknown>;
    /** Resolved title/body from the notification (fallback when no template). */
    title?: string;
    body?: string;
}

const TOKEN = /\{\{\s*([\w.$]+)\s*\}\}/g;

/** One hole the renderer substitutes: its span in the template, braces included, and the path it reads. */
export interface TemplateHole {
    start: number;
    end: number;
    text: string;
    path: string;
}

/**
 * Every hole {@link interpolate} and {@link renderNotification} substitute in
 * `template`, in order. It reads the renderer's own grammar ({@link TOKEN}), so
 * the placement judge the template object's save hooks run
 * (`template-hole-placement.ts`) judges exactly the spans this module replaces —
 * never text it leaves verbatim, never a span it misses.
 */
export function templateHoles(template: string): TemplateHole[] {
    if (!template) return [];
    const holes: TemplateHole[] = [];
    for (const m of template.matchAll(TOKEN)) {
        const start = m.index ?? 0;
        holes.push({ start, end: start + m[0].length, text: m[0], path: m[1] });
    }
    return holes;
}

/**
 * Whether a template row's `format` sends its body to the `html` face, where
 * every hole is HTML-encoded (see {@link renderNotification}). One spelling for
 * the renderer and the placement judge, so the rows the judge holds to the
 * placement rule are exactly the rows rendered with that encoding.
 */
export function isHtmlFormat(format: unknown): boolean {
    return format === 'html' || format === 'mjml';
}

/** How one hole's value is encoded for the face it lands in. */
type HoleEncoder = (value: string) => string;

const verbatim: HoleEncoder = (value) => value;

/**
 * Encode a value for an HTML face: element text and quoted attribute values
 * both, so a hole is safe in either position. Every character survives — a
 * mail client decodes the entity back on display — so nothing a user typed is
 * stripped or refused; it is only kept from being read as markup.
 */
const escapeHtml: HoleEncoder = (value) =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

/**
 * Declarative `{{ path.to.value }}` interpolation over a context object. No
 * logic, no conditionals — templates stay auditable metadata (a deliberate
 * low-code constraint). An unknown path renders to an empty string. This is the
 * single, linear-time substitution pass; it never evaluates template code.
 *
 * Values render verbatim: this is the PLAIN-TEXT face (a subject, a text body,
 * an SMS). An HTML face goes through {@link renderNotification}, which encodes
 * every hole for markup.
 */
export function interpolate(template: string, context: Record<string, unknown>): string {
    return substitute(template, context, verbatim);
}

function substitute(
    template: string,
    context: Record<string, unknown>,
    encode: HoleEncoder,
    platform?: { images: PlatformInlineImages | undefined },
): string {
    if (!template) return '';
    return template.replace(TOKEN, (_m, path: string) => {
        // A platform-built inline-image hole (`platform-inline-image-holes.ts`)
        // never reads the payload: its value is the platform's markup on the
        // html face, and nothing anywhere else.
        if (platform && isPlatformInlineImageHole(path)) return platform.images?.[path] ?? '';
        const v = lookup(context, path);
        return v == null ? '' : encode(String(v));
    });
}

function lookup(ctx: Record<string, unknown>, path: string): unknown {
    let cur: unknown = ctx;
    for (const key of path.split('.')) {
        if (cur == null || typeof cur !== 'object') return undefined;
        cur = (cur as Record<string, unknown>)[key];
    }
    return cur;
}

/**
 * Render a notification for a channel. With a template, `subject`/`body` are
 * interpolated and `body` is routed to `html` (html/mjml) or `text`
 * (markdown/text). With no template, fall back to the notification's
 * `title`/`body` (the P0/P1 behavior) as `subject`/`text`.
 *
 * ## Each face is encoded for its own context (ruling 3C on #25040)
 *
 * A payload carries text fields — a person's display name, a record title, a
 * comment — and a display name may contain any character. The rule is that the
 * stored text is never stripped or refused; the OUTLET that renders it into
 * HTML escapes it, by default. So:
 *
 *  - an `html` / `mjml` body is markup: every hole's value is HTML-escaped. The
 *    template's own markup is the author's and renders as written; only the
 *    values are encoded. There is no unescaped hole form here — a template that
 *    needs a pre-rendered fragment is an email template (`sys_email_template`,
 *    named in a notify step's `template`), whose renderer has one. An `mjml`
 *    body is not compiled: it reaches the `html` face as written.
 *  - that encoding is right in element text and in a quoted plain-text
 *    attribute value, and in no other place a hole can sit, so a row whose
 *    html / mjml body puts a hole anywhere else is refused when it is saved
 *    (ruling `6335348115` on #25082, `template-hole-placement.ts`). A row stored
 *    before that rule keeps rendering here unchanged.
 *  - the subject and a `markdown` / `text` body are plain text: values render
 *    verbatim, because an entity in plain text is a corrupted character.
 *
 * ## The one named exception: platform-built inline images
 *
 * A hole on the closed list `PLATFORM_INLINE_IMAGE_HOLES`
 * (`platform-inline-image-holes.ts`, today `sender_avatar`) renders the
 * markup in `images` unescaped on the `html` face — the exception to "no
 * unescaped hole form" above, recorded under ruling 3C (`6308462370`) and
 * ruling `6335348115`, decided by ruling 7473784420 (Q2 = A). Its value is
 * built by the platform (the email channel's inline picture), never read from
 * the payload, so no text field reaches the face unescaped. With no entry in
 * `images` — the preview door, a channel with no picture to attach — and on
 * every plain-text face, it renders empty. The save-time judge accepts such a
 * hole in element text only.
 */
export function renderNotification(
    template: NotificationTemplateRow | null | undefined,
    input: RenderInput,
    images?: PlatformInlineImages,
): RenderedNotification {
    const ctx: Record<string, unknown> = {
        ...input.payload,
        payload: input.payload,
        topic: input.topic,
        title: input.title ?? input.payload.title,
        body: input.body ?? input.payload.body,
    };

    if (template && (template.subject || template.body)) {
        const subject = substitute(String(template.subject ?? ''), ctx, verbatim, { images: undefined })
            || String(ctx.title ?? input.topic);
        const isHtml = isHtmlFormat(template.format);
        const renderedBody = substitute(
            String(template.body ?? ''),
            ctx,
            isHtml ? escapeHtml : verbatim,
            { images: isHtml ? images : undefined },
        );
        return isHtml ? { subject, html: renderedBody } : { subject, text: renderedBody };
    }

    // Generic fallback — no template for this (topic, channel, locale).
    return {
        subject: String(ctx.title ?? input.topic),
        text: String(ctx.body ?? ''),
    };
}

export interface NotificationTemplateStoreOptions {
    getData(): IDataEngine | undefined;
    objectName?: string;
}

/**
 * [#28919] The key the composition hands the store the stack's DECLARED
 * fallback locale under: a reader of `i18n.fallbackLocale` (else
 * `defaultLocale`), through the i18n service's `getFallbackLocale`, called at
 * each resolve so a service registered later is seen.
 *
 * Module-private on purpose: neither this symbol nor
 * {@link NotificationTemplateStoreWiring} is re-exported from the package
 * entry, so the published `NotificationTemplateStoreOptions` is unchanged. A
 * store built without it (any caller outside this package) walks the ladder
 * it always walked.
 */
export const TEMPLATE_DECLARED_FALLBACK_LOCALE: unique symbol = Symbol('notification-template.declared-fallback-locale');

/**
 * [#30509] The key the composition hands the store its
 * {@link BuiltinNotificationTemplates} under — the code-declared tier a
 * producer registers through `MessagingService.registerBuiltinTemplates`.
 * Module-private like {@link TEMPLATE_DECLARED_FALLBACK_LOCALE}, so the
 * published `NotificationTemplateStoreOptions` is unchanged.
 */
export const TEMPLATE_BUILTINS: unique symbol = Symbol('notification-template.builtins');

/** {@link NotificationTemplateStoreOptions} plus the in-package fallback reader and built-in tier. */
export type NotificationTemplateStoreWiring = NotificationTemplateStoreOptions & {
    [TEMPLATE_DECLARED_FALLBACK_LOCALE]?: () => string | undefined;
    [TEMPLATE_BUILTINS]?: BuiltinNotificationTemplates;
};

/** The formats a template row may declare (`sys_notification_template.format`). */
const TEMPLATE_FORMATS: ReadonlySet<string> = new Set(['markdown', 'html', 'text', 'mjml']);

/**
 * [#30509] A notification template a producer declares in code: the same
 * columns a `sys_notification_template` row carries, keyed by
 * `(topic, channel, locale)`, and never written to the database.
 *
 * It is the tier BELOW an organization's own row. ADR-0131 retired seeding
 * template rows: a row exists only when an organization authored it (§1.4),
 * so a producer that wants a channel to say more than the notification's
 * title and body declares it here instead, and an organization that later
 * authors a row at the same rung overrides it (the `phone-sms-texts.ts`
 * walk in plugin-auth, made a messaging capability).
 */
export interface BuiltinNotificationTemplate {
    readonly topic: string;
    readonly channel: string;
    readonly locale: string;
    readonly subject?: string;
    readonly body?: string;
    readonly format?: 'markdown' | 'html' | 'text' | 'mjml';
}

/**
 * [#30509] The code-declared template tier the store reads beneath the
 * organization's rows. One per messaging service; producers fill it through
 * `MessagingService.registerBuiltinTemplates`.
 *
 * A malformed declaration, or a second declaration of a `(topic, channel,
 * locale)` already declared, is refused at registration with a `TypeError`:
 * it is a producer bug, and a silent last-one-wins would let two producers
 * disagree about what one notification says without anyone seeing it.
 */
export class BuiltinNotificationTemplates {
    private readonly rows = new Map<string, NotificationTemplateRow>();

    register(templates: readonly BuiltinNotificationTemplate[]): void {
        if (!Array.isArray(templates)) {
            throw new TypeError('messaging: registerBuiltinTemplates() takes an array of templates');
        }
        const staged = new Map<string, NotificationTemplateRow>();
        for (const t of templates) {
            const problem = builtinTemplateProblem(t);
            if (problem) throw new TypeError(`messaging: registerBuiltinTemplates() ${problem}`);
            const key = builtinKey(t.topic, t.channel, t.locale);
            if (this.rows.has(key) || staged.has(key)) {
                throw new TypeError(
                    `messaging: registerBuiltinTemplates() the template for topic '${t.topic}', channel '${t.channel}', locale '${t.locale}' is already declared`,
                );
            }
            staged.set(key, {
                ...(t.subject !== undefined ? { subject: t.subject } : {}),
                ...(t.body !== undefined ? { body: t.body } : {}),
                ...(t.format !== undefined ? { format: t.format } : {}),
            });
        }
        for (const [key, row] of staged) this.rows.set(key, row);
    }

    /** The template declared for exactly this `(topic, channel, locale)`, else `null`. */
    get(topic: string, channel: string, locale: string): NotificationTemplateRow | null {
        return this.rows.get(builtinKey(topic, channel, locale)) ?? null;
    }
}

function builtinKey(topic: string, channel: string, locale: string): string {
    return JSON.stringify([topic, channel, locale]);
}

function builtinTemplateProblem(t: BuiltinNotificationTemplate | null | undefined): string | undefined {
    if (!t || typeof t !== 'object') return 'got a template that is not an object';
    for (const key of ['topic', 'channel', 'locale'] as const) {
        if (typeof t[key] !== 'string' || !t[key].trim()) return `got a template with no ${key}`;
    }
    for (const key of ['subject', 'body'] as const) {
        if (t[key] !== undefined && typeof t[key] !== 'string') return `got a template whose ${key} is not a string`;
    }
    if (!t.subject && !t.body) return `got a template for topic '${t.topic}' with neither a subject nor a body`;
    if (t.format !== undefined && !TEMPLATE_FORMATS.has(t.format)) {
        return `got a template for topic '${t.topic}' with format '${String(t.format)}' (one of ${[...TEMPLATE_FORMATS].join(', ')})`;
    }
    return undefined;
}

/**
 * Loads `sys_notification_template` rows by `(topic, channel, locale)` in the
 * recipient's organization, with a locale fallback: the named tag, its primary
 * subtag (`zh-CN` → `zh`), then the stack's declared fallback and its primary
 * subtag (#28919, the same rung the email template ladder reads since #28880),
 * then {@link DEFAULT_LOCALE}. The declared fallback is handed in by this
 * package's own composition; a call that names no locale reads
 * `DEFAULT_LOCALE` alone, and a store built without that reader skips the
 * rung. Best-effort: no data engine or a lookup error yields
 * `null` (→ the renderer's generic fallback), never a throw — a template outage
 * must not block delivery.
 *
 * ## A template is resolved in the recipient's organization (ADR-0131)
 *
 * `sys_notification_template` is organization-owned: a row is the organization
 * that authored it (ADR-0131 D1/D3), so the row a delivery renders is one its
 * OWN organization authored — `organizationId` is the delivery's
 * (`Notification.organizationId`, the organization the event row carries). The
 * read is keyed `where: { organization_id }`, the same spelling
 * `PreferenceResolver.loadRows` scopes its rows by.
 *
 *  - ⛔ Never drop the `organization_id` term. The read runs under the explicit
 *    system opt-in ({@link FAN_OUT_SYSTEM_CONTEXT}), which names no
 *    organization: here the term IS the organization boundary, as the
 *    `user_id` term is under `INBOX_SYSTEM_CONTEXT`.
 *  - A call that names no organization reads NO row and answers `null`, so the
 *    channel renders the producer's own title and body. There is no row with no
 *    organization (ADR-0131 D1), so there is no row such a delivery could own.
 *    The composed fan-out never hands a channel such a delivery: the event row
 *    takes its organization from the producer or from the engine's system-write
 *    rule (ADR-0131 D9), and an emit with neither is refused.
 *
 * ## The code-declared tier (#30509)
 *
 * A store composed with {@link BuiltinNotificationTemplates} reads them at
 * every rung of the same ladder, after the organization's row: the rung's
 * row, else the rung's built-in, else the next rung. So an organization's row
 * at a rung overrides the built-in there, and a built-in at a nearer rung
 * beats a row at a farther one, exactly as two rows would. The built-in is no
 * organization's (it is not stored), so a delivery with no organization, or a
 * store with no engine, still reads it. A failed row read still answers
 * `null`, as above: the delivery renders the producer's title and body, never
 * a built-in in place of a row the read could not see.
 */
export class NotificationTemplateStore {
    private readonly objectName: string;
    constructor(private readonly opts: NotificationTemplateStoreOptions) {
        this.objectName = opts.objectName ?? TEMPLATE_OBJECT;
    }

    async load(
        topic: string,
        channel: string,
        locale?: string,
        organizationId?: string,
    ): Promise<NotificationTemplateRow | null> {
        const builtins = (this.opts as NotificationTemplateStoreWiring)[TEMPLATE_BUILTINS];
        // [#30509] No engine or no organization reads no row, as before; the
        // code-declared tier is no organization's and needs no engine, so it
        // still answers.
        const data = organizationId ? this.opts.getData() : undefined;
        if (!data && !builtins) return null;
        const candidates = localeCandidates(locale, locale ? declaredFallbackLocale(this.opts) : undefined);
        for (const loc of candidates) {
            if (data) {
                try {
                    // The explicit system opt-in — see FAN_OUT_SYSTEM_CONTEXT: the
                    // recipient organization's template row, read to render a
                    // delivery to that recipient.
                    const row = await data.findOne(this.objectName, {
                        where: { organization_id: organizationId, topic, channel, locale: loc, is_active: true },
                        fields: [...TEMPLATE_RENDER_FIELDS],
                    }, { context: FAN_OUT_SYSTEM_CONTEXT });
                    if (row) return row as NotificationTemplateRow;
                } catch {
                    return null; // best-effort — fall back to generic rendering
                }
            }
            // [#30509] At each rung the organization's row first, the
            // code-declared template second, then the next rung.
            const builtin = builtins?.get(topic, channel, loc);
            if (builtin) return builtin;
        }
        return null;
    }
}

/**
 * The declared fallback, read now. A reader that is absent, answers no tag, or
 * throws contributes no rung: the declared fallback refines the ladder and
 * never costs the delivery its template.
 */
function declaredFallbackLocale(opts: NotificationTemplateStoreOptions): string | undefined {
    const read = (opts as NotificationTemplateStoreWiring)[TEMPLATE_DECLARED_FALLBACK_LOCALE];
    if (typeof read !== 'function') return undefined;
    try {
        return normalizeRecipientLocale(read());
    } catch {
        return undefined;
    }
}

/**
 * `en-US` (declared fallback `zh-CN`) → ['en-US','en','zh-CN','zh', DEFAULT_LOCALE];
 * dedups, keeps order. The fallback takes the same two steps as the named tag.
 */
function localeCandidates(locale?: string, declaredFallback?: string): string[] {
    const out: string[] = [];
    const push = (l?: string) => { if (l && !out.includes(l)) out.push(l); };
    const tagThenPrimary = (l?: string) => {
        push(l);
        if (l && l.includes('-')) push(l.split('-')[0]);
    };
    tagThenPrimary(locale);
    tagThenPrimary(declaredFallback);
    push(DEFAULT_LOCALE);
    return out;
}
