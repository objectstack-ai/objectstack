// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `client.packages` lifecycle methods — #3563 PR-4 gap closures. The eleven
 * routes beyond install/enable (ADR-0033 drafts, ADR-0067 commits, ADR-0070
 * portability) existed server-side with no SDK expression; Studio reached
 * them via raw fetch.
 */

// Pays the source's first dynamic load at collection, never inside a clocked case.
import '@objectstack/spec/api';
import { describe, it, expect, vi } from 'vitest';
import { ObjectStackClient } from './index';

function createMockClient(body: any, status = 200) {
    const fetchMock = vi.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 200 ? 'OK' : 'Error',
        json: async () => body,
        headers: new Headers()
    });
    const client = new ObjectStackClient({
        baseUrl: 'http://localhost:3000',
        fetch: fetchMock
    });
    return { client, fetchMock };
}

const BASE = 'http://localhost:3000/api/v1/packages';

describe('client.packages lifecycle (#3563 PR-4)', () => {
    it('update PATCHes the manifest fields to /packages/:id', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { id: 'com.acme.crm' } });
        await client.packages.update('com.acme.crm', { name: 'Acme CRM', version: '2.0.0' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe(`${BASE}/com.acme.crm`);
        expect(init.method).toBe('PATCH');
        expect(JSON.parse(init.body)).toEqual({ name: 'Acme CRM', version: '2.0.0' });
    });

    it.each([
        ['publish',       (c: ObjectStackClient) => c.packages.publish('p1'),                 'POST', `${BASE}/p1/publish`, {}],
        ['publishDrafts', (c: ObjectStackClient) => c.packages.publishDrafts('p1'),           'POST', `${BASE}/p1/publish-drafts`, {}],
        ['publishDrafts of a part', (c: ObjectStackClient) => c.packages.publishDrafts('p1', { items: [{ type: 'view', name: 'v', draftVersion: 'd', parentVersion: null }] }), 'POST', `${BASE}/p1/publish-drafts`, { items: [{ type: 'view', name: 'v', draftVersion: 'd', parentVersion: null }] }],
        ['discardDrafts', (c: ObjectStackClient) => c.packages.discardDrafts('p1', { actor: 'admin' }), 'POST', `${BASE}/p1/discard-drafts`, { actor: 'admin' }],
        ['revert',        (c: ObjectStackClient) => c.packages.revert('p1'),                  'POST', `${BASE}/p1/revert`, undefined],
        ['moveIn',        (c: ObjectStackClient) => c.packages.moveIn('p1', { items: [{ type: 'flow', name: 'f' }], dryRun: true }), 'POST', `${BASE}/p1/move-in`, { items: [{ type: 'flow', name: 'f' }], dryRun: true }],
    ] as const)('%s hits its lifecycle route', async (_name, call, method, url, expectedBody) => {
        const { client, fetchMock } = createMockClient({ success: true, data: { ok: true } });
        await call(client);
        const [gotUrl, init] = fetchMock.mock.calls[0];
        expect(String(gotUrl)).toBe(url);
        expect(init.method).toBe(method);
        if (expectedBody !== undefined) expect(JSON.parse(init.body)).toEqual(expectedBody);
        else expect(init.body).toBeUndefined();
    });

    it('listCommits GETs the ADR-0067 timeline', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { commits: [{ id: 'c1' }] } });
        const out = await client.packages.listCommits('p1');
        expect(String(fetchMock.mock.calls[0][0])).toBe(`${BASE}/p1/commits`);
        expect(out.commits).toHaveLength(1);
    });

    it('revertCommit POSTs to the commit-scoped subroute, URL-encoding both ids', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { ok: true } });
        await client.packages.revertCommit('p one', 'c/1');
        expect(String(fetchMock.mock.calls[0][0])).toBe(`${BASE}/p%20one/commits/c%2F1/revert`);
        expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    });

    it('revertCommit sends the choice for items changed since, and the set it answers', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { success: true, kept: [{ type: 'dashboard', name: 'sales', change: 'edited' }] } });
        const out = await client.packages.revertCommit('p1', 'c1', { laterEdits: 'keep', findingSet: 'commit-revert:abc' });
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ laterEdits: 'keep', findingSet: 'commit-revert:abc' });
        expect(out.kept).toEqual([{ type: 'dashboard', name: 'sales', change: 'edited' }]);
    });

    it('revertCommit rejects with the refusal\'s code and findings when items were changed since', async () => {
        const details = {
            commitId: 'c1', findingSet: 'commit-revert:abc', confirmWith: 'laterEdits',
            findings: [{ type: 'dashboard', name: 'sales', change: 'edited', by: 'u_peer', at: '2026-12-24T03:00:00.000Z', describe: 'changed' }],
        };
        const { client } = createMockClient(
            { success: false, error: { code: 'COMMIT_REVERT_CONFIRMATION_REQUIRED', message: 'not reverted', httpStatus: 409, details } },
            409,
        );
        await expect(client.packages.revertCommit('p1', 'c1')).rejects.toMatchObject({
            code: 'COMMIT_REVERT_CONFIRMATION_REQUIRED', httpStatus: 409, details,
        });
    });

    it('rollback sends the required commitId in the body', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { ok: true } });
        await client.packages.rollback('p1', 'c9', { actor: 'admin' });
        expect(String(fetchMock.mock.calls[0][0])).toBe(`${BASE}/p1/rollback`);
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ commitId: 'c9', actor: 'admin' });
    });

    it('export GETs the portable manifest', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { id: 'p1', objects: [] } });
        const manifest = await client.packages.export('p1');
        expect(String(fetchMock.mock.calls[0][0])).toBe(`${BASE}/p1/export`);
        expect(manifest.id).toBe('p1');
    });

    it('exportAll GETs the whole-deployment export, with no query, and returns the bundle in the order served', async () => {
        const packages = [{ id: 'com.acme.crm', name: 'crm', version: '1.0.0' }, { id: 'com.acme.crm.custom', name: 'crm-custom', version: '0.1.0' }];
        const { client, fetchMock } = createMockClient({ success: true, data: { packages } });
        const bundle = await client.packages.exportAll();
        expect(String(fetchMock.mock.calls[0][0])).toBe(`${BASE}/export`);
        expect(bundle.packages.map((p) => p.id)).toEqual(['com.acme.crm', 'com.acme.crm.custom']);
    });

    it('duplicate requires targetPackageId and forwards the renaming options', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { ok: true } });
        await client.packages.duplicate('p1', 'p2', { targetName: 'Copy', targetNamespace: 'copy' });
        expect(String(fetchMock.mock.calls[0][0])).toBe(`${BASE}/p1/duplicate`);
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
            targetPackageId: 'p2',
            targetName: 'Copy',
            targetNamespace: 'copy',
        });
    });

    it('moveIn rejects a refused move with the first item\'s code and the whole answer in details', async () => {
        const answer = {
            outcome: 'refused',
            targetPackageId: 'p1',
            moved: [],
            refused: [{ type: 'flow', name: 'f', code: 'NOT_LOOSE', error: "flow 'f' is not loose." }],
        };
        const { client } = createMockClient({
            success: false,
            error: { code: 'NOT_LOOSE', message: "flow 'f' is not loose.", httpStatus: 422, details: answer },
        }, 422);
        const err: any = await client.packages
            .moveIn('p1', { items: [{ type: 'flow', name: 'f' }] })
            .then(() => { throw new Error('expected the refused move to reject'); }, (e) => e);
        expect(err.code).toBe('NOT_LOOSE');
        expect(err.httpStatus).toBe(422);
        expect(err.details).toEqual(answer);
    });

    it('ensureCustomization POSTs to the ensure door with no body, URL-encoding the base id, and returns the answer', async () => {
        const answer = {
            basePackageId: 'com.acme.crm',
            packageId: 'com.acme.crm.custom',
            namespace: 'crm_custom',
            dependencyRange: '^3',
            created: true,
            writable: true,
        };
        const { client, fetchMock } = createMockClient({ success: true, data: answer }, 201);
        const out = await client.packages.ensureCustomization('com.acme.crm');
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe(`${BASE}/com.acme.crm/ensure-customization`);
        expect(init.method).toBe('POST');
        expect(init.body).toBeUndefined();
        expect(out).toEqual(answer);
        await client.packages.ensureCustomization('a b');
        expect(String(fetchMock.mock.calls[1][0])).toBe(`${BASE}/a%20b/ensure-customization`);
    });

    it('[#40333] ensureOrganizationCustomization POSTs to its literal door with no body and returns the answer', async () => {
        const answer = {
            packageId: 'com.objectstack.organization-customization',
            namespace: 'org_customization',
            created: true,
            writable: true,
        };
        const { client, fetchMock } = createMockClient({ success: true, data: answer }, 201);
        const out = await client.packages.ensureOrganizationCustomization();
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe(`${BASE}/ensure-organization-customization`);
        expect(init.method).toBe('POST');
        expect(init.body).toBeUndefined();
        expect(out).toEqual(answer);
    });
});
