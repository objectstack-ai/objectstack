// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where this transport opens the request's grant-rows scope (`@objectstack/core`
 * `request-grant-rows.ts`), through the real Hono app: around one inbound
 * request, and never longer.
 *
 * What these pins hold, on an engine double that counts its `sys_member` reads:
 *
 *  1. ⭐ Two resolutions of one person inside one request read the rows once.
 *  2. The next request reads them again.
 *  3. A request served in process from inside a route reads for itself.
 *  4. Work that outlives the request reads for itself.
 */

import { describe, it, expect } from 'vitest';
import { resolveAuthzContext, resolveUserAuthzGrants } from '@objectstack/core';
import type { IHttpRequest, IHttpResponse } from '@objectstack/core';

import { HonoHttpServer } from './adapter';

/** An engine double with the two seams the observer needs: the write epoch and `registerMiddleware`. */
function countingEngine() {
  const engine = {
    memberReads: 0,
    writeEpoch: {
      current: 0,
      bump(_reason: string) { this.current += 1; },
      subscribe(_listener: unknown) { return () => {}; },
    },
    registerMiddleware(_fn: unknown) {},
    async find(object: string) {
      if (object === 'sys_member') engine.memberReads += 1;
      return [];
    },
    async findOne() { return null; },
  };
  return engine;
}

/** A server as `HonoServerPlugin` composes it, the seam installed before any route. */
async function serverWith() {
  const engine = countingEngine();
  // `bypassGrantsCache` keeps the process-wide envelope cache out of the count.
  const resolve = () => resolveUserAuthzGrants(engine, 'u1', { bypassGrantsCache: true });
  // The first `resolveAuthzContext` naming an engine registers its write
  // observer, as a booted kernel's first request does. A scope older than the
  // observer holds nothing.
  await resolveAuthzContext({ ql: engine, headers: new Headers() } as Parameters<typeof resolveAuthzContext>[0]);
  engine.memberReads = 0;
  const server = new HonoHttpServer(0);
  server.installMiddlewareSeam();
  return { server, engine, resolve };
}

const call = (server: HonoHttpServer, path: string) =>
  server.getRawApp().fetch(new Request(`http://localhost${path}`));

describe('the transport holds a person\'s grant rows for one inbound request', () => {
  it('⭐ two resolutions inside one request read the rows once, and the next request reads them again', async () => {
    const { server, engine, resolve } = await serverWith();
    server.get('/api/v1/twice', async (_req: IHttpRequest, res: IHttpResponse) => {
      await resolve();
      await resolve();
      res.json({ ok: true });
    });
    await call(server, '/api/v1/twice');
    expect(engine.memberReads).toBe(1);
    await call(server, '/api/v1/twice');
    expect(engine.memberReads).toBe(2);
  });

  it('a request served in process from inside a route reads for itself', async () => {
    const { server, engine, resolve } = await serverWith();
    server.get('/api/v1/inner', async (_req: IHttpRequest, res: IHttpResponse) => {
      await resolve();
      res.json({ inner: true });
    });
    server.get('/api/v1/outer', async (_req: IHttpRequest, res: IHttpResponse) => {
      await resolve();
      await call(server, '/api/v1/inner');
      await resolve();
      res.json({ outer: true });
    });
    await call(server, '/api/v1/outer');
    // One read for the outer request, one for the inner.
    expect(engine.memberReads).toBe(2);
  });

  it('work that outlives the request reads for itself', async () => {
    const { server, engine, resolve } = await serverWith();
    let answered = () => {};
    const afterAnswer = new Promise<void>((done) => { answered = done; });
    let detached: Promise<unknown> = Promise.resolve();
    server.get('/api/v1/detached', async (_req: IHttpRequest, res: IHttpResponse) => {
      await resolve();
      detached = afterAnswer.then(resolve);
      res.json({ ok: true });
    });
    await call(server, '/api/v1/detached');
    expect(engine.memberReads).toBe(1);
    answered();
    await detached;
    expect(engine.memberReads).toBe(2);
  });
});
