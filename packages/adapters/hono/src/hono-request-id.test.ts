// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `createHonoApp` gives every request one id, by the main server's rule
 * (`@objectstack/plugin-hono-server`'s `src/request-id.ts`, whose own suite
 * pins the rule), and keeps the id of a request another lane already named.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { Hono } from 'hono';

vi.mock('@objectstack/runtime', () => ({
  HttpDispatcher: function HttpDispatcher() {
    return {
      getDiscoveryInfo: () => ({ version: '1.0', routes: {} }),
      handleAuth: vi.fn(),
      dispatch: async () => ({ handled: true, response: { status: 200, body: { ok: true } } }),
    };
  },
}));

import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { createHonoApp } from './index';

const URL_OF = 'http://hosted.test/api/v1/data/task';
const hostedApp = () =>
  createHonoApp({ kernel: { name: 'test-kernel' } as any, prefix: '/api/v1', cors: false });

describe('createHonoApp request ids', () => {
  const servers: HonoHttpServer[] = [];
  afterEach(async () => { while (servers.length > 0) await servers.pop()!.close(); });

  it('echoes a valid id and makes one otherwise', async () => {
    const app = hostedApp();
    expect((await app.request(URL_OF, { headers: { 'X-Request-Id': 'caller-1' } })).headers.get('x-request-id')).toBe('caller-1');
    expect((await app.request(URL_OF)).headers.get('x-request-id')).toMatch(/^req_[0-9a-f]{32}$/);
  });

  it('keeps an id the host set on the request before this app', async () => {
    const host = new Hono();
    host.all('*', (c) => {
      const request = new Request(c.req.raw);
      request.headers.set('x-request-id', 'host-1');
      return hostedApp().fetch(request);
    });
    const res = await host.request(URL_OF, { headers: { 'X-Request-Id': 'caller-1' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-request-id')).toBe('host-1');
  });

  it.each([
    ['handed the request', (outer: Hono, inner: Hono) => outer.all('/api/v1/*', (c) => inner.fetch(c.req.raw))],
    ['mounted as a route', (outer: Hono, inner: Hono) => outer.route('/', inner)],
    ['mounted as an app', (outer: Hono, inner: Hono) => outer.mount('/', inner.fetch)],
  ])('a request that passes both lanes keeps one id: the app %s', async (_label, compose) => {
    const inner: Array<string | null> = [];
    const server = new HonoHttpServer(0);
    servers.push(server);
    // Between the two lanes: what the inner one answered, before the outer one
    // writes its own.
    server.getRawApp().use('*', async (c, next) => {
      await next();
      inner.push(c.res.headers.get('x-request-id'));
    });
    compose(server.getRawApp(), hostedApp());
    await server.listen(0);

    // With a body: the outer lane's body limit hands on a rebuilt `Request`.
    for (const sent of [undefined, 'caller-2', 'a'.repeat(200)]) {
      const res = await fetch(`http://127.0.0.1:${server.getPort()}/api/v1/data/task`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(sent ? { 'X-Request-Id': sent } : {}) },
        body: '{}',
      });
      expect(res.status).toBe(200);
      const outer = res.headers.get('x-request-id');
      expect(outer).toMatch(sent === 'caller-2' ? /^caller-2$/ : /^req_[0-9a-f]{32}$/);
      expect(inner.pop()).toBe(outer);
    }
  });
});
