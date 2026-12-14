// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';

import { ObjectKernel, currentCredentialUseClient, isAuthzStoreUnavailableError, isServiceNotRegisteredError } from '@objectstack/core';
import { resolveClientAddress } from '@objectstack/plugin-auth/client-address';

import { resolveExecutionContext } from './resolve-execution-context.js';
import { hashApiKey } from './api-key.js';
import { bindCatalogFromTables } from './security-catalog.testkit.js';
import { FORWARD_CREDENTIAL_HEADER, withForwardCredential, type ForwardCredentialBinding } from '@objectstack/rest';

/**
 * Minimal ObjectQL stub. Only `sys_api_key` is populated; every other object
 * (sys_member, permission-set link tables, …) resolves to an empty set so the
 * tests isolate the API-key verify path.
 */
/**
 * [commit 4c9780c7a] Enforce the caller's `limit`, the way a real driver does.
 *
 * A double that matches `where` and returns every matched row cannot tell a read
 * bounded at 200 from the same read bounded at 1000, or from an unbounded one —
 * so any limit change is green by construction, and the production symptom is a
 * silently truncated result set rather than an error. The reads this file drives
 * carry real bounds (1, 10, 100, 200, 500, 1000).
 *
 * PRESENCE, not truthiness: `limit: 0` means "return no records" and `0` is
 * falsy, so `opts.limit ? …` would answer a request for NOTHING with the WHOLE
 * table — the door `driver-memory` fixed for itself (`query.limit !== undefined`).
 */
function bounded<T>(rows: T[], opts: any): T[] {
  return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
}

function makeQl(apiKeyRows: any[]) {
  // The owners the key rows name exist: an API key authenticates only as an
  // owner who exists.
  const owners = [...new Set(apiKeyRows.map((r) => r.user_id).filter((id) => typeof id === 'string' && id))].map((id) => ({ id }));
  // [ADR-0093 D8.1, as amended] A key stamped with an organization is admitted
  // only while its owner is a current member there, under every posture: the
  // owners here are.
  const members = apiKeyRows
    .filter((r) => typeof r.active_organization_id === 'string' && r.active_organization_id)
    .map((r) => ({ user_id: r.user_id, organization_id: r.active_organization_id, role: 'member' }));
  return {
    async find(object: string, opts: any) {
      const where = opts?.where ?? {};
      const table = object === 'sys_api_key' ? apiKeyRows : object === 'sys_user' ? owners : object === 'sys_member' ? members : undefined;
      if (!table) return [];
      return bounded(table.filter((row) => {
        for (const [k, v] of Object.entries(where)) {
          if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
          if (row[k] !== v) return false;
        }
        return true;
      }), opts);
    },
  };
}

function makeOpts(apiKeyRows: any[], headers: Record<string, string>) {
  return {
    // No auth service wired — exercises the hand-rolled path only and lets the
    // session fallback degrade to anonymous.
    getService: async () => undefined,
    getQl: async () => makeQl(apiKeyRows),
    request: { headers },
  };
}

const FUTURE = '2999-01-01T00:00:00Z';
const PAST = '2000-01-01T00:00:00Z';

describe('resolveExecutionContext — API key verify path', () => {
  it('resolves a valid key to its owner via x-api-key', async () => {
    const raw = 'osk_valid_key';
    const rows = [
      { id: 'k1', key: hashApiKey(raw), revoked: false, user_id: 'u1', expires_at: FUTURE },
    ];
    const ctx = await resolveExecutionContext(makeOpts(rows, { 'x-api-key': raw }));
    expect(ctx.userId).toBe('u1');
    expect(ctx.isSystem).toBe(false);
  });

  it('resolves a valid key via Authorization: ApiKey <token>', async () => {
    const raw = 'osk_valid_key';
    const rows = [{ id: 'k1', key: hashApiKey(raw), revoked: false, user_id: 'u1' }];
    const ctx = await resolveExecutionContext(
      makeOpts(rows, { authorization: `ApiKey ${raw}` }),
    );
    expect(ctx.userId).toBe('u1');
  });

  // [#23367, ruling A] A revoked or expired key is a REAL key its own
  // lifecycle refuses: it is refused with its own code (the branded 403
  // refusal), never resolved as a principal and never read as an unknown key.
  it('rejects a revoked key', async () => {
    const raw = 'osk_revoked';
    const rows = [{ id: 'k1', key: hashApiKey(raw), revoked: true, user_id: 'u1' }];
    await expect(resolveExecutionContext(makeOpts(rows, { 'x-api-key': raw })))
      .rejects.toMatchObject({ code: 'API_KEY_REVOKED', status: 403 });
  });

  it('rejects an expired key', async () => {
    const raw = 'osk_expired';
    const rows = [
      { id: 'k1', key: hashApiKey(raw), revoked: false, user_id: 'u1', expires_at: PAST },
    ];
    await expect(resolveExecutionContext(makeOpts(rows, { 'x-api-key': raw })))
      .rejects.toMatchObject({ code: 'API_KEY_EXPIRED', status: 403 });
  });

  it('rejects an unknown key', async () => {
    const rows = [
      { id: 'k1', key: hashApiKey('osk_real'), revoked: false, user_id: 'u1' },
    ];
    const ctx = await resolveExecutionContext(makeOpts(rows, { 'x-api-key': 'osk_wrong' }));
    expect(ctx.userId).toBeUndefined();
  });

  it('does NOT match a plaintext-stored key (only hashed lookup)', async () => {
    // A row whose `key` was (wrongly) stored as the raw value must never
    // authenticate — the resolver only ever queries by sha256(raw).
    const raw = 'osk_plaintext';
    const rows = [{ id: 'k1', key: raw, revoked: false, user_id: 'u1' }];
    const ctx = await resolveExecutionContext(makeOpts(rows, { 'x-api-key': raw }));
    expect(ctx.userId).toBeUndefined();
  });

  it('parses JSON-string scopes into ctx.permissions', async () => {
    const raw = 'osk_scoped';
    const rows = [
      {
        id: 'k1',
        key: hashApiKey(raw),
        revoked: false,
        user_id: 'u1',
        scopes: '["data:read","data:write"]',
      },
    ];
    const ctx = await resolveExecutionContext(makeOpts(rows, { 'x-api-key': raw }));
    expect(ctx.permissions).toContain('data:read');
    expect(ctx.permissions).toContain('data:write');
  });

  // [#8287] Re-spelled from `organization_id` — and this is the end-to-end pin
  // for the ruling's third clause ("key authentication establishes that
  // organization as the request's active organization"). The clause was always
  // implemented; before #8287 it read a column no mint path ever wrote, which
  // is why the card measured the whole key surface as inert.
  it('carries active_organization_id through to tenantId when present', async () => {
    const raw = 'osk_org';
    const rows = [
      {
        id: 'k1',
        key: hashApiKey(raw),
        revoked: false,
        user_id: 'u1',
        active_organization_id: 'org1',
      },
    ];
    const ctx = await resolveExecutionContext(makeOpts(rows, { 'x-api-key': raw }));
    expect(ctx.userId).toBe('u1');
    expect(ctx.tenantId).toBe('org1');
  });

  it('returns an anonymous context when no auth header is present', async () => {
    const ctx = await resolveExecutionContext(makeOpts([], {}));
    expect(ctx.userId).toBeUndefined();
    expect(ctx.isSystem).toBe(false);
    // ADR-0090 D9: a sessionless HTTP principal is a guest — it holds the
    // built-in guest position implicitly (and exclusively).
    expect(ctx.positions).toEqual(['guest']);
    expect(ctx.permissions).toEqual([]);
  });

  it('resolves a Bearer api-key (osk_ prefix) but not a bare session Bearer', async () => {
    const raw = 'osk_valid';
    const rows = [{ id: 'k1', key: hashApiKey(raw), revoked: false, user_id: 'u1' }];
    // A Bearer carrying the osk_ api-key prefix DOES resolve — remote MCP clients
    // (Claude Desktop / Cursor / Claude Code) send the key as a Bearer.
    const keyed = await resolveExecutionContext(
      makeOpts(rows, { authorization: `Bearer ${raw}` }),
    );
    expect(keyed.userId).toBe('u1');
    // A bare Bearer (a better-auth session token) is NOT an api-key — no key
    // resolution here; it falls through to the session path.
    const session = await resolveExecutionContext(
      makeOpts(rows, { authorization: 'Bearer some-session-token' }),
    );
    expect(session.userId).toBeUndefined();
  });
});

