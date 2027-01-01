// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationCoverageResult, TranslationDiffItem } from '../system/translation.zod';

/**
 * II18nService - Internationalization Service Contract
 *
 * Defines the interface for translation and locale management in ObjectStack.
 * Concrete implementations (i18next, custom, etc.)
 * should implement this interface.
 *
 * Follows Dependency Inversion Principle - plugins depend on this interface,
 * not on concrete i18n library implementations.
 *
 * Aligned with CoreServiceName 'i18n' in core-services.zod.ts.
 */

export interface II18nService {
    /**
     * Translate a message key for a given locale
     * @param key - Translation key (e.g. 'o.account.label')
     * @param locale - BCP-47 locale code, written as the platform locale
     *   table's tag (e.g. 'en', 'zh-Hans', 'ja'); a legacy spelling of the same
     *   language ('zh-CN', 'ja-JP') is still accepted on read
     * @param params - Optional interpolation parameters
     * @returns Translated string, or the key itself if not found
     */
    t(key: string, locale: string, params?: Record<string, unknown>): string;

    /**
     * Get all translations for a locale
     * @param locale - BCP-47 locale code
     * @returns Translation data map
     */
    getTranslations(locale: string): Record<string, unknown>;

    /**
     * Load translations for a locale
     * @param locale - BCP-47 locale code
     * @param translations - Translation key-value data
     */
    loadTranslations(locale: string, translations: Record<string, unknown>): void;

    /**
     * List available locales
     * @returns Array of BCP-47 locale codes
     */
    getLocales(): string[];

    /**
     * Get the current default locale — the language a user who has not chosen
     * one is served (`i18n.defaultLocale`).
     *
     * [#15711 · #33634] Also the language the deployment's metadata labels are
     * authored in UNLESS the deployment declared otherwise: the serving layer
     * threads the authored language into the document translators'
     * `ResolveOptions.defaultLocale` (`@objectstack/spec/system`) as
     * {@link getSourceLocale} when that answers, else this, so a request for
     * the authored language answers with the authored label instead of
     * walking the declared fallback chain — the authored label IS that
     * language's text. Absent both, no request is treated as the authored one.
     * @returns BCP-47 locale code
     */
    getDefaultLocale?(): string;

    /**
     * Set the default locale
     * @param locale - BCP-47 locale code
     */
    setDefaultLocale?(locale: string): void;

    /**
     * The locale `t()` consults after the requested one — the deployment's
     * DECLARED fallback (`i18n.fallbackLocale`, else `defaultLocale`, the
     * collapse both boot paths perform before constructing the service:
     * `os serve` and the dev plugin hand `I18nServicePlugin`
     * `fallbackLocale || defaultLocale || 'en'`).
     *
     * [#14882] Declared so the serving layer can thread it into the
     * metadata-document translators (`@objectstack/spec/system`'s
     * `ResolveOptions.fallbackChain`). Those resolvers walk
     * `requested locale → fallback chain → authored label`, and without this
     * accessor no caller could tell them what the deployment declared, so the
     * chain fell to the resolver's literal `['en']`: a `zh-CN` workspace that
     * shipped a courtesy `en` bundle served ENGLISH bundle text to a `zh-CN`
     * request, ahead of its own authored Chinese labels, because `en` was
     * consulted before the authored label was ever reached.
     *
     * Contract for the value: it is the locale this service's own `t()` falls
     * back to, so a label resolved from a bundle by the document translators
     * and a message resolved by `t()` agree on which locale is consulted
     * second. `undefined` means NOTHING was declared — a provider that has no
     * fallback of its own omits the method or answers `undefined`, and the
     * serving layer then leaves the resolver's own default in place rather
     * than inventing a chain. [#15711] That default is `[]` (requested
     * locale, then the authored label), and a request for
     * {@link getDefaultLocale} never walks this chain at all. [#43803] One
     * for the same language in another script or region (`zh-TW` for `zh-CN`)
     * walks it only when it names that language.
     *
     * @returns BCP-47 locale code, or `undefined` when no fallback is declared
     */
    getFallbackLocale?(): string | undefined;

