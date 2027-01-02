// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IPubSub, PubSubHandler } from '@objectstack/spec/contracts';
import {
    METADATA_ACTIVATION_CLUSTER_CHANNEL,
    METADATA_ACTIVATION_REREAD_MS,
    MetadataActivationClusterSync,
} from './metadata-activation-cluster.js';

/** Delivers every publish to every subscriber, the publisher included. */
function sharedBus() {
    const handlers = new Set<PubSubHandler<any>>();
    const published: unknown[] = [];
    const bus = {
        publish: vi.fn(async (channel: string, payload: unknown) => {
            published.push(payload);
            for (const h of [...handlers]) void h({ channel, payload, publishedAt: 0 } as never);
        }),
        subscribe: vi.fn((channel: string, handler: PubSubHandler<any>) => {
            expect(channel).toBe(METADATA_ACTIVATION_CLUSTER_CHANNEL);
            handlers.add(handler);
            return () => { handlers.delete(handler); };
        }),
        close: async () => {},
    };
    return { bus: bus as unknown as IPubSub, publish: bus.publish, published, handlers };
}

function replica(metadataType = 'flow') {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const refresh = vi.fn(async (_attached: () => boolean): Promise<unknown> => undefined);
    return { sync: new MetadataActivationClusterSync({ metadataType, refresh, logger: () => logger }), refresh, logger };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe('MetadataActivationClusterSync', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('with no transport attached it reads nothing, says nothing and holds no timer', async () => {
        const { sync, refresh, logger } = replica();
        sync.announce();
        await sync.resync();
        expect(vi.getTimerCount()).toBe(0);
        expect(refresh).not.toHaveBeenCalled();
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('reads once on attach, and attaching the same transport again changes nothing', async () => {
        const { bus } = sharedBus();
        const { sync, refresh } = replica();
        sync.attach(bus, 'a');
        sync.attach(bus, 'a');
        await settle();
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(bus.subscribe).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(1);
    });

    it('a switch on one replica is read by its peers, not by itself and not by the other type', async () => {
        const { bus, published } = sharedBus();
        const a = replica();
        const b = replica();
        const actions = replica('action');
        a.sync.attach(bus, 'a');
        b.sync.attach(bus, 'b');
        actions.sync.attach(bus, 'b');
        await settle();
        for (const r of [a, b, actions]) r.refresh.mockClear();

        a.sync.announce();
        await settle();

        expect(published).toEqual([{ originNode: 'a', metadataType: 'flow' }]);
        expect(b.refresh).toHaveBeenCalledTimes(1);
        expect(a.refresh).not.toHaveBeenCalled();
        expect(actions.refresh).not.toHaveBeenCalled();
    });

    it('messages arriving during a read are answered by one more read after it', async () => {
        const { bus } = sharedBus();
        const a = replica();
        const b = replica();
        a.sync.attach(bus, 'a');
        b.sync.attach(bus, 'b');
        await settle();
        b.refresh.mockClear();
        let release = () => {};
        b.refresh.mockImplementationOnce(() => new Promise<void>((r) => { release = r; }));

        for (let i = 0; i < 4; i++) a.sync.announce();
        await settle();
        expect(b.refresh).toHaveBeenCalledTimes(1);
        release();
        await settle();
        expect(b.refresh).toHaveBeenCalledTimes(2);
    });

    it('reads again on the timer and on a resync, so a lost message is made up for', async () => {
        const { bus } = sharedBus();
        const { sync, refresh } = replica();
        sync.attach(bus, 'a');
        await settle();
        refresh.mockClear();
        await vi.advanceTimersByTimeAsync(METADATA_ACTIVATION_REREAD_MS);
        expect(refresh).toHaveBeenCalledTimes(1);
        await sync.resync();
        expect(refresh).toHaveBeenCalledTimes(2);
        // The card's bound: a switch made during an outage lands within 60 s of its end.
        expect(METADATA_ACTIVATION_REREAD_MS).toBeLessThan(60_000);
    });

    it('a read that keeps failing is said once, tried again, and said again when it recovers', async () => {
        const { bus } = sharedBus();
        const { sync, refresh, logger } = replica();
        refresh.mockRejectedValueOnce(new Error('db down')).mockRejectedValueOnce(new Error('db down'));
        sync.attach(bus, 'a');
        await settle();
        await vi.advanceTimersByTimeAsync(METADATA_ACTIVATION_REREAD_MS);
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn.mock.calls[0]![1]).toEqual({ error: 'db down' });
        expect(logger.info).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(METADATA_ACTIVATION_REREAD_MS);
        expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it('a publish that fails, rejecting or throwing, never reaches the caller', async () => {
        const { bus, publish } = sharedBus();
        const { sync, logger } = replica();
        sync.attach(bus, 'a');
        publish.mockRejectedValueOnce(new Error('redis down'));
        sync.announce();
        publish.mockImplementationOnce(() => { throw new Error('closed'); });
        sync.announce();
        await settle();
        expect(logger.warn).toHaveBeenCalledTimes(2);
    });

    it('detach ends the subscription and the timer, and tells a read under way', async () => {
        const { bus, handlers, publish } = sharedBus();
        const { sync, refresh } = replica();
        let release = () => {};
        let stillAttached: (() => boolean) | undefined;
        refresh.mockImplementationOnce((attached) => {
            stillAttached = attached;
            return new Promise<void>((r) => { release = r; });
        });
        const detach = sync.attach(bus, 'a');
        expect(stillAttached?.()).toBe(true);
        void sync.resync(); // asks for another read, which must not follow the detach
        detach();
        detach();
        expect(stillAttached?.()).toBe(false);
        release();
        await vi.advanceTimersByTimeAsync(METADATA_ACTIVATION_REREAD_MS * 2);
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(handlers.size).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
        sync.announce();
        expect(publish).not.toHaveBeenCalled();
    });
});
