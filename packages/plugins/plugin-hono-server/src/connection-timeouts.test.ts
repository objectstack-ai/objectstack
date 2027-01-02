// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The connection timeouts (`./connection-timeouts.ts`): the defaults, where an
 * operator sets them, how a bad value is refused, and that the listener which
 * is really bound carries them.
 */

import type { Server } from 'node:http';
import { connect } from 'node:net';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { HonoHttpServer } from './adapter';
import { HonoServerPlugin } from './hono-plugin';
import { resolveConnectionTimeouts } from './connection-timeouts';

const nodeServerOf = (server: HonoHttpServer): Server => (server as unknown as { server: Server }).server;

let open: HonoHttpServer | undefined;
afterEach(async () => {
    vi.unstubAllEnvs();
    await open?.close();
    open = undefined;
});

async function listening(server: HonoHttpServer): Promise<HonoHttpServer> {
    open = server;
    await server.listen(0);
    return server;
}

describe('what the timeouts resolve to', () => {
    it('by default an idle connection outlives a proxy that keeps its own for 60 s', () => {
        expect(resolveConnectionTimeouts({}, {})).toEqual({ keepAliveTimeoutMs: 65_000, headersTimeoutMs: 66_000 });
        expect(resolveConnectionTimeouts({}, { OS_HTTP_KEEP_ALIVE_TIMEOUT_MS: ' ' }).keepAliveTimeoutMs).toBe(65_000);
    });

    it('the environment variables set them, and an option wins over its variable', () => {
        const env = { OS_HTTP_KEEP_ALIVE_TIMEOUT_MS: '90000', OS_HTTP_HEADERS_TIMEOUT_MS: '20000' };
        expect(resolveConnectionTimeouts({}, env)).toEqual({ keepAliveTimeoutMs: 90_000, headersTimeoutMs: 20_000 });
        expect(resolveConnectionTimeouts({ keepAliveTimeoutMs: 5_000 }, env)).toEqual({ keepAliveTimeoutMs: 5_000, headersTimeoutMs: 20_000 });
    });

    it.each([
        ['follows a raised idle timeout', 120_000, 121_000],
        ['stays at 60 s under a lowered one', 5_000, 60_000],
        ['stops at the 5 minutes a whole request may take', 3_600_000, 300_000],
    ])('an unset headers timeout %s', (_label, keepAliveTimeoutMs, headersTimeoutMs) => {
        expect(resolveConnectionTimeouts({ keepAliveTimeoutMs }, {}).headersTimeoutMs).toBe(headersTimeoutMs);
    });

    it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31])('an option of %s is refused, naming it', (value) => {
        expect(() => new HonoServerPlugin({ keepAliveTimeoutMs: value })).toThrow(/^keepAliveTimeoutMs must be a whole number of milliseconds/);
        expect(() => new HonoServerPlugin({ headersTimeoutMs: value })).toThrow(/^headersTimeoutMs must be a whole number of milliseconds/);
    });

    it.each(['65s', '0', '-5', '1e5'])('an environment value of %j is refused, naming the variable', (raw) => {
        expect(() => resolveConnectionTimeouts({}, { OS_HTTP_KEEP_ALIVE_TIMEOUT_MS: raw })).toThrow(/^OS_HTTP_KEEP_ALIVE_TIMEOUT_MS must be/);
        expect(() => resolveConnectionTimeouts({}, { OS_HTTP_HEADERS_TIMEOUT_MS: raw })).toThrow(/^OS_HTTP_HEADERS_TIMEOUT_MS must be/);
    });
});

describe('the bound listener carries them', () => {
    it('the defaults', async () => {
        const node = nodeServerOf(await listening(new HonoHttpServer(0)));
        expect(node.keepAliveTimeout).toBe(65_000);
        expect(node.headersTimeout).toBe(66_000);
    });

    it('the environment of a host that passes nothing', async () => {
        vi.stubEnv('OS_HTTP_KEEP_ALIVE_TIMEOUT_MS', '90000');
        const node = nodeServerOf(await listening(new HonoHttpServer(0)));
        expect(node.keepAliveTimeout).toBe(90_000);
        expect(node.headersTimeout).toBe(91_000);
    });

    it('the plugin options', async () => {
        const plugin = new HonoServerPlugin({ keepAliveTimeoutMs: 70_000, headersTimeoutMs: 30_000 });
        const node = nodeServerOf(await listening((plugin as unknown as { server: HonoHttpServer }).server));
        expect(node.keepAliveTimeout).toBe(70_000);
        expect(node.headersTimeout).toBe(30_000);
    });

    it('a lowered timeout really closes an idle connection', async () => {
        const server = new HonoHttpServer(0);
        server.setConnectionTimeouts({ keepAliveTimeoutMs: 50 });
        server.getRawApp().get('/ping', (c) => c.text('pong'));
        await listening(server);
        const received = await new Promise<string>((resolve, reject) => {
            let text = '';
            const socket = connect(server.getPort(), '127.0.0.1', () => socket.write('GET /ping HTTP/1.1\r\nHost: localhost\r\n\r\n'));
            socket.on('data', (chunk) => { text += chunk.toString(); });
            socket.on('error', reject);
            // Only the server ends this connection: the client never does.
            socket.on('close', () => resolve(text));
        });
        expect(received).toContain('pong');
        expect(received.toLowerCase()).toContain('connection: keep-alive');
    });
});
