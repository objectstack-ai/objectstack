// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43800] One English translation must not turn an app authored in Chinese
 * English for its Chinese readers.
 *
 * The deployment falls back to `en`. The package that owns the app declared no
 * source language (`i18n`), so its text reads as the reader's own language,
 * then as authored: an English translation is for English readers. A package
 * that declared one walks the deployment's fallback, unchanged (#14882,
 * #15711). The rule is `itemTranslateOptions` (`@objectstack/spec/system`);
 * pinned here is that every `/meta` read asks it by the item's OWNER, from the
 * packaged base before the served copy, with the declaration recorded as the
 * app loader records it.
 */

import { describe, it, expect, vi } from 'vitest';
import { createMemoryI18n, recordPackageSourceLocales } from '@objectstack/core';
// Paid during collection, not inside a case's clock: the routes reach this
// package through a dynamic import (`check:test-source-alias`).
import '@objectstack/objectql';
import { RestServer } from './rest-server.js';

const CHINESE = 'com.example.gongdan';
const HOTCRM = 'com.example.hotcrm';
const DECLARED_CHINESE = 'com.example.declared';

const TICKET = (packageId?: string) => ({
    name: 'gd_ticket',
    label: '工单',
    pluralLabel: '工单',
    fields: {
        title: { name: 'title', type: 'text', label: '标题' },
        priority: { name: 'priority', type: 'select', label: '优先级', options: [{ value: 'high', label: '高' }] },
    },
    ...(packageId ? { _packageId: packageId } : {}),
});
const APP = (packageId?: string) => ({
    name: 'gd_app',
    label: '工单管理',
    navigation: [{ id: 'nav_ticket', type: 'object', objectName: 'gd_ticket', label: '工单' }],
    ...(packageId ? { _packageId: packageId } : {}),
});
const VIEW = (packageId?: string) => ({
    name: 'gd_ticket.open',
    object: 'gd_ticket',
    viewKind: 'list',
    label: '未关闭',
    config: { type: 'grid', columns: ['title'] },
    ...(packageId ? { _packageId: packageId } : {}),
});
const EN = {
    objects: {
        gd_ticket: {
            label: 'Ticket',
            pluralLabel: 'Tickets',
            fields: { title: { label: 'Title' }, priority: { label: 'Priority', options: { high: 'High' } } },
            _views: { open: { label: 'Open' } },
        },
    },
    apps: { gd_app: { label: 'Ticket desk', navigation: { nav_ticket: { label: 'Tickets' } } } },
};

/** English text with a Chinese pack that translates one of its two fields. */
const DEAL = {
    name: 'crm_deal',
    label: 'Deal',
    pluralLabel: 'Deals',
    fields: { amount: { name: 'amount', type: 'number', label: 'Amount' }, stage: { name: 'stage', type: 'text', label: 'Stage' } },
    _packageId: HOTCRM,
};
const ZH = { objects: { crm_deal: { label: '商机', fields: { amount: { label: '金额' } } } } };

/** A deployment that falls back to `en`, with each app recorded as `AppPlugin` records it. */
function deployment() {
    const i18n = createMemoryI18n();
    i18n.setDefaultLocale('en');
    i18n.setFallbackLocale('en');
    recordPackageSourceLocales(i18n, { manifest: { id: CHINESE } }, CHINESE);
    recordPackageSourceLocales(i18n, { i18n: { defaultLocale: 'en' } }, HOTCRM);
    recordPackageSourceLocales(i18n, { i18n: { defaultLocale: 'zh-CN', fallbackLocale: 'en' } }, DECLARED_CHINESE);
    i18n.replacePackageTranslations(HOTCRM, { 'zh-CN': ZH });
    // The served adapter's accessor (`FileI18nAdapter`); the in-memory one has none.
    return Object.assign(i18n, { getFallbackLocale: () => 'en' });
}

const withEnglish = (packageId: string) => {
    const i18n = deployment();
    i18n.replacePackageTranslations(packageId, { en: EN });
    return i18n;
};

