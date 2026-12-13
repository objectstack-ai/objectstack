// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #17610 — in the COMPOSED plugin, an `emit()` that enqueues deliveries wakes
 * the notification dispatcher.
 *
 * The dispatcher backs off while the outbox is idle, which is only harmless
 * because the ingress that writes delivery rows wakes it. That wiring lives in
 * `MessagingServicePlugin` (`setOutbox(outbox, { onEnqueued })`), and every
 * unit test of the dispatcher would stay green if a refactor dropped it —
 * notifications would quietly start going out up to `maxIdleIntervalMs` late.
 * So this boots the real plugin on a real engine and measures delivery.
 *
 * ## Why the verdict is deterministic, not a race
 *
 * The plugin boots with `dispatchIntervalMs` = 60 s: after its first tick at
 * `kernel:ready`, no timer-driven tick can start for a minute. A delivery that
 * completes inside the few seconds this test waits can only have been started
 * by `wake()`.
 *
 * The NEGATIVE CONTROL proves that premise on the same boot: a row written
 * straight into the outbox table — no `emit()`, so no wake — is still
 * `pending` after a real wait. Without it, a dispatcher ticking fast for any
 * unrelated reason would pass the positive leg vacuously.
 *
 * #17623 put `HttpDispatcher` on the same loop, woken by `enqueueHttp()`. Its
 * leg below has the same shape — the plugin's own wiring, a real engine, a
 * negative control on the same boot — against a real loopback receiver that
 * counts what arrives, which the suite allowlists through the environment the
 * way an operator does: the plugin's HTTP dispatcher sends through the
 * outbound-request guard, which judges every connection itself.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ObjectQL } from '@objectstack/objectql';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { MessagingServicePlugin } from './messaging-service-plugin.js';
import type { MessagingService } from './messaging-service.js';
import { DELIVERY_OBJECT } from './sql-outbox.js';
import { SYS_HTTP_DELIVERY } from './objects/http-delivery.object.js';
import { hashPartition } from './backoff.js';
import { installDefaultOrganization, installMemberships } from './default-organization.testkit.js';

/** No timer-driven tick inside the test's lifetime. */
const DISPATCH_INTERVAL_MS = 60_000;
const PARTITIONS = 1;
/** Long enough that a ticking dispatcher would have drained the control row many times over. */
const CONTROL_WAIT_MS = 500;
const DELIVERY_BUDGET_MS = 5_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(predicate: () => boolean, budgetMs: number): Promise<void> {
    const deadline = Date.now() + budgetMs;
    while (!predicate()) {
        if (Date.now() > deadline) throw new Error(`condition not met within ${budgetMs} ms`);
        await sleep(10);
    }
}

const openKernels: ObjectKernel[] = [];
const openDrivers: Array<{ disconnect?: () => Promise<void> }> = [];
const openReceivers: Server[] = [];

