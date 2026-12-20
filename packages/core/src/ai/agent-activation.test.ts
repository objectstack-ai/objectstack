// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
    agentLedgerRowsSwitchOff,
    agentSwitchedOff,
    isPlatformAgentName,
    readDisabledAgentNames,
} from './agent-activation.js';

const LEDGER = 'sys_metadata_activation';

function engineWith(rows: Array<Record<string, unknown>>, opts: { ledger?: boolean; agents?: Array<Record<string, unknown>> } = {}) {
    return {
        registry: {
            getObject: (name: string) => (name === LEDGER && opts.ledger !== false ? { name } : undefined),
            ...(opts.agents ? { listItems: (type: string) => (type === 'agent' ? opts.agents : []) } : {}),
        },
        async find(object: string, options: any) {
            const matched = object !== 'sys_metadata_activation'
                ? []
                : rows.filter((r) => Object.entries(options?.where ?? {}).every(([k, v]) => {
                    if (k.startsWith('$') || (v !== null && typeof v === 'object')) {
                        throw new Error(`fake driver: unsupported where ${k}`);
                    }
                    return r[k] === v;
                }));
            return typeof options?.limit === 'number' ? matched.slice(0, options.limit) : matched;
        },
    };
}

describe('the agent disable switch, read off the activation ledger', () => {
    it('no row means ON', async () => {
        expect(await agentSwitchedOff(engineWith([]), 'ticket_triage')).toBe(false);
    });

    it('an `active: false` row, or a driver `0`, switches the agent off; `true` is on', async () => {
        const engine = engineWith([
            { metadata_type: 'agent', name: 'ticket_triage', package_id: 'vendor_helpdesk', active: false },
            { metadata_type: 'agent', name: 'case_summary', active: 0 },
            { metadata_type: 'agent', name: 'reopened', active: true },
        ]);
        expect(await readDisabledAgentNames(engine)).toEqual(new Set(['ticket_triage', 'case_summary']));
        expect(await agentSwitchedOff(engine, 'reopened')).toBe(false);
    });

    it("reads only the agent rows: another type's row of the same name switches nothing", async () => {
        const engine = engineWith([{ metadata_type: 'flow', name: 'ticket_triage', active: false }]);
        expect(await agentSwitchedOff(engine, 'ticket_triage')).toBe(false);
    });

    it("never reports the platform's own agents off, even from a row written around the door", async () => {
        const engine = engineWith([
            { metadata_type: 'agent', name: 'ask', active: false },
            { metadata_type: 'agent', name: 'data_chat', active: false },
        ]);
        expect(await readDisabledAgentNames(engine)).toEqual(new Set());
        expect(await agentSwitchedOff(engine, 'ask')).toBe(false);
        expect(isPlatformAgentName('build')).toBe(true);
        expect(isPlatformAgentName('ticket_triage')).toBe(false);
    });

    it('one consult pushes the name down: the read is keyed by type AND name', async () => {
        const wheres: unknown[] = [];
        const base = engineWith([{ metadata_type: 'agent', name: 'ticket_triage', active: false }]);
        const spy = { ...base, find: (object: string, options: any) => { wheres.push(options?.where); return base.find(object, options); } };
        expect(await agentSwitchedOff(spy, 'ticket_triage')).toBe(true);
        expect(wheres).toEqual([{ metadata_type: 'agent', name: 'ticket_triage' }]);
    });

    it('a composition with no ledger, or no engine, switches nothing off', async () => {
        expect(await readDisabledAgentNames(engineWith([], { ledger: false }))).toEqual(new Set());
        expect(await readDisabledAgentNames(undefined)).toEqual(new Set());
    });

    it('a ledger read that fails throws: an outage is not "nothing switched off"', async () => {
        const down = { ...engineWith([]), find: () => Promise.reject(new Error('driver down')) };
        await expect(agentSwitchedOff(down, 'ticket_triage')).rejects.toThrow('driver down');
    });
});

// [ADR-0150 D4/D8] A name two packages hold: each holder's switch is its own row.
describe('the agent disable switch, asked by package', () => {
    const NAME = 'ticket_triage';
    const row = (packageId: string | null, active: boolean | number) => ({
        metadata_type: 'agent', name: NAME, ...(packageId === null ? { package_id: null } : { package_id: packageId }), active,
    });

    it('two packages holding one name switch independently: one off, the other on', async () => {
        const engine = engineWith([row('vendor_a', false), row('vendor_b', true)]);
        expect(await agentSwitchedOff(engine, NAME, 'vendor_a')).toBe(true);
        expect(await agentSwitchedOff(engine, NAME, 'vendor_b')).toBe(false);
        expect(await readDisabledAgentNames(engine, 'vendor_a')).toEqual(new Set([NAME]));
        expect(await readDisabledAgentNames(engine, 'vendor_b')).toEqual(new Set());
    });

    it("another package's row never switches a holder: no row of its own reads ON", async () => {
        const engine = engineWith([row('vendor_a', 0)]);
        expect(await agentSwitchedOff(engine, NAME, 'vendor_b')).toBe(false);
        expect(await agentSwitchedOff(engine, NAME, 'vendor_a')).toBe(true);
    });

    it('asked by name alone, the answer is unchanged: off when any row of the name is off', async () => {
        const engine = engineWith([row('vendor_a', false), row('vendor_b', true)]);
        expect(await agentSwitchedOff(engine, NAME)).toBe(true);
        expect(await readDisabledAgentNames(engine)).toEqual(new Set([NAME]));
    });

    it('a row naming no package keeps a package holder with no row of its own off (D8), and its own row decides', async () => {
        const engine = engineWith([row(null, false), row('vendor_b', true)], { agents: [{ name: NAME, _packageId: 'vendor_a' }] });
        expect(await agentSwitchedOff(engine, NAME, 'vendor_a')).toBe(true);
        expect(await agentSwitchedOff(engine, NAME, 'vendor_b')).toBe(false);
    });

    it("a row naming no package is the environment's own switch when the environment holds the name", async () => {
        const engine = engineWith([row(null, false)], {
            agents: [{ name: NAME }, { name: NAME, _packageId: 'vendor_a' }],
        });
        expect(await agentSwitchedOff(engine, NAME, null)).toBe(true);
        expect(await agentSwitchedOff(engine, NAME, 'vendor_a')).toBe(false);
        expect(await readDisabledAgentNames(engine, 'vendor_a')).toEqual(new Set());
        expect(await readDisabledAgentNames(engine, null)).toEqual(new Set([NAME]));
    });

    it("the environment's agent reads only its own row, never a package's", () => {
        expect(agentLedgerRowsSwitchOff([{ name: NAME, packageId: 'vendor_a', active: false }], null)).toBe(false);
        expect(agentLedgerRowsSwitchOff([{ name: NAME, active: false }], null)).toBe(true);
    });

    it("never reports the platform's own agents off by package either", async () => {
        const engine = engineWith([{ metadata_type: 'agent', name: 'ask', package_id: 'vendor_a', active: false }]);
        expect(await agentSwitchedOff(engine, 'ask', 'vendor_a')).toBe(false);
        expect(await readDisabledAgentNames(engine, 'vendor_a')).toEqual(new Set());
    });
});