/**
 * Localization resolution (ADR-0053 Phase 2): reference `timezone` + `locale`
 * resolved from the `localization` settings. Canonical path is the `settings`
 * service (platform default → global → tenant); when it's absent the resolver
 * falls back to a direct tenant-scoped `sys_setting` read, then UTC / en-US.
 * Per-user overrides are intentionally out of scope (organization-level only),
 * so `sys_user_preference` is no longer consulted.
 */
describe('resolveExecutionContext — localization (timezone + locale)', () => {
  const RAW = 'osk_tz';
  // The key's organization is the caller's: the direct `sys_setting` fallback
  // reads that organization's rows only (ADR-0131 D8).
  const ORG = 'org_tz';
  const apiKeyRows = [{ id: 'k1', key: hashApiKey(RAW), revoked: false, user_id: 'u1', active_organization_id: ORG, expires_at: FUTURE }];

  /** Fake `settings` service doing the 4-tier `get(namespace, key)` resolution. */
  function makeSettings(values: Record<string, unknown>) {
    return {
      async get(namespace: string, key: string) {
        return { value: values[`${namespace}.${key}`], source: 'tenant' };
      },
    };
  }

  function makeTzOpts({
    settings = [],
    prefs = [],
    settingsService,
  }: { settings?: any[]; prefs?: any[]; settingsService?: any }) {
    const tables: Record<string, any[]> = {
      sys_api_key: apiKeyRows,
      // The key's owner exists: an API key authenticates only as an owner who exists.
      sys_user: [{ id: 'u1' }],
      // ...and is a current member of the key's organization (ADR-0093 D8.1, as amended).
      sys_member: [{ user_id: 'u1', organization_id: ORG, role: 'member' }],
      sys_user_preference: prefs,
      sys_setting: settings,
    };
    const ql = {
      async find(object: string, opts: any) {
        const rows = tables[object] ?? [];
        const where = opts?.where ?? {};
        return bounded(rows.filter((row) => {
          for (const [k, v] of Object.entries(where)) {
            if (v !== null && typeof v === 'object') continue; // skip $in/operators
            if (row[k] !== v) return false;
          }
          return true;
        }), opts);
      },
    };
    return {
      getService: async (name: string) => (name === 'settings' ? settingsService : undefined),
      getQl: async () => ql,
      request: { headers: { 'x-api-key': RAW } },
    };
  }

  it('resolves timezone + locale via the settings service when present', async () => {
    const ctx = await resolveExecutionContext(makeTzOpts({
      settingsService: makeSettings({
        'localization.timezone': 'Europe/Paris',
        'localization.locale': 'zh-CN',
        'localization.currency': 'EUR',
      }),
    }));
    expect(ctx.userId).toBe('u1');
    expect(ctx.timezone).toBe('Europe/Paris');
    expect(ctx.locale).toBe('zh-CN');
    expect(ctx.currency).toBe('EUR');
  });

  it('resolves the tenant default currency (ISO 4217, upper-cased) and ignores junk', async () => {
    const ok = await resolveExecutionContext(makeTzOpts({
      settingsService: makeSettings({ 'localization.currency': 'cny' }),
    }));
    expect(ok.currency).toBe('CNY');
    const junk = await resolveExecutionContext(makeTzOpts({
      settingsService: makeSettings({ 'localization.currency': 'not-a-code' }),
    }));
    expect(junk.currency).toBeUndefined();
  });

  it('falls back to a direct tenant-scoped sys_setting read when no settings service', async () => {
    const ctx = await resolveExecutionContext(makeTzOpts({
      settings: [
        { namespace: 'localization', key: 'timezone', scope: 'tenant', organization_id: ORG, value: 'Asia/Tokyo' },
        { namespace: 'localization', key: 'locale', scope: 'tenant', organization_id: ORG, value: 'ja-JP' },
        { namespace: 'localization', key: 'currency', scope: 'tenant', organization_id: ORG, value: 'JPY' },
      ],
    }));
    expect(ctx.timezone).toBe('Asia/Tokyo');
    expect(ctx.locale).toBe('ja-JP');
    expect(ctx.currency).toBe('JPY');
  });

  it('ignores per-user sys_user_preference rows (organization-level only)', async () => {
    const ctx = await resolveExecutionContext(makeTzOpts({
      prefs: [{ user_id: 'u1', key: 'timezone', value: 'America/New_York' }],
      settings: [{ namespace: 'localization', key: 'timezone', scope: 'tenant', organization_id: ORG, value: 'Europe/Paris' }],
    }));
    expect(ctx.timezone).toBe('Europe/Paris'); // org default, NOT the user pref
  });

  it('defaults to UTC / en-US when nothing is configured', async () => {
    const ctx = await resolveExecutionContext(makeTzOpts({}));
    expect(ctx.timezone).toBe('UTC');
    expect(ctx.locale).toBe('en-US');
  });

  it('ignores an invalid zone and falls back to the built-in', async () => {
    const ctx = await resolveExecutionContext(makeTzOpts({
      settingsService: makeSettings({ 'localization.timezone': 'Not/AZone' }),
    }));
    expect(ctx.timezone).toBe('UTC');
  });

  it('leaves timezone/locale unset for anonymous requests', async () => {
    const ctx = await resolveExecutionContext({
      getService: async () => undefined,
      getQl: async () => ({ async find() { return []; } }),
      request: { headers: {} },
    });
    expect(ctx.userId).toBeUndefined();
    expect(ctx.timezone).toBeUndefined();
    expect(ctx.locale).toBeUndefined();
  });
});


