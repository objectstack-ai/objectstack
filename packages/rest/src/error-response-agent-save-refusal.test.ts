// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A host's refusal to save or publish an agent for its plan reaches the REST
 * doors' body with its named reason as `details.reason`
 * (`AiAgentSaveRefusalReasonSchema`, `agentSaveRefusalReason` in
 * `@objectstack/types`), so the console words it in the user's language.
 * The dispatcher door reads the same recogniser through
 * `resolveThrownHttpError`, pinned in `@objectstack/types`.
 */

import { describe, it, expect } from 'vitest';
import { handleRouteError, sendThrownError } from './error-response.js';

type Wire = { status: number; body: Record<string, unknown> };

function through(send: (res: any, error: any, object?: string) => void) {
    return (error: unknown): Wire => {
        let status = 0;
        let body: Record<string, unknown> = {};
        const res = {
            status(s: number) { status = s; return this; },
            json(b: Record<string, unknown>) { body = b; return this; },
            setHeader() { return this; },
            header() { return this; },
            vary() { return this; },
        };
        send(res, error);
        return { status, body };
    };
}

const refusal = (extra: Record<string, unknown> = {}) => Object.assign(
    new Error('Customer agents are not available on the Free plan.'),
    { code: 'PERMISSION_DENIED', status: 403, reason: 'free_plan', ...extra },
);

describe('REST doors carry an agent plan refusal reason', () => {
    for (const [name, door] of [['sendThrownError', through(sendThrownError)], ['handleRouteError', through(handleRouteError)]] as const) {
        it(`${name}: 403 PERMISSION_DENIED with details.reason and the host's message`, () => {
            const wire = door(refusal());
            expect(wire.status).toBe(403);
            expect(wire.body.code).toBe('PERMISSION_DENIED');
            expect(wire.body.details).toEqual({ reason: 'free_plan' });
            expect(wire.body.error).toBe('Customer agents are not available on the Free plan.');
        });

        it(`${name} CONTROL: a reason outside the list, or none, carries no details`, () => {
            expect(door(refusal({ reason: 'quota' })).body.details).toBeUndefined();
            expect(door(refusal({ reason: undefined })).body.details).toBeUndefined();
        });
    }
});
