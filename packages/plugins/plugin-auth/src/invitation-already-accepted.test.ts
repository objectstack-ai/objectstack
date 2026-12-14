// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#33681] `GET /organization/get-invitation`: a signed-in recipient who opens
// an invitation they already accepted, and is still a member, is answered
// `409 INVITATION_ALREADY_ACCEPTED` naming the organization. Every other caller
// and state reads exactly as the vendor answers it — the CONTROLs below.
//
// The REAL better-auth pipeline through a REAL `AuthManager`, the harness of
// `list-user-invitations-verification.test.ts` (its header explains the
// audience-gate seed row every fixture user carries).

// Pays the first load of the egress module at collection, not inside a clocked test.
import '@objectstack/core/egress';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/objectql';
import { AuthManager } from './auth-manager';
import { inviteForAudienceGate } from './audience-gate-test-support';
import {
  GET_INVITATION_PATH,
  INVITATION_ALREADY_ACCEPTED,
  answerAlreadyAcceptedInvitation,
} from './invitation-already-accepted';

const SECRET = 'test-secret-at-least-32-chars-long!!';
const BASE = 'http://localhost:3000';
const DEFAULT_ORG = 'org_default';
const PARTNER_ORG = 'org_partner';
const PASSWORD = 'S3cure!Passw0rd-33681';

/** The minimal engine double the other end-to-end auth-manager suites use. */
const createMemoryEngine = () => {
  const tables = new Map<string, any[]>();
  const rows = (name: string) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };
  const eq = (a: any, b: any) =>
    a instanceof Date || b instanceof Date
      ? new Date(a as any).getTime() === new Date(b as any).getTime()
      : a === b;
  const matches = (row: any, where: Record<string, any> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      // A conjunction of conditions, as the engine's predicate path takes one.
      if (k === '$and' && Array.isArray(v)) return v.every((w) => matches(row, w));
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      const actual = row[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
        if ('$ne' in v) return !eq(actual, v.$ne);
        if ('$in' in v) return (v.$in as any[]).some((x) => eq(actual, x));
        if ('$gt' in v) return actual > v.$gt;
        if ('$gte' in v) return actual >= v.$gte;
        if ('$lt' in v) return actual < v.$lt;
        if ('$lte' in v) return actual <= v.$lte;
        if ('$regex' in v) return new RegExp(String(v.$regex)).test(String(actual ?? ''));
      }
      return eq(actual, v);
    });

  let seq = 0;
  return {
    tables,
    async insert(name: string, data: any) {
      const row = { id: data.id ?? `row_${++seq}`, ...data };
      rows(name).push(row);
      return { ...row };
    },
    async findOne(name: string, q: any = {}) {
      assertEngineFindOnePredicate(name, q);
      const found = rows(name).find((r) => matches(r, q.where));
      return found ? { ...found } : null;
    },
    async find(name: string, q: any = {}) {
      let out = rows(name).filter((r) => matches(r, q.where));
      const order = q.orderBy?.[0];
      if (order) {
        out = [...out].sort(
          (a, b) => (a[order.field] > b[order.field] ? 1 : -1) * (order.order === 'desc' ? -1 : 1),
        );
      }
      if (typeof q.offset === 'number') out = out.slice(q.offset);
      // By PRESENCE, not truthiness: `limit: 0` is a bound, not its absence
      // (`check:objectql-double-limit`).
      if (typeof q.limit === 'number') out = out.slice(0, q.limit);
      return out.map((r) => ({ ...r }));
    },
    async count(name: string, q: any = {}) {
      return rows(name).filter((r) => matches(r, q.where)).length;
    },
    async update(name: string, patch: any, options?: any) {
      const dispatch = assertEngineUpdateDispatch(patch, options);
      // The predicate path (`multi: true`, a `where` and no id in the payload)
      // writes every matching row and answers how many it wrote.
      if (dispatch.kind === 'multi') {
        const targets = rows(name).filter((r) => matches(r, options?.where));
        for (const target of targets) Object.assign(target, patch);
        return targets.length;
      }
      const row = rows(name).find((r) => r.id === patch.id);
      if (!row) return null;
      Object.assign(row, patch);
      return { ...row };
    },
    async delete(name: string, q: any = {}) {
      assertEngineDeleteDispatch(q);
      const table = rows(name);
      const keep = table.filter((r) => !matches(r, q.where));
      tables.set(name, keep);
      return table.length - keep.length;
    },
  };
};

type MemoryEngine = ReturnType<typeof createMemoryEngine>;

