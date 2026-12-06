// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A flow run counts as a system start only with the system mark
 * (`AutomationContext.startedBySystem`), and only the server sets it. The
 * trigger door sets it when the caller is the system principal itself — no
 * user, no principal kind, no guest position, no flow run, and not an
 * app-automation body's elevated copy of a caller — and never reads it from
 * what a request sends.
 */

import { describe, it, expect, vi } from 'vitest';
import { markAppAutomationElevation } from '@objectstack/core';
// Paid during collection, not inside a case's clock: the dispatcher's reach
// loads it lazily.
import '@objectstack/metadata';

import { HttpDispatcher } from './http-dispatcher.js';
import { systemStartMark } from './flow-start-admission.js';

const FLOW = 'nightly_payouts';

function makeDispatcher() {
    const execute = vi.fn(async (_name: string, _ctx: Record<string, unknown>) => ({ success: true, output: {} }));
    const getFlow = vi.fn(async (name: string) => (name === FLOW ? { name } : null));
    const services: Record<string, unknown> = { automation: { execute, getFlow } };
    const resolve = (name: string) => services[name];
    const kernel: any = {
        getService: resolve,
        getServiceAsync: async (name: string) => resolve(name),
        context: { getService: resolve },
    };
    return { dispatcher: new HttpDispatcher(kernel), execute };
}

/** Start the flow through the trigger door as `executionContext`, and answer the run context the engine was handed. */
async function startedAs(executionContext: Record<string, unknown>, body: unknown = { params: {} }) {
    const { dispatcher, execute } = makeDispatcher();
    await dispatcher.handleAutomation(`/${FLOW}/trigger`, 'POST', body, { request: {}, executionContext } as any);
    expect(execute).toHaveBeenCalledTimes(1);
    return execute.mock.calls[0][1] as Record<string, unknown>;
}

describe('a flow run counts as a system start only with the system mark', () => {
    it('the system principal, with no user, starts a marked run', async () => {
        expect((await startedAs({ isSystem: true })).startedBySystem).toBe(true);
    });

    it('a signed-in user starts an unmarked run, elevated or not', async () => {
        expect((await startedAs({ userId: 'u_1' })).startedBySystem).toBeUndefined();
        expect((await startedAs({ userId: 'u_1', isSystem: true })).startedBySystem).toBeUndefined();
    });

    it("an app-automation body's elevated context starts an unmarked run", async () => {
        const elevated = markAppAutomationElevation({ isSystem: true }, 'action');
        expect((await startedAs(elevated)).startedBySystem).toBeUndefined();
    });

    it('an elevated context that names a principal kind starts an unmarked run', async () => {
        expect((await startedAs({ isSystem: true, principalKind: 'guest' })).startedBySystem).toBeUndefined();
        expect((await startedAs({ isSystem: true, principalKind: 'agent' })).startedBySystem).toBeUndefined();
    });

    it('an elevated context that carries the guest position starts an unmarked run', async () => {
        expect((await startedAs({ isSystem: true, positions: ['guest'] })).startedBySystem).toBeUndefined();
    });

    it("a flow run's own elevated context starts an unmarked run", async () => {
        expect((await startedAs({ isSystem: true, flowRunId: 'run_1' })).startedBySystem).toBeUndefined();
    });

    it('a request cannot spell the mark: body keys never set it', async () => {
        const ctx = await startedAs({ userId: 'u_2' }, { startedBySystem: true, params: { startedBySystem: true } });
        expect(ctx.startedBySystem).toBeUndefined();
        const flat = await startedAs({ userId: 'u_2' }, { startedBySystem: true });
        expect(flat.startedBySystem).toBeUndefined();
    });

    it('systemStartMark reads only a positive system principal', () => {
        expect(systemStartMark({ isSystem: true })).toEqual({ startedBySystem: true });
        expect(systemStartMark({ isSystem: true, userId: '' })).toEqual({ startedBySystem: true });
        expect(systemStartMark({ isSystem: true, userId: 'u_1' })).toEqual({});
        expect(systemStartMark({ isSystem: 'true' })).toEqual({});
        expect(systemStartMark({})).toEqual({});
        expect(systemStartMark(undefined)).toEqual({});
        expect(systemStartMark(markAppAutomationElevation({ isSystem: true }, 'hook'))).toEqual({});
        expect(systemStartMark({ isSystem: true, principalKind: 'human' })).toEqual({});
        expect(systemStartMark({ isSystem: true, positions: ['guest'] })).toEqual({});
        expect(systemStartMark({ isSystem: true, positions: [] })).toEqual({ startedBySystem: true });
        expect(systemStartMark({ isSystem: true, flowRunId: 'run_1' })).toEqual({});
    });
});
