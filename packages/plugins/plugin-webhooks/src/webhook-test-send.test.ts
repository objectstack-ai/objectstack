// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40711] The webhook test send (`sendWebhookTest`), end to end on the real
 * delivery path: a REAL `ObjectQL` engine over a REAL `SqlDriver` (SQLite),
 * the real `sys_webhook` and `sys_http_delivery` schemas, the engine's
 * encrypted credential channel (a reversible test cipher), the real
 * `MessagingService` over the real `SqlHttpOutbox`, and the real
 * `HttpDispatcher` sending to a REAL loopback receiver through its egress
 * guard.
 *
 * The card's rule is that a test is never a hand-built request: it goes
 * through the outbox, the egress guard, the signing and the delivery ledger an
 * ordinary event goes through. So each claim here is read where that path
 * leaves it — the bytes the receiver got, the signature recomputed over them,
 * the `sys_http_delivery` row — and the dispatcher is woken exactly as the
 * plugin wakes it (`setHttpOutbox`'s `onEnqueued`), never ticked by hand.
 *
 * What this pins:
 *  1. delivered: the receiver gets one POST carrying the synthetic test body,
 *     `X-Objectstack-Event: webhook.test`, the webhook's own custom headers and
 *     a signature that verifies with its signing secret; the answer says
 *     `delivered` with the receiver's status; the row is the webhook's, labelled
 *     `webhook.test`, its event column `webhook.test`, in its organization;
 *  2. refused with status: a receiver answering 500 is `not_delivered` with
 *     `responseCode: 500`, and the row walks the ordinary retry schedule;
 *  3. the egress guard applies: with the default guard, a loopback URL is
 *     refused before any byte is sent (`EGRESS_REFUSED`), `not_delivered`;
 *  4. an inactive webhook is tested (the button is how an operator checks one
 *     before switching it on);
 *  5. reach: an unknown id and a webhook of another organization are both 404,
 *     nothing enqueued;
 *  6. a webhook that cannot send is 409 and nothing is enqueued: retired GET,
 *     a signing secret that does not resolve, a retired cleartext secret;
 *  7. no delivery queue: 503;
 *  8. the wait is bounded: a receiver that has not answered by then is
 *     `sending`, and the row finishes on its own afterwards.
 */

import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createEgressGuard, createEnvEgressPolicy } from '@objectstack/core/egress';
import type { CryptoContext, CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';
import {
    HTTP_SIGNATURE_HEADER,
    HttpDelivery,
    HttpDispatcher,
    MessagingService,
    SqlHttpOutbox,
    signHttpBody,
} from '@objectstack/service-messaging';
import { SysWebhook, SysHttpDeliveryWebhookLink } from './sys-webhook.object.js';
import { serializeHeaders } from './webhook-headers.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import {
    WEBHOOK_TEST_DEDUP_PREFIX,
    WEBHOOK_TEST_LABEL,
    WEBHOOK_TEST_NO_ORGANIZATION_MESSAGE,
    sendWebhookTest,
} from './webhook-test-send.js';

const SYSTEM = { context: { isSystem: true } };
const OTHER_ORG = 'org_other';
const SECRET = 'whsec_40711_receiver_key';
const silent = { info() {}, warn() {}, error() {}, debug() {} } as any;

/** A logger that keeps what the send reports, to pin that a swallowed fault reaches the server log. */
function capturingLogger() {
    const warnings: Array<{ message: string; meta?: Record<string, unknown> }> = [];
    return { warnings, warn(message: string, meta?: Record<string, unknown>) { warnings.push({ message, meta }); } };
}

// ── a real receiver ──────────────────────────────────────────────────────────

interface Received { method: string; path: string; headers: IncomingHttpHeaders; body: string }
let server: Server;
let base: string;
let received: Received[] = [];
/** What the receiver answers next: a status, or `hang` to answer only after `release()`. */
let answer: { status: number } | 'hang' = { status: 200 };
let release: () => void = () => {};

beforeAll(async () => {
    server = createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
            received.push({ method: req.method ?? '', path: req.url ?? '', headers: req.headers, body });
            const reply = (status: number) => { res.writeHead(status, { 'content-type': 'text/plain' }); res.end('ok'); };
            if (answer === 'hang') release = () => { release = () => {}; reply(200); };
            else reply(answer.status);
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    release();
    await new Promise<void>((resolve) => server.close(() => resolve()));
});

// ── the real engine, outbox and dispatcher ──────────────────────────────────

