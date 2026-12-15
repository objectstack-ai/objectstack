// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Commit f586f1a89 — the ExecutionContext assembly converges onto ONE module, and the
// maintainer ruling of 2026-08-08 (Option A) is explicit that **neither surface
// changes runtime behaviour**: what changes is that the anonymous divergence
// becomes named API instead of drift.
//
// A green suite proves nothing about that on its own — the suite was green
// before the change too. So the load-bearing test here is a PARITY PIN: the
// assembly of each face before commit f586f1a89 is transcribed VERBATIM below, frozen, and
// every shape either face can serve is assembled both ways and compared.
//
// ⚠ The two `legacy*` functions are FROZEN TRANSCRIPTIONS of code that no
// longer exists (runtime `resolve-execution-context.ts` and REST
// `rest-server.ts` `computeExecCtx`, at `origin/main@0caf122f0`). They are a
// pin, NOT a second live implementation: nothing imports them, and they must
// never be "kept up to date" with the shared assembler — the day they need
// editing is the day a face's output changed and the change must be argued on
// its own merits, not absorbed here.

import { describe, it, expect } from 'vitest';
import { ExecutionContextSchema } from '@objectstack/spec/kernel';

import {
  assembleExecutionContext,
  assembleExecutionContextOrGuest,
  ENTRY_EXECUTION_CONTEXT_FIELDS,
  userTextLocalesOf,
  type EntryLocalization,
  type OAuthTokenProvenance,
} from './assemble-execution-context.js';
import type { ResolvedAuthzContext } from './resolve-authz-context.js';

// ───────────────────────── frozen transcriptions from before commit f586f1a89 ─────────────────────────

/** Runtime / MCP dispatcher assembly, verbatim, before commit f586f1a89. FROZEN — see header. */
function legacyDispatcherAssembly(
  authz: ResolvedAuthzContext,
  oauthPrincipal: OAuthTokenProvenance | undefined,
  localization: EntryLocalization | undefined,
  requestLocale: string | undefined,
): any {
  const ctx: any = {
    positions: authz.positions,
    permissions: authz.permissions,
    systemPermissions: authz.systemPermissions,
    isSystem: false,
  };
  if (authz.userId) {
    if (oauthPrincipal?.clientId) {
      ctx.principalKind = 'agent';
      ctx.onBehalfOf = { userId: authz.userId, principalKind: 'human' };
      // Before commit f586f1a89 these two read `scopesToAgentPermissionSets(oauthPrincipal.scopes)`
      // and `oauthPrincipal.scopes?.includes(MCP_OAUTH_SCOPE_ACTIONS)` inline.
      // Both are now interpreted at the `/mcp` door and arrive pre-derived; the
      // scope→ceiling mapping itself is pinned end-to-end through the real
      // resolver in `packages/runtime/src/security/resolve-execution-context.test.ts`
      // ("ADR-0090 D10 agent principal"). What THIS pin freezes is unchanged:
      // which envelope fields the ceiling replaces.
      ctx.permissions = oauthPrincipal.scopePermissions;
      ctx.positions = [];
      ctx.systemPermissions = oauthPrincipal.delegatesActions
        ? (authz.systemPermissions ?? [])
        : [];
    } else {
      ctx.principalKind = 'human';
    }
  } else {
    ctx.principalKind = 'guest';
    ctx.positions = ['guest'];
  }
  if (authz.userId) ctx.userId = authz.userId;
  if (authz.tenantId) ctx.tenantId = authz.tenantId;
  if (authz.email) ctx.email = authz.email;
  if (authz.accessToken) ctx.accessToken = authz.accessToken;
  if (authz.tabPermissions) ctx.tabPermissions = authz.tabPermissions;
  if (authz.posture) ctx.posture = authz.posture;
  ctx.org_user_ids = authz.org_user_ids;
  ctx.accessible_org_ids = authz.accessible_org_ids;
  if (oauthPrincipal && ctx.userId === oauthPrincipal.userId) {
    ctx.oauthScopes = oauthPrincipal.scopes;
  }
  if (authz.userId) {
    ctx.timezone = localization?.timezone;
    ctx.locale = requestLocale ?? localization?.locale;
    if (localization?.currency) ctx.currency = localization.currency;
  }
  return ctx;
}

