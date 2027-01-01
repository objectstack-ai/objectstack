// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { MEMBERSHIP_PAGE_SIZE, RecipientResolver, type QueueMemberSource } from './recipient-resolver.js';
import { assertEngineFindOnePredicate, PackageScopedNameRefusedError } from '@objectstack/metadata-core';

function silentLogger() {
    return { warn: () => {}, info: () => {} };
}

/**
 * Fake data engine. `findOne` answers owner_of record reads; `find` answers
 * email→account reads and role:/team: membership queries. Both keyed by object name.
 */
function fakeData(opts: {
    users?: Record<string, string>; // email → id
    members?: Record<string, string[]>; // role → user ids
    teams?: Record<string, string[]>; // team id → user ids
    teamOrganizations?: Record<string, string>; // team id → its organization
    records?: Record<string, Record<string, any>>; // `${object}:${id}` → row
    throwOn?: string; // object name to throw for
} = {}) {
    const calls: Array<{ method: string; object: string; query: any }> = [];
    return {
        calls,
        engine: {
            async find(object: string, query: any) {
                calls.push({ method: 'find', object, query });
                if (object === opts.throwOn) throw new Error('locked');
                if (object === 'sys_user') {
                    const email = query?.where?.email;
                    const spellings: string[] = email?.$in ?? [email];
                    return spellings.flatMap((s) => (opts.users?.[s] ? [{ id: opts.users[s], email: s }] : []));
                }
                if (object === 'sys_member') {
                    const role = query?.where?.role;
                    return (opts.members?.[role] ?? []).map((id) => ({ user_id: id }));
                }
                if (object === 'sys_team') {
                    const { id, organization_id } = query?.where ?? {};
                    return opts.teamOrganizations?.[id] === organization_id ? [{ id }] : [];
                }
                if (object === 'sys_team_member') {
                    const team = query?.where?.team_id;
                    return (opts.teams?.[team] ?? []).map((id) => ({ user_id: id }));
                }
                return [];
            },
            async findOne(object: string, query: any) {
                assertEngineFindOnePredicate(object, query);
                calls.push({ method: 'findOne', object, query });
                if (object === opts.throwOn) throw new Error('locked');
                const rid = query?.where?.id;
                return opts.records?.[`${object}:${rid}`] ?? null;
            },
            async insert() { return {}; },
            async update() { return {}; },
            async delete() { return {}; },
            async count() { return 0; },
            async aggregate() { return []; },
        } as any,
    };
}

function resolver(data?: ReturnType<typeof fakeData>) {
    return new RecipientResolver({ getData: () => data?.engine, logger: silentLogger() });
}

describe('RecipientResolver', () => {
    it('passes bare user ids through and de-dups while preserving order', async () => {
        const r = resolver(fakeData());
        expect(await r.resolve(['u1', 'u2', 'u1'])).toEqual(['u1', 'u2']);
    });

    it('accepts a single (non-array) spec', async () => {
        expect(await resolver(fakeData()).resolve('u9')).toEqual(['u9']);
    });

    it('strips the user: prefix', async () => {
        expect(await resolver(fakeData()).resolve(['user:u5'])).toEqual(['u5']);
    });

    it('resolves an email to its sys_user id', async () => {
        const data = fakeData({ users: { 'ada@example.com': 'usr_ada' } });
        expect(await resolver(data).resolve(['ada@example.com'])).toEqual(['usr_ada']);
        expect(data.calls[0]).toMatchObject({ method: 'find', object: 'sys_user' });
    });

    it('[#47530] resolves an email written in another letter case to the account that carries it', async () => {
        const data = fakeData({ users: { 'ada@example.com': 'usr_ada', 'Twin@example.com': 'usr_upper', 'twin@example.com': 'usr_lower' } });
        expect(await resolver(data).resolve(['Ada@Example.com', 'ada@example.com'])).toEqual(['usr_ada']);
        expect(await resolver(data).resolve(['Twin@example.com', 'TWIN@example.com'])).toEqual(['usr_upper', 'usr_lower']);
        expect(await resolver(data).resolve(['Ghost@Example.com'])).toEqual(['Ghost@Example.com']);
    });

    it('[#47530] keeps an email as it was written when the account read fails', async () => {
        const data = fakeData({ users: { 'ada@example.com': 'usr_ada' }, throwOn: 'sys_user' });
        expect(await resolver(data).resolve(['Ada@Example.com'])).toEqual(['Ada@Example.com']);
    });

    it('keeps an email verbatim when no user matches', async () => {
        const data = fakeData({ users: {} });
        expect(await resolver(data).resolve(['ghost@example.com'])).toEqual(['ghost@example.com']);
    });

    it('treats an @-containing token without a domain dot as a bare id (no email lookup)', async () => {
        const data = fakeData();
        // 'svc@queue' has no domain dot → not email-shaped → passed through verbatim.
        expect(await resolver(data).resolve(['svc@queue'])).toEqual(['svc@queue']);
        expect(data.calls.filter((c) => c.object === 'sys_user')).toHaveLength(0);
    });

    it('does not treat whitespace-bearing tokens as emails (and stays linear on adversarial input)', async () => {
        const data = fakeData();
        // The old regex backtracked polynomially on '!@' + '!.'×N; the linear
        // heuristic returns promptly. No sys_user lookup for a whitespace token.
        const adversarial = `a@${'!.'.repeat(5000)}`;
        const started = Date.now();
        await resolver(data).resolve([adversarial, 'a b@x.com']);
        expect(Date.now() - started).toBeLessThan(1000);
        expect(data.calls.filter((c) => c.object === 'sys_user' && c.query?.where?.email === 'a b@x.com')).toHaveLength(0);
    });

    it('expands role: via sys_member (tenant-scoped) and de-dups', async () => {
        const data = fakeData({ members: { admin: ['a', 'b', 'a'] } });
        const out = await resolver(data).resolve(['role:admin'], { organizationId: 'org_1' });
        expect(out).toEqual(['a', 'b']);
        expect(data.calls[0]).toMatchObject({ method: 'find', object: 'sys_member' });
        expect(data.calls[0].query.where).toEqual({ role: 'admin', organization_id: 'org_1' });
    });

    it('expands team: via sys_team_member', async () => {
        const data = fakeData({ teams: { sales: ['s1', 's2'] } });
        expect(await resolver(data).resolve(['team:sales'])).toEqual(['s1', 's2']);
        expect(data.calls[0].query.where).toEqual({ team_id: 'sales' });
    });

    it('resolves owner_of: (structured form) to the record owner field', async () => {
        const data = fakeData({ records: { 'lead:l1': { id: 'l1', owner_id: 'u_owner' } } });
        expect(await resolver(data).resolve([{ ownerOf: { object: 'lead', id: 'l1' } }])).toEqual(['u_owner']);
    });

    it('resolves owner_of: (string form) and tries assigned_to when owner_id absent', async () => {
        const data = fakeData({ records: { 'task:t1': { id: 't1', assigned_to: 'u_assignee' } } });
        expect(await resolver(data).resolve(['owner_of:task:t1'])).toEqual(['u_assignee']);
    });

    it('mixes specs, expanding and de-duplicating across them', async () => {
        const data = fakeData({
            members: { admin: ['a', 'shared'] },
            teams: { sales: ['shared', 's1'] },
            teamOrganizations: { sales: 'org_1' },
        });
        const out = await resolver(data).resolve(['role:admin', 'team:sales', 'direct'], { organizationId: 'org_1' });
        expect(out).toEqual(['a', 'shared', 's1', 'direct']);
    });

    it('yields 0 recipients (no throw) when no data engine is present', async () => {
        const r = resolver(undefined);
        expect(await r.resolve(['role:admin', 'team:x', { ownerOf: { object: 'lead', id: 'l1' } }])).toEqual([]);
    });

    it('is best-effort: a failed membership query resolves to 0, not a throw', async () => {
        const data = fakeData({ throwOn: 'sys_team_member', members: { admin: ['u_keep'] }, teamOrganizations: { ops: 'org_1' } });
        expect(await resolver(data).resolve(['role:admin', 'team:ops'], { organizationId: 'org_1' })).toEqual(['u_keep']);
        expect(data.calls.filter((c) => c.object === 'sys_team_member')).toHaveLength(1);
    });

    it('skips a malformed owner_of string', async () => {
        expect(await resolver(fakeData()).resolve(['owner_of:noseparator'])).toEqual([]);
    });
});

