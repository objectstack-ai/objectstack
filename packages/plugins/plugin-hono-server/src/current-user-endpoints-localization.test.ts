// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #14788 — `GET /auth/me/localization` is the ONE read face for the signed-in
// user's language (maintainer ruling 2026-09-03, option D, which also retired
// the never-produced `SessionUser.language` from the session contract).
// `locale` resolves, in order:
//
//   1. the user's own `sys_user.locale` when set — accepted only when it passes
//      the column's OWN shape rule (`locale_bcp47_shape`, read off the
//      registered object; never a second parser here);
//   2. the request's `Accept-Language` preference (`preferredLocaleFromHeader`,
//      the same parse the dispatcher feeds `execCtx.locale` from);
//   3. the deployment default (`resolveLocalizationContext` — the
//      `localization.locale` cascade, floor `en-US`).
//
// Every case below pins one rung's precedence over the rungs beneath it by
// supplying ALL the lower rungs at once — a case that only supplied the rung
// under test would pass in a world where the other rungs were never consulted.
// The malformed-column case is the ruling's "malformed ⇒ next rung, never
// served" clause; the narrowed-rule case is the "no second parser" clause
// (the answer moves with the registry's rule, not with a built-in regex).
//
// Before #14788 the resolver behind these endpoints assembled NO localization
// at all — `execCtx.locale` here was always `undefined` and the endpoint
// answered `locale: null` for every authenticated caller — so the rung-3 cases
// are also the first pins that this surface answers a language at all.
//
// #15387 — WHAT THIS FILE PINS CHANGED, deliberately and not silently.
// `currency` / `timezone` were out of #14788's scope and kept coming off that
// same resolver, so the rung-1 case below asserted `timezone: null` as the
// contract. It was pinning the DEFECT: the endpoint answered null for both to
// every authenticated caller whatever the deployment configured. The
// assertion is now the corrected contract, and the `#15387` block at the foot
// of this file is what makes the two values falsifiable rather than merely
// present:
//
//   * `timezone` — the deployment cascade's answer, floor `UTC`. An
//     authenticated caller can no longer be answered `null` for it, which is
//     why the rung-1 fixture (which configures no time zone) now reads `UTC`.
//   * `currency` — the deployment cascade's answer, and the one value with NO
//     floor. `null` there is still legal and still correct for a deployment
//     that configures no currency, so the rung-1 expectation for it is
//     UNCHANGED. Keeping that asymmetry visible is the point: the two keys do
//     not have the same nullability contract.
//
// The response SHAPE objectui reads is those four keys plus `organizationLocale`
// (#47387): the organization's own language, beside the caller's.

import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { registerCurrentUserEndpoints } from './current-user-endpoints';

const ME_LOCALIZATION = '/api/v1/auth/me/localization';
const USER = 'usr_lang';
const ORG = 'org_lang';

type Row = Record<string, any>;

/**
 * The column's own rule, as the registry hands it to the endpoint — the
 * `validations[]` entry `sys-user.object.ts` declares (`SYS_USER_LOCALE_TAG_
 * PATTERN`; byte-parity with service-messaging's read-side regex is pinned in
 * `recipient-locale-shape-parity.test.ts`). Fixture data here: what is under
 * test is that the endpoint EVALUATES whatever rule the registry declares.
 */
const LOCALE_SHAPE_RULE: Row = {
    type: 'format',
    name: 'locale_bcp47_shape',
    field: 'locale',
    regex: '^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$',
    severity: 'error',
    message: 'Locale must be a BCP-47 language tag, such as zh-CN or ja-JP.',
};