/** A reversible cipher: the engine's secret channel runs for real, only the key material is fake. */
function testCrypto(): ICryptoProvider {
    let n = 0;
    return {
        async encrypt(plain: string, _ctx: CryptoContext): Promise<CryptoHandle> {
            n += 1;
            return { id: `sec_${n}`, kmsKeyId: 'local', alg: 'test-b64', version: 1, ciphertext: Buffer.from(plain, 'utf8').toString('base64') };
        },
        async decrypt(handle: CryptoHandle): Promise<string> { return Buffer.from(handle.ciphertext, 'base64').toString('utf8'); },
        async rotateKey(handle: CryptoHandle): Promise<CryptoHandle> { return { ...handle, version: handle.version + 1 }; },
        digest(plain: string): string { return `d:${plain.length}`; },
        async keyedDigest(plain: string): Promise<string> { return `k:${plain.length}`; },
    };
}

const sysSecretObject = {
    name: 'sys_secret', label: 'Secret',
    fields: {
        namespace: { type: 'text' as const, label: 'Namespace' },
        key: { type: 'text' as const, label: 'Key' },
        kms_key_id: { type: 'text' as const, label: 'KMS' },
        alg: { type: 'text' as const, label: 'Alg' },
        version: { type: 'number' as const, label: 'Version' },
        ciphertext: { type: 'textarea' as const, label: 'Ciphertext' },
    },
};

const teardown: Array<() => Promise<void>> = [];
afterEach(async () => {
    received = [];
    answer = { status: 200 };
    while (teardown.length) await teardown.pop()!();
});

async function bootDeliveryPath(opts: { egress?: 'allow-loopback' | 'default'; outbox?: boolean } = {}) {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(sysSecretObject as any, 'test');
    engine.registry.registerObject(SysWebhook as any, 'test');
    engine.registry.registerObject(HttpDelivery as any, 'test');
    // [#40712] The delivery → webhook lookup, as the plugin's manifest contributes it.
    engine.registry.registerObjectExtension(SysHttpDeliveryWebhookLink as any, 'test');
    engine.setCryptoProvider(testCrypto());
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    await engine.getDriverForObject('sys_organization')!.create('sys_organization', { id: OTHER_ORG, name: 'Other' });

    const messaging = new MessagingService({ logger: silent });
    const outbox = new SqlHttpOutbox(engine as any, { partitionCount: 1 });
    const dispatcher = new HttpDispatcher({
        nodeId: 'n1',
        outbox,
        partitionCount: 1,
        intervalMs: 20,
        maxIdleIntervalMs: 50,
        ...(opts.egress === 'default' ? {} : { egress: createEgressGuard({ policy: createEnvEgressPolicy({ allowedTargets: '127.0.0.1' }) }) }),
    });
    if (opts.outbox !== false) {
        // As the messaging plugin wires it: an enqueue wakes the dispatcher.
        messaging.setHttpOutbox(outbox, { onEnqueued: () => dispatcher.wake() });
        dispatcher.start();
    }
    teardown.push(async () => { await dispatcher.stop(); await driver.disconnect(); });

    const deliveries = async () => (await engine.find('sys_http_delivery', {}, SYSTEM)) as any[];
    return { engine, messaging, deliveries, driver };
}

/** Insert a webhook the way Setup does: an engine write, so the secret fields go through the cipher. */
async function insertWebhook(engine: ObjectQL, row: Record<string, unknown>): Promise<string> {
    const created: any = await engine.insert('sys_webhook', {
        name: 'orders_hook',
        object_name: 'order',
        url: `${base}/hook`,
        method: 'post',
        active: true,
        // An active webhook names a trigger (`active_webhook_has_trigger`).
        triggers: ['create'],
        ...row,
    }, { context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID } } as any);
    return created.id;
}

const send = (path: Awaited<ReturnType<typeof bootDeliveryPath>>, webhookId: string, extra: Record<string, unknown> = {}) =>
    sendWebhookTest({ engine: path.engine as any, messaging: path.messaging, webhookId, tenantId: DEFAULT_ORGANIZATION_ID, ...extra });