/**
 * A membership table read the way a driver reads it: `where` is matched key by
 * key (equality), `orderBy` sorts, `offset` / `limit` page, and `fields`
 * projects. Unlike {@link fakeData}'s it honors every key of the query, so a
 * pin that the tenant filter or the paging matters can go red. Only `find` is
 * restated: every other verb is {@link fakeData}'s own.
 */
function membershipTable(rows: Array<Record<string, unknown>>, opts: { throwAtOffset?: number } = {}) {
    const calls: Array<{ object: string; query: any; options: any }> = [];
    const answer = (object: string, query: any) => {
        if (opts.throwAtOffset !== undefined && (query?.offset ?? 0) === opts.throwAtOffset) throw new Error('locked');
        const table = object === 'sys_member' || object === 'sys_team' || object === 'sys_team_member' || object === 'sys_user'
            ? rows.filter((r) => r.object === object)
            : [];
        // Equality, or `$in` over a list, on plain fields only: a combinator or any other
        // operator is refused, never read as a field name.
        let out = table.filter((r) => Object.entries(query?.where ?? {}).every(([k, v]) => {
            if (!k.startsWith('$') && isInList(v)) return v.$in.includes(r[k]);
            if (k.startsWith('$') || (typeof v === 'object' && v !== null)) {
                throw new Error(`this double matches equality on plain fields only: ${JSON.stringify(query.where)}`);
            }
            return r[k] === v;
        }));
        for (const { field, order } of [...(query?.orderBy ?? [])].reverse()) {
            out = [...out].sort((a, b) => {
                const x = String(a[field]);
                const y = String(b[field]);
                return (x < y ? -1 : x > y ? 1 : 0) * (order === 'desc' ? -1 : 1);
            });
        }
        out = out.slice(query?.offset ?? 0);
        if (query?.limit !== undefined) out = out.slice(0, query.limit);
        const fields: string[] | undefined = query?.fields;
        return fields ? out.map((r) => Object.fromEntries(fields.map((f) => [f, r[f]]))) : out;
    };
    return {
        calls,
        engine: {
            ...fakeData().engine,
            async find(object: string, query: any, options: any) {
                calls.push({ object, query, options });
                return answer(object, query);
            },
        } as any,
    };
}

function isInList(v: unknown): v is { $in: unknown[] } {
    return typeof v === 'object' && v !== null && Object.keys(v).length === 1 && Array.isArray((v as { $in?: unknown }).$in);
}

function recordingLogger() {
    const warns: string[] = [];
    const infos: string[] = [];
    return {
        warns,
        infos,
        logger: { warn: (...a: unknown[]) => warns.push(a.map(String).join(' ')), info: (...a: unknown[]) => infos.push(a.map(String).join(' ')) },
    };
}

