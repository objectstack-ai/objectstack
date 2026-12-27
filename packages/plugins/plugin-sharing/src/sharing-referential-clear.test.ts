// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ruling record 8033782226] The by-id write gate does not ask record sharing
 * about the engine's own referential write: the `set_null` clear of one lookup
 * on a record that points at a deleted one, and the restore's re-link of it.
 * The engine marks that ONE operation (`OperationContext.referentialClear`), so
 * every other write meets the gate as before.
 */

import { describe, it, expect, vi } from 'vitest';
import { buildSharingMiddleware } from './sharing-plugin.js';

const MEMBER = { userId: 'u_member', tenantId: 'org_1' };

/** Drive one operation past a service that admits no row to the caller. */
async function drive(opCtx: Record<string, unknown>) {
  const service = {
    admitsByIdWrite: vi.fn(async () => false),
    buildWriteFilter: vi.fn(async () => ({ owner_id: 'u_member' })),
    probeAuthoredRowWriteFilter: vi.fn(async () => null),
  };
  const mw = buildSharingMiddleware(service as any, { warn: () => {} }) as any;
  const outcome = await mw({ object: 'purchase_note', context: MEMBER, ...opCtx }, async () => {})
    .then(() => 'passed', (e: any) => e?.code);
  return { outcome, asked: service.admitsByIdWrite.mock.calls.length };
}

describe('the sharing write gate and the engine\'s own referential write', () => {
  it('passes the clear and the re-link of the row the mark names, without asking', async () => {
    for (const [kind, link] of [['clear', null], ['relink', 'line_1']]) {
      expect(await drive({ operation: 'update', data: { id: 'n1', link }, referentialClear: { kind, id: 'n1', field: 'link', value: link } }))
        .toEqual({ outcome: 'passed', asked: 0 });
    }
  });

  it('asks as before of the same patch with no mark, of another row, value or field, of a delete, and of a context key', async () => {
    const mark = { kind: 'clear', id: 'n1', field: 'link', value: null };
    const patch = { operation: 'update', data: { id: 'n1', link: null } };
    const refused = { outcome: 'FORBIDDEN', asked: 1 };
    expect(await drive(patch)).toEqual(refused);
    expect(await drive({ ...patch, referentialClear: { ...mark, id: 'n2' } })).toEqual(refused);
    expect(await drive({ ...patch, data: { id: 'n1', link: 'line_2' }, referentialClear: mark })).toEqual(refused);
    expect(await drive({ ...patch, data: { id: 'n1', link: null, note: 'beside' }, referentialClear: mark })).toEqual(refused);
    expect(await drive({ operation: 'delete', options: { where: { id: 'n1' } }, referentialClear: mark })).toEqual(refused);
    expect(await drive({ ...patch, context: { ...MEMBER, __referentialFieldClear: true } })).toEqual(refused);
  });
});
