// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#15784] "Remove member" actually signs the person out — the COURTESY half of
 * #15409's ruling, proven at better-auth's OWN endpoint.
 *
 * ⛔ **This file does not test the enforcement.** #15409's per-request check in
 * `resolve-authz-context.ts` is the wall and is pinned elsewhere
 * (`packages/core/src/security/resolve-authz-context.test.ts`,
 * `packages/rest/src/single-kernel-isolated-session-org-claim-matrix.test.ts`).
 * What is proven here is the product behaviour an admin was promised: the
 * session stops naming the organization the person was just removed from.
 *
 * Ruled shape (maintainer, decision batch #49 item 4, option B — act on the
 * ORGANIZATION'S CLAIM, never on the user):
 *
 *   - user holds ANOTHER membership  → the claim is re-pointed; ⛔ NOT signed out
 *   - user holds NO membership       → the session is revoked, and the next
 *                                      request is unauthenticated
 *
 * Why the endpoint and not the seam (#3106): a trigger that works when called
 * directly proves nothing about whether the route crosses it. The census on
 * #15784 measured which writers reach the seam; this file proves the one the
 * card names arrives there and produces the ruled outcome.
 *
 * W4 drives the same event's other half: the person's API keys of that
 * organization are revoked, so adding them back does not bring the keys back.
 * W5 does the same for their calendar links and AI client connections.
 */

import { createHash, randomBytes } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { bootShowcase } from './showcase-boot.js';
import { MEMBERSHIP_ENDED_REVOKE_REASON } from '@objectstack/plugin-auth';

const SYSTEM_CTX = { isSystem: true };

async function findRows(ql: any, object: string, where: any, limit = 50): Promise<any[]> {
  const rows = await ql.find(object, { where, limit }, { context: SYSTEM_CTX });
  return Array.isArray(rows) ? rows : (rows?.records ?? []);
}

/** The sign-up reconciler's membership row lands asynchronously. */
async function waitForMembership(ql: any, userId: string): Promise<any> {
  for (let i = 0; i < 60; i++) {
    const rows = await findRows(ql, 'sys_member', { user_id: userId }, 5);
    if (rows.length > 0) return rows[0];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no sys_member row appeared for ${userId}`);
}

describe('#15784: a membership that ends takes the session\'s claim on that organization with it', () => {
  let stack: VerifyStack;
  let ql: any;
  let adminToken: string;
  let orgId: string;
  let partnerOrgId: string;
  let priorOidc: string | undefined;

  beforeAll(async () => {
    // W5 connects an AI client: the OAuth server is opt-in, read at the boot.
    priorOidc = process.env.OS_OIDC_PROVIDER_ENABLED;
    process.env.OS_OIDC_PROVIDER_ENABLED = 'true';
    stack = await bootShowcase({ extraPlugins: [new MCPServerPlugin()] });
    adminToken = await stack.signIn();
    ql = await stack.kernel.getServiceAsync<any>('objectql');

    // [ADR-0131 D3] The Default Organization is a boot invariant under
    // `single`: the boot created it before the seeds loaded. Read it — minting
    // a second `slug: 'default'` row is refused as a duplicate.
    const [org] = await findRows(ql, 'sys_organization', { slug: 'default' }, 1);
    expect(org?.id, 'the boot created the Default Organization').toBeTruthy();
    orgId = String(org.id);
    const partner = await ql.insert('sys_organization', { name: 'Partner Organization', slug: 'partner' }, { context: SYSTEM_CTX });
    partnerOrgId = String(partner.id);

    // The owner bind made the dev admin the Default Organization's owner; this
    // re-asserts it and adds the partner org's owner membership, so remove-member
    // is authorized in either.
    const [adminUser] = await findRows(ql, 'sys_user', { email: 'admin@objectos.ai' }, 1);
    const adminUserId = String(adminUser.id);
    const adminMembers = await findRows(ql, 'sys_member', { user_id: adminUserId }, 5);
    if (adminMembers.length > 0) {
      await ql.update('sys_member', { id: adminMembers[0].id, organization_id: orgId, role: 'owner' }, { context: SYSTEM_CTX });
    } else {
      await ql.insert('sys_member', { user_id: adminUserId, organization_id: orgId, role: 'owner' }, { context: SYSTEM_CTX });
    }
    await ql.insert('sys_member', { user_id: adminUserId, organization_id: partnerOrgId, role: 'owner' }, { context: SYSTEM_CTX });
  }, 240_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (priorOidc === undefined) delete process.env.OS_OIDC_PROVIDER_ENABLED;
    else process.env.OS_OIDC_PROVIDER_ENABLED = priorOidc;
  });

  /**
   * A signed-up fixture: their user row, their reconciled membership (moved to
   * `org`), and their live session with `active_organization_id` naming it.
   *
   * The active-organization stamp is applied here rather than assumed: what
   * this file is about is a session that CLAIMS an organization, and the claim
   * has to be on the row for the trigger to have anything to act on.
   */
  async function fixture(tag: string, org: string): Promise<{
    userId: string; memberId: string; token: string; sessionId: string;
  }> {
    const email = `m15784.${tag}@example.com`;
    const token = await stack.signUp(email, 'Member!Pass123', `Member ${tag}`);
    const [u] = await findRows(ql, 'sys_user', { email }, 1);
    const userId = String(u.id);
    const member = await waitForMembership(ql, userId);
    await ql.update('sys_member', { id: member.id, organization_id: org }, { context: SYSTEM_CTX });
    const sessions = await findRows(ql, 'sys_session', { user_id: userId }, 5);
    expect(sessions.length, `${tag} should have a live session`).toBeGreaterThan(0);
    const sessionId = String(sessions[0].id);
    await ql.update('sys_session', { id: sessionId, active_organization_id: org }, { context: SYSTEM_CTX });
    return { userId, memberId: String(member.id), token, sessionId };
  }

  async function session(sessionId: string): Promise<any> {
    const [row] = await findRows(ql, 'sys_session', { id: sessionId }, 1);
    return row;
  }

  async function removeMember(memberId: string, organizationId: string): Promise<Response> {
    return stack.apiAs(adminToken, 'POST', '/auth/organization/remove-member', {
      memberIdOrEmail: memberId,
      organizationId,
    });
  }

  // ── W1: the acceptance case — no membership left ⇒ revoked ───────────────

  it('a removed member with NO remaining membership has their session revoked, and the next request is unauthenticated', async () => {
    const sole = await fixture('sole', orgId);
    // Two controls stood up alongside, so "unaffected" is measured on the same
    // run rather than asserted about a different one.
    const elsewhere = await fixture('elsewhere', partnerOrgId);   // control 1: a different org
    const intact = await fixture('intact', orgId);                // control 2: still a member

    const res = await removeMember(sole.memberId, orgId);
    expect(res.status, await res.clone().text()).toBe(200);

    // The membership really ended.
    expect(await findRows(ql, 'sys_member', { id: sole.memberId }, 1)).toHaveLength(0);

    // The session is revoked THROUGH THE EXISTING MECHANISM, with the new
    // event-driven reason — not deleted, so the audit trail survives.
    const revoked = await session(sole.sessionId);
    expect(revoked, 'the session row is a tombstone, not a deletion').toBeTruthy();
    expect(revoked.revoked_at).toBeTruthy();
    expect(revoked.revoke_reason).toBe(MEMBERSHIP_ENDED_REVOKE_REASON);
    expect(new Date(revoked.expires_at).getTime()).toBeLessThan(Date.now());

    // The whole point: better-auth returns nothing on the next request, which
    // is what the Console's existing 401 -> login redirect keys off. No client
    // change is involved in this assertion.
    const after = await stack.apiAs(sole.token, 'GET', '/auth/get-session');
    const body = await after.clone().text();
    expect(
      after.status === 401 || body === 'null' || body === '' || body === '{}',
      `expected an unauthenticated answer, got ${after.status} ${body.slice(0, 200)}`,
    ).toBe(true);

    // ── CONTROL 1 — a member of a DIFFERENT organization is unaffected ──────
    const other = await session(elsewhere.sessionId);
    expect(other.revoked_at ?? null).toBeNull();
    expect(String(other.active_organization_id)).toBe(partnerOrgId);

    // ── CONTROL 2 — an intact member's session is untouched ────────────────
    const kept = await session(intact.sessionId);
    expect(kept.revoked_at ?? null).toBeNull();
    expect(String(kept.active_organization_id)).toBe(orgId);
  }, 180_000);

  // ── W2: the ruled half the option text was silent about ──────────────────

  it('a removed member who still holds ANOTHER membership is RE-POINTED, never signed out', async () => {
    const dual = await fixture('dual', orgId);
    // A second, legitimate membership — the one option A would have signed
    // them out of.
    await ql.insert('sys_member', { user_id: dual.userId, organization_id: partnerOrgId, role: 'member' }, { context: SYSTEM_CTX });

    const res = await removeMember(dual.memberId, orgId);
    expect(res.status, await res.clone().text()).toBe(200);

    const row = await session(dual.sessionId);
    // ⛔ NOT revoked: this person legitimately belongs to the partner org.
    expect(row.revoked_at ?? null).toBeNull();
    expect(row.revoke_reason ?? null).toBeNull();
    // The claim moved to a membership they still hold.
    expect(String(row.active_organization_id)).toBe(partnerOrgId);

    // And the session still authenticates — the courtesy did not become a
    // punishment.
    const after = await stack.apiAs(dual.token, 'GET', '/auth/get-session');
    expect(after.status).toBe(200);
    expect((await after.clone().text()).length).toBeGreaterThan(2);
  }, 180_000);

  // ── W3: the OTHER measured removal shape — an organization re-point ──────

  it('a membership re-pointed at another organization ends the claim on the one it left', async () => {
    const moved = await fixture('moved', orgId);
    await ql.update('sys_member', { id: moved.memberId, organization_id: partnerOrgId }, { context: SYSTEM_CTX });

    const row = await session(moved.sessionId);
    // The row survives (they still hold a membership — the moved one), and the
    // claim follows it.
    expect(row.revoked_at ?? null).toBeNull();
    expect(String(row.active_organization_id)).toBe(partnerOrgId);
  }, 180_000);

  // ── W4: the person's API keys of that organization are revoked ───────────

  it.each(['remove-member', 'leave'])('%s revokes the key; added back, the old key stays refused and a new one works', async (door) => {
    const keyed = await fixture(`keyed-${door}`, orgId);
    const mint = async (token: string): Promise<{ id: string; key: string }> => {
      const res = await stack.apiAs(token, 'POST', '/keys', { name: `m43876 ${door}` });
      expect(res.status, await res.clone().text()).toBe(201);
      return ((await res.json()) as { data: { id: string; key: string } }).data;
    };
    const answer = async (key: string): Promise<{ status: number; code?: string }> => {
      const res = await stack.api('/data/showcase_task?$top=1', { headers: { 'x-api-key': key } });
      const body = (await res.json()) as { error?: { code?: string }; code?: string };
      return { status: res.status, code: body.error?.code ?? body.code };
    };
    const REVOKED = { status: 403, code: 'API_KEY_REVOKED' };
    // A position the person holds directly: kept, and applied again on return.
    const position = await ql.insert(
      'sys_user_position', { user_id: keyed.userId, position: 'showcase_contributor', organization_id: orgId }, { context: SYSTEM_CTX },
    );

    const old = await mint(keyed.token);
    expect((await answer(old.key)).status, 'the key works while its owner is a member').toBe(200);

    const res = door === 'leave'
      ? await stack.apiAs(keyed.token, 'POST', '/auth/organization/leave', { organizationId: orgId })
      : await removeMember(keyed.memberId, orgId);
    expect(res.status, await res.clone().text()).toBe(200);
    const [row] = await findRows(ql, 'sys_api_key', { id: old.id }, 1);
    expect(row).toMatchObject({ revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON });
    expect(await answer(old.key)).toEqual(REVOKED);

    const added = await stack.apiAs(adminToken, 'POST', '/auth/organization/add-member', {
      userId: keyed.userId, organizationId: orgId, role: 'member',
    });
    expect(added.status, await added.clone().text()).toBe(200);
    expect(await answer(old.key), 'a return re-arms no key').toEqual(REVOKED);
    expect(await findRows(ql, 'sys_user_position', { id: position.id }, 1), 'the position was kept').toHaveLength(1);

    const again = await stack.signIn(`m15784.keyed-${door}@example.com`, 'Member!Pass123');
    expect((await answer((await mint(again)).key)).status, 'a new key works').toBe(200);
  }, 180_000);

  // ── W5: their calendar links and AI client connections end too ───────────

  const REDIRECT_URI = 'http://127.0.0.1:33420/callback';
  const SCOPE = 'openid profile email offline_access data:read';
  interface Connection { clientId: string; accessToken: string; refreshToken: string }

  const tokenEndpoint = async (form: Record<string, string>): Promise<{ status: number; body: any }> => {
    const res = await stack.api('/auth/oauth2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    });
    return { status: res.status, body: await res.json() };
  };
  const mcpResource = async (): Promise<string> => (await stack.kernel.getServiceAsync<any>('auth')).getMcpResourceUrl();

  /** Register an AI client (or take `clientId`), sign in, consent, and exchange the code: what the client does on connect. */
  const connect = async (email: string, clientId?: string): Promise<Connection & { asked: boolean }> => {
    const json = (body: unknown, headers: Record<string, string> = {}) => ({
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    let id = clientId;
    if (!id) {
      const reg = await stack.api('/auth/oauth2/register', json({
        client_name: 'membership pin', redirect_uris: [REDIRECT_URI], grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native', scope: SCOPE,
      }));
      expect(reg.status, await reg.clone().text()).toBe(201);
      id = String(((await reg.json()) as any).client_id);
    }
    const signIn = await stack.api('/auth/sign-in/email', json({ email, password: 'Member!Pass123' }));
    expect(signIn.status, await signIn.clone().text()).toBe(200);
    const cookie = signIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const verifier = randomBytes(32).toString('base64url');
    const query = new URLSearchParams({
      client_id: id, redirect_uri: REDIRECT_URI, response_type: 'code', scope: SCOPE, state: 'st', resource: await mcpResource(),
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    });
    const authorize = await stack.api(`/auth/oauth2/authorize?${query}`, { headers: { cookie }, redirect: 'manual' });
    const location = authorize.headers.get('location') ?? '';
    let code = new URL(location, 'http://localhost:3000').searchParams.get('code');
    const asked = code === null;
    if (asked) {
      const consent = await stack.api('/auth/oauth2/consent', json(
        { accept: true, oauth_query: location.slice(location.indexOf('?')) }, { cookie, origin: 'http://localhost:3000' },
      ));
      const answer: any = await consent.json();
      code = new URL(answer.redirect_uri ?? answer.url).searchParams.get('code');
    }
    const token = await tokenEndpoint({
      grant_type: 'authorization_code', code: code!, redirect_uri: REDIRECT_URI, client_id: id, code_verifier: verifier,
      resource: await mcpResource(),
    });
    expect(token.status, JSON.stringify(token.body)).toBe(200);
    return { clientId: id, accessToken: token.body.access_token, refreshToken: token.body.refresh_token, asked };
  };

  /** One MCP tool call with the client's access token: the HTTP status, and whether a task came back. */
  const askTasks = async (accessToken: string): Promise<{ status: number; served: boolean }> => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'query_records', arguments: { objectName: 'showcase_task', limit: 1 } },
      }),
    });
    return { status: res.status, served: (await res.text()).includes('\\"created_at\\"') };
  };
  const SERVED = { status: 200, served: true };
  const REFUSED = { status: 401, served: false };

  it.each(['remove-member', 'leave'])('%s ends the calendar link and the AI client connection; added back, the old ones stay refused and new ones work', async (door) => {
    const email = `m15784.linked-${door}@example.com`;
    const linked = await fixture(`linked-${door}`, orgId);
    const makeLink = async (token: string): Promise<string> => {
      const res = await stack.apiAs(token, 'POST', '/calendar-feeds', { object: 'showcase_task', view: 'calendar' });
      expect(res.status, await res.clone().text()).toBe(201);
      const url = ((await res.json()) as { data: { url: string } }).data.url;
      return url.slice(url.indexOf('/calendar-feeds/'));
    };
    const feed = async (path: string): Promise<{ status: number; events: boolean }> => {
      const res = await stack.api(path);
      return { status: res.status, events: (await res.text()).includes('BEGIN:VEVENT') };
    };
    const renew = async (c: Connection) => {
      const { status, body } = await tokenEndpoint({
        grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: c.clientId, resource: await mcpResource(),
      });
      return { status, error: body?.error };
    };

    const oldLink = await makeLink(linked.token);
    const old = await connect(email);
    expect(await feed(oldLink)).toEqual({ status: 200, events: true });
    expect(await askTasks(old.accessToken)).toEqual(SERVED);

    const res = door === 'leave'
      ? await stack.apiAs(linked.token, 'POST', '/auth/organization/leave', { organizationId: orgId })
      : await removeMember(linked.memberId, orgId);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await feed(oldLink)).toEqual({ status: 404, events: false });
    // The access token already in the client's hands has most of its hour left: it is refused on its next call.
    expect(await askTasks(old.accessToken)).toEqual(REFUSED);

    const added = await stack.apiAs(adminToken, 'POST', '/auth/organization/add-member', {
      userId: linked.userId, organizationId: orgId, role: 'member',
    });
    expect(added.status, await added.clone().text()).toBe(200);
    expect(await feed(oldLink), 'a return revives no link').toEqual({ status: 404, events: false });
    expect(await askTasks(old.accessToken), 'nor the access token issued before the removal').toEqual(REFUSED);
    expect(await renew(old), 'nor the refresh token').toEqual({ status: 400, error: 'invalid_grant' });

    const again = await stack.signIn(email, 'Member!Pass123');
    expect(await feed(await makeLink(again)), 'a new link works').toEqual({ status: 200, events: true });
    // The MCP door compares a token with its consent in whole seconds, so the new consent must fall in a later one.
    const issuedAt = JSON.parse(Buffer.from(old.accessToken.split('.')[1]!, 'base64url').toString()).iat as number;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, (issuedAt + 1) * 1000 - Date.now())));
    const fresh = await connect(email, old.clientId);
    expect(fresh.asked, 'the client asks for consent again').toBe(true);
    expect(await askTasks(fresh.accessToken), 'a new connection works').toEqual(SERVED);
    expect(await askTasks(old.accessToken), 'the same client connected again does not revive the old token').toEqual(REFUSED);
  }, 180_000);
});
