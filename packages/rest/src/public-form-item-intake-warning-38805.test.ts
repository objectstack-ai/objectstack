// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#21476 · ADR-0159 D6 rule 9] The administrator's read of a public form names
// why it is not offered on a walled posture. Since ADR-0159 a public form is a
// `form` item, and the read stamped the reason on `view` reads only, so a form
// moved to its own type lost it while the write gate (which judges type `form`)
// still warned. Pinned on both arms of `GET /meta/:type/:name`: a `form` item
// is its own one candidate, its warning sits at its own `sharing`, a walled
// posture states exactly one, an open posture or a tenancy-disabled object none.

import { describe, it, expect, vi } from 'vitest';
import { RestServer } from './rest-server';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD rather than inside a clocked `it()` body.
import '@objectstack/spec/ui';
// …and `@objectstack/objectql`, which `rest-server.ts`'s meta-object routes reach
// through a dynamic import inside a handler (`check:test-source-alias`).
import '@objectstack/objectql';

const SLUG = 'contact-us';

function mockServer() {
  return {
    get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
    use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
  };
}

function mockRes() {
  const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
  res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
  res.json = vi.fn((b: any) => { res.body = b; return res; });
  res.header = vi.fn((k: string, v: string) => { res.headers[k] = v; return res; });
  res.send = vi.fn(() => res);
  res.end = vi.fn(() => res);
  return res;
}

/** An authored `form` item (ADR-0159), as the protocol serves it: `sharing` and `object` are its own. */
const formItem = (allowAnonymous = true) => ({
  name: 'inquiry.contact', object: 'inquiry', type: 'simple', _diagnostics: { valid: true },
  sections: [{ fields: [{ field: 'name' }, { field: 'email' }] }],
  sharing: { enabled: true, allowAnonymous, publicLink: `/forms/${SLUG}` },
});

/** The bound object as the doors read it: the registry injects `organization_id`. */
const inquiryObject = (tenancyDisabled: boolean) => ({
  name: 'inquiry', label: 'Inquiry', ...(tenancyDisabled ? { tenancy: { enabled: false } } : {}),
  fields: {
    organization_id: { type: 'lookup', reference: 'sys_organization' },
    name: { type: 'text', label: 'Name' },
    email: { type: 'text', label: 'Email' },
  },
});

interface Setup { tenancy: 'isolated' | 'single'; tenancyDisabled?: boolean; allowAnonymous?: boolean; cached: boolean }

function build(setup: Setup) {
  const item = () => formItem(setup.allowAnonymous ?? true);
  const getMetaItemCached = vi.fn(async (_req: { cacheRequest: { ifNoneMatch?: string } }) => ({
    data: item(), etag: { value: 'v1', weak: false }, notModified: false,
  }));
  const protocol: any = {
    getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
    getMetaTypes: vi.fn().mockResolvedValue([]),
    getMetaItems: vi.fn(async (req: { type: string }) => {
      if (req.type === 'form') return [item()];
      if (req.type === 'object') return [inquiryObject(setup.tenancyDisabled ?? false)];
      return [];
    }),
    getMetaItem: vi.fn(async ({ type, name }: any) => ({ type, name, item: item() })),
    getMetaItemCached: setup.cached ? getMetaItemCached : undefined,
  };
  const tenancyServiceProvider = async () => (setup.tenancy === 'isolated'
    ? { posture: 'isolated', requestedPosture: 'isolated', defaultOrgId: async () => null }
    : { posture: 'single', requestedPosture: 'single', defaultOrgId: async () => 'org_alpha' });
  const rest = new RestServer(
    mockServer() as any, protocol, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    tenancyServiceProvider,
  );
  (rest as any).resolveExecCtx = async () => ({ userId: 'admin', systemPermissions: ['manage_metadata'] });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name')!;
  return {
    getMetaItemCached,
    async adminRead(headers: Record<string, string> = {}, type = 'form') {
      const res = mockRes();
      await route.handler({ params: { type, name: 'inquiry.contact' }, query: {}, headers } as any, res);
      return res;
    },
  };
}

describe('[#38805] the administrator\'s read of a public `form` item names why intake is unavailable', () => {
  for (const cached of [false, true]) {
    const arm = cached ? 'cached arm' : 'uncached arm';

    for (const type of ['form', 'forms']) {
      it(`${arm} · /meta/${type}: walled posture, walled object — exactly one warning, at the item's own sharing`, async () => {
        const res = await build({ tenancy: 'isolated', cached }).adminRead({}, type);
        expect(res.statusCode).toBe(200);
        const diagnostics = res.body.item._diagnostics;
        expect(diagnostics.valid).toBe(true);
        expect(diagnostics.warnings).toHaveLength(1);
        expect(diagnostics.warnings[0].path).toBe('sharing');
        const message: string = diagnostics.warnings[0].message;
        for (const named of [`/forms/${SLUG}`, "'inquiry'", "'organization_id'", "'isolated'"]) {
          expect(message).toContain(named);
        }
      });
    }

    it(`${arm}: CONTROL — open posture, tenancy-disabled object, or a form not open to anonymous intake: no warning, _diagnostics untouched`, async () => {
      const controls: Array<Omit<Setup, 'cached'>> = [
        { tenancy: 'single' },
        { tenancy: 'isolated', tenancyDisabled: true },
        { tenancy: 'isolated', allowAnonymous: false },
      ];
      for (const setup of controls) {
        const res = await build({ ...setup, cached }).adminRead();
        expect(res.statusCode).toBe(200);
        expect(res.body.item._diagnostics).toEqual({ valid: true });
      }
    });
  }

  it('cached arm: the reason enters the validator — the bare protocol ETag revalidates into the reason, the folded one is 304', async () => {
    const s = build({ tenancy: 'isolated', cached: true });
    const first = await s.adminRead();
    const etag = first.headers.ETag;
    expect(etag).toMatch(/^"v1~[0-9a-f]{8}"$/);
    const stale = await s.adminRead({ 'if-none-match': '"v1"' });
    expect(stale.statusCode).toBe(200);
    expect(stale.body.item._diagnostics.warnings).toHaveLength(1);
    expect((await s.adminRead({ 'if-none-match': etag })).statusCode).toBe(304);
  });
});
