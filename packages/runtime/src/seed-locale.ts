// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { SystemObjectName } from '@objectstack/spec/system';
import { readOrganizationLocaleSetting } from '@objectstack/core';
import { SKIP_SEED_DATA_ENV } from './seed-skip.js';

/**
 * The locale a seed load filters `Seed.locale` on, for ONE organization — the
 * producer the install paths and the per-org replay share (maintainer ruling A,
 * 2026-11-05: the platform's install paths pick datasets by locale, reversing
 * the install-path bound recorded on `SeedSchema.locale`).
 *
 * Three rungs, first answer wins:
 *
 *   1. **The organization's Localization setting** — `localization.locale`
 *      (service-settings, `scope: 'tenant'`) read for `organizationId`, so the
 *      service's own cascade (env override, the organization's row, the
 *      `global` row) decides. ⛔ Only a value somebody SET counts: the
 *      manifest's built-in `default` (`en-US`, `source: 'default'`) is the
 *      platform's placeholder, not the organization's choice, and taking it
 *      would make the two rungs below unreachable — every organization that
 *      never opened Setup → Localization would be seeded `en-US` over its
 *      founder's language and over the app's own declared default. The same
 *      reading as the auth email language and the new-organization currency
 *      (`plugin-auth`), which treat `source: 'default'` as "not set".
 *   2. **The user's language** — `sys_user.locale` of the user who installs,
 *      reseeds or founds the organization. Absent for a load no person
 *      started (the boot heal, a system-inserted organization).
 *   3. **The app's declared `i18n.defaultLocale`** — what the boot path has
 *      always filtered on (`AppPlugin.resolveSeedLocale`).
 *
 * No rung answers ⇒ `undefined`, the loader's UNRESTRICTED spelling: every
 * dataset loads and `SeedLoaderService#warnOnUnresolvedLocaleScope` names the
 * locale-scoped ones it let through. Never an `'en'` guess.
 *
 * A host without a `settings` service has no organization setting to honour,
 * so rung 1 is skipped and rung 2 decides. A settings or user read that
 * THROWS is not skipped: the organization's choice may exist and could not be
 * read, and seeding another language over it would look like success. The
 * throw reaches the caller, whose seed then reports the failure (the install's
 * seed summary, the reseed's refusal, the replay's warning) and writes nothing.
 *
 * Datasets that declare no `locale` stay unrestricted whatever this answers —
 * that is the loader's rule, not this function's. When NO dataset in the load
 * declares one, the locale changes nothing, so rungs 1 and 2 are not read at
 * all: an organization founding or an install of an app without per-market
 * data pays no extra read and meets no new failure.
 */

/** Which rung answered. */
export type SeedLocaleSource = 'organization-setting' | 'user' | 'app-default';

/** A resolved seed locale and where it came from (for the caller's log line). */
export interface ResolvedSeedLocale {
    locale: string;
    source: SeedLocaleSource;
}

/**
 * [#39021] The boot seed's answer: the host override, or the app default.
 * Its own type, so `host-override` never reaches a consumer of
 * {@link resolveSeedLocaleForLoad}, whose three rungs do not include it.
 */
export interface ResolvedBootSeedLocale {
    locale: string;
    source: 'host-override' | 'app-default';
}

/** What {@link resolveSeedLocaleForLoad} is asked. Every field is optional. */
export interface SeedLocaleQuestion {
    /** The datasets about to load. Only whether any declares `locale` is read. */
    seeds?: readonly unknown[];
    /** The organization the rows land in. Absent: the settings service's own reach for a caller naming none. */
    organizationId?: string;
    /** The person installing, reseeding or founding the organization. */
    userId?: string;
    /** The app's declared `i18n.defaultLocale`. */
    appDefaultLocale?: string;
}

/** The part of the `settings` service read here. Structural, as in `plugin-auth`. */
interface SeedLocaleSettingsDoor {
    get(namespace: string, key: string, ctx?: { tenantId?: string }): Promise<{ value?: unknown; source?: string } | undefined>;
}

/** The part of the data engine read here. */
interface SeedLocaleUserReader {
    find(object: string, query?: Record<string, unknown>, options?: { context?: Record<string, unknown> }): Promise<unknown>;
}

