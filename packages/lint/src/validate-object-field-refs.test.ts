// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import { AUTHORING_RULES } from './authoring-rules.js';
import {
  OBJECT_FIELD_REF_UNKNOWN,
  validateObjectFieldRefs as validateObjectFieldRefsUnrecorded,
} from './validate-object-field-refs.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import { SEMANTIC_ROLE_FIELD_UNKNOWN, validateSemanticRoles } from './validate-semantic-roles.js';
import { FieldSchema, ObjectSchema, STRUCTURED_JSON_TYPES } from '@objectstack/spec/data';

const obj = (over: Record<string, unknown> = {}) => ({
  name: 'proj_task',
  label: 'Task',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name' },
    health_score: { type: 'number', label: 'Health Score' },
  },
  nameField: 'name',
  ...over,
});

const stackOf = (over: Record<string, unknown> = {}) => ({ objects: [obj(over)] });

// [#22161] Each finding is one verdict sentence — the family's shared
// field-path sentence; what the miss costs at each position is
// `os explain object-field-ref-unknown`. Every direct call below records what
// it fired, and the last cases in this file hold each recorded verdict to one
// line of at most 200 characters — every firing variant this suite exercises,
// not a chosen few. Run the whole file: those cases read what the cases above
// fired.
const fired: Array<{ rule: string; message: string; path: string; hint: string }> = [];
const validateObjectFieldRefs: typeof validateObjectFieldRefsUnrecorded = (...args) => {
  const findings = validateObjectFieldRefsUnrecorded(...args);
  fired.push(...findings);
  return findings;
};
/** The position's consequence, as `os explain object-field-ref-unknown` writes it out. */
const explained = () => explainRule(OBJECT_FIELD_REF_UNKNOWN)!.paragraphs.join('\n');

describe('validateObjectFieldRefs — highlightFields', () => {
  it('REFUSES a dangling entry at `error`, naming the rule id and the offending path', () => {
    const findings = validateObjectFieldRefs(stackOf({ highlightFields: ['name', 'field_10'] }));

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].highlightFields[1]',
    });
    // The author must read back the string they typed and the object it was
    // resolved against — a finding that names neither is unactionable.
    expect(findings[0]!.message).toContain('field_10');
    expect(findings[0]!.message).toContain('proj_task');
    // [#22161] The fix line is the position's remedy alone: a near miss is the
    // verdict's "Did you mean" (`field_10` has none), and the object's field
    // list is no longer appended.
    expect(findings[0]!.hint).toBe(
      'Fix the field name, or drop the entry. `highlightFields` is ordered — the first entry wins where only ' +
        'one field fits (ADR-0085).',
    );
  });

  it('passes a list whose every entry names a real field', () => {
    expect(validateObjectFieldRefs(stackOf({ highlightFields: ['name', 'health_score'] })))
      .toEqual([]);
  });

  it('reports EVERY dangling entry, not only the first', () => {
    const findings = validateObjectFieldRefs(
      stackOf({ highlightFields: ['nope_one', 'name', 'nope_two'] }),
    );
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].highlightFields[0]',
      'objects[0].highlightFields[2]',
    ]);
  });

  it('judges the retired `compactLayout` spelling at the same position (raw `lint` input)', () => {
    // Not an accepted spelling — `ObjectSchema` refuses it and the ADR-0085
    // conversion normalizes it away before the parsed tier. Read here only so
    // the raw `lint` path keeps the coverage this clause took over from
    // `validateSemanticRoles`. See the rule's module note.
    const findings = validateObjectFieldRefs(stackOf({ compactLayout: ['name', 'field_10'] }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].compactLayout[1]',
    });
  });
});

describe('validateObjectFieldRefs — the Studio click path (#15254)', () => {
  // The reproduction from the card, in the order an author actually clicks:
  //   1. click-create a Number field  → it is minted as `field_10`
  //   2. add it to `highlightFields`  → the list references `field_10`
  //   3. set its label to "Health Score" → the API name auto-derives to
  //      `health_score`, and `highlightFields` still says `field_10`
  // Naming a field after placing it is the natural order, so this is the
  // shape ANY author produces — not a contrived mutation.
  const afterDerivedRename = stackOf({
    // step 3 has happened: the field is `health_score` …
    fields: { name: { type: 'text' }, health_score: { type: 'number', label: 'Health Score' } },
    // … and step 2's reference was never rewritten.
    highlightFields: ['field_10'],
  });

  it('REFUSES the derived-rename scenario `field_10` → `health_score`', () => {
    const findings = validateObjectFieldRefs(afterDerivedRename);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe('error');
    expect(findings[0]!.rule).toBe(OBJECT_FIELD_REF_UNKNOWN);
    expect(findings[0]!.path).toBe('objects[0].highlightFields[0]');
  });

  it('the SAME body publishes clean once the reference is rewritten', () => {
    expect(validateObjectFieldRefs(stackOf({
      fields: { name: { type: 'text' }, health_score: { type: 'number' } },
      highlightFields: ['health_score'],
    }))).toEqual([]);
  });

  it('the RUNTIME publish door refuses it — the door a Studio tenant actually has', () => {
    // The whole point of the card: this is the fourth wall (#4463), reached by
    // Studio, REST `/meta` and MCP authors alike, and it is the ONLY one a
    // tenant has. Before #15254 it dispatched no reference-integrity rule at
    // all on an object write.
    expect(runtimeAuthoringRulesFor('object').map((r) => r.name))
      .toContain('validateReferenceIntegrity');

    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: afterDerivedRename.objects[0],
      context: { objects: [] },
    });

    const refusal = result.errors.find((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
    expect(refusal, JSON.stringify(result.errors)).toBeDefined();
    // Name-keyed on the wire (#10064), which is the path the card asks to see
    // on screen: `objects.<name>.highlightFields[i]`, never a snapshot index.
    expect(refusal!.path).toBe('objects.proj_task.highlightFields[0]');
    expect(refusal!.severity).toBe('error');
    // `rulesRun` is non-empty, so "clean" and "nothing ran" stay distinguishable.
    expect(result.rulesRun).toContain('validateReferenceIntegrity');
  });

  it('a clean object still publishes through that door', () => {
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: obj({ highlightFields: ['name', 'health_score'] }),
      context: { objects: [] },
    });
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
  });

  it('does not blame this write for a STORED sibling already dangling (#4463 D4)', () => {
    const stored = obj({ name: 'legacy_thing', highlightFields: ['long_gone'] });
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: obj({ highlightFields: ['name'] }),
      context: { objects: [stored] },
    });
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
  });
});

describe('validateObjectFieldRefs — publicSharing.redactFields', () => {
  it('REFUSES a dangling redaction — the one that fails OPEN', () => {
    const findings = validateObjectFieldRefs(stackOf({
      publicSharing: { enabled: true, redactFields: ['helth_score'] },
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].publicSharing.redactFields[0]',
    });
    // The consequence is the point of the position: it is not that the field
    // renders short, it is that it is SERVED. [#22161] It is the explanation's.
    expect(explained()).toMatch(/redaction fails OPEN/);
    // A near-miss carries the suggestion.
    expect(findings[0]!.message).toContain('health_score');
  });

  it('passes a redaction list whose entries all resolve', () => {
    expect(validateObjectFieldRefs(stackOf({
      publicSharing: { enabled: true, redactFields: ['health_score'] },
    }))).toEqual([]);
  });
});

describe('validateObjectFieldRefs — the three shared skips', () => {
  it('skip 3: a registry-injected system column is a LIVE pointer, not a miss (#5378)', () => {
    expect(validateObjectFieldRefs({
      objects: [obj({ ownership: 'user', highlightFields: ['name', 'owner_id'] })],
    })).toEqual([]);
  });

  it('skip 3, the other direction: `ownership: none` injects no owner_id, so it IS a miss', () => {
    const findings = validateObjectFieldRefs({
      objects: [obj({ ownership: 'none', highlightFields: ['owner_id'] })],
    });
    expect(findings.map((f) => f.rule)).toEqual([OBJECT_FIELD_REF_UNKNOWN]);
  });

  it('skip 2: an object with no readable field map is never judged (ADR-0015 external)', () => {
    expect(validateObjectFieldRefs({
      objects: [{
        name: 'remote_thing',
        external: { remoteName: 'things', writable: false },
        highlightFields: ['whatever_the_remote_calls_it'],
      }],
    })).toEqual([]);
  });

  it('is inert on junk: no objects, unnamed entries, non-array lists, non-string members', () => {
    expect(validateObjectFieldRefs({})).toEqual([]);
    expect(validateObjectFieldRefs({ objects: [] })).toEqual([]);
    // An entry with no `name` indexes into no graph and is skipped.
    expect(validateObjectFieldRefs({ objects: [{ highlightFields: ['x'] }] })).toEqual([]);
    expect(validateObjectFieldRefs(stackOf({ highlightFields: 'not-an-array' }))).toEqual([]);
    expect(validateObjectFieldRefs(stackOf({ highlightFields: [null, 3, ''] }))).toEqual([]);
    // A name-keyed `objects` map, the other shape the raw `lint` path carries.
    expect(validateObjectFieldRefs({
      objects: { proj_task: { fields: { name: {} }, highlightFields: ['nope'] } },
    })).toHaveLength(1);
    // ⛔ NOT asserted here: `objects: [null, …]`. `indexObjectGraph` throws a
    // TypeError on a null collection entry before any member of this suite is
    // reached — a pre-existing fragility of the shared seam, filed separately
    // rather than worked around in one member (a local guard here would leave
    // the same crash in every sibling and hide it).
  });
});

