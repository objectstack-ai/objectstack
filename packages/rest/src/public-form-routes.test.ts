// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#3022] Anonymous public-form routes (ADR-0056 Option A) — server-managed
// anchor enforcement. The submit route must never accept `owner_id` /
// `organization_id` / audit columns from a visitor, not even via an explicit
// section declaration (the insert-forge of #3004, but with no credentials at
// all). The resolve route must agree with the submit boundary so a form
// never collects what the submit refuses.
//
// [#6601 / #6920] And a form that declares NO fields publishes nothing and
// accepts nothing — one rule on both planes. #3022 originally pinned the
// zero-declared-sections FALL-THROUGH as intentional alongside its anchor
// property; maintainer ruling 5229989845 re-judged that half. See the #6920
// block for what replaced it and what was kept.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { RestServer } from './rest-server';

// [#10126] Pay the first transform of these dist-resolved workspace deps at MODULE
// LOAD. Each is reached below through a dynamic `import()` inside an `it()` body or a
// hook -- both of which vitest clocks, while collection is clocked against nothing. See
// `scripts/check-test-source-alias.mjs` (the clocked-window rule) and #10115 / PR #10120,
// where the same shape cost 30 ejected merge-queue builds in one night.
import { projectedFormsOf } from '@objectstack/spec/ui';
import { renderValidationMessage as render } from '@objectstack/spec/system';

// Pay the first transform of `@objectstack/objectql`, which the route source
// reaches through a dynamic `import()`, at MODULE LOAD rather than inside a
// clocked `it()` body (`scripts/check-test-source-alias.mjs`).
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { installDefaultOrganization } from './default-organization.testkit.js';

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

/** A public FormView in the flattened registered shape (one item per view). */
function formView(sections: any[] | undefined) {
  return {
    name: 'ticket_form',
    object: 'ticket',
    viewKind: 'form',
    config: {
      data: { object: 'ticket' },
      sections,
      sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/test' },
    },
  };
}

const ticketObject = {
  name: 'ticket',
  label: 'Ticket',
  fields: {
    id: { type: 'text' },
    subject: { type: 'text', label: 'Subject' },
    email: { type: 'text', label: 'Email' },
    status: { type: 'select', label: 'Status' },
    // [#6601] Two fields an anonymous caller must not learn about, standing in
    // for what ADR-0106's Context section names: a picklist whose OPTION VALUES
    // are an operational taxonomy, and a formula whose EXPRESSION is pricing IP.
    // Neither is a server-managed anchor, so #3022's set does not cover them —
    // only the declared-field narrowing does.
    internal_tier: {
      type: 'select',
      label: 'Internal Tier',
      options: [
        { label: 'Strategic', value: 'strategic' },
        { label: 'Churn Risk', value: 'churn_risk' },
      ],
    },
    internal_margin: {
      type: 'formula',
      label: 'Margin',
      formula: '(amount - cost) / amount * 0.87',
    },
    owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
    organization_id: { type: 'lookup', reference: 'sys_organization', label: 'Organization' },
    created_at: { type: 'datetime', label: 'Created At' },
    created_by: { type: 'lookup', reference: 'sys_user', label: 'Created By' },
  },
};

