// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A reference in metadata names a credential of the app, never a setting of the
 * platform. Held here on the real host, the real `rest` provider and a real
 * HTTP receiver; every road a reference takes through the automation service is
 * held in that package's own table (`platform-env-name-references.test.ts`).
 *
 * The values are obvious dummies.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ConnectorRestPlugin } from './connector-rest-plugin.js';

const PLATFORM_NAME = 'OS_PIN_REST_PLATFORM_SETTING';
const APP_NAME = 'PIN_REST_APP_TOKEN';
const DUMMY = 'dummy-rest-value-0001';

describe('a reference in metadata names a credential of the app, never a setting of the platform', () => {
    let receiver: Server;
    let received: Array<string | undefined>;
    let baseUrl: string;

    beforeEach(async () => {
        received = [];
        vi.stubEnv('OS_CONNECTOR_ENV_CREDENTIALS', `${PLATFORM_NAME},${APP_NAME}`);
        receiver = createServer((req, res) => {
            received.push(req.headers.authorization);
            res.setHeader('content-type', 'application/json');
            res.end('{}');
        });
        await new Promise<void>((done) => { receiver.listen(0, '127.0.0.1', done); });
        baseUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
    });
    afterEach(async () => {
        vi.unstubAllEnvs();
        await new Promise((done) => { receiver.close(done); });
    });

    async function dispatch(credentialRef: string) {
        const declared = [{
            name: 'billing', label: 'Billing API', type: 'api', provider: 'rest',
            providerConfig: { baseUrl }, auth: { type: 'bearer', credentialRef },
        }];
        const kernel = new LiteKernel();
        kernel.use(new AutomationServicePlugin());
        kernel.use(new ConnectorRestPlugin());
        kernel.use({
            name: 'test.metadata',
            type: 'standard',
            version: '1.0.0',
            dependencies: [],
            async init(ctx: any) {
                ctx.registerService('objectql', { registry: { listItems: (t: string) => (t === 'connector' ? declared : []) } });
            },
            async start() {},
        } as never);
        await kernel.bootstrap();
        try {
            const engine = kernel.getService<AutomationEngine>('automation');
            await engine.resolveConnectorAction('billing', 'request')?.({ path: '/invoices' }, {} as never);
            return engine.getConnectorDegradedReason('billing');
        } finally {
            await kernel.shutdown();
        }
    }

    it('a platform name is not read from the environment, and the instance is degraded', async () => {
        vi.stubEnv(PLATFORM_NAME, DUMMY);
        const reason = await dispatch(PLATFORM_NAME);
        expect(received).toEqual([]);
        expect(reason).toContain(`credential '${PLATFORM_NAME}' names a setting of the platform`);
        expect(reason).not.toContain(DUMMY);
    });

    it('CONTROL: a name of the app is read from the environment and sent', async () => {
        vi.stubEnv(APP_NAME, DUMMY);
        expect(await dispatch(APP_NAME)).toBeUndefined();
        expect(received).toEqual([`Bearer ${DUMMY}`]);
    });
});