// ---------------------------------------------------------------------------
// [#5378] The injected-column derivation, at the position that moved.
//
// These counter-examples used to stand in `validate-semantic-roles.test.ts`,
// against the warning-tier clause this rule took over. They are re-pinned here
// at `error` rather than dropped: the derivation is exactly as load-bearing
// under a gate as it was under an advisory, and a false finding now REFUSES a
// publish instead of adding a line to a warning list.
// ---------------------------------------------------------------------------
describe('validateObjectFieldRefs — the #5378 derivation under a gate', () => {
  const tag = (over: Record<string, unknown>) => ({
    objects: [{ name: 'crm_tag', fields: { name: {} }, ...over }],
  });

  it.each(['none', 'org'])(
    "REFUSES highlightFields: [owner_id] on ownership: '%s' — the platform injects none",
    (ownership) => {
      const findings = validateObjectFieldRefs(tag({
        ownership, highlightFields: ['name', 'owner_id'],
      }));
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ severity: 'error', rule: OBJECT_FIELD_REF_UNKNOWN });
      expect(findings[0]!.message).toContain('owner_id');
    },
  );

  it('REFUSES an organization_id highlight when the object opts out of tenancy', () => {
    const findings = validateObjectFieldRefs(tag({
      tenancy: { enabled: false }, highlightFields: ['organization_id'],
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0]!.message).toContain('organization_id');
  });

  it('REFUSES a typo that merely LOOKS like a system column', () => {
    const findings = validateObjectFieldRefs({
      objects: [{ name: 'crm_contact', fields: { name: {} }, highlightFields: ['owner_ids', 'creatd_at'] }],
    });
    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.message).join(' ')).toMatch(/owner_ids/);
    expect(findings.map((f) => f.message).join(' ')).toMatch(/creatd_at/);
  });

  it.each([
    'created_at', 'created_by', 'updated_at', 'updated_by',
    'organization_id', 'owning_business_unit_id', 'id',
  ])('stays silent on highlightFields: [%s] — a real column at render time', (column) => {
    expect(validateObjectFieldRefs({
      objects: [{ name: 'crm_contact', fields: { name: {} }, highlightFields: ['name', column] }],
    })).toEqual([]);
  });

  it('a withheld anchor on an EXTERNAL object is still the existence verdict (#8116)', () => {
    const findings = validateObjectFieldRefs({
      objects: [{
        name: 'ext_customer',
        external: { remoteName: 'customers' },
        fields: { email: { type: 'email' } },
        ownership: 'none',
        highlightFields: ['owner_id'],
      }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]!.rule).toBe(OBJECT_FIELD_REF_UNKNOWN);
  });
});

describe('the clause that moved out of validateSemanticRoles', () => {
  it('semantic roles no longer double-reports highlightFields EXISTENCE', () => {
    const stack = stackOf({ highlightFields: ['field_10'] });
    const semantic = validateSemanticRoles(stack).filter(
      (f) => f.rule === SEMANTIC_ROLE_FIELD_UNKNOWN && f.path.includes('highlightFields'),
    );
    expect(semantic, JSON.stringify(semantic)).toEqual([]);
    // One finding on the path, at the gating tier, not two at two tiers.
    expect(validateObjectFieldRefs(stack)).toHaveLength(1);
  });

  it('semantic roles KEEPS stageField — a scalar role pointer, still advisory', () => {
    const findings = validateSemanticRoles(stackOf({ stageField: 'pipeline' }));
    expect(findings.map((f) => f.rule)).toContain(SEMANTIC_ROLE_FIELD_UNKNOWN);
    expect(findings.find((f) => f.rule === SEMANTIC_ROLE_FIELD_UNKNOWN)!.severity).toBe('warning');
    // …and this rule does not take it: the module note keeps it out.
    expect(validateObjectFieldRefs(stackOf({ stageField: 'pipeline' }))).toEqual([]);
  });

  it('semantic roles KEEPS the PROVENANCE question at the highlightFields position', () => {
    // An ADR-0015 external object: the injected anchor RESOLVES (so this rule
    // is silent, skip 3) but nothing provisions storage behind it (#8116).
    const external = {
      name: 'remote_thing',
      external: { remoteName: 'things', writable: false },
      fields: { email: { type: 'text' } },
      ownership: 'user',
      highlightFields: ['email', 'owner_id'],
    };
    const findings = validateSemanticRoles({ objects: [external] });
    expect(findings.map((f) => f.rule)).toContain('semantic-role-field-unprovisioned');
  });
});

// ---------------------------------------------------------------------------
// [#33101] The title pointer and the milestone's watched field — scalars the
// earlier deferral held back, measured in. Each reader takes the name as a
// record key, so each is judged verbatim against the authored field map PLUS
// the registry-injected columns: every correct name passes (the #5378 trap the
// deferral named), and a name no record carries is refused.
// ---------------------------------------------------------------------------
const INJECTED_ON_AN_OWNED_TENANT_OBJECT = [
  'id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'organization_id', 'owner_id',
];

describe('validateObjectFieldRefs — nameField / displayNameField (#33101)', () => {
  it('REFUSES a dangling nameField at `error`, at the pointer\'s path', () => {
    const findings = validateObjectFieldRefs(stackOf({ nameField: 'nope' }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].nameField',
    });
    // The verdict names the string the author typed, the pointer and the object.
    expect(findings[0]!.message).toContain('nameField "nope"');
    expect(findings[0]!.message).toContain('proj_task');
    expect(findings[0]!.hint).toBe(
      'Fix the name — the record title is read from this field of the object, spelled exactly; '
        + 'a name no record carries titles every record by its id.',
    );
  });

  it('REFUSES a dangling displayNameField — the deprecated alias the card wrote', () => {
    const findings = validateObjectFieldRefs(stackOf({ nameField: undefined, displayNameField: 'nope' }));
    expect(findings.map((f) => [f.rule, f.path])).toEqual([
      [OBJECT_FIELD_REF_UNKNOWN, 'objects[0].displayNameField'],
    ]);
  });

  it('reports a name the pair SHARES once, at the alias — the parsed shape copies it onto nameField', () => {
    const findings = validateObjectFieldRefs(stackOf({ nameField: 'nope', displayNameField: 'nope' }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].displayNameField']);
  });

  it('judges each pointer of a pair that says two different things', () => {
    expect(validateObjectFieldRefs(stackOf({ nameField: 'name', displayNameField: 'nope' }))
      .map((f) => f.path)).toEqual(['objects[0].displayNameField']);
    expect(validateObjectFieldRefs(stackOf({ nameField: 'nope', displayNameField: 'name' }))
      .map((f) => f.path)).toEqual(['objects[0].nameField']);
  });

  it('passes a pointer at an authored field, on either spelling', () => {
    expect(validateObjectFieldRefs(stackOf({ nameField: 'health_score' }))).toEqual([]);
    expect(validateObjectFieldRefs(stackOf({ nameField: undefined, displayNameField: 'name' }))).toEqual([]);
  });

  it.each(INJECTED_ON_AN_OWNED_TENANT_OBJECT)(
    'stays silent on nameField: %s — a column the platform injects is a record key',
    (column) => {
      expect(validateObjectFieldRefs(stackOf({ ownership: 'user', nameField: column }))).toEqual([]);
    },
  );

  it('REFUSES owner_id under `ownership: none` — the platform injects none', () => {
    expect(validateObjectFieldRefs(stackOf({ ownership: 'none', nameField: 'owner_id' }))
      .map((f) => f.path)).toEqual(['objects[0].nameField']);
  });

  it('judges a dotted pointer as ONE name — the title reader takes it verbatim', () => {
    expect(validateObjectFieldRefs(stackOf({ nameField: 'name.first' }))
      .map((f) => f.path)).toEqual(['objects[0].nameField']);
  });
});

describe('validateObjectFieldRefs — activityMilestones[].field (#33101)', () => {
  const milestone = (field: unknown) => ({ field, value: 'won', summary: 'Deal won: {name}' });
  const withStatus = (over: Record<string, unknown>) => stackOf({
    fields: {
      name: { type: 'text' },
      status: { type: 'select', options: [{ label: 'Won', value: 'won' }] },
    },
    ...over,
  });

  it('REFUSES a dangling watched field at `error`, at the milestone\'s `.field`', () => {
    const findings = validateObjectFieldRefs(withStatus({
      activityMilestones: [milestone('status'), milestone('nope')],
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].activityMilestones[1].field',
    });
    expect(findings[0]!.message).toContain('activityMilestones[1].field "nope"');
    expect(findings[0]!.message).toContain('proj_task');
    expect(findings[0]!.hint).toBe(
      'Fix `field` — a milestone watches a field of this object (or a column the platform injects '
        + 'on it), spelled exactly; a name no record carries never fires.',
    );
  });

  it('passes a milestone over an authored field', () => {
    expect(validateObjectFieldRefs(withStatus({ activityMilestones: [milestone('status')] }))).toEqual([]);
  });

  it.each(INJECTED_ON_AN_OWNED_TENANT_OBJECT)(
    'stays silent on a milestone watching %s — a column the platform injects is a record key',
    (column) => {
      expect(validateObjectFieldRefs(withStatus({ ownership: 'user', activityMilestones: [milestone(column)] })))
        .toEqual([]);
    },
  );

  it('REFUSES owner_id under `ownership: none`, and a dotted name, each as one name', () => {
    expect(validateObjectFieldRefs(withStatus({
      ownership: 'none',
      activityMilestones: [milestone('owner_id'), milestone('status.value')],
    })).map((f) => f.path)).toEqual([
      'objects[0].activityMilestones[0].field',
      'objects[0].activityMilestones[1].field',
    ]);
  });

  it('is inert on junk entries and a non-array value', () => {
    expect(validateObjectFieldRefs(withStatus({ activityMilestones: 'status' }))).toEqual([]);
    expect(validateObjectFieldRefs(withStatus({
      activityMilestones: [null, 3, {}, milestone(''), milestone(7)],
    }))).toEqual([]);
  });
});

