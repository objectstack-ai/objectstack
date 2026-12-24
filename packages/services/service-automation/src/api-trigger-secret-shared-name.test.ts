// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The inbound hook of each of two flows of one name, in two packages, where
 * the first is already registered as the second arrives.
 *
 *  - Both register and both are armed, in either order, whatever form the
 *    first one's secret takes (a literal, a `config.secretRef`, a stored one).
 *  - Each hook's reader answers its own package's secret and no other, and a
 *    flow whose package holds none is never armed, though the other's does.
 *  - The flow that leaves takes only its own hook with it.
 *
 * Over a real `SchemaRegistry` and the one package-scoped resolver, attached as
 * the automation plugin attaches it. Every value is a probe sentinel, not a
 * credential.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import type { FlowTriggerBinding } from './engine.js';
import { AutomationEngine } from './index.js';
import { flowNameResolver } from './plugin.js';

const P1 = 'com.acme.alpha';
const P2 = 'com.acme.beta';
const LITERAL = 'pin-shared-name-literal-71c4';
const NAMED = 'pin-shared-name-named-0be9';
const STORED_1 = 'pin-shared-name-stored-1-5a20';
const STORED_2 = 'pin-shared-name-stored-2-c83f';

const quiet: any = { info() {}, warn() {}, error() {}, debug() {} };
quiet.child = () => quiet;

const hooked = (config: Record<string, unknown> = {}) => ({
    name: 'f',
    label: 'f',
    type: 'api',
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { hookId: 'h1', ...config } },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
});

let registry: SchemaRegistry;
let engine: AutomationEngine;
/** package → the hook secret stored for its flow. */
let stored: Record<string, string>;
/** slot key → the binding armed there. */
let armed: Map<string, FlowTriggerBinding>;

/** The registry holds the flow, then the engine registers it — the order of a save, an install and a boot. */
const hold = (packageId: string, body: ReturnType<typeof hooked>) =>
    registry.registerItem('flow', { ...body, _packageId: packageId } as never, 'name' as never, packageId);
const arrive = (packageId: string, body: ReturnType<typeof hooked>) => {
    hold(packageId, body);
    engine.registerFlow('f', body as never, { source: 'package', packageId, holder: packageId });
};
/** The registry drops the package's flow, then the engine does. */
const leave = (packageId: string) => {
    registry.unregisterItemsByPackage(packageId);
    engine.withdrawFlowSlot(packageId, 'f');
};
const keys = () => [...armed.keys()].sort();
const secretAt = (key: string) => armed.get(key)!.resolveSecret!();

beforeEach(() => {
    registry = new SchemaRegistry();
    registry.logLevel = 'silent';
    for (const id of [P1, P2]) {
        registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()! } as never, 'code');
    }
    stored = {};
    armed = new Map();
    engine = new AutomationEngine(quiet, undefined, { credentialResolver: async (ref: string) => (ref === 'HOOK_KEY' ? NAMED : undefined) } as never);
    engine.setFlowNameResolver(flowNameResolver({ getService: (name: string) => (name === 'objectql' ? { registry } : undefined) } as never));
    engine.setFlowCredentialSource({
        readsByPackage: true,
        holds: (_name, _node, _key, flowPackage) =>
            flowPackage === undefined ? Object.keys(stored).length > 0 : stored[flowPackage] !== undefined,
        held: () => [],
        resolve: async (_name, _node, _key, flowPackage) =>
            flowPackage === undefined ? Object.values(stored)[0] : stored[flowPackage],
    });
    engine.registerTrigger({
        type: 'api',
        // As the inbound trigger refuses a flow with no secret.
        start: (binding: FlowTriggerBinding) => {
            const literal = (binding.config as { secret?: unknown } | undefined)?.secret;
            if (!binding.resolveSecret && typeof literal !== 'string') throw new Error('not armed: no secret');
            armed.set(binding.flowName, binding);
        },
        stop: (key: string) => void armed.delete(key),
    } as never);
});

describe('two packages\' flows of one name, each with an inbound hook of its own', () => {
    const shipped = [
        { form: 'a literal', config: { secret: LITERAL }, answers: LITERAL },
        { form: '`config.secretRef`', config: { secretRef: 'HOOK_KEY' }, answers: NAMED },
        { form: 'a stored secret', config: {}, row: STORED_1, answers: STORED_1 },
        { form: 'a literal a stored secret replaces', config: { secret: LITERAL }, row: STORED_1, answers: STORED_1 },
    ];
    for (const { form, config, row, answers } of shipped) {
        for (const secondFirst of [false, true]) {
            it(`the shipped one with ${form}, ${secondFirst ? 'arriving second' : 'arriving first'}: both armed, each with its own secret`, async () => {
                stored = { ...(row === undefined ? {} : { [P1]: row }), [P2]: STORED_2 };
                const both = [() => arrive(P1, hooked(config)), () => arrive(P2, hooked())];
                for (const step of secondFirst ? both.reverse() : both) step();
                expect(keys()).toEqual([`${P1}/f`, `${P2}/f`]);
                expect([await secretAt(`${P1}/f`), await secretAt(`${P2}/f`)]).toEqual([answers, STORED_2]);
                expect(engine.getTriggerBindingAudit()).toEqual([]);
            });
        }
    }

    it('a boot, where the registry holds both before either registers: both are armed once the second registers', async () => {
        stored = { [P2]: STORED_2 };
        hold(P2, hooked());
        arrive(P1, hooked({ secret: LITERAL }));
        // [M1] Alone under a name the registry holds twice, it is not armed yet.
        expect(keys()).toEqual([]);
        arrive(P2, hooked());
        expect(keys()).toEqual([`${P1}/f`, `${P2}/f`]);
        expect(await secretAt(`${P1}/f`)).toBe(LITERAL);
    });

    it('a flow whose package holds no secret is never armed with the other package\'s, in either order', async () => {
        for (const order of [[P1, P2], [P2, P1]]) {
            stored = { [P1]: STORED_1 };
            for (const packageId of order) arrive(packageId, hooked());
            expect(keys(), order.join()).toEqual([`${P1}/f`]);
            expect(await secretAt(`${P1}/f`)).toBe(STORED_1);
            expect(engine.getTriggerBindingAudit().map((row) => row.flowName)).toEqual([`${P2}/f`]);
            for (const packageId of order) leave(packageId);
            expect([keys(), engine.getFlowSlots('f')]).toEqual([[], []]);
        }
    });

    it('a flow registered alone under a shared name, with no secret of its own, has no reader: the other package\'s secret is not its', async () => {
        stored = { [P2]: STORED_2 };
        hold(P2, hooked());
        arrive(P1, hooked());
        expect(keys()).toEqual([]);
        expect(engine.getTriggerBindingAudit()).toHaveLength(1);
        expect((engine as any).extensions.resolveTriggerBinding('f').binding.resolveSecret).toBeUndefined();
    });

    it('CONTROL: under a name one package holds, a flow with no secret is refused, as before', () => {
        expect(() => arrive(P1, hooked())).toThrow(/declares no `config\.secret`/);
        expect(keys()).toEqual([]);
    });

    it('the second one leaves: the first is armed under the bare name again, with its own secret', async () => {
        stored = { [P2]: STORED_2 };
        arrive(P1, hooked({ secret: LITERAL }));
        expect(keys()).toEqual(['f']);
        arrive(P2, hooked());
        leave(P2);
        delete stored[P2];
        expect(keys()).toEqual(['f']);
        expect(await secretAt('f')).toBe(LITERAL);
    });
});