// ---------------------------------------------------------------------------
// ADR-0066 — the platform-scoped permission-set grant must resolve even when the
// caller has an active org. Regression for the gap where `organization_id =
// tenantId` dropped a platform admin's admin_full_access grant (and its
// systemPermissions) the moment they owned an org — which then locked them out
// of a requiredPermissions-gated object. The platform-scoped grant is the one
// the Default Organization owns: it anchors platform standing whatever the
// active org. An organization-less grant is not platform-scoped — it applies
// nowhere and anchors nothing.
// ---------------------------------------------------------------------------
describe('resolveExecutionContext — the platform-scoped (Default Organization) grant (ADR-0066)', () => {
  const RAW = 'osk_admin';
  /** @param adminGrantOrg the organization that owns u1's admin_full_access grant. */
  function makeAuthQl(extraGrants = [], adminGrantOrg: string | null = 'org_default') {
    const tables: Record<string, any[]> = {
      // [#8287] Re-spelled from `organization_id`: these fixtures use the key as a
      // VEHICLE to authenticate u1 into orgA, and `active_organization_id` is the
      // column the verifier reads for exactly that. The assertions below depend on
      // the resulting tenantId being 'orgA' (the org-scoped grant must be filtered
      // out), so this keeps them meaningful rather than merely green.
      sys_api_key: [{ id: 'k1', key: hashApiKey(RAW), revoked: false, user_id: 'u1', active_organization_id: 'orgA', expires_at: FUTURE }],
      sys_member: [{ user_id: 'u1', organization_id: 'orgA', role: 'owner' }],
      // The key's owner exists: an API key authenticates only as an owner who exists.
      sys_user: [{ id: 'u1' }],
      sys_organization: [{ id: 'org_default', slug: 'default' }, { id: 'orgA', slug: 'org-a' }],
      sys_user_permission_set: [
        { id: 'ups_global', user_id: 'u1', permission_set_id: 'ps_admin', permission_set: 'admin_full_access', organization_id: adminGrantOrg },
        ...extraGrants,
      ],
      sys_permission_set: [
        { id: 'ps_admin', name: 'admin_full_access', system_permissions: '["manage_platform_settings","manage_users"]', object_permissions: '{}' },
        { id: 'ps_other', name: 'other_org_set', system_permissions: '["should_not_appear"]', object_permissions: '{}' },
      ],
      sys_position: [],
      sys_position_permission_set: [],
      sys_user_position: [],
    };
    return bindCatalogFromTables({
      async find(object, opts) {
        const rows = tables[object] ?? [];
        const where = opts?.where ?? {};
        return bounded(rows.filter((row) => {
          for (const [k, v] of Object.entries(where)) {
            if (v !== null && typeof v === 'object') {
              if (Array.isArray(v.$in) && !v.$in.includes(row[k])) return false;
              continue;
            }
            if ((v ?? null) !== (row[k] ?? null)) return false;
          }
          return true;
        }), opts);
      },
    }, tables);
  }
  const opts = (ql) => ({ getService: async () => undefined, getQl: async () => ql, request: { headers: { 'x-api-key': RAW } } });

  it('resolves the Default Organization\'s admin grant + its systemPermissions even with another org active', async () => {
    const ctx = await resolveExecutionContext(opts(makeAuthQl()));
    expect(ctx.tenantId).toBe('orgA');
    expect(ctx.permissions).toContain('admin_full_access');
    expect(ctx.systemPermissions).toContain('manage_platform_settings');
    // [#2947] the derived posture rung is now CARRIED on the ctx (previously
    // dropped at this entry). The Default Organization's admin_full_access
    // grant → PLATFORM_ADMIN.
    expect(ctx.posture).toBe('PLATFORM_ADMIN');
  });

  // The test above is the CONTROL: the same grant, owned by the Default
  // Organization, resolves in full with orgA active.
  it('an ORGANIZATION-LESS admin grant resolves nothing: no set, no capability, no platform standing', async () => {
    const ctx = await resolveExecutionContext(opts(makeAuthQl([], null)));
    expect(ctx.tenantId).toBe('orgA');
    expect(ctx.permissions).not.toContain('admin_full_access');
    expect(ctx.systemPermissions).not.toContain('manage_platform_settings');
    expect(ctx.systemPermissions).not.toContain('manage_users');
    expect(ctx.posture).not.toBe('PLATFORM_ADMIN');
  });

  it('still drops a grant scoped to a DIFFERENT org', async () => {
    const ql = makeAuthQl([{ id: 'ups_otherorg', user_id: 'u1', permission_set_id: 'ps_other', permission_set: 'other_org_set', organization_id: 'orgB' }]);
    const ctx = await resolveExecutionContext(opts(ql));
    expect(ctx.permissions).toContain('admin_full_access'); // the Default Organization's grant kept
    expect(ctx.permissions).not.toContain('other_org_set'); // foreign-org grant dropped
    expect(ctx.systemPermissions).not.toContain('should_not_appear');
  });
});

// ---------------------------------------------------------------------------
// [#2947 / ADR-0095 D2] The derived posture rung must be CARRIED down the HTTP /
// MCP entry, not dropped. The rung itself is derived from CAPABILITY grants by
// the shared authz resolver (asserted exhaustively in the posture-ladder tests);
// here we only prove the value survives the ExecutionContext construction — i.e.
// the enforcement side reads the SAME value the resolver computed.
// ---------------------------------------------------------------------------
describe('resolveExecutionContext — posture plumbing (#2947)', () => {
  const RAW = 'osk_posture';
  function makeQlFor(permissionSets: any[], userPermSets: any[]) {
    const tables: Record<string, any[]> = {
      // [#8287] Re-spelled from `organization_id`: these fixtures use the key as a
      // VEHICLE to authenticate u1 into orgA, and `active_organization_id` is the
      // column the verifier reads for exactly that. The assertions below depend on
      // the resulting tenantId being 'orgA' (the org-scoped grant must be filtered
      // out), so this keeps them meaningful rather than merely green.
      sys_api_key: [{ id: 'k1', key: hashApiKey(RAW), revoked: false, user_id: 'u1', active_organization_id: 'orgA', expires_at: FUTURE }],
      sys_member: [{ user_id: 'u1', organization_id: 'orgA', role: 'member' }],
      // The key's owner exists: an API key authenticates only as an owner who exists.
      sys_user: [{ id: 'u1' }],
      sys_user_permission_set: userPermSets,
      sys_permission_set: permissionSets,
      sys_position: [], sys_position_permission_set: [], sys_user_position: [],
    };
    return {
      async find(object: string, opts: any) {
        const rows = tables[object] ?? [];
        const where = opts?.where ?? {};
        return bounded(rows.filter((row) => {
          for (const [k, v] of Object.entries(where)) {
            if (v !== null && typeof v === 'object') {
              if (Array.isArray((v as any).$in) && !(v as any).$in.includes(row[k])) return false;
              continue;
            }
            if ((v ?? null) !== (row[k] ?? null)) return false;
          }
          return true;
        }), opts);
      },
    };
  }
  const opts = (ql: any) => ({ getService: async () => undefined, getQl: async () => ql, request: { headers: { 'x-api-key': RAW } } });

  it('carries MEMBER for an ordinary principal (no admin / org-admin capability)', async () => {
    const ql = makeQlFor(
      [{ id: 'ps_basic', name: 'sales_rep', system_permissions: '[]', object_permissions: '{}' }],
      [{ id: 'ups1', user_id: 'u1', permission_set_id: 'ps_basic', permission_set: 'sales_rep', organization_id: 'orgA' }],
    );
    const ctx = await resolveExecutionContext(opts(ql));
    expect(ctx.userId).toBe('u1');
    expect(ctx.permissions).not.toContain('admin_full_access');
    expect(ctx.posture).toBe('MEMBER');
  });

  it('leaves posture UNSET for an anonymous (guest) request — no principal, no rung', async () => {
    const ctx = await resolveExecutionContext(makeOpts([], {}));
    expect(ctx.userId).toBeUndefined();
    expect(ctx.posture).toBeUndefined();
  });
});