describe('the #33101 positions at the RUNTIME publish door', () => {
  // The card's repro body, item by item: the door a Studio, REST `/meta` or
  // MCP author has, which stored and published both misses before.
  const probe = (over: Record<string, unknown>) => ({
    name: 'x_probe',
    sharingModel: 'public_read_write',
    fields: { name: { type: 'text' } },
    ...over,
  });
  const write = (item: Record<string, unknown>) => runRuntimeAuthoringRules({
    type: 'object',
    item,
    context: { objects: [] },
  });

  it('refuses a dangling milestone field, name-keyed on the wire', () => {
    const result = write(probe({ activityMilestones: [{ field: 'nope', value: 'won', summary: 'x' }] }));
    const refusal = result.errors.find((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
    expect(refusal, JSON.stringify(result.errors)).toBeDefined();
    expect(refusal!.path).toBe('objects.x_probe.activityMilestones[0].field');
    expect(refusal!.severity).toBe('error');
  });

  it('refuses a dangling displayNameField, and a dangling nameField', () => {
    for (const key of ['displayNameField', 'nameField']) {
      const result = write(probe({ [key]: 'nope' }));
      const refusals = result.errors.filter((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
      expect(refusals.map((f) => f.path), JSON.stringify(result.errors)).toEqual([`objects.x_probe.${key}`]);
    }
  });

  it('a body whose pointers all resolve still publishes', () => {
    const result = write(probe({
      fields: { name: { type: 'text' }, stage: { type: 'select', options: [{ label: 'Won', value: 'won' }] } },
      displayNameField: 'name',
      activityMilestones: [
        { field: 'stage', value: 'won', summary: 'Won: {name}' },
        { field: 'updated_at', value: 'x', summary: 'x' },
      ],
    }));
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
  });
});

describe('registry wiring', () => {
  it('reaches all three commands through the reference-integrity suite entry', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateReferenceIntegrity')!;
    expect(entry.tier).toBe('gating');
    expect(entry.commands).toEqual(expect.arrayContaining(['validate', 'build', 'lint']));
    expect(entry.surfaces).toContain('runtime-publish');
    expect(entry.runtimeTypes).toContain('object');
  });
});

// ---------------------------------------------------------------------------
// [#20432] The field-level name lists and `indexes[].fields`.
//
// A two-object stack in the showcase's own shape: an invoice whose `account`
// lookup points at an account. The names each list may use are decided per
// key by its runtime READER (see the module note's table), so every block
// below pins BOTH directions of the address: a name of the object the list
// addresses passes, and a name that exists only on the OTHER object is still
// refused.
// ---------------------------------------------------------------------------
const account = (over: Record<string, unknown> = {}) => ({
  name: 'crm_account',
  fields: {
    name: { type: 'text' },
    industry: { type: 'select' },
    status: { type: 'select' },
    region: { type: 'text' },
  },
  ...over,
});

const invoice = (fields: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  name: 'crm_invoice',
  fields: {
    name: { type: 'text' },
    total: { type: 'currency' },
    region: { type: 'text' },
    // Owner-only field — the referenced account does not have it.
    issued_on: { type: 'date' },
    ...fields,
  },
  ...over,
});

const lookup = (over: Record<string, unknown> = {}) => ({
  type: 'lookup',
  reference: 'crm_account',
  ...over,
});

const twoObjects = (fields: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  objects: [invoice(fields, over), account()],
});

// [#41415] A related list's columns are the parent's since 19.1 (the FK's
// `relatedListColumns` is a `retiredKey()` tombstone the parse refuses), and
// `validate-related-list-refs` judges them where the parent declares them.
// This rule no longer walks the retired position: a stale value on the raw
// `os lint` path is not judged as a column list here.
describe('validateObjectFieldRefs — the retired relatedListColumns position is not walked', () => {
  it('reports nothing for a misspelt name at the retired key', () => {
    expect(validateObjectFieldRefs(twoObjects({
      account: lookup({ relatedListColumns: ['name', 'totl'] }),
    }))).toEqual([]);
  });
});

describe('validateObjectFieldRefs — lookupColumns (addresses the REFERENCED object)', () => {
  it('REFUSES a misspelt name in the string arm, against the referenced object', () => {
    const findings = validateObjectFieldRefs(twoObjects({
      account: lookup({ lookupColumns: ['name', 'industy'] }),
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].fields.account.lookupColumns[1]',
    });
    expect(findings[0]!.message).toContain('"industy" is not a field on object "crm_account"');
    expect(findings[0]!.message).toContain('Did you mean "industry"?');
    expect(findings[0]!.hint).toContain('a picker column is a field of the referenced object');
  });

  it('REFUSES a misspelt `field` in the object arm, at `.field`', () => {
    const findings = validateObjectFieldRefs(twoObjects({
      account: lookup({ lookupColumns: [{ field: 'stauts', label: 'Lifecycle' }] }),
    }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.account.lookupColumns[0].field']);
    expect(findings[0]!.rule).toBe(OBJECT_FIELD_REF_UNKNOWN);
  });

  it('passes both arms when every name is a field of the referenced object', () => {
    expect(validateObjectFieldRefs(twoObjects({
      account: lookup({ lookupColumns: ['name', { field: 'industry', label: 'Industry' }] }),
    }))).toEqual([]);
  });

  it('REFUSES a name that exists only on the OWNING object — the picker lists the referenced records', () => {
    const findings = validateObjectFieldRefs(twoObjects({
      account: lookup({ lookupColumns: ['issued_on'] }),
    }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.account.lookupColumns[0]']);
    expect(findings[0]!.message).toContain('object "crm_account"');
  });

  it('judges a dotted name as ONE name — the picker reads its columns verbatim', () => {
    // `region` is a real field on the account; `account.region` would resolve
    // as a PATH from the invoice, but the picker never walks one.
    const findings = validateObjectFieldRefs(twoObjects({
      account: lookup({ lookupColumns: ['crm_account.region'] }),
    }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.account.lookupColumns[0]']);
  });

  it('judges a `user` field against `sys_user`, the target its type fixes', () => {
    const stack = {
      objects: [
        invoice({ approver: { type: 'user', lookupColumns: ['email', 'emial'] } }),
        { name: 'sys_user', fields: { name: { type: 'text' }, email: { type: 'email' } } },
      ],
    };
    const findings = validateObjectFieldRefs(stack);
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.approver.lookupColumns[1]']);
    expect(findings[0]!.message).toContain('object "sys_user"');
  });

  it('stays silent when the referenced object is not in this stack (skip 1)', () => {
    expect(validateObjectFieldRefs({
      objects: [invoice({ owner_account: lookup({ reference: 'elsewhere', lookupColumns: ['anything'] }) })],
    })).toEqual([]);
  });

  it('stays silent on a type with no picker: nothing reads the key there', () => {
    expect(validateObjectFieldRefs(twoObjects({
      notes: { type: 'text', lookupColumns: ['nope'] },
    }))).toEqual([]);
  });
});

describe('validateObjectFieldRefs — lookupFilters[].field (addresses the REFERENCED object)', () => {
  it('REFUSES a misspelt filter field against the referenced object, at `.field`', () => {
    const findings = validateObjectFieldRefs(twoObjects({
      account: lookup({ lookupFilters: [{ field: 'statsu', operator: 'ne', value: 'churned' }] }),
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].fields.account.lookupFilters[0].field',
    });
    expect(findings[0]!.message).toContain('"statsu" is not a field on object "crm_account"');
    expect(findings[0]!.hint).toContain('a picker filter runs on the referenced object');
  });

  it('passes a filter over a field of the referenced object', () => {
    expect(validateObjectFieldRefs(twoObjects({
      account: lookup({ lookupFilters: [{ field: 'status', operator: 'ne', value: 'churned' }] }),
    }))).toEqual([]);
  });

  it('REFUSES a filter over a field only the OWNING object has', () => {
    const findings = validateObjectFieldRefs(twoObjects({
      account: lookup({ lookupFilters: [{ field: 'total', operator: 'gt', value: 0 }] }),
    }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.account.lookupFilters[0].field']);
  });
});

describe('validateObjectFieldRefs — lookupFilters[].value.$record (the RECORD BEING EDITED, one hop, #34200)', () => {
  // A quote's Price Book picker (the `LookupFilterRecordReference` example):
  // `$record` reads the quote — the object that OWNS the picker field — or one
  // relationship hop from it, never the price book the filter runs on.
  const quote = (filters: unknown[], over: Record<string, unknown> = {}) => ({
    objects: [
      {
        name: 'sales_quote',
        fields: {
          quote_date: { type: 'date' },
          notes: { type: 'text' },
          account: { type: 'lookup', reference: 'crm_account' },
          partner: { type: 'lookup', reference: 'elsewhere_partner' },
          parent_quote: { type: 'tree', reference: 'sales_quote' },
          approver_user: { type: 'user' },
          price_book: { type: 'lookup', reference: 'sales_price_book', lookupFilters: filters },
          ...over,
        },
      },
      {
        name: 'crm_account',
        fields: {
          name: { type: 'text' },
          cb_market: { type: 'select' },
          parent: { type: 'lookup', reference: 'crm_account' },
          markets: { type: 'multiselect' },
        },
      },
      {
        name: 'sales_price_book',
        fields: { valid_from: { type: 'date' }, valid_to: { type: 'date' }, cb_market: { type: 'select' } },
      },
    ],
  });
  const at = (i: number) => `objects[0].fields.price_book.lookupFilters[${i}].value.$record`;
  const entry = (path: string, field = 'cb_market') => ({ field, operator: 'eq', value: { $record: path } });

  it('REFUSES an unknown head, naming the segment and the edited object', () => {
    const findings = validateObjectFieldRefs(quote([entry('acount.cb_market')]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ severity: 'error', rule: OBJECT_FIELD_REF_UNKNOWN, path: at(0) });
    expect(findings[0]!.message).toBe(
      'fields.price_book.lookupFilters[0].value.$record "acount.cb_market" traverses "acount", which is not a '
        + 'field on object "sales_quote". Did you mean "account"?',
    );
    expect(findings[0]!.hint).toContain('`$record` reads the record being edited');
  });

  it('REFUSES an unknown leaf, judged against the object the hop references', () => {
    const findings = validateObjectFieldRefs(quote([entry('account.cb_markt')]));
    expect(findings.map((f) => f.path)).toEqual([at(0)]);
    expect(findings[0]!.message).toContain('"account.cb_markt" is not a field on object "crm_account"');
    expect(findings[0]!.message).toContain('Did you mean "cb_market"?');
  });

  it('REFUSES a hop through a field that is not a relationship', () => {
    const findings = validateObjectFieldRefs(quote([entry('notes.cb_market')]));
    expect(findings.map((f) => f.path)).toEqual([at(0)]);
    expect(findings[0]!.message).toContain('traverses "notes", which is a `text` field on object "sales_quote"');
  });

  it('REFUSES two hops at the second one, even when every segment exists (the raw `os lint` path)', () => {
    const findings = validateObjectFieldRefs(quote([entry('account.parent.cb_market')]));
    expect(findings.map((f) => f.path)).toEqual([at(0)]);
    expect(findings[0]!.message).toBe(
      'fields.price_book.lookupFilters[0].value.$record "account.parent.cb_market" takes a second hop at '
        + '"parent"; it reads at most one relationship hop from the record being edited.',
    );
  });

  it('REFUSES a single name the edited record does not carry — a field of the FILTERED object is not one', () => {
    // `valid_from` is a column of the price book the filter runs on; `$record`
    // reads the quote. Writing the candidate's own column is `{ $field }`.
    const findings = validateObjectFieldRefs(quote([entry('valid_from', 'valid_to')]));
    expect(findings.map((f) => f.path)).toEqual([at(0)]);
    expect(findings[0]!.message).toContain('"valid_from" is not a field on object "sales_quote"');
  });

  it('passes a single field of the edited record, and an injected column of it', () => {
    expect(validateObjectFieldRefs(quote([
      { field: 'valid_from', operator: 'lte', value: { $record: 'quote_date' }, orEmpty: true },
      { field: 'valid_to', operator: 'gte', value: { $record: 'created_at' } },
    ]))).toEqual([]);
  });

  it('passes a single hop to a field of the referenced object', () => {
    expect(validateObjectFieldRefs(quote([entry('account.cb_market')]))).toEqual([]);
  });

  // [review S1] The hop set is the family's `RELATIONSHIP_FIELD_TYPES`, not
  // lookup / master_detail alone: a `user` field is a lookup to `sys_user`
  // and a `tree` a self-lookup, each one stored foreign key the picker
  // resolves the same way. An injected relationship column is unjudged.
  it('passes a hop through a `tree` field (a self-lookup)', () => {
    expect(validateObjectFieldRefs(quote([entry('parent_quote.quote_date', 'valid_from')]))).toEqual([]);
  });

  it('passes a hop through a `user` field (a lookup to `sys_user`, unjudged past the hop here)', () => {
    expect(validateObjectFieldRefs(quote([entry('approver_user.department')]))).toEqual([]);
  });

  it('passes a hop through an injected column (`owner_id.NAME`): the graph cannot judge it', () => {
    expect(validateObjectFieldRefs(quote([entry('owner_id.anything')]))).toEqual([]);
  });

  it('stays silent on a hop whose referenced object is not in this stack, as `dependsOn` does', () => {
    expect(validateObjectFieldRefs(quote([entry('partner.anything')]))).toEqual([]);
  });

  it('reports the `$record` miss and the `.field` miss of one entry as two findings: two objects, two fixes', () => {
    const findings = validateObjectFieldRefs(quote([
      { field: 'cb_markt', operator: 'eq', value: { $record: 'cb_markt' } },
    ]));
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].fields.price_book.lookupFilters[0].field',
      at(0),
    ]);
  });

  it('reads the whole value only: a list member is the parse\'s refusal, not this rule\'s', () => {
    // `refuseMalformedLookupFilterEntry` refuses `{ $record }` as a list member
    // ("never a member of a list"), so nothing judged here could add to it.
    expect(validateObjectFieldRefs(quote([
      { field: 'cb_market', operator: 'in', value: [{ $record: 'acount.cb_market' }, 'domestic'] },
    ]))).toEqual([]);
    expect(FieldSchema.safeParse({
      type: 'lookup',
      reference: 'sales_price_book',
      lookupFilters: [{ field: 'cb_market', operator: 'in', value: [{ $record: 'account.cb_market' }, 'domestic'] }],
    }).success).toBe(false);
  });

  it('leaves a `$record` nested deeper inside a literal unnamed — an opaque literal to the parse too', () => {
    expect(validateObjectFieldRefs(quote([
      { field: 'cb_market', operator: 'eq', value: { market: { $record: 'acount.cb_market' } } },
    ]))).toEqual([]);
  });

  it('stays silent on a type with no picker: nothing reads the key there', () => {
    expect(validateObjectFieldRefs(quote([], {
      memo: { type: 'text', lookupFilters: [entry('acount.cb_market')] },
    }))).toEqual([]);
  });

  it('judges a `user` field\'s picker too, against the record being edited', () => {
    const findings = validateObjectFieldRefs(quote([], {
      approver: { type: 'user', lookupFilters: [{ field: 'name', operator: 'eq', value: { $record: 'acount.name' } }] },
    }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.approver.lookupFilters[0].value.$record']);
  });

  // [#34378] A path that names real fields can still read a LIST. The
  // comparand is one value under a scalar operator, so a multi-valued head
  // (a plain path to it, or a hop through it) or a multi-valued leaf behind a
  // single-valued hop is refused — by `isMultiValueField`, `FieldSchema`'s own
  // predicate: an inherently multi type, or `multiple: true` on a
  // multi-capable one.
  describe('a path through or to a multi-valued field (#34378)', () => {
    const multi = {
      tags: { type: 'tags' },
      regions: { type: 'select', multiple: true },
      stage: { type: 'select', multiple: false },
      accounts: { type: 'lookup', reference: 'crm_account', multiple: true },
      partners: { type: 'lookup', reference: 'elsewhere_partner', multiple: true },
      watchers: { type: 'user', multiple: true },
    };
    const refused = (path: string) => {
      const findings = validateObjectFieldRefs(quote([entry(path)], multi));
      expect(findings.map((f) => f.path)).toEqual([at(0)]);
      expect(findings[0]).toMatchObject({ severity: 'error', rule: OBJECT_FIELD_REF_UNKNOWN });
      expect(findings[0]!.hint).toContain('Point `$record` at a single-valued field');
      return findings[0]!.message;
    };

    it('REFUSES a plain path to an inherently multi-valued field (`tags`)', () => {
      expect(refused('tags')).toBe(
        'fields.price_book.lookupFilters[0].value.$record "tags" names "tags", a multi-valued field on object '
          + '"sales_quote"; a $record comparand is one value under a scalar operator.',
      );
    });

    it('REFUSES a plain path to a `multiple: true` select', () => {
      expect(refused('regions')).toContain('names "regions", a multi-valued field on object "sales_quote"');
    });

    it('REFUSES a hop through a `multiple: true` lookup, at the hop', () => {
      expect(refused('accounts.cb_market')).toBe(
        'fields.price_book.lookupFilters[0].value.$record "accounts.cb_market" goes through "accounts", a '
          + 'multi-valued field on object "sales_quote"; a $record comparand is one value under a scalar operator.',
      );
    });

    it('REFUSES a hop through a `multiple: true` user field, its target unjudged past the hop', () => {
      expect(refused('watchers.department')).toContain('goes through "watchers", a multi-valued field');
    });

    it('REFUSES a hop through a multi-valued lookup to an object outside the stack: the head is this object\'s', () => {
      expect(refused('partners.anything')).toContain('goes through "partners", a multi-valued field');
    });

    it('REFUSES a multi-valued leaf behind a single-valued hop, naming the leaf and its object', () => {
      expect(refused('account.markets')).toBe(
        'fields.price_book.lookupFilters[0].value.$record "account.markets" ends at "markets", a multi-valued '
          + 'field on object "crm_account"; a $record comparand is one value under a scalar operator.',
      );
    });

    it('reports a misspelt leaf behind a multi-valued hop once, as the miss', () => {
      const findings = validateObjectFieldRefs(quote([entry('accounts.cb_markt')], multi));
      expect(findings.map((f) => f.path)).toEqual([at(0)]);
      expect(findings[0]!.message).toContain('"accounts.cb_markt" is not a field on object "crm_account"');
    });

    it('passes single-valued paths: a plain field, a single lookup, a hop, a `multiple: false` select', () => {
      expect(validateObjectFieldRefs(quote([
        { field: 'valid_from', operator: 'lte', value: { $record: 'quote_date' } },
        entry('account', 'cb_market'),
        entry('account.cb_market'),
        entry('stage'),
        entry('account.created_at', 'valid_to'),
      ], multi))).toEqual([]);
    });
  });

  // [#42083] Under `notIn` the whole list is sent, so the rule turns round: the
  // path ends at a multi-valued field, or it is refused.
  describe('a `notIn` path ends at a list (#42083)', () => {
    const lists = {
      tags: { type: 'tags' },
      excluded_books: { type: 'lookup', reference: 'price_book', multiple: true },
      accounts: { type: 'lookup', reference: 'crm_account', multiple: true },
      partner: { type: 'lookup', reference: 'elsewhere_partner' },
      profile: { type: 'json' },
    };
    const notIn = (path: string) => ({ field: 'cb_market', operator: 'notIn', value: { $record: path } });
    const refused = (path: string) => {
      const findings = validateObjectFieldRefs(quote([notIn(path)], lists));
      expect(findings.map((f) => f.path)).toEqual([at(0)]);
      expect(findings[0]).toMatchObject({ severity: 'error', rule: OBJECT_FIELD_REF_UNKNOWN });
      return findings[0]!;
    };

    it('passes a multi-valued field, one behind a single-valued hop, and a leaf outside the stack', () => {
      expect(validateObjectFieldRefs(quote(
        [notIn('tags'), notIn('excluded_books'), notIn('account.markets'), notIn('partner.anything')],
        lists,
      ))).toEqual([]);
    });

    it.each([
      ['quote_date', 'names "quote_date", a single-valued field on object "sales_quote"'],
      ['profile', 'names "profile", a structured field on object "sales_quote"'],
      ['account.cb_market', 'ends at "cb_market", a single-valued field on object "crm_account"'],
      ['accounts.markets', 'goes through "accounts", a multi-valued field on object "sales_quote"'],
    ])('REFUSES `%s`, naming where it stops being a list', (path, fault) => {
      const finding = refused(path);
      expect(finding.message).toContain(fault);
      expect(finding.message).toContain('under notIn a $record path ends at a list');
      expect(finding.hint).toContain('multi-valued field');
    });

    it('still reports a misspelt path once, as the miss', () => {
      expect(refused('tagz').message).toContain('is not a field on object "sales_quote"');
    });
  });

  // [#34562] A STRUCTURED field — a member of `STRUCTURED_JSON_TYPES`, taken
  // from `@objectstack/spec/data`, never re-listed — holds an OBJECT, so a
  // path that names one (the head) or ends at one behind a hop (the leaf) has
  // no scalar value either: refused by the same rule with the same hint.
  describe('a path to a structured field (#34562)', () => {
    const structural = [...STRUCTURED_JSON_TYPES];
    const fieldsOf = Object.fromEntries(structural.map((t) => [`s_${t}`, { type: t }]));
    const stack = (filters: unknown[]) => {
      const s = quote(filters, fieldsOf);
      Object.assign((s.objects[1] as { fields: Record<string, unknown> }).fields, fieldsOf);
      return s;
    };
    const refused = (path: string) => {
      const findings = validateObjectFieldRefs(stack([entry(path)]));
      expect(findings.map((f) => f.path)).toEqual([at(0)]);
      expect(findings[0]).toMatchObject({ severity: 'error', rule: OBJECT_FIELD_REF_UNKNOWN });
      expect(findings[0]!.hint).toBe(
        'Point `$record` at a single-valued field: a multi-valued field holds a list, and no scalar comparison '
          + 'takes one. Copy the value you mean onto a single-valued field and reference that.',
      );
      return findings[0]!.message;
    };

    it('covers the five the card names, and the spec set is what is judged', () => {
      for (const t of ['json', 'repeater', 'location', 'address', 'vector']) expect(structural).toContain(t);
    });

    it.each(structural)('REFUSES a plain path to a `%s` field (the head)', (t) => {
      expect(refused(`s_${t}`)).toBe(
        `fields.price_book.lookupFilters[0].value.$record "s_${t}" names "s_${t}", a structured field on object `
          + '"sales_quote"; a $record comparand is one value under a scalar operator.',
      );
    });

    it.each(structural)('REFUSES a `%s` leaf behind a single-valued hop, naming the leaf and its object', (t) => {
      expect(refused(`account.s_${t}`)).toBe(
        `fields.price_book.lookupFilters[0].value.$record "account.s_${t}" ends at "s_${t}", a structured field `
          + 'on object "crm_account"; a $record comparand is one value under a scalar operator.',
      );
    });

    it('reports a hop THROUGH a structured head once, as the family\'s not-a-relationship miss', () => {
      const findings = validateObjectFieldRefs(stack([entry('s_address.city')]));
      expect(findings.map((f) => f.path)).toEqual([at(0)]);
      expect(findings[0]!.message).toContain('not a relationship');
    });

    it('CONTROL: scalar paths beside the structured fields stay clean — head and leaf', () => {
      expect(validateObjectFieldRefs(stack([
        { field: 'valid_from', operator: 'lte', value: { $record: 'quote_date' } },
        entry('notes'),
        entry('account.cb_market'),
        entry('account.name'),
      ]))).toEqual([]);
    });
  });
});

describe('validateObjectFieldRefs — summaryOperations.filter (addresses the CHILD object, #31224)', () => {
  // `crm_account` is the parent; `crm_invoice` (with an FK to it) the child.
  const rollup = (filter: unknown, over: Record<string, unknown> = {}) => ({
    objects: [
      account({
        fields: {
          ...account().fields,
          billed: { type: 'summary', summaryOperations: { object: 'crm_invoice', field: 'total', function: 'sum', filter, ...over } },
        },
      }),
      invoice({ account: lookup() }),
    ],
  });

  it('REFUSES a misspelt key against the child object, at its path, as an error', () => {
    const findings = validateObjectFieldRefs(rollup({ regoin: 'emea' }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].fields.billed.summaryOperations.filter.regoin',
    });
    expect(findings[0]!.message).toContain('"regoin" is not a field on object "crm_invoice"');
    expect(findings[0]!.message).toContain('Did you mean "region"');
    expect(findings[0]!.hint).toContain('runs on the child object `summaryOperations.object` names');
  });

  it('REFUSES a key only the PARENT (the object owning the summary) has', () => {
    const findings = validateObjectFieldRefs(rollup({ industry: 'saas' }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.billed.summaryOperations.filter.industry']);
  });

  it('walks $and / $or / $not groups and reads past operator objects', () => {
    const findings = validateObjectFieldRefs(rollup({
      $and: [{ total: { $gte: 100 } }, { $or: [{ region: 'emea' }, { stauts: 'paid' }] }],
      $not: { isssued_on: { $lt: '2026-01-01' } },
    }));
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].fields.billed.summaryOperations.filter.$and[1].$or[1].stauts',
      'objects[0].fields.billed.summaryOperations.filter.$not.isssued_on',
    ]);
  });

  it('passes child fields with operators, and the nested one-level relation form the engine serves', () => {
    expect(validateObjectFieldRefs(rollup({
      total: { $gt: 0 },
      issued_on: { $gte: '2026-01-01' },
      region: { $in: ['emea', 'apac'] },
      account: { status: 'active', industry: { $in: ['saas'] } },
    }))).toEqual([]);
  });

  it('REFUSES the dotted spelling of a relation path, with the nested spelling as the cure', () => {
    const findings = validateObjectFieldRefs(rollup({ 'account.status': 'active' }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].fields.billed.summaryOperations.filter.account.status',
    });
    expect(findings[0]!.message).toContain('dotted path through the relation "account"');
    expect(findings[0]!.message).toContain('every recompute fails');
    expect(findings[0]!.hint).toBe('Nest the condition beneath the relation field: { account: { status: VALUE } }.');
  });

  it('REFUSES a dotted path into a scalar field, and judges a dotted key whose head is unknown as unknown', () => {
    const findings = validateObjectFieldRefs(rollup({ 'region.code': 'x', 'regoin.code': 'y' }));
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].fields.billed.summaryOperations.filter.region.code',
      'objects[0].fields.billed.summaryOperations.filter.regoin.code',
    ]);
    expect(findings[0]!.message).toContain('a dotted path into "region", a text field');
    expect(findings[0]!.hint).toContain('Denormalise the value onto the child object');
    expect(findings[1]!.message).toContain('"regoin" is not a field on object "crm_invoice"');
  });

  it('REFUSES a child field computed on read (formula), at the top level and one level down', () => {
    const stack = rollup({ is_big: true, account: { score_band: 'a' } }) as any;
    stack.objects[1].fields.is_big = { type: 'formula', expression: 'total > 100' };
    stack.objects[0].fields.score_band = { type: 'formula', expression: "'a'" };
    const findings = validateObjectFieldRefs(stack);
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].fields.billed.summaryOperations.filter.is_big',
      'objects[0].fields.billed.summaryOperations.filter.account.score_band',
    ]);
    expect(findings[0]!.message).toContain('a formula field of "crm_invoice", computed on read');
    for (const f of findings) expect(f.hint).toContain('Denormalise the value onto the child object');
  });

  it('REFUSES what the nested form cannot serve: an unknown related key, a dotted one, a second relation level, an empty condition', () => {
    const stack = rollup({
      $and: [
        { account: { statsu: 'active' } },
        { account: { 'parent.name': 'x' } },
        { account: { parent: { name: 'x' } } },
        { account: {} },
      ],
    }) as any;
    stack.objects[0].fields.parent = { type: 'lookup', reference: 'crm_account' };
    const findings = validateObjectFieldRefs(stack);
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].fields.billed.summaryOperations.filter.$and[0].account.statsu',
      'objects[0].fields.billed.summaryOperations.filter.$and[1].account.parent.name',
      'objects[0].fields.billed.summaryOperations.filter.$and[2].account.parent',
      'objects[0].fields.billed.summaryOperations.filter.$and[3].account',
    ]);
    expect(findings[0]!.message).toContain('"statsu" is not a field on object "crm_account"');
    expect(findings[1]!.message).toContain('reaches one level only');
    expect(findings[2]!.message).toContain('is itself a relation of "crm_account"');
    expect(findings[3]!.message).toContain('names no field of "crm_account"');
  });

  it('judges only a `summary` field', () => {
    const stack = rollup({ regoin: 'emea' }) as any;
    stack.objects[0].fields.billed.type = 'number';
    expect(validateObjectFieldRefs(stack)).toEqual([]);
  });

  it('does not judge a filter whose child the stack does not define, or a roll-up with no filter', () => {
    expect(validateObjectFieldRefs(rollup({ anything: 1 }, { object: 'elsewhere_line' }))).toEqual([]);
    expect(validateObjectFieldRefs(rollup(undefined))).toEqual([]);
  });
});