/**
 * REST `computeExecCtx` assembly, verbatim, before commit f586f1a89. FROZEN — see header.
 * `authGate` / `__kernel` are outside: at the time this was frozen neither was
 * an `ExecutionContext` field, and the REST face added both after assembly.
 *
 * `authGate` has since been DECLARED and joined the closed entry set (#7280),
 * so the parity probes below pass `authGate: undefined` — the value that keeps
 * them comparable with this frozen transcription. The gate's own carriage is
 * pinned separately (see "#7280 — the ADR-0069 gate is an ENTRY-decided field").
 */
function legacyRestAssembly(
  authz: ResolvedAuthzContext,
  localization: EntryLocalization,
  requestLocale: string | undefined,
): any {
  if (!authz.userId) return undefined; // anonymous → no ctx → 401
  const effectiveLocale = requestLocale ?? localization.locale;
  return {
    userId: authz.userId,
    tenantId: authz.tenantId,
    email: authz.email,
    positions: authz.positions,
    permissions: authz.permissions,
    systemPermissions: authz.systemPermissions,
    ...(authz.tabPermissions ? { tabPermissions: authz.tabPermissions } : {}),
    ...(authz.posture ? { posture: authz.posture } : {}),
    principalKind: 'human',
    isSystem: false,
    org_user_ids: authz.org_user_ids,
    accessible_org_ids: authz.accessible_org_ids,
    ...(localization.timezone ? { timezone: localization.timezone } : {}),
    ...(effectiveLocale ? { locale: effectiveLocale } : {}),
    ...(localization.currency ? { currency: localization.currency } : {}),
  };
}

// ───────────────────────── comparison + fixtures ─────────────────────────

/**
 * What a CONSUMER of the envelope can observe: every key carrying a defined
 * value, and that value. Key insertion order and keys explicitly set to
 * `undefined` are invisible to `ctx.x` reads, to `JSON.stringify`, and to
 * object spread of the result — the shared assembler emits in its own declared
 * order and omits undefined-valued keys, which is exactly the delta this helper
 * normalizes away. The undefined-key residual is asserted separately below so
 * it is measured, not waved off.
 */
function observable(ctx: any): Record<string, unknown> {
  return Object.fromEntries(Object.entries(ctx).filter(([, v]) => v !== undefined));
}

const baseAuthz = (over: Partial<ResolvedAuthzContext> = {}): ResolvedAuthzContext => ({
  positions: [],
  permissions: [],
  directPermissions: [],
  systemPermissions: [],
  org_user_ids: [],
  accessible_org_ids: [],
  ...over,
});

const ANONYMOUS = baseAuthz();

const HUMAN_MINIMAL = baseAuthz({
  userId: 'u1',
  positions: ['member_default'],
  permissions: ['task.read'],
  systemPermissions: [],
  org_user_ids: ['u1', 'u2'],
  accessible_org_ids: ['org1'],
});

const HUMAN_FULL = baseAuthz({
  userId: 'u1',
  tenantId: 'org1',
  email: 'u1@example.com',
  accessToken: 'sess_token_abc',
  positions: ['member_default', 'sales'],
  permissions: ['task.read', 'task.write'],
  systemPermissions: ['admin_full_access'],
  tabPermissions: { task: 'visible' },
  posture: 'PLATFORM_ADMIN',
  org_user_ids: ['u1', 'u2'],
  accessible_org_ids: ['org1', 'org2'],
});

const LOCALIZATIONS: Array<[string, EntryLocalization | undefined]> = [
  ['no localization', undefined],
  ['empty localization', {}],
  ['timezone only', { timezone: 'Asia/Shanghai' }],
  ['full localization', { timezone: 'Asia/Shanghai', locale: 'zh-CN', currency: 'CNY' }],
];

const REQUEST_LOCALES: Array<[string, string | undefined]> = [
  ['no request locale', undefined],
  ['request locale wins', 'en-US'],
];

// ───────────────────────── the parity pins ─────────────────────────