/** Organization A: the four built-in roles, a member with NO role, and one with a role outside the four. B: one member. */
const MEMBERS = [
    { object: 'sys_member', id: 'm01', organization_id: 'org_a', user_id: 'u_owner', role: 'owner' },
    { object: 'sys_member', id: 'm02', organization_id: 'org_a', user_id: 'u_admin', role: 'admin' },
    { object: 'sys_member', id: 'm03', organization_id: 'org_a', user_id: 'u_delegated', role: 'delegated_admin' },
    { object: 'sys_member', id: 'm04', organization_id: 'org_a', user_id: 'u_member', role: 'member' },
    { object: 'sys_member', id: 'm05', organization_id: 'org_a', user_id: 'u_no_role', role: null },
    { object: 'sys_member', id: 'm06', organization_id: 'org_a', user_id: 'u_custom', role: 'sales_rep' },
    { object: 'sys_member', id: 'm07', organization_id: 'org_b', user_id: 'u_other_org', role: 'member' },
];
const ORG_A_MEMBERS = ['u_owner', 'u_admin', 'u_delegated', 'u_member', 'u_no_role', 'u_custom'];

describe('[#32445] org:members — every member of the emitting organization', () => {
    it('reaches every member of the emitting organization, a member with no role or a custom role included', async () => {
        const table = membershipTable(MEMBERS);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        expect(await r.resolve(['org:members'], { organizationId: 'org_a' })).toEqual(ORG_A_MEMBERS);
    });

    it('never reaches a member of another organization', async () => {
        const table = membershipTable(MEMBERS);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        expect(await r.resolve('org:members', { organizationId: 'org_a' })).not.toContain('u_other_org');
        expect(await r.resolve('org:members', { organizationId: 'org_b' })).toEqual(['u_other_org']);
    });

    it('reads sys_member of that organization alone, projected to user_id, under the fan-out system opt-in', async () => {
        const table = membershipTable(MEMBERS);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        await r.resolve(['org:members'], { organizationId: 'org_a' });
        expect(table.calls).toHaveLength(1);
        expect(table.calls[0].object).toBe('sys_member');
        expect(table.calls[0].query.where).toEqual({ organization_id: 'org_a' });
        expect(table.calls[0].query.fields).toEqual(['user_id']);
        expect(table.calls[0].options).toEqual({ context: { isSystem: true } });
    });

    it('pages to the end — more members than one page are all reached — and logs the count', async () => {
        const table = membershipTable(MEMBERS);
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => table.engine, logger: log.logger, membershipPageSize: 2 });
        expect(await r.resolve(['org:members'], { organizationId: 'org_a' })).toEqual(ORG_A_MEMBERS);
        // 6 members, 2 a page: three full pages, then the short (empty) one that ends the read.
        expect(table.calls.map((c) => [c.query.offset, c.query.limit])).toEqual([[0, 2], [2, 2], [4, 2], [6, 2]]);
        expect(table.calls.every((c) => JSON.stringify(c.query.orderBy) === JSON.stringify([{ field: 'id', order: 'asc' }]))).toBe(true);
        expect(log.infos.some((line) => line.includes("'org:members' resolved 6 member(s) of organization 'org_a'"))).toBe(true);
    });

    it('with no emitting organization: 0 recipients, a warning, and no sys_member read at all', async () => {
        const table = membershipTable(MEMBERS);
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => table.engine, logger: log.logger });
        expect(await r.resolve(['org:members'])).toEqual([]);
        expect(await r.resolve(['org:members'], { organizationId: '' })).toEqual([]);
        expect(table.calls).toHaveLength(0);
        expect(log.warns.filter((line) => line.includes('names no organization'))).toHaveLength(2);
    });

    it('refuses every other org: value, an organization named in the string included — 0 recipients, a warning, no read', async () => {
        const table = membershipTable(MEMBERS);
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => table.engine, logger: log.logger });
        expect(await r.resolve(['org:member', 'org:org_b', 'org:', 'org:members:org_b'], { organizationId: 'org_a' })).toEqual([]);
        expect(table.calls).toHaveLength(0);
        expect(log.warns.filter((line) => line.includes('unrecognized organization audience'))).toHaveLength(4);
    });

    it('is best-effort: a page that fails resolves the selector to 0 recipients with a warning, not a throw', async () => {
        const table = membershipTable(MEMBERS, { throwAtOffset: 2 });
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => table.engine, logger: log.logger, membershipPageSize: 2 });
        expect(await r.resolve(['org:members', 'u_direct'], { organizationId: 'org_a' })).toEqual(['u_direct']);
        expect(log.warns.some((line) => line.includes("'org:members' lookup for organization 'org_a' failed"))).toBe(true);
    });

    it('de-duplicates against the rest of the audience', async () => {
        const table = membershipTable(MEMBERS);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        expect(await r.resolve(['u_admin', 'org:members', 'role:owner'], { organizationId: 'org_a' })).toEqual([
            'u_admin', 'u_owner', 'u_delegated', 'u_member', 'u_no_role', 'u_custom',
        ]);
    });
});

describe('[#32445] role: and team: page to the end — no silent cap', () => {
    const many = Array.from({ length: 5 }, (_, i) => i);
    const rows = [
        ...many.map((i) => ({ object: 'sys_member', id: `m${i}`, organization_id: 'org_a', user_id: `u_admin_${i}`, role: 'admin' })),
        ...many.map((i) => ({ object: 'sys_team_member', id: `t${i}`, team_id: 'ops', user_id: `u_ops_${i}` })),
    ];

    it('role: reaches every holder past the first page, in the emitting organization', async () => {
        const table = membershipTable(rows);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger(), membershipPageSize: 2 });
        expect(await r.resolve(['role:admin'], { organizationId: 'org_a' })).toEqual(many.map((i) => `u_admin_${i}`));
        expect(table.calls.map((c) => c.query.offset)).toEqual([0, 2, 4]);
        expect(table.calls.every((c) => c.query.where.organization_id === 'org_a')).toBe(true);
    });

    it('team: reaches every member past the first page', async () => {
        const table = membershipTable(rows);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger(), membershipPageSize: 2 });
        expect(await r.resolve(['team:ops'])).toEqual(many.map((i) => `u_ops_${i}`));
        expect(table.calls.map((c) => c.query.offset)).toEqual([0, 2, 4]);
    });

    it('defaults to pages of MEMBERSHIP_PAGE_SIZE rows, and a bad page size falls back to it', async () => {
        for (const membershipPageSize of [undefined, 0, -1, 1.5]) {
            const table = membershipTable(rows);
            const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger(), membershipPageSize });
            await r.resolve(['team:ops']);
            expect(table.calls.map((c) => c.query.limit)).toEqual([MEMBERSHIP_PAGE_SIZE]);
        }
    });
});

