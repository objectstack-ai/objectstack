// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The i18n catalog this deployment serves, read off the `i18n` service:
 * packaged and stored translations in one, language tag to that language's
 * texts. Two readers: the save and migration paths that fold a served echo back
 * (`registeredTranslationBundle`, which must refuse when the catalog cannot be
 * read), and the authoring gate's dataset advisory, which then says nothing.
 */

import { PLATFORM_LOCALE_TAGS, platformLocaleTagOf } from '@objectstack/spec/system';

type Services = { get(name: string): unknown } | undefined;

/**
 * The catalog, or `undefined` when there is no i18n service to read, or nothing
 * in it. A service that throws throws here. A platform locale that the service
 * does not declare but answers for (an alias) is included under its own tag.
 */
export function readServedTranslations(services: Services): Record<string, unknown> | undefined {
    const service = services?.get('i18n') as any;
    if (!service || typeof service.getLocales !== 'function' || typeof service.getTranslations !== 'function') {
        return undefined;
    }
    const bundle: Record<string, unknown> = {};
    const locales: string[] = service.getLocales();
    for (const locale of locales) {
        const data = service.getTranslations(locale);
        if (data && typeof data === 'object') bundle[locale] = data;
    }
    const declared = new Set(locales.map((locale) => platformLocaleTagOf(locale)));
    for (const tag of locales.length > 0 ? PLATFORM_LOCALE_TAGS : []) {
        if (declared.has(tag)) continue;
        const data = service.getTranslations(tag);
        if (data && typeof data === 'object' && Object.keys(data).length > 0) bundle[tag] = data;
    }
    return Object.keys(bundle).length > 0 ? bundle : undefined;
}

/**
 * [#48415] The catalog for an advisory: a service that fails is said once, at
 * `warn`, and answers `undefined`, so the save goes on without the advisory.
 */
export function servedTranslationsForAdvisory(services: Services): Record<string, unknown> | undefined {
    try {
        return readServedTranslations(services);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(`[metadata] The translations could not be read (${reason}), so the dataset write is not compared with them.`);
        return undefined;
    }
}
