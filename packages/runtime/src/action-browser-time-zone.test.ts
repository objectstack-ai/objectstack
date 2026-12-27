// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#41301] The api door's request assembly fills `${ctx.browserTimeZone}` from
// the caller's browser zone (the `/actions` body's `browserTimeZone`) and
// leaves it in place — so the door refuses it by name — when none was sent.
// The REST door end to end is pinned in `domains/api-action-forward.test.ts`.

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { describe, it, expect } from 'vitest';
import { buildApiActionRequest } from './action-execution.js';

const CREATE = {
    name: 'create_workspace', type: 'api', method: 'POST',
    target: '/api/v1/auth/organization/create?timezone=${ctx.browserTimeZone}',
};
const ec = { userId: 'u_1', tenantId: 'org_1' };

describe('buildApiActionRequest — `${ctx.browserTimeZone}` (#41301)', () => {
    it('fills the hole, percent-encoded, at a non-UTC zone', () => {
        const built = buildApiActionRequest(CREATE, { params: { name: 'Acme' }, ec, browserTimeZone: 'America/Argentina/Buenos_Aires' });
        expect('path' in built && built.path).toBe('/api/v1/auth/organization/create?timezone=America%2FArgentina%2FBuenos_Aires');
    });

    it('refuses 400 naming the hole when the caller sent no zone', () => {
        const built = buildApiActionRequest(CREATE, { params: {}, ec });
        expect(built).toMatchObject({ status: 400 });
        const message = 'message' in built ? String(built.message) : '';
        expect(message).toContain('${ctx.browserTimeZone}');
        // [#41475] A person who pressed the button in the Console is told what
        // to do there, never to go to the Console.
        expect(message).toContain('your browser reported no named time zone');
        expect(message).toContain('Over MCP it cannot be sent: leave this action to a person in the Console');
        expect(message).toContain('send it as `browserTimeZone`');
        expect(message).not.toContain('from the console');
    });

    it('an empty zone is no zone', () => {
        const built = buildApiActionRequest(CREATE, { params: {}, ec, browserTimeZone: '' });
        expect(built).toMatchObject({ status: 400 });
    });

    it('a target without the hole is unchanged by a zone the caller sent', () => {
        const built = buildApiActionRequest({ ...CREATE, target: '/api/v1/apps/x/ping' }, { params: {}, ec, browserTimeZone: 'Asia/Singapore' });
        expect('path' in built && built.path).toBe('/api/v1/apps/x/ping');
    });
});
