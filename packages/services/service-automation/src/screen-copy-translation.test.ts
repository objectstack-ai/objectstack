// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #22507 — a screen's heading and body text render in the run's locale.
 *
 * `flows.<flow>.screens.<node_id>.title` / `.description` are the keys; this
 * file pins their reader. Both slots are `{{ }}` templates the screen executor
 * renders per run, and the client receives the rendered strings, so the
 * maintainer's ruling A states the rule once: a user-read flow string the
 * server renders per run is translated where it is rendered, in the run's
 * locale, before its holes are filled. The executor therefore asks the engine
 * for the translated TEMPLATE (`AutomationEngine.renderFlowTextSlot`, the pick
 * the refusing `end` node makes, `end-node-refusal-translation.test.ts`)
 * through the one `i18n` channel `setI18nServiceSource` attaches, in
 * `AutomationContext.locale`, and only then fills the holes.
 *
 * The i18n service here is the REAL in-memory implementation
 * (`createMemoryI18n`, `@objectstack/core`), loaded the way `AppPlugin` loads a
 * stack's bundles — not a double that answers whatever the test wants.
 *
 * ⚠️ Direction, predicted before running: every "translated" pin is RED on the
 * unfixed executor (it rendered the authored English template whatever the
 * locale); every "authored" pin is green on both sides on purpose — they fence
 * the fallback.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { flowScreenCopyKey } from '@objectstack/spec/system';

import { AutomationEngine } from './engine.js';
import { answeredInLanguageOf } from './answer-language.js';
import { carryChildEndingDelegation, journalledRunOf } from './run-parent-delegation.js';
import { resolveRunDataContext } from './runtime-identity.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { installBuiltinNodes } from './builtin/index.js';
import { i18nServiceReader } from './plugin.js';

interface LogLine { level: string; message: string }

function createTestLogger(lines: LogLine[] = []): any {
    const at = (level: string) => (message: unknown) => { lines.push({ level, message: String(message) }); };
    return { info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug'), child: () => createTestLogger(lines) };
}

const ACME = { id: 'rec_1', name: 'Acme Corp' } as const;

/** The context a door hands the engine — `locale` is the request's resolved one. */
function doorContext(locale?: string): AutomationContext {
    return {
        event: 'manual', object: 'account', record: { ...ACME }, userId: 'usr_1',
        ...(locale ? { locale } : {}),
    } as unknown as AutomationContext;
}

/**
 * `start → confirm (screen) → done (screen)`: two message-only screens, the
 * first with a heading and body text that carry holes, the second reached on
 * the RESUMED leg.
 */
function intakeFlow() {
    return {
        name: 'intake', label: 'Intake', type: 'screen',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            {
                id: 'confirm', type: 'screen', label: 'Confirm Step',
                config: {
                    waitForInput: true,
                    title: 'Confirm {{ record.name }}',
                    description: 'Review {{ record.name }} before you continue.',
                },
            },
            {
                id: 'done', type: 'screen', label: 'Done',
                config: { waitForInput: true, title: 'Finished', description: 'All set for {{ record.name }}.' },
            },
        ],
        edges: [
            { id: 'e0', source: 'start', target: 'confirm' },
            { id: 'e1', source: 'confirm', target: 'done' },
        ],
    };
}

const ZH_BUNDLE = {
    flows: {
        intake: {
            screens: {
                confirm: { title: '确认 {{ record.name }}', description: '继续之前请核对 {{ record.name }}。' },
                done: { title: '已完成', description: '{{ record.name }} 已就绪。' },
            },
        },
    },
};

/** A stack's bundles, loaded the way `AppPlugin.loadTranslations` hands them to the service. */
function i18nWith(bundles: Record<string, Record<string, unknown>>) {
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(bundles)) i18n.loadTranslations(locale, data);
    return i18n;
}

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
    installBuiltinNodes(engine, { logger: createTestLogger(lines), getService: () => undefined } as never);
    return { engine, store };
}

describe('#22507 — the keys the screen executor asks for', () => {
    it('is `flows.<flow>.screens.<node_id>.title` / `.description`', () => {
        expect(flowScreenCopyKey('intake', 'confirm', 'title')).toBe('flows.intake.screens.confirm.title');
        expect(flowScreenCopyKey('intake', 'confirm', 'description')).toBe('flows.intake.screens.confirm.description');
    });
});

