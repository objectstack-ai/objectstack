// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45146] A dispatcher does not begin a send whose claim has ended: another
 * server may have taken the row. The send in flight when it ends still goes
 * out, and a channel other than the inbox stays at-least-once.
 */

import { describe, expect, it } from 'vitest';
import type { MessagingChannel } from './channel.js';
import { NotificationDispatcher } from './dispatcher.js';
import { HttpDispatcher } from './http-dispatcher.js';
import { MemoryHttpOutbox } from './memory-http-outbox.js';
import { MemoryNotificationOutbox } from './memory-outbox.js';

const TTL = 5_000;

describe('a claim that ended while the batch was being sent', () => {
    /** Three emails; the clock stands `sendMs` later after each send. */
    async function emailRig(sendMs: number, digest = false) {
        let t = 1_000_000;
        const outbox = new MemoryNotificationOutbox(1, () => t);
        for (const n of ['n1', 'n2', 'n3']) {
            await outbox.enqueue({
                notificationId: n, recipientId: `${n}@company.example`, channel: 'email', payload: { title: n },
                ...(digest ? { digestKey: `${n}|email|w`, notBefore: t } : {}),
            });
        }
        const sent: string[] = [];
        const email: MessagingChannel = {
            id: 'email',
            async send(_ctx, { notification }) {
                sent.push(notification.title);
                t += sendMs;
                return { ok: true };
            },
            classifyError: () => 'retryable',
        };
        const dispatcher = new NotificationDispatcher({
            nodeId: 'a',
            outbox,
            channels: { getChannel: () => email },
            channelContext: { logger: { info() {}, warn() {}, error() {} } },
            now: () => t,
            partitionCount: 1,
            claimTtlMs: TTL,
        });
        return { outbox, sent, dispatcher };
    }

    for (const digest of [false, true]) {
        it(`leaves the rest of the batch unsent and the next claim sends it (${digest ? 'digests' : 'single rows'})`, async () => {
            const { outbox, sent, dispatcher } = await emailRig(TTL / 2 + 1, digest);

            await dispatcher.tick();
            // The second send ends past the claim, so the third is not begun.
            expect(sent).toEqual(['n1', 'n2']);

            await dispatcher.tick();
            expect(sent).toEqual(['n1', 'n2', 'n3']);
            expect(await outbox.list({ status: 'success' })).toHaveLength(3);
        });
    }

    it('sends the whole batch while the claim stands', async () => {
        const { sent, dispatcher } = await emailRig(TTL / 2);
        await dispatcher.tick();
        expect(sent).toEqual(['n1', 'n2', 'n3']);
    });

    it('holds for the HTTP dispatcher', async () => {
        let t = 1_000_000;
        const outbox = new MemoryHttpOutbox();
        for (const n of ['h1', 'h2', 'h3']) {
            await outbox.enqueue({ source: 'flow', refId: n, dedupKey: n, url: `https://receiver.example/${n}`, payload: {} });
        }
        const posted: string[] = [];
        const dispatcher = new HttpDispatcher({
            nodeId: 'a',
            outbox,
            fetchImpl: async (url) => {
                posted.push(url);
                t += TTL / 2 + 1;
                return { ok: true, status: 200, async text() { return 'ok'; } };
            },
            now: () => t,
            partitionCount: 1,
            claimTtlMs: TTL,
        });

        await dispatcher.tick();
        expect(posted).toHaveLength(2);
        await dispatcher.tick();
        expect(new Set(posted).size).toBe(3);
        expect(posted).toHaveLength(3);
    });
});