describe('#6216 — runtime/dispatcher face: byte-for-byte parity with the pre-#6216 assembly', () => {
  const AUTHZ_SHAPES: Array<[string, ResolvedAuthzContext]> = [
    ['anonymous', ANONYMOUS],
    ['minimal human', HUMAN_MINIMAL],
    ['full human (tenant/email/token/tabs/posture)', HUMAN_FULL],
  ];

  const OAUTH_SHAPES: Array<[string, OAuthTokenProvenance | undefined]> = [
    ['no oauth', undefined],
    ['agent, read-only ceiling', {
      userId: 'u1', scopes: ['data:read'], clientId: 'cli1',
      scopePermissions: ['agent_data_read'], delegatesActions: false,
    }],
    ['agent, read+write ceiling', {
      userId: 'u1', scopes: ['data:write'], clientId: 'cli1',
      scopePermissions: ['agent_data_read', 'agent_data_write'], delegatesActions: false,
    }],
    ['agent delegating actions', {
      userId: 'u1', scopes: ['data:read', 'actions:execute'], clientId: 'cli1',
      scopePermissions: ['agent_data_read'], delegatesActions: true,
    }],
    ['agent with an EMPTY ceiling (no data scope)', {
      userId: 'u1', scopes: ['actions:execute'], clientId: 'cli1',
      scopePermissions: [], delegatesActions: true,
    }],
    ['bearer WITHOUT a client (azp) — still human', {
      userId: 'u1', scopes: ['data:read'],
      scopePermissions: ['agent_data_read'], delegatesActions: false,
    }],
    ['bearer for a DIFFERENT user — scopes withheld', {
      userId: 'other', scopes: ['data:read'],
      scopePermissions: ['agent_data_read'], delegatesActions: false,
    }],
  ];

  for (const [authzName, authz] of AUTHZ_SHAPES) {
    for (const [oauthName, oauth] of OAUTH_SHAPES) {
      for (const [locName, localization] of LOCALIZATIONS) {
        for (const [rlName, requestLocale] of REQUEST_LOCALES) {
          it(`${authzName} · ${oauthName} · ${locName} · ${rlName}`, () => {
            const now = assembleExecutionContextOrGuest({
              authz,
              oauth,
              localization,
              requestLocale,
              accessToken: authz.accessToken,
              authGate: undefined,
            });
            const before = legacyDispatcherAssembly(authz, oauth, localization, requestLocale);

            // [#17022] The ONE argued delta from the frozen transcription, and
            // it is SUBTRACTED here rather than absorbed into the transcription
            // itself — the header's rule is that a legacy function is never
            // "kept up to date", because the day it needs editing is the day a
            // face's output changed and the change owes its own argument.
            // Here that argument is ADR-0090 D10 rule 4: the agent face now
            // carries the identity of the client that performed the write, and
            // no other face carries anything new.
            //
            // Subtraction alone would be a hole big enough to hide the next
            // drift in, so the key is asserted POSITIVELY on the very next
            // line: present exactly on the agent branch — an authenticated
            // principal whose token names a client — absent everywhere else,
            // and carrying that client's id. The parity pin below is otherwise
            // unweakened: every other key still compares byte-for-byte.
            //
            // [#32656] The second argued delta, subtracted and pinned the same
            // way: the envelope now also carries the workspace default locale
            // on its own (ruling C on #32440 — the user-text ladder needs it
            // UNFOLDED from `locale`). Present exactly when an authenticated
            // principal's localization names one, and equal to that value.
            const { performedBy, workspaceLocale, ...restOfNow } = observable(now);
            expect(restOfNow).toEqual(observable(before));
            expect(performedBy).toEqual(
              authz.userId && oauth?.clientId ? { clientId: oauth.clientId } : undefined,
            );
            expect(workspaceLocale).toEqual(authz.userId ? localization?.locale : undefined);
          });
        }
      }
    }
  }
});

describe('#6216 — REST face: byte-for-byte parity with the pre-#6216 assembly', () => {
  const AUTHZ_SHAPES: Array<[string, ResolvedAuthzContext]> = [
    ['anonymous', ANONYMOUS],
    ['minimal human', HUMAN_MINIMAL],
    ['full human (tenant/email/token/tabs/posture)', HUMAN_FULL],
  ];

  for (const [authzName, authz] of AUTHZ_SHAPES) {
    for (const [locName, localization] of LOCALIZATIONS) {
      for (const [rlName, requestLocale] of REQUEST_LOCALES) {
        it(`${authzName} · ${locName} · ${rlName}`, () => {
          const now = assembleExecutionContext({
            authz,
            oauth: undefined,
            localization,
            requestLocale,
            // The named per-face divergence: REST has never carried the
            // session bearer, and commit f586f1a89 preserves that.
            accessToken: undefined,
            authGate: undefined,
          });
          const before = legacyRestAssembly(authz, localization ?? {}, requestLocale);
          if (before === undefined) {
            expect(now).toBeUndefined();
            return;
          }
          expect(now).toBeDefined();
          // [#32656] The one argued delta, subtracted and pinned positively
          // (see the dispatcher face above): the workspace default locale.
          const { workspaceLocale, ...restOfNow } = observable(now!);
          expect(restOfNow).toEqual(observable(before));
          expect(workspaceLocale).toEqual(localization?.locale);
        });
      }
    }
  }
});