    /**
     * Set the locale `t()` consults after the requested one — the app's
     * DECLARED `i18n.fallbackLocale`.
     *
     * [#15694] The INJECTION counterpart of {@link getFallbackLocale}, and the
     * same threading `setDefaultLocale` and `setSupportedLocales` already get
     * from `AppPlugin.loadTranslations`: the declaration lives on the stack
     * artifact, which only the runtime app-plugin layer can see, so a provider
     * built without it (the kernel's in-memory fallback, auto-registered when
     * no i18n plugin is installed) has no other way to learn it. A provider
     * constructed WITH it — `FileI18nAdapter`, which both boot paths build
     * with `fallbackLocale || defaultLocale || 'en'` — omits this method and
     * keeps the value it was built with. It does implement `setDefaultLocale`
     * and `setSupportedLocales`; omitting a setter is per-value, not
     * per-provider.
     *
     * Why it exists: `i18n.fallbackLocale` is authorable
     * (`TranslationConfigSchema`), and until this was threaded it was INERT on
     * the in-memory provider. A stack declaring `defaultLocale: 'zh-CN'` with
     * `fallbackLocale: 'en'` answered a missing `zh-CN` key from `en` under
     * `I18nServicePlugin` and from `zh-CN` — i.e. not at all — under the
     * fallback. One declaration, two providers, two answers.
     *
     * Semantics implementations must honour:
     * - The value is the SECOND locale `t()` consults, per KEY, after the
     *   requested one — the same shape `FileI18nAdapter.t()` has. Not a
     *   whole-bundle swap: a requested locale that HAS a bundle but is missing
     *   the key must still reach the fallback.
     * - Never called means no declaration, which must keep the provider's
     *   existing behaviour exactly. An app that declares no `i18n.fallbackLocale`
     *   is not opting into a new chain.
     *
     * ⛔ Implementing this does NOT oblige implementing {@link getFallbackLocale}.
     * They answer different questions — what the provider was TOLD versus what
     * the serving layer may ASK it — and a provider whose accessor would have
     * to invent a value it was never given must keep omitting the accessor, so
     * the document translators fall to their own default rather than to a
     * derived one (#14882).
     *
     * @param locale - BCP-47 locale code
     */
    setFallbackLocale?(locale: string): void;

    /**
     * The language the deployment's inline metadata text is written in — the
     * DECLARED `i18n.sourceLocale`, the locale a plain-string `label:` IS the
     * text of.
     *
     * [#33634] Declared so the serving layer can thread the authored language
     * into the metadata-document translators' `ResolveOptions.defaultLocale`
     * (`@objectstack/spec/system`). Every caller that builds those options
     * holds only this service, and {@link getDefaultLocale} answers a
     * different question — which language a user who has not chosen one gets.
     * The two coincide for most stacks; for an app authored in English that
     * defaults its users to `zh-CN` they do not, and before this accessor an
     * `en` request walked the declared fallback chain (`zh-CN`) ahead of the
     * English inline label and was served the Chinese bundle row.
     *
     * Contract for the value: `undefined` means NOTHING was declared — a
     * provider that was never told omits the method or answers `undefined`,
     * and the serving layer then reads {@link getDefaultLocale} as the
     * authored language, exactly as a stack that declares no `sourceLocale`
     * always has. ⛔ A provider never answers this from `defaultLocale` itself:
     * that collapse is the CALLER's (`getSourceLocale?.() ?? getDefaultLocale?.()`),
     * so the accessor reports only what the deployment declared — the same
     * "report, never invent" stance {@link getFallbackLocale} takes.
     *
     * @returns BCP-47 locale code, or `undefined` when no source locale is declared
     */
    getSourceLocale?(): string | undefined;

    /**
     * Set the language the deployment's inline metadata text is written in —
     * the app's DECLARED `i18n.sourceLocale`.
     *
     * [#33634] The INJECTION counterpart of {@link getSourceLocale}, threaded
     * by `AppPlugin.loadTranslations` beside `setDefaultLocale` and
     * {@link setFallbackLocale}, for the same reason: the declaration lives on
     * the stack artifact, which only the runtime app-plugin layer can see.
     *
     * Semantics implementations must honour:
     * - Never called means no declaration, which must keep the provider's
     *   existing behaviour exactly: {@link getSourceLocale} keeps answering
     *   `undefined`. An app that declares no `i18n.sourceLocale` is not opting
     *   into anything.
     * - The value changes no `t()` lookup. It is the authored language of the
     *   METADATA labels the document translators resolve, not a locale in the
     *   message chain — `t()` keeps consulting the requested locale, then
     *   {@link getFallbackLocale}.
     *
     * ⛔ Implementing this does NOT oblige implementing {@link getSourceLocale},
     * the same per-value stance the fallback pair takes: they answer
     * different questions — what the provider was TOLD versus what the
     * serving layer may ASK it. A provider that implements one without the
     * other leaves the serving layer reading {@link getDefaultLocale} as the
     * authored language; the in-repo providers (`FileI18nAdapter`, the
     * kernel's in-memory fallback) implement both, because the getter answers
     * only what the setter was told and so never has to invent a value.
     *
     * @param locale - BCP-47 locale code
     */
    setSourceLocale?(locale: string): void;