function makeRest(i18n: unknown, docs: Record<string, any>, packagedBase?: any) {
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
        use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const singular = (type: string) => (type.endsWith('s') ? type.slice(0, -1) : type);
    const protocol = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn(async () => ({ entries: [], types: Object.keys(docs), registered: Object.keys(docs) })),
        getMetaItems: vi.fn(async ({ type }: any) => (docs[singular(type)] ? [docs[singular(type)]] : [])),
        getMetaItem: vi.fn(async ({ type, name }: any) => ({ type: singular(type), name, item: docs[singular(type)], lock: 'none', editable: true })),
        getMetaItemCached: undefined as any,
        getPackagedObjectBase: vi.fn(() => packagedBase ?? docs.object),
        findData: vi.fn().mockResolvedValue([]),
    };
    const rest = new RestServer(
        server as any, protocol as any, { api: { requireAuth: false } } as any,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        // i18nServiceProvider: the 14th constructor argument.
        async () => i18n as any,
    );
    (rest as any).resolveExecCtx = async () => ({ userId: 'u1', systemPermissions: [] });
    rest.registerRoutes();
    return rest;
}

async function read(rest: RestServer, path: string, params: Record<string, string>, locale: string): Promise<any> {
    const route = (rest as any).getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
    const res = { json: vi.fn(), status: vi.fn().mockReturnThis(), header: vi.fn(), send: vi.fn() };
    await route.handler({ method: 'GET', params, query: {}, body: {}, headers: { 'accept-language': locale } }, res);
    return res.json.mock.calls.at(-1)?.[0];
}
const item = async (rest: RestServer, type: string, name: string, locale: string) =>
    (await read(rest, '/api/v1/meta/:type/:name', { type, name }, locale))?.item;
const list = async (rest: RestServer, type: string, locale: string): Promise<any[]> => {
    const body = await read(rest, '/api/v1/meta/:type', { type }, locale);
    return Array.isArray(body) ? body : body?.items ?? [];
};

const ticketLabels = (doc: any) => [doc.label, doc.pluralLabel, doc.fields.title.label, doc.fields.priority.label, doc.fields.priority.options[0].label];
const appLabels = (doc: any) => [doc.label, doc.navigation[0].label];
const AUTHORED = ['工单', '工单', '标题', '优先级', '高'];
const ENGLISH = ['Ticket', 'Tickets', 'Title', 'Priority', 'High'];

describe('an app authored in Chinese that declares no source language, with one English translation', () => {
    const rest = () => makeRest(withEnglish(CHINESE), { object: TICKET(CHINESE), app: APP(CHINESE), view: VIEW(CHINESE) });

    it.each(['zh-CN', 'zh-TW', 'ja'])('a %s reader reads the authored text on every read', async (locale) => {
        expect(ticketLabels(await item(rest(), 'object', 'gd_ticket', locale))).toEqual(AUTHORED);
        expect(ticketLabels((await list(rest(), 'object', locale))[0])).toEqual(AUTHORED);
        expect(appLabels(await item(rest(), 'app', 'gd_app', locale))).toEqual(['工单管理', '工单']);
        expect((await item(rest(), 'view', 'gd_ticket.open', locale)).label).toBe('未关闭');
    });

    it('an en reader reads the English translation on every read', async () => {
        expect(ticketLabels(await item(rest(), 'object', 'gd_ticket', 'en'))).toEqual(ENGLISH);
        expect(ticketLabels((await list(rest(), 'object', 'en'))[0])).toEqual(ENGLISH);
        expect(appLabels(await item(rest(), 'app', 'gd_app', 'en'))).toEqual(['Ticket desk', 'Tickets']);
        expect((await item(rest(), 'view', 'gd_ticket.open', 'en')).label).toBe('Open');
    });

    it('a copy saved over the package\'s object is still that package\'s: the packaged base names the owner', async () => {
        const saved = makeRest(withEnglish(HOTCRM), { object: { ...TICKET(), _packageId: undefined } }, TICKET(HOTCRM));
        expect(ticketLabels(await item(saved, 'object', 'gd_ticket', 'fr'))).toEqual(ENGLISH);
    });
});