describe('principal taxonomy at the HTTP entry (ADR-0090 D9/D10)', () => {
  it('a sessionless request resolves as a guest principal holding only the guest position', async () => {
    const ctx = await resolveExecutionContext(makeOpts([], {}));
    expect(ctx.principalKind).toBe('guest');
    expect(ctx.positions).toEqual(['guest']);
    expect(ctx.userId).toBeUndefined();
    expect(ctx.isSystem).toBe(false);
  });

  it('an authenticated (API-key) request resolves as a human principal, never guest', async () => {
    const raw = 'osk_p2_anchor_test';
    const rows = [{ id: 'k1', key: hashApiKey(raw), revoked: false, user_id: 'u9', expires_at: FUTURE }];
    const ctx = await resolveExecutionContext(makeOpts(rows, { 'x-api-key': raw }));
    expect(ctx.principalKind).toBe('human');
    expect(ctx.userId).toBe('u9');
    expect(ctx.positions).not.toContain('guest');
  });
});

describe('resolveExecutionContext — ADR-0090 D10 agent principal (OAuth on /mcp)', () => {
  // A verified MCP OAuth token: `sub` = the human, `azp` = the agent client.
  const agentOpts = (verified: any) => ({
    acceptOAuthAccessToken: true,
    getService: async (name: string) =>
      name === 'auth' ? { verifyMcpAccessToken: async () => verified } : undefined,
    getQl: async () => makeQl([]),
    request: { headers: { authorization: 'Bearer a.b.c' } },
  });

  it("data:read token with a client → principalKind 'agent', onBehalfOf the user, read-only ceiling", async () => {
    const ctx = await resolveExecutionContext(
      agentOpts({ userId: 'u1', scopes: ['data:read'], clientId: 'agent-app-1' }),
    );
    expect(ctx.principalKind).toBe('agent');
    // userId stays the human so owner-stamping + current_user.* RLS resolve to them.
    expect(ctx.userId).toBe('u1');
    expect(ctx.onBehalfOf).toEqual({ userId: 'u1', principalKind: 'human' });
    // Agent's OWN grants are the scope-derived ceiling, NOT the user's.
    expect(ctx.permissions).toEqual(['mcp_agent_data_read']);
    expect(ctx.positions).toEqual([]);
    expect(ctx.systemPermissions).toEqual([]);
    // Tool-surface scope gate still applies.
    expect(ctx.oauthScopes).toEqual(['data:read']);
  });

  it('data:write token → read+write ceiling set', async () => {
    const ctx = await resolveExecutionContext(
      agentOpts({ userId: 'u1', scopes: ['data:write'], clientId: 'c1' }),
    );
    expect(ctx.principalKind).toBe('agent');
    expect(ctx.permissions).toEqual(['mcp_agent_data_write']);
  });

  it('actions-only token → restricted (no-object-access) ceiling, still an agent', async () => {
    const ctx = await resolveExecutionContext(
      agentOpts({ userId: 'u1', scopes: ['actions:execute'], clientId: 'c1' }),
    );
    expect(ctx.principalKind).toBe('agent');
    expect(ctx.permissions).toEqual(['mcp_agent_restricted']);
  });

  it('an OAuth token WITHOUT a client (no azp) stays a human principal — not every bearer is an agent', async () => {
    const ctx = await resolveExecutionContext(
      agentOpts({ userId: 'u1', scopes: ['data:read'] }),
    );
    expect(ctx.principalKind).toBe('human');
    expect(ctx.onBehalfOf).toBeUndefined();
  });

  // ── [ADR-0090 D10 #2] action-capability delegation ───────────────────────
  // A ql that resolves user `u1` to a set carrying system capabilities, so we
  // can see whether the agent inherits the user's ACTION authority. The grant is
  // the Default Organization's, so it applies whatever organization (or none)
  // the agent resolves into.
  const capQl = () => {
    const tables: Record<string, any[]> = {
      sys_member: [{ user_id: 'u1', organization_id: 'orgA', role: 'owner' }],
      sys_organization: [{ id: 'org_default', slug: 'default' }],
      sys_user_permission_set: [{ id: 'ups1', user_id: 'u1', permission_set_id: 'ps_admin', permission_set: 'admin_full_access', organization_id: 'org_default' }],
      sys_permission_set: [{ id: 'ps_admin', name: 'admin_full_access', system_permissions: '["manage_users","manage_platform_settings"]', object_permissions: '{}' }],
      sys_position: [], sys_position_permission_set: [], sys_user_position: [],
    };
    return bindCatalogFromTables({
      async find(object: string, opts: any) {
        return bounded((tables[object] ?? []).filter((row) =>
          Object.entries(opts?.where ?? {}).every(([k, v]) =>
            v !== null && typeof v === 'object'
              ? (Array.isArray((v as any).$in) ? (v as any).$in.includes(row[k]) : true)
              : (v ?? null) === (row[k] ?? null),
          ),
        ), opts);
      },
    }, tables);
  };
  const agentWithQl = (scopes: string[], ql: any) => ({
    acceptOAuthAccessToken: true,
    getService: async (name: string) =>
      name === 'auth' ? { verifyMcpAccessToken: async () => ({ userId: 'u1', scopes, clientId: 'c1' }) } : undefined,
    getQl: async () => ql,
    request: { headers: { authorization: 'Bearer a.b.c' } },
  });

  it("an agent WITH actions:execute inherits the delegating user's action capabilities", async () => {
    const ctx = await resolveExecutionContext(agentWithQl(['data:read', 'actions:execute'], capQl()));
    expect(ctx.principalKind).toBe('agent');
    // The action gate (actionPermissionError) reads these → agent may invoke
    // actions the user can. Delegated because the user consented actions:execute.
    expect(ctx.systemPermissions).toContain('manage_users');
    expect(ctx.systemPermissions).toContain('manage_platform_settings');
    // But the DATA ceiling is still the scope-derived (read-only) set — the
    // agent did NOT inherit the user's admin OBJECT grants.
    expect(ctx.permissions).toEqual(['mcp_agent_data_read']);
  });

  it('an agent WITHOUT actions:execute holds NO action capabilities (cannot ride the user\'s caps)', async () => {
    const ctx = await resolveExecutionContext(agentWithQl(['data:write'], capQl()));
    expect(ctx.principalKind).toBe('agent');
    expect(ctx.systemPermissions).toEqual([]);
    expect(ctx.permissions).toEqual(['mcp_agent_data_write']);
  });
});


