// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24061] The reads one authenticated request pays before its handler runs —
 * counted, on a real engine.
 *
 * ## The composition
 *
 * A real `ObjectQL` over `@objectstack/driver-sql` + better-sqlite3, this
 * plugin's identity objects, the grant tables `SecurityPlugin` declares and the
 * activation ledger, and a real `AuthManager`. A signed-up user holds a session
 * cookie whose session has an active organization (a `sys_member` row backs
 * it), which is the shape the card measured: every grant read the resolver can
 * issue is issued.
 *
 * ## The instrument
 *
 * The driver is wrapped, below the engine: every call is recorded with the
 * object it reads, and each yields on a macrotask before it runs, so reads a
 * caller issues together are in flight together. A call that starts while
 * nothing else is in flight OPENS a round trip; one that starts while another
 * is in flight JOINS it — the leg definition of
 * `resolve-authz-context.batch-equivalence.testkit.ts` (in `@objectstack/core`),
 * spelled here because a test may not import another package's test files.
 *
 * ## What is pinned
 *
 *  1. **The shared prelude** — `resolveAuthzContext` with the in-process
 *     session read, exactly as the REST door (`rest-server.ts`) and the runtime
 *     dispatcher call it: 8 reads in 2 round trips. Before #24061 it was 11 in
 *     7: the jwt plugin's `/get-session` header hook signed a JWT the caller
 *     discarded (two `sys_jwks` reads), and the session row's `token` was read
 *     back although the session had just been found BY that token.
 *  2. **The `/auth/me/*` faces' resolver** (`makeExecutionContextResolver`,
 *     `@objectstack/plugin-hono-server`) — the same 8 in 3. Before, 17 in 9: it
 *     resolved the grants a second time, outside any request scope.
 *  3. **The HTTP `/get-session`** still carries `set-auth-jwt`, signed by the
 *     stored key; the keyring is read once and then held.
 *  4. **An in-process read signs nothing**, even one that asks for the
 *     response headers — the half of 1 a held keyring hides from the count.
 *  5. **A keyring write is seen on the very next signing** — the key the
 *     header was signed with is retired through the engine, and the next
 *     `/get-session` signs with a new one.
 *  6. **A principal holding a direct grant pays the same prelude** — the
 *     same 8 reads in 2 round trips, whatever display formula
 *     `sys_user_permission_set` declares. The resolver's grant read projects
 *     the columns it decides on, so a formula it does not name is never
 *     computed there: the case declares a title that reads ONE hop through
 *     `user_id`, which a read that computes it pays for with a `sys_user` read
 *     and a round trip. Case 1 cannot see this — its principal holds no grant
 *     row, so no formula is ever computed for it.
 *  7. **The membership's own title reads one hop and the prelude pays nothing
 *     for it** — `sys_member` ships a record title that reads the person
 *     through `user_id`, and its row backs every case above. The resolver's
 *     membership reads project the columns it decides on, so the title is
 *     never computed there: the same 8 reads in 2 round trips.
 *
 * The counts are exact on purpose: a change that issues a read the prelude did
 * not issue turns 1 or 2 red. A change that REMOVES one turns them red too —
 * lower the number in the same change and say which read went.
 *
 * [#39981] The round trips went 4 → 3 with no read added or removed: the
 * activation ledger read (`sys_metadata_activation`) is issued in the grant
 * wave, keyed by type alone, where it used to wait on that wave for the names
 * it was keyed by. The 8 reads are the same 8. The last describe of this file
 * pins that a warm `/get-session` answers byte for byte what it answered
 * before that move, on six principals.
 *
 * [objectstack#40640] With the sign-in lockout on (`lockoutThreshold > 0`, as
 * a hosted deployment runs it), the prelude is the same 8 reads in 3 round
 * trips. Before, it was 9 in 4: the global before-hook read the session row by
 * token to record the lockout holder (`recordLockoutRequest`), serially ahead
 * of `/get-session`'s own read of the same row, on an endpoint that never
 * opens a session.
 *
 * [objectstack#40648] The round trips went 3 → 2 with no read added or
 * removed, on a token this process resolved before (every count above: the rig
 * warms its token): the user row is read beside the session row, keyed by the
 * user that token's session named last time (`session-user-prefetch.ts`). A
 * token's first request still pays 3. The session row decides every answer:
 * a revoked or expired session with a warm hint answers nothing, and a session
 * that names another user than the hint is answered with that user. The
 * `[#39981]` bodies below are byte for byte what they were.
 *
 * [#42430] Every count above runs with `OS_AUTH_SESSION_READ_CACHE_TTL_MS=0`:
 * the golden of what an authenticated request issues with the session read
 * cache off, which must not move. The last describe pins the cache on (its
 * one-hour default): the session row and the caller's user row are answered
 * in process, 6 reads in 1 round trip.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ADMIN_FULL_ACCESS } from '@objectstack/spec';
import { resolveAuthzContext, resetPlatformAdminEmailMemo } from '@objectstack/core';
import { inProcessSessionReadInput } from '@objectstack/types';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { makeExecutionContextResolver } from '@objectstack/plugin-hono-server';
import { AuthManager } from './auth-manager.js';
import { authIdentityObjects } from './manifest.js';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';
import { getAuthTables } from '@better-auth/core/db';
import { resolveProtocolName } from './objectql-adapter.js';
import { readProjectionWithoutFormulas } from './adapter-read-projection.js';
import { bootMintFixture, MINT_BASE, type MintFixture } from './principal-session-mint-test-support';

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const SECRET = 'test-secret-at-least-32-chars-long-24061';
const SYS = { context: { isSystem: true } } as const;

const engines: ObjectQL[] = [];
const savedSessionReadCacheTtl = process.env.OS_AUTH_SESSION_READ_CACHE_TTL_MS;
afterEach(async () => {
  vi.restoreAllMocks();
  if (savedSessionReadCacheTtl === undefined) delete process.env.OS_AUTH_SESSION_READ_CACHE_TTL_MS;
  else process.env.OS_AUTH_SESSION_READ_CACHE_TTL_MS = savedSessionReadCacheTtl;
  while (engines.length) {
    try {
      await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});

interface Recording {
  /** The object each driver call read or wrote, in issue order. */
  objects: string[];
  /** [#42465] `verb:object` for each of those calls, in the same order. */
  calls: string[];
  /** Round trips, by the leg definition above. */
  legs: number;
}

/** Wrap the driver's verbs; recording is off until {@link Probe.measure}. */
function probeDriver(driver: Record<string, any>) {
  let on = false;
  let inFlight = 0;
  let current: Recording = { objects: [], calls: [], legs: 0 };
  for (const verb of ['find', 'findOne', 'count', 'aggregate', 'create', 'update', 'upsert', 'delete',
    'bulkCreate', 'bulkUpdate', 'bulkDelete', 'updateMany', 'deleteMany']) {
    const original = driver[verb]?.bind(driver);
    if (!original) continue;
    driver[verb] = async (object: string, ...rest: unknown[]) => {
      if (!on) return original(object, ...rest);
      if (inFlight === 0) current.legs += 1;
      inFlight += 1;
      current.objects.push(String(object));
      current.calls.push(`${verb}:${String(object)}`);
      try {
        await new Promise((resolve) => setTimeout(resolve, 0));
        return await original(object, ...rest);
      } finally {
        inFlight -= 1;
      }
    };
  }
  return {
    async measure<T>(run: () => Promise<T>): Promise<{ result: T } & Recording> {
      current = { objects: [], calls: [], legs: 0 };
      on = true;
      try {
        const result = await run();
        return { result, ...current };
      } finally {
        on = false;
      }
    },
  };
}

/**
 * A `sys_user_permission_set` title that reads one hop through `user_id` —
 * the person's name, or their email — which a read computing it pays for with
 * a batched `sys_user` read.
 */
const ONE_HOP_GRANT_TITLE =
  "(isBlank(trim(record.user_id.name)) ? record.user_id.email : record.user_id.name) + ' → ' + record.permission_set";

/** `sys_user_permission_set` as declared, with its `display_title` reading {@link ONE_HOP_GRANT_TITLE}. */
function withOneHopGrantTitle(object: any): unknown {
  const title = object.fields.display_title;
  expect(title?.type, 'the declared grant table carries a display_title formula').toBe('formula');
  return {
    ...object,
    fields: { ...object.fields, display_title: { ...title, expression: { dialect: 'cel', source: ONE_HOP_GRANT_TITLE } } },
  };
}

/** The grant tables, as `SecurityPlugin` declares them. */
async function grantTables(): Promise<unknown[]> {
  let manifest: { objects?: unknown[] } = {};
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    hook: vi.fn(),
    registerService: vi.fn(),
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: typeof manifest) => { manifest = m; } };
      throw new Error(`service not registered: ${name}`);
    },
  };
  await new SecurityPlugin({}).init(ctx);
  return (manifest.objects ?? []).filter((o: any) =>
    ['sys_user_position', 'sys_user_permission_set'].includes(o?.name));
}

