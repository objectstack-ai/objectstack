// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47682] The one language the HTTP MCP door answers in: the request's own,
 * then the caller's saved language, then the organization's when somebody set
 * it, then the app's default. An MCP client usually sends no `Accept-Language`
 * (or `*`), so a company that works in Chinese was answered in the app's
 * default, and a metric asked for by its Chinese name was not found.
 *
 * Driven through the real `/mcp` entry (`HttpDispatcher.handleMcp`) and the
 * real dataset executor; the settings service double answers what
 * `SettingsService.get` answers, its `source` included.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Paid during collection, not inside a clocked case (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata';
import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
import { HttpDispatcher } from '../http-dispatcher.js';

const SALES = {
    name: 'sales_margin',
    label: 'Sales margin',
    object: 'sale',
    dimensions: [{ name: 'stage', label: 'Stage', field: 'stage', type: 'string', nullLabel: { en: 'No stage', 'zh-CN': '未分阶段' } }],
    measures: [{ name: 'margin', label: 'Margin', aggregate: 'sum', field: 'amount' }],
};
const SALE = {
    name: 'sale',
    label: 'Sale',
    sharingModel: 'public_read_write',
    fields: {
        stage: { name: 'stage', type: 'select', label: 'Stage', options: [{ value: 'open', label: 'Open' }] },
        amount: { name: 'amount', type: 'number', label: 'Amount' },
    },
};
const DOC = {
    name: 'sale_guide',
    label: 'Sales guide',
    content: '# Sales guide\n\nHow a sale is booked.',
    translations: { 'zh-CN': { label: '销售指南', content: '# 销售指南\n\n如何登记销售。' } },
    _packageId: 'com.acme.sales',
};
/** Under the tag the platform writes Simplified Chinese with: `zh-CN` reaches it by the locale ladder alone. */
const ZH_HANS = {
    datasets: { sales_margin: { label: '销售毛利', measures: { margin: { label: '毛利' } } } },
    objects: { sale: { label: '销售单', fields: { stage: { label: '阶段', options: { open: '进行中' } }, amount: { label: '金额' } } } },
};

interface Company {
    /** `SettingsService.get('localization', 'locale')`; absent: nobody chose, the manifest's placeholder answers. */
    chosen?: string;
    settingsFail?: boolean;
    /** The app's declared `i18n.defaultLocale`. */
    appDefault?: string;
    /** The caller's `sys_user.locale`. */
    saved?: unknown;
}
interface Ask { header?: string; query?: string; ec?: Record<string, unknown> }

const EC = { userId: 'u1', tenantId: 'org_1', positions: [], permissions: [], systemPermissions: [], principalKind: 'human' };

async function analyticsService(i18n: unknown): Promise<unknown> {
    const registered: Record<string, unknown> = {
        data: {
            execute: async () => ({ rows: [{ stage: 'open', margin: 1 }] }),
            hasObjectMiddleware: () => false,
            getObject: (name: string) => (name === 'sale' ? SALE : undefined),
            resolveEffectiveDatasource: () => undefined,
        },
        security: {
            getReadFilter: async () => undefined,
            canReadObject: () => true,
            getReadableFields: async () => Object.keys(SALE.fields),
            getQueryableFields: async () => Object.keys(SALE.fields),
        },
    };
    registered.i18n = i18n;
    await new AnalyticsServicePlugin({ queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }) }).init({
        getService: (name: string) => registered[name],
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        logger: { info() {}, warn() {}, error() {}, debug() {} },
    } as never);
    return registered.analytics;
}

