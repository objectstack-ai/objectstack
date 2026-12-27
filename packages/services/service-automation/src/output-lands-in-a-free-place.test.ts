// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `output` of a resume is kept under the waiting step's id, in a place the
 * run holds nothing else in (`./step-answers.ts`). What an earlier resume of
 * the same step wrote may be sent again. A refused resume consumes nothing: the
 * run stays parked, and a resume without the key goes on.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RESUME_AUTHORITY_SERVICE, RESUME_OPERATOR_ADMISSION, type ResumeSignal } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { renderTextSlot } from './builtin/template.js';
import { refuseLongOutputKeys } from './engine-resume-admission.js';
import { installBuiltinNodes } from './builtin/index.js';
import { placeAnswer, writeAnswer, writeStepOutput } from './step-answers.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent; } } as any;

/** What a `reads` node read: `sources` of its config as a value, and the same path as text. */
type Read = { value: unknown; text: string | undefined };

/** An engine with the built-in nodes, a pausing node that publishes, a counter, a node that fails on demand and a reader. */
function makeEngine(store = new InMemorySuspendedRunStore(), logger = silent) {
    const engine = new AutomationEngine(logger, store);
    installBuiltinNodes(engine, { logger: silent, getService: () => undefined } as any);
    const reads: Read[] = [];
    const failing = { on: false };
    const add = (type: string, execute: (node: any, variables: Map<string, unknown>) => unknown, descriptor?: unknown): void =>
        engine.registerNodeExecutor({ type, ...(descriptor ? { descriptor } : {}), async execute(node: any, variables: Map<string, unknown>) { return execute(node, variables); } } as never);
    add('publishes', (node) => ({ success: true, suspend: true, correlation: 'p', output: node.config?.publish }),
        defineActionDescriptor({ type: 'publishes', version: '1.0.0', name: 'Publishes', supportsPause: true, resumeAuthority: 'any' }));
    /** Waits for its own service. */
    add('signs', () => ({ success: true, suspend: true, correlation: 's' }),
        defineActionDescriptor({ type: 'signs', version: '1.0.0', name: 'Signs', supportsPause: true, resumeAuthority: 'service' }));
    /** Fails when told to, once, and waits otherwise. */
    add('tries', () => {
        if (!failing.on) return { success: true, suspend: true, correlation: 't' };
        failing.on = false;
        return { success: false, error: 'down' };
    }, defineActionDescriptor({ type: 'tries', version: '1.0.0', name: 'Tries', supportsPause: true, resumeAuthority: 'any' }));
    add('writes', (node) => ({ success: true, output: node.config?.output }));
    /** Fills a variable and puts out values of its own, as `get_record` does. */
    add('fills', (node, variables) => {
        variables.set(node.config.name, node.config.value);
        return { success: true, output: node.config.output };
    });
    add('shows', (node, variables) => {
        reads.push({ value: undefined, text: renderTextSlot(`{{ ${node.config.path} }}`, variables) });
        return { success: true };
    });
    add('counts', (_node, variables) => {
        variables.set('rounds', Number(variables.get('rounds') ?? 0) + 1);
        return { success: true };
    });
    /** Sets a name from the second round on. */
    add('settles', (node, variables) => {
        if (Number(variables.get('rounds') ?? 0) > 0) variables.set(node.config.name, node.config.value);
        return { success: true };
    });
    add('fails', () => (failing.on ? { success: false, error: 'down' } : { success: true }));
    add('reads', (node, variables) => {
        const path = node.config.path as string;
        reads.push({
            value: engine.evaluateValueEnvelope({ dialect: 'cel', source: `vars.${path}` }, variables, 'reads'),
            text: renderTextSlot(`{{ ${path} }}`, variables),
        });
        return { success: true };
    });
    return { engine, store, reads, failing };
}

type Node = Record<string, unknown> & { id: string };

/** start → `nodes` in order → a count → end, and back to `loopTo` until `rounds` of them. */
const flowOf = (nodes: Node[], { variables = [] as unknown[], loopTo = undefined as string | undefined, rounds = 2, name = 'lands' } = {}) => {
    const chain = [{ id: 'start', type: 'start' }, ...nodes, { id: 'count', type: 'counts' }, { id: 'end', type: 'end' }];
    return {
        name, label: name, type: 'autolaunched', variables,
        nodes: chain.map((node) => ({ label: node.id, ...node })),
        edges: [
            ...chain.slice(1).map((node, i) => ({
                id: `e${i}`, source: chain[i]!.id, target: node.id,
                ...(node.id === 'end' && loopTo ? { condition: `rounds >= ${rounds}` } : {}),
            })),
            ...(loopTo ? [{ id: 'back', source: 'count', target: loopTo, type: 'back', condition: `rounds < ${rounds}` }] : []),
        ],
    };
};

