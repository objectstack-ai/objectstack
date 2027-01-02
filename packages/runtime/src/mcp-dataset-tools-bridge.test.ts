// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0149 D2] The HTTP MCP bridge's dataset members (`list_datasets` /
 * `query_dataset`), as `buildMcpBridge` composes them over the analytics
 * service's `datasetTools` executor.
 *
 * Pinned here: the seam is served only by an `analytics` service that carries
 * `datasetTools` (no service, or one without it, is "not served" and the bridge
 * carries no dataset member); the executor is bound to the saved datasets of
 * the protocol's merged read, to the request's security probe and to the tool
 * layer's page cap; and every call runs as the request's own principal.
 * Also pinned (its own describes below): an i18n service that resolves but
 * whose `getLocales` / `getTranslations` throws, over the REAL executor, serves
 * the datasets untranslated with a warning (#34993); and a `?locale=` with no
 * `Accept-Language` answers labels and sentences in that one locale (#35083).
 */

import { describe, it, expect, vi } from 'vitest';
// Paid during collection, not inside a clocked case: the dispatcher reaches
// `standalone-stack.ts`, whose function body `import()`s it (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata';
import { HttpDispatcher } from './http-dispatcher.js';
import { buildMcpBridge, resolveMcpDatasetToolsService, type McpDatasetToolsService } from './domains/mcp.js';
import { AnalyticsServicePlugin, type AnalyticsService } from '@objectstack/service-analytics';

const EC = { userId: 'u1', tenantId: 'org_1', systemPermissions: [] };
const SAVED = [{ name: 'sales_analysis', label: 'Sales analysis', object: 'crm_opportunity' }];
const DEFINITIONS = [
    { name: 'list_datasets', description: 'executor list' },
    { name: 'query_dataset', description: 'executor query' },
];

function harness(services: Record<string, unknown> = {}) {
    const protocol = {
        getMetaItems: vi.fn(async ({ type }: { type: string }) => ({ type, items: type === 'dataset' ? SAVED : [] })),
    };
    const security = {
        describeDelegationNarrowing: vi.fn(async (object: string) => ({ narrowed: true, statement: `narrowed on ${object}` })),
    };
    const bound: Array<Parameters<McpDatasetToolsService['datasetTools']>[0]> = [];
    const executor = {
        definitions: DEFINITIONS,
        listDatasets: vi.fn(async () => ({ datasets: [] })),
        queryDataset: vi.fn(async () => ({ rows: [] })),
    };
    const analytics: McpDatasetToolsService = {
        datasetTools: vi.fn((deps) => {
            bound.push(deps);
            return executor;
        }),
    };
    const all: Record<string, unknown> = { protocol, security, analytics, ...services };
    const kernel: any = { context: { getService: (n: string) => all[n] ?? null } };
    const ctx: any = {
        request: { method: 'POST', url: '/api/v1/mcp', headers: { host: 'acme.test' } },
        environmentId: 'platform',
        executionContext: EC,
    };
    const deps = (new HttpDispatcher(kernel) as any).domainDeps;
    return { protocol, security, analytics, executor, bound, ctx, deps };
}

describe('[ADR-0149 D2] the MCP bridge\'s dataset members', () => {
    it('the seam is served by an analytics service carrying datasetTools, and not without one', async () => {
        const served = harness();
        expect(await resolveMcpDatasetToolsService(served.deps, served.ctx)).toBe(served.analytics);
        const none = harness({ analytics: null });
        expect(await resolveMcpDatasetToolsService(none.deps, none.ctx)).toBeUndefined();
        const older = harness({ analytics: { queryDataset: async () => ({}) } });
        expect(await resolveMcpDatasetToolsService(older.deps, older.ctx)).toBeUndefined();
    });

    it('a bridge built without the seam carries no dataset member, so neither tool is listed', () => {
        const { ctx, deps } = harness();
        const bridge = buildMcpBridge(deps, ctx);
        expect(bridge.listDatasets).toBeUndefined();
        expect(bridge.queryDataset).toBeUndefined();
        expect(bridge.datasetToolDefinitions).toBeUndefined();
    });

    it('hands the executor\'s definitions over unchanged', async () => {
        const { ctx, deps, analytics } = harness();
        const bridge = buildMcpBridge(deps, ctx, { datasetTools: analytics });
        expect(bridge.datasetToolDefinitions()).toBe(DEFINITIONS);
    });

    it('runs list_datasets as the request\'s principal, over the merged dataset read', async () => {
        const { ctx, deps, analytics, executor, bound, protocol } = harness();
        const bridge = buildMcpBridge(deps, ctx, { datasetTools: analytics });
        await bridge.listDatasets({ terms: ['营收'] });
        expect(executor.listDatasets).toHaveBeenCalledWith({ terms: ['营收'] }, EC);
        expect(await bound[0].loadDatasets(EC)).toEqual(SAVED);
        expect(await bound[0].loadDatasetsAsWritten!(EC)).toEqual(SAVED);
        expect(protocol.getMetaItems).toHaveBeenCalledWith({ type: 'dataset' });
    });

    it('runs query_dataset as the request\'s principal, with the tool\'s page cap and the request\'s narrowing probe', async () => {
        const { ctx, deps, analytics, executor, bound, security } = harness();
        const bridge = buildMcpBridge(deps, ctx, { datasetTools: analytics });
        const input = { datasetName: 'sales_analysis', selection: { measures: ['revenue'] } };
        await bridge.queryDataset(input, { maxRows: 7 });
        expect(executor.queryDataset).toHaveBeenCalledWith(input, EC);
        const deps7 = bound.at(-1)!;
        expect(deps7.maxQueryLimit).toBe(7);
        expect(await deps7.diagnoseDelegation!('crm_opportunity', EC)).toEqual({ narrowed: true, statement: 'narrowed on crm_opportunity' });
        expect(security.describeDelegationNarrowing).toHaveBeenCalledWith('crm_opportunity', EC);
    });

    it('a throwing dataset read reaches the executor as a throw, never as an empty catalogue', async () => {
        const { ctx, deps, analytics, bound, protocol } = harness();
        protocol.getMetaItems.mockRejectedValueOnce(new Error('metadata store down'));
        buildMcpBridge(deps, ctx, { datasetTools: analytics }).datasetToolDefinitions();
        await expect(bound[0].loadDatasets(EC)).rejects.toThrow('metadata store down');
    });
});

/**
 * [ADR-0149 D2 · #34993] The HTTP door's dataset members when the request's
 * i18n service RESOLVES but its reads throw — a translation fault, which the
 * shared translator (`translationBundleOf`) answers as no bundle and says. The
 * executor is the REAL one (the analytics service `AnalyticsServicePlugin`
 * registers, admission wired): `list_datasets` keeps the dataset, in its
 * authored text, `partial` with the fault's warning; `query_dataset` answers.
 *
 * Flipped on purpose by #34993 (seat ruling B) from #34876's ruling-A pin
 * (`datasets: []` + `partial`, and a 503), on both transports at once.
 */
describe('[ADR-0149 D2] the HTTP dataset tools when the i18n service resolves but its reads throw', () => {
    const METRICS = {
        name: 'sales_analysis',
        label: 'Sales analysis',
        object: 'crm_opportunity',
        dimensions: [{ name: 'stage', label: 'Stage', field: 'stage', type: 'string' }],
        measures: [{ name: 'revenue', label: 'Revenue', aggregate: 'sum', field: 'amount' }],
    };
    const ZH_CN = { datasets: { sales_analysis: { label: '销售分析' } } };

    /**
     * The analytics service AnalyticsServicePlugin registers, so the executor is
     * the platform's own; over an open security double and an engine double
     * that declares `crm_opportunity`, so a dataset the load hands over IS
     * listed (the control case below), and an empty catalogue is the load's doing.
     */
    async function wiredAnalytics(): Promise<AnalyticsService> {
        const fields = { id: { type: 'text' }, stage: { type: 'text' }, amount: { type: 'number' } };
        const engine = {
            execute: async () => ({ rows: [{ stage: 'won', total_amount: 100 }] }),
            hasObjectMiddleware: () => false,
            getObject: (name: string) => (name === 'crm_opportunity' ? { fields } : undefined),
            resolveEffectiveDatasource: () => undefined,
        };
        const security = {
            getReadFilter: async () => undefined,
            canReadObject: () => true,
            getReadableFields: async () => Object.keys(fields),
            getQueryableFields: async () => Object.keys(fields),
        };
        const registered: Record<string, unknown> = { data: engine, security };
        const pluginCtx = {
            getService: (name: string) => registered[name],
            registerService: (name: string, svc: unknown) => { registered[name] = svc; },
            replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
            logger: { info() {}, warn() {}, error() {}, debug() {} },
        };
        await new AnalyticsServicePlugin({ queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }) }).init(pluginCtx as never);
        const analytics = registered.analytics as AnalyticsService;
        expect(analytics.hasPluginWiredAdmission()).toBe(true);
        return analytics;
    }

    /** A resolved i18n service whose `read` throws `message`; the other read answers a bundle. */
    function i18nWhoseReadThrows(read: 'getLocales' | 'getTranslations', message: string) {
        return {
            getLocales: () => {
                if (read === 'getLocales') throw new Error(message);
                return ['zh-CN', 'en'];
            },
            getTranslations: (locale: string) => {
                if (read === 'getTranslations') throw new Error(message);
                return locale === 'zh-CN' ? ZH_CN : {};
            },
            getDefaultLocale: () => 'zh-CN',
        };
    }

    async function bridgeOverRealExecutor(i18n: unknown, request?: { url?: string; headers?: Record<string, string>; locale?: string }) {
        const analytics = await wiredAnalytics();
        const protocol = { getMetaItems: async ({ type }: { type: string }) => ({ type, items: type === 'dataset' ? [METRICS] : [] }) };
        const { ctx, deps } = harness({ analytics, i18n, protocol });
        if (request?.url) ctx.request.url = request.url;
        if (request?.headers) Object.assign(ctx.request.headers, request.headers);
        if (request?.locale) ctx.executionContext = { ...EC, locale: request.locale };
        expect(await resolveMcpDatasetToolsService(deps, ctx)).toBe(analytics);
        return buildMcpBridge(deps, ctx, { datasetTools: analytics });
    }

    const CASES = [
        { read: 'getLocales' as const, message: 'locales exploded' },
        { read: 'getTranslations' as const, message: 'bundle offline' },
    ];

    it('control: the same harness lists the dataset, in the bundle label, when the reads answer', async () => {
        const answering = {
            getLocales: () => ['zh-CN', 'en'],
            getTranslations: (locale: string) => (locale === 'zh-CN' ? ZH_CN : {}),
            getDefaultLocale: () => 'zh-CN',
        };
        const bridge = await bridgeOverRealExecutor(answering);
        const answer = await bridge.listDatasets!({});
        expect(answer.partial).toBeUndefined();
        expect(answer.datasets.map((d: { name: string; label: string }) => [d.name, d.label])).toEqual([['sales_analysis', '销售分析']]);
    });

    it.each(CASES)('$read throwing: list_datasets keeps the dataset untranslated, partial, with the fixed sentence and no i18n error text', async ({ read, message }) => {
        const bridge = await bridgeOverRealExecutor(i18nWhoseReadThrows(read, message));
        const answer = await bridge.listDatasets!({});
        expect(answer.datasets.map((d: { name: string; label: string }) => [d.name, d.label])).toEqual([['sales_analysis', 'Sales analysis']]);
        expect(answer).toMatchObject({ partial: true, warning: 'The translations could not be read, so labels and descriptions are served untranslated.' });
        expect(JSON.stringify(answer)).not.toContain(message);
    });

    it.each(CASES)('$read throwing: query_dataset answers, in the authored labels', async ({ read, message }) => {
        const bridge = await bridgeOverRealExecutor(i18nWhoseReadThrows(read, message));
        const answer = await bridge.queryDataset!({ datasetName: 'sales_analysis', selection: { measures: ['revenue'] } }, { maxRows: 10 });
        expect(answer.rowCount).toBe(1);
        expect(answer.provenance.dataset).toEqual({ name: 'sales_analysis', label: 'Sales analysis' });
        // [#35707] …and says why the labels are untranslated; `warning` stays the
        // narrowing's alone (this harness's security double narrows every object).
        expect(answer.translationWarning).toBe('The translations could not be read, so labels and descriptions are served untranslated.');
        expect(JSON.stringify(answer)).not.toContain(message);
        expect(answer).toMatchObject({ delegationNarrowed: true, warning: 'narrowed on crm_opportunity' });
    });

    it('[#35707] control: query_dataset over reads that answer carries no translationWarning', async () => {
        const answering = {
            getLocales: () => ['zh-CN', 'en'],
            getTranslations: (locale: string) => (locale === 'zh-CN' ? ZH_CN : {}),
            getDefaultLocale: () => 'zh-CN',
        };
        const bridge = await bridgeOverRealExecutor(answering);
        const answer = await bridge.queryDataset!({ datasetName: 'sales_analysis', selection: { measures: ['revenue'] } }, { maxRows: 10 });
        expect(answer.provenance.dataset).toEqual({ name: 'sales_analysis', label: '销售分析' });
        expect(answer).not.toHaveProperty('translationWarning');
    });

    /**
     * [#35083] `?locale=zh-CN` with no `Accept-Language`, an i18n default of
     * `en`: the labels AND the executor's sentences (`nextStep`, `sourceLine`)
     * answer what an `Accept-Language: zh-CN` caller is answered — one language.
     */
    it('a ?locale= with no Accept-Language answers labels and sentences in that one locale', async () => {
        const enDefault = {
            getLocales: () => ['zh-CN', 'en'],
            getTranslations: (locale: string) => (locale === 'zh-CN' ? ZH_CN : {}),
            getDefaultLocale: () => 'en',
        };
        const ask = async (bridge: any) => ({
            list: await bridge.listDatasets({ terms: ['revenue'] }),
            query: await bridge.queryDataset({ datasetName: 'sales_analysis', selection: { measures: ['revenue'] } }, { maxRows: 10 }),
        });
        const viaQuery = await ask(await bridgeOverRealExecutor(enDefault, { url: '/api/v1/mcp?locale=zh-CN' }));
        const viaHeader = await ask(await bridgeOverRealExecutor(enDefault, { headers: { 'accept-language': 'zh-CN' }, locale: 'zh-CN' }));
        const plain = await ask(await bridgeOverRealExecutor(enDefault));
        expect(viaQuery.list.datasets[0].label).toBe('销售分析');
        expect(viaQuery.list.nextStep).toEqual(viaHeader.list.nextStep);
        expect(viaQuery.query.sourceLine).toBe(viaHeader.query.sourceLine);
        // Control: without the parameter, the default's language, so the two above are the locale's doing.
        expect(plain.list.datasets[0].label).toBe('Sales analysis');
        expect(plain.query.sourceLine).not.toBe(viaHeader.query.sourceLine);
    });
});

