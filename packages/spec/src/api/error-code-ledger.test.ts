// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { StandardErrorCode } from './errors.zod';
import {
  ERROR_CODE_LEDGER,
  REGISTERED_ERROR_CODES,
  ErrorCode,
  STANDARD_SYNONYM_WAIVERS,
  StandardSynonymWaiverSchema,
  standardSynonymOf,
  standardSynonymViolations,
  type StandardSynonymWaiver,
} from './error-code-ledger.zod';
import { RECYCLE_BIN_RESTORE_REFUSAL_CODES } from '../data/recycle-bin.zod';

/**
 * Ledger admission rules (ADR-0112 D3). These are the invariants that make a
 * registered code a catalogued one rather than an invented string — keep them
 * in sync with the registration instructions in `error-code-ledger.ts`.
 */
describe('ERROR_CODE_LEDGER', () => {
  const entries = Object.entries(ERROR_CODE_LEDGER);

  it('every registered code is SCREAMING_SNAKE', () => {
    for (const [pkg, codes] of entries) {
      for (const code of codes) {
        expect(code, `${pkg} → ${code}`).toMatch(/^[A-Z][A-Z0-9_]*$/);
      }
    }
  });

  it('no package registers the same code twice', () => {
    for (const [pkg, codes] of entries) {
      expect(new Set(codes).size, `duplicate code in ${pkg}`).toBe(codes.length);
    }
  });

  it('no registered code shadows the standard catalog', () => {
    const standard = new Set<string>(StandardErrorCode.options);
    for (const [pkg, codes] of entries) {
      for (const code of codes) {
        expect(standard.has(code), `${pkg} → ${code} is already a StandardErrorCode`).toBe(false);
      }
    }
  });

  it('owner keys are package names', () => {
    for (const [pkg] of entries) {
      expect(pkg).toMatch(/^@objectstack\/[a-z0-9-]+$/);
    }
  });

  it('REGISTERED_ERROR_CODES is the deduped, sorted union', () => {
    const union = [...new Set(entries.flatMap(([, codes]) => [...codes]))].sort();
    expect([...REGISTERED_ERROR_CODES]).toEqual(union);
  });

  it('no registered code is an unwaived semantic synonym of a standard member', () => {
    // The ledger header's "use the standard catalog instead of registering a
    // synonym" was prose only, and four synonyms accumulated under it without
    // anyone deciding to allow them. This is its mechanical form (option C,
    // adjudicated 2026-08-12): a synonym registers only with a recorded
    // STANDARD_SYNONYM_WAIVERS entry naming the member it shadows.
    expect(standardSynonymViolations(ERROR_CODE_LEDGER, STANDARD_SYNONYM_WAIVERS)).toEqual([]);
  });
});

