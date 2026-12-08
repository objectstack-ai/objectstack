// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validateSemanticRoles as validateSemanticRolesUnrecorded,
  FIELD_GROUP_UNDECLARED,
  FIELD_GROUP_EMPTY,
  FIELD_GROUP_SHADOWED,
  FIELD_GROUP_MEMBER_UNKNOWN,
  SEMANTIC_ROLE_FIELD_UNKNOWN,
  SEMANTIC_ROLE_FIELD_UNPROVISIONED,
} from './validate-semantic-roles';
import { explainRule } from './rule-explanations.js';

// [#22161] Each `semantic-role-field-unprovisioned` finding is one verdict
// sentence; the reasoning it used to carry is
// `os explain semantic-role-field-unprovisioned`. Every direct call below
// records what it fired, and the last cases in this file hold each recorded
// verdict of that id to one line of at most 200 characters — every firing
// variant this suite exercises, not a chosen few. Run the whole file: those
// cases read what the cases above fired.
const fired: Array<{ rule: string; message: string }> = [];
const validateSemanticRoles: typeof validateSemanticRolesUnrecorded = (...args) => {
  const findings = validateSemanticRolesUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

const stack = (objects: unknown) => ({ objects });

describe('validateSemanticRoles (ADR-0085)', () => {
  it('passes a clean object', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'account',
      stageField: 'status',
      highlightFields: ['name', 'status'],
      fieldGroups: [{ key: 'basic', label: 'Basic' }],
      fields: {
        // `code` keeps the group visible on detail pages: `name` is the
        // record title (page H1, never in the body) so a name-only group
        // would trip rule (d).
        name: { type: 'text', group: 'basic' },
        code: { type: 'text', group: 'basic' },
        status: { type: 'select' },
      },
    }]));
    expect(findings).toEqual([]);
  });

  it('flags a Field.group referencing an undeclared group', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'account',
      fieldGroups: [{ key: 'basic', label: 'Basic' }],
      fields: {
        name: { type: 'text', group: 'basic' },
        vat: { type: 'text', group: 'billling' }, // typo
      },
    }]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: FIELD_GROUP_UNDECLARED,
      path: 'objects[0].fields.vat.group',
    });
    expect(findings[0].message).toContain('billling');
  });

  it('flags a declared group no field references', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'account',
      fieldGroups: [
        { key: 'basic', label: 'Basic' },
        { key: 'unused', label: 'Unused' },
      ],
      fields: { name: { type: 'text', group: 'basic' } },
    }]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: FIELD_GROUP_EMPTY });
    expect(findings[0].message).toContain('unused');
  });

  it('[#27069] a group carrying relatedList is a body table, not an empty section: rules (b) and (d) skip it', () => {
    // The card's own shape: a group that places a related list holds no
    // fields, and the parse refuses a field that names it. Before the
    // exemption rule (b) told the author to assign a field to it.
    const groups = [
      { key: 'basics', label: 'Basics' },
      { key: 'lines', label: 'Lines', relatedList: 'quote_line.quote' },
    ];
    const clean = validateSemanticRoles(stack([{
      name: 'quote',
      highlightFields: ['name'],
      fieldGroups: groups,
      fields: { name: { type: 'text', group: 'basics' }, code: { type: 'text', group: 'basics' } },
    }]));
    expect(clean, JSON.stringify(clean)).toEqual([]);
    // Control: the same group WITHOUT relatedList is still an empty section.
    const control = validateSemanticRoles(stack([{
      name: 'quote',
      highlightFields: ['name'],
      fieldGroups: [groups[0], { key: 'lines', label: 'Lines' }],
      fields: { name: { type: 'text', group: 'basics' }, code: { type: 'text', group: 'basics' } },
    }]));
    expect(control.map((f) => [f.rule, f.message.includes('"lines"')])).toEqual([[FIELD_GROUP_EMPTY, true]]);
  });

  // objectstack#35849 — the default record page draws no highlight strip and
  // leaves every grouped field in its group (objectstack#35891), so a group
  // whose members are all highlights IS drawn on the detail page. Rule (d)
  // used to hide the first six highlights from the body and warn here.
  it('rule d no longer counts highlights as hidden from the body (objectstack#35849)', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'zoo',
      highlightFields: ['name', 'status', 'amount'],
      fieldGroups: [
        { key: 'basics', label: 'Basics' },
        { key: 'money', label: 'Money' },
      ],
      fields: {
        name: { type: 'text' },
        status: { type: 'select', group: 'basics' },
        code: { type: 'text', group: 'basics' },
        amount: { type: 'number', group: 'money' },
      },
    }]));
    expect(findings).toEqual([]);

    // Every one of the six strip positions: a group holding only that
    // highlight is drawn, so nothing is flagged.
    for (const position of [1, 2, 3, 4, 5, 6]) {
      const strip = ['a', 'b', 'c', 'd', 'e', 'f'];
      const owner = strip[position - 1];
      const clean = validateSemanticRoles(stack([{
        name: 'lead',
        highlightFields: strip,
        fieldGroups: [{ key: 'basics', label: 'Basics' }, { key: 'assignment', label: 'Assignment' }],
        fields: {
          name: { type: 'text', group: 'basics' }, notes: { type: 'textarea', group: 'basics' },
          ...Object.fromEntries(strip.map((n) => [n, { type: 'text', ...(n === owner ? { group: 'assignment' } : {}) }])),
        },
      }]));
      expect(clean, `position ${position}`).toEqual([]);
    }
  });

  it('rule d still flags a group that holds only the record title', () => {
    // A group holding only the record title never renders in the body: the
    // title is the page heading.
    const titleOnly = validateSemanticRoles(stack([{
      name: 'doc',
      highlightFields: ['title', 'status'],
      fieldGroups: [{ key: 'head', label: 'Head' }],
      fields: { title: { type: 'text', group: 'head' }, status: { type: 'select' } },
    }]));
    expect(titleOnly).toHaveLength(1);
    expect(titleOnly[0]).toMatchObject({ severity: 'warning', rule: FIELD_GROUP_SHADOWED, path: 'objects[0].fieldGroups' });
    expect(titleOnly[0]?.message).toContain('"head"');

    // Hidden members don't keep a group "visible": a group whose only
    // NON-hidden member is the title is still shadowed.
    const hiddenMember = validateSemanticRoles(stack([{
      name: 'mix',
      highlightFields: ['amount'],
      fieldGroups: [{ key: 'head', label: 'Head' }],
      fields: {
        name: { type: 'text', group: 'head' },
        amount: { type: 'number' },
        legacy: { type: 'text', group: 'head', hidden: true },
      },
    }]));
    expect(hiddenMember).toHaveLength(1);
    expect(hiddenMember[0]?.rule).toBe(FIELD_GROUP_SHADOWED);

    // Control: the same group with a second visible member is drawn.
    const withSecond = validateSemanticRoles(stack([{
      name: 'mix',
      highlightFields: ['amount'],
      fieldGroups: [{ key: 'head', label: 'Head' }],
      fields: {
        name: { type: 'text', group: 'head' },
        code: { type: 'text', group: 'head' },
        amount: { type: 'number' },
      },
    }]));
    expect(withSecond).toEqual([]);
  });

  // #6326 — rule (d)'s title resolution used to read
  // `[nameField, primaryField, displayNameField]`. `primaryField` is declared
  // NOWHERE in `packages/spec`: measured on 17.0.0-rc.5,
  // `ObjectSchema.safeParse` returns `unrecognized_keys: ['primaryField']` and
  // `ObjectSchema.create()` throws, so the entry could never match on an object
  // the spec accepts, while advertising a title pointer authors cannot write.
  // `nameField` is ADR-0079's canonical one; the entry is gone.
  //
  // The fixture is DELIBERATELY off-spec — that is what is under test.
  // `validateSemanticRoles` lints metadata as AUTHORED, so a schema-rejected
  // key can physically reach it; the assertion is that it is IGNORED. Do not
  // make the fixture schema-valid: that deletes the coverage.
  //
  // The pair below is the discriminating one: group "head" holds only
  // `ref_no`. Read as the title → the group is shadowed. Not read → `ref_no`
  // is an ordinary field the body draws → clean. No field here is one of the
  // conventional fallbacks (name/full_name/title/subject/display_name), and
  // none is an injected system column, so nothing else can supply a title.
  // (Before objectstack#35849 the pair discriminated through the six-entry
  // strip instead; the strip no longer hides anything.)
  it('ignores primaryField in title resolution; nameField still resolves (#6326)', () => {
    const withPhantomKey = validateSemanticRoles(stack([{
      name: 'ledger_entry',
      primaryField: 'ref_no',
      highlightFields: ['ref_no', 'a'],
      fieldGroups: [{ key: 'head', label: 'Head' }],
      fields: { ref_no: { type: 'text', group: 'head' }, a: { type: 'text' } },
    }]));
    // Goes red the moment the `primaryField` entry returns to the chain:
    // `ref_no` would become the title and one FIELD_GROUP_SHADOWED finding
    // would appear.
    expect(withPhantomKey).toEqual([]);

    // Paired positive — the SAME shape with the one declarable pointer. This
    // proves the assertion above is about `primaryField` being ignored, not
    // about the rule being inert on this fixture.
    const withNameField = validateSemanticRoles(stack([{
      name: 'ledger_entry',
      nameField: 'ref_no',
      highlightFields: ['ref_no', 'a'],
      fieldGroups: [{ key: 'head', label: 'Head' }],
      fields: { ref_no: { type: 'text', group: 'head' }, a: { type: 'text' } },
    }]));
    // Indexed rather than `.map((f) => f.rule)` on purpose: this file's
    // relative import of the module under test omits the `.js` extension, so
    // under NodeNext every symbol it names degrades to `any` (TS2835) and each
    // callback over a finding adds a TS7006 to the package's TEST_DEBT ledger.
    // Same assertion strength, no new ledger entry.
    expect(withNameField).toHaveLength(1);
    expect(withNameField[0]?.rule).toBe(FIELD_GROUP_SHADOWED);
    expect(withNameField[0]?.message).toContain('head');
  });

  it('flags stageField pointing at a missing field; false is fine', () => {
    const bad = validateSemanticRoles(stack([{
      name: 'lead', stageField: 'pipeline', fields: { status: {} },
    }]));
    expect(bad).toHaveLength(1);
    expect(bad[0]).toMatchObject({ rule: SEMANTIC_ROLE_FIELD_UNKNOWN, path: 'objects[0].stageField' });

    const optedOut = validateSemanticRoles(stack([{
      name: 'lead', stageField: false, fields: { status: {} },
    }]));
    expect(optedOut).toEqual([]);
  });

  // [#15254] `highlightFields` EXISTENCE — and the `compactLayout` alias read
  // that went with it — moved to `validate-object-field-refs.ts`, where it
  // gates instead of advising. The assertions that used to live here moved
  // with it (`validate-object-field-refs.test.ts`); the boundary they now pin
  // from THIS side is below, under "the existence clause that moved out".
  it('stays silent on a dangling highlightFields entry — no longer this rule\'s (#15254)', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'account',
      highlightFields: ['name', 'industy'], // typo
      fields: { name: {}, industry: {} },
    }]));
    expect(findings, JSON.stringify(findings)).toEqual([]);
  });

  it('accepts objects as a name-keyed map and tolerates junk shapes', () => {
    const findings = validateSemanticRoles(stack({
      account: { stageField: 'nope', fields: {} },
    }));
    expect(findings).toHaveLength(1);
    expect(validateSemanticRoles({})).toEqual([]);
    expect(validateSemanticRoles(stack(null))).toEqual([]);
    expect(validateSemanticRoles(stack([null, 'junk', 42]))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// [#5378] A semantic role may point at a registry-injected system column.
//
// The pointer is LIVE — the column exists at render time — so the "is not a
// field on this object" warning was a false finding, and an expensive one: it
// pushed hotcrm#548 into declaring `owner_id` on 12 objects (6 of them purely to
// silence this warning). Existence is decided per object by the same spec
// derivation the registry's `applySystemFields` consumes, so the warning is
// still correct wherever the column really is absent.
// ---------------------------------------------------------------------------
describe('validateSemanticRoles — a group that lists its own fields', () => {
  it('counts a listing group as referenced, and judges rule (d) on its listed members', () => {
    const clean = validateSemanticRoles(stack([{
      name: 'quote',
      highlightFields: ['name'],
      fieldGroups: [{ key: 'basic', label: 'Basic', fields: ['code', 'name'] }],
      fields: { name: { type: 'text' }, code: { type: 'text' } },
    }]));
    expect(clean, JSON.stringify(clean)).toEqual([]);
    // A highlighted member is drawn in the body (#35849), so highlighting
    // `code` too leaves the group visible.
    const highlighted = validateSemanticRoles(stack([{
      name: 'quote',
      highlightFields: ['name', 'code'],
      fieldGroups: [{ key: 'basic', label: 'Basic', fields: ['code', 'name'] }],
      fields: { name: { type: 'text' }, code: { type: 'text' } },
    }]));
    expect(highlighted, JSON.stringify(highlighted)).toEqual([]);
    // A list naming only the record title is shadowed: the title is the H1.
    const shadowed = validateSemanticRoles(stack([{
      name: 'quote',
      highlightFields: ['name'],
      fieldGroups: [{ key: 'basic', label: 'Basic', fields: ['name'] }],
      fields: { name: { type: 'text' }, code: { type: 'text' } },
    }]));
    expect(shadowed.map((f) => f.rule)).toEqual([FIELD_GROUP_SHADOWED]);
  });

  it('warns on a listed name the object does not declare, at its list position', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'quote',
      fieldGroups: [{ key: 'basic', label: 'Basic', fields: ['code', 'acount'] }],
      fields: { code: { type: 'text' }, account: { type: 'text' } },
    }]));
    expect(findings).toEqual([expect.objectContaining({
      severity: 'warning',
      rule: FIELD_GROUP_MEMBER_UNKNOWN,
      path: 'objects[0].fieldGroups[0].fields[1]',
    })]);
    expect(findings[0].message).toContain('"acount"');
  });

  it('a listed injected system column is a field: no warning for owner_id', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'quote',
      fieldGroups: [{ key: 'basic', label: 'Basic', fields: ['owner_id', 'code'] }],
      fields: { code: { type: 'text' } },
    }]));
    expect(findings.filter((f) => f.rule === FIELD_GROUP_MEMBER_UNKNOWN)).toEqual([]);
  });

  it('a list that names only missing fields leaves the group empty (rule b), beside rule (e)', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'quote',
      fieldGroups: [{ key: 'basic', label: 'Basic', fields: ['code'] }, { key: 'ghost', label: 'Ghost', fields: ['gone'] }],
      fields: { code: { type: 'text' } },
    }]));
    expect(findings.map((f) => f.rule).sort()).toEqual([FIELD_GROUP_EMPTY, FIELD_GROUP_MEMBER_UNKNOWN].sort());
  });
});