describe('#6216 — this face keeps the EXPLICIT GUEST entry, and its own named inputs', () => {
  // The maintainer ruling of 2026-08-08 (Option A) converged the dispatcher and
  // REST assemblies onto one shared module with two named entries, and is
  // explicit that NEITHER surface changes runtime behaviour. The frozen
  // transcription parity matrix lives beside the assembler
  // (`packages/core/src/security/assemble-execution-context.test.ts`); these
  // pins are the same claim measured through THIS resolver, where a wiring
  // mistake (the wrong entry, a per-face input dropped) would actually show.

  it('a sessionless request still yields the WHOLE guest envelope, key set included', async () => {
    const ctx = await resolveExecutionContext(makeOpts([], {}));
    // Exact, not a subset: taking the fail-closed default entry here by mistake
    // would return no context at all, and picking up an authenticated-only
    // field would be a behaviour change in the other direction.
    expect(ctx).toEqual({
      positions: ['guest'],
      permissions: [],
      systemPermissions: [],
      isSystem: false,
      principalKind: 'guest',
      org_user_ids: [],
      accessible_org_ids: [],
    });
  });

  it('carries the session bearer as accessToken — the divergence REST names as withheld', async () => {
    // `ExecutionContext.accessToken` reaches hooks as `session.accessToken`
    // (`objectql/engine.ts` buildSession). This face has always carried it and
    // still does; the REST face passes `accessToken: undefined` on the record.
    const authService = {
      api: {
        getSession: async () => ({ user: { id: 'u1' }, session: { token: 'sess_tok_rt' } }),
      },
    };
    const ctx = await resolveExecutionContext({
      getService: async (name: string) => (name === 'auth' ? authService : undefined),
      getQl: async () => makeQl([]),
      request: { headers: {} },
    } as any);

    expect(ctx.userId).toBe('u1');
    expect(ctx.principalKind).toBe('human');
    expect(ctx.accessToken).toBe('sess_tok_rt');
  });
});

// ---------------------------------------------------------------------------
// [#13906 decision 1 option A — at the RUNTIME door] The tenancy-posture seam
// keeps "never registered" apart from "registered and FAILED to build".
//
// `resolveAuthzContext` gates BOTH posture-conditional API-key refusals
// (`organization_required`, `organization_membership_ended`) on a PRESENT
// posture. So `undefined` here is not neutral: it is "no wall". The REST seam
// (`rest-server.ts`) already separates the two facts by the registry's own
// brand; this file pins the same separation on the runtime resolver, fed by
// the registry's own async accessor — branded on "never registered",
// unbranded on "registered and could not be built" (#13905).
//
// Two keys: one stamped with an organization its owner has LEFT, one carrying
// no organization at all. Since ADR-0093 D8.1 was amended the first one's
// refusal reads no posture, so the org-less key's `organization_required` —
// the refusal the posture gates — is what tells "no posture" apart here.
// ---------------------------------------------------------------------------