describe('role: names the holders of that role in the emitting organization, and nobody without one', () => {
    it('reaches the holders in the emitting organization and none in another', async () => {
        const table = membershipTable(MEMBERS);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        expect(await r.resolve(['role:member'], { organizationId: 'org_a' })).toEqual(['u_member']);
        expect(await r.resolve(['role:member'], { organizationId: 'org_b' })).toEqual(['u_other_org']);
        expect(table.calls.map((c) => c.query.where)).toEqual([
            { role: 'member', organization_id: 'org_a' },
            { role: 'member', organization_id: 'org_b' },
        ]);
    });

    it('with no emitting organization: 0 recipients, a warning, and no sys_member read at all', async () => {
        const table = membershipTable(MEMBERS);
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => table.engine, logger: log.logger });
        expect(await r.resolve(['role:member'])).toEqual([]);
        expect(await r.resolve(['role:member'], { organizationId: '' })).toEqual([]);
        expect(table.calls).toHaveLength(0);
        expect(log.warns.filter((line) => line.includes("role 'member'") && line.includes('names no organization'))).toHaveLength(2);
    });

    it('the rest of an audience still resolves when role: names nobody', async () => {
        const table = membershipTable(MEMBERS);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        expect(await r.resolve(['role:member', 'user:u_direct', 'team:none'])).toEqual(['u_direct']);
        expect(table.calls.map((c) => c.object)).toEqual(['sys_team_member']);
    });
});

describe('an in-app message reaches members of its own organization only: a directly named recipient', () => {
    const DIRECTORY = [
        { object: 'sys_member', id: 'm1', organization_id: 'org_a', user_id: 'u_inside' },
        { object: 'sys_member', id: 'm2', organization_id: 'org_b', user_id: 'u_outside' },
        { object: 'sys_user', id: 'u_inside' },
        { object: 'sys_user', id: 'u_outside' },
    ];

    it('is reached when a member of the emitting organization, and dropped — said at warn — when a user outside it', async () => {
        const table = membershipTable(DIRECTORY);
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => table.engine, logger: log.logger });
        expect(await r.resolve(['u_outside', 'u_inside', 'user:u_outside'], { organizationId: 'org_a' })).toEqual(['u_inside']);
        expect(log.warns.filter((line) => line.includes("'u_outside'"))).toHaveLength(1);
    });

    it('an address no user holds is kept as named', async () => {
        const table = membershipTable(DIRECTORY);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        expect(await r.resolve(['+15550100', 'u_inside'], { organizationId: 'org_a' })).toEqual(['+15550100', 'u_inside']);
    });

    it('the membership read is filtered to the emitting organization and the ids named, under the system opt-in', async () => {
        const table = membershipTable(DIRECTORY);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        await r.resolve(['u_outside', 'u_inside'], { organizationId: 'org_a' });
        const memberRead = table.calls.find((c) => c.object === 'sys_member')!;
        expect(memberRead.query.where).toEqual({ organization_id: 'org_a', user_id: { $in: ['u_outside', 'u_inside'] } });
        expect(memberRead.query.fields).toEqual(['user_id']);
        expect(memberRead.options?.context?.isSystem).toBe(true);
    });

    it('a failed membership read reaches none of them, said at warn, and never throws', async () => {
        const data = fakeData({ throwOn: 'sys_member' });
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => data.engine, logger: log.logger });
        expect(await r.resolve(['u_inside', 'user:u_outside'], { organizationId: 'org_a' })).toEqual([]);
        expect(log.warns.some((line) => line.includes("organization 'org_a' could not be read"))).toBe(true);
    });

    it('with no emitting organization there is no organization to check against: named recipients pass, and nothing is read', async () => {
        const table = membershipTable(DIRECTORY);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        expect(await r.resolve(['u_outside', 'u_inside'])).toEqual(['u_outside', 'u_inside']);
        expect(table.calls).toEqual([]);
    });
});