const singleOrgTenancy = () =>
  ({
    posture: 'single',
    requestedPosture: 'single',
    isolationActive: false,
    requested: false,
    degraded: false,
    defaultOrgId: async () => DEFAULT_ORG,
  }) as any;

const makeManager = (engine: MemoryEngine) =>
  new AuthManager({
    secret: SECRET,
    baseUrl: BASE,
    dataEngine: engine as any,
    membershipPolicy: 'auto',
    getTenancy: () => singleOrgTenancy(),
  });

const cookieFrom = (response: Response): string =>
  (response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0])
    .filter(Boolean)
    .join('; ');

const post = (manager: AuthManager, path: string, body: unknown, cookie?: string) =>
  manager.handleRequest(
    new Request(`${BASE}/api/v1/auth${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );

const get = (manager: AuthManager, path: string, cookie?: string) =>
  manager.handleRequest(
    new Request(`${BASE}/api/v1/auth${path}`, {
      method: 'GET',
      headers: cookie ? { cookie } : {},
    }),
  );

/**
 * Sign a user up and return their session cookie + user id. No mailer is wired,
 * so the account starts UNVERIFIED — asserted; a case that needs a verified
 * session marks it with {@link verify}.
 */
const signUp = async (manager: AuthManager, engine: MemoryEngine, email: string) => {
  const invitationId = await inviteForAudienceGate(engine, email);
  const res = await post(manager, '/sign-up/email', { email, password: PASSWORD, name: email, invitationId });
  expect(res.status, await res.clone().text()).toBe(200);
  const user = (engine.tables.get('sys_user') ?? []).find((u) => u.email === email);
  expect(user, `sign-up did not create ${email}`).toBeDefined();
  expect(Boolean(user!.email_verified), `${email} should start unverified (no mailer)`).toBe(false);
  return { cookie: cookieFrom(res), userId: String(user!.id) };
};

const membersOf = (engine: MemoryEngine, organizationId: string, userId: string) =>
  (engine.tables.get('sys_member') ?? []).filter(
    (m) => m.organization_id === organizationId && m.user_id === userId,
  );

const setRole = (engine: MemoryEngine, organizationId: string, userId: string, role: string) => {
  const [row] = membersOf(engine, organizationId, userId);
  expect(row, 'no membership to promote — the reconciler did not bind').toBeDefined();
  row!.role = role;
};

const seedOrganizations = (engine: MemoryEngine) => {
  engine.tables.set('sys_organization', [
    { id: DEFAULT_ORG, name: 'Default', slug: 'default' },
    { id: PARTNER_ORG, name: 'Partner', slug: 'partner' },
  ]);
};

/** Invite `email` into `organizationId` as the owner; returns the vendor's row. */
const invite = async (
  manager: AuthManager,
  ownerCookie: string,
  email: string,
  organizationId: string,
) => {
  const res = await post(
    manager,
    '/organization/invite-member',
    { email, role: 'member', organizationId },
    ownerCookie,
  );
  expect(res.status, await res.clone().text()).toBe(200);
  const body: any = await res.json();
  expect(body.id, 'invite-member answered without an id').toBeTruthy();
  return body as { id: string; email: string; organizationId: string; status: string };
};

/**
 * Bring up a deployment with an owner of BOTH organizations who can issue
 * invitations into either.
 */
const bootWithOwner = async () => {
  const engine = createMemoryEngine();
  seedOrganizations(engine);
  const manager = makeManager(engine);
  const owner = await signUp(manager, engine, 'owner@example.com');
  setRole(engine, DEFAULT_ORG, owner.userId, 'owner');
  await engine.insert('sys_member', {
    id: 'mem_owner_partner',
    organization_id: PARTNER_ORG,
    user_id: owner.userId,
    role: 'owner',
    created_at: new Date(),
  });
  return { engine, manager, owner };
};

/**
 * The fixture every test reads: two invitations addressed to B (one per
 * organization) and one addressed to C — the row that must NEVER appear in
 * B's inbox. Invitations are issued BEFORE the invitees exist, because
 * `invite-member` refuses an address that is already a member of the target
 * org, and B's sign-up auto-binds B to the default org.
 */
const bootInbox = async () => {
  const { engine, manager, owner } = await bootWithOwner();
  const bDefault = await invite(manager, owner.cookie, 'b@example.com', DEFAULT_ORG);
  const bPartner = await invite(manager, owner.cookie, 'b@example.com', PARTNER_ORG);
  const cPartner = await invite(manager, owner.cookie, 'c@example.com', PARTNER_ORG);
  const b = await signUp(manager, engine, 'b@example.com');
  return { engine, manager, owner, b, bDefault, bPartner, cPartner };
};

/** Mark a fixture user's address verified, as completing the verification mail does. */
const verify = (engine: MemoryEngine, userId: string) => {
  const user = (engine.tables.get('sys_user') ?? []).find((u) => u.id === userId);
  expect(user, `no user ${userId}`).toBeDefined();
  user!.email_verified = true;
};


const read = (manager: AuthManager, id: string, cookie?: string) =>
  get(manager, `${GET_INVITATION_PATH}?id=${encodeURIComponent(id)}`, cookie);

const answer = async (res: Response) => {
  const text = await res.clone().text();
  return { status: res.status, text, body: JSON.parse(text || 'null') as any };
};

/** B (verified) accepted the partner invitation; C (verified) is signed in too. */
const bootAccepted = async () => {
  const fixture = await bootInbox();
  const { engine, manager, b, bPartner } = fixture;
  verify(engine, b.userId);
  const accepted = await post(manager, '/organization/accept-invitation', { invitationId: bPartner.id }, b.cookie);
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  expect(membersOf(engine, PARTNER_ORG, b.userId)).toHaveLength(1);
  const c = await signUp(manager, engine, 'c@example.com');
  verify(engine, c.userId);
  return { ...fixture, c };
};

const expectVendorNotFound = (a: { status: number; body: any; text: string }) => {
  expect(a.status, a.text).toBe(400);
  expect(a.body?.code).toBe('INVITATION_NOT_FOUND');
  expect(a.text).not.toContain('organizationName');
  expect(a.text).not.toContain(INVITATION_ALREADY_ACCEPTED.code);
};

describe('#33681 — an already-accepted invitation tells its own recipient, and only them', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('the signed-in recipient who is now a member reads 409 INVITATION_ALREADY_ACCEPTED naming the organization', async () => {
    const { manager, b, bPartner } = await bootAccepted();
    const a = await answer(await read(manager, bPartner.id, b.cookie));
    expect(a.status, a.text).toBe(409);
    expect(a.body.code).toBe(INVITATION_ALREADY_ACCEPTED.code);
    expect(a.body.organizationId).toBe(PARTNER_ORG);
    expect(a.body.organizationName).toBe('Partner');
    expect(a.body.organizationSlug).toBe('partner');
  });

  it('CONTROL: another signed-in user opening the same accepted invitation still reads the vendor not-found', async () => {
    const { manager, c, bPartner } = await bootAccepted();
    expectVendorNotFound(await answer(await read(manager, bPartner.id, c.cookie)));
  });

  it('CONTROL: an unknown id reads the vendor not-found, for the recipient too', async () => {
    const { manager, b } = await bootAccepted();
    expectVendorNotFound(await answer(await read(manager, 'inv_does_not_exist', b.cookie)));
  });

  it('CONTROL: a recipient who has since left the organization reads the vendor not-found', async () => {
    const { engine, manager, b, bPartner } = await bootAccepted();
    engine.tables.set(
      'sys_member',
      (engine.tables.get('sys_member') ?? []).filter((m) => !(m.organization_id === PARTNER_ORG && m.user_id === b.userId)),
    );
    expectVendorNotFound(await answer(await read(manager, bPartner.id, b.cookie)));
  });

  it('CONTROL: a rejected invitation reads the vendor not-found for its recipient', async () => {
    const { engine, manager, b, bDefault } = await bootAccepted();
    // B is already bound to the default org by sign-up, so mark the row the
    // way reject-invitation does rather than through the route.
    const row = (engine.tables.get('sys_invitation') ?? []).find((i) => i.id === bDefault.id);
    row!.status = 'rejected';
    expectVendorNotFound(await answer(await read(manager, bDefault.id, b.cookie)));
  });

  it('CONTROL: a pending invitation reads as before — 200 for its recipient, 403 for anyone else', async () => {
    const { engine, manager, owner, b } = await bootAccepted();
    // Issued before D exists: invite-member refuses an address already in the org.
    const pending = await invite(manager, owner.cookie, 'd@example.com', PARTNER_ORG);
    const d = await signUp(manager, engine, 'd@example.com');
    verify(engine, d.userId);
    const mine = await answer(await read(manager, pending.id, d.cookie));
    expect(mine.status, mine.text).toBe(200);
    expect(mine.body.status).toBe('pending');
    expect(mine.body.organizationName).toBe('Partner');
    const theirs = await answer(await read(manager, pending.id, b.cookie));
    expect(theirs.status, theirs.text).toBe(403);
    expect(theirs.body.code).toBe('YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION');
  });

  it('CONTROL: a canceled invitation reads the vendor not-found for its recipient', async () => {
    const { engine, manager, b, bDefault } = await bootAccepted();
    const row = (engine.tables.get('sys_invitation') ?? []).find((i) => i.id === bDefault.id);
    row!.status = 'canceled';
    expectVendorNotFound(await answer(await read(manager, bDefault.id, b.cookie)));
  });

  it('CONTROL: an expired pending invitation reads the vendor not-found for its recipient', async () => {
    const { engine, manager, owner } = await bootAccepted();
    const pending = await invite(manager, owner.cookie, 'd@example.com', PARTNER_ORG);
    const d = await signUp(manager, engine, 'd@example.com');
    verify(engine, d.userId);
    const row = (engine.tables.get('sys_invitation') ?? []).find((i) => i.id === pending.id);
    row!.expires_at = new Date(Date.now() - 60_000);
    expectVendorNotFound(await answer(await read(manager, pending.id, d.cookie)));
  });

  it('an unverified recipient who is a member reads the 409 too — the route\'s declared posture (it stays open before verification)', async () => {
    const { engine, manager, b, bPartner } = await bootAccepted();
    const user = (engine.tables.get('sys_user') ?? []).find((u) => u.id === b.userId);
    user!.email_verified = false;
    const a = await answer(await read(manager, bPartner.id, b.cookie));
    expect(a.status, a.text).toBe(409);
    expect(a.body.code).toBe(INVITATION_ALREADY_ACCEPTED.code);
  });

  it('CONTROL: signed out, the route still answers the vendor 401', async () => {
    const { manager, bPartner } = await bootAccepted();
    const a = await answer(await read(manager, bPartner.id));
    expect(a.status, a.text).toBe(401);
    expect(a.text).not.toContain(INVITATION_ALREADY_ACCEPTED.code);
  });
});

describe('#33681 — the rebuilt endpoint is the vendor\'s, in place', () => {
  /**
   * A bare better-auth instance (memory adapter, `session.updateAge: 0`, so
   * every signed-in read is due its sliding refresh) where B reads the pending
   * invitation addressed to them: the vendor's own 200, on which the rebuilt
   * handler's refusal branch never runs. The vendor endpoint sets the refresh
   * `Set-Cookie`; the rebuilt one must too: an inner endpoint call keeps its
   * own header bag, so the session is read on the outer context first.
   */
  const refreshCookieOnRead = async (rebuilt: boolean) => {
    const { betterAuth } = await import('better-auth');
    const { memoryAdapter } = await import('better-auth/adapters/memory');
    const { organization } = await import('better-auth/plugins/organization');
    const db: Record<string, any[]> = { user: [], session: [], account: [], verification: [], organization: [], member: [], invitation: [] };
    const options = {};
    const plugin: any = organization(options);
    if (rebuilt) expect(await answerAlreadyAcceptedInvitation(plugin, options)).toBe(true);
    const auth = betterAuth({
      secret: SECRET,
      baseURL: BASE,
      database: memoryAdapter(db),
      emailAndPassword: { enabled: true },
      session: { updateAge: 0 },
      plugins: [plugin],
    });
    const call = async (path: string, init: { body?: unknown; cookie?: string } = {}) =>
      auth.handler(
        new Request(`${BASE}/api/auth${path}`, {
          method: init.body === undefined ? 'GET' : 'POST',
          headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) },
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        }),
      );
    const ok = async (res: Response) => {
      expect(res.status, await res.clone().text()).toBe(200);
      return res;
    };
    const owner = cookieFrom(await ok(await call('/sign-up/email', { body: { email: 'owner@example.com', password: PASSWORD, name: 'owner' } })));
    const org: any = await (await ok(await call('/organization/create', { body: { name: 'Acme', slug: 'acme' }, cookie: owner }))).json();
    const invitation: any = await (
      await ok(await call('/organization/invite-member', { body: { email: 'b@example.com', role: 'member', organizationId: org.id }, cookie: owner }))
    ).json();
    const b = cookieFrom(await ok(await call('/sign-up/email', { body: { email: 'b@example.com', password: PASSWORD, name: 'b' } })));
    const res = await ok(await call(`${GET_INVITATION_PATH}?id=${invitation.id}`, { cookie: b }));
    expect(((await res.json()) as any).status).toBe('pending');
    return (res.headers.getSetCookie?.() ?? []).filter((c) => c.startsWith('better-auth.session_token='));
  };

  it('positive control: the vendor endpoint renews the session cookie on a read due its sliding refresh', async () => {
    expect(await refreshCookieOnRead(false)).toHaveLength(1);
  });

  it('the rebuilt endpoint keeps the vendor\'s session-refresh Set-Cookie', async () => {
    expect(await refreshCookieOnRead(true)).toHaveLength(1);
  });

  it('replaces the endpoint IN PLACE, under the vendor\'s key, from the vendor\'s own options object', async () => {
    const { organization } = await import('better-auth/plugins/organization');
    const options = {};
    const plugin: any = organization(options);
    const vendor = plugin.endpoints.getInvitation;
    expect(vendor?.path).toBe(GET_INVITATION_PATH);
    const keysBefore = Object.keys(plugin.endpoints).sort();

    await expect(answerAlreadyAcceptedInvitation(plugin, options)).resolves.toBe(true);

    const rebuilt = plugin.endpoints.getInvitation;
    expect(rebuilt).not.toBe(vendor);
    expect(rebuilt.path).toBe(GET_INVITATION_PATH);
    expect(rebuilt.options.method).toBe(vendor.options.method);
    expect(rebuilt.options.query).toBe(vendor.options.query);
    expect(rebuilt.options.metadata).toBe(vendor.options.metadata);
    for (const middleware of vendor.options.use ?? []) {
      expect(rebuilt.options.use).toContain(middleware);
    }
    expect(Object.keys(plugin.endpoints).sort()).toEqual(keysBefore);
  });

  it('a plugin without the endpoint is left untouched and reported (the vendor-drift door)', async () => {
    const plugin = { id: 'organization', endpoints: { listInvitations: { path: '/organization/list-invitations', options: {} } } };
    await expect(answerAlreadyAcceptedInvitation(plugin, {})).resolves.toBe(false);
    expect(Object.keys(plugin.endpoints)).toEqual(['listInvitations']);
  });
});

/**
 * Locate this package by walking up from the CWD — the idiom
 * `member-role-canonical.test.ts` uses here and states the reason for:
 * plugin-auth is CJS-typed (no `"type": "module"`), so under
 * `module: NodeNext` `import.meta` is a TS1470 in this package.
 */
function findUp(predicate: (dir: string) => boolean, what: string): string {
  let dir = process.cwd();
  for (;;) {
    if (predicate(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`could not locate ${what}`);
    dir = parent;
  }
}

const PKG = findUp((dir) => {
  const manifest = join(dir, 'package.json');
  if (!existsSync(manifest)) return false;
  const { name } = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string };
  return name === '@objectstack/plugin-auth';
}, 'the @objectstack/plugin-auth package root');

// Resolved from THIS package, so the file read is the better-auth this package
// is pinned to — not whatever a hoist happens to put at the repo root.
const require_ = createRequire(join(PKG, 'probe.js'));
const VENDOR_DIST = dirname(require_.resolve('better-auth'));
const CRUD_INVITES = join(VENDOR_DIST, 'plugins', 'organization', 'routes', 'crud-invites.mjs');

describe('#33681 — vendor pin: get-invitation refuses a non-pending invitation as not-found, before its recipient check', () => {
  const source = readFileSync(CRUD_INVITES, 'utf8');
  const start = source.indexOf('const getInvitation = ');
  const end = source.indexOf('const listInvitationQuerySchema');
  const handler = start >= 0 && end > start ? source.slice(start, end) : '';

  it('positive control: the file read is the invite-route module and declares the route', () => {
    expect(start, 'getInvitation declaration not found — vendor file moved?').toBeGreaterThanOrEqual(0);
    expect(handler).toContain('"/organization/get-invitation"');
  });

  it('the not-found refusal covers every non-pending status and comes before the recipient refusal', () => {
    const notFound = handler.indexOf('invitation.status !== "pending"');
    const recipient = handler.indexOf('YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION');
    expect(notFound, 'the non-pending refusal moved — the 409 branch may be dead or redundant').toBeGreaterThanOrEqual(0);
    expect(handler.slice(notFound, recipient)).toContain('ORGANIZATION_ERROR_CODES.INVITATION_NOT_FOUND');
    expect(recipient).toBeGreaterThan(notFound);
  });
});
