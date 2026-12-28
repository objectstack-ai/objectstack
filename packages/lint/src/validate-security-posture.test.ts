// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D7] Security-posture linter — one failing fixture per rule (the
 * ADR's own acceptance bar: "each lint rule has a fixture that fails without
 * it"), plus the clean-stack fixture that must stay silent.
 */

import { readFileSync } from 'node:fs';

import { describe, it, expect } from 'vitest';
import { ObjectStackSchema } from '@objectstack/spec';
import { FieldSchema, ObjectSchema } from '@objectstack/spec/data';
import { ObjectPermissionSchema, PermissionSetSchema } from '@objectstack/spec/security';
import {
  SECURITY_FLS_UNQUALIFIED_KEY,
  SECURITY_FLS_UNKNOWN_FIELD,
  validateSecurityPosture as validateSecurityPostureUnrecorded,
  validateSecurityRoleWord,
  SECURITY_OWD_UNSET,
  SECURITY_OWD_ALIAS,
  SECURITY_PRIVATE_NO_READABLE_OWNER,
  SECURITY_WILDCARD_VAMA,
  SECURITY_ANCHOR_HIGH_PRIVILEGE,
  SECURITY_ROLE_WORD,
  SECURITY_BOOK_AUDIENCE_UNKNOWN_SET,
  SECURITY_PRIVATE_NO_READSCOPE,
  SECURITY_COMPANY_SCOPE_NO_COMPANY,
  SECURITY_MASTER_DETAIL_UNGRANTED,
  SECURITY_GRANT_EXPIRED_AT_AUTHORING,
  SECURITY_DELEGATION_MISSING_REASON,
  SECURITY_CBP_NO_RELATION,
  SECURITY_CBP_AMBIGUOUS_RELATION,
  SECURITY_MODIFY_ALL_DELETE_WITHHELD,
  SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN,
  SECURITY_UPDATE_POLICY_NO_CHECK,
  SECURITY_CBP_MASTER_REFERENCE_HIDDEN,
  SECURITY_CROSS_SET_FIELD_REOPEN,
} from './validate-security-posture.js';
import { withPlainReads } from './subject-reads.test-util.js';
import { lintDataModel } from './data-model-rules.js';
import { explainRule } from './rule-explanations.js';
import { AUTHORING_COMMANDS, runAuthoringRules, splitBySeverity } from './authoring-rules.js';

// [#22161] Each finding of the rule ids this file's rule shortened is one
// verdict sentence; the reasoning it used to carry is the id's `os explain`
// entry. Every call below records what it fired, and the last case in this
// file holds each recorded verdict of those ids to one line of at most 200
// characters — so the pin covers every firing variant this suite exercises,
// not a chosen few. Run the whole file: that case reads what the cases above
// fired.
const SHORTENED_RULE_IDS: readonly string[] = [
  SECURITY_CBP_AMBIGUOUS_RELATION,
  SECURITY_FLS_UNKNOWN_FIELD,
  SECURITY_CBP_NO_RELATION,
  SECURITY_MASTER_DETAIL_UNGRANTED,
  SECURITY_OWD_ALIAS,
  SECURITY_DELEGATION_MISSING_REASON,
];
const firedShortened: Array<{ rule: string; message: string }> = [];
// [#22161] Slice 13: the rule ids whose `fix:` line this file shortened. The
// last block in this file holds every one it fired to one line.
const ONE_LINE_FIX_IDS: readonly string[] = [
  SECURITY_CBP_AMBIGUOUS_RELATION,
  SECURITY_MASTER_DETAIL_UNGRANTED,
  SECURITY_CBP_NO_RELATION,
  SECURITY_FLS_UNKNOWN_FIELD,
  SECURITY_WILDCARD_VAMA,
];
const firedFix: Array<{ rule: string; message: string; hint: string }> = [];
const validateSecurityPosture: typeof validateSecurityPostureUnrecorded = (...args) => {
  const findings = validateSecurityPostureUnrecorded(...args);
  for (const f of findings) {
    if (SHORTENED_RULE_IDS.includes(f.rule)) firedShortened.push(f);
    if (ONE_LINE_FIX_IDS.includes(f.rule)) firedFix.push(f);
  }
  return findings;
};

const rulesOf = (stack: Record<string, unknown>) =>
  validateSecurityPosture(stack).map((f) => f.rule);