describe('a package that declares its source language is unchanged', () => {
    it('authored in English with a partial Chinese pack: Chinese where translated, English where not', async () => {
        const rest = makeRest(deployment(), { object: DEAL });
        const zh = await item(rest, 'object', 'crm_deal', 'zh-CN');
        expect([zh.label, zh.fields.amount.label, zh.fields.stage.label]).toEqual(['商机', '金额', 'Stage']);
        const fr = await item(rest, 'object', 'crm_deal', 'fr');
        expect([fr.label, fr.fields.amount.label, fr.fields.stage.label]).toEqual(['Deal', 'Amount', 'Stage']);
    });

    it('authored in Chinese with `fallbackLocale: en`: a French reader still reads English', async () => {
        const rest = makeRest(withEnglish(DECLARED_CHINESE), { object: TICKET(DECLARED_CHINESE), app: APP(DECLARED_CHINESE) });
        expect(ticketLabels(await item(rest, 'object', 'gd_ticket', 'fr'))).toEqual(ENGLISH);
        expect(appLabels(await item(rest, 'app', 'gd_app', 'fr'))).toEqual(['Ticket desk', 'Tickets']);
    });
});

/**
 * [#43803] A reader of the source language in another script or region can read
 * the authored text, so it comes before the deployment's English fallback.
 */
describe('a package that declares Chinese as its source, read by a Traditional Chinese reader', () => {
    /** The deployment IS that app's: its source language is Chinese. */
    const chinese = (bundles: Record<string, unknown>) => {
        const i18n = deployment();
        i18n.setDefaultLocale('zh-CN');
        // No other package's Chinese bundle: with one, the request is `zh-Hans` before the rule is asked.
        i18n.replacePackageTranslations(HOTCRM, {});
        i18n.replacePackageTranslations(DECLARED_CHINESE, bundles as any);
        return makeRest(i18n, { object: TICKET(DECLARED_CHINESE), app: APP(DECLARED_CHINESE), view: VIEW(DECLARED_CHINESE) });
    };

    it.each(['zh-TW', 'zh-HK', 'zh-Hant'])('with an English translation alone, a %s reader reads the Chinese text on every read', async (locale) => {
        const rest = chinese({ en: EN });
        expect(ticketLabels(await item(rest, 'object', 'gd_ticket', locale))).toEqual(AUTHORED);
        expect(ticketLabels((await list(rest, 'object', locale))[0])).toEqual(AUTHORED);
        expect(appLabels(await item(rest, 'app', 'gd_app', locale))).toEqual(['工单管理', '工单']);
        expect((await item(rest, 'view', 'gd_ticket.open', locale)).label).toBe('未关闭');
    });

    it('with a zh-TW translation too, that one answers, and what it leaves out reads the Chinese text', async () => {
        const rest = chinese({ en: EN, 'zh-TW': { objects: { gd_ticket: { label: '工單', fields: { title: { label: '標題' } } } } } });
        expect(ticketLabels(await item(rest, 'object', 'gd_ticket', 'zh-TW'))).toEqual(['工單', '工单', '標題', '优先级', '高']);
    });

    it('an English and a French reader still read the English translation', async () => {
        const rest = chinese({ en: EN });
        expect(ticketLabels(await item(rest, 'object', 'gd_ticket', 'en'))).toEqual(ENGLISH);
        expect(ticketLabels(await item(rest, 'object', 'gd_ticket', 'fr'))).toEqual(ENGLISH);
    });
});

/**
 * [#44225] The reader is compared with the language the item's OWN package is
 * written in, not with the deployment's: a Chinese reader of a Chinese
 * deployment cannot read a Japanese package's text.
 */