// [#35323] `ObjectExtensionSchema`: an extension declares no group of its own —
// the owner declares it, and each extension field opts in with `group`. The
// served object (and the form derived from it) carries those fields under the
// owner's group, so group membership is judged over the served fields.
describe('validateSemanticRoles — fields an objectExtensions[] entry adds (#35323)', () => {
  const owner = {
    name: 'crm_account',
    fieldGroups: [{ key: 'basic', label: 'Basic' }, { key: 'risk_info', label: 'Risk' }],
    fields: { code: { type: 'text', group: 'basic' } },
  };

  it('a group whose only members an extension adds is not empty', () => {
    const findings = validateSemanticRoles({
      objects: [owner],
      objectExtensions: [{ extend: 'crm_account', fields: { risk_score: { type: 'number', group: 'risk_info' } } }],
    });
    expect(findings).toEqual([]);
  });

  it('the same reach through a package manifest, and a group listing an extension field by name', () => {
    const findings = validateSemanticRoles({
      objects: [{ ...owner, fieldGroups: [owner.fieldGroups[0], { key: 'risk_info', label: 'Risk', fields: ['risk_score'] }] }],
      packages: [
        { manifest: { id: 'com.example.app' } },
        { manifest: { id: 'com.example.risk', objectExtensions: [{ extend: 'crm_account', fields: { risk_score: { type: 'number' } } }] } },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('control: without the extension the group is still empty, and an extension of another object fills nothing', () => {
    const alone = validateSemanticRoles({ objects: [owner] });
    expect(alone.map((f) => [f.rule, f.message.includes('"risk_info"')])).toEqual([[FIELD_GROUP_EMPTY, true]]);
    const elsewhere = validateSemanticRoles({
      objects: [owner],
      objectExtensions: [{ extend: 'crm_contact', fields: { risk_score: { type: 'number', group: 'risk_info' } } }],
    });
    expect(elsewhere.map((f) => [f.rule, f.message.includes('"risk_info"')])).toEqual([[FIELD_GROUP_EMPTY, true]]);
  });
});

describe('validateSemanticRoles — injected system columns (#5378)', () => {
  // The issue's acceptance criterion #2, verbatim.
  it('does not warn on highlightFields: [owner_id] for an injection-only object', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'crm_contact',
      highlightFields: ['name', 'owner_id'],
      fields: { name: {} },
    }]));
    expect(findings).toEqual([]);
  });

  it.each([
    'created_at', 'created_by', 'updated_at', 'updated_by',
    'organization_id', 'owning_business_unit_id', 'id',
  ])('does not warn on highlightFields: [%s]', (column) => {
    const findings = validateSemanticRoles(stack([{
      name: 'crm_contact',
      highlightFields: ['name', column],
      fields: { name: {} },
    }]));
    expect(findings).toEqual([]);
  });

  it('accepts an injected column as stageField too (same existence question)', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'crm_contact',
      stageField: 'owner_id',
      fields: { name: {} },
    }]));
    expect(findings).toEqual([]);
  });

  // ── Counter-examples ──

  // [#15254] The three counter-examples that stood here — `ownership: 'none'`
  // / `'org'` withholding `owner_id`, tenancy opt-out withholding
  // `organization_id`, and a typo that merely LOOKS like a system column —
  // pinned the DERIVATION at the `highlightFields` position, and that position
  // is `object-field-ref-unknown`'s now. They moved verbatim in substance to
  // `validate-object-field-refs.test.ts` (at `error`), rather than being
  // dropped: the #5378 derivation is exactly as load-bearing there, and a
  // counter-example deleted in a move is a counter-example nobody re-runs.
  // `stageField` keeps its own copies below — this rule still owns that one.
  it("still warns for a stageField the derivation withholds — ownership: 'none'", () => {
    const findings = validateSemanticRoles(stack([{
      name: 'crm_tag',
      ownership: 'none',
      stageField: 'owner_id',
      fields: { name: {} },
    }]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: SEMANTIC_ROLE_FIELD_UNKNOWN });
    expect(findings[0].message).toContain('owner_id');
  });

  // Widening the EXISTENCE question must not make an injected column a group
  // member or a title candidate — the group rules still read declared fields only.
  it('an injected column joins no fieldGroup and shadows nothing', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'crm_contact',
      highlightFields: ['owner_id', 'created_at'],
      fieldGroups: [{ key: 'basic', label: 'Basic' }],
      fields: { name: { group: 'basic' }, notes: { group: 'basic' } },
    }]));
    // `basic` has two declared members, neither the title, so no
    // FIELD_GROUP_SHADOWED — and no injected column is counted as its member.
    expect(findings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// [#8116] Semantic-role pointers at UNPROVISIONED injected anchors warn.
//
// The #5378 widening above makes an injected anchor a legal pointer target —
// right for every platform-provisioned object, and exactly wrong on an
// ADR-0015 `external` one, where the anchor is registered with no storage
// behind it (#7865): the pointer resolves, and every consumer renders a blank.
// The provenance derivation moved to `@objectstack/spec/data` so this package
// can tell the two apart (maintainer ruling on #8116, option 1).
// ---------------------------------------------------------------------------
describe('validateSemanticRoles — unprovisioned anchors on external objects (#8116)', () => {
  const externalObject = (extra: Record<string, unknown> = {}) => ({
    name: 'ext_customer',
    external: { remoteName: 'customers' },
    fields: { email: { type: 'email' }, status: { type: 'select' } },
    ...extra,
  });

  it('warns on a highlightFields entry naming an injected anchor', () => {
    const findings = validateSemanticRoles(stack([
      externalObject({ highlightFields: ['email', 'owner_id'] }),
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: SEMANTIC_ROLE_FIELD_UNPROVISIONED,
      path: 'objects[0].highlightFields',
    });
    expect(findings[0].message).toContain('owner_id');
    expect(findings[0].message).toContain('external');
    expect(findings[0].hint).toContain('columnMap');
  });

  it('warns on a stageField naming an injected anchor', () => {
    const findings = validateSemanticRoles(stack([
      externalObject({ stageField: 'created_by' }),
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: SEMANTIC_ROLE_FIELD_UNPROVISIONED,
      path: 'objects[0].stageField',
    });
  });

  it('stays silent on the local twin — provenance, not existence, carries the verdict', () => {
    const findings = validateSemanticRoles(stack([{
      name: 'customer',
      highlightFields: ['email', 'owner_id'],
      stageField: 'created_by',
      fields: { email: { type: 'email' } },
    }]));
    expect(findings).toEqual([]);
  });

  it("stays silent on an author-DECLARED column of the same name (#7859's security direction)", () => {
    const findings = validateSemanticRoles(stack([
      externalObject({
        highlightFields: ['organization_id'],
        fields: {
          email: { type: 'email' },
          organization_id: { type: 'text', label: 'Remote Org Key' },
        },
      }),
    ]));
    expect(findings).toEqual([]);
  });

  it('a withheld anchor gets the EXISTENCE finding, never the provenance one', () => {
    // `ownership: 'none'` ⇒ no owner_id anywhere ⇒ the existence verdict owns
    // the defect, not this rule's provenance one. One pointer, one finding,
    // the right one — and since #15254 the existence half is
    // `object-field-ref-unknown`, so what this rule must do here is stay
    // SILENT. The positive half is pinned in
    // `validate-object-field-refs.test.ts`.
    const findings = validateSemanticRoles(stack([
      externalObject({ ownership: 'none', highlightFields: ['owner_id'] }),
    ]));
    expect(findings, JSON.stringify(findings)).toEqual([]);
  });

  it('the same withheld anchor on a stageField DOES still warn here', () => {
    // The control that keeps the test above from being vacuous: this rule's
    // silence is about the position that moved, not about the rule going
    // quiet everywhere.
    const findings = validateSemanticRoles(stack([
      externalObject({ ownership: 'none', stageField: 'owner_id' }),
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(SEMANTIC_ROLE_FIELD_UNKNOWN);
  });
});

describe('[#22161] one-line verdicts — semantic-role-field-unprovisioned', () => {
  const externalObject = (extra: Record<string, unknown>) => ({
    name: 'ext_customer',
    external: { remoteName: 'customers' },
    fields: { email: { type: 'email' } },
    ...extra,
  });

  it('reads as one sentence per role, the object left to `where`', () => {
    const [highlight] = validateSemanticRoles(stack([externalObject({ highlightFields: ['owner_id'] })]));
    expect(highlight.where).toBe('object "ext_customer"');
    expect(highlight.message).toBe(
      'highlightFields points at "owner_id", an injected system column with no storage on this external '
        + 'object (ADR-0015), so every consumer renders it empty on every record',
    );
    const [stage] = validateSemanticRoles(stack([externalObject({ stageField: 'created_by' })]));
    expect(stage.message).toBe(
      'stageField points at "created_by", an injected system column with no storage on this external '
        + 'object (ADR-0015), so every consumer renders it empty on every record',
    );
  });

  it('`os explain` carries what the verdict no longer says', () => {
    const entry = explainRule(SEMANTIC_ROLE_FIELD_UNPROVISIONED);
    expect(entry, 'no `os explain semantic-role-field-unprovisioned` entry').toBeDefined();
    const text = entry!.paragraphs.join('\n');
    // The external arm, the local twin and the author-declared column are
    // each held to the rule by the cases above.
    for (const fact of [
      'ADR-0085',
      '`stageField`',
      '`highlightFields`',
      'ADR-0015',
      'the remote schema owns the table',
      '`columnMap`',
      'never reported',
      '`object-field-ref-unknown`',
      '`semantic-role-field-unknown`',
    ]) {
      expect(text, `explanation names ${fact}`).toContain(fact);
    }
  });

  it('every verdict the cases in this file fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => f.rule === SEMANTIC_ROLE_FIELD_UNPROVISIONED);
    // The coverage control first: both roles fired.
    expect(converted.some((f) => f.message.startsWith('highlightFields points at'))).toBe(true);
    expect(converted.some((f) => f.message.startsWith('stageField points at'))).toBe(true);
    for (const f of converted) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });
});
