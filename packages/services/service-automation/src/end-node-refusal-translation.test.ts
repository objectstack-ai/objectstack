// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #22450 — a refusing `end` node's message renders in the run's locale.
 *
 * `flows.<flow>.refusals.<node_id>.message` is the key; this file pins its
 * reader. The run stores the refusal ALREADY rendered (`refusalMessage` on the
 * result and on the terminal history row), so the engine picks the translated
 * TEMPLATE before it fills the `{{ }}` holes, through the `i18n` service the
 * automation plugin bridges (`setI18nServiceSource`), in
 * `AutomationContext.locale` — the door's already-resolved
 * `ExecutionContext.locale`. The producer half (the two doors forwarding it) is
 * `flow-run-locale.test.ts` in `@objectstack/runtime`; the contexts below are
 * the literal shape those doors hand the engine.
 *
 * The i18n service here is the REAL in-memory implementation
 * (`createMemoryI18n`, `@objectstack/core`), loaded the way `AppPlugin` loads a
 * stack's bundles — not a double that answers whatever the test wants.
 *
 * ⚠️ Direction, predicted before running: every "translated" pin is RED on the
 * unfixed engine (it rendered the authored English template whatever the
 * locale); every "authored" pin is green on both sides on purpose — they fence
 * the fallback.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { flowRefusalMessageKey } from '@objectstack/spec/system';

import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { installBuiltinNodes } from './builtin/index.js';
import { i18nServiceReader } from './plugin.js';

interface LogLine { level: string; message: string }

function createTestLogger(lines: LogLine[] = []): any {
    const at = (level: string) => (message: unknown) => { lines.push({ level, message: String(message) }); };
    return { info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug'), child: () => createTestLogger(lines) };
}

const AUTHORED = 'Refused: {{ record.name }} is a confirmed duplicate';
const ZH_TEMPLATE = '已拒绝:{{ record.name }} 是已确认的重复记录';
const ACME = { id: 'rec_1', name: 'Acme Corp' } as const;

/** The context a door hands the engine — `locale` is the request's resolved one. */
function doorContext(locale?: string): AutomationContext {
    return {
        event: 'manual', object: 'account', record: { ...ACME }, userId: 'usr_1',
        ...(locale ? { locale } : {}),
    } as unknown as AutomationContext;
}

/** `start → finish`, the finish an `end` declaring `outcome: 'refused'`. */
function refusingFlow(name = 'dedupe') {
    return {
        name, label: name, type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'finish', type: 'end', label: 'Finish', config: { outcome: 'refused', message: AUTHORED } },
        ],
        edges: [{ id: 'e0', source: 'start', target: 'finish' }],
    };
}

/** A stack's bundles, loaded the way `AppPlugin.loadTranslations` hands them to the service. */
function i18nWith(bundles: Record<string, Record<string, unknown>>) {
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(bundles)) i18n.loadTranslations(locale, data);
    return i18n;
}

const ZH_BUNDLE = { flows: { dedupe: { refusals: { finish: { message: ZH_TEMPLATE } } } } };

function engineWith(i18n: unknown, lines: LogLine[] = []) {
    const store = new InMemorySuspendedRunStore();
    const engine = new AutomationEngine(createTestLogger(lines), store);
    // The plugin's own reader, over a kernel whose `i18n` service is `i18n`.
    engine.setI18nServiceSource(i18nServiceReader({
        getService: (<T>(name: string) => {
            if (name === 'i18n' && i18n) return i18n as T;
            throw new Error(`service '${name}' not registered`);
        }) as never,
    }));
    return { engine, store };
}

describe('#22450 — the key the reader asks for', () => {
    it('is `flows.<flow>.refusals.<node_id>.message`', () => {
        expect(flowRefusalMessageKey('dedupe', 'finish')).toBe('flows.dedupe.refusals.finish.message');
    });
});

