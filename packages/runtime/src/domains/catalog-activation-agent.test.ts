// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0164 point 4, ADR-0126 §4] One disable switch for every customer agent,
// an agent sealed in an installed package included: the activation door's
// `agent` arm, `POST /security/_activation/agent/:name`.
//
// The EFFECT is measured through `agentSwitchedOff` (`@objectstack/core`) over
// the very engine the door wrote — the reader the run route's consult point
// reads — not by reading the row back: a row the reader does not honour would
// be a switch that switches nothing.

import { describe, it, expect } from 'vitest';
import { agentSwitchedOff, readDisabledAgentNames } from '@objectstack/core';
import { assertEngineUpdateDispatch } from '@objectstack/objectql';
// Paid at collection, not inside a case's clocked window: the dispatcher's
// package domain loads `@objectstack/metadata` lazily (`check:test-source-alias`).
import '@objectstack/metadata';

import { HttpDispatcher } from '../http-dispatcher.js';
import { PLATFORM_AGENT_NOT_SWITCHABLE } from './catalog-activation-agent.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';

const LEDGER = 'sys_metadata_activation';
/** An agent an installed package ships: sealed where it is installed (ADR-0164 D2). */
const SEALED = 'ticket_triage';
/** An agent the customer authored in a package of their own (ADR-0164 D1). */
const AUTHORED = 'case_summary';
/** An agent the environment authored, its row naming no package (#22621 → A). */
const ENV_AGENT = 'env_helper';

type Row = Record<string, unknown>;

const AGENTS: Row[] = [
    { name: SEALED, _packageId: 'vendor_helpdesk', instructions: 'Triage.' },
    { name: AUTHORED, _packageId: 'acme_custom', instructions: 'Summarise.' },
    { name: ENV_AGENT, instructions: 'Help.' },
    // The platform's agents are DECLARED so a refusal of them cannot be a 404 in disguise.
    { name: 'ask', instructions: 'Answer.' },
    { name: 'build', instructions: 'Build.' },
];

function boot(opts: { posture?: 'single' | 'group' | 'isolated'; agents?: Row[] | null; disabled?: Set<string> } = {}) {
    const tables: Record<string, Row[]> = { [LEDGER]: [] };
    const writes: Row[] = [];
    const matches = (row: Row, where: Row | undefined): boolean =>
        Object.entries(where ?? {}).every(([k, v]) => {
            if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
            if (v && typeof v === 'object') {
                const ops = Object.keys(v as Row);
                if (ops.length !== 1 || ops[0] !== '$in') throw new Error(`fake driver: unsupported operator ${ops.join(',')}`);
                return ((v as Row).$in as unknown[]).includes(row[k]);
            }
            if (v === null) return (row[k] ?? null) === null;
            return row[k] === v;
        });
    let nextId = 1;
    const agents = opts.agents === undefined ? AGENTS : opts.agents;
    const engine: any = {
        registry: {
            getObject: (name: string) => (name === LEDGER ? { name: LEDGER } : undefined),
            // As `SchemaRegistry#listItems`: a disabled package's items are
            // withheld unless the read asks for every holder.
            ...(agents ? {
                listItems: (type: string, _packageId?: string, options?: { includeDisabledPackages?: boolean }) =>
                    (type !== 'agent' ? [] : options?.includeDisabledPackages === true
                        ? agents
                        : agents.filter((a) => !opts.disabled?.has(a._packageId as string))),
            } : {}),
        },
        async find(object: string, options: any) {
            const rows = (tables[object] ?? []).filter((r) => matches(r, options?.where));
            return typeof options?.limit === 'number' ? rows.slice(0, options.limit) : rows;
        },
        async insert(object: string, data: Row) {
            writes.push(data);
            const row = { id: `act_${nextId++}`, ...data };
            (tables[object] ??= []).push(row);
            return row;
        },
        async update(object: string, data: Row, options?: any) {
            const dispatch = assertEngineUpdateDispatch(data, options);
            if (dispatch.kind !== 'by-id') throw new Error('fake engine: only by-id updates are modelled');
            writes.push(data);
            const row = (tables[object] ?? []).find((r) => r.id === dispatch.id);
            if (row) Object.assign(row, data);
            return row;
        },
    };
    const services: Record<string, unknown> = { objectql: engine, data: engine };
    if (opts.posture) services.tenancy = { posture: opts.posture };
    const resolve = (name: string): unknown => services[name] ?? null;
    const kernel = {
        getService: resolve,
        getServiceAsync: async (name: string) => resolve(name),
        context: { getService: resolve },
    };
    return { dispatcher: new HttpDispatcher(kernel as never), engine, tables, writes };
}