describe('#6216 — the anonymous face, in BOTH directions', () => {
  it('the DEFAULT entry is fail-closed: no principal → no context (the surface answers 401)', () => {
    expect(
      assembleExecutionContext({
        authz: ANONYMOUS,
        oauth: undefined,
        localization: { timezone: 'Asia/Shanghai', locale: 'zh-CN', currency: 'CNY' },
        requestLocale: 'en-US',
        accessToken: 'sess_token_abc',
        authGate: undefined,
      }),
    ).toBeUndefined();
  });

  it('the GUEST entry produces the dispatcher guest envelope, unchanged', () => {
    const ctx = assembleExecutionContextOrGuest({
      authz: ANONYMOUS,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    });
    // The exact envelope, key set included — `explain-engine.ts` reads
    // `principalKind === 'guest'` for its EXTERNAL posture floor, and the
    // `guest` position is the declared vocabulary for what anonymous may do.
    expect(ctx).toEqual({
      positions: ['guest'],
      permissions: [],
      systemPermissions: [],
      isSystem: false,
      principalKind: 'guest',
      org_user_ids: [],
      accessible_org_ids: [],
    });
    expect(Object.keys(ctx)).not.toContain('userId');
    expect(Object.keys(ctx)).not.toContain('posture');
  });

  it('an authenticated request is unaffected by WHICH entry the face chose', () => {
    const input = {
      authz: HUMAN_FULL,
      oauth: undefined,
      localization: { timezone: 'Asia/Shanghai', locale: 'zh-CN' },
      requestLocale: undefined,
      accessToken: HUMAN_FULL.accessToken,
      authGate: undefined,
    } as const;
    expect(assembleExecutionContextOrGuest(input)).toEqual(assembleExecutionContext(input));
  });
});

describe('#6216 — the named per-face divergences are values, not switches', () => {
  it('a face that withholds the session bearer emits NO accessToken key', () => {
    const ctx = assembleExecutionContext({
      authz: HUMAN_FULL,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    })!;
    expect(Object.keys(ctx)).not.toContain('accessToken');
  });

  it('a face that carries it emits the bearer verbatim', () => {
    const ctx = assembleExecutionContext({
      authz: HUMAN_FULL,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: HUMAN_FULL.accessToken,
      authGate: undefined,
    })!;
    expect(ctx.accessToken).toBe('sess_token_abc');
  });

  it('a face that accepts no OAuth token cannot produce an agent principal', () => {
    const ctx = assembleExecutionContext({
      authz: HUMAN_FULL,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    })!;
    expect(ctx.principalKind).toBe('human');
    expect(Object.keys(ctx)).not.toContain('onBehalfOf');
    expect(Object.keys(ctx)).not.toContain('oauthScopes');
  });
});

describe('#7280 — the ADR-0069 gate is an ENTRY-decided field', () => {
  const GATE = { code: 'PASSWORD_EXPIRED' as const, message: 'Your password has expired.' };

  it('a face that resolves a gate carries it on the envelope verbatim', () => {
    const ctx = assembleExecutionContext({
      authz: HUMAN_FULL,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: GATE,
    })!;
    expect(ctx.authGate).toEqual(GATE);
  });

  it('a face that resolves none emits NO authGate key — not a key spelled undefined', () => {
    const ctx = assembleExecutionContext({
      authz: HUMAN_FULL,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    })!;
    // Behaviour preserved: the pre-#7280 REST face spread
    // `...(authGate ? { authGate } : {})` AFTER assembly, so the key was absent
    // for exactly these inputs too. Only the declaration moved.
    expect(Object.keys(ctx)).not.toContain('authGate');
    expect('authGate' in ctx).toBe(false);
  });

  it('a GUEST principal never carries a gate, even when a face passes one', () => {
    const ctx = assembleExecutionContextOrGuest({
      authz: ANONYMOUS,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: GATE,
    });
    // An anonymous request has no authenticated session for an
    // authentication-policy gate to attach to, so "gated guest" is not a state
    // this entry can emit.
    expect(ctx.principalKind).toBe('guest');
    expect(Object.keys(ctx)).not.toContain('authGate');
  });

  it('the gate rides the SAME closed set as every other entry field', () => {
    expect(ENTRY_EXECUTION_CONTEXT_FIELDS).toContain('authGate');
  });
});