interface MountOptions {
    /** `sys_user.locale` on the caller's row; `undefined` = column unset. */
    storedLocale?: unknown;
    /** The `sys_user` object's `validations[]` as the registry reports them; `null` = no schema at all. */
    rules?: Row[] | null;
    /** Tenant-scoped `localization.locale` `sys_setting` row value (rung 3). */
    settingLocale?: string;
    /** Tenant-scoped `localization.timezone` `sys_setting` row value. */
    settingTimezone?: string;
    /** Tenant-scoped `localization.currency` `sys_setting` row value. */
    settingCurrency?: string;
    /** Whether a session resolves at all. */
    authenticated?: boolean;
    /**
     * Make the ENDPOINT's own `sys_user` read throw (the courtesy-never-fails-
     * the-answer case). The session resolver reads the same row first, once,
     * through core's fail-LOUD `tryFind` (commit 6a180e42d) — a throw there is a
     * different contract (the whole answer is refused), so only the read
     * after it fails here.
     */
    failUserRead?: boolean;
    /**
     * [#42403] Give the engine double the seams a real engine has
     * (`registerMiddleware`, run around every `find`, and
     * `runWhenOpenUnitSettles`), so the endpoint can see the row the identity
     * round read. Absent = an engine whose reads cannot be
     * observed, where the endpoint reads the row itself.
     */
    observable?: boolean;
    /**
     * An `i18n` service (#34392): the app's declared `i18n.defaultLocale` and
     * the locales it lists (`getLocales()`, what discovery serves as
     * `locale.supported`). Absent = no `i18n` service registered.
     */
    i18n?: { defaultLocale?: string; locales?: string[] };
    /**
     * A `settings` service (#34392), shaped as `SettingsService` answers: the
     * `localization.locale` value and the layer it came from. The manifest's
     * built-in `en-US` placeholder is `source: 'default'`; a value an admin
     * saved for the organization is `source: 'tenant'`. `throws` makes every
     * read of it fail. Absent = no `settings` service registered.
     */
    settings?: { locale?: { value: string; source: string }; throws?: boolean };
}

/**
 * The `where` shapes these endpoints actually issue: scalar equality
 * (`{ id }`, `{ namespace }`, `{ scope }`) and the one `$in` list on `key` the
 * grouped settings read carries. Anything else — a combinator, another
 * operator — is REFUSED loudly rather than answered silently wrong, which is
 * the cheap correct answer for a double that never sees one (the defect class
 * `check:where-matcher` exists for is silence, not incompleteness).
 */
function matchesWhere(row: Row, where: Row | undefined): boolean {
    for (const [key, condition] of Object.entries(where ?? {})) {
        if (key.startsWith('$')) {
            throw new Error(`this double does not implement the where operator ${key}`);
        }
        if (condition !== null && typeof condition === 'object') {
            const operators = Object.keys(condition);
            if (operators.length !== 1 || operators[0] !== '$in') {
                throw new Error(`this double does not implement the where operator(s) ${operators.join(', ')} on ${key}`);
            }
            if (!condition.$in.includes(row[key])) return false;
            continue;
        }
        if (row[key] !== condition) return false;
    }
    return true;
}

