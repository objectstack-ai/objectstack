// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /packages/publish` HAS AN OWNER ON EVERY BOOT (#7563).
 *
 * ## The defect this pins shut
 *
 * On a live showcase boot, `POST /api/v1/packages/publish` answered **405**
 * with `Allow: DELETE, GET, HEAD, PATCH`. Not one of those verbs belongs to the
 * publish surface — `POST` is the only verb it has ever had. They are
 * `/packages/:id`'s method set, and the router offered them because with the
 * publish route unmounted that pattern was the only thing left matching the
 * path, with `id = "publish"`. So a caller was told "this path exists, use
 * another method", and every method on offer would have operated on a package
 * literally named `publish`.
 *
 * Two facts made it possible, and this file pins the repair of both:
 *
 *  1. The registrar was gated on `ctx.getService('package')` resolving at the
 *     ONE instant `RestApiPlugin.start()` ran. `objectstack serve` registers
 *     capability providers (`requires: ['marketplace']` → `PackageServicePlugin`)
 *     AFTER `createRestApiPlugin`, and start order follows registration order
 *     for plugins with no edge between them — so the deployments that DO
 *     compose a package service are exactly the ones that answered "no" at
 *     mount time. The service is now resolved per request.
 *  2. `POST /packages/publish` has no dispatcher twin, so "not mounted" did not
 *     degrade to a 404 the way the composition's own doc promised — it degraded
 *     to a sibling's 405. It therefore mounts unconditionally and answers its
 *     own honest 404 where no package service exists.
 *
 * ## The registrar mounts publish and NOTHING ELSE — pinned too (#14503)
 *
 * The three routes that used to sit beside publish behind a `package`-service
 * gate — `GET /packages`, `GET /packages/:id`, `DELETE /packages/:id` — are
 * gone from this registrar: they duplicated the dispatcher's `/packages`
 * domain at byte-identical patterns, the two had already diverged (404
 * wording, `{ package }` wrapper, `source` stamp), and the ruling on #14503
 * made the dispatcher domain the single implementation. A future edit that
 * "restores" any of them here, with or without a service, fails the
 * `mounts nothing but publish` cases below.
 */

// `.js` on the relative imports: under `moduleResolution: nodenext` an
// extension-less one does not resolve and every symbol it names becomes `any`.
import { describe, it, expect, vi } from 'vitest';
import { walledCatalogWriteVerdict } from '@objectstack/metadata-core';
import { registerPackageRoutes } from './package-routes.js';
import { mountAndRecordDirectRoutes } from './direct-mount-composition.js';

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------