/** The bridge the real `/mcp` entry built for one request of this company. */
async function door(company: Company, ask: Ask = {}) {
    const items: Record<string, unknown[]> = { dataset: [SALES], object: [SALE], doc: [DOC], book: [] };
    const settings = {
        get: vi.fn(async (_ns: string, _key: string, ctx?: { tenantId?: string }) => {
            if (company.settingsFail) throw new Error('settings store down');
            return company.chosen !== undefined && ctx?.tenantId === 'org_1'
                ? { value: company.chosen, source: 'tenant' }
                : { value: 'en-US', source: 'default' };
        }),
    };
    const find = vi.fn(async (object: string, query: any) =>
        object === 'sys_user' && query?.where?.id === 'u1' ? [{ id: 'u1', locale: company.saved ?? null }] : []);
    const i18n = {
        getLocales: () => ['en', 'zh-Hans'],
        getTranslations: (locale: string) => (locale === 'zh-Hans' ? ZH_HANS : {}),
        getDefaultLocale: () => company.appDefault ?? 'en',
    };
    let bridge: any;
    const services: Record<string, unknown> = {
        protocol: { getMetaItems: async ({ type }: { type: string }) => ({ type, items: items[type] ?? [] }) },
        analytics: await analyticsService(i18n),
        settings,
        objectql: { find, getSchema: (name: string) => (name === 'sys_user' ? { name } : undefined), registry: { getObject: () => undefined } },
        i18n,
        mcp: {
            handleHttpRequest: async (_req: Request, o: any) => {
                bridge = o.bridge;
                return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
            },
        },
    };
    const get = (name: string) => services[name] ?? null;
    const kernel: any = { getService: get, getServiceAsync: async (name: string) => get(name), context: { getService: get } };
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    if (ask.header !== undefined) headers['accept-language'] = ask.header;
    // What the shared assembler puts on the envelope: the header, else the setting, its placeholder included.
    const workspaceLocale = company.chosen ?? 'en-US';
    const named = ask.header && ask.header !== '*' ? ask.header : undefined;
    const res = await new HttpDispatcher(kernel, undefined, { enforceProjectMembership: false }).handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, {
        request: new Request(`http://localhost/api/v1/mcp${ask.query ?? ''}`, { method: 'POST', headers, body: '{}' }),
        response: {},
        executionContext: { ...EC, locale: named ?? workspaceLocale, workspaceLocale, ...ask.ec },
    } as any);
    expect(res.response?.status, 'precondition: the MCP route was served').toBe(200);
    return { bridge, settings, find };
}

/** What each text-serving tool of the door answers in, one reading per tool. */
async function languagesOf(bridge: any) {
    const listed = await bridge.listDatasets({ terms: ['毛利'] });
    const queried = await bridge.queryDataset({ datasetName: 'sales_margin', selection: { measures: ['margin'] } }, { maxRows: 5 });
    return {
        decision: listed.nextStep.decision,
        list_datasets: listed.datasets[0].label,
        query_dataset: queried.provenance.dataset.label,
        list_objects: (await bridge.listObjects())[0].label,
        describe_object: (await bridge.describeObject('sale')).label,
        query_records: (await bridge.localizedObjectDefinitionOf('sale')).label,
        sentences: (await bridge.userTextLocales())[0],
        read_package_doc: (await bridge.readPackageDoc({ name: 'sale_guide' })).title,
    };
}

const CHINESE = (sentences: string) => ({
    decision: 'one_measure',
    list_datasets: '销售毛利', query_dataset: '销售毛利', list_objects: '销售单', describe_object: '销售单', query_records: '销售单',
    sentences, read_package_doc: '销售指南',
});
const ENGLISH = (sentences: string) => ({
    decision: 'no_measure',
    list_datasets: 'Sales margin', query_dataset: 'Sales margin', list_objects: 'Sale', describe_object: 'Sale', query_records: 'Sale',
    sentences, read_package_doc: 'Sales guide',
});

const previous = process.env.OS_MCP_SERVER_ENABLED;
beforeEach(() => { process.env.OS_MCP_SERVER_ENABLED = 'true'; });
afterEach(() => {
    vi.restoreAllMocks();
    if (previous === undefined) delete process.env.OS_MCP_SERVER_ENABLED;
    else process.env.OS_MCP_SERVER_ENABLED = previous;
});