describe('#6216 — the field set is CLOSED', () => {
  /**
   * The non-entry partition, spelled again here on purpose: the module's
   * `NonEntryExecutionContextField` is a type and cannot be read at runtime, so
   * this list is the runtime mirror of it. A new `ExecutionContext` field makes
   * this test red until it is added to ONE of the two lists — the same decision
   * the compiler demands of `ExecutionContextEntryFields`, enforced a second
   * way in case someone reaches for `as any` to get past the first.
   */
  const NON_ENTRY_FIELDS = [
    'actor',
    'attributedUserId',
    'rlsMembership',
    'transaction',
    'traceId',
    'flowRunId',
    'flowRootRunId',
    'skipTriggers',
    'skipAutomations',
    'seedReplay',
    'skipStateMachine',
    'preserveAudit',
    'keptOptionValues',
    'surface',
    'approvalRestoreRequestId',
    'approvalRestoreFlowName',
    'agentChain',
  ];

  it('every ExecutionContext field is either assembled at the entry or declared non-entry', () => {
    const schemaFields = Object.keys((ExecutionContextSchema as any).shape).sort();
    const decided = [...ENTRY_EXECUTION_CONTEXT_FIELDS, ...NON_ENTRY_FIELDS].sort();
    expect(decided).toEqual(schemaFields);
  });

  it('#40399: no envelope a request assembles carries the approval\'s own-write mark', () => {
    const base = { localization: undefined, requestLocale: undefined, accessToken: undefined, authGate: undefined } as const;
    const human = assembleExecutionContext({ ...base, authz: HUMAN_FULL, oauth: undefined });
    const guest = assembleExecutionContextOrGuest({ ...base, authz: ANONYMOUS, oauth: undefined });
    expect(ENTRY_EXECUTION_CONTEXT_FIELDS).not.toContain('approvalRestoreRequestId');
    expect(ENTRY_EXECUTION_CONTEXT_FIELDS).not.toContain('approvalRestoreFlowName');
    for (const ctx of [human, guest]) {
      expect(ctx).toBeDefined();
      expect(ctx).not.toHaveProperty('approvalRestoreRequestId');
      expect(ctx).not.toHaveProperty('approvalRestoreFlowName');
    }
  });

  it('[ADR-0165 D6] no envelope a request assembles carries an agent chain, an OAuth agent\'s included', () => {
    const base = { localization: undefined, requestLocale: undefined, accessToken: undefined, authGate: undefined } as const;
    const human = assembleExecutionContext({ ...base, authz: HUMAN_FULL, oauth: undefined });
    const agent = assembleExecutionContext({
      ...base,
      authz: HUMAN_FULL,
      oauth: { userId: 'u1', scopes: ['data:read'], clientId: 'cli1', scopePermissions: ['agent_data_read'], delegatesActions: false },
    });
    const guest = assembleExecutionContextOrGuest({ ...base, authz: ANONYMOUS, oauth: undefined });
    expect(ENTRY_EXECUTION_CONTEXT_FIELDS).not.toContain('agentChain');
    for (const ctx of [human, agent, guest]) {
      expect(ctx).toBeDefined();
      expect(ctx).not.toHaveProperty('agentChain');
    }
  });

  it('permissionSetAddresses is decided but not yet filled: no envelope carries the key (ADR-0150 D3)', () => {
    const base = { localization: undefined, requestLocale: undefined, accessToken: undefined, authGate: undefined } as const;
    const human = assembleExecutionContext({ ...base, authz: HUMAN_FULL, oauth: undefined });
    const agent = assembleExecutionContext({
      ...base,
      authz: HUMAN_FULL,
      oauth: { userId: 'u1', scopes: ['data:read'], clientId: 'cli1', scopePermissions: ['agent_data_read'], delegatesActions: false },
    });
    const guest = assembleExecutionContextOrGuest({ ...base, authz: ANONYMOUS, oauth: undefined });
    expect(ENTRY_EXECUTION_CONTEXT_FIELDS).toContain('permissionSetAddresses');
    for (const ctx of [human, agent, guest]) {
      expect(ctx).toBeDefined();
      expect(Object.keys(ctx!)).not.toContain('permissionSetAddresses');
    }
  });

  it('no field is decided twice', () => {
    const decided = [...ENTRY_EXECUTION_CONTEXT_FIELDS, ...NON_ENTRY_FIELDS];
    expect(new Set(decided).size).toBe(decided.length);
  });

  it('every assembled key belongs to the closed set — nothing leaks in', () => {
    const ctx = assembleExecutionContextOrGuest({
      authz: HUMAN_FULL,
      oauth: {
        userId: 'u1', scopes: ['data:write', 'actions:execute'], clientId: 'cli1',
        scopePermissions: ['agent_data_read', 'agent_data_write'], delegatesActions: true,
      },
      localization: { timezone: 'Asia/Shanghai', locale: 'zh-CN', currency: 'CNY' },
      requestLocale: 'en-US',
      accessToken: 'sess_token_abc',
      authGate: undefined,
    });
    for (const key of Object.keys(ctx)) {
      expect(ENTRY_EXECUTION_CONTEXT_FIELDS).toContain(key);
    }
  });
});