afterEach(async () => {
    // Kernels first, drivers second: the kernel's own teardown still wants a
    // live driver to drain against.
    while (openKernels.length) {
        try { await openKernels.pop()?.shutdown(); } catch { /* already stopped */ }
    }
    while (openDrivers.length) {
        try { await openDrivers.pop()?.disconnect?.(); } catch { /* noop */ }
    }
    while (openReceivers.length) {
        const receiver = openReceivers.pop()!;
        receiver.closeAllConnections?.();
        await new Promise<void>((resolve) => receiver.close(() => resolve()));
    }
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

async function bootMessagingKernel() {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    openKernels.push(kernel);

    await kernel.use(new ObjectQLPlugin());
    await kernel.use(
        new MessagingServicePlugin({ dispatchIntervalMs: DISPATCH_INTERVAL_MS, partitionCount: PARTITIONS }),
    );
    await kernel.bootstrap();

    const objectql = kernel.getService<ObjectQL>('objectql');
    const driver: any = new SqlDriver({
        client: 'better-sqlite3',
        connection: { filename: ':memory:' },
        useNullAsDefault: true,
    });
    await driver.connect();
    objectql.registerDriver(driver, true);
    openDrivers.push(driver);
    await objectql.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(objectql);
    // The recipients the emits below name are members of it: an in-app
    // message reaches members of its own organization only.
    await installMemberships(objectql, ['user_loud', 'user_in_unit']);

    return {
        engine: kernel.getService<IDataEngine>('data'),
        messaging: kernel.getService<MessagingService>('messaging'),
        objectql,
    };
}

async function statusOf(engine: IDataEngine, id: string): Promise<unknown> {
    const found = await engine.findOne(DELIVERY_OBJECT, { where: { id }, fields: ['status'] });
    return found?.status;
}

async function httpStatusOf(engine: IDataEngine, id: string): Promise<unknown> {
    const found = await engine.findOne(SYS_HTTP_DELIVERY, { where: { id }, fields: ['status'] });
    return found?.status;
}

async function eventually(predicate: () => Promise<boolean>, budgetMs: number): Promise<void> {
    const deadline = Date.now() + budgetMs;
    while (!(await predicate())) {
        if (Date.now() > deadline) throw new Error(`condition not met within ${budgetMs} ms`);
        await sleep(10);
    }
}

describe('#17610 MessagingServicePlugin — emit() wakes the backed-off dispatcher', () => {
    it('sends an emitted notification at once, while a row nobody announced stays pending', async () => {
        const { engine, messaging } = await bootMessagingKernel();
        const sent: string[] = [];
        messaging.registerChannel({
            id: 'probe',
            async send(_ctx, delivery) {
                sent.push(delivery.recipient);
                return { ok: true };
            },
        });

        // NEGATIVE CONTROL — a ready `pending` row written straight into the
        // outbox table, the way a process with no dispatcher of its own would.
        const now = new Date();
        await engine.insert(DELIVERY_OBJECT, {
            id: 'dlv_unannounced',
            notification_id: 'evt_unannounced',
            recipient_id: 'user_quiet',
            channel: 'probe',
            payload: { title: 'quiet' },
            partition_key: hashPartition('evt_unannounced', PARTITIONS),
            status: 'pending',
            attempts: 0,
            created_at: now,
            updated_at: now,
        });
        await sleep(CONTROL_WAIT_MS);
        expect(await statusOf(engine, 'dlv_unannounced')).toBe('pending');
        expect(sent).toEqual([]);

        // The ingress: emit() enqueues and wakes. The woken tick drains the whole
        // partition, so the unannounced row goes out with it.
        const result = await messaging.emit({
            topic: 'wake.probe',
            audience: ['user_loud'],
            channels: ['probe'],
            payload: { title: 'loud' },
        });
        expect(result.enqueued).toBe(1);

        await until(() => sent.length === 2, DELIVERY_BUDGET_MS);
        expect([...sent].sort()).toEqual(['user_loud', 'user_quiet']);
        expect(await statusOf(engine, 'dlv_unannounced')).toBe('success');
    }, 20_000);
});

describe('#17623 MessagingServicePlugin — enqueueHttp() wakes the backed-off HTTP dispatcher', () => {
    it('POSTs an enqueued delivery at once, while a row nobody announced stays pending', async () => {
        const posted: string[] = [];
        // The plugin constructs its HttpDispatcher without a fetchImpl, so it
        // sends through the outbound-request guard: a real receiver on
        // loopback, allowlisted the way an operator lists an internal target.
        const receiver = createServer((req, res) => {
            posted.push(req.url ?? '');
            res.writeHead(200, { 'content-type': 'text/plain' });
            res.end('ok');
        });
        await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
        const base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
        openReceivers.push(receiver);
        vi.stubEnv('OS_EGRESS_ALLOWED_TARGETS', '127.0.0.1');
        const { engine, messaging } = await bootMessagingKernel();

        // NEGATIVE CONTROL — a ready `pending` row written straight into the
        // outbox table, the way a process with no dispatcher of its own would.
        const now = new Date();
        await engine.insert(SYS_HTTP_DELIVERY, {
            id: 'hdl_unannounced',
            source: 'flow',
            ref_id: 'ref_quiet',
            dedup_key: 'quiet',
            url: `${base}/quiet`,
            method: 'POST',
            payload_json: '{}',
            partition_key: hashPartition('ref_quiet', PARTITIONS),
            status: 'pending',
            attempts: 0,
            created_at: now,
            updated_at: now,
        });
        await sleep(CONTROL_WAIT_MS);
        expect(await httpStatusOf(engine, 'hdl_unannounced')).toBe('pending');
        expect(posted).toEqual([]);

        // The ingress: enqueueHttp() writes and wakes. The woken tick drains the
        // whole partition, so the unannounced row goes out with it.
        const id = await messaging.enqueueHttp({
            source: 'flow',
            refId: 'ref_loud',
            dedupKey: 'loud',
            url: `${base}/loud`,
            payload: { title: 'loud' },
        });

        await until(() => posted.length === 2, DELIVERY_BUDGET_MS);
        expect([...posted].sort()).toEqual(['/loud', '/quiet']);
        await eventually(
            async () => (await httpStatusOf(engine, id)) === 'success'
                && (await httpStatusOf(engine, 'hdl_unannounced')) === 'success',
            DELIVERY_BUDGET_MS,
        );
    }, 20_000);
});

/**
 * [#37705] An `emit()` made inside a unit of work (a flow's `notify` node in
 * the triggering write's unit) wakes the dispatcher at that unit's commit,
 * through the engine's `runAfterOpenUnitsCommit`: the woken tick runs outside
 * the unit, and on a pooled driver it could not see the delivery row before
 * the commit.
 */
describe('#37705 MessagingServicePlugin — an emit() inside a unit wakes the dispatcher at its commit', () => {
    it('hands the wake to runAfterOpenUnitsCommit, and the delivery goes out once the unit commits', async () => {
        const { engine, messaging, objectql } = await bootMessagingKernel();
        const sent: string[] = [];
        messaging.registerChannel({
            id: 'probe',
            async send(_ctx, delivery) {
                sent.push(delivery.recipient);
                return { ok: true };
            },
        });
        const deferred = vi.spyOn(objectql, 'runAfterOpenUnitsCommit');
        let sentInsideUnit: string[] | undefined;
        await objectql.transaction(async () => {
            const result = await messaging.emit({
                topic: 'wake.unit',
                audience: ['user_in_unit'],
                channels: ['probe'],
                payload: { title: 'in a unit' },
            });
            expect(result.enqueued).toBe(1);
            sentInsideUnit = [...sent];
        });
        expect(deferred, 'the wake went through the engine').toHaveBeenCalledTimes(1);
        expect(sentInsideUnit).toEqual([]);
        await until(() => sent.length === 1, DELIVERY_BUDGET_MS);
        expect(sent).toEqual(['user_in_unit']);
        void engine;
    }, 20_000);
});
