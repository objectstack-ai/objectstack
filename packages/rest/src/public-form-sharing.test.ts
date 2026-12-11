// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The anonymous form doors serve allow-listed body keys and enforce the
 * declared sharing restrictions they can judge (`public-form-sharing.ts`).
 *
 * Every pin runs on both carriers of a form's `sharing`: a form view in the
 * old `view` shape, read through the spec's projection, and an authored
 * `form` item. Both reach the anonymous doors through the one form
 * resolution, so each pin asserts both doors where it judges a refusal: the
 * status and `code`, and that nothing was written.
 */

import { describe, it, expect, vi } from 'vitest';
import { FormViewSchema, defineForm, projectedFormsOf } from '@objectstack/spec/ui';
import { RestServer } from './rest-server';
import { PUBLIC_FORM_SERVED_BODY_KEYS } from './public-form-sharing';

// Pay the first transform of `@objectstack/objectql`, which the route source
// reaches through a dynamic `import()`, at MODULE LOAD rather than inside a
// clocked `it()` body (`scripts/check-test-source-alias.mjs`).
import '@objectstack/objectql';

const SLUG = 'ticket-intake';
const SECRET = 'not-for-visitors-7f3a';
const SECTIONS = [{ fields: ['subject', 'email'] }];

const sharingWith = (extra: Record<string, unknown> = {}) => ({
  enabled: true,
  allowAnonymous: true,
  publicLink: `/forms/${SLUG}`,
  ...extra,
});

/** The old `view` shape: a `viewKind: 'form'` item, read through the projection. */
const viewCarrier = (sharing: Record<string, unknown>) => projectedFormsOf([{
  name: 'ticket.intake',
  object: 'ticket',
  viewKind: 'form',
  config: { data: { provider: 'object', object: 'ticket' }, type: 'simple', title: 'File a ticket', sections: SECTIONS, sharing },
}]);

/** An authored `form` item. */
const formCarrier = (sharing: Record<string, unknown>) => [defineForm({
  name: 'ticket.intake',
  object: 'ticket',
  type: 'simple',
  title: 'File a ticket',
  sections: SECTIONS,
  sharing,
} as Parameters<typeof defineForm>[0])];

const CARRIERS: Array<[string, (sharing: Record<string, unknown>) => unknown[]]> = [
  ['a form view (old `view` shape)', viewCarrier],
  ['an authored `form` item', formCarrier],
];

const ticketObject = {
  name: 'ticket',
  label: 'Ticket',
  fields: {
    subject: { type: 'text', label: 'Subject' },
    email: { type: 'text', label: 'Email' },
  },
};

function mockServer() {
  return {
    get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
    use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
  };
}

function mockRes() {
  const res: any = { statusCode: 200, body: undefined };
  res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
  res.json = vi.fn((b: any) => { res.body = b; return res; });
  res.header = vi.fn(() => res);
  res.end = vi.fn(() => res);
  return res;
}

function buildServer(forms: unknown[]) {
  const createData = vi.fn().mockResolvedValue({ object: 'ticket', id: 'rec_1', record: {} });
  const protocol: any = {
    getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
    getMetaTypes: vi.fn().mockResolvedValue([]),
    getMetaItems: vi.fn(async ({ type }: { type: string }) => {
      if (type === 'form') return forms;
      if (type === 'object') return [ticketObject];
      return [];
    }),
    createData,
  };
  const rest = new RestServer(mockServer() as any, protocol, { api: { requireAuth: false } } as any);
  rest.registerRoutes();
  const find = (method: string, suffix: string) =>
    rest.getRoutes().find((r) => r.method === method && r.path.endsWith(suffix))!;
  const resolve = find('GET', '/forms/:slug');
  const submit = find('POST', '/forms/:slug/submit');
  return {
    createData,
    get: async () => {
      const res = mockRes();
      await resolve.handler({ params: { slug: SLUG }, query: {}, headers: {} } as any, res);
      return res;
    },
    post: async () => {
      const res = mockRes();
      await submit.handler(
        { params: { slug: SLUG }, query: {}, headers: {}, body: { subject: 'Help', email: 'ada@example.test' } } as any,
        res,
      );
      return res;
    },
  };
}

