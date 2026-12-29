// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { PreferenceResolver, quietHoursDeferral, digestDeferral } from './preference-resolver.js';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';

function silentLogger() {
    return { info: () => {}, warn: () => {}, error: () => {} };
}

/**
 * Fake data engine answering `find('sys_notification_preference', { where })`
 * from an in-memory row list, filtered by the query's `topic`, alone or as
 * `$or` alternatives (and org).
 */
function fakeData(rows: any[] = [], opts: { throwOnFind?: boolean } = {}) {
    const queries: any[] = [];
    return {
        queries,
        engine: {
            async find(object: string, query: any) {
                queries.push({ object, where: query?.where });
                if (opts.throwOnFind) throw new Error('pref table locked');
                const w = query?.where ?? {};
                const topics = (w.$or ?? [w]).map((term: any) => term.topic);
                return rows.filter(
                    (r) =>
                        topics.includes(r.topic) &&
                        (w.organization_id == null || r.organization_id === w.organization_id),
                );
            },
            async findOne(object: string, query?: EngineFindOneQueryInput) {
                              assertEngineFindOnePredicate(object, query); return null; },
            async insert(_o: string, r: any) { return { id: 'x', ...r }; },
            async update() { return {}; },
            async delete() { return {}; },
            async count() { return 0; },
            async aggregate() { return []; },
        } as any,
    };
}

/**
 * One preference row. `user_id` defaults to the EMPTY reference — the
 * admin-global default (ADR-0118 D1), as the engine stores it (`null`).
 */
function pref(over: Partial<{ user_id: string | null; topic: string; channel: string; enabled: boolean; organization_id: string }>) {
    return { user_id: null, topic: '*', channel: '*', enabled: true, ...over };
}

function resolver(getData: () => any, mandatoryTopics: string[] = []) {
    return new PreferenceResolver({ getData, logger: silentLogger(), mandatoryTopics });
}