function buildServer(sections: any[] | undefined, object: any = ticketObject) {
  const createData = vi.fn().mockResolvedValue({ object: 'ticket', id: 'rec_1', record: {} });
  const protocol: any = {
    getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
    getMetaTypes: vi.fn().mockResolvedValue([]),
    getMetaItems: vi.fn(async ({ type }: { type: string }) => {
      if (type === 'form') return projectedFormsOf([formView(sections)]);
      if (type === 'view') return [formView(sections)];
      if (type === 'object') return [object];
      return [];
    }),
    createData,
  };
  const rest = new RestServer(mockServer() as any, protocol, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const find = (method: string, suffix: string) =>
    rest.getRoutes().find((r) => r.method === method && r.path.endsWith(suffix))!;
  return {
    createData,
    resolve: find('GET', '/forms/:slug'),
    submit: find('POST', '/forms/:slug/submit'),
  };
}

const FORGED = {
  id: 'rec_forged',
  owner_id: 'usr_victim',
  organization_id: 'org_victim',
  created_by: 'usr_victim',
  created_at: '2020-01-01T00:00:00Z',
};

describe('POST /forms/:slug/submit — server-managed anchors (#3022)', () => {
  it('declared-field whitelist: undeclared and server-managed fields are dropped', async () => {
    // The form even (mis)declares `owner_id` — the anchor still may not pass.
    const { submit, createData } = buildServer([{ fields: ['subject', 'email', { field: 'owner_id' }] }]);
    const res = mockRes();
    await submit.handler(
      { params: { slug: 'test' }, body: { subject: 'Help', email: 'a@b.c', status: 'closed', ...FORGED } } as any,
      res,
    );
    expect(res.statusCode).toBe(201);
    expect(createData).toHaveBeenCalledTimes(1);
    expect(createData.mock.calls[0][0].data).toEqual({ subject: 'Help', email: 'a@b.c' });
  });

  // [#6920] The case that used to live here — 'zero declared sections:
  // business fields fall through, anchors do NOT' — asserted the
  // `allowedFields.size === 0 ||` fall-through as INTENDED, and showed an
  // undeclared `status` being accepted to prove it. Maintainer ruling
  // 5229989845 (2026-08-09) re-judged that pin: the fall-through half was a
  // wrong invariant (an anonymous visitor could mass-assign the whole object),
  // and the section-less form now REFUSES — pinned in the #6920 block below.
  //
  // #3022's ANCHOR half is untouched and stays pinned, in the stronger of the
  // two spellings it ever had: 'declared-field whitelist' above supplies the
  // full `FORGED` anchor set to a form that even MIS-DECLARES `owner_id`, and
  // the anchors are still dropped. That is the property #3022 bought. Its
  // zero-sections spelling is now vacuous — a refused submit inserts nothing,
  // so "anchors are not among what was inserted" is true of a set that does
  // not exist — which is why it is replaced rather than re-spelled, and why
  // the #6920 block pins `createData` was never called at all. The anchor
  // property is additionally re-asserted on the accepting path below, where it
  // still does work.

  it('anchors alone on a DECLARED form: nothing forgeable survives (#3022, on the accepting path)', async () => {
    // The anchor half of #3022, standing on its own: every server-managed key
    // and nothing else. The form accepts (it declares `subject`), so this
    // exercises the real filter rather than a refusal that trivially inserts
    // nothing.
    const { submit, createData } = buildServer([{ fields: ['subject'] }]);
    const res = mockRes();
    await submit.handler({ params: { slug: 'test' }, body: { ...FORGED } } as any, res);
    expect(res.statusCode).toBe(201);
    expect(createData.mock.calls[0][0].data).toEqual({});
  });

  it('a __proto__ body key cannot smuggle inherited anchors past the filter', async () => {
    // [#6920] Re-spelled from `buildServer([])` to a form that DECLARES
    // `subject`. The prototype-pollution property was never about zero
    // sections — it rode the fall-through only because that was the shortest
    // way to get a body through the filter. On the declared path it is a
    // stronger pin, because the assignment loop it guards actually runs.
    const { submit, createData } = buildServer([{ fields: ['subject'] }]);
    const res = mockRes();
    // JSON.parse produces `__proto__` as an OWN key; a naive `obj[k] = v`
    // assignment would replace the payload's prototype with this object and
    // `data.owner_id` would resolve to the forged value via inheritance.
    const body = JSON.parse('{"subject": "Help", "__proto__": {"owner_id": "usr_victim"}}');
    await submit.handler({ params: { slug: 'test' }, body } as any, res);
    expect(res.statusCode).toBe(201);
    const sent = createData.mock.calls[0][0].data;
    expect(sent).toEqual({ subject: 'Help' });
    expect((sent as any).owner_id, 'no inherited owner_id either').toBeUndefined();
  });

  it('the insert is scoped by the declaration-derived publicFormGrant', async () => {
    const { submit, createData } = buildServer([{ fields: ['subject'] }]);
    await submit.handler({ params: { slug: 'test' }, body: { subject: 'Hi' } } as any, mockRes());
    expect(createData.mock.calls[0][0].context).toMatchObject({
      publicFormGrant: { object: 'ticket' },
      anonymous: true,
    });
  });
});

describe('POST /forms/:slug/submit — a form that declares nothing accepts nothing (#6920)', () => {
  // The write-side twin of #6601, ruled by maintainer comment 5229989845.
  //
  // Before this pin the filter read `allowedFields.size === 0 || allowedFields.has(k)`.
  // A form with no declared fields therefore did NOT accept "every field of the
  // object" — it accepted every KEY THE CALLER SENT, minus the #3022 anchors and
  // the three prototype keys. Measured on the real registered handler at
  // `origin/main`, anonymously, with a `sections: []` form:
  //
  //     submit accepted = ["email","internal_margin","internal_tier",
  //                        "not_even_a_field","status","subject"]
  //
  // `not_even_a_field` is not declared on `ticket` at all, which is what makes
  // "unbounded" literal rather than rhetorical: an anonymous visitor could set
  // `status`, an internal tier, a formula column — anything, on the one object
  // the form targets. A form created before its sections are wired is an
  // ordinary authoring mid-state, so nothing exotic was needed to reach it.
  //
  // Why a REFUSAL and not a silent drop: dropping the keys keeps the `201`, so a
  // caller that believes it submitted a support ticket is told it succeeded and
  // gets an empty row — the silence AGENTS.md's warn-vs-error rule names. Loud
  // is also the only answer that reaches the AUTHOR, who is the one who can fix
  // it. And a refusal that still INSERTED (a blank row per visitor) would be a
  // worse bug than the one being fixed, so every case here pins `createData`.

  const BUSINESS_KEYS = {
    subject: 'x',
    email: 'a@b.c',
    status: 'closed',
    internal_tier: 'strategic',
    internal_margin: '999',
    not_even_a_field: 'accepted',
  };

  async function submitTo(sections: any[] | undefined, body: any) {
    const { submit, createData } = buildServer(sections);
    const res = mockRes();
    await submit.handler({ params: { slug: 'test' }, body } as any, res);
    return { res, createData };
  }

  it('zero declared sections: the measured accepted set is REFUSED, envelope and all', async () => {
    const { res } = await submitTo([], { ...BUSINESS_KEYS, ...FORGED });
    // Both halves of the ADR-0112 envelope. A `toThrow`-shaped assertion would
    // not do here: this route never throws on the fall-through — it ANSWERED
    // 201 — so only the code+status pair separates "refused" from "accepted",
    // and only the code separates it from an unrelated 400 (a blank slug is
    // `INVALID_REQUEST`, a failed object validator is `VALIDATION_FAILED`).
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('zero declared sections: NOTHING is written — the refusal does not insert a blank row', async () => {
    const { createData } = await submitTo([], { ...BUSINESS_KEYS, ...FORGED });
    expect(createData, 'a refusal must not reach the data plane at all').toHaveBeenCalledTimes(0);
  });

  it('the refusal names the empty declaration and tells the author to wire sections', async () => {
    // The wording is contract here (#5240): this is the only signal the AUTHOR
    // gets, and "wire your sections" is the entire fix. Asserted on top of
    // code+status, never instead of them.
    const { res } = await submitTo([], BUSINESS_KEYS);
    expect(res.body.error).toContain('declares no fields');
    expect(res.body.error).toContain('sections');
  });

  it('the refusal leaks no object internals — it is readable by anyone on the internet', async () => {
    const { res } = await submitTo([], BUSINESS_KEYS);
    const wire = JSON.stringify(res.body);
    for (const leak of ['ticket', 'internal_tier', 'internal_margin', 'not_even_a_field', 'owner_id']) {
      expect(wire, `${leak} must not appear in an anonymous refusal`).not.toContain(leak);
    }
  });

  it('sections that exist but declare no fields are refused too', async () => {
    // Same degenerate `allowedFields`, reached by a different authoring shape —
    // and the same case the read side already pins ('sections that exist but
    // declare no fields publish nothing either').
    const { res, createData } = await submitTo([{ label: 'Details', fields: [] }, { label: 'More' }], BUSINESS_KEYS);
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(createData).toHaveBeenCalledTimes(0);
  });

  it('`sections` omitted entirely is refused too', async () => {
    const { res, createData } = await submitTo(undefined, BUSINESS_KEYS);
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(createData).toHaveBeenCalledTimes(0);
  });

  it('the refusal is on the DECLARATION, not on the body: an empty body is refused identically', async () => {
    // Gating on "the caller sent undeclared keys" instead would let an empty
    // POST through and insert the blank row this whole card is about. The form
    // collects nothing, so there is no body it can accept.
    const { res, createData } = await submitTo([], {});
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(createData).toHaveBeenCalledTimes(0);
  });

  it('NO-REGRESSION: a form that declares sections accepts exactly those fields, as it always did', async () => {
    // GUARD, not evidence. This assertion held BEFORE the change too — the
    // declared path always took `allowedFields.has(k)` and never consulted the
    // removed limb. It is here to prove working forms did not break.
    const { res, createData } = await submitTo(
      [{ fields: ['subject', { field: 'email' }] }],
      { ...BUSINESS_KEYS, ...FORGED },
    );
    expect(res.statusCode).toBe(201);
    expect(createData).toHaveBeenCalledTimes(1);
    expect(createData.mock.calls[0][0].data).toEqual({ subject: 'x', email: 'a@b.c' });
  });

  it('NO-REGRESSION: a declaring form still accepts an empty body (201, empty row)', async () => {
    // GUARD. The refusal must key off the DECLARATION only — a declaring form
    // with an empty body behaves exactly as before, letting the object's own
    // validators and hooks have the last word rather than this filter.
    const { res, createData } = await submitTo([{ fields: ['subject'] }], {});
    expect(res.statusCode).toBe(201);
    expect(createData.mock.calls[0][0].data).toEqual({});
  });
});

describe('GET /forms/:slug — schema/sections agree with the submit boundary (#3022)', () => {
  // The zero-sections case used to live here as "the all-fields schema
  // expansion excludes managed anchors", asserting
  // `['email', 'status', 'subject']`. That test pinned the ALL-FIELDS
  // expansion as correct and only checked that #3022's anchors stayed out of
  // it. #6601 removed the expansion outright, so the anchor property is vacuous
  // on that path (nothing at all is published) and the case now lives in the
  // #6601 block below, asserting the empty set. No coverage was dropped: the
  // anchor property still has its own zero-sections pin on the SUBMIT route
  // above, which is where it does work.

  it('a declared owner_id is dropped from the rendered sections and schema', async () => {
    const { resolve } = buildServer([{ fields: ['subject', { field: 'owner_id' }] }]);
    const res = mockRes();
    await resolve.handler({ params: { slug: 'test' }, headers: {} } as any, res);
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.body.objectSchema.fields)).toEqual(['subject']);
    const rendered = res.body.form.sections.flatMap((s: any) =>
      (s.fields ?? []).map((f: any) => (typeof f === 'string' ? f : f.field)));
    expect(rendered).toEqual(['subject']);
  });
});

describe('GET /forms/:slug — the published schema IS the declared field set (#6601)', () => {
  // Before this pin the narrowing read `allowed.size === 0 || allowed.has(name)`.
  // A form that declared no fields therefore fell through to EVERY
  // non-server-managed field of the target object, published to an ANONYMOUS
  // caller: labels, types, `internal_tier`'s picklist OPTION VALUES and
  // `internal_margin`'s formula EXPRESSION. A form created before its sections
  // are wired is a plausible authoring mid-state, so nothing exotic was needed
  // to reach it, and the route comment's "limited to fields referenced by the
  // form" was simply false there.
  //
  // Why the fix is "declare it or it is not published" rather than "publish
  // what the submit route accepts": when this landed, the submit route's
  // accepted set degenerated the SAME way for a section-less form
  // (`allowedFields.size === 0 ||`), so aligning the read surface to that write
  // surface would have republished exactly the set being removed. The
  // submit-side whitelist is a WRITE control and never was the backstop for a
  // READ disclosure. #6920 has since closed the write-side twin, so both planes
  // enforce the declaration — each on its own, not by deferring to the other.

  const SENSITIVE = ['internal_margin', 'internal_tier'];

  async function publishedFields(sections: any[] | undefined) {
    const { resolve } = buildServer(sections);
    const res = mockRes();
    await resolve.handler({ params: { slug: 'test' }, headers: {} } as any, res);
    expect(res.statusCode).toBe(200);
    return res;
  }

  it('zero declared sections: the schema publishes NOTHING, not every field of the object', async () => {
    const res = await publishedFields([]);
    expect(Object.keys(res.body.objectSchema.fields)).toEqual([]);
    // The envelope shape is unchanged — `objectSchema` stays an object, so no
    // client has to learn a new `null` case for this response.
    expect(res.body.objectSchema).toMatchObject({ name: 'ticket', label: 'Ticket' });
  });

  it('zero declared sections: option values and formula expressions are not on the wire at all', async () => {
    const res = await publishedFields([]);
    for (const name of SENSITIVE) {
      expect(res.body.objectSchema.fields[name], `${name} must not be published`).toBeUndefined();
    }
    // Asserted against the whole serialized response, not just the key we
    // happened to look under: the finding is about the VALUES escaping.
    const wire = JSON.stringify(res.body);
    expect(wire, 'picklist option value leaked').not.toContain('churn_risk');
    expect(wire, 'formula expression leaked').not.toContain('amount - cost');
  });

  it('sections that exist but declare no fields publish nothing either', async () => {
    const res = await publishedFields([{ label: 'Details', fields: [] }, { label: 'More' }]);
    expect(Object.keys(res.body.objectSchema.fields)).toEqual([]);
  });

  it('`sections` omitted entirely publishes nothing', async () => {
    const res = await publishedFields(undefined);
    expect(Object.keys(res.body.objectSchema.fields)).toEqual([]);
  });

  it('NO-REGRESSION: a form that declares sections publishes exactly those fields, as it always did', async () => {
    // This assertion held BEFORE the change too — the declared path always took
    // `allowed.has(name)`. It is a guard that working forms did not break, not
    // evidence for the fix.
    const res = await publishedFields([{ fields: ['subject', { field: 'email' }] }]);
    expect(Object.keys(res.body.objectSchema.fields).sort()).toEqual(['email', 'subject']);
    for (const name of SENSITIVE) {
      expect(res.body.objectSchema.fields[name]).toBeUndefined();
    }
  });

  it('NO-REGRESSION: a declared field publishes its full definition, options included', async () => {
    // The narrowing decides WHICH fields are published, never how much of one:
    // an author who declares `internal_tier` on a public form is publishing it.
    const res = await publishedFields([{ fields: ['internal_tier'] }]);
    expect(Object.keys(res.body.objectSchema.fields)).toEqual(['internal_tier']);
    expect(res.body.objectSchema.fields.internal_tier.options).toHaveLength(2);
  });
});

describe('[#21180] GET /forms/:slug — lookup, master_detail and user fields are stripped unconditionally', () => {
  // Ruling E on #21079 (comment 5933054144): anonymous public forms no longer
  // take these three field types. The strip already existed; until this card a
  // `publicPicker` block on the field's section entry was the opt-in that kept
  // the field. The opt-in is retired, so the strip is unconditional — pinned
  // here with a STORED pre-retirement row that still carries the block (the
  // reader hands the routes the raw row), because that row is exactly what the
  // old condition would have kept.
  const crmObject = {
    name: 'ticket',
    label: 'Ticket',
    fields: {
      subject: { type: 'text', label: 'Subject' },
      contact_id: { type: 'lookup', reference: 'contact', label: 'Contact' },
      account_id: { type: 'master_detail', reference: 'account', label: 'Account' },
      assignee: { type: 'user', label: 'Assignee' },
    },
  };

  it('all three are left off the anonymous rendering, even with a stored picker block; the text field survives', async () => {
    const { resolve } = buildServer([{
      label: 'Details',
      fields: [
        'subject',
        { field: 'contact_id', publicPicker: { displayFields: ['name'] } },
        { field: 'account_id', publicPicker: { displayFields: ['name'] } },
        { field: 'assignee', publicPicker: { displayFields: ['name'] } },
      ],
    }], crmObject);
    const res = mockRes();
    await resolve.handler({ params: { slug: 'test' }, headers: {} } as any, res);
    expect(res.statusCode).toBe(200);
    const rendered = res.body.form.sections.flatMap((s: any) =>
      (s.fields ?? []).map((f: any) => (typeof f === 'string' ? f : f.field)));
    // The plain text field is the control: the strip is by TYPE, not a blanket drop.
    expect(rendered).toEqual(['subject']);
  });

  describe('a section the strip leaves without a field (#47752)', () => {
    const served = async (sections: any[]) => {
      const { resolve } = buildServer(sections, crmObject);
      const res = mockRes();
      await resolve.handler({ params: { slug: 'test' }, headers: {} } as any, res);
      expect(res.statusCode).toBe(200);
      return res.body.form.sections;
    };

    it('is not served, and nothing in the answer says so; one its author left empty or misspelt is', async () => {
      const sections = await served([
        { label: 'People', fields: ['contact_id', { field: 'assignee' }] },
        { label: 'Details', fields: ['subject', 'account_id'] },
        { label: 'Anchors', fields: ['owner_id'] },
        { label: 'Review', fields: [] },
        { label: 'No list' },
        { label: 'Typo', fields: ['subjcet'] },
      ]);
      expect(sections).toEqual([
        { label: 'Details', fields: ['subject'] },
        { label: 'Review', fields: [] },
        { label: 'No list', fields: [] },
        { label: 'Typo', fields: ['subjcet'] },
      ]);
    });

    const ALL_GONE = [{ label: 'People', fields: ['contact_id'] }, { label: 'Anchors', fields: ['owner_id'] }];

    it('leaves no section when every one goes', async () => {
      expect(await served(ALL_GONE)).toEqual([]);
    });

    it('CONTROL: the submit door still judges such a form by its declaration', async () => {
      const { submit, createData } = buildServer(ALL_GONE, crmObject);
      const res = mockRes();
      await submit.handler({ params: { slug: 'test' }, body: { subject: 'x', owner_id: 'usr_victim' } } as any, res);
      // Not the 400 of a form that declares no fields (#6920).
      expect(res.statusCode).toBe(201);
      expect(createData.mock.calls.map(([ask]) => ask.data)).toEqual([{}]);
    });
  });
});

describe('[#21180] GET /forms/:slug/lookup/:field is gone — it answers what any unregistered path answers', () => {
  // The anonymous record-search picker route is deleted, not refused: no
  // registered route matches the path, so the adapter's own unmatched-request
  // answer is the whole response. Driven through the real `HonoHttpServer`
  // (the adapter `os serve` mounts), with the unmatched-request seam installed
  // the way `HonoServerPlugin.start()` installs it, because "unregistered" is
  // the adapter's statement, not a handler's. The control is a sibling path of
  // the same shape that never existed; the lit control is the registered
  // resolve route on the same harness, which answers its own envelope.
  async function answer(path: string) {
    const server = new HonoHttpServer(0);
    const protocol: any = {
      getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
      getMetaTypes: vi.fn().mockResolvedValue([]),
      getMetaItems: vi.fn(async ({ type }: { type: string }) => {
        if (type === 'form') return projectedFormsOf([formView([{ fields: ['subject', 'owner_id'] }])]);
        if (type === 'view') return [formView([{ fields: ['subject', 'owner_id'] }])];
        if (type === 'object') return [ticketObject];
        return [];
      }),
      findData: vi.fn().mockResolvedValue({ records: [{ id: 'usr_1', name: 'Ada' }] }),
    };
    const rest = new RestServer(server as any, protocol, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
    rest.registerRoutes();
    server.installNotFoundSeam();
    const res: Response = await server.getRawApp().fetch(new Request(`http://local${path}`));
    return { status: res.status, body: (await res.json()) as any, findData: protocol.findData };
  }

  it('no route is registered for the path', () => {
    const rest = new RestServer(mockServer() as any, {} as any, { api: { requireAuth: false } } as any);
    rest.registerRoutes();
    const forms = rest.getRoutes().filter((r) => r.path.includes('/forms/')).map((r) => `${r.method} ${r.path}`);
    expect(forms.some((r) => r.includes('/lookup/'))).toBe(false);
    // Anti-vacuity: the two surviving public-form routes are still mounted.
    expect(forms.some((r) => r.startsWith('GET ') && r.endsWith('/forms/:slug'))).toBe(true);
    expect(forms.some((r) => r.startsWith('POST ') && r.endsWith('/forms/:slug/submit'))).toBe(true);
  });

  it('the old picker path and a never-registered sibling get the same answer, and nothing is searched', async () => {
    const picker = await answer('/api/v1/forms/test/lookup/owner_id?q=a');
    const control = await answer('/api/v1/forms/test/never_registered/owner_id?q=a');
    expect(picker.status).toBe(404);
    expect(picker.body?.error?.code).toBe('ENDPOINT_NOT_FOUND');
    expect(picker.status).toBe(control.status);
    expect(JSON.stringify(picker.body).replace('/lookup/', '/never_registered/')).toBe(JSON.stringify(control.body));
    expect(picker.findData).not.toHaveBeenCalled();
    // Lit control: the same harness DOES dispatch a registered public-form route.
    const resolved = await answer('/api/v1/forms/test');
    expect(resolved.status).toBe(200);
    expect(resolved.body?.slug).toBe('test');
  });
});

describe('POST /forms/:slug/submit — a validation rule refuses in the visitor\'s language (#41334)', () => {
  // The record door renders a rule's refusal from the package bundle for the
  // caller's `Accept-Language` (rest-server.ts passes `requestLocale`). This
  // door built its execution context with no locale, so a visitor on a
  // translated form read the rule's sentence in the source language. The
  // write below is the real one: the real protocol's `createData` over a real
  // `ObjectQL` + SQLite, whose rule-message rendering reads the context's
  // `locale`; only the form's own resolution is the harness above.
  const OBJECT = 'lead_41334';
  const AUTHORED_EN = 'Enter a first name or a last name. Either one can hold the whole name.';
  const AUTHORED_ZH = '请填写姓氏或名字,至少填一项。';

  const leadObject = {
    name: OBJECT,
    label: 'Lead',
    fields: {
      first_name: { name: 'first_name', type: 'text' as const, label: 'First name' },
      last_name: { name: 'last_name', type: 'text' as const, label: 'Last name' },
      email: { name: 'email', type: 'text' as const, label: 'Email' },
    },
    validations: [{
      type: 'script',
      name: 'person_name_required',
      message: AUTHORED_EN,
      condition: "(record.first_name == null || record.first_name == '') && (record.last_name == null || record.last_name == '')",
    }],
  };

  const BUNDLE: Record<string, any> = {
    en: { objects: { [OBJECT]: { label: 'Lead', _validations: { person_name_required: { message: AUTHORED_EN } } } } },
    'zh-CN': { objects: { [OBJECT]: { label: '线索', _validations: { person_name_required: { message: AUTHORED_ZH } } } } },
  };

  /** Shaped like the served `FileI18nAdapter`: exact locale, then the fallback, then the key. */
  const i18n = {
    t(key: string, locale: string): string {
      const dig = (data: unknown) => key.split('.').reduce<unknown>(
        (cur, part) => (cur && typeof cur === 'object' ? (cur as any)[part] : undefined), data);
      const hit = dig(BUNDLE[locale]) ?? dig(BUNDLE.en);
      return typeof hit === 'string' ? hit : key;
    },
    getLocales: () => Object.keys(BUNDLE),
    getTranslations: (locale: string) => BUNDLE[locale] ?? {},
    getFallbackLocale: () => 'en',
  };

  let engine: any;
  let submit: any;

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any), true);
    await engine.init();
    engine.registry.registerObject(leadObject as any);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    engine.setI18nService(i18n as any);
    const real = new ObjectStackProtocolImplementation(engine as any);

    const view = {
      name: 'contact_us',
      object: OBJECT,
      viewKind: 'form',
      config: {
        data: { object: OBJECT },
        sections: [{ fields: ['first_name', 'last_name', 'email'] }],
        sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/contact-us' },
      },
    };
    const protocol: any = {
      getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
      getMetaTypes: vi.fn().mockResolvedValue([]),
      getMetaItems: vi.fn(async ({ type }: { type: string }) => {
        if (type === 'form') return projectedFormsOf([view]);
        if (type === 'view') return [view];
        if (type === 'object') return [leadObject];
        return [];
      }),
      createData: (request: any) => real.createData(request),
    };
    const rest = new RestServer(mockServer() as any, protocol, { api: { requireAuth: false } } as any);
    rest.registerRoutes();
    submit = rest.getRoutes().find((r) => r.method === 'POST' && r.path.endsWith('/forms/:slug/submit'))!;
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  async function submitWith(acceptLanguage: string | undefined, body: Record<string, unknown>) {
    const res = mockRes();
    const headers = acceptLanguage ? { 'accept-language': acceptLanguage } : {};
    await submit.handler({ params: { slug: 'contact-us' }, headers, query: {}, body } as any, res);
    return res;
  }

  /** The rule's own entry on the refusal's `fields[]`. */
  const ruleEntry = (body: any) => (body?.fields ?? []).find((f: any) => f?.code === 'rule_violation');

  it.each([
    ['zh-CN', AUTHORED_ZH, AUTHORED_EN],
    ['en', AUTHORED_EN, AUTHORED_ZH],
  ])('Accept-Language %s reads the rule\'s refusal in that locale', async (header, expected, other) => {
    const res = await submitWith(header, { email: 'a@b.c' });
    expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(ruleEntry(res.body)?.message, JSON.stringify(res.body)).toBe(expected);
    // Nowhere on the answer does the other locale's sentence appear.
    expect(JSON.stringify(res.body)).not.toContain(other);
  });

  it('CONTROL: a submission the rule admits is written, so the refusals above are the rule\'s', async () => {
    const res = await submitWith('zh-CN', { first_name: 'Ada', email: 'a@b.c' });
    expect(res.statusCode, JSON.stringify(res.body)).toBe(201);
    expect(typeof res.body.id).toBe('string');
  });
});

