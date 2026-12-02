// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import { defineStack, normalizeStackInput } from '@objectstack/spec';
import {
  validateFormLayout as validateFormLayoutUnrecorded,
  FORM_FIELD_UNKNOWN,
  FORM_SECTION_GROUP_UNKNOWN,
} from './validate-form-layout.js';
import { explainRule } from './rule-explanations.js';

// [#22161] Slice 21: every `form-section-group-unknown` finding this file fires
// is recorded, and the block at the foot of the file holds each recorded `fix:`
// line to one line of at most 200 characters.
const firedGroupHints: Array<{ rule: string; hint: string }> = [];
const validateFormLayout: typeof validateFormLayoutUnrecorded = (...args) => {
  const findings = validateFormLayoutUnrecorded(...args);
  for (const f of findings) if (f.rule === FORM_SECTION_GROUP_UNKNOWN) firedGroupHints.push(f);
  return findings;
};

type AnyRec = Record<string, unknown>;

const objects = [
  { name: 'contract', fields: { name: {}, amount: {}, status: {}, notes: {} } },
];

/**
 * [#13855] The same object, plus the declared field groups a section may now
 * reference. Kept separate from `objects` so every pre-existing test above
 * still runs against an object with NO groups — which is also the state the
 * hint's "declare a group, or enumerate the section's `fields`" line is written
 * for.
 */
const groupedObjects = [
  {
    name: 'contract',
    fieldGroups: [
      { key: 'basics', label: 'Basics' },
      { key: 'money', label: 'Money' },
    ],
    fields: {
      name: { group: 'basics' },
      amount: { group: 'money' },
      status: {},
      notes: {},
    },
  },
];

