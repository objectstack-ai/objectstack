// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0067 D3 — what `POST /packages/:id/commits/:commitId/revert` reads of
 * its body, and how it answers the producer's confirmation refusal.
 *
 * The door reads two members, `laterEdits` and `findingSet`
 * (`RevertPackageCommitRequestSchema`, the route ledger's `requestSchema` for
 * this row), and hands each to `revertCommit` as sent. Every other member is
 * not read, as before. The producer's `409` carries the items changed since
 * the commit on `details`; the shared thrown-error resolver would drop them,
 * so the door answers them itself. The producer's rule is pinned in
 * `metadata-protocol` (`protocol-commit-changed-since.test.ts`); the live wire
 * in `packages/qa/dogfood/test/package-commit-revert-changed-since.dogfood.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { CommitRevertConfirmationDetailsSchema, RevertPackageCommitRequestSchema } from '@objectstack/spec/api';
// Clocked windows measure behaviour, never loading: the source under test loads this
// package lazily, so its first load is paid here, during collection.
import '@objectstack/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';
import { ROUTE_LEDGER } from '../route-ledger.js';

const PKG = 'com.acme.app';
const ADMIN = { userId: 'u_admin', isSystem: false, systemPermissions: ['manage_metadata', 'studio.access'] };
const DETAILS = {
    commitId: 'c_1',
    findings: [{ type: 'dashboard', name: 'sales', change: 'edited', by: 'u_peer', at: '2026-12-24T03:00:00.000Z', describe: 'dashboard \'sales\' was changed after this commit.' }],
    findingSet: 'commit-revert:0123456789abcdef0123456789abcdef',
    confirmWith: 'laterEdits',
};

async function revert(body: unknown, revertCommit: (request: any) => Promise<unknown> = async () => ({ success: true, revertedCount: 1, failedCount: 0, reverted: [], failed: [] })) {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as any).logLevel = 'silent';
    registry.installPackage({ id: PKG, name: PKG, namespace: 'app', version: '1.0.0', type: 'app' } as any, 'authored');
    const spy = vi.fn(revertCommit);
    const services: Record<string, unknown> = { objectql: { registry }, protocol: { revertCommit: spy } };
    const get = (n: string) => services[n] ?? null;
    const kernel: any = { context: { getService: get, trigger: vi.fn() }, getService: get, getServiceAsync: async (n: string) => get(n) };
    const dispatcher = new HttpDispatcher(kernel);
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...ADMIN });
    const res = await dispatcher.dispatch('POST', `/packages/${PKG}/commits/c_1/revert`, body, {}, { request: { headers: {} } } as any);
    return { status: res.response?.status ?? 0, body: res.response?.body as any, spy };
}

describe('POST /packages/:id/commits/:commitId/revert — the body the door reads (ADR-0067 D3)', () => {
    it('the route ledger names the schema this door parses with', () => {
        const row = ROUTE_LEDGER.find((r) => r.route === 'POST /packages/:id/commits/:commitId/revert');
        expect(row?.requestSchema).toBe('RevertPackageCommitRequestSchema');
        expect(Object.keys(RevertPackageCommitRequestSchema.shape).sort()).toEqual(['findingSet', 'laterEdits']);
    });

    it.each(['keep', 'replace'] as const)('hands `laterEdits: %s` and `findingSet` to the producer as sent', async (laterEdits) => {
        const { status, spy } = await revert({ laterEdits, findingSet: DETAILS.findingSet });
        expect(status).toBe(200);
        expect(spy.mock.calls[0][0]).toEqual({ commitId: 'c_1', packageId: PKG, actor: 'u_admin', laterEdits, findingSet: DETAILS.findingSet });
    });

    it.each([[{}], [undefined], [[]], [{ actor: 'someone', nonsense: 1 }]])('a body that makes no choice (%j) sends none, and no undeclared member', async (body) => {
        const { status, spy } = await revert(body);
        expect(status).toBe(200);
        expect(spy.mock.calls[0][0]).toEqual({ commitId: 'c_1', packageId: PKG, actor: 'u_admin' });
    });

    it.each([[{ laterEdits: 'sometimes' }], [{ laterEdits: true }], [{ findingSet: 7 }]])('refuses %j 400 before the producer is called', async (body) => {
        const { status, body: answer, spy } = await revert(body);
        expect(status).toBe(400);
        expect(answer.error.code).toBe('VALIDATION_ERROR');
        expect(spy).not.toHaveBeenCalled();
    });

    it('answers the producer\'s confirmation refusal 409 with its code and every declared detail', async () => {
        const { status, body } = await revert({}, async () => {
            throw Object.assign(new Error('Commit \'c_1\' was not reverted: 1 of its items was changed since it was made.'), {
                code: 'COMMIT_REVERT_CONFIRMATION_REQUIRED', status: 409, details: DETAILS,
            });
        });
        expect(status).toBe(409);
        expect(body.error.code).toBe('COMMIT_REVERT_CONFIRMATION_REQUIRED');
        expect(body.error.message).toContain('was not reverted');
        expect(CommitRevertConfirmationDetailsSchema.parse(body.error.details)).toEqual(DETAILS);
        expect(body.error.details).toEqual(DETAILS);
    });

    it('a 409 of another shape keeps the shared resolver\'s answer', async () => {
        const { status, body } = await revert({}, async () => {
            throw Object.assign(new Error('Conflict on dashboard/sales'), { code: 'METADATA_CONFLICT', status: 409, details: { findings: 'not this refusal' } });
        });
        expect(status).toBe(409);
        expect(body.error.code).toBe('METADATA_CONFLICT');
        expect(body.error.details?.findings).toBeUndefined();
    });
});