const cookieFrom = (response: Response): string =>
  (response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0])
    .filter(Boolean)
    .join('; ');

/** The `kid` a compact JWS was signed with. */
const kidOf = (jwt: string | null): string | undefined =>
  jwt ? JSON.parse(Buffer.from(jwt.split('.')[0]!, 'base64url').toString('utf8')).kid : undefined;

/** Count per object, for a readable failure. */
const tally = (objects: string[]): Record<string, number> =>
  objects.reduce<Record<string, number>>((acc, o) => ({ ...acc, [o]: (acc[o] ?? 0) + 1 }), {});

interface RigOptions {
  /** Grant the signed-in user one permission set in the active organization. */
  directGrant?: boolean;
  /** Declare `sys_user_permission_set.display_title` as {@link ONE_HOP_GRANT_TITLE}. */
  oneHopGrantTitle?: boolean;
  /** Run the sign-in lockout (ADR-0069 D2) at this threshold; off when absent. */
  lockoutThreshold?: number;
  /**
   * [#42430] `OS_AUTH_SESSION_READ_CACHE_TTL_MS` for the rig's manager. `'0'`
   * (the default here) is the uncached path, so every count above is the
   * golden of what an authenticated request issues with the cache off.
   */
  sessionReadCacheTtl?: string;
  /** [#42465] The deployment's idle limit (ADR-0069 D4), in minutes; off when absent. */
  sessionIdleTimeoutMinutes?: number;
}

