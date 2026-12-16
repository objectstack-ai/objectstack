// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#41627] A channel declares itself a chat channel (`MessagingChannel.kind`
// `'chat'`), and `MessagingService.getChatChannels()` lists the ones mounted
// right now. It is how a sender of "every chat channel" (the approval
// notifier, `@objectstack/plugin-approvals`) reaches each without naming a
// vendor: a package that adds a chat channel declares it and is listed.

import { describe, it, expect } from 'vitest';
import { MessagingService } from './messaging-service.js';
import { createSlackChannel } from './slack-channel.js';
import type { MessagingChannel } from './channel.js';

const silentLogger = () => ({ info: () => {}, warn: () => {}, error: () => {} });

function channel(id: string, kind?: 'chat'): MessagingChannel {
    return { id, ...(kind ? { kind } : {}), async send() { return { ok: true }; } };
}

describe('MessagingService.getChatChannels (#41627)', () => {
    it('lists the mounted channels that declare kind chat, direct and lazy, in registration order', () => {
        const service = new MessagingService({ logger: silentLogger() });
        service.registerChannel(channel('inbox'));
        service.registerChannel(channel('im_a', 'chat'));
        service.registerChannelProvider('email', () => channel('email'));
        service.registerChannelProvider('im_b', () => channel('im_b', 'chat'));
        expect(service.getChatChannels()).toEqual(['im_a', 'im_b']);
    });

    it('no chat channel mounted: an empty list', () => {
        const service = new MessagingService({ logger: silentLogger() });
        service.registerChannel(channel('inbox'));
        service.registerChannelProvider('email', () => channel('email'));
        expect(service.getChatChannels()).toEqual([]);
    });

    it('a lazy chat channel is listed only while its provider resolves it, read per call', () => {
        const service = new MessagingService({ logger: silentLogger() });
        let transport = false;
        const lazy = channel('im_lazy', 'chat');
        service.registerChannelProvider('im_lazy', () => (transport ? lazy : undefined));
        expect(service.getChatChannels()).toEqual([]);
        transport = true;
        expect(service.getChatChannels()).toEqual(['im_lazy']);
        transport = false;
        expect(service.getChatChannels()).toEqual([]);
    });

    it('a provider that throws is not mounted, so not listed', () => {
        const service = new MessagingService({ logger: silentLogger() });
        service.registerChannelProvider('im_broken', () => { throw new Error('boom'); });
        expect(service.getChatChannels()).toEqual([]);
    });

    it('an unregistered chat channel leaves the list', () => {
        const service = new MessagingService({ logger: silentLogger() });
        service.registerChannel(channel('im_a', 'chat'));
        service.unregisterChannel('im_a');
        expect(service.getChatChannels()).toEqual([]);
    });

    it('the slack channel declares itself a chat channel', () => {
        const slack = createSlackChannel({ store: {} as any });
        expect(slack.kind).toBe('chat');
        const service = new MessagingService({ logger: silentLogger() });
        service.registerChannel(slack);
        expect(service.getChatChannels()).toEqual(['slack']);
    });
});
