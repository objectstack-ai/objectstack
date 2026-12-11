import { describe, it, expect } from 'vitest';
import { readActivationBody } from './activation-gate.js';

// [#40504] The shared toggle-body reader names the expected type for every non-boolean.
describe('readActivationBody — non-boolean `enabled`', () => {
    const deps = { error: (message: string, status: number, details: unknown) => ({ message, status, details }) } as any;
    it.each([
        [0, 'a number'],
        ['no', 'a string'],
        [null, 'null'],
        [{}, 'an object'],
    ])('%j is refused 400 invalid_type naming boolean and the received type', (value, received) => {
        const out = readActivationBody(deps, { enabled: value }) as any;
        const res = out.refusal.response;
        expect(res.status).toBe(400);
        expect(res.details).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'enabled', code: 'invalid_type' }] });
        expect(res.message).toBe(`\`enabled\` must be a boolean (JSON true or false), not ${received}`);
    });
});
