// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Withdrawing a public form from anonymous intake on a WALLED tenancy posture,
// on a real boot. The single-posture half lives in
// `showcase-public-form-withdrawal.dogfood.test.ts`.
//
// The form here is a fixture bound to an object declared `tenancy: { enabled:
// false }`. The showcase's own contact form targets a tenant-scoped object,
// and on a walled posture the engine refuses an org-less insert into one, so
// it could not show the published side accepting intake.
//
// On a walled posture the anonymous form doors read the env-wide form
// definition. Before ADR-0131 D6 an administrator with an active organization
// saved an organization overlay, and the save door refused one that changed
// the form's anonymous intake. The per-organization overlay axis is retired:
// the `/meta` doors carry no organization into a write, so that admin's save
// is ENVIRONMENT-WIDE and takes effect on the anonymous doors. Pinned:
//
//   - a withdrawal by an admin WITH an active organization is accepted
//     environment-wide and both anonymous doors answer `404 FORM_NOT_FOUND`,
//     with no row landing; republishing restores both doors;
//   - an edit that leaves the sharing alone lands environment-wide too;
//   - the same with no active organization (unchanged).
//
// [#28576] ADR-0146 D11 closed the package-less write onto a packaged item, so
// the admin's save goes into the fixture's `.custom` pair, declaring the form it
// overrides; the anonymous doors serve the pair's override.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { declaredOverride, ensurePair, inPair } from './customization-pair.js';
import { defineForm, defineStack, defineView } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const LEAD = 'walled_lead';
const SLUG = 'walled-lead-intake';
const FORM = `/meta/form/${LEAD}.intake`;
const BASE = 'com.dogfood.walled-public-form';

const WalledLead = ObjectSchema.create({
  name: LEAD,
  label: 'Walled Lead',
  pluralLabel: 'Walled Leads',
  sharingModel: 'private',
  tenancy: { enabled: false },
  fields: {
    name: Field.text({ label: 'Name', required: true, maxLength: 120 }),
  },
});

const data = { provider: 'object' as const, object: LEAD };
const WalledLeadViews = defineView({
  list: { label: 'Leads', type: 'grid', data, columns: [{ field: 'name' }] },
});
/** The public form, a `form` item (ADR-0159): `OBJECT.KEY`, bound by `object`, the body at its root. */
const WalledLeadIntakeForm = defineForm({
  name: `${LEAD}.intake`,
  object: LEAD,
  type: 'simple',
  sections: [{ name: 'intake', label: 'Intake', columns: 1, fields: [{ field: 'name', required: true }] }],
  sharing: { enabled: true, allowAnonymous: true, publicLink: `/forms/${SLUG}` },
});

const walledFormStack = defineStack({
  manifest: {
    id: 'com.dogfood.walled-public-form',
    namespace: 'walled',
    version: '0.0.0',
    type: 'app',
    name: 'Walled Public Form Fixture',
    description: 'One tenancy-disabled object behind an anonymous form, booted on a walled posture.',
  },
  objects: [WalledLead],
  views: [WalledLeadViews],
  forms: [WalledLeadIntakeForm],
});
const SYS = { isSystem: true } as const;

interface Probe {
  get: number;
  getCode: unknown;
  submit: number;
  submitCode: unknown;
  landed: unknown[];
}