function mount({ storedLocale, rules = [LOCALE_SHAPE_RULE], settingLocale, settingTimezone, settingCurrency, authenticated = true, failUserRead = false, observable = false, i18n, settings }: MountOptions = {}) {
    const reads: Array<{ object: string; opts: any }> = [];
    /** Every single-key `settings.get` the endpoint issued, with the scope it named. */
    const settingsGets: Array<{ namespace: string; key: string; ctx: any }> = [];
    let sysUserReads = 0;
    /**
     * The rows each read draws from, held as a table rather than assembled per
     * branch, so the double answers `where` and the caller's `limit` the way
     * the engine does instead of by object name.
     */
    const tables: Record<string, Row[]> = {
        sys_user: [{ id: USER, email: 'lang@example.com', locale: storedLocale }],
        // [ADR-0093 D8.1, as amended] The caller's current membership in the
        // organization its session names: under every tenancy posture the
        // claim is kept only while one backs it.
        sys_member: [{ id: 'mem_1', user_id: USER, organization_id: ORG, role: 'member' }],
        // The endpoint reads all three `localization` keys in ONE `$in` query,
        // so the table carries whichever of them the fixture configured — and
        // nothing for the rest. Each row is the caller's organization's: the
        // fallback reads that organization's rows only (ADR-0131 D8).
        sys_setting: ([
            ['locale', settingLocale],
            ['timezone', settingTimezone],
            ['currency', settingCurrency],
        ] as Array<[string, string | undefined]>)
            .filter(([, value]) => value !== undefined)
            .map(([key, value]) => ({ namespace: 'localization', key, value, scope: 'tenant', organization_id: ORG })),
    };
    const middlewares: Array<(op: any, next: () => Promise<void>) => Promise<void>> = [];
    const ql = {
        ...(observable ? {
            registerMiddleware: (fn: (typeof middlewares)[number]) => { middlewares.push(fn); },
            // No unit of work is ever open here, so the engine answers at once.
            runWhenOpenUnitSettles: (settled: (outcome: string) => void) => { settled('committed'); },
        } : {}),
        find: async (object: string, opts: any) => {
            const op: any = { operation: 'find', object, context: opts?.context };
            const run = middlewares.reduceRight<() => Promise<void>>(
                (next, fn) => () => fn(op, next),
                async () => { op.result = await ql.read(object, opts); },
            );
            await run();
            return op.result;
        },
        read: async (object: string, opts: any): Promise<Row[]> => {
            reads.push({ object, opts });
            if (object === 'sys_user' && failUserRead && ++sysUserReads > 1) throw new Error('sys_user unavailable');
            // The caller's bound is applied BY PRESENCE and AFTER the filter.
            // Both reads this double serves carry one — `sys_user` at 1, the
            // grouped `sys_setting` read at 10 — so a double that dropped it
            // could not tell a bounded read from an unbounded one, and every
            // bound change on those reads would be green by construction
            // (`check:objectql-double-limit`).
            const matched = (tables[object] ?? []).filter((row) => matchesWhere(row, opts?.where));
            return typeof opts?.limit === 'number' ? matched.slice(0, opts.limit) : matched;
        },
        // The registry view the endpoint reads the column's rule off.
        getSchema: (name: string) => (name === 'sys_user' && rules !== null ? { name: 'sys_user', validations: rules } : undefined),
        registry: { getAllApps: () => [], getAllObjects: () => [] },
    };
    const services: Record<string, unknown> = {
        auth: {
            api: {
                getSession: async () => (authenticated
                    ? { user: { id: USER }, session: { activeOrganizationId: ORG } }
                    : null),
            },
        },
        objectql: ql,
        metadata: { list: async () => [] },
    };
    if (i18n) {
        services.i18n = {
            getDefaultLocale: () => i18n.defaultLocale,
            getLocales: () => i18n.locales ?? [],
        };
    }
    if (settings) {
        const answer = (key: string) => {
            if (settings.throws) throw new Error('settings store unavailable');
            if (key === 'locale') return settings.locale ?? { value: 'en-US', source: 'default' };
            return { value: undefined, source: 'default' };
        };
        services.settings = {
            // The grouped read the deployment cascade issues.
            getMany: async (_namespace: string, keys: string[]) =>
                Object.fromEntries(keys.map((key) => [key, answer(key)])),
            get: async (namespace: string, key: string, ctx: any) => {
                settingsGets.push({ namespace, key, ctx });
                return answer(key);
            },
        };
    }
    const app = new Hono();
    registerCurrentUserEndpoints({
        rawApp: app,
        ctx: {
            logger: { debug() {}, warn() {} },
            // Throws for an unclaimed slot, like the real kernel locator.
            getService: <T,>(name: string): T => {
                if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
                return services[name] as T;
            },
        },
    });
    const get = async (acceptLanguage?: string) => {
        const res = await app.request(`http://localhost${ME_LOCALIZATION}`, {
            headers: acceptLanguage === undefined ? {} : { 'accept-language': acceptLanguage },
        });
        return { status: res.status, body: await res.json() as any };
    };
    return { get, reads, settingsGets, app, tables };
}

