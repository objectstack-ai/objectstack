// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40893] `AuthPlugin` serves the task and note delete doors on its
 * `task-notes` slot (`ITaskNoteDoorsService.handleTaskNoteDoor`), for a kernel
 * with no `http.server`: the runtime dispatcher's `/work` domain forwards the
 * request here. The shape of `personal-view-door-member.test.ts`, on the real
 * composition (`AuthPlugin.init()` on a mock kernel context, `registerRoutes:
 * false`). What this pins:
 *  1. `init()` registers the slot with the member, exactly once;
 *  2. the member runs both doors: a request naming nobody answers the door's
 *     own `401 UNAUTHENTICATED`, byte for byte what the self-hosted mount
 *     (`mountTaskNoteDoors`, over the plugin's own deps) answers;
 *  3. a method or path that is not a door answers `404 ENDPOINT_NOT_FOUND`.
 *
 * The owner's removal and every refusal are pinned on a real runtime in
 * `task-note-doors.test.ts`, and through HTTP on both kernel shapes in
 * `@objectstack/qa-http-conformance`'s `hono-task-note-doors.conformance.test.ts`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { OwnRowDeleteRoutesDeps, PluginContext } from '@objectstack/core';
import type { ITaskNoteDoorsService } from '@objectstack/spec/contracts';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { AuthPlugin } from './auth-plugin';
import { mountTaskNoteDoors } from './task-note-door-member';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';

const SECRET = 'test-secret-at-least-32-chars-long!!';
const ORIGIN = 'http://localhost:3000';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function compose() {
  const engine = createMemoryEngine();
  const ctx = {
    registerService: vi.fn(),
    getService: vi.fn((name: string) => {
      if (name === 'data') return engine;
      if (name === 'manifest') return { register: vi.fn() };
      return undefined;
    }),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn(),
    trigger: vi.fn(),
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    getKernel: vi.fn(),
  } as unknown as PluginContext;
  const plugin = new AuthPlugin({ secret: SECRET, baseUrl: ORIGIN, registerRoutes: false } as never);
  await plugin.init(ctx);
  const calls = (ctx.registerService as ReturnType<typeof vi.fn>).mock.calls;
  const slot = calls.find(([name]) => name === 'task-notes')?.[1] as ITaskNoteDoorsService | undefined;
  return { plugin, ctx, slot, calls };
}

const request = (path: string, method = 'DELETE') =>
  new Request(`${ORIGIN}${path}`, { method, headers: { 'content-type': 'application/json' } });

async function snapshot(res: Response) {
  return { status: res.status, type: res.headers.get('content-type'), body: await res.text() };
}

describe('[#40893] AuthPlugin serves the task and note doors on its task-notes slot', () => {
  it('init() registers the slot with handleTaskNoteDoor, once, under registerRoutes: false', async () => {
    const { slot, calls } = await compose();
    expect(typeof slot?.handleTaskNoteDoor).toBe('function');
    expect(calls.map(([name]) => name).filter((name) => name === 'task-notes')).toHaveLength(1);
  });

  it('a request naming nobody: each door\'s own 401 UNAUTHENTICATED, the same bytes the self-hosted mount answers', async () => {
    const { plugin, ctx, slot } = await compose();
    const server = new HonoHttpServer(0);
    const deps = (plugin as unknown as { personalViewDoorDeps(): OwnRowDeleteRoutesDeps }).personalViewDoorDeps();
    mountTaskNoteDoors(server, deps, ctx.logger);
    for (const path of ['/api/v1/work/tasks/t_1', '/api/v1/work/notes/n_1']) {
      const viaMember = await snapshot(await slot!.handleTaskNoteDoor!(request(path)));
      expect(viaMember.status, path).toBe(401);
      expect(JSON.parse(viaMember.body)?.error?.code, path).toBe('UNAUTHENTICATED');
      const viaMount = await snapshot(await server.getRawApp().fetch(request(path)));
      expect(viaMember, path).toEqual(viaMount);
    }
  });

  it('a method or path that is not a door: 404 ENDPOINT_NOT_FOUND', async () => {
    const { slot } = await compose();
    for (const r of [request('/api/v1/work/tasks/t_1', 'GET'), request('/api/v1/work/tasks'), request('/api/v1/work/other/x_1')]) {
      const res = await slot!.handleTaskNoteDoor!(r);
      expect(res.status, `${r.method} ${new URL(r.url).pathname}`).toBe(404);
      expect((await res.json())?.error?.code).toBe('ENDPOINT_NOT_FOUND');
    }
  });
});
