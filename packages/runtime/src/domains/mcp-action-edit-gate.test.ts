// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42678] What `list_actions` may conclude from the security service's answer
 * about an update, and what it asks. The mark against the real security layer,
 * beside the run it speaks for, is pinned on a booted kernel in
 * `../declarative-update-refusal-order.pin.test.ts`; here the answers a booted
 * reader and editor never meet are handed in.
 */

import { describe, expect, it, vi } from 'vitest';
// Paid at collection: the source under test loads it on first use (`check:test-source-alias`).
import '@objectstack/metadata';
import { GLOBAL_ACTION_OBJECT_KEY } from '../action-execution.js';
import { createActionEditGate } from './mcp-action-edit-gate.js';

const UPDATE = { name: 'hold_order', operation: 'update', patch: { status: 'on_hold' } };
const EC = { userId: 'u_reader', positions: [], permissions: [] };

const layer = (name: string, verdict: string) => ({ layer: name, verdict, detail: '', contributors: [] });
const denied = (...layers: ReturnType<typeof layer>[]) => async () => ({ allowed: false, layers });

function gateOver(security: unknown, ec: any = EC) {
    const deps: any = {
        resolveService: async (_context: unknown, name: string) => (name === 'security' ? security : undefined),
        getObjectQL: async () => null,
    };
    return createActionEditGate(deps, { request: {} } as any, ec);
}

describe('[#42678] an update the caller cannot make on any record is marked', () => {
    it.each(['object_crud', 'required_permissions'])('a refusal of the object at %s', async (at) => {
        const answer = await gateOver({ explain: denied(layer(at, 'denies')) })(UPDATE, 'purchase_order');
        expect(answer?.code).toBe('PERMISSION_DENIED');
        expect(answer?.message).toEqual(expect.any(String));
    });

    it('in the caller\'s language', async () => {
        const say = async (locale: string) =>
            (await gateOver({ explain: denied(layer('object_crud', 'denies')) }, { ...EC, locale })(UPDATE, 'purchase_order'))?.message;
        expect(await say('zh-CN')).not.toBe(await say('en'));
    });

    it('asks as the caller, for update, naming no record, and once per object however many actions it carries', async () => {
        const explain = vi.fn(denied(layer('object_crud', 'denies')));
        const gate = gateOver({ explain });
        const answers = [
            await gate(UPDATE, 'purchase_order'),
            await gate({ ...UPDATE, name: 'release_order' }, 'purchase_order'),
            await gate(UPDATE, 'invoice'),
        ];
        for (const answer of answers) expect(answer?.code).toBe('PERMISSION_DENIED');
        expect(explain.mock.calls).toEqual([
            [{ object: 'purchase_order', operation: 'update' }, EC],
            [{ object: 'invoice', operation: 'update' }, EC],
        ]);
    });
});

describe('[#42678] nothing is marked that was not established', () => {
    const cases: Array<[string, unknown]> = [
        ['an update the caller may make', { explain: async () => ({ allowed: true, layers: [layer('object_crud', 'grants')] }) }],
        ['row-level security alone, even where it hides every row', { explain: denied(layer('object_crud', 'grants'), layer('rls', 'denies')) }],
        ['an agent whose delegating user could not be resolved', { explain: denied(layer('principal', 'denies'), layer('object_crud', 'denies')) }],
        ['a denial that names no layer', { explain: async () => ({ allowed: false }) }],
        ['a security service that could not answer', { explain: async () => { throw new Error('store down'); } }],
        ['a security service without explain', {}],
        ['no security service', undefined],
    ];
    it.each(cases)('%s', async (_what, security) => {
        expect(await gateOver(security)(UPDATE, 'purchase_order')).toBeUndefined();
    });

    it('an action that is no declarative update, or is bound to no object, is not asked about', async () => {
        const explain = vi.fn(denied(layer('object_crud', 'denies')));
        const gate = gateOver({ explain });
        expect(await gate({ name: 'complete', type: 'script', target: 'complete' }, 'purchase_order')).toBeUndefined();
        expect(await gate(UPDATE, GLOBAL_ACTION_OBJECT_KEY)).toBeUndefined();
        expect(explain).not.toHaveBeenCalled();
    });
});