describe('/auth/me/localization — the signed-in user\'s language, three rungs (#14788)', () => {
    it('rung 1: the user\'s own sys_user.locale wins over the request AND the deployment default', async () => {
        const { get, reads } = mount({ storedLocale: 'zh-CN', settingLocale: 'fr-FR' });
        const { status, body } = await get('ja-JP,ja;q=0.9,en;q=0.8');
        expect(status).toBe(200);
        // The SHAPE objectui reads (`json?.locale`, plus `currency`) — unchanged.
        // `timezone: 'UTC'` is the cascade floor for a fixture that configures
        // no time zone (#15387); `currency: null` is the no-floor value.
        expect(body).toEqual({ authenticated: true, currency: null, locale: 'zh-CN', timezone: 'UTC', organizationLocale: null });
        // The identity row is read under a SYSTEM context by the caller's own
        // id (the `tryFind` shape core uses for the same row) — never routed
        // through the caller's own RLS wall.
        const userReads = reads.filter((r) => r.object === 'sys_user');
        expect(userReads.length).toBeGreaterThan(0);
        for (const r of userReads) {
            expect(r.opts?.context?.isSystem).toBe(true);
            expect(r.opts?.where?.id).toBe(USER);
        }
    });

    it('rung 2: with the column unset, the request\'s Accept-Language preference wins over the deployment default', async () => {
        const { get } = mount({ storedLocale: undefined, settingLocale: 'fr-FR' });
        expect((await get('ja-JP,ja;q=0.9,en;q=0.8')).body.locale).toBe('ja-JP');
        // An EMPTY column is "unset", not a preference for the empty string.
        const blank = mount({ storedLocale: '   ', settingLocale: 'fr-FR' });
        expect((await blank.get('ja-JP')).body.locale).toBe('ja-JP');
    });

    it('rung 3: with neither, the deployment default answers — and it has a floor', async () => {
        const { get } = mount({ storedLocale: undefined, settingLocale: 'fr-FR' });
        expect((await get()).body.locale).toBe('fr-FR');
        // `*` is "any language" — no preference expressed, so rung 3 again.
        expect((await get('*')).body.locale).toBe('fr-FR');
        // Nothing configured anywhere: the cascade's own floor, never `null`.
        const bare = mount({ storedLocale: undefined });
        expect((await bare.get()).body.locale).toBe('en-US');
    });

    it('a malformed column value falls to the next rung — it is never served', async () => {
        // The shape a lossy producer leaves at rest (the hotcrm dead-letter
        // shape service-messaging refuses on the delivery side); and a value
        // a user typed before the write rule existed.
        for (const stored of ['Chinese (Simplified)', 'undefined', 'zh_CN!', 42]) {
            const { get } = mount({ storedLocale: stored, settingLocale: 'fr-FR' });
            expect((await get('ja-JP')).body.locale, `stored=${String(stored)}`).toBe('ja-JP');
            expect((await get()).body.locale, `stored=${String(stored)}, no header`).toBe('fr-FR');
        }
    });

    it('the column\'s OWN rule is what governs — narrow the registry\'s rule and the answer moves with it', async () => {
        // A second parser hard-coded here would keep accepting `zh-CN`. The
        // endpoint evaluates the rule the registry declares, so a narrower
        // rule refuses what the real rule accepts, and vice versa.
        const narrow = { ...LOCALE_SHAPE_RULE, regex: '^[a-z]{2}$' };
        const refused = mount({ storedLocale: 'zh-CN', rules: [narrow] });
        expect((await refused.get('ja-JP')).body.locale).toBe('ja-JP');
        const accepted = mount({ storedLocale: 'zh', rules: [narrow] });
        expect((await accepted.get('ja-JP')).body.locale).toBe('zh');
        // A rule objectql would skip as malformed is skipped here too, which
        // leaves NO usable rule — the unverifiable case below, not a bypass.
        const broken = mount({ storedLocale: 'zh-CN', rules: [{ ...LOCALE_SHAPE_RULE, regex: '[' }] });
        expect((await broken.get('ja-JP')).body.locale).toBe('ja-JP');
    });

    it('an unverifiable column (no shape rule declared) is not trusted — it falls through', async () => {
        // Fail direction pinned on purpose: a registry that declares no
        // `format` rule for `locale` cannot vouch for the stored value, and an
        // unvouched value reads as "unset", the same as a malformed one.
        const noRule = mount({ storedLocale: 'zh-CN', rules: [] });
        expect((await noRule.get('ja-JP')).body.locale).toBe('ja-JP');
        const noSchema = mount({ storedLocale: 'zh-CN', rules: null });
        expect((await noSchema.get('ja-JP')).body.locale).toBe('ja-JP');
    });

    it('a failed identity read is a courtesy lost, never a failed answer', async () => {
        const { get, reads } = mount({ storedLocale: 'zh-CN', settingLocale: 'fr-FR', failUserRead: true });
        const { status, body } = await get('ja-JP');
        expect(status).toBe(200);
        expect(body.authenticated).toBe(true);
        expect(body.locale).toBe('ja-JP');
        // Anti-vacuity: the endpoint's own read really was issued (and threw).
        expect(reads.filter((r) => r.object === 'sys_user').length).toBeGreaterThan(1);
    });

    it('the unauthenticated answer is unchanged', async () => {
        const { get, reads } = mount({ authenticated: false, storedLocale: 'zh-CN' });
        const { status, body } = await get('ja-JP');
        expect(status).toBe(200);
        expect(body).toEqual({ authenticated: false });
        // No identity row is read for an anonymous caller.
        expect(reads.filter((r) => r.object === 'sys_user')).toEqual([]);
    });
});