const ASK: Node = { id: 'ask', type: 'wait', waitEventConfig: { eventType: 'signal', signalName: 'answered' } };
const asks = (id: string): Node => ({ ...ASK, id });
const assigns = (id: string, assignments: Record<string, unknown>): Node => ({ id, type: 'assignment', config: { assignments } });
const readsAt = (path: string, id = 'read'): Node => ({ id, type: 'reads', config: { path } });
const operator: ResumeSignal = { [RESUME_OPERATOR_ADMISSION]: async () => true };

/** One place, in the two ways a caller can spell it. */
const FEE = [['dotted', (fee: unknown) => ({ 'calc.fee': fee })], ['nested', (fee: unknown) => ({ calc: { fee } })]] as const;

describe('where the `output` of a resume lands', () => {
    let made: ReturnType<typeof makeEngine>;
    beforeEach(() => { made = makeEngine(); });

    const start = async (flow: ReturnType<typeof flowOf>, context?: Record<string, unknown>): Promise<string> => {
        made.engine.registerFlow(flow.name, flow as never);
        const paused = await made.engine.execute(flow.name, context as never);
        expect(paused, JSON.stringify(paused)).toMatchObject({ status: 'paused' });
        return paused.runId!;
    };
    const variablesOf = async (runId: string): Promise<Record<string, unknown>> => (await made.engine.getRun(runId))!.variables!;
    /** `output` is refused naming `key`, the run is as it was, and still parked. */
    const refused = async (runId: string, output: Record<string, unknown>, key = Object.keys(output)[0]!, signal: ResumeSignal = {}): Promise<void> => {
        const before = structuredClone(await made.store.load(runId));
        const read = made.reads.length;
        const answer = await made.engine.resume(runId, { ...signal, output });
        expect(answer, JSON.stringify(answer)).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
        expect(answer.error).toContain(`'${key}'`);
        expect(answer.error).toContain('Nothing was applied');
        expect(await made.store.load(runId)).toEqual(before);
        expect(await made.engine.hasSuspendedRun(runId)).toBe(true);
        expect(made.reads).toHaveLength(read);
    };
    const accepted = async (runId: string, output?: Record<string, unknown>, signal: ResumeSignal = {}) => {
        const answer = await made.engine.resume(runId, { ...signal, ...(output ? { output } : {}) });
        expect(answer.success, answer.error).toBe(true);
        return answer;
    };

    describe('a place the run holds is refused', () => {
        it.each([
            ['a figure the step published', { quote: 10 }, [{ quote: 1 }, { 'quote.amount': 1 }, { quote: { amount: 1 } }]],
            ['an object the step published', { quote: { amount: 10 } }, [{ quote: 1 }, { 'quote.amount': 1 }, { quote: { amount: 1 } }, { quote: { note: 'x' } }, { 'quote.note': 'x' }]],
            ['a place inside a dotted name it published', { 'quote.amount': 10 }, [{ quote: 1 }, { quote: {} }, { 'quote.amount': 1 }, { quote: { amount: 1 } }, { quote: { note: 'x', amount: 1 } }]],
        ])('%s', async (_what, publish, outputs) => {
            const runId = await start(flowOf([{ id: 'ask', type: 'publishes', config: { publish } }, readsAt('ask.quote')]));
            for (const output of outputs) await refused(runId, output);
            await accepted(runId, { note: 'x' });
            expect(made.reads[0]!.value).toEqual('quote' in publish ? publish.quote : { amount: 10 });
        });

        it('one key that is held refuses the whole `output`', async () => {
            const runId = await start(flowOf([{ id: 'ask', type: 'publishes', config: { publish: { quote: 10 } } }]));
            await refused(runId, { note: 'x', quote: 1 }, 'quote');
        });

        it('`waitUntil` of a timed wait, for an operator', async () => {
            const runId = await start(flowOf([{ id: 'ask', type: 'wait', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } }]));
            await refused(runId, { waitUntil: '2020-01-01T00:00:00.000Z' }, 'waitUntil', operator);
            await accepted(runId, { note: 'x' }, operator);
        });

        it.each([
            ['an object', { amount: 10 }], ['a text', 'held'], ['a number', 0], ['nothing (null)', null],
        ])('a step whose id is a variable that holds %s', async (_what, value) => {
            const runId = await start(flowOf([assigns('set', { ask: value }), ASK, readsAt('ask')]));
            for (const output of [{ amount: 1 }, { note: 'x' }, { 'a.b': 1 }]) await refused(runId, output);
            await accepted(runId, {});
            expect(made.reads[0]!.value).toEqual(value);
        });

        it.each(['record', 'previous', 'amount'])('a step whose id is `%s`, which the trigger sets', async (id) => {
            const runId = await start(flowOf([asks(id), readsAt(id)]), { record: { id: 'r1', amount: 10 } });
            await refused(runId, { amount: 1 });
            await accepted(runId);
            expect(made.reads[0]!.value).toEqual({ record: { id: 'r1', amount: 10 }, previous: null, amount: 10 }[id]);
        });

        it('a step whose id lies inside a variable', async () => {
            const runId = await start(flowOf([asks('quote.confirm')], { variables: [{ name: 'quote', type: 'object', defaultValue: { amount: 10 } }] }));
            await refused(runId, { by: 'me' });
            await accepted(runId);
        });

        it.each(FEE)('what an earlier step wrote under a longer id, %s', async (_spelling, fee) => {
            const runId = await start(flowOf([{ id: 'ask.calc', type: 'writes', config: { output: { fee: 5, rate: 2 } } }, ASK, readsAt('ask.calc')]));
            await refused(runId, fee(1));
            await refused(runId, { calc: 1 });
            await accepted(runId, { note: 'x' });
            expect(made.reads[0]!.value).toEqual({ fee: 5, rate: 2 });
        });

        it.each(FEE)('a dotted name the flow assigned, %s; a place beside it is free and hides nothing', async (_spelling, fee) => {
            const flow = flowOf([assigns('set', { 'ask.calc.rate': 2 }), ASK, readsAt('ask.calc')]);
            const runId = await start(flow);
            await refused(runId, { calc: { rate: 9 } });
            await refused(runId, { calc: { fee: 1, rate: 9 } });
            await refused(runId, { calc: { fee: 1, $own: 1 } });
            await accepted(runId, fee(1));
            expect(made.reads[0]).toMatchObject({ value: { fee: 1, rate: 2 } });
        });

        it('through a run that calls the flow, at the called run’s own step', async () => {
            made.engine.registerFlow('lands', flowOf([{ id: 'ask', type: 'publishes', config: { publish: { quote: 10 } } }]) as never);
            const parent = await start({ ...flowOf([{ id: 'ask', type: 'subflow', config: { flowName: 'lands' } }]), name: 'parent' });
            const refusedThere = await made.engine.resume(parent, { output: { quote: 1 } });
            expect(refusedThere).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
            expect(made.engine.listSuspendedRuns()).toHaveLength(2);
            await accepted(parent, { note: 'x' });
            expect(made.engine.listSuspendedRuns()).toEqual([]);
        });
    });

    describe('a free place is taken', () => {
        it.each([0, 1])('of a step that failed and was tried again after %i answers, but not its error', async (answers) => {
            const flow = flowOf([{ id: 'ask', type: 'tries' }, readsAt('ask.amount')], { loopTo: 'ask', rounds: answers + 1 });
            flow.nodes.push({ id: 'again', type: 'writes', label: 'again' } as never);
            flow.edges.push(
                { id: 'fault', source: 'ask', target: 'again', type: 'fault' } as never,
                { id: 'retry', source: 'again', target: 'ask', type: 'back' } as never,
            );
            made.failing.on = answers === 0;
            const runId = await start(flow);
            if (answers === 1) {
                made.failing.on = true;
                await accepted(runId, { amount: 1 });
            }
            expect((await variablesOf(runId)).ask).toEqual({ error: 'down' });
            await refused(runId, { error: 'none' });
            await accepted(runId, { amount: 2 });
            expect(made.reads.map((read) => read.value)).toEqual(answers === 0 ? [2] : [1, 2]);
        });

        it('CONTROL: under a step id that is no other name', async () => {
            const runId = await start(flowOf([ASK, readsAt('ask.amount')], { variables: [{ name: 'amount', type: 'number', defaultValue: 10 }] }));
            await accepted(runId, { amount: 1, payload: { $type: 'paid', 'a.b': 1 } });
            expect(made.reads).toEqual([{ value: 1, text: '1' }]);
        });

        it('a variable declared under the step’s id and never set is a place to put it', async () => {
            const runId = await start(flowOf([ASK, readsAt('ask.amount')], { variables: [{ name: 'ask.amount', type: 'number' }] }));
            await accepted(runId, { amount: 1 });
            expect(made.reads[0]!.value).toBe(1);
        });

        it.each([[{ amount: 1 }, true], [{}, false]])('and a condition can ask whether it is there: %j', async (output, there) => {
            const flow = flowOf([ASK, { id: 'thanks', type: 'writes' }], { variables: [{ name: 'ask.amount', type: 'number' }] });
            flow.edges.find((edge) => edge.target === 'thanks')!.condition = 'has(vars.ask) && has(vars.ask.amount) && vars.ask.amount > 0';
            flow.edges.push({ id: 'none', source: 'ask', target: 'count', isDefault: true } as never);
            const runId = await start(flow);
            await accepted(runId, output);
            const steps = (await made.engine.getRun(runId))!.steps!.filter((step) => step.status === 'success').map((step) => step.nodeId);
            expect(steps.includes('thanks')).toBe(there);
        });

        it('a declared default holds it', async () => {
            const runId = await start(flowOf([ASK], { variables: [{ name: 'ask.amount', type: 'number', defaultValue: 0 }] }));
            await refused(runId, { amount: 1 });
            await accepted(runId);
        });

        it('the engine’s own `$` names hold no place', () => {
            const held = new Map<string, unknown>([['$runId', 'r1'], ['ask.$answered', {}], ['ask.calc.$own', { started: 1 }]]);
            expect(placeAnswer(held, 'ask', { calc: 1 })).toEqual({ landings: [['calc', 1]], taken: [], intoLists: [] });
        });

        it('not asked of the owning service’s signal, which writes over what the step published', async () => {
            const runId = await start(flowOf([{ id: 'ask', type: 'publishes', config: { publish: { decision: 'pending' } } }, readsAt('ask.decision')]));
            await accepted(runId, { decision: 'approve' }, { [RESUME_AUTHORITY_SERVICE]: true });
            expect(made.reads[0]!.value).toBe('approve');
        });
    });

    describe('the place of another step is not free, whether that step has run or not', () => {
        const calc: Node = { id: 'ask.calc', type: 'writes', config: { output: { fee: 5 } } };

        it.each([...FEE, ['whole', (fee: unknown) => ({ calc: fee })], ['listed', (fee: unknown) => ({ calc: [fee] })]] as const)(
            'a later step, sent %s; the name beside it is free',
            async (_spelling, fee) => {
                const runId = await start(flowOf([ASK, calc, readsAt('ask.calc.fee')]));
                await refused(runId, fee(1));
                await accepted(runId, { note: 'x' });
                expect(made.reads).toEqual([{ value: 5, text: '5' }]);
            },
        );

        it.each(FEE)('a step on a branch the run does not take, sent %s', async (_spelling, fee) => {
            const flow = flowOf([ASK, calc, { id: 'after', type: 'writes', config: { output: { seen: true } } }]);
            flow.edges.find((edge) => edge.target === 'ask.calc')!.condition = 'false';
            flow.edges.push({ id: 'skip', source: 'ask', target: 'after', isDefault: true } as never);
            const runId = await start(flow);
            await refused(runId, fee(1));
            await accepted(runId, { note: 'x' });
            const steps = (await made.engine.getRun(runId))!.steps!.filter((step) => step.status === 'success').map((step) => step.nodeId);
            expect(steps).toEqual(expect.arrayContaining(['ask', 'after']));
            expect(steps).not.toContain('ask.calc');
        });

        it('a step whose id starts with another’s: it lies in that step’s place', async () => {
            const runId = await start(flowOf([asks('calc.ask'), { id: 'calc', type: 'writes' }]));
            await refused(runId, { fee: 1 });
            await accepted(runId);
        });
    });

    describe('what the flow writes after a resume is what every reader reads', () => {
        it.each(FEE)('an assignment inside the answer, sent %s', async (_spelling, fee) => {
            const runId = await start(flowOf([ASK, assigns('set', { 'ask.calc.fee': 5 }), readsAt('ask.calc.fee')]));
            await accepted(runId, fee(1));
            expect(made.reads).toEqual([{ value: 5, text: '5' }]);
        });
    });

    describe('how a name that runs through a held value is read', () => {
        /** A value held as `ask.calc`, and 5 written as `ask.calc.fee` after it. */
        const heldAs = (value: unknown): Node[] => [assigns('hold', { 'ask.calc': value }), assigns('set', { 'ask.calc.fee': 5 })];
        const run = async (nodes: Node[]) => {
            made.engine.registerFlow('lands', flowOf(nodes) as never);
            const done = await made.engine.execute('lands');
            expect(done.success, done.error).toBe(true);
            return made.reads;
        };

        it('through an object, every reader reads the write', async () => {
            expect(await run([...heldAs({ fee: 1, rate: 2 }), readsAt('ask.calc.fee'), readsAt('ask.calc.rate', 'beside')]))
                .toEqual([{ value: 5, text: '5' }, { value: 2, text: '2' }]);
        });

        it('a list stays a list, in a condition and in a text', async () => {
            const [read] = await run([...heldAs([1, 2]), readsAt('ask.calc')]);
            expect(Array.isArray(read!.value)).toBe(true);
            expect([...(read!.value as unknown[])]).toEqual([1, 2]);
            expect(read!.text).toBe('[1,2]');
        });

        it('a step whose id is the name of the list it fills: a condition reads the list', async () => {
            const fills = { id: 'cases', type: 'fills', config: { name: 'cases', value: [{ id: 'a' }, { id: 'b' }], output: { count: 2 } } };
            const flow = flowOf([fills, assigns('second', { second: { dialect: 'cel', source: 'cases[1].id' } }), readsAt('second')]);
            flow.edges.find((edge) => edge.target === 'second')!.condition = 'size(cases) == 2 && cases[1].id == "b"';
            made.engine.registerFlow('lands', flow as never);
            expect((await made.engine.execute('lands')).success).toBe(true);
            expect(made.reads.map((read) => read.value)).toEqual(['b']);
        });

        it.each([['a text', 'held', 'held'], ['a number', 0, '0']])('%s stays what a text shows', async (_what, value, text) => {
            expect((await run([...heldAs(value), readsAt('ask.calc.fee'), { id: 'whole', type: 'shows', config: { path: 'ask.calc' } }])).map((read) => read.text))
                .toEqual([undefined, text]);
        });
    });

    describe('what an earlier resume of the same step wrote may be sent again', () => {
        const twoRounds = (between: Node[], ask = ASK, rounds = 2) => flowOf([ask, ...between], { loopTo: ask.id, rounds });

        it.each(FEE.flatMap(([first, one]) => FEE.map(([second, two]) => [first, second, one, two] as const)))(
            'sent %s, then %s, then as at first: each round reads what it sent',
            async (_first, _second, one, two) => {
                const runId = await start(twoRounds([readsAt('ask.calc.fee')], ASK, 3));
                await accepted(runId, one(1));
                await accepted(runId, two(2));
                await accepted(runId, one(3));
                expect(made.reads).toEqual([{ value: 1, text: '1' }, { value: 2, text: '2' }, { value: 3, text: '3' }]);
            },
        );

        it('a value inside the one sent before keeps what stood beside it', async () => {
            const runId = await start(twoRounds([readsAt('ask.calc')]));
            await accepted(runId, { calc: { fee: 1, rate: 2 }, other: 'x' });
            await accepted(runId, { 'calc.fee': 3 });
            expect(made.reads.map((read) => read.value)).toEqual([{ fee: 1, rate: 2 }, { fee: 3, rate: 2 }]);
        });

        describe('a list is sent whole', () => {
            const PARTS = ['0', '2', '100000', '00', 'length', 'fee', '0.fee'];

            it.each(PARTS)('a key that runs into a list of an earlier answer is refused: %s', async (part) => {
                const runId = await start(twoRounds([readsAt('ask.list')]));
                await accepted(runId, { list: [1, 2], deep: { list: [1] } });
                await refused(runId, { [`list.${part}`]: 9 });
                await refused(runId, { [`deep.list.${part}`]: 9 });
                await refused(runId, { deep: { list: [2] }, [`deep.list.${part}`]: 9 }, `deep.list.${part}`);
                await accepted(runId, { list: [1, 9], 'deep.rate': 2 });
                expect(made.reads.map((read) => read.value)).toEqual([[1, 2], [1, 9]]);
                expect(await made.engine.hasSuspendedRun(runId)).toBe(false);
            });

            it.each(PARTS)('and so is one beside the list in one `output`, in either order: %s', async (part) => {
                const runId = await start(flowOf([ASK, readsAt('ask.list')]));
                await refused(runId, { list: [1, 2], [`list.${part}`]: 9 }, `list.${part}`);
                await refused(runId, { [`list.${part}`]: 9, list: [1, 2] });
                await refused(runId, { calc: { list: [] }, [`calc.list.${part}`]: 9 }, `calc.list.${part}`);
                await accepted(runId, { list: [1, 2], listed: 1, 'calc.0': 1 });
                expect(made.reads[0]!.value).toEqual([1, 2]);
            });

            it('a number in a key that meets no list is a name like any other', async () => {
                const runId = await start(flowOf([ASK]));
                await accepted(runId, { calc: { fee: 1 }, 'calc.40': 2 });
            });

            it('nor is such a key written where it is not refused first', () => {
                const variables = new Map<string, unknown>();
                writeAnswer(variables, 'ask', { calc: { list: [1, 2] }, note: 'x' });
                writeAnswer(variables, 'ask', { 'calc.list.0': 3, 'calc.list.fee': 3, rows: [1], 'rows.1': 2, note: 'y' });
                expect([variables.get('ask.calc'), variables.get('ask.rows'), variables.get('ask.note')]).toEqual([{ list: [1, 2] }, [1], 'y']);
                expect([...variables.keys()].sort()).toEqual(['ask.$answered', 'ask.calc', 'ask.note', 'ask.rows']);
            });

            it('all names are judged in one walk over the values they run through', () => {
                const PATH = Array.from({ length: 40 }, () => 'a');
                const looksFor = (names: number): number => {
                    let looks = 0;
                    const counted = (depth: number): object =>
                        new Proxy({ a: depth === 0 ? 1 : counted(depth - 1) }, {
                            getOwnPropertyDescriptor: (target, key) => (looks++, Reflect.getOwnPropertyDescriptor(target, key)),
                        });
                    const output: Record<string, unknown> = {};
                    for (let at = 1; at < PATH.length; at++) output[PATH.slice(0, at).join('.')] = counted(PATH.length - at);
                    for (let i = 0; i < names; i++) output[[...PATH, `n${i}`].join('.')] = i;
                    expect(placeAnswer(new Map(), 'ask', output).intoLists).toEqual([]);
                    return looks;
                };
                // One more name adds one look at each value kept above it.
                expect(looksFor(61) - looksFor(1)).toBeLessThanOrEqual(60 * PATH.length);
            });
        });

        describe('the parts of the keys are counted', () => {
            const parts = (count: number, first = 'a'): string => [first, ...Array.from({ length: count - 1 }, () => 'a')].join('.');
            const shown = (key: string): string => `${key.slice(0, 100)}…`;

            it('a key has at most a hundred', async () => {
                const runId = await start(flowOf([ASK, readsAt('ask.b')]));
                await refused(runId, { b: 1, [parts(101)]: 1 }, shown(parts(101)));
                await refused(runId, { [parts(5000)]: 1 }, shown(parts(5000)));
                await accepted(runId, { b: 1, [parts(100)]: 1 });
                expect(made.reads[0]!.value).toBe(1);
            });

            it('all keys together have at most ten thousand', async () => {
                const keys = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [parts(100, `k${i}`), i]));
                const runId = await start(flowOf([ASK, readsAt('ask.k7')]));
                await refused(runId, { ...keys(100), b: 1 }, 'b');
                await refused(runId, keys(3000), shown(parts(100, 'k100')));
                await accepted(runId, keys(100));
                expect(await made.engine.hasSuspendedRun(runId)).toBe(false);
            });

            it('first of all: the answer says nothing of the run', async () => {
                const waiting = await start(flowOf([ASK]));
                const gated = await start(flowOf([{ id: 'ask', type: 'signs' }], { name: 'gated' }));
                const [here, notTheirs, nowhere] = await Promise.all([waiting, gated, 'no-such-run'].map((runId) =>
                    made.engine.resume(runId, { output: { [parts(101)]: 1 } })));
                expect(here).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
                expect(notTheirs).toEqual(here);
                expect(nowhere).toEqual(here);
                // Within the number each of the two has an answer of its own.
                for (const runId of [gated, 'no-such-run']) {
                    expect((await made.engine.resume(runId, { output: { a: 1 } })).code).not.toBe('INVALID_SIGNAL');
                }
            });

            it('only of a caller', () => {
                const signal = { output: { [parts(101)]: 1 } };
                expect(refuseLongOutputKeys(silent, 'r1', signal)?.code).toBe('INVALID_SIGNAL');
                expect(refuseLongOutputKeys(silent, 'r1', { ...signal, [RESUME_AUTHORITY_SERVICE]: true })).toBeNull();
                expect(refuseLongOutputKeys(silent, 'r1', {})).toBeNull();
            });
        });

        it('a refusal names every key it is about, of each kind', async () => {
            const output = { decision: 1, items: [1], 'items.0': 2, free: 4 };
            const runId = await start(flowOf([{ id: 'ask', type: 'publishes', config: { publish: { decision: 'pending' } } }]));
            for (const key of ['decision', 'items.0']) await refused(runId, output, key);
            const { error } = await made.engine.resume(runId, { output });
            expect(error).not.toContain("'free'");
            expect(error).not.toContain("'items'");
        });

        it('a value the flow sets above both answers is what is read after them', async () => {
            const runId = await start(twoRounds([{ id: 'set', type: 'settles', config: { name: 'ask.calc', value: { fee: 9 } } }, readsAt('ask.calc.fee')]));
            await accepted(runId, { calc: { fee: 1 } });
            await accepted(runId, { 'calc.fee': 2 });
            expect(made.reads).toEqual([{ value: 1, text: '1' }, { value: 9, text: '9' }]);
        });

        it('an answer is known by its value, whatever the order of its keys and however a store gave it back', () => {
            const variables = new Map<string, unknown>();
            writeAnswer(variables, 'ask', { note: { b: 1, a: new Date(0), gone: undefined } });
            variables.set('ask.note', { a: '1970-01-01T00:00:00.000Z', b: 1 });
            expect(placeAnswer(variables, 'ask', { note: 2 }).taken).toEqual([]);
            variables.set('ask.note', { a: '1970-01-01T00:00:00.000Z', b: 2 });
            expect(placeAnswer(variables, 'ask', { note: 2 }).taken).toEqual(['note']);
        });

        it('both spellings in one `output`: the last one is read by every reader', async () => {
            const runId = await start(flowOf([ASK, readsAt('ask.calc.fee')]));
            await accepted(runId, { calc: { fee: 1 }, 'calc.fee': 2 });
            expect(made.reads).toEqual([{ value: 2, text: '2' }]);
        });

        it.each(FEE)('after a restart between the rounds, sent %s', async (_spelling, fee) => {
            const flow = twoRounds([readsAt('ask.calc.fee')]);
            const runId = await start(flow);
            await accepted(runId, { ...fee({ b: 1, a: new Date(0) }), note: 'x' });
            made = makeEngine(made.store);
            made.engine.registerFlow(flow.name, flow as never);
            await accepted(runId, { ...fee(2), note: 'y' });
            expect(made.reads).toEqual([{ value: 2, text: '2' }]);
        });

        it('with another waiting step between the rounds, each step its own', async () => {
            const runId = await start(twoRounds([asks('other'), readsAt('ask.note')]));
            await accepted(runId, { note: 1 });
            await accepted(runId, { note: 'other' });
            await accepted(runId, { note: 2 });
            await accepted(runId, { note: 'other again' });
            expect(made.reads.map((read) => read.value)).toEqual([1, 2]);
        });

        it.each([
            ['the flow changed it', { note: '  x ' }, assigns('change', { 'ask.note': 'x' })],
            ['something else holds a name above it', { note: 'x' }, assigns('change', { ask: { id: 'r1' } })],
            ['something else holds a name inside it', { note: 'x' }, assigns('change', { 'ask.note.by': 'me' })],
        ] as const)('not when %s', async (_why, sent, change) => {
            const runId = await start(twoRounds([change]));
            await accepted(runId, sent);
            await refused(runId, { note: 'y' });
            await accepted(runId, {});
        });

        it('not when a step wrote it, the same value included', () => {
            const answers = new Map<string, unknown>();
            writeAnswer(answers, 'ask', { 'calc.fee': 1 });
            expect(placeAnswer(answers, 'ask', { 'calc.fee': 2 }).taken).toEqual([]);
            writeStepOutput(answers, 'ask.calc', { fee: 1 });
            for (const [, fee] of FEE) expect(placeAnswer(answers, 'ask', fee(2)).taken).toEqual([Object.keys(fee(2))[0]]);
        });

        it('not a name the step publishes at its next pause', async () => {
            const publish = { quote: 10 };
            const runId = await start(twoRounds([readsAt('ask.quote')], { id: 'ask', type: 'publishes', config: { publish } }));
            await refused(runId, { quote: 10 });
            await accepted(runId, { note: 'x' });
            await refused(runId, { quote: 10, note: 'y' }, 'quote');
            await accepted(runId, { note: 'y' });
            expect(made.reads.map((read) => read.value)).toEqual([10, 10]);
        });

        it('not for a run parked at its second round without a record', async () => {
            const flow = twoRounds([readsAt('ask.note')]);
            const runId = await start(flow);
            await accepted(runId, { note: 'x' });
            const stored = (await made.store.load(runId))!;
            delete stored.variables['ask.$answered'];
            const store = new InMemorySuspendedRunStore();
            await store.save(stored);
            made = makeEngine(store);
            made.engine.registerFlow(flow.name, flow as never);
            await refused(runId, { note: 'y' });
            await accepted(runId, { other: 'y' });
            expect(made.reads.map((read) => read.value)).toEqual(['x']);
        });

        it('a pause put back by a restore is judged as it was', async () => {
            const runId = await start(twoRounds([{ id: 'may', type: 'fails' }, readsAt('ask.note')]));
            await accepted(runId, { note: 1 });
            made.failing.on = true;
            expect((await made.engine.resume(runId, { output: { note: 2 } })).status).toBe('stranded');
            made.failing.on = false;
            expect((await made.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
            expect((await variablesOf(runId))['ask.note']).toBe(1);
            await accepted(runId, { note: 3 });
            expect(made.reads.map((read) => read.value)).toEqual([1, 3]);
        });
    });

    describe('the record of a step’s answers is the engine’s', () => {
        it.each([
            { output: { $answered: { note: 'd' } } },
            { output: { 'calc.$answered': { note: 'd' } } },
            { output: { calc: { $answered: { note: 'd' } } } },
            { output: { list: [{ deep: { 'x.$answered': 1 } }] } },
        ])('no caller sends it: %j', async (signal) => {
            const runId = await start(flowOf([ASK]));
            const answer = await made.engine.resume(runId, signal);
            expect(answer).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
            expect(answer.error).toContain('$answered');
            await accepted(runId, { calc: { $type: 'x', $own: 1 } });
        });

        it.each([{ kind: { $answered: {} } }, { kind: [{ ask: { $answered: {} } }] }])('nor in a screen’s input: %j', async (variables) => {
            const runId = await start(flowOf([{ id: 'ask', type: 'screen', config: { title: 'K', fields: [{ name: 'kind', label: 'K', type: 'json' }] } }]));
            expect(await made.engine.resume(runId, { variables })).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
            expect(await made.engine.hasSuspendedRun(runId)).toBe(true);
        });

        it.each(['$answered', 'calc.$answered'])('a start binds no variable under a step’s `%s`', async (name) => {
            const flow = flowOf([ASK], { variables: [{ name: `ask.${name}`, type: 'object', isInput: true, defaultValue: {} }] });
            const runId = await start(flow, { record: { id: 'r1', [`ask.${name}`]: {} }, params: { [`ask.${name}`]: {} } });
            const variables = await variablesOf(runId);
            expect(Object.keys(variables)).not.toContain(`ask.${name}`);
            expect(variables).toMatchObject({ id: 'r1', record: { [`ask.${name}`]: {} } });
        });

        it('so what a start hands over changes nothing in what a resume may write', async () => {
            const own = new Map<string, unknown>();
            writeAnswer(own, 'ask', { note: 'held' });
            const flow = flowOf([ASK, readsAt('ask.note')], { variables: [{ name: 'ask.note', type: 'text', defaultValue: 'held' }] });
            const runId = await start(flow, { record: { id: 'r1', 'ask.$answered': own.get('ask.$answered') } });
            await refused(runId, { note: 'x' });
            await accepted(runId);
            expect(made.reads[0]!.value).toBe('held');
        });

        it('nor does what a step puts out, at its pause or later', async () => {
            const runId = await start(flowOf([{ id: 'ask', type: 'publishes', config: { publish: { quote: 1, $answered: {}, 'calc.$answered': {} } } }]));
            expect(Object.keys(await variablesOf(runId)).filter((name) => name.startsWith('ask'))).toEqual(['ask.quote']);
        });

        it('no value and no text of the flow holds it; an operator’s read of the paused run does', async () => {
            const flow = flowOf([ASK, readsAt('ask'), assigns('copy', { kept: { dialect: 'cel', source: 'vars.ask' } })], {
                loopTo: 'ask', variables: [{ name: 'kept', type: 'object', isOutput: true }],
            });
            const runId = await start(flow);
            await accepted(runId, { note: 'x' });
            const variables = await variablesOf(runId);
            expect(variables['ask.$answered']).toEqual({ note: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) });
            expect(variables.kept).toEqual({ note: 'x' });
            expect(made.reads[0]).toEqual({ value: { note: 'x' }, text: '{"note":"x"}' });
            const done = await accepted(runId, { note: 'y' });
            expect(done.output).toEqual({ kept: { note: 'y' } });
            expect(JSON.stringify(done)).not.toContain('$answered');
        });
    });
});