/** A signed-in user whose session has an active organization, on a warmed engine. */
async function signedInRig(options: RigOptions = {}) {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const engine = new ObjectQL();
  engines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  const grants = (await grantTables()).map((o: any) =>
    options.oneHopGrantTitle && o.name === 'sys_user_permission_set' ? withOneHopGrantTitle(o) : o);
  for (const object of [...authIdentityObjects, SysMetadataActivation, ...grants]) {
    engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  }
  await engine.syncSchemas();
  vi.spyOn((engine as any).logger, 'info').mockImplementation(() => undefined);
  const probe = probeDriver(driver as unknown as Record<string, any>);

  process.env.OS_AUTH_SESSION_READ_CACHE_TTL_MS = options.sessionReadCacheTtl ?? '0';
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: BASE,
    dataEngine: engine as never,
    ...(options.lockoutThreshold ? { lockoutThreshold: options.lockoutThreshold, lockoutDurationMinutes: 15 } : {}),
    ...(options.sessionIdleTimeoutMinutes ? { sessionIdleTimeoutMinutes: options.sessionIdleTimeoutMinutes } : {}),
  } as never);
  const signedUp = await manager.handleRequest(new Request(`${AUTH}/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'prelude@example.com', password: 'password-24061-prelude', name: 'Prelude' }),
  }));
  expect(signedUp.status, await signedUp.clone().text()).toBe(200);
  const cookie = cookieFrom(signedUp);
  const first = await manager.handleRequest(new Request(`${AUTH}/get-session`, { headers: { cookie } }));
  const session: any = await first.json();
  const now = new Date().toISOString();
  await engine.insert('sys_organization', { id: 'org_prelude', name: 'Prelude', slug: 'prelude', created_at: now }, SYS);
  await engine.insert('sys_member', { id: 'mem_prelude', organization_id: 'org_prelude', user_id: session.user.id, role: 'owner', created_at: now }, SYS);
  await engine.update('sys_session', { id: session.session.id, active_organization_id: 'org_prelude' }, SYS);
  if (options.directGrant) {
    await engine.insert('sys_user_permission_set', {
      id: 'ups_prelude', user_id: session.user.id, permission_set: 'prelude_editor', organization_id: 'org_prelude', created_at: now,
    }, SYS);
  }

  const api: any = await manager.getApi();
  const headers = new Headers({ cookie });
  const preludeWith = (h: Headers) => resolveAuthzContext({
    ql: engine,
    headers: h,
    getSession: async (sessionHeaders: unknown) => api.getSession(inProcessSessionReadInput(sessionHeaders)),
  } as never);
  const prelude = () => preludeWith(headers);
  // The first resolution to name an engine registers the request memo's write
  // observer and, by that memo's own rule, stores nothing — a cold engine pays
  // once. Every request after it is the request this file measures.
  await prelude();
  return {
    engine, driver, manager, api, probe, cookie, headers, prelude, preludeWith,
    userId: session.user.id as string, sessionId: session.session.id as string,
  };
}

/**
 * The 8 reads of the prelude, in 3 round trips: the session row, the user row,
 * then the grant wave with the activation ledger in it ([#39981]).
 */
/** The grant wave's objects: a request that answers no session reads none of them. */
const GRANT_OBJECTS = new Set(['sys_member', 'sys_user_position', 'sys_user_permission_set', 'sys_metadata_activation']);

const PRELUDE_READS = {
  sys_session: 1,
  sys_user: 2,
  sys_member: 2,
  sys_user_position: 1,
  sys_user_permission_set: 1,
  sys_metadata_activation: 1,
};

describe('[#24061] one authenticated request\'s prelude, counted on a real engine', () => {
  it('the shared prelude (REST, dispatcher): 8 reads in 2 round trips, no keyring read', async () => {
    const { probe, prelude, userId } = await signedInRig();

    const run = await probe.measure(prelude);

    expect((run.result as any).userId).toBe(userId);
    expect((run.result as any).tenantId).toBe('org_prelude');
    expect(tally(run.objects)).toEqual(PRELUDE_READS);
    expect(run.objects).toHaveLength(8);
    expect(run.legs).toBe(2);
  }, 60_000);

  it('the /auth/me/* resolver: the same 8 reads in 2 round trips — the grants resolved once', async () => {
    const { engine, manager, probe, headers, userId } = await signedInRig();
    const resolveCtx = makeExecutionContextResolver({
      getService: <T,>(name: string) => ({ auth: manager, objectql: engine } as Record<string, unknown>)[name] as T,
    });

    const run = await probe.measure(() => resolveCtx({ req: { raw: { headers } } }));

    expect(run.result?.userId).toBe(userId);
    expect(run.result?.tenantId).toBe('org_prelude');
    expect(run.result?.positions).toContain('org_owner');
    expect(tally(run.objects)).toEqual(PRELUDE_READS);
    expect(run.legs).toBe(2);
  }, 60_000);

  describe('[objectstack#40640] with the sign-in lockout on', () => {
    it('the shared prelude: the same 8 reads in 2 round trips — the session row is read once', async () => {
      const { probe, prelude, userId } = await signedInRig({ lockoutThreshold: 5 });

      const run = await probe.measure(prelude);

      expect((run.result as any).userId).toBe(userId);
      expect((run.result as any).tenantId).toBe('org_prelude');
      expect(tally(run.objects)).toEqual(PRELUDE_READS);
      expect(run.legs).toBe(2);
    }, 60_000);

    it('the /auth/me/* resolver: the same 8 reads in 2 round trips', async () => {
      const { engine, manager, probe, headers, userId } = await signedInRig({ lockoutThreshold: 5 });
      const resolveCtx = makeExecutionContextResolver({
        getService: <T,>(name: string) => ({ auth: manager, objectql: engine } as Record<string, unknown>)[name] as T,
      });

      const run = await probe.measure(() => resolveCtx({ req: { raw: { headers } } }));

      expect(run.result?.userId).toBe(userId);
      expect(tally(run.objects)).toEqual(PRELUDE_READS);
      expect(run.legs).toBe(2);
    }, 60_000);

    it('the HTTP /get-session reads the session row once', async () => {
      const { manager, probe, cookie, userId } = await signedInRig({ lockoutThreshold: 5 });

      const run = await probe.measure(() =>
        manager.handleRequest(new Request(`${AUTH}/get-session`, { headers: { cookie } })));

      expect(run.result.status).toBe(200);
      expect(((await run.result.json()) as any)?.user?.id).toBe(userId);
      expect(tally(run.objects).sys_session).toBe(1);
    }, 60_000);
  });

  describe.each([
    ['as declared', false],
    ['with a title that reads one hop through user_id', true],
  ])('a principal holding a direct grant, its title %s', (_title, oneHopGrantTitle) => {
    it('the shared prelude: the same 8 reads in 2 round trips', async () => {
      const { engine, probe, prelude, userId } = await signedInRig({ directGrant: true, oneHopGrantTitle });
      // The grant is real, and its title formula is computed on a read that does
      // not project it — so the hop, where declared, is live on this engine.
      const [held] = (await engine.find('sys_user_permission_set', { where: { user_id: userId }, ...SYS })) as any[];
      expect(held?.permission_set).toBe('prelude_editor');
      expect(held?.display_title).toBe('Prelude → prelude_editor');

      const run = await probe.measure(prelude);

      expect((run.result as any).userId).toBe(userId);
      expect((run.result as any).tenantId).toBe('org_prelude');
      expect(tally(run.objects)).toEqual(PRELUDE_READS);
      expect(run.legs).toBe(2);
    }, 60_000);
  });

  it('[#30454] the shipped sys_member title reads one hop through user_id, and the prelude still pays 8 reads in 2 round trips', async () => {
    const { engine, probe, prelude, userId } = await signedInRig();
    const source = String((authIdentityObjects as any[]).find((o) => o?.name === 'sys_member')?.fields?.display_title?.expression?.source);
    expect(source).toContain('record.user_id.name');
    // The membership is real and a read that does not project computes its
    // title, so the hop is live on this engine.
    const [membership] = (await engine.find('sys_member', { where: { user_id: userId }, ...SYS })) as any[];
    expect(membership?.display_title).toBe('Prelude (owner)');

    const run = await probe.measure(prelude);

    expect((run.result as any).positions).toContain('org_owner');
    expect(tally(run.objects)).toEqual(PRELUDE_READS);
    expect(run.legs).toBe(2);
  }, 60_000);

  it('[#39981] a position the ledger switched off on SQLite (stored 0) is still dropped: the same 8 reads in 2 round trips', async () => {
    const { engine, probe, prelude } = await signedInRig();
    // `org_owner` is the membership's role; the ledger row is read in the grant
    // wave, keyed by type alone, and its `active` is judged as the driver stores it.
    await engine.insert('sys_metadata_activation', { id: 'act_owner', metadata_type: 'position', name: 'org_owner', active: false }, SYS);
    const [row] = (await engine.find('sys_metadata_activation', { where: { name: 'org_owner' }, ...SYS })) as any[];
    expect(row?.active === false || row?.active === 0, 'the row reads switched off').toBe(true);

    const run = await probe.measure(prelude);

    expect((run.result as any).positions).not.toContain('org_owner');
    expect((run.result as any).positions).toContain('everyone');
    expect(tally(run.objects)).toEqual(PRELUDE_READS);
    expect(run.legs).toBe(2);
  }, 60_000);

  it('the HTTP /get-session still carries set-auth-jwt, and reads the keyring once', async () => {
    const { engine, manager, probe, cookie, userId } = await signedInRig();
    const getSession = () => manager.handleRequest(new Request(`${AUTH}/get-session`, { headers: { cookie } }));
    const [stored] = (await engine.find('sys_jwks', { ...SYS })) as Array<{ id: string }>;

    // The rig's first signature MINTED the key — a keyring write — so the
    // keyring held before it was retired. This signature reads it once: the
    // key rows, then the `private_key` readback.
    const first = await probe.measure(getSession);
    expect(tally(first.objects)).toEqual({ ...PRELUDE_READS, sys_jwks: 2 });
    expect(first.legs).toBe(4);
    // …and holds it: the next signature reads no key at all.
    const again = await probe.measure(getSession);
    expect(tally(again.objects)).toEqual(PRELUDE_READS);
    expect(again.legs).toBe(2);

    for (const response of [first.result, again.result]) {
      const jwt = response.headers.get('set-auth-jwt');
      expect(jwt, 'the browser-facing /get-session is signed').toBeTruthy();
      expect(kidOf(jwt)).toBe(stored!.id);
      expect(JSON.parse(Buffer.from(jwt!.split('.')[1]!, 'base64url').toString('utf8')).sub).toBe(userId);
    }
  }, 60_000);

  it('an in-process session read signs nothing, even when it asks for the response headers', async () => {
    // The count above cannot see this half: once the keyring is held, a
    // signature reads no key. The header can.
    const { manager, headers, userId } = await signedInRig();
    const api: any = await manager.getApi();

    const read = await api.getSession({ ...inProcessSessionReadInput(headers), returnHeaders: true });

    expect(read.response?.user?.id).toBe(userId);
    expect(read.headers?.get('set-auth-jwt') ?? null).toBeNull();
  }, 60_000);

  it('a keyring write through the engine is seen on the very next signing', async () => {
    const { engine, manager, cookie } = await signedInRig();
    const getSession = () => manager.handleRequest(new Request(`${AUTH}/get-session`, { headers: { cookie } }));
    const before = kidOf((await getSession()).headers.get('set-auth-jwt'));
    expect(before).toBeTruthy();

    // Retire the signing key: it expired a moment ago.
    await engine.update('sys_jwks', { id: before, expires_at: new Date(Date.now() - 1_000).toISOString() }, SYS);

    const after = kidOf((await getSession()).headers.get('set-auth-jwt'));
    expect(after, 'the next signature uses a key minted after the write').toBeTruthy();
    expect(after).not.toBe(before);
    expect(((await engine.find('sys_jwks', { ...SYS })) as unknown[]).length).toBe(2);
  }, 60_000);
});

// ── [objectstack#40648] The session and its user in one round ───────────────
//
// A token this process resolved before reads its user beside its session row
// (`session-user-prefetch.ts`). Every count above runs on a warmed token. These
// cases pin the cold half, and that the session row read on the request still
// decides every answer whatever the hint says.

describe('[objectstack#40648] the session and its user in one round on a token seen before', () => {
  /**
   * The rig's token, read by a second auth manager over the same engine: a
   * process that has not resolved this token yet, as after a restart or on
   * another replica.
   */
  async function coldReader(rig: Awaited<ReturnType<typeof signedInRig>>) {
    const manager = new AuthManager({ secret: SECRET, baseUrl: BASE, dataEngine: rig.engine as never } as never);
    const api: any = await manager.getApi();
    // The manager's own first resolution pays once-per-process reads; pay them
    // on another token of the same user, so only the rig token is cold below.
    const signedIn = await manager.handleRequest(new Request(`${AUTH}/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: BASE },
      body: JSON.stringify({ email: 'prelude@example.com', password: 'password-24061-prelude' }),
    }));
    expect(signedIn.status, await signedIn.clone().text()).toBe(200);
    const other = new Headers({ cookie: cookieFrom(signedIn) });
    await api.getSession(inProcessSessionReadInput(other));
    await api.getSession(inProcessSessionReadInput(other));
    return () => resolveAuthzContext({
      ql: rig.engine,
      headers: rig.headers,
      getSession: async (h: unknown) => api.getSession(inProcessSessionReadInput(h)),
    } as never);
  }

  it('a token\'s first request pays 3 round trips, its next one 2, with the same 8 reads', async () => {
    const rig = await signedInRig();
    const prelude = await coldReader(rig);

    const cold = await rig.probe.measure(prelude);
    expect((cold.result as any).userId).toBe(rig.userId);
    expect(tally(cold.objects)).toEqual(PRELUDE_READS);
    expect(cold.legs, 'cold: the user row waits on the session row').toBe(3);

    const warm = await rig.probe.measure(prelude);
    expect((warm.result as any).userId).toBe(rig.userId);
    expect(tally(warm.objects)).toEqual(PRELUDE_READS);
    expect(warm.legs, 'warm: the session row and the user row in one round').toBe(2);
  }, 60_000);

  it('a revoked session with a warm hint answers no session, as without one', async () => {
    const rig = await signedInRig();
    await rig.engine.update('sys_session', { id: rig.sessionId, revoked_at: new Date().toISOString() }, SYS);

    const read = await rig.probe.measure(() => rig.api.getSession(inProcessSessionReadInput(rig.headers)));

    expect(read.result).toBeNull();
    // The prefetched user row is the only read the hint costs; no grant is read.
    expect(tally(read.objects)).toEqual({ sys_session: 1, sys_user: 1 });
  }, 60_000);

  it('an expired session with a warm hint answers no session, as without one', async () => {
    const rig = await signedInRig();
    await rig.engine.update('sys_session', { id: rig.sessionId, expires_at: new Date(Date.now() - 60_000).toISOString() }, SYS);

    const read = await rig.probe.measure(() => rig.api.getSession(inProcessSessionReadInput(rig.headers)));

    expect(read.result).toBeNull();
    // The session row and the prefetched user, then better-auth's own clean-up
    // of the expired row. No grant is read.
    expect(read.objects.filter((o) => o === 'sys_user')).toHaveLength(1);
    expect(read.objects.filter((o) => o.startsWith('sys_') && GRANT_OBJECTS.has(o))).toEqual([]);
    expect(read.objects).toContain('sys_session');
  }, 60_000);

  it('a session whose user is gone, with a warm hint, answers no session, as without one', async () => {
    const rig = await signedInRig();
    // Below the engine (the engine refuses to orphan the session row): the user
    // row the hint names is gone, the session row still names it.
    await rig.driver.getKnex()('sys_user').where({ id: rig.userId }).delete();

    const read = await rig.probe.measure(() => rig.api.getSession(inProcessSessionReadInput(rig.headers)));

    expect(read.result).toBeNull();
    // The prefetched user (no row), then the named user again, serially: the
    // serial path. No grant is read.
    expect(read.objects.filter((o) => o === 'sys_user')).toHaveLength(2);
    expect(read.objects.filter((o) => GRANT_OBJECTS.has(o))).toEqual([]);
  }, 60_000);

  it('a session that names another user than the hint is answered with the user it names', async () => {
    const rig = await signedInRig();
    // Self-registration closes after the first user; the other user is a row.
    await rig.engine.insert('sys_user', {
      id: 'usr_other_40648', email: 'other-40648@example.com', name: 'Other', email_verified: true, created_at: new Date().toISOString(),
    }, SYS);
    const otherUser = { id: 'usr_other_40648' };
    // The rig's token was last resolved to the rig's user; its row now names
    // the other one.
    await rig.engine.update('sys_session', { id: rig.sessionId, user_id: otherUser.id }, SYS);

    const read = await rig.probe.measure(() => rig.api.getSession(inProcessSessionReadInput(rig.headers)));

    expect((read.result as any)?.user?.id).toBe(otherUser.id);
    expect((read.result as any)?.user?.email).toBe('other-40648@example.com');
    expect((read.result as any)?.session?.userId).toBe(otherUser.id);
    // The hinted user's prefetched row is discarded and the named user read
    // after the session (the serial path), then the grant wave's own user read.
    expect(read.objects.filter((o) => o === 'sys_user')).toHaveLength(3);
    expect(read.legs).toBe(3);
  }, 60_000);
});

