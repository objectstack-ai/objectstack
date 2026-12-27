// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44525] Duplicating a package that has pull jobs, on the real composition and
 * through the HTTP doors: the copy's job stays still until somebody switches it
 * on, and the answer names it in `notes`; the original's job runs as it did.
 *
 * What is counted is the calls each job makes to its source. The two mappings
 * ask one upstream; the copy's is told apart by the path it is given here.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const HOST = 'com.dogfood.dupjobhost';
const SOURCE = 'com.dogfood.dja';
const COPY = 'com.dogfood.djb';
const TICK = 300;

describe('duplicating a package with pull jobs', () => {
    let upstream: Server;
    const calls: Record<string, number> = {};
    let stack: VerifyStack;
    let admin: string;

    beforeAll(async () => {
        upstream = createServer((req, res) => {
            const path = String(req.url).split('?')[0]!;
            calls[path] = (calls[path] ?? 0) + 1;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ orders: [{ id: `${path}-${calls[path]}` }] }));
        });
        await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
        // Scheduled work is off in a deployment by default; the case needs it on for the original.
        vi.stubEnv('OS_AUTOMATION_SCHEDULED_WORK_ENABLED', 'true');
        stack = await bootStack(defineStack({
            manifest: { id: HOST, namespace: 'dupjobhost', version: '0.0.0', type: 'app', name: 'Duplicated pull jobs fixture' },
            objects: [{
                name: 'dupjobhost_order', label: 'Order', sharingModel: 'public_read_write', managedBy: 'synced',
                fields: { external_id: { type: 'text', label: 'External id' } },
            }],
            connectors: [{
                name: 'dupjobhost_api', label: 'Orders API', type: 'api', provider: 'rest',
                providerConfig: { baseUrl: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}` },
            }],
        } as never) as never, { automation: true, extraPlugins: [new ConnectorRestPlugin()] } as never);
        admin = await stack.signIn();
    }, 180_000);

    afterAll(async () => {
        await stack?.stop();
        upstream?.close();
        vi.unstubAllEnvs();
    }, 60_000);

    const ok = async (method: string, path: string, body?: unknown): Promise<any> => {
        const res = await stack.apiAs(admin, method, path, body as never);
        const answered: any = await res.json();
        expect(res.status, `${method} ${path}: ${JSON.stringify(answered)}`).toBeLessThan(300);
        return answered.data ?? answered;
    };
    const item = async (type: string, name: string, pkg: string) => (await ok('GET', `/meta/${type}/${name}?package=${pkg}`)).item;
    /** Waits until `path` was called `times` more times, and answers how often `other` was called meanwhile. */
    const callsOfWhile = async (other: string, path: string, times: number): Promise<number> => {
        const [from, otherFrom] = [calls[path] ?? 0, calls[other] ?? 0];
        await vi.waitFor(() => expect(calls[path] ?? 0, `calls of ${path}`).toBeGreaterThanOrEqual(from + times), { timeout: 20_000, interval: 50 });
        return (calls[other] ?? 0) - otherFrom;
    };
    const mapping = (name: string, path: string) => ({
        name, label: 'Orders', targetObject: 'dupjobhost_order', mode: 'upsert', upsertKey: ['external_id'],
        fieldMapping: [{ source: 'id', target: 'external_id' }],
        connectorSource: { connector: 'dupjobhost_api', action: 'request', input: { method: 'GET', path }, recordsPath: 'body.orders' },
    });

    it('leaves the job of the copy still, names it in `notes`, and runs it once it is switched on', async () => {
        await ok('POST', '/packages', { id: SOURCE, name: 'Sync', namespace: 'dja', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' } });
        await ok('PUT', `/meta/mapping/dja_pull?package=${SOURCE}`, mapping('dja_pull', '/original'));
        const job = { label: 'Sync orders', schedule: { type: 'interval', intervalMs: TICK }, pull: { mapping: 'dja_pull' } };
        await ok('PUT', `/meta/job/dja_orders?package=${SOURCE}`, { name: 'dja_orders', ...job });
        await ok('PUT', `/meta/job/dja_quiet?package=${SOURCE}`, { name: 'dja_quiet', ...job, enabled: false });
        const original = await item('job', 'dja_orders', SOURCE);

        const answer = await ok('POST', `/packages/${SOURCE}/duplicate`, { targetPackageId: COPY });
        expect(answer, JSON.stringify(answer)).toMatchObject({ success: true, copiedCount: 3, failedCount: 0, failed: [] });
        const scheduled = async () => (await (stack.kernel.getService('job') as { listJobs(): Promise<string[]> }).listJobs())
            .filter((key) => key.startsWith('runtime:'));
        expect(await scheduled(), 'only the original is on the schedule').toEqual([`runtime:${SOURCE}:dja_orders`]);
        // The copy's mapping still fills the original's object, and the note says which.
        expect(answer.notes).toEqual([{
            type: 'job', name: 'djb_orders', label: 'Sync orders', code: 'job_switched_off',
            sharedObject: { name: 'dupjobhost_order', label: 'Order' },
        }]);
        const copied = await item('job', 'djb_orders', COPY);
        expect(copied).toMatchObject({ schedule: job.schedule, pull: { mapping: 'djb_pull' }, enabled: false });
        expect(await item('job', 'dja_orders', SOURCE), 'the original is as it was').toEqual(original);

        // From here the copy asks its own path, so a call says whose job made it.
        await ok('PUT', `/meta/mapping/djb_pull?package=${COPY}`, mapping('djb_pull', '/copy'));
        expect(await callsOfWhile('/copy', '/original', 4), 'four turns of the original, none of the copy').toBe(0);

        await ok('PUT', `/meta/job/djb_orders?package=${COPY}`, { name: 'djb_orders', ...job, pull: { mapping: 'djb_pull' }, enabled: true });
        expect(await callsOfWhile('/original', '/copy', 2), 'switched on, the copy runs beside the original').toBeGreaterThan(0);
    }, 60_000);
});
