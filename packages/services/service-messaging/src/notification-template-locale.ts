// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The language a `sys_notification_template` row is stored in when the write
 * names none (#47387): the organization's text language, never a fixed one.
 *
 * The object used to declare `defaultValue: 'en'`. The template store reads a
 * row by its exact language and only walks DOWN from the recipient's, so in an
 * organization whose people read Chinese a template left at that default was
 * never rendered for any of them, and nothing said so.
 *
 * A `defaultValue` cannot express the replacement: a literal is one language
 * for every organization, and the expression scope carries no language. So the
 * object declares none, and this `beforeInsert` hook supplies it, before the
 * record is validated: a write that leaves the language out still succeeds.
 * The console's create form opens on `organizationLocale` from
 * `GET /auth/me/localization`, which reads the same two rungs (the setting,
 * then the app's default) but offers no guess to a person who can pick. The two
 * ends differ where a rung is missing:
 *  - neither names a language: that answer is `null` and the form opens empty;
 *    this hook stores `en`;
 *  - the host registers no `localization.locale` setting: that answer is `null`,
 *    with a warning on each call; this hook takes the app's default.
 *
 * Insert only. A stored row keeps the language it says, and an update that
 * leaves `locale` out leaves it alone. A blank string is a value somebody
 * wrote, not an omission, and stays the `required` rule's to refuse.
 *
 * Deliberately not here: a guess when the setting cannot be READ. The
 * organization's choice may exist, so the read's error reaches the writer
 * instead of another language being stored over it (`readOrganizationTextLocale`).
 */

import { readOrganizationTextLocale } from '@objectstack/core';
import { TEMPLATE_OBJECT } from './template-renderer.js';

/** The hook registry's package id for this binding (unbound by it at teardown). */
export const TEMPLATE_LOCALE_HOOK_PACKAGE = 'service-messaging:notification-template-locale';

/** What a template is stored in where neither the organization nor the app names a language. */
export const UNNAMED_TEMPLATE_LOCALE = 'en';

/** The engine surface the hook binds through: `ObjectQL`'s hook registry. */
export interface TemplateLocaleHookEngine {
    registerHook?: (
        event: string,
        handler: (ctx: any) => void | Promise<void>,
        options?: { object?: string | string[]; priority?: number; packageId?: string },
    ) => void;
    unregisterHooksByPackage?: (packageId: string) => number;
}

/**
 * The language of a new template in `organizationId`: Setup's Default language
 * when somebody set it, else the app's declared `i18n.defaultLocale`, else
 * {@link UNNAMED_TEMPLATE_LOCALE}. A settings read that fails rejects.
 */
export async function readTemplateLocale(
    getService: (name: string) => unknown,
    organizationId: string | undefined,
): Promise<string> {
    return (await readOrganizationTextLocale(getService, organizationId)) ?? UNNAMED_TEMPLATE_LOCALE;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Bind the hook on the engine. Re-binding replaces the previous binding rather
 * than stacking a second one. Returns `false` when the engine exposes no hook
 * registry, so the caller can say so.
 */
export function bindTemplateLocale(
    engine: TemplateLocaleHookEngine | null | undefined,
    localeFor: (organizationId: string | undefined) => Promise<string>,
): boolean {
    if (!engine || typeof engine.registerHook !== 'function') return false;
    unbindTemplateLocale(engine);
    engine.registerHook(
        'beforeInsert',
        async (ctx) => {
            if (ctx?.object !== undefined && ctx.object !== TEMPLATE_OBJECT) return;
            const data = ctx?.input?.data;
            if (!isRecord(data) || data.locale != null) return;
            const organizationId = ctx?.session?.organizationId;
            data.locale = await localeFor(typeof organizationId === 'string' ? organizationId : undefined);
        },
        { object: TEMPLATE_OBJECT, priority: 5, packageId: TEMPLATE_LOCALE_HOOK_PACKAGE },
    );
    return true;
}

/** Unbind the hook (plugin teardown). */
export function unbindTemplateLocale(engine: TemplateLocaleHookEngine | null | undefined): void {
    if (engine && typeof engine.unregisterHooksByPackage === 'function') {
        engine.unregisterHooksByPackage(TEMPLATE_LOCALE_HOOK_PACKAGE);
    }
}