// ── [#39981] The answer a warm /get-session gives, before and after the ledger
// read joined the grant wave ─────────────────────────────────────────────────
//
// The rig above has no security catalog, so no position binds a set there. The
// cases below run on the in-memory engine of `impersonation-bearer-rotation.test.ts`
// through `bootMintFixture` (a real `AuthManager`), whose catalog is derived from
// its own `sys_position` / `sys_permission_set` rows. Each asserts the
// get-session BODY in full (volatile ids, tokens and instants replaced by
// placeholders), recorded from the version before the move (`origin/main`
// 5219f448, the ledger read in a round of its own) on these exact fixtures — so
// the body must not move — and the round the ledger read starts in. A read
// starting while none is in flight opens a round; `sys_jwks` is left out of the
// count, because that double's keyring cache never holds and the keyring is read
// on every get-session there.

const MINT_EMAIL = 'mint.23772@example.com';
const MINT_PASSWORD = 'S3cure!Passw0rd-23772';
const ENVS = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED', 'OS_PLATFORM_OWNER_EMAIL'] as const;

interface Recorded { object: string; round: number }

/** Count rounds on the fixture's engine: a read starting while none is in flight opens one. */
function recordRounds(engine: any): { calls: Recorded[]; arm(): void; disarm(): void } {
  const calls: Recorded[] = [];
  let armed = false;
  let inFlight = 0;
  let rounds = 0;
  for (const verb of ['find', 'findOne', 'count', 'insert', 'update', 'delete']) {
    const original = engine[verb];
    engine[verb] = async (...args: any[]) => {
      if (!armed) return original.apply(engine, args);
      if (args[0] === 'sys_jwks') return original.apply(engine, args);
      if (inFlight === 0) rounds += 1;
      inFlight += 1;
      calls.push({ object: args[0], round: rounds });
      try {
        await new Promise((r) => setTimeout(r, 1));
        return await original.apply(engine, args);
      } finally {
        inFlight -= 1;
      }
    };
  }
  return {
    calls,
    arm() { calls.length = 0; rounds = 0; armed = true; },
    disarm() { armed = false; },
  };
}

