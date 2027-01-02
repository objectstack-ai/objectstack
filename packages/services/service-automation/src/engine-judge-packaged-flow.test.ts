// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47696] `AutomationEngine.judgePackagedFlow`: the verdict `registerFlow`
 * would give a package's flow once its package is installed, with NOTHING
 * registered. The install door refuses a package by it, so a verdict that is
 * stricter than the registration refuses a package that would have run, and a
 * laxer one installs a flow that never does. Pinned here on the real engine,
 * case by case against the registration the automation plugin makes of a
 * package's flow (a package arm, the `at-rest` posture).
 */

import { describe, it, expect } from 'vitest';
import { AutomationEngine, type FlowTriggerBinding } from './engine.js';

type Rec = Record<string, unknown>;

const START = { id: 'start', type: 'start', label: 'Start' };
const END = { id: 'end', type: 'end', label: 'End' };
const edge = (source: string, target: string, over: Rec = {}) => ({ id: `${source}_${target}`, source, target, ...over });
const flow = (over: Rec = {}): Rec => ({ name: 'f', label: 'F', type: 'autolaunched', nodes: [START, END], edges: [edge('start', 'end')], ...over });
/** A flow with one node between its start (given `start` as its config) and its end. */
const through = (node: Rec, start?: Rec, over: Rec = {}): Rec => flow({
    nodes: [start ? { ...START, config: start } : START, { id: 'm', label: 'Middle', ...node }, END],
    edges: [edge('start', 'm'), edge('m', 'end')],
    ...over,
});
const pause = (id: string) => ({ id, type: 'wait', label: id, waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } });
const assign = (id: string) => ({ id, type: 'assignment', label: id, config: { assignments: {} } });
const api = (config: Rec): Rec => flow({ type: 'api', nodes: [{ ...START, config }, END] });

/** Every flow here is refused by its registration; `says` is a part of the refusal. */
const REFUSED: Record<string, { body: Rec; says: RegExp }> = {
    'a script body without a source': { body: through({ type: 'script', config: { body: { language: 'js', capabilities: [] } } }), says: /source/ },
    'an api flow without a secret': { body: flow({ type: 'api' }), says: /secret/i },
    'an api flow whose secretRef names a platform variable': { body: api({ secretRef: 'OS_AUTH_SECRET' }), says: /secretRef/ },
    'no start node': { body: flow({ nodes: [END], edges: [] }), says: /start/ },
    'no start node, switched off by its status': { body: flow({ status: 'obsolete', nodes: [END], edges: [] }), says: /start/ },
    'a cycle': { body: flow({ nodes: [START, assign('a'), assign('b')], edges: [edge('start', 'a'), edge('a', 'b'), edge('b', 'a')] }), says: /cycle/i },
    'braces in an edge condition': { body: flow({ edges: [edge('start', 'end', { condition: '{record.x} > 1' })] }), says: /record\.x/ },
    'an unknown decision mode': { body: through({ type: 'decision', config: { mode: 'bogus' } }), says: /mode/ },
    'a reserved variable name': { body: flow({ variables: [{ name: '__proto__', type: 'text' }] }), says: /__proto__/ },
};

/** Every flow here registers, a run of it may still fail until something is set up. */
const ADMITTED: Record<string, Rec> = {
    'a plain flow': flow(),
    'an api flow whose secretRef is not set yet': api({ secretRef: 'MY_HOOK_SECRET' }),
    'a node type no plugin provides yet': through({ type: 'acme_plugin_node', config: { anything: 1 } }),
    'a connector that is not configured': through({ type: 'connector_action', connectorConfig: { connectorId: 'nowhere', actionId: 'x', input: {} } }),
    'a read of an unknown object': through({ type: 'get_record', config: { objectName: 'nope', filter: {} } }),
    'a record trigger on an unknown object': flow({ nodes: [{ ...START, config: { objectName: 'nope', triggerType: 'record-after-update' } }, END] }),
    'a subflow that is not there yet': through({ type: 'subflow', config: { flowName: 'g' } }),
    'a flow shipped switched off': flow({ defaultActive: false }),
    'a schedule no cron reads': flow({ type: 'schedule', nodes: [{ ...START, config: { schedule: { type: 'cron', expression: 'nonsense' } } }, END] }),
    'two pauses at once, which a save refuses and a start does not': flow({
        nodes: [START, pause('a'), pause('b'), END],
        edges: [edge('start', 'a'), edge('start', 'b'), edge('a', 'end'), edge('b', 'end')],
    }),
};

const armOf = (packageId: string) => ({ source: 'package', packageId, holder: packageId }) as const;
/** Registers as the plugin arms a package's flow. */
const install = (engine: AutomationEngine, body: unknown, packageId = 'com.a') =>
    engine.registerFlow('f', body, armOf(packageId), { posture: 'at-rest' });