describe('walled posture: withdrawing a public form from anonymous intake', () => {
  let stack: VerifyStack;
  let admin: string;
  let ql: any;
  let published: Record<string, any>;
  let orgId: string;
  let probeSeq = 0;

  /** Both anonymous doors, plus the rows a submit with a unique marker left. */
  const probe = async (): Promise<Probe> => {
    const marker = `walled_withdrawal_probe_${++probeSeq}`;
    const get = await stack.api(`/forms/${SLUG}`);
    const getBody = (await get.json()) as { code?: unknown };
    const submit = await stack.api(`/forms/${SLUG}/submit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: marker }),
    });
    const submitBody = (await submit.json()) as { code?: unknown };
    const landed = await ql.find(LEAD, { where: { name: marker }, context: SYS });
    return { get: get.status, getCode: getBody.code, submit: submit.status, submitCode: submitBody.code, landed };
  };

  const setActive = async (organizationId: string | null): Promise<void> => {
    const res = await stack.apiAs(admin, 'POST', '/auth/organization/set-active', { organizationId });
    expect(res.status, await res.clone().text()).toBe(200);
  };

  /** PUT the form at the admin's current session scope. */
  const put = async (body: Record<string, any>) => {
    const res = await stack.apiAs(admin, 'PUT', inPair(FORM, BASE), declaredOverride(body, BASE, '0.0.0'));
    const json = (await res.json()) as Record<string, any>;
    return { status: res.status, json };
  };

  const withAnonymous = (allowAnonymous: boolean): Record<string, any> => {
    const body = structuredClone(published);
    body.sharing.allowAnonymous = allowAnonymous;
    return body;
  };

  /** The effective form as the admin's current scope reads it. */
  const read = async (): Promise<Record<string, any>> => {
    const res = await stack.apiAs(admin, 'GET', FORM);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { item?: Record<string, any> };
    return (json.item ?? json) as Record<string, any>;
  };

  beforeAll(async () => {
    stack = await bootStack(walledFormStack as Parameters<typeof bootStack>[0], {
      multiTenant: 'posture-only',
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets] }),
    });
    admin = await stack.signIn();
    await ensurePair(stack, admin, BASE);
    ql = await stack.kernel.getServiceAsync('objectql');
    const item = await read();
    // The editor's PUT body: the effective item without its read decorations.
    published = Object.fromEntries(Object.entries(item).filter(([k]) => !k.startsWith('_')));
    expect(published.sharing?.allowAnonymous).toBe(true);

    const created = await stack.apiAs(admin, 'POST', '/auth/organization/create', {
      name: 'Walled Tenant', slug: 'walled-tenant-form',
    });
    expect(created.status, await created.clone().text()).toBe(200);
    orgId = ((await created.json()) as { id: string }).id;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('PRECONDITION: a walled posture that resolves no organization for an anonymous request', async () => {
    const tenancy = stack.tenancy();
    expect(tenancy.requestedPosture).toBe('isolated');
    expect(tenancy.requested).toBe(true);
    expect(await tenancy.defaultOrgId()).toBeNull();
    expect(orgId).toBeTruthy();
  });

  it('PRECONDITION: the published form accepts anonymous intake', async () => {
    const p = await probe();
    expect([p.get, p.submit]).toEqual([200, 201]);
    expect(p.landed).toHaveLength(1);
    // [#21476] The control of `showcase-public-form-walled-intake.dogfood.test.ts`:
    // a tenancy-disabled object takes intake on a walled posture, so the
    // administrator's read states no intake reason.
    expect((await read())._diagnostics?.warnings).toBeUndefined();
  });

  it('[ADR-0131 D6] withdrawn by an admin WITH an active organization: accepted environment-wide, both doors 404 and nothing lands; republishing restores them', async () => {
    await setActive(orgId);
    const off = await put(withAnonymous(false));
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    expect(String(off.json.message ?? '')).toMatch(/env-wide/);
    const closed = await probe();
    expect([closed.get, closed.getCode, closed.submit, closed.submitCode])
      .toEqual([404, 'FORM_NOT_FOUND', 404, 'FORM_NOT_FOUND']);
    expect(closed.landed).toHaveLength(0);

    const on = await put(withAnonymous(true));
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    const open = await probe();
    expect([open.get, open.submit]).toEqual([200, 201]);
    expect(open.landed).toHaveLength(1);
  });

  it('[ADR-0131 D6] an edit by an org-active admin that leaves the sharing alone lands environment-wide (control)', async () => {
    await setActive(orgId);
    const body = structuredClone(published);
    body.label = `${String(published.label ?? 'Intake')} (tenant)`;
    const res = await put(body);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(String(res.json.message ?? '')).toMatch(/env-wide/);
  });

  it('withdrawn env-wide: both doors answer 404 FORM_NOT_FOUND and nothing lands; republishing restores them', async () => {
    await setActive(null);
    const off = await put(withAnonymous(false));
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    expect(String(off.json.message ?? '')).toMatch(/env-wide/);
    const closed = await probe();
    expect([closed.get, closed.getCode, closed.submit, closed.submitCode])
      .toEqual([404, 'FORM_NOT_FOUND', 404, 'FORM_NOT_FOUND']);
    expect(closed.landed).toHaveLength(0);

    const on = await put(withAnonymous(true));
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    const open = await probe();
    expect([open.get, open.submit]).toEqual([200, 201]);
    expect(open.landed).toHaveLength(1);
  });

  it('withdrawn through `sharing.enabled: false` alone, by an org-active admin and env-wide: both doors 404 and nothing lands', async () => {
    const withEnabled = (enabled: boolean): Record<string, any> => {
      const body = withAnonymous(true);
      body.sharing.enabled = enabled;
      return body;
    };
    // [ADR-0131 D6] An org-active admin's withdrawal is environment-wide too.
    await setActive(orgId);
    const orgActive = await put(withEnabled(false));
    expect(orgActive.status, JSON.stringify(orgActive.json)).toBe(200);
    expect(String(orgActive.json.message ?? '')).toMatch(/env-wide/);
    expect((await probe()).get).toBe(404);

    await setActive(null);
    const off = await put(withEnabled(false));
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    const closed = await probe();
    expect([closed.get, closed.getCode, closed.submit, closed.submitCode])
      .toEqual([404, 'FORM_NOT_FOUND', 404, 'FORM_NOT_FOUND']);
    expect(closed.landed).toHaveLength(0);

    const on = await put(withEnabled(true));
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    const open = await probe();
    expect([open.get, open.submit]).toEqual([200, 201]);
    expect(open.landed).toHaveLength(1);
  });
});