type Harness = ReturnType<typeof boot>;

const ADMIN = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: {
        userId: 'u_admin',
        positions: ['org_owner', 'org_admin'],
        permissions: ['organization_admin'],
        systemPermissions: ['manage_metadata'],
        posture: 'TENANT_ADMIN',
        organizationId: 'org_acme',
    },
} as unknown as HttpProtocolContext);

const MEMBER = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: { userId: 'u_member', positions: ['org_member'], systemPermissions: [] },
} as unknown as HttpProtocolContext);

const statusOf = (r: any): unknown => r?.response?.status;
const codeOf = (r: any): unknown => r?.response?.body?.error?.code ?? r?.response?.body?.error?.details?.code;
const messageOf = (r: any): string => String(r?.response?.body?.error?.message ?? '');

const flip = (h: Harness, ctx: HttpProtocolContext, name: string, enabled: boolean, query: Record<string, unknown> = {}) =>
    h.dispatcher.handleSecurity(`/_activation/agent/${name}`, 'POST', { enabled }, query, ctx);

describe('the activation door — a customer agent', () => {
    it('switches a SEALED packaged agent off, and the reader the run route reads says off', async () => {
        const h = boot();

        const res = await flip(h, ADMIN(), SEALED, false);

        expect(statusOf(res)).toBe(200);
        expect(res.response?.body?.data).toEqual({ type: 'agent', name: SEALED, enabled: false });
        expect(h.tables[LEDGER]).toEqual([
            expect.objectContaining({ metadata_type: 'agent', name: SEALED, package_id: 'vendor_helpdesk', active: false }),
        ]);
        expect(await agentSwitchedOff(h.engine, SEALED)).toBe(true);
        // One agent's switch is its own: the neighbours still run.
        expect(await agentSwitchedOff(h.engine, AUTHORED)).toBe(false);
    });

    it('switching it back on restores it, and keeps the row as the recorded choice', async () => {
        const h = boot();
        await flip(h, ADMIN(), SEALED, false);

        const res = await flip(h, ADMIN(), SEALED, true);

        expect(statusOf(res)).toBe(200);
        expect(await agentSwitchedOff(h.engine, SEALED)).toBe(false);
        expect(h.tables[LEDGER]).toEqual([
            expect.objectContaining({ metadata_type: 'agent', name: SEALED, active: true }),
        ]);
    });

    it('switches an agent the customer authored the same way — its package, or none, on the row', async () => {
        const h = boot();

        expect(statusOf(await flip(h, ADMIN(), AUTHORED, false))).toBe(200);
        expect(statusOf(await flip(h, ADMIN(), ENV_AGENT, false))).toBe(200);

        expect(h.tables[LEDGER]).toEqual([
            expect.objectContaining({ name: AUTHORED, package_id: 'acme_custom', active: false }),
            expect.objectContaining({ name: ENV_AGENT, active: false }),
        ]);
        expect(h.tables[LEDGER][1].package_id ?? null).toBeNull();
        expect(await readDisabledAgentNames(h.engine)).toEqual(new Set([AUTHORED, ENV_AGENT]));
    });

    it('REFUSES a caller without `manage_metadata` 403, and writes nothing', async () => {
        const h = boot();

        const res = await flip(h, MEMBER(), SEALED, false);

        expect(statusOf(res)).toBe(403);
        expect(codeOf(res)).toBe('PERMISSION_DENIED');
        expect(h.writes).toEqual([]);
        expect(await agentSwitchedOff(h.engine, SEALED)).toBe(false);
    });

    for (const posture of ['group', 'isolated'] as const) {
        it(`\`${posture}\`: the switch is the platform operator's (ADR-0126 §5) — a tenant admin is refused 403`, async () => {
            const h = boot({ posture });

            const res = await flip(h, ADMIN(), SEALED, false);

            expect(statusOf(res)).toBe(403);
            expect(codeOf(res)).toBe('PERMISSION_DENIED');
            expect(messageOf(res)).toContain(posture);
            expect(h.writes).toEqual([]);
        });
    }

    for (const name of ['ask', 'build', 'data_chat', 'metadata_assistant']) {
        it(`REFUSES the platform's own agent \`${name}\` 400 with ${PLATFORM_AGENT_NOT_SWITCHABLE}, in either direction`, async () => {
            const h = boot();

            for (const enabled of [false, true]) {
                const res = await flip(h, ADMIN(), name, enabled);
                expect(statusOf(res)).toBe(400);
                expect(codeOf(res)).toBe(PLATFORM_AGENT_NOT_SWITCHABLE);
                expect(messageOf(res)).toContain('platform');
            }
            expect(h.writes).toEqual([]);
        });
    }

    it('an undeclared name is 404; an engine whose registry cannot list is 503 — never a write', async () => {
        const h = boot();
        const missing = await flip(h, ADMIN(), 'nowhere', false);
        expect(statusOf(missing)).toBe(404);
        expect(codeOf(missing)).toBe('RESOURCE_NOT_FOUND');
        const bare = boot({ agents: null });
        const unavailable = await flip(bare, ADMIN(), SEALED, false);
        expect(statusOf(unavailable)).toBe(503);
        expect(codeOf(unavailable)).toBe('SERVICE_UNAVAILABLE');
        expect([...h.writes, ...bare.writes]).toEqual([]);
    });

    it('two packages holding the name: 409 naming both, nothing picked', async () => {
        const h = boot({
            agents: [
                { name: SEALED, _packageId: 'vendor_helpdesk' },
                { name: SEALED, _packageId: 'other_vendor' },
            ],
        });

        const res = await flip(h, ADMIN(), SEALED, false);

        expect(statusOf(res)).toBe(409);
        expect(codeOf(res)).toBe('RESOURCE_CONFLICT');
        expect(messageOf(res)).toContain('vendor_helpdesk');
        expect(messageOf(res)).toContain('other_vendor');
        expect(h.writes).toEqual([]);
    });
});