describe('POST /forms/:slug/submit — the door\'s own refusals speak the visitor\'s language (#41375)', () => {
  // The door refuses a missing form-required field, a value in a file field
  // and a value outside an entry's `options` subset BEFORE the write (#24131,
  // #25572, #27606). Those
  // sentences were rendered with no locale, so a visitor on a translated form
  // read them in English while the write's own refusals (#41334) answered in
  // the visitor's language. Expected sentences come from the catalog itself
  // for the locale under test: what is pinned is WHICH locale answers.
  const caseObject = {
    name: 'ticket',
    label: 'Ticket',
    fields: {
      id: { type: 'text' },
      subject: { type: 'text', label: 'Subject' },
      receipt: { type: 'file', label: 'Receipt' },
      priority: {
        type: 'select',
        label: 'Priority',
        options: [
          { label: 'Low', value: 'low' },
          { label: 'High', value: 'high' },
          { label: 'Critical', value: 'critical' },
        ],
      },
      tags: {
        type: 'multiselect',
        label: 'Tags',
        options: [
          { label: 'Billing', value: 'billing' },
          { label: 'Outage', value: 'outage' },
          { label: 'Internal', value: 'internal' },
        ],
      },
    },
  };
  const sections = [{
    fields: [
      { field: 'subject', required: true },
      { field: 'receipt' },
      { field: 'priority', options: ['low', 'high'] },
      { field: 'tags', options: ['billing', 'outage'] },
    ],
  }];

  /** The four door refusals, rendered by the catalog for `locale`. */
  const expected = (locale: string) => ({
    subject: render({ messageKey: 'required', label: 'Subject', field: 'subject', params: {} }, { locale }),
    receipt: render({ messageKey: 'public_form_file_refused', label: 'Receipt', field: 'receipt', params: {} }, { locale }),
    priority: render({ messageKey: 'invalid_option', label: 'Priority', field: 'priority', params: { allowed: 'low, high' } }, { locale }),
    tags: render({
      messageKey: 'invalid_option_value', label: 'Tags', field: 'tags',
      params: { allowed: 'billing, outage', value: 'internal' },
    }, { locale }),
  });

  async function submitWith(acceptLanguage: string | undefined, body: Record<string, unknown>) {
    const { submit, createData } = buildServer(sections, caseObject);
    const res = mockRes();
    const headers = acceptLanguage ? { 'accept-language': acceptLanguage } : {};
    await submit.handler({ params: { slug: 'test' }, headers, query: {}, body } as any, res);
    return { res, createData };
  }

  const refusing = { receipt: 'file_receipt_1', priority: 'critical', tags: ['billing', 'internal'] };
  const messagesOf = (body: any): Record<string, string> =>
    Object.fromEntries((body?.fields ?? []).map((f: any) => [f.field, f.message]));

  it.each([
    ['zh-CN', 'zh-CN', 'en'],
    ['en', 'en', 'zh-CN'],
    ['zh-CN,zh;q=0.9,en;q=0.5', 'zh-CN', 'en'],
  ])('Accept-Language %s reads the required, file-field and invalid_option refusals in %s', async (header, locale, other) => {
    const { res, createData } = await submitWith(header, refusing);
    expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((res.body.fields ?? []).map((f: any) => [f.field, f.code])).toEqual([
      ['subject', 'required'],
      ['receipt', 'invalid_value'],
      ['priority', 'invalid_option'],
      ['tags', 'invalid_option'],
    ]);
    expect(messagesOf(res.body)).toEqual(expected(locale));
    // The other locale's sentences appear nowhere on the answer.
    for (const sentence of Object.values(expected(other))) {
      expect(JSON.stringify(res.body)).not.toContain(sentence);
    }
    expect(createData).not.toHaveBeenCalled();
  });

  it('CONTROL: the two locales\' sentences differ, so the pins above can tell them apart', () => {
    const zh = expected('zh-CN');
    const en = expected('en');
    for (const field of Object.keys(en) as Array<keyof typeof en>) expect(zh[field]).not.toBe(en[field]);
  });

  it('CONTROL: with no Accept-Language the door answers in the default (en)', async () => {
    const { res } = await submitWith(undefined, refusing);
    expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
    expect(messagesOf(res.body)).toEqual(expected('en'));
  });

  it('CONTROL: a zh-CN submission the door admits is written', async () => {
    const { res, createData } = await submitWith('zh-CN', { subject: '打印机坏了', priority: 'high', tags: ['outage'] });
    expect(res.statusCode, JSON.stringify(res.body)).toBe(201);
    expect(createData).toHaveBeenCalledTimes(1);
  });

  describe('with a served i18n service holding a deployment override', () => {
    // A deployment overrides the catalog's `required` sentence in its `en`
    // and `es` bundles (fallback `en`, default `es`). The double is shaped
    // like the served `FileI18nAdapter`: `t` resolves the locale EXACTLY,
    // then the fallback, then answers the key. A visitor sending `es-MX`
    // must read the Spanish override, which only a locale negotiated against
    // `getLocales()` reaches: `t('…', 'es-MX')` falls to the English one.
    const OVERRIDE_EN = 'Please fill in {{label}} (deployment wording)';
    const OVERRIDE_ES = 'Rellene {{label}}, por favor (texto de la instalación)';
    const BUNDLE: Record<string, any> = {
      en: { validation: { field: { required: OVERRIDE_EN } } },
      es: { validation: { field: { required: OVERRIDE_ES } } },
    };
    const i18n = {
      t(key: string, locale: string): string {
        const dig = (data: unknown) => key.split('.').reduce<unknown>(
          (cur, part) => (cur && typeof cur === 'object' ? (cur as any)[part] : undefined), data);
        const hit = dig(BUNDLE[locale]) ?? dig(BUNDLE.en);
        return typeof hit === 'string' ? hit : key;
      },
      getLocales: () => Object.keys(BUNDLE),
      getTranslations: (locale: string) => BUNDLE[locale] ?? {},
      getFallbackLocale: () => 'en',
      getDefaultLocale: () => 'es',
    };
    const fill = (template: string) => template.replace('{{label}}', 'Subject');

    async function submitServed(
      acceptLanguage: string | undefined, body: Record<string, unknown>, query: Record<string, string> = {},
      served: any = i18n,
    ) {
      const createData = vi.fn().mockResolvedValue({ object: 'ticket', id: 'rec_1', record: {} });
      const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn(async ({ type }: { type: string }) => {
          if (type === 'form') return projectedFormsOf([formView(sections)]);
          if (type === 'view') return [formView(sections)];
          if (type === 'object') return [caseObject];
          return [];
        }),
        createData,
      };
      const rest = new RestServer(
        mockServer() as any, protocol, { api: { requireAuth: false } } as any,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        // i18nServiceProvider — the 14th constructor argument.
        async () => served,
      );
      rest.registerRoutes();
      const submit = rest.getRoutes().find((r) => r.method === 'POST' && r.path.endsWith('/forms/:slug/submit'))!;
      const res = mockRes();
      const headers = acceptLanguage !== undefined ? { 'accept-language': acceptLanguage } : {};
      await submit.handler({ params: { slug: 'test' }, headers, query, body } as any, res);
      return { res, createData };
    }

    it.each([
      ['es-MX', OVERRIDE_ES, OVERRIDE_EN],
      ['es', OVERRIDE_ES, OVERRIDE_EN],
      ['en-GB', OVERRIDE_EN, OVERRIDE_ES],
    ])('Accept-Language %s reads the deployment override negotiated to the locale the service holds', async (header, wanted, other) => {
      const { res, createData } = await submitServed(header, refusing);
      expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(messagesOf(res.body).subject, JSON.stringify(res.body)).toBe(fill(wanted));
      expect(JSON.stringify(res.body)).not.toContain(fill(other));
      expect(createData).not.toHaveBeenCalled();
    });

    it.each([
      ['A: declares en, reads German', ['en'], 'de', 'Bitte ausfüllen: {{label}}'],
      ['B: declares en and zh-Hans, reads Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', '請填寫{{label}}'],
      ['CONTROL: declares en and zh-Hans, reads zh-Hans', ['en', 'zh-Hans'], 'zh-Hans', '请填写{{label}}'],
    ])('[#47514] a sentence the platform holds in a language the project does not declare. %s', async (_case, declared, header, wanted) => {
      const held: Record<string, string> = {
        en: OVERRIDE_EN, 'zh-Hans': '请填写{{label}}', 'zh-Hant': '請填寫{{label}}', de: 'Bitte ausfüllen: {{label}}',
      };
      const service = {
        ...i18n,
        t: (key: string, locale: string) => (key === 'validation.field.required' ? (held[locale] ?? held.en) : key),
        getLocales: () => declared,
        getTranslations: (locale: string) => (held[locale] ? { validation: { field: { required: held[locale] } } } : {}),
        getDefaultLocale: () => 'en',
      };
      const { res } = await submitServed(header, refusing, {}, service);
      expect(messagesOf(res.body).subject, JSON.stringify(res.body)).toBe(fill(wanted));
    });

    it.each([
      ['a malformed', 'zh_CN!'],
      ['an overlong', 'zh-CN-abcdefgh-abcdefgh-abcdefgh-abcd'],
    ])('%s visitor locale falls back to the deployment default', async (_kind, header) => {
      const { res } = await submitServed(header, refusing);
      expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
      expect(messagesOf(res.body).subject, JSON.stringify(res.body)).toBe(fill(OVERRIDE_ES));
      const admitted = await submitServed(header, { subject: 'Hola' });
      expect(admitted.res.statusCode, JSON.stringify(admitted.res.body)).toBe(201);
      expect(admitted.createData.mock.calls[0][0].context).toMatchObject({ locale: 'es' });
    });

    describe('and its getLocales() throws (#39768)', () => {
      const localesDown = () => ({ ...i18n, getLocales: () => { throw new Error('locale store down'); } });
      /** What `run` made the door warn, at the shipped log level. */
      async function warnedBy(run: () => Promise<void>) {
        vi.stubEnv('OS_REST_LOG', 'info');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
          await run();
          return warn.mock.calls.filter((call) => String(call[0]).includes('could not read the i18n service\'s locales'));
        } finally {
          warn.mockRestore();
          vi.unstubAllEnvs();
        }
      }

      it('the refusals are served in the requested tag, and the fault is warned about once, with nothing of the request', async () => {
        const service = localesDown();
        const warned = await warnedBy(async () => {
          for (let i = 0; i < 3; i += 1) {
            const { res, createData } = await submitServed('es', refusing, {}, service);
            expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
            expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
            expect(messagesOf(res.body)).toEqual({ ...expected('es'), subject: fill(OVERRIDE_ES) });
            expect(createData).not.toHaveBeenCalled();
          }
          // A submission the door admits asks the same question.
          const admitted = await submitServed('es', { subject: 'Hola' }, {}, service);
          expect(admitted.res.statusCode, JSON.stringify(admitted.res.body)).toBe(201);
        });
        expect(warned).toHaveLength(1);
        expect(warned[0][1]).toMatchObject({ message: 'locale store down' });
        const line = warned[0].map(String).join(' ');
        for (const typed of ['critical', 'file_receipt_1', 'Hola']) expect(line).not.toContain(typed);
        expect(line).not.toMatch(/\bes\b/);
      });

      it('a second failing service is warned about too', async () => {
        const warned = await warnedBy(async () => {
          await submitServed('es', refusing, {}, localesDown());
          await submitServed('es', refusing, {}, localesDown());
        });
        expect(warned).toHaveLength(2);
      });

      it('CONTROL: a service that answers is not warned about', async () => {
        const warned = await warnedBy(async () => { await submitServed('es', refusing); });
        expect(warned).toEqual([]);
      });
    });

    it('CONTROL: a well-formed ?locale= tag with a singleton subtag keeps its language, and the write\'s context keeps the tag', async () => {
      const tag = 'en-US-u-ca-gregory';
      const { res } = await submitServed(undefined, refusing, { locale: tag });
      expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
      expect(messagesOf(res.body).subject, JSON.stringify(res.body)).toBe(fill(OVERRIDE_EN));
      expect(JSON.stringify(res.body)).not.toContain(fill(OVERRIDE_ES));
      const admitted = await submitServed(undefined, { subject: 'Hello' }, { locale: tag });
      expect(admitted.res.statusCode, JSON.stringify(admitted.res.body)).toBe(201);
      expect(admitted.createData.mock.calls[0][0].context).toMatchObject({ locale: tag });
    });

    it('CONTROL: a BCP-47 shaped tag of 35 characters is kept, and the write\'s context carries it un-negotiated', async () => {
      const tag = 'es-MX-abcdefgh-abcdefgh-abcdefgh-ab';
      expect(tag.length).toBe(35);
      const { res, createData } = await submitServed(tag, { subject: 'Hola' });
      expect(res.statusCode, JSON.stringify(res.body)).toBe(201);
      expect(createData.mock.calls[0][0].context).toMatchObject({ locale: tag });
    });
  });
});