describe('PreferenceResolver', () => {
    it('fails open (all channels) when there is no data engine', async () => {
        const r = resolver(() => undefined);
        const out = await r.filter(['u1', 'u2'], ['inbox', 'email'], { topic: 'task.assigned' });
        expect(out).toEqual([
            { recipient: 'u1', channels: ['inbox', 'email'] },
            { recipient: 'u2', channels: ['inbox', 'email'] },
        ]);
    });

    it('returns [] for empty recipients or channels', async () => {
        const r = resolver(() => fakeData().engine);
        expect(await r.filter([], ['inbox'], { topic: 't' })).toEqual([]);
        expect(await r.filter(['u1'], [], { topic: 't' })).toEqual([]);
    });

    it('defaults every (recipient, channel) ON when no rows exist', async () => {
        const r = resolver(() => fakeData([]).engine);
        const out = await r.filter(['u1'], ['inbox', 'email'], { topic: 'task.assigned' });
        expect(out).toEqual([{ recipient: 'u1', channels: ['inbox', 'email'] }]);
    });

    it('drops a single channel a user muted, keeping the others', async () => {
        const rows = [pref({ user_id: 'u1', topic: 'task.assigned', channel: 'email', enabled: false })];
        const r = resolver(() => fakeData(rows).engine);
        const out = await r.filter(['u1'], ['inbox', 'email'], { topic: 'task.assigned' });
        expect(out).toEqual([{ recipient: 'u1', channels: ['inbox'] }]);
    });

    it('drops a recipient entirely when they mute the topic on all channels (channel "*")', async () => {
        const rows = [pref({ user_id: 'u1', topic: 'task.assigned', channel: '*', enabled: false })];
        const r = resolver(() => fakeData(rows).engine);
        const out = await r.filter(['u1', 'u2'], ['inbox', 'email'], { topic: 'task.assigned' });
        expect(out).toEqual([{ recipient: 'u2', channels: ['inbox', 'email'] }]);
    });

    it('lets a per-user row override the admin-global default (the empty user reference)', async () => {
        const rows = [
            pref({ user_id: null, topic: 'task.assigned', channel: 'email', enabled: false }), // global: email off
            pref({ user_id: 'u1', topic: 'task.assigned', channel: 'email', enabled: true }),  // u1 opts back in
        ];
        const r = resolver(() => fakeData(rows).engine);
        const out = await r.filter(['u1', 'u2'], ['inbox', 'email'], { topic: 'task.assigned' });
        // u1 re-enabled email; u2 inherits the global mute (email dropped).
        expect(out).toEqual([
            { recipient: 'u1', channels: ['inbox', 'email'] },
            { recipient: 'u2', channels: ['inbox'] },
        ]);
    });

    it("reads every engine spelling of the empty reference as the admin-global default — null, absent and ''", async () => {
        for (const global of [{ user_id: null }, { user_id: '' }, {}]) {
            const row = { ...pref({ topic: 'task.assigned', channel: 'email', enabled: false }), ...global };
            if (!('user_id' in global)) delete (row as Record<string, unknown>).user_id;
            const r = resolver(() => fakeData([row]).engine);
            const out = await r.filter(['u1'], ['inbox', 'email'], { topic: 'task.assigned' });
            expect(out, JSON.stringify(global)).toEqual([{ recipient: 'u1', channels: ['inbox'] }]);
        }
    });

    it("a stored user_id '*' is NOT the admin-global default: the retired sentinel matches no recipient (ADR-0118 D1)", async () => {
        // The text column's sentinel. The boot conversion rewrites such rows to
        // the empty reference; a row still holding it is a row for a user id
        // nobody has, so the resolver carries no tolerance for it.
        const rows = [pref({ user_id: '*', topic: 'task.assigned', channel: 'email', enabled: false })];
        const r = resolver(() => fakeData(rows).engine);
        const out = await r.filter(['u1', 'u2'], ['inbox', 'email'], { topic: 'task.assigned' });
        expect(out).toEqual([
            { recipient: 'u1', channels: ['inbox', 'email'] },
            { recipient: 'u2', channels: ['inbox', 'email'] },
        ]);
        // Control: the SAME row with the empty reference mutes both.
        const control = resolver(() => fakeData([pref({ topic: 'task.assigned', channel: 'email', enabled: false })]).engine);
        expect(await control.filter(['u1', 'u2'], ['inbox', 'email'], { topic: 'task.assigned' })).toEqual([
            { recipient: 'u1', channels: ['inbox'] },
            { recipient: 'u2', channels: ['inbox'] },
        ]);
    });

    it('prefers the most specific row (topic+channel beats topic-wildcard)', async () => {
        const rows = [
            pref({ user_id: 'u1', topic: 'task.assigned', channel: '*', enabled: false }),     // mute all channels…
            pref({ user_id: 'u1', topic: 'task.assigned', channel: 'inbox', enabled: true }),  // …except inbox
        ];
        const r = resolver(() => fakeData(rows).engine);
        const out = await r.filter(['u1'], ['inbox', 'email'], { topic: 'task.assigned' });
        expect(out).toEqual([{ recipient: 'u1', channels: ['inbox'] }]);
    });

    it('honours a wildcard-topic preference row', async () => {
        const rows = [pref({ user_id: 'u1', topic: '*', channel: 'email', enabled: false })];
        const r = resolver(() => fakeData(rows).engine);
        const out = await r.filter(['u1'], ['inbox', 'email'], { topic: 'anything.at.all' });
        expect(out).toEqual([{ recipient: 'u1', channels: ['inbox'] }]);
    });

    it('bypasses preferences for a mandatory topic (exact match) even when muted', async () => {
        const rows = [pref({ user_id: 'u1', topic: 'security.breach', channel: '*', enabled: false })];
        const r = resolver(() => fakeData(rows).engine, ['security.breach']);
        const out = await r.filter(['u1'], ['inbox', 'email'], { topic: 'security.breach' });
        expect(out).toEqual([{ recipient: 'u1', channels: ['inbox', 'email'] }]);
    });

    it('bypasses preferences for a mandatory topic prefix', async () => {
        const r = resolver(() => fakeData([pref({ user_id: 'u1', topic: '*', channel: '*', enabled: false })]).engine, ['security.']);
        const out = await r.filter(['u1'], ['inbox'], { topic: 'security.mfa_disabled' });
        expect(out).toEqual([{ recipient: 'u1', channels: ['inbox'] }]);
        expect(r.isMandatory('security.mfa_disabled')).toBe(true);
        expect(r.isMandatory('task.assigned')).toBe(false);
    });

    it('fails open when the preference lookup throws', async () => {
        const r = resolver(() => fakeData([], { throwOnFind: true }).engine);
        const out = await r.filter(['u1'], ['inbox', 'email'], { topic: 'task.assigned' });
        expect(out).toEqual([{ recipient: 'u1', channels: ['inbox', 'email'] }]);
    });

    it('scopes the lookup to the organization when provided', async () => {
        const data = fakeData([
            pref({ user_id: 'u1', topic: 'task.assigned', channel: 'email', enabled: false, organization_id: 'org_1' }),
        ]);
        const r = resolver(() => data.engine);
        await r.filter(['u1'], ['inbox', 'email'], { topic: 'task.assigned', organizationId: 'org_1' });
        expect(data.queries.every((q) => q.where.organization_id === 'org_1')).toBe(true);
    });
});

