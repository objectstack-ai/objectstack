// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0057 D1, ADR-0168 R12 — discovery says that the hierarchy record-scope
// depths are enforced, and the permission-set adjustment door takes them. On the
// REAL showcase, over HTTP, with nothing registered beside it.
//
// ── The business case ────────────────────────────────────────────────────────
//
// Setup's adjust page reads `capabilities.hierarchyScopes` to decide whether to
// offer the three depths (own and reports, unit, unit and below), and the door
// takes one only when this runtime enforces it. The sharing plugin brings the
// resolver that does, on every deployment, so an administrator of the community
// edition narrows or widens a set by unit like any other.
//
// Both discovery producers are read, as `discovery-auth-families` reads them:
//
//   1. `GET /api/v1/discovery`        — the REST producer (`getDiscovery()`), bare;
//   2. `GET /.well-known/objectstack` — the dispatcher producer (`getDiscoveryInfo()`), enveloped.
//
// A runtime composed without a resolver still reads `false` and refuses the depth:
// `packages/runtime/src/domains/permission-set-adjustment-hierarchy-scope.test.ts`.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import showcaseStack from '@objectstack/example-showcase';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SET = 'showcase_manager';
const DOOR = `/security/permission-sets/${SET}/adjustment`;

/** `showcase_manager` as the showcase ships it: the whole set the door expects back. */
function managerAsShipped(): { objects: Record<string, Record<string, unknown>> } {
  const set = ((showcaseStack as any).permissions as any[] | undefined)?.find((p) => p?.name === SET);
  if (!set?.objects) throw new Error(`the showcase no longer ships '${SET}' with object grants — re-point this pin`);
  return { objects: JSON.parse(JSON.stringify(set.objects)) };
}

/** The manager set with inquiry reads narrowed to the business unit. */
function unitInquiries() {
  const edited = managerAsShipped();
  edited.objects.showcase_inquiry!.readScope = 'unit';
  return edited;
}

let stack: VerifyStack;
let admin: string;

async function readJson(res: Response, what: string): Promise<any> {
  const text = await res.text();
  expect(res.status, `${what}: ${text.slice(0, 400)}`).toBe(200);
  return JSON.parse(text);
}

/** `capabilities.hierarchyScopes` off both producers. */
async function hierarchyScopes(): Promise<[unknown, unknown]> {
  const rest = await readJson(await stack.api('/discovery'), 'GET /api/v1/discovery');
  const wellKnown = await readJson(await stack.raw('/.well-known/objectstack'), 'GET /.well-known/objectstack');
  return [rest.capabilities?.hierarchyScopes, wellKnown.data?.capabilities?.hierarchyScopes];
}

async function put(body: unknown, query = ''): Promise<{ status: number; body: any }> {
  const res = await stack.apiAs(admin, 'PUT', `${DOOR}${query}`, body);
  const text = await res.text();
  let parsed: any;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: res.status, body: parsed };
}

/** The stored `permission_extension` rows of the set (any package). */
async function storedRows(): Promise<any[]> {
  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const rows = (await ql.find('sys_metadata', { where: { type: 'permission_extension', name: SET }, context: { isSystem: true } })) ?? [];
  return rows.map((r: any) => ({ state: r.state, package_id: r.package_id, body: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata }));
}

beforeAll(async () => {
  stack = await bootShowcase();
  admin = await stack.signIn();
}, 300_000);

afterAll(async () => {
  await stack?.stop?.();
});

describe('[ADR-0168 R12] the open showcase enforces the hierarchy depths', () => {
  it('both discovery producers read hierarchyScopes true', async () => {
    expect(await hierarchyScopes()).toEqual([
      expect.objectContaining({ enabled: true }),
      expect.objectContaining({ enabled: true }),
    ]);
  });

  it('the same PUT saves; a second save, restoring one cell and restoring all succeed', async () => {
    const first = await put({ permissionSet: unitInquiries(), confirmWidening: true });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body?.data).toMatchObject({ outcome: 'saved' });
    expect((await storedRows()).find((r) => r.state === 'active')?.body?.objects).toEqual({ showcase_inquiry: { readScope: 'unit' } });

    const twice = unitInquiries();
    twice.objects.showcase_contact!.readScope = 'unit_and_below';
    const second = await put({ permissionSet: twice, confirmWidening: true });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect((await storedRows()).find((r) => r.state === 'active')?.body?.objects).toEqual({
      showcase_inquiry: { readScope: 'unit' }, showcase_contact: { readScope: 'unit_and_below' },
    });

    const oneBack = managerAsShipped();
    oneBack.objects.showcase_contact!.readScope = 'unit_and_below';
    const restoreOne = await put({ permissionSet: oneBack, confirmWidening: true });
    expect(restoreOne.status, JSON.stringify(restoreOne.body)).toBe(200);
    expect((await storedRows()).find((r) => r.state === 'active')?.body?.objects).toEqual({ showcase_contact: { readScope: 'unit_and_below' } });

    const all = await put({ permissionSet: managerAsShipped(), confirmWidening: true });
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    expect(all.body?.data).toMatchObject({ outcome: 'deleted' });
    expect((await storedRows()).filter((r) => r.state === 'active')).toEqual([]);
  });
});