describe('every recipient an emit resolves is a member of its organization, whatever spec produced it', () => {
    const DIRECTORY = [
        { object: 'sys_member', id: 'm1', organization_id: 'org_a', user_id: 'u_inside' },
        { object: 'sys_member', id: 'm2', organization_id: 'org_b', user_id: 'u_outside' },
        { object: 'sys_user', id: 'u_inside' },
        { object: 'sys_user', id: 'u_outside' },
        { object: 'sys_team', id: 'team_a', organization_id: 'org_a' },
        { object: 'sys_team', id: 'team_b', organization_id: 'org_b' },
        { object: 'sys_team_member', id: 'tm1', team_id: 'team_a', user_id: 'u_inside' },
        { object: 'sys_team_member', id: 'tm2', team_id: 'team_a', user_id: 'u_outside' },
        { object: 'sys_team_member', id: 'tm3', team_id: 'team_b', user_id: 'u_outside' },
    ];

    /**
     * {@link membershipTable} plus records an `owner_of:` audience reads, by
     * `object:id`, and the schemas a walled engine registers: `ticket` carries
     * the organization column, `bulletin` none of its own.
     */
    function directoryWithRecords(records: Record<string, Record<string, unknown>>) {
        const table = membershipTable(DIRECTORY);
        const reads: Array<{ object: string; query: any; options: any }> = [];
        const schemas: Record<string, unknown> = {
            ticket: { name: 'ticket', fields: { organization_id: { type: 'text' }, owner_id: { type: 'text' } } },
            bulletin: { name: 'bulletin', fields: { owner_id: { type: 'text' } } },
        };
        return {
            calls: table.calls,
            reads,
            engine: {
                ...table.engine,
                getSchema: (object: string) => schemas[object],
                async findOne(object: string, query: any, options: any) {
                    reads.push({ object, query, options });
                    const row = records[`${object}:${query?.where?.id}`];
                    if (!row) return null;
                    return Object.fromEntries((query?.fields ?? Object.keys(row)).map((f: string) => [f, row[f]]));
                },
            } as any,
        };
    }

    it('team: a team of the emitting organization reaches those of its members who are members of the organization', async () => {
        const table = membershipTable(DIRECTORY);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        expect(await r.resolve(['team:team_a'], { organizationId: 'org_a' })).toEqual(['u_inside']);
    });

    it('team: a team of another organization reaches nobody, exactly as a team that does not exist', async () => {
        const table = membershipTable(DIRECTORY);
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => table.engine, logger: log.logger });
        expect(await r.resolve(['team:team_b'], { organizationId: 'org_a' })).toEqual([]);
        expect(await r.resolve(['team:no_such_team'], { organizationId: 'org_a' })).toEqual([]);
        expect(log.warns).toEqual([]);
        // Neither reads a membership row: the team read answers first, in the emitting organization.
        expect(table.calls.filter((c) => c.object === 'sys_team_member')).toEqual([]);
        expect(table.calls.filter((c) => c.object === 'sys_team').map((c) => c.query.where)).toEqual([
            { id: 'team_b', organization_id: 'org_a' },
            { id: 'no_such_team', organization_id: 'org_a' },
        ]);
    });

    it('owner_of: a record of the emitting organization reaches its owner when a member', async () => {
        const data = directoryWithRecords({ 'ticket:t_a': { id: 't_a', organization_id: 'org_a', owner_id: 'u_inside' } });
        const r = new RecipientResolver({ getData: () => data.engine, logger: silentLogger() });
        expect(await r.resolve(['owner_of:ticket:t_a'], { organizationId: 'org_a' })).toEqual(['u_inside']);
        expect(await r.resolve([{ ownerOf: { object: 'ticket', id: 't_a' } }], { organizationId: 'org_a' })).toEqual(['u_inside']);
    });

    it('owner_of: a record of another organization reaches nobody, exactly as a record that does not exist', async () => {
        // Its owner is a member of BOTH organizations: only the record decides.
        const table = membershipTable([...DIRECTORY, { object: 'sys_member', id: 'm3', organization_id: 'org_a', user_id: 'u_outside' }]);
        const records: Record<string, Record<string, unknown>> = { 'ticket:t_b': { id: 't_b', organization_id: 'org_b', owner_id: 'u_outside' } };
        const engine = { ...directoryWithRecords(records).engine, find: table.engine.find };
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => engine, logger: log.logger });
        expect(await r.resolve(['owner_of:ticket:t_b'], { organizationId: 'org_a' })).toEqual([]);
        expect(await r.resolve([{ ownerOf: { object: 'ticket', id: 't_b' } }], { organizationId: 'org_a' })).toEqual([]);
        expect(await r.resolve(['owner_of:ticket:t_missing'], { organizationId: 'org_a' })).toEqual([]);
        expect(log.warns).toEqual([]);
        // The same record, from its own organization, reaches its owner.
        expect(await r.resolve(['owner_of:ticket:t_b'], { organizationId: 'org_b' })).toEqual(['u_outside']);
    });

    it('owner_of: the read is made in the emitting organization, projected to the id, the owner fields and the organization column', async () => {
        const data = directoryWithRecords({ 'ticket:t_a': { id: 't_a', organization_id: 'org_a', owner_id: 'u_inside', secret: 'x' } });
        const r = new RecipientResolver({ getData: () => data.engine, logger: silentLogger() });
        await r.resolve(['owner_of:ticket:t_a'], { organizationId: 'org_a' });
        expect(data.reads[0].options.context).toEqual({ isSystem: true, tenantId: 'org_a' });
        expect(data.reads[0].query.fields).toEqual(['id', 'owner_id', 'assigned_to', 'assignee_id', 'owner', 'assignee', 'organization_id']);
    });

    it('owner_of: an owner outside the emitting organization is not reached, on an object with no organization of its own', async () => {
        const data = directoryWithRecords({
            'bulletin:b1': { id: 'b1', owner_id: 'u_outside' },
            'bulletin:b2': { id: 'b2', owner_id: 'u_inside' },
        });
        const r = new RecipientResolver({ getData: () => data.engine, logger: silentLogger() });
        expect(await r.resolve(['owner_of:bulletin:b1'], { organizationId: 'org_a' })).toEqual([]);
        expect(await r.resolve(['owner_of:bulletin:b2'], { organizationId: 'org_a' })).toEqual(['u_inside']);
    });

    it('one audience mixing every spec reaches the members of the emitting organization alone', async () => {
        const data = directoryWithRecords({ 'bulletin:b1': { id: 'b1', owner_id: 'u_outside' } });
        const r = new RecipientResolver({ getData: () => data.engine, logger: silentLogger() });
        expect(await r.resolve(
            ['team:team_a', 'owner_of:bulletin:b1', 'u_outside', 'org:members'],
            { organizationId: 'org_a' },
        )).toEqual(['u_inside']);
    });

    it('a user read that fails after the membership read reaches none of the unconfirmed, said at warn, and never throws', async () => {
        const table = membershipTable(DIRECTORY);
        const engine = {
            ...table.engine,
            async find(object: string, query: any, options: any) {
                if (object === 'sys_user') throw new Error('locked');
                return table.engine.find(object, query, options);
            },
        };
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => engine, logger: log.logger });
        expect(await r.resolve(['u_outside', 'u_inside', 'u_unknown'], { organizationId: 'org_a' })).toEqual(['u_inside']);
        expect(log.warns.filter((line) => line.includes("2 recipient(s) are members of organization 'org_a' could not be read"))).toHaveLength(1);
    });

    it('an audience past one read\'s chunk is asked about in chunks of 100, every member reached and every outsider left out', async () => {
        const insiders = Array.from({ length: 130 }, (_, i) => `u_in_${String(i).padStart(3, '0')}`);
        const outsiders = Array.from({ length: 120 }, (_, i) => `u_out_${String(i).padStart(3, '0')}`);
        const table = membershipTable([
            ...insiders.map((id, i) => ({ object: 'sys_member', id: `mi${i}`, organization_id: 'org_a', user_id: id })),
            ...outsiders.map((id, i) => ({ object: 'sys_member', id: `mo${i}`, organization_id: 'org_b', user_id: id })),
            ...[...insiders, ...outsiders].map((id) => ({ object: 'sys_user', id })),
        ]);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        const audience = insiders.flatMap((id, i) => (i < outsiders.length ? [id, outsiders[i]] : [id]));
        expect(await r.resolve(audience, { organizationId: 'org_a' })).toEqual(insiders);
        const memberReads = table.calls.filter((c) => c.object === 'sys_member');
        const userReads = table.calls.filter((c) => c.object === 'sys_user');
        expect(memberReads.map((c) => c.query.where.user_id.$in.length)).toEqual([100, 100, 50]);
        expect(memberReads.map((c) => c.query.limit)).toEqual([100, 100, 50]);
        expect(userReads.map((c) => c.query.where.id.$in.length)).toEqual([100, 20]);
    });
});

