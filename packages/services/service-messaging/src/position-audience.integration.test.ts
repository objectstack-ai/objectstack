// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `position:NAME` names the people who hold that position now in the emitting
 * organization: over a real `ObjectQL` on `SqlDriver` (better-sqlite3), with
 * the platform's own user and member objects, and the columns of its position
 * assignment the audience reads (that object belongs to a plugin).
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysUser } from '@objectstack/platform-objects';
import { RecipientResolver } from './recipient-resolver.js';

const SYS_USER_POSITION = {
    name: 'sys_user_position', label: 'User position', isSystem: true,
    fields: {
        user_id: { type: 'text', label: 'User' },
        position: { type: 'text', label: 'Position' },
        valid_from: { type: 'datetime', label: 'Valid from' },
        valid_until: { type: 'datetime', label: 'Valid until' },
    },
};
const IN_A = { organizationId: 'org_a' };
const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();

let engine: ObjectQL | undefined;
afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
});

interface World {
    /** `[user, role]` of the members of org_a. */
    members?: ReadonlyArray<readonly [string, string]>;
    /** Columns of each assignment of `finance_approver`, in org_a unless it says otherwise. */
    assignments?: ReadonlyArray<Record<string, unknown>>;
    bans?: Readonly<Record<string, Record<string, unknown>>>;
    withoutPositions?: boolean;
    pageSize?: number;
    /** An object whose every read fails. */
    failing?: string;
}

async function world(w: World) {
    const ql = new ObjectQL();
    engine = ql;
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    ql.registerDriver(driver, true);
    await ql.init();
    for (const def of [
        { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } },
        SysUser, SysMember, ...(w.withoutPositions ? [] : [SYS_USER_POSITION]),
    ]) ql.registry.registerObject(def as any, '@objectstack/platform-objects');
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'single');
    const knex = (driver as any).knex;
    // The organization column was nullable before a row had to name one.
    if (!w.withoutPositions) await knex.schema.alterTable('sys_user_position', (t: any) => t.setNullable('organization_id'));
    // Written below the engine: what the resolver reads is under test, not who may write it.
    const put = (table: string, row: Record<string, unknown>) => knex(table).insert(row);
    const people = new Set([...(w.members ?? []).map(([u]) => u), ...(w.assignments ?? []).map((a) => String(a.user_id))]);
    for (const id of people) await put('sys_user', { id, name: id, email: `${id}@example.test`, ...(w.bans?.[id] ?? {}) });
    for (const [user_id, role] of w.members ?? []) await put('sys_member', { id: `m_${user_id}`, user_id, organization_id: 'org_a', role });
    let n = 0;
    for (const a of w.assignments ?? []) {
        await put('sys_user_position', { id: `p_${String(++n).padStart(4, '0')}`, position: 'finance_approver', organization_id: 'org_a', ...a });
    }
    const warnings: string[] = [];
    const data = new Proxy(ql as any, {
        get(target, key) {
            if (key !== 'find') return typeof target[key] === 'function' ? target[key].bind(target) : target[key];
            return async (object: string, ...rest: unknown[]) => {
                if (object === w.failing) throw new Error('store down');
                return target.find(object, ...rest);
            };
        },
    });
    const resolver = new RecipientResolver({
        getData: () => data,
        logger: { warn: (m) => { warnings.push(String(m)); } },
        ...(w.pageSize ? { membershipPageSize: w.pageSize } : {}),
    });
    return { resolver, warnings };
}

const members = (...ids: string[]) => ids.map((id) => [id, 'member'] as const);

