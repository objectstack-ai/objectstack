// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { readJsonRequestBodyWithin } from './request-json-body.js';

/** As Hono's request does, `json()` and `text()` read one cached body. A raw-app context whose transport offers `read` (or, without it, no bounded reader). */
function contextOf(text: string, read?: (maxBytes: number) => Promise<Uint8Array> | undefined, contentType = 'application/json') {
    const raw = new Request('http://localhost/x', { method: 'POST', body: text, headers: { 'content-type': contentType } });
    return {
        get: (key: string) => (key === 'readBodyWithin' ? read : undefined),
        req: { raw, header: (name: string) => raw.headers.get(name) ?? undefined, json: async () => JSON.parse(text), text: async () => text },
    };
}
const bytes = (text: string) => async () => new TextEncoder().encode(text);

describe('readJsonRequestBodyWithin (#47976)', () => {
    it.each([
        ['a JSON body', '{"a":1}', 'application/json', { ok: true, body: { a: 1 } }],
        ['no body', '', 'application/json', { ok: true, body: {} }],
        ['a body that declares no JSON and is none', 'plain', 'text/plain', { ok: true, body: {} }],
    ])('reads %s as the unbounded reader does', async (_label, text, type, expected) => {
        expect(await readJsonRequestBodyWithin(contextOf(text, bytes(text), type), 100)).toEqual(expected);
        expect(await readJsonRequestBodyWithin(contextOf(text, undefined, type), 100)).toEqual(expected);
    });

    it('refuses a JSON body that does not parse in the same words', async () => {
        const bounded = await readJsonRequestBodyWithin(contextOf('{"a":', bytes('{"a":')), 100);
        expect(bounded).toMatchObject({ ok: false });
        expect(bounded).toEqual(await readJsonRequestBodyWithin(contextOf('{"a":'), 100));
    });

    it('a read that fails for another reason than size is not called too large', async () => {
        const read = await readJsonRequestBodyWithin(contextOf('{}', () => Promise.reject(new Error('socket closed'))), 100);
        expect(read.ok).toBe(false);
        expect(read).not.toHaveProperty('tooLarge');
    });
});
