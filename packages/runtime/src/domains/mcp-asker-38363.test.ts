// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38363] Who is signed in, as the HTTP MCP bridge resolves it for
 * `get_current_user`.
 *
 * Pinned here:
 * - {@link resolveCallerIdentity}, the one resolver: each caller gets their own
 *   user, organization and primary business unit chain up to the root; a unit
 *   the reader does not return (the caller may not read it) is absent, never
 *   named, and the chain ends below it with a note; a deployment with no
 *   business units answers the user and organization; a masked primary-unit
 *   field and an empty one answer differently; a looping or runaway parent
 *   chain is bounded; a connection with no user reads nothing.
 * - The bridge member: every read is a `findData` by id through the caller's
 *   own `ExecutionContext` (never a system context), and a refused read is a
 *   fact left out, not a failed tool call.
 *
 * The real permission path (a member who may not read a parent unit) is
 * measured through the live `/mcp` route in the PR's verification section; the
 * tool layer on the MCP side is pinned in `packages/mcp/src/mcp-asker-38363.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';
import {
    CALLER_UNIT_CHAIN_MAX_DEPTH,
    buildMcpBridge,
    resolveCallerIdentity,
    type CallerRecordReader,
} from './mcp.js';

type Rows = Record<string, Record<string, Record<string, unknown>>>;

/** A tenant: two companies under one group, a sibling the second user cannot see. */
const TREE: Rows = {
    sys_user: {
        u_ada: { id: 'u_ada', name: 'Ada', primary_business_unit_id: 'bu_west' },
        u_lin: { id: 'u_lin', name: 'Lin', primary_business_unit_id: 'bu_fin' },
        u_none: { id: 'u_none', name: 'Nobody', primary_business_unit_id: null },
    },
    sys_organization: { org_1: { id: 'org_1', name: 'Acme Group' } },
    sys_business_unit: {
        bu_group: { id: 'bu_group', name: 'Acme Group', kind: 'company', parent_business_unit_id: null },
        bu_ops: { id: 'bu_ops', name: 'Field Operations', kind: 'division', parent_business_unit_id: 'bu_group' },
        bu_west: { id: 'bu_west', name: 'West Coast', kind: 'office', parent_business_unit_id: 'bu_ops' },
        bu_fin: { id: 'bu_fin', name: 'HQ Finance', kind: 'department', parent_business_unit_id: 'bu_group' },
    },
};

/** A reader over `rows` that answers only the ids `hidden` does not name, recording each read. */
function readerOver(rows: Rows, hidden: ReadonlySet<string> = new Set()) {
    const reads: Array<{ object: string; id: string; fields: readonly string[] }> = [];
    const read: CallerRecordReader = async (object, id, fields) => {
        reads.push({ object, id, fields });
        if (hidden.has(id)) return undefined;
        const row = rows[object]?.[id];
        return row ? { ...row } : undefined;
    };
    return { read, reads };
}

describe('[#38363] resolveCallerIdentity — the caller\'s own facts', () => {
    it('two users in different units each get their own user, organization and unit chain up to the root', async () => {
        const { read } = readerOver(TREE);
        const ada = await resolveCallerIdentity({ userId: 'u_ada', tenantId: 'org_1' }, read);
        const lin = await resolveCallerIdentity({ userId: 'u_lin', tenantId: 'org_1' }, read);

        expect(ada).toEqual({
            user: { id: 'u_ada', name: 'Ada' },
            organization: { id: 'org_1', name: 'Acme Group' },
            businessUnits: [
                { id: 'bu_west', name: 'West Coast', kind: 'office' },
                { id: 'bu_ops', name: 'Field Operations', kind: 'division' },
                { id: 'bu_group', name: 'Acme Group', kind: 'company' },
            ],
        });
        expect(lin).toEqual({
            user: { id: 'u_lin', name: 'Lin' },
            organization: { id: 'org_1', name: 'Acme Group' },
            businessUnits: [
                { id: 'bu_fin', name: 'HQ Finance', kind: 'department' },
                { id: 'bu_group', name: 'Acme Group', kind: 'company' },
            ],
        });
    });

    it('reads only the caller\'s own user row and the units on their own chain', async () => {
        const { read, reads } = readerOver(TREE);
        await resolveCallerIdentity({ userId: 'u_lin', tenantId: 'org_1' }, read);
        expect(reads.map((r) => `${r.object}:${r.id}`)).toEqual([
            'sys_user:u_lin', 'sys_organization:org_1', 'sys_business_unit:bu_fin', 'sys_business_unit:bu_group',
        ]);
    });

    it('a parent unit the caller may not read is absent, not named, and the chain ends below it', async () => {
        const { read } = readerOver(TREE, new Set(['bu_ops']));
        const ada = await resolveCallerIdentity({ userId: 'u_ada', tenantId: 'org_1' }, read);
        expect(ada.businessUnits).toEqual([{ id: 'bu_west', name: 'West Coast', kind: 'office' }]);
        expect(ada.businessUnitNote).toBe('The chain ends here: the next unit up is not readable with your permissions.');
        const text = JSON.stringify(ada);
        expect(text).not.toContain('bu_ops');
        expect(text).not.toContain('Field Operations');
        // The root above the hidden unit is not reached either: its link is on the hidden row.
        expect(text).not.toContain('bu_group');
    });

    it('a parent link masked off a readable unit is not readable, never the top of the tree', async () => {
        const masked: Rows = {
            ...TREE,
            sys_business_unit: {
                ...TREE.sys_business_unit,
                bu_west: { id: 'bu_west', name: 'West Coast', kind: 'office' },
            },
        };
        const { read, reads } = readerOver(masked);
        const ada = await resolveCallerIdentity({ userId: 'u_ada', tenantId: 'org_1' }, read);
        expect(ada.businessUnits).toEqual([{ id: 'bu_west', name: 'West Coast', kind: 'office' }]);
        expect(ada.businessUnitNote).toBe('The chain ends here: the next unit up is not readable with your permissions.');
        expect(reads.filter((r) => r.object === 'sys_business_unit')).toHaveLength(1);
        // The control: a present, empty link is the top, with no note.
        const lin = await resolveCallerIdentity({ userId: 'u_lin', tenantId: 'org_1' }, read);
        expect(lin.businessUnits?.map((u) => u.id)).toEqual(['bu_fin', 'bu_group']);
        expect(lin.businessUnitNote).toBeUndefined();
    });

    it('a primary unit the caller may not read leaves no unit and says so', async () => {
        const { read } = readerOver(TREE, new Set(['bu_west']));
        const ada = await resolveCallerIdentity({ userId: 'u_ada', tenantId: 'org_1' }, read);
        expect(ada.businessUnits).toBeUndefined();
        expect(ada.businessUnitNote).toBe('Your primary business unit is not readable with your permissions.');
        expect(JSON.stringify(ada)).not.toContain('West Coast');
    });

    it('a refusal that arrives as a throw is a fact left out, not a failed answer', async () => {
        const read: CallerRecordReader = async (object, id) => {
            if (object === 'sys_business_unit' && id === 'bu_ops') {
                throw Object.assign(new Error('denied'), { code: 'PERMISSION_DENIED', status: 403 });
            }
            return TREE[object]?.[id];
        };
        const ada = await resolveCallerIdentity({ userId: 'u_ada', tenantId: 'org_1' }, read);
        expect(ada.businessUnits?.map((u) => u.id)).toEqual(['bu_west']);
        expect(ada.businessUnitNote).toContain('not readable');
    });

    it('a throw that is not a refusal (a driver fault) is not read as a permission limit: it fails the answer', async () => {
        for (const fault of [
            Object.assign(new Error('connection reset'), { code: 'INTERNAL_ERROR', status: 500 }),
            new Error('socket hang up'),
        ]) {
            const read: CallerRecordReader = async (object, id) => {
                if (object === 'sys_business_unit' && id === 'bu_ops') throw fault;
                return TREE[object]?.[id];
            };
            await expect(resolveCallerIdentity({ userId: 'u_ada', tenantId: 'org_1' }, read)).rejects.toBe(fault);
        }
    });

    it('a deployment with no business units answers the user and the organization', async () => {
        const noUnits: Rows = {
            sys_user: { u1: { id: 'u1', name: 'Solo', primary_business_unit_id: null } },
            sys_organization: { org_1: { id: 'org_1', name: 'Solo Org' } },
        };
        const { read, reads } = readerOver(noUnits);
        const out = await resolveCallerIdentity({ userId: 'u1', tenantId: 'org_1' }, read);
        expect(out).toEqual({
            user: { id: 'u1', name: 'Solo' },
            organization: { id: 'org_1', name: 'Solo Org' },
            businessUnitNote: 'No primary business unit is recorded for you.',
        });
        expect(reads.some((r) => r.object === 'sys_business_unit')).toBe(false);
    });

    it('a masked primary-unit field is not readable; an empty one is not recorded', async () => {
        const masked: Rows = { sys_user: { u1: { id: 'u1', name: 'Masked' } } };
        const outMasked = await resolveCallerIdentity({ userId: 'u1' }, readerOver(masked).read);
        expect(outMasked.businessUnitNote).toBe('Your primary business unit is not readable with your permissions.');
        const outEmpty = await resolveCallerIdentity({ userId: 'u_none' }, readerOver(TREE).read);
        expect(outEmpty.businessUnitNote).toBe('No primary business unit is recorded for you.');
    });

    it('no active organization: no organization key; an unreadable user row keeps the id alone', async () => {
        const out = await resolveCallerIdentity({ userId: 'ghost' }, readerOver(TREE).read);
        expect(out).toEqual({
            user: { id: 'ghost' },
            businessUnitNote: 'Your primary business unit is not readable with your permissions.',
        });
    });

    it('a parent chain that loops stops at the loop', async () => {
        const loop: Rows = {
            sys_user: { u1: { id: 'u1', primary_business_unit_id: 'a' } },
            sys_business_unit: {
                a: { id: 'a', name: 'A', parent_business_unit_id: 'b' },
                b: { id: 'b', name: 'B', parent_business_unit_id: 'a' },
            },
        };
        const { read, reads } = readerOver(loop);
        const out = await resolveCallerIdentity({ userId: 'u1' }, read);
        expect(out.businessUnits?.map((u) => u.id)).toEqual(['a', 'b']);
        expect(out.businessUnitNote).toContain('loop');
        expect(reads.filter((r) => r.object === 'sys_business_unit')).toHaveLength(2);
    });

    it('a chain deeper than the cap is cut at the cap', async () => {
        const deep: Rows = { sys_user: { u1: { id: 'u1', primary_business_unit_id: 'n0' } }, sys_business_unit: {} };
        for (let i = 0; i < CALLER_UNIT_CHAIN_MAX_DEPTH + 10; i++) {
            deep.sys_business_unit[`n${i}`] = { id: `n${i}`, parent_business_unit_id: `n${i + 1}` };
        }
        const { read, reads } = readerOver(deep);
        const out = await resolveCallerIdentity({ userId: 'u1' }, read);
        expect(out.businessUnits).toHaveLength(CALLER_UNIT_CHAIN_MAX_DEPTH);
        expect(out.businessUnitNote).toContain(`${CALLER_UNIT_CHAIN_MAX_DEPTH} units`);
        expect(reads.filter((r) => r.object === 'sys_business_unit')).toHaveLength(CALLER_UNIT_CHAIN_MAX_DEPTH);
    });

    it('a connection with no user reads nothing', async () => {
        const { read, reads } = readerOver(TREE);
        const out = await resolveCallerIdentity({ tenantId: 'org_1' }, read);
        expect(out.user).toBeUndefined();
        expect(out.businessUnitNote).toContain('not signed in as a user');
        expect(reads).toEqual([]);
    });
});

describe('[#38363] the HTTP bridge\'s currentUser member', () => {
    function harness(ec: Record<string, unknown>, findData: (req: any) => Promise<unknown>) {
        const protocol = { findData: vi.fn(findData) };
        const services: Record<string, unknown> = { protocol };
        const kernel: any = { context: { getService: (n: string) => services[n] ?? null } };
        const ctx: any = {
            request: { method: 'POST', url: '/api/v1/mcp', headers: { host: 'acme.test' } },
            environmentId: 'platform',
            executionContext: ec,
        };
        const deps = (new HttpDispatcher(kernel) as any).domainDeps;
        return { bridge: buildMcpBridge(deps, ctx), protocol };
    }

    it('reads every fact by id through the caller\'s own ExecutionContext, never a system one', async () => {
        const ec = { userId: 'u_ada', tenantId: 'org_1', positions: [], permissions: [] };
        const { bridge, protocol } = harness(ec, async (req) => {
            const id = req.query?.where?.id;
            const row = TREE[req.object]?.[id];
            return { object: req.object, records: row ? [row] : [] };
        });
        const out = await bridge.currentUser();
        expect(out.businessUnits.map((u: any) => u.id)).toEqual(['bu_west', 'bu_ops', 'bu_group']);
        expect(protocol.findData).toHaveBeenCalledTimes(5);
        for (const [req] of protocol.findData.mock.calls) {
            expect(req.context).toBe(ec);
            expect(req.context.isSystem).toBeUndefined();
            expect(req.query.limit).toBe(1);
            expect(Object.keys(req.query.where)).toEqual(['id']);
        }
    });

    it('a read the data door refuses leaves that fact out and the tool answers', async () => {
        const ec = { userId: 'u_ada', tenantId: 'org_1', positions: [], permissions: [] };
        const { bridge } = harness(ec, async (req) => {
            if (req.object === 'sys_business_unit') {
                throw Object.assign(new Error('Permission denied'), { code: 'PERMISSION_DENIED', statusCode: 403 });
            }
            const row = TREE[req.object]?.[req.query?.where?.id];
            return { object: req.object, records: row ? [row] : [] };
        });
        const out = await bridge.currentUser();
        expect(out).toEqual({
            user: { id: 'u_ada', name: 'Ada' },
            organization: { id: 'org_1', name: 'Acme Group' },
            businessUnitNote: 'Your primary business unit is not readable with your permissions.',
        });
    });
});
