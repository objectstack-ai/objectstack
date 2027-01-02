// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48213] The gate-local advisory for a body that holds records (`lockRows`)
 * where the database cannot. The write lands. The gate is pure, so the host
 * fact arrives as an argument; the door over a real engine on Turso's remote
 * transport is in `short-transactions-remote-turso.dogfood.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import { evaluateRuntimeAuthoringGate } from './runtime-authoring-gate.js';

type GateArgs = Parameters<typeof evaluateRuntimeAuthoringGate>[0];

const RULE = 'held-read-unsupported';
const js = (source: string) => ({ language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction'] });
const HOLD = "await ctx.api.object('sale_order').findOne({ where: { id: '1' }, lockRows: true });";
const action = { name: 'add_line', label: 'Add line', objectName: 'sale_order', type: 'script', locations: ['list_toolbar'], body: js(HOLD) };
const hook = { name: 'line_guard', object: 'sale_order', events: ['beforeInsert'], body: js(HOLD) };
const order = { name: 'sale_order', label: 'Order', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };

const judge = (type: string, body: Record<string, unknown>, support: 'locks' | 'short' | 'none' | undefined, over: Partial<GateArgs> = {}) =>
    evaluateRuntimeAuthoringGate({
        type, name: body.name as string, state: 'active', body, objects: [order],
        ...(support !== undefined ? { heldReadSupport: () => support } : {}),
        ...over,
    });
const held = (verdict: ReturnType<typeof judge>) => verdict.advisories.filter((a) => a.rule === RULE);

describe('[#48213] held-read advisory (pure gate)', () => {
    it.each([
        ['action', action, 'actions[0].body.source'],
        ['hook', hook, 'hooks[0].body.source'],
        ['object', { ...order, actions: [action] }, 'objects[0].actions[0].body.source'],
    ])('%s: one warning at the body, and the write stands', (type, body, path) => {
        for (const support of ['none', 'short'] as const) {
            const verdict = judge(type, body, support);
            expect(verdict.error).toBeNull();
            expect(held(verdict)).toEqual([expect.objectContaining({ severity: 'warning', path })]);
        }
    });

    it('nothing where the database locks records, where the host does not say, or on a draft', () => {
        expect(held(judge('action', action, 'locks'))).toEqual([]);
        expect(held(judge('action', action, undefined))).toEqual([]);
        expect(held(judge('action', action, 'none', { state: 'draft' }))).toEqual([]);
    });
});