/**
 * [#41102] A read that answers with no result set is a FAILED read, never a
 * read of no rows. The CI miss this card opened on dropped a member's inbox
 * message with "not members of the emitting organization"; whatever its cause,
 * a membership read that did not answer must never produce that sentence, and
 * must never let anyone through.
 */
describe('[#41102] a read that returns no result set is a failed read, never "no rows"', () => {
    const DIRECTORY = [
        { object: 'sys_member', id: 'm1', organization_id: 'org_a', user_id: 'u_inside' },
        { object: 'sys_member', id: 'm2', organization_id: 'org_b', user_id: 'u_outside' },
        { object: 'sys_user', id: 'u_inside' },
        { object: 'sys_user', id: 'u_outside' },
        { object: 'sys_team', id: 'team_a', organization_id: 'org_a' },
        { object: 'sys_team_member', id: 'tm1', team_id: 'team_a', user_id: 'u_inside' },
    ];

    /** {@link membershipTable}, except that `object`'s reads answer `answer` instead of rows. */
    function noResultSetOn(object: string, answer: unknown) {
        const table = membershipTable(DIRECTORY);
        return {
            calls: table.calls,
            engine: {
                ...table.engine,
                async find(o: string, query: any, options: any) {
                    if (o === object) {
                        table.calls.push({ object: o, query, options });
                        return answer;
                    }
                    return table.engine.find(o, query, options);
                },
            } as any,
        };
    }

    for (const answer of [undefined, null, { records: [{ user_id: 'u_inside' }] }]) {
        const label = answer === undefined ? 'undefined' : JSON.stringify(answer);
        it(`the membership read answering ${label}: the member is not called an outsider; the read is said to have failed`, async () => {
            const data = noResultSetOn('sys_member', answer);
            const log = recordingLogger();
            const r = new RecipientResolver({ getData: () => data.engine, logger: log.logger });
            // Nobody is reached on an unreadable membership: a read that did not answer never widens who is reached.
            expect(await r.resolve(['u_inside'], { organizationId: 'org_a' })).toEqual([]);
            expect(log.warns.some((l) => l.includes('are not members of the emitting organization'))).toBe(false);
            const failed = log.warns.filter((l) => l.includes("1 recipient(s) are members of organization 'org_a' could not be read"));
            expect(failed).toHaveLength(1);
            expect(failed[0]).toContain("the 'sys_member' read returned no result set");
            // The user read is not asked: the membership read failed first.
            expect(data.calls.filter((c) => c.object === 'sys_user')).toEqual([]);
        });
    }

    it('control: the same member, on a membership read that answers, is reached', async () => {
        const table = membershipTable(DIRECTORY);
        const r = new RecipientResolver({ getData: () => table.engine, logger: silentLogger() });
        expect(await r.resolve(['u_inside'], { organizationId: 'org_a' })).toEqual(['u_inside']);
    });

    it('the user read answering no result set lets no unconfirmed id through as "no user"', async () => {
        const data = noResultSetOn('sys_user', undefined);
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => data.engine, logger: log.logger });
        // u_outside is no member of org_a; read as "no user" it would pass as an address.
        expect(await r.resolve(['u_outside', 'u_inside'], { organizationId: 'org_a' })).toEqual(['u_inside']);
        expect(log.warns.some((l) => l.includes("the 'sys_user' read returned no result set"))).toBe(true);
    });

    it('org:members and role: on a page with no result set: 0 recipients, said as a failed lookup', async () => {
        const data = noResultSetOn('sys_member', undefined);
        const log = recordingLogger();
        const r = new RecipientResolver({ getData: () => data.engine, logger: log.logger });
        expect(await r.resolve(['org:members'], { organizationId: 'org_a' })).toEqual([]);
        expect(await r.resolve(['role:member'], { organizationId: 'org_a' })).toEqual([]);
        expect(log.warns.filter((l) => l.includes("the 'sys_member' read returned no result set"))).toHaveLength(2);
        expect(log.infos.some((l) => l.includes('resolved 0 member(s)'))).toBe(false);
    });

    it('team: a team read or a team membership page with no result set is a failed lookup, not an empty team', async () => {
        for (const object of ['sys_team', 'sys_team_member']) {
            const data = noResultSetOn(object, undefined);
            const log = recordingLogger();
            const r = new RecipientResolver({ getData: () => data.engine, logger: log.logger });
            expect(await r.resolve(['team:team_a'], { organizationId: 'org_a' })).toEqual([]);
            expect(log.warns.filter((l) => l.includes(`the '${object}' read returned no result set`))).toHaveLength(1);
        }
    });
});