describe('validateObjectFieldRefs — dependsOn (the gate on the OWNER, the filter on the REFERENCE)', () => {
  it('REFUSES a misspelt name in the string arm against the owning object — once, not twice', () => {
    const findings = validateObjectFieldRefs(twoObjects({
      contact: lookup({ dependsOn: ['regoin'] }),
    }));
    // One typo, one finding: the same name is not reported again against the
    // referenced object, since one fix answers both.
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].fields.contact.dependsOn[0]',
    });
    expect(findings[0]!.message).toContain('"regoin" is not a field on object "crm_invoice"');
    expect(explained()).toContain('stays gated for good');
  });

  it('passes a bare name that is a field on BOTH sides (the shorthand)', () => {
    expect(validateObjectFieldRefs(twoObjects({
      contact: lookup({ dependsOn: ['region'] }),
    }))).toEqual([]);
  });

  it('REFUSES a bare name the owner has but the referenced object lacks — it is the filter key too', () => {
    const findings = validateObjectFieldRefs(twoObjects({
      contact: lookup({ dependsOn: ['issued_on'] }),
    }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.contact.dependsOn[0]']);
    expect(findings[0]!.message).toContain('object "crm_account"');
    expect(findings[0]!.hint).toContain('param');
  });

  it('object arm: judges `field` on the owner and `param` on the referenced object', () => {
    expect(validateObjectFieldRefs(twoObjects({
      contact: lookup({ dependsOn: [{ field: 'issued_on', param: 'region' }] }),
    }))).toEqual([]);

    const findings = validateObjectFieldRefs(twoObjects({
      contact: lookup({ dependsOn: [{ field: 'isued_on', param: 'regon' }] }),
    }));
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].fields.contact.dependsOn[0].field',
      'objects[0].fields.contact.dependsOn[0].param',
    ]);
    expect(findings[0]!.message).toContain('object "crm_invoice"');
    expect(findings[1]!.message).toContain('object "crm_account"');
  });

  it('object arm without `param`: `field` is the filter key as well', () => {
    const findings = validateObjectFieldRefs(twoObjects({
      contact: lookup({ dependsOn: [{ field: 'total' }] }),
    }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.contact.dependsOn[0].field']);
    expect(findings[0]!.message).toContain('object "crm_account"');
  });

  it('on a type with no picker, only the gate is judged — against the owning object', () => {
    // The cascading select: `province` gates on `country`, and its per-option
    // `visibleWhen` is the rule. No referenced object exists to judge against.
    const ok = { objects: [invoice({
      country: { type: 'select' },
      province: { type: 'select', dependsOn: ['country'] },
    })] };
    expect(validateObjectFieldRefs(ok)).toEqual([]);

    const findings = validateObjectFieldRefs({ objects: [invoice({
      country: { type: 'select' },
      province: { type: 'select', dependsOn: ['contry'] },
    })] });
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.province.dependsOn[0]']);
    expect(findings[0]!.message).toContain('Did you mean "country"?');
  });

  // [#37717] The filter half names a field the referenced object computes on
  // read: the engine refuses every filter on it, so the picker's candidate
  // query and the importer's scoped lookup both get no answer.
  const withFormula = (fields: Record<string, unknown>) => ({
    objects: [
      invoice(fields),
      account({ fields: {
        ...account().fields,
        region_label: { type: 'formula', expression: 'UPPER(region)' },
      } }),
    ],
  });

  it('REFUSES a `param` naming a formula field of the referenced object, naming that field and why', () => {
    const findings = validateObjectFieldRefs(withFormula({
      region_label: { type: 'text' },
      contact: lookup({ dependsOn: [{ field: 'region', param: 'region_label' }] }),
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].fields.contact.dependsOn[0].param',
    });
    expect(findings[0]!.message).toContain('"region_label" is a formula field of "crm_account", computed on read');
    expect(findings[0]!.hint).toContain('stored field of the referenced object');
    expect(explained()).toContain('computed on read, such as a `formula`');
  });

  it('REFUSES a bare name that is a formula on the referenced object — it is the filter key too', () => {
    const findings = validateObjectFieldRefs(withFormula({
      region_label: { type: 'text' },
      contact: lookup({ dependsOn: ['region_label'] }),
    }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.contact.dependsOn[0]']);
    expect(findings[0]!.message).toContain('computed on read');
  });

  it('passes a `param` naming a stored field, and a formula only on the OWNING side (the gate reads the record)', () => {
    expect(validateObjectFieldRefs(withFormula({
      contact: lookup({ dependsOn: [{ field: 'region', param: 'region' }] }),
    }))).toEqual([]);
    expect(validateObjectFieldRefs(withFormula({
      region_calc: { type: 'formula', expression: 'region' },
      contact: lookup({ dependsOn: [{ field: 'region_calc', param: 'region' }] }),
    }))).toEqual([]);
  });

  it('is refused at the runtime publish gate too', () => {
    const stack = withFormula({
      region_label: { type: 'text' },
      contact: lookup({ dependsOn: [{ field: 'region', param: 'region_label' }] }),
    });
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: stack.objects[0],
      context: { objects: [stack.objects[1]] },
    });
    const refusal = result.errors.find((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
    expect(refusal, JSON.stringify(result.errors)).toBeDefined();
    expect(refusal!.path).toBe('objects.crm_invoice.fields.contact.dependsOn[0].param');
  });

  // [#37936] The importer scopes an import cell by `dependsOn` on every spec
  // reference type, not only the picker types: the filter half is judged on
  // that set, which adds `tree` (a self-reference). `lookupColumns` and
  // `lookupFilters` keep the picker set — the importer reads neither.
  const treeOf = (over: Record<string, unknown>) => ({
    objects: [invoice({
      region_calc: { type: 'formula', expression: 'UPPER(region)' },
      parent: { type: 'tree', reference: 'crm_invoice', ...over },
    })],
  });

  it('REFUSES a tree field\'s filter key naming a formula of its own object', () => {
    const findings = validateObjectFieldRefs(treeOf({ dependsOn: [{ field: 'region', param: 'region_calc' }] }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].fields.parent.dependsOn[0].param',
    });
    expect(findings[0]!.message).toContain('"region_calc" is a formula field of "crm_invoice", computed on read');

    // The bare name is the filter key too.
    expect(validateObjectFieldRefs(treeOf({ dependsOn: ['region_calc'] })).map((f) => f.path))
      .toEqual(['objects[0].fields.parent.dependsOn[0]']);
  });

  it('REFUSES a tree field\'s misspelt filter key, and passes a stored one', () => {
    const findings = validateObjectFieldRefs(treeOf({ dependsOn: [{ field: 'region', param: 'regon' }] }));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.parent.dependsOn[0].param']);
    expect(findings[0]!.message).toContain('object "crm_invoice"');

    expect(validateObjectFieldRefs(treeOf({ dependsOn: ['region', { field: 'total', param: 'total' }] }))).toEqual([]);
  });

  it('keeps lookupColumns and lookupFilters unjudged on a tree field (the picker set is unchanged)', () => {
    expect(validateObjectFieldRefs(treeOf({
      lookupColumns: ['no_such_column'],
      lookupFilters: [{ field: 'no_such_field', operator: 'eq', value: 'x' }],
    }))).toEqual([]);
  });

  it('refuses a tree field\'s formula filter key at the runtime publish gate too', () => {
    const stack = treeOf({ dependsOn: [{ field: 'region', param: 'region_calc' }] });
    const result = runRuntimeAuthoringRules({ type: 'object', item: stack.objects[0], context: { objects: [] } });
    const refusal = result.errors.find((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
    expect(refusal, JSON.stringify(result.errors)).toBeDefined();
    expect(refusal!.path).toBe('objects.crm_invoice.fields.parent.dependsOn[0].param');
  });

  // A tree that names no `reference` is a self-reference: the registry stamps
  // its own object's name on it (`materializeTreeSelfReferences`), so the
  // import scopes it against that object. The runtime save door passes the
  // raw body, so the slot supplies the same target itself.
  const bareTreeOf = (dependsOn: unknown[]) => ({
    objects: [invoice({
      region_calc: { type: 'formula', expression: 'UPPER(region)' },
      parent: { type: 'tree', dependsOn },
    })],
  });

  it('judges a tree field that names no `reference` against its own object (the os validate path)', () => {
    const findings = validateObjectFieldRefs(bareTreeOf([{ field: 'region', param: 'region_calc' }]));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.parent.dependsOn[0].param']);
    expect(findings[0]!.message).toContain('"region_calc" is a formula field of "crm_invoice", computed on read');

    expect(validateObjectFieldRefs(bareTreeOf([{ field: 'region', param: 'regon' }])).map((f) => f.path))
      .toEqual(['objects[0].fields.parent.dependsOn[0].param']);
    expect(validateObjectFieldRefs(bareTreeOf(['region']))).toEqual([]);
  });

  it('refuses a reference-less tree field\'s formula filter key at the runtime publish gate (raw body)', () => {
    const stack = bareTreeOf([{ field: 'region', param: 'region_calc' }]);
    const result = runRuntimeAuthoringRules({ type: 'object', item: stack.objects[0], context: { objects: [] } });
    const refusal = result.errors.find((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
    expect(refusal, JSON.stringify(result.errors)).toBeDefined();
    expect(refusal!.path).toBe('objects.crm_invoice.fields.parent.dependsOn[0].param');
  });

  it('a legacy `reference` field names no target, so its filter key stays unjudged (and nothing scopes it)', () => {
    // `referenceTargetOf` answers only the spec's reference types, so neither
    // this rule nor the importer's field map has a target for it, and
    // `FieldSchema` refuses the spelling at the door.
    expect(FieldSchema.safeParse({ type: 'reference', reference: 'crm_account' }).success).toBe(false);
    expect(validateObjectFieldRefs(twoObjects({
      contact: { type: 'reference', reference: 'crm_account', dependsOn: [{ field: 'region', param: 'regon' }] },
    }))).toEqual([]);
  });

  it('a registry-injected column on the owner is a live gate (skip 3)', () => {
    expect(validateObjectFieldRefs({ objects: [invoice({
      note: { type: 'text', dependsOn: ['owner_id'] },
    }, { ownership: 'user' })] })).toEqual([]);
  });
});

describe('validateObjectFieldRefs — indexes[].fields (verbatim physical columns)', () => {
  it('REFUSES a misspelt index column at the exact path, with the owning object\'s field list', () => {
    const findings = validateObjectFieldRefs({ objects: [invoice({}, {
      indexes: [{ fields: ['name'] }, { fields: ['region', 'totl'], unique: true }],
    })] });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].indexes[1].fields[1]',
      where: 'object "crm_invoice" › indexes[1].fields',
    });
    expect(findings[0]!.message).toContain('"totl" is not a field on object "crm_invoice"');
    expect(findings[0]!.message).toContain('Did you mean "total"?');
    expect(explained()).toContain('`unique` index is then unenforced');
    expect(findings[0]!.hint).toContain('An index column is a field of this object');
  });

  it('passes authored columns and the columns the platform injects', () => {
    expect(validateObjectFieldRefs({ objects: [invoice({}, {
      indexes: [
        { fields: ['region', 'total'], unique: true },
        { fields: ['organization_id', 'created_at'] },
        { fields: ['id'] },
      ],
    })] })).toEqual([]);
  });

  it('REFUSES a dotted column — an index names physical columns, never a path', () => {
    const findings = validateObjectFieldRefs({ objects: [invoice({ account: lookup() }, {
      indexes: [{ fields: ['account.name'] }],
    }), account()] });
    expect(findings.map((f) => f.path)).toEqual(['objects[0].indexes[0].fields[0]']);
  });

  it('judges EXISTENCE only: a virtual formula column resolves here, and materialization stays with the sync', () => {
    expect(validateObjectFieldRefs({ objects: [invoice({ margin: { type: 'formula' } }, {
      indexes: [{ fields: ['margin'] }],
    })] })).toEqual([]);
  });

  it('is inert on junk index entries', () => {
    expect(validateObjectFieldRefs({ objects: [invoice({}, {
      indexes: [null, 'x', { fields: 'name' }, { fields: [null, 3, ''] }, {}],
    })] })).toEqual([]);
  });
});

describe('validateObjectFieldRefs — the runtime publish door judges the new positions too', () => {
  it('refuses an object write whose index names a column it does not have', () => {
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: obj({ indexes: [{ fields: ['name', 'helth_score'], unique: true }] }),
      context: { objects: [] },
    });
    const refusal = result.errors.find((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
    expect(refusal, JSON.stringify(result.errors)).toBeDefined();
    expect(refusal!.path).toBe('objects.proj_task.indexes[0].fields[1]');
    expect(refusal!.severity).toBe('error');
  });

  it('resolves a lookup\'s picker columns against the referenced object the context carries', () => {
    const write = (lookupColumns: unknown[]) => runRuntimeAuthoringRules({
      type: 'object',
      // A publishable object in every other respect, so the only rule that
      // can speak is the one this block is about.
      item: invoice({ account: lookup({ lookupColumns }) }, {
        label: 'Invoice', sharingModel: 'private', nameField: 'name',
      }),
      context: { objects: [account()] },
    });
    expect(write(['name', 'industry']).errors, 'clean').toEqual([]);
    const refusal = write(['name', 'industy']).errors.find((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
    expect(refusal).toBeDefined();
    expect(refusal!.path).toBe('objects.crm_invoice.fields.account.lookupColumns[1]');
  });
});

describe('validateObjectFieldRefs — an action param\'s own lookupFilters', () => {
  // A record the Reassign dialog opens on: a `user` field to borrow, a text
  // field that draws no picker, and a block the server attaches to the row.
  const ticket = (params: unknown[], over: Record<string, unknown> = {}) => ({
    name: 'help_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    nameField: 'subject',
    fields: {
      subject: { type: 'text', label: 'Subject' },
      assignee: { type: 'user', label: 'Assignee' },
      queue: { type: 'lookup', label: 'Queue', reference: 'help_queue' },
    },
    attachedOnRead: { viewer: { refused_user_id: 'text', refused_user_ids: 'tags' } },
    actions: [{ name: 'reassign', label: 'Reassign', type: 'api', target: '/api/v1/x', locations: [], params }],
    ...over,
  });
  const queue = { name: 'help_queue', label: 'Queue', sharingModel: 'private', fields: { name: { type: 'text' }, region: { type: 'text' } } };
  const stackWith = (params: unknown[]) => {
    const item = ticket(params);
    // The fixture is spec-valid as written: every case below is one the parse admits.
    const parsed = ObjectSchema.safeParse(item);
    expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
    return { objects: [item, queue] };
  };

  it('passes a correct param: a real path, an attachedOnRead leaf, a hop, and candidate fields of the target', () => {
    expect(validateObjectFieldRefs(stackWith([
      {
        field: 'assignee',
        lookupFilters: [
          { field: 'id', operator: 'ne', value: { $record: 'viewer.refused_user_id' } },
          { field: 'name', operator: 'ne', value: { $record: 'subject' } },
        ],
      },
      { name: 'move_to', type: 'lookup', reference: 'help_queue', lookupFilters: [{ field: 'region', operator: 'eq', value: { $record: 'queue.region' } }] },
    ]))).toEqual([]);
  });

  it('REFUSES a { $record } path the action\'s object does not have', () => {
    const findings = validateObjectFieldRefs(stackWith([
      { field: 'assignee', lookupFilters: [{ field: 'id', operator: 'ne', value: { $record: 'asignee' } }] },
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].actions[0].params[0].lookupFilters[0].value.$record',
    });
    expect(findings[0]!.message).toContain('Did you mean "assignee"?');
  });

  it('REFUSES a leaf the attachedOnRead block does not declare, and the bare block', () => {
    const findings = validateObjectFieldRefs(stackWith([
      {
        field: 'assignee',
        lookupFilters: [
          { field: 'id', operator: 'ne', value: { $record: 'viewer.refused_user' } },
          { field: 'id', operator: 'ne', value: { $record: 'viewer' } },
        ],
      },
    ]));
    expect(findings.map((f) => [f.rule, f.path])).toEqual([
      [OBJECT_FIELD_REF_UNKNOWN, 'objects[0].actions[0].params[0].lookupFilters[0].value.$record'],
      [OBJECT_FIELD_REF_UNKNOWN, 'objects[0].actions[0].params[0].lookupFilters[1].value.$record'],
    ]);
    expect(findings[0]!.message).toContain('refused_user_id');
  });

  it('REFUSES an unknown candidate `field`, judged against the param\'s target object', () => {
    const findings = validateObjectFieldRefs(stackWith([
      // Field-backed: `assignee` is a user field, so candidates are sys_user rows —
      // `subject` is a field of the ACTION's object, not of the target.
      { field: 'queue', lookupFilters: [{ field: 'subject', operator: 'eq', value: 'x' }] },
      { name: 'move_to', type: 'lookup', reference: 'help_queue', lookupFilters: [{ field: 'regoin', operator: 'eq', value: 'x' }] },
    ]));
    expect(findings.map((f) => [f.rule, f.path])).toEqual([
      [OBJECT_FIELD_REF_UNKNOWN, 'objects[0].actions[0].params[0].lookupFilters[0].field'],
      [OBJECT_FIELD_REF_UNKNOWN, 'objects[0].actions[0].params[1].lookupFilters[0].field'],
    ]);
    expect(findings[0]!.message).toContain('"help_queue"');
    expect(findings[1]!.message).toContain('Did you mean "region"?');
  });

  // [#42083] A leaf's declared type says whether it is a list.
  it('a `notIn` path names a leaf declared `tags`, and only `notIn` takes one', () => {
    const judged = (operator: string, path: string) => validateObjectFieldRefs(stackWith([
      { field: 'assignee', lookupFilters: [{ field: 'id', operator, value: { $record: path } }] },
    ]));
    expect(judged('notIn', 'viewer.refused_user_ids')).toEqual([]);
    expect(judged('ne', 'viewer.refused_user_id')).toEqual([]);
    const listUnderNe = judged('ne', 'viewer.refused_user_ids');
    expect(listUnderNe.map((f) => [f.rule, f.path])).toEqual([
      [OBJECT_FIELD_REF_UNKNOWN, 'objects[0].actions[0].params[0].lookupFilters[0].value.$record'],
    ]);
    expect(listUnderNe[0]!.message).toContain('is a list (`tags`)');
    expect(listUnderNe[0]!.hint).toContain('Write `notIn`');
    const oneUnderNotIn = judged('notIn', 'viewer.refused_user_id');
    expect(oneUnderNotIn).toHaveLength(1);
    expect(oneUnderNotIn[0]!.message).toContain('is one value (`text`)');
    // ...and a plain field of the action's object is judged as on a field's own entry.
    expect(judged('notIn', 'assignee').map((f) => f.message)).toEqual([
      expect.stringContaining('names "assignee", a single-valued field on object "help_ticket"'),
    ]);
  });

  it('REFUSES lookupFilters on a field-backed param whose field is not a reference', () => {
    const findings = validateObjectFieldRefs(stackWith([
      { field: 'subject', lookupFilters: [{ field: 'id', operator: 'ne', value: 'x' }] },
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      path: 'objects[0].actions[0].params[0].lookupFilters',
    });
    expect(findings[0]!.message).toContain('`text`');
  });

  it('judges a top-level action against the object its objectName binds, once', () => {
    const action = {
      name: 'escalate', label: 'Reassign', type: 'api', target: '/api/v1/x', objectName: 'help_ticket',
      params: [{ field: 'assignee', lookupFilters: [{ field: 'id', operator: 'ne', value: { $record: 'asignee' } }] }],
    };
    const findings = validateObjectFieldRefs({ objects: [ticket([]), queue], actions: [action] });
    expect(findings.map((f) => f.path)).toEqual(['actions[0].params[0].lookupFilters[0].value.$record']);
    // The same action merged onto the object and kept top-level is reported once, where the object declares it.
    const merged = validateObjectFieldRefs({
      objects: [{ ...ticket([]), actions: [action] }, queue],
      actions: [action],
    });
    expect(merged.map((f) => f.path)).toEqual(['objects[0].actions[0].params[0].lookupFilters[0].value.$record']);
  });

  it('refuses an object write at the runtime publish door', () => {
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: ticket([{ field: 'assignee', lookupFilters: [{ field: 'id', operator: 'ne', value: { $record: 'asignee' } }] }]),
      context: { objects: [] },
    });
    const refusal = result.errors.find((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
    expect(refusal, JSON.stringify(result.errors)).toBeDefined();
    expect(refusal!.severity).toBe('error');
  });
});

describe('[#22161] one-line verdicts — object-field-ref-unknown', () => {
  it('reads as the shared field-path sentence, a dotted path\'s hop verdicts included', () => {
    const findings = validateObjectFieldRefs({
      objects: [
        { name: 'crm_account', fields: { name: { type: 'text' }, status: { type: 'select' } } },
        {
          name: 'crm_invoice',
          highlightFields: ['totl', 'status.label'],
          fields: {
            total: { type: 'number' },
            status: { type: 'select' },
            account: { type: 'lookup', reference: 'crm_account', lookupFilters: [{ field: 'status.label' }] },
          },
        },
      ],
    });
    expect(findings.map((f) => f.message)).toEqual([
      'highlightFields[0] "totl" is not a field on object "crm_invoice". Did you mean "total"?',
      'highlightFields[1] "status.label" traverses "status", which is a `select` field on object "crm_invoice" '
        + 'and not a relationship — there is nothing to join through.',
      'fields.account.lookupFilters[0].field "status.label" traverses "status", which is a `select` field on '
        + 'object "crm_account" and not a relationship — there is nothing to join through.',
    ]);
  });

  it('`os explain` carries what the verdict no longer says, per position', () => {
    const entry = explainRule(OBJECT_FIELD_REF_UNKNOWN);
    expect(entry, 'no `os explain object-field-ref-unknown` entry').toBeDefined();
    const text = explained();
    for (const fact of [
      'ADR-0078',
      '`highlightFields` (the default list columns, record cards, previews, the hover card and the record picker',
      '`publicSharing.redactFields` (the redaction fails OPEN',
      '`indexes[].fields` (the SQL driver skips the WHOLE index at sync',
      '`compactLayout`',
      '`lookupColumns` and `lookupFilters[].field` against the REFERENCED object',
      '`lookupFilters[].value.$record`',
      'at most one relationship hop',
      // [#38141] the refused set names both cases the rule refuses at `$record`.
      'is a multi-valued field',
      'or a structured one (`json`, `address`',
      '`lookup`, `master_detail` and `user`',
      'reported once, there',
      'read verbatim',
      '`ownership: \'none\'`',
      '`searchable-field-unknown`',
      '`nameField`',
      'reported once, at the alias',
      '`activityMilestones[].field`',
      'the milestone never fires',
      '`stageField` role pointer',
      'action param\'s own `lookupFilters`',
    ]) {
      expect(text, `explanation names ${fact}`).toContain(fact);
    }
  });

  it('every verdict the cases in this file fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
    // The coverage control first: every position fired, each by its path.
    for (const position of [
      '.highlightFields[',
      '.compactLayout[',
      '.publicSharing.redactFields[',
      '.indexes[',
      '.lookupColumns[',
      '.lookupFilters[',
      '.value.$record',
      '.dependsOn[',
      '.summaryOperations.filter.',
      '.nameField',
      '.displayNameField',
      '.activityMilestones[',
      '.params[',
    ]) {
      expect(converted.some((f) => f.path.includes(position)), position).toBe(true);
    }
    for (const f of converted) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });
});

// [#22161] Slice 16: the `fix:` line is the position's prescription alone — the
// verdict's "Did you mean" names the nearest field, so the addressed object's
// field list is no longer appended.
describe('[#22161] one-line fix — object-field-ref-unknown', () => {
  it('every `fix:` line the cases in this file fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => f.rule === OBJECT_FIELD_REF_UNKNOWN);
    // Coverage control: every position fired (the verdict block above names
    // them), so the bound reads each prescription.
    for (const position of ['.highlightFields[', '.publicSharing.redactFields[', '.indexes[', '.lookupColumns[', '.lookupFilters[', '.value.$record', '.dependsOn[', '.summaryOperations.filter.', '.nameField', '.displayNameField', '.activityMilestones[']) {
      expect(converted.some((f) => f.path.includes(position)), position).toBe(true);
    }
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
      expect(f.hint, f.rule).not.toContain('Fields on');
    }
  });

  it('`os explain` says where the field list went', () => {
    expect(explained()).toContain('"Did you mean"');
    expect(explained()).toContain("without listing that object's fields");
  });
});