// #34392 — the ladder the maintainer ruled for a user with no personal
// language (ruling 6915665005 on #33985, the server's half of it):
//
//   `sys_user.locale` → the request's language when the app lists it
//   (`i18n.getLocales()`, discovery's `locale.supported`) → the
//   organization's `localization.locale` when somebody SET it → the app's
//   declared `i18n.defaultLocale` → the cascade's floor.
//
// Before it, the request's language answered whatever the app ships, and the
// rung below it read the settings cascade's built-in `en-US` placeholder over
// the app's declared default — so the organization's setting could only ever
// answer a request that named no language, which the Console never sends.
// Every case supplies the rungs beneath the one under test, as above.
describe('/auth/me/localization — the organization language decides for a user with no personal language (#34392)', () => {
    const APP = { defaultLocale: 'en', locales: ['en', 'zh-CN'] };
    const ORG_ZH = { value: 'zh-CN', source: 'tenant' };

    it('a browser language the app does not ship falls to the organization setting', async () => {
        // The card's case: fr browser, app en + zh-CN, organization set to zh-CN.
        const { get, settingsGets } = mount({ i18n: APP, settings: { locale: ORG_ZH } });
        const { status, body } = await get('fr-FR,fr;q=0.9');
        expect(status).toBe(200);
        expect(body.locale).toBe('zh-CN');
        // The organization's setting is read for the caller's own organization.
        expect(settingsGets).toContainEqual({ namespace: 'localization', key: 'locale', ctx: { tenantId: ORG } });
        // A request that names no language reaches the same rung.
        expect((await get()).body.locale).toBe('zh-CN');
        expect((await get('*')).body.locale).toBe('zh-CN');
    });

    it('CONTROL: a browser language the app ships still wins over the organization setting, in the app spelling', async () => {
        const { get } = mount({ i18n: APP, settings: { locale: { value: 'ja-JP', source: 'tenant' } } });
        expect((await get('zh-CN,zh;q=0.9')).body.locale).toBe('zh-CN');
        // The app lists `en`; a regional tag of it is answered as the app spells it.
        expect((await get('en-US,en;q=0.9')).body.locale).toBe('en');
        // Read through the platform table's aliases, as the Console matches it.
        const ja = mount({ i18n: { defaultLocale: 'en', locales: ['en', 'ja-JP'] }, settings: { locale: ORG_ZH } });
        expect((await ja.get('ja')).body.locale).toBe('ja-JP');
    });

    it("with no organization setting, the app's declared default answers — not the settings placeholder", async () => {
        // The manifest's `en-US` is `source: 'default'`: nobody chose it.
        const { get } = mount({ i18n: { defaultLocale: 'zh-CN', locales: ['zh-CN'] }, settings: {} });
        expect((await get('en-US')).body.locale).toBe('zh-CN');
        expect((await get()).body.locale).toBe('zh-CN');
    });

    it("a personal sys_user.locale still outranks the request, the organization and the app's default", async () => {
        const { get } = mount({ storedLocale: 'ja-JP', i18n: APP, settings: { locale: ORG_ZH } });
        expect((await get('zh-CN')).body.locale).toBe('ja-JP');
        expect((await get('fr')).body.locale).toBe('ja-JP');
    });

    it('a failed organization read is a courtesy lost: the cascade answers, never an error', async () => {
        const { get } = mount({ i18n: APP, settings: { throws: true }, settingLocale: 'fr-FR' });
        const { status, body } = await get('de-DE');
        expect(status).toBe(200);
        // The cascade's own fallback (the organization's row, read directly).
        expect(body.locale).toBe('fr-FR');
    });

    it('with no i18n service the app lists nothing to match against, so the request answers as before', async () => {
        const { get } = mount({ settings: { locale: ORG_ZH } });
        expect((await get('fr-FR')).body.locale).toBe('fr-FR');
        // Nothing requested: the organization setting.
        expect((await get()).body.locale).toBe('zh-CN');
        // Nothing set and no app default: the cascade's floor.
        const bare = mount({ settings: {} });
        expect((await bare.get()).body.locale).toBe('en-US');
    });
});