describe('a package written in a third language, in a Chinese deployment that falls back to English', () => {
    const JAPANESE = 'com.example.chumon';
    const ORDER = {
        ...TICKET(JAPANESE), label: '注文', pluralLabel: '注文一覧',
        fields: {
            title: { name: 'title', type: 'text', label: '件名' },
            priority: { name: 'priority', type: 'select', label: '優先度', options: [{ value: 'high', label: '高い' }] },
        },
    };
    const WRITTEN = ['注文', '注文一覧', '件名', '優先度', '高い'];
    const rest = (bundles: Record<string, unknown> = { en: EN }, declared: object = { i18n: { defaultLocale: 'ja' } }) => {
        const i18n = deployment();
        i18n.setDefaultLocale('zh-CN');
        i18n.setSourceLocale('zh-CN');
        i18n.replacePackageTranslations(HOTCRM, {});
        recordPackageSourceLocales(i18n, declared, JAPANESE);
        i18n.replacePackageTranslations(JAPANESE, bundles as any);
        return makeRest(i18n, {
            object: ORDER,
            app: { ...APP(JAPANESE), label: '注文管理', navigation: [{ id: 'nav_ticket', type: 'object', objectName: 'gd_ticket', label: '注文' }] },
            view: { ...VIEW(JAPANESE), label: '未完了' },
        });
    };
    const everyRead = async (server: RestServer, locale: string) => [
        ticketLabels(await item(server, 'object', 'gd_ticket', locale)),
        ticketLabels((await list(server, 'object', locale))[0]),
        appLabels(await item(server, 'app', 'gd_app', locale)),
        (await item(server, 'view', 'gd_ticket.open', locale)).label,
    ];
    const IN_ENGLISH = [ENGLISH, ENGLISH, ['Ticket desk', 'Tickets'], 'Open'];
    const AS_WRITTEN = [WRITTEN, WRITTEN, ['注文管理', '注文'], '未完了'];

    it.each(['zh-CN', 'zh-TW', 'en'])('a %s reader reads the English translation on every read', async (locale) => {
        expect(await everyRead(rest(), locale)).toEqual(IN_ENGLISH);
    });

    it('a ja reader reads the Japanese text as written, not the English translation', async () => {
        expect(await everyRead(rest(), 'ja')).toEqual(AS_WRITTEN);
    });

    it('a Chinese translation the package ships still answers first, and what it leaves out reads the English one', async () => {
        const server = rest({ en: EN, 'zh-CN': { objects: { gd_ticket: { label: '订单', fields: { title: { label: '标题' } } } } } });
        expect(ticketLabels(await item(server, 'object', 'gd_ticket', 'zh-CN'))).toEqual(['订单', 'Tickets', '标题', 'Priority', 'High']);
    });

    it('CONTROL — the same package declaring nothing: its text as written, as before', async () => {
        expect(await everyRead(rest({ en: EN }, {}), 'zh-CN')).toEqual(AS_WRITTEN);
    });

    it('CONTROL — the same package declaring the deployment\'s language: its text as written, as before', async () => {
        expect(await everyRead(rest({ en: EN }, { i18n: { sourceLocale: 'zh-CN' } }), 'zh-CN')).toEqual(AS_WRITTEN);
    });
});

/**
 * [#47374] The languages a project declares (`i18n.supportedLocales`) are the
 * languages of its OWN content. The platform's apps and objects declare no
 * `i18n` and ship their own translations, so a reader of a platform language
 * the project left out still reads them in it.
 */