// [ADR-0150 D3/D4/D5] A name two packages hold: `agent/:name?package=PKG`
// addresses one holder, whose row is its own `(package, name)` row, and core's
// `agentSwitchedOff(engine, name, packageId)` reads each holder's own.
describe('the activation door — one agent name, two packages', () => {
    const A = 'vendor_helpdesk';
    const B = 'other_vendor';
    const twoHolders = (): Row[] => [
        { name: SEALED, _packageId: A },
        { name: SEALED, _packageId: B },
    ];

    it('`?package=` switches each holder independently, each on its own row', async () => {
        const h = boot({ agents: twoHolders() });

        const offA = await flip(h, ADMIN(), SEALED, false, { package: A });
        expect(statusOf(offA)).toBe(200);
        expect(offA.response?.body?.data).toEqual({ type: 'agent', name: SEALED, packageId: A, enabled: false });
        expect(await agentSwitchedOff(h.engine, SEALED, A)).toBe(true);
        expect(await agentSwitchedOff(h.engine, SEALED, B)).toBe(false);

        expect(statusOf(await flip(h, ADMIN(), SEALED, false, { package: B }))).toBe(200);
        expect(statusOf(await flip(h, ADMIN(), SEALED, true, { package: A }))).toBe(200);

        expect(await agentSwitchedOff(h.engine, SEALED, A)).toBe(false);
        expect(await agentSwitchedOff(h.engine, SEALED, B)).toBe(true);
        expect(h.tables[LEDGER]).toEqual([
            expect.objectContaining({ metadata_type: 'agent', name: SEALED, package_id: A, active: true }),
            expect.objectContaining({ metadata_type: 'agent', name: SEALED, package_id: B, active: false }),
        ]);
    });

    it('the bare name still names neither (409, nothing written), and the refusal names the address that now answers', async () => {
        const h = boot({ agents: twoHolders() });

        const res = await flip(h, ADMIN(), SEALED, false);

        expect(statusOf(res)).toBe(409);
        expect(codeOf(res)).toBe('RESOURCE_CONFLICT');
        expect(messageOf(res)).toContain('address it by its package');
        expect(h.writes).toEqual([]);
    });

    it('a `?package=` that does not hold the name is refused 409 naming the holders; nothing is written', async () => {
        const h = boot({ agents: twoHolders() });

        const res = await flip(h, ADMIN(), SEALED, false, { package: 'nobody' });

        expect(statusOf(res)).toBe(409);
        expect(codeOf(res)).toBe('RESOURCE_CONFLICT');
        expect(messageOf(res)).toContain(A);
        expect(messageOf(res)).toContain(B);
        expect(h.writes).toEqual([]);
    });

    it('the query set stays closed: another parameter, an empty or a repeated `package` is 400, nothing written', async () => {
        const h = boot({ agents: twoHolders() });

        for (const query of [{ pkg: A }, { package: '' }, { package: [A, B] }]) {
            const res = await flip(h, ADMIN(), SEALED, false, query);
            expect(statusOf(res)).toBe(400);
            expect(codeOf(res)).toBe('VALIDATION_ERROR');
        }
        expect(h.writes).toEqual([]);
    });

    it('the stuck sequence no longer leaves both off: disable B, switch off while A serves, enable B', async () => {
        // B's package is disabled: the registry serves A's agent alone.
        const agents: Row[] = [{ name: SEALED, _packageId: A }];
        const h = boot({ agents });

        expect(statusOf(await flip(h, ADMIN(), SEALED, false))).toBe(200);
        // B's package is enabled again: two holders of the name.
        agents.push({ name: SEALED, _packageId: B });

        expect(await agentSwitchedOff(h.engine, SEALED, A)).toBe(true);
        expect(await agentSwitchedOff(h.engine, SEALED, B)).toBe(false);
        // And A switches back on by its package, where the bare name answers 409.
        expect(statusOf(await flip(h, ADMIN(), SEALED, true, { package: A }))).toBe(200);
        expect(await agentSwitchedOff(h.engine, SEALED, A)).toBe(false);
        expect(await agentSwitchedOff(h.engine, SEALED, B)).toBe(false);
    });

    it("the name's one holder takes the row naming no package over (D8) instead of adding a second", async () => {
        const h = boot({ agents: [{ name: SEALED, _packageId: A }] });
        h.tables[LEDGER].push({ id: 'legacy_1', metadata_type: 'agent', name: SEALED, package_id: null, active: false });

        expect(statusOf(await flip(h, ADMIN(), SEALED, true))).toBe(200);

        expect(h.tables[LEDGER]).toEqual([
            expect.objectContaining({ id: 'legacy_1', name: SEALED, package_id: A, active: true }),
        ]);
        expect(await agentSwitchedOff(h.engine, SEALED, A)).toBe(false);
    });

    it("a DISABLED co-holder still counts (D8): the enabled holder's write leaves the row naming no package, so B stays off on re-enable", async () => {
        const disabled = new Set<string>();
        const h = boot({ agents: twoHolders(), disabled });
        // A switch-off stored before the ledger was addressed by package: it names no package.
        h.tables[LEDGER].push({ id: 'legacy_1', metadata_type: 'agent', name: SEALED, package_id: null, active: false });

        disabled.add(B);
        // The registry serves A's agent alone, so the bare name addresses it.
        expect(statusOf(await flip(h, ADMIN(), SEALED, true))).toBe(200);

        // The row naming no package is not A's to take over: A wrote a row of its own.
        expect(h.tables[LEDGER]).toEqual([
            expect.objectContaining({ id: 'legacy_1', package_id: null, active: false }),
            expect.objectContaining({ metadata_type: 'agent', name: SEALED, package_id: A, active: true }),
        ]);
        disabled.delete(B);
        expect(await agentSwitchedOff(h.engine, SEALED, A)).toBe(false);
        // B is enabled again and still off, as the switch-off it never lost says.
        expect(await agentSwitchedOff(h.engine, SEALED, B)).toBe(true);
    });

    it('under two holders the row naming no package is neither\'s: a holder\'s write adds its own row beside it', async () => {
        const h = boot({ agents: twoHolders() });
        h.tables[LEDGER].push({ id: 'legacy_1', metadata_type: 'agent', name: SEALED, package_id: null, active: false });

        expect(statusOf(await flip(h, ADMIN(), SEALED, true, { package: A }))).toBe(200);

        expect(h.tables[LEDGER]).toHaveLength(2);
        expect(h.tables[LEDGER][0]).toEqual(expect.objectContaining({ id: 'legacy_1', package_id: null, active: false }));
        expect(await agentSwitchedOff(h.engine, SEALED, A)).toBe(false);
        // B has no row of its own, so the switch-off naming no package still keeps it off.
        expect(await agentSwitchedOff(h.engine, SEALED, B)).toBe(true);
    });
});
