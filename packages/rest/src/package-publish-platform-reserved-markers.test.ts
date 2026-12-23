// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] `POST /api/v1/packages/publish` refuses an author's package that
 * declares a platform-reserved marker — a namespace `ManifestSchema.namespace`
 * reserves ("base", "system", "sys"), `scope: 'system'`, or an id under
 * `com.objectstack.` — before the package service is asked. The predicate is
 * the install doors' and `os package publish`'s
 * (`platformReservedMarkerRefusal`, `@objectstack/metadata-core`).
 */

import { describe, it, expect, vi } from 'vitest';
import { ApiErrorSchema, BaseResponseSchema, envelopeViolations } from '@objectstack/spec/api';
import type { RouteHandler } from '@objectstack/spec/contracts';
import { registerPackageRoutes } from './package-routes.js';

const PUBLISH = '/api/v1/packages/publish';

const CLEARS_THE_GATE = async () => ({
  userId: 'u_pkg',
  systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'],
});

function mount(svc: Record<string, unknown>) {
  const routes = new Map<string, RouteHandler>();
  const server = {
    get: (p: string, h: RouteHandler) => { routes.set(`GET:${p}`, h); },
    post: (p: string, h: RouteHandler) => { routes.set(`POST:${p}`, h); },
    put: (p: string, h: RouteHandler) => { routes.set(`PUT:${p}`, h); },
    delete: (p: string, h: RouteHandler) => { routes.set(`DELETE:${p}`, h); },
    patch: () => {},
    use: () => {},
    listen: async () => {},
    close: async () => {},
  } as any;
  registerPackageRoutes(server, () => svc as any, '/api/v1', { resolveTenancyPosture: async () => undefined, resolveExecutionContext: CLEARS_THE_GATE } as any);
  return routes;
}

async function publishWith(manifest: Record<string, unknown>) {
  const publish = vi.fn(async (data: { manifest: { version: string } }) => ({ success: true, version: data.manifest.version }));
  const handler = mount({ publish }).get(`POST:${PUBLISH}`);
  if (!handler) throw new Error(`no handler for POST ${PUBLISH}`);
  const captured: { status: number; body: any } = { status: 0, body: undefined };
  const res: any = {
    json(data: any) { captured.body = data; },
    send() {},
    status(code: number) { captured.status = code; return res; },
    header() { return res; },
  };
  await handler(
    { params: {}, query: {}, headers: {}, method: 'POST', path: PUBLISH, body: { manifest, metadata: { objects: [] } } } as any,
    res,
  );
  return { ...captured, publish };
}

function expectReserved(r: Awaited<ReturnType<typeof publishWith>>, marker: string, value: string) {
  expect(r.status, JSON.stringify(r.body)).toBe(400);
  expect(BaseResponseSchema.safeParse(r.body).success).toBe(true);
  expect(envelopeViolations(r.body)).toEqual([]);
  expect(ApiErrorSchema.safeParse(r.body?.error).success).toBe(true);
  expect(r.body.error.code).toBe('INVALID_REQUEST');
  expect(r.body.error.message).toContain('reserved for the platform');
  expect(r.body.error.message).toContain(value);
  expect(r.body.error.message).toContain('Nothing was published.');
  expect(r.body.error.details).toMatchObject({ marker });
  expect(r.publish).not.toHaveBeenCalled();
}

const own = (over: Record<string, unknown> = {}) => ({ id: 'com.acme.helpdesk', version: '1.0.0', namespace: 'helpdesk', ...over });

describe('[#40601] POST /api/v1/packages/publish refuses a platform-reserved marker before publishing', () => {
  for (const ns of ['sys', 'base', 'system']) {
    it(`namespace '${ns}' → 400 INVALID_REQUEST, the package service never asked`, async () => {
      expectReserved(await publishWith(own({ namespace: ns })), 'namespace', `namespace: '${ns}'`);
    });
  }

  it("scope 'system' → 400 INVALID_REQUEST", async () => {
    expectReserved(await publishWith(own({ scope: 'system' })), 'scope', "scope: 'system'");
  });

  it("an id under 'com.objectstack.' → 400 INVALID_REQUEST naming the id", async () => {
    expectReserved(await publishWith(own({ id: 'com.objectstack.helpdesk' })), 'id', 'com.objectstack.helpdesk');
  });

  it('CONTROL: the same package under its own id, namespace and scope publishes', async () => {
    const r = await publishWith(own({ scope: 'project' }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.publish).toHaveBeenCalledTimes(1);
  });
});