    /**
     * The language ONE package's inline metadata text is written in: the
     * package's own declared `i18n.sourceLocale`, else its `i18n.defaultLocale`.
     *
     * [#43800] {@link getSourceLocale} answers for the deployment, and one
     * deployment holds packages written in different languages. A package that
     * declares no `i18n` said nothing about its language, so its labels are
     * looked up in the reader's own language and then read as authored: the
     * deployment's fallback is not consulted. A package that does declare one
     * keeps the deployment's chain, and this answer, not {@link getSourceLocale}'s,
     * is the authored language its reader is compared with (#44225). The rule itself is `itemTranslateOptions`
     * (`@objectstack/spec/system`); ⛔ a reader asks that, never this accessor.
     *
     * `undefined` means the package declared none, a package nobody told this
     * service about included. A provider that cannot tell omits the METHOD, and
     * every item then reads the deployment's chain, as before. ⛔ Never answered
     * from {@link getSourceLocale} or {@link getDefaultLocale}.
     *
     * @param packageId - The package that owns the item (`_packageId`)
     * @returns BCP-47 locale code, or `undefined` when the package declares none
     */
    getPackageSourceLocale?(packageId: string): string | undefined;

    /**
     * Record what {@link getPackageSourceLocale} answers for one package.
     *
     * [#43800] Called where a package's translations are loaded, the runtime
     * app plugin and the marketplace install door, whether or not the package
     * ships any (`recordPackageSourceLocales`, `@objectstack/core`). It changes
     * no `t()` lookup. `undefined` clears it: an uninstall, or a version that
     * declares no `i18n`.
     *
     * @param packageId - The package (app) id
     * @param locale - BCP-47 locale code, or `undefined` when none is declared
     */
    setPackageSourceLocale?(packageId: string, locale: string | undefined): void;

    /**
     * Narrow what `getLocales()` reports to the locales the APP declared
     * (`i18n.supportedLocales` on the stack artifact).
     *
     * [#7679] `getLocales()` on its own can only report what is LOADED, and
     * what is loaded is not the app's decision: every platform plugin pushes
     * its own `en/zh-CN/ja-JP/es-ES` bundle at `kernel:ready`, so a showcase
     * declaring `['en','zh-CN']` advertised four locales on
     * `GET /i18n/locales`. A picker built from that route then offers locales
     * in which only `sys_*` metadata is translated — a guaranteed
     * mixed-language session for everything the app owns.
     *
     * The declared set is only visible at the runtime app-plugin layer, which
     * is why it arrives here by injection rather than being read: this is the
     * same threading `setDefaultLocale` already gets from
     * `AppPlugin.loadTranslations`.
     *
     * Implementations MUST apply this as a filter at READ time, not as a prune
     * of what is stored. Bundles keep arriving after the app plugin has run
     * (the platform plugins' `kernel:ready` push), so a one-shot prune would
     * narrow only whatever happened to be loaded first. Narrowing is about
     * what is REPORTED; the extra bundles stay loaded and stay servable.
     *
     * Semantics implementations must honour, both covered by tests:
     * - Absent, empty, or a non-array → NO narrowing. An app that declares
     *   nothing keeps today's behaviour (report every loaded locale);
     *   narrowing it to zero or to the default alone would silently regress
     *   every app that never opted in.
     * - A declared locale with no loaded bundle is still REPORTED
     *   (declared-but-unserved), not silently intersected away. The
     *   declaration is the app's statement of intent, and a client that is
     *   handed a quietly shortened list has no way to see the gap. It also
     *   keeps the answer independent of plugin load order, which an
     *   intersection cannot be.
     *
     * @param locales - Declared BCP-47 locale codes, or `undefined` to clear
     */
    setSupportedLocales?(locales: readonly string[] | undefined): void;

    /**
     * Field labels for one object in one locale, keyed by field name.
     *
     * [#4127] A provider-supplied SHORTCUT, not the source of truth. Both
     * serving surfaces — the dispatcher's `/i18n/labels/:object/:locale` and
     * service-i18n's own mount — probe for it and, finding nothing, derive the
     * labels from the locale's loaded bundle (`resolveObjectFieldLabels`).
     * That derivation is the path every provider in this repo takes.
     *
     * It is declared anyway because both probes already existed and both call
     * sites documented it as "optional on `II18nService`" — which was simply
     * not true until now. An undeclared method probed in two places is how a
     * second, unwritten contract starts (#4087 is what that costs). A provider
     * that keeps labels somewhere the bundle cannot express — a translation
     * memory, a per-tenant override table — implements this and skips the
     * derivation; everyone else omits it and loses nothing.
     *
     * @param objectName - Object whose fields to label
     * @param locale - BCP-47 locale code
     * @returns Field name → label, for the fields this provider knows
     */
    getFieldLabels?(objectName: string, locale: string): Record<string, string>;

    // ── Whole-set replacement ──────────────────────────────────────────