describe('#6216 — the measured residual: keys that were present-with-undefined', () => {
  // Reported rather than hidden. The dispatcher before commit f586f1a89 assigned
  // `ctx.timezone` / `ctx.locale` unconditionally inside its authenticated
  // branch, and the REST literal always spelled `tenantId` / `email` — so both
  // faces could emit a key whose value was `undefined`. The shared assembler
  // omits those keys instead. This is invisible to `ctx.x` reads, to
  // `JSON.stringify`, and to spreading the envelope; it is visible to
  // `Object.keys` / `in`, so it is pinned here rather than left to be
  // rediscovered.
  it('dispatcher: an authenticated request with no localization no longer spells timezone/locale as undefined', () => {
    const input = {
      authz: HUMAN_MINIMAL,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    } as const;
    const before = legacyDispatcherAssembly(HUMAN_MINIMAL, undefined, undefined, undefined);
    const now = assembleExecutionContextOrGuest(input);

    expect(Object.keys(before)).toContain('timezone');
    expect(before.timezone).toBeUndefined();
    expect(Object.keys(now)).not.toContain('timezone');
    expect((now as any).timezone).toBeUndefined();
    // …and nothing observable moved.
    expect(observable(now)).toEqual(observable(before));
    expect(JSON.stringify(now)).toBe(JSON.stringify(observable(before)));
  });

  it('REST: a principal with no tenant no longer spells tenantId/email as undefined', () => {
    const before = legacyRestAssembly(HUMAN_MINIMAL, {}, undefined);
    const now = assembleExecutionContext({
      authz: HUMAN_MINIMAL,
      oauth: undefined,
      localization: {},
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    })!;

    expect(Object.keys(before)).toContain('tenantId');
    expect(before.tenantId).toBeUndefined();
    expect(Object.keys(now)).not.toContain('tenantId');
    expect(observable(now)).toEqual(observable(before));
  });
});

// [Ruling of record 6355206139, letter B] The population stamp is an ENTRY
// decision made once, by the resolver: an `external` member's envelope carries
// `audience: 'external'` on every face, its agent's envelope too (the OWD floor
// re-runs the on-behalf-of leg under that envelope), and an internal principal
// or a guest never carries it.
describe('ruling 6355206139 — the resolver’s audience stamp rides the envelope', () => {
  const EXTERNAL_MEMBER = baseAuthz({
    userId: 'u_ext',
    tenantId: 'org1',
    positions: ['org_external'],
    permissions: ['external_default'],
    posture: 'EXTERNAL',
    audience: 'external',
    accessible_org_ids: ['org1'],
  });
  const assemble = (authz: ResolvedAuthzContext, oauth?: OAuthTokenProvenance) =>
    assembleExecutionContextOrGuest({
      authz,
      oauth,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    });

  it('an external member’s envelope carries audience external beside its EXTERNAL rung, and parses', () => {
    const ctx = assemble(EXTERNAL_MEMBER);
    expect(ctx.audience).toBe('external');
    expect(ctx.posture).toBe('EXTERNAL');
    expect(ExecutionContextSchema.safeParse(ctx).success).toBe(true);
  });

  it('an agent acting for an external member carries the human’s audience', () => {
    const ctx = assemble(EXTERNAL_MEMBER, {
      userId: 'u_ext', scopes: ['data:read'], clientId: 'cli1',
      scopePermissions: ['agent_data_read'], delegatesActions: false,
    } as OAuthTokenProvenance);
    expect(ctx.principalKind).toBe('agent');
    expect(ctx.audience).toBe('external');
  });

  it('CONTROL: an internal principal and a guest carry no audience', () => {
    expect(Object.keys(assemble(HUMAN_FULL))).not.toContain('audience');
    expect(Object.keys(assemble(ANONYMOUS))).not.toContain('audience');
    expect(Object.keys(assemble({ ...ANONYMOUS, audience: 'external' }))).not.toContain('audience');
  });
});