/**
 * [ADR-0149 D3, amendment note of 2026-12-01] The HTTP door hands the executor
 * a field-label read over the object `describe_object` serves and localizes:
 * the authored label, and the translation-bundle label for this request's
 * locale. The card's case: 「工时」 is the zh-CN bundle label of the field
 * `hours`, authored "Hours", which a filtered measure 「计费工时」 sums; with
 * the bundle label read, the term is answered from the field and not asked
 * about. The control without a zh-CN bundle label keeps today's ask.
 */
describe('[ADR-0149 D3] the HTTP dataset tools read a field\'s label for the term-names-field test', () => {
    const TIMESHEET = {
        name: 'timesheet',
        label: 'Timesheet',
        fields: { id: { type: 'text', label: 'Id' }, hours: { type: 'number', label: 'Hours' }, billable: { type: 'boolean', label: 'Billable' }, kind: { type: 'select', label: 'Kind', options: [{ value: 'on_site', label: 'On site' }] } },
    };
    const TIMESHEETS = {
        name: 'timesheets',
        label: 'Timesheets',
        object: 'timesheet',
        dimensions: [],
        measures: [{ name: 'billable_hours', label: '计费工时', aggregate: 'sum', field: 'hours', filter: { billable: true } }],
    };

    async function wiredAnalytics(): Promise<AnalyticsService> {
        const engine = {
            execute: async () => ({ rows: [] }),
            hasObjectMiddleware: () => false,
            getObject: (name: string) => (name === 'timesheet' ? TIMESHEET : undefined),
            resolveEffectiveDatasource: () => undefined,
        };
        const security = {
            getReadFilter: async () => undefined,
            canReadObject: () => true,
            getReadableFields: async () => Object.keys(TIMESHEET.fields),
            getQueryableFields: async () => Object.keys(TIMESHEET.fields),
        };
        const registered: Record<string, unknown> = { data: engine, security };
        const pluginCtx = {
            getService: (name: string) => registered[name],
            registerService: (name: string, svc: unknown) => { registered[name] = svc; },
            replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
            logger: { info() {}, warn() {}, error() {}, debug() {} },
        };
        await new AnalyticsServicePlugin({ queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }) }).init(pluginCtx as never);
        return registered.analytics as AnalyticsService;
    }

    function i18nWith(zhCn: Record<string, unknown>) {
        return {
            getLocales: () => ['zh-CN', 'en'],
            getTranslations: (locale: string) => (locale === 'zh-CN' ? zhCn : {}),
            getDefaultLocale: () => 'zh-CN',
        };
    }

    async function bridgeWith(zhCn: Record<string, unknown>, services: Record<string, unknown> = {}) {
        const analytics = await wiredAnalytics();
        const protocol = {
            getMetaItems: async ({ type }: { type: string }) => ({
                type,
                items: type === 'dataset' ? [TIMESHEETS] : type === 'object' ? [TIMESHEET] : [],
            }),
        };
        const h = harness({ analytics, i18n: i18nWith(zhCn), protocol, ...services });
        h.ctx.request.headers['accept-language'] = 'zh-CN';
        h.ctx.executionContext = { ...EC, locale: 'zh-CN' };
        const datasetTools = vi.spyOn(analytics, 'datasetTools');
        return { bridge: buildMcpBridge(h.deps, h.ctx, { datasetTools: analytics }), datasetTools };
    }

    const ZH_FIELD = { objects: { timesheet: { fields: { hours: { label: '工时' }, kind: { label: '类型', options: { on_site: '现场' } } } } } };

    it('the read answers the authored label and the bundle label for the request\'s locale, from the object describe_object serves', async () => {
        const { bridge, datasetTools } = await bridgeWith(ZH_FIELD);
        bridge.datasetToolDefinitions();
        const read = datasetTools.mock.calls[0][0].readFieldLabel!;
        expect(await read('timesheet', 'hours', undefined)).toEqual({ authored: 'Hours', translated: '工时' });
        expect(await read('timesheet', 'no_such_field', undefined)).toEqual({ authored: undefined, translated: undefined });
        expect(await read('no_such_object', 'hours', undefined)).toBeUndefined();
    });

    it('[#45539] the read answers the select options in the request\'s locale, and neither label nor options of a field the caller is not served', async () => {
        const readOf = async (services: Record<string, unknown>) => {
            const { bridge, datasetTools } = await bridgeWith(ZH_FIELD, services);
            bridge.datasetToolDefinitions();
            return datasetTools.mock.calls[0][0].readFieldLabel!('timesheet', 'kind', undefined);
        };
        expect(await readOf({})).toEqual({ authored: 'Kind', translated: '类型', options: [{ value: 'on_site', label: '现场' }] });
        const security = { getReadableFields: async () => ['id', 'hours', 'billable'] };
        expect(await readOf({ security })).toEqual({ authored: undefined, translated: undefined });
    });

    it('工时, the bundle label of the field a filtered measure sums ⇒ no_measure, no candidate, the field named', async () => {
        const { bridge } = await bridgeWith(ZH_FIELD);
        const answer = await bridge.listDatasets!({ terms: ['工时'] });
        expect(answer.nextStep.decision).toBe('no_measure');
        expect(answer.candidates).toBeUndefined();
        expect(answer.nextStep.note).toContain('「工时」指的是字段 工时（对象 "timesheet"、字段 "hours"）');
        expect(answer.nextStep.note).toContain('计费工时（数据集：Timesheets）');
    });

    it('control: with no zh-CN label for the field, 工时 is still a candidate and asked about', async () => {
        const { bridge } = await bridgeWith({});
        const answer = await bridge.listDatasets!({ terms: ['工时'] });
        expect(answer.nextStep.decision).toBe('candidates_only');
        expect(answer.candidates).toEqual([{ term: '工时', dataset: 'timesheets', member: 'measures.billable_hours' }]);
        expect(answer.nextStep.note).toContain('先问用户指的是哪一个');
    });
});

