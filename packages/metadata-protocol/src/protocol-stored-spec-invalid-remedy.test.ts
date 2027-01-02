// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42852] The `[metadata_spec_invalid]` start-up line names steps an
 * administrator can take: Studio first, then the delete door with its address
 * and its cost. It no longer advises to "delete the sys_metadata row".
 */

// The load reaches this package lazily; its first load is paid here, not in a case.
import '@objectstack/lint';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ObjectStackProtocolImplementation } from './protocol.js';
import { storedSpecInvalidRemedy } from './protocol-stored-spec-invalid-remedy.js';

afterEach(() => vi.restoreAllMocks());

const stored = (row: Record<string, unknown>, body: Record<string, unknown>) => ({
    id: `r_${String(row.name)}`, organization_id: null, package_id: null, state: 'active', ...row,
    metadata: JSON.stringify({ name: row.name, ...body }),
});

async function bootLine(row: Record<string, unknown>): Promise<string> {
    const engine = {
        find: async (table: string) => (table === 'sys_metadata' ? [row] : []),
        count: async () => 0,
        registry: { registerItem: () => {}, registerObject: () => {}, getItem: () => undefined, listItems: () => [] },
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    warn.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await new ObjectStackProtocolImplementation(engine as never).loadMetaFromDb();
    const lines = warn.mock.calls.map((c) => c.map(String).join(' ')).filter((l) => l.includes('[metadata_spec_invalid]'));
    expect(lines).toHaveLength(1);
    return lines[0]!;
}

describe('the start-up line of a stored item that fails the spec schema', () => {
    it('leads with Studio, then names the delete door and its cost', async () => {
        const line = await bootLine(stored({ type: 'dashboard', name: 'acme_board', package_id: 'app.acme' }, { label: 'B', widgets: 'broken' }));
        expect(line).toContain('stored dashboard/acme_board fails the current spec schema');
        expect(line).toContain('DELETE /api/v1/meta/dashboard/acme_board?package=app.acme removes this stored item with everything changed in it.');
        expect(line.indexOf('Correct it in Studio')).toBeGreaterThan(-1);
        expect(line.indexOf('Correct it in Studio')).toBeLessThan(line.indexOf('DELETE '));
        expect(line).not.toContain('sys_metadata');
    });

    const CONDITION = 'If it is not needed, and no package ships or holds an item of this name, DELETE /api/v1/meta/';
    const REFUSED = ' The server can refuse this DELETE, and its answer says why: some types take no change on a running server.';
    const OTHERWISE = 'Where a package ships or holds an item of this name, do not send it unless another line of this log or os migrate packageless-overlays tells you to delete the stored item: it can be refused, or remove the item of the package and leave this one.';

    it('a row of no package: the condition stands before the address', async () => {
        const line = await bootLine(stored({ type: 'dashboard', name: 'acme_board' }, { label: 'B', widgets: 'broken' }));
        expect(line).toContain(`${CONDITION}dashboard/acme_board removes this stored item with everything changed in it.${REFUSED} ${OTHERWISE}`);
    });

    it('a row of no package on a type that takes no customizations: the same condition', async () => {
        const line = await bootLine(stored({ type: 'flow', name: 'acme_x' }, { label: 5 }));
        expect(line).toContain(`${CONDITION}flow/acme_x removes this stored item with everything changed in it.${REFUSED} ${OTHERWISE}`);
    });

    it.each([null, 'app.acme'])('a type closed on a running server (package %s): says that the delete can be refused', async (package_id) => {
        const line = await bootLine(stored({ type: 'sharing_rule', name: 'acme_x', package_id }, { label: 5 }));
        expect(line).toContain(`removes this stored item with everything changed in it.${REFUSED}`);
    });

    it('a row in a package: no such condition', async () => {
        const line = await bootLine(stored({ type: 'dashboard', name: 'acme_x', package_id: 'app.acme' }, { label: 'B', widgets: 'broken' }));
        expect(line).toContain('If it is not needed, DELETE ');
        expect(line).not.toContain(OTHERWISE);
    });

    it.each(['permission', 'position'])('a %s: says that the delete changes who has access', async (type) => {
        const row = stored({ type, name: 'acme_x', package_id: 'app.acme' }, { label: 5 });
        expect(await bootLine(row)).toContain('with everything changed in it, and changes who has access.');
    });
});

describe('storedSpecInvalidRemedy', () => {
    it('a row of no package: no package in the address, and nothing said of saves', () => {
        const text = storedSpecInvalidRemedy('dashboard', { name: 'd_none', package_id: null });
        expect(text).toContain('DELETE /api/v1/meta/dashboard/d_none removes');
        expect(text).not.toContain('takes no saves');
    });

    it('a row in a package: says what to do where that package takes no saves', () => {
        expect(storedSpecInvalidRemedy('dashboard', { name: 'd', package_id: 'app.acme' }))
            .toMatch(/DELETE \S+\?package=app\.acme removes .* Where 'app\.acme' takes no saves .* correct a copy in a package that accepts saves before you delete anything\./);
    });

    it('an object: says that its records are no longer served', () => {
        expect(storedSpecInvalidRemedy('object', { name: 'acme_thing', package_id: 'app.acme' }))
            .toContain('and the records of the object are no longer served.');
    });

    it('a bundle member: the address names the member the row holds', () => {
        expect(storedSpecInvalidRemedy('email_template', { name: 'acme', package_id: 'app.acme', bundle_member: 'zh-CN' }))
            .toContain('DELETE /api/v1/meta/email_template/acme?package=app.acme&member=zh-CN removes');
    });
});