describe('[#47682] the HTTP MCP door answers every tool in one language', () => {
    it.each<[string, Company, Ask, ReturnType<typeof CHINESE>]>([
        ['company zh-CN, no header', { chosen: 'zh-CN' }, {}, CHINESE('zh-CN')],
        ['company zh-CN, `Accept-Language: *`', { chosen: 'zh-CN' }, { header: '*' }, CHINESE('zh-CN')],
        ['company en-US chosen, no header', { chosen: 'en-US' }, {}, ENGLISH('en-US')],
        ['company en-US chosen over an app built in zh-CN', { chosen: 'en-US', appDefault: 'zh-CN' }, {}, ENGLISH('en-US')],
        ['company zh-CN, header en wins', { chosen: 'zh-CN', saved: 'zh-CN' }, { header: 'en' }, ENGLISH('en')],
        ['company en-US, header zh-CN wins', { chosen: 'en-US', saved: 'en' }, { header: 'zh-CN' }, CHINESE('zh-CN')],
        ['company zh-CN, ?locale=en wins', { chosen: 'zh-CN' }, { query: '?locale=en' }, ENGLISH('en')],
        ['no company choice keeps the app default en', {}, {}, ENGLISH('en')],
        ['no company choice keeps the app default zh-CN', { appDefault: 'zh-CN' }, {}, CHINESE('zh-CN')],
        ['the person\'s saved zh-CN before the company\'s en-US', { chosen: 'en-US', saved: 'zh-CN' }, {}, CHINESE('zh-CN')],
        ['the person\'s saved en before the company\'s zh-CN', { chosen: 'zh-CN', saved: 'en' }, {}, ENGLISH('en')],
        ['a saved value that is no language tag is no answer', { chosen: 'zh-CN', saved: 'English (US)' }, {}, CHINESE('zh-CN')],
        ['an agent acting for a person', { chosen: 'zh-CN' }, { ec: { principalKind: 'agent', onBehalfOf: { userId: 'u1', principalKind: 'human' } } }, CHINESE('zh-CN')],
    ])('%s', async (_name, company, ask, expected) => {
        const { bridge } = await door(company, ask);
        expect(await languagesOf(bridge)).toEqual(expected);
    });

    it.each<[string, Company, Ask, boolean]>([
        ['header zh-CN', {}, { header: 'zh-CN' }, true],
        ['?locale=zh-CN, no header', {}, { query: '?locale=zh-CN' }, true],
        ['the person\'s saved zh-CN', { chosen: 'en-US', saved: 'zh-CN' }, {}, true],
        ['the app default zh-CN', { appDefault: 'zh-CN' }, {}, true],
        ['the person\'s saved en before the company\'s zh-CN', { chosen: 'zh-CN', saved: 'en' }, {}, false],
        ['no language named anywhere', {}, {}, false],
    ])('[#47780] query_dataset labels the values in its rows in that language: %s', async (_name, company, ask, chinese) => {
        const { bridge } = await door(company, ask);
        const answer = await bridge.queryDataset({ datasetName: 'sales_margin', selection: { measures: ['margin'], dimensions: ['stage'] } }, { maxRows: 5 });
        const column = answer.fields.find((field: { name: string }) => field.name === 'stage');
        expect({ source: answer.provenance.dataset.label, option: answer.rows[0].stage, nullLabel: column.nullLabel })
            .toEqual(chinese
                ? { source: '销售毛利', option: '进行中', nullLabel: '未分阶段' }
                : { source: 'Sales margin', option: 'Open', nullLabel: 'No stage' });
    });

    it('reads the person and the setting once per request, and neither when the request names a language', async () => {
        const plain = await door({ chosen: 'zh-CN' });
        await languagesOf(plain.bridge);
        expect(plain.find.mock.calls.filter(([object]) => object === 'sys_user')).toHaveLength(1);
        expect(plain.settings.get).toHaveBeenCalledTimes(1);

        const named = await door({ chosen: 'zh-CN' }, { header: 'en' });
        await languagesOf(named.bridge);
        expect(named.find.mock.calls.filter(([object]) => object === 'sys_user')).toHaveLength(0);
        expect(named.settings.get).not.toHaveBeenCalled();
    });

    it('a setting that cannot be read costs the language, never the answer', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { bridge } = await door({ settingsFail: true, appDefault: 'zh-CN' });
        expect(await languagesOf(bridge)).toEqual(CHINESE('zh-CN'));
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('[MCP]'), { error: 'settings store down' });
    });
});