/**
 * [#47750] What the HTTP door says about an organization's default currency,
 * for an amount that has none of its own: the request's own `currency`, which
 * the result columns carry. Without one, `null` only when the setting was read
 * and holds none, for THIS caller's organization; a read that failed answers
 * nothing. The dataset executor is handed the same member.
 */
describe('[#47750] the HTTP bridge answers the organization\'s currency', () => {
    const settings = {
        getMany: vi.fn(async (_ns: string, _keys: string[], scope: { tenantId?: string }) => ({
            timezone: { value: 'UTC' },
            locale: { value: 'en-US' },
            currency: { value: scope.tenantId === 'org_eur' ? 'EUR' : undefined },
        })),
        get: vi.fn(),
    };
    async function answers(ec: Record<string, unknown>, services: Record<string, unknown>) {
        const { ctx, deps, analytics, bound } = harness(services);
        ctx.executionContext = ec;
        const bridge = buildMcpBridge(deps, ctx, { datasetTools: analytics });
        bridge.datasetToolDefinitions();
        const answer = await bridge.organizationCurrency();
        expect(await bound[0].organizationCurrency!(ec)).toBe(answer);
        return answer;
    }

    it('the request\'s currency is the answer, and nothing is read for it', async () => {
        settings.getMany.mockClear();
        expect(await answers({ ...EC, currency: 'JPY' }, { settings })).toBe('JPY');
        expect(settings.getMany).not.toHaveBeenCalled();
    });

    it('two organizations: one has set a currency, one has not', async () => {
        expect(await answers({ ...EC, tenantId: 'org_eur' }, { settings })).toBe('EUR');
        expect(await answers({ ...EC, tenantId: 'org_none' }, { settings })).toBeNull();
    });

    it('a setting that could not be read is not "none set"', async () => {
        const down = async () => { throw new Error('database is down'); };
        const objectql = { find: down, count: down };
        expect(await answers(EC, { settings: { getMany: down, get: down }, objectql })).toBeUndefined();
    });
});