describe('#22450 — a zh-CN run of a refused flow stores the translated message', () => {
    it('renders the zh-CN template with its hole filled, on the result and on the history row', async () => {
        const { engine, store } = engineWith(i18nWith({ 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('dedupe', refusingFlow() as never);

        const result = await engine.execute('dedupe', doorContext('zh-CN'));

        expect(result.success).toBe(true);
        expect(result.status).toBe('refused');
        expect(result.refusalMessage).toBe('已拒绝:Acme Corp 是已确认的重复记录');

        const runs = await engine.listRuns('dedupe', { limit: 1 });
        const record = await store.loadTerminal!(runs[0]!.id);
        expect(record?.status).toBe('refused');
        expect(record?.refusalMessage).toBe('已拒绝:Acme Corp 是已确认的重复记录');
    });

    it('negotiates the requested tag the way the bundle readers do: `zh` reaches the `zh-CN` bundle', async () => {
        const { engine } = engineWith(i18nWith({ en: {}, 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('dedupe', refusingFlow() as never);

        const result = await engine.execute('dedupe', doorContext('zh'));

        expect(result.refusalMessage).toBe('已拒绝:Acme Corp 是已确认的重复记录');
    });
});

describe('#22450 — the authored message renders whenever no translation is picked', () => {
    it('CONTROL — a locale with no entry falls back to the source message', async () => {
        const { engine } = engineWith(i18nWith({ en: {}, 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('dedupe', refusingFlow() as never);

        const result = await engine.execute('dedupe', doorContext('fr-FR'));

        expect(result.status).toBe('refused');
        expect(result.refusalMessage).toBe('Refused: Acme Corp is a confirmed duplicate');
    });

    it('a run with no locale (no person started it) stores the authored message', async () => {
        const { engine } = engineWith(i18nWith({ 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('dedupe', refusingFlow() as never);

        const result = await engine.execute('dedupe', doorContext());

        expect(result.refusalMessage).toBe('Refused: Acme Corp is a confirmed duplicate');
    });

    it('a composition with no `i18n` service renders the authored message', async () => {
        const { engine } = engineWith(undefined);
        engine.registerFlow('dedupe', refusingFlow() as never);

        const result = await engine.execute('dedupe', doorContext('zh-CN'));

        expect(result.refusalMessage).toBe('Refused: Acme Corp is a confirmed duplicate');
    });

    it('a translation that does not compile leaves the refusal a refusal, in the authored text, and says why', async () => {
        const lines: LogLine[] = [];
        const broken = { flows: { dedupe: { refusals: { finish: { message: '已拒绝:{{ record.name | no_such_formatter }}' } } } } };
        const { engine } = engineWith(i18nWith({ 'zh-CN': broken }), lines);
        engine.registerFlow('dedupe', refusingFlow() as never);

        const result = await engine.execute('dedupe', doorContext('zh-CN'));

        expect(result.status).toBe('refused');
        expect(result.refusalMessage).toBe('Refused: Acme Corp is a confirmed duplicate');
        const warning = lines.find((l) => l.level === 'warn' && l.message.includes('flows.dedupe.refusals.finish.message'));
        expect(warning?.message).toContain("the 'zh-Hans' translation");
    });
});

describe('a refusal both texts share is the authored text\'s, and no line blames the translation', () => {
    it('a no-argument `currency` hole with no tenant default fails the run naming the hole, with no translation warning', async () => {
        const lines: LogLine[] = [];
        const zh = { flows: { dedupe: { refusals: { finish: { message: '已拒绝:{{ record.amount | currency }}' } } } } };
        const { engine } = engineWith(i18nWith({ 'zh-CN': zh }), lines);
        const flow = refusingFlow();
        (flow.nodes[1] as { config: { message: string } }).config.message = 'Refused: {{ record.amount | currency }}';
        engine.registerFlow('dedupe', flow as never);

        const result = await engine.execute('dedupe', {
            ...doorContext('zh-CN'), record: { ...ACME, amount: 1234.5 },
        } as unknown as AutomationContext);

        expect(result.success).toBe(false);
        expect(String(result.error)).toContain('{{ record.amount | currency }}');
        expect(String(result.error)).toContain('localization.currency');
        expect(lines.filter((l) => l.level === 'warn' && l.message.includes('translation'))).toEqual([]);
    });

    it('CONTROL — with the tenant default on the run, the zh-CN translation renders in it', async () => {
        const zh = { flows: { dedupe: { refusals: { finish: { message: '已拒绝:{{ record.amount | currency }}' } } } } };
        const { engine } = engineWith(i18nWith({ 'zh-CN': zh }));
        const flow = refusingFlow();
        (flow.nodes[1] as { config: { message: string } }).config.message = 'Refused: {{ record.amount | currency }}';
        engine.registerFlow('dedupe', flow as never);

        const result = await engine.execute('dedupe', {
            ...doorContext('zh-CN'), record: { ...ACME, amount: 1234.5 }, currency: 'CNY',
        } as unknown as AutomationContext);

        expect(result.refusalMessage).toBe(`已拒绝:${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'CNY' }).format(1234.5)}`);
    });
});

describe('#22450 — a door-started run carries its locale into a resumed leg', () => {
    /** `start → ask (screen) → finish (refused)`: the refusal renders on the RESUMED leg. */
    function reviewFlow() {
        return {
            name: 'review', label: 'review', type: 'screen',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                {
                    id: 'ask', type: 'screen', label: 'Ask',
                    config: { waitForInput: true, title: 'Confirm', fields: [{ name: 'ok', label: 'OK', type: 'checkbox' }] },
                },
                { id: 'finish', type: 'end', label: 'Finish', config: { outcome: 'refused', message: AUTHORED } },
            ],
            edges: [
                { id: 'e0', source: 'start', target: 'ask' },
                { id: 'e1', source: 'ask', target: 'finish' },
            ],
        };
    }
    const REVIEW_ZH = { flows: { review: { refusals: { finish: { message: ZH_TEMPLATE } } } } };

    it('a hot resume renders in the locale the run was STARTED in — the resume carries none', async () => {
        const { engine } = engineWith(i18nWith({ 'zh-CN': REVIEW_ZH }));
        installBuiltinNodes(engine, { logger: createTestLogger(), getService: () => undefined } as never);
        engine.registerFlow('review', reviewFlow() as never);

        const paused = await engine.execute('review', doorContext('zh-CN'));
        expect(paused.status).toBe('paused');

        const resumed = await engine.resume(paused.runId!, { variables: { ok: true } } as never);

        expect(resumed.status).toBe('refused');
        expect(resumed.refusalMessage).toBe('已拒绝:Acme Corp 是已确认的重复记录');
    });

    it('a resume sent in another language: the run\'s record keeps the sentence its sender was told', async () => {
        const { engine } = engineWith(i18nWith({ 'zh-CN': REVIEW_ZH }));
        installBuiltinNodes(engine, { logger: createTestLogger(), getService: () => undefined } as never);
        engine.registerFlow('review', reviewFlow() as never);
        const paused = await engine.execute('review', doorContext('en'));

        const resumed = await engine.resume(paused.runId!, { variables: { ok: true }, locale: 'zh-CN' });

        const told = '已拒绝:Acme Corp 是已确认的重复记录';
        expect(resumed).toMatchObject({ status: 'refused', refusalMessage: told });
        expect(await engine.getRun(paused.runId!)).toMatchObject({ status: 'refused', refusalMessage: told });
    });

    it('a cold resume — a second engine over the same store — reads the locale persisted with the run', async () => {
        const i18n = i18nWith({ 'zh-CN': REVIEW_ZH });
        const first = engineWith(i18n);
        installBuiltinNodes(first.engine, { logger: createTestLogger(), getService: () => undefined } as never);
        first.engine.registerFlow('review', reviewFlow() as never);
        const paused = await first.engine.execute('review', doorContext('zh-CN'));
        expect(paused.status).toBe('paused');
        expect((await first.store.load(paused.runId!))?.context?.locale).toBe('zh-CN');

        // A restart: a new engine, nothing in memory, the store the only carrier.
        const second = new AutomationEngine(createTestLogger(), first.store);
        second.setI18nServiceSource(() => i18n as never);
        installBuiltinNodes(second, { logger: createTestLogger(), getService: () => undefined } as never);
        second.registerFlow('review', reviewFlow() as never);

        const resumed = await second.resume(paused.runId!, { variables: { ok: true } } as never);

        expect(resumed.status).toBe('refused');
        expect(resumed.refusalMessage).toBe('已拒绝:Acme Corp 是已确认的重复记录');
    });
});

describe('#22450 — the plugin\'s reader is lazy', () => {
    it('asks the kernel at question time: an `i18n` service registered after the reader was made is read', () => {
        const services = new Map<string, unknown>();
        const reader = i18nServiceReader({
            getService: (<T>(name: string) => {
                if (!services.has(name)) throw new Error(`service '${name}' not registered`);
                return services.get(name) as T;
            }) as never,
        });
        expect(reader()).toBeUndefined();
        const i18n = i18nWith({});
        services.set('i18n', i18n);
        expect(reader()).toBe(i18n);
    });

    it('a service with no `t()` answers nothing', () => {
        const reader = i18nServiceReader({ getService: (() => ({ getLocales: () => [] })) as never });
        expect(reader()).toBeUndefined();
    });
});

describe('[#43800] a flow whose package declares no source language keeps its authored sentence', () => {
    const OWNER = 'com.example.gongdan';
    const refusalIn = async (locale: string, declared: string | undefined, owner: string | undefined = OWNER) => {
        const i18n = i18nWith({ en: {}, 'zh-CN': ZH_BUNDLE });
        i18n.setFallbackLocale('zh-CN');
        i18n.setPackageSourceLocale(OWNER, declared);
        const { engine } = engineWith(i18n);
        engine.registerFlow('dedupe', { ...refusingFlow(), ...(owner ? { _packageId: owner } : {}) } as never);
        return (await engine.execute('dedupe', doorContext(locale))).refusalMessage;
    };
    const AUTHORED_FILLED = 'Refused: Acme Corp is a confirmed duplicate';

    it('a run in a language it has no text in reads the authored template, not another language\'s', async () => {
        expect(await refusalIn('en', undefined)).toBe(AUTHORED_FILLED);
    });

    it('a run in its own language reads the translation', async () => {
        expect(await refusalIn('zh-CN', undefined)).toBe('已拒绝:Acme Corp 是已确认的重复记录');
    });

    it('CONTROL: a package that declares one walks to the fallback, as before', async () => {
        expect(await refusalIn('fr', 'zh-CN')).toBe('已拒绝:Acme Corp 是已确认的重复记录');
    });

    it.each(['en', 'en-GB'])('[#43803] a run in the source language, %s, reads the authored template before the fallback language', async (locale) => {
        expect(await refusalIn(locale, 'en')).toBe(AUTHORED_FILLED);
    });

    it('a flow no package ships reads as authored', async () => {
        expect(await refusalIn('en', 'zh-CN', '')).toBe(AUTHORED_FILLED);
    });
});

describe('[#47514] a flow in a language the project does not declare', () => {
    const OWNER = 'com.objectstack.platform';
    const refusals = (message: string) => ({ flows: { dedupe: { refusals: { finish: { message: `${message}: {{ record.name }}` } } } } });
    const refusalIn = async (declared: string[], locale: string, sourceLocale?: string) => {
        const i18n = i18nWith({ en: refusals('Refused'), 'zh-CN': refusals('已拒绝'), 'zh-Hant': refusals('已拒絕'), de: refusals('Abgelehnt') });
        i18n.setDefaultLocale('en');
        i18n.setFallbackLocale('en');
        i18n.setSupportedLocales(declared);
        i18n.setPackageSourceLocale(OWNER, sourceLocale);
        const { engine } = engineWith(i18n);
        engine.registerFlow('dedupe', { ...refusingFlow(), _packageId: OWNER } as never);
        return (await engine.execute('dedupe', doorContext(locale))).refusalMessage;
    };

    it.each([
        ['A, German', ['en'], 'de', 'Abgelehnt'],
        ['B, Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', '已拒絕'],
        ['CONTROL, Simplified Chinese', ['en', 'zh-Hans'], 'zh-Hans', '已拒绝'],
    ])('case %s: the platform\'s flow refuses in it', async (_case, declared, locale, said) => {
        expect(await refusalIn(declared, locale)).toBe(`${said}: Acme Corp`);
    });

    it('CONTROL: a flow of a package that declares `i18n` keeps the related language the project declares', async () => {
        expect(await refusalIn(['en', 'zh-Hans'], 'zh-Hant', 'en')).toBe('已拒绝: Acme Corp');
    });
});