describe('position:NAME, the people who hold a position now in the emitting organization', () => {
    it('reaches a holder whose assignment is valid now, once, and nobody who does not hold it', async () => {
        const { resolver, warnings } = await world({
            members: members('u_open', 'u_window', 'u_other'),
            assignments: [
                { user_id: 'u_open' },
                { user_id: 'u_window', valid_from: at(-1), valid_until: at(1) },
                { user_id: 'u_other', position: 'finance_approver_lead' },
            ],
        });
        expect(await resolver.resolve(['position:finance_approver', 'u_open'], IN_A)).toEqual(['u_open', 'u_window']);
        expect(warnings).toEqual([]);
    });

    it('leaves out an assignment that ended or has not begun, a banned holder, and one who left the organization', async () => {
        const { resolver, warnings } = await world({
            members: members('u_now', 'u_ended', 'u_later', 'u_banned', 'u_freed'),
            assignments: [
                { user_id: 'u_now' },
                { user_id: 'u_ended', valid_until: at(-1) },
                { user_id: 'u_later', valid_from: at(1) },
                { user_id: 'u_banned' },
                { user_id: 'u_freed' },
                { user_id: 'u_left' },
            ],
            bans: { u_banned: { banned: 1 }, u_freed: { banned: 1, ban_expires: at(-1) } },
        });
        expect(await resolver.resolve('position:finance_approver', IN_A)).toEqual(['u_now', 'u_freed']);
        expect(warnings).toEqual([expect.stringContaining("'u_left'")]);
    });

    it('reads the emitting organization only: neither another organization\'s assignment nor one that names none', async () => {
        const { resolver } = await world({
            members: members('u_here', 'u_there', 'u_none'),
            assignments: [
                { user_id: 'u_here' },
                { user_id: 'u_there', organization_id: 'org_b' },
                { user_id: 'u_none', organization_id: null },
            ],
        });
        expect(await resolver.resolve('position:finance_approver', IN_A)).toEqual(['u_here']);
    });

    it('reaches the members whose membership level carries the name, as a queue of that position does', async () => {
        const { resolver } = await world({
            members: [['u_level', 'member,finance_approver'], ['u_longer', 'finance_approver_lead']],
            assignments: [],
        });
        expect(await resolver.resolve('position:finance_approver', IN_A)).toEqual(['u_level']);
    });

    it('reads every page of a large position', async () => {
        const ids = Array.from({ length: 7 }, (_, i) => `u_${i}`);
        const { resolver } = await world({ members: members(...ids), assignments: ids.map((user_id) => ({ user_id })), pageSize: 3 });
        expect(await resolver.resolve('position:finance_approver', IN_A)).toEqual(ids);
    });

    it('a position nobody holds, and a name no position has, reach nobody and are named in the log', async () => {
        const { resolver, warnings } = await world({ members: members('u_a'), assignments: [] });
        expect(await resolver.resolve(['position:finance_approver', 'position:typo'], IN_A)).toEqual([]);
        expect(warnings).toEqual([
            expect.stringContaining("nobody holds position 'finance_approver' in organization 'org_a' now"),
            expect.stringContaining("nobody holds position 'typo'"),
        ]);
    });

    it('with no emitting organization, or no name, it names nobody and never reads as a user id', async () => {
        const { resolver, warnings } = await world({ members: members('u_a'), assignments: [{ user_id: 'u_a' }] });
        expect(await resolver.resolve('position:finance_approver')).toEqual([]);
        expect(await resolver.resolve('position:', IN_A)).toEqual([]);
        expect(warnings).toEqual([expect.stringContaining('names no organization'), expect.stringContaining('names no position')]);
    });

    for (const failing of ['sys_user_position', 'sys_member', 'sys_user']) {
        it(`a failed read of ${failing} reaches nobody and is said as one, never as a position nobody holds`, async () => {
            const { resolver, warnings } = await world({ members: members('u_a'), assignments: [{ user_id: 'u_a' }], failing });
            expect(await resolver.resolve('position:finance_approver', IN_A)).toEqual([]);
            expect(warnings).toEqual([expect.stringContaining('could not be read (store down)')]);
        });
    }

    it('a deployment without position assignments still answers by membership level', async () => {
        const { resolver } = await world({ members: [['u_level', 'finance_approver']], withoutPositions: true });
        expect(await resolver.resolve('position:finance_approver', IN_A)).toEqual(['u_level']);
    });
});