describe('standard-synonym detection (ruled: refused unless waived)', () => {
  it('flags the grandfathered synonyms, each against the member it shadows', () => {
    expect(standardSynonymOf('CONFLICT')).toBe('RESOURCE_CONFLICT');
    expect(standardSynonymOf('NOT_FOUND')).toBe('RESOURCE_NOT_FOUND');
    expect(standardSynonymOf('FORBIDDEN')).toBe('PERMISSION_DENIED');
    expect(standardSynonymOf('INTERNAL')).toBe('INTERNAL_ERROR');
    // Surfaced by the detector beyond the four #8211 named — same class
    // (401 reason phrase), grandfathered by the same rationale.
    expect(standardSynonymOf('UNAUTHORIZED')).toBe('UNAUTHENTICATED');
  });

  it('does not flag domain-prefixed or catalog-uncovered codes', () => {
    // A domain prefix carries a token no standard member has — exactly the
    // shape the registration instructions endorse.
    expect(standardSynonymOf('FORM_NOT_FOUND')).toBeUndefined();
    expect(standardSynonymOf('ATTACHMENT_DOWNLOAD_DENIED')).toBeUndefined();
    // 413 is deliberately judged against the explicit HttpStatusErrorCodeMap,
    // never the bucket fallback: no standard member covers its condition, so
    // its reason phrase is a legitimate registration, not a synonym.
    expect(standardSynonymOf('PAYLOAD_TOO_LARGE')).toBeUndefined();
    // Near-misses stay admitted: FAILED is not a token of VALIDATION_ERROR.
    expect(standardSynonymOf('VALIDATION_FAILED')).toBeUndefined();
    expect(standardSynonymOf('UNSUPPORTED')).toBeUndefined();
  });

  it('REJECTS a newly-introduced synonym of a standard member — both prongs', () => {
    // The hard constraint this card adopted from review: a detector that only
    // passes on today's tree is the exact failure mode the prose rule already
    // had. Prove the SAME function that gates the real ledger goes red when a
    // new synonym lands, once per detection prong.
    // Prong 1 — reason-phrase alias (429 → RATE_LIMIT_EXCEEDED):
    const withReasonPhrase = {
      ...ERROR_CODE_LEDGER,
      '@objectstack/rest': [...ERROR_CODE_LEDGER['@objectstack/rest'], 'TOO_MANY_REQUESTS'],
    };
    expect(standardSynonymViolations(withReasonPhrase, STANDARD_SYNONYM_WAIVERS)).toEqual([
      { package: '@objectstack/rest', code: 'TOO_MANY_REQUESTS', shadows: 'RATE_LIMIT_EXCEEDED' },
    ]);
    // Prong 2 — token subset (RATE_LIMIT ⊆ RATE_LIMIT_EXCEEDED):
    const withTokenSubset = {
      ...ERROR_CODE_LEDGER,
      '@objectstack/core': [...ERROR_CODE_LEDGER['@objectstack/core'], 'RATE_LIMIT'],
    };
    expect(standardSynonymViolations(withTokenSubset, STANDARD_SYNONYM_WAIVERS)).toEqual([
      { package: '@objectstack/core', code: 'RATE_LIMIT', shadows: 'RATE_LIMIT_EXCEEDED' },
    ]);
  });

  it('a waiver admits exactly the (code, shadows) pair it records', () => {
    const withNew = {
      ...ERROR_CODE_LEDGER,
      '@objectstack/rest': [...ERROR_CODE_LEDGER['@objectstack/rest'], 'TOO_MANY_REQUESTS'],
    };
    const rightWaiver: StandardSynonymWaiver = {
      code: 'TOO_MANY_REQUESTS',
      shadows: 'RATE_LIMIT_EXCEEDED',
      reason: 'test fixture: recorded reason',
    };
    expect(standardSynonymViolations(withNew, [...STANDARD_SYNONYM_WAIVERS, rightWaiver]))
      .toEqual([]);
    // A waiver naming the WRONG member does not admit the code — the recorded
    // reason must be about the member actually shadowed.
    const wrongWaiver: StandardSynonymWaiver = {
      code: 'TOO_MANY_REQUESTS',
      shadows: 'QUOTA_EXCEEDED',
      reason: 'test fixture: wrong member on purpose',
    };
    expect(standardSynonymViolations(withNew, [...STANDARD_SYNONYM_WAIVERS, wrongWaiver]))
      .toHaveLength(1);
  });

  it('every waiver is well-formed, still registered, and names the member the detector derives', () => {
    const seen = new Set<string>();
    for (const waiver of STANDARD_SYNONYM_WAIVERS) {
      const parsed = StandardSynonymWaiverSchema.safeParse(waiver);
      expect(parsed.success, `${waiver.code} waiver parses`).toBe(true);
      expect(seen.has(waiver.code), `duplicate waiver for ${waiver.code}`).toBe(false);
      seen.add(waiver.code);
      // Stale-waiver guard: a waiver for a code no longer registered, or one
      // the detector no longer flags as a synonym of exactly the member it
      // names, is dead weight — it must come out with the condition it waived.
      expect(REGISTERED_ERROR_CODES, `${waiver.code} is still registered`).toContain(waiver.code);
      expect(standardSynonymOf(waiver.code), `${waiver.code} shadows`).toBe(waiver.shadows);
    }
  });

  it('dropping a waiver reddens the gate for every package registering that code', () => {
    // Reverse direction, asserted rather than hand-run: the grandfather
    // entries are load-bearing, not decorative.
    const withoutForbidden = STANDARD_SYNONYM_WAIVERS.filter((w) => w.code !== 'FORBIDDEN');
    const violations = standardSynonymViolations(ERROR_CODE_LEDGER, withoutForbidden);
    expect(violations.map((v) => v.package).sort()).toEqual([
      // cloud-connection joined with #13353's provenance row for the same
      // pre-existing wire value (the marketplace-install plugin-route 403) —
      // the waiver admits the (code, shadows) pair, so a new emitter listing
      // widens this reverse pin, never the waiver table.
      '@objectstack/cloud-connection',
      '@objectstack/plugin-approvals',
      '@objectstack/plugin-sharing',
      '@objectstack/rest',
    ]);
    expect(new Set(violations.map((v) => v.code))).toEqual(new Set(['FORBIDDEN']));
    expect(new Set(violations.map((v) => v.shadows))).toEqual(new Set(['PERMISSION_DENIED']));
  });
});

