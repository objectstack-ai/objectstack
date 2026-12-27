// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a case's clocked window: the source reaches it by dynamic import.
import '@objectstack/spec/api';
import { ObjectStackClient } from './index';

const RETRY = { retryable: true, retryStrategy: 'retry_after', retryAfterSeconds: 15 };

async function caught(body: unknown): Promise<any> {
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: 503, headers: { 'content-type': 'application/json' } }));
    const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: fetch as any });
    return client.data.delete('task', 'r1').then(() => undefined, (e: unknown) => e);
}

describe('the retry fields on a thrown client error', () => {
    it.each([
        ['the flat /data envelope', { error: 'x', code: 'SERVICE_UNAVAILABLE', ...RETRY }],
        ['the nested envelope', { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'x', ...RETRY } }],
    ])('reads them from %s', async (_label, body) => {
        const error = await caught(body);
        expect(error).toMatchObject({ httpStatus: 503, retryable: true, retryAfterSeconds: 15 });
    });

    it('leaves both unset when the server sent neither', async () => {
        const error = await caught({ error: 'x', code: 'SERVICE_UNAVAILABLE' });
        expect(error.httpStatus).toBe(503);
        expect(error.retryable).toBeUndefined();
        expect(error).not.toHaveProperty('retryAfterSeconds');
    });
});