describe('[#13906 decision 1 A, runtime door] the tenancy posture seam tells "never registered" from "registered and failed"', () => {
  const RAW_EXMEMBER = 'osk_exmember_runtime_door';
  const RAW_ORGLESS = 'osk_orgless_runtime_door';

  function qlWith() {
    const tables: Record<string, any[]> = {
      sys_api_key: [
        // Stamped org_A; the owner's ONLY current membership is org_B.
        { id: 'k_ex', key: hashApiKey(RAW_EXMEMBER), revoked: false, user_id: 'u_exmember', active_organization_id: 'org_A', expires_at: FUTURE },
        // No organization at all.
        { id: 'k_orgless', key: hashApiKey(RAW_ORGLESS), revoked: false, user_id: 'u_orgless', expires_at: FUTURE },
      ],
      sys_member: [
        { user_id: 'u_exmember', organization_id: 'org_B' },
        { user_id: 'u_orgless', organization_id: 'org_A' },
      ],
      // The key's owner exists: an API key authenticates only as an owner who exists.
      sys_user: [{ id: 'u_exmember' }, { id: 'u_orgless' }],
      sys_user_permission_set: [], sys_permission_set: [],
      sys_position: [], sys_position_permission_set: [], sys_user_position: [],
    };
    return {
      async find(object: string, opts: any) {
        const rows = tables[object] ?? [];
        const where = opts?.where ?? {};
        return bounded(rows.filter((row) => {
          for (const [k, v] of Object.entries(where)) {
            if (v !== null && typeof v === 'object') {
              if (Array.isArray((v as any).$in) && !(v as any).$in.includes(row[k])) return false;
              continue;
            }
            if ((v ?? null) !== (row[k] ?? null)) return false;
          }
          return true;
        }), opts);
      },
    };
  }

  /** A REAL kernel: the registry whose rejections are the facts under test. */
  function kernelWith(tenancy: 'healthy-isolated' | 'factory-throws' | 'unregistered'): ObjectKernel {
    // `gracefulShutdown: false` — a fixture kernel must not hook the test
    // runner's process signals.
    const kernel = new ObjectKernel({ skipSystemValidation: true, gracefulShutdown: false } as any);
    if (tenancy === 'healthy-isolated') {
      kernel.registerService('tenancy', { posture: 'isolated' });
    } else if (tenancy === 'factory-throws') {
      // The REAL failure class (#13905: "registered and FAILED to construct"):
      // the registry's own unbranded rejection, not a stub thrown at the seam.
      kernel.registerServiceFactory('tenancy', () => {
        throw new Error('tenancy backend unavailable');
      });
    }
    // 'unregistered' → nothing: the branded not-registered rejection.
    return kernel;
  }

  /**
   * The resolver fed straight by the registry's async accessor. `auth` and
   * `settings` reject branded here too, and both of those seams already
   * absorb (anonymous session; default localization) — only `tenancy` is an
   * authorization INPUT.
   */
  const viaKernel = (kernel: ObjectKernel, headers: Record<string, string>) => ({
    getService: (name: string) => kernel.getServiceAsync(name),
    getQl: async () => qlWith(),
    request: { headers },
  });

  /** Settle to the rejection, or to `undefined` when the call RESOLVED. */
  const rejectionOf = (p: Promise<unknown>) => p.then(() => undefined, (e) => e);

  it('POSITIVE CONTROL: a healthy `isolated` tenancy service reaches the resolver through this facade — both keys are refused (guest)', async () => {
    const exMember = await resolveExecutionContext(viaKernel(kernelWith('healthy-isolated'), { 'x-api-key': RAW_EXMEMBER }));
    expect(exMember.userId).toBeUndefined();
    const orgLess = await resolveExecutionContext(viaKernel(kernelWith('healthy-isolated'), { 'x-api-key': RAW_ORGLESS }));
    expect(orgLess.userId).toBeUndefined();
  });

  it('SUPPORTED, unchanged: tenancy NEVER registered → the branded rejection is absorbed, no posture, no posture-conditional refusal', async () => {
    // The no-tenancy composition: no wall exists, and an organization-less key
    // working there is by design. A repair that made this loud too would
    // break every single-organization embedder — the brand, not the catch,
    // is the discriminator.
    const ctx = await resolveExecutionContext(viaKernel(kernelWith('unregistered'), { 'x-api-key': RAW_ORGLESS }));
    expect(ctx.userId).toBe('u_orgless');
  });

  it('[ADR-0093 D8.1, as amended] with no posture, a key its owner\'s membership no longer backs is refused all the same (guest)', async () => {
    const ctx = await resolveExecutionContext(viaKernel(kernelWith('unregistered'), { 'x-api-key': RAW_EXMEMBER }));
    expect(ctx.userId).toBeUndefined();
  });

  it('REPAIRED: tenancy REGISTERED AND FAILING (factory throws) → AuthzStoreUnavailableError, 503 SERVICE_UNAVAILABLE — never an admitted principal', async () => {
    // SUPERSEDED PIN, quoted — what origin/main answered at this seam:
    //     expect(ctx.userId).toBe('u_exmember');
    //     expect(ctx.tenantId).toBe('org_A');
    // A tenancy service that could not be CONSTRUCTED resolved to "no
    // posture", which skipped the Layer 0 membership refusal, so the ex-member
    // was admitted with full grants. A posture that could not be READ is not a
    // posture that is ABSENT.
    const err: any = await rejectionOf(resolveExecutionContext(viaKernel(kernelWith('factory-throws'), { 'x-api-key': RAW_EXMEMBER })));
    expect(err, 'the resolver RESOLVED — the failed build was admitted as "no wall"').toBeDefined();
    expect(isAuthzStoreUnavailableError(err)).toBe(true);
    // ADR-0112 envelope: the code and status a door answers with.
    expect(err.code).toBe('SERVICE_UNAVAILABLE');
    expect(err.status).toBe(503);
    expect(err.object).toBe('tenancy');
    // The registry's own diagnostic is kept, not replaced.
    expect(err.cause?.message).toBe('tenancy backend unavailable');
  });

  it('SIBLING REFUSAL, same seam: the org-less key under a FAILED build is an outage (503), no longer admitted', async () => {
    // SUPERSEDED PIN, quoted:  expect(ctx.userId).toBe('u_orgless');
    const err: any = await rejectionOf(resolveExecutionContext(viaKernel(kernelWith('factory-throws'), { 'x-api-key': RAW_ORGLESS })));
    expect(err, 'the resolver RESOLVED — the org-less key was admitted on an unreadable posture').toBeDefined();
    expect(err.code).toBe('SERVICE_UNAVAILABLE');
    expect(err.status).toBe(503);
  });

  it('THE COLLAPSE IS ENDED: "registered and failed" and "never registered" no longer answer alike', async () => {
    const failed: any = await rejectionOf(resolveExecutionContext(viaKernel(kernelWith('factory-throws'), { 'x-api-key': RAW_ORGLESS })));
    const absent = await resolveExecutionContext(viaKernel(kernelWith('unregistered'), { 'x-api-key': RAW_ORGLESS }));
    expect(isAuthzStoreUnavailableError(failed)).toBe(true);
    expect(absent.userId).toBe('u_orgless');
  });

  it('the dispatcher-shaped PROBE facade (resolves `undefined`, never rejects) is untouched — quiet, no posture', async () => {
    // Every other test in this file feeds this shape; pinned here beside the
    // loud cases so the two facades are read together.
    const ctx = await resolveExecutionContext({
      getService: async () => undefined,
      getQl: async () => qlWith(),
      request: { headers: { 'x-api-key': RAW_ORGLESS } },
    });
    expect(ctx.userId).toBe('u_orgless');
  });

  // -------------------------------------------------------------------------
  // [commit 4af758d47] The classification above is now `classifyAdmissionTenancyPosture`
  // (`@objectstack/core`) rather than a hand-written copy of it — one of the
  // two seams #16013 left behind. The RESOLUTION stayed here: this facade's
  // `opts.getService` is handed in as the thunk.
  //
  // These two arms are the pins the WRONG fold fails. A fold that awaited the
  // service OUTSIDE the shared classification — resolving first and handing it
  // an already-settled value — would need a `catch` of its own to get there,
  // which is the per-seam copy this card deletes. The observable difference is
  // a lookup that throws SYNCHRONOUSLY: `KernelServiceLookup` declares
  // `Promise<any> | any`, so a facade that throws rather than rejecting is
  // within its contract, and both rejection classes must classify exactly as
  // their asynchronous twins above do.
  //
  // Both errors are the REGISTRY's own — read out of a real kernel and then
  // re-raised synchronously — so neither arm is the fixture asserting itself.
  // -------------------------------------------------------------------------

  /** The registry's own branded "never registered" rejection, as a value. */
  const brandedNotRegistered = async (): Promise<unknown> =>
    kernelWith('unregistered').getServiceAsync('tenancy').then(() => undefined, (e) => e);

  /** The registry's own UNBRANDED rejection for a factory that threw. */
  const unbrandedBuildFailure = async (): Promise<unknown> =>
    kernelWith('factory-throws').getServiceAsync('tenancy').then(() => undefined, (e) => e);

  const throwingSync = (err: unknown, headers: Record<string, string>) => ({
    getService: (name: string) => {
      if (name === 'tenancy') throw err;
      return undefined;
    },
    getQl: async () => qlWith(),
    request: { headers },
  });

  it('[#17114] a SYNCHRONOUSLY thrown branded "never registered" is absorbed exactly like the rejected one — quiet, admitted', async () => {
    const branded = await brandedNotRegistered();
    expect(isServiceNotRegisteredError(branded), 'fixture: the kernel did not brand its miss').toBe(true);
    const ctx = await resolveExecutionContext(throwingSync(branded, { 'x-api-key': RAW_ORGLESS }) as any);
    expect(ctx.userId).toBe('u_orgless');
  });

  it('[#17114] and a SYNCHRONOUSLY thrown UNBRANDED failure is the 503 outage — the two still answer differently', async () => {
    const unbranded = await unbrandedBuildFailure();
    expect(isServiceNotRegisteredError(unbranded), 'fixture: the failed build was branded').toBe(false);
    const err: any = await rejectionOf(
      resolveExecutionContext(throwingSync(unbranded, { 'x-api-key': RAW_EXMEMBER }) as any),
    );
    expect(err, 'the resolver RESOLVED — a synchronous outage escaped the classification').toBeDefined();
    expect(isAuthzStoreUnavailableError(err)).toBe(true);
    expect(err.code).toBe('SERVICE_UNAVAILABLE');
    expect(err.status).toBe(503);
    expect(err.object).toBe('tenancy');
  });
});