describe('quietHoursDeferral (P3b)', () => {
    it('defers to the end of a same-day window when now is inside it', () => {
        const now = Date.UTC(2026, 0, 1, 9, 0); // 09:00 UTC
        const out = quietHoursDeferral({ tz: 'UTC', start: '09:00', end: '17:00' }, now);
        expect(out).toBe(Date.UTC(2026, 0, 1, 17, 0));
    });

    it('defers across midnight for an overnight window', () => {
        const now = Date.UTC(2026, 0, 1, 23, 0); // 23:00 UTC, window 22:00–08:00
        const out = quietHoursDeferral({ tz: 'UTC', start: '22:00', end: '08:00' }, now);
        expect(out).toBe(Date.UTC(2026, 0, 2, 8, 0)); // 08:00 next day
    });

    it('returns undefined when now is outside the window', () => {
        const now = Date.UTC(2026, 0, 1, 12, 0);
        expect(quietHoursDeferral({ tz: 'UTC', start: '22:00', end: '08:00' }, now)).toBeUndefined();
        expect(quietHoursDeferral({ tz: 'UTC', start: '09:00', end: '17:00' }, Date.UTC(2026, 0, 1, 18, 0))).toBeUndefined();
    });

    it('returns undefined for a degenerate window or bad input', () => {
        const now = Date.UTC(2026, 0, 1, 12, 0);
        expect(quietHoursDeferral({ tz: 'UTC', start: '09:00', end: '09:00' }, now)).toBeUndefined();
        expect(quietHoursDeferral({ start: 'nonsense' } as any, now)).toBeUndefined();
    });
});

describe('PreferenceResolver — quiet hours', () => {
    it('stamps notBefore on the target when the recipient is inside quiet hours', async () => {
        const now = Date.UTC(2026, 0, 1, 23, 0);
        const rows = [pref({ user_id: 'u1', topic: '*', channel: '*', enabled: true })];
        (rows[0] as any).quiet_hours = { tz: 'UTC', start: '22:00', end: '08:00' };
        const data = fakeData(rows);
        const r = resolver(() => data.engine);
        const out = await r.filter(['u1'], ['inbox', 'email'], { topic: 'task.assigned', now });
        expect(out).toEqual([{ recipient: 'u1', channels: ['inbox', 'email'], notBefore: Date.UTC(2026, 0, 2, 8, 0) }]);
    });

    it('does not defer a critical event (bypasses quiet hours)', async () => {
        const now = Date.UTC(2026, 0, 1, 23, 0);
        const rows = [pref({ user_id: 'u1', topic: '*', channel: '*', enabled: true })];
        (rows[0] as any).quiet_hours = { tz: 'UTC', start: '22:00', end: '08:00' };
        const data = fakeData(rows);
        const r = resolver(() => data.engine);
        const out = await r.filter(['u1'], ['inbox'], { topic: 'task.assigned', now, severity: 'critical' });
        expect(out).toEqual([{ recipient: 'u1', channels: ['inbox'] }]); // no notBefore
    });

    it('accepts a JSON-string quiet_hours value', async () => {
        const now = Date.UTC(2026, 0, 1, 23, 0);
        const rows = [pref({ user_id: 'u1', topic: '*', channel: '*', enabled: true })];
        (rows[0] as any).quiet_hours = JSON.stringify({ tz: 'UTC', start: '22:00', end: '08:00' });
        const data = fakeData(rows);
        const r = resolver(() => data.engine);
        const out = await r.filter(['u1'], ['inbox'], { topic: 'task.assigned', now });
        expect(out[0].notBefore).toBe(Date.UTC(2026, 0, 2, 8, 0));
    });
});

describe('digestDeferral (P3b-2)', () => {
    // 2026-01-01 09:00 UTC is a Thursday (ISO weekday 4).
    const now = Date.UTC(2026, 0, 1, 9, 0);

    it('daily → next local midnight, window keyed by the current date', () => {
        const out = digestDeferral('daily', now, 'UTC');
        expect(out.notBefore).toBe(Date.UTC(2026, 0, 2, 0, 0));
        expect(out.window).toBe('2026-01-01');
    });

    it('weekly → next Monday 00:00, window keyed by this week’s Monday', () => {
        const out = digestDeferral('weekly', now, 'UTC');
        expect(out.notBefore).toBe(Date.UTC(2026, 0, 5, 0, 0)); // Mon 2026-01-05
        expect(out.window).toBe('2025-12-29'); // Mon of the current week
    });

    it('defaults to UTC when no tz is given', () => {
        expect(digestDeferral('daily', now).window).toBe('2026-01-01');
    });
});

