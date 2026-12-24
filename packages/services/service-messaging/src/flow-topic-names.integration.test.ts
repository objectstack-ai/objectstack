// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The names of an environment's flow topics (`flow-topic-names.ts`), over the
 * real metadata registry and the real protocol's template list: which template
 * a step's name means when two packages hold it, how several steps of one
 * topic name it, which language answers, and how many lists are read.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { flowTopicNameSources, readFlowTopicNames } from './flow-topic-names.js';
import { notifySteps } from './preference-options.js';

const silent: any = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };

const A = 'com.acme.alpha';
const B = 'com.acme.beta';
const C = 'com.acme.gamma';

let engine: ObjectQL | undefined;

afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
});

/** Labels by locale of one template. */
type Bundle = Record<string, string>;

interface Environment {
    /** Each package's templates by name. */
    templates: Record<string, Record<string, Bundle>>;
    /** The packages each package depends on. */
    dependencies?: Record<string, string[]>;
    /** Whose own flow body is armed, by flow name or slot key. */
    armed?: Record<string, string>;
    /** The flows each package ships, `PACKAGE/NAME`. */
    ships?: string[];
    fallbackLocale?: string;
}

async function environment(env: Environment) {
    await engine?.destroy();
    const ql = new ObjectQL({ logger: silent });
    engine = ql;
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    ql.registry.registerObject(SysMetadataObject as never, '@objectstack/metadata-core');
    await ql.syncSchemas();
    for (const id of new Set([...Object.keys(env.templates), ...Object.keys(env.dependencies ?? {})])) {
        ql.registry.installPackage({
            id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()!,
            dependencies: Object.fromEntries((env.dependencies?.[id] ?? []).map((d) => [d, '^1.0.0'])),
        } as never, 'code');
    }
    for (const [packageId, templates] of Object.entries(env.templates)) {
        for (const [name, bundle] of Object.entries(templates)) {
            for (const [locale, label] of Object.entries(bundle)) {
                ql.registry.registerItem(
                    'email_template',
                    { name, label, locale, subject: `${label} subject`, bodyHtml: '<p>x</p>' },
                    'name' as never,
                    packageId,
                );
            }
        }
    }
    const protocol = new ObjectStackProtocolImplementation(ql as never);
    const templateLists = vi.spyOn(protocol, 'getMetaItemsForExecution');
    const services: Record<string, unknown> = {
        protocol,
        objectql: ql,
        automation: {
            armedFlowPackage: (key: string) => env.armed?.[key],
            packagedFlowSlotOwner: (name: string, packageId: string) => (env.ships?.includes(`${packageId}/${name}`) ? packageId : undefined),
        },
        i18n: { getFallbackLocale: () => env.fallbackLocale },
    };
    const sources = flowTopicNameSources(<T>(name: string) => services[name] as T | undefined);
    const names = async (flows: unknown[], locale?: string) =>
        Object.fromEntries(await readFlowTopicNames(sources, notifySteps(flows), locale));
    return { names, templateLists };
}

/** A flow of `packageId` whose notify steps carry these configs. */
const flow = (name: string, packageId: string | undefined, ...configs: Array<Record<string, unknown>>) => ({
    name,
    ...(packageId ? { _packageId: packageId } : {}),
    nodes: configs.map((config, i) => ({ id: `n${i}`, type: 'notify', config })),
});

const APPROVED: Bundle = { 'en-US': 'Account approved', 'zh-CN': '客户已批准' };
const REJECTED: Bundle = { 'en-US': 'Account rejected', 'zh-CN': '客户未批准' };

describe('the name of a flow topic — from the template its step sends', () => {
    it("is the template's label in the reader's language", async () => {
        const { names } = await environment({ templates: { [A]: { 'crm.approved': APPROVED } }, armed: { approve: A } });
        const flows = [flow('approve', A, { topic: 'account_approved', template: 'crm.approved' })];
        expect(await names(flows, 'zh-CN')).toEqual({ account_approved: '客户已批准' });
        expect(await names(flows, 'zh')).toEqual({ account_approved: '客户已批准' });
        expect(await names(flows, 'en')).toEqual({ account_approved: 'Account approved' });
    });

    it("a language the template lacks reads the stack's declared fallback, then en-US, then the one there is", async () => {
        const flows = [flow('approve', A, { topic: 't', template: 'crm.approved' })];
        const declared = await environment({ templates: { [A]: { 'crm.approved': APPROVED } }, fallbackLocale: 'zh-CN' });
        expect(await declared.names(flows, 'fr')).toEqual({ t: '客户已批准' });
        const undeclared = await environment({ templates: { [A]: { 'crm.approved': APPROVED } } });
        expect(await undeclared.names(flows, 'fr')).toEqual({ t: 'Account approved' });
        const single = await environment({ templates: { [A]: { 'crm.approved': { 'ja-JP': '承認' } } } });
        expect(await single.names(flows, 'fr')).toEqual({ t: '承認' });
    });

    it('reads the template a literal payload names, and a step inside a loop', async () => {
        const { names } = await environment({ templates: { [A]: { 'crm.approved': APPROVED, 'crm.rejected': REJECTED } } });
        const looped = {
            name: 'sweep',
            _packageId: A,
            nodes: [{
                id: 'loop', type: 'loop',
                config: { body: { nodes: [{ id: 'n', type: 'notify', config: { topic: 'nested', template: 'crm.rejected' } }], edges: [] } },
            }],
        };
        expect(await names([flow('one', A, { topic: 'by_payload', payload: { template: ' crm.approved ' } }), looped], 'en')).toEqual({
            by_payload: 'Account approved',
            nested: 'Account rejected',
        });
    });

    it('a step with an inline title, or whose template nothing holds, gives no name', async () => {
        const { names } = await environment({ templates: { [A]: { 'crm.approved': APPROVED } } });
        expect(await names([
            flow('inline', A, { topic: 'inline', title: 'Hello' }),
            flow('missing', A, { topic: 'missing', template: 'crm.gone' }),
        ], 'en')).toEqual({});
    });
});