// The guest envelope is the ONLY thing that tells a downstream create hook an
// anonymous request is a caller at all. Create hooks such as `sys_attachment`'s
// and `sys_comment`'s keep a bare-kernel carve-out — no hook session means an
// internal, context-less engine call, skipped before any user check — and the
// engine builds that session from the envelope's caller fields
// (`buildSession`, objectql `engine-execution-plumbing.ts`), which does not
// read `principalKind`. So the anonymous principal must stay identified by a
// field that survives that hop, whatever else the face resolved or withheld.
// objectql's own suite pins the hop itself; this pin holds the envelope end.
describe('a guest request is a named caller, never an empty context', () => {
  const GUEST_SHAPES: Array<[string, ResolvedAuthzContext]> = [
    // The minimum: no session, no key, no guest anchor grants — nothing but
    // the fact that someone asked.
    ['no tenant, no grants, no token', ANONYMOUS],
    // A face that serves the guest resolves the anchor's grants in the
    // organization ADR-0138 D4 derives; the identification must not depend on it.
    ['guest anchor grants in an organization', baseAuthz({ tenantId: 'org1', permissions: ['task.read'] })],
  ];

  for (const [name, authz] of GUEST_SHAPES) {
    it(`an anonymous request keeps the guest position on its envelope (${name}), so create hooks see a caller`, () => {
      const ctx = assembleExecutionContextOrGuest({
        authz,
        oauth: undefined,
        // Everything a face could pass for an anonymous request, so a later
        // change that strips more of it cannot strip the identification too.
        localization: { timezone: 'Asia/Shanghai', locale: 'zh-CN', currency: 'CNY' },
        requestLocale: 'en-US',
        accessToken: undefined,
        authGate: undefined,
      });
      expect(ctx.userId).toBeUndefined();
      expect(ctx.isSystem).toBe(false);
      expect(ctx.positions).toEqual(['guest']);
    });
  }
});

describe('impersonatedBy — the administrator of an impersonation session, carried as attribution only', () => {
  const IMPERSONATED: ResolvedAuthzContext = { ...HUMAN_MINIMAL, impersonatedBy: 'u_admin' };
  const assembly = (authz: ResolvedAuthzContext) => ({
    authz, oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined, authGate: undefined,
  });

  it('both entries carry it, beside a subject that stays the impersonated user', () => {
    for (const ctx of [assembleExecutionContext(assembly(IMPERSONATED)), assembleExecutionContextOrGuest(assembly(IMPERSONATED))]) {
      expect(ctx?.impersonatedBy).toBe('u_admin');
      expect(ctx?.userId).toBe(HUMAN_MINIMAL.userId);
      expect(ctx?.positions).toEqual(HUMAN_MINIMAL.positions);
      expect(ExecutionContextSchema.parse(ctx).impersonatedBy).toBe('u_admin');
    }
  });

  it('is absent for the user\'s own session and never on a guest envelope', () => {
    expect('impersonatedBy' in assembleExecutionContext(assembly(HUMAN_MINIMAL))!).toBe(false);
    const guest = assembleExecutionContextOrGuest(assembly({ ...ANONYMOUS, impersonatedBy: 'u_admin' }));
    expect(guest?.principalKind).toBe('guest');
    expect('impersonatedBy' in guest!).toBe(false);
  });
});

