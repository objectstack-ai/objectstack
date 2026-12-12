// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D5, card ② "Done when"; card ④] The public form of
 * `examples/app-crm` (the `form` item `crm_lead.web_to_lead` since card ④
 * moved it out of the lead container's `formViews`) answers at its address as
 * it did before the `form` type, on the resolve door. The fixture
 * `form-old-shape-before.json` (`crm-resolve`) was taken by the same boot
 * against the rename-only head `cb854ea4d`, which serves no `form` type, and
 * is never regenerated from this tree. Two things differ:
 *   - by ADR-0159 D2, a `form` item binds its object with `object` and
 *     authors no `data`, so the served form carries no `form.data`; the
 *     answer's top-level `object` still names `crm_lead`;
 *   - the address: card ④ moved the form from `/forms/contact-us` to
 *     `/forms/web-to-lead` (claim amendment 6), because the showcase's
 *     `showcase_inquiry.contact` holds `/forms/contact-us` and two form items
 *     may not share one public address. So the answer's `slug` and its
 *     `form.sharing.publicLink` name the new address;
 *   - the served form body is allow-listed (`public-form-sharing.ts`), so the
 *     answer carries no `form.sharing` at all.
 * Every other byte is equal.
 *
 * It reads the example's own sources, so it runs in the `repo` project
 * (`vitest.repo-tests.json`), a separate file from the door harness
 * (`public-form-two-type-withdrawal.test.ts`) for that reason only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';

// The example's two sources, loaded by path: a static import would put them in
// this package's `tsconfig.test.json` zone, whose `rootDir` is `packages/`.
// Both are declared as `@objectstack/rest#test:repo` inputs in the cross-package test-input registry.
const CRM_OBJECTS_SOURCE = new URL('../../../examples/app-crm/src/objects/index.ts', import.meta.url);
const CRM_LEAD_FORM_SOURCE = new URL('../../../examples/app-crm/src/forms/lead.form.ts', import.meta.url);
const CRM_OBJECTS: Record<string, unknown> = await import(fileURLToPath(CRM_OBJECTS_SOURCE));
const { WebToLeadForm } = (await import(fileURLToPath(CRM_LEAD_FORM_SOURCE))) as { WebToLeadForm: unknown };

const BEFORE = JSON.parse(readFileSync(new URL('./form-old-shape-before.json', import.meta.url), 'utf8'));

function mockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}
function makeRes() {
  const res: any = {
    header: () => res, setHeader: () => res, end: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (b: unknown) => { res._json = b; return res; },
  };
  return res;
}

describe('[ADR-0159 D5] examples/app-crm: the public form answers byte-equal on the resolve door', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });

  it('GET /api/v1/forms/web-to-lead answers the fixture taken before the type, less `form.data` and at its new address, and the form is an authored `form` item', async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
    const engine = new ObjectQL();
    engines.push(engine);
    engine.registerDriver(driver, true);
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
      engine.registry.registerObject(o as any, 'test-package');
    }
    engine.registerApp({ id: 'com.example.crm', name: 'crm', version: '1.0.0', namespace: 'crm', objects: Object.values(CRM_OBJECTS), forms: [WebToLeadForm] } as any);
    await engine.syncSchemas();
    const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map());
    const rest = new RestServer(mockServer() as any, protocol, { api: { requireAuth: false } } as any);
    rest.registerRoutes();
    const resolve = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/forms/:slug')!;
    const res = makeRes();
    await resolve.handler({ params: { slug: 'web-to-lead' }, query: {}, headers: {} } as any, res);
    // Byte-equal but for `form.data` (ADR-0159 D2), the address (card ④) and
    // the withheld `form.sharing` (the allow-listed body):
    // the answer as the wire serializes it, key order included.
    const expected = structuredClone(BEFORE['crm-resolve']);
    expect(expected.body.form.data).toEqual({ provider: 'object', object: 'crm_lead' });
    delete expected.body.form.data;
    expect([expected.body.slug, expected.body.form.sharing.publicLink]).toEqual(['contact-us', '/forms/contact-us']);
    expected.body.slug = 'web-to-lead';
    delete expected.body.form.sharing;
    expect(expected.body.object).toBe('crm_lead');
    expect(JSON.stringify({ status: res._status ?? 200, body: res._json })).toBe(JSON.stringify(expected));
    // Authored, not projected: the read-envelope mark of a projected item is absent.
    const forms = ((await protocol.getMetaItems({ type: 'form' })).items as any[]).filter((f) => f?.sharing?.publicLink === '/forms/web-to-lead');
    expect(forms.map((f) => [f.name, f._formDefinedIn])).toEqual([['crm_lead.web_to_lead', undefined]]);
  });
});