describe('#22507 — a zh-CN run serves the screen translated, its holes filled', () => {
    it('renders the zh-CN heading and body text templates with the run\'s values', async () => {
        const { engine } = engineWith(i18nWith({ 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('intake', intakeFlow() as never);

        const paused = await engine.execute('intake', doorContext('zh-CN'));

        expect(paused.status).toBe('paused');
        expect(paused.screen).toMatchObject({
            nodeId: 'confirm',
            title: '确认 Acme Corp',
            description: '继续之前请核对 Acme Corp。',
        });
    });

    it('negotiates the requested tag the way the bundle readers do: `zh` reaches the `zh-CN` bundle', async () => {
        const { engine } = engineWith(i18nWith({ en: {}, 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('intake', intakeFlow() as never);

        const paused = await engine.execute('intake', doorContext('zh'));

        expect(paused.screen?.title).toBe('确认 Acme Corp');
        expect(paused.screen?.description).toBe('继续之前请核对 Acme Corp。');
    });

    it('a resumed leg renders the next screen in the locale the run was STARTED in', async () => {
        const { engine } = engineWith(i18nWith({ 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('intake', intakeFlow() as never);

        const paused = await engine.execute('intake', doorContext('zh-CN'));
        const next = await engine.resume(paused.runId!, { variables: {} } as never);

        expect(next.status).toBe('paused');
        expect(next.screen).toMatchObject({ nodeId: 'done', title: '已完成', description: 'Acme Corp 已就绪。' });
    });

    it('the one `title` key covers the node label a screen with no `config.title` shows', async () => {
        const flow = intakeFlow();
        delete (flow.nodes[1]!.config as { title?: string }).title;
        const { engine } = engineWith(i18nWith({ 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('intake', flow as never);

        const paused = await engine.execute('intake', doorContext('zh-CN'));

        expect(paused.screen?.title).toBe('确认 Acme Corp');
    });

    it('translates an object-form screen\'s heading and body text the same way', async () => {
        const flow = {
            name: 'intake', label: 'Intake', type: 'screen',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                {
                    id: 'confirm', type: 'screen', label: 'Confirm Step',
                    config: {
                        objectName: 'account',
                        title: 'Confirm {{ record.name }}',
                        description: 'Review {{ record.name }} before you continue.',
                    },
                },
            ],
            edges: [{ id: 'e0', source: 'start', target: 'confirm' }],
        };
        const { engine } = engineWith(i18nWith({ 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('intake', flow as never);

        const paused = await engine.execute('intake', doorContext('zh-CN'));

        expect(paused.screen).toMatchObject({
            kind: 'object-form',
            title: '确认 Acme Corp',
            description: '继续之前请核对 Acme Corp。',
        });
    });
});

describe('#22507 — the authored template renders whenever no translation is picked', () => {
    it('CONTROL — a locale with no entry renders the authored heading and body text', async () => {
        const { engine } = engineWith(i18nWith({ en: {}, 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('intake', intakeFlow() as never);

        const paused = await engine.execute('intake', doorContext('fr-FR'));

        expect(paused.screen).toMatchObject({
            title: 'Confirm Acme Corp',
            description: 'Review Acme Corp before you continue.',
        });
    });

    it('a default-locale run is unchanged — the source text it always rendered', async () => {
        const { engine } = engineWith(i18nWith({ en: {}, 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('intake', intakeFlow() as never);

        const paused = await engine.execute('intake', doorContext('en'));

        expect(paused.screen).toMatchObject({
            title: 'Confirm Acme Corp',
            description: 'Review Acme Corp before you continue.',
        });
    });

    it('a run with no locale (no person started it) renders the authored text', async () => {
        const { engine } = engineWith(i18nWith({ 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('intake', intakeFlow() as never);

        const paused = await engine.execute('intake', doorContext());

        expect(paused.screen?.title).toBe('Confirm Acme Corp');
        expect(paused.screen?.description).toBe('Review Acme Corp before you continue.');
    });

    it('a composition with no `i18n` service renders the authored text', async () => {
        const { engine } = engineWith(undefined);
        engine.registerFlow('intake', intakeFlow() as never);

        const paused = await engine.execute('intake', doorContext('zh-CN'));

        expect(paused.screen?.title).toBe('Confirm Acme Corp');
        expect(paused.screen?.description).toBe('Review Acme Corp before you continue.');
    });

    it('an empty skeleton slot is no translation — the authored text renders', async () => {
        const skeleton = { flows: { intake: { screens: { confirm: { title: '', description: '' } } } } };
        const { engine } = engineWith(i18nWith({ 'zh-CN': skeleton }));
        engine.registerFlow('intake', intakeFlow() as never);

        const paused = await engine.execute('intake', doorContext('zh-CN'));

        expect(paused.screen?.title).toBe('Confirm Acme Corp');
        expect(paused.screen?.description).toBe('Review Acme Corp before you continue.');
    });

    it('a bundle never ADDS body text to a screen that authors none', async () => {
        const flow = intakeFlow();
        delete (flow.nodes[1]!.config as { description?: string }).description;
        const { engine } = engineWith(i18nWith({ 'zh-CN': ZH_BUNDLE }));
        engine.registerFlow('intake', flow as never);

        const paused = await engine.execute('intake', doorContext('zh-CN'));

        expect(paused.screen?.title).toBe('确认 Acme Corp');
        expect(paused.screen?.description).toBeUndefined();
    });

    it('a translation that does not compile leaves the screen a screen, in the authored text, and says why', async () => {
        const lines: LogLine[] = [];
        const broken = {
            flows: { intake: { screens: { confirm: { description: '核对 {{ record.name | no_such_formatter }}' } } } },
        };
        const { engine } = engineWith(i18nWith({ 'zh-CN': broken }), lines);
        engine.registerFlow('intake', intakeFlow() as never);

        const paused = await engine.execute('intake', doorContext('zh-CN'));

        expect(paused.status).toBe('paused');
        expect(paused.screen?.description).toBe('Review Acme Corp before you continue.');
        const warning = lines.find((l) => l.level === 'warn' && l.message.includes('flows.intake.screens.confirm.description'));
        expect(warning?.message).toContain("the 'zh-Hans' translation");
        expect(warning?.message).toContain("flow 'intake' screen 'confirm'");
    });
});

// The leg a resume runs answers whoever sent it; what the run stores stays in
// the language of the person who started it (`./answer-language.ts`).
describe('#47181 — a resumed leg answers in the language of the resume', () => {
    const WIZARD_ZH = { flows: { intake: { ...ZH_BUNDLE.flows.intake, successMessage: '完成：{{ record.name }}' } } };
    const wizard = () => ({ ...intakeFlow(), successMessage: 'Done: {{ record.name }}' });
    const inEnglish = { nodeId: 'done', title: 'Finished', description: 'All set for Acme Corp.' };
    const inChinese = { nodeId: 'done', title: '已完成', description: 'Acme Corp 已就绪。' };

    /** An engine whose `probe` node says what each leg hands a node. */
    function probed() {
        const seen: Array<{ at: string; context: AutomationContext }> = [];
        const made = engineWith(i18nWith({ en: {}, 'zh-CN': WIZARD_ZH }));
        made.engine.registerNodeExecutor({
            type: 'probe',
            async execute(node: { id: string }, _variables: unknown, context: AutomationContext) {
                seen.push({ at: node.id, context });
                if (node.id === 'fails') throw new Error('stopped');
                return { success: true };
            },
        } as never);
        return { ...made, seen, heard: () => seen.map(({ at, context }) => `${at}:${context.locale}`) };
    }
    const line = (name: string, nodes: Array<Record<string, unknown>>, more: Record<string, unknown> = {}) => ({
        name, label: name, type: 'autolaunched', ...more,
        nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes.map((node) => ({ label: node.id, ...node }))],
        edges: nodes.map((node, i) => ({ id: `e${i}`, source: i === 0 ? 'start' : String(nodes[i - 1]!.id), target: String(node.id) })),
    });
    const ask = (id: string) => ({ id, type: 'screen', config: { waitForInput: true, title: id } });

    it('shows the next screen in the sender\'s language, and stores the pause in the starter\'s', async () => {
        const { engine, store } = engineWith(i18nWith({ en: {}, 'zh-CN': WIZARD_ZH }));
        engine.registerFlow('intake', wizard() as never);
        const { runId } = await engine.execute('intake', doorContext('zh-CN'));

        expect((await engine.resume(runId!, { locale: 'en' })).screen).toMatchObject(inEnglish);

        const parked = await store.load(runId!);
        expect(parked).toMatchObject({ context: { locale: 'zh-CN' }, screen: inChinese });
        expect(await engine.getSuspendedScreen(runId!)).toMatchObject(inChinese);
        // The next leg names no language (a timer's): the run's own again.
        expect((await engine.resume(runId!, {})).successMessage).toBe('完成：Acme Corp');
    });

    it('answers a person on a run nobody started, and keeps the run without a language', async () => {
        const { engine, store } = engineWith(i18nWith({ en: {}, 'zh-CN': WIZARD_ZH }));
        engine.registerFlow('intake', wizard() as never);
        const { runId } = await engine.execute('intake', doorContext());

        expect((await engine.resume(runId!, { locale: 'zh-CN' })).screen).toMatchObject(inChinese);

        const parked = await store.load(runId!);
        expect(parked?.screen).toMatchObject(inEnglish);
        expect(parked?.context).not.toHaveProperty('locale');
        expect((await engine.resume(runId!, { locale: 'zh-CN' })).successMessage).toBe('完成：Acme Corp');
    });

    it('moves the language alone: who the leg acts for and what it may read stay', async () => {
        const { engine, seen } = probed();
        engine.registerFlow('one', line('one', [ask('wait'), { id: 'after', type: 'probe' }], { runAs: 'user' }) as never);
        for (const signal of [{}, { locale: 'en' }]) {
            const { runId } = await engine.execute('one', { ...doorContext('zh-CN'), positions: ['desk'], permissions: ['p'], tenantId: 'org_1' } as never);
            expect(await engine.resume(runId!, signal)).toMatchObject({ success: true });
        }
        const [asStarted, asSent] = seen.map(({ context }) => ({ ...resolveRunDataContext(context), flowRunId: 'run', flowRootRunId: 'run' }));
        expect(asStarted?.locale).toBe('zh-CN');
        expect(asSent).toEqual({ ...asStarted, locale: 'en' });
    });

    it.each(['the run that waits', 'the called run'])('reaches the steps of both runs when %s is resumed', async (resumed) => {
        const { engine, store, heard } = probed();
        engine.registerFlow('called', line('called', [ask('wait'), { id: 'in_called', type: 'probe' }]) as never);
        engine.registerFlow('caller', line('caller', [
            { id: 'call', type: 'subflow', config: { flowName: 'called' } }, { id: 'in_caller', type: 'probe' }, ask('last'),
        ]) as never);
        const { runId } = await engine.execute('caller', doorContext('zh-CN'));
        const called = (await store.load(runId!))!.correlation!.slice('subflow:'.length);

        expect(await engine.resume(resumed === 'the called run' ? called : runId!, { locale: 'en' })).toMatchObject({ success: true });

        expect(heard()).toEqual(['in_called:en', 'in_caller:en']);
        expect((await store.load(runId!))?.context?.locale).toBe('zh-CN');
    });

    it('a run the leg starts is stored in the starter\'s language: the next item of a `map`', async () => {
        const { engine, store, heard } = probed();
        engine.registerFlow('item', line('item', [{ id: 'first', type: 'probe' }, ask('wait'), { id: 'rest', type: 'probe' }]) as never);
        engine.registerFlow('batch', line('batch', [
            { id: 'each', type: 'map', config: { collection: { dialect: 'cel', source: '[1, 2]' }, iteratorVariable: 'n', flowName: 'item' } },
        ]) as never);
        const { runId } = await engine.execute('batch', doorContext('zh-CN'));
        const itemOf = async () => (await store.load(runId!))!.correlation!.slice('map:'.length);

        expect(await engine.resume(await itemOf(), { locale: 'en' })).toMatchObject({ success: true });
        expect((await store.load(await itemOf()))?.context?.locale).toBe('zh-CN');
        expect(await engine.resume(await itemOf(), {})).toMatchObject({ success: true });

        expect(heard()).toEqual(['first:zh-CN', 'rest:en', 'first:en', 'rest:zh-CN']);
    });

    it('a pause put back after its leg failed is in the starter\'s language', async () => {
        const { engine, store, heard } = probed();
        engine.registerFlow('one', line('one', [ask('wait'), { id: 'fails', type: 'probe' }]) as never);
        const { runId } = await engine.execute('one', doorContext('zh-CN'));

        expect(await engine.resume(runId!, { locale: 'en' })).toMatchObject({ status: 'stranded' });
        await engine.restoreConsumedSuspension(runId!);

        expect((await store.load(runId!))?.context?.locale).toBe('zh-CN');
        await engine.resume(runId!, {});
        expect(heard()).toEqual(['fails:en', 'fails:zh-CN']);
    });

    it('so is one journalled on the delegation that woke it', () => {
        const segment = answeredInLanguageOf({ locale: 'en' }, { ...doorContext('zh-CN'), onBehalfOf: { userId: 'usr_2' } } as never);
        const signal = carryChildEndingDelegation({}, segment);
        expect(signal.locale).toBe('en');
        expect(journalledRunOf({ context: doorContext('zh-CN') } as never, signal, segment).context?.locale).toBe('zh-CN');
    });
});