describe('[ADR-0151 D3] an AI service account is an agent principal of its own: no onBehalfOf, no system permission', () => {
  const ACCOUNT = baseAuthz({
    userId: 'u_bot',
    tenantId: 'org1',
    principalKind: 'agent',
    positions: ['org_member'],
    permissions: ['crm_lead_reader'],
    // What the resolver never hands an account; the assembler withholds it anyway.
    systemPermissions: ['manage_users'],
    org_user_ids: ['u_bot', 'u2'],
    accessible_org_ids: ['org1'],
  });

  it('stamps principalKind agent, keeps userId the account and its own grants, and carries no onBehalfOf, performer or system permission', () => {
    const ctx = assembleExecutionContext({ authz: ACCOUNT, oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined, authGate: undefined })!;
    expect(ctx.userId).toBe('u_bot');
    expect(ctx.principalKind).toBe('agent');
    expect(ctx.permissions).toEqual(['crm_lead_reader']);
    expect(ctx.systemPermissions).toEqual([]);
    expect(ctx.isSystem).toBe(false);
    for (const key of ['onBehalfOf', 'performedBy', 'oauthScopes']) expect(Object.keys(ctx)).not.toContain(key);
  });

  it('takes precedence over an OAuth arm: an account is never re-read as a person an OAuth client acts for', () => {
    const ctx = assembleExecutionContext({
      authz: ACCOUNT,
      oauth: { userId: 'u_bot', scopes: ['data:read'], clientId: 'cli1', scopePermissions: ['mcp_agent_data_read'], delegatesActions: true },
      localization: undefined, requestLocale: undefined, accessToken: undefined, authGate: undefined,
    })!;
    expect(ctx.principalKind).toBe('agent');
    expect(ctx.onBehalfOf).toBeUndefined();
    expect(ctx.performedBy).toBeUndefined();
    expect(ctx.permissions).toEqual(['crm_lead_reader']);
    expect(ctx.systemPermissions).toEqual([]);
  });

  it('CONTROL: an OAuth-delegated agent keeps today\'s shape, and a person\'s envelope is unchanged', () => {
    const delegated = assembleExecutionContext({
      authz: HUMAN_FULL,
      oauth: { userId: 'u1', scopes: ['data:read', 'actions:execute'], clientId: 'cli1', scopePermissions: ['mcp_agent_data_read'], delegatesActions: true },
      localization: undefined, requestLocale: undefined, accessToken: undefined, authGate: undefined,
    })!;
    expect(delegated.principalKind).toBe('agent');
    expect(delegated.userId).toBe('u1');
    expect(delegated.onBehalfOf).toEqual({ userId: 'u1', principalKind: 'human' });
    expect(delegated.performedBy).toEqual({ clientId: 'cli1' });
    expect(delegated.permissions).toEqual(['mcp_agent_data_read']);
    expect(delegated.systemPermissions).toEqual(HUMAN_FULL.systemPermissions);

    const person = assembleExecutionContext({ authz: HUMAN_FULL, oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined, authGate: undefined })!;
    expect(person.principalKind).toBe('human');
    expect(person.systemPermissions).toEqual(HUMAN_FULL.systemPermissions);
    expect(person.onBehalfOf).toBeUndefined();
  });
});

describe('[#32656] the user-text ladder: the workspace default rides the envelope UNFOLDED', () => {
  const assembly = (localization: EntryLocalization | undefined, requestLocale: string | undefined, authz = HUMAN_MINIMAL) => ({
    authz, oauth: undefined, localization, requestLocale, accessToken: undefined, authGate: undefined,
  });

  it('a request locale wins `locale`, while `workspaceLocale` still names the workspace default', () => {
    for (const ctx of [
      assembleExecutionContext(assembly({ locale: 'zh-CN' }, 'de')),
      assembleExecutionContextOrGuest(assembly({ locale: 'zh-CN' }, 'de')),
    ]) {
      expect(ctx?.locale).toBe('de');
      expect(ctx?.workspaceLocale).toBe('zh-CN');
      expect(ExecutionContextSchema.parse(ctx).workspaceLocale).toBe('zh-CN');
      expect(userTextLocalesOf(ctx)).toEqual(['de', 'zh-CN']);
    }
  });

  it('no workspace default ⇒ no workspaceLocale key; a guest envelope never carries one', () => {
    expect('workspaceLocale' in assembleExecutionContext(assembly(undefined, 'de'))!).toBe(false);
    const guest = assembleExecutionContextOrGuest(assembly({ locale: 'zh-CN' }, 'de', ANONYMOUS));
    expect(guest?.principalKind).toBe('guest');
    expect('workspaceLocale' in guest!).toBe(false);
  });

  it('userTextLocalesOf reads the ladder in order and drops what is absent or empty', () => {
    expect(userTextLocalesOf(undefined)).toEqual([]);
    expect(userTextLocalesOf(null)).toEqual([]);
    expect(userTextLocalesOf({})).toEqual([]);
    expect(userTextLocalesOf({ locale: 'fr' })).toEqual(['fr']);
    expect(userTextLocalesOf({ workspaceLocale: 'ja' })).toEqual(['ja']);
    expect(userTextLocalesOf({ locale: '', workspaceLocale: 'ja' })).toEqual(['ja']);
  });
});