describe('validateSecurityPosture (ADR-0090 D7)', () => {
  it('clean stack produces no findings', () => {
    const findings = validateSecurityPosture({
      objects: [
        { name: 'leave_request', label: 'Leave Request', sharingModel: 'private', fields: { title: { name: 'title', label: 'Title' } } },
        // [#7503] This fixture used to declare `controlled_by_parent` with NO
        // fields at all — i.e. the clean-stack fixture of the security linter
        // was itself an instance of the defect `security-controlled-by-parent-
        // no-relation` now reports (runtime: 422 on write, deny on read). It is
        // a detail object, so it is given the master_detail it always implied.
        {
          name: 'leave_item', label: 'Leave Item', sharingModel: 'controlled_by_parent',
          fields: { request: { name: 'request', type: 'master_detail', reference: 'leave_request', required: true } },
        },
        { name: 'sys_internal', label: 'Internal' }, // system prefix — exempt from OWD rules
      ],
      permissions: [
        {
          name: 'hr_user',
          label: 'HR User',
          objects: {
            leave_request: { allowRead: true, allowCreate: true, readScope: 'unit' },
            // The detail now carries a master_detail (above), so it needs its
            // own object-level CRUD grant or `security-master-detail-ungranted`
            // fires — gate ① is never derived from the master (ADR-0055).
            leave_item: { allowRead: true, allowCreate: true },
          },
        },
      ],
      positions: [{ name: 'hr_specialist', label: 'HR Specialist' }],
    });
    expect(findings).toEqual([]);
  });

  // ── Rule: security-owd-unset (origin: objectui#2348 incident) ────────
  it('errors on a custom object with no sharingModel — the leave_request shape', () => {
    const findings = validateSecurityPosture({
      objects: [{ name: 'leave_request', label: 'Leave Request' }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: SECURITY_OWD_UNSET,
      where: 'object "leave_request"',
    });
    expect(findings[0].hint).toContain("'private'");
  });

  // [#22161] One verdict line, one fix line; the reasoning (fail-closed is the
  // runtime's half, declaring is the author's, and the incident shape) is the
  // rule's explanation, which `os explain security-owd-unset` prints and the
  // CLI's `rule:` line names (pinned in packages/cli, where the line is drawn).
  it('prints as a verdict line and a fix line; the reasoning is the explanation', () => {
    const [finding] = validateSecurityPosture({ objects: [{ name: 'leave_request', label: 'Leave Request' }] });
    expect(finding.message).toBe(
      "custom object declares no sharingModel (OWD); the runtime falls back to 'private', " +
        'but the baseline must be an authored decision',
    );
    expect(finding.hint).toBe(
      "declare sharingModel: 'private' (owner + shares; recommended), 'public_read', " +
        "'public_read_write', or 'controlled_by_parent' (master-detail children)",
    );
    for (const line of [finding.message, finding.hint]) expect(line).not.toContain('\n');
    // The location is the finding's `where`, never restated in the verdict.
    expect(finding.message).not.toContain('leave_request');

    const explanation = explainRule(SECURITY_OWD_UNSET);
    expect(explanation?.rule).toBe(SECURITY_OWD_UNSET);
    expect(explanation?.covers).toBe('why the baseline must be declared');
    const text = explanation!.paragraphs.join('\n');
    expect(text).toContain('ADR-0090 D1');
    expect(text).toContain("read and edit every other user's records");
    // [#27472] The writable-external exception to the 'private' recommendation, and the rule it defers to.
    expect(text).toContain('external.writable: true');
    expect(text).toContain('os explain security-external-owner-unmapped');
    expect(text).toContain("is told to declare 'public_read' instead");
    expect(finding.message).not.toContain('incident');
  });

  // [ADR-0153 D4] A pulled copy has no person owner, so 'private' — the
  // general recommendation — would hide every row a sharing rule does not
  // grant. The fix-it for a synced object recommends a model that does not.
  it("a synced object's fix-it recommends 'public_read', and names the sharing rule 'private' needs", () => {
    const [finding, ...rest] = validateSecurityPosture({
      objects: [{ name: 'erp_order_copy', label: 'ERP order copy', managedBy: 'synced' }],
    });
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ severity: 'error', rule: SECURITY_OWD_UNSET, where: 'object "erp_order_copy"' });
    expect(finding.hint).toMatch(/^declare sharingModel: 'public_read' \(/);
    expect(finding.hint).not.toContain("'private'");
    expect(finding.hint).not.toContain('\n');
    // one with an owner_id field of its own may be private, with a sharing rule
    const [owned] = validateSecurityPosture({
      objects: [{ name: 'erp_order_copy', label: 'ERP order copy', managedBy: 'synced', fields: OWNER_FIELD }],
    });
    expect(owned.hint).toMatch(/^declare sharingModel: 'public_read' \(recommended:/);
    expect(owned.hint).toContain('a sharing rule that grants read');
    expect(owned.hint).not.toContain("'private' (owner + shares; recommended)");
    // twin: the same object unmanaged keeps the general recommendation
    const [plain] = validateSecurityPosture({ objects: [{ name: 'erp_order_copy', label: 'ERP order copy' }] });
    expect(plain.hint).toContain("'private' (owner + shares; recommended)");
    // and a synced object that declares its model is not flagged
    expect(rulesOf({ objects: [{ name: 'erp_order_copy', managedBy: 'synced', sharingModel: 'public_read' }] })).toEqual([]);
  });

  // ── Rule: security-private-no-readable-owner (ADR-0117 D1) ───────────
  // A private object needs an owner the platform can read.
  const OWNER_FIELD = { owner_id: { type: 'lookup', label: 'Owner', reference: 'sys_user' } };
  const unitOwned = (extra: Record<string, unknown> = {}) => ({ name: 'crm_asset', label: 'Asset', ownership: 'business_unit', ...extra });

  it('errors on a private object owned by a business unit, and names what to choose instead', () => {
    const [finding, ...rest] = validateSecurityPosture({ objects: [unitOwned({ sharingModel: 'private' })] });
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      severity: 'error',
      rule: SECURITY_PRIVATE_NO_READABLE_OWNER,
      where: 'object "crm_asset"',
      path: 'objects[0].sharingModel',
    });
    expect(finding.message).toContain('a private object needs an owner the platform can read');
    for (const choice of ["ownership: 'user'", "'public_read'", "'public_read_write'", "'controlled_by_parent'"]) {
      expect(finding.hint).toContain(choice);
    }
    for (const line of [finding.message, finding.hint]) expect(line).not.toContain('\n');
    expect(explainRule(SECURITY_PRIVATE_NO_READABLE_OWNER)?.rule).toBe(SECURITY_PRIVATE_NO_READABLE_OWNER);
  });

  it('the pair is judged on every object that declares it, a system one and one with an owner_id field included', () => {
    for (const object of [unitOwned({ name: 'sys_asset', isSystem: true, sharingModel: 'private' }), unitOwned({ sharingModel: 'private', fields: OWNER_FIELD })]) {
      expect(rulesOf({ objects: [object] })).toEqual([SECURITY_PRIVATE_NO_READABLE_OWNER]);
    }
  });

  it.each([
    ['public_read, owned by a unit', unitOwned({ sharingModel: 'public_read' })],
    ['public_read_write, owned by a unit', unitOwned({ sharingModel: 'public_read_write' })],
    ['private, owned by a user', unitOwned({ sharingModel: 'private', ownership: 'user' })],
    ['private, ownership not declared', { name: 'crm_asset', label: 'Asset', sharingModel: 'private' }],
    ['private, ownership none, with an owner_id field of its own', unitOwned({ sharingModel: 'private', ownership: 'none', fields: OWNER_FIELD })],
    ['public_read, ownership none', unitOwned({ sharingModel: 'public_read', ownership: 'none' })],
    ['public_read_write, ownership org', unitOwned({ sharingModel: 'public_read_write', ownership: 'org' })],
    ['private, ownership none, a platform object', unitOwned({ name: 'sys_asset', isSystem: true, sharingModel: 'private', ownership: 'none' })],
  ])('says nothing for %s', (_label, object) => {
    expect(rulesOf({ objects: [object] })).toEqual([]);
  });

  // Each of these takes no `owner_id` from the platform and declares none.
  it.each([
    ['ownership org', unitOwned({ ownership: 'org' }), "ownership: 'user'"],
    ['ownership none', unitOwned({ ownership: 'none' }), "ownership: 'user'"],
    ['managedBy synced', { name: 'crm_asset', label: 'Asset', managedBy: 'synced' }, "'owner_id' field of its own"],
    ['managedBy config', { name: 'crm_asset', label: 'Asset', managedBy: 'config' }, "'owner_id' field of its own"],
    ['systemFields false', { name: 'crm_asset', label: 'Asset', systemFields: false }, "'owner_id' field of its own"],
  ])('errors on a private object without an owner (%s), once, with the way out', (_label, object, wayOut) => {
    const [finding, ...rest] = validateSecurityPosture({
      objects: [{ ...object, sharingModel: 'private' }],
      // a plain read grant adds no second finding about "records they own"
      permissions: [{ name: 'crm_reader', label: 'Reader', objects: { crm_asset: { allowRead: true } } }],
    });
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ severity: 'error', rule: SECURITY_PRIVATE_NO_READABLE_OWNER, path: 'objects[0].sharingModel' });
    expect(finding.message).toContain('whose records have no owner');
    expect(finding.hint).toContain(wayOut);
    expect(finding.hint).toContain("'public_read'");
    // and with no sharingModel, 'private' is not recommended
    const [unset, ...others] = validateSecurityPosture({ objects: [object] });
    expect(others).toEqual([]);
    expect(unset.rule).toBe(SECURITY_OWD_UNSET);
    expect(unset.hint).not.toContain("'private' (owner + shares; recommended)");
  });

  it("a unit-owned object with no sharingModel is one finding, whose fix-it offers 'private' only with ownership 'user'", () => {
    const [finding, ...rest] = validateSecurityPosture({ objects: [unitOwned()] });
    expect(rest).toEqual([]);
    expect(finding.rule).toBe(SECURITY_OWD_UNSET);
    expect(finding.hint).toContain("sharingModel: 'private' together with ownership: 'user'");
    expect(finding.hint).not.toContain('recommended');
    // each model the fix-it offers beside this ownership is clean when taken
    for (const sharingModel of ['public_read', 'public_read_write']) {
      expect(rulesOf({ objects: [unitOwned({ sharingModel })] })).toEqual([]);
    }
  });

  it('does not flag system objects for unset OWD', () => {
    expect(rulesOf({ objects: [{ name: 'sys_thing' }, { name: 'custom', isSystem: true }] })).toEqual([]);
  });

  // Was: "honors sharingModel nested under security.*". There is no such
  // envelope and there never was — `ObjectSchema` declares the OWD dials flat
  // and is strict, so `objects[].security` is REFUSED by name, not stripped.
  // The fallback that test pinned could not run for any stack an author can
  // ship; all it did was advertise an authorization surface that does not
  // exist (#5017). Schema evidence: the "undeclared keys are the schema's job"
  // block at the end of this file.
  it('does not read an OWD nested under a `security` envelope — no such key', () => {
    expect(
      rulesOf({ objects: [{ name: 'ok_obj', security: { sharingModel: 'private' } }] }),
    ).toEqual([SECURITY_OWD_UNSET]);
  });

  // ── Rule: security-owd-alias (ADR-0090 D4) ───────────────────────────
  it('errors with a fix-it on retired alias values', () => {
    const findings = validateSecurityPosture({
      objects: [{ name: 'a', sharingModel: 'read' }, { name: 'b', sharingModel: 'read_write' }],
    });
    expect(findings.map((f) => f.rule)).toEqual([SECURITY_OWD_ALIAS, SECURITY_OWD_ALIAS]);
    expect(findings[0].hint).toContain("'public_read'");
    expect(findings[1].hint).toContain("'public_read_write'");
  });

  it('errors on unknown OWD values (runtime fails closed to private)', () => {
    const findings = validateSecurityPosture({ objects: [{ name: 'a', sharingModel: 'everyone' }] });
    expect(findings[0].rule).toBe(SECURITY_OWD_ALIAS);
    expect(findings[0].message).toContain("fails CLOSED to 'private'");
  });

  // `security-external-wider-than-internal` left with its key (#23268): the
  // `obj` receiver's key list in the reads-are-declared table below pins that
  // this linter reads no `externalSharingModel`.

  // ── Rule: security-wildcard-vama (ADR-0066) ─────────────────────────
  it("errors on a '*' wildcard carrying viewAll/modifyAll in an authored set", () => {
    const findings = validateSecurityPosture({
      permissions: [
        { name: 'sneaky_admin', objects: { '*': { allowRead: true, viewAllRecords: true } } },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(SECURITY_WILDCARD_VAMA);
  });

  // ── Rule: security-modify-all-delete-withheld (#25575) ───────────────
  it('errors on allowDelete: false beside modifyAllRecords: true, at the allowDelete path', () => {
    const findings = validateSecurityPosture({
      permissions: [
        {
          name: 'buyer',
          objects: { srm_material: { allowRead: true, allowEdit: true, allowDelete: false, modifyAllRecords: true } },
        },
      ],
    });
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [SECURITY_MODIFY_ALL_DELETE_WITHHELD, 'error', 'permissions[0].objects.srm_material.allowDelete'],
    ]);
  });

  it('does not fire where the false is enforced, or where delete is not withheld', () => {
    expect(rulesOf({
      permissions: [{
        name: 'clerk',
        objects: {
          a: { allowEdit: true, allowDelete: false },
          b: { allowEdit: true, allowDelete: false, viewAllRecords: true },
          c: { allowEdit: true, allowDelete: true, modifyAllRecords: true },
          d: { allowEdit: true, modifyAllRecords: true },
        },
      }],
    })).toEqual([]);
  });

  it('never sees the pair on a parsed door: the schema refuses it first', () => {
    // The arm exists for the unparsed doors (`os lint` on a raw config, a
    // direct call); on the parsed ones the schema is the gate.
    const r = PermissionSetSchema.safeParse({
      name: 'buyer',
      objects: { srm_material: { allowEdit: true, allowDelete: false, modifyAllRecords: true } },
    });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path.join('.'))).toEqual(['objects.srm_material.allowDelete']);
  });

  it("tolerates a plain '*' read wildcard without VAMA", () => {
    expect(
      rulesOf({ permissions: [{ name: 'reader', objects: { '*': { allowRead: true } } }] }),
    ).toEqual([]);
  });

  // ── Rule: security-fls-unqualified-key (permission-zoo audit) ───────
  it('errors on a bare FLS key — the runtime evaluator silently ignores it', () => {
    const findings = validateSecurityPosture({
      permissions: [
        {
          name: 'contrib',
          objects: { crm_opportunity: { allowRead: true, allowEdit: true } },
          fields: { cost_internal: { readable: true, editable: false } },
        },
      ],
    }).filter((f) => f.rule === SECURITY_FLS_UNQUALIFIED_KEY);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toMatch(/silently IGNORED/);
    expect(findings[0].hint).toMatch(/crm_opportunity\.cost_internal/);
  });

  it('accepts object-qualified FLS keys', () => {
    expect(
      rulesOf({
        permissions: [
          {
            name: 'contrib',
            objects: { crm_opportunity: { allowRead: true } },
            fields: { 'crm_opportunity.cost_internal': { readable: false, editable: false } },
          },
        ],
      }),
    ).toEqual([]);
  });

  // ── Rule: security-fls-unknown-field (#16108) ───────────────────────
  //
  // The card's pair, both directions, on one object and one set: an FLS key
  // that is object-qualified and names a REAL field passes; the same key
  // naming a field the object does not declare reds. Before this rule the two
  // were indistinguishable — both exit 0 — which is the fail-OPEN the rule
  // closes: a mask that can never match leaves the field readable to every
  // holder of the set, and nothing said so at author time or at runtime.
  const ACCOUNT = {
    name: 'crm_account',
    label: 'Account',
    sharingModel: 'public_read',
    fields: { description: { type: 'text', label: 'Description' } },
  } as const;

  const flsStack = (key: string, perm: Record<string, boolean> = { readable: false, editable: false }) => ({
    objects: [ACCOUNT],
    permissions: [
      { name: 'sales_rep', label: 'Sales Rep', objects: { crm_account: { allowRead: true } }, fields: { [key]: perm } },
    ],
  });

  it('errors on a qualified key naming a field the object does not declare — the mask never enforces', () => {
    const findings = validateSecurityPosture(flsStack('crm_account.description_nope')).filter(
      (f) => f.rule === SECURITY_FLS_UNKNOWN_FIELD,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('permissions[0].fields["crm_account.description_nope"]');
    // The message must name BOTH halves: what the author did wrong, and what
    // it costs. "unknown field" alone would read as a typo notice on a key
    // that is in fact an unenforced security control.
    expect(findings[0].message).toContain("crm_account.description_nope");
    expect(findings[0].message).toContain("declares no field 'description_nope'");
    // [#22161] The cost, in the one-line verdict. HOW the runtime resolves the
    // key — and that the field stays as readable and editable as the object
    // grant leaves it — is `os explain security-fls-unknown-field`.
    expect(findings[0].message).toContain('the masking it declares never enforces');
    // And the hint must be actionable: the fields that DO exist.
    expect(findings[0].hint).toContain('description');
  });

  it('accepts a qualified key naming a real field — the other direction of the same pair', () => {
    expect(rulesOf(flsStack('crm_account.description'))).toEqual([]);
  });

  // The control stays in its own lane: two rules, two ids, two messages. A
  // widening of `security-fls-unqualified-key` would have collapsed them.
  it('the unqualified spelling still reds under security-fls-unqualified-key ONLY', () => {
    const rules = rulesOf(flsStack('description'));
    expect(rules).toEqual([SECURITY_FLS_UNQUALIFIED_KEY]);
    expect(rules).not.toContain(SECURITY_FLS_UNKNOWN_FIELD);
  });

  // ── [#23549] An EMPTY object part ('.description') is an unqualified key ──
  //
  // It names no object, so the evaluator's `key.startsWith(`${objectName}.`)`
  // can never match it: no object name is empty (`ObjectSchema.name` is
  // `/^[a-z_][a-z0-9_]*$/`). Both rules used to pass it — the rule above
  // skipped every key containing a '.', and the unknown-field rule read the
  // empty head as another package's object (skip 1) — so the mask was stored
  // and never enforced. Owned by the rule above, whose id, consequence and
  // remedy all fit; the unknown-field rule skips it, so one key earns one
  // finding.
  it('an empty object part reds under security-fls-unqualified-key ONLY, naming the <object>.<field> form', () => {
    const findings = validateSecurityPosture(flsStack('.description'));
    expect(findings.map((f) => f.rule)).toEqual([SECURITY_FLS_UNQUALIFIED_KEY]);
    const [finding] = findings;
    expect(finding.severity).toBe('error');
    expect(finding.path).toBe('permissions[0].fields[".description"]');
    // The card's acceptance: the prescription names the qualified form, and
    // its example is a key the rules accept (the remainder kept as the field).
    expect(finding.message).toContain("its object part (before the first '.') is empty");
    expect(finding.hint).toContain("'<object>.<field>'");
    expect(finding.hint).toContain("'crm_opportunity.description'");
  });

  // Every edge of the shape, with the controls on either side of it, in one
  // run: each key earns exactly the ids listed — never two findings for one
  // defect, and never none for an unmatchable key this stack can judge.
  it.each([
    // The empty object part, in each spelling the split can produce.
    ['.description', [SECURITY_FLS_UNQUALIFIED_KEY]],
    ['.', [SECURITY_FLS_UNQUALIFIED_KEY]],
    ['..description', [SECURITY_FLS_UNQUALIFIED_KEY]],
    ['.description.x', [SECURITY_FLS_UNQUALIFIED_KEY]],
    // Controls, unchanged: the bare key, the empty and the dangling remainder
    // on an in-stack object, another package's object, and a real field.
    ['description', [SECURITY_FLS_UNQUALIFIED_KEY]],
    ['crm_account.', [SECURITY_FLS_UNKNOWN_FIELD]],
    ['crm_account.description.x', [SECURITY_FLS_UNKNOWN_FIELD]],
    ['no_such_object.x', []],
    ['no_such_object.', []],
    ['crm_account.description', []],
  ] as const)('the FLS key %j earns exactly %j', (key, rules) => {
    expect(rulesOf(flsStack(key))).toEqual(rules);
  });

  it('an empty object part whose remainder is no plain field name gets the form, not a broken example', () => {
    // `'crm_opportunity.'` or `'crm_opportunity..x'` would be a key the
    // unknown-field rule refuses in turn — a remedy an author (or an agent)
    // follows literally must not lead to the next refusal.
    for (const key of ['.', '..description', '.description.x']) {
      const [finding] = validateSecurityPosture(flsStack(key));
      expect(finding.rule, key).toBe(SECURITY_FLS_UNQUALIFIED_KEY);
      expect(finding.hint, key).toContain("'<object>.<field>'");
      expect(finding.hint, key).not.toContain('crm_opportunity.');
    }
  });

  // ── Negative controls: an implementation that always fires passes every
  //    positive above, so these are what make the positives readings.
  it('an all-qualified, all-real permission set emits NOTHING new', () => {
    expect(
      rulesOf({
        objects: [
          {
            ...ACCOUNT,
            fields: {
              description: { type: 'text', label: 'Description' },
              revenue: { type: 'number', label: 'Revenue' },
            },
          },
        ],
        permissions: [
          {
            name: 'sales_rep',
            label: 'Sales Rep',
            objects: { crm_account: { allowRead: true } },
            fields: {
              'crm_account.description': { readable: true, editable: true },
              'crm_account.revenue': { readable: false, editable: false },
            },
          },
        ],
      }),
    ).toEqual([]);
  });

  it('an object with NO fields at all does not throw, and is not judged', () => {
    // Skip 2: an object declaring no readable field map (ADR-0015 `external`,
    // an introspected datasource) resolves its columns at runtime, so the
    // linter cannot answer and must not guess. Both spellings of "no fields".
    for (const fields of [undefined, {}]) {
      const stack = {
        objects: [{ name: 'crm_account', label: 'Account', sharingModel: 'public_read', ...(fields ? { fields } : {}) }],
        permissions: [
          { name: 'ps', label: 'PS', objects: {}, fields: { 'crm_account.whatever': { readable: false } } },
        ],
      };
      expect(() => validateSecurityPosture(stack)).not.toThrow();
      expect(rulesOf(stack)).toEqual([]);
    }
  });

  it('skip 1: an object this stack does not define is never judged', () => {
    // The set may legitimately mask a field of an object another installed
    // package ships — the same silence `security-book-audience-unknown-set`
    // keeps for a set it cannot see.
    expect(
      rulesOf({
        objects: [ACCOUNT],
        permissions: [
          { name: 'ps', label: 'PS', objects: {}, fields: { 'not_in_this_stack.anything': { readable: false } } },
        ],
      }),
    ).toEqual([]);
  });

  it('skip 3: a registry-injected system column resolves, and is not a finding', () => {
    // `created_at` appears in no authored `fields` and is real at runtime.
    // Flagging it would be the false finding ADR-0072 D1 refuses — measured
    // against a nonsense sibling in the same run, so the zero is a reading.
    expect(rulesOf(flsStack('crm_account.created_at', { readable: true }))).toEqual([]);
    expect(rulesOf(flsStack('crm_account.created_at_nope', { readable: true }))).toEqual([
      SECURITY_FLS_UNKNOWN_FIELD,
    ]);
  });

  it('mirrors the evaluator on a multi-dot key: FLS addresses columns, never joins', () => {
    // `getFieldPermissions` strips only the object prefix and looks the WHOLE
    // remainder up as a column, so `crm_account.owner.name` asks for a column
    // literally named `owner.name` and matches nothing. Resolving it as a
    // relationship hop here would have been a fail-open divergence from the
    // gate this rule mirrors.
    const findings = validateSecurityPosture({
      objects: [
        {
          ...ACCOUNT,
          fields: {
            description: { type: 'text', label: 'Description' },
            owner: { type: 'lookup', label: 'Owner', reference: 'sys_user' },
          },
        },
        { name: 'sys_user', label: 'User', isSystem: true, fields: { name: { type: 'text', label: 'Name' } } },
      ],
      permissions: [
        { name: 'ps', label: 'PS', objects: {}, fields: { 'crm_account.owner.name': { readable: false } } },
      ],
    }).filter((f) => f.rule === SECURITY_FLS_UNKNOWN_FIELD);
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain("declares no field 'owner.name'");
  });

  it('reports the EMPTY remainder — a truncated key masks nothing either', () => {
    // ⚠️ This was skipped by an earlier revision with a comment claiming the
    // schema owned the shape. It does not: `PermissionSetSchema.fields` is
    // `z.record(z.string(), FieldPermissionSchema)` with a bare string key —
    // pinned below against the LIVE schema, so the premise cannot rot silently
    // — and this rule is the only reader of those keys in the package. The key
    // passes `startsWith('crm_account.')` at runtime and resolves to the empty
    // column name, so it is the identical fail open.
    const findings = validateSecurityPosture(flsStack('crm_account.')).filter(
      (f) => f.rule === SECURITY_FLS_UNKNOWN_FIELD,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('permissions[0].fields["crm_account."]');
    expect(findings[0].message).toMatch(/names NO field/);
    // The consequence half is the same sentence the dangling case carries — an
    // author must be told what it costs, not merely that the key is malformed.
    expect(findings[0].message).toContain('the masking it declares never enforces');
    // ⛔ And it must not read as the dangling-field message: there is no field
    // name to quote, so the wrong branch would render `declares no field ''`.
    expect(findings[0].message).not.toContain("declares no field");
  });

  it('the empty-remainder premise: the schema really does NOT constrain the key', () => {
    // The control that keeps the test above honest. If a future revision adds a
    // key regex or a refine to `PermissionSetSchema.fields`, this pin goes red
    // and the rule's justification is re-opened deliberately, instead of the
    // rule quietly becoming a second opinion on the schema (Prime Directive
    // #12). Read off the LIVE schema, with a control that the read is not
    // vacuous.
    const fieldsSchema = PermissionSetSchema.shape.fields;
    expect(fieldsSchema, 'PermissionSetSchema must declare `fields` at all').toBeDefined();
    // A bare-string key accepts the truncated spelling: the schema parses it.
    const parsed = PermissionSetSchema.safeParse({
      name: 'ps',
      label: 'PS',
      objects: {},
      fields: { 'crm_account.': { readable: false, editable: false } },
    });
    expect(parsed.success, 'the schema ACCEPTS a truncated FLS key — so this rule is its only reader').toBe(true);
    // Control: the same shape with a key the schema also accepts, proving the
    // `true` above is not a blanket accept-anything reading of `safeParse`.
    expect(
      PermissionSetSchema.safeParse({ name: 'ps', label: 'PS', objects: {}, notADeclaredKey: 1 }).success,
      'control — the schema is not accepting everything',
    ).toBe(false);
  });

  it('skip 1 still holds for a truncated key naming an unknown object', () => {
    // The deliberate non-widening: `'no_such_object.'` is unmatchable too, but
    // judging it would mean judging a key whose OBJECT half this stack cannot
    // resolve — another package may declare `no_such_object`. Named here so the
    // silence is a decision on record, not an oversight, and measured against
    // a firing control in the same run. (An EMPTY object half is not this
    // case: no package can declare it, and `security-fls-unqualified-key`
    // reports it — #23549.)
    expect(
      rulesOf({
        objects: [ACCOUNT],
        permissions: [{ name: 'ps', label: 'PS', objects: {}, fields: { 'no_such_object.': { readable: false } } }],
      }),
    ).toEqual([]);
    expect(
      rulesOf({
        objects: [ACCOUNT],
        permissions: [{ name: 'ps', label: 'PS', objects: {}, fields: { 'crm_account.': { readable: false } } }],
      }),
    ).toEqual([SECURITY_FLS_UNKNOWN_FIELD]);
  });

  it('reports every dangling key, and only the dangling ones', () => {
    const findings = validateSecurityPosture({
      objects: [ACCOUNT],
      permissions: [
        {
          name: 'ps',
          label: 'PS',
          objects: {},
          fields: {
            'crm_account.description': { readable: true },
            'crm_account.gone_one': { readable: false },
            'crm_account.gone_two': { readable: false },
          },
        },
      ],
    }).filter((f) => f.rule === SECURITY_FLS_UNKNOWN_FIELD);
    expect(findings.map((f) => f.path)).toEqual([
      'permissions[0].fields["crm_account.gone_one"]',
      'permissions[0].fields["crm_account.gone_two"]',
    ]);
  });

  // ── Rule: security-anchor-high-privilege (ADR-0090 D5/D9) ───────────
  it('errors when an isDefault (everyone-suggested) set carries high-privilege bits', () => {
    const findings = validateSecurityPosture({
      permissions: [
        {
          name: 'app_default',
          isDefault: true,
          objects: { invoice: { allowRead: true, allowDelete: true } },
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(SECURITY_ANCHOR_HIGH_PRIVILEGE);
    expect(findings[0].message).toContain('everyone');
  });

  it.each(['allowDelete', 'manageRecycleBin'])('errors when an isDefault set carries %s, a delete, purge or transfer class grant (ADR-0090 D5)', (grant) => {
    const findings = validateSecurityPosture({
      permissions: [{ name: 'app_default', isDefault: true, objects: { invoice: { allowRead: true, [grant]: true } } }],
    });
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[SECURITY_ANCHOR_HIGH_PRIVILEGE, 'error']]);
    expect(findings[0].message).toContain("delete/purge/transfer on 'invoice'");
  });

  it('accepts a low-privilege isDefault set', () => {
    expect(
      rulesOf({
        permissions: [
          { name: 'app_default', isDefault: true, objects: { invoice: { allowRead: true, allowCreate: true, allowEdit: true } } },
        ],
      }),
    ).toEqual([]);
  });

  // ── [#18535] …and the ADR-0090 D5 half of that rule: 「平台系统权限;带
  // package provenance 的应用声明 capability 令牌不计」. The predicate has taken
  // an `AnchorBindingContext` since PR #17811; this rule passes the stack's own
  // `capabilities:` declarations into it, which is what makes an app's
  // "every employee holds this" set authorable at all. Three cases, because a
  // single one of them is satisfied by both a correct rule and a rule that
  // stopped judging `systemPermissions` altogether.
  it('accepts an isDefault set whose systemPermissions token THIS stack declares (ADR-0090 D5)', () => {
    expect(
      rulesOf({
        capabilities: [{ name: 'crm.export_pipeline', label: 'Export Pipeline' }],
        permissions: [
          {
            name: 'app_default',
            isDefault: true,
            systemPermissions: ['crm.export_pipeline'],
            objects: { invoice: { allowRead: true } },
          },
        ],
      }),
    ).toEqual([]);
  });

  it('still errors on an UNDECLARED systemPermissions token — the control for the case above', () => {
    const findings = validateSecurityPosture({
      // A real declaration list, naming a DIFFERENT capability: this pins that
      // membership is what excuses a token, never the mere presence of a
      // `capabilities:` collection on the stack.
      capabilities: [{ name: 'crm.export_pipeline', label: 'Export Pipeline' }],
      permissions: [
        {
          name: 'app_default',
          isDefault: true,
          systemPermissions: ['crm.settle_ledger'],
          objects: { invoice: { allowRead: true } },
        },
      ],
    }).filter((f) => f.rule === SECURITY_ANCHOR_HIGH_PRIVILEGE);
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('system permissions');
  });

  it('still errors on a PLATFORM capability even when the stack declares a capability of that name', () => {
    // The platform floor, applied inside the predicate: declaring
    // `manage_users` must not launder it past the anchor gate. Keeping this
    // case beside the two above is what stops the lint and the runtime gate
    // from drifting — both read the same `PLATFORM_CAPABILITY_NAMES`.
    const findings = validateSecurityPosture({
      capabilities: [{ name: 'manage_users', label: 'Not Yours' }],
      permissions: [
        {
          name: 'app_default',
          isDefault: true,
          systemPermissions: ['manage_users'],
          objects: { invoice: { allowRead: true } },
        },
      ],
    }).filter((f) => f.rule === SECURITY_ANCHOR_HIGH_PRIVILEGE);
    expect(findings).toHaveLength(1);
  });

  // ── Rule: security-role-word (ADR-0090 D3) ──────────────────────────
  // [#8310] Its own function (and registry entry) since the rest of the block
  // crossed the runtime publish surface — same file, same rule id, same
  // findings; see `validateSecurityRoleWord`'s docblock for the #7220 reason.
  it('errors on "role" in identifiers and labels across kinds', () => {
    const findings = validateSecurityRoleWord({
      objects: [
        {
          name: 'user_role', // identifier token
          sharingModel: 'private',
          fields: { role_name: { name: 'role_name', label: 'Role Name' } },
        },
      ],
      permissions: [{ name: 'role_manager', label: 'Role Manager' }],
      positions: [{ name: 'sales_rep', label: 'Sales Role' }], // label word
    });
    const roleFindings = findings.filter((f) => f.rule === SECURITY_ROLE_WORD);
    // object name, field name, permission set name, position label
    expect(roleFindings).toHaveLength(4);
    expect(roleFindings.every((f) => f.severity === 'error')).toBe(true);
  });

  it('does not flag words merely containing the letters (payroll, controlled)', () => {
    expect(
      validateSecurityRoleWord({
        objects: [
          { name: 'payroll_run', label: 'Payroll — Controlled Rollout', sharingModel: 'private' },
        ],
      }),
    ).toEqual([]);
  });

  it('skips system objects (better-auth sys_member.role is the documented exception)', () => {
    expect(
      validateSecurityRoleWord({ objects: [{ name: 'sys_member', fields: { role: { name: 'role', label: 'Role' } } }] }),
    ).toEqual([]);
  });

  // ── The field-group surface (#18306) ────────────────────────────────
  // The gap this closed was the #7220 shape one grain finer than the one
  // `validateSecurityRoleWord`'s own split exists to avoid: the field label
  // below is refused, so the group HEADING above it has to be refused too, or
  // the author renames the field and the heading keeps the word. The pair is
  // asserted together, in one stack, because apart they are two passing tests
  // that say nothing about the thing that was wrong.
  it('refuses the reserved word on a field-group heading, beside the field it heads', () => {
    const findings = validateSecurityRoleWord({
      objects: [
        {
          name: 'showcase_contact',
          label: 'Contact',
          sharingModel: 'private',
          fields: { duty: { name: 'duty', label: 'Role Of Record', group: 'assignment' } },
          fieldGroups: [{ key: 'assignment', label: 'Account & Role' }],
        },
      ],
    });
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].fields.duty.label',
      'objects[0].fieldGroups[0].label',
    ]);
    expect(findings.every((f) => f.severity === 'error' && f.rule === SECURITY_ROLE_WORD)).toBe(true);
  });

  it('refuses the reserved token in a field-group KEY, and names `key` (not `name`) in the fix-it', () => {
    // `ObjectFieldGroupSchema` spells the identifier `key` and REJECTS `name`
    // as an alias, so a message naming `name` would point the author at a key
    // the schema refuses.
    const findings = validateSecurityRoleWord({
      objects: [
        {
          name: 'showcase_contact',
          sharingModel: 'private',
          fieldGroups: [{ key: 'role_info', label: 'Assignment' }],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: SECURITY_ROLE_WORD,
      path: 'objects[0].fieldGroups[0].key',
      where: 'field group "showcase_contact.role_info"',
    });
    expect(findings[0]!.message).toContain('field group key "role_info"');
    expect(findings[0]!.message).not.toContain('field group name');
  });

  it('stays silent on a field group with no reserved word — the showcase shape', () => {
    // The four groups `examples/app-showcase` authors on `showcase_contact`,
    // plus the near-miss the sibling test pins one grain up (`payroll`).
    expect(
      validateSecurityRoleWord({
        objects: [
          {
            name: 'showcase_contact',
            label: 'Contact',
            sharingModel: 'private',
            fieldGroups: [
              { key: 'contact', label: 'Contact' },
              { key: 'work', label: 'Work' },
              { key: 'status', label: 'Status' },
              { key: 'notes', label: 'Notes' },
              { key: 'payroll', label: 'Payroll — Controlled Rollout' },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  it('exempts a field group on a system object, exactly as it exempts the fields under it', () => {
    // The visit lives INSIDE the `isSystemObject` guard on purpose: a platform
    // object whose fields are exempt cannot have a gated heading above them.
    expect(
      validateSecurityRoleWord({
        objects: [{ name: 'sys_member', fieldGroups: [{ key: 'role_info', label: 'Organization Role' }] }],
      }),
    ).toEqual([]);
  });

  // ── What an `objectExtensions` entry writes onto an object (#31998) ──
  // The service-desk scenario that found this hit the refusal on an object
  // field and moved the same field into an extension, which walked through
  // `validate`, `build` and `verify`. Each case below asks the extension door
  // and the owner door the same question and expects the same answer, located
  // at the entry the author wrote.
  describe('[#31998] an objectExtensions entry is judged as the owner door judges', () => {
    const roleSelect = { type: 'select', label: 'Group Function', options: [{ value: 'l1', label: 'Tier 1' }] };

    it('refuses an extension field NAMED with the reserved token, at the entry, with the owner door\'s message', () => {
      const viaExtension = validateSecurityRoleWord({
        objectExtensions: [{ extend: 'sd_agent', fields: { role: roleSelect } }],
      });
      expect(viaExtension).toHaveLength(1);
      expect(viaExtension[0]).toMatchObject({
        severity: 'error',
        rule: SECURITY_ROLE_WORD,
        where: 'field "sd_agent.role"',
        path: 'objectExtensions[0].fields.role.name',
      });
      // Same field on the owner's own `fields`: one rule, one message.
      const viaOwner = validateSecurityRoleWord({
        objects: [{ name: 'sd_agent', sharingModel: 'private', fields: { role: roleSelect } }],
      });
      expect(viaOwner.map((f) => [f.where, f.message, f.hint])).toEqual(
        viaExtension.map((f) => [f.where, f.message, f.hint]),
      );
      expect(viaOwner[0]!.path).toBe('objects[0].fields.role.name');
    });

    it('refuses an extension field LABELLED with the reserved word, at its label', () => {
      const findings = validateSecurityRoleWord({
        objectExtensions: [{ extend: 'sd_agent', fields: { group_function: { type: 'text', label: 'Support Role' } } }],
      });
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [SECURITY_ROLE_WORD, 'error', 'objectExtensions[0].fields.group_function.label'],
      ]);
      expect(findings[0]!.message).toBe('field label "Support Role" uses the reserved word "role" (ADR-0090 D3).');
    });

    it('reads a packages[] body\'s extensions, as the registry registers them', () => {
      const findings = validateSecurityRoleWord({
        packages: [
          { manifest: { objects: [{ name: 'sd_agent', sharingModel: 'private', fields: { tier: { type: 'text' } } }] } },
          { manifest: { objectExtensions: [{ extend: 'sd_agent', fields: { role: roleSelect } }] } },
        ],
      });
      expect(findings.map((f) => f.path)).toEqual(['packages[1].manifest.objectExtensions[0].fields.role.name']);
      expect(findings[0]!.where).toBe('field "sd_agent.role"');
    });

    it('refuses the extension\'s own `label` and a `fieldPatches` relabel — the two labels it serves', () => {
      const findings = validateSecurityRoleWord({
        objectExtensions: [
          {
            extend: 'crm_account',
            label: 'Account Roles',
            fieldPatches: {
              industry: { label: 'Role In Market' },
              // Option labels stay out: the owner door does not judge them.
              type: { options: { customer: { label: 'Role Player' } } },
            },
          },
        ],
      });
      expect(findings.map((f) => [f.where, f.path])).toEqual([
        ['object "crm_account"', 'objectExtensions[0].label'],
        ['field "crm_account.industry"', 'objectExtensions[0].fieldPatches.industry.label'],
      ]);
      expect(findings.every((f) => f.rule === SECURITY_ROLE_WORD && f.severity === 'error')).toBe(true);
      expect(findings[0]!.message).toBe('object label "Account Roles" uses the reserved word "role" (ADR-0090 D3).');
    });

    it('stays silent on a clean extension — the showcase shape', () => {
      expect(
        validateSecurityRoleWord({
          objectExtensions: [
            {
              extend: 'showcase_account',
              label: 'Account (Success Overlay)',
              pluralLabel: 'Accounts (Success Overlay)',
              fields: {
                loyalty_tier: { type: 'select', label: 'Loyalty Tier', options: [{ value: 'gold', label: 'Gold' }] },
                payroll_code: { type: 'text', label: 'Payroll — Controlled Rollout' },
              },
              fieldPatches: { industry: { label: 'Sector' } },
              priority: 210,
            },
          ],
        }),
      ).toEqual([]);
    });

    it('refuses an extension field on a sys_ object: the exemption covers the platform\'s words, not an app\'s', () => {
      // The owner-side control first, unchanged: the platform's own
      // `sys_member.role` stays exempt.
      expect(
        validateSecurityRoleWord({ objects: [{ name: 'sys_member', fields: { role: { name: 'role', label: 'Role' } } }] }),
      ).toEqual([]);
      const findings = validateSecurityRoleWord({
        objects: [{ name: 'sys_member', fields: { role: { name: 'role', label: 'Role' } } }],
        objectExtensions: [{ extend: 'sys_user', fields: { support_role: { type: 'text', label: 'Desk' } } }],
      });
      expect(findings.map((f) => [f.where, f.path])).toEqual([
        ['field "sys_user.support_role"', 'objectExtensions[0].fields.support_role.name'],
      ]);
    });

    it('judges the owner field and the extension field side by side, each at its own entry', () => {
      const findings = validateSecurityRoleWord({
        objects: [{ name: 'sd_agent', sharingModel: 'private', fields: { role_code: { type: 'text', label: 'Code' } } }],
        objectExtensions: [{ extend: 'sd_agent', fields: { role: roleSelect } }],
      });
      expect(findings.map((f) => f.path)).toEqual([
        'objects[0].fields.role_code.name',
        'objectExtensions[0].fields.role.name',
      ]);
    });

    it('judges only the entry a package\'s later extension of the same target leaves served', () => {
      // One entry per package per target: the registry removes the earlier
      // one, its fields included, so its words are never served.
      const findings = validateSecurityRoleWord({
        objectExtensions: [
          { extend: 'sd_agent', fields: { role: roleSelect } },
          { extend: 'sd_agent', fields: { duty_role: { type: 'text', label: 'Duty' } } },
        ],
      });
      expect(findings.map((f) => f.path)).toEqual(['objectExtensions[1].fields.duty_role.name']);
    });
  });

  // ── Rule: security-company-scope-no-company (warning) ───────────────
  it('warns of the record scope `company` on an object whose records name no company', () => {
    const judge = (object: Record<string, unknown>, scopes: Record<string, unknown>) =>
      validateSecurityPosture({
        objects: [{ name: 'rate', sharingModel: 'public_read', fields: { a: { type: 'text' } }, ...object }],
        permissions: [{ name: 'clerk', objects: { rate: { allowRead: true, allowEdit: true, ...scopes }, elsewhere: { allowRead: true, readScope: 'company' } } }],
      }).filter((f) => f.rule === SECURITY_COMPANY_SCOPE_NO_COMPANY).map(({ severity, path }) => [severity, path]);

    const at = (key: string) => [['warning', `permissions[0].objects.rate.${key}`]];
    for (const ownership of ['org', 'none', 'business_unit']) expect(judge({ ownership }, { readScope: 'company' })).toEqual(at('readScope'));
    expect(judge({ ownership: 'org' }, { readScope: 'org', writeScope: 'company' })).toEqual(at('writeScope'));
    // One finding for both scopes of one object.
    expect(judge({ ownership: 'org' }, { readScope: 'company', writeScope: 'company' })).toEqual(at('readScope'));
    expect(judge({ external: { remoteName: 'r' } }, { readScope: 'company' })).toEqual(at('readScope'));

    expect(judge({}, { readScope: 'company', writeScope: 'company' })).toEqual([]);
    expect(judge({ ownership: 'org' }, { readScope: 'org' })).toEqual([]);
  });

  // ── Rule: security-private-no-readscope (info) ──────────────────────
  it('emits info when a set grants plain read on a private object without depth', () => {
    const findings = validateSecurityPosture({
      objects: [{ name: 'expense', sharingModel: 'private' }],
      permissions: [{ name: 'finance_user', objects: { expense: { allowRead: true } } }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ severity: 'info', rule: SECURITY_PRIVATE_NO_READSCOPE });
  });

  // The hint offers only the scopes this stack can compile: `defineStack`
  // refuses `own_and_reports` / `unit` / `unit_and_below` unless `requires`
  // names `hierarchy-security`, so without that token the hint names the
  // requirement in the same sentence as those scopes instead of offering them
  // bare.
  const noReadscopeHint = (requires?: string[]): string =>
    validateSecurityPosture({
      ...(requires ? { requires } : {}),
      objects: [{ name: 'expense', sharingModel: 'private' }],
      permissions: [{ name: 'finance_user', objects: { expense: { allowRead: true } } }],
    }).find((f) => f.rule === SECURITY_PRIVATE_NO_READSCOPE)?.hint ?? '';

  it('without hierarchy-security, offers company and org, and names the requirement beside the hierarchy scopes', () => {
    const hint = noReadscopeHint();
    const requirementAt = hint.indexOf("requires: ['hierarchy-security']");
    expect(requirementAt).toBeGreaterThan(-1);
    expect(hint).toContain('@objectstack/security-enterprise');
    const firstHierarchyScope = Math.min(
      ...["'own_and_reports'", "'unit'", "'unit_and_below'"].map((s) => {
        const at = hint.indexOf(s);
        expect(at, `${s} is named`).toBeGreaterThan(-1);
        return at;
      }),
    );
    // What the hint offers before any hierarchy scope is what every build enforces…
    expect(hint.slice(0, firstHierarchyScope)).toContain("readScope: 'company' | 'org'");
    // …and no sentence ends between the first hierarchy scope and the requirement.
    expect(hint.slice(firstHierarchyScope, requirementAt)).not.toMatch(/\.\s/);
  });

  it('with hierarchy-security declared, offers every scope and does not name the requirement', () => {
    const hint = noReadscopeHint(['hierarchy-security']);
    for (const scope of ["'own_and_reports'", "'unit'", "'unit_and_below'", "'company'", "'org'"]) expect(hint).toContain(scope);
    expect(hint).not.toContain('security-enterprise');
  });

  it('stays silent when depth or VAMA is declared, or the object is public', () => {
    expect(
      rulesOf({
        objects: [
          { name: 'expense', sharingModel: 'private' },
          { name: 'notice', sharingModel: 'public_read' },
        ],
        permissions: [
          { name: 'a', objects: { expense: { allowRead: true, readScope: 'unit' } } },
          { name: 'b', objects: { expense: { allowRead: true, viewAllRecords: true } } },
          { name: 'c', objects: { notice: { allowRead: true } } },
        ],
      }).filter((r) => r === SECURITY_PRIVATE_NO_READSCOPE),
    ).toEqual([]);
  });
});

// ── Rule: security-master-detail-ungranted (framework#2700) ───────────
describe('validateSecurityPosture · master-detail detail ungranted (framework#2700)', () => {
  const mdOnly = (stack: Record<string, unknown>) =>
    validateSecurityPosture(stack).filter((f) => f.rule === SECURITY_MASTER_DETAIL_UNGRANTED);

  /**
   * A work_order (master, granted) + work_order_item (detail). `childGrant`
   * grants the child in the same set; `extraPermission` appends another set
   * (e.g. an admin wildcard). Omit both → the incident shape: parent granted,
   * child forgotten. The master grant carries readScope so it never trips the
   * separate private-no-readscope info rule.
   */
  const detailStack = (
    childGrant?: Record<string, unknown>,
    opts?: { extraPermission?: Record<string, unknown> },
  ): Record<string, unknown> => ({
    objects: [
      { name: 'work_order', label: 'Work Order', sharingModel: 'private', fields: { name: { name: 'name', label: 'Name' } } },
      {
        name: 'work_order_item',
        label: 'Work Order Item',
        sharingModel: 'controlled_by_parent',
        fields: { order: { name: 'order', type: 'master_detail', reference: 'work_order', required: true } },
      },
    ],
    permissions: [
      {
        name: 'field_tech',
        label: 'Field Tech',
        objects: {
          work_order: { allowRead: true, allowCreate: true, allowEdit: true, readScope: 'unit' },
          ...(childGrant ? { work_order_item: childGrant } : {}),
        },
      },
      ...(opts?.extraPermission ? [opts.extraPermission] : []),
    ],
  });

  it('warns when the child is granted by no permission set — the incident shape', () => {
    const md = mdOnly(detailStack());
    expect(md).toHaveLength(1);
    expect(md[0]).toMatchObject({ severity: 'warning', where: 'object "work_order_item"' });
    expect(md[0].path).toBe('objects[1].fields.order');
    // [#22161] Why object-level CRUD is never derived from the master
    // (ADR-0055 controlled_by_parent) is `os explain security-master-detail-ungranted`.
    expect(md[0].message).toContain('no object-level CRUD grant');
    expect(md[0].message).toContain('403');
    expect(md[0].message).toContain('work_order'); // names the master
    expect(md[0].hint).toContain('permissions[i].objects.work_order_item');
  });

  it.each([
    ['allowRead', { allowRead: true }],
    ['allowCreate', { allowCreate: true }],
    ['allowEdit', { allowEdit: true }],
    ['allowDelete', { allowDelete: true }],
    ['viewAllRecords (VAMA)', { viewAllRecords: true }],
    ['modifyAllRecords (VAMA)', { modifyAllRecords: true }],
  ])('stays silent when the child is granted %s in a set', (_label, grant) => {
    expect(mdOnly(detailStack(grant))).toEqual([]);
  });

  it("stays silent when a package-declared '*' wildcard grant covers every object", () => {
    expect(
      mdOnly(detailStack(undefined, { extraPermission: { name: 'app_admin', objects: { '*': { allowRead: true } } } })),
    ).toEqual([]);
  });

  it('does not fire when the package authors no permission sets (nothing to compare)', () => {
    const { permissions: _drop, ...noPerms } = detailStack();
    expect(mdOnly(noPerms)).toEqual([]);
  });

  it('ignores a non-detail object that is merely ungranted (lookup, not master_detail)', () => {
    expect(
      mdOnly({
        objects: [
          { name: 'work_order', label: 'Work Order', sharingModel: 'private', fields: { name: { name: 'name', label: 'Name' } } },
          { name: 'lonely', label: 'Lonely', sharingModel: 'private', fields: { ref: { name: 'ref', type: 'lookup', reference: 'work_order' } } },
        ],
        permissions: [{ name: 'u', objects: { work_order: { allowRead: true, readScope: 'unit' } } }],
      }),
    ).toEqual([]);
  });

  // [#22212 → #23100] The child the RUNTIME derives access for. #22212 widened
  // this rule to a `controlled_by_parent` object bound through a required
  // lookup, because the runtime resolved its master through one (the third
  // tier). Ruling B retired that tier: such an object has NO master now, the
  // parse and the no-relation error refuse it, and this advisory has nothing
  // to add. The incident-shape control above stays the firing control.
  describe('a controlled_by_parent child bound through a required lookup (#22212, tier retired by #23100)', () => {
    const lookupChild = (fieldOverrides: Record<string, unknown> = {}, childGrant?: Record<string, unknown>) => ({
      objects: [
        { name: 'crm_campaign', label: 'Campaign', sharingModel: 'private', fields: { name: { name: 'name', label: 'Name' } } },
        {
          name: 'crm_campaign_member',
          label: 'Campaign Member',
          sharingModel: 'controlled_by_parent',
          fields: {
            campaign: { name: 'campaign', type: 'lookup', reference: 'crm_campaign', required: true, ...fieldOverrides },
          },
        },
      ],
      permissions: [
        {
          name: 'marketing',
          objects: {
            crm_campaign: { allowRead: true, readScope: 'unit' },
            ...(childGrant ? { crm_campaign_member: childGrant } : {}),
          },
        },
      ],
    });

    it('a REQUIRED lookup resolves no master any more — the no-relation error speaks, not this advisory', () => {
      // Reversed, not deleted: this pinned the advisory FIRING on the
      // lookup-bound child (the HotCRM `crm_campaign_member` shape). With the
      // third tier retired the object is no child at all; what an author meets
      // is the no-relation error, granted or not.
      for (const grant of [undefined, { allowRead: true }]) {
        const findings = validateSecurityPosture(lookupChild({}, grant));
        expect(findings.filter((f) => f.rule === SECURITY_MASTER_DETAIL_UNGRANTED)).toEqual([]);
        expect(findings.map((f) => f.rule)).toContain('security-controlled-by-parent-no-relation');
      }
    });

    it('an OPTIONAL lookup resolves no master — the no-relation error speaks, not this advisory', () => {
      const findings = validateSecurityPosture(lookupChild({ required: false }));
      expect(findings.filter((f) => f.rule === SECURITY_MASTER_DETAIL_UNGRANTED)).toEqual([]);
      expect(findings.map((f) => f.rule)).toContain('security-controlled-by-parent-no-relation');
    });

    it('a required lookup on an object that does not derive its access is still not a detail', () => {
      const stack = lookupChild();
      (stack.objects[1] as Record<string, unknown>).sharingModel = 'private';
      expect(mdOnly(stack)).toEqual([]);
    });

    it('names the master the runtime picks, not the first master_detail declared', () => {
      const stack = lookupChild();
      (stack.objects[1] as Record<string, unknown>).fields = {
        loose: { name: 'loose', type: 'master_detail', reference: 'crm_campaign' },
        owner_campaign: { name: 'owner_campaign', type: 'master_detail', reference: 'crm_campaign', required: true },
      };
      expect(mdOnly(stack).map((f) => f.path)).toEqual(['objects[1].fields.owner_campaign']);
    });
  });

  it('exempts system detail objects (sys_ prefix or isSystem:true)', () => {
    expect(
      mdOnly({
        objects: [
          { name: 'thing', label: 'Thing', sharingModel: 'private', fields: { name: { name: 'name', label: 'Name' } } },
          { name: 'sys_thing_audit', sharingModel: 'controlled_by_parent', fields: { thing: { name: 'thing', type: 'master_detail', reference: 'thing' } } },
          { name: 'thing_internal', isSystem: true, sharingModel: 'controlled_by_parent', fields: { thing: { name: 'thing', type: 'master_detail', reference: 'thing' } } },
        ],
        permissions: [{ name: 'u', objects: { thing: { allowRead: true, readScope: 'unit' } } }],
      }),
    ).toEqual([]);
  });

  it('detects detail objects declared with the array field form', () => {
    const md = mdOnly({
      objects: [
        { name: 'work_order', label: 'Work Order', sharingModel: 'private', fields: [{ name: 'name', label: 'Name' }] },
        { name: 'work_order_item', sharingModel: 'controlled_by_parent', fields: [{ name: 'order', type: 'master_detail', reference: 'work_order', required: true }] },
      ],
      permissions: [{ name: 'u', objects: { work_order: { allowRead: true, readScope: 'unit' } } }],
    });
    expect(md).toHaveLength(1);
    expect(md[0].where).toBe('object "work_order_item"');
  });
});

// ── Rule: security-controlled-by-parent-no-relation (#7503 / #7474 / #23100) ──
//
// ADR-0055 §1, enforced by maintainer ruling B (#23100): a `controlled_by_parent`
// object derives its master from EXACTLY ONE `master_detail` field declared
// `required: true` that names a `reference`, and from nothing else. The rule
// used to mirror a three-step runtime fallback — 1. a required master_detail,
// 2. ANY master_detail, 3. a required lookup — with one silent negative control
// per step. Steps 2 and 3 retired, so their two controls are REVERSED below
// (each now errors) rather than deleted: a fallback put back into the rule,
// the parse or the runtime turns them red.
//
// Every verdict is also held equal to the PARSE's on the same object
// (`ObjectSchema` — `refuseControlledByParentWithoutOneMaster`), because the
// card behind the ruling was precisely three seams answering three different
// questions about one rule.
/** The `ObjectSchema` parse's controlled_by_parent issues on one object, by path. */
function cbpParseIssuePaths(obj: Record<string, unknown>): string[] {
  const parsed = ObjectSchema.safeParse(obj);
  if (parsed.success) return [];
  return parsed.error.issues
    .filter((i) => /declares sharingModel 'controlled_by_parent'/.test(i.message))
    .map((i) => i.path.join('.'));
}

describe('validateSecurityPosture · controlled_by_parent with no relation (#7503)', () => {
  const cbpOnly = (stack: Record<string, unknown>) =>
    validateSecurityPosture(stack).filter((f) => f.rule === SECURITY_CBP_NO_RELATION);

  /** A cbp object carrying exactly the fields under test, plus its master. */
  const cbpStack = (fields: unknown): Record<string, unknown> => ({
    objects: [
      { name: 'work_order', label: 'Work Order', sharingModel: 'private', fields: { name: { name: 'name', label: 'Name' } } },
      { name: 'work_order_item', label: 'Work Order Item', sharingModel: 'controlled_by_parent', fields },
    ],
  });

  // ── POSITIVE CONTROL — the rule must be able to SEE before any silence
  // below is worth believing (a rule wired to nothing is silent on everything).
  it('errors on a controlled_by_parent object with no relation at all', () => {
    const findings = cbpOnly(cbpStack({ note: { name: 'note', type: 'text', label: 'Note' } }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: SECURITY_CBP_NO_RELATION,
      where: 'object "work_order_item"',
      path: 'objects[1].sharingModel',
    });
    expect(findings[0].message).toContain('controlled_by_parent');
    expect(findings[0].message).toContain('422');
    expect(findings[0].hint).toContain('master_detail');
  });

  it('errors when the object declares no fields key whatsoever', () => {
    expect(cbpOnly(cbpStack(undefined))).toHaveLength(1);
  });

  // ── NEGATIVE CONTROL — the one shape that resolves ─────────────────────
  it('stays silent on a REQUIRED master_detail — the one tier ADR-0055 §1 records', () => {
    expect(
      cbpOnly(cbpStack({ order: { name: 'order', type: 'master_detail', reference: 'work_order', required: true } })),
    ).toEqual([]);
  });

  // ── The two RETIRED tiers — reversed pins (#23100 ruling B) ─────────────
  //
  // Step 2 used to be pinned silent here ("ANY master_detail resolves at
  // runtime", with `relationship/master-detail-required` refusing the shape at
  // `error` beside it). The runtime no longer resolves it, so this rule now
  // refuses it too; the data-model rule still speaks as well, and the pair is
  // asserted on one stack so neither can drift unseen.
  it('errors on a NON-required master_detail (the retired second tier) — and the data-model rule still refuses it', () => {
    const stack = cbpStack({ order: { name: 'order', type: 'master_detail', reference: 'work_order' } });
    expect(cbpOnly(stack)).toHaveLength(1);

    const authoring = lintDataModel(stack.objects as any[]).filter(
      (issue) => issue.rule === 'relationship/master-detail-required',
    );
    expect(authoring).toHaveLength(1);
    expect(authoring[0]).toMatchObject({ severity: 'error', path: 'objects[1].fields.order.required' });
  });

  // [#30905 ruling A · ADR-0055 §1 as amended] The only master_detail,
  // declared `required: false`, is the optional master: it resolves.
  it('stays silent on the OPTIONAL master — the only master_detail, declared required: false', () => {
    expect(
      cbpOnly(cbpStack({ order: { name: 'order', type: 'master_detail', reference: 'work_order', required: false } })),
    ).toEqual([]);
    expect(
      cbpOnly(cbpStack([{ name: 'order', type: 'master_detail', reference: 'work_order', required: false }])),
    ).toEqual([]);
  });

  it('errors on two master_details declared required: false — neither is the one master', () => {
    expect(
      cbpOnly(
        cbpStack({
          a: { name: 'a', type: 'master_detail', reference: 'work_order', required: false },
          b: { name: 'b', type: 'master_detail', reference: 'work_order', required: false },
        }),
      ),
    ).toHaveLength(1);
  });

  it('a required master beside a master_detail declared required: false: the required one is the master', () => {
    expect(
      cbpOnly(
        cbpStack({
          order: { name: 'order', type: 'master_detail', reference: 'work_order', required: true },
          other: { name: 'other', type: 'master_detail', reference: 'work_order', required: false },
        }),
      ),
    ).toEqual([]);
  });

  // Step 3 used to be pinned silent here; it is HotCRM's
  // `crm_campaign_member` / `crm_event_attendee` / `crm_article_feedback` shape.
  it('errors on a REQUIRED lookup (the retired third tier)', () => {
    expect(
      cbpOnly(cbpStack({ order: { name: 'order', type: 'lookup', reference: 'work_order', required: true } })),
    ).toHaveLength(1);
  });

  it('errors on an OPTIONAL lookup — it never resolved', () => {
    expect(cbpOnly(cbpStack({ order: { name: 'order', type: 'lookup', reference: 'work_order' } }))).toHaveLength(1);
  });

  // A relation naming no target resolves nothing.
  it.each([
    ['required master_detail', { name: 'order', type: 'master_detail', required: true }],
    ['bare master_detail', { name: 'order', type: 'master_detail' }],
    ['required lookup', { name: 'order', type: 'lookup', required: true }],
  ])('errors when the %s names no reference target', (_label, field) => {
    expect(cbpOnly(cbpStack({ order: field }))).toHaveLength(1);
  });

  it('picks up a later relation when an earlier one names no target', () => {
    expect(
      cbpOnly(
        cbpStack({
          broken: { name: 'broken', type: 'master_detail', required: true },
          order: { name: 'order', type: 'master_detail', reference: 'work_order', required: true },
        }),
      ),
    ).toEqual([]);
  });

  it('detects the defect in the array field form too', () => {
    expect(cbpOnly(cbpStack([{ name: 'note', type: 'text', label: 'Note' }]))).toHaveLength(1);
    expect(
      cbpOnly(cbpStack([{ name: 'order', type: 'master_detail', reference: 'work_order', required: true }])),
    ).toEqual([]);
  });

  // Not scoped to `controlled_by_parent`'s absence of a relation in general:
  // an object with any OTHER sharing model owes no derivation and is silent
  // however few relations it has.
  it.each(['private', 'public_read', 'public_read_write'])(
    'stays silent for a relation-less object whose sharingModel is %s',
    (model) => {
      expect(
        cbpOnly({ objects: [{ name: 'standalone', label: 'S', sharingModel: model, fields: { a: { name: 'a', type: 'text' } } }] }),
      ).toEqual([]);
    },
  );

  // Unlike the D1 unset-OWD rule, system objects are NOT exempt: the runtime
  // refusal (`assertControlledByParentWrite` / `computeControlledByParentFilter`)
  // does not exempt them, and the defect is intrinsic to the declaration.
  it('reports system objects too — the runtime refusal does not exempt them', () => {
    expect(
      cbpOnly({
        objects: [
          { name: 'sys_thing_audit', sharingModel: 'controlled_by_parent', fields: { a: { name: 'a', type: 'text' } } },
          { name: 'thing_internal', isSystem: true, sharingModel: 'controlled_by_parent', fields: { a: { name: 'a', type: 'text' } } },
        ],
      }),
    ).toHaveLength(2);
  });

  // ── ONE rule, read by the parse and by this linter — held equal ─────────
  it.each([
    ['one required master_detail', { order: { type: 'master_detail', label: 'O', reference: 'work_order', required: true } }, []],
    // [#30905 ruling A] The optional master: accepted by both.
    ['the only master_detail, required: false', { order: { type: 'master_detail', label: 'O', reference: 'work_order', required: false } }, []],
    [
      'two master_details, neither required',
      {
        a: { type: 'master_detail', label: 'A', reference: 'work_order', required: false },
        b: { type: 'master_detail', label: 'B', reference: 'work_order' },
      },
      ['sharingModel'],
    ],
    ['a required lookup', { order: { type: 'lookup', label: 'O', reference: 'work_order', required: true } }, ['sharingModel']],
    ['no relation', { note: { type: 'text', label: 'N' } }, ['sharingModel']],
    [
      'two required master_details',
      {
        a: { type: 'master_detail', label: 'A', reference: 'work_order', required: true },
        b: { type: 'master_detail', label: 'B', reference: 'work_order', required: true },
      },
      ['fields'],
    ],
  ])('the parse and the lint agree on %s', (_label, fields, parsePaths) => {
    const child = { name: 'work_order_item', label: 'Work Order Item', sharingModel: 'controlled_by_parent', fields };
    expect(cbpParseIssuePaths(child)).toEqual(parsePaths);
    // The accepted shape parses WHOLE — so the refusals above are this rule's,
    // not a refinement that never ran because something else failed first.
    if (parsePaths.length === 0) expect(ObjectSchema.safeParse(child).success).toBe(true);
    const lint = validateSecurityPosture(cbpStack(fields))
      .filter((f) => f.rule === SECURITY_CBP_NO_RELATION || f.rule === SECURITY_CBP_AMBIGUOUS_RELATION)
      .map((f) => f.path.replace(/^objects\[1\]\./, ''));
    expect(lint).toEqual(parsePaths);
  });
});

// [#30905 ruling A] The one recorded divergence between the parse and this
// linter. The parse reads the PARSED map, where an omitted `required` is
// `false`, so it admits the only master_detail without one as the optional
// master; this linter reads the authored shape, sees the omission, and
// resolves no master (the runtime's unparsed read agrees); the data-model rule
// reports it at `error` with both spellings. `ObjectSchema.create()` reads the
// omission as `required: true`.
describe('validateSecurityPosture · an omitted required on the only master_detail (#30905 ruling A)', () => {
  it('the parse admits it as optional; this linter and the data-model rule refuse it', () => {
    const fields = { order: { type: 'master_detail', label: 'O', reference: 'work_order' } };
    const child = { name: 'work_order_item', label: 'Work Order Item', sharingModel: 'controlled_by_parent', fields };
    expect(cbpParseIssuePaths(child)).toEqual([]);
    const stack = {
      objects: [
        { name: 'work_order', label: 'Work Order', sharingModel: 'private', fields: { name: { name: 'name', label: 'Name' } } },
        child,
      ],
    };
    expect(validateSecurityPosture(stack).filter((f) => f.rule === SECURITY_CBP_NO_RELATION)).toHaveLength(1);
    const authoring = lintDataModel(stack.objects as any[]).filter(
      (issue) => issue.rule === 'relationship/master-detail-required',
    );
    expect(authoring).toHaveLength(1);
    expect(authoring[0]).toMatchObject({ severity: 'error', path: 'objects[1].fields.order.required' });
  });
});

// ── Rule: security-controlled-by-parent-ambiguous-relation (#14747 / #23100) ──
//
// The mirror image of the rule above: not ZERO required master_detail fields,
// but two or more. Until #23100 the runtime picked the first by field
// declaration order and nothing said so, in each of three tiers; this rule
// reported a tie in whichever tier won. Ruling B left one tier and made the
// runtime derive NO master from a tie, so the rule now reports one shape —
// two or more required `master_detail` fields — and the shapes that used to be
// ties in the retired tiers (two required lookups, two non-required
// master_details) are no-relation objects instead, pinned as such below.
describe('validateSecurityPosture · controlled_by_parent with an AMBIGUOUS master (#14747)', () => {
  const ambiguousOnly = (stack: Record<string, unknown>) =>
    validateSecurityPosture(stack).filter((f) => f.rule === SECURITY_CBP_AMBIGUOUS_RELATION);
  const cbpRules = (stack: Record<string, unknown>) =>
    validateSecurityPosture(stack)
      .map((f) => f.rule)
      .filter((r) => r === SECURITY_CBP_NO_RELATION || r === SECURITY_CBP_AMBIGUOUS_RELATION);

  /** A cbp object carrying exactly the fields under test, plus two masters. */
  const cbpStack = (fields: unknown): Record<string, unknown> => ({
    objects: [
      { name: 'crm_account', label: 'Account', sharingModel: 'private', fields: { name: { name: 'name', label: 'Name' } } },
      { name: 'crm_contact', label: 'Contact', sharingModel: 'private', fields: { name: { name: 'name', label: 'Name' } } },
      { name: 'crm_contract', label: 'Contract', sharingModel: 'controlled_by_parent', fields },
    ],
  });

  const REQ_ACCOUNT_MD = { name: 'account', type: 'master_detail', reference: 'crm_account', required: true };
  const REQ_CONTACT_MD = { name: 'contact', type: 'master_detail', reference: 'crm_contact', required: true };
  const REQ_ACCOUNT_LOOKUP = { name: 'account', type: 'lookup', reference: 'crm_account', required: true };
  const REQ_CONTACT_LOOKUP = { name: 'contact', type: 'lookup', reference: 'crm_contact', required: true };

  // ── POSITIVE CONTROL ─────────────────────────────────────────────────────
  it('errors on two REQUIRED master_detail fields, naming both candidates in declaration order', () => {
    const findings = ambiguousOnly(cbpStack({ account: REQ_ACCOUNT_MD, contact: REQ_CONTACT_MD }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: SECURITY_CBP_AMBIGUOUS_RELATION,
      where: 'object "crm_contract"',
      path: 'objects[2].fields',
    });
    expect(findings[0].message).toContain('2 required master_detail fields');
    expect(findings[0].message).toContain('"account" → crm_account');
    expect(findings[0].message).toContain('"contact" → crm_contact');
    expect(findings[0].message).toContain('no controlled_by_parent master is derived');
    expect(findings[0].hint).toContain('lookup');
  });

  // Reversed, not deleted: this used to pin "names the OTHER field as the
  // winner when the same two are declared the other way round". There is no
  // winner any more — declaration order decides nothing, which is the point.
  it('names no winner: the same two fields declared either way round are the same refusal', () => {
    const ab = ambiguousOnly(cbpStack({ account: REQ_ACCOUNT_MD, contact: REQ_CONTACT_MD }));
    const ba = ambiguousOnly(cbpStack({ contact: REQ_CONTACT_MD, account: REQ_ACCOUNT_MD }));
    expect(ab).toHaveLength(1);
    expect(ba).toHaveLength(1);
    for (const f of [...ab, ...ba]) expect(f.message).not.toMatch(/wins/);
  });

  it('names all three when three required master_detail fields are declared', () => {
    const findings = ambiguousOnly(
      cbpStack({
        a: REQ_ACCOUNT_MD,
        b: REQ_CONTACT_MD,
        c: { name: 'c', type: 'master_detail', reference: 'crm_account', required: true },
      }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('3 required master_detail fields');
  });

  it('reports the array field form too', () => {
    expect(ambiguousOnly(cbpStack([REQ_ACCOUNT_MD, REQ_CONTACT_MD]))).toHaveLength(1);
  });

  // ── The former tier-2 / tier-3 ties are NO-RELATION objects now ─────────
  it('two required lookups are no tie any more: no candidate at all, so the no-relation rule speaks', () => {
    // The tier-3 tie this rule was first written for (#14747).
    expect(cbpRules(cbpStack({ account: REQ_ACCOUNT_LOOKUP, contact: REQ_CONTACT_LOOKUP }))).toEqual([
      SECURITY_CBP_NO_RELATION,
    ]);
  });

  it('two NON-required master_detail fields are no tie any more either', () => {
    expect(
      cbpRules(
        cbpStack({
          a: { name: 'a', type: 'master_detail', reference: 'crm_account' },
          b: { name: 'b', type: 'master_detail', reference: 'crm_contact' },
        }),
      ),
    ).toEqual([SECURITY_CBP_NO_RELATION]);
  });

  // ── NEGATIVE CONTROLS — one required master_detail is not a tie ─────────
  it('stays silent when one required master_detail sits beside required lookups', () => {
    expect(
      cbpRules(cbpStack({ parent: { ...REQ_ACCOUNT_MD, name: 'parent' }, account: REQ_ACCOUNT_LOOKUP, contact: REQ_CONTACT_LOOKUP })),
    ).toEqual([]);
  });

  it('stays silent when one required master_detail sits beside a non-required one', () => {
    expect(
      cbpRules(
        cbpStack({
          parent: { name: 'parent', type: 'master_detail', reference: 'crm_account', required: true },
          other: { name: 'other', type: 'master_detail', reference: 'crm_contact' },
        }),
      ),
    ).toEqual([]);
  });

  // A relation naming no target is not a candidate, so it cannot make a tie.
  it('stays silent when the second required master_detail names no reference target', () => {
    expect(
      ambiguousOnly(cbpStack({ account: REQ_ACCOUNT_MD, contact: { name: 'contact', type: 'master_detail', required: true } })),
    ).toEqual([]);
  });

  it.each(['private', 'public_read', 'public_read_write'])(
    'stays silent for a two-master object whose sharingModel is %s — it derives nothing',
    (model) => {
      expect(
        ambiguousOnly({
          objects: [{ name: 'crm_contract', label: 'C', sharingModel: model, fields: { account: REQ_ACCOUNT_MD, contact: REQ_CONTACT_MD } }],
        }),
      ).toEqual([]);
    },
  );

  // ── The two CBP rules partition the space; they never both fire ──────
  it('is mutually exclusive with the no-relation rule', () => {
    expect(cbpRules(cbpStack({ note: { name: 'note', type: 'text', label: 'Note' } }))).toEqual([
      SECURITY_CBP_NO_RELATION,
    ]);
    expect(cbpRules(cbpStack({ account: REQ_ACCOUNT_MD, contact: REQ_CONTACT_MD }))).toEqual([
      SECURITY_CBP_AMBIGUOUS_RELATION,
    ]);
  });

  // Same reasoning as the no-relation rule: the runtime refusal does not
  // exempt system objects, and the ambiguity is a property of the document,
  // not of who authored it.
  it('reports system objects too', () => {
    expect(
      ambiguousOnly({
        objects: [
          { name: 'sys_thing_link', sharingModel: 'controlled_by_parent', fields: { a: REQ_ACCOUNT_MD, b: REQ_CONTACT_MD } },
          { name: 'thing_internal', isSystem: true, sharingModel: 'controlled_by_parent', fields: { a: REQ_ACCOUNT_MD, b: REQ_CONTACT_MD } },
        ],
      }),
    ).toHaveLength(2);
  });

  // The mirror's ONE deliberate divergence from the runtime (#5017), restated
  // from this rule's side: `reference_to` is a rejected alias, so a field
  // carrying it is not a candidate here and cannot create a tie. Re-introducing
  // the alias fallback would restore the inert branch #5017 removed.
  it('does not count a `reference_to` field as a candidate', () => {
    expect(
      ambiguousOnly(
        cbpStack({ account: REQ_ACCOUNT_MD, contact: { name: 'contact', type: 'master_detail', reference_to: 'crm_contact', required: true } }),
      ),
    ).toEqual([]);
  });
});

describe('validateSecurityPosture · book audience (ADR-0046 §6.7 / ADR-0090)', () => {
  it('flags the reserved word in book names and labels', () => {
    const findings = validateSecurityRoleWord({
      books: [
        { name: 'crm_role_guide', label: 'CRM Guide', groups: [] },
        { name: 'crm_admin_guide', label: 'Admin Roles Handbook', groups: [] },
      ],
    });
    const bookRole = findings.filter((f) => f.rule === SECURITY_ROLE_WORD);
    expect(bookRole).toHaveLength(2);
    expect(bookRole.map((f) => f.where)).toEqual(['book "crm_role_guide"', 'book "crm_admin_guide"']);
  });

  it('warns when a { permissionSet } audience references a set the stack does not declare', () => {
    const findings = validateSecurityPosture({
      permissions: [{ name: 'crm_admin' }],
      books: [
        { name: 'crm_admin_guide', audience: { permissionSet: 'crm_admn' }, groups: [] }, // typo
      ],
    });
    const dangling = findings.filter((f) => f.rule === SECURITY_BOOK_AUDIENCE_UNKNOWN_SET);
    expect(dangling).toHaveLength(1);
    expect(dangling[0].severity).toBe('warning');
    expect(dangling[0].path).toBe('books[0].audience.permissionSet');
    expect(dangling[0].message).toContain('crm_admn');
  });

  it('accepts a gated book whose set the stack declares — and scalar audiences', () => {
    expect(
      rulesOf({
        permissions: [{ name: 'crm_admin' }],
        books: [
          { name: 'crm_admin_guide', audience: { permissionSet: 'crm_admin' }, groups: [] },
          { name: 'crm_guide', audience: 'public', groups: [] },
          { name: 'crm_internal', audience: 'org', groups: [] },
          { name: 'crm_default', groups: [] },
        ],
      }),
    ).toEqual([]);
  });

  // ── ADR-0091: authored grant rows (seed data) — lifecycle sanity ──────
  const NOW = Date.parse('2026-07-10T12:00:00Z');

  it('errors on a seed grant whose valid_until is already in the past (dead on arrival)', () => {
    const findings = validateSecurityPosture(
      {
        data: [
          {
            object: 'sys_user_position',
            records: [
              { user_id: 'u1', position: 'approver', valid_until: '2026-07-01T00:00:00Z' },
              { user_id: 'u2', position: 'approver', valid_until: '2026-08-01T00:00:00Z' }, // future — fine
            ],
          },
        ],
      },
      { nowMs: NOW },
    );
    const expired = findings.filter((f) => f.rule === SECURITY_GRANT_EXPIRED_AT_AUTHORING);
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({
      severity: 'error',
      where: 'seed "sys_user_position" record #0',
      path: 'data[0].records[0].valid_until',
    });
  });

  it('errors on an unparseable valid_until (the resolver fails closed — grant never active)', () => {
    const findings = validateSecurityPosture(
      { data: [{ object: 'sys_user_permission_set', records: [{ user_id: 'u1', permission_set_id: 'ps1', valid_until: 'not-a-date' }] }] },
      { nowMs: NOW },
    );
    const expired = findings.filter((f) => f.rule === SECURITY_GRANT_EXPIRED_AT_AUTHORING);
    expect(expired).toHaveLength(1);
    expect(expired[0].message).toContain('not a parseable timestamp');
  });

  it('errors on a delegation row (delegated_from) without a reason — D3 dual audit', () => {
    const findings = validateSecurityPosture(
      {
        data: [
          {
            object: 'sys_user_position',
            records: [
              { user_id: 'u2', position: 'approver', delegated_from: 'u1', valid_until: '2999-01-01T00:00:00Z' },
              { user_id: 'u3', position: 'approver', delegated_from: 'u1', valid_until: '2999-01-01T00:00:00Z', reason: 'vacation stand-in' },
            ],
          },
        ],
      },
      { nowMs: NOW },
    );
    const missing = findings.filter((f) => f.rule === SECURITY_DELEGATION_MISSING_REASON);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({
      severity: 'error',
      path: 'data[0].records[0].reason',
    });
  });

  it('the D3 reason rule is scoped to sys_user_position — `delegated_from` is retired from sys_user_permission_set (#9730)', () => {
    // Maintainer ruling 2026-08-18 (ADR-0049 enforce-or-remove, REMOVE): the
    // runtime delegation gate never read `delegated_from` on
    // `sys_user_permission_set`, so this rule was that column's ONLY
    // enforcement — authoring-advisory security. The column no longer exists
    // on that object; a seed row still carrying the key is refused by the
    // engine's schema preflight (400 INVALID_FIELD), not re-linted here as if
    // the column were still declared. D2 (valid_until) still covers this
    // object — asserted by the unparseable-valid_until case above.
    const findings = validateSecurityPosture(
      { data: [{ object: 'sys_user_permission_set', records: [{ user_id: 'u1', permission_set_id: 'ps1', delegated_from: 'u2' }] }] },
      { nowMs: NOW },
    );
    expect(findings.filter((f) => f.rule === SECURITY_DELEGATION_MISSING_REASON)).toEqual([]);
  });

  it('stays silent on unbounded grants and non-grant seed objects', () => {
    expect(
      validateSecurityPosture(
        {
          data: [
            { object: 'sys_user_position', records: [{ user_id: 'u1', position: 'approver' }] },
            { object: 'crm_lead', records: [{ name: 'stale', valid_until: '2020-01-01T00:00:00Z' }] },
          ],
        },
        { nowMs: NOW },
      ),
    ).toEqual([]);
  });
});

/**
 * ── Retired: security-superuser-field-mask-inert (v19, #36055) ─────────────
 *
 * The rule warned that a set's own Modify All made its field rows inert. From
 * v19 View All and Modify All cast no field vote, so those rows bind and the
 * rule has nothing left to report. The stacks it used to report get no
 * finding under that id, and the id is no longer explained.
 */
describe('validateSecurityPosture · security-superuser-field-mask-inert is retired', () => {
  const RETIRED = 'security-superuser-field-mask-inert';
  const parsed = (...sets: Array<Record<string, unknown>>) => ({
    permissions: sets.map((s) => PermissionSetSchema.parse(s)),
  });

  it('Modify All beside the set\'s own edit lock or read mask: the rows bind, no finding', () => {
    for (const stack of [
      parsed({
        name: 'deal_manager', label: 'Deal manager',
        objects: { deal: { allowRead: true, allowEdit: true, modifyAllRecords: true } },
        fields: { 'deal.restricted_note': { readable: true, editable: false } },
      }),
      parsed({
        name: 'ps', objects: { deal: { allowRead: true, allowEdit: true, modifyAllRecords: true } },
        fields: { 'deal.amount': { readable: false } },
      }),
      { permissions: [{ name: 'ps', objects: { '*': { modifyAllRecords: true } }, fields: { 'deal.note': { readable: false, editable: false } } }] },
    ]) {
      expect(validateSecurityPosture(stack).map((f) => f.rule)).not.toContain(RETIRED);
    }
    expect(explainRule(RETIRED)).toBeUndefined();
  });
});

/**
 * ── Rule: security-update-policy-no-check (ADR-0058 D4, info) ───────────────
 *
 * When no applicable policy for a write declares `check`, each applicable
 * policy's `using` stands in as its check, OR-combined, with the platform's
 * ownership floor (`created_by == current_user.id`) where the pre-image gate
 * kept it. A USING-only `update` / `all` policy keyed on any other caller
 * column therefore also admits the rows the floor admits. Info tier: the
 * composition is the published one, so the finding never fails a run.
 */
describe('validateSecurityPosture · a caller-keyed update policy with no check is noted at info tier', () => {
  const noted = (stack: Record<string, unknown>) =>
    validateSecurityPosture(stack)
      .filter((f) => f.rule === SECURITY_UPDATE_POLICY_NO_CHECK)
      .map((f) => [f.severity, f.where, f.path]);
  const set = (...rowLevelSecurity: Array<Record<string, unknown>>) => ({
    permissions: [PermissionSetSchema.parse({
      name: 'sales_rep',
      objects: { deal: { allowRead: true, allowCreate: true, allowEdit: true } },
      rowLevelSecurity,
    })],
  });
  const AT = 'permissions[0].rowLevelSecurity[0].check';

  it('a USING-only update policy keyed on owner_id is noted, at info', () => {
    expect(noted(set({ name: 'own_deals', object: 'deal', operation: 'update', using: 'owner_id == current_user.id' })))
      .toEqual([['info', 'permission set "sales_rep"', AT]]);
  });

  it('a USING-only all policy keyed on owner_id is noted, at info', () => {
    expect(noted(set({ name: 'own_deals', object: 'deal', operation: 'all', using: 'owner_id == current_user.id' })))
      .toEqual([['info', 'permission set "sales_rep"', AT]]);
  });

  it('any caller column other than created_by is noted: an assignee, record.FIELD, either operand order, the SQL spelling', () => {
    for (const using of [
      'assignee == current_user.id',
      'record.owner_id == current_user.id',
      'current_user.id == owner_id',
      'owner_id = current_user.id',
      "created_by == current_user.id || (stage == 'open' && owner_id == current_user.id)",
    ]) {
      expect(noted(set({ name: 'p', object: 'deal', operation: 'update', using })), using)
        .toEqual([['info', 'permission set "sales_rep"', AT]]);
    }
  });

  it('control: a policy that declares check is not noted', () => {
    expect(noted(set({
      name: 'own_deals', object: 'deal', operation: 'all',
      using: 'owner_id == current_user.id', check: 'owner_id == current_user.id',
    }))).toEqual([]);
  });

  it('control: a blank check declares nothing, as the runtime reads it', () => {
    expect(noted({
      permissions: [{
        name: 'sales_rep',
        rowLevelSecurity: [{ name: 'own_deals', object: 'deal', operation: 'update', using: 'owner_id == current_user.id', check: '  ' }],
      }],
    })).toEqual([['info', 'permission set "sales_rep"', AT]]);
  });

  it('control: a USING keyed on created_by only is not noted', () => {
    expect(noted(set({ name: 'mine', object: 'deal', operation: 'update', using: 'created_by == current_user.id' }))).toEqual([]);
    expect(noted(set({ name: 'mine', object: '*', operation: 'all', using: 'record.created_by == current_user.id' }))).toEqual([]);
  });

  it('control: a USING that does not key the caller is not noted', () => {
    expect(noted(set({ name: 'open_deals', object: 'deal', operation: 'update', using: "stage == 'prospecting'" }))).toEqual([]);
    expect(noted(set({ name: 'team', object: 'deal', operation: 'update', using: 'owner_id in current_user.org_user_ids' }))).toEqual([]);
  });

  it('control: a select-only policy, and the other single verbs, are not noted', () => {
    for (const operation of ['select', 'insert', 'delete']) {
      expect(noted(set({ name: 'p', object: 'deal', operation, using: 'owner_id == current_user.id' })), operation).toEqual([]);
    }
  });

  it('control: a disabled policy is not noted', () => {
    expect(noted(set({ name: 'p', object: 'deal', operation: 'update', using: 'owner_id == current_user.id', enabled: false }))).toEqual([]);
  });

  it('is info tier on every command the registry serves, so neither os lint --strict nor os validate --strict fails on it', () => {
    // `--strict` counts errors and warnings only, on both doors: `os lint`
    // grades an `info` as a suggestion (cli `lint-strict-warnings.e2e.test.ts`),
    // and `os validate` leaves every registry finding of `severity: 'info'` out
    // of its strict count (cli `validate-json-strict-exit.e2e.test.ts`; ruling
    // of record 6787890900). So the tier is the pin: through the registry the
    // finding reaches every command, `validate` and `lint` named below, as
    // `info`, never in the gating set and never as a warning.
    const stack = {
      objects: [{ name: 'deal', label: 'Deal', sharingModel: 'public_read', fields: { title: { type: 'text', label: 'Title' } } }],
      ...set({ name: 'own_deals', object: 'deal', operation: 'all', using: 'owner_id == current_user.id' }),
    };
    for (const command of AUTHORING_COMMANDS) {
      const findings = runAuthoringRules(command, { normalized: stack, parsed: stack });
      const ours = findings.filter((f) => f.rule === SECURITY_UPDATE_POLICY_NO_CHECK);
      expect(ours.map((f) => f.severity), command).toEqual(['info']);
      const { errors, advisories } = splitBySeverity(ours);
      expect(errors, command).toEqual([]);
      expect(advisories.filter((f) => f.severity === 'warning'), command).toEqual([]);
    }
    expect(AUTHORING_COMMANDS).toEqual(expect.arrayContaining(['validate', 'lint']));
  });

  it('states the composition rule and its side effect, and the id is explained', () => {
    const [f] = validateSecurityPosture(set({ name: 'own_deals', object: 'deal', operation: 'all', using: 'owner_id == current_user.id' }))
      .filter((x) => x.rule === SECURITY_UPDATE_POLICY_NO_CHECK);
    expect(f.message).toContain('all policy "own_deals" (owner_id == current_user.id) declares no check.');
    expect(f.message).toContain(
      'A row-level policy with no `check` also admits new rows the ownership floor admits; declare `check` to bound what an update may write.',
    );
    expect(f.hint).toContain('takes the USING-only siblings and the floor out of the check');
    expect(f.hint).toContain('a creator who is not the owner loses update unless a `check` admits them');
    for (const text of [f.message, f.hint]) expect(text, text).not.toContain('\n');
    const explanation = explainRule(SECURITY_UPDATE_POLICY_NO_CHECK);
    expect(explanation).toBeDefined();
    expect(explanation!.paragraphs.join('\n')).toContain('only the declared checks decide');
  });
});

/**
 * ── Rule: security-controlled-by-parent-master-reference-hidden (ADR-0055 §3) ──
 *
 * A write of a controlled_by_parent detail needs edit access to the master its
 * stored reference names, whatever the writer may read. A set that hides that
 * reference (`readable: false`) hides a field that still decides its holders'
 * writes, and a holder refused there is told only the rule, with no master
 * named. Legal, so a warning. Sets below are PARSED by `PermissionSetSchema`
 * unless a case says otherwise.
 */
describe('validateSecurityPosture · a hidden master reference still decides a controlled_by_parent write', () => {
  const hidden = (stack: Record<string, unknown>) =>
    validateSecurityPosture(stack)
      .filter((f) => f.rule === SECURITY_CBP_MASTER_REFERENCE_HIDDEN)
      .map((f) => [f.severity, f.where, f.path]);
  const DETAIL = objectFixture({
    name: 'line_item', sharingModel: 'controlled_by_parent',
    fields: {
      invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice', required: true },
      note: { type: 'text', label: 'Note' },
    },
  });
  const MASTER = objectFixture({ name: 'invoice', sharingModel: 'private' });
  const withSets = (objects: unknown[], ...sets: Array<Record<string, unknown>>) => ({
    objects,
    permissions: sets.map((set) => PermissionSetSchema.parse(set)),
  });

  it('warns a set that hides the master reference of a controlled_by_parent detail', () => {
    expect(hidden(withSets([MASTER, DETAIL], {
      name: 'clerk', objects: { line_item: { allowRead: true, allowEdit: true }, invoice: { allowRead: true, allowEdit: true } },
      fields: { 'line_item.invoice': { readable: false, editable: true } },
    }))).toEqual([['warning', 'permission set "clerk"', 'permissions[0].fields["line_item.invoice"]']]);
  });

  it('warns each set that hides it, and an unparsed entry reads as the parse writes it', () => {
    const raw = { name: 'raw', objects: {}, fields: { 'line_item.invoice': { readable: false } } };
    expect(hidden({ objects: [MASTER, DETAIL], permissions: [raw, { ...raw, name: 'raw_two' }] })).toEqual([
      ['warning', 'permission set "raw"', 'permissions[0].fields["line_item.invoice"]'],
      ['warning', 'permission set "raw_two"', 'permissions[1].fields["line_item.invoice"]'],
    ]);
    expect(hidden(withSets([MASTER, DETAIL], raw))).toEqual(hidden({ objects: [MASTER, DETAIL], permissions: [raw] }));
  });

  it('warns on an optional master reference too: the stored master still decides the write', () => {
    const optional = objectFixture({
      name: 'line_item', sharingModel: 'controlled_by_parent',
      fields: { invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice', required: false } },
    });
    expect(hidden(withSets([MASTER, optional], {
      name: 'clerk', objects: {}, fields: { 'line_item.invoice': { readable: false, editable: true } },
    }))).toEqual([['warning', 'permission set "clerk"', 'permissions[0].fields["line_item.invoice"]']]);
  });

  it('control: a readable master reference, and a hidden field that is not the master reference, get nothing', () => {
    expect(hidden(withSets([MASTER, DETAIL], {
      name: 'clerk', objects: {}, fields: { 'line_item.invoice': { readable: true, editable: true } },
    }))).toEqual([]);
    expect(hidden(withSets([MASTER, DETAIL], {
      name: 'clerk', objects: {}, fields: { 'line_item.note': { readable: false, editable: false } },
    }))).toEqual([]);
    expect(hidden(withSets([MASTER, DETAIL], { name: 'clerk', objects: {} }))).toEqual([]);
  });

  it('control: the same field on an object that is not a controlled_by_parent detail gets nothing', () => {
    const ownSharing = objectFixture({
      name: 'line_item', sharingModel: 'private',
      fields: { invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice', required: true } },
    });
    expect(hidden(withSets([MASTER, ownSharing], {
      name: 'clerk', objects: {}, fields: { 'line_item.invoice': { readable: false, editable: true } },
    }))).toEqual([]);
    // A detail this stack does not declare is not judged.
    expect(hidden(withSets([MASTER], {
      name: 'clerk', objects: {}, fields: { 'line_item.invoice': { readable: false, editable: true } },
    }))).toEqual([]);
  });

  it('[v19 #36055] the set\'s own Modify All on the detail no longer unmasks the reference: the rule speaks', () => {
    const stack = withSets([MASTER, DETAIL], {
      name: 'operator', objects: { line_item: { allowRead: true, allowEdit: true, modifyAllRecords: true } },
      fields: { 'line_item.invoice': { readable: false, editable: false } },
    });
    expect(hidden(stack)).toHaveLength(1);
  });

  it('states the rule and its consequence in one line, and the id is explained', () => {
    const [f] = validateSecurityPosture(withSets([MASTER, DETAIL], {
      name: 'clerk', objects: {}, fields: { 'line_item.invoice': { readable: false, editable: true } },
    })).filter((x) => x.rule === SECURITY_CBP_MASTER_REFERENCE_HIDDEN);
    expect(f.message).toContain("'line_item.invoice' hides the master reference");
    expect(f.message).toContain('still decides each write of the detail');
    expect(f.message).toContain('a refusal naming no master');
    expect(f.message, f.message).not.toContain('\n');
    expect(f.message.length, f.message).toBeLessThanOrEqual(200);
    expect(f.hint).toContain('readable: true');
    expect(f.hint, f.hint).not.toContain('\n');
    expect(explainRule(SECURITY_CBP_MASTER_REFERENCE_HIDDEN)).toBeDefined();
  });
});

/**
 * ── The structural meta-guard (#4992 pattern, #5009/#5018 shape) — #5017 ─────
 *
 * #4984 removed the `??` alias reads from a sharing rule's fields; #5009
 * removed four more one file over. #5017 found two of the same shape HERE, and
 * one of them was the worst of the family: `obj.security?.sharingModel`, a
 * fallback onto an object-level `security` envelope that **does not exist** —
 * in the security linter, where the next reader is most likely to believe it.
 *
 * These guards pin the PROPERTY that made those reads removable, so the next
 * one fails before review rather than after:
 *
 * 1. **Declared-key guard** — every key this rule reads off a stack, object,
 *    field, permission set, permission entry, app, position, book or seed must
 *    appear in that surface's own Zod `.shape`. Scanning the SOURCE rather than
 *    the behaviour is deliberate: an unreachable branch has no behaviour to
 *    assert on, which is exactly the problem.
 *
 * 2. **Reachability guard** — every `findings.push` site must be reached by a
 *    fixture the schema raises no `unrecognized_keys` issue on.
 *
 *    Note the criterion, which is NOT #5018's flat `safeParse` success, and the
 *    difference is this rule's whole point. It is registered `input: 'parsed'`
 *    but documented to run pre-parse too, so that `os lint` can answer a value
 *    the zod gate would reject — with a better message (`sharingModel: 'read'`
 *    is `invalid_value`, and rule `security-owd-alias` exists to name the
 *    canonical replacement). Demanding a fully-parsing fixture would delete
 *    four legitimate rules. A rejected KEY is a different animal from a
 *    rejected VALUE: a key the schema does not declare cannot reach this rule
 *    on the parsed path at all, and its presence in the source asserts that an
 *    authoring surface exists. So the corpus below is allowed to carry values
 *    the schema refuses, and never a key it refuses.
 *
 * Scope: BOTH guards cover the whole rule (all fifteen `findings.push` sites,
 * every receiver except the two named in `NOT_SCHEMA_RECEIVERS` below).
 */
const RULE_SOURCE = readFileSync(new URL('./validate-security-posture.ts', import.meta.url), 'utf8');

/** The rule's CODE — comments stripped, since the guards scan reads, not prose. */
const RULE_CODE = withPlainReads(RULE_SOURCE).replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/[^\n]*/g, '')
  // #15552: an import SPECIFIER is a module path, not a metadata receiver. The
  // receiver-coverage scan below reads `<word>.<word>` out of this text, so
  // `'./object-graph.js'` presents as a receiver `graph` reading a key `js` —
  // and the only way to silence that would be to file a module path under
  // PLUMBING as though it were a local variable, which is a lie the next
  // author would have to re-derive. Strip the import block instead; nothing in
  // it is a read off a metadata record.
  .replace(/^import[\s\S]*?from '[^']*';$/gm, '')
  // [#30303] The extension fold the controlled-by-parent merge and the FLS-key
  // check read through (`objectExtensionsByTarget`, `objectsAsServed`) lives in
  // `object-graph.ts`, and its reads off `stack`, `entry`, `body` and `ext` are
  // this rule's reads: scanned here, so they stay held to the tables below.
  + foldCode();

/** The shared extension fold's code in `object-graph.ts`, comments stripped. */
function foldCode(): string {
  const source = readFileSync(new URL('./object-graph.ts', import.meta.url), 'utf8');
  const start = source.indexOf('export interface VisibleObjectExtension');
  const end = source.indexOf('/** What a path resolved to');
  if (start < 0 || end <= start) throw new Error('object-graph.ts: the extension fold was not found; re-point this scan');
  return '\n' + source.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Distinct property names read off `receiver` in the rule's code. */
function keysReadOff(receiver: string): string[] {
  const re = new RegExp(`\\b${receiver}\\??\\.([A-Za-z_$][\\w$]*)`, 'g');
  return [...new Set([...RULE_CODE.matchAll(re)].map((m) => m[1]))].sort();
}

/**
 * The declared keys of a schema, unwrapping the optional / array / record /
 * lazy / union layers between a collection and its element.
 *
 * A union answers the UNION of its members' keys, which is the right reading:
 * a validation rule or a field is exactly one variant, and a key any variant
 * declares is a key some author can legitimately write.
 *
 * `lazySchema` wraps schemas in a Proxy whose target is a FUNCTION, so the
 * `typeof` guard has to admit both — miss that and every lazily-built schema
 * silently answers "declares nothing", which would make this guard vacuous.
 */
function shapeKeysOf(schema: unknown, depth = 0): string[] {
  const s = schema as { shape?: Record<string, unknown>; _def?: Record<string, unknown>; unwrap?: () => unknown };
  if (!s || (typeof s !== 'object' && typeof s !== 'function') || depth > 12) return [];
  if (s.shape) return Object.keys(s.shape);
  const d = (s._def ?? {}) as Record<string, unknown>;
  if (d.type === 'union' && Array.isArray(d.options)) {
    return [...new Set((d.options as unknown[]).flatMap((o) => shapeKeysOf(o, depth + 1)))];
  }
  const getter = d.getter as (() => unknown) | undefined;
  for (const next of [d.innerType, d.element, d.valueType, getter?.(), d.in, d.out]) {
    const r = shapeKeysOf(next, depth + 1);
    if (r.length) return r;
  }
  if (typeof s.unwrap === 'function') return shapeKeysOf(s.unwrap(), depth + 1);
  return [];
}

/**
 * Receivers whose keys are NOT a spec `.shape`, and why. Kept as an explicit,
 * reasoned list rather than "whatever the table forgot": a receiver that drops
 * out of the table silently is how an undeclared read gets back in.
 */
const NOT_SCHEMA_RECEIVERS: Record<string, string> = {
  rec: 'a seed RECORD — its keys are COLUMNS of `sys_user_position` / `sys_user_permission_set` (ADR-0091), not keys of a metadata schema.',
  md: "this file's own `derivedAccessParent` / `firstMasterDetailField` return type, not an authored surface.",
  // [#22212] `derivedAccessParent` reads the runtime's winner through
  // `resolveCbpRelation`, whose `CbpRelation` is this file's own derived shape.
  rel: 'a `CbpRelation` — `resolveCbpRelation`\'s winner, the same derived shape as `winner` / `cand`.',
  // [#14747] `cbpMasterCandidates` folds each winning-tier field into a
  // `CbpRelation` ({ field, type, master }) BEFORE the rule reads it, so these
  // three receivers carry this file's own vocabulary, not FieldSchema's. The
  // FieldSchema reads that produce them (`f.name` / `f.type` / `f.required`,
  // plus `def.reference` in `refOf`) are still scanned, on `f` and `def` — the
  // guard did not lose a surface when `found` went away, it moved one.
  cbpTier: "this file's own `cbpMasterCandidates` return type ({ tier, candidates }), not an authored surface.",
  winner: 'a `CbpRelation` — the winning-tier candidate this file already derived, not an authored surface.',
  cand: 'a `CbpRelation` — the same derived shape, one per candidate named in the ambiguity message.',
  // [#16108] `surface` is a `GraphObject` from `object-graph.ts` — this
  // package's own resolved shape ({ names, fields, injected }), built by that
  // module from `ObjectSchema.fields`. The FieldSchema reads behind it are
  // scanned where they happen (in `object-graph.ts`, guarded by its own tests),
  // not here; this rule never touches an authored field record directly.
  surface: "a `GraphObject` — `object-graph.ts`'s resolved per-object surface, not an authored one.",
  // [#23210] The merged-shape pass folds each `objectExtensions` entry into a
  // `VisibleExtension` ({ carrier, path, priority, fields }) BEFORE it reads
  // one; the authored reads behind it are scanned on `ext` and `f`.
  visible: "a `VisibleExtension` — this file's own fold of one extension entry, not an authored surface.",
  left: 'a `VisibleExtension`, the left operand of the fold-order comparator.',
  right: 'a `VisibleExtension`, the right operand of the fold-order comparator.',
  // [#25760] `callerIdentityKeyedFields` walks the formula package's own CEL
  // AST (`CelAstNode`, `{ op, args }`), the parse of a predicate string — not
  // an authored surface; the authored read behind it is `policy[predicate]`.
  n: "a `CelAstNode` — the formula package's parse of a predicate, not an authored surface.",
  r: 'a `CelAstNode` — the receiver operand of a member access in that parse.',
  // [#25760] Not a receiver at all: the predicate grammar's caller-identity
  // spelling (`current_user.id`), quoted inside the owner arm's verdict and
  // hint text. The scan reads code with its string literals intact, so the
  // spelling presents as a receiver `current_user` reading a key `id`.
  current_user: "the RLS predicate grammar's `current_user.id`, a string literal in the owner arm's message text — not a receiver.",
  // [#26591] The owner arm keeps, per controlled_by_parent detail, whether it
  // opted in and whether it carries `owner_id` — this file's own fold; the
  // authored reads behind it are `controlledByParentOwnerMayEdit(obj)` and
  // `obj.fields`. And `sharing.controlledByParent.ownerMayEdit` is quoted as
  // a string literal in the off-column verdict text, so it presents as a
  // receiver `sharing` reading a key `controlledByParent`.
  detail: "the owner arm's own `{ optedIn, ownerColumn }` fold of one detail, not an authored surface.",
  sharing: "the opt-in's spelling `sharing.controlledByParent.ownerMayEdit`, a string literal in the owner arm's message text — not a receiver.",
};

const READ_SURFACES: Array<{ receiver: string; expected: string[]; declaredBy: string; keys: () => string[] }> = [
  {
    receiver: 'stack',
    // [#18535] `capabilities` joined the list when the ADR-0090 D5 anchor rule
    // started passing the stack's own capability declarations to the predicate
    // as `AnchorBindingContext.declaredCapabilities` — a declared token is the
    // app's own gate, not a platform system permission.
    // [#23210] `objectExtensions` and `packages` joined when the
    // controlled-by-parent rules started judging an object on its MERGED
    // field set: the extensions a stack (or each package body of an artifact)
    // declares are folded onto the objects it declares.
    // [#30210] `requires` joined when the private-no-readscope hint started
    // offering the hierarchy scopes only where `hierarchy-security` is declared.
    expected: ['apps', 'books', 'capabilities', 'data', 'objectExtensions', 'objects', 'packages', 'permissions', 'positions', 'requires'],
    declaredBy: 'ObjectStackSchema',
    keys: () => Object.keys(ObjectStackSchema.shape),
  },
  {
    receiver: 'obj',
    // `security` is absent, and that is the #5017 fix: `ObjectSchema` declares
    // the OWD dials FLAT and has no `security` envelope to nest them under.
    // [#18306] `fieldGroups` joined when the ADR-0090 D3 vocabulary freeze
    // started visiting the group headings that sit above the fields it already
    // judged. [ADR-0153 D4] `managedBy` joined: `security-owd-unset` gives a
    // `synced` object its own fix-it.
    expected: ['actions', 'fieldGroups', 'fields', 'isSystem', 'label', 'managedBy', 'name', 'sharingModel'],
    declaredBy: 'ObjectSchema',
    keys: () => Object.keys(ObjectSchema.shape),
  },
  { receiver: 'o', expected: ['name'], declaredBy: 'ObjectSchema', keys: () => Object.keys(ObjectSchema.shape) },
  {
    receiver: 'ps',
    // [#25760] `rowLevelSecurity` joined when the controlled-by-parent owner
    // arm started reading a set's update policies.
    expected: ['fields', 'isDefault', 'label', 'name', 'objects', 'rowLevelSecurity'],
    declaredBy: 'PermissionSetSchema',
    keys: () => Object.keys(PermissionSetSchema.shape),
  },
  // [#25760] One row-level policy, read by the controlled-by-parent owner arm
  // for the keys that decide whether it is that arm's subject. That arm reads
  // `using` and `check` through a computed key (`policy[predicate]`); the
  // update-check arm (ADR-0058 D4) reads both by name, so they are listed.
  {
    receiver: 'policy',
    expected: ['check', 'enabled', 'name', 'object', 'operation', 'using'],
    declaredBy: 'PermissionSetSchema.rowLevelSecurity[]',
    keys: () => shapeKeysOf(PermissionSetSchema.shape.rowLevelSecurity),
  },
  // `reference_to` is absent — the other half of the #5017 fix.
  { receiver: 'def', expected: ['reference'], declaredBy: 'FieldSchema', keys: () => Object.keys(FieldSchema.shape) },
  // `required` joined this list with #7503 and left it with #23272: what
  // counts as a controlled_by_parent master (`master_detail` + `required: true`)
  // is read by the spec's exported `isControlledByParentMasterField`, which
  // `cbpMasterCandidates` calls, so this rule no longer reads it off `f`.
  // [Field-axis split, ruling 6912661484, step 2] `requiredPermissions`: the
  // cross-set reopen rule skips a field gated on the field itself (ADR-0066 D3).
  { receiver: 'f', expected: ['label', 'name', 'requiredPermissions', 'type'], declaredBy: 'FieldSchema', keys: () => Object.keys(FieldSchema.shape) },
  {
    receiver: 'p',
    expected: ['allowCreate', 'allowDelete', 'allowEdit', 'allowRead', 'modifyAllRecords', 'readScope', 'viewAllRecords', 'writeScope'],
    declaredBy: 'ObjectPermissionSchema',
    keys: () => shapeKeysOf(ObjectPermissionSchema),
  },
  {
    receiver: 'wildcard',
    // `viewAllFields`: the field half of the superuser wildcard (L2 record 7063858938).
    expected: ['modifyAllRecords', 'viewAllFields', 'viewAllRecords'],
    declaredBy: 'ObjectPermissionSchema',
    keys: () => shapeKeysOf(ObjectPermissionSchema),
  },
  // [#29544] The super-user bypass mirror (`holdsSuperuserBypass`, verbatim
  // from `@objectstack/core`): the set it is asked about, and the one
  // object-permission entry its lookup lands on. [Ruling 6912661484, step 2]
  // Also the cross-set reopen rule's second set: its name, and its own field
  // row on the field (`objectWideFieldVote`, the `viewAllFields` mirror too).
  {
    receiver: 'set',
    expected: ['fields', 'name', 'objects'],
    declaredBy: 'PermissionSetSchema',
    keys: () => Object.keys(PermissionSetSchema.shape),
  },
  {
    receiver: 'op',
    expected: ['modifyAllRecords', 'viewAllFields', 'viewAllRecords'],
    declaredBy: 'ObjectPermissionSchema',
    keys: () => shapeKeysOf(ObjectPermissionSchema),
  },
  // [#25575] One object-permission entry, read by the Modify All delete arm.
  {
    receiver: 'grant',
    expected: ['allowDelete', 'modifyAllRecords'],
    declaredBy: 'ObjectPermissionSchema',
    keys: () => shapeKeysOf(ObjectPermissionSchema),
  },
  {
    receiver: 'action',
    expected: ['label', 'name'],
    declaredBy: 'ObjectSchema.actions[]',
    keys: () => shapeKeysOf(ObjectSchema.shape.actions),
  },
  // [#18306] The field-group heading surface. `key`, not `name`: the schema
  // spells the identifier `key` and declares `name` as a REJECTED alias, so
  // reading `group.name` here would be the #5017 shape — a consumer tolerating
  // a spelling its own schema refuses by name. This entry is what makes that
  // regression fail before review rather than after.
  {
    receiver: 'group',
    expected: ['key', 'label'],
    declaredBy: 'ObjectSchema.fieldGroups[]',
    keys: () => shapeKeysOf(ObjectSchema.shape.fieldGroups),
  },
  {
    receiver: 'app',
    expected: ['label', 'name'],
    declaredBy: 'ObjectStackSchema.apps[]',
    keys: () => shapeKeysOf(ObjectStackSchema.shape.apps),
  },
  {
    receiver: 'pos',
    expected: ['label', 'name'],
    declaredBy: 'ObjectStackSchema.positions[]',
    keys: () => shapeKeysOf(ObjectStackSchema.shape.positions),
  },
  {
    receiver: 'book',
    expected: ['label', 'name'],
    declaredBy: 'ObjectStackSchema.books[]',
    keys: () => shapeKeysOf(ObjectStackSchema.shape.books),
  },
  {
    receiver: 'audience',
    expected: ['permissionSet'],
    declaredBy: 'books[].audience',
    keys: () => shapeKeysOf((shapeOf(ObjectStackSchema.shape.books) as Record<string, unknown>).audience),
  },
  {
    receiver: 'seed',
    expected: ['object', 'records'],
    declaredBy: 'ObjectStackSchema.data[]',
    keys: () => shapeKeysOf(ObjectStackSchema.shape.data),
  },
  // [#23210] The merged-shape pass of the controlled-by-parent rules: an
  // artifact entry (`packages[]`), its assembled body, and one
  // `objectExtensions` entry — each read for the keys the registry's merge
  // reads, and no other.
  {
    receiver: 'entry',
    expected: ['manifest'],
    declaredBy: 'ObjectStackSchema.packages[]',
    keys: () => shapeKeysOf(ObjectStackSchema.shape.packages),
  },
  {
    receiver: 'body',
    expected: ['objectExtensions', 'objects'],
    declaredBy: 'ObjectStackSchema.packages[].manifest',
    keys: () => shapeKeysOf(shapeOf(ObjectStackSchema.shape.packages).manifest),
  },
  {
    receiver: 'ext',
    // `fieldGroups` [ADR-0146 D10]: carried by the shared extension fold for
    // the translation rule's `_sections` anchors; `place` and `relatedLists`
    // likewise, for its `_relatedLists` anchors (the tab entries an extension
    // brings). This rule reads none of them.
    expected: ['extend', 'fieldGroups', 'fieldPatches', 'fields', 'label', 'place', 'priority', 'relatedLists', 'validations'],
    declaredBy: 'ObjectStackSchema.objectExtensions[]',
    keys: () => shapeKeysOf(ObjectStackSchema.shape.objectExtensions),
  },
  // [#31998] One `fieldPatches` entry, read by the role-word rule for the label
  // a base field is served with, and for nothing else.
  {
    receiver: 'displayPatch',
    expected: ['label'],
    declaredBy: 'ObjectStackSchema.objectExtensions[].fieldPatches{}',
    keys: () => shapeKeysOf(shapeOf(ObjectStackSchema.shape.objectExtensions).fieldPatches),
  },
  // [#18535] The ADR-0066 D1 capability declarations the anchor rule reads: it
  // wants their NAMES and hands the declarations themselves to the predicate,
  // which reads `name` and ignores every other field — so nothing is
  // transcribed here and this stays a one-key surface.
  {
    receiver: 'cap',
    expected: ['name'],
    declaredBy: 'ObjectStackSchema.capabilities[]',
    keys: () => shapeKeysOf(ObjectStackSchema.shape.capabilities),
  },
];

/** The `.shape` object itself (not just its keys) of a wrapped collection. */
function shapeOf(schema: unknown, depth = 0): Record<string, unknown> {
  const s = schema as { shape?: Record<string, unknown>; _def?: Record<string, unknown>; unwrap?: () => unknown };
  if (!s || (typeof s !== 'object' && typeof s !== 'function') || depth > 12) return {};
  if (s.shape) return s.shape;
  const d = (s._def ?? {}) as Record<string, unknown>;
  const getter = d.getter as (() => unknown) | undefined;
  for (const next of [d.innerType, d.element, d.valueType, getter?.(), d.in, d.out]) {
    const r = shapeOf(next, depth + 1);
    if (Object.keys(r).length) return r;
  }
  if (typeof s.unwrap === 'function') return shapeOf(s.unwrap(), depth + 1);
  return {};
}

describe('validateSecurityPosture — reads only keys the spec declares (meta-test, #5017)', () => {
  it.each(READ_SURFACES)('every key read off `$receiver` is declared by $declaredBy', (surface) => {
    const read = keysReadOff(surface.receiver);
    // Exact match, so ADDING a read (or renaming a loop variable, which would
    // silently disarm the scan) forces a deliberate visit to this table.
    expect(read).toEqual(surface.expected);
    const declared = surface.keys();
    expect(declared.length, `${surface.declaredBy} resolved to no keys — the guard would be vacuous`).toBeGreaterThan(0);
    expect(read.filter((k) => !declared.includes(k))).toEqual([]);
  });

  it('covers every receiver in the source that is not explicitly excused', () => {
    // Without this, a NEW receiver (a new loop variable over a new collection)
    // would carry undeclared reads with nothing to notice — the table only
    // guards what the table lists.
    const receivers = [...new Set([...RULE_CODE.matchAll(/\b([a-z][\w$]*)\??\.[A-Za-z_$]/g)].map((m) => m[1]))];
    const tabled = new Set([...READ_SURFACES.map((s) => s.receiver), ...Object.keys(NOT_SCHEMA_RECEIVERS)]);
    // Locals whose "keys" are JS methods / this file's own plumbing, not metadata.
    const PLUMBING = new Set([
      'findings', 'objects', 'permissionSets', 'privateObjects', 'withoutCompany', 'grantedObjects', 'stackSetNames',
      'records', 'reason', 'until', 'setName', 'flsKey', 'opts', 'path', 'i', 'e', 'fields', 'crm_opportunity',
      'flsGraph', // #16108: the shared object index — `.has` / `.get`, JS Map methods.
      'flsField', // #16108: the key's remainder, a string — `.length`, a JS property.
      'remainder', // #23549: an unqualified key's text after its '.', a string — `.length` / `.includes`.
      'declared', // #16108: one object's sorted field-name list — `.length` / `.slice` / `.join`.
      'candidates', // #23100: `resolveCbpRelation`'s candidate list — `.length`, a JS property.
      'cbpCandidates', // #23100: one object's required master_detail list — `.length` / `.map`, JS methods.
      'declaredCapabilities', // #18535: the stack's own capability list — `.length`, a JS property.
      // #23210: the merged-shape pass's own collections — JS Map / Set / Array methods.
      'bodies', 'entries', 'targets', 'owners', 'extensions', 'byCarrier', 'writers', 'tiedWriters',
      'merged', 'baseFields', 'blamed',
      // #25760: the controlled-by-parent owner arm's own collections and the predicate string.
      'cbpDetails', // #26591: the resolving details by name — JS Map methods.
      'policies', // one set's `rowLevelSecurity` records — `.length`, a JS property.
      'predicate', // a policy's `using` / `check` text, a string — `.trim`.
      // #27472: `externalOwnershipGap`'s answer — `.column`, a field of that helper's own return value.
      'ownershipGap',
      // #29544: the inert-mask arm's list of unbound bits — `.filter` / `.join` / `.length`, JS methods.
      'inertBits',
      // #30303: the shared extension fold's own collections (`object-graph.ts`, scanned with this rule) —
      // JS Map / Set / Array methods, and `other.carrier`, the fold's own record of a package's entry.
      'byTarget', 'kept', 'other', 'list', 'lastWriter', 'tiedKeys', 'tied',
      // #30905: `cbpMasterCandidates`' required-master list (`.length`, a JS property) and the spec
      // resolver's answer (`controlledByParentMasterOf`: `.field` / `.optional`, fields of its own return value).
      'requiredMasters', 'master',
      // #31998: the role-word extension walk's finding path (`….fieldPatches.${fieldName}.label`), a template
      // segment and not a receiver.
      'fieldPatches',
      // #33494: the fold's `stored` parameter, the host's list of other packages' published extensions
      // (`StoredObjectExtension[]`) — `.forEach`, a JS Array method; each entry is read by `collect` as `ext`.
      'stored',
      // Ruling 6912661484, step 2 (`pushCrossSetFieldReopen`): the capability-gated field index and one
      // object's set of it (JS Map / Set methods), a field's `requiredPermissions` array (`.length`),
      // `objectWideFieldVote`'s answer (`.bit` / `.via` / `.editable`, fields of that helper's own return
      // value), and the wildcard arm's list of the bits it names (`.join`).
      'capabilityGated', 'gated', 'required', 'vote', 'bits',
      // The user-sentence names (`userTextName` / `userTextNamesOf`, ruling of record on analysis
      // 7397883558, option B): a label string (`.trim`), the served objects by name (JS Map methods),
      // a qualified field key (`.indexOf` / `.slice`), the resolver itself (`.object` / `.field`, its own
      // methods, held as `names` and `userNames`), and the names a push helper is handed (`.permissionSet`
      // / `.policy` / `.field`, fields of this file's own parameter type).
      'label', 'byName', 'qualifiedKey', 'names', 'userNames', 'shown',
    ]);
    expect(receivers.filter((r) => !tabled.has(r) && !PLUMBING.has(r))).toEqual([]);
  });
});

/**
 * ── The two surfaces this rule deliberately does NOT read (#5017) ───────────
 *
 * Each is pinned against the schema fact that makes it unreachable, so "put
 * the fallback back, just in case" fails a test with the evidence attached
 * rather than passing quietly.
 */
const MANIFEST = { id: 'com.example.security-probe', name: 'security_probe', version: '1.0.0', type: 'app' } as const;

/** Does the schema refuse any KEY in this stack (as opposed to any VALUE)? */
function unrecognizedKeysIn(stack: unknown): string[] {
  const result = ObjectStackSchema.safeParse(stack);
  if (result.success) return [];
  return result.error.issues
    .filter((i) => i.code === 'unrecognized_keys')
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
}

describe('validateSecurityPosture — undeclared keys are the schema’s job, not this rule’s (#5017)', () => {
  it('there is no `objects[].security` envelope: the OWD dials are declared FLAT', () => {
    const objectKeys = Object.keys(ObjectSchema.shape);
    expect(objectKeys).not.toContain('security');
    expect(objectKeys).toEqual(expect.arrayContaining(['sharingModel', 'publicSharing']));

    // And `ObjectSchema` is strict, so this is not a silent strip: a stack
    // nesting the OWD under `security` is REFUSED, by name.
    expect(
      unrecognizedKeysIn({
        manifest: MANIFEST,
        objects: [{ name: 'ok_obj', label: 'OK', fields: { a: { type: 'text', label: 'A' } }, security: { sharingModel: 'private' } }],
      }).join(' '),
    ).toMatch(/Unrecognized key\(s\) on this object: `security`/);

    // So the lint reads `sharingModel` and nothing else. An author who nested
    // it gets `security-owd-unset` from here (the OWD really is unset on the
    // only key that carries one) and a named refusal from the schema — instead
    // of a silent all-clear from a fallback onto a surface that is not there.
    expect(rulesOf({ objects: [{ name: 'ok_obj', security: { sharingModel: 'private' } }] })).toEqual([
      SECURITY_OWD_UNSET,
    ]);
    expect(rulesOf({ objects: [{ name: 'ok_obj', sharingModel: 'private' }] })).toEqual([]);
  });

  it('`fields[].reference_to` is a rejected alias of `reference`', () => {
    const fieldKeys = Object.keys(FieldSchema.shape);
    expect(fieldKeys).toContain('reference');
    expect(fieldKeys).not.toContain('reference_to');
    expect(
      unrecognizedKeysIn({
        manifest: MANIFEST,
        objects: [
          {
            name: 'child', label: 'Child', sharingModel: 'controlled_by_parent',
            fields: { parent_ref: { type: 'master_detail', label: 'Parent', reference_to: 'parent_obj' } },
          },
        ],
      }).join(' '),
    ).toMatch(/Unrecognized key\(s\) on this field: `reference_to`/);

    // The finding still fires either way — `reference_to` only ever fed the
    // master's NAME into the message. On the canonical spelling that name is
    // there; on the rejected one the rule now says "master_detail" without a
    // target, and the schema says which key to fix.
    const withAlias = validateSecurityPosture({
      objects: [{ name: 'child', sharingModel: 'private', fields: [{ name: 'p', type: 'master_detail', reference_to: 'parent_obj' }] }],
      permissions: [{ name: 'ps', objects: { other: { allowRead: true } } }],
    }).filter((f) => f.rule === SECURITY_MASTER_DETAIL_UNGRANTED);
    expect(withAlias).toHaveLength(1);
    expect(withAlias[0].message).not.toContain('parent_obj');

    const withCanonical = validateSecurityPosture({
      objects: [{ name: 'child', sharingModel: 'private', fields: [{ name: 'p', type: 'master_detail', reference: 'parent_obj' }] }],
      permissions: [{ name: 'ps', objects: { other: { allowRead: true } } }],
    }).filter((f) => f.rule === SECURITY_MASTER_DETAIL_UNGRANTED);
    expect(withCanonical).toHaveLength(1);
    expect(withCanonical[0].message).toContain('"parent_obj"');
  });
});

/**
 * ── Reachability: every branch is reachable without an undeclared key ────────
 */
function pushedRuleIds(): string[] {
  const sites = RULE_CODE.split('findings.push({').slice(1);
  return sites.map((block, i) => {
    const ruleConst = /rule:\s*([A-Z_][A-Z0-9_]*)/.exec(block)?.[1];
    if (!ruleConst) throw new Error(`findings.push site #${i} has no literal \`rule:\` — the guard cannot map it`);
    const id = RULE_IDS[ruleConst];
    if (!id) throw new Error(`findings.push site #${i} emits unknown rule id \`${ruleConst}\``);
    return id;
  });
}

const RULE_IDS: Record<string, string> = {
  SECURITY_OWD_UNSET,
  SECURITY_OWD_ALIAS,
  SECURITY_PRIVATE_NO_READABLE_OWNER,
  SECURITY_WILDCARD_VAMA,
  SECURITY_ANCHOR_HIGH_PRIVILEGE,
  SECURITY_ROLE_WORD,
  SECURITY_BOOK_AUDIENCE_UNKNOWN_SET,
  SECURITY_PRIVATE_NO_READSCOPE,
  SECURITY_COMPANY_SCOPE_NO_COMPANY,
  SECURITY_MASTER_DETAIL_UNGRANTED,
  SECURITY_FLS_UNQUALIFIED_KEY,
  SECURITY_FLS_UNKNOWN_FIELD,
  SECURITY_GRANT_EXPIRED_AT_AUTHORING,
  SECURITY_DELEGATION_MISSING_REASON,
  SECURITY_CBP_NO_RELATION,
  SECURITY_CBP_AMBIGUOUS_RELATION,
  SECURITY_MODIFY_ALL_DELETE_WITHHELD,
  SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN,
  SECURITY_UPDATE_POLICY_NO_CHECK,
  SECURITY_CBP_MASTER_REFERENCE_HIDDEN,
  SECURITY_CROSS_SET_FIELD_REOPEN,
};

const TEXT_FIELD = { a: { type: 'text', label: 'A' } } as const;
const objectFixture = (extra: Record<string, unknown>) => ({ label: 'X', fields: TEXT_FIELD, ...extra });

/**
 * One fixture per rule. Every one is a full stack put through
 * `unrecognizedKeysIn` below — values the schema refuses are allowed (that is
 * what half these rules are FOR), keys it refuses are not.
 */
const REACHABILITY_CORPUS: Array<{ label: string; stack: Record<string, unknown> }> = [
  { label: 'owd-unset', stack: { objects: [objectFixture({ name: 'leave_request' })] } },
  { label: 'owd-alias (retired value)', stack: { objects: [objectFixture({ name: 'leave_request', sharingModel: 'read' })] } },
  { label: 'owd-alias (non-canonical value)', stack: { objects: [objectFixture({ name: 'leave_request', sharingModel: 'nonsense' })] } },
  { label: 'private-no-readable-owner', stack: { objects: [objectFixture({ name: 'crm_asset', sharingModel: 'private', ownership: 'business_unit' })] } },
  { label: 'company-scope-no-company', stack: { objects: [objectFixture({ name: 'crm_rate', sharingModel: 'public_read', ownership: 'org' })], permissions: [{ name: 'ps', label: 'PS', objects: { crm_rate: { allowRead: true, readScope: 'company' } } }] } },
  { label: 'fls-unqualified-key', stack: { permissions: [{ name: 'ps', label: 'PS', objects: {}, fields: { budget: { readable: true } } }] } },
  {
    label: 'fls-unknown-field',
    stack: {
      objects: [objectFixture({ name: 'crm_account', sharingModel: 'public_read' })],
      permissions: [{ name: 'ps', label: 'PS', objects: {}, fields: { 'crm_account.gone': { readable: false } } }],
    },
  },
  { label: 'wildcard-vama', stack: { permissions: [{ name: 'ps', label: 'PS', objects: { '*': { viewAllRecords: true } } }] } },
  {
    label: 'modify-all-delete-withheld',
    stack: { permissions: [{ name: 'ps', label: 'PS', objects: { item: { allowEdit: true, allowDelete: false, modifyAllRecords: true } } }] },
  },
  {
    label: 'cross-set-field-reopen',
    stack: {
      objects: [{ name: 'deal', label: 'Deal', sharingModel: 'private', fields: { amount: { type: 'number', label: 'Amount' } } }],
      permissions: [
        { name: 'ps', label: 'PS', objects: { deal: { allowRead: true } }, fields: { 'deal.amount': { readable: false, editable: false } } },
        { name: 'auditor', label: 'Auditor', objects: { deal: { allowRead: true, viewAllFields: true } } },
      ],
    },
  },
  {
    // A USING-only `update` policy keyed on the caller's `owner_id`, no `check`:
    // every key the arm reads (`rowLevelSecurity[].{name,operation,using,check,enabled}`)
    // is one an author can legally write.
    label: 'update-policy-no-check',
    stack: {
      permissions: [{
        name: 'ps', label: 'PS', objects: {},
        rowLevelSecurity: [{ name: 'own_deals', object: 'deal', operation: 'update', using: 'owner_id == current_user.id', enabled: true }],
      }],
    },
  },
  {
    label: 'anchor-high-privilege',
    stack: { permissions: [{ name: 'ps', label: 'PS', isDefault: true, objects: { '*': { modifyAllRecords: true } } }] },
  },
  { label: 'role-word (identifier)', stack: { objects: [objectFixture({ name: 'user_role', sharingModel: 'private' })] } },
  { label: 'role-word (label)', stack: { objects: [objectFixture({ name: 'user_duty', label: 'User Role', sharingModel: 'private' })] } },
  // [#18306] Not a new push site — the same two branches, reached through the
  // field-group surface. It earns its place in THIS corpus for the other
  // guarantee the corpus makes: that the keys the rule reads are keys an
  // author can legally write, which is the claim `group.key` / `group.label`
  // rests on.
  {
    label: 'role-word (field-group key)',
    stack: { objects: [objectFixture({ name: 'user_duty', sharingModel: 'private', fieldGroups: [{ key: 'role_info', label: 'Assignment' }] })] },
  },
  {
    label: 'role-word (field-group label)',
    stack: { objects: [objectFixture({ name: 'user_duty', sharingModel: 'private', fieldGroups: [{ key: 'assignment', label: 'Account & Role' }] })] },
  },
  {
    label: 'book-audience-unknown-set',
    stack: { books: [{ name: 'guide', label: 'Guide', slug: 'guide', groups: [], audience: { permissionSet: 'nobody_declares_this' } }] },
  },
  {
    label: 'private-no-readscope',
    stack: {
      objects: [objectFixture({ name: 'todo', sharingModel: 'private' })],
      permissions: [{ name: 'ps', label: 'PS', objects: { todo: { allowRead: true } } }],
    },
  },
  {
    label: 'master-detail-ungranted',
    stack: {
      objects: [
        objectFixture({
          name: 'line_item', sharingModel: 'controlled_by_parent',
          fields: { parent_ref: { type: 'master_detail', label: 'Parent', reference: 'invoice' } },
        }),
      ],
      permissions: [{ name: 'ps', label: 'PS', objects: { invoice: { allowRead: true } } }],
    },
  },
  {
    label: 'cbp-no-relation',
    stack: {
      objects: [objectFixture({ name: 'line_item', sharingModel: 'controlled_by_parent' })],
    },
  },
  {
    label: 'cbp-ambiguous-relation',
    stack: {
      objects: [
        objectFixture({
          name: 'contract', sharingModel: 'controlled_by_parent',
          // [#23100] Two required master_details — the one tie left after the
          // retired tiers (two required lookups now reach the no-relation site).
          fields: {
            account: { type: 'master_detail', label: 'Account', reference: 'account', required: true },
            contact: { type: 'master_detail', label: 'Contact', reference: 'contact', required: true },
          },
        }),
      ],
    },
  },
  {
    // [#25760] A resolving controlled_by_parent detail with no opt-in, and an
    // `update` policy keyed on the caller — every key the arm reads
    // (`rowLevelSecurity[].{name,object,operation,using,check,enabled}` and
    // the detail's `sharing`) is one an author can legally write.
    label: 'cbp-owner-policy-without-opt-in',
    stack: {
      objects: [
        objectFixture({ name: 'invoice', sharingModel: 'private' }),
        objectFixture({
          name: 'line_item', sharingModel: 'controlled_by_parent',
          fields: { invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice', required: true } },
        }),
      ],
      permissions: [{
        name: 'ps', label: 'PS', objects: {},
        rowLevelSecurity: [{ name: 'own_lines', object: 'line_item', operation: 'update', using: 'owner_id == current_user.id', enabled: true }],
      }],
    },
  },
  {
    // [#26591] The same rule's second push site: an opted-in detail whose
    // `update` policy keys the caller on its own user field, which the opt-in
    // (the stored `owner_id` only) does not admit.
    label: 'cbp-caller-policy-off-owner-column',
    stack: {
      objects: [
        objectFixture({ name: 'invoice', sharingModel: 'private' }),
        objectFixture({
          name: 'line_item', sharingModel: 'controlled_by_parent',
          sharing: { controlledByParent: { ownerMayEdit: true } },
          fields: {
            invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice', required: true },
            assignee: { type: 'user', label: 'Assignee', reference: 'sys_user' },
          },
        }),
      ],
      permissions: [{
        name: 'ps', label: 'PS', objects: {},
        rowLevelSecurity: [{ name: 'assigned_lines', object: 'line_item', operation: 'update', using: 'assignee == current_user.id', enabled: true }],
      }],
    },
  },
  {
    // A resolving controlled_by_parent detail whose master reference a set
    // hides; every key the arm reads (`fields[KEY].readable`) is authorable.
    label: 'cbp-master-reference-hidden',
    stack: {
      objects: [
        objectFixture({ name: 'invoice', sharingModel: 'private' }),
        objectFixture({
          name: 'line_item', sharingModel: 'controlled_by_parent',
          fields: { invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice', required: true } },
        }),
      ],
      permissions: [{ name: 'ps', label: 'PS', objects: {}, fields: { 'line_item.invoice': { readable: false, editable: true } } }],
    },
  },
  {
    label: 'grant-expired-at-authoring',
    stack: { data: [{ object: 'sys_user_position', records: [{ user_id: 'u1', position: 'p', valid_until: '2020-01-01T00:00:00Z' }] }] },
  },
  {
    label: 'delegation-missing-reason',
    // sys_user_position, NOT sys_user_permission_set: `delegated_from` was
    // retired from the permission-set table (#9730), and the D3 branch is
    // scoped to the position table with it — a permission-set fixture can no
    // longer reach this push site at all.
    stack: { data: [{ object: 'sys_user_position', records: [{ user_id: 'u1', position: 'approver', delegated_from: 'u2' }] }] },
  },
];

describe('validateSecurityPosture — every branch is reachable without an undeclared key (meta-test, #5017)', () => {
  it.each(REACHABILITY_CORPUS)('$label: the fixture uses only keys the spec declares', ({ stack }) => {
    expect(unrecognizedKeysIn({ manifest: MANIFEST, ...stack })).toEqual([]);
  });

  it('maps every `findings.push` site in the source', () => {
    // 16 since #23268: the external dial's alias and wider-than-internal sites left with the key.
    // 17 since #25575: allowDelete: false beside modifyAllRecords: true.
    // 18 since #25760: an owner-keyed update policy on a controlled_by_parent detail that has not opted in.
    // 19 since #26591: the same rule id, for a policy keyed only on a column the opt-in does not admit.
    // 20 since #29544: a field mask its own set's Modify All makes inert (retired in v19, #36055).
    // 21: a caller-keyed update policy that declares no check (ADR-0058 D4, info).
    // 22: a set's readable: false on a controlled_by_parent detail's master reference.
    // 23: a field one set hides, re-opened by another set's viewAllFields (ruling 6912661484, steps 2 and 3).
    // 22 since #36055: the inert-mask site retired.
    // 23: a private object owned by a business unit (ADR-0117 D1).
    // 24: the record scope `company` where no record names a company (ADR-0117 D6).
    expect(pushedRuleIds()).toHaveLength(24);
  });

  it('reaches every `findings.push` site from that corpus', () => {
    // [#8310] Both exported rules of this module: `pushedRuleIds()` scans the
    // whole source file, so the corpus must drive the whole file too.
    const emitted = new Set(
      REACHABILITY_CORPUS.flatMap(({ stack }) => [
        ...validateSecurityPosture(stack, { nowMs: Date.parse('2026-07-10T12:00:00Z') }),
        ...validateSecurityRoleWord(stack),
      ].map((f) => f.rule)),
    );
    expect(
      [...new Set(pushedRuleIds())].filter((id) => !emitted.has(id)),
      'a branch no key-legal stack can reach must be deleted, not kept "just in case" (#5017)',
    ).toEqual([]);
  });
});

describe('[#22161] one-line verdicts — the rule ids this file shortened', () => {
  it('every verdict the cases above fired for those ids is one line of at most 200 characters', () => {
    // The coverage control first: each shortened id fired at least once, so
    // the shape assertion below cannot pass over an empty record.
    expect([...new Set(firedShortened.map((f) => f.rule))].sort()).toEqual([...SHORTENED_RULE_IDS].sort());
    for (const f of firedShortened) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  // What each verdict stopped saying, which `os explain RULE_ID` now prints.
  const MOVED: Record<string, readonly string[]> = {
    [SECURITY_CBP_AMBIGUOUS_RELATION]: ['ADR-0055 §1', 'exactly one', 'INVALID_METADATA', 'security boundary'],
    [SECURITY_FLS_UNKNOWN_FIELD]: ['PermissionEvaluator.getFieldPermissions', 'stays as readable and as editable', 'field rename', 'security-fls-unqualified-key'],
    [SECURITY_CBP_NO_RELATION]: ['ADR-0055', 'INVALID_METADATA', 'unusable rather than merely locked down'],
    [SECURITY_MASTER_DETAIL_UNGRANTED]: ['`controlled_by_parent`', 'SEPARATE gate', "can't submit the", 'wildcard'],
    [SECURITY_OWD_ALIAS]: ["'read_write'", "'full'", "'publicSharing'", "'allowedAudiences'", 'fails CLOSED'],
    [SECURITY_DELEGATION_MISSING_REASON]: ['ADR-0091 D3', 'dual audit trail', '`granted_by`', '`sys_user_position`'],
  };

  it('covers exactly the shortened ids', () => {
    expect(Object.keys(MOVED).sort()).toEqual([...SHORTENED_RULE_IDS].sort());
  });

  it.each([...SHORTENED_RULE_IDS])('`os explain %s` carries what its verdict no longer says', (rule) => {
    const explanation = explainRule(rule);
    expect(explanation, `no \`os explain ${rule}\` entry`).toBeDefined();
    const text = explanation!.paragraphs.join('\n');
    for (const fact of MOVED[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 13: the `fix:` line. Each of these ids names its remedy in one
// line; the tier precedence, the sys_* / isSystem alternative, what each
// baseline means, what a field rename did to the mask and where an app-level
// admin set belongs are the ids' explanations. The FLS line names the nearest
// column instead of listing the object's fields.
describe('[#22161] one-line fixes — the rule ids this file shortened', () => {
  it('every `fix:` line the cases above fired for those ids is one line of at most 200 characters', () => {
    // Coverage control: each id fired, and the FLS id with and without a
    // nearest column.
    expect([...new Set(firedFix.map((f) => f.rule))].sort()).toEqual([...ONE_LINE_FIX_IDS].sort());
    const fls = firedFix.filter((f) => f.rule === SECURITY_FLS_UNKNOWN_FIELD);
    expect(fls.some((f) => f.hint.includes('is the nearest'))).toBe(true);
    expect(fls.some((f) => !f.hint.includes('is the nearest'))).toBe(true);
    for (const f of firedFix) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('the FLS line names the nearest declared or injected column', () => {
    const hintFor = (key: string, perm: Record<string, unknown> = { readable: false }) =>
      validateSecurityPosture({
        objects: [
          {
            name: 'crm_account',
            label: 'Account',
            sharingModel: 'public_read',
            fields: { name: { type: 'text' }, description: { type: 'textarea' } },
          },
        ],
        permissions: [
          { name: 'sales_rep', label: 'Sales Rep', objects: { crm_account: { allowRead: true } }, fields: { [key]: perm } },
        ],
      }).find((f) => f.rule === SECURITY_FLS_UNKNOWN_FIELD)!.hint;
    expect(hintFor('crm_account.descriptio')).toBe(
      "Point the key at a field \"crm_account\" declares ('crm_account.description' is the nearest), or delete " +
        'the entry if the field is gone',
    );
    // A registry-injected column resolves too, so it is a candidate as well.
    expect(hintFor('crm_account.created_att', { readable: true })).toContain("'crm_account.created_at' is the nearest");
    // Nothing close: the line names no column rather than a wrong one.
    expect(hintFor('crm_account.zzzzzzzz')).toBe(
      'Point the key at a field "crm_account" declares, or delete the entry if the field is gone',
    );
  });

  const MOVED_FROM_FIX: Record<string, readonly string[]> = {
    [SECURITY_CBP_AMBIGUOUS_RELATION]: [
      '`ObjectSchema.create()` makes every `master_detail` on such an object required',
    ],
    [SECURITY_MASTER_DETAIL_UNGRANTED]: ['named `sys_*` or set `isSystem: true`'],
    [SECURITY_CBP_NO_RELATION]: ["'private' (the owner plus explicit shares)", 'An object with no master decides its own baseline'],
    [SECURITY_FLS_UNKNOWN_FIELD]: [
      'an entry that cannot match is not protection',
      'renaming the key is the fix',
      'the mask has been off since that rename',
    ],
    [SECURITY_WILDCARD_VAMA]: [
      "Only the platform's own admin set may combine the two",
      'ADR-0066',
      'ADR-0090 D9',
      'binds to a position of their own choosing',
    ],
  };

  it('covers exactly the ids whose `fix:` line was shortened', () => {
    expect(Object.keys(MOVED_FROM_FIX).sort()).toEqual([...ONE_LINE_FIX_IDS].sort());
  });

  it.each([...ONE_LINE_FIX_IDS])('`os explain %s` carries what its `fix:` line no longer says', (rule) => {
    const explanation = explainRule(rule);
    expect(explanation, `no \`os explain ${rule}\` entry`).toBeDefined();
    const text = explanation!.paragraphs.join('\n');
    for (const fact of MOVED_FROM_FIX[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});
