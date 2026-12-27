import { describe, it, expect } from 'vitest';
import {
  ExecutionContextSchema,
  SEED_WRITE_EXECUTION_CONTEXT,
  AuthGateCodeSchema,
  AuthGateScopeSchema,
  AUTH_GATE_SCOPES,
  PermissionSetAddressSchema,
} from './execution-context.zod';
import { EXPORT_ENTRY_POINTS, exportNamesOf, holdersOf } from '../../scripts/lib/export-origins-testkit';

describe('ExecutionContextSchema', () => {
  it('should accept empty context (all optional)', () => {
    const ctx = ExecutionContextSchema.parse({});
    expect(ctx.positions).toEqual([]);
    expect(ctx.permissions).toEqual([]);
    expect(ctx.isSystem).toBe(false);
  });

  it('should accept full context', () => {
    const ctx = ExecutionContextSchema.parse({
      userId: 'user_123',
      tenantId: 'org_456',
      positions: ['admin', 'editor'],
      permissions: ['read:account', 'write:account'],
      isSystem: false,
      accessToken: 'Bearer abc',
      traceId: 'trace-789',
    });

    expect(ctx.userId).toBe('user_123');
    expect(ctx.tenantId).toBe('org_456');
    expect(ctx.positions).toEqual(['admin', 'editor']);
    expect(ctx.permissions).toEqual(['read:account', 'write:account']);
    expect(ctx.isSystem).toBe(false);
    expect(ctx.accessToken).toBe('Bearer abc');
    expect(ctx.traceId).toBe('trace-789');
  });

  it('should default roles and permissions to empty arrays', () => {
    const ctx = ExecutionContextSchema.parse({ userId: 'u1' });
    expect(ctx.positions).toEqual([]);
    expect(ctx.permissions).toEqual([]);
  });

  it('should default isSystem to false', () => {
    const ctx = ExecutionContextSchema.parse({});
    expect(ctx.isSystem).toBe(false);
  });

  it('should accept system context', () => {
    const ctx = ExecutionContextSchema.parse({ isSystem: true });
    expect(ctx.isSystem).toBe(true);
  });

  it('should accept transaction handle', () => {
    const mockTx = { id: 'tx1', commit: () => {} };
    const ctx = ExecutionContextSchema.parse({ transaction: mockTx });
    expect(ctx.transaction).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// #7280 — `authGate` is DECLARED, so the ADR-0069 posture is inside every
// closure gate instead of one `as any` outside it.
//
// The field was written onto the envelope by REST's `computeExecCtx` and read
// by its `enforceAuth` while being declared nowhere, which put it outside the
// closed entry field set (commit f586f1a89) by construction: a union derived from
// `keyof ExecutionContext` cannot name a key the schema does not have.
//
// Both inner keys are REQUIRED on purpose. The sole producer
// (`AuthManager.computeAuthGate`) sets both on every return branch, `code` is
// the stable machine code clients branch on, and `message` is what the blocked
// user reads — a gate whose message is absent renders a `403` body with
// `message: undefined`. The contract is stated here, at the producer's
// declaration, rather than tolerated at each consumer.
// ---------------------------------------------------------------------------
describe('ExecutionContextSchema.authGate — the ADR-0069 gate posture is a declared field', () => {
  it('accepts a well-formed gate', () => {
    const ctx = ExecutionContextSchema.parse({
      userId: 'u1',
      authGate: { code: 'PASSWORD_EXPIRED', message: 'Your password has expired.' },
    });
    expect(ctx.authGate).toEqual({
      code: 'PASSWORD_EXPIRED',
      message: 'Your password has expired.',
    });
  });

  it('is optional — a healthy session declares no gate at all', () => {
    const ctx = ExecutionContextSchema.parse({ userId: 'u1' });
    expect(ctx.authGate).toBeUndefined();
  });

  it('REJECTS a gate carrying a code but no message', () => {
    const res = ExecutionContextSchema.safeParse({
      userId: 'u1',
      authGate: { code: 'MFA_REQUIRED' },
    });
    expect(res.success).toBe(false);
    // Named by PATH, not by count: what must be pinned is that the missing
    // `message` is the thing rejected, not merely that something was.
    const issue = res.success
      ? undefined
      : res.error.issues.find((i) => i.path.join('.') === 'authGate.message');
    expect(issue).toBeDefined();
    expect(issue?.code).toBe('invalid_type');
  });

  it('REJECTS a non-string code', () => {
    const res = ExecutionContextSchema.safeParse({
      userId: 'u1',
      authGate: { code: 403, message: 'blocked' },
    });
    expect(res.success).toBe(false);
    const issue = res.success
      ? undefined
      : res.error.issues.find((i) => i.path.join('.') === 'authGate.code');
    expect(issue).toBeDefined();
  });

  // [#23287, ruling C′ item 1] The posture codes are a CLOSED vocabulary: a
  // code outside it is refused at the declaration, so no producer can mint a
  // posture whose scope nobody declared.
  it('REJECTS a code outside the closed posture vocabulary', () => {
    const res = ExecutionContextSchema.safeParse({
      userId: 'u1',
      authGate: { code: 'ACCOUNT_SUSPENDED', message: 'blocked' },
    });
    expect(res.success).toBe(false);
    const issue = res.success
      ? undefined
      : res.error.issues.find((i) => i.path.join('.') === 'authGate.code');
    expect(issue?.code).toBe('invalid_value');
  });

  it('accepts every member of the closed vocabulary, the forced reset included', () => {
    for (const code of AuthGateCodeSchema.options) {
      const res = ExecutionContextSchema.safeParse({ userId: 'u1', authGate: { code, message: 'm' } });
      expect(res.success, code).toBe(true);
    }
    expect([...AuthGateCodeSchema.options].sort()).toEqual(
      ['MFA_REQUIRED', 'PASSWORD_EXPIRED', 'PASSWORD_RESET_REQUIRED'],
    );
  });

  // Same lesson as #6881 above, applied at the moment the row is ADDED rather
  // than after it ships blank: `gen:docs` renders `.describe()` and NEVER the
  // TSDoc, so a key declared bare lands an empty description cell in
  // `content/docs/references/kernel/execution-context.mdx`. Asserted by idiom,
  // not by sentence — a rewrite stays free, emptying it does not.
  describe('the published description', () => {
    const description = ExecutionContextSchema.shape.authGate.description ?? '';

    it('is present and non-empty, so the generated reference row is not blank', () => {
      expect(description.trim().length).toBeGreaterThan(0);
    });

    it('names the ADR and both machine codes a client branches on', () => {
      expect(description).toMatch(/ADR-0069/);
      expect(description).toMatch(/PASSWORD_EXPIRED/);
      expect(description).toMatch(/MFA_REQUIRED/);
    });

    it('states that this is authentication, not authorization', () => {
      expect(description).toMatch(/AUTHENTICATION/);
      expect(description).toMatch(/not authorization/i);
    });

    it('states the server-constructed provenance', () => {
      expect(description).toMatch(/server-constructed|never client-supplied/i);
    });
  });
});

// ---------------------------------------------------------------------------
// [#23287, ruling C′ items 1 and 2] Each posture code declares ONE scope, in
// one table beside the codes. The API-key admission seam reads it: an
// `account` posture holds every credential of the user (the key is refused
// with the session's code), a `credential` posture holds password sign-in only.
// ---------------------------------------------------------------------------
describe('AUTH_GATE_SCOPES — each posture code declares its scope', () => {
  it('is total over the closed vocabulary and names only declared scopes', () => {
    expect(Object.keys(AUTH_GATE_SCOPES).sort()).toEqual([...AuthGateCodeSchema.options].sort());
    for (const scope of Object.values(AUTH_GATE_SCOPES)) {
      expect(AuthGateScopeSchema.options).toContain(scope);
    }
  });

  it('holds the account for enforced MFA, and password sign-in alone for expiry and the forced reset', () => {
    expect(AUTH_GATE_SCOPES).toEqual({
      MFA_REQUIRED: 'account',
      PASSWORD_EXPIRED: 'credential',
      PASSWORD_RESET_REQUIRED: 'credential',
    });
  });

  it('is frozen, so no consumer can re-scope a code at runtime', () => {
    expect(Object.isFrozen(AUTH_GATE_SCOPES)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// ADR-0150 D3 — `permissionSetAddresses` carries each granted permission set as
// its `(packageId, name)` address, beside `permissions` and without moving it.
// Absent must stay absent (no default): a consumer that never reads the key
// behaves exactly as before, and a resolver that did not fill it is
// distinguishable from one that resolved zero sets.
// ---------------------------------------------------------------------------
describe('ExecutionContextSchema.permissionSetAddresses — granted sets by (packageId, name)', () => {
  it('parses an absent key to undefined — no default is applied', () => {
    const ctx = ExecutionContextSchema.parse({ userId: 'u1' });
    expect(ctx.permissionSetAddresses).toBeUndefined();
    expect('permissionSetAddresses' in ctx).toBe(false);
  });

  it('round-trips a well-formed list, a null holder and a package holder alike, in order', () => {
    const addresses = [
      { packageId: null, name: 'everyone' },
      { packageId: 'com.acme.crm', name: 'sales_rep' },
    ];
    const ctx = ExecutionContextSchema.parse({ userId: 'u1', permissionSetAddresses: addresses });
    expect(ctx.permissionSetAddresses).toEqual(addresses);
    expect(ctx.permissionSetAddresses?.[0]?.packageId).toBeNull();
  });

  it('keeps an empty list as an empty list, distinct from absent', () => {
    const ctx = ExecutionContextSchema.parse({ permissionSetAddresses: [] });
    expect(ctx.permissionSetAddresses).toEqual([]);
  });

  it('refuses an empty name, at the name', () => {
    const parsed = ExecutionContextSchema.safeParse({
      permissionSetAddresses: [{ packageId: null, name: '' }],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => [i.code, i.path.join('.')])).toEqual([
      ['too_small', 'permissionSetAddresses.0.name'],
    ]);
  });

  it('refuses a missing packageId key — the holder is always named, null included', () => {
    const parsed = ExecutionContextSchema.safeParse({
      permissionSetAddresses: [{ name: 'sales_rep' }],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => [i.code, i.path.join('.')])).toEqual([
      ['invalid_type', 'permissionSetAddresses.0.packageId'],
    ]);
  });

  it('refuses an empty packageId, at the packageId — a holder is a package id or null, never \'\'', () => {
    const parsed = ExecutionContextSchema.safeParse({
      permissionSetAddresses: [{ packageId: '', name: 'sales_rep' }],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => [i.code, i.path.join('.')])).toEqual([
      ['too_small', 'permissionSetAddresses.0.packageId'],
    ]);
  });

  it('leaves permissions untouched: still defaults to [] and is not derived from the addresses', () => {
    expect(ExecutionContextSchema.parse({}).permissions).toEqual([]);
    const ctx = ExecutionContextSchema.parse({
      permissionSetAddresses: [{ packageId: 'com.acme.crm', name: 'sales_rep' }],
    });
    expect(ctx.permissions).toEqual([]);
  });

  it('exports the element schema on its own, with the same rules', () => {
    expect(PermissionSetAddressSchema.parse({ packageId: null, name: 'x' })).toEqual({ packageId: null, name: 'x' });
    expect(PermissionSetAddressSchema.safeParse({ packageId: 'p', name: '' }).success).toBe(false);
    expect(PermissionSetAddressSchema.safeParse({ name: 'x' }).success).toBe(false);
  });

  it('carries the posts a set is held through, and leaves them out where no producer stated them', () => {
    const posts = [{ position: 'sales_lead', unit: 'bu_east' }, { position: 'everyone', unit: null }, { position: null, unit: null }];
    expect(PermissionSetAddressSchema.parse({ packageId: null, name: 'x', posts })).toEqual({ packageId: null, name: 'x', posts });
    expect('posts' in PermissionSetAddressSchema.parse({ packageId: null, name: 'x' })).toBe(false);
    // Both halves of a post are stated, never omitted or blank.
    for (const post of [{ position: 'sales_lead' }, { unit: 'bu_east' }, { position: '', unit: null }, { position: null, unit: '' }]) {
      expect(PermissionSetAddressSchema.safeParse({ packageId: null, name: 'x', posts: [post] }).success).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// #6881 — `preserveAudit` must carry its contract in the `.describe()`, not
// only in the block comment above the key.
//
// Why the block comment is not enough: `gen:docs` renders a property's
// `.describe()` (and the module docblock) and NEVER its TSDoc, so with the key
// declared bare the generated row in
// `content/docs/references/kernel/execution-context.mdx` rendered an EMPTY
// description cell while the sibling `DriverOptions.preserveAudit`
// (`data/driver.zod.ts`) rendered fine.
//
// The wording is held to the NARROWED contract of commit 2ab1257c9, whose two already
// landed statements this description is aligned with (PR #6823):
//   - `packages/spec/src/data/field.zod.ts` — `FieldSchema.readonly`
//   - `content/docs/protocol/objectql/security.mdx` — the UPDATE-only callout
//
// Asserted by IDIOM, not by sentence: a rewrite stays free, dropping the
// substance does not. The first case is the anti-vacuity arm — every other
// assertion here would pass vacuously against `.describe('')` if the string
// were emptied, so the non-empty check is what makes this pin fail on a blank
// cell rather than only on changed wording.
// ---------------------------------------------------------------------------
describe('ExecutionContextSchema.preserveAudit — the published description', () => {
  const description = ExecutionContextSchema.shape.preserveAudit.description ?? '';

  it('is present and non-empty, so the generated reference row is not blank', () => {
    expect(description).not.toBe('');
    expect(description.trim().length).toBeGreaterThan(0);
  });

  it('names both write paths, so the exemption cannot read as unconditional', () => {
    expect(description).toMatch(/\bUPDATE\b/);
    expect(description).toMatch(/\bINSERT\b/);
  });

  it('states that the exemption does NOT reach INSERT', () => {
    expect(description).toMatch(/the exemption does NOT apply/);
    expect(description).toMatch(/\bnot\b/i);
  });

  it('names `context.isSystem` as the create-side exemption', () => {
    expect(description).toMatch(/isSystem/);
  });

  it('states that a non-system create is warned rather than silently obeyed', () => {
    expect(description).toMatch(/warn/i);
  });

  it('states the opt-in, server-constructed provenance', () => {
    expect(description).toMatch(/opt-in/i);
    expect(description).toMatch(/server-constructed|never client-supplied/i);
  });

  it('names the whitelist it admits on the UPDATE path', () => {
    expect(description).toMatch(/readonly/i);
    expect(description).toMatch(/audit|updated_at/i);
  });
});


// ─── [#17178] SEED_WRITE_EXECUTION_CONTEXT — one spelling of the seed posture ─
//
// The seed-write context used to be a PRIVATE constant in three places
// (`SeedLoaderService.SEED_OPTIONS`, `AppPlugin`'s `SEED_WRITE_OPTIONS`,
// `@objectstack/verify`'s `SEED_CONTEXT`), and nothing held the three equal.
// They now all read this export, so the copies are gone by construction; what
// this block holds is the VALUE they read and the SURFACE it is read through.
//
// Why the value is pinned and not just documented: divergence here re-opens a
// boot-wedging defect. `skipTriggers` is what suppresses "on create" automation
// for seed rows — `isSystem` alone does NOT suppress dispatch — and a seed path
// that lost it once seeded with automation live while the main path had it
// suppressed, a self-trigger loop that wedged first boot (#3760). So "one flag
// looks redundant, drop it" is exactly the edit that must go red.
describe('SEED_WRITE_EXECUTION_CONTEXT — one spelling of the seed posture', () => {
  it('is a valid ExecutionContext — the WHOLE value parses, not merely its key names', () => {
    const parsed = ExecutionContextSchema.safeParse(SEED_WRITE_EXECUTION_CONTEXT);
    expect(parsed.success, JSON.stringify('error' in parsed ? parsed.error : {})).toBe(true);
  });

  it('sets exactly the three seed flags and nothing else', () => {
    expect(Object.keys(SEED_WRITE_EXECUTION_CONTEXT).sort()).toEqual([
      'isSystem',
      'seedReplay',
      'skipTriggers',
    ]);
  });

  it('sets `skipTriggers` — `isSystem` alone does NOT suppress trigger dispatch', () => {
    expect(SEED_WRITE_EXECUTION_CONTEXT.skipTriggers).toBe(true);
  });

  it('sets `seedReplay` — the state_machine exemption a mid-lifecycle seed row needs', () => {
    expect(SEED_WRITE_EXECUTION_CONTEXT.seedReplay).toBe(true);
  });

  it('sets `isSystem` — seeds target `sys_*` and declare their own tenancy columns', () => {
    expect(SEED_WRITE_EXECUTION_CONTEXT.isSystem).toBe(true);
  });

  it('is reachable on exactly one public entry point — `./kernel`, the minimal widening', () => {
    // Anti-vacuity first: the resolved surface must be the real one, or
    // "exactly one holder" could pass by resolving nothing.
    expect(EXPORT_ENTRY_POINTS, 'exports map must include ./kernel').toContain('./kernel');
    const kernelNames = exportNamesOf('./kernel');
    expect(kernelNames.length, './kernel must export a non-trivial surface').toBeGreaterThan(40);
    expect(kernelNames, 'a neighbour that must stand').toContain('ExecutionContextSchema');

    expect(kernelNames).toContain('SEED_WRITE_EXECUTION_CONTEXT');
    expect(holdersOf('SEED_WRITE_EXECUTION_CONTEXT')).toEqual(['./kernel']);
  });
});

// ADR-0090 D10 rule 4, as the owner's ruling on objectstack-ai/cloud#3826
// reads it: the server-constructed in-product AI path is a second producer of
// `performedBy`, beside the /mcp OAuth door.
describe('ExecutionContextSchema.performedBy — two producers, one performer each', () => {
  it('CONTROL: an OAuth-door context carrying only clientId parses unchanged', () => {
    const ctx = ExecutionContextSchema.parse({ userId: 'u1', performedBy: { clientId: 'app_1' } });
    expect(ctx.performedBy).toEqual({ clientId: 'app_1' });
  });

  it('keeps the in-product AI keys through a parse instead of stripping them', () => {
    const performedBy = { agentId: 'data_chat', conversationId: 'conv_1', confirmationId: 'pa_1' };
    const ctx = ExecutionContextSchema.parse({ userId: 'u1', performedBy });
    expect(ctx.performedBy).toEqual(performedBy);
    expect(ctx.userId).toBe('u1');
  });

  it('accepts an in-product AI write that needed no confirmation', () => {
    const res = ExecutionContextSchema.safeParse({ userId: 'u1', performedBy: { agentId: 'data_chat', conversationId: 'conv_1' } });
    expect(res.success).toBe(true);
  });

  it('[#40904] keeps an agent run\'s runId beside agentId through a parse, with no conversation', () => {
    const performedBy = { agentId: 'ticket_triage', runId: 'run_1' };
    const ctx = ExecutionContextSchema.parse({ userId: 'u1', performedBy });
    expect(ctx.performedBy).toEqual(performedBy);
    expect(ctx.userId).toBe('u1');
  });

  it('[#40904] REJECTS a non-string runId', () => {
    const res = ExecutionContextSchema.safeParse({ userId: 'u1', performedBy: { agentId: 'ticket_triage', runId: 7 } });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(['performedBy', 'runId']);
  });

  it('REJECTS a performedBy naming no performer, as it did when clientId was required', () => {
    for (const performedBy of [{}, { conversationId: 'conv_1' }, { confirmationId: 'pa_1' }, { runId: 'run_1' }]) {
      const res = ExecutionContextSchema.safeParse({ userId: 'u1', performedBy });
      expect(res.success, JSON.stringify(performedBy)).toBe(false);
      expect(res.error?.issues[0]?.path).toEqual(['performedBy']);
    }
  });

  it('REJECTS a non-string performer key', () => {
    const res = ExecutionContextSchema.safeParse({ performedBy: { agentId: 7 } });
    expect(res.success).toBe(false);
  });

  it('names both producers in the published description, and keeps it server-constructed', () => {
    const description = ExecutionContextSchema.shape.performedBy.description ?? '';
    expect(description).toContain('/mcp OAuth door');
    expect(description).toContain('in-product AI path');
    expect(description).toContain('Server-constructed only, never client-supplied');
    expect(description).toContain('never becomes the authorization subject');
    expect(description).not.toMatch(/Set only at the \/mcp OAuth door/);
  });

  it('[#40904] agentId\'s published text covers a run that is not a conversation', () => {
    const agentId = ExecutionContextSchema.shape.performedBy.unwrap().shape.agentId.description ?? '';
    expect(agentId).toContain('agent run');
    expect(agentId).not.toContain('the agent the chat runs as');
  });
});