describe('PreferenceResolver — digest', () => {
    it('stamps notBefore + the digest window on the target', async () => {
        const now = Date.UTC(2026, 0, 1, 9, 0);
        const rows = [pref({ user_id: 'u1', topic: '*', channel: '*', enabled: true })];
        (rows[0] as any).digest = 'daily';
        const data = fakeData(rows);
        const r = resolver(() => data.engine);
        const out = await r.filter(['u1'], ['inbox', 'email'], { topic: 'task.assigned', now });
        expect(out).toEqual([{
            recipient: 'u1',
            channels: ['inbox', 'email'],
            notBefore: Date.UTC(2026, 0, 2, 0, 0),
            digest: { window: '2026-01-01' },
        }]);
    });

    it('takes precedence over quiet-hours when both are set', async () => {
        const now = Date.UTC(2026, 0, 1, 9, 0);
        const rows = [pref({ user_id: 'u1', topic: '*', channel: '*', enabled: true })];
        (rows[0] as any).digest = 'daily';
        (rows[0] as any).quiet_hours = { tz: 'UTC', start: '09:00', end: '17:00' };
        const r = resolver(() => fakeData(rows).engine);
        const out = await r.filter(['u1'], ['inbox'], { topic: 'task.assigned', now });
        expect(out[0].digest).toEqual({ window: '2026-01-01' });
        expect(out[0].notBefore).toBe(Date.UTC(2026, 0, 2, 0, 0)); // digest window, not the 17:00 quiet-hours end
    });

    it('a critical event bypasses digest batching', async () => {
        const now = Date.UTC(2026, 0, 1, 9, 0);
        const rows = [pref({ user_id: 'u1', topic: '*', channel: '*', enabled: true })];
        (rows[0] as any).digest = 'daily';
        const r = resolver(() => fakeData(rows).engine);
        const out = await r.filter(['u1'], ['inbox'], { topic: 'task.assigned', now, severity: 'critical' });
        expect(out).toEqual([{ recipient: 'u1', channels: ['inbox'] }]); // no notBefore, no digest
    });
});

/**
 * [ruling 7073270426 on #35123] Each of digest and quiet hours is three states:
 * not set (the walk goes on), explicitly off (decides: off), a value (decides).
 * A row that exists but leaves a field unset decides nothing for that field.
 */