describe('[#40711] a test send goes through the outbox, the egress guard and the signing', () => {
    it('delivered: one signed POST with the synthetic body, the webhook\'s headers and the test event; the row is the webhook\'s', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, {
            signing_secret: SECRET,
            headers_secret: serializeHeaders({ 'X-Receiver-Key': 'rk_1' }),
        });

        const answer = await send(path, id, { newId: () => 'test_1', now: () => new Date('2026-12-11T00:00:00.000Z') });

        expect(answer.status).toBe(200);
        const data = (answer.body as any).data;
        expect(data).toMatchObject({ status: 'success', attempts: 1, responseCode: 200, error: null, outcome: 'delivered' });

        expect(received).toHaveLength(1);
        const [hit] = received;
        expect(hit!.method).toBe('POST');
        expect(hit!.path).toBe('/hook');
        expect(hit!.headers['x-objectstack-event']).toBe(WEBHOOK_TEST_LABEL);
        expect(hit!.headers['x-receiver-key']).toBe('rk_1');
        expect(hit!.headers[HTTP_SIGNATURE_HEADER.toLowerCase()]).toBe(signHttpBody(hit!.body, SECRET));
        expect(JSON.parse(hit!.body)).toEqual({
            id: 'test_1',
            type: 'webhook.test',
            test: true,
            webhook: { id, name: 'orders_hook' },
            object: 'order',
            recordId: null,
            action: 'test',
            timestamp: '2026-12-11T00:00:00.000Z',
        });

        const rows = await path.deliveries();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            id: data.id,
            source: 'webhook',
            ref_id: id,
            // [#40712] Linked to the webhook, so its record lists the test send.
            webhook_id: id,
            label: 'webhook.test',
            event: 'webhook.test',
            dedup_key: `${WEBHOOK_TEST_DEDUP_PREFIX}test_1`,
            organization_id: DEFAULT_ORGANIZATION_ID,
            status: 'success',
        });
        // The secret is never on the row in the clear.
        expect(JSON.stringify(rows[0])).not.toContain(SECRET);
    });

    it('each press is its own delivery, never collapsed by the dedup key', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, {});
        await send(path, id);
        await send(path, id);
        expect(received).toHaveLength(2);
        expect((await path.deliveries()).map((r) => r.status)).toEqual(['success', 'success']);
    });

    it('refused with status: a receiver answering 500 is not_delivered with that status, and the row stays on the retry schedule', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, {});
        answer = { status: 500 };

        const result = await send(path, id);

        expect(result.status).toBe(200);
        expect((result.body as any).data).toMatchObject({ status: 'pending', attempts: 1, responseCode: 500, outcome: 'not_delivered' });
        expect((result.body as any).data.error).toEqual(expect.any(String));
        expect(received).toHaveLength(1);
    });

    it('the egress guard applies: under the default guard a loopback URL is refused before any byte is sent', async () => {
        const path = await bootDeliveryPath({ egress: 'default' });
        const id = await insertWebhook(path.engine, {});

        const result = await send(path, id);

        expect((result.body as any).data).toMatchObject({ status: 'dead', attempts: 1, responseCode: null, outcome: 'not_delivered' });
        expect((result.body as any).data.error).toMatch(/^EGRESS_REFUSED/);
        expect(received).toHaveLength(0);
    });

    it('an inactive webhook is tested: the button is how an operator checks one before switching it on', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, { active: false });
        const result = await send(path, id);
        expect((result.body as any).data.outcome).toBe('delivered');
        expect(received).toHaveLength(1);
    });

    // Stored before saving one on this object was refused: it is sent no record
    // change, and a test delivery, which carries no record, still goes out.
    it('a webhook stored on the delivery object is tested, one delivery and no more', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, { object_name: 'sys_http_delivery' });
        const result = await send(path, id);
        expect((result.body as any).data.outcome).toBe('delivered');
        expect(received).toHaveLength(1);
        expect(await path.deliveries()).toHaveLength(1);
    });

    it('the wait is bounded: a receiver that has not answered yet is `sending`, and the row finishes on its own', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, {});
        answer = 'hang';

        const result = await send(path, id, { waitMs: 300 });

        expect((result.body as any).data).toMatchObject({ outcome: 'sending', responseCode: null });
        release();
        const deliveryId = (result.body as any).data.id;
        const deadline = Date.now() + 5000;
        let row: any;
        while (Date.now() < deadline) {
            row = (await path.deliveries()).find((r) => r.id === deliveryId);
            if (row?.status === 'success') break;
            await new Promise((r) => setTimeout(r, 25));
        }
        expect(row?.status).toBe('success');
    });

    it('a read-back that throws after the enqueue answers `sending`, not a server error: the test was sent', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, {});
        const engine = path.engine as any;
        const readsBackFail = new Proxy(engine, {
            get(target, prop, receiver) {
                if (prop !== 'findOne') return Reflect.get(target, prop, receiver);
                return (object: string, ...rest: unknown[]) => object === 'sys_http_delivery'
                    ? Promise.reject(new Error('read-back failed'))
                    : target.findOne(object, ...rest);
            },
        });

        const logger = capturingLogger();

        const result = await sendWebhookTest({ engine: readsBackFail, messaging: path.messaging, webhookId: id, tenantId: DEFAULT_ORGANIZATION_ID, waitMs: 300, logger });

        expect(result.status).toBe(200);
        // Reported once, however many reads failed while the door waited.
        expect(logger.warnings).toEqual([{ message: expect.stringMatching(/could not be read back/), meta: { deliveryId: (result.body as any).data.id, error: 'read-back failed' } }]);
        expect((result.body as any).data).toMatchObject({ outcome: 'sending', status: 'pending', attempts: 0 });
        // Control: the delivery was queued and sent; only the read-back failed.
        const deliveryId = (result.body as any).data.id;
        expect((await path.deliveries()).map((r) => r.id)).toContain(deliveryId);
    });
});