describe('POST /forms/:slug/submit — the door\'s refusals name the field by the visitor\'s translated label (#41444)', () => {
  // The door's own refusals (#41375) read in the visitor's language, but named
  // the field by its AUTHORED label: a zh-CN visitor on a form whose fields
  // are authored in English and translated in the app's zh-CN bundle read
  // 「Receipt不能…」 while the form itself showed the translated label. The
  // label is now the one the form's GET serves for the same locale.
  const caseObject = {
    name: 'ticket',
    label: 'Ticket',
    fields: {
      id: { type: 'text' },
      subject: { type: 'text', label: 'Subject' },
      receipt: { type: 'file', label: 'Receipt' },
      priority: {
        type: 'select',
        label: 'Priority',
        options: [
          { label: 'Low', value: 'low' },
          { label: 'High', value: 'high' },
          { label: 'Critical', value: 'critical' },
        ],
      },
      tags: {
        type: 'multiselect',
        label: 'Tags',
        options: [
          { label: 'Billing', value: 'billing' },
          { label: 'Outage', value: 'outage' },
          { label: 'Internal', value: 'internal' },
        ],
      },
    },
  };
  const sections = [{
    fields: [
      { field: 'subject', required: true },
      { field: 'receipt' },
      { field: 'priority', options: ['low', 'high'] },
      { field: 'tags', options: ['billing', 'outage'] },
    ],
  }];
  const ZH_LABELS = { subject: '主题', receipt: '收据', priority: '优先级', tags: '标签' };
  const translatedBundle: Record<string, any> = {
    en: { objects: { ticket: { label: 'Ticket' } } },
    'zh-CN': {
      objects: {
        ticket: {
          label: '工单',
          fields: Object.fromEntries(Object.entries(ZH_LABELS).map(([name, label]) => [name, { label }])),
        },
      },
    },
  };
  // The same app with no field labels in its zh-CN bundle.
  const untranslatedBundle: Record<string, any> = {
    en: { objects: { ticket: { label: 'Ticket' } } },
    'zh-CN': { objects: { ticket: { label: '工单' } } },
  };
  /** Shaped like the served `FileI18nAdapter`: exact locale, then the fallback, then the key. */
  const i18nOver = (bundle: Record<string, any>) => ({
    t(key: string, locale: string): string {
      const dig = (data: unknown) => key.split('.').reduce<unknown>(
        (cur, part) => (cur && typeof cur === 'object' ? (cur as any)[part] : undefined), data);
      const hit = dig(bundle[locale]) ?? dig(bundle.en);
      return typeof hit === 'string' ? hit : key;
    },
    getLocales: () => Object.keys(bundle),
    getTranslations: (locale: string) => bundle[locale] ?? {},
    getFallbackLocale: () => 'en',
    getDefaultLocale: () => 'en',
  });

  function serve(bundle: Record<string, any>) {
    const createData = vi.fn().mockResolvedValue({ object: 'ticket', id: 'rec_1', record: {} });
    const protocol: any = {
      getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
      getMetaTypes: vi.fn().mockResolvedValue([]),
      getMetaItems: vi.fn(async ({ type }: { type: string }) => {
        if (type === 'form') return projectedFormsOf([formView(sections)]);
        if (type === 'view') return [formView(sections)];
        if (type === 'object') return [caseObject];
        return [];
      }),
      createData,
    };
    const i18n = i18nOver(bundle);
    const rest = new RestServer(
      mockServer() as any, protocol, { api: { requireAuth: false } } as any,
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined,
      // i18nServiceProvider — the 14th constructor argument.
      async () => i18n as any,
    );
    rest.registerRoutes();
    const find = (method: string, suffix: string) =>
      rest.getRoutes().find((r) => r.method === method && r.path.endsWith(suffix))!;
    return { createData, resolve: find('GET', '/forms/:slug'), submit: find('POST', '/forms/:slug/submit') };
  }

  async function call(route: any, acceptLanguage: string, body?: Record<string, unknown>) {
    const res = mockRes();
    await route.handler({ params: { slug: 'test' }, headers: { 'accept-language': acceptLanguage }, query: {}, body } as any, res);
    return res;
  }

  /** The four door refusals, rendered by the catalog for `locale` with `labels`. */
  const expected = (locale: string, labels: Record<keyof typeof ZH_LABELS, string>) => ({
    subject: render({ messageKey: 'required', label: labels.subject, field: 'subject', params: {} }, { locale }),
    receipt: render({ messageKey: 'public_form_file_refused', label: labels.receipt, field: 'receipt', params: {} }, { locale }),
    priority: render({ messageKey: 'invalid_option', label: labels.priority, field: 'priority', params: { allowed: 'low, high' } }, { locale }),
    tags: render({
      messageKey: 'invalid_option_value', label: labels.tags, field: 'tags',
      params: { allowed: 'billing, outage', value: 'internal' },
    }, { locale }),
  });
  const AUTHORED = { subject: 'Subject', receipt: 'Receipt', priority: 'Priority', tags: 'Tags' };
  const refusing = { receipt: 'file_receipt_1', priority: 'critical', tags: ['billing', 'internal'] };
  const entriesOf = (body: any): Record<string, { message: string; label: string }> =>
    Object.fromEntries((body?.fields ?? []).map((f: any) => [f.field, { message: f.message, label: f.label }]));

  it('a zh-CN visitor reads every pre-write refusal with the zh-CN field label inside the zh-CN sentence', async () => {
    const { submit, createData } = serve(translatedBundle);
    const res = await call(submit, 'zh-CN', refusing);
    expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    const entries = entriesOf(res.body);
    const zh = expected('zh-CN', ZH_LABELS);
    for (const field of Object.keys(ZH_LABELS) as Array<keyof typeof ZH_LABELS>) {
      expect(entries[field], JSON.stringify(res.body)).toEqual({ message: zh[field], label: ZH_LABELS[field] });
    }
    // No authored label leaks into the answer.
    for (const label of Object.values(AUTHORED)) expect(JSON.stringify(res.body)).not.toContain(label);
    expect(createData).not.toHaveBeenCalled();
  });

  it('the refusal\'s label is the label the form\'s GET serves the same visitor', async () => {
    const { resolve, submit } = serve(translatedBundle);
    const form = await call(resolve, 'zh-CN');
    expect(form.statusCode, JSON.stringify(form.body)).toBe(200);
    const refused = await call(submit, 'zh-CN', refusing);
    const entries = entriesOf(refused.body);
    for (const field of Object.keys(ZH_LABELS)) {
      expect(entries[field]?.label, field).toBe(form.body.objectSchema.fields[field].label);
    }
  });

  it('with no zh-CN field label in the bundle, the zh-CN sentence names the authored label', async () => {
    const { submit } = serve(untranslatedBundle);
    const res = await call(submit, 'zh-CN', refusing);
    expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
    const entries = entriesOf(res.body);
    const zh = expected('zh-CN', AUTHORED);
    for (const field of Object.keys(AUTHORED) as Array<keyof typeof AUTHORED>) {
      expect(entries[field], JSON.stringify(res.body)).toEqual({ message: zh[field], label: AUTHORED[field] });
    }
  });

  it('CONTROL: an en visitor on the translated app reads the authored labels', async () => {
    const { submit } = serve(translatedBundle);
    const res = await call(submit, 'en', refusing);
    expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
    const entries = entriesOf(res.body);
    const en = expected('en', AUTHORED);
    for (const field of Object.keys(AUTHORED) as Array<keyof typeof AUTHORED>) {
      expect(entries[field], JSON.stringify(res.body)).toEqual({ message: en[field], label: AUTHORED[field] });
    }
    for (const label of Object.values(ZH_LABELS)) expect(JSON.stringify(res.body)).not.toContain(label);
  });
});