// [#47387] The organization's OWN language travels beside the caller's: the
// console opens a new notification template on it. It never follows the caller.
describe('/auth/me/localization — organizationLocale is the organization language, whoever asks (#47387)', () => {
    const APP = { defaultLocale: 'en', locales: ['en', 'zh-CN'] };
    const ORG_ZH = { value: 'zh-CN', source: 'tenant' };

    it('answers the organization setting beside a caller language decided by a higher rung', async () => {
        const personal = mount({ storedLocale: 'ja-JP', i18n: APP, settings: { locale: ORG_ZH } });
        expect((await personal.get('en')).body).toMatchObject({ locale: 'ja-JP', organizationLocale: 'zh-CN' });
        const browser = mount({ i18n: APP, settings: { locale: ORG_ZH } });
        expect((await browser.get('en-US')).body).toMatchObject({ locale: 'en', organizationLocale: 'zh-CN' });
        // Read for the caller's own organization.
        expect(browser.settingsGets).toContainEqual({ namespace: 'localization', key: 'locale', ctx: { tenantId: ORG } });
    });

    it("answers the app's declared default when nobody set one, never the settings placeholder", async () => {
        const { get } = mount({ i18n: { defaultLocale: 'zh-CN', locales: ['zh-CN', 'en'] }, settings: {} });
        expect((await get('en')).body).toMatchObject({ locale: 'en', organizationLocale: 'zh-CN' });
    });

    it('answers null, not a guess, when neither names one or the setting cannot be read', async () => {
        expect((await mount({ settings: {} }).get()).body).toMatchObject({ locale: 'en-US', organizationLocale: null });
        const broken = await mount({ i18n: APP, settings: { throws: true }, settingLocale: 'fr-FR' }).get('en');
        expect(broken.status).toBe(200);
        expect(broken.body).toMatchObject({ locale: 'en', organizationLocale: null });
    });
});