describe('a banned user\'s OAuth credentials resolve to no principal while the ban holds', () => {
  const NOW = Date.now();
  const SOON = new Date(NOW + 3_600_000).toISOString();
  const LAPSED = new Date(NOW - 60_000).toISOString();
  const VERIFIED = { userId: 'u_ban', scopes: ['data:read', 'data:write'], clientId: 'agent-client-1' };

  /**
   * A table double for `sys_user` that records every read, and can make the
   * ban read throw (a store fault) or answer as a table that was never
   * provisioned. Every other object is empty.
   */
  function banQl(user: Record<string, unknown> | undefined, fault?: 'throws' | 'missing-table') {
    const userReads: any[] = [];
    const tables: Record<string, any[]> = { sys_user: user ? [user] : [] };
    const ql = {
      async find(object: string, opts: any) {
        if (object === 'sys_user') {
          userReads.push(opts);
          // The fault strikes the ban read alone, so the outage asserted below is that read's.
          const banRead = Array.isArray(opts?.fields) && opts.fields.includes('banned');
          if (banRead && fault === 'throws') throw new Error('connection reset by peer');
          if (banRead && fault === 'missing-table') throw Object.assign(new Error('no such table: sys_user'), { code: 'SQLITE_ERROR' });
        }
        return bounded((tables[object] ?? []).filter((row) =>
          Object.entries(opts?.where ?? {}).every(([k, v]) => {
            if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
            if (v !== null && typeof v === 'object') throw new Error(`fake driver: unsupported operator on '${k}'`);
            return row[k] === v;
          }),
        ), opts);
      },
    };
    return { ql, userReads };
  }
  const oauthOpts = (ql: any, verified: any = VERIFIED) => ({
    acceptOAuthAccessToken: true,
    getService: async (name: string) => (name === 'auth' ? { verifyMcpAccessToken: async () => verified } : undefined),
    getQl: async () => ql,
    request: { headers: { authorization: 'Bearer a.b.c' } },
  });
  /** The envelope a bearer that does not verify gets at this door — what a banned subject must get. */
  const notVerified = () => resolveExecutionContext(oauthOpts(banQl(undefined).ql, null));

  it('a token whose subject is banned resolves exactly as a token that does not verify', async () => {
    const { ql } = banQl({ id: 'u_ban', banned: true, ban_expires: null });
    const ctx = await resolveExecutionContext(oauthOpts(ql));
    const control = await notVerified();
    expect(control.principalKind, 'control: an unverified bearer is the guest').toBe('guest');
    expect(ctx).toEqual(control);
    expect(ctx.userId).toBeUndefined();
  });

  it('a ban with an expiry still ahead binds; one whose expiry has passed does not', async () => {
    const holding = await resolveExecutionContext(oauthOpts(banQl({ id: 'u_ban', banned: true, ban_expires: SOON }).ql));
    expect(holding).toEqual(await notVerified());
    const lapsed = await resolveExecutionContext(oauthOpts(banQl({ id: 'u_ban', banned: true, ban_expires: LAPSED }).ql));
    expect(lapsed.principalKind).toBe('agent');
    expect(lapsed.userId).toBe('u_ban');
  });

  it('control: a user who is not banned, or was unbanned, is the agent principal, as before', async () => {
    for (const row of [{ id: 'u_ban' }, { id: 'u_ban', banned: false, ban_expires: null }]) {
      const ctx = await resolveExecutionContext(oauthOpts(banQl(row).ql));
      expect(ctx.principalKind, JSON.stringify(row)).toBe('agent');
      expect(ctx.userId).toBe('u_ban');
    }
  });

  it('control: a subject with no user row, or no provisioned user table, keeps today\'s answer', async () => {
    const noRow = await resolveExecutionContext(oauthOpts(banQl(undefined).ql));
    expect(noRow.principalKind).toBe('agent');
    expect(noRow.userId).toBe('u_ban');
    const noTable = await resolveExecutionContext(oauthOpts(banQl(undefined, 'missing-table').ql));
    expect(noTable.principalKind).toBe('agent');
  });

  it('a ban read that throws is the store outage — 503 SERVICE_UNAVAILABLE naming sys_user, never a principal and never the guest', async () => {
    const err: any = await resolveExecutionContext(oauthOpts(banQl(undefined, 'throws').ql)).then(
      () => undefined,
      (e) => e,
    );
    expect(err, 'the resolver resolved despite the store fault').toBeDefined();
    expect(isAuthzStoreUnavailableError(err)).toBe(true);
    expect(err.code).toBe('SERVICE_UNAVAILABLE');
    expect(err.status).toBe(503);
    expect(err.object).toBe('sys_user');
  });

  it('cost: one read of the ban columns, by primary key, as the system, per token resolved', async () => {
    const { ql, userReads } = banQl({ id: 'u_ban' });
    await resolveExecutionContext(oauthOpts(ql));
    const banReads = userReads.filter((q) => Array.isArray(q?.fields) && q.fields.includes('banned'));
    expect(banReads).toEqual([
      { where: { id: 'u_ban' }, fields: ['id', 'banned', 'ban_expires'], limit: 1, context: { isSystem: true } },
    ]);
    // A bearer that does not verify reads no ban at all.
    const unverified = banQl({ id: 'u_ban' });
    await resolveExecutionContext(oauthOpts(unverified.ql, null));
    expect(unverified.userReads.filter((q) => q?.fields?.includes?.('banned'))).toEqual([]);
  });

  it('a forward credential whose agent acts for a banned user resolves as one that does not redeem', async () => {
    const forwardBinding: ForwardCredentialBinding = {
      method: 'PATCH',
      path: '/api/v1/data/crm_lead/r1',
      run: { objectName: 'crm_lead', actionName: 'probe', recordId: 'r1' },
      agent: { userId: 'u_ban', clientId: 'agent-client-1', scopes: ['actions:execute', 'data:write'] },
    };
    const forwardedAs = (ql: any) => (handle: string) => resolveExecutionContext({
      getService: async () => undefined,
      getQl: async () => ql,
      request: { method: 'PATCH', path: '/api/v1/data/crm_lead/r1', headers: { [FORWARD_CREDENTIAL_HEADER]: handle } },
    });
    const control = await forwardedAs(banQl({ id: 'u_ban' }).ql)('not-a-minted-handle');
    expect(control.principalKind, 'control: an unredeemable forward is the guest').toBe('guest');

    const refused = await withForwardCredential(forwardBinding, forwardedAs(banQl({ id: 'u_ban', banned: true }).ql));
    expect(refused).toEqual(control);

    const served = await withForwardCredential(forwardBinding, forwardedAs(banQl({ id: 'u_ban' }).ql));
    expect(served.principalKind).toBe('agent');
    expect(served.userId).toBe('u_ban');
  });
});

