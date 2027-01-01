// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SqlHttpOutbox } from './sql-http-outbox.js';
import { HttpDelivery } from './objects/http-delivery.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { HttpDispatcher } from './http-dispatcher.js';
import type { FetchImpl } from './http-sender.js';

/**
 * A receiver may answer bytes that are no text. The delivery row keeps the start
 * of the answer in a text field, which takes no NUL character, so the outcome of
 * such a delivery could not be recorded and it was sent again.
 */
describe('HTTP outbox — an answer that holds the NUL character', () => {
    let engine: ObjectQL | undefined;
    afterEach(async () => { await engine?.destroy(); engine = undefined; });

    it('is recorded, with the character replaced, and the delivery is done', async () => {
        engine = new ObjectQL();
        engine.registerDriver(
            new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
            true,
        );
        await engine.init();
        engine.registry.registerObject(HttpDelivery as any, '@objectstack/service-messaging');
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        const outbox = new SqlHttpOutbox(engine as any, { partitionCount: 1 });
        await outbox.enqueue({
            source: 'flow', refId: 'node_1', dedupKey: 'nul', url: 'https://receiver.test/hook', method: 'POST', payload: { a: 1 },
        });
        let sent = 0;
        const fetchImpl: FetchImpl = async () => {
            sent += 1;
            return { ok: true, status: 200, async text() { return 'GIF\u0000\u0001'; } };
        };
        await new HttpDispatcher({ nodeId: 'n1', outbox, fetchImpl, partitionCount: 1 }).tick();

        expect(sent).toBe(1);
        const [row] = await outbox.list();
        expect(row).toMatchObject({ status: 'success', attempts: 1, responseBody: 'GIF\uFFFD\u0001' });
    });
});
