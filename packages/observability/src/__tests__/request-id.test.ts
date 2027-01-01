// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { extractRequestId, resolveRequestId } from '../request-id.js';

const MINTED = /^req_[0-9a-f]{32}$/;

describe('request id rule', () => {
    it('accepts an id up to 200 characters, and never cuts a longer one', () => {
        expect(extractRequestId({ 'x-request-id': 'a'.repeat(200) })).toBe('a'.repeat(200));
        expect(extractRequestId({ 'x-request-id': 'a'.repeat(201) })).toBeUndefined();
    });

    it('takes what a host generator returns as it is, and the default when it throws', () => {
        for (const id of ['host-1', 'h'.repeat(300), 'two words']) expect(resolveRequestId({}, () => id)).toBe(id);
        expect(resolveRequestId({}, () => { throw new Error('generator down'); })).toMatch(MINTED);
    });
});