describe('queue: and queue_of: — the members of an ownership queue (ADR-0142)', () => {
    /** The `ownership-queue` service as the resolver reads it: members by queue name, each call recorded. */
    function queueService(members: Record<string, string[] | Error>) {
        const calls: unknown[][] = [];
        const service: QueueMemberSource = {
            async expandMembers(...args) {
                calls.push(args);
                const answer = members[args[0]] ?? [];
                if (answer instanceof Error) throw answer;
                return answer;
            },
        };
        return { calls, service };
    }

    /** `lead` carries the platform's queue column; `ledger` is kept by the organization and declares its own `queue` field. */
    const SCHEMAS: Record<string, unknown> = {
        lead: { name: 'lead', fields: { name: { type: 'text' } } },
        ledger: { name: 'ledger', ownership: 'org', fields: { queue: { type: 'text', label: 'Line' } } },
    };
    const RECORDS: Record<string, Record<string, unknown>> = {
        'lead:parked': { id: 'parked', organization_id: 'org_a', owner_id: null, queue: 'lead_intake' },
        'lead:owned': { id: 'owned', organization_id: 'org_a', owner_id: 'u_rep', queue: null },
        'lead:claimed': { id: 'claimed', organization_id: 'org_a', owner_id: 'u_rep', queue: 'lead_intake' },
        'lead:elsewhere': { id: 'elsewhere', organization_id: 'org_b', owner_id: null, queue: 'lead_intake' },
        'ledger:l1': { id: 'l1', organization_id: 'org_a', queue: 'lead_intake' },
    };

    /** `u_out` is a user, and no member of org_a. */
    const DIRECTORY: Record<string, Array<Record<string, unknown>>> = {
        sys_user: [{ id: 'u_a' }, { id: 'u_b' }, { id: 'u_out' }],
        sys_member: [{ user_id: 'u_a' }, { user_id: 'u_b' }],
    };

    /** A resolver over that directory. */
    function build(members: Record<string, string[] | Error> | null, opts: { failRecord?: boolean; memberships?: 'no rows' | 'no object' | 'fails' } = {}) {
        const warns: string[] = [];
        const reads: any[] = [];
        const engine = {
            getSchema: (object: string) => SCHEMAS[object],
            async find(object: string, query: any) {
                if (object === 'sys_member' && opts.memberships === 'fails') throw new Error('locked');
                if (object === 'sys_member' && opts.memberships === 'no object') throw new Error('no such table: sys_member');
                const where = Object.entries(query?.where ?? {}).filter(([key]) => key !== 'organization_id');
                const table = object === 'sys_member' && opts.memberships === 'no rows' ? [] : DIRECTORY[object] ?? [];
                const rows = table.filter((row) => where.every(([key, want]: [string, any]) =>
                    want?.$in ? want.$in.includes(row[key]) : row[key] === want));
                return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
            },
            async findOne(object: string, query: any) {
                assertEngineFindOnePredicate(object, query);
                reads.push({ object, fields: query.fields });
                if (opts.failRecord) throw new Error('locked');
                return RECORDS[`${object}:${query.where.id}`] ?? null;
            },
        } as any;
        const queues = members && queueService(members);
        const resolver = new RecipientResolver({
            getData: () => engine,
            ...(queues ? { getOwnershipQueues: () => queues.service } : {}),
            logger: { warn: (m: unknown) => { warns.push(String(m)); } },
        });
        return { resolver, warns, reads, calls: queues?.calls ?? [] };
    }
    const IN_A = { organizationId: 'org_a' };

    it('queue: names the members the service answers, read as an approver slate reads them, and no one outside the organization', async () => {
        const { resolver, warns, calls } = build({ lead_intake: ['u_a', 'u_b', 'u_out'] });
        expect(await resolver.resolve(['queue:lead_intake', 'u_a'], IN_A)).toEqual(['u_a', 'u_b']);
        expect(calls).toEqual([['lead_intake', 'org_a', { purpose: 'addressing', onFailedRead: 'refuse' }]]);
        expect(warns).toHaveLength(1);
        expect(warns[0]).toContain("'u_out'");
    });

    it('queue: a member row that names no person, by an address or an unknown id, is no recipient and is logged', async () => {
        const { resolver, warns } = build({ lead_intake: ['u_a', 'desk@example.com', 'u_deleted'], text_only: ['desk@example.com'] });
        expect(await resolver.resolve('queue:lead_intake', IN_A)).toEqual(['u_a']);
        expect(warns).toHaveLength(1);
        expect(warns[0]).toContain("('desk@example.com', 'u_deleted')");
        // A position, team or unit row can name the person too, so a user row is one cause of several.
        expect(warns[0]).toContain('any kind of member row');
        expect(await resolver.resolve('queue:text_only', IN_A)).toEqual([]);
        expect(warns).toHaveLength(2);
    });

    it('queue: a deployment that keeps no memberships still reaches the users in a queue, and only them', async () => {
        for (const keeps of ['no rows', 'no object'] as const) {
            const { resolver, warns } = build({ lead_intake: ['u_a', 'u_b', 'desk@example.com', 'u_deleted'] }, { memberships: keeps });
            expect(await resolver.resolve('queue:lead_intake', IN_A), keeps).toEqual(['u_a', 'u_b']);
            expect(warns).toHaveLength(1);
        }
    });

    it('queue: a membership read that fails confirms nobody, and is not logged as "no members"', async () => {
        const { resolver, warns } = build({ lead_intake: ['u_a'] }, { memberships: 'fails' });
        expect(await resolver.resolve('queue:lead_intake', IN_A)).toEqual([]);
        expect(warns).toHaveLength(1);
        expect(warns[0]).toContain('could not be read');
    });

    it('queue: is read from the package the audience was written in; the queue of a record is not', async () => {
        const { resolver, calls } = build({ lead_intake: ['u_a'] });
        await resolver.resolve(['queue:lead_intake', 'queue_of:lead:parked'], { ...IN_A, callerPackageId: 'com.acme.crm' });
        expect(calls.map((c) => (c[2] as { callerPackageId?: string }).callerPackageId)).toEqual(['com.acme.crm', undefined]);
    });

    it('an empty queue is 0 recipients, and a failed membership read is said as one, not as an empty queue', async () => {
        const { resolver, warns } = build({ quiet: [], broken: new Error('sys_queue_member is locked') });
        expect(await resolver.resolve(['queue:quiet'], IN_A)).toEqual([]);
        expect(await resolver.resolve(['queue:broken'], IN_A)).toEqual([]);
        expect(warns).toHaveLength(2);
        expect(warns[0]).toContain("queue 'quiet' has no members");
        expect(warns[1]).toContain("'broken' could not be read (sys_queue_member is locked)");
        expect(warns[1]).not.toContain('no members');
    });

    it('a name that is no one queue is said as that, not as a failed read', async () => {
        const refused = (reason: 'ambiguous-in-environment' | 'outside-closure') => new PackageScopedNameRefusedError({
            status: 'refused', reason, type: 'queue', name: 'desk', callerPackageId: null, candidates: [], message: 'held by a and b',
        });
        const { resolver, warns } = build({ both: refused('ambiguous-in-environment'), far: refused('outside-closure') });
        expect(await resolver.resolve(['queue:both', 'queue:far'], IN_A)).toEqual([]);
        expect(warns).toEqual([
            expect.stringContaining("the queue name 'both' is ambiguous"),
            expect.stringContaining("queue 'far' is out of reach"),
        ]);
        expect(warns.join()).not.toContain('could not be read');
    });

    it('with no ownership-queue service, or no emitting organization, a queue names nobody and never reads as a user id', async () => {
        const without = build(null);
        expect(await without.resolver.resolve(['queue:lead_intake', 'queue_of:lead:parked'], IN_A)).toEqual([]);
        expect(without.warns.filter((w) => w.includes('no ownership-queue service is registered'))).toHaveLength(2);

        const { resolver, warns, calls } = build({ lead_intake: ['u_a'] });
        expect(await resolver.resolve(['queue:lead_intake', 'queue_of:lead:parked'])).toEqual([]);
        expect(calls).toEqual([]);
        expect(warns.filter((w) => w.includes('names no organization'))).toHaveLength(2);
    });

    it('queue_of: names the members of the queue a parked record sits in, reading its owner, its queue and its organization only', async () => {
        const { resolver, reads, warns } = build({ lead_intake: ['u_a', 'u_b'] });
        expect(await resolver.resolve(['queue_of:lead:parked'], IN_A)).toEqual(['u_a', 'u_b']);
        expect(reads).toEqual([{ object: 'lead', fields: ['id', 'owner_id', 'queue'] }]);
        expect(warns).toEqual([]);
    });

    it('queue_of: a record with an owner, whatever home queue it keeps, a missing one, and one with no queue are an empty answer', async () => {
        const { resolver, calls } = build({ lead_intake: ['u_a'] });
        for (const id of ['owned', 'claimed', 'no_such_record']) {
            expect(await resolver.resolve([`queue_of:lead:${id}`], IN_A), id).toEqual([]);
        }
        expect(calls).toEqual([]);
    });

    it('queue_of: an object without the platform queue column is said, and a field an author named queue is not read as one', async () => {
        const { resolver, warns, reads, calls } = build({ lead_intake: ['u_a'] });
        expect(await resolver.resolve(['queue_of:ledger:l1'], IN_A)).toEqual([]);
        expect(warns).toEqual([expect.stringContaining("a record of 'ledger' sits in no ownership queue")]);
        expect([...reads, ...calls]).toEqual([]);
    });

    it('queue_of: a failed record read is said as one; a selector that names nothing is skipped', async () => {
        const failing = build({ lead_intake: ['u_a'] }, { failRecord: true });
        expect(await failing.resolver.resolve(['queue_of:lead:parked'], IN_A)).toEqual([]);
        expect(failing.warns).toEqual([expect.stringContaining("queue_of 'lead:parked' lookup failed (locked)")]);

        const { resolver, warns, calls } = build({});
        expect(await resolver.resolve(['queue:', 'queue_of:noseparator'], IN_A)).toEqual([]);
        expect(warns).toHaveLength(2);
        expect(calls).toEqual([]);
    });
});