interface Booted { fx: MintFixture; tables: Map<string, any[]>; bearer: string; session: Record<string, unknown> }

async function bootSignedIn(): Promise<Booted> {
  const fx = await bootMintFixture(createMemoryEngine as any);
  const res = await fx.manager.handleRequest(new Request(`${fx.origin}${MINT_BASE}/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: fx.origin },
    body: JSON.stringify({ email: MINT_EMAIL, password: MINT_PASSWORD }),
  }));
  if (res.status !== 200) throw new Error(`sign-in answered ${res.status}`);
  const bearer = res.headers.get('set-auth-token');
  if (!bearer) throw new Error('sign-in handed out no bearer token');
  const session = fx.row(decodeURIComponent(bearer).split('.')[0]);
  if (!session) throw new Error('no sys_session row for the bearer token');
  return { fx, tables: fx.engine.tables as Map<string, any[]>, bearer, session };
}

const rows = (b: Booted, table: string): any[] => {
  if (!b.tables.has(table)) b.tables.set(table, []);
  return b.tables.get(table)!;
};

/** The body with the values a run mints (ids, token, instants) replaced by placeholders. */
function normalised(body: unknown, b: Booted): unknown {
  const swap: Record<string, string> = { [b.fx.userId]: 'USER_ID', [String(b.session.id)]: 'SESSION_ID', [String(b.session.token)]: 'SESSION_TOKEN' };
  return JSON.parse(JSON.stringify(body ?? null), (_key, value) => {
    if (typeof value !== 'string') return value;
    if (value in swap) return swap[value];
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value) ? 'INSTANT' : value;
  });
}

/** Org `org_default` (the Default Organization), active on the session, the user a member of it. */
function inDefaultOrganization(b: Booted): void {
  rows(b, 'sys_organization').push({ id: 'org_default', slug: 'default', name: 'Default' });
  rows(b, 'sys_member').push({ id: 'mem_1', user_id: b.fx.userId, organization_id: 'org_default', role: 'member' });
  b.session.active_organization_id = 'org_default';
}

/** A position `sales_rep` bound to a set `sales_access`, held in the active org, and a direct admin grant. */
function withPositionsAndSets(b: Booted): void {
  inDefaultOrganization(b);
  rows(b, 'sys_permission_set').push(
    { id: 'pst_sales', name: 'sales_access' },
    { id: 'pst_admin', name: ADMIN_FULL_ACCESS },
  );
  rows(b, 'sys_position').push({ id: 'pos_sales', name: 'sales_rep' });
  rows(b, 'sys_position_permission_set').push({ id: 'pps_1', position_id: 'pos_sales', permission_set_id: 'pst_sales' });
  rows(b, 'sys_user_position').push({ id: 'up_1', user_id: b.fx.userId, position: 'sales_rep', organization_id: 'org_default' });
  rows(b, 'sys_user_permission_set').push({
    id: 'ups_1', user_id: b.fx.userId, permission_set: ADMIN_FULL_ACCESS, organization_id: 'org_default',
  });
}

/**
 * The answers recorded before this change, one per case. Only `positions`,
 * `isPlatformAdmin` and the active organization differ between the signed-in
 * cases; the rest of the body is spelled once.
 */
const signedIn = (positions: string[], isPlatformAdmin: boolean, activeOrganizationId?: string) => ({
  status: 200,
  body: {
    user: {
      name: 'Mint Human',
      email: MINT_EMAIL,
      emailVerified: false,
      createdAt: 'INSTANT',
      updatedAt: 'INSTANT',
      role: 'user',
      banned: false,
      id: 'USER_ID',
      positions,
      isPlatformAdmin,
    },
    session: {
      expiresAt: 'INSTANT',
      token: 'SESSION_TOKEN',
      createdAt: 'INSTANT',
      updatedAt: 'INSTANT',
      ipAddress: '127.0.0.1',
      userAgent: '',
      userId: 'USER_ID',
      ...(activeOrganizationId ? { activeOrganizationId } : {}),
      id: 'SESSION_ID',
    },
  },
});
const SIGNED_OUT = { status: 401, body: { success: false, error: { code: 'UNAUTHENTICATED', message: 'Sign in first' } } };

const CASES: Array<{ name: string; arrange(b: Booted): void; answer: unknown; rounds: number; readsTheLedger?: boolean }> = [
  {
    name: 'a plain member',
    arrange: () => {},
    answer: signedIn(['everyone'], false),
    // session ∥ user · grants and ledger (was 4: the ledger after the grants;
    // 3 before objectstack#40648 read the warm token's user beside its session)
    rounds: 2,
    readsTheLedger: true,
  },
  {
    name: 'a member holding positions and permission sets',
    arrange: withPositionsAndSets,
    answer: signedIn(['platform_admin', 'org_member', 'sales_rep', 'everyone'], true, 'org_default'),
    // session ∥ user · grants and ledger · the Default Organization (the grant is
    // owned by it). A real engine memoises that read; this double has no registry.
    rounds: 3,
    readsTheLedger: true,
  },
  {
    name: 'a switched-off position',
    arrange: (b) => {
      withPositionsAndSets(b);
      rows(b, 'sys_metadata_activation').push({ id: 'act_1', metadata_type: 'position', name: 'sales_rep', active: false });
    },
    answer: signedIn(['platform_admin', 'org_member', 'everyone'], true, 'org_default'),
    // session ∥ user · grants and ledger · the Default Organization (the grant is
    // owned by it). A real engine memoises that read; this double has no registry.
    rounds: 3,
    readsTheLedger: true,
  },
  {
    name: 'a switched-off permission set',
    arrange: (b) => {
      withPositionsAndSets(b);
      rows(b, 'sys_metadata_activation').push({ id: 'act_1', metadata_type: 'permission', name: ADMIN_FULL_ACCESS, active: false });
    },
    answer: signedIn(['org_member', 'sales_rep', 'everyone'], false, 'org_default'),
    // session ∥ user · grants and ledger · the Default Organization (the grant is
    // owned by it). A real engine memoises that read; this double has no registry.
    rounds: 3,
    readsTheLedger: true,
  },
  {
    name: 'an expired session',
    arrange: (b) => { b.session.expires_at = new Date(Date.now() - 60_000).toISOString(); },
    answer: SIGNED_OUT,
    rounds: 1,
  },
  {
    name: 'a session whose user is gone',
    arrange: (b) => { b.tables.set('sys_user', rows(b, 'sys_user').filter((r) => r.id !== b.fx.userId)); },
    answer: SIGNED_OUT,
    // session ∥ the hinted user (gone) · the named user, read again serially
    // (a prefetch that finds no row is the serial path): no session.
    rounds: 2,
  },
];

describe('[#39981] a warm get-session: the activation ledger read joins the grant reads, the answer does not move', () => {
  let ambient: Record<string, string | undefined> = {};
  beforeEach(() => {
    ambient = Object.fromEntries(ENVS.map((k) => [k, process.env[k]]));
    for (const k of ENVS) delete process.env[k];
    resetPlatformAdminEmailMemo();
  });
  afterEach(() => {
    for (const k of ENVS) {
      if (ambient[k] === undefined) delete process.env[k];
      else process.env[k] = ambient[k];
    }
    resetPlatformAdminEmailMemo();
  });

  for (const c of CASES) {
    it(c.name, async () => {
      const b = await bootSignedIn();
      const headers = { authorization: `Bearer ${b.bearer}` };
      c.arrange(b);
      // Warm: the first get-session after a sign-in also writes (activity, keyring).
      await b.fx.getSession(headers);
      const recorder = recordRounds(b.fx.engine);
      recorder.arm();
      const res = await b.fx.getSession(headers);
      recorder.disarm();
      const answer = { status: res.status, body: normalised(res.body, b) };
      expect(answer).toEqual(c.answer);
      // Byte for byte, key order included.
      expect(JSON.stringify(answer)).toBe(JSON.stringify(c.answer));
      expect(Math.max(0, ...recorder.calls.map((r) => r.round)), 'serial store rounds').toBe(c.rounds);
      if (c.readsTheLedger) {
        const ledger = recorder.calls.filter((r) => r.object === 'sys_metadata_activation');
        const grants = recorder.calls.find((r) => r.object === 'sys_user_permission_set');
        expect(ledger.map((r) => r.round), 'the ledger is read once, in the grant reads\' round').toEqual([grants?.round]);
      }
    });
  }
});

/**
 * [objectstack#42399] `GET /auth/organization/list` after identity: the
 * membership read, then the organizations it names. better-auth asks the
 * adapter for the members with `join: { organization: true }` and fills the
 * join with its own fallback, one `sys_organization` read per member issued
 * together (`@better-auth/core` `db/adapter/factory.mjs`), so the organizations
 * are one round however many there are.
 *
 * Before, the membership read computed `sys_member`'s record title, which reads
 * the person one hop through `user_id`: a `sys_user` read between the two, and
 * a fourth round. The adapter's `findMany` now projects every declared column
 * but the formula fields (`adapter-read-projection.ts`), which better-auth never
 * reads.
 *
 * The organizations cannot join the membership's round: each read is keyed by
 * an `organization_id` the membership read returns, and no engine verb answers
 * the organizations a user is a member of in the membership's own statement (a
 * relation condition is served forward only, `relation-filter-lowering.ts`;
 * `expand` runs after the read, `engine-find.ts`).
 */
describe('[objectstack#42399] the organization list after identity', () => {
  /** Three memberships for the signed-in user, one organization it is not a member of. */
  async function listRig() {
    const rig = await signedInRig();
    const { engine, userId } = rig;
    const at = '2026-12-20T00:00:00.000Z';
    for (const [id, name, slug] of [['org_b', 'Beta', 'beta'], ['org_c', 'Gamma', 'gamma'], ['org_x', 'Outside', 'outside']]) {
      await engine.insert('sys_organization', { id, name, slug, created_at: at }, SYS);
    }
    await engine.insert('sys_member', { id: 'mem_b', organization_id: 'org_b', user_id: userId, role: 'member', created_at: at }, SYS);
    await engine.insert('sys_member', { id: 'mem_c', organization_id: 'org_c', user_id: userId, role: 'admin', created_at: at }, SYS);
    // Another person's membership of `org_x`: not the caller's, never listed.
    await engine.insert('sys_user', { id: 'usr_other', name: 'Other', email: 'other@example.com', email_verified: false, created_at: at, updated_at: at }, SYS);
    await engine.insert('sys_member', { id: 'mem_x', organization_id: 'org_x', user_id: 'usr_other', role: 'owner', created_at: at }, SYS);
    const list = () => rig.manager.handleRequest(new Request(`${AUTH}/organization/list`, { headers: { cookie: rig.cookie } }));
    await list(); // warm, as every count in this file is
    return { ...rig, list };
  }

  it('identity, then the memberships, then the organizations: 3 rounds, no sys_user read for the title', async () => {
    const { probe, list } = await listRig();

    const run = await probe.measure(list);

    expect(run.result.status).toBe(200);
    expect(tally(run.objects)).toEqual({ sys_session: 1, sys_user: 1, sys_member: 1, sys_organization: 3 });
    expect(run.legs).toBe(3);
  }, 60_000);

  it('answers the organizations it answered before: the same ones, fields and order', async () => {
    const { engine, list } = await listRig();
    const prelude = (await engine.findOne('sys_organization', { where: { id: 'org_prelude' }, ...SYS })) as any;

    const response = await list();

    expect(response.status).toBe(200);
    // Byte for byte what the list answered before the projection, with the one
    // created_at the rig stamps at sign-up read back from the row.
    expect(await response.text()).toBe(JSON.stringify([
      { name: 'Beta', slug: 'beta', logo: null, createdAt: '2026-12-20T00:00:00.000Z', id: 'org_b' },
      { name: 'Gamma', slug: 'gamma', logo: null, createdAt: '2026-12-20T00:00:00.000Z', id: 'org_c' },
      { name: 'Prelude', slug: 'prelude', logo: null, createdAt: new Date(prelude.created_at).toISOString(), id: 'org_prelude' },
    ]));
  }, 60_000);

  it('the membership read is the same read as before, less the title: same rows, same scope', async () => {
    const { engine, userId, probe, list, driver } = await listRig();
    const asked: Array<{ object: string; query: any }> = [];
    const find = (driver as any).find.bind(driver);
    (driver as any).find = async (object: string, query: any, ...rest: unknown[]) => {
      asked.push({ object, query });
      return find(object, query, ...rest);
    };

    await probe.measure(list);

    const memberRead = asked.filter((a) => a.object === 'sys_member');
    expect(memberRead).toHaveLength(1);
    // Keyed by the caller alone, as better-auth asked; the title is not named.
    expect(JSON.stringify(memberRead[0]!.query.where)).toContain(userId);
    expect(memberRead[0]!.query.fields).not.toContain('display_title');
    // The unprojected engine read of the same memberships (title computed) is
    // the same rows: the projection takes the title, and the audit timestamp
    // `sys_member` does not declare, which better-auth's `member` has no field for.
    const full = (await engine.find('sys_member', { where: { user_id: userId }, ...SYS })) as any[];
    const projected = (await engine.find('sys_member', { where: { user_id: userId }, fields: memberRead[0]!.query.fields, ...SYS })) as any[];
    expect(full.map((r) => r.display_title).sort()).toEqual(['Prelude (admin)', 'Prelude (member)', 'Prelude (owner)']);
    expect(projected).toEqual(full.map(({ display_title: _t, updated_at: _u, ...rest }) => rest));
  }, 60_000);

  it('every column better-auth reads off an object with a formula field is in that object\'s projection', async () => {
    const { engine, manager } = await listRig();
    const auth: any = await manager.getAuthInstance();
    const tables = getAuthTables(auth.options) as Record<string, { modelName: string; fields: Record<string, { fieldName?: string }> }>;
    const camelToSnake = (f: string) => f.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
    const checked: string[] = [];
    for (const [model, table] of Object.entries(tables)) {
      const object = resolveProtocolName(table.modelName ?? model);
      const projection = readProjectionWithoutFormulas(engine, object);
      if (!projection) continue; // no formula: the read is unprojected, as before
      const bridged = object !== (table.modelName ?? model);
      const read = ['id', ...Object.entries(table.fields).map(([k, f]) => f.fieldName ?? k)].map((c) => (bridged ? camelToSnake(c) : c));
      expect(read.filter((c) => !projection.includes(c)), `${model} → ${object}`).toEqual([]);
      checked.push(object);
    }
    // The objects this composition reads through the adapter that carry a formula.
    expect(checked.sort()).toEqual(expect.arrayContaining(['sys_account', 'sys_invitation', 'sys_member', 'sys_session', 'sys_verification']));
  }, 60_000);
});

describe('[#42430] the session read cache on (its one-hour default)', () => {
  /** {@link PRELUDE_READS} less the session row and the caller's user row, which the cache answers. */
  const CACHED_PRELUDE_READS = { ...PRELUDE_READS, sys_user: PRELUDE_READS.sys_user - 1 } as Record<string, number>;
  delete CACHED_PRELUDE_READS.sys_session;

  it('the shared prelude reads neither the session row nor the caller\'s user row: 6 reads in 1 round trip', async () => {
    const { probe, prelude, userId } = await signedInRig({ sessionReadCacheTtl: '3600000' });

    const run = await probe.measure(prelude);

    expect((run.result as any).userId).toBe(userId);
    expect((run.result as any).tenantId).toBe('org_prelude');
    expect(tally(run.objects)).toEqual(CACHED_PRELUDE_READS);
    expect(run.objects).toHaveLength(6);
    expect(run.legs).toBe(1);
  }, 60_000);

  it('the /auth/me/* resolver: the same 6 reads in 1 round trip', async () => {
    const { engine, manager, probe, headers, userId } = await signedInRig({ sessionReadCacheTtl: '3600000' });
    const resolveCtx = makeExecutionContextResolver({
      getService: <T,>(name: string) => ({ auth: manager, objectql: engine } as Record<string, unknown>)[name] as T,
    });

    const run = await probe.measure(() => resolveCtx({ req: { raw: { headers } } }));

    expect(run.result?.userId).toBe(userId);
    expect(tally(run.objects)).toEqual(CACHED_PRELUDE_READS);
    expect(run.legs).toBe(1);
  }, 60_000);

  it('the answer is the one the uncached path gives', async () => {
    const off = await signedInRig();
    const on = await signedInRig({ sessionReadCacheTtl: '3600000' });
    const strip = (c: any) => ({ userId: !!c.userId, tenantId: c.tenantId, positions: c.positions, permissions: c.permissions });
    expect(strip(await on.prelude())).toEqual(strip(await off.prelude()));
  }, 60_000);
});

describe('[#42465] after a pause, requests that arrive together pay one heartbeat', () => {
  /** The idle the card measured: past every 30 s and 60 s bound the prelude holds. */
  const PAUSE_MS = 5 * 60_000;
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Every driver call that is not a read. */
  const writesOf = (calls: string[]): string[] => calls.filter((c) => !/^(find|findOne|count|aggregate):/.test(c));

  /** Three preludes together — the record open's identity reads — after `pauseMs` of no request. */
  async function burstAfter(rig: Awaited<ReturnType<typeof signedInRig>>, pauseMs: number) {
    vi.setSystemTime(Date.now() + pauseMs);
    return rig.probe.measure(() => Promise.all([rig.prelude(), rig.prelude(), rig.prelude()]));
  }

  it.each([
    ['the session read cache on', '3600000'],
    ['the session read cache off', '0'],
  ])('%s, an idle limit on: the burst after the pause writes the heartbeat once, the warm burst never', async (_label, ttl) => {
    const rig = await signedInRig({ sessionReadCacheTtl: ttl, sessionIdleTimeoutMinutes: 30 });
    vi.useFakeTimers({ toFake: ['Date'] });

    const idle = await burstAfter(rig, PAUSE_MS);
    const warm = await burstAfter(rig, 2_000);

    expect(idle.result.map((c: any) => c.userId)).toEqual([rig.userId, rig.userId, rig.userId]);
    expect(warm.result.map((c: any) => c.userId)).toEqual([rig.userId, rig.userId, rig.userId]);
    // Before #42465 each of the three wrote it: ['update:sys_session' × 3].
    expect(writesOf(idle.calls)).toEqual(['update:sys_session']);
    expect(writesOf(warm.calls)).toEqual([]);
  }, 60_000);

  it('a revocation after the burst fails the very next request, the claimed heartbeat notwithstanding', async () => {
    for (const ttl of ['3600000', '0']) {
      const rig = await signedInRig({ sessionReadCacheTtl: ttl, sessionIdleTimeoutMinutes: 30 });
      vi.useFakeTimers({ toFake: ['Date'] });
      await burstAfter(rig, PAUSE_MS);

      const now = Date.now();
      await rig.engine.update('sys_session', { id: rig.sessionId, revoked_at: new Date(now), expires_at: new Date(now - 1_000) }, SYS);
      const next: any = await rig.prelude();

      expect(next.userId, `TTL ${ttl}`).toBeUndefined();
      vi.useRealTimers();
    }
  }, 120_000);

  it('a forced password change issued after the burst holds the very next request', async () => {
    for (const ttl of ['3600000', '0']) {
      const rig = await signedInRig({ sessionReadCacheTtl: ttl, sessionIdleTimeoutMinutes: 30 });
      vi.useFakeTimers({ toFake: ['Date'] });
      await burstAfter(rig, PAUSE_MS);

      // What the administrator's set-user-password route does (`admin-user-endpoints.ts`).
      await rig.engine.update('sys_user', { id: rig.userId, must_change_password: true }, SYS);
      rig.manager.noteMustChangePasswordIssued();
      const next: any = await rig.api.getSession(inProcessSessionReadInput(rig.headers));

      expect(next?.user?.id, `TTL ${ttl}`).toBe(rig.userId);
      expect(next?.user?.authGate?.code, `TTL ${ttl}`).toBe('PASSWORD_RESET_REQUIRED');
      vi.useRealTimers();
    }
  }, 120_000);
});
