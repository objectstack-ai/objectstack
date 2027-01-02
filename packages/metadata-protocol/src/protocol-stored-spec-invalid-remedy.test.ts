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

    it('a row of no package: the address, and what to do where the door refuses it', async () => {
        const line = await bootLine(stored({ type: 'dashboard', name: 'acme_board' }, { label: 'B', widgets: 'broken' }));
        expect(line).toContain('DELETE /api/v1/meta/dashboard/acme_board removes');
        expect(line).toContain('Where a package ships an item of this name, that delete can be refused.');
        expect(line).toContain('Do not send the DELETE again after that: it can take the copy.');
    });

    it('a type that takes no customizations, and a row in a package: nothing said of a refusal', async () => {
        const row = (type: string, package_id: string | null) => bootLine(stored({ type, name: 'acme_x', package_id }, { label: 'B', widgets: 'broken' }));
        expect(await row('permission', null)).not.toContain('can be refused');
        expect(await row('dashboard', 'app.acme')).not.toContain('can be refused');
    });

    it.each(['permission', 'position'])('a %s: says that the delete changes who has access', async (type) => {
        const row = stored({ type, name: 'acme_x', package_id: 'app.acme' }, { label: 5 });
        expect(await bootLine(row)).toContain('with everything changed in it, and changes who has access.');
    });
});

describe('storedSpecInvalidRemedy', () => {
    it('a row of no package: no package in the address, and nothing said of one', () => {
        const text = storedSpecInvalidRemedy('dashboard', { name: 'd_none', package_id: null });
        expect(text).toContain('DELETE /api/v1/meta/dashboard/d_none removes');
        expect(text).not.toContain('takes no saves');
    });

    it('a row in a package: says what to do where that package takes no saves', () => {
        expect(storedSpecInvalidRemedy('dashboard', { name: 'd', package_id: 'app.acme' }, true))
            .toMatch(/DELETE \S+\?package=app\.acme removes .* Where 'app\.acme' takes no saves .* correct a copy in a package that accepts saves before you delete anything\.$/);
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