describe('PreferenceResolver — a member’s explicit off beats the organization default', () => {
    // 2026-01-01 23:00 UTC: a Thursday, inside a 22:00–08:00 window.
    const now = Date.UTC(2026, 0, 1, 23, 0);
    const ORG_WINDOW = { tz: 'UTC', start: '22:00', end: '08:00' };
    const row = (over: Record<string, unknown>) => ({ ...pref({}), organization_id: 'org_a', ...over });
    const run = async (rows: any[], ctx: Partial<{ topic: string; organizationId: string }> = {}) =>
        (await resolver(() => fakeData(rows).engine).filter(['u1'], ['inbox'], { topic: 'task.assigned', organizationId: 'org_a', now, ...ctx }))[0];

    it.each(['daily', 'weekly'])("a member's digest none beats an organization %s default", async (cadence) => {
        const out = await run([row({ digest: cadence }), row({ user_id: 'u1', digest: 'none' })]);
        expect(out).toEqual({ recipient: 'u1', channels: ['inbox'] });
    });

    it("a member's explicit no-quiet-hours ({ off: true }) beats the organization window", async () => {
        const out = await run([row({ quiet_hours: ORG_WINDOW }), row({ user_id: 'u1', quiet_hours: { off: true } })]);
        expect(out).toEqual({ recipient: 'u1', channels: ['inbox'] });
    });

    it('the explicit off is read from a JSON-string column too', async () => {
        const out = await run([row({ quiet_hours: ORG_WINDOW }), row({ user_id: 'u1', quiet_hours: JSON.stringify({ off: true }) })]);
        expect(out.notBefore).toBeUndefined();
    });

    it('CONTROL: no member row follows the organization default', async () => {
        expect((await run([row({ digest: 'daily' })])).digest).toEqual({ window: '2026-01-01' });
        expect((await run([row({ quiet_hours: ORG_WINDOW })])).notBefore).toBe(Date.UTC(2026, 0, 2, 8, 0));
    });

    it('CONTROL: a member row that leaves the field unset follows the organization default', async () => {
        for (const unset of [null, undefined, '']) {
            const digest = await run([row({ digest: 'daily' }), row({ user_id: 'u1', digest: unset })]);
            expect(digest.digest).toEqual({ window: '2026-01-01' });
            const quiet = await run([row({ quiet_hours: ORG_WINDOW }), row({ user_id: 'u1', quiet_hours: unset })]);
            expect(quiet.notBefore).toBe(Date.UTC(2026, 0, 2, 8, 0));
        }
        // An empty object is not the declared off: it is not set.
        expect((await run([row({ quiet_hours: ORG_WINDOW }), row({ user_id: 'u1', quiet_hours: {} })])).notBefore).toBe(Date.UTC(2026, 0, 2, 8, 0));
    });

    it('a member who sets one field keeps following the organization on the other, and follows a later change of it', async () => {
        const member = row({ user_id: 'u1', quiet_hours: { off: true } });
        expect((await run([row({ digest: 'daily', quiet_hours: ORG_WINDOW }), member])).digest).toEqual({ window: '2026-01-01' });
        const later = await run([row({ digest: 'weekly', quiet_hours: ORG_WINDOW }), member]);
        expect(later.digest).toEqual({ window: '2025-12-29' });
        expect(later.notBefore).toBe(Date.UTC(2026, 0, 5, 0, 0));
    });

    it("a topic row's explicit choice beats the member's own wildcard row", async () => {
        const rows = [row({ user_id: 'u1', digest: 'daily' }), row({ user_id: 'u1', topic: 'task.assigned', digest: 'none' })];
        expect(await run(rows)).toEqual({ recipient: 'u1', channels: ['inbox'] });
        expect((await run(rows, { topic: 'other.topic' })).digest).toEqual({ window: '2026-01-01' });
    });

    describe("after a member's explicit no-quiet-hours, the digest keeps the organization window's time zone", () => {
        // 2026-01-01 23:30 UTC is 2026-01-02 00:30 in Berlin (CET), inside its 22:00–07:00 window.
        const late = Date.UTC(2026, 0, 1, 23, 30);
        const BERLIN = { tz: 'Europe/Berlin', start: '22:00', end: '07:00' };
        const member = row({ user_id: 'u1', quiet_hours: { off: true } });
        const at = async (rows: any[]) =>
            (await resolver(() => fakeData(rows).engine).filter(['u1'], ['inbox'], { topic: 'task.assigned', organizationId: 'org_a', now: late }))[0];

        it('quiet hours stay off for the member, and the daily digest flushes at Berlin midnight', async () => {
            // Quiet hours alone: the member's off decides, nothing is deferred (CONTROL: without it, 07:00 Berlin).
            expect((await at([row({ quiet_hours: BERLIN })])).notBefore).toBe(Date.UTC(2026, 0, 2, 6, 0));
            expect(await at([row({ quiet_hours: BERLIN }), member])).toEqual({ recipient: 'u1', channels: ['inbox'] });
            // Digest: the next row holding a window (the organization's) gives the zone.
            const out = await at([row({ digest: 'daily', quiet_hours: BERLIN }), member]);
            expect(out.digest).toEqual({ window: '2026-01-02' });
            expect(out.notBefore).toBe(Date.UTC(2026, 0, 2, 23, 0)); // 2026-01-03 00:00 Berlin, not 00:00 UTC
        });

        it('CONTROL: with no window on any row, the digest stays on UTC', async () => {
            const out = await at([row({ digest: 'daily' }), member]);
            expect(out.digest).toEqual({ window: '2026-01-01' });
            expect(out.notBefore).toBe(Date.UTC(2026, 0, 2, 0, 0));
        });
    });

    it('an organization default row that is explicitly off is no default', async () => {
        expect(await run([row({ digest: 'none', quiet_hours: { off: true } }), row({ user_id: 'u1' })])).toEqual({ recipient: 'u1', channels: ['inbox'] });
    });

    it('the same person in two organizations: an opt-out in one leaves the other unchanged', async () => {
        const rows = [
            row({ digest: 'daily' }),
            row({ user_id: 'u1', digest: 'none' }),
            { ...row({ digest: 'daily' }), organization_id: 'org_b' },
            { ...row({ user_id: 'u1' }), organization_id: 'org_b' },
        ];
        expect(await run(rows, { organizationId: 'org_a' })).toEqual({ recipient: 'u1', channels: ['inbox'] });
        expect((await run(rows, { organizationId: 'org_b' })).digest).toEqual({ window: '2026-01-01' });
    });
});