describe('validateFormLayout (#2578)', () => {
  it('is clean for a well-formed multi-column form (known fields)', () => {
    const stack = {
      objects,
      views: [
        {
          name: 'contract_form',
          type: 'simple',
          data: { provider: 'object', object: 'contract' },
          sections: [
            { label: 'Basics', columns: 2, fields: ['name', 'amount', { field: 'notes', span: 'full' }] },
          ],
        },
      ],
    };
    expect(validateFormLayout(stack)).toEqual([]);
  });

  it('flags a section field that is not on the bound object', () => {
    const stack = {
      objects,
      views: [
        {
          name: 'contract_form',
          data: { provider: 'object', object: 'contract' },
          sections: [{ columns: 2, fields: ['name', 'ghost_field'] }],
        },
      ],
    };
    const findings = validateFormLayout(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FORM_FIELD_UNKNOWN);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].message).toContain('ghost_field');
    expect(findings[0].path).toBe('views[0].sections[0].fields[1]');
  });

  // [#17328] RE-JUDGED, not deleted. This test used to be the pin on the
  // `absolute-colspan-discouraged` wording — it asserted the finding fired on
  // `colSpan: 2` and that the hint said `span: 'full'`. Both halves were
  // measured wrong in Chromium at the three surface widths the message named:
  // the renderer clamps the span to the section's column count, so an absolute
  // `colSpan` is grid-aligned at EVERY width (0px overflow in every
  // configuration), and `span: 'full'` — the recommended alternative — compiles
  // to the same class as `colSpan: 4` and renders pixel-identical to authoring
  // nothing at the modal width. The rule was withdrawn. What the pin asserts
  // now is that withdrawal, and it is deliberately PAIRED with a live finding
  // on the same section: a bare `expect([])` here would keep passing if the
  // walk stopped reaching this site at all.
  it('[#17328] an absolute colSpan is no longer a finding — the rule was withdrawn', () => {
    const stack = {
      objects,
      views: [
        {
          name: 'contract_form',
          data: { provider: 'object', object: 'contract' },
          sections: [{ columns: 2, fields: ['name', { field: 'amount', colSpan: 2 }] }],
        },
      ],
    };
    expect(validateFormLayout(stack)).toEqual([]);

    // POSITIVE CONTROL on the identical shape: the walk does reach
    // `sections[0].fields[1]`, so the empty result above is a verdict about
    // `colSpan` and not about an unread site.
    const reached = validateFormLayout({
      objects,
      views: [
        {
          name: 'contract_form',
          data: { provider: 'object', object: 'contract' },
          sections: [{ columns: 2, fields: ['name', { field: 'ghost_amount', colSpan: 2 }] }],
        },
      ],
    });
    expect(reached.map((f) => `${f.rule}@${f.path}`)).toEqual([
      `${FORM_FIELD_UNKNOWN}@views[0].sections[0].fields[1]`,
    ]);
  });

  // [#17328] RE-JUDGED, not deleted. The same fixture used to earn TWO findings
  // (`form-field-unknown` + `absolute-colspan-discouraged`). With the colSpan
  // rule withdrawn the surviving assertion is the one that still carries
  // information: a `colSpan` on an entry does not suppress, duplicate or
  // relocate the reference finding the entry independently earns.
  it('a colSpan on the entry does not disturb the reference finding it earns', () => {
    const stack = {
      objects,
      views: [
        {
          name: 'contract_form',
          data: { provider: 'object', object: 'contract' },
          sections: [{ columns: 2, fields: [{ field: 'ghost', colSpan: 3 }] }],
        },
      ],
    };
    expect(validateFormLayout(stack).map((f) => `${f.rule}@${f.path}`)).toEqual([
      `${FORM_FIELD_UNKNOWN}@views[0].sections[0].fields[0]`,
    ]);
  });

  // [#17328] RE-JUDGED, not deleted. The old assertion was
  // `[FORM_COLSPAN_ABSOLUTE]` — the colSpan rule was the only thing that could
  // still speak on an unresolvable binding, which is what made this test
  // non-empty. With that rule withdrawn the verdict is `[]`, so the test is
  // PAIRED with the same stack under a resolvable binding; otherwise a walk
  // that stopped visiting orphan views entirely would look identical.
  it('skips reference-checking when the bound object cannot be resolved', () => {
    const sections = [{ columns: 2, fields: ['whatever', { field: 'x', colSpan: 2 }] }];
    expect(validateFormLayout({
      objects,
      views: [{ name: 'orphan_form', data: { provider: 'object', object: 'does_not_exist' }, sections }],
    })).toEqual([]);

    // POSITIVE CONTROL: the identical sections, bound to an object that DOES
    // resolve, report both dangling names — so the silence above is the
    // unresolved binding, not an unvisited site.
    expect(validateFormLayout({
      objects,
      views: [{ name: 'bound_form', data: { provider: 'object', object: 'contract' }, sections }],
    }).map((f) => `${f.rule}@${f.path}`)).toEqual([
      `${FORM_FIELD_UNKNOWN}@views[0].sections[0].fields[0]`,
      `${FORM_FIELD_UNKNOWN}@views[0].sections[0].fields[1]`,
    ]);
  });

  it('ignores non-form views (no sections array)', () => {
    const stack = {
      objects,
      views: [
        { name: 'grid', type: 'grid', data: { object: 'contract' }, columns: ['name', 'ghost'] },
      ],
    };
    expect(validateFormLayout(stack)).toEqual([]);
  });

  it('tolerates an empty / shapeless stack', () => {
    expect(validateFormLayout({})).toEqual([]);
    expect(validateFormLayout({ views: [], objects: [] })).toEqual([]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// #13855 — `section.group` names a field group on the bound object.
//
// The spec door takes any well-formed snake_case key (the cross-schema
// existence question is not one a section schema can answer — the
// `UserFilterFieldSchema.field` precedent), so THIS is where a dangling key is
// reported. A miss is total, not partial: the reference form and the enumerated
// form are mutually exclusive at parse, so a key that resolves to nothing
// leaves the section with no member source at all and it does not render.
// ───────────────────────────────────────────────────────────────────────────

describe('#13855 — dangling `section.group` references', () => {
  const viewWith = (sections: unknown, bucket: 'sections' | 'groups' = 'sections') => ({
    objects: groupedObjects,
    views: [{
      name: 'contract_form',
      data: { provider: 'object', object: 'contract' },
      [bucket]: sections,
    }],
  });

  it('is clean when the key names a declared group', () => {
    expect(validateFormLayout(viewWith([{ group: 'basics' }, { group: 'money' }]))).toEqual([]);
  });

  it('flags a key that names no declared group, with one remedy line as the hint', () => {
    const findings = validateFormLayout(viewWith([{ group: 'contact_info' }]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FORM_SECTION_GROUP_UNKNOWN);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].path).toBe('views[0].sections[0].group');
    expect(findings[0].message).toContain('field group "contact_info"');
    // The consequence, in the words the severity is argued from.
    expect(findings[0].message).toContain('silently does not render');
    // [#22161] Slice 21: the declared set is no longer echoed — the nearest
    // declared group is named when one is close, and none is to `contact_info`.
    expect(findings[0].hint).toBe(
      "Fix the key, or declare 'contact_info' in contract's `fieldGroups` and set `group: 'contact_info'` on its " +
        'member fields.',
    );
  });

  it('reads the LEGACY `groups` bucket too — a rule silent on the alias is half a rule', () => {
    const findings = validateFormLayout(viewWith([{ group: 'nope' }], 'groups'));
    expect(findings.map(f => `${f.rule}@${f.path}`)).toEqual([
      `${FORM_SECTION_GROUP_UNKNOWN}@views[0].groups[0].group`,
    ]);
  });

  it('tells an author with NO declared groups what to do instead', () => {
    // `objects` (not `groupedObjects`) declares no `fieldGroups` at all.
    const findings = validateFormLayout({
      objects,
      views: [{ name: 'f', data: { provider: 'object', object: 'contract' }, sections: [{ group: 'basics' }] }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].hint).toBe(
      "Declare `fieldGroups: [{ key: 'basics', label: '…' }]` on contract and `group: 'basics'` on its member " +
        "fields, or enumerate the section's `fields`.",
    );
  });

  it('says nothing about an object this stack does not define', () => {
    // Same skip the field-existence rule takes: the object may come from
    // another installed package, and a group cannot be judged on a schema we
    // cannot see. A finding here would be one the author cannot act on.
    const findings = validateFormLayout({
      objects: groupedObjects,
      views: [{ name: 'f', data: { provider: 'object', object: 'from_another_package' }, sections: [{ group: 'nope' }] }],
    });
    expect(findings).toEqual([]);
  });

  it('reports the group miss alongside — not instead of — the field misses', () => {
    const findings = validateFormLayout(viewWith([
      { group: 'ghost_group' },
      { fields: ['name', 'ghost_field'] },
    ]));
    expect(findings.map(f => `${f.rule}@${f.path}`)).toEqual([
      `${FORM_SECTION_GROUP_UNKNOWN}@views[0].sections[0].group`,
      `${FORM_FIELD_UNKNOWN}@views[0].sections[1].fields[1]`,
    ]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// #6251 — both rules above were unreachable on the shape real apps ship.
//
// The measurement that opened the issue: one broken form, several placements.
// Only the placement the strict schema REFUSES was being read, so an app whose
// forms all lived where apps author them got a clean report from a rule that
// had read nothing at all. That is the ghost check #4984 / #5009 name: green
// because nothing was inspected.
//
// [ADR-0159 D9] From protocol 19 the place an app authors a form is a
// `forms[]` item, so that is the rung these cases stand on. A view container
// holds lists only: its retired `form` / `formViews` slots are no rung, and
// each case that used to stand on one now stands on the form item instead.
// ───────────────────────────────────────────────────────────────────────────

/** The one broken form body, reused verbatim in every placement below. */
const brokenSections = [{ columns: 2, fields: ['name', 'ghost_field'] }];
/** The same body as a `views[]` entry that is a bare form view (raw source). */
const brokenForm = {
  data: { provider: 'object', object: 'contract' },
  sections: brokenSections,
};
/** The same body as a `forms[]` item, bound by its own `object`. */
const brokenFormItem = (key: string): AnyRec => ({
  name: `contract.${key}`,
  object: 'contract',
  sections: brokenSections,
});

describe('#6251 — the form item rung', () => {
  it('reports the SAME broken form in both placements a form is read at', () => {
    const at = (stack: AnyRec) =>
      validateFormLayout({ objects, ...stack }).map((f) => `${f.rule}@${f.path}`);

    // (1) a `views[]` entry that IS a bare form view — the only shape read before #6251.
    expect(at({ views: [{ name: 'contract_form', ...brokenForm }] })).toEqual([
      `${FORM_FIELD_UNKNOWN}@views[0].sections[0].fields[1]`,
    ]);
    // (2) a `forms[]` item — where an app authors a form from protocol 19.
    expect(at({ forms: [brokenFormItem('edit')] })).toEqual([
      `${FORM_FIELD_UNKNOWN}@forms[0].sections[0].fields[1]`,
    ]);
    // (3) beside a list-only container of the same object: the item is still
    // the one site, and the container adds none.
    expect(at({
      views: [{ name: 'contract_views', object: 'contract', list: { type: 'grid', columns: ['name'] } }],
      forms: [brokenFormItem('edit')],
    })).toEqual([
      `${FORM_FIELD_UNKNOWN}@forms[0].sections[0].fields[1]`,
    ]);
  });

  it('a container\'s retired `form` and `formViews` slots are no rung (ADR-0159 D7)', () => {
    // The parse refuses both keys by name with a prescription naming `forms:`,
    // which is what an author hears. Paired with the item on the same stack, so
    // the silence on the slots is a verdict about the slots and not an unread stack.
    const findings = validateFormLayout({
      objects,
      views: [{
        name: 'contract_views',
        object: 'contract',
        form: brokenForm,
        formViews: { edit: brokenForm, create: brokenForm },
      }],
      forms: [brokenFormItem('edit')],
    });
    expect(findings.map((f) => f.path)).toEqual(['forms[0].sections[0].fields[1]']);
  });

  it('names the form in `where`, so two forms of one object are distinguishable', () => {
    const findings = validateFormLayout({
      objects,
      forms: [brokenFormItem('intake'), brokenFormItem('edit'), brokenFormItem('create')],
    });
    expect(findings.map((f) => f.where)).toEqual([
      'form "contract.intake"',
      'form "contract.edit"',
      'form "contract.create"',
    ]);
  });

  it('a form item is judged against its own `object` — it declares no `data` binding', () => {
    // A form item carries `object` and no `data.object`; a dangling field
    // reference there is as real as anywhere else.
    const findings = validateFormLayout({
      objects,
      forms: [{ name: 'contract.edit', object: 'contract', sections: [{ fields: ['ghost_inherited'] }] }],
    });
    expect(findings.map((f) => f.rule)).toEqual([FORM_FIELD_UNKNOWN]);
    expect(findings[0].message).toContain('ghost_inherited');
    expect(findings[0].message).toContain('"contract"');
  });

  it('reads the legacy `groups` bucket too — `os lint` hands the rule the source before the parse folds it', () => {
    const findings = validateFormLayout({
      objects,
      forms: [{
        name: 'contract.edit',
        object: 'contract',
        groups: [{ fields: ['name', { field: 'ghost_g', colSpan: 3 }] }],
      }],
    });
    // [#17328] RE-JUDGED: the second row was the withdrawn
    // `absolute-colspan-discouraged` finding on the same entry. The `colSpan: 3`
    // is deliberately LEFT on the fixture — it is what proves the entry object
    // shape is read here at all — but it no longer earns a row.
    expect(findings.map((f) => `${f.rule}@${f.path}`)).toEqual([
      `${FORM_FIELD_UNKNOWN}@forms[0].groups[0].fields[1]`,
    ]);
  });

  it('reports a map-shaped collection at the key it sits at, not a synthetic index', () => {
    const formsMap = validateFormLayout({
      objects,
      forms: { contract_edit: { object: 'contract', sections: brokenSections } },
    });
    expect(formsMap.map((f) => f.path)).toEqual(['forms.contract_edit.sections[0].fields[1]']);
    const viewsMap = validateFormLayout({
      objects,
      views: { contract_form: brokenForm },
    });
    expect(viewsMap.map((f) => f.path)).toEqual(['views.contract_form.sections[0].fields[1]']);
  });

  // NEGATIVE polarity — this one cannot go red when the traversal is reverted
  // (a narrower walk trivially satisfies "does not walk list views"). It is
  // here to pin the SCHEMA fact, not the fix: `list` / `listViews.<key>` are
  // `ObjectListViewSchema`, which declares no `sections`, so a `sections` key
  // there is not a form and must not be judged as one.
  it('does not walk `list` / `listViews.*` (they carry no sections by schema)', () => {
    expect(validateFormLayout({
      objects,
      views: [{ name: 'contract_views', object: 'contract', list: brokenForm, listViews: { all: brokenForm } }],
    })).toEqual([]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// The anti-ghost pin: the rule must fire on a stack built through the REAL
// authoring door, not only on a hand-shaped object literal.
//
// `cliTierFor` is exactly what `os validate` / `os compile` hand the registry:
// `defineStack` (which Zod-PARSES) followed by `normalizeStackInput`. So a
// fixture that survives it is a shape an author can really ship — and a rule
// that reports on it is really reachable. Without this, "the fix works" could
// still mean "the fix works on shapes the schema refuses", which is how this
// rule was silently dead for four minor versions.
// ───────────────────────────────────────────────────────────────────────────

/** `defineStack` warns on the D2 conversion channel; keep test output clean. */
function quietly<T>(fn: () => T): { value?: T; error?: Error } {
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    return { value: fn() };
  } catch (e) {
    return { error: e as Error };
  } finally {
    spy.mockRestore();
  }
}

const cliTierFor = (stack: AnyRec): AnyRec =>
  normalizeStackInput(defineStack(stack as never) as unknown as AnyRec);

describe('#6251 — reachable on a REAL parsed app stack', () => {
  const manifest = {
    id: 'com.example.formlayout',
    namespace: 'fl',
    version: '1.0.0',
    type: 'app',
    name: 'Form Layout Probe',
    engines: { protocol: '^19' },
  };

  const data = { provider: 'object' as const, object: 'fl_contact' };

  /**
   * The protocol-19 shape of `examples/app-showcase`'s contact surfaces: a
   * list-only view container, and the two forms as `forms[]` items — a form
   * grouped into sections and a sparser one with its own title — with one
   * dangling field planted in each.
   */
  const appShape: AnyRec = {
    manifest,
    objects: [{
      name: 'fl_contact',
      label: 'Contact',
      fields: {
        name: { type: 'text', label: 'Name' },
        email: { type: 'email', label: 'Email' },
        phone: { type: 'phone', label: 'Phone' },
      },
    }],
    views: [{
      name: 'fl_contact',
      object: 'fl_contact',
      list: { label: 'Contacts', type: 'grid', data, columns: [{ field: 'name' }] },
    }],
    forms: [
      {
        name: 'fl_contact.intake',
        object: 'fl_contact',
        type: 'simple',
        sections: [{ name: 'contact', label: 'Contact', columns: 2, fields: ['name', 'email', 'ghost_default'] }],
      },
      {
        name: 'fl_contact.create',
        object: 'fl_contact',
        type: 'simple',
        title: 'New contact',
        sections: [{ label: 'Who is this?', columns: 1, fields: ['name', { field: 'ghost_named', colSpan: 2 }] }],
      },
    ],
  };

  it('the fixture is a shape the strict schema ACCEPTS (so the pin is not testing a rejected stack)', () => {
    const { error, value } = quietly(() => cliTierFor(structuredClone(appShape)));
    expect(error).toBeUndefined();
    // And it really is the protocol-19 shape: the container holds its list
    // alone, and the forms are items of their own.
    const view = (value!.views as AnyRec[])[0];
    expect(Object.keys(view).sort()).toEqual(['list', 'name', 'object']);
    expect(view.sections).toBeUndefined();
    expect((value!.forms as AnyRec[]).map((f) => f.name)).toEqual(['fl_contact.intake', 'fl_contact.create']);
  });

  it('the same forms held in the container are REFUSED by the parse — the shape the rule no longer reads', () => {
    const held = structuredClone(appShape);
    const [intake, create] = held.forms as AnyRec[];
    delete held.forms;
    const body = ({ name: _name, object: _object, ...rest }: AnyRec) => ({ ...rest, data });
    Object.assign((held.views as AnyRec[])[0], { form: body(intake), formViews: { create: body(create) } });
    const { error } = quietly(() => cliTierFor(held));
    expect(error).toBeDefined();
  });

  it('reports every planted defect on that stack — this is the assertion #6251 exists for', () => {
    const { value } = quietly(() => cliTierFor(structuredClone(appShape)));
    // [#17328] RE-JUDGED: the third row was the withdrawn colSpan finding on
    // the `ghost_named` entry. The other two rows are the ones #6251 exists for
    // — one per form — and both still fire, so the traversal assertion this
    // test carries is undiminished.
    expect(validateFormLayout(value!).map((f) => `${f.rule}@${f.path}`)).toEqual([
      `${FORM_FIELD_UNKNOWN}@forms[0].sections[0].fields[2]`,
      `${FORM_FIELD_UNKNOWN}@forms[1].sections[0].fields[1]`,
    ]);
  });

  // EMPTY-GREEN, declared. Revert the form item walk and this test still
  // passes — because nothing was read, not because nothing is wrong. It is kept
  // (a false-positive guard is worth having) but it is only meaningful PAIRED
  // with the test above, which proves on the same fixture family that the
  // traversal does read these sites. If that one is ever weakened, this one
  // stops guarding anything; do not treat it as independent cover.
  it('a CLEAN app stack of the same shape reports nothing — the fix adds no false positives', () => {
    const clean = structuredClone(appShape);
    const forms = clean.forms as AnyRec[];
    forms[0].sections = [{ name: 'contact', label: 'Contact', columns: 2, fields: ['name', 'email', 'phone'] }];
    forms[1].sections = [{ label: 'Who is this?', columns: 1, fields: ['name', { field: 'email', span: 'full' }] }];
    const { error, value } = quietly(() => cliTierFor(clean));
    expect(error).toBeUndefined();
    expect(validateFormLayout(value!)).toEqual([]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// #16168 — a container that binds its object only through `list.data.object`
// (HotCRM's own shape, 14/14 views) had NO `object` / `objectName` /
// `data.object` of its own, so every form site under it resolved to
// `undefined` and `form-field-unknown` / `form-section-group-unknown` never
// fired there.
//
// [ADR-0159 D9] At protocol 19 the form is a `forms[]` item with its own
// `object`, so it needs no fallback and the container beside it — list-bound or
// not — changes nothing about its verdict. Those are the cases below. The
// list-binding fallback itself stays for the one `views[]` rung left, a raw
// entry that carries root `sections` beside its `list`, and is pinned on it.
// ───────────────────────────────────────────────────────────────────────────

describe('#16168 — a form beside a list-bound container', () => {
  /** A container that binds ONLY through `list.data.object` — no `object` / `objectName` at the container root. */
  const listBoundContainer = (patch: AnyRec = {}) => ({
    name: 'contract_views',
    list: { label: 'Contracts', type: 'grid', data: { provider: 'object', object: 'contract' }, columns: [{ field: 'name' }] },
    ...patch,
  });
  const formItem = (sections: unknown[]): AnyRec => ({ name: 'contract.intake', object: 'contract', sections });

  it('P1 — flags a dangling field in the form beside a list-bound container', () => {
    const findings = validateFormLayout({
      objects,
      views: [listBoundContainer()],
      forms: [formItem([{ columns: 2, fields: ['name', 'ghost_field'] }])],
    });
    expect(findings.map((f) => `${f.rule}@${f.path}`)).toEqual([
      `${FORM_FIELD_UNKNOWN}@forms[0].sections[0].fields[1]`,
    ]);
    expect(findings[0].message).toContain('"contract"');
  });

  it('P2 — flags an undeclared `group` in the form beside a list-bound container', () => {
    const findings = validateFormLayout({
      objects: groupedObjects,
      views: [listBoundContainer()],
      forms: [formItem([{ group: 'contact_info' }])],
    });
    expect(findings.map((f) => `${f.rule}@${f.path}`)).toEqual([
      `${FORM_SECTION_GROUP_UNKNOWN}@forms[0].sections[0].group`,
    ]);
  });

  it('P3 — the list-binding fallback still resolves a raw `views[]` entry carrying root `sections` beside its `list`', () => {
    const findings = validateFormLayout({
      objects,
      views: [listBoundContainer({ sections: [{ columns: 2, fields: ['name', 'ghost_field'] }] })],
    });
    expect(findings.map((f) => ({ rule: f.rule, where: f.where, path: f.path }))).toEqual([
      { rule: FORM_FIELD_UNKNOWN, where: 'view "contract_views"', path: 'views[0].sections[0].fields[1]' },
    ]);
    expect(findings[0].message).toContain('"contract"');
  });

  it('N1 — positive control: the same defects with `object` also on the container produce the SAME findings (byte-identical where/path)', () => {
    const p1 = validateFormLayout({
      objects,
      views: [listBoundContainer({ object: 'contract' })],
      forms: [formItem([{ columns: 2, fields: ['name', 'ghost_field'] }])],
    });
    expect(p1.map((f) => ({ rule: f.rule, where: f.where, path: f.path }))).toEqual([
      { rule: FORM_FIELD_UNKNOWN, where: 'form "contract.intake"', path: 'forms[0].sections[0].fields[1]' },
    ]);
    const p2 = validateFormLayout({
      objects: groupedObjects,
      views: [listBoundContainer({ object: 'contract' })],
      forms: [formItem([{ group: 'contact_info' }])],
    });
    expect(p2.map((f) => ({ rule: f.rule, where: f.where, path: f.path }))).toEqual([
      { rule: FORM_SECTION_GROUP_UNKNOWN, where: 'form "contract.intake"', path: 'forms[0].sections[0].group' },
    ]);
  });

  it('N2 — a form beside a list-bound container that references only real fields is clean', () => {
    expect(validateFormLayout({
      objects,
      views: [listBoundContainer()],
      forms: [formItem([{ columns: 2, fields: ['name', 'amount'] }])],
    })).toEqual([]);
  });

  it('N3 — a form item resolves through its own binding, independent of the container beside it', () => {
    const findings = validateFormLayout({
      objects,
      views: [{
        name: 'contract_views',
        list: { data: { object: 'some_other_object' } },
      }],
      forms: [{ name: 'contract.edit', object: 'contract', sections: [{ fields: ['ghost_via_own_binding'] }] }],
    });
    expect(findings.map((f) => `${f.rule}@${f.path}`)).toEqual([
      `${FORM_FIELD_UNKNOWN}@forms[0].sections[0].fields[0]`,
    ]);
  });

  it('N4 — a form whose object does not resolve stays silent (unchanged: the rule cannot check what it cannot resolve)', () => {
    expect(validateFormLayout({
      objects,
      views: [listBoundContainer()],
      forms: [
        { name: 'orphan.intake', sections: [{ fields: ['whatever'] }] },
        { name: 'missing.intake', object: 'does_not_exist', sections: [{ fields: ['whatever'] }] },
      ],
    })).toEqual([]);
  });

  // [#17328] RE-JUDGED, not deleted. This was #16168's measurement that
  // `absolute-colspan-discouraged` sat OUTSIDE the `known`-gated block — it
  // needed only `entry.colSpan != null`, so it was never dead on HotCRM's
  // list-bound views and #16168 only ever fixed the two reference rules. That
  // rule is now withdrawn, so what the same fixture measures is the OTHER half
  // of the same sentence: a well-formed field with a `colSpan` is silent, while
  // a dangling one is not — with nothing riding alongside it.
  it('[#17328] a form beside a list-bound container reports only its reference findings — the colSpan rule is gone', () => {
    expect(validateFormLayout({
      objects,
      views: [listBoundContainer()],
      forms: [formItem([{ columns: 2, fields: [{ field: 'name', colSpan: 2 }] }])],
    })).toEqual([]);

    // POSITIVE CONTROL: the same form, a dangling reference, still reported.
    // Without this the line above would pass on a form the walk never reads.
    expect(validateFormLayout({
      objects,
      views: [listBoundContainer()],
      forms: [formItem([{ columns: 2, fields: [{ field: 'ghost_lb', colSpan: 2 }] }])],
    }).map((f) => f.rule)).toEqual([FORM_FIELD_UNKNOWN]);
  });
});

// [#22161] Slice 21: the `fix:` line of `form-section-group-unknown` is one
// remedy line. It names the nearest declared group ("Did you mean") instead of
// echoing the object's whole group list, and how a section inherits a group's
// [#29309] The form Studio saves. Under protocol 18 that was a view item
// `{ name, object, viewKind: 'form', config }` written through the `view` door,
// its form under `config`; the runtime publish gate judged such a form not at
// all until the walk read that rung. [ADR-0159 D2] From protocol 19 Studio
// saves a `form` item through the `form` door, its body at the top level (no
// `config` wrapper), and the gate hands the rule that written body as authored.
// Same two findings, located on the item.
describe('#29309 — the form item a save writes', () => {
  const formItem = (body: AnyRec, patch: AnyRec = {}) => ({
    objects: groupedObjects,
    forms: [{ name: 'contract.edit', object: 'contract', ...body, ...patch }],
  });

  it('flags an unknown field and an undeclared group in the item\'s `sections`, at the item\'s path', () => {
    const findings = validateFormLayout(formItem({
      type: 'simple',
      sections: [{ name: 'main', fields: ['name', 'no_such_field'] }, { group: 'no_such_group' }],
    }));
    expect(findings.map((f) => [f.rule, f.path, f.where])).toEqual([
      [FORM_SECTION_GROUP_UNKNOWN, 'forms[0].sections[1].group', 'form "contract.edit"'],
      [FORM_FIELD_UNKNOWN, 'forms[0].sections[0].fields[1]', 'form "contract.edit"'],
    ]);
    expect(findings.every((f) => f.severity === 'warning')).toBe(true);
  });

  it('judges the item against its own `object`, the one binding a form item has', () => {
    const body = { sections: [{ fields: ['nope'] }] };
    expect(validateFormLayout(formItem(body)).map((f) => f.rule)).toEqual([FORM_FIELD_UNKNOWN]);
    // An `object` naming nothing resolvable is not reference-checked.
    expect(validateFormLayout(formItem(body, { object: 'not_an_object' }))).toEqual([]);
  });

  it('control: a form item naming only real fields and a declared group is clean', () => {
    expect(validateFormLayout(formItem({
      type: 'simple',
      sections: [{ name: 'main', fields: ['name', 'amount'] }, { group: 'basics' }],
    }))).toEqual([]);
  });

  it('control: a view item\'s `config` is not a form and is not walked, whatever `viewKind` it carries', () => {
    const viewItem = (viewKind: string) => ({
      objects: groupedObjects,
      views: [{
        name: 'contract.edit',
        object: 'contract',
        viewKind,
        config: { type: 'grid', sections: [{ fields: ['no_such_field'] }] },
      }],
    });
    expect(validateFormLayout(viewItem('list'))).toEqual([]);
    // The retired form-kind item: the parse refuses it by name, and no rule
    // reads a form out of it.
    expect(validateFormLayout(viewItem('form'))).toEqual([]);
  });
});

// members is the id's `os explain` entry.
describe('[#22161] one-line fix — form-section-group-unknown', () => {
  it('a misspelt group key names the nearest declared group', () => {
    const findings = validateFormLayout({
      objects: groupedObjects,
      views: [{ name: 'f', data: { provider: 'object', object: 'contract' }, sections: [{ group: 'basic' }] }],
    });
    expect(findings.map((f) => f.hint)).toEqual([
      "Fix the key, or declare 'basic' in contract's `fieldGroups` and set `group: 'basic'` on its member fields. " +
        'Did you mean "basics"?',
    ]);
  });

  it('every `fix:` line the cases in this file fired is one line of at most 200 characters', () => {
    expect(firedGroupHints.length).toBeGreaterThan(3);
    for (const f of firedGroupHints) {
      expect(f.hint).not.toContain('\n');
      expect(f.hint.length, f.hint).toBeLessThanOrEqual(200);
      expect(f.hint).not.toContain('Declared groups');
      expect(f.hint).not.toContain('declares no field groups at all');
    }
  });

  it('`os explain form-section-group-unknown` carries what the `fix:` line no longer says', () => {
    const text = explainRule(FORM_SECTION_GROUP_UNKNOWN)!.paragraphs.join('\n');
    for (const fact of ['inherits its members', 'membership is declared on the FIELD', 'legacy `groups`']) {
      expect(text, fact).toContain(fact);
    }
  });
});
