// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42024] An action's `visible` / `disabled` condition only hides or greys its
 * button; `run_action` never reads it. The listing says so on the full row of
 * each action that declares one, as `displayOnlyConditions`; the short row a
 * plain call answers has no such member, and its note names it.
 *
 * Read where an agent reads it: the real bridge, through the real
 * `list_actions` tool of `@objectstack/mcp`. The slot rules themselves
 * (which stored shapes count) are pinned on `summarizeAction`.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias): the
// dispatcher chain this file reaches loads it dynamically.
import '@objectstack/metadata';
import { MCPServerRuntime } from '@objectstack/mcp';

import { summarizeAction, type ActionExecutionDeps } from './action-execution.js';
import { HttpDispatcher } from './http-dispatcher.js';

const NO_DEPS = {} as ActionExecutionDeps;
/** A name only the conditions carry, so the listing text shows whether an expression leaked. */
const HIDDEN_FIELD = 'internal_risk_grade';

const action = (name: string, over: Record<string, unknown> = {}) => ({
    name,
    label: name,
    objectName: 'invoice',
    type: 'script',
    target: name,
    locations: ['record_page'],
    ai: { exposed: true, description: 'Marks an open invoice as paid once the payment has been received.' },
    ...over,
});

const OBJECT = {
    name: 'invoice',
    label: 'Invoice',
    fields: { status: { name: 'status', type: 'text' } },
    actions: [
        action('conditional', {
            visible: { dialect: 'cel', source: `record.${HIDDEN_FIELD} == 'low'` },
            disabled: `record.${HIDDEN_FIELD} == 'high'`,
        }),
        action('literal', { visible: true, disabled: false }),
        action('plain'),
    ],
};

async function listActionsOverMcp(args: Record<string, unknown>) {
    const ql: any = {
        executeAction: vi.fn(),
        // A script action is listed only when a handler is registered for it.
        listRegisteredActions: () => OBJECT.actions.map((a) => ({ objectName: OBJECT.name, actionName: a.name })),
        registry: { getObject: () => OBJECT },
        find: vi.fn(async () => []),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    const metadata: any = { listObjects: async () => [OBJECT], getObject: async () => OBJECT };
    const services: Record<string, unknown> = { objectql: ql, data: ql, metadata };
    const dispatcher = new HttpDispatcher({ context: { getService: (n: string) => services[n] ?? null } } as any);
    const bridge = (dispatcher as any).buildMcpBridge({
        request: {}, environmentId: 'platform',
        executionContext: { userId: 'u1', systemPermissions: [] },
    });
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_actions', arguments: args } };
    const res = await new MCPServerRuntime({ name: 'objectstack-test', version: '0.0.0' }).handleHttpRequest(
        new Request('http://localhost/api/v1/mcp', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
            body: JSON.stringify(body),
        }),
        { bridge, parsedBody: body },
    );
    const { result } = await res.json() as any;
    expect(result.isError).toBeFalsy();
    const text: string = result.content[0].text;
    const answer = JSON.parse(text);
    return { text, note: answer.note, row: (name: string) => (answer.actions as any[]).find((r) => r.name === name) };
}

describe('list_actions names the conditions that only hide or grey an action\'s button', () => {
    it('on the full row of an action that declares one, and on no other', async () => {
        const { row, text } = await listActionsOverMcp({ objectName: 'invoice' });
        expect(row('conditional').displayOnlyConditions).toEqual(['visible', 'disabled']);
        expect(row('literal')).toBeDefined();
        expect(row('literal')).not.toHaveProperty('displayOnlyConditions');
        expect(row('plain')).toBeDefined();
        expect(row('plain')).not.toHaveProperty('displayOnlyConditions');
        // The names only: the expression can read a field this caller is not shown.
        expect(text).not.toContain(HIDDEN_FIELD);
    });

    it('and says on the short list that the full row has them', async () => {
        const { row, note } = await listActionsOverMcp({});
        expect(row('conditional')).toBeDefined();
        expect(row('conditional')).not.toHaveProperty('displayOnlyConditions');
        expect(note).toContain('displayOnlyConditions');
    });
});

describe('summarizeAction: which declarations count as a condition', () => {
    const listed = (over: Record<string, unknown>) =>
        summarizeAction(NO_DEPS, action('a', over), OBJECT, 'invoice').displayOnlyConditions;
    const envelope = { dialect: 'cel', source: "record.status == 'open'" };

    it.each([
        ['a string in visible', { visible: envelope.source }, ['visible']],
        ['an envelope in visible', { visible: envelope }, ['visible']],
        ['a string in disabled', { disabled: envelope.source }, ['disabled']],
        ['an envelope in disabled, beside a literal', { visible: true, disabled: envelope }, ['disabled']],
        ['both', { disabled: envelope, visible: envelope.source }, ['visible', 'disabled']],
        ['a literal', { visible: false }, undefined],
        ['a blank string', { visible: ' ', disabled: '' }, undefined],
        ['an envelope with a blank source', { visible: { dialect: 'cel', source: '' } }, undefined],
        ['null', { visible: null }, undefined],
    ])('%s', (_name, over, expected) => {
        expect(listed(over)).toEqual(expected);
    });
});