    /**
     * Replace everything one package contributed to the static translation
     * layer: REPLACE, not merge — a key absent from the new set is removed.
     *
     * [#41419] Declared for the capability #41089 gave both in-repo engines
     * (`FileI18nAdapter.replacePackageTranslations` in
     * `@objectstack/service-i18n`, and the member of the kernel's in-memory
     * fallback, `createMemoryI18n()` in `@objectstack/core`). Two seams call
     * it under the package's id: the runtime app plugin when it loads an
     * app's bundles, and the marketplace install door on an install,
     * reinstall, upgrade and uninstall. Without it, {@link loadTranslations}
     * can only deep-merge, so a key an upgrade dropped and every key of an
     * uninstalled package stay served until the runtime restarts.
     *
     * Semantics implementations must honour:
     * - Rows this package loaded earlier, in whichever locales, are taken out
     *   before the new set goes in. Rows loaded under another package id, or
     *   with a bare {@link loadTranslations}, stay as they were.
     * - An empty set (`{}` or `[]`) withdraws the package: that is the
     *   uninstall, and a version that ships no translations at all.
     * - `bundles` is either one `locale → data` record, or the package's list
     *   of such records (`translations`), loaded in list order as that many
     *   {@link loadTranslations} calls would be. One language written two ways
     *   (`zh-CN`, `zh-Hans`) is one bundle, as on {@link loadTranslations}.
     *
     * Optional: an engine without it keeps working. The seams then fall back
     * to {@link loadTranslations} and warn once per service that removed keys
     * linger until a restart.
     *
     * @param packageId - The package (app) id the rows are held under
     * @param bundles - The package's complete new set, or `{}` to withdraw it
     */
    replacePackageTranslations?(
        packageId: string,
        bundles: Record<string, Record<string, unknown>> | ReadonlyArray<Record<string, unknown>>,
    ): void;

    /**
     * Replace the ENTIRE runtime-authored translation layer (the Studio's
     * `translation` metadata rows): REPLACE, not merge — a key absent from the
     * new set is removed.
     *
     * [#41419 · #2591] Declared for the seam the authored-translation sync
     * (`@objectstack/core`, wired by the runtime app plugin and by
     * `I18nServicePlugin`) has always probed for, and both in-repo engines
     * implement. The sync calls it with the full current authored set, keyed
     * by locale, on `kernel:ready`, on `metadata:reloaded` and on each
     * `translation` row save or delete.
     *
     * Semantics implementations must honour:
     * - The authored layer is a separate layer over the static bundles: this
     *   never touches what {@link loadTranslations} or
     *   {@link replacePackageTranslations} loaded, and an authored value wins
     *   over a static one on read.
     * - An empty `{}` clears the authored layer (every row deleted).
     * - One language written two ways (`zh-CN`, `zh-Hans`) is one entry,
     *   merged in the order given.
     *
     * Optional: an engine without it serves no Studio-authored translations,
     * and the sync is a no-op on it.
     *
     * @param byLocale - The complete authored layer, keyed by locale
     */
    replaceAuthoredTranslations?(byLocale: Record<string, Record<string, unknown>>): void;

    /**
     * The authored layer alone for one language: what
     * {@link replaceAuthoredTranslations} last handed over, without the static
     * bundles {@link getTranslations} merges it with.
     *
     * [#46993] It is how a reader tells a translation an organization stored
     * from one a package shipped: a stored one wins over a label somebody
     * changed, a shipped one yields to it (`translateObject`,
     * `@objectstack/spec/system`).
     *
     * `locale` names one language, in any of its spellings; no other language
     * answers for it. An empty `{}` when nothing is stored for it.
     *
     * Optional: with an engine without it, a changed label is shown as written
     * in every language.
     *
     * @param locale - BCP-47 locale code
     */
    getAuthoredTranslations?(locale: string): Record<string, unknown>;

    // ── Diff detection ─────────────────────────────────────────────────

    /**
     * Get translation coverage for a locale, optionally scoped to a single object.
     *
     * Compares the supplied (or currently loaded) translation bundle against
     * the source metadata to detect missing, redundant, and stale entries.
     *
     * @param locale - BCP-47 locale code
     * @param objectName - Optional object name to scope the check
     * @returns Coverage result with per-key diff items
     */
    getCoverage?(locale: string, objectName?: string): TranslationCoverageResult;

    /**
     * Request AI-powered translation suggestions for missing or stale keys.
     *
     * Implementations may call an internal AI agent, external TMS, or
     * third-party translation API. Each returned diff item should have
     * `aiSuggested` and `aiConfidence` populated.
     *
     * @param locale - Target BCP-47 locale code
     * @param items - Diff items to generate suggestions for
     * @returns Diff items enriched with `aiSuggested` and `aiConfidence`
     */
    suggestTranslations?(locale: string, items: TranslationDiffItem[]): Promise<TranslationDiffItem[]>;
}
