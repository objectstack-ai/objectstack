// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D4] `POST /automation/_sync-purge`: who may purge, whose rows, and
 * what the answer says. A refused caller never reaches the service; an admitted
 * one's organization is the execution context's, never the body's. What a
 * purge does to the rows is pinned in `@objectstack/service-automation`
 * (`sync-purge.test.ts`).
 */

import { describe, it, expect, vi } from 'vitest';
import { PurgeSyncedRowsResponseSchema } from '@objectstack/spec/api';
import type { SyncPurgeRequest, SyncPurgeStarted } from '@objectstack/spec/contracts';
import { ROUTE_LEDGER } from '../route-ledger.js';

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';

import { HttpDispatcher } from '../http-dispatcher.js';

const ROWS = { object: 'erp_order_copy', mapping: 'orders_pull' };
const BODY = { ...ROWS, package: 'com.acme.erp' };
const PATH = '/_sync-purge';

function makeDispatcher(over: { started?: Partial<SyncPurgeStarted>; throws?: unknown; without?: boolean; audit?: unknown } = {}) {
    const purgeSyncedRows = vi.fn(async (request: SyncPurgeRequest): Promise<SyncPurgeStarted> => {
        if (over.throws) throw over.throws;
        return { runId: 'sync_1', object: request.object, mapping: request.mapping ?? null, package: request.package ?? null, rows: 3, left: 0, withoutSource: 0, jobs: [], ...over.started };
    });
    const recordSyncPurge = vi.fn(async (_event: unknown) => {});
    const services: Record<string, unknown> = {
        automation: { handlerReady: true, execute: vi.fn(), getFlow: vi.fn(), ...(over.without ? {} : { purgeSyncedRows }) },
        audit: over.audit ?? { recordSyncPurge },
    };
    const resolve = (name: string) => services[name];
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    return { dispatcher: new HttpDispatcher(kernel), purgeSyncedRows, recordSyncPurge };
}

const caller = (ec: Record<string, unknown> = {}, admission: unknown = { credential: 'session', authGate: undefined }) => ({
    request: {}, admission, executionContext: { userId: 'u_admin', tenantId: 'org_a', systemPermissions: ['setup.write'], ...ec },
}) as any;