describe('the name of a flow topic — several steps', () => {
    const templates = { [A]: { 'crm.approved': APPROVED, 'crm.rejected': REJECTED } };

    it('steps with different templates name it by all of them, in one order whatever order the flows come in', async () => {
        const { names } = await environment({ templates });
        const flows = [
            flow('two', A, { topic: 'decided', template: 'crm.rejected' }),
            flow('one', A, { topic: 'decided', template: 'crm.approved' }, { topic: 'decided', template: 'crm.approved' }),
        ];
        expect(await names(flows, 'zh-CN')).toEqual({ decided: '客户已批准 / 客户未批准' });
        expect(await names([...flows].reverse(), 'zh-CN')).toEqual({ decided: '客户已批准 / 客户未批准' });
    });

    it('one step with no name leaves the topic its key', async () => {
        const { names } = await environment({ templates });
        expect(await names([
            flow('one', A, { topic: 'mixed', template: 'crm.approved' }),
            flow('two', A, { topic: 'mixed', title: 'Something else' }),
        ], 'en')).toEqual({});
    });
});

describe('the name of a flow topic — a template name two packages hold', () => {
    const templates = {
        [A]: { welcome: { 'en-US': 'Alpha welcome', 'zh-CN': 'Alpha 欢迎' } },
        [B]: { welcome: { 'en-US': 'Beta welcome', 'zh-CN': 'Beta 欢迎' } },
    };

    it("each package's flow is named by its own package's template, never the other's", async () => {
        const { names } = await environment({ templates, armed: { [`${A}/greet`]: A, [`${B}/greet`]: B } });
        expect(await names([
            flow('greet', B, { topic: 'beta_topic', template: 'welcome' }),
            flow('greet', A, { topic: 'alpha_topic', template: 'welcome' }),
        ], 'zh-CN')).toEqual({ alpha_topic: 'Alpha 欢迎', beta_topic: 'Beta 欢迎' });
    });

    it('a flow of a third package is named by the one it depends on, and by neither when it depends on none', async () => {
        const flows = [flow('greet', C, { topic: 't', template: 'welcome' })];
        const depending = await environment({ templates, dependencies: { [C]: [B] }, armed: { greet: C } });
        expect(await depending.names(flows, 'en')).toEqual({ t: 'Beta welcome' });
        const apart = await environment({ templates, dependencies: { [C]: [] }, armed: { greet: C } });
        expect(await apart.names(flows, 'en')).toEqual({});
    });

    it('a flow a package stores is named by its own; an edited packaged flow, whose send is refused, by nothing', async () => {
        const flows = [flow('greet', A, { topic: 't', template: 'welcome' })];
        expect(await (await environment({ templates })).names(flows, 'en')).toEqual({ t: 'Alpha welcome' });
        expect(await (await environment({ templates, ships: [`${A}/greet`] })).names(flows, 'en')).toEqual({});
    });

    it('a flow of no package is named by neither', async () => {
        const { names } = await environment({ templates });
        expect(await names([flow('greet', undefined, { topic: 't', template: 'welcome' })], 'en')).toEqual({});
    });
});

describe('the name of a flow topic — what is read', () => {
    it('one template list for any number of topics, and none when no step names a template', async () => {
        const many = await environment({ templates: { [A]: { 'crm.approved': APPROVED, 'crm.rejected': REJECTED } } });
        const configs = Array.from({ length: 20 }, (_, i) => ({ topic: `t${i}`, template: i % 2 ? 'crm.approved' : 'crm.rejected' }));
        expect(Object.keys(await many.names([flow('f', A, ...configs)], 'en'))).toHaveLength(20);
        expect(many.templateLists).toHaveBeenCalledTimes(1);

        const none = await environment({ templates: {} });
        await none.names([flow('f', A, { topic: 't', title: 'Inline' })], 'en');
        expect(none.templateLists).not.toHaveBeenCalled();
    });
});