/** A plugin context or kernel: anything with a `getService`. */
interface SeedLocaleHost {
    getService?: (name: string) => unknown;
}

/** A non-empty, trimmed string, or `undefined`. */
function localeText(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
}

/** A registered service, or `undefined` when the host has none by that name. */
function serviceOf<T>(host: SeedLocaleHost | null | undefined, name: string): T | undefined {
    if (typeof host?.getService !== 'function') return undefined;
    try {
        return (host.getService(name) ?? undefined) as T | undefined;
    } catch {
        return undefined;
    }
}

/** True when any dataset in the load declares a `locale` scope. */
export function seedsDeclareLocale(seeds: readonly unknown[] | undefined): boolean {
    return Array.isArray(seeds) && seeds.some((s) => Array.isArray((s as { locale?: unknown } | null)?.locale));
}

/**
 * The app's declared `i18n.defaultLocale`, read off a bundle or package body —
 * top level first, then a nested `manifest` (the unflattened shape). A legacy
 * `i18n` ARRAY (translation bundles) declares no default.
 */
export function appDefaultSeedLocale(body: unknown): string | undefined {
    const b = body as { i18n?: unknown; manifest?: { i18n?: unknown } } | null | undefined;
    for (const i18n of [b?.i18n, b?.manifest?.i18n]) {
        if (i18n && typeof i18n === 'object' && !Array.isArray(i18n)) {
            const declared = localeText((i18n as { defaultLocale?: unknown }).defaultLocale);
            if (declared) return declared;
        }
    }
    return undefined;
}

/** Resolve the locale one seed load filters on. See the module docblock for the rungs. */
export async function resolveSeedLocaleForLoad(
    host: unknown,
    question: SeedLocaleQuestion,
): Promise<ResolvedSeedLocale | undefined> {
    const appDefault = localeText(question.appDefaultLocale);
    const fromApp = (): ResolvedSeedLocale | undefined =>
        appDefault ? { locale: appDefault, source: 'app-default' } : undefined;
    if (question.seeds !== undefined && !seedsDeclareLocale(question.seeds)) return fromApp();

    const h = host as SeedLocaleHost | null | undefined;
    const organizationId = localeText(question.organizationId);

    // Rung 1 is the organization-language reader's own rung 1
    // (`@objectstack/core`'s `readOrganizationLocaleSetting`): one reading of
    // "somebody set it", shared with the text a flow writes for the organization.
    const settings = serviceOf<SeedLocaleSettingsDoor>(h, 'settings');
    const setting = await readOrganizationLocaleSetting(settings, organizationId);
    if (setting) return { locale: setting, source: 'organization-setting' };

    const userId = localeText(question.userId);
    const ql = serviceOf<SeedLocaleUserReader>(h, 'objectql');
    if (userId && ql && typeof ql.find === 'function') {
        const rows = await ql.find(
            SystemObjectName.USER,
            { where: { id: userId }, fields: ['id', 'locale'], limit: 1 },
            { context: { isSystem: true } },
        );
        const row = (Array.isArray(rows) ? rows[0] : undefined) as { locale?: unknown } | undefined;
        const stored = localeText(row?.locale);
        if (stored) return { locale: stored, source: 'user' };
    }

    return fromApp();
}

/**
 * `zh-CN (the organization's Localization setting)` — for a log line. Takes
 * either answer: {@link resolveSeedLocaleForLoad}'s three rungs, or the boot
 * seed's {@link ResolvedBootSeedLocale} (`zh-CN (the host's OS_SEED_LOCALE)`).
 */
export function describeSeedLocale(resolved: ResolvedSeedLocale | ResolvedBootSeedLocale | undefined): string {
    if (!resolved) return 'none (every dataset loads)';
    const from =
        resolved.source === 'host-override'
            ? `the host's ${SEED_LOCALE_ENV}`
            : resolved.source === 'organization-setting'
            ? "the organization's Localization setting"
            : resolved.source === 'user'
              ? "the user's language"
              : "the app's i18n.defaultLocale";
    return `${resolved.locale} (${from})`;
}