describe('a project that declares zh-Hans and en, read in a platform language it does not declare', () => {
    const PLATFORM = 'com.objectstack.account';
    const PROJECT = 'com.example.fangke';
    const pack = (account: string, profile: string, user: string) => ({
        apps: { account: { label: account, navigation: { nav_profile: { label: profile } } } },
        objects: { sys_user: { label: user } },
        metadataForms: { view: { label: `${account} / view` } },
    });
    const PLATFORM_BUNDLES = {
        en: pack('Account', 'Profile', 'User'),
        'zh-CN': pack('账户', '个人资料', '用户'),
        'zh-Hant': pack('帳戶', '個人資料', '使用者'),
        'ja-JP': pack('アカウント', 'プロフィール', 'ユーザー'),
        ar: pack('الحساب', 'الملف الشخصي', 'المستخدم'),
        fr: pack('Compte', 'Profil', 'Utilisateur'),
    };
    const ACCOUNT = {
        name: 'account', label: 'Account', _packageId: PLATFORM,
        navigation: [{ id: 'nav_profile', type: 'page', label: 'Profile' }],
    };
    const VISITOR = {
        name: 'fk_visitor', label: '访客', pluralLabel: '访客', _packageId: PROJECT,
        fields: {
            phone: { name: 'phone', type: 'text', label: '手机' },
            owner_id: { name: 'owner_id', type: 'lookup', label: 'Owner' },
        },
    };
    const VISITOR_APP = {
        name: 'fk_app', label: '访客登记', _packageId: PROJECT,
        navigation: [{ id: 'nav_visitor', type: 'object', objectName: 'fk_visitor', label: '访客' }],
    };

    /** The project's own bundles arrive before the platform's, as they do at boot. */
    const project = (own: Record<string, unknown> = {}) => {
        const i18n = createMemoryI18n();
        i18n.setDefaultLocale('zh-Hans');
        i18n.setFallbackLocale('en');
        i18n.setSupportedLocales(['zh-Hans', 'en']);
        recordPackageSourceLocales(i18n, { i18n: { defaultLocale: 'zh-Hans' } }, PROJECT);
        i18n.replacePackageTranslations(PROJECT, own as any);
        for (const [locale, data] of Object.entries(PLATFORM_BUNDLES)) i18n.loadTranslations(locale, data);
        return Object.assign(i18n, { getFallbackLocale: () => 'en' });
    };
    const platform = (i18n: unknown = project()) => makeRest(i18n, { app: ACCOUNT, object: { name: 'sys_user', label: 'User', fields: {}, _packageId: PLATFORM } });
    const own = (i18n: unknown = project()) => makeRest(i18n, { app: VISITOR_APP, object: VISITOR });

    it.each([
        ['ar', 'الحساب', 'الملف الشخصي', 'المستخدم'],
        ['ja-JP', 'アカウント', 'プロフィール', 'ユーザー'],
        ['ja', 'アカウント', 'プロフィール', 'ユーザー'],
        ['fr-CA', 'Compte', 'Profil', 'Utilisateur'],
        // A related language the project does declare is not the reader's own.
        ['zh-Hant', '帳戶', '個人資料', '使用者'],
        ['zh-TW', '帳戶', '個人資料', '使用者'],
        // CONTROL: the declared ones, as before.
        ['zh-CN', '账户', '个人资料', '用户'],
        ['en', 'Account', 'Profile', 'User'],
    ])('a %s reader reads the platform\'s app and object in that language, on the item and the list read', async (locale, app, nav, user) => {
        const rest = platform();
        expect(appLabels(await item(rest, 'app', 'account', locale))).toEqual([app, nav]);
        expect(appLabels((await list(rest, 'app', locale))[0])).toEqual([app, nav]);
        expect((await item(rest, 'object', 'sys_user', locale)).label).toBe(user);
        expect((await list(rest, 'object', locale))[0].label).toBe(user);
    });

    it('the project\'s own app and object keep the project\'s text; the column the platform adds reads the reader\'s language', async () => {
        const rest = own();
        for (const [locale, owner] of [['ar', 'المالك'], ['ja', '所有者'], ['zh-Hant', '負責人'], ['zh-CN', '负责人']]) {
            expect(appLabels(await item(rest, 'app', 'fk_app', locale)), locale).toEqual(['访客登记', '访客']);
            const visitor = await item(rest, 'object', 'fk_visitor', locale);
            expect([visitor.label, visitor.fields.phone.label, visitor.fields.owner_id.label], locale).toEqual(['访客', '手机', owner]);
        }
    });

    it('a translation the project ships in a language it does not declare stays unserved for its own items', async () => {
        const rest = own(project({ ar: { objects: { fk_visitor: { label: 'زائر' } } } }));
        expect((await item(rest, 'object', 'fk_visitor', 'ar')).label).toBe('访客');
        expect((await list(rest, 'object', 'ar'))[0].label).toBe('访客');
    });

    it('a language the platform has no translation for reads the platform\'s text as written', async () => {
        expect(appLabels(await item(platform(), 'app', 'account', 'th'))).toEqual(['Account', 'Profile']);
    });

    it('`getLocales()` still answers what the project declared', () => {
        expect(project().getLocales()).toEqual(['zh-Hans', 'en']);
    });
});