describe('[#31211] a verified MCP token is recorded as used only once this door admits the call', () => {
  const VERIFIED = () => ({ userId: 'u_rec', scopes: ['data:read'], clientId: 'agent-client-1' });

  /**
   * A table double: `sys_user` holds `user`, every other object is empty, and
   * `faultOn` names the one object whose read throws (a store fault).
   */
  function recQl(user: Record<string, unknown> | undefined, faultOn?: string) {
    const tables: Record<string, any[]> = { sys_user: user ? [user] : [] };
    return {
      async find(object: string, opts: any) {
        if (object === faultOn) throw new Error('connection reset by peer');
        return bounded((tables[object] ?? []).filter((row) =>
          Object.entries(opts?.where ?? {}).every(([k, v]) => {
            if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
            if (v !== null && typeof v === 'object') throw new Error(`fake driver: unsupported operator on '${k}'`);
            return row[k] === v;
          }),
        ), opts);
      },
    };
  }
  /** An auth service whose verifier answers `verified` (the same object every time) and whose recorder is a spy. */
  function recAuth(verified: any) {
    const recorded: unknown[] = [];
    const auth = {
      verifyMcpAccessToken: async () => verified,
      recordMcpAccessTokenUse: (principal: unknown) => {
        recorded.push(principal);
      },
    };
    return { auth, recorded };
  }
  const mcpOpts = (ql: any, auth: any) => ({
    acceptOAuthAccessToken: true,
    getService: async (name: string) => (name === 'auth' ? auth : undefined),
    getQl: async () => ql,
    request: { headers: { authorization: 'Bearer a.b.c' } },
  });

  it('admitted: recorded exactly once, with the very object the verifier answered', async () => {
    const verified = VERIFIED();
    const { auth, recorded } = recAuth(verified);
    const ctx = await resolveExecutionContext(mcpOpts(recQl({ id: 'u_rec' }), auth));
    expect(ctx.principalKind).toBe('agent');
    expect(ctx.userId).toBe('u_rec');
    expect(recorded).toHaveLength(1);
    expect(recorded[0], 'the verifier\'s own object, not a copy').toBe(verified);
  });

  it('a banned subject\'s verified token is refused and recorded as nothing', async () => {
    const { auth, recorded } = recAuth(VERIFIED());
    const ctx = await resolveExecutionContext(mcpOpts(recQl({ id: 'u_rec', banned: true, ban_expires: null }), auth));
    expect(ctx.principalKind).toBe('guest');
    expect(ctx.userId).toBeUndefined();
    expect(recorded).toEqual([]);
  });

  it('a call refused after the ban read (the grant read cannot be answered: 503) is recorded as nothing', async () => {
    const { auth, recorded } = recAuth(VERIFIED());
    const err: any = await resolveExecutionContext(mcpOpts(recQl({ id: 'u_rec' }, 'sys_user_position'), auth)).then(
      () => undefined,
      (e) => e,
    );
    expect(err, 'the resolver resolved despite the store fault').toBeDefined();
    expect(isAuthzStoreUnavailableError(err)).toBe(true);
    expect(err.code).toBe('SERVICE_UNAVAILABLE');
    expect(err.status).toBe(503);
    expect(recorded).toEqual([]);
  });

  it('a token that does not verify is recorded as nothing', async () => {
    const { auth, recorded } = recAuth(null);
    const ctx = await resolveExecutionContext(mcpOpts(recQl({ id: 'u_rec' }), auth));
    expect(ctx.principalKind).toBe('guest');
    expect(recorded).toEqual([]);
  });

  it('a forward credential is the continuation of a call already recorded: it records nothing', async () => {
    const { auth, recorded } = recAuth(VERIFIED());
    const binding: ForwardCredentialBinding = {
      method: 'PATCH',
      path: '/api/v1/data/crm_lead/r1',
      run: { objectName: 'crm_lead', actionName: 'probe', recordId: 'r1' },
      agent: { userId: 'u_rec', clientId: 'agent-client-1', scopes: ['actions:execute', 'data:write'] },
    };
    const served = await withForwardCredential(binding, (handle) => resolveExecutionContext({
      getService: async (name: string) => (name === 'auth' ? auth : undefined),
      getQl: async () => recQl({ id: 'u_rec' }),
      request: { method: 'PATCH', path: '/api/v1/data/crm_lead/r1', headers: { [FORWARD_CREDENTIAL_HEADER]: handle } },
    }));
    expect(served.principalKind).toBe('agent');
    expect(recorded).toEqual([]);
  });

  it('an auth service without the member still admits the call (the member is optional)', async () => {
    const ctx = await resolveExecutionContext(mcpOpts(recQl({ id: 'u_rec' }), { verifyMcpAccessToken: async () => VERIFIED() }));
    expect(ctx.principalKind).toBe('agent');
    expect(ctx.userId).toBe('u_rec');
  });
});

/**
 * [#31821] This door hands over what it holds about where the request came
 * from, so the `credential_use` row names it: the transport's peer address and
 * the headers, to the auth service, which applies the deployment's trust rule.
 * The door reads no forwarded header as an address itself.
 *
 * The auth service here applies the REAL rule (`resolveClientAddress`, the
 * function `AuthManager.resolveClientAddress` delegates to) with a declared
 * `trustProxy`; the facts are read where plugin-audit reads them, inside the
 * key's stamp write (`currentCredentialUseClient`).
 */
describe('[#31821] the dispatcher door hands the client facts to the credential\'s stamp', () => {
  const PEER = '203.0.113.7';
  const FORWARDED = '198.51.100.9';
  const UA = 'ci-agent/3.1 (+31821)';
  const RAW = 'osk_31821_dispatcher_key';

  function keyQl() {
    const facts: unknown[] = [];
    const ql = makeQl([{ id: 'k_31821', key: hashApiKey(RAW), revoked: false, user_id: 'u_31821' }]) as any;
    ql.update = async () => {
      facts.push(currentCredentialUseClient() ?? null);
      return {};
    };
    return { ql, facts };
  }
  // Declared, the trusted proxy is the transport peer the request connects from.
  const ruleAuth = (trustProxy: boolean) => ({
    resolveClientAddress: (transport: { headers?: Record<string, string | string[] | undefined>; remoteAddress?: string }) =>
      resolveClientAddress({ ...transport, trustProxy: trustProxy ? { networks: [`${PEER}/32`] } : false }),
  });

  it.each([
    [false, PEER],
    [true, FORWARDED],
  ])('an API key, trustProxy %s: the stamp runs with address %s and the request\'s user agent', async (trustProxy, expected) => {
    const { ql, facts } = keyQl();
    const ctx = await resolveExecutionContext({
      getService: async (name: string) => (name === 'auth' ? ruleAuth(trustProxy) : undefined),
      getQl: async () => ql,
      request: { headers: { 'x-api-key': RAW, 'user-agent': UA, 'x-forwarded-for': FORWARDED }, remoteAddress: PEER },
    } as any);
    expect(ctx.userId).toBe('u_31821');
    expect(facts).toEqual([{ ipAddress: expected, userAgent: UA }]);
  });

  it('a transport with no peer address and no trusted header: the stamp records the address as undetermined', async () => {
    const { ql, facts } = keyQl();
    await resolveExecutionContext({
      getService: async (name: string) => (name === 'auth' ? ruleAuth(false) : undefined),
      getQl: async () => ql,
      request: { headers: { 'x-api-key': RAW, 'x-forwarded-for': FORWARDED } },
    } as any);
    expect(facts).toEqual([{ ipAddress: null, userAgent: null, ipAddressAbsent: 'undetermined' }]);
  });

  it('a verified MCP token is recorded with the request\'s headers and peer address', async () => {
    const verified = { userId: 'u_rec', scopes: ['data:read'], clientId: 'agent-client-1' };
    const recorded: unknown[][] = [];
    const auth = {
      verifyMcpAccessToken: async () => verified,
      recordMcpAccessTokenUse: (...args: unknown[]) => {
        recorded.push(args);
      },
    };
    const ql = { async find(object: string) { return object === 'sys_user' ? [{ id: 'u_rec' }] : []; } };
    await resolveExecutionContext({
      acceptOAuthAccessToken: true,
      getService: async (name: string) => (name === 'auth' ? auth : undefined),
      getQl: async () => ql,
      request: { headers: { authorization: 'Bearer a.b.c', 'user-agent': UA, 'x-forwarded-for': FORWARDED }, remoteAddress: PEER },
    } as any);
    expect(recorded).toHaveLength(1);
    const [principal, transport] = recorded[0] as [unknown, { headers: Record<string, string>; remoteAddress?: string }];
    expect(principal).toBe(verified);
    expect(transport.remoteAddress).toBe(PEER);
    expect(transport.headers['user-agent']).toBe(UA);
    expect(transport.headers['x-forwarded-for'], 'handed over raw: the auth service decides whether it counts').toBe(FORWARDED);
  });
});