describe('ErrorCode (standard ∪ registered)', () => {
  it('accepts standard-catalog members', () => {
    expect(ErrorCode.parse('VALIDATION_ERROR')).toBe('VALIDATION_ERROR');
    expect(ErrorCode.parse('PERMISSION_DENIED')).toBe('PERMISSION_DENIED');
    expect(ErrorCode.parse('METHOD_NOT_ALLOWED')).toBe('METHOD_NOT_ALLOWED');
  });

  it('accepts registered extension codes', () => {
    expect(ErrorCode.parse('AUTH_REQUIRED')).toBe('AUTH_REQUIRED');
    expect(ErrorCode.parse('ATTACHMENT_DOWNLOAD_DENIED')).toBe('ATTACHMENT_DOWNLOAD_DENIED');
    expect(ErrorCode.parse('VALIDATION_FAILED')).toBe('VALIDATION_FAILED');
    expect(ErrorCode.parse('ROUTE_NOT_FOUND')).toBe('ROUTE_NOT_FOUND');
  });

  it('accepts the dispatcher-gate batch, each under its measured owning package', () => {
    // The seven codes the dispatcher-vocabulary gate's first derivation
    // reported as "merely unregistered" — live producer, real wire, no ledger
    // row (option B of the 2026-08-12 ruling, delivered as a gate;
    // `scripts/check-dispatcher-error-vocabulary.mjs` re-derives the set on
    // every CI run). Owning packages per #7504 provenance: the package whose
    // source stamps the code.
    const batch: Record<string, keyof typeof ERROR_CODE_LEDGER> = {
      FLOW_FAILED: '@objectstack/runtime',
      QUERY_OBJECT_MISMATCH: '@objectstack/metadata-protocol',
      ERR_AUTONUMBER_COLLISION: '@objectstack/objectql',
      ERR_TRANSACTION_UNSUPPORTED: '@objectstack/objectql',
      ERR_CROSS_DATASOURCE_TRANSACTION_WRITE: '@objectstack/objectql',
      ERR_HOOK_TARGET_REBIND: '@objectstack/objectql',
      FIELD_VISIBILITY_UNRESOLVED: '@objectstack/rest',
    };
    for (const [code, owner] of Object.entries(batch)) {
      expect(ErrorCode.parse(code)).toBe(code);
      expect(ERROR_CODE_LEDGER[owner], `${code} registered under ${owner}`).toContain(code);
      // None re-spells a standard member — registered plainly, no waiver.
      expect(standardSynonymOf(code), `${code} needs no waiver`).toBeUndefined();
    }
    // Deliberately NOT registered, and the absence is load-bearing:
    // STORAGE_FAILURE is producer-less (a row would be unemittable from
    // birth — the retired-code class the ledger header documents), and
    // DUPLICATE is the pinned witness of the sandbox-authored `error.code`
    // limb (#9106) — registering it would delete the only evidence that limb
    // is open.
    expect(() => ErrorCode.parse('STORAGE_FAILURE')).toThrow();
    expect(() => ErrorCode.parse('DUPLICATE')).toThrow();
  });

  it('accepts the definition-level input-schema refusal code (ruled non-retryable: a never-dispatched exit)', () => {
    // The ruled contract half of #10025's Option B (maintainer, 2026-08-20):
    // the definition-level input-schema refusal is a never-dispatched exit
    // with its own code. Registered AHEAD of its producer, deliberately — the
    // #10413 → #10576 split shape: the services half (`execute()`'s catch
    // short-circuit) is #10025's, blocked on this registration, and asserts
    // this exact string by value — so the value is pinned here by value too.
    expect(ErrorCode.parse('FLOW_INPUT_SCHEMA_INVALID')).toBe('FLOW_INPUT_SCHEMA_INVALID');
    expect(ERROR_CODE_LEDGER['@objectstack/runtime']).toContain('FLOW_INPUT_SCHEMA_INVALID');
    // Not a synonym of any standard member (FLOW is a token no member
    // carries) — registered plainly, no waiver recorded or needed.
    expect(standardSynonymOf('FLOW_INPUT_SCHEMA_INVALID')).toBeUndefined();
  });

  it('accepts the invitation role cap refusal codes, registered ahead of their plugin-auth producer', () => {
    // #24082 is the spec half of #23945's split: the cap's three refusals are
    // a bare `FORBIDDEN` today, so a client cannot tell them apart. #23945
    // stamps them and asserts these exact strings by value — pinned here too.
    for (const code of ['INVITE_ROLE_ABOVE_ISSUER', 'INVITE_ISSUER_MEMBER_ONLY', 'INVITE_ISSUER_UNVERIFIED']) {
      expect(ErrorCode.parse(code)).toBe(code);
      expect(ERROR_CODE_LEDGER['@objectstack/plugin-auth'], `${code} registered under plugin-auth`).toContain(code);
      // INVITE is a token no standard member carries — no waiver needed.
      expect(standardSynonymOf(code), `${code} needs no waiver`).toBeUndefined();
    }
  });

  it('accepts the organization and placement hook refusal codes, registered ahead of their plugin-auth producer', () => {
    // #24254 is the spec half of #24243's split: four of plugin-auth's eight
    // code-less hook refusals get a new row; the other four answer a standard
    // member and need none. #24243 stamps them and asserts these exact strings
    // by value — pinned here too.
    for (const code of [
      'INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE',
      'INVITE_PLACEMENT_UNSUPPORTED',
      'ORGANIZATION_CREATION_DISABLED',
      'ORGANIZATION_SLUG_LOCKED_BY_ACTIVE_ENVIRONMENTS',
    ]) {
      expect(ErrorCode.parse(code)).toBe(code);
      expect(ERROR_CODE_LEDGER['@objectstack/plugin-auth'], `${code} registered under plugin-auth`).toContain(code);
      // INVITE and ORGANIZATION are tokens no standard member carries — no waiver needed.
      expect(standardSynonymOf(code), `${code} needs no waiver`).toBeUndefined();
    }
  });

  it('accepts the recycle bin\'s restore refusal codes, registered ahead of their objectql producer', () => {
    // ADR-0148 D2: #30235 is the spec half; the engine's restore (#30237)
    // stamps them and asserts these exact strings by value — pinned here too,
    // and held equal to the spec's one spelling of them.
    const codes = Object.values(RECYCLE_BIN_RESTORE_REFUSAL_CODES);
    expect(codes).toEqual([
      'RESTORE_UNIQUE_VALUE_TAKEN',
      'RESTORE_PARENT_PURGED',
      'RESTORE_PACKAGE_UNINSTALLED',
      'RESTORE_PARENT_IN_RECYCLE_BIN',
      'RESTORE_APPROVAL_CANCELLED',
    ]);
    for (const code of codes) {
      expect(ErrorCode.parse(code)).toBe(code);
      expect(ERROR_CODE_LEDGER['@objectstack/objectql'], `${code} registered under objectql`).toContain(code);
      // RESTORE is a token no standard member carries — no waiver needed.
      expect(standardSynonymOf(code), `${code} needs no waiver`).toBeUndefined();
    }
  });

  it('accepts the delegated-administration gate\'s scope-violation code, as its own meaning', () => {
    // #26189 (ruling on #26059, Q3 child 3): a delegated admin's refusal that
    // describes the caller's own scope answers 403 with this code, so a client
    // can show the reason while `PERMISSION_DENIED` stays opaque. plugin-security
    // stamps it and asserts the string by value — pinned here too.
    const code = 'DELEGATION_SCOPE_VIOLATION';
    expect(ErrorCode.parse(code)).toBe(code);
    expect(ERROR_CODE_LEDGER['@objectstack/plugin-security'], `${code} registered under plugin-security`).toContain(code);
    // DELEGATION, SCOPE and VIOLATION are tokens no standard member carries:
    // not a synonym of PERMISSION_DENIED, and no waiver.
    expect(standardSynonymOf(code), `${code} needs no waiver`).toBeUndefined();
    expect(STANDARD_SYNONYM_WAIVERS.map((w) => w.code)).not.toContain(code);
  });

  it('accepts the protocol-19 boot refusal\'s code under the runtime, as its own meaning (door: none)', () => {
    // ADR-0159 D7, ruling 7303149461: `os serve` refuses a database whose
    // protocol-19 switch is not recorded. `@objectstack/runtime`'s
    // `FormTypeSwitchBootRefusal` stamps it and its kernel suite asserts this
    // exact string by value — pinned here too. Thrown at boot, before any
    // socket opens: registered on the "door or no door" rule, like the v18
    // organization-ownership refusal beside it.
    const code = 'FORM_TYPE_SWITCH_REQUIRED';
    expect(ErrorCode.parse(code)).toBe(code);
    expect(ERROR_CODE_LEDGER['@objectstack/runtime'], `${code} registered under runtime`).toContain(code);
    expect(REGISTERED_ERROR_CODES).toContain(code);
    // FORM, TYPE and SWITCH are tokens no standard member carries: not a
    // synonym of any standard code, and no waiver.
    expect(standardSynonymOf(code), `${code} needs no waiver`).toBeUndefined();
    expect(STANDARD_SYNONYM_WAIVERS.map((w) => w.code)).not.toContain(code);
    // Not a re-spelling of the v18 refusal: both stay registered, each its own act.
    expect(ERROR_CODE_LEDGER['@objectstack/runtime']).toContain('ORGANIZATION_OWNERSHIP_MIGRATION_REQUIRED');
  });

  it('accepts the package disable door\'s dependent-validation-rule refusal code, registered ahead of its runtime producer', () => {
    // ADR-0141 Open item 4, ruling A on #30379: the disable door answers 409
    // while an enabled package's validation rule reads a field the package
    // adds through `objectExtensions`. The door's scan (#30379) stamps it and
    // asserts this exact string by value — pinned here too.
    const code = 'PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE';
    expect(ErrorCode.parse(code)).toBe(code);
    expect(ERROR_CODE_LEDGER['@objectstack/runtime'], `${code} registered under runtime`).toContain(code);
    expect(REGISTERED_ERROR_CODES).toContain(code);
    // PACKAGE and DISABLE are tokens no standard member carries: not a synonym
    // of DELETE_RESTRICTED or RESOURCE_CONFLICT, and no waiver.
    expect(standardSynonymOf(code), `${code} needs no waiver`).toBeUndefined();
    expect(STANDARD_SYNONYM_WAIVERS.map((w) => w.code)).not.toContain(code);
    // Control leg: the detector still sees the RESTRICTED token, so the
    // `undefined` above is a verdict, not a detector that went blind.
    expect(standardSynonymOf('RESTRICTED_DELETE')).toBe('DELETE_RESTRICTED');
  });

  it('accepts the nine-code batch — every code that ships in dist, door or no door (ruled: the ledger is the published face)', () => {
    // The #16404 ruling (director seat, decision batch #62, 2026-09-07, option
    // D): the published face is this ledger, so a code that ships in `dist` is
    // registered whether or not an HTTP door can answer with it. The nine
    // measured unregistered on #16449's tree, each under the package that
    // stamps it: the cross-package ownership refusal, the seven `defineStack`
    // refusals and `PluginSchema`'s `ui` required-key issue code.
    const batch: Record<string, keyof typeof ERROR_CODE_LEDGER> = {
      OBJECT_OWNERSHIP_CONFLICT: '@objectstack/objectql',
      PLUGIN_UI_REQUIRED_KEY_MISSING: '@objectstack/spec',
      STACK_CAPABILITY_UNKNOWN: '@objectstack/spec',
      STACK_CROSS_REFERENCE_INVALID: '@objectstack/spec',
      STACK_NAMESPACE_PREFIX_INVALID: '@objectstack/spec',
      STACK_SCHEMA_INVALID: '@objectstack/spec',
      STACK_SINGLE_APP_VIOLATION: '@objectstack/spec',
      STACK_TRIGGER_CAPABILITY_REQUIRED: '@objectstack/spec',
    };
    for (const [code, owner] of Object.entries(batch)) {
      expect(ErrorCode.parse(code)).toBe(code);
      expect(ERROR_CODE_LEDGER[owner], `${code} registered under ${owner}`).toContain(code);
      // Domain-prefixed, none re-spells a standard member — registered plainly, no waiver.
      expect(standardSynonymOf(code), `${code} needs no waiver`).toBeUndefined();
    }
    // The card's ninth, `NAMESPACE_CONFLICT`, was already a row (commit 92b5d7f00) — the
    // one doored code of the batch, whose wire already carries it.
    expect(ERROR_CODE_LEDGER['@objectstack/objectql']).toContain('NAMESPACE_CONFLICT');
  });

  it('lists the plugin-security class-field stamps under their stamping package', () => {
    // Provenance, not identity: each of these codes was already registered by
    // another package, and `@objectstack/plugin-security` stamps it too, as a
    // class field (`readonly code = '…'`) — the spelling the provenance gate
    // declares itself blind to, so this suite is what holds the rows.
    const stamps: Record<string, keyof typeof ERROR_CODE_LEDGER> = {
      NOT_OVERRIDABLE: '@objectstack/metadata-protocol', // PackagedPermissionSet{Locked,ProvenanceUnknown}Error, 403
    };
    for (const [code, firstOwner] of Object.entries(stamps)) {
      expect(ERROR_CODE_LEDGER['@objectstack/plugin-security'], `${code} listed under plugin-security`)
        .toContain(code);
      expect(ERROR_CODE_LEDGER[firstOwner], `${code} still listed under ${firstOwner}`).toContain(code);
      expect(ErrorCode.parse(code)).toBe(code);
    }
    // The fact the exempting comment in `packaged-permission-set-lock.ts` had
    // backwards: NOT_OVERRIDABLE is an extension code, not a standard member —
    // so "no ledger entry is minted" never followed. Control leg: the same
    // membership test answers true for a standard member.
    const standard = new Set<string>(StandardErrorCode.options);
    expect(standard.has('NOT_OVERRIDABLE')).toBe(false);
    expect(standard.has('PERMISSION_DENIED')).toBe(true);
  });

  it('rejects unregistered, lowercase, and numeric codes', () => {
    expect(() => ErrorCode.parse('TOTALLY_MADE_UP_CODE')).toThrow();
    expect(() => ErrorCode.parse('validation_error')).toThrow(); // pre-ADR-0112 dialect
    expect(() => ErrorCode.parse(400)).toThrow();                // pre-#3842 dispatcher shape
    expect(() => ErrorCode.parse('')).toThrow();
  });

  it('rejects a retired code with no producer left (the ledger header "Retiring a code" class)', () => {
    // OVERLAY_PERSISTENCE_FAILED (#5264 deleted its only producer, #5783
    // unregistered it): the FIRST ground of the header's "Retiring a code"
    // section — and since #16404 the only ground left, because the second
    // one ("host boot matching is not wire vocabulary", the ground #8035
    // unregistered MONGODB_MULTI_TENANT_UNSUPPORTED on) is superseded by the
    // "door or no door" rule. A code with no producer anywhere in
    // `packages/**` source is a row promising a code no response can carry,
    // and the wire vocabulary must refuse it.
    expect(() => ErrorCode.parse('OVERLAY_PERSISTENCE_FAILED')).toThrow();
    expect(REGISTERED_ERROR_CODES).not.toContain('OVERLAY_PERSISTENCE_FAILED');
    // MONGODB_MULTI_TENANT_UNSUPPORTED (#47615 deleted the driver package, its
    // only producer), and the owner key with it.
    expect(() => ErrorCode.parse('MONGODB_MULTI_TENANT_UNSUPPORTED')).toThrow();
    expect(REGISTERED_ERROR_CODES).not.toContain('MONGODB_MULTI_TENANT_UNSUPPORTED');
    expect(Object.keys(ERROR_CODE_LEDGER)).not.toContain('@objectstack/driver-mongodb');
    // MEMORY_MULTI_TENANT_UNSUPPORTED, the same way (#47616). That package's
    // other row, UNIQUE_VIOLATION, keeps the producers that remain.
    expect(() => ErrorCode.parse('MEMORY_MULTI_TENANT_UNSUPPORTED')).toThrow();
    expect(REGISTERED_ERROR_CODES).not.toContain('MEMORY_MULTI_TENANT_UNSUPPORTED');
    expect(Object.keys(ERROR_CODE_LEDGER)).not.toContain('@objectstack/driver-memory');
    expect(ErrorCode.parse('UNIQUE_VIOLATION')).toBe('UNIQUE_VIOLATION');
  });

  it('accepts the twelve remaining door:none codes, each under its stamping package (ruled: the ledger is the published face)', () => {
    // The rest of the #16404 class after #16449: every `boot-refusal` row
    // `dispatcher-error-vocabulary.ts` still carried, each measured in its
    // package's built `dist/index.js` and absent from the union before this
    // batch. Registration widens the face only — none reaches an HTTP door on
    // this tree, so no wire body changes; the rows ratcheted out with it.
    const batch: Record<string, keyof typeof ERROR_CODE_LEDGER> = {
      INVALID_ARTIFACT_PACKAGES: '@objectstack/core',
      INVALID_ARTIFACT_PACKAGE_ENTRY: '@objectstack/core',
      DUPLICATE_ARTIFACT_PACKAGE: '@objectstack/core',
      NO_SUCH_RUN: '@objectstack/core',
      PLAN_CHANGED: '@objectstack/core',
      PREFLIGHT_FAILED: '@objectstack/core',
      NOT_COMPENSABLE: '@objectstack/core',
      SERVICE_NOT_REGISTERED: '@objectstack/core',
      PLUGIN_CONTRACT_VIOLATION: '@objectstack/core',
      MIXED_ARTIFACT_COLLECTION_SHAPE: '@objectstack/runtime',
      DUPLICATE_ARTIFACT_OBJECT_NAME: '@objectstack/objectql',
      WALLED_MEMBERSHIP_POLICY_UNDECLARED: '@objectstack/organizations',
    };
    expect(Object.keys(batch)).toHaveLength(12);
    for (const [code, owner] of Object.entries(batch)) {
      expect(ErrorCode.parse(code)).toBe(code);
      expect(ERROR_CODE_LEDGER[owner], `${code} registered under ${owner}`).toContain(code);
      // None re-spells a standard member — registered plainly, no waiver.
      expect(standardSynonymOf(code), `${code} needs no waiver`).toBeUndefined();
    }
    // `@objectstack/organizations` is a new owner key, the package's first
    // registration.
    expect(Object.keys(ERROR_CODE_LEDGER)).toContain('@objectstack/organizations');
    // The control that lets this pin fail in the other direction: a code
    // registered by nobody is still refused. `MULTI_TENANT_UNSUPPORTED` was the
    // NAME of the two deleted drivers' constants, never a code either stamped.
    expect(() => ErrorCode.parse('MULTI_TENANT_UNSUPPORTED')).toThrow();
    expect(REGISTERED_ERROR_CODES).not.toContain('MULTI_TENANT_UNSUPPORTED');
  });
});