function rig(fieldType?: string) {
    const lines: string[] = [];
    const l: any = { info: () => {}, debug: () => {}, error: (m: string) => lines.push(m), warn: (m: string) => lines.push(m), child: () => l };
    const engine = new AutomationEngine(l);
    const armed: FlowTriggerBinding[] = [];
    engine.registerTrigger({ type: 'record_change', start: (b) => { armed.push(b); }, stop: () => { armed.length = 0; } });
    engine.setObjectSchemaResolver((name) => (name === 'task' && fieldType ? { fields: ['due'], fieldTypes: { due: fieldType } } : undefined));
    // The loader's set as it is when `com.a` is registered, so its `defaultActive` is read as a package's.
    const ship = () => engine.setPackagedFlowSource((name, packageId) => (name === 'f' ? (packageId ?? 'com.a') : undefined));
    engine.sealNodeTypeVocabulary();
    lines.length = 0;
    return { engine, lines, armed, ship };
}

function answer(fn: () => unknown): string {
    try {
        fn();
        return 'registers';
    } catch (e) {
        return String((e as Error).message);
    }
}

describe('[#47696] judgePackagedFlow answers as the registration does', () => {
    it.each(Object.entries(REFUSED))('refused alike: %s', (_case, { body, says }) => {
        const installed = rig();
        installed.ship();
        const registration = answer(() => install(installed.engine, body));
        expect(registration).toMatch(says);
        expect(answer(() => rig().engine.judgePackagedFlow('f', body))).toBe(registration);
    });

    it.each(Object.entries(ADMITTED))('admitted alike: %s', (_case, body) => {
        const installed = rig();
        installed.ship();
        expect(answer(() => install(installed.engine, body))).toBe('registers');
        expect(answer(() => rig().engine.judgePackagedFlow('f', body))).toBe('registers');
    });

    it('a name two packages hold: an upgrade of either, and a third holder, are admitted as they register', () => {
        const { engine, ship } = rig();
        ship();
        install(engine, flow(), 'com.a');
        install(engine, flow(), 'com.b');
        expect(answer(() => engine.judgePackagedFlow('f', flow({ label: 'v2' })))).toBe('registers');
        expect(answer(() => install(engine, flow({ label: 'v2' }), 'com.a'))).toBe('registers');
        expect(answer(() => install(engine, flow(), 'com.c'))).toBe('registers');
    });
});

describe('[#47696] judgePackagedFlow types a value with the object the install leaves', () => {
    const typed = through(
        { type: 'assignment', config: { assignments: { at: { dialect: 'cel', source: 'timestamp(record.due)' } } } },
        { objectName: 'task', triggerType: 'record-after-update' },
    );
    const fields = (type: string) => (name: string) => (name === 'task' ? { due: { type } } : undefined);

    it.each([
        ['a fresh object, its field a date', undefined, fields('date'), 'date'],
        ['a fresh object, its field a datetime', undefined, fields('datetime'), 'datetime'],
        ['an upgrade from date to datetime', 'date', fields('datetime'), 'datetime'],
        ['an upgrade from datetime to date', 'datetime', fields('date'), 'date'],
        ['an object the install leaves as it is', 'date', undefined, 'date'],
        ['an object the install takes away', 'date', () => null, undefined],
    ] as const)('%s', (_case, before, objectFields, after) => {
        const registration = answer(() => install(rig(after).engine, typed));
        expect(registration === 'registers').toBe(after !== 'date');
        expect(answer(() => rig(before).engine.judgePackagedFlow('f', typed, objectFields))).toBe(registration);
    });

    it('an engine with no object registry types nothing, as its registration does', () => {
        const { engine } = rig();
        engine.setObjectSchemaResolver(null);
        expect(answer(() => engine.judgePackagedFlow('f', typed, fields('date')))).toBe('registers');
        expect(answer(() => install(engine, typed))).toBe('registers');
    });
});

describe('[#47696] judgePackagedFlow registers nothing', () => {
    const record = { objectName: 'task', triggerType: 'record-after-update' };
    const good = through({ type: 'acme_plugin_node' }, record);
    const bad = through({ type: 'script', config: { body: { language: 'js', capabilities: [] } } }, record);

    it.each([['admitted', good], ['refused', bad]])('a new name, %s: no held flow, no history, no trigger, no recorded refusal, no line', (_case, body) => {
        const { engine, lines, armed } = rig();
        answer(() => engine.judgePackagedFlow('f', body));
        expect(engine.getFlowSlots('f')).toEqual([]);
        expect(engine.getFlowVersionHistory('f')).toEqual([]);
        expect(engine.getFlowRegistration('f')).toEqual(rig().engine.getFlowRegistration('f'));
        expect(armed).toEqual([]);
        expect(lines).toEqual([]);
    });

    it.each([['admitted', good], ['refused', bad]])('a name the package holds already, %s: the held flow stays as it was', async (_case, body) => {
        const { engine, armed, ship } = rig();
        ship();
        install(engine, flow({ nodes: [{ ...START, config: record }, END] }));
        const held = await engine.getFlow('f');
        const before = [...armed];
        answer(() => engine.judgePackagedFlow('f', body));
        expect(await engine.getFlow('f')).toBe(held);
        expect(engine.getFlowVersionHistory('f')).toHaveLength(1);
        expect(armed).toEqual(before);
        expect(before).toHaveLength(1);
    });

    it('control: the registration of the same flow holds it, records it and arms it', () => {
        const { engine, armed, ship } = rig();
        ship();
        install(engine, good);
        expect(engine.getFlowSlots('f')).toHaveLength(1);
        expect(engine.getFlowVersionHistory('f')).toHaveLength(1);
        expect(armed).toHaveLength(1);
    });
});