function createMockServer() {
  return {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    patch: vi.fn(),
    use: vi.fn(),
    listen: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

/** A caller who clears the write gate, so every case reaches the route body. */
const AUTHED = {
  resolveTenancyPosture: async () => undefined,
  resolveExecutionContext: async () => ({ userId: 'u_pkg', systemPermissions: ['manage_metadata'] }),
};

function packageServiceStub() {
  return {
    list: vi.fn().mockResolvedValue([]),
    get: vi.fn().mockResolvedValue(null),
    publish: vi.fn().mockResolvedValue({ success: true }),
    delete: vi.fn().mockResolvedValue({ success: true }),
  };
}

/** Capture one response the way the direct-mount handlers write it. */
function captureRes() {
  const out: { status?: number; body?: any } = {};
  const res: any = {
    status(code: number) { out.status = code; return res; },
    json(body: any) { out.body = body; return res; },
    send(body: any) { out.body = body; return res; },
    header() { return res; },
  };
  return { res, out };
}

/** Drive the mounted publish handler with `body`. */
async function callPublish(
  server: ReturnType<typeof createMockServer>,
  body: unknown = {},
  path = '/api/v1/packages/publish',
) {
  const call = server.post.mock.calls.find((args: unknown[]) => args[0] === path);
  expect(call, `POST ${path} must be mounted for this case to mean anything`).toBeDefined();
  const { res, out } = captureRes();
  await (call as any)[1]({ method: 'POST', body, params: {}, query: {}, headers: {} }, res);
  return out;
}

/** Every `VERB /path` the registrar asked the server to mount. */
function mountedOn(server: ReturnType<typeof createMockServer>): string[] {
  const keys: string[] = [];
  for (const verb of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    for (const [path] of (server[verb] as any).mock.calls) keys.push(`${verb.toUpperCase()} ${path}`);
  }
  return keys;
}

// ---------------------------------------------------------------------------
// the publish path always has an owner
// ---------------------------------------------------------------------------

describe('#7563 — POST /packages/publish is mounted with or without a `package` service', () => {
  it('mounts on a boot that resolves no package service at all', () => {
    const server = createMockServer();
    const returned = registerPackageRoutes(server as any, () => undefined, '/api/v1', AUTHED);

    expect(mountedOn(server)).toContain('POST /api/v1/packages/publish');
    // #5822's identity holds on this branch too: what is reported IS what was
    // mounted, not a table describing a different set.
    expect(returned.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /api/v1/packages/publish']);
  });

  it('mounts nothing but publish when there is no service — the three former twins are the dispatcher\'s alone (#14503)', () => {
    // Stated as a test so it cannot be "tidied up" back: these three patterns
    // are served by the runtime dispatcher's `/packages` domain, the single
    // implementation since #14503, and a REST copy registered beside it would
    // re-create the two-doors-one-URL fork this card closed.
    const server = createMockServer();
    registerPackageRoutes(server as any, () => undefined, '/api/v1', AUTHED);

    const keys = mountedOn(server);
    expect(keys).toEqual(['POST /api/v1/packages/publish']);
    expect(keys).not.toContain('GET /api/v1/packages');
    expect(keys).not.toContain('GET /api/v1/packages/:id');
    expect(keys).not.toContain('DELETE /api/v1/packages/:id');
  });

  it('mounts nothing but publish when a package service IS there — presence no longer changes the surface', () => {
    const server = createMockServer();
    const returned = registerPackageRoutes(server as any, () => packageServiceStub() as any, '/api/v1', AUTHED);

    expect(mountedOn(server)).toEqual(['POST /api/v1/packages/publish']);
    expect(returned.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /api/v1/packages/publish']);
  });
});

// ---------------------------------------------------------------------------
// what it answers, on each side of the gate
// ---------------------------------------------------------------------------

describe('#7563 — the publish route answers for itself instead of borrowing a 405', () => {
  it('404s with a message about THIS surface when no package service is composed', async () => {
    const server = createMockServer();
    registerPackageRoutes(server as any, () => undefined, '/api/v1', AUTHED);

    const out = await callPublish(server, { manifest: { id: 'com.acme.crm', version: '1.0.0' }, metadata: {} });
    expect(out.status).toBe(404);
    expect(out.body?.error?.code).toBe('RESOURCE_NOT_FOUND');
    // Names the SURFACE, not a package id — the two 404s this module can emit
    // must not read alike.
    expect(out.body?.error?.message).toContain('marketplace publish surface');
    expect(out.body?.error?.message).not.toContain('com.acme.crm');
  });

  it('refuses an anonymous caller before disclosing whether the surface exists here', async () => {
    // The 404 is a fact about how the deployment is composed. Answering it to
    // an unauthenticated prober would make this seam a capability oracle, so
    // the anonymous floor runs first — same order as every other route here.
    const server = createMockServer();
    registerPackageRoutes(server as any, () => undefined, '/api/v1', {
      resolveExecutionContext: async () => ({ userId: null }),
    });

    const out = await callPublish(server);
    expect(out.status).toBe(401);
  });

  it('runs the real handler when the service arrives AFTER the mount decision', async () => {
    // The `objectstack serve` ordering, reproduced: the registrar is composed
    // while `getService('package')` still throws, and the service shows up
    // before the first request. Resolving per request is what makes this the
    // ordinary case rather than a silently degraded one.
    const server = createMockServer();
    let svc: ReturnType<typeof packageServiceStub> | undefined;
    registerPackageRoutes(server as any, () => svc as any, '/api/v1', AUTHED);

    // Composed with nothing there…
    expect(mountedOn(server)).toContain('POST /api/v1/packages/publish');

    // …the capability provider registers…
    svc = packageServiceStub();

    // …and the handler publishes for real.
    const out = await callPublish(server, { manifest: { id: 'com.acme.crm', version: '1.0.0' }, metadata: {} });
    expect(out.status).toBe(200);
    expect(svc.publish).toHaveBeenCalledWith({
      manifest: { id: 'com.acme.crm', version: '1.0.0' },
      metadata: {},
    });
    expect(out.body?.data?.message).toBe('Published com.acme.crm@1.0.0');
  });

  it('still validates the request body ahead of anything else it can refuse', async () => {
    const server = createMockServer();
    registerPackageRoutes(server as any, () => packageServiceStub() as any, '/api/v1', AUTHED);

    const out = await callPublish(server, {});
    expect(out.status).toBe(400);
    expect(out.body?.error?.code).toBe('MISSING_REQUIRED_FIELD');
  });
});

// ---------------------------------------------------------------------------
// through the composition production calls
// ---------------------------------------------------------------------------

describe('#7563 — the composition mounts publish on a service-less boot', () => {
  function compose(services: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    const server = createMockServer();
    const recorded: Array<{ method: string; path: string }> = [];
    mountAndRecordDirectRoutes({
      server: server as any,
      recorder: { recordDirectMountedRoutes: (routes) => { recorded.push(...routes.map((r) => ({ method: r.method, path: r.path }))); } },
      ctx: {
        getService: (name: string) => {
          if (name in services) return services[name];
          throw new Error(`Service '${name}' not found`);
        },
        logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      } as any,
      versionedBase: '/api/v1',
      ...extra,
    });
    return { server, recorded: recorded.map((r) => `${r.method} ${r.path}`) };
  }

  it('records the publish route — and only it — when `package` is absent', () => {
    const { server, recorded } = compose({});
    expect(mountedOn(server)).toContain('POST /api/v1/packages/publish');
    expect(recorded.filter((r) => r.includes('/packages'))).toEqual(['POST /api/v1/packages/publish']);
  });

  it('records the publish route — and only it — when `package` is present too (#14503)', () => {
    const { recorded } = compose({ package: packageServiceStub() });
    expect(recorded.filter((r) => r.includes('/packages'))).toEqual(['POST /api/v1/packages/publish']);
  });

  it('mirrors the publish route under the scoped base, on both bases, with no service', () => {
    // The scoped mirror used to exist only inside the service gate, so a
    // project-scoped deployment without the service had the same unowned path
    // twice.
    const { server } = compose({}, { enableProjectScoping: true, projectResolution: 'auto' });
    const keys = mountedOn(server);
    expect(keys).toContain('POST /api/v1/packages/publish');
    expect(keys).toContain('POST /api/v1/environments/:environmentId/packages/publish');
  });
});

// ---------------------------------------------------------------------------
// [ADR-0131 D3 · D12 items 7–8 · D11] a published package is the environment's
// ---------------------------------------------------------------------------
//
// Under a walled tenancy posture (`isolated`, `group`) every organization shares
// the environment's metadata, and every package write is the platform
// operator's: the one predicate is `walledCatalogWriteVerdict`
// (`@objectstack/metadata-core`), which the `/packages` write doors of the
// dispatcher and the `/meta` save door ask after their capability gate. Publish
// asks it at the same place, before the body and the `package` service. Driven
// through the composition production calls, so the posture read is the wired one:
// the `tenancy` service of the kernel the `package` lookup reads.

/** The kernel's rejection for a service nobody registered, branded as `PluginLoader.getService` brands it. */
const notRegistered = (name: string) =>
  Object.assign(new Error(`Service '${name}' not found`), {
    __objectstackServiceNotRegistered: true,
    code: 'SERVICE_NOT_REGISTERED',
    serviceName: name,
  });

type Tenancy = { posture: string } | 'none' | 'failing';

function composeUnder(opts: { tenancy: Tenancy; posture?: string; grants?: readonly string[]; extra?: Record<string, unknown> }) {
  const server = createMockServer();
  const service = packageServiceStub();
  const lookups: string[] = [];
  mountAndRecordDirectRoutes({
    server: server as any,
    recorder: { recordDirectMountedRoutes: () => {} },
    ctx: {
      getService: (name: string) => {
        lookups.push(name);
        if (name === 'package') return service;
        throw notRegistered(name);
      },
      getKernel: () => ({
        getServiceAsync: async (name: string) => {
          if (name !== 'tenancy' || opts.tenancy === 'none') throw notRegistered(name);
          if (opts.tenancy === 'failing') throw new Error('the tenancy store did not answer');
          return opts.tenancy;
        },
      }),
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    } as any,
    versionedBase: '/api/v1',
    resolveExecutionContext: async () => ({
      userId: 'u_pkg',
      systemPermissions: [...(opts.grants ?? ['manage_metadata'])],
      ...(opts.posture !== undefined ? { posture: opts.posture } : {}),
    }),
    ...opts.extra,
  });
  return { server, service, lookups };
}

const PUBLISH_BODY = { manifest: { id: 'com.acme.crm', version: '1.0.0' }, metadata: { objects: [] } };

describe('[ADR-0131 D12 items 7–8] under a walled tenancy posture publishing a package is the platform operator\'s, like every package write', () => {
  for (const posture of ['group', 'isolated'] as const) {
    it(`${posture}: an organization administrator holding \`manage_metadata\` is refused 403 PERMISSION_DENIED, before the package service is looked up`, async () => {
      const { server, service, lookups } = composeUnder({ tenancy: { posture }, posture: 'TENANT_ADMIN' });

      const out = await callPublish(server, PUBLISH_BODY);

      expect(out.status).toBe(403);
      expect(out.body?.success).toBe(false);
      expect(out.body?.error?.code).toBe('PERMISSION_DENIED');
      const verdict = walledCatalogWriteVerdict({ type: 'package', tenancyPosture: posture, callerPosture: 'TENANT_ADMIN' });
      expect(verdict.allowed).toBe(false);
      expect(out.body?.error?.message).toBe(verdict.allowed ? undefined : verdict.message);
      expect(service.publish).not.toHaveBeenCalled();
      expect(lookups).not.toContain('package');
    });
  }

  it('the environment-scoped mount asks the same question', async () => {
    const { server, service } = composeUnder({
      tenancy: { posture: 'isolated' }, posture: 'TENANT_ADMIN', extra: { enableProjectScoping: true, projectResolution: 'auto' },
    });

    const out = await callPublish(server, PUBLISH_BODY, '/api/v1/environments/:environmentId/packages/publish');

    expect(out.status).toBe(403);
    expect(out.body?.error?.code).toBe('PERMISSION_DENIED');
    expect(service.publish).not.toHaveBeenCalled();
  });

  it('the capability gate still answers first: a caller without `manage_metadata` is told which capability, not the posture', async () => {
    const { server, service } = composeUnder({ tenancy: { posture: 'isolated' }, posture: 'TENANT_ADMIN', grants: [] });

    const out = await callPublish(server, PUBLISH_BODY);

    expect(out.status).toBe(403);
    expect(out.body?.error?.code).toBe('FORBIDDEN');
    expect(out.body?.error?.message).toContain('manage_metadata');
    expect(out.body?.error?.message).not.toContain('tenancy posture');
    expect(service.publish).not.toHaveBeenCalled();
  });

  it('control: the platform operator publishes under a wall', async () => {
    for (const posture of ['group', 'isolated'] as const) {
      const { server, service } = composeUnder({ tenancy: { posture }, posture: 'PLATFORM_ADMIN' });

      const out = await callPublish(server, PUBLISH_BODY);

      expect(out.status, posture).toBe(200);
      expect(service.publish, posture).toHaveBeenCalledWith(PUBLISH_BODY);
    }
  });

  it('control: under `single`, and with no tenancy service at all, the same organization administrator publishes as before', async () => {
    for (const tenancy of [{ posture: 'single' }, 'none'] as const) {
      const { server, service } = composeUnder({ tenancy, posture: 'TENANT_ADMIN' });

      const out = await callPublish(server, PUBLISH_BODY);

      expect(out.status, JSON.stringify(tenancy)).toBe(200);
      expect(service.publish, JSON.stringify(tenancy)).toHaveBeenCalledWith(PUBLISH_BODY);
    }
  });

  it('a tenancy service that is registered and cannot answer refuses 503 SERVICE_UNAVAILABLE, never a permit', async () => {
    const { server, service } = composeUnder({ tenancy: 'failing', posture: 'TENANT_ADMIN' });

    const out = await callPublish(server, PUBLISH_BODY);

    expect(out.status).toBe(503);
    expect(out.body?.success).toBe(false);
    expect(out.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
    expect(service.publish).not.toHaveBeenCalled();
  });

  it('a registrar mounted with no way to read the posture refuses 503, never a permit', async () => {
    const server = createMockServer();
    const service = packageServiceStub();
    registerPackageRoutes(server as any, () => service as any, '/api/v1', {
      resolveExecutionContext: async () => ({ userId: 'u_pkg', systemPermissions: ['manage_metadata'] }),
    });

    const out = await callPublish(server, PUBLISH_BODY);

    expect(out.status).toBe(503);
    expect(out.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
    expect(service.publish).not.toHaveBeenCalled();
  });
});