describe('/auth/me/localization — the regional defaults are RESOLVED, not always null (#15387)', () => {
    it('answers the tenant\'s configured currency and time zone', async () => {
        const { get } = mount({ settingTimezone: 'Asia/Shanghai', settingCurrency: 'CNY', settingLocale: 'zh-CN' });
        const { status, body } = await get();
        expect(status).toBe(200);
        // The WHOLE published shape, so another key cannot appear unnoticed.
        expect(body).toEqual({ authenticated: true, currency: 'CNY', locale: 'zh-CN', timezone: 'Asia/Shanghai', organizationLocale: null });
    });

    it('resolves them independently of which locale rung won — they are not a by-product of the language cascade', async () => {
        // Rung 1 answers the language, so the deployment cascade does NOT decide
        // `locale` here. Before this card that short-circuit was the only reason
        // the cascade was consulted at all, and `currency` / `timezone` came off
        // an ExecutionContext that never carried them.
        const { get } = mount({ storedLocale: 'ja-JP', settingLocale: 'zh-CN', settingTimezone: 'Europe/Paris', settingCurrency: 'eur' });
        const { body } = await get('de-DE');
        // `eur` lower-case: the cascade's own coercion upper-cases a 3-letter code.
        expect(body).toEqual({ authenticated: true, currency: 'EUR', locale: 'ja-JP', timezone: 'Europe/Paris', organizationLocale: null });
    });

    it('a value the cascade refuses falls to the cascade\'s own answer — this surface adds no second parser', async () => {
        // `coerceCurrency` takes exactly three letters; `coerceTimeZone` takes an
        // `iana_time_zone` domain member. Neither refusal is re-implemented here:
        // the endpoint answers whatever the shared resolver answers.
        const { get } = mount({ settingTimezone: 'Middle/Earth', settingCurrency: 'euro' });
        const { body } = await get();
        expect(body.timezone).toBe('UTC');
        expect(body.currency).toBeNull();
    });

    it('with nothing configured: the time-zone floor answers, and currency is the one value that stays null', async () => {
        // The asymmetry is the cascade's, and it is deliberate to pin: `timezone`
        // has a floor (`UTC`) so an authenticated caller can never see null for
        // it again, while `currency` has none — a deployment that configures no
        // currency has no reference currency, and inventing one would be a wrong
        // answer rather than a missing one.
        const { get } = mount({});
        const { body } = await get();
        expect(body).toEqual({ authenticated: true, currency: null, locale: 'en-US', timezone: 'UTC', organizationLocale: null });
    });

    it('the unauthenticated answer stays localization-free', async () => {
        const { get, reads } = mount({ authenticated: false, settingTimezone: 'Asia/Shanghai', settingCurrency: 'CNY' });
        const { body } = await get();
        expect(body).toEqual({ authenticated: false });
        // Anti-vacuity: no settings read is issued for a caller with no session.
        expect(reads.filter((r) => r.object === 'sys_setting')).toEqual([]);
    });
});

// [#27627] Every renderer reads this on every load, and the cloud reading
// measured it at 8.2 s under a burst, with no validator at all. The signed-in
// answer is per caller (their own `locale`, their tenant's defaults), so it is
// `private, no-cache` under the weak validator of THIS caller's body
// (`representationEtag`, `@objectstack/types`), and `304` when the caller
// already holds it.
describe('/auth/me/localization — a per-caller validator (#27627)', () => {
    const request = (app: Hono, headers: Record<string, string> = {}) =>
        app.request(`http://localhost${ME_LOCALIZATION}`, { headers });

    it('the signed-in answer carries a weak ETag, private, no-cache and Vary: Accept-Language', async () => {
        const { app } = mount({ storedLocale: 'zh-CN' });
        const res = await request(app);
        expect(res.status).toBe(200);
        expect(res.headers.get('etag')).toMatch(/^W\/"[0-9a-f]{16}"$/);
        expect(res.headers.get('cache-control')).toBe('private, no-cache');
        expect(res.headers.get('vary')).toContain('Accept-Language');
    });

    it('an unchanged answer revalidates to a bodiless 304', async () => {
        const { app } = mount({ storedLocale: 'zh-CN' });
        const etag = (await request(app)).headers.get('etag')!;
        const again = await request(app, { 'if-none-match': etag });
        expect(again.status).toBe(304);
        expect(await again.text()).toBe('');
    });

    it('two users whose answers differ hold different tags, and one tag never revalidates the other\'s body', async () => {
        const zh = mount({ storedLocale: 'zh-CN' });
        const ja = mount({ storedLocale: 'ja-JP' });
        const zhTag = (await request(zh.app)).headers.get('etag')!;
        const jaTag = (await request(ja.app)).headers.get('etag')!;
        expect(zhTag).not.toBe(jaTag);
        const crossed = await request(ja.app, { 'if-none-match': zhTag });
        expect(crossed.status).toBe(200);
        expect(((await crossed.json()) as any).locale).toBe('ja-JP');
    });

    it('a change moves the tag: the request language decides the answer when no locale is stored', async () => {
        const { app } = mount({});
        const en = (await request(app, { 'accept-language': 'en-US' })).headers.get('etag')!;
        const fr = await request(app, { 'accept-language': 'fr-FR', 'if-none-match': en });
        expect(fr.status).toBe(200);
        expect(fr.headers.get('etag')).not.toBe(en);
    });

    it('the signed-out answer carries no validator', async () => {
        const { app } = mount({ authenticated: false });
        const res = await request(app);
        expect(res.headers.get('etag')).toBeNull();
    });
});