describe('[#47593] a project that declares a regional tag the platform table does not list, and renames a platform object', () => {
    const PLATFORM = 'com.objectstack.identity';
    const PROJECT = 'com.example.laden';
    const pack = (user: string, status: string, active: string, blocked: string, email: string) => ({
        objects: { sys_user: { label: user, fields: { status: { label: status, options: { active, blocked } }, email: { label: email } } } },
    });
    const PLATFORM_BUNDLES: Record<string, any> = {
        en: pack('User', 'Status', 'Active', 'Blocked', 'Email'),
        de: pack('Benutzer', 'Zustand', 'Aktiv', 'Gesperrt', 'E-Mail'),
    };
    /** The project renames the object, one field and one option of it, and leaves the rest alone. */
    const RENAMED = { objects: { sys_user: { label: 'Own user', fields: { status: { label: 'Own status', options: { active: 'Own active' } } } } } };
    const SERVED = (packageId: string) => ({
        name: 'sys_user', label: 'User', _packageId: packageId,
        fields: {
            status: { name: 'status', type: 'select', label: 'Status', options: [{ value: 'active', label: 'Active' }, { value: 'blocked', label: 'Blocked' }] },
            email: { name: 'email', type: 'text', label: 'Email' },
        },
    });
    const labels = (doc: any) => [
        doc.label, doc.fields.status.label, ...doc.fields.status.options.map((o: any) => o.label), doc.fields.email.label,
    ];
    const readIn = async (declared: string[], regional: string, locale: string, owner = PLATFORM) => {
        const [source] = declared;
        const i18n = createMemoryI18n();
        i18n.setDefaultLocale(source);
        i18n.setFallbackLocale(source);
        i18n.setSupportedLocales(declared);
        recordPackageSourceLocales(i18n, { i18n: { defaultLocale: source } }, PROJECT);
        i18n.replacePackageTranslations(PROJECT, { [regional]: RENAMED } as any);
        for (const [code, data] of Object.entries(PLATFORM_BUNDLES)) i18n.loadTranslations(code, data);
        const rest = makeRest(Object.assign(i18n, { getFallbackLocale: () => source }), { object: SERVED(owner) });
        const one = labels(await item(rest, 'object', 'sys_user', locale));
        expect(labels((await list(rest, 'object', locale))[0])).toEqual(one);
        return one;
    };

    it.each([
        [['en', 'de-DE'], 'de-DE', 'de', ['Own user', 'Own status', 'Own active', 'Gesperrt', 'E-Mail']],
        [['en', 'de-DE'], 'de-DE', 'de-AT', ['Own user', 'Own status', 'Own active', 'Gesperrt', 'E-Mail']],
        [['en', 'de-DE'], 'de-DE', 'de-DE', ['Own user', 'Own status', 'Own active', 'Gesperrt', 'E-Mail']],
        [['en-GB'], 'en-GB', 'en', ['Own user', 'Own status', 'Own active', 'Blocked', 'Email']],
        [['en-GB'], 'en-GB', 'en-GB', ['Own user', 'Own status', 'Own active', 'Blocked', 'Email']],
        // CONTROL: a language the project does not rename it in.
        [['en', 'de-DE'], 'de-DE', 'en', ['User', 'Status', 'Active', 'Blocked', 'Email']],
    ])('declares %j, renames in %s, read in %s: its names, and the platform\'s for the rest', async (declared, regional, locale, said) => {
        expect(await readIn(declared, regional, locale)).toEqual(said);
    });

    it('CONTROL: an object of a package that declares `i18n` is read in the declared languages alone', async () => {
        expect(await readIn(['en', 'de-DE'], 'de-DE', 'de', PROJECT)).toEqual(['Own user', 'Own status', 'Own active', 'Blocked', 'Email']);
    });
});
