// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { extractRequestId, resolveRequestId } from '../request-id.js';

const MINTED = /^req_[0-9a-f]{32}$/;

describe('request id rule', () => {
    it('accepts an id up to 128 characters, the width of the columns that store it, and never cuts one', () => {
        expect(extractRequestId({ 'x-request-id': 'a'.repeat(128) })).toBe('a'.repeat(128));
        expect(extractRequestId({ 'x-request-id': 'a'.repeat(129) })).toBeUndefined();
    });

    it('holds a host generator to the same rule: an unfit value or a throw gives way to the default', () => {
        expect(resolveRequestId({}, () => 'host-1')).toBe('host-1');
        expect(resolveRequestId({}, () => 'h'.repeat(129))).toMatch(MINTED);
        expect(resolveRequestId({}, () => 'two words')).toMatch(MINTED);
        expect(resolveRequestId({}, () => { throw new Error('generator down'); })).toMatch(MINTED);
    });
});