describe('registering a flow warns of a declared variable a start does not bind', () => {
    it.each([['ask.$answered', 1], ['cfg.$mode', 1], ['cfg.mode', 0], ['mode$', 0]])('%s: %i', (name, count) => {
        const warn = vi.fn();
        const { engine } = makeEngine(undefined, { ...silent, warn });
        engine.registerFlow('lands', flowOf([{ id: 'set', type: 'writes' }], { variables: [{ name, type: 'text', isInput: true }] }) as never);
        expect(engine.getFlowRuntimeStates().map((state) => state.name)).toContain('lands');
        expect(warn.mock.calls.filter(([message]) => String(message).includes(`variable '${name}'`))).toHaveLength(count);
    });
});

describe('registering a flow warns of a waiting step whose id is taken', () => {
    const warningsOf = (flow: ReturnType<typeof flowOf>): string[] => {
        const warn = vi.fn();
        const { engine } = makeEngine(undefined, { ...silent, warn });
        engine.registerFlow(flow.name, flow as never);
        expect(engine.getFlowRuntimeStates().map((state) => state.name)).toContain(flow.name);
        return warn.mock.calls.map(([message]) => String(message)).filter((message) => message.includes('waits for a resume'));
    };

    it.each([
        ['a declared variable', flowOf([ASK], { variables: [{ name: 'ask', type: 'text' }] })],
        ['a variable its id lies inside', flowOf([asks('quote.confirm')], { variables: [{ name: 'quote', type: 'object' }] })],
        ['an `outputVariable`', flowOf([{ id: 'get', type: 'get_record', config: { objectName: 'case', outputVariable: 'ask' } }, ASK])],
        ['an `idVariable`', flowOf([{ id: 'form', type: 'screen', config: { objectName: 'case', idVariable: 'ask' } }, ASK])],
        ['an assignment target', flowOf([assigns('set', { ask: 1 }), ASK])],
        ['`record`', flowOf([asks('record')])],
        ['`previous`', flowOf([asks('previous')])],
        ['the start of another step’s id', flowOf([ASK, { id: 'ask.calc', type: 'writes' }])],
        ['an id that starts with another step’s', flowOf([asks('ask.me'), { id: 'ask', type: 'writes' }])],
        ['a variable under its id with a default', flowOf([ASK], { variables: [{ name: 'ask.amount', type: 'number', defaultValue: 0 }] })],
        ['an input under its id', flowOf([ASK], { variables: [{ name: 'ask.amount', type: 'number', isInput: true }] })],
    ])('%s', (_what, flow) => {
        const warnings = warningsOf(flow);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toMatch(/step '(ask|ask\.me|record|previous|quote\.confirm)'/);
    });

    it.each([
        ['an id of its own', flowOf([ASK], { variables: [{ name: 'ask.amount', type: 'number' }, { name: 'asked', type: 'text' }] })],
        ['a step that does not wait', flowOf([{ id: 'set', type: 'assignment', config: { assignments: { set: 1 } } }])],
        ['a step that hands a resume to the run it called', flowOf([{ id: 'call', type: 'subflow', config: { flowName: 'x', outputVariable: 'call' } }])],
    ])('CONTROL: not of %s', (_what, flow) => {
        expect(warningsOf(flow)).toEqual([]);
    });
});