// #42403 — the identity round reads the caller's whole `sys_user` row, and the
// endpoint used to read it again by id for `locale`. On an engine whose reads
// can be observed it answers rung 1 from the round's own reading. Every case
// runs the same fixture on both engines and compares the two answers, so what
// is pinned is "one read fewer, the same answer", never a value in isolation.
describe('/auth/me/localization — the identity round\'s user row answers rung 1 (#42403)', () => {
    const userReads = (reads: Array<{ object: string }>) => reads.filter((r) => r.object === 'sys_user').length;

    it.each<[string, MountOptions, string | undefined, string]>([
        ['rung 1, the stored language', { storedLocale: 'zh-CN', settingLocale: 'fr-FR' }, 'ja-JP', 'zh-CN'],
        ['rung 2, no stored language', { storedLocale: null, settingLocale: 'fr-FR' }, 'ja-JP', 'ja-JP'],
        ['rung 2, a blank stored language', { storedLocale: '  ', settingLocale: 'fr-FR' }, 'ja-JP', 'ja-JP'],
        ['a malformed stored language', { storedLocale: 'zh_CN!', settingLocale: 'fr-FR' }, 'ja-JP', 'ja-JP'],
        ['a stored language no rule vouches for', { storedLocale: 'zh-CN', rules: [], settingLocale: 'fr-FR' }, 'ja-JP', 'ja-JP'],
        [
            'rung 3, the organization\'s setting',
            { storedLocale: null, i18n: { defaultLocale: 'en', locales: ['en', 'zh-CN'] }, settings: { locale: { value: 'zh-CN', source: 'tenant' } } },
            'ja-JP',
            'zh-CN',
        ],
        ['rung 3, the app\'s default', { storedLocale: null, i18n: { defaultLocale: 'de', locales: ['de'] }, settings: {} }, 'ja-JP', 'de'],
        [
            'the time zone and the currency beside it',
            { storedLocale: 'zh-CN', settingTimezone: 'Asia/Shanghai', settingCurrency: 'CNY' },
            undefined,
            'zh-CN',
        ],
    ])('%s: one sys_user read, the same answer', async (_name, options, acceptLanguage, locale) => {
        const before = mount(options);
        const reading = await before.get(acceptLanguage);
        expect(reading.body.locale).toBe(locale);

        const after = mount({ ...options, observable: true });
        expect(await after.get(acceptLanguage)).toEqual(reading);
        expect(userReads(after.reads)).toBe(1);
        // Every other read is issued as before.
        const others = (reads: Array<{ object: string }>) => reads.map((r) => r.object).filter((o) => o !== 'sys_user').sort();
        expect(others(after.reads)).toEqual(others(before.reads));
    });

    it('keeps nothing between requests: each request reads the row once, and a change is answered at once', async () => {
        const { get, reads, tables } = mount({ storedLocale: 'zh-CN', observable: true });
        expect((await get('ja-JP')).body.locale).toBe('zh-CN');
        tables.sys_user[0].locale = 'fr-FR';
        expect((await get('ja-JP')).body.locale).toBe('fr-FR');
        expect(userReads(reads)).toBe(2);
    });
});