describe('[#40711] what the test send refuses, and that a refusal enqueues nothing', () => {
    it('a caller admitted with no active organization: 403, nothing is read or sent', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, {});
        const engine = path.engine as any;
        let reads = 0;
        const counting = new Proxy(engine, {
            get(target, prop, receiver) {
                if (prop !== 'findOne') return Reflect.get(target, prop, receiver);
                return (...args: unknown[]) => { reads += 1; return target.findOne(...args); };
            },
        });

        for (const tenantId of [undefined, '']) {
            const result = await sendWebhookTest({ engine: counting, messaging: path.messaging, webhookId: id, tenantId });
            expect(result).toEqual({ status: 403, body: { success: false, error: { code: 'PERMISSION_DENIED', message: WEBHOOK_TEST_NO_ORGANIZATION_MESSAGE } } });
        }
        expect(reads).toBe(0);
        expect(await path.deliveries()).toEqual([]);
        expect(received).toHaveLength(0);
        // Control: the same webhook, from its own organization, sends.
        expect((await send(path, id)).status).toBe(200);
        expect(received).toHaveLength(1);
    });

    it('an unknown webhook id: 404', async () => {
        const path = await bootDeliveryPath();
        const result = await send(path, 'wh_nope');
        expect(result).toEqual({ status: 404, body: { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: "Webhook 'wh_nope' not found." } } });
        expect(await path.deliveries()).toEqual([]);
    });

    it('a webhook of another organization: 404, the same answer as an unknown id', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, {});
        await path.driver.update('sys_webhook', id, { organization_id: OTHER_ORG });

        const result = await send(path, id);

        expect(result.status).toBe(404);
        expect((result.body as any).error.code).toBe('RESOURCE_NOT_FOUND');
        expect(await path.deliveries()).toEqual([]);
        expect(received).toHaveLength(0);
    });

    it('⭐ control: the same webhook, tested from its own organization, sends', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, {});
        await path.driver.update('sys_webhook', id, { organization_id: OTHER_ORG });
        const result = await sendWebhookTest({ engine: path.engine as any, messaging: path.messaging, webhookId: id, tenantId: OTHER_ORG });
        expect((result.body as any).data.outcome).toBe('delivered');
    });

    it('a webhook stored with the retired GET method: 409 RESOURCE_CONFLICT naming the fix', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, {});
        await path.driver.update('sys_webhook', id, { method: 'get' });

        const result = await send(path, id);

        expect(result.status).toBe(409);
        expect((result.body as any).error.code).toBe('RESOURCE_CONFLICT');
        expect((result.body as any).error.message).toContain('set its method to POST');
        expect(await path.deliveries()).toEqual([]);
    });

    it('a signing secret that does not resolve: 409, never an unsigned test', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, {});
        await path.driver.update('sys_webhook', id, { signing_secret: 'secret:sec_gone' });
        const logger = capturingLogger();

        const result = await send(path, id, { logger });

        expect(result.status).toBe(409);
        // The answer names the remedy; the cause reaches the server log.
        expect(logger.warnings).toHaveLength(1);
        expect(logger.warnings[0]!.message).toMatch(/signing secret could not be read back/);
        expect(logger.warnings[0]!.meta).toMatchObject({ webhookId: id });
        expect(typeof logger.warnings[0]!.meta!.error).toBe('string');
        expect((result.body as any).error.code).toBe('RESOURCE_CONFLICT');
        expect((result.body as any).error.message).toMatch(/^Webhook 'orders_hook' cannot send, so no test was sent: its stored signing secret could not be read back/);
        expect((result.body as any).error.message).not.toContain('sec_gone');
        expect(await path.deliveries()).toEqual([]);
        expect(received).toHaveLength(0);
    });

    it('a signing secret still in the retired cleartext form: 409 naming the remedy', async () => {
        const path = await bootDeliveryPath();
        const id = await insertWebhook(path.engine, { definition_json: JSON.stringify({ secret: 'whsec_legacy' }) });

        const result = await send(path, id);

        expect(result.status).toBe(409);
        expect((result.body as any).error.message).toContain('retired cleartext form');
        expect(await path.deliveries()).toEqual([]);
    });

    it('no delivery queue on this server: 503 SERVICE_UNAVAILABLE', async () => {
        const path = await bootDeliveryPath({ outbox: false });
        const id = await insertWebhook(path.engine, {});
        const result = await send(path, id);
        expect(result.status).toBe(503);
        expect((result.body as any).error.code).toBe('SERVICE_UNAVAILABLE');
    });
});