/**
 * [#39021] The host's boot-seed locale: the environment variable a host sets
 * to choose which `Seed.locale` datasets the FIRST boot on an empty database
 * loads, without touching the app's `i18n.defaultLocale` (and so without
 * changing anyone's default interface language).
 *
 * Read by the boot seed and the dev hot-reload seeder only. Install, reseed and
 * the per-organization replay keep their three rungs above: there an
 * organization or a person has a language of their own to honour, and the
 * boot has neither.
 *
 * ⛔ Not `OS_LOCALIZATION_LOCALE`: that one overrides the organization's
 * Localization setting, which is the interface language every user sees.
 */
export const SEED_LOCALE_ENV = 'OS_SEED_LOCALE';

/** The host's boot-seed locale, or `undefined` when unset or blank. */
export function hostSeedLocaleOverride(env: Record<string, string | undefined> = process.env): string | undefined {
    return localeText(env[SEED_LOCALE_ENV]);
}

/**
 * The locale the boot seed filters on: the host's {@link SEED_LOCALE_ENV}
 * first, then the app's declared `i18n.defaultLocale`. Neither ⇒ `undefined`,
 * the loader's UNRESTRICTED spelling, exactly as before this rung existed.
 */
export function resolveBootSeedLocale(
    appDefaultLocale: string | undefined,
    env: Record<string, string | undefined> = process.env,
): ResolvedBootSeedLocale | undefined {
    const override = hostSeedLocaleOverride(env);
    if (override) return { locale: override, source: 'host-override' };
    const appDefault = localeText(appDefaultLocale);
    return appDefault ? { locale: appDefault, source: 'app-default' } : undefined;
}

/** What the boot seed does with a host override, given the datasets about to load. */
export type BootSeedLocaleCheck =
    /** No override, or a dataset names the override's tag: load as usual. */
    | { kind: 'load' }
    /** No dataset declares a locale, so the override changes nothing: say so once, then load. */
    | { kind: 'inert'; message: string }
    /** Datasets declare locales and none names the override's tag: write nothing. */
    | { kind: 'refuse'; message: string };

/**
 * [#39021] Judge a host override against the datasets before the boot seed
 * writes anything.
 *
 * A boot seed lands on an empty database once, and a later switch of language
 * only adds the other market's rows beside it, so a mistyped tag must not
 * quietly seed every locale-scoped dataset away. When the app declares
 * locale-scoped datasets and none of them NAMES the tag, the seed is refused
 * and the reason lists the tags that are declared. A `fallback: true` set that
 * does not list the tag does not count: it would load, but the host asked for
 * a market the app never authored. Tags compare case-insensitively and
 * otherwise exactly, as the loader compares them (`zh` is not `zh-CN`).
 *
 * Only the host override is judged. The app's own `i18n.defaultLocale` keeps
 * the loader's long-standing posture.
 */
export function checkBootSeedLocale(
    resolved: ResolvedBootSeedLocale | undefined,
    seeds: readonly unknown[] | undefined,
): BootSeedLocaleCheck {
    if (!resolved || resolved.source !== 'host-override') return { kind: 'load' };
    const declared = new Map<string, string>();
    for (const seed of Array.isArray(seeds) ? seeds : []) {
        const tags = (seed as { locale?: unknown } | null)?.locale;
        if (!Array.isArray(tags)) continue;
        for (const tag of tags) {
            const text = localeText(tag);
            if (text && !declared.has(text.toLowerCase())) declared.set(text.toLowerCase(), text);
        }
    }
    const tag = resolved.locale;
    if (declared.size === 0) {
        return {
            kind: 'inert',
            message:
                `${SEED_LOCALE_ENV}=${tag} changes nothing: no seed dataset declares a locale, so every dataset loads.`,
        };
    }
    if (declared.has(tag.toLowerCase())) return { kind: 'load' };
    return {
        kind: 'refuse',
        message:
            `Boot seed refused: ${SEED_LOCALE_ENV}=${tag} is named by no seed dataset ` +
            `(declared locales: ${[...declared.values()].join(', ')}). Nothing was written. ` +
            `Set ${SEED_LOCALE_ENV} to one of the declared locales, or unset it to seed for the app's i18n.defaultLocale, ` +
            `then start again. To start without seed data, set ${SKIP_SEED_DATA_ENV}=1 instead.`,
    };
}