const answered = (res: any) => [res.statusCode, res.body?.code];

async function closedOnBothDoors(forms: unknown[]) {
  const b = buildServer(forms);
  expect(answered(await b.get())).toEqual([404, 'FORM_NOT_FOUND']);
  expect(answered(await b.post())).toEqual([404, 'FORM_NOT_FOUND']);
  expect(b.createData).not.toHaveBeenCalled();
}

async function openOnBothDoors(forms: unknown[]) {
  const b = buildServer(forms);
  const served = await b.get();
  expect(served.statusCode, JSON.stringify(served.body)).toBe(200);
  const submitted = await b.post();
  expect(submitted.statusCode, JSON.stringify(submitted.body)).toBe(201);
  expect(b.createData).toHaveBeenCalledTimes(1);
}

const DAY = 24 * 60 * 60 * 1000;

describe.each(CARRIERS)('an anonymous form door, on %s', (_carrier, carry) => {
  it('serves no sharing configuration in the anonymous answer', async () => {
    const b = buildServer(carry(sharingWith({ password: SECRET, allowedDomains: ['example.test'] })));
    const res = await b.get();
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    expect(Object.keys(res.body.form)).not.toContain('sharing');
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
  });

  it('serves only allow-listed form body keys, and still serves the form', async () => {
    const b = buildServer(carry(sharingWith()));
    const res = await b.get();
    expect(res.statusCode).toBe(200);
    for (const key of Object.keys(res.body.form)) expect(PUBLIC_FORM_SERVED_BODY_KEYS.has(key), key).toBe(true);
    expect(res.body.form.title).toBe('File a ticket');
    expect(res.body.form.sections.map((s: any) => s.fields)).toEqual([['subject', 'email']]);
    expect(Object.keys(res.body.objectSchema.fields).sort()).toEqual(['email', 'subject']);
  });

  it('closes a form whose declared expiry has passed, on the resolve door and the submit door', async () => {
    await closedOnBothDoors(carry(sharingWith({ expiresAt: new Date(Date.now() - DAY).toISOString() })));
  });

  it('closes a form whose declared expiry is not a date', async () => {
    await closedOnBothDoors(carry(sharingWith({ expiresAt: 'next spring' })));
  });

  it('CONTROL: a form whose declared expiry is still ahead stays open on both doors', async () => {
    await openOnBothDoors(carry(sharingWith({ expiresAt: new Date(Date.now() + DAY).toISOString() })));
  });

  it('CONTROL: a form that declares no expiry stays open on both doors', async () => {
    await openOnBothDoors(carry(sharingWith()));
  });
});

describe('the anonymous form body allow-list', () => {
  /**
   * The `FormViewSchema` keys the anonymous door withholds, each with why. A
   * key the schema gains is on neither side until it is decided, and this
   * pin goes red until it is.
   */
  const WITHHELD: Readonly<Record<string, string>> = {
    sharing: 'the door\'s own access configuration, never the form\'s content',
    data: 'the data binding; the answer names the object on its own `object` key',
    splitDirection: 'retired key, refused at authoring',
    splitSize: 'retired key, refused at authoring',
    splitResizable: 'retired key, refused at authoring',
    drawerSide: 'retired key, refused at authoring',
    drawerWidth: 'retired key, refused at authoring',
    modalSize: 'retired key, refused at authoring',
    subforms: 'retired key, refused at authoring',
  };

  it('holds every form body key to exactly one side: served or withheld', () => {
    const keys = Object.keys((FormViewSchema as any).shape);
    const undecided = keys.filter((k) => !PUBLIC_FORM_SERVED_BODY_KEYS.has(k) && !(k in WITHHELD));
    const both = keys.filter((k) => PUBLIC_FORM_SERVED_BODY_KEYS.has(k) && k in WITHHELD);
    const stale = [...PUBLIC_FORM_SERVED_BODY_KEYS, ...Object.keys(WITHHELD)].filter((k) => !keys.includes(k));
    expect({ undecided, both, stale }).toEqual({ undecided: [], both: [], stale: [] });
  });
});