describe('POST /automation/_sync-purge', () => {
    it('answers 202 with what was started, and leaves one audit event', async () => {
        const { dispatcher, purgeSyncedRows, recordSyncPurge } = makeDispatcher();
        const context = caller();
        const { response } = await dispatcher.handleAutomation(PATH, 'POST', BODY, context);
        expect(response?.status).toBe(202);
        const { data } = PurgeSyncedRowsResponseSchema.parse(response?.body);
        expect(data).toMatchObject({ runId: 'sync_1', ...BODY, rows: 3, left: 0, jobs: [] });
        expect(data.message).toContain("mapping 'orders_pull' of com.acme.erp from 'erp_order_copy'");
        expect(data.message).toContain('This cannot be undone.');
        expect(data.message).not.toContain('withoutPackage');
        expect(data.message).not.toContain('withoutSource');
        expect(purgeSyncedRows).toHaveBeenCalledWith({ ...BODY, organizationId: 'org_a', userId: 'u_admin' });
        expect(recordSyncPurge).toHaveBeenCalledTimes(1);
        expect(recordSyncPurge).toHaveBeenCalledWith({ context: context.executionContext, objectName: BODY.object, mapping: BODY.mapping, package: BODY.package, runId: 'sync_1', rows: 3, left: 0 });
    });

    it('says how many old rows stay and how to remove them, and which jobs fill the object again', async () => {
        const { dispatcher } = makeDispatcher({ started: { left: 4, jobs: [{ name: 'nightly', packageId: 'com.acme.erp' }] } });
        const { response } = await dispatcher.handleAutomation(PATH, 'POST', BODY, caller());
        const { message } = (response?.body as { data: { message: string } }).data;
        expect(message).toContain('4 older row(s) stay');
        expect(message).toContain('{ "object": "erp_order_copy", "mapping": "orders_pull", "withoutPackage": true }');
        expect(message).toContain('com.acme.erp/nightly');
        expect(message).toContain('The next pull of this mapping reads from the start.');
        expect(message).not.toContain('other job(s)');
    });

    it('says which other jobs write the same records, and how to bring theirs back', async () => {
        const sharedWith = [
            { name: 'hourly', packageId: 'com.acme.erp_copy', mapping: 'orders_pull', mappingPackage: 'com.acme.erp_copy' },
            { name: 'own', mapping: 'orders_own' },
        ];
        const { dispatcher } = makeDispatcher({ started: { sharedWith } });
        const { response } = await dispatcher.handleAutomation(PATH, 'POST', BODY, caller());
        const { data } = PurgeSyncedRowsResponseSchema.parse(response?.body);
        expect(data.sharedWith).toEqual(sharedWith);
        expect(data.message).toContain(
            "2 other job(s) write the same records of 'erp_order_copy' through another mapping: com.acme.erp_copy/hourly, own. "
            + 'Records they also write can be among the removed rows, and a pull of theirs that reads only what changed does not bring those back. '
            + 'To bring them back, purge the rows of \'orders_pull\' (package "com.acme.erp_copy") and \'orders_own\' (package "_env") as well, then run them.',
        );
    });

    it.each([
        ['a member without the capability', { systemPermissions: [] }],
        ['a caller with no capability list', { systemPermissions: undefined }],
        ['a system context without it', { isSystem: true, systemPermissions: [] }],
        ['a metadata manager', { systemPermissions: ['manage_metadata'] }],
        ['an agent acting for an administrator', { onBehalfOf: { userId: 'u_admin' } }],
        ['an AI service account', { principalKind: 'agent' }],
        ['an administrator with no current organization', { tenantId: undefined }],
        ['an administrator\'s OAuth token', { oauthScopes: ['openid', 'actions:execute'] }],
        ['an administrator\'s API key', {}, { credential: 'api_key', authGate: undefined }],
        ['an administrator no recorded credential admitted', {}, null],
    ] as Array<[string, Record<string, unknown>, unknown?]>)('refuses %s 403, before the service and any body check', async (_who, ec, admission) => {
        const { dispatcher, purgeSyncedRows, recordSyncPurge } = makeDispatcher();
        for (const body of [BODY, { nonsense: true }]) {
            const { response } = await dispatcher.handleAutomation(PATH, 'POST', body, caller(ec, admission));
            expect(response?.status).toBe(403);
            expect(response?.body).toMatchObject({ success: false, error: { code: 'PERMISSION_DENIED' } });
        }
        expect(purgeSyncedRows).not.toHaveBeenCalled();
        expect(recordSyncPurge).not.toHaveBeenCalled();
    });

    it.each([
        ['an organization', { ...BODY, organizationId: 'org_b' }],
        ['an organization, as the column names it', { ...BODY, organization_id: 'org_b' }],
        ['a package and withoutPackage', { ...BODY, withoutPackage: true }],
        ['no package', ROWS],
        ['an empty package', { ...ROWS, package: '' }],
        ['withoutPackage false', { ...ROWS, withoutPackage: false }],
        ['no mapping', { object: BODY.object, package: BODY.package }],
        ['no body', undefined],
    ])('refuses a body with %s 400', async (_what, body) => {
        const { dispatcher, purgeSyncedRows } = makeDispatcher();
        const { response } = await dispatcher.handleAutomation(PATH, 'POST', body, caller());
        expect(response?.status).toBe(400);
        expect(response?.body).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
        expect(purgeSyncedRows).not.toHaveBeenCalled();
    });

    it('takes the rows with no package, and says so', async () => {
        const { dispatcher, purgeSyncedRows, recordSyncPurge } = makeDispatcher();
        const { response } = await dispatcher.handleAutomation(PATH, 'POST', { ...ROWS, withoutPackage: true }, caller());
        expect(response?.status).toBe(202);
        expect((response?.body as { data: { message: string } }).data.message).toContain("mapping 'orders_pull' with no package");
        expect((response?.body as { data: { message: string } }).data.message).toContain('The next pull of every mapping of this name into the object reads from the start.');
        expect(purgeSyncedRows).toHaveBeenCalledWith({ ...ROWS, withoutPackage: true, organizationId: 'org_a', userId: 'u_admin' });
        expect(recordSyncPurge).toHaveBeenCalledWith(expect.objectContaining({ mapping: 'orders_pull', package: null }));
    });

    it('takes the rows with no source, and says whose they may be and what comes back', async () => {
        const jobs = [{ name: 'nightly', packageId: 'com.acme.erp' }];
        const { dispatcher, purgeSyncedRows, recordSyncPurge } = makeDispatcher({ started: { jobs } });
        const { response } = await dispatcher.handleAutomation(PATH, 'POST', { object: ROWS.object, withoutSource: true }, caller());
        expect(response?.status).toBe(202);
        const { message } = (response?.body as { data: { message: string } }).data;
        expect(message).toContain("Removing the 3 row(s) of 'erp_order_copy' that name no mapping. This cannot be undone. Rows a script or another system write created on 'erp_order_copy' are among them");
        expect(message).toContain('The next pull of every mapping into the object reads from the start.');
        expect(message).toContain('1 job(s) still pull into this object and will write to it again: com.acme.erp/nightly.');
        expect(purgeSyncedRows).toHaveBeenCalledWith({ object: ROWS.object, withoutSource: true, organizationId: 'org_a', userId: 'u_admin' });
        expect(recordSyncPurge).toHaveBeenCalledWith(expect.objectContaining({ mapping: null, package: null }));
    });

    it('the other two answers count the rows with no source and name the way to remove them', async () => {
        for (const body of [BODY, { ...ROWS, withoutPackage: true }]) {
            const { dispatcher } = makeDispatcher({ started: { withoutSource: 5 } });
            const { response } = await dispatcher.handleAutomation(PATH, 'POST', body, caller());
            const { message } = (response?.body as { data: { message: string } }).data;
            expect(message).toContain("5 row(s) of 'erp_order_copy' that name no mapping stay as well. To remove them, send { \"object\": \"erp_order_copy\", \"withoutSource\": true }.");
        }
    });

    it('a request that names no package is told what to send', async () => {
        const { dispatcher } = makeDispatcher();
        const { response } = await dispatcher.handleAutomation(PATH, 'POST', ROWS, caller());
        expect(JSON.stringify(response?.body)).toContain('send `withoutPackage: true`');
    });

    it('hands the references that hold the rows to the client, with the reason', async () => {
        const references = [{ object: 'invoice', field: 'customer', recordId: 'inv_1', externalId: 'C-7' }];
        const refusal = Object.assign(new Error('Rows are still referenced'), {
            name: 'SyncPurgeError', code: 'DELETE_RESTRICTED', status: 409, reason: 'rows_referenced', details: { references },
        });
        const { response } = await makeDispatcher({ throws: refusal }).dispatcher.handleAutomation(PATH, 'POST', BODY, caller());
        expect(response?.status).toBe(409);
        expect(response?.body).toMatchObject({ error: { code: 'DELETE_RESTRICTED', details: { reason: 'rows_referenced', references } } });
    });

    it('answers the service\'s refusal, and records nothing', async () => {
        const refusal = Object.assign(new Error('Rows are still referenced'), { code: 'DELETE_RESTRICTED', status: 409 });
        const { dispatcher, recordSyncPurge } = makeDispatcher({ throws: refusal });
        const { response } = await dispatcher.handleAutomation(PATH, 'POST', BODY, caller());
        expect(response?.status).toBe(409);
        expect(response?.body).toMatchObject({ error: { code: 'DELETE_RESTRICTED', message: 'Rows are still referenced' } });
        expect(recordSyncPurge).not.toHaveBeenCalled();
    });

    it('a failing audit slot does not change the answer', async () => {
        const { dispatcher } = makeDispatcher({ audit: { recordSyncPurge: async () => { throw new Error('down'); } } });
        expect((await dispatcher.handleAutomation(PATH, 'POST', BODY, caller())).response?.status).toBe(202);
    });

    it('an engine without the member answers 501', async () => {
        const { dispatcher } = makeDispatcher({ without: true });
        expect((await dispatcher.handleAutomation(PATH, 'POST', BODY, caller())).response?.status).toBe(501);
    });

    it('is the ledger\'s row', () => {
        expect(ROUTE_LEDGER.find((row) => row.route === 'POST /automation/_sync-purge')).toMatchObject({ client: 'automation.purgeSyncedRows' });
    });
});
